import assert from 'node:assert/strict';
import { createBlankFrame, fillRect } from './frame.js';
import { pianoRollGeometry, readRollBars, rollNoteEvents } from './piano-roll.js';
import { IMAGE_READING_FAILED } from './sound-reconcile.js';
import { IMAGE_READER_REVISION, ROLL_READING_REVISION, ROLL_SOUND_READING_REVISION } from './tutorial-memory.js';
import { readTutorial } from './tutorial-reading.js';
import { guessHands, passageExample } from './teacher-notes.js';
import { sendCopilotMessage } from './copilot-client.js';
import { createDemoPlayer } from '../exercise-demo-player.js';
import { mergeTutorialParts, tutorialPart } from './tutorial-chunks.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';

const geometry = {
  strikeY: 210, whiteWidth: 14, lowestMidi: 36, highestMidi: 72,
  whiteKeys: [{ midi: 36, center: 20, left: 13, right: 27 }, { midi: 72, center: 63, left: 56, right: 70 }],
  blackKeys: [{ midi: 37, center: 34, left: 30, right: 38 }],
};
const roll = pianoRollGeometry([], geometry);
const dimFilled = createBlankFrame(90, 245, [14, 14, 14]);
fillRect(dimFilled, 30, 135, 8, 36, [73, 72, 76]);
fillRect(dimFilled, 30, 168, 8, 3, [150, 150, 150]);
const dimBar = readRollBars(dimFilled, roll).find((bar) => bar.midi === 37);
assert.equal(dimBar?.color, 'neutral', 'Une barre blanche grisée sur une touche noire reste pleine');
assert.equal(pianoRollGeometry([], { ...geometry, blackKeys: [...geometry.blackKeys, ...geometry.blackKeys] })
  .lanes.filter((lane) => lane.midi === 37).length, 1, 'Une seule colonne par demi-ton');
const withPresence = pianoRollGeometry([], { ...geometry, blackRow: 220, sampleRow: 235, presenceMin: 0.6 });
const endCard = createBlankFrame(90, 245, [14, 14, 14]);
fillRect(endCard, 13, 135, 14, 30, [255, 255, 255]);
assert.equal(readRollBars(endCard, roll).length, 1);
assert.deepEqual(readRollBars(endCard, withPresence), [], 'Un rectangle animé sans clavier ne donne aucune barre');
for (const key of geometry.whiteKeys) fillRect(endCard, key.left, 212, key.right - key.left, 28, [255, 255, 255]);
assert.equal(readRollBars(endCard, withPresence).length, 1);
// Noir, 1:25 : Fa et Sol tenus ensemble tracent une seule bande claire, sans bord entre les deux.
const neighbours = pianoRollGeometry([], {
  strikeY: 210, whiteWidth: 14, lowestMidi: 64, highestMidi: 69, blackKeys: [],
  whiteKeys: [[65, 13], [67, 27], [69, 41]].map(([midi, left]) => ({ midi, left, right: left + 14, center: left + 7 })),
});
const touching = createBlankFrame(90, 245, [14, 14, 14]);
fillRect(touching, 13, 100, 14, 27, [255, 255, 255]);
fillRect(touching, 27, 110, 14, 25, [255, 255, 255]);
assert.deepEqual(readRollBars(touching, neighbours).map(({ midi, top, bottom }) => [midi, top, bottom]),
  [[65, 100, 126], [67, 110, 134]], 'Deux blanches voisines qui se touchent restent deux notes entières');
// Noir, 0:30 : Sol tenu avec La♭, la noire grisée déborde du bord droit de la blanche.
const flatGeometry = {
  strikeY: 210, whiteWidth: 14, lowestMidi: 64, highestMidi: 69,
  whiteKeys: [[65, 13], [67, 27], [69, 41]].map(([midi, left]) => ({ midi, left, right: left + 14, center: left + 7 })),
  blackKeys: [{ midi: 68, left: 37, right: 45, center: 41 }],
};
// La règle ne vaut que pour des barres blanches et grises, constaté sur les images de sondage.
const probesOf = (color) => Array.from({ length: 10 }, () => {
  const probe = createBlankFrame(90, 245, [14, 14, 14]);
  fillRect(probe, 13, 60, 14, 40, color);
  fillRect(probe, 41, 120, 14, 40, color);
  return probe;
});
const withFlat = pianoRollGeometry(probesOf([245, 245, 245]), flatGeometry);
assert.equal(withFlat.overlays, true);
assert.equal(pianoRollGeometry(probesOf([150, 60, 230]), flatGeometry).overlays, false,
  'Barres colorées : les lettres blanches imprimées dessous ne passent pas pour des noires');
const crushed = createBlankFrame(90, 245, [14, 14, 14]);
fillRect(crushed, 27, 100, 14, 40, [245, 245, 245]);
fillRect(crushed, 37, 100, 8, 40, [175, 175, 175]);
assert.deepEqual(readRollBars(crushed, withFlat).map(({ midi, top, bottom }) => [midi, top, bottom]).sort((a, b) => a[0] - b[0]),
  [[67, 100, 139], [68, 100, 139]], 'Une blanche et la noire tenue sur son bord restent deux notes');
