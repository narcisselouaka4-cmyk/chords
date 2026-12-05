// [Claude] — 2026-10-14 — La barre du passage, sous la vidéo de Pédagogie IA.
//
// Narcisse : « au niveau des passages, ce n'est pas clair ni assez intuitif. On ne comprend pas
// tout de suite que définir un passage va servir à Copilot pour repérer la section souhaitée.
// Plutôt que d'expliquer en petit texte gris […], le mieux serait de faire un système de régions,
// un peu comme dans Studio. L'utilisateur choisit son passage avec une petite animation pour que
// ce soit évident ».
//
// Une barre de la durée de la vidéo, avec une bande de chapitres lorsque disponibles :
//   - glisser sur la barre trace une RÉGION, comme dans le Studio ; ses poignées la règlent, on
//     la déplace en la tirant ;
//   - un simple clic place la vidéo ; la tête de lecture avance avec elle ;
//   - sans région, le Copilote regarde les 30 dernières secondes : un reflet suit la tête.
//
// Composant DOM sans dépendance : createPassageTimeline(options) rend { root, update, flash }.

const MIN_SECONDS = 1;
const DRAG_THRESHOLD = 4; // px avant qu'un appui devienne un glisser

const clock = (t) => {
  const s = Math.max(0, Math.floor((Number(t) || 0) + 1e-6));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function node(tag, className, attrs = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v);
  }
  return el;
}

/** [Claude] — 2026-10-04 — Une durée, dite comme on la lit : « 26 s », « 1 min 05 », « 10 min ». */
function durationText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  if (!m) return `${sec} s`;
  return sec ? `${m} min ${String(sec).padStart(2, '0')}` : `${m} min`;
}


/**
 * @param {object} options
 * @param {(t: number) => void} options.onSeek - un clic sur la barre
 * @param {(range: {start: number, end: number}|null, how: 'drag'|'step'|'keys') => void} options.onRegion - région tracée / réglée / effacée
 * @param {number} [options.maxSeconds] - longueur maximale d'une région (600 s par défaut)
 * @param {number} [options.followSeconds] - longueur du reflet qui suit la vidéo (30 s)
 */
