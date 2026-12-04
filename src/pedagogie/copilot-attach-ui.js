// [Claude] — 2026-12-04 — Interface des pièces jointes du Copilote (maquettes validées par Narcisse le 04/12).
//   - « + » en bas à gauche du champ : une liste qui s'ouvre DANS le champ, comme dans Claude Code ; une entrée ouvre sa
//     sous-liste au même endroit (Mes tutos, Mon jeu, Studio, Analyse) ou un champ (YouTube).
//   - Les pièces jointes de la conversation, au-dessus du texte : titre, état (analyse, prêt, échec), retrait.
//   - « Vue tuto » en haut à droite, une seule fois (règle « aucune répétition ») : ouvre Pédagogie IA sur le tuto joint ;
//     plusieurs tutos → la liste. Dans la vue : « Retour au chat » et un onglet par tuto de la conversation.
// La logique vit dans copilot-attach.js (B2) ; ce module ne fait que l'afficher.
import {
  attachAnalysisGrid, attachAnalyzedTutorial, attachSession, attachStudioTrack, attachVideoFile, attachYoutube,
  listAnalysisGrids, listAnalyzedTutorials, listMyPlaying, listStudioTracks, sendToAnalysis, sendToStudio,
} from './copilot-attach.js';
import { getConversationAttachments, removeConversationAttachment } from './copilot-tab.js';

