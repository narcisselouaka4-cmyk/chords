import {
  ensureStudioDir,
  getNextTrackId,
  createTrackDir,
  saveOriginal,
  saveMetadata,
  loadMetadata,
  listTracks,
  readOriginalAsBlobUrl,
  readAllStemsAsBlobUrls,
  deleteTrack,
  renameTrack,
} from '../recorder/studio-storage.js';
import { importToLibrary } from './media-library.js';
import { createStemMixer, dbToGain, gainToDb } from '../audio/stem-mixer.js';
import { separateStems, cancelSeparation, getStems, STEMS } from '../audio/stem-separator.js';
import { createPitchShifter } from '../audio/pitch-shifter.js';
import { getAudioContext, connectOutput as connectSynthOutput } from '../audio/simple-synth.js';
import { nowPlaying, goToPlayback } from '../audio/now-playing.js';
import { formatMediaDuration, isValidMediaDuration } from './media-format.js';
import { buildFileContextText } from './file-context.js';
import { applyStudioSidebarState } from './studio-view-state.js';
import { getSkin } from './refonte/skin-manager.js';
import { notify } from './components/app-notify.js';
import { createTrackWheel } from './components/track-wheel.js';
import { effectiveGain, encodeWav, transcriptionToEvents, exportFileName, renderMix } from './studio-export.js';
import { buildMidiFile } from '../recorder/serializer.js';

/**
 * Lit un fichier audio via IPC et retourne un ArrayBuffer brut.
 * Évite fetch(blob:) qui est bloqué par la Content Security Policy d'Electron.
 */
async function readAudioFile(path) {
  if (!window.electronAPI?.files?.readBinary) {
    throw new Error('readBinary IPC non disponible');
  }
  const bytes = await window.electronAPI.files.readBinary(path);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

let mixer = null;
let currentBlobUrl = null;
let isPlaying = false;
let studioPaused = false;
let playAttempt = null;
let updateInterval = null;
let tracks = [];
let currentTrack = null;

// [OpenCode] — 2026-07-04 — État transposition / waveform de l'onglet Studio
let transpose = 0;
let audioWavPath = null;
let waveformData = null;
let originalStemsBlobUrls = null;
let originalStemsPaths = null;
let regionStart = 0;
let regionEnd = null;
let regionConfirmed = false;
// [Refonte v2/Global] — « Boucler la région » (relais §2). Quand true, atteindre
// regionEnd relance la lecture à regionStart au lieu de mettre en pause.
let loopRegion = false;
let isDraggingHandle = null;
let isAudioOnly = false;
let mediaDuration = 0;
let isAudioReady = false;
let pendingTranspose = 0;
let isLoadingTrack = false;
let currentWaveformTrackId = null;

// UX Studio en 4 étapes : 0=accueil, 1=ciblage, 2=traitement, 3=lecture pro
let studioStage = 0;
let isProcessing = false;
let processingJobId = null;
let pendingRegion = null;

// Réarchitecture audio : lecteur vidéo visible + lecteur audio unique (timing + son).
// [Claude] — 2026-07-07 — Unification du timing et du son sur un seul élément audio
// pour éliminer les décalages entre curseur visuel et audio réel.
let playerVideo = null;
let playerAudio = null;
let audioBlobUrl = null;
let videoBlobUrl = null;
let syncRafId = null;
/** Vidéo : dérive tolérée avant un recalage (s), et délai minimal entre deux recalages (ms). */
const VIDEO_DRIFT_TOLERANCE = 0.12;
const VIDEO_RESYNC_COOLDOWN_MS = 800;
let lastVideoResyncAt = 0;
/** Barre de lecture tenue par l'utilisateur : la boucle n'écrase pas sa position. */
let isScrubbing = false;
/** Largeur de la waveform, tenue à jour par un ResizeObserver (pas de mesure à chaque image). */
let waveformWidth = 0;

// AudioContext partagé pour le Studio (pitch-shift via MediaElementSourceNode)
let studioAudioCtx = null;
let studioDestination = null;
let mediaElementSource = null;
let pitchShifterNode = null;
let studioVolumeDb = 0;

// Lecteurs audio/vidéo de l'Étape 1 (avant séparation en stems).
let masterPlayer = null;        // lecteur AudioBuffer natif (fichier WAV décodé)
let masterAudioBuffer = null;   // AudioBuffer décodé pour le masterPlayer
let masterAudioUrl = null;      // blob URL du fichier audio source
let html5Audio = null;          // lecteur HTML5 audio natif (fallback M4A/AAC)
let html5AudioCanPlay = false;  // flag prêt du lecteur HTML5 audio
let html5AudioReadyPromise = null;
let html5AudioResolve = null;

// [Claude] — 2026-07-07 — État du Screen Recorder intégré au Studio.
// [Claude] — 2026-10-13 — Replié par défaut dès qu'un morceau est ouvert (la vidéo gagne la place) ;
// le choix du pianiste est gardé d'une ouverture à l'autre.
const LIBRARY_COLLAPSED_KEY = 'pjc.studio.libraryCollapsed';
let isLeftPanelCollapsed = (() => { try { return localStorage.getItem(LIBRARY_COLLAPSED_KEY) !== '0'; } catch { return true; } })();
let isRecording = false;
let countdownTimeout = null;

const els = {
  importBtn: document.getElementById('studio-import-btn'),
  trackList: document.getElementById('studio-track-list'),
  // [Refonte Studio 02/10] — écran d'accueil de l'étape 0.
  wheelRoot: document.getElementById('studio-wheel'),
  heroImportBtn: document.getElementById('studio-hero-import-btn'),
  heroLibraryBtn: document.getElementById('studio-hero-library-btn'),
  studioCenter: document.querySelector('.studio-center'),
  playerWrap: document.getElementById('studio-player-wrap'),
  playerVideoContainer: document.getElementById('studio-video-container'),
  playerAudioContainer: document.getElementById('studio-audio-container'),
  player: null,        // référence au <video> visible (UI/timing)
  playerAudio: null,   // référence au <audio> caché (son)
  audioBackdrop: document.getElementById('studio-audio-backdrop'),
  backdropTitle: document.getElementById('studio-backdrop-title'),
  playBtn: document.getElementById('studio-play-btn'),
  stopBtn: document.getElementById('studio-stop-btn'),
  prevBtn: document.getElementById('studio-prev-btn'),
  progress: document.getElementById('studio-progress'),
  time: document.getElementById('studio-time'),
  volume: document.getElementById('studio-volume'),
  transposeControl: document.getElementById('studio-transpose-control'),
  transposeInput: document.getElementById('studio-transpose'),
  transposeMinus: document.getElementById('studio-transpose-minus'),
  loopRegion: document.getElementById('studio-loop-region'),
  transposePlus: document.getElementById('studio-transpose-plus'),
  separateBtn: document.getElementById('studio-separate-btn'),
  separateBtnCenter: document.getElementById('studio-separate-btn-center'),
  separateStatus: document.getElementById('studio-separate-status'),
  centerHeader: document.getElementById('studio-center-header'),
  centerTitle: document.getElementById('studio-center-title'),
  stemsSection: document.getElementById('studio-stems-section'),
  stemsBottom: document.getElementById('studio-stems-bottom'),
  stemsListBottom: document.getElementById('studio-stems-list-bottom'),
  stemsBottomStatus: document.getElementById('studio-stems-bottom-status'),
  stageOverlay: document.getElementById('studio-stage-overlay'),
  processingOverlay: document.getElementById('studio-processing-overlay'),
  processingLabel: document.getElementById('studio-processing-label'),
  processingCancel: document.getElementById('studio-processing-cancel'),
  processingBar: document.getElementById('studio-processing-bar'),
  stemsList: document.getElementById('studio-stems-list'),
  studioStatus: document.getElementById('studio-status-text'),
  waveformWrap: document.getElementById('studio-waveform-wrap'),
  waveform: document.getElementById('studio-waveform'),
  region: document.getElementById('studio-region'),
  playhead: document.getElementById('studio-playhead'),
  handleStart: document.getElementById('studio-handle-start'),
  handleEnd: document.getElementById('studio-handle-end'),
  handleRail: document.getElementById('studio-handle-rail'),
  gripStart: document.getElementById('studio-handle-grip-start'),
  gripEnd: document.getElementById('studio-handle-grip-end'),
  regionInfo: document.getElementById('studio-region-info'),
  resetRegionBtn: document.getElementById('studio-reset-region'),
  confirmRegionBtn: document.getElementById('studio-confirm-region'),
  backRegionBtn: document.getElementById('studio-back-region'),
  mediaContext: document.getElementById('studio-media-context'),
  transposeStatus: document.getElementById('studio-transpose-status'),
  sidebarLeft: document.getElementById('studio-sidebar-left'),
  tracksHeader: document.getElementById('studio-tracks-header'),
  collapseLeftBtn: document.getElementById('studio-collapse-left'),
  collapseTabBtn: document.getElementById('studio-collapse-tab'),
  recordBtn: document.getElementById('studio-record-btn'),
  recordCountdown: document.getElementById('studio-record-countdown'),
  recordCountdownNumber: document.getElementById('studio-record-countdown-number'),
  recordingIndicator: document.getElementById('studio-recording-indicator'),
};

function formatDuration(seconds) {
  // Lot B — délègue au formateur robuste partagé. Gère NaN, Infinity,
  // négatifs et bornage. Conservé pour ne pas toucher tous les sites d'appel.
  return formatMediaDuration(seconds);
}

function updateTransposeUI() {
  if (els.transposeInput) els.transposeInput.value = String(transpose);
}

function setStatus(message) {
  // Affichage prioritaire dans la zone d'état dédiée du Studio (sidebar droite).
  if (els.studioStatus) {
    els.studioStatus.textContent = message;
    els.studioStatus.style.display = message ? '' : 'none';
  }
  // Fallback sur la barre de status globale.
  const statusBar = document.getElementById('status-bar');
  if (statusBar) statusBar.textContent = message;
}

function setTransposeControlsEnabled(enabled) {
  if (els.transposeInput) els.transposeInput.disabled = !enabled;
  if (els.transposeMinus) els.transposeMinus.disabled = !enabled;
  if (els.transposePlus) els.transposePlus.disabled = !enabled;
}

export function initStudioTab() {
  // L'état vide doit être visible même si l'initialisation audio échoue ensuite.
  updateStudioStage(0);
  ensureStudioAudioContext();
  mixer = createStemMixer(studioAudioCtx, readAudioFile);
  mixer.setOnProgress((current, duration) => {
    updateProgressUI(current, duration);
  });

  bindPlayer();
  bindStems();
  bindWaveform();
  bindCropButtons();
  bindScreenRecorder();
  refreshTrackList();

  document.addEventListener('app-switch-tab', (e) => {
    if (e.detail?.tab === 'studio') {
      if (!currentTrack) updateStudioStage(0);
      refreshTrackList();
    }
  });

  // Redessiner la waveform au changement de thème (clair ↔ sombre).
  // Le canvas est rasterisé avec la couleur du thème courant via getComputedStyle ;
  // sans redraw, il garde l'ancienne couleur et devient invisible sur le nouveau fond.
  window.addEventListener('app-theme-changed', () => {
    if (waveformData) renderWaveform();
  });

  // [Refonte v2/Global] — réorganise le DOM du Studio selon le skin sélectionné
  // (stems à droite en Global, stems en bas en v2, header central, etc.).
  applyStudioSkinLayout(getSkin());
  window.addEventListener('app-skin-changed', (e) => {
    applyStudioSkinLayout(e.detail?.skin || getSkin());
  });
}

// [Refonte Studio 02/10] — Écran d'accueil de l'étape 0.
// [Claude] — 2026-10-13 — « Reprendre un morceau importé » ouvre la ROUE des morceaux (track-wheel.js) :
// les titres en demi-cercle, qu'on fait glisser, avec une recherche à côté. Elle ne sert qu'à l'étape 0 ;
// une fois un morceau chargé, la liste est le panneau « Musiques importées » de gauche (autre animation).
// Les deux barres du haut (« Musiques importées », « Importer un fichier ») sont retirées : elles
// doublonnaient les deux boutons du milieu.
let trackWheel = null;
let wheelItems = [];

function setStudioLibraryOpen(open, { immediate = false } = {}) {
  const tab = document.getElementById('studio-tab');
  if (!tab || !trackWheel) return;
  if (open && studioStage !== 0) return;
  tab.classList.toggle('wheel-open', open);
  els.heroLibraryBtn?.setAttribute('aria-expanded', String(open));
  if (open) trackWheel.open(wheelItems); else trackWheel.close({ immediate });
}

function bindStudioHome() {
  els.heroImportBtn?.addEventListener('click', () => importFile());

  trackWheel = createTrackWheel({
    root: els.wheelRoot,
    onOpen: (id) => { setStudioLibraryOpen(false, { immediate: true }); loadTrack(id); },
    onRename: (id, title) => handleRenameTrack(id, title),
    onDelete: (id, title) => handleDeleteTrack(id, title),
    onClose: () => setStudioLibraryOpen(false),
  });
  els.heroLibraryBtn?.setAttribute('aria-controls', 'studio-wheel');
  els.heroLibraryBtn?.setAttribute('aria-expanded', 'false');
  els.heroLibraryBtn?.addEventListener('click', () => setStudioLibraryOpen(!trackWheel?.isOpen()));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && trackWheel?.isOpen()) setStudioLibraryOpen(false);
  });
}

function bindPlayer() {
  els.importBtn?.addEventListener('click', () => importFile());
  bindStudioHome();

  els.playBtn?.addEventListener('click', async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isPlaying) pause();
    else await play();
  });

  // Raccourci Espace global dédié au transport Studio.
  // Le clavier virtuel est filtré dans virtual-keyboard.js pour ignorer Space.
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target?.tagName)) return;
    if (!currentTrack) return;
    e.preventDefault();
    e.stopPropagation();
    if (isPlaying) pause();
    else play();
  });

  // Raccourci R dédié au Screen Recorder du Studio. Il ne doit jamais sortir
  // l'application de son état vide : le raccourci n'est disponible que dans
  // l'onglet Studio, après le chargement complet d'un morceau sélectionné.
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'KeyR') return;
    if (e.repeat || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target?.tagName) || e.target?.isContentEditable) return;
    if (!studioRecordingShortcutAvailable()) return;
    // Une seconde pression pendant le compte à rebours ne doit pas empiler
    // plusieurs séquences. Une fois l'enregistrement actif, R reste disponible
    // pour l'arrêter normalement.
    if (!isRecording && countdownTimeout) return;
    e.preventDefault();
    e.stopPropagation();
    toggleRecording();
  });

  els.stopBtn?.addEventListener('click', () => stop());

  els.prevBtn?.addEventListener('click', () => {
    // [Claude] — 2026-10-09 — « affecte aussi le bouton "Revenir au début" » : comme au lâcher
    // d'un marqueur, dès qu'une région est tracée (confirmée ou non), on revient à son début.
    const target = regionEnd !== null ? regionStart : 0;
    seek(target);
    updateProgressUI(target, getEffectiveDuration());
    updatePlayhead(target, getEffectiveDuration());
  });

  els.resetRegionBtn?.addEventListener('click', () => resetRegion());
  els.processingCancel?.addEventListener('click', () => cancelRegionProcessing());
  bindWaveToggle();

  // [Claude] — 2026-10-09 — Glisser la barre de lecture faisait un saut à CHAQUE petit
  // déplacement (des dizaines par seconde) : à chaque fois toutes les pistes et la vidéo
  // repartaient — c'est là que naissaient les micro-latences « quand je modifie le lecteur ».
  // Pendant le glisser, seuls le temps affiché et le curseur suivent ; le saut se fait au lâcher.
  const progressTime = () => (Number(els.progress.value) / 100) * (getTotalDuration() || 1);
  els.progress?.addEventListener('pointerdown', () => { isScrubbing = true; });
  els.progress?.addEventListener('input', () => {
    // La barre de progression reste toujours calée sur la durée TOTALE du fichier.
    const time = progressTime();
    if (isScrubbing && isPlaying) {
      updateProgressUI(time, getEffectiveDuration());
      updatePlayhead(time, getEffectiveDuration());
      return;
    }
    seek(time);
  });
  els.progress?.addEventListener('change', () => {
    const wasScrubbing = isScrubbing;
    isScrubbing = false;
    if (wasScrubbing && isPlaying) seek(progressTime());
  });
  window.addEventListener('pointerup', () => {
    // Lâcher hors de la barre : `change` peut ne pas venir.
    if (!isScrubbing) return;
    isScrubbing = false;
    if (isPlaying) seek(progressTime());
  });

  els.volume?.addEventListener('input', () => {
    if (isLoadingTrack) return;
    setStudioVolume(Number(els.volume.value));
    nowPlaying.notifyVolumeChanged('studio');
  });

  function onTransposeChanged() {
    if (isLoadingTrack || !regionConfirmed) {
      updateTransposeUI();
      return;
    }
    transpose = Number(els.transposeInput?.value) || 0;
    updateTransposeUI();
    runPitchShift();
  }

  if (!els.transposeMinus || !els.transposePlus || !els.transposeInput) {
    console.error('[Studio] Transpose controls not found:', {
      minus: !!els.transposeMinus,
      plus: !!els.transposePlus,
      input: !!els.transposeInput,
    });
  }

  els.transposeInput?.addEventListener('change', onTransposeChanged);

  els.transposeMinus?.addEventListener('click', () => {
    if (isLoadingTrack || !regionConfirmed) return;
    transpose = Math.max(-12, transpose - 1);
    updateTransposeUI();
    runPitchShift();
  });
  els.transposePlus?.addEventListener('click', () => {
    if (isLoadingTrack || !regionConfirmed) return;
    transpose = Math.min(12, transpose + 1);
    updateTransposeUI();
    runPitchShift();
  });

  // [Refonte v2/Global] — bascule « Boucler la région » (bloc Lecture).
  if (els.loopRegion) {
    try {
      loopRegion = localStorage.getItem('studio-loop-region') === '1';
    } catch (_) {}
    els.loopRegion.checked = loopRegion;
    els.loopRegion.addEventListener('change', () => {
      loopRegion = els.loopRegion.checked;
      try {
        localStorage.setItem('studio-loop-region', loopRegion ? '1' : '0');
      } catch (_) {}
    });
  }

  // Les événements media sont attachés dynamiquement à chaque nouvel élément.
  // Voir createMediaPlayer().
}

