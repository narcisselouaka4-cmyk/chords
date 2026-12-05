// [Claude] — 2026-09-06 — Tests du client Copilot IA (setup + dynamic import).
//
// simple-synth.js a besoin de window.AudioContext au chargement du module.
// Ce fichier configure d'abord le fake window, puis importe dynamiquement
// copilot-client.js APRÈS que window soit prêt.

import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// 1. Configuration du fake window AVANT tout import
function makeFakeNode() {
  return {
    connect() {},
    gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} },
    frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    detune: { value: 0 },
    Q: { value: 0 },
    start() {},
    stop() {},
    type: 'sine',
    buffer: null,
  };
}

global.window = {
  AudioContext: class FakeAudioContext {
    constructor() { this.state = 'suspended'; }
    createGain() { return makeFakeNode(); }
    createOscillator() { return makeFakeNode(); }
    createBiquadFilter() { return makeFakeNode(); }
    createBufferSource() { return makeFakeNode(); }
    decodeAudioData() { return Promise.resolve(makeFakeNode()); }
    async resume() { this.state = 'running'; }
    get currentTime() { return 0; }
    get destination() { return makeFakeNode(); }
  },
};
global.localStorage = {
  store: {},
  getItem(k) { return this.store[k] ?? null; },
  setItem(k, v) { this.store[k] = v; },
  removeItem(k) { delete this.store[k]; },
};

// 1 bis. Document minimal pour tester les fonctions qui lisent le DOM
if (!globalThis.CustomEvent) {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, options = {}) {
      super(type, options);
      this.detail = options.detail ?? null;
    }
  };
}

global.document = {
  getElementById(id) {
    return this._els?.[id] ?? null;
  },
  querySelector(sel) {
    if (sel === '#keyboard-container svg') return this._svg ?? null;
    if (sel === '#keyboard-annotation-layer .keyboard-annotation-marker') {
      return (this._markers || [])[0] ?? null;
    }
    return null;
  },
  querySelectorAll(sel) {
    if (sel === '#keyboard-annotation-layer .keyboard-annotation-marker') {
      return this._markers || [];
    }
    return [];
  },
  _els: {},
  _markers: [],
  resetMock() {
    this._els = {};
    this._svg = null;
    this._markers = [];
  },
  setPanel(collapsed = false) {
    this._els['keyboard-panel'] = { classList: { contains: () => collapsed } };
  },
  setSvg(width = 200, height = 150) {
    this._svg = {
      getBoundingClientRect() {
        return { left: 0, top: 0, width, height };
      },
    };
  },
  setKey(midi, x = 0, y = 0, w = 40, h = 150) {
    const rect = { left: x, top: y, width: w, height: h };
    this._els[`note-${midi}`] = {
      getBoundingClientRect() { return rect; },
    };
  },
  setLayer() {
    this._els['keyboard-annotation-layer'] = {
      innerHTML: '',
      appendChild(child) {
        this.innerHTML += child._html;
        global.document._markers.push(child);
      },
    };
  },
  createElement(tag) {
    const el = { _tag: tag, style: {} };
    el.setAttribute = (k, v) => { el[k] = v; };
    el.classList = {
      _class: '',
      add(c) { this._class += (this._class ? ' ' : '') + c; },
    };
    Object.defineProperty(el, 'innerHTML', {
      get() { return this._html || ''; },
      set(v) { this._html = v; },
    });
    return el;
  },
  dispatchEvent(evt) {
    return true;
  },
};

// 2. Import dynamique APRÈS le setup de window
const { sendCopilotMessage, executeToolCalls, wantsToHear, myPlayingRequest, melodyChordsRequest, wantsMelodyChords, setCopilotTimeout, tutorialToolCalls, transferTargets, extractTextToolCalls, asksForExample, isStructureQuestion, structureFocus, HEAR_IT_ACTION } = await import('./copilot-client.js');
const { applyQuestion, otherKeyQuestion, parseTutorialRequest } = await import('./tutorial-questions.js');
const { songStructure } = await import('./song-structure.js');

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`${'\x1b[32m'}✓${'\x1b[0m'} ${name}`);
  } else {
    failed += 1;
    console.log(`${'\x1b[31m'}✗${'\x1b[0m'} ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// [Claude] — 2026-11-11 — Fournisseur qui reçoit les consignes complètes (ni Groq ni OpenRouter).
const FULL_PROMPT_CONFIG = () => ({ 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.example.test/v1', model: 'test-model', monthlyCap: 50 }) });

function testToolCalls() {
  const result = executeToolCalls([
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, durationMs: 500 }) } },
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 200 }) } },
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 10 }) } },
    { function: { name: 'unknown_tool', arguments: '{}' } },
    { function: { name: 'play_note', arguments: 'not json' } },
  ]);
  check('Une note valide est jouée', result.played.length >= 1);
  check('Les notes hors 21–108 sont ignorées', result.ignored >= 2);
  check('Les outils inconnus sont ignorés', result.ignored >= 1);
}

async function testNoKey() {
  global.localStorage.store = {};
  const res = await sendCopilotMessage({ message: 'Bonjour', messages: [], context: {} });
  check('Sans clé API, le client retourne une erreur', res.ok === false);
  check("L'erreur mentionne la clé API", res.error.includes('clé') || res.error.includes('API'));
}

async function test401() {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: false, status: 401, text: async () => 'Unauthorized' });
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  const res = await sendCopilotMessage({ message: 'Test', messages: [], context: {} });
  check('Une erreur 401 retourne AI_API_KEY_INVALID', res.error === 'AI_API_KEY_INVALID');
  global.fetch = originalFetch;
}

function checkAllObjectsHaveAdditionalPropertiesFalse(schema, path = 'schema') {
  if (typeof schema !== 'object' || schema === null) return null;
  if (schema.type === 'object') {
    if (schema.additionalProperties !== false) {
      return `Objet ${path} n'a pas additionalProperties: false`;
    }
  }
  if (Array.isArray(schema.properties)) {
    // Certains schémas peuvent être exprimés sous forme de tableau (tuple).
    for (let i = 0; i < schema.properties.length; i++) {
      const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.properties[i], `${path}.properties[${i}]`);
      if (sub) return sub;
    }
  } else if (schema.properties && typeof schema.properties === 'object') {
    for (const key of Object.keys(schema.properties)) {
      const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.properties[key], `${path}.properties.${key}`);
      if (sub) return sub;
    }
  }
  if (schema.items && typeof schema.items === 'object') {
    const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.items, `${path}.items`);
    if (sub) return sub;
  }
  if (schema.anyOf && Array.isArray(schema.anyOf)) {
    for (let i = 0; i < schema.anyOf.length; i++) {
      const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.anyOf[i], `${path}.anyOf[${i}]`);
      if (sub) return sub;
    }
  }
  if (schema.oneOf && Array.isArray(schema.oneOf)) {
    for (let i = 0; i < schema.oneOf.length; i++) {
      const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.oneOf[i], `${path}.oneOf[${i}]`);
      if (sub) return sub;
    }
  }
  if (schema.allOf && Array.isArray(schema.allOf)) {
    for (let i = 0; i < schema.allOf.length; i++) {
      const sub = checkAllObjectsHaveAdditionalPropertiesFalse(schema.allOf[i], `${path}.allOf[${i}]`);
      if (sub) return sub;
    }
  }
  return null;
}

async function testRequestBodySchemaAndTokens() {
  const originalFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Réponse de test.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  await sendCopilotMessage({ message: 'Quels outils envoies-tu ?', messages: [], context: {} });

  check('Le corps de requête a été capturé', capturedBody !== null);
  check('Le corps utilise max_completion_tokens et non max_tokens', capturedBody?.max_completion_tokens === 1200 && !('max_tokens' in capturedBody));
  check('Le tableau tools est présent et non vide', Array.isArray(capturedBody?.tools) && capturedBody.tools.length > 0);

  let schemaError = null;
  for (let i = 0; i < (capturedBody?.tools || []).length; i++) {
    const parameters = capturedBody.tools[i]?.function?.parameters;
    if (!parameters) {
      schemaError = `Outil ${i} n'a pas de function.parameters`;
      break;
    }
    schemaError = checkAllObjectsHaveAdditionalPropertiesFalse(parameters, `tools[${i}].function.parameters`);
    if (schemaError) break;
  }
  check('Tout objet type: object du schéma tools porte additionalProperties: false', schemaError === null, schemaError || '');

  global.fetch = originalFetch;
}

async function testMessagesSanitizedBeforeApiCall() {
  const originalFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Réponse de test.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const messagesWithExtraFields = [
    { role: 'user', content: 'Première question', timestamp: '2026-09-08T10:00:00Z' },
    { role: 'assistant', content: 'Première réponse', toolResult: { played: [] }, timestamp: '2026-09-08T10:00:01Z' },
  ];
  await sendCopilotMessage({ message: 'Deuxième question', messages: messagesWithExtraFields, context: {} });

  check('Le corps de requête a été capturé (sanitization)', capturedBody !== null);

  const apiMessages = capturedBody?.messages || [];
  const userMessages = apiMessages.filter((m) => m.role === 'user');
  const assistantMessages = apiMessages.filter((m) => m.role === 'assistant');

  check('Les messages utilisateur gardent seulement role et content', userMessages.every((m) => Object.keys(m).length === 2 && 'role' in m && 'content' in m));
  check('Les messages assistant gardent seulement role et content', assistantMessages.every((m) => Object.keys(m).length === 2 && 'role' in m && 'content' in m));
  check('timestamp est retiré des messages envoyés à l\'API', apiMessages.every((m) => !('timestamp' in m)));
  check('toolResult est retiré des messages envoyés à l\'API', apiMessages.every((m) => !('toolResult' in m)));
  check('Le message système est présent', apiMessages[0]?.role === 'system');
  check('Le message en cours est ajouté à la fin', apiMessages[apiMessages.length - 1]?.content === 'Deuxième question');

  global.fetch = originalFetch;
}

async function testAutonomousModeNoPhantomContext() {
  const originalFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (url, options) => {
    capturedBody = JSON.parse(options.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Réponse de test.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  await sendCopilotMessage({ message: 'Bonjour', messages: [], context: null });

  check('Le corps de requête a été capturé (contexte null)', capturedBody !== null);

  const systemMessage = capturedBody?.messages?.find((m) => m.role === 'system')?.content || '';
  check('Mode autonome (null) : PAS de section "Tutoriel en cours"', !systemMessage.includes('## Tutoriel en cours'));
  check('Mode autonome (null) : PAS de section "Session MIDI en cours"', !systemMessage.includes('## Session MIDI en cours'));
  check('Mode autonome (null) : contient toujours "Clavier MIDI virtuel"', systemMessage.includes('Clavier MIDI virtuel :'));

  capturedBody = null;
  await sendCopilotMessage({ message: 'Bonjour', messages: [], context: {} });

  check('Le corps de requête a été capturé (contexte {})', capturedBody !== null);

  const systemMessage2 = capturedBody?.messages?.find((m) => m.role === 'system')?.content || '';
  check('Mode autonome ({}) : PAS de section "Tutoriel en cours"', !systemMessage2.includes('## Tutoriel en cours'));
  check('Mode autonome ({}) : PAS de section "Session MIDI en cours"', !systemMessage2.includes('## Session MIDI en cours'));
  check('Mode autonome ({}) : contient toujours "Clavier MIDI virtuel"', systemMessage2.includes('Clavier MIDI virtuel :'));

  global.fetch = originalFetch;
}

function testToolParsing() {
  const result = executeToolCalls([
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, velocity: 0.5, durationMs: 100 }) } },
  ]);
  check('Une note avec vélocité et durée est acceptée', result.played.length === 1);
}

function testSequenceScheduling() {
  document.resetMock();
  document.setPanel(false);

  const capturedEvents = [];
  const originalDispatchEvent = document.dispatchEvent;
  document.dispatchEvent = (evt) => {
    capturedEvents.push({ type: evt.type, detail: evt.detail });
    return true;
  };
  global.document.dispatchEvent = document.dispatchEvent;

  const originalSetTimeout = global.setTimeout;
  const scheduled = [];
  global.setTimeout = (fn, delay) => {
    scheduled.push({ fn, delay });
    // On n'exécute PAS le vrai setTimeout ici : on exécute les callbacks
    // manuellement juste après executeToolCalls pour garder le wrapper
    // dispatchEvent actif pendant la capture.
    return 0;
  };

  const result = executeToolCalls([
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, startOffsetMs: 0 }) } },
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64, startOffsetMs: 200 }) } },
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 67, startOffsetMs: 400 }) } },
  ]);

  const playedSorted = [...result.played].sort((a, b) => a.startOffsetMs - b.startOffsetMs);
  check('Une séquence de 3 notes est préparée', result.played.length === 3);
  check('Les notes sont retournées dans l\'ordre croissant des startOffsetMs', playedSorted.every((p, i) => p.startOffsetMs === [0, 200, 400][i]));
  // [Claude] — 2026-09-24 — Rien ne joue pendant la réponse (Narcisse : « il va
  // directement me le jouer au lieu d'expliquer d'abord ») : un exemple est préparé.
  check('Rien n\'est joué pendant la réponse (aucune minuterie, aucune note envoyée)', scheduled.length === 0
    && capturedEvents.filter((e) => e.type === 'copilot-note-on').length === 0);
  const onsets = result.example?.events.filter((e) => e.type === 'noteOn').map((e) => `${e.note}@${e.time}`).join();
  check('Exemple prêt à écouter : les 3 notes aux bons instants (0 ; 0,2 ; 0,4 s)', onsets === '60@0,64@0.2,67@0.4', onsets);

  document.dispatchEvent = originalDispatchEvent;
  global.document.dispatchEvent = originalDispatchEvent;
  global.setTimeout = originalSetTimeout;
}

function testKeyboardCollapsed() {
  // Simuler un clavier masqué
  document.resetMock();
  document.setPanel(true);

  const result = executeToolCalls([
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60 }) } },
  ]);
  // L'exemple s'entend même clavier masqué ; le drapeau reste pour le signaler.
  check('Clavier masqué : l\'exemple est préparé quand même', result.played.length === 1 && Boolean(result.example));
  check('Le flag keyboardCollapsed est renvoyé', result.keyboardCollapsed === true);
}

// [Claude] — 2026-09-24 — L'exemple ne démarre seul que si l'élève demande à
// l'entendre ; une question d'explication attend son clic.
function testWantsToHear() {
  const hear = ['Joue-moi un 2-5-1 en Do', 'Je veux écouter un 2-5-1', 'Écoute ce Dm7', 'Je veux entendre un 2-5-1',
    'fais-moi écouter Cmaj9', 'Montre-moi un voicing de Dm9', 'Peux-tu me faire une démo ?', 'Peux-tu me jouer un Cmaj9 ?',
    'Fais-moi un arpège lent.', 'Fais-moi un lick adapté.', 'Rejoue-le plus lentement', 'Fais-moi réécouter ma main gauche'];
  const explain = ['Explique-moi l\'harmonie d\'un 2-5-1.', 'Comment jouer un 2-5-1 ?', 'Qu\'est-ce qu\'un accord plaqué ?',
    'Je joue Dm7 G7 Cmaj7, c\'est juste ?', 'Qu\'est-ce que la main gauche peut jouer ici ?'];
  check('Demandes d\'écoute reconnues (accents compris)', hear.every(wantsToHear), hear.filter((m) => !wantsToHear(m)).join(' | '));
  check('Questions d\'explication : pas de lecture automatique', explain.every((m) => !wantsToHear(m)), explain.filter(wantsToHear).join(' | '));
}

