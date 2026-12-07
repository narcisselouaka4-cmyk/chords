// [Cowork] — 2026-08-31 — Test de contrat DOM pour les chantiers Entraînement.
// [OpenCode] — 2026-09-01 — Étendu à la refonte Hub → modes : Hub à cartes,
// vues dédiées, IDs des composants conservés (références DOM intactes),
// plus d'IDs orphelins (subnav, toggles de repli supprimés).

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..', '..');

function readText(relPath) {
  return readFileSync(resolve(projectRoot, relPath), 'utf-8');
}

let failures = 0;
function check(cond, label) {
  if (cond) {
    console.log(`✅ ${label}`);
  } else {
    failures++;
    console.error(`❌ ${label}`);
  }
}

// [Claude] — 2026-09-24 — Contrat remis à jour sur l'interface réelle.
// Ce fichier est arrivé dans le dépôt par la sauvegarde 59dcf3e (05/09) avec le
// contrat d'une refonte « Hub → modes » à rail + tiroirs qui n'y a jamais été
// committée : ses ~3 200 lignes (index.html, style.css, main.js…) ont été mises
// de côté le 02/09 comme « direction de navigation explicitement révoquée »
// (JOURNAL-REFONTE.md, 2026-09-02 ; rail aussi écarté dans les deux skins). Les
// assertions de ce rail / de ces tiroirs / des vues Hub sont donc retirées ; celles
// dont la fonction existe ailleurs visent désormais l'élément réel (onglets,
// sous-navigation, vues dédiées Astra). Voir aussi « Fonctionnalités jamais
// branchées » plus bas.

