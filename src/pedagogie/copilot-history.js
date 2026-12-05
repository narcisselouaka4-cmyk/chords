// [Claude] — 2026-09-09 — Copilot IA : historique multi-conversations.
//
// Chaque conversation possède un identifiant unique (`conv_<timestamp>`). Le
// fichier JSON porte ce nom. On conserve un lien vers le tutoriel d'origine
// (ou le mode autonome) dans le champ `tutorialPath` du fichier.
//
// Le stockage utilise `window.electronAPI.files` (IPC main). Il ne passe PAS
// par localStorage : un transcript long dépasserait rapidement la capacité du
// stockage local, et l'historique doit survivre aux changements de localStorage.
//
// Ce module est pur : il ne connaît ni le modèle, ni l'API IA, ni l'UI. Il
// lit/écrit une structure JSON stable.

import { getUserDataDir } from './tutorial-library.js';
import { buildConversationMemory } from './copilot-memory.js';
import { MEMORY_FILE, PROFILE_FILE } from './copilot-profile.js';
import { attachmentsOf, AUTONOMOUS_KEY } from './conversation-attachments.js';

export const STORAGE_VERSION = 2;
export const COPILOT_DIR_NAME = 'PedagogieCopilot';
export const AUTONOMOUS_HISTORY_KEY = AUTONOMOUS_KEY;

