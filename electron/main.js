import { app, BrowserWindow, ipcMain, session, dialog, desktopCapturer, safeStorage, powerMonitor, shell, protocol } from 'electron';
import path from 'path';
import { fileURLToPath } from 'url';
import midi from '@julusian/midi';
import os from 'os';
import fs from 'fs/promises';
import fsSync from 'fs';
import { runDisplayGridBeats } from './display-grid-beats.js';
import { spawn } from 'child_process';
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { pathToFileURL } from 'url';
// [Claude 05/09] — Pédagogie IA : lecture d'un tutoriel à l'image. Les briques
// sont pures et partagées avec le rendu ; seule l'extraction des images vit ici,
// parce qu'elle a besoin de ffmpeg et doit travailler en flux pour que la
// mémoire n'enfle pas sur une vidéo longue.
import { createFrame } from '../src/pedagogie/frame.js';
import {
  isAnthropicEndpoint, anthropicRequestUrl, anthropicHeaders, toAnthropicBody, fromAnthropicResponse,
} from '../src/ai/anthropic-adapter.js';
import { detectVideoFormat } from '../src/pedagogie/format-detector.js';
import { readLitKeys } from '../src/pedagogie/key-detection.js';
import { pianoRollGeometry, readRollBars, rollNoteEvents } from '../src/pedagogie/piano-roll.js';
import {
  busyWindows, capBusyWindows, mergeFineSamples, FINE_FPS, FINE_READING_BUDGET_SECONDS,
} from '../src/pedagogie/fine-reading.js';
import { thumbnailTime, thumbnailArgs, IMAGE_READER_REVISION, ROLL_READING_REVISION } from '../src/pedagogie/tutorial-memory.js';
import { LIBRARY_SUBDIR } from '../src/pedagogie/tutorial-library.js';
import { downloadYoutube, fingerprintMedia } from './tutorial-media.js';
import { transcribeTutorialAudio } from './tutorial-transcription.js';
import { MAX_TUTORIAL_SECONDS, TUTORIAL_LIMIT_MESSAGE } from '../src/pedagogie/tutorial-duration.js';
import { tutorialClipArgs } from './tutorial-clip.js';
import { tutorialPlaybackResponse } from './tutorial-playback.js';
// [Claude] — 2026-10-02 — Suivi des entrées MIDI par NOM (pur, testé : src/midi-ports.test.js).
import { createInputWatcher, OWN_PORT_NAME } from '../src/midi-ports.js';

protocol.registerSchemesAsPrivileged([{ scheme: 'pjc-tutorial', privileges: { standard: true, secure: true, stream: true } }]);
const tutorialPlaybackFiles = new Map();
const tutorialProcess = new AsyncLocalStorage();
let activeTutorialClip = null;

// [OpenCode] — 2026-07-04 — Charge .env s'il existe (sans dépendance dotenv)
try {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
  if (fsSync.existsSync(envPath)) {
    const content = fsSync.readFileSync(envPath, 'utf-8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex).trim();
      const value = trimmed.slice(eqIndex + 1).trim();
      if (key && value && !process.env[key]) {
        process.env[key] = value.replace(/^['"]|['"]$/g, '');
      }
    }
  }
} catch (e) { /* .env silencieux */ }

// [OpenCode] — 2026-07-04 — Désactivation de l'accélération GPU pour éviter les crashes sur certains environnements Linux.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('disable-software-rasterizer');
// [Claude] — 2026-12-08 — Fenêtre recouverte par une autre : ne pas la mettre en veille (rejeu audio).
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// [Claude] — 2026-11-04 — Retard entre la touche et le son. Narcisse joue au
// clavier MIDI et s'enregistre : s'il entend son jeu en retard, il décale son
// jeu pour compenser, et c'est ce décalage qui part dans l'enregistrement.
//
// Chromium choisit par défaut un tampon de sortie confortable (souvent 20 ms ou
// plus sous Linux, selon PulseAudio / PipeWire). 256 trames à 48 kHz font
// 5,3 ms : assez court pour que le retard ne s'entende plus, assez long pour ne
// pas craquer sur une machine sans accélération matérielle — ce qui est le cas
// ici, le GPU étant désactivé juste au-dessus.
//
// AUDIO_BUFFER_SIZE permet de remonter la valeur sans toucher au code si la
// machine n'arrive pas à suivre (craquements) : AUDIO_BUFFER_SIZE=512 npm run dev
const audioBufferSize = process.env.AUDIO_BUFFER_SIZE || '256';
if (audioBufferSize !== 'off') {
  app.commandLine.appendSwitch('audio-buffer-size', audioBufferSize);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let mainWindow = null;
// [Refonte 2026-09-02] — Analyse en cours (verrou global, voir analyzer:process-file).
let analysisInFlight = null;
// Processus Python vivants : suivis pour être tués à la fermeture, afin qu'aucune
// analyse ne continue à consommer le CPU après la fermeture de la fenêtre.
const liveChildren = new Set();
const youtubeDownloads = new Map();
let midiPollTimer = null;
let midiInput = null; // l'entrée ouverte ; son nom et sa place sont suivis par inputWatcher

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0f1117',
    title: 'Piano Jazz Chords',
    icon: path.join(__dirname, '../assets/icon.svg'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // [Claude] — 2026-12-08 — Le rejeu programme ses notes 180 ms à l'avance avec une minuterie ;
      // en arrière-plan Chromium la ralentit à ~1 s et le son se hache dès qu'on change de fenêtre.
      backgroundThrottling: false,
    },
  });

  // [Claude] — 2026-07-07 — Autorise la capture d'écran pour la fenêtre de l'application elle-même.
  // Sans ce gestionnaire, navigator.mediaDevices.getUserMedia({ chromeMediaSource: 'desktop' })
  // échoue avec NotAllowedError dans le renderer.
  mainWindow.webContents.session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isOwnWindow = webContents.id === mainWindow.webContents.id;
    const isMedia = permission === 'media' || permission === 'display-capture' || permission === 'clipboard-sanitized-write';
    if (isOwnWindow && isMedia) {
      callback(true);
    } else {
      callback(false);
    }
  });

  // [Codex] — 2026-10-21 — Chromium mémorise le zoom par origine. Le serveur
  // Vite (http://localhost:5173) et le build de launch.sh (file://.../dist)
  // ont donc deux valeurs distinctes ; une ancienne valeur -1 sur file://
  // faisait paraître toute la version publique dézoomée. Chaque lancement
  // repart à 100 %, sans bloquer ensuite Ctrl+/- pendant la session.
  mainWindow.webContents.on('did-finish-load', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.setZoomFactor(1);
  });

  // [OpenCode] — 2026-07-04 — En développement, charge Vite HMR ; en production, charge le build dist.
  const isDev = process.env.NODE_ENV === 'development';
  const indexPath = path.join(__dirname, '../dist/index.html');
  // Les essais isolés peuvent utiliser un autre port pendant que l'app de Narcisse tourne (PJC_DEV_URL).
  const devUrl = process.env.PJC_DEV_URL || 'http://localhost:5173/';
  if (isDev) {
    console.log('Loading renderer from Vite dev server:', devUrl);
    mainWindow.loadURL(devUrl).catch((err) => {
      console.error('Failed to load Vite dev URL:', err.message);
    });
  } else {
    console.log('Loading renderer from:', indexPath);
    mainWindow.loadFile(indexPath).catch((err) => {
      console.error('Failed to load renderer:', err.message);
    });
  }

  // [Refonte 2026-09-02] — DevTools ne s'ouvrent PLUS automatiquement au
  // lancement, même en développement. Ils restent accessibles via le
  // raccourci clavier standard (Ctrl+Shift+I / Cmd+Option+I).

  let closePromptOpen = false;
  mainWindow.on('close', async (e) => {
    try {
      const dirty = await mainWindow.webContents.executeJavaScript('window.__projectDirty || false');
      if (!dirty) return;
    } catch {
      return; // renderer not ready
    }
    e.preventDefault();
    // [Claude] — 2026-10-13 — La question est posée par l'application (window.__askBeforeClose,
    // src/ui/analyzer-tab.js), aux couleurs du thème, et non plus par une fenêtre du système.
    // Un second clic sur « fermer » pendant qu'elle est ouverte est ignoré.
    if (closePromptOpen) return;
    closePromptOpen = true;
    let answer = null;
    try {
      answer = await mainWindow.webContents.executeJavaScript('window.__askBeforeClose ? window.__askBeforeClose() : null');
    } catch (askErr) {
      console.error('[Main] close prompt failed:', askErr);
    } finally {
      closePromptOpen = false;
    }
    if (answer == null) {
      // Interface hors d'état de répondre : dernier recours, la fenêtre du système.
      const result = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Enregistrer', 'Ignorer', 'Annuler la fermeture'],
        defaultId: 0,
        cancelId: 2,
        title: 'Modifications non enregistrées',
        message: 'Des modifications d\'accords n\'ont pas été enregistrées.',
        detail: 'Les corrections manuelles seront perdues si vous ne les enregistrez pas.',
      });
      answer = ['save', 'discard', 'cancel'][result.response];
    }
    if (answer === 'save') {
      try {
        await mainWindow.webContents.executeJavaScript('window.__saveProjectBeforeClose()');
      } catch (saveErr) {
        console.error('[Main] save before close failed:', saveErr);
      }
      mainWindow.destroy();
    } else if (answer === 'discard') {
      mainWindow.destroy();
    }
  });

  mainWindow.on('closed', () => {
    tutorialPlaybackFiles.clear();
    mainWindow = null;
    closeMidiInput();
  });
}

function sendMidiLog(type, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('midi-log', { type, data, time: Date.now() });
  }
}

let midiInputEnumerator = null;

// [Claude] — 2026-09-24 — Sortie MIDI (voir midi:open-output).
const VIRTUAL_OUTPUT_ID = 'virtual';
// Même nom que celui que src/midi-ports.js écarte des entrées (on ne s'écoute pas soi-même).
const VIRTUAL_OUTPUT_NAME = OWN_PORT_NAME;
let midiOutput = null;

function getMidiOutputs() {
  if (nativeMidiFailed) return [];
  let enumerator = null;
  try {
    enumerator = new midi.Output();
    const outputs = [];
    for (let i = 0; i < enumerator.getPortCount(); i += 1) {
      const name = enumerator.getPortName(i);
      // Notre propre port virtuel ne doit pas se proposer à lui-même.
      if (!name.includes(VIRTUAL_OUTPUT_NAME)) outputs.push({ id: String(i), name });
    }
    if (process.platform !== 'win32') outputs.push({ id: VIRTUAL_OUTPUT_ID, name: `Port virtuel « ${VIRTUAL_OUTPUT_NAME} »`, virtual: true });
    return outputs;
  } catch (err) {
    console.error('[MIDI] sorties indisponibles :', err.message);
    return [];
  } finally {
    try { enumerator?.closePort(); } catch (e) { /* rien d'ouvert */ }
  }
}

/** Relâche tout sur la sortie (notes, pédale) puis la ferme. */
function closeMidiOutput() {
  if (!midiOutput) return;
  try {
    for (let channel = 0; channel < 16; channel += 1) {
      midiOutput.sendMessage([0xb0 + channel, 64, 0]);
      midiOutput.sendMessage([0xb0 + channel, 123, 0]);
    }
    midiOutput.closePort();
  } catch (e) {
    // Port déjà disparu : rien à relâcher.
  }
  midiOutput = null;
}

/** Ouvre la sortie `outputId` (index de port ou « virtual ») ; null ferme. */
function openMidiOutput(outputId) {
  closeMidiOutput();
  if (outputId == null || outputId === '') return { ok: true, id: null, name: null };
  try {
    midiOutput = new midi.Output();
    if (outputId === VIRTUAL_OUTPUT_ID) {
      midiOutput.openVirtualPort(VIRTUAL_OUTPUT_NAME);
      return { ok: true, id: outputId, name: `Port virtuel « ${VIRTUAL_OUTPUT_NAME} »` };
    }
    const index = Number(outputId);
    const name = midiOutput.getPortName(index);
    midiOutput.openPort(index);
    return { ok: true, id: outputId, name };
  } catch (err) {
    midiOutput = null;
    return { ok: false, id: null, error: err.message };
  }
}

let nativeMidiFailed = false;

function getMidiInputEnumerator() {
  if (nativeMidiFailed) return null;
  if (!midiInputEnumerator) {
    try {
      midiInputEnumerator = new midi.Input();
    } catch (err) {
      console.error('[MIDI] Failed to initialize native MIDI:', err.message);
      nativeMidiFailed = true;
      return null;
    }
  }
  return midiInputEnumerator;
}

function closeMidiInputEnumerator() {
  if (midiInputEnumerator) {
    try {
      midiInputEnumerator.closePort();
      midiInputEnumerator = null;
    } catch (e) {
      // ignore
    }
  }
}

// [Refonte 2026-09-02] — `quiet` : le scrutateur tourne toutes les 2 secondes.
// Sans ce drapeau il envoyait trois messages IPC par tour, en continu, pour
// répéter une liste de ports inchangée. On ne journalise plus que les scans
// demandés explicitement (rafraîchissement manuel, ouverture de port).
function getMidiInputs(quiet = false) {
  const input = getMidiInputEnumerator();
  if (!input) return [];
  const ports = [];
  const count = input.getPortCount();
  if (!quiet) sendMidiLog('scan', { count });
  for (let i = 0; i < count; i++) {
    const name = input.getPortName(i);
    if (!quiet) sendMidiLog('port', { id: i, name });
    ports.push({
      id: i,
      name,
    });
  }
  return ports;
}

// [Claude] — 2026-07-03 — Fermeture propre du port MIDI natif courant
function closeMidiInput() {
  if (midiInput) {
    try {
      midiInput.closePort();
    } catch (e) {
      // ignore
    }
    midiInput = null;
  }
}

// [Claude] — 2026-07-03 — Ouverture d'un port MIDI natif avec suivi de l'id courant
// [OpenCode] — 2026-07-04 — Retourne maintenant { success, portId, name } pour que le renderer
// puisse afficher le bon périphérique et reconnecter par nom en cas de hot-plug.
function openMidiInput(portId) {
  console.log('[MIDI] openMidiInput called for port', portId);
  closeMidiInput();
  // [OpenCode] — 2026-07-03 — Close the enumerator while a port is open to avoid ALSA conflicts
  // where the enumerator cannot see the same port that is currently in use.
  closeMidiInputEnumerator();
  const candidate = new midi.Input();
  let name = '';
  try {
    candidate.openPort(portId);
    name = candidate.getPortName(portId) || '';
    console.log('[MIDI] port opened successfully:', portId, name);
  } catch (err) {
    // [OpenCode] — 2026-09-05 — Fuite ALSA corrigée : le constructeur de midi.Input ouvre
    // un client ALSA séquenceur DÈS SA CRÉATION. Si openPort échoue, poser `midiInput = null`
    // sans refermer laissait un client « RtMidi Input Client » orphelin. Le scrutateur
    // réessaie toutes les 2 s : les clients s'accumulaient jusqu'à l'ENOMEM du séquenceur
    // (« Cannot allocate memory » sur /dev/snd/seq) et PLUS AUCUN périphérique n'était
    // détecté, même rebranché — mesuré : 61 fds /dev/snd/seq ouverts par le processus
    // principal après quelques heures. On referme donc le client à chaque échec.
    console.error('[MIDI] openPort failed:', err.message);
    try { candidate.closePort(); } catch (_) { /* déjà fermé */ }
    return { success: false, error: err.message };
  }
  midiInput = candidate;
  midiInput.on('message', (deltaTime, message) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const [status, data1, data2] = message;
    const cmd = status >> 4;
    const channel = status & 0x0f;

    sendMidiLog('message', { status, data1, data2, cmd, channel });

    if (channel === 9) return; // ignore drums channel

    if (cmd === 0x8 || (cmd === 0x9 && data2 === 0)) {
      mainWindow.webContents.send('midi-note-off', { note: data1 });
    } else if (cmd === 0x9) {
      mainWindow.webContents.send('midi-note-on', { note: data1, velocity: data2 / 127 });
    } else if (cmd === 0xb && data1 === 64) {
      mainWindow.webContents.send('midi-sustain', { value: data2 >= 64 });
    } else if (cmd === 0xb && data1 === 1) {
      mainWindow.webContents.send('midi-mod-wheel', { value: data2 / 127 });
    } else if (cmd === 0xe) {
      const bend = (data2 * 128 + data1 - 8192) / 8192;
      mainWindow.webContents.send('midi-pitch-wheel', { value: bend });
    }
  });
  sendMidiLog('open', { portId, name });
  return { success: true, portId, name };
}

