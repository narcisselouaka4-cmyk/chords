import { harmonicTokens, keyName, respell, structureKey } from './song-structure.js';
import { parseKey } from './tutorial-transfer.js';

const pc = (n) => (n + 12) % 12;
const STEPS = [[0, 2, 4, 5, 7, 9, 11], [0, 2, 3, 5, 7, 8, 10]];
const QUALITIES = [
  ['major', 'minor', 'minor', 'major', 'major', 'minor', 'dim'],
  ['minor', 'dim', 'major', 'minor', 'minor', 'major', 'major'],
];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const keys = ROOTS.flatMap((name) => [structureKey(name), structureKey(name + 'm')])
  .map((key) => ({ ...key, guessed: true, name: keyName(key) }));
const sameKey = (a, b) => a && b && a.rootPc === b.rootPc && a.minor === b.minor;
export const degreeOfRoot = (chord, key) => STEPS[Number(key.minor)].indexOf(pc(chord.rootPc - key.rootPc));

function qualityFits(chord, key, degree) {
  if (degree < 0) return key.minor && chord.family === 'dim' && pc(chord.rootPc - key.rootPc) === 11;
  const wanted = QUALITIES[Number(key.minor)][degree];
  return chord.family === wanted || chord.family === 'other' || (wanted === 'dim' && chord.family === 'halfdim')
    || (degree === 4 && ['dominant', 'sus', 'major'].includes(chord.family))
    || (degree === 0 && chord.family === 'sus');
}

function isTonic(chord, key) {
  return chord?.rootPc === key.rootPc && chord.family === (key.minor ? 'minor' : 'major');
}

function harmonyWeight(chord, next, key) {
  const degree = degreeOfRoot(chord, key);
  // En mineur, la triade majeure du V suffit : sa tierce est la sensible.
  const fifth = degree === 4 && (['dominant', 'sus'].includes(chord.family) || (key.minor && chord.family === 'major'));
  const resolves = next && isTonic(next, key) && (fifth
    || (pc(chord.rootPc - key.rootPc) === 1 && chord.family === 'dominant'));
  const weight = qualityFits(chord, key, degree) ? (isTonic(chord, key) ? 2 : fifth ? 1.25 : chord.family === 'other' ? 0.45 : 0.9)
    : degree >= 0 ? 0.35 : -0.5;
  return chord.dur * weight + (resolves ? 1.8 : 0);
}

function keyScore(chords, key, hint) {
  return chords.reduce((sum, chord, i) => sum + harmonyWeight(chord, chords[i + 1], key), 0)
    + (sameKey(key, hint) ? 3 : 0);
}

function bestKey(chords, hint, boundaryRoot = null) {
  if (chords.length < 3) return null;
  const ranked = keys.map((key) => ({ key, score: keyScore(chords, key, hint) + (key.rootPc === boundaryRoot ? 2 : 0) }))
    .sort((a, b) => b.score - a.score);
  const winner = ranked[0].key;
  return chords.some((c) => isTonic(c, winner)) && ranked[0].score - ranked[1].score >= 1 ? winner : null;
}

function supportedHint(chords, hint) {
  if (!hint || !chords.some((c) => isTonic(c, hint))) return null;
  const total = chords.reduce((sum, c) => sum + c.dur, 0);
  const inside = chords.filter((c) => qualityFits(c, hint, degreeOfRoot(c, hint)))
    .reduce((sum, c) => sum + c.dur, 0);
  return inside >= total * 0.65 ? keys.find((candidate) => sameKey(candidate, hint)) : null;
}

