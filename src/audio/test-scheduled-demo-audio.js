import assert from 'node:assert/strict';
import { createDemoPlayer } from '../exercise-demo-player.js';
import { createScheduledVoices } from './scheduled-demo-audio.js';

let time = 0;
const timers = new Map();
let timerId = 0;
const setTimer = (callback, delay) => {
  timers.set(++timerId, { callback, at: time + delay });
  return timerId;
};
function tick(at) {
  time = at;
  for (const [id, timer] of timers) {
    if (timer.at > time) continue;
    timers.delete(id);
    timer.callback();
  }
}

const planned = [];
const shown = [];
const markers = [];
const endings = [];
const audio = {
  now: () => time,
  send(type, a, b, at) { planned.push({ type, a, b, at }); },
  cancelAfter(at) {
    for (let i = planned.length - 1; i >= 0; i--) {
      if (planned[i].at > at) planned.splice(i, 1);
    }
  },
  stop(at) { this.cancelAfter(at); },
};
const player = createDemoPlayer({
  getScheduledAudio: () => audio,
  setTimer,
  clearTimer: (id) => timers.delete(id),
  send: (...event) => shown.push(event),
  onStep: (n) => markers.push(['accord', n]),
  onPassing: (n) => markers.push(['passage', n]),
  onEnd: (reason) => endings.push(reason),
});
const score = {
  beats: 1,
  events: [
    { type: 'sustain', time: 0, value: true },
    { type: 'step', time: 0, step: 0 },
    { type: 'noteOn', time: 0, note: 60, velocity: 0.6 },
    { type: 'noteOn', time: 0, note: 64, velocity: 0.5 },
    { type: 'passing', time: 0.05, passing: 1 },
    { type: 'noteOff', time: 0.08, note: 60, withoutPedalAt: 0.06 },
    { type: 'noteOn', time: 0.09, note: 67, velocity: 0.7 },
    { type: 'noteOff', time: 0.25, note: 64 },
    { type: 'noteOff', time: 0.25, note: 67 },
    { type: 'sustain', time: 0.3, value: false },
  ],
};
player.play(score, { tempo: 60 });
assert.deepEqual(planned.map(e => e.at), [80, 80, 80, 160, 170]);
assert.deepEqual(shown, []);
assert.deepEqual(markers, []);
assert.deepEqual(player.syncPoint(), { delayMs: 80, beat: 0 });
tick(135); // Le fil d'interface a sauté plusieurs tics.
assert.deepEqual(shown.map(e => [e[0], e[1], e[3]]), [
  ['sustain', true, true], ['noteOn', 60, true], ['noteOn', 64, true],
]);
assert.deepEqual(markers, [['accord', 0], ['passage', 1]]);
player.setRate(0.5);
assert.deepEqual(planned.map(e => e.at), [80, 80, 80, 185, 205]);
assert.equal(player.position(), 0.055);
tick(195);
assert.equal(shown.at(-1)[0], 'noteOff');
player.pause();
assert(!planned.some(e => e.at === 205));
assert.deepEqual(shown.at(-1).slice(0, 2), ['show', 64]);
player.seek(0.12);
assert.equal(player.position(), 0.12);
player.setPedal(false);
player.resume();
assert.deepEqual(planned.filter(e => e.at === 195).map(e => [e.type, e.a]), [
  ['noteOn', 64], ['noteOn', 67],
]);
player.stop();
assert.equal(timers.size, 0);
assert.deepEqual(endings, ['stopped']);
player.play({ events: [], beats: 0.1 }, { tempo: 60 });
tick(625);
assert.deepEqual(endings, ['stopped', 'finished']);
assert.equal(timers.size, 0);

// Les opérations anticipées du synthé se défont dans l'ordre inverse.
// Un nouveau tempo conserve la voix déjà commencée et déplace son extinction.
const starts = [];
const gates = [];
const context = {
  currentTime: 0,
  createGain() {
    const calls = [];
    const gate = { calls, connect() {}, disconnect() { calls.push(['disconnect']); }, gain: {
      setValueAtTime: (value, at) => calls.push(['set', value, at]),
      exponentialRampToValueAtTime: (value, at) => calls.push(['ramp', value, at]),
      cancelScheduledValues: (at) => calls.push(['cancel', at]),
    } };
    gates.push(gate);
    return gate;
  },
};
const voices = createScheduledVoices({ context, destination: {}, startVoice(note, velocity, gate, when) {
  const calls = gate.calls;
  starts.push([note, velocity, when]);
  return { oscillators: [{ stop: at => calls.push(['stop', at]), disconnect() {} }], gains: [],
    masterGain: { disconnect() {} } };
} });
voices.send('sustain', true, undefined, 80);
voices.send('noteOn', 60, 0.6, 80);
voices.send('noteOff', 60, undefined, 130);
voices.send('sustain', false, undefined, 150);
voices.send('noteOn', 60, 0.7, 155);
assert.deepEqual(starts, [[60, 0.6, 0.08], [60, 0.7, 0.155]]);
context.currentTime = 0.12;
voices.cancelAfter(120);
assert.deepEqual(gates[1].calls.at(-1), ['cancel', 0.15]);
assert.deepEqual(gates[2].calls, [['stop', 0.12], ['disconnect']]);
voices.send('noteOff', 60, undefined, 180);
voices.send('sustain', false, undefined, 190);
assert.deepEqual(gates[1].calls.slice(-3), [['set', 1, 0.19], ['ramp', 0.001, 0.53], ['set', 0, 0.53]]);
context.currentTime = 1; // Autorise la collecte des nœuds déjà éteints.
voices.stop(1000);
console.log('✓ Rejeu anticipé : accords, interface, tempo, pédale, pause, saut et annulation des voix');