// [Claude] — 2026-10-02 — Un seul décideur pour les entrées MIDI : le surveillant de
// src/midi-ports.js. Il remplace l'auto-connexion « premier port matériel » et la
// reconnexion par nom exact, qui suivaient le port par sa POSITION dans la liste :
// un synthé ré-énuméré (veille, synthé rallumé) gardait sa place sous un autre
// numéro ALSA, la connexion était morte et l'app affichait « Connecté » ; notre
// port virtuel « Piano Jazz Chords » (son nom contient « piano ») pouvait même être
// pris pour le clavier. Le rendu ne décide plus rien : il affiche l'état.
function sendToWindow(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, data);
}

const inputWatcher = createInputWatcher({
  listPorts: () => getMidiInputs(true),
  openPort: (portId) => openMidiInput(portId),
  closePort: () => closeMidiInput(),
  resetScanner: () => closeMidiInputEnumerator(),
  notify: (type, data) => {
    if (type === 'connected') {
      console.log('[MIDI] connecté :', data.name, `(${data.reason})`);
      sendToWindow('midi-device-connected', data);
    } else if (type === 'lost') {
      console.log('[MIDI] port perdu :', data.previousName);
      sendToWindow('midi-port-lost', data);
    } else if (type === 'devices') {
      console.log('[MIDI] ports :', data.map((i) => i.name).join(', ') || 'aucun');
      sendToWindow('midi-devices-changed', data);
    }
  },
});

function userAudioGroups() {
  const userInfo = os.userInfo();
  const groups = process.getgroups?.() || [];
  const names = groups.map((gid) => {
    try { return os.userInfo({ gid }).username; } catch { return String(gid); }
  });
  return {
    username: userInfo.username,
    groups: names,
    inAudio: names.includes('audio') || groups.includes(29),
  };
}

function requestMidiPermission() {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'midi' || permission === 'midiSysex') {
      callback(true);
    } else {
      callback(false);
    }
  });

  session.defaultSession.setPermissionCheckHandler((webContents, permission) => {
    return permission === 'midi' || permission === 'midiSysex';
  });
}

// ── Sécurité : pont fichiers restreint ──────────────────────────────────────
// [Claude] — 2026-10-19 — Audit Codex (P0) : ce pont acceptait n'importe quel
// chemin fourni par le renderer — lecture, écriture, renommage, suppression
// récursive, sans restriction de racine. Un renderer compromis (XSS) aurait
// pu toucher n'importe quel fichier accessible à l'utilisateur.
//
// Trois catégories de chemins légitimes :
//   1. Tout ce qui vit sous ~/PianoJazzChords/ (données gérées par l'app :
//      Studio, Sessions, Analyse, Pédagogie, .work — un seul répertoire
//      racine pour tous, vérifié côté renderer).
//   2. Les ressources EMBARQUÉES avec l'application elle-même (assets/,
//      échantillons du sampler piano) : un chemin constant résolu depuis
//      __dirname, jamais fourni par le renderer — pas un choix utilisateur,
//      mais pas davantage un risque : c'est le code de l'app, pas une donnée.
//   3. Un chemin choisi EXPLICITEMENT par l'utilisateur via une vraie boîte
//      de dialogue native (import audio/vidéo/MIDI, dossier des tutoriels,
//      destination d'export) : le dialogue natif, pas une chaîne construite
//      par le renderer, est la preuve de consentement. approveExternalPath()
//      les enregistre au moment où chaque dialogue renvoie un résultat (voir
//      setupStudioIPC) — ET les persiste sur disque (electron-settings.json)
//      pour survivre au redémarrage : un dossier de tutoriels choisi une fois
//      doit rester lisible aux lancements suivants, sans redemander le
//      dialogue à chaque fois (régression observée le 19/10 : le dossier
//      mémorisé par tutorial-folder-pref.js, lu automatiquement à l'ouverture
//      de Pédagogie, était refusé après redémarrage — la liste n'existait
//      qu'en mémoire, vidée à chaque lancement).
//
// Les liens symboliques sont résolus (fs.realpath) pour qu'un lien posé
// dans un dossier autorisé ne fasse pas sortir discrètement du périmètre.
const APP_DATA_ROOT = path.join(os.homedir(), 'PianoJazzChords');
const APP_ASSETS_ROOT = path.join(__dirname, '..', 'assets');
// [Claude] — 2026-11-04 — Les boucles de batterie ont quitté `assets/` pour
// `src/public/` (afin que Vite les serve) ; sans ces deux racines, le garde-fou
// de chemins refuserait de les lire. Ce sont des fichiers de l'application,
// livrés avec elle, au même titre que les échantillons de piano.
const APP_LOOP_ROOTS = [
  path.join(__dirname, '..', 'src', 'public', 'drum-loops'),
  path.join(__dirname, '..', 'dist', 'drum-loops'),
];
const externallyApprovedPaths = new Set();

// [Claude] — 2026-10-19 — Chemin calculé à l'appel, pas au chargement du module : app.getPath()
// n'est garanti qu'après app.whenReady() (loadApprovedExternalPaths n'est appelée que là-bas).
function getApprovedPathsFile() {
  return path.join(app.getPath('userData'), 'approved-external-paths.json');
}

function loadApprovedExternalPaths() {
  try {
    const raw = fsSync.readFileSync(getApprovedPathsFile(), 'utf-8');
    const list = JSON.parse(raw);
    if (Array.isArray(list)) {
      for (const p of list) if (typeof p === 'string' && p) externallyApprovedPaths.add(p);
    }
  } catch {
    /* premier lancement, ou fichier absent/corrompu : liste vide */
  }
}

function persistApprovedExternalPaths() {
  try {
    const file = getApprovedPathsFile();
    fsSync.mkdirSync(path.dirname(file), { recursive: true });
    fsSync.writeFileSync(file, JSON.stringify([...externallyApprovedPaths]));
  } catch (err) {
    console.warn('[Sécurité] Échec de la sauvegarde des chemins approuvés :', err.message);
  }
}

function approveExternalPath(p) {
  if (!p) return p;
  const resolved = path.resolve(p);
  if (!externallyApprovedPaths.has(resolved)) {
    externallyApprovedPaths.add(resolved);
    persistApprovedExternalPaths();
  }
  return p;
}

