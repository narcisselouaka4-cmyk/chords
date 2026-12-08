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
//      Pour les barres, sans horloge globale, le retard est suivi de proche en proche (trackPerformance).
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

/** Le retard son − image d'une vidéo à barres n'est pas une constante : les barres suivent un
 * MIDI presque calé sur la grille, le son garde le rubato du pianiste (Just the Two of Us :
 * de −430 à +230 ms selon la phrase). On le suit de proche en proche :
 *   1. CHAÎNE — la plus longue suite de paires de même hauteur, dans l'ordre de l'image et du son,
 *      dont le retard ne change que progressivement (40 ms + 120 ms par seconde d'écart) ; elle
 *      peut repartir d'un autre retard (une phrase suivante), en tronçons distincts ;
 *   2. COURBE — autour de chaque instant, droite robuste (Theil-Sen) sur les maillons voisins,
 *      gardée seulement si ces maillons s'y tiennent (écart médian ≤ 25 ms) ;
 *   3. PAIRES — une note de l'image prend la note entendue de même hauteur à ±50 ms de la courbe,
 *      si elle est unique dans les deux sens (une refrappe ambiguë reste sans force).
 * Chaque main a sa chaîne (la basse part souvent avant l'accord). Les paires donnent la force
 * entendue ; la courbe donne à TOUTES les notes des extraits écoutés leur date dans le jeu
 * (`performanceStart` / `performanceEnd`), que le rejeu utilise (teacher-notes.js). Les dates de
 * l'image restent celles de l'analyse et de l'affichage sur la vidéo. Les refrappes entendues
 * pendant une barre tenue sont ajoutées (heardRestrikes).
 * Mesuré sur Just the Two of Us (transcription complète) : 1 611 forces au son sur 2 075 notes
 * (180 avec des fenêtres fixes), ordre des forces conforme à l'énergie de la fondamentale dans
 * 85 % des paires de même hauteur (56 % avec le niveau global).
 */
const TRACK = {
  maxOffset: 0.6, lookBack: 3, baseStep: 0.04, stepPerSecond: 0.12,
  radius: 0.75, minLinks: 5, maxSpread: 0.025, tolerance: 0.05, maxGap: 4, reach: 0.75, restartCost: 1, restrikeVelocity: 30 / 127,
};

function performanceChain(image, sound) {
  const soundByPitch = Map.groupBy(sound, s => s.midi);
  const order = new Map([...image].sort((a, b) => a.start - b.start || a.midi - b.midi).map((n, i) => [n, i]));
  const pairs = [];
  for (const n of image) {
    for (const s of soundByPitch.get(n.midi) || []) {
      const offset = s.start - n.start;
      if (Math.abs(offset) <= TRACK.maxOffset) pairs.push({ n, s, offset, rank: order.get(n) });
    }
  }
  pairs.sort((a, b) => a.rank - b.rank || a.s.start - b.s.start);
  const score = [];
  const previous = [];
  const restart = [];
  let bestOld = -1;
  let old = 0;
  let bestBefore = -1;
  let bestRank = -1;
  for (let p = 0; p < pairs.length; p++) {
    const P = pairs[p];
    while (old < p && pairs[old].n.start < P.n.start - TRACK.lookBack) {
      if (bestOld < 0 || score[old] > score[bestOld]) bestOld = old;
      old++;
    }
    // Meilleure chaîne finie sur une note antérieure de l'image (rangs strictement inférieurs).
    for (let q = bestRank + 1; q < p; q++) {
      if (pairs[q].rank >= P.rank) break;
      if (bestBefore < 0 || score[q] > score[bestBefore]) bestBefore = q;
      bestRank = q;
    }
    // Après un silence de trois secondes, ou contre une pénalité d'un maillon,
    // la chaîne peut repartir d'un autre retard (une phrase suivante, un autre rubato).
    let best = bestOld >= 0 ? score[bestOld] : 0;
    let from = bestOld;
    let jumped = true;
    if (bestBefore >= 0 && score[bestBefore] - TRACK.restartCost > best) {
      best = score[bestBefore] - TRACK.restartCost;
      from = bestBefore;
    }
    let closest = Infinity;
    for (let q = p - 1; q >= old; q--) {
      const Q = pairs[q];
      if (Q.rank >= P.rank || Q.s === P.s || Q.s.start > P.s.start + TRACK.baseStep) continue;
      const step = Math.abs(P.offset - Q.offset);
      if (step > TRACK.baseStep + TRACK.stepPerSecond * (P.n.start - Q.n.start)) continue;
      if (score[q] > best || (score[q] === best && step < closest)) {
        best = score[q];
        from = q;
        closest = step;
        jumped = false;
      }
    }
    score[p] = best + 1;
    previous[p] = from;
    restart[p] = jumped;
  }
  let last = -1;
  for (let p = 0; p < pairs.length; p++) if (last < 0 || score[p] > score[last]) last = p;
  const chain = [];
  const heard = new Set();
  for (let p = last; p >= 0; p = previous[p]) {
    if (!heard.has(pairs[p].s)) chain.unshift({ ...pairs[p], restart: restart[p] });
    heard.add(pairs[p].s);
  }
  // Tronçons : un retard suivi sans saut.
  let segment = 0;
  for (const link of chain) {
    if (link.restart) segment++;
    link.segment = segment;
  }
  return chain;
}

