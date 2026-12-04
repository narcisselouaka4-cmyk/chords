// npm run build, puis node scripts/copilot-e2e/tutorial-media.e2e.mjs
// Le Python de l'application doit disposer des dépendances de l'analyse audio locale.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';
import { launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-e2e-media-'));
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.HF_HUB_OFFLINE = '1';
const server = await createServer({ server: { host: 'localhost', port: 5173, strictPort: true, hmr: false } });
const mock = await startMockProvider();
let app;
try {
  await server.listen();
  app = await launchIsolatedApp({ root, devServer: true, debugPort: 9391 });
  const { page, home } = app;
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = new URL(req.url());
    const local = ['localhost', '127.0.0.1'].includes(url.hostname);
    if (local || ['blob:', 'data:'].includes(url.protocol)) void req.continue();
    else void req.abort();
  });
  await configureMockProvider(app, { baseUrl: mock.url });
  const base = path.join(home, 'PianoJazzChords');
  const folder = path.join(base, 'Pedagogie', 'bibliotheque');
  const source = path.join(base, 'source.mp4');
  const imported = path.join(folder, 'source.mp4');
  const moved = path.join(folder, 'source-renommée.mp4');
  const other = path.join(base, 'autre.mp4');
  await fs.mkdir(base, { recursive: true });
  const makeVideo = (file, color, frequency) => execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:s=320x240:r=8:d=6`,
    '-f', 'lavfi', '-i', `aevalsrc=0.15*(sin(2*PI*${frequency}*t)+sin(2*PI*${frequency * 1.25}*t)+sin(2*PI*${frequency * 1.5}*t)):d=6`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
  ]);
  makeVideo(source, 'navy', 261.63);
  makeVideo(other, 'purple', 293.66);

  await page.waitForSelector('button[data-tab="practice"]');
  await page.evaluate(() => {
    document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab: 'practice' } }));
    document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'pedagogie' } }));
    window.tutorialMediaEvents = [];
    document.addEventListener('tutorial-job-change', ({ detail }) => window.tutorialMediaEvents.push(detail));
  });
  const waitFinished = async (target) => {
    await page.waitForFunction((p) => window.tutorialMediaEvents.some((j) => j.path === p && ['ready', 'failed'].includes(j.state)),
      { timeout: 120000 }, target);
    const job = await page.evaluate((p) => window.tutorialMediaEvents.find((j) => j.path === p && ['ready', 'failed'].includes(j.state)), target);
    assert.equal(job.state, 'ready', JSON.stringify(job.status));
    return job;
  };

  // Le fichier choisi de façon synthétique emprunte la copie et l'ouverture de l'import normal.
  await page.evaluate(async (file) => {
    const { importVideo } = await import('/ui/pedagogie-tab.js');
    await importVideo(file);
  }, source);
  assert.equal((await fs.stat(imported)).size, (await fs.stat(source)).size);
  const first = await waitFinished(imported);
  assert.equal(first.cached, false);
  assert.equal(first.result.analysis.source, 'audio');
  assert.equal(first.keyboard.kind, 'no-lit-keyboard');
  assert.equal(await page.$eval('#pedagogie-redo-btn', (b) => b.hidden), false);
  assert.match(await page.$eval('#pedagogie-status', (node) => node.textContent), /Pas de clavier lumineux à l’écran/);

  // Comparaison avec la chaîne déjà utilisée avant l'extraction de la file, sur le même MP4.
  const baseline = await page.evaluate(async (file) => {
    const { normalizeAnalyzerChords } = await import('/pedagogie/audio-fallback.js');
    const { buildAudioOnlyAnalysis } = await import('/pedagogie/video-analysis.js');
    const { normalizeTranscription } = await import('/pedagogie/transcription.js');
    const { READING_REVISION } = await import('/pedagogie/tutorial-memory.js');
    const api = window.electronAPI;
    const image = await api.pedagogie.analyzeVideo(file, { sampleFps: 8 });
    const audio = await api.analyzer.processFile(file, { analyzeBass: false, observationMode: 'posthoc_discriminator' });
    const narration = normalizeTranscription(await api.pedagogie.transcribeVideo(file, {}));
    const analysis = buildAudioOnlyAnalysis({
      reason: image.reason, audioSegments: normalizeAnalyzerChords(audio), key: audio.key, narration,
    });
    analysis.readingRevision = READING_REVISION;
    return analysis;
  }, imported);
  assert.deepEqual(first.result.analysis, baseline);
  assert.ok(baseline.segments.length > 0, 'Le repli audio doit produire des accords.');

  await fs.rename(imported, moved);
  const foundAfterRename = await page.evaluate(async () => (await import('/pedagogie/tutorial-jobs.js')).listAnalyzedTutorials());
  assert.equal(foundAfterRename[0]?.path, moved);
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'pedagogie' } })));
  const rows = '#pedagogie-library-list .tr-library-row';
  await page.waitForFunction((selector, p) => [...document.querySelectorAll(selector)].some((row) => row.dataset.path === p), {}, rows, moved);
  await page.$eval('#pedagogie-library-btn', (button) => button.click());
  await page.evaluate((selector, p) => [...document.querySelectorAll(selector)].find((row) => row.dataset.path === p)
    .querySelector('[data-action="open"]').click(), rows, moved);
  const cached = await waitFinished(moved);
  assert.equal(cached.cached, true);
  assert.equal(cached.key, first.key);
  assert.equal(cached.analyzedAt, first.analyzedAt);
  assert.deepEqual(cached.result.analysis, first.result.analysis);
  assert.equal(await page.evaluate((p) => window.tutorialMediaEvents.some((j) => j.path === p && j.state === 'reading'), moved), false);

  const id = await page.evaluate(async (file) => {
    document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab: 'analysis' } }));
    const { enqueueTutorial } = await import('/pedagogie/tutorial-jobs.js');
    return enqueueTutorial({ path: file });
  }, other);
  const background = await waitFinished(other);
  assert.equal(background.id, id);
  assert.equal(background.cached, false);
  assert.equal(await page.$eval('.tab-btn[data-tab="analysis"]', (b) => b.classList.contains('active')), true);
  const states = await page.evaluate((jobId) => window.tutorialMediaEvents.filter((j) => j.id === jobId).map((j) => j.state), id);
  assert.deepEqual([...new Set(states)], ['queued', 'reading', 'listening', 'guide', 'ready']);
  const list = await page.evaluate(async () => (await import('/pedagogie/tutorial-jobs.js')).listAnalyzedTutorials());
  assert.equal(list.length, 2);
  assert.deepEqual(list.map(({ key }) => key), [background.key, first.key]);
  assert.ok(list.every((item) => item.title && item.duration === 6 && item.thumbnail?.startsWith('data:image/jpeg')));
  assert.equal(mock.requests.length, 0);
  console.log(`Import Pédagogie, repli audio (${baseline.segments.length} segment), renommage, tâche hors onglet et Mes tutos validés.`);
  console.log(root);
} finally {
  await app?.stop();
  await mock.close();
  await server.close();
}
