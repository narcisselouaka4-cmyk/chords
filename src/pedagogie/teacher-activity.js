// [Claude] — 2026-10-03 — Pédagogie IA : ce que fait le prof à chaque instant (il joue, il
// parle, les deux, ou rien), et les notes qui sont vraiment les siennes.
//
// Narcisse : « le clavier MIDI virtuel arrive assez bien à reproduire ce que le pianiste
// joue […] vers la fin ça vrille totalement », et « tous les tutoriels ne sont pas de
// simples démonstrations, il faudra aussi savoir repérer les explications parlées ».
//
// Ce que montrait sa vidéo (tuto « Gospel Piano Harmony Secrets », 0:04 → 0:24) : le prof
// PARLE, assis sur un canapé, sans clavier à l'image. Le relevé au son
// (piano-transcription-inference) a pourtant donné 150 « notes » : sa voix, transcrite
// comme un piano. Rejouées, elles s'empilaient (chaque note durait jusqu'à la fin du
// passage) en un amas de 12 notes, Si♭3 → La6, les 12 sons.
//
// Ce module, pur et testé (test-teacher-activity.js) :
//   - cleanTeacherNotes : des notes possibles pour deux mains (durée bornée, jamais plus de
//     10 notes ensemble, pas d'amas de demi-tons collés quand elles viennent du son ; pour
//     toutes les sources, pas de bloc de 6 touches voisines : readingArtifacts) ;
//   - teacherActivity : les moments où il joue, où il parle (phrases de la transcription de
//     la parole, faster-whisper), les deux, ou rien ; et les notes jouées, sans celles que
//     sa voix fait naître pendant qu'il parle ;
//   - activitySummary : « il parle 0:04–0:24 · il joue 0:24–0:52 ».
//
// Les seuils sont posés d'après la vidéo de Narcisse et la façon dont joue un pianiste ;
// ils sont réunis ici pour être réglés sur de vrais relevés.

import { clock } from './tutorial-moment.js';
import { labelNotes } from './chord-labeling.js';

/** Touches d'un piano. */
export const PIANO_LOW = 21;
export const PIANO_HIGH = 108;
/** Notes incertaines : 4 s au plus (le relevé au son prolonge souvent les notes). */
export const MAX_NOTE_SECONDS = 4;
/** Notes attaquées ensemble (un accord) : ±50 ms. */
export const ATTACK_WINDOW = 0.05;
/** Deux mains : 10 notes au plus. */
export const MAX_TOGETHER = 10;
/** 4 demi-tons collés (Do Do♯ Ré Ré♯) : pas un voicing, un amas de bruit. */
export const CLUSTER_SEMITONES = 4;
/**
 * [Claude] — 2026-10-04 — 6 touches voisines ou plus qui sonnent ensemble : plus que les doigts
 * d'une main n'en couvrent. Ce n'est pas du jeu, c'est ce que l'image a pris pour des touches :
 * un bandeau, un logo ou l'écran de fin posé sur le clavier. Vidéo de Narcisse (« This
 * Anonymous Pianist Impressed Cory Henry With Amazing Grace ») : Si6 → Si7 allumés de 0:38 à
 * 0:42, que le pianiste ne joue pas ; « comment harmoniser rapidement » : 80 touches d'un coup
 * à 9:37. En jeu réel, sur ses relevés, jamais plus de 2 touches voisines ensemble.
 */
export const KEY_BLOCK = 6;
/** Deux touches voisines : à un ou deux demi-tons (deux blanches qui se suivent, ou une noire). */
export const KEY_NEIGHBOUR = 2;
/** Autour d'un bloc écarté, ses touches qui se rallument (un bandeau qui clignote) : ±0,3 s. */
export const ARTIFACT_PAD = 0.3;
/** Notes « fantômes » du relevé au son : très brèves et très faibles. */
export const GHOST_SECONDS = 0.05;
export const GHOST_VELOCITY = 0.12;
/** Pendant qu'il parle, une note du son ne compte que dans un accord d'au moins 3 notes… */
export const SPEECH_CHORD_NOTES = 3;
/** … ou jouée assez fort (à son niveau de jeu ailleurs dans le passage, borné). */
export const SPEECH_VELOCITY_MIN = 0.4;
export const SPEECH_VELOCITY_MAX = 0.6;
/** Niveau de jeu supposé quand le passage n'a pas assez de notes hors parole. */
export const DEFAULT_PLAY_LEVEL = 0.55;
/** Une phrase couvre un pas de temps à partir de 30 %. */
const SPEECH_COVER = 0.3;
/** Il parle : ses phrases, élargies d'un souffle, et les pauses de moins d'une seconde
 * entre deux phrases (la transcription laisse des trous entre les phrases ; sa voix y fait
 * encore naître des notes). */
