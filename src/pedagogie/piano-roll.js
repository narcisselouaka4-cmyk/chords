// Les barres défilent au-dessus du clavier. Leurs deux bords détectent aussi
// les barres creuses, dont le centre a la même couleur que le fond.
import { getPixel } from './frame.js';
import { keyboardPresence } from './key-detection.js';

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const round3 = (x) => Math.round(x * 1000) / 1000;

function rollBounds(strike, width) {
  return {
    first: Math.max(0, strike - Math.round(Math.min(strike * 0.65, width * 27))),
    last: strike - Math.max(4, Math.round(width * 0.9)),
  };
}

export function pianoRollGeometry(frames, geometry) {
  const hint = geometry.strikeY ?? geometry.blackTop;
  if (!Number.isFinite(hint) || hint < 40) return null;
  let strike = hint;
  if (!Number.isFinite(geometry.strikeY)) {
    // Une ligne blanche ne déclenche pas findStrikeLine (ligne rouge).
    // Chercher le pic lumineux continu juste au-dessus du haut des noires.
    let best = 0;
    for (let y = Math.max(0, hint - Math.ceil(geometry.whiteWidth)); y <= hint; y++) {
      const brightness = median(frames.map((frame) => {
        let total = 0;
        for (let x = 0; x < frame.width; x += 4) total += Math.min(...getPixel(frame, x, y));
        return total / Math.ceil(frame.width / 4);
      }));
      if (brightness > best) { strike = y; best = brightness; }
    }
    if (best < 120) strike = hint;
  }
  const width = geometry.whiteWidth;
  const whiteByMidi = new Map(geometry.whiteKeys.map((key) => [key.midi, key]));
  const blackSize = median(geometry.blackKeys.map((key) => key.right - key.left)
    .filter((size) => size >= width * 0.3 && size <= width * 0.85)) || width * 0.6;
  const blackKeys = new Map();
  for (const key of geometry.blackKeys) {
    const boundary = whiteByMidi.get(key.midi - 1)?.right;
    const size = key.right - key.left;
    const regular = !whiteByMidi.has(key.midi + 1) || !Number.isFinite(boundary)
      || (Math.abs(key.center - boundary) <= width * 0.28 && size >= width * 0.3 && size <= width * 0.85);
    // Un reflet ou une main peut fusionner deux noires dans la géométrie.
    // Les blanches adjacentes fixent tout de même la colonne du demi-ton.
    const lane = regular ? { ...key, black: true }
      : { ...key, black: true, center: boundary, left: boundary - blackSize / 2, right: boundary + blackSize / 2 };
    const previous = blackKeys.get(key.midi);
    if (!previous || Math.abs(lane.center - boundary) < Math.abs(previous.center - boundary)) blackKeys.set(key.midi, lane);
  }
  const roll = { strike, width, lanes: [...geometry.whiteKeys, ...blackKeys.values()],
    ...(Number.isFinite(geometry.presenceMin) ? { presenceGeometry: geometry } : {}) };
  // [Claude] — 2026-12-07 — Les noires posées sur une blanche (voir readRollBars) ne se reconnaissent que
  // sur des barres blanches et grises (Noir). Sur des barres colorées, les lettres blanches imprimées
  // sous les barres imitent ce dessin (Just the Two of Us : 1 700 noires inventées). Décidé une fois,
  // sur les images de sondage.
  const seen = frames.flatMap((frame) => readRollBars(frame, roll));
  roll.overlays = seen.length >= 20
    && seen.filter((bar) => bar.color === 'neutral' || bar.color === 'outline').length >= seen.length * 0.8;
  return roll;
}

function barColor(frame, x, y) {
  const [r, g, b] = getPixel(frame, x, y);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 70 || max - min < 28) return max >= 54 ? 'neutral' : 'outline';
  const base = max - min;
  const hue = max === r ? (g - b) / base : max === g ? 2 + (b - r) / base : 4 + (r - g) / base;
  return (Math.round(hue) + 6) % 6;
}