const wideOutline = createBlankFrame(90, 245, [14, 14, 14]);
for (const [x, y, w, h] of [[13, 100, 2, 30], [39, 100, 2, 30], [13, 100, 28, 2], [13, 128, 28, 2]]) {
  fillRect(wideOutline, x, y, w, h, [240, 240, 240]);
}
assert.deepEqual(readRollBars(wideOutline, neighbours), [], 'Un cadre creux large de deux touches n’est pas une note');
// Just the Two of Us : les reflets d'une barre colorée rétrécissent ses bords sur quelques rangées.
const purple = [120, 40, 200];
const shimmering = (seam) => {
  const frame = createBlankFrame(90, 245, [14, 14, 14]);
  fillRect(frame, 13, 80, 14, 80, purple);
  fillRect(frame, 13, 110, 14, 10, [14, 14, 14]);
  if (seam) fillRect(frame, 17, 110, 6, 10, seam);
  return readRollBars(frame, neighbours).map(({ midi, top, bottom }) => [midi, top, bottom]);
};
assert.deepEqual(shimmering([60, 20, 100]), [[65, 80, 159]], 'Un creux resté coloré ne coupe pas la tenue');
assert.deepEqual(shimmering(null), [[65, 80, 109], [65, 120, 159]], 'Un creux noir sépare deux attaques');
// Le nom de la note imprimé en blanc au bout de la barre, sous un trait sombre, appartient à la barre.
const labelled = createBlankFrame(90, 245, [14, 14, 14]);
fillRect(labelled, 13, 80, 14, 60, purple);
fillRect(labelled, 13, 140, 14, 2, [14, 14, 14]);
fillRect(labelled, 13, 142, 14, 12, [255, 255, 255]);
fillRect(labelled, 13, 154, 14, 4, purple);
assert.deepEqual(readRollBars(labelled, neighbours).map(({ midi, top, bottom, head }) => [midi, top, bottom, head]),
  [[65, 80, 157, true]], 'La lettre rejoint sa barre, qui finit à son vrai bout');

const colouredLanes = { strike: 250, width: 14, lanes: [
  { midi: 62, left: 13, right: 27, center: 20 },
  { midi: 63, left: 23, right: 31, center: 27, black: true },
] };
const violet = [90, 40, 220];
const pink = [215, 45, 145];
// Le glyphe de la noire coupe le contour de la blanche, mais sa partie gauche est continue.
const sideCut = createBlankFrame(90, 270, [14, 14, 14]);
fillRect(sideCut, 13, 100, 14, 80, violet);
fillRect(sideCut, 13, 140, 14, 8, [14, 14, 14]);
fillRect(sideCut, 17, 140, 3, 8, violet);
assert.deepEqual(readRollBars(sideCut, colouredLanes).map(({ midi, top, bottom }) => [midi, top, bottom]),
  [[62, 100, 179]], 'Un bord masqué sur un côté ne donne pas une seconde attaque');
const colouredFringe = createBlankFrame(90, 270, [14, 14, 14]);
fillRect(colouredFringe, 13, 100, 14, 8, violet);
fillRect(colouredFringe, 13, 115, 14, 8, violet);
fillRect(colouredFringe, 17, 108, 3, 7, [48, 22, 100]);
assert.deepEqual(readRollBars(colouredFringe, colouredLanes), [], 'Deux franges ne deviennent pas un contour gris');

// Sous les reflets, le cœur change du violet au rose sans interruption jusqu'au clavier.
const oblongCut = createBlankFrame(90, 270, [14, 14, 14]);
fillRect(oblongCut, 13, 95, 14, 137, violet);
fillRect(oblongCut, 13, 130, 14, 70, [14, 14, 14]);
fillRect(oblongCut, 18, 130, 5, 70, violet);
fillRect(oblongCut, 18, 162, 5, 10, pink);
assert.deepEqual(readRollBars(oblongCut, colouredLanes).map(({ midi, top, bottom, head }) => [midi, top, bottom, head]),
  [[62, 95, 231, false]], 'La longue tenue qui atteint le clavier reste sans tête intermédiaire');

const colouredOverlap = createBlankFrame(90, 270, [14, 14, 14]);
fillRect(colouredOverlap, 13, 100, 14, 105, violet);
for (const y of [114, 155]) {
  fillRect(colouredOverlap, 26, y, 3, 13, pink);
  fillRect(colouredOverlap, 26, y + 13, 3, 4, [230, 230, 230]);
}
assert.deepEqual(readRollBars(colouredOverlap, colouredLanes).map(({ midi, top, bottom }) => [midi, top, bottom]),
  [[62, 100, 204], [63, 114, 130], [63, 155, 171]], 'Deux noires roses se distinguent au bord de la blanche violette');

// Tenue plus longue que l'écran ; deux fausses fins près du haut (reflets) ne la raccourcissent pas.
const heldRoll = { strike: 210, width: 14, lanes: [{ midi: 65, left: 13, right: 27, center: 20 }] };
const held = Array.from({ length: 120 }, (_, i) => {
  const t = i / 30;
  const top = Math.round(210 - (3.4 - t) * 160);
  const bottom = Math.round(210 - (1.2 - t) * 160);
  if (bottom < 74 || top > 197) return { t, bars: [] };
  const bar = { midi: 65, top: Math.max(74, top), bottom: Math.min(197, bottom), color: 4 };
  const fakeTail = i === 18 || i === 20;
  return { t, bars: [{ ...bar, top: fakeTail ? 80 : bar.top, head: bar.bottom < 197, tail: fakeTail || top > 74 }] };
});
const heldNotes = rollNoteEvents(held, heldRoll, 5).notes;
assert.equal(heldNotes.length, 1);
assert.ok(Math.abs(heldNotes[0].start - 1.2) < 0.05 && Math.abs(heldNotes[0].end - 3.4) < 0.05,
  `Tenue entière malgré les fausses fins : ${heldNotes[0].start}–${heldNotes[0].end}`);
