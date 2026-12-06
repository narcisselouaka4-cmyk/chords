// [Claude] — 2026-09-05 — Pédagogie IA : assemblage d'une analyse vidéo.
//
// Réunit les briques : lecture des touches → segments → accords → concepts.
// Le module reste PUR : il ne reçoit que des relevés déjà faits (un relevé par
// instant), jamais des images ni un chemin de fichier. C'est ce qui permet à
// l'extraction d'images de vivre dans le processus principal Electron, en flux,
// sans que la mémoire enfle — et à cet assemblage d'être testé en Node.

import { groupSegments } from './note-grouping.js';
import { labelSegments, mergeSameLabel } from './chord-labeling.js';
import { collectConcepts, collectMissing, narrationNotAttemptedState } from './glossary.js';
import { FORMATS } from './format-detector.js';

// V2N et le piano-roll livrent des intervalles. La grille d’accords les
// échantillonne à la même cadence sans modifier le relevé des attaques.
const NOTE_GRID_FPS = 25;

/**
 * Construit l'analyse d'une vidéo au Format B.
 *
 * @param {object} params
 * @param {{t: number, keys: {midi: number, hand: string}[]}[]} params.samples
 * @param {object} params.geometry
 * @param {number} params.sampleInterval - pas entre deux relevés, en secondes
 * @param {string} [params.key] - tonalité, si une autre source la connaît
 * @param {object} [params.narration] - état de narration déjà construit
 *        (voir transcription.js). C'est lui qui fait foi quand il est fourni.
 * @param {boolean} [params.hasNarration] - raccourci historique : « il y a de
 *        la parole », sans le texte. Conservé pour ne pas casser un appelant.
 * @param {object} [params.options]
 * @returns {object}
 */
export function buildVideoAnalysis(params) {
  const { samples, geometry, sampleInterval, v2nNotes, v2nDuration, rollNotes, rollDuration } = params;
  const options = params.options || {};

  // Le clavier surligné livre déjà des échantillons. V2N et les barres
  // défilantes livrent chacun des intervalles à échantillonner.
  let sourceSamples = samples || [];
  let sourceInterval = sampleInterval;
  let sourceGeometry = geometry;
  let sourceFormat = FORMATS.PIANO_ROLL;
  if (Array.isArray(v2nNotes) && v2nNotes.length > 0) {
    sourceSamples = notesToSamples(v2nNotes, v2nDuration);
    sourceInterval = 1 / NOTE_GRID_FPS;
    sourceGeometry = { lowestMidi: 21, highestMidi: 108, anchorIsHeuristic: true };
    sourceFormat = FORMATS.V2N;
  }

  if (Array.isArray(rollNotes)) {
    sourceSamples = notesToSamples(rollNotes, rollDuration);
    sourceInterval = 1 / NOTE_GRID_FPS;
  }

  // [Claude] — 2026-10-14 — Une grille déjà faite (rendu « éclair », flash-notes.js) remplace le
  // regroupement image par image, qui ne trouvait pas d'accord dans des touches allumées 0,2 s.
  const segments = Array.isArray(params.segments) ? params.segments : mergeSameLabel(
    labelSegments(
      groupSegments(sourceSamples || [], { ...options, sampleInterval: sourceInterval }),
      options,
    ),
  );

  const concepts = collectConcepts(segments, { key: params.key });
  const missingConcepts = collectMissing(concepts);

  // Ce qui n'a pas pu être résolu est compté et montré, pas passé sous silence.
  const unresolved = segments.filter((s) => !s.chord.resolved);
  const thirdless = segments.filter((s) => s.chord.resolved && s.chord.thirdMissing);

  return {
    source: Array.isArray(v2nNotes) && v2nNotes.length > 0 ? 'v2n' : 'video',
    format: sourceFormat,
    segments,
    concepts,
    missingConcepts,
    narration: resolveNarration(params),
    keyboard: {
      lowestMidi: sourceGeometry?.lowestMidi ?? null,
      highestMidi: sourceGeometry?.highestMidi ?? null,
      // Rappel porté jusqu'à l'affichage : l'octave affichée est une hypothèse.
      // Elle ne change AUCUN nom d'accord — seulement la hauteur à laquelle les
      // touches s'allument sur le clavier virtuel.
      anchorIsHeuristic: sourceGeometry?.anchorIsHeuristic ?? null,
    },
    stats: {
      sampleCount: (sourceSamples || []).length,
      segmentCount: segments.length,
      unresolvedCount: unresolved.length,
      thirdlessCount: thirdless.length,
      duration: Number.isFinite(rollDuration) ? rollDuration : sourceSamples && sourceSamples.length
        ? sourceSamples[sourceSamples.length - 1].t + sourceInterval
        : (Number.isFinite(v2nDuration) ? v2nDuration : 0),
    },
    notes: buildNotes({ unresolved, thirdless, missingConcepts, geometry: sourceGeometry }),
  };
}

/**
 * Convertit les note events V2N en échantillons compatibles note-grouping.js.
 *
 * @param {{midi: number, onset: number, offset: number}[]} notes
 * @param {number} duration
 * @returns {{t: number, keys: {midi: number}[]}[]}
 */
