import { guessHands } from './teacher-notes.js';
import { frenchNoteName } from './example-guide.js';
import { parseChordName } from './note-roles.js';
import { chordFamily } from './tutorial-transfer.js';
import { attackGroups, voicingType } from './tutorial-decoder.js';
import { detectTechniques } from './tutorial-techniques.js';
import { SCALES, scaleLabel } from './scales.js';

const pc = (n) => (n + 120) % 12;
const unique = (values) => [...new Set(values)].sort((a, b) => a - b);
const MIN_LABEL = 0.48;
const LH_PATTERNS = new Set(['walking-bass', 'stride', 'montuno', 'ostinato']);

export function techniqueFamily(id = '') {
  if (id === 'montuno') return 'latin';
  if (LH_PATTERNS.has(id) || ['pedal-point', 'bass-line-inversions'].includes(id)) return 'bass';
  if (/^(?:scale-|run$|sequence$|octaves$|arpeggio$|repeated-note$|chromatic-neighbor$|melodic-line$|grace-notes$|enclosure$|chromatic-approach$)/.test(id)) return 'line';
  if (/^(?:drop-|.*voicing$|cluster$|final-cluster$|block-chords$|upper-structure$)/.test(id)) return 'voicing';
  return 'harmony';
}
const SHAPES = {
  'drop 2': ['drop-2', 'Drop 2'], 'drop 3': ['drop-3', 'Drop 3'],
  'drop 2-4': ['drop-2-4', 'Drop 2–4'], 'drop 2-3': ['drop-2-3', 'Drop 2–3'],
  'en quartes': ['quartal-voicing', 'Quartal voicing'],
};
const SCALE_TERMS = {
  major: 'Ionian', dorian: 'Dorian', phrygian: 'Phrygian', lydian: 'Lydian',
  mixolydian: 'Mixolydian', aeolian: 'Aeolian', locrian: 'Locrian',
  'harmonic-minor': 'Harmonic minor', 'melodic-minor': 'Melodic minor',
  'phrygian-dominant': 'Phrygian dominant', 'double-harmonic': 'Double harmonic',
  'hungarian-minor': 'Hungarian minor', blues: 'Blues scale', 'major-blues': 'Major blues scale',
  'major-pentatonic': 'Major pentatonic', 'minor-pentatonic': 'Minor pentatonic',
  'bebop-major': 'Major bebop', 'bebop-dominant': 'Dominant bebop', altered: 'Altered scale',
  'lydian-dominant': 'Lydian dominant', 'locrian-2': 'Locrian natural 2',
};
const WEIGHTS = {
  montuno: 10, 'walking-bass': 10, stride: 10, 'block-chords': 9, 'upper-structure': 9,
  'backdoor-progression': 9, 'gospel-walk-up': 9, 'drop-2': 8, 'drop-3': 8,
  'drop-2-4': 8, 'drop-2-3': 8, 'passing-diminished': 8, ostinato: 8, turnaround: 8,
  'quartal-voicing': 7, 'tritone-sub': 7, 'pedal-point': 7, 'sus-chords': 7, 'rootless-voicing': 7,
  'grace-notes': 6, 'bass-line-inversions': 6, 'modal-interchange': 6, sequence: 6,
  'secondary-dominant': 5, 'shell-voicing': 5, cluster: 5, 'chromatic-approach': 5,
  enclosure: 5, octaves: 4, 'repeated-note': 7, 'chromatic-neighbor': 6, arpeggio: 6, 'final-cluster': 9, run: 4, 'approach-chord': 3, 'melodic-line': 0,
};
const priority = (t) => WEIGHTS[t.id] ?? 6;

function fact(id, term, detail, start, end, keys = [], hand) {
  return { id, term, detail, start, end, keys: unique(keys), ...(hand ? { hand } : {}) };
}

function attacks(notes) {
  const groups = [];
  for (const note of notes) {
    const last = groups.at(-1);
    if (last && note.start - last.start < 0.06) {
      last.notes.push(note);
      last.end = Math.max(last.end, note.end);
    } else groups.push({ start: note.start, end: note.end, notes: [note] });
  }
  return groups;
}

