import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestServer } from './dev-server.mjs';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import { fingerprintMedia } from '../../electron/tutorial-media.js';
import { IMAGE_READER_REVISION, packAnalysis, READING_REVISION } from '../../src/pedagogie/tutorial-memory.js';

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
const techniqueVideo = path.join(outside, 'Techniques synthétiques.mp4');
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
makeVideo(techniqueVideo, 24, '0x486778', [58, 87, 116, 203]);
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
async function seed(file, title, duration, { coverage, chapters, minor = false, indexed = true, techniques = false } = {}) {
  const stat = await fingerprintMedia(file, async () => duration);
  const analysis = { ...grid(duration, minor), coverage, chapters };
  if (techniques) {
    analysis.source = 'video';
    analysis.imageReaderRevision = IMAGE_READER_REVISION;
    analysis.coverage = [{ start: 0, end: duration }];
    analysis.noteEvents = [60, 61, 63, 67].map((midi) => ({ midi, hand: 'rh', start: 1, end: 7, velocity: 80 }));
  }
  const saved = { ...packAnalysis({ path: file, stat, analysis, key: minor ? 'Dm' : 'C' }, new Date('2026-12-07T10:00:00Z')),
    mediaKey: stat.key, fingerprint: stat.key, title, duration };
  await fs.writeFile(path.join(memory, stat.key.replace(':', '') + '.json'), JSON.stringify(saved));
  if (indexed) cards[file] = { mediaKey: stat.key, fingerprint: stat.key, title, duration, analyzedAt: saved.savedAt };
}
await seed(external, 'Noir', 24, { indexed: false });
await seed(techniqueVideo, 'Techniques synthétiques', 24, { techniques: true });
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
    if (url.pathname === '/main.js') {
      let source = await (await fetch(url)).text();
      for (const callback of ['onDeviceConnected', 'onPortLost']) {
        const needle = `window.electronAPI.midi.${callback}?.((event) =>`;
        assert.ok(source.includes(needle));
        source = source.replace(needle, `((handler) => {
          window.${callback}Fixture = handler;
          window.electronAPI.midi.${callback}?.(handler);
        })((event) =>`);
      }
      return request.respond({ contentType: 'application/javascript', body: source });
    }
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
  const removeCard = (file) => card(file) + ' + .pedago-card-remove';
  const undo = '#pedagogie-gallery-undo button';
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
  await page.hover('#tab-nav');
  assert.equal(await page.$eval(removeCard(external), (node) => getComputedStyle(node).opacity), '0');
  await page.focus(card(external));
  await page.keyboard.press('Tab');
  assert.equal(await page.$eval(removeCard(external), (node) => node === document.activeElement && getComputedStyle(node).opacity === '1'), true);
  await page.keyboard.press('Enter');
  assert.equal(await page.$(card(external)), null);
  await visible(undo);
  await page.click(undo);
  await visible(card(external));
  assert.equal(await page.$eval('#pedagogie-gallery-undo', (node) => node.hidden), true);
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
  const themeIs = async (theme) => {
    await page.click(`[data-theme-choice="${theme}"]`);
    await page.waitForFunction((theme) => document.documentElement.dataset.theme === theme, {}, theme);
    assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [1920, 1022]);
  };
  for (const theme of ['light', 'dark']) {
    await themeIs(theme);
    await page.hover(card(external));
    await page.screenshot({ path: path.join(root, `galerie-${theme}.png`) });
  }

  const fingerprint = await fingerprintMedia(external, async () => 24);
  const readingFile = path.join(memory, fingerprint.key.replace(':', '') + '.json');
  const beforeRemoval = await fs.readFile(readingFile);
  await page.hover(card(external));
  await page.click(removeCard(external));
  assert.equal(await page.$(card(external)), null);
  assert.equal((await fs.stat(external)).isFile(), true);
  assert.deepEqual(await fs.readFile(readingFile), beforeRemoval);
  await page.reload({ waitUntil: 'load' });
  await enterGallery();
  await visible(card(withChapters));
  assert.equal(await page.$(card(external)), null);
  await page.evaluate(async (file) => (await import('/ui/pedagogie-tab.js')).openTutorialAnywhere(file), external);
  await visible('.copilot-tuto-gallery');
  await page.click('.copilot-tuto-gallery');
  await visible(card(external));
  await page.click(card(techniqueVideo));
  await visible('.copilot-tuto-gallery');
  await page.waitForFunction(async (file) => {
    const { coverVideoFrame, getPedagogieCopilotContext } = await import('/ui/pedagogie-tab.js');
    const context = getPedagogieCopilotContext();
    return context?.path === file && context.noteEvents.length > 0
      && !coverVideoFrame() && document.getElementById('pedagogie-video-player')?.readyState >= 1;
  }, {}, techniqueVideo);
  assert.equal(await page.$('#pedagogie-title'), null);
  const boxes = () => page.evaluate(() => Object.fromEntries([
    '#keyboard-panel', '#keyboard-container svg', '#cover-keyboard', '#practice-body',
  ].map((selector) => {
    const { y, height, width } = document.querySelector(selector).getBoundingClientRect();
    return [selector, { y, height, width }];
  })));
  const video = '#pedagogie-video-player';
  const dock = '#now-playing-dock';
  const midiState = () => page.$eval('#practice-midi-status', (button) => {
    const dot = button.firstElementChild;
    return {
      label: button.getAttribute('aria-label'),
      tip: button.title,
      color: getComputedStyle(dot).backgroundColor,
      expected: getComputedStyle(dot).getPropertyValue(dot.classList.contains('connected') ? '--tr-green' : '--tr-red').trim(),
      connected: dot.classList.contains('connected'),
    };
  });
  const absent = await midiState();
  await page.evaluate(() => window.onDeviceConnectedFixture({ name: 'Clavier de test', portId: 0 }));
  const connected = await midiState();
  assert.equal(connected.connected, true);
  assert.match(connected.label, /connecté et actif \(Clavier de test\)/);
  assert.equal(connected.label, connected.tip);
  assert.notEqual(connected.color, absent.color);
  const parseColor = (value) => page.evaluate((color) => {
    const node = document.createElement('span');
    node.style.color = color;
    document.body.appendChild(node);
    const parsed = getComputedStyle(node).color;
    node.remove();
    return parsed;
  }, value);
  assert.equal(connected.color, await parseColor(connected.expected));
  await page.evaluate(() => window.onPortLostFixture({ name: 'Clavier de test', portId: 0 }));
  assert.deepEqual(await midiState(), absent);
  assert.equal(absent.color, await parseColor(absent.expected));
  const assertDock = async (row) => {
    await visible(dock);
    assert.equal(await page.$$eval(dock, (nodes) => nodes.length), 1);
    assert.ok(await page.$eval(dock, (node, row) => {
      const bounds = node.getBoundingClientRect();
      const subnav = node.closest(row);
      if (!subnav || node.closest('#keyboard-panel')) return false;
      const host = subnav.getBoundingClientRect();
      return bounds.right > host.right - 60 && bounds.top >= host.top && bounds.bottom <= host.bottom;
    }, row));
  };
  for (const theme of ['light', 'dark']) {
    await themeIs(theme);
    const before = await boxes();
    await page.$eval(video, async (player) => { player.currentTime = 2; await player.play(); });
    await visible('#cover-keyboard > span:not([hidden])');
    await assertDock('#practice-subnav');
    const during = await boxes();
    assert.deepEqual(during, before);
    assert.ok(during['#keyboard-container svg'].height > 0);
    assert.ok(await page.$eval('#practice-midi-status', (button) =>
      button.title === button.getAttribute('aria-label') && /absent ou éteint/.test(button.title)
      && button.previousElementSibling.contains(document.getElementById('silent-mode'))));
    await page.screenshot({ path: path.join(root, `copilote-lecture-${theme}.png`) });
    await page.click(dock + ' [data-action="list"]');
    await visible('#vk-now-panel');
    assert.ok(await page.$eval('#vk-now-panel', (panel) => {
      const { top, bottom, left, right } = panel.getBoundingClientRect();
      const dock = document.getElementById('now-playing-dock').getBoundingClientRect();
      return top >= dock.bottom && bottom <= innerHeight - 7 && left >= 8 && right <= innerWidth - 8;
    }));
    await page.screenshot({ path: path.join(root, `lectures-${theme}.png`) });
    await page.keyboard.press('Escape');
    await page.$eval(video, (player) => player.pause());
    await page.waitForFunction(() => document.getElementById('cover-keyboard').getAttribute('aria-hidden') === 'true');
    assert.deepEqual(await boxes(), before);
    console.log(`${theme} : dimensions stables ${JSON.stringify(during)}`);
  }
  for (const tab of ['practice', 'analysis', 'studio', 'copilot']) {
    await page.click(`.tab-btn[data-tab="${tab}"]`);
    await assertDock(['practice', 'copilot'].includes(tab) ? '#practice-subnav' : '#global-playback-row');
    if (tab === 'practice') {
      for (const theme of ['light', 'dark']) {
        await themeIs(theme);
        await page.screenshot({ path: path.join(root, `entrainement-${theme}.png`) });
      }
    }
  }
  await page.click('.copilot-tuto-gallery');
  await visible(card(external));
  await page.hover(card(external));
  await page.click(removeCard(external));
  assert.equal(await page.$(card(external)), null);
  await page.evaluate(async (key) => (await import('/pedagogie/copilot-attach.js')).attachAnalyzedTutorial(key), fingerprint.key);
  await visible(card(external));
  const countAttachments = () => page.evaluate(async () => (await import('/pedagogie/copilot-tab.js')).getConversationAttachments().length);
  const chatCountBeforeGalleryAdds = await countAttachments();
  assert.equal(chatCountBeforeGalleryAdds, 1);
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
  assert.equal(await countAttachments(), chatCountBeforeGalleryAdds);
  console.log(`Galerie vérifiée sur ${server.url} : états, ouverture, dédoublonnage, reprise, ajout MP4 et YouTube.`);
} finally {
  await app?.stop();
  await server?.close();
  // PJC_E2E_KEEP préserve les captures, pas les profils ni les fichiers de travail.
  await Promise.all(['home', 'profile', 'tmp', 'vite-cache', 'bin'].map((name) =>
    fs.rm(path.join(root, name), { recursive: true, force: true })));
}
