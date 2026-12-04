// [Claude] — 2026-12-04 — Parcours de l'onglet Copilote IA (lot design) : vidéo jointe par le « + », analysée en tâche
// de fond, « Vue tuto » ouvre Pédagogie IA sur ce tuto SANS changer de conversation, « Retour au chat » ; le bouton
// Copilote de l'onglet Exercices mène à l'onglet Copilote IA. HOME isolé, faux fournisseur, aucune donnée réelle.
// Lancer avec PYTHONPATH=~/.local/lib/python3.13/site-packages (le HOME isolé masque les paquets Python de l'utilisateur).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-e2e-copilot-tab-'));
const shots = process.argv[2] || null;
const server = await createServer({ server: { host: 'localhost', port: 5173, strictPort: true, hmr: false } });
const mock = await startMockProvider();
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
let app;
try {
  await server.listen();
  app = await launchIsolatedApp({ root, devServer: true, debugPort: 9395, width: 1920, height: 1022 });
  const p = app.page;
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

  // Exercices → « Demander au Copilote » : l'onglet Copilote IA s'ouvre.
  await p.click('.tab-btn[data-tab="practice"]');
  await p.evaluate(() => document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'exercise' } })));
  await pause(600);
  await p.evaluate(() => document.getElementById('exercise-copilot-btn')?.click());
  await pause(900);
  const fromExercise = await p.evaluate(() => ({ appTab: document.documentElement.dataset.appTab, active: document.querySelector('.tab-btn.active')?.dataset.tab }));
  assert.deepEqual(fromExercise, { appTab: 'copilot', active: 'copilot' });
  if (shots) await p.screenshot({ path: `${shots}/flow-3-exercice.png` });
  console.log(`✓ Copilote IA : vidéo jointe et analysée, Vue tuto dans la même conversation sans offre parasite, retour au chat, bouton d’Exercices.`);
} finally {
  await app?.stop(); await mock.close(); await server.close();
}