// ── Contrat DOM : IDs présents dans index.html ──
function testDomContract() {
  const html = readText('src/index.html');

  // Fonctionnalités jamais branchées dans cette application : le panneau Suggestions
  // (src/ui/suggestions.js existe mais n'est importé nulle part) et l'affichage
  // de l'historique des accords (chord-history.js est alimenté mais jamais
  // rendu, depuis le premier commit ; VISION.md le prévoit au Module 1).
  // Décision de Narcisse (24/09) : Temps réel n'est pas modifié, et ces
  // vérifications restent VOLONTAIREMENT en échec, en attendant que les deux
  // panneaux trouvent leur place ailleurs. Ne pas les retirer.
  check(html.includes('id="suggestions-panel"'), 'DOM — #suggestions-panel présent');
  check(html.includes('id="suggestions-content"'), 'DOM — #suggestions-content présent');
  check(html.includes('id="suggestions-history-count"'), 'DOM — #suggestions-history-count présent');
  check(html.includes('id="chord-history-panel"'), 'DOM — #chord-history-panel présent');
  check(html.includes('id="chord-history-list"'), 'DOM — #chord-history-list présent');

  // Vues de l'Entraînement : les vues « Hub » (#training-view-*, en-tête de vue et
  // bouton Retour vers un tiroir) sont remplacées par la sous-navigation Astra
  // (#practice-subnav, data-view) et ses vues dédiées (#practice-view-*).
  check(html.includes('id="practice-subnav"'), 'DOM — sous-navigation Entraînement (#practice-subnav) présente');
  // [Claude] — 2026-12-07 — Narcisse : le témoin à GAUCHE du bouton son, juste après la séparation.
  check(/<button[^>]*id="practice-midi-status"[^>]*aria-label="Clavier MIDI absent ou éteint[\s\S]*?<\/button>\s*<label class="vk-switch vk-sound-switch/.test(html)
    && !html.includes('practice-midi-status-text'), 'DOM — témoin MIDI seul, à gauche du son du clavier');
  check(html.split('id="now-playing-float"').length === 2
    && /<section id="now-playing-float" role="region" aria-label="En cours de lecture" hidden>/.test(html)
    && !html.includes('id="now-playing-dock"') && !html.includes('id="global-playback-row"'),
    'DOM — lecteur flottant unique, hors de la sous-navigation');
  check(/<div id="cover-keyboard" class="cover-keyboard" aria-label="Techniques jouées" aria-hidden="true">/.test(html)
    && /\.cover-keyboard\s*\{[^}]*position:\s*absolute/.test(readText('src/ui/components/cover-analysis.css'))
    && !readText('src/ui/components/cover-keyboard.js').includes('row.hidden'),
    'DOM — la rangée des techniques réserve sa hauteur même sans étiquette');
  check(html.includes('data-view="realtime"'), 'DOM — entrée Temps réel (ex-« Jeu libre ») présente');
  check(html.includes('data-view="exercise"'), 'DOM — entrée Exercices présente');
  check(html.includes('data-view="midi-sessions"'), 'DOM — entrée Sessions MIDI (ex-item de tiroir) présente');
  check(html.includes('id="practice-view-exercices"'), 'DOM — vue Exercices dédiée (#practice-view-exercices) présente');
  check(html.includes('id="practice-view-midi-sessions"'), 'DOM — vue Sessions MIDI dédiée (#practice-view-midi-sessions) présente');
  // Les Techniques ne sont pas une vue mais un panneau repliable de Temps réel.
  check(html.includes('id="pedagogy-toggle"') && html.includes('id="pedagogy-panel-tab"'),
    'DOM — panneau Techniques repliable (#pedagogy-toggle, #pedagogy-panel-tab) présent');
  check(html.includes('id="midi-session-list"'), 'DOM — #midi-session-list présent');
  check(html.includes('id="midi-session-new-btn"'), 'DOM — #midi-session-new-btn présent');
  check(html.includes('id="midi-session-start-btn"'), 'DOM — #midi-session-start-btn présent');
  check(html.includes('id="midi-session-stop-btn"'), 'DOM — #midi-session-stop-btn présent');
  check(html.includes('id="midi-session-transport"'), 'DOM — #midi-session-transport présent');

  // Navigation entre domaines : barre d'onglets (le rail et ses boutons
  // data-domain, révoqués, n'ont jamais existé ici).
  check(html.includes('data-tab="practice"'), 'DOM — onglet Entraînement présent');
  check(html.includes('data-tab="analysis"'), 'DOM — onglet Analyse présent');
  check(html.includes('data-tab="studio"'), 'DOM — onglet Studio présent');

  // Composants déplacés, jamais recréés : chaque ID critique existe UNE seule
  // fois (sinon getElementById renvoie le premier = références muettes).
  // #exercise-content est devenu la vue dédiée #practice-view-exercices
  // (refonte Astra étape 4, b689f00).
  for (const id of [
    'chord-display', 'chord-name', 'chord-detail', 'notes-display',
    'pedagogy-panel', 'pedagogy-content', 'practice-exercise-panel',
    'practice-view-exercices', 'exercise-target', 'exercise-feedback',
    'suggestions-panel', 'chord-history-panel', 'practice-empty-hint',
    'midi-diagnostic-panel', 'midi-diagnostic-content',
  ]) {
    const count = html.split(`id="${id}"`).length - 1;
    check(count === 1, `DOM — #${id} unique (${count})`);
  }

  // Les anciens éléments retirés ne doivent plus exister nulle part. Le repli
  // du panneau Techniques (pedagogy-toggle, pedagogy-panel-tab) n'en fait plus
  // partie : sa suppression appartenait à la refonte révoquée, et il est branché
  // dans main.js depuis le premier commit.
  for (const gone of [
    'training-subnav', 'exercise-panel-toggle', 'exercise-panel-tab',
    'history-panel-toggle', 'training-realtime-view', 'training-hub',
  ]) {
    check(!html.includes(gone), `DOM — ${gone} retiré (plus de double navigation/repli/Hub)`);
  }

  // [Claude] — 2026-09-25 — Accord cible : les favoris vivent dans une fenêtre
  // temporaire, ouverte par un bouton placé juste après « Filtres » (Narcisse).
  const block = (id) => {
    const start = html.indexOf(`id="${id}"`);
    const open = html.lastIndexOf('<div', start);
    // Fin du bloc : on compte les <div> ouvrants / fermants depuis l'ouverture.
    let depth = 0;
    const tags = /<div\b|<\/div>/g;
    tags.lastIndex = open;
    for (let m = tags.exec(html); m; m = tags.exec(html)) {
      depth += m[0] === '</div>' ? -1 : 1;
      if (depth === 0) return html.slice(open, m.index);
    }
    return '';
  };
  const targetChoice = block('exercise-target-choice');
  const chordSide = block('exercise-chord-side');
  const favoritesDialog = block('exercise-favorites-dialog');
  check(favoritesDialog.includes('class="tr-overlay"') && favoritesDialog.includes('id="exercise-favorites"')
    && favoritesDialog.includes('id="exercise-favorites-search"') && favoritesDialog.includes('data-astra-close'),
    'DOM — favoris dans leur fenêtre (#exercise-favorites-dialog, avec la recherche et une croix)');
  check(!targetChoice.includes('exercise-favorites') && !chordSide.includes('exercise-favorites'),
    'DOM — plus de favoris dans les colonnes (gauche : top note ; droite : voicings)');
  check(chordSide.includes('id="exercise-voicing-choices"'), 'DOM — colonne de droite (#exercise-chord-side) : voicings');
  // [Claude] — 2026-11-05 — #exercise-chord-head a été remplacé par
  // #chord-explorer-left (panneau de gauche de l'explorateur Accord cible,
  // porté du code du candidat) ; les boutons Filtres/Favoris y vivent
  // désormais dans .chord-explorer-shortcuts, toujours adjacents.
  const filtersAt = html.indexOf('id="exercise-filters-btn"');
  const headControls = html.slice(filtersAt, filtersAt > 0 ? html.indexOf('</div>', filtersAt) : 0);
  check(/id="exercise-filters-btn"[^]*?<\/button>\s*(<!--[^]*?-->\s*)?<button[^>]*id="exercise-favorites-btn"[^>]*data-astra-open="exercise-favorites-dialog"/.test(headControls),
    'DOM — bouton Favoris juste après Filtres, qui ouvre la fenêtre des favoris');

  // [Claude] — 2026-09-25 — « Qu'en penses-tu ? » (barre du clavier) et légende des couleurs.
  // [Claude] — 2026-09-25 — « Demander au Copilote » dans les actions de l'exercice.
  {
    const panel = html.slice(html.indexOf('id="practice-exercise-panel"'), html.indexOf('<section class="tr-exercise-stage">'));
    check(panel.includes('id="exercise-copilot-btn"') && /Demander au Copilote/.test(panel), 'DOM — « Demander au Copilote » dans les actions de l\'exercice');
  }
  // [Claude] — 2026-09-26 — « Qu'en penses-tu ? » dans la case du Copilote, à la place
  // de « IA connectée » (Narcisse) ; plus dans la barre du clavier.
  {
    const composer = html.slice(html.indexOf('<div class="tr-composer-tools">'), html.indexOf('<div class="tr-composer-footnote">')).replace(/<!--[^]*?-->/g, '');
    check(!html.includes('id="keyboard-review-btn"') && composer.includes('id="copilot-review-btn"') && !/IA connectée/.test(composer) && (html.match(/id="copilot-review-btn"/g) || []).length === 1,
      'DOM — un seul « Qu\'en penses-tu ? », dans la case du Copilote, à la place de « IA connectée »');
  }
  check(!/un passage gardé/.test(html), 'DOM — Sessions : plus de « passage gardé »');
  // [Claude] — 2026-09-25 — Plus d'étiquettes sur les touches : la légende dit
  // seulement qui joue (bleu : toi ; jaune : l'app).
  check(!html.includes('keyboard-mark-caption') && /vk-dot-you[^<]*<\/i>Toi/.test(html) && /vk-dot-app[^<]*<\/i>L'app/.test(html),
    'DOM — légende du clavier : « Toi » et « L\'app », plus de légende de marques');

  // [Claude] — 2026-10-16 (soir) — L'atelier au mini-clavier a été retiré (Narcisse : « le
  // mini-keyboard […] est horrible… c'était bien mieux avant ») : retour aux trois menus
  // (fondamentale, qualité, note du dessus) + « Ajouter ». Et « Ma grille » vit dans SA
  // PROPRE fenêtre (#exercise-grid-dialog, bouton « Ma grille » de l'onglet), pas dans
  // la bibliothèque.
  check(['exercise-grid-dialog', 'exercise-grid-btn', 'exercise-grid-root', 'exercise-grid-quality', 'exercise-grid-add', 'exercise-grid-chips', 'exercise-grid-clear', 'exercise-grid-play']
    .every((id) => html.includes(`id="${id}"`))
    && !html.includes('id="exercise-grid-input"') && !html.includes('id="exercise-grid-qualities"')
    && !html.includes('id="exercise-grid-keys"') && !html.includes('id="exercise-grid-hint"'),
    'DOM — Ma grille : sa propre fenêtre, menus fondamentale + qualité + « Ajouter » (retour à l\'avant-atelier)');
  // [Claude] — 2026-09-24 — Note du dessus par accord, accord modifiable, grille
  // enregistrée sous un nom (catégorie Perso de la bibliothèque).
  check(['exercise-grid-top', 'exercise-grid-cancel', 'exercise-grid-name', 'exercise-grid-save', 'exercise-grid-status']
    .every((id) => html.includes(`id="${id}"`)),
    'DOM — Ma grille : note du dessus, modification d\'un accord, enregistrement nommé');
  // [Claude] — 2026-11-06 — Le sélecteur de Couleurs vivait dans « Options du
  // tour », retiré (Narcisse : jamais utilisé) avec le reste de ce réglage.
  // Le test qui vérifiait ses libellés sans étiquette de niveau part avec.

  // CSS : panneaux jamais branchés (voir plus haut) + navigation réelle. Les
  // styles du rail et des tiroirs (.app-rail, .rail-btn, .domain-drawer,
  // .drawer-*, .practice-toolbar, .training-back-btn) appartenaient à la refonte
  // révoquée ; la sous-navigation Astra est stylée dans src/ui/refonte/.
  const css = readText('src/style.css');
  check(css.includes('.suggestions-panel'), 'CSS — .suggestions-panel stylé');
  check(css.includes('.history-panel'), 'CSS — .history-panel stylé');
  check(css.includes('.tab-btn'), 'CSS — onglets stylés');
  const refonteCss = ['astra-bridge.css', 'astra-training.css', 'practice.css']
    .map((f) => readText(`src/ui/refonte/${f}`)).join('\n');
  check(refonteCss.includes('.practice-subnav'), 'CSS — sous-navigation Entraînement stylée');
}

