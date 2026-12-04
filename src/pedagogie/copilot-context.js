// [Claude] — 2026-09-25 — Registre des contextes confiés au Copilote.
//
// Le Copilote reçoit ce que les autres écrans savent (le tutoriel lu dans
// Pédagogie IA, l'exercice en cours dans Exercices) sans importer ces écrans :
// ils touchent au DOM dès leur chargement, ce qui empêchait de tester
// copilot-tab.js en Node. Chaque écran inscrit ici une fonction qui rend son
// contexte ; le Copilote le lit au moment d'en avoir besoin. Module pur.

import { attachmentKey } from './conversation-attachments.js';
import { createTutorialMemory } from './tutorial-memory.js';
import { chordsWhilePlaying, teacherActivity } from './teacher-activity.js';
import { compactTimeline } from './teacher-notes.js';

const providers = new Map();

/**
 * Inscrit la fonction qui rend le contexte d'un écran (la dernière inscrite l'emporte).
 * @param {'tutorial'|'exercise'|string} kind
 * @param {() => object|null} provider
 */
export function registerCopilotContext(kind, provider) {
  if (!kind) return;
  if (typeof provider === 'function') providers.set(kind, provider);
  else providers.delete(kind);
}

/**
 * Contexte actuel d'un écran, ou null (écran pas encore chargé, ou erreur : le
 * Copilote répond alors sans lui plutôt que de planter).
 * @param {string} kind
 * @returns {object|null}
 */
export function readCopilotContext(kind) {
  const provider = providers.get(kind);
  if (!provider) return null;
  try {
    return provider() ?? null;
  } catch (err) {
    console.warn(`[Copilote] contexte « ${kind} » indisponible :`, err);
    return null;
  }
}

/** Reprend un relevé existant sans ouvrir ni analyser la vidéo. */
async function savedTutorialContext(path, title) {
  const files = globalThis.window?.electronAPI?.files;
  if (!files?.stat || !files?.homeDir) return null;
  const [stat, home] = await Promise.all([files.stat(path), files.homeDir()]);
  if (!stat || !home) return null;
  const saved = await createTutorialMemory(files, home).loadAnalysis(path, stat);
  if (saved?.path !== path) return null;
  const { analysis, narration, key, notesUnavailable } = saved;
  const source = analysis.notesSource || (analysis.source === 'audio' ? 'son' : 'image');
  const view = teacherActivity({ notes: analysis.noteEvents, speech: narration, source });
  const allChords = analysis.segments.filter((segment) => segment.chord?.resolved)
    .map((segment) => ({ start: segment.start, end: segment.end, label: segment.chord.label }));
  const chords = view.cleaned.length ? chordsWhilePlaying(allChords, view.spans) : allChords;
  return {
    type: 'tutorial', path, name: title, key, chords, transcript: narration, notesUnavailable,
    sourceLabel: 'relevé gardé dans Pédagogie IA', notesTimeline: compactTimeline(view.played, chords),
  };
}

/** Un écran peut fournir un relevé sérialisable dans ref.context avant de marquer la pièce prête. */
export async function resolveAttachmentContext(attachment, liveContext = null) {
  if (attachment.status !== 'ready') return null;
  const { kind, title, ref } = attachment;
  if (ref?.context && typeof ref.context === 'object') {
    const type = kind === 'youtube' ? 'tutorial' : kind;
    return { name: title, ...ref.context, type };
  }
  if (liveContext) return liveContext;
  if (kind === 'tutorial') {
    const key = attachmentKey(attachment);
    const tutorial = readCopilotContext('tutorial');
    if (tutorial?.path === key) return tutorial;
    return savedTutorialContext(key, title).catch(() => null);
  }
  if (kind === 'exercise') {
    const exercise = readCopilotContext('exercise');
    const key = attachmentKey(attachment);
    if (exercise && (exercise.id === key || `exercice:${exercise.title}` === key)) return exercise;
  }
  return null;
}
