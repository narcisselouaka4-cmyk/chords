import { readPlaybackView } from '../../audio/now-playing.js';

const ICON = {
  play: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
};
// Une icône par source, au trait, dans la vignette de gauche.
const SOURCE = {
  studio: '<path d="M4 8v8M8 5v14M12 9v6M16 6v12M20 10v4"/>',
  analysis: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2"/>',
  pedagogie: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5"/>',
  copilot: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.29 1.29L3 12l5.81 1.9a2 2 0 0 1 1.29 1.29L12 21l1.9-5.81a2 2 0 0 1 1.29-1.29L21 12l-5.81-1.9a2 2 0 0 1-1.29-1.29z"/>',
  exercise: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
  session: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2M21 12h0"/>',
};
const sourceKey = (kind = '') => (/studio/.test(kind) ? 'studio' : /analy/.test(kind) ? 'analysis' : /pedago|tuto|video/.test(kind) ? 'pedagogie'
  : /copilot/.test(kind) ? 'copilot' : /exerc|demo|preview|movement/.test(kind) ? 'exercise' : /session|midi/.test(kind) ? 'session' : 'studio');


const CORNER_KEY = 'pjc.nowPlaying.corner';
const CORNERS = ['bottom-right', 'bottom-left', 'top-right', 'top-left'];
const MARGIN = 16;

export function floatVisible({ entry, view }) {
  const origin = entry?.origin;
  return Boolean(origin && view && (entry.playing || entry.paused)
    && (origin.tab !== view.tab || origin.subtab !== view.subtab));
}

