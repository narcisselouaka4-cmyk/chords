// Un passage lancé au piano entraîne sa vidéo. Le bouton Vidéo peut délier les deux lecteurs.
import { videoTimeAt, exampleSeconds } from '../../pedagogie/example-transport.js';

let linkedReplayId = null;
export const replayIsLinked = (id) => linkedReplayId === id;
const MAX_DRIFT = 0.35;
const DRIFT_DEADBAND = 0.045;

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

// [Claude] — 2026-12-05 — Narcisse entend et voit un décalage entre le clavier de la vidéo et le rejeu. Le relevé est calé
// sur le son réel à 20 ms près (mesuré sur son Short) : le décalage naît à la lecture. Le lecteur d'exemples avance sur
// l'horloge du système, mais le son sort ensuite avec le retard de la sortie audio (quelques dizaines de ms en filaire,
// souvent 150 à 300 ms en Bluetooth). L'image se cale donc sur ce qu'on ENTEND : position moins ce retard.
export function heardPosition(position, latencySec) {
  const latency = Number.isFinite(latencySec) && latencySec > 0 ? Math.min(latencySec, 0.6) : 0;
  return Math.max(0, (Number(position) || 0) - latency);
}

export function bindTutorialReplayLink({ video, getPath, getLatency = () => 0 }) {
  let replay = null, linked = false, active = false, paused = true, position = 0, rate = 1;
  let saved = null, lastSeek = -Infinity, internalSeek = false, appliedRate = null, videoOrigin = false, reported = false;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const control = (action, extra = {}) => emit('copilot-example-control', { id: replay?.id, action, ...extra });
  const valid = () => linked && replay?.path === getPath();
  function disable() {
    const wasLinked = linked;
    linked = false; linkedReplayId = null;
    appliedRate = null;
    // Un rejeu peut encore sonner : couper son image avant de rendre le son de la vidéo.
    if (wasLinked) video.pause();
    for (const button of document.querySelectorAll?.('[data-action="video-link"]') || []) button.setAttribute('aria-pressed', 'false');
    if (saved) { video.muted = saved.muted; video.volume = saved.volume; video.playbackRate = saved.rate; saved = null; }
  }
  function sync(force = false) {
    if (!valid() || videoOrigin) return;
    const latency = Number(getLatency()) || 0;
    const heard = heardPosition(position, latency);
    const target = videoTimeAt(replay.example, heard);
    const now = performance.now();
    // Une ligne par rejeu lié, une seconde après le départ : de quoi vérifier sur la machine de Narcisse.
    if (active && !paused && !reported && position > 1) {
      reported = true;
      console.info(`[Rejeu lié] sortie audio ${Math.round(latency * 1000)} ms ; image ${Math.round((video.currentTime - target) * 1000)} ms par rapport au son entendu`);
    }
    const drift = target - video.currentTime;
    const jump = force || (!video.seeking && Math.abs(drift) > MAX_DRIFT && now - lastSeek >= 1500);
    if (jump && Math.abs(drift) > 0.005) {
      internalSeek = true;
      video.currentTime = target;
      lastSeek = now;
    }
    const slope = (videoTimeAt(replay.example, heard + .02) - target) / .02;
    // Corriger une petite dérive en continu évite de relancer le décodeur vidéo.
    // Les sauts, reprises et grands décalages se recalent directement.
    const correction = jump || Math.abs(drift) < DRIFT_DEADBAND ? 0
      : Math.round(Math.max(-0.06, Math.min(0.06, drift * 0.35)) * 100) / 100;
    const nextRate = Math.max(.0625, Math.min(16, rate * Math.max(.0625, slope) * (1 + correction)));
    if (Math.abs(video.playbackRate - nextRate) > .001) {
      appliedRate = nextRate;
      video.playbackRate = nextRate;
    }
    if (active && !paused) {
      if (video.paused) video.play().catch(() => {});
    } else if (!video.paused) video.pause();
  }
  document.addEventListener('pedagogie-replay-link', ({ detail }) => {
    // L'état du rejeu est valable uniquement pour la carte qui l'a publié.
    if (replay?.id !== detail.id) { active = false; paused = true; position = 0; }
    if (valid() && detail.linked && detail.id === replay.id && detail.path === replay.path) {
      replay = detail;
      sync(true);
      return;
    }
    disable(); replay = detail;
    if (!detail.linked || detail.path !== getPath() || replayLinkReason(detail.example, getPath())) return;
    linked = true; linkedReplayId = detail.id; saved = { muted: video.muted, volume: video.volume, rate: video.playbackRate };
    video.muted = true;
    for (const button of document.querySelectorAll?.('[data-action="video-link"]') || []) {
      button.setAttribute('aria-pressed', String(button.closest('[data-example-id]')?.dataset.exampleId === detail.id));
    }
    lastSeek = -Infinity;
    if (active) sync(true); else video.pause();
  });
  document.addEventListener('pedagogie-replay-available', ({ detail }) => {
    if (!active && !linked && detail.path === getPath() && detail.id !== replay?.id) {
      replay = detail; paused = true; position = 0;
    }
  });
  document.addEventListener('copilot-play-example', ({ detail }) => {
    if (detail.path && detail.path === getPath() && !replayLinkReason(detail.example, detail.path)) {
      if (detail.id !== replay?.id) {
        disable();
        active = false;
        paused = true;
      }
      replay = { id: detail.id, path: detail.path, example: detail.example };
    }
    if (detail.id !== replay?.id) return;
    reported = false;
    rate = Number(detail.rate) || 1; position = Number(detail.position) || 0;
  });
  document.addEventListener('copilot-example-state', ({ detail }) => {
    if (detail.id !== replay?.id) return;
    const starting = detail.playing && !active;
    active = Boolean(detail.playing); paused = !active || Boolean(detail.paused);
    if (Number.isFinite(detail.position)) position = detail.position;
    if (starting && !linked && replay.path === getPath() && !replayLinkReason(replay.example, replay.path)) {
      emit('pedagogie-replay-link', { ...replay, linked: true });
    } else sync(true);
  });
  for (const name of ['copilot-example-progress', 'copilot-example-frame']) document.addEventListener(name, ({ detail }) => {
    if (detail.id !== replay?.id) return;
    const previous = position; position = Number(detail.position) || 0;
    if ('paused' in detail) paused = detail.paused;
    const crossed = replay.example.markers?.some((m) => previous < m.until && position >= m.until);
    const inPause = replay.example.markers?.some((m) => position >= m.at && position < m.until);
    if (paused || !inPause) sync(Boolean(crossed));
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
      emit('copilot-play-example', { ...replay, rate: video.playbackRate, pedal: true, position });
    }
  });
  video.addEventListener('pause', () => { if (valid() && active && !paused) { paused = true; control('pause'); } });
  video.addEventListener('seeked', () => {
    if (internalSeek) { internalSeek = false; return; }
    if (valid() && active) control('seek', { seconds: replayTimeAt(replay.example, video.currentTime) });
  });
  video.addEventListener('ratechange', () => {
    // Plusieurs événements peuvent arriver après que la vidéo a pris sa
    // dernière vitesse. Aucun de ces retours ne doit reprogrammer le piano.
    if (appliedRate !== null && Math.abs(video.playbackRate - appliedRate) <= .001) return;
    appliedRate = null;
    if (valid()) { rate = video.playbackRate; control('rate', { rate }); }
  });
  return { reset() { disable(); replay = null; }, isReplay: valid, videoMode: disable,
    setRate(value) { if (valid()) { rate = value; control('rate', { rate }); } } };
}
