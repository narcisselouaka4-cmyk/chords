import assert from 'node:assert/strict';
import { analyzeCover, asksWhyItWorks, coverAnalysisLines, coverScaleLines, coverWhyLines, prioritizeCoverTechniques } from './cover-analysis.js';
import { transposeCoverAnalysis } from './cover-transposition.js';
import { coverPerformanceTimeline, coverTechniqueCandidates, datedTechniqueTimeline, leftHandMotifs } from './cover-techniques.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';
import { SCALES, extractScaleRequest } from './scales.js';
import { coverPerformanceParts } from './cover-form.js';

const grid = (labels, step = 1, start = 0) => labels.map((label, i) => ({ label, start: start + i * step, end: start + (i + 1) * step }));
const attack = (midis, start, hand = 'rh', duration = 0.4) => midis.map((midi) => ({ midi, hand, start, end: start + duration }));
const line = (midis, start, step, hand = 'rh', duration = 0.12) => midis.flatMap((m, i) => attack([m], start + i * step, hand, duration));
const found = ({ notes = [], chords = [], key = { rootPc: 0, minor: false } }) =>
  coverTechniqueCandidates(mergeTutorialNotes(notes), chords, key).candidates;
const pair = (id, yes, no) => {
  assert.ok(found(yes).some((t) => t.id === id), id + ' attendu');
  assert.ok(!found(no).some((t) => t.id === id), id + ' attendu absent');
  console.log('✓', id, 'cas net et cas proche');
};

const base = analyzeCover({ chords: grid(['C', 'C/E', 'Dm7', 'Fmaj7', 'Db7', 'C', 'E7', 'Am', 'G7', 'C'], 2), key: 'C' });
assert.deepEqual(base.base.map(({ degree, chord }) => [degree, chord]), [['I', 'C'], ['IV', 'F'], ['V', 'G'], ['vi', 'Am']]);
assert.equal(base.base.find((c) => c.degree === 'vi').seconds, 4);
assert.equal(base.base.find((c) => c.degree === 'V').seconds, 4);

const repeats = grid(['C', 'F', 'G7', 'Am', 'C', 'F', 'G7', 'Am', 'C', 'F', 'G7', 'Am'], 3);
const transposed = grid(['Db', 'Gb', 'Ab7', 'Bbm', 'Db', 'Gb', 'Ab7', 'Bbm'], 3, 36);
const song = analyzeCover({ chords: [...repeats, ...transposed, ...repeats.map((c) => ({ ...c, start: c.start + 60, end: c.end + 60 }))] });
assert.equal(song.key.name, 'Do majeur');
assert.equal(song.parts.find((p) => p.key?.rootPc === 1).start, 36);
assert.equal(song.parts.findLast((p) => p.key?.rootPc === 1).end, 60);
assert.deepEqual(song.keys.filter((p) => p.key.rootPc === 1).map(({ start, end }) => [start, end]), [[36, 60]]);
assert.deepEqual(song.parts.map(({ name }) => name), ['Verse', 'Bridge', 'Verse']);
assert.match(song.parts[1].reason, /Changement de tonalité/);
const announced = analyzeCover({ chords: repeats, transcript: [{ start: 0, text: 'Voici le refrain.' }] });
assert.equal(announced.parts[0].name, 'Chorus');
assert.match(announced.parts[0].reason, /annoncé/);
const spokenWithin = analyzeCover({ chords: repeats, transcript: [
  { start: 0, text: 'Voici le couplet.' }, { start: 15, text: 'On passe au pré-refrain.' },
] });
assert.deepEqual(spokenWithin.parts.map(({ name, start }) => [name, start]), [['Verse', 0], ['Pre-chorus', 15]]);
assert.deepEqual(analyzeCover({ chords: repeats }).order, ['I', 'IV', 'V', 'vi']);
const fragmented = [0, 14, 24, 35, 44, 53].flatMap((start) => grid(['C', 'F', 'G7', 'C'], 1.5, start));
const short = analyzeCover({ chords: fragmented, duration: 60 });
assert.ok(short.parts.length >= 1 && short.parts.length <= 2);
assert.equal(short.parts[0].start, 0);
assert.equal(short.parts.at(-1).end, 59);
const isolated = analyzeCover({ chords: [...grid(['C', 'F', 'G7', 'C'], 5), ...grid(['C', 'F', 'G7', 'C'], 5, 23)] });
assert.equal(isolated.parts.length, 1, 'Une respiration de 3 s ne crée pas une partie');
const cut = analyzeCover({ chords: repeats, coverage: [{ start: 0, end: 9 }, { start: 18, end: 36 }], duration: 40 });
assert.ok(cut.partial && cut.parts.every((p) => p.end <= 9 || p.start >= 18));
assert.match(coverAnalysisLines(cut).join('\n'), /Relevé partiel/);
const unavailable = analyzeCover({ chords: repeats, notes: attack([57, 62, 65, 72], 1), duration: 40, coverage: [] });
assert.deepEqual([unavailable.partial, unavailable.parts.length, unavailable.summary.length], [true, 0, 0]);