function studioRecordingShortcutAvailable() {
  const studioIsActive = document.querySelector('.tab-btn[data-tab="studio"]')?.classList.contains('active');
  return Boolean(studioIsActive && currentTrack && studioStage > 0 && !isLoadingTrack);
}

// [Claude] — 2026-07-07 — Screen Recorder : panneau rétractable + record + raccourcis.
function bindScreenRecorder() {
  els.collapseLeftBtn?.addEventListener('click', () => toggleLeftPanel());
  els.collapseTabBtn?.addEventListener('click', () => toggleLeftPanel());
  document.getElementById('studio-stems-collapse')?.addEventListener('click', () => toggleStemsPanel());
  // Dans la rangée au-dessus du lecteur, « Export » s'ouvre en petit menu : un clic ailleurs (ou Échap) le ferme.
  document.addEventListener('click', (e) => {
    const ex = document.getElementById('studio-export-section');
    if (ex?.open && ex.closest('.studio-controls-lecture') && !ex.contains(e.target)) ex.open = false;
  });
  document.addEventListener('keydown', (e) => {
    const ex = document.getElementById('studio-export-section');
    if (e.key === 'Escape' && ex?.open && ex.closest('.studio-controls-lecture')) ex.open = false;
  });
  document.getElementById('studio-export-wav-btn')?.addEventListener('click', () => exportMixWav());
  document.getElementById('studio-export-midi-btn')?.addEventListener('click', () => exportPianoMidi());
  document.getElementById('studio-stems-expand')?.addEventListener('click', () => toggleStemsPanel());
  applyStemsCollapsed(stemsCollapsed, false);
  els.recordBtn?.addEventListener('click', () => toggleRecording());
}

// [Claude] — 2026-10-13 — « Pistes séparées » se replie en miroir de « Musiques importées » : vers le
// haut et vers la droite, en un rond (icône de console) ; « Lecture » et « Export » remontent vers le
// milieu de la colonne. Les déplacements sont animés (technique FLIP : on mesure avant / après le
// changement, puis on anime l'écart), la taille du panneau aussi. Choix gardé.
const STEMS_COLLAPSED_KEY = 'pjc.studio.stemsCollapsed';
let stemsCollapsed = (() => { try { return localStorage.getItem(STEMS_COLLAPSED_KEY) === '1'; } catch { return false; } })();
const FLIP_EASE = 'cubic-bezier(.65, 0, .35, 1)';

