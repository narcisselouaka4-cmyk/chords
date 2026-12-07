import assert from 'node:assert/strict';
import { startMockProvider } from '../../scripts/copilot-e2e/mock-provider.mjs';
import { autonomousSource } from './conversation-attachments.js';

global.window = { AudioContext: class { constructor() { this.state = 'suspended'; } } };
global.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], dispatchEvent: () => true };
const store = new Map();
global.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
const { conversationTurnContext } = await import('./copilot-tab.js');
const { sendCopilotMessage } = await import('./copilot-client.js');
const { registerCopilotContext } = await import('./copilot-context.js');

const mock = await startMockProvider();
store.set('piano-jazz-ai-config', JSON.stringify({ apiKey: 'cle-de-test-locale', baseUrl: mock.url, model: 'mock-model' }));
const attachment = (kind, title, raw, day) => ({
  id: title, kind, title, status: 'ready', sentWith: `2026-01-0${day}T08:00:00.000Z`, ref: { key: title, context: raw },
});
const events = [
  { type: 'note_on', time: 0.13, note: 49, velocity: 0.72 },
  { type: 'control', time: 0.2, controller: 64, value: 127 },
  { type: 'note_on', time: 0.39, note: 64, velocity: 0.65 },
  { type: 'note_off', time: 0.49, note: 49 },
  { type: 'note_off', time: 0.94, note: 64 },
  { type: 'control', time: 1.13, controller: 64, value: 0 },
];
const expected = [
  { type: 'noteOn', time: 0.13, note: 49, velocity: 0.72 },
  { type: 'sustain', time: 0.2, value: true },
  { type: 'noteOn', time: 0.39, note: 64, velocity: 0.65 },
  { type: 'noteOff', time: 0.49, note: 49 },
  { type: 'noteOff', time: 0.94, note: 64 },
  { type: 'sustain', time: 1.13, value: false },
];
const tutorial = attachment('youtube', 'Leçon vidéo', {
  path: '/test/lecon.mp4', key: 'C', moment: { start: 4, end: 6, chosen: true },
  noteEvents: [{ midi: 73, start: 4, end: 4.7, hand: 'rh' }],
}, 1);
const session = attachment('session', 'Session du matin', { events, key: 'C', duration: 2 }, 3);
const entry = { source: autonomousSource(), attachments: [tutorial, session] };
const contextFor = (attachments) => conversationTurnContext({ ...entry, attachments });
const user = (content) => ({ role: 'user', content });
const assistant = (content) => ({ role: 'assistant', content });
const send = (message, context, history = []) => sendCopilotMessage({ message, messages: [...history, user(message)], context });
const generic = (chords = ['C', 'F', 'G7', 'C']) => ({
  text: 'Voici un exemple.',
  toolCalls: [{ name: 'play_progression', arguments: { chords } }],
});

