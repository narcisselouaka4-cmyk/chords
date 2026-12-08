import { alignNarration } from './transcription.js';
import { teacherActivity, withoutReadingArtifacts } from './teacher-activity.js';
import { collectConcepts, collectMissing } from './glossary.js';
import { cardDuration, READING_REVISION } from './tutorial-memory.js';
import { TUTORIAL_CHUNK_SECONDS, TUTORIAL_OVERLAP_SECONDS } from './tutorial-duration.js';
import { IMAGE_READING_FAILED } from './sound-reconcile.js';
import { inferredTutorialChapters } from './tutorial-chapters.js';

const EPSILON = 0.001;
const time = (seconds) => Math.round(seconds * 1000) / 1000;

export function analyzedRanges(ranges) {
  const union = [];
  for (const { start, end } of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = union.at(-1);
    if (last && last.end + EPSILON >= start) last.end = Math.max(last.end, end);
    else union.push({ start, end });
  }
  return union;
}

export function remainingRanges(target, completed) {
  const remaining = [];
  let start = target.start;
  for (const range of analyzedRanges(completed)) {
    if (range.end <= start || range.start >= target.end) continue;
    if (range.start - start > EPSILON) remaining.push({ start, end: range.start });
    start = Math.max(start, range.end);
  }
  if (target.end - start > EPSILON) remaining.push({ start, end: target.end });
  return remaining;
}

/** Valide une sélection sans réordonner les plages. */
export function tutorialRanges(ranges, duration) {
  if (!Array.isArray(ranges) || !ranges.length || !Number.isFinite(duration)) return null;
  if (!ranges.every((range) => range && Number.isFinite(range.start) && Number.isFinite(range.end)
    && range.start >= 0 && range.start < duration && range.end > range.start && range.end <= duration + 0.1)) return null;
  return ranges.map(({ start, end }) => ({ start, end: Math.min(end, duration) }));
}

export function selectedTutorialSeconds(ranges, completed = []) {
  return analyzedRanges(ranges).flatMap((range) => remainingRanges(range, completed))
    .reduce((seconds, range) => seconds + range.end - range.start, 0);
}

/** Une sélection garde ses propres frontières et l’ordre des plages. */
export function tutorialChunks(duration, { ranges, target, startAt = 0, completed = [] } = {}) {
  const chunks = [];
  const selection = ranges ?? (target ? [target] : null);
  for (const range of selection ?? [{ start: 0, end: duration }]) {
    for (const gap of remainingRanges(range, [...completed, ...chunks])) {
      for (let start = gap.start; start < gap.end; ) {
        const offset = range.start;
        const boundary = offset + (Math.floor((start - offset) / TUTORIAL_CHUNK_SECONDS + 1e-9) + 1) * TUTORIAL_CHUNK_SECONDS;
        const end = Math.min(gap.end, boundary);
        chunks.push({
          start, end,
          readStart: Math.max(range.start, start - TUTORIAL_OVERLAP_SECONDS),
          readEnd: Math.min(range.end, end + TUTORIAL_OVERLAP_SECONDS),
        });
        start = end;
      }
    }
  }
  if (selection) return chunks;
  const focus = Math.min(startAt, duration - EPSILON);
  const first = chunks.findIndex(({ end }) => focus < end);
  return first > 0 ? [...chunks.slice(first), ...chunks.slice(0, first)] : chunks;
}

export function coverageText(coverage, duration) {
  const ranges = analyzedRanges(coverage || []);
  if (!ranges.length) return 'Aucun passage analysé';
  if (!remainingRanges({ start: 0, end: duration }, ranges).length) return 'Analyse complète';
  if (ranges.length === 1 && ranges[0].start === 0) return `Analysé jusqu’à ${cardDuration(ranges[0].end)}`;
  return `Passages analysés : ${ranges.map(({ start, end }) => `${cardDuration(start) || '0:00'}–${cardDuration(end)}`).join(', ')}`;
}