export function readRollBars(frame, roll) {
  const { strike, width, lanes, presenceGeometry } = roll;
  // Le carton de fin peut lui aussi contenir un contour animé.
  if (presenceGeometry && keyboardPresence(frame, presenceGeometry) < presenceGeometry.presenceMin) return [];
  const { first, last } = rollBounds(strike, width);
  const span = Math.max(1, Math.round(width * 0.08));
  const prepared = lanes.map((lane) => {
    const radius = (lane.right - lane.left) / 2;
    const spread = Math.max(1, width * 0.13);
    return {
      ...lane, l0: Math.round(lane.center - radius - spread), l1: Math.round(lane.center - radius + spread),
      r0: Math.round(lane.center + radius - spread), r1: Math.round(lane.center + radius + spread),
      top: null, bottom: null,
    };
  });
  // [Claude] — 2026-12-07 — Deux blanches voisines jouées ensemble (Fa et Sol d'un lick rapide, une
  // appoggiature) tracent une seule bande claire, sans bord entre elles : chaque couloir y perdait
  // son bord intérieur et les deux notes disparaissaient (Noir, 1:25). On relie les blanches contiguës,
  // et la noire tenue par-dessus le bord d'une blanche (Sol + La♭ du blues, Noir 0:30).
  const whites = prepared.filter((lane) => !lane.black).sort((a, b) => a.center - b.center);
  const blacks = prepared.filter((lane) => lane.black);
  whites.forEach((lane, i) => {
    const next = whites[i + 1];
    lane.next = next && Math.abs(next.left - lane.right) <= width * 0.1 ? next : null;
    if (lane.next) lane.next.previous = lane;
    lane.blackAfter = blacks.find((k) => k.left > lane.center && k.left < lane.right && k.right > lane.right) ?? null;
    lane.blackBefore = blacks.find((k) => k.right < lane.center && k.right > lane.left && k.left < lane.left) ?? null;
  });
  const bars = [];
  const levels = new Uint8Array(frame.width);
  const edges = new Int16Array(frame.width);
  const minHeight = Math.max(4, width * 0.85);
  const brightAcross = (lane, y) => {
    const radius = Math.max(1, Math.round((lane.right - lane.left) * 0.17));
    const x = Math.round(lane.center);
    for (let offset = -radius; offset <= radius; offset += radius) {
      const i = (y * frame.width + x + offset) * frame.channels;
      if (!(Math.max(frame.data[i], frame.data[i + 1], frame.data[i + 2]) >= 90)) return false;
    }
    return true;
  };
  const grayFillAcross = (lane, y) => {
    const radius = Math.max(1, Math.round((lane.right - lane.left) * 0.17));
    const x = Math.round(lane.center);
    for (let offset = -radius; offset <= radius; offset += radius) {
      const pixel = getPixel(frame, x + offset, y);
      if (Math.min(...pixel) < 54 || Math.max(...pixel) - Math.min(...pixel) >= 28) return false;
    }
    return true;
  };
  const capped = (lane, y) => {
    // Deux bords de barres creuses voisines peuvent encadrer une colonne vide.
    // Une vraie barre a un trait transversal à son extrémité.
    for (let near = Math.max(first, y - 4); near <= Math.min(last, y + 4); near++) {
      if (brightAcross(lane, near)) return true;
    }
    return false;
  };
  const segment = (lane, top, bottom) => {
    if (bottom - top + 1 >= minHeight) {
      const head = bottom < last && capped(lane, bottom);
      const tail = top > first && capped(lane, top);
      if (head || tail) {
        const samples = [0.2, 0.4, 0.6, 0.8].map((share) => Math.round(top + (bottom - top) * share));
        const bright = samples.filter((y) => brightAcross(lane, y));
        // Sur les touches noires, une barre blanche pleine peut être grisée.
        // Examiner l’intérieur, en gardant les critères des contours et des extrémités.
        const color = bright.length >= 3 ? barColor(frame, lane.center, bright[1])
          : samples.filter((y) => grayFillAcross(lane, y)).length >= 3 ? 'neutral' : 'outline';
        return { midi: lane.midi, top, bottom, head, tail, color };
      }
    }
  };
  const close = (lane) => {
    const bar = segment(lane, lane.top, lane.bottom);
    if (lane.parts && typeof bar?.color !== 'number') {
      // Ne pas créer de contour gris en raccordant des franges colorées voisines.
      for (const { top, bottom } of [...lane.parts, { top: lane.partTop, bottom: lane.bottom }]) {
        const part = segment(lane, top, bottom);
        if (part) bars.push(part);
      }
    } else if (bar) bars.push(bar);
    lane.parts = null;
    lane.partTop = null;
    lane.top = null;
  };
  // [Claude] — 2026-12-07 — Les reflets animés d'une barre colorée (Just the Two of Us) coupent ses bords
  // sur quelques rangées : une tenue sortait en 20 morceaux de 50 ms. Le creux reste de la couleur de la
  // barre, alors qu'entre deux attaques on voit le fond. Un creux court et coloré ne sépare donc rien.
  // Les barres blanches et grises (Noir) n'ont pas de teinte : leur comportement ne change pas.
  const colouredGap = (lane, from, to) => {
    if (to - from + 1 > width * 4) return false;
    const x = Math.round(lane.center);
    const hue = barColor(frame, x, lane.bottom);
    if (typeof hue !== 'number') return false;
    const radius = Math.max(1, Math.round((lane.right - lane.left) * 0.17));
    for (let y = from; y <= to; y++) {
      for (let offset = -radius; offset <= radius; offset += radius) {
        const shade = barColor(frame, x + offset, y);
        if (typeof shade !== 'number' || Math.min((shade - hue + 6) % 6, (hue - shade + 6) % 6) > 1) return false;
      }
    }
    return true;
  };
  // Un glyphe sur le côté ou un reflet peut effacer les bords d'une blanche
  // colorée. Pour un petit trou, deux colonnes intérieures de même teinte
  // doivent le traverser. Pour un long trou, exiger un cœur violet/rose plus large.
  const uninterruptedCore = (lane, from, to) => {
    const gap = to - from + 1;
    if (lane.black || gap > width * 12) return false;
    const short = gap <= width;
    if (!short && gap <= width * 4) return false;
    const center = Math.round(lane.center);
    const radius = Math.max(1, Math.round(width * 0.25));
    let adjacent = 0;
    for (let x = center - radius; x <= center + radius; x++) {
      const hue = barColor(frame, x, from - 3);
      let y = from;
      if (hue === 4 || hue === 5) {
        for (; y <= to + 1; y++) {
          const shade = barColor(frame, x, y);
          if (short ? hue !== shade : shade !== 4 && shade !== 5) break;
        }
      }
      adjacent = y > to + 1 ? adjacent + 1 : 0;
      if (adjacent >= (short ? 2 : 3)) return true;
    }
    return false;
  };
  const hit = (lane, y) => {
    if (lane.top !== null && y - lane.bottom > 2 && !colouredGap(lane, lane.bottom + 1, y - 1)) {
      if (uninterruptedCore(lane, lane.bottom + 1, y - 1)) {
        lane.parts ??= [];
        lane.parts.push({ top: lane.partTop ?? lane.top, bottom: lane.bottom });
        lane.partTop = y;
      } else close(lane);
    }
    lane.top ??= y;
    lane.bottom = y;
  };
  const near = (x, target) => Math.abs(x - target) <= width * 0.2;
  for (let y = first; y <= last; y++) {
    let i = y * frame.width * frame.channels;
    for (let x = 0; x < frame.width; x++, i += frame.channels) {
      levels[x] = Math.max(frame.data[i], frame.data[i + 1], frame.data[i + 2]);
    }
    for (let x = span; x < frame.width - span; x++) edges[x] = levels[x + span] - levels[x - span];
    for (const lane of prepared) {
      let left = lane.l0;
      let right = lane.r0;
      for (let x = left + 1; x <= lane.l1; x++) if (edges[x] > (edges[left] || 0)) left = x;
      for (let x = right + 1; x <= lane.r1; x++) if (edges[x] < (edges[right] || 0)) right = x;
      lane.rowLeft = left;
      lane.rowRight = right;
      const outside = Math.max(levels[left - span] ?? 0, levels[right + span] ?? 0);
      const inside = Math.min(levels[left + span] ?? 0, levels[right - span] ?? 0);
      // Un glyphe imprimé dans la barre voisine forme parfois deux bords,
      // mais l'extérieur d'un côté reste aussi brillant que l'intérieur.
      const expectedWidth = lane.right - lane.left;
      const centered = Math.abs((left + right) / 2 - lane.center) <= width * 0.14;
      const measuredWidth = right - left;
      lane.rowHit = centered && measuredWidth >= expectedWidth * 0.7 && measuredWidth <= expectedWidth * (lane.black ? 1.55 : 1.25)
        && edges[left] >= 28 && edges[right] <= -28 && inside - outside >= 22;
      if (lane.rowHit) hit(lane, y);
    }
    const opens = (lane) => edges[lane.rowLeft] >= 28 && near(lane.rowLeft, lane.left);
    const shuts = (lane) => edges[lane.rowRight] <= -28 && near(lane.rowRight, lane.right);
    // Une noire allumée sur le bord d'une blanche allumée : elle reste claire d'un bout à l'autre (une
    // lettre imprimée la coupe), et sa teinte plus sombre marque une marche à l'intérieur de la blanche.
    // Sans cette marche, c'est le bord de la blanche seule qui tombe près du bord de la noire (Fa, Fa♯).
    // Barres sans couleur seulement (voir pianoRollGeometry), vérifié aussi au pixel.
    const colourless = (x) => {
      const pixel = getPixel(frame, Math.round(x), y);
      return Math.max(...pixel) - Math.min(...pixel) < 28;
    };
    const overlays = (lane, after) => {
      if (!colourless(lane.center) || !colourless(after ? lane.left - width * 0.3 : lane.right + width * 0.3)) return false;
      for (let x = Math.round(lane.left) + 1; x < Math.round(lane.right) - 1; x++) if (levels[x] < 90) return false;
      const inner = Math.round(after ? lane.left : lane.right);
      for (let x = inner - 2; x <= inner + 2; x++) {
        if ((after ? levels[x - 1] - levels[x + 1] : levels[x + 1] - levels[x - 1]) >= 28) return true;
      }
      return false;
    };
    // La blanche voisine éteinte : sinon c'est elle qui prolonge la bande, pas la noire.
    const lit = (lane, x) => Boolean(lane) && levels[Math.round(x)] >= 90;
    for (const white of roll.overlays ? whites : []) {
      const after = white.blackAfter;
      const before = white.blackBefore;
      const body = levels[Math.round(white.center)] >= 90;
      for (const [black, edge, beyond] of [[after, shuts, lit(white.next, white.next?.right - 2)],
        [before, opens, lit(white.previous, white.previous?.left + 2)]]) {
        if (body && black && !black.rowHit && !beyond && edge(black) && overlays(black, black === after)) {
          hit(black, y);
          black.rowHit = true;
        }
      }
    }
    // Une bande claire qui couvre exactement deux ou trois blanches contiguës, éventuellement bordée
    // d'une noire : un bord net au début, un à la fin, et aucune coupure aux frontières.
    for (const white of whites) {
      if (white.rowHit) continue;
      const before = white.blackBefore;
      const chain = opens(white) ? [white] : roll.overlays && before && opens(before) && overlays(before, false) ? [before, white] : null;
      if (!chain) continue;
      const from = chain[0].rowLeft;
      let lane = white;
      let to = null;
      for (;;) {
        if (shuts(lane)) {
          if (chain.length > 1) to = lane.rowRight;
          break;
        }
        const boundary = Math.round(lane.right);
        const after = lane.blackAfter;
        if (roll.overlays && after && shuts(after) && overlays(after, true) && Math.min(levels[boundary], levels[boundary + 1]) >= 90) {
          chain.push(after);
          to = after.rowRight;
          break;
        }
        if (!lane.next || chain.filter((member) => !member.black).length >= 3
          || Math.min(levels[boundary - 2], levels[boundary], levels[boundary + 2]) < 90) break;
        lane = lane.next;
        chain.push(lane);
      }
      if (to === null) continue;
      const outside = Math.max(levels[from - span] ?? 0, levels[to + span] ?? 0);
      const inside = Math.min(levels[from + span] ?? 0, levels[to - span] ?? 0);
      if (inside - outside >= 22) for (const member of chain) hit(member, y);
    }
  }
  for (const lane of prepared) if (lane.top !== null) close(lane);
  const labelled = withLabels(frame, bars, prepared, { width, last });
  if (roll.overlays) return labelled;
  const separated = separatePinkBars(frame, labelled, blacks, { first, last, width });
  for (const bar of separated) {
    if (bar.head || !bar.tail || bar.color !== 5 || bar.bottom >= last - width) continue;
    const lane = blacks.find(lane => lane.midi === bar.midi);
    if (lane && hasRoseLabel(frame, lane.center, bar.bottom)) bar.labelHead = true;
  }
  const roseKeys = blacks.filter(lane => {
    const x = Math.round(lane.center);
    let rose = 0;
    for (const dy of [8, 11, 14]) for (const dx of [-1, 0, 1]) {
      const [r, g, b] = getPixel(frame, x + dx, strike + dy);
      if (r >= 140 && r - g >= 95 && r - b >= 12) rose++;
    }
    return rose >= 6;
  }).map(lane => lane.midi);
  if (roseKeys.length) separated.roseKeys = roseKeys;
  return separated;
}

