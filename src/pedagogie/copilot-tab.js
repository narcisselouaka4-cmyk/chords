import { replayLinkReason, replayIsLinked } from '../ui/components/tutorial-replay-link.js';
import { passageExample } from './teacher-notes.js';
import { writePedalChoice, tutorialPedalChoice } from './pedal-choice.js';
import { loadTutorialLibrary } from './library-combine.js';
import { tutorialResponsePreview } from './tutorial-response-preview.js';
import {isPersonalExample} from './personal-demo.js';
import {samePlayingSource} from './personal-source.js';
import {PROPOSAL_DIVERSITY} from './proposal-diversity.js';
import {PROPOSAL_POLICY} from './proposal-policy.js';
import {renderProposalChordGrid,refreshProposalChordGrids} from './proposal-chord-grid.js';
import {mountMemoryPanel} from './memory-panel.js';
import {conversationSourceForTurn} from './copilot-memory.js';
import {harmonyBriefLines} from './harmony-brief.js';
import {melodySource} from './melody-accompaniment.js';
// [Claude] — 2026-09-09 — Copilot IA : contrôleur du sous-onglet.
//
// Orchestration pure : écoute la sélection Pédagogie, charge l'historique,
// gère le chat, appelle copilot-client.js. Aucune décision musicale ici.

import {
  createConversation,
  loadHistory,
  saveHistory,
  deleteConversation,
  deleteEmptyConversations,
  listEmptyConversations,
  listAllConversations,
  labelForConversationPath,
  conversationToText,
  AUTONOMOUS_HISTORY_KEY as HISTORY_AUTONOMOUS_KEY,
} from './copilot-history.js';
import {
  createConversationKeeper, decideContextEvent, sourceFromKey, sameSource,
  sessionFingerprint, conversationMatchesSession, autonomousSource,
} from './conversation-continuity.js';
import { addAttachment, attachmentKey, contextSourcesOf, latestAttachment, matchesAttachmentSource, removeAttachment, updateAttachment } from './conversation-attachments.js';
import { editUserMessage, regenerateLastResponse, selectVersion, versionInfo } from './message-versions.js';
import { attachmentCard } from './attachment-card.js';
import { sendCopilotMessage, extractTextToolCalls, wantsToHear, cancelCopilotRequest } from './copilot-client.js';
import { copilotErrorText } from './copilot-errors.js';
import { undoAutoMemory, memoryNoticeText } from './auto-memory.js';
import { activateFreeModel, freeModelFallback, hasAIKey } from '../ai/openai-config.js';
import { liveTake } from '../recorder/live-take.js';
import { reviewTake } from '../recorder/take-review.js';
import { readCopilotContext, resolveAttachmentContext } from './copilot-context.js';
import { transferTargets } from './copilot-client.js';
import { applyTutorialPassage } from './tutorial-transfer.js';
import { transposeChordLabel } from './teacher-notes.js';
import {
  TUTORIAL_KEYS, TRANSFER_KINDS, TUTORIAL_PROGRESSIONS, TUTORIAL_QUICK_ACTIONS,
  hisProgression, compatibleProgressions,
  otherKeyQuestion, applyQuestion, keyIdFrom, keyLabel,
} from './tutorial-questions.js';
import { linkClockExtracts, linkClockTimes, clock } from './tutorial-moment.js';
import { gridFromExample, favoritesFromExample } from './example-export.js';
import {
  BACK_SECONDS, exampleSeconds, videoTimeAt, markerAt, markerNote, markerSpans, timeLabel,
} from './example-transport.js';
import { createSpeedMenu, setSpeedMenuValue, clampSpeed } from '../ui/components/speed-menu.js';
import { appConfirm } from '../ui/components/app-dialog.js';
import { notify } from '../ui/components/app-notify.js';
import { createTakePlayer, refreshTakePlayers, refreshTakeCursor } from './take-player.js';
import { lastPlayingTake } from './take-attachment.js';
import { createDictation } from './copilot-dictation.js';
import { refreshPlayingResult } from './playing-advice.js';
import { asksForCoverAnalysis } from './tutorial-prompt-evidence.js';
import { renderCoverAnalysis } from '../ui/components/cover-analysis-card.js';
import { transposeCoverAnalysis } from './cover-transposition.js';

const coverCards = new WeakMap();
const coverViews = new WeakMap();

function coverCard(analysis) {
  const replay = readCopilotContext('cover-replay');
  const shift = replay?.path && replay.path === analysis.path ? replay.shift : 0;
  let views = coverViews.get(analysis);
  if (!views) { views = new Map(); coverViews.set(analysis, views); }
  if (!views.has(shift)) views.set(shift, transposeCoverAnalysis(analysis, shift));
  const panel = renderCoverAnalysis(document, views.get(shift), (detail) => {
    const type = detail.end > detail.start ? 'pedagogie-play-extract' : 'pedagogie-open-part';
    document.dispatchEvent(new CustomEvent(type, { detail }));
  });
  coverCards.set(panel, { analysis, shift });
  return panel;
}

const els = {};
let currentTutorialPath = null;
let messages = [];
let currentConversationId = null;
// Exemple du Copilote en cours de lecture (identifiant du message), ou null.
let playingExampleId = null;
// [Claude] — 2026-10-03 — Sa barre de lecture : en pause ou non, et sa position (envoyée par
// main.js toutes les 250 ms). Les exemples par identifiant, pour construire la barre.
let examplePaused = false;
let exampleProgress = null;
const examplesById = new Map();
// [Claude] — 2026-10-04 — Les exemples avec ou sans la pédale (Narcisse : « avec la pédale, il
// y a une telle flopée de notes qu'on ne distingue pas bien le jeu du prof »). Choix retenu.
const PEDAL_KEY = 'copilot-example-pedal';
let examplePedal = readExamplePedal();
// [Claude] — 2026-10-04 — La vitesse des exemples (Narcisse : « régler la vitesse selon ce que
// l'on veut (0,5× ; 0,75× ; 1×…) : ça évite de lui demander à chaque fois de ralentir »).
// Choix retenu d'un exemple à l'autre. Puis : « je veux vouloir imposer une vitesse, avec une
// plus large plage de choix » : de 0,25× à 2×, par pas de 0,05 (ui/components/speed-menu.js).
const RATE_KEY = 'copilot-example-rate';
let exampleRate = readExampleRate();
// [Claude] — 2026-09-25 — Dernier passage joué (« Qu'en penses-tu ? ») : son
// portrait (lines), ses notes exactes (events, pour le rejouer) et sa tonalité,
// gardés pour les questions de suivi de la même conversation.
let lastTake = null;
let draftTake = null;
let dictation = null;
let takeSequence = 0;
// [Claude] — 2026-09-26 — Écoute de « Qu'en penses-tu ? » : début (ms) et minuterie
// du compteur ; arrêt de l'écoute à 5 minutes, sans envoi automatique.
const REVIEW_MAX_SECONDS = 300;
let reviewStartedAt = 0;
let reviewTimer = null;
// [Claude] — 2026-09-26 — Un tour de conversation est en cours (réponse attendue).
let turnBusy = false;
const DEFAULT_REVIEW_QUESTION = 'Qu\'en penses-tu de ce que je viens de jouer ?';

export const AUTONOMOUS_HISTORY_KEY = HISTORY_AUTONOMOUS_KEY;
let currentMode = 'autonomous';
let currentSessionId = null;
let currentSessionContext = null;
// [Claude] — 2026-09-25 — Mode exercice : le Copilote parle de l'exercice affiché
// (Narcisse : relier le Copilote et l'onglet Exercices).
let currentExerciseId = null;
let currentExerciseTitle = null;

// [Claude] — 2026-11-10 — Continuité (conversation-continuity.js). Narcisse : « j'ouvre une ancienne
// conversation, je passe par Pédagogie IA puis Exercices, je reviens : ce n'est plus la même ».
// Le gardien tient la conversation ouverte, SA source (ce dont elle parle) et son brouillon ; les
// variables ci-dessus (currentMode, currentTutorialPath…) n'en sont plus que le reflet, posé par
// adoptConversation(). Ce que les autres écrans montrent est gardé à part :
//   - availableTutorialPath : le tutoriel ouvert dans Pédagogie IA ;
//   - liveSession : la dernière session confiée par Sessions MIDI (ses notes) ;
//   - offeredSource : une source proposée sans être imposée (« Parler de ce tutoriel »).
function localStore() {
  try { return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null; } catch (_) { return null; }
}
const keeper = createConversationKeeper({
  history: { createConversation, loadHistory, saveHistory, listAllConversations },
  storage: localStore(),
  lastTakeOf: lastPlayingTake,
});
let availableTutorialPath = null;
let liveSession = null;
let offeredSource = null;
// L'échange qui attend une réponse (il peut ne plus être celui affiché).
let busyEntry = null;
// Les changements de conversation se suivent, et un message envoyé juste après (« Copilote » d'une
// session, puis sa question 50 ms plus tard) attend que la bonne conversation soit ouverte.
let transition = Promise.resolve();
function inOrder(task) {
  const run = transition.then(task, task);
  transition = run.catch(() => {});
  return run;
}

/**
 * Nouveau mode à adopter quand la sélection de tutoriel ou de session change.
 * Le mode NE bascule JAMAIS automatiquement vers 'tutorial' ou 'session' (ça
 * reste une action explicite de l'utilisateur) — seule la DÉSÉLECTION pendant
 * qu'on est déjà en mode tutoriel ou session force un repli automatique vers
 * 'autonomous', puisque le prisme 2/3 ne peut pas exister sans contexte.
 */
export function nextModeOnSelectionChange(currentMode, newTutorialPath, newSessionId) {
  if (currentMode === 'tutorial' && !newTutorialPath) return 'autonomous';
  if (currentMode === 'session' && !newSessionId) return 'autonomous';
  return currentMode;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'innerHTML') node.innerHTML = value;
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
  const m = Math.floor(seconds / 60);
  const s = String(Math.floor(seconds) % 60).padStart(2, '0');
  return `${m}:${s}`;
}

/** Renvoie un résumé du tutoriel pour le contexte IA. */
// [Claude] — 2026-09-25 — Le contexte vient de l'écran Pédagogie (grille, parole,
// résumé, notes du professeur). Avant, il lisait window.__pedagogieAnalysis, que
// rien n'affectait : le Copilote ne recevait que le chemin du fichier.
function getTutorialContext() {
  if (currentMode !== 'tutorial' || !currentTutorialPath) return null;
  const context = readCopilotContext('tutorial');
  if (context && context.path === currentTutorialPath) return context;
  return {
    type: 'tutorial',
    path: currentTutorialPath,
    name: currentTutorialPath.split('/').pop(),
    notesUnavailable: availableTutorialPath === currentTutorialPath
      ? 'la vidéo n\'a pas encore été analysée dans Pédagogie IA (son analyse démarre quand on l\'importe ou qu\'on l\'ouvre)'
      : 'cette vidéo n\'est pas ouverte en ce moment dans Pédagogie IA (il faut la rouvrir pour retrouver sa grille et ses notes)',
  };
}

/** Renvoie un résumé de la session MIDI pour le contexte IA. */
function getSessionContext() {
  if (currentMode !== 'session' || !currentSessionContext) return null;
  return currentSessionContext;
}

/** Exercice affiché (relu à chaque question : étape, tonalité et essais à jour). */
function getExerciseContext() {
  if (currentMode !== 'exercise') return null;
  const context = readCopilotContext('exercise');
  return context?.title === currentExerciseTitle ? context : null;
}

/** Clé de l'historique de la conversation selon le mode (tutoriel, session, exercice, autonome). */
function historyKeyForMode() {
  if (currentMode === 'tutorial' && currentTutorialPath) return currentTutorialPath;
  if (currentMode === 'session' && currentSessionId) return currentSessionId;
  if (currentMode === 'exercise' && currentExerciseTitle) return `exercice:${currentExerciseTitle}`;
  return AUTONOMOUS_HISTORY_KEY;
}

/** Un changement de contexte ferme le choix temporaire de la réponse. */
function renderQuickActionsForMode() {
  // Les relances vivent sous la réponse concernée, plus dans le compositeur.
  closeChooser();
  document.getElementById('tutorial-permanent-actions')?.remove();
  if (currentMode === 'tutorial' && els.input) {
    const actions = renderActionChips(TUTORIAL_QUICK_ACTIONS);
    actions.id = 'tutorial-permanent-actions';
    els.input.parentElement.before(actions);
  }
}

// ── Petits choix du mode tutoriel (Pédagogie IA) ─────────────────────────────
// [Claude] — 2026-10-03 — « Que donnerait ce voicing en Fa♯ ? » : une tonalité.
// « Comment appliquer ce qu'il vient de faire dans une 4-5-3-6-2-5-1 ? » : quoi
// reprendre (ses voicings, ses accords de passage, son lick), quelle progression, quelle
// tonalité. [Claude] — 2026-10-04 — Le choix écrit la phrase dans la case (« Rejoue ce
// passage en Fa. ») : on la lit, on la change si besoin, puis Entrée ou « Envoyer ».

/** Tonalité du tutoriel (la tonalité détectée), sinon Do. */
function tutorialKeyId() {
  return keyIdFrom(readCopilotContext('tutorial')?.key) || 'C';
}

// Le brouillon antérieur au choix est restauré par Annuler ou Échap.
let chooserDraft = null;
let chooserTrigger = null;

/** Écrit la phrase dans la case, sans l'envoyer. */
function prepare(message) {
  if (!els.input || message == null) return;
  els.input.value = message;
  autoGrowInput();
}

/** « Envoyer » dans un choix : la phrase de la case part (celle qu'on a peut-être changée). */
function sendFromChooser() {
  if (turnBusy || !els.input?.value.trim()) return;
  closeChooser({ restore: false });
  sendUserMessage();
}

function closeChooser({ restore = true } = {}) {
  els.chooser?.remove();
  els.chooser = null;
  chooserTrigger?.setAttribute('aria-expanded', 'false');
  if (restore && chooserDraft !== null && els.input) {
    els.input.value = chooserDraft;
    autoGrowInput();
  }
  chooserDraft = null;
}

function focusChooserTrigger() {
  const visible = chooserTrigger?.getClientRects?.().length;
  if (visible) chooserTrigger.focus();
  else els.input?.focus();
}

function chooserCancel() {
  return el('button', {
    type: 'button', className: 'copilot-chooser-option copilot-chooser-cancel', text: 'Annuler',
    onClick: () => { closeChooser(); focusChooserTrigger(); },
  });
}

/** Le bouton « Envoyer » d'un choix (Entrée dans la case fait de même). */
function chooserSend({ disabled = false } = {}) {
  const button = el('button', {
    type: 'button', className: 'copilot-chooser-send', text: 'Envoyer',
    title: 'Envoie la phrase écrite dans la case (Entrée fait de même)',
    onClick: () => sendFromChooser(),
  });
  button.disabled = disabled;
  return button;
}

function keyButtons(onPick, selected = null) {
  return TUTORIAL_KEYS.map((k) => el('button', {
    type: 'button',
    className: `copilot-chooser-key${k.id === selected ? ' is-selected' : ''}`,
    'aria-pressed': k.id === selected ? 'true' : 'false',
    'data-key': k.id,
    text: k.label,
    onClick: () => onPick(k.id),
  }));
}

function buildKeyChooser() {
  const send = chooserSend({ disabled: true });
  const keys = el('div', { className: 'copilot-chooser-keys' });
  keys.append(...keyButtons((id) => {
    prepare(otherKeyQuestion(id));
    keys.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.key === id;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    send.disabled = false;
  }));
  return el('div', { className: 'copilot-chooser', role: 'group', 'aria-label': 'Rejouer ce passage dans quelle tonalité ?' }, [
    el('span', { className: 'copilot-chooser-title', text: 'Rejouer ce passage en' }),
    keys,
    send,
    chooserCancel(),
  ]);
}

/**
 * [Claude] — 2026-11-01 — La suite d'accords que le prof joue dans le passage regardé,
 * transposée dans la tonalité choisie. C'est la cible qui marche à coup sûr : son mouvement,
 * juste posé ailleurs — « le même mouvement dans un autre contexte », ce que voulait Narcisse.
 */
function tutorialHisProgression(key) {
  const ctx = readCopilotContext('tutorial');
  return hisProgression(ctx?.moment?.chords, {
    from: tutorialKeyId(), to: key, transpose: transposeChordLabel,
  });
}

/**
 * [Claude] — 2026-11-01 — Parmi les progressions du menu, celles où son jeu tient vraiment :
 * le moteur local est interrogé pour de bon (applyTutorialPassage), on ne devine pas. Mesuré
 * sur ses vraies vidéos : la plupart des progressions proposées ne collaient pas au passage,
 * et le pianiste ne l'apprenait qu'après avoir envoyé sa demande.
 */
function tutorialCompatibleProgressions(kind, key) {
  const ctx = readCopilotContext('tutorial');
  const moment = ctx?.moment;
  if (!moment || !ctx?.noteEvents?.length) return [];
  return compatibleProgressions(TUTORIAL_PROGRESSIONS, (prog) => !!applyTutorialPassage({
    notes: ctx.noteEvents,
    chords: ctx.chords || [],
    start: moment.start,
    end: moment.end,
    what: kind,
    targets: transferTargets(prog, key),
    key: ctx.key || null,
  }).example);
}

