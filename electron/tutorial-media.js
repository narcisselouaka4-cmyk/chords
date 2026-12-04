import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { youtubeVideoId } from '../src/pedagogie/youtube-url.js';

const SAMPLE_BYTES = 64 * 1024;

/** Trois lectures bornées, indépendantes du nom, de l'emplacement et de la date du fichier. */
export async function fingerprintMedia(filePath, probeDuration = async () => null) {
  const file = await fs.open(filePath, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error('Choisis un fichier vidéo MP4.');
    const { size, mtimeMs, ctimeMs } = stat;
    const length = Math.min(size, SAMPLE_BYTES);
    const offsets = new Set([0, Math.floor((size - length) / 2), size - length]);
    const measured = await probeDuration(filePath);
    // ffprobe et le repli ffmpeg peuvent différer de quelques millisecondes.
    const duration = Number.isFinite(measured) && measured > 0 ? Math.round(measured * 10) / 10 : null;
    const hash = createHash('sha256').update(JSON.stringify([size, duration]));
    for (const offset of offsets) {
      const buffer = Buffer.alloc(length);
      let read = 0;
      while (read < length) {
        const { bytesRead } = await file.read(buffer, read, length - read, offset + read);
        if (!bytesRead) throw new Error('La vidéo a changé pendant le calcul de son empreinte.');
        read += bytesRead;
      }
      hash.update(buffer);
    }
    const after = await file.stat();
    if (after.size !== size || after.mtimeMs !== mtimeMs || after.ctimeMs !== ctimeMs) {
      throw new Error('La vidéo a changé pendant le calcul de son empreinte.');
    }
    return { key: `media:${hash.digest('hex')}`, size, mtimeMs, duration };
  } finally {
    await file.close();
  }
}

function downloadError(stderr) {
  if (/private video|members.only|memberships|age.restricted|sign in|login required|not available in your country/i.test(stderr)) {
    return 'Cette vidéo YouTube est privée ou réservée. Seules les vidéos publiques accessibles sans connexion sont prises en charge.';
  }
  if (/does not pass filter/i.test(stderr)) return 'Choisis une vidéo YouTube enregistrée de 30 minutes au plus.';
  if (/requested format|ffmpeg|postprocessing|merge|no video formats/i.test(stderr)) {
    return 'Le format MP4 avec son est indisponible ou ffmpeg n’a pas pu préparer la vidéo.';
  }
  if (/timed? out|connection|network|temporary failure|unable to download|HTTP Error 5\d\d/i.test(stderr)) {
    return 'Le téléchargement YouTube a échoué. Vérifie la connexion réseau et réessaie.';
  }
  return 'Cette vidéo YouTube est indisponible ou a été retirée.';
}

function runDownloader({ args, env, signal, onLine }) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const processGroup = process.platform !== 'win32';
    const child = spawn('yt-dlp', args, { env, shell: false, detached: processGroup, windowsHide: true });
    let stderr = '';
    let spawnError;
    let killTimer;
    const kill = (sig) => {
      try {
        if (processGroup && child.pid) process.kill(-child.pid, sig);
        else child.kill(sig);
      } catch { /* processus déjà terminé */ }
    };
    const stop = () => {
      kill('SIGTERM');
      killTimer = setTimeout(() => kill('SIGKILL'), 1500);
      killTimer.unref();
    };
    signal?.addEventListener('abort', stop, { once: true });
    child.on('error', (err) => { spawnError = err; });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-12000); });
    createInterface({ input: child.stderr }).on('line', onLine);
    createInterface({ input: child.stdout }).on('line', onLine);
    child.once('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (killTimer) {
        clearTimeout(killTimer);
        kill('SIGKILL');
      }
      if (signal?.aborted) reject(signal.reason);
      else if (spawnError?.code === 'ENOENT') reject(new Error('yt-dlp est introuvable. Installe yt-dlp et rends-le accessible dans le PATH.'));
      else if (spawnError) reject(new Error('Impossible de démarrer yt-dlp.'));
      else if (code !== 0) reject(new Error(downloadError(stderr)));
      else resolve();
    });
  });
}

/** Un téléchargement incomplet reste dans un dossier de travail et n'apparaît jamais dans la bibliothèque. */
export async function downloadYoutube({ url, folder, signal, onProgress = () => {}, env = process.env }) {
  const youtubeId = youtubeVideoId(url);
  if (!youtubeId) throw new Error('Lien YouTube invalide. Colle un lien vers une vidéo ou un Short.');
  signal?.throwIfAborted();
  await fs.mkdir(folder, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(folder, '.youtube-'));
  const output = path.join(workDir, 'video.mp4');
  const args = [
    '--ignore-config', '--no-cookies', '--no-cookies-from-browser', '--no-playlist', '--encoding', 'utf-8',
    '--match-filters', 'duration <= 1800 & !is_live', '--newline', '--progress', '--no-simulate',
    '--format', 'bv[height<=720][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][ext=mp4][vcodec^=avc1]',
    '--merge-output-format', 'mp4', '--output', output.replaceAll('%', '%%'),
    '--progress-template', 'download:PJC_DOWNLOAD %(progress._percent_str)s',
    '--progress-template', 'postprocess:PJC_MERGE',
    '--print', 'after_move:PJC_INFO %(id)j %(duration)j %(title)j',
    '--', `https://www.youtube.com/watch?v=${youtubeId}`,
  ];
  let fraction = 0;
  let metadata = null;
  let stage = 'download';
  const progress = (next, step) => {
    fraction = Math.max(fraction, Math.min(1, next));
    stage = step;
    onProgress({ fraction, step });
  };
  try {
    progress(0, 'download');
    await runDownloader({ args, env, signal, onLine: (line) => {
      const match = /^PJC_DOWNLOAD\s+(\d+(?:\.\d+)?)%/.exec(line);
      if (match && stage === 'download') progress(Math.min(0.94, Number(match[1]) * 0.0094), 'download');
      if (line === 'PJC_MERGE' && stage === 'download') progress(0.96, 'merge');
      if (line.startsWith('PJC_INFO ')) {
        const fields = /^PJC_INFO ("[\w-]+") (\d+(?:\.\d+)?) (".*")$/.exec(line);
        if (fields && JSON.parse(fields[1]) === youtubeId) {
          try { metadata = { duration: Number(fields[2]), title: JSON.parse(fields[3]) }; } catch { /* métadonnée illisible */ }
        }
      }
    } });
    signal?.throwIfAborted();
    if (!metadata || !await fs.stat(output).then((s) => s.isFile() && s.size > 0, () => false)) {
      throw new Error('Le téléchargement n’a pas produit de vidéo MP4 exploitable (30 minutes au plus).');
    }
    let filePath;
    // Le lien atomique ne remplace jamais une vidéo déjà présente.
    for (let suffix = 1; ; suffix += 1) {
      signal?.throwIfAborted();
      filePath = path.join(folder, `YouTube ${youtubeId}${suffix === 1 ? '' : ` (${suffix})`}.mp4`);
      try {
        await fs.link(output, filePath);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
    if (signal?.aborted) {
      await fs.unlink(filePath);
      signal.throwIfAborted();
    }
    progress(1, 'done');
    return { path: filePath, youtubeId, ...metadata };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