const pitches = (a) => unique(a.notes.map((n) => n.midi));
const patternFact = (id, term, detail, items, hand) => fact(id, term, detail,
  items[0].start, items.at(-1).end, items.flatMap(pitches), hand);
const adjacent = (items, max) => items.every((a, i) => !i || a.start - items[i - 1].start <= max);
const windows = (items, length) => items.slice(length - 1).map((_, i) => items.slice(i, i + length));

function clusterFacts(notes, final) {
  const groups = attacks(notes);
  const last = groups.at(-1);
  return groups.flatMap((group) => {
    const sorted = [...group.notes].sort((a, b) => a.midi - b.midi);
    const cluster = windows(sorted, 3).find(([a, b, c]) => b.midi > a.midi && b.midi - a.midi <= 2
      && c.midi > b.midi && c.midi - b.midi <= 2
      && Math.max(a.start, b.start, c.start) - Math.min(a.start, b.start, c.start) <= 0.035
      && Math.min(a.end, b.end, c.end) - Math.max(a.start, b.start, c.start) >= 0.16);
    if (!cluster) return [];
    const ending = final && group.start >= last.start - 2 && cluster.at(-1).midi <= 48;
    return [fact(ending ? 'final-cluster' : 'cluster', ending ? 'Final cluster' : 'Cluster',
      'Trois notes voisines sonnent ensemble et créent un frottement.',
      Math.max(...cluster.map((n) => n.start)), Math.min(...cluster.map((n) => n.end)), cluster.map((n) => n.midi))];
  });
}

function voicingFacts(notes, chords) {
  const out = [];
  for (const group of attackGroups(notes, chords)) {
    const all = unique([...group.leftHand, ...group.rightHand]);
    const shape = voicingType(group);
    const entry = SHAPES[shape?.type];
    const chord = parseChordName(group.name);
    const intervals = chord && unique(all.map((m) => pc(m - chord.rootPc)));
    const dropSupported = intervals?.length === 4 && intervals.includes(0)
      && intervals.some((m) => [3, 4].includes(m)) && intervals.some((m) => [6, 7, 8].includes(m))
      && intervals.some((m) => [9, 10, 11].includes(m));
    if (entry && group.end - group.start >= 0.12 && (!entry[0].startsWith('drop-') || dropSupported)) {
      out.push(fact(...entry, shape.recipe, group.start, group.end, all));
    }
    if (!chord || /sus|dim|ø|m7b5/.test(chord.quality)) continue;
    const third = chordFamily(chord.quality) === 'minor' ? 3 : 4;
    if (!/7|9|11|13/.test(chord.quality)) continue;
    const seventh = /maj7|maj9|maj11|maj13|M7/.test(chord.quality) ? 11 : 10;
    if (!intervals.includes(third) || !intervals.includes(seventh) || group.end - group.start < 0.2) continue;
    if (intervals.length === 3 && intervals.includes(0)) {
      out.push(fact('shell-voicing', 'Shell voicing', 'La fondamentale, la tierce et la septième suffisent à poser l’accord.',
        group.start, group.end, all));
    }
    if (intervals.length >= 4 && !intervals.includes(0) && intervals.some((step) => [2, 5, 6, 8, 9].includes(step))) {
      // Une basse tenue donne déjà la fondamentale au piano.
      if (notes.some((n) => pc(n.midi) === chord.rootPc && n.start <= group.start && n.end > group.start)) continue;
      out.push(fact('rootless-voicing', 'Rootless voicing', 'La tierce et la septième définissent l’accord sans fondamentale jouée.',
        group.start, group.end, all));
    }
  }
  return out;
}

