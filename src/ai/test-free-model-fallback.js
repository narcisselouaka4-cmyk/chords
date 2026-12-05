// [Claude] — 2026-12-05 — Crédit refusé : quel modèle gratuit proposer parmi les clés enregistrées.
import assert from 'node:assert/strict';

const store = {};
globalThis.window = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
const { freeModelFallback } = await import('./openai-config.js');
const KEYS = 'piano-jazz-ai-keys';
const set = (active, keys) => {
  store['piano-jazz-ai-config'] = JSON.stringify(active);
  store[KEYS] = JSON.stringify(keys);
};
const router = { id: 'k-or', label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'x', models: ['anthropic/claude-haiku-5.5', 'openai/gpt-oss-120b'] };
const groq = { id: 'k-groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'x', models: ['openai/gpt-oss-120b'] };

set({ baseUrl: router.baseUrl, model: 'anthropic/claude-haiku-5.5', apiKey: 'x' }, [router, groq]);
assert.deepEqual(freeModelFallback(), { id: 'k-groq', label: 'Groq', model: 'openai/gpt-oss-120b' });
console.log('✓ OpenRouter payant refusé, Groq enregistré : Groq est proposé');

set({ baseUrl: router.baseUrl, model: 'anthropic/claude-haiku-5.5', apiKey: 'x' }, [router]);
assert.equal(freeModelFallback().model, 'openai/gpt-oss-120b:free');
console.log('✓ Sans Groq : le modèle « :free » d\'OpenRouter est proposé');

set({ baseUrl: groq.baseUrl, model: 'openai/gpt-oss-120b', apiKey: 'x' }, [groq]);
assert.equal(freeModelFallback(), null);
console.log('✓ Déjà sur le seul modèle gratuit : rien à proposer');