// Un changement de centre doit gagner assez de poids sur plusieurs accords.
// On garde le meilleur parcours en fin d'accord pour chacun des 24 centres.
function tonalRuns(chords, hint, boundaryRoot) {
  const overall = bestKey(chords, hint, boundaryRoot);
  if (!overall || chords.length < 10) return [{ at: 0, key: overall }];
  const parents = [];
  let scores = keys.map((key) => sameKey(key, hint) ? 3 : 0);
  for (const [i, chord] of chords.entries()) {
    const best = scores.indexOf(Math.max(...scores));
    const switchCost = 9;
    const row = scores.map((score, k) => score >= scores[best] - switchCost ? k : best);
    scores = row.map((previous, k) => scores[previous] - (k === previous ? 0 : switchCost)
      + harmonyWeight(chord, chords[i + 1], keys[k]));
    parents.push(row);
  }
  let k = scores.indexOf(Math.max(...scores));
  const path = [];
  for (let i = chords.length - 1; i >= 0; i--) {
    path[i] = keys[k];
    k = parents[i][k];
  }
  const runs = path.flatMap((key, at) => key !== path[at - 1] ? [{ key, at }] : []);
  const sustained = runs.filter(({ key, at }, i) => {
    const group = chords.slice(at, runs[i + 1]?.at ?? chords.length);
    return group.length >= 5 && group.at(-1).end - group[0].start >= 11
      && group.filter((c) => isTonic(c, key)).length >= 2;
  });
  if (sustained.length < 2) return [{ at: 0, key: overall }];
  sustained[0].at = 0;
  return sustained.filter(({ key }, i) => key !== sustained[i - 1]?.key);
}

function functionDegree(chord, next, key, substituteFour) {
  let degree = degreeOfRoot(chord, key);
  const movesTo = next && next.start - chord.end < 0.6 && next.start > chord.start;
  if (movesTo && chord.family === 'dominant') {
    const distance = pc(chord.rootPc - next.rootPc);
    const target = degreeOfRoot(next, key);
    if (target >= 0 && (distance === 7 || distance === 1)) degree = target === 0 ? 4 : target;
  }
  if (degree === 1 && substituteFour && chord.family === 'minor') return 3;
  return degree;
}

function baseBuilder(chords, key) {
  const substituteFour = !key.minor && chords.some((c) => degreeOfRoot(c, key) === 3 && c.family === 'major');
  const moves = chords.map((c, i) => ({ ...c, degree: functionDegree(c, chords[i + 1], key, substituteFour) }));
  const weights = new Map();
  const qualities = QUALITIES[Number(key.minor)];
  for (const move of moves) {
    if (move.degree < 0 || (['dim', 'halfdim'].includes(move.family) && qualities[move.degree] !== 'dim')) continue;
    // Une couleur contradictoire pèse moins qu'un accord établi dans la tonalité.
    const writtenDegree = degreeOfRoot(move, key);
    const confidence = writtenDegree !== move.degree || qualityFits(move, key, writtenDegree) ? 1 : 0.5;
    weights.set(move.degree, (weights.get(move.degree) || 0) + move.dur * confidence);
  }
  const ranked = [...weights].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((sum, [, seconds]) => sum + seconds, 0);
  const selected = ranked.slice(0, 4).filter(([, seconds], i) => seconds >= total * (i === 3 ? 0.07 : 0.045));
  const intervals = STEPS[Number(key.minor)];
  const base = selected.map(([degree, seconds]) => {
    const strongMinorDominant = key.minor && degree === 4 && moves.some((move) =>
      move.degree === 4 && ['dominant', 'major'].includes(move.family));
    const family = strongMinorDominant ? 'major' : qualities[degree];
    const root = ROOTS[pc(key.rootPc + intervals[degree])];
    return { index: degree, degree: family === 'major' ? ROMAN[degree] : ROMAN[degree].toLowerCase() + (family === 'dim' ? '°' : ''),
      chord: respell(root + (family === 'minor' ? 'm' : family === 'dim' ? 'dim' : ''), key), seconds };
  });
  // Chercher une cellule vraiment répétée et couvrant la base entière. Sans cela, l'ordre reste inconnu.
  const timeline = moves.filter((m) => selected.some(([degree]) => degree === m.degree))
    .filter((m, i, all) => m.degree !== all[i - 1]?.degree);
  const motifs = new Map();
  if (base.length >= 3) {
    for (let i = 0; i <= timeline.length - base.length; i++) {
      const degrees = timeline.slice(i, i + base.length).map((m) => m.degree);
      if (new Set(degrees).size !== base.length) continue;
      // Deux rotations du même cycle mineur V–i se réfèrent à la même
      // occurrence. L’attaque du i donne sa date et son premier degré.
      const tonic = degrees.indexOf(0);
      const shift = key.minor && tonic >= 0 && degrees[(tonic + degrees.length - 1) % degrees.length] === 4 ? tonic : 0;
      const order = [...degrees.slice(shift), ...degrees.slice(0, shift)];
      const id = order.join(',');
      const motif = motifs.get(id) || { degrees: order, hits: new Set() };
      motif.hits.add(timeline[i + shift].start);
      motifs.set(id, motif);
    }
  }
  const patterns = [...motifs.values()].sort((a, b) => b.hits.size - a.hits.size);
  const pattern = patterns[0]?.hits.size >= 2 && patterns[0].hits.size > (patterns[1]?.hits.size || 0)
    && (patterns[0].hits.size * base.length) / timeline.length >= 0.45 ? patterns[0] : null;
  const hits = pattern ? [...pattern.hits].sort((a, b) => a - b) : [];
  const steps = timeline.slice(1).map((move, i) => move.start - timeline[i].start).filter((seconds) => seconds >= 0.3)
    .sort((a, b) => a - b);
  const expected = steps[Math.floor(steps.length / 2)] * base.length;
  const periods = hits.slice(1).map((at, i) => at - hits[i]).filter((seconds) => seconds >= 4)
    // Une reconnaissance manquée espace les repères de plusieurs tours.
    .map((seconds) => expected >= 4 ? seconds / Math.max(1, Math.round(seconds / expected)) : seconds)
    .filter((seconds) => seconds >= 4).sort((a, b) => a - b);
  const scaleLoop = periods.length ? { period: periods[Math.floor(periods.length / 2)], starts: hits } : null;
  return { base: base.sort((a, b) => a.index - b.index),
    order: pattern?.degrees.map((d) => base.find((item) => item.index === d).degree) ?? null,
    scaleLoop,
    repriseStarts: hits.slice(1).filter((t, i) => t - hits[i] >= 10) };
}