export function createPassageTimeline({
  onSeek = () => {}, onRegion = () => {}, onChapter = () => {}, onAnalyzeChapter = () => {}, maxSeconds = 600, followSeconds = 30,
} = {}) {
  const root = node('div', 'passage-timeline', { role: 'group', 'aria-label': 'Le passage du Copilote' });
  const track = node('div', 'passage-timeline-track');
  const follow = node('div', 'passage-timeline-follow', { 'aria-hidden': 'true' });
  const savedRanges = node('div', 'passage-timeline-saved', { 'aria-hidden': 'true' });
  const region = node('div', 'passage-timeline-region');
  const regionLabel = node('span', 'passage-timeline-region-label', { 'aria-hidden': 'true' });
  const handleStart = node('button', 'passage-timeline-handle is-start', { type: 'button', 'aria-label': 'Début du passage (flèches : une seconde, Maj : cinq)' });
  const handleEnd = node('button', 'passage-timeline-handle is-end', { type: 'button', 'aria-label': 'Fin du passage (flèches : une seconde, Maj : cinq)' });
  const playhead = node('div', 'passage-timeline-playhead', { 'aria-hidden': 'true' });
  const ghost = node('div', 'passage-timeline-ghost', { 'aria-hidden': 'true' });
  region.append(regionLabel, handleStart, handleEnd);
  track.append(follow, savedRanges, region, ghost, playhead);
  const scale = node('div', 'passage-timeline-scale', { 'aria-hidden': 'true' });
  const chapters = node('div', 'passage-timeline-chapters', { role: 'group', 'aria-label': 'Chapitres du tutoriel' });
  chapters.hidden = true;
  const scaleStart = node('span', '', { text: '0:00' });
  const scaleEnd = node('span', '', { text: '0:00' });
  scale.append(scaleStart, scaleEnd);
  // [Claude] — 2026-12-05 — Repères des techniques du pianiste (tutorial-techniques.js) : une marque
  // datée par technique, son nom au survol, un clic amène au passage. Pas de panneau en plus.
  const techniques = node('div', 'passage-timeline-techniques', { role: 'group', 'aria-label': 'Techniques du pianiste' });
  techniques.hidden = true;
  root.append(techniques, track, scale, chapters);

  const state = { duration: 0, now: 0, range: null, chapters: [], editable: true, choosing: false, manual: false };
  let chapterCells = [];
  const pct = (t) => (state.duration > 0 ? Math.max(0, Math.min(100, (t / state.duration) * 100)) : 0);
  const timeAt = (clientX) => {
    const r = track.getBoundingClientRect();
    if (!(r.width > 0) || !(state.duration > 0)) return 0;
    return Math.max(0, Math.min(state.duration, ((clientX - r.left) / r.width) * state.duration));
  };
  const clampRange = (start, end, fixed = 'start') => {
    let s = Math.max(0, Math.min(start, state.duration));
    let e = Math.max(0, Math.min(end, state.duration));
    if (e < s) [s, e] = [e, s];
    if (e - s < MIN_SECONDS) {
      if (fixed === 'start') e = Math.min(state.duration, s + MIN_SECONDS);
      else s = Math.max(0, e - MIN_SECONDS);
    }
    const limit = state.manual ? state.duration : maxSeconds;
    if (e - s > limit) {
      if (fixed === 'start') e = s + limit;
      else s = e - limit;
    }
    return { start: Math.round(s * 10) / 10, end: Math.round(e * 10) / 10 };
  };

  function paintRegion() {
    const r = state.editable ? state.range : null;
    region.hidden = !r;
    root.classList.toggle('has-region', Boolean(r));
    if (r) {
      region.style.left = `${pct(r.start)}%`;
      region.style.width = `${Math.max(0.4, pct(r.end) - pct(r.start))}%`;
      regionLabel.textContent = `${clock(r.start)} → ${clock(r.end)} · ${durationText(r.end - r.start)}`;
      // Près d'un bord, l'étiquette se cale sur la région au lieu de déborder.
      const middle = (pct(r.start) + pct(r.end)) / 2;
      region.classList.toggle('is-near-start', middle < 8);
      region.classList.toggle('is-near-end', middle > 92);
      handleStart.setAttribute('aria-valuetext', clock(r.start));
      handleEnd.setAttribute('aria-valuetext', clock(r.end));
    }
    // Sans région : le reflet des 30 dernières secondes suit la tête de lecture.
    follow.hidden = Boolean(r) || state.manual || !state.editable || !(state.duration > 0);
    if (!follow.hidden) {
      const end = Math.max(state.now, Math.min(followSeconds, state.duration));
      const start = Math.max(0, end - followSeconds);
      follow.style.left = `${pct(start)}%`;
      follow.style.width = `${pct(end) - pct(start)}%`;
    }
  }

  function paintNow() {
    playhead.style.left = `${pct(state.now)}%`;
  }

  /** Un éclat sur la région : elle vient d'être posée (ou choisie dans le guide). */
  function flash() {
    region.classList.remove('is-new');
    void region.offsetWidth;
    region.classList.add('is-new');
  }

  // ── Glisser ────────────────────────────────────────────────────────────────
  let drag = null;
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !(state.duration > 0)) return;
    if (!state.editable) {
      onSeek(timeAt(e.clientX));
      return;
    }
    const onHandle = e.target === handleStart ? 'start' : e.target === handleEnd ? 'end' : null;
    const inside = !onHandle && state.range && region.contains(e.target);
    const t = timeAt(e.clientX);
    drag = {
      id: e.pointerId,
      x: e.clientX,
      t0: t,
      mode: onHandle ? `edge-${onHandle}` : inside ? 'move' : 'new',
      origin: state.range ? { ...state.range } : null,
      moved: false,
    };
    try { track.setPointerCapture(e.pointerId); } catch (_) { /* pointeur relâché */ }
    if (onHandle) e.preventDefault();
  });
  track.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) {
      // Le survol : un repère fin là où un clic placerait la vidéo.
      if (state.duration > 0 && !drag) {
        ghost.hidden = false;
        ghost.style.left = `${pct(timeAt(e.clientX))}%`;
      }
      return;
    }
    if (!drag.moved && Math.abs(e.clientX - drag.x) < DRAG_THRESHOLD) return;
    drag.moved = true;
    root.classList.add('is-dragging');
    const t = timeAt(e.clientX);
    if (drag.mode === 'new') state.range = clampRange(Math.min(drag.t0, t), Math.max(drag.t0, t), t >= drag.t0 ? 'start' : 'end');
    else if (drag.mode === 'edge-start') state.range = clampRange(t, drag.origin.end, 'end');
    else if (drag.mode === 'edge-end') state.range = clampRange(drag.origin.start, t, 'start');
    else if (drag.mode === 'move') {
      const len = drag.origin.end - drag.origin.start;
      let s = drag.origin.start + (t - drag.t0);
      s = Math.max(0, Math.min(state.duration - len, s));
      state.range = { start: Math.round(s * 10) / 10, end: Math.round((s + len) * 10) / 10 };
    }
    paintRegion();
  });
  const finish = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const d = drag;
    drag = null;
    root.classList.remove('is-dragging');
    if (!d.moved) {
      // Un clic : la vidéo va là (une poignée cliquée ne bouge rien).
      if (!d.mode.startsWith('edge')) onSeek(timeAt(e.clientX));
      return;
    }
    if (d.mode === 'new') flash();
    onRegion(state.range ? { ...state.range } : null, 'drag');
  };
  track.addEventListener('pointerup', finish);
  track.addEventListener('pointercancel', finish);
  track.addEventListener('pointerleave', () => { ghost.hidden = true; });
  ghost.hidden = true;

  // Les poignées au clavier : une seconde (Maj : cinq).
  for (const [handle, edge] of [[handleStart, 'start'], [handleEnd, 'end']]) {
    handle.addEventListener('keydown', (e) => {
      if (!state.range || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const step = (e.shiftKey ? 5 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
      state.range = edge === 'start'
        ? clampRange(state.range.start + step, state.range.end, 'end')
        : clampRange(state.range.start, state.range.end + step, 'start');
      paintRegion();
      onRegion({ ...state.range }, 'keys');
    });
  }

  function renderChapters() {
    chapters.hidden = !state.chapters.length;
    const strip = node('div', 'passage-timeline-chapter-strip');
    strip.style.gridTemplateColumns = state.chapters.map(({ start, end }) => `minmax(24px, ${Math.max(0.001, end - start)}fr)`).join(' ');
    chapterCells = state.chapters.map(({ start, title }, index) => {
      const name = `${index + 1} · ${title}`;
      const cell = node('div', 'passage-timeline-chapter-cell');
      const button = node('button', 'passage-timeline-chapter', { type: 'button', title, 'aria-label': name });
      button.append(node('span', 'passage-timeline-chapter-number', { text: index + 1, 'aria-hidden': 'true' }),
        node('span', 'passage-timeline-chapter-title', { text: `· ${title}`, 'aria-hidden': 'true' }));
      button.onclick = () => state.choosing ? onChapter(index) : onSeek(start, { chapter: true });
      const analyze = node('button', 'passage-timeline-chapter-analyze', {
        type: 'button', title: 'Analyser ce chapitre', 'aria-label': `Analyser ce chapitre — ${title}`,
      });
      analyze.append(node('span', 'passage-timeline-chapter-analyze-icon', { text: '+', 'aria-hidden': 'true' }),
        node('span', 'passage-timeline-chapter-analyze-label', { text: 'Analyser ce chapitre', 'aria-hidden': 'true' }));
      analyze.onclick = () => onAnalyzeChapter(state.chapters[index]);
      cell.append(button, analyze);
      strip.append(cell);
      return { cell, button, analyze };
    });
    chapters.replaceChildren(strip);
  }

  function paintChapters() {
    for (const [index, { cell, button, analyze }] of chapterCells.entries()) {
      if (state.choosing) button.setAttribute('aria-pressed', String(state.selected?.has(index) ?? false));
      else button.removeAttribute('aria-pressed');
      const fill = state.fills?.[index] ?? 1;
      cell.classList.toggle('is-unread', !state.choosing && fill < 0.99999);
      cell.classList.toggle('is-covered', !state.choosing && fill >= 0.99999);
      cell.classList.toggle('is-reading', state.activeChapters?.has(index) ?? false);
      cell.style.setProperty('--chapter-fill', `${Math.min(1, fill) * 100}%`);
      analyze.hidden = state.choosing || state.analysisBusy || fill >= 0.99999;
    }
  }

  /**
   * @param {{duration?: number, now?: number, range?: {start: number, end: number}|null}} next
   */
  function update(next = {}) {
    const durationChanged = Number.isFinite(next.duration) && next.duration !== state.duration;
    if (durationChanged) {
      state.duration = next.duration;
      scaleEnd.textContent = clock(next.duration);
    }
    if ('chapters' in next && next.chapters !== state.chapters) {
      state.chapters = next.chapters;
      renderChapters();
    }
    if ('manual' in next && state.manual !== next.manual) {
      state.manual = next.manual;
      root.classList.toggle('is-analysis-selection', state.manual);
      root.setAttribute('aria-label', state.manual ? 'Plage à analyser' : 'Le passage du Copilote');
    }
    if ('editable' in next) {
      state.editable = next.editable;
      track.classList.toggle('is-seek-only', !state.editable);
    }
    if ('chapters' in next) {
      const { choosing, selected, fills, analysisBusy, activeChapters } = next;
      Object.assign(state, { choosing, selected, fills, analysisBusy, activeChapters });
      paintChapters();
    }
    if ('savedRanges' in next) {
      savedRanges.replaceChildren(...next.savedRanges.map(({ start, end }) => {
        const mark = node('span', 'passage-timeline-saved-range');
        mark.style.left = `${pct(start)}%`;
        mark.style.width = `${pct(end) - pct(start)}%`;
        return mark;
      }));
    }
    if ('techniques' in next) {
      const list = Array.isArray(next.techniques) ? next.techniques : [];
      techniques.hidden = !list.length;
      techniques.replaceChildren(...list.map((t) => {
        const text = `${clock(t.start)} · ${t.term}`;
        const mark = node('button', 'passage-timeline-technique', { type: 'button', title: `${text} — ${t.detail}`, 'aria-label': text });
        mark.style.left = `${pct(t.start)}%`;
        mark.addEventListener('click', () => onSeek(t.start, { technique: t.id }));
        return mark;
      }));
    }
    if ('range' in next && !drag) state.range = next.range ? { ...next.range } : null;
    if (Number.isFinite(next.now)) state.now = next.now;
    paintRegion();
    paintNow();
  }

  return { root, update, flash };
}
