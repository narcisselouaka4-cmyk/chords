import { createAudioFocusManager, globalAudioFocusManager } from './audio-focus-manager.js';

const SIMULTANEOUS_KEY = 'pjc.nowPlaying.simultaneous';
const clampVolume = (volume) => Math.max(0, Math.min(volume, 1));

/** Les lecteurs gardent leur transport. Le registre arbitre les départs et retient les lecteurs actifs. */
export function createNowPlaying({ eventTarget = globalThis.document, focus = createAudioFocusManager(), storage } = {}) {
  const sources = new Map();
  const activeIds = new Set();
  const volumes = new Map();
  const listeners = new Set();
  const preferences = () => storage === undefined ? globalThis.window?.localStorage : storage;
  let simultaneous = false;
  try { simultaneous = preferences()?.getItem(SIMULTANEOUS_KEY) === 'true'; } catch { /* Stockage inaccessible. */ }

  function getVolume(source) {
    const volume = source?.setVolume && source.getVolume?.();
    return Number.isFinite(volume) ? clampVolume(volume) : null;
  }

  function list() {
    const snapshots = [];
    for (const id of [...activeIds].reverse()) {
      const source = sources.get(id);
      const playing = Boolean(source.isPlaying());
      const paused = Boolean(source.isPaused());
      if (!playing && !paused) continue;
      snapshots.push({
        id, kind: source.kind, label: source.label, title: source.title(), playing, paused,
        position: source.position(), duration: source.duration(), volume: getVolume(source),
      });
    }
    return snapshots;
  }

  const current = () => list()[0] ?? null;

  function publish() {
    const snapshot = current();
    for (const listener of listeners) listener(snapshot);
    eventTarget?.dispatchEvent(new CustomEvent('now-playing-change', { detail: snapshot }));
  }

  function registerSource(adapter) {
    focus.register(adapter.id, adapter);
    sources.set(adapter.id, adapter);
    const volume = getVolume(adapter);
    if (volume === null) return;
    const saved = volumes.get(adapter.id);
    if (saved === undefined) volumes.set(adapter.id, volume);
    else if (saved !== volume) adapter.setVolume(saved);
  }

  function unregisterSource(id) {
    focus.unregister(id);
    sources.delete(id);
    notifyStopped(id);
  }

  function notifyStarted(id) {
    if (!sources.get(id)?.isPlaying()) return;
    // Ordonner avant l'arbitrage : un lecteur qui cède le focus peut notifier sa pause en retour.
    activeIds.delete(id);
    activeIds.add(id);
    if (!simultaneous) focus.requestFocus(id);
    publish();
  }

  function notifyStopped(id) {
    if (activeIds.delete(id)) publish();
  }

  function notifyPaused(id) {
    if (activeIds.has(id)) publish();
  }

  function setSimultaneous(on) {
    const next = Boolean(on);
    if (simultaneous === next) return;
    simultaneous = next;
    try { preferences()?.setItem(SIMULTANEOUS_KEY, String(next)); } catch { /* La séance conserve le réglage. */ }
    if (!simultaneous) {
      const latestPlaying = list().find((entry) => entry.playing);
      if (latestPlaying) focus.requestFocus(latestPlaying.id);
    }
    publish();
  }

  function notifyVolumeChanged(id) {
    const volume = getVolume(sources.get(id));
    if (volume === null || volumes.get(id) === volume) return;
    volumes.set(id, volume);
    publish();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function activeSource(id = current()?.id) {
    const source = activeIds.has(id) ? sources.get(id) : undefined;
    if (source?.isPlaying() || source?.isPaused()) return source;
  }

  function toggle(id) {
    const source = activeSource(id);
    if (!source) return;
    return source.isPlaying() ? source.pause() : source.play();
  }

  function seek(id, seconds) {
    // Le lecteur existant utilise seek(secondes) sur la source courante.
    if (typeof id === 'number' && seconds === undefined) return seek(undefined, id);
    const source = activeSource(id);
    if (!source?.seek || !Number.isFinite(seconds)) return;
    const duration = source.duration();
    source.seek(Math.max(0, Math.min(seconds, duration)));
    publish();
  }

  function setVolume(id, volume) {
    const source = activeSource(id);
    if (!Number.isFinite(volume) || getVolume(source) === null) return;
    source.setVolume(clampVolume(volume));
    notifyVolumeChanged(source.id);
  }

  return {
    registerSource, unregisterSource, notifyStarted, notifyStopped, notifyPaused, notifyVolumeChanged, current, list, subscribe,
    isSimultaneous: () => simultaneous, setSimultaneous, toggle, seek, setVolume,
    stop: (id) => activeSource(id)?.stop(),
    goTo: (id) => activeSource(id)?.goTo(),
    pauseAll: () => { for (const entry of list()) if (entry.playing) activeSource(entry.id)?.pause(); },
    stopAll: () => { for (const entry of list()) activeSource(entry.id)?.stop(); },
  };
}

export const nowPlaying = createNowPlaying({ focus: globalAudioFocusManager });
export const {
  registerSource, unregisterSource, notifyStarted, notifyStopped, notifyPaused, notifyVolumeChanged, current, list, subscribe,
  isSimultaneous, setSimultaneous, toggle, stop, seek, goTo, setVolume, pauseAll, stopAll,
} = nowPlaying;

export function goToPlayback(tab, view) {
  document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab } }));
  if (view) document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view } }));
}

/** Un média peut être piloté par un autre transport, comme la vidéo muette d'un rejeu lié. */
export function bindMediaSource(media, { id, kind, label, title, goTo, canOwn = () => true, onStop, pause = () => media.pause() }, registry = nowPlaying) {
  const duration = () => Number.isFinite(media.duration) ? media.duration : 0;
  const seek = (seconds) => { media.currentTime = Math.max(0, Math.min(seconds, duration())); };
  const adapter = {
    id, kind, label, title, goTo, pause, seek, duration, position: () => media.currentTime,
    isPlaying: () => canOwn() && !media.paused && !media.ended,
    isPaused: () => canOwn() && media.paused && !media.ended,
    getVolume: () => canOwn() ? media.volume : null,
    setVolume: (volume) => { media.volume = volume; },
    play: () => media.play().catch(() => {}),
    stop: () => { pause(); onStop?.(); seek(0); registry.notifyStopped(id); },
  };
  const controller = new AbortController();
  const events = {
    playing: () => registry.notifyStarted(id),
    pause: () => { if (canOwn() && media.paused && !media.ended) registry.notifyPaused(id); },
    ended: () => { if (media.ended) registry.notifyStopped(id); },
    error: () => registry.notifyStopped(id),
    volumechange: () => registry.notifyVolumeChanged(id),
  };
  for (const [type, handler] of Object.entries(events)) media.addEventListener(type, handler, { signal: controller.signal });
  registry.registerSource(adapter);
  return () => {
    controller.abort();
    registry.unregisterSource(id);
  };
}
