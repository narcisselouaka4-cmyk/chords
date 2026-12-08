// [Claude] — 2026-10-14 — Pédagogie IA : recouper les notes lues à l'IMAGE avec celles entendues au SON.
//
// Narcisse : « quand c'est lu à l'image, l'image peut parfois bugger alors que le son, lui, est bon…
// pourquoi ne pas aussi se baser sur le son, notamment pour comparer les notes, surtout au niveau des
// octaves, ainsi que pour les slides ? »
//
// Avant : les notes du prof venaient de l'image seule (touches allumées du clavier dessiné, ou V2N).
// Le son ne servait qu'à comparer les ACCORDS (cross-check.js), à mesurer la force des attaques
// (dynamics.js) et à écouter la parole. Une octave fausse, une note manquée (image brouillée, caméra
// coupée) ou un glissando mal vu restaient donc dans le relevé.
//
// Maintenant : la transcription du son (piano-transcriber.py : hauteur exacte, début, fin, force)
// sert de SECONDE LECTURE INDÉPENDANTE, et recoupe l'image dans ces cas :
//   1. OCTAVE — une note vue à l'image n'est pas entendue à cette hauteur, mais la même note est
//      entendue à une, deux octaves d'écart au même instant : on prend la hauteur entendue.
//      (Cas typique : clavier dessiné mal calé → toutes les notes décalées d'une octave.)
//   2. LACUNE — l'image ne voit AUCUNE note pendant un moment où le son en fait entendre (image
//      brouillée, plan coupé, clavier masqué) : les notes entendues sont ajoutées.
//   3. GLISSANDO — dans une montée ou une descente rapide vue à l'image, les notes entendues entre
//      les notes vues (l'image en saute au rythme de ses images) sont ajoutées.
//   4. DURÉE (clavier dessiné, sur activation) — une touche éteinte trop tôt peut durer jusqu'à
//      la fin entendue, si les horloges concordent ; extension bornée, aucune attaque déplacée.
//   5. EXPRESSION — nuances individuelles des notes confirmées ; sur activation, petits écarts
//      d'attaque mesurés autour de l'horloge commune, sans quantification ni hasard.
//      Pour les barres, une horloge globale instable laisse les fenêtres stables fournir les forces.
// Tout le reste est laissé tel quel : une note entendue sans équivalent à l'image, au milieu d'un
// accord, peut être une résonance ou un autre instrument — elle est comptée, pas ajoutée.
//
// Garde-fou : si le son et l'image ne se recoupent presque pas (moins de 30 % des notes vues sont
// retrouvées, à la hauteur ou à l'octave près), le son est jugé peu fiable (musique de fond,
// bruit…) et RIEN n'est changé. Le rapport le dit.
//
// Module PUR (aucune dépendance au navigateur), testé par test-sound-reconcile.js.
import { sourcePhraseLinks } from './source-articulation.js';

export const IMAGE_READING_FAILED = 'La lecture à l’image a échoué sur ce rendu.';

