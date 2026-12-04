import assert from 'node:assert/strict';
import {
  clearProfile, forgetAutoItem, loadProfile, memoryPrint, PROFILE_CHOICES, PROFILE_FILE, profileForPrompt,
  saveProfileText, setAutoEnabled, setPref,
} from './copilot-profile.js';
import { proposeAutoMemory, saveAutoMemory } from './auto-memory.js';

const dir = '/fixture/PianoJazzChords/PedagogieCopilot';
const file = `${dir}/${PROFILE_FILE}`;
const legacyPath = `${dir}/memories.json`;
const store = new Map();
const events = [];
let race;
globalThis.CustomEvent = class { constructor(type, { detail }) { Object.assign(this, { type, detail }); } };
globalThis.document = { dispatchEvent: (event) => events.push(event) };
globalThis.window = { electronAPI: { files: {
  homeDir: async () => '/fixture',
  ensureDir: async () => true,
  readFile: async (path) => store.get(path) ?? null,
  writeFile: async (path, data) => {
    store.set(path, typeof data === 'string' ? data : JSON.stringify(data));
    if (path === file && race) {
      const hook = race;
      race = null;
      hook();
    }
  },
} } };

const read = async () => {
  const result = await loadProfile();
  assert.ok(result.ok, result.error);
  return result.profile;
};
const defaults = await read();
assert.deepEqual(defaults, {
  version: 1, text: '', prefs: { level: null, styles: [], notation: 'latin', length: 'normale', tone: 'pedagogue', language: 'fr' },
  auto: { enabled: true, items: [] }, forgotten: [],
});
assert.equal(events[0].type, 'copilot-profile-change');
assert.deepEqual(events[0].detail.profile, defaults);
for (const [key, choices] of Object.entries(PROFILE_CHOICES)) {
  if (key === 'styles') continue;
  for (const value of Object.keys(choices)) {
    assert.ok((await setPref(key, value)).ok);
    assert.equal((await read()).prefs[key], value);
  }
}
assert.ok((await setPref('level', null)).ok);
assert.equal((await read()).prefs.level, null);
assert.ok((await setPref('styles', [...Object.keys(PROFILE_CHOICES.styles), 'jazz', 'invalide'])).ok);
assert.deepEqual((await read()).prefs.styles, Object.keys(PROFILE_CHOICES.styles));
assert.ok(!(await setPref('__proto__', 'x')).ok);
assert.ok(!(await setPref('language', 'es')).ok);
assert.ok((await saveProfileText('é'.repeat(2000))).ok);
assert.ok(!(await saveProfileText('a'.repeat(2001))).ok);
assert.equal((await read()).text, 'é'.repeat(2000));

await Promise.all([saveProfileText('Je travaille mes cadences.'), setPref('level', 'intermediaire'), setPref('language', 'en')]);
race = () => {
  const external = JSON.parse(store.get(file));
  external.text = 'Je travaille à deux mains.';
  external.prefs.notation = 'latin';
  store.set(file, JSON.stringify(external));
};
assert.ok((await setPref('notation', 'anglais')).ok);
await setPref('length', 'courte');
let prompt = profileForPrompt(await read());
assert.match(prompt, /Langue des réponses : anglais \(en\)/);
assert.match(prompt, /notation anglaise \(C, D, E ; Dm7, G7, Cmaj7\)/);
assert.match(prompt, /Réponse courte par défaut.*Développe/);
assert.match(prompt, /Intermédiaire.*prime sur l’estimation/);
assert.match(prompt, /autres styles/);
assert.match(prompt, /Je travaille à deux mains/);
await setPref('notation', 'degres');
prompt = profileForPrompt(await read());
assert.match(prompt, /degrés chiffrés.*avec la tonalité et la qualité des accords/);
assert.match(profileForPrompt(defaults), /français \(fr\).*\n.*notation latine/);
assert.doesNotMatch(profileForPrompt(defaults), /Niveau choisi/);

