import { measuredTutorialPedals } from '../pedagogie/pedal-choice.js';
// TEMPORAIRE (Narcisse, 22/11) : outil de superposition, à retirer.
import { bindDevSuperposition } from '../pedagogie/dev-superposition.js';
import { bindMediaSource, nowPlaying, goToPlayback } from '../audio/now-playing.js';
// [Claude] — 2026-09-06 — Pédagogie IA : contrôleur d'écran.
//
// Orchestration seule. Aucune décision musicale n'est prise ici : la lecture de
// l'image, le découpage en segments, le nommage des accords et le glossaire
// vivent dans src/pedagogie/*, qui est pur et testé. Ce fichier appelle l'IPC,
// assemble le résultat et l'affiche.
//
// Ce que l'écran doit rendre visible, et pas seulement calculer :
//   - le format reconnu, ou la raison pour laquelle l'image n'a rien donné ;
//   - d'où vient chaque accord (image ou son) ;
//   - ce qui n'est pas garanti (octave heuristique, tierces non jouées,
//     passages non résolus, concepts sans fiche).
//
// [Refonte Phase 1, 2026-09-06 — retour d'usage de Narcisse]
//   - Bibliothèque PROPRE : des .mp4 lus dans un dossier choisi par
//     l'utilisateur, indépendante du magasin Studio. Un tutoriel EST son
//     fichier, à son emplacement réel (tutorial-library.js).
//   - La vidéo importée est la FENÊTRE PRINCIPALE : un <video controls> natif
//     avec le son, monté depuis un blob (même technique que le Studio, mais
//     un seul élément : pas de stems ici, la complexité à deux éléments du
//     Studio serait de la sur-ingénierie pour ce sous-onglet).
//
// [Claude] — 2026-10-03 — Refonte avec Narcisse. Le besoin : « la clarté des
// professeurs sur YouTube : parfois je ne comprends pas tout ce que dit le pianiste
// (langue, explications floues) ; Pédagogie IA doit m'aider à comprendre les
// concepts de la vidéo pour les appliquer à mon jeu ». Sa réponse : « pourquoi ne pas
// intégrer directement Copilot IA au sein de Pédagogie IA ? ».
//   - La vidéo du prof à gauche, le Copilote à droite : la conversation est celle du
//     Copilote (copilot-tab.js), déplacée ici quand la vue s'ouvre (copilot-dock.js).
//   - Le Copilote sait où en est la vidéo : « ici », « ce qu'il vient de faire » = le
//     passage affiché en haut du panneau (tutorial-moment.js), les 20 dernières
//     secondes par défaut, ou la boucle A-B. Écrire au Copilote met la vidéo en pause ;
//     les moments qu'il cite placent la vidéo (évènement « pedagogie-seek »).
//   - Retirés à sa demande : le « Résumé du cours » (« trop court »), les fiches du
//     glossaire, la question « Tutoriel ou Cover ? », la transcription affichée
//     (« souvent mal traduite » : la parole reste un indice pour le Copilote, jamais
//     montrée). Les messages techniques (V2N, pip, git lfs) sont repliés dans
//     « Détails techniques ».
//   - Lot 5 : le relevé de chaque tuto est gardé (tutorial-memory.js) : rouvrir un tuto
//     déjà lu est instantané (« Lire » lance la vidéo, « Refaire le relevé » relit tout).
//     L'accueil montre les tutos en cartes : vignette (ffmpeg, « pedagogie:thumbnail » ;
//     à défaut, une image prise pendant la lecture), durée, « Déjà lu ».
//
// [Claude] — 2026-10-03 — Retours de Narcisse après la refonte :
//   - « Une fois qu'on a choisi un tutoriel, on n'a pas d'option qui permette d'en
//     changer » : « ← Mes tutoriels » ramène aux cartes (le tiroir est retiré).
//   - Un relevé est un TRAVAIL rangé à part (tutorial-jobs.js) : il continue si l'on revient aux
//     cartes ou si l'on ouvre un autre tuto, ses résultats sont gardés sous SON tuto et ne
//     s'affichent que si ce tuto est ouvert. Un seul relevé tourne à la fois.

import { bindTutorialCopilotRail } from './components/tutorial-copilot-rail.js';
import { bindTutorialReplayLink } from './components/tutorial-replay-link.js';
import { soundCheckSentence } from '../pedagogie/sound-reconcile.js';
import { busiestWindow } from '../pedagogie/sound-sampling.js';
import { appConfirm } from './components/app-dialog.js';
import { listTutorialFiles, copyTutorialIntoFolder, tutorialDisplayName, isMp4Name, libraryFolder, deleteTutorialFile } from '../pedagogie/tutorial-library.js';
import { getTutorialFolder, saveTutorialFolder, legacyBannerDismissed, dismissLegacyBanner } from '../pedagogie/tutorial-folder-pref.js';
import { compactTimeline, passageExample } from '../pedagogie/teacher-notes.js';
import { getAIConfig, callChatCompletions } from '../ai/openai-config.js';
import { registerCopilotContext } from '../pedagogie/copilot-context.js';
import { dockCopilot, undockCopilot } from '../pedagogie/copilot-dock.js';
import { momentContext, passageWindow, clock } from '../pedagogie/tutorial-moment.js';
import { FOLLOW_SECONDS, MAX_PASSAGE_SECONDS, setRangeBound } from '../pedagogie/passage-range.js';
import { createPassageTimeline } from './components/passage-timeline.js';
import { DEFAULT_SHARE, shareAt, isWide, toggledShare, shareForKey, storedShare, clampShare } from '../pedagogie/copilot-width.js';
import { cardDuration } from '../pedagogie/tutorial-memory.js';
import { activeJob, cancel, confirmTutorial, enqueueTutorial, getTutorialMemory, jobOf, listGalleryTutorials,
  locateGalleryTutorial, pendingJobForPath, pendingTutorials, resumePendingTutorials, subscribe } from '../pedagogie/tutorial-jobs.js';
import { MAX_TUTORIAL_SECONDS, TUTORIAL_LIMIT_MESSAGE, tutorialEstimate } from '../pedagogie/tutorial-duration.js';
import { coverageText, remainingRanges, selectedTutorialSeconds } from '../pedagogie/tutorial-chunks.js';
import { formatTutorialRangeTime, parseTutorialRange } from '../pedagogie/tutorial-clock.js';
import { isLongTutorialContext } from '../pedagogie/tutorial-prompt-evidence.js';
import { getV2nCorners, saveV2nCorners } from '../pedagogie/tutorial-reading.js';
import { teacherActivity, chordsWhilePlaying, activitySummary, isPlaying, ACTIVITY, withoutReadingArtifacts } from '../pedagogie/teacher-activity.js';
import { songStructure, harmonicTokens, structureKey, keyCoverage } from '../pedagogie/song-structure.js';
import { readSpokenTheory, spokenKeyFor, keyText as spokenKeyText } from '../pedagogie/spoken-theory.js';
import { createSpeedMenu, setSpeedMenuValue, clampSpeed } from './components/speed-menu.js';
import { createMetronomeMenu, setMetronomeMenuState, flashMetronomeBeat, triggerMetronomeDetect, clampBpm } from './components/metronome-menu.js';
import { createMetronome } from '../audio/metronome.js';
import { estimateTempo } from '../pedagogie/tempo-estimate.js';
import { getAudioContext, getAudioLatency } from '../audio/simple-synth.js';
import { bindTutorialVideoZoom } from './components/tutorial-video-zoom.js';

const els = {};
// La vue sélectionne un chemin. La file reconnaît le contenu et retrouve son relevé.
let tutorials = [];
let gallery = [];
let galleryRefresh = 0;
const galleryAdds = new Set();
const locatingTutorials = new Set();
const GALLERY_REMOVED_KEY = 'pjc-tutorial-gallery-removed';
let removedTutorials = [];
let galleryUndoTimer;
let selectedPath = null;
// La vidéo est prête à lire (contrôles du lecteur) : une fois le tuto analysé.
// [Claude] — 2026-10-03 — Avant, elle démarrait avec « Lire ce tutoriel », pendant le relevé.
let playbackStarted = false;
// [Claude] — 2026-10-03 — Durée la plus longue qu'on analyse (Narcisse : « il faut absolument
// qu'on impose une durée maximale de vidéo traitée ») : 30 min, le plafond de
// pedagogie:analyze-video, dit dès l'import.
// Dernière analyse qui n'a pas abouti : son tuto et la raison.
let lastFailure = null;
// Le compteur de temps écoulé de l'écran d'attente.
let readingTicker = null;
/** Le tuto ouvert fait l'objet d'un travail en cours ou en attente. */
const isReadingHere = () => Boolean(selectedPath && pendingJobForPath(selectedPath));
let analysis = null;
let comparison = null;
// Passages parlés rapprochés des accords (voir transcription.js) : jamais affichés,
// ils servent d'indice au Copilote.
let narrationView = [];
let detectedKey = null;
// [Claude] — 2026-09-25 — État de V2N (disponible, sinon pourquoi) et raison pour
// laquelle les notes du professeur manquent, s'il en manque.
let v2nState = null;
let notesUnavailable = null;
// Lecteur vidéo blob : une seule URL vivante à la fois.
let tutorialTransport = null;
let detachVideoPlayback = null;
let videoMount = null;
// TEMPORAIRE (Narcisse, 22/11) : outil de superposition, à retirer.
let devSuperposition = null;
let copilotRail = null;
let videoBlobUrl = null;
let videoPlaybackId = null;
let choosingAnalysisRegion = false;
let manualDraft = null;
const manualRanges = [];
const chosenChapters = new Set();
const NO_CHAPTERS = Object.freeze([]);
let videoZoom = null;
// Chemin dont l'URL blob courante est issue : suivre la sélection, pas seulement
// la première apparition du lecteur.
let mountedVideoPath = null;
// [Claude] — 2026-10-03 — La vue Pédagogie est affichée : la conversation du Copilote
// y est alors amarrée.
let viewActive = false;
// Tutoriel déjà annoncé au Copilote (sa bascule en mode tutoriel n'est pas relancée à
// chaque rendu ; remis à zéro à chaque ouverture de la vue).
let announcedPath = null;
// [Claude] — 2026-10-03 — La plage dont on parle au Copilote, choisie avec les listes Début /
// Fin (passage-range.js, 10 min au plus) ; null : elle suit la vidéo (les 30 dernières
// secondes). `looping` : la vidéo tourne sur la plage (l'ancienne boucle A-B).
let passage = null;
let looping = false;
// Ce que la barre dit après un réglage (« la fin a suivi »), et la vidéo pour laquelle ses
// listes ont été construites.
// [Claude] — 2026-10-16 — La barre du passage (components/passage-timeline.js). Le « Guide du tuto »
// est retiré : le panneau de droite ne contient plus que le Copilote (Narcisse : « je ne vois aucune
// plus-value au guide du tuto […] on gardera simplement le copilote, et puis basta »).
let timeline = null;
const TIP_KEY = 'pjc.pedagogie.timeline-tip';
// La frise des accords, repliée par défaut (choix retenu dans le navigateur).
// [Claude] — 2026-10-03 — La part du Copilote dans la largeur (poignée, « Agrandir »), retenue.
const COPILOT_WIDTH_KEY = 'pedagogie-copilot-width';
let copilotShare = DEFAULT_SHARE;
// [Claude] — 2026-10-03 — Lot 5 : mémoire des tutos (créée au premier besoin), fiches de
// l'accueil (vignette, durée, « lu »), date du relevé rouvert depuis la mémoire.
let memory = null;
let cards = {};
let restoredAt = null;
let currentReading = null;
// Dernier message affiché sous la vidéo : gardé avec le relevé.
let lastStatus = null;
// Vignettes déjà demandées pendant cette session (une seule tentative par tuto).
const thumbTried = new Set();
// [Claude] — 2026-10-03 — Lot 6 : vitesse de la vidéo (gardée d'un tuto à l'autre).
// [Claude] — 2026-10-04 — De 0,25× à 2×, par pas de 0,05 (Narcisse : « une plus large plage de
// choix »), dans le réglage commun ui/components/speed-menu.js.
let speed = 1;
let speedMenu = null;
// [Claude] — 2026-10-14 — Le métronome (src/audio/metronome.js, components/metronome-menu.js). Réglages
// gardés PAR TUTORIEL (tempo, mesure, place du « 1 », suivre la vidéo) ; le volume est commun.
const METRONOME_KEY = 'pjc.pedagogie.metronome';
let metronome = null;
let metronomeMenu = null;
let metronomeSettings = { bpm: 100, beatsPerBar: 4, follow: false, volume: 0.7, offset: 0, anchored: false };
const metronomeSearched = new Set();   // tutos dont le tempo a déjà été cherché à l'ouverture du panneau
const loudnessCache = new Map();       // chemin → niveau sonore (dB / 10 ms), pour ne le demander qu'une fois

// ---------------------------------------------------------------------------
// Utilitaires
// ---------------------------------------------------------------------------

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== null && value !== undefined) {
      node.setAttribute(key, value);
    }
  }
  for (const child of children) if (child) node.appendChild(child);
  return node;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/**
 * Message sous la vidéo, en clair. [Claude] — 2026-10-03 — Le détail technique (V2N,
 * pip, git lfs, ffmpeg) n'est plus montré d'office : il est replié dans « Détails
 * techniques ».
 */
function setStatus(message, tone = 'info', details = '') {
  lastStatus = message ? { message, tone, details: String(details || '') } : null;
  if (!els.status) return;
  els.status.textContent = '';
  els.status.dataset.tone = tone;
  els.status.style.display = message ? '' : 'none';
  if (!message) return;
  els.status.appendChild(el('p', { text: message }));
  const extra = String(details || '').trim();
  if (extra) {
    els.status.appendChild(el('details', { className: 'pedagogie-status-details' }, [
      el('summary', { text: 'Détails techniques' }),
      el('p', { text: extra }),
    ]));
  }
}

// ---------------------------------------------------------------------------
// Bibliothèque de tutoriels — dossier propre, .mp4 uniquement
// ---------------------------------------------------------------------------

// [Claude] — 2026-10-13 — Plus de dossier à choisir : la bibliothèque est celle de Pédagogie IA
// (~/PianoJazzChords/Pedagogie/bibliotheque), au même titre que celles de l'Analyse et du Studio.
let libraryDir = null;
async function getLibraryDir() {
  if (!libraryDir) libraryDir = await libraryFolder();
  return libraryDir;
}

/** L'ancien dossier de tutoriels, s'il en avait été choisi un (réglage d'avant la bibliothèque). */
function legacyFolder() {
  return getTutorialFolder(typeof localStorage !== 'undefined' ? localStorage : null);
}

