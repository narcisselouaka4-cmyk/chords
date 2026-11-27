// [Claude] — 2026-07-07 — Exercices rapides pour l'onglet Entraînement.
// Modes : accord cible, progression, mouvement dans les 12 tons.
// [Claude] — 2026-09-21 — Les voicings affichés/joués sont désormais produits
// par le moteur Copilot IA (copilot-voicing.js) : vrai split main gauche /
// main droite, validation de tessiture, fallback guide tones. La détection
// côté élève (check()) reste inchangée : elle compare les notes jouées au
// rootPc/symbol cible, indépendamment de l'octave et de la répartition.
// [Claude] — 2026-09-23 — Les voicings viennent désormais exclusivement du
// référentiel VoicingLab extrait ton par ton (voicinglab-availability.js) :
// notes réelles, variantes réelles (flèches), aucune génération mécanique.
// [Claude] — 2026-09-24 — check() juge la réponse sur l'accord ANNONCÉ
// (judgeAnswer), plus sur la lecture du voicing affiché par detectChord ; les
// voicings trop aigus, toutes familles, descendent d'octave (withPlayableRegister).
// [Claude] — 2026-09-24 — Accords de 11e, de 13e et altérés : les voicings
// VoicingLab qui ne respectent pas la définition de leur famille ou une règle
// de voicing des manuels sont reconstruits (textbook-voicings.js) ; aucun
// voicing ne descend sous les limites d'intervalle grave de Levine.

import { detectChord } from './chord-engine/index.js';
import { formatPc, noteName } from './chord-engine/naming.js';
import { writtenGestureLabel } from './written-gesture-label.js';
import { keybedMarkup } from './ui/mini-keyboard.js';
import movementsLibrary, { findCatalogueEntry } from './exercise-catalogue.js';
import { getVoicingLabVoicings, isQualityOnVoicingLab, isDerivedQuality } from './voicing-engine/voicinglab-availability.js';
import {
  respectsLowIntervalLimits, minorNinthClashes, hasEleventhAgainstMajorThird, respectsFamilyDefinition,
  rebuildFromNotes, upperStructureCandidates, dominantScalesFor, fitsChordScale,
} from './voicing-engine/textbook-voicings.js';
import { parseChordSymbol, chordSymbolToPitchClasses } from './pedagogie/chord-parser-v2.js';
import { applyDoublings, DOUBLING_MODES, DOUBLING_LABELS } from './voicing-engine/doublings.js';
// Main gauche d'un style (option de la carte) : mêmes mains que la démo. Import
// circulaire sans risque : practice-demo.js n'appelle ce module qu'à l'usage.
import { styleLeftHand, LEFT_HAND_STYLES } from './practice-demo.js';
import { spellDegreeInKey, spellPcInKey, keyLabel, isMinorProgression } from './practice-key-spelling.js';
import { playingDifficulty } from './voicing-engine/playing-difficulty.js';
import { studyForPlayback, harmonyTokenAt } from './exercise-study-view.js';

// Identifiants historiques des recettes harmoniques (qualités et passages).
// Ils ne représentent pas un niveau du pianiste ; conservés pour les données existantes.
export const HARMONIC_COLOR_LABELS = {
  1: '7e / 6e · sans passage',
  2: '9e · sans passage',
  3: 'Couleurs étendues · passages diminués',
  4: 'Couleurs étendues · passages 7b9, 7#5, 7b5',
  5: 'Couleurs étendues · passages alt, #9',
};
export const DIFFICULTY_LEVELS = Object.keys(HARMONIC_COLOR_LABELS).map(Number);

const SYMBOL_DIFFICULTY = {
  // Triades / bases (1★)
  '': 1,      // majeur triade
  'm': 1,     // mineur triade
  'sus2': 1,
  'sus4': 1,
  '5': 1,
  // 6e / add (2★)
  '6': 2,
  'm6': 2,
  '6/9': 2,
  'add9': 2,
  'madd9': 2,
  'add11': 2,
  '6add11': 2,
  'dim': 2,
  // 7e de base (2★)
  'm7': 2,
  '7': 2,
  'maj7': 2,
  // 9e / sus riches / demi-dim (3★)
  'm7b5': 3,
  'dim7': 3,
  'aug': 3,
  '7sus4': 3,
  '9sus4': 3,
  '7sus2': 3,
  'm9': 3,
  '9': 3,
  'maj9': 3,
  // 11e / 13e / tensions (4★)
  '11': 4,
  'm11': 4,
  '13': 4,
  'm13': 4,
  'maj13': 4,
  'maj11': 4,
  '13sus4': 4,
  'maj7#11': 4,
  '7b5': 4,
  '7b9': 4,
  '7#9': 4,
  // Altérations / mineur-majeur (5★)
  '7#5': 5,
  '7alt': 5,
  '7#9b13': 5,
  '7b9b13': 5,
  'mMaj7': 5,
  'mMaj9': 5,
  'm7#11': 5, // normalisé en m7b5 par le parser, mais conservé comme symbole avancé
  '13#11': 5,
  'maj13#11': 5,
};

const PRACTICE_SYMBOLS_BY_DIFFICULTY = {
  1: ['', 'm', 'sus4', 'sus2', '5'],
  2: ['6', 'm6', '6/9', 'add9', 'madd9', 'add11', '6add11', 'dim', 'm7', '7', 'maj7'],
  3: ['m7b5', 'dim7', 'aug', '7sus4', '9sus4', '7sus2', 'm9', '9', 'maj9'],
  4: ['11', 'm11', '13', 'm13', 'maj13', 'maj11', '13sus4', 'maj7#11', '7b5', '7b9', '7#9'],
  5: ['7#5', '7alt', '7#9b13', '7b9b13', 'mMaj7', 'mMaj9', 'm7#11', '13#11', 'maj13#11'],
};

const ALL_PRACTICE_SYMBOLS = Object.values(PRACTICE_SYMBOLS_BY_DIFFICULTY).flat();

// Mapping entre les techniques de l'onglet Exercices et les familyId du
// nouveau moteur de catalogue de voicings.
const TECHNIQUE_TO_FAMILY_ID = {
  close: 'close',
  drop2: 'drop2',
  drop3: 'drop3',
  drop2_4: 'drop2Plus4',
  fourway_close: 'fourWayClose',
  spread: 'spread',
  open: 'open',
  block: 'block',
  quartal: 'quartal',
  so_what: 'soWhat',
  upper_structure: 'upperStructure',
  stride: 'stride',
  // Cluster : style VoicingLab sans famille dans le moteur (servi par le référentiel).
  cluster: 'cluster',
  shell: 'shell',
  two_note_shell: 'twoNoteShell',
  rootless: 'rootlessA',
};

// [Claude] — 2026-09-24 — Mode Progression retiré (décision de Narcisse : il
// choisissait seul extensions et altérations, sans contexte). Les mouvements
// gardent la même syntaxe de jetons (parseProgressionToken) ; une grille tapée
// en symboles se joue désormais comme un mouvement (« Ma grille »).

const DEGREE_SEMITONES = {
  1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11,
};

const DEFAULT_QUALITY_FOR_DEGREE = {
  1: 'maj7', 2: 'm7', 3: 'm7', 4: 'maj7', 5: '7', 6: 'm7', 7: '7',
};

// « alt » seul (jeton « 5alt » de la bibliothèque) = 7#9b13 ; « 7alt » écrit en
// toutes lettres (grille tapée) reste 7alt, publié par VoicingLab.
const MOVEMENT_QUALITY_ALIASES = {
  maj: '',
  alt: '7#9b13',
  m: 'm',
  'm(maj7)': 'mMaj7',
  'maj7#11': 'maj7#11',
};

// Chemins d'enrichissement des qualités selon la difficulté cible.
// Chaque index correspond au niveau 1–5 : on veut une qualité VISIBLEMENT
// différente à chaque palier, sans sauter d'étapes. L'ancien système sautait
// les niveaux 1 et 2 car la qualité de base était déjà au niveau 2.
// Chaque palier aboutit UNIQUEMENT à une qualité présente dans le corpus
// VoicingLab (voicinglab-C-5-familles-2026-09-23.csv). Retirés car absents
// de VoicingLab : maj13#11, m13, 11.
// [Claude] — 2026-09-24 (nuit) — Règle de Narcisse : « dans les accords
// principaux, il n'y aura aucune altération » ; les tensions ne sont jouées
// qu'en passage (voir PASSING_QUALITIES_BY_LEVEL). Les dominantes s'arrêtent
// donc à la 13e ; maj7#11 reste (« ça sonne bien, ça peut être un accord
// structurel »).
const QUALITY_UPGRADE_PATHS = {
  // VoicingLab ne publie aucune triade majeure/mineure (vérifié sur les
  // 12 tons) : le palier 1 part de 6 / m6, sans 7e mais réellement publiés.
  '': ['6', 'maj7', 'maj9', 'maj13', 'maj7#11'],
  '6': ['6', '6/9', 'maj7', 'maj9', 'maj13'],
  'm': ['m6', 'm7', 'm9', 'm11', 'm11'],
  'm6': ['m6', 'm7', 'm9', 'm11', 'm11'],
  '7sus4': ['7sus4', '9sus4', '13sus4', '13sus4', '13sus4'],
  '9sus4': ['9sus4', '13sus4', '13sus4', '13sus4', '13sus4'],
  '7': ['7', '9', '13', '13', '13'],
  '9': ['9', '13', '13', '13', '13'],
  '13': ['13', '13', '13', '13', '13'],
  'maj7': ['maj7', 'maj9', 'maj13', 'maj7#11', 'maj7#11'],
  'maj9': ['maj9', 'maj13', 'maj7#11', 'maj7#11', 'maj7#11'],
  'm7': ['m7', 'm9', 'm11', 'm11', 'm11'],
  'm9': ['m9', 'm11', 'm11', 'm11', 'm11'],
  'm7b5': ['m7b5', 'm7b5', 'm7b5', 'm7b5', 'm7b5'],
};

// Accords de tension (Narcisse : « tous les accords considérés comme des
// accords de tension ne doivent pas figurer dans les accords structurels ») :
// dominantes altérées (b9, #9, b5, #5, b13, #11, alt), diminués, augmentés.
// Ne sont PAS des tensions : maj7#11, m7b5 (II du mineur), m(maj7) (tonique
// mineure), sus, 9, 11, 13.
const TENSION_QUALITIES = new Set(['dim', 'dim7', 'aug', 'augMaj7', 'maj7#5', 'alt']);

/** Vrai pour un accord de tension, réservé aux accords de passage. */
export function isTensionQuality(quality) {
  const q = String(quality ?? '');
  if (TENSION_QUALITIES.has(q) || /dim|aug/.test(q)) return true;
  return /^(7|9|11|13)/.test(q) && /b9|#9|b5|#5|b13|#11|alt/.test(q);
}

// Accords de passage selon le niveau (Narcisse : « comment est-ce qu'on saura
// si le niveau est avancé ? […] surtout avec les accords de passage » ; « un Mi
// diminué 7 classique : intermédiaire ; un Fa#7b9 : intermédiaire ou
// semi-avancé, tout comme un Fa7#5 ou b5 » ; « les Fa 7 altérés, les #9 »).
// Niveaux 1 et 2 : aucun passage.
export const PASSING_QUALITIES_BY_LEVEL = {
  1: [],
  2: [],
  3: ['dim7'],
  4: ['7b9', '7#5', '7b5'],
  5: ['7alt', '7#9'],
};

/** Accord de dominante (7e mineure et tierce majeure, ou sus) : 7, 9, 13, 7sus4… */
const isDominantQuality = (quality) => /^(7|9|11|13)/.test(String(quality ?? ''));

const PASSING_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const PASSING_LETTER_PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * Fondamentale d'un accord de passage écrite sur la lettre qui convient :
 * `letterShift` lettres au-dessus de celle de l'accord visé (sensible : -1 →
 * C#dim7 avant Dm ; diminué descendant : +1 → Ebdim7 avant Dm ; dominante
 * secondaire : +4 → A7b9 avant Dm). Au-delà d'un dièse / bémol, l'orthographe
 * de la tonalité.
 */
function spellPassingRoot(targetName, rootPc, letterShift, keyPc, minor) {
  const letter = /^([A-G])/.exec(String(targetName || ''))?.[1];
  if (!letter) return spellPcInKey(rootPc, keyPc, minor);
  const written = PASSING_LETTERS[(PASSING_LETTERS.indexOf(letter) + letterShift + 7) % 7];
  const shift = ((rootPc - PASSING_LETTER_PCS[written]) % 12 + 18) % 12 - 6;
  const name = `${written}${shift > 0 ? '#' : shift < 0 ? 'b' : ''}`;
  // Cb, Fb, E#, B# : illisibles pour un nom d'accord, on garde l'enharmonique courant.
  if (Math.abs(shift) > 1 || ['Cb', 'Fb', 'E#', 'B#'].includes(name)) return spellPcInKey(rootPc, keyPc, minor);
  return name;
}

/**
 * Accord de passage joué entre deux accords principaux au niveau demandé, ou
 * null (niveaux 1–2, basse qui bouge d'un demi-ton, dominante prolongée ou
 * résolue sur place, diminué après une dominante qui mène déjà à l'accord
 * suivant).
 *   - niveau 3, diminués : sur la sensible de l'accord suivant (C → C#°7 → Dm,
 *     Dm → F#°7 → G, F → G#°7 → Am), ou en descendant quand la basse descend
 *     d'un ton (Em → Eb°7 → Dm) ;
 *   - niveaux 4 et 5, dominantes de tension : la dominante de l'accord suivant
 *     (C → A7b9 → Dm, F → E7#5 → Am) ; sur la même fondamentale quand l'accord
 *     en cours est déjà sur la dominante (Dm7 → D7b9 → G7, G13 → G7alt → C).
 *     Les qualités du niveau alternent d'un passage à l'autre (`rotation`).
 * @returns {{rootPc: number, quality: string, name: string, kind: string}|null}
 */