export const SOUND_CHECK_DEFAULTS = {
  /** Écart d'attaque toléré (s) entre une note vue et la même entendue : l'image retarde, l'échantillonnage arrondit. */
  onsetTol: 0.25,
  /** Notes entendues ignorées : plus courtes (s) ou plus faibles (0 à 1) que cela. */
  minDuration: 0.05,
  minVelocity: 0.12,
  /** Autour d'une note vue, l'image « voit » (s) ; au-delà c'est une lacune. */
  blindGap: 0.5,
  /** Part minimale de notes vues retrouvées au son pour le croire. */
  minReliable: 0.3,
  /**
   * Décalage d'octave GÉNÉRAL : si au moins `globalShiftShare` des notes retrouvées au son sont décalées
   * du même nombre d'octaves (et il y en a au moins `globalShiftMin`), le clavier dessiné est mal calé
   * pour TOUTE la vidéo : on applique ce décalage aussi aux notes que le son ne confirme pas.
   */
  globalShiftShare: 0.6,
  globalShiftMin: 8,
  /**
   * Plages [{start, end}] réellement écoutées. Absent : tout le son est là. Présent (transcription par
   * extraits, sound-sampling.js) : seules les notes vues DANS ces plages sont recoupées et comptées
   * pour la fiabilité ; le décalage d'octave général trouvé s'applique ensuite à toutes les autres.
   */
  spans: null,
  /** Glissando : écart maximal (s) entre deux attaques voisines, et nombre minimal d'attaques. */
  runStep: 0.25,
  runMinEvents: 3,
  /** Recouper les fins brèves du clavier dessiné, sans modifier ses attaques. */
  refineDurations: false,
  /** Nuances des notes confirmées ; microtiming seulement sur activation (clavier dessiné). */
  refineVelocities: true,
  refineTiming: false,
  /** Les barres défilantes fixent les attaques et leurs hauteurs. */
  imageIsAuthority: false,
  /** Raccorder uniquement les quasi-contacts corroborés à l'image et au son. */
  refineLinks: false,
  durationMinMatches: 8,
  durationOnsetTolerance: 0.05,
  durationMaxExtension: 0.25,
  durationMaxSound: 0.6,
};

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
const pc = (midi) => ((midi % 12) + 12) % 12;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const VELOCITY_WINDOW_SECONDS = 4;
const VELOCITY_MATCH_TOLERANCE = 0.035;

function stableShift(offsets, minimum, maxDeviation) {
  if (offsets.length < minimum) return null;
  const shift = median(offsets);
  return median(offsets.map(offset => Math.abs(offset - shift))) <= maxDeviation ? shift : null;
}

/** Une correspondance de hauteur ne suffit pas : les attaques doivent aussi
 * partager une horloge stable. Les paires éloignées de cette horloge restent
 * purement visuelles (notamment les refrappes rapides ambiguës).
 */
function alignedMatches(image, matches, options) {
  const pairs = [...matches].filter(([i, s]) => image[i].midi === s.midi);
  const shift = stableShift(pairs.map(([i, s]) => s.start - image[i].start),
    options.durationMinMatches, options.durationOnsetTolerance / 2);
  if (shift === null) return null;
  return { shift, pairs: pairs.filter(([i, s]) => Math.abs(s.start - image[i].start - shift) <= options.durationOnsetTolerance) };
}

function refineExpression(image, matches, options, report) {
  const aligned = alignedMatches(image, matches, options);
  if (!aligned) return;
  report.performanceAlignment = round3(aligned.shift);
  for (const [i, s] of aligned.pairs) {
    const n = image[i];
    if (options.refineVelocities && s.velocitySource === 'sound') {
      n.velocity = s.velocity;
      n.velocitySource = 'sound';
      report.velocityMeasured++;
    }
    if (!options.refineTiming) continue;
    const start = Math.max(0, round3(s.start - aligned.shift));
    const delta = start - n.start;
    if (Math.abs(delta) < 0.001) continue;
    n.imageStart ??= n.start;
    n.imageEnd ??= n.end;
    n.start = start;
    n.end = round3(n.end + delta);
    n.timingSource = 'sound';
    report.timingRefined++;
  }
  return aligned;
}

/** Les correspondances larges donnent un premier retard. Un groupe d'attaques
 * avec un autre retard stable signale une rupture masquée par la médiane.
 */
function windowShift(seeds, options) {
  if (new Set(seeds.map(seed => seed.imageStart)).size < 3
    || seeds.at(-1).imageStart - seeds[0].imageStart < 0.25) return null;
  const deviation = options.durationOnsetTolerance / 2;
  const shift = stableShift(seeds.map(seed => seed.offset), options.durationMinMatches, deviation);
  if (shift === null) return null;
  let low = shift;
  let high = shift;
  const size = Math.max(4, Math.ceil(options.durationMinMatches / 2));
  for (let i = 0; i + size <= seeds.length; i++) {
    const group = seeds.slice(i, i + size);
    if (group[0].imageStart === group.at(-1).imageStart) continue;
    const nearbyShift = stableShift(group.map(seed => seed.offset), size, deviation);
    if (nearbyShift === null) continue;
    low = Math.min(low, nearbyShift);
    high = Math.max(high, nearbyShift);
    if (high - low > options.durationOnsetTolerance) return null;
  }
  return shift;
}

