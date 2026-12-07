import assert from 'node:assert/strict';
import { createTutorialJobs } from './tutorial-jobs.js';
import { createTutorialMemory, READING_REVISION, unpackAnalysis, IMAGE_READER_REVISION } from './tutorial-memory.js';
import { coverageText, mergeTutorialParts, selectedTutorialSeconds, tutorialChunks, tutorialPart, tutorialRanges } from './tutorial-chunks.js';
import { inferredTutorialChapters } from './tutorial-chapters.js';
import { formatTutorialRangeTime, parseTutorialRange } from './tutorial-clock.js';
import { tutorialEstimate } from './tutorial-duration.js';
import { tutorialClipArgs } from '../../electron/tutorial-clip.js';

const chunks = tutorialChunks(7200, { startAt: 600 });
assert.equal(chunks.length, 24);
assert.deepEqual(chunks[0], { start: 600, end: 900, readStart: 597, readEnd: 903 });
assert.deepEqual(chunks.at(-2), { start: 0, end: 300, readStart: 0, readEnd: 303 });
assert.deepEqual(chunks.at(-1), { start: 300, end: 600, readStart: 297, readEnd: 603 });
assert.equal(chunks[21].readEnd, 7200);
assert.throws(() => tutorialClipArgs('test.mp4', 'morceau.mp4', 0, 900));
assert.equal(tutorialClipArgs('test.mp4', 'morceau.mp4', 597, 903).includes('306'), true);

assert.deepEqual(tutorialChunks(720, { target: { start: 278, end: 421 }, completed: [{ start: 300, end: 395 }] }), [
  { start: 278, end: 300, readStart: 278, readEnd: 303 },
  { start: 395, end: 421, readStart: 392, readEnd: 421 },
]);
const manual = [['47:00', '55:00'], ['30:00', '40:00']].map(([start, end]) => parseTutorialRange(start, end, 3710));
assert.deepEqual(manual, [{ start: 2820, end: 3300 }, { start: 1800, end: 2400 }]);
assert.deepEqual(tutorialChunks(3710, { ranges: manual, startAt: 1800 }), [
  { start: 2820, end: 3120, readStart: 2820, readEnd: 3123 },
  { start: 3120, end: 3300, readStart: 3117, readEnd: 3300 },
  { start: 1800, end: 2100, readStart: 1800, readEnd: 2103 },
  { start: 2100, end: 2400, readStart: 2097, readEnd: 2400 },
]);
assert.equal(coverageText(manual, 3710), 'Passages analysés : 30:00–40:00, 47:00–55:00');
assert.equal(tutorialEstimate(selectedTutorialSeconds(manual)), 46);
assert.equal(selectedTutorialSeconds([...manual, { start: 3050, end: 3150 }], [{ start: 2820, end: 3120 }]), 780);
assert.deepEqual(parseTutorialRange('0:00', '61:50', 3710), { start: 0, end: 3710 });
assert.deepEqual(parseTutorialRange('3:00,1', formatTutorialRangeTime(185.555), 720), { start: 180.1, end: 185.555 });
for (const [start, end] of [['1:60', '5:00'], ['10:00', '1:00'], ['1:00', '12:01'], ['', '2:00']]) {
  assert.equal(parseTutorialRange(start, end, 720), null);
}
assert.equal(tutorialRanges([{ start: -1, end: 20 }], 720), null);
assert.equal(tutorialRanges([], 720), null);
const blank = (source = 'video') => ({
  analysis: { source, notesSource: source === 'video' ? 'image' : 'son', imageReaderRevision: IMAGE_READER_REVISION, readingRevision: READING_REVISION,
    segments: [], noteEvents: [], narration: { available: true, segments: [] } },
  narrationView: [], keyboard: { readable: true, kind: 'lit-keyboard' },
});
const first = blank();
const second = blank();
first.analysis.noteEvents = [{ start: 299.8, end: 301.4, midi: 60, velocity: 83 }];
second.analysis.noteEvents = [{ start: 2.8, end: 4.4, midi: 60, velocity: 81 }, { start: 4.7, end: 5.2, midi: 60, velocity: 80 }];
first.analysis.narration.segments = [{ start: 299, end: 301, text: 'Changeons de tonalité.' }];
second.analysis.narration.segments = [{ start: 2, end: 4, text: 'Changeons de tonalité.' }];
const [a, b] = tutorialChunks(720);
const partA = tutorialPart(first, a, 720);
const partB = tutorialPart(second, b, 720);
const partial = mergeTutorialParts([partB], 720);
assert.deepEqual(partial.analysis.coverage, [{ start: 300, end: 600 }]);
assert.equal(partial.analysis.noteEvents[0].start, 300, 'Une tenue est disponible dès que son bloc l’est.');
const merged = mergeTutorialParts([partB, partA], 720);
assert.deepEqual(merged.analysis.noteEvents.map(({ start, end, velocity }) => [start, end, velocity]), [[299.8, 301.4, 83], [301.7, 302.2, 80]]);
assert.equal(merged.narrationView.length, 1, 'Une phrase reconnue de part et d’autre de la frontière apparaît une fois.');
assert.deepEqual(merged.analysis.coverage, [{ start: 0, end: 600 }]);
assert.equal(coverageText(merged.analysis.coverage, 720), 'Analysé jusqu’à 10:00');
const separated = mergeTutorialParts([partA, { ...partB, start: 301 }], 720);
assert.deepEqual(separated.analysis.noteEvents.map(({ start, end }) => [start, end]), [[299.8, 300], [301, 301.4], [301.7, 302.2]]);

