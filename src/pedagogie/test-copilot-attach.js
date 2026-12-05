import assert from 'node:assert/strict';
import { createCopilotAttachments, tutorialAttachmentRoutes } from './copilot-attach.js';
import { resolveAttachmentContext } from './copilot-context.js';
import { addAttachment, removeAttachment, updateAttachment } from './conversation-attachments.js';
import { getTutorialMemory } from './tutorial-jobs.js';
import { READING_REVISION } from './tutorial-memory.js';
import { analysisGridContext, readAnalysisGrids, readMyPlayingList, readStudioTrack, readStudioTracks } from './copilot-attachment-sources.js';

const bus = new EventTarget();
const conversations = { A: { attachments: [] }, B: { attachments: [] } };
let current = 'A';
let selection;
const publish = (conversationId) => bus.dispatchEvent(new CustomEvent('copilot-attachments-change', {
  detail: { conversationId, attachments: structuredClone(conversations[conversationId].attachments) },
}));
function edit(id, mutate) {
  const entry = conversations[id];
  const attachments = mutate(entry);
  if (attachments === entry.attachments) return false;
  entry.attachments = attachments;
  publish(id);
  return true;
}
const take = { events: [{ type: 'note_on', note: 60, velocity: 80, time: 0 }, { type: 'note_off', note: 60, time: 1 }], duration: 1 };
let capturing = false;
const copilot = {
  addConversationAttachment: async (item, id = current) => edit(id, (entry) => addAttachment(entry, item)),
  updateConversationAttachment: async (key, patch, id = current) => edit(id, (entry) => updateAttachment(entry, key, patch)),
  removeConversationAttachment: async (key, id = current) => edit(id, (entry) => removeAttachment(entry, key)),
  toggleReviewCapture: async () => { capturing = !capturing; return capturing ? null : take; },
};
const subscribers = new Set();
const jobs = new Map();
const cancelled = [];
const emit = (job) => {
  jobs.set(job.id, job);
  for (const listener of subscribers) listener(job);
};
const key = 'media:' + 'a'.repeat(64);
const keyboard = { readable: false, kind: 'no-lit-keyboard', reason: 'NoStrikeLine' };
const fixture = { key, path: '/profil/vidéo.mp4', title: 'Une leçon', keyboard };
const grid = { id: 'morceau.pjc.json', title: 'Une grille', analysis: { duration: 26 } };
const sources = {
  readMyPlayingList: async () => [{ id: 'Session_001', title: 'Essai', duration: 1 }],
  readPlayingSession: async (id) => id === 'Session_001' ? { ...take, sessionId: id, name: 'Essai' } : null,
  readStudioTracks: async () => [{ id: 'Track_001', stems: [{ id: 'piano', title: 'Piano' }] }],
  readStudioTrack: async (id, stem) => ({ name: stem + ' de ' + id, duration: 3, summary: 'Relevé absent.' }),
  readAnalysisGrids: async () => [grid],
  analysisGridContext: () => ({ key: 'Do', tempo: 100, chords: [{ start: 0, label: 'C7' }] }),
};
const attach = createCopilotAttachments({
  getCopilot: async () => copilot, eventTarget: bus, getElectron: () => ({ studio: { selectVideoFile: () => selection } }),
  readers: sources, analyzedTutorial: async (requested) => requested === key ? fixture : null, isCapturing: () => capturing,
  jobs: {
    findAnalyzedTutorial: async (path) => path === '/connue.mp4' ? fixture : null,
    enqueueTutorial: ({ path, youtubeUrl }) => {
      const id = 'travail-' + jobs.size;
      emit({ id, path, youtubeUrl, state: 'queued', progress: 0, step: 'En attente' });
      return id;
    },
    jobOf: (id) => jobs.get(id),
    subscribe: (listener) => { subscribers.add(listener); return () => subscribers.delete(listener); },
    cancel: (id) => cancelled.push(id),
  },
});
const item = (id, owner = 'A') => conversations[owner].attachments.find((attachment) => attachment.id === id);