export const SPEECH_PAD = 0.3;
export const SPEECH_BRIDGE = 1;
/** Dans un accord attaqué pendant qu'il parle, une note bien plus faible que les autres
 * (moins de 60 % de leur force) est un reste de la voix. */
const CHORD_RELATIVE = 0.6;
/** Une ligne jouée (lick, run) : 4 notes au moins, à moins de 0,35 s l'une de l'autre, par
 * intervalles de 4 demi-tons au plus, courtes (0,6 s au plus en médiane). */
export const LINE_NOTES = 4;
export const LINE_GAP = 0.35;
export const LINE_STEP = 4;
export const LINE_DURATION = 0.6;
/** Pas de temps du découpage, et trou le plus long qui ne coupe pas un moment. */
export const BIN_SECONDS = 0.5;
export const BRIDGE_SECONDS = 1.5;

export const ACTIVITY = { PLAYS: 'joue', SPEAKS: 'parle', BOTH: 'joue-et-parle', NONE: 'rien' };

/** Les notes viennent-elles du son (et non de l'image) ? */
export function fromSound(source) {
  return /son|audio/i.test(String(source || ''));
}

const finite = (n) => Number.isFinite(n);

/** Une suite de `size` demi-tons collés parmi ces hauteurs. */
export function hasChromaticCluster(pitches, size = CLUSTER_SEMITONES) {
  const set = new Set(pitches);
  for (const p of set) {
    let run = 1;
    while (set.has(p + run)) run += 1;
    if (run >= size) return true;
  }
  return false;
}

/** Groupes de notes attaquées ensemble (±ATTACK_WINDOW autour de la première). */
function attackGroups(sorted) {
  const groups = [];
  for (const n of sorted) {
    const last = groups[groups.length - 1];
    if (last && n.start - last[0].start <= ATTACK_WINDOW) last.push(n);
    else groups.push([n]);
  }
  return groups;
}

/** Les notes d'un piano (touches 21 à 108), telles qu'elles ont été lues. */
function pianoNotes(notes) {
  return (notes || []).filter((n) => finite(n?.midi) && finite(n?.start) && n.midi >= PIANO_LOW && n.midi <= PIANO_HIGH);
}

/**
 * Les notes d'un piano, triées, de durée bornée (4 s sauf tenue corroborée) ; une note s'arrête quand la
 * même touche est rejouée. Nouvelles notes (les notes reçues ne sont pas modifiées).
 */
function boundNotes(notes) {
  const list = pianoNotes(notes)
    .map((n) => ({ ...n, end: finite(n.end) && n.end > n.start ? n.end : n.start + 0.25 }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const nextSame = new Map();
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const n = list[i];
    const next = nextSame.get(n.midi);
    let end = n.durationConfirmed ? n.end : Math.min(n.end, n.start + MAX_NOTE_SECONDS);
    if (next !== undefined && next < end) end = Math.max(n.start + 0.03, next - (n.durationConfirmed || n.durationSource === 'sound' ? 0.001 : 0.01));
    n.end = Math.round(end * 1000) / 1000;
    nextSame.set(n.midi, n.start);
  }
  return list;
}

/** Les suites de touches voisines (à KEY_NEIGHBOUR demi-tons au plus) parmi ces hauteurs. */
export function keyRuns(pitches, step = KEY_NEIGHBOUR) {
  const runs = [];
  for (const p of [...new Set(pitches)].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && p - last[last.length - 1] <= step) last.push(p);
    else runs.push([p]);
  }
  return runs;
}