function isWithinRoot(root, target) {
  const rel = path.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Résout `rawPath` (liens symboliques compris quand la cible — ou le premier
 * dossier parent existant — peut être résolue) et vérifie qu'il appartient à
 * une racine autorisée. Retourne le chemin réel à utiliser pour l'opération
 * fs ; lève une erreur si le chemin est hors périmètre.
 */
async function assertAllowedPath(rawPath) {
  if (typeof rawPath !== 'string' || !rawPath) {
    throw new Error('Chemin de fichier invalide.');
  }
  const resolved = path.resolve(rawPath);
  let real = resolved;
  try {
    real = await fs.realpath(resolved);
  } catch {
    // La cible n'existe pas encore (écriture, dossier à créer) : on résout
    // le premier dossier parent existant pour détecter un lien symbolique
    // malveillant plus haut dans l'arborescence.
    let dir = path.dirname(resolved);
    let prev = null;
    while (dir !== prev) {
      try {
        const realDir = await fs.realpath(dir);
        real = path.join(realDir, path.relative(dir, resolved));
        break;
      } catch {
        prev = dir;
        dir = path.dirname(dir);
      }
    }
  }
  if (isWithinRoot(APP_DATA_ROOT, real) || isWithinRoot(APP_ASSETS_ROOT, real)) return real;
  if (APP_LOOP_ROOTS.some((root) => isWithinRoot(root, real))) return real;
  for (const approved of externallyApprovedPaths) {
    if (real === approved || isWithinRoot(approved, real)) return real;
  }
  throw new Error(`Chemin hors du périmètre autorisé par l'application : ${rawPath}`);
}

// [Claude] — 2026-07-03 — API système de fichiers pour le Module 2 (sessions d'enregistrement)
function setupFileSystemIPC() {
  const homeDir = os.homedir();

  ipcMain.handle('files:home-dir', () => homeDir);

  // Diagnostic sans octroi de droits : un ancien chemin mémorisé peut être
  // refusé. Ne pas déclencher une erreur IPC pour cet état attendu, ni sonder
  // l'existence d'une cible hors périmètre après le refus.
  ipcMain.handle('files:directory-status', async (event, dirPath) => {
    let safePath;
    try {
      safePath = await assertAllowedPath(dirPath);
    } catch {
      return { ok: false, reason: 'unapproved' };
    }
    try {
      const stat = await fs.stat(safePath);
      return stat.isDirectory()
        ? { ok: true, reason: null }
        : { ok: false, reason: 'not-directory' };
    } catch (err) {
      return { ok: false, reason: err.code === 'ENOENT' ? 'missing' : 'unreadable' };
    }
  });

  ipcMain.handle('files:ensure-dir', async (event, dirPath) => {
    const safePath = await assertAllowedPath(dirPath);
    await fs.mkdir(safePath, { recursive: true });
    return true;
  });

  ipcMain.handle('files:read-dir', async (event, dirPath) => {
    try {
      const safePath = await assertAllowedPath(dirPath);
      const entries = await fs.readdir(safePath, { withFileTypes: true });
      return entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory(), isFile: e.isFile() }));
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  });

  ipcMain.handle('files:write-file', async (event, filePath, content) => {
    const safePath = await assertAllowedPath(filePath);
    let data = content;
    if (content instanceof ArrayBuffer) {
      data = new Uint8Array(content);
    } else if (typeof content === 'object' && content !== null && !(content instanceof Uint8Array)) {
      data = JSON.stringify(content);
    }
    // [Claude] — 2026-11-11 — Les fichiers JSON (conversations, souvenirs, réglages de travail) sont
    // écrits à côté puis renommés : une coupure pendant l'écriture ne laisse plus un fichier tronqué.
    if (/\.json$/i.test(safePath)) {
      // Suffixe aléatoire : deux écritures dans la même milliseconde ne partagent pas le fichier temporaire
      // (revue indépendante). `safePath` est déjà résolu en chemin réel : rename vise la vraie cible.
      const tmp = `${safePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      try {
        await fs.writeFile(tmp, data);
        await fs.rename(tmp, safePath);
      } catch (err) {
        await fs.unlink(tmp).catch(() => {});
        throw err;
      }
      return true;
    }
    await fs.writeFile(safePath, data);
    return true;
  });

  ipcMain.handle('files:read-file', async (event, filePath) => {
    try {
      const safePath = await assertAllowedPath(filePath);
      return await fs.readFile(safePath, 'utf-8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  });

  ipcMain.handle('files:read-binary', async (event, filePath) => {
    const safePath = await assertAllowedPath(filePath);
    const buffer = await fs.readFile(safePath);
    return new Uint8Array(buffer);
  });

  ipcMain.handle('files:write-binary', async (event, filePath, data) => {
    const safePath = await assertAllowedPath(filePath);
    let buffer = data;
    if (data instanceof ArrayBuffer) {
      buffer = Buffer.from(data);
    } else if (Array.isArray(data)) {
      buffer = Buffer.from(data);
    } else if (data instanceof Uint8Array) {
      buffer = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    }
    await fs.writeFile(safePath, buffer);
    return true;
  });

  ipcMain.handle('files:exists', async (event, filePath) => {
    try {
      const safePath = await assertAllowedPath(filePath);
      await fs.access(safePath);
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('files:delete-dir', async (event, dirPath) => {
    const safePath = await assertAllowedPath(dirPath);
    await fs.rm(safePath, { recursive: true, force: true });
    return true;
  });

  ipcMain.handle('files:delete-file', async (event, filePath) => {
    const safePath = await assertAllowedPath(filePath);
    await fs.rm(safePath, { force: true });
    return true;
  });

  ipcMain.handle('files:save-dialog', async (event, options = {}) => {
    if (!mainWindow) return null;
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: options.defaultPath || 'analysis.mid',
      filters: options.filters || [
        { name: 'Fichier MIDI', extensions: ['mid'] },
        { name: 'Tous les fichiers', extensions: ['*'] },
      ],
    });
    // La destination d'export est choisie par l'utilisateur dans le dialogue
    // natif ; le renderer y écrira ensuite via files:write-file/writeBinary.
    return result.canceled ? null : approveExternalPath(result.filePath);
  });

  ipcMain.handle('files:stat', async (event, filePath) => {
    // [Claude] — 2026-12-08 — Hors périmètre : réponse « absent », comme un fichier disparu. La recherche
    // d'une copie déjà analysée sonde d'anciennes vidéos déplacées (dossier tuto/ supprimé) ; chaque
    // refus remplissait le terminal d'une pile d'erreur.
    let safePath;
    try { safePath = await assertAllowedPath(filePath); } catch { return null; }
    try {
      const st = await fs.stat(safePath);
      return { size: st.size, mtimeMs: st.mtimeMs, isFile: st.isFile(), isDirectory: st.isDirectory() };
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  });

  ipcMain.handle('files:rename', async (event, oldPath, newPath) => {
    const safeOld = await assertAllowedPath(oldPath);
    const safeNew = await assertAllowedPath(newPath);
    await fs.rename(safeOld, safeNew);
    return true;
  });
}

const STUDIO_DIR_NAME = 'PianoJazzChords/Studio';
const STEMS = ['bass', 'drums', 'vocals', 'other', 'piano'];

// [Refonte 2026-09-02] — Dossier de travail de l'analyse et de la lecture.
//
// Ces dossiers contenaient des WAV décompressés (37 Mo pour 1 min 26 d'audio)
// écrits dans os.tmpdir(). Sur cette machine — et sur la plupart des Linux
// récents — /tmp est un **tmpfs, donc de la RAM** : 69 dossiers oubliés
// pesaient 3,2 Go de mémoire vive, ce qui explique à lui seul le
// « le PC devient extrêmement lent ». On écrit désormais sur le disque réel,
// à côté des données de l'application, et on ne conserve que le dossier
// courant.
const WORK_DIR_NAME = 'PianoJazzChords/.work';

function getWorkRoot() {
  return path.join(os.homedir(), WORK_DIR_NAME);
}

/**
 * Crée un dossier de travail et supprime tous les précédents.
 * Un seul dossier vit à la fois : celui du morceau en cours.
 * @param {string} prefix — 'analyze' ou 'playback'
 */
async function createWorkDir(prefix) {
  const root = getWorkRoot();
  await fs.mkdir(root, { recursive: true });
  const dir = path.join(root, `${prefix}-${Date.now()}`);
  await fs.mkdir(dir, { recursive: true });
  await purgeWorkDirs(dir);
  return dir;
}

/** Supprime les dossiers de travail sauf celui qu'on vient de créer. */
async function purgeWorkDirs(keepDir = null) {
  const root = getWorkRoot();
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      // Le dossier e2e héberge des profils d'essai indépendants de ce morceau.
      if (!entry.isDirectory() || !/^(analyze|playback|region)-\d+$/.test(entry.name)) return;
      const full = path.join(root, entry.name);
      if (keepDir && full === keepDir) return;
      await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    }));
  } catch {
    /* dossier absent : rien à purger */
  }
}

/**
 * Purge les dossiers temporaires laissés par les versions précédentes dans
 * os.tmpdir() (`pjc-analyze-*`, `pjc-playback-*`). Ils n'étaient jamais
 * supprimés ; sur un /tmp en tmpfs ils immobilisent de la RAM tant que la
 * machine n'a pas redémarré.
 */
async function purgeLegacyTempDirs() {
  const tmp = os.tmpdir();
  try {
    const entries = await fs.readdir(tmp);
    const stale = entries.filter((n) => n.startsWith('pjc-analyze-') || n.startsWith('pjc-playback-'));
    if (!stale.length) return;
    let freed = 0;
    for (const name of stale) {
      const full = path.join(tmp, name);
      try {
        for (const f of await fs.readdir(full)) {
          const st = await fs.stat(path.join(full, f)).catch(() => null);
          if (st?.isFile()) freed += st.size;
        }
      } catch { /* taille indisponible : on supprime quand même */ }
      await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    }
    console.log(`[Cleanup] ${stale.length} dossier(s) temporaire(s) hérité(s) supprimé(s)`
      + ` (${(freed / 1024 / 1024).toFixed(0)} Mo).`);
  } catch {
    /* ignore */
  }
}

// [Claude] — 2026-07-08 — Si un fichier importé dans l'onglet Analyse correspond
// à un morceau déjà séparé dans le Studio, on utilise le stem piano isolé pour
// l'analyse. Cela améliore nettement la qualité par rapport au mix complet.
// [Claude] — 2026-10-09 — Narcisse : un MP4 choisi dans la bibliothèque, analysé dans l'onglet
// Analyse, ne donnait « aucun accord, rien du tout ». L'analyse reprenait d'office le piano (et la
// basse) séparés dans le Studio dès qu'ils existaient. Or ces pistes :
//   · ne couvrent que la RÉGION travaillée (5 min au plus), et leurs temps partent du début de
//     la région, pas du début du morceau ;
//   · peuvent être des bips de 2 s (Demucs absent, ou anciens échecs non marqués).
// On ne les prend donc que si ce sont de vraies pistes ET qu'elles couvrent tout le morceau ;
// sinon l'analyse se fait sur le mix original, toujours juste.
/** Tolérance (s) pour dire qu'une région couvre tout le morceau. */
const FULL_COVERAGE_TOLERANCE = 0.5;

/**
 * Piste séparée du Studio utilisable pour analyser `filePath` entier, ou null.
 * @param {string} filePath — fichier original analysé
 * @param {'piano'|'bass'} stem
 * @param {number|null} duration — durée du fichier original (s), si connue
 */
async function findStudioStemForFile(filePath, stem, duration = null) {
  const studioDir = getStudioDir();
  try {
    const entries = await fs.readdir(studioDir, { withFileTypes: true });
    const realFilePath = await fs.realpath(filePath).catch(() => filePath);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const trackDir = path.join(studioDir, entry.name);
      const files = await fs.readdir(trackDir);
      const originalFile = files.find((f) => f.startsWith('original.'));
      if (!originalFile) continue;
      const originalPath = path.join(trackDir, originalFile);
      const realOriginalPath = await fs.realpath(originalPath).catch(() => originalPath);
      if (realFilePath !== realOriginalPath) continue;

      const stemsDir = path.join(trackDir, 'stems');
      const stemPath = path.join(stemsDir, `${stem}.wav`);
      try {
        await fs.access(stemPath);
      } catch {
        return null;
      }
      // Bips (Demucs absent, marqués) ou anciens bips non marqués : inutilisables.
      const simulated = await fs.access(path.join(stemsDir, SIMULATED_MARK)).then(() => true, () => false);
      if (simulated || await hasLegacyBeepStems(stemsDir)) {
        console.log(`[Analyzer] pistes du Studio simulées (bips), analyse sur le mix : ${entry.name}`);
        return null;
      }
      // Pistes d'une région seulement : leurs temps ne sont pas ceux du morceau.
      let region = null;
      try {
        region = JSON.parse(await fs.readFile(path.join(trackDir, 'metadata.json'), 'utf8'))?.region || null;
      } catch { /* pas de métadonnées : séparation ancienne, du morceau entier */ }
      if (region && Number.isFinite(region.start) && Number.isFinite(region.end)) {
        const coversStart = region.start <= FULL_COVERAGE_TOLERANCE;
        const coversEnd = !Number.isFinite(duration) || region.end >= duration - FULL_COVERAGE_TOLERANCE;
        if (!coversStart || !coversEnd) {
          console.log(`[Analyzer] pistes du Studio limitées à la région ${region.start}–${region.end} s, analyse sur le mix : ${entry.name}`);
          return null;
        }
      }
      return stemPath;
    }
  } catch (e) {
    // ignore: le dossier Studio peut ne pas exister.
  }
  return null;
}

// [OpenCode] — 2026-07-04 — Utilise le venv local s'il existe, sinon python3.
function getVenvPythonPath() {
  const venvPython = path.join(__dirname, '..', '.venv', 'bin', 'python');
  if (process.platform === 'win32') {
    return path.join(__dirname, '..', '.venv', 'Scripts', 'python.exe');
  }
  return venvPython;
}

function getPythonCommand() {
  const venvPath = getVenvPythonPath();
  try {
    fsSync.accessSync(venvPath);
    return venvPath;
  } catch {
    return 'python3';
  }
}

/**
 * Suit un processus enfant pour pouvoir le tuer à la fermeture de l'application.
 * Sans cela, une analyse lancée puis abandonnée continue à saturer un cœur.
 */
function trackChild(proc) {
  liveChildren.add(proc);
  const forget = () => liveChildren.delete(proc);
  proc.on('exit', forget);
  proc.on('error', forget);
  return proc;
}

/** Tue tous les processus Python encore vivants (fermeture de l'application). */
function killLiveChildren() {
  activeTutorialClip?.controller.abort();
  for (const { controller } of youtubeDownloads.values()) controller.abort(new Error('Téléchargement YouTube annulé.'));
  for (const proc of liveChildren) {
    try { proc.kill('SIGTERM'); } catch { /* déjà mort */ }
  }
  liveChildren.clear();
}

function spawnTutorialProcess(command, args) {
  const context = tutorialProcess.getStore();
  const signal = context?.controller?.signal;
  signal?.throwIfAborted();
  const posix = process.platform !== 'win32';
  const niced = context && posix && command === getPythonCommand();
  const isolated = Boolean(signal && posix);
  const proc = trackChild(spawn(niced ? 'nice' : command, niced ? ['-n', '10', command, ...args] : args,
    { shell: false, detached: isolated }));
  let killTimer;
  const kill = (sig) => {
    try {
      if (isolated && proc.pid) process.kill(-proc.pid, sig);
      else proc.kill(sig);
    } catch { /* processus terminé */ }
  };
  const stop = () => {
    kill('SIGTERM');
    killTimer = setTimeout(() => kill('SIGKILL'), 1500);
    killTimer.unref();
  };
  signal?.addEventListener('abort', stop, { once: true });
  proc.once('close', () => {
    if (killTimer) {
      clearTimeout(killTimer);
      if (isolated) kill('SIGKILL');
    }
    signal?.removeEventListener('abort', stop);
  });
  return proc;
}

async function inTutorialContext(clip, task) {
  if (clip?.closing) throw new Error('Ce morceau de vidéo est fermé.');
  const work = tutorialProcess.run(clip || {}, task);
  if (!clip) return work;
  clip.pending.add(work);
  try { return await work; } finally { clip.pending.delete(work); }
}

function handleTutorial(channel, handler) {
  ipcMain.handle(channel, (event, file, options) => {
    const clip = activeTutorialClip?.file === file && activeTutorialClip.sender === event.sender ? activeTutorialClip : null;
    return inTutorialContext(clip, () => handler(event, file, options));
  });
}

function runAudioProcessor(args, onProgress = null) {
  return new Promise((resolve, reject) => {
    const proc = spawnTutorialProcess(getPythonCommand(), [
      path.join(__dirname, 'audio-processor.py'),
      ...args,
    ]);

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (data) => {
      const text = data.toString();
      stdout += text;
      if (onProgress && mainWindow && !mainWindow.isDestroyed()) {
        const match = text.match(/waveform progress:\s*(\d{1,3})%/);
        if (match) onProgress(Number(match[1]));
      }
    });
    proc.stderr.on('data', (data) => {
      stderr += data.toString();
    });

    proc.on('error', (err) => reject(err));
    proc.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || `audio-processor exited with code ${code}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function extractTrackAudio(inputPath, outputWav) {
  await runAudioProcessor(['extract', inputPath, outputWav]);
  return outputWav;
}

async function generateWaveform(wavPath, onProgress = null) {
  const json = await runAudioProcessor(['waveform', wavPath], onProgress);
  return JSON.parse(json.split('\n').filter(Boolean).pop());
}

// [OpenCode] — 2026-08-24 — EXP-027 Tâche 4 : IPC pour l'extraction de mélodie
// depuis un stem audio (vocals/piano/other) via melody_extractor.py (librosa.pyin).
// Retourne {notes: [{midi, start, end, confidence}], sr, duration, n_notes}.
function runMelodyExtractor(stemPath, options = {}) {
  return new Promise((resolve, reject) => {
    const args = [path.join(__dirname, 'melody_extractor.py'), stemPath];
    if (options.fmin) args.push('--fmin', String(options.fmin));
    if (options.fmax) args.push('--fmax', String(options.fmax));
    const proc = trackChild(spawn(getPythonCommand(), args, { shell: false }));
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (data) => { stdout += data.toString(); });
    proc.stderr.on('data', (data) => { stderr += data.toString(); });
    proc.on('error', (err) => reject(err));
    proc.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || `melody_extractor exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (err) {
        reject(new Error(`melody_extractor: JSON invalide — ${err.message}`));
      }
    });
  });
}

async function pitchShiftRegion(inputWav, outputWav, semitones, startSec, endSec) {
  await runAudioProcessor([
    'pitch-shift',
    inputWav,
    outputWav,
    String(semitones),
    String(startSec),
    endSec !== null ? String(endSec) : '',
  ]);
  return outputWav;
}

async function mixStemsToMaster(stemPaths, outputWav) {
  await runAudioProcessor(['mix-stems', stemPaths.join(','), outputWav]);
  return outputWav;
}

async function runBassAnalysis(analysisWav, chordsData, tmpDir) {
  const scriptsDir = path.join(__dirname, '..', 'scripts');
  const paramsPath = path.join(__dirname, '..', 'fusion_params.json');
  const candidatesJson = path.join(tmpDir, 'candidates.json');
  const chordsJson = path.join(tmpDir, 'chords.json');
  const segmentsJson = path.join(tmpDir, 'fusion_segments.json');

  // Save chords data to temp file for Fusion Engine
  await fs.writeFile(chordsJson, JSON.stringify(chordsData));

  // Step 1: export BE candidates
  await new Promise((resolve, reject) => {
    const proc = trackChild(spawn(getPythonCommand(), [
      path.join(scriptsDir, 'export_bass_candidates.py'),
      '--wav', analysisWav,
      '--output', candidatesJson,
    ], { shell: false }));
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('exit', (code) => {
      if (code !== 0) return reject(new Error(stderr || `export_bass_candidates failed (code ${code})`));
      resolve();
    });
  });

  // Step 2: run Fusion Engine
  await new Promise((resolve, reject) => {
    const proc = trackChild(spawn(getPythonCommand(), [
      path.join(scriptsDir, 'fusion_bass_chord.py'),
      '--candidates', candidatesJson,
      '--chords', chordsJson,
      '--params', paramsPath,
      '--output-segments', segmentsJson,
    ], { shell: false }));
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', reject);
    proc.on('exit', (code) => {
      if (code !== 0) return reject(new Error(stderr || `fusion_bass_chord failed (code ${code})`));
      resolve();
    });
  });

  // Parse and return segments
  const segContent = await fs.readFile(segmentsJson, 'utf-8');
  return JSON.parse(segContent).segments || [];
}

async function convertWebmToMp4(inputWebm, outputMp4) {
  await runAudioProcessor(['convert-webm-to-mp4', inputWebm, outputMp4]);
  return outputMp4;
}

function getStudioDir() {
  return path.join(os.homedir(), STUDIO_DIR_NAME);
}

async function ensureStudioDir() {
  const dir = getStudioDir();
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function createSilentWav(durationSec = 1) {
  // Minimal valid WAV file : PCM 16-bit 44100 Hz mono silence
  const sampleRate = 44100;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  return buffer;
}

async function createBeepWav(durationSec = 1, freq = 440) {
  const sampleRate = 44100;
  const numSamples = sampleRate * durationSec;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  const view = new DataView(buffer.buffer, buffer.byteOffset + 44, dataSize);
  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const sample = Math.sin(2 * Math.PI * freq * t) * 0.2;
    view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(sample * 32767))), true);
  }
  return buffer;
}

async function demucsInstalled() {
  return new Promise((resolve) => {
    const proc = spawn(getPythonCommand(), ['-c', 'import demucs'], { shell: false });
    proc.on('error', () => resolve(false));
    proc.on('exit', (code) => resolve(code === 0));
  });
}

// [Claude] — 2026-09-06 — Pédagogie IA v2 : reconnaissance vocale locale.
//
// Même principe que Demucs : une dépendance Python facultative, téléchargée une
// fois, qui tourne hors ligne. UNE DIFFÉRENCE ESSENTIELLE avec Demucs, et elle
// est délibérée : quand Demucs manque, l'application fabrique des stems simulés
// (des bips) pour que la chaîne ne casse pas — c'est acceptable pour un signal
// de test. Ici, un texte fabriqué serait un mensonge pédagogique. Quand
// faster-whisper manque, on le DIT ; on n'invente pas la parole du professeur.

/** faster-whisper est-il installé dans l'interpréteur Python utilisé ? */
async function transcriberInstalled() {
  return new Promise((resolve) => {
    const proc = spawnTutorialProcess(getPythonCommand(), ['-c', 'import faster_whisper']);
    proc.on('error', () => resolve(false));
    proc.on('exit', (code) => resolve(code === 0));
  });
}

// [OpenCode] — 2026-09-07 — V2N (visual piano transcription) : optionnel.
// V2N dépend d'un venv spécifique (.venv) ET du fichier poids
// electron/v2n-deps/v2n_pianovam.safetensors. On vérifie les deux.
const V2N_MODEL_PATH = path.join(__dirname, 'v2n-deps', 'v2n_pianovam.safetensors');

// [Claude] — 2026-09-25 — Narcisse : « l'application ne peut pas analyser l'image, et je
// ne sais pas pourquoi ; pourtant j'ai installé ce qu'il fallait ». La raison
// n'était jamais dite. Diagnostic précis : poids absents, poids restés à l'état
// de pointeur Git LFS (134 octets au lieu de 113 Mo : `git lfs pull`), paquets
// Python manquants (nommés, avec la commande d'installation).
const V2N_PACKAGES = { torch: 'torch', torchvision: 'torchvision', cv2: 'opencv-python-headless', numpy: 'numpy', safetensors: 'safetensors', scipy: 'scipy' };

function missingPythonModules(modules) {
  const script = `import importlib.util, json; print(json.dumps([m for m in ${JSON.stringify(modules)} if importlib.util.find_spec(m) is None]))`;
  return new Promise((resolve) => {
    let out = '';
    const proc = spawnTutorialProcess(getPythonCommand(), ['-c', script]);
    proc.stdout.on('data', (d) => { out += d.toString(); });
    proc.on('error', () => resolve({ python: false, missing: modules }));
    proc.on('exit', () => {
      try { resolve({ python: true, missing: JSON.parse(out.trim().split('\n').pop() || '[]') }); } catch { resolve({ python: true, missing: modules }); }
    });
  });
}

async function v2nStatus() {
  let size = 0;
  try {
    size = fsSync.statSync(V2N_MODEL_PATH).size;
  } catch {
    return { available: false, reason: 'model-missing', detail: V2N_MODEL_PATH };
  }
  if (size < 1024 * 1024) {
    let head = '';
    try { head = fsSync.readFileSync(V2N_MODEL_PATH, 'utf8').slice(0, 60); } catch { /* lecture impossible */ }
    if (/git-lfs/.test(head)) return { available: false, reason: 'model-lfs-pointer', detail: `${size} octets` };
    return { available: false, reason: 'model-missing', detail: `${size} octets` };
  }
  const { python, missing } = await missingPythonModules(Object.keys(V2N_PACKAGES));
  if (!python) return { available: false, reason: 'python-missing', detail: getPythonCommand() };
  if (missing.length) {
    const packages = missing.map((m) => V2N_PACKAGES[m] || m);
    return { available: false, reason: 'missing-packages', detail: packages.join(', '), packages };
  }
  return { available: true };
}

async function v2nInstalled() {
  return (await v2nStatus()).available;
}

/**
 * [Claude] — 2026-09-25 — Lance un script Python de electron/ et lit le JSON de la
 * dernière ligne de stdout (même contrat que piano-vision.py et transcriber.py).
 */
function runPythonJson(script, args) {
  return new Promise((resolve, reject) => {
    const proc = spawnTutorialProcess(getPythonCommand(), [path.join(__dirname, script), ...args]);
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => reject(err));
    proc.on('exit', (code) => {
      const line = stdout.trim().split('\n').filter(Boolean).pop();
      if (!line) {
        reject(new Error(stderr || `${script} exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(line));
      } catch (err) {
        reject(new Error(`${script} : JSON invalide — ${err.message}`));
      }
    });
  });
}