store.clear();
const legacy = JSON.stringify({
  version: 1,
  entries: [
    { id: 'm1', text: 'Je suis débutante au piano.' },
    { id: 'm2', text: 'Je prépare les cadences.', reference: { variants: [{ title: 'Cadence' }] } },
    { id: 'm3', text: 'Ancien souvenir', supersededBy: 'm2' },
    { id: 'old', text: 'Joue du blues.', origin: 'auto', kind: 'repertoire', quote: 'Je joue du blues.', updatedAt: '2026-10-04' },
    { id: 'duplicate', text: 'Joue du blues', origin: 'auto', kind: 'repertoire', quote: 'Je joue du blues.', updatedAt: '2026-10-05' },
    { id: 'new', text: 'Joue du jazz.', origin: 'auto', kind: 'repertoire', quote: 'Je joue du jazz.', updatedAt: '2026-10-06' },
    { id: 'removed', text: 'Je joue du pop-rock.', origin: 'auto', updatedAt: '2026-10-01' },
  ],
  forgotten: [{ print: memoryPrint('Je joue du pop-rock.'), forgottenAt: '2026-10-02' }],
});
store.set(legacyPath, legacy);
let profile = await read();
assert.equal(profile.prefs.level, 'debutant');
assert.equal(profile.text, 'Je suis débutante au piano.\nJe prépare les cadences.');
assert.deepEqual(profile.auto.items.map((item) => item.id), ['new', 'duplicate']);
assert.equal(profile.forgotten.length, 1);
assert.equal(store.get(legacyPath), legacy);
await saveProfileText('Je joue aussi dans un groupe.');
assert.equal((await read()).text, 'Je joue aussi dans un groupe.');
assert.equal(store.get(legacyPath), legacy);

store.delete(file);
store.set(legacyPath, JSON.stringify({ version: 1, entries: [{ id: 'a', text: 'Débutant' }, { id: 'b', text: 'Avancé' }] }));
assert.equal((await read()).prefs.level, null);

function proposed(text, days, kind = 'objectif', replaces) {
  const timestamp = new Date(Date.UTC(2026, 10, days)).toISOString();
  return proposeAutoMemory({ text, quote: text, kind, scope: 'durable', ...(replaces ? { replaces } : {}) },
    { messages: [{ role: 'user', content: text, timestamp }] });
}
await saveAutoMemory(proposed('Je joue sur un 88 touches.', 1, 'materiel'));
await saveAutoMemory(proposed('Je joue sur un 61 touches.', 3, 'materiel'));
await saveAutoMemory(proposed('Je joue sur un 73 touches.', 2, 'materiel'));
await saveAutoMemory(proposed('Je joue sur un 61 touches', 4, 'materiel'));
profile = await read();
assert.equal(profile.auto.items.length, 1);
assert.match(profile.auto.items[0].text, /61 touches/);
for (let i = 0; i < 25; i += 1) {
  assert.ok((await saveAutoMemory(proposed(`Je veux apprendre le morceau numéro ${i}.`, i + 5))).ok);
}
profile = await read();
assert.equal(profile.auto.items.length, 20);
assert.match(profile.auto.items[0].text, /numéro 24/);
assert.match(profile.auto.items.at(-1).text, /numéro 5/);
await setAutoEnabled(false);
assert.ok(!(await saveAutoMemory(proposed('Je veux apprendre Générique.', 30))).ok);
assert.deepEqual((await read()).auto.items, profile.auto.items);
await setAutoEnabled(true);
assert.ok((await forgetAutoItem(profile.auto.items[0].id)).ok);
assert.ok(!(await saveAutoMemory(proposed('Je veux apprendre le morceau numéro 24.', 29))).ok);
await setPref('tone', 'encourageant');
await setAutoEnabled(false);
const cleared = await clearProfile();
assert.equal(cleared.profile.text, '');
assert.deepEqual(cleared.profile.prefs, defaults.prefs);
assert.equal(cleared.profile.auto.enabled, true);
assert.deepEqual(cleared.profile.auto.items, []);
assert.equal((await read()).auto.items.length, 0);

const fakeFiles = globalThis.window.electronAPI.files;
fakeFiles.readFile = async (path) => {
  if (!store.has(path)) throw Object.assign(new Error('ENOENT : fichier absent'), { code: 'ENOENT' });
  return store.get(path);
};
store.set(file, '{"version": 1,');
const corrupt = await loadProfile();
assert.ok(!corrupt.ok && corrupt.corrupt);
assert.equal(corrupt.backup, `${file}.bak`);
assert.equal(store.get(file), '{"version": 1,');
assert.equal(store.get(`${file}.bak`), store.get(file));
assert.ok(!(await saveProfileText('Ne doit pas écraser le fichier')).ok);
assert.equal(store.get(file), '{"version": 1,');
console.log('Profil : défauts, choix, migration, limite, sauvegarde concurrente, tri automatique et consignes vérifiés.');
