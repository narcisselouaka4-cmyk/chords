// [Claude] — 2026-12-04 — Banc « Copilote généraliste » : chaque question du banc passe par sendCopilotMessage avec
// un faux fournisseur (aucun appel réel). On vérifie l'aiguillage (modèle ou réponse locale), l'absence d'erreur, et
// que le prompt envoyé porte le contexte joint. Tableau détaillé écrit dans $TMPDIR/copilot-bench.tsv.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const node = () => ({ connect() {}, disconnect() {}, start() {}, stop() {}, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
detune: { value: 0 }, Q: { value: 0 }, type: 'sine', buffer: null });
global.window = { AudioContext: class { constructor() { this.state = 'suspended'; } createGain() { return node(); } createOscillator() { return node(); }
  createBiquadFilter() { return node(); } createBufferSource() { return node(); } decodeAudioData() { return Promise.resolve(node()); }
  async resume() { this.state = 'running'; } get currentTime() { return 0; } get destination() { return node(); } } };
global.localStorage = { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = String(v); }, removeItem(k) { delete this.store[k]; } };
if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } };
global.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: () => ({ style: {}, setAttribute() {}, classList: { add() {} } }),
  dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };

const { sendCopilotMessage } = await import('./copilot-client.js');
const { BENCH } = await import('./copilot-bench/questions.js');

const note = (events, at, midi, hold, velocity = 0.7) => {
  events.push({ type: 'note_on', note: midi, velocity, channel: 0, time: at });
  events.push({ type: 'note_off', note: midi, velocity: 0, channel: 0, time: at + hold });
};
function playedEvents() {
  const events = [];
  [38, 45].forEach((m) => note(events, 0, m, 1.9, 0.55));
  [60, 64, 65, 69].forEach((m) => note(events, 0, m, 0.9, 0.6));
  note(events, 1, 67, 0.45); note(events, 1.5, 65, 0.45);
  [43, 53].forEach((m) => note(events, 2, m, 1.9, 0.5));
  [69, 71, 76].forEach((m) => note(events, 2, m, 1.8, 0.6));
  return events.sort((a, b) => a.time - b.time);
}
const GRID = [{ start: 0, end: 2, label: 'Dm9' }, { start: 2, end: 4, label: 'G13' }, { start: 4, end: 6, label: 'Cmaj9' }];
const NOTES = [[38, 0, 'lh'], [53, 0, 'rh'], [57, 0, 'rh'], [60, 0, 'rh'], [64, 0, 'rh'], [43, 2, 'lh'], [53, 2, 'rh'], [59, 2, 'rh'], [64, 2, 'rh'],
  [36, 4, 'lh'], [52, 4, 'rh'], [55, 4, 'rh'], [59, 4, 'rh'], [62, 4, 'rh']].map(([midi, start, hand]) => ({ midi, start, end: start + 1.9, hand }));
const CONTEXTS = {
  none: () => ({}),
  tuto: () => ({ type: 'tutorial', path: '/t/cours-gospel.mp4', name: 'Cours de gospel', key: 'C', chords: GRID, noteEvents: NOTES,
    moment: { now: 6, start: 0, end: 6, fromLoop: false, chords: GRID, noteCount: NOTES.length, timeline: ['- 0:00 Dm9 : Ré2 | Fa3 La3 Do4 Mi4'], transcript: [] } }),
  session: () => ({ type: 'session', sessionId: 's1', name: 'Session du matin', key: 'C', playing: { session: { events: playedEvents(), key: 'C', offset: 0 } } }),
  take: () => ({ playing: { passage: { events: playedEvents(), key: 'C', offset: 0, duration: 4, label: 'Ta prise' } } }),
  exercise: () => ({ type: 'exercise', mode: 'movement', id: 'mouvement:II-V-I:5', title: 'Mouvement 12 tons — II-V-I majeur en F majeur', name: 'II-V-I majeur',
    key: 'F majeur', keyProgress: '1 / 12 tons', stepProgress: '2 / 3 accords', technique: 'Auto', level: 3,
    chords: [
      { name: 'Gm9', rootPc: 7, quality: 'm9', degree: '2', technique: 'rootless', lh: [43], rh: [58, 62, 65, 69], roles: ['1', 'b3', '5', 'b7', '9'], current: false },
      { name: 'C13', rootPc: 0, quality: '13', degree: '5', technique: 'rootless', lh: [48], rh: [58, 64, 69], roles: ['1', 'b7', '3', '13'], current: true },
      { name: 'Fmaj9', rootPc: 5, quality: 'maj9', degree: '1', technique: 'rootless', lh: [41], rh: [57, 60, 64, 67], roles: ['1', '3', '5', '7', '9'], current: false },
    ], attempts: [], expect: { chords: ['Gm9', 'C13', 'Fmaj9'], technique: null, keyPc: 5, minor: false } }),
};
// Ce que le prompt doit montrer pour chaque contexte joint.
const MARKERS = { tuto: /Cours de gospel|Dm9/, session: /Session du matin|session/i, take: /prise|jeu|joué/i, exercise: /II-V-I|Gm9/ };

