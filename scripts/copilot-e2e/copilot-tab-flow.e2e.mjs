// [Claude] — 2026-12-04 — Parcours de l'onglet Copilote IA (lot design) : vidéo jointe par le « + », analysée en tâche
// de fond, « Vue tuto » ouvre Pédagogie IA sur ce tuto SANS changer de conversation, « Retour au chat » ; le bouton
// Copilote de l'onglet Exercices mène à l'onglet Copilote IA. HOME isolé, faux fournisseur, aucune donnée réelle.
// Lancer avec PYTHONPATH=~/.local/lib/python3.13/site-packages (le HOME isolé masque les paquets Python de l'utilisateur).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';

const root = createTestRoot('copilot-tab', process.argv[2]);
const shots = process.env.PJC_E2E_KEEP === '1' ? root : null;
// Faux yt-dlp : la panne vue chez Narcisse le 05/12 (yt-dlp trop ancien pour YouTube).
const fakeBin = path.join(root, 'bin');
await fs.mkdir(fakeBin);
await fs.writeFile(path.join(fakeBin, 'yt-dlp'), '#!' + process.execPath
  + '\nif (process.argv.includes("--version")) { console.log("2025.04.30"); process.exit(0); }'
  + '\nconsole.error("ERROR: [youtube] axXjwjwnrVE: The page needs to be reloaded."); process.exit(1);\n', { mode: 0o755 });
