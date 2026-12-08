// Tests — Réglages (13/10/2026) : ce qui a quitté le pied de page, l'en-tête, le clavier et le Studio.
//
// Usage : node src/ui/test-settings-layout.js

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(resolve(root, p), 'utf-8');
const html = read('src/index.html');
const main = read('src/main.js');
const live = read('src/ui/live-reading.js');
const velours = read('src/ui/refonte/velours.css');
const realtimeCss = read('src/ui/refonte/astra-realtime.css');
const coverKeyboard = read('src/ui/components/cover-keyboard.js');
const astraShell = read('src/ui/refonte/astra-shell.js');
const electronMain = read('electron/main.js');
let failed = 0;
let passed = 0;
function check(label, ok) {
  if (ok) { passed += 1; console.log(`✅ ${label}`); } else { failed += 1; console.error(`❌ ${label}`); }
}
// [Claude] — 2026-10-19 — Réglages est devenue une page pleine (plus une fenêtre flottante +
// une fenêtre à part #ai-settings-modal, retirée) : la borne de fin se trouve maintenant par
// équilibrage de balises <div> depuis #app-settings-modal, plutôt que par un second id marqueur
// qui n'existe plus.
const settingsStart = html.indexOf('id="app-settings-modal"');
const settingsOpenTag = html.lastIndexOf('<div', settingsStart);
const settingsEnd = (() => {
  const tagRegex = /<\/?div\b[^>]*>/g;
  tagRegex.lastIndex = settingsOpenTag;
  let depth = 0;
  let m;
  while ((m = tagRegex.exec(html)) !== null) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return m.index;
  }
  throw new Error('Fermeture de #app-settings-modal introuvable');
})();
const inSettings = (id) => {
  const at = html.indexOf(`id="${id}"`);
  return at > settingsStart && at < settingsEnd;
};

check('Plus de pied de page', !html.includes('<footer class="app-footer">'));
check('Ports MIDI d\'entrée et de sortie et état : dans Réglages, sans tolérance ni retard du son',
  ['midi-select', 'midi-output-select', 'status-bar', 'midi-refresh'].every(inSettings)
  && !html.includes('id="tolerance"')
  && !html.includes('id="audio-latency-value"')
  && !html.includes('id="audio-latency-refresh"')
  && !html.includes('id="audio-latency-note"')
  && !html.includes('tolérance de jeu'));
check('« Couleur fondamentale » supprimée (champ et code)', !html.includes('color-tonic') && !main.includes("getElementById('color-tonic')") && !main.includes('els.colorTonic'));
check('La tolérance a quitté la barre du clavier', !/vk-toolbar[\s\S]*?id="tolerance"[\s\S]*?vk-status/.test(html));
// [Claude] — 2026-11-13 — Notation, Début et Fin ont quitté la barre du clavier pour Réglages →
// Clavier MIDI virtuel (91b79cd ; coffre : features/clavier-reglages-et-barre) ; la transposition,
// elle, reste sur la barre. L'ancien contrôle exigeait encore les quatre sur la barre.
{
  const section = html.slice(html.indexOf('id="settings-virtual-keyboard"'), html.indexOf('id="status-bar"'));
  const bar = html.slice(html.indexOf('class="vk-toolbar"'), html.indexOf('id="keyboard-container-wrap"'))
    + html.slice(html.indexOf('class="vk-status"'), html.indexOf('class="vk-status"') + 6000);
  check('Notation, Début et Fin sont dans Réglages → Clavier MIDI virtuel ; la transposition reste sur la barre du clavier',
    html.includes('id="settings-virtual-keyboard"') && section.length > 0
    && ['notation-select', 'note-start', 'note-end'].every((id) => section.includes(`id="${id}"`) && !bar.includes(`id="${id}"`))
    && bar.includes('id="transpose"') && !section.includes('id="transpose"'));
}
check('Sélecteur Étendue retiré, sans référence JS ni styles résiduels',
  !html.includes('id="keyboard-size"') && !main.includes('keyboardSize')
  && !main.includes('KEYBOARD_PRESETS') && !main.includes('applyKeyboardPreset')
  && !read('src/ui/refonte/astra-shell.js').includes('keyboard-size')
  && !read('src/ui/refonte/astra-keyboard.css').includes('#keyboard-size'));
check('Début et Fin actualisent toujours le clavier',
  main.includes("els.noteStart.addEventListener('change', update)")
  && main.includes("els.noteEnd.addEventListener('change', update)"));
check('Notation garde une largeur lisible même en fenêtre étroite',
  read('src/ui/refonte/astra-keyboard.css').includes('#notation-select { width: 148px; min-width: 148px; max-width: none; }')
  && !read('src/ui/refonte/astra-keyboard.css').includes('#notation-select { max-width: 128px; }'));