// [Claude] — 2026-09-25 — Narcisse : « j'aime pas les étiquettes pour indiquer la
// fonction de chaque note ». Plus d'annotate_keyboard, plus de légendes d'étapes :
// un appel résiduel (vieux modèle, historique) est ignoré sans rien casser.
function testNoKeyboardLabels() {
  document.resetMock();
  document.setPanel(false);
  const result = executeToolCalls([
    { function: { name: 'annotate_keyboard', arguments: JSON.stringify({ notes: [{ midi: 60, label: 'Do' }] }) } },
  ]);
  check('annotate_keyboard : ignoré (plus d\'étiquettes au clavier)', result.ignored === 1 && !result.example && result.annotated === undefined, JSON.stringify(result));
  const prog = executeToolCalls([
    { function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7', 'Cmaj7'], steps: ['Dm7 : écoute le Do du dessus'] }) } },
  ]);
  check('Exemple de progression : joué, sans étapes à marquer', prog.example && prog.example.steps === undefined && prog.example.chords.length === 3);
}

async function testRetryWhenDemoAnnouncedButNoToolCalls() {
  const originalFetch = global.fetch;
  let callCount = 0;
  let capturedBodies = [];
  global.fetch = async (url, options) => {
    callCount += 1;
    capturedBodies.push(JSON.parse(options.body));
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici la démonstration : un Cmaj7 en arpège.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Texte affiché = texte original (première réponse)', res.content === 'Voici la démonstration : un Cmaj7 en arpège.');
  check('Routage d\'intention offline joue le voicing Cmaj7', res.toolResult.played.length >= 3);
  check('Exactement 1 appel API grâce au routage d\'intention', callCount === 1);

  global.fetch = originalFetch;
}

async function testRetryFailsAgainAddsNotice() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Je vais te jouer un Cmaj7.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Routage d\'intention joue Cmaj7 sans retry', callCount === 1);
  check('toolResult contient les notes du voicing Cmaj7', res.toolResult.played.length >= 3);

  global.fetch = originalFetch;
}

async function testNoRetryWhenToolCallsPlayImmediately() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici la démonstration.',
            tool_calls: [
              {
                function: {
                  name: 'play_note',
                  arguments: JSON.stringify({ midi: 60, startOffsetMs: 0, durationMs: 500 }),
                },
              },
              {
                function: {
                  name: 'play_note',
                  arguments: JSON.stringify({ midi: 64, startOffsetMs: 350, durationMs: 500 }),
                },
              },
              {
                function: {
                  name: 'play_note',
                  arguments: JSON.stringify({ midi: 67, startOffsetMs: 700, durationMs: 500 }),
                },
              },
              {
                function: {
                  name: 'play_note',
                  arguments: JSON.stringify({ midi: 71, startOffsetMs: 1050, durationMs: 500 }),
                },
              },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Un seul appel API quand les tool_calls jouent un accord complet', callCount === 1);
  check('Les 4 notes du Cmaj7 ont été jouées', res.toolResult.played.length === 4);

  global.fetch = originalFetch;
}

async function testNoRetryWithoutAnnouncement() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Un Cmaj7 est un accord de do majeur septième.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: "C'est quoi un Cmaj7 ?", messages: [], context: {} });

  check('Un seul appel API quand aucune démonstration n\'est promise', callCount === 1);
  check('Aucun retry déclenché', res.content === 'Un Cmaj7 est un accord de do majeur septième.');

  global.fetch = originalFetch;
}

// [Claude] — 2026-09-24 — « Explique-moi un 2-5-1 » : l'explication, puis un
// exemple prêt sous le texte (sans lecture automatique ni relance du modèle),
// avec les accords que la réponse écrit.
async function testExplanationGetsExampleCard() {
  const originalFetch = global.fetch;
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  const ask = async (message, reply) => {
    let calls = 0;
    global.fetch = async () => {
      calls += 1;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: reply } }] }) };
    };
    const res = await sendCopilotMessage({ message, messages: [], context: {} });
    return { res, calls };
  };
  let { res, calls } = await ask("Explique-moi l'harmonie d'un 2-5-1.", 'Le II-V-I en Do : **Dm7** (II), **G7** (V), **Cmaj7** (I). La 7e de Dm7 descend sur la tierce de G7.');
  check('Explication : un seul appel au modèle (pas de relance)', calls === 1, `appels : ${calls}`);
  // [Claude] — 2026-10-09 — Une simple explication n'a plus d'exemple : « Fais-le-moi entendre » le propose.
  check('Explication : pas d\'exemple non demandé', !res.toolResult?.example, res.toolResult?.example?.title);
  check('Explication : « Fais-le-moi entendre » proposé en premier', res.suggestedActions?.[0]?.message === HEAR_IT_ACTION, JSON.stringify(res.suggestedActions));
  ({ res } = await ask("Explique-moi un 2-5-1 avec un exemple.", 'Le II-V-I en Do : **Dm7** (II), **G7** (V), **Cmaj7** (I).'));
  check('« … avec un exemple » : exemple prêt sous le texte', res.toolResult?.example?.title === 'Dm7 → G7 → Cmaj7', res.toolResult?.example?.title);
  check('Explication : pas de lecture automatique', res.autoplay === false);
  check('Explication : texte inchangé (pas de remarque d\'échec)', !/n'ai pas réussi/.test(res.content));
  ({ res } = await ask('Fais-moi entendre un 2-5-1', 'En Do, avec des couleurs : **Dm9 → G13 → Cmaj9**.'));
  check('Exemple = accords écrits dans la réponse (Dm9 G13 Cmaj9)', res.toolResult?.example?.title === 'Dm9 → G13 → Cmaj9', res.toolResult?.example?.title);
  ({ res } = await ask('Montre-moi un II-V-I en Fa', 'En Fa : **Gm7 → C7 → Fmaj7**.'));
  check('Tonalité française comprise (« en Fa » → Gm7 C7 Fmaj7)', res.toolResult?.example?.title === 'Gm7 → C7 → Fmaj7', res.toolResult?.example?.title);
  ({ res } = await ask('Joue-moi un 2-5-1 en Sib', 'Voici un II-V-I en Sib.'));
  check('« Joue-moi… en Sib » : Cm7 F7 Bbmaj7, lecture automatique', res.toolResult?.example?.title === 'Cm7 → F7 → Bbmaj7' && res.autoplay === true, `${res.toolResult?.example?.title} autoplay=${res.autoplay}`);
  global.fetch = originalFetch;
}

// [Claude] — 2026-10-09 — Pas d'exemple non demandé ; les questions sur la progression.
async function testNoUnaskedExample() {
  const { songStructure } = await import('./song-structure.js');
  check('asksForExample : « joue-moi », « un exemple », « fais-le-moi entendre »',
    asksForExample('Joue-moi un 2-5-1') && asksForExample('Tu as un exemple ?') && asksForExample(HEAR_IT_ACTION) && asksForExample('À quoi ça ressemble ?'));
  check('asksForExample : une explication n\'en demande pas',
    !asksForExample('Explique-moi un 2-5-1') && !asksForExample('Quelle est la progression ?') && !asksForExample('Pourquoi ce voicing marche ?'));
  check('isStructureQuestion : progression, boucle, ce qui fait tourner, les bases',
    ['Quelle est la progression ?', "C'est quoi la boucle ?", 'Qu\'est-ce qui fait tourner le morceau ?', 'Explique-moi les bases', 'Quels accords il joue ?'].every(isStructureQuestion));
  check('isStructureQuestion : pas une question de voicing', !isStructureQuestion('Que fait la main gauche à 1:20 ?'));
  const withLoop = structureFocus({ loop: {} });
  check('structureFocus : la boucle d\'abord, pas la grille de bout en bout, pas d\'outil audio', /boucle d'abord/.test(withLoop) && /N'énumère pas/.test(withLoop) && /aucun outil audio/.test(withLoop));
  check('structureFocus : sans boucle, le dire', /Aucune boucle/.test(structureFocus(null)));
  check('structureFocus : s\'il veut entendre, l\'outil audio reste permis', !/aucun outil audio/.test(structureFocus({}, { hear: true })));

  const originalFetch = global.fetch;
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  const bodies = [];
  global.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Le II-V-I : **Dm7 → G7 → Cmaj7**.\nÉcoute l\'exemple ci-dessous : la 7e descend.', tool_calls: [
      { id: 'a', type: 'function', function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7', 'Cmaj7'] }) } },
      { id: 'b', type: 'function', function: { name: 'suggest_actions', arguments: JSON.stringify({ actions: [{ label: 'Que fait la main gauche ?', message: 'Que fait la main gauche ?' }] }) } },
    ] } }] }) };
  };
  const res = await sendCopilotMessage({ message: 'Pourquoi un 2-5-1 sonne bien ?', messages: [], context: {} });
  check('Outil audio non demandé : pas d\'exemple préparé', !res.toolResult?.example, res.toolResult?.example?.title);
  check('Outil audio non demandé : la phrase « Écoute l\'exemple ci-dessous » est retirée', !/ci-dessous/.test(res.content) && /Dm7/.test(res.content), res.content);
  check('Outil audio non demandé : « Fais-le-moi entendre » puis les suggestions du modèle',
    res.suggestedActions?.[0]?.message === HEAR_IT_ACTION && res.suggestedActions?.[1]?.message === 'Que fait la main gauche ?', JSON.stringify(res.suggestedActions));
  check('Une seule requête (pas de relance vers play_progression)', bodies.length === 1, `${bodies.length}`);

  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Écoute la 7e qui descend.' } }] }) });
  const heard = await sendCopilotMessage({ message: HEAR_IT_ACTION, messages: [{ role: 'user', content: 'Explique-moi un 2-5-1' }, { role: 'assistant', content: 'En Do, avec des couleurs : **Dm9 → G13 → Cmaj9**.' }], context: {} });
  check('« Fais-le-moi entendre » : l\'exemple de la question d\'avant, avec les accords de la réponse', heard.toolResult?.example?.title === 'Dm9 → G13 → Cmaj9' && heard.autoplay === true, `${heard.toolResult?.example?.title} autoplay=${heard.autoplay}`);

  bodies.length = 0;
  global.fetch = async (url, init) => {
    bodies.push(JSON.parse(init.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'La boucle : **1 – 6 – 4 – 5**.' } }] }) };
  };
  const tuto = await sendCopilotMessage({ message: 'Quelle est la progression ?', messages: [], context: { type: 'tutorial', title: 'Tuto', structure: songStructure({ chords: ['C', 'Am', 'F', 'G', 'C', 'Am', 'F', 'G', 'C', 'Am', 'F', 'G'].map((name, i) => ({ name, time: i * 2, start: i * 2, end: i * 2 + 2, duration: 2 })), key: 'C' }) } });
  const sent = bodies[0]?.messages?.at(-1)?.content || '';
  check('Tuto, « quelle est la progression ? » : la consigne de structure accompagne la question', /Quelle est la progression \?/.test(sent) && /boucle d'abord/.test(sent), sent.slice(0, 200));
  check('Tuto, « quelle est la progression ? » : une seule requête, pas d\'exemple', bodies.length === 1 && !tuto.toolResult?.example, `${bodies.length}`);
  global.fetch = originalFetch;
}

// [Claude] — 2026-09-24 — Session envoyée au Copilote : les constats de
// l'analyse du jeu et l'origine (prise du Studio) sont dans le contexte.
async function testSessionFindingsInPrompt() {
  const originalFetch = global.fetch;
  let system = '';
  global.fetch = async (url, options) => {
    system = JSON.parse(options.body).messages[0].content;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Analyse.' } }] }) };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  const context = {
    type: 'session', name: 'Studio · Oceans', source: 'Prise du Studio', duration: 12, tempo: 60, noteCount: 34, chordCount: 6,
    chords: [{ start: 0, label: 'Dm9' }, { start: 2, label: 'G13' }],
    performance: { lines: ['Points forts :', '- Harmonies colorées.', 'À travailler (du plus important au moins important) :', '- Pédale gardée pendant 5 changements d\'accord sur 5 (0:02 Dm9 → G13 : Ré2, Do4).'] },
  };
  const res = await sendCopilotMessage({ message: 'Que penses-tu de ma session ? Ce qui marche, et tes suggestions (avec les moments) pour aller plus loin.', messages: [], context });
  check('Session : constats de l\'analyse du jeu dans le contexte', /## Constats de l'analyse du jeu/.test(system) && /Pédale gardée pendant 5 changements/.test(system));
  check('Session : origine « Prise du Studio » dans le contexte', /Origine : Prise du Studio/.test(system));
  check('Session : demande d\'analyse sans exemple ni lecture', res.ok && !res.toolResult?.example && res.autoplay === false);
  global.fetch = originalFetch;
}

// [Claude] — 2026-09-24 — Clavier masqué : l'explication reste, une note dit
// comment voir les touches (l'exemple s'entend quand même).
async function testCollapsedKeyboardKeepsExplanation() {
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: {
    role: 'assistant',
    content: 'Le II-V-I en Do : **Dm7 → G7 → Cmaj7**. Écoute l\'exemple ci-dessous.',
    tool_calls: [{ id: 'c1', type: 'function', function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7', 'Cmaj7'] }) } }],
  } }] }) });
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  document.resetMock();
  document.setPanel(true);
  const res = await sendCopilotMessage({ message: 'Fais-moi une démo d\'un 2-5-1', messages: [], context: {} });
  check('Clavier masqué : l\'explication est gardée', /Le II-V-I en Do/.test(res.content), res.content);
  check('Clavier masqué : note pour voir les touches, exemple prêt', /affiche-le pour voir les touches/.test(res.content) && Boolean(res.toolResult?.example));
  document.setPanel(false);
  global.fetch = originalFetch;
}

function testMetadataOnPlayedNotes() {
  const result = executeToolCalls([
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, impliedChordName: 'Cmaj7', impliedRomanNumeral: 'I', impliedKey: 'Do majeur' }) } },
    { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64 }) } },
  ]);
  check('Note avec métadonnées expose impliedChordName', result.played[0]?.impliedChordName === 'Cmaj7');
  check('Note avec métadonnées expose impliedRomanNumeral', result.played[0]?.impliedRomanNumeral === 'I');
  check('Note avec métadonnées expose impliedKey', result.played[0]?.impliedKey === 'Do majeur');
  check('Note sans métadonnées n\'a pas de champ fantôme', !('impliedChordName' in result.played[1]));
}

async function testCorrectsAnnouncedChordMismatchOnRetry() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Voici un **Cmaj7**.',
              tool_calls: [
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 65, impliedChordName: 'Cmaj7', startOffsetMs: 0, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 68, impliedChordName: 'Cmaj7', startOffsetMs: 80, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 72, impliedChordName: 'Cmaj7', startOffsetMs: 160, durationMs: 500 }) } },
              ],
            },
          }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Précision : c\'est en réalité un **Fm**.',
            tool_calls: [],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Accord faux → relance utilisée (2 appels API)', callCount === 2);
  check('Texte final = texte de la seconde réponse', res.content === "Précision : c'est en réalité un **Fm**.");
  // [Claude] — 2026-09-24 — Les exemples ne jouent plus d'eux-mêmes : celui de la première
  // réponse reste à écouter sous le texte corrigé (ce sont les notes que ce texte décrit).
  check('Exemple de la première réponse gardé sous le texte corrigé', Boolean(res.toolResult.example) && res.toolResult.played.length > 0);

  global.fetch = originalFetch;
}

