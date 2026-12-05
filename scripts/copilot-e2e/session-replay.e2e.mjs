import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';
import { realHome } from './test-root.mjs';

// Le Python de l'application doit disposer des dépendances de l'analyse audio locale. Le HOME isolé masque les paquets
// installés pour l'utilisateur : lancer avec PYTHONPATH=~/.local/lib/python3.13/site-packages (sinon l'analyse échoue).
const root = createTestRoot('replay');
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.HF_HUB_OFFLINE = '1';
const fakeBin = path.join(root, 'bin');
await fs.mkdir(fakeBin);
await fs.writeFile(path.join(fakeBin, 'yt-dlp'), '#!' + process.execPath
  + '\nconsole.error("ERROR: Private video"); process.exit(1);\n', { mode: 0o755 });
process.env.PATH = fakeBin + path.delimiter + process.env.PATH;
let server;
const mock = await startMockProvider();
let app;
try {
  server = await createTestServer(root);
  app = await launchIsolatedApp({ root, devServer: true, devUrl: server.url });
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

  // Copie (lecture seule de l'original) de la session de Narcisse du 05/12, dans le HOME isolé.
  const realSession = path.join(realHome, 'PianoJazzChords', 'Sessions', 'Session_020');
  await fs.cp(realSession, path.join(dir, 'Sessions', 'Session_020'), { recursive: true });
  const sessionEvents = JSON.parse(await fs.readFile(path.join(realSession, 'events.json'), 'utf8'));
  const ons = (Array.isArray(sessionEvents) ? sessionEvents : sessionEvents.events || []).filter((e) => e.type === 'note_on' && e.velocity > 0).length;

  await page.waitForSelector('.tab-btn[data-tab="copilot"]');
  await page.$eval('.tab-btn[data-tab="copilot"]', (button) => button.click());
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  await page.evaluate(() => {
    window.testAttachments = [];
    document.addEventListener('copilot-attachments-change', ({ detail }) => window.testAttachments.push(detail));
  });
  const tuto = await page.evaluate(async (file) => (await import('/pedagogie/copilot-attach.js')).attachVideoFile(file), video);
  await page.waitForFunction((id) => window.testAttachments.some((x) => x.attachments.some((a) => a.id === id && ['ready', 'failed'].includes(a.status))), { timeout: 180000 }, tuto.id);
  const session = await page.evaluate(async () => (await import('/pedagogie/copilot-attach.js')).attachSession('Session_020'));
  await page.waitForFunction((id) => window.testAttachments.some((x) => x.attachments.some((a) => a.id === id && a.status === 'ready')), { timeout: 30000 }, session.id);

  const send = (text) => page.evaluate((t) => {
    const input = document.getElementById('copilot-input');
    input.value = t;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('copilot-send-btn').click();
  }, text);
  const cards = () => page.$$eval('.copilot-example', (els) => els.length);
  mock.enqueue({ text: 'La progression de votre session est Do – Fa – Sol7 – Do.' });
  await send('c’est quoi la progression de la session ?');
  for (let i = 0; i < 400 && !mock.requests.length; i += 1) await new Promise((r) => setTimeout(r, 50));
  assert.equal(mock.requests.length, 1, 'La question sur la progression part au modèle.');
  await page.waitForFunction(() => /Do – Fa – Sol7/.test(document.body.innerText), { timeout: 20000 });
  const before = await cards();
  mock.enqueue({ text: 'Je ne peux pas rejouer votre session.', toolCalls: [{ name: 'play_progression', arguments: { chords: ['C', 'F', 'G7', 'C'] } }] });
  await send('Rejoue-le au piano.');
  await page.waitForFunction((n) => document.querySelectorAll('.copilot-example').length > n, { timeout: 20000 }, before);
  const card = await page.$$eval('.copilot-example', (els) => els.at(-1).innerText);
  const bubble = await page.evaluate(() => [...document.querySelectorAll('.tr-chat-msg, .copilot-msg, [data-role="assistant"]')].at(-1)?.innerText || document.body.innerText.slice(-600));
  assert.ok(!/C → F → G7/.test(card), 'Aucune carte de progression générique : ' + card);
  assert.ok(/ton jeu|ta session|session/i.test(bubble + card), 'Rejeu annoncé comme sa session : ' + bubble);
  console.log('Requêtes au modèle :', mock.requests.length, '— notes de la session :', ons);
  console.log('Carte :', card.replace(/\s+/g, ' ').slice(0, 200));
  console.log('Rejeu de la session jointe validé dans Electron isolé (faux fournisseur, copie de la session).');
} finally {
  await app?.stop();
  await mock.close();
  await server?.close();
}
