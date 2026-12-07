// Les barres défilent au-dessus du clavier. Leurs deux bords détectent aussi
// les barres creuses, dont le centre a la même couleur que le fond.
import { getPixel } from './frame.js';
import { keyboardPresence } from './key-detection.js';

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const round3 = (x) => Math.round(x * 1000) / 1000;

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
  const first = Math.max(0, strike - Math.round(Math.min(strike * 0.65, width * 27)));
  const last = strike - Math.max(4, Math.round(width * 0.9));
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
  const close = (lane) => {
    if (lane.bottom - lane.top + 1 >= minHeight) {
      const head = lane.bottom < last && capped(lane, lane.bottom);
      const tail = lane.top > first && capped(lane, lane.top);
      if (head || tail) {
        const samples = [0.2, 0.4, 0.6, 0.8].map((share) => Math.round(lane.top + (lane.bottom - lane.top) * share));
        const bright = samples.filter((y) => brightAcross(lane, y));
        // Sur les touches noires, une barre blanche pleine peut être grisée.
        // Examiner l’intérieur, en gardant les critères des contours et des extrémités.
        const color = bright.length >= 3 ? barColor(frame, lane.center, bright[1])
          : samples.filter((y) => grayFillAcross(lane, y)).length >= 3 ? 'neutral' : 'outline';
        bars.push({ midi: lane.midi, top: lane.top, bottom: lane.bottom, head, tail, color });
      }
    }
    lane.top = null;
  };
  const hit = (lane, y) => {
    if (lane.top !== null && y - lane.bottom > 2) close(lane);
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
  return bars;
}

export function measureRollSpeed(frames, roll) {
  const votes = new Map();
  let total = 0;
  const lag = 4;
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
        const shifts = [];
        if (previous.head && next.head) shifts.push(next.bottom - previous.bottom);
        if (previous.tail && next.tail) shifts.push(next.top - previous.top);
        if (shifts.length === 2 && Math.abs(shifts[0] - shifts[1]) > roll.width * 0.4) continue;
        for (const dy of shifts) {
          const speed = dy / dt;
          if (speed < roll.width * 2 || speed > roll.strike * 3) continue;
          const binWidth = Math.max(4, roll.width * 0.45);
          const bin = Math.round(speed / binWidth);
          if (!votes.has(bin)) votes.set(bin, []);
          votes.get(bin).push(speed);
          total++;
        }
      }
    }
  }
  const strongest = [...votes.values()].sort((a, b) => b.length - a.length)[0];
  return strongest?.length >= 8 && strongest.length >= total * 0.25 ? median(strongest) : null;
}

function colorHands(notes) {
  const groups = new Map();
  for (const note of notes) {
    if (!groups.has(note.color)) groups.set(note.color, []);
    groups.get(note.color).push(note.midi);
  }
  const [a, b] = [...groups].sort((x, y) => y[1].length - x[1].length);
  if (!a || !b || b[1].length < 3 || a[1].length + b[1].length < notes.length * 0.85) return new Map();
  const pitchA = median(a[1]);
  const pitchB = median(b[1]);
  if (Math.abs(pitchA - pitchB) < 5) return new Map();
  return new Map([[a[0], pitchA < pitchB ? 'lh' : 'rh'], [b[0], pitchA < pitchB ? 'rh' : 'lh']]);
}

export function rollNoteEvents(frames, roll, duration) {
  const speed = measureRollSpeed(frames, roll);
  if (!speed) return null;
  const tracks = new Map();
  const running = new Map();
  const window = Math.min(0.055, Math.max(0.026, 4 / speed));
  const project = (t, y) => t + (roll.strike - y) / speed;
  for (const { t, bars } of frames) {
    for (const bar of bars) {
      if (!tracks.has(bar.midi)) tracks.set(bar.midi, []);
      const notes = tracks.get(bar.midi);
      if (!running.has(bar.midi)) running.set(bar.midi, []);
      const open = running.get(bar.midi);
      while (open.length && open[0].end < t - window * 2) open.shift();
      const onset = project(t, bar.bottom + 0.5);
      const release = project(t, bar.top - 0.5);
      if (bar.head) {
        let note = open.find((n) => Math.abs(n.start - onset) <= window);
        if (!note) {
          note = { midi: bar.midi, start: onset, end: release, heads: [], tails: [], colors: [] };
          notes.push(note);
          open.push(note);
        }
        if (note.lastHeadFrame === t) continue;
        note.firstHeadFrame ??= t;
        note.lastHeadFrame = t;
        note.heads.push(onset);
        note.start = median(note.heads);
        note.colors.push(bar.color);
        if (bar.tail) note.tails.push(release);
        note.end = note.tails.length ? median(note.tails) : Math.max(note.end, release);
      } else if (bar.tail) {
        // La tête est déjà arrivée (ou la frappe l'éblouit). La queue reste
        // observable et donne la fin d'une tenue même coupée en haut au départ.
        const note = open.filter((n) => n.start <= onset + window).at(-1);
        if (note && (!note.tails.length || Math.abs(note.end - release) <= window * 2)) {
          note.tails.push(release);
          note.end = median(note.tails);
        }
      }
    }
  }
  const measured = [];
  for (const notes of tracks.values()) {
    const distinct = [];
    for (const note of notes.filter((n) => n.heads.length >= 3 && n.lastHeadFrame - n.firstHeadFrame >= 0.095
      && n.start < duration).sort((a, b) => a.start - b.start)) {
      const previous = distinct.at(-1);
      // Un reflet ou un caractère peut tracer une deuxième tête dans le corps
      // de la barre. Deux têtes suivies vers la même queue donnent un seul appui.
      if (previous?.tails.length && note.tails.length && Math.abs(previous.end - note.end) <= window
        && note.start < previous.end - window) {
        if (note.heads.length > previous.heads.length) distinct[distinct.length - 1] = note;
      } else distinct.push(note);
    }
    for (let i = 0; i < distinct.length; i++) {
      const n = distinct[i];
      const end = Math.min(n.end, distinct[i + 1]?.start ?? Infinity, duration);
      if (end - n.start < 0.025) continue;
      const palette = new Map();
      for (const c of n.colors) palette.set(c, (palette.get(c) || 0) + 1);
      const color = [...palette.keys()].sort((a, b) => palette.get(b) - palette.get(a))[0];
      measured.push({ midi: n.midi, start: round3(Math.max(0, n.start)), end: round3(end), color, rollBar: true,
        ...(n.tails.length ? { durationConfirmed: true, durationSource: 'image' } : {}) });
    }
  }
  if (!measured.length) return null;
  const hands = colorHands(measured);
  const notes = measured.map(({ color, ...n }) => ({ ...n, hand: hands.get(color) ?? null }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  return { notes, speed: round3(speed) };
}