/** Repli des barres quand une horloge unique ne tient pas. Une paire doit être
 * unique dans les deux sens, y compris devant une refrappe en bord de fenêtre.
 */
function refineWindowVelocities(image, sound, matches, spans, options, report) {
  const windows = [];
  const imageByPitch = Map.groupBy(image, n => n.midi);
  const soundByPitch = Map.groupBy(sound, n => n.midi);
  const starts = [...matches].sort(([i], [j]) => image[i].start - image[j].start);
  const tolerance = Math.min(VELOCITY_MATCH_TOLERANCE, options.durationOnsetTolerance);
  const ranges = spans || [{
    start: 0, end: image.reduce((end, n) => Math.max(end, n.end ?? n.start), sound.at(-1).end),
  }];
  const used = new Set();
  for (const range of ranges) {
    for (let start = range.start; start < range.end; start += VELOCITY_WINDOW_SECONDS) {
      const end = Math.min(range.end, start + VELOCITY_WINDOW_SECONDS);
      const inside = (n) => n.start >= start && n.start < end;
      const seeds = starts.filter(([i, s]) => inside(image[i]) && inside(s))
        .map(([i, s]) => ({ imageStart: image[i].start, offset: s.start - image[i].start }));
      const shift = windowShift(seeds, options);
      if (shift === null) continue;
      const pairs = [];
      for (const n of image) {
        if (!inside(n)) continue;
        const close = s => Math.abs(s.start - n.start - shift) <= tolerance;
        const candidates = soundByPitch.get(n.midi)?.filter(close);
        if (candidates?.length !== 1) continue;
        const [s] = candidates;
        if (!inside(s) || used.has(s)) continue;
        const competing = imageByPitch.get(n.midi)
          .filter(other => Math.abs(s.start - other.start - shift) <= tolerance);
        if (competing.length === 1) pairs.push([n, s]);
      }
      if (pairs.length < options.durationMinMatches || new Set(pairs.map(([n]) => n.start)).size < 3) continue;
      let measured = 0;
      for (const [n, s] of pairs) {
        if (s.velocitySource !== 'sound' || n.velocitySource === 'sound') continue;
        n.velocity = s.velocity;
        n.velocitySource = 'sound';
        used.add(s);
        measured++;
      }
      windows.push({ start: round3(start), end: round3(end), shift: round3(shift), pairs: pairs.length, measured });
      report.velocityMeasured += measured;
    }
  }
  report.velocityWindows = windows;
}

/** Certaines animations éteignent la touche avant la fin entendue. La durée
 * du son ne complète l'image que si ses attaques présentent un décalage stable.
 * On ne déplace aucune attaque, n'invente aucune durée sans note entendue et ne
 * déborde jamais sur la refrappe suivante de la même touche.
 */
function refineNoteDurations(image, matches, options, report) {
  const aligned = alignedMatches(image, matches, options);
  if (!aligned) return;
  const { pairs, shift } = aligned;
  report.durationAlignment = round2(shift);
  const nextSame = new Map();
  const nextStarts = new Map();
  for (const n of [...image].sort((a, b) => b.start - a.start)) {
    nextStarts.set(n, nextSame.get(n.midi));
    nextSame.set(n.midi, n.start);
  }
  for (const [i, s] of pairs) {
    const n = image[i];
    if (!Number.isFinite(n.end) || n.end <= n.start) continue;
    if (Math.abs(s.start - n.start - shift) > options.durationOnsetTolerance) continue;
    const heardDuration = s.end - s.start;
    const visualDuration = (n.imageEnd ?? n.end) - (n.imageStart ?? n.start);
    // Une vraie tenue longue, vue ET entendue, ne doit pas subir les plafonds
    // réservés aux notes incertaines lors du nettoyage et du rejeu.
    if (Math.abs(heardDuration - visualDuration) <= options.durationOnsetTolerance) n.durationConfirmed = true;
    if (heardDuration > options.durationMaxSound) continue;
    const next = nextStarts.get(n);
    const end = round3(Math.min(n.start + heardDuration, n.end + options.durationMaxExtension,
      Number.isFinite(next) ? next - 0.001 : Infinity));
    if (end <= n.end + 0.001) continue;
    n.imageEnd ??= n.end;
    n.end = end;
    n.durationSource = 'sound';
    report.durationExtended++;
  }
}

