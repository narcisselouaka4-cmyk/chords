import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMediaSource, createNowPlaying } from './now-playing.js';
import { floatVisible } from '../ui/components/now-playing-dock.js';
import { bindTutorialReplayLink } from '../ui/components/tutorial-replay-link.js';

function source(registry, id, kind = id, { withVolume = false } = {}) {
  let state = 'stopped';
  let at = 0;
  let volume = 1;
  const actions = [];
  const adapter = {
    id, kind, label: id,
    title: () => `Morceau ${id}`,
    isPlaying: () => state === 'playing', isPaused: () => state === 'paused',
    position: () => at, duration: () => 20,
    play: () => { state = 'playing'; actions.push('play'); registry.notifyStarted(id); },
    pause: () => { state = 'paused'; actions.push('pause'); registry.notifyPaused(id); },
    stop: () => { state = 'stopped'; at = 0; actions.push('stop'); registry.notifyStopped(id); },
    seek: (seconds) => { at = seconds; },
    goTo: () => actions.push('goTo'),
  };
  if (withVolume) {
    adapter.getVolume = () => volume;
    adapter.setVolume = (value) => { volume = value; };
  }
  registry.registerSource(adapter);
  return { ...adapter, actions };
}

test('le dernier départ réel met le précédent en pause et garde sa position', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'studio');
  const b = source(registry, 'analysis');
  assert.equal(registry.current(), null);
  registry.notifyStarted('analysis');
  assert.equal(registry.current(), null);
  a.play();
  a.seek(5);
  b.play();
  assert.deepEqual(a.actions, ['play', 'pause']);
  assert.equal(a.position(), 5);
  registry.stop();
  assert.equal(registry.current().id, 'studio');
  assert.equal(a.isPaused(), true);
  assert.equal(a.actions.length, 2);
  a.play();
  assert.equal(registry.current().position, 5);
});

test('instantané, abonnement, événement DOM, transport et désinscription', () => {
  const eventTarget = new EventTarget();
  const registry = createNowPlaying({ eventTarget });
  const a = source(registry, 'studio');
  const observations = [];
  const events = [];
  eventTarget.addEventListener('now-playing-change', ({ detail }) => events.push(detail));
  const unsubscribe = registry.subscribe((state) => observations.push(state));
  a.play();
  registry.seek(8);
  registry.toggle();
  assert.deepEqual(registry.current(), {
    id: 'studio', kind: 'studio', label: 'studio', title: 'Morceau studio', playing: false, paused: true, position: 8, duration: 20, volume: null, origin: null, video: null,
  });
  registry.goTo();
  registry.toggle();
  assert.deepEqual(a.actions, ['play', 'pause', 'goTo', 'play']);
  assert.deepEqual(events, observations);
  unsubscribe();
  registry.unregisterSource('studio');
  assert.equal(registry.current(), null);
  assert.equal(events.at(-1), null);
  assert.equal(events.length, observations.length + 1);
  registry.notifyStarted('studio');
  assert.equal(registry.current(), null);
});

test('les commandes ciblées reprennent un lecteur en pause et mettent le précédent en pause', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'studio');
  const b = source(registry, 'analysis');
  a.play();
  a.seek(6);
  b.play();
  assert.equal(registry.current().id, 'analysis');
  registry.toggle('studio');
  assert.equal(registry.current().id, 'studio');
  assert.equal(registry.current().position, 6);
  assert.deepEqual(a.actions, ['play', 'pause', 'play']);
  assert.deepEqual(b.actions, ['play', 'pause']);
});

test('la fenêtre suit la vue d’origine pendant la lecture et la pause', () => {
  const origin = { tab: 'copilot', subtab: 'copilot' };
  const views = [
    { tab: 'copilot', subtab: 'copilot' },
    { tab: 'copilot', subtab: 'pedagogie' },
    { tab: 'practice', subtab: 'exercise' },
    { tab: 'studio', subtab: null },
  ];
  for (const [view, expected] of views.map((view, index) => [view, index > 0])) {
    assert.equal(floatVisible({ entry: { origin, playing: true }, view }), expected);
    assert.equal(floatVisible({ entry: { origin, paused: true }, view }), expected);
    assert.equal(floatVisible({ entry: { origin }, view }), false);
  }
  assert.equal(floatVisible({ entry: null, view: views[1] }), false);
  assert.equal(floatVisible({ entry: { playing: true }, view: views[1] }), false);
});

