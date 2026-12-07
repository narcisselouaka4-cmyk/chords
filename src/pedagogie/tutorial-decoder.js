// [Claude] — 2026-12-05 — Ce que montre le prof, décodé : le NOM de l'idée, pas la liste des notes.
//
// Narcisse : « le but de Copilote, c'est de compléter les explications du pianiste, de les
// simplifier […] au lieu de dire note par note ce que fait le pianiste, regrouper, repérer un
// lien entre les notes : ce lick contient la gamme blues de Ré♭ ; ce voicing, c'est simplement
// un Ré m7 dont il a descendu d'une octave la 2e note la plus aiguë… ».
//
// teacher-voicings.js donnait déjà les rôles et la conduite des voix ; il manquait le TYPE du
// voicing (serré, drop 2, drop 3, drop 2-4, quartes…) avec sa recette en gestes, et la GAMME
// d'une ligne (fitScales, scales.js). Les faits sont calculés ici ; le modèle les explique.
// Rien de reconnu : rien n'est dit (jamais une gamme ou un voicing deviné).
//
// Module PUR, testé par test-tutorial-decoder.js.

import { guessHands } from './teacher-notes.js';
import { detectChord } from '../chord-engine/index.js';
import { frenchNoteName } from './example-guide.js';
import { noteRoles, parseChordName } from './note-roles.js';
import { fitScales } from './scales.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';

const ATTACK = 0.06;
const PHRASE_GAP = 1.2;
const MIN_LINE = 5;

const clock = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const pcOf = (n) => ((n % 12) + 12) % 12;
const ORDINAL = { 1: 'la note du haut', 2: 'la 2e note en partant du haut', 3: 'la 3e note en partant du haut', 4: 'la 4e note en partant du haut' };

/** Toutes les notes dans moins d'une octave : la position serrée. */
const isClose = (voices) => voices.length >= 3 && voices.at(-1) - voices[0] < 12
  && voices.every((m, i) => i === 0 || m - voices[i - 1] <= 5);

// Un drop se défait en remontant d'une octave ses notes les plus graves : elles retrouvent leur
// place dans la position serrée. Leur rang depuis le haut, une fois remontées, nomme le drop.
const DROP_NAMES = { '2': 'drop 2', '3': 'drop 3', '2,4': 'drop 2-4', '2,3': 'drop 2-3' };

/**
 * Le type d'un voicing et la recette pour le retrouver.
 * @param {{leftHand: number[], rightHand: number[], name?: string}} voicing
 * @returns {{type: string, recipe: string|null, rootless: boolean}|null}
 */
export function voicingType({ leftHand = [], rightHand = [], name = '' } = {}) {
  const all = [...new Set([...leftHand, ...rightHand])].sort((a, b) => a - b);
  const chord = parseChordName(name);
  const rootless = Boolean(chord) && !all.some((m) => pcOf(m) === chord.rootPc);
  // L'accord entier d'abord : dans un drop 2 à deux mains, la note de gauche EST la voix descendue.
  // Sinon, une basse seule à gauche : la forme se lit à la main droite.
  const whole = shapeOf(all, chord);
  if (whole && whole.type !== 'ouvert') return { ...whole, rootless };
  const right = rightHand.length >= 3 && leftHand.length <= 2 ? shapeOf([...new Set(rightHand)].sort((a, b) => a - b), chord) : null;
  const shape = right && right.type !== 'ouvert' ? right : whole || right;
  return shape ? { ...shape, rootless } : null;
}

function shapeOf(voices, chord) {
  if (voices.length < 3) return null;
  const gaps = voices.slice(1).map((m, i) => m - voices[i]);
  const names = (list) => list.map((m) => frenchNoteName(m, chord)).join(' ');
  if (gaps.every((g) => g === 5 || g === 6) && gaps.filter((g) => g === 5).length >= 2) {
    return { type: 'en quartes', recipe: 'des quartes empilées, sans tierce au-dessus de la basse' };
  }
  if (gaps.some((g, i) => g <= 2 && gaps[i + 1] <= 2)) return { type: 'en grappe (cluster)', recipe: 'des notes voisines serrées en secondes' };
  if (isClose(voices)) return { type: 'serré', recipe: null };
  for (const count of [1, 2]) {
    if (voices.length < 4) break;
    const lifted = voices.slice(0, count).map((m) => m + 12);
    const close = [...lifted, ...voices.slice(count)].sort((x, y) => x - y);
    if (new Set(close.map(pcOf)).size !== close.length) continue;
    if (!isClose(close)) continue;
    const ranks = lifted.map((m) => close.length - close.indexOf(m)).sort((x, y) => x - y);
    const type = DROP_NAMES[ranks.join(',')];
    if (!type) continue;
    const what = ranks.map((k) => ORDINAL[k]).join(', puis ');
    return { type, recipe: `pars de ${chord?.name || 'l\'accord'} serré (${names(close)}) et descends d'une octave ${what} (${names(lifted)})` };
  }
  return { type: 'ouvert', recipe: null };
}