let picked;
selection = new Promise((resolve) => { picked = resolve; });
const videoPending = attach.attachVideoFile();
await new Promise(setImmediate);
current = 'B';
picked('/à-lire.mp4');
const video = await videoPending;
emit({ ...jobs.get('travail-0'), state: 'listening', progress: 0.63, step: 'Écoute du son…' });
assert.equal(item(video.id).step, 'Écoute du son…');
assert.equal(item(video.id).progress, 0.63);
emit({ id: 'travail-0', ...fixture, state: 'ready', progress: 1, step: 'Guide prêt' });
assert.equal(item(video.id).status, 'ready');
assert.deepEqual(item(video.id).keyboard, keyboard);
assert.equal(item(video.id, 'B'), undefined);
assert.equal(typeof tutorialAttachmentRoutes(item(video.id)).sendToAnalysis, 'function');
assert.equal(typeof tutorialAttachmentRoutes(item(video.id)).sendToStudio, 'function');

const known = await attach.attachVideoFile('/connue.mp4');
const readyByKey = await attach.attachAnalyzedTutorial(key);
assert.equal(known.status, 'ready');
assert.equal(readyByKey.status, 'ready');
assert.equal(readyByKey.ref.key, key);
assert.equal(jobs.size, 1, 'Un tuto déjà lu ne démarre aucun travail.');

const youtube = await attach.attachYoutube('https://youtu.be/AbCdE_0-123');
emit({ ...jobs.get('travail-1'), state: 'downloading', step: 'Téléchargement de la vidéo YouTube…', progress: 0.2 });
assert.match(item(youtube.id, 'B').step, /Téléchargement/);
await copilot.removeConversationAttachment(youtube.id, 'B');
assert.deepEqual(cancelled, ['travail-1']);
emit({ ...jobs.get('travail-1'), state: 'ready', progress: 1 });
assert.equal(item(youtube.id, 'B'), undefined);
const privateVideo = await attach.attachYoutube('https://youtu.be/AbCdE_0-123');
emit({ ...jobs.get('travail-2'), state: 'failed', error: 'Cette vidéo YouTube est privée.' });
assert.equal(item(privateVideo.id, 'B').status, 'failed');
assert.match(item(privateVideo.id, 'B').error, /privée/);
assert.equal((await attach.attachYoutube('https://example.test/')).status, 'failed');

assert.equal((await attach.listMyPlaying())[0].id, 'Session_001');
const session = await attach.attachSession('Session_001');
assert.equal(session.status, 'ready');
assert.ok(session.ref.fingerprint);
assert.equal((await attach.attachSession('introuvable')).status, 'failed');
const started = await attach.startPlayingCapture();
assert.equal(started.status, 'processing');
assert.equal((await attach.startPlayingCapture()).status, 'failed');
const stopped = await attach.stopPlayingCapture();
assert.deepEqual(stopped.ref.take.events, take.events);
const takeContext = await resolveAttachmentContext(stopped);
assert.ok(takeContext.lines.length);
assert.equal(takeContext.events, stopped.ref.take.events);

assert.equal((await attach.listStudioTracks())[0].stems[0].id, 'piano');
const studio = await attach.attachStudioTrack('Track_001', 'piano');
assert.equal(studio.status, 'ready');
assert.equal(studio.ref.stem, 'piano');
assert.match((await resolveAttachmentContext(studio)).summary, /absent/);
assert.equal((await attach.listAnalysisGrids())[0].id, grid.id);
const analysis = await attach.attachAnalysisGrid(grid.id);
assert.equal((await resolveAttachmentContext(analysis)).chords[0].label, 'C7');
assert.equal((await attach.attachAnalysisGrid('inconnue')).status, 'failed');

const long = await resolveAttachmentContext({ kind: 'analysis', status: 'ready', title: 'Une longue grille', ref: { key: 'test', context: {
  chords: Array.from({ length: 300 }, (_, i) => ({ label: 'Dm7', start: i })),
  lines: Array(200).fill('a'.repeat(10000)),
} } });
assert.equal(long.chords.length, 36);
assert.ok(long.lines.some((line) => /36 accords sur 300/.test(line)));
assert.ok(JSON.stringify(long).length < 7000);
assert.equal(await resolveAttachmentContext({ kind: 'tutorial', status: 'processing' }), null);

