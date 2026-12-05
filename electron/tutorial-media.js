import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { youtubeVideoId } from '../src/pedagogie/youtube-url.js';
import { MAX_TUTORIAL_SECONDS } from '../src/pedagogie/tutorial-duration.js';
import { youtubeChapters } from '../src/pedagogie/tutorial-chapters.js';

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

// [Claude] — 2026-12-05 — Chez Narcisse, le yt-dlp du système (avril 2025) était cassé par YouTube (« The page needs to be
// reloaded ») et l'app disait « vidéo indisponible ou retirée ». Ces signatures-là veulent dire : yt-dlp trop ancien.
const OUTDATED = /page needs to be reloaded|nsig extraction|signature (?:extraction|function)|SABR|precondition check failed|HTTP Error 403|unable to extract|please report this issue on|update to the latest version|yt-dlp -U/i;
export const OUTDATED_MESSAGE = 'yt-dlp est trop ancien pour YouTube et n’a pas pu être mis à jour automatiquement. Vérifie la connexion, puis réessaie.';

export function isOutdatedDownloader(stderr) {
  return OUTDATED.test(String(stderr || ''));
}

function downloadError(stderr) {
  if (isOutdatedDownloader(stderr)) return OUTDATED_MESSAGE;
  if (/confirm you.?re not a bot/i.test(stderr)) {
    return 'YouTube demande une vérification anti-robot pour cette connexion. Réessaie plus tard.';
  }
  if (/private video|members.only|memberships|age.restricted|sign in|login required|not available in your country/i.test(stderr)) {
    return 'Cette vidéo YouTube est privée ou réservée. Seules les vidéos publiques accessibles sans connexion sont prises en charge.';
  }
  if (/does not pass filter/i.test(stderr)) return 'Choisis une vidéo YouTube enregistrée de 2 heures au plus.';
  if (/requested format|ffmpeg|postprocessing|merge|no video formats/i.test(stderr)) {
    return 'Le format MP4 avec son est indisponible ou ffmpeg n’a pas pu préparer la vidéo.';
  }
  if (/timed? out|connection|network|temporary failure|unable to download|HTTP Error 5\d\d/i.test(stderr)) {
    return 'Le téléchargement YouTube a échoué. Vérifie la connexion réseau et réessaie.';
  }
  return 'Cette vidéo YouTube est indisponible ou a été retirée.';
}

function runDownloader({ command = 'yt-dlp', args, env, signal, onLine }) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const processGroup = process.platform !== 'win32';
    const child = spawn(command, args, { env, shell: false, detached: processGroup, windowsHide: true });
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
      else if (spawnError?.code === 'ENOENT') reject(Object.assign(new Error('yt-dlp est introuvable et n’a pas pu être installé. Vérifie la connexion, puis réessaie.'), { code: 'YTDLP_MISSING' }));
      else if (spawnError) reject(new Error('Impossible de démarrer yt-dlp.'));
      else if (code !== 0) reject(Object.assign(new Error(downloadError(stderr)), isOutdatedDownloader(stderr) ? { code: 'YTDLP_OUTDATED' } : {}));
      else resolve();
    });
  });
}

// [Claude] — 2026-12-05 — YouTube casse régulièrement yt-dlp ; la version des paquets du système suit avec des mois de
// retard. L'app garde donc SA copie (exécutable officiel, publié par le projet yt-dlp sur GitHub) dans son dossier
// d'outils, l'installe si yt-dlp manque et la met à jour quand YouTube l'a cassée, puis réessaie une seule fois.
export const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

export async function managedDownloader(toolsDir) {
  if (!toolsDir) return null;
  const file = path.join(toolsDir, 'yt-dlp');
  return fs.access(file, fsConstants.X_OK).then(() => file, () => null);
}