/** Retard local à l'instant t, ou null si les maillons voisins ne s'accordent pas.
 * Seul le tronçon qui a le plus de maillons autour de t compte : de part et d'autre
 * d'un saut, deux retards différents ne se mélangent pas. */
function chainOffsetAt(chain, t) {
  const around = chain.filter(link => Math.abs(link.n.start - t) <= 2 * TRACK.radius);
  if (!around.length) return null;
  const bySegment = Map.groupBy(around, link => link.segment);
  const closeCount = (links) => links.filter(link => Math.abs(link.n.start - t) <= TRACK.radius).length;
  const links = [...bySegment.values()].sort((a, b) => closeCount(b) - closeCount(a))[0];
  // En bord de phrase, les maillons les plus proches (jusqu'à deux rayons) complètent le voisinage.
  let near = links.filter(link => Math.abs(link.n.start - t) <= TRACK.radius);
  if (near.length < TRACK.minLinks) {
    near = [...links].sort((a, b) => Math.abs(a.n.start - t) - Math.abs(b.n.start - t)).slice(0, TRACK.minLinks);
  }
  if (near.length < TRACK.minLinks) return null;
  const slopes = [];
  for (let a = 0; a < near.length; a++) {
    for (let b = a + 1; b < near.length; b++) {
      const dt = near[b].n.start - near[a].n.start;
      if (dt > 0.05) slopes.push((near[b].offset - near[a].offset) / dt);
    }
  }
  const slope = slopes.length ? Math.max(-0.5, Math.min(0.5, median(slopes))) : 0;
  const residual = (link) => link.offset - slope * (link.n.start - t);
  const offset = median(near.map(residual));
  return median(near.map(link => Math.abs(residual(link) - offset))) <= TRACK.maxSpread ? offset : null;
}

/** Retard interpolé entre les paires sûres (ancres) d'un même extrait écouté ; d'un seul côté,
 * il ne se prolonge pas loin : il change de plusieurs dizaines de ms par seconde. */
function anchoredCurve(anchors, spans) {
  const inSpan = (t) => !spans || spans.some(sp => t >= sp.start && t < sp.end);
  const sameSpan = (a, b) => !spans || spans.some(sp => a >= sp.start && a < sp.end && b >= sp.start && b < sp.end);
  return (t) => {
    if (!anchors.length || !inSpan(t)) return null;
    let k = anchors.findIndex(a => a.t >= t);
    if (k < 0) k = anchors.length;
    const before = anchors[k - 1];
    const after = anchors[k];
    const usable = (a, reach) => a && Math.abs(a.t - t) <= reach && sameSpan(a.t, t);
    if (usable(before, TRACK.maxGap / 2) && usable(after, TRACK.maxGap / 2) && after.t > before.t) {
      return before.offset + (after.offset - before.offset) * (t - before.t) / (after.t - before.t);
    }
    const nearest = [before, after].filter(a => usable(a, TRACK.reach)).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
    return nearest ? nearest.offset : null;
  };
}

