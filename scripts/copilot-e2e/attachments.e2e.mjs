import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';

// Le Python de l'application doit disposer des dépendances de l'analyse audio locale. Le HOME isolé masque les paquets
// installés pour l'utilisateur : lancer avec PYTHONPATH=~/.local/lib/python3.13/site-packages (sinon l'analyse échoue).
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-e2e-attach-'));
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.HF_HUB_OFFLINE = '1';
const fakeBin = path.join(root, 'bin');
await fs.mkdir(fakeBin);
await fs.writeFile(path.join(fakeBin, 'yt-dlp'), '#!' + process.execPath
  + '\nconsole.error("ERROR: Private video"); process.exit(1);\n', { mode: 0o755 });
process.env.PATH = fakeBin + path.delimiter + process.env.PATH;
const server = await createServer({ server: { host: 'localhost', port: 5173, strictPort: true, hmr: false } });
const mock = await startMockProvider();
let app;
try {
  await server.listen();
  app = await launchIsolatedApp({ root, devServer: true, debugPort: 9392 });
  const { page, home } = app;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (['localhost', '127.0.0.1'].includes(url.hostname) || ['blob:', 'data:'].includes(url.protocol)) return void req.continue();
    void req.abort();
  });
  await configureMockProvider(app, { baseUrl: mock.url });
  const dir = path.join(home, 'PianoJazzChords');
  const video = path.join(dir, 'Leçon de la fenêtre.mp4');
  await fs.mkdir(dir, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=8:d=6',
    '-f', 'lavfi', '-i', 'aevalsrc=0.15*(sin(2*PI*261.63*t)+sin(2*PI*329.63*t)+sin(2*PI*392*t)):d=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video,
  ]);

  await page.waitForSelector('button[data-view="copilot"]');
  await page.$eval('button[data-view="copilot"]', (button) => button.click());
  const currentId = () => page.evaluate(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  const original = await currentId();
  await page.evaluate((file) => {
    window.testAttachments = [];
    document.addEventListener('copilot-attachments-change', ({ detail }) => window.testAttachments.push(detail));
    const onReading = ({ detail }) => {
      if (detail.path !== file || detail.state !== 'reading') return;
      document.removeEventListener('tutorial-job-change', onReading);
      document.getElementById('copilot-new-conv-btn').click();
    };
    document.addEventListener('tutorial-job-change', onReading);
  }, video);

  const first = await page.evaluate(async (file) => (await import('/pedagogie/copilot-attach.js')).attachVideoFile(file), video);
  assert.equal(first.status, 'processing');
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId !== id, {}, original);
  const other = await currentId();
  assert.ok(other);
  await page.waitForFunction((conv, id) => window.testAttachments.some((x) => x.conversationId === conv
    && x.attachments.some((a) => a.id === id && ['ready', 'failed'].includes(a.status))), { timeout: 120000 }, original, first.id);
  const ready = await page.evaluate((conv, id) => window.testAttachments.filter((x) => x.conversationId === conv)
    .at(-1)?.attachments.find((a) => a.id === id), original, first.id);
  assert.equal(ready.status, 'ready', JSON.stringify(ready));
  assert.equal(ready.keyboard.kind, 'no-lit-keyboard');
  assert.equal(await currentId(), other);
  const inNew = await page.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).getConversationAttachments());
  assert.equal(inNew.length, 0);

  await page.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).openPreviousConversation());
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId === id, {}, original);
  const kept = await page.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).getConversationAttachments());
  assert.equal(kept[0]?.id, first.id);
  assert.equal(kept[0]?.status, 'ready');

  mock.enqueue({ text: 'Voici le relevé du tutoriel joint.' });
  await page.evaluate(() => {
    const input = document.getElementById('copilot-input');
    input.value = 'Décris en deux phrases ce que fait le musicien de la vidéo que je viens de joindre.';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('copilot-send-btn').click();
  });
  for (let attempt = 0; attempt < 400 && !mock.requests.length; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(mock.requests.length, 'Le fournisseur factice a reçu une demande.');
  const recorded = JSON.stringify(mock.requests[0].body);
  assert.ok(/Leçon de la fenêtre/.test(recorded), 'Le modèle reçoit le titre.');
  assert.ok(/Grille relevée/.test(recorded), 'Le modèle reçoit la grille.');
  assert.ok(/0:00 : C/.test(recorded), 'Le modèle reçoit le premier accord.');
  assert.ok(/Pas de clavier lumineux/.test(recorded), 'Le modèle reçoit la limite de la lecture à l’image.');

  const youtube = await page.evaluate(async () => (await import('/pedagogie/copilot-attach.js')).attachYoutube('https://youtu.be/AbCdE_0-123'));
  await page.waitForFunction((id) => window.testAttachments.some((x) => x.attachments.some((a) =>
    a.id === id && a.status === 'failed' && /privée ou réservée/.test(a.error))), {}, youtube.id);
  console.log('Pièce jointe prête dans sa conversation d’origine, relevé reçu par le fournisseur factice et erreur du faux yt-dlp validés.');
  console.log(root);
} finally {
  await app?.stop();
  await mock.close();
  await server.close();
}