const duplicates = mergeTutorialNotes([...attack([60], 0), ...attack([60], 0.06, 'lh', 0.6), ...attack([60], 0.08)]);
assert.deepEqual(duplicates.map((n) => [n.start, Math.round(n.end * 100)]), [[0, 66], [0.08, 48]]);
const sparse = analyzeCover({ notes: attack([57, 62, 65, 72], 150), duration: 151 });
assert.equal(sparse.summary[0].firstMinutes[0], '2:30');
assert.deepEqual(analyzeCover({ notes: attack([57, 62, 65, 72], 0), fromSound: true }).summary, []);

pair('sus-chords', { chords: grid(['Gsus4', 'G7', 'C']) }, { chords: grid(['G11', 'G7', 'C']) });
assert.match(found({ chords: grid(['Gsus4', 'G7']) }).find((t) => t.id === 'sus-chords').detail, /se résout/);
pair('passing-diminished', { chords: grid(['Cm9', 'C#dim', 'Dmaj7']) }, { chords: grid(['Cm9', 'C#dim', 'Em7']) });
pair('backdoor-progression', { chords: grid(['Fm7', 'Bb7', 'Cmaj7']) }, { chords: grid(['Fm7', 'Bbmaj7', 'Cmaj7']) });
pair('turnaround', { chords: grid(['Cmaj7', 'Am7', 'Dm7', 'G7', 'C']) }, { chords: grid(['Cmaj7', 'Am7', 'Dm7', 'G7', 'Em']) });
pair('modal-interchange', { chords: grid(['C', 'Fm7', 'C']) }, { chords: grid(['C', 'Fmaj7', 'C']) });
pair('gospel-walk-up', { chords: grid(['C', 'Dm7', 'C/E', 'Fmaj7']) }, { chords: grid(['C', 'Dm7', 'Em7', 'Fmaj7']) });
pair('bass-line-inversions', { chords: grid(['C', 'Dm7', 'C/E', 'Fmaj7']) }, { chords: grid(['C', 'Dm7', 'C/G', 'Fmaj7']) });
const walk = { notes: line([36, 38, 40, 41, 43, 45], 0, 0.45, 'lh'), chords: grid(['C', 'F', 'G'], 0.9) };
pair('walking-bass', walk, { ...walk, notes: line([36, 43, 36, 43, 36, 43], 0, 0.45, 'lh') });
pair('walking-bass', walk, { ...walk, notes: line([36, 38, 40, 41, 43, 45], 0, 0.13, 'lh') });
pair('pedal-point', { notes: attack([36], 0, 'lh', 3), chords: grid(['C', 'Dm7/C', 'F/C']) },
  { notes: line([36, 36, 36], 0, 1, 'lh', 0.2), chords: grid(['C', 'Dm7/C', 'F/C']) });