/** Notes entendues → {midi, start, end, velocity 0-1}, triées, sans bruit. */
export function normalizeSoundNotes(list, options = {}) {
  const o = { ...SOUND_CHECK_DEFAULTS, ...options };
  return (list || [])
    .filter((n) => Number.isFinite(n?.midi) && Number.isFinite(n?.onset ?? n?.start))
    .map((n) => {
      const start = Number(n.onset ?? n.start);
      const endRaw = Number(n.offset ?? n.end);
      const v = Number(n.velocity);
      return {
        midi: Math.round(n.midi),
        start,
        end: Number.isFinite(endRaw) && endRaw > start ? endRaw : start + 0.25,
        velocity: Number.isFinite(v) ? (v > 1 ? v / 127 : v) : 0.6,
        ...(Number.isFinite(n.velocity) && v > 0 && v <= 127 ? { velocitySource: 'sound' } : {}),
      };
    })
    .filter((n) => n.midi >= 21 && n.midi <= 108 && n.end - n.start >= o.minDuration && n.velocity >= o.minVelocity)
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** Plages de temps où l'image « voit » quelque chose (chaque note élargie de `gap`, fusionnées). */
function coverage(notes, gap) {
  const spans = notes
    .map((n) => [n.start - gap, n.end + gap])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  return merged;
}

function covered(ranges, t) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t < ranges[mid][0]) hi = mid - 1;
    else if (t > ranges[mid][1]) lo = mid + 1;
    else return true;
  }
  return false;
}

/**
 * Montées / descentes rapides vues à l'image : suites d'attaques (≤ 2 notes ensemble) de plus en plus
 * hautes — ou de plus en plus basses — espacées de `runStep` au plus.
 * @returns {{start: number, end: number, lo: number, hi: number}[]}
 */
export function findRuns(notes, options = {}) {
  const o = { ...SOUND_CHECK_DEFAULTS, ...options };
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  // Attaques : notes commençant ensemble (à 30 ms près).
  const events = [];
  for (const n of sorted) {
    const last = events[events.length - 1];
    if (last && n.start - last.start <= 0.03) last.notes.push(n);
    else events.push({ start: n.start, notes: [n] });
  }
  const single = events.map((e) => ({
    start: e.start,
    end: Math.max(...e.notes.map((n) => n.end)),
    size: e.notes.length,
    // La note qui « mène » : la plus haute (montée) ou la plus basse (descente) ; on garde les deux.
    hi: Math.max(...e.notes.map((n) => n.midi)),
    lo: Math.min(...e.notes.map((n) => n.midi)),
  }));
  const runs = [];
  let i = 0;
  while (i < single.length) {
    if (single[i].size > 2) { i += 1; continue; }
    let j = i;
    let dir = 0;
    while (j + 1 < single.length) {
      const a = single[j];
      const b = single[j + 1];
      if (b.size > 2 || b.start - a.start > o.runStep) break;
      const step = b.hi - a.hi;
      if (step === 0 || Math.abs(step) > 14) break;
      const d = step > 0 ? 1 : -1;
      if (dir !== 0 && d !== dir) break;
      dir = d;
      j += 1;
    }
    if (j - i + 1 >= o.runMinEvents) {
      const part = single.slice(i, j + 1);
      runs.push({
        start: part[0].start,
        end: part[part.length - 1].end,
        lo: Math.min(...part.map((p) => p.lo)),
        hi: Math.max(...part.map((p) => p.hi)),
      });
      i = j + 1;
    } else {
      i += 1;
    }
  }
  return runs;
}

