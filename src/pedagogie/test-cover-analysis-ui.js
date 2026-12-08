import assert from 'node:assert/strict';
import { renderCoverAnalysis } from '../ui/components/cover-analysis-card.js';
import { readFileSync } from 'node:fs';
import { coverNoteColors, paintCoverKeys, placeTechniqueLabels, stabilizedAnchor } from '../ui/components/cover-keyboard.js';
import { coverTechniqueTime } from './cover-technique-explanations.js';
import { asksForCoverAnalysis } from './tutorial-prompt-evidence.js';
import { saveHistory, loadHistory } from './copilot-history.js';

class Element {
  constructor(tagName) {
    this.tagName = tagName;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.attributes = {};
  }
  append(...children) { this.children.push(...children); }
  get childElementCount() { return this.children.length; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, callback) { this[name] = callback; }
}
const doc = { createElement: (tag) => new Element(tag) };
const key = { name: 'Do majeur', originalName: 'Sol majeur' };
const other = { name: 'Ré♭ majeur', originalName: 'La♭ majeur' };
const chords = [{ chord: 'C', degree: 'I', seconds: 10 }, { chord: 'F', degree: 'IV', seconds: 20 }];
const data = {
  key, base: chords, order: ['I', 'IV'],
  bases: [{ key, base: chords }, { key: other, base: [{ chord: 'Db', degree: 'I' }] }],
  parts: [{ name: 'Verse', key, start: 0, end: 68 },
    { name: 'Bridge', key: other, start: 68, end: 132, reason: 'Changement de tonalité ponctuel.' }],
  summary: [{ id: 'drop-2', term: 'Drop 2', occurrences: [{ start: 12, end: 15,
    effect: 'La note descend d’une octave.', reuse: 'Essaie sur Do majeur.' }] }],
  path: '/test/cover.mp4', duration: 132,
};
const actions = [];
const card = renderCoverAnalysis(doc, data, (action) => actions.push(action));
const [keys, base, plan, techniques] = card.children;
assert.equal(keys.children[1].children[0].title, 'Original : Sol majeur');
assert.equal(keys.children[1].children[1].textContent, 'Ré♭ majeur de 1:08 à 2:12');
assert.equal(keys.children[1].children[1].title, 'Original : La♭ majeur');
assert.deepEqual(base.children[1].children.map((node) => [node.textContent, node.children[0].textContent]), [['C', 'I'], ['F', 'IV']]);
assert.equal(plan.children[0].style.flexGrow, '68');
assert.equal(plan.children[1].textContent, 'Bridge · Ré♭');
assert.match(plan.children[1].title, /Db \(I\)/);
assert.match(plan.children[1].title, /Changement de tonalité ponctuel/);
plan.children[1].click();
const [drop] = techniques.children[1].children;
assert.equal(drop.dataset.techniqueFamily, 'voicing');
assert.equal(drop.textContent, 'Drop 2');
assert.match(drop.title, /0:12–0:15\nLa note descend d’une octave\.\nÀ essayer au piano\. Essaie sur Do majeur\./);
assert.equal(coverTechniqueTime({ start: 39.25, end: 39.85 }), '0:39,2–0:39,8');
drop.click();
assert.deepEqual(actions, [{ path: data.path, start: 68 }, { path: data.path, start: 12, end: 20 }]);
const sound = renderCoverAnalysis(doc, { ...data, order: null, fromSound: true, summary: [] });
assert.equal(sound.children[1].children[1].children[0].textContent, 'F');
assert.equal(sound.children.at(-1).children[1].children[0].textContent, 'Notes lues au son : techniques non nommées');

assert.deepEqual(placeTechniqueLabels([{ center: -5, size: 50 }], 200), [25]);
assert.deepEqual(placeTechniqueLabels([{ center: 200, size: 50 }], 200), [175]);
assert.deepEqual(placeTechniqueLabels([{ center: 105, size: 40 }, { center: 100, size: 60 }], 200), [130.5, 74.5]);
assert.deepEqual(placeTechniqueLabels([{ center: 0, size: 50 }, { center: 0, size: 50 }], 106), [25, 81]);
const initial = { midi: 60, center: 125 };
assert.equal(stabilizedAnchor(initial, { midi: 66, center: 163 }), initial);
assert.deepEqual(stabilizedAnchor(initial, { midi: 67, center: 169 }), { midi: 67, center: 169 });
const notes = [
  { midi: 38, hand: 'lh', start: 0, end: 1, lastRelease: 1 },
  { midi: 74, hand: 'rh', start: 0, end: 0.5, lastRelease: 1 },
  { midi: 76, hand: 'rh', start: 0.1, end: 0.6, lastRelease: 1 },
];
const colors = [{ id: 'scale-blues', scope: 'rh', keys: [74] }];
assert.deepEqual(coverNoteColors(notes, colors, { seconds: 0.2 }), new Map([[38, ''], [74, 'line'], [76, '']]));
assert.deepEqual(coverNoteColors(notes, colors, { seconds: 0.8 }), new Map([[38, '']]));
assert.deepEqual(coverNoteColors(notes, colors, { seconds: 0.2, shift: 2, isShown: (midi) => midi !== 76 }),
  new Map([[40, ''], [78, '']]));
