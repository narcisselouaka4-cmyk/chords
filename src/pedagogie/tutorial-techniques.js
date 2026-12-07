// [Claude] — 2026-12-05 — Les techniques d'un pianiste, repérées dans ses notes (cover ou tuto).
//
// Narcisse : « au lieu de lui dire mécaniquement note par note ce qu'il doit jouer, lui
// expliquer les différentes techniques utilisées par le pianiste : un upper structure, un lick,
// un mouvement particulier… ». Choix du 05/12 : terme anglais + explication en français ;
// repères datés sur la barre du tuto ; RIEN quand les notes viennent du son seul (relevé trop
// incertain pour nommer une technique).
//
// Chaque règle est stricte : une technique douteuse ne sort pas. Module PUR, testé par
// test-tutorial-techniques.js.

import { parseChordName, noteRoles } from './note-roles.js';
import { frenchNoteName } from './example-guide.js';
import { attackGroups, lineScale } from './tutorial-decoder.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';
import { guessHands } from './teacher-notes.js';
import { explainCoverTechnique } from './cover-technique-explanations.js';

const pcOf = (n) => ((n % 12) + 12) % 12;
const FR = ['Do', 'Réb', 'Ré', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
const pitch = (m, chord) => frenchNoteName(m, chord).replace(/-?\d+$/, '');
const isDominant = (q) => /^(7|9|11|13)(?!.*maj)/.test(q || '') || /^7/.test(q || '');
const isDiminished = (q) => /dim|°|^o7?$/.test(q || '');
const label = (c) => c?.label || c?.name || '';

/** Une triade majeure ou mineure serrée, et sa fondamentale. */
function triadOf(midis) {
  if (midis.length !== 3 || midis[2] - midis[0] >= 12) return null;
  const pcs = midis.map(pcOf);
  for (const root of pcs) {
    const set = new Set(pcs.map((pc) => pcOf(pc - root)));
    if (set.has(0) && set.has(7) && set.has(4)) return { rootPc: root, minor: false };
    if (set.has(0) && set.has(7) && set.has(3)) return { rootPc: root, minor: true };
  }
  return null;
}

/**
 * Upper structure : une triade serrée à la main droite, posée sur un accord de dominante tenu à
 * gauche, qui apporte au moins une tension (9, #11, 13, b9, #9, b13).
 */
function upperStructures(groups) {
  const out = [];
  for (const g of groups) {
    const chord = parseChordName(g.name);
    if (!chord || !isDominant(chord.quality) || g.leftHand.length < 2 || g.rightHand.length !== 3) continue;
    const triad = triadOf(g.rightHand);
    if (!triad || triad.rootPc === chord.rootPc) continue;
    const roles = noteRoles(chord, g.rightHand).map((r) => r.degree);
    if (!roles.some((d) => /9|11|13/.test(d || ''))) continue;
    const triadName = `${FR[triad.rootPc]}${triad.minor ? ' mineur' : ''}`;
    out.push({
      start: g.start, end: g.end, id: 'upper-structure', term: 'Upper structure',
      detail: `une triade de ${triadName} à la main droite au-dessus de ${chord.name} à gauche : elle ajoute ${roles.filter((d) => /9|11|13/.test(d || '')).join(', ')} sans changer la basse`,
    });
  }
  return out;
}

/** Substitution tritonique, diminué de passage, dominante secondaire, accord d'approche : lus dans la grille. */
function harmonicMoves(chords, keyPc = null, notes = []) {
  const out = [];
  const list = (chords || []).filter((c) => Number.isFinite(c?.start) && parseChordName(label(c))).sort((a, b) => a.start - b.start);
  for (let i = 0; i + 1 < list.length; i += 1) {
    const a = parseChordName(label(list[i]));
    const b = parseChordName(label(list[i + 1]));
    const down = pcOf(a.rootPc - b.rootPc);
    if (Number.isFinite(list[i].end) && list[i + 1].start - list[i].end > 0.6) continue;
    const at = { start: list[i].start, end: list[i + 1].start };
    const soundsAsDominant = () => !notes.length || notes.some((n) => {
      if (pcOf(n.midi - a.rootPc) !== 10 || n.start >= at.end || n.end <= at.start) return false;
      const start = Math.max(n.start, at.start);
      const end = Math.min(n.end, at.end);
      return end - start >= 0.16 && [0, 4].every((degree) => notes.some((voice) =>
        pcOf(voice.midi - a.rootPc) === degree && voice.start <= start + 0.04 && voice.end >= start + 0.16));
    });
    if (isDominant(a.quality) && down === 1 && soundsAsDominant()) {
      out.push({ ...at, id: 'tritone-sub', term: 'Tritone substitution',
        detail: `${a.name} glisse d'un demi-ton sur ${b.name} : il remplace ${FR[pcOf(b.rootPc + 7)]}7, la dominante attendue, qui partage le même triton` });
      continue;
    }
    if (isDiminished(a.quality) && i > 0) {
      const prev = parseChordName(label(list[i - 1]));
      if (prev && (!Number.isFinite(list[i - 1].end) || list[i].start - list[i - 1].end <= 0.6)
        && pcOf(a.rootPc - prev.rootPc) === 1 && pcOf(b.rootPc - a.rootPc) === 1) {
        out.push({ start: list[i - 1].start, end: list[i + 1].start, id: 'passing-diminished', term: 'Passing diminished',
          detail: `${prev.name} → ${a.name} → ${b.name} : le diminué fait monter la basse d'un demi-ton à chaque accord` });
        continue;
      }
    }
    if (isDominant(a.quality) && down === 7 && keyPc != null && pcOf(b.rootPc - keyPc) !== 0 && soundsAsDominant()) {
      out.push({ ...at, id: 'secondary-dominant', term: 'Secondary dominant',
        detail: `${a.name} est la dominante de ${b.name} (V7 de ${b.name}), pas du ton principal : elle prépare ${b.name}` });
      continue;
    }
    const duration = list[i + 1].start - list[i].start;
    if ((down === 1 || down === 11) && a.quality === b.quality && duration < 1.2) {
      out.push({ ...at, id: 'approach-chord', term: 'Chromatic approach chord',
        detail: `${a.name}, bref, un demi-ton ${down === 1 ? 'au-dessus' : 'en dessous'} de ${b.name} et de même couleur, glisse dessus` });
    }
  }
  return out;
}

/** Notes d'une main jouées seules (hors accords), en phrases. */
function lines(single) {
  const out = [];
  let cur = [];
  for (const n of single) {
    if (cur.length && n.start - cur.at(-1).start > 1.2) { out.push(cur); cur = []; }
    cur.push(n);
  }
  if (cur.length) out.push(cur);
  return out.filter((p) => p.length >= 3);
}

const chordAt = (chords, t) => (chords || []).find((c) => Number.isFinite(c?.start) && c.start <= t + 0.05
  && (Number.isFinite(c.end) ? c.end : Infinity) > t) || null;

/** Encerclement, approche chromatique, run, séquence : dans les lignes. */
function lineTechniques(phrases, chords, played) {
  const out = [];
  for (const p of phrases) {
    const m = p.map((n) => n.midi);
    // Encerclement : une note au-dessus et une en dessous (à un ou deux demi-tons) avant une note de l'accord.
    for (let i = 2; i < m.length; i += 1) {
      const target = m[i];
      const [x, y] = [m[i - 2] - target, m[i - 1] - target];
      if (!(x * y < 0 && Math.abs(x) <= 2 && Math.abs(y) <= 2)) continue;
      const approach = p.slice(i - 2, i + 1);
      if (played.some((n) => n.start >= approach[0].start && n.start <= approach[2].start
        && !approach.includes(n))) continue;
      if (approach.slice(1).some((n, j) => {
        const gap = n.start - approach[j].start;
        return gap < 0.045 || gap > 0.45 || approach[j].end > n.start + 0.05;
      })) continue;
      const chord = parseChordName(label(chordAt(chords, p[i].start)));
      const degree = chord ? noteRoles(chord, [target])[0]?.degree : null;
      if (!degree || !/^(1|b?3|5|b?7|6)$/.test(degree)) continue;
      out.push({ start: p[i - 2].start, end: p[i].end, id: 'enclosure', term: 'Enclosure', keys: approach.map((n) => n.midi),
        detail: `${pitch(m[i - 2], chord)} puis ${pitch(m[i - 1], chord)} encerclent ${pitch(target, chord)}, la ${degree} de ${chord.name}, avant de s'y poser` });
    }
    // Approche chromatique : trois demi-tons de suite dans le même sens jusqu'à une note de l'accord.
    for (let i = 3; i < m.length; i += 1) {
      const steps = [m[i - 2] - m[i - 3], m[i - 1] - m[i - 2], m[i] - m[i - 1]];
      if (!steps.every((s) => s === steps[0] && Math.abs(s) === 1)) continue;
      const chord = parseChordName(label(chordAt(chords, p[i].start)));
      const degree = chord ? noteRoles(chord, [m[i]])[0]?.degree : null;
      if (!degree || !/^(1|b?3|5|b?7)$/.test(degree)) continue;
      out.push({ start: p[i - 3].start, end: p[i].start, id: 'chromatic-approach', term: 'Chromatic approach',
        detail: `une montée${steps[0] < 0 ? ' (ici une descente)' : ''} par demi-tons qui arrive sur ${pitch(m[i], chord)}, la ${degree} de ${chord.name}` });
    }
    // Run : au moins huit notes rapides dans le même sens.
    for (let i = 0; i + 8 <= m.length; i += 1) {
      const run = p.slice(i, i + 8);
      const fast = run.every((n, k) => k === 0 || n.start - run[k - 1].start < 0.16);
      const dir = Math.sign(run.at(-1).midi - run[0].midi);
      const same = dir !== 0 && run.every((n, k) => k === 0 || Math.sign(n.midi - run[k - 1].midi) === dir);
      if (!fast || !same) continue;
      const scale = lineScale(run, chords);
      out.push({ start: run[0].start, end: run.at(-1).start, id: 'run', term: 'Run',
        detail: `un trait rapide qui ${dir > 0 ? 'monte' : 'descend'}${scale ? ` dans la gamme ${scale.scale}` : ''}` });
    }
    // Séquence : un motif de trois notes rejoué au moins trois fois de suite, chaque fois décalé du même
    // petit intervalle (une quinte au plus). Une simple reprise à l'octave n'en est pas une.
    for (let i = 0; i + 9 <= m.length; i += 1) {
      const shape = (k) => [m[k + 1] - m[k], m[k + 2] - m[k + 1]];
      const [a, b, c] = [shape(i), shape(i + 3), shape(i + 6)];
      const shift = m[i + 3] - m[i];
      const same = (x, y) => x[0] === y[0] && x[1] === y[1];
      if (same(a, b) && same(b, c) && shift !== 0 && Math.abs(shift) <= 7 && m[i + 6] - m[i + 3] === shift && (a[0] !== 0 || a[1] !== 0)) {
        out.push({ start: p[i].start, end: p[i + 8].start, id: 'sequence', term: 'Sequence',
          detail: `le même petit motif de trois notes rejoué trois fois, ${Math.abs(shift)} demi-ton${Math.abs(shift) > 1 ? 's' : ''} plus ${shift > 0 ? 'haut' : 'bas'} à chaque fois` });
      }
    }
  }
  return out;
}

/** Block chords : la mélodie doublée à l'octave avec l'accord serré entre les deux, plusieurs fois de suite. */
function blockChords(groups) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length >= 3 && new Set(run.map((g) => Math.max(...g.leftHand, ...g.rightHand))).size >= 3) out.push({ start: run[0].start, end: run.at(-1).end, id: 'block-chords', term: 'Block chords (locked hands)',
      detail: `${run.length} notes de mélodie doublées à l'octave, l'accord serré entre les deux : les mains bougent ensemble avec la mélodie` });
    run = [];
  };
  for (const g of groups) {
    const all = [...g.leftHand, ...g.rightHand].sort((a, b) => a - b);
    const ok = all.length >= 4 && all.at(-1) - all[0] === 12 && new Set(all.map(pcOf)).size >= 3;
    if (ok && (!run.length || g.start - run.at(-1).start < 0.8)) run.push(g);
    else { flush(); if (ok) run.push(g); }
  }
  flush();
  return out;
}

