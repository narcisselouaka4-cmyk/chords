import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import { fingerprintMedia } from '../../electron/tutorial-media.js';
import { packAnalysis, READING_REVISION } from '../../src/pedagogie/tutorial-memory.js';

const root = createTestRoot('tutorial-gallery');
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.PJC_YTDLP_NO_UPDATE = '1';
const files = path.join(root, 'home', 'PianoJazzChords');
const outside = path.join(root, 'home', 'Vidéos');
const library = path.join(files, 'Pedagogie', 'bibliotheque');
const memory = path.join(files, 'Pedagogie', 'memoire');
const profile = path.join(root, 'profile');
const bin = path.join(root, 'bin');
for (const dir of [outside, library, memory, profile, bin]) await fs.mkdir(dir, { recursive: true });

const external = path.join(outside, 'Noir.mp4');
const withChapters = path.join(library, 'Atelier gospel.mp4');
const withoutChapters = path.join(library, 'Accompagnement soul.mp4');
const missing = path.join(outside, 'Vidéo déplacée.mp4');
const copy = path.join(library, 'Copie du tuto.mp4');
const original = path.join(outside, 'Tuto jazz.mp4');
const added = path.join(outside, 'Nouvelle vidéo.mp4');
const youtube = path.join(outside, 'YouTube source.mp4');
const oldFolder = path.join(outside, 'Ancien dossier');
await fs.writeFile(path.join(profile, 'approved-external-paths.json'), JSON.stringify([outside]));