function harmonicFacts(chords, key, notes) {
  const out = [];
  const list = chords.flatMap((c) => {
    const parsed = parseChordName(c.label);
    return parsed ? [{ ...parsed, start: c.start, end: c.end, family: chordFamily(parsed.quality) }] : [];
  });
  const add = (id, term, detail, from, to = from) => out.push(fact(id, term, detail, from.start, to.end));
  const follows = (a, b) => b && b.start > a.start && b.start - a.end <= 0.6;
  for (const [i, a] of list.entries()) {
    const [b, c, d, e] = list.slice(i + 1, i + 5);
    const step = key && pc(a.rootPc - key.rootPc);
    if (/sus/.test(a.quality)) {
      const suspended = /sus2/.test(a.quality) ? 2 : 5;
      const passage = notes.filter((n) => n.start < a.end - 0.035 && n.end > a.start + 0.035);
      const hasThird = passage.some((n) => [3, 4].includes(pc(n.midi - a.rootPc)));
      const supportsSuspension = !notes.length || (!hasThird && passage.some((n) => {
        if (pc(n.midi - a.rootPc) !== suspended) return false;
        const start = Math.max(a.start, n.start);
        const end = Math.min(a.end, n.end, start + 0.28);
        if (end - start < 0.275) return false;
        const roles = passage.filter((voice) => voice.start <= start + 0.04 && voice.end >= end)
          .map((voice) => pc(voice.midi - a.rootPc));
        return roles.includes(0) && roles.includes(7);
      }));
      if (supportsSuspension) {
        const resolves = follows(a, b) && a.rootPc === b.rootPc && ['major', 'minor', 'dominant'].includes(b.family);
        add('sus-chords', 'Sus chords', resolves
          ? `${a.name} se résout en ${b.name} : la note suspendue cède sa place à la tierce.`
          : `${a.name} remplace la tierce par une ${suspended === 2 ? 'seconde' : 'quarte'}.`, a, resolves ? b : a);
      }
    }
    if (!key || !follows(a, b)) continue;
    const strongTonic = (chord) => chord.rootPc === key.rootPc && chord.family === (key.minor ? 'minor' : 'major');
    const isMajorBorrow = !key.minor && ((step === 5 && a.family === 'minor')
      || ([3, 8, 10].includes(step) && a.family === 'major'));
    if (isMajorBorrow && a.end - a.start >= 0.45 && !strongTonic(a)) {
      add('modal-interchange', 'Modal interchange', `${a.name} apporte une couleur du mineur parallèle.`, a);
    }
    if (!follows(b, c)) continue;
    if (!key.minor && step === 5 && a.family === 'minor' && pc(b.rootPc - key.rootPc) === 10
      && b.family === 'dominant' && strongTonic(c)) {
      add('backdoor-progression', 'Backdoor progression', `${a.name} puis ${b.name} ramènent sur ${c.name}.`, a, c);
    }
    if (strongTonic(a) && b.family === 'minor' && pc(b.rootPc - key.rootPc) === 9
      && c.family === 'minor' && pc(c.rootPc - key.rootPc) === 2 && follows(c, d)
      && d.family === 'dominant' && pc(d.rootPc - key.rootPc) === 7 && follows(d, e) && strongTonic(e)) {
      add('turnaround', 'Turnaround', 'Le cycle I–vi–ii–V revient sur la tonique.', a, e);
    }
    if (!follows(c, d)) continue;
    const hasInversion = [a, b, c, d].some((chord) => chord.bassPc != null && chord.bassPc !== chord.rootPc);
    const bassSteps = [a, b, c, d].map((chord) => pc((chord.bassPc ?? chord.rootPc) - key.rootPc));
    const rising = bassSteps.every((s, j) => !j || [1, 2].includes(pc(s - bassSteps[j - 1])));
    const falling = bassSteps.every((s, j) => !j || [10, 11].includes(pc(s - bassSteps[j - 1])));
    if (hasInversion && (rising || falling)) {
      add('bass-line-inversions', 'Bass line / inversions', 'Les renversements font avancer la basse par degrés conjoints.', a, d);
    }
    if (!key.minor && strongTonic(a) && bassSteps.join(',') === '0,2,4,5'
      && pc(d.rootPc - key.rootPc) === 5 && d.family === 'major'
      && pc(b.rootPc - key.rootPc) === 2 && b.family === 'minor' && c.bassPc != null && c.rootPc === key.rootPc) {
      add('gospel-walk-up', 'Gospel walk-up', 'La basse monte 1–2–3–4, avec la tonique renversée avant le IV.', a, d);
    }
  }
  return out;
}

