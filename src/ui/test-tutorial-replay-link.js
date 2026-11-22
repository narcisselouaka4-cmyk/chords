// Deux lecteurs indépendants, liaison explicite et correspondance inverse des pauses.
import assert from 'node:assert/strict';
import { bindTutorialReplayLink, replayTimeAt, replayLinkReason } from './components/tutorial-replay-link.js';
class Video extends EventTarget {
  paused = true; muted = false; volume = .45; playbackRate = 1; seeking = false; currentTime = 0;
  play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
}
const previous = globalThis.document;
const doc = new EventTarget(); globalThis.document = doc;
const path = '/synthétique.mp4', video = new Video();
const example = { tutorialStart: 10, timeMap: [[0, 10], [5, 15], [5.5, 20], [10, 24.5]],
  markers: [{ at: 5, until: 5.5, videoStart: 15, videoEnd: 20 }], beats: 10, events: [], tempo: 60 };
const replay = { id: 'exemple', path, example };
const emit = (name, detail) => doc.dispatchEvent(new CustomEvent(name, { detail }));
const commands = [], starts = [];
doc.addEventListener('copilot-example-control', ({ detail }) => commands.push(detail));
doc.addEventListener('copilot-play-example', ({ detail }) => starts.push(detail));
try {
  const link = bindTutorialReplayLink({ video, getPath: () => path });
  emit('pedagogie-replay-available', replay);
  assert.equal(video.muted, false); video.play(); assert.equal(starts.length, 0);
  video.pause(); emit('copilot-play-example', replay); emit('copilot-example-state', { id: replay.id, playing: true });
  assert.equal(video.paused, true, 'Le rejeu seul ne lance pas la vidéo');
  emit('pedagogie-replay-link', { ...replay, linked: true });
  emit('copilot-example-progress', { id: replay.id, position: 1, paused: false });
  assert.equal(video.muted, true); assert.equal(video.paused, false); assert.equal(video.currentTime, 11);
  video.pause(); assert.equal(commands.at(-1).action, 'pause');
  // Le lecteur réel publie immédiatement l'état encore en pause après seek, puis l'état repris.
  doc.addEventListener('copilot-example-control', ({ detail }) => {
    if (detail.action === 'seek' || detail.action === 'resume') emit('copilot-example-progress', {
      id: replay.id, position: 3, paused: detail.action === 'seek',
    });
  });
  video.currentTime = 13; video.play();
  assert.equal(video.paused, false, 'L’état intermédiaire du piano ne coupe pas le Play natif');
  assert.ok(commands.some((c) => c.action === 'seek' && c.seconds === 3));
  emit('pedagogie-replay-link', { ...replay, linked: false });
  assert.equal(video.muted, false); assert.equal(video.volume, .45);
  assert.equal(replayTimeAt(example, 17), 5.5, 'Pause raccourcie : prochaine note');
  assert.equal(replayTimeAt(example, 13), 3);
  assert.match(replayLinkReason({ ...example, tutorialTranspose: 2 }, path), /transposé/);
  assert.match(replayLinkReason({ ...example, tutorialPath: '/autre' }, path), /autre vidéo/);
  link.reset(); assert.equal(link.isReplay(), false);
  console.log('Liaison : indépendance, activation, deux sens, pause, son restauré et provenance vérifiés.');
} finally { globalThis.document = previous; }
