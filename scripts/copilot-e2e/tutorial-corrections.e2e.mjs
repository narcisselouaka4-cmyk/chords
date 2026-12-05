// Parcours synthétique uniquement : aucune donnée ni clé réelle.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { memoryKey, packAnalysis } from '../../src/pedagogie/tutorial-memory.js';
import { createTestRoot, launchIsolatedApp, configureMockProvider } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';
const root = createTestRoot('task4', process.argv[2]);
const home = path.join(root, 'home');
const dir = path.join(home, 'PianoJazzChords', 'Pedagogie');
fs.mkdirSync(path.join(dir, 'bibliotheque'), { recursive: true });
fs.mkdirSync(path.join(dir, 'memoire'), { recursive: true });
const tuto = path.join(dir, 'bibliotheque', 'Pianiste-synthetique.mp4');
execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=640x360:r=30:d=40', '-f', 'lavfi',
  '-i', 'sine=frequency=440:duration=40', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', tuto], { stdio: 'ignore' });
const notes = Array.from({ length: 30 }, (_, i) => ({ note: 60 + i % 8, start: i * .5, end: i * .5 + .3, velocity: .7 }));
const analysis = { source: 'audio', readingRevision: 11, duration: 40, segments: [{ start: 0, end: 40, chord: { label: 'C' } }], noteEvents: notes };
const packed = packAnalysis({ path: tuto, analysis, stat: fs.statSync(tuto), key: 'C' });
fs.writeFileSync(path.join(dir, 'memoire', `${memoryKey(tuto)}.json`), JSON.stringify(packed));
fs.writeFileSync(path.join(dir, 'memoire', 'index.json'), JSON.stringify({ version: 1, cards: { [tuto]: { duration: 40, analyzedAt: packed.savedAt } } }));
const example = { kind: 'tutorial', source: { kind: 'passage vidéo' }, title: 'Passage synthétique', subtitle: '30 notes jouées par le pianiste', tempo: 60,
  tutorialStart: 2, tutorialEnd: 17, tutorialPath: tuto, beats: 15, timeMap: [[0, 2], [15, 17]],
  events: notes.flatMap((n) => [{ type: 'noteOn', time: n.start, note: n.note, velocity: .7 },
    { type: 'noteOff', time: n.end, note: n.note }]) };
const conv = path.join(home, 'PianoJazzChords', 'PedagogieCopilot'); fs.mkdirSync(conv, { recursive: true });
fs.writeFileSync(path.join(conv, 'conv_8000_tuto.json'), JSON.stringify({ version: 2, tutorialPath: tuto,
  updatedAt: new Date().toISOString(), messages: [{ role: 'user', content: 'Rejoue-le au piano.' },
    { role: 'assistant', content: 'Voici le passage du pianiste.', toolResult: { example } }] }));
fs.writeFileSync(path.join(conv, 'conv_8001_transpose.json'), JSON.stringify({ version: 2, tutorialPath: tuto,
  updatedAt: new Date().toISOString(), messages: [{ role: 'user', content: 'Transpose-le en Fa.' },
    { role: 'assistant', content: 'Voici le passage transposé.', toolResult: { example: { ...example,
      tutorialTranspose: 5, subtitle: '30 notes jouées par le pianiste · transposées de +5 demi-tons' } } }] }));
