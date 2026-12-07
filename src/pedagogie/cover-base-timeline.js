// [Claude] — 2026-12-07 — L'accord de base sous chaque instant de la vidéo (Narcisse : « à quel moment on
// joue ré mineur, un si bémol, un la… savoir à quel accord le lick appartient »).
//
// Seulement les accords de base, avec leur degré. Ils sont lus d'abord sur la basse de la main gauche :
// la grille fine du relevé nomme souvent un renversement ou une couleur (« Fmaj7#5/A » là où il joue La).
// Quand la basse ne suit pas les fondamentales (renversements, walking bass), on se rabat sur la grille.

import { parseChordName } from './note-roles.js';

const GROUP = 0.06;
const BASS_CEILING = 55;
const BASS_SHARE = 0.6;

const pc = (value) => ((value % 12) + 12) % 12;

/** La note la plus grave de chaque attaque groupée, côté basse. */
function bassAttacks(notes) {
  const sorted = [...notes].filter((n) => Number.isFinite(n?.midi) && Number.isFinite(n?.start))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const lows = [];
  for (const note of sorted) {
    const last = lows.at(-1);
    if (last && note.start - last.start <= GROUP) {
      if (note.midi < last.midi) Object.assign(last, { midi: note.midi, hand: note.hand });
    } else lows.push({ start: note.start, midi: note.midi, hand: note.hand });
  }
  return lows.filter((n) => n.hand === 'lh' || (!n.hand && n.midi < BASS_CEILING));
}

/**
 * @param {object[]} notes - notes du relevé (main si connue)
 * @param {{start: number, end: number, label: string}[]} grid - grille fine (explanationChords)
 * @param {{base?: object[], bases?: object[], keys?: object[]}} harmony - accords de base et tonalités datées
 * @param {number} end - fin de la musique jouée
 * @returns {{start: number, end: number, chord: string, degree: string}[]}
 */
export function baseChordTimeline(notes, grid, { base = [], bases = [], keys = [] } = {}, end = Infinity) {
  const baseAt = (t) => {
    const key = keys.find((span) => span.start <= t && span.end > t)?.key;
    return (key && bases.find((b) => b.key?.name === key.name)?.base) || base;
  };
  const byPc = (value, t) => baseAt(t).find((c) => parseChordName(c.chord)?.rootPc === value);
  const lows = bassAttacks(notes);
  let marks = lows.map((low) => ({ start: low.start, chord: byPc(pc(low.midi), low.start) })).filter((m) => m.chord);
  if (marks.length < BASS_SHARE * lows.length) {
    marks = (grid || []).map((g) => {
      const parsed = parseChordName(g.label);
      return { start: g.start, chord: parsed && (byPc(parsed.rootPc, g.start) || byPc(parsed.bassPc, g.start)) };
    }).filter((m) => m.chord);
  }
  const spans = [];
  for (const { start, chord } of marks) {
    const last = spans.at(-1);
    if (last && last.chord === chord.chord && last.degree === chord.degree) continue;
    if (last) last.end = start;
    spans.push({ start, end, chord: chord.chord, degree: chord.degree });
  }
  const lastSound = notes.reduce((max, n) => Math.max(max, Number(n?.end) || 0), 0);
  if (spans.length) spans.at(-1).end = Math.min(end, Math.max(lastSound, spans.at(-1).start));
  return spans;
}
