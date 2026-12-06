import assert from 'node:assert/strict';
import { createBlankFrame, fillRect } from './frame.js';
import { pianoRollGeometry, readRollBars, rollNoteEvents } from './piano-roll.js';
import { IMAGE_READING_FAILED } from './sound-reconcile.js';
import { IMAGE_READER_REVISION } from './tutorial-memory.js';
import { readTutorial } from './tutorial-reading.js';
import { passageExample } from './teacher-notes.js';
import { sendCopilotMessage } from './copilot-client.js';
import { createDemoPlayer } from '../exercise-demo-player.js';
import { mergeTutorialParts, tutorialPart } from './tutorial-chunks.js';

const geometry = {
  strikeY: 210, whiteWidth: 14, lowestMidi: 36, highestMidi: 72,
  whiteKeys: [{ midi: 36, center: 20, left: 13, right: 27 }, { midi: 72, center: 63, left: 56, right: 70 }],
  blackKeys: [{ midi: 37, center: 34, left: 30, right: 38 }],
};
const roll = pianoRollGeometry([], geometry);
const speed = 160;
const observations = [];
const notes = Array.from({ length: 4 }, (_, i) => [
  { midi: 36, start: 0.75 + i * 0.85, end: 1.15 + i * 0.85, color: [15, 110, 220] },
  { midi: 72, start: 0.95 + i * 0.85, end: 1.22 + i * 0.85, color: [50, 220, 100] },
]).flat();
notes.push({ midi: 37, start: 1.15, end: 1.5, color: [240, 240, 240], outline: true });
for (let i = 0; i < 36; i++) {
  const t = i / 8;
  const frame = createBlankFrame(90, 245, [14, 14, 14]);
  for (const n of notes) {
    const lane = roll.lanes.find(({ midi }) => midi === n.midi);
    const top = Math.round(roll.strike - (n.end - t) * speed);
    const bottom = Math.round(roll.strike - (n.start - t) * speed);
    if (bottom < 0 || top >= roll.strike) continue;
    const h = Math.min(bottom, roll.strike) - top;
    if (n.outline) {
      fillRect(frame, lane.left, top, 2, h, n.color);
      fillRect(frame, lane.right - 2, top, 2, h, n.color);
    } else fillRect(frame, lane.left, top, lane.right - lane.left, h, n.color);
  }
  fillRect(frame, 0, roll.strike, 90, 5, [255, 255, 255]);
  // Repère fixe qui passe tous les seuils de forme, mais jamais celui de vitesse.
  fillRect(frame, 13, 135, 14, 16, [220, 220, 220]);
  observations.push({ t, bars: readRollBars(frame, roll) });
}
const measured = rollNoteEvents(observations, roll, 4.5);
assert.ok(measured);
assert.ok(Math.abs(measured.speed - speed) < 3, String(measured.speed));
assert.equal(measured.notes.length, notes.length);
for (const n of notes) {
  const got = measured.notes.find((note) => note.midi === n.midi && Math.abs(note.start - n.start) < 0.04);
  assert.ok(got, JSON.stringify(n));
  assert.ok(Math.abs(got.end - n.end) < 0.045, JSON.stringify(got));
  assert.equal(got.hand, n.midi === 37 ? null : n.midi === 36 ? 'lh' : 'rh');
}
assert.equal(rollNoteEvents(observations.map(({ t }) => ({ t, bars: observations[0].bars })), roll, 4.5), null);

const image = Array.from({ length: 8 }, (_, i) => ({ midi: 48 + i, start: i, end: i + 0.4 }));
const extra = Array.from({ length: 64 }, (_, i) => ({ midi: 72 + i % 12, start: i * 0.16, end: i * 0.16 + 0.12 }));
const sound = [...image, ...extra].map(({ midi, start, end }) => ({ midi, onset: start, offset: end, velocity: 80 }));
const job = await readTutorial({
  api: { pedagogie: {
    analyzeVideo: async () => ({ ok: true, implemented: true, readerRevision: IMAGE_READER_REVISION, rollNotes: image,
      geometry, video: { duration: 11 } }),
    transcribePiano: async () => ({ available: true, notes: sound }),
  } },
  path: '/test/solo.mp4', duration: 11, signal: new AbortController().signal, report: () => {},
});
assert.equal(job.notesUnavailable, IMAGE_READING_FAILED);
assert.equal(job.analysis.soundCheck.reason, 'sparse-image');
assert.deepEqual(job.analysis.noteEvents, []);
assert.deepEqual(job.analysis.segments, []);
assert.equal(job.keyboard.readable, false);
const incomplete = mergeTutorialParts([tutorialPart(job, { start: 0, end: 11, readStart: 0 }, 11)], 11);
assert.deepEqual(incomplete.analysis.coverage, []);
assert.equal(incomplete.notesUnavailable, IMAGE_READING_FAILED);

const replay = passageExample([{ midi: 60, start: 12, end: 12.5 }, { midi: 62, start: 93, end: 94 }],
  { start: 0, end: 110, preserveTiming: true, pedals: [] });
assert.equal(replay.beats, 110);
assert.deepEqual(replay.timeMap, [[0, 0], [110, 110]]);
const scheduled = [];
const player = createDemoPlayer({ send: () => {}, setTimer: (_fn, delay) => scheduled.push(delay), clearTimer: () => {}, now: () => 0 });
player.play(replay, { tempo: 60 });
assert.equal(player.duration(), 110);
assert.ok(scheduled.at(-1) >= 110000);
player.stop();
assert.deepEqual(replay.events.filter(({ type }) => type === 'noteOn').map(({ time }) => time), [12, 93]);
assert.match(passageExample(image, { start: 0, end: 11 }).subtitle, /Durée du rejeu/);
const failedContext = { type: 'tutorial', duration: 11, noteEvents: [], notesUnavailable: job.notesUnavailable };
for (const message of ['Analyse le jeu du pianiste', 'Rejoue le passage de 0:00 à 0:10']) {
  const reply = await sendCopilotMessage({ message, messages: [], context: failedContext });
  assert.equal(reply.content, IMAGE_READING_FAILED);
  assert.equal(reply.toolResult.example, null);
  assert.equal(reply.toolResult.coverAnalysis, undefined);
}
const limited = await sendCopilotMessage({
  message: 'Rejoue le passage de 0:00 à 0:15', messages: [],
  context: { type: 'tutorial', noteEvents: image, duration: 11, chords: [] },
});
assert.equal(limited.toolResult.example.beats, 11);
assert.match(limited.content, /s’arrête à 0:11/);
console.log('✓ Défilement, durées et hauteurs, barres creuses, couleurs, couverture insuffisante et rejeu daté');
