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
function performanceBoundaries(harmony, notes, parts) {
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
    { start, cue: 'theme' },
    ...(variation ? [{ start: variation.start, cue: 'contrast' }, { start: boundary(variation.end), cue: 'theme' }] : []),
    ...(dipStart !== null ? [{ start: dipStart, cue: 'dip' }, { start: boost, cue: 'return' }] : []),
    ...(release !== null ? [{ start: release, cue: 'tail' }] : []),
  ].sort((a, b) => a.start - b.start);
  const refined = marks.map((mark, i) => ({ ...mark, end: marks[i + 1]?.start ?? end, key, base: harmony.base, order: harmony.order }));
  return intro ? [intro, ...refined] : refined;
}

const SECTIONS = [
  [/pré[- ]?refrain|pre[- ]?chorus/i, 'Pre-chorus'], [/montée|build[- ]?up/i, 'Build-up'],
  [/intro(?:duction)?/i, 'Intro'], [/couplet|verse/i, 'Verse'], [/refrain|chorus/i, 'Chorus'],
  [/pont|bridge/i, 'Bridge'], [/break/i, 'Break'], [/outro|coda/i, 'Outro'],
];

function sectionAnnouncements(transcript) {
  const marker = /\b(?:voici|c['’]est|on passe|on joue|on arrive|commence|here is|here comes|this is|let['’]s|next)\b[^.!?]{0,40}/i;
  return transcript.flatMap(({ start, text = '' }) => {
    const declared = marker.exec(text)?.[0] ?? (text.trim().split(/\s+/).length <= 4 ? text : '');
    const name = SECTIONS.find(([pattern]) => new RegExp(`(?:^|[^\\p{L}])(?:${pattern.source})(?!\\p{L})`, 'iu').test(declared))?.[1];
    return name && Number.isFinite(start) ? [{ start, name }] : [];
  }).sort((a, b) => a.start - b.start);
}

function applySectionAnnouncements(sections, announcements) {
  return sections.flatMap((part) => {
    const nearStart = announcements.find(({ start }) => start >= part.start - 2 && start < Math.min(part.end, part.start + 3));
    const inside = announcements.filter(({ start }) => start >= part.start + 3 && start < part.end - 2);
    const spans = [{ ...part, spokenName: nearStart?.name }];
    for (const { start, name } of inside) {
      if (start - spans.at(-1).start < 3) continue;
      spans.at(-1).end = start;
      spans.push({ ...part, start, spokenName: name });
    }
    return spans;
  });
}