function buildApplyChooser() {
  const choice = { kind: TRANSFER_KINDS[0].id, progression: TUTORIAL_PROGRESSIONS[0], key: tutorialKeyId() };
  const pick = (row, attr, value) => row.querySelectorAll('button').forEach((b) => {
    const on = b.dataset[attr] === value;
    b.classList.toggle('is-selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  // Chaque choix réécrit la phrase de la case : elle dit toujours ce qui partira.
  const write = () => prepare(applyQuestion(choice));
  const kinds = el('div', { className: 'copilot-chooser-row' }, TRANSFER_KINDS.map((k) => el('button', {
    type: 'button', className: 'copilot-chooser-option', 'data-kind': k.id, text: k.label,
    onClick: () => { choice.kind = k.id; pick(kinds, 'kind', k.id); markCompatible(); write(); },
  })));
  const custom = el('input', {
    type: 'text', className: 'copilot-chooser-input', maxlength: '80',
    placeholder: 'ou la tienne : Fmaj7 E7 Am7 D9…', 'aria-label': 'Ta progression (degrés ou accords)',
  });
  // [Claude] — 2026-11-01 — Les progressions où son jeu tient vraiment portent une coche, et
  // le pianiste le voit AVANT d'envoyer sa demande (mesuré : la plupart ne collaient pas).
  // La liste est recalculée à chaque changement de « quoi reprendre » et de tonalité.
  const progButtons = TUTORIAL_PROGRESSIONS.map((p) => el('button', {
    type: 'button', className: 'copilot-chooser-option', 'data-prog': p, text: p,
    onClick: () => { choice.progression = p; custom.value = ''; pick(progs, 'prog', p); write(); send.disabled = false; },
  }));
  const progs = el('div', { className: 'copilot-chooser-row' }, progButtons);
  const markCompatible = () => {
    const ok = new Set(tutorialCompatibleProgressions(choice.kind, choice.key));
    for (const b of progButtons) {
      const fits = ok.has(b.dataset.prog);
      b.classList.toggle('is-fitting', fits);
      b.title = fits
        ? 'Son jeu tient sur cette progression (vérifié sur le passage regardé)'
        : 'Son jeu ne se retrouve pas tel quel ici : essaie « sa suite », ou un autre passage.';
    }
  };
  // « Sa suite à lui » : ses propres accords, transposés dans la tonalité choisie.
  const hisBtn = el('button', {
    type: 'button', className: 'copilot-chooser-option is-his', 'data-prog': 'his',
    text: 'Sa suite, en…',
    title: 'Les accords qu\'il joue dans ce passage, transposés dans la tonalité choisie',
    onClick: () => {
      const list = tutorialHisProgression(choice.key);
      if (!list.length) return;
      choice.progression = list.join(' ');
      custom.value = '';
      pick(progs, 'prog', 'his');
      hisBtn.classList.add('is-selected');
      write();
      send.disabled = false;
    },
  });
  progs.appendChild(hisBtn);
  custom.addEventListener('input', () => {
    choice.progression = custom.value.trim();
    pick(progs, 'prog', '');
    send.disabled = !choice.progression;
    if (choice.progression) write();
    else prepare('');
  });
  const keys = el('div', { className: 'copilot-chooser-keys' });
  const setKey = (id) => {
    choice.key = id;
    keys.querySelectorAll('button').forEach((b) => {
      const on = b.dataset.key === id;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // « Sa suite » est écrite dans la tonalité choisie : elle se réécrit avec elle.
    if (choice.progression && hisBtn.classList.contains('is-selected')) {
      const list = tutorialHisProgression(id);
      if (list.length) choice.progression = list.join(' ');
    }
    markCompatible();
    write();
  };
  keys.append(...keyButtons(setKey, choice.key));
  const send = chooserSend();
  custom.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send.click(); } });
  const box = el('div', { className: 'copilot-chooser is-apply', role: 'group', 'aria-label': 'Appliquer ce passage à une progression' }, [
    el('span', { className: 'copilot-chooser-title', text: 'Reprendre de ce passage' }), kinds,
    el('span', { className: 'copilot-chooser-title', text: 'Sur la progression' }), progs, custom,
    el('span', { className: 'copilot-chooser-title', text: `En (tonalité de la vidéo : ${keyLabel(tutorialKeyId())})` }), keys,
    send, chooserCancel(),
  ]);
  pick(kinds, 'kind', choice.kind);
  pick(progs, 'prog', choice.progression);
  markCompatible();
  // La phrase de départ est déjà dans la case.
  write();
  return box;
}

/** Ouvre (ou ferme) le petit choix d'une proposition. */
function toggleChooser(kind, chip) {
  const already = els.chooser?.dataset.kind === kind;
  closeChooser();
  if (already) return;
  chooserDraft = els.input?.value || '';
  chooserTrigger = chip;
  const box = kind === 'key' ? buildKeyChooser() : buildApplyChooser();
  box.dataset.kind = kind;
  box.addEventListener('keydown', cancelChooserOnEscape);
  (chip?.closest('.copilot-message-actions') || els.input?.parentElement)?.after(box);
  els.chooser = box;
  chip?.setAttribute('aria-expanded', 'true');
  box.querySelector('button')?.focus();
}

function cancelChooserOnEscape(e) {
  if (e.key !== 'Escape' || !els.chooser) return;
  e.preventDefault();
  closeChooser();
  focusChooserTrigger();
}

/**
 * Une étiquette écrit sa demande dans la case, et c'est tout : c'est le pianiste qui
 * l'envoie, telle quelle ou après l'avoir complétée.
 * [Claude] — 2026-11-01 — Avant, un encart « Tu peux modifier la demande avant de l'envoyer »
 * s'ouvrait avec Envoyer / Annuler. Narcisse : « cette fenêtre-là n'a rien à faire là […]
 * j'appuie sur Rejoue ce passage, il me l'écrit simplement dans ma barre, et puis moi je
 * décide ». L'encart disait ce que la case montrait déjà, et ajoutait un clic.
 * Le curseur va en fin de texte : compléter la demande ne demande rien de plus.
 */
function prepareAction(message, { beforeDraft = null } = {}) {
  if (!els.input || turnBusy) return;
  closeChooser();
  // Une demande d'écoute explicite est un clic de lecture. Une prise non envoyée passe toujours par Envoyer.
  if (!draftTake && !els.input.value.trim() && wantsToHear(message)) {
    void runCopilotTurn(message);
    return;
  }
  beforeDraft?.();
  prepare(message);
  els.input.focus();
  const end = els.input.value.length;
  els.input.setSelectionRange?.(end, end);
}

/** [Astra round 4] Rangée de suggestions, dans la grammaire .tr-chat-demos de
 * la maquette : icône, libellé, et une petite mention de ce que fait le clic.
 * Ce sont de vraies actions (elles envoient la question au Copilot), pas des
 * boutons d'écoute décoratifs. */
function renderActionChips(actions) {
  if (!actions?.length) return null;
  const container = el('div', { className: 'tr-chat-demos copilot-message-actions' });
  for (const action of actions) {
    // Libellé court demandé par Narcisse ; la demande complète reste lisible
    // au survol puis dans la saisie, avant l'envoi.
    const message = String(action.message || action.label || '').trim();
    if (!message) continue;
    const btn = el('button', {
      className: 'copilot-chip',
      type: 'button',
      title: message,
      // Connecteur Exercices : ouvre l'exercice existant, sans envoyer de message.
      onClick: (event) => action.openExercise
        ? document.dispatchEvent(new CustomEvent('copilot-open-exercise-request', { detail: { id: action.openExercise } }))
        : action.chooser ? toggleChooser(action.chooser,event.currentTarget) : prepareAction(message),
    });
    if (action.chooser) {
      btn.dataset.chooser = action.chooser;
      btn.setAttribute('aria-expanded', 'false');
    }
    btn.innerHTML = ICON_SPARKLE;
    btn.appendChild(el('span', { text: action.label || message }));
    container.appendChild(btn);
  }
  return container.childElementCount ? container : null;
}

/** [Refonte 12/09 — détails] Accueil affiché quand la conversation est vide
 * mais que le Copilot est configuré (habillage repris d'Astra, classes déjà
 * stylées par astra-training.css : .tr-copilot-welcome / .tr-prompt-options).
 * Les suggestions utilisent les libellés exacts de la maquette Astra
 * (CopilotView.tsx, .tr-prompt-options). */
function renderCopilotWelcome() {
  if (currentMode === 'tutorial') return renderTutorialWelcome();
  const heading = el('h2', {}, [
    document.createTextNode('Une question.'),
    el('br'),
    el('span', { text: 'De nouvelles possibilités.' }),
  ]);

  // [Astra round 5] — L'objet IA en relief au-dessus du titre (trois plans
  // décalés + étincelle), déjà stylé par .tr-ai-object dans astra-training.css.
  const aiObject = el('div', { className: 'tr-ai-object' });
  aiObject.setAttribute('aria-hidden', 'true');
  aiObject.innerHTML = `<div></div><div></div><div></div>${ICON_SPARKLE_LG}`;

  const options = el('div', { className: 'tr-prompt-options' });
  // [Claude] — 2026-10-04 — Ce qui est écrit part : le libellé est la question envoyée.
  const welcomeActions = [
    // [Claude] — 2026-10-13 — Portes d'entrée pour tous les niveaux et tous les styles (avant :
    // « voicing intéressant », « 2-5-1 » : du vocabulaire de jazzman).
    { label: 'Par où commencer au piano ?', icon: ICON_PIANO_MD, message: 'Par où commencer au piano ?' },
    { label: 'Comment accompagner une chanson ?', icon: ICON_MUSIC2, message: 'Comment accompagner une chanson ?' },
    { label: 'Rends mes accords plus beaux', icon: ICON_SPARKLE_MD, message: 'Rends mes accords plus beaux.' },
  ];
  for (const action of welcomeActions) {
    // Icône à gauche, libellé, flèche à droite : c'est ce que la maquette
    // dessine, et .tr-prompt-options > button les cible dans cet ordre.
    const btn = el('button', {
      type: 'button',
      title: action.message,
      onClick: () => {
        if (!els.input) return;
        els.input.value = action.message;
        sendUserMessage();
      },
    });
    btn.innerHTML = action.icon;
    btn.appendChild(el('span', { text: action.label }));
    btn.insertAdjacentHTML('beforeend', ICON_ARROW_UP_RIGHT);
    options.appendChild(btn);
  }


  return el('div', { className: 'tr-copilot-welcome' }, [
    aiObject,
    el('span', { className: 'tr-eyebrow', text: 'VOTRE PARTENAIRE D’HARMONIE' }),
    heading,
    contextNoteNode(),
    options,
  ]);
}

/**
 * [Claude] — 2026-10-03 — Accueil du mode tutoriel (Pédagogie IA, à côté de la vidéo) :
 * le Copilote dit ce qu'il regarde (« ici » = le passage en haut du panneau) et
 * propose les questions de Narcisse.
 */
function renderTutorialWelcome() {
  return el('div', { className: 'tr-copilot-welcome copilot-tutorial-welcome' }, [
    el('h2', { text: 'Une question sur ce passage ?' }),
    // [Claude] — 2026-10-14 — Plus court, et dit où se choisit le passage : la barre sous la vidéo.
    el('p', { text: 'Je regarde le passage que tu choisis sur la barre, sous la vidéo. Pose ta question, ou choisis une étiquette.' }),
    // Dans Pédagogie IA, le Copilote est à côté de la vidéo : son encart dit déjà ce qu'il sait.
    ...(document.getElementById('practice-view-copilot')?.contains(els.messages) ? [contextNoteNode()] : []),
  ]);
}

function autoGrowInput() {
  const field = els.input;
  if (!field || field.tagName !== 'TEXTAREA') return;
  field.style.height = 'auto';
  field.style.height = `${Math.min(110, field.scrollHeight)}px`;
}

const ICON_SPARKLE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.29 1.29L3 12l5.81 1.9a2 2 0 0 1 1.29 1.29L12 21l1.9-5.81a2 2 0 0 1 1.29-1.29L21 12l-5.81-1.9a2 2 0 0 1-1.29-1.29z"/></svg>';
const ICON_SPARKLE_LG = '<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.29 1.29L3 12l5.81 1.9a2 2 0 0 1 1.29 1.29L12 21l1.9-5.81a2 2 0 0 1 1.29-1.29L21 12l-5.81-1.9a2 2 0 0 1-1.29-1.29z"/><path d="M5 3v4M19 17v4M3 5h4M17 19h4"/></svg>';
const ICON_SPARKLE_MD = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.29 1.29L3 12l5.81 1.9a2 2 0 0 1 1.29 1.29L12 21l1.9-5.81a2 2 0 0 1 1.29-1.29L21 12l-5.81-1.9a2 2 0 0 1-1.29-1.29z"/></svg>';
const ICON_PIANO_MD = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v10M11 4v10M15 4v10M19 4v10M2 14h20"/></svg>';
const ICON_MUSIC2 = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="18" r="4"/><path d="M12 18V2l7 4"/></svg>';
const ICON_ARROW_UP_RIGHT = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 7h10v10"/><path d="M7 17 17 7"/></svg>';
const ICON_PIANO = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v10M11 4v10M15 4v10M19 4v10M2 14h20"/></svg>';

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** [Astra round 4] Le modèle répond en markdown léger : sans traitement, les
 * réponses affichaient « **ii-V-I** » avec ses astérisques, et tous les
 * paragraphes collés en un seul pavé. Astra découpe le texte sur les retours à
 * la ligne, un <p> par ligne ; on fait pareil, en rendant en plus le gras. */
function renderMessageText(container, content) {
  const lines = String(content || '').split('\n');
  // [Claude] — 2026-10-03 — Tutoriel : chaque moment cité (« à 1:31 ») place la vidéo.
  const tutorial = currentMode === 'tutorial' ? readCopilotContext('tutorial') : null;
  const maxSeconds = Number.isFinite(tutorial?.duration) ? tutorial.duration : Infinity;
  // [Claude] — 2026-12-05 — Un tuto joint à la conversation (sans être ouvert) : ses passages cités
  // deviennent aussi des extraits, qui l'ouvrent dans « Vue tuto ».
  const attachedTutorial = (keeper.current()?.attachments || []).filter((a) => ['tutorial', 'youtube'].includes(a.kind) && a.status === 'ready' && a.ref?.path).at(-1);
  const extractPath = tutorial?.path || attachedTutorial?.ref?.path || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const p = document.createElement('p');
    let html = escapeHtml(line)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      // [Claude] — 2026-10-03 — « _(remarque)_ » s'affichait avec ses soulignés.
      .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/g, '$1<em>$2</em>');
    if (extractPath) html = linkClockExtracts(html, { maxSeconds, path: extractPath });
    else if (currentMode === 'tutorial') html = linkClockTimes(html, { maxSeconds });
    p.innerHTML = html;
    container.appendChild(p);
  }
  if (!container.childElementCount) container.appendChild(el('p', { text: String(content || '') }));
}