/** Le titre d'un tuto : le nom que Narcisse lui a donné, sinon son nom de fichier. */
function tutorialTitle(path) {
  const listed = gallery.find((item) => item.path === path && !item.missing)?.card;
  const given = cards[path]?.name || listed?.name || listed?.title || cards[path]?.title;
  if (typeof given === 'string' && given.trim()) return given.trim();
  return tutorialDisplayName(String(path || '').split('/').pop() || String(path || ''));
}

// Les vidéos de l'ancien dossier, à reprendre dans la bibliothèque : { folder, files } ou null.
let legacy = null;
let legacyProblem = null;
let locatingLegacy = false;
let legacyDismissed = false;

/**
 * Les tutos de la bibliothèque, en cartes sur l'accueil et dans le tiroir « Bibliothèque ».
 * [Claude] — 2026-10-03 — Le tiroir « Mes tutoriels » et sa liste étaient retirés : les cartes sont
 * la bibliothèque, et « ← Mes tutoriels » y ramène. [Claude] — 2026-10-13 — Le tiroir revient,
 * « Bibliothèque », comme dans Sessions MIDI : recherche, renommer, supprimer.
 */
async function refreshTutorials() {
  const refresh = ++galleryRefresh;
  // Les fiches (« Déjà lu », vignettes, noms) avant les cartes.
  await getMemory();
  const dir = await getLibraryDir();
  const result = dir && await listTutorialFiles(dir);
  if (refresh !== galleryRefresh) return;
  if (!dir) {
    tutorials = [];
    libraryProblem = 'La bibliothèque n\'est pas disponible dans cet environnement.';
  } else {
    tutorials = result.files;
    libraryProblem = result.ok ? null : 'La bibliothèque n\'a pas pu être lue (accès refusé ou système de fichiers indisponible).';
  }
  await detectLegacy(dir);
  if (refresh !== galleryRefresh) return;
  const listed = await listGalleryTutorials(tutorials);
  if (refresh !== galleryRefresh) return;
  gallery = listed;
  renderHomeGrid();
}
// La bibliothèque n'a pas pu être lue : l'accueil le dit.
let libraryProblem = null;

/** Des vidéos dans l'ancien dossier configuré, pas encore dans la bibliothèque ? */
async function detectLegacy(dir) {
  legacy = null;
  legacyProblem = null;
  const folder = legacyFolder();
  if (!folder || !dir || folder.replace(/\/+$/, '') === dir.replace(/\/+$/, '')) return;
  const result = await listTutorialFiles(folder);
  if (!result.ok) {
    legacyProblem = { folder, reason: result.reason };
    return;
  }
  const known = new Set(tutorials.map((t) => t.name.toLowerCase()));
  const files = result.files.filter((f) => !known.has(f.name.toLowerCase()));
  if (files.length) legacy = { folder, files };
}

/** « Reprendre mes N vidéos de l'ancien dossier » : un clic, sur l'accueil. */
function renderLegacyHint() {
  if (!els.legacyHint) return;
  els.legacyHint.innerHTML = '';
  if (els.galleryOptions) {
    els.galleryOptions.hidden = true;
    if (!legacyProblem) els.galleryOptions.open = false;
  }
  if (legacyProblem) {
    const recover = el('button', {
      className: 'pedagogie-folder-btn',
      type: 'button',
      text: locatingLegacy ? 'Sélection en cours…' : 'Retrouver le dossier',
      disabled: locatingLegacy ? '' : null,
      title: legacyProblem.folder,
      onClick: locateLegacyFolder,
    });
    if (legacyDismissed || legacyBannerDismissed(globalThis.localStorage)) {
      if (els.galleryOptions) {
        els.galleryOptions.hidden = false;
        els.galleryOptionsMenu.replaceChildren(recover);
      }
      return;
    }
    els.legacyHint.appendChild(el('p', {
      text: 'Ton ancien dossier de vidéos n’est plus accessible. Tu peux le retrouver pour récupérer tes vidéos.',
    }));
    els.legacyHint.appendChild(recover);
    els.legacyHint.appendChild(el('button', {
      type: 'button', className: 'tr-icon-button pedago-legacy-dismiss', text: '×', 'aria-label': 'Fermer le bandeau',
      onClick: () => {
        legacyDismissed = true;
        dismissLegacyBanner(globalThis.localStorage);
        renderLegacyHint();
        els.galleryOptions?.querySelector('summary')?.focus();
      },
    }));
    return;
  }
  if (!legacy) return;
  els.legacyHint.appendChild(el('button', {
    className: 'pedagogie-folder-btn',
    type: 'button',
    text: `Reprendre mes ${legacy.files.length} vidéo${legacy.files.length > 1 ? 's' : ''} de l'ancien dossier`,
    title: legacy.folder,
    onClick: () => importLegacy(),
  }));
}

/** La boîte native est la seule autorité pour approuver le dossier retrouvé.
 * Une annulation ou un dossier illisible laisse l'ancien réglage intact.
 * Le choix n'importe rien : la reprise des vidéos reste un second clic.
 */
async function locateLegacyFolder() {
  if (locatingLegacy) return;
  const select = window.electronAPI?.pedagogie?.selectTutorialFolder;
  if (!select) {
    importNotice('La sélection du dossier nécessite l’application de bureau.', 'error');
    return;
  }
  locatingLegacy = true;
  renderLegacyHint();
  try {
    const selected = await select();
    if (!selected) return;
    const result = await listTutorialFiles(selected);
    if (!result.ok) {
      importNotice('Ce dossier ne peut pas être lu. Choisis un dossier de vidéos accessible.', 'error');
      return;
    }
    saveTutorialFolder(typeof localStorage !== 'undefined' ? localStorage : null, selected);
    await refreshTutorials();
    if (!legacy) importNotice('Aucune nouvelle vidéo MP4 à récupérer dans ce dossier.', 'info');
  } catch {
    importNotice('Impossible de retrouver le dossier pour le moment. Tu peux réessayer.', 'error');
  } finally {
    locatingLegacy = false;
    renderLegacyHint();
  }
}

/** Copie les vidéos de l'ancien dossier dans la bibliothèque (il n'est pas modifié). */
async function importLegacy() {
  const dir = await getLibraryDir();
  if (!legacy || !dir) return;
  const todo = legacy.files;
  let done = 0;
  let failed = 0;
  for (const file of todo) {
    importNotice(`Reprise de l'ancien dossier… ${done + failed + 1} / ${todo.length}`, 'busy');
    const result = await copyTutorialIntoFolder(file.path, dir);
    if (result.ok) done += 1; else failed += 1;
  }
  // Rien à reprendre une seconde fois : le réglage de l'ancien dossier est oublié.
  if (!failed) saveTutorialFolder(typeof localStorage !== 'undefined' ? localStorage : null, '');
  await refreshTutorials();
  importNotice(failed ? `${done} vidéo${done > 1 ? 's' : ''} reprise${done > 1 ? 's' : ''}, ${failed} n'${failed > 1 ? 'ont' : 'a'} pas pu être copiée${failed > 1 ? 's' : ''}.` : `${done} vidéo${done > 1 ? 's' : ''} reprise${done > 1 ? 's' : ''} dans la bibliothèque.`, failed ? 'error' : 'info');
}

/** Remet l'écran à zéro pour un tuto (ou aucun). Un relevé en cours n'est pas touché. */
function resetTutorialView() {
  resetAnalysisSelection();
  currentReading = null;
  playbackStarted = false;
  analysis = null;
  comparison = null;
  restoredAt = null;
  passage = null;
  looping = false;
  resetNarration();
  setStatus('');
  v2nState = null;
}

function selectTrack(path) {
  if (!path) return;
  restoreGalleryTutorial(path);
  if (path !== selectedPath) {
    resetTutorialPlayback();
    stopMetronome();
    loadMetronomeFor(path);
  }
  selectedPath = path;
  resetTutorialView();
  const pending = pendingJobForPath(path);
  if (pending?.result) applyReading(pending.result);
  mountVideo(path);
  if (!isTooLong(path)) analyzeSelected(false);
  render();
}

/**
 * [Claude] — 2026-10-03 — Où en est un tuto : « ready » (analysé), « reading » (analyse en
 * cours), « waiting » (un autre passe avant), « tooLong » (plus de 2 h), « todo ».
 */
function tutorialStatus(path) {
  if (!path) return 'none';
  const job = pendingJobForPath(path);
  if (job) return job.state === 'queued' ? 'waiting' : (job.state === 'choice' ? 'choice' : 'reading');
  if (path === selectedPath ? Boolean(analysis) : Boolean(cards[path]?.analyzedAt)) return 'ready';
  if (isTooLong(path)) return 'tooLong';
  return 'todo';
}

/** Plus long que ce que Pédagogie IA analyse. */
function isTooLong(path) {
  const known = Number(cards[path]?.duration);
  const playing = path === selectedPath ? Number(els.videoPlayer?.duration) : NaN;
  return (Number.isFinite(known) && known > MAX_TUTORIAL_SECONDS) || (Number.isFinite(playing) && playing > MAX_TUTORIAL_SECONDS);
}

/**
 * [Claude] — 2026-10-03 — « ← Mes tutoriels » : retour aux cartes. La vidéo s'arrête, le
 * Copilote quitte le mode tuto ; un relevé en cours continue et sera gardé sous son tuto.
 */
function closeTutorial() {
  resetTutorialPlayback();
  stopMetronome();
  pauseVideo();
  if (calibrationMode) cancelCalibration();
  selectedPath = null;
  announcedPath = null;
  resetTutorialView();
  destroyVideo();
  render();
  refreshTutorials();
  // Plus de tutoriel : le Copilote quitte le mode tutoriel s'il y était.
  document.dispatchEvent(new CustomEvent('pedagogie-selection-change', { detail: { path: null } }));
}

function resetTutorialPlayback() {
  tutorialTransport?.reset();
  devSuperposition?.reset();
  document.dispatchEvent(new Event('pedagogie-playback-reset'));
}

// ---------------------------------------------------------------------------
// Mémoire des tutos et accueil en cartes (lot 5)
// ---------------------------------------------------------------------------

/** La mémoire des tutos (relevés, fiches), si l'application peut écrire sur le disque. */
async function getMemory() {
  memory = await getTutorialMemory();
  if (memory) cards = await memory.readIndex();
  return memory;
}

/**
 * [Claude] — 2026-10-04 — Le relevé tel qu'on s'en sert : sa grille sans ce que la lecture a
 * pris pour des touches (un bandeau ou l'écran de fin posé sur le clavier ; ses notes le sont
 * à chaque usage, teacherView). Le relevé gardé reste tel qu'il a été lu : un relevé ancien est
 * corrigé sans refaire l'analyse.
 */
function readingInUse(raw) {
  if (!raw) return raw;
  if (raw.coverage) return raw;
  return withoutReadingArtifacts(raw, { source: raw.notesSource || (raw.source === 'audio' ? 'son' : 'image') });
}

/** Complète la fiche d'un tuto (vignette, durée) et redessine sa carte. */
async function updateCard(path, patch) {
  const mem = await getMemory();
  if (!mem || !Object.keys(patch).length) return;
  await mem.updateCard(path, patch);
  cards = await mem.readIndex();
  for (const tut of gallery) if (tut.path === path && !tut.missing) Object.assign(tut.card, patch);
  refreshCard(path);
  renderLibraryDrawer();
}

const CARD_PLACEHOLDER = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>';

const galleryTitle = (tut) => tut.card.name || tut.card.title || tutorialDisplayName(tut.path.split(/[/\\]/).pop());

function saveRemovedTutorials() {
  try { localStorage.setItem(GALLERY_REMOVED_KEY, JSON.stringify(removedTutorials)); }
  catch (_) { /* La galerie reste utilisable quand le stockage est indisponible. */ }
}

function matchesRemovedTutorial(removed, { path, fingerprint, youtubeId }) {
  return Boolean((youtubeId && youtubeId === removed.youtubeId)
    || (fingerprint && fingerprint === removed.fingerprint)
    || (path && path === removed.path && !(fingerprint && removed.fingerprint)));
}

function restoreGalleryTutorial(path, key) {
  const entry = gallery.find((tut) => tut.path === path && !tut.missing);
  const card = (path && cards[path]) || {};
  const identity = {
    path,
    fingerprint: entry?.fingerprint || card.fingerprint || (key?.startsWith('media:') ? key : null),
    youtubeId: entry?.card.youtubeId || card.youtubeId || (key?.startsWith('youtube:') ? key.slice(8) : null),
  };
  const remaining = removedTutorials.filter((removed) => !matchesRemovedTutorial(removed, identity));
  if (remaining.length === removedTutorials.length) return;
  removedTutorials = remaining;
  saveRemovedTutorials();
  renderHomeGrid();
}

function removeFromGallery(tut, item) {
  const entry = { path: tut.path, fingerprint: tut.fingerprint, youtubeId: tut.card.youtubeId };
  removedTutorials.push(entry);
  saveRemovedTutorials();
  const focusWasInCard = item.contains(document.activeElement);
  const nextItem = item.nextElementSibling === els.galleryAdd ? item.previousElementSibling : item.nextElementSibling;
  const nextPath = nextItem?.querySelector('.pedago-card')?.dataset.path;
  renderHomeGrid();

  const notice = els.galleryUndo;
  const button = notice.querySelector('button');
  notice.hidden = false;
  const focusCard = (path) => {
    const card = [...els.homeGrid.querySelectorAll('.pedago-gallery-item')]
      .find((element) => element.querySelector('.pedago-card').dataset.path === path);
    (card?.querySelector('button') || els.galleryAdd?.querySelector('button'))?.focus();
  };
  if (focusWasInCard) focusCard(nextPath);
  clearTimeout(galleryUndoTimer);
  button.onclick = () => {
    const focused = document.activeElement === button;
    removedTutorials = removedTutorials.filter((removed) => removed !== entry);
    saveRemovedTutorials();
    hideUndo();
    renderHomeGrid();
    if (focused) focusCard(tut.path);
  };
  function hideUndo() {
    clearTimeout(galleryUndoTimer);
    notice.hidden = true;
    button.onclick = null;
  }
  galleryUndoTimer = setTimeout(() => {
    if (document.activeElement === button) focusCard(nextPath);
    hideUndo();
  }, 8000);
}

function galleryStatus(tut) {
  if (tut.missing) return 'missing';
  const job = pendingJobForPath(tut.path) || (tut.fingerprint && pendingTutorials().find((item) => item.fingerprint === tut.fingerprint));
  if (job) return job.state === 'queued' ? 'waiting' : job.state === 'choice' ? 'choice' : 'reading';
  if (tut.card.analyzedAt) return 'ready';
  return tut.card.duration > MAX_TUTORIAL_SECONDS ? 'tooLong' : 'todo';
}

