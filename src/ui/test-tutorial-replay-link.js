// Liaison au lancement, activation manuelle et correspondance inverse des pauses.
import assert from 'node:assert/strict';
import { bindTutorialReplayLink, heardPosition, replayTimeAt, replayLinkReason } from './components/tutorial-replay-link.js';
class Video extends EventTarget {
  paused = true; muted = false; volume = .45; playbackRate = 1; seeking = false; currentTime = 0;
  play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.dispatchEvent(new Event('pause')); } }
}
const previous = globalThis.document;
const doc = new EventTarget(); globalThis.document = doc;
const path = '/synthétique.mp4', video = new Video();
video.currentTime = 107;
const example = { tutorialStart: 10, timeMap: [[0, 10], [5, 15], [5.5, 20], [10, 24.5]],
  markers: [{ at: 5, until: 5.5, videoStart: 15, videoEnd: 20 }], beats: 10, events: [], tempo: 60 };
const replay = { id: 'exemple', path, example };
const emit = (name, detail) => doc.dispatchEvent(new CustomEvent(name, { detail }));
const commands = [], starts = [];
doc.addEventListener('copilot-example-control', ({ detail }) => commands.push(detail));
doc.addEventListener('copilot-play-example', ({ detail }) => starts.push(detail));
try {
  let latency = 0;
  const link = bindTutorialReplayLink({ video, getPath: () => path, getLatency: () => latency });
  emit('pedagogie-replay-available', replay);
  assert.equal(video.muted, false); video.play(); assert.equal(starts.length, 0);
  video.pause(); emit('copilot-play-example', replay); emit('copilot-example-state', { id: replay.id, playing: true, position: 0 });
  assert.equal(video.paused, false, 'Le piano entraîne la vidéo dès son départ');
  assert.equal(video.muted, true);
  assert.equal(video.currentTime, 10, 'Le premier recalage quitte immédiatement la fin de la vidéo');
  emit('pedagogie-replay-link', { ...replay, linked: false });
  emit('copilot-example-progress', { id: replay.id, position: 1, paused: false });
  assert.equal(video.currentTime, 10, 'Le bouton peut délier les deux lecteurs pendant la lecture');
  video.seeking = true;
  emit('pedagogie-replay-link', { ...replay, linked: true });
  assert.equal(video.muted, true); assert.equal(video.paused, false); assert.equal(video.currentTime, 11);
  video.seeking = false;
  latency = .2;
  emit('copilot-example-state', { id: replay.id, playing: true, position: 2 });
  assert.equal(video.currentTime, 11.8);
  assert.equal(video.playbackRate, 1, 'Le retard de sortie décale la position sans accélérer la vidéo');
  latency = 0;
  video.currentTime = 11.9;
  emit('copilot-example-frame', { id: replay.id, position: 2 });
  assert.equal(video.currentTime, 11.9, 'Une dérive légère ne relance pas le décodeur');
  assert.ok(video.playbackRate > 1 && video.playbackRate <= 1.06);
  const commandCount = commands.length;
  video.dispatchEvent(new Event('ratechange'));
  video.dispatchEvent(new Event('ratechange'));
  assert.equal(commands.length, commandCount, 'Les retours de correction ne changent pas la vitesse du piano');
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
  emit('copilot-example-state', { id: replay.id, playing: false, position: 0 });
  const transposed = { ...replay, id: 'transposé', example: { ...example, tutorialTranspose: 2 } };
  emit('pedagogie-replay-available', transposed);
  emit('copilot-play-example', transposed);
  emit('copilot-example-state', { id: transposed.id, playing: true, position: 0 });
  assert.equal(link.isReplay(), true, 'La vidéo d’origine suit les dates du rejeu transposé');
  assert.equal(video.muted, true, 'Le son d’origine reste coupé pendant le rejeu transposé');
  assert.equal(replayTimeAt(example, 17), 5.5, 'Pause raccourcie : prochaine note');
  assert.equal(replayTimeAt(example, 13), 3);
  assert.equal(replayLinkReason({ ...example, tutorialTranspose: 2 }, path), '');
  assert.match(replayLinkReason({ ...example, tutorialPath: '/autre' }, path), /autre vidéo/);
  link.reset(); assert.equal(link.isReplay(), false);
  // 05/12 : l'image suit le son ENTENDU (position moins le retard de sortie audio, borné à 0,6 s).
  assert.equal(heardPosition(2, 0.2), 1.8);
  assert.equal(heardPosition(0.1, 0.25), 0);
  assert.equal(heardPosition(3, 2), 2.4);
  assert.equal(heardPosition(3, NaN), 3);
  console.log('Liaison : indépendance, activation, deux sens, pause, son restauré et provenance vérifiés.');
} finally { globalThis.document = previous; }
