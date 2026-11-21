// Un faux lecteur vérifie les transitions ; le lecteur et les captures réels restent en Electron isolé.
import assert from 'node:assert/strict';
import { bindTutorialTransport } from './components/tutorial-transport.js';
class Control extends EventTarget {
  constructor() { super(); this.attributes = {}; this.dataset = {}; this.hidden = false; this.value = 1; }
  setAttribute(key, value) { this.attributes[key] = value; }
  querySelectorAll() { return this.buttons || []; }
  closest() { return this.source ? { dataset: { source: this.source } } : null; }
}
const before = { document: globalThis.document, performance: globalThis.performance };
const doc = new EventTarget();globalThis.document = doc;
let now = 0;globalThis.performance = { now: () => now };
const controls = Object.fromEntries(['play', 'back', 'time', 'modes', 'volume', 'mute'].map((key) => [key, new Control()]));
controls.modes.buttons = ['video', 'replay'].map((source) => { const control = new Control();control.dataset.source = source;return control; });
const video = new Control();Object.assign(video, { paused: true, muted: false, volume: .45, duration: 100, seeking: false });
let at = 0, seeks = 0;
Object.defineProperty(video, 'currentTime', { get: () => at, set(value) { at = value; seeks += 1; } });
video.pause = () => { video.paused = true; };video.play = () => { video.paused = false; return Promise.resolve(); };
let path = '/tutoriel.mp4';
const root = { querySelector: (id) => controls[id.replace('#pedagogie-transport-', '')], closest: () => ({ dataset: { trainingView: 'pedagogie' } }) };
const emit = (name, detail) => doc.dispatchEvent(new CustomEvent(name, { detail }));
const starts = [], commands = [];
doc.addEventListener('copilot-play-example', (e) => starts.push(e.detail));
doc.addEventListener('copilot-example-control', (e) => commands.push(e.detail));
try {
  const transport = bindTutorialTransport({ root, video, getPath: () => path });
  const first = { id: 'premier', path, example: { tutorialStart: 10, timeMap: [[0, 10], [5, 15], [5.5, 20], [10, 24.5]], markers: [{ at: 5, until: 5.5 }], tempo: 60, beats: 10, events: [{ time: 10 }] } };
  emit('pedagogie-replay-available', first);
  assert.equal(starts.length, 0, 'Un rejeu produit ne démarre pas seul');assert.equal(video.muted, true);
  controls.play.dispatchEvent(new Event('click'));assert.equal(starts[0].id, 'premier');
  emit('copilot-example-state', { id: 'premier', playing: true });
  now = 1000;emit('copilot-example-progress', { id: 'premier', position: 1, paused: false });assert.equal(at, 11);
  const count = seeks;video.seeking = true;now = 2000;emit('copilot-example-frame', { id: 'premier', position: 2 });assert.equal(seeks, count);
  video.seeking = false;now = 2100;emit('copilot-example-frame', { id: 'premier', position: 3 });assert.equal(at, 13);
  now = 2200;emit('copilot-example-frame', { id: 'premier', position: 4 });assert.equal(at, 13, 'Pas de recalage avant 800 ms');
  now = 3000;emit('copilot-example-frame', { id: 'premier', position: 4 });assert.equal(at, 14);
  const beforePause = seeks;
  now = 4000;emit('copilot-example-frame', { id: 'premier', position: 5.2 });assert.equal(seeks, beforePause, 'Pas de sauts pendant la pause raccourcie');
  now = 4100;emit('copilot-example-frame', { id: 'premier', position: 5.6 });assert.equal(seeks, beforePause + 1, 'Un seul saut à la sortie de la pause');
  now = 4150;emit('copilot-example-frame', { id: 'premier', position: 5.7 });assert.equal(seeks, beforePause + 1);
  const second = { ...first, id: 'second' };emit('pedagogie-replay-play', second);assert.equal(starts.at(-1).id, 'second', 'Une autre carte utilise le même lecteur');
  assert.ok(commands.some((command) => command.id === 'premier' && command.action === 'pause'));
  transport.videoMode();assert.equal(video.muted, false);assert.equal(video.volume, .45);
  emit('pedagogie-replay-available', { ...first, id: 'autre', path: '/autre.mp4' });assert.equal(transport.isReplay(), false);
  transport.reset();assert.equal(controls.modes.hidden, true);
  console.log('Transport : absence d’autoplay, changement de carte, mute/volume, seuil de dérive, seeking, délai et reset vérifiés.');
} finally { globalThis.document = before.document;globalThis.performance = before.performance; }