function applyStemsCollapsed(collapsed, animate = true) {
  const section = els.stemsSection;
  const sidebar = section?.closest('.studio-sidebar.right');
  if (!section || !sidebar) return;
  const tab = document.getElementById('studio-tab');
  const center = els.studioCenter;
  const dock = document.getElementById('studio-controls-lecture');
  const playback = document.getElementById('studio-playback-section');
  const exportSection = document.getElementById('studio-export-section');
  const movers = [playback, exportSection].filter(Boolean);
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const before = animate && !reduce ? new Map([section, ...movers, center].filter(Boolean).map((el) => [el, el.getBoundingClientRect()])) : null;
  const dockH0 = dock ? dock.getBoundingClientRect().height : 0;

  // Les sections « Lecture » et « Export » changent de maison : la colonne de droite quand les pistes sont
  // déployées, la rangée au-dessus du lecteur quand elles sont repliées. Ce sont les MÊMES éléments
  // (déplacés, pas copiés) : leurs boutons et leurs réglages restent branchés.
  if (dock && playback && exportSection) {
    if (collapsed) {
      dock.append(playback, exportSection);
    } else {
      sidebar.querySelector('.studio-right-panel')?.appendChild(playback);
      sidebar.appendChild(exportSection);
      exportSection.open = false;
    }
  }
  section.classList.toggle('is-collapsed', collapsed);
  sidebar.classList.toggle('stems-collapsed', collapsed);
  tab?.classList.toggle('stems-collapsed', collapsed);
  document.getElementById('studio-stems-expand')?.setAttribute('tabindex', collapsed ? '0' : '-1');
  if (!before) return;

  const a = before.get(section);
  const b = section.getBoundingClientRect();
  if (a.width && b.width) {
    section.animate([
      { width: `${a.width}px`, height: `${a.height}px`, transform: `translate(${a.right - b.right}px, ${a.top - b.top}px)`, borderRadius: collapsed ? '14px' : '23px' },
      { width: `${b.width}px`, height: `${b.height}px`, transform: 'none', borderRadius: collapsed ? '23px' : '14px' },
    ], { duration: 500, easing: FLIP_EASE });
  }
  // La colonne centrale (vidéo, onde, lecteur) glisse vers le milieu de la page — ou en revient —, et
  // retrouve sa largeur si elle change (bibliothèque repliée) ; la forme d'onde est redessinée à la fin.
  const c0 = center && before.get(center);
  if (c0) {
    const c1 = center.getBoundingClientRect();
    const dx = c0.left - c1.left;
    if (Math.abs(dx) > 1 || Math.abs(c0.width - c1.width) > 1) {
      center.animate([
        { width: `${c0.width}px`, transform: `translateX(${dx}px)` },
        { width: `${c1.width}px`, transform: 'none' },
      ], { duration: 500, easing: FLIP_EASE });
    }
    setTimeout(() => { if (waveformData) renderWaveform(); }, 560);
  }
  // La rangée au-dessus du lecteur s'ouvre (ou se referme) en hauteur : la vidéo cède la place
  // progressivement au lieu de sauter. Les deux sections voyagent depuis / vers leur ancienne place.
  if (dock) {
    const dockH1 = dock.getBoundingClientRect().height;
    if (collapsed && dockH1 > 0) {
      dock.classList.add('is-animating');
      dock.animate([{ height: '0px', opacity: 0, paddingBottom: '0px' }, { height: `${dockH1}px`, opacity: 1, paddingBottom: getComputedStyle(dock).paddingBottom }], { duration: 500, easing: FLIP_EASE })
        .finished.then(() => dock.classList.remove('is-animating'), () => dock.classList.remove('is-animating'));
    } else if (!collapsed && dockH0 > 0) {
      // Vide, la rangée n'a plus de hauteur : on la garde le temps de la refermer en douceur.
      dock.classList.add('is-leaving');
      dock.style.height = `${dockH0}px`;
      dock.animate([{ height: `${dockH0}px`, opacity: 1 }, { height: '0px', opacity: 0, paddingBottom: '0px' }], { duration: 500, easing: FLIP_EASE })
        .finished.then(() => { dock.classList.remove('is-leaving'); dock.style.height = ''; }, () => { dock.classList.remove('is-leaving'); dock.style.height = ''; });
    }
  }
  for (const el of movers) {
    const f = before.get(el);
    const l = el.getBoundingClientRect();
    const dx = f.left - l.left; const dy = f.top - l.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)`, opacity: collapsed ? 0.15 : 1 }, { transform: 'none', opacity: 1 }],
      { duration: 500, easing: FLIP_EASE },
    );
  }
}

function toggleStemsPanel() {
  stemsCollapsed = !stemsCollapsed;
  try { localStorage.setItem(STEMS_COLLAPSED_KEY, stemsCollapsed ? '1' : '0'); } catch { /* stockage indisponible */ }
  applyStemsCollapsed(stemsCollapsed);
}

function toggleLeftPanel() {
  setLeftPanelCollapsed(!isLeftPanelCollapsed);
  try { localStorage.setItem(LIBRARY_COLLAPSED_KEY, isLeftPanelCollapsed ? '1' : '0'); } catch { /* stockage indisponible */ }
  // La colonne centrale change de largeur pendant l'animation : la forme d'onde est redessinée à la fin.
  setTimeout(() => { if (waveformData) renderWaveform(); }, 560);
}

function setLeftPanelCollapsed(collapsed) {
  isLeftPanelCollapsed = applyStudioSidebarState({
    sidebar: els.sidebarLeft,
    collapseButton: els.collapseLeftBtn,
    expandButton: els.collapseTabBtn,
  }, studioStage, collapsed);
  document.getElementById('studio-tab')?.classList.toggle('lib-collapsed', isLeftPanelCollapsed);
  updateCollapseCount();
}

/** Nombre de morceaux, en pastille sur le rond « Musiques importées ». */
function updateCollapseCount() {
  const count = document.getElementById('studio-collapse-count');
  if (count) { count.textContent = String(tracks.length || ''); count.hidden = !tracks.length; }
}

// [Refonte v2/Global] — Déplace les éléments du Studio entre leurs deux positions
// selon le skin actif. v2 : pistes en bas + header central + Lecture à droite.
// Global : pistes à droite + contexte fichier sous lecteur + Lecture dans la sidebar.
function applyStudioSkinLayout(skin) {
  const isV2 = skin === 'v2';
  const list = els.stemsList;
  const bottomList = els.stemsListBottom;
  const section = els.stemsSection;

  // [Refonte — décision du 02/09] Les pistes séparées vivent DANS LA COLONNE DE
  // DROITE dans les deux habillages. La maquette Scène les plaçait en bandes
  // sous la forme d'onde ; à l'usage, cela écrasait la zone d'écoute, repoussait
  // le bloc « Lecture » hors de vue et donnait deux structures différentes à
  // maintenir pour un simple changement d'habillage. Un thème change l'aspect,
  // pas l'organisation : la structure est désormais la même, seule la forme des
  // composants distingue Atelier de Scène.
  if (list && section && list.parentElement !== section) {
    section.appendChild(list);
  }
  if (section) section.style.display = '';
  if (bottomList && els.stemsBottom) els.stemsBottom.style.display = 'none';

  if (isV2) {
    // Scène garde sa signature : en-tête central (fil d'ariane + séparation).
    if (els.centerHeader) els.centerHeader.style.display = '';
    if (els.mediaContext) els.mediaContext.style.display = 'none';
    if (els.separateBtnCenter) {
      els.separateBtnCenter.style.display = '';
      els.separateBtnCenter.disabled = els.separateBtn?.disabled ?? true;
    }
    if (els.separateBtn) els.separateBtn.style.display = 'none';
  } else {
    if (els.centerHeader) els.centerHeader.style.display = 'none';
    if (els.mediaContext) els.mediaContext.style.display = '';
    if (els.separateBtnCenter) els.separateBtnCenter.style.display = 'none';
    if (els.separateBtn) els.separateBtn.style.display = '';
  }

  applyStudioSkinStageVisibility(skin, studioStage);
}

// La bande de pistes sous la forme d'onde n'est plus utilisée (voir
// applyStudioSkinLayout) : les pistes sont à droite dans les deux habillages, et
// la forme d'onde reste donc visible à toutes les étapes, y compris après
// séparation — c'est elle qui porte la région de travail.
function applyStudioSkinStageVisibility(skin, stage) {
  if (els.stemsBottom) els.stemsBottom.style.display = 'none';
}

function toggleRecording() {
  if (isRecording) {
    stopRecording();
  } else {
    startRecordingSequence();
  }
}

// [Claude] — 2026-10-13 — Mode enregistrement (Narcisse) : pendant le compte à rebours et
// l'enregistrement, tout disparaît sauf la vidéo et le lecteur (plus le nom du fichier, le nom et le
// logo de l'application), centrés à l'écran : panneaux, pistes, Lecture, Export, boutons de région,
// forme d'onde, onglets, réglages, clavier MIDI. La classe est sur <html> : studio.css s'en charge.
function setRecordingMode(on) {
  document.documentElement.classList.toggle('studio-rec-mode', Boolean(on));
  // Le lecteur change de taille : la forme d'onde (masquée) sera redessinée au retour.
  if (!on) setTimeout(() => { if (waveformData) renderWaveform(); }, 60);
}

function startRecordingSequence() {
  if (isRecording || !window.electronAPI?.studio?.getWindowSource) return;

  // Libérer l'espace visuel avant le record : le mode enregistrement ne garde que la vidéo et le lecteur.
  setRecordingMode(true);

  runCountdown(3, () => {
    startCapture();
  });
}

function runCountdown(startFrom, onComplete) {
  if (!els.recordCountdown || !els.recordCountdownNumber) {
    onComplete();
    return;
  }

  let count = startFrom;
  els.recordCountdown.style.display = 'flex';

  const tick = () => {
    if (count <= 0) {
      els.recordCountdown.style.display = 'none';
      onComplete();
      return;
    }
    els.recordCountdownNumber.textContent = String(count);
    // Forcer le restart de l'animation.
    els.recordCountdownNumber.style.animation = 'none';
    void els.recordCountdownNumber.offsetWidth;
    els.recordCountdownNumber.style.animation = '';
    count -= 1;
    countdownTimeout = setTimeout(tick, 1000);
  };

  tick();
}

// [Claude] — 2026-07-07 — Enregistrement vidéo+audio natif via desktopCapturer +
// MediaRecorder + graphe Web Audio existant.
let screenRecordStream = null;
let screenRecordRecorder = null;
let screenRecordChunks = [];
let audioDestinationNode = null;

async function startCapture() {
  try {
    if (!window.electronAPI?.studio?.getScreenSourceId) {
      setStatus('Enregistrement vidéo indisponible — redémarrez l\'application');
      return;
    }

    const source = await window.electronAPI.studio.getScreenSourceId();
    if (source?.error || !source?.id) {
      throw new Error(source?.error || 'Source d\'écran introuvable');
    }

    // Obtenir le flux vidéo de la fenêtre de l'application.
    const screenStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: source.id,
        },
      },
    });

    // Capturer l'audio depuis le graphe Web Audio existant (Studio + synthé).
    ensureStudioAudioContext();
    // Le contexte doit être actif pour que les MediaStreamDestination alimentent leurs pistes.
    if (studioAudioCtx.state === 'suspended') {
      await studioAudioCtx.resume();
    }

    audioDestinationNode = studioAudioCtx.createMediaStreamDestination();

    // Route toutes les sources audio vers cette seule destination d'enregistrement :
    // - sortie du lecteur principal (étape 1)
    if (studioDestination) {
      studioDestination.connect(audioDestinationNode);
    }
    // - sortie du mixer de stems (après séparation)
    if (mixer?.getDestination?.() && mixer.getDestination() !== studioDestination) {
      mixer.getDestination().connect(audioDestinationNode);
    }
    // - sortie du synthétiseur global (clavier MIDI / virtuel)
    connectSynthOutput(audioDestinationNode);

    const audioTracks = [...audioDestinationNode.stream.getAudioTracks()];

    const combinedStream = new MediaStream([
      ...screenStream.getVideoTracks(),
      ...audioTracks,
    ]);

    console.log('[Studio] startCapture audio tracks:', audioTracks.length, 'ctx state:', studioAudioCtx.state, 'mixer dest:', !!mixer?.getDestination?.());

    screenRecordStream = combinedStream;

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';

    screenRecordRecorder = new MediaRecorder(combinedStream, { mimeType });
    screenRecordChunks = [];
    screenRecordRecorder.ondataavailable = (event) => {
      if (event.data?.size > 0) screenRecordChunks.push(event.data);
    };
    screenRecordRecorder.onerror = (err) => {
      console.error('[Studio] MediaRecorder error:', err);
      setStatus('Erreur MediaRecorder — enregistrement interrompu');
      cleanupRecording();
    };
    screenRecordRecorder.onstop = () => finalizeRecording();
    screenRecordRecorder.start(1000);

    isRecording = true;
    els.recordBtn?.classList.add('recording');
    if (els.recordingIndicator) els.recordingIndicator.style.display = 'flex';
    setStatus('Enregistrement vidéo en cours... (R pour arrêter)');
    startMidiTake();
  } catch (err) {
    console.error('[Studio] startCapture failed:', err);
    setStatus(`Erreur de capture : ${err.message}`);
    cleanupRecording();
  }
}

async function stopRecording() {
  if (!isRecording || !screenRecordRecorder) return;
  screenRecordRecorder.stop();
}

async function finalizeRecording() {
  try {
    setStatus('Finalisation de l\'enregistrement...');
    const blob = new Blob(screenRecordChunks, { type: screenRecordRecorder?.mimeType || 'video/webm' });
    const arrayBuffer = await blob.arrayBuffer();

    const saveResult = await window.electronAPI.studio.saveRecording(arrayBuffer);
    if (saveResult?.canceled) {
      setStatus('Enregistrement annulé');
    } else if (saveResult?.path) {
      setStatus(`Vidéo enregistrée : ${saveResult.path}`);
    } else {
      setStatus('Erreur de sauvegarde');
    }
  } catch (err) {
    console.error('[Studio] finalizeRecording failed:', err);
    setStatus(`Erreur de sauvegarde : ${err.message}`);
  } finally {
    cleanupRecording();
  }
}

// [Claude] — 2026-09-24 — Le jeu MIDI enregistré avec la vidéo devient une session
// (Narcisse : « que la prise soit automatiquement enregistrée dans le sous-onglet
// Session » : la retrouver à l'arrêt, la réécouter seule, l'analyser). La prise
// elle-même est tenue par recording-tab.js, qui reçoit déjà toutes les notes.
let midiTakeActive = false;

function startMidiTake() {
  midiTakeActive = true;
  document.dispatchEvent(new CustomEvent('studio-take-start', {
    detail: { trackName: currentTrack?.metadata?.name || '', position: getStudioCurrentTime() },
  }));
}

function stopMidiTake() {
  if (!midiTakeActive) return;
  midiTakeActive = false;
  document.dispatchEvent(new CustomEvent('studio-take-stop'));
}

// Prise sauvegardée (ou vide) : on le dit sous le message de la vidéo.
document.addEventListener('studio-take-saved', (e) => {
  const detail = e.detail || {};
  let message = '';
  if (detail.sessionId) message = `Jeu MIDI enregistré dans Session MIDI : « ${detail.name} » (${detail.noteCount} notes, ${detail.chordCount} accords).`;
  else if (detail.error) message = `Jeu MIDI non enregistré : ${detail.error}`;
  if (!message) return;
  const previous = els.studioStatus?.textContent || '';
  setStatus(previous && !previous.startsWith('Jeu MIDI') ? `${previous} — ${message}` : message);
});

function cleanupRecording() {
  isRecording = false;
  stopMidiTake();
  if (screenRecordRecorder?.state !== 'inactive') {
    try { screenRecordRecorder?.stop(); } catch (_) {}
  }
  screenRecordRecorder = null;

  if (screenRecordStream) {
    screenRecordStream.getTracks().forEach((track) => {
      try { track.stop(); } catch (_) {}
    });
    screenRecordStream = null;
  }

  if (audioDestinationNode) {
    try { audioDestinationNode.disconnect(); } catch (_) {}
    audioDestinationNode = null;
  }

  screenRecordChunks = [];
  setRecordingMode(false);
  els.recordBtn?.classList.remove('recording');
  if (els.recordingIndicator) els.recordingIndicator.style.display = 'none';

  if (countdownTimeout) {
    clearTimeout(countdownTimeout);
    countdownTimeout = null;
  }
  if (els.recordCountdown) els.recordCountdown.style.display = 'none';
}

let mediaEventCleanup = null;

// [Claude] — 2026-07-06 — La synchronisation est maintenant pilotée par le temps
// de l'AudioContext. Le HTMLVideoElement est muet et calé explicitement, sans
// modification de playbackRate.
let lastReportedAudioTime = 0;

function bindMediaEvents(audio) {
  if (mediaEventCleanup) {
    try { mediaEventCleanup(); } catch (_) {}
  }
  if (!audio) {
    mediaEventCleanup = null;
    return;
  }

  const onAudioEnded = () => {
    stopSyncLoop();
  };
  const onAudioTimeUpdate = () => {
    // ABSOLUTE TIMELINE : fin de la région confirmée.
    if (regionConfirmed && regionEnd !== null && audio.currentTime >= regionEnd - 0.02) {
      if (loopRegion) {
        seek(regionStart);
      } else {
        pause();
        seek(regionEnd - 0.001);
      }
    }
  };
  // Lot B — rafraîchir le timer dès que la durée réelle est connue, y compris
  // si elle arrive tard (loadedmetadata) ou est corrigée (durationchange).
  const onAudioLoadedMetadata = () => {
    const d = audio?.duration;
    if (Number.isFinite(d) && d > 0) {
      mediaDuration = d;
      refreshMediaDurationDisplay();
    }
  };
  const onAudioDurationChange = onAudioLoadedMetadata;

  audio.addEventListener('ended', onAudioEnded);
  audio.addEventListener('timeupdate', onAudioTimeUpdate);
  audio.addEventListener('loadedmetadata', onAudioLoadedMetadata);
  audio.addEventListener('durationchange', onAudioDurationChange);

  mediaEventCleanup = () => {
    audio.removeEventListener('ended', onAudioEnded);
    audio.removeEventListener('timeupdate', onAudioTimeUpdate);
    audio.removeEventListener('loadedmetadata', onAudioLoadedMetadata);
    audio.removeEventListener('durationchange', onAudioDurationChange);
  };
}

function getStudioCurrentTime() {
  try {
    if (mixer?.hasStems()) {
      // Les stems sont extraits de la région : leur temps local doit être
      // converti en temps absolu sur la timeline globale.
      return regionStart + (mixer.getCurrentTime() || 0);
    }

    // Source de vérité du son réel (avant confirmation de région) :
    // 1. lecteur HTML5 natif pour M4A/AAC (c'est lui qui sort du son),
    // 2. lecteur AudioBuffer décodé pour les autres formats,
    // 3. éléments média muets de secours uniquement en fallback.
    if (html5Audio && html5Audio.currentTime != null) {
      return html5Audio.currentTime || 0;
    }
    if (masterPlayer) {
      return masterPlayer.getCurrentTime() || 0;
    }
    if (playerAudio && playerAudio.currentTime != null) {
      return playerAudio.currentTime || 0;
    }
    if (playerVideo && playerVideo.currentTime != null) {
      return playerVideo.currentTime || 0;
    }
    return 0;
  } catch (e) {
    return 0;
  }
}

function getStudioDuration() {
  // ABSOLUTE TIMELINE : la durée affichée est toujours la durée totale du fichier.
  return getEffectiveDuration();
}

function setStudioVolume(db) {
  studioVolumeDb = db;
  if (els.volume) els.volume.value = String(db);
  const masterLabel = document.getElementById('studio-volume-label');
  if (masterLabel) masterLabel.textContent = formatDb(Math.round(db));

  const gain = dbToGain(db);
  studioDestination?.gain.setTargetAtTime(gain, studioAudioCtx.currentTime, 0.05);
  mixer?.setMasterVolume(db);
  if (html5Audio) html5Audio.volume = Math.min(1, gain);
}

function registerStudioPlayback() {
  nowPlaying.registerSource({
    id: 'studio', kind: 'studio', label: 'Studio',
    title: () => currentTrack?.metadata?.name || currentTrack?.id || 'Morceau',
    isPlaying: () => isPlaying, isPaused: () => studioPaused,
    position: getStudioCurrentTime, duration: getStudioDuration,
    play, pause, stop: () => { pause(); stop(); }, seek, goTo: () => goToPlayback('studio'),
    origin: { tab: 'studio', subtab: null }, video: () => playerVideo,
    getVolume: () => Math.min(1, dbToGain(studioVolumeDb)),
    setVolume: (volume) => setStudioVolume(Math.max(-60, gainToDb(volume))),
  });
}

function syncVideoAndCursor() {
  try {
    const realTime = getStudioCurrentTime();
    const duration = getStudioDuration();

    if (!regionConfirmed && isPlaying && duration > 0 && (html5Audio?.ended || realTime >= duration)) {
      pause();
      studioPaused = false;
      nowPlaying.notifyStopped('studio');
      return;
    }

    // Gestion de la région comme zone restreinte : fin de région.
    if (regionConfirmed && regionEnd !== null && realTime >= regionEnd - 0.02) {
      if (loopRegion) {
        seek(regionStart);
      } else {
        pause();
        seek(regionEnd - 0.001);
      }
    }

    // Synchronisation de l'élément vidéo visible (muet) sur le temps audio réel.
    // On ne modifie JAMAIS playbackRate pour rattraper la dérive : cela causait
    // un bégaiement et un décalage perceptible (voir CLAUDE.md §4).
    if (playerVideo && playerVideo.currentTime != null) {
      const drift = realTime - playerVideo.currentTime;
      const absDrift = Math.abs(drift);

      // On force un resync par currentTime si la dérive dépasse le seuil,
      // sinon on laisse la vidéo avancer à son propre rythme naturel.
      // [Claude] — 2026-10-09 — « Micro-latences » de la vidéo : chaque recalage est un saut qui
      // fige l'image le temps de décoder. Avant, on recalait à chaque image dès que la vidéo
      // était en pause ou en train de sauter (seeking) — d'où des sauts en rafale, qui
      // relançaient la dérive. Désormais : jamais pendant un saut, au plus un toutes les 0,8 s,
      // et une vidéo arrêtée pendant la lecture est relancée au lieu d'être recalée en boucle.
      const now = performance.now();
      // Son relancé (saut, première transposition) mais pas encore audible : la vidéo attend,
      // posée sur la bonne image, au lieu de partir devant puis d'être recalée.
      const warmup = mixer?.hasStems() ? mixer.getWarmupRemaining() : 0;
      if (warmup > 0) {
        if (!playerVideo.paused) playerVideo.pause();
        if (!playerVideo.seeking && Math.abs(drift) > 0.04) playerVideo.currentTime = realTime;
      } else {
        if (!playerVideo.seeking && now - lastVideoResyncAt > VIDEO_RESYNC_COOLDOWN_MS
            && absDrift > VIDEO_DRIFT_TOLERANCE) {
          playerVideo.currentTime = realTime;
          lastVideoResyncAt = now;
        }
        if (playerVideo.paused && isPlaying && !playerVideo.ended) {
          playerVideo.play().catch(() => {});
        }
      }
      // Garder playbackRate à 1.0 en permanence pour éviter toute dérive induite.
      if (playerVideo.playbackRate !== 1.0) {
        playerVideo.playbackRate = 1.0;
      }
    }

    // Synchroniser l'élément audio muet de timing sur le son réel pour que
    // metadata/currentTime restent cohérents avec ce qui est entendu.
    if (html5Audio && playerAudio && playerAudio.currentTime != null && !html5Audio.paused) {
      const audioDrift = html5Audio.currentTime - playerAudio.currentTime;
      if (Math.abs(audioDrift) > 0.05) {
        playerAudio.currentTime = html5Audio.currentTime;
      }
    }

    // Affichage UI en temps absolu sur la timeline globale (sauf pendant le glisser de la barre).
    if (!isScrubbing) {
      updateProgressUI(realTime, duration);
      updatePlayhead(realTime, duration);
    }
  } catch (e) {
    console.warn('[Studio] syncVideoAndCursor error:', e);
  }
}

function startSyncLoop() {
  stopSyncLoop();
  const loop = () => {
    syncRafId = requestAnimationFrame(loop);
    syncVideoAndCursor();
  };
  loop();
}

function stopSyncLoop() {
  if (syncRafId) {
    cancelAnimationFrame(syncRafId);
    syncRafId = null;
  }
}

function bindStems() {
  els.separateBtn?.addEventListener('click', () => runSeparation());
  els.separateBtnCenter?.addEventListener('click', () => runSeparation());
}

// [Claude] — 2026-07-06 — Le mode hybride et son toggle ont été supprimés.
// Les stems sont toujours chargés dans l'AudioContext partagé quand disponibles.

const MAX_REGION_DURATION = 300; // 5 minutes maximum
/** Marqueur de fin lâché : la lecture se place 3 s avant la fin de la région. */
const END_PREVIEW_SECONDS = 3;

function setCropControlsEnabled(enabled) {
  if (els.separateBtn) els.separateBtn.disabled = !enabled;
  console.log('[Studio] separate enabled:', enabled);
}

/**
 * [Claude] — 2026-10-09 — Pendant le chargement d'un morceau ou le traitement d'une région, la
 * région ne se touche pas (Narcisse : « pendant le traitement audio, les boutons Confirmer la
 * région, Réinitialiser la région et Revenir à la timeline entière sont interactifs, ce qui
 * n'est pas censé être le cas »). La barre de région passe au-dessus du voile de chargement.
 */
// [Claude] — 2026-10-13 — « Masquer l'onde » (Narcisse : pouvoir masquer la forme d'onde). Le choix
// est gardé d'une ouverture à l'autre. À l'étape 1, la forme d'onde reste visible quoi qu'il arrive :
// c'est sur elle qu'on trace la région (le bouton y est grisé).
const WAVE_HIDDEN_KEY = 'pjc.studio.waveHidden';
let waveHidden = false;
function applyWaveHidden() {
  const tab = document.getElementById('studio-tab');
  tab?.classList.toggle('wave-hidden', waveHidden);
  const btn = document.getElementById('studio-wave-toggle');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(waveHidden));
  btn.title = waveHidden ? 'Afficher la forme d\'onde' : 'Masquer la forme d\'onde';
  const label = btn.querySelector('span');
  if (label) label.textContent = waveHidden ? 'Afficher l\'onde' : 'Masquer l\'onde';
  btn.disabled = studioStage === 1;
}
function bindWaveToggle() {
  try { waveHidden = localStorage.getItem(WAVE_HIDDEN_KEY) === '1'; } catch { /* stockage indisponible */ }
  applyWaveHidden();
  document.getElementById('studio-wave-toggle')?.addEventListener('click', () => {
    waveHidden = !waveHidden;
    try { localStorage.setItem(WAVE_HIDDEN_KEY, waveHidden ? '1' : '0'); } catch { /* idem */ }
    applyWaveHidden();
    // Réaffichée, la forme d'onde est redessinée à sa vraie taille (masquée, son canvas valait 0 px).
    if (!waveHidden) setTimeout(() => { if (waveformData) renderWaveform(); }, 320);
  });
}

function regionLocked() {
  return isLoadingTrack || isProcessing;
}

function updateCropButtons() {
  if (!els.confirmRegionBtn || !els.backRegionBtn) return;
  const locked = regionLocked();
  if (regionConfirmed) {
    els.confirmRegionBtn.style.display = 'none';
    els.confirmRegionBtn.disabled = true;
    els.backRegionBtn.style.display = 'inline-flex';
  } else if (regionEnd !== null) {
    els.confirmRegionBtn.style.display = 'inline-flex';
    els.confirmRegionBtn.disabled = locked;
    els.backRegionBtn.style.display = 'none';
  } else {
    els.confirmRegionBtn.style.display = 'inline-flex';
    els.confirmRegionBtn.disabled = true;
    els.backRegionBtn.style.display = 'none';
  }
  els.backRegionBtn.disabled = locked;
  if (els.resetRegionBtn) els.resetRegionBtn.disabled = locked;
}

// [Claude] — 2026-10-09 — Narcisse : « pour tous les fichiers de moins de 5 min, pas besoin de
// demander de sélectionner une région à travailler : que la séparation se fasse directement ».
// Une seule tentative automatique par morceau et par séance : si elle échoue, l'étape 1 reste
// (« Confirmer la région » relance), sans relancer plusieurs minutes de calcul à chaque ouverture.
const autoSeparationTried = new Set();

async function separateShortTrackDirectly(trackId) {
  if (!currentTrack || currentTrack.id !== trackId || regionConfirmed || regionLocked()) return;
  const total = getTotalDuration();
  if (!(total > 0 && total <= MAX_REGION_DURATION) || autoSeparationTried.has(trackId)) return;
  const stemPaths = await getStems(trackId);
  if (Object.values(stemPaths || {}).some(Boolean)) return;
  if (!currentTrack || currentTrack.id !== trackId) return;
  autoSeparationTried.add(trackId);
  regionStart = 0;
  regionEnd = total;
  renderWaveform();
  updateRegionUI();
  confirmRegion();
}

function confirmRegion() {
  if (regionEnd === null || regionLocked()) return;
  // Lancer le traitement asynchrone de la région (extraction + séparation en tâche de fond)
  startRegionProcessing();
}

async function backRegion() {
  if (regionLocked()) return;
  regionConfirmed = false;
  // Revenir au mode fichier entier : les stems séparés ne sont plus la source active.
  // On arrête tout et on recharge le fichier original pour que le son suive la nouvelle région.
  mixer?.reset();
  stop();
  setLoadingState(true);
  try {
    await rebuildMediaPlayerForFullTrack();
  } catch (err) {
    console.error('[Studio] backRegion failed:', err);
  } finally {
    setLoadingState(false);
  }
  seek(0);
  renderWaveform();
  updateCropButtons();
  setCropControlsEnabled(false);
  setTransposeControlsEnabled(false);
  updateRegionUI();
  updateStudioStage(1);
  // On remet la transposition à 0 quand on sort du mode région confirmée.
  if (transpose !== 0) {
    transpose = 0;
    updateTransposeUI();
    runPitchShift();
  }
}

async function resetRegion() {
  if (regionLocked()) return;
  const totalDuration = getTotalDuration();
  regionStart = 0;
  // Réinitialiser la région à la plage maximale autorisée (5 min) par défaut,
  // jamais zoomée. Si le fichier est plus court, on prend toute la durée.
  regionEnd = totalDuration > 0
    ? Math.min(totalDuration, MAX_REGION_DURATION)
    : null;
  regionConfirmed = false;
  // Revenir au mode fichier entier : les stems séparés ne sont plus actifs.
  mixer?.reset();
  stop();
  setLoadingState(true);
  try {
    await rebuildMediaPlayerForFullTrack();
  } catch (err) {
    console.error('[Studio] resetRegion failed:', err);
  } finally {
    setLoadingState(false);
  }
  // Remettre le lecteur au début du fichier original.
  seek(0);
  renderWaveform();
  updateRegionUI();
  updateCropButtons();
  setCropControlsEnabled(false);
  setTransposeControlsEnabled(false);
  updateStudioStage(1);
  if (transpose !== 0) {
    transpose = 0;
    updateTransposeUI();
    runPitchShift();
  }
}

export async function resetStudioState() {
  stop();
  nowPlaying.unregisterSource('studio');
  mixer?.reset();
  destroyMediaPlayer();
  audioWavPath = null;
  waveformData = null;
  originalStemsBlobUrls = null;
  originalStemsPaths = null;
  currentWaveformTrackId = null;
  regionStart = 0;
  regionEnd = null;
  regionConfirmed = false;
  pendingRegion = null;
  updateProgressUI(0, 0);
}

function bindWaveform() {
  if (!els.waveformWrap) return;

  const wrap = els.waveformWrap;
  let dragStartX = 0;
  let dragStartRegionStart = 0;
  let dragStartRegionEnd = null;
  let isDraggingRegion = false;

  function timeAtX(x) {
    const rect = wrap.getBoundingClientRect();
    if (!rect.width) return 0;
    const duration = getTotalDuration() || 1;
    const clampedX = Math.max(0, Math.min(x - rect.left, rect.width));
    return (clampedX / rect.width) * duration;
  }

  wrap.addEventListener('mousedown', (e) => {
    // [Claude] — 2026-10-09 — Pas de région à modifier pendant un chargement ou un traitement.
    if (regionLocked()) return;
    // ABSOLUTE TIMELINE : le clic sur la waveform modifie audio.currentTime de
    // manière absolue sur le fichier entier, sans jamais toucher aux limiteurs.
    const time = timeAtX(e.clientX);

    if (regionConfirmed) {
      seek(time);
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      if (regionEnd === null) return;
      if (time < regionStart || time > regionEnd) return;
      isDraggingRegion = true;
      dragStartX = e.clientX;
      dragStartRegionStart = regionStart;
      dragStartRegionEnd = regionEnd;
      return;
    }

    const rect = wrap.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const startX = getHandleX(regionStart);
    const endX = regionEnd !== null ? getHandleX(regionEnd) : rect.width;

    // Zone de prise élargie (12 px de part et d'autre) : le marqueur est fin.
    if (Math.abs(x - startX) < 12) {
      isDraggingHandle = 'start';
    } else if (Math.abs(x - endX) < 12) {
      isDraggingHandle = 'end';
    } else {
      isDraggingHandle = null;
      seek(time);
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (regionConfirmed) return;
    // [Claude] — 2026-10-09 — La région se trace dès que la durée est connue, même si la waveform
    // n'a pas pu être dessinée (avant : sans waveform, aucune région possible — capture de Narcisse).
    if (!getTotalDuration()) return;
    const rect = els.waveformWrap.getBoundingClientRect();
    const duration = getTotalDuration();
    const time = timeAtX(e.clientX);

    if (isDraggingRegion) {
      const dx = e.clientX - dragStartX;
      const dt = (dx / rect.width) * duration;
      let newStart = dragStartRegionStart + dt;
      let newEnd = dragStartRegionEnd + dt;
      if (newStart < 0) { newEnd -= newStart; newStart = 0; }
      if (newEnd > duration) { newStart -= newEnd - duration; newEnd = duration; }
      if (newEnd - newStart > MAX_REGION_DURATION) {
        if (dt > 0) newEnd = newStart + MAX_REGION_DURATION;
        else newStart = newEnd - MAX_REGION_DURATION;
      }
      if (newStart >= 0 && newEnd <= duration && (newEnd - newStart) <= MAX_REGION_DURATION) {
        regionStart = newStart;
        regionEnd = newEnd;
      }
      updateRegionUI();
      return;
    }

    if (!isDraggingHandle) return;

    if (isDraggingHandle === 'start') {
      let newStart = Math.max(0, Math.min(time, regionEnd !== null ? regionEnd : duration));
      if (regionEnd !== null) {
        // Bloquer la région à MAX_REGION_DURATION max en déplaçant le début.
        if (regionEnd - newStart > MAX_REGION_DURATION) {
          newStart = regionEnd - MAX_REGION_DURATION;
        }
        // Bloquer également le début à ne pas dépasser la fin.
        if (newStart > regionEnd) newStart = regionEnd;
      }
      regionStart = newStart;
    } else if (isDraggingHandle === 'end') {
      let newEnd = Math.min(duration, Math.max(time, regionStart));
      // Bloquer la région à MAX_REGION_DURATION max en déplaçant la fin.
      if (newEnd - regionStart > MAX_REGION_DURATION) {
        newEnd = regionStart + MAX_REGION_DURATION;
      }
      regionEnd = newEnd;
    }
    updateRegionUI();
    updateCropButtons();
  });

  // [Claude] — 2026-10-09 — Narcisse : « quand on choisit sa région, au lieu de déplacer le
  // lecteur à la main pour se positionner pile sur le marqueur, que l'app le fasse ». Au lâcher :
  // marqueur de début ou région déplacée → la lecture se place au début de la région ; marqueur
  // de fin → 3 s avant la fin, pour entendre où la région s'arrête. Une lecture en cours continue
  // de là.
  window.addEventListener('mouseup', () => {
    if (regionConfirmed) return;
    if (isDraggingHandle) {
      const handle = isDraggingHandle;
      isDraggingHandle = null;
      if (handle === 'end' && regionEnd !== null) seek(Math.max(regionStart, regionEnd - END_PREVIEW_SECONDS));
      else seek(regionStart);
    }
    if (isDraggingRegion) {
      isDraggingRegion = false;
      seek(regionStart);
    }
  });

  // [Claude] — 2026-10-09 — Plus de réinitialisation de la région au double-clic sur la waveform
  // (Narcisse : « cela ne doit pas arriver ») ; le bouton ↺ reste là pour ça.

  // Poignée du début de région, au-dessus de la waveform : un glisser qui commence dessus
  // déplace le marqueur de début (même suite que le marqueur dans la waveform).
  els.gripStart?.addEventListener('mousedown', (e) => {
    if (regionLocked() || regionConfirmed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    isDraggingHandle = 'start';
  });
  els.gripEnd?.addEventListener('mousedown', (e) => {
    if (regionLocked() || regionConfirmed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    isDraggingHandle = 'end';
  });

  // [Claude] — 2026-10-09 — Une waveform dessinée pendant que son cadre est caché (chargement)
  // garde une largeur de 1 px : on redessine dès que le cadre prend sa vraie taille.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      waveformWidth = wrap.getBoundingClientRect().width;
      if (!waveformWidth) return;
      renderWaveform();
      updateRegionUI();
      updatePlayhead(getStudioCurrentTime(), getEffectiveDuration());
    }).observe(wrap);
  }
}

function getTotalDuration() {
  // Lot B — ne jamais retourner NaN/Infinity/négatif. On retourne la première
  // durée finie strictement positive parmi les sources disponibles, sinon 0.
  const candidates = [
    html5Audio?.duration,
    waveformData?.duration,
    els.playerAudio?.duration,
    els.player?.duration,
    mediaDuration,
  ];
  for (const c of candidates) {
    if (isValidMediaDuration(c)) return Number(c);
  }
  return 0;
}

function getHandleX(time) {
  if (!els.waveformWrap) return 0;
  const rect = els.waveformWrap.getBoundingClientRect();
  const duration = getTotalDuration() || 1;
  return (time / duration) * rect.width;
}

function updateRegionUI() {
  if (!els.region || !els.handleStart || !els.handleEnd) return;
  const rect = els.waveformWrap.getBoundingClientRect();
  const duration = getTotalDuration();
  // Waveform cachée (largeur nulle) ou durée inconnue : on attend, sinon les marqueurs
  // s'empilent au bord gauche. Le ResizeObserver de bindWaveform redessine ensuite.
  if (!rect.width || !duration) return;
  const startX = getHandleX(regionStart);
  const endX = regionEnd !== null ? getHandleX(regionEnd) : rect.width;
  els.region.style.left = `${startX}px`;
  els.region.style.width = `${Math.max(0, endX - startX)}px`;

  if (els.gripStart) {
    els.gripStart.style.display = regionConfirmed ? 'none' : '';
    // Le rail a la largeur de la waveform ; on rattrape sa bordure (clientLeft). Au tout début,
    // la flèche (16 px de large, centrée) serait à moitié coupée : on la garde entière.
    els.gripStart.style.left = `${Math.max(8, Math.min(rect.width - 8, startX + (els.waveformWrap.clientLeft || 0)))}px`;
  }
  if (els.gripEnd) {
    els.gripEnd.style.display = regionConfirmed ? 'none' : '';
    els.gripEnd.style.left = `${Math.max(8, Math.min(rect.width - 8, endX + (els.waveformWrap.clientLeft || 0)))}px`;
  }
  if (regionConfirmed) {
    els.handleStart.style.display = 'none';
    els.handleEnd.style.display = 'none';
    els.region.style.pointerEvents = 'none';
  } else {
    els.handleStart.style.display = '';
    els.handleEnd.style.display = '';
    els.handleStart.style.left = `${Math.max(0, startX - 4)}px`;
    els.handleEnd.style.left = `${Math.max(0, endX - 4)}px`;
    els.region.style.pointerEvents = '';
  }

  const regionDuration = regionEnd !== null ? regionEnd - regionStart : duration;
  const isMaxed = regionEnd !== null && regionDuration >= MAX_REGION_DURATION;
  els.region.classList.toggle('studio-region-maxed', isMaxed);
  els.handleStart.classList.toggle('studio-handle-maxed', isMaxed);
  els.handleEnd.classList.toggle('studio-handle-maxed', isMaxed);

  if (els.regionInfo) {
    const endText = regionEnd !== null ? formatDuration(regionEnd) : formatDuration(duration);
    const infoText = regionEnd !== null
      ? `Région : ${formatDuration(regionStart)} – ${endText}${isMaxed ? ' (max 5:00)' : ''}`
      : 'Sélectionnez une région pour activer transpo / séparation';
    els.regionInfo.textContent = infoText;
  }
}

function updatePlayhead(current, duration) {
  if (!els.playhead || !duration) return;
  // [Claude] — 2026-10-09 — Appelée à chaque image : la largeur vient du ResizeObserver
  // (getBoundingClientRect forçait un recalcul de mise en page de toute la fenêtre à chaque
  // image, juste après l'écriture du temps affiché).
  const width = waveformWidth || els.waveformWrap?.getBoundingClientRect().width || 0;
  if (width <= 0) return;
  // ABSOLUTE TIMELINE : le curseur se déplace sur TOUTE la waveform globale.
  const pct = Math.max(0, Math.min(1, current / duration));
  els.playhead.style.left = `${pct * width}px`;
}

function bindCropButtons() {
  els.confirmRegionBtn?.addEventListener('click', () => confirmRegion());
  els.backRegionBtn?.addEventListener('click', () => backRegion());
}

const SUPPORTED_FORMATS = ['mp3', 'wav', 'm4a', 'mp4'];
const AUDIO_ONLY_FORMATS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

function getFileExtension(filePath) {
  const match = filePath.match(/\.([a-zA-Z0-9]+)$/);
  return match ? match[1].toLowerCase() : '';
}

function isSupportedFormat(filePath) {
  return SUPPORTED_FORMATS.includes(getFileExtension(filePath));
}

function isAudioOnlyByExtension(filePath) {
  return AUDIO_ONLY_FORMATS.includes(getFileExtension(filePath));
}

export async function importFile(selectedPath) {
  if (!window.electronAPI?.files) {
    setStatus('Import disponible uniquement sous Electron');
    return;
  }

  try {
    const filePath = selectedPath ?? await window.electronAPI.studio.selectFile();
    if (!filePath) return;

    if (!isSupportedFormat(filePath)) {
      setStatus('Format non supporté');
      notify({ id: 'studio-format', tone: 'error', title: 'Format non supporté', message: `Formats acceptés : ${SUPPORTED_FORMATS.join(', ').toUpperCase()}`, duration: 10000 });
      return;
    }

    setStatus(`Import de ${filePath}...`);

    // Dédoublonnage : importToLibrary retrouve une entrée existante si le
    // même fichier (identité stable) a déjà été importé, ou crée une
    // nouvelle entrée avec résolution de conflit de nom.
    const { id: trackId, metadata: meta, isReimport } = await importToLibrary(filePath);

    await refreshTrackList();
    await loadTrack(trackId);
    const displayName = meta?.name || trackId;
    setStatus(isReimport
      ? `Morceau retrouvé : ${displayName} (modifications conservées)`
      : `Morceau importé : ${displayName}`);
  } catch (err) {
    console.error('Import failed:', err);
    setStatus(`Erreur d'import : ${err.message}`);
  }
}