const filesOnDisk = new Map();
globalThis.window = { electronAPI: { files: {
  homeDir: async () => '/test',
  readFile: async (path) => filesOnDisk.get(path),
  writeFile: async (path, data) => filesOnDisk.set(path, data),
} } };
const memory = await getTutorialMemory();
const chord = { start: 0, end: 3, chord: { resolved: true, label: 'C' } };
for (const [kind, mediaKey] of [['tutorial', key], ['youtube', 'youtube:AbCdE_0-123']]) {
  await memory.saveAnalysis({
    path: '/ancien.mp4', keyboard,
    analysis: {
      source: 'audio', readingRevision: READING_REVISION, segments: [chord],
      narration: { available: false, reason: 'failed' },
    },
    media: { key: mediaKey, fingerprint: key, duration: 3 }, key: 'Do',
  });
  const result = await resolveAttachmentContext({ kind, status: 'ready', title: 'Tutoriel', ref: { key: mediaKey, path: '/renommé.mp4' } });
  assert.equal(result.type, 'tutorial');
  assert.equal(result.chords[0].label, 'C');
  assert.equal(result.narration.reason, 'failed');
  assert.equal(result.path, '/renommé.mp4');
}
const exercise = await resolveAttachmentContext({
  kind: 'exercise', status: 'ready', title: 'Exercice test',
  ref: { key: 'test', context: { title: 'Exercice test', chords: [{ name: 'C', lh: [48], rh: [64, 67] }] } },
});
assert.deepEqual(exercise.chords[0].rh, [64, 67]);

// Les catalogues et le modèle lisent les formats de fichiers produits par les écrans.
const base = '/test/PianoJazzChords';
const trackDir = base + '/Studio/Track_001';
const mix = trackDir + '/original.mp4';
const projectPath = trackDir + '/original.pjc.json';
const sessionDir = base + '/Sessions/Session_001';
const store = (file, value) => filesOnDisk.set(file, JSON.stringify(value));
store(trackDir + '/metadata.json', { name: 'Essai Studio', duration: 12, region: { confirmed: true, start: 2, end: 9 } });
store(projectPath, {
  schemaVersion: 2, audio: { path: mix, size: 10, modifiedAt: 20 },
  analysis: { duration: 12, tempo: 104, key: 'G', chords: [{ segmentId: 'accord', startTime: 0, endTime: 4, chord: 'C' }] },
  manualChordOverrides: { accord: { root: 7, quality: '7', bass: null } },
  display: { chordGrid: { settings: { tempoOverride: 106, beatsPerBar: 3, beatUnit: 4 } } },
});
store(sessionDir + '/session.json', { id: 'Session_001', name: 'Essai MIDI', duration: 1, date: '2026-12-04', noteCount: 1 });
store(sessionDir + '/metadata.json', {});
store(sessionDir + '/events.json', take.events);
Object.assign(window.electronAPI.files, {
  ensureDir: async () => {},
  readDir: async (folder) => {
    if (folder === base + '/Studio') return [{ name: 'Track_001', isDirectory: true }];
    if (folder === trackDir) return [{ name: 'original.mp4', isFile: true }];
    if (folder === base + '/Sessions') return [{ name: 'Session_001', isDirectory: true }];
    return [];
  },
  stat: async (file) => file === mix ? { size: 10, mtimeMs: 20 } : null,
});
window.electronAPI.studio = { getStems: async () => ({ piano: trackDir + '/stems/piano.wav', bass: null }) };
assert.deepEqual((await readStudioTracks())[0].stems, [{ id: 'piano', title: 'Piano' }]);
const fromDisk = await readStudioTrack('Track_001', 'piano');
assert.equal(fromDisk.duration, 7);
assert.equal(fromDisk.tempo, 106);
assert.equal(fromDisk.chords[0].label, 'G7');
assert.match(fromDisk.summary, /morceau original/);
const diskGrid = (await readAnalysisGrids())[0];
assert.equal(diskGrid.id, projectPath);
assert.match(analysisGridContext(diskGrid).lines[0], /3\/4/);
assert.equal((await readMyPlayingList())[0].title, 'Essai MIDI');
assert.equal((await resolveAttachmentContext(session)).events[0].note, 60);
store(sessionDir + '/events.json', take.events.map((event) => ({ ...event, note: 65 })));
assert.equal(await resolveAttachmentContext(session), null, 'Un ID de session réutilisé ne change pas la source de l’échange.');

console.log('Pièces jointes, origines, annulation et relevés bornés validés.');