process.env.PATH = fakeBin + path.delimiter + process.env.PATH;
process.env.PJC_YTDLP_NO_UPDATE = '1';
// Port distinct de celui de `npm run dev` : l'essai tourne même si l'application de Narcisse est ouverte.
let server;
const mock = await startMockProvider();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let app;
try {
  server = await createTestServer(root);
  app = await launchIsolatedApp({ root, devServer: true, devUrl: server.url, width: 1920, height: 1022 });
  const p = app.page;
  const saveWarnings = [];
  p.on('console', (m) => { if (/CopilotHistory/.test(m.text())) saveWarnings.push(m.text()); });
  await configureMockProvider(app, { baseUrl: mock.url });
  const dir = path.join(app.home, 'PianoJazzChords');
  const video = path.join(dir, 'Cours de test.mp4');
  await fs.mkdir(dir, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=8:d=6', '-f', 'lavfi', '-i',
    'aevalsrc=0.15*(sin(2*PI*261.63*t)+sin(2*PI*329.63*t)+sin(2*PI*392*t)):d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);

  await p.waitForSelector('.tab-btn[data-tab="copilot"]');
  await p.click('.tab-btn[data-tab="copilot"]');
  await p.waitForSelector('.copilot-plus-btn', { visible: true });
  const conv = () => p.evaluate(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  const before = await conv();
  const attached = await p.evaluate(async (file) => (await import('/pedagogie/copilot-attach.js')).attachVideoFile(file), video);
  assert.equal(attached.status, 'processing');
  await p.waitForSelector('.copilot-attachment', { visible: true });
  await p.waitForFunction(() => document.querySelector('.copilot-attachment.is-ready'), { timeout: 180000 });
  assert.ok(await p.$eval('.copilot-tuto-open', (n) => !n.hidden), '« Vue tuto » apparaît quand un tuto joint est prêt');
  if (shots) await p.screenshot({ path: `${shots}/flow-1-joint.png` });
  await p.click('.copilot-tuto-btn');
  await p.waitForFunction(() => document.querySelector('#practice-tab')?.dataset.trainingView === 'pedagogie');
  await pause(2500);
  const inView = await p.evaluate(() => ({ appTab: document.documentElement.dataset.appTab, bar: getComputedStyle(document.querySelector('.copilot-tuto-bar')).display,
    offer: Boolean(document.querySelector('.copilot-context-offer')) }));
  assert.equal(inView.appTab, 'copilot', 'La vue tuto appartient à l’onglet Copilote IA');
  assert.notEqual(inView.bar, 'none', '« Retour au chat » visible dans la vue tuto');
  assert.equal(await conv(), before, 'Ouvrir la vue tuto garde la conversation');
  assert.equal(inView.offer, false, 'Pas de « Parler de ce tutoriel » pour un tuto déjà joint');
  assert.equal(await p.$eval('#pedagogie-ready-toast, .pedago-ready-toast', (n) => n.hidden).catch(() => true), true, 'Pas d’annonce « est prêt » en double');
  if (shots) await p.screenshot({ path: `${shots}/flow-2-vuetuto.png` });
  await p.click('.copilot-tuto-back');
  await p.waitForFunction(() => document.querySelector('#practice-tab')?.dataset.trainingView === 'copilot');
  assert.equal(await conv(), before, 'Retour au chat : même conversation');
  const kept = await p.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).getConversationAttachments());
  assert.equal(kept.filter((a) => a.status === 'ready').length, 1, 'La vidéo reste jointe');

  // 05/12 : la pièce jointe part avec le message (comme une image) : elle quitte le champ et vit dans la bulle.
  assert.ok(await p.$('.copilot-attachments .copilot-attachment .copilot-attachment-remove'), 'croix de retrait dans le champ');
  mock.enqueue({ text: 'Le pianiste joue un accord de Do.' });
  await p.evaluate(() => document.getElementById('copilot-send-btn').click());
  await p.waitForSelector('.copilot-message.is-user .copilot-message-attachments .copilot-attachment', { timeout: 20000 });
  assert.equal(await p.$eval('.copilot-attachments', (n) => n.hidden), true, 'le champ est vidé de la pièce envoyée');
  const bubble = await p.$eval('.copilot-message.is-user .tr-message-content', (n) => n.textContent);
  assert.ok(!/Je t’envoie/.test(bubble), 'la bulle montre la carte, sans phrase répétée');
  await p.waitForFunction(() => [...document.querySelectorAll('.copilot-message.is-assistant')]
    .some((message) => message.textContent.includes('Le pianiste joue un accord de Do.')), { timeout: 20000 });
  assert.ok(/Cours de test/.test(JSON.stringify(mock.requests.at(-1)?.body || {})), 'le modèle reçoit la pièce jointe');
  if (shots) await p.screenshot({ path: `${shots}/flow-2b-envoye.png` });

  // Exercices → « Demander au Copilote » : l'onglet Copilote IA s'ouvre.
  await p.click('.tab-btn[data-tab="practice"]');
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'exercise' } })));
  await pause(600);
  await p.evaluate(() => document.getElementById('exercise-copilot-btn')?.click());
  await pause(900);
  const fromExercise = await p.evaluate(() => ({ appTab: document.documentElement.dataset.appTab, active: document.querySelector('.tab-btn.active')?.dataset.tab }));
  assert.deepEqual(fromExercise, { appTab: 'copilot', active: 'copilot' });
  if (shots) await p.screenshot({ path: `${shots}/flow-3-exercice.png` });

  // Lien YouTube avec un yt-dlp trop ancien : le message le dit (pas « vidéo indisponible »).
  await p.click('.tab-btn[data-tab="copilot"]');
  const yt = await p.evaluate(async () => (await import('/pedagogie/copilot-attach.js')).attachYoutube('https://www.youtube.com/shorts/axXjwjwnrVE?feature=share'));
  await p.waitForFunction((id) => document.querySelector('.copilot-attachment.is-failed'), { timeout: 60000 }, yt.id);
  const ytStatus = await p.$eval('.copilot-attachment.is-failed .copilot-attachment-status', (n) => n.textContent);
  assert.match(ytStatus, /trop ancien|mettre à jour|mise à jour/i, `message YouTube : ${ytStatus}`);
  await pause(800);
  assert.deepEqual(saveWarnings, [], `sauvegardes de l’historique : ${saveWarnings.join(' | ')}`);
  console.log(`✓ Copilote IA : vidéo jointe et analysée, Vue tuto dans la même conversation sans offre parasite, retour au chat, bouton d’Exercices.`);
} finally {
  await app?.stop(); await mock.close(); await server?.close();
}
