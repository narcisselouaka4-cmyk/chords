// Le repli est un choix de disposition ; ni le lecteur ni la largeur conservée ne sont dupliqués.
import assert from 'node:assert/strict';
import { bindTutorialCopilotRail, storedCopilotCollapsed } from './components/tutorial-copilot-rail.js';
assert.equal(storedCopilotCollapsed({ getItem: () => null }), false);
assert.equal(storedCopilotCollapsed({ getItem: () => 'true' }), true);
assert.equal(storedCopilotCollapsed({ getItem: (key) => key === 'pedagogie-copilot-collapsed' ? 'true' : null }), false);
assert.equal(storedCopilotCollapsed({ getItem: () => 'false' }), false);
assert.equal(storedCopilotCollapsed({ getItem: () => { throw Error(); } }), false);
class Control extends EventTarget {
  constructor() { super(); this.attrs = {}; this.children = []; this.hidden = false; this.dataset = {}; }
  setAttribute(key, value) { this.attrs[key] = value; }
  append(child) { this.children.push(child); }
  focus() { this.focused = true; }
}
const before = { document: globalThis.document, window: globalThis.window, localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage') };
const doc = new EventTarget();doc.createElement = () => new Control();doc.getElementById = () => input;
const input = new Control();
const ids = ['rail', 'open', 'collapse', 'rail-actions', 'preview', 'preview-text', 'unread', 'read'];
const controls = Object.fromEntries(ids.map((id) => [id, new Control()]));
controls.rail.querySelectorAll = () => [controls.open, controls.read, ...controls['rail-actions'].children];
const root = { querySelector: (selector) => controls[selector.replace('#pedagogie-copilot-', '')]
  || controls['rail-actions'].children.find((child) => `#${child.id}` === selector) };
const classes = new Set();const split = { classList: { toggle(name, active) { if (active) classes.add(name); else classes.delete(name); } } };
const panel = new Control();const wide = new EventTarget();wide.matches = true;
let stored = null;let path = '/tutoriel';
globalThis.document = doc;globalThis.window = { matchMedia: () => wide };
Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true,
  value: { getItem: () => stored, setItem: (key, value) => { stored = value; } } });
const emit = (name, detail) => doc.dispatchEvent(new CustomEvent(name, { detail }));
try {
  const state = bindTutorialCopilotRail({ root, split, panel, getPath: () => path });
  assert.equal(classes.has('is-copilot-collapsed'), false);assert.equal(panel.inert, false);
  assert.equal(controls.open.disabled, true);state.update(true);assert.equal(controls.open.disabled, false);
  assert.equal(controls['rail-actions'].children.length, 5); // 4 raccourcis (07/12) + « Qu'en penses-tu ? »
  controls.collapse.dispatchEvent(new Event('click'));
  emit('pedagogie-response-preview', { path, text: 'La dernière réponse', received: true });
  assert.equal(controls.unread.hidden, false);assert.equal(controls['preview-text'].textContent, 'La dernière réponse');
  controls.open.dispatchEvent(new Event('click'));
  assert.equal(stored, 'false');assert.equal(panel.inert, false);assert.equal(controls.unread.hidden, true);
  controls.collapse.dispatchEvent(new Event('click'));assert.equal(stored, 'true');
  wide.matches = false;wide.dispatchEvent(new Event('change'));
  assert.equal(panel.inert, false);assert.equal(classes.has('is-copilot-collapsed'), false);
  wide.matches = true;wide.dispatchEvent(new Event('change'));assert.equal(panel.inert, true);
  path = '/autre';state.update(false);assert.equal(controls.preview.hidden, true);assert.equal(controls.open.disabled, true);
  console.log('Colonne : défaut, stockage, inactivité, aperçu, pastille, ouverture et fenêtre étroite vérifiés.');
} finally {
  globalThis.document = before.document;globalThis.window = before.window;
  if (before.localStorage) Object.defineProperty(globalThis, 'localStorage', before.localStorage);
  else delete globalThis.localStorage;
}
