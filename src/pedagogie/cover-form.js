import { guessHands } from './teacher-notes.js';

const mean = (values) => values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
const percentile = (values, share) => [...values].sort((a, b) => a - b)[Math.floor(values.length * share)];
const pc = (midi) => (midi + 120) % 12;

function registerVariation(right, from, to, key) {
  const upper = percentile(right.map((note) => note.midi), 0.8);
  const accents = right.filter((note) => note.midi >= upper);
  const scale = key.minor ? [0, 2, 3, 5, 7, 8, 10, 11] : [0, 2, 4, 5, 7, 9, 11];
  for (const [i, first] of accents.entries()) {
    if (first.start < from + 12 || first.start >= to - 8 || first.start - (accents[i - 1]?.start ?? from) < 6) continue;
    let j = i + 1;
    while (j < accents.length && accents[j].start < to && accents[j].start - accents[j - 1].start < 3) j++;
    const last = accents[j - 1];
    const end = last.end + 2.5;
    if (j - i < 6 || last.start - first.start < 6 || end + 0.65 >= to) continue;
    // Une couleur répétée avant le changement de registre peut en signaler l'amorce.
    const pickup = right.filter((note) => note.start >= first.start - 3 && note.start < first.start
      && !scale.includes(pc(note.midi - key.rootPc)));
    const motif = pickup.find((note) => pickup.filter((n) => n.midi === note.midi).length >= 3);
    return { start: motif?.start ?? first.start, end };
  }
  return null;
}

/**
 * Précise la forme d'une boucle harmonique continue par les contrastes du jeu.
 * Les changements de tonalité et les zones réellement séparées restent prioritaires.
 */
export function coverPerformanceParts(harmony, notes, parts) {
  const key = harmony.key;
  if (!key || !harmony.order || notes.length < 60 || !parts.length
    || parts.some((part, i) => part.key?.name !== key.name || (i && part.start !== parts[i - 1].end))) return parts;
  const intro = parts[0].name === 'Intro' ? parts[0] : null;
  const start = intro?.end ?? parts[0].start;
  const end = parts.at(-1).end;
  if (end - start < 45) return parts;
  const played = guessHands(notes.filter((n) => n.start >= start && n.start < end));
  const lastAttack = played.at(-1)?.start;
  if (lastAttack - start < 40) return parts;
  const left = played.filter((n) => n.hand === 'lh');
  const right = played.filter((n) => n.hand === 'rh');
  if (left.length < 12 || right.length < 12) return parts;
  const low = percentile(left.map((n) => n.midi), 0.3);
  const bins = new Map();
  for (const n of played) {
    const second = Math.floor(n.start);
    if (!bins.has(second)) bins.set(second, []);
    bins.get(second).push(n);
  }
  const profile = (from, to) => {
    const attacks = [];
    for (let second = Math.floor(from); second < to; second++) {
      for (const n of bins.get(second) || []) if (n.start >= from && n.start < to) attacks.push(n);
    }
    const forces = attacks.map((n) => n.velocity).filter(Number.isFinite);
    return { rate: attacks.length / (to - from),
      bass: attacks.filter((n) => n.hand === 'lh' && n.midi <= low).length / (to - from),
      velocity: mean(forces) };
  };
  const boundary = (time) => {
    const near = harmony.grid.reduce((best, c) => Math.abs(c.start - time) < Math.abs(best - time) ? c.start : best, Infinity);
    return Math.abs(near - time) <= 0.65 ? near : time;
  };

  const dips = [];
  for (let at = Math.ceil(start + 12); at < lastAttack - 16; at++) {
    const before = profile(at - 4, at);
    const dip = profile(at, at + 4);
    const after = profile(at + 4, at + 12);
    const reference = Math.min(before.rate, after.rate);
    if (reference > 0 && dip.rate <= reference * 0.66 && after.bass >= Math.max(0.75, before.bass * 1.4)) {
      dips.push({ at, score: (reference - dip.rate) * after.bass });
    }
  }
  const dip = dips.sort((a, b) => b.score - a.score)[0]?.at;
  const dipStart = dip === undefined ? null : boundary(dip);
  const boost = dip === undefined ? null : harmony.grid.find((c) => c.start >= dip + 4 && c.start < dip + 5.2)?.start ?? dip + 4;
  const variation = registerVariation(right, start, dipStart ?? lastAttack, key);
  let release = null;
  for (let at = Math.ceil(lastAttack - 8); at <= lastAttack - 3; at++) {
    const before = profile(at - 8, at);
    const tail = profile(at, lastAttack + 0.5);
    if (before.bass >= 0.75 && tail.bass <= before.bass * 0.55 && tail.rate <= before.rate * 0.6
      && (tail.velocity === null || before.velocity === null || tail.velocity <= before.velocity + 0.03)) {
      release = boundary(at);
      break;
    }
  }
  if (!variation && dipStart === null && release === null) return parts;
  const marks = [
    { start, name: 'Boucle' },
    ...(variation ? [{ start: variation.start, name: 'Variante' }, { start: boundary(variation.end), name: 'Reprise de la boucle' }] : []),
    ...(dipStart !== null ? [{ start: dipStart, name: 'Passage plus espacé' }, { start: boost, name: 'Reprise plus dense' }] : []),
    ...(release !== null ? [{ start: release, name: 'Retombée' }] : []),
  ].sort((a, b) => a.start - b.start);
  const refined = marks.map((mark, i) => ({ ...mark, end: marks[i + 1]?.start ?? end, key, base: harmony.base, order: harmony.order }));
  return intro ? [intro, ...refined] : refined;
}
