// Régression : des notes détachées étaient tenues jusqu'au changement
// d'harmonie, puis noyées sous une pédale inventée (vidéo Rebelion).
import assert from 'node:assert/strict';
import { buildDrawnVideoAnalysis } from './drawn-video-analysis.js';
import { samplesToNoteEvents, passageExample } from './teacher-notes.js';
import { sendCopilotMessage } from './copilot-client.js';

const samples = Array.from({ length: 600 }, (_, i) => ({
  t: i / 30,
  keys: i % 12 < 3 ? [48, 60, 63, 67].map((midi) => ({ midi, hand: 'lh' })) : [],
}));
const raw = samplesToNoteEvents(samples, 1 / 30);
const analysis = buildDrawnVideoAnalysis({ samples, sampleInterval: 1 / 30 });
assert.equal(analysis.flashHighlights, true, 'le regroupement harmonique reste disponible');
assert.deepEqual(analysis.noteEvents, raw, 'attaques ET relâchements du relevé gardés');
assert.ok(analysis.noteEvents.every((n) => n.end - n.start < 0.11), 'aucune tenue harmonique dans le rejeu');
assert.deepEqual(analysis.pedals, [], 'pas de pédale mesurée : aucune pédale ajoutée');
const replay = passageExample(analysis.noteEvents, { start: 0, end: 20, pedals: analysis.pedals });
assert.equal(replay.events.filter((e) => e.type === 'noteOn').length, raw.length, 'chaque attaque rejouée une fois');
assert.ok(!replay.events.some((e) => e.type === 'sustain'), 'rejeu sans pédale inférée');
// Même un jeu bref mais non répétitif doit respecter l'absence explicite de pédale.
const sparse = [{ midi: 60, start: 0, end: 0.15 }, { midi: 63, start: 0.5, end: 0.65 }];
assert.ok(!passageExample(sparse, { start: 0, end: 1, pedals: [] }).events.some((e) => e.type === 'sustain'));
const measured = passageExample(sparse, { start: 0, end: 1, pedals: [{ start: 0.04, end: 0.9 }] });
assert.ok(measured.events.some((e) => e.type === 'sustain' && e.value), 'une pédale réellement fournie est conservée');
const stored = JSON.parse(JSON.stringify(analysis));
assert.deepEqual(stored.noteEvents, raw, 'persistance sans réintroduire les tenues');
let cloudCalls = 0;
const previousFetch = globalThis.fetch;
globalThis.fetch = () => { cloudCalls++; throw new Error('Le rejeu source doit rester local.'); };
try {
  const response = await sendCopilotMessage({ message: 'Rejoue ce passage.', messages: [], context: {
    type: 'tutorial', path: '/fixture/clavier.mp4', name: 'Clavier de contrôle',
    noteEvents: sparse, pedals: [], moment: { start: 0, end: 1, chosen: true },
  } });
  assert.ok(response.toolResult?.example?.events.some((e) => e.type === 'sustain'),
    'la route Copilot traite le relevé vide comme aucune pédale mesurée et garde le repli harmonique');
  assert.equal(cloudCalls, 0, 'aucun modèle ne réinvente le rejeu');
} finally { globalThis.fetch = previousFetch; }
console.log('✓ Clavier dessiné : 11 contrôles de durée, attaques, pédale, persistance et route Copilot');