const speed = 160;
const observations = [];
const notes = Array.from({ length: 4 }, (_, i) => [
  { midi: 36, start: 0.75 + i * 0.85, end: 1.15 + i * 0.85, color: [15, 110, 220] },
  { midi: 72, start: 0.95 + i * 0.85, end: 1.22 + i * 0.85, color: [50, 220, 100] },
]).flat();
notes.push({ midi: 37, start: 1.15, end: 1.5, color: [240, 240, 240], outline: true });
for (let i = 0; i < 36; i++) {
  const t = i / 8;
  const frame = createBlankFrame(90, 245, [14, 14, 14]);
  for (const n of notes) {
    const lane = roll.lanes.find(({ midi }) => midi === n.midi);
    const top = Math.round(roll.strike - (n.end - t) * speed);
    const bottom = Math.round(roll.strike - (n.start - t) * speed);
    if (bottom < 0 || top >= roll.strike) continue;
    const h = Math.min(bottom, roll.strike) - top;
    if (n.outline) {
      fillRect(frame, lane.left, top, 2, h, n.color);
      fillRect(frame, lane.right - 2, top, 2, h, n.color);
      fillRect(frame, lane.left, top, lane.right - lane.left, 2, n.color);
      if (bottom < roll.strike) fillRect(frame, lane.left, bottom - 2, lane.right - lane.left, 2, n.color);
    } else fillRect(frame, lane.left, top, lane.right - lane.left, h, n.color);
  }
  fillRect(frame, 0, roll.strike, 90, 5, [255, 255, 255]);
  // Repère fixe qui passe tous les seuils de forme, mais jamais celui de vitesse.
  fillRect(frame, 13, 135, 14, 16, [220, 220, 220]);
  observations.push({ t, bars: readRollBars(frame, roll) });
}
const measured = rollNoteEvents(observations, roll, 4.5);
assert.ok(measured);
assert.ok(Math.abs(measured.speed - speed) < 3, String(measured.speed));
assert.equal(measured.notes.length, notes.length);
for (const n of notes) {
  const got = measured.notes.find((note) => note.midi === n.midi && Math.abs(note.start - n.start) < 0.04);
  assert.ok(got, JSON.stringify(n));
  assert.ok(Math.abs(got.end - n.end) < 0.045, JSON.stringify(got));
  assert.equal(got.hand, n.midi < 60 ? 'lh' : 'rh');
}
assert.equal(rollNoteEvents(observations.map(({ t }) => ({ t, bars: observations[0].bars })), roll, 4.5), null);

// Une tête et une queue passent chacune par la même zone ralentie à leur approche du clavier.
const scrollingRoll = { strike: 300, width: 14 };
const scrollingNotes = Array.from({ length: 12 }, (_, i) => ({
  midi: 48 + i, start: 1.5 + i * 0.1, end: 1.9 + i * 0.1,
}));
const scrollingFrames = (distance, expected, length, fps = 30) => Array.from({ length }, (_, i) => {
  const t = i / fps;
  const edge = (time) => scrollingRoll.strike - distance(t, time);
  const bars = expected.flatMap(({ midi, start, end, color = 2 }) => {
    const bottom = Math.floor(edge(start));
    const top = Math.ceil(edge(end));
    if (bottom < 105 || top > 287) return [];
    return [{ midi, bottom: Math.min(287, bottom), top: Math.max(105, top),
      head: bottom < 287, tail: top > 105, color }];
  });
  return { t, bars };
});

const constantScroll = rollNoteEvents(scrollingFrames((t, time) => (time - t) * 280, scrollingNotes, 101), scrollingRoll, 4);
// Résultat du lecteur à vitesse unique, y compris les arrondis des pixels.
const legacyDates = [
  [1.503, 1.904], [1.604, 2.004], [1.703, 2.104], [1.803, 2.204],
  [1.903, 2.303], [2.003, 2.403], [2.104, 2.504], [2.204, 2.604],
  [2.303, 2.704], [2.403, 2.803], [2.503, 2.903], [2.604, 3.004],
];
assert.deepEqual({ ...constantScroll, notes: constantScroll.notes.map(({ hand, ...note }) => note) }, {
  speed: 277.5,
  notes: legacyDates.map(([start, end], i) => ({
    midi: scrollingNotes[i].midi, start, end, rollBar: true,
    durationConfirmed: true, durationSource: 'image',
  })),
});
const nearStrike = (t, time) => Math.min(time - t, 0.35) * 160 + Math.max(0, time - t - 0.35) * 280;
const slowedScroll = rollNoteEvents(scrollingFrames(nearStrike, scrollingNotes, 101), scrollingRoll, 4);

// Le montage vidéo peut aussi ralentir toutes les barres simultanément, à n'importe quelle hauteur.
const editedNotes = Array.from({ length: 38 }, (_, i) => ({
  midi: 45 + i, start: 0.95 + i * 0.12, end: 1.41 + i * 0.12,
}));
const editedPosition = (t) => t * 280 - Math.max(0, Math.min(t - 1.5, 1.5)) * 140;
const editedFrames = scrollingFrames((t, time) => editedPosition(time) - editedPosition(t), editedNotes, 182);
const editedScroll = rollNoteEvents(editedFrames, scrollingRoll, 6.1);
for (const [result, expectedNotes] of [[slowedScroll, scrollingNotes], [editedScroll, editedNotes]]) {
  assert.equal(result.notes.length, expectedNotes.length);
  for (const expected of expectedNotes) {
    const got = result.notes.find(({ midi }) => midi === expected.midi);
    assert.ok(got, `Barre absente pour la note MIDI ${expected.midi}`);
    assert.ok(Math.abs(got.start - expected.start) <= 0.03, `Attaque ${got.start}, attendue à ${expected.start}`);
    assert.ok(Math.abs(got.end - expected.end) <= 0.03, `Fin ${got.end}, attendue à ${expected.end}`);
  }
}