let calls = 0;
let lastBody = null;
global.fetch = async (_url, options) => {
  calls += 1;
  lastBody = JSON.parse(options.body);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse simulée du modèle.' } }] }) };
};

// Deux fournisseurs : prompt complet, et prompt compact (Groq, gratuit, celui qu'utilise Narcisse).
const PROVIDERS = {
  complet: { apiKey: 'fake-key', baseUrl: 'https://api.example.test/v1', model: 'test-model', monthlyCap: 50 },
  compact: { apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', monthlyCap: 50 },
};
const rows = [['fournisseur', 'contexte', 'attendu', 'obtenu', 'ok', 'question', 'détail']];
let failed = 0;
for (const [provider, config] of Object.entries(PROVIDERS)) for (const item of BENCH) {
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify(config) };
  const before = calls;
  lastBody = null;
  let result;
  let error = '';
  try {
    result = await sendCopilotMessage({ message: item.q, messages: [], context: CONTEXTS[item.ctx](), conversationId: `bench-${item.ctx}` });
  } catch (err) { error = err?.message || String(err); }
  const route = calls > before ? 'model' : 'local';
  const problems = [];
  if (error) problems.push(`exception : ${error}`);
  else if (!result?.ok) problems.push(`échec : ${result?.error || 'sans message'}`);
  if (item.expect !== 'any' && route !== item.expect) problems.push(`aiguillé vers ${route}`);
  if (route === 'model' && MARKERS[item.ctx]) {
    const system = lastBody?.messages?.find((m) => m.role === 'system')?.content || '';
    if (!MARKERS[item.ctx].test(system)) problems.push('contexte absent du prompt');
  }
  if (route === 'local' && !String(result?.content || '').trim() && !result?.toolResult?.example) problems.push('réponse locale vide');
  if (problems.length) failed += 1;
  rows.push([provider, item.ctx, item.expect, route, problems.length ? 'NON' : 'oui', item.q, problems.join(' ; ')]);
  console.log(`${problems.length ? '\x1b[31m✗' : '\x1b[32m✓'}\x1b[0m [${provider} · ${item.ctx}] ${item.q} → ${route}${problems.length ? ` — ${problems.join(' ; ')}` : ''}`);
}
const out = path.join(process.env.TMPDIR || os.tmpdir(), 'copilot-bench.tsv');
fs.writeFileSync(out, rows.map((r) => r.join('\t')).join('\n'));
console.log(`\n${2 * BENCH.length - failed}/${2 * BENCH.length} passages conformes (${BENCH.length} questions × 2 fournisseurs) — tableau : ${out}`);
if (BENCH.length < 120) { console.log('Banc trop court (< 120 questions)'); process.exitCode = 1; }
if (failed) process.exitCode = 1;

// Connecteur Exercices : un exercice nommé dans la question ou la réponse devient un bouton « Ouvrir … dans Exercices ».
{
  const { exerciseLinks } = await import('./copilot-client.js');
  const { default: catalogue } = await import('../exercise-catalogue.js');
  const named = catalogue.movements.find((m) => m.name.length >= 10);
  const links = exerciseLinks(`Je veux travailler ${named.name.toLowerCase()}`, '');
  const ok = links.length === 1 && links[0].openExercise === named.id;
  console.log(`${ok ? '\x1b[32m✓' : '\x1b[31m✗'}\x1b[0m Connecteur Exercices : « ${named.name} » → bouton d’ouverture`);
  const none = exerciseLinks('C’est quoi un accord de septième ?', 'Un accord de quatre sons.');
  console.log(`${none.length === 0 ? '\x1b[32m✓' : '\x1b[31m✗'}\x1b[0m Connecteur Exercices : rien quand aucun exercice n’est nommé`);
  if (!ok || none.length) process.exitCode = 1;
}
