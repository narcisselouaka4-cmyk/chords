const { contextBridge, ipcRenderer, webUtils } = require('electron');

// [Claude] — 2026-10-19 — Audit Codex (P0) : exposait TOUTES les variables
// d'environnement préfixées IA_ au renderer (une seule à y lire aujourd'hui
// suffirait à ce qu'une future variable non prévue pour le renderer s'y
// retrouve aussi). Repli de confort développeur pour un .env local
// (src/ai/ai-client.js, getApiConfig) — le modèle produit reste « clé
// personnelle saisie dans Réglages » ; ceci ne change que la liste exposée.
const IA_ENV_ALLOWLIST = ['IA_API_KEY', 'IA_BASE_URL', 'IA_MODEL'];
function getIAEnvVars() {
  const env = {};
  try {
    for (const key of IA_ENV_ALLOWLIST) {
      if (process.env[key]) env[key] = process.env[key];
    }
  } catch (e) {
    // process.env inaccessible selon le sandboxing
  }
  return env;
}

contextBridge.exposeInMainWorld('electronAPI', {
  env: getIAEnvVars(),
  midi: {
    getInputs: () => ipcRenderer.invoke('midi:get-inputs'),
    refreshInputs: () => ipcRenderer.invoke('midi:refresh-inputs'),
    // [Claude] — 2026-10-02 — État réel de l'entrée (le main décide seul des connexions).
    getStatus: () => ipcRenderer.invoke('midi:get-status'),
    openInput: (portId) => ipcRenderer.invoke('midi:open-input', portId),
    closeInput: () => ipcRenderer.invoke('midi:close-input'),
    // [Claude] — 2026-09-24 — Sortie MIDI (démo des mouvements vers un VST).
    getOutputs: () => ipcRenderer.invoke('midi:get-outputs'),
    openOutput: (outputId) => ipcRenderer.invoke('midi:open-output', outputId),
    send: (bytes) => ipcRenderer.send('midi:send', bytes),
    onNoteOn: (callback) => ipcRenderer.on('midi-note-on', (event, data) => callback(data)),
    onNoteOff: (callback) => ipcRenderer.on('midi-note-off', (event, data) => callback(data)),
    onSustain: (callback) => ipcRenderer.on('midi-sustain', (event, data) => callback(data)),
    onModWheel: (callback) => ipcRenderer.on('midi-mod-wheel', (event, data) => callback(data)),
    onPitchWheel: (callback) => ipcRenderer.on('midi-pitch-wheel', (event, data) => callback(data)),
    onMidiLog: (callback) => ipcRenderer.on('midi-log', (event, data) => callback(data)),
    onDevicesChanged: (callback) => ipcRenderer.on('midi-devices-changed', (event, data) => callback(data)),
    onPortLost: (callback) => ipcRenderer.on('midi-port-lost', (event, data) => callback(data)),
    onDeviceConnected: (callback) => ipcRenderer.on('midi-device-connected', (event, data) => callback(data)),
  },
  system: {
    getAudioGroups: () => ipcRenderer.invoke('system:audio-groups'),
  },
  assets: {
    // [Claude] — 2026-09-05 — Chemin absolu des échantillons de piano du
    // sampler (assets/piano-samples), résolu côté main pour couvrir dev ET
    // build asar. Le renderer n'a pas à connaître la disposition du disque.
    pianoSamplesDir: () => ipcRenderer.invoke('assets:piano-samples-dir'),
    // [Claude] — 2026-11-04 — Dossier des boucles de batterie (assets/drum-loops).
    drumLoopsDir: () => ipcRenderer.invoke('assets:drum-loops-dir'),
  },
  log: (msg) => ipcRenderer.invoke('app:log', msg),
  // [Claude] — 2026-10-19 — Réglages › Assistant IA : « Générer une clé » ouvre la page du
  // fournisseur dans le navigateur système. Liste fermée côté main (electron/main.js) ; ce pont ne
  // fait que relayer, il ne décide pas ce qui est autorisé.
  openExternal: (url) => ipcRenderer.invoke('app:open-external', url),
  // [Claude] — 2026-10-20 — Glisser-déposer (Analyse) : Electron 32 a retiré `File.path` des
  // objets déposés par l'OS dans un renderer sandboxé ; webUtils.getPathForFile(file) est son
  // remplaçant officiel. Il ne fait que lire un chemin déjà choisi par l'utilisateur (le drop
  // lui-même), le garde-fou assertAllowedPath s'applique ensuite comme pour tout import.
  getPathForFile: (file) => webUtils.getPathForFile(file),
  files: {
    approveDroppedFile: (filePath) => ipcRenderer.invoke('files:approve-dropped-file', filePath),
    homeDir: () => ipcRenderer.invoke('files:home-dir'),
    directoryStatus: (dirPath) => ipcRenderer.invoke('files:directory-status', dirPath),
    ensureDir: (dirPath) => ipcRenderer.invoke('files:ensure-dir', dirPath),
    readDir: (dirPath) => ipcRenderer.invoke('files:read-dir', dirPath),
    writeFile: (filePath, content) => ipcRenderer.invoke('files:write-file', filePath, content),
    writeBinary: (filePath, data) => ipcRenderer.invoke('files:write-binary', filePath, data),
    readFile: (filePath) => ipcRenderer.invoke('files:read-file', filePath),
    readBinary: (filePath) => ipcRenderer.invoke('files:read-binary', filePath),
    exists: (filePath) => ipcRenderer.invoke('files:exists', filePath),
    deleteDir: (dirPath) => ipcRenderer.invoke('files:delete-dir', dirPath),
    deleteFile: (filePath) => ipcRenderer.invoke('files:delete-file', filePath),
    saveDialog: (options) => ipcRenderer.invoke('files:save-dialog', options),
    stat: (filePath) => ipcRenderer.invoke('files:stat', filePath),
    rename: (oldPath, newPath) => ipcRenderer.invoke('files:rename', oldPath, newPath),
  },
  // [Claude 05/09] — Pédagogie IA : analyse d'un tutoriel vidéo à l'image.
  copilot: {
    transcribeDictation: (audio) => ipcRenderer.invoke('copilot:transcribe-dictation', audio),
  },
  media: {
    fingerprint: (filePath) => ipcRenderer.invoke('media:fingerprint', filePath),
    downloadYoutube: (request) => ipcRenderer.invoke('media:youtube-download', request),
    cancelYoutube: (id) => ipcRenderer.invoke('media:youtube-cancel', id),
    onYoutubeProgress: (callback) => {
      const handler = (event, progress) => callback(progress);
      ipcRenderer.on('media:youtube-progress', handler);
      return () => ipcRenderer.removeListener('media:youtube-progress', handler);
    },
  },
  pedagogie: {
    copyTutorial: (source, destination) => ipcRenderer.invoke('pedagogie:copy-tutorial', source, destination),
    openClip: (filePath, options) => ipcRenderer.invoke('pedagogie:clip-open', filePath, options),
    cancelClip: (id) => ipcRenderer.invoke('pedagogie:clip-cancel', id),
    closeClip: (id) => ipcRenderer.invoke('pedagogie:clip-close', id),
    openPlayback: (filePath) => ipcRenderer.invoke('pedagogie:playback-open', filePath),
    closePlayback: (id) => ipcRenderer.invoke('pedagogie:playback-close', id),
    analyzeVideo: (filePath, options = {}) => ipcRenderer.invoke('pedagogie:analyze-video', filePath, options),
    transcribeVideo: (filePath, options = {}) => ipcRenderer.invoke('pedagogie:transcribe-video', filePath, options),
    // [OpenCode] — 2026-09-07 — V2N visual transcription : calibration + analyse.
    checkV2n: () => ipcRenderer.invoke('pedagogie:check-v2n'),
    analyzeVideoVision: (filePath, options = {}) => ipcRenderer.invoke('pedagogie:analyze-video-vision', filePath, options),
    // [Claude] — 2026-09-25 — Notes d'un pianiste filmé de côté, transcrites depuis le son.
    transcribePiano: (filePath, options) => ipcRenderer.invoke('pedagogie:transcribe-piano', filePath, options),
    // [Claude 06/09, refonte Phase 1] — Sélecteur du dossier des tutoriels.
    selectTutorialFolder: () => ipcRenderer.invoke('pedagogie:select-tutorial-folder'),
    // [Claude] — 2026-10-03 — Vignette et durée d'un tutoriel (accueil en cartes).
    thumbnail: (filePath, options = {}) => ipcRenderer.invoke('pedagogie:thumbnail', filePath, options),
    // [Claude] — 2026-10-09 — Volume du son (dB toutes les 10 ms), pour la force des attaques.
    loudness: (filePath) => ipcRenderer.invoke('pedagogie:loudness', filePath),
  },
  analyzer: {
    gridBeats: (wavPath, options = {}) => ipcRenderer.invoke('analyzer:grid-beats', wavPath, options),
    processFile: (filePath, options = {}) => ipcRenderer.invoke('analyzer:process-file', filePath, options),
    preparePlayback: (filePath) => ipcRenderer.invoke('analyzer:prepare-playback', filePath),
    // [Claude] — 2026-10-21 — Étape de région avant analyse (fichiers longs).
    prepareRegion: (filePath, options = {}) => ipcRenderer.invoke('analyzer:prepare-region', filePath, options),
  },
  studio: {
    selectFile: () => ipcRenderer.invoke('studio:select-file'),
    selectAudioFile: () => ipcRenderer.invoke('studio:select-audio-file'),
    selectVideoFile: () => ipcRenderer.invoke('studio:select-video-file'),
    selectAnalysisFile: () => ipcRenderer.invoke('studio:select-analysis-file'),
    separate: (trackId, inputPath) => ipcRenderer.invoke('studio:separate', trackId, inputPath),
    cancelSeparation: (trackId) => ipcRenderer.invoke('studio:cancel-separation', trackId),
    isSeparated: (trackId) => ipcRenderer.invoke('studio:is-separated', trackId),
    getStems: (trackId) => ipcRenderer.invoke('studio:get-stems', trackId),
    onSeparationProgress: (callback) => {
      const handler = (event, data) => callback(data);
      ipcRenderer.on('studio:separation-progress', handler);
      return () => ipcRenderer.removeListener('studio:separation-progress', handler);
    },
    extractAudio: (trackId, inputPath) => ipcRenderer.invoke('studio:extract-audio', trackId, inputPath),
    trimRegion: (trackId, inputPath, startSec, endSec) => ipcRenderer.invoke('studio:trim-region', trackId, inputPath, startSec, endSec),
    generateWaveform: (wavPath) => ipcRenderer.invoke('studio:generate-waveform', wavPath),
    onWaveformProgress: (callback) => {
      const handler = (event, data) => callback(data);
      ipcRenderer.on('studio:waveform-progress', handler);
      return () => ipcRenderer.removeListener('studio:waveform-progress', handler);
    },
    pitchShift: (trackId, semitones, startSec, endSec, useStems) => ipcRenderer.invoke('studio:pitch-shift', trackId, semitones, startSec, endSec, useStems),
    pitchShiftStems: (trackId, semitones, startSec, endSec, stemPaths) => ipcRenderer.invoke('studio:pitch-shift-stems', trackId, semitones, startSec, endSec, stemPaths),
    cleanupShifted: (trackId) => ipcRenderer.invoke('studio:cleanup-shifted', trackId),
    getWindowSource: () => ipcRenderer.invoke('studio:get-window-source'),
    saveVideo: (arrayBuffer) => ipcRenderer.invoke('studio:save-video', arrayBuffer),
    getScreenSourceId: () => ipcRenderer.invoke('studio:get-screen-source-id'),
    saveRecording: (arrayBuffer) => ipcRenderer.invoke('studio:save-recording', arrayBuffer),
  },
  // [OpenCode] — 2026-08-24 — EXP-027/029 : extraction de mélodie audio.
  reharm: {
    extractMelody: (stemPath, options) => ipcRenderer.invoke('reharm:extract-melody', stemPath, options || {}),
  },
  safeStorage: {
    isAvailable: () => ipcRenderer.invoke('safe-storage:is-available'),
    encryptString: (plainText) => ipcRenderer.invoke('safe-storage:encrypt', plainText),
    decryptString: (encryptedBase64) => ipcRenderer.invoke('safe-storage:decrypt', encryptedBase64),
  },
  // [OpenCode] — 2026-09-08 — Passerelle IA pour contourner CORS du renderer.
  ai: {
    chatCompletion: (baseUrl, apiKey, body, timeoutMs, requestId) => ipcRenderer.invoke('ai:chat-completion', { baseUrl, apiKey, body, timeoutMs, requestId }),
    // [Claude] — 2026-11-11 — « Arrêter » coupe aussi la requête du processus principal.
    abort: (requestId) => ipcRenderer.invoke('ai:abort', requestId),
  },
});