function splitPerformance(chords, notes, coverage) {
  const ranges = coverage ?? [{ start: 0, end: Infinity }];
  return ranges.flatMap(({ start, end }) => {
    const local = chords.filter((c) => c.start >= start && c.start < end);
    const measures = notes.filter((n) => n.start >= start && n.start < end);
    const spans = [];
    for (const item of measures.length ? measures : local) {
      const last = spans.at(-1);
      if (!last || item.start - last.end >= 2.5) spans.push({ start: item.start, end: item.end });
      else last.end = Math.max(last.end, item.end);
    }
    return spans.map((span) => {
      const clip = local.filter((c) => c.start < span.end && c.end > span.start).map((c) => {
        const from = Math.max(span.start, c.start);
        const to = Math.min(end, span.end, c.end);
        return { ...c, start: from, end: to, dur: Math.min(c.dur, to - from) };
      });
      return { span: { ...span, end: Math.min(end, span.end) }, clip };
    });
  });
}

function repeatedBoundaryBass(notes, span) {
  if (!span) return null;
  const played = notes.filter((n) => n.start >= span.start && n.start < span.end);
  if (!played.length) return null;
  const first = played[0].start;
  const last = played.at(-1).start;
  const bass = (at) => Math.min(...played.filter((n) => Math.abs(n.start - at) <= 0.06
    && (n.hand === 'lh' || (!n.hand && n.midi < 60))).map((n) => n.midi));
  const opening = pc(bass(first));
  const closing = pc(bass(last));
  return opening === closing ? opening : null;
}

