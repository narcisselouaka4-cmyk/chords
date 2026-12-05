// Une liste explicite, même vide, prime sur l'ancienne source de la conversation.
export const AUTONOMOUS_KEY = '__copilot_autonomous__';
export const autonomousSource = () => ({ kind: 'autonomous', key: AUTONOMOUS_KEY });

export function sourceFromKey(key, extra = {}) {
  const value = String(key || '');
  if (!value || value === AUTONOMOUS_KEY) return autonomousSource();
  if (value.startsWith('exercice:')) return { ...extra, kind: 'exercise', key: value };
  if (/^(?:\/|[A-Za-z]:[\\/])/.test(value)) return { ...extra, kind: 'tutorial', key: value };
  return { ...extra, kind: 'session', key: value };
}

const kinds = ['tutorial', 'youtube', 'session', 'take', 'studio', 'analysis', 'exercise'];
const statuses = ['pending', 'processing', 'ready', 'failed'];

/** Une référence peut inclure un contexte déjà calculé : { key, context }. */
export function attachmentKey(attachment) {
  return typeof attachment?.ref === 'object' ? attachment.ref?.key : attachment?.ref;
}

export function matchesAttachmentSource(attachment, source) {
  if (attachment.kind === source?.kind && attachmentKey(attachment) === source.key) return true;
  // [Claude] — 2026-12-04 — Une vidéo jointe par le « + » porte sa clé de contenu ; Pédagogie IA annonce le tuto par son
  // chemin. C'est le même tuto quand le chemin joint est celui qui s'ouvre.
  return source?.kind === 'tutorial' && ['tutorial', 'youtube'].includes(attachment.kind)
    && typeof attachment.ref === 'object' && Boolean(attachment.ref?.path) && attachment.ref.path === source.key;
}

export function attachmentsOf(history) {
  if (Array.isArray(history?.attachments)) return history.attachments;
  const source = history?.source?.key ? sourceFromKey(history.source.key, history.source) : sourceFromKey(history?.tutorialPath);
  if (source.kind === 'autonomous') return [];
  const ref = source.fingerprint ? { key: source.key, fingerprint: source.fingerprint } : source.key;
  const title = source.label || (source.kind === 'exercise' ? source.key.slice('exercice:'.length) : source.key.split(/[\\/]/).pop());
  return [{ id: `legacy:${source.kind}:${source.key}`, kind: source.kind, ref, title, status: 'ready',
    addedAt: history?.updatedAt || history?.messages?.[0]?.timestamp || null }];
}

/** Les mutations pures rendent une nouvelle liste. L'appelant fournit l'identifiant et la date. */
export function addAttachment(history, attachment) {
  const attachments = attachmentsOf(history);
  if (!attachment?.id || !kinds.includes(attachment.kind) || !attachmentKey(attachment)
      || attachments.some((item) => item.id === attachment.id)) return attachments;
  const { id, kind, ref, title = attachmentKey(attachment), addedAt = null } = attachment;
  const record = { id, kind, ref, title, addedAt, status: 'pending', ...attachmentPatch(attachment) };
  if (record.status !== 'failed' || record.error === null) delete record.error;
  return [...attachments, record];
}

function attachmentPatch({ ref, title, status, progress, error, step, keyboard }) {
  return {
    ...(attachmentKey({ ref }) ? { ref } : {}),
    ...(typeof title === 'string' ? { title } : {}),
    ...(statuses.includes(status) ? { status } : {}),
    ...(Number.isFinite(progress) ? { progress: Math.max(0, Math.min(1, progress)) } : {}),
    ...(typeof error === 'string' || error === null ? { error } : {}),
    ...(typeof step === 'string' ? { step } : {}),
    ...(typeof keyboard?.readable === 'boolean' && typeof keyboard.kind === 'string'
      ? { keyboard: { readable: keyboard.readable, kind: keyboard.kind, reason: keyboard.reason ?? null } } : {}),
  };
}

export function updateAttachment(history, id, patch) {
  const attachments = attachmentsOf(history);
  if (!patch || !attachments.some((item) => item.id === id)) return attachments;
  const change = attachmentPatch(patch);
  return attachments.map((item) => {
    if (item.id !== id) return item;
    const updated = { ...item, ...change };
    if (change.error === null || (change.status && change.status !== 'failed')) delete updated.error;
    return updated;
  });
}

export function removeAttachment(history, id) {
  const attachments = attachmentsOf(history);
  return attachments.some((item) => item.id === id) ? attachments.filter((item) => item.id !== id) : attachments;
}

export function tutorialsOf(history) {
  return attachmentsOf(history).filter((item) => item.kind === 'tutorial' || item.kind === 'youtube');
}

export function contextSourcesOf(history) {
  return attachmentsOf(history).filter((item) => item.status === 'ready' || item.status === 'processing');
}

/** En cas d'envoi groupé, la dernière carte du groupe est la plus récente. */
export function latestAttachment(attachments, matches) {
  return attachments.reduce((latest, item) => {
    if (!matches(item)) return latest;
    return !latest || (item.sentWith || '') >= (latest.sentWith || '') ? item : latest;
  }, null);
}