async function testChordMismatchFallbackOnNetworkFailure() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Voici un **Cmaj7**.',
              tool_calls: [
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 65, impliedChordName: 'Cmaj7', startOffsetMs: 0, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 68, impliedChordName: 'Cmaj7', startOffsetMs: 80, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 72, impliedChordName: 'Cmaj7', startOffsetMs: 160, durationMs: 500 }) } },
              ],
            },
          }],
        }),
      };
    }
    return {
      ok: false,
      status: 500,
      text: async () => 'Internal Server Error',
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Accord faux + retry reseau impossible -> 2 appels', callCount === 2, `callCount=${callCount}`);
  check('Note de correction ajoutee au texte original', res.content && res.content.includes('les notes jouées correspondent en réalité'), `content=${JSON.stringify(res.content)}`);
  check('Correction mentionne Fm (detecte) vs Cmaj7 (annonce)', res.content && res.content.includes('Fm') && res.content.includes('Cmaj7'), `content=${JSON.stringify(res.content)}`);
  check('toolResult original conserve', res.toolResult.played.length === 3);

  global.fetch = originalFetch;
}

async function testDemoRetryThenChordFallbackNoThirdCall() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici la démonstration : un Cmaj7.',
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Routage d\'intention offline = 1 seul appel API', callCount === 1);
  check('Le voicing Cmaj7 est joué', res.toolResult.played.length >= 3);

  global.fetch = originalFetch;
}

async function testCorrectAnnouncedChordNotCorrected() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici un **Cmaj7**.',
            tool_calls: [
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, impliedChordName: 'Cmaj7', startOffsetMs: 0, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64, impliedChordName: 'Cmaj7', startOffsetMs: 80, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 67, impliedChordName: 'Cmaj7', startOffsetMs: 160, durationMs: 500 }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Accord correct → 1 seul appel API', callCount === 1);
  check('Texte inchangé quand accord correct', res.content === 'Voici un **Cmaj7**.');

  global.fetch = originalFetch;
}

async function testNoChordCorrectionWhenNoMetadata() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici la démonstration.',
            tool_calls: [
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, startOffsetMs: 0, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64, startOffsetMs: 80, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 67, startOffsetMs: 160, durationMs: 500 }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Sans métadonnée → 1 seul appel API', callCount === 1);
  check('Texte inchangé sans métadonnée', res.content === 'Voici la démonstration.');

  global.fetch = originalFetch;
}

async function testRetry31KeepsOriginalTextEvenIfRetryHasDifferentText() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Je vais te jouer un exemple.',
            },
          }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Texte DIFFERENT de la relance 3.1.',
            tool_calls: [
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, startOffsetMs: 0, durationMs: 500 }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi quelque chose', messages: [], context: {} });

  check('Relance 3.1 avec texte différent garde le texte ORIGINAL', res.content === 'Je vais te jouer un exemple.');
  check('toolResult vient bien de la relance (note jouée)', res.toolResult.played.length === 1);
  check('Exactement 2 appels API', callCount === 2);

  global.fetch = originalFetch;
}

async function testCorrectsAnnouncedDegreeMismatchOnRetry() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Voici le iii de Do# majeur.',
              tool_calls: [
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 0, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 80, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 67, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 160, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 71, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 240, durationMs: 500 }) } },
              ],
            },
          }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Précision : c\'est plutôt un accord de Do majeur.',
            tool_calls: [],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Montre-moi le iii de Do# majeur', messages: [], context: {} });

  check('Désaccord degré/tonalité → relance (2 appels API)', callCount === 2);
  check('Texte final = texte de la seconde réponse', res.content === "Précision : c'est plutôt un accord de Do majeur.");
  // [Claude] — 2026-09-24 — Les exemples ne jouent plus d'eux-mêmes : celui de la première
  // réponse reste à écouter sous le texte corrigé (ce sont les notes que ce texte décrit).
  check('Exemple de la première réponse gardé sous le texte corrigé', Boolean(res.toolResult.example) && res.toolResult.played.length > 0);

  global.fetch = originalFetch;
}

async function testDegreeMismatchFallbackOnNetworkFailure() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Voici le iii de Do# majeur.',
              tool_calls: [
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 60, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 0, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 64, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 80, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 67, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 160, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 71, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 240, durationMs: 500 }) } },
              ],
            },
          }],
        }),
      };
    }
    return { ok: false, status: 500, text: async () => 'Internal Server Error' };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Montre-moi le iii de Do# majeur', messages: [], context: {} });

  check('Désaccord degré + retry réseau impossible → 2 appels', callCount === 2, `callCount=${callCount}`);
  check('Note de précision degré ajoutée', res.content && res.content.includes('l\'accord théoriquement attendu est plutôt'), `content=${JSON.stringify(res.content)}`);
  check('toolResult original conservé', res.toolResult.played.length === 4);

  global.fetch = originalFetch;
}

async function testDegreeRetryAfterChordRetryNoThirdCallButNoDoubleFallback() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      // Première réponse : annonce Cmaj7, joue Fm (désaccord nom d'accord).
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: 'Voici un **Cmaj7**.',
              tool_calls: [
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 65, impliedChordName: 'Cmaj7', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 0, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 68, impliedChordName: 'Cmaj7', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 80, durationMs: 500 }) } },
                { function: { name: 'play_note', arguments: JSON.stringify({ midi: 72, impliedChordName: 'Cmaj7', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 160, durationMs: 500 }) } },
              ],
            },
          }],
        }),
      };
    }
    // Seconde réponse (retry 3.3) : corrige le nom d'accord mais garde le
    // désaccord degré/tonalité. Le 3.4 doit tomber en repli déterministe,
    // sans troisième appel API.
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Précision : c\'est un **Fm**.',
            tool_calls: [
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 65, impliedChordName: 'Fm', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 0, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 68, impliedChordName: 'Fm', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 80, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 72, impliedChordName: 'Fm', impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 160, durationMs: 500 }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Montre-moi le iii de Do# majeur', messages: [], context: {} });

  check('Retry 3.3 puis fallback 3.4 = exactement 2 appels API', callCount === 2);
  // La seconde réponse (Fm) est musicalement CORRECTE pour le iii de Do# majeur
  // (E#m/Fm, même classe de hauteur), donc la correction de degré 3.4 ne doit
  // PAS se déclencher. On vérifie juste qu'on n'a pas fait de 3e appel.
  check('Texte corrigé de la seconde réponse conservé', res.content === "Précision : c'est un **Fm**.");
  check('toolResult vient de la seconde réponse', res.toolResult.played.length === 3);

  global.fetch = originalFetch;
}

async function testCorrectDegreeNotCorrected() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici le iii de Do# majeur.',
            tool_calls: [
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 65, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 0, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 68, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 80, durationMs: 500 }) } },
              { function: { name: 'play_note', arguments: JSON.stringify({ midi: 72, impliedRomanNumeral: 'iii', impliedKey: 'Do# majeur', startOffsetMs: 160, durationMs: 500 }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Montre-moi le iii de Do# majeur', messages: [], context: {} });

  check('Degré/tonalité corrects → 1 seul appel API', callCount === 1);
  check('Texte inchangé quand degré correct', res.content === 'Voici le iii de Do# majeur.');

  global.fetch = originalFetch;
}

async function testVoicingDescriptionMismatchRootlessTriggersRetry() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici un Cmaj7 rootless avec la fondamentale à la basse.',
            tool_calls: [
              { function: { name: 'play_voicing', arguments: JSON.stringify({ chordSymbol: 'Cmaj7', technique: 'rootless' }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7 rootless', messages: [], context: {} });

  check('Voicing rootless + texte "fondamentale à la basse" → 2 appels API (retry)', callCount === 2, `callCount=${callCount}`);
  check('toolResult expose le voicing généré', res.toolResult.voicing?.isPlayable === true, `voicing=${JSON.stringify(res.toolResult.voicing)}`);
  check('Le voicing rootless n\'a pas la fondamentale à la main gauche', res.toolResult.voicing.leftHand.every((n) => n % 12 !== 0), `leftHand=${JSON.stringify(res.toolResult.voicing.leftHand)}`);

  global.fetch = originalFetch;
}

async function testVoicingDescriptionDrop2CoherentNoRetry() {
  const originalFetch = global.fetch;
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            // Dans un VRAI drop 2, c'est la 2e voix depuis le haut (ici la
            // quinte) qui descend à la main gauche : la fondamentale reste à
            // la main droite. Une description affirmant « fondamentale à la
            // main gauche » serait donc incohérente et déclencherait une
            // relance — c'est bien ce que vérifie le test symétrique.
            content: 'Voici un Cmaj7 en drop 2, la fondamentale est à la main droite.',
            tool_calls: [
              { function: { name: 'play_voicing', arguments: JSON.stringify({ chordSymbol: 'Cmaj7', technique: 'drop2' }) } },
            ],
          },
        }],
      }),
    };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7 drop 2', messages: [], context: {} });

  check('Drop2 + description cohérente → 1 seul appel API', callCount === 1, `callCount=${callCount}`);
  check('Texte inchangé quand description cohérente', res.content === 'Voici un Cmaj7 en drop 2, la fondamentale est à la main droite.');
  check('toolResult expose le voicing drop2', res.toolResult.voicing?.isPlayable === true && res.toolResult.voicing.technique === 'drop2', `voicing=${JSON.stringify(res.toolResult.voicing)}`);

  global.fetch = originalFetch;
}

async function testFallbackWithoutToolsOn400() {
  const originalFetch = global.fetch;
  let callCount = 0;
  let capturedBodies = [];
  global.fetch = async (url, options) => {
    callCount += 1;
    capturedBodies.push(JSON.parse(options.body));
    if (callCount === 1) {
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: 'model does not support tools', type: 'invalid_request_error' } }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Voici un Cmaj7 : [PLAY_NOTE: C4, E4, G4]',
          },
        }],
      }),
    };
  };

  const res = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [], context: {} });

  check('Erreur 400 → repli sans tools (2 appels)', callCount === 2);
  check('Le second appel ne contient pas tools', !('tools' in capturedBodies[1]));
  check('Le texte de réponse est conservé', res.content === 'Voici un Cmaj7 : [PLAY_NOTE: C4, E4, G4]');
  check('Les notes textuelles sont jouées (3 notes)', res.toolResult.played.length === 3);

  global.fetch = originalFetch;
}

async function testParsePlayNoteFromText() {
  const originalFetch = global.fetch;
  const originalSetTimeout = global.setTimeout;
  const scheduled = [];
  global.setTimeout = (fn, delay) => {
    scheduled.push({ fn, delay });
    return scheduled.length;
  };
  let callCount = 0;
  global.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ error: { message: 'model does not support tools', type: 'invalid_request_error' } }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: {
            role: 'assistant',
            content: 'Regarde ces touches : [PLAY_NOTE: C4, E4, G4]',
          },
        }],
      }),
    };
  };

  const res = await sendCopilotMessage({ message: 'Montre-moi un Cmaj7', messages: [], context: {} });

  check('Trois notes textuelles trouvées dans un seul groupe', res.toolResult.played.length === 3, `played.length=${res.toolResult.played.length}`);
  if (res.toolResult.played.length >= 3) {
    check('La première note est C4 (MIDI 60)', res.toolResult.played[0].midi === 60, `played=${JSON.stringify(res.toolResult.played)}`);
    check('La dernière note est G4 (MIDI 67)', res.toolResult.played[2].midi === 67, `played=${JSON.stringify(res.toolResult.played)}`);
  }

  global.fetch = originalFetch;
  global.setTimeout = originalSetTimeout;
}

// [Claude] — 2026-09-25 — Tutoriel : rejouer les notes EXACTES du professeur
// (play_tutorial_passage), transposées au besoin ; message honnête quand
// l'application n'a pas lu ses notes.
const TUTORIAL = {
  key: 'C',
  segments: [{ start: 0, end: 2, label: 'Dm9' }, { start: 2, end: 4, label: 'G13' }],
  noteEvents: [
    { midi: 38, start: 0, end: 1.9, hand: 'lh' }, { midi: 53, start: 0, end: 1.9, hand: 'rh' }, { midi: 57, start: 0, end: 1.9, hand: 'rh' },
    { midi: 60, start: 0, end: 1.9, hand: 'rh' }, { midi: 64, start: 0, end: 1.9, hand: 'rh' },
    { midi: 74, start: 2, end: 2.2, hand: 'rh' }, { midi: 75, start: 2.25, end: 2.45, hand: 'rh' }, { midi: 76, start: 2.5, end: 3, hand: 'rh' },
  ],
};

function testTutorialPassageTool() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'play_tutorial_passage', arguments: JSON.stringify(args) } });
  const lick = executeToolCalls([call({ start: 2, end: 3, title: 'Le lick de 0:02' })], 'Voici le lick.', { tutorial: TUTORIAL });
  const ons = (ex) => (ex?.events || []).filter((e) => e.type === 'noteOn').map((e) => e.note).join(',');
  check('play_tutorial_passage : les notes exactes du pianiste', ons(lick.example) === '74,75,76' && lick.example.title === 'Le lick de 0:02', ons(lick.example));
  check('play_tutorial_passage : l\'exemple garde le moment de la vidéo', lick.example.tutorialStart === 2 && lick.example.tutorialEnd === 3);
  const inF = executeToolCalls([call({ start: 2, end: 3, transposeTo: 'F' })], 'En Fa.', { tutorial: TUTORIAL });
  check('play_tutorial_passage : transposé de Do en Fa (+5)', ons(inF.example) === '79,80,81', ons(inF.example));
  const lh = executeToolCalls([call({ start: 0, end: 2, hand: 'LH' })], '', { tutorial: TUTORIAL });
  check('play_tutorial_passage : main gauche seule', ons(lh.example) === '38');
  const none = executeToolCalls([call({ start: 2, end: 3 })], 'Voici le lick.', { tutorial: null });
  check('Sans notes du pianiste : pas d\'exemple, message honnête', !none.example && /pas les notes exactes jouées par le pianiste/.test(none.content || ''), none.content);
  const empty = executeToolCalls([call({ start: 30, end: 32 })], '', { tutorial: TUTORIAL });
  check('Aucune note lue entre deux instants : dit tel quel', !empty.example && /Aucune note du pianiste/.test(empty.content || ''), empty.content);
}

