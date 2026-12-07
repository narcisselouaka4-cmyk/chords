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
  restoreTutorialAttachments,
} from './copilot-attach.js';
import { getConversationAttachments, removeConversationAttachment } from './copilot-tab.js';
import { ICONS, attachmentCard, attachmentPath } from './attachment-card.js';
import { confirmTutorial, pendingJobForPath } from './tutorial-jobs.js';
export { attachmentPath };


// Les entrées du « + », dans l'ordre des maquettes. « Jouer maintenant » reste le bouton « Qu'en penses-tu ? » du champ :
// pas de seconde entrée pour la même chose.
const ENTRIES = [
  { id: 'video', label: 'Vidéo', hint: 'Un fichier MP4 de tuto', run: (options) => attachVideoFile(undefined, options) },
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

const isTuto = (a) => ['tutorial', 'youtube'].includes(a?.kind) && a.status === 'ready' && attachmentPath(a);


export function bindGalleryAddMenu(plus, menu, onResult, onError) {
  bindAttachmentMenu({
    plus, menu, returnFocus: plus, onResult, onError, options: { gallery: true },
    label: 'Ajouter un tuto', entries: ENTRIES.slice(0, 2).map((entry) =>
      entry.id === 'video' ? { ...entry, label: 'Vidéo MP4', hint: '' } : { ...entry, hint: '' }),
  });
}

function bindAttachmentMenu({
  plus, menu, returnFocus, entries = ENTRIES, label = 'Joindre à la conversation', options,
  onToggle = () => {}, onResult = () => {},
  onError = (err) => console.warn('[Copilote] pièce jointe :', err),
}) {
  plus.setAttribute('aria-haspopup', 'menu');
  plus.setAttribute('aria-expanded', 'false');
  plus.setAttribute('aria-controls', menu.id);
  const close = ({ focus = false } = {}) => {
    menu.hidden = true;
    plus.setAttribute('aria-expanded', 'false');
    onToggle(false);
    if (focus) plus.focus();
  };
  const run = async (task) => {
    close();
    try { onResult(await task()); } catch (err) { onError(err); }
    returnFocus?.focus();
  };

  function showRoot() {
    menu.replaceChildren();
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    for (const entry of entries) {
      const item = el('button', 'copilot-plus-item');
      item.type = 'button';
      item.setAttribute('role', 'menuitem');
      item.innerHTML = ICONS[entry.id];
      item.append(el('span', 'copilot-plus-label', entry.label));
      if (entry.hint) item.append(el('span', 'copilot-plus-hint', entry.hint));
      item.onclick = () => (entry.sub ? showSub(entry.sub) : run(() => entry.run(options)));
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
      const go = el('button', 'tr-button tr-primary', options?.gallery ? 'Ajouter' : 'Joindre');
      go.type = 'submit';
      form.append(field, go);
      form.onsubmit = (event) => {
        event.preventDefault();
        const url = field.value.trim();
        if (url) void run(() => attachYoutube(url, options));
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
    onToggle(true);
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
}

export function mountCopilotAttachUi(root = document.getElementById('practice-view-copilot')) {
  const composer = root?.querySelector('.tr-composer');
  const tools = composer?.querySelector('.tr-composer-tools');
  const input = composer?.querySelector('#copilot-input');
  if (!composer || !tools || !input || composer.querySelector('.copilot-plus-btn')) return;

  let lastAttachments = [];
  let lastConversationId = null;

  // ── « + » et sa liste, dans le champ ──────────────────────────────────────────────────────────
  const plus = iconButton('copilot-plus-btn', ICONS.plus, 'Joindre à la conversation');
  tools.prepend(plus);
  const menu = el('div', 'copilot-plus-menu');
  menu.hidden = true;
  menu.id = 'copilot-plus-menu';
  const strip = el('div', 'copilot-attachments');
  strip.setAttribute('aria-label', 'Pièces jointes de la conversation');
  strip.hidden = true;
  composer.insertBefore(menu, input);
  composer.insertBefore(strip, input);

  bindAttachmentMenu({
    plus, menu, returnFocus: input, onToggle: (open) => composer.classList.toggle('has-plus-menu', open),
  });

  // ── Pièces jointes de la conversation ─────────────────────────────────────────────────────────
  function renderStrip(attachments) {
    strip.replaceChildren();
    const routesAfter = [];
    // Une pièce envoyée avec un message vit dans sa bulle ; le champ ne garde que celles à envoyer.
    const shown = (attachments || []).filter((a) => a && !a.sentWith && !String(a.id || '').startsWith('legacy:'));
    strip.hidden = !shown.length;
    for (const a of shown) {
      const chip = attachmentCard(a, { onRemove: () => { void removeConversationAttachment(a.id); } });
      strip.append(chip);
      // Vidéo sans clavier lumineux : les deux chemins, directement (Narcisse, 04/12).
      const path = attachmentPath(a);
      const job = path && pendingJobForPath(path);
      if (job?.state === 'choice') {
        const choice = el('div', 'copilot-attachment-routes copilot-tutorial-choice');
        const all = el('button', 'copilot-attachment-route', 'Tout analyser');
        all.type = 'button';
        all.onclick = () => confirmTutorial(job.id);
        const part = el('button', 'copilot-attachment-route', job.chapters?.length ? 'Choisir les chapitres' : 'Choisir une partie');
        part.type = 'button';
        part.onclick = () => { void openTuto(a, { chooseRegion: true }); };
        choice.append(all, part);
        routesAfter.push(choice);
      }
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
  actions?.prepend(tutoWrap);

  let activeTutoPath = null;
  const openTuto = async (attachment, options) => {
    tutoMenu.hidden = true;
    const path = attachmentPath(attachment);
    if (!path) return;
    activeTutoPath = path;
    renderTutoBar(lastAttachments);
    const { openTutorialAnywhere } = await import('../ui/pedagogie-tab.js');
    openTutorialAnywhere(path, options);
  };
  const announced = new Set();
  function renderTutoButton(attachments) {
    const tutos = (attachments || []).filter(isTuto);
    // Une vidéo qui vient d'être prête : « Vue tuto » s'annonce une fois (Narcisse : un nouvel utilisateur ne saurait pas).
    const fresh = tutos.filter((t) => !announced.has(t.id));
    fresh.forEach((t) => announced.add(t.id));
    if (fresh.length && tutos.length) {
      tutoButton.classList.remove('is-new');
      void tutoButton.offsetWidth;
      tutoButton.classList.add('is-new');
    }
    tutoButton.innerHTML = `${ICONS.video}<span>Vue tuto</span>`;
    if (tutos.length > 1) {
      tutoButton.insertAdjacentHTML('beforeend', `<span class="tr-count">${tutos.length}</span>${ICONS.chevron}`);
    }
    tutoButton.setAttribute('aria-haspopup', tutos.length > 1 ? 'menu' : 'false');
    tutoButton.setAttribute('aria-expanded', 'false');
    tutoButton.onclick = () => {
      if (!tutos.length) {
        void import('../ui/pedagogie-tab.js').then(({ openTutorialAnywhere }) => openTutorialAnywhere());
        return;
      }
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
  const backToGallery = el('button', 'tr-button copilot-tuto-gallery', 'Tes tutoriels');
  backToGallery.type = 'button';
  backToGallery.onclick = () => import('../ui/pedagogie-tab.js').then(({ openTutorialAnywhere }) => openTutorialAnywhere());
  const tabs = el('div', 'copilot-tuto-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Tutos de la conversation');
  const badge = el('span', 'copilot-tuto-badge');
  badge.innerHTML = `${ICONS.video}<span>Vue tuto</span>`;
  bar.append(backToChat, backToGallery, tabs, badge);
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

  document.addEventListener('copilot-attachments-change', ({ detail }) => {
    lastConversationId = detail?.conversationId;
    renderStrip(detail?.attachments);
    void restoreTutorialAttachments(lastAttachments, lastConversationId);
  });
  document.addEventListener('tutorial-job-change', ({ detail }) => {
    const attached = lastAttachments.filter((item) => attachmentPath(item) === detail?.path);
    if (attached.length) void restoreTutorialAttachments(attached, lastConversationId);
  });
  renderStrip(getConversationAttachments());
}