const stride = [[36], [53, 57, 60], [40], [55, 59, 62], [38], [55, 60, 64]];
pair('stride', { notes: stride.flatMap((p, i) => attack(p, i * 0.45, 'lh')) },
  { notes: stride.flatMap((p, i) => attack(p.map((m) => m < 48 ? m + 12 : m), i * 0.45, 'lh')) });
const strideAnalysis = analyzeCover({ notes: stride.flatMap((p, i) => attack(p, i * 0.45, 'lh')) });
assert.deepEqual(strideAnalysis.techniques.filter((t) => t.id === 'stride').map((t) => t.scope), ['lh']);
const alternateOctaves = [[31, 43], [54, 57], [33, 45], [57, 61], [38, 50], [62, 65, 69]];
const slowStride = alternateOctaves.flatMap((p, i) => attack(p, i * 0.62, 'lh'));
assert.ok(found({ notes: slowStride })
  .some((t) => t.id === 'stride' && t.term === 'Stride (oom-pah)'), 'Trois alternances d’octaves et de dyades à la pulsation');
pair('shell-voicing', { notes: attack([48, 52, 58], 0), chords: grid(['C7']) },
  { notes: attack([48, 52, 55], 0), chords: grid(['C7']) });
pair('rootless-voicing', { notes: attack([52, 57, 58, 62], 0), chords: grid(['C13']) },
  { notes: [...attack([36], 0, 'lh', 1), ...attack([52, 57, 58, 62], 0.2)], chords: grid(['C13']) });
pair('quartal-voicing', { notes: attack([50, 55, 60, 65], 0) }, { notes: attack([50, 54, 60, 65], 0) });
pair('cluster', { notes: attack([60, 61, 63, 67], 0) }, { notes: attack([60, 61, 65, 67], 0) });
assert.ok(!found({ notes: [...attack([60, 61], 1, 'rh', 0.08), ...attack([62], 1.05)] }).some((t) => t.id === 'cluster'));
pair('drop-2', { notes: attack([57, 62, 65, 72], 0), chords: grid(['Dm7']) },
  { notes: attack([62, 65, 69, 72], 0), chords: grid(['Dm7']) });
pair('drop-3', { notes: attack([53, 62, 69, 72], 0), chords: grid(['Dm7']) },
  { notes: attack([57, 62, 65, 72], 0), chords: grid(['Dm7']) });
pair('drop-2-4', { notes: attack([50, 57, 65, 72], 0), chords: grid(['Dm7']) },
  { notes: attack([62, 65, 69, 72], 0), chords: grid(['Dm7']) });
pair('drop-2-3', { notes: attack([53, 57, 62, 72], 0), chords: grid(['Dm7']) },
  { notes: attack([62, 65, 69, 72], 0), chords: grid(['Dm7']) });
const octaves = [60, 62, 64].flatMap((m, i) => attack([m, m + 12], i * 0.4));
const occasionalOctaves = [...octaves, ...line([64, 65, 67, 69, 71, 72], 2, 0.4, 'rh', 0.4)];
pair('octaves', { notes: occasionalOctaves }, { notes: octaves });
pair('grace-notes', { notes: [...attack([63], 0, 'rh', 0.08), ...attack([64], 0.09)] },
  { notes: [...attack([63], 0, 'rh', 0.12), ...attack([64], 0.22)] });
const montuno = (times) => [0, 1, 2].flatMap((repeat) => times.flatMap((time, i) =>
  attack([48 + i * 2, 60 + i * 2], repeat * 1.2 + time, 'lh', 0.12)));
pair('montuno', { notes: montuno([0, 0.2, 0.6, 0.8]) }, { notes: montuno([0, 0.3, 0.6, 0.9]) });
pair('ostinato', { notes: montuno([0, 0.3, 0.6, 0.9]) },
  { notes: montuno([0, 0.3, 0.6, 0.9]).slice(0, -4) });

