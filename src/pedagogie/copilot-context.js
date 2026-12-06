// [Claude] — 2026-09-25 — Registre des contextes confiés au Copilote.
//
// Le Copilote reçoit ce que les autres écrans savent (le tutoriel lu dans
// Pédagogie IA, l'exercice en cours dans Exercices) sans importer ces écrans :
// ils touchent au DOM dès leur chargement, ce qui empêchait de tester
// copilot-tab.js en Node. Chaque écran inscrit ici une fonction qui rend son
// contexte ; le Copilote le lit au moment d'en avoir besoin. Module pur.

import { attachmentKey } from './conversation-attachments.js';
import { consultantExercise, compactAttachmentContext } from './copilot-attachment-context.js';
import { findAnalyzedTutorial, getTutorialMemory } from './tutorial-jobs.js';
import { keyboardReading } from './tutorial-reading.js';
import { chordsWhilePlaying, teacherActivity } from './teacher-activity.js';
import { compactTimeline } from './teacher-notes.js';
import { analysisGridContext, readAnalysisGrids, readPlayingSession, readStudioTrack } from './copilot-attachment-sources.js';
import { sessionFingerprint } from './conversation-continuity.js';
import { isLongTutorialContext } from './tutorial-prompt-evidence.js';
import { chaptersOfReading } from './tutorial-chapters.js';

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

/** Reprend un relevé existant par contenu, sans analyser ni ouvrir la vidéo. */
async function savedTutorialContext(ref, title) {
  const key = attachmentKey({ ref });
  const path = ref?.path || (/^(?:\/|[A-Za-z]:[\\/])/.test(key || '') ? key : null);
  const memory = await getTutorialMemory();
  if (!memory) return null;
  let saved = await memory.loadAnalysisByKey(key);
  if (!saved && path) {
    const found = await findAnalyzedTutorial(path);
    if (found) saved = await memory.loadAnalysisByKey(found.key);
  }
  if (!saved) return null;
  const { analysis, narration, notesUnavailable } = saved;
  const duration = saved.duration || analysis.stats?.duration;
  const source = analysis.notesSource || (analysis.source === 'audio' ? 'son' : 'image');
  const view = analysis.coverage ? { played: analysis.noteEvents, spans: analysis.activity, cleaned: [] }
    : teacherActivity({ notes: analysis.noteEvents, speech: narration, source });
  const long = isLongTutorialContext({ coverage: analysis.coverage, duration });
  const allChords = analysis.segments.filter((segment) => segment.chord?.resolved)
    .map((segment) => ({ start: segment.start, end: segment.end, label: segment.chord.label, midis: segment.midis }));
  const analysisChords = view.cleaned.length ? chordsWhilePlaying(allChords, view.spans) : allChords;
  const chords = analysisChords.map(({ start, end, label }) => ({ start, end, label }));
  const keyboard = saved.keyboard || keyboardReading({ implemented: analysis.source === 'video', reason: analysis.reason });
  const sourceLabel = keyboard.kind === 'no-lit-keyboard'
    ? 'Relevé de Pédagogie IA. Pas de clavier lumineux à l’écran. Le relevé s’appuie sur le son.'
    : 'Relevé gardé dans Pédagogie IA.';
  return {
    path: path || saved.path, name: title, duration, key: saved.key, chords, transcript: narration,
    analysisChords, fromSound: !['video', 'v2n'].includes(analysis.source) || /selon le passage/.test(source),
    narration: analysis.narration,
    notesUnavailable: notesUnavailable || (keyboard.kind === 'no-lit-keyboard' ? 'Pas de clavier lumineux à l’écran.' : null), keyboard,
    sourceLabel,
    notesTimeline: long ? [] : compactTimeline(view.played, chords, { maxLines: 17 }),
    coverage: analysis.coverage, chapters: chaptersOfReading({ analysis, duration, narration }),
    noteEvents: view.played, pedals: analysis.pedals, activity: view.spans,
  };
}

async function sourceContext(kind, ref, title, liveContext) {
  if (ref?.context && typeof ref.context === 'object') return ref.context;
  if (liveContext) return liveContext;
  const key = attachmentKey({ ref });
  switch (kind) {
    case 'youtube':
    case 'tutorial': {
      const current = readCopilotContext('tutorial');
      if (current?.path && (current.path === key || current.path === ref?.path) && current.chords) return current;
      return savedTutorialContext(ref, title);
    }
    case 'session': {
      const session = await readPlayingSession(key);
      return !ref?.fingerprint || ref.fingerprint === sessionFingerprint(session) ? session : null;
    }
    case 'take':
      return Array.isArray(ref?.take?.events) ? ref.take : null;
    case 'studio':
      return readStudioTrack(key, ref?.stem, readCopilotContext('analysis'));
    case 'analysis': {
      const grid = (await readAnalysisGrids(readCopilotContext('analysis'))).find(({ id }) => id === key);
      return grid ? analysisGridContext(grid) : null;
    }
    case 'exercise': {
      const exercise = readCopilotContext('exercise');
      if (exercise && (exercise.id === key || ('exercice:' + exercise.title) === key)) return exercise;
      return consultantExercise(key, title);
    }
    default:
      return null;
  }
}

/** La source reste disponible pour le rejeu ; le texte du relevé est borné pour le modèle. */
export async function resolveAttachmentContext(attachment, liveContext = null) {
  if (attachment?.status !== 'ready') return null;
  const { kind, title, ref } = attachment;
  try {
    const context = await sourceContext(kind, ref, title, liveContext);
    return context ? compactAttachmentContext(kind, title, context) : null;
  } catch {
    return null;
  }
}