function trackPerformance(image, sound, spans, options, report) {
  // Chaque main a son rubato : à l'image, la basse et l'accord d'un même temps tombent ensemble,
  // au son la basse part souvent avant (Just the Two of Us : jusqu'à 110 ms). Un retard par main,
  // et celui des deux mains ensemble quand une main seule n'a pas assez de maillons.
  const handOf = (n) => (n.hand === 'lh' || n.hand === 'rh' ? n.hand : 'both');
  const chains = new Map([['both', performanceChain(image, sound)]]);
  for (const hand of ['lh', 'rh']) {
    const own = image.filter(n => n.hand === hand);
    if (own.length && own.length < image.length) chains.set(hand, performanceChain(own, sound));
  }
  const chainOffset = (n) => (chains.has(handOf(n)) ? chainOffsetAt(chains.get(handOf(n)), n.start) : null)
    ?? chainOffsetAt(chains.get('both'), n.start);
  const offsetAt = new Map();
  for (const n of image) offsetAt.set(n, chainOffset(n));
  const soundByPitch = Map.groupBy(sound, s => s.midi);
  const imageByPitch = Map.groupBy(image, n => n.midi);
  const tolerance = Math.min(TRACK.tolerance, options.durationOnsetTolerance);
  const heard = new Set();
  const pairs = new Map();
  const pairUp = (offsets, fallback) => {
    const found = [];
    for (const n of image) {
      const offset = offsets.get(n);
      if (offset == null || pairs.has(n)) continue;
      const candidates = (soundByPitch.get(n.midi) || []).filter(s => Math.abs(s.start - n.start - offset) <= tolerance);
      if (candidates.length !== 1 || heard.has(candidates[0])) continue;
      const [s] = candidates;
      const rivals = imageByPitch.get(n.midi).filter(other => other !== n
        && Math.abs(s.start - other.start - (offsetAt.get(other) ?? fallback?.get(other) ?? offset)) <= tolerance);
      if (!rivals.length) found.push([n, s]);
    }
    // Une note entendue réclamée deux fois reste sans paire.
    const claims = Map.groupBy(found, ([, s]) => s);
    for (const [s, claimants] of claims) {
      if (claimants.length !== 1) continue;
      heard.add(s);
      pairs.set(claimants[0][0], s);
    }
  };
  pairUp(offsetAt);
  if (pairs.size < options.durationMinMatches) return;

  // Ancres : les paires retenues, par main et toutes ensemble.
  const anchorsOf = (list) => list.map(([n, s]) => ({ t: n.start, offset: s.start - n.start })).sort((a, b) => a.t - b.t);
  const both = anchoredCurve(anchorsOf([...pairs]), spans);
  const byHand = new Map(['lh', 'rh'].map(hand => [hand, anchoredCurve(anchorsOf([...pairs].filter(([n]) => n.hand === hand)), spans)]));
  const curve = (n, t) => byHand.get(handOf(n))?.(t) ?? both(t);
  // Seconde passe : là où les maillons voisins ne tiennent pas sur une droite, la courbe entre
  // deux paires sûres situe encore la note entendue (mêmes règles d'unicité, mêmes ±50 ms).
  pairUp(new Map(image.map(n => [n, pairs.has(n) ? null : curve(n, n.start)])), new Map(image.map(n => [n, curve(n, n.start)])));
  for (const [n, s] of pairs) {
    if (!options.refineVelocities || s.velocitySource !== 'sound' || n.velocitySource === 'sound') continue;
    n.velocity = s.velocity;
    n.velocitySource = 'sound';
    report.velocityMeasured++;
  }
  let timed = 0;
  for (const n of image) {
    const s = pairs.get(n);
    const startOffset = s ? s.start - n.start : curve(n, n.start);
    if (startOffset === null) continue;
    const endOffset = Number.isFinite(n.end) ? (curve(n, n.end) ?? startOffset) : startOffset;
    n.performanceStart = Math.max(0, round3(n.start + startOffset));
    n.performanceEnd = round3(Math.max(n.performanceStart + options.minDuration, (n.end ?? n.start) + endOffset));
    timed++;
  }
  // Une note hors de portée de la courbe (premier accord, fin du morceau, phrase sans maillon) prend
  // le retard médian de ses trois voisines datées les plus proches, de la même main si possible :
  // sans quoi le rejeu d'un passage qui la contient garderait les dates de l'image pour tout le passage.
  const timedNotes = image.filter(n => Number.isFinite(n.performanceStart));
  const borrowed = new Set();
  const inSpan = (t) => !spans || spans.some(sp => t >= sp.start && t < sp.end);
  for (const n of image) {
    if (Number.isFinite(n.performanceStart) || !inSpan(n.start) || !timedNotes.length) continue;
    const byDistance = (list) => [...list].sort((a, b) => Math.abs(a.start - n.start) - Math.abs(b.start - n.start)).slice(0, 3);
    const sameHand = byDistance(timedNotes.filter(m => m.hand === n.hand));
    const near = sameHand.length === 3 && Math.abs(sameHand[2].start - n.start) <= 1.5 ? sameHand : byDistance(timedNotes);
    const offset = median(near.map(m => m.performanceStart - m.start));
    n.performanceStart = Math.max(0, round3(n.start + offset));
    n.performanceEnd = round3(Math.max(n.performanceStart + options.minDuration, (n.end ?? n.start) + offset));
    borrowed.add(n);
    timed++;
  }
  // Une date empruntée aux voisines est trop incertaine pour y chercher une attaque ou une refrappe.
  const restrikes = heardRestrikes(image.filter(n => !borrowed.has(n)), soundByPitch, imageByPitch, pairs, heard, options, report);
  const offsets = [...pairs].map(([n, s]) => s.start - n.start);
  report.performanceTracked = pairs.size;
  report.performanceTimed = timed;
  report.performanceOffsetRange = [round3(Math.min(...offsets)), round3(Math.max(...offsets))];
  return restrikes;
}