// L'alternance de petits et grands pas brouille le vote à quatre images d'écart.
const shortAndLongSteps = [9, 9, 4, 9, 4, 9, 9, 4, 9, 4, 9, 9, 4, 9, 4, 9, 9, 4];
const distances = [0];
for (let i = 0; i < 200; i++) distances.push(distances.at(-1) + (shortAndLongSteps[i - 60] ?? 9.5));
const positionAt = (t) => {
  const i = Math.floor(t * 30);
  return distances[i] + (distances[i + 1] - distances[i]) * (t * 30 - i);
};
const alternatingNotes = Array.from({ length: 5 }, (_, i) => ({
  midi: 90 + i, start: 2.74 + i * 0.035, end: 3.34 + i * 0.035,
}));
const alternatingFrames = scrollingFrames((t, time) => positionAt(time) - positionAt(t), [
  ...Array.from({ length: 15 }, (_, i) => ({ midi: 48 + i, start: 0.95 + i * 0.07, end: 1.29 + i * 0.07 })),
  ...alternatingNotes,
  ...Array.from({ length: 24 }, (_, i) => ({ midi: 48 + i, start: 3.5 + i * 0.11, end: 3.83 + i * 0.11 })),
], 190);
const alternatingScroll = rollNoteEvents(alternatingFrames, scrollingRoll, 6.35);
for (const expected of alternatingNotes) {
  const got = alternatingScroll.notes.find(({ midi }) => midi === expected.midi);
  assert.ok(got && Math.abs(got.start - expected.start) < 0.03, `Attaque après alternance du déplacement : MIDI ${expected.midi}`);
}

// Une cellule mêle les votes sur deux cadences lentes. Les déplacements courts attestent la suivante.
const transitionNotes = Array.from({ length: 48 }, (_, i) => ({
  midi: 35 + i, start: 1 + i * 0.11, end: 1.42 + i * 0.11,
}));
const changeAt = 2.5;
const transitionPosition = (t) => t * 300
  - Math.max(0, Math.min(t - 1.5, changeAt - 1.5)) * 60 - Math.max(0, Math.min(t - changeAt, 4 - changeAt)) * 170;
const transitionFrames = scrollingFrames((t, time) => transitionPosition(time) - transitionPosition(t), transitionNotes, 205);
const transitionScroll = rollNoteEvents(transitionFrames, scrollingRoll, 6.8);
for (const expected of transitionNotes.filter(({ midi }) => midi === 49 || midi === 50)) {
  const got = transitionScroll.notes.filter(({ midi }) => midi === expected.midi);
  assert.ok(got.length === 1 && Math.abs(got[0].start - expected.start) < 0.015,
    `Attaque après rupture de cadence : MIDI ${expected.midi}`);
}

const steadyDistance = (t, time) => (time - t) * 280;
const steadyNotes = Array.from({ length: 24 }, (_, i) => ({ midi: 60 + i, start: 1 + i * 0.11, end: 1.28 + i * 0.11, color: 4 }));
const selectPitch = (frames, pitch) => rollNoteEvents(frames, scrollingRoll, 4).notes.filter(({ midi }) => midi === pitch);

// Une tête sombre porte deux flancs blancs. La touche rose confirme
// l'attaque et la fin indépendamment de la projection de la barre.
const labelRescueFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes, { midi: 91, start: 1.8, end: 2.1, color: 5 },
], 120).map(({ t, bars }) => {
  const marked = bars.map(bar => bar.midi === 91 ? { ...bar, head: false, labelHead: bar.head } : bar);
  marked.roseKeys = t >= 1.8 && t < 2.1 ? [91] : [];
  return { t, bars: marked };
});
assert.equal(selectPitch(labelRescueFrames.map(({ t, bars }) => ({ t, bars: [...bars] })), 91).length, 0,
  'Une étiquette seule ne confirme pas une note supplémentaire');
const [rescuedLabel] = selectPitch(labelRescueFrames, 91);
assert.deepEqual([rescuedLabel?.start, rescuedLabel?.end], [1.8, 2.1]);

const adjacentLabelFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes,
  { midi: 93, start: 1.5, end: 1.8, color: 5 },
  { midi: 93, start: 1.8, end: 1.99, color: 5 },
  { midi: 91, start: 1.8, end: 2.1, color: 5 },
], 120).map(({ t, bars }) => {
  const marked = bars.map(bar => bar.midi === 91 ? { ...bar, head: false, labelHead: bar.head } : bar);
  marked.roseKeys = t >= 1.5 && t < 1.8 ? [93] : t >= 1.8 && t < 2.1 ? [91] : [];
  return { t, bars: marked };
});
assert.equal(selectPitch(adjacentLabelFrames, 93).length, 1, 'La touche éteinte ne refrappe pas à côté de la nouvelle touche');
// Un reflet d'une image fait naître une tête après la vraie attaque, mais datée avant elle : les queues
// vues ensuite revenaient au reflet (dernier créé), et la tenue perdait sa fin (Do5 de 0:45 de Just the
// Two of Us, 46,32 s au lieu de 46,96 s).
const heldWithGlint = scrollingFrames(steadyDistance, [...steadyNotes, { midi: 95, start: 1.3, end: 2.6, color: 4 }], 120)
  .map(({ t, bars }) => ({ t, bars: Math.abs(t - 0.9) < 0.001
    ? [...bars, { midi: 95, bottom: 272, top: 196, head: true, tail: false, color: 'neutral' }] : bars }));
const [heldNote] = selectPitch(heldWithGlint, 95);
assert.ok(heldNote && Math.abs(heldNote.start - 1.3) < 0.03 && Math.abs(heldNote.end - 2.6) < 0.03 && heldNote.durationConfirmed,
  `Tenue après un reflet : ${JSON.stringify(heldNote)}`);