/**
 * [Claude] — 2026-10-09 — Un bloc de touches voisines qui s'allument L'UNE APRÈS L'AUTRE, dans
 * l'ordre des hauteurs, est un lick, une gamme, un run : du jeu. Narcisse : sur « Gospel Piano
 * Harmony Secrets », 0:20–0:22, le pianiste descend de l'octave 5 à l'octave 2 très vite ; ses
 * touches restent allumées le temps de la descente et formaient un « bloc » de 6 touches
 * voisines et plus : tout le lick était écarté comme un bandeau, et ce qui l'entourait avec.
 * Un bandeau, un logo, l'écran de fin allument leurs touches D'UN COUP.
 * Critère : des attaques distinctes pour presque toutes les touches (au plus une sur cinq
 * attaquée avec une autre), qui s'enchaînent vite (0,25 s au plus de l'une à la suivante,
 * comme dans un run), et au moins 80 % des pas dans le même sens.
 */
export const LINE_MIN_DIRECTION = 0.8;
export const LINE_MAX_STEP = 0.25;
export function isPlayedLine(members) {
  const sorted = [...(members || [])].sort((a, b) => a.start - b.start || a.midi - b.midi);
  if (sorted.length < 3) return false;
  const attacks = [];
  for (const n of sorted) {
    const last = attacks[attacks.length - 1];
    if (last && n.start - last.start <= ATTACK_WINDOW) last.notes.push(n);
    else attacks.push({ start: n.start, notes: [n] });
  }
  if (attacks.length < Math.ceil(sorted.length * 0.8)) return false;
  if (attacks.some((a, k) => k > 0 && a.start - attacks[k - 1].start > LINE_MAX_STEP)) return false;
  // La hauteur moyenne de chaque attaque, dans l'ordre du temps.
  const heights = attacks.map((a) => a.notes.reduce((x, n) => x + n.midi, 0) / a.notes.length);
  let up = 0;
  let down = 0;
  for (let k = 1; k < heights.length; k += 1) {
    if (heights[k] > heights[k - 1]) up += 1;
    else if (heights[k] < heights[k - 1]) down += 1;
  }
  const steps = heights.length - 1;
  return steps > 0 && Math.max(up, down) / steps >= LINE_MIN_DIRECTION;
}

/**
 * [Claude] — 2026-10-04 — Les notes qu'aucun pianiste ne joue : ce que la lecture a pris pour
 * des touches (voir KEY_BLOCK).
 * - Un bloc de KEY_BLOCK touches voisines ou plus : lu à l'image, qui SONNENT ensemble ; lu au
 *   son, ATTAQUÉES ensemble (une gamme tenue à la pédale sonne en bloc : elle reste).
 * - À l'image, sa zone (ses touches, de son début à sa fin, ±ARTIFACT_PAD) : ce qui s'y
 *   rallume aussi.
 * - Une attaque de plus de MAX_TOGETHER notes.
 * Les autres notes du même instant restent (la main gauche, un accord plus bas).
 * @param {object[]} notes - notes du prof
 * @param {{source?: string}} [options] - analysis.notesSource
 * @returns {{notes: Set<object>, zones: {lo: number, hi: number, start: number, end: number}[]}}
 */
