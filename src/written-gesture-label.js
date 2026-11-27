// [Claude] — 2026-11-27 — Nom d'un geste d'un motif écrit (Exercices). Narcisse : « les motifs écrits indiquent les
// notes, pas les accords ; fais en sorte qu'il n'y ait que les accords ou le lien (octave, dixième, seconde, quinte
// majeure…) ». Module pur : l'appelant fournit le nom des notes (épelées dans la tonalité, sans octave) et la lecture
// d'accord (moteur existant, en lecture seule).

// Intervalles nommés à la française, du plus petit au double octave (en demi-tons).
const INTERVALS = [
  'unisson', 'seconde mineure', 'seconde majeure', 'tierce mineure', 'tierce majeure', 'quarte', 'triton', 'quinte',
  'sixte mineure', 'sixte majeure', 'septième mineure', 'septième majeure', 'octave',
  'neuvième mineure', 'neuvième majeure', 'dixième mineure', 'dixième majeure', 'onzième', 'onzième augmentée',
  'douzième', 'treizième mineure', 'treizième majeure', 'quatorzième mineure', 'quatorzième majeure', 'double octave',
];

/** « quinte », « dixième majeure », « double octave » ; au-delà de deux octaves, ramené d'une octave. */
export function intervalName(semitones) {
  let s = Math.abs(Math.round(Number(semitones) || 0));
  while (s > 24) s -= 12;
  return INTERVALS[s];
}

/**
 * @param {number[]} notes MIDI
 * @param {{name: (midi: number) => string, fullName?: (midi: number) => string, chord?: (notes: number[]) => string|null}} helpers
 *   name : nom de la note sans octave (« Fa », « Bb ») ; fullName : avec son numéro d'octave (« Fa3 »), pour une note
 *   seule ; chord : nom d'accord reconnu, sinon null.
 * @returns {string}
 */
export function writtenGestureLabel(notes, { name, fullName = name, chord = () => null }) {
  const sorted = [...new Set((notes || []).filter(Number.isFinite))].sort((a, b) => a - b);
  if (!sorted.length) return '';
  const pcs = [...new Set(sorted.map((n) => ((n % 12) + 12) % 12))];
  const low = sorted[0];
  // Trois notes différentes ou plus : l'accord, s'il est reconnu.
  if (pcs.length >= 3) {
    const named = chord(sorted);
    if (named) return named;
  }
  // Une seule note : la note avec son numéro d'octave (Narcisse, 27/11) ; doublée : la note et son doublement.
  if (pcs.length === 1) {
    const span = sorted.at(-1) - low;
    return span ? `${name(low)} · ${intervalName(span)}` : fullName(low);
  }
  // Deux notes différentes : le lien entre la basse et la note la plus haute de l'autre hauteur.
  if (pcs.length === 2) {
    const other = [...sorted].reverse().find((n) => (n - low) % 12 !== 0);
    return `${name(low)} · ${intervalName(other - low)}`;
  }
  // Accord non reconnu : les liens depuis la basse, plutôt qu'une liste de notes.
  const above = sorted.filter((n) => (n - low) % 12 !== 0);
  const links = [...new Set(above.map((n) => intervalName(n - low)))];
  return `${name(low)} · ${links.join(' + ')}`;
}