function shift(items, offset, duration) {
  return (items || []).filter(({ start, end }) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .map((item) => ({ ...item, start: time(item.start + offset), end: time(Math.min(duration, item.end + offset)) }));
}

function coreIntervals(items, { start, end }) {
  return items.filter((item) => item.start < end && item.end > start).map((item) => ({
    ...item, start: Math.max(start, item.start), end: Math.min(end, item.end),
    ...('duration' in item ? { duration: Math.min(end, item.end) - Math.max(start, item.start) } : {}),
  }));
}

export function tutorialPart(result, chunk, duration) {
  const raw = result.analysis;
  const source = raw.notesSource || (raw.source === 'audio' ? 'son' : 'image');
  const analysis = withoutReadingArtifacts(raw, { source });
  const activity = teacherActivity({ notes: analysis.noteEvents, speech: result.narrationView, source });
  const offset = chunk.readStart;
  // Garder les attaques et le texte du recouvrement par lequel une tenue ou une phrase entre dans le morceau.
  const overlapping = (items) => shift(items, offset, duration).filter((item) => item.start < chunk.end && item.end > chunk.start);
  const { segments, narration, noteEvents, pedals, ...metadata } = analysis;
  const narrationView = result.narrationView?.length ? result.narrationView : alignNarration(narration?.segments, segments);
  return {
    start: chunk.start, end: chunk.end, ...metadata, key: result.key, keyboardReading: result.keyboard,
    imageNotes: overlapping(activity.played),
    speech: overlapping(narrationView).map((line) => ({
      ...line, chordStart: Number.isFinite(line.chordStart) ? time(line.chordStart + offset) : null,
    })),
    narration: narration ? { ...narration, segments: undefined } : null,
    segments: coreIntervals(shift(segments, offset, duration), chunk),
    activity: coreIntervals(shift(activity.spans, offset, duration), chunk),
    pedals: analysis.pedalsSampled ? null : Array.isArray(pedals) ? overlapping(pedals) : null,
    v2nState: result.v2nState, notesUnavailable: result.notesUnavailable, status: result.status,
  };
}

function seamEvents(parts, field, sameEvent) {
  const out = [];
  let previous;
  for (const part of parts) {
    const startOfPart = out.length;
    for (const event of part[field] || []) {
      // Ne chercher un doublon qu’à une couture, jamais dans un même morceau.
      let match;
      if (previous && part.start - previous.end <= EPSILON && event.start <= part.start + 1.5) {
        for (let i = startOfPart - 1; i >= 0 && out[i].start >= part.start - 20; i -= 1) {
          if (sameEvent(out[i], event, part.start)) { match = out[i]; break; }
        }
      }
      if (match) {
        match.end = Math.max(match.end, event.end);
        if (event.text?.length > match.text?.length) match.text = event.text;
      }
      else if (event.end > part.start) out.push({ ...event, start: Math.max(part.start, event.start) });
    }
    previous = part;
  }
  // Le recouvrement peut confirmer une tenue au-delà de la couture, jusqu'à la limite analysée.
  return analyzedRanges(parts).flatMap(({ start, end }) => out
    .filter((event) => event.start >= start && event.start < end)
    .map((event) => ({ ...event, end: Math.min(end, event.end) })));
}

export function mergeTutorialParts(parts, duration, chapters = []) {
  const sorted = [...parts].sort((a, b) => a.start - b.start);
  const failed = sorted.filter((part) => part.notesUnavailable === IMAGE_READING_FAILED);
  const usable = sorted.filter((part) => part.notesUnavailable !== IMAGE_READING_FAILED);
  const coverage = analyzedRanges(usable);
  const segments = sorted.flatMap((part) => part.segments);
  const noteEvents = seamEvents(usable, 'imageNotes', (a, b, seam) => a.midi === b.midi
    && (Math.abs(a.start - b.start) <= 0.12 || (b.start < seam && a.end > seam && b.end > seam && a.end > b.start + 0.15)));
  const words = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const speech = seamEvents(sorted, 'speech', (a, b) => {
    if (Math.abs(a.start - b.start) >= 1.5 || a.start >= b.end || b.start >= a.end) return false;
    const [short, long] = [words(a.text), words(b.text)].sort((left, right) => left.length - right.length);
    return short === long || (short.split(' ').length >= 4 && (long.startsWith(short + ' ') || long.endsWith(' ' + short)));
  });
  const usableSpeech = sorted.find((part) => part.narration?.available)?.narration;
  const first = usable.find((part) => part.source === 'video') || usable.find((part) => part.source === 'v2n') || usable[0] || sorted[0];
  const mixed = new Set(sorted.map(({ source }) => source)).size > 1;
  const keyName = (key) => typeof key === 'string' ? key : key?.label || key?.name;
  const key = sorted.every((part) => keyName(part.key) === keyName(first.key)) ? first.key : null;
  const concepts = collectConcepts(segments, { key });
  const allPedals = sorted.every((part) => Array.isArray(part.pedals));
  const rolls = sorted.filter(part => part.rollRevision != null);
  const rollRevisionFor = (name) => rolls.every(part => part[name] === rolls[0]?.[name]) ? rolls[0]?.[name] : 0;
  const analysis = {
    source: first.source, format: first.format, keyboard: first.keyboard,
    notesSource: mixed ? 'image ou audio selon le passage' : first.notesSource,
    readingRevision: READING_REVISION, imageReaderRevision: first.imageReaderRevision,
    rollRevision: rollRevisionFor('rollRevision'), rollSoundRevision: rollRevisionFor('rollSoundRevision'),
    segments, noteEvents, coverage, activity: sorted.flatMap((part) => part.activity),
    chapters: chapters.length ? chapters : inferredTutorialChapters({ coverage, parts: sorted, segments, speech }),
    ...(allPedals ? { pedals: seamEvents(sorted, 'pedals', (a, b) => a.start <= b.start && a.end > b.start) } : {}),
    narration: usableSpeech ? { ...usableSpeech, segments: speech.map(({ start, end, text }) => ({ start, end, text })) } : first.narration,
    concepts, missingConcepts: collectMissing(concepts), notes: [],
    stats: {
      duration, segmentCount: segments.length,
      sampleCount: sorted.reduce((count, part) => count + (part.stats?.sampleCount || 0), 0),
      unresolvedCount: segments.filter((s) => !s.chord?.resolved).length,
      thirdlessCount: segments.filter((s) => s.chord?.thirdMissing).length,
    },
  };
  return {
    analysis, duration, narrationView: speech, key,
    keyboard: first.keyboardReading, v2nState: sorted.find((part) => part.v2nState?.available)?.v2nState || first.v2nState,
    notesUnavailable: noteEvents.length ? null : first.notesUnavailable,
    status: failed[0]?.status || first.status,
  };
}