/**
 * Les techniques repérées dans un passage, datées.
 * @param {{notes: object[], chords: object[], start?: number, end?: number, keyPc?: number|null, fromSound?: boolean}} params
 * @returns {{start: number, end: number, id: string, term: string, detail: string}[]}
 */
export function detectTechniques({ notes = [], chords = [], start = 0, end = Infinity, keyPc = null, fromSound = false, allOccurrences = false } = {}) {
  // Choix de Narcisse : rien quand le relevé vient du son seul.
  if (fromSound) return [];
  const inWindow = guessHands(mergeTutorialNotes(notes || []).filter((n) => n.start >= start && n.start < end));
  const windowChords = (chords || []).filter((c) => Number.isFinite(c?.start) && c.start < end && (Number.isFinite(c.end) ? c.end : Infinity) > start);
  const groups = attackGroups(inWindow, windowChords);
  const attacked = new Set(groups.flatMap((g) => [...g.leftHand, ...g.rightHand].map((midi) => `${g.start}:${midi}`)));
  let at;
  const byHand = { lh: [], rh: [] };
  for (const n of inWindow) {
    if (at == null || n.start - at >= 0.06) at = n.start;
    if (!attacked.has(`${at}:${n.midi}`)) byHand[n.hand === 'lh' ? 'lh' : 'rh'].push(n);
  }
  const found = [
    ...upperStructures(groups),
    ...harmonicMoves(windowChords, keyPc, inWindow),
    ...blockChords(groups),
    ...Object.entries(byHand).flatMap(([hand, single]) => lineTechniques(lines(single), windowChords, inWindow.filter((n) => n.hand === hand))
      .map((t) => ({ ...t, hand }))),
  ].sort((a, b) => a.start - b.start);
  if (allOccurrences) return found;
  // Une même technique répétée de suite : un seul repère.
  return found.filter((t, i) => !found.slice(0, i).some((o) => o.id === t.id && t.start - o.end < 2));
}

const clock = (t) => {
  const s = Math.max(0, Math.round(Number(t) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Lignes pour le contexte du Copilote. */
export function techniqueLines(techniques, { fromSound = false, chords = [] } = {}) {
  if (fromSound) return ['', '## Techniques du pianiste', 'Notes lues au son seulement : l\'application ne nomme pas de technique (relevé trop incertain). Dis-le si on te le demande.'];
  if (!techniques.length) return [];
  const byTerm = Map.groupBy(techniques, (t) => t.id || t.term);
  const ordered = [...byTerm.values()].sort((a, b) => b.length - a.length);
  const excerpt = [];
  let room = 1600;
  for (const items of ordered) {
    const [t] = items;
    const { effect, reuse } = explainCoverTechnique(t, t, chords);
    const line = `- ${clock(t.start)} **${t.term}** : ${effect}${reuse ? ` À essayer au piano. ${reuse}` : ''}${items.length > 1 ? ` (${items.length} passages)` : ''}`;
    if (line.length > room) continue;
    excerpt.push(line);
    room -= line.length + 1;
  }
  return ['', '## Techniques repérées par l\'application (terme anglais, puis explique-le simplement en français)',
    ...excerpt];
}