export function coverHarmony(chords, notes, key, coverage, announcedKey = null) {
  // Les accords atypiques restent datés. Les segments d'une seule classe de hauteur
  // du relevé brut ne donnent pas la qualité d'un accord.
  const grid = chords.filter((c) => c?.chord?.resolved !== false
    && (!c.midis?.length || new Set(c.midis.map(pc)).size > 1))
    .map((c) => ({ ...c, label: c.label || c.name || c.chord?.label }));
  const tokens = harmonicTokens(grid, { maxMergeGap: 0.15 }).map((c) => ({ ...c, dur: Math.max(0.05, Math.min(c.dur, c.end - c.start)) }));
  const hint = Number.isInteger(key?.rootPc) ? key : parseKey(key);
  const clips = splitPerformance(tokens, notes, coverage);
  const heard = clips.flatMap(({ clip }) => clip);
  const announced = supportedHint(heard, parseKey(announcedKey));
  // La même basse à l'ouverture et à la fin départage deux centres presque à égalité.
  const boundaryRoot = clips.length === 1 ? repeatedBoundaryBass(notes, clips[0].span) : null;
  const overall = announced ?? bestKey(heard, hint, boundaryRoot);
  const parts = [];
  const scaleLoops = [];
  const tonalities = new Map();
  for (const { span, clip } of clips) {
    const runs = tonalRuns(clip, hint, boundaryRoot);
    for (const [i, run] of runs.entries()) {
      const group = clip.slice(run.at, runs[i + 1]?.at ?? clip.length);
      const local = group.filter((c) => overall && qualityFits(c, overall, degreeOfRoot(c, overall)));
      const localKey = runs.length > 1 || span.end - span.start >= 14 ? run.key : null;
      const tonic = localKey ?? (overall && local.length > 0 && local.length >= group.length * 0.6 ? overall : null);
      const start = i === 0 ? span.start : group[0].start;
      const end = i === runs.length - 1 ? span.end : clip[runs[i + 1].at].start;
      const id = tonic?.name;
      if (id) {
        if (!tonalities.has(id)) tonalities.set(id, { key: tonic, chords: [] });
        tonalities.get(id).chords.push(...group);
      }
      const data = tonic ? baseBuilder(group, tonic) : { base: [], order: null, repriseStarts: [] };
      if (data.scaleLoop) scaleLoops.push({ start, end, ...data.scaleLoop });
      const entry = data.order && group.find((c) => isTonic(c, tonic));
      const introEnd = !parts.length && entry && entry.start - start >= 1.5
        && entry.start < 8 ? entry.start : null;
      if (introEnd !== null) parts.push({ start, end: introEnd, key: tonic, name: 'Intro', base: [], order: null });
      const mainStart = introEnd ?? start;
      const boundaries = [mainStart, ...data.repriseStarts.filter((at) => at - mainStart >= 10 && end - at >= 8), end];
      for (let j = 0; j + 1 < boundaries.length; j++) {
        const reprise = j > 0 || (i > 0 && parts.some((part) => sameKey(tonic, part.key)));
        const intro = !parts.length && !tonic && end - start <= 12 && clips.length > 1 && start < 8;
        const final = parts.length && clip === clips.at(-1).clip && end - start <= 12
          && group.length >= 2 && tonic && sameKey(tonic, parts.at(-1).key) && isTonic(group.at(-1), tonic);
        const name = intro ? 'Intro' : final ? 'Fin' : reprise ? 'Reprise' : i > 0 ? 'Pont' : (!parts.length || introEnd !== null) && tonic ? 'Couplet' : 'Partie';
        parts.push({ start: boundaries[j], end: boundaries[j + 1], key: tonic, name, base: data.base, order: data.order });
      }
    }
  }
  const bases = [...tonalities.values()].map(({ key: tonic, chords: items }) => {
    const { base, order } = baseBuilder(items, tonic);
    return { key: tonic, base, order, seconds: items.reduce((sum, c) => sum + c.dur, 0) };
  }).sort((a, b) => Number(sameKey(b.key, announced)) - Number(sameKey(a.key, announced)) || b.seconds - a.seconds);
  return { key: bases[0]?.key ?? overall, base: bases[0]?.base ?? [], order: bases[0]?.order ?? null, bases, parts, grid, scaleLoops };
}