export function readingArtifacts(notes, { source = '' } = {}) {
  // Les contours suivis en mouvement ont déjà été validés par le lecteur de
  // barres. Les heuristiques ci-dessous ciblent des touches fixes allumées.
  const list = (notes || []).filter((n) => !n?.rollBar && finite(n?.midi) && finite(n?.start))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const odd = new Set();
  const found = [];
  const sound = fromSound(source);
  const endOf = (n) => (finite(n.end) && n.end > n.start ? n.end : n.start + 0.25);
  let active = [];
  for (const group of attackGroups(list)) {
    const t = group[group.length - 1].start;
    active = active.filter((n) => endOf(n) > t + 1e-6);
    active.push(...group);
    const pool = sound ? group : active;
    for (const run of keyRuns(pool.map((n) => n.midi))) {
      if (run.length < KEY_BLOCK) continue;
      const lo = run[0];
      const hi = run[run.length - 1];
      const members = pool.filter((n) => n.midi >= lo && n.midi <= hi);
      if (isPlayedLine(members)) continue;
      for (const n of members) odd.add(n);
      found.push({ lo, hi, start: Math.min(...members.map((n) => n.start)), end: Math.max(...members.map(endOf)) });
    }
    // Une attaque de plus de 10 notes, sans compter un bloc déjà écarté (l'accord joué au
    // moment où le bandeau apparaît reste).
    const rest = group.filter((n) => !odd.has(n));
    if (rest.length > MAX_TOGETHER) for (const n of rest) odd.add(n);
  }
  // Les zones qui se touchent (le même bandeau, vu à plusieurs attaques) n'en font qu'une.
  const zones = [];
  for (const z of found.sort((a, b) => a.start - b.start)) {
    const same = zones.find((y) => z.lo <= y.hi && y.lo <= z.hi && z.start <= y.end + ARTIFACT_PAD && y.start <= z.end + ARTIFACT_PAD);
    if (same) {
      same.lo = Math.min(same.lo, z.lo);
      same.hi = Math.max(same.hi, z.hi);
      same.start = Math.min(same.start, z.start);
      same.end = Math.max(same.end, z.end);
    } else zones.push({ ...z });
  }
  // Ce qui se rallume dans une zone (à l'image : un bandeau qui clignote ; au son, une note
  // tenue étendrait la zone sur du vrai jeu).
  if (!sound) {
    for (const n of list) {
      if (zones.some((z) => n.midi >= z.lo && n.midi <= z.hi && n.start >= z.start - ARTIFACT_PAD && n.start <= z.end + ARTIFACT_PAD)) odd.add(n);
    }
  }
  return { notes: odd, zones: zones.map((z) => ({ ...z, start: Math.round(z.start * 1000) / 1000, end: Math.round(z.end * 1000) / 1000 })) };
}

/**
 * [Claude] — 2026-10-04 — La grille d'accords sans les touches d'un bloc écarté : un segment
 * qui croise une zone perd les touches de la zone et il est renommé d'après ce qui reste
 * (labelNotes) ; vidé, il est écarté. Les autres segments restent tels quels.
 * @param {object[]} segments - analysis.segments ({start, end, midis, chord})
 * @param {{lo: number, hi: number, start: number, end: number}[]} zones - readingArtifacts
 * @returns {object[]}
 */
export function segmentsWithoutArtifacts(segments, zones) {
  if (!Array.isArray(segments)) return [];
  if (!zones?.length) return segments;
  const out = [];
  for (const s of segments) {
    const end = finite(s?.end) ? s.end : s?.start;
    const hit = zones.filter((z) => s.start < z.end + ARTIFACT_PAD && end > z.start - ARTIFACT_PAD);
    if (!hit.length || !Array.isArray(s.midis) || !s.midis.length) { out.push(s); continue; }
    const kept = s.midis.filter((m) => !hit.some((z) => m >= z.lo && m <= z.hi));
    if (kept.length === s.midis.length) { out.push(s); continue; }
    if (!kept.length) continue;
    out.push({ ...s, midis: kept, chord: labelNotes(kept) });
  }
  return out;
}

/**
 * [Claude] — 2026-10-04 — Un relevé sans ce que la lecture a pris pour des touches : sa grille
 * d'accords corrigée (segmentsWithoutArtifacts). Ses notes restent telles qu'elles ont été
 * lues : cleanTeacherNotes les nettoie à chaque usage. Un relevé gardé est donc corrigé sans
 * refaire l'analyse, et son fichier n'est pas modifié.
 * @param {object} analysis
 * @param {{source?: string}} [options] - analysis.notesSource
 * @returns {object} le même relevé s'il n'y a rien à corriger, sinon une copie
 */
