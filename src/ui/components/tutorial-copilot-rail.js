// Le repli ne déplace pas la conversation : son moteur, ses choix et son lecteur restent uniques.
import { TUTORIAL_QUICK_ACTIONS } from '../../pedagogie/tutorial-questions.js';
export const COLLAPSED_KEY = 'pedagogie-copilot-collapsed-v2';

export function storedCopilotCollapsed(storage = null) {
  try {
    const value = (storage ?? globalThis.localStorage)?.getItem(COLLAPSED_KEY);
    return value === 'true' || value === '1';
  } catch { return false; }
}

export function bindTutorialCopilotRail({ root, split, panel, getPath }) {
  const rail = root.querySelector('#pedagogie-copilot-rail');
  const openButton = root.querySelector('#pedagogie-copilot-open');
  const collapseButton = root.querySelector('#pedagogie-copilot-collapse');
  const actions = root.querySelector('#pedagogie-copilot-rail-actions');
  const preview = root.querySelector('#pedagogie-copilot-preview');
  const previewText = root.querySelector('#pedagogie-copilot-preview-text');
  const unread = root.querySelector('#pedagogie-copilot-unread');
  const readButton = root.querySelector('#pedagogie-copilot-read');
  const wide = window.matchMedia('(min-width: 1100px)');
  let collapsed = storedCopilotCollapsed();
  let ready = false;
  let path = null;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));

  function paint() {
    const effective = wide.matches && collapsed;
    split.classList.toggle('is-copilot-collapsed', effective);
    panel.inert = effective;
    panel.setAttribute('aria-hidden', String(effective));
    openButton.setAttribute('aria-expanded', String(!effective));
    rail.inert = !ready;
    rail.setAttribute('aria-disabled', String(!ready));
    for (const button of rail.querySelectorAll('button')) button.disabled = !ready;
    if (!effective) unread.hidden = true;
  }
  function setCollapsed(next, { focus = false } = {}) {
    collapsed = next;
    try { localStorage.setItem(COLLAPSED_KEY, String(collapsed)); } catch { /* Choix conservé en mémoire. */ }
    paint();
    if (focus && !next) document.getElementById('copilot-input')?.focus();
    if (next) openButton.focus({ preventScroll: true });
  }
  openButton.addEventListener('click', () => setCollapsed(false, { focus: true }));
  collapseButton.addEventListener('click', () => setCollapsed(true));
  readButton.addEventListener('click', () => {
    setCollapsed(false);
    emit('pedagogie-read-latest', { path: getPath() });
  });
  for (const action of [...TUTORIAL_QUICK_ACTIONS, { label: "Qu'en penses-tu ?", review: true }]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pedago-rail-action';
    button.textContent = action.label;
    if (action.chooser) {
      button.dataset.chooser = action.chooser;
      button.setAttribute('aria-expanded', 'false');
    }
    if (action.review) button.id = 'pedagogie-copilot-rail-review';
    button.addEventListener('click', () => emit('pedagogie-rail-action', { path: getPath(), action, trigger: button }));
    actions.append(button);
  }
  document.addEventListener('pedagogie-open-copilot', (event) => {
    if (event.detail?.path === getPath() && ready) setCollapsed(false);
  });
  document.addEventListener('pedagogie-response-preview', (event) => {
    if (event.detail?.path !== getPath()) return;
    previewText.textContent = event.detail.text;
    preview.hidden = !event.detail.text;
    if (event.detail.received && wide.matches && collapsed) unread.hidden = false;
  });
  document.addEventListener('pedagogie-review-state', (event) => {
    if (event.detail?.path !== getPath()) return;
    const button = root.querySelector('#pedagogie-copilot-rail-review');
    button.textContent = event.detail.label;
    button.setAttribute('aria-pressed', String(event.detail.pressed));
    button.title = event.detail.hint || '';
  });
  wide.addEventListener('change', paint);
  paint();
  return {
    update(isReady) {
      ready = isReady;
      if (path !== getPath()) {
        path = getPath();
        preview.hidden = true;
        previewText.textContent = '';
        unread.hidden = true;
      }
      paint();
    },
  };
}
