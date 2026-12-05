// [OpenCode] — 2026-08-08 — Lot D : clarifier et compacter l'interface
// d'analyse. Exécutable avec : node tests/ui/test-analysis-workspace.js
// Node seul, aucun navigateur ni dépendance : les comportements réels sont
// testés via les modules purs (génération du clavier) et les
// structures HTML/CSS finales du workspace d'analyse.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { generateKeyboard } from '../../src/ui/keyboard-svg.js';
import { noteNameToMidi } from '../../src/chord-engine/intervals.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');

function readSource(relPath) {
  return fs.readFileSync(join(root, relPath), 'utf8');
}

let total = 0;
let passed = 0;

function runTest(name, fn) {
  total++;
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.log(`  ✗ ${name} : ${err.message}`);
    process.exitCode = 1;
  }
}

function assertTrue(value, msg) {
  if (!value) throw new Error(msg || 'expected true');
}

function assertEqual(actual, expected, msg = '') {
  if (actual !== expected) throw new Error(`${msg} expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const indexHtml = readSource('src/index.html');
const styleCss = readSource('src/style.css');
const mainJs = readSource('src/main.js');

// 1. Le clavier reste toujours développé : aucun état compact n'existe.
runTest('Clavier toujours développé sans état compact', () => {
  assertTrue(indexHtml.includes('id="keyboard-panel"'), 'le panneau clavier doit rester présent');
  assertTrue(!indexHtml.includes('keyboard-compact'), 'aucune classe compacte ne doit être rendue');
  assertTrue(!mainJs.includes('keyboardCompact'), 'aucun état compact ne doit rester dans main.js');
  assertTrue(!styleCss.includes('.keyboard-compact'), 'aucune règle compacte ne doit rester active');
});

// 2. La décision D2 retire le contrôle de repliement devenu obsolète.
runTest('Aucun contrôle de repliement du clavier ne reste actif', () => {
  assertTrue(!indexHtml.includes('id="keyboard-toggle"'), 'le bouton de repli doit être supprimé');
  assertTrue(!mainJs.includes('initKeyboardToggle'), 'le gestionnaire de repli doit être supprimé');
  assertTrue(!mainJs.includes('applyKeyboardCompact'), 'l’application de l’état compact doit être supprimée');
});

// 3. Conservation de C0 à C9 dans le clavier généré.
runTest('Clavier ne perd aucune touche de C0 à C9', () => {
  const startMidi = noteNameToMidi('C0', 4);
  const endMidi = noteNameToMidi('C9', 4);
  assertTrue(Number.isInteger(startMidi) && startMidi > 0, 'C0 doit produire un midi valide');
  assertTrue(Number.isInteger(endMidi) && endMidi > startMidi, 'C9 doit produire un midi supérieur à C0');
  const svg = generateKeyboard('C0', 'C9', 1600, 120);
  const white = (svg.match(/class="note white"/g) || []).length;
  const black = (svg.match(/class="note black"/g) || []).length;
  const totalKeys = white + black;
  const expected = endMidi - startMidi + 1;
  assertEqual(totalKeys, expected, `le clavier doit contenir ${expected} touches C0→C9`);
  assertTrue(white > 0 && black > 0, 'le clavier doit contenir des touches blanches et noires');
});

// 4. Défilement horizontal propre : le conteneur du clavier scrolle en x,
// jamais en y, et le SVG ne se rétrécit pas (flex-shrink bloqué).
runTest('Défilement horizontal propre réservé au clavier', () => {
  const block = styleCss.split('.keyboard-container {')[1].split('}')[0];
  assertTrue(block.includes('overflow-x: auto'), 'le clavier doit scroller horizontalement');
  assertTrue(block.includes('overflow-y: hidden'), 'le clavier ne doit pas scroller verticalement');
  const svgRule = styleCss.split('.keyboard-container svg {')[1].split('}')[0];
  assertTrue(svgRule.includes('flex-shrink: 0'), 'le SVG du clavier doit garder sa largeur');
  // Seul le clavier possède ce défilement : on vérifie qu'aucun composant
  // d'analyse n'utilise overflow-x global (la timeline a son propre scroll).
  assertTrue(block.includes('justify-content: flex-start'), 'C0 doit rester accessible au début du scroll');
  const pageRule = styleCss.match(/html,\s*\nbody\s*\{([\s\S]*?)\}/)?.[1] || '';
  assertTrue(pageRule.includes('overflow: hidden'), 'la page ne doit pas créer de scroll horizontal global');
});

// 5. Sous-onglets de l'Analyse : seuls « Grille d’accords » et « Corriger » restent.
runTest('Les sous-onglets sont Grille d’accords et Corriger', () => {
  const tabsBlock = indexHtml.split('id="analyzer-section-tabs"')[1].split('</nav>')[0];
  const sections = [...tabsBlock.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
  assertEqual(sections.join(','), 'grid,corriger', 'sous-onglets attendus :');
  assertTrue(tabsBlock.includes('Grille d’accords'), 'l’intitulé « Grille d’accords » doit être affiché');
  assertTrue(!tabsBlock.includes('Vue d\'ensemble') && !tabsBlock.includes('Vue d’ensemble'), 'Vue d’ensemble est retiré');
});

// 6. Réharmonisation et Masterclass ont quitté l'Analyse.
runTest('Réharmonisation et Masterclass sont retirées', () => {
  assertTrue(!indexHtml.includes('analyzer-reharm-run'), 'le bouton de réharmonisation doit être retiré');
  assertTrue(!indexHtml.includes('analyzer-masterclass-run'), 'le bouton Masterclass doit être retiré');
  assertTrue(!indexHtml.includes('data-section="masterclass"'), 'le panneau Masterclass doit être retiré');
  assertTrue(!indexHtml.includes('data-section="reharm"'), 'le panneau Réharmonisation doit être retiré');
});

// 7. La zone « Outils » a disparu : la grille d'outils puis son message compact
// ont été retirés quand le panneau est devenu « Corriger ».
// [OpenCode] — 2026-12-05 — f49c404 : le message compact « D'autres outils
// d'analyse… » a été retiré avec la réécriture du panneau Corriger ; il n'a
// plus d'objet. On garde la vérification que l'ancienne grille ne revient pas.
runTest('Zone « Outils » : ancienne grille d’outils absente', () => {
  assertTrue(!indexHtml.includes('Aperçu audio'), 'l’ancienne grille d’outils doit avoir disparu');
  assertTrue(!indexHtml.includes('Écoute isolée des accords détectés'), 'les cartes « à venir » détaillées doivent avoir disparu');
});

// 8. L'aperçu de voicing (Fermer / MG / MD) a été retiré avec la Vue d'ensemble.
runTest('Aperçu de voicing retiré', () => {
  assertTrue(!indexHtml.includes('analyzer-voicing-style-selector'), 'le sélecteur de voicing doit être retiré');
  assertTrue(!fs.existsSync(join(root, 'src/ui/voicing-preview.js')), 'voicing-preview.js doit être supprimé');
});

// 9. Aucun contrôle fonctionnel existant supprimé.
runTest('Les contrôles fonctionnels existants restent présents', () => {
  const required = [
    'id="analyzer-import-btn"',
    'id="analyzer-play-btn"',
    'id="analyzer-prev-btn"',
    // [OpenCode] — 2026-12-05 — 4787af7 : l'ancien bouton « Importer »
    // (#analyzer-back-btn) est remplacé par « Nouvelle analyse »
    // (#analyzer-back-to-import-btn) lors de la fusion de la vue d'analyse.
    'id="analyzer-back-to-import-btn"',
    'id="analyzer-progress-track"',
    'id="analyzer-chord-timeline"',
    'id="analyzer-zoom"',
    'id="analyzer-section-tabs"',
    'data-section="grid"',
    'data-section="corriger"',
    'id="chord-display"',
    'id="keyboard-panel"',
    'id="note-start" value="C0"',
    'id="note-end" value="C9"',
  ];
  for (const token of required) {
    assertTrue(indexHtml.includes(token), `contrôle manquant dans index.html : ${token}`);
  }
  // [OpenCode] — 2026-12-05 — f49c404 : les exports MIDI/JSON et « Copier le
  // texte » ont quitté index.html pour le rendu de src/ui/corriger-panel.js.
  const corrigerSource = readSource('src/ui/corriger-panel.js');
  for (const token of [
    'id="analyzer-export-midi-btn"',
    'id="analyzer-export-json-btn"',
    'id="analyzer-copy-text-btn"',
  ]) {
    assertTrue(corrigerSource.includes(token), `contrôle manquant dans corriger-panel.js : ${token}`);
  }
});

// 10. Le clavier global est partagé sans être muté selon l'onglet.
runTest('Analyse et Studio utilisent le même clavier toujours développé', () => {
  assertEqual((indexHtml.match(/id="keyboard-panel"/g) || []).length, 1, 'un seul clavier global attendu');
  assertTrue(!mainJs.includes("keyboardPanel.style.display"), 'la navigation ne doit plus muter le clavier');
  assertTrue(!mainJs.includes("classList.add('keyboard-compact')"), 'aucun compactage contextuel ne doit rester');
});

console.log(`\n=== Résultat : ${passed}/${total} tests passés ===`);
if (passed === total) {
  console.log('LOT D : tests interface d’analyse OK');
} else {
  console.log('LOT D : ÉCHEC');
}
