// [Claude] — 2026-11-11 — Mémoire automatique, maîtrisée (évolution de l'ADR-070, voir ADR-073).
//
// Narcisse (10/11) : « mémoriser automatiquement les éléments importants qui méritent de l'être ».
// Le modèle PROPOSE un souvenir pendant la conversation normale (outil `remember`, sans appel
// réseau de plus) ; l'application DÉCIDE, de façon déterministe, avant d'écrire quoi que ce soit :
//   - la citation doit se retrouver dans un message DU PIANISTE de cet échange — jamais une
//     phrase de l'assistant, jamais une théorie avancée par le modèle ;
//   - une circonstance du moment (« aujourd'hui », « pour cette fois ») n'est pas un souvenir durable ;
//   - rien qui ressemble à un secret ou à un chemin de fichier ;
//   - un souvenir oublié par le pianiste ne revient pas à partir de la même phrase ;
//   - pas de doublon ; une consigne plus récente remplace l'ancienne sur le même sujet.

import { forgetAutoItem, forgottenMemory, memoryPrint, memoryTombstone, mutateAutoItems, plainMemory as plain } from './copilot-profile.js';

export const MEMORY_KINDS = ['preference', 'niveau', 'objectif', 'repertoire', 'materiel', 'pratique'];
const KIND_LABELS = { preference: 'préférence', niveau: 'niveau', objectif: 'objectif', repertoire: 'répertoire', materiel: 'matériel', pratique: 'habitude de travail' };

/** Outil proposé au modèle. L'application valide chaque appel avant d'enregistrer. */
export const REMEMBER_TOOL = {
  type: 'function',
  function: {
    name: 'remember',
    description: 'Propose de retenir, pour les prochaines conversations, une information durable que LE PIANISTE vient de dire sur lui-même : son niveau, son instrument, son objectif, son répertoire, une préférence stable. Jamais une circonstance du jour, jamais ta propre analyse, jamais une proposition que tu as faite. À utiliser rarement : seulement si cela aidera vraiment plus tard.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: 'Le souvenir, en une phrase courte à la troisième personne (« Joue sur un clavier 88 touches »).' },
        quote: { type: 'string', description: 'Les mots EXACTS du pianiste, recopiés de son message, qui le prouvent.' },
        kind: { type: 'string', enum: MEMORY_KINDS, description: 'Nature du souvenir.' },
        scope: { type: 'string', enum: ['durable', 'session'], description: '« durable » si cela vaut pour les prochaines conversations ; « session » si cela ne vaut que pour aujourd’hui.' },
        replaces: { type: 'string', description: 'Facultatif : le texte exact d’un souvenir déjà retenu que celui-ci contredit et remplace.' },
      },
      required: ['text', 'quote', 'kind', 'scope'],
    },
  },
};

/** Consigne courte ajoutée au contexte quand l'outil est disponible. */
export const REMEMBER_GUIDANCE = 'Mémoire : si le pianiste dit sur lui-même quelque chose de durable et utile pour plus tard (niveau, instrument, objectif, répertoire, préférence stable), appelle remember avec ses mots exacts. Ne retiens ni une circonstance du jour, ni tes propres suppositions, ni tes propositions. N’annonce pas toi-même que c’est retenu : l’application l’affiche.';