function notesToSamples(notes, duration) {
  const totalFrames = Math.max(1, Math.ceil((duration || 0) * NOTE_GRID_FPS));
  const active = Array.from({ length: totalFrames }, () => new Set());
  for (const n of notes) {
    const start = n.onset ?? n.start;
    const end = n.offset ?? n.end;
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(n.midi)) continue;
    const from = Math.max(0, Math.floor(start * NOTE_GRID_FPS));
    const to = Math.min(totalFrames, Math.ceil(end * NOTE_GRID_FPS));
    for (let f = from; f < to; f++) active[f].add(Math.round(n.midi));
  }
  return active.map((set, i) => ({
    t: i / NOTE_GRID_FPS,
    keys: [...set].sort((a, b) => a - b).map((midi) => ({ midi })),
  }));
}

/**
 * Analyse d'une vidéo dont l'image n'a rien donné : le résultat vient du son.
 *
 * Elle existe pour que l'écran ait toujours quelque chose d'honnête à montrer.
 * Le pire cas de la taxonomie — clavier réel, aucune couleur, aucun texte — est
 * confirmé réel et dans le périmètre : il ne doit pas produire un écran vide.
 *
 * @param {object} params
 * @param {string} params.reason - motif d'échec de la cascade
 * @param {{start: number, end: number, label: string}[]} [params.audioSegments]
 * @param {string} [params.key]
 * @param {object} [params.narration] - état de narration déjà construit
 * @returns {object}
 */
export function buildAudioOnlyAnalysis(params) {
  const audioSegments = (params.audioSegments || []).map((s) => ({
    start: s.start,
    end: s.end,
    duration: s.end - s.start,
    midis: [],
    chord: {
      resolved: Boolean(s.label),
      label: s.label ?? null,
      symbol: null,
      thirdMissing: false,
      noteNames: [],
      note: null,
    },
  }));

  const concepts = collectConcepts(audioSegments, { key: params.key });

  return {
    source: 'audio',
    format: FORMATS.UNRECOGNISED,
    segments: audioSegments,
    concepts,
    missingConcepts: collectMissing(concepts),
    narration: resolveNarration(params),
    keyboard: { lowestMidi: null, highestMidi: null, anchorIsHeuristic: null },
    stats: {
      sampleCount: 0,
      segmentCount: audioSegments.length,
      unresolvedCount: audioSegments.filter((s) => !s.chord.resolved).length,
      thirdlessCount: 0,
      duration: audioSegments.length ? audioSegments[audioSegments.length - 1].end : 0,
    },
    // [Refonte Phase 1, 06/09] — Le panneau « Ce que l'application ne garantit
    // pas » est DÉDUPLIQUÉ : la provenance du relevé (image illisible → relevé
    // au son) est déjà le badge affiché en haut de l'écran par renderFormat().
    // explainUnrecognised(params.reason) — le motif précis pour lequel l'image
    // n'a rien donné — y est également rendu. Ces deux textes ne sont donc plus
    // répétés ici : le panneau ne garde que ce qui n'est dit nulle part
    // ailleurs. La raison brute reste dans `reason` pour tout usage futur.
    notes: [],
    reason: params.reason ?? null,
  };
}

/**
 * Quel état de narration porter dans l'analyse.
 *
 * L'ORDRE COMPTE, et c'est le point qui manquait jusqu'ici. `hasNarration`
 * n'était jamais transmis par l'appelant : le champ retombait donc
 * systématiquement sur « cette source ne comporte pas de commentaire parlé »,
 * y compris sur un tutoriel où quelqu'un parle du début à la fin. Rien
 * n'écoutait la bande son ; le message affirmait pourtant un fait sur elle.
 *
 * Désormais : un état construit par transcription.js fait foi — il porte la
 * raison exacte. À défaut, on ne prétend rien sur le contenu : on dit que rien
 * n'a été écouté.
 *
 * @param {object} params
 * @returns {object}
 */
function resolveNarration(params) {
  if (params?.narration && typeof params.narration === 'object') return params.narration;
  if (params?.hasNarration) return { available: true };
  return narrationNotAttemptedState();
}

function buildNotes({ unresolved, thirdless, missingConcepts, geometry }) {
  const notes = [];
  if (geometry?.anchorIsHeuristic) {
    notes.push({
      kind: 'octave',
      text: 'L\'octave affichée est déduite de la taille du clavier, pas lue à l\'écran. '
        + 'Elle ne change aucun nom d\'accord — seulement la hauteur des touches allumées.',
    });
  }
  if (thirdless.length > 0) {
    notes.push({
      kind: 'third',
      text: `${thirdless.length} passage${thirdless.length > 1 ? 's' : ''} sans tierce jouée : `
        + 'l\'accord y est affiché en quinte à vide, tel qu\'il est à l\'écran, plutôt que '
        + 'complété depuis la tonalité.',
    });
  }
  if (unresolved.length > 0) {
    const plural = unresolved.length > 1;
    notes.push({
      kind: 'unresolved',
      text: `${unresolved.length} passage${plural ? 's' : ''} n'${plural ? 'ont' : 'a'} pas pu être `
        + `nommé${plural ? 's' : ''} : les notes lues n'y forment pas un accord connu. `
        + 'Elles sont montrées telles quelles.',
    });
  }
  if (missingConcepts.length > 0) {
    const plural = missingConcepts.length > 1;
    notes.push({
      kind: 'glossary-debt',
      text: `${missingConcepts.length} concept${plural ? 's' : ''} rencontré${plural ? 's' : ''} `
        + `sans fiche au glossaire : ${missingConcepts.join(', ')}. `
        + "Rien n'a été improvisé pour combler le vide.",
    });
  }
  return notes;
}
