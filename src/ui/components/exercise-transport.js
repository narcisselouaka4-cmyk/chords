import { createSpeedMenu, setSpeedMenuValue } from './speed-menu.js';

// [Claude] — 2026-11-27 — Le lecteur des démos d'Exercices (Parcours harmonique et Bibliothèque), refait en vrai
// mini-lecteur (Narcisse : « comme YouTube, Deezer, Spotify, en version mini ; le panneau n'est pas assez grand »).
//   - Toujours visible, y compris avant la lecture : le gros bouton rond lance la démo (onPlay), puis pause/reprise.
//   - Mesure précédente / suivante, Arrêter, barre qui se REMPLIT (poignée au survol), temps écoulé / total,
//     vitesse et tempo.
//   - Colonne étroite : barre en haut, commandes centrées dessous. Large : une seule rangée (requête de conteneur).
//   - « En cours : … » quand une autre démo joue que celle affichée (Bibliothèque) : on la voit, on peut la mettre en
//     pause ou l'arrêter ; la barre de la carte affichée, elle, ne bouge pas.
// Le lecteur audio reste celui de main.js : ce composant ne fait qu'afficher et transmettre les gestes.

const ICON = {
  play: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="5" y="5.5" width="2.2" height="13" rx="1"/><path d="M19 6.4v11.2a.9.9 0 0 1-1.4.75L9.6 12.75a.9.9 0 0 1 0-1.5l8-5.6a.9.9 0 0 1 1.4.75z"/></svg>',
  forward: '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="16.8" y="5.5" width="2.2" height="13" rx="1"/><path d="M5 6.4v11.2a.9.9 0 0 0 1.4.75l8-5.6a.9.9 0 0 0 0-1.5l-8-5.6A.9.9 0 0 0 5 6.4z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
};

