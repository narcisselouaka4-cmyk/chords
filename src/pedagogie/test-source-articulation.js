// Raccords de phrase : proximité corroborée, vraies coupures et passage des
// tenues longues jusqu'au lecteur. node src/pedagogie/test-source-articulation.js
import assert from 'node:assert/strict';
import { sourcePhraseLinks } from './source-articulation.js';
import { reconcileWithSound } from './sound-reconcile.js';
import { cleanTeacherNotes } from './teacher-activity.js';
import { passageExample } from './teacher-notes.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log('✓', name); };
const note = (midi, start, end, extra = {}) => ({ midi, start, end, ...extra });
const c = note(60, 0, 0.195, { hand: 'rh' });
const d = note(62, 0.2, 0.395, { hand: 'rh' });
const e = note(64, 0.4, 0.595, { hand: 'rh' });
const heard = new Map([c, d, e].map((n) => [n, { midi: n.midi, start: n.start + 0.13, end: n.end + 0.13 }]));
check('Do → Ré → Mi : 8 ms de chevauchement sur les quasi-contacts corroborés', () => {
  const links = sourcePhraseLinks([c, d, e], heard);
  assert.equal(links.size, 2); assert.equal(links.get(c).end, 0.208); assert.equal(links.get(d).end, 0.408);
});
check('Ni attaques, hauteurs, nuances, ni entrées ne sont modifiées', () => {
  const original = JSON.stringify([c, d, e]); sourcePhraseLinks([c, d, e], heard);
  assert.equal(JSON.stringify([c, d, e]), original);
});
check('Un contact exact devient légèrement lié', () => {
  const contact = { ...c, end: d.start };
  assert.equal(sourcePhraseLinks([contact, d], new Map([[contact, heard.get(c)], [d, heard.get(d)]])).get(contact).end, 0.208);
});
check('Un chevauchement déjà suffisant reste intact', () => {
  const held = { ...c, end: 0.22 };
  assert.equal(sourcePhraseLinks([held, d], new Map([[held, heard.get(c)], [d, heard.get(d)]])).size, 0);
});
check('Une coupure visible franche interdit de prolonger une résonance audio', () => {
  const released = { ...c, end: 0.1 };
  assert.equal(sourcePhraseLinks([released, d], new Map([[released, heard.get(c)], [d, heard.get(d)]])).size, 0);
});
check('Une coupure audio franche reste détachée, même si l’image semble continue', () => {
  assert.equal(sourcePhraseLinks([c, d], new Map([[c, { ...heard.get(c), end: 0.27 }], [d, heard.get(d)]])).size, 0);
});
check('Une note sans lecture audio concordante ne reçoit pas de raccord', () => {
  assert.equal(sourcePhraseLinks([c, d], new Map([[c, heard.get(c)]])).size, 0);
  assert.equal(sourcePhraseLinks([c, d], new Map([[d, heard.get(d)]])).size, 0);
});
check('Une attaque non confirmée fait obstacle : on ne saute pas vers une autre plus loin', () => {
  const held = { ...c, end: 0.395 };
  assert.equal(sourcePhraseLinks([held, d, e], new Map([[held, { ...heard.get(c), end: 0.525 }], [e, heard.get(e)]])).size, 0);
});
check('Pas de liaison entre deux mains connues différentes', () => {
  const left = { ...c, hand: 'lh' };
  assert.equal(sourcePhraseLinks([left, d], new Map([[left, heard.get(c)], [d, heard.get(d)]])).size, 0);
});
check('Une voix continue malgré les notes de l’autre main', () => {
  const left = { ...c, hand: 'lh', end: 0.395 };
  const nextLeft = { ...e, hand: 'lh' };
  const links = sourcePhraseLinks([left, d, nextLeft], new Map([[left, { start: 0.13, end: 0.525 }], [d, heard.get(d)], [nextLeft, heard.get(e)]]));
  assert.equal(links.get(left).to, 0.4);
});
check('Dans les accords, le raccord suit la hauteur voisine', () => {
  const upper = { ...c, midi: 72 }; const nextUpper = { ...d, midi: 74 };
  const links = sourcePhraseLinks([c, upper, d, nextUpper], new Map([...heard, [upper, heard.get(c)], [nextUpper, heard.get(d)]]));
  assert.equal(links.get(c).midi, 62); assert.equal(links.get(upper).midi, 74);
});
check('Un saut de registre sans voix identifiable ne reçoit pas de liaison', () => {
  const high = { ...d, midi: 86 };
  assert.equal(sourcePhraseLinks([c, high], new Map([[c, heard.get(c)], [high, heard.get(d)]])).size, 0);
});
check('Une refrappe de la même touche ne devient jamais un chevauchement', () => {
  const repeated = { ...d, midi: 60 };
  assert.equal(sourcePhraseLinks([c, repeated], new Map([[c, heard.get(c)], [repeated, heard.get(d)]])).size, 0);
});
check('Une refrappe proche limite aussi la fin de la liaison vers une autre note', () => {
  const repeated = { ...e, midi: 60, start: 0.204, hand: 'lh' };
  const links = sourcePhraseLinks([c, d, repeated], heard);
  assert.equal(links.get(c).end, 0.203);
});
check('Un run réellement piqué garde ses respirations même très courtes', () => {
  const a = note(60, 0, 0.055); const b = note(62, 0.075, 0.13);
  assert.equal(sourcePhraseLinks([a, b], new Map([[a, { start: 0, end: 0.055 }], [b, { start: 0.075, end: 0.13 }]])).size, 0);
});
check('Un silence de plusieurs secondes n’est pas comblé', () => {
  const later = { ...d, start: 3, end: 3.2 };
  assert.equal(sourcePhraseLinks([c, later], new Map([[c, heard.get(c)], [later, { start: 3.13, end: 3.33 }]])).size, 0);
});
check('Un raccord ne rallonge jamais une note de plus de 40 ms', () => {
  const short = { ...c, end: 0.15, imageEnd: 0.195 };
  assert.equal(sourcePhraseLinks([short, d], new Map([[short, heard.get(c)], [d, heard.get(d)]])).size, 0);
});