try {
  const context = await conversationTurnContext(entry);
  assert.equal(context.type, 'autonomous');
  assert.equal(context.sources.length, 2);
  const question = "c'est quoi la progression de la session ?";
  mock.enqueue({ text: 'La progression de ta session est Do – Fa – Sol7 – Do.' });
  const progression = await send(question, context);
  assert.match(progression.content, /Do – Fa – Sol7 – Do/);
  assert(mock.requests[0].body.tools.some((tool) => tool.function.name === 'play_my_playing'));
  const replay = await send('Rejoue-le au piano.', context, [user(question), assistant(progression.content)]);
  assert.equal(replay.toolResult.example.source, 'session');
  assert.deepEqual(replay.toolResult.example.events, expected);
  assert.equal(replay.toolResult.example.beats, 2);
  assert.equal(replay.autoplay, true);
  const afterSessionCopy = await conversationTurnContext({ ...entry, lastTake: { events, offset: 0 } });
  const ownPlaying = await send('Fais-le-moi entendre.', afterSessionCopy, [
    user('Que penses-tu de mon jeu ?'), assistant('Tu laisses sonner la basse.'),
  ]);
  assert.equal(ownPlaying.toolResult.example.source, 'session');

  mock.reset();
  mock.enqueue(generic());
  const explicit = await send('Rejoue ma session', context);
  assert.equal(explicit.toolResult.example.source, 'session');
  assert.deepEqual(explicit.toolResult.example.events, expected);
  const succession = await send('Rejoue l’enchaînement de ma session.', context);
  assert.deepEqual(succession.toolResult.example.events, expected);
  const entire = await send('Rejoue ma session en entier.', context);
  assert.deepEqual(entire.toolResult.example.events, expected);
  const inEFlat = await send('Rejoue ma session en mi bémol.', context);
  assert.deepEqual(inEFlat.toolResult.example.events.map(({ hand, ...event }) => event), expected.map((event) => (
    event.note ? { ...event, note: event.note + 3 } : event
  )));
  assert.equal(mock.requests.length, 0, 'Un appel générique du modèle ne peut pas prendre la main sur ce rejeu local.');
  const missing = await send('Rejoue ma session', await contextFor([tutorial]));
  assert.equal(missing.toolResult.example, null);
  assert.deepEqual(missing.toolResult.played, []);
  assert.match(missing.content, /Joins-la.*Sessions MIDI/);
  assert.equal(mock.requests.length, 0);

  const teacher = await send('Rejoue-le au piano.', context, [
    user('Que joue le prof dans ce passage du tuto ?'), assistant('Il joue une note tenue.'),
  ]);
  assert.equal(teacher.toolResult.example.kind, 'tutorial');
  assert.equal(teacher.toolResult.example.tutorialStart, 4);
  assert.equal(teacher.toolResult.example.tutorialEnd, 6);
  assert.deepEqual(teacher.toolResult.example.events.filter((e) => e.type === 'noteOn').map((e) => e.note), [73]);
  const fromAnswer = await send('Fais-le-moi entendre.', context, [user('Et ici ?'), assistant('Dans la vidéo, le pianiste tient la note.')]);
  assert.equal(fromAnswer.toolResult.example.kind, 'tutorial');
  const noNotes = await send('Rejoue le passage du tuto.', await contextFor([
    { ...tutorial, ref: { ...tutorial.ref, context: { notesUnavailable: 'le relevé est vide' } } }, session,
  ]));
  assert.equal(noNotes.toolResult.example, null);
  assert.match(noNotes.content, /relevé est vide.*Vue vidéo/);

  mock.reset();
  mock.enqueue(generic(['Gm7', 'C7', 'Fmaj7']));
  const iiVi = await send('joue-moi un ii-V-I en Fa', context);
  assert.equal(mock.requests.length, 1);
  assert.equal(iiVi.toolResult.example.kind, 'progression');
  assert.match(iiVi.toolResult.example.title, /Gm7.*C7.*Fmaj7/);

  const older = attachment('session', 'Session ancienne', { events: events.slice(2, 4), key: 'C' }, 2);
  const take = attachment('take', 'Prise du soir', { events: events.slice(2, 5), duration: 1 }, 4);
  const olderTake = attachment('take', 'Prise ancienne', { events: events.slice(0, 2) }, 2);
  registerCopilotContext('keyboard', () => ({ transpose: 2 }));
  const multiple = await contextFor([tutorial, session, take, older, olderTake]);
  assert.equal(multiple.playing.session.events, events);
  assert.equal(multiple.playing.session.offset, 2);
  assert.deepEqual(multiple.playing.passage.events, take.ref.context.events);
  const transposed = await send('Rejoue ma session', multiple);
  assert.deepEqual(transposed.toolResult.example.events, expected.map((event) => (
    event.note ? { ...event, note: event.note + 2 } : event
  )));
  const latest = await send('Rejoue-la.', multiple, [user('C’est bon ?'), assistant('Oui.')]);
  assert.equal(latest.toolResult.example.source, 'passage');
  assert.deepEqual(latest.toolResult.example.events, expected.slice(2, 5));
  const replayAgain = await send('Rejoue-la.', multiple, [
    user('Rejoue-le au piano.'), { ...assistant(replay.content), toolResult: replay.toolResult },
  ]);
  assert.equal(replayAgain.toolResult.example.source, 'session');
  const wrongSource = await send('Rejoue ma session.', await contextFor([take]));
  assert.equal(wrongSource.toolResult.example, null);
  assert.match(wrongSource.content, /Joins-la.*Sessions MIDI/);

  const exercise = attachment('exercise', 'Mes voicings', { chords: [{ name: 'Dm', lh: [38], rh: [57], current: true }] }, 5);
  mock.reset();
  mock.enqueue(generic());
  const written = await send('Rejoue cet exercice.', await contextFor([tutorial, exercise]));
  assert.equal(written.toolResult.example.kind, 'exercise');
  assert.deepEqual(written.toolResult.example.events.filter((e) => e.type === 'noteOn').map((e) => e.note), [38, 57]);
  const emptyStudy = attachment('exercise', 'Étude sans attaques', {
    chords: exercise.ref.context.chords,
    study: { tempo: 96, chords: [{ studyStep: { beats: 2, attacks: [] }, voicing: { leftHand: [38], rightHand: [57] } }] },
  }, 6);
  mock.enqueue(generic());
  const unavailableStudy = await send('Rejoue cet exercice.', await contextFor([emptyStudy]));
  assert.equal(unavailableStudy.toolResult.example, null);
  const missingExercise = await send('Rejoue cet exercice.', context);
  assert.equal(missingExercise.toolResult.example, null);
  assert.match(missingExercise.content, /Ouvre-le dans « Exercices »/);
  console.log('✓ Rejeu des pièces jointes, sujet de l’échange, refus sans substitution et exemple générique demandé');
} finally {
  await mock.close();
}