test('le départ capture la vue, la reprise depuis une autre vue conserve l’origine', () => {
  const doc = new EventTarget();
  doc.documentElement = { dataset: { appTab: 'copilot' } };
  const practice = { dataset: { trainingView: 'copilot' } };
  doc.getElementById = () => practice;
  const registry = createNowPlaying({ eventTarget: doc });
  const a = source(registry, 'copilote');
  a.play();
  practice.dataset.trainingView = 'pedagogie';
  registry.toggle();
  registry.toggle();
  assert.deepEqual(registry.current().origin, { tab: 'copilot', subtab: 'copilot' });
  registry.stop();
  a.play();
  assert.deepEqual(registry.current().origin, { tab: 'copilot', subtab: 'pedagogie' });
});

class Video extends EventTarget {
  paused = true;
  ended = false;
  muted = false;
  volume = 1;
  playbackRate = 1;
  currentTime = 0;
  duration = 30;
  play() {
    if (this.paused) {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
      this.dispatchEvent(new Event('playing'));
    }
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
}

test('le rejeu lié possède le transport et la vidéo muette suit sa pause', () => {
  const previousDocument = globalThis.document;
  const document = new EventTarget();
  globalThis.document = document;
  try {
    const registry = createNowPlaying();
    const video = new Video();
    const path = '/tuto.mp4';
    const link = bindTutorialReplayLink({ video, getPath: () => path });
    const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
    const replay = source(registry, 'rejeu', 'pedagogie');
    const competitor = source(registry, 'studio');
    bindMediaSource(video, {
      id: 'video', kind: 'pedagogie', label: 'Pédagogie', title: () => 'Vidéo', goTo() {}, canOwn: () => !link.isReplay(),
    }, registry);
    emit('pedagogie-replay-link', { id: 'rejeu', path, linked: true, example: { timeMap: [[0, 2], [10, 12]], beats: 10, tempo: 60 } });
    registry.subscribe((state) => {
      if (state?.id === 'rejeu') emit('copilot-example-state', { id: 'rejeu', playing: true, paused: state.paused });
    });
    replay.play();
    assert.equal(registry.current().id, 'rejeu');
    assert.equal(video.paused, false);
    assert.equal(video.muted, true);
    assert.deepEqual(replay.actions, ['play']);
    registry.toggle();
    assert.equal(video.paused, true);
    registry.toggle();
    assert.equal(video.paused, false);
    competitor.play();
    emit('copilot-example-progress', { id: 'rejeu', position: 2, paused: replay.isPaused() });
    assert.equal(registry.current().id, 'studio');
    assert.equal(video.paused, true);
  } finally {
    globalThis.document = previousDocument;
  }
});

test('la superposition expose un seul transport et sa pause coupe aussi le piano', async () => {
  const registry = createNowPlaying();
  const video = new Video();
  let pianoPlaying = false;
  video.addEventListener('playing', () => { pianoPlaying = true; });
  const studio = source(registry, 'studio');
  const detach = bindMediaSource(video, {
    id: 'superposition', kind: 'pedagogie', label: 'Pédagogie', title: () => 'Superposition', goTo() {},
    pause: () => { pianoPlaying = false; video.pause(); },
  }, registry);
  await video.play();
  assert.equal(registry.current().id, 'superposition');
  assert.equal(pianoPlaying, true);
  studio.play();
  assert.equal(registry.current().id, 'studio');
  assert.equal(video.paused, true);
  assert.equal(pianoPlaying, false);
  await video.play();
  assert.equal(studio.isPaused(), true);
  registry.stop();
  assert.equal(registry.current().id, 'studio');
  assert.equal(pianoPlaying, false);
  detach();
});

test('le volume natif suit le registre, y compris après remontage du média', async () => {
  const registry = createNowPlaying();
  const video = new Video();
  const options = { id: 'video', kind: 'pedagogie', label: 'Pédagogie', title: () => 'Vidéo', goTo() {} };
  const detach = bindMediaSource(video, options, registry);
  await video.play();
  video.volume = 0.6;
  video.dispatchEvent(new Event('volumechange'));
  assert.equal(registry.current().volume, 0.6);
  detach();

  const reopened = new Video();
  const detachReopened = bindMediaSource(reopened, options, registry);
  assert.equal(reopened.volume, 0.6);
  detachReopened();
});