// Do tenu jusqu'au Ré de la mesure suivante (4 secondes plus loin), puis du
// contexte pour établir l'horloge commune. Les deux sources montrent la tenue.
const image = [note(60, 0, 3.99, { hand: 'rh' }), note(62, 4, 4.4, { hand: 'rh' }),
  ...Array.from({ length: 8 }, (_, i) => note(65 + i, 8 + i, 8.2 + i, { hand: 'rh' }))];
const audio = image.map((n, i) => ({ midi: n.midi, onset: n.start + 0.13,
  offset: i === 0 ? 4.145 : n.end + 0.13, velocity: 82 - i }));
const options = { refineDurations: true, refineTiming: true, refineLinks: true };
const r = reconcileWithSound(image, audio, options);
check('La tenue de Do vue et entendue est confirmée, puis raccordée au Ré', () => {
  assert.equal(r.notes[0].durationConfirmed, true); assert.equal(r.notes[0].end, 4.008);
  assert.equal(r.notes[0].preLinkEnd, 3.99); assert.equal(r.report.phraseLinked, 1);
});
const cleaned = cleanTeacherNotes(r.notes, { source: 'image' });
const example = passageExample(cleaned, { start: 0, end: 5, pedals: [] });
check('La tenue corroborée traverse nettoyage et lecteur sans coupure à 2,5 ou 4 s', () => {
  assert.equal(cleaned[0].end, 4.008);
  assert.equal(example.events.find((n) => n.type === 'noteOff' && n.note === 60).time, 4.008);
  assert.equal(example.events.find((n) => n.type === 'noteOn' && n.note === 62).time, 4);
});
check('Le raccord ne change ni les attaques ni les nuances et n’ajoute aucune pédale', () => {
  assert.equal(example.events.find((n) => n.type === 'noteOn' && n.note === 60).velocity, 82 / 127);
  assert.equal(example.events.filter((n) => n.type === 'noteOn').length, 2);
  assert.ok(!example.events.some((n) => n.type === 'sustain'));
});
check('Une longue résonance sans tenue visible reste une note relâchée', () => {
  const released = reconcileWithSound([{ ...image[0], end: 0.1 }, ...image.slice(1)], audio, options);
  assert.ok(!released.notes[0].durationConfirmed); assert.equal(released.notes[0].end, 0.1);
  assert.equal(released.report.phraseLinked, 0);
});
check('Sans recoupement des liaisons, aucune marge d’articulation n’est ajoutée', () => {
  const disabled = reconcileWithSound(image, audio, { ...options, refineLinks: false });
  assert.equal(disabled.notes[0].end, 3.99); assert.equal(disabled.report.phraseLinked, 0);
});
check('Les raccords peuvent être activés sans retoucher attaques ni nuances', () => {
  const onlyLinks = reconcileWithSound(image, audio, { refineLinks: true, refineVelocities: false });
  assert.equal(onlyLinks.report.phraseLinked, 1);
  assert.ok(onlyLinks.notes.every((n, i) => n.start === image[i].start && n.velocity === undefined));
});
check('Des horloges instables empêchent également les raccords de phrase', () => {
  const unstable = audio.map((n, i) => {
    const onset = image[i].start + (i % 2 ? 0.2 : -0.2);
    return { ...n, onset, offset: onset + image[i].end - image[i].start };
  });
  assert.equal(reconcileWithSound(image, unstable, options).report.phraseLinked, 0);
});
check('Les plafonds de sécurité restent pour les tenues incertaines', () => {
  const raw = cleanTeacherNotes(image, { source: 'image' });
  const ex = passageExample(raw, { start: 0, end: 5, pedals: [] });
  assert.equal(ex.events.find((n) => n.type === 'noteOff' && n.note === 60).time, 2.5);
});
console.log(`\n${passed}/${passed} contrôles d’articulation passent`);