export function withoutReadingArtifacts(analysis, { source = '' } = {}) {
  if (!analysis || !Array.isArray(analysis.noteEvents) || !analysis.noteEvents.length) return analysis;
  const { zones } = readingArtifacts(pianoNotes(analysis.noteEvents), { source });
  if (!zones.length) return analysis;
  return { ...analysis, segments: segmentsWithoutArtifacts(analysis.segments, zones), artifactZones: zones };
}

/**
 * Des notes possibles pour un pianiste à deux mains.
 * Toutes sources : touches 21 à 108 ; 4 s au plus sauf tenue corroborée ; une note s'arrête quand la même touche
 * est rejouée ; ni bloc de 6 touches voisines, ni attaque de plus de 10 notes
 * (readingArtifacts). Notes du son seulement : notes fantômes écartées ; une attaque de
 * 4 demi-tons collés écartée ; jamais plus de 10 notes ensemble, ni 4 demi-tons collés qui
 * sonnent ensemble (les plus anciennes s'arrêtent).
 * @param {{midi: number, start: number, end: number, hand?: string, velocity?: number}[]} notes
 * @param {{source?: string}} [options] - analysis.notesSource (« son », « image (V2N) »…)
 * @returns {object[]} nouvelles notes, triées
 */
export function cleanTeacherNotes(notes, { source = '' } = {}) {
  // [Claude] — 2026-10-04 — D'abord ce que la lecture a pris pour des touches, quelle que soit
  // la source, sur les durées lues (un bandeau allumé 10 s fait une zone de 10 s).
  const read = pianoNotes(notes);
  const odd = readingArtifacts(read, { source }).notes;
  let list = boundNotes(odd.size ? read.filter((n) => !odd.has(n)) : read);
  if (!fromSound(source)) return list;

  // Notes fantômes.
  list = list.filter((n) => !(n.end - n.start < GHOST_SECONDS && finite(n.velocity) && n.velocity < GHOST_VELOCITY));
  // Attaques impossibles pour deux mains.
  list = attackGroups(list)
    .filter((g) => g.length <= MAX_TOGETHER && !hasChromaticCluster(g.map((n) => n.midi)))
    .flat();
  // Ce qui sonne ensemble : 10 notes au plus, et pas d'amas de demi-tons collés.
  const sounding = [];
  for (const n of list) {
    for (let i = sounding.length - 1; i >= 0; i -= 1) if (sounding[i].end <= n.start) sounding.splice(i, 1);
    // L'amas que formerait cette note avec celles qui sonnent : elles s'arrêtent.
    const near = sounding.filter((m) => Math.abs(m.midi - n.midi) < CLUSTER_SEMITONES);
    if (near.length && hasChromaticCluster([...near.map((m) => m.midi), n.midi])) {
      for (const m of near) if (m.start < n.start) m.end = Math.max(m.start + 0.03, n.start);
      for (let i = sounding.length - 1; i >= 0; i -= 1) if (sounding[i].end <= n.start) sounding.splice(i, 1);
    }
    while (sounding.length >= MAX_TOGETHER) {
      // La plus ancienne s'arrête.
      sounding.sort((a, b) => a.start - b.start);
      const oldest = sounding.shift();
      oldest.end = Math.max(oldest.start + 0.03, n.start);
    }
    sounding.push(n);
  }
  return list;
}

/**
 * Les moments où il parle : ses phrases élargies de SPEECH_PAD, réunies quand moins de
 * SPEECH_BRIDGE les sépare.
 * @param {{start: number, end: number, text?: string}[]} lines
 */
export function talkingRegions(lines) {
  const sorted = (lines || [])
    .filter((s) => finite(s?.start) && finite(s?.end) && s.end > s.start && String(s.text ?? 'x').trim())
    .map((s) => ({ start: s.start - SPEECH_PAD, end: s.end + SPEECH_PAD }))
    .sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start - last.end < SPEECH_BRIDGE) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

/**
 * Les notes d'une ligne jouée (lick, run, gamme) : au moins LINE_NOTES notes isolées qui se
 * suivent à moins de LINE_GAP s, les trois quarts par intervalles de LINE_STEP demi-tons au
 * plus, et courtes (durée médiane de LINE_DURATION s au plus).
 * @param {object[]} notes - triées
 * @param {Set<object>} chordNotes - notes d'accords (exclues)
 * @returns {Set<object>}
 */
