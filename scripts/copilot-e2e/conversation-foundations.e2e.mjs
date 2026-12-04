// Parcours du Copilote avec un profil neuf, des relevés synthétiques et un fournisseur local.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { memoryDir, memoryKey, packAnalysis } from '../../src/pedagogie/tutorial-memory.js';
import { configureMockProvider, launchIsolatedApp } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-e2e-conversations-'));
const mock = await startMockProvider();
let app;
try {
  app = await launchIsolatedApp({ root, debugPort: 9368 });
  const { page, home } = app;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (/^(?:file|data|blob):/.test(request.url()) || request.url().startsWith(`http://127.0.0.1:${mock.port}/`)) void request.continue();
    else void request.abort();
  });
  await configureMockProvider(app, { baseUrl: mock.url });
  await page.click('button[data-view="copilot"]');
  await page.waitForSelector('#copilot-input', { visible: true });
  assert.equal(await page.$('#copilot-mode-toggle-btn'), null);
  const currentId = () => page.evaluate(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations')).lastId);
  const waitForId = (id, equal = true) => page.waitForFunction(
    (expected, same) => (JSON.parse(localStorage.getItem('pjc.copilot.conversations')).lastId === expected) === same, {}, id, equal,
  );
  const emit = (event, detail) => page.evaluate((name, data) => document.dispatchEvent(new CustomEvent(name, { detail: data })), event, detail);
  const waitForText = (text) => page.waitForFunction((value) => document.querySelector('#copilot-messages').textContent.includes(value), {}, text);
  const visibleText = () => page.$eval('#copilot-messages', (el) => el.textContent);
  const readHistory = (id) => fs.readFile(path.join(home, 'PianoJazzChords', 'PedagogieCopilot', `${id}.json`), 'utf8').then(JSON.parse);
  const waitForHistory = async (id, check) => {
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const state = await readHistory(id).catch(() => null);
      if (state && check(state)) return state;
      await sleep(50);
    }
    throw new Error(`Historique inattendu : ${JSON.stringify(await readHistory(id))}`);
  };
  const send = async (question, response) => {
    mock.enqueue(response);
    await page.$eval('#copilot-input', (input, content) => { input.value = content; }, question);
    await page.click('#copilot-send-btn');
    await waitForText(response);
  };
  const consultProvider = (question) => {
    const request = mock.requests.findLast(({ body }) => body?.messages?.at(-1)?.content === question);
    assert.ok(request, `Le fournisseur a reçu : ${question}`);
    return request.body.messages.map(({ content }) => content).join('\n');
  };

  const first = await currentId();
  await send('Décris le phrasé de Red Garland.', 'Première réponse synthétique.');
  await send('Comment s’exerce le placement de sa main gauche ?', 'Deuxième réponse synthétique.');
  await waitForHistory(first, ({ messages }) => messages.length === 4);
  mock.enqueue('Réponse à la question modifiée.');
  const revised = 'Décris le phrasé de Hank Jones.';
  await emit('copilot-edit-message', { index: 0, newText: revised });
  await waitForText('Réponse à la question modifiée.');
  const edited = await waitForHistory(first, ({ messages }) => messages[0].versionIndex === 1 && messages.length === 2);
  assert.equal(edited.messages[0].versions.length, 2);
  assert.equal(edited.messages[0].versions[0].tail.length, 3);
  assert.doesNotMatch(consultProvider(revised), /Red Garland|Deuxième réponse synthétique|placement de sa main gauche/);
  await emit('copilot-show-version', { index: 0, versionIndex: 0 });
  await waitForText('Deuxième réponse synthétique.');
  assert.doesNotMatch(await visibleText(), /Hank Jones/);
  await waitForHistory(first, ({ messages }) => messages[0].versionIndex === 0 && messages.length === 4);
  mock.enqueue('Réponse régénérée.');
  await emit('copilot-regenerate-answer');
  await waitForText('Réponse régénérée.');
  await waitForHistory(first, ({ messages }) => messages[2].versions?.length === 2 && messages[3]?.content === 'Réponse régénérée.');
  console.log('✓ Édition au milieu, retour à la branche initiale et régénération.');

  const tutorialPath = path.join(home, 'PianoJazzChords', 'fixture-cours.mp4');
  const dir = memoryDir(home);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(tutorialPath, '');
  const entry = packAnalysis({
    path: tutorialPath, stat: await fs.stat(tutorialPath), key: 'G',
    analysis: { source: 'v2n', noteEvents: [], segments: [{ start: 0, end: 2, chord: { resolved: true, label: 'Gm11' } }] },
    narration: [{ start: 0, end: 1, text: 'Repère du premier cours.' }],
  });
  await fs.writeFile(path.join(dir, `${memoryKey(tutorialPath)}.json`), JSON.stringify(entry));
  await page.evaluate(() => {
    document.addEventListener('copilot-attachments-change', (event) => {
      window.copilotE2eAttachments = event.detail;
    });
  });
  const add = (attachment) => emit('copilot-add-attachment', { conversationId: first, attachment });
  await add({ id: 'one', kind: 'tutorial', title: 'Cours synthétique A', ref: tutorialPath, status: 'ready' });
  await add({
    id: 'two', kind: 'tutorial', title: 'Cours synthétique B', status: 'ready',
    ref: { key: 'course-b', context: { summary: 'Repère du deuxième cours.' } },
  });
  await add({
    id: 'three', kind: 'session', title: 'MIDI synthétique C', status: 'ready',
    ref: { key: 'Session_011', context: { chords: [{ start: 0, label: 'Dbmaj9' }] } },
  });
  await add({ id: 'four', kind: 'youtube', title: 'Lien synthétique D', ref: 'https://example.invalid/video', status: 'pending' });
  await emit('copilot-update-attachment', { conversationId: first, id: 'four', patch: { status: 'processing', progress: 0.4 } });
  await waitForHistory(first, ({ attachments }) => attachments?.[3]?.status === 'processing');
  assert.deepEqual(await page.evaluate(() => window.copilotE2eAttachments.attachments.map(({ id }) => id)), ['one', 'two', 'three', 'four']);
  const comparison = 'Quelles différences de phrasé observes-tu entre les pièces jointes ?';
  await send(comparison, 'Comparaison simulée des pièces.');
  const prompt = consultProvider(comparison);
  for (const text of ['Cours synthétique A', 'Cours synthétique B', 'MIDI synthétique C', 'Lien synthétique D', 'Gm11', 'Dbmaj9']) {
    assert.ok(prompt.includes(text), text);
  }
  assert.match(prompt, /En cours d’analyse \(40 %\)/);
  console.log('✓ Deux tutoriels, une session et une analyse en cours reçus par le faux fournisseur.');

  await page.click('#copilot-new-conv-btn');
  await waitForId(first, false);
  const second = await currentId();
  await send('Décris la pulsation de Count Basie.', 'Réponse de la deuxième conversation.');
  const ctrlTab = async () => {
    await page.focus('#copilot-input');
    await page.keyboard.down('Control');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Control');
  };
  await ctrlTab();
  await waitForId(first);
  await waitForText('Comparaison simulée des pièces.');
  await ctrlTab();
  await waitForId(second);
  await waitForText('Réponse de la deuxième conversation.');
  await page.focus('button[data-view="copilot"]');
  const swallowed = await page.evaluate(() => !document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Tab', ctrlKey: true, bubbles: true, cancelable: true,
  })));
  assert.equal(swallowed, false);
  assert.equal(await currentId(), second);
  await emit('copilot-open-previous');
  await waitForId(first);
  console.log('✓ Ctrl+Tab alterne les deux conversations depuis le Copilote et reste libre en dehors.');
} finally {
  await app?.stop();
  await mock.close();
}
