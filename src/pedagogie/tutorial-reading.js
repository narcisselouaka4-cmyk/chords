import { buildVideoAnalysis, buildAudioOnlyAnalysis } from './video-analysis.js';
import { IMAGE_READING_FAILED, reconcileWithSound } from './sound-reconcile.js';
import { pickSoundWindows, remainingSoundWindows, windowsToSpans } from './sound-sampling.js';
import { explainUnrecognised } from './format-detector.js';
import { crossCheck } from './cross-check.js';
import { normalizeAnalyzerChords } from './audio-fallback.js';
import { normalizeTranscription, alignNarration } from './transcription.js';
import { eventsFromTranscription } from './teacher-notes.js';
import { buildDrawnVideoAnalysis } from './drawn-video-analysis.js';
import { withMeasuredVelocity } from './dynamics.js';
import { READING_REVISION, ROLL_SOUND_READING_REVISION, isCurrentImageReader } from './tutorial-memory.js';
import { cleanTeacherNotes } from './teacher-activity.js';
import { NARRATION_REASON } from './glossary.js';

// [Claude] — 2026-09-25 — Pourquoi l'image n'a pas été lue (Narcisse : « l'application
// ne peut pas analyser l'image, et je ne sais pas pourquoi ») : dit en clair.
// [Claude] — 2026-10-03 — Ces raisons vont dans « Détails techniques » (repliés).
const V2N_REASONS = {
  'model-missing': 'Le modèle qui lit un vrai clavier filmé (V2N) est absent : electron/v2n-deps/v2n_pianovam.safetensors.',
  'model-lfs-pointer': 'Le modèle V2N est un pointeur Git LFS (quelques octets au lieu de 113 Mo).'
    + ' Dans le dossier du projet : « git lfs install » puis « git lfs pull ».',
  'missing-packages': 'Paquets Python manquants pour lire un vrai clavier filmé : {detail}. Commande : « .venv/bin/pip install -r requirements.txt ».',
  'python-missing': 'Python est introuvable ({detail}) : la lecture d\'un vrai clavier filmé est impossible.',
  'dependency-missing': 'Paquets Python manquants pour lire un vrai clavier filmé{detail}. Commande : « .venv/bin/pip install -r requirements.txt ».',
  'invalid-corners': 'La calibration du clavier est incomplète : recliquez les 4 coins.',
  failed: 'La lecture du vrai clavier (V2N) a échoué : {detail}',
};

function v2nReasonText(state) {
  const template = V2N_REASONS[state?.reason] || V2N_REASONS.failed;
  const detail = state?.detail ? String(state.detail).split('\n')[0].slice(0, 160) : 'raison inconnue';
  return template.replace('{detail}', state?.reason === 'dependency-missing' ? (state?.detail ? ` : ${detail}` : '') : detail);
}

// [OpenCode] — 2026-09-07 — V2N : calibration persistante par chemin de vidéo.
const V2N_CORNERS_KEY = 'v2n-corners';