export function planPassingChord(from, to, level, { rotation = 0, keyPc = 0, minor = false } = {}) {
  const qualities = PASSING_QUALITIES_BY_LEVEL[level] || [];
  if (!qualities.length || !from || !to) return null;
  const move = (to.rootPc - from.rootPc + 12) % 12;
  if (move === 1 || move === 11) return null;
  // Même fondamentale sur une dominante (G7sus4 → G7, C7 → C7 du blues) : la
  // suspension se résout, l'accord se prolonge, sans passage entre les deux.
  if (move === 0 && isDominantQuality(from.quality)) return null;
  const dominantRoot = (to.rootPc + 7) % 12;
  const onDominant = from.rootPc === dominantRoot;
  if (qualities.includes('dim7')) {
    if (onDominant && isDominantQuality(from.quality)) return null;
    const descending = move === 10;
    const rootPc = descending ? (to.rootPc + 1) % 12 : (to.rootPc + 11) % 12;
    const root = spellPassingRoot(to.name, rootPc, descending ? 1 : -1, keyPc, minor);
    return { rootPc, quality: 'dim7', name: `${root}dim7`, kind: descending ? 'dim-descending' : 'dim-leading' };
  }
  const quality = qualities[rotation % qualities.length];
  const root = onDominant
    ? (/^([A-G][#b]*)/.exec(String(from.name || ''))?.[1] || spellPcInKey(dominantRoot, keyPc, minor))
    : spellPassingRoot(to.name, dominantRoot, 4, keyPc, minor);
  return { rootPc: dominantRoot, quality, name: `${root}${quality}`, kind: onDominant ? 'dominant-tension' : 'secondary-dominant' };
}

/**
 * Parse un token de progression sous la forme "<degré>:<qualité>" ou
 * "<degré><qualité>" (ex. "2:m7", "5:7", "b3m7").
 * Le degré est exprimé en chiffres romains arabes (1-7), avec b/# optionnel.
 * Si la qualité est absente, on utilise DEFAULT_QUALITY_FOR_DEGREE.
 */
function parseProgressionToken(token) {
  const str = String(token || '').trim();
  if (!str) return null;
  // Format "2:m7" ou "#5:7alt"
  const colonMatch = str.match(/^([b#]?)(\d+):(.*)$/);
  if (colonMatch) {
    const accidental = colonMatch[1];
    const degree = parseInt(colonMatch[2], 10);
    let quality = colonMatch[3].trim();
    let offset = DEGREE_SEMITONES[degree];
    if (offset == null) return null;
    if (accidental === 'b') offset = (offset - 1 + 12) % 12;
    if (accidental === '#') offset = (offset + 1) % 12;
    if (!quality) quality = DEFAULT_QUALITY_FOR_DEGREE[degree] || '';
    quality = MOVEMENT_QUALITY_ALIASES[quality] ?? quality;
    return { degree, offset, quality, raw: str };
  }
  // Format compact "b3m7" ou "5alt"
  const compactMatch = str.match(/^([b#]?)(\d+)(.*)$/);
  if (compactMatch) {
    const accidental = compactMatch[1];
    const degree = parseInt(compactMatch[2], 10);
    let quality = compactMatch[3].trim();
    let offset = DEGREE_SEMITONES[degree];
    if (offset == null) return null;
    if (accidental === 'b') offset = (offset - 1 + 12) % 12;
    if (accidental === '#') offset = (offset + 1) % 12;
    if (!quality) quality = DEFAULT_QUALITY_FOR_DEGREE[degree] || '';
    quality = MOVEMENT_QUALITY_ALIASES[quality] ?? quality;
    return { degree, offset, quality, raw: str };
  }
  return null;
}

/**
 * Qualité d'un accord de mouvement au niveau demandé : le palier du chemin
 * d'enrichissement (niveau 1 = qualité de base … niveau 5 = la plus riche, sans
 * tension : les altérations sont réservées aux passages). Une qualité hors
 * chemin (m7b5, mMaj7…) est fixée par le mouvement.
 * [Claude] — 2026-09-24 — Corrige le niveau (Narcisse : « en Avancé, ce qui
 * s'affiche ne fait pas avancé ») : la difficulté d'un palier était lue comme
 * celle d'un jeton de mouvement (« m9 » → illisible → 5★), si bien que seul le
 * niveau 5 enrichissait les accords ; les niveaux 2 à 4 restaient en 7e simples.
 */
function upgradeQualityForDifficulty(quality, difficulty) {
  const clean = MOVEMENT_QUALITY_ALIASES[quality] || quality;
  const path = QUALITY_UPGRADE_PATHS[clean];
  if (!path) return clean;
  const index = Math.min(Math.max(Number(difficulty) || 1, 1), path.length) - 1;
  return path[index];
}

// Techniques proposées dans l'onglet Exercices. Four-Way Close est réservé au
// mode "Accord cible" car il tient dans une seule main et n'a pas de sens
// pédagogique en progression/mouvement où on veut entendre les accords dans
// leur contexte harmonique.
export const TECHNIQUES = [
  'auto', 'shell', 'two_note_shell', 'rootless', 'close', 'fourway_close',
  'drop2', 'drop3', 'drop2_4',
  'spread', 'open', 'block', 'quartal', 'so_what', 'upper_structure',
  'stride', 'cluster',
];

const MOVEMENT_TECHNIQUES = TECHNIQUES.filter((t) => t !== 'fourway_close');

export const TECHNIQUE_LABELS = {
  auto: 'Auto',
  written: 'Mise en voix de l’étude',
  shell: 'Shell',
  two_note_shell: 'Two-note shell',
  rootless: 'Rootless (A/B)',
  close: 'Close position',
  drop2: 'Drop 2',
  drop3: 'Drop 3',
  drop2_4: 'Drop 2-4',
  fourway_close: 'Four-Way Close',
  spread: 'Spread',
  open: 'Open',
  block: 'Block (Locked Hands)',
  quartal: 'Quartal',
  so_what: 'So What',
  upper_structure: 'Upper structure',
  stride: 'Stride',
  cluster: 'Cluster',
};

const MAX_TARGET_ATTEMPTS = 10;

/**
 * Calcule la difficulté (en étoiles) d'un symbole d'accord isolé.
 * @param {string} symbol - qualité seule, ex. 'm7'
 * @returns {number}
 */
export function difficultyOfSymbol(symbol) {
  return SYMBOL_DIFFICULTY[symbol] || 3;
}

/**
 * Bonus de difficulté lié à la technique réellement utilisée.
 * Les techniques complexes ou à grande tessiture ajoutent une demi-étoile.
 * @param {string} technique
 * @returns {number}
 */
function techniqueDifficultyBonus(target) {
  const technique = target?.voicing?.technique || 'auto';
  const complex = new Set(['drop2_4', 'block', 'spread', 'quartal', 'so_what', 'upper_structure']);
  if (complex.has(technique)) return 1;
  // Drop2/Drop3/Four-Way Close méritent un petit bonus structurel.
  if (technique === 'drop2' || technique === 'drop3' || technique === 'fourway_close') return 0.5;
  // Open position : bonus seulement si le voicing est réellement réparti sur
  // les deux mains avec un écart visible. Sinon il reste au niveau de Close.
  if (technique === 'open') {
    const leftHand = target?.voicing?.leftHand || [];
    const rightHand = target?.voicing?.rightHand || [];
    if (leftHand.length > 0 && rightHand.length > 0) {
      const gap = Math.min(...rightHand) - Math.max(...leftHand);
      return gap > 3 ? 0.5 : 0;
    }
    return 0;
  }
  return 0;
}

/**
 * [Claude] — 2026-09-25 — Étoiles d'un voicing : la difficulté de jouer les notes
 * AFFICHÉES (main gauche du style et doublures comprises), plus une valeur fixe
 * par technique posée avant la main gauche (Narcisse : « les étoiles sont mal
 * distribuées […] surtout quand la main gauche est ajoutée »). Sans notes, le
 * calcul historique (symbole + technique) sert de repli.
 * @param {{rootPc?: number, symbol: string, voicing: {technique: string, leftHand?: number[], rightHand?: number[]}}} target
 * @returns {{stars: number, reasons: string[]}}
 */
export function difficultyDetailsOfVoicing(target) {
  const voicing = target?.voicing;
  const hasNotes = (voicing?.leftHand?.length || 0) + (voicing?.rightHand?.length || 0) > 0;
  if (hasNotes) {
    const chord = Number.isFinite(target?.rootPc) ? { rootPc: target.rootPc, quality: target.symbol || '' } : null;
    return playingDifficulty({ leftHand: voicing.leftHand, rightHand: voicing.rightHand, chord });
  }
  const base = difficultyOfSymbol(target?.symbol || '');
  const bonus = techniqueDifficultyBonus(target);
  return { stars: Math.min(5, Math.max(1, Math.round(base + bonus))), reasons: [] };
}

/**
 * Difficulté affichée d'un voicing (1–5 étoiles) : voir difficultyDetailsOfVoicing.
 * @returns {number}
 */
export function difficultyOfVoicing(target) {
  return difficultyDetailsOfVoicing(target).stars;
}

/**
 * Étoiles d'un voicing de la bibliothèque tel qu'il sera affiché : avec la main
 * gauche du style choisi.
 */
function displayedStars(rootPc, quality, v, technique, leftHandStyle = 'none') {
  let lh = v.lh;
  let rh = v.rh;
  if (LEFT_HAND_STYLES.includes(leftHandStyle)) {
    const styled = styleLeftHand({ rootPc, symbol: quality, voicing: { leftHand: v.lh, rightHand: v.rh, technique, familyId: v.familyId } }, leftHandStyle);
    if (styled) {
      lh = styled.lh;
      rh = styled.rh;
    }
  }
  return playingDifficulty({ leftHand: lh, rightHand: rh, chord: { rootPc, quality } }).stars;
}

// Une technique de l'UI peut regrouper plusieurs familles VoicingLab :
// "Rootless" couvre les types A (départ sur la tierce) et B (départ sur la 7e).
const TECHNIQUE_FAMILIES = {
  rootless: ['rootlessA', 'rootlessB'],
};

function familiesForTechnique(technique) {
  return TECHNIQUE_FAMILIES[technique] || [TECHNIQUE_TO_FAMILY_ID[technique]].filter(Boolean);
}

const ROOT_PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * Sépare un symbole complet en racine (pitch class) et qualité : "Ebm7" -> {3, 'm7'}.
 * @param {string} chordSymbol
 * @returns {{rootPc: number, quality: string}|null}
 */
function splitChordSymbol(chordSymbol) {
  const match = String(chordSymbol || '').match(/^([A-G])([b#]?)(.*)$/);
  if (!match) return null;
  const shift = match[2] === 'b' ? -1 : match[2] === '#' ? 1 : 0;
  return { rootPc: (ROOT_PCS[match[1]] + shift + 12) % 12, quality: match[3] };
}

// [Claude] — 2026-09-24 — Accords tapés d'une progression personnalisée
// (« Dm7 G7 Cmaj7 »). La qualité venait de parseChordSymbol().qualityId, qui est
// le nom Tonal (« major seventh ») et non la qualité de l'app (« maj7 ») : aucun
// voicing VoicingLab, et la progression était remplacée en silence par une
// autre. On garde la qualité tapée quand l'app la connaît, sinon on convertit le
// nom Tonal (CM7, C-7, Cø7, C°7, CmM7…).
const TYPED_QUALITY_ALIASES = { 69: '6/9', m69: 'm6/9', 'Δ': 'maj7', 'Δ7': 'maj7', 'Δ9': 'maj9', 'm(maj7)': 'mMaj7', 'mΔ7': 'mMaj7', alt: '7alt' };

let typedQualityTables = null;

/** Qualités de l'app, et qualité de l'app pour chaque nom Tonal (la plus simple d'abord). */
function appQualityTables() {
  if (!typedQualityTables) {
    const known = new Set(['', 'm', ...ALL_PRACTICE_SYMBOLS, ...TARGET_QUALITY_GROUPS.flatMap((g) => g.qualities)]);
    const byTonalName = new Map();
    for (const quality of known) {
      const tonalName = parseChordSymbol(`C${quality}`)?.qualityId;
      if (tonalName && !byTonalName.has(tonalName)) byTonalName.set(tonalName, quality);
    }
    typedQualityTables = { known, byTonalName };
  }
  return typedQualityTables;
}

/**
 * Accord tapé → { name, rootPc, symbol }, `symbol` étant la qualité de l'app
 * (celle de VoicingLab) ; null si l'accord est inconnu ou a une basse séparée
 * (Dm7/G : VoicingLab n'en publie pas).
 * @param {string} name - ex. « Bbmaj7 », « F#m7b5 », « C-7 »
 */
function parseTypedChord(name) {
  const { known, byTonalName } = appQualityTables();
  const split = splitChordSymbol(name);
  const typed = split ? (TYPED_QUALITY_ALIASES[split.quality] ?? split.quality) : null;
  if (split && known.has(typed)) return { name, rootPc: split.rootPc, symbol: typed };
  const parsed = parseChordSymbol(name);
  if (!parsed?.ok || (parsed.bassPc != null && parsed.bassPc !== parsed.rootPc)) return { name, rootPc: null, symbol: null };
  const quality = known.has(parsed.qualityId) ? parsed.qualityId : byTonalName.get(parsed.qualityId);
  return { name, rootPc: parsed.rootPc, symbol: quality ?? null };
}

/**
 * Voicings réels VoicingLab d'une technique pour un accord, dans l'ordre publié
 * par le site. Aucun voicing n'est calculé ici : liste vide = technique indisponible.
 */
const variantsCache = new Map();

function voicingLabVariantsFor(rootPc, quality, technique) {
  // Mêmes données, même résultat : gardé en mémoire (les enchaînements de
  // passages essaient plusieurs techniques pour chaque accord). Copie de la
  // liste : les variantes elles-mêmes ne sont jamais modifiées.
  const key = `${rootPc}|${quality}|${technique}`;
  if (!variantsCache.has(key)) variantsCache.set(key, computeVoicingLabVariants(rootPc, quality, technique));
  return variantsCache.get(key).slice();
}

function computeVoicingLabVariants(rootPc, quality, technique) {
  // Registre d'abord : la main gauche ajoutée aux clusters se cale ensuite sous
  // la main droite, là où elle a été placée.
  const placed = familiesForTechnique(technique).flatMap((familyId) =>
    getVoicingLabVoicings(rootPc, quality, familyId).map((v) => withClusterLeftHand(withPlayableRegister({ ...v, familyId }), rootPc, quality))
  );
  const variants = isTextbookScope(quality)
    ? conformOrRebuild(placed, rootPc, quality, technique)
    : placed.filter((v) => isFaithfulVariant(v, rootPc, quality, technique));
  const playable = variants.filter(isHandPlayable);
  return technique === 'close' ? withCloseInversions(playable, rootPc, quality) : playable;
}

// [Claude] — 2026-09-24 — Contrôle « manuels » (Narcisse : « j'ai un doute sur la
// fiabilité des voicings […] regarder aussi sur d'autres sites », limité pour
// l'instant aux enrichissements 11e / 13e et à tous les accords altérés). Une
// variante VoicingLab qui respecte la définition de sa famille et les règles de
// voicing est gardée telle quelle ; les autres sont remplacées par les voicings
// du manuel construits sur les mêmes notes (upper structure : triades standard).
// Détails et sources : src/voicing-engine/textbook-voicings.js.

/**
 * Accord de 11e ou de 13e, ou accord altéré (#11, b9, #9, b13, #5, b5, alt) ?
 * Hors périmètre : add11 / 6add11 (accords ajoutés, la 11 y sonne avec la tierce
 * par définition), demi-diminué et diminués.
 */
export function isTextbookScope(quality) {
  const q = String(quality || '');
  if (q === 'm7b5' || q.startsWith('dim') || q.includes('add')) return false;
  return /11|13|[#b](?:5|9)|alt|^aug/.test(q);
}

/** Tierces (ou quarte des accords sus / 11) et septièmes (ou sixte) de la qualité. */
function guideTones(quality) {
  const q = String(quality || '');
  const core = chordCoreIntervals(q);
  let thirds;
  if (q.includes('sus4') || q === '11' || q === 'maj11') thirds = [5];
  else if (q.includes('sus2')) thirds = [2];
  else thirds = core.filter((i) => i === 3 || i === 4);
  return {
    thirds,
    sevenths: core.filter((i) => i >= 9),
    alteredFifth: /#5|b13|b5|alt|^aug/.test(q),
  };
}

// [Claude] — 2026-09-24 — 7alt (Narcisse : voicings « absurdes » de la démo en
// Sib, F7alt joué F A B Eb). « alt » = gamme altérée : 9e altérée (b9 ou #9) ET
// quinte altérée (b5 ou #5 / b13), sans quinte juste, 9e, 11e ni 13e naturelles
// (Levine, The Jazz Theory Book). VoicingLab publie ses 7alt à 4 sons en 7b5
// (1 3 b5 b7, sans 9e altérée) et son Open avec la quinte juste (F C Eb A B).
const ALT_NINTHS = [1, 3];
const ALT_FIFTHS = [6, 8];
const ALT_FORBIDDEN = [2, 5, 7, 9];
const isAltQuality = (quality) => /alt/.test(String(quality || ''));

function isTrueAlt(notes, rootPc) {
  const rels = new Set(notes.map((n) => pcRelativeTo(n, rootPc)));
  return ALT_NINTHS.some((i) => rels.has(i)) && ALT_FIFTHS.some((i) => rels.has(i))
    && !ALT_FORBIDDEN.some((i) => rels.has(i));
}

/**
 * Notes d'un 7alt à reconstruire depuis une variante qui n'en est pas un : on
 * retire les notes étrangères à la gamme altérée, on ajoute la #9 et / ou la b13
 * manquantes, et les familles à 4 voix (Drop, 4-way close, Block) laissent la
 * fondamentale à la basse / main gauche (3 b7 #9 b13 et leurs cousins).
 */
function altRels(rels, technique) {
  const out = new Set([...rels].filter((i) => !ALT_FORBIDDEN.includes(i)));
  if (!ALT_NINTHS.some((i) => out.has(i))) out.add(3);
  if (!ALT_FIFTHS.some((i) => out.has(i))) out.add(8);
  if (technique === 'rootless') out.delete(0);
  if (['drop2', 'drop3', 'drop2_4', 'fourway_close', 'block'].includes(technique)) {
    for (const extra of [0, 6, 1]) {
      if (out.size <= 4) break;
      if (extra === 6 && !out.has(8)) continue;
      if (extra === 1 && !out.has(3)) continue;
      out.delete(extra);
    }
  }
  return out;
}

/** Vrai si la variante respecte la définition de sa famille et les règles de voicing. */
function meetsTextbook(technique, v, rootPc, quality) {
  const notes = [...v.lh, ...v.rh];
  if (!respectsFamilyDefinition(technique, v, rootPc, guideTones(quality))) return false;
  if (isAltQuality(quality) && !isTrueAlt(notes, rootPc)) return false;
  if (!respectsLowIntervalLimits(notes, { skipBass: technique === 'stride' })) return false;
  if (minorNinthClashes(notes, rootPc, { flatNineChord: /b9|alt/.test(quality) }).length > 0) return false;
  if (hasEleventhAgainstMajorThird(notes, rootPc)) return false;
  return technique !== 'upper_structure' || fitsChordScale(notes, rootPc, dominantScalesFor(quality));
}

/** Nom d'intervalle (notation VoicingLab : 1P, 3M, 13m…) d'une classe de hauteur. */
function intervalLabel(i, quality) {
  const q = String(quality || '');
  const names = {
    0: '1P', 1: '9m', 2: '9M', 3: /#9|alt/.test(q) ? '9A' : '3m', 4: '3M',
    5: /sus4/.test(q) ? '4P' : '11P', 6: /b5|alt/.test(q) ? '5d' : '11A', 7: '5P',
    8: /#5|^aug/.test(q) ? '5A' : '13m', 9: /^m?6/.test(q) ? '6M' : '13M', 10: '7m', 11: '7M',
  };
  return names[i];
}

/**
 * Garde les variantes fidèles et conformes au manuel, remplace les autres par
 * leurs reconstructions sur les mêmes notes (sans doublon), dans l'ordre publié
 * par VoicingLab. Une variante infidèle par sa seule basse (Drop 2-4 de Bmaj13
 * avec la 13e à la basse) redonne ainsi un voicing juste ; une variante à qui il
 * manque une couleur du nom n'en redonne aucun.
 */
function conformOrRebuild(placed, rootPc, quality, technique) {
  const guide = guideTones(quality);
  const out = [];
  const seen = new Set();
  // Un même voicing à une autre octave n'est pas une variante de plus (les
  // reconstructions de deux variantes VoicingLab peuvent coïncider à l'octave).
  const push = (v) => {
    const all = [...v.lh, ...v.rh];
    const low = Math.min(...all);
    const key = `${low % 12}:${v.lh.map((n) => n - low).join(',')}|${v.rh.map((n) => n - low).join(',')}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(v);
    }
  };
  for (const v of placed) {
    if (isFaithfulVariant(v, rootPc, quality, technique) && meetsTextbook(technique, v, rootPc, quality)) {
      push(v);
      continue;
    }
    const notes = [...v.lh, ...v.rh];
    const own = new Set(notes.map((n) => pcRelativeTo(n, rootPc)));
    const rels = isAltQuality(quality) ? altRels(own, technique) : own;
    const midpoint = (Math.min(...notes) + Math.max(...notes)) / 2;
    const shapes = technique === 'upper_structure'
      ? upperStructureCandidates(rootPc, guide)
      : rebuildFromNotes(technique, rels, rootPc, guide, midpoint);
    for (const shape of shapes) {
      const all = [...shape.lh, ...shape.rh];
      let familyId = v.familyId;
      if (technique === 'rootless') familyId = guide.sevenths.includes(pcRelativeTo(all[0], rootPc)) ? 'rootlessB' : 'rootlessA';
      const placedShape = withPlayableRegister({ lh: shape.lh, rh: shape.rh, familyId });
      const rebuilt = {
        ...v,
        lh: placedShape.lh,
        rh: placedShape.rh,
        familyId,
        names: [...placedShape.lh, ...placedShape.rh].map((n) => formatNoteNameWithOctave(n)).join(' '),
        intervals: [...placedShape.lh, ...placedShape.rh].map((n) => intervalLabel(pcRelativeTo(n, rootPc), quality)).join(' '),
        octaveShift: undefined,
        addedLH: undefined,
        rebuilt: true,
        rebuiltFrom: v.names,
      };
      if (isFaithfulVariant(rebuilt, rootPc, quality, technique) && meetsTextbook(technique, rebuilt, rootPc, quality)) push(rebuilt);
    }
  }
  return out;
}

// [Claude] — 2026-09-24 — Registre des voicings (Narcisse : « registre trop aigu
// de certains Drop 3 », puis « étends la règle aux autres familles »). VoicingLab
// publie chaque ton en transposant Do vers le haut (jusqu'à +11 demi-tons) : en
// Si, un Drop 2 avait sa main gauche à D#5 et un Shell sa basse à B3 ; les Drop 3
// d'accords enrichis sont même aigus en Do (C9 : main gauche C5 D5, main droite
// E6 A#6). Le voicing entier descend d'une octave tant que son milieu (entre la
// note la plus grave et la plus aiguë) dépasse le plafond de sa famille :
// classes de hauteur, écarts et mains inchangés, seul le registre bouge.
const REGISTER_CEILINGS = {
  // Main gauche seule avec la basse (VoicingLab : hand = left) : milieu ≤ Do4,
  // basse autour de Do2–Do3 (Shell de Gmaj7 : G2 B2 F#3, pas G3 B3 F#4). Les
  // Stride publiés en Do avec la quinte à la basse descendent aussi
  // (Cmaj7 : G3 E4 G4 B4 → G2 E3 G3 B3).
  shell: 60,
  twoNoteShell: 60,
  stride: 60,
  // Rootless, main gauche sans fondamentale : milieu ≤ Mi4, autour du Do central
  // (Gmaj7 reste B3 D4 F#4 A4 ; à Do4 il tomberait à B2, trop grave).
  rootlessA: 64,
  rootlessB: 64,
  // 4-way close : mélodie en main droite, que VoicingLab monte jusqu'à G#5 en Do
  // (renversements B4 C5 E5 G5) : milieu ≤ Mi5 pour ne pas descendre ce registre.
  fourWayClose: 76,
};
// Deux mains ou main droite (Drop 2/3/2-4, Close, Block, Spread, Open, Quartal,
// So What, Upper structure, Cluster avant ajout de sa main gauche) : milieu
// ≤ Do5. Parmi les voicings publiés en Do, seuls bougent des renversements trop
// aigus d'accords enrichis (Drop 3 de C9 : C5 D5 | E6 A#6 → C4 D4 | E5 A#5).
const DEFAULT_REGISTER_CEILING = 72;

// [Claude] — 2026-09-24 — Plancher : la descente s'arrête avant qu'un intervalle
// passe sous sa limite grave (Levine), et un voicing publié trop grave remonte
// (Rootless de C7alt publié A#2 C#3 E3 F#3 : tierce mineure sous Do3). Sans ce
// plancher, la règle du plafond donnait des voicings boueux (Stride de Cmaj11
// C3 D3 F3 B3, Shell de Gmaj11 G2 C3 F#3). Stride : la basse, jouée seule, ne
// compte pas.
// [Claude] — 2026-09-24 — Registre de pianiste (Narcisse : « les voicings
// proposés sont absurdes », démo de la Montée diatonique en Sib). Le milieu seul
// laissait passer des voicings joués ainsi par personne : Spread de Bbmaj7#11 à
// Bb3 | D5 E5 A5 (basse au-dessus de Sol3, dessus à La5), dessus jusqu'à Mib6 en
// Spread, Si6 en Drop 3, rootless de main gauche montant jusqu'à Do5, close de
// main droite commencé à Mi3. En plus du plafond du milieu :
//   - le dessus ne dépasse pas Sol5 (Do6 pour les familles qui portent une
//     mélodie : 4-way close, block) ;
//   - la basse d'un Spread ou d'un Open (fondamentale seule à la main gauche,
//     le reste au-dessus) descend sous Mi3, tant que la main droite reste au
//     milieu du clavier (dessus ≥ Mi4) ;
//   - un close à une main (main droite) ne commence pas sous Fa3 : il monte
//     d'une octave si son dessus reste sous Sol5.
// Toujours à l'octave près et jamais sous les limites graves de Levine.
const TOP_CEILING = 79; // Sol5
const MELODY_TOP_CEILING = 84; // Do6
const MELODY_FAMILIES = new Set(['fourWayClose', 'block']);
const BASS_CEILING = 52; // Mi3
const BASS_FAMILY_TOP_FLOOR = 64; // Mi4
const BASS_FAMILIES = new Set(['spread', 'open']);
const RIGHT_HAND_FLOOR = 53; // Fa3
const RIGHT_HAND_FAMILIES = new Set(['close', 'fourWayClose']);

function withPlayableRegister(v) {
  const all = [...v.lh, ...v.rh];
  if (all.length === 0) return v;
  const ceiling = REGISTER_CEILINGS[v.familyId] ?? DEFAULT_REGISTER_CEILING;
  const low = Math.min(...all);
  const top = Math.max(...all);
  const midpoint = (low + top) / 2;
  const topCeiling = MELODY_FAMILIES.has(v.familyId) ? MELODY_TOP_CEILING : TOP_CEILING;
  const clear = (shift) => respectsLowIntervalLimits(all.map((n) => n + shift), { skipBass: v.familyId === 'stride' });
  let shift = 0;
  while (midpoint + shift > ceiling && clear(shift - 12)) shift -= 12;
  while (top + shift > topCeiling && clear(shift - 12)) shift -= 12;
  if (BASS_FAMILIES.has(v.familyId)) {
    while (low + shift > BASS_CEILING && top + shift - 12 >= BASS_FAMILY_TOP_FLOOR && clear(shift - 12)) shift -= 12;
  }
  if (RIGHT_HAND_FAMILIES.has(v.familyId) && v.lh.length === 0) {
    while (low + shift < RIGHT_HAND_FLOOR && top + shift + 12 <= topCeiling) shift += 12;
  }
  while (!clear(shift) && shift < 36) shift += 12;
  if (shift === 0) return v;
  return { ...v, lh: v.lh.map((n) => n + shift), rh: v.rh.map((n) => n + shift), octaveShift: shift };
}

// [Claude] — 2026-09-24 — Mains jouables : une main ne tient pas plus d'une 10e
// (Shell d'add11 C3 E3 F4 : une 11e), et une main gauche seule reste sous La4
// (rootless A de Bbmaj7#11 à D4 E4 A4 C5 : sa seconde grave interdit l'octave du
// dessous). Stride : la basse est jouée seule, avant l'accord.
const HAND_SPAN = 16;
const LEFT_HAND_FAMILIES = new Set(['shell', 'twoNoteShell', 'rootlessA', 'rootlessB']);
const LEFT_HAND_TOP = 69; // La4

function isHandPlayable(v) {
  const span = (hand) => (hand.length ? Math.max(...hand) - Math.min(...hand) : 0);
  if (v.familyId !== 'stride' && span(v.lh) > HAND_SPAN) return false;
  if (span(v.rh) > HAND_SPAN) return false;
  return !(LEFT_HAND_FAMILIES.has(v.familyId) && v.rh.length === 0 && Math.max(...v.lh) > LEFT_HAND_TOP);
}

// [Claude] — 2026-09-24 — Renversements de la Close position (Narcisse : la démo
// « sonne pas réaliste »). VoicingLab ne publie la close position qu'en position
// fondamentale : dans une grille, la main droite ne pouvait que sauter d'une
// quarte ou d'une quinte en bloc (Dm11 D4 F4 G4 C5 → G13 G4 B4 E5 F5). Une close
// renversée reste une close (toutes les notes dans l'octave) : ses renversements
// s'ajoutent, basse sur la fondamentale, la tierce ou la quinte (règle de basse
// des variantes), placés dans le même registre que les autres voicings.
const closeKey = (notes) => [...notes].sort((a, b) => a - b).map((n) => pcRelativeTo(n, 0)).join(',');

function withCloseInversions(variants, rootPc, quality) {
  const out = [...variants];
  const seen = new Set(variants.map((v) => closeKey([...v.lh, ...v.rh])));
  for (const v of variants) {
    const notes = [...v.rh].sort((a, b) => a - b);
    if (v.lh.length > 0 || notes.length < 3 || notes[notes.length - 1] - notes[0] >= 12) continue;
    for (let k = 1; k < notes.length; k += 1) {
      const rotated = [...notes.slice(k), ...notes.slice(0, k).map((n) => n + 12)];
      const placed = withPlayableRegister({ lh: [], rh: rotated, familyId: v.familyId });
      const inversion = {
        ...v,
        lh: [],
        rh: placed.rh,
        names: placed.rh.map((n) => formatNoteNameWithOctave(n)).join(' '),
        intervals: placed.rh.map((n) => intervalLabel(pcRelativeTo(n, rootPc), quality)).join(' '),
        octaveShift: undefined,
        inversion: k,
      };
      const key = closeKey(inversion.rh);
      if (seen.has(key) || !isHandPlayable(inversion) || !isFaithfulVariant(inversion, rootPc, quality, 'close')) continue;
      if (isTextbookScope(quality) && !meetsTextbook('close', inversion, rootPc, quality)) continue;
      seen.add(key);
      out.push(inversion);
    }
  }
  return out;
}

// [Claude] — 2026-09-24 — Variantes fidèles au nom de l'accord (Narcisse :
// « barrer » les techniques qui trahissent l'accord). Une variante VoicingLab
// est écartée s'il lui manque une couleur du nom (Shell de G7alt = G7, Shell de
// Dm11 = Dm7, cluster « 13 » sans 13e) ou une note qui définit l'accord
// (tierce, septième / sixte, quinte altérée), ou si sa basse n'est ni la
// fondamentale, ni la tierce, ni la quinte (Drop 3 de Fmaj13 avec la 7e majeure
// à la basse, lu « Dmadd9 »). Les techniques sans fondamentale par nature
// échappent à la règle de basse. Une technique sans variante fidèle est barrée.
const BASS_RULE_EXEMPT = new Set(['rootless', 'two_note_shell', 'upper_structure', 'quartal', 'so_what', 'block']);

const colorGroupsCache = new Map();

/** Morceaux d'une qualité : « maj13#11 » → maj, 13, #11. */
function qualityTokens(quality) {
  const q = String(quality || '').replace(/^(m?)69/, '$16/9');
  return q.match(/sus[24]|add(?:9|11)|[#b](?:5|9|11|13)|\/9|alt|maj|Maj|dim|aug|m|\d+/g) || [];
}

/**
 * Couleurs exigées par le nom de la qualité (demi-tons depuis la fondamentale).
 * Chaque groupe doit être représenté par au moins une de ses notes.
 * @returns {number[][]}
 */
export function requiredColorGroups(quality) {
  const key = String(quality || '');
  if (colorGroupsCache.has(key)) return colorGroupsCache.get(key);
  const tokens = qualityTokens(key);
  const groups = [];
  let sizeSeen = false;
  for (const t of tokens) {
    if (t === 'sus2') groups.push([2]);
    else if (t === 'sus4') groups.push([5]);
    else if (t === 'add9' || t === '/9') groups.push([2]);
    else if (t === 'add11') groups.push([5]);
    else if (t === 'b9') groups.push([1]);
    else if (t === '#9') groups.push([3]);
    else if (t === '#11' || t === 'b5') groups.push([6]);
    else if (t === 'b13' || t === '#5') groups.push([8]);
    else if (t === 'alt') groups.push([1, 3, 6, 8]);
    else if (/^\d+$/.test(t) && !sizeSeen) {
      // Chiffre principal : 6 → sixte, 9 → neuvième, 11 → onzième, 13 → treizième.
      sizeSeen = true;
      const color = { 6: 9, 9: 2, 11: 5, 13: 9 }[Number(t)];
      if (color != null) groups.push([color]);
    }
  }
  colorGroupsCache.set(key, groups);
  return groups;
}

/** Notes admises à la basse : fondamentale, tierce, quinte (toutes pour dim7 / aug, symétriques). */
function allowedBassIntervals(quality) {
  const core = chordCoreIntervals(quality);
  if (/^(dim7|aug)/.test(quality || '')) return new Set(core);
  return new Set(core.filter((i) => [0, 3, 4, 6, 7, 8].includes(i)));
}

/**
 * Vrai si les notes (demi-tons depuis la fondamentale) contiennent ce qui définit
 * l'accord : son noyau et chaque couleur de son nom. Fondamentale et quinte juste
 * peuvent manquer (rootless, quinte omise). La tierce majeure est facultative
 * sous une 11e juste (maj11 : elle frotterait, on l'omet comme pour l'accord
 * « 11 »). `withCore: false` n'exige que les couleurs.
 */
function hasDefiningNotes(rel, quality, { withCore = true } = {}) {
  const colors = requiredColorGroups(quality);
  const optional = new Set([0, 7]);
  if (colors.some((g) => g.length === 1 && g[0] === 5)) optional.add(4);
  if (withCore && !chordCoreIntervals(quality).every((i) => optional.has(i) || rel.has(i))) return false;
  return colors.every((g) => g.some((i) => rel.has(i)));
}

/** Vrai si la variante porte l'accord annoncé (voir plus haut). */
export function isFaithfulVariant(v, rootPc, quality, technique) {
  const notes = [...v.lh, ...v.rh];
  if (notes.length === 0) return false;
  const rel = new Set(notes.map((n) => (((n - rootPc) % 12) + 12) % 12));
  // Le two-note shell (fondamentale + tierce ou septième) est une
  // simplification voulue : pas d'exigence de noyau.
  if (!hasDefiningNotes(rel, quality, { withCore: technique !== 'two_note_shell' })) return false;
  if (!BASS_RULE_EXEMPT.has(technique)) {
    const bass = (((Math.min(...notes) - rootPc) % 12) + 12) % 12;
    if (!allowedBassIntervals(quality).has(bass)) return false;
  }
  return true;
}

// [Claude] — 2026-09-24 — Validation contre l'accord ANNONCÉ (Narcisse : « la
// validation se base sur la lecture du voicing affiché »). check() comparait le
// jeu à ce que detectChord lisait dans le voicing affiché. Or 61 % des voicings
// affichés sont lus comme un autre accord (Shell de C6 = Do Mi La lu « Am »,
// rootless de Cmaj7 lu « Em7 ») : un vrai C6 était refusé et un La mineur
// accepté comme « C6 ». Une réponse est désormais juste si elle rejoue le
// voicing affiché, si le détecteur nomme exactement l'accord annoncé, ou si
// elle réalise l'accord annoncé (realizesChord).

const pcRelativeTo = (n, rootPc) => (((n - rootPc) % 12) + 12) % 12;

/**
 * Notes qui appartiennent à l'accord annoncé (demi-tons depuis la fondamentale) :
 * définition du parseur, noyau, couleurs du nom, et la 9e sous-entendue par un
 * accord de 11e ou de 13e (Cmaj11 = C E G B D F).
 */
export function chordToneIntervals(quality) {
  const tones = new Set([
    ...(chordSymbolToPitchClasses(`C${quality}`) || []),
    ...chordCoreIntervals(quality),
    ...requiredColorGroups(quality).flat(),
  ]);
  const size = qualityTokens(quality).find((t) => /^\d+$/.test(t));
  if (size === '11' || size === '13') tones.add(2);
  return tones;
}

/**
 * Vrai si les notes jouées réalisent l'accord annoncé, quel que soit le voicing :
 * - aucune note étrangère à l'accord ni au voicing affiché (ses tensions font
 *   partie de la consigne : un « C7 » affiché avec une 9e accepte la 9e) ;
 * - toutes les notes qui le définissent (hasDefiningNotes) ;
 * - au moins 3 notes différentes avec la fondamentale, 4 sans (rootless A/B :
 *   Mi Sol Si seul reste un Mi mineur, pas un Cmaj7) ;
 * - fondamentale jouée : basse = fondamentale, tierce ou quinte (Do Mi La avec
 *   La à la basse = Am, pas C6).
 * @param {number[]} notes - MIDI joués
 * @param {number} rootPc
 * @param {string} quality - ex. 'm7'
 * @param {number[]} [shownNotes] - MIDI du voicing affiché
 */
export function realizesChord(notes, rootPc, quality, shownNotes = []) {
  if (!notes?.length) return false;
  const played = new Set(notes.map((n) => pcRelativeTo(n, rootPc)));
  const hasRoot = played.has(0);
  if (played.size < (hasRoot ? 3 : 4)) return false;
  const allowed = chordToneIntervals(quality);
  shownNotes.forEach((n) => allowed.add(pcRelativeTo(n, rootPc)));
  if (![...played].every((i) => allowed.has(i))) return false;
  if (!hasDefiningNotes(played, quality)) return false;
  return !hasRoot || allowedBassIntervals(quality).has(pcRelativeTo(Math.min(...notes), rootPc));
}

/** Vrai si le jeu reprend le voicing affiché : mêmes classes de hauteur, même basse, à n'importe quelle octave. */
function replaysShownVoicing(notes, shownNotes) {
  if (!notes?.length || !shownNotes?.length) return false;
  const pcs = (list) => new Set(list.map((n) => pcRelativeTo(n, 0)));
  const played = pcs(notes);
  const shown = pcs(shownNotes);
  return played.size === shown.size && [...played].every((pc) => shown.has(pc))
    && pcRelativeTo(Math.min(...notes), 0) === pcRelativeTo(Math.min(...shownNotes), 0);
}

/**
 * Verdict d'une réponse pour l'accord attendu ({rootPc, symbol, notes}) : juste
 * si elle rejoue le voicing affiché, si detectChord nomme exactement l'accord
 * annoncé, ou si elle le réalise (realizesChord). Jamais d'après la lecture du
 * voicing affiché par le détecteur.
 * @returns {{success: boolean, detected: object|null}}
 */
export function judgeAnswer(notes, target) {
  const detected = notes?.length ? detectChord(notes) : null;
  if (!target) return { success: false, detected };
  // Un lick demande ses hauteurs et ses registres : un autre voicing du
  // même accord ne remplace pas la phrase. Les tenues du geste précédent
  // peuvent rester sous les doigts, sans devenir des notes obligatoires.
  if (target.studyStep?.practice === 'notes') {
    const played = new Set(notes || []);
    const allowed = new Set([...target.notes, ...(target.studyStep.allowedHeld || []).map(n => n + target.studyStep.keyPc)]);
    return { detected, success: target.notes.length > 0
      && target.notes.every(n => played.has(n)) && [...played].every(n => allowed.has(n)) };
  }
  const shown = target.notes || [];
  const success = replaysShownVoicing(notes, shown)
    || Boolean(detected && detected.rootPc === target.rootPc && detected.symbol === target.symbol)
    || realizesChord(notes, target.rootPc, target.symbol, shown);
  return { success, detected };
}

// [Claude] — 2026-09-25 — Degrés en mots, pour les suggestions de l'exercice.
const DEGREE_WORDS_FR = {
  1: 'fondamentale', b3: '3ce', 3: '3ce', 4: 'quarte', 5: 'quinte', b5: 'quinte diminuée', '#5': 'quinte augmentée',
  6: '6te', b7: '7e', 7: '7e majeure', b9: 'b9', 9: '9e', '#9': '#9', 11: '11e', '#11': '#11', b13: 'b13', 13: '13e',
};

/**
 * [Claude] — 2026-09-25 — Suggestion quand l'accord joué n'est pas encore celui de
 * la carte (Narcisse : « on reste un assistant, pas un coach […] l'assistant
 * devrait plutôt lui conseiller de faire ci ou ça ») : quelle note remplacer par
 * laquelle, laquelle ajouter. Même règle que judgeAnswer : l'accord ANNONCÉ, ses
 * notes et celles du voicing affiché, fondamentale et quinte facultatives.
 * @param {number[]} notes - MIDI joués
 * @param {{rootPc: number, symbol: string, name?: string, notes?: number[]}} target
 * @returns {string} « ajoutez G (quinte) », « remplacez B par A (6te) »… ; '' si rien à proposer
 */
export function exerciseSuggestion(notes, target) {
  if (!target || !notes?.length || target.rootPc == null) return '';
  const { rootPc } = target;
  const quality = target.symbol || '';
  const rootName = /^[A-G][#b]?/.exec(String(target.name || ''))?.[0] || formatPc(rootPc, false);
  const shown = target.notes || [];
  const played = new Set(notes.map((n) => pcRelativeTo(n, rootPc)));
  const allowed = chordToneIntervals(quality);
  shown.forEach((n) => allowed.add(pcRelativeTo(n, rootPc)));
  const foreign = [...new Set(notes.map((n) => pcRelativeTo(n, rootPc)).filter((i) => !allowed.has(i)))];
  // Ce qui définit l'accord (voir hasDefiningNotes) : le noyau, sauf fondamentale et
  // quinte, et une note de chaque couleur du nom (celle du voicing affiché d'abord).
  const colors = requiredColorGroups(quality);
  const optional = new Set([0, 7]);
  if (colors.some((g) => g.length === 1 && g[0] === 5)) optional.add(4);
  const shownRel = new Set(shown.map((n) => pcRelativeTo(n, rootPc)));
  const missing = chordCoreIntervals(quality).filter((i) => !optional.has(i) && !played.has(i));
  for (const g of colors) if (!g.some((i) => played.has(i))) missing.push(g.find((i) => shownRel.has(i)) ?? g[0]);
  const name = (i) => spellChordTone(rootName, i, quality);
  const word = (i) => DEGREE_WORDS_FR[degreeName(i, quality)] || degreeName(i, quality);
  const ideas = [];
  const open = [...new Set(missing)];
  for (const f of foreign) {
    // La note étrangère la plus proche d'une note qui manque (deux demi-tons au plus) : on propose l'échange.
    const near = open.find((i) => Math.min(pcRelativeTo(i - f, 0), pcRelativeTo(f - i, 0)) <= 2);
    const from = formatPc(pcRelativeTo(rootPc + f, 0), false);
    if (near != null) {
      open.splice(open.indexOf(near), 1);
      ideas.push(`remplacez ${from} par ${name(near)} (${word(near)})`);
    } else {
      ideas.push(`essayez sans ${from}`);
    }
  }
  if (open.length) ideas.push(`ajoutez ${open.map((i) => `${name(i)} (${word(i)})`).join(', ')}`);
  // Assez de notes (3 avec la fondamentale, 4 sans) et une basse admise, comme realizesChord.
  if (!ideas.length && played.size < (played.has(0) ? 3 : 4)) {
    ideas.push(played.has(0) ? 'ajoutez une autre note de l\'accord' : `ajoutez la fondamentale ${name(0)}`);
  }
  if (!ideas.length && played.has(0) && !allowedBassIntervals(quality).has(pcRelativeTo(Math.min(...notes), rootPc))) {
    ideas.push(`mettez ${name(0)} à la basse`);
  }
  return ideas.slice(0, 2).join(', puis ');
}

// Intervalles de la « septième » de l'accord, par ordre de préférence.
const SHELL_SEVENTH_SEMITONES = { '7m': 10, '7M': 11, '7d': 9, '6M': 9 };

/**
 * Les clusters VoicingLab sont des couleurs de main droite seule (ex. G4 A4 Bb4
 * pour Eb7#11 : 3, #11, 5), sans fondamentale ni septième : joués seuls, ils
 * ne définissent pas l'accord. On ajoute la main gauche qui les porte :
 * fondamentale + septième (C2–B2), marquée `addedLH` pour l'affichage.
 * Les notes VoicingLab de la main droite ne sont pas touchées.
 */
function withClusterLeftHand(v, rootPc, quality) {
  if (v.familyId !== 'cluster' || v.lh.length > 0 || v.rh.length === 0) return v;
  const intervals = parseChordSymbol(`${formatPc(rootPc, false)}${quality}`)?.intervals || [];
  const seventh = Object.keys(SHELL_SEVENTH_SEMITONES).find((i) => intervals.includes(i));
  // [Claude] — 2026-09-24 — Fondamentale entre Fa2 et Mi3 : la septième posée
  // sur Do2 passait sous la limite grave de Levine (7e mineure : Fa2).
  let root = 41 + ((rootPc - 5 + 12) % 12); // F2–E3
  let lh = seventh ? [root, root + SHELL_SEVENTH_SEMITONES[seventh]] : [root];
  // La main gauche reste sous la main droite ; faute de place, la fondamentale
  // seule, une octave plus bas si besoin.
  if (Math.max(...lh) >= Math.min(...v.rh)) lh = [root];
  if (root >= Math.min(...v.rh)) {
    root -= 12;
    lh = [root];
  }
  return { ...v, lh, addedLH: [...lh] };
}

/**
 * Retourne les techniques disponibles pour un symbole d'accord, avec le nombre
 * de variantes réelles publiées par VoicingLab pour cette racine précise.
 * @param {string} chordSymbol
 * @returns {{id: string, label: string, count: number, playable: boolean}[]}
 */
export function getAvailableTechniques(chordSymbol) {
  const chord = splitChordSymbol(chordSymbol);
  return TECHNIQUES.filter((t) => t !== 'auto').map((t) => {
    const count = chord ? voicingLabVariantsFor(chord.rootPc, chord.quality, t).length : 0;
    return {
      id: t,
      label: TECHNIQUE_LABELS[t] || t,
      count,
      playable: count > 0,
    };
  });
}

/**
 * Techniques inapplicables à un accord donné : celles pour lesquelles
 * VoicingLab ne publie aucun voicing pour cette racine et cette qualité.
 * @param {string} chordSymbol
 * @param {string} [mode='chord']
 * @returns {string[]} techniques à désactiver
 */
export function unavailableTechniquesFor(chordSymbol, mode = 'chord') {
  const allowed = mode === 'chord' ? TECHNIQUES : MOVEMENT_TECHNIQUES;
  const out = TECHNIQUES.filter((t) => !allowed.includes(t));
  const available = new Set(getAvailableTechniques(chordSymbol).filter((c) => c.playable).map((c) => c.id));
  for (const technique of allowed) {
    if (technique !== 'auto' && !available.has(technique)) out.push(technique);
  }
  return out;
}

/** Noms des mouvements proposables dans le sélecteur du mode mouvement. */
export function listMovementNames() {
  return movementsLibrary.movements.map((m) => m.name);
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function pick(array) {
  return array[randomInt(0, array.length - 1)];
}

function formatNoteNameWithOctave(midi) {
  const pcName = noteName(midi);
  const octave = Math.floor(midi / 12) - 1;
  return `${pcName}${octave}`;
}

// Qualités proposées en mode Accord cible, par famille : 39 publiées par
// VoicingLab + 9 dérivées. Source unique du menu « Qualité » et du navigateur
// d'accords par note du dessus.
export const TARGET_QUALITY_GROUPS = [
  { id: 'major', label: 'Majeurs', qualities: ['6', '6/9', 'add9', 'add11', '6add11', 'maj7', 'maj9', 'maj11', 'maj13', 'maj7#11', 'maj13#11', 'maj7#5'] },
  { id: 'minor', label: 'Mineurs', qualities: ['m6', 'm6/9', 'madd9', 'm7', 'm9', 'm11', 'm13', 'm7#11', 'mMaj7', 'mMaj9'] },
  { id: 'dominant', label: 'Dominantes', qualities: ['7', '9', '11', '13', '13#11', '7#11', '7b9', '7#9', '7b5', '7#5', '7b13', '7#9b13', '7b5b9', '7#5#9', '7alt'] },
  { id: 'sus', label: 'Suspendus', qualities: ['sus2', 'sus4', '5', '7sus2', '7sus4', '9sus4', '13sus4'] },
  { id: 'dimaug', label: 'Diminués / augmentés', qualities: ['m7b5', 'dim7', 'aug', 'augMaj7'] },
];

/** Qualité servie par des voicings dérivés (absente de VoicingLab) ? */
export { isDerivedQuality };

/** Voicings servis par l'Exercice pour une technique (registre et main gauche des clusters appliqués). */
export { voicingLabVariantsFor as exerciseVoicingsFor };

// Recherche par note du dessus (mode Accord cible). Niveaux exprimés en étoiles,
// calculées sur les notes jouées (main gauche du style comprise).
export const TOP_NOTE_LEVELS = {
  all: { label: 'Tous niveaux', min: 1, max: 5 },
  // [Claude] — 2026-09-25 — Recalés sur les étoiles calculées (une main seule
  // dépasse rarement ★3 : les ★4–5 viennent de la main gauche ajoutée).
  simple: { label: 'Simple (★1)', min: 1, max: 1 },
  intermediate: { label: 'Intermédiaire (★2)', min: 2, max: 2 },
  advanced: { label: 'Avancé (★3–5)', min: 3, max: 5 },
};

// Les shells n'ont que 2–3 notes à la main gauche : pas de vraie note du dessus.
// Stride : VoicingLab le publie en main gauche seule (basse + accord), même cas.
const TOP_NOTE_EXCLUDED_TECHNIQUES = new Set(['shell', 'two_note_shell', 'stride']);

// Filtres de la recherche par note du dessus : ils trient, ils ne choisissent
// pas. 'all' = pas de filtre. Les mêmes filtres servent à la carte et au
// navigateur, pour que l'index d'un voicing soit le même des deux côtés.
export const TOP_NOTE_FILTERS = {
  hands: ['all', 'one', 'two'],
  technique: ['all', ...TECHNIQUES.filter((t) => t !== 'auto' && !TOP_NOTE_EXCLUDED_TECHNIQUES.has(t))],
  // Navigateur seulement (la carte a déjà son accord) : fondamentale de l'accord.
  chordRoot: ['all', ...Array.from({ length: 12 }, (_, i) => String(i))],
  // Tonalité majeure : voicings dont toutes les notes sont dans sa gamme.
  key: ['all', ...Array.from({ length: 12 }, (_, i) => String(i))],
};

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];

/**
 * Notes qui définissent la qualité (demi-tons depuis la fondamentale) :
 * fondamentale, tierce (sauf sus, 11, power chord), quinte (juste ou altérée),
 * septième ou sixte. Les couleurs (9, 11, 13, altérations) n'en font pas partie.
 * La quinte juste compte même si le voicing l'omet : Bm11 n'est pas en Do.
 */
export function chordCoreIntervals(quality) {
  const q = quality || '';
  const out = [0];
  const minor = /^m(?!aj)/.test(q) || q.startsWith('dim');
  if (!q.includes('sus') && q !== '5' && q !== '11') out.push(minor ? 3 : 4);
  if (q.startsWith('dim') || q.includes('b5')) out.push(6);
  else if (q.startsWith('aug') || q.includes('#5')) out.push(8);
  else if (!q.includes('alt')) out.push(7);
  if (/maj/i.test(q.replace(/^m(?=Maj)/, ''))) {
    if (/7|9|11|13/.test(q)) out.push(11);
  } else if (q === 'dim7') out.push(9);
  else if (/^m?6/.test(q)) out.push(9);
  else if (/7|9|11|13/.test(q) && !q.includes('add')) out.push(10);
  return out;
}

/** Vrai si le voicing passe les filtres (mains, tonalité). */
function passesTopNoteFilters(v, rootPc, quality, { hands = 'all', key = 'all' } = {}) {
  const all = [...v.lh, ...v.rh];
  if (key !== 'all') {
    // Voicing par voicing : un cluster ♯11/♭13 de G13 sort de Do majeur, pas G13 entier.
    // L'accord lui-même (fondamentale, tierce, septième) doit aussi être dans la
    // gamme : un Ebmaj7#11 sans fondamentale dont les notes jouées tombent en Do reste exclu.
    const scale = new Set(MAJOR_SCALE.map((d) => (Number(key) + d) % 12));
    const core = chordCoreIntervals(quality).map((i) => (rootPc + i) % 12);
    if (!core.every((pc) => scale.has(pc))) return false;
    if (!all.every((n) => scale.has(((n % 12) + 12) % 12))) return false;
  }
  if (hands !== 'all' && (v.lh.length > 0 && v.rh.length > 0 ? 'two' : 'one') !== hands) return false;
  return true;
}


/**
 * Voicings (VoicingLab réels et dérivés) d'un accord dont la note la plus haute
 * est `topPc`, quelle que soit son octave : aucune note du voicing ne dépasse
 * la note cible. Triés du plus simple au plus complexe ; un doublon exact
 * (mêmes notes ET même répartition des mains) n'est gardé qu'une fois.
 *
 * @param {number} rootPc
 * @param {string} quality
 * @param {number} topPc - pitch class de la note du dessus (0–11)
 * @param {{ level?: keyof TOP_NOTE_LEVELS, technique?: string, hands?: string, key?: string, leftHandStyle?: string }} [options]
 *   technique : 'auto' ou 'all' = toutes les techniques, sinon uniquement celle-ci ;
 *   hands / key : voir TOP_NOTE_FILTERS ; leftHandStyle : main gauche du style,
 *   comptée dans les étoiles (comme sur la carte)
 */
export function findVoicingsByTopNote(rootPc, quality, topPc, { level = 'all', technique = 'auto', leftHandStyle = 'none', ...filters } = {}) {
  const range = TOP_NOTE_LEVELS[level] || TOP_NOTE_LEVELS.all;
  const anyTechnique = technique === 'auto' || technique === 'all';
  const techniques = (anyTechnique ? TECHNIQUES.filter((t) => t !== 'auto') : [technique])
    .filter((t) => !TOP_NOTE_EXCLUDED_TECHNIQUES.has(t));
  const seen = new Set();
  const out = [];
  for (const t of techniques) {
    for (const v of voicingLabVariantsFor(rootPc, quality, t)) {
      const notes = [...v.lh, ...v.rh].sort((a, b) => a - b);
      const top = notes[notes.length - 1];
      if (((top % 12) + 12) % 12 !== topPc) continue;
      const difficulty = displayedStars(rootPc, quality, v, t, leftHandStyle);
      if (difficulty < range.min || difficulty > range.max) continue;
      if (!passesTopNoteFilters(v, rootPc, quality, filters)) continue;
      // Mêmes notes mais mains différentes (ex. Spread F3 | C4 E4 A4 et Open
      // F3 C4 | E4 A4) = deux façons de jouer : on garde les deux.
      const key = `${v.lh.join(',')}|${v.rh.join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...v, technique: t, difficulty, topMidi: top });
    }
  }
  return out.sort((a, b) => a.difficulty - b.difficulty
    || TECHNIQUES.indexOf(a.technique) - TECHNIQUES.indexOf(b.technique));
}

const TECHNIQUE_SHORT_LABELS = {
  rootless: 'Rootless', close: 'Close', fourway_close: '4-way', drop2: 'Drop 2', drop3: 'Drop 3',
  drop2_4: 'Drop 2-4', spread: 'Spread', open: 'Open', block: 'Block', quartal: 'Quartal',
  so_what: 'So What', upper_structure: 'Upper str.', cluster: 'Cluster', stride: 'Stride',
};

/**
 * Recherche inversée : tous les accords (12 racines × qualités de
 * TARGET_QUALITY_GROUPS) qui ont au moins un voicing avec `topPc` au sommet.
 * `index` de chaque voicing = sa position dans findVoicingsByTopNote pour cet
 * accord (même niveau, même technique), donc sélectionnable directement.
 *
 * @param {number} topPc
 * @param {{ level?: string, technique?: string }} [options]
 * @returns {{group: string, groupLabel: string, rootPc: number, quality: string, name: string, derived: boolean,
 *   voicings: {index: number, technique: string, shortLabel: string, difficulty: number, derived: boolean, description: string}[]}[]}
 */
export function findChordsByTopNote(topPc, { chordRoot = 'all', ...options } = {}) {
  const out = [];
  for (const group of TARGET_QUALITY_GROUPS) {
    for (const quality of group.qualities) {
      for (let rootPc = 0; rootPc < 12; rootPc += 1) {
        if (chordRoot !== 'all' && rootPc !== Number(chordRoot)) continue;
        const found = findVoicingsByTopNote(rootPc, quality, topPc, options);
        if (found.length === 0) continue;
        out.push({
          group: group.id,
          groupLabel: group.label,
          rootPc,
          quality,
          name: `${formatPc(rootPc, false)}${quality}`,
          derived: isDerivedQuality(quality),
          voicings: found.map((v, index) => ({
            index,
            technique: v.technique,
            shortLabel: TECHNIQUE_SHORT_LABELS[v.technique] || v.technique,
            difficulty: v.difficulty,
            derived: v.derived,
            description: describeVariant(v.technique, v),
          })),
        });
      }
    }
  }
  return out;
}

// [Claude] — 2026-11-08 — Narcisse : « je ne veux plus voir que des accords
// avec comme voicing la main droite et pas de main gauche. Il faut qu'il y
// ait les deux », y compris en piochant au hasard.
//
// Mesuré sur tout le référentiel (576 accords jouables × 16 techniques) :
// cinq familles ne produisent JAMAIS deux mains — shell (134 variantes),
// two_note_shell (204) et rootless (804) sont main gauche seule ;
// fourway_close (612) est main droite seule ; stride (797) est main gauche
// seule (sa basse se joue à part). close est main droite seule à 924
// variantes sur 1044. Les dix autres familles sont TOUJOURS à deux mains.
//
// Ces six familles restent sélectionnables à la main (décision de Narcisse :
// ce sont des techniques légitimes, pas des défauts) mais ne sont plus
// proposées d'elles-mêmes. Un premier correctif n'avait retiré de l'Auto que
// les familles main DROITE seule (close, fourway_close) en laissant les
// familles main GAUCHE seule : l'Auto tombait alors sur Shell, le même
// défaut en miroir — et aucune doublure ne pouvait s'y appliquer, d'où
// quatre réglages de doublure au résultat identique (Narcisse, sur un F7).
//
// Ordre : d'abord la basse à gauche et l'accord à droite (spread, open), la
// forme à deux mains la plus simple, puis les drops, puis les couleurs.
const SINGLE_HAND_TECHNIQUES = new Set([
  'shell', 'two_note_shell', 'rootless', 'close', 'fourway_close', 'stride',
]);
// [Claude] — 2026-11-08 — Deux recherches contournent l'ordre de l'Auto en
// énumérant TOUTES les techniques : la note du dessus imposée (conduite des
// voix d'un mouvement) et les accords de passage. Elles ramenaient un close
// main droite seule sur des m6, malgré les familles à deux mains disponibles.
// Pénalité de dernier recours, volontairement hors d'échelle devant les coûts
// réels (quelques dizaines de demi-tons) : une famille à une seule main n'est
// retenue que s'il n'existe AUCUN candidat à deux mains, jamais pour un gain
// de conduite des voix.
const SINGLE_HAND_PENALTY = 1000;
const AUTO_ORDER = ['spread', 'open', 'drop2', 'drop3', 'drop2_4', 'block', 'upper_structure', 'quartal', 'so_what', 'cluster'];
const AUTO_ORDER_BEGINNER = ['spread', 'open', 'drop2', 'block'];

/**
 * Libellé lisible d'une variante (note droppée, triade d'upper structure…),
 * avec le registre quand il a été abaissé (withPlayableRegister).
 */
// [Claude] — 2026-09-24 — Rien sur la provenance à l'écran (Narcisse : « nous on
// le sait mais les users n'ont pas besoin de savoir ça ») : ni source, ni voicing
// dérivé, reconstruit, déplacé d'octave ou main gauche ajoutée. Ces informations
// restent dans le voicing (derived, rebuilt, octaveShift, addedLH) pour le code.
function describeVariant(technique, v) {
  return variantShape(technique, v);
}

function variantShape(technique, v) {
  const lh = v.lh.map((n) => formatNoteNameWithOctave(n)).join(' ');
  const rhNames = v.rh.map((n) => formatNoteNameWithOctave(n)).join(' ');
  const intervals = v.intervals.split(' ');
  switch (technique) {
    case 'drop2':
    case 'drop3':
    case 'drop2_4':
      return `Voix descendue${v.lh.length > 1 ? 's' : ''} : ${lh} (${intervals.slice(0, v.lh.length).join(', ')})`;
    case 'upper_structure': {
      const triad = triadName(v.rh);
      return triad ? `Triade ${triad} sur ${lh}` : `${rhNames} sur ${lh}`;
    }
    case 'cluster':
      return v.addedLH ? `Cluster ${rhNames} sur ${lh}` : `Cluster ${rhNames}`;
    case 'rootless':
      return v.familyId === 'rootlessB' ? 'Type B (départ sur la 7e)' : 'Type A (départ sur la tierce)';
    default: {
      // Du grave à l'aigu : « basse » serait faux pour un voicing sans main gauche.
      const all = [...v.lh, ...v.rh];
      return `De ${formatNoteNameWithOctave(all[0])} à ${formatNoteNameWithOctave(all[all.length - 1])} · ${intervals.join(' ')}`;
    }
  }
}

/** Nom de la triade formée par 3 notes (Db, Ebm, E°, Ab+), ou null. */
function triadName(notes) {
  if (notes.length !== 3) return null;
  const pcs = [...new Set(notes.map((n) => ((n % 12) + 12) % 12))];
  const kinds = [[4, 7, ''], [3, 7, 'm'], [3, 6, '°'], [4, 8, '+']];
  for (const root of pcs) {
    const set = new Set(pcs.map((pc) => (pc - root + 12) % 12));
    const kind = kinds.find(([t, f]) => set.has(t) && set.has(f));
    if (kind && set.size === 3) return `${formatPc(root, false)}${kind[2]}`;
  }
  return null;
}

/**
 * Choisit un voicing réel VoicingLab pour l'accord. En mode 'auto', on prend la
 * première technique disponible dans l'ordre pédagogique ; sinon la technique
 * demandée, puis les autres si VoicingLab ne la publie pas pour cet accord.
 * `variant` sélectionne l'un des voicings publiés (modulo leur nombre).
 *
 * @param {number} rootPc
 * @param {string} quality
 * @param {string} technique - 'auto' | technique de TECHNIQUES
 * @param {number} [variant]
 * @param {number|null} [difficulty] - difficulté Progression/Mouvement (null en mode Accord)
 * @param {{pc: number, level: string}|null} [topNote] - recherche par note du dessus
 * @returns {{voicing: object|null, technique: string}}
 */
function buildPlayableVoicing(rootPc, quality, technique, variant = 0, difficulty = null, topNote = null) {
  if (topNote) return buildTopNoteVoicing(rootPc, quality, technique, variant, topNote);
  const resolved = resolveVariants(rootPc, quality, technique, difficulty);
  if (!resolved) return { voicing: null, technique };
  const { technique: t, variants } = resolved;
  const index = ((variant % variants.length) + variants.length) % variants.length;
  return { voicing: voicingFromVariant(t, variants[index], index, variants.length), technique: t };
}

/**
 * Technique réellement jouée et ses variantes : la technique demandée, sinon
 * (Auto ou indisponible) la première disponible dans l'ordre pédagogique.
 * @returns {{technique: string, variants: object[]}|null}
 */
function resolveVariants(rootPc, quality, technique, difficulty = null) {
  const autoOrder = difficulty === 1 ? AUTO_ORDER_BEGINNER : AUTO_ORDER;
  const first = technique === 'auto' ? autoOrder : [technique];
  // [Claude] — 2026-11-08 — Le repli suivait l'ordre de TECHNIQUES, qui
  // commence justement par les familles à une seule main : retirer celles-ci
  // de l'Auto n'aurait rien changé, le repli les reprenait aussitôt. Elles
  // passent en dernier — un accord ne retombe sur une main seule que s'il
  // n'a VRAIMENT aucun voicing à deux mains (mesuré : 48 accords sur 576,
  // tous des sus2 / sus4 / power chords / augmentés, que VoicingLab ne
  // publie qu'en famille à une main).
  const rest = TECHNIQUES.filter((t) => t !== 'auto' && !first.includes(t));
  const order = [
    ...first,
    ...rest.filter((t) => !SINGLE_HAND_TECHNIQUES.has(t)),
    ...rest.filter((t) => SINGLE_HAND_TECHNIQUES.has(t)),
  ];
  for (const t of order) {
    const variants = voicingLabVariantsFor(rootPc, quality, t);
    if (variants.length > 0) return { technique: t, variants };
  }
  return null;
}

/** Voicing de l'Exercice pour la variante `index` (sur `count`) de la technique `t`. */
function voicingFromVariant(t, v, index, count) {
  return {
    leftHand: [...v.lh],
    rightHand: [...v.rh],
    technique: t,
    familyId: v.familyId,
    difficulty: Math.min(5, Math.max(1, v.difficulty)),
    register: '',
    isPlayable: true,
    diagnostics: [],
    fallback: false,
    source: 'voicinglab',
    voicingLabSymbol: v.symbol,
    variantIndex: index,
    variantCount: count,
    variantLabel: describeVariant(t, v),
    derived: v.derived,
    derivedFrom: v.derivedFrom,
    addedLH: v.addedLH,
    octaveShift: v.octaveShift,
    rebuilt: Boolean(v.rebuilt),
    rebuiltFrom: v.rebuiltFrom,
  };
}

// [Claude] — 2026-09-24 — Voicings enchaînés (Narcisse : la démo et l'exercice
// partagent les mêmes voicings ; « des voicings adaptés en fonction des
// mouvements »). Dans une grille, chaque accord prend, parmi les variantes de sa
// technique (à l'octave près), celle qui bouge le moins depuis l'accord
// précédent, la voix du dessus comptant double. Le premier accord prend la
// variante choisie par les flèches ; une variante fixée sur un autre accord
// relance l'enchaînement à partir de lui.

const sortedNotes = (v) => [...v.lh, ...v.rh].sort((a, b) => a - b);

/**
 * Coût d'enchaînement de deux voicings (demi-tons) : chaque note va vers la
 * plus proche de l'autre accord (dans les deux sens, moyenne), plus le
 * mouvement de la voix du dessus.
 * @param {number[]} from
 * @param {number[]} to
 */
export function voiceLeadingCost(from, to) {
  if (!from?.length || !to?.length) return 0;
  const nearest = (n, list) => Math.min(...list.map((m) => Math.abs(m - n)));
  const spread = (to.reduce((sum, n) => sum + nearest(n, from), 0) + from.reduce((sum, n) => sum + nearest(n, to), 0)) / 2;
  return spread + Math.abs(Math.max(...to) - Math.max(...from));
}

/**
 * Registre admis pour un voicing déplacé d'octave dans un enchaînement : mêmes
 * règles que le placement (withPlayableRegister) — milieu, dessus sous Sol5 (Do6
 * pour les familles à mélodie), close de main droite au-dessus de Fa3, basse
 * d'un Spread / Open au plus Sol3, mains jouables, limites graves de Levine.
 */
function chainRegisterOk(v) {
  const all = sortedNotes(v);
  const low = all[0];
  const top = all[all.length - 1];
  if (low < 28) return false;
  const ceiling = REGISTER_CEILINGS[v.familyId] ?? DEFAULT_REGISTER_CEILING;
  const midpoint = (low + top) / 2;
  if (midpoint > ceiling || midpoint < ceiling - 19) return false;
  if (top > (MELODY_FAMILIES.has(v.familyId) ? MELODY_TOP_CEILING : TOP_CEILING)) return false;
  if (RIGHT_HAND_FAMILIES.has(v.familyId) && v.lh.length === 0 && low < RIGHT_HAND_FLOOR) return false;
  if (BASS_FAMILIES.has(v.familyId) && low > BASS_CEILING + 3) return false;
  return isHandPlayable(v) && respectsLowIntervalLimits(all, { skipBass: v.familyId === 'stride' });
}

const shiftVariant = (v, shift) => ({
  ...v,
  lh: v.lh.map((n) => n + shift),
  rh: v.rh.map((n) => n + shift),
  addedLH: v.addedLH?.map((n) => n + shift),
  octaveShift: (v.octaveShift || 0) + shift,
});

// [Claude] — 2026-09-24 — Voice leading de l'utilisateur (Narcisse : « sur le do,
// il faut tel voice leading (si, ré…) ») : une note du dessus imposée par accord.
// On la cherche d'abord dans la technique jouée (à l'octave près), puis dans les
// autres techniques ; faute de voicing, l'accord s'enchaîne normalement et
// l'écran le signale (`topMissed`).

// Techniques qui colorent l'accord (tensions en plus du nom) : dernier recours
// pour porter une mélodie (G7 en upper structure = G7#9).
const COLOR_TECHNIQUES = new Set(['upper_structure', 'cluster', 'quartal', 'so_what', 'stride']);

/**
 * Voicings d'un accord ayant `topPc` au sommet, toutes techniques (à l'octave
 * près), avec une pénalité qui garde la mélodie dans son registre : technique
 * différente de celle jouée (+3, +6 pour une technique de couleur), dessus sous
 * Mi4 (une mélodie ne se chante pas dans la main gauche : Cmaj7 en shell
 * C3 E3 B3) ou au-dessus de La5, voicing de moins de trois notes (+4).
 * @returns {{technique: string, count: number, variant: object, index: number, shift: number, penalty: number}[]}
 */
function topNoteCandidates(chord, technique, difficulty, topPc) {
  const resolved = resolveVariants(chord.rootPc, chord.quality, technique, difficulty);
  const out = [];
  for (const t of TECHNIQUES) {
    if (t === 'auto') continue;
    const variants = t === resolved?.technique ? resolved.variants : voicingLabVariantsFor(chord.rootPc, chord.quality, t);
    variants.forEach((v, index) => {
      for (const shift of [0, -12, 12]) {
        const candidate = shift ? shiftVariant(v, shift) : v;
        if (shift && !chainRegisterOk(candidate)) continue;
        const notes = sortedNotes(candidate);
        const top = notes[notes.length - 1];
        if (pcRelativeTo(top, 0) !== topPc) continue;
        const penalty = (t === resolved?.technique ? 0 : (COLOR_TECHNIQUES.has(t) ? 6 : 3))
          + Math.max(0, 64 - top) + Math.max(0, top - 81)
          + (notes.length < 3 ? 4 : 0)
          + (shift ? 0.5 : 0)
          + (candidate.lh.length === 0 || candidate.rh.length === 0 ? SINGLE_HAND_PENALTY : 0);
        out.push({ technique: t, count: variants.length, variant: candidate, index, shift, penalty });
      }
    });
  }
  return out;
}

// Degré d'une note dans l'accord, pour les menus (« 9 », « b13 », « #11 »…).
const DEGREE_NAMES = {
  '1P': '1', '9m': 'b9', '9M': '9', '3m': 'b3', '9A': '#9', '3M': '3', '11P': '11', '4P': '4',
  '5d': 'b5', '11A': '#11', '5P': '5', '13m': 'b13', '5A': '#5', '6M': '6', '13M': '13', '7m': 'b7', '7M': '7',
};

/** Degré lisible d'un intervalle dans la qualité (« 9 », « b7 », « #11 »). */
export function degreeName(interval, quality) {
  const relative = ((interval % 12) + 12) % 12;
  if (quality === 'dim7' && relative === 9) return 'bb7';
  if (/^dim/.test(quality || '') && relative === 6) return 'b5';
  return DEGREE_NAMES[intervalLabel(relative, quality)] || String(interval);
}

const TONE_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const TONE_LETTER_PCS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/**
 * Nom d'une note de l'accord écrite sur son degré : la 7e de Bbmaj7 est A (pas
 * B), la b7 de G7 est F, la #9 de C7#9 est D#. `rootName` = fondamentale écrite
 * (« Bb », « F# »).
 */
export function spellChordTone(rootName, interval, quality) {
  const match = /^([A-G])([#b]*)/.exec(String(rootName || ''));
  const i = ((interval % 12) + 12) % 12;
  if (!match) return formatPc(i, false);
  const rootPc = (TONE_LETTER_PCS[match[1]] + [...match[2]].reduce((acc, c) => acc + (c === '#' ? 1 : -1), 0) + 12) % 12;
  const number = Number(degreeName(i, quality).replace(/[#b]/g, ''));
  const target = (rootPc + i) % 12;
  if (!number) return formatPc(target, false);
  const letter = TONE_LETTERS[(TONE_LETTERS.indexOf(match[1]) + number - 1) % 7];
  let accidental = (((target - TONE_LETTER_PCS[letter]) % 12) + 12) % 12;
  if (accidental > 6) accidental -= 12;
  if (Math.abs(accidental) > 2) return formatPc(target, false);
  return `${letter}${accidental > 0 ? '#'.repeat(accidental) : 'b'.repeat(-accidental)}`;
}

/**
 * Notes possibles au dessus d'un accord (voice leading) : ses notes, du grave à
 * l'aigu de l'accord, avec `available` = au moins un voicing (toute technique)
 * l'a au sommet.
 * @returns {{interval: number, pc: number, degree: string, available: boolean}[]}
 */
export function topNoteChoices(rootPc, quality) {
  const tops = new Set();
  for (const t of TECHNIQUES) {
    if (t === 'auto') continue;
    for (const v of voicingLabVariantsFor(rootPc, quality, t)) {
      tops.add(pcRelativeTo(Math.max(...v.lh, ...v.rh), rootPc));
    }
  }
  return [...chordToneIntervals(quality)].sort((a, b) => a - b).map((interval) => ({
    interval,
    pc: (rootPc + interval) % 12,
    degree: degreeName(interval, quality),
    available: tops.has(interval),
  }));
}

/**
 * Voicings d'un accord de passage quand la technique jouée ne le publie pas
 * (7b9 en Drop 2, diminué en Rootless…) : toutes les techniques qui l'ont, à
 * l'octave près ; les techniques de couleur en dernier recours. L'enchaînement
 * garde celle qui bouge le moins entre les deux accords principaux.
 */
function passingCandidates(chord) {
  const out = [];
  for (const t of TECHNIQUES) {
    if (t === 'auto') continue;
    const variants = voicingLabVariantsFor(chord.rootPc, chord.quality, t);
    const penalty = COLOR_TECHNIQUES.has(t) ? 4 : 1;
    variants.forEach((v, index) => {
      for (const shift of [0, -12, 12]) {
        const candidate = shift ? shiftVariant(v, shift) : v;
        if (shift && !chainRegisterOk(candidate)) continue;
        const oneHand = candidate.lh.length === 0 || candidate.rh.length === 0;
        out.push({ technique: t, count: variants.length, variant: candidate, index, penalty: penalty + (shift ? 0.5 : 0) + (oneHand ? SINGLE_HAND_PENALTY : 0) });
      }
    });
  }
  return out;
}

/**
 * Voicings enchaînés d'une suite d'accords.
 * @param {{rootPc: number, quality: string}[]} chords
 * @param {string} technique
 * @param {number|null} difficulty
 * @param {Record<number, number|{technique: string, index: number}>} anchors - rang de l'accord → variante
 *   imposée (dans la technique jouée, ou { technique, index } pour un accord de passage)
 * @param {Record<number, number>} [tops] - rang de l'accord → note du dessus imposée (classe de hauteur)
 * @param {Set<number>} [passing] - rangs des accords de passage : si la technique jouée ne les publie
 *   pas, ils prennent la technique qui s'enchaîne le mieux (voir passingCandidates)
 * @returns {({technique: string, variant: object, index: number, count: number, topMissed?: boolean}|null)[]}
 */
export function chainVoicings(chords, technique, difficulty = null, anchors = {}, tops = {}, passing = new Set()) {
  let previous = null;
  return chords.map((chord, i) => {
    // Variante d'un passage fixée par les flèches : sa technique et son rang.
    const pinned = anchors[i] != null && typeof anchors[i] === 'object' ? anchors[i] : null;
    const pinnedVariants = pinned ? voicingLabVariantsFor(chord.rootPc, chord.quality, pinned.technique) : [];
    const resolved = pinnedVariants.length
      ? { technique: pinned.technique, variants: pinnedVariants }
      : resolveVariants(chord.rootPc, chord.quality, technique, difficulty);
    if (!resolved) return null;
    // Passage absent de la technique jouée (hors Auto) : la technique qui s'enchaîne le mieux.
    const fallback = passing.has(i) && !pinned && technique !== 'auto' && resolved.technique !== technique && tops[i] == null;
    if (fallback) {
      let best = null;
      for (const c of passingCandidates(chord)) {
        const cost = (previous ? voiceLeadingCost(previous, sortedNotes(c.variant)) : 0) + c.penalty;
        if (!best || cost < best.cost) best = { ...c, cost };
      }
      if (best) {
        previous = sortedNotes(best.variant);
        return { technique: best.technique, variant: best.variant, index: best.index, count: best.count };
      }
    }
    if (tops[i] != null) {
      let best = null;
      for (const c of topNoteCandidates(chord, technique, difficulty, tops[i])) {
        // Le moins de mouvement depuis l'accord précédent, mélodie dans son registre.
        const cost = (previous ? voiceLeadingCost(previous, sortedNotes(c.variant)) : 0) + c.penalty;
        if (!best || cost < best.cost) best = { ...c, cost };
      }
      if (best) {
        previous = sortedNotes(best.variant);
        return { technique: best.technique, variant: best.variant, index: best.index, count: best.count };
      }
    }
    const { technique: t, variants } = resolved;
    const count = variants.length;
    const anchorIndex = pinned ? pinned.index : anchors[i];
    const anchor = anchorIndex != null ? ((anchorIndex % count) + count) % count : (previous ? null : 0);
    let best = null;
    variants.forEach((v, index) => {
      if (anchor != null && index !== anchor) return;
      for (const shift of previous ? [0, -12, 12] : [0]) {
        const candidate = shift ? shiftVariant(v, shift) : v;
        if (shift && !chainRegisterOk(candidate)) continue;
        // Léger avantage au registre d'origine à coût égal.
        const cost = previous ? voiceLeadingCost(previous, sortedNotes(candidate)) + (shift ? 0.5 : 0) : 0;
        if (!best || cost < best.cost) best = { variant: candidate, index, cost };
      }
    });
    previous = sortedNotes(best.variant);
    return { technique: t, variant: best.variant, index: best.index, count, ...(tops[i] != null ? { topMissed: true } : {}) };
  });
}

/**
 * Variante « note du dessus » : `variant` parcourt les suggestions de
 * findVoicingsByTopNote (toutes techniques confondues, du plus simple au plus
 * complexe). La liste résumée est jointe au voicing pour l'affichage.
 */
function buildTopNoteVoicing(rootPc, quality, technique, variant, topNote) {
  // La technique cliquée sur la carte ne filtre pas la recherche en silence
  // (bug : Block seul → 0 en Simple/Intermédiaire) ; seul le filtre Technique,
  // choisi explicitement, la restreint.
  const { pc, ...options } = topNote;
  let suggestions = findVoicingsByTopNote(rootPc, quality, pc, options);
  // [Claude] — 2026-09-25 — Niveau sans voicing pour cet accord (les étoiles se
  // calculent maintenant sur les notes : un C6 n'a pas de voicing « Avancé ») :
  // les voicings du niveau le plus proche plutôt qu'une carte vide.
  const range = TOP_NOTE_LEVELS[options.level];
  if (suggestions.length === 0 && range && options.level !== 'all') {
    const distance = (d) => (d < range.min ? range.min - d : d > range.max ? d - range.max : 0);
    const all = findVoicingsByTopNote(rootPc, quality, pc, { ...options, level: 'all' });
    const nearest = Math.min(...all.map((v) => distance(v.difficulty)));
    suggestions = all.filter((v) => distance(v.difficulty) === nearest);
  }
  if (suggestions.length === 0) return { voicing: null, technique };
  const index = ((variant % suggestions.length) + suggestions.length) % suggestions.length;
  const v = suggestions[index];
  const voicing = {
    leftHand: [...v.lh],
    rightHand: [...v.rh],
    technique: v.technique,
    familyId: v.familyId,
    difficulty: v.difficulty,
    register: '',
    isPlayable: true,
    diagnostics: [],
    fallback: false,
    source: 'voicinglab',
    voicingLabSymbol: v.symbol,
    variantIndex: index,
    variantCount: suggestions.length,
    variantLabel: describeVariant(v.technique, v),
    derived: v.derived,
    derivedFrom: v.derivedFrom,
    addedLH: v.addedLH,
    octaveShift: v.octaveShift,
    rebuilt: Boolean(v.rebuilt),
    rebuiltFrom: v.rebuiltFrom,
    topNote: { pc: topNote.pc, level: topNote.level, midi: v.topMidi },
    topNoteSuggestions: suggestions.map((s) => ({
      technique: s.technique,
      label: TECHNIQUE_LABELS[s.technique] || s.technique,
      difficulty: s.difficulty,
      noteCount: new Set([...(s.lh || []), ...(s.rh || [])]).size,
      derived: s.derived,
      description: describeVariant(s.technique, s),
    })),
  };
  return { voicing, technique: v.technique };
}

/**
 * Construit la cible complète d'un accord : nom, rootPc, symbol (qualité),
 * notes fusionnées LH+RH pour la détection/affichage, et le voicing complet.
 * Retourne null si VoicingLab ne publie aucun voicing pour cet accord.
 *
 * @param {number} rootPc
 * @param {string} symbol - qualité seule, ex. 'm7'
 * @param {string} technique
 * @param {number} [variant]
 * @param {number|null} [difficulty]
 * @param {{pc: number, level: string}|null} [topNote]
 * @param {string} [doubling] - doublures d'octave : 'none' | 'bass' | 'melody' | 'full'
 * @returns {object|null}
 */
function buildChordTarget(rootPc, symbol, technique, variant = 0, difficulty = null, topNote = null, doubling = 'none', leftHandStyle = 'none') {
  // [Claude] — 2026-09-25 — Les étoiles des voicings proposés comptent la main gauche du style.
  const search = topNote ? { ...topNote, leftHandStyle } : null;
  const { voicing, technique: usedTechnique } = buildPlayableVoicing(rootPc, symbol, technique, variant, difficulty, search);
  if (!voicing) return null;
  return targetFromVoicing(rootPc, symbol, voicing, usedTechnique, doubling, leftHandStyle);
}

// [Claude] — 2026-09-24 — Option « Main gauche » (Narcisse : la main gauche que
// la démo gospel ajoutait lui plaisait, mais elle disparaissait du favori ; « une
// option avec seulement la main droite, une option avec la main gauche […]
// déclinée en fonction du style »). La main gauche du style fait partie du
// voicing de la carte : affichée, jouée par « Écouter » et la démo, gardée par
// les favoris. `styleAdded` = notes ajoutées au voicing de base (en couleur).
// [Claude] — 2026-10-13 — Noms généralistes (Narcisse : « Gospel / worship », « Ballade », « Comping swing »
// étaient trop spécifiques ; l'application ne vise pas que le jazz et le gospel). Les identifiants
// internes (gospel, ballade, swing) ne changent pas : favoris et réglages gardés restent valables.
export const LEFT_HAND_LABELS = { gospel: 'Posé', ballade: 'Arpégé', swing: 'Rythmé' };

function withLeftHandStyle(rootPc, symbol, voicing, usedTechnique, leftHandStyle) {
  if (!LEFT_HAND_STYLES.includes(leftHandStyle)) return;
  const styled = styleLeftHand({
    rootPc,
    symbol,
    voicing: { leftHand: voicing.leftHand, rightHand: voicing.rightHand, technique: usedTechnique, familyId: voicing.familyId },
  }, leftHandStyle);
  if (!styled) return;
  Object.assign(voicing, {
    leftHand: styled.lh,
    rightHand: styled.rh,
    styleAdded: styled.added,
    styleMovedToRight: styled.movedToRight,
    baseHasLeftHand: (voicing.leftHand || []).length > 0,
    leftHandStyle,
  });
}

/** Cible d'un accord à partir de son voicing (doublures, puis main gauche du style, ajoutées ensuite). */
function targetFromVoicing(rootPc, symbol, voicing, usedTechnique, doubling = 'none', leftHandStyle = 'none') {
  const rootName = formatPc(rootPc, false);
  const chordSymbol = symbol ? `${rootName}${symbol}` : rootName;
  // Doublures ajoutées après le choix VoicingLab : classes de hauteur et basse
  // inchangées, donc l'accord détecté reste le même.
  if (doubling !== 'none') {
    const { leftHand, rightHand, doubled } = applyDoublings(voicing, rootPc, doubling);
    Object.assign(voicing, { leftHand, rightHand, doubled });
  }
  withLeftHandStyle(rootPc, symbol, voicing, usedTechnique, leftHandStyle);
  const notes = [...voicing.leftHand, ...voicing.rightHand];
  return {
    type: 'chord',
    rootPc,
    symbol,
    name: chordSymbol,
    notes,
    voicing: {
      ...voicing,
      technique: usedTechnique,
    },
  };
}

/** Vrai si le mouvement est en mineur (son accord de degré I est mineur). */
function isMinorMovement(movement) {
  return isMinorProgression(String(movement?.pattern || '').split('-').map((t) => parseMovementToken(t)));
}

/**
 * Jeton de mouvement = degré (1–7, b/# optionnel) puis qualité. Le b/# altère
 * le DEGRÉ : « b5alt » = accord altéré sur bV (Gb7alt en Do), le V altéré
 * s'écrit « 5alt ». Formats : compact (« 7 », « b3maj7 », « 2m7b5 », « 5alt »,
 * « 1mMaj7 ») ou « degré:qualité » quand la qualité commence par un chiffre
 * (« b3:7 » = bIII7 ; « b37 » serait lu degré 37). Même syntaxe que les
 * progressions (parseProgressionToken).
 */
function parseMovementToken(token) {
  return parseProgressionToken(token);
}

/** Réalisation écrite d'un motif : indépendante des recettes de voicings.
 * Une triade de la source n'a pas besoin d'être remplacée par une septième
 * simplement parce que VoicingLab n'en propose pas de variante. */
function writtenMovementChords(movement, keyPc) {
  const minor = isMinorMovement(movement);
  const tokenName = (token) => {
    const p = parseMovementToken(token);
    return p ? `${spellDegreeInKey((keyPc + p.offset) % 12, p.degree, keyPc, minor)}${p.quality}` : '';
  };
  return movement.pattern.split('-').map((token, i) => {
    const parsed = parseMovementToken(token);
    const step = movement.score.steps[i];
    if (!parsed || !step) return null;
    const rootPc = (keyPc + parsed.offset) % 12;
    const voicing = {
      leftHand: step.lh.map((n) => n + keyPc),
      rightHand: step.rh.map((n) => n + keyPc),
      source: movement.provenance?.kind || 'original-study', technique: 'written', familyId: 'written',
      variantIndex: 0, variantCount: 1, variantLabel: 'Motif écrit',
      isPlayable: true, doubled: [], styleAdded: [], derived: false, rebuilt: false,
    };
    return {
      ...targetFromVoicing(rootPc, parsed.quality, voicing, 'written'),
      name: `${spellDegreeInKey(rootPc, parsed.degree, keyPc, minor)}${parsed.quality}`,
      quality: parsed.quality, token, degree: parsed.degree,
      harmonicRole: movement.roles?.[i] || 'structural',
      studyStep: { ...step, keyPc, writtenVoicing: true, preserveTexture: true,
        harmonyName: tokenName(harmonyTokenAt(movement, i)),
        cellName: tokenName(step.cellToken),
        fixedPitches: Boolean(movement.score.fixedPitches), repeatCount: movement.score.repeats || 1,
        practice: movement.score.practice || null, carryAcrossSteps: Boolean(movement.score.carryAcrossSteps) },
      passingChord: null,
    };
  }).filter(Boolean);
}

  /**
   * Accords d'un mouvement dans une tonalité. Un jeton illisible ou un accord
   * sans voicing est omis ; `failures` (facultatif) reçoit alors son nom, pour
   * le signaler à l'écran au lieu de changer de mouvement en silence.
   * [Claude] — 2026-09-24 (nuit) — Accords de passage (tensions seulement) :
   * ceux écrits par le mouvement (`movement.passing`, rang du jeton → jeton),
   * sinon ceux du niveau (planPassingChord), sauf pour une grille perso
   * (`noAutoPassing` : ses passages sont ceux de l'utilisateur). Chacun est
   * rangé sur l'accord qu'il suit (`passingChord`) et s'enchaîne avec ses deux
   * voisins. `passing` = { anchors, tops } des passages, par rang d'accord.
   */
  function buildMovementChords(movement, keyPc, technique, difficulty, anchors = {}, doubling = 'none', failures = null, leftHandStyle = 'none', topIntervals = {}, passing = {}) {
    if (movement.score?.preserveTexture && (movement.score.fixedPitches || (technique === 'auto'
      && Object.keys(anchors).length === 0 && Object.keys(topIntervals).length === 0))) {
      return writtenMovementChords(movement, keyPc);
    }
    const tokens = movement.pattern.split('-');
    const minor = isMinorMovement(movement);
    const parsedTokens = tokens.map((token) => parseMovementToken(token));
    const skeleton = tokens.map((token, tokenIndex) => {
      const parsed = parsedTokens[tokenIndex];
      if (!parsed) {
        failures?.push(`« ${token} » (jeton illisible)`);
        return null;
      }
      // Une dominante qui mène à un accord mineur reste une 7e : ses 9e / 13e
      // naturelles heurteraient l'accord suivant (E13 → Am), et ses tensions
      // (b9, b13) ne se jouent qu'en passage.
      const next = parsedTokens[tokenIndex + 1];
      const beforeMinor = Boolean(next && /^m(?!aj)/.test(next.quality) && isDominantQuality(parsed.quality));
      const quality = movement.preserveQualities || beforeMinor
        ? parsed.quality
        : upgradeQualityForDifficulty(parsed.quality, difficulty);
      const rootPc = (keyPc + parsed.offset) % 12;
      const name = `${spellDegreeInKey(rootPc, parsed.degree, keyPc, minor)}${quality}`;
      if (!resolveVariants(rootPc, quality, technique, difficulty)) {
        failures?.push(name);
        return null;
      }
      return { rootPc, quality, name, token, degree: parsed.degree, tokenIndex };
    }).filter(Boolean);
    // Accords de passage : entre deux accords principaux, jamais après le dernier.
    const written = movement.passing || {};
    let rotation = 0;
    const passingChords = skeleton.map((chord, i) => {
      const next = skeleton[i + 1];
      const token = written[chord.tokenIndex];
      // Après le dernier accord, seul un passage écrit (retour au début d'une grille perso).
      if (!next && !token) return null;
      let planned = null;
      if (token) {
        const parsed = parseMovementToken(token);
        if (parsed) {
          const rootPc = (keyPc + parsed.offset) % 12;
          planned = { rootPc, quality: parsed.quality, name: `${spellDegreeInKey(rootPc, parsed.degree, keyPc, minor)}${parsed.quality}`, kind: 'written', token };
        }
      } else if (!movement.noAutoPassing) {
        planned = planPassingChord(chord, next, difficulty, { rotation, keyPc, minor });
        if (planned) rotation += 1;
      }
      // Un passage sans aucun voicing est simplement omis.
      return planned && resolveVariants(planned.rootPc, planned.quality, technique, difficulty) ? planned : null;
    });
    // Suite jouée : accords principaux et passages intercalés, enchaînés ensemble.
    const sequence = [];
    const mainAt = [];
    const passingAt = [];
    skeleton.forEach((chord, i) => {
      mainAt[i] = sequence.push(chord) - 1;
      if (passingChords[i]) passingAt[i] = sequence.push(passingChords[i]) - 1;
    });
    // Notes du dessus imposées (voice leading) : intervalle depuis la
    // fondamentale, donc transposées avec la tonalité.
    const passingAnchors = passing.anchors || {};
    const passingTops = passing.tops || {};
    const chainAnchors = {};
    const chainTops = {};
    const passingSet = new Set();
    skeleton.forEach((chord, i) => {
      if (anchors[i] != null) chainAnchors[mainAt[i]] = anchors[i];
      if (topIntervals[i] != null) chainTops[mainAt[i]] = (chord.rootPc + topIntervals[i]) % 12;
      if (passingAt[i] == null) return;
      passingSet.add(passingAt[i]);
      if (passingAnchors[i] != null) chainAnchors[passingAt[i]] = passingAnchors[i];
      if (passingTops[i] != null) chainTops[passingAt[i]] = (passingChords[i].rootPc + passingTops[i]) % 12;
    });
    // Voicings enchaînés d'un accord à l'autre (voir chainVoicings).
    const chained = chainVoicings(sequence, technique, difficulty, chainAnchors, chainTops, passingSet);
    const targetAt = (chord, at, topInterval) => {
      const { technique: used, variant, index, count, topMissed } = chained[at];
      const target = targetFromVoicing(chord.rootPc, chord.quality, voicingFromVariant(used, variant, index, count), used, doubling, leftHandStyle);
      return {
        ...target,
        name: chord.name,
        quality: chord.quality,
        topInterval: topInterval ?? null,
        topMissed: Boolean(topMissed),
      };
    };
    return skeleton.map((chord, i) => {
      const p = passingChords[i];
      const writtenStep = movement.score?.steps[chord.tokenIndex];
      let target = targetAt(chord, mainAt[i], topIntervals[i]);
      // Auto = la mise en voix de l'étude, transposée en bloc. Les techniques
      // choisies explicitement restent explorables, sans réécrire l'harmonie.
      const useWritten = writtenStep && technique === 'auto' && !anchors[i]
        && topIntervals[i] == null && doubling === 'none' && leftHandStyle === 'none';
      if (useWritten) {
        const transpose = (notes) => notes.map((n) => n + keyPc);
        const voicing = {
          ...target.voicing,
          leftHand: transpose(writtenStep.lh), rightHand: transpose(writtenStep.rh),
          source: 'original-study', technique: 'written', familyId: 'written',
          variantIndex: 0, variantCount: 1, variantLabel: 'Mise en voix de l’étude',
          derived: false, rebuilt: false, doubled: [], styleAdded: [],
        };
        target = {
          ...targetFromVoicing(chord.rootPc, chord.quality, voicing, 'written'),
          name: chord.name, quality: chord.quality, topInterval: null, topMissed: false,
        };
      }
      return {
        ...target,
        token: chord.token,
        degree: chord.degree,
        harmonicRole: movement.roles?.[i] || 'structural',
        // Même réalisation pour l'aperçu et l'exercice. Les attaques font
        // référence aux mains affichées, sauf les appoggiatures écrites.
        studyStep: writtenStep ? { ...writtenStep, keyPc, writtenVoicing: Boolean(useWritten), preserveTexture: Boolean(movement.score.preserveTexture) } : null,
        passingChord: p ? { ...targetAt(p, passingAt[i], passingTops[i]), passing: true, after: i, kind: p.kind } : null,
      };
    });
  }

// [Claude] — 2026-09-24 — Choix des tonalités du tour (Narcisse : « on ne peut
// pas choisir ses tonalités ») : tonalités retenues, ordre de parcours, départ.
export const KEY_ORDERS = {
  chromatic: { label: 'Chromatique', step: 1 },
  fourths: { label: 'Cycle des quartes', step: 5 },
  fifths: { label: 'Cycle des quintes', step: 7 },
};
const ALL_KEYS = Array.from({ length: 12 }, (_, pc) => pc);

/** Tonalités du tour, dans l'ordre, en partant de `startKey`. */
export function keySequence(startKey, keySet = ALL_KEYS, order = 'chromatic') {
  const step = KEY_ORDERS[order]?.step ?? 1;
  const wanted = new Set(keySet);
  const keys = [];
  for (let i = 0; i < 12; i += 1) {
    const key = (startKey + i * step) % 12;
    if (wanted.has(key)) keys.push(key);
  }
  return keys;
}

// « Ma grille » : accords tapés en symboles, joués comme un mouvement dans les
// tonalités choisies. Les qualités sont gardées telles quelles : c'est
// l'utilisateur qui fixe extensions et altérations (le contexte est le sien).
export const CUSTOM_GRID_NAME = 'Ma grille';
const OFFSET_TOKENS = ['1', 'b2', '2', 'b3', '3', '4', '#4', '5', 'b6', '6', 'b7', '7'];
const MAJOR_TONIC_QUALITY = /^(maj|6|add9)/;
const MINOR_TONIC_QUALITY = /^m(?!aj|7b5)/;

/**
 * Tonalité dans laquelle se lit la grille : le dernier accord s'il est une
 * tonique mineure ; sinon la gamme majeure qui contient le plus de
 * fondamentales, de préférence celle d'un accord de tonique majeur de la grille
 * (Dm7 G7 Cmaj7 et Cmaj7 Am7 Dm7 G7 → Do majeur), puis celle du dernier accord.
 */
function customGridKey(chords) {
  const last = chords[chords.length - 1];
  if (MINOR_TONIC_QUALITY.test(last.symbol)) return { keyPc: last.rootPc, minor: true };
  const inScale = (key) => chords.filter((c) => MAJOR_SCALE.includes((c.rootPc - key + 12) % 12)).length;
  const best = Math.max(...ALL_KEYS.map(inScale));
  const candidates = ALL_KEYS.filter((key) => inScale(key) === best);
  const tonics = chords.filter((c) => MAJOR_TONIC_QUALITY.test(c.symbol)).map((c) => c.rootPc).reverse();
  const keyPc = tonics.find((pc) => candidates.includes(pc))
    ?? (candidates.includes(last.rootPc) ? last.rootPc : candidates[0]);
  return { keyPc, minor: false };
}

/**
 * Accords jouables d'une grille tapée, et ceux qu'on ignore : inconnus, avec
 * basse séparée ou sans aucun voicing (triades : VoicingLab n'en publie pas).
 */
function splitCustomGrid(typed) {
  const playable = (t) => t.symbol != null && isQualityOnVoicingLab(t.symbol, t.rootPc);
  return { chords: typed.filter(playable), ignored: typed.filter((t) => !playable(t)).map((t) => t.name) };
}

const unplayableNames = (names) => `${names.join(', ')} (aucun voicing : accord${names.length > 1 ? 's' : ''} inconnu${names.length > 1 ? 's' : ''}, triade${names.length > 1 ? 's' : ''} ou basse séparée)`;

/**
 * Mouvement construit sur une grille tapée : jetons « degré:qualité » relatifs à
 * sa tonalité de lecture. null si aucun accord n'est jouable.
 * @param {{name: string, rootPc: number|null, symbol: string|null}[]} typed
 */
function customGridMovement(typed, name = null, { keepTensions = false } = {}) {
  // `keepTensions` : chaque accord garde sa mesure, tensions comprises (exemples
  // du Copilote : « Dm7 G7alt Cmaj7 » demandé tel quel).
  const { main, passing, source } = keepTensions ? keepAllMain(typed) : splitGridPassing(typed);
  if (main.length === 0) return null;
  const { keyPc, minor } = customGridKey(main);
  const tokenOf = (c) => `${OFFSET_TOKENS[(c.rootPc - keyPc + 12) % 12]}:${c.symbol}`;
  const pattern = main.map(tokenOf).join('-');
  // Notes du dessus choisies accord par accord (voice leading), rangées sur les
  // accords jouables ; celles des passages sur l'accord qu'ils suivent.
  const topIntervals = {};
  main.forEach((c, i) => {
    if (c.top != null) topIntervals[i] = c.top;
  });
  const passingTokens = {};
  const passingTopIntervals = {};
  Object.entries(passing).forEach(([i, c]) => {
    passingTokens[i] = tokenOf(c);
    if (c.top != null) passingTopIntervals[i] = c.top;
  });
  const names = [];
  main.forEach((c, i) => {
    names.push(c.name);
    if (passing[i]) names.push(`(${passing[i].name})`);
  });
  return {
    id: 'custom-grid',
    name: name || CUSTOM_GRID_NAME,
    category: name ? 'Perso' : 'Ma grille',
    level: 1,
    preserveQualities: true,
    // Les passages d'une grille perso sont ceux de l'utilisateur, aucun n'est ajouté.
    noAutoPassing: true,
    pattern,
    passing: passingTokens,
    writtenKey: keyPc,
    topIntervals,
    passingTopIntervals,
    // Rang de chaque accord dans la grille saisie (note du dessus changée sur la carte).
    gridSource: source,
    description: `${names.join(' → ')} : lue en ${keyLabel(keyPc, minor)}, puis transposée ton par ton, extensions et altérations comprises.`,
  };
}

/** Tous les accords jouables en accords principaux (aucun passage). */
function keepAllMain(typed) {
  const main = [];
  const source = { main: [], passing: {} };
  typed.forEach((c, typedIndex) => {
    if (c.symbol == null || !isQualityOnVoicingLab(c.symbol, c.rootPc)) return;
    main.push(c);
    source.main.push(typedIndex);
  });
  return { main, passing: {}, source };
}

/**
 * Un passage perso est déclaré par l'utilisateur (role: 'passing').
 * La qualité altérée/diminuée ne détermine jamais à elle seule sa fonction.
 * Les grilles anciennes sans rôle explicite gardent tous leurs accords.
 * @returns {{main: object[], passing: Record<number, object>, source: {main: number[], passing: Record<number, number>}}}
 */
function splitGridPassing(typed) {
  const main = [];
  const passing = {};
  const source = { main: [], passing: {} };
  typed.forEach((c, typedIndex) => {
    if (c.symbol == null || !isQualityOnVoicingLab(c.symbol, c.rootPc)) return;
    const last = main.length - 1;
    if (c.role === 'passing' && last >= 0 && passing[last] == null) {
      passing[last] = c;
      source.passing[last] = typedIndex;
      return;
    }
    main.push(c);
    source.main.push(typedIndex);
  });
  return { main, passing, source };
}

/**
 * [Claude] — 2026-09-24 — Vrai si l'Exercice a des voicings pour cet accord
 * (« Dm7 », « G7alt ») : les triades (F, Am) et les accords avec basse (C/E)
 * n'en ont pas et sont écartés d'une grille. Les exemples du Copilote les
 * voicent eux-mêmes (copilot-demo.js).
 * @param {string} name
 */
export function isGridChordPlayable(name) {
  const c = parseTypedChord(String(name || ''));
  return c.symbol != null && isQualityOnVoicingLab(c.symbol, c.rootPc);
}

/**
 * Accords d'une grille : symboles séparés par des espaces (« Dm11 G13 »), ou
 * liste d'accords choisis ({ name, top } : `top` = note du dessus, intervalle
 * depuis la fondamentale, ou null).
 */
function typedGrid(input) {
  if (Array.isArray(input)) {
    return input.filter((c) => c?.name).map((c) => ({ ...parseTypedChord(String(c.name)), top: Number.isInteger(c.top) ? ((c.top % 12) + 12) % 12 : null, ...(c.role === 'passing' ? { role: 'passing' } : {}) }));
  }
  return String(input || '').trim().split(/\s+/).filter(Boolean).map((name) => ({ ...parseTypedChord(name), top: null }));
}

export function createPracticeExercise({ library = movementsLibrary } = {}) {
  // Difficulté prise en compte par le mode Auto (sélecteur masqué en mode Accord).
  const autoDifficulty = () => (state.mode === 'chord' ? null : state.difficulty);

  // Recherche par note du dessus : active uniquement en mode Accord cible.
  const topNoteFilter = () => (state.mode === 'chord' && state.topNote.pc != null ? state.topNote : null);

  /**
   * Cible du mode Accord cible, avec la note du dessus si elle est choisie.
   * Si aucun voicing de l'accord n'a cette note au sommet (à ce niveau), on
   * affiche le voicing standard marqué topNoteMiss pour le signaler à l'UI.
   */
  function chordModeTarget(rootPc, symbol, technique = state.technique) {
    const filter = topNoteFilter();
    const target = buildChordTarget(rootPc, symbol, technique, state.variant, autoDifficulty(), filter, state.doubling, state.leftHandStyle);
    if (target || !filter) return target;
    const plain = buildChordTarget(rootPc, symbol, technique, state.variant, autoDifficulty(), null, state.doubling, state.leftHandStyle);
    return plain ? ({ ...plain, topNoteMiss: true }) : null;
  }

  let state = {
    mode: 'chord',
    target: null,
    progression: null,
    stepIndex: 0,
    keyIndex: 0,
    score: 0,
    attempts: 0,
    technique: 'auto',
    studyPlayback: 'auto',
    difficulty: 3,
    variant: 0,
    topNote: {
      pc: null, level: 'all', hands: 'all', technique: 'all',
      chordRoot: 'all', key: 'all',
    },
    // Doublures d'octave : 'none' | 'bass' | 'melody' | 'full'. [Claude] —
    // 2026-11-08 — Narcisse : « par défaut, le filtre les deux ». Conséquence
    // acceptée par lui : useWritten (plus bas, buildMovementChords) exige
    // doubling === 'none', donc la Mise en voix de l'étude ne s'affiche plus
    // seule en Parcours harmonique tant que ce filtre n'est pas remis à
    // « Aucune » à la main.
    doubling: 'full',
    // Main gauche d'un style ajoutée au voicing : 'none' | 'gospel' | 'ballade' | 'swing'.
    leftHandStyle: 'none',
    history: [],
    // Mode Accord cible : accord explicitement choisi par l'utilisateur.
    targetChoice: null,
    // null = tirage aléatoire (comportement par défaut). Sinon, nom du
    // mouvement explicitement choisi par l'utilisateur.
    movementChoice: null,
    // Tonalité de départ du tour (null = au hasard parmi les tonalités retenues),
    // tonalités retenues et ordre de parcours.
    keyChoice: null,
    keySet: [...ALL_KEYS],
    keyOrder: 'chromatic',
    // « Ma grille » : accords tapés ({name, rootPc, symbol}, symbol null = inconnu).
    customGrid: null,
    // Nom d'une grille enregistrée (catégorie Perso) ; null = « Ma grille ».
    customGridName: null,
  };

  function pushHistory(target) {
    if (!target) return;
    state.history.push(target);
    if (state.history.length > 10) state.history.shift();
  }

  function popHistory() {
    return state.history.pop() || null;
  }

  function generateChordTarget() {
    // Si un accord cible a été choisi explicitement, on le régénère avec la
    // technique courante plutôt que de tirer au hasard.
    if (state.targetChoice) {
      const target = chordModeTarget(state.targetChoice.rootPc, state.targetChoice.symbol);
      if (target) return target;
    }
    // En mode Accord cible, la difficulté n'est pas choisie par l'utilisateur :
    // elle est imposée par l'accord + la technique. On tire donc dans toute la
    // bibliothèque de symboles disponibles, en laissant le moteur de voicing
    // décider si la combinaison est jouable.
    // Seules les qualités publiées par VoicingLab sont tirées au sort
    // (les triades majeures/mineures, m13, 11… n'y existent pas).
    const onVoicingLab = ALL_PRACTICE_SYMBOLS.filter((q) => isQualityOnVoicingLab(q));
    const allowedSymbols = onVoicingLab.length > 0 ? onVoicingLab : ['maj7'];
    // Avec une note du dessus, on tire jusqu'à trouver un accord qui l'a au sommet.
    const filter = topNoteFilter();
    const attempts = filter ? MAX_TARGET_ATTEMPTS * 20 : MAX_TARGET_ATTEMPTS;
    for (let i = 0; i < attempts; i += 1) {
      const rootPc = randomInt(0, 11);
      const symbol = pick(allowedSymbols);
      const target = buildChordTarget(rootPc, symbol, state.technique, state.variant, autoDifficulty(), filter, state.doubling, state.leftHandStyle);
      if (target) return target;
    }
    // Repli ultime : un accord jouable au niveau demandé, sinon Cmaj7 close.
    for (const symbol of allowedSymbols) {
      const target = buildChordTarget(0, symbol, 'close', state.variant, autoDifficulty(), null, state.doubling, state.leftHandStyle);
      if (target) return target;
    }
    return buildChordTarget(0, 'maj7', 'close', state.variant, autoDifficulty(), null, state.doubling, state.leftHandStyle);
  }

  /** Départ du tour : la tonalité choisie si elle est retenue, sinon au hasard parmi les retenues. */
  function chooseStartKey(preferred = null) {
    if (state.keyChoice != null && state.keySet.includes(state.keyChoice)) return state.keyChoice;
    if (preferred != null && state.keySet.includes(preferred)) return preferred;
    return pick(state.keySet);
  }

  /** Mouvement nommé : bibliothèque, ou « Ma grille » construite sur les accords tapés. */
  function findMovement(name) {
    if (!name) return null;
    if (name === CUSTOM_GRID_NAME) return state.customGrid ? customGridMovement(state.customGrid, state.customGridName) : null;
    const entry = library === movementsLibrary ? findCatalogueEntry(name)
      : library.movements.find((m) => m.name === name || m.id === name) || null;
    return studyForPlayback(entry, state.studyPlayback);
  }

  function generateMovementTarget() {
    // Mouvement explicitement choisi par l'utilisateur, sinon tirage au sort.
    const chosen = findMovement(state.movementChoice);
    // Chaque mouvement reste accessible : les couleurs choisies ne classent pas le pianiste.
    const pool = chosen ? [chosen] : library.movements.map(m => studyForPlayback(m, state.studyPlayback));
    // Grille tapée jouable : ses accords impossibles sont ignorés, et l'écran le dit.
    // Grille tapée sans aucun accord jouable : un autre mouvement, annoncé.
    const gridImpossible = !chosen && state.movementChoice === CUSTOM_GRID_NAME;
    const ignoredNotice = (movement) => {
      const { ignored } = splitCustomGrid(state.customGrid || []);
      if (gridImpossible) return `« ${CUSTOM_GRID_NAME} » impossible : ${unplayableNames(ignored)}. Mouvement proposé à la place : « ${movement.name} ».`;
      if (movement.id !== 'custom-grid') return null;
      return ignored.length > 0 ? `Ignoré${ignored.length > 1 ? 's' : ''} : ${unplayableNames(ignored)}.` : null;
    };
    const build = (movement, startKey, failures = null) => buildMovementChords(movement, startKey, state.technique, state.difficulty, {}, state.doubling, failures, state.leftHandStyle, movement.topIntervals || {}, { tops: movement.passingTopIntervals || {} });
    const isComplete = (movement, chords) => chords.length === movement.pattern.split('-').length;
    // Accords introuvables du mouvement choisi, pour l'expliquer à l'écran.
    let failures = [];
    let failedKey = null;
    for (let i = 0; i < MAX_TARGET_ATTEMPTS; i += 1) {
      const movement = pick(pool);
      // « Ma grille » commence dans le ton où elle a été écrite.
      const startKey = chooseStartKey(movement.writtenKey);
      const missing = [];
      const chords = build(movement, startKey, missing);
      if (isComplete(movement, chords)) return movementTarget(movement, startKey, chords, ignoredNotice(movement));
      if (movement === chosen) {
        failures = missing;
        failedKey = startKey;
      }
    }
    // [Claude] — 2026-09-24 — Repli : premier mouvement de la bibliothèque qui
    // se construit en entier (niveau adapté d'abord). Un mouvement CHOISI n'est
    // plus remplacé en silence (bug « II-V-I altéré en mineur » et « Cycle de
    // tierces majeures ») : `notice` dit à l'écran lequel et pourquoi.
    const startKey = chooseStartKey();
    const candidates = library.movements.filter((m) => m !== chosen);
    const noticeFor = (replacement) => {
      if (gridImpossible) return ignoredNotice(replacement);
      if (!chosen) return null;
      const reason = `« ${chosen.name} » ne peut pas être construit en ${keyLabel(failedKey, isMinorMovement(chosen))} (${[...new Set(failures)].join(', ')} : aucun voicing).`;
      return replacement === chosen ? reason : `${reason} Mouvement proposé à la place : « ${replacement.name} ».`;
    };
    for (const movement of candidates) {
      const chords = build(movement, startKey);
      if (isComplete(movement, chords)) return movementTarget(movement, startKey, chords, noticeFor(movement));
    }
    // Bibliothèque entière inconstructible : ne doit pas arriver (test 12 tons × 5 niveaux).
    const fallback = chosen || library.movements[0];
    return movementTarget(fallback, startKey, build(fallback, startKey), noticeFor(fallback));
  }

  /** État d'un mouvement dans sa première tonalité ; `notice` = message à afficher. */
  function movementTarget(movement, startKey, chords, notice = null) {
    const keys = keySequence(startKey, state.keySet, state.keyOrder);
    return {
      type: 'movement',
      name: movement.name,
      minor: isMinorMovement(movement),
      description: movement.description,
      category: movement.category,
      pattern: movement.pattern,
      movement,
      startKey,
      currentKey: startKey,
      keys,
      totalKeys: keys.length,
      keyIndex: 0,
      // Variantes fixées par les flèches (rang de l'accord → variante), gardées
      // d'une tonalité à l'autre ; les autres accords s'enchaînent.
      anchors: {},
      // Notes du dessus imposées (rang de l'accord → intervalle depuis sa
      // fondamentale), gardées d'une tonalité à l'autre.
      topIntervals: { ...(movement.topIntervals || {}) },
      // Accords de passage (rangés sur l'accord qu'ils suivent) : variantes
      // fixées ({ technique, index }) et notes du dessus.
      passingAnchors: {},
      passingTopIntervals: { ...(movement.passingTopIntervals || {}) },
      stepIndex: 0,
      // Vrai quand l'étape en cours est le passage qui suit l'accord `stepIndex`.
      onPassing: false,
      chords,
      notice,
    };
  }

  /** Étape en cours d'un mouvement : l'accord principal, ou le passage qui le suit. */
  function stepTarget(prog) {
    const chord = prog?.chords?.[prog.stepIndex || 0] || null;
    return prog?.onPassing && chord?.passingChord ? chord.passingChord : chord;
  }

  /** Nombre d'étapes d'une tonalité (accords principaux et passages) et rang de l'étape en cours. */
  function stepCounts(prog) {
    const total = prog.chords.reduce((n, c) => n + (c.passingChord ? 2 : 1), 0);
    const before = prog.chords.slice(0, prog.stepIndex || 0).reduce((n, c) => n + (c.passingChord ? 2 : 1), 0);
    return { total, index: before + (prog.onPassing ? 1 : 0) };
  }

  /** Passages de la tonalité en cours pour buildMovementChords. */
  const passingOptions = (prog) => ({ anchors: prog.passingAnchors || {}, tops: prog.passingTopIntervals || {} });

  function attachMovementContext(chord, movementState) {
    if (!movementState || movementState.type !== 'movement' || !chord) return chord;
    const { total, index } = stepCounts(movementState);
    return {
      ...chord,
      movementName: movementState.name,
      movementDescription: movementState.description,
      movementCategory: movementState.category,
      keyLabel: `Tonalité ${keyLabel(movementState.currentKey, isMinorMovement(movementState.movement))}`,
      keyName: keyLabel(movementState.currentKey, isMinorMovement(movementState.movement)),
      keyProgress: `${movementState.keyIndex + 1} / ${movementState.totalKeys} tons`,
      stepProgress: `${index + 1} / ${total} ${movementState.movement.score?.practice === 'notes' ? 'gestes' : 'accords'}`,
    };
  }

  /**
   * Régénère le voicing de la cible courante avec la technique stockée dans
   * l'état, sans changer l'accord (rootPc/symbol). Appelé quand l'utilisateur
   * change de technique ou après un setTechnique.
   */
  function regenerateCurrentTarget() {
    if (!state.target) return;
    // Mouvement : toute la grille est réenchaînée (voir refreshProgressionChords).
    if (state.mode === 'movement') {
      refreshProgressionChords();
      return;
    }
    const { rootPc, symbol } = state.target;
    const refreshed = state.mode === 'chord'
      ? chordModeTarget(rootPc, symbol)
      : buildChordTarget(rootPc, symbol, state.technique, state.variant, autoDifficulty(), null, state.doubling, state.leftHandStyle);
    if (!refreshed) return;
    // topNoteMiss est recalculé à chaque régénération.
    if (!refreshed.topNoteMiss) delete state.target.topNoteMiss;
    // Conserver les métadonnées de contexte mouvement/progression, dont le nom
    // épelé selon la tonalité (buildChordTarget écrit toujours en dièses).
    state.target = state.mode === 'chord'
      ? { ...state.target, ...refreshed }
      : { ...state.target, ...refreshed, name: state.target.name };
  }

  function next(forceRegenerate = false) {
    state.attempts = 0;
    state.keyIndex = 0;
    state.stepIndex = 0;
    state.variant = 0;
    state.history = [];
    if (state.mode === 'chord') {
      state.target = generateChordTarget();
      state.progression = null;
    } else {
      state.progression = generateMovementTarget();
      state.target = attachMovementContext(state.progression.chords[0], state.progression);
    }
    return state;
  }

  function setMode(mode) {
    if (mode !== 'chord' && mode !== 'movement') return state;
    state.mode = mode;
    return next();
  }

  function setVariant(delta) {
    // En mode Auto, les flèches parcourent les variantes de la technique
    // réellement jouée, pas celles de la première catégorie.
    const max = Math.max(1, state.target?.voicing?.variantCount || 1);
    if (state.mode === 'movement' && state.progression) {
      // Mouvement : la variante choisie est fixée sur l'accord affiché, les
      // accords suivants s'enchaînent à partir d'elle.
      const prog = state.progression;
      const step = prog.stepIndex || 0;
      const current = state.target?.voicing?.variantIndex || 0;
      const index = ((current + delta) % max + max) % max;
      if (prog.onPassing) {
        // Passage : sa technique peut différer de celle de la grille, elle est fixée avec la variante.
        prog.passingAnchors = { ...prog.passingAnchors, [step]: { technique: state.target?.voicing?.technique || state.technique, index } };
        if (prog.passingTopIntervals?.[step] != null) {
          prog.passingTopIntervals = { ...prog.passingTopIntervals };
          delete prog.passingTopIntervals[step];
        }
      } else {
        prog.anchors = { ...prog.anchors, [step]: index };
        if (prog.topIntervals?.[step] != null) {
          prog.topIntervals = { ...prog.topIntervals };
          delete prog.topIntervals[step];
        }
      }
      refreshProgressionChords();
      return;
    }
    state.variant = ((state.variant + delta) % max + max) % max;
    regenerateCurrentTarget();
  }

  /**
   * Mouvement : réenchaîne les voicings de la tonalité en cours (technique,
   * variantes fixées, doublures courantes), sans changer les accords.
   */
  function refreshProgressionChords() {
    const prog = state.progression;
    if (state.mode !== 'movement' || !prog?.chords) return;
    prog.chords = buildMovementChords(prog.movement, prog.currentKey, state.technique, state.difficulty, prog.anchors, state.doubling, null, state.leftHandStyle, prog.topIntervals, passingOptions(prog));
    prog.stepIndex = Math.min(prog.stepIndex || 0, prog.chords.length - 1);
    if (!prog.chords[prog.stepIndex]?.passingChord) prog.onPassing = false;
    state.target = attachMovementContext(stepTarget(prog), prog);
    state.variant = state.target?.voicing?.variantIndex || 0;
  }

  function setTechnique(technique) {
    if (!TECHNIQUES.includes(technique)) return;
    state.technique = technique;
    state.variant = 0;
    // Les variantes fixées n'ont de sens que dans la technique où elles l'ont été.
    if (state.progression) {
      state.progression.anchors = {};
      state.progression.passingAnchors = {};
    }
    // En mode accord cible avec cible choisie, on la régénère directement.
    if (state.mode === 'chord' && state.targetChoice) {
      state.target = chordModeTarget(state.targetChoice.rootPc, state.targetChoice.symbol, technique);
      return;
    }
    // Mouvement : toute la grille est réenchaînée dans la nouvelle technique.
    regenerateCurrentTarget();
  }

  function setDifficulty(difficulty) {
    const level = Number(difficulty);
    if (!DIFFICULTY_LEVELS.includes(level)) return;
    state.difficulty = level;
    // Régénère explicitement la cible/progression courante avec les nouvelles
    // qualités. On ne conserve PAS l'ancienne séquence : le changement de
    // difficulté doit être visible immédiatement.
    return next(true);
  }

  /**
   * Tonalité de départ du tour (mode Mouvement). `null` ou une valeur invalide
   * rétablit le tirage au hasard parmi les tonalités retenues ; une tonalité non
   * retenue est ajoutée au tour.
   * @param {number|string|null} keyPc - 0-11 ou null
   */
  function setKeyChoice(keyPc) {
    const pc = keyPc === '' || keyPc == null ? null : Number(keyPc);
    if (pc != null && (!Number.isInteger(pc) || pc < 0 || pc > 11)) return;
    state.keyChoice = pc;
    if (pc != null && !state.keySet.includes(pc)) state.keySet = [...state.keySet, pc].sort((a, b) => a - b);
    return next();
  }

  /**
   * Tonalités retenues pour le tour (au moins une). Le départ choisi qui n'en
   * fait plus partie repasse au hasard.
   * @param {number[]} keys - classes de hauteur 0–11
   */
  function setKeySet(keys) {
    const set = [...new Set((keys || []).map(Number).filter((k) => Number.isInteger(k) && k >= 0 && k < 12))].sort((a, b) => a - b);
    if (set.length === 0) return state;
    state.keySet = set;
    if (state.keyChoice != null && !set.includes(state.keyChoice)) state.keyChoice = null;
    return next();
  }

  /** Ordre de parcours des tonalités : 'chromatic' | 'fourths' | 'fifths'. */
  function setKeyOrder(order) {
    if (!KEY_ORDERS[order]) return state;
    state.keyOrder = order;
    return next();
  }

  /**
   * Saut direct à un accord de la tonalité en cours (clic dans la liste) : pas
   * besoin de jouer les précédents. Ne compte ni essai ni point.
   * @param {number} stepIndex
   */
  function goToStep(stepIndex, { passing = false } = {}) {
    const prog = state.progression;
    if (state.mode !== 'movement' || !prog?.chords?.length) return state;
    const index = Math.max(0, Math.min(prog.chords.length - 1, Number(stepIndex) || 0));
    prog.stepIndex = index;
    prog.onPassing = Boolean(passing && prog.chords[index].passingChord);
    state.stepIndex = index;
    state.attempts = 0;
    state.target = attachMovementContext(stepTarget(prog), prog);
    return state;
  }

  /** Saut direct à l'accord de passage qui suit l'accord `stepIndex` (clic dans la liste). */
  function goToPassing(stepIndex) {
    return goToStep(stepIndex, { passing: true });
  }

  /**
   * Saut direct à une tonalité du tour (clic sur la frise des tonalités), sur son
   * premier accord.
   * @param {number} keyIndex - rang dans le tour
   */
  function goToKey(keyIndex) {
    const prog = state.progression;
    if (state.mode !== 'movement' || !prog?.keys?.length) return state;
    const index = Math.max(0, Math.min(prog.keys.length - 1, Number(keyIndex) || 0));
    loadMovementKey(prog, index);
    state.stepIndex = 0;
    state.keyIndex = index;
    state.attempts = 0;
    state.target = attachMovementContext(prog.chords[0], prog);
    return state;
  }

  /** Accords de la tonalité de rang `keyIndex` ; un accord sans voicing est sauté, et l'écran le dit. */
  function loadMovementKey(prog, keyIndex) {
    prog.keyIndex = keyIndex;
    prog.stepIndex = 0;
    prog.onPassing = false;
    prog.currentKey = prog.keys[keyIndex];
    const missing = [];
    prog.chords = buildMovementChords(prog.movement, prog.currentKey, state.technique, state.difficulty, prog.anchors, state.doubling, missing, state.leftHandStyle, prog.topIntervals, passingOptions(prog));
    prog.notice = missing.length > 0
      ? `${missing.join(', ')} : aucun voicing en ${keyLabel(prog.currentKey, isMinorMovement(prog.movement))}, accord sauté.`
      : null;
  }

  /**
   * Choix explicite de l'accord cible (mode Accord cible uniquement).
   * @param {number} rootPc - 0-11
   * @param {string} symbol - qualité seule, ex. 'm7'
   */
  function setTargetChoice(rootPc, symbol) {
    if (state.mode !== 'chord') return;
    state.targetChoice = { rootPc, symbol };
    state.variant = 0;
    const target = chordModeTarget(rootPc, symbol);
    if (target) {
      state.target = target;
    }
  }

  /**
   * Note du dessus recherchée (mode Accord cible). null = recherche désactivée.
   * @param {number|null} pc - 0–11
   */
  function setTopNote(pc) {
    state.topNote = { ...state.topNote, pc: pc == null || Number.isNaN(pc) ? null : ((pc % 12) + 12) % 12 };
    state.variant = 0;
    if (state.mode === 'chord' && state.target) regenerateCurrentTarget();
  }

  /** Niveau de difficulté des suggestions par note du dessus. */
  function setTopNoteLevel(level) {
    if (!TOP_NOTE_LEVELS[level]) return;
    state.topNote = { ...state.topNote, level };
    state.variant = 0;
    if (state.mode === 'chord' && state.target) regenerateCurrentTarget();
  }

  /** Doublures d'octave (tous modes) : la cible et toute la grille sont recalculées. */
  function setDoubling(mode) {
    if (!DOUBLING_MODES.includes(mode)) return;
    state.doubling = mode;
    if (state.mode === 'chord') regenerateCurrentTarget();
    else refreshProgressionChords();
  }

  /**
   * Voice leading : note du dessus imposée à l'accord de rang `step` (intervalle
   * depuis sa fondamentale, 0–11) ; null la libère. Remplace la variante fixée
   * par les flèches sur cet accord ; la grille est réenchaînée.
   */
  function setStepTopNote(step, interval, { passing = false } = {}) {
    const prog = state.progression;
    if (state.mode !== 'movement' || !prog?.chords?.[step]) return;
    if (passing && !prog.chords[step].passingChord) return;
    const topsKey = passing ? 'passingTopIntervals' : 'topIntervals';
    const anchorsKey = passing ? 'passingAnchors' : 'anchors';
    const tops = { ...(prog[topsKey] || {}) };
    if (interval == null || Number.isNaN(Number(interval))) delete tops[step];
    else tops[step] = ((Number(interval) % 12) + 12) % 12;
    prog[topsKey] = tops;
    const anchors = { ...(prog[anchorsKey] || {}) };
    delete anchors[step];
    prog[anchorsKey] = anchors;
    // Grille perso : la note choisie devient celle de la grille (bibliothèque,
    // enregistrement dans Perso, reconstruction après un changement de réglage).
    const source = prog.movement?.gridSource;
    if (prog.movement?.id === 'custom-grid' && state.customGrid && source) {
      const typedIndex = passing ? source.passing[step] : source.main[step];
      if (typedIndex != null && state.customGrid[typedIndex]) {
        state.customGrid = state.customGrid.map((c, k) => (k === typedIndex ? { ...c, top: tops[step] ?? null } : c));
      }
    }
    refreshProgressionChords();
  }

  /** Main gauche d'un style (tous modes, 'none' = voicing seul) : cible et grille recalculées. */
  function setLeftHandStyle(style) {
    if (style !== 'none' && !LEFT_HAND_STYLES.includes(style)) return;
    state.leftHandStyle = style;
    if (state.mode === 'chord') regenerateCurrentTarget();
    else refreshProgressionChords();
  }

  /**
   * Filtre de la recherche par note du dessus.
   * @param {keyof TOP_NOTE_FILTERS} name
   * @param {string} value
   */
  function setTopNoteFilter(name, value) {
    if (!TOP_NOTE_FILTERS[name]?.includes(value)) return;
    state.topNote = { ...state.topNote, [name]: value };
    state.variant = 0;
    if (state.mode === 'chord' && state.target) regenerateCurrentTarget();
  }

  /**
   * Affiche un voicing favori tel qu'il a été enregistré (mode Accord cible).
   * L'accord devient l'accord choisi : changer de technique ou de variante
   * repart ensuite des voicings VoicingLab de cet accord.
   * @param {{rootPc: number, quality: string, name: string, lh: number[], rh: number[], technique: string, difficulty?: number, doubled?: number[], addedLH?: number[]}} fav
   */
  function showFavorite(fav) {
    if (state.mode !== 'chord' || !fav) return;
    state.targetChoice = { rootPc: fav.rootPc, symbol: fav.quality };
    state.variant = 0;
    state.target = {
      type: 'chord',
      rootPc: fav.rootPc,
      symbol: fav.quality,
      name: fav.name,
      notes: [...fav.lh, ...fav.rh],
      voicing: {
        leftHand: [...fav.lh],
        rightHand: [...fav.rh],
        technique: fav.technique,
        difficulty: fav.difficulty,
        isPlayable: true,
        diagnostics: [],
        fallback: false,
        source: 'favori',
        variantIndex: 0,
        variantCount: 1,
        variantLabel: 'Favori',
        doubled: fav.doubled?.length ? [...fav.doubled] : undefined,
        addedLH: fav.addedLH?.length ? [...fav.addedLH] : undefined,
        styleAdded: fav.styleAdded?.length ? [...fav.styleAdded] : undefined,
        leftHandStyle: fav.leftHandStyle || undefined,
        baseHasLeftHand: Boolean(fav.baseHasLeftHand),
      },
    };
    // L'option « Main gauche » reprend celle du favori (les accords suivants la gardent).
    state.leftHandStyle = LEFT_HAND_STYLES.includes(fav.leftHandStyle) ? fav.leftHandStyle : 'none';
  }

  /** Remet tous les filtres de la note du dessus à « tous », niveau compris. */
  function resetTopNoteFilters() {
    const cleared = Object.fromEntries(Object.keys(TOP_NOTE_FILTERS).map((name) => [name, 'all']));
    state.topNote = { ...state.topNote, ...cleared, level: 'all' };
    state.variant = 0;
    if (state.mode === 'chord' && state.target) regenerateCurrentTarget();
  }

  /** Sélection directe d'une suggestion (clic dans la liste). */
  function selectTopNoteSuggestion(index) {
    const count = state.target?.voicing?.topNoteSuggestions?.length || 0;
    if (count === 0) return;
    state.variant = Math.max(0, Math.min(count - 1, index));
    regenerateCurrentTarget();
  }

  function clearTargetChoice() {
    state.targetChoice = null;
    state.target = generateChordTarget();
  }

  /**
   * Vrai si un accord précédent existe : soit dans la séquence en cours,
   * soit dans l'historique des accords déjà joués (utile quand l'exercice a
   * avancé automatiquement vers une nouvelle tonalité ou un nouveau contenu).
   */
  function canGoPrevious() {
    if (state.mode === 'chord') return state.history.length > 0;
    if (!state.progression) return false;
    return state.progression.stepIndex > 0 || state.progression.onPassing || state.progression.keyIndex > 0 || state.history.length > 0;
  }

  /**
   * Revient à l'accord précédent pour réexaminer son voicing (et par exemple
   * changer de technique ou de variante). Ne consomme aucune tentative et ne
   * touche PAS au score : c'est une navigation, pas une réponse.
   *
   * @returns {{stepIndex: number, keyIndex: number}|null} null si déjà au début
   */
  function previous() {
    if (!canGoPrevious()) return null;

    if (state.mode === 'chord') {
      const prev = popHistory();
      if (prev) {
        state.target = prev;
        state.attempts = 0;
      }
      return { stepIndex: 0, keyIndex: 0 };
    }

    const prog = state.progression;
    if (prog.onPassing) {
      // Du passage à l'accord qu'il suit.
      prog.onPassing = false;
    } else if (prog.stepIndex > 0) {
      prog.stepIndex -= 1;
      // L'étape d'avant est le passage de l'accord précédent, s'il en a un.
      prog.onPassing = Boolean(prog.chords[prog.stepIndex]?.passingChord);
    } else if (prog.keyIndex > 0) {
      // Retour à la dernière étape de la tonalité précédente.
      loadMovementKey(prog, prog.keyIndex - 1);
      prog.stepIndex = Math.max(0, prog.chords.length - 1);
      prog.onPassing = Boolean(prog.chords[prog.stepIndex]?.passingChord);
    } else {
      // Restauration depuis l'historique (ancien mouvement ou tonalité).
      const prev = popHistory();
      if (prev) {
        state.attempts = 0;
        state.target = prev;
        return { stepIndex: state.stepIndex, keyIndex: state.keyIndex };
      }
    }
    state.stepIndex = prog.stepIndex;
    state.keyIndex = prog.keyIndex;
    state.attempts = 0;
    state.target = attachMovementContext(stepTarget(prog), prog);
    return { stepIndex: prog.stepIndex, keyIndex: prog.keyIndex };
  }

  /** Fixe le mouvement proposé (mode Mouvement). `null` rétablit le tirage au sort. */
  function setContentChoice(name) {
    state.movementChoice = name || null;
    return next();
  }

  /** Change de vue à la même position musicale et dans la même tonalité. */
  function setStudyPlayback(mode) {
    state.studyPlayback = mode === 'plaque' ? 'plaque' : 'auto';
    const prog = state.progression;
    if (!prog?.movement.score?.preserveTexture) return;
    const at = prog.chords.slice(0, prog.stepIndex).reduce((sum, c) => sum + c.studyStep.beats, 0);
    prog.movement = studyForPlayback(prog.movement, state.studyPlayback);
    prog.pattern = prog.movement.pattern;
    prog.anchors = {}; prog.topIntervals = {};
    prog.chords = writtenMovementChords(prog.movement, prog.currentKey);
    let start = 0, index = 0;
    for (let i = 0; i < prog.chords.length; i++) {
      if (start <= at + .0001) index = i;
      start += prog.chords[i].studyStep.beats;
    }
    prog.stepIndex = index; prog.onPassing = false;
    state.stepIndex = index; state.attempts = 0;
    state.target = attachMovementContext(stepTarget(prog), prog);
  }

  /**
   * Aperçu d'un mouvement (démo de la bibliothèque) sans rien changer à
   * l'exercice : ses accords dans la tonalité `keyPc`, avec la technique, le
   * niveau et les doublures courants, voicings enchaînés comme à l'exercice.
   * @returns {object[]|null}
   */
  function previewMovement(name, keyPc = 0) {
    const movement = findMovement(name);
    if (!movement) return null;
    // La bibliothèque fait entendre le motif latin, même après exploration
    // d'un autre accord en Drop 2, avec doublures ou main gauche ajoutée.
    if (movement.score?.preserveTexture) return writtenMovementChords(movement, keyPc);
    const chords = buildMovementChords(movement, keyPc, state.technique, state.difficulty, {}, state.doubling, null, state.leftHandStyle, movement.topIntervals || {}, { tops: movement.passingTopIntervals || {} });
    return chords.length > 0 ? chords : null;
  }

  /** Revient au tirage au sort des mouvements. */
  function clearContentChoice() {
    state.movementChoice = null;
    return next();
  }

  /**
   * « Ma grille » : accords tapés en symboles (ex. « Dm11 G7#9b13 Cmaj13 »),
   * joués comme un mouvement dans les tonalités choisies, qualités gardées
   * telles quelles. Les accords inconnus sont gardés (symbol null) pour être
   * signalés à l'écran, pas écartés en silence. Vide = retour au tirage au sort.
   * [Claude] — 2026-09-24 — Aussi une liste d'accords choisis avec leur note du
   * dessus ({ name, top }), et un nom (grille enregistrée, catégorie Perso).
   * @param {string|{name: string, top?: number|null}[]} input
   * @param {{name?: string|null}} [options]
   */
  function setCustomGrid(input, { name = null } = {}) {
    const typed = typedGrid(input);
    state.customGrid = typed.length > 0 ? typed : null;
    state.customGridName = state.customGrid && name ? String(name) : null;
    state.movementChoice = state.customGrid ? CUSTOM_GRID_NAME : null;
    if (state.mode !== 'movement') state.mode = 'movement';
    return next();
  }

  /**
   * Aperçu d'une grille (bibliothèque : grilles Perso) sans rien changer à
   * l'exercice, dans le ton où elle a été écrite.
   * @returns {object[]|null}
   */
  function previewGrid(input, name = null, { keepTensions = false } = {}) {
    const movement = customGridMovement(typedGrid(input), name, { keepTensions });
    if (!movement) return null;
    const chords = buildMovementChords(movement, movement.writtenKey, state.technique, state.difficulty, {}, state.doubling, null, state.leftHandStyle, movement.topIntervals, { tops: movement.passingTopIntervals || {} });
    return chords.length > 0 ? chords : null;
  }

  function advanceMovement() {
    if (state.mode !== 'movement' || !state.progression) return null;
    const prog = state.progression;
    // Un accord principal suivi d'un passage : le passage est l'étape suivante.
    if (!prog.onPassing && prog.chords[prog.stepIndex]?.passingChord) {
      prog.onPassing = true;
      state.stepIndex = prog.stepIndex;
      state.keyIndex = prog.keyIndex;
      return { completed: false };
    }
    prog.onPassing = false;
    prog.stepIndex++;
    if (prog.stepIndex >= prog.chords.length) {
      prog.keyIndex++;
      if (prog.keyIndex >= prog.totalKeys) {
        return { completed: true };
      }
      loadMovementKey(prog, prog.keyIndex);
    }
    state.stepIndex = prog.stepIndex;
    state.keyIndex = prog.keyIndex;
    return { completed: false };
  }

  /** Accord attendu maintenant : la cible (Accord cible) ou l'étape de la grille. */
  function expectedChord() {
    return state.mode === 'chord' ? state.target : stepTarget(state.progression);
  }

  /** Vrai si `notes` est une bonne réponse, sans compter d'essai (voir judgeAnswer). */
  function isCorrect(notes) {
    return judgeAnswer(notes, expectedChord()).success;
  }

  function check(notes) {
    if (!state.target) return { success: false, message: 'Aucun exercice actif.' };

    // Réponse jugée sur l'accord ANNONCÉ, pas sur la lecture par detectChord
    // du voicing affiché (voir judgeAnswer) : rejouer le voicing affiché reste
    // juste (quartal, rootless, clusters), un autre voicing de l'accord aussi.
    const { success, detected } = judgeAnswer(notes, expectedChord());
    state.attempts++;

    if (state.mode === 'chord') {
      if (success) {
        state.score += Math.max(1, 4 - state.attempts + 1);
        const old = state.target;
        pushHistory(old);
        state.target = generateChordTarget();
        state.attempts = 0;
        return {
          success: true,
          message: `✅ ${old.name} correct ! Prochain : ${state.target.name}`,
          previousName: old.name,
          nextName: state.target.name,
          expectedName: old.name,
        };
      }
      // [Claude] — 2026-09-25 — Une suggestion, pas un verdict (« assistant, pas coach »).
      const heard = detected ? `J'entends ${formatPc(detected.rootPc, false)}${detected.symbol}. ` : '';
      const idea = exerciseSuggestion(notes, state.target);
      return {
        success: false,
        message: `${heard}Pour ${state.target.name}, ${idea || 'essayez les notes de la carte'}.`,
        hint: state.target.notes,
        // [Claude] — 2026-09-25 — Pour le Copilote : l'accord voulu et ce qui a été entendu.
        expectedName: state.target.name,
        heard: detected ? `${formatPc(detected.rootPc, false)}${detected.symbol}` : null,
      };
    }

    // Mode mouvement dans les 12 tons
    const expected = stepTarget(state.progression);
    if (success) {
      const { total, index } = stepCounts(state.progression);
      const justCompletedKey = index + 1 >= total;
      const doneKeyName = state.target?.keyName;
      pushHistory(expected);
      const advance = advanceMovement();
      if (!advance) {
        return { success: false, message: "Erreur interne de l'exercice." };
      }
      if (advance.completed) {
        state.score += 50;
        const completedName = state.progression.name;
        const totalKeys = state.progression.totalKeys;
        state.progression = generateMovementTarget();
        state.target = attachMovementContext(state.progression.chords[0], state.progression);
        state.stepIndex = 0;
        state.keyIndex = 0;
        state.attempts = 0;
        return {
          success: true,
          message: `✅ ${completedName} parcouru dans ${totalKeys} ton${totalKeys > 1 ? 's' : ''} ! Suivant : ${state.progression.name}`,
          completed: true,
          expectedName: expected.name,
        };
      }
      state.target = attachMovementContext(stepTarget(state.progression), state.progression);
      state.stepIndex = state.progression.stepIndex;
      state.keyIndex = state.progression.keyIndex;
      if (justCompletedKey) {
        return {
          success: true,
          message: `✅ ${doneKeyName} validé. Prochain ton : ${state.target.keyName}`,
          expectedName: expected.name,
        };
      }
      return {
        success: true,
        message: expected.studyStep?.practice === 'notes'
          ? `Geste ${index + 1} validé. ${state.target.studyStep?.label || 'Geste suivant'}.`
          : `✅ ${expected.name} correct. Suivant : ${state.target.name}`,
        expectedName: expected.name,
      };
    }
    if (expected.studyStep?.practice === 'notes') return {
      success: false, message: 'Jouez les notes indiquées dans leur registre ; les tenues du geste précédent peuvent rester sous les doigts.',
      hint: expected.notes, expectedName: expected.name,
    };
    const heard = detected ? `J'entends ${spellPcInKey(detected.rootPc, state.progression.currentKey, isMinorMovement(state.progression.movement))}${detected.symbol}. ` : '';
    const idea = exerciseSuggestion(notes, expected);
    return {
      success: false,
      message: `${heard}Pour ${expected.name} (${state.target.keyLabel}), ${idea || 'essayez les notes de la carte'}.`,
      hint: expected.notes,
      expectedName: expected.name,
      heard: detected ? `${spellPcInKey(detected.rootPc, state.progression.currentKey, isMinorMovement(state.progression.movement))}${detected.symbol}` : null,
    };
  }

  /** Préférences de vue : aucune lecture ni tentative n'est restaurée. */
  function preferences() {
    const fields = ['mode', 'technique', 'doubling', 'leftHandStyle', 'targetChoice', 'movementChoice',
      'keyChoice', 'keySet', 'keyOrder', 'topNote', 'customGrid', 'customGridName'];
    return Object.fromEntries([...fields.map(k => [k, state[k]]),
      ['keyChoice', state.keyChoice ?? state.progression?.keys?.[0] ?? null],
      ['targetChoice', state.targetChoice ?? (state.mode === 'chord' && state.target
        ? { rootPc: state.target.rootPc, symbol: state.target.symbol } : null)],
      ['variant', state.target?.voicing?.variantIndex || 0],
      ['keyIndex', state.progression?.keyIndex || 0], ['stepIndex', state.progression?.stepIndex || 0]]);
  }
  function restorePreferences(saved = {}) {
    if (!saved || typeof saved !== 'object') saved = {};
    if (['chord', 'movement'].includes(saved.mode)) state.mode = saved.mode;
    if (TECHNIQUES.includes(saved.technique)) state.technique = saved.technique;
    if (saved.movementChoice && findMovement(saved.movementChoice)) state.movementChoice = saved.movementChoice;
    if (Number.isInteger(saved.keyChoice) && saved.keyChoice >= 0 && saved.keyChoice < 12) state.keyChoice = saved.keyChoice;
    if (Array.isArray(saved.keySet) && saved.keySet.length && saved.keySet.every(n => Number.isInteger(n) && n >= 0 && n < 12)) {
      state.keySet = [...new Set(saved.keySet)];
    }
    if (Object.hasOwn(KEY_ORDERS, saved.keyOrder)) state.keyOrder = saved.keyOrder;
    if (saved.targetChoice && Number.isInteger(saved.targetChoice.rootPc) && typeof saved.targetChoice.symbol === 'string') {
      state.targetChoice = saved.targetChoice;
    }
    if (['none', 'bass', 'melody', 'full'].includes(saved.doubling)) state.doubling = saved.doubling;
    if (['none', 'gospel', 'ballade', 'swing'].includes(saved.leftHandStyle)) state.leftHandStyle = saved.leftHandStyle;
    if (saved.topNote && typeof saved.topNote === 'object') {
      if (Number.isInteger(saved.topNote.pc) && saved.topNote.pc >= 0 && saved.topNote.pc < 12) state.topNote.pc = saved.topNote.pc;
      if (Object.hasOwn(TOP_NOTE_LEVELS, saved.topNote.level)) state.topNote.level = saved.topNote.level;
      for (const [key, values] of Object.entries(TOP_NOTE_FILTERS)) {
        if (values.includes(saved.topNote[key])) state.topNote[key] = saved.topNote[key];
      }
    }
    if (Array.isArray(saved.customGrid)) {
      state.customGrid = typedGrid(saved.customGrid);
      if (state.customGrid.length) {
        state.customGridName = typeof saved.customGridName === 'string' ? saved.customGridName : null;
        state.movementChoice = CUSTOM_GRID_NAME;
      } else state.customGrid = null;
    }
    next();
    if (state.progression) { goToKey(saved.keyIndex || 0); goToStep(saved.stepIndex || 0); }
    if (Number.isInteger(saved.variant) && saved.variant > 0 && saved.variant < (state.target?.voicing?.variantCount || 1)) {
      setVariant(saved.variant - (state.target.voicing.variantIndex || 0));
    }
  }

  function getState() {
    return { ...state };
  }

  return {
    next,
    previous,
    canGoPrevious,
    setMode,
    setTechnique,
    setVariant,
    setDifficulty,
    setKeyChoice,
    setTargetChoice,
    clearTargetChoice,
    setTopNote,
    setTopNoteLevel,
    setTopNoteFilter,
    resetTopNoteFilters,
    showFavorite,
    selectTopNoteSuggestion,
    setDoubling,
    setLeftHandStyle,
    setStepTopNote,
    previewGrid,
    goToPassing,
    setContentChoice,
    setStudyPlayback,
    clearContentChoice,
    setCustomGrid,
    previewMovement,
    setKeySet,
    setKeyOrder,
    goToStep,
    goToKey,
    check,
    isCorrect,
    getState,
    preferences,
    restorePreferences,
  };
}

/**
 * Convertit un voicing d'exercice en séquence MIDI temporisée, prête à être
 * passée au mécanisme de lecture audio (playVirtualNote / releaseVirtualNote).
 *
 * @param {object} voicing
 * @returns {{midi: number, startOffsetMs: number, durationMs: number}[]}
 */
/**
 * [Claude] — 2026-10-16 — Les accords d'un mouvement, écrits dans une tonalité (Do par défaut).
 *
 * La bibliothèque les affiche sur chaque carte : Narcisse ne savait pas ce qu'un mouvement contenait
 * (« sur cadence éolienne […] on ne sait pas ce que c'est, ça ne donne ni envie de regarder ni de
 * tester »). Ils sont calculés par le MÊME chemin que le jeu (parseMovementToken + spellDegreeInKey),
 * donc toujours d'accord avec ce que l'exercice jouera — rien n'est écrit à la main dans la fiche.
 *
 * @param {{pattern: string}} movement
 * @param {number} [keyPc] - tonique (0 = Do)
 * @returns {string[]} les noms d'accords, dans l'ordre ([] si le motif est illisible)
 */
export function movementChordNames(movement, keyPc = 0) {
  const tokens = String(movement?.pattern || '').split('-').filter(Boolean);
  if (!tokens.length) return [];
  const parsed = tokens.map((t) => parseMovementToken(t));
  if (parsed.some((p) => !p)) return [];
  const minor = isMinorProgression(parsed);
  return parsed.map((p) => {
    const rootPc = (((keyPc + p.offset) % 12) + 12) % 12;
    return `${spellDegreeInKey(rootPc, p.degree, keyPc, minor)}${p.quality}`;
  });
}

export function exerciseVoicingToSequence(voicing) {
  const notes = [...(voicing?.leftHand || []), ...(voicing?.rightHand || [])];
  const startOffsetMs = 0;
  const durationMs = 1200;
  return notes.map((midi) => ({
    midi,
    startOffsetMs,
    durationMs,
  }));
}

export function renderExerciseTarget(target, options = {}) {
  if (!target) return '';
  const voicing = target.voicing || null;
  // [Claude] — 2026-09-24 — Notes que la démo ajoute à la carte (Mouvement :
  // basse de la main gauche, note doublée ; Narcisse : « la démo ajoute aussi des
  // basses quand le mini-key ne l'affiche pas, je le veux aussi »).
  const demo = options.demo || null;
  const demoAdded = demo ? [...demo.bass, ...demo.doubled] : [];
  // Notes de l'exercice (cases des mains) ; le clavier y ajoute celles de la démo.
  const cardNotes = [...new Set([...(voicing?.leftHand || []), ...(voicing?.rightHand || []), ...(target.notes || [])])].sort((a, b) => a - b);
  // Le clavier reste unifié : toutes les notes actives, sans distinction LH/RH.
  const notes = [...new Set([...cardNotes, ...demoAdded])].sort((a, b) => a - b);

  // Doublures et main gauche du style (options de l'utilisateur), notes ajoutées
  // par la démo : colorées à part.
  const doubled = voicing?.doubled || [];
  const styleAdded = voicing?.styleAdded || [];
  // [Claude] — 2026-11-05 — Le clavier reçoit enfin les VRAIES mains.
  //
  // Narcisse : « ce qui est démarqué en jaune, parfois ça arrive tout à droite
  // de l'accord. Alors que ce qui est en jaune, c'est censé être la main
  // gauche. La main gauche ne peut pas être à la fois à gauche et à droite.
  // L'application considère comme main gauche ce qui est en réalité juste les
  // notes doublées ou ajoutées. »
  //
  // Il avait raison, et la cause était ici : on passait `leftHand: []` et
  // `rightHand: []`, si bien que la SEULE teinte distincte du clavier était
  // celle des notes ajoutées — l'ambre, que sa légende lit comme « main
  // gauche ». De l'ambre à droite de l'accord était donc inévitable.
  //
  // Les mains du moteur sont fiables : mesuré sur 8064 voicings à deux mains
  // (4 styles de main gauche × 4 doublures × 12 fondamentales × 42 qualités),
  // ZÉRO cas où une note de la main gauche dépasse la plus grave de la main
  // droite. On peut donc les montrer telles quelles.
  //
  // Les notes ajoutées gardent une marque, mais elle ne concurrence plus les
  // mains : `added` sert de surcouche (voir mini-keyboard.js), pas de
  // troisième « main ».


  // Affichage des mains : si le moteur a produit un split LH/RH avec des
  // notes distinctes, on montre les deux blocs ; sinon un seul bloc.
  const leftHand = voicing?.leftHand || [];
  const rightHand = voicing?.rightHand || [];
  const splitDisplay = leftHand.length > 0 && rightHand.length > 0
    && leftHand.some((n) => !rightHand.includes(n));

  // Notes épelées selon la tonalité en Progression / Mouvement (Bb4 en Fa, pas A#4).
  const noteLabel = target.studyStep?.practice === 'notes'
    ? (n) => writtenNoteLabel(n, target, options.spelling)
    : options.spelling
    ? (n) => `${spellPcInKey(n, options.spelling.keyPc, options.spelling.minor)}${Math.floor(n / 12) - 1}`
    : formatNoteNameWithOctave;
  const allNames = cardNotes.map((n) => noteLabel(n)).join(' · ');
  // Accord cible : le choix du voicing et les doublures quittent la carte
  // (colonne de droite et fenêtre Filtres) ; la carte garde l'essentiel.
  // [Claude] — 2026-11-05 — Le clavier dessiné RESTE sur la carte. Je l'avais
  // retiré en lisant « le mini keyboard fait enfantin, ça fait pas
  // professionnel » comme une demande de suppression : c'était un contresens.
  // Narcisse : « j'ai jamais demandé à ce que le mini-clavier virtuel puisse
  // disparaître. Ce que je demande, c'est que tu me changes le design. » Il en
  // veut même DAVANTAGE : « tu peux rajouter des mini-keyboardings à chaque
  // fois, pour illustrer les accords montrés ».
  const compact = options.layout === 'chord';
  const writtenMotif = target.studyStep?.preserveTexture && target.studyStep.writtenVoicing;

  return `
    <div class="exercise-target-card ${target.movementName ? 'has-movement' : ''}">
      <button class="exercise-favorite-toggle${options.isFavorite ? ' active' : ''}" type="button" data-action="toggle-favorite" aria-pressed="${options.isFavorite ? 'true' : 'false'}" title="${options.isFavorite ? 'Retirer des favoris' : 'Ajouter ce voicing aux favoris'}">${options.isFavorite ? '★' : '☆'}</button>
      <div class="exercise-target-header">
        <div class="exercise-target-title">
          <div class="exercise-target-name">${escapeHtml(target.studyStep?.practice === 'notes' ? gestureTitle(cardNotes, noteLabel) : target.name)}</div>
          ${target.studyStep?.practice === 'notes' ? `<div class="exercise-target-passing">${escapeHtml(target.studyStep.label || 'Geste écrit')} · sur ${escapeHtml(target.studyStep.harmonyName || target.name)}${target.studyStep.cellName ? ` · arpège ${escapeHtml(target.studyStep.cellName)} (sensible diminuée)` : ''}</div>` : ''}
          ${target.passing ? `<div class="exercise-target-passing">↳ Accord de passage${options.passingTo ? `, vers ${escapeHtml(options.passingTo)}` : ''}</div>` : ''}
        </div>
      </div>
      ${compact || options.separateVoicings ? '' : renderVoicingChoices(target, options)}
      ${target.topNoteMiss ? `<div class="exercise-topnote-miss">Aucun voicing de ${escapeHtml(target.name)} n'a cette note au sommet avec ces filtres : voicing habituel affiché.</div>` : ''}
      <div class="exercise-target-keyboard">${keybedMarkup({
    leftHand: voicing?.leftHand || [],
    rightHand: voicing?.rightHand || [],
    added: [...doubled, ...styleAdded, ...demoAdded],
  })}</div>
      ${doubled.length > 0 ? `<div class="exercise-doubled-note">Doublure${doubled.length > 1 ? 's' : ''} ajoutée${doubled.length > 1 ? 's' : ''} : ${escapeHtml(formatHandNotes(doubled, noteLabel))}</div>` : ''}
      ${voicing?.leftHandStyle ? `<div class="exercise-doubled-note exercise-style-added">${escapeHtml(describeLeftHandStyle(voicing, noteLabel))}</div>` : ''}
      ${options.topNote?.missed ? `<div class="exercise-top-missed">Aucun voicing de ${escapeHtml(target.name)} n'a ${escapeHtml(options.topNote.missedName || 'cette note')} au sommet : dessus libre joué.</div>` : ''}
      ${options.topNote?.savedIn ? `<div class="exercise-top-saved">Note du dessus gardée dans « ${escapeHtml(options.topNote.savedIn)} » (Perso).</div>` : ''}
      ${demo ? `<div class="exercise-doubled-note exercise-demo-added">${escapeHtml(describeDemoAdditions(demo, noteLabel))}</div>` : ''}
      <div class="exercise-target-hands">
        ${splitDisplay ? renderHandSplit(leftHand, rightHand, noteLabel) : renderUnifiedHand(allNames, singleHandLabel(leftHand, rightHand))}
      </div>
      <div class="exercise-target-actions">
      ${compact || writtenMotif ? '' : renderDoublingSelect(options.doubling)}
      <!-- [Claude] — 2026-11-06 — « + main gauche », « + main gauche Arpégé »,
           « + main gauche Rythmé » : Narcisse, en Accord cible, « ça ne veut rien
           dire » — retiré ici comme la doublure juste au-dessus (compact), avec le
           même garde-fou. Parcours harmonique garde le menu intact : la main
           gauche de style y sert à jouer une démo d'accompagnement réaliste,
           pas à explorer un voicing isolé. -->
      ${compact || writtenMotif ? '' : renderLeftHandSelect(options.leftHandStyle ?? voicing?.leftHandStyle ?? 'none', baseHasLeftHand(voicing))}
      ${options.topNote && !writtenMotif ? renderTopNoteSelect(options.topNote) : ''}
      <button class="exercise-listen-btn" type="button" data-action="listen-exercise" aria-label="Écouter le voicing">
        <svg class="tr-i" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
        Écouter
      </button>
      </div>
    </div>
  `;
}

/** Dans un lick, la sensible de la dominante s’écrit par rapport à l’accord
 * (Sol♯ sur Mi7), les notes de liaison par rapport à la tonalité. */
export function writtenNoteLabel(note, target, spelling = null) {
  const interval = pcRelativeTo(note, target.rootPc);
  const root = /^[A-G][#b]?/.exec(target.name || '')?.[0];
  const approach = target.studyStep?.approachTo;
  if (spelling && approach != null) {
    const arrival = (approach + target.studyStep.keyPc) % 12;
    if (pcRelativeTo(arrival - note, 0) === 1) {
      return `${spellChordTone(spellPcInKey(arrival, spelling.keyPc, spelling.minor), 11, 'maj7')}${Math.floor(note / 12) - 1}`;
    }
  }
  if (spelling?.minor && pcRelativeTo(note, spelling.keyPc) === 9) {
    return `${spellChordTone(keyLabel(spelling.keyPc, true).split(' ')[0], 9, 'm6')}${Math.floor(note / 12) - 1}`;
  }
  const pitch = root && chordToneIntervals(target.symbol || '').has(interval)
    ? spellChordTone(root, interval, target.symbol || '')
    : spelling ? spellPcInKey(note, spelling.keyPc, spelling.minor) : formatPc(pcRelativeTo(note, 0), false);
  return `${pitch}${Math.floor(note / 12) - 1}`;
}

/** Vrai si le voicing de base (avant la main gauche du style) a une main gauche. */
function baseHasLeftHand(voicing) {
  if (!voicing) return false;
  return voicing.leftHandStyle ? Boolean(voicing.baseHasLeftHand) : (voicing.leftHand || []).length > 0;
}

/**
 * Menu « Main gauche » de la carte : le voicing seul (« Main droite seule » s'il
 * n'a pas de main gauche), ou avec la main gauche d'un style.
 * @param {string} style - 'none' | 'gospel' | 'ballade' | 'swing'
 * @param {boolean} hasOwnLeftHand - le voicing de base a déjà une main gauche
 */
export function renderLeftHandSelect(style = 'none', hasOwnLeftHand = false) {
  const options = [['none', hasOwnLeftHand ? 'Voicing seul' : 'Main droite seule'],
    ...Object.entries(LEFT_HAND_LABELS).map(([id, label]) => [id, `+ main gauche ${label}`])];
  return `<select class="exercise-left-hand-select" data-exercise-left-hand aria-label="Main gauche ajoutée au voicing, selon le style" title="Main gauche ajoutée au voicing, selon le style">
        ${options.map(([id, label]) => `<option value="${id}"${id === style ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('')}
      </select>`;
}

/**
 * Menu « Note du dessus » de la carte (Mouvement : voice leading accord par
 * accord). Les notes qu'aucun voicing ne met au sommet sont grisées.
 * @param {{choices: {interval: number, name: string, degree: string, available: boolean}[], selected: number|null}} topNote
 */
export function renderTopNoteSelect(topNote) {
  const options = [`<option value=""${topNote.selected == null ? ' selected' : ''}>Dessus libre</option>`]
    .concat(topNote.choices.map((c) => `<option value="${c.interval}"${c.interval === topNote.selected ? ' selected' : ''}${c.available ? '' : ' disabled'}>Dessus ${escapeHtml(c.name)} (${escapeHtml(c.degree)})${c.available ? '' : ' — aucun voicing'}</option>`));
  return `<select class="exercise-top-select" data-exercise-top aria-label="Note du dessus (voice leading)" title="Voice leading : note jouée au sommet de cet accord, par la démo comme à l'exercice">
        ${options.join('')}
      </select>`;
}

/**
 * Phrase décrivant la main gauche du style ajoutée au voicing : « Main gauche
 * Gospel / worship : basse D2 · A2, C4 doublé à la main droite ».
 */
function describeLeftHandStyle(voicing, noteLabel = formatNoteNameWithOctave) {
  const label = LEFT_HAND_LABELS[voicing.leftHandStyle] || voicing.leftHandStyle;
  const added = new Set(voicing.styleAdded || []);
  const bass = (voicing.leftHand || []).filter((n) => added.has(n));
  const doubled = (voicing.rightHand || []).filter((n) => added.has(n));
  const parts = [];
  if (bass.length) parts.push(`basse ${formatHandNotes(bass, noteLabel)}`);
  if (voicing.styleMovedToRight) parts.push('voicing à la main droite');
  if (doubled.length) parts.push(`${formatHandNotes(doubled, noteLabel)} doublé${doubled.length > 1 ? 's' : ''} à la main droite`);
  if (!parts.length) return `Main gauche ${label} : rien à ajouter, ce voicing a déjà sa main gauche`;
  return `Main gauche ${label} : ${parts.join(', ')}`;
}

/**
 * Phrase décrivant ce que la démo ajoute à la carte : « Démo Gospel / worship :
 * basse D2 · A2 à la main gauche, C4 doublé à la main droite ».
 * @param {{bass: number[], doubled: number[], movedToRight: boolean, styleLabel?: string}} demo
 */
function describeDemoAdditions(demo, noteLabel = formatNoteNameWithOctave) {
  const parts = [];
  if (demo.bass.length) parts.push(`basse ${formatHandNotes(demo.bass, noteLabel)} à la main gauche`);
  if (demo.movedToRight) parts.push('voicing joué à la main droite');
  if (demo.doubled.length) parts.push(`${formatHandNotes(demo.doubled, noteLabel)} doublé${demo.doubled.length > 1 ? 's' : ''} à la main droite`);
  const keep = demo.styleId && LEFT_HAND_LABELS[demo.styleId]
    ? ` — pour la garder (favoris compris) : « + main gauche ${LEFT_HAND_LABELS[demo.styleId]} »`
    : '';
  return `Démo${demo.styleLabel ? ` ${demo.styleLabel}` : ''} : ${parts.join(', ')}${keep}`;
}

/** Menu des doublures d'octave (carte des modes Progression / Mouvement, fenêtre Filtres). */
export function renderDoublingSelect(doubling = 'none') {
  return `<select class="exercise-doubling-select" data-exercise-doubling aria-label="Doublures d'octave ajoutées au voicing">
        ${Object.entries(DOUBLING_LABELS).map(([id, label]) => `<option value="${id}"${id === doubling ? ' selected' : ''}>${id === 'none' ? 'Sans doublure' : escapeHtml(label)}</option>`).join('')}
      </select>`;
}

/**
 * Voicings disponibles pour la cible : étiquettes de technique (flèches sur la
 * technique jouée) ou, avec une top note, la liste des voicings trouvés.
 * Dans la carte (Progression / Mouvement) ou dans la colonne de droite (Accord cible).
 */
export function renderVoicingChoices(target, options = {}) {
  const voicing = target?.voicing;
  if (!voicing) return '';
  if (target.studyStep?.fixedPitches) {
    return renderVoicingCategories([], 'written', 0, 'Motif écrit', 'auto');
  }
  if (voicing.topNoteSuggestions) return renderTopNotePanel(voicing);
  const technique = voicing.technique || 'auto';
  const categories = options.categories ?? getAvailableTechniques(target.name);
  return renderVoicingCategories(categories, technique, voicing.variantIndex ?? options.variant ?? 0, voicing.variantLabel || '', options.selectedTechnique ?? technique);
}

// [Claude] — 2026-11-05 — Regroupement des techniques, porté de la maquette du
// candidat (VOICING_GROUPS) : 14 des 16 techniques y avaient un groupe tout
// trouvé, sous le même nom. `quartal` et `so_what` n'existaient pas dans sa
// maquette (il ne couvrait que 14 techniques) ; placées ici en Orchestration,
// avec cluster/upper_structure/block/stride — même registre de couleur et de
// relief harmonique, pas une structure de base ou un évidement.
const VOICING_EXPLORER_IDS = [
  'close', 'fourway_close',
  'shell', 'two_note_shell', 'rootless',
  'drop2', 'drop3', 'drop2_4', 'spread', 'open',
  'block', 'stride', 'cluster', 'upper_structure', 'quartal', 'so_what',
];

/**
 * [Claude] — 2026-11-06 — Colonne de droite du mode Accord cible, devenu un
 * explorateur libre : seulement la grille des techniques (Narcisse : trop de
 * choses affichées). Ni titres de famille (Position, Shell…) ni disposition
 * active en bas — « on le constate déjà à la lecture du voicing ». Une
 * fonction à part de renderVoicingChoices : celle-ci reste inchangée pour
 * Parcours harmonique, dont rien ne dépend ici.
 *
 * `data-technique`, `data-variant-delta` et `data-action="listen-exercise"`
 * sont les MÊMES attributs que renderVoicingCategories : handleVoicingClick
 * (main.js) les reconnaît déjà, aucun câblage JS supplémentaire n'est requis.
 *
 * @param {object} target - state.target (type 'chord')
 * @param {ReturnType<typeof getAvailableTechniques>} categories
 */
export function renderChordExplorerVoicings(target, categories) {
  const voicing = target?.voicing;
  if (!voicing || !categories) return '';
  const activeTechnique = voicing.technique || 'auto';
  const variant = voicing.variantIndex ?? 0;
  const byId = new Map(categories.map((c) => [c.id, c]));

  const button = (id) => {
    const cat = byId.get(id);
    // Une technique sans résultat n'est montrée que si elle est en cours de jeu
    // (un favori rouvert, par exemple) — jamais ajoutée au hasard dans la grille.
    if (!cat || (!cat.playable && id !== activeTechnique)) return '';
    const active = id === activeTechnique;
    const arrows = (active && cat.count > 1) ? `
        <span class="exercise-variant-arrows">
          <button class="exercise-variant-btn" type="button" data-variant-delta="-1" aria-label="Variante précédente">‹</button>
          <span class="exercise-variant-index">${variant + 1}/${cat.count}</span>
          <button class="exercise-variant-btn" type="button" data-variant-delta="1" aria-label="Variante suivante">›</button>
        </span>` : '';
    // [Claude] — 2026-11-05 — .exercise-category-tag : pas une classe visuelle
    // ici (toute l'apparence vient de .voicing-btn), mais le SÉLECTEUR que
    // handleVoicingClick (main.js) exige pour reconnaître un clic de
    // technique (`.exercise-category-tag[data-technique]`). Sans elle, le
    // clic ne fait rien : le bouton paraît actif à l'œil, mais aucune
    // disposition ne change. Repéré en cliquant Drop 2 dans le navigateur et
    // en voyant Shell rester actif.
    // [Claude] — 2026-11-06 — `<span role="button">`, pas `<button>` : les
    // flèches de variante sont elles-mêmes des `<button>` (exercise-variant-btn)
    // et le HTML interdit d'imbriquer un bouton dans un autre — le navigateur
    // refermait l'élément externe dès la première flèche rencontrée, éjectant
    // les flèches hors de la grille. Repéré en lisant le HTML rendu : les
    // boutons de variante apparaissaient comme frères de .voicing-btn, pas
    // comme enfants. renderVoicingCategories (Parcours harmonique) évite déjà
    // ce piège en utilisant un <span>.
    // La classe « disabled » (pas seulement aria-disabled) est ce que
    // handleVoicingClick regarde pour ignorer le clic — même garde que
    // renderVoicingCategories, puisqu'un <span> n'a pas de blocage natif
    // comme l'attribut HTML `disabled` d'un vrai <button>.
    const disabledAttrs = cat.playable ? '' : ' aria-disabled="true" tabindex="-1"';
    return `<span role="button" tabindex="0" class="voicing-btn exercise-category-tag${cat.playable ? '' : ' disabled'}" data-technique="${escapeHtml(id)}" data-active="${active}"${disabledAttrs} aria-pressed="${active}" title="${cat.playable ? escapeHtml(cat.label) : 'Aucun résultat avec les filtres actifs'}">
        <span class="voicing-btn-label">${escapeHtml(cat.label)}</span>
        ${arrows}
      </span>`;
  };

  // [Claude] — 2026-11-08 — Narcisse : « tu m'enlèves le mode automatique en
  // Accord cible [...] à la limite dans parcours harmonique c'est
  // compréhensible, mais dans accord cible non. » Le bouton Auto disparaît
  // d'ici (Accord cible uniquement — renderVoicingCategories, Parcours
  // harmonique, n'est pas touché) ; buildChordTarget continue de recevoir
  // state.technique tel quel, qui reste 'auto' tant qu'aucune technique n'a
  // été cliquée, résolu en silence vers la première famille disponible
  // (resolveVariants) sans qu'aucun bouton « Auto » ne soit plus montré.
  const buttonsHtml = VOICING_EXPLORER_IDS.map(button).filter(Boolean).join('');

  return `<div class="voicing-grid">${buttonsHtml}</div>`;
}

/**
 * Liste des voicings trouvés pour la top note, du plus simple au plus
 * complexe ; la description de chaque voicing reste en info-bulle.
 */
function renderTopNotePanel(voicing) {
  const { topNoteSuggestions: list, variantIndex } = voicing;
  const items = list.map((sug, i) => {
    const active = i === variantIndex ? ' active' : '';
    return `<li><button type="button" class="exercise-topnote-item${active}" data-topnote-index="${i}" title="${escapeHtml(sug.description)}">
        <span class="exercise-topnote-tech">${escapeHtml(sug.label)}</span>
        <span class="exercise-topnote-facts">${sug.noteCount} notes</span>
      </button></li>`;
  }).join('');
  return `
    <div class="exercise-topnote-panel">
      <ol class="exercise-topnote-list">${items}</ol>
    </div>`;
}

/**
 * Navigateur « accords avec cette note au sommet » : liste épurée, un bouton
 * par accord (nom + nombre de voicings), groupés par famille. Un clic charge
 * l'accord sur la carte, dont les flèches ‹ › parcourent les voicings.
 *
 * @param {ReturnType<typeof findChordsByTopNote>} results
 * @param {{ topPc: number, selected?: {rootPc: number, quality: string}|null }} options
 */
export function renderTopNoteBrowser(results, { topPc, selected = null } = {}) {
  const topName = formatPc(topPc, false);
  const groups = [];
  for (const r of results) {
    if (groups.length === 0 || groups[groups.length - 1].id !== r.group) groups.push({ id: r.group, label: r.groupLabel, chords: [] });
    groups[groups.length - 1].chords.push(r);
  }
  const rows = groups.map((g) => {
    const chords = g.chords.map((r) => {
      const isSelected = selected && selected.rootPc === r.rootPc && selected.quality === r.quality;
      const techniques = [...new Set(r.voicings.map((v) => v.shortLabel))].join(', ');
      const count = r.voicings.length;
      const title = `${count} voicing${count > 1 ? 's' : ''} : ${techniques}`;
      return `<button type="button" class="exercise-browser-chord${isSelected ? ' selected' : ''}" data-browse-root="${r.rootPc}" data-browse-quality="${escapeHtml(r.quality)}" title="${escapeHtml(title)}">`
        + `<span class="exercise-browser-name">${escapeHtml(r.name)}</span>`
        + `<span class="exercise-browser-count">${count}</span></button>`;
    }).join('');
    return `<li class="exercise-browser-group">${escapeHtml(g.label)}</li><li class="exercise-browser-grid">${chords}</li>`;
  }).join('');
  return `
    <div class="exercise-browser-head"><strong>${escapeHtml(topName)}</strong> au sommet · ${results.length} accord${results.length > 1 ? 's' : ''}</div>
    ${results.length === 0
    ? '<p class="exercise-browser-empty">Aucun voicing avec ces filtres.</p>'
    : `<ul class="exercise-browser-list" data-browser-scroll>${rows}</ul>`}`;
}

/**
 * Étiquettes de techniques. `selectedTechnique` = choix de l'utilisateur
 * ('auto' possible) ; `activeTechnique` = technique réellement jouée. En Auto,
 * l'étiquette Auto est active et la technique jouée est marquée « current »
 * (contour) avec ses flèches de variantes.
 */
function renderVoicingCategories(categories, activeTechnique, variant = 0, variantLabel = '', selectedTechnique = activeTechnique) {
  if ((!categories || categories.length === 0) && activeTechnique !== 'written') return '';
  const isAuto = selectedTechnique === 'auto';
  const written = activeTechnique === 'written';
  const autoTag = `<button type="button" class="exercise-category-tag exercise-category-auto${isAuto ? ' active' : ''}" data-technique="auto" title="${written ? 'Notes et articulation du motif de l’étude' : "L'application choisit la technique (ordre pédagogique)"}" aria-pressed="${isAuto}">${written ? 'Motif écrit' : escapeHtml(TECHNIQUE_LABELS.auto)}</button>`;
  // [Claude] — 2026-10-13 — Les techniques inapplicables à l'accord ne sont plus affichées
  // (elles apparaissaient barrées et alourdissaient la colonne) : seules les disponibles
  // restent. Une technique en cours de jeu est toujours gardée.
  const items = categories.filter((cat) => cat.playable || cat.id === activeTechnique).map((cat) => {
    const playing = cat.id === activeTechnique;
    const state = playing ? (isAuto ? ' current' : ' active') : '';
    const playable = cat.playable ? '' : ' disabled';
    const count = cat.count > 1 ? ` (${cat.count})` : '';
    const arrows = (playing && cat.count > 1)
      ? `<span class="exercise-variant-arrows">
           <button class="exercise-variant-btn" type="button" data-variant-delta="-1" aria-label="Variante précédente">‹</button>
           <span class="exercise-variant-index" title="${escapeHtml(variantLabel)}">${variant + 1}/${cat.count}</span>
           <button class="exercise-variant-btn" type="button" data-variant-delta="1" aria-label="Variante suivante">›</button>
         </span>`
      : '';
    return `<span class="exercise-category-tag${state}${playable}" data-technique="${escapeHtml(cat.id)}" title="${cat.playable ? '' : 'Non applicable à cet accord'}" aria-disabled="${!cat.playable}">${escapeHtml(cat.label)}${count}${arrows}</span>`;
  }).join('');
  return `<div class="exercise-voicing-categories">${autoTag}${items}</div>`;
}

function formatHandNotes(notes, noteLabel = formatNoteNameWithOctave) {
  if (!notes || notes.length === 0) return '—';
  return notes.map((n) => noteLabel(n)).join(' · ');
}

/** Libellé du bloc unique : une seule main quand VoicingLab n'en utilise qu'une. */
function singleHandLabel(leftHand, rightHand) {
  if (leftHand.length > 0 && rightHand.length === 0) return 'Main gauche';
  if (rightHand.length > 0 && leftHand.length === 0) return 'Main droite';
  return 'Les deux mains';
}

function renderUnifiedHand(allNames, label = 'Les deux mains') {
  return `
    <div class="exercise-hand exercise-hand-unified">
      <span class="exercise-hand-label">${escapeHtml(label)}</span>
      <span class="exercise-hand-notes">${escapeHtml(allNames || '—')}</span>
    </div>
  `;
}

function renderHandSplit(leftHand, rightHand, noteLabel = formatNoteNameWithOctave) {
  return `
    <div class="exercise-hand exercise-hand-lh">
      <span class="exercise-hand-label">Main gauche</span>
      <span class="exercise-hand-notes">${escapeHtml(formatHandNotes(leftHand, noteLabel))}</span>
    </div>
    <div class="exercise-hand exercise-hand-rh">
      <span class="exercise-hand-label">Main droite</span>
      <span class="exercise-hand-notes">${escapeHtml(formatHandNotes(rightHand, noteLabel))}</span>
    </div>
  `;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * [Claude] — 2026-11-27 — Titre d'un geste écrit : l'accord ou le lien (« Fa · dixième majeure »), plus la liste des
 * notes (Narcisse). Les notes restent épelées selon la tonalité ; le moteur d'accords est seulement lu.
 */
function gestureTitle(notes, noteLabel) {
  return writtenGestureLabel(notes, {
    name: (n) => String(noteLabel(n)).replace(/-?\d+$/, ''),
    fullName: (n) => String(noteLabel(n)),
    chord: (list) => {
      const reading = detectChord(list, { allowRootless: false });
      if (!reading || reading.symbol === '?' || reading.rootless) return null;
      const root = formatPc(reading.rootPc, false);
      return reading.isSlash ? `${root}${reading.symbol}/${formatPc(reading.bassPc, false)}` : `${root}${reading.symbol}`;
    },
  });
}