// ── Contrat de branchement dans main.js ──
function testMainWiring() {
  const main = readText('src/main.js');

  // Fonctionnalités jamais branchées (voir testDomContract) : échec voulu.
  check(main.includes('createSuggestionsPanel'), 'main.js — createSuggestionsPanel importé/utilisé');
  check(main.includes('setRenderContainer'), 'main.js — historique rendu dans son container');
  check(main.includes('initRecordingTab'), 'main.js — initRecordingTab appelé');
  check(main.includes('initTabNavigation'), 'main.js — navigation par onglets appelée');
  // Ex-« machine d'états modes » (initTrainingModes, refonte révoquée) : la
  // sous-navigation Astra ouvre les vues via initPracticeSubnavViews et
  // l'évènement app-switch-training-view. Le branchement du rail et des tiroirs
  // (app-rail, drawer-*, data-drawer-close, training-back-btn,
  // practice-drawer-trigger) n'a plus d'objet.
  check(main.includes('initPracticeSubnavViews'), 'main.js — sous-navigation Entraînement branchée');
  check(main.includes('app-switch-training-view'), 'main.js — changement de vue Entraînement branché');
  check(main.includes('feedRecorderNoteOn'), 'main.js — notes MIDI alimentent le recorder');
  // La pédale n'est pas transmise au grouper par un horodatage « sustainUp »
  // (version révoquée) : une note relâchée pédale enfoncée reste ouverte
  // (noteOff « sustained », depuis fa24776) et le grouper écarte les gammes
  // jouées sous pédale (40aebce). Comportement vérifié dans testNoteGrouper.
  check(main.includes('sustained: true'), 'main.js — note relâchée pédale enfoncée transmise au grouper');
}