export async function installDownloader(toolsDir, { fetchImpl = globalThis.fetch, signal } = {}) {
  if (!toolsDir || typeof fetchImpl !== 'function') throw new Error('Mise à jour de yt-dlp impossible.');
  await fs.mkdir(toolsDir, { recursive: true });
  const target = path.join(toolsDir, 'yt-dlp');
  const partial = `${target}.${process.pid}.part`;
  try {
    const response = await fetchImpl(YTDLP_RELEASE_URL, { redirect: 'follow', signal });
    if (!response?.ok) throw new Error(`HTTP ${response?.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    // L'exécutable universel de yt-dlp est une archive Python précédée d'un « #! » : on refuse tout autre contenu.
    if (bytes.length < 1_000_000 || bytes.subarray(0, 2).toString() !== '#!') throw new Error('fichier inattendu');
    await fs.writeFile(partial, bytes, { mode: 0o755 });
    await fs.rename(partial, target);
    return target;
  } catch (err) {
    await fs.rm(partial, { force: true });
    if (signal?.aborted) throw signal.reason;
    throw Object.assign(new Error(OUTDATED_MESSAGE), { cause: err });
  }
}

/** Un téléchargement incomplet reste dans un dossier de travail et n'apparaît jamais dans la bibliothèque. */
export async function downloadYoutube({ url, folder, signal, onProgress = () => {}, env = process.env, toolsDir = null, fetchImpl = globalThis.fetch }) {
  const command = await managedDownloader(toolsDir) || 'yt-dlp';
  try {
    return await downloadYoutubeWith({ command, url, folder, signal, onProgress, env });
  } catch (err) {
    const repairable = ['YTDLP_OUTDATED', 'YTDLP_MISSING'].includes(err?.code);
    if (!repairable || !toolsDir || env.PJC_YTDLP_NO_UPDATE === '1' || signal?.aborted) throw err;
    onProgress({ fraction: 0, step: 'update' });
    const fresh = await installDownloader(toolsDir, { fetchImpl, signal });
    return downloadYoutubeWith({ command: fresh, url, folder, signal, onProgress, env });
  }
}

async function downloadYoutubeWith({ command, url, folder, signal, onProgress, env }) {
  const youtubeId = youtubeVideoId(url);
  if (!youtubeId) throw new Error('Lien YouTube invalide. Colle un lien vers une vidéo ou un Short.');
  signal?.throwIfAborted();
  await fs.mkdir(folder, { recursive: true });
  const workDir = await fs.mkdtemp(path.join(folder, '.youtube-'));
  const output = path.join(workDir, 'video.mp4');
  const args = [
    '--ignore-config', '--no-cookies', '--no-cookies-from-browser', '--no-playlist', '--encoding', 'utf-8',
    '--match-filters', `duration <= ${MAX_TUTORIAL_SECONDS} & !is_live`, '--newline', '--progress', '--no-simulate',
    '--format', 'bv[height<=720][ext=mp4][vcodec^=avc1]+ba[ext=m4a]/b[height<=720][ext=mp4][vcodec^=avc1]',
    '--merge-output-format', 'mp4', '--output', output.replaceAll('%', '%%'), '--write-info-json',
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
    await runDownloader({ command, args, env, signal, onLine: (line) => {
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
    if (metadata?.duration > MAX_TUTORIAL_SECONDS) throw new Error('Cette vidéo YouTube dépasse la limite de 2 heures.');
    if (!metadata || !await fs.stat(output).then((s) => s.isFile() && s.size > 0, () => false)) {
      throw new Error('Le téléchargement n’a pas produit de vidéo MP4 exploitable.');
    }
    const info = await fs.readFile(path.join(workDir, 'video.info.json'), 'utf8')
      .then(JSON.parse).catch(() => null);
    const chapters = info?.id === youtubeId ? youtubeChapters(info.chapters, metadata.duration) : [];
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
    return { path: filePath, youtubeId, ...metadata, ...(chapters.length ? { chapters } : {}) };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}