for (const id of ['major', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian', 'harmonic-minor',
  'melodic-minor', 'phrygian-dominant', 'double-harmonic', 'hungarian-minor', 'blues', 'major-blues', 'major-pentatonic',
  'minor-pentatonic', 'bebop-major', 'bebop-dominant', 'altered', 'lydian-dominant', 'locrian-2']) {
  const { intervals } = SCALES.find((s) => s.id === id);
  const midis = [...intervals, 12].map((n) => n + 60);
  pair('scale-' + id, { notes: line(midis, 0, 0.25), chords: grid(['C'], 3) },
    { notes: line(midis.slice(0, -1), 0, 0.25), chords: grid(['C'], 3) });
}
assert.equal(extractScaleRequest('gamme double harmonique de Do').scaleId, 'double-harmonic');
assert.equal(extractScaleRequest('gamme mineure hongroise de Do').scaleId, 'hungarian-minor');

const independent = coverTechniqueCandidates(mergeTutorialNotes([...walk.notes, ...line([65, 64, 67, 69, 67, 71], 0.16, 0.33)]),
  walk.chords, { rootPc: 0, minor: false });
const timeline = datedTechniqueTimeline(independent.candidates, independent.rh, 3, independent.lh);
assert.ok(timeline.some((t) => t.scope === 'lh' && t.id === 'walking-bass'));
assert.ok(timeline.some((t) => t.scope === 'rh'));
assert.ok(timeline.every((t) => t.end - t.start >= 0.48 - 1e-6));
for (const a of timeline) for (const b of timeline) {
  if (a !== b && (a.scope === 'both' || b.scope === 'both' || a.scope === b.scope)) {
    assert.ok(a.end <= b.start || b.end <= a.start);
  }
}
const linked = analyzeCover({ notes: attack([57, 62, 65, 72], 1), chords: grid(['Dm7'], 2) });
assert.ok(linked.techniques.length && linked.techniques.every((t) => t.scope === 'rh'));
console.log('✓ Analyse harmonique, continuité, couverture, portée des mains, déduplication et son seul');

pair('repeated-note', { notes: line([72, 76, 72, 77, 72, 74], 1, 0.22) },
  { notes: line([72, 76, 72, 77, 73, 74], 1, 0.22) });
pair('chromatic-neighbor', { notes: line([74, 73, 74], 10, 0.22) },
  { notes: line([72, 73, 74], 10, 0.22) });
pair('arpeggio', { notes: line([60, 64, 67, 72], 10, 0.2) },
  { notes: line([60, 62, 64, 67], 10, 0.2) });
const cluster = attack([31, 32, 34], 10, 'lh');
const finale = analyzeCover({ notes: [...attack([48, 60], 8, 'lh'), ...cluster], duration: 12 });
assert.ok(finale.summary.some((t) => t.id === 'final-cluster'));
assert.ok(!analyzeCover({ notes: [...cluster, ...attack([48, 60], 13)], duration: 14 }).summary
  .some((t) => t.id === 'final-cluster'));
assert.ok(!analyzeCover({ notes: [...attack([31, 37, 43], 10, 'lh')], duration: 12 }).summary
  .some((t) => t.id === 'final-cluster'));
assert.ok(!analyzeCover({ notes: cluster, duration: 14, coverage: [{ start: 0, end: 12 }] }).summary
  .some((t) => t.id === 'final-cluster'));
assert.deepEqual(analyzeCover({ chords: grid(['A7', 'Dm', 'Gm', 'Bb', 'A7', 'Dm', 'Gm', 'Bb', 'A7', 'Dm', 'Gm', 'Bb', 'A7'], 1.3) }).order,
  ['i', 'iv', 'VI', 'V']);

const arpeggiatedCycle = [[38, 65, 69], [43, 70, 74], [46, 65, 74], [45, 61, 64]];
const performed = Array.from({ length: 16 }, (_, i) =>
  arpeggiatedCycle[i % 4].map((midi, j) => ({ midi, start: i * 1.5 + j * 0.1, end: (i + 1) * 1.5,
    hand: j === 0 ? 'lh' : 'rh' }))).flat();