/** La carte d'un tuto : vignette, durée, tonalité et état de l'analyse. */
function buildCard(tut) {
  const { card } = tut;
  const thumb = el('span', { className: 'pedago-card-thumb' });
  if (card.thumb) thumb.appendChild(el('img', { src: card.thumb, alt: '' }));
  else {
    const placeholder = el('span', { className: 'pedago-card-placeholder' });
    placeholder.innerHTML = CARD_PLACEHOLDER;
    thumb.appendChild(placeholder);
  }
  const duration = cardDuration(card.duration);
  if (duration) thumb.appendChild(el('span', { className: 'pedago-card-duration', text: duration }));
  // [Claude] — 2026-10-03 — Où en est son analyse : elle continue si l'on revient aux cartes.
  const status = galleryStatus(tut);
  const day = card.analyzedAt ? new Date(card.analyzedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : '';
  const meta = {
    reading: 'Analyse en cours…',
    waiting: 'Analyse en attente…',
    ready: card.gallery?.partial || (day ? `Prêt · analysé le ${day}` : 'Prêt'),
    tooLong: 'Trop long · 2 h au plus',
    choice: 'Périmètre à choisir',
    todo: 'Pas encore analysé',
    missing: 'Vidéo introuvable',
  }[status] || '';
  const title = galleryTitle(tut);
  const harmony = card.gallery?.harmony;
  const className = `pedago-card${status === 'ready' ? ' is-read' : ''}${status === 'reading' || status === 'waiting' ? ' is-reading' : ''}${status === 'tooLong' ? ' is-too-long' : ''}`;
  const cardButton = el(tut.missing ? 'div' : 'button', {
    className: className + (tut.missing ? ' is-missing' : ''),
    type: tut.missing ? null : 'button',
    title: tut.path,
    'data-path': tut.path,
    ...(tut.missing ? {} : { onClick: () => selectTrack(tut.path) }),
  }, [
    thumb,
    el('span', { className: 'pedago-card-body' }, [
      el('strong', { className: 'pedago-card-title', text: title }),
      harmony && el('span', { className: 'pedago-card-harmony', text: harmony, title: harmony }),
      el('span', { className: 'pedago-card-meta', text: meta }),
      tut.missing && el('button', {
        className: 'pedagogie-folder-btn pedago-card-locate', type: 'button', text: 'Retrouver',
        'aria-label': `Retrouver ${title}`, disabled: locatingTutorials.has(tut.path) ? '' : null,
        onClick: () => locateVideo(tut),
      }),
    ]),
  ]);
  const item = el('div', { className: 'pedago-gallery-item', role: 'listitem' }, [
    cardButton,
    el('button', {
      className: 'tr-icon-button pedago-card-remove', type: 'button', text: '×',
      title: 'Retirer de la liste', 'aria-label': `Retirer « ${title} » de la liste`,
      onClick: () => removeFromGallery(tut, item),
    }),
  ]);
  return item;
}

async function locateVideo(tut) {
  if (locatingTutorials.has(tut.path)) return;
  locatingTutorials.add(tut.path);
  try {
    const found = await locateGalleryTutorial(tut);
    if (found) {
      homeNotice('');
      await refreshTutorials();
    }
  } catch (err) {
    homeNotice(err.message, 'error');
  } finally {
    locatingTutorials.delete(tut.path);
    refreshCard(tut.path);
  }
}

function galleryRows() {
  const paths = new Set(gallery.filter(({ missing }) => !missing).map(({ path }) => path));
  const fingerprints = new Set(gallery.filter(({ missing }) => !missing).map(({ fingerprint }) => fingerprint));
  const pending = pendingTutorials().filter(({ path, fingerprint }) => {
    if (paths.has(path) || (fingerprint && fingerprints.has(fingerprint))) return false;
    if (fingerprint) fingerprints.add(fingerprint);
    return true;
  });
  return [...gallery, ...pending.map(({ path, title, duration, fingerprint, youtubeId }) => ({
    path, fingerprint, card: { title, duration, youtubeId, ...cards[path] },
  }))].filter(({ path, fingerprint, card }) => !removedTutorials.some((removed) =>
    matchesRemovedTutorial(removed, { path, fingerprint, youtubeId: card.youtubeId })));
}

/** Redessine la carte d'un tuto (relevé commencé, fini). */
function refreshCard(path) {
  if (!els.homeGrid) return;
  const rows = galleryRows();
  const existing = [...els.homeGrid.querySelectorAll('.pedago-card[data-path]')];
  if (existing.length !== rows.length || rows.some((tut, i) => tut.path !== existing[i].dataset.path)) {
    renderHomeGrid();
    return;
  }
  const fingerprint = pendingJobForPath(path)?.fingerprint;
  rows.forEach((tut, i) => {
    if (tut.path === path || (fingerprint && tut.fingerprint === fingerprint)) {
      const item = existing[i].parentElement;
      const focused = item.contains(document.activeElement);
      const removing = document.activeElement?.classList.contains('pedago-card-remove');
      const replacement = buildCard(tut);
      item.replaceWith(replacement);
      if (focused) replacement.querySelector(removing ? '.pedago-card-remove' : 'button')?.focus();
    }
  });
}

/** Accueil : les tutos du dossier en cartes. */
function renderHomeGrid() {
  if (!els.homeGrid) return;
  const list = galleryRows();
  for (const item of [...els.homeGrid.children]) if (item !== els.galleryAdd) item.remove();
  renderLibraryDrawer();
  renderHome(list.length);
  for (const tut of list) els.homeGrid.insertBefore(buildCard(tut), els.galleryAdd);
  ensureThumbnails();
}

/**
 * Vignettes manquantes, une à une, en arrière-plan : une image de la vidéo prise par
 * ffmpeg (« pedagogie:thumbnail »), et sa durée. Une seule tentative par tuto et par
 * session ; sans ffmpeg, l'image est prise pendant la lecture (captureThumbnailFromPlayer).
 */
let thumbsRunning = false;
async function ensureThumbnails() {
  const api = window.electronAPI?.pedagogie;
  if (thumbsRunning || !api?.thumbnail || !(await getMemory())) return;
  thumbsRunning = true;
  try {
    for (const tut of galleryRows()) {
      if (tut.missing || tut.card.thumb || thumbTried.has(tut.path)) continue;
      thumbTried.add(tut.path);
      const result = await api.thumbnail(tut.path, { width: 360 }).catch(() => null);
      const patch = {};
      if (result?.ok && String(result.dataUrl || '').startsWith('data:image/')) patch.thumb = result.dataUrl;
      if (Number.isFinite(result?.duration) && result.duration > 0) patch.duration = result.duration;
      await updateCard(tut.path, patch);
    }
  } finally {
    thumbsRunning = false;
  }
}

/** Sans vignette : une image prise sur la vidéo après quelques secondes de lecture. */
const thumbCaptured = new Set();
function captureThumbnailFromPlayer() {
  const video = els.videoPlayer;
  const path = selectedPath;
  if (!video || !path || !memory || cards[path]?.thumb || thumbCaptured.has(path)) return;
  if (!video.videoWidth || !(video.currentTime >= Math.min(8, (Number(video.duration) || 60) * 0.12))) return;
  thumbCaptured.add(path);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = Math.round((360 * video.videoHeight) / video.videoWidth);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    const thumb = canvas.toDataURL('image/jpeg', 0.72);
    if (thumb.startsWith('data:image/jpeg')) updateCard(path, { thumb, ...(Number.isFinite(video.duration) ? { duration: video.duration } : {}) });
  } catch (err) {
    console.warn('[Pedagogie] vignette non prise :', err);
  }
}

// ---------------------------------------------------------------------------
// Tiroir « Bibliothèque » (comme Sessions MIDI) : recherche, renommer, supprimer
// ---------------------------------------------------------------------------

const LIB_ICON_PENCIL = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const LIB_ICON_TRASH = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';
const LIB_ICON_OPEN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7"/><path d="M7 7h10v10"/></svg>';

let libraryQuery = '';
let libraryFilter = 'all';
const plain = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const STATUS_LABELS = { ready: 'Analysé', reading: 'En cours…', waiting: 'En attente', choice: 'Périmètre à choisir', tooLong: 'Trop long', todo: 'À analyser' };

function libraryRow(tut) {
  const card = cards[tut.path] || {};
  const status = tutorialStatus(tut.path);
  const title = tutorialTitle(tut.path);
  const day = card.analyzedAt ? new Date(card.analyzedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) : '';
  const icon = el('span', { className: 'tr-file-icon' });
  icon.innerHTML = CARD_PLACEHOLDER.replace('width="30" height="30"', 'width="15" height="15"');
  const name = el('strong', { className: 'session-name', title, text: title });
  const select = el('button', { className: 'tr-library-select', type: 'button', 'aria-current': tut.path === selectedPath ? 'true' : 'false' }, [
    icon,
    el('span', {}, [name, el('small', { text: day ? `Analysé le ${day}` : 'Vidéo .mp4' })]),
  ]);
  const thumb = card.thumb
    ? el('img', { className: 'pedago-lib-thumb', src: card.thumb, alt: '' })
    : el('span', { className: 'pedago-lib-thumb is-empty', 'aria-hidden': 'true' });
  const action = (kind, label, icon, onClick) => {
    const b = el('button', { className: `tr-icon-button${kind === 'delete' ? ' tr-delete' : ''}`, type: 'button', 'data-action': kind, 'aria-label': `${label} ${title}`, title: label });
    b.innerHTML = icon;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(b); });
    return b;
  };
  const row = el('div', { className: `tr-library-row${tut.path === selectedPath ? ' is-selected' : ''}`, 'data-path': tut.path }, [
    select,
    thumb,
    el('span', { className: 'tr-library-cell', text: cardDuration(card.duration) || '—' }),
    el('span', { className: `tr-library-cell pedago-lib-status is-${status}`, text: STATUS_LABELS[status] || '' }),
    el('div', { className: 'tr-library-row-actions' }, [
      action('rename', 'Renommer', LIB_ICON_PENCIL, () => startRename(row, name, tut)),
      action('delete', 'Supprimer', LIB_ICON_TRASH, () => removeTutorial(tut)),
      action('open', 'Ouvrir', LIB_ICON_OPEN, () => { closeLibraryDrawer(); selectTrack(tut.path); }),
    ]),
  ]);
  name.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); startRename(row, name, tut); });
  row.addEventListener('click', (e) => {
    if (row.dataset.editing === 'true' || e.target.closest('[data-action]')) return;
    closeLibraryDrawer();
    selectTrack(tut.path);
  });
  return row;
}

function closeLibraryDrawer() {
  document.querySelector('#pedagogie-library-drawer [data-astra-close]')?.click();
}

/** Renommage en place (double-clic ou crayon) : le nom est celui de la fiche, le fichier ne bouge pas.
 * Un vrai champ de saisie (et non du texte éditable dans un bouton : la barre d'espace y est avalée). */
function startRename(row, name, tut) {
  if (row.dataset.editing === 'true') return;
  row.dataset.editing = 'true';
  const select = row.querySelector('.tr-library-select');
  const input = el('input', { className: 'pedago-lib-rename', type: 'text', maxlength: '120', 'aria-label': `Nouveau nom de ${tutorialTitle(tut.path)}` });
  input.value = tutorialTitle(tut.path);
  if (select) { select.hidden = true; row.insertBefore(input, select); }
  input.focus();
  input.select();
  let ended = false;
  const finish = async (save) => {
    if (ended) return;
    ended = true;
    const next = input.value.trim().slice(0, 120);
    delete row.dataset.editing;
    if (save && next && next !== tutorialTitle(tut.path)) {
      await updateCard(tut.path, { name: next });
      if (tut.path === selectedPath) { announcedPath = null; render(); }
    }
    renderLibraryDrawer();
    renderHomeGrid();
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
}

/** Supprime un tuto de la bibliothèque : sa vidéo (copiée par l'application), sa fiche et son relevé. */
async function removeTutorial(tut) {
  if (activeJob()?.path === tut.path) {
    importNotice('Cette vidéo est en cours d\'analyse : attends la fin avant de la supprimer.', 'error');
    return;
  }
  if (!await appConfirm({
    title: `Supprimer « ${tutorialTitle(tut.path)} » de la bibliothèque ?`,
    message: 'La vidéo copiée et son analyse seront effacées.',
    confirmLabel: 'Supprimer',
    danger: true,
  })) return;
  if (activeJob()?.path === tut.path) {
    importNotice('Cette vidéo est en cours d’analyse : attends la fin avant de la supprimer.', 'error');
    return;
  }
  const queued = pendingJobForPath(tut.path);
  if (queued) cancel(queued.id);
  try {
    await deleteTutorialFile(tut.path);
    const mem = await getMemory();
    if (mem) { await mem.forget(tut.path); cards = await mem.readIndex(); }
  } catch (err) {
    console.warn('[Pedagogie] suppression impossible :', err);
    importNotice('Suppression impossible.', 'error');
    return;
  }
  if (selectedPath === tut.path) closeTutorial();
  await refreshTutorials();
}

/** La liste du tiroir : filtrée par la recherche et le filtre ; le compteur du bouton aussi. */
function renderLibraryDrawer() {
  if (els.libraryCount) els.libraryCount.textContent = String(tutorials.length);
  document.getElementById('pedagogie-library-btn')?.setAttribute('aria-label', `Vidéos, ${tutorials.length}`);
  if (els.libraryCountAll) els.libraryCountAll.textContent = String(tutorials.length);
  const list = els.libraryList;
  if (!list) return;
  // Un renommage en cours ne doit pas être effacé par une vignette qui arrive.
  if (list.querySelector('[data-editing="true"]')) return;
  const q = plain(libraryQuery);
  const rows = tutorials.filter((t) => (libraryFilter === 'all' || tutorialStatus(t.path) === 'ready') && (!q || plain(tutorialTitle(t.path)).includes(q)));
  list.innerHTML = '';
  if (!rows.length) {
    const empty = el('div', { className: 'tr-empty' }, [
      el('h3', { text: tutorials.length ? 'Aucun résultat' : 'Aucune vidéo pour l\'instant' }),
      el('p', { text: tutorials.length ? 'Aucune vidéo ne correspond à cette recherche.' : 'Importe une vidéo .mp4 : elle sera gardée ici, avec son analyse.' }),
    ]);
    list.appendChild(empty);
    return;
  }
  for (const tut of rows) list.appendChild(libraryRow(tut));
}

/** La durée d'un tuto ouvert, si sa fiche ne l'a pas encore. */
function rememberDuration() {
  const video = els.videoPlayer;
  if (selectedPath && memory && Number.isFinite(video?.duration) && video.duration > 0 && !cards[selectedPath]?.duration) {
    updateCard(selectedPath, { duration: video.duration });
  }
  // [Claude] — 2026-10-03 — Plus de 30 min : l'écran d'attente dit pourquoi il ne sera pas analysé.
  if (selectedPath && !analysis && isTooLong(selectedPath)) render();
}

// ---------------------------------------------------------------------------
// Outils de travail (lot 6) : vitesse ; « Boucler » le passage
// ---------------------------------------------------------------------------

/** Vitesse de la vidéo ; la hauteur du son est gardée (preservesPitch). */
function applySpeed() {
  const video = els.videoPlayer;
  if (!video) return;
  try {
    video.preservesPitch = true;
    video.defaultPlaybackRate = speed;
    video.playbackRate = speed;
  } catch (_) { /* lecteur pas prêt */ }
}

function setSpeed(value) {
  speed = clampSpeed(value, 1);
  applySpeed();
  tutorialTransport?.setRate(speed);
  renderTools();
}

/** Maj + clic sur un accord (ou « Il explique ») de la frise : le passage devient ce moment, en boucle. */
function loopSegment(start, end) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start < 0.5) return;
  // Mêmes règles que les listes : dans la vidéo, 10 min au plus (le début reste).
  const next = setRangeBound({ start: Math.floor(start), end: Math.ceil(end) }, 'start', Math.floor(start), Number(els.videoPlayer?.duration));
  passage = { start: next.start, end: next.end };
  looping = true;
  renderPassageBar();
  seekVideo(passage.start);
}