/**
 * Recoupe les notes lues à l'image avec celles entendues.
 * @param {{midi: number, start: number, end: number, hand?: string|null, velocity?: number}[]} imageNotes
 * @param {{midi: number, onset: number, offset?: number, velocity?: number}[]} soundList - transcription du son
 * @param {object} [options] - voir SOUND_CHECK_DEFAULTS
 * @returns {{ notes: object[], report: {
 *   reliable: boolean, reason: string|null, imageNotes: number, soundNotes: number, confirmed: number,
 *   octaveFixed: number, addedGap: number, addedSlide: number, heardOnly: number, unsupported: number }}}
 */
export function reconcileWithSound(imageNotes, soundList, options = {}) {
  const o = { ...SOUND_CHECK_DEFAULTS, ...options };
  const image = (imageNotes || []).map((n) => ({ ...n }));
  const spans = Array.isArray(o.spans) && o.spans.length ? o.spans : null;
  const inSpan = (n) => !spans || spans.some((sp) => n.start >= sp.start && n.start < sp.end);
  const sound = normalizeSoundNotes(soundList, o).filter(inSpan);
  const report = {
    reliable: false, reason: null, imageNotes: image.length, soundNotes: sound.length,
    confirmed: 0, octaveFixed: 0, addedGap: 0, addedSlide: 0, heardOnly: 0, unsupported: 0, speechSkipped: 0,
    globalShift: 0, octaveInferred: 0, studied: image.length, sampled: false,
    durationExtended: 0, durationAlignment: null,
    velocityMeasured: 0, timingRefined: 0, performanceAlignment: null,
    phraseLinked: 0,
  };
  if (!sound.length) { report.reason = 'no-sound'; return { notes: image, report }; }
  if (!image.length) { report.reason = 'no-image'; return { notes: image, report }; }

  const claimed = new Set();
  const matches = new Map();
  const outside = spans ? image.map((n, idx) => idx).filter((idx) => !inSpan(image[idx])) : [];
  const studiedNotes = image.map((n, idx) => ({ n, idx })).filter(({ n }) => inSpan(n));
  report.studied = studiedNotes.length;
  report.sampled = Boolean(spans);
  if (!studiedNotes.length) { report.reason = 'unreliable'; return { notes: image, report }; }
  const byImageStart = studiedNotes.sort((a, b) => a.n.start - b.n.start);

  // Candidats : notes entendues d'attaque proche, la plus proche dans le temps d'abord.
  const nearby = (n, predicate) => {
    const out = [];
    for (let k = 0; k < sound.length; k += 1) {
      const s = sound[k];
      if (s.start < n.start - o.onsetTol) continue;
      if (s.start > n.start + o.onsetTol) break;
      if (!claimed.has(k) && predicate(s)) out.push({ k, s, d: Math.abs(s.start - n.start) });
    }
    return out.sort((a, b) => a.d - b.d);
  };

  // 1. Même hauteur.
  const unmatched = [];
  for (const { n, idx } of byImageStart) {
    const c = nearby(n, (s) => s.midi === n.midi)[0];
    if (c) { claimed.add(c.k); matches.set(idx, c.s); report.confirmed += 1; } else unmatched.push({ n, idx });
  }
  // 2. Même note, autre octave.
  const fixes = [];
  const lost = [];
  for (const { n, idx } of unmatched) {
    const c = !o.imageIsAuthority && nearby(n, (s) => s.midi !== n.midi && pc(s.midi) === pc(n.midi) && Math.abs(s.midi - n.midi) <= 24)[0];
    if (c) { claimed.add(c.k); fixes.push({ idx, midi: c.s.midi, sound: c.s }); } else { report.unsupported += 1; lost.push(idx); }
  }

  // Garde-fou : l'image et le son se recoupent-ils assez pour croire le son ?
  const shared = report.confirmed + fixes.length;
  if (shared / studiedNotes.length < o.minReliable) {
    report.reason = 'unreliable';
    report.unsupported = studiedNotes.length - report.confirmed;
    return { notes: image, report };
  }
  report.reliable = true;
  // Le taux ci-dessus rassure sur la provenance du son, mais il ne mesure
  // pas la couverture inverse. Quelques notes justes ne valident pas la vidéo.
  if (sound.length >= 24 && studiedNotes.length < sound.length * 0.25) {
    report.reason = 'sparse-image';
    return { notes: image, report };
  }

  for (const f of fixes) {
    const n = image[f.idx];
    // Pas de doublon : la même hauteur ne peut pas déjà sonner au même instant.
    const clash = image.some((m, i) => i !== f.idx && m.midi === f.midi && Math.abs(m.start - n.start) < 0.1);
    if (clash) { report.unsupported += 1; continue; }
    n.octaveFrom = n.midi;
    n.midi = f.midi;
    matches.set(f.idx, f.sound);
    report.octaveFixed += 1;
  }

  // [Claude] — 2026-10-15 — Décalage d'octave général. Mesuré sur « Above All » (clavier dessiné lu une
  // octave trop bas) : 1168 des 1376 notes retrouvées au son étaient à +12. Le recoupement corrige
  // chaque note qu'il retrouve, mais laissait telles quelles les ~740 que le son ne confirme pas : la
  // vidéo sonnait alors mi-juste, mi-une octave trop bas. Une erreur de calage du clavier est la même
  // pour toutes les notes : on l'étend aux notes non confirmées.
  const shiftCount = new Map();
  for (const f of fixes) {
    const was = image[f.idx].octaveFrom ?? image[f.idx].midi;
    shiftCount.set(f.midi - was, (shiftCount.get(f.midi - was) || 0) + 1);
  }
  const matched = report.confirmed + fixes.length;
  const [topShift, topCount] = [...shiftCount].sort((a, b) => b[1] - a[1])[0] || [0, 0];
  if (topShift !== 0 && matched >= o.globalShiftMin && topCount / matched >= o.globalShiftShare) {
    report.globalShift = topShift;
    for (const idx of [...lost, ...outside]) {
      const n = image[idx];
      const to = n.midi + topShift;
      if (to < 21 || to > 108) continue;
      const clash = image.some((m, i) => i !== idx && m.midi === to && Math.abs(m.start - n.start) < 0.1);
      if (clash) continue;
      n.octaveFrom = n.midi;
      n.midi = to;
      report.octaveInferred += 1;
    }
  }

  // 3. Notes entendues sans équivalent à l'image : lacune, glissando, ou simple « entendu ».
  const seen = o.imageIsAuthority ? [] : coverage(image, o.blindGap);
  const speech = (o.speech || []).filter((p) => Number.isFinite(p?.start) && Number.isFinite(p?.end) && p.end > p.start);
  const runs = o.imageIsAuthority ? [] : findRuns(image, o);
  const added = [];
  for (let k = 0; k < sound.length; k += 1) {
    if (claimed.has(k)) continue;
    if (o.imageIsAuthority) { report.heardOnly += 1; continue; }
    const s = sound[k];
    let kind = null;
    if (!covered(seen, s.start)) kind = 'gap';
    // [Claude] — 2026-12-05 — Pendant que le pianiste parle, sa voix est transcrite comme du piano : sur le Short de
    // Narcisse, les 316 « lacunes » comblées tombaient toutes dans sa parole (notes de 50–80 ms, chromatiques) et le
    // rejeu de 0:20–0:33 n'avait « rien à voir avec la vidéo ». Une note entendue seule n'est pas ajoutée là.
    if (kind === 'gap' && speech.some((p) => s.start >= p.start - 0.2 && s.start <= p.end + 0.2)) { report.speechSkipped += 1; continue; }
    else if (runs.some((r) => s.start >= r.start - 0.05 && s.start <= r.end + 0.1 && s.midi >= r.lo - 2 && s.midi <= r.hi + 2)) kind = 'slide';
    if (!kind) { report.heardOnly += 1; continue; }
    // La main d'une note de glissando : celle de la note vue la plus proche.
    let hand = null;
    if (kind === 'slide') {
      let best = Infinity;
      for (const m of image) {
        const d = Math.abs(m.start - s.start) + Math.abs(m.midi - s.midi) * 0.02;
        if (d < best) { best = d; hand = m.hand || null; }
      }
    }
    added.push({
      midi: s.midi,
      start: round2(s.start),
      end: round2(s.end),
      hand,
      velocity: s.velocity,
      ...(s.velocitySource ? { velocitySource: s.velocitySource } : {}),
      from: 'son',
      kind,
    });
    if (kind === 'gap') report.addedGap += 1; else report.addedSlide += 1;
  }

  const aligned = (o.refineVelocities || o.refineTiming || o.refineLinks) && refineExpression(image, matches, o, report);
  if (!aligned && o.imageIsAuthority && o.refineVelocities) {
    refineWindowVelocities(image, sound, matches, spans, o, report);
  }
  if (o.refineTiming && aligned) {
    // Les notes ajoutées venaient déjà du son : elles doivent partager la même
    // horloge que les touches recoupées, au lieu d'arriver un décalage trop tard.
    for (const n of added) {
      n.soundStart = n.start;
      n.soundEnd = n.end;
      n.start = Math.max(0, round3(n.start - aligned.shift));
      n.end = Math.max(n.start + o.minDuration, round3(n.end - aligned.shift));
      n.timingSource = 'sound';
    }
  }
  if (o.refineDurations) refineNoteDurations(image, matches, o, report);
  const notes = [...image, ...added].sort((a, b) => a.start - b.start || a.midi - b.midi);
  if (o.refineLinks && aligned) {
    const heard = new Map(aligned.pairs.map(([i, s]) => [image[i], s]));
    for (const [n, link] of sourcePhraseLinks(notes, heard)) {
      n.preLinkEnd = n.end;
      n.end = link.end;
      n.phraseLink = link;
      report.phraseLinked++;
    }
  }
  return { notes, report };
}

