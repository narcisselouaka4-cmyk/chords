import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMediaSource, createNowPlaying } from './now-playing.js';
import { bindTutorialReplayLink } from '../ui/components/tutorial-replay-link.js';

function source(registry, id, kind = id) {
  let state = 'stopped';
  let at = 0;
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
  assert.equal(registry.current(), null);
  assert.equal(a.isPaused(), true);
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
    id: 'studio', kind: 'studio', label: 'studio', title: 'Morceau studio', playing: false, paused: true, position: 8, duration: 20,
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
  assert.equal(registry.current(), null);
  assert.equal(pianoPlaying, false);
  detach();
});
