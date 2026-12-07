// [Claude] — 2026-12-05 — Techniques du pianiste : chaque règle sur un cas net, et rien quand c'est douteux.
import assert from 'node:assert/strict';
import { detectTechniques, techniqueLines } from './tutorial-techniques.js';

let passed = 0;
const check = (label, fn) => { fn(); passed += 1; console.log(`✓ ${label}`); };
const hit = (list, id) => list.find((t) => t.id === id);
const chordNotes = (at, lh, rh, d = 1.5) => [...lh.map((midi) => ({ midi, start: at, end: at + d, hand: 'lh' })), ...rh.map((midi) => ({ midi, start: at, end: at + d, hand: 'rh' }))];
const line = (midis, at, step = 0.25) => midis.map((midi, i) => ({ midi, start: at + i * step, end: at + i * step + 0.2, hand: 'rh' }));

check('Upper structure : Ré majeur (Ré Fa# La) sur C7 (Do Mi Sib à gauche) → 9, #11, 13', () => {
  const t = hit(detectTechniques({ notes: chordNotes(0, [36, 46, 52], [62, 66, 69]), chords: [{ start: 0, end: 2, label: 'C7' }] }), 'upper-structure');
  assert.ok(t);
  assert.match(t.detail, /triade de Ré à la main droite au-dessus de C7.*9, #11, 13/);
});
check('Pas d\'upper structure quand la triade n\'apporte que des notes de l\'accord (Do Mi Sol sur C7)', () =>
  assert.equal(hit(detectTechniques({ notes: chordNotes(0, [36, 46], [60, 64, 67]), chords: [{ start: 0, end: 2, label: 'C7' }] }), 'upper-structure'), undefined));
check('Tritone substitution : Db7 → C', () => {
  const chords = [{ start: 0, end: 2, label: 'Db7' }, { start: 2, end: 4, label: 'Cmaj7' }];
  const t = hit(detectTechniques({ notes: chordNotes(0, [37], [59, 65, 68]), chords }), 'tritone-sub');
  assert.match(t.detail, /remplace Sol7/);
  assert.equal(hit(detectTechniques({ notes: chordNotes(0, [37], [60, 65, 68]), chords }), 'tritone-sub'), undefined);
});
check('Passing diminished : C → C#dim → Dm7', () => assert.ok(hit(detectTechniques({ notes: [], chords: [
  { start: 0, end: 2, label: 'C' }, { start: 2, end: 3, label: 'C#dim7' }, { start: 3, end: 5, label: 'Dm7' }] }), 'passing-diminished')));
check('Secondary dominant : A7 → Dm7 en Do (V7 de Dm7)', () => assert.ok(hit(detectTechniques({ notes: [], keyPc: 0,
  chords: [{ start: 0, end: 2, label: 'A7' }, { start: 2, end: 4, label: 'Dm7' }] }), 'secondary-dominant')));
check('G7 → C en Do n\'est PAS une dominante secondaire', () => assert.equal(hit(detectTechniques({ notes: [], keyPc: 0,
  chords: [{ start: 0, end: 2, label: 'G7' }, { start: 2, end: 4, label: 'C' }] }), 'secondary-dominant'), undefined));
check('Enclosure : Fa puis Ré# encerclent Mi (3ce de C)', () => {
  const t = hit(detectTechniques({ notes: line([65, 63, 64], 1), chords: [{ start: 0, end: 3, label: 'C' }] }), 'enclosure');
  assert.match(t.detail, /encerclent Mi, la 3 de C/);
});
check('Chromatic approach : Sib Si Do (Do = fondamentale de C), en partant de La', () =>
  assert.ok(hit(detectTechniques({ notes: line([57, 58, 59, 60], 1), chords: [{ start: 0, end: 3, label: 'C' }] }), 'chromatic-approach')));
check('Run : 8 notes rapides qui montent', () => {
  const t = hit(detectTechniques({ notes: line([60, 62, 64, 67, 69, 72, 74, 76], 1, 0.1), chords: [{ start: 0, end: 3, label: 'C' }] }), 'run');
  assert.match(t.detail, /monte dans la gamme Do pentatonique majeure/);
});
check('Sequence : motif Do Ré Mi rejoué deux fois un ton plus haut', () =>
  assert.ok(hit(detectTechniques({ notes: line([60, 62, 64, 62, 64, 66, 64, 66, 68], 1, 0.3), chords: [] }), 'sequence')));
check('Pas de séquence pour une simple reprise à l\'octave', () =>
  assert.equal(hit(detectTechniques({ notes: line([60, 62, 64, 72, 74, 76], 1, 0.3), chords: [] }), 'sequence'), undefined));
check('Block chords : mélodie doublée à l\'octave trois fois de suite', () => {
  const notes = [...chordNotes(0, [], [60, 64, 67, 72], 0.4), ...chordNotes(0.5, [], [62, 65, 69, 74], 0.4), ...chordNotes(1, [], [64, 67, 72, 76], 0.4)];
  assert.ok(hit(detectTechniques({ notes, chords: [] }), 'block-chords'));
});
check('Relevé au son seul : aucune technique, et le Copilote le sait', () => {
  assert.deepEqual(detectTechniques({ notes: chordNotes(0, [36, 46, 52], [62, 66, 69]), chords: [{ start: 0, end: 2, label: 'C7' }], fromSound: true }), []);
  assert.match(techniqueLines([], { fromSound: true }).join(' '), /au son seulement/);
});
check('Terme anglais, explication et idée à essayer au piano', () =>
  assert.match(techniqueLines([{ start: 62, end: 63, id: 'upper-structure', term: 'Upper structure',
    detail: 'une triade de Ré majeur ajoute de la tension' }]).join('\n'), /- 1:02 \*\*Upper structure\*\* : Une triade.*À essayer au piano.*C7/));

// Le bloc arrive au modèle avec une question sur un tuto lu à l'image ; rien pour un relevé au son.
{
  globalThis.window = { AudioContext: class {} };
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, createElement: () => ({ style: {}, setAttribute() {}, classList: { add() {} } }) };
  if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } };
  let system = '';
  globalThis.fetch = async (_u, options) => {
    system = JSON.parse(options.body).messages.find((m) => m.role === 'system')?.content || '';
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse simulée.' } }] }) };
  };
  const { sendCopilotMessage } = await import('./copilot-client.js');
  store['piano-jazz-ai-config'] = JSON.stringify({ apiKey: 'fake', baseUrl: 'https://api.groq.com/openai/v1', model: 'test-model', monthlyCap: 50 });
  const chords = [{ start: 0, end: 2, label: 'C7' }];
  const base = { type: 'tutorial', path: '/t/cover.mp4', name: 'Cover', key: 'F', chords, noteEvents: chordNotes(0.5, [36, 46, 52], [62, 66, 69]),
    moment: { now: 2, start: 0, end: 2, chords, noteCount: 6, timeline: [], transcript: [] } };
  await sendCopilotMessage({ message: 'Qu’est-ce qu’il fait là ?', messages: [], context: { ...base, sourceLabel: 'lu à l\'image (clavier dessiné)' }, conversationId: 'tech-image' });
  check('Le prompt emporte la technique et son idée de réutilisation', () =>
    assert.match(system, /\*\*Upper structure\*\* : Une triade de Ré.*À essayer au piano/));
  await sendCopilotMessage({ message: 'Qu’est-ce qu’il fait là ?', messages: [], context: { ...base, sourceLabel: 'lu au son (accords)' }, conversationId: 'tech-son' });
  check('Prompt (son seul) : aucune technique nommée, la raison est dite', () => {
    assert.doesNotMatch(system, /Upper structure/);
    assert.match(system, /au son seulement/);
  });
}

console.log(`\n=== Résultat : ${passed}/${passed} contrôles passés ===`);