// ── Comportement du note-grouper (bug glissando) ──
async function testNoteGrouper() {
  const { createNoteGrouper } = await import('../note-grouper.js');

  let virtualNow = 0;
  const originalNow = globalThis.performance?.now?.bind(globalThis.performance);
  globalThis.performance = { now: () => virtualNow };

  // Glissando complet C1→C7, notes de 60 ms d'intervalle, 80 ms tenues.
  const glissandoGroups = [];
  const glissando = createNoteGrouper({
    toleranceMs: 200,
    maxWindowMs: 500,
    onGroupReady: (g) => glissandoGroups.push(g.map((n) => n.note)),
  });
  for (let n = 24; n <= 96; n++) {
    glissando.noteOn(n, 0.8);
    virtualNow += 60;
    glissando.noteOff(n);
  }
  virtualNow += 300;
  glissando.flush();
  const glissandoBig = glissandoGroups.find((g) => new Set(g).size >= 5);
  check(!glissandoBig, 'Grouper — glissando : aucun groupe ≥ 5 notes distinctes (plus de C13 possible)');

  // Accord tenu simultané : toujours détecté comme groupe.
  const chordGroups = [];
  const chord = createNoteGrouper({
    toleranceMs: 200,
    maxWindowMs: 500,
    onGroupReady: (g) => chordGroups.push(g.map((n) => n.note)),
  });
  virtualNow = 1000;
  [60, 64, 67].forEach((n) => chord.noteOn(n, 0.8));
  virtualNow += 600;
  [60, 64, 67].forEach((n) => chord.noteOff(n));
  virtualNow += 300;
  chord.flush();
  check(
    chordGroups.length === 1 && chordGroups[0].length === 3,
    'Grouper — accord tenu simultané : groupe de 3 notes émis'
  );

  // Cascade tenue (arpège, touches maintenues) : toujours reconstituée.
  const arpGroups = [];
  const arp = createNoteGrouper({
    toleranceMs: 200,
    maxWindowMs: 500,
    onGroupReady: (g) => arpGroups.push(g.map((n) => n.note)),
  });
  virtualNow = 5000;
  [60, 64, 67, 71].forEach((n) => {
    arp.noteOn(n, 0.8);
    virtualNow += 120;
  });
  virtualNow += 300;
  arp.flush();
  check(
    arpGroups.length === 1 && arpGroups[0].length === 4,
    'Grouper — cascade tenue 120 ms : accord de 4 notes reconstitué'
  );

  // Deux notes successives sans chevauchement (mouvement 7-3) : pas de groupe.
  const moveGroups = [];
  const move = createNoteGrouper({
    toleranceMs: 200,
    maxWindowMs: 500,
    onGroupReady: (g) => moveGroups.push(g.map((n) => n.note)),
  });
  virtualNow = 10000;
  move.noteOn(59, 0.8);
  virtualNow += 10;
  move.noteOff(59);
  virtualNow += 30;
  move.noteOn(64, 0.8);
  virtualNow += 300;
  move.flush();
  check(moveGroups.length === 0, 'Grouper — mouvement 7-3 sans chevauchement : pas de faux accord');

  // Pédale tenue : les notes relâchées restent ouvertes (noteOff « sustained »).
  // Une gamme jouée sous pédale ne doit pas devenir un accord ; un accord, si.
  const pedalScaleGroups = [];
  const pedalScale = createNoteGrouper({
    toleranceMs: 200,
    onGroupReady: (g) => pedalScaleGroups.push(g.map((n) => n.note)),
  });
  virtualNow = 20000;
  [60, 62, 64, 65, 67, 69, 71, 72].forEach((n) => {
    pedalScale.noteOn(n, 0.8);
    virtualNow += 60;
    pedalScale.noteOff(n, { sustained: true });
    virtualNow += 60;
  });
  virtualNow += 300;
  pedalScale.flush();
  check(pedalScaleGroups.length === 0, 'Grouper — gamme sous pédale : pas de faux accord');

  const pedalChordGroups = [];
  const pedalChord = createNoteGrouper({
    toleranceMs: 200,
    onGroupReady: (g) => pedalChordGroups.push(g.map((n) => n.note)),
  });
  virtualNow = 30000;
  [60, 64, 67].forEach((n) => pedalChord.noteOn(n, 0.8));
  virtualNow += 80;
  [60, 64, 67].forEach((n) => pedalChord.noteOff(n, { sustained: true }));
  virtualNow += 300;
  pedalChord.flush();
  check(pedalChordGroups.length === 1 && pedalChordGroups[0].length === 3, 'Grouper — accord relâché sous pédale : groupe de 3 notes émis');

  if (originalNow) {
    globalThis.performance.now = originalNow;
  }
}