/** « 1:05 » : des secondes, comme un lecteur audio. */
export function clockText(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** Des temps (battues) en secondes, au tempo affiché et à la vitesse choisie. */
export function beatsToSeconds(beats, tempo, rate = 1) {
  const bpm = Number(tempo) * (Number(rate) || 1);
  return bpm > 0 ? (Number(beats) || 0) * 60 / bpm : 0;
}

/**
 * @param {{onRate: Function, onToggle: Function, onSeek: Function, onBack: Function, onForward?: Function,
 *   onPlay?: Function, onStop?: Function, label?: string}} handlers
 */
export function createExerciseTransport({ onRate, onToggle, onSeek, onBack, onForward = () => {}, onPlay = () => {}, onStop = () => {},
  label = 'Lecteur de la démo' }) {
  const root = document.createElement('div');
  root.className = 'exercise-transport ex-player';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);
  root.dataset.state = 'idle';
  root.innerHTML = `<div class="ex-player-inner">
    <div class="ex-player-now" data-now hidden>
      <span class="ex-player-now-dot" aria-hidden="true"></span>
      <span class="ex-player-now-text">En cours : <b data-now-title></b></span>
      <button type="button" class="ex-player-icon" data-now-toggle aria-label="Mettre en pause">${ICON.pause}</button>
      <button type="button" class="ex-player-icon" data-now-stop aria-label="Arrêter">${ICON.stop}</button>
    </div>
    <div class="ex-player-timeline">
      <div class="ex-player-section" data-section></div>
      <input type="range" class="ex-player-seek" min="0" max="1" step="0.01" value="0" aria-label="Position dans la démo" data-position>
      <div class="ex-player-times"><span data-elapsed>0:00</span><span data-total>–:––</span></div>
    </div>
    <div class="ex-player-controls">
      <button type="button" class="ex-player-icon" data-back aria-label="Mesure précédente" title="Mesure précédente">${ICON.back}</button>
      <button type="button" class="ex-player-main" data-pause aria-label="Écouter la démo" title="Écouter la démo">${ICON.play}</button>
      <button type="button" class="ex-player-icon" data-forward aria-label="Mesure suivante" title="Mesure suivante">${ICON.forward}</button>
      <button type="button" class="ex-player-icon" data-stop aria-label="Arrêter la démo" title="Arrêter la démo">${ICON.stop}</button>
    </div>
    <div class="ex-player-settings"><span data-speed-host></span><output class="ex-player-tempo" data-tempo></output></div>
  </div>`;
  const speed = createSpeedMenu({ value: 1, name: 'Vitesse de la démo', onChange: onRate });
  root.querySelector('[data-speed-host]').append(speed);
  const main = root.querySelector('[data-pause]');
  const range = root.querySelector('[data-position]');
  let current = { active: false };
  main.addEventListener('click', () => (current.active ? onToggle() : onPlay()));
  root.querySelector('[data-back]').addEventListener('click', () => current.active && onBack());
  root.querySelector('[data-forward]').addEventListener('click', () => current.active && onForward());
  root.querySelector('[data-stop]').addEventListener('click', () => current.active && onStop());
  root.querySelector('[data-now-toggle]').addEventListener('click', () => onToggle());
  root.querySelector('[data-now-stop]').addEventListener('click', () => onStop());
  // [Claude] — 2026-11-28 — La poignée ne se fige que pendant que la souris la TIENT. Avant, un clic laissait le focus
  // sur la barre et la poignée restait figée (Narcisse : la poignée à mi-chemin, le remplissage aux trois quarts).
  let holding = false;
  range.addEventListener('pointerdown', () => { holding = true; });
  const release = () => { holding = false; };
  range.addEventListener('pointerup', release);
  range.addEventListener('pointercancel', release);
  range.addEventListener('change', release);
  // En pause, chercher montre les notes sans les jouer, comme dans le Copilote.
  range.addEventListener('input', () => {
    if (!current.active) return;
    setFill(Number(range.value), Number(range.max));
    onSeek(Number(range.value));
  });
  const setFill = (at, max) => root.style.setProperty('--ex-progress', `${max > 0 ? Math.max(0, Math.min(100, (at / max) * 100)) : 0}%`);

  return { root, update({ active, paused, at = 0, duration = 0, tempo, rate, pulseBeats = 1, section = '', otherTitle = '', otherPaused = false }) {
    current = { active };
    if (speed.dataset.value !== String(rate)) setSpeedMenuValue(speed, rate);
    root.dataset.state = active ? (paused ? 'paused' : 'playing') : 'idle';
    root.querySelector('[data-tempo]').textContent = tempo ? `${Math.round(tempo * rate / pulseBeats)} BPM${pulseBeats === 2 ? ' · blanche' : ''}` : '';
    const playing = active && !paused;
    main.innerHTML = playing ? ICON.pause : ICON.play;
    const mainLabel = !active ? 'Écouter la démo' : paused ? 'Reprendre la démo' : 'Mettre la démo en pause';
    main.setAttribute('aria-label', mainLabel);
    main.title = mainLabel;
    for (const button of root.querySelectorAll('[data-back], [data-forward], [data-stop]')) button.disabled = !active;
    range.disabled = !active;
    range.max = String(duration || 1);
    if (!holding) {
      range.value = String(active ? at : 0);
      setFill(active ? at : 0, duration || 1);
    }
    root.querySelector('[data-elapsed]').textContent = clockText(beatsToSeconds(active ? at : 0, tempo, rate));
    root.querySelector('[data-total]').textContent = active && duration ? clockText(beatsToSeconds(duration, tempo, rate)) : '–:––';
    const bar = Math.floor((active ? at : 0) / 4) + 1;
    const bars = Math.max(1, Math.ceil(duration / 4));
    range.setAttribute('aria-valuetext', active ? `Mesure ${Math.min(bar, bars)} sur ${bars}` : 'Démo à l’arrêt');
    root.querySelector('[data-section]').textContent = active ? (section || `Mesure ${Math.min(bar, bars)} / ${bars}`) : '';
    // Une autre démo joue (Bibliothèque) : elle est nommée ; la barre de la carte affichée reste au repos.
    const now = root.querySelector('[data-now]');
    now.hidden = !otherTitle;
    if (otherTitle) {
      root.querySelector('[data-now-title]').textContent = otherTitle;
      const toggle = root.querySelector('[data-now-toggle]');
      toggle.innerHTML = otherPaused ? ICON.play : ICON.pause;
      toggle.setAttribute('aria-label', otherPaused ? `Reprendre : ${otherTitle}` : `Mettre en pause : ${otherTitle}`);
      root.querySelector('[data-now-stop]').setAttribute('aria-label', `Arrêter : ${otherTitle}`);
    }
  } };
}
