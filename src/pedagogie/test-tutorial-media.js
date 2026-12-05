import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { downloadYoutube, fingerprintMedia, installDownloader, managedDownloader } from '../../electron/tutorial-media.js';
import { youtubeVideoId } from './youtube-url.js';
import { tutorialPlaybackResponse } from '../../electron/tutorial-playback.js';

const id = 'AbCdE_0-123';
const link = `https://www.youtube.com/watch?v=${id}`;
for (const url of [link, `http://m.youtube.com/watch?v=${id}&t=20`, `https://youtu.be/${id}?si=xyz`, `https://youtube.com/shorts/${id}`]) {
  assert.equal(youtubeVideoId(url), id, url);
}
for (const url of [
  'https://youtube.com.example.org/watch?v=' + id, 'https://youtube.com@evil.org/watch?v=' + id,
  'https://evil.org@youtube.com/watch?v=' + id, 'https://youtube.com:443/watch?v=' + id,
  'file:///watch?v=' + id, link + '&v=' + id, 'https://youtube.com/live/' + id,
  'https://youtube.com/playlist?list=' + id, 'https://youtu.be/' + id + '/extra', 'https://youtu.be/invalid!',
]) {
  assert.equal(youtubeVideoId(url), null, url);
}

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-media-unit-'));
try {
  const file = path.join(root, 'original.mp4');
  const copy = path.join(root, 'copie.mp4');
  await fs.writeFile(file, Buffer.alloc(512 * 1024, 10));
  await fs.copyFile(file, copy);
  const original = await fingerprintMedia(file, async () => 55);
  const renamed = path.join(root, 'renommé.mp4');
  await fs.rename(file, renamed);
  assert.equal((await fingerprintMedia(copy, async () => 55)).key, original.key);
  assert.equal((await fingerprintMedia(renamed, async () => 55)).key, original.key);
  assert.notEqual((await fingerprintMedia(renamed, async () => 56)).key, original.key);
  const update = await fs.open(copy, 'r+');
  await update.write(Buffer.from([88]), 0, 1, 256 * 1024);
  await update.close();
  assert.notEqual((await fingerprintMedia(copy, async () => 55)).key, original.key);
  const ranged = await tutorialPlaybackResponse(new Request('pjc-tutorial://video/test', {
    headers: { range: 'bytes=262143-262145' },
  }), copy);
  assert.equal(ranged.status, 206);
  assert.equal(ranged.headers.get('content-range'), 'bytes 262143-262145/524288');
  assert.deepEqual([...new Uint8Array(await ranged.arrayBuffer())], [10, 88, 10]);
  const outOfBounds = await tutorialPlaybackResponse(new Request('pjc-tutorial://video/test', {
    headers: { range: 'bytes=524288-' },
  }), copy);
  assert.equal(outOfBounds.status, 416);

  const fakeBin = path.join(root, 'bin');
  const folder = path.join(root, 'bibliothèque');
  await fs.mkdir(fakeBin);
  await fs.writeFile(path.join(fakeBin, 'yt-dlp'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (!args.includes('--no-cookies') || !args.includes('--ignore-config') || !args.includes('--write-info-json')
  || args[args.indexOf('--match-filters') + 1] !== 'duration <= 7200 & !is_live'
  || args.at(-1) !== ${JSON.stringify(link)}) process.exit(8);
if (process.env.PJC_FAKE_MODE === 'private') { console.error('ERROR: Private video'); process.exit(1); }
if (process.env.PJC_FAKE_MODE === 'network') { console.error('ERROR: connection timed out'); process.exit(1); }
if (process.env.PJC_FAKE_MODE === 'format') { console.error('ERROR: Requested format is not available'); process.exit(1); }
if (process.env.PJC_FAKE_MODE === 'outdated') { console.error('ERROR: [youtube] ${id}: The page needs to be reloaded.'); process.exit(1); }
if (process.env.PJC_FAKE_MODE === 'too-long') { console.error('Does not pass filter'); process.exit(1); }
console.error('PJC_DOWNLOAD 20.0%');
if (process.env.PJC_FAKE_MODE === 'cancel') { setInterval(() => {}, 100); }
else {
  const output = args[args.indexOf('--output') + 1];
  fs.writeFileSync(output, 'mp4 factice');
  fs.writeFileSync(output.replace(/\.mp4$/, '.info.json'), JSON.stringify({ id: '${id}', chapters: [
    { start_time: 12, end_time: 99, title: 'Démonstration' },
    { start_time: 0, title: 'Présentation' },
    { start_time: 80, title: 'Hors vidéo' },
  ] }));
  console.error('PJC_MERGE');
  console.log('PJC_INFO "${id}" 42 "Leçon : été"');
}
`, { mode: 0o755 });
  const env = { ...process.env, PATH: fakeBin };
  const events = [];
  const downloaded = await downloadYoutube({ url: `https://youtu.be/${id}`, folder, env, onProgress: (item) => events.push(item) });
  assert.equal(downloaded.youtubeId, id);
  assert.equal(downloaded.title, 'Leçon : été');
  assert.equal(downloaded.duration, 42);
  assert.deepEqual(downloaded.chapters, [
    { start: 0, end: 12, title: 'Présentation', source: 'youtube' },
    { start: 12, end: 42, title: 'Démonstration', source: 'youtube' },
  ]);
  assert.equal(await fs.readFile(downloaded.path, 'utf8'), 'mp4 factice');
  assert.deepEqual([...new Set(events.map((e) => e.step))], ['download', 'merge', 'done']);
  assert.ok(events.some(({ fraction }) => fraction > 0 && fraction < 0.9));
  assert.ok(events.every(({ fraction }, i) => fraction >= 0 && fraction <= 1 && (!i || fraction >= events[i - 1].fraction)));
  assert.equal(events.at(-1).fraction, 1);

  await assert.rejects(downloadYoutube({ url: link, folder, env: { ...env, PATH: root } }), /yt-dlp est introuvable/);
  for (const [mode, error] of [['private', /privée ou réservée/], ['network', /connexion réseau/], ['format', /format MP4/], ['too-long', /2 heures/]]) {
    await assert.rejects(downloadYoutube({ url: link, folder, env: { ...env, PJC_FAKE_MODE: mode } }), error);
  }
  const controller = new AbortController();
  await assert.rejects(downloadYoutube({
    url: link, folder, env: { ...env, PJC_FAKE_MODE: 'cancel' }, signal: controller.signal,
    onProgress: ({ fraction }) => { if (fraction) controller.abort(new Error('Annulé par le test')); },
  }), /Annulé par le test/);
  assert.deepEqual(await fs.readdir(folder), [path.basename(downloaded.path)]);

  // 05/12 : yt-dlp du système trop ancien (cas réel de Narcisse) → message juste, puis copie de l'app installée et
  // téléchargement réussi au second essai ; un fichier téléchargé suspect est refusé.
  const outdatedEnv = { ...env, PJC_FAKE_MODE: 'outdated' };
  await assert.rejects(downloadYoutube({ url: link, folder, env: outdatedEnv }), /yt-dlp est trop ancien/);
  const working = (await fs.readFile(path.join(fakeBin, 'yt-dlp'), 'utf8')).replace("process.env.PJC_FAKE_MODE === 'outdated'", 'false');
  const release = Buffer.from(`${working}\n//${' '.repeat(1_100_000)}\n`);
  const toolsDir = path.join(root, 'outils');
  const fetched = [];
  const fetchImpl = async (url) => { fetched.push(url); return { ok: true, status: 200, arrayBuffer: async () => release }; };
  const steps = [];
  const repaired = await downloadYoutube({ url: link, folder, env: outdatedEnv, toolsDir, fetchImpl, onProgress: ({ step }) => steps.push(step) });
  assert.equal(repaired.youtubeId, id);
  assert.deepEqual(fetched, ['https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp']);
  assert.ok(steps.includes('update'), 'la mise à jour est annoncée');
  assert.equal(await managedDownloader(toolsDir), path.join(toolsDir, 'yt-dlp'), 'la copie de l’app sert ensuite');
  await downloadYoutube({ url: link, folder, env: outdatedEnv, toolsDir, fetchImpl: async () => { throw new Error('pas de réseau attendu'); } });
  const badTools = path.join(root, 'outils-refus');
  await assert.rejects(installDownloader(badTools, { fetchImpl: async () => ({ ok: true, arrayBuffer: async () => Buffer.from('<html>') }) }), /trop ancien/);
  assert.equal(await managedDownloader(badTools), null, 'un fichier suspect n’est pas gardé');
  await assert.rejects(downloadYoutube({ url: link, folder, env: { ...outdatedEnv, PJC_YTDLP_NO_UPDATE: '1' }, toolsDir: badTools, fetchImpl }), /trop ancien/);
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
console.log('Empreintes, liens, téléchargement, erreurs et annulation validés.');
