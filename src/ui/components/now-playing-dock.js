// [Claude] — 2026-11-27 — « En cours de lecture », dans la barre du clavier (visible de tous les onglets).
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

/**
 * Monte le lecteur dans `#keyboard-playing`.
 * @param {HTMLElement} dock
 * @param {{current: Function, subscribe: Function, toggle: Function, stop: Function, goTo: Function}} nowPlaying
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
    <span class="vk-now-progress" aria-hidden="true"><span data-role="fill"></span></span>`;
  const el = (sel) => dock.querySelector(sel);
  const main = el('[data-action="pause"]');
  let shownKey = '';

  function render() {
    const now = nowPlaying.current?.();
    dock.hidden = !now;
    if (!now) { shownKey = ''; return; }
    const paused = Boolean(now.paused) || !now.playing;
    const key = `${now.id}|${now.kind}|${now.title}|${paused}`;
    if (key !== shownKey) {
      shownKey = key;
      dock.classList.toggle('is-paused', paused);
      el('.vk-now-icon').innerHTML = SOURCE[sourceKey(now.kind)];
      el('[data-role="title"]').textContent = now.title || now.label || 'Lecture';
      el('[data-role="source"]').textContent = now.label || '';
      const go = el('[data-action="goto"]');
      go.title = now.label ? `Aller à ${now.label} : ${now.title || ''}` : 'Aller à la source';
      go.setAttribute('aria-label', go.title);
      main.innerHTML = paused ? ICON.play : ICON.pause;
      main.setAttribute('aria-label', paused ? 'Reprendre la lecture' : 'Mettre la lecture en pause');
      main.title = paused ? 'Reprendre' : 'Pause';
    }
    const duration = Number(now.duration) || 0;
    const position = Math.max(0, Math.min(duration || Infinity, Number(now.position) || 0));
    el('[data-role="fill"]').style.width = duration > 0 ? `${(position / duration) * 100}%` : '0%';
    el('[data-role="time"]').textContent = duration > 0 ? ` · ${clock(position)} / ${clock(duration)}` : '';
  }

  main.addEventListener('click', () => { nowPlaying.toggle?.(); render(); });
  el('[data-action="stop"]').addEventListener('click', () => { nowPlaying.stop?.(); render(); });
  el('[data-action="goto"]').addEventListener('click', () => nowPlaying.goTo?.());
  nowPlaying.subscribe?.(render);
  // La position avance sans évènement : un rafraîchissement léger (4 fois par seconde) suffit pour le trait.
  const timer = setInterval(render, 250);
  render();
  return { render, destroy() { clearInterval(timer); } };
}