const svg = (d, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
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

// Les entrées du « + », dans l'ordre des maquettes. « Jouer maintenant » reste le bouton « Qu'en penses-tu ? » du champ :
// pas de seconde entrée pour la même chose.
const ENTRIES = [
  { id: 'video', label: 'Vidéo', hint: 'Un fichier MP4 de tuto', run: () => attachVideoFile() },
  { id: 'youtube', label: 'Lien YouTube', hint: 'Colle l’adresse d’une vidéo', sub: 'youtube' },
  { id: 'tutos', label: 'Mes tutos', hint: 'Un tuto déjà analysé', sub: 'tutos' },
  { id: 'session', label: 'Mon jeu', hint: 'Une session MIDI enregistrée', sub: 'session' },
  { id: 'studio', label: 'Morceau du Studio', hint: 'Un morceau importé, ou une de ses pistes', sub: 'studio' },
  { id: 'analysis', label: 'Grille d’Analyse', hint: 'Les accords relevés d’un morceau', sub: 'analysis' },
];
const SUBS = {
  tutos: { title: 'Mes tutos', empty: 'Aucun tuto analysé pour l’instant. Joins une vidéo : elle sera analysée ici.',
    list: async () => (await listAnalyzedTutorials()).map((t) => ({ id: t.key, title: t.title, meta: [duration(t.duration), day(t.analyzedAt)] })),
    pick: (item) => attachAnalyzedTutorial(item.id) },
  session: { title: 'Mon jeu', empty: 'Aucune session enregistrée. Pour jouer maintenant, utilise « Qu’en penses-tu ? ».',
    list: async () => (await listMyPlaying()).map((s) => ({ id: s.id, title: s.title, meta: [day(s.date), duration(s.duration)] })),
    pick: (item) => attachSession(item.id) },
  studio: { title: 'Morceau du Studio', empty: 'Aucun morceau importé dans le Studio.',
    list: async () => (await listStudioTracks()).flatMap((t) => [
      { id: t.id, title: t.title, meta: [duration(t.duration)] },
      ...(t.stems || []).map((stem) => ({ id: t.id, stem: stem.id, title: `${t.title} · ${stem.title}`, meta: ['piste séparée'], nested: true })),
    ]),
    pick: (item) => attachStudioTrack(item.id, item.stem || null) },
  analysis: { title: 'Grille d’Analyse', empty: 'Aucune grille relevée dans l’onglet Analyse.',
    list: async () => (await listAnalysisGrids()).map((g) => ({ id: g.id, title: g.title, meta: [day(g.date), duration(g.duration)] })),
    pick: (item) => attachAnalysisGrid(item.id) },
};

function duration(seconds) {
  const s = Math.round(Number(seconds) || 0);
  return s > 0 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
}
function day(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '';
}
function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
function iconButton(className, icon, label) {
  const button = el('button', className);
  button.type = 'button';
  button.innerHTML = icon;
  button.setAttribute('aria-label', label);
  button.title = label;
  return button;
}

/** Chemin d'une vidéo jointe, s'il est connu (pièce jointe récente ou ancienne conversation d'un tuto). */
export function attachmentPath(attachment) {
  const ref = attachment?.ref;
  const candidate = typeof ref === 'string' ? ref : ref?.path || ref?.key;
  return typeof candidate === 'string' && /[/\\]/.test(candidate) && /\.mp4$/i.test(candidate) ? candidate : null;
}
const isTuto = (a) => ['tutorial', 'youtube'].includes(a?.kind) && a.status === 'ready' && attachmentPath(a);

function statusText(a) {
  if (a.status === 'failed') return a.error || 'Échec';
  if (a.status === 'ready') return a.keyboard?.readable === false ? 'Pas de clavier lumineux à l’écran · lu par le son' : 'Prêt';
  const pct = Number.isFinite(a.progress) && a.progress > 0 ? ` ${Math.round(a.progress * 100)} %` : '';
  if (a.kind === 'youtube' && /t[ée]l[ée]charg|download/i.test(String(a.step || ''))) return `Téléchargement${pct}`;
  return `${a.step && !/^Prêt$/.test(a.step) ? a.step : 'Analyse en cours'}${pct}`;
}

export function mountCopilotAttachUi(root = document.getElementById('practice-view-copilot')) {
  const composer = root?.querySelector('.tr-composer');
  const tools = composer?.querySelector('.tr-composer-tools');
  const input = composer?.querySelector('#copilot-input');
  if (!composer || !tools || !input || composer.querySelector('.copilot-plus-btn')) return;

  let lastAttachments = [];

  // ── « + » et sa liste, dans le champ ──────────────────────────────────────────────────────────
  const plus = iconButton('copilot-plus-btn', ICONS.plus, 'Joindre à la conversation');
  plus.setAttribute('aria-haspopup', 'menu');
  plus.setAttribute('aria-expanded', 'false');
  tools.prepend(plus);
  const menu = el('div', 'copilot-plus-menu');
  menu.hidden = true;
  menu.id = 'copilot-plus-menu';
  plus.setAttribute('aria-controls', menu.id);
  const strip = el('div', 'copilot-attachments');
  strip.setAttribute('aria-label', 'Pièces jointes de la conversation');
  strip.hidden = true;
  composer.insertBefore(menu, input);
  composer.insertBefore(strip, input);

  const close = ({ focus = false } = {}) => {
    menu.hidden = true;
    plus.setAttribute('aria-expanded', 'false');
    composer.classList.remove('has-plus-menu');
    if (focus) plus.focus();
  };
  const run = async (task) => {
    close();
    try { await task(); } catch (err) { console.warn('[Copilote] pièce jointe :', err); }
    input.focus();
  };

  function showRoot() {
    menu.replaceChildren();
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Joindre à la conversation');
    for (const entry of ENTRIES) {
      const item = el('button', 'copilot-plus-item');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.innerHTML = ICONS[entry.id];
      item.append(el('span', 'copilot-plus-label', entry.label), el('span', 'copilot-plus-hint', entry.hint));
      item.onclick = () => (entry.sub ? showSub(entry.sub) : run(entry.run));
      menu.append(item);
    }
  }

  function subHeader(title) {
    const head = el('div', 'copilot-plus-head');
    const back = iconButton('copilot-plus-back', ICONS.back, 'Revenir à la liste');
    back.onclick = () => { showRoot(); menu.querySelector('button')?.focus(); };
    head.append(back, el('span', '', title));
    return head;
  }

  async function showSub(kind) {
    menu.replaceChildren();
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', kind === 'youtube' ? 'Lien YouTube' : SUBS[kind].title);
    if (kind === 'youtube') {
      const form = el('form', 'copilot-plus-youtube');
      const field = el('input');
      field.type = 'url';
      field.placeholder = 'https://www.youtube.com/watch?v=…';
      field.setAttribute('aria-label', 'Adresse de la vidéo YouTube');
      const go = el('button', 'tr-button tr-primary', 'Joindre');
      go.type = 'submit';
      form.append(field, go);
      form.onsubmit = (event) => {
        event.preventDefault();
        const url = field.value.trim();
        if (url) void run(() => attachYoutube(url));
      };
      menu.append(subHeader('Lien YouTube'), form, el('p', 'copilot-plus-note', 'La vidéo est téléchargée puis analysée comme un tuto.'));
      field.focus();
      return;
    }
    const sub = SUBS[kind];
    const listBox = el('div', 'copilot-plus-list');
    listBox.append(el('p', 'copilot-plus-note', 'Chargement…'));
    menu.append(subHeader(sub.title), listBox);
    menu.querySelector('.copilot-plus-back')?.focus();
    const items = await sub.list().catch(() => []);
    listBox.replaceChildren();
    if (!items.length) { listBox.append(el('p', 'copilot-plus-note', sub.empty)); return; }
    for (const item of items) {
      const row = el('button', `copilot-plus-item is-pick${item.nested ? ' is-nested' : ''}`);
      row.type = 'button';
      row.append(el('span', 'copilot-plus-label', item.title), el('span', 'copilot-plus-hint', item.meta.filter(Boolean).join(' · ')));
      row.onclick = () => run(() => sub.pick(item));
      listBox.append(row);
    }
  }

  plus.onclick = () => {
    if (!menu.hidden) { close(); return; }
    showRoot();
    menu.hidden = false;
    composer.classList.add('has-plus-menu');
    plus.setAttribute('aria-expanded', 'true');
    menu.querySelector('button')?.focus();
  };
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close({ focus: true }); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const items = [...menu.querySelectorAll('.copilot-plus-item')];
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!menu.hidden && !menu.contains(event.target) && !plus.contains(event.target)) close();
  });

  // ── Pièces jointes de la conversation ─────────────────────────────────────────────────────────
  function renderStrip(attachments) {
    strip.replaceChildren();
    const routesAfter = [];
    const shown = (attachments || []).filter((a) => a && !String(a.id || '').startsWith('legacy:'));
    strip.hidden = !shown.length;
    for (const a of shown) {
      const tutoKind = ['tutorial', 'youtube'].includes(a.kind) ? ' is-tuto' : '';
      const chip = el('div', `copilot-attachment is-${a.status || 'pending'}${tutoKind}`);
      const icon = el('span', 'copilot-attachment-icon');
      icon.innerHTML = ICONS[KIND_ICON[a.kind] || 'video'];
      const text = el('span', 'copilot-attachment-text');
      text.append(el('span', 'copilot-attachment-title', a.title || 'Pièce jointe'), el('span', 'copilot-attachment-status', statusText(a)));
      const remove = iconButton('copilot-attachment-remove', ICONS.close, `Retirer ${a.title || 'la pièce jointe'}`);
      remove.onclick = () => { void removeConversationAttachment(a.id); };
      chip.append(icon, text, remove);
      if (a.status === 'processing' && Number.isFinite(a.progress)) {
        const bar = el('span', 'copilot-attachment-progress');
        bar.style.setProperty('--progress', `${Math.max(0.04, Math.min(1, a.progress)) * 100}%`);
        chip.append(bar);
      }
      strip.append(chip);
      // Vidéo sans clavier lumineux : les deux chemins, directement (Narcisse, 04/12).
      const path = attachmentPath(a);
      if (a.status === 'ready' && a.keyboard?.readable === false && path) {
        const routes = el('div', 'copilot-attachment-routes is-tuto');
        routes.append(el('span', 'copilot-attachment-routes-title', `${a.title} :`));
        const grid = el('button', 'copilot-attachment-route', 'Relever les accords dans Analyse');
        grid.type = 'button';
        grid.onclick = () => { void sendToAnalysis(path); };
        const stems = el('button', 'copilot-attachment-route', 'Isoler une piste dans le Studio');
        stems.type = 'button';
        stems.onclick = () => { void sendToStudio(path); };
        routes.append(grid, stems);
        routesAfter.push(routes);
      }
    }
    // Les chemins d'une vidéo sans clavier lumineux viennent après les pièces jointes, pas entre elles.
    strip.append(...routesAfter);
    renderTutoButton(attachments);
    renderTutoBar(attachments);
  }

  // ── « Vue tuto » (en-tête du Copilote) ────────────────────────────────────────────────────────
  const actions = root.querySelector('.tr-heading-actions');
  const tutoWrap = el('div', 'copilot-tuto-open');
  const tutoButton = el('button', 'tr-button copilot-tuto-btn');
  tutoButton.type = 'button';
  tutoButton.setAttribute('aria-haspopup', 'menu');
  const tutoMenu = el('div', 'copilot-tuto-menu');
  tutoMenu.setAttribute('role', 'menu');
  tutoMenu.hidden = true;
  tutoWrap.append(tutoButton, tutoMenu);
  tutoWrap.hidden = true;
  actions?.prepend(tutoWrap);

  let activeTutoPath = null;
  const openTuto = async (attachment) => {
    tutoMenu.hidden = true;
    const path = attachmentPath(attachment);
    if (!path) return;
    activeTutoPath = path;
    renderTutoBar(lastAttachments);
    const { openTutorialAnywhere } = await import('../ui/pedagogie-tab.js');
    openTutorialAnywhere(path);
  };
  function renderTutoButton(attachments) {
    const tutos = (attachments || []).filter(isTuto);
    tutoWrap.hidden = !tutos.length;
    tutoButton.innerHTML = `${ICONS.video}<span>Vue tuto</span>`;
    if (tutos.length > 1) {
      tutoButton.insertAdjacentHTML('beforeend', `<span class="tr-count">${tutos.length}</span>${ICONS.chevron}`);
    }
    tutoButton.setAttribute('aria-expanded', 'false');
    tutoButton.onclick = () => {
      if (tutos.length === 1) { void openTuto(tutos[0]); return; }
      tutoMenu.hidden = !tutoMenu.hidden;
      tutoButton.setAttribute('aria-expanded', String(!tutoMenu.hidden));
      tutoMenu.replaceChildren(...tutos.map((t) => {
        const item = el('button', 'copilot-tuto-item', t.title);
        item.type = 'button';
        item.setAttribute('role', 'menuitem');
        item.onclick = () => openTuto(t);
        return item;
      }));
      tutoMenu.querySelector('button')?.focus();
    };
  }
  tutoMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { tutoMenu.hidden = true; tutoButton.focus(); }
  });
  document.addEventListener('pointerdown', (event) => {
    if (!tutoMenu.hidden && !tutoWrap.contains(event.target)) tutoMenu.hidden = true;
  });

  // ── Barre de la vue tuto (Pédagogie IA ouverte depuis le Copilote) ─────────────────────────────
  const subnav = document.getElementById('practice-subnav');
  const bar = el('div', 'copilot-tuto-bar');
  const backToChat = el('button', 'tr-button copilot-tuto-back');
  backToChat.type = 'button';
  backToChat.innerHTML = `${ICONS.back}<span>Retour au chat</span>`;
  backToChat.onclick = () => document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'copilot' } }));
  const tabs = el('div', 'copilot-tuto-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Tutos de la conversation');
  const badge = el('span', 'copilot-tuto-badge');
  badge.innerHTML = `${ICONS.video}<span>Vue tuto</span>`;
  bar.append(backToChat, tabs, badge);
  subnav?.prepend(bar);
  function renderTutoBar(attachments) {
    lastAttachments = attachments || [];
    const tutos = lastAttachments.filter(isTuto);
    tabs.replaceChildren(...(tutos.length > 1 ? tutos.map((t) => {
      const tab = el('button', 'copilot-tuto-tab', t.title);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(attachmentPath(t) === activeTutoPath));
      tab.onclick = () => openTuto(t);
      return tab;
    }) : []));
  }

  document.addEventListener('copilot-attachments-change', ({ detail }) => renderStrip(detail?.attachments));
  renderStrip(getConversationAttachments());
}
