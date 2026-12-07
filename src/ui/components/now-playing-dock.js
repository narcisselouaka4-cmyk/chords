// « En cours de lecture », dans la sous-navigation de tous les onglets.
//
// Narcisse : comme la barre du bas de Spotify / Deezer. Ce qui joue (Studio, Analyse, Pédagogie, Copilote,
// Exercices, Sessions), son titre, Lecture / Pause, Arrêter, et un fin trait de progression ; un clic sur le titre
// ramène à l'onglet d'origine. Une seule lecture à la fois : c'est le registre (src/audio/now-playing.js) qui en
// décide ; ce module ne fait que l'afficher et lui transmettre les gestes.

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

/** « 1:05 » */
const clock = (s) => { const t = Math.max(0, Math.round(Number(s) || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

const ICON_LIST = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h11M4 12h11M4 17h7"/><path d="m16 15 2.5-2.5L21 15"/></svg>';
const ICON_VOLUME = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4h4l5 4V6L8 10z"/><path d="M16.5 9a4 4 0 0 1 0 6"/></svg>';

const escapeText = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * Monte le lecteur dans `#now-playing-dock`.
 * [Claude] — 2026-11-27 — Plusieurs lectures (Narcisse : « afficher plusieurs lecteurs et les jouer en même temps
 * quand on le veut », avec un volume par lecture). La pastille montre la dernière lecture lancée ; le bouton « liste »
 * (avec « +N » quand d'autres jouent) ouvre un panneau vers le bas : l'interrupteur « Simultané », une rangée par
 * lecture (lecture/pause, arrêter, progression, volume), « Tout mettre en pause », « Tout arrêter ».
 * @param {HTMLElement} dock
 * @param {object} nowPlaying registre (src/audio/now-playing.js)
 */
export function mountNowPlayingDock(dock, nowPlaying) {
  if (!dock || !nowPlaying) return null;
  dock.classList.add('vk-now');
  dock.setAttribute('aria-label', 'En cours de lecture');
  dock.innerHTML = `
    <span class="vk-now-art" aria-hidden="true">
      <svg class="vk-now-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linecap="round" stroke-linejoin="round"></svg>
      <span class="vk-now-eq"><i></i><i></i><i></i></span>
    </span>
    <button type="button" class="vk-now-meta" data-action="goto">
      <span class="vk-now-title" data-role="title"></span>
      <span class="vk-now-sub"><span data-role="source"></span><span class="vk-now-time" data-role="time"></span></span>
    </button>
    <button type="button" class="vk-now-btn vk-now-main" data-action="pause"></button>
    <button type="button" class="vk-now-btn" data-action="stop" aria-label="Arrêter la lecture" title="Arrêter">${ICON.stop}</button>
    <button type="button" class="vk-now-btn vk-now-list" data-action="list" aria-haspopup="dialog" aria-expanded="false"
      aria-controls="vk-now-panel" title="Lectures en cours">${ICON_LIST}<span class="vk-now-count" data-role="count" hidden></span></button>
    <span class="vk-now-progress" aria-hidden="true"><span data-role="fill"></span></span>`;
  const panel = document.createElement('div');
  panel.id = 'vk-now-panel';
  panel.className = 'vk-now-panel';
  panel.setAttribute('popover', 'auto');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Lectures en cours');
  panel.innerHTML = `
    <div class="vk-now-panel-head">
      <strong>Lectures en cours</strong>
      <label class="vk-now-switch" title="Allumé : lancer un son s'ajoute aux autres au lieu de les mettre en pause">
        <input type="checkbox" role="switch" data-role="simultaneous"><span class="vk-now-switch-track" aria-hidden="true"></span>
        <span>Simultané</span>
      </label>
    </div>
    <ol class="vk-now-rows" data-role="rows"></ol>
    <div class="vk-now-panel-foot">
      <button type="button" data-action="pause-all">Tout mettre en pause</button>
      <button type="button" data-action="stop-all">Tout arrêter</button>
    </div>`;
  document.body.appendChild(panel);
  const el = (sel) => dock.querySelector(sel);
  const main = el('[data-action="pause"]');
  const listBtn = el('[data-action="list"]');
  const rowsHost = panel.querySelector('[data-role="rows"]');
  const simultaneous = panel.querySelector('[data-role="simultaneous"]');
  let shownKey = '';
  let rowsKey = '';
  const list = () => (nowPlaying.list ? nowPlaying.list() : [nowPlaying.current?.()].filter(Boolean));
  const progressOf = (item) => {
    const duration = Number(item.duration) || 0;
    const position = Math.max(0, Math.min(duration || Infinity, Number(item.position) || 0));
    return { duration, position, pct: duration > 0 ? (position / duration) * 100 : 0 };
  };

  function renderRows(items) {
    const key = items.map((i) => `${i.id}|${i.title}|${i.paused || !i.playing}|${i.volume == null}`).join('§');
    if (key !== rowsKey) {
      rowsKey = key;
      rowsHost.innerHTML = items.map((item) => {
        const paused = Boolean(item.paused) || !item.playing;
        const volume = item.volume == null ? null : Math.round(item.volume * 100);
        return `<li class="vk-now-row${paused ? ' is-paused' : ''}" data-id="${escapeText(item.id)}">
          <span class="vk-now-art" aria-hidden="true"><svg class="vk-now-icon" viewBox="0 0 24 24" width="15" height="15" fill="none"
            stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SOURCE[sourceKey(item.kind)]}</svg>
            <span class="vk-now-eq"><i></i><i></i><i></i></span></span>
          <button type="button" class="vk-now-meta" data-row-action="goto" title="${escapeText(item.title || item.label || 'Lecture')}">
            <span class="vk-now-title">${escapeText(item.title || item.label || 'Lecture')}</span>
            <span class="vk-now-sub">${escapeText(item.label || '')}<span class="vk-now-time" data-role="row-time"></span></span>
          </button>
          <button type="button" class="vk-now-btn vk-now-main" data-row-action="toggle"
            aria-label="${paused ? 'Reprendre' : 'Mettre en pause'} : ${escapeText(item.title || item.label)}">${paused ? ICON.play : ICON.pause}</button>
          <button type="button" class="vk-now-btn" data-row-action="stop" aria-label="Arrêter : ${escapeText(item.title || item.label)}">${ICON.stop}</button>
          <span class="vk-now-row-bar" aria-hidden="true"><span data-role="row-fill"></span></span>
          ${volume == null ? '<span class="vk-now-volume is-off" title="Ce son passe par le piano de l\'application, partagé avec ton clavier MIDI : son volume se règle dans la barre du clavier.">Volume du piano de l\'app</span>'
            : `<label class="vk-now-volume">${ICON_VOLUME}<input type="range" min="0" max="100" value="${volume}" style="--vk-vol: ${volume}%" data-row-action="volume"
              aria-label="Volume : ${escapeText(item.title || item.label)}"><output>${volume} %</output></label>`}
        </li>`;
      }).join('');
    }
    for (const item of items) {
      const row = rowsHost.querySelector(`[data-id="${CSS.escape(item.id)}"]`);
      if (!row) continue;
      const { duration, position, pct } = progressOf(item);
      row.querySelector('[data-role="row-fill"]').style.width = `${pct}%`;
      row.querySelector('[data-role="row-time"]').textContent = duration > 0 ? ` · ${clock(position)} / ${clock(duration)}` : '';
      const range = row.querySelector('[data-row-action="volume"]');
      if (range && document.activeElement !== range && item.volume != null) {
        range.value = String(Math.round(item.volume * 100));
        range.nextElementSibling.textContent = `${range.value} %`;
        range.style.setProperty('--vk-vol', `${range.value}%`);
      }
    }
  }

  function render() {
    const items = list();
    const now = items[0] || null;
    dock.hidden = !now;
    if (!now) { shownKey = ''; if (panel.matches?.(':popover-open')) panel.hidePopover?.(); return; }
    const paused = Boolean(now.paused) || !now.playing;
    const key = `${now.id}|${now.kind}|${now.title}|${paused}`;
    if (key !== shownKey) {
      shownKey = key;
      dock.classList.toggle('is-paused', paused);
      el('.vk-now-icon').innerHTML = SOURCE[sourceKey(now.kind)];
      el('[data-role="title"]').textContent = now.title || now.label || 'Lecture';
      el('[data-role="source"]').textContent = now.label || '';
      const go = el('[data-action="goto"]');
      go.title = now.title || now.label || 'Lecture';
      go.setAttribute('aria-label', now.label ? `Aller à ${now.label} : ${go.title}` : `Aller à la source : ${go.title}`);
      main.innerHTML = paused ? ICON.play : ICON.pause;
      main.setAttribute('aria-label', paused ? 'Reprendre la lecture' : 'Mettre la lecture en pause');
      main.title = paused ? 'Reprendre' : 'Pause';
    }
    const { duration, position, pct } = progressOf(now);
    el('[data-role="fill"]').style.width = `${pct}%`;
    el('[data-role="time"]').textContent = duration > 0 ? ` · ${clock(position)} / ${clock(duration)}` : '';
    const count = el('[data-role="count"]');
    count.hidden = items.length < 2;
    count.textContent = `+${items.length - 1}`;
    listBtn.setAttribute('aria-label', items.length > 1 ? `Lectures en cours (${items.length})` : 'Lectures en cours');
    simultaneous.checked = Boolean(nowPlaying.isSimultaneous?.());
    if (panel.matches?.(':popover-open')) renderRows(items);
  }

  function place() {
    const box = dock.getBoundingClientRect();
    const margin = 8;
    const top = box.bottom + margin;
    panel.style.left = `${Math.max(margin, Math.min(box.right - panel.offsetWidth, window.innerWidth - panel.offsetWidth - margin))}px`;
    panel.style.top = `${top}px`;
    panel.style.setProperty('--vk-now-available', `${Math.max(0, window.innerHeight - top - margin)}px`);
  }
  main.addEventListener('click', () => { nowPlaying.toggle?.(); render(); });
  el('[data-action="stop"]').addEventListener('click', () => { nowPlaying.stop?.(); render(); });
  el('[data-action="goto"]').addEventListener('click', () => nowPlaying.goTo?.());
  listBtn.addEventListener('click', () => {
    if (panel.matches(':popover-open')) { panel.hidePopover(); return; }
    rowsKey = '';
    renderRows(list());
    panel.showPopover();
    place();
  });
  panel.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    listBtn.setAttribute('aria-expanded', String(open));
    if (!open) listBtn.focus({ preventScroll: true });
  });
  simultaneous.addEventListener('change', () => { nowPlaying.setSimultaneous?.(simultaneous.checked); render(); });
  panel.querySelector('[data-action="pause-all"]').addEventListener('click', () => { nowPlaying.pauseAll?.(); render(); });
  panel.querySelector('[data-action="stop-all"]').addEventListener('click', () => { nowPlaying.stopAll?.(); render(); });
  rowsHost.addEventListener('click', (event) => {
    const button = event.target.closest('[data-row-action]');
    const id = event.target.closest('[data-id]')?.dataset.id;
    if (!button || !id) return;
    const action = button.dataset.rowAction;
    if (action === 'toggle') nowPlaying.toggle?.(id);
    else if (action === 'stop') nowPlaying.stop?.(id);
    else if (action === 'goto') { panel.hidePopover(); nowPlaying.goTo?.(id); }
    render();
  });
  rowsHost.addEventListener('input', (event) => {
    const range = event.target.closest('[data-row-action="volume"]');
    const id = event.target.closest('[data-id]')?.dataset.id;
    if (!range || !id) return;
    range.nextElementSibling.textContent = `${range.value} %`;
    range.style.setProperty('--vk-vol', `${range.value}%`);
    nowPlaying.setVolume?.(id, Number(range.value) / 100);
  });
  const reposition = () => queueMicrotask(() => { if (panel.matches(':popover-open')) place(); });
  window.addEventListener('resize', reposition);
  document.addEventListener('app-switch-tab', reposition);
  document.addEventListener('app-switch-training-view', reposition);
  nowPlaying.subscribe?.(render);
  // La position avance sans évènement : un rafraîchissement léger (4 fois par seconde) suffit pour les traits.
  const timer = setInterval(render, 250);
  render();
  return { render, destroy() {
    clearInterval(timer);
    window.removeEventListener('resize', reposition);
    document.removeEventListener('app-switch-tab', reposition);
    document.removeEventListener('app-switch-training-view', reposition);
    panel.remove();
  } };
}