// Le nom blanc d'une noire peut entourer un cœur rose sombre. Ses deux
// côtés et l'arrêt du corps se lisent alors mieux que le capuchon central.
function hasRoseLabel(frame, center, bottom) {
  const x = Math.round(center);
  let pink = 0;
  let left = 0;
  let right = 0;
  const white = (x, y) => Math.min(...getPixel(frame, x, y)) >= 165;
  for (let y = bottom - 6; y < bottom; y++) {
    const [r, g, b] = getPixel(frame, x, y);
    if (r - b >= 20 && r - g >= 40) pink++;
    if (white(x - 2, y) || white(x - 3, y)) left++;
    if (white(x + 2, y) || white(x + 3, y)) right++;
  }
  return pink >= 4 && left >= 2 && right >= 2 && Math.max(...getPixel(frame, x, bottom + 3)) < 70;
}

// Résoudre le cas de deux petits corps roses au bord de la même blanche
// violette : la luminance confond leurs bords, le rouge par rapport au bleu
// délimite les deux corps de la noire même lorsque la blanche continue.
function separatePinkBars(frame, bars, lanes, { first, last, width }) {
  const remove = new Set();
  const added = [];
  for (const lane of lanes) {
    const host = bars.find((bar) => Math.abs(bar.midi - lane.midi) === 1 && bar.color === 4 && bar.bottom - bar.top >= width * 5);
    if (!host) continue;
    const x = Math.round(lane.center);
    const pink = (y) => [-1, 0, 1].some((dx) => {
      const [r, g, b] = getPixel(frame, x + dx, y);
      return r >= 110 && r - b >= 14 && r - g >= 30;
    });
    const printedLabel = (y) => [-2, -1, 0, 1, 2].some((dx) => Math.min(...getPixel(frame, x + dx, y)) >= 130);
    const marks = [];
    let top = -1;
    let bottom = -1;
    const close = () => {
      if (bottom - top < width * 0.55 || bottom - top > width * 2.2) return;
      let end = bottom;
      const limit = Math.min(last, bottom + Math.round(width * 1.15));
      for (let y = Math.max(top, bottom - 7); y <= limit; y++) {
        if (printedLabel(y)) end = Math.max(end, y);
        if (y - end >= 4) break;
      }
      marks.push({ midi: lane.midi, top, bottom: end, head: end < last - width * 0.75, tail: top > first, color: 5 });
    };
    for (let y = Math.max(first, Math.round(host.top - width * 3)); y <= Math.min(last, host.bottom); y++) {
      if (!pink(y)) continue;
      if (top < 0 || y - bottom > 3) {
        if (top >= 0) close();
        top = y;
      }
      bottom = y;
    }
    if (top >= 0) close();
    if (marks.length !== 2 || marks[1].top - marks[0].bottom < width * 0.5) continue;
    const [upper, lower] = marks;
    // Garder les autres barres de la noire au-dessus et au-dessous du recouvrement.
    for (const bar of bars) {
      if (bar.midi === lane.midi && bar.bottom >= upper.top - width * 0.5 && bar.top <= lower.bottom + width * 0.5) remove.add(bar);
    }
    added.push(...marks);
  }
  return remove.size || added.length ? [...bars.filter((bar) => !remove.has(bar)), ...added] : bars;
}

/**
 * [Claude] — 2026-12-07 — Barres colorées : le nom de la note est imprimé en blanc au bout de la barre,
 * sous un trait sombre (Just the Two of Us). La barre s'arrêtait au-dessus (attaque 70 ms trop tard) et la
 * lettre sortait comme une petite note à part. La lettre rejoint sa barre, prolongée jusqu'à son vrai bout,
 * sans jamais atteindre la barre suivante du même couloir.
 */
function withLabels(frame, bars, lanes, { width, last }) {
  const dropped = new Set();
  for (const lane of lanes) {
    const own = bars.filter((bar) => bar.midi === lane.midi).sort((a, b) => a.top - b.top);
    const radius = Math.max(1, Math.round((lane.right - lane.left) * 0.17));
    const x = Math.round(lane.center);
    const lit = (y) => [-radius, 0, radius].some((offset) => Math.max(...getPixel(frame, x + offset, y)) >= 70);
    own.forEach((bar, i) => {
      if (typeof bar.color !== 'number' || dropped.has(bar)) return;
      const label = own[i + 1];
      if (label && typeof label.color !== 'number' && label.bottom - label.top <= width * 2 && label.top - bar.bottom <= width) {
        bar.bottom = label.bottom;
        bar.head ||= label.head;
        dropped.add(label);
      }
      const next = own.slice(i + 1).find((other) => !dropped.has(other));
      const limit = Math.min(last, bar.bottom + width * 2, (next?.top ?? Infinity) - 3);
      let dark = 0;
      for (let y = bar.bottom + 1; y <= limit && dark <= 2; y++) {
        if (lit(y)) {
          bar.bottom = y;
          dark = 0;
        } else dark++;
      }
      // Au ras du clavier, la lueur des touches cache le bas de la barre, qui reste collé sur quelques
      // rangées : ce n'est plus une tête qui descend, et chaque image y daterait une fausse attaque.
      if (bar.bottom >= last - width * 0.75) bar.head = false;
    });
  }
  return dropped.size ? bars.filter((bar) => !dropped.has(bar)) : bars;
}