/**
 * Lance electron/piano-vision.py et lit le JSON de sa dernière ligne de stdout.
 * Le script sort toujours avec le code 0 ; la raison métier est dans le JSON.
 */
function runPianoVision(args) {
  return new Promise((resolve, reject) => {
    const proc = spawnTutorialProcess(getPythonCommand(), [path.join(__dirname, 'piano-vision.py'), ...args]);

    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.stderr.on('data', (d) => { stderr += d.toString(); });
    proc.on('error', (err) => reject(err));
    proc.on('exit', (code) => {
      const line = stdout.trim().split('\n').filter(Boolean).pop();
      if (!line) {
        reject(new Error(stderr || `piano-vision exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(line));
      } catch (err) {
        reject(new Error(`piano-vision: JSON invalide — ${err.message}`));
      }
    });
  });
}

/**
 * Lance electron/transcriber.py et lit le JSON de sa dernière ligne de stdout.
 * Même contrat que runAudioProcessor, avec une tolérance en plus : le script
 * sort avec le code 0 même en cas d'échec métier, la raison étant portée par le
 * JSON. On lit donc le JSON avant de conclure à une panne.
 */
function runTranscriber(args, { timeoutMs = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawnTutorialProcess(getPythonCommand(), [path.join(__dirname, 'transcriber.py'), ...args]);

    const timeout = timeoutMs ? setTimeout(() => { proc.kill(); reject(new Error('Transcription trop longue.')); }, timeoutMs) : null;
    let stdout = '';
    let stderr = '';
    proc.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    proc.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    proc.once('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
    proc.once('close', (code) => {
      clearTimeout(timeout);
      const line = stdout.trim().split('\n').filter(Boolean).pop();
      if (!line) {
        reject(new Error(stderr || `transcriber exited with code ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(line));
      } catch (err) {
        reject(new Error(`transcriber: JSON invalide — ${err.message}`));
      }
    });
  });
}

// Dossier de travail PROPRE à la transcription, et c'est volontaire.
// createWorkDir() purge tous les autres dossiers du même racine à chaque appel
// (« un seul dossier vit à la fois »). La transcription tourne en parallèle de
// l'analyse d'accords : partager la racine reviendrait à ce que l'une efface le
// WAV de l'autre en pleine lecture. Deux racines, deux purges indépendantes.
const TRANSCRIBE_DIR_NAME = 'PianoJazzChords/.work-transcribe';

// [Claude] — 2026-10-14 — Deux transcriptions tournent en même temps (parole + notes du piano) :
// chacune purgeait les dossiers de l'autre, et le WAV de l'une disparaissait en plein calcul
// (« No such file … piano.wav »). Un dossier en cours d'utilisation n'est plus jamais purgé ;
// seuls les restes d'un lancement précédent le sont.
const activeTranscribeDirs = new Set();

async function createTranscribeDir() {
  const root = path.join(os.homedir(), TRANSCRIBE_DIR_NAME);
  await fs.mkdir(root, { recursive: true });
  const dir = path.join(root, `transcribe-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(dir, { recursive: true });
  activeTranscribeDirs.add(dir);
  try {
    const entries = await fs.readdir(root);
    await Promise.all(entries.map(async (name) => {
      const full = path.join(root, name);
      if (activeTranscribeDirs.has(full)) return;
      await fs.rm(full, { recursive: true, force: true }).catch(() => {});
    }));
  } catch {
    /* dossier absent : rien à purger */
  }
  return dir;
}

/** Fin d'une transcription : le dossier n'est plus utilisé, on le supprime. */
async function releaseTranscribeDir(dir) {
  if (!dir) return;
  activeTranscribeDirs.delete(dir);
  await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
}

// [Claude] — 2026-10-09 — Séparations en cours, par morceau : « Annuler » sous la barre de
// progression arrête Demucs (studio:cancel-separation) au lieu d'attendre la fin du calcul.
const demucsRuns = new Map();
const CANCELLED = 'separation-cancelled';

async function runDemucs(trackId, inputPath) {
  const studioDir = await ensureStudioDir();
  const trackDir = path.join(studioDir, trackId);
  const stemsDir = path.join(trackDir, 'stems');
  await fs.mkdir(stemsDir, { recursive: true });

  const outputDir = path.join(trackDir, 'demucs_out');
  await fs.mkdir(outputDir, { recursive: true });

  return new Promise((resolve, reject) => {
    const proc = trackChild(spawn(getPythonCommand(), [
      path.join(__dirname, 'demucs-wrapper.py'),
      outputDir,
      inputPath,
    ], { shell: false }));
    const run = { proc, cancelled: false };
    demucsRuns.set(trackId, run);

    let stderr = '';
    let lastPercent = 0;
    let startTime = Date.now();

    function sendProgress(percent, fallback = false) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('studio:separation-progress', { trackId, percent, fallback });
      }
    }

    proc.stderr.on('data', (data) => {
      const line = data.toString();
      stderr += line;
      // tqdm progress bars are printed to stderr, e.g.:
      // "  45%|█████     | 45.0/100.0 [00:14<00:17, 3.5seconds/s]"
      const match = line.match(/\s*(\d{1,3})%\|.*?\|\s*[\d.]+\/([\d.]+)/);
      if (match) {
        const percent = Math.min(100, Math.max(0, Number(match[1])));
        if (percent > lastPercent) {
          lastPercent = percent;
          sendProgress(percent);
        }
      }
    });

    proc.stdout.on('data', (data) => {
      const line = data.toString();
      console.log('[Demucs]', line.trim());
      const match = line.match(/\s*(\d{1,3})%\|.*?\|\s*[\d.]+\/([\d.]+)/);
      if (match) {
        const percent = Math.min(100, Math.max(0, Number(match[1])));
        if (percent > lastPercent) {
          lastPercent = percent;
          sendProgress(percent);
        }
      }
    });

    // Fallback progress: send elapsed time as a fake percent so the UI
    // never appears frozen when Demucs does not emit tqdm lines.
    const fallbackInterval = setInterval(() => {
      if (lastPercent < 100) {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        sendProgress(lastPercent, true);
      }
    }, 1000);

    proc.on('error', (err) => {
      clearInterval(fallbackInterval);
      if (demucsRuns.get(trackId) === run) demucsRuns.delete(trackId);
      reject(err);
    });
    proc.on('exit', async (code) => {
      clearInterval(fallbackInterval);
      if (demucsRuns.get(trackId) === run) demucsRuns.delete(trackId);
      // Annulée : les pistes d'avant (s'il y en a) restent telles quelles.
      if (run.cancelled) {
        reject(new Error(CANCELLED));
        return;
      }
      if (code !== 0) {
        reject(new Error(demucsErrorSummary(stderr) || `Demucs s'est arrêté (code ${code})`));
        return;
      }
      try {
        // The wrapper uses htdemucs_6s, which produces 6 stems.
        // htdemucs_6s writes files directly under outputDir/\u003cmodel\u003e/\u003cstem\u003e.wav
        const modelDir = path.join(outputDir, 'htdemucs_6s');
        const files = await fs.readdir(modelDir);
        // Clean old stems first so simulated files don't shadow real ones.
        for (const stem of STEMS) {
          try {
            await fs.rm(path.join(stemsDir, `${stem}.wav`), { force: true });
          } catch (e) {
            // ignore
          }
        }
        for (const file of files) {
          const rawStem = file.replace(/\.wav$/i, '');
          // htdemucs_6s has 6 stems; guitar is merged into other for our UI.
          const stem = rawStem === 'guitar' ? 'other' : rawStem;
          if (STEMS.includes(stem)) {
            const src = path.join(modelDir, file);
            const dst = path.join(stemsDir, `${stem}.wav`);
            await fs.copyFile(src, dst);
          }
        }
        await fs.rm(path.join(stemsDir, SIMULATED_MARK), { force: true });
        // [Claude] — 2026-10-27 — demucs_out n'est qu'un brouillon : les stems sont copiés dans
        //   stems/ et rien ne le relit. Le garder doublait le poids de chaque morceau (~380 Mo).
        await fs.rm(outputDir, { recursive: true, force: true }).catch(() => {});
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
}

// [Claude] — 2026-10-09 — Régression du Studio : quand Demucs ÉCHOUAIT (torchaudio récent sans
// torchcodec, voir demucs-wrapper.py), l'application remplaçait en silence les pistes par des
// bips de 2 s. Narcisse entendait « un bruit sourd au lancement » (le bip de 80 Hz de la basse),
// le lecteur « bloqué » (des pistes de 2 s pour une région de 5 min), « le son bug ».
// Désormais les bips ne servent que si Demucs n'est PAS installé, et ils sont marqués ; un échec
// est dit tel quel. Les bips laissés par l'ancien comportement sont reconnus et ignorés.
const SIMULATED_MARK = 'simulated.json';
// Un bip de 2 s : en-tête WAV (44 octets) + 2 s × 44 100 échantillons × 2 octets, mono 16 bits.
const LEGACY_BEEP_BYTES = 44 + 2 * 44100 * 2;

/** Les dernières lignes utiles de Demucs (l'erreur Python), pour l'écran. */
function demucsErrorSummary(stderr) {
  const lines = String(stderr || '').split(/\r?\n/).map((l) => l.trim())
    .filter((l) => l && !/^\s*\d{1,3}%\|/.test(l) && !/[█▏▎▍▌▋▊▉]/.test(l));
  const error = [...lines].reverse().find((l) => /^[A-Za-z_.]*(Error|Exception)\b/.test(l));
  return error || lines.slice(-1)[0] || '';
}

/**
 * Les pistes de ce morceau sont-elles des bips d'un ancien échec (non marqués) ? Elles ne
 * comptent pas comme séparées : le Studio repart du son original et propose de séparer.
 */
async function hasLegacyBeepStems(stemsDir) {
  try {
    await fs.access(path.join(stemsDir, SIMULATED_MARK));
    return false; // bips voulus (Demucs non installé) : ils servent au workflow
  } catch { /* pas de marque */ }
  for (const stem of STEMS) {
    try {
      const { size } = await fs.stat(path.join(stemsDir, `${stem}.wav`));
      if (size !== LEGACY_BEEP_BYTES) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function createSimulatedStems(trackId) {
  const studioDir = await ensureStudioDir();
  const stemsDir = path.join(studioDir, trackId, 'stems');
  await fs.mkdir(stemsDir, { recursive: true });

  const freqs = { bass: 80, drums: 200, vocals: 440, other: 660, piano: 880 };
  for (const stem of STEMS) {
    const wav = await createBeepWav(2, freqs[stem]);
    await fs.writeFile(path.join(stemsDir, `${stem}.wav`), wav);
  }
  await fs.writeFile(path.join(stemsDir, SIMULATED_MARK), JSON.stringify({ reason: 'demucs-missing' }));
}

function setupStudioIPC() {
  console.log('[StudioIPC] registering studio handlers...');
  ipcMain.handle('studio:select-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importer un morceau',
      properties: ['openFile'],
      filters: [
        { name: 'Formats supportés (MP3, WAV, M4A, MP4)', extensions: ['mp3', 'wav', 'm4a', 'mp4'] },
      ],
    });
    // Chemin choisi par l'utilisateur via le dialogue natif : approuvé pour
    // le reste de la session (lecture, éventuelle copie dans PianoJazzChords).
    return result.canceled || result.filePaths.length === 0 ? null : approveExternalPath(result.filePaths[0]);
  });

  // [OpenCode] — Filtres stricts Audio / Vidéo pour l'onglet Analyse.
  ipcMain.handle('studio:select-audio-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importer un fichier audio',
      properties: ['openFile'],
      filters: [
        { name: 'Fichiers audio (MP3, WAV, M4A)', extensions: ['mp3', 'wav', 'm4a'] },
      ],
    });
    // Chemin choisi par l'utilisateur via le dialogue natif : approuvé pour
    // le reste de la session (lecture, éventuelle copie dans PianoJazzChords).
    return result.canceled || result.filePaths.length === 0 ? null : approveExternalPath(result.filePaths[0]);
  });

  // [Claude] — 2026-10-09 — Onglet Analyse : audio ET vidéo MP4 (le son en est extrait par
  // ffmpeg, comme pour les morceaux de la bibliothèque).
  // [Claude] — 2026-10-20 — Glisser-déposer (Analyse) : le drop dans la fenêtre est le même geste
  // de consentement qu'un dialogue natif (l'utilisateur choisit le fichier dans son propre
  // Finder/Explorateur et le fait glisser lui-même jusqu'ici) ; le renderer ne fournit que le
  // chemin, résolu via webUtils.getPathForFile. Liste blanche d'extensions en garde-fou
  // supplémentaire, le dialogue natif n'ayant pas de filtre équivalent pour un drop OS.
  const DROPPED_FILE_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.mp4', '.mid', '.midi']);
  ipcMain.handle('files:approve-dropped-file', async (event, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return null;
    if (!DROPPED_FILE_EXTENSIONS.has(path.extname(filePath).toLowerCase())) return null;
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return null;
    } catch {
      return null;
    }
    return approveExternalPath(filePath);
  });

  ipcMain.handle('studio:select-analysis-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choisir un morceau à analyser',
      properties: ['openFile'],
      filters: [
        // [Claude] — 2026-10-09 — Et les fichiers MIDI (une session exportée, ou tout autre MIDI).
        { name: 'Audio, vidéo ou MIDI (MP3, WAV, M4A, MP4, MID)', extensions: ['mp3', 'wav', 'm4a', 'mp4', 'mid', 'midi'] },
      ],
    });
    // Chemin choisi par l'utilisateur via le dialogue natif : approuvé pour
    // le reste de la session (lecture, éventuelle copie dans PianoJazzChords).
    return result.canceled || result.filePaths.length === 0 ? null : approveExternalPath(result.filePaths[0]);
  });

  ipcMain.handle('studio:select-video-file', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Importer une vidéo',
      properties: ['openFile'],
      filters: [
        { name: 'Fichiers vidéo (MP4)', extensions: ['mp4'] },
      ],
    });
    // Chemin choisi par l'utilisateur via le dialogue natif : approuvé pour
    // le reste de la session (lecture, éventuelle copie dans PianoJazzChords).
    return result.canceled || result.filePaths.length === 0 ? null : approveExternalPath(result.filePaths[0]);
  });

  ipcMain.handle('studio:separate', async (event, trackId, inputPath) => {
    console.log('[Studio] separation requested for', trackId, inputPath);
    try {
      const installed = await demucsInstalled();
      console.log('[Studio] demucs installed:', installed);
      if (installed) {
        await runDemucs(trackId, inputPath);
        console.log('[Studio] demucs separation done for', trackId);
        return { success: true, simulated: false };
      }
      await createSimulatedStems(trackId);
      return { success: true, simulated: true };
    } catch (err) {
      if (err?.message === CANCELLED) {
        console.log('[Studio] separation cancelled for', trackId);
        return { success: false, simulated: false, cancelled: true };
      }
      // [Claude] — 2026-10-09 — Un échec reste un échec : pas de bips à la place des pistes
      // (les pistes d'avant, s'il y en avait, restent en place).
      console.error('[Studio] separation failed:', err);
      return { success: false, simulated: false, error: err.message };
    }
  });

  ipcMain.handle('studio:cancel-separation', async (event, trackId) => {
    const run = demucsRuns.get(trackId);
    if (!run) return false;
    run.cancelled = true;
    try { run.proc.kill('SIGTERM'); } catch { /* déjà terminé */ }
    return true;
  });

  ipcMain.handle('studio:is-separated', async (event, trackId) => {
    const studioDir = await ensureStudioDir();
    if (await hasLegacyBeepStems(path.join(studioDir, trackId, 'stems'))) return false;
    for (const stem of STEMS) {
      try {
        await fs.access(path.join(studioDir, trackId, 'stems', `${stem}.wav`));
      } catch {
        return false;
      }
    }
    return true;
  });

  ipcMain.handle('studio:get-stems', async (event, trackId) => {
    const studioDir = await ensureStudioDir();
    const paths = {};
    const legacyBeeps = await hasLegacyBeepStems(path.join(studioDir, trackId, 'stems'));
    for (const stem of STEMS) {
      if (legacyBeeps) { paths[stem] = null; continue; }
      const p = path.join(studioDir, trackId, 'stems', `${stem}.wav`);
      try {
        await fs.access(p);
        paths[stem] = p;
      } catch {
        paths[stem] = null;
      }
    }
    return paths;
  });

  // [OpenCode] — 2026-07-04 — Audio extraction, waveform and pitch-shift IPCs.
  ipcMain.handle('studio:extract-audio', async (event, trackId, inputPath) => {
    const studioDir = await ensureStudioDir();
    const trackDir = path.join(studioDir, trackId);
    await fs.mkdir(trackDir, { recursive: true });
    const outputWav = path.join(trackDir, 'audio.wav');
    await extractTrackAudio(inputPath, outputWav);
    return outputWav;
  });

  // [Claude] — 2026-10-27 — Les WAV de région (~50 Mo chacun) s'accumulaient dans temp/ sans
  //   jamais être effacés : 45 fichiers périmés, 2,2 Go. On purge ceux de plus de 24 h au démarrage.
  ensureStudioDir().then(async (studioDir) => {
    const tempDir = path.join(studioDir, 'temp');
    const limit = Date.now() - 24 * 3600 * 1000;
    for (const name of await fs.readdir(tempDir).catch(() => [])) {
      const file = path.join(tempDir, name);
      const st = await fs.stat(file).catch(() => null);
      if (st?.isFile() && st.mtimeMs < limit) await fs.rm(file, { force: true }).catch(() => {});
    }
  }).catch(() => {});

  console.log('[StudioIPC] registering studio:trim-region handler');
  ipcMain.handle('studio:trim-region', async (event, trackId, inputPath, startSec, endSec) => {
    console.log('[StudioIPC] trim-region called for', trackId, inputPath, startSec, endSec);
    const studioDir = await ensureStudioDir();
    const tempDir = path.join(studioDir, 'temp');
    await fs.mkdir(tempDir, { recursive: true });
    const outputWav = path.join(tempDir, `${trackId}_region_${Date.now()}.wav`);
    await runAudioProcessor(['trim', inputPath, outputWav, String(startSec), String(endSec)]);
    return outputWav;
  });

  ipcMain.handle('studio:generate-waveform', async (event, wavPath) => {
    const trackId = path.basename(path.dirname(wavPath));
    return await generateWaveform(wavPath, (percent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('studio:waveform-progress', { trackId, percent });
      }
    });
  });

  ipcMain.handle('studio:pitch-shift', async (event, trackId, semitones, startSec, endSec, useStems) => {
    const studioDir = await ensureStudioDir();
    const trackDir = path.join(studioDir, trackId);
    const tempWav = path.join(trackDir, `shifted_${Date.now()}.wav`);

    let inputWav = path.join(trackDir, 'audio.wav');
    if (useStems) {
      const stemPaths = [];
      for (const stem of STEMS) {
        const p = path.join(trackDir, 'stems', `${stem}.wav`);
        try {
          await fs.access(p);
          stemPaths.push(p);
        } catch {
          // missing stem
        }
      }
      if (stemPaths.length > 0) {
        inputWav = path.join(trackDir, 'stems_master.wav');
        await mixStemsToMaster(stemPaths, inputWav);
      }
    }

    await pitchShiftRegion(inputWav, tempWav, semitones, startSec, endSec);
    return tempWav;
  });

  ipcMain.handle('studio:pitch-shift-stems', async (event, trackId, semitones, startSec, endSec, stemPathsMap) => {
    const studioDir = await ensureStudioDir();
    const trackDir = path.join(studioDir, trackId);
    const outputDir = path.join(trackDir, `shifted_stems_${Date.now()}`);
    await fs.mkdir(outputDir, { recursive: true });

    // Clean up older shifted stem folders to avoid accumulation.
    try {
      const entries = await fs.readdir(trackDir);
      for (const entry of entries) {
        if (entry.startsWith('shifted_stems_')) {
          const fullPath = path.join(trackDir, entry);
          const stat = await fs.stat(fullPath);
          if (stat.isDirectory()) {
            await fs.rm(fullPath, { recursive: true, force: true });
          }
        }
      }
    } catch (e) {
      // ignore cleanup errors
    }

    const json = JSON.stringify(stemPathsMap);
    const resultJson = await runAudioProcessor([
      'pitch-shift-stems',
      json,
      outputDir,
      String(semitones),
      String(startSec),
      endSec !== null ? String(endSec) : '',
    ]);

    const resultLines = resultJson.split('\n').filter(Boolean);
    const result = JSON.parse(resultLines[resultLines.length - 1]);
    return result;
  });

  ipcMain.handle('studio:cleanup-shifted', async (event, trackId) => {
    const studioDir = await ensureStudioDir();
    const trackDir = path.join(studioDir, trackId);
    try {
      const entries = await fs.readdir(trackDir);
      for (const entry of entries) {
        if (entry.startsWith('shifted_') && entry.endsWith('.wav')) {
          await fs.rm(path.join(trackDir, entry), { force: true });
        }
      }
    } catch (e) {
      // ignore
    }
    return true;
  });

  // [Claude] — 2026-07-08 — Analyse audio automatique pour l'onglet Analyse.
  // Extrait la piste audio du fichier importé, lance analyze-chords, retourne la grille enrichie.
  // Si le fichier a déjà été séparé dans le Studio, on analyse le stem piano isolé
  // pour plus de précision, tout en conservant le mix original pour la lecture.
  // Prépare uniquement l'audio de lecture, sans analyse harmonique.
  // Utilisé au rechargement d'un morceau déjà analysé : le résultat d'analyse
  // vient du fichier .pjc.json, seul le WAV de lecture doit être régénéré
  // (quelques secondes d'ffmpeg contre une analyse complète bien plus longue).
  // Calage de la grille uniquement : aucun appel au moteur d'accords.
  ipcMain.handle('analyzer:grid-beats', async (event, wavPath, options = {}) => {
    const safePath = await assertAllowedPath(wavPath);
    if (path.extname(safePath).toLowerCase() !== '.wav') throw new Error('WAV requis pour le calage');
    return runDisplayGridBeats(safePath, options, { python: getPythonCommand(), trackChild });
  });

  ipcMain.handle('analyzer:prepare-playback', async (event, filePath) => {
    const tmpDir = await createWorkDir('playback');
    const playbackWav = path.join(tmpDir, 'audio.wav');

    let duration = null;
    try {
      const probeJson = await runAudioProcessor(['probe', filePath]);
      const probeLines = probeJson.split('\n').filter(Boolean);
      duration = JSON.parse(probeLines[probeLines.length - 1]).duration;
    } catch (probeErr) {
      console.warn('[Analyzer] probe duration failed:', probeErr.message);
    }

    await extractTrackAudio(filePath, playbackWav);
    return { wavPath: playbackWav, duration };
  });

  // [OpenCode] — 2026-08-24 — EXP-027 Tâche 4 : extraction de mélodie depuis un
  // stem audio séparé (Demucs). Reçoit un chemin de stem WAV (typiquement
  // vocals.wav d'un morceau déjà séparé dans le Studio) et retourne les notes
  // de la mélodie. Le branchement vers MelodyTrack se fait côté renderer.
  ipcMain.handle('reharm:extract-melody', async (event, stemPath, options = {}) => {
    if (!stemPath || typeof stemPath !== 'string') {
      throw new Error('reharm:extract-melody : chemin de stem requis');
    }
    try {
      await fs.access(stemPath);
    } catch {
      throw new Error(`reharm:extract-melody : stem introuvable : ${stemPath}`);
    }
    return await runMelodyExtractor(stemPath, options);
  });

  // [Refonte 2026-09-02] — Verrou d'analyse : une seule analyse à la fois.
  //
  // Sans ce verrou, chaque déclenchement lançait un pipeline complet — ffmpeg,
  // librosa, le moteur de basse, trois processus Python et un WAV décompressé.
  // Les traces laissées dans /tmp montrent jusqu'à 25 analyses démarrées en
  // 30 secondes (18 ms d'écart entre deux : la répétition clavier d'un bouton
  // resté focusable sous l'overlay). Le renderer se garde aussi de son côté ;
  // ce verrou-ci est le filet de sécurité, il ne peut pas être contourné.
  // [Claude 05/09] — Pédagogie IA : analyse d'un tutoriel vidéo à l'image.
  //
  // Deux passes ffmpeg, sur le même patron de spawn que le remux
  // d'enregistrement Studio plus bas (même binaire, même mécanisme éprouvé) :
  //
  //   1. sondage — quelques images réparties sur toute la durée, pour
  //      reconnaître le format. Réparties, et non prises au début : beaucoup de
  //      tutoriels s'ouvrent sur un titre ou un visage avant l'instrument.
  //   2. relevé — flux d'images à la cadence d'échantillonnage. Chaque image est
  //      lue puis JETÉE : seules les touches allumées sont conservées. C'est ce
  //      qui permet d'analyser une vidéo longue sans faire enfler la mémoire
  //      (une image 640×360 pèse 691 ko ; dix minutes à 4 i/s en pèseraient 1,6 Go).
  //
  // Rien n'est écrit sur le disque : ni PNG intermédiaires, ni WAV. Le dossier
  // de travail du projet reste réservé à l'audio.
  ipcMain.handle('media:fingerprint', async (event, filePath) => {
    const safePath = await assertAllowedPath(filePath);
    return fingerprintMedia(safePath, async (file) => (await probeVideoDimensions(file))?.duration);
  });

  ipcMain.handle('pedagogie:playback-open', async ({ sender }, filePath) => {
    if (sender !== mainWindow?.webContents) throw new Error('Fenêtre non autorisée.');
    const file = await assertAllowedPath(filePath);
    if (path.extname(file).toLowerCase() !== '.mp4' || !(await fs.stat(file)).isFile()) throw new Error('Vidéo MP4 introuvable.');
    const id = randomUUID();
    tutorialPlaybackFiles.set(id, file);
    return { id, url: `pjc-tutorial://video/${id}` };
  });

  ipcMain.handle('pedagogie:playback-close', ({ sender }, id) => {
    if (sender === mainWindow?.webContents) tutorialPlaybackFiles.delete(id);
  });

  ipcMain.handle('pedagogie:copy-tutorial', async ({ sender }, source, destination) => {
    if (sender !== mainWindow?.webContents) throw new Error('Fenêtre non autorisée.');
    const file = await assertAllowedPath(source);
    const target = await assertAllowedPath(destination);
    const library = await assertAllowedPath(path.join(APP_DATA_ROOT, LIBRARY_SUBDIR));
    if (path.extname(file).toLowerCase() !== '.mp4' || path.extname(target).toLowerCase() !== '.mp4'
      || path.dirname(target) !== library) throw new Error('La destination doit être dans la bibliothèque de vidéos.');
    const temporary = path.join(library, `.import-${randomUUID()}.part`);
    try {
      await fs.copyFile(file, temporary);
      await fs.link(temporary, target);
    } finally {
      await fs.rm(temporary, { force: true });
    }
  });

  const releaseClip = (clip) => clip.closing ??= (async () => {
    clip.sender.removeListener('destroyed', clip.close);
    clip.sender.removeListener('render-process-gone', clip.close);
    clip.sender.removeListener('did-start-navigation', clip.navigate);
    await clip.cut?.catch(() => {});
    await Promise.allSettled([...clip.pending]);
    await releaseTranscribeDir(clip.dir);
    if (activeTutorialClip === clip) activeTutorialClip = null;
  })();
  ipcMain.handle('pedagogie:clip-open', async ({ sender }, source, { id, start, end } = {}) => {
    if (sender !== mainWindow?.webContents || typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) {
      throw new Error('Analyse de la vidéo non autorisée.');
    }
    if (activeTutorialClip?.closing) await activeTutorialClip.closing;
    if (activeTutorialClip) throw new Error('Un morceau de vidéo est déjà en cours.');
    const clip = { id, sender, controller: new AbortController(), dir: null, file: null, pending: new Set() };
    activeTutorialClip = clip;
    clip.close = () => {
      clip.controller.abort();
      void releaseClip(clip);
    };
    clip.navigate = (_event, _url, sameDocument, mainFrame) => { if (!sameDocument && mainFrame) clip.close(); };
    sender.once('destroyed', clip.close);
    sender.once('render-process-gone', clip.close);
    sender.on('did-start-navigation', clip.navigate);
    clip.cut = (async () => {
      const file = await assertAllowedPath(source);
      const ffmpeg = await resolveFfmpeg();
      if (!ffmpeg) throw new Error('FFmpeg est nécessaire pour découper la vidéo.');
      clip.controller.signal.throwIfAborted();
      clip.dir = await createTranscribeDir();
      const output = path.join(clip.dir, 'morceau.mp4');
      const args = tutorialClipArgs(file, output, start, end);
      await tutorialProcess.run(clip, () => new Promise((resolve, reject) => {
        const proc = spawnTutorialProcess(ffmpeg, args);
        let stderr = '';
        proc.stdout.resume();
        proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
        proc.once('error', reject);
        proc.once('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(stderr || 'Le découpage de la vidéo a été interrompu.'));
        });
      }));
      clip.controller.signal.throwIfAborted();
      clip.file = output;
      return output;
    })();
    try {
      return await clip.cut;
    } catch (err) {
      await releaseClip(clip);
      throw err;
    }
  });
  ipcMain.handle('pedagogie:clip-cancel', ({ sender }, id) => {
    if (activeTutorialClip?.sender === sender && activeTutorialClip.id === id) activeTutorialClip.controller.abort();
  });
  ipcMain.handle('pedagogie:clip-close', async ({ sender }, id) => {
    if (activeTutorialClip?.sender === sender && activeTutorialClip.id === id) await releaseClip(activeTutorialClip);
  });

  ipcMain.handle('media:youtube-download', async ({ sender }, { id, url } = {}) => {
    if (typeof id !== 'string' || !/^[\w-]{1,100}$/.test(id)) throw new Error('Identifiant de téléchargement invalide.');
    const request = `${sender.id}:${id}`;
    if (youtubeDownloads.has(request)) throw new Error('Ce téléchargement est déjà en cours.');
    const controller = new AbortController();
    const abort = () => controller.abort(new Error('Téléchargement YouTube annulé.'));
    youtubeDownloads.set(request, { controller });
    sender.once('destroyed', abort);
    try {
      const folder = await assertAllowedPath(path.join(APP_DATA_ROOT, LIBRARY_SUBDIR));
      return await downloadYoutube({
        url, folder, signal: controller.signal, toolsDir: path.join(APP_DATA_ROOT, '.tools'),
        onProgress: (progress) => {
          if (!sender.isDestroyed()) sender.send('media:youtube-progress', { id, ...progress });
        },
      });
    } finally {
      sender.removeListener('destroyed', abort);
      youtubeDownloads.delete(request);
    }
  });

  ipcMain.handle('media:youtube-cancel', ({ sender }, id) => {
    const download = youtubeDownloads.get(`${sender.id}:${id}`);
    download?.controller.abort(new Error('Téléchargement YouTube annulé.'));
    return Boolean(download);
  });

  handleTutorial('pedagogie:analyze-video', async (event, filePath, options = {}) => {
    const sampleFps = Number(options.sampleFps) || 4;

    const dims = await probeVideoDimensions(filePath);
    if (dims?.toolsMissing) {
      return {
        ok: false,
        reason: 'ToolsMissing',
        message: 'ffmpeg est introuvable sur cette machine (ni celui du système, ni celui du paquet Python imageio-ffmpeg) : '
          + 'l\'image ne peut pas être lue, le relevé se fera au son. Installez ffmpeg, ou lancez « .venv/bin/pip install imageio-ffmpeg ».',
      };
    }
    if (!dims) {
      return {
        ok: false,
        reason: 'NoVideoStream',
        message: 'Ce fichier ne contient pas de piste vidéo exploitable : le relevé se fera au son.',
      };
    }
    const { width, height, duration } = dims;
    const frameBytes = width * height * 3;

    if (duration > MAX_TUTORIAL_SECONDS) {
      return {
        ok: false,
        reason: 'VideoTooLong',
        message: TUTORIAL_LIMIT_MESSAGE,
      };
    }

    // 1. Sondage. Garde un espacement d'environ 30 s entre deux sondages
    // (comportement actuel sur un tutoriel de 12 min), plafonné à 60 sondages
    // pour ne pas alourdir la passe sur les vidéos les plus longues autorisées.
    const maxProbes = Number(options.maxProbes) || Math.min(60, Math.max(24, Math.ceil(duration / 30)));
    const probeFps = duration > 0 ? Math.min(1, maxProbes / duration) : 1;
    const probeBuffers = await collectFrames(filePath, probeFps, frameBytes, maxProbes);
    const probes = probeBuffers.map((b) => createFrame(b, width, height, 3));
    const format = detectVideoFormat(probes);

    if (!format.implemented) {
      return {
        ok: true,
        format: format.format,
        implemented: false,
        fallback: format.fallback,
        reason: format.reason,
        confidence: format.confidence,
        video: { width, height, duration },
      };
    }

    // 2. Relevé en flux.
    const geometry = format.geometry;
    const samples = [];
    const roll = pianoRollGeometry(probes, geometry);
    const barFrames = [];
    await streamFrames(filePath, sampleFps, frameBytes, (buf, index) => {
      const frame = createFrame(buf, width, height, 3);
      const t = index / sampleFps;
      samples.push({ t, keys: readLitKeys(frame, geometry) });
      if (roll) barFrames.push({ t, bars: readRollBars(frame, roll) });
    });
    let falling = roll && rollNoteEvents(barFrames, roll, duration || samples.length / sampleFps);

    // 3. [Claude] — 2026-10-09 — Relecture fine des passages rapides (src/pedagogie/fine-reading.js) :
    // à 8 images/s, un lick de 20 notes en 2 s et les double-croches d'un montuno passaient
    // entre deux images. Les passages où les attaques se suivent vite sont relus à 30 i/s.
    const fineFps = Number(options.fineFps) || FINE_FPS;
    if (falling && fineFps > sampleFps) {
      // Les barres courtes ou au bord du registre peuvent laisser trop peu de
      // contours exploitables à 8 i/s. La passe fine suit leur déplacement partout.
      const fineBars = [];
      try {
        await streamFrames(filePath, fineFps, frameBytes, (buf, index) => {
          fineBars.push({ t: index / fineFps, bars: readRollBars(createFrame(buf, width, height, 3), roll) });
        });
        falling = rollNoteEvents(fineBars, roll, duration || fineBars.length / fineFps) || falling;
      } catch (err) {
        console.warn('[Pedagogie] relecture fine des barres impossible', err.message);
      }
    }
    const requestedWindows = !falling && fineFps > sampleFps ? busyWindows(samples, { duration }) : [];
    // Un tutoriel long et très animé pouvait demander plusieurs minutes de
    // seconde passe à 30 i/s. La passe 8 i/s couvre toujours toute la vidéo ;
    // seuls les renforts fins sont répartis dans un budget mémoire/CPU borné.
    const windows = capBusyWindows(requestedWindows, {
      maxTotalDuration: FINE_READING_BUDGET_SECONDS,
    });
    const fine = [];
    for (const w of windows) {
      const got = [];
      await streamFrames(filePath, fineFps, frameBytes, (buf, index) => {
        const frame = createFrame(buf, width, height, 3);
        got.push({ t: Math.round((w.start + index / fineFps) * 1000) / 1000, keys: readLitKeys(frame, geometry) });
      }, { start: w.start, duration: w.end - w.start }).catch((err) => {
        console.warn('[Pedagogie] relecture fine impossible', w, err.message);
      });
      fine.push({ ...w, samples: got });
    }
    const allSamples = fine.length ? mergeFineSamples(samples, fine) : samples;

    return {
      ok: true,
      format: format.format,
      implemented: true,
      confidence: format.confidence,
      sampleInterval: 1 / sampleFps,
      readerRevision: IMAGE_READER_REVISION,
      fineReading: {
        fps: fineFps,
        windows: fine.filter((w) => w.samples.length).map(({ start, end }) => ({ start, end })),
        limited: requestedWindows.length > 0
          && requestedWindows.reduce((sum, w) => sum + w.end - w.start, 0) > FINE_READING_BUDGET_SECONDS,
      },
      samples: falling ? [] : allSamples,
      ...(falling ? { rollNotes: falling.notes, rollSpeed: falling.speed, rollRevision: ROLL_READING_REVISION } : {}),
      video: { width, height, duration },
      geometry: {
        lowestMidi: geometry.lowestMidi,
        highestMidi: geometry.highestMidi,
        anchorIsHeuristic: geometry.anchorIsHeuristic,
        whiteKeyCount: geometry.whiteKeys.length,
        blackKeyCount: geometry.blackKeys.length,
      },
    };
  });

  // [Claude] — 2026-09-06 — Pédagogie IA v2 : transcrire ce que DIT le professeur.
  //
  // Indépendant de `pedagogie:analyze-video` : la parole ne dépend pas de ce que
  // l'image a donné, les deux tournent en parallèle depuis l'écran.
  //
  // L'extraction audio réutilise extractTrackAudio(), la même que le Studio et
  // l'Analyse — il n'y a pas deux façons de sortir un WAV d'une vidéo dans ce
  // dépôt, et il ne doit pas y en avoir.
  //
  // TROIS INDISPONIBILITÉS DISTINCTES sont remontées, jamais confondues :
  //   - dependency-missing : faster-whisper absent de cette machine ;
  //   - no-speech          : le modèle a tourné et n'a trouvé aucune parole ;
  //   - failed             : échec technique (fichier illisible, modèle en erreur).
  // L'écran en fait trois messages différents. Aucun texte n'est fabriqué.
  // Dictée du Copilote : fichier temporaire dédié, transcription locale, jamais de clé ni d'envoi vocal.
  let dictationBusy = false;
  ipcMain.handle('copilot:transcribe-dictation', async (event, audio) => {
    if (event.sender !== mainWindow?.webContents) return { ok: false, message: 'Fenêtre non autorisée.' };
    if (!(audio instanceof ArrayBuffer) && !ArrayBuffer.isView(audio)) return { ok: false, message: 'Enregistrement illisible.' };
    if (audio.byteLength < 100 || audio.byteLength > 16 * 1024 * 1024) return { ok: false, message: 'Cette dictée est vide ou trop longue. Réessaie avec une phrase plus courte.' };
    if (dictationBusy) return { ok: false, message: 'Une dictée est encore en cours de transcription. Patiente un instant.' };
    dictationBusy = true;
    let workDir = null;
    try {
      if (!(await transcriberInstalled())) return { ok: false, message: 'Le moteur de dictée locale n’est pas installé sur ce PC. Tu peux écrire ta demande.' };
      workDir = await createTranscribeDir();
      const input = path.join(workDir, 'dictation.webm');
      const wav = path.join(workDir, 'dictation.wav');
      await fs.writeFile(input, Buffer.from(audio));
      await extractTrackAudio(input, wav);
      const raw = await runTranscriber(['transcribe', wav, '--language=fr'], { timeoutMs: 180000 });
      const text = raw?.ok ? (raw.segments || []).map((s) => s.text.trim()).filter(Boolean).join(' ') : '';
      return text ? { ok: true, text } : { ok: false, message: 'Je n’ai pas reconnu de paroles. Réessaie en parlant près du micro.' };
    } catch (err) {
      console.warn('[Copilot] Dictée indisponible :', err.message);
      return { ok: false, message: 'La transcription n’a pas abouti. Tu peux réessayer ou écrire ta demande.' };
    } finally {
      await releaseTranscribeDir(workDir);
      dictationBusy = false;
    }
  });

  handleTutorial('pedagogie:transcribe-video', async (event, filePath, options = {}) => {
    if (!(await transcriberInstalled())) {
      return { available: false, reason: 'dependency-missing' };
    }

    let workDir = null;
    try {
      workDir = await createTranscribeDir();
      const wavPath = path.join(workDir, 'speech.wav');
      await extractTrackAudio(filePath, wavPath);
      const { size } = await fs.stat(wavPath);
      return await transcribeTutorialAudio(wavPath, { size, model: options.model, runTranscriber });
    } catch (err) {
      console.error('[Pedagogie] transcription échouée :', err);
      return { available: false, reason: 'failed', detail: err.message };
    } finally {
      await releaseTranscribeDir(workDir);
    }
  });

  // [Claude] — 2026-09-25 — Pédagogie IA : notes d'un pianiste filmé de côté ou de face
  // (l'image ne montre pas le clavier), transcrites depuis le son par
  // electron/piano-transcriber.py (piano-transcription-inference, licence MIT).
  // Même contrat honnête que la parole : si le paquet manque, on le dit.
  handleTutorial('pedagogie:transcribe-piano', async (event, filePath, options = {}) => {
    const { python, missing } = await missingPythonModules(['piano_transcription_inference', 'torch', 'librosa']);
    if (!python || missing.length) {
      return { available: false, reason: 'dependency-missing', detail: python ? missing.join(', ') : getPythonCommand() };
    }
    let workDir = null;
    try {
      workDir = await createTranscribeDir();
      const wavPath = path.join(workDir, 'piano.wav');
      await extractTrackAudio(filePath, wavPath);
      // [Claude] — 2026-10-15 — Par extraits (options.windows : [{start, duration}], voir
      // src/pedagogie/sound-sampling.js) : le modèle coûte ~2,5x la durée de l'audio sur CPU.
      const windows = Array.isArray(options?.windows) ? options.windows : [];
      const args = ['transcribe', wavPath];
      if (windows.length) args.push(`--windows=${windows.map((w) => `${Number(w.start)}:${Number(w.duration)}`).join(',')}`);
      const raw = await runPythonJson('piano-transcriber.py', args);
      if (!raw?.ok) {
        return { available: false, reason: raw?.reason === 'MissingDependency' ? 'dependency-missing' : 'failed', detail: raw?.message || null };
      }
      return { available: true, notes: raw.notes || [], pedals: raw.pedals || [], duration: raw.duration ?? null, spans: raw.spans || null };
    } catch (err) {
      console.error('[Pedagogie] transcription piano échouée :', err);
      return { available: false, reason: 'failed', detail: err.message };
    } finally {
      await releaseTranscribeDir(workDir);
    }
  });

  // [OpenCode] — 2026-09-07 — Pédagogie IA V2N : disponibilité du modèle.
  ipcMain.handle('pedagogie:check-v2n', async () => {
    return { ...(await v2nStatus()), modelPath: V2N_MODEL_PATH };
  });

  // [OpenCode] — 2026-09-07 — Pédagogie IA V2N : transcription visuelle d'une
  // vidéo réelle de clavier, à partir d'une calibration 4 coins fournie par le
  // renderer. Même contrat honnête que la transcription vocale : si V2N manque,
  // on le dit, on n'invente pas une grille d'accords.
  handleTutorial('pedagogie:analyze-video-vision', async (event, filePath, options = {}) => {
    const status = await v2nStatus();
    if (!status.available) {
      return { available: false, reason: status.reason, detail: status.detail || null };
    }

    const corners = options.corners;
    if (!Array.isArray(corners) || corners.length !== 4) {
      return {
        available: false,
        reason: 'invalid-corners',
        message: 'Une calibration 4 coins est requise avant de lancer V2N.',
      };
    }

    const cornerArgs = corners.map((p) => `${Number(p.x)},${Number(p.y)}`);
    const args = [filePath, '--corners', ...cornerArgs];
    if (options.onsetThreshold) {
      args.push('--onset-threshold', String(options.onsetThreshold));
    }
    if (options.frameThreshold) {
      args.push('--frame-threshold', String(options.frameThreshold));
    }
    if (options.bottomMargin) {
      args.push('--bottom-margin', String(options.bottomMargin));
    }

    try {
      const raw = await runPianoVision(args);
      if (!raw?.ok) {
        const reason = raw?.reason === 'MissingDependency' ? 'dependency-missing' : 'failed';
        return { available: false, reason, detail: raw?.message || null };
      }
      return {
        available: true,
        notes: raw.notes || [],
        fps: raw.fps,
        duration: raw.duration,
      };
    } catch (err) {
      console.error('[Pedagogie] V2N a échoué :', err);
      return { available: false, reason: 'failed', detail: err.message };
    }
  });

  // [Claude] — 2026-09-06 — Pédagogie IA refonte Phase 1 : dossier des tutoriels.
  //
  // Pédagogie IA a sa propre bibliothèque, indépendante du magasin Studio :
  // un tutoriel EST un fichier .mp4 à son emplacement réel. Ce sélecteur
  // retourne un DOSSIER (pas un fichier) — même patron que les sélecteurs
  // ci-dessus, avec properties: ['openDirectory'].
  ipcMain.handle('pedagogie:select-tutorial-folder', async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Dossier des vidéos',
      properties: ['openDirectory'],
    });
    // Chemin choisi par l'utilisateur via le dialogue natif : approuvé pour
    // le reste de la session (lecture, éventuelle copie dans PianoJazzChords).
    return result.canceled || result.filePaths.length === 0 ? null : approveExternalPath(result.filePaths[0]);
  });

  // [Claude] — 2026-10-09 — Pédagogie IA : le volume du son, pour la force de chaque attaque.
  // Narcisse : « Copilot reproduit bien les notes mais ça manque de vélocité : tous les accords
  // ne sont pas plaqués ni appuyés de la même façon ». L'image d'un clavier dessiné ne dit rien
  // de la force (les touches s'allument toutes pareil) ; le son, si : à l'instant d'une attaque,
  // un accord plaqué fort monte plus haut qu'un accord effleuré. Niveau RMS en dB toutes les
  // 10 ms, sur un mono 8 kHz (assez pour l'énergie d'une attaque, léger à transférer : 12 min
  // = 72 000 valeurs). src/pedagogie/dynamics.js en tire les vélocités.
  handleTutorial('pedagogie:loudness', async (event, filePath) => {
    const ffmpeg = await resolveFfmpeg();
    if (!ffmpeg) return { ok: false, reason: 'ToolsMissing' };
    const RATE = 8000;
    const HOP = 80; // 10 ms
    try {
      const db = await new Promise((resolve, reject) => {
        const proc = spawnTutorialProcess(ffmpeg, [
          '-v', 'error', '-i', filePath, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-',
        ]);
        const out = [];
        let pending = Buffer.alloc(0);
        let sum = 0;
        let count = 0;
        proc.stdout.on('data', (chunk) => {
          pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
          const usable = pending.length - (pending.length % 2);
          for (let i = 0; i < usable; i += 2) {
            const v = pending.readInt16LE(i) / 32768;
            sum += v * v;
            count += 1;
            if (count === HOP) {
              out.push(Math.round(10 * 10 * Math.log10(sum / HOP + 1e-10)) / 10);
              sum = 0;
              count = 0;
            }
          }
          pending = pending.subarray(usable);
        });
        let stderr = '';
        proc.stderr.on('data', (d) => { stderr += d.toString(); });
        proc.on('error', reject);
        proc.on('exit', (code) => (code === 0 || out.length ? resolve(out) : reject(new Error(stderr || `ffmpeg exit ${code}`))));
      });
      return { ok: true, hop: HOP / RATE, db };
    } catch (err) {
      console.warn('[Pedagogie] volume du son illisible :', err.message);
      return { ok: false, reason: 'Failed', message: err.message };
    }
  });

  // [Claude] — 2026-10-03 — Pédagogie IA, lot 5 : vignette d'un tutoriel pour l'accueil
  // en cartes. Même ffmpeg et même sonde que la lecture des images (resolveFfmpeg,
  // probeVideoDimensions) : une seule image JPEG, prise un peu après le début (les tutos
  // s'ouvrent souvent sur un titre), rendue en data URL (la CSP permet img-src data:),
  // avec la durée. Rien n'est écrit ici : la mémoire des tutos garde la vignette
  // (src/pedagogie/tutorial-memory.js).
  ipcMain.handle('pedagogie:thumbnail', async (event, filePath, options = {}) => {
    const dims = await probeVideoDimensions(filePath);
    if (dims?.toolsMissing) return { ok: false, reason: 'ToolsMissing' };
    if (!dims) return { ok: false, reason: 'NoVideoStream' };
    const ffmpeg = await resolveFfmpeg();
    if (!ffmpeg) return { ok: false, reason: 'ToolsMissing', duration: dims.duration };
    const at = thumbnailTime(dims.duration);
    const width = Math.max(120, Math.min(640, Number(options.width) || 360));
    try {
      const jpeg = await new Promise((resolve, reject) => {
        const chunks = [];
        let stderr = '';
        const proc = trackChild(spawn(ffmpeg, thumbnailArgs(filePath, at, width), { shell: false }));
        proc.stdout.on('data', (d) => chunks.push(d));
        proc.stderr.on('data', (d) => { stderr += d.toString(); });
        proc.on('error', reject);
        proc.on('exit', (code) => (code === 0 && chunks.length ? resolve(Buffer.concat(chunks)) : reject(new Error(stderr || `ffmpeg exit ${code}`))));
      });
      return { ok: true, dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, duration: dims.duration, width: dims.width, height: dims.height, at };
    } catch (err) {
      return { ok: false, reason: 'failed', detail: String(err?.message || err).split('\n')[0], duration: dims.duration };
    }
  });

  // [Claude] — 2026-09-25 — Binaire ffmpeg : celui du système, sinon celui
  // d'imageio-ffmpeg (paquet Python déjà requis pour l'audio). Sans ffprobe, la
  // sonde passe par ffmpeg ; sans aucun des deux, l'écran le dit et se rabat sur
  // le son (avant : « pas de piste vidéo » et arrêt).
  let ffmpegBinaryPromise = null;
  function resolveFfmpeg() {
    if (!ffmpegBinaryPromise) {
      ffmpegBinaryPromise = new Promise((resolve) => {
        const fromImageio = () => {
          let out = '';
          const py = spawn(getPythonCommand(), ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { shell: false });
          py.stdout.on('data', (d) => { out += d.toString(); });
          py.on('error', () => resolve(null));
          py.on('exit', (code) => resolve(code === 0 && out.trim() ? out.trim().split('\n').pop() : null));
        };
        const probe = spawn('ffmpeg', ['-version'], { shell: false });
        let settled = false;
        probe.on('error', () => { if (!settled) { settled = true; fromImageio(); } });
        probe.on('exit', (code) => {
          if (settled) return;
          settled = true;
          if (code === 0) resolve('ffmpeg');
          else fromImageio();
        });
      });
    }
    return ffmpegBinaryPromise;
  }

  /** Sonde de secours sans ffprobe : ffmpeg -i écrit les dimensions et la durée. */
  async function probeWithFfmpeg(filePath) {
    const ffmpeg = await resolveFfmpeg();
    if (!ffmpeg) return { toolsMissing: true };
    return new Promise((resolve) => {
      let err = '';
      const proc = spawn(ffmpeg, ['-hide_banner', '-i', filePath], { shell: false });
      proc.stderr.on('data', (d) => { err += d.toString(); });
      proc.on('error', () => resolve({ toolsMissing: true }));
      proc.on('exit', () => {
        // [Claude] — 2026-09-25 — Les vidéos YouTube portent souvent une image de
        // couverture (« attached pic ») déclarée comme piste vidéo : on l'ignore.
        const size = /Stream #[^\n]*Video:(?![^\n]*attached pic)[^\n]*?(\d{2,5})x(\d{2,5})/.exec(err);
        if (!size) { resolve(null); return; }
        const d = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(err);
        const duration = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0;
        resolve({ width: Number(size[1]), height: Number(size[2]), duration });
      });
    });
  }

  /** Dimensions et durée de la piste vidéo, via ffprobe (compagnon de ffmpeg). */
  async function probeVideoDimensions(filePath) {
    const viaFfprobe = await probeWithFfprobe(filePath);
    if (viaFfprobe && !viaFfprobe.unavailable) return viaFfprobe;
    // ffprobe absent (ou en échec) : ffmpeg donne les mêmes informations.
    return probeWithFfmpeg(filePath);
  }

  function probeWithFfprobe(filePath) {
    return new Promise((resolve) => {
      const proc = spawn('ffprobe', [
        '-v', 'error',
        '-select_streams', 'V:0', // V : pistes vidéo hors image de couverture
        '-show_entries', 'stream=width,height',
        '-show_entries', 'format=duration',
        '-of', 'json',
        filePath,
      ], { shell: false });
      let out = '';
      proc.stdout.on('data', (d) => { out += d.toString(); });
      proc.on('error', () => resolve({ unavailable: true }));
      proc.on('exit', (code) => {
        if (code !== 0) { resolve({ unavailable: true }); return; }
        try {
          const json = JSON.parse(out);
          const stream = json.streams?.[0];
          if (!stream?.width || !stream?.height) { resolve(null); return; }
          resolve({
            width: stream.width,
            height: stream.height,
            duration: Number(json.format?.duration) || 0,
          });
        } catch (_) { resolve(null); }
      });
    });
  }

  /** Diffuse les images décodées, une par une, sans jamais toutes les garder. */
  async function streamFrames(filePath, fps, frameBytes, onFrame, range = null) {
    const ffmpeg = (await resolveFfmpeg()) || 'ffmpeg';
    // [Claude] — 2026-10-09 — `range` : n'en lire qu'un extrait (relecture fine d'un passage
    // rapide). `-ss` avant `-i` : saut précis (ffmpeg décode depuis l'image clé d'avant).
    const rangeArgs = range && range.duration > 0
      ? ['-ss', String(Math.max(0, range.start)), '-t', String(range.duration)]
      : [];
    return new Promise((resolve, reject) => {
      const proc = spawnTutorialProcess(ffmpeg, [
        '-v', 'error',
        ...rangeArgs,
        '-i', filePath,
        // [Claude] — 2026-09-25 — La vraie vidéo, jamais l'image de couverture.
        '-map', '0:V:0',
        '-vf', `fps=${fps}`,
        '-f', 'rawvideo',
        '-pix_fmt', 'rgb24',
        '-',
      ]);
      // Un seul tampon de taille image, réutilisé pendant toute la passe.
      // L'ancien Buffer.concat() recopiait continuellement les gros blocs
      // rawvideo ; sur un tutoriel long, l'allocateur gardait cette mémoire et
      // le noyau finissait par tuer le renderer Electron.
      const frame = Buffer.allocUnsafe(frameBytes);
      let filled = 0;
      let index = 0;
      let stderr = '';
      proc.stdout.on('data', (chunk) => {
        let offset = 0;
        while (offset < chunk.length) {
          const copied = Math.min(frameBytes - filled, chunk.length - offset);
          chunk.copy(frame, filled, offset, offset + copied);
          filled += copied;
          offset += copied;
          if (filled === frameBytes) {
            try { onFrame(frame, index); } catch (err) {
              console.warn('[Pedagogie] lecture d\'image échouée:', err.message);
            }
            index++;
            filled = 0;
          }
        }
      });
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.on('error', reject);
      proc.on('exit', (code) => {
        if (code !== 0 && index === 0) reject(new Error(stderr || `ffmpeg exit ${code}`));
        else resolve(index);
      });
    });
  }

  /** Collecte au plus `limit` images, pour le sondage de format. */
  async function collectFrames(filePath, fps, frameBytes, limit) {
    const out = [];
    await streamFrames(filePath, fps, frameBytes, (buf) => {
      if (out.length < limit) out.push(Buffer.from(buf));
    });
    return out;
  }

  // [Claude] — 2026-10-21 — Étape de région avant analyse (Narcisse : les fichiers
  // longs mettent trop de temps à analyser). Probe d'abord, bon marché ; l'extraction
  // pour l’écoute (coûteuse sur un fichier long) n’est faite que si le renderer
  // a déjà décidé, sur cette durée, qu'il proposera l'étape (skipBelowSeconds reflète
  // REGION_SKIP_BELOW_SECONDS côté src/ui/analyzer-workflow.js — dupliqué ici en
  // argument plutôt qu'importé : ce fichier n'est pas un module ES partagé avec le
  // renderer).
  ipcMain.handle('analyzer:prepare-region', async (event, filePath, options = {}) => {
    const safePath = await assertAllowedPath(filePath);
    const probeJson = await runAudioProcessor(['probe', safePath]);
    const probeLines = probeJson.split('\n').filter(Boolean);
    const duration = JSON.parse(probeLines[probeLines.length - 1]).duration ?? null;

    const skipBelowSeconds = Number(options.skipBelowSeconds) || 0;
    if (!Number.isFinite(duration) || duration <= skipBelowSeconds) {
      return { duration, wavPath: null };
    }

    const tmpDir = await createWorkDir('region');
    const previewWav = path.join(tmpDir, 'preview.wav');
    try {
      await extractTrackAudio(safePath, previewWav);
      return { duration, wavPath: previewWav };
    } catch (err) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  });

  ipcMain.handle('analyzer:process-file', async (event, filePath, options = {}) => {
    const key = JSON.stringify([filePath, options]);
    if (analysisInFlight) {
      // Même demande relancée pendant qu'elle tourne : on rend la même
      // promesse plutôt qu'un second pipeline.
      if (analysisInFlight.key === key) return analysisInFlight.promise;
      throw new Error('Une analyse est déjà en cours. Attendez qu’elle se termine.');
    }
    const clip = activeTutorialClip?.file === filePath && activeTutorialClip.sender === event.sender ? activeTutorialClip : null;
    const promise = clip ? inTutorialContext(clip, () => runAnalysisPipeline(filePath, options)) : runAnalysisPipeline(filePath, options);
    analysisInFlight = { key, promise };
    try {
      return await promise;
    } finally {
      analysisInFlight = null;
    }
  });

  async function runAnalysisPipeline(filePath, options = {}) {
    const clip = tutorialProcess.getStore();
    const tmpDir = clip?.dir || await createWorkDir('analyze');
    const playbackWav = path.join(tmpDir, 'audio.wav');
    // [Claude] — 2026-10-21 — Région choisie par l'utilisateur (étape avant analyse,
    // fichiers longs). Les temps de tous les accords retournés sont alors relatifs au
    // DÉBUT DE LA RÉGION, pas du fichier original — cohérent avec le Studio, qui fait
    // déjà repartir à zéro toute piste régionale.
    const region = options.region && Number.isFinite(options.region.start) && Number.isFinite(options.region.end)
      && options.region.end > options.region.start
      ? options.region : null;

    try {
      // Durée du fichier original importé, indépendamment du stem utilisé pour l'analyse.
      // Lue en premier : elle sert à savoir si les pistes du Studio couvrent tout le morceau.
      // Une région déjà choisie connaît sa propre durée : pas besoin de reprober le fichier.
      let duration = region ? region.end - region.start : null;
      if (!region) {
        try {
          const probeJson = await runAudioProcessor(['probe', filePath]);
          const probeLines = probeJson.split('\n').filter(Boolean);
          const probeResult = JSON.parse(probeLines[probeLines.length - 1]);
          duration = probeResult.duration;
        } catch (probeErr) {
          console.warn('[Analyzer] probe duration failed:', probeErr.message);
        }
      }

      // [Claude] — 2026-10-27 — LE STEM PIANO N'EST PLUS UTILISÉ pour les accords.
      //
      // Isoler le piano aidait le moteur chroma : moins de voix et de batterie
      // dans le spectre, donc une harmonie plus nette. lv-chordia, lui, est
      // entraîné sur des MIX COMPLETS — lui donner une piste isolée le prive
      // du contexte sur lequel il a appris.
      //
      // Et c'est pire que ça, mesuré sur « You Are Yahweh (live) » :
      //   mix complet  RMS 0,1618   écart fort/faible    7×
      //   stem piano   RMS 0,0163   écart fort/faible  201×
      // Le piano isolé est DIX FOIS plus faible, avec une dynamique de deux
      // cents — que l'égalisation de niveau, plafonnée à un gain de 8, ne peut
      // pas rattraper. Narcisse voyait 1 min 17 de silence là où l'analyse du
      // mix donne ses accords dès 18,9 s : « j'ai beau relancer l'application,
      // j'ai beau relancer l'analyse, il n'y a rien qui se passe ».
      //
      // Déjà mesuré la veille sur « Saint Esprit », sans que j'en tire la
      // conséquence : stem piano 27,6 % de fondamentales justes contre 32,4 %
      // pour le mix.
      //
      // La recherche de stem reste utilisée pour la BASSE (runBassAnalysis).
      const pianoStem = null;

      // Find bass stem if requested
      const bassStem = !region && options.analyzeBass !== false
        ? await findStudioStemForFile(filePath, 'bass', duration) : null;
      if (bassStem) {
        console.log('[Analyzer] using Studio bass stem for bass detection:', bassStem);
      }

      // La lecture utilise toujours le mix original — recadré sur la région si
      // l'utilisateur en a choisi une.
      if (region) {
        await runAudioProcessor(['trim', filePath, playbackWav, String(region.start), String(region.end)]);
      } else {
        await extractTrackAudio(filePath, playbackWav);
      }

      // L'analyse des accords utilise le piano isolé si disponible, sinon le mix.
      const analysisWav = pianoStem || playbackWav;
      const chordArgs = ['analyze-chords', analysisWav];
      if (options.observationMode && options.observationMode !== 'baseline') {
        chordArgs.push(`--observation-mode=${options.observationMode}`);
      }
      if (options.contradictionWeight != null) {
        chordArgs.push(`--contradiction-weight=${options.contradictionWeight}`);
      }
      if (options.discriminatorThreshold != null) {
        chordArgs.push(`--discriminator-threshold=${options.discriminatorThreshold}`);
      }
      if (options.discriminatorStrength != null) {
        chordArgs.push(`--discriminator-strength=${options.discriminatorStrength}`);
      }
      if (options.diagnostics) {
        chordArgs.push('--diagnostics');
      }
      const chordJson = await runAudioProcessor(chordArgs);
      const lines = chordJson.split('\n').filter(Boolean);
      const result = JSON.parse(lines[lines.length - 1]);

      // Analyse de la basse via Fusion Engine
      let bassSegments = [];
      if (options.analyzeBass !== false) {
        try {
          const bassWav = bassStem || playbackWav;
          console.log('[Analyzer] running bass analysis on:', bassWav);
          bassSegments = await runBassAnalysis(bassWav, result, tmpDir);
          console.log(`[Analyzer] bass analysis done: ${bassSegments.length} segments`);
        } catch (bassErr) {
          console.warn('[Analyzer] bass analysis failed (fallback to chords only):', bassErr.message);
        }
      }

      // [Claude] — 2026-10-30 — Le calage des pulsations se fait ICI, pendant l'écran de
      //   chargement, et non plus après coup dans l'onglet. Narcisse : « place le calage de
      //   pulsation dans le chargement pour que tout soit prêt et qu'il ne soit pas obligé
      //   d'attendre ENCORE ». Il tourne 13 à 31 s : lancé après l'analyse, il imposait une
      //   SECONDE attente juste au moment de lire les résultats. Il a besoin du tempo, donc
      //   il vient après analyze-chords. Jamais bloquant : un échec rend simplement
      //   `rhythm: null`, et l'onglet recalcule comme avant.
      let rhythm = null;
      try {
        if (!clip) rhythm = await runDisplayGridBeats(playbackWav, { tempo: result.tempo },
          { python: getPythonCommand(), trackChild });
      } catch (rhythmErr) {
        console.warn('[Analyzer] calage des pulsations ignoré :', rhythmErr.message);
      }

      return {
        wavPath: playbackWav,
        rhythm,
        analysisWavPath: analysisWav,
        usedPianoStem: Boolean(pianoStem),
        usedBassStem: Boolean(bassStem),
        region,
        duration: duration ?? result.duration ?? 0,
        tempo: result.tempo ?? null,
        timeSignature: result.timeSignature ?? '4/4',
        key: result.key ?? null,
        keyMode: result.keyMode ?? null,
        keys: result.keys ?? [],
        engine: result.engine ?? null,
        keyConfidence: result.keyConfidence ?? 0,
        confidence: result.confidence ?? 0,
        chords: result.chords ?? [],
        diagnostics: result.diagnostics ?? null,
        bassSegments: bassSegments,
      };
    } catch (err) {
      console.error('[Analyzer] process-file failed:', err);
      // Le dossier de travail n'a plus d'utilité si l'analyse a échoué.
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  // [Claude] — 2026-07-07 — Screen Recorder : source vidéo via desktopCapturer.
  // Le renderer demande l'id de la source de la fenêtre de l'application.
  ipcMain.handle('studio:get-screen-source-id', async () => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) {
        return { error: 'Fenêtre principale indisponible' };
      }
      // Utilise l'API fiable de la fenêtre plutôt qu'une recherche par titre
      // dans desktopCapturer.getSources(), qui peut échouer si le titre change
      // ou si la source n'est pas encore listée.
      const sourceId = mainWindow.getMediaSourceId();
      if (!sourceId) {
        return { error: 'Source d\'écran introuvable' };
      }
      return { id: sourceId };
    } catch (err) {
      console.error('[Studio] getMediaSourceId failed:', err);
      return { error: err.message };
    }
  });

  // [Claude] — 2026-07-07 — Screen Recorder : dialogue de sauvegarde du Blob enregistré.
  ipcMain.handle('studio:save-recording', async (event, arrayBuffer) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { canceled: true };
    const home = os.homedir();
    const desktopCandidates = ['Desktop', 'Bureau', 'Schreibtisch', 'Escritorio', 'Scrivania', 'Рабочий стол'];
    let desktopDir = null;
    for (const name of desktopCandidates) {
      const candidate = path.join(home, name);
      try {
        await fs.access(candidate);
        desktopDir = candidate;
        break;
      } catch (_) {}
    }
    const defaultPath = path.join(desktopDir || home, `studio-record-${Date.now()}.mp4`);
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Enregistrer la vidéo',
      defaultPath,
      filters: [{ name: 'Vidéo MP4', extensions: ['mp4'] }],
    });
    if (result.canceled) return { canceled: true };

    try {
      // MediaRecorder produit un WebM. On le remux en MP4 H.264 + AAC via ffmpeg.
      const tmpWebm = path.join(os.tmpdir(), `studio-record-${Date.now()}.webm`);
      await fs.writeFile(tmpWebm, Buffer.from(arrayBuffer));
      await new Promise((resolve, reject) => {
        const proc = spawn('ffmpeg', [
          '-y',
          '-i', tmpWebm,
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '23',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-movflags', '+faststart',
          result.filePath,
        ], { shell: false });
        let stderr = '';
        proc.stderr.on('data', (data) => { stderr += data.toString(); });
        proc.on('error', reject);
        proc.on('exit', (code) => {
          fs.rm(tmpWebm, { force: true }).catch(() => {});
          code !== 0 ? reject(new Error(stderr || `ffmpeg exit ${code}`)) : resolve();
        });
      });
      return { canceled: false, path: result.filePath };
    } catch (err) {
      console.error('[Studio] save recording failed:', err);
      throw err;
    }
  });

  // Legacy handlers supprimés / inactifs.
  ipcMain.handle('studio:get-window-source', async () => null);
  ipcMain.handle('studio:save-video', async () => null);
  ipcMain.handle('studio:start-screen-record', async () => ({ error: 'deprecated' }));
  ipcMain.handle('studio:stop-screen-record', async () => ({ error: 'deprecated' }));
  ipcMain.handle('studio:save-dialog', async () => ({ canceled: true }));
  ipcMain.handle('studio:save-recorded-video', async () => ({ error: 'deprecated' }));
}