function notePatterns(lh, rh, chords) {
  const out = [];
  const chordChangeCount = (start, end) => new Set(chords.filter((c) => c.start <= end && c.end > start)
    .map((c) => parseChordName(c.label)?.rootPc).filter(Number.isInteger)).size;
  for (const group of windows(lh, 6)) {
    const pitchesByAttack = group.map(pitches);
    const bass = pitchesByAttack.map((p) => p[0]);
    const gaps = group.slice(1).map((a, i) => a.start - group[i].start);
    const regular = Math.min(...gaps) >= 0.23 && Math.max(...gaps) <= Math.min(...gaps) * 1.28;
    const single = pitchesByAttack.every((p) => p.length === 1);
    if (single && regular && new Set(bass).size >= 5 && Math.max(...bass) <= 55
      && bass.every((m, i) => !i || (Math.abs(m - bass[i - 1]) >= 1 && Math.abs(m - bass[i - 1]) <= 4))
      && chordChangeCount(group[0].start, group.at(-1).start) >= 2) {
      out.push(patternFact('walking-bass', 'Walking bass', 'La basse avance note à note sur plusieurs temps réguliers.', group, 'lh'));
    }
    if (regular && pitchesByAttack.every((p, i) => i % 2
      ? p[0] >= 48 && p.at(-1) <= 72 && unique(p.map(pc)).length >= 3
      : p.length === 1 || (p.length === 2 && p[1] - p[0] === 12))
      && [0, 2, 4].every((i) => bass[i] <= 48 && bass[i + 1] - pitchesByAttack[i].at(-1) >= 5)) {
      out.push(patternFact('stride', 'Stride', 'La main gauche alterne une basse grave et un accord dans le médium.', group, 'lh'));
    }
  }
  for (const hand of ['lh', 'rh']) {
    const part = hand === 'lh' ? lh : rh;
    for (const size of [3, 4, 5, 6]) {
      for (const group of windows(part, size * 3)) {
        if (!adjacent(group, 1)) continue;
        const motif = group.slice(0, size).map((a) => pitches(a).join(','));
        if (new Set(motif).size < 2 || !group.every((a, i) => pitches(a).join(',') === motif[i % size])) continue;
        const period = group[size].start - group[0].start;
        if (!group.slice(size).every((a, i) => Math.abs(a.start - group[i].start - period) < 0.075)) continue;
        const gaps = group.slice(1, size + 1).map((a, i) => a.start - group[i].start);
        const pulse = Math.min(...gaps);
        const subdivided = pulse >= 0.09 && gaps.every((g) => [1, 2, 3].some((n) => Math.abs(g / pulse - n) < 0.18));
        const offbeat = Math.round(period / pulse) % 2 === 0 && gaps.some((g, i) =>
          Math.round((group[i].start - group[0].start) / pulse) % 2 === 1 && g / pulse > 1.8);
        const syncopated = subdivided && offbeat && group.slice(0, size).filter((a) => {
          const p = pitches(a);
          return p.length >= 3 || (p.length === 2 && p[1] - p[0] === 12);
        }).length >= 2;
        const played = group.slice(0, size).map((a) => pitches(a).map((m) => frenchNoteName(m)).join(' + ')).join(' → ');
        out.push(syncopated
          ? patternFact('montuno', 'Montuno', 'Le même motif syncopé en accords ou en octaves se répète.', group, hand)
          : patternFact('ostinato', 'Ostinato', `Le motif ${played} revient avec le même rythme.`, group, hand));
      }
    }
  }
  for (const group of windows(lh, 3)) {
    if (adjacent(group, 1.8) && group.every((a) => {
      const pair = pitches(a);
      return pair.length === 2 && pair[0] <= 48 && pair[1] - pair[0] === 12
        && a.notes.every((n) => n.end - n.start >= 0.18);
    })) out.push(patternFact('octaves', 'Octaves', 'La main gauche pose la basse en octaves tenues.', group, 'lh'));
  }
  for (const group of windows(rh, 6)) {
    if (!adjacent(group, 0.75) || group.some((a) => pitches(a).length > 2)) continue;
    const positions = new Map();
    for (const a of group) {
      for (const midi of pitches(a)) {
        if (!positions.has(midi)) positions.set(midi, []);
        positions.get(midi).push(a);
      }
    }
    for (const [midi, occurrences] of positions) {
      if (occurrences.length < 3 || !adjacent(occurrences, 1.1) || occurrences.at(-1).start - occurrences[0].start < 0.4) continue;
      if (pitches(occurrences[0]).some((higher) => higher > midi && positions.get(higher)?.length === occurrences.length
        && occurrences.every((a, i) => positions.get(higher)[i] === a))) continue;
      out.push(fact('repeated-note', 'Repeated note (pivot)',
        'La main droite revient à la même hauteur par des attaques distinctes.',
        occurrences[0].start, occurrences.at(-1).end, [midi], 'rh'));
    }
  }
  for (const hand of ['lh', 'rh']) {
    const part = hand === 'lh' ? lh : rh;
    for (const group of windows(part, 3)) {
      if (!adjacent(group, 0.45) || group.some((a) => a.notes.length !== 1)) continue;
      const [a, b, c] = group.map((attack) => attack.notes[0]);
      if (a.midi === c.midi && Math.abs(a.midi - b.midi) === 1 && b.end <= c.start + 0.04) {
        out.push(patternFact('chromatic-neighbor', 'Chromatic neighbor',
          `${frenchNoteName(b.midi)} brode à un demi-ton autour de ${frenchNoteName(a.midi)}.`, group, hand));
      }
    }
    for (const group of windows(part, 4)) {
      if (!adjacent(group, 0.38) || group.some((a) => a.notes.length !== 1)) continue;
      const midis = group.map((a) => a.notes[0].midi);
      const direction = Math.sign(midis[1] - midis[0]);
      if (!direction || !midis.every((m, i) => !i || (m - midis[i - 1]) * direction >= 2 && Math.abs(m - midis[i - 1]) <= 12)) continue;
      const classes = unique(midis.map(pc));
      const chord = chords.find((c) => c.start <= group[0].start + 0.08 && c.end >= group.at(-1).start);
      const parsed = parseChordName(chord?.label);
      const intervals = parsed && classes.map((m) => pc(m - parsed.rootPc));
      const fitsChord = classes.length >= 3 && intervals?.every((m) => [0, 3, 4, 6, 7, 8, 10, 11].includes(m))
        && intervals.includes(0) && intervals.some((m) => m === 3 || m === 4) && intervals.some((m) => [6, 7, 8].includes(m));
      const triad = classes.length === 3 && classes.some((root) => classes.includes(pc(root + 7))
        && (classes.includes(pc(root + 3)) || classes.includes(pc(root + 4))));
      if (fitsChord || triad) out.push(patternFact('arpeggio', 'Arpeggio',
        'Des notes d’un même accord se succèdent dans le même sens.', group, hand));
    }
  }
  for (const group of windows(rh, 3)) {
    const notes = group.map(pitches);
    if (adjacent(group, 0.8) && notes.every((p) => p.length === 2 && p[1] - p[0] === 12)
      && new Set(notes.map((p) => p[0])).size >= 3) {
      out.push(patternFact('octaves', 'Octaves', 'La main droite double la ligne à l’octave.', group, 'rh'));
    }
  }
  for (const hand of ['lh', 'rh']) {
    const part = hand === 'lh' ? lh : rh;
    for (const [i, a] of part.entries()) {
      const b = part[i + 1];
      if (b && pitches(a).length === 1 && b.start - a.start >= 0.06 && b.start - a.start <= 0.13
        && a.end - a.start <= 0.11 && a.end <= b.start + 0.04
        && b.notes.some((n) => Math.abs(n.midi - a.notes[0].midi) === 1 && n.end - n.start >= 0.23)) {
        out.push(patternFact('grace-notes', 'Grace notes / crushes', 'Une note très brève glisse d’un demi-ton vers la note d’appui.', [a, b], hand));
      }
    }
  }
  return out;
}

