import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import { realHome } from './test-root.mjs';

const root = createTestRoot('tutorial-long');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await pause(500);
  }
  throw new Error('Délai dépassé dans l’essai du tutoriel long.');
}
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.OMP_NUM_THREADS = "2";
process.env.MKL_NUM_THREADS = "2";
process.env.OPENBLAS_NUM_THREADS = "2";
process.env.HF_HUB_OFFLINE = '1';
process.env.HF_HUB_CACHE = path.join(realHome, '.cache/huggingface/hub');
const checkpointDir = 'piano_transcription_inference_data';
const checkpoint = 'note_F1=0.9677_pedal_F1=0.9186.pth';
const installed = path.join(realHome, checkpointDir, checkpoint);
assert.ok((await fs.stat(installed)).size >= 160_000_000, 'Le modèle piano local doit être complet.');
const profileModel = path.join(root, 'home', checkpointDir);
await fs.mkdir(profileModel, { recursive: true });
await fs.symlink(installed, path.join(profileModel, checkpoint));
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
const draw = (x, y, w, h, color, enable = '') => `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${color}:t=fill${enable}`;
const keys = [
  draw(0, 152, 420, 88, 'white'),
  ...Array.from({ length: 28 }, (_, i) => draw(i * 15, 152, 1, 88, 'gray')),
  ...Array.from({ length: 28 }, (_, i) => [0, 1, 3, 4, 5].includes(i % 7)
    ? draw(i * 15 + 11, 152, 8, 52, 'black') : null).filter(Boolean),
  ...[8, 10, 12].map((i) => draw(i * 15 + 1, 205, 13, 35, 'lime', ":enable='between(mod(t,4),2,3.8)'")),
].join(',');
const seed = path.join(root, 'seed.mp4');
ffmpeg('-f', 'lavfi', '-i', 'color=c=navy:s=420x240:r=24:d=12',
  '-f', 'lavfi', '-i', "flite=text='Here is the melody of the example':voice=slt,apad",
  '-f', 'lavfi', '-i', 'aevalsrc=0.1*(sin(2*PI*261.63*t)+sin(2*PI*329.63*t)+sin(2*PI*392*t))*between(mod(t\\,4)\\,2\\,3.8):d=12',
  '-vf', keys, '-filter_complex', '[1:a][2:a]amix=inputs=2[a]',
  '-map', '0:v', '-map', '[a]', '-t', '12', '-c:v', 'libx264', '-threads', '2', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', seed);

let server;
let app;
try {
  server = await createTestServer(root);
  app = await launchIsolatedApp({ root, devServer: true, devUrl: server.url });
  const base = path.join(app.home, 'PianoJazzChords');
  const source = path.join(base, 'tuto-synthetique.mp4');
  await fs.mkdir(base, { recursive: true });
  const benchmark = process.env.PJC_TUTORIAL_BENCH === '1';
  const regional = process.env.PJC_TUTORIAL_REGION === '1';
  const seconds = benchmark ? 60 : 720;
  ffmpeg('-stream_loop', '-1', '-i', seed, '-t', String(seconds), '-c', 'copy', source);
  if (benchmark) {
    await app.page.evaluate((file) => {
      window.benchmark = null;
      window.benchmarkTimes = {};
      void (async () => {
        const api = window.electronAPI;
        const elapsed = window.benchmarkTimes;
        const time = async (label, work) => {
          const start = performance.now();
          const value = await work();
          elapsed[label] = (performance.now() - start) / 1000;
          return value;
        };
        const image = await time('image', () => api.pedagogie.analyzeVideo(file, { sampleFps: 8 }));
        const speech = await time('parole', () => api.pedagogie.transcribeVideo(file));
        const piano = await time('piano', () => api.pedagogie.transcribePiano(file));
        const audio = await time('lectureAudio', () => api.analyzer.processFile(file, { analyzeBass: false, observationMode: 'posthoc_discriminator' }));
        const { alignNarration } = await import('/pedagogie/transcription.js');
        const { reconcileWithSound } = await import('/pedagogie/sound-reconcile.js');
        const { buildDrawnVideoAnalysis } = await import('/pedagogie/drawn-video-analysis.js');
        await time('rapprochement', () => {
          if (!image.implemented) return;
          const built = buildDrawnVideoAnalysis({ samples: image.samples, geometry: image.geometry, sampleInterval: image.sampleInterval });
          alignNarration(speech.segments, built.segments);
          reconcileWithSound(built.noteEvents, piano.notes);
        });
        return { elapsed, image: image.implemented || image.reason, duration: image.video?.duration,
          speech: speech.available ? speech.segments.length : speech.reason,
          piano: piano.available ? piano.notes.length : (piano.detail || piano.reason), chords: audio.chords.length };
      })().then((metrics) => { window.benchmark = { metrics }; }, (error) => { window.benchmark = { error: error.message }; });
    }, source);
    const { metrics, error } = await waitFor(() => app.page.evaluate(() => window.benchmark), 900_000);
    assert.ifError(error);
    console.log(JSON.stringify(metrics, null, 2));
    assert.equal(metrics.image, true);
    assert.ok(metrics.speech > 0 && metrics.piano > 0, 'Parole et notes réellement transcrites.');
  } else {
    const { page } = app;
    const duration = await page.evaluate(async (file) => (await window.electronAPI.media.fingerprint(file)).duration, source);
    assert.ok(Math.abs(duration - 720) < 1);
    await page.evaluate(async (file) => {
      window.tutorialEvents = [];
      document.addEventListener('tutorial-job-change', ({ detail: job }) => window.tutorialEvents.push({
        state: job.state, step: job.step, status: job.status, coverage: job.result?.analysis?.coverage,
      }));
      const { openTutorialAnywhere } = await import('/ui/pedagogie-tab.js');
      openTutorialAnywhere(file);
    }, source);
    const estimate = await waitFor(() => page.evaluate(() => {
      const node = document.getElementById('pedagogie-analysis-estimate');
      return node?.getClientRects().length && node.textContent;
    }));
    assert.match(estimate, /Analyse complète : environ \d+ min/);
    await waitFor(() => page.$eval('#pedagogie-video-player', (video) => video.readyState >= 1));
    const position = regional ? 302 : 360;
    await page.$eval('#pedagogie-video-player', (video, time) => { video.currentTime = time; }, position);
    await waitFor(() => page.$eval('#pedagogie-video-player', (video, time) => !video.seeking && video.currentTime > time - 1, position));
    if (regional) {
      await page.click('#pedagogie-analyze-region');
      const box = await (await page.$('.passage-timeline-track')).boundingBox();
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + box.width * 293 / duration, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 307 / duration, y, { steps: 8 });
      await page.mouse.up();
      assert.equal(await page.$eval('#pedagogie-analyze-selection', (button) => button.disabled), false);
      await page.click('#pedagogie-analyze-selection');
    } else await page.click('#pedagogie-analyze-all');
    let printed = '';
    const last = await waitFor(async () => {
      const event = await page.evaluate(() => window.tutorialEvents.at(-1));
      if (event?.step !== printed) { console.log(new Date().toISOString(), event?.step); printed = event?.step; }
      return ['ready', 'failed'].includes(event?.state) && event;
    }, 3_600_000);
    assert.equal(last.state, 'ready', JSON.stringify(last));
    const states = await page.evaluate(() => window.tutorialEvents);
    const first = states.find((event) => event.coverage).coverage;
    if (regional) {
      assert.deepEqual(first, last.coverage);
      assert.ok(Math.abs(last.coverage[0].start - 293) < 3 && Math.abs(last.coverage[0].end - 307) < 3);
    } else {
      assert.deepEqual(first, [{ start: 300, end: 600 }]);
      assert.deepEqual(last.coverage, [{ start: 0, end: duration }]);
    }
    assert.deepEqual(await fs.readdir(path.join(base, '.work-transcribe')), []);
    console.log(JSON.stringify({ estimate, last }, null, 2));
  }
} finally {
  await app?.stop();
  await server?.close();
}