/** Les notes d'une main jouées seules (hors attaques d'accord), en phrases. */
function linePhrases(notes) {
  const hands = guessHands(notes);
  const chordNotes = new Set();
  for (const n of hands) {
    const together = hands.filter((m) => Math.abs(m.start - n.start) < ATTACK);
    if (together.length >= 3) together.forEach((m) => chordNotes.add(m));
  }
  const phrases = [];
  for (const hand of ['rh', 'lh']) {
    const line = hands.filter((n) => !chordNotes.has(n) && (hand === 'lh' ? n.hand === 'lh' : n.hand !== 'lh'))
      .sort((a, b) => a.start - b.start);
    let current = [];
    for (const n of line) {
      if (current.length && n.start - current.at(-1).start > PHRASE_GAP) { phrases.push(current); current = []; }
      current.push(n);
    }
    if (current.length) phrases.push(current);
  }
  return phrases.filter((p) => p.length >= MIN_LINE).sort((a, b) => a[0].start - b[0].start);
}

const chordAt = (chords, t) => (chords || []).find((c) => Number.isFinite(c?.start) && c.start <= t + 0.05
  && (Number.isFinite(c.end) ? c.end : Infinity) > t) || null;

/**
 * La gamme d'une ligne, et la note où elle arrive.
 * @returns {{start: number, end: number, scale: string, passing: string[], arrival: string|null}|null}
 */
export function lineScale(phrase, chords = []) {
  const midis = phrase.map((n) => n.midi);
  const under = chordAt(chords, phrase[0].start);
  const chord = parseChordName(under?.label || under?.name || '');
  const hints = [chord?.rootPc, pcOf(midis.at(-1)), pcOf(midis[0])].filter(Number.isFinite);
  const best = fitScales(midis, { tonicHints: hints })[0];
  if (!best) return null;
  const last = phrase.at(-1);
  const arrivalChord = parseChordName(chordAt(chords, last.start)?.label || '');
  const role = arrivalChord ? noteRoles(arrivalChord, [last.midi])[0]?.degree : null;
  return {
    start: phrase[0].start,
    end: last.start,
    scale: best.scaleId === 'chromatic' ? 'chromatique' : best.label,
    passing: best.outside.map((pc) => frenchNoteName(60 + pc, chord).replace(/\d+$/, '')),
    arrival: role ? `${frenchNoteName(last.midi, arrivalChord).replace(/\d+$/, '')} (${role === '1' ? 'fondamentale' : role} de ${arrivalChord.name})` : null,
  };
}

const EN_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * Les accords attaqués (au moins trois notes à moins de 60 ms), par main, nommés par la grille
 * relevée si elle couvre l'instant, sinon par le moteur d'accords (lu, jamais modifié).
 * @returns {{name: string, start: number, leftHand: number[], rightHand: number[]}[]}
 */
export function attackGroups(notes, chords = []) {
  const list = guessHands(mergeTutorialNotes(notes));
  const groups = [];
  for (const n of list) {
    const last = groups.at(-1);
    if (last && n.start - last[0].start < ATTACK) last.push(n);
    else groups.push([n]);
  }
  return groups.filter((g) => g.length >= 3).map((g) => {
    const midis = g.map((n) => n.midi).sort((a, b) => a - b);
    const grid = chordAt(chords, g[0].start);
    let name = grid?.label || grid?.name || '';
    if (!name) {
      const found = detectChord(midis);
      if (found?.rootPc != null && typeof found.symbol === 'string') name = EN_ROOTS[found.rootPc] + found.symbol;
    }
    return {
      name, start: g[0].start, end: Math.min(...g.map((n) => n.end)),
      leftHand: g.filter((n) => n.hand === 'lh').map((n) => n.midi).sort((a, b) => a - b),
      rightHand: g.filter((n) => n.hand !== 'lh').map((n) => n.midi).sort((a, b) => a - b),
    };
  });
}