function visitRollShifts(frames, roll, visit, lag = 4) {
  for (let i = lag; i < frames.length; i++) {
    const a = frames[i - lag];
    const b = frames[i];
    const dt = b.t - a.t;
    if (dt <= 0) continue;
    const byPitch = new Map();
    for (const bar of b.bars) {
      if (!byPitch.has(bar.midi)) byPitch.set(bar.midi, []);
      byPitch.get(bar.midi).push(bar);
    }
    for (const previous of a.bars) {
      for (const next of byPitch.get(previous.midi) || []) {
        if (next.color !== previous.color) continue;
        const head = previous.head && next.head;
        const tail = previous.tail && next.tail;
        const headShift = next.bottom - previous.bottom;
        const tailShift = next.top - previous.top;
        if (head && tail && Math.abs(headShift - tailShift) > roll.width * 0.4) continue;
        if (head) visit(previous.bottom, next.bottom, dt, b.t, i, previous.midi);
        if (tail) visit(previous.top, next.top, dt, b.t, i, previous.midi);
      }
    }
  }
}

export function measureRollSpeed(frames, roll) {
  const votes = new Map();
  const binWidth = Math.max(4, roll.width * 0.45);
  let total = 0;
  visitRollShifts(frames, roll, (from, to, dt) => {
    const speed = (to - from) / dt;
    if (speed < roll.width * 2 || speed > roll.strike * 3) return;
    const bin = Math.round(speed / binWidth);
    if (!votes.has(bin)) votes.set(bin, []);
    votes.get(bin).push(speed);
    total++;
  });
  const strongest = [...votes.values()].sort((a, b) => b.length - a.length)[0];
  return strongest?.length >= 8 && strongest.length >= total * 0.25 ? median(strongest) : null;
}

function heightTravelTime(bins, first, last, band, strike) {
  const points = bins.flatMap((bin) => bin.length >= 12 ? [{
    y: median(bin.map((sample) => sample.y)),
    pace: 1 / median(bin.map((sample) => sample.speed)),
  }] : []);
  if (points.length < 4) return null;
  const top = points[0];
  const bottom = points.at(-1);
  if (top.y - first > band * 1.5 || last - bottom.y > band * 1.5
    || points.some((point, i) => i > 0 && point.y - points[i - 1].y > band * 2.5)) return null;
  const paces = points.map(({ pace }) => pace);
  if (Math.max(...paces) / Math.min(...paces) < 1.08) return null;

  // Interpoler les secondes par pixel et intégrer par trapèzes. Au ras du clavier,
  // où les extrémités disparaissent, prolonger le dernier rythme observé.
  bottom.remaining = (strike - bottom.y) * bottom.pace;
  for (let i = points.length - 2; i >= 0; i--) {
    const a = points[i];
    const b = points[i + 1];
    a.remaining = b.remaining + (b.y - a.y) * (a.pace + b.pace) / 2;
  }
  return (y) => {
    if (y <= top.y) return top.remaining + (top.y - y) * top.pace;
    for (let i = 1; i < points.length; i++) {
      const b = points[i];
      if (y > b.y) continue;
      const a = points[i - 1];
      const pace = a.pace + (b.pace - a.pace) * (y - a.y) / (b.y - a.y);
      return b.remaining + (b.y - y) * (pace + b.pace) / 2;
    }
    return (strike - y) * bottom.pace;
  };
}

/** Mesure courte : quatre couloirs et des bords répartis en hauteur doivent se déplacer ensemble. */
function frameRollRates(frames, roll, speed) {
  const edges = Array.from({ length: frames.length }, () => []);
  visitRollShifts(frames, roll, (from, to, dt, t, i, midi) => {
    const rate = (to - from) / dt;
    if (rate >= speed * 0.3 && rate <= speed * 1.65) edges[i].push({ from, rate, midi });
  }, 1);
  const localRates = edges.map((samples) => {
    if (samples.length < 4) return null;
    const rate = median(samples.map((sample) => sample.rate));
    const supported = samples.filter((sample) => Math.abs(sample.rate - rate) <= speed * 0.15);
    if (supported.length < samples.length * 0.6 || new Set(supported.map((sample) => sample.midi)).size < 4) return null;
    const heights = supported.map((sample) => sample.from);
    if (Math.max(...heights) - Math.min(...heights) < roll.width * 2) return null;
    return median(supported.map((sample) => sample.rate));
  });
  // Combler au plus quelques images entre deux déplacements concordants.
  return localRates.map((rate, i) => {
    if (rate !== null) return rate;
    for (let radius = 1; radius <= 3; radius++) {
      const earlier = localRates[i - radius];
      const later = localRates[i + radius];
      if (earlier && later && Math.abs(earlier - later) < speed * 0.15) return (earlier + later) / 2;
    }
    return null;
  });
}

function timeTravelDistance(bins, speed, span, step, frames, roll) {
  const measured = bins.map((bin) => {
    if (bin.length < 16) return null;
    const heights = bin.map(({ y }) => y).sort((a, b) => a - b);
    const speeds = bin.map((sample) => sample.speed).sort((a, b) => a - b);
    const at = (data, part) => data[Math.floor(data.length * part)];
    const rate = at(speeds, 0.5);
    // Un changement de cadence doit être visible simultanément à plusieurs hauteurs.
    if (at(heights, 0.8) - at(heights, 0.2) < span * 0.27
      || at(speeds, 0.75) - at(speeds, 0.25) > rate * 0.18) return null;
    return Math.abs(rate - speed) < speed * 0.06 ? speed : rate;
  });
  const filled = measured.map((rate, i) => {
    if (rate !== null) return rate;
    const previous = measured[i - 1];
    const next = measured[i + 1];
    // Un trou isolé ne coupe pas un passage encadré par deux mesures concordantes.
    return previous && next && Math.abs(previous - next) < previous * 0.06 ? (previous + next) / 2 : speed;
  });
  // Écarter un changement vu dans un seul quart de seconde.
  const rates = filled.map((rate, i) =>
    (filled[i - 1] ?? speed) === speed && (filled[i + 1] ?? speed) === speed ? speed : rate);

  const interval = frames[1].t - frames[0].t;
  if (interval <= 0 || interval > 0.04) {
    return rates.every((rate) => rate === speed) ? null : travelDistance(rates, speed, step);
  }
  // Des pas courts et longs alternent parfois d'une image à l'autre. Le vote à quatre
  // images peut alors être dispersé même si les barres avancent ensemble. Reprendre
  // uniquement les quarts revenus à la vitesse globale et corroborés par un quart voisin.
  const localRates = frameRollRates(frames, roll, speed);
  const close = (rate) => Math.abs(rate - speed) < speed * 0.08;
  const alternating = rates.map((rate, j) => {
    const start = Math.ceil(j * step / interval);
    const count = Math.ceil((j + 1) * step / interval) - start;
    const observed = localRates.slice(start + 1, start + count + 1).filter((rate) => rate !== null);
    if (rate !== speed || observed.length < count * 0.65) return null;
    const slow = observed.map((rate) => rate <= speed * 0.7);
    if (slow.filter(Boolean).length < 2 || observed.filter(close).length < 2
      || slow.filter((value, i) => i > 0 && value !== slow[i - 1]).length < 3) return null;
    return observed.reduce((sum, rate) => sum + rate, 0) / observed.length;
  });
  const fine = rates.map((rate, i) => alternating[i] && (alternating[i - 1] || alternating[i + 1])
    ? alternating[i] : rate);
  // Un quart à cheval sur une rupture peut mêler les deux cadences au lag
  // de quatre images. Si la cadence suivante domine déjà les pas courts et
  // que les cellules encadrantes diffèrent, éviter le retour à la vitesse globale.
  for (let j = 1; j < rates.length - 1; j++) {
    if (rates[j] !== speed || rates[j - 1] === speed || rates[j + 1] === speed) continue;
    if (Math.abs(rates[j - 1] - rates[j + 1]) < speed * 0.23) continue;
    const start = Math.ceil(j * step / interval);
    const count = Math.ceil((j + 1) * step / interval) - start;
    const following = localRates.slice(start + 1, start + count + 1)
      .filter((rate) => rate !== null && Math.abs(rate - rates[j + 1]) <= speed * 0.12);
    if (following.length >= count * 0.7) fine[j] = median(following);
  }
  return fine.every((rate) => rate === speed) ? null : travelDistance(fine, speed, step);
}