// L'étiquette blanche au bas d'une barre colorée, lue sur la colonne voisine, n'est pas une note
// (Do2 d'une image sous chaque Ré♭2 de Just the Two of Us). Sur des barres blanches, une barre courte reste.
const labelSliver = [...steadyNotes, { midi: 37, start: 1.9, end: 2.3, color: 4 }, { midi: 36, start: 1.9, end: 1.934, color: 'outline' }];
assert.equal(selectPitch(scrollingFrames(steadyDistance, labelSliver, 120), 36).length, 0, 'Étiquette prise pour une note voisine');
assert.equal(selectPitch(scrollingFrames(steadyDistance, labelSliver, 120), 37).length, 1);
// Le même nom lu « neutre » (son bord gris) : La3 d'une image sous chaque La♭3 (2:16, 3:32).
const neutralSliver = [...steadyNotes, { midi: 56, start: 1.9, end: 2.3, color: 4 }, { midi: 57, start: 1.9, end: 1.934, color: 'neutral' }];
assert.equal(selectPitch(scrollingFrames(steadyDistance, neutralSliver, 120), 57).length, 0, 'Bord gris du nom pris pour une note');

// Le nom blanc posé au bas d'une barre la coupait en trois attaques (Do6 bégayé de 0:37, Do4 de 0:53) :
// la plupart des images voient la barre entière, une sur trois le débordement de la noire voisine, le nom,
// puis le corps.
const fullBar = scrollingFrames(steadyDistance, [...steadyNotes, { midi: 48, start: 1.9, end: 2.2, color: 4 }], 120);
const cutBar = scrollingFrames(steadyDistance, [...steadyNotes,
  { midi: 48, start: 1.9, end: 1.97, color: 4 }, { midi: 48, start: 1.975, end: 2.03, color: 'outline' },
  { midi: 48, start: 2.035, end: 2.2, color: 4 }], 120);
const labelledBar = selectPitch(fullBar.map((frame, i) => (i % 3 ? frame : cutBar[i])), 48);
assert.equal(labelledBar.length, 1, `Barre coupée par son nom : ${JSON.stringify(labelledBar)}`);
assert.ok(Math.abs(labelledBar[0].start - 1.975) < 0.02 && Math.abs(labelledBar[0].end - 2.2) < 0.02,
  `Attaque au bas du nom, fin de la barre : ${JSON.stringify(labelledBar[0])}`);

// Le bord scintillant d'une blanche tenue, lu sur la colonne de la noire voisine (Fa♯2 sous le Fa2 de 0:35).
// Une noire qui dépasse la tenue reste, comme une blanche de plus de 80 ms dans une noire (ornement).
const spillFrames = scrollingFrames(steadyDistance, [...steadyNotes,
  { midi: 41, start: 1.5, end: 2.9, color: 4 }, { midi: 42, start: 2, end: 2.12, color: 4 },
  { midi: 42, start: 2.8, end: 3.3, color: 4 },
  { midi: 46, start: 1.5, end: 2.5, color: 5 }, { midi: 45, start: 1.8, end: 1.86, color: 5 },
  { midi: 47, start: 2.1, end: 2.25, color: 5 }], 120);
assert.deepEqual(selectPitch(spillFrames, 42).map(({ start }) => Math.round(start * 10) / 10), [2.8], 'Noire contenue dans la blanche voisine');
assert.equal(selectPitch(spillFrames, 45).length, 0, 'Blanche très courte contenue dans la noire voisine');
assert.equal(selectPitch(spillFrames, 47).length, 1, 'Ornement blanc dans une noire tenue');
assert.equal(rollNoteEvents(spillFrames, { ...scrollingRoll, overlays: true }, 4).notes.filter(({ midi }) => midi === 42).length, 2,
  'Barres blanches : rien n\'est écarté');
assert.equal(rollNoteEvents(scrollingFrames(steadyDistance, labelSliver, 120), { ...scrollingRoll, overlays: true }, 4)
  .notes.filter(({ midi }) => midi === 36).length, 1, 'Barres blanches : la note courte reste');

const withBothKeys = adjacentLabelFrames.map(({ t, bars }) => {
  const both = [...bars];
  both.roseKeys = t >= 1.83 && t < 1.98 ? [...bars.roseKeys, 93] : bars.roseKeys;
  return { t, bars: both };
});
assert.equal(selectPitch(withBothKeys, 93).length, 2, 'Deux frappes physiques restent deux frappes');
const withBriefFlash = adjacentLabelFrames.map(({ t, bars }) => {
  const both = [...bars];
  both.roseKeys = Math.abs(t - 56 / 30) < 0.001 ? [...bars.roseKeys, 93] : bars.roseKeys;
  return { t, bars: both };
});
assert.equal(selectPitch(withBriefFlash, 93).length, 2, "Un seul éclairage empêche d'écarter une refrappe");

const mergedLabelFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes, { midi: 91, start: 1.5, end: 2.1, color: 5 },
], 120);
const splitLabelFrames = scrollingFrames(steadyDistance, [
  { midi: 91, start: 1.5, end: 1.7, color: 5 },
  { midi: 91, start: 1.8, end: 2.1, color: 5 },
], 120);
for (const [i, frame] of mergedLabelFrames.entries()) {
  const { t, bars } = frame;
  bars.push(...splitLabelFrames[i].bars.map(bar => ({ ...bar, head: false, labelHead: bar.head })));
  bars.roseKeys = (t >= 1.5 && t < 1.7) || (t >= 1.8 && t < 2.1) ? [91] : [];
}
assert.deepEqual(selectPitch(mergedLabelFrames, 91).map(({ start, end }) => [start, end]), [[1.503, 1.7], [1.8, 2.1]]);

// Une tête claire suivie par intermittence ne réattaque pas la barre colorée
// quand elle arrive juste après et que les deux queues coïncident à deux fenêtres près.
const contourFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes,
  { midi: 35, start: 2, end: 2.31, color: 5 },
  { midi: 35, start: 2.064, end: 2.27, color: 'outline' },
], 124);
for (const [i, frame] of contourFrames.entries()) {
  frame.bars = frame.bars.filter((bar) => bar.midi !== 35
    || (bar.color === 'outline' ? [41, 42, 43, 52].includes(i) : i >= 43));
}
assert.deepEqual(selectPitch(contourFrames, 35).map(({ start, end }) => [start, end]), [[2.003, 2.314]],
  'Le contour intermittent ne coupe pas la tenue');

