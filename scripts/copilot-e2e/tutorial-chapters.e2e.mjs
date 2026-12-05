import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import { IMAGE_READER_REVISION } from '../../src/pedagogie/tutorial-memory.js';

const root = createTestRoot('tutorial-chapters');
process.env.PYTHONDONTWRITEBYTECODE = '1';

const fixtureDir = path.join(root, 'home', 'PianoJazzChords');
await fs.mkdir(fixtureDir, { recursive: true });
const source = path.join(fixtureDir, 'chapitres.mp4');
const manual = path.join(fixtureDir, 'plages.mp4');
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=1:d=3710',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage', '-threads', '2', '-pix_fmt', 'yuv420p', source]);
execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', source, '-c', 'copy', '-metadata', 'title=Plages manuelles', manual]);

let server;
let app;
try {
  server = await createTestServer(root);
  app = await launchIsolatedApp({ root, width: 1920, height: 1022, devServer: true, devUrl: server.url });
  const { page } = app;
  const origin = new URL(server.url).origin;
  await page.setCacheEnabled(false);
  await page.setRequestInterception(true);
  page.on('request', async (request) => {
    const url = new URL(request.url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) {
      await request.abort();
      return;
    }
    if (url.pathname !== '/pedagogie/tutorial-reading.js') {
      await request.continue();
      return;
    }
    // Le MP4, la découpe IPC, la file, la persistance et l'UI sont réels.
    // Le relevé par morceau est factice afin de tester le parcours sans modèles.
    const original = await (await fetch(url)).text();
    const body = original.replace('export async function readTutorial(', 'async function readTutorialOriginal(') + `
      export async function readTutorial({ report, duration }) {
        window.clipDurations.push(duration);
        report({ progress: 0.6, step: 'Relevé de contrôle…' });
        await new Promise((resolve) => setTimeout(resolve, 750));
        return {
          analysis: {
            source: 'video', notesSource: 'image', imageReaderRevision: ${IMAGE_READER_REVISION},
            segments: [], noteEvents: [], stats: { duration },
          },
          narrationView: [], keyboard: { readable: true, kind: 'lit-keyboard' },
        };
      }
    `;
    assert.notEqual(body.indexOf('async function readTutorialOriginal('), -1);
    await request.respond({ contentType: 'application/javascript', body });
  });
  await page.reload({ waitUntil: 'load' });
  const chapters = page.locator('.passage-timeline-chapter');
  const chapterButtons = () => page.$$('.passage-timeline-chapter');
  const visible = (selector) => page.waitForSelector(selector, { visible: true });
  const submit = '#pedagogie-analyze-selection';
  const start = '#pedagogie-analysis-start';
  const end = '#pedagogie-analysis-end';
  const open = (file) => page.evaluate(async (file) => {
    const { openTutorialAnywhere } = await import('/ui/pedagogie-tab.js');
    openTutorialAnywhere(file);
  }, file);
  const waitCoverage = (file, expected) => page.waitForFunction((file, expected) =>
    window.tutorialEvents.some((job) => job.path === file && job.state === 'ready'
      && JSON.stringify(job.result.analysis.coverage) === JSON.stringify(expected)), {}, file, expected);

  await page.evaluate(async (file) => {
    const { getTutorialMemory } = await import('/pedagogie/tutorial-jobs.js');
    const api = window.electronAPI;
    const { key } = await api.media.fingerprint(file);
    const cuts = [0, 18, 1800, 2400, 2630, 2820, 3300, 3710];
    const titles = ['Intro', 'Theory and warmup', 'Gospel walk-ups and inversions from the original lesson',
      'Passing chords', 'Left hand pulse', 'Full progression', 'Closing remarks'];
    const memory = await getTutorialMemory();
    await memory.updateCard(file, {
      fingerprint: key, youtubeId: 'aj1t3K9MX8Q',
      chapters: titles.map((title, index) => ({ title, start: cuts[index], end: cuts[index + 1], source: 'youtube' })),
    });
    window.clipDurations = [];
    window.tutorialEvents = [];
    document.addEventListener('tutorial-job-change', ({ detail }) => window.tutorialEvents.push(detail));
  }, source);

  await open(source);
  await chapters.wait();
  await visible(submit);
  await page.waitForFunction(() => document.querySelector('#pedagogie-video-player').readyState >= 1);
  const buttons = await chapterButtons();
  assert.equal(buttons.length, 7);
  assert.equal(await page.$eval(submit, (button) => button.disabled), true);
  assert.equal(await page.$eval('#pedagogie-analyze-region', (button) => button.hidden), true);

  await buttons[1].focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await buttons[5].click();
  assert.deepEqual(await page.$$eval('.passage-timeline-chapter[aria-pressed=true]', (nodes) =>
    nodes.map((node) => node.querySelector('.passage-timeline-chapter-number').textContent)), ['3', '6']);
  const summary = await page.$eval('#pedagogie-analysis-summary', (node) => node.textContent);
  assert.equal(summary, '2 chapitres · 18 min · environ 46 min d’analyse');
  const metrics = await page.$$eval('.passage-timeline-chapter-cell', (nodes) => nodes.map((node) => {
    const rect = node.getBoundingClientRect();
    return { left: rect.left, right: rect.right, width: rect.width, height: rect.height,
      compact: getComputedStyle(node.querySelector('.passage-timeline-chapter-title')).display === 'none' };
  }));
  assert.equal(metrics[0].compact, true);
  assert.equal(metrics[0].width, 24);
  assert.ok(metrics.every((item, index) => item.height === 32
    && (!index || Math.abs(item.left - metrics[index - 1].right - 2) < 0.1)));
  assert.ok(Math.abs(metrics[2].width / metrics[5].width - 600 / 480) < 0.01);
  await page.screenshot({ path: path.join(root, '01-choix.png') });

  await page.click(submit);
  await page.waitForFunction(() => {
    const cell = document.querySelector('.passage-timeline-chapter-cell.is-reading');
    return cell && parseFloat(cell.style.getPropertyValue('--chapter-fill')) > 0;
  });
  await page.screenshot({ path: path.join(root, '02-progression.png') });
  const coverage = [{ start: 1800, end: 2400 }, { start: 2820, end: 3300 }];
  await waitCoverage(source, coverage);
  assert.deepEqual(await page.evaluate(() => window.clipDurations), [303, 303, 303, 183]);
  assert.equal(await page.$eval('#pedagogie-reading-inline span', (node) => node.textContent), 'Passages analysés : 30:00–40:00, 47:00–55:00');
  assert.equal(await page.$$('.passage-timeline-chapter[aria-pressed]').then((nodes) => nodes.length), 0);
  assert.deepEqual(await page.$$eval('.passage-timeline-chapter-cell.is-unread', (nodes) =>
    nodes.map((node) => node.querySelector('.passage-timeline-chapter-number').textContent)), ['1', '2', '4', '5', '7']);
  const after = await chapterButtons();
  await after[5].click();
  await page.waitForFunction(() => Math.abs(document.querySelector('#pedagogie-video-player').currentTime - 2820) < 2);
  await page.$eval('#pedagogie-video-player', (video) => video.pause());
  await after[3].hover();
  await page.screenshot({ path: path.join(root, '03-navigation.png') });
  await page.click('.passage-timeline-chapter-cell:nth-child(4) .passage-timeline-chapter-analyze');
  await waitCoverage(source, [{ start: 1800, end: 2630 }, { start: 2820, end: 3300 }]);
  assert.equal(await page.evaluate(() => window.clipDurations.at(-1)), 230);

  await open(manual);
  await visible('#pedagogie-analyze-region');
  await page.click('#pedagogie-analyze-region');
  await page.type(start, '0:05');
  await page.type(end, '11:10');
  assert.equal(await page.$eval('.passage-timeline-region', (node) => node.hidden), false);
  await page.click('#pedagogie-analysis-add');
  const track = await (await page.$('.passage-timeline-track')).boundingBox();
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + track.width * 1800 / 3710, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 2400 / 3710, y, { steps: 8 });
  await page.mouse.up();
  assert.match(await page.$eval(start, (input) => input.value), /^(29|30):/);
  assert.match(await page.$eval(end, (input) => input.value), /^(39|40):/);
  await page.click('#pedagogie-analysis-add');
  await page.click('#pedagogie-analysis-ranges li:nth-child(2) button');
  await page.type(start, '47:00');
  await page.type(end, '55:00');
  await page.click('#pedagogie-analysis-add');
  assert.deepEqual(await page.$$eval('#pedagogie-analysis-ranges li span', (nodes) => nodes.map((node) => node.textContent)),
    ['0:05–11:10', '47:00–55:00']);
  await page.screenshot({ path: path.join(root, '04-plages-manuelles.png') });
  await page.click(submit);
  await waitCoverage(manual, [{ start: 5, end: 670 }, { start: 2820, end: 3300 }]);
  console.log(`Port ${new URL(server.url).port} · captures 1920×1022 · ${root}`);
} finally {
  await app?.stop();
  await server?.close();
}