async function refreshTrackList() {
  if (!els.trackList) return;
  try {
    tracks = await listTracks();
    // Charger les métadonnées pour chaque piste afin d'afficher le vrai nom de fichier.
    const enriched = await Promise.all(tracks.map(async (track) => {
      try {
        const metadata = await loadMetadata(track.id);
        return { ...track, metadata };
      } catch (e) {
        return track;
      }
    }));
    renderTrackList(enriched);
  } catch (err) {
    console.error('Failed to list tracks:', err);
    els.trackList.innerHTML = `<p class="detail-hint">Impossible de charger les morceaux.</p>`;
  }
}

let selectedTrackId = null;

/** Sélectionne une carte de « Musiques importées » (sans charger le morceau). */
function selectLibraryTrack(id) {
  selectedTrackId = selectedTrackId === id ? null : id;
  for (const item of els.trackList?.querySelectorAll('.studio-track-item') || []) {
    item.classList.toggle('is-selected', item.dataset.id === selectedTrackId);
  }
}

function renderTrackList(tracks) {
  setTimeout(updateCollapseCount, 0);
  // La roue de l'accueil (étape 0) montre les mêmes morceaux ; ouverte, elle se met à jour sur place.
  wheelItems = tracks.map((t) => ({ id: t.id, title: (t.metadata && t.metadata.name) || t.id }));
  trackWheel?.setItems(wheelItems);
  if (!els.trackList) return;
  els.trackList.innerHTML = '';

  if (tracks.length === 0) {
    els.trackList.innerHTML = `<p class="detail-hint">Aucun morceau importé.</p>`;
    return;
  }

  for (const track of tracks) {
    const item = document.createElement('div');
    item.className = 'studio-track-item';
    if (currentTrack && currentTrack.id === track.id) item.classList.add('active');

    const metadata = track.metadata || {};
    const displayName = metadata.name || track.id;
    // [Claude] — 2026-10-14 — Plus de ligne grise « MP3 · 00:00 » sous le nom (Narcisse : « j'en ai marre
    // de voir ça ») : le titre suffit.
    const info = document.createElement('div');
    info.className = 'studio-track-info';
    info.innerHTML = `
      <div class="studio-track-name">${escapeHtml(displayName)}</div>
    `;
    // [Claude] — 2026-10-14 — Un clic SÉLECTIONNE le morceau ; il ne le charge plus (un clic par mégarde
    // changeait de morceau). Le bouton « Charger ce morceau » de la carte sélectionnée confirme.
    item.dataset.id = track.id;
    if (selectedTrackId === track.id) item.classList.add('is-selected');
    info.tabIndex = 0;
    info.addEventListener('click', () => selectLibraryTrack(track.id));
    info.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectLibraryTrack(track.id); }
    });

    const actions = document.createElement('div');
    actions.className = 'studio-track-actions';
    actions.innerHTML = `
      <button class="studio-track-load" type="button">Charger ce morceau</button>
      <button class="studio-track-rename" title="Renommer">✏️</button>
      <button class="studio-track-delete" title="Supprimer">🗑️</button>
    `;

    actions.querySelector('.studio-track-load').addEventListener('click', (e) => {
      e.stopPropagation();
      loadTrack(track.id);
    });
    actions.querySelector('.studio-track-rename').addEventListener('click', (e) => {
      e.stopPropagation();
      handleRenameTrack(track.id, metadata.name || track.id);
    });
    actions.querySelector('.studio-track-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      handleDeleteTrack(track.id, metadata.name || track.id);
    });

    item.appendChild(info);
    item.appendChild(actions);
    els.trackList.appendChild(item);
  }
}