/** Phrase pour l'écran : ce que le son a changé dans la lecture à l'image. */
export function soundCheckSentence(report) {
  if (!report) return '';
  if (report.reason === 'sparse-image') return IMAGE_READING_FAILED;
  if (report.reason === 'not-installed') return 'La transcription des notes au son n\'est pas installée : les notes viennent de l\'image seule.';
  if (report.reason === 'no-sound') return `Le son n'a pas pu être transcrit${report.detail ? ` (${report.detail})` : ''} : les notes viennent de l'image seule.`;
  if (report.reason === 'unreliable') return 'Le son et l\'image ne se recoupent pas assez (musique de fond ?) : les notes viennent de l\'image seule.';
  if (!report.reliable) return '';
  const parts = [`${report.confirmed} notes de l'image confirmées par le son`];
  if (report.sampled) parts.unshift(`son écouté par extraits (${report.studied} notes comparées)`);
  if (report.octaveFixed) parts.push(`${report.octaveFixed} octave${report.octaveFixed > 1 ? 's' : ''} corrigée${report.octaveFixed > 1 ? 's' : ''}`);
  if (report.octaveInferred) parts.push(`${report.octaveInferred} de plus d'après le décalage général du clavier`);
  if (report.addedGap) parts.push(`${report.addedGap} note${report.addedGap > 1 ? 's' : ''} ajoutée${report.addedGap > 1 ? 's' : ''} là où l'image ne voyait rien`);
  if (report.addedSlide) parts.push(`${report.addedSlide} note${report.addedSlide > 1 ? 's' : ''} ajoutée${report.addedSlide > 1 ? 's' : ''} dans des glissandos`);
  if (report.durationExtended) parts.push(`${report.durationExtended} durées brèves complétées d'après le son`);
  if (report.velocityMeasured) parts.push(`${report.velocityMeasured} nuances relevées note par note dans le son`);
  if (report.timingRefined) parts.push(`${report.timingRefined} attaques affinées d'après le son`);
  if (report.phraseLinked) parts.push(`${report.phraseLinked} raccords de phrase ajustés d'après l'image et le son`);
  return `${parts.join(', ')}.`;
}
