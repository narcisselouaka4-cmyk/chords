// [Claude] — 2026-12-07 — L'accord de base sous chaque instant : lu sur la basse de la main gauche,
// la grille fine seulement quand la basse ne suit pas les fondamentales.
import assert from 'node:assert/strict';
import { baseChordTimeline } from './cover-base-timeline.js';

const base = [{ chord: 'Dm', degree: 'i' }, { chord: 'Gm', degree: 'iv' }, { chord: 'Bb', degree: 'VI' }, { chord: 'A', degree: 'V' }];
const note = (midi, start, hand, end = start + 0.5) => ({ midi, start, end, hand });
// Octave de basse puis accord au médium, Dm → Gm → B♭ → A ; la main droite joue au-dessus.
const notes = [
  note(38, 0, 'lh'), note(50, 0, 'lh'), note(62, 0.6, 'lh'), note(74, 0.2, 'rh'),
  note(43, 1.3, 'lh'), note(55, 1.3, 'lh'), note(55, 1.9, 'lh'), note(80, 1.5, 'rh'),
  note(34, 2.6, 'lh'), note(46, 2.6, 'lh'), note(58, 3.2, 'lh'),
  note(33, 3.9, 'lh'), note(45, 3.9, 'lh'), note(57, 4.5, 'lh', 5.2),
];
// La grille fine se trompe (« Fmaj7#5/A ») : la basse La l'emporte.
const grid = [{ start: 3.9, end: 5.2, label: 'Fmaj7#5/A' }];
assert.deepEqual(baseChordTimeline(notes, grid, { base }, 6).map(({ start, end, chord, degree }) => [start, end, chord, degree]),
  [[0, 1.3, 'Dm', 'i'], [1.3, 2.6, 'Gm', 'iv'], [2.6, 3.9, 'Bb', 'VI'], [3.9, 5.2, 'A', 'V']]);

// Basse en walking (pas les fondamentales) : la grille fine sert de repli.
const walking = [note(40, 0, 'lh'), note(41, 0.5, 'lh'), note(42, 1, 'lh'), note(44, 1.5, 'lh', 2)];
assert.deepEqual(baseChordTimeline(walking, [{ start: 0, end: 1, label: 'Dm7' }, { start: 1, end: 2, label: 'Gm/D' }], { base }, 2)
  .map(({ chord }) => chord), ['Dm', 'Gm']);
console.log('✅ accords de base datés');
