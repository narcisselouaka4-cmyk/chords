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
const root = createTestRoot('extract');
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
    if (['localhost', '127.0.0.1'].includes(url.hostname) || ['blob:', 'data:', 'pjc-tutorial:'].includes(url.protocol)) return void req.continue();
    void req.abort();
  });
  await configureMockProvider(app, { baseUrl: mock.url });
  const dir = path.join(home, 'PianoJazzChords');
  const video = path.join(dir, 'Leçon de la fenêtre.mp4');
  await fs.mkdir(dir, { recursive: true });
  execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=8:d=12',
    '-f', 'lavfi', '-i', 'aevalsrc=0.15*(sin(2*PI*261.63*t)+sin(2*PI*329.63*t)+sin(2*PI*392*t)):d=12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video,
  ]);

  await page.waitForSelector('.tab-btn[data-tab="copilot"]');
  await page.$eval('.tab-btn[data-tab="copilot"]', (button) => button.click());
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  await page.evaluate(() => { window.testAttachments = []; document.addEventListener('copilot-attachments-change', ({ detail }) => window.testAttachments.push(detail)); });
  const tuto = await page.evaluate(async (file) => (await import('/pedagogie/copilot-attach.js')).attachVideoFile(file), video);
  await page.waitForFunction((id) => window.testAttachments.some((x) => x.attachments.some((a) => a.id === id && ['ready', 'failed'].includes(a.status))), { timeout: 180000 }, tuto.id);
  mock.enqueue({ text: '**Accords en drop 2** : il descend la 2e voix d\'une octave (0:02–0:05).\n**Ligne en Do majeur** : une montée simple, puis de 0:06 à 0:08 la résolution ; voir aussi 0:10.' });
  await page.evaluate(() => {
    const input = document.getElementById('copilot-input');
    input.value = 'Peux-tu expliquer les techniques que le pianiste emploie dans la vidéo ?';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('copilot-send-btn').click();
  });
  await page.waitForSelector('.copilot-extract', { timeout: 20000 });
  const chips = await page.$$eval('.copilot-extract', (els) => els.map((e) => e.textContent));
  assert.deepEqual(chips, ['▶ 0:02–0:05', '▶ 0:06–0:08']);
  const bubble = await page.$$eval('.copilot-message', (els) => els.at(-1).getBoundingClientRect().toJSON());
  await page.screenshot({ path: path.join(root, 'reponse.png'), clip: { x: Math.max(0, bubble.x - 10), y: Math.max(0, bubble.y - 10), width: Math.min(1100, bubble.width + 20), height: Math.min(300, bubble.height + 20) } });
  await page.$eval('.copilot-extract', (b) => b.click());
  await page.waitForFunction(() => { const v = document.querySelector('#pedagogie-tab video, video'); return v && !v.paused && v.currentTime >= 2; }, { timeout: 20000 });
  await page.waitForFunction(() => { const v = document.querySelector('#pedagogie-tab video, video'); return v && v.paused; }, { timeout: 15000 });
  const t = await page.evaluate(() => document.querySelector('#pedagogie-tab video, video').currentTime);
  assert.ok(t >= 4.9 && t < 6, 'arrêt à la fin de l\'extrait : ' + t);
  console.log('Extraits rendus', chips.join(' '), '— lecture de 0:02, arrêt à', t.toFixed(2), 's — capture', path.join(root, 'reponse.png'));
} finally {
  await app?.stop();
  await mock.close();
  await server?.close();
}
