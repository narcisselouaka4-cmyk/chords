// [Claude] — 2026-12-05 — Décodeur du tuto : types de voicings, gamme d'une ligne, regroupement.
import assert from 'node:assert/strict';
import { voicingType, decodedLines } from './tutorial-decoder.js';

let passed = 0;
const check = (label, fn) => { fn(); passed += 1; console.log(`✓ ${label}`); };

// Rém7 serré : Ré4 Fa4 La4 Do5 (62 65 69 72).
check('Serré', () => assert.equal(voicingType({ rightHand: [62, 65, 69, 72], name: 'Dm7' }).type, 'serré'));
check('Drop 2 : la 2e voix depuis le haut descendue (La3 Ré4 Fa4 Do5)', () => {
  const v = voicingType({ rightHand: [57, 62, 65, 72], name: 'Dm7' });
  assert.equal(v.type, 'drop 2');
  assert.match(v.recipe, /Dm7 serré \(Ré4 Fa4 La4 Do5\).*2e note en partant du haut \(La4\)/);
});
check('Drop 3 : la 3e voix descendue (Fa3 Ré4 La4 Do5)', () => assert.equal(voicingType({ rightHand: [53, 62, 69, 72], name: 'Dm7' }).type, 'drop 3'));
check('Drop 2-4 : 2e et 4e voix descendues (Ré3 La3 Fa4 Do5)', () => {
  const v = voicingType({ leftHand: [50, 57], rightHand: [65, 72], name: 'Dm7' });
  assert.equal(v.type, 'drop 2-4');
  assert.match(v.recipe, /2e note en partant du haut, puis la 4e/);
});
check('Basse seule à gauche : forme lue à droite (Ré2 | Fa3 La3 Do4 Mi4 = serré)', () =>
  assert.equal(voicingType({ leftHand: [38], rightHand: [53, 57, 60, 64], name: 'Dm9' }).type, 'serré'));
check('Sans fondamentale : Fa La Do Mi sur Dm9 sans Ré', () => assert.equal(voicingType({ rightHand: [53, 57, 60, 64], name: 'Dm9' }).rootless, true));
check('Quartes : Ré Sol Do Fa', () => assert.equal(voicingType({ rightHand: [50, 55, 60, 65], name: 'Dm11' }).type, 'en quartes'));
check('Deux notes : pas de type', () => assert.equal(voicingType({ rightHand: [60, 64] }), null));

// Ligne de blues en Réb sur Db7 : Réb Mi Solb Sol Lab Si Réb (blues de Réb = Réb Mi Solb Sol Lab Si).
const line = (midis, at = 10, step = 0.25) => midis.map((midi, i) => ({ midi, start: at + i * step, end: at + i * step + 0.2, hand: 'rh' }));
const blues = line([61, 64, 66, 67, 68, 71, 73]);
check('Ligne : gamme blues de Réb reconnue, sans note de passage', () => {
  const out = decodedLines({ notes: blues, chords: [{ start: 0, end: 30, label: 'Db7' }], start: 0, end: 30 }).join('\n');
  assert.match(out, /gamme Réb blues \(toutes ses notes en font partie\)/);
  assert.doesNotMatch(out, /Réb4|Mi4/, 'pas de liste de notes avec octave');
});
check('Deux lignes voisines de même gamme : une seule phrase', () => {
  const out = decodedLines({ notes: [...blues, ...line([73, 71, 68, 67, 66, 64, 61], 14)], chords: [{ start: 0, end: 30, label: 'Db7' }], start: 0, end: 30 });
  assert.equal(out.filter((l) => /gamme Réb blues/.test(l)).length, 1);
  assert.match(out.join('\n'), /2 lignes dans la gamme/);
});
check('Accords successifs en drop 2 regroupés', () => {
  const chord = (at, midis, label) => midis.map((midi) => ({ midi, start: at, end: at + 1.8, hand: 'rh' }));
  const notes = [...chord(0, [57, 62, 65, 72]), ...chord(2, [55, 60, 64, 71]), ...chord(4, [55, 59, 62, 69])];
  const chords = [{ start: 0, end: 2, label: 'Dm7' }, { start: 2, end: 4, label: 'Cmaj7' }, { start: 4, end: 6, label: 'G7' }];
  const out = decodedLines({ notes, chords, start: 0, end: 6 }).join('\n');
  assert.match(out, /0:00–0:04 : 3 accords \(Dm7, Cmaj7, G7\), tous en voicing drop 2/);
});
check('Aucune note : rien', () => assert.deepEqual(decodedLines({ notes: [], chords: [] }), []));