// Reprend les images à la source sans déplacer ni piloter son élément vidéo.
export function mountNowPlayingFloat(dock, nowPlaying) {
  if (!dock) return null;
  dock.innerHTML = `
    <button type="button" class="vk-now-picture" hidden>
      <canvas width="288" height="162" aria-hidden="true"></canvas>
    </button>
    <div class="vk-now-controls">
      <span class="vk-now-art" aria-hidden="true">
        <svg class="vk-now-icon" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
          stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></svg>
      </span>
      <button type="button" class="vk-now-meta"></button>
      <span class="vk-now-eq" aria-hidden="true"><i></i><i></i><i></i></span>
      <button type="button" class="vk-now-btn vk-now-main"></button>
      <button type="button" class="vk-now-btn vk-now-stop" aria-label="Arrêter la lecture" title="Arrêter">${ICON.stop}</button>
    </div>
    <span class="vk-now-progress" aria-hidden="true"><span></span></span>`;
  const el = (selector) => dock.querySelector(selector);
  const title = el('.vk-now-meta');
  const picture = el('.vk-now-picture');
  const canvas = picture.querySelector('canvas');
  const context = canvas.getContext('2d');
  const toggle = el('.vk-now-main');
  const progress = el('.vk-now-progress > span');
  const keyboard = document.getElementById('keyboard-panel');
  let corner = CORNERS[0];
  try {
    const saved = window.localStorage.getItem(CORNER_KEY);
    if (CORNERS.includes(saved)) corner = saved;
  } catch { /* Le lecteur fonctionne sans stockage. */ }

  let drag = null;
  let suppressClick = false;
  let entry = null;
  let video = null;
  let frameTimer = null;
  let lastFrameAt = -Infinity;
  let progressTimer = null;

  function bounds() {
    const keyboardTop = keyboard?.getBoundingClientRect()?.top;
    const floor = keyboard?.getClientRects().length ? Math.min(window.innerHeight, keyboardTop) : window.innerHeight;
    dock.style.setProperty('--vk-now-floor', `${floor}px`);
    const width = dock.offsetWidth;
    const height = dock.offsetHeight;
    return {
      left: Math.min(MARGIN, Math.max(0, window.innerWidth - width)),
      right: Math.max(0, window.innerWidth - width - MARGIN),
      top: Math.min(MARGIN, Math.max(0, floor - height)),
      bottom: Math.max(0, floor - height - MARGIN),
    };
  }

  function place(x, y) {
    dock.style.transform = `translate(${x}px, ${y}px)`;
  }

  function placeInCorner() {
    if (dock.hidden || drag?.moving) return;
    const { left, right, top, bottom } = bounds();
    place(corner.endsWith('left') ? left : right, corner.startsWith('top') ? top : bottom);
  }

  function drawFrame() {
    frameTimer = null;
    if (!video || dock.hidden || document.hidden || !dock.checkVisibility({ visibilityProperty: true })) return;
    if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
      const scale = Math.min(canvas.width / video.videoWidth, canvas.height / video.videoHeight);
      const width = video.videoWidth * scale;
      const height = video.videoHeight * scale;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(video, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
      lastFrameAt = performance.now();
    }
    if (entry?.playing) frameTimer = setTimeout(drawFrame, 1000 / 15);
  }

  function refreshFrame() {
    if (frameTimer !== null || !video || dock.hidden || document.hidden) return;
    frameTimer = setTimeout(drawFrame, Math.max(0, 1000 / 15 - (performance.now() - lastFrameAt)));
  }

  function render() {
    const next = nowPlaying.current();
    const visible = floatVisible({ entry: next, view: readPlaybackView(document) });
    const wasHidden = dock.hidden;
    dock.hidden = !visible;
    if (!visible) {
      clearTimeout(frameTimer);
      frameTimer = null;
      clearInterval(progressTimer);
      progressTimer = null;
      drag = null;
      dock.classList.remove('is-dragging');
      entry = null;
      video = null;
      return;
    }

    const nextVideo = context ? next.video : null;
    const videoChanged = video !== nextVideo;
    picture.hidden = !nextVideo;
    if (videoChanged) {
      video = nextVideo;
      context?.clearRect(0, 0, canvas.width, canvas.height);
    }
    const playing = next.playing;
    if (!entry || entry.kind !== next.kind || entry.title !== next.title || entry.label !== next.label) {
      const name = next.title || next.label || 'Lecture';
      el('.vk-now-icon').innerHTML = SOURCE[sourceKey(next.kind)];
      title.textContent = name;
      title.title = name;
      title.setAttribute('aria-label', `Revenir à la lecture · ${name}`);
      picture.setAttribute('aria-label', `Revenir à la vidéo · ${name}`);
    }
    if (!entry || entry.playing !== playing) {
      dock.classList.toggle('is-playing', playing);
      toggle.innerHTML = playing ? ICON.pause : ICON.play;
      toggle.title = playing ? 'Mettre en pause' : 'Reprendre';
      toggle.setAttribute('aria-label', playing ? 'Mettre la lecture en pause' : 'Reprendre la lecture');
    }
    entry = next;
    const fraction = next.duration > 0 ? Math.max(0, Math.min(1, next.position / next.duration)) : 0;
    progress.style.width = `${fraction * 100}%`;
    if (wasHidden || videoChanged) placeInCorner();
    if (!playing || !video || document.hidden) {
      clearTimeout(frameTimer);
      frameTimer = null;
    }
    if (video && (playing || videoChanged || wasHidden)) refreshFrame();
    if (playing && progressTimer === null) progressTimer = setInterval(render, 250);
    if (!playing && progressTimer !== null) {
      clearInterval(progressTimer);
      progressTimer = null;
    }
  }

  title.addEventListener('click', () => nowPlaying.goTo(entry?.id));
  picture.addEventListener('click', () => nowPlaying.goTo(entry?.id));
  toggle.addEventListener('click', () => nowPlaying.toggle(entry?.id));
  el('.vk-now-stop').addEventListener('click', () => nowPlaying.stop(entry?.id));
  dock.addEventListener('pointerdown', (event) => {
    if (drag || !event.isPrimary || event.button !== 0 || event.target.closest('.vk-now-btn')) return;
    suppressClick = false;
    const box = dock.getBoundingClientRect();
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: box.left, y: box.top, moving: false };
    dock.classList.remove('is-snapping');
    (event.target.closest('button') || dock).setPointerCapture(event.pointerId);
  });
  dock.addEventListener('pointermove', (event) => {
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moving && Math.hypot(dx, dy) < 4) return;
    drag.moving = true;
    dock.classList.add('is-dragging');
    const { left, right, top, bottom } = bounds();
    place(Math.max(left, Math.min(right, drag.x + dx)), Math.max(top, Math.min(bottom, drag.y + dy)));
  });
  function endDrag(event) {
    if (event.pointerId !== drag?.id) return;
    const moved = drag.moving;
    drag = null;
    if (!moved) return;
    suppressClick = event.type === 'pointerup';
    if (suppressClick) {
      const box = dock.getBoundingClientRect();
      const { left, right, top, bottom } = bounds();
      const vertical = Math.abs(box.top - top) < Math.abs(box.top - bottom) ? 'top' : 'bottom';
      const horizontal = Math.abs(box.left - left) < Math.abs(box.left - right) ? 'left' : 'right';
      corner = `${vertical}-${horizontal}`;
      try { window.localStorage.setItem(CORNER_KEY, corner); } catch { /* Le coin reste mémorisé pour la séance. */ }
    }
    dock.classList.remove('is-dragging');
    dock.classList.add('is-snapping');
    placeInCorner();
  }
  dock.addEventListener('transitionend', (event) => {
    if (event.target === dock && event.propertyName === 'transform') dock.classList.remove('is-snapping');
  });
  dock.addEventListener('pointerup', endDrag);
  dock.addEventListener('pointercancel', endDrag);
  dock.addEventListener('lostpointercapture', endDrag);
  dock.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail || event.target.closest('.vk-now-btn')) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  const views = new MutationObserver(render);
  views.observe(document.documentElement, { attributes: true, attributeFilter: ['data-app-tab'] });
  const practice = document.getElementById('practice-tab');
  if (practice) views.observe(practice, { attributes: true, attributeFilter: ['data-training-view'] });
  const sizes = new ResizeObserver(placeInCorner);
  if (keyboard) sizes.observe(keyboard);
  sizes.observe(dock);
  window.addEventListener('resize', placeInCorner);
  document.addEventListener('visibilitychange', render);
  const unsubscribe = nowPlaying.subscribe(render);
  render();
  return { destroy() {
    views.disconnect();
    sizes.disconnect();
    window.removeEventListener('resize', placeInCorner);
    document.removeEventListener('visibilitychange', render);
    unsubscribe();
    clearTimeout(frameTimer);
    clearInterval(progressTimer);
    dock.remove();
  } };
}