async function handleRenameTrack(trackId, currentName) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.zIndex = '4000';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width: 420px; text-align: center;">
      <h3>Renommer le morceau</h3>
      <input type="text" id="rename-input" class="session-title-input" value="${escapeHtml(currentName)}" style="width: 100%; margin-top: 12px;" />
      <div class="modal-actions" style="margin-top: 16px;">
        <button type="button" class="primary" id="rename-confirm">Renommer</button>
        <button type="button" class="secondary" id="rename-cancel">Annuler</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const input = overlay.querySelector('#rename-input');
  input.focus();
  input.select();

  return new Promise((resolve) => {
    const cleanup = () => {
      if (overlay.parentNode) document.body.removeChild(overlay);
    };

    const doRename = async () => {
      const newName = input.value.trim();
      cleanup();
      if (!newName || newName === currentName) {
        resolve(false);
        return;
      }
      try {
        await renameTrack(trackId, newName);
        if (currentTrack?.id === trackId) {
          currentTrack.metadata.name = newName;
          updateAudioBackdrop(newName);
        }
        await refreshTrackList();
        setStatus(`Morceau renommé : ${newName}`);
        resolve(true);
      } catch (err) {
        console.error('Rename failed:', err);
        setStatus(`Erreur de renommage : ${err.message}`);
        resolve(false);
      }
    };

    overlay.querySelector('#rename-confirm').addEventListener('click', doRename);
    overlay.querySelector('#rename-cancel').addEventListener('click', () => {
      cleanup();
      resolve(false);
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        cleanup();
        resolve(false);
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') doRename();
      if (e.key === 'Escape') {
        cleanup();
        resolve(false);
      }
    });
  });
}

async function handleDeleteTrack(trackId, displayName) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.style.zIndex = '4000';
  overlay.innerHTML = `
    <div class="modal-box" style="max-width: 420px; text-align: center;">
      <h3>Supprimer le morceau ?</h3>
      <p class="modal-hint">"${escapeHtml(displayName)}" sera supprimé définitivement.<br/>Cette action est irréversible.</p>
      <div class="modal-actions" style="margin-top: 16px;">
        <button type="button" class="danger" id="delete-confirm" style="background:#bf3a2b;color:#fff;border-color:#bf3a2b;">Supprimer</button>
        <button type="button" class="secondary" id="delete-cancel">Annuler</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const confirmed = await new Promise((resolve) => {
    const cleanup = () => {
      if (overlay.parentNode) document.body.removeChild(overlay);
    };
    overlay.querySelector('#delete-confirm').addEventListener('click', () => { cleanup(); resolve(true); });
    overlay.querySelector('#delete-cancel').addEventListener('click', () => { cleanup(); resolve(false); });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { cleanup(); resolve(false); }
    });
  });

  if (!confirmed) return;
  try {
    if (currentTrack?.id === trackId) {
      await resetStudioState();
      currentTrack = null;
      updateStudioFileContext('');
      updateStudioStage(0);
    }
    await deleteTrack(trackId);
    await refreshTrackList();
    setStatus(`Morceau supprimé : ${displayName}`);
  } catch (err) {
    console.error('Delete failed:', err);
    setStatus(`Erreur de suppression : ${err.message}`);
  }
}

function updateAudioBackdrop(title) {
  if (!els.audioBackdrop || !els.backdropTitle) return;
  if (isAudioOnly) {
    els.audioBackdrop.style.display = 'flex';
    els.backdropTitle.textContent = title || 'Fichier audio';
    els.playerWrap?.classList.add('is-audio-only');
  } else {
    els.audioBackdrop.style.display = 'none';
    els.backdropTitle.textContent = '';
    els.playerWrap?.classList.remove('is-audio-only');
  }
}

function inspectMedia(blobUrl) {
  return new Promise((resolve) => {
    const media = document.createElement('audio');
    media.preload = 'metadata';
    media.src = blobUrl;
    const timer = setTimeout(() => {
      resolve({ isAudioOnly: true, duration: media.duration || 0 });
    }, 3000);

    media.onloadedmetadata = () => {
      clearTimeout(timer);
      // <audio> n'a pas de pistes vidéo.
      resolve({ isAudioOnly: true, duration: media.duration || 0 });
    };
    media.onloadeddata = () => {
      clearTimeout(timer);
      resolve({ isAudioOnly: true, duration: media.duration || 0 });
    };
    media.onerror = () => {
      clearTimeout(timer);
      resolve({ isAudioOnly: true, duration: 0 });
    };
  });
}

function ensureStudioAudioContext() {
  if (studioAudioCtx) return studioAudioCtx;
  // Partage le même AudioContext que le synthé : le mixage dans MediaRecorder
  // nécessite que toutes les MediaStreamTracks proveniennent du même contexte.
  studioAudioCtx = mixer?.getAudioContext?.() || getAudioContext() || new (window.AudioContext || window.webkitAudioContext)();
  studioDestination = studioAudioCtx.createGain();
  // Le volume choisi (réglage du Studio ou lecteur « En cours ») s'applique aussi à une sortie recréée.
  studioDestination.gain.value = dbToGain(studioVolumeDb);
  studioDestination.connect(studioAudioCtx.destination);
  return studioAudioCtx;
}

function resetTransposeState() {
  transpose = 0;
  if (els.transposeInput) els.transposeInput.value = '0';
  if (mixer?.hasStems()) mixer.setDetune(0);
  regionStart = 0;
  regionEnd = null;
  regionConfirmed = false;
  updateCropButtons();
  updateRegionUI();
  if (els.transposeStatus) els.transposeStatus.textContent = '';
  setTransposeControlsEnabled(false);
  setCropControlsEnabled(false);
}

/**
 * Lecteur mono-buffer utilisé à l'Étape 1 (fichier original non séparé).
 * Joue un AudioBuffer décodé nativement dans l'AudioContext partagé.
 */
function createMasterPlayer(audioCtx, destination, buffer) {
  let sourceNode = null;
  let pitchShifter = null;
  let gainNode = null;
  let currentTime = 0;
  let playStartCtxTime = 0;
  let isPlaying = false;
  let currentPitch = 0;
  let duration = buffer?.duration || 0;

  async function ensurePitch() {
    if (pitchShifter) return;
    if (!gainNode) {
      gainNode = audioCtx.createGain();
      gainNode.connect(destination);
    }
    pitchShifter = await createPitchShifter(audioCtx, gainNode, currentPitch);
  }

  function disconnectSource() {
    if (sourceNode) {
      try { sourceNode.stop?.(); } catch (_) {}
      try { sourceNode.disconnect(); } catch (_) {}
      sourceNode = null;
    }
  }

  function play(offset = null) {
    if (!buffer || !audioCtx) return;
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    disconnectSource();

    const startOffset = offset !== null ? offset : currentTime;
    currentTime = startOffset;
    playStartCtxTime = audioCtx.currentTime;
    isPlaying = true;

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 1.0;

    if (!gainNode) {
      gainNode = audioCtx.createGain();
      gainNode.connect(destination);
    }

    if (currentPitch !== 0) {
      ensurePitch().then(() => {
        if (!isPlaying || sourceNode !== src) return;
        src.connect(pitchShifter.node);
        src.start(0, startOffset);
      }).catch((err) => console.warn('[MasterPlayer] pitch setup failed:', err));
    } else {
      src.connect(gainNode);
      src.start(0, startOffset);
    }

    sourceNode = src;
  }

  function pause() {
    if (!isPlaying) return;
    currentTime = getCurrentTime();
    isPlaying = false;
    disconnectSource();
  }

  function stop() {
    disconnectSource();
    isPlaying = false;
    currentTime = 0;
  }

  function seek(time) {
    currentTime = Math.max(0, time);
    if (isPlaying) play(currentTime);
  }

  function getCurrentTime() {
    if (!audioCtx) return 0;
    if (isPlaying) {
      const elapsed = audioCtx.currentTime - playStartCtxTime;
      return Math.min(duration, currentTime + elapsed);
    }
    return currentTime;
  }

  async function setPitch(semitones) {
    currentPitch = semitones;
    if (isPlaying) {
      currentTime = getCurrentTime();
      if (semitones !== 0) {
        await ensurePitch();
      }
      play(currentTime);
    } else if (semitones !== 0) {
      await ensurePitch();
    }
  }

  return {
    play,
    pause,
    stop,
    seek,
    getCurrentTime,
    getDuration: () => duration,
    setPitch,
  };
}

async function decodeMasterAudio(path) {
  try {
    const arrayBuffer = await readAudioFile(path);
    ensureStudioAudioContext();
    const buffer = await studioAudioCtx.decodeAudioData(arrayBuffer);
    if (!isValidAudioBuffer(buffer)) {
      throw new Error('decoded buffer is empty or invalid');
    }
    return buffer;
  } catch (err) {
    console.warn('[Studio] decodeMasterAudio failed:', err);
    return null;
  }
}

function destroyMediaPlayer() {
  playAttempt = null;
  masterPlayer?.stop();
  masterPlayer = null;
  masterAudioBuffer = null;
  // Lot B — réinitialiser l'état durée lors d'un changement de fichier pour
  // éviter d'afficher la durée d'un fichier précédent.
  mediaDuration = 0;
  lastKnownDuration = 0;
  if (masterAudioUrl) {
    URL.revokeObjectURL(masterAudioUrl);
    masterAudioUrl = null;
  }
  if (playerVideo) {
    try { playerVideo.pause(); } catch (_) {}
    try { playerVideo.src = ''; } catch (_) {}
    try { playerVideo.load(); } catch (_) {}
    if (playerVideo.parentNode) playerVideo.parentNode.removeChild(playerVideo);
    playerVideo = null;
  }
  if (playerAudio) {
    try { playerAudio.pause(); } catch (_) {}
    try { playerAudio.src = ''; } catch (_) {}
    try { playerAudio.load(); } catch (_) {}
    if (playerAudio.parentNode) playerAudio.parentNode.removeChild(playerAudio);
    playerAudio = null;
  }
  if (html5Audio) {
    try {
      html5Audio.onerror = null;
      html5Audio.ontimeupdate = null;
      html5Audio.oncanplaythrough = null;
      html5Audio.onloadedmetadata = null;
      html5Audio.ondurationchange = null;
      html5Audio.pause();
      html5Audio.removeAttribute('src');
      html5Audio.load();
    } catch (_) {}
    if (html5Audio.parentNode) html5Audio.parentNode.removeChild(html5Audio);
    html5Audio = null;
  }
  html5AudioCanPlay = false;
  html5AudioReadyPromise = null;
  html5AudioResolve = null;
  if (audioBlobUrl) {
    URL.revokeObjectURL(audioBlobUrl);
    audioBlobUrl = null;
  }
  els.player = null;
  els.playerAudio = null;
}

function isM4aFile(filePath) {
  const ext = getFileExtension(filePath);
  return ext === 'm4a' || ext === 'aac';
}

// [Claude] — 2026-07-07 — Quand on sort d'une région confirmée (backRegion / resetRegion),
// il faut recharger le fichier original entier. Les stems séparés ne doivent plus être joués.
async function rebuildMediaPlayerForFullTrack() {
  if (!currentTrack || !currentTrack.metadata) return;
  try {
    const originalBlobUrl = await readOriginalAsBlobUrl(currentTrack.id);
    if (!originalBlobUrl) return;

    // Extraction WAV fraîche du fichier original.
    let wavBytes = null;
    let wavPath = null;
    if (window.electronAPI?.studio?.extractAudio) {
      try {
        wavPath = await window.electronAPI.studio.extractAudio(currentTrack.id, currentTrack.metadata.originalPath);
      } catch (err) {
        console.warn('[Studio] extractAudio failed during rebuild:', err);
      }
    }
    if (wavPath && window.electronAPI?.files?.readBinary) {
      try {
        wavBytes = await window.electronAPI.files.readBinary(wavPath);
      } catch (err) {
        console.warn('[Studio] readBinary wav failed during rebuild:', err);
      }
    }

    audioWavPath = wavPath || audioWavPath;
    await createMediaPlayer(originalBlobUrl, wavPath, wavBytes, !isAudioOnly);

    if (wavPath) {
      await waitAudioElementReady(playerAudio);
      if (html5Audio) await waitHtml5AudioReady(10000);
    }
  } catch (err) {
    console.warn('[Studio] rebuildMediaPlayerForFullTrack failed:', err);
  }
}

async function createMediaPlayer(originalBlobUrl, wavPath, wavBytes, isVideo, options = {}) {
  destroyMediaPlayer();

  // Source audio fiable : le WAV extrait s'il existe, sinon le conteneur original.
  audioBlobUrl = wavBytes
    ? URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }))
    : originalBlobUrl;

  // Source vidéo visible : le conteneur original (MP4) pour conserver l'image.
  const visualBlobUrl = isVideo ? originalBlobUrl : audioBlobUrl;

  // --- Lecteur visuel (vidéo ou audio muet de référence) ---
  if (isVideo) {
    const video = document.createElement('video');
    video.id = 'studio-player-video';
    video.className = 'studio-player';
    video.preload = 'auto';
    video.src = visualBlobUrl;
    video.muted = true;
    video.volume = 0;
    video.controls = false;
    video.playsInline = true;
    els.playerVideoContainer.appendChild(video);
    playerVideo = video;
    els.player = video;
  }

  // --- Audio caché : timing / metadata de secours ---
  const audio = document.createElement('audio');
  audio.id = 'studio-player-audio';
  audio.className = 'studio-player';
  audio.preload = 'auto';
  audio.src = audioBlobUrl;
  audio.controls = false;
  audio.muted = true;
  audio.volume = 0;
  if (!audioBlobUrl.startsWith('blob:')) {
    audio.crossOrigin = 'anonymous';
  }
  els.playerAudioContainer.appendChild(audio);
  playerAudio = audio;
  els.playerAudio = audio;

  bindMediaEvents(audio);

  // --- Fallback M4A : lecteur HTML5 natif ---
  // [Claude] — 2026-07-07 — Le lecteur audio réel (html5Audio) utilise le WAV extrait
  // (blob local) quand il est disponible, plutôt que le M4A original. Cela garantit un
  // seek instantané et fiable, et synchronise parfaitement le son avec le timing de playerAudio.
  const originalIsM4a = isM4aFile(currentTrack?.metadata?.originalPath || '');
  if (originalIsM4a) {
    html5AudioReadyPromise = new Promise((resolve) => {
      html5AudioResolve = resolve;
    });
    html5Audio = document.createElement('audio');
    html5Audio.id = 'studio-html5-audio';
    html5Audio.preload = 'auto';
    html5Audio.src = audioBlobUrl;
    html5Audio.crossOrigin = 'anonymous';
    html5Audio.style.display = 'none';
    document.body.appendChild(html5Audio);

    html5Audio.onloadedmetadata = () => {
      const realDuration = html5Audio.duration;
      if (Number.isFinite(realDuration) && realDuration > 0) {
        mediaDuration = realDuration;
        if (waveformData && (!waveformData.duration || waveformData.duration <= 2)) {
          waveformData.duration = realDuration;
          renderWaveform();
          updateRegionUI();
        }
        // Lot B — rafraîchir immédiatement le timer dès que la durée réelle
        // est disponible, pour ne jamais rester bloqué sur 00:00 / 00:00.
        refreshMediaDurationDisplay();
      }
      console.log('[Studio] HTML5 audio metadata:', { duration: html5Audio.duration });
    };

    // Lot B — durationchange couvre le cas où la durée est mise à jour après
    // loadedmetadata (certains conteneurs MP4 mettent la durée à jour tard).
    html5Audio.ondurationchange = () => {
      const realDuration = html5Audio.duration;
      if (Number.isFinite(realDuration) && realDuration > 0) {
        mediaDuration = realDuration;
        refreshMediaDurationDisplay();
      }
    };

    html5Audio.oncanplaythrough = () => {
      if (!html5AudioCanPlay) {
        html5AudioCanPlay = true;
        console.log('[Studio] HTML5 audio can play through');
        html5AudioResolve?.(true);
      }
    };

    html5Audio.onerror = (e) => {
      const err = html5Audio?.error;
      console.error('[Studio] HTML5 audio error code:', err?.code, 'message:', err?.message, 'event:', e);
      html5AudioCanPlay = false;
      html5AudioResolve?.(false);
    };

    html5Audio.ontimeupdate = () => {
      // Gestion de la région : pause automatique à la fin de la zone confirmée.
      if (regionConfirmed && regionEnd !== null && html5Audio.currentTime >= regionEnd - 0.02) {
        pause();
        seek(regionEnd - 0.001);
      }
    };

    html5Audio.load();
  }

  // Décoder le WAV extrait en AudioBuffer natif pour un playback fiable.
  masterAudioUrl = audioBlobUrl;
  const decodePath = wavPath || (audioBlobUrl.startsWith('blob:') ? null : audioBlobUrl);
  if (decodePath && !originalIsM4a) {
    masterAudioBuffer = await decodeMasterAudio(decodePath);
    if (isValidAudioBuffer(masterAudioBuffer)) {
      masterPlayer = createMasterPlayer(studioAudioCtx, studioDestination, masterAudioBuffer);
    } else {
      console.error('[Studio] decoded audio buffer is invalid:', masterAudioBuffer);
      masterAudioBuffer = null;
    }
  }

  return { audio };
}

function isValidAudioBuffer(buffer) {
  return !!buffer
    && Number.isFinite(buffer.duration)
    && buffer.duration > 0.001
    && buffer.numberOfChannels > 0
    && buffer.sampleRate > 0;
}

function isHtml5AudioReady() {
  return !isM4aFile(currentTrack?.metadata?.originalPath || '') || html5AudioCanPlay;
}

async function waitHtml5AudioReady(timeoutMs = 10000) {
  if (!isM4aFile(currentTrack?.metadata?.originalPath || '')) return true;
  if (html5AudioCanPlay) return true;
  if (!html5AudioReadyPromise) return false;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(false), timeoutMs));
  return Promise.race([html5AudioReadyPromise, timeout]);
}

// [Claude] — 2026-07-07 — Attendre que l'élément audio de timing soit prêt
// (canplaythrough ou loadeddata), sinon le curseur et la durée peuvent être instables
// alors que le spinner a déjà disparu.
function waitAudioElementReady(audio, timeoutMs = 10000) {
  return new Promise((resolve) => {
    if (!audio) { resolve(); return; }
    if (audio.readyState >= 3 || audio.duration > 0) { resolve(); return; }

    let resolved = false;
    const done = () => {
      if (resolved) return;
      resolved = true;
      audio.removeEventListener('canplaythrough', onReady);
      audio.removeEventListener('loadeddata', onReady);
      audio.removeEventListener('error', onError);
      resolve();
    };
    const onReady = () => done();
    const onError = () => {
      console.warn('[Studio] waitAudioElementReady error');
      done();
    };

    audio.addEventListener('canplaythrough', onReady, { once: true });
    audio.addEventListener('loadeddata', onReady, { once: true });
    audio.addEventListener('error', onError, { once: true });
    setTimeout(done, timeoutMs);
  });
}

function getRegionDuration() {
  if (regionEnd === null || regionStart === null) return 0;
  return Math.max(0.01, regionEnd - regionStart);
}

function getEffectiveDuration() {
  // ABSOLUTE TIMELINE : le lecteur et la barre de progression utilisent TOUJOURS
  // la durée totale du fichier original, qu'une région soit active ou non.
  const total = getTotalDuration();
  if (total > 0) return total;
  return mixer?.getDuration?.()
    || masterPlayer?.getDuration?.()
    || els.playerAudio?.duration
    || els.player?.duration
    || 0;
}

function getEffectiveCurrentTime() {
  // ABSOLUTE TIMELINE : le temps affiché est toujours le temps absolu du fichier.
  return getStudioCurrentTime();
}

function isInsideRegion(time) {
  if (regionEnd === null) return true;
  return time >= regionStart && time < regionEnd - 0.001;
}

function storeOriginalStems(blobUrls, paths) {
  originalStemsBlobUrls = blobUrls;
  originalStemsPaths = paths;
}

function updateStudioStage(stage) {
  studioStage = stage;
  setLeftPanelCollapsed(stage === 0 ? false : isLeftPanelCollapsed);
  const tab = document.getElementById('studio-tab');
  if (tab) {
    tab.classList.remove('stage-0', 'stage-1', 'stage-2', 'stage-3');
    tab.classList.add(`stage-${stage}`);
    tab.classList.toggle('is-processing', isLoadingTrack || stage === 2);
    tab.setAttribute('aria-busy', String(isLoadingTrack || stage === 2));
  }

  updateCropButtons();
  applyWaveHidden();
  updateExportButtons();

  if (els.stageOverlay) {
    // Masquer les instructions de ciblage tant que le morceau n'est pas chargé :
    // montrer les consignes "écoutez + tracez" pendant l'extraction donnerait
    // l'illusion que le morceau est prêt alors que le son/la waveform ne le sont pas.
    els.stageOverlay.style.display = (stage === 1 && !isLoadingTrack) ? 'flex' : 'none';
  }
  // Ne jamais cacher l'overlay de chargement pendant que isLoadingTrack est
  // vrai. updateStudioStage est appelé plusieurs fois pendant loadTrack
  // (restauration de région, initialisation du stage) et écraserait
  // l'affichage du spinner, donnant l'illusion que le morceau est prêt.
  if (els.processingOverlay && !isLoadingTrack) {
    els.processingOverlay.style.display = stage === 2 ? 'flex' : 'none';
  }
  // « Annuler » : seulement pour le traitement d'une région, pas pour le chargement du morceau
  // (même voile).
  if (els.processingCancel) els.processingCancel.hidden = !(stage === 2 && !isLoadingTrack);

  // Stage 0 : aucun morceau sélectionné. Seule la liste de tracks est visible.
  const stage0 = stage === 0;
  if (els.playerWrap) els.playerWrap.style.display = stage0 ? 'none' : '';
  if (els.waveformWrap) els.waveformWrap.style.display = stage0 ? 'none' : '';
  if (els.handleRail) els.handleRail.style.display = stage0 ? 'none' : '';
  if (els.gripStart && (stage0 || regionConfirmed)) els.gripStart.style.display = 'none';
  if (els.gripEnd && (stage0 || regionConfirmed)) els.gripEnd.style.display = 'none';
  if (els.regionInfo) els.regionInfo.style.display = stage0 ? 'none' : '';
  if (els.studioCenter) els.studioCenter.style.display = stage0 ? 'none' : '';
  if (els.centerHeader) els.centerHeader.style.display = stage0 ? 'none' : '';

  // Stage 1 : seuls la waveform, le play et la sélection de région sont actifs.
  const stage1Locked = stage === 1;
  const canSeparate = !stage1Locked && regionConfirmed && !stage0 && !isLoadingTrack;
  setTransposeControlsEnabled(!stage1Locked && regionConfirmed && !stage0 && !isLoadingTrack);
  if (els.playBtn) els.playBtn.disabled = isLoadingTrack;
  if (els.stopBtn) els.stopBtn.disabled = isLoadingTrack;
  if (els.prevBtn) els.prevBtn.disabled = isLoadingTrack;
  if (els.separateBtn) els.separateBtn.disabled = !canSeparate;
  if (els.separateBtnCenter) els.separateBtnCenter.disabled = !canSeparate;
  if (els.stemsList) els.stemsList.style.display = (stage1Locked || stage0) ? 'none' : '';
  if (els.separateStatus) els.separateStatus.style.display = (stage1Locked || stage0) ? 'none' : '';

  // [Refonte v2/Global] — visibilité des zones spécifiques au skin.
  applyStudioSkinStageVisibility(getSkin(), stage);
}

let waveformProgressCleanup = null;

function setLoadingState(loading) {
  isLoadingTrack = loading;
  updateStudioStage(studioStage);
  if (els.processingLabel) els.processingLabel.textContent = loading ? 'Chargement du morceau...' : '';
  if (els.processingBar) els.processingBar.style.width = loading ? '30%' : '0%';
  if (els.processingOverlay) {
    els.processingOverlay.style.display = loading ? 'flex' : (studioStage === 2 ? 'flex' : 'none');
  }
}

// [Claude] — 2026-07-07 — Le spinner de chargement d'un morceau ne se ferme qu'après le message
// de succès explicite, ou en cas d'erreur. On ne ferme plus le spinner dans un finally aveugle.
function finishTrackLoading(name) {
  if (waveformProgressCleanup) {
    try { waveformProgressCleanup(); } catch (_) {}
    waveformProgressCleanup = null;
  }
  // Nettoyer les messages d'extraction/waveform pour ne pas laisser de texte fantôme.
  setStatus(`Morceau chargé : ${name}`);
  setLoadingState(false);
  registerStudioPlayback();
  // Lot B — contexte fichier explicite : le nom du fichier actif est affiché
  // dans le Studio. Le libellé ne laisse aucun doute sur l'onglet concerné.
  updateStudioFileContext(name);
  // S'assurer que l'overlay initial est bien caché même si updateStudioStage a été
  // appelé entre-temps (cas région confirmée + stems déjà séparés).
  if (els.processingOverlay && studioStage !== 2) {
    els.processingOverlay.style.display = 'none';
  }
}

// Lot B — affiche « Fichier du Studio : <nom> » (ou l'état vide explicite).
function updateStudioFileContext(name) {
  const trackName = currentTrack?.metadata?.name || name || '';
  const text = buildFileContextText({ tab: 'studio', fileName: trackName });
  if (els.mediaContext) els.mediaContext.textContent = text;
  // [Refonte v2] — breadcrumb "Studio / nom" dans l'en-tête centrale.
  if (els.centerTitle) els.centerTitle.textContent = trackName ? `Studio / ${trackName}` : 'Studio / Aucun fichier chargé';
}

function failTrackLoading(message) {
  if (waveformProgressCleanup) {
    try { waveformProgressCleanup(); } catch (_) {}
    waveformProgressCleanup = null;
  }
  setStatus(message);
  setLoadingState(false);
  destroyMediaPlayer();
  nowPlaying.unregisterSource('studio');
  currentTrack = null;
  updateStudioFileContext('');
  updateStudioStage(0);
  if (els.processingOverlay) {
    els.processingOverlay.style.display = 'none';
  }
}

// [Claude] — 2026-10-13 — « Le morceau est prêt » : Narcisse l'a vu (1) trop tôt, pendant un
// chargement, (2) deux fois, (3) seulement dans le Studio. Causes : l'ancien message partait à chaque
// passage à l'étape 3 — refreshStems() y passe une fois, finishRegionProcessing() une seconde, et la
// simple réouverture d'un morceau déjà séparé (pendant son chargement) aussi. Désormais il ne part
// qu'une fois, à la vraie fin d'une séparation (pistes chargées, lecteur prêt), et c'est une
// notification de l'application : visible depuis n'importe quel onglet, avec « Ouvrir le Studio »
// quand on est ailleurs.
function notifySeparationReady() {
  const name = currentTrack?.metadata?.name || currentTrack?.id || 'Le morceau';
  const inStudio = document.querySelector('.tab-btn[data-tab="studio"]')?.classList.contains('active');
  notify({
    id: 'studio-ready',
    title: 'Pistes séparées',
    message: `« ${name} » est prêt dans le Studio.`,
    action: inStudio ? null : { label: 'Ouvrir le Studio', onClick: () => document.querySelector('.tab-btn[data-tab="studio"]')?.click() },
  });
}

function setProcessingProgress(label, percent) {
  if (els.processingLabel) els.processingLabel.textContent = label;
  if (els.processingBar) {
    els.processingBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  }
}

async function startRegionProcessing() {
  if (!currentTrack || regionEnd === null) return;

  // Isolation du blocage : pause audio automatique pendant le traitement.
  pause();

  regionConfirmed = true;
  pendingRegion = { start: regionStart, end: regionEnd };
  updateStudioStage(2);
  renderWaveform();
  updateCropButtons();
  updateRegionUI();

  const jobId = `job_${Date.now()}`;
  processingJobId = jobId;
  isProcessing = true;
  updateCropButtons();

  try {
    // 1. Extraire la région audio (WAV) pour Demucs
    setProcessingProgress('Découpage de la région audio...', 10);
    const regionPath = await getRegionTrimmedPath();
    // Annulé pendant le découpage : ne pas enregistrer la région comme confirmée.
    if (processingJobId !== jobId) return;

    // 2. Sauvegarder la région dans les métadonnées
    await saveMetadata(currentTrack.id, {
      ...currentTrack.metadata,
      region: { start: regionStart, end: regionEnd, confirmed: true, trimmedPath: regionPath },
    });

    setProcessingProgress('Extraction audio terminée', 30);

    // 3. Séparation des pistes en arrière-plan (non bloquant pour l'UI)
    setProcessingProgress('Séparation des pistes en cours...', 35);
    const originalPath = currentTrack.metadata?.originalPath;
    const separationResult = await separateStems(
      currentTrack.id,
      regionPath || originalPath,
      (percent, fallback) => {
        if (processingJobId !== jobId) return;
        const normalized = fallback ? Math.min(95, 35 + percent * 0.6) : 35 + percent * 0.6;
        setProcessingProgress('Séparation des pistes en cours...', normalized);
      },
    );

    // [Claude] — 2026-10-09 — Une séparation qui échoue est dite, et le lecteur garde le son
    // original (avant : des bips de 2 s remplaçaient les pistes, sans un mot).
    if (!separationResult?.success) throw new Error(separationFailureText(separationResult));

    await refreshStems();

    if (processingJobId !== jobId) return;

    setProcessingProgress(separationResult.simulated ? 'Pistes simulées prêtes' : 'Pistes séparées', 100);
    setStatus(separationResult.simulated
      ? `Pistes simulées créées pour ${currentTrack.metadata?.name || currentTrack.id}`
      : `Pistes séparées pour ${currentTrack.metadata?.name || currentTrack.id}`);

    finishRegionProcessing(true);
  } catch (err) {
    console.error('[Studio] Region processing failed:', err);
    if (processingJobId !== jobId) return;
    setProcessingProgress(`Erreur : ${err.message}`, 0);
    setStatus(`Erreur de préparation : ${err.message}`);
    finishRegionProcessing(false);
    // Hors du Studio, l'échec doit se voir aussi (le message d'erreur vit dans le Studio).
    if (!document.querySelector('.tab-btn[data-tab="studio"]')?.classList.contains('active')) {
      notify({
        id: 'studio-ready', tone: 'error', title: 'Séparation interrompue',
        message: err.message,
        action: { label: 'Ouvrir le Studio', onClick: () => document.querySelector('.tab-btn[data-tab="studio"]')?.click() },
      });
    }
  }
}

/**
 * [Claude] — 2026-10-09 — Pourquoi la séparation a échoué, en clair (la ligne d'erreur de
 * Demucs suit).
 */
function separationFailureText(result) {
  const detail = String(result?.error || '').trim();
  if (/torchcodec/i.test(detail)) {
    return `la séparation n'a pas pu enregistrer les pistes (torchaudio demande torchcodec). ${detail}`;
  }
  return detail ? `la séparation a échoué. ${detail}` : 'la séparation n\'a retourné aucune piste';
}