const mock = await startMockProvider();
const app = await launchIsolatedApp({ root, width: 1920, height: 1022 }).catch(async (error) => {
  await mock.close();
  throw error;
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(name, ok, detail || ''); };
try {
  app.page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await configureMockProvider(app, { baseUrl: mock.url });
  await app.page.click('button[data-view="pedagogie"]'); await sleep(1000);
  await app.page.click('.pedago-card'); await sleep(1800);
  check('Copilote déployé par défaut', await app.page.$eval('#pedagogie-copilot-panel', (e) => !e.inert));
  check('Trois étiquettes permanentes', await app.page.$$eval('#tutorial-permanent-actions button', (es) => es.length === 3));
  await app.page.screenshot({ path: path.join(root, 'ouverture-tuto.png') });
  await app.page.$eval('[data-astra-open="copilot-history-drawer"]', (e) => e.click()); await sleep(400);
  await app.page.evaluate(() => [...document.querySelectorAll('#copilot-history-list .copilot-history-card')]
    .find((c) => c.querySelector('.copilot-history-title')?.textContent.startsWith('Rejoue-le'))
    ?.querySelector('.copilot-history-open')?.click()); await sleep(700);
  await app.page.evaluate(() => {
    window.task4States = []; document.addEventListener('copilot-example-state', ({ detail }) => window.task4States.push(detail));
  });
  await app.page.$eval('#pedagogie-video-player', (v) => v.play()); await sleep(800);
  check('Vidéo seule sans départ du lecteur piano', await app.page.evaluate(() => !window.task4States.some((s) => s.playing)));
  await app.page.$eval('#pedagogie-video-player', (v) => v.pause());
  await app.page.click('.copilot-example-play'); await sleep(700);
  check('Rejeu seul sans départ vidéo', await app.page.$eval('#pedagogie-video-player', (v) => v.paused));
  check('Lecteur complet présent', await app.page.$eval('.copilot-example-transport', (e) => !e.hidden && !!e.querySelector('input[type="range"]')));
  await app.page.click('.copilot-example-play');
  await app.page.click('[data-action="video-link"]');
  check('Liaison visiblement cochée', await app.page.$eval('[data-action="video-link"]', (e) => e.getAttribute('aria-pressed') === 'true'));
  await app.page.click('.copilot-example-play'); await sleep(800);
  check('Rejeu lié lance vidéo muette', await app.page.$eval('#pedagogie-video-player', (v) => !v.paused && v.muted));
  await app.page.evaluate(() => document.dispatchEvent(new CustomEvent('copilot-example-control', {
    detail: { id: document.querySelector('.copilot-example').dataset.exampleId, action: 'pause' },
  })));
  await sleep(300);
  await app.page.$eval('#pedagogie-video-player', (v) => { v.currentTime = 5; return v.play(); }); await sleep(800);
  check('Vidéo liée relance le piano', await app.page.$eval('.copilot-example', (e) => e.classList.contains('is-playing') && !e.classList.contains('is-paused')));
  await app.page.click('[data-action="video-link"]');
  await app.page.click('#pedagogie-copilot-collapse'); await sleep(200);
  check('Déployer visible après repli', await app.page.$eval('#pedagogie-copilot-open', (e) => e.getBoundingClientRect().width > 0 && e.textContent.includes('Déployer')));
  await app.page.screenshot({ path: path.join(root, 'copilote-replie.png') });
  await app.page.click('#pedagogie-copilot-open');
  for (const [width, height] of [[1920, 1022], [1280, 800]]) {
    await app.page.setViewport({ width, height });
    for (const theme of ['dark', 'light']) {
      await app.page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await sleep(250);
      await app.page.screenshot({ path: path.join(root, `${width}-${theme}.png`) });
    }
  }
  await app.page.click('#pedagogie-options-btn');
  await app.page.evaluate(() => [...document.querySelectorAll('#pedagogie-options-menu button')].find((e) => e.textContent.startsWith('Superposer'))?.click());
  const measures = [];
  for (let i = 0; i < 20; i++) { await sleep(500); measures.push(await app.page.$eval('.pedagogie-dev-superposition', (p) => ({ mean: +p.dataset.mean, max: +p.dataset.max, totalMean: +p.dataset.totalMean, totalMax: +p.dataset.totalMax }))); }
  check('Superposition pendant dix secondes', measures.length === 20, measures);
  await app.page.screenshot({ path: path.join(root, 'superposition.png') });
  await app.page.click('.pedagogie-dev-superposition button');
  await app.page.$eval('[data-astra-open="copilot-history-drawer"]', (e) => e.click()); await sleep(300);
  await app.page.evaluate(() => [...document.querySelectorAll('#copilot-history-list .copilot-history-card')]
    .find((c) => c.querySelector('.copilot-history-title')?.textContent.startsWith('Transpose-le'))
    ?.querySelector('.copilot-history-open')?.click()); await sleep(600);
  check('Rejeu transposé : liaison grisée avec raison', await app.page.$eval('[data-action="video-link"]',
    (e) => e.getAttribute('aria-disabled') === 'true' && e.title.includes('Rejeu transposé')));
  await app.page.screenshot({ path: path.join(root, 'transpose.png') });
} catch (e) { check('Parcours terminé', false, e.stack); await app.page.screenshot({ path: path.join(root, 'failure.png') }); }
finally { fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(results, null, 2)); await app.stop(); await mock.close(); }
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