// [Claude] — 2026-10-03 — Vidéo de Narcisse (tuto GHM) : de 0:04 à 0:24 le prof PARLE. Le
// Copilote rejouait sa voix transcrite (la « vrille »), et disait « l'application n'a pas pu
// lire son clavier » ; il a aussi rejoué 0:00 → 0:24 alors que le passage était 0:00 → 0:04.
function testSpeechAndReplay() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'play_tutorial_passage', arguments: JSON.stringify(args) } });
  const talking = { ...TUTORIAL, activity: [{ start: 0, end: 4, kind: 'joue' }, { start: 4, end: 24, kind: 'parle' }] };
  const speech = executeToolCalls([call({ start: 4, end: 24 })], 'Voici.', { tutorial: talking });
  check('Passage où il parle : rien n\'est rejoué, et le Copilote le dit', !speech.example && /Entre 0:04 et 0:24, le pianiste parle : il ne joue pas/.test(speech.content || ''), speech.content);
  check('… sans le message « n\'a pas pu lire son clavier »', !/pas pu lire son clavier/.test(speech.content || ''));
  const reason = executeToolCalls([call({ start: 0, end: 2 })], '', { tutorial: { ...TUTORIAL, noteEvents: [], notesUnavailable: 'transcription des notes au son non installée' } });
  check('Notes vraiment absentes : la raison est dite', /transcription des notes au son non installée/.test(reason.content || ''), reason.content);
  const apply = executeToolCalls([{ function: { name: 'apply_tutorial_passage', arguments: JSON.stringify({ start: 4, end: 24, what: 'voicing', chords: ['Fmaj7', 'G7', 'Cmaj7'] }) } }], '', { tutorial: { ...talking, chords: TUTORIAL.segments } });
  check('Appliquer un passage où il parle : on le dit, sans exemple', !apply.example && /le pianiste parle/.test(apply.content || ''), apply.content);
  const withPedal = executeToolCalls([call({ start: 0, end: 4 })], '', { tutorial: { ...TUTORIAL, pedals: [{ start: 0.05, end: 1.95 }] } });
  const pedal = (withPedal.example?.events || []).filter((e) => e.type === 'sustain').map((e) => `${e.value ? '↓' : '↑'}${e.time}`).join(' ');
  check('Rejeu : la pédale relevée au son est reprise', pedal.startsWith('↓0.05 ↑1.95') && /avec sa pédale/.test(withPedal.example?.subtitle || ''), `${pedal} — ${withPedal.example?.subtitle}`);

  const moment = { start: 0, end: 4, now: 4 };
  const tutorial = { moment, chords: TUTORIAL.segments, key: 'C' };
  const model = [{ function: { name: 'play_tutorial_passage', arguments: JSON.stringify({ start: 0, end: 24, transposeTo: 'C' }) } }];
  const forced = tutorialToolCalls(parseTutorialRequest('peut tu reproduire ce que je vient d\'entendre là ?'), model, tutorial);
  const args = JSON.parse(forced?.[0]?.function?.arguments || '{}');
  check('« Reproduis ce que je viens d\'entendre » : le passage affiché (0:00 → 0:04), pas la plage du modèle (0:00 → 0:24)',
    forced?.[0]?.function?.name === 'play_tutorial_passage' && args.start === 0 && args.end === 4 && !args.transposeTo, JSON.stringify(args));
  check('… le choix du modèle est gardé quand c\'est bien ce passage',
    tutorialToolCalls(parseTutorialRequest('Reproduis ce qu\'il a joué'), [call({ start: 0.2, end: 4, hand: 'RH' })], tutorial) === null);
  check('… et imposé quand le modèle n\'appelle aucun outil', tutorialToolCalls(parseTutorialRequest('Rejoue ce passage'), undefined, tutorial)?.[0]?.function?.name === 'play_tutorial_passage');
  check('« Rejoue ma mélodie » parle de son jeu à lui, pas du pianiste', parseTutorialRequest('Rejoue ma mélodie') === null && parseTutorialRequest('rejoue-moi ma main gauche') === null);
}