const harmonicSegments = Array.from({ length: 60 }, (_, i) => ({
  start: i * 2, end: (i + 1) * 2, chord: { resolved: true, label: (i < 30 ? ['C', 'G'] : ['Ab', 'Eb'])[i % 2] },
}));
const inferred = inferredTutorialChapters({ coverage: [{ start: 0, end: 240 }], segments: harmonicSegments,
  parts: [{ start: 0, end: 140, key: 'C' }, { start: 140, end: 240, key: 'Ab' }],
  speech: [{ start: 200, text: 'Maintenant, essayons avec une autre mélodie.' }] });
assert.deepEqual(inferred.map(({ start, title }) => [start, title]), [
  [0, 'Début de la vidéo'], [60, 'Changement de progression repéré'], [140, 'Tonalité estimée : Ab'],
  [200, 'Maintenant, essayons avec une autre mélodie.'],
]);

const store = new Map();
const files = { readFile: async (name) => store.get(name), writeFile: async (name, data) => store.set(name, data) };
const path = '/tuto-long.mp4';
const stat = { key: `media:${'a'.repeat(64)}`, duration: 720, size: 10, mtimeMs: 42 };
const media = { key: stat.key, fingerprint: stat.key, duration: stat.duration, path };
const open = [];
const close = [];
const abort = [];
const api = {
  files, media: { fingerprint: async (name) => ({ ...stat, duration: name === '/trop-long.mp4' ? 7201 : 720 }) },
  pedagogie: {
    analyzeVideo() {},
    openClip: async (_, { start, end }) => { open.push([start, end]); return '/morceau.mp4'; },
    closeClip: async (id) => { close.push(id); },
    cancelClip: async (id) => { abort.push(id); },
  },
};
function waitJob(queue, accept) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { unsubscribe(); reject(new Error('État du tutoriel jamais atteint.')); }, 2000);
    const unsubscribe = queue.subscribe((job) => {
      if (!accept(job)) return;
      clearTimeout(timeout);
      unsubscribe();
      resolve(job);
    });
  });
}
let memory = createTutorialMemory(files, '/factice');
const queueFactory = (read) => createTutorialJobs({ getApi: () => api, getMemory: async () => memory, read });
let readCount = 0;
const queue = queueFactory(async () => {
  readCount += 1;
  return readCount === 1 ? blank() : new Promise(() => {}); // Le processus s’arrête avec le deuxième bloc entamé.
});
const id = queue.enqueueTutorial({ path });
const choice = await waitJob(queue, (job) => job.id === id && job.state === 'choice');
assert.match(choice.step, /^Analyse complète : environ \d+ min$/);
assert.equal(readCount, 0);
assert.equal(queue.confirmTutorial(id, { startAt: 340 }), true);
const available = await waitJob(queue, (job) => job.id === id && job.result);
assert.deepEqual(available.result.analysis.coverage, [{ start: 300, end: 600 }]);
const checkpoint = await memory.loadAnalysis(path, stat, media);
assert.equal(checkpoint.parts.length, 1);
assert.equal(unpackAnalysis({ ...checkpoint, analysis: { ...checkpoint.analysis, readingRevision: READING_REVISION - 1 } }), null);

// Une demande écrite par l’ancienne version reprend sur le même disque.
const { ranges: _, ...oldRequest } = (await memory.readIndex())[path].readingRequest;
await memory.updateCard(path, { readingRequest: { ...oldRequest, target: { start: 0, end: 720 } } });
memory = createTutorialMemory(files, '/factice');
const resumed = queueFactory(async () => blank());
const ready = waitJob(resumed, (job) => job.state === 'ready');
await resumed.resumePendingTutorials();
assert.deepEqual((await ready).result.analysis.coverage, [{ start: 0, end: 720 }]);
assert.deepEqual(open, [[297, 603], [597, 720], [0, 303], [597, 720]]);
assert.equal((await memory.readIndex())[path].readingRequest, null);
assert.equal(close.length, 3);