function material(part, notes, techniques) {
  const played = notes.filter((n) => n.start >= part.start && n.start < part.end);
  const right = played.filter((n) => n.hand === 'rh');
  const tops = [];
  for (const n of right) {
    const previous = tops.at(-1);
    if (previous && n.start - previous.start <= 0.06) previous.midi = Math.max(previous.midi, n.midi);
    else tops.push({ start: n.start, midi: n.midi });
  }
  const moves = tops.slice(1).map((n, i) => n.midi - tops[i].midi);
  const motifs = new Set(moves.slice(1).map((n, i) => `${moves[i]},${n}`));
  const contours = new Set(moves.slice(2).map((n, i) => [moves[i], moves[i + 1], n].map(Math.sign).join(',')));
  const overlap = (t) => Math.max(0, Math.min(t.end, part.end) - Math.max(t.start, part.start));
  const recurring = (match) => {
    const seconds = new Map();
    for (const t of techniques.filter(match)) seconds.set(t.term, (seconds.get(t.term) || 0) + overlap(t));
    return [...seconds].filter(([, duration]) => duration > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  return { motifs, contours, rate: played.length / Math.max(0.5, part.end - part.start),
    upper: percentile(right.map((n) => n.midi), 0.8), force: mean(played.map((n) => n.velocity).filter(Number.isFinite)),
    bass: recurring((t) => t.bassMotif), scale: recurring((t) => t.scaleRange && t.hand === 'rh') };
}

const ratio = (a, b) => Math.min(a, b) / Math.max(a, b, 0.01);
const similarity = (a, b) => 2 * [...a].filter((v) => b.has(v)).length / Math.max(1, a.size + b.size);

// [Claude] — 2026-12-07 — Un changement de motif de main gauche tenu ≥ 4 s ouvre une section : à Noir, les
// octaves à chaque temps (1:13–1:21) étaient noyées dans une « Verse » de 28 s au lieu d'être la montée.
const TEXTURE_CUES = { 'Pulsing octaves': 'build', 'Octave bass': 'dip' };
const MIN_SECTION = 4;

function splitAtTextures(sections, techniques) {
  const spans = techniques.filter((t) => t.bassMotif && TEXTURE_CUES[t.term] && t.end - t.start >= MIN_SECTION)
    .sort((a, b) => a.start - b.start);
  return sections.flatMap((part) => {
    if (part.name === 'Intro' || part.cue === 'tail' || part.spokenName) return [part];
    const out = [];
    let cursor = part.start;
    for (const span of spans) {
      let start = Math.max(span.start, part.start);
      let end = Math.min(span.end, part.end);
      if (end - start < MIN_SECTION || start < cursor) continue;
      // Un reste de moins de 4 s de part et d'autre rejoint la texture plutôt que de faire une case illisible.
      if (start - cursor < MIN_SECTION) start = cursor;
      if (part.end - end < MIN_SECTION) end = part.end;
      if (start > cursor) out.push({ ...part, start: cursor, end: start });
      out.push({ ...part, start, end, cue: TEXTURE_CUES[span.term] });
      cursor = end;
    }
    if (cursor < part.end) out.push({ ...part, start: cursor, end: part.end });
    return out;
  });
}

/** Deux cases voisines du même nom n'en font qu'une : « Verse | Verse » ne dit rien de plus. */
function mergeSameNames(sections) {
  return sections.reduce((out, part) => {
    const last = out.at(-1);
    if (last && last.name === part.name && last.end === part.start) last.end = part.end;
    else out.push({ ...part });
    return out;
  }, []);
}

export function coverPerformanceParts(harmony, notes, parts, { techniques = [], transcript = [] } = {}) {
  const sections = splitAtTextures(applySectionAnnouncements(performanceBoundaries(harmony, notes, parts),
    sectionAnnouncements(transcript)), techniques);
  const handed = guessHands(notes);
  const profiles = sections.map((part) => material(part, handed, techniques));
  const groups = [];
  const groupOf = sections.map((part, i) => {
    if (part.name === 'Intro' || part.name === 'Fin' || ['tail', 'dip', 'build'].includes(part.cue)) return null;
    const p = profiles[i];
    const same = groups.find((group) => group.some((j) => {
      const q = profiles[j];
      const contour = similarity(p.contours, q.contours);
      const intervals = similarity(p.motifs, q.motifs);
      return ratio(p.rate, q.rate) >= 0.53 && (intervals >= 0.45
        || (intervals >= 0.24 && contour >= 0.62 && p.scale && p.scale === q.scale && p.bass === q.bass));
    }));
    if (same) { same.push(i); return same; }
    const group = [i];
    groups.push(group);
    return group;
  });
  const first = groupOf.find(Boolean)?.[0] ?? 0;
  const chorus = groups.filter((group) => group.length >= 2 && group[0] > first
    && group.some((i) => profiles[i].rate >= profiles[first].rate * 1.18
      && (profiles[i].upper >= profiles[first].upper + 2 || profiles[i].force > profiles[first].force + 0.08)))
    .sort((a, b) => mean(b.map((i) => profiles[i].rate)) - mean(a.map((i) => profiles[i].rate)))[0];
  const declared = new Map();
  for (const [i, part] of sections.entries()) {
    const group = groupOf[i];
    if (group && part.spokenName && !declared.has(group)) declared.set(group, part.spokenName);
  }
  return mergeSameNames(sections.map((part, i) => {
    const p = profiles[i], before = profiles[i - 1], after = profiles[i + 1];
    const group = groupOf[i];
    const named = part.spokenName || declared.get(group);
    const temporaryKey = part.key && sections[i - 1]?.key?.name === sections[i + 1]?.key?.name
      && sections[i - 1]?.key && sections[i - 1].key.name !== part.key.name;
    let name = 'Verse';
    let reason = 'Matériau principal ou section sans preuve suffisante pour nommer un refrain.';
    if (named) {
      name = named;
      reason = part.spokenName ? 'Nom annoncé par le pianiste dans la transcription.'
        : 'Même matériau que la section nommée par le pianiste dans la transcription.';
    } else if (part.name === 'Intro') {
      name = 'Intro';
      reason = 'Préparation avant le premier énoncé complet du matériau principal.';
    } else if (part.cue === 'tail' || part.name === 'Fin') {
      name = 'Outro';
      reason = 'Le matériau principal se termine et la densité retombe.';
    } else if (part.cue === 'dip' && sections[i - 1]?.name === 'Intro') {
      name = 'Intro';
      reason = 'Octaves seules avant que le motif de main gauche s’installe : l’introduction continue.';
    } else if (part.cue === 'build') {
      name = 'Build-up';
      reason = 'La main gauche frappe une octave à chaque temps : l’énergie monte vers la section suivante.';
    } else if (group && group === chorus) {
      name = 'Chorus';
      reason = 'Matériau récurrent avec une texture plus dense et un registre ou des nuances plus marqués.';
    } else if (group?.length > 1) {
      reason = 'Contour ou intervalles récurrents dans une texture comparable.';
    } else if (part.cue === 'dip' || (before && after && p.rate < Math.min(before.rate, after.rate) * 0.69)) {
      name = 'Break';
      reason = 'La texture s’allège nettement entre deux sections.';
    } else if (groupOf[i + 1] === chorus && chorus && before && after
      && after.rate > p.rate && (p.rate > before.rate * 1.14 || p.bass === 'Pulsing octaves')) {
      name = 'Build-up';
      reason = 'Les attaques se resserrent avant le retour de la section dense.';
    } else if (before && after && (part.cue === 'contrast'
      || temporaryKey
      || (p.scale && before.scale && p.scale !== before.scale && p.scale !== after.scale && similarity(p.motifs, before.motifs) < 0.28))) {
      name = 'Bridge';
      reason = temporaryKey ? 'Changement de tonalité ponctuel avant le retour à la tonalité précédente.'
        : 'Contraste unique de registre, de contour ou de gamme entre les autres sections.';
    }
    return { ...part, name, reason };
  }));
}
