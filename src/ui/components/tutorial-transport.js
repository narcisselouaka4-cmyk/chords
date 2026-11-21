// Transport commun au tutoriel et à son rejeu : le lecteur de main.js reste l'unique
// lecteur de piano, y compris pour les commandes du clavier MIDI.
import { videoTimeAt, exampleSeconds, timeLabel } from '../../pedagogie/example-transport.js';

function volumeIcon(muted) {
  const waves = muted
    ? '<path d="m16 9 5 6m0-6-5 6"/>'
    : '<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>';
  return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="1.7" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/>'
    + waves + '</svg>';
}

export function bindTutorialTransport({ root, video, getPath }) {
  const byId = (id) => root.querySelector(`#pedagogie-${id}`);
  const play = byId('transport-play');
  const back = byId('transport-back');
  const time = byId('transport-time');
  const modes = byId('transport-modes');
  const volume = byId('transport-volume');
  const mute = byId('transport-mute');
  let replay = null;
  let mode = 'video';
  let active = false;
  let paused = true;
  let position = 0;
  let rate = 1;
  let savedMuted = false;
  let lastSeek = -Infinity;
  let previousPosition = 0;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const control = (action, extra = {}) => emit('copilot-example-control', { id: replay?.id, action, ...extra });
  const matches = () => replay?.path === getPath();

  function paint() {
    modes.hidden = !matches();
    for (const button of modes.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.source === mode));
    const stopped = mode === 'replay' ? !active || paused : video.paused;
    play.textContent = stopped ? '▶' : '❚❚';
    play.setAttribute('aria-label', stopped ? 'Lire' : 'Mettre en pause');
    time.textContent = mode === 'replay' && replay
      ? timeLabel(position, exampleSeconds(replay.example))
      : timeLabel(video.currentTime, video.duration);
    volume.disabled = mode === 'replay';
    mute.disabled = mode === 'replay';
    const muted = mode === 'replay' ? savedMuted : video.muted;
    mute.setAttribute('aria-pressed', String(muted));
    mute.setAttribute('aria-label', muted ? 'Rétablir le son de la vidéo' : 'Couper le son de la vidéo');
    mute.innerHTML = volumeIcon(muted);
  }
  function select(next) {
    if (next === mode) return;
    if (next === 'replay' && !matches()) return;
    if (next === 'replay') {
      savedMuted = video.muted;
      video.pause();
      video.muted = true;
    } else {
      if (active && !paused) control('pause');
      video.pause();
      video.muted = savedMuted;
      video.playbackRate = rate;
    }
    mode = next;
    paint();
  }
  function sync(force = false) {
    if (mode !== 'replay' || !matches()) return;
    const target = videoTimeAt(replay.example, position);
    if (!Number.isFinite(target)) return;
    const now = performance.now();
    const inShortPause = replay.example.markers?.some((marker) => position >= marker.at && position < marker.until);
    // Même règle que le Studio : pas de petits sauts répétés pendant la lecture.
    const needsCorrection = Math.abs(video.currentTime - target) > 0.12 && now - lastSeek >= 800;
    if (!video.seeking && (force || (!inShortPause && needsCorrection))) {
      video.currentTime = target;
      lastSeek = now;
    }
    const slope = (videoTimeAt(replay.example, position + 0.02) - target) / 0.02;
    video.playbackRate = Math.max(0.0625, Math.min(16, rate * Math.max(0.0625, slope)));
    if (active && !paused) video.play().catch(() => {}); else video.pause();
    paint();
  }
  function start() {
    if (!matches()) return;
    select('replay');
    if (active) control(paused ? 'resume' : 'pause');
    else emit('copilot-play-example', { id: replay.id, example: replay.example, rate, pedal: true });
  }
  modes.addEventListener('click', (event) => {
    const source = event.target.closest('[data-source]')?.dataset.source;
    if (source) { select(source); if (source === 'replay') sync(true); }
  });
  play.addEventListener('click', () => {
    if (mode === 'replay') start();
    else if (video.paused) video.play().catch(() => {}); else video.pause();
  });
  back.addEventListener('click', () => {
    if (mode === 'replay') { control('seek', { seconds: Math.max(0, position - 5) }); }
    else video.currentTime = Math.max(0, video.currentTime - 5);
  });
  volume.addEventListener('input', () => { video.volume = Number(volume.value); video.muted = false; paint(); });
  mute.addEventListener('click', () => { video.muted = !video.muted; paint(); });
  for (const type of ['timeupdate', 'pause', 'play', 'loadedmetadata', 'volumechange']) video.addEventListener(type, paint);
  document.addEventListener('pedagogie-replay-available', (event) => {
    const next = event.detail;
    if (next?.path !== getPath() || !Number.isFinite(videoTimeAt(next.example, 0))) return;
    if (replay?.id === next.id && replay.path === next.path) return;
    if (mode === 'replay') select('video');
    replay = next; active = false; paused = true; position = 0;
    if (root.closest('#practice-tab')?.dataset.trainingView === 'pedagogie') { select('replay'); sync(true); }
  });
  document.addEventListener('pedagogie-replay-play', (event) => {
    if (event.detail?.path !== getPath()) return;
    if (replay?.id !== event.detail.id) {
      if (active && !paused) control('pause');
      active = false; paused = true; position = 0;
    }
    replay = event.detail;
    start();
  });
  document.addEventListener('copilot-play-example', (event) => {
    if (event.detail?.id !== replay?.id || !matches()) { select('video'); return; }
    rate = Number(event.detail.rate) || rate;
    select('replay');
  });
  document.addEventListener('copilot-example-control', (event) => {
    if (event.detail?.id === replay?.id && event.detail.action === 'rate') rate = Number(event.detail.rate) || 1;
  });
  document.addEventListener('copilot-example-state', (event) => {
    if (event.detail?.id !== replay?.id) return;
    active = Boolean(event.detail.playing); paused = !active;
    if (active) position = 0;
    sync(true); paint();
  });
  for (const name of ['copilot-example-progress', 'copilot-example-frame']) document.addEventListener(name, (event) => {
    if (event.detail?.id !== replay?.id || !matches()) return;
    previousPosition = position;
    position = Number(event.detail.position) || 0;
    const crossedPause = replay.example.markers?.some((marker) => previousPosition < marker.until && position >= marker.until);
    if ('paused' in event.detail) paused = Boolean(event.detail.paused);
    sync(Boolean(crossedPause));
  });
  document.addEventListener('pedagogie-selection-change', () => {
    if (!matches()) { select('video'); replay = null; paint(); }
  });
  document.addEventListener('app-switch-training-view', (event) => {
    if (event.detail?.view !== 'pedagogie') select('video');
  });
  paint();
  return {
    reset() { select('video'); replay = null; active = false; paused = true; position = 0; paint(); },
    isReplay: () => mode === 'replay',
    videoMode: () => select('video'),
    setRate(value) { rate = value; if (mode === 'replay') { control('rate', { rate }); sync(); } },
  };
}