for (const chords of [[], [{ start: 0, end: 24, label: 'D', midis: [38, 50] }], [{ start: 0, end: 24, label: 'Dm' }]]) {
  const inferred = analyzeCover({ notes: performed, chords });
  assert.equal(inferred.key?.name, 'Ré mineur');
  assert.deepEqual(inferred.order, ['i', 'iv', 'VI', 'V']);
  assert.deepEqual(inferred.order.map((degree) => inferred.base.find((c) => c.degree === degree).chord), ['Dm', 'Gm', 'Bb', 'A']);
}
const onlyMelody = analyzeCover({ notes: line([74, 74, 74, 74], 1, 0.4) });
assert.equal(onlyMelody.key, null, 'Une hauteur répétée n’établit ni tonalité ni accord');
assert.equal(onlyMelody.base.length, 0);
assert.match(onlyMelody.harmonyLimit, /assez d’indices/);
const repeated = analyzeCover({ notes: line([72, 76, 72, 77, 72, 74], 1, 0.22) });
assert.equal(repeated.summary.find((t) => t.id === 'repeated-note')?.term, 'Repeated note (pivot)');
const pivotOverChords = analyzeCover({ notes: line([74, 77, 74, 79, 74, 81], 1, 0.28),
  chords: grid(['Dm', 'Gm', 'Bb', 'A', 'Dm', 'Gm', 'Bb', 'A'], 0.6, 1) });
const pivot = pivotOverChords.summary.find((t) => t.id === 'repeated-note').occurrences[0];
assert.match(pivot.effect, /Ré.*Dm → Gm/);
assert.match(pivot.reuse, /C → Am → F → G/);
assert.match(coverAnalysisLines(pivotOverChords).join('\n'), /À essayer au piano/);

const scaleKey = { rootPc: 2, minor: true };
const scaleChords = grid(['Dm', 'Gm', 'Bb', 'A'], 1.5);
const scalePart = (classes, start = 0, hand = 'rh') =>
  line(Array.from({ length: 18 }, (_, i) => 62 + classes[i % classes.length]), start, 1 / 3, hand);
function playedScales(notes, chords = scaleChords, end = 6, loops = []) {
  return coverTechniqueCandidates(mergeTutorialNotes(notes), chords, scaleKey, { range: { start: 0, end, loops } })
    .candidates.filter((t) => t.scaleRange);
}
const scaleCases = [
  ['blues', 'Blues scale', [0, 7, 5, 6, 3, 10]],
  ['harmonic-minor', 'Harmonic minor', [0, 7, 3, 5, 11, 8, 2]],
  ['aeolian', 'Natural minor', [0, 7, 3, 5, 2, 10, 8]],
  ['dorian', 'Dorian', [0, 9, 3, 5, 7, 10, 2]],
  ['minor-pentatonic', 'Minor pentatonic', [0, 7, 3, 5, 10]],
];
for (const [id, term, notes] of scaleCases) {
  const found = playedScales(scalePart(notes));
  assert.deepEqual(found.map((t) => [t.id, t.term, t.hand, t.start, t.end]), [[`scale-${id}`, `${term} (Ré)`, 'rh', 0, 6]]);
  assert.deepEqual(found[0].keys, notes.map((n) => 62 + n).sort((a, b) => a - b));
}
const blues = scaleCases[0][2];
const chorus = [...scalePart(blues), ...scalePart(blues, 6)];
const loop = { start: 0, end: 12, period: 6, starts: [0, 6] };
assert.deepEqual(playedScales(chorus, scaleChords, 12, [loop]).map(({ start, end }) => [start, end]), [[0, 12]]);
assert.ok(!playedScales(scalePart(blues)).some((t) => /bebop|major-blues/.test(t.id)), 'Le bebop ne gagne pas par inclusion');
assert.ok(!playedScales(scalePart([0, 7, 3, 5, 10, 2, 8]).map((n, i) => i < 2 ? { ...n, midi: 71 } : n))
  .some((t) => t.id === 'scale-dorian'), 'Deux si naturels ne prouvent pas le dorien');