async function testTutorialContextInPrompt() {
  const originalFetch = global.fetch;
  // Premier appel de chaque question (une relance peut suivre : elle garde les mêmes outils).
  let body = null;
  const bodies = [];
  global.fetch = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    if (!body) body = bodies[bodies.length - 1];
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse.' } }] }) };
  };
  // Adapté le 11/11 : depuis 035e414, Groq et OpenRouter reçoivent les consignes compactes ; les règles
  // numérotées vérifiées ici sont celles des consignes complètes (tout autre fournisseur).
  global.localStorage.store = FULL_PROMPT_CONFIG();
  const context = {
    type: 'tutorial', path: '/t/cours.mp4', name: 'Cours de gospel', key: 'C', sourceLabel: 'lu à l\'image (clavier dessiné)',
    summary: 'Le pianiste enchaîne Dm9 et G13 puis joue un lick chromatique.',
    chords: TUTORIAL.segments, transcript: [{ start: 1, text: 'On pose le Dm9.' }],
    notesTimeline: ['- 0:00 Dm9 : Ré2 | Fa3 La3 Do4 Mi4', '- 0:02 G13 : — | Ré5 · puis Ré#5 Mi5'],
    noteEvents: TUTORIAL.noteEvents,
  };
  await sendCopilotMessage({ message: 'Que fait la main gauche ?', messages: [], context });
  const system = body?.messages?.[0]?.content || '';
  const tools = (body?.tools || []).map((t) => t.function?.name);
  check('Tutoriel : relevé, résumé du cours et frise des notes dans le contexte',
    /Relevé : lu à l'image \(clavier dessiné\)/.test(system) && /## Résumé du cours/.test(system) && /- 0:02 G13 : — \| Ré5 · puis Ré#5 Mi5/.test(system), system.slice(-900));
  check('Tutoriel avec notes : outil play_tutorial_passage proposé (plus de show_tutorial_moment ni d\'annotate_keyboard)', tools.includes('play_tutorial_passage') && !tools.includes('show_tutorial_moment') && !tools.includes('annotate_keyboard'), tools.join(','));
  body = null;
  bodies.length = 0;
  const inF = await sendCopilotMessage({ message: 'Joue-moi le lick de 0:02 en Fa', messages: [], context });
  const inFOns = (inF.toolResult?.example?.events || []).filter((e) => e.type === 'noteOn').map((e) => e.note).join(',');
  check('Tutoriel : « le lick de 0:02 en Fa » rejoué transposé sans appel au modèle', inFOns === '79,80,81' && bodies.length === 0, `${inFOns} appels=${bodies.length}`);
  body = null;
  bodies.length = 0;
  const noWindow = await sendCopilotMessage({ message: 'Joue-moi son lick, s\'il te plaît', messages: [], context });
  check('Tutoriel sans région : demande le passage, sans relance ni lick généré',
    bodies.length === 0 && !noWindow.toolResult?.example && /Sélectionne le passage complet/.test(noWindow.content), noWindow.content);
  body = null;
  bodies.length = 0;
  const noNotes = await sendCopilotMessage({ message: 'Joue-moi le lick de 0:02', messages: [], context: { ...context, notesTimeline: [], noteEvents: [], notesUnavailable: 'le clavier n\'est pas lisible à l\'image' } });
  check('Tutoriel sans notes : la raison est donnée directement, sans faux exemple',
    /le clavier n'est pas lisible à l'image/.test(noNotes.content) && !noNotes.toolResult?.example && bodies.length === 0, noNotes.content);
  // [Claude] — 2026-10-03 — Quand il joue, quand il parle : dit au modèle ; « ici, il parle ».
  body = null;
  bodies.length = 0;
  await sendCopilotMessage({ message: 'Qu\'a-t-il voulu dire ?', messages: [], context: {
    ...context,
    activitySummary: 'il joue 0:00–0:04 · il parle 0:04–0:24',
    moment: { now: 24, start: 4, end: 24, chords: [], timeline: [], transcript: [{ start: 4.2, text: 'Welcome back.' }], activity: [{ start: 4, end: 24, kind: 'parle' }], spokenOnly: true },
  } });
  const system3 = body?.messages?.[0]?.content || '';
  check('Prompt : « Ce que fait le pianiste » (il joue, il parle) et « Ici, le pianiste ne joue pas »',
    /## Ce que fait le pianiste/.test(system3) && /il parle 0:04–0:24/.test(system3) && /Dans ce passage : il parle 0:04–0:24\./.test(system3) && /Ici, le pianiste ne joue pas : il parle/.test(system3), system3.slice(-1200));
  check('Règle 19 : là où il parle sans jouer, il explique ce qu\'il dit', /là où il parle sans jouer, explique ce qu'il dit/.test(system3));
  global.fetch = originalFetch;
}

// [Claude] — 2026-10-03 — Pédagogie IA : appliquer ce que fait le prof à une autre
// progression (apply_tutorial_passage). Les questions sur son passage reçoivent
// toujours l'outil qui reprend SES notes, sans relance vers un exemple de l'application.
// Le prof : Dm9 (Ré2 | Fa3 La3 Do4 Mi4), G13 (Sol2 | Fa3 Si3 Mi4), Cmaj9 (Do2 | Mi3 Sol3 Si3 Ré4).
const TEACHER_GRID = [{ start: 0, end: 2, label: 'Dm9' }, { start: 2, end: 4, label: 'G13' }, { start: 4, end: 6, label: 'Cmaj9' }];
const TEACHER_NOTES = [
  { midi: 38, start: 0, end: 1.9, hand: 'lh' }, { midi: 53, start: 0, end: 1.9, hand: 'rh' }, { midi: 57, start: 0, end: 1.9, hand: 'rh' },
  { midi: 60, start: 0, end: 1.9, hand: 'rh' }, { midi: 64, start: 0, end: 1.9, hand: 'rh' },
  { midi: 43, start: 2, end: 3.9, hand: 'lh' }, { midi: 53, start: 2, end: 3.9, hand: 'rh' }, { midi: 59, start: 2, end: 3.9, hand: 'rh' }, { midi: 64, start: 2, end: 3.9, hand: 'rh' },
  { midi: 36, start: 4, end: 6, hand: 'lh' }, { midi: 52, start: 4, end: 6, hand: 'rh' }, { midi: 55, start: 4, end: 6, hand: 'rh' },
  { midi: 59, start: 4, end: 6, hand: 'rh' }, { midi: 62, start: 4, end: 6, hand: 'rh' },
];
const TEACHER_MOMENT = { now: 6, start: 0, end: 6, fromLoop: false, chords: TEACHER_GRID, noteCount: 14, timeline: ['- 0:00 Dm9 : Ré2 | Fa3 La3 Do4 Mi4'], transcript: [] };
const TEACHER = { key: 'C', noteEvents: TEACHER_NOTES, chords: TEACHER_GRID, moment: TEACHER_MOMENT };

function testApplyTutorialPassageTool() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'apply_tutorial_passage', arguments: JSON.stringify(args) } });
  const names = (r) => (r.example?.chords || []).map((c) => c.name).join(' ');
  const applied = executeToolCalls([call({ start: 0, end: 6, what: 'voicing', chords: ['Gm7', 'C7', 'Fmaj7'], title: 'Ses voicings en Fa' })], 'Il garde la même forme d\'accord en accord.', { tutorial: TEACHER });
  check('apply_tutorial_passage : ses voicings posés sur la progression demandée', names(applied) === 'Gm7 C7 Fmaj7' && applied.example.title === 'Ses voicings en Fa', names(applied));
  check('apply_tutorial_passage : les notes de chaque accord écrites sous la réponse, par l\'application',
    (applied.content || '').startsWith('Il garde la même forme d\'accord en accord.')
    && /\*\*Gm7\*\* : main gauche Sol2 · main droite Si♭3 Ré4 Fa4 La4/.test(applied.content || '')
    && /\*\*C7\*\* : main gauche Do3 · main droite Si♭3 Mi4 La4/.test(applied.content || ''), applied.content);
  check('apply_tutorial_passage : ces notes sont gardées à part (relance éventuelle)', /\*\*Fmaj7\*\*/.test(applied.transferText || ''));
  const degrees = executeToolCalls([call({ start: 0, end: 6, what: 'voicing', chords: ['2-5-1'] })], '', { tutorial: TEACHER });
  check('apply_tutorial_passage : progression en degrés, dans la tonalité du tutoriel', names(degrees) === 'Dm7 G7 Cmaj7', names(degrees));
  check('progression cible : degrés dans une tonalité donnée, ou accords tels quels', transferTargets('4-5-1', 'Fa').join(' ') === 'Bbmaj7 C7 Fmaj7'
    && transferTargets(['ii', 'V', 'I'], 'Bb').join(' ') === 'Cm7 F7 Bbmaj7' && transferTargets(['Fmaj7', 'E7'], 'C').join(' ') === 'Fmaj7 E7');
  const both = executeToolCalls([
    { function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7', 'Cmaj7'] }) } },
    call({ start: 0, end: 6, what: 'voicing', chords: ['Dm7', 'G7', 'Cmaj7'] }),
  ], '', { tutorial: TEACHER });
  check('apply_tutorial_passage l\'emporte sur play_progression (voicings de l\'application)', both.example?.kind === 'tutorial-transfer' && both.ignored === 1, `${both.example?.kind} ${both.ignored}`);
  const none = executeToolCalls([call({ start: 0, end: 6, what: 'voicing', chords: ['Fmaj7'] })], 'Voici.', { tutorial: null });
  check('apply_tutorial_passage sans notes du pianiste : pas d\'exemple, message honnête', !none.example && /pas les notes exactes jouées par le pianiste/.test(none.content || ''), none.content);
  const far = executeToolCalls([call({ start: 30, end: 40, what: 'voicing', chords: ['Fmaj7'] })], '', { tutorial: TEACHER });
  check('apply_tutorial_passage sur un passage sans notes : dit simplement', !far.example && /pas les notes jouées/.test(far.content || ''), far.content);

  // Lot 3 : son enchaînement. Le prof glisse Db9 (0,5 s) entre G13 et Cmaj9.
  const passingGrid = [{ start: 0, end: 2, label: 'Dm9' }, { start: 2, end: 3.5, label: 'G13' }, { start: 3.5, end: 4, label: 'Db9' }, { start: 4, end: 6, label: 'Cmaj9' }];
  const passingNotes = [...TEACHER_NOTES.filter((n) => n.start < 2 || n.start >= 4),
    ...[43, 53, 59, 64].map((midi) => ({ midi, start: 2, end: 3.45, hand: midi < 50 ? 'lh' : 'rh' })),
    ...[37, 53, 59, 63].map((midi) => ({ midi, start: 3.5, end: 3.95, hand: midi < 50 ? 'lh' : 'rh' }))];
  const passingTutorial = { key: 'C', noteEvents: passingNotes, chords: passingGrid, moment: { ...TEACHER_MOMENT, chords: passingGrid } };
  const ench = executeToolCalls([call({ start: 0, end: 6, what: 'enchainement', chords: ['Dm7', 'G7', 'Cmaj7', 'Fmaj7'] })], 'Il glisse une dominante un demi-ton au-dessus.', { tutorial: passingTutorial });
  check('apply_tutorial_passage, son enchaînement : sa substitution tritonique glissée devant chaque accord qui s\'y prête',
    names(ench) === 'Dm7 G7 Db9 Cmaj7 Fmaj7' && /Enchaînement repris du pianiste \(0:03 : G13 → Db9 → Cmaj9, dominante un demi-ton au-dessus de l'arrivée \(substitution tritonique\)\)/.test(ench.content || ''),
    `${names(ench)} | ${(ench.content || '').split('\n')[2]}`);

  // Lot 4 : son lick. Le prof joue Ré5 Do5 Si4 La4 Fa♯4 Sol4 sur G13 (après son accord).
  const lickNotes = [...TEACHER_NOTES, ...[74, 72, 71, 69, 66, 67].map((midi, i) => ({ midi, start: 2.6 + i * 0.2, end: 2.75 + i * 0.2, hand: 'rh' }))];
  const lickTutorial = { key: 'C', noteEvents: lickNotes, chords: TEACHER_GRID, moment: TEACHER_MOMENT };
  const lick = executeToolCalls([call({ start: 0, end: 6, what: 'lick', chords: ['Dm7', 'G7', 'Cmaj7'] })], 'Il part de la quinte et descend jusqu\'à la fondamentale.', { tutorial: lickTutorial });
  check('apply_tutorial_passage, son lick : sa ligne posée sur la dominante de la progression, notes écrites',
    /Lick repris du pianiste \(0:02–0:03, main droite, sur G13 : 5 · 11 · 3 · 9 · \(7\) · 1/.test(lick.content || '') && /- \*\*G7\*\* : main droite Ré5 Do5 Si4 La4 Fa♯4 Sol4/.test(lick.content || '')
    && lick.example?.kind === 'tutorial-transfer', (lick.content || '').split('\n').slice(1, 4).join(' / '));
}

function testTutorialRouting() {
  const apply = parseTutorialRequest(applyQuestion({ kind: 'voicing', progression: '4-5-3-6-2-5-1', key: 'F#' }));
  check('« Appliquer à une progression » : reconnu (quoi, degrés, tonalité)', apply?.kind === 'apply' && apply.what === 'voicing' && apply.progression === '4-5-3-6-2-5-1' && apply.key === 'Fa♯', JSON.stringify(apply));
  const free = parseTutorialRequest('Comment est-ce qu\'on appliquerait ce qu\'il vient de faire dans une progression 4-5-3-6-2-5-1 ?');
  check('la question de Narcisse, tapée telle quelle : reconnue', free?.kind === 'apply' && free.progression === '4-5-3-6-2-5-1' && free.what === null, JSON.stringify(free));
  check('« Que donnerait ce voicing en Fa dièse alors qu\'il est en Do ? » : autre tonalité (Fa dièse)', parseTutorialRequest('Que donnerait ce voicing dans la gamme de Fa dièse alors qu\'il est en Do ?')?.key === 'Fa dièse');
  check('« Joue-moi un 2-5-1 en Do » : question générale, pas le passage du pianiste', parseTutorialRequest('Joue-moi un 2-5-1 en Do') === null);
  check('« C\'est quoi ce voicing ? » et « Explique ce passage. » reconnus', parseTutorialRequest('C\'est quoi ce voicing ?')?.kind === 'voicing' && parseTutorialRequest('Explique ce passage.')?.kind === 'meaning');
  // [Claude] — 2026-10-04 — Les phrases des étiquettes (ce qui est écrit part).
  const replayIn = parseTutorialRequest(otherKeyQuestion('F'));
  check('« Rejoue ce passage en Fa. » : le passage transposé, pas un simple rejeu', replayIn?.kind === 'otherKey' && replayIn.key === 'Fa', JSON.stringify(replayIn));
  check('« Rejoue ce passage. » : le rejeu', parseTutorialRequest('Rejoue ce passage.')?.kind === 'replay');
  const typed = parseTutorialRequest(applyQuestion({ kind: 'lick', progression: 'Fmaj7 E7 Am7 D9' }));
  check('« Applique son lick à Fmaj7 E7 Am7 D9. » : accords tapés reconnus', typed?.kind === 'apply' && typed.what === 'lick' && typed.chords?.join(' ') === 'Fmaj7 E7 Am7 D9', JSON.stringify(typed));

  const forced = tutorialToolCalls(apply, undefined, TEACHER);
  const args = JSON.parse(forced?.[0]?.function?.arguments || '{}');
  check('aucun outil appelé : apply_tutorial_passage sur le passage regardé, degrés et tonalité',
    forced?.[0]?.function?.name === 'apply_tutorial_passage' && args.start === 0 && args.end === 6 && args.what === 'voicing' && args.chords === '4-5-3-6-2-5-1' && args.key === 'Fa♯', JSON.stringify(args));
  const gospel = ['Bmaj7', 'C#7', 'A#7', 'D#7', 'G#m7', 'C#7', 'F#maj7'];
  const redirected = tutorialToolCalls(apply, [
    { function: { name: 'play_progression', arguments: JSON.stringify({ chords: gospel }) } },
    { function: { name: 'suggest_actions', arguments: JSON.stringify({ actions: [{ label: 'En Do', message: 'Et en Do ?' }] }) } },
  ], TEACHER);
  const rArgs = JSON.parse(redirected?.[0]?.function?.arguments || '{}');
  check('les degrés de l’utilisateur priment sur les accords inventés par le modèle, suggestions gardées',
    redirected?.[0]?.function?.name === 'apply_tutorial_passage' && rArgs.chords === '4-5-3-6-2-5-1' && redirected[1]?.function?.name === 'suggest_actions', JSON.stringify(rArgs));
  check('un outil du modèle ne dispense pas de vérifier la demande', tutorialToolCalls(apply, [{ function: { name: 'apply_tutorial_passage', arguments: '{}' } }], TEACHER)?.[0]?.function?.name === 'apply_tutorial_passage');
  const voicing = tutorialToolCalls({ kind: 'voicing' }, undefined, TEACHER);
  const vArgs = JSON.parse(voicing?.[0]?.function?.arguments || '{}');
  check('« Ce voicing ? » : le dernier accord du passage, rejoué tel quel', voicing?.[0]?.function?.name === 'play_tutorial_passage' && vArgs.start === 4 && vArgs.end === 6, JSON.stringify(vArgs));
  const otherKey = tutorialToolCalls({ kind: 'otherKey', key: 'Si♭' }, undefined, TEACHER);
  check('« Autre tonalité » : le passage transposé', otherKey?.[0]?.function?.name === 'play_tutorial_passage' && JSON.parse(otherKey[0].function.arguments).transposeTo === 'Si♭');
  check('« Qu\'a-t-il voulu dire ? » : l\'explication seule', tutorialToolCalls({ kind: 'meaning' }, undefined, TEACHER) === null);
  check('sans passage regardé : rien à imposer', tutorialToolCalls(apply, undefined, { ...TEACHER, moment: null }) === null);
}

// [Claude] — 2026-10-04 — Narcisse : « je lui ai demandé quelle était la progression. Il m'a
// sorti une flopée d'accords. […] Ce que je demande en réalité, c'est la structure de la
// musique. Donc en gros, la boucle. » La structure part avant la grille, avec sa consigne.
async function testTutorialStructureInPrompt() {
  document.resetMock();
  document.setPanel(false);
  const originalFetch = global.fetch;
  const bodies = [];
  global.fetch = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Une boucle de 4 accords.' } }] }) };
  };
  // Adapté le 11/11 : depuis 035e414, Groq et OpenRouter reçoivent les consignes compactes ; les règles
  // numérotées vérifiées ici sont celles des consignes complètes (tout autre fournisseur).
  global.localStorage.store = FULL_PROMPT_CONFIG();
  const chords = [];
  for (let k = 0; k < 6; k += 1) {
    chords.push(...[['G', 1.5], ['B7', 0.5], ['Em', 2], ['C', 2], ['D', 2]].map(([label, d], i, all) => {
      const start = k * 8 + all.slice(0, i).reduce((sum, [, x]) => sum + x, 0);
      return { start, end: start + d, label };
    }));
  }
  const structure = songStructure({ chords, key: 'G' });
  const moment = { now: 20, start: 16, end: 24, chords: chords.filter((c) => c.start >= 16 && c.start < 24) };
  // Au tour 3, un lick de main droite sur G (Ré5 Mi5 Ré5 Si4), sur une basse tenue.
  const noteEvents = [
    { midi: 43, start: 16, end: 17.9, hand: 'lh' },
    ...[[74, 16.2], [76, 16.4], [74, 16.6], [71, 16.8]].map(([midi, start]) => ({ midi, start, end: start + 0.18, hand: 'rh' })),
  ];
  await sendCopilotMessage({ message: 'Quelle est la progression ?', messages: [], context: { type: 'tutorial', path: '/t/eternel.mp4', name: 'L\'Éternel est bon', key: 'G', chords, structure, moment, noteEvents } });
  const system = bodies[0]?.messages?.[0]?.content || '';
  const structureAt = system.indexOf('## Structure du morceau');
  const gridAt = system.indexOf('## Grille relevée');
  check('La structure part au Copilote, avant la grille (qui n\'est pas la progression)',
    structureAt > 0 && gridAt > structureAt && /Boucle — 4 accords : 1 – 6 – 4 – 5 \(G – Em – C – D\)/.test(system)
    && /## Grille relevée \(chaque changement d'accord, du début à la fin : ce n'est pas la progression/.test(system), system.slice(structureAt, structureAt + 600));
  check('Le passage désigné est situé dans la structure (tour, accords de la boucle, passage)',
    /Dans la structure : boucle 1 – 6 – 4 – 5 \(G – Em – C – D\), tour 3 sur 6\./.test(system) && /Accords de passage ici : 0:17 B7 avant le 6 \(Em\)/.test(system));
  check('Les lignes du pianiste dans le passage : un lick sur G (le 1), décrit par ses notes',
    /Lignes du pianiste ici \(calculées d'après ses notes/.test(system) && /- 0:16 main droite : lick sur G \(le 1\) — 5 · 13 · 5 · 3\./.test(system), system.slice(system.indexOf('Lignes du pianiste'), system.indexOf('Lignes du pianiste') + 300));
  check('Règle 21 : la progression, c\'est la boucle, jamais la liste des accords',
    /21\. Progression d'un tutoriel/.test(system) && /jamais avec la liste des accords joués du début à la fin/.test(system)
    && /D'abord la boucle : combien d'accords, lesquels en degrés/.test(system)
    && /un lick \(une ligne sur un accord, pour le colorer : le rôle de ses notes\), une approche/.test(system));
  global.fetch = originalFetch;
}

async function testTutorialApplyInSend() {
  document.resetMock();
  document.setPanel(false);
  const originalFetch = global.fetch;
  const bodies = [];
  let reply = { role: 'assistant', content: '' };
  global.fetch = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: reply }] }) };
  };
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  const context = { type: 'tutorial', path: '/t/cours.mp4', name: 'Cours de gospel', key: 'C', chords: TEACHER_GRID, noteEvents: TEACHER_NOTES, notesTimeline: TEACHER_MOMENT.timeline, moment: TEACHER_MOMENT };

  reply = { role: 'assistant', content: 'Le pianiste garde la fondamentale seule à gauche et une forme à quatre sons à droite. En Fa♯, la progression devient **G#m7 → C#7 → F#maj7**.' };
  const res = await sendCopilotMessage({ message: applyQuestion({ kind: 'voicing', progression: '2-5-1', key: 'F#' }), messages: [], context });
  const tools = (bodies[0]?.tools || []).map((t) => t.function?.name);
  check('Pédagogie : adaptation calculée avant tout appel au modèle', bodies.length === 0);
  check('Pédagogie : sans outil du modèle, ses voicings sont quand même appliqués (Fa♯)',
    res.ok && res.toolResult.example?.kind === 'tutorial-transfer' && res.toolResult.example.chords.map((c) => c.name).join(' ') === 'G#m7 C#7 F#maj7', JSON.stringify(res.toolResult?.example?.chords?.map((c) => c.name)));
  check('Pédagogie : aucun appel pour inventer une explication ou une autre tonalité', bodies.length === 0, `appels=${bodies.length}`);
  check('Pédagogie : la réponse explique les rôles et donne les notes calculées', /rôles du voicing/.test(res.content) && /\*\*G#m7\*\* : main gauche/.test(res.content), res.content);
  check('Pédagogie : « Applique… » : l\'exemple démarre après la réponse', res.autoplay === true);

  bodies.length = 0;
  reply = { role: 'assistant', content: 'Il joue un voicing avec la 7e et la 3ce à la main droite.' };
  const voicing = await sendCopilotMessage({ message: 'C\'est quoi le voicing qu\'il joue dans ce passage ?', messages: [], context });
  check('« Ce voicing ? » : son dernier accord rejoué tel quel, un seul appel',
    voicing.toolResult.example?.tutorialStart === 4 && voicing.toolResult.example?.tutorialEnd === 6 && bodies.length === 1 && !/n'ai pas réussi/.test(voicing.content), `${voicing.toolResult.example?.tutorialStart} appels=${bodies.length}`);

  bodies.length = 0;
  reply = { role: 'assistant', content: 'Il montre comment la 7e de Dm9 descend sur la tierce de G13.' };
  const meaning = await sendCopilotMessage({ message: 'Explique ce passage.', messages: [], context });
  check('« Qu\'a-t-il voulu dire ? » : l\'explication seule, sans relance ni remarque', !meaning.toolResult.example && bodies.length === 1 && !/n'ai pas réussi/.test(meaning.content), `appels=${bodies.length} ${meaning.content}`);

  bodies.length = 0;
  reply = { role: 'assistant', content: 'En Si♭, tout descend d\'un ton.' };
  const inBb = await sendCopilotMessage({ message: otherKeyQuestion('Bb'), messages: [], context });
  const firstOn = (inBb.toolResult.example?.events || []).find((e) => e.type === 'noteOn');
  check('« Autre tonalité » : son passage transposé (Do → Si♭ : un ton plus bas), sans appel au modèle', firstOn?.note === 36 && bodies.length === 0, `${firstOn?.note} appels=${bodies.length}`);

  global.fetch = originalFetch;
}

// [Claude] — 2026-09-25 — Exercice : le Copilote reçoit l'exercice affiché et
// fait entendre les voicings EXACTS de la carte (play_exercise).
const EXERCISE = {
  type: 'exercise', mode: 'movement', id: 'mouvement:II-V-I:5', title: 'Mouvement 12 tons — II-V-I majeur en F majeur', name: 'II-V-I majeur',
  description: '', key: 'F majeur', keyProgress: '1 / 12 tons', stepProgress: '2 / 3 accords', technique: 'Auto', level: 3,
  chords: [
    { name: 'Gm9', rootPc: 7, quality: 'm9', degree: '2', passing: false, technique: 'rootless', lh: [43], rh: [58, 62, 65, 69], roles: ['1', 'b3', '5', 'b7', '9'], current: false },
    { name: 'C13', rootPc: 0, quality: '13', degree: '5', passing: false, technique: 'rootless', lh: [48], rh: [58, 64, 69], roles: ['1', 'b7', '3', '13'], current: true },
    { name: 'Fmaj9', rootPc: 5, quality: 'maj9', degree: '1', passing: false, technique: 'rootless', lh: [41], rh: [57, 60, 64, 67], roles: ['1', '3', '5', '7', '9'], current: false },
  ],
  attempts: [{ expected: 'C13', notes: [48, 58, 63, 69], heard: 'Cm13' }],
  expect: { chords: ['Gm9', 'C13', 'Fmaj9'], technique: null, keyPc: 5, minor: false },
};

function testExerciseTool() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'play_exercise', arguments: JSON.stringify(args) } });
  const ons = (ex) => (ex?.events || []).filter((e) => e.type === 'noteOn').map((e) => e.note).join(',');
  const current = executeToolCalls([call({})], 'Voici C13.', { exercise: EXERCISE });
  check('play_exercise : l\'accord en cours avec le voicing EXACT de la carte', ons(current.example) === '48,58,64,69' && current.example.kind === 'exercise', ons(current.example));
  const all = executeToolCalls([call({ chords: 'all', title: 'Le II-V-I de la carte' })], '', { exercise: EXERCISE });
  const at = (ex, t) => (ex?.events || []).filter((e) => e.type === 'noteOn' && Math.abs(e.time - t) < 1e-6).map((e) => e.note).join(',');
  check('play_exercise « all » : les trois accords enchaînés (un toutes les 1,6 s)', at(all.example, 0) === '43,58,62,65,69' && at(all.example, 1.6) === '48,58,64,69' && at(all.example, 3.2) === '41,57,60,64,67' && all.example.title === 'Gm9 → C13 → Fmaj9 — voicings de la carte' /* 12/11 : titre d'après le contenu joué, celui du modèle est ignoré (il annonçait « lent », « contexte »… sans que le son change) */, `${at(all.example, 0)} | ${at(all.example, 1.6)} | ${at(all.example, 3.2)}`);
  const bass = (all.example.events || []).find((e) => e.type === 'noteOn' && e.note === 43);
  check('play_exercise : la main gauche de la carte reste à la main gauche', bass?.hand === 'lh' && all.example.steps === undefined, JSON.stringify(bass));
  const named = executeToolCalls([call({ chords: 'Fmaj9 Gm9' })], '', { exercise: EXERCISE });
  check('play_exercise par noms : dans l\'ordre demandé', at(named.example, 0) === '41,57,60,64,67' && at(named.example, 1.6) === '43,58,62,65,69');
  const none = executeToolCalls([call({})], 'Voici.', { exercise: null });
  check('play_exercise sans exercice : pas d\'exemple, message honnête', !none.example && /Aucun exercice n'est affiché/.test(none.content || ''), none.content);
  const both = executeToolCalls([call({}), { function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Gm7', 'C7', 'Fmaj7'] }) } }], '', { exercise: EXERCISE });
  check('play_exercise l\'emporte sur play_progression (voicings de la carte)', ons(both.example) === '48,58,64,69' && both.ignored === 1, `${ons(both.example)} ignored=${both.ignored}`);
}

async function testExerciseContextInPrompt() {
  const originalFetch = global.fetch;
  let body = null;
  global.fetch = async (url, options) => {
    if (!body) body = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Réponse.' } }] }) };
  };
  // Adapté le 11/11 : depuis 035e414, Groq et OpenRouter reçoivent les consignes compactes ; les règles
  // numérotées vérifiées ici sont celles des consignes complètes (tout autre fournisseur).
  global.localStorage.store = FULL_PROMPT_CONFIG();
  await sendCopilotMessage({ message: 'Explique-moi le voicing de la carte.', messages: [], context: EXERCISE });
  const system = body?.messages?.[0]?.content || '';
  const tools = (body?.tools || []).map((t) => t.function?.name);
  check('Exercice : titre, accord en cours et voicings exacts dans le contexte',
    /## Exercice en cours : Mouvement 12 tons — II-V-I majeur en F majeur/.test(system) && /- ▶ C13 \[5\] : Do3 \| Sib3 Mi4 La4/.test(system), system.slice(system.indexOf('## Exercice'), system.indexOf('## Exercice') + 500));
  check('Exercice : derniers essais pas encore retenus dans le contexte', /pour C13 : Do3 Sib3 Ré#4 La4 \(entendu : Cm13\)|pour C13 : Do3 Sib3 Mib4 La4 \(entendu : Cm13\)/.test(system), (system.match(/pour C13 :[^\n]*/) || [''])[0]);
  check('Exercice : outil play_exercise proposé ; paragraphe du prompt présent', tools.includes('play_exercise') && /Exercice en cours \(quand le contexte décrit un exercice/.test(system), tools.join(','));
  global.fetch = originalFetch;
}

// [Claude] — 2026-09-25 — Rejouer le jeu EXACT du pianiste (play_my_playing).
// Session : Dm9 (Ré2 La2 | Do4 Mi4 Fa4, La4 dessus) puis Sol4 Fa4 ; G13 (Sol2 Fa3 | La4 Si4, Mi5 dessus).
function sessionEvents() {
  const events = [];
  const note = (at, midi, hold, velocity = 0.7) => {
    events.push({ type: 'note_on', note: midi, velocity, channel: 0, time: at });
    events.push({ type: 'note_off', note: midi, velocity: 0, channel: 0, time: at + hold });
  };
  [38, 45].forEach((m) => note(0, m, 1.9, 0.55));
  [60, 64, 65].forEach((m) => note(0, m, 0.9, 0.55));
  note(0, 69, 0.9, 0.8);
  note(1, 67, 0.45); note(1.5, 65, 0.45);
  [43, 53].forEach((m) => note(2, m, 1.9, 0.5));
  [69, 71].forEach((m) => note(2, m, 1.8, 0.5));
  note(2, 76, 1.8, 0.85);
  events.push({ type: 'control', controller: 64, value: 127, channel: 0, time: 0.1 });
  events.push({ type: 'control', controller: 64, value: 0, channel: 0, time: 1.95 });
  return events.sort((a, b) => a.time - b.time);
}
const PASSAGE_EVENTS = [
  { type: 'note_on', note: 72, velocity: 0.7, channel: 0, time: 0 }, { type: 'note_off', note: 72, velocity: 0, channel: 0, time: 0.4 },
  { type: 'note_on', note: 74, velocity: 0.7, channel: 0, time: 0.5 }, { type: 'note_off', note: 74, velocity: 0, channel: 0, time: 0.9 },
];

function testMyPlayingTool() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'play_my_playing', arguments: JSON.stringify(args) } });
  const ons = (ex) => (ex?.events || []).filter((e) => e.type === 'noteOn').map((e) => e.note).join(',');
  const playing = { session: { events: sessionEvents(), key: 'Do majeur', offset: 0 } };
  const all = executeToolCalls([call({ start: 0, end: 4 })], 'Voici ta session.', { playing });
  check('play_my_playing : les notes EXACTES de la session, pédale comprise', ons(all.example) === '38,45,60,64,65,69,67,65,43,53,69,71,76' && all.example.kind === 'playing' && all.example.events.some((e) => e.type === 'sustain'), ons(all.example));
  const melody = executeToolCalls([call({ part: 'melodie' })], '', { playing });
  check('play_my_playing « melodie » : la voix du dessus (notes jouées avec les accords comprises)', ons(melody.example) === '69,67,65,76', ons(melody.example));
  const left = executeToolCalls([call({ part: 'main_gauche' })], '', { playing });
  check('play_my_playing « main_gauche » : Ré2 La2 puis Sol2 Fa3', ons(left.example) === '38,45,43,53', ons(left.example));
  const heard = executeToolCalls([call({ part: 'melodie' })], '', { playing: { session: { ...playing.session, offset: 2 } } });
  check('Session : même hauteur que sa relecture (transposition du clavier +2)', ons(heard.example) === '71,69,67,78', ons(heard.example));
  const inF = executeToolCalls([call({ part: 'melodie', transposeTo: 'F' })], '', { playing });
  check('play_my_playing transposé de Do en Fa (+5)', ons(inF.example) === '74,72,70,81' && /\+5 demi-tons/.test(inF.example.subtitle), `${ons(inF.example)} ${inF.example?.subtitle}`);
  const both = { ...playing, passage: { events: PASSAGE_EVENTS, key: null } };
  check('Passage de « Qu\'en penses-tu ? » présent : rejoué par défaut', ons(executeToolCalls([call({})], '', { playing: both }).example) === '72,74');
  check('source « session » : la session, même avec un passage', ons(executeToolCalls([call({ source: 'session', part: 'melodie' })], '', { playing: both }).example) === '69,67,65,76');
  const wins = executeToolCalls([call({ part: 'melodie' }), { function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7'] }) } }], '', { playing });
  check('play_my_playing l\'emporte sur un exemple recomposé (play_progression)', ons(wins.example) === '69,67,65,76' && wins.ignored === 1, `${ons(wins.example)} ignored=${wins.ignored}`);
  const none = executeToolCalls([call({ part: 'melodie' })], 'Voici.', { playing: null });
  check('Jeu pas confié : pas d\'exemple, il est dit comment le confier', !none.example && /Analyser mon jeu avec le Copilot/.test(none.content || '') && /Qu'en penses-tu/.test(none.content || ''), none.content);
  const empty = executeToolCalls([call({ start: 30, end: 40 })], '', { playing });
  check('Rien joué entre deux moments : dit tel quel', !empty.example && /Je ne trouve rien de joué entre 0:30 et 0:40/.test(empty.content || ''), empty.content);
}

function testMyPlayingRequest() {
  const r1 = myPlayingRequest('Rejoue ma mélodie');
  check('« Rejoue ma mélodie » → son jeu, la mélodie', r1?.part === 'melodie', JSON.stringify(r1));
  const r2 = myPlayingRequest('Fais-moi réécouter ma main gauche de 0:30 à 0:45');
  check('« réécouter ma main gauche de 0:30 à 0:45 » → main gauche, 30 à 45 s', r2?.part === 'main_gauche' && r2.start === 30 && r2.end === 45, JSON.stringify(r2));
  const r3 = myPlayingRequest('Tu peux rejouer ce que j\'ai joué à 1:12,5 ?');
  check('« ce que j\'ai joué à 1:12,5 » → tout, autour de ce moment', r3?.part === 'tout' && Math.abs(r3.start - 72.2) < 1e-9 && Math.abs(r3.end - 82.5) < 1e-9, JSON.stringify(r3));
  check('« Rejoue 0:30 » : son jeu quand une session est confiée, sinon non', myPlayingRequest('Rejoue 0:30', { session: true })?.start === 29.7 && myPlayingRequest('Rejoue 0:30') === null);
  const r5 = myPlayingRequest('Rejoue ma session transposée en Fa');
  check('« ma session transposée en Fa » → transposeTo F', r5?.transposeTo === 'F', JSON.stringify(r5));
  check('Un lick, un 2-5-1 : pas son jeu', myPlayingRequest('Joue-moi un lick sur G7') === null && myPlayingRequest('Explique-moi un 2-5-1 en Do') === null && myPlayingRequest('Joue la mélodie de Autumn Leaves') === null);
  const questions = ['Est-ce que ce que je joue est juste ?', 'Je joue ma mélodie trop vite ?', 'Comment améliorer ma main gauche ?', 'Ma session est-elle en Do ?', 'J\'ai joué ma mélodie à 0:30, c\'est bien ?'];
  check('Questions sur son jeu (sans demande d\'écoute) : pas de relecture imposée', questions.every((m) => myPlayingRequest(m, { session: true }) === null), questions.filter((m) => myPlayingRequest(m, { session: true })).join(' | '));
  const asks = ['Joue ma mélodie', 'Peux-tu rejouer ce que j\'ai joué à 1:12 ?', 'Je veux réentendre ma session', 'Fais-moi entendre mes accords', 'Rejoue le passage de 0:30', 'Joue-moi ma main droite'];
  check('Demandes d\'écoute de son jeu reconnues', asks.every((m) => myPlayingRequest(m, { session: true })), asks.filter((m) => !myPlayingRequest(m, { session: true })).join(' | '));
}

async function testMyPlayingInSend() {
  const originalFetch = global.fetch;
  global.localStorage.store = FULL_PROMPT_CONFIG();
  let body = null;
  // Le modèle répond sans appeler d'outil.
  global.fetch = async (url, options) => {
    if (!body) body = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Voici ta mélodie : La4 Sol4 Fa4, puis Mi5 sur G13.' } }] }) };
  };
  const context = {
    type: 'session', sessionId: 's1', name: 'Ma session', duration: 4, noteCount: 13, chordCount: 2,
    portrait: ['## Portrait de la session (notes exactes, moments m:ss,d)', '### Mélodie (voix du dessus)', '- 0:00,0 Dm9 : La4 Sol4 Fa4'],
    events: sessionEvents(),
    playing: { session: { events: sessionEvents(), key: null, offset: 0 } },
  };
  const res = await sendCopilotMessage({ message: 'Rejoue ma mélodie', messages: [], context });
  // Adapté le 11/11 : depuis 3c13d1a (05/11) et l'ADR-071, le rejeu exact est local, sans appel au
  // modèle. L'outil et le paragraphe des consignes se vérifient sur une question qui l'atteint.
  check('« Rejoue ma mélodie » : rejeu local, aucun appel au modèle', body === null);
  await sendCopilotMessage({ message: 'Ma main gauche est-elle trop chargée ?', messages: [], context });
  const system = body?.messages?.[0]?.content || '';
  const tools = (body?.tools || []).map((t) => t.function?.name);
  check('Session confiée : outil play_my_playing proposé, paragraphe du prompt présent', tools.includes('play_my_playing') && /utilise uniquement les notes de cette source.*sans produire d'exemple générique/.test(system) && /play_my_playing \(source « session »\)/.test(system), tools.join(','));
  check('Les évènements exacts ne partent jamais dans le texte envoyé', body !== null && !/note_on|"velocity"/.test(system) && system.length < 60000, String(system.length));
  const ons = (res.toolResult?.example?.events || []).filter((e) => e.type === 'noteOn').map((e) => e.note).join(',');
  check('« Rejoue ma mélodie » sans outil appelé : sa mélodie rejouée à l\'identique, jamais un lick', res.ok && res.toolResult?.example?.kind === 'playing' && ons === '69,67,65,76', `${res.toolResult?.example?.kind} ${ons}`);
  check('« Rejoue ma mélodie » : l\'exemple démarre tout seul', res.autoplay === true);

  body = null;
  const offset = await sendCopilotMessage({ message: 'Que penses-tu de ma session ?', messages: [], context: { ...context, playing: { session: { ...context.playing.session, offset: -3 } } } });
  const system2 = body?.messages?.[0]?.content || '';
  check('Transposition du clavier dite au modèle', offset.ok && /Transposition du clavier en cours : -3 demi-tons \(la relecture et play_my_playing sonnent 3 demi-tons plus bas/.test(system2), (system2.match(/Transposition du clavier[^\n]*/) || [''])[0]);

  body = null;
  const alone = await sendCopilotMessage({ message: 'Rejoue ma mélodie', messages: [], context: null });
  const tools3 = (body?.tools || []).map((t) => t.function?.name);
  check('Rien de confié : pas d\'outil play_my_playing, pas d\'exemple inventé, comment le confier',
    !tools3.includes('play_my_playing') && !alone.toolResult?.example && /Analyser mon jeu avec le Copilot/.test(alone.content || ''), `${tools3.join(',')} | ${alone.content}`);
  global.fetch = originalFetch;
}

// [Claude] — 2026-09-26 — Melody chords : la mélodie sur le dessus, les accords de l'application.
// Dessus de chaque attaque de l'exemple (la note la plus haute à chaque instant).
function topsOf(example) {
  const at = new Map();
  for (const e of example?.events || []) {
    if (e.type !== 'noteOn') continue;
    at.set(e.time, Math.max(at.get(e.time) ?? 0, e.note));
  }
  return [...at.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n).join(',');
}

function testMelodyChordsTool() {
  document.resetMock();
  document.setPanel(false);
  const call = (args) => ({ function: { name: 'play_melody_chords', arguments: JSON.stringify(args) } });
  const typed = executeToolCalls([call({ melody: 'Mi4 Ré4 Do4:2' })], 'Le principe : la mélodie reste au-dessus.', {});
  check('play_melody_chords : dessus = la mélodie tapée (Mi4 Ré4 Do4)', typed.example?.kind === 'melody-chords' && topsOf(typed.example) === '64,62,60', `${typed.example?.kind} ${topsOf(typed.example)}`);
  check('play_melody_chords : les accords de l\'application sur la carte (mains)', (typed.example?.chords || []).map((c) => c.name).join(' ') === 'Dm9 G9 Cmaj7' && typed.example.chords.every((c) => c.leftHand.length && c.rightHand.length));
  check('play_melody_chords : l\'harmonisation écrite sous la réponse, par l\'application',
    (typed.content || '').endsWith('**Melody chords** (basse en quintes · Do majeur, devinée) : Mi4 sur **Dm9** (9e) → Ré4 sur **G9** (quinte) → Do4 sur **Cmaj7** (fondamentale).') && /^Le principe/.test(typed.content), typed.content);
  const thirds = executeToolCalls([call({ melody: 'Do5 Si4 La4 Sol4 Fa4 Mi4 Ré4 Do4:2', bass: 'tierces' })], '', {});
  check('play_melody_chords : basse en tierces demandée', /basse en tierces/.test(thirds.example?.subtitle || '') && (thirds.example?.chords || []).map((c) => c.name[0]).join('') === 'CAFDBGEC', `${thirds.example?.subtitle} ${(thirds.example?.chords || []).map((c) => c.name).join(' ')}`);
  const playing = { session: { events: sessionEvents(), key: 'C', offset: 2 } };
  const fromSession = executeToolCalls([call({ from: 'ma_session' })], '', { playing });
  check('play_melody_chords « ma_session » : la voix du dessus de la session, à la hauteur de sa relecture (+2)', topsOf(fromSession.example) === '71,69,67,78' && /Ta mélodie au-dessus/.test(fromSession.example?.subtitle || ''), `${topsOf(fromSession.example)} ${fromSession.example?.subtitle}`);
  const none = executeToolCalls([call({ from: 'ma_session' })], 'Voici.', { playing: null });
  check('play_melody_chords sans jeu confié : pas d\'exemple, comment faire', !none.example && /écris ses notes avec leur octave/.test(none.content || '') && /Analyser mon jeu avec le Copilot/.test(none.content || ''), none.content);
  const empty = executeToolCalls([call({ melody: 'une belle mélodie' })], '', {});
  check('Mélodie illisible : pas d\'exemple, un exemple d\'écriture', !empty.example && /« Mi4 Ré4 Do4:2 »/.test(empty.content || ''));
  const wins = executeToolCalls([call({ melody: 'Mi4 Ré4 Do4:2' }), { function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['Dm7', 'G7', 'Cmaj7'] }) } }], '', {});
  check('play_melody_chords l\'emporte sur une progression générée', topsOf(wins.example) === '64,62,60' && wins.ignored === 1, `${topsOf(wins.example)} ignored=${wins.ignored}`);
}

function testMelodyChordsRequest() {
  const r1 = melodyChordsRequest('Harmonise Mi4 Ré4 Do4:2 en melody chords, basse en tierces');
  check('« Harmonise Mi4 Ré4 Do4:2 …, basse en tierces » → mélodie tapée, tierces', r1?.melody === 'Mi4 Ré4 Do4:2' && r1.bass === 'tierces' && !r1.from, JSON.stringify(r1));
  const r2 = melodyChordsRequest('Mets des accords sous la mélodie Sol4 La4 Si4');
  check('« Mets des accords sous la mélodie Sol4 La4 Si4 » → trois notes (« la » seul n\'est pas une note)', r2?.melody === 'Sol4 La4 Si4', JSON.stringify(r2));
  const session = { session: { events: sessionEvents() } };
  const both = { ...session, passage: { events: PASSAGE_EVENTS } };
  check('« Harmonise ma mélodie » : la session confiée', melodyChordsRequest('Harmonise ma mélodie', { playing: session })?.from === 'ma_session');
  check('« Harmonise ma mélodie » avec un passage joué : le passage ; « ma session » : la session',
    melodyChordsRequest('Harmonise ma mélodie', { playing: both })?.from === 'mon_passage' && melodyChordsRequest('Melody chords sur ma session', { playing: both })?.from === 'ma_session');
  check('Sans mélodie ni jeu confié : pas de routage (le Copilote demande la mélodie)', melodyChordsRequest('Harmonise ma mélodie') === null);
  check('Tonalité lue : « … en La mineur »', melodyChordsRequest('Harmonise Mi5 Ré5 Do5 Si4 La4 en La mineur')?.key === 'Am');
  check('« L\'harmonie d\'un 2-5-1 », « joue un lick » : pas des melody chords', melodyChordsRequest('Explique-moi l\'harmonie d\'un 2-5-1') === null && melodyChordsRequest('Joue-moi un lick sur G7', { playing: session }) === null);
  check('« L\'harmonisation d\'un 2-5-1 » : pas des melody chords, même avec une session', !wantsMelodyChords('Explique-moi l\'harmonisation de Dm7 G7 Cmaj7') && melodyChordsRequest('Explique-moi l\'harmonisation de Dm7 G7 Cmaj7', { playing: session }) === null);
  check('« Comment harmoniser une mélodie ? » : le sujet, mais pas SA mélodie imposée', wantsMelodyChords('Comment harmoniser une mélodie ?') && melodyChordsRequest('Comment harmoniser une mélodie ?', { playing: session }) === null);
}

async function testMelodyChordsInSend() {
  const originalFetch = global.fetch;
  global.localStorage.store = FULL_PROMPT_CONFIG();
  let calls = 0;
  let body = null;
  global.fetch = async (url, options) => {
    calls += 1;
    if (!body) body = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Chaque note de ta mélodie devient le dessus d\'un accord ; la basse descend par quintes.' } }] }) };
  };
  const context = { type: 'session', sessionId: 's1', name: 'Ma session', key: 'C', playing: { session: { events: sessionEvents(), key: 'C', offset: 0 } } };
  // Adapté le 11/11 : depuis 84d008c (ADR-071), harmoniser SON jeu avec un modèle connecté passe
  // par le modèle, qui fournit ses hauteurs ; les melody chords de l'application ne répondent plus
  // à sa place. Elles restent le parcours d'une mélodie tapée (ci-dessous).
  const typed = await sendCopilotMessage({ message: 'Harmonise Mi4 Ré4 Do4:2 en melody chords', messages: [], context: null });
  const system = body?.messages?.[0]?.content || '';
  const tools = (body?.tools || []).map((t) => t.function?.name);
  check('Melody chords : outil toujours proposé, paragraphe du prompt présent', tools.includes('play_melody_chords') && /Melody chords \(harmoniser une mélodie/.test(system), tools.join(','));
  check('« Harmonise Mi4 Ré4 Do4 » sans outil appelé : les accords de l\'application sur la mélodie tapée, un seul appel',
    typed.ok && typed.toolResult?.example?.kind === 'melody-chords' && topsOf(typed.toolResult.example) === '64,62,60' && /\*\*Melody chords\*\*/.test(typed.content) && calls === 1, `${typed.toolResult?.example?.kind} ${topsOf(typed.toolResult?.example)} calls=${calls}`);
  check('Mélodie tapée : exemple marqué comme exemple nommé, pas comme une proposition sur son jeu', typed.toolResult?.example?.source?.kind === 'exemple nommé', JSON.stringify(typed.toolResult?.example?.source));
  calls = 0;
  const res = await sendCopilotMessage({ message: 'Harmonise ma mélodie en melody chords', messages: [], context });
  // 12/11 : deux corrections au plus (le refus nomme toutes les erreurs), d'où trois appels.
  check('« Harmonise ma mélodie » avec un modèle connecté : le modèle décide (deux corrections au plus), aucun repli local',
    res.ok && calls === 3 && !res.toolResult?.example && res.toolResult?.generation?.engine === 'model' && res.toolResult.generation.rejected === true
    && res.toolResult.originalTake?.events?.length > 0 && /Ta prise est conservée/.test(res.content), `${res.toolResult?.example?.kind} calls=${calls} ${res.content}`);
  calls = 0;
  body = null;
  const both = await sendCopilotMessage({ message: 'Joue-moi ma mélodie en melody chords', messages: [], context });
  // Avant : rejeu de la prise (3c13d1a), puis refus « version melody chords » (lu comme un style).
  check('« Joue-moi ma mélodie en melody chords » : des accords demandés au modèle, pas la relecture ni un refus de style',
    both.toolResult?.example?.kind !== 'playing' && !both.toolResult?.styleCapability && both.toolResult?.generation?.engine === 'model' && calls >= 1, `${both.toolResult?.example?.kind} calls=${calls} ${both.content}`);
  const progression = await sendCopilotMessage({ message: 'Explique-moi l\'harmonisation de Dm7 G7 Cmaj7 avec un exemple', messages: [], context });
  check('« L\'harmonisation de Dm7 G7 Cmaj7 » en session : l\'exemple de la progression, pas sa mélodie', progression.toolResult?.example && progression.toolResult.example.kind !== 'melody-chords', progression.toolResult?.example?.kind);
  global.fetch = originalFetch;
}