function travelDistance(rates, speed, step) {
  // Relier le déplacement parcouru à l'horloge de la vidéo. Un bord observé
  // avant un changement de cadence peut atteindre la frappe après celui-ci.
  const distances = [0];
  for (const rate of rates) distances.push(distances.at(-1) + rate * step);
  const distance = (t) => {
    const i = Math.max(0, Math.min(rates.length, Math.floor(t / step)));
    return distances[i] + (t - i * step) * (rates[i] ?? speed);
  };
  const time = (y) => {
    let low = 0;
    let high = rates.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (distances[mid] <= y) low = mid;
      else high = mid - 1;
    }
    return low * step + (y - distances[low]) / (rates[low] ?? speed);
  };
  return { distance, time };
}

function rollProjection(frames, roll, speed) {
  const { strike, width } = roll;
  const { first, last } = rollBounds(strike, width);
  const band = width * 2;
  const heightBins = Array.from({ length: Math.ceil((last - first) / band) }, () => []);
  const step = 0.25;
  const timeBins = Array.from({ length: Math.floor(frames.at(-1).t / step) + 1 }, () => []);
  const validation = [];
  visitRollShifts(frames, roll, (from, to, dt, t, i) => {
    const localSpeed = (to - from) / dt;
    if (dt > 0.2 || from < first || to > last || localSpeed < speed * 0.35 || localSpeed > speed * 1.65) return;
    const y = (from + to) / 2;
    // Chaque quatrième image éprouve les modèles sur des déplacements qui n'ont pas servi à les ajuster.
    if (i % 4 === 0) validation.push({ from, to, dt, t });
    else {
      const sample = { y, speed: localSpeed };
      heightBins[Math.floor((y - first) / band)]?.push(sample);
      timeBins[Math.floor((t - dt / 2) / step)]?.push(sample);
    }
  });
  const constant = (t, y) => t + (strike - y) / speed;
  if (validation.length < 24) return constant;
  const height = heightTravelTime(heightBins, first, last, band, strike);
  const temporal = timeTravelDistance(timeBins, speed, last - first, step, frames, roll);
  // Borner l'influence des faux bords. L'erreur reste exprimée en secondes
  // pour comparer les deux profils et garder le meilleur sur les images réservées.
  const error = (residual) => validation.reduce((sum, shift) =>
    sum + Math.min(0.04, Math.abs(residual(shift))), 0) / validation.length;
  const constantError = error(({ from, to, dt }) => (to - from) / speed - dt);
  const heightError = height ? error(({ from, to, dt }) => height(from) - height(to) - dt) : Infinity;
  const temporalError = temporal ? error(({ from, to, dt, t }) =>
    temporal.time(temporal.distance(t - dt) + to - from) - t) : Infinity;
  if (heightError < constantError * 0.85 && heightError <= temporalError) return (t, y) => t + height(y);
  if (temporalError < constantError * 0.85) return (t, y) => temporal.time(temporal.distance(t) + strike - y);
  return constant;
}

function colorHands(notes, attacks) {
  const groups = new Map();
  for (const note of notes) {
    if (note.handColor === null) continue;
    if (!groups.has(note.handColor)) groups.set(note.handColor, []);
    groups.get(note.handColor).push(note.midi);
  }
  const [a, b] = [...groups].sort((x, y) => y[1].length - x[1].length);
  if (!a || !b || b[1].length < 3 || a[1].length + b[1].length < notes.filter((note) => note.handColor !== null).length * 0.85) return new Map();
  const pitchA = median(a[1]);
  const pitchB = median(b[1]);
  if (Math.abs(pitchA - pitchB) < 10) return new Map();
  const palette = new Map([[a[0], pitchA < pitchB ? 'lh' : 'rh'], [b[0], pitchA < pitchB ? 'rh' : 'lh']]);
  // Valider la palette sur des attaques où deux registres bien séparés
  // donnent un repère indépendant de la couleur du contour.
  let pairs = 0;
  let ordered = 0;
  for (const group of attacks) {
    const colored = group.filter((note) => palette.has(note.handColor));
    const low = colored[0];
    const high = colored.at(-1);
    if (!high || high.midi - low.midi <= 16 || low.handColor === high.handColor) continue;
    pairs++;
    if (palette.get(low.handColor) === 'lh') ordered++;
  }
  return ordered >= 3 && ordered >= pairs * 0.8 ? palette : new Map();
}

// Garder ensemble une attaque qu'une seule main peut couvrir. Une coupure
// compacte demande deux couleurs confirmées et ordonnées dans deux registres.
function assignRollHands(notes, monochrome) {
  const maxSpan = 16;
  const maxFingers = 5;
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
  const attacks = [];
  for (const note of sorted) {
    const group = attacks.at(-1);
    if (group && note.start - group[0].start < 0.05) group.push(note);
    else attacks.push([note]);
  }
  const pitchGroups = attacks.map((attack) => [...attack].sort((a, b) => a.midi - b.midi));
  const span = (group) => group.at(-1).midi - group[0].midi;
  const reachable = (group) => group.length <= maxFingers && span(group) <= maxSpan;
  const colors = colorHands(notes, pitchGroups);
  const hinted = (note) => colors.get(note.handColor);
  const last = { lh: null, rh: null };
  const neutral = { lh: 47, rh: 72 };
  const result = new Map();
  for (const group of pitchGroups) {
    const now = Math.min(...group.map(({ start }) => start));
    // La dernière position se conserve dans une phrase. Après un silence,
    // les centres du grave et de l'aigu redonnent un point de départ.
    const cost = (hand, part) => {
      if (!part.length) return 0;
      const center = (part[0].midi + part.at(-1).midi) / 2;
      const recent = last[hand] && now - last[hand].t <= 1.5;
      const distance = Math.abs(center - (recent ? last[hand].center : neutral[hand]));
      const conflict = part.filter((note) => hinted(note) && hinted(note) !== hand).length;
      return distance + conflict * 11 + Math.max(0, span(part) - maxSpan) * 5 + Math.max(0, part.length - maxFingers) * 20;
    };
    const compact = reachable(group);
    let best = Infinity;
    let chosen = 0;
    const firstCut = compact ? 0 : 1;
    const lastCut = compact ? group.length : group.length - 1;
    for (let cut = firstCut; cut <= lastCut; cut++) {
      const lower = group.slice(0, cut);
      const upper = group.slice(cut);
      const split = lower.length && upper.length;
      const gap = split ? upper[0].midi - lower.at(-1).midi : 0;
      if (compact && split && (gap < (monochrome ? 1 : 5) || !lower.some((n) => hinted(n) === 'lh') || !upper.some((n) => hinted(n) === 'rh')
        || lower.some((n) => hinted(n) === 'rh') || upper.some((n) => hinted(n) === 'lh'))) continue;
      const score = cost('lh', lower) + cost('rh', upper) + (compact && split ? 5 : 0) - gap;
      if (score < best) {
        best = score;
        chosen = cut;
      }
    }
    for (const [index, note] of group.entries()) {
      // Sur les barres creuses et pleines, conserver la convention confirmée
      // même si les deux mains se rapprochent ou se croisent (Noir).
      result.set(note, (monochrome && hinted(note)) || (index < chosen ? 'lh' : 'rh'));
    }
    for (const hand of ['lh', 'rh']) {
      const part = group.filter((note) => result.get(note) === hand);
      if (part.length) last[hand] = { t: now, center: (part[0].midi + part.at(-1).midi) / 2 };
    }
  }
  return result;
}

