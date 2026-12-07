import { analyzeCover } from './cover-analysis.js';
import { remainingRanges, selectedTutorialSeconds } from './tutorial-chunks.js';
import { cardDuration } from './tutorial-memory.js';

/** Résumé calculé avec le relevé et gardé avec sa fiche. */
export function summarizeTutorial(saved, duration, chapters) {
  const { analysis, key, narration } = saved;
  const coverage = Array.isArray(analysis.coverage)
    ? analysis.coverage.filter((range) => Number.isFinite(range?.start) && Number.isFinite(range.end) && range.end > range.start)
    : null;
  const partial = summarizeCoverage(coverage, duration, chapters);
  const chords = analysis.segments.filter((segment) => segment?.chord?.resolved);
  if (!chords.length) return { partial, harmony: '' };
  const cover = analyzeCover({ chords, notes: analysis.noteEvents, key, duration, coverage, transcript: narration, fromSound: true });
  const degrees = cover.order || cover.base.map(({ degree }) => degree);
  const harmony = cover.key?.name && degrees.length ? `${cover.key.name} · ${degrees.join(' ')}` : '';
  return { partial, harmony };
}

function summarizeCoverage(coverage, duration, chapters) {
  if (!Array.isArray(coverage)) return '';
  if (!(duration > 0)) return 'Analyse partielle';
  const target = { start: 0, end: duration };
  const missing = selectedTutorialSeconds([target], coverage);
  if (!missing) return '';
  // Les chapitres déduits d'un extrait ne décrivent pas le reste de la vidéo.
  const known = (chapters || []).filter((chapter) => chapter?.source !== 'inferred'
    && Number.isFinite(chapter?.start) && Number.isFinite(chapter.end) && chapter.end > chapter.start);
  if (known.length) {
    const count = known.filter((chapter) => !remainingRanges(chapter, coverage).length).length;
    return `Analysé : ${count} chapitre${count > 1 ? 's' : ''} sur ${known.length}`;
  }
  const read = Math.max(0, duration - missing);
  const minutesRead = Math.floor(read / 60);
  const totalMinutes = Math.floor(duration / 60);
  if (!minutesRead || minutesRead === totalMinutes) return `Analysé : ${cardDuration(read) || '0:00'} sur ${cardDuration(duration)}`;
  return `Analysé : ${minutesRead} min sur ${totalMinutes}`;
}