check('Plus de compteur « 1 note, 2 notes »', !html.includes('keyboard-note-count') && !read('src/ui/refonte/astra-shell.js').includes('keyboard-note-count'));
check('Le clavier virtuel sonne par défaut (Silencieux décoché)', /state\.silentMode = false;\s*els\.silentMode\.checked = false;/.test(main));
check('Plus de chiffre au centre de la roue', !/center\.textContent = active\.size/.test(live));
check('Bouton icône ouvrir/masquer ; caractéristiques VISIBLES par défaut', live.includes("list.classList.toggle('is-collapsed', hidden)") && live.includes('list.inert = hidden') && /id="live-readouts-toggle"[^>]*aria-label="Masquer les caractéristiques/.test(html) && !/id="live-readouts" hidden/.test(html) && live.includes('let hidden = false;'));
check('Plus de lecture d\'accord sur la barre du clavier dans le Temps réel', read('src/ui/refonte/astra-keyboard.css').includes("[data-training-view='realtime']") && read('src/ui/refonte/astra-keyboard.css').includes('.vk-readout { display: none; }'));
check('PC → MIDI et Silencieux sont à droite de la barre du clavier (avec le bouton de repli)', /class="vk-group vk-right">\s*<!--[\s\S]*?class="vk-switches"/.test(html));
check('La progression est avant les interrupteurs, à droite, et absente au repos',
  /class="vk-group vk-right"[\s\S]*?id="keyboard-readout-progression"[^>]*hidden[\s\S]*?class="vk-switches"/.test(html)
  && !/class="vk-switches"[\s\S]*?id="keyboard-readout-progression"/.test(html)
  && /keyboard-readout-progression/.test(coverKeyboard)
  && /progression\.hidden = !span/.test(coverKeyboard)
  && !coverKeyboard.includes("getElementById('keyboard-readout-chord')"));
check('La case Accord reste le miroir du temps réel pendant un rejeu',
  /if \(chordOut\) chordOut\.textContent = chord \|\| '—';/.test(astraShell)
  && !astraShell.includes('dataset.cover'));
check('La clé API a quitté l\'en-tête ; elle s\'ouvre depuis Réglages',
  !html.includes('id="ai-settings-toggle"') && html.includes('id="app-settings-ai-btn"') && main.includes("getElementById('app-settings-ai-btn')"));
check('Le badge « Tutoriel » s\'appelle « Didacticiel »', html.includes('aria-label="Ouvrir le didacticiel"') && read('src/ui/onboarding.js').includes('>Didacticiel<'));
check('Studio : « Tout le traitement se fait sur votre ordinateur » retiré', !html.includes('Tout le traitement se fait sur votre ordinateur'));
check('Sessions MIDI : titre et sous-titre retirés', !html.includes('<h1>Sessions MIDI</h1>') && !html.includes('Le journal de votre jeu'));
check('Une barre de recherche dans chaque bibliothèque (Studio, Analyse, Coach, Copilote, Sessions MIDI, Pédagogie IA, Exercices)',
  ['studio-library-search', 'analyzer-library-search', 'coach-library-search', 'copilot-history-search', 'midi-session-search', 'pedagogie-library-search'].every((id) => html.includes(`id="${id}"`))
  && html.includes('exercise-library-search') && main.includes("attachListSearch({ input: document.getElementById(input)"));
check('« Couleur des notes » supprimée de Réglages et de partout ; la légende Toi / L\'app règle les couleurs d\'un clic',
  !html.includes('id="color-note"') && html.includes('id="color-you"') && html.includes('id="color-app"') && /vk-legend-pick[^>]*>[^<]*<i class="vk-dot vk-dot-you"/.test(html));
check('Couleur générale de l\'application : pastilles dans Réglages › Apparence, branchée au démarrage',
  html.includes('id="accent-presets"') && html.includes('id="accent-custom"') && main.includes('initAccentTheme'));
check('Velours laisse les fenêtres modales hors du flux de #app',
  /#app\s*>\s*:not\(\.velours-ambient\):not\(\.modal-overlay\)\s*\{[^}]*position:\s*relative/s.test(velours)
  && /\.modal-overlay\s*\{[^}]*position:\s*fixed/s.test(read('src/style.css')));
check('Temps réel : titre et invitation sont ancrés au-dessus du rayon de la roue',
  realtimeCss.includes('--live-wheel-radius:')
  && /\.live-center\s*>\s*\.chord-display,[\s\S]*?\.live-center\s*>\s*\.practice-empty-hint\s*\{[^}]*calc\(50% \+ var\(--live-wheel-radius\) \+ var\(--live-title-gap\)\)/.test(realtimeCss));
check('Temps réel : portée et fiche sont centrées dans tous les thèmes',
  /\.live-stage \.live-side\s*\{[^}]*align-self:\s*center/s.test(realtimeCss)
  && /\.live-stage \.live-staff\s*\{[^}]*align-self:\s*center/s.test(realtimeCss));
check('launch.sh : Electron remet chaque origine à un zoom réel de 100 %',
  /webContents\.on\('did-finish-load'[\s\S]*?webContents\.setZoomFactor\(1\)/.test(electronMain));

console.log(`\n=== Résultat : ${passed}/${passed + failed} contrôles passés ===`);
if (failed) process.exit(1);
