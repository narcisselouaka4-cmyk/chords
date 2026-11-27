import { createAudioFocusManager, globalAudioFocusManager } from './audio-focus-manager.js';

/** Les lecteurs gardent leur transport. Le registre arbitre les départs et expose le dernier lecteur actif. */
export function createNowPlaying({ eventTarget = globalThis.document, focus = createAudioFocusManager() } = {}) {
  const sources = new Map();
  const listeners = new Set();
  let currentId = null;

  function current() {
    const source = sources.get(currentId);
    if (!source) return null;
    return {
      id: source.id, kind: source.kind, label: source.label, title: source.title(),
      playing: Boolean(source.isPlaying()), paused: Boolean(source.isPaused()),
      position: source.position(), duration: source.duration(),
    };
  }

  function publish() {
    const snapshot = current();
    for (const listener of listeners) listener(snapshot);
    eventTarget?.dispatchEvent(new CustomEvent('now-playing-change', { detail: snapshot }));
  }

  function registerSource(adapter) {
    focus.register(adapter.id, adapter);
    sources.set(adapter.id, adapter);
  }

  function unregisterSource(id) {
    focus.unregister(id);
    sources.delete(id);
    notifyStopped(id);
  }

  function notifyStarted(id) {
    if (!sources.get(id)?.isPlaying()) return;
    // L'état courant change avant la pause : le lecteur sortant peut notifier sa pause en retour.
    currentId = id;
    focus.requestFocus(id);
    publish();
  }

  function notifyStopped(id) {
    if (id !== currentId) return;
    currentId = null;
    publish();
  }

  function notifyPaused(id) {
    if (id === currentId) publish();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function toggle() {
    const source = sources.get(currentId);
    if (!source) return;
    return source.isPlaying() ? source.pause() : source.play();
  }

  function seek(seconds) {
    const source = sources.get(currentId);
    if (!source?.seek || !Number.isFinite(seconds)) return;
    const duration = source.duration();
    source.seek(Math.max(0, Math.min(seconds, duration)));
    publish();
  }

  return {
    registerSource, unregisterSource, notifyStarted, notifyStopped, notifyPaused, current, subscribe, toggle, seek,
    stop: () => sources.get(currentId)?.stop(),
    goTo: () => sources.get(currentId)?.goTo(),
  };
}

export const nowPlaying = createNowPlaying({ focus: globalAudioFocusManager });
export const { registerSource, unregisterSource, notifyStarted, notifyStopped, notifyPaused, current, subscribe, toggle, stop, seek, goTo } = nowPlaying;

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
    isPaused: () => media.paused && !media.ended,
    play: () => media.play().catch(() => {}),
    stop: () => { pause(); onStop?.(); seek(0); registry.notifyStopped(id); },
  };
  const controller = new AbortController();
  const events = {
    playing: () => registry.notifyStarted(id),
    pause: () => { if (canOwn() && media.paused && !media.ended) registry.notifyPaused(id); },
    ended: () => { if (media.ended) registry.notifyStopped(id); },
    error: () => registry.notifyStopped(id),
  };
  for (const [type, handler] of Object.entries(events)) media.addEventListener(type, handler, { signal: controller.signal });
  registry.registerSource(adapter);
  return () => {
    controller.abort();
    registry.unregisterSource(id);
  };
}