/**
 * La vidéo revient au début du passage quand la LECTURE en franchit la fin (« Boucler »). Un
 * saut voulu ailleurs (clic sur un accord de la frise, curseur du lecteur) n'est pas ramené :
 * on boucle seulement si l'on venait de l'intérieur du passage, par petits pas.
 */
let lastLoopTime = null;
function keepInLoop() {
  if (tutorialTransport?.isReplay()) return;
  const video = els.videoPlayer;
  if (!looping || !passage || !video) { lastLoopTime = null; return; }
  const t = Number(video.currentTime) || 0;
  const wasInside = lastLoopTime !== null && lastLoopTime >= passage.start - 0.25 && lastLoopTime < passage.end;
  if (wasInside && (t >= passage.end || video.ended) && t - lastLoopTime < 1.5) {
    video.currentTime = passage.start;
    if (video.paused) video.play?.()?.catch?.(() => {});
    lastLoopTime = passage.start;
    return;
  }
  lastLoopTime = t;
}

// ---------------------------------------------------------------------------
// Métronome
// ---------------------------------------------------------------------------

function readMetronomeStore() {
  try { return JSON.parse(localStorage.getItem(METRONOME_KEY) || '{}') || {}; } catch (_) { return {}; }
}

function saveMetronomeSettings() {
  if (!selectedPath) return;
  try {
    const all = readMetronomeStore();
    all.__volume = metronomeSettings.volume;
    all[selectedPath] = {
      bpm: metronomeSettings.bpm, beatsPerBar: metronomeSettings.beatsPerBar, follow: metronomeSettings.follow,
      offset: metronomeSettings.offset, anchored: metronomeSettings.anchored,
    };
    localStorage.setItem(METRONOME_KEY, JSON.stringify(all));
  } catch (_) { /* stockage indisponible : les réglages ne sont pas gardés */ }
}

/** Le métronome s'arrête (un autre tuto, retour aux cartes, autre onglet). */
function stopMetronome() {
  metronome?.stop();
  if (metronomeMenu) setMetronomeMenuState(metronomeMenu, { running: false });
}

/** Réglages de CE tuto : ceux gardés, sinon les valeurs de départ. */
function loadMetronomeFor(path) {
  const all = readMetronomeStore();
  const saved = (path && all[path]) || {};
  metronomeSettings = {
    bpm: clampBpm(saved.bpm, 100),
    beatsPerBar: [2, 3, 4, 6].includes(saved.beatsPerBar) ? saved.beatsPerBar : 4,
    follow: Boolean(saved.follow),
    volume: Number.isFinite(all.__volume) ? all.__volume : 0.7,
    offset: Number.isFinite(saved.offset) ? saved.offset : 0,
    anchored: Boolean(saved.anchored),
  };
  metronome?.set(metronomeSettings);
  if (metronomeMenu) setMetronomeMenuState(metronomeMenu, { ...metronomeSettings, running: false, found: null });
}

/**
 * Le tempo de la vidéo, tiré du niveau sonore (pedagogie:loudness, déjà mesuré pour la force des
 * attaques). Sur le passage choisi s'il dure au moins 12 s, sinon sur toute la vidéo.
 */
async function detectTutorialTempo() {
  const api = window.electronAPI;
  const path = selectedPath;
  if (!path || !api?.pedagogie?.loudness) return null;
  let loud = loudnessCache.get(path);
  if (!loud) {
    loud = await api.pedagogie.loudness(path).catch(() => null);
    if (loud?.ok && Array.isArray(loud.db)) loudnessCache.set(path, loud);
  }
  if (!loud?.ok || !Array.isArray(loud.db)) return null;
  const useRange = passage && passage.end - passage.start >= 12;
  // [Claude] — 2026-11-02 — Sans passage tracé, on cherchait le tempo sur TOUTE la vidéo. Sur un
  // tutoriel où le prof parle l'essentiel du temps, l'autocorrélation y est ambiguë : mesuré sur
  // « improvisar en la SALSA » (19 min), confiance 0,00 — donc rien n'est appliqué (le menu
  // n'accepte qu'à partir de 0,3). Sur le moment le plus joué, la même mesure donne 0,33.
  // On se rabat donc sur ce moment-là plutôt que sur le fichier entier (sound-sampling.js).
  const busy = useRange ? null : busiestWindow(analysis?.noteEvents, Number(analysis?.stats?.duration) || Number(els.videoPlayer?.duration) || 0);
  // On essaie les deux et on garde la mesure la plus sûre : selon la vidéo, c'est tantôt le
  // moment le plus joué (SALSA : 0,05 → 0,36, le métronome se règle enfin), tantôt l'ensemble
  // (« Amazing Grace » : 0,04 contre 0,02). Prendre le meilleur ne dégrade jamais.
  const whole = estimateTempo(loud.db, loud.hop);
  const onBusy = busy ? estimateTempo(loud.db, loud.hop, { from: busy.start, to: busy.end }) : null;
  const best = [onBusy, whole].filter(Boolean).sort((a, b) => (b.confidence || 0) - (a.confidence || 0))[0] || null;
  const result = (useRange && estimateTempo(loud.db, loud.hop, { from: passage.start, to: passage.end })) || best;
  return result ? { bpm: result.bpm, confidence: result.confidence, firstBeat: result.firstBeat } : null;
}

function renderMetronome() {
  if (!els.metronome || metronomeMenu) return;
  metronome = createMetronome({
    getContext: getAudioContext,
    getVideo: () => els.videoPlayer,
    onBeat: (b) => flashMetronomeBeat(metronomeMenu, b.beatInBar),
  });
  metronomeMenu = createMetronomeMenu({
    state: metronomeSettings,
    getVideoTime: () => Number(els.videoPlayer?.currentTime) || 0,
    onDetect: detectTutorialTempo,
    onOpen: () => {
      // Premier coup d'œil sur ce tuto : le tempo se cherche tout seul (sans rien démarrer).
      const stored = selectedPath ? readMetronomeStore()[selectedPath] : null;
      if (selectedPath && !stored && !metronomeSearched.has(selectedPath)) {
        metronomeSearched.add(selectedPath);
        triggerMetronomeDetect(metronomeMenu);
      }
    },
    onChange: (patch) => {
      for (const k of ['bpm', 'beatsPerBar', 'follow', 'volume', 'offset', 'anchored']) if (k in patch) metronomeSettings[k] = patch[k];
      metronome.set(metronomeSettings);
      saveMetronomeSettings();
    },
    onToggle: (running) => { if (running) metronome.start(); else metronome.stop(); },
  });
  els.metronome.replaceChildren(metronomeMenu);
  loadMetronomeFor(selectedPath);
}

function renderTools() {
  renderMetronome();
  // [Claude] — 2026-10-04 — Le bouton « 1× ▾ » et son panneau, construits une seule fois : les
  // reconstruire à chaque changement fermerait le panneau pendant qu'on tire le curseur.
  if (els.speed && !speedMenu) {
    speedMenu = createSpeedMenu({
      value: speed,
      name: 'Vitesse de la vidéo',
      hint: 'La hauteur du son ne change pas. Gardée d\'une vidéo à l\'autre, jusqu\'à la fermeture.',
      onChange: (value) => setSpeed(value),
    });
    els.speed.replaceChildren(el('span', { className: 'pedago-tools-label', text: 'Vitesse' }), speedMenu);
  } else if (speedMenu) setSpeedMenuValue(speedMenu, speed);
}

// ---------------------------------------------------------------------------
// La plage du Copilote : Début / Fin en listes (passage-range.js)
// ---------------------------------------------------------------------------

/** La plage en cours : celle choisie, sinon celle qui suit la vidéo. */
function currentRange() {
  if (passage) return passage;
  const win = currentWindow();
  if (win) return { start: Math.floor(win.start), end: Math.floor(win.end) };
  return { start: 0, end: Math.min(FOLLOW_SECONDS, Math.floor(Number(els.videoPlayer?.duration) || FOLLOW_SECONDS)) };
}

/**
 * [Claude] — 2026-10-14 — Le passage du Copilote, posé sur la barre (glisser, double-clic sur une
 * étape) ou depuis le guide (une étape, le résultat final, un mouvement). 10 minutes au plus.
 */
function setPassage(range, { flash = true } = {}) {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return;
  const duration = Number(els.videoPlayer?.duration);
  let start = Math.max(0, range.start);
  let end = Math.max(start + 1, range.end);
  if (Number.isFinite(duration) && duration > 0) end = Math.min(end, duration);
  if (end - start > MAX_PASSAGE_SECONDS) end = start + MAX_PASSAGE_SECONDS;
  passage = { start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 };
  lastLoopTime = null;
  hideTimelineTip(true);
  renderPassageBar();
  if (flash) timeline?.flash();
  updateMoment();
  pulseMoment();
}

/** Le passage, dans l'en-tête du panneau, s'allume : c'est lui que le Copilote regarde. */
function pulseMoment() {
  if (!els.moment) return;
  els.moment.classList.remove('is-pulse');
  void els.moment.offsetWidth;
  els.moment.classList.add('is-pulse');
}

/** La bulle d'aide sur la barre : une fois, jusqu'au premier passage tracé (ou « Compris »). */
function timelineTipSeen() {
  try { return localStorage.getItem(TIP_KEY) === '1'; } catch (_) { return true; }
}
function hideTimelineTip(remember) {
  if (els.timelineTip) els.timelineTip.hidden = true;
  if (remember) { try { localStorage.setItem(TIP_KEY, '1'); } catch (_) { /* stockage indisponible */ } }
}


/**
 * [Claude] — 2026-10-14 — La barre du passage : les étapes du tuto, la région du Copilote, la tête
 * de lecture ; dessous, ce que regarde le Copilote (en clair), « Boucler » et « Effacer ».
 */
function setManualDraft(range) {
  manualDraft = range;
  if (els.analysisStart) els.analysisStart.value = range ? formatTutorialRangeTime(range.start) : '';
  if (els.analysisEnd) els.analysisEnd.value = range ? formatTutorialRangeTime(range.end) : '';
}

function resetAnalysisSelection() {
  choosingAnalysisRegion = false;
  chosenChapters.clear();
  manualRanges.length = 0;
  setManualDraft(null);
  renderManualRanges();
}

function renderManualRanges() {
  const list = els.analysisRanges;
  if (!list) return;
  list.hidden = !manualRanges.length;
  list.replaceChildren(...manualRanges.map(({ start, end }, index) => {
    const label = `${formatTutorialRangeTime(start)}–${formatTutorialRangeTime(end)}`;
    return el('li', {}, [el('span', { text: label }), el('button', {
      type: 'button', text: '×', 'aria-label': `Retirer la plage ${label}`, onClick: () => {
        manualRanges.splice(index, 1);
        renderManualRanges();
        renderPassageBar();
        (list.children[Math.min(index, list.children.length - 1)]?.lastElementChild ?? els.analysisStart)?.focus();
      },
    })]);
  }));
}

function analysisChapters(job) {
  return job?.chapters?.length ? job.chapters : analysis?.chapters || NO_CHAPTERS;
}

function chosenAnalysisRanges(job) {
  const chapters = job?.chapters;
  return chapters?.length
    ? [...chosenChapters].flatMap((index) => chapters[index] ? [chapters[index]] : [])
    : [...manualRanges, ...(manualDraft ? [manualDraft] : [])];
}