// ── Contrat suggestions : 4 catégories présentes ──
async function testSuggestionsContract() {
  const src = readText('src/ui/suggestions.js');
  check(src.includes('approach-sixth'), 'Suggestions — catégorie « avant le 6e degré » présente');
  check(src.includes('top-notes-voicing'), 'Suggestions — catégorie « voicing top notes » présente');
  check(src.includes('inner-movements'), 'Suggestions — catégorie « mouvements internes » présente');
  check(src.includes('bass-role'), 'Suggestions — catégorie « rôle de la basse » présente');

  // Le module ne couple pas l'historique à un seul consommateur : il accepte
  // n'importe quel objet avec getAll().
  const { createSuggestionsPanel } = await import('../ui/suggestions.js');
  const panel = createSuggestionsPanel({ getAll: () => [{ name: 'Cmaj7', notes: [60, 64, 67, 71], result: { bassPc: 0 }, timestamp: 0 }] });
  const html = panel.build();
  check(html.includes('Avant le 6e degré'), 'Suggestions — rendu contient la catégorie 6e degré');
  check(html.includes('Cmaj7'), 'Suggestions — rendu alimenté par l\'historique');
}

// [Claude] — 2026-10-02 — Navigation d'Entraînement (demande de Narcisse) :
// « Enregistrer » vit dans Sessions MIDI et nulle part ailleurs ; « Coach
// d'accompagnement » est masqué ; restent Temps réel, Sessions MIDI, Pédagogie IA,
// Copilote IA et Exercices.
function testNavigationEntrainement() {
  const html = readText('src/index.html');
  const main = readText('src/main.js');
  check(!html.includes('id="practice-record-btn"') && !main.includes('practice-record-btn'),
    'Navigation — plus de bouton « Enregistrer » dans la sous-navigation');
  const sessions = html.slice(html.indexOf('id="practice-view-midi-sessions"'));
  const newBtn = sessions.match(/<button[^>]*id="midi-session-new-btn"[^>]*>([\s\S]*?)<\/button>/);
  check(Boolean(newBtn) && /Enregistrer/.test(newBtn[1]) && !/Nouvelle session/.test(newBtn[1]),
    'Navigation — Sessions MIDI : « Enregistrer » remplace « Nouvelle session »');
  const pills = [...html.matchAll(/<button[^>]*class="practice-mode-btn[^"]*"[^>]*>/g)].map((m) => m[0]);
  const visible = pills.filter((tag) => !/\shidden[\s>]/.test(tag)).map((tag) => tag.match(/data-view="([^"]+)"/)?.[1]);
  check(JSON.stringify(visible) === JSON.stringify(['realtime', 'midi-sessions', 'pedagogie', 'copilot', 'exercise']),
    `Navigation — 5 sous-onglets visibles (${visible.join(', ')})`);
  check(pills.some((tag) => tag.includes('data-view="coach"') && /\shidden[\s>]/.test(tag)),
    'Navigation — « Coach d\'accompagnement » présent mais masqué (hidden)');
  check(readText('src/ui/refonte/astra-bridge.css').includes('.tr-subnav-tabs > button[hidden]'),
    'Navigation — une pilule hidden reste cachée malgré le display d\'Astra');
}

// [Claude] — 2026-10-02 — Temps réel : « Lecture en direct » (maquette de Narcisse)
// intégrée à la scène, sans carte ; les identifiants d'avant restent.
function testLectureEnDirect() {
  const html = readText('src/index.html');
  const stage = html.slice(html.indexOf('id="practice-center"'), html.indexOf('id="pedagogy-panel"'));
  check(/class="main-training-stage live-stage" id="practice-center"/.test(html), 'Temps réel — la scène porte la Lecture en direct');
  check(['live-wheel', 'live-readouts', 'live-also', 'live-root', 'live-bass', 'live-quality', 'live-position', 'live-intervals', 'live-voicing']
    .every((id) => stage.includes(`id="${id}"`)), 'Temps réel — roue, « Aussi » et les six lectures');
  // 02/10 (Narcisse) : plus de bandeau ni de compteur, de « Réécouter », de MIDI /
  // Fréquence, ni de « MIDI connecté » et d'explication sous l'invitation.
  check(['live-replay', 'live-count', 'live-midi', 'live-frequency', 'practice-midi-hint'].every((id) => !stage.includes(`id="${id}"`))
    && !stage.includes('reconnues automatiquement') && !stage.includes('live-head'), 'Temps réel — éléments retirés le 02/10 absents');
  check(['chord-display', 'chord-name', 'chord-detail', 'notes-display', 'voicing-label', 'alias-label', 'practice-empty-hint']
    .every((id) => stage.includes(`id="${id}"`)), 'Temps réel — identifiants d\'avant gardés (main.js, miroir du clavier)');
  check(html.includes('href="./ui/refonte/astra-realtime.css"'), 'Temps réel — feuille astra-realtime.css chargée');
  const main = readText('src/main.js');
  check(main.includes("safeInit('initLiveReading'") && !main.includes('replayLiveChord'), 'Temps réel — Lecture en direct initialisée, sans « Réécouter »');
  // La portée (3e notation) : en bas à gauche, clé au choix, jamais mémorisée.
  check(['live-staff', 'live-staff-clefs', 'live-staff-svg'].every((id) => stage.includes(`id="${id}"`)),
    'Temps réel — portée et sélecteur de clé dans la scène');
  const staffJs = readText('src/ui/live-staff.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  check(!/localStorage|sessionStorage/.test(staffJs), 'Temps réel — le choix de clé n\'est pas mémorisé (demande de Narcisse)');
  check(main.includes("safeInit('initLiveStaff'"), 'Temps réel — portée initialisée');
  check(readText('src/ui/staff/BRAVURA-OFL.txt').includes('SIL OPEN FONT LICENSE'), 'Temps réel — licence OFL de Bravura jointe aux glyphes');
  // [Claude] — 2026-10-02 — Mode clair (Narcisse : en sombre « que rien ne bouge ») :
  // le sombre garde ses halos ; le clair a ses propres règles, sans halo. (13/10 : le
  // fond gris lavande propre à Entraînement a été retiré — un seul fond pour les trois
  // onglets principaux.)
  const realtimeCss = readText('src/ui/refonte/astra-realtime.css');
  check(/\.live-wheel-shape \{[^}]*drop-shadow\(0 0 4px/.test(realtimeCss), 'Temps réel — en sombre, la roue garde ses halos');
  check(/:root\[data-theme='light'\] \.live-wheel-shape \{[^}]*filter: none/.test(realtimeCss), 'Temps réel — en clair, la roue est dessinée sans halo');
  check(!/#practice-tab \{[^}]*--tr-bg:/.test(readText('src/ui/refonte/astra-bridge.css')), 'Entraînement — pas de fond propre : le même que Analyse et Studio');
  const analysisCss = readText('src/ui/refonte/astra-analysis.css');
  check(/--an-bg: var\(--tr-bg\)/.test(analysisCss) && /--an-surface: var\(--tr-surface\)/.test(analysisCss), 'Analyse — mêmes fond et cartes qu\'Entraînement');
  const navCss = readText('src/ui/refonte/astra-nav.css');
  check(/grid-auto-columns: 1fr/.test(navCss), 'Navigation — trois onglets principaux de même largeur');
  const indexHtml = readText('src/index.html');
  const navHtml = indexHtml.slice(indexHtml.indexOf('id="tab-nav"'), indexHtml.indexOf('</nav>', indexHtml.indexOf('id="tab-nav"')));
  // [OpenCode] — 2026-12-05 — 2b8931f : le Copilote IA devient un onglet
  // principal (quatre onglets). On vérifie un <svg> par .tab-btn plutôt qu'un
  // nombre fixe de trois.
  const tabCount = (navHtml.match(/class="tab-btn/g) || []).length;
  check(tabCount >= 4 && (navHtml.match(/<svg/g) || []).length === tabCount,
    'Navigation — un logo sur chacun des onglets principaux');
}

testDomContract();
testMainWiring();
testNavigationEntrainement();
testLectureEnDirect();
await testNoteGrouper();
await testSuggestionsContract();

console.log(failures === 0 ? '\n=== Tous les tests Entraînement passent ===' : `\n=== ${failures} échec(s) ===`);
process.exit(failures === 0 ? 0 : 1);