export function lineNotes(notes, chordNotes = new Set()) {
  const singles = (notes || []).filter((n) => !chordNotes.has(n));
  const kept = new Set();
  const close = (run) => {
    if (run.length < LINE_NOTES) return;
    let small = 0;
    for (let i = 1; i < run.length; i += 1) if (Math.abs(run[i].midi - run[i - 1].midi) <= LINE_STEP) small += 1;
    const durations = run.map((n) => n.end - n.start).sort((a, b) => a - b);
    const median = durations[Math.floor(durations.length / 2)];
    if (small / (run.length - 1) >= 0.75 && median <= LINE_DURATION) for (const n of run) kept.add(n);
    // [Claude] — 2026-10-09 — Un lick très rapide (une note toutes les 0,15 s au plus, 5 notes et
    // plus, dans un même sens) est son jeu, même par grands intervalles : celui de « Gospel Piano
    // Harmony Secrets » (0:20–0:22) descend de trois octaves par arpèges, en parlant. La voix ne
    // donne jamais 5 notes en 0,6 s qui descendent (ou montent) toutes.
    else {
      // Ses morceaux très rapides, pris un à un (le lick peut être suivi de notes plus lentes).
      let k = 0;
      while (k < run.length) {
        let j = k;
        while (j + 1 < run.length && run[j + 1].start - run[j].start <= FAST_LINE_STEP) j += 1;
        const part = run.slice(k, j + 1);
        if (isFastLine(part)) for (const n of part) kept.add(n);
        k = j + 1;
      }
    }
  };
  let run = [];
  for (const n of singles) {
    if (run.length && n.start - run[run.length - 1].start > LINE_GAP) { close(run); run = []; }
    run.push(n);
  }
  close(run);
  return kept;
}

/** Ligne très rapide : FAST_LINE_NOTES notes au moins, FAST_LINE_STEP s au plus entre deux, et
 * FAST_LINE_DIRECTION des pas dans le même sens. */
export const FAST_LINE_NOTES = 5;
export const FAST_LINE_STEP = 0.15;
export const FAST_LINE_DIRECTION = 0.7;
function isFastLine(run) {
  if (run.length < FAST_LINE_NOTES) return false;
  if (run.some((n, i) => i > 0 && n.start - run[i - 1].start > FAST_LINE_STEP)) return false;
  let up = 0;
  let down = 0;
  for (let i = 1; i < run.length; i += 1) {
    if (run[i].midi > run[i - 1].midi) up += 1;
    else if (run[i].midi < run[i - 1].midi) down += 1;
  }
  return Math.max(up, down) / (run.length - 1) >= FAST_LINE_DIRECTION;
}

/** Part de [a, b] couverte par les phrases. */
function speechCover(speech, a, b) {
  let covered = 0;
  for (const s of speech) {
    const lo = Math.max(a, s.start);
    const hi = Math.min(b, s.end);
    if (hi > lo) covered += hi - lo;
  }
  return Math.min(1, covered / (b - a));
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
}

/**
 * Ce que fait le prof, moment par moment, et les notes qu'il joue vraiment.
 * - Notes lues à l'image (clavier dessiné, V2N) : toutes jouées.
 * - Notes du son : hors parole, toutes (déjà nettoyées) ; pendant qu'il parle, seulement
 *   celles d'un accord d'au moins 3 notes, ou jouées à son niveau de jeu — les petites
 *   notes isolées que fait naître sa voix sont écartées.
 * @param {object} input
 * @param {object[]} input.notes - notes du prof (nettoyées ici)
 * @param {{start: number, end: number, text?: string}[]} [input.speech] - phrases de la parole
 * @param {number} [input.start]
 * @param {number} [input.end]
 * @param {string} [input.source] - analysis.notesSource
 * @returns {{spans: {start: number, end: number, kind: string}[], played: object[], cleaned: object[], playLevel: number}}
 */