function pedalFacts(notes, chords) {
  const found = [];
  // Basse identique tenue ou répétée pendant que les accords changent au-dessus.
  for (const group of windows(chords, 3)) {
    if (!group.every((c, i) => !i || c.start - group[i - 1].end < 0.6)) continue;
    const start = group[0].start;
    const end = group.at(-1).end;
    const roots = new Set(group.map((c) => parseChordName(c.label)?.rootPc).filter(Number.isInteger));
    if (roots.size < 3 || end - start < 1.6) continue;
    const bass = group.map((c) => Math.min(...notes.filter((n) => n.start <= c.start + 0.12 && n.end > c.start).map((n) => n.midi)));
    if (bass[0] > 52 || !bass.every((m) => m === bass[0])) continue;
    const low = notes.filter((n) => n.midi === bass[0] && n.end > start && n.start < end);
    let held = start;
    for (const n of low) {
      if (n.start - held > 0.22) break;
      held = Math.max(held, n.end);
    }
    if (held >= group[2].start + 0.15) found.push(fact('pedal-point', 'Pedal point',
      'La même basse se maintient pendant que les accords changent.', start, Math.min(end, held), [bass[0]]));
  }
  return found;
}

function scaleFacts(groups, other, chords, key, hand) {
  const out = [];
  // Le nom d'un mode exige un centre et toutes ses classes distinctives.
  for (const size of [5, 6, 7, 8]) {
    for (const phrase of windows(groups, size + 1)) {
      if (!adjacent(phrase, 0.48) || phrase.some((a) => a.notes.length !== 1)) continue;
      const midis = phrase.map((a) => a.notes[0].midi);
      const tonic = pc(midis.at(-1));
      if (pc(midis[0]) !== tonic || Math.abs(midis.at(-1) - midis[0]) !== 12) continue;
      const direction = Math.sign(midis.at(-1) - midis[0]);
      if (!midis.every((m, i) => !i || Math.sign(m - midis[i - 1]) === direction)) continue;
      const under = chords.find((c) => phrase[0].start >= c.start - 0.05 && phrase[0].start < c.end);
      const last = phrase.at(-1);
      const harmonySupports = under && under.end >= last.start && parseChordName(under.label)?.rootPc === tonic;
      const bassAnchors = harmonySupports && other.some((a) => a.start <= phrase[0].start + 0.06
        && a.notes.some((n) => pc(n.midi) === tonic && n.midi < Math.min(...midis) && n.end >= last.start));
      if (key?.rootPc !== tonic && !bassAnchors) continue;
      const heard = unique(midis.map((m) => pc(m - tonic)));
      const scale = SCALES.find((s) => SCALE_TERMS[s.id] && s.intervals.join(',') === heard.join(','));
      if (scale) out.push(patternFact(`scale-${scale.id}`, SCALE_TERMS[scale.id],
        `La ligne parcourt la gamme de ${scaleLabel(tonic, scale.id)} jusqu’à son octave.`, phrase, hand));
    }
  }
  return out;
}