// Un petit contour sans couleur peut rester au même endroit pendant une partie
// du tutoriel (logo ou texte). Vérifier que ses deux bords restent immobiles.
// Les barres courtes gardent leur passage lorsqu'elles descendent.
function stationaryBars(frames, width) {
  const running = new Map();
  const stationary = new Set();
  for (const { t, bars } of frames) {
    for (const bar of bars) {
      if (typeof bar.color === 'number' || !bar.tail || bar.bottom - bar.top > width * 2.5) continue;
      const active = (running.get(bar.midi) ?? []).filter((run) => t - run.last <= 0.1);
      running.set(bar.midi, active);
      let match = active.find(({ top, bottom }) =>
        Math.abs(bar.top - top) <= 3 && Math.abs(bar.bottom - bottom) <= 3);
      if (!match) {
        match = { top: bar.top, bottom: bar.bottom, first: t, last: t, bars: [] };
        active.push(match);
      }
      match.last = t;
      if (match.fixed) stationary.add(bar);
      else {
        match.bars.push(bar);
        if (match.bars.length >= 5 && t - match.first >= 0.18) {
          for (const observation of match.bars) stationary.add(observation);
          match.bars = [];
          match.fixed = true;
        }
      }
    }
  }
  return stationary;
}

// Ces étiquettes ne servent qu'à compléter le relevé. Elles ne recalculent
// ni la vitesse de chute ni les attaques déjà attestées par une vraie tête.
function addLabelledNotes(frames, project, measured, stationary, duration, window) {
  const tracks = new Map();
  const flashes = new Map();
  const down = new Map();
  for (const { t, bars } of frames) {
    const rose = bars.roseKeys || [];
    for (const [midi, pulse] of down) {
      if (rose.includes(midi)) continue;
      down.delete(midi);
      if (!flashes.has(midi)) flashes.set(midi, []);
      flashes.get(midi).push({ ...pulse, end: t });
    }
    for (const midi of rose) {
      if (!down.has(midi)) down.set(midi, { start: t, frames: 0 });
      down.get(midi).frames++;
    }
    for (const bar of bars) {
      if (!bar.labelHead || stationary.has(bar)) continue;
      const start = project(t, bar.bottom + 0.5);
      const end = project(t, bar.top - 0.5);
      const candidates = tracks.get(bar.midi) || [];
      if (!tracks.has(bar.midi)) tracks.set(bar.midi, candidates);
      const track = candidates.findLast(n => t > n.time && t - n.time <= 0.115
        && bar.bottom > n.bottom && bar.top > n.top
        && Math.abs(start - n.starts.at(-1)) <= window && Math.abs(end - n.ends.at(-1)) <= window);
      if (track) {
        track.starts.push(start);
        track.ends.push(end);
        Object.assign(track, { time: t, top: bar.top, bottom: bar.bottom });
      } else {
        candidates.push({ starts: [start], ends: [end], time: t, first: t, top: bar.top, bottom: bar.bottom });
      }
    }
  }
  for (const [midi, candidates] of tracks) {
    const confirmed = new Set();
    for (const track of candidates) {
      if (track.starts.length < 4 || track.time - track.first < 0.099) continue;
      const estimate = median(track.starts);
      const release = median(track.ends);
      const proof = (flashes.get(midi) || []).filter(pulse => pulse.frames >= 2
        && Math.abs(pulse.start - estimate) <= 0.16 && Math.abs(pulse.end - release) <= 0.18);
      if (proof.length === 1) confirmed.add(proof[0]);
    }
    for (const pulse of confirmed) {
      const start = round3(pulse.start);
      const end = round3(Math.min(duration, pulse.end));
      if (end - start < 0.05) continue;
      const overlapping = measured.filter(n => n.midi === midi && n.start < end + 0.01 && n.end > start - 0.01);
      if (overlapping.length) {
        const [note] = overlapping;
        const first = [...confirmed].find(p => Math.abs(note.start - p.start) <= 0.035 && p.end < start - 0.06);
        // Deux corps et deux allumages séparés prouvent la refrappe
        // lorsqu'une seule tenue atteint déjà le deuxième relâchement.
        if (overlapping.length !== 1 || note.handColor !== 5 || !first || Math.abs(note.end - end) > 0.05) continue;
        note.end = round3(first.end);
      }
      // Une fausse refrappe voisine peut commencer exactement quand sa
      // touche s'éteint au profit de celle que l'on vient de retrouver.
      for (let i = measured.length - 1; i >= 0; i--) {
        const n = measured[i];
        if (n.handColor !== 5 || n.midi === midi || Math.abs(n.midi - midi) > 2
          || Math.abs(n.start - start) > 0.035 || n.end > end + 0.035) continue;
        const pulses = flashes.get(n.midi) || [];
        if (pulses.some(p => p.end > n.start + 0.02 && p.start < n.end)) continue;
        const previous = pulses.find(p => p.frames >= 2 && Math.abs(p.end - n.start) <= 0.035);
        if (!previous || !measured.some(old => old.midi === n.midi && old !== n
          && Math.abs(old.end - n.start) <= 0.01 && Math.abs(old.start - previous.start) <= 0.075)) continue;
        measured.splice(i, 1);
      }
      measured.push({ midi, start, end, color: 5, handColor: 5, rollBar: true,
        durationConfirmed: true, durationSource: 'image' });
    }
  }
}

