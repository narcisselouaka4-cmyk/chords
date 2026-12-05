import assert from 'node:assert/strict';
import { compactAttachmentContext } from './copilot-attachment-context.js';
import { longTutorialPromptEvidence, requestedTutorialWindow, tutorialCoverageGap } from './tutorial-prompt-evidence.js';

const duration = 7200;
const selected = 2780;
const remote = 5262;
const transcript = Array.from({ length: 7200 }, (_, start) => ({
  start, end: start + 0.5, text: start === selected ? 'Dans la région, les deux mains se répondent.'
    : start === remote ? 'Cet ornement prismatique utilise Dbmaj7 et un Ré bémol.'
      : start === 1500 ? 'ARCHIVE_INUTILE_MARQUEUR' : 'On entend une courte démonstration du mouvement.',
}));
const chords = Array.from({ length: 3600 }, (_, index) => {
  const start = index * 2;
  return { start, end: start + 2, label: start === remote ? 'Dbmaj7' : 'C' };
});
const noteEvents = chords.map(({ start }) => ({ start, end: start + 1, midi: start === remote ? 73 : 60 }));
const chapters = Array.from({ length: 30 }, (_, index) => ({
  start: index * 240, end: (index + 1) * 240, title: index === 11 ? 'Démonstration en cours' : `Chapitre ${index + 1}`,
}));
const raw = { type: 'tutorial', name: 'Tuto de deux heures', path: '/tuto-long.mp4', duration, coverage: [{ start: 0, end: duration }],
  chapters, chords, transcript, noteEvents, moment: { chosen: true, start: selected, end: selected + 3, now: selected } };
const question = 'Que joue le prof sur Dbmaj7 dans cet ornement prismatique ?';
const text = longTutorialPromptEvidence(raw, question).join('\n');
assert.match(text, /Démonstration en cours/);
assert.match(text, /Dans la région, les deux mains/);
assert.match(text, /\[87:42,0\S*\] Cet ornement prismatique/);
assert.match(text, /87:42,0.*Dbmaj7/);
assert.match(text, /\[87:42,0\] Réb5/);
assert.doesNotMatch(text, /ARCHIVE_INUTILE_MARQUEUR/);
assert.ok(text.length < 3500);

const partial = { ...raw, coverage: [{ start: 0, end: 300 }, { start: 5100, end: 5400 }], moment: null };
assert.match(longTutorialPromptEvidence(partial, 'Que dit-il à 1:00:12 ?').join('\n'), /Ce passage n’est pas encore entièrement analysé/);
assert.equal(tutorialCoverageGap(partial, remote, remote + 2), null);
assert.match(tutorialCoverageGap(partial, 299, 320), /5:00,0–5:20,0/);
assert.deepEqual(requestedTutorialWindow('Peux-tu expliquer le chapitre 3 ?', partial), chapters[2]);
assert.deepEqual(requestedTutorialWindow('Que signifie Démonstration en cours ?', partial), chapters[11]);
assert.match(longTutorialPromptEvidence(partial, 'Explique le chapitre 3').join('\n'), /3 · Chapitre 3 \[8:00,0–12:00,0\]/);

// Le fournisseur n’est qu’une capture locale du véritable payload.
global.window = { AudioContext: class { constructor() { this.state = 'suspended'; } } };
global.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], dispatchEvent: () => true };
const config = { apiKey: 'cle-factice', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b' };
const store = new Map([['piano-jazz-ai-config', JSON.stringify(config)]]);
global.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
let payload;
global.fetch = async (url, options) => {
  assert.equal(new URL(url).hostname, 'api.groq.com');
  payload = JSON.parse(options.body);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse de contrôle.' } }] }) };
};
const { sendCopilotMessage } = await import('./copilot-client.js');
const attachment = compactAttachmentContext('youtube', raw.name, raw);
assert.equal(attachment.chords.length, chords.length, 'La recherche ne se limite pas aux premiers accords de la pièce jointe.');
const sources = [{ kind: 'youtube', status: 'ready', title: raw.name, context: attachment }];
const contexts = [{ ...raw, sources }, { type: 'autonomous', sources }];
for (const context of contexts) {
  const reply = await sendCopilotMessage({ context, message: question });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  const prompt = payload.messages[0].content;
  assert.match(prompt, /Démonstration en cours/);
  assert.equal((prompt.match(/## Chapitres du tutoriel/g) || []).length, 1);
  assert.match(prompt, /87:42,0.*Cet ornement prismatique/);
  assert.doesNotMatch(prompt, /ARCHIVE_INUTILE_MARQUEUR/);
  const tokens = Math.ceil(JSON.stringify({ messages: payload.messages, tools: payload.tools || [] }).length / 3.2)
    + (payload.max_completion_tokens || payload.max_tokens || 0);
  assert.ok(tokens <= 8000, `Budget Groq : ${tokens}`);
  console.log(`Tuto de 2 h ${context.type === 'tutorial' ? 'ouvert' : 'joint'} : ${tokens} jetons estimés, extraits retrouvés.`);
}
payload = null;
const unavailable = await sendCopilotMessage({ context: partial, message: 'Que fait le prof à 1:00:12 ?' });
assert.match(unavailable.content, /pas encore entièrement analysé/);
assert.equal(payload, null);
const missingChapter = await sendCopilotMessage({ context: partial, message: 'Que fait le prof au chapitre 3 ?' });
assert.match(missingChapter.content, /pas encore entièrement analysé/);
assert.equal(payload, null);