// [Claude] — 2026-10-04 — Narcisse : « on peut retrouver dans les réponses de Copilot ce
// genre de message : suggest_actions(actions=[{label: "Détaille les accords", message: "Plus de
// détails"}, {label: "Rejoue le passage", message: "Rejoue ce passage"}]) ».
const NARCISSE_TEXT = 'À 0:38, il pose un Ab9 : la 9e (Si♭) au-dessus.\n\nsuggest_actions(actions=[{label: "Détaille les accords", message: "Plus de détails"}, {label: "Rejoue le passage", message: "Rejoue ce passage"}])';
const messagesOf = (calls) => calls.flatMap((c) => JSON.parse(c.function.arguments).actions.map((a) => a.message));
function testTextToolCalls() {
  console.log('\n📋 Appels d\'outil écrits en texte');
  const own = extractTextToolCalls(NARCISSE_TEXT);
  check('Sa phrase : le texte reste, l\'appel part', own.content === 'À 0:38, il pose un Ab9 : la 9e (Si♭) au-dessus.', JSON.stringify(own.content));
  check('… et devient un vrai appel suggest_actions (ses deux messages)', own.calls.length === 1 && own.calls[0].function.name === 'suggest_actions' && messagesOf(own.calls).join(' | ') === 'Plus de détails | Rejoue ce passage');
  const forms = [
    ['Entre accents graves, après un intitulé', 'Voici l\'idée.\n\nSuggestions : `suggest_actions({"actions": [{"label": "Et en Fa ?", "message": "Et en Fa ?"}]})`', 'Voici l\'idée.'],
    ['Bloc <tool_call> en JSON', 'Texte.\n<tool_call>\n{"name": "suggest_actions", "arguments": {"actions": [{"label": "Et en Fa ?", "message": "Et en Fa ?"}]}}\n</tool_call>', 'Texte.'],
    ['functions.suggest_actions dans un bloc de code, guillemets simples', 'Texte.\n```python\nfunctions.suggest_actions(actions=[{\'label\': "Et en Fa ?", \'message\': \'Et en Fa ?\'}])\n```\nFin.', 'Texte.\n\nFin.'],
    ['Arguments JSON en chaîne', 'Texte.\n{"function": {"name": "suggest_actions", "arguments": "{\\"actions\\": [{\\"label\\": \\"Et en Fa ?\\", \\"message\\": \\"Et en Fa ?\\"}]}"}}', 'Texte.'],
    ['Mal fermé : jusqu\'au bout de la ligne', 'Texte.\nsuggest_actions(actions=[{label: "Et en Fa ?", message: "Et en Fa ?"}\nSuite.', 'Texte.\nSuite.'],
  ];
  for (const [name, input, want] of forms) {
    const r = extractTextToolCalls(input);
    check(`${name} : texte propre, suggestion gardée`, r.content === want && messagesOf(r.calls).join() === 'Et en Fa ?', `${JSON.stringify(r.content)} ${JSON.stringify(r.calls)}`);
  }
  const other = extractTextToolCalls('Je te propose play_progression(chords=["Dm7", "G7", "Cmaj7"]) pour l\'entendre.');
  check('Un autre outil écrit en texte est retiré, sans être exécuté', other.content === 'Je te propose pour l\'entendre.' && other.calls.length === 0, JSON.stringify(other));
  const phrase = extractTextToolCalls('Écoute l\'exemple ci-dessous suggest_actions(actions=[{label: "A", message: "B"}])');
  check('La phrase de la ligne de l\'appel reste', phrase.content === 'Écoute l\'exemple ci-dessous');
  const plain = 'Le 2-5-1 (Dm7 → G7 → Cmaj7) : la 7e de Dm7 (Do) descend sur la tierce de G7 {Si}.';
  check('Un texte sans appel reste tel quel', extractTextToolCalls(plain).content === plain && extractTextToolCalls(plain).calls.length === 0);
}

