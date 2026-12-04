// [Claude] — 2026-12-04 — Mémoire du Copilote, refaite pour un utilisateur lambda (Narcisse : « un seul champ de
// texte, surmonté d'une instruction claire ; des réglages guidés présélectionnés »). Deux colonnes : ce qu'il écrit
// (champ libre + ce qui est retenu automatiquement), puis comment le Copilote lui répond (choix à cliquer, enregistrés
// aussitôt). Le texte libre s'enregistre avec « Enregistrer » : c'est la seule action de ce bouton.
import {
  PROFILE_CHOICES, PROFILE_TEXT_LIMIT, forgetAutoItem, loadProfile, saveProfileText, setAutoEnabled, setPref,
} from './copilot-profile.js';

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, className, { label = '' } = {}) {
  const node = el('button', text, className);
  node.type = 'button';
  if (label) node.setAttribute('aria-label', label);
  return node;
}

const CLOSE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

// Ordre et intitulés de la colonne « Comment il te répond ».
const PREFS = [
  ['level', 'Ton niveau'],
  ['styles', 'Tes styles'],
  ['notation', 'Noms des notes'],
  ['length', 'Longueur des réponses'],
  ['tone', 'Ton'],
  ['language', 'Langue des réponses'],
];

/** Profil du pianiste, indépendant de la conversation ouverte. */
export function mountMemoryPanel(root) {
  const actions = root.querySelector('.tr-heading-actions');
  if (!actions || root.querySelector('.copilot-memory-button')) return;
  const open = el('button', 'Mémoire', 'tr-button copilot-memory-button');
  open.type = 'button';
  actions.insertBefore(open, actions.querySelector('#copilot-new-conv-btn'));
  const dialog = el('dialog', '', 'copilot-memory-dialog');
  dialog.setAttribute('aria-labelledby', 'copilot-memory-title');
  root.append(dialog);

  async function render() {
    const status = el('p', '', 'copilot-memory-status');
    status.setAttribute('role', 'status');
    const head = el('header', '', 'copilot-memory-heading');
    const titles = el('div');
    const title = el('h2', 'Mémoire du Copilote');
    title.id = 'copilot-memory-title';
    titles.append(title, el('p', 'Lue au début de chaque conversation, quelle qu’elle soit.', 'copilot-memory-lead'));
    const close = button('', 'copilot-memory-close', { label: 'Fermer' });
    close.innerHTML = CLOSE_ICON;
    close.onclick = () => dialog.close();
    head.append(titles, close);
    dialog.replaceChildren(head);

    const state = await loadProfile();
    if (!state.ok) {
      status.textContent = state.error;
      dialog.append(status);
      return;
    }
    let { profile } = state;

    async function apply(control, task, onSuccess = () => {}, onFailure = () => {}, done = 'Réglage enregistré.') {
      control.disabled = true;
      const result = await task();
      control.disabled = false;
      status.textContent = result.ok ? done : result.error;
      status.classList.toggle('is-error', !result.ok);
      if (result.ok) { profile = result.profile; onSuccess(result.profile); } else onFailure();
    }

    // Colonne 1 : le champ libre, puis ce qui est retenu en discutant.
    const writing = el('section', '', 'copilot-memory-col copilot-memory-writing');
    const fieldId = 'copilot-memory-text';
    const label = el('label', 'Ce que le Copilote doit savoir de toi', 'copilot-memory-label');
    label.htmlFor = fieldId;
    const hint = el('p', 'Écris librement, ou colle un texte préparé ailleurs : ton parcours, ce que tu travailles, ce que tu veux éviter.', 'copilot-memory-hint');
    hint.id = `${fieldId}-hint`;
    const input = el('textarea', '', 'copilot-memory-text');
    input.id = fieldId;
    input.value = profile.text;
    input.maxLength = PROFILE_TEXT_LIMIT;
    input.rows = 8;
    input.setAttribute('aria-describedby', hint.id);
    const count = el('span', '', 'copilot-memory-count');
    const showCount = () => { count.textContent = `${input.value.length} / ${PROFILE_TEXT_LIMIT}`; };
    input.addEventListener('input', showCount);
    showCount();
    writing.append(label, hint, input, count);

    const autoHead = el('div', '', 'copilot-memory-auto-head');
    const autoTitle = el('h3', 'Retenu automatiquement');
    const switchLabel = el('label', '', 'copilot-memory-switch');
    const toggle = el('input');
    toggle.type = 'checkbox';
    toggle.setAttribute('role', 'switch');
    toggle.checked = profile.auto.enabled;
    switchLabel.append(toggle, el('span', 'Retenir en discutant'));
    toggle.onchange = () => {
      const checked = toggle.checked;
      void apply(toggle, () => setAutoEnabled(checked), undefined, () => { toggle.checked = !checked; });
    };
    autoHead.append(autoTitle, switchLabel);
    const autoHint = el('p', 'L’essentiel de ce que tu dis, trié, pour que les nouvelles conversations te comprennent. Retire ce qui ne te ressemble plus.', 'copilot-memory-hint');
    const autoList = el('ul', '', 'copilot-memory-auto');
    const showItems = (items) => {
      autoList.replaceChildren();
      if (!items.length) {
        autoList.append(el('li', 'Rien pour l’instant.', 'copilot-memory-empty'));
        return;
      }
      for (const item of items) {
        const row = el('li', '', 'copilot-memory-entry');
        const forget = button('', 'copilot-memory-forget', { label: `Oublier : ${item.text}` });
        forget.innerHTML = CLOSE_ICON;
        forget.onclick = () => { void apply(forget, () => forgetAutoItem(item.id), (saved) => showItems(saved.auto.items)); };
        row.append(el('span', item.text), forget);
        autoList.append(row);
      }
    };
    showItems(profile.auto.items);
    writing.append(autoHead, autoHint, autoList);

    // Colonne 2 : les réglages guidés, enregistrés au clic.
    const prefs = el('section', '', 'copilot-memory-col copilot-memory-prefs');
    prefs.append(el('h3', 'Comment il te répond', 'copilot-memory-overline'));
    for (const [key, name] of PREFS) {
      const choices = PROFILE_CHOICES[key];
      const multiple = key === 'styles';
      const group = el('div', '', multiple ? 'copilot-memory-tags' : 'copilot-memory-segment');
      group.setAttribute('role', 'group');
      const groupLabel = el('span', name, 'copilot-memory-label');
      groupLabel.id = `copilot-memory-${key}`;
      group.setAttribute('aria-labelledby', groupLabel.id);
      const buttons = Object.entries(choices).map(([value, text]) => {
        const choice = button(text, multiple ? 'copilot-memory-tag' : 'copilot-memory-choice');
        choice.dataset.value = value;
        return choice;
      });
      const show = () => {
        const current = profile.prefs[key];
        for (const choice of buttons) {
          const on = multiple ? current.includes(choice.dataset.value) : current === choice.dataset.value;
          choice.setAttribute('aria-pressed', String(on));
        }
      };
      for (const choice of buttons) {
        choice.onclick = () => {
          const value = choice.dataset.value;
          const current = profile.prefs[key];
          // Styles : plusieurs à la fois. Niveau : un second clic revient à « non précisé ».
          const next = multiple
            ? (current.includes(value) ? current.filter((v) => v !== value) : [...current, value])
            : key === 'level' && current === value ? null : value;
          void apply(choice, () => setPref(key, next), show, show);
        };
      }
      group.append(...buttons);
      show();
      const row = el('div', '', 'copilot-memory-row');
      row.append(groupLabel, group);
      prefs.append(row);
    }

    const body = el('div', '', 'copilot-memory-body');
    body.append(writing, prefs);

    const foot = el('footer', '', 'copilot-memory-foot');
    const save = el('button', 'Enregistrer', 'tr-button tr-primary');
    save.type = 'button';
    save.onclick = () => { void apply(save, () => saveProfileText(input.value), undefined, undefined, 'Texte enregistré.'); };
    foot.append(status, save);
    dialog.append(body, foot);
  }

  open.onclick = async () => {
    open.disabled = true;
    try {
      await render();
      if (!dialog.open) dialog.showModal();
    } finally { open.disabled = false; }
  };
  dialog.addEventListener('close', () => open.focus());
}