function makeVideo(file, duration, tint, keys) {
  const keyBoxes = keys.map((at) => `drawbox=x=${at}:y=113:w=27:h=55:color=${tint}:t=fill`);
  const filters = ['drawbox=x=0:y=112:w=320:h=68:color=0xE9E5EB:t=fill',
    ...keyBoxes, 'drawgrid=width=29:height=180:thickness=1:color=0x1B1922',
    ...[21, 50, 108, 137, 166, 224, 253, 311].map((at) => `drawbox=x=${at}:y=112:w=15:h=38:color=0x191521:t=fill`)];
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${tint}:s=320x180:r=1:d=${duration}`,
    '-vf', filters.join(','), '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'stillimage',
    '-threads', '1', '-pix_fmt', 'yuv420p', file]);
}
makeVideo(external, 24, '0x6B527D', [58, 145, 232]);
makeVideo(withChapters, 3710, '0x55836F', [29, 116, 203]);
makeVideo(withoutChapters, 3670, '0x9E666C', [0, 87, 203]);
makeVideo(missing, 31, '0x69556A', [58, 116, 232]);
makeVideo(original, 12, '0x557683', [29, 145, 232]);
makeVideo(added, 13, '0x806579', [0, 87, 174]);
makeVideo(youtube, 16, '0x907451', [58, 145, 261]);
await fs.copyFile(original, copy);

const chords = (minor = false) => Array.from({ length: 12 }, (_, i) => ({
  start: i * 2, end: i * 2 + 2, chord: { resolved: true, label: (minor ? ['Dm', 'Gm', 'Bb', 'A7'] : ['C', 'F', 'G', 'Am'])[i % 4] },
}));
const grid = (duration, minor) => ({
  source: 'audio', readingRevision: READING_REVISION, stats: { duration, segmentCount: 12 },
  segments: chords(minor), noteEvents: [],
});
const cards = {};
async function seed(file, title, duration, { coverage, chapters, minor = false, indexed = true } = {}) {
  const stat = await fingerprintMedia(file, async () => duration);
  const analysis = { ...grid(duration, minor), coverage, chapters };
  const saved = { ...packAnalysis({ path: file, stat, analysis, key: minor ? 'Dm' : 'C' }, new Date('2026-12-07T10:00:00Z')),
    mediaKey: stat.key, fingerprint: stat.key, title, duration };
  await fs.writeFile(path.join(memory, stat.key.replace(':', '') + '.json'), JSON.stringify(saved));
  if (indexed) cards[file] = { mediaKey: stat.key, fingerprint: stat.key, title, duration, analyzedAt: saved.savedAt };
}
await seed(external, 'Noir', 24, { indexed: false });
await seed(withChapters, 'Atelier gospel', 3710, {
  coverage: [{ start: 0, end: 720 }],
  chapters: [0, 360, 720, 1800, 2600, 3300, 3710].slice(0, -1).map((start, i) => ({
    start, end: [360, 720, 1800, 2600, 3300, 3710][i], source: 'youtube',
  })),
});
await seed(withoutChapters, 'Accompagnement soul', 3670, {
  coverage: [{ start: 0, end: 720 }], minor: true,
});
await seed(original, 'Tuto jazz', 12);
await seed(missing, 'Vidéo déplacée', 31);
const relocated = path.join(outside, 'Retrouvée.mp4');
await fs.rename(missing, relocated);
await fs.writeFile(path.join(memory, 'index.json'), JSON.stringify({ version: 1, cards }));

await fs.writeFile(path.join(bin, 'yt-dlp'), '#!' + process.execPath + '\n'
  + "const fs = require('node:fs'); const args = process.argv.slice(2);"
  + "fs.copyFileSync(process.env.PJC_GALLERY_YOUTUBE_SOURCE, args[args.indexOf('--output') + 1]);"
  + "console.log('PJC_INFO \"axXjwjwnrVE\" 16 \"Démo YouTube\"');\n", { mode: 0o755 });
process.env.PATH = bin + path.delimiter + process.env.PATH;
process.env.PJC_GALLERY_YOUTUBE_SOURCE = youtube;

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
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) return request.abort();
    const replacements = {
      '/pedagogie/tutorial-reading.js': ['export async function readTutorial(', 'async function readOriginalTutorial(',
        `export async function readTutorial({ duration, report }) {
          report({ state: 'reading', progress: 0.5 });
          await new Promise((resolve) => setTimeout(resolve, 600));
          return { analysis: { ...${JSON.stringify(grid(24))}, stats: { duration, segmentCount: 12 } },
            key: 'C', narrationView: [], keyboard: { readable: false, kind: 'no-lit-keyboard' } };
        }`],
      '/pedagogie/copilot-attach.js': ['await getElectron()?.studio?.selectVideoFile?.()', 'window.galleryFixturePicked', ''],
      '/pedagogie/tutorial-jobs.js': ['await api?.studio?.selectVideoFile?.()', 'window.galleryFixturePicked', ''],
    };
    const replacement = replacements[url.pathname];
    if (!replacement) return request.continue();
    const source = await (await fetch(url)).text();
    const [find, replace, add] = replacement;
    assert.ok(source.includes(find));
    return request.respond({ contentType: 'application/javascript', body: source.replace(find, replace) + '\n' + add });
  });
  await page.reload({ waitUntil: 'load' });
  await page.evaluate((folder) => localStorage.setItem('piano-jazz-tutorial-folder', folder), oldFolder);
  const visible = (selector) => page.waitForSelector(selector, { visible: true });
  const card = (file) => `.pedago-card[data-path="${file}"]`;
  const meta = (file) => page.$eval(card(file) + ' .pedago-card-meta', (node) => node.textContent);
  const enterGallery = async () => {
    await page.click('.tab-btn[data-tab="copilot"]');
    if (await page.$eval('#pedagogie-home', (home) => !home.hidden && home.getClientRects().length > 0)) return;
    await visible('.copilot-tuto-btn');
    await page.click('.copilot-tuto-btn');
    await visible('#pedagogie-home');
  };
  await enterGallery();
  await visible(card(external) + ' img');
  await visible(card(withChapters));
  assert.match(await meta(external), /^Prêt · analysé le 7 décembre$/);
  assert.equal(await meta(withChapters), 'Analysé : 2 chapitres sur 6');
  assert.equal(await meta(withoutChapters), 'Analysé : 12 min sur 61');
  assert.equal(await meta(missing), 'Vidéo introuvable');
  assert.equal(await page.$eval(card(external) + ' .pedago-card-harmony', (node) => node.textContent), 'Do majeur · I IV V vi');
  assert.equal(await page.$eval(card(withoutChapters) + ' .pedago-card-harmony', (node) => node.textContent), 'Ré mineur · i iv VI V');
  assert.equal(await page.$eval(card(external) + ' .pedago-card-duration', (node) => node.textContent), '0:24');
  await visible(card(copy));
  assert.equal(await page.$(card(original)), null);
  assert.equal(await page.$eval('#pedagogie-home-grid', (grid) => grid.lastElementChild.id), 'pedagogie-gallery-add');
  await visible('.pedago-legacy-dismiss');
  await page.click('.pedago-legacy-dismiss');
  await visible('#pedagogie-gallery-options summary');
  await page.click('#pedagogie-gallery-options summary');
  await visible('#pedagogie-gallery-options-menu button');
  await page.click('#pedagogie-gallery-options summary');
  await page.reload({ waitUntil: 'load' });
  await enterGallery();
  await visible('#pedagogie-gallery-options summary');
  await visible(card(external) + ' img');
  assert.equal(await page.$('.pedago-legacy-dismiss'), null);
  for (const theme of ['light', 'dark']) {
    await page.click(`[data-theme-choice="${theme}"]`);
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, {}, theme);
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [1920, 1022]);
    await page.screenshot({ path: path.join(root, `galerie-${theme}.png`) });
  }

  await page.click(card(external));
  await visible('.copilot-tuto-gallery');
  await page.waitForFunction(() => document.getElementById('pedagogie-video-player')?.readyState >= 1);
  assert.equal(await page.$eval('#pedagogie-title', (node) => node.textContent), 'Noir');
  await page.click('.copilot-tuto-gallery');
  await visible(card(missing));
  await page.evaluate((file) => { window.galleryFixturePicked = file; }, relocated);
  await page.click(card(missing) + ' button');
  await visible(card(relocated));
  assert.equal(await page.$(card(missing)), null);

  const plus = '#pedagogie-gallery-add-btn';
  const menu = '#pedagogie-gallery-add-menu';
  await page.click(plus);
  assert.deepEqual(await page.$$eval(menu + ' .copilot-plus-label', (items) => items.map((item) => item.textContent)), ['Vidéo MP4', 'Lien YouTube']);
  await page.evaluate((file) => { window.galleryFixturePicked = file; }, added);
  await page.click(menu + ' button:first-child');
  await visible(card(added));
  await page.waitForFunction((selector) => /Analyse en (cours|attente)/.test(document.querySelector(selector)?.textContent), {}, card(added));
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent.includes('Prêt'), {}, card(added));
  await page.click(plus);
  await page.click(menu + ' button:nth-child(2)');
  await page.type(menu + ' input', 'https://www.youtube.com/watch?v=axXjwjwnrVE');
  await page.click(menu + ' button[type="submit"]');
  await page.waitForFunction(() => [...document.querySelectorAll('.pedago-card')].some((node) =>
    node.textContent.includes('Démo YouTube') && node.textContent.includes('Prêt')));
  const chatCount = await page.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).getConversationAttachments().length);
  assert.equal(chatCount, 0);
  console.log(`Galerie vérifiée sur ${server.url} : états, ouverture, dédoublonnage, reprise, ajout MP4 et YouTube.`);
} finally {
  await app?.stop();
  await server?.close();
  // PJC_E2E_KEEP préserve les captures, pas les profils ni les fichiers de travail.
  await Promise.all(['home', 'profile', 'tmp', 'vite-cache', 'bin'].map((name) =>
    fs.rm(path.join(root, name), { recursive: true, force: true })));
}