function finishRegionProcessing(success) {
  isProcessing = false;
  processingJobId = null;
  if (success) {
    updateStudioStage(3);
    setTransposeControlsEnabled(true);
    setCropControlsEnabled(true);
    // Reset complet du player : forcer le retour au début de la nouvelle région.
    stop();
    seek(regionStart);
    updateProgressUI(regionStart, getEffectiveDuration());
    updatePlayhead(regionStart, getEffectiveDuration());
    if (transpose !== 0) runPitchShift();
    notifySeparationReady();
  } else {
    updateStudioStage(1);
    regionConfirmed = false;
    updateCropButtons();
  }
}

// [Claude] — 2026-10-09 — Narcisse : « l'utilisateur peut vouloir se rétracter de son choix, mais
// il doit attendre la longue fin du chargement… une option Annuler qui annule le chargement et
// revient à l'étape de la sélection de région ». La séparation est arrêtée (Demucs tué), la région
// tracée est gardée telle quelle, à modifier puis reconfirmer.
async function cancelRegionProcessing() {
  if (!isProcessing || !currentTrack) return;
  const track = currentTrack;
  processingJobId = null;
  isProcessing = false;
  regionConfirmed = false;
  pendingRegion = null;
  setProcessingProgress('', 0);
  updateStudioStage(1);
  updateRegionUI();
  updateCropButtons();
  seek(regionStart);
  setStatus('Préparation annulée : modifiez la région puis confirmez de nouveau.');
  try {
    await cancelSeparation(track.id);
  } catch (err) {
    console.warn('[Studio] cancelSeparation failed:', err);
  }
  // La région enregistrée redevient « à confirmer » (sinon, à la réouverture, elle serait
  // restaurée comme confirmée).
  const metadata = { ...track.metadata, region: { start: regionStart, end: regionEnd, confirmed: false } };
  track.metadata = metadata;
  try { await saveMetadata(track.id, metadata); } catch (err) { console.warn('[Studio] saveMetadata failed:', err); }
}

