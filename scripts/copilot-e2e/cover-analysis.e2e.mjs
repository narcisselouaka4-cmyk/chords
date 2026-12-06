import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import { IMAGE_READER_REVISION, READING_REVISION, memoryKey, packAnalysis } from '../../src/pedagogie/tutorial-memory.js';

const root = createTestRoot('cover-analysis');
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.HF_HUB_OFFLINE = '1';
const project = path.join(root, 'home', 'PianoJazzChords');
const library = path.join(project, 'Pedagogie', 'bibliotheque');
const memory = path.join(project, 'Pedagogie', 'memoire');
await fs.mkdir(library, { recursive: true });
await fs.mkdir(memory, { recursive: true });
const video = path.join(library, 'Cover synthétique.mp4');
const duration = 84;
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=320x180:r=8:d=${duration}`,
  '-c:v', 'libx264', '-threads', '2', '-pix_fmt', 'yuv420p', video]);
const labels = ['Cmaj7', 'F', 'G7', 'Am'];
const shapes = [[55, 60, 64, 71], [53, 57, 60], [55, 59, 62, 65], [57, 60, 64]];
const segments = [];
const noteEvents = [];
for (let index = 0; index < duration / 3; index++) {
  const start = index * 3;
  const shift = index >= 12 && index < 20 ? 1 : 0;
  const chord = (shift ? ['Dbmaj7', 'Gb', 'Ab7', 'Bbm'] : labels)[index % 4];
  const midis = shapes[index % 4].map((note) => note + shift);
  segments.push({ start, end: start + 3, midis, chord: { label: chord, resolved: true } });
  noteEvents.push(...midis.map((midi) => ({ midi, hand: 'rh', start, end: start + 2.9, velocity: .7 })));
}
const analysis = { source: 'video', notesSource: 'image', readingRevision: READING_REVISION,
  imageReaderRevision: IMAGE_READER_REVISION, segments, noteEvents, stats: { duration },
  coverage: [{ start: 0, end: duration }], activity: [{ start: 0, end: duration, kind: 'joue' }] };
const packed = packAnalysis({ path: video, analysis, key: 'C', stat: await fs.stat(video) });
await fs.writeFile(path.join(memory, `${memoryKey(video)}.json`), JSON.stringify(packed));
await fs.writeFile(path.join(memory, 'index.json'), JSON.stringify({ version: 1, cards: {
  [video]: { duration, analyzedAt: packed.savedAt },
} }));

let server;
let app;
try {
  server = await createTestServer(root);
  app = await launchIsolatedApp({ root, width: 1920, height: 1022, devServer: true, devUrl: server.url });
  const { page } = app;
  const blocked = [];
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === new URL(server.url).origin || ['blob:', 'data:', 'pjc-tutorial:'].includes(url.protocol)) return void request.continue();
    blocked.push(url.hostname);
    void request.abort();
  });
  const send = async (text) => {
    await page.$eval('#copilot-input', (input, message) => {
      input.value = message;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('copilot-send-btn').click();
    }, text);
  };
  const openCopilot = () => page.waitForFunction(() => {
    if (document.documentElement.dataset.appTab === 'copilot') return true;
    document.querySelector('.tab-btn[data-tab="copilot"]')?.click();
    return false;
  }, { polling: 150 });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('pjc.copilot.conversations') || '{}').lastId);
  await openCopilot();
  await page.evaluate(async (file) => {
    const { addConversationAttachment } = await import('/pedagogie/copilot-tab.js');
    await addConversationAttachment({ kind: 'tutorial', title: 'Cover synthétique', status: 'ready', ref: { key: file, path: file } });
  }, video);
  await send('Analyse cette cover');
  await page.waitForSelector('.cover-analysis', { visible: true });
  const card = await page.$eval('.cover-analysis', (node) => node.innerText);
  assert.match(card, /Do majeur/);
  assert.match(card, /Ré♭ majeur de/);
  assert.match(card, /Drop 2/);
  assert.equal(await page.$eval('.has-cover-analysis .tr-message-content', (node) => node.querySelectorAll('p, .copilot-chip').length), 0);

  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.getElementById('copilot-chat-area')?.style.display === 'flex');
  await openCopilot();
  await page.waitForSelector('.cover-analysis', { visible: true });
  assert.equal(await page.$eval('.cover-analysis', (node) => node.innerText), card);
  await page.$$eval('.cover-part', (buttons) => buttons.find((button) => button.title.includes('Ré♭')).click());
  await page.waitForFunction(() => {
    const video = document.querySelector('#pedagogie-video-player');
    return video.paused && Math.abs(video.currentTime - 36) < 0.1;
  });

  const setTheme = async (theme) => {
    await page.click(`[data-theme-choice="${theme}"]`);
    await page.waitForFunction((value) => document.documentElement.dataset.theme === value, {}, theme);
  };
  const clickDrop = () => page.$$eval('.cover-technique', (buttons) => buttons.find((button) => button.textContent === 'Drop 2').click());
  const visibleLine = () => page.waitForSelector('#cover-keyboard > [data-scope]:not([hidden])', { visible: true });
  for (const theme of ['light', 'dark']) {
    await setTheme(theme);
    await clickDrop();
    await visibleLine();
    await page.waitForFunction(() => {
      const video = document.querySelector('#pedagogie-video-player');
      return video.currentTime > .6 && document.querySelector('#keyboard-container .note[data-technique-family]');
    });
    assert.ok(await page.$eval('#pedagogie-video-player', (node) => !node.paused && node.currentTime < 4));
    const geometry = await page.evaluate(() => {
      const row = document.querySelector('#cover-keyboard').getBoundingClientRect();
      const label = document.querySelector('#cover-keyboard [data-scope]:not([hidden])').getBoundingClientRect();
      const keybed = document.querySelector('#keyboard-container').getBoundingClientRect();
      return { row: row.toJSON(), label: label.toJSON(), keybed: keybed.toJSON() };
    });
    assert.equal(geometry.row.height, 22);
    assert.ok(Math.abs(geometry.row.bottom - geometry.keybed.top) < 1);
    assert.ok(geometry.label.left >= geometry.row.left && geometry.label.right <= geometry.row.right);
    await page.screenshot({ path: path.join(root, `analyse-video-${theme}.png`) });
    await page.$eval('#pedagogie-video-player', (node) => node.pause());
    await page.waitForSelector('#cover-keyboard', { hidden: true });
  }
  await clickDrop();
  await visibleLine();
  await page.$eval('#keyboard-collapse-btn', (button) => button.click());
  await page.waitForSelector('#cover-keyboard', { hidden: true });
  await page.$eval('#keyboard-collapse-btn', (button) => button.click());
  await visibleLine();
  await page.$eval('#pedagogie-video-player', (node) => { node.playbackRate = 1.5; node.currentTime = 6; });
  await page.waitForFunction(() => document.querySelector('#pedagogie-video-player').currentTime > 6);
  await page.waitForFunction(() => {
    const video = document.querySelector('#pedagogie-video-player');
    return video.paused && video.currentTime >= 8 && video.currentTime < 9;
  });
  await send('Rejoue le passage de 0:00 à 0:08');
  await page.waitForSelector('.copilot-example-play', { visible: true });
  await visibleLine();
  assert.equal(await page.$eval('#pedagogie-video-player', (node) => node.paused), true);
  await page.click('.copilot-example-play');
  await page.waitForSelector('#cover-keyboard', { hidden: true });
  assert.equal(blocked.some((host) => /groq|openai|ollama|anthropic/i.test(host)), false);
  console.log('Analyse locale, rechargement, plan, extrait borné, clavier replié, rejeu et captures 1920×1022 réussis.');
} finally {
  await app?.stop();
  await server?.close();
}
