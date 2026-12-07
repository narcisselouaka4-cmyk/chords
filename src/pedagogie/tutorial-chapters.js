import { LONG_TUTORIAL_SECONDS } from './tutorial-duration.js';

const MIN_CHAPTER_SECONDS = 35;
const CHANGE_SPEECH = /\b(?:maintenant|passons|ensuite|premi[èe]re partie|deuxi[èe]me partie|prochain passage|tonalit[ée] de|next (?:part|section|example)|now (?:we|let|i)|moving on|in the key of)\b/i;

export function youtubeChapters(chapters, duration) {
  if (!Array.isArray(chapters) || !(duration > 0)) return [];
  const sorted = chapters.filter((item) => Number.isFinite(item?.start_time) && item.start_time >= 0 && item.start_time < duration)
    .sort((a, b) => a.start_time - b.start_time);
  return sorted.flatMap((item, index) => {
    const start = item.start_time;
    const next = sorted[index + 1]?.start_time ?? duration;
    const end = Math.min(next, Number.isFinite(item.end_time) ? item.end_time : next);
    const title = typeof item.title === 'string' ? item.title.trim().slice(0, 100) : '';
    return end > start ? [{ start, end, title: title || `Chapitre à ${chapterClock(start)}`, source: 'youtube' }] : [];
  });
}

function chapterClock(seconds) {
  const count = Math.floor(seconds);
  return `${Math.floor(count / 60)}:${String(count % 60).padStart(2, '0')}`;
}

function keyLabel(key) {
  return typeof key === 'string' ? key : key?.label || key?.name || '';
}

function chordWindow(segments, from, to) {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (segments[mid].start < from) low = mid + 1;
    else high = mid;
  }
  const labels = new Set();
  const transitions = new Set();
  let previous;
  for (let i = low; i < segments.length && segments[i].start < to; i += 1) {
    if (!segments[i].chord?.resolved) continue;
    const label = segments[i].chord.label;
    labels.add(label);
    if (previous && label !== previous) transitions.add(`${previous} → ${label}`);
    previous = label;
  }
  return { labels, transitions };
}

function related(a, b) {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const label of a) if (b.has(label)) common += 1;
  return common / Math.max(a.size, b.size);
}

function progressionChanged(before, nearBefore, nearAfter, after) {
  for (const field of ['labels', 'transitions']) {
    if (nearBefore[field].size >= 2 && nearAfter[field].size >= 2
      && related(before[field], nearBefore[field]) >= 0.6 && related(nearAfter[field], after[field]) >= 0.6
      && related(nearBefore[field], nearAfter[field]) <= 0.25) return true;
  }
  return false;
}

export function inferredTutorialChapters({ coverage, parts, segments, speech }) {
  const marks = speech.filter(({ text }) => CHANGE_SPEECH.test(text)).map(({ start, text }) => ({
    start, title: text.length > 72 ? text.slice(0, 71).trimEnd() + '…' : text, priority: 2,
  }));
  for (const [index, part] of parts.entries()) {
    const previous = parts[index - 1];
    const label = keyLabel(part.key);
    if (previous?.end === part.start && label && keyLabel(previous.key) && label !== keyLabel(previous.key)) {
      marks.push({ start: part.start, title: `Tonalité estimée : ${label}`, priority: 1 });
    }
  }

  return coverage.flatMap(({ start, end }) => {
    const candidates = marks.filter((mark) => mark.start >= start + MIN_CHAPTER_SECONDS && mark.start < end - 10);
    // Deux fenêtres de part et d’autre distinguent un changement durable d’un accord de passage.
    for (let at = start + 40; at <= end - 40; at += 20) {
      if (progressionChanged(chordWindow(segments, at - 40, at - 20), chordWindow(segments, at - 20, at),
        chordWindow(segments, at, at + 20), chordWindow(segments, at + 20, at + 40))) {
        candidates.push({ start: at, title: 'Changement de progression repéré', priority: 0 });
      }
    }
    const selected = [{ start, title: start === 0 ? 'Début de la vidéo' : `Passage analysé à ${chapterClock(start)}`, priority: 3 }];
    for (const mark of candidates.sort((a, b) => a.start - b.start)) {
      const last = selected.at(-1);
      if (mark.start - last.start >= MIN_CHAPTER_SECONDS) selected.push(mark);
      else if (mark.priority > last.priority) selected[selected.length - 1] = mark;
    }
    return selected.map((mark, index) => ({
      start: mark.start, end: selected[index + 1]?.start ?? end, title: mark.title, source: 'inferred',
    }));
  });
}

/** Un ancien relevé long conserve ses données et peut recevoir un plan à l’ouverture. */
export function chaptersOfReading({ analysis, duration, narration }) {
  if (analysis.chapters?.length || !(duration > LONG_TUTORIAL_SECONDS)) return analysis.chapters;
  return inferredTutorialChapters({
    coverage: analysis.coverage || [{ start: 0, end: duration }],
    parts: [], segments: analysis.segments, speech: narration || [],
  });
}