export async function loadTrack(trackId) {
  if (isLoadingTrack) return;
  let trackName = trackId;
  try {
    if (isPlaying) pause();
    stop();
    nowPlaying.unregisterSource('studio');
    setLoadingState(true);
    mixer?.reset();
    currentWaveformTrackId = null;
    // [OpenCode] — Passe corrective — Nettoyer immédiatement l'ancien état
    // visuel lors d'un changement de fichier : l'ancienne waveform / ancien
    // nom ne doivent jamais être visibles pendant le chargement du nouveau
    // morceau (rien ne doit paraître "prêt" tant que play/seek ne sont pas réels).
    waveformData = null;
    if (els.waveform) {
      const ctx = els.waveform.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, els.waveform.width, els.waveform.height);
    }
    if (els.waveformWrap) els.waveformWrap.style.display = 'none';
    if (els.regionInfo) els.regionInfo.style.display = 'none';
    const metadata = await loadMetadata(trackId);
    currentTrack = { id: trackId, metadata };
    trackName = metadata?.name || trackId;
    // Mettre à jour le contexte fichier immédiatement, sans attendre la fin
    // du chargement (extraction audio + waveform). Sans cela, le texte
    // « Aucun fichier chargé dans le Studio » persiste pendant tout le
    // chargement, en contradiction avec le backdrop qui affiche déjà le nom.
    updateStudioFileContext(trackName);

    const originalBlobUrl = await readOriginalAsBlobUrl(trackId);
    if (!originalBlobUrl) {
      failTrackLoading('Fichier original introuvable');
      return;
    }

    // Détection audio-only par extension dès le départ (le probe navigateur est
    // peu fiable sur certains conteneurs M4A/AAC).
    isAudioOnly = isAudioOnlyByExtension(metadata?.originalPath || '');
    const originalIsM4a = isM4aFile(metadata?.originalPath || '');

    // Extraction WAV : utilisé pour la waveform et les stems.
    // Pour M4A, la lecture elle-même passera par un élément <audio> HTML5.
    let wavBytes = null;
    let wavPath = null;
    if (window.electronAPI?.studio?.extractAudio) {
      try {
        setStatus('Extraction audio en cours...');
        wavPath = await window.electronAPI.studio.extractAudio(trackId, metadata?.originalPath);
      } catch (err) {
        console.warn('[Studio] extractAudio failed:', err);
      }
    }

    if (wavPath && window.electronAPI?.files?.readBinary) {
      try {
        wavBytes = await window.electronAPI.files.readBinary(wavPath);
      } catch (err) {
        console.warn('[Studio] readBinary wav failed:', err);
      }
    }

    // Pour M4A, on laisse l'élément HTML5 audio récupérer la vraie durée via
    // loadedmetadata. Pour les autres formats, on probe le WAV.
    if (!originalIsM4a) {
      const durationSourceBlob = wavBytes
        ? URL.createObjectURL(new Blob([wavBytes], { type: 'audio/wav' }))
        : originalBlobUrl;
      const info = await inspectMedia(durationSourceBlob);
      mediaDuration = info.duration || 0;
      if (wavBytes && durationSourceBlob !== originalBlobUrl) {
        URL.revokeObjectURL(durationSourceBlob);
      }
    }

    // Créer les players.
    // Pour M4A, l'audio HTML5 caché sera la source principale ; le WAV est
    // toujours disponible pour la waveform et la séparation de stems.
    await createMediaPlayer(originalBlobUrl, wavPath, wavBytes, !isAudioOnly);
    updateAudioBackdrop(metadata?.name || trackId);

    if (currentBlobUrl) {
      // Différer la révocation pour éviter les races avec le player précédent.
      const revoked = currentBlobUrl;
      setTimeout(() => URL.revokeObjectURL(revoked), 5000);
    }
    currentBlobUrl = originalBlobUrl;

    resetTransposeState();
    isAudioReady = false;
    pendingTranspose = 0;

    const onAudioReady = async () => {
      if (isAudioReady) return;
      isAudioReady = true;
      // On ne crée PAS de MediaElementSourceNode au chargement : cela couperait
      // définitivement la sortie native. On route vers WebAudio seulement au moment
      // où une transposition est réellement demandée.
      if (pendingTranspose !== 0 || transpose !== 0) {
        await runPitchShift();
      }
    };
    playerAudio?.addEventListener('canplaythrough', onAudioReady, { once: true });
    playerAudio?.addEventListener('loadedmetadata', onAudioReady, { once: true });
    playerAudio?.addEventListener('loadeddata', onAudioReady, { once: true });

    audioWavPath = wavPath || null;

    // Attendre explicitement que l'élément audio de timing soit prêt avant de débloquer l'UI.
    await waitAudioElementReady(playerAudio);
    if (html5Audio) await waitHtml5AudioReady(10000);

    // Restaurer la région persistée si elle existe et est confirmée
    if (metadata?.region?.confirmed) {
      regionStart = metadata.region.start;
      regionEnd = metadata.region.end;
      // [Claude] — 2026-10-09 — Sans pistes (séparation ratée, anciens bips écartés), la région
      // gardée n'est plus « confirmée » : l'étape 1 propose de nouveau « Confirmer la région ».
      // Avant, l'étape 1 s'ouvrait avec une région confirmée : « Confirmer » caché et « ↩ »
      // grisé, impossible d'en sortir (capture de Narcisse).
      const stemPaths = await getStems(trackId);
      const hasStems = Object.values(stemPaths).some(Boolean);
      regionConfirmed = hasStems;
      renderWaveform();
      updateRegionUI();
      updateCropButtons();
      // Reset player : revenir au début de la région confirmée sur la timeline globale.
      stop();
      seek(regionStart);
      // Si les stems existent déjà, on passe directement à l'étape 3
      if (hasStems) {
        updateStudioStage(3);
        setTransposeControlsEnabled(true);
        setCropControlsEnabled(true);
      } else {
        updateStudioStage(1);
      }
    } else {
      // Pas de région confirmée : initialiser une région par défaut de 5 min max.
      const totalDuration = getTotalDuration();
      regionStart = 0;
      regionEnd = totalDuration > 0
        ? Math.min(totalDuration, MAX_REGION_DURATION)
        : null;
      regionConfirmed = false;
      renderWaveform();
      updateRegionUI();
      updateCropButtons();
      updateStudioStage(1);
    }

    await refreshTrackList();
    await refreshStems();

    // Génération waveform : le chargement n'est terminé que lorsque l'audio ET
    // la waveform sont prêts. Le spinner reste actif pendant l'analyse.
    await generateWaveformBlocking(wavPath, metadata?.originalPath);

    finishTrackLoading(trackName);
    await separateShortTrackDirectly(trackId);
  } catch (err) {
    console.error('Failed to load track:', err);
    failTrackLoading(`Erreur de chargement : ${err.message}`);
  } finally {
    // Sécurité : si loadTrack quitte avec le spinner encore actif (timeout,
    // exception silencieuse, etc.), on force la fermeture du chargement initial.
    if (isLoadingTrack) {
      setLoadingState(false);
      setStatus('Chargement terminé');
    }
  }
}

// [Claude] — 2026-07-07 — Génération waveform : attendue avant la fin du chargement
// du morceau. Le spinner reste affiché pendant toute la durée de l'analyse ; le
// transport n'est débloqué que lorsque l'audio ET la waveform sont prêts.
// Un timeout de 15s évite un blocage infini si le worker Python est coincé.
async function generateWaveformBlocking(preferredWavPath, fallbackOriginalPath) {
  const trackId = currentTrack?.id;
  currentWaveformTrackId = trackId;

  // [Claude] — 2026-10-09 — Narcisse : « bug au niveau de la waveform » (waveform vide sur un
  // MP4 de 7:47, aucune région traçable). Le calcul passait uniquement par Python, coupé au bout
  // de 15 s. Le son est déjà décodé pour la lecture : les crêtes en sont tirées tout de suite,
  // sans Python ni délai. Python ne sert plus que si ce son décodé manque (M4A).
  const decoded = peaksFromAudioBuffer(masterAudioBuffer);
  if (decoded) {
    applyWaveformData(decoded);
    return;
  }
  if (!window.electronAPI?.studio?.generateWaveform) return;

  const cleanupProgress = () => {
    if (waveformProgressCleanup) {
      try { waveformProgressCleanup(); } catch (_) {}
      waveformProgressCleanup = null;
    }
  };
  cleanupProgress();

  waveformProgressCleanup = window.electronAPI.studio.onWaveformProgress?.((event) => {
    const percent = event?.percent ?? 0;
    setStatus(`Analyse waveform en cours... ${percent}%`);
    if (els.processingLabel) els.processingLabel.textContent = `Analyse waveform en cours... ${percent}%`;
    if (els.processingBar) els.processingBar.style.width = `${40 + Math.min(50, percent * 0.5)}%`;
  });

  const tryGenerate = async (path) => {
    if (!path) return null;
    try {
      setStatus('Analyse waveform en cours...');
      return await window.electronAPI.studio.generateWaveform(path);
    } catch (err) {
      console.warn('[Studio] generateWaveform failed:', err);
      return null;
    }
  };

  const timeout = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const data = await Promise.race([
    // (await …) : avant, la promesse elle-même était « vraie » et le repli sur l'original
    // ne se faisait jamais.
    (async () => (await tryGenerate(preferredWavPath)) || await tryGenerate(fallbackOriginalPath))(),
    timeout(15000),
  ]);
  cleanupProgress();

  // Si l'utilisateur a changé de morceau entre-temps, ignorer ce résultat.
  if (currentTrack?.id !== trackId || currentWaveformTrackId !== trackId) return;

  if (data) {
    applyWaveformData(data);
  } else {
    console.warn('[Studio] waveform generation timed out or failed');
  }
}

function applyWaveformData(data) {
  waveformData = data;
  renderWaveform();
  updateRegionUI();
  updatePlayhead(getStudioCurrentTime(), getEffectiveDuration());
  // Lot B — la waveform apporte souvent la durée avant le lecteur HTML5 :
  // rafraîchir le timer dès que la waveform est prête.
  refreshMediaDurationDisplay();
}

/**
 * Crêtes de la waveform tirées d'un AudioBuffer déjà décodé : même forme que le calcul Python
 * (`generate_waveform` d'audio-processor.py) — 400 crêtes, maximum absolu de chaque bloc.
 */
export function peaksFromAudioBuffer(buffer, numPeaks = 400) {
  if (!buffer || !(buffer.length > 0) || !(buffer.numberOfChannels > 0)) return null;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c));
  const block = Math.max(1, Math.floor(buffer.length / numPeaks));
  const peaks = [];
  for (let i = 0; i < numPeaks; i++) {
    const start = i * block;
    const end = Math.min(start + block, buffer.length);
    let peak = 0;
    for (let j = start; j < end; j++) {
      // Mono comme en Python : moyenne des canaux.
      let sum = 0;
      for (const data of channels) sum += data[j];
      const v = Math.abs(sum / channels.length);
      if (v > peak) peak = v;
    }
    peaks.push(Math.round(peak * 10000) / 10000);
  }
  return { duration: Math.round(buffer.duration * 1000) / 1000, peaks };
}

function renderWaveform() {
  if (!els.waveform || !waveformData) return;
  const canvas = els.waveform;
  const wrap = els.waveformWrap;
  const rect = wrap.getBoundingClientRect();
  canvas.width = Math.max(1, Math.floor(rect.width));
  canvas.height = Math.max(1, Math.floor(rect.height));
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const center = h / 2;

  ctx.clearRect(0, 0, w, h);
  // [Refonte v2/Global] — la waveform hérite de sa couleur skin via CSS.
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--r-waveform')
    || getComputedStyle(document.body).getPropertyValue('--text')
    || '#1f2937';

  let peaks = waveformData.peaks || [];
  if (peaks.length === 0) return;

  // La waveform affiche toujours le fichier ENTIER, jamais zoomée sur la région.
  const totalDuration = getTotalDuration() || 1;
  canvas.dataset.totalDuration = String(totalDuration);

  const step = Math.max(1, w / peaks.length);
  for (let i = 0; i < peaks.length; i++) {
    const amp = peaks[i] * center * 0.95;
    const x = i * step;
    ctx.fillRect(x, center - amp, Math.max(1, step - 0.5), amp * 2);
  }
}


function updateProgressUI(current, duration) {
  if (!els.progress || !els.time) return;
  // Lot B — ne jamais afficher NaN/Infinity. Le temps courant et la durée
  // utilisent le même formateur robuste.
  const dur = isValidMediaDuration(duration) ? Number(duration) : getTotalDuration();
  const cur = Number.isFinite(current) ? Math.max(0, Math.min(current, dur > 0 ? dur : current)) : 0;
  const pct = dur > 0 ? (cur / dur) * 100 : 0;
  els.progress.value = Math.max(0, Math.min(100, pct));
  // ABSOLUTE TIMELINE : le timer affiche toujours le temps absolu du fichier.
  els.time.textContent = `${formatDuration(cur)} / ${formatDuration(dur)}`;
  // Mémorise la dernière durée valide pour les rafraîchissements différés.
  if (isValidMediaDuration(dur)) lastKnownDuration = dur;
}

// Lot B — rafraîchit l'affichage du timer à partir de la durée réellement
// disponible. Appelé à loadedmetadata / durationchange / waveform ready,
// ainsi qu'après un changement de fichier. Ne force pas la lecture.
let lastKnownDuration = 0;
function refreshMediaDurationDisplay() {
  const dur = getTotalDuration();
  if (isValidMediaDuration(dur)) {
    lastKnownDuration = dur;
  }
  const cur = getStudioCurrentTime() || 0;
  updateProgressUI(cur, isValidMediaDuration(dur) ? dur : (isValidMediaDuration(lastKnownDuration) ? lastKnownDuration : 0));
}


async function runPitchShift() {
  if (!currentTrack) return;

  // Transposition interdite tant que la région n'est pas confirmée.
  if (!regionConfirmed) return;

  const hasStems = mixer?.hasStems();
  if (hasStems) {
    try {
      mixer.setDetune(transpose);
      if (els.transposeStatus) {
        els.transposeStatus.textContent = transpose !== 0
          ? `${transpose > 0 ? '+' : '−'}${Math.abs(transpose)} demi‑ton${Math.abs(transpose) > 1 ? 's' : ''}`
          : '';
      }
    } catch (err) {
      console.error('[Studio] setDetune failed:', err);
      if (els.transposeStatus) els.transposeStatus.textContent = 'Erreur transposition stems';
    }
    return;
  }

  // Sans stems (fallback Étape 1) : pitch-shift sur le lecteur master buffer.
  if (masterPlayer) {
    await masterPlayer.setPitch(transpose);
    if (els.transposeStatus) {
      els.transposeStatus.textContent = transpose !== 0
        ? `${transpose > 0 ? '+' : '−'}${Math.abs(transpose)} demi‑ton${Math.abs(transpose) > 1 ? 's' : ''}`
        : '';
    }
  }
}

// [Claude] — 2026-07-07 — Pendant la prévisualisation (région non confirmée), la source de vérité
// de la position de lecture est le curseur VISUEL (slider/waveform), pas le lecteur audio,
// afin d'éviter que l'audio ne reparte d'une ancienne position si currentTime n'a pas encore
// convergé après un seek.
function getVisualCursorTime() {
  const duration = getTotalDuration() || 1;
  const sliderValue = Number(els.progress?.value) || 0;
  return Math.max(0, Math.min((sliderValue / 100) * duration, duration));
}

// [Claude] — 2026-07-07 — Le seek sur un élément HTML5 audio est asynchrone (notamment M4A/AAC).
// Attendre explicitement l'événement 'seeked' avant de lancer play() évite que le son ne parte
// de l'ancienne position.
function seekHtml5Audio(audio, time) {
  return new Promise((resolve) => {
    if (!audio) { resolve(); return; }

    // Déjà à la bonne position : résoudre immédiatement.
    if (audio.readyState >= 1 && Math.abs(audio.currentTime - time) < 0.001) {
      resolve();
      return;
    }

    let resolved = false;
    const done = () => {
      if (resolved) return;
      resolved = true;
      audio.removeEventListener('seeked', onSeeked);
      audio.removeEventListener('error', onError);
      resolve();
    };
    const onSeeked = () => done();
    const onError = () => {
      console.warn('[Studio] seekHtml5Audio error, currentTime may be out of sync');
      done();
    };

    audio.addEventListener('seeked', onSeeked, { once: true });
    audio.addEventListener('error', onError, { once: true });

    try {
      audio.currentTime = time;
    } catch (err) {
      console.warn('[Studio] Failed to set html5Audio.currentTime:', err);
      done();
      return;
    }

    // Timeout de sécurité : certains navigateurs ne déclenchent pas 'seeked' si l'audio n'est pas prêt.
    setTimeout(done, 400);
  });
}

export async function play() {
  if (isLoadingTrack || isPlaying || playAttempt) return;
  const attempt = {};
  playAttempt = attempt;
  try {
    await startStudioPlayback(attempt);
  } finally {
    if (playAttempt === attempt) playAttempt = null;
  }
}