const gesture = (start, pitches) => pitches.map(([midi, color]) => ({ midi, color, start, end: start + 0.3 }));
const gestureFrames = scrollingFrames(steadyDistance, [
  ...[0.9, 1.4, 1.9, 2.4].flatMap((t) => gesture(t, [[41, 4], [74, 5]])),
  ...gesture(2.9, [[53, 4], [57, 5], [60, 4]]),
  ...gesture(3.4, [[37, 5], [60, 5], [65, 5], [70, 5]]),
  ...gesture(3.9, [[56, 4], [62, 4], [67, 5]]),
], 140);
const gestureNotes = rollNoteEvents(gestureFrames, scrollingRoll, 4.65).notes;
const handsAt = (notes, at) => guessHands(notes).filter(({ start }) => Math.abs(start - at) < 0.03)
  .map(({ hand }) => hand);
assert.deepEqual(handsAt(gestureNotes, 2.9), ['lh', 'lh', 'lh'], 'L’accord compact reste d’une seule main malgré le reflet');
assert.deepEqual(handsAt(gestureNotes, 3.4), ['lh', 'rh', 'rh', 'rh'], 'Le grave séparé garde la gauche même si son bord est rose');
assert.deepEqual(handsAt(gestureNotes, 3.9), ['lh', 'lh', 'rh'], 'Deux groupes de couleur confirmés gardent leurs mains');

const grayFrames = scrollingFrames(steadyDistance, [
  ...[1.1, 1.7, 2.3].flatMap((t) => gesture(t, [[52, 'neutral'], [57, 'neutral'], [60, 'outline']])),
  ...gesture(2.9, [[45, 'neutral'], [66, 'outline']]),
], 124);
const grayNotes = rollNoteEvents(grayFrames, scrollingRoll, 4).notes;
assert.deepEqual(handsAt(grayNotes, 1.7), ['lh', 'lh', 'lh'], 'Les contours gris ne scindent pas l’accord au Do central');
assert.deepEqual(handsAt(grayNotes, 2.9), ['lh', 'rh'], 'La grande étendue des barres grises garde les deux mains');
const noirStyleFrames = scrollingFrames(steadyDistance, [
  ...[0.9, 1.4, 1.9, 2.4].flatMap((t) => gesture(t, [[41, 'outline'], [74, 'neutral']])),
  ...gesture(2.9, [[62, 'outline'], [65, 'outline'], [69, 'neutral']]),
], 124);
const noirStyleNotes = rollNoteEvents(noirStyleFrames, { ...scrollingRoll, overlays: true }, 4).notes;
assert.deepEqual(handsAt(noirStyleNotes, 2.9), ['lh', 'lh', 'rh'],
  'La convention creuse/pleine vérifiée garde les deux mains rapprochées de Noir');

// Quelques images séparent les deux barres. Leurs queues paraissent fusionnées sur les autres.
const repeatedFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes,
  { midi: 46, start: 1, end: 1.34, color: 4 },
  { midi: 46, start: 1.355, end: 1.49, color: 5 },
], 124);
repeatedFrames.forEach(({ bars }, i) => {
  const first = bars.find((bar) => bar.midi === 46 && bar.color === 4);
  const next = bars.find((bar) => bar.midi === 46 && bar.color === 5);
  if (first?.tail && next && i !== 25 && i !== 26) first.top = next.top;
});
assert.deepEqual(selectPitch(repeatedFrames, 46).map(({ start }) => start), [1.003, 1.359],
  'Deux corps distincts gardent leurs attaques malgré la fin commune');

// Un reflet fait une deuxième tête dans le corps. Plus bas, l'étiquette confirme la première tête.
const labelledFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes,
  { midi: 58, start: 2, end: 2.41, color: 4 },
  { midi: 58, start: 2.2, end: 2.41, color: 5 },
], 124);
labelledFrames.forEach(({ bars }, i) => {
  const first = bars.find((bar) => bar.midi === 58 && bar.color === 4);
  if (!first?.head || i <= 48) return;
  if (i === 57) Object.assign(first, { top: first.bottom - 13, color: 'outline', tail: true });
  else first.head = false;
});
assert.deepEqual(selectPitch(labelledFrames, 58).map(({ start }) => start), [2.005],
  'Le reflet au-dessus de l’étiquette ne remplace pas l’attaque');

// Les premières fausses queues s'accordent. Le corps encore coupé en haut et les trois fins suivantes les départagent.
const longFrames = scrollingFrames(steadyDistance, [...steadyNotes, { midi: 36, start: 1.4, end: 2.8, color: 4 }], 124);
longFrames.forEach(({ bars }, i) => {
  const bar = bars.find(({ midi }) => midi === 36);
  if (!bar) return;
  if (i < 28 && bar.head) Object.assign(bar, { top: bar.bottom - 16, tail: true });
  else if (i < 65 || i > 67) bar.tail = false;
});
assert.ok(Math.abs(selectPitch(longFrames, 36)[0].end - 2.8) < 0.02,
  'Les queues incompatibles avec une barre encore visible ne la raccourcissent pas');

// Même MIDI pour le contour immobile et une vraie barre de 50 ms.
const stationaryFrames = scrollingFrames(steadyDistance, [
  ...steadyNotes, { midi: 90, start: 1.7, end: 1.75, color: 'neutral' },
], 220, 60);
for (const { bars, t } of stationaryFrames) {
  if (t >= 0.5 && t <= 0.8) bars.push({ midi: 90, top: 225, bottom: 244, head: true, tail: true, color: 'neutral' });
}
assert.deepEqual(selectPitch(stationaryFrames, 90).map(({ start, end }) => [start, end]), [[1.693, 1.744]],
  'Le contour immobile disparaît et la barre courte qui descend reste présente');