function renderPassageBar() {
  const bar = els.passage;
  if (!bar) return;
  const job = selectedPath && pendingJobForPath(selectedPath);
  const awaitingChoice = job?.state === 'choice';
  const ready = Boolean(selectedPath && analysis);
  const chapters = awaitingChoice ? job.chapters || NO_CHAPTERS : analysisChapters(job);
  const pickingChapters = awaitingChoice && chapters.length > 0;
  const manual = awaitingChoice && !pickingChapters && choosingAnalysisRegion;
  bar.hidden = !ready && !awaitingChoice && !(job?.analysisChunk && chapters.length);
  if (bar.hidden) return;
  const videoDuration = Number(els.videoPlayer?.duration);
  const duration = job?.duration || (Number.isFinite(videoDuration) ? videoDuration : Number(analysis?.stats?.duration) || 0);
  const coverage = analysis?.coverage || (ready ? [{ start: 0, end: duration }] : []);
  const choice = document.getElementById('pedagogie-analysis-choice');
  if (choice) choice.hidden = !awaitingChoice;
  const regionButton = document.getElementById('pedagogie-analyze-region');
  if (regionButton) regionButton.hidden = pickingChapters || manual;
  const estimate = document.getElementById('pedagogie-analysis-estimate');
  if (estimate) {
    estimate.hidden = !awaitingChoice;
    estimate.textContent = awaitingChoice ? job.step : '';
  }
  const ranges = awaitingChoice ? chosenAnalysisRanges(job) : [];
  const remaining = selectedTutorialSeconds(ranges, coverage);
  const draftIncomplete = manual && !manualDraft && Boolean(els.analysisStart?.value || els.analysisEnd?.value);
  if (els.analysisManual) els.analysisManual.hidden = !manual;
  if (els.analysisAdd) els.analysisAdd.disabled = !manualDraft;
  if (els.analysisError) els.analysisError.hidden = !(draftIncomplete && els.analysisStart.value && els.analysisEnd.value);
  if (els.analysisSubmit) {
    els.analysisSubmit.hidden = !pickingChapters && !manual;
    els.analysisSubmit.disabled = !remaining || draftIncomplete;
    // [Claude] — 2026-12-05 — Une sélection faite : c'est elle l'action principale, « Tout analyser » passe en second.
    const selectionReady = !els.analysisSubmit.hidden && !els.analysisSubmit.disabled;
    els.analysisSubmit.classList.toggle('tr-primary', selectionReady);
    document.getElementById('pedagogie-analyze-all')?.classList.toggle('tr-primary', !selectionReady);
  }
  if (els.analysisSummary) {
    const count = ranges.length;
    const unit = pickingChapters ? 'chapitre' : 'plage';
    const length = selectedTutorialSeconds(ranges);
    const minutes = length >= 60 ? `${Math.round(length / 60)} min` : `${Math.round(length)} s`;
    els.analysisSummary.hidden = !pickingChapters && !manual;
    els.analysisSummary.textContent = count
      ? `${count} ${unit}${count > 1 ? 's' : ''} · ${minutes} · environ ${remaining ? tutorialEstimate(remaining) : 0} min d’analyse`
      : `0 ${unit} sélectionné${pickingChapters ? '' : 'e'}`;
  }
  if (els.timelineMount) els.timelineMount.hidden = awaitingChoice && !pickingChapters && !manual;
  const activeChapters = new Set();
  const fills = chapters.map((chapter, index) => {
    const { start, end } = chapter;
    let remaining = selectedTutorialSeconds([chapter], coverage);
    const chunk = job?.analysisChunk;
    if (chunk && start < chunk.end && end > chunk.start) {
      activeChapters.add(index);
      remaining -= (Math.min(end, chunk.end) - Math.max(start, chunk.start)) * chunk.progress;
    }
    return 1 - remaining / (end - start);
  });
  timeline?.update({
    duration,
    now: Number(els.videoPlayer?.currentTime) || 0,
    range: manual ? manualDraft : passage,
    manual,
    editable: manual || (ready && !awaitingChoice),
    savedRanges: manual ? manualRanges : [],
    chapters, choosing: pickingChapters, selected: chosenChapters, fills, analysisBusy: Boolean(job), activeChapters,
  });
  if (els.timelineTip) els.timelineTip.hidden = !ready || awaitingChoice || timelineTipSeen();
  const chipKey = !ready || awaitingChoice ? 'choice' : passage ? `${passage.start}|${passage.end}` : 'suit';
  if (els.regionChip && els.regionChip.dataset.key !== chipKey) {
    els.regionChip.dataset.key = chipKey;
    els.regionChip.textContent = '';
    if (passage || awaitingChoice || !ready) {
      els.regionChip.hidden = true;
      els.regionChip.classList.remove('is-new');
      void els.regionChip.offsetWidth;
      els.regionChip.classList.add('is-new');
    } else {
      els.regionChip.hidden = false;
      els.regionChip.append(el('span', { className: 'is-follow', text: `Le Copilote suit la vidéo (les ${FOLLOW_SECONDS} dernières secondes)` }));
    }
  }
  if (els.passageLoop) {
    els.passageLoop.setAttribute('aria-pressed', String(looping));
    els.passageLoop.classList.toggle('is-active', looping);
  }
  if (els.passageFollow) els.passageFollow.hidden = !passage;
}

/** « Boucler » : la vidéo tourne sur le passage (fixé à l'instant s'il suivait la vidéo). */
function toggleLooping() {
  if (!passage) passage = currentRange();
  looping = !looping;
  lastLoopTime = null;
  renderPassageBar();
  updateMoment();
  if (looping) seekVideo(passage.start);
}

/** « Suivre la vidéo » : la plage redevient les 30 dernières secondes. */
function followVideo() {
  passage = null;
  looping = false;
  lastLoopTime = null;
  renderPassageBar();
  updateMoment();
}

// ---------------------------------------------------------------------------
// La largeur du Copilote : la poignée et le bouton « Agrandir » (copilot-width.js)
// ---------------------------------------------------------------------------

/**
 * [Claude] — 2026-10-03 — Narcisse : « la fenêtre [du Copilote] est trop petite […] si on
 * l'agrandit, la fenêtre vidéo sera forcément impactée ». La part du Copilote passe à la
 * grille (--pedago-copilot-share) : la vidéo prend le reste. Le bouton dit « Agrandir » ou
 * « Réduire » selon la part ; la poignée dit sa valeur aux lecteurs d'écran.
 */
function setCopilotShare(share, { save = true } = {}) {
  copilotShare = clampShare(share);
  const percent = Math.round(copilotShare * 100);
  els.split?.style.setProperty('--pedago-copilot-share', `${(copilotShare * 100).toFixed(1)}%`);
  if (els.resizer) {
    els.resizer.setAttribute('aria-valuenow', String(percent));
    els.resizer.setAttribute('aria-valuetext', `Copilote : ${percent} % de la largeur`);
  }
  if (els.sizeBtn) {
    const wide = isWide(copilotShare);
    els.sizeBtn.setAttribute('aria-pressed', String(wide));
    els.sizeBtn.title = wide ? 'Réduire le Copilote' : 'Élargir le Copilote';
    els.sizeBtn.setAttribute('aria-label', els.sizeBtn.title);
  }
  if (save) {
    try { localStorage.setItem(COPILOT_WIDTH_KEY, String(copilotShare)); } catch (_) { /* stockage indisponible */ }
  }
}

/** La poignée : tirer (le pointeur reste à elle), flèches, Entrée, double-clic. */
function bindResizer() {
  const handle = els.resizer;
  if (!handle || !els.split) return;
  let dragging = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragging = e.pointerId;
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* pointeur déjà relâché */ }
    els.split.classList.add('is-resizing');
  });
  handle.addEventListener('pointermove', (e) => {
    if (dragging !== e.pointerId) return;
    setCopilotShare(shareAt(e.clientX, els.split.getBoundingClientRect()), { save: false });
  });
  const stop = (e) => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    els.split.classList.remove('is-resizing');
    setCopilotShare(copilotShare);
  };
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
  handle.addEventListener('dblclick', () => setCopilotShare(DEFAULT_SHARE));
  handle.addEventListener('keydown', (e) => {
    const next = e.key === 'Enter' || e.key === ' ' ? toggledShare(copilotShare) : shareForKey(copilotShare, e.key);
    if (next === null) return;
    e.preventDefault();
    setCopilotShare(next);
  });
}

// ---------------------------------------------------------------------------
// Calibration V2N — 4 coins persistante par vidéo
// ---------------------------------------------------------------------------

let calibrationMode = false;
let calibrationPoints = [];

function startCalibration() {
  if (!selectedPath) return;
  videoZoom?.close();
  calibrationMode = true;
  const stored = getV2nCorners(selectedPath);
  calibrationPoints = [];
  if (Array.isArray(stored)) {
    for (const p of stored) {
      if (typeof p === 'object' && p !== null && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        calibrationPoints.push({ x: Number(p.x), y: Number(p.y) });
      } else if (Array.isArray(p) && p.length >= 2) {
        calibrationPoints.push({ x: Number(p[0]), y: Number(p[1]) });
      }
    }
  }
  // S'assurer qu'on repart à 4 max
  if (calibrationPoints.length > 4) calibrationPoints = calibrationPoints.slice(0, 4);
  renderCalibrationOverlay();
}

function cancelCalibration() {
  calibrationMode = false;
  calibrationPoints = [];
  const overlay = document.getElementById('pedagogie-calibration-overlay');
  if (overlay) overlay.remove();
}

function confirmCalibration() {
  if (calibrationPoints.length !== 4) return;
  saveV2nCorners(selectedPath, calibrationPoints);
  cancelCalibration();
  // [Claude] — 2026-09-25 — La lecture repart d'elle-même avec la calibration.
  setStatus('Calibration enregistrée : lecture des touches à l\'image…', 'ok');
  analyzeSelected();
}

function onCalibrationClick(evt) {
  if (!calibrationMode) return;
  const video = els.videoPlayer;
  if (!video) return;
  const rect = video.getBoundingClientRect();
  const rawX = evt.clientX - rect.left;
  const rawY = evt.clientY - rect.top;
  const scaleX = video.videoWidth / rect.width;
  const scaleY = video.videoHeight / rect.height;
  const x = Math.round(rawX * scaleX);
  const y = Math.round(rawY * scaleY);
  calibrationPoints.push({ x, y });
  if (calibrationPoints.length > 4) calibrationPoints = calibrationPoints.slice(-4);
  renderCalibrationOverlay();
}

function renderCalibrationOverlay() {
  let overlay = document.getElementById('pedagogie-calibration-overlay');
  if (!overlay) {
    overlay = el('div', {
      id: 'pedagogie-calibration-overlay',
      className: 'pedagogie-calibration-overlay',
    });
    const main = document.getElementById('pedagogie-main');
    if (main) main.appendChild(overlay);
  }
  overlay.innerHTML = '';

  calibrationPoints.forEach((p, i) => {
    const video = els.videoPlayer;
    if (!video || video.videoWidth === 0) return;
    const rect = video.getBoundingClientRect();
    const scaleX = rect.width / video.videoWidth;
    const scaleY = rect.height / video.videoHeight;
    overlay.appendChild(el('div', {
      className: 'pedagogie-calibration-marker',
      style: `left:${p.x * scaleX}px; top:${p.y * scaleY}px;`,
      title: ['Gauche-haut', 'Droite-haut', 'Droite-bas', 'Gauche-bas'][i],
    }, [
      el('span', { text: ['LT', 'RT', 'RB', 'LB'][i] }),
    ]));
  });

  const labels = ['coin supérieur gauche', 'coin supérieur droit', 'coin inférieur droit', 'coin inférieur gauche'];
  const next = labels[calibrationPoints.length] || null;
  overlay.appendChild(el('div', { className: 'pedagogie-calibration-hint' }, [
    el('p', { text: calibrationPoints.length === 0
      ? 'Cliquez les 4 coins du clavier sur la vidéo, dans l\'ordre : haut-gauche, haut-droite, bas-droite, bas-gauche.'
      : `Coin suivant : ${next || 'confirmez ou recommencez'}.` }),
    el('div', { className: 'pedagogie-calibration-actions' }, [
      el('button', {
        type: 'button',
        className: 'pedagogie-secondary-btn',
        text: 'Recommencer',
        onClick: () => { calibrationPoints = []; renderCalibrationOverlay(); },
      }),
      el('button', {
        type: 'button',
        className: 'panel-action',
        text: 'Confirmer',
        disabled: calibrationPoints.length !== 4,
        onClick: confirmCalibration,
      }),
      el('button', {
        type: 'button',
        className: 'pedagogie-secondary-btn',
        text: 'Annuler',
        onClick: cancelCalibration,
      }),
    ]),
  ]));
}

/**
 * Import d'une vidéo : le fichier choisi (filtré .mp4 par la boîte de dialogue,
 * re-filtré ici) est COPIÉ dans la bibliothèque de Pédagogie IA. Plus d'entrée dans le
 * magasin Studio — studio-storage.js et media-library.js ne sont pas touchés.
 */
export async function importVideo(chosenPath = null) {
  const api = window.electronAPI;
  const folder = await getLibraryDir();
  if (!folder) {
    importNotice('La bibliothèque n\'est pas disponible dans cet environnement.', 'error');
    return;
  }
  if (!chosenPath && !api?.studio?.selectVideoFile) {
    importNotice('L\'import de vidéo n\'est pas disponible.', 'error');
    return;
  }
  const picked = chosenPath ?? await api.studio.selectVideoFile();
  const filePath = typeof picked === 'string' ? picked : picked?.filePath || picked?.path;
  if (!filePath) return;
  if (!isMp4Name(filePath)) {
    importNotice('Seuls les fichiers .mp4 peuvent être importés.', 'error');
    return;
  }
  // La durée est lue avant la copie (la vignette la
  // donne), pour ne pas copier une vidéo qui ne serait pas analysée.
  importNotice('Lecture de la vidéo…', 'busy');
  const probe = api.pedagogie?.thumbnail ? await api.pedagogie.thumbnail(filePath, { width: 360 }).catch(() => null) : null;
  const duration = Number(probe?.duration);
  if (Number.isFinite(duration) && duration > MAX_TUTORIAL_SECONDS) {
    importNotice(`Cette vidéo dure ${cardDuration(duration)}. ${TUTORIAL_LIMIT_MESSAGE}`, 'error');
    return;
  }
  importNotice('Ajout à la bibliothèque…', 'busy');
  try {
    const result = await copyTutorialIntoFolder(filePath, folder);
    if (!result.ok) {
      importNotice(result.error || 'Import impossible.', 'error');
      return;
    }
    const path = `${folder.replace(/\/+$/, '')}/${result.fileName}`;
    // Sa fiche tout de suite (vignette, durée) ; puis il s'ouvre, et son analyse démarre
    // (Narcisse : « un temps de chargement, comme dans l'onglet Analyse et l'onglet Studio »).
    const patch = {};
    if (probe?.ok && String(probe.dataUrl || '').startsWith('data:image/')) patch.thumb = probe.dataUrl;
    if (Number.isFinite(duration) && duration > 0) patch.duration = duration;
    if (Object.keys(patch).length) {
      thumbTried.add(path);
      await updateCard(path, patch);
    }
    await refreshTutorials();
    importNotice('');
    selectTrack(path);
  } catch (err) {
    console.warn('[Pedagogie] import impossible :', err);
    importNotice('Import impossible.', 'error');
  }
}

/** Ce que devient l'import : sur l'accueil, ou sous la vidéo si un tuto est ouvert. */
function importNotice(message, tone = 'info') {
  homeNotice(selectedPath ? '' : message, tone);
  if (selectedPath) setStatus(message, tone === 'busy' ? 'info' : tone);
}

// ---------------------------------------------------------------------------
// Lecteur vidéo — fenêtre principale de l'écran
// ---------------------------------------------------------------------------

/**
 * Monte la vidéo sélectionnée dans le lecteur principal.
 *
 * Electron sert le MP4 au lecteur par plages d’octets, sans charger le fichier entier.
 */