export function rollNoteEvents(frames, roll, duration) {
  const speed = measureRollSpeed(frames, roll);
  if (!speed) return null;
  const tracks = new Map();
  const running = new Map();
  const window = Math.min(0.055, Math.max(0.026, 4 / speed));
  // [Claude] — 2026-12-07 — Les reflets d'une barre colorée décalent parfois son haut juste après son entrée
  // à l'écran : quelques fausses fins, contre une vraie fin revue sur des dizaines d'images. On retient la fin
  // la plus souvent vue, et la note reste ouverte tant que sa barre est visible (`reach`).
  const agreedEnd = (tails, minVotes = 1) => {
    const sorted = [...tails].sort((a, b) => a - b);
    let best = [];
    for (let i = 0, j = 0; i < sorted.length; i = j) {
      for (j = i + 1; j < sorted.length && sorted[j] - sorted[j - 1] <= window; j++);
      if (j - i >= best.length) best = sorted.slice(i, j);
    }
    return best.length >= minVotes ? median(best) : undefined;
  };
  const project = rollProjection(frames, roll, speed);
  const stationary = stationaryBars(frames, roll.width);
  const { first, last } = rollBounds(roll.strike, roll.width);
  for (const { t, bars } of frames) {
    for (const bar of bars) {
      if (stationary.has(bar)) continue;
      if (!tracks.has(bar.midi)) tracks.set(bar.midi, []);
      const notes = tracks.get(bar.midi);
      if (!running.has(bar.midi)) running.set(bar.midi, []);
      const open = running.get(bar.midi);
      while (open.length && Math.max(open[0].end, open[0].reach) < t - window * 2) open.shift();
      const onset = project(t, bar.bottom + 0.5);
      const release = project(t, bar.top - 0.5);
      if (bar.head) {
        // [Claude] — 2026-12-07 — Certaines vidéos ralentissent les barres près du clavier (Just the Two
        // of Us) : la même tête glisse de 130 ms sur son trajet. On la suit d'une image à la suivante.
        let note = open.find((n) => Math.abs(n.start - onset) <= window
          || (t - n.lastHeadFrame <= 0.15 && Math.abs(n.heads.at(-1) - onset) <= window));
        if (!note) {
          note = {
            midi: bar.midi, start: onset, end: release, reach: release,
            heads: [], tails: [], clipped: [], paired: new Map(), colors: [],
          };
          notes.push(note);
          open.push(note);
        }
        if (note.lastHeadFrame === t) continue;
        note.firstHeadFrame ??= t;
        note.lastHeadFrame = t;
        note.heads.push(onset);
        note.start = median(note.heads);
        note.colors.push(bar.color);
        note.reach = Math.max(note.reach, release);
        if (bar.tail) {
          note.tails.push(release);
          note.paired.set(t, { top: bar.top, bottom: bar.bottom, color: bar.color, release });
        } else if (typeof bar.color === 'number' && bar.top === first && bar.bottom - first >= (last - first) * 0.65) {
          note.clipped.push(release);
        }
        note.end = note.tails.length ? agreedEnd(note.tails) : Math.max(note.end, release);
      } else if (bar.tail) {
        // La tête est déjà arrivée (ou la frappe l'éblouit). La queue reste
        // observable et donne la fin d'une tenue même coupée en haut au départ.
        const note = open.filter((n) => n.start <= onset + window).at(-1);
        if (note && (!note.tails.length || Math.abs(note.end - release) <= window * 2 || release > note.end)) {
          note.reach = Math.max(note.reach, release);
          note.tails.push(release);
          (note.tailOnsets ??= []).push(onset);
          note.end = agreedEnd(note.tails);
        }
      } else {
        // Tenue plus longue que l'écran : ni tête ni fin visibles, mais la note continue ; elle reste
        // ouverte jusqu'à ce que sa vraie fin paraisse (Just the Two of Us, accord tenu de 3 à 5 s).
        const note = open.filter((n) => n.start <= onset + window).at(-1);
        if (note) note.reach = Math.max(note.reach, release);
      }
    }
  }
  // Pour deux pistes auxquelles le suivi a donné la même fin, retourner aux images
  // communes. Deux corps distincts peuvent s'y suivre, ou un reflet couper le
  // corps au-dessus d'une tête attestée par l'étiquette au ras du clavier.
  const sameTailEvidence = (previous, note) => {
    let separateFrames = 0;
    let earlierLabel = false;
    for (const [t, upper] of note.paired) {
      const lower = previous.paired.get(t);
      if (!lower || lower.top <= upper.bottom || typeof upper.color !== 'number') continue;
      if (typeof lower.color === 'number' && lower.color !== upper.color && lower.bottom - lower.top >= roll.width * 2
        && upper.bottom - upper.top >= roll.width * 2 && Math.abs(lower.release - note.start) <= window * 2
        && upper.release - lower.release > window * 2) separateFrames++;
      if (lower.color === 'outline' && lower.top - upper.bottom >= roll.width * 2
        && roll.strike - lower.bottom <= roll.width * 3 && note.start - previous.start >= window * 4) earlierLabel = true;
    }
    return { separateBars: separateFrames >= 2, earlierLabel };
  };
  const measured = [];
  for (const notes of tracks.values()) {
    const distinct = [];
    const followed = (n) => n.heads.length >= 3 && n.lastHeadFrame - n.firstHeadFrame >= 0.095;
    // Une tête passagère (un reflet de barre colorée) a pu recueillir les fins de la barre où elle est née :
    // elle les rend à cette note, sans quoi la tenue garde ses seules fausses fins (Just the Two of Us, 0:07).
    // Pas sur des barres blanches : sous le titre de Noir, une vraie note peu suivie n'est pas un reflet.
    const coloured = (n) => n.colors.filter((c) => typeof c === 'number').length * 2 > n.colors.length;
    // [Claude] — 2026-12-08 — Une queue vue sans tête revient à la dernière note ouverte, dans l'ordre de
    // création : un reflet d'une image né après la vraie attaque, mais daté avant elle, recueillait ses
    // fins (Do5 de 0:45, tenu jusqu'à 46,96 s, coupé à 46,32 s). Une fin recueillie par une tête non
    // suivie revient à la note suivie commencée le plus tard avant elle, si celle-ci suit le reflet.
    // Seulement vers une note restée sans aucune fin à elle (ailleurs, ses fins font déjà foi), et jamais
    // par-dessus une autre attaque suivie de la même touche, ni vers une fin qu'une autre attaque tient déjà
    // (deux Do4 étiquetés à 1:48,5 et 1:48,7, que la même fin réunirait).
    const received = new Set();
    for (const stray of notes.filter((n) => !followed(n) && n.tailOnsets?.length)) {
      const kept = [];
      const keptOnsets = [];
      stray.tails.forEach((release, i) => {
        const onset = stray.tailOnsets[i];
        if (onset === undefined) { kept.push(release); return; }
        const owner = notes.filter((n) => followed(n) && n.start <= onset + window && n.start < release)
          .sort((a, b) => b.start - a.start)[0];
        const between = owner && notes.some((n) => n !== owner && followed(n) && ((n.start > owner.start + window
          && n.start < release) || n.tails.some((r) => Math.abs(r - release) <= window * 2)));
        if (owner && !between && owner.start > stray.start + window && !owner.tails.some((r) => !received.has(r))) {
          received.add(release);
          owner.tails.push(release);
          owner.reach = Math.max(owner.reach, release);
        } else { kept.push(release); keptOnsets.push(onset); }
      });
      if (kept.length === stray.tails.length) continue;
      stray.tails = kept;
      stray.tailOnsets = keptOnsets;
      for (const owner of notes) if (followed(owner) && owner.tails.length) owner.end = agreedEnd(owner.tails);
    }
    for (const stray of notes.filter((n) => !followed(n) && n.tails.length && coloured(n))) {
      const host = notes.filter((n) => followed(n) && coloured(n) && n.start < stray.start).sort((a, b) => b.start - a.start)[0];
      if (host && stray.start < host.end + window && !notes.some((n) => followed(n) && n.start > host.start && n.start <= stray.start)) {
        host.tails.push(...stray.tails);
        host.end = agreedEnd(host.tails);
      }
    }
    for (const note of notes.filter((n) => followed(n) && n.start < duration).sort((a, b) => a.start - b.start)) {
      const previous = distinct.at(-1);
      // [Claude] — 2026-12-09 — Barres colorées : le nom blanc (« C ») est posé au bas de la barre, souvent
      // sur la fin de la barre de la noire voisine jouée liée, qui déborde dans la colonne. Le lecteur voyait
      // trois attaques : ce débordement, le nom, puis le corps au-dessus du nom (Do6 bégayé de 0:37 à 0:53,
      // Do4 de 0:53). Dans les 0,16 s du bas d'une barre, le nom (ou un reflet) ne recommence pas la note :
      // il en donne la vraie attaque (au son : 32 cas sur 39). Le corps ne rejoint la barre qu'au-dessus
      // d'un nom vu (ailleurs, deux têtes rapprochées sont deux vraies frappes : Mi♭4 de 0:11).
      const host = !roll.overlays && distinct.findLast((d) => d.tails.length && coloured(d)
        && d.start + window < note.start && note.start < Math.min(d.end - window, d.start + 0.16));
      if (host) {
        const outline = note.colors.filter((c) => c === 'outline').length * 2 > note.colors.length;
        if (outline && (!note.tails.length || note.end <= host.end + window * 2)) {
          // Un nom est une petite boîte ; un contour clair qui longe la barre jusqu'à sa fin (Si de 1:54)
          // n'en déplace pas l'attaque.
          if (!note.tails.length || note.end - note.start <= 0.08) host.labelStart ??= note.start;
          continue;
        }
        if (!outline && host.labelStart !== undefined && note.start > host.labelStart && note.tails.length
          && Math.abs(note.end - host.end) <= window * 2 && !sameTailEvidence(host, note).separateBars) continue;
      }
      // Un reflet ou un caractère peut tracer une deuxième tête dans le corps
      // de la barre. Deux têtes suivies vers la même queue donnent un seul appui.
      // Deux attaques à moins de deux fenêtres l'une de l'autre sont aussi la même barre, perdue un instant
      // (sous le titre de Noir, dans un reflet) : on réunit leurs têtes et leurs fins.
      // Un contour clair et intermittent peut suivre le bord voisin d'une
      // vraie tête colorée. S'il arrive juste après et partage sa fin, ne pas
      // interrompre la barre pleine pour ce contour (Si vers 1:54).
      if (previous?.tails.length && note.tails.length && coloured(previous)
        && note.colors.every((color) => color === 'outline') && note.heads.length * 4 <= previous.heads.length
        && note.start - previous.start <= window * 3 && Math.abs(previous.end - note.end) <= window * 2
        && note.start < previous.end - window) continue;
      if (previous && note.start - previous.start <= window * 2) {
        previous.heads.push(...note.heads);
        previous.clipped.push(...note.clipped);
        for (const [t, bounds] of note.paired) previous.paired.set(t, bounds);
        previous.tails.push(...note.tails);
        previous.colors.push(...note.colors);
        previous.start = median(previous.heads);
        previous.end = previous.tails.length ? agreedEnd(previous.tails) : Math.max(previous.end, note.end);
      } else if (previous?.tails.length && note.tails.length && Math.abs(previous.end - note.end) <= window
        && note.start < previous.end - window) {
        const evidence = coloured(previous) && coloured(note) ? sameTailEvidence(previous, note) : null;
        if (evidence?.separateBars) distinct.push(note);
        else if (!evidence?.earlierLabel && note.heads.length > previous.heads.length) distinct[distinct.length - 1] = note;
      } else distinct.push(note);
    }
    for (let i = 0; i < distinct.length; i++) {
      const n = distinct[i];
      // Quand une longue barre touche encore le haut du champ, sa queue est
      // au-delà. Une fin antérieure peut être un reflet devenu concordant après
      // projection. Il faut trois vraies lectures plus tardives pour la remplacer.
      const minEnd = n.clipped.length >= 3 ? median(n.clipped) : 0;
      const endWithClipping = n.end < minEnd - window
        ? agreedEnd(n.tails.filter((release) => release >= minEnd - window), 3) ?? n.end : n.end;
      const end = Math.min(endWithClipping, distinct[i + 1]?.start ?? Infinity, duration);
      if (end - n.start < 0.025) continue;
      const palette = new Map();
      for (const c of n.colors) palette.set(c, (palette.get(c) || 0) + 1);
      const color = [...palette.keys()].sort((a, b) => palette.get(b) - palette.get(a))[0];
      // Le moirage peut changer la teinte pendant le trajet d'une même note.
      const handColor = (roll.overlays || typeof color === 'number') && palette.get(color) >= n.colors.length * 0.7 ? color : null;
      measured.push({ midi: n.midi, start: round3(Math.max(0, n.labelStart ?? n.start)), end: round3(end), color, handColor, rollBar: true,
        ...(n.tails.length ? { durationConfirmed: true, durationSource: 'image' } : {}) });
    }
  }
  // [Claude] — 2026-12-08 — L'étiquette blanche (« Db ») écrite au bas d'une barre colorée déborde sur la
  // colonne de la blanche voisine : lue comme une barre blanche de quelques pixels, elle donnait une note
  // d'une image en même temps que l'attaque (Do2 sous chaque Ré♭2, La3 sous chaque La♭3 de Just the Two of
  // Us). Hauteur d'une étiquette : ~34 ms ; une appoggiature blanche (« B » de 1:14) dure 60 ms et reste.
  // Pas sur les vidéos à barres blanches (Noir), où une barre blanche courte est une vraie note.
  // [Claude] — 2026-12-09 — Aussi lue « neutre » (bord gris du nom) : La3 sous chaque La♭3 de 2:16, 2:30, 3:32.
  if (!roll.overlays) {
    for (let i = measured.length - 1; i >= 0; i--) {
      const n = measured[i];
      if ((n.color !== 'outline' && n.color !== 'neutral') || n.end - n.start > 0.042) continue;
      if (measured.some((o) => typeof o.color === 'number' && o.midi !== n.midi && Math.abs(o.midi - n.midi) <= 2
        && Math.abs(o.start - n.start) <= window * 2 && o.end - o.start > n.end - n.start)) measured.splice(i, 1);
    }
    // [Claude] — 2026-12-09 — Une barre blanche déborde sur la colonne de la noire voisine, et son bord
    // scintille : le lecteur y lisait des notes noires de la même main, contenues dans sa tenue (Fa♯2 sous
    // le Fa2 tenu de 0:35, La♭3 contre Sol3 à 0:34, Mi♭3 contre Mi3 à 0:21…). Au son, aucune des 62 n'est
    // jouée. L'inverse (une blanche dans la noire voisine) n'est écarté que sous 80 ms : plus longue,
    // c'est un ornement (Mi6 de 2:50).
    const black = (midi) => [1, 3, 6, 8, 10].includes(midi % 12);
    const spills = new Set(measured.filter((n) => typeof n.color === 'number' && (black(n.midi) || n.end - n.start <= 0.08)
      && measured.some((o) => o !== n && o.color === n.color && Math.abs(o.midi - n.midi) === 1 && black(o.midi) !== black(n.midi)
        && o.start <= n.start + window && o.end >= n.end - window && o.end - o.start > n.end - n.start)));
    for (let i = measured.length - 1; i >= 0; i--) if (spills.has(measured[i])) measured.splice(i, 1);
  }
  const hands = assignRollHands(measured, roll.overlays);
  if (!roll.overlays) addLabelledNotes(frames, project, measured, stationary, duration, window);
  if (!measured.length) return null;
  if (measured.some(note => !hands.has(note))) {
    const extended = assignRollHands(measured, roll.overlays);
    for (const note of measured) if (!hands.has(note)) hands.set(note, extended.get(note));
  }
  const notes = measured.map((note) => {
    const { color, handColor, ...n } = note;
    return { ...n, hand: hands.get(note) };
  })
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { notes, speed: round3(speed) };
}
