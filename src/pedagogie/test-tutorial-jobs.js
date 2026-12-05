import assert from 'node:assert/strict';
import { createTutorialJobs } from './tutorial-jobs.js';
import { createTutorialMemory, READING_REVISION } from './tutorial-memory.js';
import { keyboardReading, readTutorial } from './tutorial-reading.js';

const disk = new Map();
const files = {
  readFile: async (path) => disk.get(path),
  writeFile: async (path, data) => disk.set(path, data),
};
const memory = createTutorialMemory(files, '/profil-factice');
const first = '/premier.mp4';
const second = '/deuxième.mp4';
const cancelled = '/annulé.mp4';
const renamed = '/renommé.mp4';
const stamp = { size: 512, mtimeMs: 42, duration: 12 };
const fingerprint = (ch) => `media:${ch.repeat(64)}`;
const api = {
  files, pedagogie: { analyzeVideo: () => {} }, media: {
    fingerprint: async (path) => ({ ...stamp, key: fingerprint(path === first || path === renamed ? 'a' : 'b') }),
  },
};
const result = { analysis: { source: 'audio', readingRevision: READING_REVISION, segments: [] }, narrationView: [], keyboard: { readable: false, kind: 'no-lit-keyboard' } };
const eventTarget = new EventTarget();
const changes = [];
eventTarget.addEventListener('tutorial-job-change', ({ detail }) => changes.push(detail));
let concurrent = 0;
const started = [];
const release = new Map();
const queue = createTutorialJobs({
  getApi: () => api, getMemory: async () => memory, eventTarget,
  read: async ({ path, report, signal }) => {
    concurrent += 1;
    assert.equal(concurrent, 1);
    started.push(path);
    report({ state: 'reading', progress: 0.44, step: 'Lecture des images…' });
    try {
      await new Promise((resolve) => release.set(path, resolve));
      signal.throwIfAborted();
      return result;
    } finally { concurrent -= 1; }
  },
});
const waitJob = (id, accept) => {
  const job = queue.jobOf(id);
  if (accept(job)) return Promise.resolve(job);
  return new Promise((resolve) => {
    const unsubscribe = queue.subscribe((changed) => {
      if (changed.id === id && accept(changed)) { unsubscribe(); resolve(changed); }
    });
  });
};
const waitReady = (id) => waitJob(id, (job) => job.state === 'ready');
const waitReading = (id) => waitJob(id, (job) => job.state === 'reading');

const one = queue.enqueueTutorial({ path: first });
const two = queue.enqueueTutorial({ path: second });
const three = queue.enqueueTutorial({ path: cancelled });
assert.equal(queue.enqueueTutorial({ path: second }), two, 'Un travail identique déjà en attente est partagé.');
await waitReading(one);
assert.equal(queue.jobOf(two).state, 'queued');
assert.ok(queue.cancel(three));
release.get(first)();
const newResult = await waitReady(one);
assert.equal(newResult.result.analysis, result.analysis);
assert.deepEqual(newResult.keyboard, result.keyboard);
assert.ok(newResult.analyzedAt);
await waitReading(two);
const cached = await waitReady(queue.enqueueTutorial({ path: renamed }));
assert.equal(cached.cached, true, 'Un cache est rendu même pendant une autre lecture.');
assert.equal(cached.key, newResult.key);
assert.equal(cached.analyzedAt, newResult.analyzedAt);
assert.ok(queue.cancel(two));
assert.equal(queue.jobOf(two).cancelled, true);
const retry = queue.enqueueTutorial({ path: second, force: true });
assert.deepEqual(started, [first, second]);
release.get(second)();
await waitReading(retry);
release.get(second)();
await waitReady(retry);
assert.deepEqual(started, [first, second, second]);
assert.equal(queue.jobOf(three).state, 'failed');
assert.ok(!changes.some((job) => job.id === three && job.state === 'reading'));
assert.deepEqual([...new Set(changes.filter((job) => job.id === one).map((job) => job.state))], ['queued', 'reading', 'guide', 'ready']);

const youtubeId = 'AbCdE_0-123';
const youtubePath = '/vidéo YouTube.mp4';
let progressListener;
let downloads = 0;
api.media.onYoutubeProgress = (fn) => { progressListener = fn; return () => { progressListener = null; }; };
api.media.downloadYoutube = async ({ id }) => {
  downloads += 1;
  progressListener({ id, fraction: 0.6, step: 'download' });
  progressListener({ id, fraction: 1, step: 'done' });
  return { path: youtubePath, youtubeId, title: 'Une leçon publique', duration: 12 };
};
const youtube = queue.enqueueTutorial({ youtubeUrl: `https://www.youtube.com/watch?v=${youtubeId}` });
await waitReading(youtube);
release.get(youtubePath)();
const analyzedYoutube = await waitReady(youtube);
assert.equal(analyzedYoutube.key, `youtube:${youtubeId}`);
assert.equal(analyzedYoutube.title, 'Une leçon publique');
assert.equal(progressListener, null);
assert.ok(changes.some((job) => job.id === youtube && job.state === 'downloading' && job.progress > 0));
const foundYoutube = await waitReady(queue.enqueueTutorial({ youtubeUrl: `https://youtu.be/${youtubeId}` }));
assert.equal(foundYoutube.cached, true);
assert.equal(downloads, 1);
const noKeyboardDetails = 'detectSynthesiaGeometry:NoStrikeLine; detectStaticKeyboardGeometry:StaticKeyboardNotFound; detectKeyboardBandGeometry:NoKeyboardBand';
assert.equal(keyboardReading({ reason: noKeyboardDetails }).kind, 'no-lit-keyboard');
assert.equal(keyboardReading({ reason: noKeyboardDetails.replace('NoStrikeLine', 'BlackKeyPattern') }).kind, 'unreliable');

const reading = await readTutorial({
  path: first, duration: 12, signal: new AbortController().signal, report: () => {},
  api: {
    pedagogie: { analyzeVideo: async () => ({ ok: true, implemented: false, reason: 'NoKeyboardRows' }) },
    analyzer: { processFile: async () => ({ chords: [{ chord: 'C7', startTime: 0, endTime: 2 }] }) },
  },
});
assert.deepEqual(reading.keyboard, { readable: false, reason: 'NoKeyboardRows', kind: 'no-lit-keyboard' });
assert.equal(reading.analysis.source, 'audio');
assert.equal(reading.analysis.segments[0].chord.label, 'C7');
assert.match(reading.status.message, /Pas de clavier lumineux à l’écran/);
console.log('File, annulations, réutilisation et repli audio validés.');