async function mountVideo(path) {
  destroyVideo();
  if (!els.videoPlayer || !path) return;
  const files = window.electronAPI?.files;
  const media = window.electronAPI?.pedagogie;
  if (!media?.openPlayback && !files?.readBinary) return;
  const mount = {};
  videoMount = mount;
  try {
    const stream = await media?.openPlayback?.(path);
    if (videoMount !== mount || selectedPath !== path) {
      if (stream) await media.closePlayback(stream.id);
      return;
    }
    if (stream) videoPlaybackId = stream.id;
    else {
      const bytes = await files.readBinary(path);
      if (videoMount !== mount || selectedPath !== path) return;
      videoBlobUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    }
    mountedVideoPath = path;
    els.videoPlayer.src = stream?.url || videoBlobUrl;
    els.videoPlayer.load();
    detachVideoPlayback = bindMediaSource(els.videoPlayer, {
      id: 'pedagogie-video', kind: 'pedagogie', label: 'Pédagogie',
      title: () => devSuperposition?.isActive() ? `${tutorialTitle(path)} · Superposition` : tutorialTitle(path),
      canOwn: () => !tutorialTransport?.isReplay(),
      pause: () => devSuperposition?.pause(),
      onStop: () => devSuperposition?.stop(),
      goTo: () => goToPlayback('practice', 'pedagogie'),
      origin: { tab: 'copilot', subtab: 'pedagogie' },
      video: () => els.videoPlayer,
    });
    applySpeed();
  } catch (err) {
    if (videoMount === mount) {
      console.warn('[Pedagogie] montage vidéo échoué :', err);
      setStatus('La vidéo n\'a pas pu être chargée.', 'error', err.message);
    }
  } finally {
    if (videoMount === mount) videoMount = null;
  }
}

/** Libère l'URL blob courante. Toujours appelée avant un nouveau montage. */
function destroyVideo() {
  videoZoom?.close();
  videoMount = null;
  if (videoPlaybackId) {
    void window.electronAPI.pedagogie.closePlayback(videoPlaybackId).catch(() => {});
    videoPlaybackId = null;
  }
  detachVideoPlayback?.();
  detachVideoPlayback = null;
  if (videoBlobUrl) {
    URL.revokeObjectURL(videoBlobUrl);
    videoBlobUrl = null;
  }
  mountedVideoPath = null;
  if (els.videoPlayer) {
    els.videoPlayer.removeAttribute('src');
    els.videoPlayer.load();
  }
}

/** Met la vidéo en pause (le pianiste pose une question, ou quitte la vue). */
function pauseVideo() {
  try { els.videoPlayer?.pause?.(); } catch (_) { /* lecteur absent */ }
}

// ---------------------------------------------------------------------------
// Analyse
// ---------------------------------------------------------------------------

/** La vue rejoint le même travail que le Copilote, même s'il tourne déjà. */
function analyzeSelected(force = true, ranges = null) {
  const path = selectedPath;
  if (!path || pendingJobForPath(path)) return;
  const startAt = els.videoPlayer?.currentTime || 0;
  pauseVideo();
  if (!incompleteReading()) resetTutorialView();
  lastFailure = null;
  try {
    enqueueTutorial({ path, force, startAt, ranges });
  } catch (err) {
    lastFailure = { path, status: { message: err.message, tone: 'error', details: '' } };
    render();
  }
}

function incompleteReading() {
  return Boolean(analysis?.coverage && remainingRanges({ start: 0, end: analysis.stats.duration }, analysis.coverage).length);
}

function onTutorialJob(job) {
  const { path, state, status, result } = job;
  if (galleryAdds.has(job.id)) renderGalleryAddJob(job);
  if (!path) return;
  const here = selectedPath === path;
  const finished = state === 'ready' || state === 'failed';
  if (here) {
    const freshPart = result && result !== currentReading;
    if (status) setStatus(status.message, status.tone || 'info', status.details || '');
    if (state === 'failed') lastFailure = { path, status };
    if (state === 'ready' || freshPart) {
      applyReading(result);
      restoredAt = job.cached ? job.analyzedAt : null;
      lastFailure = null;
    }
    if (finished) announcedPath = null;
    if (finished || freshPart || state === 'queued' || state === 'choice') render();
    else {
      renderReading();
      if (job.chapters?.length || analysis?.chapters?.length) renderPassageBar();
    }
  }
  refreshCard(path);
  clearInterval(readingTicker);
  readingTicker = !finished && isReadingHere() ? setInterval(renderReading, 1000) : null;
  if (state === 'ready') {
    void refreshTutorials();
    if (!job.cached && !(isViewVisible() && (here || !selectedPath))) showReadyToast(path);
  }
}

function renderGalleryAddJob(job) {
  if (job.state === 'failed' || job.state === 'ready') galleryAdds.delete(job.id);
  if (job.state === 'failed') homeNotice(job.error || 'Cette vidéo n’a pas pu être analysée.', 'error');
  else homeNotice(job.path ? '' : job.step, 'busy');
}

function onGalleryAddResult(result) {
  if (!result) return;
  if (result.status === 'failed') {
    homeNotice(result.error, 'error');
    return;
  }
  homeNotice('');
  const job = result.jobId && jobOf(result.jobId);
  if (job) {
    galleryAdds.add(job.id);
    renderGalleryAddJob(job);
  } else {
    void refreshTutorials();
  }
}

/**
 * La vue Pédagogie IA est-elle sous les yeux du pianiste ? `viewActive` ne suit que les
 * sous-onglets d'Entraînement : aller dans le Studio ou l'Analyse la cache aussi.
 */
function isViewVisible() {
  return viewActive && Boolean(els.root?.getClientRects?.().length);
}

/** Le relevé fini s'affiche sur le tuto ouvert : la vidéo est prête, le Copilote s'ouvre. */
function applyReading(job) {
  currentReading = job;
  playbackStarted = true;
  analysis = readingInUse(job.analysis);
  comparison = job.comparison;
  narrationView = job.narrationView;
  detectedKey = job.key;
  notesUnavailable = job.notesUnavailable;
  v2nState = job.v2nState ?? null;
}

/** Remet à zéro tout ce qui concerne la parole. Appelé à chaque nouveau relevé. */
function resetNarration() {
  narrationView = [];
  detectedKey = null;
  notesUnavailable = null;
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------

function render() {
  const hasTutorial = Boolean(selectedPath);
  if (els.home) els.home.hidden = hasTutorial;
  if (els.split) els.split.hidden = !hasTutorial;
  renderHome();
  // [Claude] — 2026-10-03 — Tant que le tuto n'est pas analysé, l'écran d'attente le couvre
  // (pas de Copilote) ; analysé, la vidéo est prête et le Copilote s'ouvre.
  const ready = hasTutorial && Boolean(analysis);
  els.main?.classList.toggle('is-playing', playbackStarted);
  renderReading();
  // Refaire l'analyse (elle est gardée sinon).
  if (els.redoBtn) {
    const partial = incompleteReading();
    const gapsOutsideChapters = partial
      && remainingRanges({ start: 0, end: analysis.stats.duration }, [...analysis.coverage, ...analysisChapters()]).length;
    els.redoBtn.hidden = !ready || isReadingHere() || (partial && !gapsOutsideChapters);
    els.redoBtn.textContent = partial ? 'Poursuivre l’analyse' : "Refaire l'analyse";
    els.redoBtn.title = partial ? 'Choisir les passages qui restent à analyser' : 'Relire toute la vidéo';
  }
  if (els.importBtn) els.importBtn.hidden = !hasTutorial;
  if (els.videoActions) els.videoActions.style.display = ready ? '' : 'none';
  if (els.calibrateBtn) {
    const needsKeyboard = analysis && analysis.source !== 'video';
    els.calibrateBtn.hidden = !(v2nState?.available && selectedPath && (needsKeyboard || getV2nCorners(selectedPath))) || isReadingHere();
  }

  renderVideo();
  renderFormat();
  renderTools();
  renderPassageBar();
  renderCopilotPanel();
  updateMoment();
}

/** Accueil (aucun tutoriel ouvert) : choisir un tutoriel de la bibliothèque (en cartes). */
function renderHome(count = galleryRows().length) {
  if (!els.homeTitle) return;
  els.homeTitle.textContent = 'Tes vidéos';
  if (libraryProblem) {
    els.homeText.textContent = libraryProblem;
  } else if (count) {
    els.homeText.textContent = 'Ouvre une vidéo pour la revoir et poser tes questions au Copilote.';
  } else {
    els.homeText.textContent = 'Aucune vidéo pour le moment.';
  }
  renderLegacyHint();
}

/**
 * La vidéo est la fenêtre principale. Elle apparaît dès qu'un tutoriel est
 * sélectionné, en mode aperçu (première frame) avec un overlay de lecture.
 * Le lecteur suit la sélection : changer de tutoriel recharge la source.
 * mountVideo détruit l'URL précédente, une seule vit à la fois.
 */
function renderVideo() {
  if (!els.videoCard || !els.videoPlayer) return;
  if (!selectedPath) {
    els.videoCard.style.display = 'none';
    destroyVideo();
    return;
  }
  els.videoCard.style.display = '';
  if (mountedVideoPath !== selectedPath && !videoMount) {
    mountVideo(selectedPath);
  }
  // La vidéo conserve son lecteur natif, indépendant du rejeu par défaut.
  els.videoPlayer.controls = true;
  // [Claude] — 2026-11-27 — Menu « ⋮ » du lecteur natif vidé : son « Télécharger » et son plein écran
  // (inopérant dans l'app) faisaient croire que c'était là qu'on agrandissait ; l'agrandissement est le
  // bouton en haut à droite de la vidéo.
  els.videoPlayer.setAttribute('controlslist', 'nodownload nofullscreen noremoteplayback noplaybackrate');
  els.videoPlayer.disablePictureInPicture = true;
  els.videoPlayer.setAttribute('disablepictureinpicture', '');
}

function renderFormat() {
  if (!els.format) return;
  els.format.innerHTML = '';
  // [Claude] — 2026-11-27 — Narcisse : « l'utilisateur n'a pas besoin de savoir que ça a été lu à l'image + son ;
  // c'est fait en amont, on le laisse en amont ». L'encart n'est plus affiché sur la vidéo.
  els.format.style.display = 'none';
  if (!analysis) return;

  const fromV2n = analysis.source === 'v2n';
  const fromImage = fromV2n || analysis.source === 'video';
  const checkedBySound = fromImage && analysis.soundCheck?.reliable;
  els.format.appendChild(el('span', {
    className: `pedagogie-badge ${fromImage ? 'is-image' : 'is-audio'}`,
    text: fromV2n ? 'Lu à l\'image (V2N)' : (fromImage ? (checkedBySound ? 'Lu à l\'image + son' : 'Lu à l\'image') : 'Lu au son'),
  }));
  els.format.appendChild(el('span', {
    className: 'pedagogie-format-text',
    text: fromImage
      ? `${analysis.stats.segmentCount} accords relevés sur ${formatTime(analysis.stats.duration)}.${analysis.soundCheck ? ` ${soundCheckSentence(analysis.soundCheck)}` : ''}`
      : 'Lecture du clavier lumineux indisponible. Le relevé s’appuie sur le son.',
  }));
}

/**
 * Frise des accords relevés, sous la vidéo : un clic place la vidéo à l'accord ;
 * l'accord en cours et ceux du passage dont parle le Copilote sont marqués.
 */
/**
 * Panneau du Copilote : la conversation y est amarrée quand la vue est affichée, et
 * le Copilote passe en mode tutoriel sur ce tuto. Une ligne dit ce qu'il sait (ou
 * pas encore) de la vidéo.
 */
function renderCopilotPanel() {
  if (!els.copilotPanel) return;
  const name = selectedPath ? tutorialTitle(selectedPath) : '';
  if (els.copilotName) els.copilotName.textContent = name;
  // [Claude] — 2026-10-03 — Le Copilote ne s'ouvre que sur un tuto analysé (Narcisse : « tant
  // que l'analyse […] n'a pas été faite, je ne peux pas lui demander de reproduire ce que le
  // pianiste joue ») : avant, l'écran d'attente couvre le tuto et le dit.
  const ready = Boolean(selectedPath && analysis);
  copilotRail?.update(ready);
  let notice = '';
  if (ready && !analysis.coverage && !analysis.noteEvents?.length) notice = 'Le clavier n\'a pas pu être lu à l\'image : le Copilote connaît les accords (lus au son), pas les notes exactes du pianiste.';
  if (els.copilotNotice) {
    els.copilotNotice.textContent = notice;
    els.copilotNotice.hidden = !notice;
  }
  if (viewActive && ready && els.copilotSlot) {
    dockCopilot(els.copilotSlot);
    if (announcedPath !== selectedPath) {
      announcedPath = selectedPath;
      document.dispatchEvent(new CustomEvent('copilot-open-tutorial', { detail: { path: selectedPath } }));
    }
  }
}

/** « 2 min 05 s » écoulées. */
function elapsedText(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  return m ? `${m} min ${String(total % 60).padStart(2, '0')} s` : `${total} s`;
}

/**
 * [Claude] — 2026-10-03 — L'écran d'attente du tuto ouvert, comme celui du Studio et de
 * l'Analyse : ce qui se fait (étape), depuis combien de temps, et qu'on peut aller ailleurs.
 * Il dit aussi pourquoi un tuto ne sera pas analysé (trop long) ou ne l'a pas été (erreur).
 */
function renderReading() {
  const box = els.reading;
  if (!box) return;
  const path = selectedPath;
  const status = tutorialStatus(path);
  const failed = lastFailure?.path === path && !analysis && status !== 'reading' && status !== 'waiting';
  const job = path && pendingJobForPath(path);
  const inline = document.getElementById('pedagogie-reading-inline');
  const stop = document.getElementById('pedagogie-stop-analysis');
  if (inline) {
    inline.hidden = !analysis?.coverage;
    inline.querySelector('span').textContent = analysis?.coverage ? coverageText(analysis.coverage, analysis.stats.duration) : '';
  }
  const cancelActions = analysis?.coverage ? inline : document.getElementById('pedagogie-reading-actions');
  if (stop && cancelActions && stop.parentElement !== cancelActions) cancelActions.append(stop);
  if (stop) stop.hidden = !job || job.state === 'choice';
  const show = Boolean(path) && !analysis && status !== 'ready' && status !== 'choice';
  const overlayParent = job?.chapters?.length ? els.main : els.split;
  if (overlayParent && box.parentElement !== overlayParent) overlayParent.append(box);
  box.hidden = !show;
  if (!show) return;
  const name = tutorialTitle(path);
  let title = 'Analyse de la vidéo';
  let step = '';
  let elapsed = '';
  let hint = 'Tu peux aller dans les autres onglets, ou revenir à tes vidéos : l\'analyse continue. Le Copilote s\'ouvrira quand elle sera finie.';
  let still = false;
  if (status === 'reading') {
    const reading = pendingJobForPath(path);
    step = reading.step || 'Préparation…';
    elapsed = `Depuis ${elapsedText(Date.now() - reading.startedAt)}`;
  } else if (status === 'waiting') {
    title = 'Analyse en attente';
    const current = activeJob();
    const other = current?.path !== path ? current?.title : null;
    step = other ? `« ${other} » est en cours d'analyse.` : 'Préparation…';
  } else if (failed) {
    title = 'L\'analyse n\'a pas abouti';
    step = lastFailure.status?.message || '';
    hint = lastFailure.status?.details || '';
    still = true;
  } else if (status === 'tooLong') {
    title = 'Vidéo trop longue';
    const d = Number(cards[path]?.duration) || Number(els.videoPlayer?.duration);
    step = `Cette vidéo dure ${cardDuration(d)}. ${TUTORIAL_LIMIT_MESSAGE}`;
    hint = '';
    still = true;
  } else {
    step = 'Ouverture…';
  }
  box.classList.toggle('is-still', still);
  if (els.readingTitle) els.readingTitle.textContent = title;
  if (els.readingName) els.readingName.textContent = name;
  if (els.readingStep) els.readingStep.textContent = step;
  if (els.readingElapsed) els.readingElapsed.textContent = elapsed;
  if (els.readingHint) {
    els.readingHint.textContent = hint;
    els.readingHint.hidden = !hint;
  }
  if (els.readingRetry) els.readingRetry.hidden = !failed;
}

/**
 * [Claude] — 2026-10-03 — « « Amazing Grace » est prêt » : visible depuis n'importe quel
 * onglet (on a pu aller ailleurs pendant l'analyse) ; un clic ouvre le tuto.
 */
let toastTimer = null;
function showReadyToast(path) {
  // [Claude] — 2026-12-04 — Dans l'onglet Copilote IA, la pièce jointe dit déjà « Prêt » et « Vue tuto » l'ouvre :
  // pas de seconde annonce (règle de Narcisse : aucune répétition).
  if (document.documentElement.dataset.appTab === 'copilot') return;
  if (typeof document === 'undefined' || !document.body) return;
  let toast = document.getElementById('pedagogie-ready-toast');
  if (!toast) {
    toast = el('button', { id: 'pedagogie-ready-toast', className: 'pedago-ready-toast', type: 'button' });
    document.body.appendChild(toast);
  }
  const name = tutorialTitle(path);
  toast.textContent = '';
  toast.appendChild(el('strong', { text: `« ${name} » est prêt` }));
  toast.appendChild(el('span', { text: 'Pédagogie IA · ouvrir' }));
  toast.onclick = () => {
    toast.hidden = true;
    openTutorialAnywhere(path);
  };
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 15000);
}

