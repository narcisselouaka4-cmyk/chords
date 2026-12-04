import {
  PROFILE_CHOICES, PROFILE_TEXT_LIMIT, forgetAutoItem, loadProfile, saveProfileText, setAutoEnabled, setPref,
} from './copilot-profile.js';

function el(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

const labels = {
  level: 'Niveau', styles: 'Styles', notation: 'Noms des notes et accords',
  length: 'Longueur des réponses', tone: 'Ton', language: 'Langue des réponses',
};

/** Profil du pianiste, indépendant de la conversation ouverte. */
export function mountMemoryPanel(root) {
  const actions = root.querySelector('.tr-heading-actions');
  if (!actions || root.querySelector('.copilot-memory-button')) return;
  const button = el('button', 'Mémoire', 'tr-button copilot-memory-button');
  button.type = 'button';
  actions.insertBefore(button, actions.querySelector('#copilot-new-conv-btn'));
  const dialog = el('dialog', '', 'copilot-memory-dialog');
  dialog.setAttribute('aria-label', 'Mémoire du Copilot');
  root.append(dialog);

  async function render() {
    const header = el('div', '', 'copilot-memory-heading');
    const close = el('button', 'Fermer', 'tr-button');
    close.type = 'button';
    close.onclick = () => dialog.close();
    header.append(el('h2', 'Mémoire'), close);
    const status = el('p', '', 'copilot-memory-status');
    status.setAttribute('role', 'status');
    dialog.replaceChildren(header);
    const state = await loadProfile();
    if (!state.ok) {
      status.textContent = state.error;
      dialog.append(status);
      return;
    }
    const { profile } = state;

    async function apply(control, task, onSuccess = () => {}, onFailure = () => {}) {
      control.disabled = true;
      const result = await task();
      status.textContent = result.ok ? 'Enregistré.' : result.error;
      control.disabled = false;
      if (result.ok) onSuccess(result.profile);
      else onFailure();
    }

    const form = el('form', '', 'copilot-memory-add');
    const textLabel = el('label', 'Ce que le Copilote doit savoir de toi');
    const input = el('textarea');
    input.value = profile.text;
    input.maxLength = PROFILE_TEXT_LIMIT;
    input.rows = 5;
    textLabel.append(input);
    const save = el('button', 'Enregistrer', 'tr-button');
    save.type = 'submit';
    form.append(textLabel, save);
    form.onsubmit = (event) => {
      event.preventDefault();
      void apply(save, () => saveProfileText(input.value));
    };
    dialog.append(form);

    for (const [key, choices] of Object.entries(PROFILE_CHOICES)) {
      const field = el('label', labels[key]);
      const select = el('select');
      const multiple = key === 'styles';
      if (multiple) select.multiple = true;
      if (key === 'level') {
        const option = el('option', 'Non précisé');
        option.value = '';
        select.append(option);
      }
      for (const [value, title] of Object.entries(choices)) {
        const option = el('option', title);
        option.value = value;
        select.append(option);
      }
      let current = profile.prefs[key];
      const showValue = () => {
        if (multiple) {
          for (const option of select.options) option.selected = current.includes(option.value);
        } else select.value = current ?? '';
      };
      showValue();
      select.onchange = () => {
        const value = multiple ? [...select.selectedOptions].map((option) => option.value) : select.value || null;
        void apply(select, () => setPref(key, value), (saved) => { current = saved.prefs[key]; }, showValue);
      };
      field.append(select);
      dialog.append(field);
    }

    const toggleLabel = el('label');
    const toggle = el('input');
    toggle.type = 'checkbox';
    toggle.checked = profile.auto.enabled;
    toggleLabel.append(toggle, ' Retenir en discutant');
    toggle.onchange = () => {
      const checked = toggle.checked;
      void apply(toggle, () => setAutoEnabled(checked), undefined, () => { toggle.checked = !checked; });
    };
    dialog.append(toggleLabel, el('h3', 'Souvenirs automatiques'));
    const autoList = el('div');
    const showItems = (items) => {
      autoList.replaceChildren();
      if (!items.length) autoList.append(el('p', 'Aucun souvenir automatique.'));
      for (const item of items) {
        const row = el('div', '', 'copilot-memory-entry');
        const forget = el('button', 'Oublier', 'tr-button');
        forget.type = 'button';
        forget.setAttribute('aria-label', `Oublier : ${item.text}`);
        forget.onclick = () => { void apply(forget, () => forgetAutoItem(item.id), (saved) => showItems(saved.auto.items)); };
        row.append(el('p', item.text), forget);
        autoList.append(row);
      }
    };
    showItems(profile.auto.items);
    dialog.append(autoList, status);
  }

  button.onclick = async () => {
    button.disabled = true;
    try {
      await render();
      if (!dialog.open) dialog.showModal();
    } finally { button.disabled = false; }
  };
  dialog.addEventListener('close', () => button.focus());
}