const byMotion = Array.from({ length: 60 }, (_, i) => {
  const t = i / 30;
  const bars = [];
  for (const [midi, start, end] of [[36, 1, 1.65], [36, 1.13, 1.65], [72, 1.46, 1.54], [72, 1.545, 1.68]]) {
    const bottom = Math.round(roll.strike - (start - t) * speed);
    const top = Math.round(roll.strike - (end - t) * speed);
    if (bottom < 60 || top > 190) continue;
    bars.push({ midi, bottom: Math.min(190, bottom), top, head: bottom <= 190, tail: true, color: midi === 36 ? 1 : 2 });
  }
  return { t, bars };
});
const tracked = rollNoteEvents(byMotion, roll, 2).notes;
assert.equal(tracked.filter((n) => n.midi === 36).length, 1, 'Une tête parasite vers la même queue ne divise pas une longue barre');
assert.equal(tracked.filter((n) => n.midi === 72).length, 2, 'Deux barres dans le même aigu donnent deux attaques');
assert.equal(mergeTutorialNotes([
  { midi: 83, start: 0.5, end: 0.54, rollBar: true },
  { midi: 83, start: 0.551, end: 0.65, rollBar: true },
]).length, 2, 'Les deux appuis séparés restent présents dans le rejeu');

const threeLanes = { strike: 210, width: 14, lanes: [20, 34, 48].map((center, i) => ({
  center, left: center - 7, right: center + 7, midi: 60 + i * 2,
})) };
const threeLanesFrames = Array.from({ length: 10 }, (_, i) => {
  const t = i / 8;
  const frame = createBlankFrame(90, 245, [14, 14, 14]);
  const y = 40 + i * 20;
  for (const x of [13, 41]) {
    fillRect(frame, x, y, 2, 39, [240, 240, 240]);
    fillRect(frame, x + 12, y, 2, 39, [240, 240, 240]);
    fillRect(frame, x, y, 14, 2, [240, 240, 240]);
    fillRect(frame, x, y + 37, 14, 2, [240, 240, 240]);
  }
  return { t, bars: readRollBars(frame, threeLanes) };
});
assert.ok(threeLanesFrames.some(({ bars }) => bars.length === 2));
assert.ok(threeLanesFrames.every(({ bars }) => bars.every(({ midi }) => midi !== 62)), 'Le canal vide entre deux barres ne donne aucune attaque');

const image = Array.from({ length: 8 }, (_, i) => ({ midi: 48 + i, start: i, end: i + 0.4 }));
const extra = Array.from({ length: 64 }, (_, i) => ({ midi: 72 + i % 12, start: i * 0.16, end: i * 0.16 + 0.12 }));
const sound = [...image, ...extra].map(({ midi, start, end }) => ({ midi, onset: start, offset: end, velocity: 80 }));
const job = await readTutorial({
  api: { pedagogie: {
    analyzeVideo: async () => ({ ok: true, implemented: true, readerRevision: IMAGE_READER_REVISION, rollNotes: image,
      rollRevision: ROLL_READING_REVISION, geometry, video: { duration: 11 } }),
    transcribePiano: async () => ({ available: true, notes: sound }),
  } },
  path: '/test/solo.mp4', duration: 11, signal: new AbortController().signal, report: () => {},
});
assert.equal(job.notesUnavailable, IMAGE_READING_FAILED);
assert.equal(job.analysis.soundCheck.reason, 'sparse-image');
assert.deepEqual(job.analysis.noteEvents, []);
assert.deepEqual(job.analysis.segments, []);
assert.equal(job.keyboard.readable, false);
const incomplete = mergeTutorialParts([tutorialPart(job, { start: 0, end: 11, readStart: 0 }, 11)], 11);
assert.deepEqual(incomplete.analysis.coverage, []);
assert.equal(incomplete.notesUnavailable, IMAGE_READING_FAILED);
const corroborated = await readTutorial({
  api: { pedagogie: {
    analyzeVideo: async () => ({ ok: true, implemented: true, readerRevision: IMAGE_READER_REVISION, rollNotes: image,
      rollRevision: ROLL_READING_REVISION, geometry, video: { duration: 11 } }),
    transcribePiano: async () => ({ available: true, notes: [...sound.slice(0, 8),
      { midi: 75, onset: 5.12, offset: 5.26, velocity: 80 }] }),
  } },
  path: '/test/solo.mp4', duration: 11, signal: new AbortController().signal, report: () => {},
});
assert.equal(corroborated.analysis.soundCheck.heardOnly, 1);
assert.equal(corroborated.analysis.rollSoundRevision, ROLL_SOUND_READING_REVISION);
const corroboratedPart = tutorialPart(corroborated, { start: 0, end: 11, readStart: 0 }, 11);
assert.equal(mergeTutorialParts([corroboratedPart], 11).analysis.rollSoundRevision, ROLL_SOUND_READING_REVISION);
assert.deepEqual(corroborated.analysis.noteEvents.map(({ midi, start, end }) => ({ midi, start, end })), image);

const replay = passageExample([{ midi: 60, start: 12, end: 12.5 }, { midi: 62, start: 93, end: 94 }],
  { start: 0, end: 110, preserveTiming: true, pedals: [] });