async function testTextToolCallsInSend() {
  const originalFetch = global.fetch;
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  let reply = { role: 'assistant', content: NARCISSE_TEXT };
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: reply }] }) });
  const res = await sendCopilotMessage({ message: 'Que se passe-t-il à 0:38 ?', messages: [], context: null });
  check('Réponse affichée sans l\'appel écrit en texte', res.ok && !/suggest_actions/.test(res.content) && res.content.startsWith('À 0:38, il pose un Ab9'), res.content);
  check('… ses suggestions deviennent des boutons (le message envoyé)', (res.suggestedActions || []).map((a) => a.message).join(' | ') === 'Plus de détails | Rejoue ce passage', JSON.stringify(res.suggestedActions));
  // Le modèle a AUSSI appelé l'outil : pas de doublon, l'appel écrit est seulement retiré.
  reply = {
    role: 'assistant',
    content: NARCISSE_TEXT,
    tool_calls: [{ id: 'c1', type: 'function', function: { name: 'suggest_actions', arguments: JSON.stringify({ actions: [{ label: 'Et en Fa ?', message: 'Et en Fa ?' }] }) } }],
  };
  const both = await sendCopilotMessage({ message: 'Que se passe-t-il à 0:38 ?', messages: [], context: null });
  check('Appel fait ET écrit : seul l\'appel fait compte, le texte est propre', !/suggest_actions/.test(both.content) && (both.suggestedActions || []).map((a) => a.message).join(' | ') === 'Et en Fa ?', JSON.stringify(both.suggestedActions));
  // Modèle sans outils (erreur 400 avec outils) : les suggestions écrites deviennent des boutons.
  let n = 0;
  global.fetch = async () => {
    n += 1;
    if (n === 1) return { ok: false, status: 400, text: async () => 'tools are not supported', json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: 'assistant', content: NARCISSE_TEXT } }] }) };
  };
  const bare = await sendCopilotMessage({ message: 'Que se passe-t-il à 0:38 ?', messages: [], context: null });
  check('Sans outils : texte propre, et les suggestions écrites deviennent des boutons', bare.ok && !/suggest_actions/.test(bare.content) && (bare.suggestedActions || []).map((a) => a.message).join(' | ') === 'Plus de détails | Rejoue ce passage', `${n} ${JSON.stringify(bare.suggestedActions)} ${bare.content}`);
  global.fetch = originalFetch;
}

