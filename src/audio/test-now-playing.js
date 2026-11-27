import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindMediaSource, createNowPlaying } from './now-playing.js';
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
    id: 'studio', kind: 'studio', label: 'studio', title: 'Morceau studio', playing: false, paused: true, position: 8, duration: 20, volume: null,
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

test('mode simultané, ordre des départs et retour à une seule lecture', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'studio');
  const b = source(registry, 'analysis');
  assert.equal(registry.isSimultaneous(), false);
  registry.setSimultaneous(true);
  a.play();
  b.play();
  assert.deepEqual(registry.list().map(({ id, playing }) => [id, playing]), [['analysis', true], ['studio', true]]);
  assert.deepEqual(registry.current(), registry.list()[0]);
  registry.setSimultaneous(false);
  assert.deepEqual(registry.list().map(({ id, playing, paused }) => [id, playing, paused]), [['analysis', true, false], ['studio', false, true]]);
  registry.toggle('studio');
  assert.equal(registry.current().id, 'studio');
  assert.deepEqual(a.actions, ['play', 'pause', 'play']);
  assert.deepEqual(b.actions, ['play', 'pause']);
});

test('le retour au mode exclusif conserve une lecture déjà en cours si la dernière est en pause', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'a');
  const b = source(registry, 'b');
  registry.setSimultaneous(true);
  a.play();
  b.play();
  registry.toggle('b');
  registry.setSimultaneous(false);
  assert.equal(a.isPlaying(), true);
  assert.equal(b.isPaused(), true);
});

test('commandes par identifiant, volume borné et retenu par source', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'a', 'analysis', { withVolume: true });
  const b = source(registry, 'b', 'studio', { withVolume: true });
  const c = source(registry, 'c');
  registry.setSimultaneous(true);
  a.play(); b.play(); c.play();
  registry.seek('a', 30);
  registry.seek('b', 7);
  registry.goTo('a');
  registry.setVolume('a', 0.25);
  registry.setVolume('b', -1);
  registry.setVolume('c', 0.5);
  registry.setVolume('a', NaN);
  assert.deepEqual(registry.list().map(({ id, position, volume }) => [id, position, volume]), [['c', 0, null], ['b', 7, 0], ['a', 20, 0.25]]);
  assert.deepEqual(a.actions, ['play', 'goTo']);
  registry.setVolume('b', 3);
  assert.equal(b.getVolume(), 1);
  registry.stop('a');
  assert.deepEqual(registry.list().map(({ id }) => id), ['c', 'b']);
  registry.unregisterSource('a');
  const reopened = source(registry, 'a', 'analysis', { withVolume: true });
  reopened.play();
  assert.equal(reopened.getVolume(), 0.25);
});

test('pause générale, reprise individuelle et arrêt général, y compris des lectures en pause', () => {
  const registry = createNowPlaying();
  const a = source(registry, 'a');
  const b = source(registry, 'b');
  registry.setSimultaneous(true);
  a.play(); b.play();
  a.seek(4);
  registry.pauseAll();
  assert.equal(registry.list().length, 2);
  assert.ok(registry.list().every((entry) => entry.paused));
  registry.toggle('a');
  assert.equal(registry.current().position, 4);
  registry.stopAll();
  assert.deepEqual(registry.list(), []);
  assert.equal(registry.current(), null);
  assert.deepEqual(a.actions, ['play', 'pause', 'play', 'stop']);
  assert.deepEqual(b.actions, ['play', 'pause', 'stop']);
});

test('abonnement et événement DOM au changement de mode, de liste et de volume', () => {
  const eventTarget = new EventTarget();
  const registry = createNowPlaying({ eventTarget });
  const observations = [];
  const events = [];
  registry.subscribe((state) => observations.push([state?.id, registry.isSimultaneous(), registry.list().map(({ volume }) => volume)]));
  eventTarget.addEventListener('now-playing-change', ({ detail }) => events.push(detail?.id));
  const a = source(registry, 'a', 'analysis', { withVolume: true });
  const b = source(registry, 'b');
  registry.setSimultaneous(true);
  a.play(); b.play();
  registry.setVolume('a', 0.33);
  registry.unregisterSource('a');
  assert.deepEqual(observations, [[undefined, true, []], ['a', true, [1]], ['b', true, [null, 1]], ['b', true, [null, 0.33]], ['b', true, [null]]]);
  assert.deepEqual(events, observations.map(([id]) => id));
});

test('le mode est retenu après rechargement et reste utilisable sans stockage', () => {
  const stored = new Map();
  const storage = { getItem: (key) => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  const registry = createNowPlaying({ storage });
  assert.equal(registry.isSimultaneous(), false);
  registry.setSimultaneous(true);
  assert.equal(stored.get('pjc.nowPlaying.simultaneous'), 'true');
  const reloaded = createNowPlaying({ storage });
  assert.equal(reloaded.isSimultaneous(), true);
  reloaded.setSimultaneous(false);
  assert.equal(createNowPlaying({ storage }).isSimultaneous(), false);

  const inaccessible = { getItem() { throw Error('stockage inaccessible'); }, setItem() { throw Error('stockage inaccessible'); } };
  const restricted = createNowPlaying({ storage: inaccessible });
  assert.equal(restricted.isSimultaneous(), false);
  restricted.setSimultaneous(true);
  assert.equal(restricted.isSimultaneous(), true);
  assert.equal(createNowPlaying({ storage: null }).isSimultaneous(), false);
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
  registry.setVolume('video', 0.45);
  assert.equal(video.volume, 0.45);
  video.volume = 0.6;
  video.dispatchEvent(new Event('volumechange'));
  assert.equal(registry.current().volume, 0.6);
  detach();

  const reopened = new Video();
  const detachReopened = bindMediaSource(reopened, options, registry);
  assert.equal(reopened.volume, 0.6);
  detachReopened();
});