// [Refonte 2026-09-02] — safeStorage pour la clé API IA.
ipcMain.handle('safe-storage:is-available', () => safeStorage.isEncryptionAvailable());
ipcMain.handle('safe-storage:encrypt', (event, plainText) => {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('safeStorage non disponible');
  }
  return safeStorage.encryptString(plainText).toString('base64');
});
ipcMain.handle('safe-storage:decrypt', (event, encryptedBase64) => {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('safeStorage non disponible');
  }
  return safeStorage.decryptString(Buffer.from(encryptedBase64, 'base64'));
});

// [Claude] — 2026-10-19 — Narcisse, Réglages › Assistant IA : « Générer une clé » doit ouvrir la
// page du fournisseur dans le navigateur système. Liste fermée des URLs exactes (pas un domaine
// arbitraire fourni par le renderer) : mêmes pages que PRESETS/EXTERNAL_PROVIDER_LINKS côté
// renderer (src/ai/openai-config.js) — les deux listes doivent rester synchronisées à la main.
const ALLOWED_EXTERNAL_URLS = new Set([
  'https://console.groq.com/keys',
  'https://openrouter.ai/keys',
  'https://aistudio.google.com/apikey',
  'https://platform.openai.com/api-keys',
  'https://console.anthropic.com/settings/keys',
]);
ipcMain.handle('app:open-external', async (event, rawUrl) => {
  if (!ALLOWED_EXTERNAL_URLS.has(rawUrl)) {
    throw new Error(`Adresse non autorisée : ${rawUrl}`);
  }
  await shell.openExternal(rawUrl);
  return true;
});