export function teacherActivity({ notes = [], speech = [], start = null, end = null, source = '' } = {}) {
  const cleaned = cleanTeacherNotes(notes, { source });
  const lines = talkingRegions(speech);
  const from = finite(start) ? start : Math.min(...cleaned.map((n) => n.start), ...lines.map((s) => s.start), Infinity);
  const to = finite(end) ? end : Math.max(...cleaned.map((n) => n.end), ...lines.map((s) => s.end), -Infinity);
  if (!finite(from) || !finite(to) || to <= from) return { spans: [], played: [], cleaned, playLevel: DEFAULT_PLAY_LEVEL };

  const sound = fromSound(source);
  const talking = (t) => lines.some((s) => t >= s.start && t < s.end);
  // Son niveau de jeu, hors parole.
  const outside = cleaned.filter((n) => !talking(n.start) && finite(n.velocity)).map((n) => n.velocity);
  const playLevel = outside.length >= 8 ? percentile(outside, 0.6) : DEFAULT_PLAY_LEVEL;
  const speechFloor = Math.min(SPEECH_VELOCITY_MAX, Math.max(SPEECH_VELOCITY_MIN, playLevel * 0.85));
  // Pendant qu'il parle, un accord attaqué compte s'il a au moins 3 notes ; une note bien
  // plus faible que les autres de l'accord n'en fait pas partie (un reste de la voix).
  const inChord = new Set();
  for (const g of attackGroups(cleaned)) {
    if (g.length < SPEECH_CHORD_NOTES) continue;
    const forces = g.filter((n) => finite(n.velocity)).map((n) => n.velocity);
    const middle = forces.length ? percentile(forces, 0.5) : null;
    const members = g.filter((n) => middle === null || !finite(n.velocity) || n.velocity >= middle * CHORD_RELATIVE);
    if (members.length >= SPEECH_CHORD_NOTES) for (const n of members) inChord.add(n);
  }
  // Un lick joué doucement en parlant reste son jeu : une suite de notes courtes et
  // rapprochées, par petits intervalles. Sa voix, elle, donne des notes longues (voyelles
  // tenues) aux sauts irréguliers.
  const inLine = lineNotes(cleaned, inChord);
  const played = cleaned.filter((n) => {
    if (!sound || !talking(n.start)) return true;
    // Force inconnue : rien ne permet de l'écarter.
    if (!finite(n.velocity)) return true;
    return inChord.has(n) || inLine.has(n) || n.velocity >= speechFloor;
  });

  // Pas de temps : joue (une note jouée y sonne), parle (une phrase le couvre), les deux, rien.
  const count = Math.max(1, Math.ceil((to - from) / BIN_SECONDS));
  const kinds = [];
  for (let i = 0; i < count; i += 1) {
    const a = from + i * BIN_SECONDS;
    const b = Math.min(to, a + BIN_SECONDS);
    const plays = played.some((n) => n.start < b && n.end > a);
    const speaks = lines.length > 0 && speechCover(lines, a, b) >= SPEECH_COVER;
    kinds.push(plays && speaks ? ACTIVITY.BOTH : plays ? ACTIVITY.PLAYS : speaks ? ACTIVITY.SPEAKS : ACTIVITY.NONE);
  }
  let spans = [];
  kinds.forEach((kind, i) => {
    const a = from + i * BIN_SECONDS;
    const b = Math.min(to, a + BIN_SECONDS);
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) last.end = b;
    else spans.push({ start: a, end: b, kind });
  });
  spans = smoothSpans(spans);
  return {
    spans: spans.map((s) => ({ start: Math.round(s.start * 100) / 100, end: Math.round(s.end * 100) / 100, kind: s.kind })),
    played,
    cleaned,
    playLevel,
  };
}

/**
 * Un trou de moins de BRIDGE_SECONDS ne coupe pas un moment. Un moment où il joue n'est
 * jamais effacé : au plus, un court moment de jeu entouré de jeu prend leur nature.
 */
