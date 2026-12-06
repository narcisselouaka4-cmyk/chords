// Analyse du relevé existant. Les secondes restent celles de la vidéo, y compris pour un tuto partiel.
import { coverHarmony } from './cover-harmony.js';
import { coverTechniqueCandidates, datedTechniqueTimeline, summarizeTechniques } from './cover-techniques.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';
import { analyzedRanges, remainingRanges } from './tutorial-chunks.js';
import { keyText, readSpokenTheory } from './spoken-theory.js';

/**
 * @returns {{key: object|null, base: object[], order: string[]|null, bases: object[],
 * parts: object[], techniques: object[], summary: object[], coverage: object[]|null, partial: boolean}}
 */
export function analyzeCover({ notes = [], chords = [], key = null, duration, coverage, transcript = [], fromSound = false } = {}) {
  const music = mergeTutorialNotes(notes || []);
  const sorted = (chords || []).filter((c) => Number.isFinite(c?.start) && c.start >= 0).sort((a, b) => a.start - b.start);
  const dated = sorted.map((c, i) => ({ ...c, end: Number.isFinite(c.end) && c.end > c.start ? c.end
    : sorted[i + 1]?.start > c.start ? sorted[i + 1].start : c.start + 0.5 }));
  const measured = Array.isArray(coverage)
    ? analyzedRanges(coverage.filter((r) => Number.isFinite(r?.start) && Number.isFinite(r.end) && r.end > r.start)) : null;
  const clipEnd = dated.reduce((max, c) => Math.max(max, c.end), measured?.at(-1)?.end || 0);
  const end = Number.isFinite(duration) && duration > 0 ? duration : music.reduce((max, n) => Math.max(max, n.end), clipEnd);
  const windows = (measured ?? [{ start: 0, end }])
    .map((r) => ({ start: Math.max(0, r.start), end: Math.min(r.end, end) })).filter((r) => r.end > r.start);
  const partial = measured !== null && remainingRanges({ start: 0, end }, windows).length > 0;
  const declared = readSpokenTheory(transcript).keys;
  const announced = new Set(declared.map((item) => keyText(item.pc, item.minor)));
  const hint = announced.size === 1 ? [...announced][0] : null;
  const grid = windows.flatMap((r) => dated.filter((c) => c.start < r.end && c.end > r.start)
    .map((c) => ({ ...c, start: Math.max(c.start, r.start), end: Math.min(c.end, r.end) })));
  const { grid: harmonicGrid, ...harmony } = coverHarmony(grid, music, key, windows, hint);
  const candidates = [];
  const techniques = [];
  if (!fromSound) {
    for (const window of windows) {
      // Les règles harmoniques et les gammes utilisent le centre du passage.
      const cuts = [window.start, ...harmony.parts.filter((p, i, all) => i > 0 && p.start > window.start && p.start < window.end
        && p.key?.name !== all[i - 1].key?.name).map((p) => p.start), window.end];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const [start, end] = cuts.slice(i, i + 2);
        const contextKey = harmony.parts.find((p) => p.end > start && p.start < end)?.key;
        const local = coverTechniqueCandidates(music.filter((n) => n.start >= start && n.start < end),
          harmonicGrid.filter((c) => c.start >= start && c.start < end), contextKey);
        candidates.push(...local.candidates.map((t) => ({ ...t, end: Math.min(t.end, end) })));
        techniques.push(...datedTechniqueTimeline(local.candidates, local.rh, end, local.lh));
      }
    }
  }
  return { ...harmony, techniques, summary: summarizeTechniques(candidates), coverage: measured === null ? null : windows, partial, fromSound };
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Un budget en caractères, avec une date par idée, quel que soit le nombre d'occurrences. */
export function coverAnalysisLines(analysis) {
  const lines = ['## Analyse du jeu (calculée sur le relevé)'];
  if (analysis.partial) lines.push('Relevé partiel. Les zones hors couverture restent inconnues.');
  lines.push(`Tonalité principale : ${analysis.key?.name || 'indéterminée'}.`);
  for (const { key, base, order } of analysis.bases.slice(0, 5)) {
    const harmony = base.map((c) => `${c.degree} ${c.chord}`).join(' · ');
    lines.push(`Base en ${key.name} : ${harmony || 'indéterminée'}${order ? ` | ordre récurrent ${order.join(' → ')}` : ''}.`);
  }
  if (analysis.parts.length) {
    lines.push('Parties :');
    let parts = analysis.parts;
    if (parts.length > 10) parts = [...parts.slice(0, 5), null, ...parts.slice(-5)];
    for (const part of parts) lines.push(part
      ? `- ${clock(part.start)}–${clock(part.end)} ${part.name} · ${part.key?.name || 'tonalité indéterminée'}`
      : `- ${analysis.parts.length - 10} autres parties dans le relevé.`);
  }
  if (analysis.summary.length) {
    lines.push('Techniques :');
    // Garder tous les noms et leurs premières positions, développer les plus marquants.
    for (const [i, t] of analysis.summary.entries()) {
      const first = t.occurrences[0];
      lines.push(`- **${t.term}** ${clock(first.start)}–${clock(first.end)} (${t.occurrences.length})${i < 5 ? ` · ${t.detail}` : ''}`);
    }
  } else lines.push(analysis.fromSound
    ? 'Techniques : relevé au son seulement, insuffisant pour nommer les gestes.'
    : 'Techniques : aucune identifiée dans le relevé.');
  return lines;
}