const selectedPath = '/passage.mp4';
const regional = queueFactory(async ({ signal, originalPath }) => {
  assert.equal(originalPath, selectedPath);
  signal.throwIfAborted();
  return blank();
});
api.media.fingerprint = async (name) => name === selectedPath ? { ...stat, key: `media:${'b'.repeat(64)}` } : { ...stat, duration: 7201 };
const regionId = regional.enqueueTutorial({ path: selectedPath });
await waitJob(regional, (job) => job.id === regionId && job.state === 'choice');
const finishedRegion = waitJob(regional, (job) => job.id === regionId && job.state === 'ready');
assert.ok(regional.confirmTutorial(regionId, { region: { start: 678, end: 698 } }));
assert.deepEqual((await finishedRegion).result.analysis.coverage, [{ start: 678, end: 698 }]);
assert.deepEqual(open.at(-1), [678, 698]);

const cancelled = queueFactory(async ({ signal }) => new Promise((_, reject) => {
  signal.addEventListener('abort', () => reject(signal.reason), { once: true });
}));
const cancelId = cancelled.enqueueTutorial({ path: selectedPath, force: true });
await waitJob(cancelled, (job) => job.id === cancelId && job.state === 'choice');
assert.ok(cancelled.confirmTutorial(cancelId));
await waitJob(cancelled, (job) => job.id === cancelId && job.state === 'reading');
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(cancelled.cancel(cancelId));
assert.deepEqual(abort, [cancelId]);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal((await memory.readIndex())[selectedPath].readingRequest, null);
assert.ok(close.includes(cancelId));

const chapterPath = '/chapitres.mp4';
const chapterStat = { ...stat, key: `media:${'c'.repeat(64)}` };
const chapterPlan = Array.from({ length: 6 }, (_, index) => ({
  start: index * 120, end: (index + 1) * 120, title: `Section ${index + 1}`, source: 'youtube',
}));
api.media.fingerprint = async (name) => name === chapterPath ? chapterStat : { ...stat, duration: 7201 };
await memory.updateCard(chapterPath, { fingerprint: chapterStat.key, chapters: chapterPlan });
let chapterReads = 0;
const chapterQueue = queueFactory(async () => ++chapterReads === 1 ? blank() : new Promise(() => {}));
const chapterId = chapterQueue.enqueueTutorial({ path: chapterPath });
assert.deepEqual((await waitJob(chapterQueue, (job) => job.state === 'choice')).chapters, chapterPlan);
assert.equal(chapterQueue.confirmTutorial(chapterId, { ranges: [] }), false);
assert.ok(chapterQueue.confirmTutorial(chapterId, { ranges: [chapterPlan[5], chapterPlan[2]] }));
const chapterCheckpoint = await waitJob(chapterQueue, (job) => job.result);
assert.deepEqual(chapterCheckpoint.result.analysis.coverage, [{ start: 600, end: 720 }]);
assert.deepEqual((await memory.readIndex())[chapterPath].readingRequest.ranges, [{ start: 600, end: 720 }, { start: 240, end: 360 }]);
memory = createTutorialMemory(files, '/factice');
const chapterResume = queueFactory(async () => blank());
const chaptersReady = waitJob(chapterResume, (job) => job.state === 'ready');
await chapterResume.resumePendingTutorials();
const chaptersResult = (await chaptersReady).result.analysis;
assert.deepEqual(chaptersResult.coverage, [{ start: 240, end: 360 }, { start: 600, end: 720 }]);
assert.deepEqual(chaptersResult.chapters, chapterPlan);
assert.deepEqual(open.slice(-3), [[600, 720], [240, 360], [240, 360]]);
assert.equal((await memory.readIndex())[chapterPath].readingRequest, null);
const followup = chapterResume.enqueueTutorial({ path: chapterPath, ranges: [chapterPlan[4]] });
const extended = await waitJob(chapterResume, (job) => job.id === followup && job.state === 'ready');
assert.deepEqual(extended.result.analysis.coverage, [{ start: 240, end: 360 }, { start: 480, end: 720 }]);
assert.deepEqual(open.at(-1), [480, 600]);

const overId = resumed.enqueueTutorial({ path: '/trop-long.mp4' });
assert.match((await waitJob(resumed, (job) => job.id === overId && job.state === 'failed')).error, /2 heures au plus/);
console.log('Tutoriels longs : fenêtre de lecture, raccords, estimation, sélection, reprise, annulation et chapitres vérifiés.');