// [Claude] — 2026-09-26 — Narcisse : « on ne peut plus converser avec l'IA, la case ne
// réagit plus ». Un service d'IA qui ne répond pas ne bloque plus le Copilote.
async function testVideoRegressions() {
  const originalFetch = global.fetch;
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'test' }) };
  try {
    const bodies = [];
    global.fetch = async (_, options) => {
      bodies.push(JSON.parse(options.body));
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Une réponse concrète.' } }] }) };
    };
    await sendCopilotMessage({ message: 'Comment utiliser la pentatonique mineure de Eb ?', messages: [
      { role: 'assistant', content: '', isTyping: true },
      { role: 'assistant', content: 'Ancienne erreur réseau', isError: true },
      { role: 'user', content: 'Comment utiliser la pentatonique mineure de Eb ?', timestamp: 'maintenant' },
    ] });
    const payload = bodies[0].messages;
    check('Question actuelle transmise exactement une fois', payload.filter((m) => m.role === 'user').length === 1);
    check('Indicateurs de frappe et erreurs absents du contexte réseau', !payload.some((m) => !m.content.trim() || m.content.includes('Ancienne erreur réseau')));
    const wrapped = extractTextToolCalls('Réponse musicale.\n[Suggest_actions{"actions":["Joue la gamme de Mib", "Compare les gammes"]}]');
    check('Ollama : les commandes entre crochets disparaissent du texte', wrapped.content === 'Réponse musicale.');
    const actions = executeToolCalls(wrapped.calls).suggestions;
    check('Ollama : les questions en texte deviennent de vrais boutons', actions.length === 2 && actions[0].message === 'Joue la gamme de Mib');
    const jsonBlock = extractTextToolCalls('Explication.\n\n---\nSuggestions\n```json\n{"actions":["Et en Fa ?","Joue cette gamme"]}\n```');
    check('Ollama : bloc JSON de suggestions retiré, titre compris', jsonBlock.content === 'Explication.', jsonBlock.content);
    check('Ollama : suggestions du bloc JSON converties en boutons', executeToolCalls(jsonBlock.calls).suggestions.length === 2);
    const followup = extractTextToolCalls('Explication.\n\n---\n*Suggestions de suivi*\n[Suggest_actions{"actions":["Et en Fa ?"]}]');
    check('Ollama : titre de suivi inutile retiré après conversion en boutons', followup.content === 'Explication.');

    const before = bodies.length;
    const heard = await sendCopilotMessage({ message: 'joue moi cette gamme', messages: [
      { role: 'user', content: "c'est quoi la gamme pentatonique mineur de Eb ?" },
      { role: 'assistant', content: 'La gamme pentatonique mineure de Mib : Mib, Solb, Lab, Sib, Réb.' },
    ] });
    check('Vidéo : cette gamme donne un vrai exemple de gamme, sans appel API supplémentaire', heard.ok && heard.toolResult?.example?.kind === 'scale' && bodies.length === before);
    check('Vidéo : les cinq notes de Mib sont jouées, pas une seule note', new Set(heard.toolResult.played.map((n) => n.midi % 12)).size === 5 && heard.toolResult.played.length === 11);
    check('Vidéo : aucune erreur de lick/accord dans la réponse', !/pas trouvé|impossible|autre accord/i.test(heard.content));

    let calls = 0;
    global.fetch = async () => {
      calls++;
      const message = calls === 1 ? { content: null, tool_calls: [{ function: { name: 'suggest_actions', arguments: JSON.stringify({ actions: [{ label: 'Rejoue ce passage', message: 'Rejoue ce passage' }] }) } }] } : { content: 'Les notes du passage sont décrites ici.' };
      return { ok: true, json: async () => ({ choices: [{ message }] }) };
    };
    const completed = await sendCopilotMessage({ message: "Qu'en penses-tu ?", messages: [], review: true });
    check('Réponse limitée aux suggestions : une seule relance obtient le texte', completed.ok && calls === 2 && completed.content.includes('notes du passage'));
    check('Les suggestions de la première réponse sont conservées', completed.suggestedActions?.[0]?.message === 'Rejoue ce passage');
    calls = 0;
    global.fetch = async () => { calls++; return { ok: true, json: async () => ({ choices: [{ message: { content: '  ' } }] }) }; };
    const empty = await sendCopilotMessage({ message: "Qu'en penses-tu ?", messages: [], review: true });
    check('Deux réponses vides donnent une erreur explicite, pas une réussite vide', !empty.ok && empty.error === 'AI_EMPTY_RESPONSE' && calls === 2);
  } finally { global.fetch = originalFetch; }
}

async function testTimeout() {
  const originalFetch = global.fetch;
  global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'fake-key', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', monthlyCap: 50 }) };
  setCopilotTimeout(60);
  // Navigateur : la requête est interrompue au bout du délai.
  global.fetch = (url, options) => new Promise((resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })));
  });
  let t0 = Date.now();
  const aborted = await sendCopilotMessage({ message: 'Bonjour', messages: [], context: null });
  check('Service d\'IA muet (navigateur) : « AI_TIMEOUT » au bout du délai, sans attendre sans fin', aborted.ok === false && aborted.error === 'AI_TIMEOUT' && Date.now() - t0 < 2000, `${JSON.stringify(aborted)} en ${Date.now() - t0} ms`);
  // Une requête qui ne répond jamais et ignore l'interruption : le délai s'applique quand même.
  global.fetch = () => new Promise(() => {});
  t0 = Date.now();
  const stuck = await sendCopilotMessage({ message: 'Bonjour', messages: [], context: null });
  check('Requête qui ne rend jamais la main : « AI_TIMEOUT » quand même', stuck.ok === false && stuck.error === 'AI_TIMEOUT' && Date.now() - t0 < 2000, JSON.stringify(stuck));
  // Electron : le processus principal applique le délai reçu et le signale.
  let received = null;
  global.window.electronAPI = { ai: { chatCompletion: async (baseUrl, apiKey, body, timeoutMs) => { received = timeoutMs; throw new Error(`Request timeout after ${timeoutMs}ms`); } } };
  const electron = await sendCopilotMessage({ message: 'Bonjour', messages: [], context: null });
  check('Electron : le délai restant est transmis, son dépassement donne « AI_TIMEOUT »', received > 0 && received <= 60 && electron.error === 'AI_TIMEOUT', `${received} ${JSON.stringify(electron)}`);
  delete global.window.electronAPI;
  setCopilotTimeout(90000);
  global.fetch = originalFetch;
}

async function testPersonalPlayingGuard() {
  const originalFetch = global.fetch;
  const context = { type: 'autonomous', playing: { passage: { events: [
    { type: 'note_on', note: 60, velocity: .7, channel: 0, time: 0 },
    { type: 'note_off', note: 60, velocity: 0, channel: 0, time: 2 },
  ], duration: 2 } } };
  // Les consignes complètes (ce test héritait du fournisseur du test précédent).
  global.localStorage.store = FULL_PROMPT_CONFIG();
  let calls = 0;
  let system = '';
  global.fetch = async (_url, init) => {
    calls += 1;
    system = JSON.parse(init.body).messages[0].content;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: {
      role: 'assistant', content: 'Voici une démonstration.', tool_calls: [
        { id: 'wrong', type: 'function', function: { name: 'play_progression', arguments: JSON.stringify({ chords: ['C', 'F', 'G'] }) } },
      ],
    } }] }) };
  };
  try {
    const neutral = await sendCopilotMessage({ message: 'Qu’en penses-tu de ce que je viens de jouer ?', messages: [], context, review: true });
    check('Prise sans objectif : aucun appel IA ni bilan inventé', calls === 0 && /intention/.test(neutral.content) && !neutral.toolResult.example);
    const guarded = await sendCopilotMessage({ message: 'Ajoute une appoggiature à mon jeu', messages: [], context, review: true });
    check('Une démonstration générique ne remplace jamais une transformation personnelle', calls === 1 && !guarded.toolResult.example && /vérifiable/.test(guarded.content));
    // Adapté le 11/11 : 50fad60 (06/11) a réécrit cette consigne (« sans juger », « une seule piste
    // de travail », « aucune liste de diagnostics ») ; même exigence, nouveaux mots.
    check('Consignes simples : aucune liste de compliments/corrections imposée', /sans juger/i.test(system) && /une seule piste de travail/i.test(system) && /aucune liste de diagnostics/i.test(system) && !/Commence par un ou deux points qui marchent/.test(system));
    const replayed = await sendCopilotMessage({ message: 'Rejoue mon jeu', messages: [], context });
    check('Même si le modèle appelle un autre outil, le rejeu garde les notes de la prise', replayed.toolResult.example?.events.filter((e) => e.type === 'noteOn').every((e) => e.note === 60));
  } finally { global.fetch = originalFetch; }
}

async function testResponseRecoveryAndPlans() {
  const originalFetch = global.fetch;
  const response = (message, finish_reason = 'stop', usage = {}) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message, finish_reason }], usage }) });
  const setup = (url = 'https://api.example.test/v1') => {
    global.localStorage.store = { 'piano-jazz-ai-config': JSON.stringify({ apiKey: 'never-log-this-key', baseUrl: url, model: 'same-model', monthlyCap: 50 }) };
  };
  try {
    setup();
    global.fetch = async () => response({ content: [{ type: 'reasoning', text: 'private-reasoning' }, { type: 'text', text: 'Essaie une couleur supplémentaire.' }], reasoning_content: 'private-reasoning' });
    const array = await sendCopilotMessage({ message: 'Comment varier mon accompagnement ?', messages: [] });
    check('Texte par blocs : rendu lisible, aucun raisonnement exposé', array.ok && array.content === 'Essaie une couleur supplémentaire.' && !array.content.includes('private'));

    let bodies = [];
    global.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return bodies.length === 1 ? response({ content: '', reasoning_content: 'private-reasoning' }, 'length', { completion_tokens: 1200, completion_tokens_details: { reasoning_tokens: 1200 } })
        : response({ content: 'Ajoute une couleur à un endroit de ta phrase.' });
    };
    const recovered = await sendCopilotMessage({ message: 'Comment varier mon accompagnement ?', messages: [] });
    check('Réponse interrompue : une seule relance avec davantage de place', recovered.ok && bodies.length === 2 && bodies[0].max_completion_tokens === 1200 && bodies[1].max_completion_tokens === 4800);
    check('La récupération garde le modèle et demande seulement du texte', bodies.every((b) => b.model === 'same-model') && !bodies[1].tools);

    global.fetch = async () => response({ content: '', reasoning_content: 'private-reasoning' }, 'length', { completion_tokens: 4800, completion_tokens_details: { reasoning_tokens: 4800 } });
    const limited = await sendCopilotMessage({ message: 'Comment varier mon accompagnement ?', messages: [] });
    check('Interruption persistante : cause distinguée d’une réponse vide', !limited.ok && limited.error === 'AI_OUTPUT_LIMIT' && limited.diagnostics?.finishReason === 'length');
    check('Les diagnostics ne contiennent ni clé ni raisonnement', !JSON.stringify(limited).includes('never-log') && !JSON.stringify(limited).includes('private-reasoning'));

    let count = 0;
    global.fetch = async () => ++count === 1 ? { ok: true, json: async () => ({ choices: [] }) } : response({ content: 'Reprenons avec une idée simple.' });
    const malformed = await sendCopilotMessage({ message: 'Comment varier mon accompagnement ?', messages: [] });
    check('Une réponse sans message peut être récupérée sans bulle vide', malformed.ok && count === 2 && malformed.content.includes('Reprenons'));

    count = 0;
    global.fetch = async () => {
      count++;
      return count === 1 ? response({ content: 'Voici un **Cmaj7**.', tool_calls: [65, 68, 72].map((midi, i) => ({ function: { name: 'play_note', arguments: JSON.stringify({ midi, impliedChordName: 'Cmaj7', startOffsetMs: i * 80, durationMs: 500 }) } })) }) : response({ content: '' });
    };
    const validated = await sendCopilotMessage({ message: 'Joue-moi un Cmaj7', messages: [] });
    check('Une relance de validation vide ne détruit pas l’explication et sa correction', validated.ok && validated.content.includes('Précision') && validated.toolResult.played.length === 3 && count === 2);

    setup('https://ollama.com/v1'); bodies = [];
    global.fetch = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) return { ok: false, status: 400, text: async () => 'unsupported parameter' };
      return bodies.length === 2 ? response({ content: '' }, 'length') : response({ content: 'Voici une réponse complète.' });
    };
    const compatible = await sendCopilotMessage({ message: 'Comment varier mon accompagnement ?', messages: [] });
    check('Le repli compatible conserve max_tokens dans la récupération', compatible.ok && bodies.length === 3 && bodies[1].max_tokens === 1200 + 4000 && bodies[2].max_tokens === 4800 + 4000 && !bodies[2].max_completion_tokens); // 12/11 : + 4 000 pour le raisonnement (Ollama)

    const fs = await import('node:fs');
    const take = JSON.parse(fs.readFileSync(new URL('./fixtures/copilot-arpeggiated-take.json', import.meta.url)));
    const context = { playing: { passage: take } };
    let calls = 0;
    global.fetch = async () => { calls++; throw new Error('Aucun appel nécessaire pour ce plan'); };
    // Adapté le 11/11 : depuis 84d008c (ADR-071), le moteur local est un mode explicite
    // (generationMode « local ») ; avec un modèle connecté, la même demande va au modèle.
    const first = await sendCopilotMessage({ message: 'Ajoute des mouvements ou des accords enrichis à ma progression et fais-moi une démonstration', context, messages: [], generationMode: 'local' });
    const next = await sendCopilotMessage({ message: "c'est tout ? tu peut rien ajouter de plus ?", context, messages: [{ role: 'assistant', content: first.content, toolResult: first.toolResult }], generationMode: 'local' });
    const shown = new Set((first.toolResult.variants || []).map(v => JSON.stringify(v.example.events)));
    check('Progression réelle : intentions personnelles, relance distincte et aucun appel fournisseur', first.ok && next.ok && calls === 0
      && first.toolResult.phraseHarmony && first.toolResult.variants?.length > 0 && first.toolResult.originalTake === take
      && next.toolResult.phraseHarmony && (next.toolResult.variants || []).every(v => !shown.has(JSON.stringify(v.example.events))));
    check('Mode local : annoncé comme tel, jamais présenté comme le choix du modèle', first.toolResult.generation?.engine === 'local' && /moteur local/.test(first.content));
    const online = await sendCopilotMessage({ message: 'Ajoute des mouvements ou des accords enrichis à ma progression et fais-moi une démonstration', context, messages: [] });
    check('Modèle connecté : la même demande part au modèle ; son échec ne devient pas une recette locale',
      calls > 0 && !online.toolResult?.variants?.length && !online.toolResult?.example && online.toolResult?.originalTake === take, `calls=${calls} ok=${online.ok} ${online.error || online.content}`);
  } finally { global.fetch = originalFetch; }
}

async function runTests() {
  testToolCalls();
  await testNoKey();
  await test401();
  await testRequestBodySchemaAndTokens();
  await testMessagesSanitizedBeforeApiCall();
  await testAutonomousModeNoPhantomContext();
  await testRetryWhenDemoAnnouncedButNoToolCalls();
  await testRetryFailsAgainAddsNotice();
  await testNoRetryWhenToolCallsPlayImmediately();
  await testNoRetryWithoutAnnouncement();
  await testCorrectsAnnouncedChordMismatchOnRetry();
  await testChordMismatchFallbackOnNetworkFailure();
  await testDemoRetryThenChordFallbackNoThirdCall();
  await testCorrectAnnouncedChordNotCorrected();
  await testNoChordCorrectionWhenNoMetadata();
  await testRetry31KeepsOriginalTextEvenIfRetryHasDifferentText();
  await testCorrectsAnnouncedDegreeMismatchOnRetry();
  await testDegreeMismatchFallbackOnNetworkFailure();
  await testDegreeRetryAfterChordRetryNoThirdCallButNoDoubleFallback();
  await testCorrectDegreeNotCorrected();
  await testVoicingDescriptionMismatchRootlessTriggersRetry();
  await testVoicingDescriptionDrop2CoherentNoRetry();
  await testFallbackWithoutToolsOn400();
  await testParsePlayNoteFromText();
  await testExplanationGetsExampleCard();
  await testNoUnaskedExample();
  await testSessionFindingsInPrompt();
  await testCollapsedKeyboardKeepsExplanation();
  testMetadataOnPlayedNotes();
  testToolParsing();
  testSequenceScheduling();
  testKeyboardCollapsed();
  testNoKeyboardLabels();
  testTutorialPassageTool();
  testSpeechAndReplay();
  await testTutorialContextInPrompt();
  await testTutorialStructureInPrompt();
  testApplyTutorialPassageTool();
  testTutorialRouting();
  await testTutorialApplyInSend();
  testExerciseTool();
  await testExerciseContextInPrompt();
  testMyPlayingTool();
  testMyPlayingRequest();
  await testMyPlayingInSend();
  testMelodyChordsTool();
  testMelodyChordsRequest();
  await testMelodyChordsInSend();
  await testVideoRegressions();
  await testTimeout();
  testWantsToHear();
  testTextToolCalls();
  await testTextToolCallsInSend();
  await testPersonalPlayingGuard();
  await testResponseRecoveryAndPlans();

  console.log(`\n=== Résultat : ${passed}/${passed + failed} tests passés ===`);
  process.exit(failed === 0 ? 0 : 1);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