assert.deepEqual(coverNoteColors(notes, colors, { seconds: 0.2, hand: 'left' }), new Map([[38, '']]));
assert.equal(coverNoteColors(notes, colors, { seconds: 0.2, hand: 'both' }).size, 3);
const rollNotes = notes.map((note) => ({ ...note, rollBar: true }));
const rollTechniques = [...colors, { id: 'octaves', scope: 'lh', keys: [38] }];
assert.deepEqual(coverNoteColors(rollNotes, rollTechniques, { seconds: 0.2 }),
  new Map([[38, 'line'], [74, 'line'], [76, '']]));
assert.deepEqual(coverNoteColors(rollNotes, rollTechniques, { seconds: 0.2, hand: 'left', shift: 2 }), new Map([[40, 'line']]));

for (const question of ['Analyse mon jeu', 'Analyse les accords de la vidéo', 'Analyse la vidéo à 1:32',
  'Qu’est-ce qu’il fait ici ?', 'What is he doing with the pedal in the video?', 'Analyze my playing']) {
  assert.equal(asksForCoverAnalysis(question), false, question);
}
const files = new Map();
globalThis.window = { electronAPI: { files: {
  homeDir: async () => '/test',
  ensureDir: async () => {},
  readFile: async (name) => files.get(name),
  writeFile: async (name, payload) => files.set(name, JSON.stringify(payload)),
} } };
const messages = [{ role: 'user', content: 'Analyse cette cover' },
  { role: 'assistant', content: 'Analyse du jeu', toolResult: { coverAnalysis: data } }];
assert.ok(await saveHistory('test-cover', data.path, messages));
const saved = await loadHistory('test-cover');
assert.deepEqual(saved.messages.at(-1).toolResult.coverAnalysis, data);
assert.equal(renderCoverAnalysis(doc, saved.messages.at(-1).toolResult.coverAnalysis).children[2].children[1].title, plan.children[1].title);
console.log('✓ Fenêtre de chat, actions, son seul, historique JSON et placement des étiquettes');

// Toute note jouée s'allume ; une technique ajoute sa couleur (Just the Two of Us : une ou deux
// touches seulement allumées quand l'allumage de base manquait).
const keyNode = () => {
  const node = { dataset: {}, removeAttribute(name) {
    delete node.dataset[name.replace(/^data-/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase())];
  } };
  return node;
};
const plain = keyNode();
const styled = keyNode();
const painted = new Map();
paintCoverKeys(painted, new Map([[plain, ''], [styled, 'line']]));
assert.deepEqual([plain.dataset, styled.dataset], [{ coverLit: '' }, { coverLit: '', techniqueFamily: 'line' }]);
paintCoverKeys(painted, new Map([[styled, '']]));
assert.deepEqual([plain.dataset, styled.dataset], [{}, { coverLit: '' }]);
paintCoverKeys(painted, new Map());
assert.deepEqual(styled.dataset, {});
const coverCss = readFileSync(new URL('../ui/components/cover-analysis.css', import.meta.url), 'utf8');
assert.match(coverCss, /\.note\[data-cover-lit\] \.piano-key \{ fill:/);
// La vidéo seule n'affiche ni touches, ni étiquettes de technique, ni progression : seul le rejeu du Copilote le fait.
const mainCode = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
assert.match(mainCode, /return video \? \{ \.\.\.video, identity: video\.reading, videoOnly: true \}/);
const coverCode = readFileSync(new URL('../ui/components/cover-keyboard.js', import.meta.url), 'utf8');
assert.match(coverCode, /paint\(playing\.videoOnly \? new Map\(\)/);
assert.match(coverCode, /const visible = Boolean\(!playing\.videoOnly && item/);
assert.match(coverCode, /showBase\(!playing\.videoOnly && span/);

// Le rejeu audio ne doit pas être ralenti quand la fenêtre passe à l'arrière-plan.
const electronCode = readFileSync(new URL('../../electron/main.js', import.meta.url), 'utf8');
assert.match(electronCode, /backgroundThrottling: false/);
assert.match(electronCode, /disable-backgrounding-occluded-windows/);
// Un chemin hors périmètre se lit comme un fichier absent (pas de pile d'erreur dans le terminal).
assert.match(electronCode, /ipcMain\.handle\('files:stat'[\s\S]{0,400}try \{ safePath = await assertAllowedPath\(filePath\); \} catch \{ return null; \}/);