// [Claude] — 2026-10-19 — Audit Codex (P0) : baseUrl arrivait du renderer sans
// aucune validation, puis la requête partait du processus principal — donc
// hors CORS, avec la clé IA de l'utilisateur en en-tête. Un renderer compromis
// pouvait ainsi faire sonder n'importe quel hôte (y compris le réseau local)
// sous couvert de cet appel. Le modèle produit reste « clé personnelle,
// fournisseur au choix » (y compris un serveur local type Ollama) : on ne
// ferme donc pas la liste des fournisseurs, on valide la DESTINATION — HTTPS,
// ou HTTP seulement vers un serveur local (évite aussi d'envoyer la clé en
// clair à un hôte distant).
function isAllowedAIEndpoint(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') {
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  }
  return false;
}

// [OpenCode] — 2026-09-08 — Fait passer les appels IA OpenAI-compatible par le
// processus principal pour contourner les restrictions CORS du renderer
// (en particulier Ollama Cloud qui ne déclare pas Authorization dans
// Access-Control-Allow-Headers). Le renderer continue de bénéficier du
// repli fetch() direct dans les environnements sans electronAPI (tests Node).
// [Claude] — 2026-11-11 — Requêtes en vol, par identifiant, pour que « Arrêter » les coupe vraiment
// (revue indépendante : l'arrêt ne traversait pas l'IPC ; la requête continuait, facturée).
const aiRequests = new Map();
ipcMain.handle('ai:abort', (event, requestId) => {
  const controller = typeof requestId === 'string' ? aiRequests.get(requestId) : null;
  if (!controller) return false;
  controller.abort();
  return true;
});
ipcMain.handle('ai:chat-completion', async (event, { baseUrl, apiKey, body, timeoutMs, requestId }) => {
  if (!isAllowedAIEndpoint(baseUrl)) {
    throw new Error("Fournisseur IA non autorisé : utilisez une adresse HTTPS, ou HTTP vers un serveur local (localhost).");
  }
  const controller = new AbortController();
  const trackedId = typeof requestId === 'string' && requestId.length <= 80 ? requestId : null;
  if (trackedId) aiRequests.set(trackedId, controller);
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : null;
  const timer = effectiveTimeout ? setTimeout(() => controller.abort(), effectiveTimeout) : null;

  // [Claude] — 2026-11-10 — Anthropic parle un schéma natif (Messages API), pas
  // /chat/completions façon OpenAI : adresse, en-têtes et formats de requête/réponse
  // différents. Traduit ici, au point d'entrée réseau unique, pour que le renderer
  // (chat-response.js, ai-client.js…) continue de ne lire que la forme OpenAI.
  const anthropic = isAnthropicEndpoint(baseUrl);
  const url = anthropic ? anthropicRequestUrl(baseUrl) : `${baseUrl.replace(/\/$/, '')}/chat/completions`;
  const headers = anthropic
    ? anthropicHeaders(apiKey)
    : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(anthropic ? toAnthropicBody(body) : body),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      console.warn('[Main:ai:chat-completion] Erreur API', res.status, 'modèle', body.model, '—', text.slice(0, 500));
      // [Claude] — 2026-11-11 — Le délai d'attente annoncé par le fournisseur (Retry-After) est transmis.
      return { ok: false, status: res.status, text, retryAfter: res.headers.get('retry-after') };
    }
    if (!anthropic) return { ok: true, status: res.status, text };
    try {
      return { ok: true, status: res.status, text: JSON.stringify(fromAnthropicResponse(JSON.parse(text))) };
    } catch (parseErr) {
      console.warn('[Main:ai:chat-completion] Réponse Anthropic illisible :', parseErr.message);
      return { ok: false, status: res.status, text };
    }
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`Request timeout after ${effectiveTimeout}ms`);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (trackedId) aiRequests.delete(trackedId);
  }
});