/**
 * Les faits décodés d'un passage, regroupés : une phrase par idée, pas une par note.
 * @param {{notes: object[], chords: object[], start?: number, end?: number, includeScaleFits?: boolean}} params
 * @returns {string[]} lignes pour le contexte du Copilote ; vide si rien n'est reconnu
 */
export function decodedLines({ notes = [], chords = [], start = 0, end = Infinity, includeScaleFits = true } = {}) {
  const inWindow = mergeTutorialNotes(notes || []).filter((n) => n.start >= start && n.start < end);
  if (!inWindow.length) return [];
  const facts = new Map();
  const remember = (id, text) => {
    const fact = facts.get(id);
    if (fact) fact.count += 1;
    else facts.set(id, { text, count: 1 });
  };

  // Voicings : les accords successifs du même type sont regroupés.
  const voicings = attackGroups(inWindow, chords).map((v) => ({ ...v, kind: voicingType(v) })).filter((v) => v.kind);
  for (let i = 0; i < voicings.length;) {
    let j = i;
    while (j + 1 < voicings.length && voicings[j + 1].kind.type === voicings[i].kind.type) j += 1;
    const group = voicings.slice(i, j + 1);
    const first = group[0];
    const span = group.length > 1 ? `${clock(first.start)}–${clock(group.at(-1).start)}` : clock(first.start);
    const names = [...new Set(group.map((v) => v.name).filter(Boolean))].slice(0, 6).join(', ');
    const rootless = group.every((v) => v.kind.rootless) ? ', sans fondamentale' : '';
    let text = `- ${span} : ${group.length > 1 ? `${group.length} accords (${names}), tous ` : `${names || 'accord'} `}en voicing ${first.kind.type}${rootless}`;
    if (first.kind.recipe) text += `. Recette : ${first.kind.recipe}`;
    remember(`voicing:${first.kind.type}`, text + '.');
    i = j + 1;
  }

  // Lignes : la gamme qui contient leurs notes ; les lignes voisines de même gamme regroupées.
  const lines = includeScaleFits ? linePhrases(inWindow).map((p) => lineScale(p, chords)).filter(Boolean) : [];
  for (let i = 0; i < lines.length;) {
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].scale === lines[i].scale) j += 1;
    const group = lines.slice(i, j + 1);
    const passing = [...new Set(group.flatMap((l) => l.passing))];
    const span = `${clock(group[0].start)}–${clock(group.at(-1).end)}`;
    const what = group.length > 1 ? `${group.length} lignes` : 'ligne';
    let text = group[0].scale === 'chromatique'
      ? `- ${span} : ${what} chromatique (aucune gamme usuelle ne la contient)`
      : `- ${span} : ${what} dans la gamme ${group[0].scale}${passing.length ? `, avec ${passing.join(', ')} en note${passing.length > 1 ? 's' : ''} de passage` : ' (toutes ses notes en font partie)'}`;
    if (group.at(-1).arrival) text += ` ; arrive sur ${group.at(-1).arrival}`;
    remember(`scale:${group[0].scale}`, text + '.');
    i = j + 1;
  }

  if (!facts.size) return [];
  const summary = [...facts.values()].sort((a, b) => b.count - a.count);
  const excerpt = [];
  let room = 1500;
  for (const { text, count } of summary) {
    const line = count > 1 ? `${text} Repéré dans ${count} passages.` : text;
    if (line.length > room) continue;
    excerpt.push(line);
    room -= line.length + 1;
  }
  return ['', '## Ce que l\'application reconnaît ici (calculé d\'après ses notes : à expliquer simplement, sans liste de notes)',
    ...excerpt,
    ...(excerpt.length < summary.length ? [`${summary.length - excerpt.length} autres types repérés dans le relevé.`] : []),
    includeScaleFits
      ? 'Pars de l\'idée (le nom de la gamme ou du voicing), puis comment la retrouver au clavier ; relie-la à ce que dit le prof. N\'ajoute pas de gamme ni de type de voicing qui ne figure pas ici.'
      : 'Pars du type de voicing calculé et explique comment le retrouver au clavier.'];
}