/**
 * Ouvre un tuto depuis n'importe quel onglet. [Claude] — 2026-12-04 — Pédagogie IA est la « Vue tuto » de l'onglet
 * Copilote IA : on y passe, puis on ouvre la vue et le tuto.
 */
export function openTutorialAnywhere(path, { chooseRegion = false } = {}) {
  if (document.documentElement.dataset.appTab !== 'copilot') {
    document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab: 'copilot' } }));
  }
  if (!viewActive) document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'pedagogie' } }));
  if (!path) {
    if (selectedPath) closeTutorial();
    return;
  }
  if (selectedPath !== path) selectTrack(path);
  else restoreGalleryTutorial(path);
  if (chooseRegion && !pendingJobForPath(path)?.chapters?.length) {
    choosingAnalysisRegion = true;
    renderPassageBar();
  }
}

/** Message de l'accueil (import d'une vidéo). */
function homeNotice(message, tone = 'info') {
  if (!els.homeNotice) return;
  els.homeNotice.textContent = message || '';
  els.homeNotice.dataset.tone = tone;
  els.homeNotice.hidden = !message;
}

/**
 * Le passage dont parle le pianiste : la plage qu'il a choisie (Début / Fin), sinon les
 * 30 dernières secondes avant l'instant de la vidéo.
 */
function currentWindow() {
  const video = els.videoPlayer;
  return passageWindow(video?.currentTime, { length: FOLLOW_SECONDS, fixed: passage, duration: video?.duration });
}

/**
 * « Passage 1:22 → 1:42 » en haut du panneau du Copilote (lecture seule : on le règle sous la
 * vidéo), les accords marqués sur la frise, et la barre du passage qui suit la vidéo.
 */
function updateMoment() {
  if (!els.moment) return;
  if (els.moment.hidden === Boolean(selectedPath)) els.moment.hidden = !selectedPath;
  if (!selectedPath) return;
  const win = currentWindow();
  if (els.momentRange) {
    const label = win?.chosen ? 'Regarde le passage choisi sous la vidéo' : 'Suit la vidéo';
    const title = win
      ? (win.chosen ? 'Le passage que tu as choisi sous la vidéo : c\'est celui dont tu parles au Copilote.' : `Les ${FOLLOW_SECONDS} dernières secondes de la vidéo : « ici », « ce qu'il vient de faire ». Choisis un passage sous la vidéo pour le fixer.`)
      : '';
    if (els.momentRange.textContent !== label) els.momentRange.textContent = label;
    if (els.momentRange.title !== title) els.momentRange.title = title;
  }
  const now = Number(els.videoPlayer?.currentTime) || 0;
  timeline?.update({ now });
}

/**
 * [Claude] — 2026-10-03 — Ce que fait le prof, moment par moment (teacher-activity.js) : il
 * joue, il parle, les deux. Ses notes jouées, sans celles que sa voix fait naître quand il
 * parle (vidéo de Narcisse : 150 « notes » transcrites de sa voix, rejouées en vrille).
 * Calculé à la lecture, une fois par relevé affiché : les relevés déjà gardés en profitent
 * sans être refaits.
 * @returns {{spans: object[], played: object[], cleaned: object[], filterChords: boolean}|null}
 */
let activityCache = null;
// [Claude] — 2026-10-04 — La structure du tuto (sa boucle), calculée une fois par relevé.
let structureCache = null;

/**
 * [Claude] — 2026-10-04 — La structure du morceau (song-structure.js) : la boucle, ses
 * parties, ses accords de passage et ses remplacements (Narcisse : « Quand je demande la
 * progression, […] ce que je demande en réalité, c'est la structure de la musique »).
 */
function tutorialStructure(chords, notes) {
  // [Claude] — 2026-10-16 — La tonalité que le prof ANNONCE à voix haute l'emporte sur celle que le
  // moteur devine, tant que ce qu'il joue la soutient. Mesuré sur « Passing chords… Drop 2 » : il dit
  // « the key of C sharp », le moteur devinait La♭ majeur, et tous les degrés rendus au Copilote
  // étaient décalés d'une quinte (« 4 → 1 » là où le tuto montre « 1 → 5 »). Garde-fou mesuré : la
  // vidéo de salsa annonce Sol mineur mais joue en Si mineur, et c'est le jeu qui gagne.
  const said = spokenKeyFor(readSpokenTheory(narrationView.map((n) => ({ start: n.start, end: n.end, text: n.text }))), 0, Number(analysis?.stats?.duration) || Infinity);
  const key = detectedKey || announcedKey(said, chords) || null;
  if (structureCache && structureCache.analysis === analysis && structureCache.chords === chords.length && structureCache.key === key) return structureCache.structure;
  let structure = null;
  try {
    structure = songStructure({ chords, notes, key });
  } catch (err) {
    console.warn('[Pedagogie] Structure non calculée :', err);
  }
  structureCache = { analysis, chords: chords.length, key, structure };
  return structure;
}

/** La tonalité annoncée, si les accords joués la soutiennent au moins aussi bien que la devinée. */
function announcedKey(said, chords) {
  if (!said || !chords?.length) return null;
  try {
    const tokens = harmonicTokens(chords);
    if (tokens.length < 2) return null;
    const text = spokenKeyText(said.pc, said.minor);
    const candidate = structureKey(text);
    const measured = structureKey(null, tokens);
    if (candidate.rootPc === measured.rootPc && candidate.minor === measured.minor) return null;
    return keyCoverage(candidate, tokens) >= keyCoverage(measured, tokens) - 0.05 ? text : null;
  } catch (_) {
    return null;
  }
}
function teacherView() {
  if (!analysis) return null;
  if (analysis.coverage) return { cleaned: analysis.noteEvents, played: analysis.noteEvents, spans: analysis.activity, filterChords: false };
  if (activityCache && activityCache.analysis === analysis && activityCache.narration === narrationView) return activityCache.view;
  const notes = Array.isArray(analysis.noteEvents) ? analysis.noteEvents : [];
  const source = analysis.notesSource || (analysis.source === 'audio' ? 'son' : 'image');
  const view = teacherActivity({ notes, speech: narrationView, source, start: 0 });
  // Sans notes du prof, rien ne dit quand il joue : les accords restent tous.
  view.filterChords = view.cleaned.length > 0;
  activityCache = { analysis, narration: narrationView, view };
  return view;
}

/**
 * [Claude] — 2026-09-25 — Tout ce que le Copilote doit savoir du tutoriel analysé :
 * nom, tonalité, grille datée, parole du professeur, d'où vient le relevé, frise
 * compacte des notes jouées (et les notes elles-mêmes, pour ses outils : rejouer un
 * passage, le montrer au clavier). [Claude] — 2026-10-03 — Et le MOMENT : l'instant
 * de la vidéo et le passage que le pianiste désigne par « ici » (tutorial-moment.js).
 * @returns {object|null}
 */
export function getPedagogieCopilotContext() {
  if (!selectedPath || !analysis) return null;
  const view = teacherView();
  const allChords = analysis.segments
    .filter((s) => s.chord?.resolved)
    .map((s) => ({ start: s.start, end: s.end, label: s.chord.label, midis: s.midis }));
  // [Claude] — 2026-10-03 — Ses notes jouées, et les accords des moments où il joue.
  const chords = view.filterChords ? chordsWhilePlaying(allChords, view.spans) : allChords;
  // [Claude] — 2026-10-04 — Pour la structure, pas les « accords » d'une seule note : une note
  // de mélodie que la lecture du clavier nomme comme un accord (« A », « A# » sur
  // « L'Éternel est bon »). Un accord lu au son n'a pas de notes (midis vide) : il reste.
  const solidChords = analysis.segments
    .filter((s) => s.chord?.resolved && !(Array.isArray(s.midis) && s.midis.length > 0 && new Set(s.midis.map((m) => ((m % 12) + 12) % 12)).size < 2))
    .map((s) => ({ start: s.start, end: s.end, label: s.chord.label }));
  const structureChords = view.filterChords ? chordsWhilePlaying(solidChords, view.spans) : solidChords;
  const noteEvents = view.played;
  const rawNotes = Array.isArray(analysis.noteEvents) ? analysis.noteEvents.length : 0;
  const bars = Boolean(analysis.rollRevision);
  const heardToo = analysis.soundCheck?.reliable ? (bars ? ', recoupé avec le son pour les nuances'
    : ', recoupé avec le son (octaves, notes manquées et glissandos)') : '';
  const sourceLabel = analysis.source === 'v2n' ? `lu à l'image (vrai clavier filmé, V2N)${heardToo}`
    : analysis.source === 'video' ? `lu à l'image (${bars ? 'barres défilantes' : 'clavier dessiné'})${heardToo}`
      : `lu au son (accords)${analysis.notesSource === 'son' ? ' ; notes transcrites depuis le son' : ''}`;
  const transcript = narrationView.map(({ start, end, text }) => ({ start, end, text }));
  const video = els.videoPlayer;
  const duration = Number.isFinite(video?.duration) ? video.duration : analysis.stats?.duration;
  const long = isLongTutorialContext({ coverage: analysis.coverage, duration });
  return {
    type: 'tutorial',
    path: selectedPath,
    name: tutorialTitle(selectedPath),
    key: detectedKey,
    chords,
    analysisChords: chords,
    fromSound: !['video', 'v2n'].includes(analysis.source) || /selon le passage/.test(analysis.notesSource || ''),
    transcript,
    narration: analysis.narration,
    sourceLabel,
    notesTimeline: long ? [] : compactTimeline(noteEvents, chords),
    noteEvents,
    structure: long ? null : tutorialStructure(structureChords, noteEvents),
    pedals: measuredTutorialPedals(analysis),
    activity: view.spans,
    activitySummary: long ? null : activitySummary(view.spans, { max: 40 }),
    notesUnavailable: rawNotes ? null : (notesUnavailable || (analysis.source === 'audio'
      ? 'le clavier n\'est pas lisible à l\'image (pianiste filmé de côté ?) et la transcription des notes au son n\'a rien donné'
      : 'aucune note lue')),
    duration, now: video?.currentTime, coverage: analysis.coverage, chapters: analysis.chapters,
    moment: momentContext({
      now: video?.currentTime,
      length: FOLLOW_SECONDS,
      fixed: passage,
      duration: video?.duration,
      chords,
      noteEvents,
      transcript,
      activity: view.spans,
    }),
  };
}

export function coverVideoFrame() {
  const video = els.videoPlayer;
  if (!viewActive || !analysis || mountedVideoPath !== selectedPath || !video || video.paused || video.ended
    || tutorialTransport?.isReplay() || document.documentElement.dataset.appTab !== 'copilot') return null;
  return { path: selectedPath, reading: analysis, seconds: video.currentTime };
}