app.whenReady().then(() => {
  protocol.handle('pjc-tutorial', (request) => {
    const url = new URL(request.url);
    const file = url.host === 'video' && tutorialPlaybackFiles.get(url.pathname.slice(1));
    return tutorialPlaybackResponse(request, file);
  });
  loadApprovedExternalPaths();
  requestMidiPermission();
  setupFileSystemIPC();
  setupStudioIPC();
  createWindow();

  // [Refonte 2026-09-02] — Ménage au démarrage : les dossiers de travail des
  // sessions précédentes (y compris ceux laissés dans /tmp par les versions
  // antérieures) sont supprimés. Sur un /tmp en tmpfs, ils occupaient de la RAM.
  purgeWorkDirs().catch(() => {});
  purgeLegacyTempDirs().catch(() => {});

  // Poll native MIDI ports so hot-plugged keyboards/synths are detected automatically.
  // [Claude] — 2026-10-02 — Le scan est confié au surveillant (src/midi-ports.js) :
  // port suivi par son nom, rouvert s'il revient sous un autre numéro, jamais notre
  // propre port virtuel. Premier passage tout de suite : la fenêtre lit l'état par
  // midi:get-status au chargement, plus besoin qu'elle ouvre un port elle-même.
  const scanMidi = (reason) => {
    if (nativeMidiFailed) return;
    try {
      if (reason === 'resume') inputWatcher.reconnect(reason);
      else inputWatcher.tick(reason);
    } catch (err) {
      // Un port qui refuse de s'ouvrir ne doit pas arrêter les scans suivants.
      console.error('[MIDI] scan impossible :', err.message);
    }
  };
  scanMidi('startup');
  midiPollTimer = setInterval(() => scanMidi('poll'), 2000);

  // [Claude] — 2026-10-02 — Réveil de veille : l'USB est ré-énuméré. Sous Linux le
  // numéro ALSA change (le scan le voit) ; sous Windows et macOS, ni le nom ni la
  // place ne changent — rien ne trahirait une connexion morte. On rouvre donc le
  // clavier après un court délai, le temps que l'USB revienne.
  powerMonitor.on('resume', () => {
    setTimeout(() => scanMidi('resume'), 1500);
  });

  ipcMain.handle('midi:get-inputs', () => {
    return getMidiInputs();
  });

  // [Claude] — 2026-10-02 — État réel de l'entrée, pour l'affichage (« Connecté »).
  ipcMain.handle('midi:get-status', () => inputWatcher.status());

  // Rafraîchir = reconnecter (bouton du pied de page, pastille « Reconnecter » de la
  // sous-navigation) : fermer, rescanner, rouvrir — l'équivalent d'un débranchement.
  ipcMain.handle('midi:refresh-inputs', () => {
    if (nativeMidiFailed) return [];
    inputWatcher.reconnect('reconnect');
    return getMidiInputs();
  });

  // Choix à la main dans le menu : ce port devient celui qu'on veut garder.
  ipcMain.handle('midi:open-input', (event, portId) => inputWatcher.choose(portId));

  ipcMain.handle('midi:close-input', () => {
    inputWatcher.close();
    return true;
  });

  // [Claude] — 2026-09-24 — Sortie MIDI : la démo des mouvements et « Écouter »
  // jouent sur le VST de l'utilisateur (Narcisse : « le rendu serait bien
  // meilleur »). Ports existants, plus un port virtuel hors Windows (RtMidi) :
  // l'hôte du VST s'y branche sans câble MIDI virtuel à installer.
  ipcMain.handle('midi:get-outputs', () => getMidiOutputs());
  ipcMain.handle('midi:open-output', (event, outputId) => openMidiOutput(outputId));
  ipcMain.on('midi:send', (event, bytes) => {
    if (!midiOutput || !Array.isArray(bytes)) return;
    try {
      midiOutput.sendMessage(bytes);
    } catch (err) {
      console.warn('[MIDI] envoi impossible :', err.message);
    }
  });

  ipcMain.handle('system:audio-groups', () => {
    return userAudioGroups();
  });

  // [Claude] — 2026-09-05 — Sampler piano : résout le dossier des échantillons
  // (assets/piano-samples) pour le renderer, qui les lit par files:read-binary
  // puis decodeAudioData — la CSP bloque fetch(blob:), cf. CLAUDE.md. En dev
  // comme en build, __dirname pointe sur electron/, donc ../assets.
  ipcMain.handle('assets:piano-samples-dir', () => {
    return path.join(__dirname, '..', 'assets', 'piano-samples');
  });

  // [Claude] — 2026-11-04 — Boucles de batterie (CC0, voir le LICENCE.md du
  // dossier). Elles vivent dans `src/public/drum-loops` pour que Vite les
  // serve en développement — c'est ce qui permet de les essayer dans un simple
  // navigateur — et les recopie dans `dist/drum-loops` au build. Ce chemin
  // n'est utilisé qu'en dernier recours, quand fetch est refusé (file://).
  ipcMain.handle('assets:drum-loops-dir', () => {
    const built = path.join(__dirname, '..', 'dist', 'drum-loops');
    const source = path.join(__dirname, '..', 'src', 'public', 'drum-loops');
    return fsSync.existsSync(built) ? built : source;
  });

  ipcMain.handle('app:log', (event, msg) => {
    console.log(`[RENDERER] ${msg}`);
  });

  // Forward renderer console messages to terminal for debugging
  mainWindow.webContents.on('console-message', (event, level, message, line, sourceId) => {
    console.log(`[RENDERER-CONSOLE ${sourceId}:${line}] ${message}`);
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  closeMidiInput();
  closeMidiInputEnumerator();
  closeMidiOutput();
  if (process.platform !== 'darwin') app.quit();
});

// [Refonte 2026-09-02] — Arrêt propre.
//
// Le scrutateur MIDI continuait d'émettre vers un renderer détruit, d'où les
// « Render frame was disposed before WebFrameMain could be accessed » en boucle
// au moment de quitter. Et une analyse en cours survivait à la fermeture de la
// fenêtre : un cœur saturé sans plus aucune fenêtre pour le montrer.
app.on('before-quit', () => {
  if (midiPollTimer) {
    clearInterval(midiPollTimer);
    midiPollTimer = null;
  }
  killLiveChildren();
});
