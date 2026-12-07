import { groupSegments } from './note-grouping.js';
import { labelSegments } from './chord-labeling.js';
import { harmonicTokens } from './song-structure.js';

const SAMPLE_SECONDS = 0.04;
const SILENCE_SECONDS = 2.5;

/** Une basse lissée délimite les fenêtres ; les notes tenues et arpégées les remplissent. */
function chordsFromNotes(notes, window) {
  const spans = [];
  for (const note of notes) {
    const span = spans.at(-1);
    if (!span || note.start - span.end >= SILENCE_SECONDS) {
      spans.push({ start: note.start, end: note.end, notes: [note] });
    } else {
      span.end = Math.max(span.end, note.end);
      span.notes.push(note);
    }
  }
  return spans.flatMap((span) => {
    const end = Math.min(span.end, window.end);
    const samples = [];
    let index = 0;
    let sounding = [];
    for (let t = span.start; t < end; t = span.start + samples.length * SAMPLE_SECONDS) {
      while (span.notes[index]?.start <= t) sounding.push(span.notes[index++]);
      sounding = sounding.filter((n) => n.end > t);
      samples.push({ t, keys: sounding });
    }
    return labelSegments(groupSegments(samples, {
      sampleInterval: SAMPLE_SECONDS, minRun: 1, bassSmoothing: 5,
      minSegmentSec: 0.55, minPresenceRatio: 0.23,
    })).flatMap((segment) => {
      const { chord, midis, start } = segment;
      if (!chord?.resolved || new Set(midis.map((m) => m % 12)).size < 2) return [];
      return [{ start, end: Math.min(segment.end, end), label: chord.label, midis }];
    });
  });
}

/** Un accord isolé ou une grille qui laisse la plupart des attaques sans harmonie. */
export function coverGridForWindow(grid, notes, window) {
  const heard = harmonicTokens(grid.filter((c) => c.chord?.resolved !== false
    && (!c.midis?.length || new Set(c.midis.map((m) => m % 12)).size > 1)), { maxMergeGap: 0.15 });
  const local = notes.filter((n) => n.start >= window.start && n.start < window.end);
  if (heard.length >= 3) {
    let i = 0;
    const supported = local.filter((n) => {
      while (heard[i]?.end <= n.start) i++;
      return heard[i]?.start <= n.start;
    });
    if (supported.length >= local.length / 3) return grid;
  }
  const inferred = chordsFromNotes(local, window);
  return inferred.length > heard.length ? inferred : grid;
}