// Une tournure qui borne la phrase à aujourd'hui : ce n'est pas une préférence durable.
const MOMENT = /\b(aujourd'hui|ce (?:soir|matin|midi)|cet(?:te)? (?:apres-midi|fois|semaine|seance|session)|pour (?:cette fois|l'instant|le moment|ce morceau|cette prise|ce passage|cet exercice)|la,? (?:maintenant|tout de suite)|en ce moment|juste (?:la|ici|pour)|exceptionnellement|pour une fois|tout a l'heure|demain|today|tonight|tomorrow|this (?:morning|evening|week|time|session)|for now)\b/;
// Ce qui ne doit jamais entrer dans la mémoire.
const SECRET = /\b(sk-[a-z0-9_-]{8,}|gsk_[a-z0-9]{8,}|api[_ -]?key|cle (?:api|secrete)|mot de passe|password|passwd|token|bearer\s+[a-z0-9._-]{8,}|iban|numero de carte)\b|[a-z0-9_-]{32,}/i;
const FILE_PATH = /(?:^|[\s"'(=])(?:file:\/\/|[a-z]:[\\/]|(?:~|\.{1,2})?[\\/][a-z._]|[\w.-]+[\\/][\w.-]+[\\/][\w.-])/i;

// Mots de reformulation permis dans le texte d'un souvenir sans figurer dans la phrase du pianiste
// (« Niveau intermédiaire », « Joue sur… », « Préfère… ») : ils disent la NATURE, pas le contenu.
const FRAMING = new Set(['pianiste', 'niveau', 'joue', 'jouer', 'prefere', 'preferer', 'aime', 'souhaite', 'veut', 'objectif',
  'prepare', 'travaille', 'travailler', 'utilise', 'possede', 'depuis', 'style', 'repertoire', 'clavier', 'piano', 'garder',
  'toujours', 'plutot', 'mieux', 'souvent', 'habitude', 'avec', 'pour', 'dans', 'sans', 'sous', 'plus', 'moins', 'apprend', 'debute']);
const contentWords = (value) => (plain(value).match(/[a-z0-9#]{4,}/g) || []).map((w) => w.replace(/s$/, ''));

/**
 * Le texte du souvenir reprend-il les mots du pianiste ? Au moins 70 % de ses mots de contenu
 * doivent se trouver dans son message, et au moins un. Sinon le modèle pourrait faire passer
 * n'importe quelle consigne pour une « déclaration du pianiste » en citant un bout de phrase réel.
 */
function textMatchesPianist(text, sourceText) {
  const said = new Set(contentWords(sourceText));
  const words = contentWords(text).filter((w) => !FRAMING.has(w));
  if (!words.length) return contentWords(text).some((w) => said.has(w));
  return words.filter((w) => said.has(w)).length / words.length >= 0.7;
}

/**
 * Valide un souvenir proposé par le modèle.
 * @param {object|string} candidate arguments de l'outil `remember`
 * @param {{messages: object[], forgotten?: object[]}} context
 */
export function proposeAutoMemory(candidate, { messages = [], forgotten = [] } = {}) {
  const refuse = (reason, detail) => ({ ok: false, reason, detail });
  let input = candidate;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch (_) { return refuse('arguments', 'Arguments illisibles.'); } }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return refuse('arguments', 'Arguments attendus : un objet.');
  const unknown = Object.keys(input).filter((key) => !['text', 'quote', 'kind', 'scope', 'replaces'].includes(key));
  if (unknown.length) return refuse('arguments', `Argument inconnu : ${unknown.join(', ')}.`);
  const text = typeof input.text === 'string' ? input.text.replace(/\s+/g, ' ').trim() : '';
  const quote = typeof input.quote === 'string' ? input.quote.replace(/\s+/g, ' ').trim() : '';
  if (text.length < 4 || text.length > 300) return refuse('texte', 'Le souvenir doit faire de 4 à 300 caractères.');
  if (quote.length < 6 || quote.length > 400) return refuse('citation', 'La citation doit faire de 6 à 400 caractères.');
  if (/[!?]\s+|\.\s+\p{Lu}/u.test(text)) return refuse('texte', 'Le souvenir tient en une phrase.');
  if (!MEMORY_KINDS.includes(input.kind)) return refuse('nature', 'Nature du souvenir inconnue.');
  if (!['durable', 'session'].includes(input.scope)) return refuse('portee', 'Portée inconnue.');
  if (SECRET.test(plain(text)) || SECRET.test(plain(quote)) || FILE_PATH.test(text) || FILE_PATH.test(quote)) {
    return refuse('secret', 'Un secret ou un chemin de fichier ne se mémorise pas.');
  }

  // La preuve : la citation, dans un message du pianiste de CET échange.
  const wanted = plain(quote);
  const list = (Array.isArray(messages) ? messages : []).filter((m) => m && !m.isTyping);
  const source = list.findLast((m) => m.role === 'user' && typeof m.content === 'string' && plain(m.content).includes(wanted));
  if (!source) {
    const fromAssistant = list.some((m) => m.role === 'assistant' && typeof m.content === 'string' && plain(m.content).includes(wanted));
    return refuse(fromAssistant ? 'assistant' : 'citation', fromAssistant ? 'Cette phrase vient de l’assistant, pas du pianiste.' : 'Citation introuvable dans les messages du pianiste.');
  }
  // [Claude] — 2026-11-11 — Revue indépendante : la citation seule ne suffit pas, le TEXTE retenu doit
  // dire ce que le pianiste a dit (sinon une consigne injectée passerait pour une de ses déclarations).
  if (!textMatchesPianist(text, source.content)) return refuse('texte', 'Le souvenir ne reprend pas ce que le pianiste a dit.');
  // Une circonstance du moment n'est pas généralisée, quoi qu'en dise le modèle.
  const phrase = plain(source.content).split(/[.!?;]\s+/).findLast((part) => part.includes(wanted)) || wanted;
  if (input.scope === 'session' || MOMENT.test(phrase) || MOMENT.test(plain(text))) {
    return refuse('ponctuel', 'Cela ne vaut que pour maintenant : rien n’est retenu durablement.');
  }

  const saidAt = Date.parse(source.timestamp) ? source.timestamp : null;
  const entry = {
    id: `memo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    text, kind: input.kind, at: saidAt || new Date().toISOString(), quote,
  };
  if (forgottenMemory(forgotten, entry, saidAt)) return refuse('oublie', 'Le pianiste a demandé d’oublier ce souvenir.');
  return { ok: true, entry, saidAt, replaces: typeof input.replaces === 'string' ? input.replaces : null };
}

function memoryTopic({ kind, text }) {
  const value = plain(text);
  if (kind === 'niveau') return 'level';
  if (kind === 'materiel' && /\b(?:clavier|keyboard|piano numerique|\d{2} touches)\b/.test(value)) return 'keyboard';
  if (kind === 'preference') {
    if (/\b(?:reponses?|explications?)\b.*\b(?:courtes?|longues?|detaillees?|concises?)\b/.test(value)) return 'answer-length';
    if (/\b(?:noms? des notes|notation|solfege)\b.*\b(?:latin|anglais|degres)\b/.test(value)) return 'notation';
    if (/\b(?:reponses?|explications?)\b.*\ben (?:anglais|francais)\b/.test(value)) return 'answer-language';
  }
  return null;
}

export async function saveAutoMemory(proposal) {
  if (!proposal?.ok) return { ok: false, error: 'Souvenir non validé.' };
  const { entry, saidAt, replaces } = proposal;
  return mutateAutoItems((items, forgotten) => {
    if (forgottenMemory(forgotten, entry, saidAt)) return { ok: false, error: 'Ce souvenir a été oublié.' };
    const same = items.find((item) => memoryPrint(item.text) === memoryPrint(entry.text)
      || (item.quote && memoryPrint(item.quote) === memoryPrint(entry.quote)));
    const topic = memoryTopic(entry);
    const replaced = items.filter((item) => item !== same && ((topic && topic === memoryTopic(item))
      || (replaces && item.kind === entry.kind && memoryPrint(replaces) === memoryPrint(item.text))));
    const related = [same, ...replaced].filter(Boolean);
    if (related.some((item) => Date.parse(item.at) > Date.parse(entry.at))) return { value: { skipped: true } };
    if (same && !replaced.length && same.at === entry.at) return { value: { entry: same, created: false } };
    const stored = same ? { ...entry, id: same.id } : entry;
    return {
      items: [stored, ...items.filter((item) => !related.includes(item))],
      forgotten: [...forgotten, ...replaced.map((item) => memoryTombstone(item, entry.at))],
      value: { entry: stored, created: !same },
    };
  });
}

export const undoAutoMemory = forgetAutoItem;

/** Ce que le pianiste lit sous la réponse quand un souvenir vient d'être retenu. */
export function memoryNoticeText(entry) {
  return `Retenu pour nos prochaines conversations (${KIND_LABELS[entry.kind] || 'souvenir'}) : « ${entry.text} »`;
}