assert.equal(replay.beats, 110);
assert.deepEqual(replay.timeMap, [[0, 0], [110, 110]]);
const scheduled = [];
const player = createDemoPlayer({ send: () => {}, setTimer: (_fn, delay) => scheduled.push(delay), clearTimer: () => {}, now: () => 0 });
player.play(replay, { tempo: 60 });
assert.equal(player.duration(), 110);
assert.ok(scheduled.at(-1) >= 110000);
player.stop();
assert.deepEqual(replay.events.filter(({ type }) => type === 'noteOn').map(({ time }) => time), [12, 93]);
assert.match(passageExample(image, { start: 0, end: 11 }).subtitle, /Durée du rejeu/);
const failedContext = { type: 'tutorial', duration: 11, noteEvents: [], notesUnavailable: job.notesUnavailable };
for (const message of ['Analyse le jeu du pianiste', 'Rejoue le passage de 0:00 à 0:10']) {
  const reply = await sendCopilotMessage({ message, messages: [], context: failedContext });
  assert.equal(reply.content, IMAGE_READING_FAILED);
  assert.equal(reply.toolResult.example, null);
  assert.equal(reply.toolResult.coverAnalysis, undefined);
}
const limited = await sendCopilotMessage({
  message: 'Rejoue le passage de 0:00 à 0:15', messages: [],
  context: { type: 'tutorial', noteEvents: image, duration: 11, chords: [] },
});
assert.equal(limited.toolResult.example.beats, 11);
assert.match(limited.content, /s’arrête à 0:11/);

// Le lecteur reçoit tout le passage, même une note déjà tenue au bord, une note
// très brève dans l'aigu et un groupe de plus de dix notes qui se chevauchent.
const exactNotes = [
  { midi: 24, start: 3.8, end: 5.2, hand: 'lh' },
  { midi: 108, start: 4.123, end: 4.146, hand: 'rh' },
  ...Array.from({ length: 11 }, (_, i) => ({ midi: 60 + i, start: 4.3 + i * 0.01, end: 4.9, hand: i < 5 ? 'lh' : 'rh' })),
  { midi: 93, start: 4.998, end: 5.4, hand: 'rh' },
  { midi: 95, start: 5, end: 5.3, hand: 'rh' },
];
const exactRequest = await sendCopilotMessage({
  message: 'Rejoue-le au piano.', messages: [],
  context: { type: 'tutorial', noteEvents: exactNotes, duration: 7, chords: [], path: '/test/jeu.mp4',
    moment: { start: 4, end: 5, chosen: true } },
});
const exact = exactRequest.toolResult.example;
const noteEvents = (example) => example.events.filter(({ type }) => type !== 'sustain')
  .map(({ type, time, note, hand }) => [type, Math.round(time * 1000), note, hand]);
const order = (a, b) => a[1] - b[1] || a[0].localeCompare(b[0]) || a[2] - b[2];
const expected = exactNotes.filter((n) => n.start < 5).flatMap(({ midi, start, end, hand }) => [
  ['noteOn', Math.round((Math.max(start, 4) - 4) * 1000), midi, hand],
  ['noteOff', Math.round((Math.min(end, 5) - 4) * 1000), midi, hand],
]).sort(order);
assert.deepEqual(noteEvents(exact).sort(order), expected);
const dry = passageExample(exact.pedalReplay.notes, { ...exact.pedalReplay, pedalChoice: 'none' });
assert.deepEqual(noteEvents(dry).sort(order), expected, 'Le bouton Pédale ne déplace aucune note');
const queued = [], sent = [];
const listener = createDemoPlayer({ send: (type, note) => { if (type === 'noteOn') sent.push(note); },
  setTimer: (fn, delay) => queued.push({ fn, delay }), clearTimer: () => {}, now: () => 0 });
listener.play(exact, { tempo: 60 });
for (const { fn } of queued.sort((a, b) => a.delay - b.delay)) fn();
assert.deepEqual(sent, expected.filter(([type]) => type === 'noteOn').map(([, , note]) => note));
const simultaneous = [], deliveries = [];
const grouped = createDemoPlayer({ send: (...event) => deliveries.push(event),
  setTimer: (fn, delay) => simultaneous.push({ fn, delay }), clearTimer: () => {}, now: () => 0 });
grouped.play({ events: [60, 64, 67].map((note) => ({ type: 'noteOn', time: 1, note })), beats: 2 },
  { tempo: 60, startDelay: 0 });
assert.deepEqual(simultaneous.map((timer) => timer.delay), [1000, 2250]);
simultaneous[0].fn();
assert.deepEqual(deliveries.map(([, note]) => note), [60, 64, 67]);
console.log('✓ Défilement, durées et hauteurs, barres creuses, couleurs, couverture insuffisante et rejeu daté');

const phrases = [[.4, .14], [22.75, .10], [26, -.12], [51, .16], [76, -.15]];
const coveredRoll = phrases.flatMap(([start]) => Array.from({ length: 10 }, (_, i) => ({
  midi: 60 + i, start: start + i * .18, end: start + i * .18 + .12,
})));
const coveredSound = phrases.flatMap(([start, offset]) => Array.from({ length: 10 }, (_, i) => ({
  midi: 60 + i, onset: start + i * .18 + offset, offset: start + i * .18 + offset + .12, velocity: 80,
})));
const transcribedWindows = [];
const localJob = await readTutorial({
  api: { pedagogie: {
    analyzeVideo: async () => ({ ok: true, implemented: true, readerRevision: IMAGE_READER_REVISION,
      rollRevision: ROLL_READING_REVISION, rollNotes: coveredRoll, geometry, video: { duration: 100 } }),
    transcribePiano: async (_path, { windows } = {}) => {
      transcribedWindows.push(windows);
      return { available: true, notes: coveredSound.filter(n =>
        !windows || windows.some(w => n.onset >= w.start && n.onset < w.start + w.duration)) };
    },
  } },
  path: '/test/rouleau.mp4', duration: 100, signal: new AbortController().signal, report: () => {},
});
assert.equal(transcribedWindows.length, 2, 'Les extraits d’un rouleau désaligné sont complétés');
assert(transcribedWindows[1].some(w => w.start <= 22.75 && w.start + w.duration >= 24));
assert(localJob.analysis.noteEvents.filter(n => n.start >= 22.75 && n.start < 25).every(n => n.velocitySource === 'sound'));
assert.deepEqual(localJob.analysis.noteEvents.map(({ midi, start, end }) => ({ midi, start, end })), coveredRoll);
