// Liaison facultative : les deux lecteurs restent indépendants tant que la case est décochée.
import { videoTimeAt, exampleSeconds } from '../../pedagogie/example-transport.js';

let linkedReplayId = null;
export const replayIsLinked = (id) => linkedReplayId === id;

export function replayLinkReason(example, path) {
  if (example?.tutorialTranspose || /transpos/i.test(example?.subtitle || '')) {
    return 'Rejeu transposé : il ne correspond plus à la vidéo';
  }
  if (example?.tutorialPath && example.tutorialPath !== path) return 'Rejeu d’une autre vidéo';
  return videoTimeAt(example, 0) === null ? 'Ce rejeu ne correspond pas à cette vidéo' : '';
}

// Dans une pause raccourcie, on repart de la prochaine note, sans étirer le silence.
export function replayTimeAt(example, seconds) {
  const pause = example.markers?.find((m) => seconds > m.videoStart && seconds < m.videoEnd);
  if (pause) return pause.until;
  const map = example.timeMap || [];
  if (!map.length) return Math.max(0, seconds - (example.tutorialStart || 0));
  if (seconds <= map[0][1]) return map[0][0];
  for (let i = 1; i < map.length; i += 1) {
    const [e0, v0] = map[i - 1], [e1, v1] = map[i];
    if (seconds <= v1) return v1 > v0 ? e0 + (seconds - v0) * (e1 - e0) / (v1 - v0) : e1;
  }
  return map.at(-1)[0] + seconds - map.at(-1)[1];
}

export function bindTutorialReplayLink({ video, getPath }) {
  let replay = null, linked = false, active = false, paused = true, position = 0, rate = 1;
  let saved = null, lastSeek = -Infinity, internalSeek = false, internalRate = false, videoOrigin = false;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const control = (action, extra = {}) => emit('copilot-example-control', { id: replay?.id, action, ...extra });
  const valid = () => linked && replay?.path === getPath();
  function disable() {
    linked = false; linkedReplayId = null;
    for (const button of document.querySelectorAll?.('[data-action="video-link"]') || []) button.setAttribute('aria-pressed', 'false');
    if (saved) { video.muted = saved.muted; video.volume = saved.volume; video.playbackRate = saved.rate; saved = null; }
  }
  function sync(force = false) {
    if (!valid() || videoOrigin) return;
    const target = videoTimeAt(replay.example, position);
    const now = performance.now();
    if (!video.seeking && (force || (Math.abs(video.currentTime - target) > .12 && now - lastSeek >= 800))) {
      internalSeek = true; video.currentTime = target; lastSeek = now;
    }
    const slope = (videoTimeAt(replay.example, position + .02) - target) / .02;
    const nextRate = Math.max(.0625, Math.min(16, rate * Math.max(.0625, slope)));
    if (Math.abs(video.playbackRate - nextRate) > .001) { internalRate = true; video.playbackRate = nextRate; }
    if (active && !paused) video.play().catch(() => {}); else video.pause();
  }
  document.addEventListener('pedagogie-replay-link', ({ detail }) => {
    disable(); replay = detail;
    if (!detail.linked || detail.path !== getPath() || replayLinkReason(detail.example, getPath())) return;
    linked = true; linkedReplayId = detail.id; saved = { muted: video.muted, volume: video.volume, rate: video.playbackRate };
    video.muted = true;
  });
  document.addEventListener('pedagogie-replay-available', ({ detail }) => {
    if (detail.path === getPath() && detail.id !== replay?.id) { disable(); replay = detail; active = false; paused = true; position = 0; }
  });
  document.addEventListener('copilot-play-example', ({ detail }) => {
    if (detail.id !== replay?.id) { disable(); return; }
    rate = Number(detail.rate) || 1; position = 0;
  });
  document.addEventListener('copilot-example-state', ({ detail }) => {
    if (detail.id !== replay?.id) return;
    active = Boolean(detail.playing); paused = !active;
    sync(true);
  });
  for (const name of ['copilot-example-progress', 'copilot-example-frame']) document.addEventListener(name, ({ detail }) => {
    if (detail.id !== replay?.id) return;
    const previous = position; position = Number(detail.position) || 0;
    if ('paused' in detail) paused = detail.paused;
    const crossed = replay.example.markers?.some((m) => previous < m.until && position >= m.until);
    const inPause = replay.example.markers?.some((m) => position >= m.at && position < m.until);
    if (!inPause) sync(Boolean(crossed));
  });
  document.addEventListener('copilot-example-control', ({ detail }) => {
    if (!valid() || detail.id !== replay?.id) return;
    if (detail.action === 'rate') { rate = Number(detail.rate) || 1; sync(); }
    if (detail.action === 'seek' || detail.action === 'scrub-end') { position = detail.seconds; sync(true); }
    if (detail.action === 'pause') { paused = true; video.pause(); }
    if (detail.action === 'resume') { paused = false; sync(true); }
  });
  video.addEventListener('play', () => {
    if (!valid() || (active && !paused)) return;
    position = Math.min(exampleSeconds(replay.example), replayTimeAt(replay.example, video.currentTime));
    if (active) {
      // Le lecteur publie un état intermédiaire encore en pause après le saut : ne pas couper le Play natif.
      videoOrigin = true;
      try { control('seek', { seconds: position }); control('resume'); }
      finally { videoOrigin = false; }
    }
    else {
      const startAt = position;
      emit('copilot-play-example', { ...replay, rate: video.playbackRate, pedal: true });
      // Le démarrage audio est asynchrone ; le premier état actif applique le saut.
      const started = ({ detail }) => {
        if (detail.id !== replay.id || !detail.playing) return;
        document.removeEventListener('copilot-example-state', started);
        control('seek', { seconds: startAt });
      };
      document.addEventListener('copilot-example-state', started);
    }
  });
  video.addEventListener('pause', () => { if (valid() && active && !paused) { paused = true; control('pause'); } });
  video.addEventListener('seeked', () => {
    if (internalSeek) { internalSeek = false; return; }
    if (valid() && active) control('seek', { seconds: replayTimeAt(replay.example, video.currentTime) });
  });
  video.addEventListener('ratechange', () => {
    if (internalRate) { internalRate = false; return; }
    if (valid()) { rate = video.playbackRate; control('rate', { rate }); }
  });
  document.addEventListener('app-switch-training-view', ({ detail }) => { if (detail?.view !== 'pedagogie') disable(); });
  return { reset() { disable(); replay = null; }, isReplay: valid, videoMode: disable,
    setRate(value) { if (valid()) { rate = value; control('rate', { rate }); } } };
}