const leftScale = scalePart([0, 3, 5, 6, 7, 10, 7, 6, 5, 3], 0, 'lh');
assert.equal(playedScales(leftScale)[0]?.hand, 'lh', 'La main gauche est retenue quand elle joue une ligne');
const leftComping = grid(['Dm', 'Gm', 'Bb', 'A'], 1.5).flatMap(({ start }, i) => attack([[38, 41, 45], [43, 46, 50], [46, 50, 53], [45, 49, 52]][i], start, 'lh', 1));
assert.ok(!playedScales(leftComping).length, 'Les accords d’accompagnement ne suffisent pas à établir une gamme');
const bluesCover = analyzeCover({ notes: chorus, chords: [...scaleChords, ...grid(['Dm', 'Gm', 'Bb', 'A'], 1.5, 6)], key: 'Dm', duration: 12 });
assert.equal(bluesCover.summary[0].id, 'scale-blues');
assert.match(coverScaleLines(bluesCover, { start: 2, end: 6 }).join('\n'), /Blues scale \(Ré\).*main droite.*La♭.*♭5 sur Dm.*♭9 sur Gm.*♭7 sur Bb/);
assert.deepEqual(coverScaleLines(bluesCover, { start: 13, end: 15 }), []);
const movedBlues = transposeCoverAnalysis(bluesCover, 5);
assert.equal(movedBlues.key.name, 'Sol mineur');
assert.equal(movedBlues.key.originalName, 'Ré mineur');
assert.equal(movedBlues.displaySummary[0].term, 'Blues scale (Sol)');
assert.match(coverScaleLines(movedBlues).join('\n'), /Blues scale \(Sol\).*Si♭.*Ré♭.*♭5 sur Gm.*♭9 sur Cm.*♭7 sur Eb/);
assert.equal(bluesCover.key.name, 'Ré mineur');
const scale = playedScales(scalePart(blues))[0];
const gesture = { id: 'run', term: 'Run', start: 2, end: 3, hand: 'rh', keys: [67] };
assert.deepEqual(datedTechniqueTimeline([scale, gesture], [], 6).map(({ id, scope, start, end }) => [id, scope, start, end]), [
  ['scale-blues', 'rh', 0, 2], ['run', 'rh', 2, 3], ['scale-blues', 'rh', 3, 6],
]);
console.log('✓ Gammes datées par main, rôle de la note bleue et retour après un geste bref');

const bassGroups = (pairs, step) => pairs.map(([low, high], i) => ({
  start: i * step, end: i * step + step * 0.84, notes: attack([low, high], i * step, 'lh', step * 0.84),
}));
const bassline = [[38, 50], [43, 55], [46, 58], [45, 57]];
assert.deepEqual(leftHandMotifs(bassGroups(bassline, 1.3), [], { pulse: 0.65 }).map((t) => t.id), ['octave-bass']);
assert.deepEqual(leftHandMotifs(bassGroups([bassline[0], ...bassline.slice(0, 3)], 0.65), [], { pulse: 0.65 }).map((t) => t.id), ['pulsing-octaves']);
const slowGroups = bassGroups(alternateOctaves.map((notes) => notes.slice(0, 2)), 0.62);
assert.deepEqual(leftHandMotifs(slowGroups, [], { pulse: 1.24 }).map((t) => t.id), ['stride']);
const notes = mergeTutorialNotes([...slowStride, ...scalePart(blues, 0), ...line([81, 77], 7, .2)]);
const named = found({ notes: slowStride }).find((t) => t.id === 'stride');
const coverage = coverPerformanceTimeline(notes, [named, scale]);
let coveredUntil = notes[0].start;
for (const item of coverage) {
  assert.ok(item.start <= coveredUntil, 'La bande couvre la reprise après une respiration');
  coveredUntil = Math.max(coveredUntil, item.end);
}
assert.equal(coveredUntil, notes.at(-1).end);
assert.ok(coverage.some((t) => t.id === 'stride' && t.scope === 'lh'));
assert.ok(coverage.some((t) => t.id === 'scale-blues' && t.scope === 'rh'));
assert.ok(coverage.some((t) => t.id === 'melodic-line' && t.scope === 'rh'));
const fullCover = analyzeCover({ notes, chords: scaleChords, key: 'Dm', duration: 7.5 });
const rows = [
  { id: 'bass-notes', occurrences: [{ start: 100, end: 102.5 }] },
  { id: 'twice', occurrences: [{ start: 7, end: 9 }, { start: 20, end: 22 }] },
  { id: 'pulsing-octaves', occurrences: [{ start: 2, end: 10 }] },
  { id: 'overlap', occurrences: [{ start: 55, end: 58 }, { start: 56, end: 58.5 }] },
];
assert.deepEqual(prioritizeCoverTechniques(rows, 110).map(({ id, seconds }) => [id, seconds]),
  [['pulsing-octaves', 8], ['twice', 4]]);
