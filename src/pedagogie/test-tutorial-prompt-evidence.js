import assert from 'node:assert/strict';
import { compactAttachmentContext } from './copilot-attachment-context.js';

const storage = new Map();
globalThis.localStorage = { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
globalThis.window = { AudioContext: class { constructor() { this.state = 'suspended'; } } };
globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], dispatchEvent: () => true };
globalThis.CustomEvent ||= class { constructor(type) { this.type = type; } };
const { sendCopilotMessage } = await import('./copilot-client.js');

const requests = [];
globalThis.fetch = async (_url, options) => {
  requests.push(JSON.parse(options.body));
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse de contrôle.' } }] }) };
};
const question = "c'est quoi la ligne mélodique dans la vidéo ?";
const narration = "Il y a une ligne mélodique à respecter. Ligne mélodique qui est la suivante.";
const prefix = 'Introduction du cours et présentation des accords. '.repeat(5);
const ending = 'Toutes les notes du dessus sont à garder.';
const notes = (shift = 0) => [
  [48, 14.7], [81, 14.72], [77, 15.04], [76, 15.34], [72, 15.65],
  [69, 17.49], [65, 17.73], [64, 17.88], [60, 18.21],
].map(([midi, time]) => ({ midi, start: time + shift, end: time + shift + 0.1 }));
const raw = {
  name: 'Cours de drop 2', path: '/test/drop-2.mp4', duration: 59.65, key: 'Bb',
  chords: [{ start: 15.62, end: 16.25, label: 'C' }], noteEvents: notes(),
  transcript: [
    { start: 7.02, end: 17, text: prefix + narration },
    ...Array.from({ length: 12 }, (_, i) => ({ start: 23 + i * 2, end: 24 + i * 2, text: `Explication ${i + 1}.` })),
    { start: 57.8, end: 59.49, text: ending },
  ],
};
const source = compactAttachmentContext('youtube', raw.name, raw);
const history = [
  { role: 'user', content: 'Quelle est la progression de ma session ?' },
  { role: 'assistant', content: 'Voici un exemple de ta progression.', toolResult: { example: {
    kind: 'progression', source: { kind: 'exemple nommé', label: 'C → F → G7 → C' },
  } } },
  { role: 'user', content: question },
];

for (const baseUrl of ['https://example.test/v1', 'https://api.groq.com/openai/v1']) {
  storage.set('piano-jazz-ai-config', JSON.stringify({ apiKey: 'fake-test', baseUrl, model: 'openai/gpt-oss-120b' }));
  for (const context of [
    { ...raw, type: 'tutorial', moment: { now: 15.5, start: 0, end: 15.5 } },
    { type: 'autonomous', sources: [{ kind: 'youtube', status: 'ready', title: raw.name, context: source }] },
  ]) {
    const before = requests.length;
    const result = await sendCopilotMessage({ message: question, messages: history, context });
    assert.ok(result.ok);
    assert.equal(requests.length, before + 1, 'la question part au modèle malgré l’exemple MIDI précédent');
    assert.equal(result.toolResult.example, null);
    const body = requests.at(-1);
    const system = body.messages[0].content;
    assert.ok(system.includes(`[0:07,0–0:17,0] ${prefix}${narration}`));
    assert.ok(system.includes(`[0:57,8–0:59,5] ${ending}`), 'parole conservée au-delà du 12e passage');
    assert.match(system, /\[0:14,7–0:15,7\] La5 → Fa5 → Mi5 → Do5/);
    assert.match(system, /\[0:17,5–0:18,2\] La4 → Fa4 → Mi4 → Do4/);
    assert.match(system, /explications priment.*divergent.*dis que tu ne sais pas.*N'invente/);
    assert.equal(body.messages.at(-1).content, question);
    assert.ok(!body.tools?.some((tool) => tool.function.name.startsWith('play_')));
    if (baseUrl.includes('groq')) {
      const estimate = Math.ceil(JSON.stringify({ messages: body.messages, tools: body.tools || [] }).length / 3.2);
      assert.ok(estimate + body.max_completion_tokens <= 8000);
    }
  }
}

const longQuestion = 'Quelle est la ligne mélodique dans la vidéo à 2:14 ?';
const long = compactAttachmentContext('tutorial', raw.name, {
  ...raw, duration: 270, noteEvents: notes(120),
  transcript: [
    ...Array.from({ length: 15 }, (_, i) => ({ start: i * 5, end: i * 5 + 2, text: 'Mise en place rythmique. '.repeat(10) })),
    { start: 133, end: 135, text: narration },
    { start: 220, end: 223, text: 'Passage final éloigné. '.repeat(100) },
  ],
});
const longResult = await sendCopilotMessage({ message: longQuestion, context: long });
assert.ok(longResult.ok);
const longBody = requests.at(-1);
const longPrompt = longBody.messages[0].content;
assert.ok(longPrompt.includes(`[2:13,0–2:15,0] ${narration}`));
assert.match(longPrompt, /\[2:14,7–2:15,7\] La5 → Fa5 → Mi5 → Do5/);
assert.match(longPrompt, /extraits pertinents/);
assert.doesNotMatch(longPrompt, /Passage final éloigné/);
assert.ok(Math.ceil(JSON.stringify({ messages: longBody.messages, tools: longBody.tools }).length / 3.2)
  + longBody.max_completion_tokens <= 8000);

const before = requests.length;
const missing = await sendCopilotMessage({ message: question, messages: history, context: { type: 'tutorial', name: 'Vidéo sans relevé' } });
assert.ok(missing.ok);
assert.match(missing.content, /Je ne sais pas/);
assert.equal(missing.toolResult.example, null);
assert.equal(requests.length, before);

const failed = { type: 'tutorial', name: 'Vidéo analysée', narration: { available: false, reason: 'failed' } };
const failedWithoutNotes = await sendCopilotMessage({ message: question, context: failed });
assert.match(failedWithoutNotes.content, /je n’ai pas pu entendre ce que dit le professeur/);
assert.equal(requests.length, before);

const failedAttachment = compactAttachmentContext('youtube', failed.name, { ...failed, noteEvents: notes() });
await sendCopilotMessage({ message: question, context: {
  type: 'autonomous', sources: [{ kind: 'youtube', status: 'ready', title: failed.name, context: failedAttachment }],
} });
assert.match(requests.at(-1).messages[0].content, /La transcription a échoué.*Je n’ai pas pu entendre ce qu’il dit/);
console.log('Voix du dessus et parole horodatée vérifiées pour les deux prompts, en Vue tuto et pièce jointe, avec un tuto long et un relevé absent.');
