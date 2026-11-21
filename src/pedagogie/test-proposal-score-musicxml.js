// Contrat de l'export : partition équilibrée, hauteurs et durées du modèle conservées.
import assert from 'node:assert/strict';
import { buildProposalScore } from './proposal-score-model.js';
import { proposalScoreMusicXML } from './proposal-score-musicxml.js';
const events = [48, 60, 63, 67].flatMap((note) => [{ type: 'noteOn', note, time: 0 }, { type: 'noteOff', note, time: 6 }]);
const score = buildProposalScore({ events, writtenTempo: 104, chordLabels: [{ at: 0, name: 'Cm7' }, { at: 2, name: 'Texte < & " >' }] });
score.keySignature = { fifths: -3 };
const xml = proposalScoreMusicXML(score, { title: 'Titre < & " >' });
const stack = [];
for (const tag of xml.matchAll(/<([^>]+)>/g)) {
  const token = tag[1];
  if (token.startsWith('?') || token.startsWith('!') || token.endsWith('/')) continue;
  const name = token.replace(/^\//, '').split(/\s/)[0];
  if (token.startsWith('/')) assert.equal(stack.pop(), name); else stack.push(name);
}
assert.equal(stack.length, 0);
assert.match(xml, /score-partwise version="4.0"/);
assert.match(xml, /<part-name>Piano<\/part-name>/);
assert.match(xml, /<fifths>-3<\/fifths>/);
assert.match(xml, /<sign>G<\/sign><line>2/);
assert.match(xml, /<sign>F<\/sign><line>4/);
assert.match(xml, /<sound tempo="104"/);
assert.match(xml, /<tie type="start"/); assert.match(xml, /<tied type="stop"/);
assert.match(xml, /<chord\/>/); assert.match(xml, /<rest\/>/);
assert.match(xml, /<kind>minor-seventh<\/kind>/);
assert.match(xml, /Texte &lt; &amp; &quot; &gt;/);
assert.match(xml, /Titre &lt; &amp; &quot; &gt;/);
for (const measure of xml.matchAll(/<measure\b[^>]*>([\s\S]*?)<\/measure>/g)) {
  assert.match(measure[1], /<backup><duration>16<\/duration><\/backup>/);
  for (const staff of [1, 2]) {
    let duration = 0;
    for (const note of measure[1].matchAll(/<note>([\s\S]*?)<\/note>/g)) {
      if (!note[1].includes(`<staff>${staff}</staff>`) || note[1].includes('<chord/>')) continue;
      duration += Number(/<duration>(\d+)<\/duration>/.exec(note[1])[1]);
    }
    assert.equal(duration, 16, `Durée de la portée ${staff}`);
  }
}
console.log('MusicXML : balises, mesures, deux portées, armure, tempo, liaisons, accords et échappement vérifiés.');
const { exportProposalScore } = await import('./proposal-score-export.js');
let picked, saved;
const destination = await exportProposalScore(score, { title: 'Titre / essai', files: { saveDialog: async (options) => { picked = options; return '/isolated/export.musicxml'; }, writeFile: async (file, text) => { saved = { file, text }; } } });
assert.equal(destination, '/isolated/export.musicxml');
assert.match(picked.defaultPath, /^Titre - essai-.*\.musicxml$/);
assert.equal(saved.file, destination); assert.match(saved.text, /<score-partwise/);
assert.equal(await exportProposalScore(score, { files: { saveDialog: async () => null, writeFile: async () => assert.fail('annulation') } }), null);
await assert.rejects(() => exportProposalScore(score, { files: {} }), /indisponible/);
console.log('Export : choix du nom, écriture, annulation et environnement indisponible vérifiés.');
