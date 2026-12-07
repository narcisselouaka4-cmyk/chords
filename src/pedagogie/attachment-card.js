// [Claude] — 2026-12-05 — Carte d'une pièce jointe : la même dans le champ (avant l'envoi, avec sa croix) et dans la
// bulle du message qui l'a envoyée (Narcisse : « le lien doit partir dans le chat comme une image »).
const svg = (d, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  plus: svg('<path d="M12 5v14M5 12h14"/>', 17),
  video: svg('<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3"/>'),
  youtube: svg('<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>'),
  tutos: svg('<path d="M4 4h6v16H4zM14 4h6v16h-6z"/>'),
  session: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8M12 5v8M16 5v8"/>'),
  studio: svg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>'),
  analysis: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>'),
  take: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'),
  exercise: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>'),
  back: svg('<path d="M15 18l-6-6 6-6"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>', 14),
  chevron: svg('<path d="m6 9 6 6 6-6"/>', 14),
};
const KIND_ICON = { tutorial: 'video', youtube: 'youtube', session: 'session', take: 'take', studio: 'studio', analysis: 'analysis', exercise: 'exercise' };

/** Chemin d'une vidéo jointe, s'il est connu (pièce jointe récente ou ancienne conversation d'un tuto). */
export function attachmentPath(attachment) {
  const ref = attachment?.ref;
  const candidate = typeof ref === 'string' ? ref : ref?.path || ref?.key;
  return typeof candidate === 'string' && /[/\\]/.test(candidate) && /\.mp4$/i.test(candidate) ? candidate : null;
}

const partialReading = (attachment) => attachment.status === 'ready'
  && /^(Analysé jusqu’à |Passages analysés :)/.test(attachment.step || '');

export function statusText(a) {
  if (a.status === 'failed') return a.error || 'Échec';
  // 05/12 (Narcisse : « un nouvel utilisateur ne saurait pas ») : une vidéo prête dit où la regarder.
  const where = ['tutorial', 'youtube'].includes(a.kind) ? ' · à voir dans « Vue vidéo »' : '';
  if (a.status === 'ready') {
    if (partialReading(a)) return `${a.step}${where}`;
    return a.keyboard?.readable === false ? `Pas de clavier lumineux · lu par le son${where}` : `Prêt${where}`;
  }
  const pct = Number.isFinite(a.progress) && a.progress > 0 ? ` ${Math.round(a.progress * 100)} %` : '';
  if (a.kind === 'youtube' && /t[ée]l[ée]charg|download/i.test(String(a.step || ''))) return `Téléchargement${pct}`;
  return `${a.step && !/^Prêt$/.test(a.step) ? a.step : 'Analyse en cours'}${pct}`;
}

/** Carte d'une pièce jointe ; avec onRemove, une croix en haut à droite (au survol ou au clavier). */
export function attachmentCard(a, { onRemove = null } = {}) {
  const tutoKind = ['tutorial', 'youtube'].includes(a.kind) ? ' is-tuto' : '';
  const chip = document.createElement('div');
  chip.className = `copilot-attachment is-${a.status || 'pending'}${tutoKind}`;
  const icon = document.createElement('span');
  icon.className = 'copilot-attachment-icon';
  icon.innerHTML = ICONS[KIND_ICON[a.kind] || 'video'];
  const text = document.createElement('span');
  text.className = 'copilot-attachment-text';
  const title = document.createElement('span');
  title.className = 'copilot-attachment-title';
  title.textContent = a.title || 'Pièce jointe';
  const status = document.createElement('span');
  status.className = 'copilot-attachment-status';
  status.classList.toggle('is-coverage', partialReading(a));
  status.textContent = statusText(a);
  text.append(title, status);
  chip.append(icon, text);
  if (onRemove) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'copilot-attachment-remove';
    remove.innerHTML = ICONS.close;
    const label = `Retirer ${a.title || 'la pièce jointe'}`;
    remove.setAttribute('aria-label', label);
    remove.title = label;
    remove.onclick = onRemove;
    chip.append(remove);
  }
  if (a.status === 'processing' && Number.isFinite(a.progress)) {
    const bar = document.createElement('span');
    bar.className = 'copilot-attachment-progress';
    bar.style.setProperty('--progress', `${Math.max(0.04, Math.min(1, a.progress)) * 100}%`);
    chip.append(bar);
  }
  return chip;
}
