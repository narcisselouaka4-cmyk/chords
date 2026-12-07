import assert from 'node:assert/strict';
import { getTutorialMemory, listGalleryTutorials, locateGalleryTutorial } from './tutorial-jobs.js';
import { READING_REVISION, packAnalysis } from './tutorial-memory.js';
import { summarizeTutorial } from './tutorial-gallery-summary.js';

const segments = (loop) => [...loop, ...loop, ...loop].map((label, index) => ({
  start: index * 2, end: (index + 1) * 2, chord: { label, resolved: true },
}));
const grid = segments(['C', 'F', 'G', 'Am']);
const summary = (extras, chapters, key = 'C') => summarizeTutorial({
  analysis: { segments: grid, ...extras }, key,
}, 3710, chapters);
assert.deepEqual(summary({ coverage: [{ start: 0, end: 720 }] }), {
  partial: 'Analysé : 12 min sur 61', harmony: 'Do majeur · I IV V vi',
});
const chapters = [
  { start: 0, end: 360 }, { start: 360, end: 720 }, { start: 720, end: 3710 },
];
assert.equal(summary({ coverage: [{ start: 0, end: 720 }] }, chapters).partial, 'Analysé : 2 chapitres sur 3');
assert.equal(summary({ coverage: [{ start: 0, end: 719 }] }, chapters).partial, 'Analysé : 1 chapitre sur 3');
assert.equal(summary({ coverage: [{ start: 0, end: 720 }] }, [{ start: 0, end: 720, source: 'inferred' }]).partial, 'Analysé : 12 min sur 61');
assert.equal(summary({ coverage: [{ start: 0, end: 3710 }] }).partial, '');
assert.equal(summary({ segments: [] }).harmony, '');
assert.equal(summary({ segments: segments(['Dm', 'Gm', 'Bb', 'A7']) }, [], 'Dm').harmony, 'Ré mineur · i iv VI V');

const external = '/ailleurs/Noir.mp4';
const orphan = '/ailleurs/Sans fiche.mp4';
const copy = '/bibliotheque/Une copie.mp4';
const misplaced = '/ailleurs/Initial.mp4';
const moved = '/autre dossier/Déplacé.mp4';
const stored = () => ({ size: 500, mtimeMs: 1000, duration: 24 });
const fingerprints = new Map([
  [external, { ...stored(), key: `media:${'a'.repeat(64)}` }],
  [orphan, { ...stored(), key: `media:${'b'.repeat(64)}` }],
  [moved, { ...stored(), key: `media:${'c'.repeat(64)}` }],
]);
const disk = new Map();
let writes = 0;
let choice;
const api = {
  files: {
    homeDir: async () => '/test',
    ensureDir: async () => {},
    readFile: async (path) => disk.get(path),
    writeFile: async (path, data) => { writes++; disk.set(path, data); },
    readDir: async (dir) => [...disk.keys()].filter((path) => path.startsWith(dir + '/')).map((path) => ({
      name: path.slice(dir.length + 1), isFile: true,
    })),
  },
  media: {
    fingerprint: async (path) => {
      if (!fingerprints.has(path)) throw new Error('ENOENT');
      return fingerprints.get(path);
    },
  },
  studio: { selectVideoFile: async () => choice },
};
const memory = await getTutorialMemory(api);
const analysis = { segments: grid, stats: { duration: 24 }, source: 'audio', readingRevision: READING_REVISION };
const media = (path) => {
  const { key, duration } = fingerprints.get(path);
  return { key, fingerprint: key, duration };
};
await memory.saveAnalysis({ path: external, stat: stored(), analysis, key: 'C', media: media(external) });
await memory.updateCard(external, { name: 'Noir', thumb: 'data:image/jpeg;base64,AAAA' });
await memory.saveAnalysis({ path: misplaced, stat: stored(), analysis, media: media(moved) });
const orphanSaved = { ...packAnalysis({ path: orphan, stat: stored(), analysis }), mediaKey: media(orphan).key, ...media(orphan) };
disk.set(memory.analysisPath(orphan, orphanSaved.mediaKey), JSON.stringify(orphanSaved));
const list = (files = []) => listGalleryTutorials(files.map((path) => ({ path })), api);
const first = await list();
assert.equal(first.length, 3);
const outside = first.find(({ path }) => path === external);
assert.equal(outside.card.name, 'Noir');
assert.equal(outside.card.duration, 24);
assert.ok(outside.card.thumb);
assert.equal(outside.card.gallery.harmony, 'Do majeur · I IV V vi');
assert.equal(first.find(({ path }) => path === orphan).card.analyzedAt, orphanSaved.savedAt);
assert.equal(first.find(({ path }) => path === misplaced).missing, true);
const count = writes;
await list();
assert.equal(writes, count, 'la galerie relit les résumés sans les recalculer ni les réécrire');

fingerprints.set(copy, { ...fingerprints.get(external), mtimeMs: 1100 });
const dedup = await list([copy]);
assert.equal(dedup.length, 3);
assert.equal(dedup.find(({ path }) => path === copy).card.name, 'Noir');
assert.ok(!dedup.some(({ path }) => path === external));
fingerprints.delete(external);
assert.equal((await list([copy])).find(({ path }) => path === copy).card.gallery.harmony, 'Do majeur · I IV V vi');

const missing = first.find(({ path }) => path === misplaced);
choice = orphan;
await assert.rejects(() => locateGalleryTutorial(missing, api), /ne correspond pas/);
choice = null;
assert.equal(await locateGalleryTutorial(missing, api), null);
choice = { filePath: moved };
assert.equal(await locateGalleryTutorial(missing, api), moved);
assert.equal((await list()).find(({ path }) => path === moved).card.analyzedAt, missing.card.analyzedAt);
assert.ok(!(await list()).some(({ path }) => path === misplaced));
console.log('Galerie : résumés, relevés hors bibliothèque, déduplication et rattachement validés.');
