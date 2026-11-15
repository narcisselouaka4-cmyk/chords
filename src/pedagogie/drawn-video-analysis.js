// Le regroupement harmonique et le rejeu ne partagent pas leurs durées :
// des touches brèves ne prouvent ni une tenue au doigt ni une pédale.
import { buildVideoAnalysis } from './video-analysis.js';
import { samplesToNoteEvents } from './teacher-notes.js';
import { isFlashRendering, flashSegments } from './flash-notes.js';
import { labelNotes } from './chord-labeling.js';

export function buildDrawnVideoAnalysis(params) {
  const notes = samplesToNoteEvents(params.samples, params.sampleInterval);
  const flash = isFlashRendering(notes);
  const analysis = buildVideoAnalysis({
    ...params,
    ...(flash ? { segments: flashSegments(notes, labelNotes) } : {}),
  });
  analysis.noteEvents = notes;
  // Sans relevé de pédale, aucune n'est ajoutée au rejeu du clavier dessiné.
  // Un recoupement complet au son peut ensuite fournir la pédale mesurée.
  analysis.pedals = [];
  if (flash) analysis.flashHighlights = true;
  return analysis;
}