const FRENCH_NOTES = ['Do', 'Réb', 'Ré', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
const frenchNote = (midi) => `${FRENCH_NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
const ICON_PLAY = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
const ICON_STOP = '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/></svg>';
const ICON_PAUSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const ICON_BACK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>';

/** Identifiant stable de l'exemple d'un message (pour le bouton Écouter / Arrêter). */
function exampleIdOf(msg) {
  if (!msg.exampleId) msg.exampleId = `ex-${msg.timestamp || Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return msg.exampleId;
}

/** Chaque proposition a son lecteur stable ; aucun choix obligatoire dans le chat. */
export function variantMessages(msg) {
  const variants=msg.toolResult?.variants?.filter(v=>v.advice?.version!==6);
  if(!variants?.length)return msg.toolResult?.playingAdvice?.version===6||msg.toolResult?.variants?.length?[]:[msg];
  const id=exampleIdOf(msg);
  return variants.map((v,i)=>({...msg,exampleId:i===0?id:`${id}-${v.id}`,toolResult:{
    ...msg.toolResult,example:v.example,playingAdvice:v.advice,variants:undefined,
  }}));
}

/** [Claude] — 2026-10-04 — L'exemple a une pédale (qu'on peut enlever). */
export function hasPedalEvents(example) {
  return (example?.events || []).some((e) => e?.type === 'sustain');
}

/**
 * [Claude] — 2026-10-04 — Le sous-titre d'un exemple. Sans la pédale (choix du pianiste), il
 * le dit, à la place de « avec sa pédale », « pédale à chaque accord » ou « pédale comprise ».
 * @param {object} example
 * @param {{pedal?: boolean}} [options]
 */
export function exampleSubtitle(example, { pedal = true } = {}) {
  if (example?.pedalReplay || example?.togglePedalReplay) pedal = true;
  const text = String(example?.subtitle || '');
  if (pedal || !hasPedalEvents(example)) return text;
  const said = text.replace(/(?: · avec sa pédale| · pédale à chaque accord|, pédale comprise)/, ' · sans pédale');
  return said !== text ? said : [text, 'sans pédale'].filter(Boolean).join(' · ');
}

function readExampleRate() {
  try {
    return clampSpeed(localStorage.getItem(RATE_KEY), 1);
  } catch {
    return 1;
  }
}

/** La vitesse des exemples (0,25× à 2×) : retenue, appliquée à l'exemple qui joue (main.js). */
function setExampleRate(rate) {
  exampleRate = clampSpeed(rate, 1);
  try {
    localStorage.setItem(RATE_KEY, String(exampleRate));
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
  if (playingExampleId) {
    document.dispatchEvent(new CustomEvent('copilot-example-control', { detail: { id: playingExampleId, action: 'rate', rate: exampleRate } }));
  }
  refreshExampleTransport();
}

function readExamplePedal() {
  try {
    return localStorage.getItem(PEDAL_KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Avec ou sans la pédale : retenu, appliqué à l'exemple qui joue (main.js), cartes à jour. */
function setExamplePedal(on) {
  examplePedal = Boolean(on);
  try {
    localStorage.setItem(PEDAL_KEY, examplePedal ? 'on' : 'off');
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
  if (playingExampleId) {
    document.dispatchEvent(new CustomEvent('copilot-example-control', { detail: { id: playingExampleId, action: 'pedal', on: examplePedal } }));
  }
  refreshExampleCards();
}

/**
 * Carte « Écouter l'exemple » : titre (accords), style, et ce que fait chaque
 * main pour chaque accord (quatre accords au plus), sous l'explication.
 */
function tutorialReplaySummary(example) {
  const pedal = example.subtitle?.match(/avec sa pédale|pédale à chaque accord|sans pédale/)?.[0];
  return `${example.events.filter((event) => event.type === 'noteOn').length} notes · ${clock(exampleSeconds(example))}`
    + (pedal ? ` · ${pedal}` : '');
}

function renderExampleCard(msg) {
  // Les anciennes cartes retrouvent aussi la comparaison avant leur premier Play.
  if (msg.toolResult.playingAdvice && !msg.toolResult.example?.comparison) {
    const refreshed = refreshPlayingResult(msg.toolResult);
    if (refreshed) msg.toolResult = refreshed;
  }
  const example = msg.toolResult.example;
  const id = exampleIdOf(msg);
  if (currentMode === 'tutorial' && !example.tutorialPath) example.tutorialPath = currentTutorialPath;
  const linked = currentMode === 'tutorial' && videoTimeAt(example, 0) !== null;
  if (linked) queueMicrotask(() => document.dispatchEvent(new CustomEvent('pedagogie-replay-available', { detail: { id, example, path: currentTutorialPath } })));
  const playing = playingExampleId === id;
  const card = el('div', { className: `tr-chat-demos copilot-example${playing ? ' is-playing' : ''}`, 'data-example-id': id, 'data-tutorial-replay': linked ? 'true' : 'false' });
  const button = el('button', {
    className: 'copilot-example-play',
    type: 'button',
    'aria-pressed': playing ? 'true' : 'false',
    onClick: () => {
      toggleExample(msg);
    },
  });
  button.innerHTML = playing ? ICON_STOP : ICON_PLAY;
  button.appendChild(el('span', { text: playing ? 'Arrêter' : 'Écouter l\'exemple' }));
  card.appendChild(el('div', { className: 'copilot-example-buttons' }, [button]));
  const subtitle = exampleSubtitle(example, { pedal: examplePedal });
  const text = el('div', { className: 'copilot-example-text' }, [
    el('strong', { text: example.title || 'Exemple' }),
    subtitle ? el('small', { text: subtitle }) : null,
  ]);
  if (linked) text.appendChild(el('small', { className: 'copilot-example-replay-meta', text: tutorialReplaySummary(example) }));
  // [Claude] — 2026-10-03 — Ce que fait le prof, appliqué à une progression : toutes ses
  // notes sont déjà écrites dans la réponse, accord par accord ; la carte ne les répète pas.
  const hands = example.kind === 'tutorial-transfer' ? []
    : (example.chords || []).slice(0, 4).filter((c) => c.leftHand?.length || c.rightHand?.length);
  if (hands.length) {
    const list = el('ul', { className: 'copilot-example-hands' });
    for (const c of hands) {
      const parts = [];
      if (c.leftHand?.length) parts.push(`main gauche ${c.leftHand.map(frenchNote).join(' ')}`);
      if (c.rightHand?.length) parts.push(`main droite ${c.rightHand.map(frenchNote).join(' ')}`);
      // [Claude] — 2026-11-13 — Mesure reprise d'un pianiste relevé : la vidéo et le moment.
      if (c.from) parts.push(c.from);
      list.appendChild(el('li', {}, [el('b', { text: c.name }), document.createTextNode(` — ${parts.join(' · ')}`)]));
    }
    text.appendChild(list);
  }
  card.appendChild(text);
  let pedalToggle = null;
  // Une ancienne carte conserve ses événements jusqu'au premier choix explicite.
  const tutorial = readCopilotContext('tutorial');
  const replay = example.pedalReplay || (example.kind === 'tutorial' && example.tutorialPath === tutorial?.path ? {
    notes: tutorial.noteEvents, start: example.tutorialStart, end: example.tutorialEnd,
    hand: example.tutorialHand || (/main gauche/.test(example.subtitle) ? 'lh' : /main droite/.test(example.subtitle) ? 'rh' : null),
    semitones: example.tutorialTranspose || 0,
    title: example.title, pedals: tutorial.pedals, speech: tutorial.activity || [], tutorialPath: tutorial.path,
  } : null);
  if (!replay && example.kind === 'tutorial' && example.tutorialPath) {
    loadTutorialLibrary().then((items) => {
      const source = items.find((item) => item.path === example.tutorialPath);
      if (!source?.notes.length || !card.isConnected) return;
      example.pedalReplay = {
        notes: source.notes, start: example.tutorialStart, end: example.tutorialEnd,
        hand: example.tutorialHand || (/main gauche/.test(example.subtitle) ? 'lh' : /main droite/.test(example.subtitle) ? 'rh' : null),
        semitones: example.tutorialTranspose || 0, title: example.title,
        pedals: source.pedals, speech: [], tutorialPath: source.path,
      };
      card.replaceWith(renderExampleCard(msg));
    }).catch(() => {});
  }
  if (replay?.tutorialPath && replay.notes?.length) {
    // [Claude] — 2026-11-24 — Narcisse : un seul bouton « Pédale », allumé ou éteint, comme avant
    // (pas deux étiquettes). Allumé = la pédale du pianiste si elle est mesurée, sinon une par accord.
    const onChoice = replay.pedals?.length ? 'pianist' : 'chord';
    example.pedalChoice ??= tutorialPedalChoice(replay.tutorialPath, replay.pedals);
    example.togglePedalReplay = () => {
      const choice = example.pedalChoice === 'none' ? onChoice : 'none';
      const rebuilt = passageExample(replay.notes, { ...replay, pedalChoice: choice });
      if (!rebuilt) return;
      const active = playingExampleId === id;
      const position = exampleProgress?.id === id ? exampleProgress.position : 0;
      const paused = examplePaused;
      writePedalChoice(replay.tutorialPath, choice);
      // Garder l'identité de l'objet pour les liens vidéo et les exports de cette carte.
      Object.assign(example, rebuilt, { pedalChoice: choice });
      examplesById.set(id, example);
      const small = text.querySelector('small');
      if (small) small.textContent = exampleSubtitle(example);
      const meta = text.querySelector('.copilot-example-replay-meta');
      if (meta) meta.textContent = tutorialReplaySummary(example);
      const box = card.querySelector('.copilot-example-transport');
      if (box) delete box.dataset.builtFor;
      if (active) document.dispatchEvent(new CustomEvent('copilot-play-example', {
        detail: { id, example, pedal: true, rate: exampleRate, position, paused },
      }));
      refreshExampleCards();
      card.querySelectorAll('[data-action="pedal"]').forEach((b) => b.setAttribute('aria-pressed', String(choice !== 'none')));
    };
    // [Claude] — 2026-11-24 — Narcisse : régler la pédale AVANT de lancer. Le bouton vit sur la carte,
    // visible tout le temps (le lecteur, lui, n'apparaît qu'à l'écoute).
    pedalToggle = el('button', {
      type: 'button', className: 'copilot-card-toggle copilot-card-pedal-btn', 'data-action': 'pedal', text: 'Pédale',
      'aria-pressed': String(example.pedalChoice !== 'none'),
      title: 'Pédale du rejeu (retenue pour cette vidéo). Cliquer pour l\'allumer ou l\'éteindre.',
      onClick: () => example.togglePedalReplay(),
    });
  }
  // [Claude] — 2026-10-03 — La barre de lecture, sous l'exemple qui joue (ou en pause).
  examplesById.set(id, example);
  const transport = el('div', { className: 'copilot-example-transport' });
  transport.hidden = !playing;
  card.appendChild(transport);
  if (playing) updateTransport(transport, example, id);
  // [Claude] — 2026-11-27 — Narcisse : « Lier la vidéo au Copilote » était trop long et mal aligné avec sa case.
  // Deux interrupteurs courts, côte à côte en bas à droite de la carte, avec un témoin lumineux : « Vidéo »
  // (seulement dans Pédagogie IA, là où il y a une vidéo) et « Pédale ».
  let videoToggle = null;
  if (currentMode === 'tutorial' && els.messages?.closest?.('#pedagogie-copilot-panel')) {
    const reason = replayLinkReason(example, currentTutorialPath);
    videoToggle = el('button', {
      type: 'button', className: 'copilot-card-toggle copilot-card-video-btn', 'data-action': 'video-link', text: 'Vidéo',
      'aria-pressed': String(replayIsLinked(id)),
      'aria-label': 'Lier la vidéo au Copilote',
      title: reason || (example.tutorialTranspose
        ? 'L’image originale suit le rejeu transposé. Le clavier et le son du Copilote suivent la tonalité d’arrivée.'
        : 'Lier la vidéo au Copilote : lancer l\'un lance l\'autre, la vidéo suit le rejeu (on entend le Copilote).'),
      onClick: () => {
        if (reason) return;
        document.dispatchEvent(new CustomEvent('pedagogie-replay-link', {
          detail: { id, example, path: currentTutorialPath, linked: !replayIsLinked(id) },
        }));
        videoToggle.setAttribute('aria-pressed', String(replayIsLinked(id)));
      },
    });
    if (reason) videoToggle.setAttribute('aria-disabled', 'true');
  }
  if (videoToggle || pedalToggle) {
    card.appendChild(el('div', { className: 'copilot-card-toggles' }, [videoToggle, pedalToggle].filter(Boolean)));
  }
  // [Claude] — 2026-10-03 — Lot 6 : l'exemple se travaille ensuite dans Exercices.
  const exportRow = renderExampleExport(example, id);
  if (exportRow) card.appendChild(exportRow);
  return card;
}

/**
 * [Claude] — 2026-10-03 — La barre de lecture de l'exemple (Narcisse : « revenir en arrière
 * manuellement quand le copilote joue, un peu comme sur un lecteur […] pour revoir un passage
 * et demander des explications supplémentaires »). Pause / Reprendre, « ⟲ 5 s », le curseur
 * (les moments où le prof parle y sont marqués), la phrase pendant une de ses pauses, et
 * l'instant de la vidéo avec « Voir dans la vidéo ». Le lecteur est celui de main.js
 * (évènement « copilot-example-control »).
 */
function buildTransport(box, example, id) {
  box.textContent = '';
  box.dataset.builtFor = id;
  const control = (action, extra = {}) => document.dispatchEvent(new CustomEvent('copilot-example-control', { detail: { id, action, ...extra } }));
  const duration = exampleSeconds(example);
  const toggle = el('button', {
    type: 'button',
    className: 'copilot-transport-btn',
    'data-action': 'toggle',
    onClick: () => control(examplePaused ? 'resume' : 'pause'),
  });
  const back = el('button', {
    type: 'button',
    className: 'copilot-transport-btn',
    'data-action': 'back',
    title: `Revenir ${BACK_SECONDS} secondes en arrière`,
    'aria-label': `Revenir ${BACK_SECONDS} secondes en arrière`,
    onClick: () => control('back', { seconds: BACK_SECONDS }),
  });
  back.innerHTML = ICON_BACK;
  back.appendChild(el('span', { text: `${BACK_SECONDS} s` }));
  // La piste : ce qui est joué, et les moments où le prof parle (ou s'arrête), à leur place.
  const track = el('div', { className: 'copilot-transport-track', 'aria-hidden': 'true' }, [
    el('div', { className: 'copilot-transport-fill' }),
  ]);
  for (const m of markerSpans(example, duration)) {
    track.appendChild(el('span', { className: `copilot-transport-mark is-${m.kind}`, style: `left: ${m.left}%; width: ${m.width}%`, title: m.title }));
  }
  const time = el('span', { className: 'copilot-transport-time' });
  const range = el('input', {
    type: 'range',
    className: 'copilot-transport-range',
    min: '0',
    max: String(Math.max(0.1, Math.round(duration * 10) / 10)),
    step: '0.1',
    value: '0',
    'aria-label': 'Position dans l\'exemple',
  });
  // Pendant qu'on tire le curseur, la position reçue ne le déplace pas.
  const release = () => setTimeout(() => { delete range.dataset.dragging; }, 300);
  // [Claude] — 2026-10-04 — Tiré à la souris, le curseur fait suivre le clavier en direct
  // (Narcisse : « si je redescends avec le curseur à 24, 23 ou 20 secondes, il faudrait que le
  // jeu en bas rembobine aussi »). Le son se tait pendant qu'on tire ; au lâcher, la lecture
  // reprend si elle jouait. Au clavier (flèches), chaque pas va à l'instant.
  const endScrub = () => {
    window.removeEventListener('pointerup', endScrub, true);
    window.removeEventListener('pointercancel', endScrub, true);
    if (range.dataset.scrubbing === '1') {
      delete range.dataset.scrubbing;
      control('scrub-end', { seconds: Number(range.value) });
    }
    release();
  };
  // Lâché n'importe où, même hors du curseur : c'est la fin du geste.
  range.addEventListener('pointerdown', () => {
    range.dataset.dragging = '1';
    window.addEventListener('pointerup', endScrub, true);
    window.addEventListener('pointercancel', endScrub, true);
  });
  range.addEventListener('input', () => {
    time.textContent = timeLabel(Number(range.value), duration);
    if (range.dataset.dragging !== '1') return;
    range.dataset.scrubbing = '1';
    control('scrub', { seconds: Number(range.value) });
  });
  range.addEventListener('change', () => {
    if (range.dataset.scrubbing === '1') endScrub();
    // Lâché à la souris : la fin du geste a déjà placé la lecture.
    else if (range.dataset.dragging !== '1') control('seek', { seconds: Number(range.value) });
  });
  // [Claude] — 2026-10-04 — La vitesse de l'exemple, de 0,25× à 2× (retenue pour les suivants) :
  // un bouton « 0,75× ▾ » et son panneau (vitesses courantes, curseur fin, − / +).
  const rate = createSpeedMenu({
    value: exampleRate,
    name: 'Vitesse de l\'exemple',
    hint: 'Retenue pour les exemples suivants.',
    onChange: (value) => setExampleRate(value),
  });
  const row = el('div', { className: 'copilot-transport-row' }, [
    toggle,
    back,
    el('div', { className: 'copilot-transport-bar' }, [track, range]),
    time,
  ]);
  // [Claude] — 2026-10-04 — Les réglages de l'écoute (la vitesse, la pédale) vont sur la ligne du
  // dessous, à droite : la première ligne laisse sa place au curseur, même dans un Copilote
  // étroit (à 1280 px de large, « Pédale » sortait de la carte).
  const settings = el('div', { className: 'copilot-transport-settings' }, [
    el('span', { className: 'copilot-transport-rate-label' }, [el('span', { text: 'Vitesse' }), rate]),
  ]);
  // [Claude] — 2026-10-04 — La pédale, à enlever pour bien entendre les doigts (seulement pour
  // un exemple qui en a une) ; le choix est retenu pour les exemples suivants.
  // Rejeu d'un tuto : le bouton est déjà sur la carte (réglable avant l'écoute), pas en double ici.
  if (!example.togglePedalReplay && hasPedalEvents(example)) {
    settings.appendChild(el('button', {
      type: 'button',
      className: 'copilot-transport-btn copilot-transport-pedal',
      'data-action': 'pedal',
      text: 'Pédale',
      onClick: () => (example.togglePedalReplay ? example.togglePedalReplay() : setExamplePedal(!examplePedal)),
    }));
  }
  box.appendChild(row);
  const note = el('p', { className: 'copilot-transport-note', 'aria-live': 'polite' });
  note.hidden = true;
  box.appendChild(note);
  const foot = el('div', { className: 'copilot-transport-foot' });
  // Un passage de la vidéo : l'instant correspondant, et y aller (la lecture se met en pause).
  if (videoTimeAt(example, 0) !== null) {
    foot.appendChild(el('p', { className: 'copilot-transport-video' }, [
      el('span', { className: 'copilot-transport-video-time' }),
      el('button', {
        type: 'button',
        className: 'copilot-example-link',
        text: 'Voir dans la vidéo',
        title: 'Met l\'exemple en pause et place la vidéo du pianiste à cet instant',
        onClick: () => {
          const seconds = videoTimeAt(example, exampleProgress?.id === id ? exampleProgress.position : 0);
          if (!examplePaused) control('pause');
          if (Number.isFinite(seconds)) document.dispatchEvent(new CustomEvent('pedagogie-seek', { detail: { seconds } }));
        },
      }),
    ]));
  }
  foot.appendChild(settings);
  box.appendChild(foot);
}

/** Met la barre à jour : bouton Pause / Reprendre, curseur, temps, phrase, instant de la vidéo. */
function updateTransport(box, example, id) {
  if (box.dataset.builtFor !== id) buildTransport(box, example, id);
  const progress = exampleProgress?.id === id ? exampleProgress : null;
  const duration = progress?.duration || exampleSeconds(example);
  const position = Math.min(duration, progress?.position || 0);
  const toggle = box.querySelector('[data-action="toggle"]');
  if (toggle && toggle.dataset.paused !== String(examplePaused)) {
    toggle.dataset.paused = String(examplePaused);
    toggle.innerHTML = examplePaused ? ICON_PLAY : ICON_PAUSE;
    toggle.appendChild(el('span', { text: examplePaused ? 'Reprendre' : 'Pause' }));
    toggle.setAttribute('aria-label', examplePaused ? 'Reprendre la lecture' : 'Mettre en pause');
  }
  const rateMenu = box.querySelector('.speed-menu');
  if (rateMenu && rateMenu.dataset.value !== String(exampleRate)) setSpeedMenuValue(rateMenu, exampleRate);
  const pedal = box.querySelector('[data-action="pedal"]');
  // Rejeu d'un tuto : l'état vient du choix retenu pour ce tuto, pas du réglage général.
  const shown = example;
  const pedalOn = shown?.togglePedalReplay ? shown.pedalChoice !== 'none' : examplePedal;
  if (pedal && pedal.getAttribute('aria-pressed') !== String(pedalOn)) {
    pedal.setAttribute('aria-pressed', String(pedalOn));
    pedal.title = pedalOn
      ? 'Avec la pédale. Cliquer pour l\'enlever : chaque note s\'arrêtera quand le doigt se lève.'
      : 'Sans la pédale : chaque note s\'arrête quand le doigt se lève. Cliquer pour la remettre.';
  }
  const range = box.querySelector('.copilot-transport-range');
  const dragging = range?.dataset.dragging === '1';
  if (range && !dragging) {
    range.value = String(Math.round(position * 10) / 10);
    range.setAttribute('aria-valuetext', timeLabel(position, duration).replace(' / ', ' sur '));
  }
  const fill = box.querySelector('.copilot-transport-fill');
  if (fill) fill.style.width = `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`;
  const time = box.querySelector('.copilot-transport-time');
  if (time && !dragging) time.textContent = timeLabel(position, duration);
  const note = box.querySelector('.copilot-transport-note');
  if (note) {
    const text = markerNote(markerAt(example, position, { after: 2.5 }));
    if (note.textContent !== text) note.textContent = text;
    const appearing = note.hidden && Boolean(text);
    note.hidden = !text;
    if (appearing) keepVisible(box);
  }
  const videoTime = box.querySelector('.copilot-transport-video-time');
  if (videoTime) {
    const seconds = videoTimeAt(example, position);
    videoTime.textContent = Number.isFinite(seconds) ? `Dans la vidéo : ${clock(seconds)} · ` : '';
  }
}

/** La barre de l'exemple qui joue suit sa position (sans redessiner la conversation). */
function refreshExampleTransport() {
  if (!els.messages || !playingExampleId) return;
  const card = [...els.messages.querySelectorAll('.copilot-example')].find((c) => c.dataset.exampleId === playingExampleId);
  const box = card?.querySelector('.copilot-example-transport');
  const example = examplesById.get(playingExampleId);
  if (!box || !example) return;
  const appearing = box.hidden;
  box.hidden = false;
  card.classList.toggle('is-paused', examplePaused);
  updateTransport(box, example, playingExampleId);
  // La barre vient d'apparaître sous la carte : elle reste visible dans la conversation.
  if (appearing) keepVisible(box);
}

/**
 * Un élément de la carte qui joue dépasse en bas de la conversation : elle défile juste ce
 * qu'il faut. Une conversation qu'on relit plus haut (carte hors de vue) n'est pas ramenée.
 */
function keepVisible(node) {
  const list = els.messages;
  if (!node || !list || list.scrollHeight <= list.clientHeight) return;
  const box = node.getBoundingClientRect();
  const view = list.getBoundingClientRect();
  if (box.top < view.bottom && box.bottom > view.bottom) list.scrollTop += box.bottom - view.bottom + 8;
}

// Ce qui a déjà été envoyé dans Exercices, par exemple (les messages sont souvent redessinés).
const exportedExamples = new Map();

/**
 * [Claude] — 2026-10-03 — Pédagogie IA, lot 6 : « Ajouter à Ma grille » (les accords de
 * l'exemple, en grille Perso) et « Ajouter aux Favoris » (ses voicings exacts), envoyés
 * à Exercices (main.js) par évènement. null : rien à envoyer (une note, un lick seul).
 */
// Provenance d'un exemple calculé par l'application pour un accord, une progression ou une gamme
// que le pianiste a nommé (copilot-client.js). Ce n'est pas une proposition sur son jeu.
const NAMED_EXAMPLE = 'exemple nommé';
// [Claude] — 2026-11-12 — Contenus de la bibliothèque demandés à l'écoute : une étude écrite des
// Exercices (le Lick 3 joué tel qu'écrit) et une combinaison d'exercices et de tutoriels. Ils
// n'avaient pas de carte : depuis le 05/11, seuls le jeu du pianiste, un passage de vidéo et un
// exemple nommé en avaient une, et l'écoute préparée restait invisible.
const LIBRARY_EXAMPLES = ['étude écrite', 'bibliothèque'];
const LISTENED_SOURCES = ['passage vidéo', NAMED_EXAMPLE, ...LIBRARY_EXAMPLES];

function renderExampleExport(example, id) {
  // Narcisse (05/11) a rejeté les boutons « Ma grille » / Favoris sur les exemples de bibliothèque.
  if (example?.source?.kind === NAMED_EXAMPLE || LIBRARY_EXAMPLES.includes(example?.source?.kind)) return null;
  const tutorial = example.kind === 'tutorial-transfer';
  const grid = gridFromExample(example, { prefix: tutorial ? 'Tuto' : 'Copilote' });
  const favorites = favoritesFromExample(example, { technique: tutorial ? 'Voicing du pianiste' : '' });
  if (!grid && !favorites.length) return null;
  const done = exportedExamples.get(id) || {};
  const row = el('div', { className: 'copilot-example-export' });
  const remember = (patch) => {
    exportedExamples.set(id, { ...exportedExamples.get(id), ...patch });
    row.replaceWith(renderExampleExport(example, id));
  };
  if (grid && done.grid) {
    row.appendChild(el('span', { className: 'copilot-example-done', text: 'Dans Ma grille (Exercices › Perso) ✓' }));
    row.appendChild(el('button', {
      type: 'button',
      className: 'copilot-example-link',
      text: 'Ouvrir dans Exercices',
      onClick: () => document.dispatchEvent(new CustomEvent('exercise-open-grid', { detail: { id: done.grid.id } })),
    }));
  } else if (grid) {
    row.appendChild(el('button', {
      type: 'button',
      className: 'copilot-example-action',
      text: 'Ajouter à Ma grille',
      title: `Enregistre « ${grid.name} » dans Exercices › Perso`,
      onClick: () => document.dispatchEvent(new CustomEvent('exercise-save-grid', {
        detail: { ...grid, done: (result) => { if (result?.ok) remember({ grid: result }); } },
      })),
    }));
  }
  if (favorites.length && done.favorites) {
    const { added, already } = done.favorites;
    const text = added === 0 ? 'Déjà dans tes Favoris ✓'
      : `${added} voicing${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''} aux Favoris (Exercices › Accord cible) ✓${already ? `, ${already} y étai${already > 1 ? 'ent' : 't'} déjà` : ''}`;
    row.appendChild(el('span', { className: 'copilot-example-done', text }));
  } else if (favorites.length) {
    const count = favorites.length;
    row.appendChild(el('button', {
      type: 'button',
      className: 'copilot-example-action',
      text: count === 1 ? 'Ajouter ce voicing aux Favoris' : `Ajouter ${tutorial ? 'ses' : 'ces'} ${count} voicings aux Favoris`,
      title: 'Chaque voicing exact (mains, notes) devient un favori de l\'Accord cible',
      onClick: () => document.dispatchEvent(new CustomEvent('exercise-add-favorites', {
        detail: { favorites, done: (result) => { if (result?.ok) remember({ favorites: result }); } },
      })),
    }));
  }
  return row;
}

/** Lecture / arrêt de l'exemple d'un message (même lecteur que les démos, voir main.js). */
function toggleExample(msg) {
  const id = exampleIdOf(msg);
  if (playingExampleId === id) {
    document.dispatchEvent(new CustomEvent('copilot-stop-example'));
    return;
  }
  const updated = refreshPlayingResult(msg.toolResult);
  if (!updated) {
    notify({ title: 'Ce passage doit être recalculé', message: 'Demande un autre accord de passage.', tone: 'info' });
    return;
  }
  msg.toolResult = updated;
  const example = updated.example;
  examplesById.set(id, example);
  document.dispatchEvent(new CustomEvent('copilot-play-example', {
    detail: { id, example, pedal: example.pedalReplay || example.togglePedalReplay ? true : examplePedal, rate: exampleRate,
      path: currentMode === 'tutorial' ? currentTutorialPath : null },
  }));
}

/** Met à jour le bouton de la carte qui joue (ou vient de s'arrêter), sans tout redessiner. */
function refreshExampleCards() {
  refreshTakePlayers(els.root?.ownerDocument, playingExampleId, exampleProgress, examplePaused);
  if (!els.messages) return;
  els.messages.querySelectorAll('.copilot-example').forEach((card) => {
    const playing = card.dataset.exampleId === playingExampleId;
    card.classList.toggle('is-playing', playing);
    card.classList.toggle('is-paused', playing && examplePaused);
    // [Claude] — 2026-10-04 — Le sous-titre dit « sans pédale » quand on l'a enlevée.
    const small = card.querySelector('.copilot-example-text > small');
    const example = examplesById.get(card.dataset.exampleId);
    if (small && example && !(card.dataset.tutorialReplay === 'true' && card.closest('#pedagogie-copilot-panel'))) {
      const subtitle = exampleSubtitle(example, { pedal: examplePedal });
      if (small.textContent !== subtitle) small.textContent = subtitle;
    }
    // [Claude] — 2026-10-03 — La barre de lecture n'est montrée que sous l'exemple qui joue.
    const transport = card.querySelector('.copilot-example-transport');
    if (transport && !playing && !transport.hidden) {
      transport.hidden = true;
      transport.textContent = '';
      delete transport.dataset.builtFor;
    }
    const button = card.querySelector('.copilot-example-play');
    if (!button) return;
    button.setAttribute('aria-pressed', playing ? 'true' : 'false');
    button.innerHTML = playing ? ICON_STOP : ICON_PLAY;
    button.setAttribute('aria-pressed', String(playing));
    button.appendChild(el('span', { text: playing ? 'Arrêter' : card.dataset.playLabel || 'Écouter l\'exemple' }));
  });
  refreshExampleTransport();
  refreshProposalChordGrids(els.messages,playingExampleId,exampleProgress);
}

const ICON_HEADPHONES = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2zM3 15a2 2 0 0 0 2 2h1v-5H5a2 2 0 0 0-2 2z"/></svg>';
const REVIEW_LISTENING_HINT = 'J\'écoute ton jeu… joue, puis clique sur Stop.';
const REVIEW_NOTHING_HINT = 'Rien entendu : clique, joue au clavier, puis clique sur Stop.';

/**
 * [Claude] — 2026-09-26 — Libellé du bouton « Qu'en penses-tu ? » : au repos, ou
 * pendant l'écoute (« Stop · 0:12 »).
 * @param {{capturing?: boolean, seconds?: number}} state
 * @returns {{label: string, pressed: boolean, hint: string}}
 */
export function reviewButtonState({ capturing = false, seconds = 0 } = {}) {
  if (!capturing) return { label: 'Qu\'en penses-tu ?', pressed: false, hint: '' };
  const s = Math.max(0, Math.floor(seconds || 0));
  return { label: `Stop · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, pressed: true, hint: REVIEW_LISTENING_HINT };
}

function renderReviewButton(hint = null) {
  if (!els.reviewBtn) return;
  const capturing = liveTake.isCapturing();
  const state = reviewButtonState({ capturing, seconds: capturing ? (Date.now() - reviewStartedAt) / 1000 : 0 });
  els.reviewBtn.classList.toggle('is-listening', capturing);
  els.reviewBtn.setAttribute('aria-pressed', String(state.pressed));
  els.reviewBtn.innerHTML = capturing ? '<i class="copilot-review-dot" aria-hidden="true"></i>' : ICON_HEADPHONES;
  els.reviewBtn.appendChild(el('span', { text: state.label }));
  if (els.reviewHint) els.reviewHint.textContent = hint ?? state.hint;
  if (currentMode === 'tutorial') document.dispatchEvent(new CustomEvent('pedagogie-review-state', {
    detail: { path: currentTutorialPath, label: state.label, pressed: state.pressed, hint: hint ?? state.hint },
  }));
}

/**
 * [Claude] — 2026-09-26 — « Qu'en penses-tu ? » (dans la case du Copilote, à la place
 * de « IA connectée ») : premier clic, le Copilote écoute ; second clic (Stop), ce
 * qui a été joué entre les deux reste dans le brouillon. Narcisse : un essai raté juste avant
 * se mêlait à l'essai réussi quand le passage était « depuis la dernière pause ».
 * @returns {Promise<object|null>} la prise préparée, sans envoi
 */
export async function toggleReviewCapture() {
  if (!liveTake.isCapturing()) {
    dictation?.cancel();
    document.dispatchEvent(new CustomEvent('copilot-stop-example'));
    draftTake = null;
    renderDraftTake();
    liveTake.startCapture();
    reviewStartedAt = Date.now();
    clearInterval(reviewTimer);
    reviewTimer = setInterval(() => {
      if ((Date.now() - reviewStartedAt) / 1000 >= REVIEW_MAX_SECONDS) toggleReviewCapture();
      else renderReviewButton();
    }, 1000);
    renderReviewButton();
    return null;
  }
  clearInterval(reviewTimer);
  reviewTimer = null;
  const passage = liveTake.stopCapture();
  if (!passage) {
    renderReviewButton(REVIEW_NOTHING_HINT);
    return null;
  }
  renderReviewButton();
  draftTake = { ...passage, id: `take-${Date.now()}-${++takeSequence}` };
  renderDraftTake();
  return passage;
}

function clearDraftTake() {
  document.dispatchEvent(new CustomEvent('copilot-stop-example'));
  draftTake = null;
  renderDraftTake();
  renderReviewButton();
}

function renderDraftTake() {
  if (!els.takeDraft) return;
  els.takeDraft.replaceChildren();
  els.takeDraft.hidden = !draftTake;
  if (!draftTake) return;
  els.takeDraft.append(createTakePlayer(draftTake, {
    id: draftTake.id,
    onDelete: clearDraftTake,
    onRedo: () => { clearDraftTake(); toggleReviewCapture(); },
  }));
}

function resetComposer() {
  clearInterval(reviewTimer);
  reviewTimer = null;
  liveTake.clear();
  dictation?.cancel();
  const status = document.getElementById('copilot-dictation-status');
  if (status) { status.hidden = true; status.textContent = ''; delete status.dataset.error; }
  clearDraftTake();
  if (els.input) { els.input.value = ''; autoGrowInput(); }
}

/** Avant de quitter l'échange affiché : ce qui est écrit et la prise non envoyée restent avec lui. */
function stashDraft() {
  if (!keeper.current()) return;
  keeper.setDraft(els.input ? els.input.value : '');
  keeper.setDraftTake(draftTake);
}

function publishAttachments(entry) {
  document.dispatchEvent(new CustomEvent('copilot-attachments-change', {
    detail: { conversationId: entry.id, attachments: structuredClone(entry.attachments) },
  }));
}

/** Pièces jointes encore dans le champ (pas encore parties avec un message). */
function unsentAttachments(entry) {
  return (entry?.attachments || []).filter((a) => !a.sentWith && !String(a.id || '').startsWith('legacy:'));
}

export function getConversationAttachments() {
  return structuredClone(keeper.current()?.attachments || []);
}

function changeAttachments(change, conversationId) {
  return inOrder(async () => {
    const entry = conversationId ? await keeper.find(conversationId) : keeper.current();
    if (!entry || entry.deleted) return false;
    const attachments = change(entry);
    if (attachments === entry.attachments) return false;
    entry.attachments = structuredClone(attachments);
    entry.touched = true;
    entry.pinned = true;
    if (entry === keeper.current()) {
      syncConversationSource(entry);
      refreshConversationView();
    }
    const saving = keeper.save(entry);
    publishAttachments(entry);
    return saving;
  });
}

export function addConversationAttachment(attachment, conversationId) {
  if (!attachment) return Promise.resolve(false);
  const item = { id: crypto.randomUUID(), addedAt: new Date().toISOString(), ...attachment };
  return changeAttachments((entry) => addAttachment(entry, item), conversationId);
}

export function updateConversationAttachment(id, patch, conversationId) {
  return changeAttachments((entry) => updateAttachment(entry, id, patch), conversationId);
}

export function removeConversationAttachment(id, conversationId) {
  return changeAttachments((entry) => removeAttachment(entry, id), conversationId);
}

function syncConversationSource(entry) {
  const source = entry.attachments.some((attachment) => matchesAttachmentSource(attachment, entry.source)) ? entry.source : autonomousSource();
  currentMode = source.kind;
  currentTutorialPath = source.kind === 'tutorial' ? source.key : null;
  currentSessionId = source.kind === 'session' ? source.key : null;
  adoptLiveContext();
  currentExerciseTitle = source.kind === 'exercise' ? source.key.slice('exercice:'.length) : null;
  if (source.kind !== 'exercise') currentExerciseId = null;
  if (offeredSource && sameSource(offeredSource, source)) offeredSource = null;
}

/** La source d'une nouvelle conversation, avec ce qu'on sait d'elle (nom et empreinte d'une session). */
function sourceWithDetails(key) {
  const source = sourceFromKey(key);
  if (source.kind === 'session' && liveSession?.sessionId === source.key) {
    return { ...source, label: `Session : ${liveSession.name || source.key}`, fingerprint: sessionFingerprint(liveSession) };
  }
  return source;
}

/**
 * Met à l'écran l'échange tenu par le gardien : les variables d'état en sont le reflet, la case
 * retrouve SON brouillon et sa prise non envoyée. À appeler après stashDraft() et le changement.
 */
function adoptConversation(entry) {
  if (!entry) return;
  messages = entry.messages;
  currentConversationId = entry.id;
  lastTake = entry.lastTake || null;
  syncConversationSource(entry);
  resetComposer();
  if (els.input) { els.input.value = keeper.draft(entry); autoGrowInput(); }
  draftTake = keeper.draftTake(entry);
  renderDraftTake();
  renderReviewButton();
  publishAttachments(entry);
}

/** Les tutoriels et leurs analyses locales restent accessibles sans clé d'IA. */
function refreshConversationView() {
  updateHeaderForMode();
  refreshComposerForMode();
  renderContextOffer();
  const entry = keeper.current();
  const localTutorial = availableTutorialPath
    || entry?.attachments?.some((item) => ['tutorial', 'youtube'].includes(item.kind))
    || entry?.messages?.some((msg) => msg.toolResult?.coverAnalysis);
  if (!hasAIKey() && !localTutorial) { showNoKeyState(); return false; }
  showChatArea();
  renderMessages();
  return true;
}

/**
 * Le passage joué est analysé par l'application et part au Copilote avec la
 * question tapée (n'importe laquelle), ou « Qu'en penses-tu de ce que je viens de
 * jouer ? ». En mode exercice (« Demander au Copilote »), le jeu est comparé aux
 * accords de l'exercice, sans qu'il faille les taper.
 * @param {{events: object[], duration: number, noteCount: number}} passage
 */
export async function reviewPassage(passage, { question = '' } = {}) {
  if (!passage?.events?.length || !els.input) return null;
  if (turnBusy) return null;
  const asked = String(question || els.input.value || '').trim();
  const exercise = currentMode === 'exercise' ? readCopilotContext('exercise') : null;
  const review = reviewTake(passage.events, { question: asked, expect: exercise ? { ...exercise.expect, label: exercise.title } : null });
  if (!review) return null;
  document.dispatchEvent(new CustomEvent('copilot-stop-example'));
  els.input.value = '';
  autoGrowInput();
  const defaultQuestion = exercise ? `Qu'en penses-tu de ce que je viens de jouer sur l'exercice (${exercise.title}) ?` : DEFAULT_REVIEW_QUESTION;
  draftTake = null;
  renderDraftTake();
  await runCopilotTurn(asked || defaultQuestion, { review: true, take: { ...passage, lines: review.contextLines, key: review.key?.confidence >= .6 ? review.key.label : null } });
  return review;
}

/** L'aperçu de la colonne suit la conversation du tutoriel, sans relire le DOM. */
function publishTutorialPreview(received = false) {
  if (currentMode !== 'tutorial' || !currentTutorialPath) return;
  const last = [...messages].reverse().find((message) => message.role === 'assistant' && !message.isTyping);
  const content = last ? splitAnswerNotes(extractTextToolCalls(last.content).content, last.toolResult?.transferText).text : '';
  document.dispatchEvent(new CustomEvent('pedagogie-response-preview', {
    detail: { path: currentTutorialPath, text: tutorialResponsePreview(content), received },
  }));
}

/** Rendu de la liste des messages, dans la structure d'Astra
 * (.tr-chat-message / .tr-message-avatar / .tr-message-content). */
function renderMessages() {
  publishTutorialPreview();
  els.messages.innerHTML = '';
  if (messages.length === 0) {
    els.messages.classList.add('is-empty');
    els.messages.appendChild(renderCopilotWelcome());
    return;
  }
  els.messages.classList.remove('is-empty');
  // [Claude] — 2026-10-04 — « Plus de détails » : sous la dernière réponse seulement (aucune
  // pendant que le Copilote répond à la question suivante).
  const tail = messages[messages.length - 1];
  const lastAnswer = tail?.role === 'assistant' && !tail.isTyping ? tail : null;
  for (const msg of messages) {
    // [Claude] — 2026-09-26 — Un message qu'on ne sait plus afficher (ancien format
    // gardé dans l'historique) s'affiche en texte simple, sans bloquer les autres.
    try {
      renderOneMessage(msg, { last: msg === lastAnswer });
    } catch (err) {
      console.warn('[Copilot] Message affiché en texte simple :', err);
      els.messages.appendChild(el('div', { className: `tr-chat-message copilot-message is-${msg.role === 'user' ? 'user' : 'assistant'}`, text: String(msg.content || '') }));
    }
  }
  // Auto-scroll vers le bas
  els.messages.scrollTop = els.messages.scrollHeight;
}

/**
 * [Claude] — 2026-10-04 — Les notes que l'application écrit sous une réponse (accord par
 * accord, main par main) : repliées (Narcisse : « trop de détails, trop d'inscriptions »).
 */
function renderNotesDetails(text) {
  const body = el('div', { className: 'copilot-notes-body' });
  renderMessageText(body, text);
  return el('details', { className: 'copilot-notes' }, [
    el('summary', { text: 'Les notes, accord par accord' }),
    body,
  ]);
}

/**
 * [Claude] — 2026-10-04 — Le texte d'une réponse et les notes que l'application a écrites
 * dessous (`transferText` : accord par accord, main par main). Les notes sont repliées à
 * l'affichage ; le texte complet reste dans la conversation (les questions de suivi les
 * connaissent). Rien n'est replié si la réponse ne contient pas ces notes, ou rien d'autre.
 * @param {string} content - le texte de la réponse
 * @param {string} [transferText] - les notes écrites par l'application
 * @returns {{text: string, notes: string}} notes : '' si rien à replier
 */
export function splitAnswerNotes(content, transferText) {
  const text = String(content || '');
  const notes = typeof transferText === 'string' ? transferText.trim() : '';
  if (!notes || !text.includes(notes)) return { text, notes: '' };
  const rest = text.replace(notes, '').replace(/\n{3,}/g, '\n\n').trim();
  return rest ? { text: rest, notes } : { text, notes: '' };
}

/** Ce qu'envoie « Plus de détails » (le texte de l'étiquette : ce qui est écrit part). */
export const MORE_DETAILS = 'Plus de détails';
/** Une demande de détail, par l'étiquette ou tapée (« plus de détails. », « Détaille la main gauche »…). */
const MORE_DETAILS_ASKED = /^\s*(?:plus de d[ée]tails?|d[ée]tails?|d[ée]taille[sz]?|explique[sz]?(?:-moi)? plus)\b/i;
/** Le même texte, à la casse et à la ponctuation finale près. */
const sameText = (a, b) => String(a || '').trim().replace(/[\s.!?…]+$/, '').toLowerCase() === String(b || '').trim().replace(/[\s.!?…]+$/, '').toLowerCase();

/**
 * [Claude] — 2026-10-04 — Les étiquettes sous une réponse. Réponses courtes, détail sur
 * demande (choix de Narcisse) : « Plus de détails » sous la dernière réponse seulement (moins
 * d'inscriptions), ni après une erreur ni après une demande de détail ; puis les suggestions
 * du Copilote (sans redire « Plus de détails »).
 * @param {object} msg - la réponse
 * @param {{last?: boolean, asked?: string, source?: 'session'|'passage'|null, takeSource?: object|null}} [options] - réponse, question et jeu réellement disponible
 * @returns {{label: string, message: string}[]}
 */
export function answerActions(msg, { last = false, asked = '', source = null, takeSource = null } = {}) {
  if (!msg || msg.role !== 'assistant' || msg.isTyping || msg.isError || !String(msg.content||'').trim()) return [];
  const suggested=(msg.suggestedActions||[]).filter(a=>a&&String(a.message||a.label||'').trim());
  if(msg.toolResult?.harmonyBrief?.status==='pending')return last?suggested:[];
  const legacy=Boolean(msg.toolResult?.originalTake?.events?.length&&msg.toolResult?.variants?.length&&(msg.toolResult.proposalPolicy!==PROPOSAL_POLICY||msg.toolResult.proposalDiversity!==PROPOSAL_DIVERSITY)&&(!takeSource||samePlayingSource(msg.toolResult.originalTake,takeSource)));
  const upgrade={label:'Écouter les nouvelles propositions',message:'Fais-moi entendre de nouvelles propositions à partir de mon jeu.'};
  if(!last)return legacy?[upgrade,...suggested]:suggested;
  const actions=legacy?[upgrade]:[];
  const detailsAsked=MORE_DETAILS_ASKED.test(String(asked||''));
  const result=msg.toolResult;
  const personal=Boolean(result?.originalTake?.events?.length && (result.example || result.variants?.length));
  const playing=source || (personal || ['session','passage'].includes(result?.example?.source) ? result?.example?.source === 'session' ? 'session' : 'passage' : null);
  if(playing)actions.push({label:playing==='session'?'Rejouer la session':'Rejouer mon jeu',message:playing==='session'?'Rejoue ma session.':'Rejoue mon jeu.'});
  if(personal&&!legacy)actions.push({label:'Réécouter la proposition',message:'Réécouter cette proposition.'});
  if(playing&&melodySource(result?.originalTake||takeSource))actions.push({label:'Préparer l’harmonisation',message:'Reprendre le guidage de cette harmonisation.'});
  if(result?.variants?.some(v=>v.advice?.goal==='accompany'&&v.colorProfile==='ccm'&&!v.development?.length))actions.push({label:'Développer l’accompagnement',message:'Fais-moi entendre une version développée. Développe les préparations et les voix intérieures.'});
  // Les corrections citées dans une réponse deviennent des demandes prêtes à envoyer.
  // Les moments restent ceux du paragraphe concerné, jamais ceux d'un autre conseil.
  if(playing)for(const paragraph of String(msg.content).split(/\n+/)){
    const times=[...paragraph.matchAll(/\b\d{1,2}:\d{2}(?:[,.]\d+)?\b/g)].map(m=>m[0]);
    if(!times.length)continue;
    const text=paragraph.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    if(/plaqu|(?:accords?|attaques?).*(?:ensemble|simultane)|regroup.*attaqu/.test(text))actions.push({label:`Accords ensemble · ${times.join(', ')}`,message:`Plaquer les accords ensemble (moments ${times.join(', ')})`});
    if(/grave/.test(text)&&/aer|ecart|serre/.test(text))actions.push({label:`Aérer le grave · ${times.join(', ')}`,message:`Aérer le grave à ${times.join(', ')}`});
  }
  if(!detailsAsked)actions.push({label:'Détails',message:MORE_DETAILS});
  if(personal)actions.push({label:'Une autre proposition',message:'Propose une autre version de mon jeu.'});
  if(result?.example?.source?.kind==='passage vidéo')actions.push({label:'Transposer ce passage',message:'Transposer ce passage',chooser:'key'});
  // Les suggestions propres au modèle passent avant les compléments d'écoute.
  actions.push(...suggested);
  if(playing){
    if(!personal)actions.push({label:'Écouter une version enrichie',message:'Fais-moi entendre une version enrichie de mon jeu.'});
    const own=playing==='session'?'de ma session':'de mon jeu';
    actions.push({label:'Écouter la main gauche',message:`Rejoue la main gauche ${own}.`},{label:'Écouter la main droite',message:`Rejoue la main droite ${own}.`});
  }
  const seen=new Set();
  return actions.map(action=>({...action,message:String(action.message||action.label).trim()})).filter(action=>{
    const message=action.message;
    if(detailsAsked&&sameText(message,MORE_DETAILS))return false;
    const key=message.replace(/[.!?]+$/,'').toLowerCase();
    if(seen.has(key))return false;
    seen.add(key);return true;
  }).slice(0,8);
}

/** Un message de la conversation (voir renderMessages). */
function renderOneMessage(msg, { last = false } = {}) {
  const isUser = msg.role === 'user';
  const row = el('div', { className: `tr-chat-message copilot-message is-${msg.role} ${msg.role}` });

  if (msg.role === 'system') {
    row.className += ' is-system';
    row.textContent = msg.content;
    els.messages.appendChild(row);
    return;
  }

  const avatar = el('div', { className: 'tr-message-avatar' });
  if (isUser) avatar.textContent = 'V';
  else avatar.innerHTML = ICON_SPARKLE;
  row.appendChild(avatar);

  if (msg.isTyping) {
    row.className += ' is-typing';
    row.appendChild(el('div', {
      className: 'tr-thinking',
      innerHTML: '<i></i><i></i><i></i>',
    }));
    els.messages.appendChild(row);
    return;
  }

  const content = el('div', { className: 'tr-message-content' });
  const author = el('div', { className: 'tr-message-author' }, [
    el('strong', { text: isUser ? 'Vous' : 'Copilot' }),
  ]);
  if (!isUser) author.appendChild(el('span', { text: 'ASSISTANT IA' }));
  content.appendChild(author);
  if (!isUser && msg.toolResult?.coverAnalysis) {
    row.classList.add('has-cover-analysis');
    content.appendChild(coverCard(msg.toolResult.coverAnalysis));
    row.appendChild(content);
    els.messages.appendChild(row);
    return;
  }
  // [Claude] — 2026-10-04 — Les notes écrites par l'application sont repliées sous la réponse.
  // Un appel d'outil que le modèle avait écrit dans une réponse gardée n'est pas montré.
  const { text, notes } = isUser ? { text: msg.content, notes: '' } : splitAnswerNotes(extractTextToolCalls(msg.content).content, msg.toolResult?.transferText);
  const visibleText = !isUser && !String(text || '').trim() && !msg.toolResult?.example
    ? 'Cette réponse enregistrée est vide. Repose ta question pour obtenir une nouvelle réponse.' : text;
  if (isUser && msg.attachmentIds?.length) {
    const known = keeper.current()?.attachments || [];
    const box = el('div', { className: 'copilot-message-attachments' });
    for (const id of msg.attachmentIds) {
      const attachment = known.find((a) => a.id === id);
      if (attachment) box.appendChild(attachmentCard(attachment));
    }
    if (box.childElementCount) content.appendChild(box);
  }
  if (!(isUser && msg.attachmentOnly && msg.attachmentIds?.length)) renderMessageText(content, visibleText);
  if (isUser && msg.take?.events?.length) content.append(createTakePlayer(msg.take, { id: msg.take.id || `take-${msg.timestamp}` }));
  if (isUser) {
    const tools = renderQuestionTools(msg, content);
    if (tools) content.appendChild(tools);
  }
  if (notes) content.appendChild(renderNotesDetails(notes));
  if (msg.isError && msg.freeFallback && msg === messages[messages.length - 1]) {
    const free = msg.freeFallback;
    const button = el('button', { type: 'button', className: 'tr-button copilot-free-fallback', text: `Passer sur ${free.label} (${free.model}, gratuit) et renvoyer` });
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await activateFreeModel(free);
        await regenerateLastAnswer();
      } catch (err) {
        console.warn('[Copilot] Modèle gratuit non activé :', err);
        button.disabled = false;
      }
    });
    content.appendChild(button);
  }

  // [Claude] — 2026-09-24 — L'exemple à écouter vient APRÈS l'explication
  // (Narcisse : « il va directement me le jouer au lieu d'expliquer d'abord »).
  if(msg.toolResult?.harmonyBrief?.status==='pending'){
    if(msg.toolResult.harmonyBriefPreview&&msg.toolResult.originalTake)content.append(createTakePlayer(msg.toolResult.originalTake,{id:`${exampleIdOf(msg)}-brief`,title:'Ta prise à vérifier'}));
    const lines=harmonyBriefLines(msg.toolResult.harmonyBrief);
    if(lines.length){const details=renderNotesDetails(lines.join('\n'));details.querySelector('summary').textContent='Voir tous les changements d’accords';content.append(details);}
  // [Claude] — 2026-12-06 — Un passage du tuto enregistré avant 9b32770 n'a pas de source : il retrouve sa carte
  // d'écoute (avant : les 568 notes d'Amazing Grace en liste brute, vu par Narcisse).
  } else if (msg.toolResult?.example && (isPersonalExample(msg.toolResult) || LISTENED_SOURCES.includes(msg.toolResult.example.source?.kind) || msg.toolResult.example.kind === 'tutorial')) {
    // [Claude] — 2026-11-11 — Un objet musical NOMMÉ et demandé à l'écoute (« fais-moi entendre un
    // Do majeur 7 ») a de nouveau son exemple, clairement distinct d'une proposition sur le jeu.
    if (msg.toolResult.originalTake) content.append(createTakePlayer(msg.toolResult.originalTake, { id: `${exampleIdOf(msg)}-original`, title: 'Ton jeu original' }));
    for(const variant of variantMessages(msg)) content.appendChild(renderExampleCard(variant));
    const grid=renderProposalChordGrid(msg.toolResult,{notation:document.getElementById('notation-select')?.value || 'english',id:exampleIdOf(msg),originalId:`${exampleIdOf(msg)}-original`,variantIds:variantMessages(msg).map(exampleIdOf)});
    if(grid){content.appendChild(grid);refreshProposalChordGrids(content,playingExampleId,exampleProgress);}
    // [Claude] — 2026-11-22 — Plus de partition dans Copilot IA ni Pédagogie IA (Narcisse : « c'est pas très
    // représentatif »). Les modules proposal-score-* restent, sans branchement, pour les Exercices.
  } else if (msg.toolResult?.played?.length) {
    // Anciennes conversations : notes jouées à l'époque, pour mémoire.
    const played = el('div', { className: 'tr-chat-demos copilot-tool-note is-static' });
    const chip = el('span', { className: 'copilot-played-chip' });
    chip.innerHTML = ICON_PIANO;
    chip.appendChild(el('span', { text: 'Notes jouées' }));
    // Jamais une liste interminable : au-delà de 16 notes, leur nombre seulement.
    const heard = msg.toolResult.played;
    chip.appendChild(el('small', { text: heard.length > 16 ? `${heard.length} notes` : heard.map((p) => p.name).join(' · ') }));
    played.appendChild(chip);
    content.appendChild(played);
  }

  // [Claude] — 2026-11-11 — Mémoire automatique (ADR-073) : ce qui vient d'être retenu est dit sous
  // la réponse, avec « Annuler ». Rien n'est mémorisé à l'insu du pianiste.
  for (const notice of msg.toolResult?.memoryNotices || []) content.appendChild(renderMemoryNotice(msg, notice));

  // [Claude] — 2026-10-04 — « Plus de détails » sous la dernière réponse, puis les suggestions.
  const asked = last ? messages[messages.length - 2] : null;
  const source = getSessionContext()?.events?.length ? 'session' : lastTake?.events?.length ? 'passage' : null;
  const actions = answerActions(msg, { last, source, takeSource:lastTake, asked: asked?.role === 'user' ? asked.content : '' });
  if (actions.length) {
    const chips = renderActionChips(actions);
    if (chips) content.appendChild(chips);
  }

  row.appendChild(content);
  els.messages.appendChild(row);
}

// [Claude] — 2026-12-04 — Retravailler une question déjà posée, comme dans ChatGPT ou Claude : le crayon l'ouvre sur
// place, « Envoyer » refait la suite ; l'ancienne reste consultable avec ‹ 1 / 2 ›. Discret, sous la bulle.
const ICON_EDIT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const ICON_PREV = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const ICON_NEXT = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';

function renderQuestionTools(msg, content) {
  const index = messages.indexOf(msg);
  if (index < 0 || msg.take?.events?.length) return null;
  const busy = Boolean(keeper.current()?.busy);
  const tools = el('div', { className: 'copilot-question-tools' });
  const { current, count } = versionInfo(messages, index);
  if (count > 1) {
    const nav = el('div', { className: 'copilot-version-nav', role: 'group', 'aria-label': 'Versions de la question' });
    const prev = el('button', { type: 'button', className: 'copilot-question-btn', 'aria-label': 'Version précédente', innerHTML: ICON_PREV,
      onClick: () => showVersion(index, current - 1) });
    const next = el('button', { type: 'button', className: 'copilot-question-btn', 'aria-label': 'Version suivante', innerHTML: ICON_NEXT,
      onClick: () => showVersion(index, current + 1) });
    prev.disabled = busy || current === 0;
    next.disabled = busy || current === count - 1;
    nav.append(prev, el('span', { text: `${current + 1} / ${count}` }), next);
    tools.appendChild(nav);
  }
  const edit = el('button', { type: 'button', className: 'copilot-question-btn', 'aria-label': 'Modifier la question', title: 'Modifier la question',
    innerHTML: ICON_EDIT, onClick: () => openQuestionEditor(msg, index, content) });
  edit.disabled = busy;
  tools.appendChild(edit);
  return tools;
}

function openQuestionEditor(msg, index, content) {
  const editor = el('form', { className: 'copilot-question-editor' });
  const field = el('textarea', { className: 'copilot-question-field', 'aria-label': 'Modifier ta question' });
  field.value = msg.content;
  field.rows = Math.min(8, Math.max(2, String(msg.content).split('\n').length + 1));
  const cancel = el('button', { type: 'button', className: 'tr-button', text: 'Annuler' });
  const send = el('button', { type: 'submit', className: 'tr-button tr-primary', text: 'Envoyer' });
  const foot = el('div', { className: 'copilot-question-editor-foot' }, [
    el('span', { text: 'La suite est refaite ; l’ancienne reste en version précédente.' }), cancel, send,
  ]);
  editor.append(field, foot);
  const hidden = [...content.children];
  for (const child of hidden) child.hidden = true;
  content.appendChild(editor);
  content.closest('.copilot-message')?.classList.add('is-editing');
  const close = () => {
    editor.remove();
    for (const child of hidden) child.hidden = false;
    content.closest('.copilot-message')?.classList.remove('is-editing');
  };
  cancel.onclick = close;
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); editor.requestSubmit(); }
  });
  editor.onsubmit = (event) => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text || text === String(msg.content).trim()) { close(); return; }
    send.disabled = true;
    void editAndResend(index, text);
  };
  field.focus();
  field.setSelectionRange(field.value.length, field.value.length);
}

function renderMemoryNotice(msg, notice) {
  const box = el('div', { className: `copilot-memory-notice${notice.undone ? ' is-undone' : ''}`, role: 'status' });
  box.append(el('span', { text: notice.undone ? `Souvenir annulé : « ${notice.text} »` : memoryNoticeText(notice) }));
  if (!notice.undone) {
    const undo = el('button', {
      type: 'button',
      text: 'Annuler',
      title: 'Ne pas retenir ce souvenir',
      onClick: async () => {
        undo.disabled = true;
        const result = await undoAutoMemory(notice.id);
        if (!result.ok) { undo.disabled = false; notify({ id: 'copilot-memory', tone: 'error', title: 'Le souvenir n’a pas pu être annulé', message: 'Tu peux l’oublier depuis Mémoire.' }); return; }
        notice.undone = true;
        box.replaceWith(renderMemoryNotice(msg, notice));
        // L'annulation reste écrite avec l'échange.
        const entry = keeper.current();
        if (entry?.messages.includes(msg)) keeper.save(entry).catch(() => {});
      },
    });
    box.append(undo);
  }
  return box;
}

function addTypingIndicator(list = messages) {
  list.push({ role: 'assistant', isTyping: true });
  if (list === messages) renderMessages();
}

// [Claude] — 2026-11-10 — Retiré SUR PLACE : la liste est celle de l'échange d'origine. La
// remplacer par une copie (comme avant) détachait la réponse de sa conversation.
function removeTypingIndicator(list = messages) {
  for (let i = list.length - 1; i >= 0; i -= 1) if (list[i].isTyping) list.splice(i, 1);
}

/** Affiche l'état "pas de clé". */
function showNoKeyState() {
  els.chatArea.style.display = 'none';
  els.noKey.style.display = 'flex';
}

function showChatArea() {
  els.chatArea.style.display = 'flex';
  els.noKey.style.display = 'none';
}

async function startNewConversation(tutorialPath) {
  stashDraft();
  const entry = await keeper.startNew(sourceWithDetails(tutorialPath || AUTONOMOUS_HISTORY_KEY));
  adoptConversation(entry);
  return entry?.id || null;
}

async function ensureCurrentConversation() {
  if (keeper.current()) return keeper.current().id;
  return startNewConversation(historyKeyForMode());
}

function formatHistoryDate(isoString) {
  if (!isoString) return '';
  try {
    const d = new Date(isoString);
    return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return '';
  }
}

/**
 * [Claude] — 2026-10-16 — Le groupe de date d'une conversation : « Aujourd'hui », « Hier », le jour
 * de la semaine dans les sept derniers jours, puis le mois. Narcisse : l'historique « ne fait pas
 * très professionnel » — une liste plate de lignes toutes pareilles ne se parcourt pas.
 */
function historyGroup(isoString, now = new Date()) {
  if (!isoString) return { key: 'zzz', label: 'Sans date' };
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return { key: 'zzz', label: 'Sans date' };
  const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(now) - midnight(d)) / 86400000);
  if (days <= 0) return { key: '0', label: "Aujourd'hui" };
  if (days === 1) return { key: '1', label: 'Hier' };
  if (days < 7) return { key: `2-${days}`, label: d.toLocaleDateString('fr-FR', { weekday: 'long' }) };
  if (days < 365) return { key: `3-${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`, label: d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }) };
  return { key: `4-${d.getFullYear()}`, label: String(d.getFullYear()) };
}

/** L'heure d'une conversation, courte : « 14:05 » aujourd'hui, « 12 oct. » au-delà. */
function historyTime(isoString, now = new Date()) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
}

const TRASH_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>';

/**
 * La liste des conversations : groupées par jour, chacune titrée par la PREMIÈRE QUESTION du
 * pianiste (ce qu'il reconnaît), avec la réponse en aperçu, d'où elle vient et son nombre d'échanges.
 */
let emptiesPurged = false;

async function renderHistoryList() {
  if (!els.historyList) return;
  // [Claude] — 2026-10-16 — Les conversations vides laissées par les versions d'avant sont balayées
  // une fois, sans rien demander : plus rien n'en crée, et Narcisse n'a plus à cliquer
  // « Supprimer les vides » à chaque fois.
  if (!emptiesPurged) {
    emptiesPurged = true;
    try { await deleteEmptyConversations(); } catch (_) { /* purge sans importance */ }
  }
  const items = await listAllConversations();
  els.historyList.innerHTML = '';

  const countEl = document.getElementById('copilot-history-count');
  if (countEl) countEl.textContent = `${items.length} conversation${items.length > 1 ? 's' : ''}`;

  if (items.length === 0) {
    els.historyList.appendChild(el('div', {
      className: 'tr-empty',
      innerHTML: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg><h3>Aucune conversation</h3><p>Lancez une nouvelle conversation : elle sera sauvegardée automatiquement.</p>',
    }));
    return;
  }

  const now = new Date();
  let lastGroup = '';
  let index = 0;
  for (const item of items) {
    const group = historyGroup(item.updatedAt, now);
    if (group.key !== lastGroup) {
      lastGroup = group.key;
      els.historyList.appendChild(el('div', { className: 'copilot-history-group', text: group.label }));
    }
    const isActive = item.conversationId === currentConversationId;
    // Un fichier qu'on ne sait pas lire est dit illisible (et gardé), pas « vide ».
    const title = item.title || item.preview || item.attachments?.[0]?.title || (item.unreadable ? 'Conversation illisible' : 'Conversation vide');
    const origin = labelForConversationPath(item.tutorialPath);
    const card = el('article', {
      className: `copilot-history-card${isActive ? ' is-current' : ''}${item.empty ? ' is-empty' : ''}`,
      style: `--i:${index}`,
    }, [
      el('button', {
        className: 'copilot-history-open',
        type: 'button',
        'aria-label': `Ouvrir : ${title}`,
        onClick: () => {
          loadHistoryItem(item.conversationId);
          document.getElementById('copilot-history-drawer')?.setAttribute('hidden', 'true');
          document.body.classList.remove('tr-dialog-open');
        },
      }, [
        el('div', { className: 'copilot-history-head' }, [
          el('h4', { className: 'copilot-history-title', text: title }),
          el('time', { className: 'copilot-history-time', text: historyTime(item.updatedAt, now), ...(item.updatedAt ? { datetime: item.updatedAt } : {}) }),
        ]),
        item.preview ? el('p', { className: 'copilot-history-snippet', text: item.preview }) : null,
        el('div', { className: 'copilot-history-meta' }, [
          el('span', { className: 'copilot-history-origin', text: origin }),
          item.messageCount
            ? el('span', { className: 'copilot-history-count-chip', text: `${item.messageCount} message${item.messageCount > 1 ? 's' : ''}` })
            : el('span', { className: 'copilot-history-count-chip is-empty', text: item.unreadable ? 'illisible' : item.empty ? 'vide' : '0 message' }),
          isActive ? el('span', { className: 'copilot-history-badge', text: 'Ouverte' }) : null,
        ]),
      ]),
      el('button', {
        className: 'copilot-history-copy',
        type: 'button',
        title: 'Copier toute la conversation',
        'aria-label': `Copier la conversation ${title}`,
        text: 'Copier',
        onClick: (e) => copyHistoryItem(item.conversationId, e.currentTarget, item.tutorialPath),
      }),
      el('button', {
        className: 'copilot-history-delete',
        type: 'button',
        title: 'Supprimer cette conversation',
        'aria-label': `Supprimer la conversation ${title}`,
        innerHTML: TRASH_ICON,
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          deleteHistoryItem(item.conversationId, title, e.currentTarget);
        },
      }),
    ]);
    els.historyList.appendChild(card);
    index += 1;
  }
}

async function copyHistoryItem(conversationId, btn, tutorialPath) {
  btn.disabled = true;
  let restoreFocus = false;
  try {
    const history = conversationId === currentConversationId
      ? { tutorialPath, messages }
      : await loadHistory(conversationId);
    if (!history) throw new Error('Conversation introuvable');
    const text = conversationToText(history);
    if (!text) {
      notify({ id: 'copilot-copy', tone: 'info', title: 'Aucun texte à copier' });
      return;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      restoreFocus = true;
      const field = el('textarea', { 'aria-label': 'Conversation à copier', style: 'position:fixed;opacity:0;pointer-events:none' });
      field.value = text;
      document.body.appendChild(field);
      try {
        field.select();
        if (!document.execCommand('copy')) throw new Error('Presse-papiers indisponible');
      } finally {
        field.remove();
      }
    }
    notify({ id: 'copilot-copy', title: 'Conversation copiée', message: 'Vous pouvez la coller où vous voulez.', duration: 3500 });
  } catch (err) {
    console.warn('[Copilot] Copie impossible :', err);
    notify({ id: 'copilot-copy', tone: 'error', title: 'La copie a échoué', message: 'Réessayez de copier la conversation.' });
  } finally {
    btn.disabled = false;
    if (restoreFocus) btn.focus();
  }
}

async function deleteHistoryItem(conversationId, label, btn) {
  const displayLabel = label || 'cette conversation';
  if (!await appConfirm({
    title: `Supprimer ${displayLabel} ?`,
    message: 'Cette action est irréversible.',
    confirmLabel: 'Supprimer',
    danger: true,
  })) return;
  if (btn) {
    btn.disabled = true;
    btn.dataset.originalHtml = btn.innerHTML;
    btn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h5"/></svg>';
  }
  // [Claude] — 2026-11-11 — Revue indépendante : la conversation est oubliée AVANT de supprimer son
  // fichier, et l'écriture déjà lancée (question ou réponse) se termine d'abord. Avant, une écriture
  // en vol pouvait recréer le fichier juste après sa suppression.
  const wasCurrent = conversationId === currentConversationId;
  const inFlight = keeper.pendingWrite(conversationId);
  keeper.forget(conversationId);
  await inFlight;
  const ok = await deleteConversation(conversationId);
  if (btn) {
    btn.disabled = false;
    btn.innerHTML = btn.dataset.originalHtml || btn.innerHTML;
  }
  if (!ok) {
    console.warn('[Copilot] La suppression de la conversation a échoué :', conversationId);
    notify({ id: 'copilot-delete', tone: 'error', title: 'La suppression a échoué', message: 'Vérifiez que le fichier n\'est pas ouvert ailleurs.' });
    return;
  }
  // Oubliée par le gardien (plus haut) : brouillon effacé, et une réponse tardive ne la recrée pas.
  if (wasCurrent) {
    adoptConversation(await keeper.startNew(sourceFromKey(AUTONOMOUS_HISTORY_KEY)));
    refreshConversationView();
  }
  await renderHistoryList();
}

async function onDeleteEmptyConversations() {
  // [Claude] — 2026-11-10 — Seulement les conversations LUES et réellement vides : un fichier
  // illisible n'est plus pris pour une conversation vide (il était supprimé avec les autres).
  const emptyItems = await listEmptyConversations();
  if (emptyItems.length === 0) {
    notify({ id: 'copilot-delete', tone: 'info', title: 'Aucune conversation vide à supprimer' });
    return;
  }
  const label = emptyItems.length === 1
    ? '1 conversation vide'
    : `${emptyItems.length} conversations vides`;
  if (!await appConfirm({
    title: `Supprimer ${label} ?`,
    message: 'Cette action est irréversible.',
    confirmLabel: 'Supprimer',
    danger: true,
  })) return;

  const removed = await deleteEmptyConversations();
  await renderHistoryList();
  if (removed === 0) {
    notify({ id: 'copilot-delete', tone: 'error', title: 'La suppression a échoué', message: 'Vérifiez que les fichiers ne sont pas ouverts ailleurs.' });
  }
}

/**
 * [Claude] — 2026-11-10 — Ouvrir une conversation de l'historique. Elle garde SA source (avant,
 * elle redevenait une conversation « autonome » et son tutoriel ou sa session étaient oubliés,
 * puis réécrits à l'enregistrement suivant). Une lecture en échec ne touche à rien.
 */
function loadHistoryItem(conversationId, { previous = false } = {}) {
  return inOrder(async () => {
    const id = previous ? keeper.previousId() : conversationId;
    if (!id || (previous && id === keeper.current()?.id)) return false;
    stashDraft();
    const result = await keeper.open(id);
    if (!result.ok) {
      if (result.reason !== 'superseded') {
        notify({ id: 'copilot-open', tone: 'error', title: 'Cette conversation n\'a pas pu être ouverte', message: 'Son fichier est illisible ou introuvable. Rien n\'a été modifié.' });
      }
      return false;
    }
    adoptConversation(result.entry);
    refreshConversationView();
    await renderHistoryList();
    return true;
  });
}

export function openPreviousConversation() {
  return loadHistoryItem(null, { previous: true });
}

// [Claude] — 2026-10-09 — Narcisse : la mention « Copilot IA » en haut à gauche « ne sert à rien »
// (le sous-onglet porte déjà ce nom). Le titre ne dit plus que le contexte (tutoriel, session,
// exercice) ; sans contexte, il est vide et masqué.
// [Claude] — 2026-10-13 — Narcisse : « rétrécir le bord […] ou mets l'explication en dehors du bord ».
// Ce que le Copilote connaît (tutoriel, exercice, session) n'est plus écrit dans l'en-tête, sous le
// titre : sur trois lignes, il masquait le logo de l'accueil. Il est posé dans l'accueil, sous
// le texte d'invitation ; l'en-tête ne garde que le titre et les boutons.
let contextNote = '';
function setContextNote(text) {
  contextNote = String(text || '');
  const node = els.messages?.querySelector('.copilot-context-note');
  if (node) { node.textContent = contextNote; node.hidden = !contextNote; }
}
const contextNoteNode = () => el('p', { className: 'copilot-context-note', text: contextNote, ...(contextNote ? {} : { hidden: '' }) });

function updateHeaderForMode() {
  if (currentMode === 'tutorial' && currentTutorialPath) {
    const name = currentTutorialPath.split('/').pop();
    if (els.selectedName) els.selectedName.textContent = name;
    // [Claude] — 2026-09-25 — Ce que le Copilote sait VRAIMENT de ce tutoriel.
    const context = getTutorialContext();
    let intro;
    if (!context?.chords) {
      intro = 'Cette vidéo n\'est pas encore analysée : ouvrez-la dans Pédagogie IA, son analyse démarre. Le Copilot connaîtra alors sa grille, la parole du pianiste et les notes jouées.';
    } else if (context.noteEvents?.length) {
      intro = `Le Copilot connaît cette vidéo : grille, parole du pianiste${context.summary ? ', résumé du cours' : ''} et notes jouées (${context.sourceLabel}). Demandez-lui de rejouer un lick ou un voicing de la vidéo, ou de l'appliquer dans une autre tonalité.`;
    } else {
      intro = `Le Copilot connaît la grille et la parole du pianiste ; les notes exactes ne sont pas disponibles (${context.notesUnavailable}).`;
    }
    setContextNote(intro);
  } else if (currentMode === 'session' && currentSessionContext) {
    const name = currentSessionContext.name || currentSessionId;
    if (els.selectedName) els.selectedName.textContent = `Session : ${name}`;
    setContextNote('Mode session : le Copilot analyse la session MIDI sélectionnée.');
  } else if (currentMode === 'session' && currentSessionId) {
    // Conversation d'une session rouverte sans que la session soit confiée en ce moment.
    if (els.selectedName) els.selectedName.textContent = keeper.current()?.source.label || `Session : ${currentSessionId}`;
    setContextNote(lastTake?.events?.length
      ? 'Cette conversation porte sur cette session. Je garde le jeu joint à l\'échange ; pour l\'analyser de nouveau en entier, rouvre la session dans Sessions MIDI et clique sur « Copilote ».'
      : 'Cette conversation porte sur cette session. Pour que je retrouve ses notes, rouvre-la dans Sessions MIDI et clique sur « Copilote ».');
  } else if (currentMode === 'exercise' && currentExerciseTitle) {
    if (els.selectedName) els.selectedName.textContent = currentExerciseTitle;
    setContextNote('Le Copilot connaît l\'exercice affiché : accords et voicings de la carte, tonalité, étape et tes derniers essais. Demande-lui d\'expliquer un voicing ou de le faire entendre ; après avoir joué, « Qu\'en penses-tu ? » compare ton jeu à l\'exercice.');
  } else {
    if (els.selectedName) els.selectedName.textContent = '';
    setContextNote('');
  }
}

function refreshComposerForMode() {
  renderQuickActionsForMode();
  // [Claude] — 2026-10-03 — En mode tutoriel, la case parle du passage de la vidéo.
  if (els.input) {
    if (els.defaultPlaceholder == null) els.defaultPlaceholder = els.input.getAttribute('placeholder') || '';
    els.input.setAttribute('placeholder', currentMode === 'tutorial' ? 'Pose ta question sur ce passage…' : els.defaultPlaceholder);
  }
}

/**
 * [Claude] — 2026-11-10 — Ouvre la conversation d'une source (tutoriel, session, exercice) : la
 * dernière qui en parle, sinon une nouvelle. Celle qu'on quitte garde ses messages et son brouillon.
 * [Claude] — 2026-10-03 — Rouvrir un tutoriel rouvre sa dernière conversation (Narcisse :
 * l'analyse et la conversation restent avec le tuto).
 * @returns {Promise<boolean>} vrai si la conversation de cette source est à l'écran
 */
async function openSourceConversation(source, options = {}) {
  stashDraft();
  const result = await keeper.openForSource(source, options);
  if (!result.ok) return false;
  adoptConversation(result.entry);
  refreshConversationView();
  await renderHistoryList();
  return true;
}

function switchToTutorialMode(path) {
  if (!path) return Promise.resolve(false);
  return inOrder(() => openSourceConversation(sourceFromKey(path)));
}

/**
 * « Copilote » depuis Sessions MIDI : la conversation de CETTE session. Même session : on continue
 * le même échange (avant, chaque clic en ouvrait un nouveau). Le numéro d'une session pouvant être
 * réattribué, on ne rattache une ancienne conversation que si elle parle du même enregistrement.
 */
export function switchToSessionMode(sessionContext) {
  if (!sessionContext?.sessionId) return Promise.resolve(false);
  return inOrder(async () => {
    liveSession = sessionContext;
    const source = sourceWithDetails(sessionContext.sessionId);
    const current = keeper.current();
    if (current && sameSource(current.source, source) && current.source.fingerprint && current.source.fingerprint !== source.fingerprint) {
      // Même numéro, autre enregistrement : pas dans l'ancien échange.
      await startNewConversation(sessionContext.sessionId);
      refreshConversationView();
      await renderHistoryList();
      return true;
    }
    const shown = await openSourceConversation(source, { accept: (loaded) => conversationMatchesSession(loaded, sessionContext) });
    // Même conversation gardée : elle retrouve les notes de la session.
    if (shown) { adoptLiveContext(); updateHeaderForMode(); }
    return shown;
  });
}

/** L'échange affiché retrouve le contexte vivant de sa source, sans toucher à la case. */
function adoptLiveContext() {
  const source = keeper.current()?.source;
  // Les notes de la session ne reviennent que si c'est bien CET enregistrement qui est confié.
  currentSessionContext = currentSessionId && source && liveSession?.sessionId === currentSessionId
    && (!source.fingerprint || source.fingerprint === sessionFingerprint(liveSession)) ? liveSession : null;
}

/**
 * [Claude] — 2026-09-25 — Mode exercice (« Demander au Copilote » dans Exercices ;
 * « Qu'en penses-tu ? » y compare le jeu à l'exercice). Même exercice : la
 * conversation continue ; autre exercice : la conversation de cet exercice (ou une nouvelle).
 * @returns {Promise<boolean>} faux si aucun exercice n'est affiché
 */
export function switchToExerciseMode() {
  const ctx = readCopilotContext('exercise');
  if (!ctx) return Promise.resolve(false);
  return inOrder(async () => {
    currentExerciseId = ctx.id;
    await openSourceConversation(sourceFromKey(`exercice:${ctx.title}`));
    currentExerciseId = ctx.id;
    return true;
  });
}

/**
 * [Claude] — 2026-11-10 — Une source PROPOSÉE, pas imposée. Quand on passe par Pédagogie IA pendant
 * qu'un autre échange est en cours, la conversation reste ouverte et ce bandeau, au-dessus de la
 * case, permet de parler du tutoriel affiché si on le souhaite.
 */
function renderContextOffer() {
  const area = els.chatArea?.querySelector('.tr-composer-area');
  if (!area) return;
  let bar = area.querySelector('.copilot-context-offer');
  const source = offeredSource && !sameSource(offeredSource, keeper.stateFor().source) ? offeredSource : null;
  if (!source) { bar?.remove(); return; }
  if (!bar) {
    bar = el('div', { className: 'copilot-context-offer', role: 'status' });
    area.prepend(bar);
  }
  const name = labelForConversationPath(source.key);
  bar.replaceChildren(
    el('span', { className: 'copilot-context-offer-text', text: `Vidéo ouverte : ${name}. Cette conversation continue.` }),
    el('button', {
      type: 'button',
      className: 'copilot-context-offer-btn',
      text: 'Parler de cette vidéo',
      onClick: () => switchToTutorialMode(source.key),
    }),
    el('button', {
      type: 'button',
      className: 'copilot-context-offer-close',
      'aria-label': 'Ne pas proposer cette vidéo',
      title: 'Fermer',
      text: '×',
      onClick: () => { offeredSource = null; renderContextOffer(); },
    }),
  );
}

/**
 * Un écran annonce ou retire ce qu'il montre : décide (conversation-continuity.js) puis applique.
 * Une annonce n'est jamais une demande : elle ne remplace pas un échange en cours.
 */
function onContextEvent(type, source) {
  return inOrder(async () => {
    // [Claude] — 2026-12-04 — « Vue tuto » : le tuto qui s'ouvre est joint à cette conversation. Elle le prend comme
    // source vivante (passage, moment de la vidéo) sans changer d'échange ni proposer « Parler de ce tutoriel ».
    const entry = keeper.current();
    if (type === 'announce' && entry && !entry.deleted && entry.attachments?.some((a) => a.status === 'ready' && matchesAttachmentSource(a, source))) {
      if (!sameSource(entry.source, source)) {
        entry.source = source;
        entry.touched = true;
        syncConversationSource(entry);
        void keeper.save(entry);
      }
      offeredSource = null;
      updateHeaderForMode();
      refreshComposerForMode();
      renderContextOffer();
      return 'attach';
    }
    const decision = decideContextEvent(keeper.stateFor(), { type, source });
    if (decision.action === 'switch') {
      await openSourceConversation(source);
    } else if (decision.action === 'offer') {
      offeredSource = source;
      refreshComposerForMode();
      renderContextOffer();
      if (!hasAIKey()) refreshConversationView();
    } else if (decision.action === 'reset') {
      await startNewConversation(AUTONOMOUS_HISTORY_KEY);
      refreshConversationView();
    } else {
      // 'attach', 'detach', 'ignore' : la conversation ne bouge pas ; l'en-tête dit ce qu'elle sait.
      if (offeredSource && (type === 'closed' ? sameSource(offeredSource, source) : decision.action === 'attach')) offeredSource = null;
      updateHeaderForMode();
      refreshComposerForMode();
      renderContextOffer();
    }
    return decision.action;
  });
}

// [Claude] — 2026-11-11 — Pendant l'attente, le bouton d'envoi devient « Arrêter » : une réponse
// trop longue à venir peut être abandonnée sans attendre le délai (la question reste dans l'échange).
const ICON_STOP_TURN = '<svg class="tr-i" width="19" height="19" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
let sendIcon = null;
function setSendButtonBusy(busy) {
  const btn = els.sendBtn;
  if (!btn) return;
  if (sendIcon == null) sendIcon = btn.innerHTML;
  btn.disabled = false;
  btn.classList.toggle('is-stop', busy);
  btn.innerHTML = busy ? ICON_STOP_TURN : sendIcon;
  const label = busy ? 'Arrêter la réponse' : 'Envoyer la question';
  btn.title = busy ? 'Arrêter' : 'Envoyer';
  btn.setAttribute('aria-label', label);
}

/** Clic sur le bouton d'envoi : envoyer, ou arrêter la réponse attendue. */
function onSendButton() {
  if (turnBusy) { cancelCopilotRequest(); return; }
  sendUserMessage();
}

/** Envoie un message utilisateur. */
async function sendUserMessage() {
  // Les changements de conversation en cours d'abord : le message part dans la bonne.
  await transition;
  // Réponse en cours : le texte reste dans la case, il partira ensuite.
  if (turnBusy) {
    if (busyEntry && busyEntry !== keeper.current()) renderReviewButton('Une réponse est encore attendue dans une autre conversation. Ton message reste dans la case.');
    return;
  }
  if (liveTake.isCapturing()) { renderReviewButton('Arrête la prise pour pouvoir la réécouter et l’envoyer.'); return; }
  if (dictation && dictation.state() !== 'idle') return;
  if (draftTake) return reviewPassage(draftTake);
  // [Claude] — 2026-12-05 — Comme une image dans ChatGPT : une pièce jointe seule peut partir, avec une phrase simple.
  const pending = unsentAttachments(keeper.current());
  const text = els.input.value.trim() || (pending.length === 1 ? `Je t’envoie « ${pending[0].title} ».`
    : pending.length ? `Je t’envoie ${pending.length} pièces jointes : ${pending.map((a) => `« ${a.title} »`).join(', ')}.` : '');
  if (!text) return;
  const attachmentOnly = !els.input.value.trim();
  els.input.value = '';
  autoGrowInput();
  // Envoyé depuis la case (Entrée) : le choix ouvert se referme.
  if (els.chooser) closeChooser({ restore: false });
  await runCopilotTurn(text, { attachmentOnly });
}

// [Claude] — 2026-11-11 — Les messages d'erreur vivent dans copilot-errors.js (une phrase par
// catégorie : ce qui s'est passé, quoi faire, ce qui est conservé).
export { copilotErrorText };

/**
 * [Claude] — 2026-09-25 — Jeu du pianiste que le Copilote peut rejouer à
 * l'identique (play_my_playing) : la session confiée (touches brutes, plus la
 * transposition du clavier, comme sa relecture) et le dernier passage de
 * « Qu'en penses-tu ? » (notes entendues).
 */
function playingSources(base, take, attachments, recording) {
  const readyPlaying = (type) => latestAttachment(attachments, (item) => item.status === 'ready'
    && item.context?.type === type && item.context.events?.length);
  const session = readyPlaying('session')?.context || (base?.type === 'session' ? base : null);
  const attachedTake = readyPlaying('take');
  const passage = recording && (!attachedTake || (recording.timestamp || '') >= (attachedTake.sentWith || ''))
    ? recording.take : attachedTake?.context || (session && take?.offset === 0 ? null : take);
  const out = {};
  if (session?.events?.length) {
    out.session = { events: session.events, duration: session.duration, name: session.name, key: session.key || session.heardKey || null, offset: Number(readCopilotContext('keyboard')?.transpose) || 0 };
  }
  if (passage?.events?.length) out.passage = { ...passage, key: passage.key || null };
  return out.session || out.passage ? out : null;
}

export async function conversationTurnContext(entry) {
  const sources = contextSourcesOf(entry);
  const origin = sources.find((attachment) => attachment.status === 'ready' && matchesAttachmentSource(attachment, entry.source));
  const legacyOnly = sources.length === 1 && sources[0] === origin && origin.id.startsWith('legacy:');
  let base = origin ? getTutorialContext() || getSessionContext() || getExerciseContext() : null;
  if (!legacyOnly && base?.type === 'tutorial' && !base.chords) base = null;
  const recording = entry.messages?.findLast((message) => message.role === 'user' && message.review && message.take?.events?.length);
  const session = liveSession;
  const resolvedSources = await Promise.all(
    sources.map(async (attachment) => {
      const fingerprint = attachment.ref?.fingerprint;
      const matchingSession = attachment.kind === 'session' && attachmentKey(attachment) === session?.sessionId
        && fingerprint && fingerprint === sessionFingerprint(session);
      const resolved = attachment === origin && base ? base : legacyOnly ? null
        : await resolveAttachmentContext(attachment, matchingSession ? session : null);
      return { kind: attachment.kind, title: attachment.title, status: attachment.status, progress: attachment.progress, sentWith: attachment.sentWith, context: resolved };
    }),
  );
  const single = resolvedSources.length === 1 ? resolvedSources[0] : null;
  if (single?.context && ['tutorial', 'session', 'exercise'].includes(single.context.type)) {
    base = single.context;
  }
  const primary = base ? resolvedSources.find((item) => item.context === base) : null;
  const attached = legacyOnly ? [] : resolvedSources.filter((item) => item !== primary);
  const playing = playingSources(base, entry.lastTake, resolvedSources, recording);
  const take = playing?.passage || entry.lastTake;
  if (!base && !take && !playing && !attached.length) return null;
  return {
    ...(base || { type: 'autonomous' }),
    ...(take?.lines?.length ? { take: take.lines } : {}),
    ...(playing ? { playing } : {}),
    ...(primary ? { sourceAttachment: { kind: primary.kind, title: primary.title, sentWith: primary.sentWith } } : {}),
    ...(attached.length ? { sources: attached } : {}),
  };
}

/**
 * Un tour de conversation : la question (et, pour « Qu'en penses-tu ? », le
 * passage joué), l'appel au modèle, la réponse.
 * @param {string} text
 * @param {{review?: boolean, take?: object|null, revisedEntry?: object|null}} [options]
 */
async function runCopilotTurn(text, { review = false, take = null, revisedEntry = null, attachmentOnly = false } = {}) {
  if (turnBusy) return;
  const coverReplay = readCopilotContext('cover-replay');
  // [Claude] — 2026-09-26 — Narcisse : « on ne peut plus converser avec l'IA, la case
  // ne réagit plus, même en rechargeant ». La case était désactivée pendant chaque
  // tour et ne se réactivait qu'à la fin d'un tour réussi : une réponse qui
  // n'arrivait pas, ou une erreur en route, la laissaient bloquée. Désormais la
  // case reste libre (on peut écrire la question suivante) ; seul l'envoi attend ;
  // quoi qu'il arrive, la réponse ou la raison de l'échec s'affiche.
  turnBusy = true;
  setSendButtonBusy(true);
  let autoplayMessage = null;
  // [Claude] — 2026-11-10 — L'échange d'ORIGINE du tour. Avant, si une autre conversation était
  // ouverte pendant l'attente, la réponse était abandonnée et la question jamais enregistrée.
  // Elle rejoint maintenant son échange, où qu'on soit ; on en est prévenu.
  let entry = null;
  try {
    // L'historique (fichiers) ne doit jamais empêcher de répondre.
    if (revisedEntry) entry = revisedEntry;
    else {
      await ensureCurrentConversation().catch((err) => console.warn('[Copilot] Conversation non enregistrée :', err));
      entry = keeper.current();
    }
    busyEntry = entry;
    // Après la création éventuelle de la conversation (qui oublie l'ancien passage).
    if (take) { entry.lastTake = take; lastTake = take; }
    const turnMessages = entry.messages;
    const userMessage = revisedEntry ? turnMessages.at(-1) : {
      role: 'user', content: text, ...(take ? { take } : {}), ...(review ? { review } : {}), timestamp: new Date().toISOString(),
    };
    if (!revisedEntry) {
      const pending = unsentAttachments(entry);
      if (pending.length) {
        userMessage.attachmentIds = pending.map((a) => a.id);
        // La phrase écrite à sa place sert au modèle ; la bulle ne montre que la carte (aucune répétition).
        if (attachmentOnly) userMessage.attachmentOnly = true;
        entry.attachments = entry.attachments.map((a) => (userMessage.attachmentIds.includes(a.id) ? { ...a, sentWith: userMessage.timestamp } : a));
        publishAttachments(entry);
      }
      turnMessages.push(userMessage);
    }
    keeper.beginTurn(entry);
    // Ce qui vient de partir n'est plus un brouillon.
    keeper.setDraft(els.input ? els.input.value : '', entry);
    if (!revisedEntry) keeper.setDraftTake(null, entry);
    addTypingIndicator(turnMessages);

    // La question est écrite tout de suite : fermer l'application pendant l'attente ne la perd pas.
    const contextPromise = conversationTurnContext(entry);
    void keeper.save(entry);
    let context = await contextPromise;
    if (!review && asksForCoverAnalysis(text) && context?.type !== 'tutorial'
      && !context?.sources?.some((source) => source.context?.type === 'tutorial')) {
      const tutorial = readCopilotContext('tutorial');
      if (tutorial?.path) context = { ...context, ...tutorial };
    }
    if (coverReplay) context = { ...context, coverReplay };
    if (!revisedEntry && !userMessage.take) {
      const source = conversationSourceForTurn(context, turnMessages);
      if (source) {
        userMessage.take = source;
        entry.lastTake = source;
        if (keeper.current() === entry) lastTake = source;
        void keeper.save(entry);
      }
    }
    const copilotStyleId = 'auto';
    const res = await sendCopilotMessage({ message: text, messages: turnMessages, context, conversationId: entry.id, copilotStyleId, review });

    removeTypingIndicator(turnMessages);
    if (res.ok) {
      const reply = {
        role: 'assistant',
        content: String(res.content || '').trim() || copilotErrorText('AI_EMPTY_RESPONSE'),
        toolResult: res.toolResult,
        suggestedActions: res.suggestedActions,
        timestamp: new Date().toISOString(),
      };
      if (res.toolResult?.example) exampleIdOf(reply);
      turnMessages.push(reply);
      // Demande d'écoute (« joue-moi… ») : l'exemple démarre une fois la réponse affichée.
      if (res.autoplay && res.toolResult?.example) autoplayMessage = reply;
    } else {
      // [Claude] — 2026-12-05 — Crédit refusé : un modèle gratuit déjà configuré est proposé d'un clic.
      const freeFallback = res.error === 'AI_API_ERROR_402' ? freeModelFallback() : null;
      turnMessages.push({ role: 'assistant', content: copilotErrorText(res.error, { ...(res.details || {}), hasTake: Boolean(entry.lastTake?.events?.length) }), isError: true, errorCode: String(res.error || ''), ...(freeFallback ? { freeFallback } : {}), timestamp: new Date().toISOString() });
    }
  } catch (err) {
    console.warn('[Copilot] Tour interrompu :', err);
    const list = entry ? entry.messages : messages;
    removeTypingIndicator(list);
    list.push({ role: 'assistant', content: copilotErrorText('AI_INTERNAL_ERROR'), isError: true, errorCode: 'AI_INTERNAL_ERROR', timestamp: new Date().toISOString() });
  } finally {
    turnBusy = false;
    busyEntry = null;
    keeper.endTurn(entry);
    setSendButtonBusy(false);
    els.input.disabled = false;
  }
  const onScreen = !entry || keeper.current() === entry;
  if (onScreen) {
    renderMessages();
    publishTutorialPreview(true);
    renderReviewButton();
    if (autoplayMessage) {
      setTimeout(() => {
        if (keeper.current() === entry && messages.includes(autoplayMessage)) toggleExample(autoplayMessage);
      }, 700);
    }
    els.input.focus();
  } else if (!entry.deleted) {
    // La réponse est arrivée pendant qu'on regardait un autre échange : pas de son, pas de
    // remplacement ; un avis, et un clic pour y revenir.
    renderReviewButton();
    const question = String(text || '').trim();
    notify({
      id: 'copilot-late-answer',
      tone: 'info',
      title: 'Une réponse est arrivée',
      message: `Elle t'attend dans la conversation où tu l'as demandée${question ? ` (« ${question.length > 60 ? `${question.slice(0, 60)}…` : question} »)` : ''}.`,
      action: { label: 'Ouvrir', onClick: () => loadHistoryItem(entry.id) },
      duration: 15000,
    });
  }
  // Enregistrement et liste des conversations : après, sans jamais bloquer la case.
  try {
    if (entry) await keeper.save(entry);
    await renderHistoryList();
  } catch (err) {
    console.warn('[Copilot] Historique non mis à jour :', err);
  } finally {
    keeper.settle(entry);
  }
}

export function getConversationMessages() {
  return structuredClone(messages.filter((message) => !message.isTyping));
}

function displayBranch(entry, branch) {
  document.dispatchEvent(new CustomEvent('copilot-stop-example'));
  closeChooser({ restore: false });
  entry.messages = branch;
  messages = branch;
  entry.lastTake = lastPlayingTake(branch);
  lastTake = entry.lastTake;
  renderMessages();
  renderReviewButton();
}

async function resendVersion(change) {
  await transition;
  const entry = keeper.current();
  if (!entry || turnBusy || liveTake.isCapturing()) return false;
  const branch = change(entry.messages);
  if (branch === entry.messages) return false;
  const question = branch.at(-1);
  if (!hasAIKey() && !asksForCoverAnalysis(question.content)) return false;
  displayBranch(entry, branch);
  await runCopilotTurn(question.content, { review: question.review, revisedEntry: entry });
  return true;
}

export function editAndResend(index, newText) {
  return resendVersion((list) => editUserMessage(list, index, newText));
}

export function regenerateLastAnswer() {
  return resendVersion(regenerateLastResponse);
}

export function showVersion(index, versionIndex) {
  return inOrder(async () => {
    const entry = keeper.current();
    if (!entry || entry.busy) return false;
    const branch = selectVersion(entry.messages, index, versionIndex);
    if (branch === entry.messages) return false;
    displayBranch(entry, branch);
    return keeper.save(entry);
  });
}

/** Reset de la conversation. */
function onNewConversation() {
  return inOrder(async () => {
    await startNewConversation(AUTONOMOUS_HISTORY_KEY);
    refreshConversationView();
    await renderHistoryList();
  });
}

export async function initCopilotTab() {
  els.root = document.getElementById('practice-view-copilot');
  if (!els.root) return;

  els.chatArea = document.getElementById('copilot-chat-area');
  els.noKey = document.getElementById('copilot-no-key');
  els.messages = document.getElementById('copilot-messages');
  els.input = document.getElementById('copilot-input');
  els.sendBtn = document.getElementById('copilot-send-btn');
  els.newConvBtn = document.getElementById('copilot-new-conv-btn');
  els.selectedName = document.getElementById('copilot-selected-name');
  els.historyList = document.getElementById('copilot-history-list');
  els.newConvSidebarBtn = document.getElementById('copilot-new-conv-sidebar-btn');
  els.deleteEmptyBtn = document.getElementById('copilot-delete-empty-btn');
  mountMemoryPanel(els.root);

  els.sendBtn?.addEventListener('click', onSendButton);
  // [Claude] — 2026-09-26 — « Qu'en penses-tu ? » : dans la case, à la place de « IA connectée ».
  els.reviewBtn = document.getElementById('copilot-review-btn');
  els.reviewHint = document.getElementById('copilot-review-hint');
  document.addEventListener('pedagogie-rail-action', (event) => {
    const { path, action, trigger } = event.detail || {};
    if (currentMode !== 'tutorial' || path !== currentTutorialPath || !action || turnBusy) return;
    const openPanel = () => document.dispatchEvent(new CustomEvent('pedagogie-open-copilot', { detail: { path } }));
    if (action.review) {
      void toggleReviewCapture().then((passage) => {
        if (passage?.events?.length) openPanel();
      });
      return;
    }
    const message = action.message || action.label;
    if (action.chooser) {
      openPanel();
      const chooserButton = els.messages.querySelector(`[data-chooser="${action.chooser}"]`) || trigger;
      toggleChooser(action.chooser, chooserButton);
    }
    else prepareAction(message, { beforeDraft: openPanel });
  });
  document.addEventListener('pedagogie-read-latest', (event) => {
    if (event.detail?.path !== currentTutorialPath || currentMode !== 'tutorial') return;
    els.messages.scrollTop = els.messages.scrollHeight;
  });
  els.reviewBtn?.addEventListener('click', () => toggleReviewCapture());
  els.takeDraft = document.getElementById('copilot-take-draft');
  const mic = document.getElementById('copilot-mic-btn');
  const status = document.getElementById('copilot-dictation-status');
  dictation = createDictation({
    transcribe: window.electronAPI?.copilot?.transcribeDictation,
    onState: (state) => {
      const labels = { idle: 'Dicter', opening: 'Annuler', recording: 'Stop micro', transcribing: 'Annuler' };
      mic?.querySelector('span')?.replaceChildren(document.createTextNode(labels[state]));
      mic?.setAttribute('aria-pressed', String(state === 'recording'));
      mic?.setAttribute('aria-label', state === 'idle' ? 'Dicter ma demande' : labels[state]);
      if (mic) mic.title = state === 'idle' ? 'Dicter ma demande' : labels[state];
      if (status && state !== 'idle') {
        status.hidden = false;
        status.textContent = state === 'recording' ? 'Je t’écoute. Arrête le micro pour relire ta demande.' : state === 'transcribing' ? 'Je retranscris ta demande…' : 'Ouverture du micro…';
      } else if (status && !status.dataset.error) status.hidden = true;
    },
    onText: (text) => {
      const combined = [els.input.value.trim(), text].filter(Boolean).join(' ');
      // Aucun texte dicté n'est perdu silencieusement à la limite du champ.
      els.input.value = combined;
      autoGrowInput();
      status.hidden = false;
      delete status.dataset.error;
      status.textContent = 'Demande transcrite. Relis-la, puis appuie sur Envoyer.';
      els.input.focus();
    },
    onError: (text) => { if (status) { status.hidden = false; status.dataset.error = 'true'; status.textContent = text; } },
  });
  mic?.addEventListener('click', () => {
    if (liveTake.isCapturing()) { renderReviewButton('Arrête d’abord la prise pour dicter ta demande.'); return; }
    if (status) delete status.dataset.error;
    document.dispatchEvent(new CustomEvent('copilot-stop-example'));
    dictation.toggle();
  });
  // « Demander au Copilote » depuis Exercices.
  document.addEventListener('copilot-open-exercise', () => switchToExerciseMode());
  // [Astra round 4] — Le champ est un <textarea> qui grandit avec le texte,
  // comme dans la maquette (max ~110px, puis défilement interne).
  els.input?.addEventListener('input', autoGrowInput);
  // [Claude] — 2026-11-10 — Ce qui est écrit reste avec la conversation (et survit à un redémarrage).
  els.input?.addEventListener('input', () => keeper.setDraft(els.input.value));
  els.input?.addEventListener('keydown', (e) => {
    cancelChooserOnEscape(e);
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendUserMessage();
    }
  });
  els.newConvBtn?.addEventListener('click', onNewConversation);
  els.newConvSidebarBtn?.addEventListener('click', onNewConversation);
  els.deleteEmptyBtn?.addEventListener('click', onDeleteEmptyConversations);
  document.addEventListener('copilot-edit-message', (event) => {
    void editAndResend(event.detail?.index, event.detail?.newText);
  });
  document.addEventListener('copilot-show-version', (event) => {
    void showVersion(event.detail?.index, event.detail?.versionIndex);
  });
  document.addEventListener('copilot-regenerate-answer', () => { void regenerateLastAnswer(); });
  document.addEventListener('copilot-add-attachment', (event) => {
    void addConversationAttachment(event.detail?.attachment, event.detail?.conversationId);
  });
  document.addEventListener('copilot-update-attachment', (event) => {
    void updateConversationAttachment(event.detail?.id, event.detail?.patch, event.detail?.conversationId);
  });
  document.addEventListener('copilot-remove-attachment', (event) => {
    void removeConversationAttachment(event.detail?.id, event.detail?.conversationId);
  });
  document.addEventListener('copilot-open-previous', () => { void openPreviousConversation(); });
  // Le compositeur peut être déplacé dans Pédagogie IA. Le raccourci suit la zone de chat.
  const previousShortcut = (event) => {
    if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.metaKey || event.key !== 'Tab' || !keeper.previousId()) return;
    event.preventDefault();
    if (!event.repeat) void openPreviousConversation();
  };
  els.root.addEventListener('keydown', previousShortcut);
  els.chatArea?.addEventListener('keydown', previousShortcut);

  // [Claude] — 2026-10-03 — Un moment cité dans une réponse (« à 1:31 ») place la
  // vidéo de Pédagogie IA (pedagogie-tab.js écoute « pedagogie-seek »).
  els.messages?.addEventListener('click', (e) => {
    const extract = e.target.closest?.('.copilot-extract');
    if (extract) {
      document.dispatchEvent(new CustomEvent('pedagogie-play-extract', { detail: {
        path: extract.dataset.path, start: Number(extract.dataset.start), end: Number(extract.dataset.end) } }));
      return;
    }
    const time = e.target.closest?.('.copilot-time');
    if (!time) return;
    document.dispatchEvent(new CustomEvent('pedagogie-seek', { detail: { seconds: Number(time.dataset.seconds) } }));
  });

  // [Claude] — 2026-11-10 — Pédagogie IA n'envoie cet événement que pour dire qu'aucun tutoriel
  // n'est plus ouvert. La conversation en cours reste ouverte (avant : remplacée par une neuve).
  document.addEventListener('pedagogie-selection-change', (e) => {
    const path = e.detail?.path || null;
    const previous = availableTutorialPath;
    availableTutorialPath = path;
    if (path) { onContextEvent('announce', sourceFromKey(path)); return; }
    if (previous) onContextEvent('closed', sourceFromKey(previous));
    else refreshComposerForMode();
  });

  // [Claude] — 2026-09-25 — « Copilote IA » depuis Pédagogie : mode tutoriel, avec son contexte.
  // [Claude] — 2026-11-10 — Cet événement part à CHAQUE retour sur Pédagogie IA (announcedPath y
  // est remis à zéro) : c'est une annonce, pas une demande. Un échange en cours n'est plus remplacé.
  document.addEventListener('copilot-open-tutorial', (e) => {
    const path = e.detail?.path;
    if (!path) return;
    availableTutorialPath = path;
    onContextEvent('announce', sourceFromKey(path));
  });

  document.addEventListener('copilot-switch-to-session', (e) => {
    const sessionContext = e.detail;
    if (!sessionContext?.sessionId) return;
    switchToSessionMode(sessionContext);
  });

  document.addEventListener('cover-replay-transposition', () => {
    const replay = readCopilotContext('cover-replay');
    for (const panel of els.messages?.querySelectorAll('.cover-analysis') || []) {
      const current = coverCards.get(panel);
      if (current && current.shift !== (replay?.path && replay.path === current.analysis.path ? replay.shift : 0)) {
        panel.replaceWith(coverCard(current.analysis));
      }
    }
  });

  // Lecture d'un exemple commencée / finie (main.js).
  document.addEventListener('copilot-example-state', (e) => {
    const { id, playing } = e.detail || {};
    if (playing) {
      playingExampleId = id;
      examplePaused = false;
      exampleProgress = null;
    } else if (playingExampleId === id) {
      playingExampleId = null;
      examplePaused = false;
      exampleProgress = null;
    }
    refreshExampleCards();
  });
  // [Claude] — 2026-10-03 — Sa position, toutes les 250 ms (main.js) : la barre la suit.
  document.addEventListener('copilot-example-progress', (e) => {
    const { id, position, duration, paused } = e.detail || {};
    if (!id || id !== playingExampleId) return;
    exampleProgress = { id, position: Number(position) || 0, duration: Number(duration) || 0 };
    examplePaused = Boolean(paused);
    refreshExampleCards();
    refreshTakePlayers(els.root?.ownerDocument, playingExampleId, exampleProgress, examplePaused);
    refreshExampleTransport();
    refreshProposalChordGrids(els.messages,playingExampleId,exampleProgress);
  });
  document.addEventListener('copilot-example-frame', (e) => {
    if (e.detail?.id !== playingExampleId) return;
    refreshTakeCursor(els.root?.ownerDocument, e.detail.id, e.detail.position);
    refreshProposalChordGrids(els.messages,playingExampleId,{...exampleProgress,position:e.detail.position});
  });

  document.addEventListener('copilot-send-message', async (e) => {
    const message = e.detail?.message;
    if (!message || !els.input) return;
    // La conversation demandée juste avant (« Copilote » d'une session) doit être ouverte.
    await transition;
    // Rien n'est écrasé : si une réponse est attendue ou si quelque chose est déjà dans la case,
    // la question proposée attend dans la case quand elle est libre, sinon elle n'est pas envoyée.
    if (turnBusy || liveTake.isCapturing() || draftTake) {
      if (!els.input.value.trim()) { els.input.value = String(message); autoGrowInput(); keeper.setDraft(els.input.value); }
      if (turnBusy) renderReviewButton('Une réponse est encore attendue. Ta question reste dans la case.');
      return;
    }
    await runCopilotTurn(String(message));
  });

  // Quand la clé API est configurée/enregistrée alors que l'onglet est déjà
  // affiché (mode sans clé), on réactive le chat sans recharger la page.
  // [Claude] — 2026-11-10 — Changer de modèle ou de clé ne touche PAS à la conversation (avant :
  // chaque enregistrement des réglages en ouvrait une neuve, et l'échange en cours disparaissait).
  document.addEventListener('app-ai-config-saved', () => {
    if (!hasAIKey()) return;
    inOrder(async () => {
      if (!keeper.current()) adoptConversation(await keeper.restoreLast());
      // Même oubli ici autrefois : sans showChatArea(), enregistrer une clé depuis l'écran
      // « Assistant IA non configuré » n'affichait jamais le chat.
      refreshConversationView();
      await renderHistoryList();
    });
  });

  // Rafraîchit la liste d'historique quand une conversation est sauvegardée.
  document.addEventListener('copilot-history-saved', async () => {
    await renderHistoryList();
  });

  // Le bouton "Ouvrir les réglages" de l'écran "pas de clé" doit ouvrir la
  // modale de configuration API, gérée par main.js.
  document.getElementById('copilot-settings-btn')?.addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('app-open-ai-settings'));
  });

  // Au chargement : prisme 1 (autonome) par défaut. [Claude] — 2026-10-03 — Aucun tuto
  // n'est ouvert au démarrage (la liste qu'on lisait ici, dans le tiroir « Mes tutoriels »,
  // est retirée) : Pédagogie IA l'annonce quand on en ouvre un.
  // [Claude] — 2026-11-10 — Au démarrage : le dernier échange ouvert et son brouillon (avant :
  // toujours une conversation neuve ; ce qu'on était en train d'écrire était perdu). L'historique
  // (fichiers) ne doit jamais empêcher la conversation de s'afficher.
  await inOrder(async () => {
    let entry = null;
    try { entry = await keeper.restoreLast(); } catch (err) { console.warn('[Copilot] Dernière conversation non retrouvée :', err); }
    if (!entry) entry = await keeper.startNew(sourceFromKey(AUTONOMOUS_HISTORY_KEY));
    adoptConversation(entry);
    // [Astra round 3] — showChatArea() manquait sur ce chemin : avec une clé configurée, les deux
    // blocs restaient masqués (refreshConversationView l'appelle).
    refreshConversationView();
  });
  await renderHistoryList().catch((err) => console.warn('[Copilot] Liste des conversations indisponible :', err));
}