// Le bloc arrive au modèle avec la question (faux fournisseur, prompt complet et Groq compact).
{
  globalThis.window = { AudioContext: class {} };
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, createElement: () => ({ style: {}, setAttribute() {}, classList: { add() {} } }) };
  if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } };
  let system = '';
  let request;
  globalThis.fetch = async (_u, options) => {
    request = JSON.parse(options.body);
    system = request.messages.find((m) => m.role === 'system')?.content || '';
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse simulée.' } }] }) };
  };
  const { sendCopilotMessage } = await import('./copilot-client.js');
  const { compactAttachmentContext } = await import('./copilot-attachment-context.js');
  const at = (t, midis) => midis.map((midi) => ({ midi, start: t, end: t + 1.8, hand: 'rh' }));
  const noteEvents = [...at(1, [53, 60, 62, 69]), ...at(3, [50, 57, 58, 65])];
  const chords = [{ start: 0, end: 2.5, label: 'F6' }, { start: 2.5, end: 5, label: 'Bbmaj7' }];
  const context = { type: 'tutorial', path: '/t/drop2.mp4', name: 'Drop 2 en Fa', key: 'F', chords, noteEvents,
    moment: { now: 5, start: 0, end: 5, chords, noteCount: noteEvents.length, timeline: [], transcript: [] } };
  for (const [label, baseUrl] of [['complet', 'https://api.example.test/v1'], ['Groq compact', 'https://api.groq.com/openai/v1']]) {
    store['piano-jazz-ai-config'] = JSON.stringify({ apiKey: 'fake', baseUrl, model: 'test-model', monthlyCap: 50 });
    system = '';
    await sendCopilotMessage({ message: 'C’est quoi ce voicing ?', messages: [], context, conversationId: 'decodeur-' + label });
    check(`Prompt ${label} : le bloc décodé (drop 2 et sa recette) part avec la question`, () => {
      assert.match(system, /Ce que l'application reconnaît ici/);
      assert.match(system, /voicing drop 2\. Recette : pars de F6 serré/);
    });
  }
  const longGrid = Array.from({ length: 48 }, (_, index) => {
    const labels = index < 36 ? ['C', 'F', 'G7', 'Am'] : ['Db', 'Gb', 'Ab7', 'Bbm'];
    const start = index * 3;
    return { start, end: start + 3, label: labels[index % 4] };
  });
  const global = compactAttachmentContext('youtube', 'Cover', {
    ...context, key: 'C', duration: 144, chords: longGrid, noteEvents: [],
  });
  const previous = request;
  const history = [];
  for (const [message, attached] of [
    ['Analyse le jeu du pianiste', global],
    ['Qu’est-ce qu’il fait dans cette vidéo ?', global],
    ['Analyse cette cover', { type: 'autonomous', sources: [{ context: global }] }],
    ["Analyze the pianist's playing", global],
    ['What is the pianist doing in this video?', global],
  ]) {
    const reply = await sendCopilotMessage({ message, messages: [], context: attached, conversationId: 'analyse-cover' });
    check(`Analyse locale de « ${message} »`, () => {
      assert.equal(request, previous);
      assert.equal(reply.toolResult.coverAnalysis.path, global.path);
      assert.equal(reply.toolResult.coverAnalysis.duration, 144);
      assert.match(reply.content, /Base en Ré♭ majeur : I Db · IV Gb · V Ab · vi Bbm/);
    });
    history.splice(0, 2, { role: 'user', content: message },
      { role: 'assistant', content: reply.content, toolResult: reply.toolResult });
  }
  await sendCopilotMessage({ message: 'Quels accords joue-t-il dans le pont ?', messages: history, context: global, conversationId: 'analyse-cover' });
  check('Question de suivi Groq : le bloc calculé reste dans le contexte', () => {
    assert.notEqual(request, previous);
    assert.match(JSON.stringify(request.messages), /Base en Ré♭ majeur : I Db · IV Gb · V Ab · vi Bbm/);
    const input = JSON.stringify({ messages: request.messages, tools: request.tools || [] }).length;
    assert.ok(Math.ceil(input / 3.2) + (request.max_completion_tokens ?? request.max_tokens ?? 0) <= 8000);
  });
  const sound = await sendCopilotMessage({ message: 'Analyse le jeu', context: { ...global, fromSound: true } });
  check('Son seul : analyse harmonique disponible, techniques absentes', () => {
    assert.equal(sound.toolResult.coverAnalysis.key.name, 'Do majeur');
    assert.deepEqual(sound.toolResult.coverAnalysis.summary, []);
    assert.equal(sound.toolResult.coverAnalysis.fromSound, true);
  });
}

console.log(`\n=== Résultat : ${passed}/${passed} contrôles passés ===`);