function generateConversationId() {
  return `conv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Renvoie le chemin du dossier de persistance des conversations. */
async function getCopilotDir() {
  const home = await getUserDataDir();
  return `${home}/${COPILOT_DIR_NAME}`;
}

/** Renvoie le chemin absolu du fichier JSON pour un ID de conversation. */
export async function getHistoryFilePath(conversationId) {
  if (!conversationId) return null;
  const dir = await getCopilotDir();
  return `${dir}/${conversationId}.json`;
}

/** Assure que le dossier de stockage existe. */
async function ensureDir() {
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.ensureDir) return false;
  try {
    await api.ensureDir(await getCopilotDir());
    return true;
  } catch (err) {
    console.warn('[CopilotHistory] Impossible de créer le dossier :', err);
    return false;
  }
}

/**
 * Crée une nouvelle conversation vide et retourne son ID.
 *
 * @param {string} tutorialPath - chemin du tutoriel ou AUTONOMOUS_HISTORY_KEY
 * @returns {Promise<string|null>}
 */
export async function createConversation(tutorialPath) {
  if (!tutorialPath) return null;
  if (!(await ensureDir())) return null;
  // [Claude] — 2026-10-16 — Rien n'est ÉCRIT ici. Avant, ouvrir une conversation posait aussitôt un
  // fichier `messages: []` sur le disque : ouvrir l'onglet, changer de mode ou cliquer « Nouvelle
  // conversation » laissait chaque fois une conversation vide dans l'historique, qu'il fallait
  // supprimer à la main. Narcisse : « il ne doit plus y avoir aucune conversation vide ». Le fichier
  // naît au premier message réellement échangé (saveHistory). L'identifiant, lui, est rendu tout de
  // suite : l'écran n'a pas à attendre.
  return generateConversationId();
}

/** Prévient l'écran qu'une conversation vient d'être écrite ou supprimée. */
function dispatchHistorySaved(tutorialPath) {
  if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.dispatchEvent) {
    document.dispatchEvent(new CustomEvent('copilot-history-saved', { detail: { tutorialPath } }));
  }
}

/**
 * Charge une conversation par son ID.
 *
 * @param {string} conversationId
 * @returns {Promise<{conversationId: string, tutorialPath: string, messages: object[]}|null>}
 */
export async function loadHistory(conversationId) {
  if (!conversationId) return null;
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.readFile) return null;
  const filePath = await getHistoryFilePath(conversationId);
  if (!filePath) return null;
  try {
    const raw = await api.readFile(filePath);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.messages)) return null;
    // Réindexation des anciens échanges aussi : aucune migration destructive.
    return {
      conversationId, tutorialPath: parsed.tutorialPath || '', source: parsed.source?.key ? parsed.source : null,
      attachments: attachmentsOf(parsed), messages: parsed.messages, memory: buildConversationMemory(parsed.messages, { conversationId }),
    };
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.message?.includes('ENOENT')) return null;
    console.warn('[CopilotHistory] Chargement impossible :', err);
    return null;
  }
}

/**
 * Sauvegarde une conversation par son ID.
 *
 * @param {string} conversationId
 * @param {string} tutorialPath
 * @param {object[]} messages
 * @param {{source?: {kind: string, key: string, label?: string, fingerprint?: string}, attachments?: object[]}} [extra]
 *   [Claude] — 2026-11-10 — La source de la conversation (tutoriel, session, exercice), gardée
 *   avec elle : la rouvrir depuis l'historique ne la transforme plus en conversation libre.
 * @returns {Promise<boolean>}
 */
export async function saveHistory(conversationId, tutorialPath, messages, extra = {}) {
  if (!conversationId || !Array.isArray(messages)) return false;
  // Une liste explicite peut garder une pièce jointe avant le premier message, ou acter son retrait.
  if (messages.length === 0 && !Array.isArray(extra.attachments)) return false;
  if (!(await ensureDir())) return false;
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.writeFile) return false;
  const filePath = await getHistoryFilePath(conversationId);
  if (!filePath) return false;
  const payload = {
    version: STORAGE_VERSION,
    tutorialPath: tutorialPath || '',
    updatedAt: new Date().toISOString(),
    ...(extra?.source?.key ? { source: extra.source } : {}),
    attachments: attachmentsOf({ ...extra, tutorialPath, messages }),
    messages,
    memory: buildConversationMemory(messages,{conversationId}),
  };
  try {
    await api.writeFile(filePath, cloneablePayload(payload));
    dispatchHistorySaved(tutorialPath);
    return true;
  } catch (err) {
    console.warn('[CopilotHistory] Sauvegarde impossible :', err);
    return false;
  }
}

/**
 * [Claude] — 2026-12-05 — Narcisse a vu « Sauvegarde impossible : An object could not be cloned » : l'IPC n'accepte que
 * des données clonables. Un champ qui ne l'est pas (fonction, nœud, objet natif) est nommé dans la console, puis la
 * conversation est écrite sans lui (passage par JSON), au lieu de ne pas être écrite du tout.
 */
export function uncloneablePath(value, path = 'conversation', seen = new Set()) {
  if (value === null || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? path : null;
  if (seen.has(value)) return null;
  seen.add(value);
  try { structuredClone(value); return null; } catch { /* on cherche plus bas */ }
  for (const [key, child] of Object.entries(value)) {
    const found = uncloneablePath(child, `${path}.${key}`, seen);
    if (found) return found;
  }
  return path;
}

function cloneablePayload(payload) {
  try { structuredClone(payload); return payload; } catch { /* repli ci-dessous */ }
  console.warn('[CopilotHistory] Champ non enregistrable retiré :', uncloneablePath(payload));
  return JSON.parse(JSON.stringify(payload));
}

/**
 * [Claude] — 2026-11-10 — Les conversations réellement vides : un fichier LU correctement, dont la
 * liste de messages existe et ne contient rien. Avant, un fichier illisible (abîmé, format inconnu,
 * lecture en échec) passait pour « vide » et était supprimé au premier affichage de l'historique.
 * Un fichier qu'on ne sait pas lire n'est jamais supprimé d'office.
 *
 * @returns {Promise<{conversationId: string}[]>}
 */
export async function listEmptyConversations() {
  return (await listAllConversations()).filter((item) => item.empty === true);
}

/**
 * Supprime les conversations réellement vides (voir listEmptyConversations).
 * Retourne le nombre de conversations supprimées.
 *
 * @returns {Promise<number>}
 */
export async function deleteEmptyConversations() {
  let removed = 0;
  for (const item of await listEmptyConversations()) {
    const ok = await deleteConversation(item.conversationId);
    if (ok) removed += 1;
  }
  return removed;
}

/**
 * Supprime une conversation par son ID.
 *
 * @param {string} conversationId
 * @returns {Promise<boolean>}
 */
export async function deleteConversation(conversationId) {
  if (!conversationId) return false;
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.deleteFile) return false;
  const filePath = await getHistoryFilePath(conversationId);
  if (!filePath) return false;
  try {
    await api.deleteFile(filePath);
    dispatchHistorySaved('');
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.message?.includes('ENOENT')) return true;
    console.warn('[CopilotHistory] Suppression impossible :', err);
    return false;
  }
}

/**
 * Liste toutes les conversations enregistrées dans le dossier Copilot.
 * Retourne les métadonnées (clé d'origine, date, premier aperçu) sans charger
 * tout le contenu de chaque fichier.
 *
 * @returns {Promise<{conversationId: string, tutorialPath: string, updatedAt: string|null, preview: string}[]>}
 */
/**
 * [Claude] — 2026-10-16 — Un extrait lisible d'un message : sans markdown, sans retours à la ligne,
 * coupé sur un mot entier. Les réponses du Copilote commencent souvent par du gras ou une puce, et
 * l'aperçu montrait « **Dm7 → G7** • la 7e… » — illisible dans une liste.
 */
function cleanPreview(text, max) {
  const flat = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export async function listAllConversations() {
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.readDir) return [];
  const dir = await getCopilotDir();
  try {
    await ensureDir();
    const entries = await api.readDir(dir);
    const conversations = [];
    for (const entry of entries || []) {
      // Le dossier contient aussi les souvenirs et leurs copies de sûreté : ce ne sont pas des conversations.
      if (!entry.name?.endsWith('.json') || entry.name === PROFILE_FILE || entry.name === MEMORY_FILE || entry.name.startsWith('memories')) continue;
      const filePath = `${dir}/${entry.name}`;
      let updatedAt = null;
      let preview = '';
      let tutorialPath = '';
      let attachments = [];
      // [Claude] — 2026-10-16 — La PREMIÈRE QUESTION du pianiste titre la conversation : c'est elle
      // qu'il reconnaît, bien mieux que le début de la réponse. Le nombre d'échanges dit d'un coup
      // d'œil si la conversation a duré. L'aperçu (la réponse) reste, en seconde ligne.
      let title = '';
      let messageCount = 0;
      // Lu et vide (supprimable d'office), ou illisible (à garder : peut-être récupérable).
      let empty = false;
      let unreadable = false;
      try {
        const raw = await api.readFile(filePath);
        if (raw) {
          const parsed = JSON.parse(raw);
          // Un fichier JSON du dossier qui n'est pas une conversation (ni messages ni origine) est ignoré.
          if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.messages) && !('tutorialPath' in parsed))) continue;
          if (!Array.isArray(parsed.messages)) unreadable = true;
          else empty = parsed.messages.length === 0 && !(Array.isArray(parsed.attachments) && parsed.attachments.length);
          updatedAt = parsed.updatedAt || null;
          tutorialPath = parsed.tutorialPath || '';
          attachments = attachmentsOf(parsed);
          const messages = Array.isArray(parsed.messages) ? parsed.messages.filter((m) => !m.isTyping) : [];
          messageCount = messages.filter((m) => m.role === 'user' || m.role === 'assistant').length;
          title = cleanPreview(messages.find((m) => m.role === 'user')?.content, 90);
          preview = cleanPreview(messages.find((m) => m.role === 'assistant')?.content, 120);
        } else unreadable = true;
      } catch (_) {
        // Fichier illisible : on affiche quand même l'entrée, sans aperçu, et on ne le supprime pas.
        unreadable = true;
      }
      conversations.push({
        conversationId: entry.name.replace(/\.json$/, ''),
        tutorialPath,
        attachments,
        updatedAt,
        preview,
        title,
        messageCount,
        empty,
        unreadable,
      });
    }
    return conversations.sort((a, b) => {
      if (!a.updatedAt) return 1;
      if (!b.updatedAt) return -1;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });
  } catch (err) {
    console.warn('[CopilotHistory] Impossible de lister les conversations :', err);
    return [];
  }
}

/**
 * Détermine un libellé lisible pour une conversation.
 *
 * @param {string} tutorialPath
 * @returns {string}
 */
export function labelForConversationPath(tutorialPath) {
  if (!tutorialPath) return 'Conversation';
  if (tutorialPath === AUTONOMOUS_HISTORY_KEY) return 'Mode autonome';
  // [Claude] — 2026-09-25 — Conversation d'un exercice (« exercice:<titre> ») : le titre tel quel (C6/9 garde sa barre).
  if (tutorialPath.startsWith('exercice:')) return tutorialPath.slice('exercice:'.length) || 'Exercice';
  const name = tutorialPath.split('/').pop();
  return name || 'Tutoriel';
}

/** Texte complet à partager, sans les états d'attente ni les données internes. */
export function conversationToText(history) {
  const exchanges = (history?.messages || [])
    .filter((message) => !message.isTyping && ['user', 'assistant'].includes(message.role)
      && typeof message.content === 'string' && message.content.trim())
    .map((message) => `${message.role === 'user' ? 'Vous' : 'Copilote IA'} :\n${message.content.trim()}`);
  if (!exchanges.length) return '';
  return [`Conversation — Copilote IA`, labelForConversationPath(history.tutorialPath), ...exchanges].join('\n\n');
}

/**
 * Supprime l'ancien historique mono-conversation d'un tutoriel.
 * Utilisé pour la compatibilité ascendante : les anciens fichiers hashés sont
 * supprimés lors du premier chargement ; l'utilisateur peut alors créer une
 * nouvelle conversation multi-conversations.
 *
 * @param {string} tutorialPath
 * @returns {Promise<boolean>}
 */
export async function clearLegacyHistory(tutorialPath) {
  if (!tutorialPath || tutorialPath === AUTONOMOUS_HISTORY_KEY) return false;
  // Ancien nom de fichier : hash SHA-256 du chemin.
  const subtle = typeof window !== 'undefined' ? window.crypto?.subtle : crypto.subtle;
  const encoder = new TextEncoder();
  const hashBuffer = await subtle.digest('SHA-256', encoder.encode(tutorialPath));
  const bytes = new Uint8Array(hashBuffer);
  const hash = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const dir = await getCopilotDir();
  const legacyPath = `${dir}/${hash}.json`;
  const api = typeof window !== 'undefined' ? window.electronAPI?.files : null;
  if (!api?.deleteFile) return false;
  try {
    await api.deleteFile(legacyPath);
    return true;
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.message?.includes('ENOENT')) return true;
    console.warn('[CopilotHistory] Suppression legacy impossible :', err);
    return false;
  }
}