function smoothSpans(input) {
  let spans = input.map((s) => ({ ...s }));
  const merge = () => {
    const out = [];
    for (const s of spans) {
      const last = out[out.length - 1];
      if (last && last.kind === s.kind) last.end = s.end;
      else out.push({ ...s });
    }
    spans = out;
  };
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    for (let i = 0; i < spans.length; i += 1) {
      const s = spans[i];
      if (s.end - s.start >= BRIDGE_SECONDS) continue;
      const prev = spans[i - 1];
      const next = spans[i + 1];
      // Un court « rien » rejoint le moment d'avant (ou d'après, au début).
      if (s.kind === ACTIVITY.NONE && (prev || next)) { s.kind = (prev || next).kind; changed = true; continue; }
      if (!prev || !next || prev.kind !== next.kind || s.kind === prev.kind) continue;
      // Entre deux moments de jeu : un court moment de jeu en prend la nature, une courte
      // phrase devient « il joue en parlant ». Un moment de jeu entre deux phrases reste.
      if (isPlaying(prev.kind)) { s.kind = isPlaying(s.kind) ? prev.kind : ACTIVITY.BOTH; changed = true; }
      else if (!isPlaying(s.kind)) { s.kind = prev.kind; changed = true; }
    }
    merge();
    if (!changed) break;
  }
  return spans;
}

/** Le prof joue-t-il dans ce moment ? */
export const isPlaying = (kind) => kind === ACTIVITY.PLAYS || kind === ACTIVITY.BOTH;

/** Les moments qui touchent [start, end], bornés à ce passage. */
export function spansIn(spans, start, end) {
  return (spans || [])
    .filter((s) => s.start < end && s.end > start)
    .map((s) => ({ ...s, start: Math.max(s.start, start), end: Math.min(s.end, end) }))
    .filter((s) => s.end - s.start > 0.05);
}

/**
 * Dans ce passage, le prof ne fait QUE parler : il y parle vraiment (la parole couvre l'essentiel du
 * passage), et il n'y joue à aucun moment.
 *
 * [Claude] — 2026-10-16 — La part de parole est exigée. Avant, un simple CONTACT suffisait : sur
 * « Passing chords… Drop 2 », un passage 0:00 → 0:21 où le relevé ne sait rien (le prof joue, mais
 * l'image n'a pas été lue) empiétait de 0,2 s sur la zone de parole qui commence à 20 s — et le
 * Copilote affirmait « le prof parle : il ne joue pas » pour les vingt secondes entières. Un bout de
 * parole au bord d'un passage ne dit rien de ce qui se passe au milieu.
 */
export function onlySpeech(spans, start, end, { minShare = 0.5 } = {}) {
  const inside = spansIn(spans, start, end);
  if (!inside.length || inside.some((s) => isPlaying(s.kind))) return false;
  const span = Math.max(0, end - start);
  if (!span) return false;
  const talking = inside.filter((s) => s.kind === ACTIVITY.SPEAKS).reduce((sum, s) => sum + (s.end - s.start), 0);
  return talking / span >= minShare;
}

/** Les accords relevés pendant qu'il joue (ceux lus pendant qu'il parle ne sont pas son jeu). */
export function chordsWhilePlaying(chords, spans) {
  const playing = (spans || []).filter((s) => isPlaying(s.kind));
  if (!(spans || []).length) return chords || [];
  return (chords || []).filter((c) => playing.some((s) => c.start < s.end && (c.end ?? c.start + 0.01) > s.start));
}

const LABELS = { [ACTIVITY.PLAYS]: 'il joue', [ACTIVITY.SPEAKS]: 'il parle', [ACTIVITY.BOTH]: 'il joue en parlant' };

/**
 * « il parle 0:04–0:24 · il joue 0:24–0:52 » ; les moments sans rien sont omis.
 * @param {{start: number, end: number, kind: string}[]} spans
 * @param {{max?: number, minSeconds?: number}} [options]
 */
export function activitySummary(spans, { max = 8, minSeconds = 1 } = {}) {
  const parts = (spans || [])
    .filter((s) => LABELS[s.kind] && s.end - s.start >= minSeconds)
    .map((s) => `${LABELS[s.kind]} ${clock(s.start)}–${clock(s.end)}`);
  if (parts.length > max) return `${parts.slice(0, max).join(' · ')} · …`;
  return parts.join(' · ');
}