async function startStudioPlayback(attempt) {
  const canPlay = await waitHtml5AudioReady();
  if (playAttempt !== attempt) return;
  if (!canPlay) {
    setStatus('Audio non prêt — réessayez dans un instant');
    return;
  }

  if (!mixer?.hasStems() && !masterPlayer && !html5Audio) return;

  ensureStudioAudioContext();
  if (studioAudioCtx?.state === 'suspended') {
    try { await studioAudioCtx.resume(); } catch (_) {}
  }
  if (playAttempt !== attempt) return;

  // ABSOLUTE TIMELINE : la position de départ est explicitement synchronisée sur le curseur visuel.
  let resumeTime = getVisualCursorTime();

  // Si une région est confirmée, on restreint la lecture à la région.
  if (regionConfirmed) {
    if (regionEnd !== null && !isInsideRegion(resumeTime)) {
      resumeTime = regionStart;
    }
  }

  // Synchronisation EXPLICITE de tous les lecteurs "silencieux" / de timing sur la position visuelle.
  if (playerAudio && playerAudio.currentTime != null) playerAudio.currentTime = resumeTime;
  if (playerVideo && playerVideo.currentTime != null) playerVideo.currentTime = resumeTime;
  if (masterPlayer) masterPlayer.seek(resumeTime);

  if (mixer?.hasStems()) {
    // Convertir le temps absolu en temps local dans la région extraite.
    const localTime = Math.max(0, Math.min(getRegionDuration(), resumeTime - regionStart));
    mixer.seek(localTime);
    // [Claude] — 2026-10-09 — Transposition posée AVANT de lancer : avant, setDetune relançait
    // aussitôt toutes les pistes (un deuxième départ, et un trou, à chaque Play).
    if (transpose !== 0) mixer.setDetune(transpose);
    mixer.play();
  } else if (html5Audio) {
    // Le seek HTML5 audio est asynchrone : on attend explicitement avant de lancer play().
    const audio = html5Audio;
    audio.volume = Math.min(1, dbToGain(studioVolumeDb));
    await seekHtml5Audio(audio, resumeTime);
    if (playAttempt !== attempt) return;
    try { await audio.play(); }
    catch (err) { console.error('[Studio] HTML5 play failed:', err); return; }
    if (playAttempt !== attempt) return;
  } else if (masterPlayer) {
    masterPlayer.seek(resumeTime);
    masterPlayer.play();
    if (transpose !== 0) await masterPlayer.setPitch(transpose);
    if (playAttempt !== attempt) return;
  }

  // Synchroniser les éléments média visuels sur la position absolue.
  if (playerVideo && playerVideo.currentTime != null) {
    playerVideo.currentTime = resumeTime;
    playerVideo.play().catch(() => {});
  }

  isPlaying = true;
  studioPaused = false;
  if (els.playBtn) els.playBtn.textContent = '⏸';
  startSyncLoop();
  nowPlaying.notifyStarted('studio');
}

export function pause() {
  if (isLoadingTrack) return;
  playAttempt = null;
  const wasPlaying = isPlaying;
  if (mixer?.hasStems()) {
    mixer.pause();
  } else if (html5Audio) {
    html5Audio.pause();
  } else {
    masterPlayer?.pause();
  }
  if (playerVideo) {
    playerVideo.pause();
    playerVideo.playbackRate = 1.0;
  }
  isPlaying = false;
  if (wasPlaying) studioPaused = true;
  if (els.playBtn) els.playBtn.textContent = '▶';
  stopSyncLoop();
  if (wasPlaying) nowPlaying.notifyPaused('studio');
}

export function stop() {
  if (isLoadingTrack) return;
  playAttempt = null;
  mixer?.stop();
  masterPlayer?.stop();
  const target = regionConfirmed ? regionStart : 0;
  if (html5Audio) {
    html5Audio.pause();
    html5Audio.currentTime = target;
  }
  if (playerVideo && playerVideo.currentTime != null) playerVideo.currentTime = target;
  if (playerAudio && playerAudio.currentTime != null) playerAudio.currentTime = target;
  isPlaying = false;
  studioPaused = false;
  if (els.playBtn) els.playBtn.textContent = '▶';
  updateProgressUI(target, getEffectiveDuration());
  updatePlayhead(target, getEffectiveDuration());
  stopSyncLoop();
  nowPlaying.notifyStopped('studio');
}

function clampToRegion(time) {
  // ABSOLUTE TIMELINE : le seek reste libre sur le fichier entier, sauf si on
  // est en mode lecture région confirmée où on reboucle au début de la région.
  if (regionConfirmed && regionEnd !== null) {
    return Math.max(regionStart, Math.min(time, regionEnd - 0.001));
  }
  return Math.max(0, Math.min(time, getTotalDuration()));
}

function seek(time) {
  if (isLoadingTrack) return;
  const clamped = clampToRegion(time);
  if (playerVideo && playerVideo.currentTime != null) playerVideo.currentTime = clamped;
  if (playerAudio && playerAudio.currentTime != null) playerAudio.currentTime = clamped;
  if (html5Audio) html5Audio.currentTime = clamped;
  if (mixer?.hasStems()) {
    const localTime = Math.max(0, Math.min(getRegionDuration(), clamped - regionStart));
    mixer.seek(localTime);
  } else {
    masterPlayer?.seek(clamped);
  }
  updateProgressUI(clamped, getEffectiveDuration());
  updatePlayhead(clamped, getEffectiveDuration());
}

async function refreshStems() {
  if (!currentTrack) {
    renderStems({});
    return;
  }
  const stemPaths = await getStems(currentTrack.id);
  const blobUrls = await readAllStemsAsBlobUrls(currentTrack.id);
  renderStems(stemPaths);

  const hasStems = Object.values(stemPaths).some(Boolean);
  updateSeparateButton(hasStems);
  if (hasStems) {
    storeOriginalStems(blobUrls, stemPaths);
    await mixer.loadStems(stemPaths);
    mixer.setMasterVolume(studioVolumeDb);
    updateExportButtons();
    if (transpose !== 0) mixer.setDetune(transpose);
    // Si la région était déjà confirmée, on passe automatiquement à l'étape 3
    if (regionConfirmed && studioStage !== 3) {
      updateStudioStage(3);
      setTransposeControlsEnabled(true);
      setCropControlsEnabled(true);
    }
  } else {
    mixer.reset();
    storeOriginalStems(null, null);
  }
}

function updateSeparateButton(hasStems) {
  // [Claude] — 2026-10-13 — Une fois les pistes là, « Réanalyser le fichier » était en tête du panneau
  // (Atelier) ou dans l'en-tête du lecteur (Scène) : la place d'une action principale, pour une
  // action rare. Il devient « Refaire la séparation », discret, sous la liste des pistes, au même
  // endroit dans les deux habillages (studio.css : .studio-separate-done). Avant la séparation, le
  // bouton « Séparer les pistes » garde sa place d'action principale.
  const globalText = hasStems ? '↻ Refaire la séparation' : '🎚 Séparer les pistes';
  const v2Text = globalText;
  const title = hasStems
    ? 'Relancer la séparation des pistes à partir du fichier original'
    : 'Séparer les pistes (basse, batterie, voix, autres, piano) avec Demucs';
  if (els.separateBtn) {
    els.separateBtn.textContent = globalText;
    els.separateBtn.title = title;
    els.separateBtn.classList.toggle('studio-separate-done', hasStems);
    els.separateBtn.disabled = !regionConfirmed;
  }
  if (els.separateBtnCenter) {
    els.separateBtnCenter.textContent = v2Text;
    els.separateBtnCenter.title = title;
    els.separateBtnCenter.classList.toggle('studio-separate-done', hasStems);
    els.separateBtnCenter.disabled = !regionConfirmed;
  }
}

function renderStems(stemPaths) {
  if (!els.stemsList) return;
  els.stemsList.innerHTML = '';

  const labels = {
    bass: 'Basse',
    drums: 'Batterie',
    vocals: 'Voix',
    other: 'Autres',
    piano: 'Piano',
  };

  const mixerState = mixer?.getState?.() || {};

  for (const stem of STEMS) {
    const path = stemPaths[stem];
    const row = document.createElement('div');
    row.className = 'studio-stem-row';
    row.dataset.stem = stem; // [Refonte] pastille de couleur par stem en CSS

    const name = document.createElement('div');
    name.className = 'studio-stem-name';
    name.textContent = labels[stem];

    const s = mixerState[stem] || { muted: false, solo: false, volumeDb: 0 };

    const muteBtn = document.createElement('button');
    muteBtn.textContent = 'M';
    muteBtn.title = 'Muet — couper le son de cette piste';
    muteBtn.setAttribute('aria-label', 'Muet');
    muteBtn.className = 'studio-stem-btn';
    if (s.muted) muteBtn.classList.add('active');
    muteBtn.addEventListener('click', () => {
      if (isLoadingTrack) return;
      const muted = !muteBtn.classList.contains('active');
      muteBtn.classList.toggle('active', muted);
      mixer?.setMute(stem, muted);
    });

    const soloBtn = document.createElement('button');
    soloBtn.textContent = 'S';
    soloBtn.title = 'Solo — écouter uniquement cette piste';
    soloBtn.setAttribute('aria-label', 'Solo');
    soloBtn.className = 'studio-stem-btn';
    if (s.solo) soloBtn.classList.add('active');
    soloBtn.addEventListener('click', () => {
      if (isLoadingTrack) return;
      const soloed = !soloBtn.classList.contains('active');
      soloBtn.classList.toggle('active', soloed);
      mixer?.setSolo(stem, soloed);
    });

    const volumeWrap = document.createElement('div');
    volumeWrap.className = 'studio-stem-volume-wrap';

    const volume = document.createElement('input');
    volume.type = 'range';
    volume.min = '-60';
    volume.max = '6';
    volume.step = '1';
    volume.value = String(s.volumeDb);
    volume.className = 'studio-stem-volume';
    volume.title = `Volume ${labels[stem]} (dB)`;
    volume.setAttribute('aria-label', `Volume ${labels[stem]}`);
    volume.addEventListener('input', () => {
      if (isLoadingTrack) return;
      const db = Number(volume.value);
      label.textContent = formatDb(db);
      mixer?.setVolume(stem, db);
    });

    const label = document.createElement('span');
    label.className = 'studio-stem-volume-label';
    label.textContent = formatDb(s.volumeDb);

    volumeWrap.appendChild(volume);
    volumeWrap.appendChild(label);

    if (!path) {
      row.classList.add('studio-stem-missing');
      muteBtn.disabled = true;
      soloBtn.disabled = true;
      volume.disabled = true;
    }

    row.appendChild(name);
    row.appendChild(muteBtn);
    row.appendChild(soloBtn);
    row.appendChild(volumeWrap);
    els.stemsList.appendChild(row);
  }
}

function formatDb(db) {
  if (db <= -60) return '-∞ dB';
  return `${db > 0 ? '+' : ''}${db} dB`;
}


// ── Export (studio-export.js) ──────────────────────────────────────────────
let exportBusy = false;
function updateExportButtons() {
  const wav = document.getElementById('studio-export-wav-btn');
  const midi = document.getElementById('studio-export-midi-btn');
  const ready = Boolean(currentTrack) && studioStage >= 1 && !isLoadingTrack && !isProcessing && !exportBusy;
  if (wav) wav.disabled = !(ready && (mixer?.hasStems?.() || masterAudioBuffer));
  if (midi) midi.disabled = !(ready && window.electronAPI?.pedagogie?.transcribePiano);
}

function exportFailed(title, err) {
  console.error(`[Studio] ${title}`, err);
  notify({ id: 'studio-export', tone: 'error', title, message: err?.message || String(err || '') });
}

async function withExportBusy(button, label, task) {
  const original = button?.textContent;
  exportBusy = true;
  updateExportButtons();
  if (button) button.textContent = label;
  try { await task(); } finally {
    exportBusy = false;
    if (button) button.textContent = original;
    updateExportButtons();
  }
}

async function exportMixWav() {
  const files = window.electronAPI?.files;
  if (!currentTrack || !files?.saveDialog || !files?.writeBinary) return;
  const name = currentTrack.metadata?.name || currentTrack.id;
  const target = await files.saveDialog({
    defaultPath: exportFileName(name, transpose ? `mixage ${transpose > 0 ? '+' : ''}${transpose}` : 'mixage', 'wav'),
    filters: [{ name: 'Fichier WAV', extensions: ['wav'] }],
  });
  if (!target) return;
  await withExportBusy(document.getElementById('studio-export-wav-btn'), 'Export en cours…', async () => {
    try {
      const masterDb = studioVolumeDb;
      let sources;
      let duration;
      if (mixer?.hasStems?.()) {
        const buffers = mixer.getSources();
        const state = mixer.getState();
        sources = Object.entries(buffers).map(([stem, buffer]) => ({ buffer, gain: effectiveGain(stem, state, masterDb) }));
        duration = Math.max(...Object.values(buffers).map((b) => b.duration));
      } else if (masterAudioBuffer) {
        const start = regionEnd !== null ? regionStart : 0;
        const end = regionEnd !== null ? regionEnd : masterAudioBuffer.duration;
        sources = [{ buffer: masterAudioBuffer, gain: dbToGain(masterDb), offset: start }];
        duration = Math.max(0.1, end - start);
      } else {
        throw new Error('aucun son chargé');
      }
      if (!sources.some((src) => src.gain > 0)) throw new Error('toutes les pistes sont coupées');
      const { channels, sampleRate, transposed } = await renderMix({ sources, duration, transpose, createPitchShifter });
      await files.writeBinary(target, encodeWav(channels, sampleRate));
      notify({
        id: 'studio-export',
        title: 'Mixage exporté',
        message: transpose && !transposed
          ? `${target} — sans la transposition (indisponible à l'export sur cet ordinateur).`
          : target,
      });
    } catch (err) {
      exportFailed('Export du mixage impossible', err);
    }
  });
}

async function exportPianoMidi() {
  const files = window.electronAPI?.files;
  const transcribe = window.electronAPI?.pedagogie?.transcribePiano;
  if (!currentTrack || !files?.saveDialog || !files?.writeBinary || !transcribe) return;
  const name = currentTrack.metadata?.name || currentTrack.id;
  const target = await files.saveDialog({
    defaultPath: exportFileName(name, 'piano', 'mid'),
    filters: [{ name: 'Fichier MIDI', extensions: ['mid', 'midi'] }],
  });
  if (!target) return;
  await withExportBusy(document.getElementById('studio-export-midi-btn'), 'Transcription du piano…', async () => {
    try {
      // La piste piano séparée si elle existe (déjà limitée à la région) ; sinon le son du morceau,
      // dont on ne garde que la région.
      const pianoStem = originalStemsPaths?.piano || null;
      const source = pianoStem || audioWavPath || currentTrack.metadata?.originalPath;
      const range = pianoStem ? {} : { from: regionEnd !== null ? regionStart : 0, to: regionEnd };
      if (!source) throw new Error('fichier introuvable');
      const result = await transcribe(source);
      if (!result?.available) {
        throw new Error(result?.reason === 'dependency-missing'
          ? `la transcription du piano demande des modules Python qui manquent (${result.detail || 'piano_transcription_inference, torch, librosa'}).`
          : (result?.detail || 'la transcription a échoué'));
      }
      const events = transcriptionToEvents(result.notes, { shift: transpose, pedals: result.pedals, ...range });
      const count = events.filter((e) => e.type === 'note_on').length;
      if (!count) throw new Error(pianoStem ? 'aucune note trouvée dans la piste piano' : 'aucune note de piano trouvée');
      await files.writeBinary(target, buildMidiFile(events, { name: `${name} — piano` }));
      notify({ id: 'studio-export', title: 'Piano exporté en MIDI', message: `${count} notes${pianoStem ? '' : ' (morceau entier, sans séparation)'} — ${target}` });
    } catch (err) {
      exportFailed('Export MIDI impossible', err);
    }
  });
}

async function getRegionTrimmedPath() {
  if (regionEnd === null || !currentTrack) return currentTrack.metadata?.originalPath;
  try {
    setStatus('Découpage de la région audio...');
    const sourcePath = audioWavPath || currentTrack.metadata?.originalPath;
    if (!sourcePath) return currentTrack.metadata?.originalPath;

    if (window.electronAPI?.studio?.trimRegion) {
      const tempPath = await window.electronAPI.studio.trimRegion(
        currentTrack.id,
        sourcePath,
        regionStart,
        regionEnd,
      );
      return tempPath;
    }
    return currentTrack.metadata?.originalPath;
  } catch (err) {
    console.warn('[Studio] Region trim failed, using original:', err);
    setStatus('Découpage impossible, utilisation du fichier entier');
    return currentTrack.metadata?.originalPath;
  }
}

async function runSeparation() {
  if (!currentTrack) {
    setStatus('Aucun morceau sélectionné');
    return;
  }
  if (!window.electronAPI?.studio?.separate) {
    setStatus('Séparation non disponible en mode navigateur');
    return;
  }

  let tempPath = null;
  try {
    els.separateBtn.disabled = true;
    els.separateStatus.textContent = 'Séparation en cours...';
    const originalPath = await getRegionTrimmedPath();
    if (originalPath !== currentTrack.metadata?.originalPath) tempPath = originalPath;
    const result = await separateStems(
      currentTrack.id,
      originalPath,
      (percent) => {
        els.separateStatus.textContent = `Séparation en cours : ${Math.round(percent)}%`;
      },
    );

    // Ne re-router l'audio que si la séparation a réussi (succès explicite ou simulation).
    // [Claude] — 2026-10-09 — Un message d'erreur n'est pas un succès.
    if (result?.success !== true) {
      throw new Error(separationFailureText(result));
    }

    els.separateStatus.textContent = result.simulated ? 'Pistes simulées (Demucs non installé)' : 'Séparation terminée';
    await refreshStems();
    setStatus(result.simulated ? 'Pistes simulées créées' : 'Pistes séparées');
  } catch (err) {
    console.error('Separation failed:', err);
    els.separateStatus.textContent = `Erreur : ${err.message}`;
    setStatus(`Erreur de séparation : ${err.message}`);
    // Protection AudioContext : on ne touche PAS au routage principal en cas d'erreur.
  } finally {
    els.separateBtn.disabled = false;
    if (tempPath) window.electronAPI.files.deleteFile(tempPath).catch(() => {});
  }
}

export function switchToStudioTab() {
  document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab: 'studio' } }));
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