/** Fait sauter la lecture vidéo à un instant, si le lecteur est là. */
function seekVideo(seconds, play = true) {
  tutorialTransport?.videoMode();
  if (!els.videoPlayer || !Number.isFinite(seconds)) return;
  try {
    els.videoPlayer.currentTime = Math.max(0, seconds);
    if (play) els.videoPlayer.play?.().catch(() => { /* lecture bloquée : le seek reste utile */ });
    else els.videoPlayer.pause();
  } catch (_) { /* lecteur pas encore prêt : le clic n'est pas une erreur */ }
  updateMoment();
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

/** Initialise l'écran Pédagogie IA. Appelé une fois par main.js. */
export function initPedagogieTab() {
  els.root = document.getElementById('practice-view-pedagogie');
  if (!els.root) return;
  subscribe(onTutorialJob);
  void resumePendingTutorials().catch((err) => console.warn('[Pedagogie] reprise indisponible :', err.message));
  // [Claude] — 2026-09-25 — Le Copilote lit le tutoriel par le registre (sans importer cet écran).
  registerCopilotContext('tutorial', getPedagogieCopilotContext);

  els.importBtn = document.getElementById('pedagogie-import-btn');
  els.legacyHint = document.getElementById('pedagogie-legacy-hint');
  els.libraryList = document.getElementById('pedagogie-library-list');
  els.libraryCount = document.getElementById('pedagogie-library-count');
  els.libraryCountAll = document.getElementById('pedagogie-library-count-all');
  els.librarySearch = document.getElementById('pedagogie-library-search');
  els.libraryFilters = document.getElementById('pedagogie-library-filters');
  els.home = document.getElementById('pedagogie-home');
  els.homeTitle = document.getElementById('pedagogie-home-title');
  els.homeText = document.getElementById('pedagogie-home-text');
  els.homeGrid = document.getElementById('pedagogie-home-grid');
  els.galleryUndo = document.getElementById('pedagogie-gallery-undo');
  try {
    const saved = JSON.parse(localStorage.getItem(GALLERY_REMOVED_KEY) || '[]');
    if (Array.isArray(saved)) removedTutorials = saved.filter((entry) => typeof entry?.path === 'string');
  } catch (_) { /* Les préférences précédentes sont illisibles. */ }
  document.addEventListener('tutorial-gallery-reopen', ({ detail }) => restoreGalleryTutorial(detail.path, detail.key));
  els.galleryAdd = document.getElementById('pedagogie-gallery-add');
  els.galleryOptions = document.getElementById('pedagogie-gallery-options');
  els.galleryOptionsMenu = document.getElementById('pedagogie-gallery-options-menu');
  const galleryAddBtn = document.getElementById('pedagogie-gallery-add-btn');
  const galleryAddMenu = document.getElementById('pedagogie-gallery-add-menu');
  if (galleryAddBtn && galleryAddMenu) {
    void import('../pedagogie/copilot-attach-ui.js').then(({ bindGalleryAddMenu }) =>
      bindGalleryAddMenu(galleryAddBtn, galleryAddMenu, onGalleryAddResult, (err) => homeNotice(err.message, 'error')));
  }
  els.speed = document.getElementById('pedagogie-speed');
  els.metronome = document.getElementById('pedagogie-metronome');
  els.redoBtn = document.getElementById('pedagogie-redo-btn');
  els.split = document.getElementById('pedagogie-split');
  els.main = document.getElementById('pedagogie-main');
  // [Claude] — 2026-10-03 — L'écran d'attente de l'analyse, et le message de l'accueil.
  els.reading = document.getElementById('pedagogie-reading');
  els.readingTitle = document.getElementById('pedagogie-reading-title');
  els.readingName = document.getElementById('pedagogie-reading-name');
  els.readingStep = document.getElementById('pedagogie-reading-step');
  els.readingElapsed = document.getElementById('pedagogie-reading-elapsed');
  els.readingHint = document.getElementById('pedagogie-reading-hint');
  els.readingRetry = document.getElementById('pedagogie-reading-retry');
  els.homeNotice = document.getElementById('pedagogie-home-notice');
  els.status = document.getElementById('pedagogie-status');
  els.format = document.getElementById('pedagogie-format');
  els.videoCard = document.getElementById('pedagogie-video-card');
  els.videoPlayer = document.getElementById('pedagogie-video-player');
  videoZoom = bindTutorialVideoZoom({
    root: els.root,
    frame: document.getElementById('pedagogie-video-frame'),
    column: els.main,
    button: document.getElementById('pedagogie-video-size'),
  });
  // [Claude] — 2026-10-03 — La frise se replie (repliée par défaut), et la barre du passage.
  els.passage = document.getElementById('pedagogie-passage');
  els.timelineMount = document.getElementById('pedagogie-timeline');
  els.timelineTip = document.getElementById('pedagogie-timeline-tip');
  els.regionChip = document.getElementById('pedagogie-region-chip');
  els.analysisManual = document.getElementById('pedagogie-analysis-manual');
  els.analysisStart = document.getElementById('pedagogie-analysis-start');
  els.analysisEnd = document.getElementById('pedagogie-analysis-end');
  els.analysisAdd = document.getElementById('pedagogie-analysis-add');
  els.analysisRanges = document.getElementById('pedagogie-analysis-ranges');
  els.analysisError = document.getElementById('pedagogie-analysis-range-error');
  els.analysisSummary = document.getElementById('pedagogie-analysis-summary');
  els.analysisSubmit = document.getElementById('pedagogie-analyze-selection');
  if (els.analysisError) els.analysisError.textContent = 'Saisis un début et une fin en m:ss, dans la durée de la vidéo.';
  els.passageLoop = document.getElementById('pedagogie-passage-loop');
  els.passageFollow = document.getElementById('pedagogie-passage-follow');
  els.videoActions = document.getElementById('pedagogie-video-actions');
  els.calibrateBtn = document.getElementById('pedagogie-calibrate-btn');
  els.copilotPanel = document.getElementById('pedagogie-copilot-panel');
  els.copilotName = document.getElementById('pedagogie-copilot-name');
  els.copilotNotice = document.getElementById('pedagogie-copilot-notice');
  els.copilotSlot = document.getElementById('pedagogie-copilot-slot');
  els.moment = document.getElementById('pedagogie-moment');
  els.momentRange = document.getElementById('pedagogie-moment-range');

  els.importBtn?.addEventListener('click', () => { importVideo(); });
  els.librarySearch?.addEventListener('input', () => { libraryQuery = els.librarySearch.value; renderLibraryDrawer(); });
  els.libraryFilters?.addEventListener('click', (e) => {
    const button = e.target.closest('[data-library-filter]');
    if (!button) return;
    libraryFilter = button.dataset.libraryFilter;
    for (const b of els.libraryFilters.querySelectorAll('[data-library-filter]')) {
      const on = b === button;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    }
    renderLibraryDrawer();
  });
  els.readingRetry?.addEventListener('click', () => { analyzeSelected(); });
  const optionsButton = document.getElementById('pedagogie-options-btn');
  const optionsMenu = document.getElementById('pedagogie-options-menu');
  const menuItems = () => [...optionsMenu.querySelectorAll('[role="menuitem"]')].filter((item) => !item.hidden && !item.disabled);
  const closeOptions = () => {
    if (optionsMenu.hidden) return;
    optionsMenu.hidden = true;
    optionsButton.setAttribute('aria-expanded', 'false');
    optionsButton.focus({ preventScroll: true });
  };
  const openOptions = (last = false) => {
    optionsMenu.hidden = false;
    optionsButton.setAttribute('aria-expanded', 'true');
    const items = menuItems();
    (last ? items.at(-1) : items[0])?.focus();
  };
  optionsButton.addEventListener('click', () => optionsMenu.hidden ? openOptions() : closeOptions());
  optionsButton.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    openOptions(event.key === 'ArrowUp');
  });
  optionsMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeOptions();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const items = menuItems();
      const index = items.indexOf(document.activeElement);
      items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (event.key === 'Tab') closeOptions();
  });
  optionsMenu.addEventListener('click', (event) => {
    if (event.target.closest('[role="menuitem"]')) closeOptions();
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.pedago-options')) closeOptions();
  });
  document.addEventListener('app-switch-training-view', closeOptions);
  els.redoBtn?.addEventListener('click', () => { analyzeSelected(); });
  // [Refonte Astra 12/09] — Le bouton « Calibrer le clavier (V2N) » avait été
  // retiré de l'écran. [Claude] — 2026-09-25 — Il revient, mais seulement quand
  // il sert : V2N installé et un vrai clavier à lire (pas de clavier dessiné
  // reconnu), ou une calibration déjà faite à reprendre.
  els.calibrateBtn?.addEventListener('click', () => { startCalibration(); });
  els.videoPlayer?.addEventListener('click', onCalibrationClick);

  copilotRail = bindTutorialCopilotRail({
    root: els.root, split: els.split, panel: els.copilotPanel, getPath: () => selectedPath,
  });
  tutorialTransport = bindTutorialReplayLink({ root: els.root, video: els.videoPlayer, getPath: () => selectedPath,
    getLatency: () => (getAudioLatency()?.total || 0) / 1000 });
  // TEMPORAIRE (Narcisse, 22/11) : outil de superposition, à retirer.
  devSuperposition = bindDevSuperposition({ root: els.root, video: els.videoPlayer,
    getPath: () => selectedPath, unlink: () => tutorialTransport.videoMode(),
    onStop: () => nowPlaying.notifyStopped('pedagogie-video') });
  document.addEventListener('pedagogie-replay-link', ({ detail }) => {
    if (detail.linked && tutorialTransport.isReplay()) {
      if (devSuperposition.isActive()) devSuperposition.stop();
      nowPlaying.notifyStopped('pedagogie-video');
    }
  });
  // Le passage suit la vidéo.
  for (const type of ['timeupdate', 'seeked', 'loadedmetadata', 'pause']) {
    els.videoPlayer?.addEventListener(type, updateMoment);
  }
  // Fiche du tuto : sa durée, et une vignette prise pendant la lecture s'il n'en a pas.
  els.videoPlayer?.addEventListener('loadedmetadata', rememberDuration);
  els.videoPlayer?.addEventListener('timeupdate', captureThumbnailFromPlayer);
  // « Boucler » : retour au début du passage (et la vitesse reste celle choisie).
  els.videoPlayer?.addEventListener('timeupdate', keepInLoop);
  els.videoPlayer?.addEventListener('ended', keepInLoop);
  els.videoPlayer?.addEventListener('loadedmetadata', applySpeed);
  // La durée de la vidéo donne les listes Début / Fin.
  els.videoPlayer?.addEventListener('loadedmetadata', renderPassageBar);
  const confirmAnalysis = (ranges) => {
    const job = selectedPath && pendingJobForPath(selectedPath);
    if (!job) return;
    pauseVideo();
    if (confirmTutorial(job.id, { ranges, startAt: els.videoPlayer?.currentTime })) {
      resetAnalysisSelection();
      renderPassageBar();
    }
  };
  const stopAnalysis = () => {
    const job = selectedPath && pendingJobForPath(selectedPath);
    if (job) cancel(job.id);
  };
  document.getElementById('pedagogie-stop-analysis')?.addEventListener('click', stopAnalysis);
  document.getElementById('pedagogie-analyze-all')?.addEventListener('click', () => confirmAnalysis(null));
  document.getElementById('pedagogie-analyze-region')?.addEventListener('click', () => {
    choosingAnalysisRegion = true;
    renderPassageBar();
    els.analysisStart?.focus();
  });
  els.analysisSubmit?.addEventListener('click', () => {
    confirmAnalysis(chosenAnalysisRanges(pendingJobForPath(selectedPath)));
  });
  for (const input of [els.analysisStart, els.analysisEnd]) {
    input?.addEventListener('input', () => {
      const duration = pendingJobForPath(selectedPath)?.duration;
      manualDraft = parseTutorialRange(els.analysisStart.value, els.analysisEnd.value, duration);
      renderPassageBar();
    });
  }
  els.analysisAdd?.addEventListener('click', () => {
    if (!manualDraft) return;
    manualRanges.push(manualDraft);
    setManualDraft(null);
    renderManualRanges();
    renderPassageBar();
    els.analysisStart.focus();
  });
  els.passageLoop?.addEventListener('click', () => { toggleLooping(); });
  els.passageFollow?.addEventListener('click', () => { followVideo(); });
  // La barre du passage, sous la vidéo.
  if (els.timelineMount) {
    timeline = createPassageTimeline({
      onSeek: (t, { chapter } = {}) => {
        if (chapter && looping && passage && (t < passage.start || t >= passage.end)) {
          looping = false;
          lastLoopTime = null;
          renderPassageBar();
        }
        seekVideo(t);
      },
      onRegion: (range) => {
        const job = pendingJobForPath(selectedPath);
        if (job?.state === 'choice') {
          if (job.chapters?.length) return;
          const end = range && Math.min(range.end, job.duration);
          setManualDraft(range && range.start < end ? { start: range.start, end } : null);
          renderPassageBar();
        } else if (range) setPassage(range, { flash: false });
        else followVideo();
      },
      onChapter: (index) => {
        if (!chosenChapters.delete(index)) chosenChapters.add(index);
        renderPassageBar();
      },
      onAnalyzeChapter: (chapter) => analyzeSelected(false, [chapter]),
      maxSeconds: MAX_PASSAGE_SECONDS,
      followSeconds: FOLLOW_SECONDS,
    });
    els.timelineMount.appendChild(timeline.root);
  }
  document.getElementById('pedagogie-timeline-tip-ok')?.addEventListener('click', () => hideTimelineTip(true));
  // La largeur du Copilote : la poignée, le bouton, et la part retenue.
  els.resizer = document.getElementById('pedagogie-resizer');
  els.sizeBtn = document.getElementById('pedagogie-copilot-size');
  els.sizeLabel = els.sizeBtn?.querySelector('.pedago-copilot-size-label') || null;
  bindResizer();
  els.sizeBtn?.addEventListener('click', () => setCopilotShare(toggledShare(copilotShare)));
  let savedShare = null;
  try { savedShare = localStorage.getItem(COPILOT_WIDTH_KEY); } catch (_) { savedShare = null; }
  setCopilotShare(storedShare(savedShare), { save: false });

  // [Claude] — 2026-12-07 — Narcisse : écrire au Copilote n'interrompt plus la vidéo ni le rejeu
  // (avant : pause au focus du champ et au clic sur Envoyer ou une étiquette).

  // [Claude] — 2026-12-05 — Un extrait cité par le Copilote (« 0:12–0:18 ») : la vidéo s'ouvre, joue ce
  // passage et s'arrête à sa fin.
  let extractStop = null;
  let navigation = 0;
  async function navigateVideo(e) {
    const { path, start, end } = e.detail || {};
    const play = e.type === 'pedagogie-play-extract';
    if (!Number.isFinite(start) || (play && !(end > start))) return;
    const request = ++navigation;
    const video = els.videoPlayer;
    if (!video) return;
    if (extractStop) video.removeEventListener('timeupdate', extractStop);
    extractStop = null;
    if (path) openTutorialAnywhere(path);
    else if (!viewActive) document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'pedagogie' } }));
    const target = path || selectedPath;
    const ready = () => viewActive && selectedPath === target && mountedVideoPath === target && video.readyState >= 1;
    for (let i = 0; i < 50 && request === navigation && !ready(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (request !== navigation || !ready()) return;
    if (play) {
      extractStop = () => {
        if (mountedVideoPath === target && video.currentTime < end && !video.ended) return;
        if (mountedVideoPath === target) video.pause();
        video.removeEventListener('timeupdate', extractStop);
        extractStop = null;
      };
      video.addEventListener('timeupdate', extractStop);
    }
    seekVideo(start, play);
  }
  document.addEventListener('pedagogie-play-extract', navigateVideo);
  document.addEventListener('pedagogie-open-part', navigateVideo);

  // Un moment cité par le Copilote (« à 1:31 ») place la vidéo.
  document.addEventListener('pedagogie-seek', (e) => {
    const seconds = Number(e.detail?.seconds);
    if (!selectedPath || !Number.isFinite(seconds)) return;
    if (!viewActive) document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'pedagogie' } }));
    seekVideo(seconds);
  });

  document.addEventListener('app-switch-training-view', (e) => {
    const view = e.detail?.view;
    if (view === 'pedagogie') {
      viewActive = true;
      announcedPath = null;
      refreshTutorials();
      render();
      return;
    }
    videoZoom?.close();
    if (viewActive) stopMetronome();
    viewActive = false;
    // La conversation retourne dans l'onglet Copilote quand on y va.
    if (view === 'copilot') undockCopilot();
  });

  render();
  refreshTutorials();
}
