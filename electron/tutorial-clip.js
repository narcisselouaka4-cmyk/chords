import { TUTORIAL_CHUNK_SECONDS, TUTORIAL_OVERLAP_SECONDS } from '../src/pedagogie/tutorial-duration.js';

export function tutorialClipArgs(file, output, start, end) {
  const maxDuration = TUTORIAL_CHUNK_SECONDS + 2 * TUTORIAL_OVERLAP_SECONDS;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end - start > maxDuration + 0.01) {
    throw new Error('Bornes du morceau de tutoriel invalides.');
  }
  // Décodage depuis l’image clé précédente pour un départ à l’instant demandé.
  return ['-nostdin', '-v', 'error', '-ss', String(start), '-i', file, '-t', String(end - start),
    '-map', '0:V:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16',
    '-threads', '2', '-c:a', 'aac', '-b:a', '192k', output];
}