/** Une barre peut couvrir deux frappes de la même touche : le MIDI des barres a fusionné une refrappe
 * que le son fait entendre (Just the Two of Us : Si♭5 vers 0:09,5, Mi♭6 vers 0:19,6, deux allumages
 * de la touche à l'image). Une attaque entendue de même hauteur, que nulle autre note vue n'explique,
 * pendant la tenue d'une barre :
 *   - si la barre n'a pas encore d'attaque entendue et que celle-ci tombe à ±150 ms de sa date de
 *     jeu estimée, seule, c'est sa propre attaque (la courbe s'y trompait) : la paire est complétée ;
 *   - si son attaque est déjà entendue, au moins 60 ms plus tôt, c'est une refrappe : la barre est
 *     coupée et la refrappe ajoutée, datée à l'image par le même retard. */
function heardRestrikes(image, soundByPitch, imageByPitch, pairs, heard, options, report) {
  const added = [];
  const explained = (n, s) => (imageByPitch.get(n.midi) || []).some(other => other !== n
    && Number.isFinite(other.performanceStart) && Math.abs(other.performanceStart - s.start) <= 0.12);
  for (const n of [...image].sort((a, b) => a.start - b.start)) {
    if (!Number.isFinite(n.performanceStart) || !Number.isFinite(n.end)) continue;
    let inside = (soundByPitch.get(n.midi) || []).filter(s => !heard.has(s) && s.velocity >= TRACK.restrikeVelocity
      && s.start >= n.performanceStart - 0.15 && s.start < n.performanceEnd && !explained(n, s));
    if (!pairs.has(n)) {
      const close = inside.filter(s => Math.abs(s.start - n.performanceStart) <= 0.15);
      if (close.length !== 1) continue;
      const [own] = close;
      heard.add(own);
      pairs.set(n, own);
      const shift = own.start - n.performanceStart;
      n.performanceStart = round3(own.start);
      n.performanceEnd = round3(Math.max(n.performanceStart + options.minDuration, n.performanceEnd + shift));
      if (options.refineVelocities && own.velocitySource === 'sound' && n.velocitySource !== 'sound') {
        n.velocity = own.velocity;
        n.velocitySource = 'sound';
        report.velocityMeasured++;
      }
      inside = inside.filter(s => s !== own && s.start < n.performanceEnd);
    }
    const strikes = inside.filter(s => s.start >= n.performanceStart + 0.06 && s.start < n.performanceEnd - 0.03);
    if (!strikes.length) continue;
    const offset = n.performanceStart - n.start;
    let piece = n;
    for (const s of strikes) {
      heard.add(s);
      const start = round3(Math.max(piece.start + options.minDuration, s.start - offset));
      if (start >= n.end - options.minDuration) break;
      const next = {
        ...piece, start, performanceStart: round3(s.start),
        velocity: s.velocity, ...(s.velocitySource ? { velocitySource: s.velocitySource } : {}),
        from: 'son', kind: 'restrike',
      };
      piece.end = round3(start - 0.001);
      piece.performanceEnd = round3(s.start - 0.001);
      added.push(next);
      piece = next;
      report.addedRestrike = (report.addedRestrike || 0) + 1;
    }
  }
  return added;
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
    added.push(...(trackPerformance(image, sound, spans, o, report) || []));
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
  if (report.addedRestrike) parts.push(`${report.addedRestrike} refrappe${report.addedRestrike > 1 ? 's' : ''} entendue${report.addedRestrike > 1 ? 's' : ''} dans des barres tenues`);
  if (report.addedSlide) parts.push(`${report.addedSlide} note${report.addedSlide > 1 ? 's' : ''} ajoutée${report.addedSlide > 1 ? 's' : ''} dans des glissandos`);
  if (report.durationExtended) parts.push(`${report.durationExtended} durées brèves complétées d'après le son`);
  if (report.velocityMeasured) parts.push(`${report.velocityMeasured} nuances relevées note par note dans le son`);
  if (report.timingRefined) parts.push(`${report.timingRefined} attaques affinées d'après le son`);
  if (report.performanceTimed) parts.push(`rythme du jeu entendu repris pour le rejeu (${report.performanceTimed} notes)`);
  if (report.phraseLinked) parts.push(`${report.phraseLinked} raccords de phrase ajustés d'après l'image et le son`);
  return `${parts.join(', ')}.`;
}