export function coverTechniqueCandidates(notes, chords, key, { final = false } = {}) {
  const hands = guessHands(notes);
  const lh = attacks(hands.filter((n) => n.hand === 'lh'));
  const rh = attacks(hands.filter((n) => n.hand === 'rh'));
  const found = [
    ...detectTechniques({ notes: hands, chords, keyPc: key?.rootPc ?? null, allOccurrences: true }),
    ...voicingFacts(hands, chords), ...harmonicFacts(chords, key, hands), ...notePatterns(lh, rh, chords),
    ...clusterFacts(hands, final),
    ...pedalFacts(hands, chords), ...scaleFacts(rh, lh, chords, key, 'rh'), ...scaleFacts(lh, rh, chords, key, 'lh'),
  ];
  return {
    candidates: found.map((t) => {
      const end = Number.isFinite(t.end) ? Math.max(t.end, t.start + MIN_LABEL) : t.start + MIN_LABEL;
      const keys = t.keys?.length ? t.keys : hands.filter((n) => n.start >= t.start - 0.05 && n.start <= end
        && (!t.hand || n.hand === t.hand)).map((n) => n.midi);
      return { ...t, end, keys: unique(keys) };
    }),
    rh, lh,
  };
}

export function datedTechniqueTimeline(candidates, rightAttacks, end, leftAttacks = []) {
  const independent = [];
  for (const bass of candidates.filter((t) => LH_PATTERNS.has(t.id) && t.hand === 'lh')) {
    const right = rightAttacks.filter((a) => a.start >= bass.start && a.start < bass.end);
    const lively = right.filter((a) => a.notes.length === 1 || (a.notes.length === 2 && pitches(a)[1] - pitches(a)[0] === 12));
    if (lively.length < 4 || new Set(lively.map((a) => pitches(a).at(-1))).size < 3
      || lively.length < right.length * 0.75
      || Math.min(...lively.flatMap(pitches)) - Math.max(...bass.keys) < 3
      || lively.filter((a) => !leftAttacks.some((l) => Math.abs(a.start - l.start) < 0.08)).length < 2) continue;
    independent.push(patternFact('melodic-line', 'Melodic line', 'La main droite mène une ligne distincte de la basse.', lively, 'rh'));
  }
  const grouped = Map.groupBy([...candidates, ...independent], (t) => t.id + ':' + (t.hand || '')
    + (t.id === 'repeated-note' ? ':' + t.keys.join(',') : ''));
  const intervals = [...grouped.values()].flatMap((items) => {
    const spans = [];
    for (const t of items.sort((a, b) => a.start - b.start)) {
      if (t.start >= end) continue;
      const previous = spans.at(-1);
      if (previous && t.start <= previous.end + 0.18) {
        previous.end = Math.min(end, Math.max(previous.end, t.end));
        previous.keys = unique([...previous.keys, ...t.keys]);
      } else spans.push({ ...t, end: Math.min(t.end, end) });
    }
    return spans;
  });
  const starts = Map.groupBy(intervals, (t) => t.start);
  const ends = Map.groupBy(intervals, (t) => t.end);
  const times = unique([...starts.keys(), ...ends.keys()]);
  const active = new Set();
  const out = [];
  const last = new Map();
  for (let i = 0; i + 1 < times.length; i++) {
    const start = times[i];
    const until = times[i + 1];
    for (const t of ends.get(start) || []) active.delete(t);
    for (const t of starts.get(start) || []) active.add(t);
    const ordered = [...active].sort((a, b) => priority(b) - priority(a) || a.start - b.start);
    const main = ordered[0];
    if (!main) continue;
    const separate = LH_PATTERNS.has(main.id) && main.hand === 'lh' && ordered.some((t) => t.id === 'melodic-line');
    const write = (t, scope) => {
      const previous = last.get(scope);
      if (previous?.id === t.id && previous.end === start
        && (t.id !== 'repeated-note' || previous.keys[0] === t.keys[0])) {
        previous.end = until;
        previous.occurrenceEnd = Math.max(previous.occurrenceEnd, t.end);
        previous.keys = unique([...previous.keys, ...t.keys]);
      } else {
        const row = { start, end: until, occurrenceStart: t.start, occurrenceEnd: t.end,
          scope, id: t.id, term: t.term, detail: t.detail, keys: t.keys };
        out.push(row);
        last.set(scope, row);
      }
    };
    if (separate) {
      write(main, 'lh');
      write(ordered.find((t) => t.hand === 'rh'), 'rh');
    } else write(main, main.id === 'stride' ? 'lh' : 'both');
  }
  return out.filter((t) => t.end - t.start >= MIN_LABEL - 1e-6);
}