const tail = mergeTutorialNotes(attack([41], 100, 'lh', 2.5));
const bassTail = { id: 'bass-notes', term: 'Bass notes', start: 100, end: 102.5, hand: 'lh', bassMotif: true };
assert.ok(coverPerformanceTimeline(tail, [bassTail])
  .some((t) => t.id === 'bass-notes' && t.start === 100 && t.end === 102.5));
assert.ok(fullCover.displaySummary.every((t) => !['repeated-note', 'grace-notes', 'ostinato', 'shell-voicing', 'arpeggio', 'octaves'].includes(t.id)));

// [Claude] — 2026-12-07 — Les motifs de main gauche tenus découpent les parties : les octaves du début
// prolongent l'intro, les octaves à chaque temps font la montée, deux cases voisines du même nom fusionnent.
const textured = coverPerformanceParts({ key: null }, [], [
  { name: 'Intro', start: 0, end: 4 }, { name: 'Boucle', start: 4, end: 40 },
], { techniques: [
  { term: 'Octave bass', bassMotif: true, start: 4, end: 9 },
  { term: 'Pulsing octaves', bassMotif: true, start: 20, end: 30 },
] });
assert.deepEqual(textured.map(({ name, start, end }) => [name, start, end]),
  [['Intro', 0, 9], ['Verse', 9, 20], ['Build-up', 20, 30], ['Verse', 30, 40]]);

// [Claude] — 2026-12-07 — « Pourquoi ça marche ? » : une technique par main à l'instant demandé, rien hors relevé.
const whyAnalysis = {
  parts: [{ name: 'Verse', start: 0, end: 20 }],
  summary: [
    { id: 'scale-blues', term: 'Blues scale (Ré)', occurrences: [{ start: 0, end: 20, hand: 'rh', effect: 'La♭ colore.', reuse: 'Garde cette gamme.' }] },
    { id: 'stride', term: 'Stride (oom-pah)', occurrences: [{ start: 5, end: 15, hand: 'lh', effect: 'Basse puis accord.', reuse: 'Alterne.' }] },
  ],
};
assert.ok(asksWhyItWorks('Pourquoi ça marche ?'));
assert.ok(!asksWhyItWorks('Analyse le jeu du pianiste.'));
assert.deepEqual(coverWhyLines(whyAnalysis, 10), [
  '**À 0:10**, dans la partie Verse :',
  '- **Blues scale (Ré)**, main droite (0:00–0:20) : La♭ colore. À essayer : garde cette gamme.',
  '- **Stride (oom-pah)**, main gauche (0:05–0:15) : Basse puis accord. À essayer : alterne.',
]);
assert.deepEqual(coverWhyLines(whyAnalysis, 30), []);