export function getV2nCorners(path) {
  if (!path) return null;
  try {
    const raw = localStorage.getItem(V2N_CORNERS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    const entry = all[path];
    return Array.isArray(entry) && entry.length === 4 ? entry : null;
  } catch {
    return null;
  }
}

export function saveV2nCorners(path, corners) {
  if (!path || !corners) return;
  try {
    const raw = localStorage.getItem(V2N_CORNERS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    all[path] = corners;
    localStorage.setItem(V2N_CORNERS_KEY, JSON.stringify(all));
  } catch { /* silencieux */ }
}

/**
 * Ce que l'écran dit de la lecture du clavier, en clair ; le détail technique est
 * replié (« Détails techniques »). Null s'il n'y a rien à dire.
 * @param {string[]} technical - raisons techniques (format, V2N, outils)
 * @param {{fromSound?: boolean, calibrateHint?: boolean, narration?: object}} what
 * @returns {{message: string, tone: string, details: string}|null}
 */
function readingStatus(technical, { keyboard, fromSound = false, calibrateHint = false, narration } = {}) {
  const parts = [];
  if (fromSound) parts.push(keyboard.kind === 'no-lit-keyboard'
    ? 'Pas de clavier lumineux à l’écran (un clavier graphique dont les touches s’allument). Le relevé s’appuie sur le son.'
    : 'Lecture du clavier lumineux indisponible. Le relevé s’appuie sur le son.');
  if (calibrateHint) parts.push('Si le pianiste joue sur un vrai clavier filmé du dessus : « Calibrer le clavier », puis clique ses 4 coins sur la vidéo.');
  if (narration?.reason === NARRATION_REASON.FAILED || narration?.reason === NARRATION_REASON.DEPENDENCY) {
    parts.push('La parole du pianiste n’a pas pu être transcrite.');
    technical = [...technical, narration.detail?.split('\n')[0] || narration.message];
  }
  if (!parts.length && !technical.length) return null;
  return { message: parts.join(' ') || 'Lecture du clavier incomplète.', tone: 'info', details: technical.join('\n') };
}

/** La disponibilité du clavier lumineux est distincte du relevé au son et du vrai clavier calibré. */
export function keyboardReading({ implemented, reason } = {}) {
  if (implemented) return { readable: true, reason: null, kind: 'lit-keyboard' };
  const unavailable = ['NoFrames', 'NoVideoStream', 'ToolsMissing'];
  const noKeyboard = ['NoStrikeLine', 'NoKeyboardRows', 'NoWhiteGrid', 'NoKeyboardBand', 'NoWhiteZone', 'StaticKeyboardNotFound'];
  // Quand toutes les stratégies échouent, le détecteur rend leurs motifs concaténés.
  const reasons = String(reason || '').split('; ').map((part) => part.replace(/^detect\w+:/, ''));
  const kind = unavailable.includes(reason) ? 'unavailable' : reasons.every((code) => noKeyboard.includes(code)) ? 'no-lit-keyboard' : 'unreliable';
  return { readable: false, reason: reason || null, kind };
}

/** Même relevé pour la vue tutoriel et pour le Copilote, sans dépendance au lecteur vidéo. */
export async function readTutorial({ api, path, duration, signal, report, originalPath = path }) {
  const job = {
    analysis: null,
    comparison: null,
    narrationView: [],
    key: null,
    notesUnavailable: null,
    status: null,
  };
  const checkpoint = () => signal.throwIfAborted();
  const step = (message, state, progress) => { checkpoint(); report({ step: message, state, progress }); };
  const note = (status) => { job.status = status; report({ status }); };
  step('Lecture des images…', 'reading', 0.44);
  // La parole ne dépend pas du résultat de l'image, mais les deux traitements
  // ne doivent plus tourner en même temps : ffmpeg + Whisper faisaient monter
  // le pic mémoire jusqu'à l'OOM sur les tutoriels longs. La promesse reste
  // mémorisée pour ne transcrire qu'une fois, et ne démarre qu'après l'image
  // (ou le repli audio) au moment où le récit est réellement nécessaire.
  let transcriptionPromise = null;
  const transcription = () => {
    checkpoint();
    transcriptionPromise ??= runTranscription(api, path);
    return transcriptionPromise;
  };
  // La transcription du piano est partagée entre les deux parcours du relevé :
  // à recouper la lecture à l'image (sound-reconcile.js : octaves, lacunes, glissandos), et, quand
  // l'image ne donne rien, à fournir les notes. Une seule transcription par relevé.
  let pianoPromise = null;
  const soundNotes = () => {
    checkpoint();
    if (!api?.pedagogie?.transcribePiano) return Promise.resolve({ available: false, reason: 'not-attempted' });
    pianoPromise ??= api.pedagogie.transcribePiano(path).catch((err) => ({ available: false, reason: 'failed', detail: err.message }));
    return pianoPromise;
  };
  // [Claude] — 2026-10-15 — La transcription COMPLÈTE n'est plus lancée d'office : elle coûte ~2,5x la
  // durée de la vidéo sur CPU (« Above All », 19 min : 38 min). Quand l'image se lit bien, quelques
  // extraits suffisent à fixer l'octave et à recouper (sound-sampling.js) ; la transcription complète
  // ne part que si l'image ne donne rien (pianiste filmé de côté : les notes SONT le son).

  // [Claude] — 2026-09-25 — 8 images/s (au lieu de 4) : les notes brèves d'un lick
  // tiennent au moins une image et sont gardées (notes du professeur).
  let result = await api.pedagogie.analyzeVideo(path, { sampleFps: 8 });
  checkpoint();
  job.duration = Number(result?.video?.duration) || duration;
  const technical = [];

  if (!result?.ok) {
    // Outils de lecture absents ou pas de piste image : on le dit, puis le son.
    if (result?.reason === 'ToolsMissing' || result?.reason === 'NoVideoStream') {
      technical.push(result.message || result.reason);
      result = { ok: true, implemented: false, reason: result.reason };
    } else {
      // Le message de l'analyse indique le plafond de durée.
      note(result?.reason === 'VideoTooLong'
        ? { message: result.message || 'Cette vidéo est trop longue pour être analysée.', tone: 'error', details: '' }
        : { message: 'La vidéo n\'a pas pu être lue.', tone: 'error', details: result?.message || '' });
      return job;
    }
  }

  if (result.implemented && !isCurrentImageReader(result)) {
    note({
      message: 'Redémarre complètement l’application pour mettre à jour la lecture des vidéos, puis relance cette analyse.',
      tone: 'error',
      details: 'Le moteur vidéo Electron est encore sur une ancienne version. '
        + 'Recharger seulement la fenêtre ne le met pas à jour. Ce relevé n’a pas été enregistré.',
    });
    return job;
  }

  // [OpenCode] — 2026-09-07 — V2N : si le format B n'est pas reconnu et que
  // l'utilisateur a calibré un clavier réel, tenter la transcription visuelle.
  let v2nResult = null;
  let v2nState = null;
  let calibrateHint = false;
  job.keyboard = keyboardReading(result);
  report({ keyboard: job.keyboard });
  if (!result.implemented && result.reason !== 'ToolsMissing' && result.reason !== 'NoVideoStream') {
    // Pourquoi le clavier dessiné n'a pas été reconnu (format-detector).
    const why = explainUnrecognised(result.reason);
    if (why) technical.push(why);
  }
  if (!result.implemented && api?.pedagogie?.checkV2n && api?.pedagogie?.analyzeVideoVision) {
    v2nState = await api.pedagogie.checkV2n();
    job.v2nState = v2nState;
    checkpoint();
    const corners = getV2nCorners(originalPath);
    if (v2nState?.available && corners) {
      step('Vrai clavier filmé : lecture des touches à l\'image (plusieurs minutes)…', 'reading', 0.48);
      v2nResult = await api.pedagogie.analyzeVideoVision(path, {
        corners,
        onsetThreshold: 0.5,
        frameThreshold: 0.5,
        bottomMargin: 0,
      });
      checkpoint();
      if (!v2nResult?.available) technical.push(v2nReasonText(v2nResult));
    } else if (v2nState?.available) {
      calibrateHint = true;
    } else if (v2nState) {
      technical.push(v2nReasonText(v2nState));
    }
  }

  if (!result.implemented && (!v2nResult || !v2nResult.available)) {
    // L'image n'a rien donné : on le dit, puis on tente le son.
    step(job.keyboard.kind === 'no-lit-keyboard'
      ? 'Pas de clavier lumineux à l’écran. Écoute du son…'
      : 'Lecture du clavier lumineux indisponible. Écoute du son…', 'listening', 0.53);
    const audioSegments = await runAudioFallback(api, path);
    job.key = audioSegments.key ?? null;
    step('Écoute de ce que dit le pianiste…', 'listening', 0.61);
    const narration = normalizeTranscription(await transcription());
    const built = buildAudioOnlyAnalysis({
      reason: result.reason,
      audioSegments: audioSegments.segments,
      key: audioSegments.key,
      narration,
    });
    job.narrationView = alignNarration(narration.segments, built.segments);
    // [Claude] — 2026-09-25 — Pianiste filmé de côté : les notes elles-mêmes,
    // transcrites depuis le son (piano-transcriber.py), si le paquet est là.
    if (api?.pedagogie?.transcribePiano) {
      step('Relevé des notes jouées (au son)…', 'listening', 0.82);
      const piano = await soundNotes();
      checkpoint();
      if (piano?.available && piano.notes?.length) {
        built.noteEvents = eventsFromTranscription(piano.notes);
        built.notesSource = 'son';
        // [Claude] — 2026-10-03 — Sa pédale, entendue au son : le rejeu la reprend.
        built.pedals = (piano.pedals || [])
          .filter((p) => Number.isFinite(p?.onset) && Number.isFinite(p?.offset) && p.offset > p.onset)
          .map((p) => ({ start: p.onset, end: p.offset }));
      } else {
        job.notesUnavailable = piano?.reason === 'dependency-missing'
          ? `transcription des notes au son non installée (${piano.detail || 'piano-transcription-inference'}`
            + ' : « .venv/bin/pip install -r requirements.txt »)'
          : `transcription des notes au son impossible${piano?.detail ? ` : ${String(piano.detail).split('\n')[0]}` : ''}`;
        technical.push(`Notes du pianiste : ${job.notesUnavailable}.`);
      }
    }
    built.readingRevision = READING_REVISION;
    checkpoint();
    job.analysis = built;
    step('Son analysé', 'listening', 0.92);
    note(readingStatus(technical, { keyboard: job.keyboard, fromSound: true, calibrateHint, narration }));
    return job;
  }

  step('Image lue', 'reading', 0.51);
  step('Écoute de ce que dit le pianiste…', 'listening', 0.61);
  const narration = normalizeTranscription(await transcription());

  step('Relevé des accords…', 'listening', 0.67);
  let built;
  if (v2nResult?.available) {
    built = buildVideoAnalysis({
      v2nNotes: v2nResult.notes,
      v2nDuration: v2nResult.duration,
      narration,
    });
    built.noteEvents = eventsFromTranscription(v2nResult.notes);
    built.notesSource = 'image (V2N)';
  } else if (Array.isArray(result.rollNotes)) {
    built = buildVideoAnalysis({
      rollNotes: result.rollNotes, rollDuration: job.duration, geometry: result.geometry, narration,
    });
    built.noteEvents = result.rollNotes;
    built.pedals = [];
    built.rollSpeed = result.rollSpeed;
    built.rollRevision = result.rollRevision;
    built.rollSoundRevision = ROLL_SOUND_READING_REVISION;
    built.imageReaderRevision = result.readerRevision;
    built.notesSource = 'image (barres défilantes)';
  } else {
    // Les harmonies peuvent être regroupées sur un rendu « éclair », mais le
    // rejeu garde les attaques ET les relâchements effectivement vus.
    built = buildDrawnVideoAnalysis({
      samples: result.samples,
      geometry: result.geometry,
      sampleInterval: result.sampleInterval,
      narration,
    });
    built.imageReaderRevision = result.readerRevision;
    built.notesSource = 'image (clavier dessiné)';
    built.fineReading = result.fineReading || null;
  }
  built.readingRevision = READING_REVISION;
  // [Claude] — 2026-10-14 — Le SON recoupe l'image (sound-reconcile.js) : une octave fausse est
  // corrigée, les notes qu'une image brouillée n'a pas vues et celles d'un glissando sont ajoutées.
  // Si le son et l'image ne se recoupent pas (musique de fond…), rien n'est changé.
  if (api.pedagogie?.transcribePiano) {
    const videoDuration = Number(built.stats?.duration) || Number(job.duration) || 0;
    // Les amas du titre ne doivent pas attirer la transcription vers l'intro
    // au détriment du jeu. Même nettoyage que les notes reçues par le Copilote.
    const windows = pickSoundWindows(cleanTeacherNotes(built.noteEvents, { source: built.notesSource }), videoDuration);
    const sampled = windows.length > 0 && !(windows.length === 1 && windows[0].start === 0 && windows[0].duration >= videoDuration - 0.5);
    step(sampled ? `Recoupement des notes avec le son (${windows.length} extraits)…` : 'Recoupement des notes avec le son…', 'listening', 0.72);
    const piano = sampled
      ? await api.pedagogie.transcribePiano(path, { windows }).catch((err) => ({ available: false, reason: 'failed', detail: err.message }))
      : await soundNotes();
    checkpoint();
    if (piano?.available && piano.notes?.length) {
      const reconcile = (notes, spans) => reconcileWithSound(built.noteEvents, notes, {
        spans,
        speech: (narration?.segments || []).map((p) => ({ start: Number(p.start), end: Number(p.end) })),
        imageIsAuthority: Array.isArray(result.rollNotes),
        refineDurations: built.source === 'video' && !Array.isArray(result.rollNotes),
        refineTiming: built.source === 'video' && !Array.isArray(result.rollNotes),
        refineLinks: built.source === 'video' && !Array.isArray(result.rollNotes),
      });
      let merged = reconcile(piano.notes, sampled ? windowsToSpans(windows) : null);
      if (sampled && Array.isArray(result.rollNotes) && merged.report.reliable
        && !merged.report.reason && merged.report.performanceAlignment == null) {
        const remaining = remainingSoundWindows(windows, videoDuration);
        if (remaining.length) {
          step('Vérification des nuances sur les autres passages…', 'listening', 0.77);
          const rest = await api.pedagogie.transcribePiano(path, { windows: remaining }).catch(() => null);
          checkpoint();
          if (rest?.available && rest.notes?.length) {
            const spans = windowsToSpans([...windows, ...remaining].sort((a, b) => a.start - b.start));
            const complete = reconcile([...piano.notes, ...rest.notes], spans);
            if (complete.report.reliable && !complete.report.reason
              && complete.report.velocityMeasured >= merged.report.velocityMeasured) merged = complete;
          }
        }
      }
      built.soundCheck = merged.report;
      const unobservedPiano = !built.noteEvents.length && !narration.segments?.length
        && merged.report.soundNotes >= 24;
      if (merged.report.reason === 'sparse-image' || unobservedPiano) {
        merged.report.reason = 'sparse-image';
        job.notesUnavailable = IMAGE_READING_FAILED;
        job.keyboard = keyboardReading({ implemented: false, reason: 'sparse-image' });
        job.analysis = { ...buildVideoAnalysis({ geometry: result.geometry, narration, rollDuration: job.duration }),
          source: built.source, format: built.format, notesSource: built.notesSource, imageReaderRevision: built.imageReaderRevision,
          rollRevision: built.rollRevision, rollSoundRevision: built.rollSoundRevision,
          readingRevision: READING_REVISION, soundCheck: merged.report, noteEvents: [], pedals: [] };
        report({ keyboard: job.keyboard });
        note({ message: IMAGE_READING_FAILED, tone: 'info',
          details: `${merged.report.studied} notes vues, ${merged.report.soundNotes} notes entendues sur les mêmes plages.` });
        return job;
      }
      if (merged.report.reliable) {
        built.noteEvents = merged.notes;
        // Sa pédale, entendue au son : le rejeu la reprend (l'image ne la voit pas). Par extraits, elle
        // n'est connue que par morceaux : on ne la garde pas (pédale d'harmonie, partout pareille).
        if (!sampled && !built.pedals?.length) {
          built.pedals = (piano.pedals || [])
            .filter((p) => Number.isFinite(p?.onset) && Number.isFinite(p?.offset) && p.offset > p.onset)
            .map((p) => ({ start: p.onset, end: p.offset }));
        }
      }
    } else {
      // [Claude] — 2026-11-01 — La raison est gardée et dite (modèle non téléchargé, torch…) : avant,
      // un échec de la transcription se résumait à « le son n'a pas pu être transcrit ».
      built.soundCheck = {
        reliable: false,
        reason: piano?.reason === 'dependency-missing' ? 'not-installed' : 'no-sound',
        detail: piano?.detail ? String(piano.detail).split('\n')[0].slice(0, 300) : null,
      };
    }
  }
  // [Claude] — 2026-10-09 — La force de chaque attaque, mesurée au son de la vidéo (l'image ne
  // la montre pas) : src/pedagogie/dynamics.js. Enregistrée avec les notes : le rejeu du
  // Copilote nuance ses accords comme le prof. Sans son lisible, les règles de pianiste seules.
  if (api.pedagogie?.loudness && built.noteEvents?.length) {
    step('Force des attaques (au son)…', 'listening', 0.81);
    const loud = await api.pedagogie.loudness(path).catch(() => null);
    checkpoint();
    if (loud?.ok) built.noteEvents = withMeasuredVelocity(built.noteEvents, loud, {
      offset: built.soundCheck?.performanceAlignment ?? 0,
    });
  }
  job.narrationView = alignNarration(narration.segments, built.segments);

  // Recoupement : le son est une seconde lecture indépendante de la même
  // vidéo. Un désaccord est consigné, jamais arbitré.
  step('Recoupement avec le son…', 'listening', 0.88);
  const audio = await runAudioFallback(api, path).catch(() => null);
  checkpoint();
  job.key = audio?.key ?? null;
  if (audio?.segments?.length) {
    job.comparison = crossCheck({
      video: built.segments
        .filter((s) => s.chord.resolved)
        .map((s) => ({ start: s.start, end: s.end, label: s.chord.label })),
      audio: audio.segments,
      step: 0.5,
    });
  }
  job.analysis = built;
  step('Son recoupé', 'listening', 0.92);
  const status = readingStatus(technical, { calibrateHint, narration });
  if (status) note(status);
  return job;
}

/**
 * Repli audio : réutilise le pipeline d'analyse d'accords déjà en place
 * (`analyzer:process-file`), en mode `posthoc_discriminator`, plutôt que d'en
 * écrire un second. C'est le même moteur que l'onglet Analyse.
 *
 * La traduction des champs vit dans `src/pedagogie/audio-fallback.js` : elle
 * lisait `start` / `end` là où le moteur écrit `startTime` / `endTime`, et
 * vidait donc la grille en silence. Voir l'en-tête de ce module.
 */
async function runAudioFallback(api, originalPath) {
  if (!api?.analyzer?.processFile) return { segments: [], key: null };
  const result = await api.analyzer.processFile(originalPath, {
    analyzeBass: false,
    observationMode: 'posthoc_discriminator',
  });
  return { segments: normalizeAnalyzerChords(result), key: result?.key ?? null };
}

/**
 * Transcription de la bande son par le modèle local (faster-whisper).
 *
 * Ne lève jamais : une panne de transcription ne doit pas emporter le relevé
 * d'accords, qui est le cœur de l'écran. Elle devient un état d'indisponibilité,
 * traduit en message par transcription.js.
 */
async function runTranscription(api, originalPath) {
  // Pas d'IPC du tout (environnement de test, preload ancien) : on ne prétend
  // pas que la vidéo est muette, on dit que rien n'a été écouté.
  if (!api?.pedagogie?.transcribeVideo) return { available: false, reason: 'not-attempted' };
  try {
    return await api.pedagogie.transcribeVideo(originalPath, {});
  } catch (err) {
    console.warn('[Pedagogie] transcription échouée :', err);
    return { available: false, reason: 'failed', detail: err.message };
  }
}