export function summarizeTechniques(candidates) {
  return [...Map.groupBy(candidates, (t) => t.id).values()].map((items) => {
    const byVoice = Map.groupBy(items, (t) => t.id === 'repeated-note' ? t.keys[0] : t.hand);
    const occurrences = [...byVoice.values()].flatMap((voice) => {
      const spans = [];
      for (const { start, end, keys, detail, hand } of voice.sort((a, b) => a.start - b.start)) {
        const last = spans.at(-1);
        if (last && start <= last.end + 0.15) {
          last.end = Math.max(last.end, end);
          last.keys = unique([...last.keys, ...keys]);
        } else spans.push({ start, end, keys, detail, hand });
      }
      return spans;
    }).sort((a, b) => a.start - b.start);
    const [first] = items;
    const seconds = occurrences.reduce((sum, t) => sum + t.end - t.start, 0);
    return { id: first.id, term: first.term, detail: first.detail, occurrences,
      firstMinutes: occurrences.slice(0, 3).map((t) => Math.floor(t.start / 60) + ':' + String(Math.floor(t.start % 60)).padStart(2, '0')),
      importance: priority(first) * (1 + Math.log1p(seconds) + Math.log1p(occurrences.length) / 2) };
  }).sort((a, b) => b.importance - a.importance || a.occurrences[0].start - b.occurrences[0].start);
}
