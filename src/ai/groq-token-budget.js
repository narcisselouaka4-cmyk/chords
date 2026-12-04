/** Une reprise bornée d'un refus TPM Groq, sans toucher au contenu envoyé. */
export function groqBudgetRetry(baseUrl, body, status, text) {
  try {
    if (new URL(baseUrl).hostname !== 'api.groq.com' || status !== 413) return null;
  } catch { return null; }
  let message = text;
  try { message = JSON.parse(text)?.error?.message || text; } catch { /* texte brut */ }
  if (!/tokens per minute|\bTPM\b/i.test(message)) return null;
  const counts = /Limit\s+(\d+)\s*,\s*Requested\s+(\d+)/i.exec(message);
  if (!counts) return null;
  const limit = Number(counts[1]), requested = Number(counts[2]);
  const field = Number.isInteger(body.max_completion_tokens) ? 'max_completion_tokens' : 'max_tokens';
  const current = body[field];
  if (!Number.isSafeInteger(current) || current <= 0 || requested <= limit || limit <= 0) return null;
  // Le refus chiffre le dépassement. On retire cet excédent de la réserve
  // de sortie, plus une marge ; aucune estimation locale ne coupe le MIDI.
  const reduced = current - (requested - limit) - 128;
  if (reduced < 512 || reduced >= current) return null;
  return { ...body, [field]: reduced };
}

// [Claude] — 2026-12-04 — Banc réel sur Groq gratuit (gpt-oss-120b, 8 000 jetons par minute, entrée + réserve de
// réponse) : avec un vrai tuto joint, la requête pesait ~7 700 jetons avant la réponse ; toutes les questions avec tuto
// échouaient en « requête trop grosse » (déjà le cas avant le chantier). Avant l'envoi, on retire ce qui sert le moins à
// CETTE question, dans l'ordre : la bibliothèque de mouvements (sauf si la question en parle), l'outil d'harmonisation de
// mélodie (idem), puis la bibliothèque même si elle est évoquée, et enfin une partie de la réserve de réponse. Le contexte
// joint (tuto, session, exercice) et la conversation ne sont jamais coupés.
const GROQ_TPM = 8000;
const CHARS_PER_TOKEN = 3.2; // estimation prudente (français accentué, JSON des outils)
const MOVEMENTS = /\n\n## Bibliothèque de mouvements de référence\n[\s\S]*?(?=\n\n|$)/;
const ASKS_MOVEMENTS = /progression|encha[iî]n|mouvement|turnaround|passing|cadence|\bii\s*-?\s*v|\b2\s*-?\s*5|lick|montuno|biblioth[eè]que|riff|walk[- ]?up/i;
const ASKS_MELODY = /m[ée]lodie|melody|harmonis/i;

function estimate(body) {
  const field = Number.isInteger(body.max_completion_tokens) ? body.max_completion_tokens : body.max_tokens || 0;
  return Math.ceil(JSON.stringify({ messages: body.messages, tools: body.tools || [] }).length / CHARS_PER_TOKEN) + field;
}

export function fitGroqRequest(baseUrl, body, { limit = GROQ_TPM } = {}) {
  try { if (new URL(baseUrl).hostname !== 'api.groq.com') return body; } catch { return body; }
  if (!body || !Array.isArray(body.messages) || estimate(body) <= limit) return body;
  const asked = String([...body.messages].reverse().find((m) => m.role === 'user')?.content || '');
  let next = { ...body, messages: body.messages.map((m) => ({ ...m })) };
  const system = next.messages.find((m) => m.role === 'system');
  const dropMovements = () => { if (system && MOVEMENTS.test(system.content)) system.content = system.content.replace(MOVEMENTS, ''); };
  const dropTool = (name) => { if (next.tools) next.tools = next.tools.filter((t) => t?.function?.name !== name); };
  const steps = [
    () => { if (!ASKS_MOVEMENTS.test(asked)) dropMovements(); },
    () => { if (!ASKS_MELODY.test(asked)) dropTool('play_melody_chords'); },
    dropMovements,
  ];
  for (const step of steps) {
    if (estimate(next) <= limit) return next;
    step();
  }
  const field = Number.isInteger(next.max_completion_tokens) ? 'max_completion_tokens' : 'max_tokens';
  const over = estimate(next) - limit;
  if (over > 0 && Number.isInteger(next[field])) next = { ...next, [field]: Math.max(700, next[field] - over) };
  return next;
}
