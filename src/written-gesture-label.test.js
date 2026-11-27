// Contrôles de written-gesture-label.js : accords ou liens, jamais une liste de notes.
import assert from 'node:assert/strict';
import { writtenGestureLabel, intervalName } from './written-gesture-label.js';

const NAMES = ['Do', 'Do♯', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const name = (n) => NAMES[n % 12];
const chord = (notes) => (notes.length >= 3 && notes.some((n) => n % 12 === 7) ? 'Cm7' : null);

assert.equal(intervalName(7), 'quinte');
assert.equal(intervalName(16), 'dixième majeure');
assert.equal(intervalName(24), 'double octave');
assert.equal(intervalName(31), 'douzième', 'au-delà de deux octaves, ramené d’une octave');
assert.equal(writtenGestureLabel([53], { name }), 'Fa', 'une note seule, sans nom complet fourni');
assert.equal(writtenGestureLabel([53], { name, fullName: (n) => `${name(n)}${Math.floor(n / 12) - 1}` }), 'Fa3', 'une note seule : avec son numéro');
assert.equal(writtenGestureLabel([48, 60], { name }), 'Do · octave', 'note doublée');
assert.equal(writtenGestureLabel([48, 72], { name }), 'Do · double octave');
assert.equal(writtenGestureLabel([53, 69], { name }), 'Fa · dixième majeure', 'le lien, pas « F3 A4 »');
assert.equal(writtenGestureLabel([52, 55], { name }), 'Mi · tierce mineure');
assert.equal(writtenGestureLabel([63, 65], { name }), 'Mi♭ · seconde majeure');
assert.equal(writtenGestureLabel([53, 60, 65], { name }), 'Fa · quinte', 'fondamentale doublée + quinte');
assert.equal(writtenGestureLabel([48, 55, 58, 63], { name, chord }), 'Cm7', 'accord reconnu');
assert.equal(writtenGestureLabel([48, 54, 61], { name, chord }), 'Do · triton + neuvième mineure', 'accord non reconnu : liens');
assert.equal(writtenGestureLabel([], { name }), '');
console.log('✓ Gestes écrits : accords ou liens (octave, dixième, quinte…), jamais une liste de notes');
