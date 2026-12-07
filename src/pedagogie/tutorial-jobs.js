import { createTutorialMemory, READING_REVISION } from './tutorial-memory.js';
import { isMp4Name, libraryFolder, listTutorialFiles, mergeTutorialGallery, tutorialDisplayName } from './tutorial-library.js';
import { keyboardReading, readTutorial } from './tutorial-reading.js';
import { youtubeVideoId } from './youtube-url.js';
import { LONG_TUTORIAL_SECONDS, MAX_TUTORIAL_SECONDS, TUTORIAL_CHUNK_SECONDS, TUTORIAL_LIMIT_MESSAGE, tutorialEstimateText } from './tutorial-duration.js';
import { coverageText, mergeTutorialParts, remainingRanges, selectedTutorialSeconds, tutorialChunks, tutorialPart, tutorialRanges } from './tutorial-chunks.js';
import { chaptersOfReading } from './tutorial-chapters.js';

const terminal = ({ state }) => state === 'ready' || state === 'failed';
const basename = (path) => tutorialDisplayName(path.split(/[/\\]/).pop());
let memoryPromise;
let memoryFiles;

/** Une mémoire partagée entre les fiches de Pédagogie et les travaux de fond. */
export function getTutorialMemory(api = globalThis.window?.electronAPI) {
  const files = api?.files;
  if (!files?.homeDir || !files.readFile || !files.writeFile) return Promise.resolve(null);
  if (files !== memoryFiles) {
    memoryFiles = files;
    memoryPromise = files.homeDir().then((home) => home ? createTutorialMemory(files, home) : null).catch((err) => {
      memoryFiles = null;
      console.warn('[Pedagogie] mémoire des tutos indisponible :', err);
      return null;
    });
  }
  return memoryPromise;
}

async function identifyPath(api, memory, path, source = {}) {
  if (!api?.media?.fingerprint) throw new Error('L’empreinte vidéo est indisponible dans cet environnement.');
  const stat = await api.media.fingerprint(path);
  const cards = await memory?.readIndex() || {};
  const sameDownload = Object.values(cards).find((card) => card.youtubeId && card.fingerprint === stat.key);
  const link = source.youtubeId ? source : sameDownload;
  const card = cards[path];
  return {
    path, stat, fingerprint: stat.key,
    key: link ? `youtube:${link.youtubeId}` : stat.key,
    youtubeId: link?.youtubeId,
    duration: stat.duration || Number(link?.duration) || Number(card?.duration) || null,
    title: card?.name || link?.title || basename(path),
    chapters: link?.chapters || (card?.fingerprint === stat.key ? card.chapters : null) || [],
  };
}

async function loadReading(api, memory, media) {
  const saved = await memory?.loadAnalysis(media.path, media.stat, media);
  if (saved || !memory || media.youtubeId) return saved;
  // Une copie peut être reconnue dès sa première ouverture si l'ancien fichier est encore accessible.
  const cards = await memory.readIndex();
  for (const [path, card] of Object.entries(cards)) {
    if (path === media.path || !card.analyzedAt || card.mediaKey) continue;
    const stat = await api.files.stat?.(path).catch(() => null);
    if (stat?.size !== media.stat.size) continue;
    const original = await identifyPath(api, memory, path).catch(() => null);
    if (original?.key === media.key && await memory.loadAnalysis(path, original.stat, original)) {
      return memory.loadAnalysis(media.path, media.stat, media);
    }
  }
  return null;
}

function resultFromMemory(saved) {
  const keyboard = saved.keyboard || keyboardReading({
    implemented: saved.analysis.source === 'video', reason: saved.analysis.reason,
  });
  let status = saved.status;
  const oldMessage = 'Je n\'ai pas pu lire le clavier à l\'image : j\'ai écouté le son à la place'
    + ' (les accords, pas toujours les notes exactes du pianiste).';
  if (status?.message?.startsWith(oldMessage)) {
    const message = keyboard.kind === 'no-lit-keyboard' ? 'Pas de clavier lumineux à l’écran.' : 'Lecture du clavier lumineux indisponible.';
    status = { ...status, message: `${message} Le relevé s’appuie sur le son.${status.message.slice(oldMessage.length)}` };
  }
  const chapters = chaptersOfReading({ ...saved, duration: saved.duration || saved.analysis.stats?.duration });
  return {
    analysis: chapters === saved.analysis.chapters ? saved.analysis : { ...saved.analysis, chapters },
    comparison: saved.comparison,
    narrationView: saved.narration || [],
    key: saved.key,
    keyboard,
    notesUnavailable: saved.notesUnavailable,
    status,
    v2nState: saved.v2nState,
  };
}

function messageOf(err) {
  return String(err?.message || err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

/** File FIFO. Seule la consultation de la mémoire se fait en dehors des traitements lourds. */
export function createTutorialJobs({
  getApi = () => globalThis.window?.electronAPI,
  getMemory = getTutorialMemory,
  read = readTutorial,
  eventTarget = globalThis.document,
} = {}) {
  const jobs = new Map();
  const subscribers = new Set();
  const pending = [];
  let active = null;
  let draining = false;

  function update(entry, patch) {
    entry.job = Object.freeze({ ...entry.job, ...patch });
    const job = entry.job;
    for (const callback of [...subscribers]) {
      try { callback(job); } catch (err) { console.warn('[Tutoriels] observateur en erreur :', err); }
    }
    eventTarget?.dispatchEvent(new CustomEvent('tutorial-job-change', { detail: job }));
  }

  function fail(entry, status) {
    update(entry, { state: 'failed', analysisChunk: null, step: status.message, status, error: status.message });
  }

  function ready(entry, result, savedAt = null, cached = false) {
    const coverage = result.analysis.coverage;
    update(entry, {
      state: 'ready', progress: 1, analysisChunk: null,
      step: coverage ? coverageText(coverage, entry.job.duration) : cached ? 'Analyse retrouvée' : 'Guide prêt',
      result, cached, analyzedAt: savedAt, keyboard: result.keyboard, status: result.status,
    });
  }

  function useMedia(entry, media) {
    const { path, key, fingerprint, title, youtubeId, duration, chapters } = media;
    update(entry, { path, key, fingerprint, title, youtubeId, duration, chapters });
  }

  async function prepare(entry) {
    const api = getApi();
    const memory = await getMemory(api);
    entry.readingMemory = memory;
    const signal = entry.controller.signal;
    signal.throwIfAborted();
    if (entry.job.path) {
      entry.media = await identifyPath(api, memory, entry.job.path);
    } else {
      const cards = await memory?.readIndex() || {};
      for (const [path, card] of Object.entries(cards)) {
        if (card.youtubeId !== entry.job.youtubeId) continue;
        const media = await identifyPath(api, memory, path).catch(() => null);
        if (media?.key === entry.job.key) { entry.media = media; break; }
      }
    }
    signal.throwIfAborted();
    if (entry.media) {
      if (entry.media.duration > MAX_TUTORIAL_SECONDS) throw new Error(TUTORIAL_LIMIT_MESSAGE);
      useMedia(entry, entry.media);
      const saved = entry.force ? null : await loadReading(api, memory, entry.media);
      const request = saved && (await memory.readIndex())[entry.media.path]?.readingRequest;
      signal.throwIfAborted();
      if (saved && !request && !entry.confirmed) {
        ready(entry, resultFromMemory(saved), saved.savedAt, true);
      }
    }
    return { api, memory };
  }

  async function download(entry, api, memory) {
    if (!api?.media?.downloadYoutube) throw new Error('Le téléchargement YouTube est indisponible dans cet environnement.');
    const { id, youtubeUrl } = entry.job;
    const signal = entry.controller.signal;
    update(entry, { state: 'downloading', step: 'Téléchargement de la vidéo YouTube…', startedAt: Date.now() });
    signal.throwIfAborted();
    const unsubscribe = api.media.onYoutubeProgress?.((progress) => {
      if (progress.id !== id || signal.aborted) return;
      const step = progress.step === 'merge' ? 'Assemblage de l’image et du son…' : progress.step === 'update' ? 'Mise à jour de yt-dlp…' : 'Téléchargement de la vidéo YouTube…';
      update(entry, { step, progress: Math.max(entry.job.progress, progress.fraction * 0.4) });
    });
    const abort = () => api.media.cancelYoutube?.(id).catch(() => {});
    signal.addEventListener('abort', abort, { once: true });
    try {
      const downloaded = await api.media.downloadYoutube({ id, url: youtubeUrl });
      signal.throwIfAborted();
      const media = await identifyPath(api, memory, downloaded.path, downloaded);
      await memory?.updateCard(media.path, mediaCard(media));
      return media;
    } finally {
      signal.removeEventListener('abort', abort);
      unsubscribe?.();
    }
  }

  async function runChunks(entry, api, memory, media, saved) {
    if (!api.pedagogie.openClip) throw new Error('Redémarre l’application pour activer l’analyse par morceaux.');
    const { path, duration } = media;
    const { signal } = entry.controller;
    const { ranges } = entry;
    const parts = [...(saved?.parts || [])];
    const chunks = tutorialChunks(duration, { ranges, startAt: entry.resuming ? 0 : entry.startAt, completed: parts });
    const request = { ranges, fingerprint: media.fingerprint, revision: READING_REVISION, startedAt: Date.now() };
    if (memory) await memory.updateCard(path, { ...mediaCard(media), readingRequest: request });
    signal.throwIfAborted();
    let result = parts.length ? mergeTutorialParts(parts, duration, media.chapters) : null;
    if (result) update(entry, { result, step: coverageText(result.analysis.coverage, duration) });
    let packed = saved;

    for (const [index, chunk] of chunks.entries()) {
      signal.throwIfAborted();
      const id = entry.job.id;
      const abort = () => api.pedagogie.cancelClip?.(id).catch(() => {});
      const fraction = (progress = 0) => (index + progress) / chunks.length;
      const { start, end } = chunk;
      update(entry, { state: 'reading', progress: fraction(), analysisChunk: { start, end, progress: 0 }, step: 'Préparation du morceau…' });
      signal.throwIfAborted();
      signal.addEventListener('abort', abort, { once: true });
      let part;
      try {
        const clip = await api.pedagogie.openClip(path, { id, start: chunk.readStart, end: chunk.readEnd });
        signal.throwIfAborted();
        const reading = await read({
          api, path: clip, originalPath: path, duration: chunk.readEnd - chunk.readStart, signal,
          report: ({ status, keyboard, ...patch }) => update(entry, {
            ...patch, ...(patch.progress != null ? {
              progress: fraction(patch.progress), analysisChunk: { start, end, progress: patch.progress },
            } : {}),
          }),
        });
        signal.throwIfAborted();
        if (!reading.analysis) throw new Error(reading.status?.message || 'Ce morceau n’a pas pu être analysé.');
        part = tutorialPart(reading, chunk, duration);
      } finally {
        signal.removeEventListener('abort', abort);
        await api.pedagogie.closeClip(id);
      }
      const current = await api.media.fingerprint(path);
      signal.throwIfAborted();
      if (current.key !== media.fingerprint) throw new Error('La vidéo a changé pendant l’analyse. Relance le relevé.');
      parts.push(part);
      result = mergeTutorialParts(parts, duration, media.chapters);
      const complete = !remainingRanges({ start: 0, end: duration }, result.analysis.coverage).length;
      packed = await memory?.saveAnalysis({
        ...result, path, stat: current, narration: result.narrationView, media, parts: complete ? null : parts,
      });
      signal.throwIfAborted();
      update(entry, {
        result, keyboard: result.keyboard, progress: fraction(1), analysisChunk: null,
        step: coverageText(result.analysis.coverage, duration),
      });
    }
    if (!result) throw new Error('Aucun passage n’a pu être analysé.');
    await clearReadingRequest(entry);
    signal.throwIfAborted();
    ready(entry, result, packed?.savedAt);
  }

  function mediaCard({ fingerprint, key, title, youtubeId, duration, chapters }) {
    return { fingerprint, mediaKey: key, title, youtubeId, duration, ...(chapters?.length ? { chapters } : {}) };
  }

  async function clearReadingRequest(entry) {
    const path = entry.media?.path || entry.job.path;
    const memory = entry.readingMemory;
    if (path && (await memory?.readIndex())?.[path]?.readingRequest) {
      await memory.updateCard(path, { readingRequest: null });
    }
  }

  async function run(entry, { api, memory }) {
    const signal = entry.controller.signal;
    let media = entry.media && await identifyPath(api, memory, entry.media.path, entry.media);
    if (!media || (entry.job.youtubeUrl && media.key !== entry.job.key)) media = await download(entry, api, memory);
    signal.throwIfAborted();
    entry.media = media;
    useMedia(entry, media);
    if (media.duration > MAX_TUTORIAL_SECONDS) throw new Error(TUTORIAL_LIMIT_MESSAGE);
    // Un travail précédent a pu analyser une copie pendant que celui-ci attendait.
    const saved = await memory?.loadAnalysis(media.path, media.stat, media);
    const request = (await memory?.readIndex())?.[media.path]?.readingRequest;
    const resumed = request?.revision === READING_REVISION && request.fingerprint === media.fingerprint;
    signal.throwIfAborted();
    const completedRequest = resumed && !saved?.parts && saved?.analysis.coverage && Date.parse(saved.savedAt) >= request.startedAt;
    if (!entry.force && saved && (!resumed || completedRequest) && !entry.confirmed) {
      if (completedRequest) await clearReadingRequest(entry);
      ready(entry, resultFromMemory(saved), saved.savedAt, true);
      return;
    }
    if (resumed && !entry.confirmed) {
      // Les demandes antérieures contenaient une seule cible dans `target`.
      const legacy = request.target;
      const ranges = request.ranges ?? (legacy && (legacy.start !== 0 || legacy.end < media.duration) ? [legacy] : null);
      entry.ranges = ranges ? tutorialRanges(ranges, media.duration) : null;
      entry.confirmed = !ranges || Boolean(entry.ranges);
      entry.resuming = true;
    }
    if (entry.ranges && !tutorialRanges(entry.ranges, media.duration)) throw new Error('Les plages doivent être comprises dans la vidéo.');
    if (media.duration > LONG_TUTORIAL_SECONDS && !entry.confirmed) {
      const remaining = selectedTutorialSeconds([{ start: 0, end: media.duration }], saved?.parts ? saved.analysis.coverage : []);
      update(entry, { state: 'choice', step: tutorialEstimateText(remaining) + (saved?.parts ? ' restantes' : ''), progress: 0 });
      return;
    }
    if (!api?.pedagogie?.analyzeVideo) throw new Error('L’analyse vidéo est indisponible dans cet environnement.');
    const report = (patch) => update(entry, patch);
    update(entry, { startedAt: entry.job.startedAt || Date.now() });
    if (entry.ranges || media.duration > TUTORIAL_CHUNK_SECONDS) {
      await runChunks(entry, api, memory, media, saved?.parts ? saved : null);
      return;
    }
    let result;
    try {
      result = await read({ api, path: media.path, duration: media.duration, signal, report });
    } catch (err) {
      signal.throwIfAborted();
      fail(entry, { message: 'L’analyse n’a pas abouti.', tone: 'error', details: messageOf(err) });
      return;
    }
    signal.throwIfAborted();
    if (!result.analysis) {
      fail(entry, result.status || { message: 'L’analyse n’a pas abouti.', tone: 'error', details: '' });
      return;
    }
    if (media.chapters?.length) result.analysis = { ...result.analysis, chapters: media.chapters };
    update(entry, { state: 'guide', keyboard: result.keyboard, progress: 0.96, step: 'Enregistrement du guide…' });
    // Vérifie que le relevé correspond bien au fichier lu, même en cas de remplacement pendant l'analyse.
    const current = await api.media.fingerprint(media.path);
    signal.throwIfAborted();
    if (current.key !== media.fingerprint) throw new Error('La vidéo a changé pendant l’analyse. Relance le relevé.');
    const duration = media.duration || result.duration || null;
    let packed = null;
    entry.saving = true;
    try {
      packed = await memory?.saveAnalysis({ ...result, path: media.path, stat: current, narration: result.narrationView, media: { ...media, duration } });
    } catch (err) {
      console.warn('[Pedagogie] relevé non gardé :', err);
    }
    update(entry, { duration });
    ready(entry, result, packed?.savedAt);
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (pending.length) {
        const entry = pending.shift();
        const inputs = await entry.prepared;
        if (terminal(entry.job)) continue;
        active = entry;
        try {
          await run(entry, inputs);
        } catch (err) {
          if (!terminal(entry.job)) {
            await clearReadingRequest(entry);
            fail(entry, { message: messageOf(err), tone: 'error', details: '' });
          }
        } finally {
          active = null;
        }
      }
    } finally {
      draining = false;
    }
  }

  function enqueueTutorial({ path, youtubeUrl, force = false, startAt = 0, ranges = null } = {}) {
    if (Boolean(path) === Boolean(youtubeUrl)) throw new Error('Choisis un fichier MP4 ou un lien YouTube.');
    if (path && !isMp4Name(path)) throw new Error('Seuls les fichiers .mp4 peuvent être analysés.');
    const youtubeId = youtubeUrl ? youtubeVideoId(youtubeUrl) : undefined;
    if (youtubeUrl && !youtubeId) throw new Error('Lien YouTube invalide. Colle un lien vers une vidéo ou un Short.');
    for (const { job } of jobs.values()) {
      if (!terminal(job) && (path ? job.path === path : job.youtubeId === youtubeId)) return job.id;
    }
    const id = globalThis.crypto.randomUUID();
    const entry = { controller: new AbortController(), force, startAt, ranges, confirmed: ranges !== null, job: { id, path, youtubeUrl, youtubeId } };
    jobs.set(id, entry);
    pending.push(entry);
    entry.prepared = Promise.resolve().then(() => prepare(entry)).catch((err) => {
      if (!terminal(entry.job)) fail(entry, { message: messageOf(err), tone: 'error', details: '' });
    });
    update(entry, { state: 'queued', progress: 0, step: 'En attente', key: youtubeId ? `youtube:${youtubeId}` : null, startedAt: null });
    void drain();
    return id;
  }

  function confirmTutorial(id, { region = null, ranges = region ? [region] : null, startAt } = {}) {
    const entry = jobs.get(id);
    if (entry?.job.state !== 'choice') return false;
    const { duration } = entry.job;
    const selected = ranges === null ? null : tutorialRanges(ranges, duration);
    if (ranges !== null && !selected) return false;
    entry.ranges = selected;
    entry.confirmed = true;
    if (Number.isFinite(startAt)) entry.startAt = startAt;
    pending.push(entry);
    update(entry, { state: 'queued', step: 'En attente' });
    void drain();
    return true;
  }

  function cancel(id) {
    const entry = jobs.get(id);
    if (!entry || terminal(entry.job) || entry.saving) return false;
    const message = 'Analyse annulée.';
    entry.controller.abort(new Error(message));
    void entry.prepared.then(() => clearReadingRequest(entry));
    update(entry, { state: 'failed', cancelled: true, step: message, error: message, status: { message, tone: 'info', details: '' } });
    return true;
  }

  function subscribe(callback) {
    subscribers.add(callback);
    return () => subscribers.delete(callback);
  }

  async function resumePendingTutorials() {
    const memory = await getMemory(getApi());
    const cards = await memory?.readIndex() || {};
    for (const [path, { readingRequest }] of Object.entries(cards)) {
      if (readingRequest?.revision === READING_REVISION) enqueueTutorial({ path });
    }
  }

  return {
    enqueueTutorial, confirmTutorial, resumePendingTutorials, jobOf: (id) => jobs.get(id)?.job, subscribe, cancel,
    activeJob: () => active?.job,
    pendingTutorials: () => [...jobs.values()].map(({ job }) => job).filter((job) => job.path && !terminal(job)),
    pendingJobForPath: (path) => [...jobs.values()].find(({ job }) => job.path === path && !terminal(job))?.job,
  };
}

export const { enqueueTutorial, confirmTutorial, resumePendingTutorials, jobOf, subscribe, cancel, activeJob, pendingJobForPath, pendingTutorials } = createTutorialJobs();

const cardFingerprint = (card) => card.fingerprint || (card.mediaKey?.startsWith('media:') ? card.mediaKey : null);

function matchesGalleryCard(card, media) {
  const fingerprint = cardFingerprint(card);
  if (fingerprint) return fingerprint === media.fingerprint;
  return card.analyzedSize == null || (card.analyzedSize === media.stat.size
    && Math.round(card.analyzedMtimeMs) === Math.round(media.stat.mtimeMs));
}

/** Catalogue de l'accueil : bibliothèque, pièces jointes lues et relevés en cours. */
export async function listGalleryTutorials(library, api = globalThis.window?.electronAPI) {
  const memory = await getTutorialMemory(api);
  const cards = await memory?.readGalleryIndex() || {};
  const libraryPaths = new Set(library.map(({ path }) => path));
  const paths = new Set([...libraryPaths, ...Object.keys(cards).filter((path) => cards[path]?.analyzedAt && isMp4Name(path))]);
  const candidates = [];
  for (const path of paths) {
    const card = cards[path] || {};
    const job = pendingJobForPath(path);
    const library = libraryPaths.has(path);
    const accessible = library || !api?.files?.exists || await api.files.exists(path).catch(() => false);
    const media = accessible ? await identifyPath(api, memory, path).catch(() => null) : null;
    const matches = media && matchesGalleryCard(card, media);
    if (card.analyzedAt && !matches && api?.media?.fingerprint) {
      candidates.push({ path, card, fingerprint: cardFingerprint(card), missing: true });
    }
    if (library || matches || job) {
      if (!media && card.analyzedAt && api?.media?.fingerprint) continue;
      candidates.push({ path, card: matches || !api?.media?.fingerprint || !card.analyzedAt ? card : {},
        fingerprint: media?.fingerprint, library });
    }
  }
  return mergeTutorialGallery(candidates);
}

/** Le sélecteur natif approuve le nouveau chemin, l’empreinte confirme le relevé. */
export async function locateGalleryTutorial(tutorial, api = globalThis.window?.electronAPI) {
  const selected = await api?.studio?.selectVideoFile?.();
  if (!selected) return null;
  const path = typeof selected === 'string' ? selected : selected.path || selected.filePath;
  if (!isMp4Name(path)) throw new Error('Choisis la vidéo au format MP4.');
  const memory = await getTutorialMemory(api);
  const media = await identifyPath(api, memory, path);
  const card = tutorial.card;
  if (!matchesGalleryCard(card, media) || (!cardFingerprint(card) && card.analyzedSize == null && path !== tutorial.path)) {
    throw new Error('Ce fichier ne correspond pas à la vidéo analysée. Choisis le fichier d’origine.');
  }
  if (path === tutorial.path) return path;
  const target = await memory?.restoreGalleryPath(tutorial.path, path, card, media);
  if (!target) throw new Error('Impossible de rattacher le relevé à cette vidéo.');
  return path;
}

/** Recherche locale seule, y compris la migration, pour rattacher une vidéo déjà lue. */
export async function findAnalyzedTutorial(path) {
  const api = globalThis.window?.electronAPI;
  const memory = await getTutorialMemory(api);
  if (!memory) return null;
  const media = await identifyPath(api, memory, path);
  const saved = await loadReading(api, memory, media);
  return saved ? {
    key: media.key, title: media.title, path, keyboard: resultFromMemory(saved).keyboard,
    ...(saved.analysis.coverage ? { step: coverageText(saved.analysis.coverage, media.duration || saved.duration) } : {}),
  } : null;
}

/** Catalogue des relevés encore valides, du plus récent au plus ancien. */
export async function listAnalyzedTutorials() {
  const api = globalThis.window?.electronAPI;
  const memory = await getTutorialMemory(api);
  if (!memory) return [];
  const cards = await memory.readIndex();
  const items = new Map();
  const missing = new Set();
  async function addItem(media) {
    if (items.has(media.key)) return;
    const { path } = media;
    const saved = await memory.loadAnalysis(path, media.stat, media);
    if (!saved) return;
    const item = {
      key: media.key, title: media.title, path, duration: media.duration || saved.analysis.stats?.duration || null,
      analyzedAt: saved.savedAt,
    };
    const card = cards[path] || {};
    if (media.youtubeId) item.youtubeId = media.youtubeId;
    if (saved.analysis.styleHint || card.styleHint) item.styleHint = saved.analysis.styleHint || card.styleHint;
    const probe = card.thumb ? null : await api.pedagogie?.thumbnail?.(path, { width: 360 }).catch(() => null);
    if (card.thumb || probe?.ok) {
      item.thumbnail = card.thumb || probe.dataUrl;
      if (!card.thumb) await memory.updateCard(path, { thumb: item.thumbnail, duration: item.duration || probe.duration });
    }
    items.set(media.key, item);
  }

  for (const [path, card] of Object.entries(cards)) {
    if (!card.analyzedAt) continue;
    const media = await identifyPath(api, memory, path).catch(() => null);
    if (media) await addItem(media);
    if (card.mediaKey && card.mediaKey !== media?.key) missing.add(card.mediaKey);
  }
  // Un fichier renommé dans la bibliothèque peut être retrouvé avant même d'être rouvert.
  for (const key of items.keys()) missing.delete(key);
  if (missing.size) {
    const listing = await listTutorialFiles(await libraryFolder());
    for (const { path } of listing.files) {
      if (cards[path]?.analyzedAt) continue;
      const media = await identifyPath(api, memory, path).catch(() => null);
      if (!media || !missing.has(media.key)) continue;
      await addItem(media);
      if (items.has(media.key)) missing.delete(media.key);
      if (!missing.size) break;
    }
  }
  return [...items.values()].sort((a, b) => b.analyzedAt.localeCompare(a.analyzedAt));
}

export { sendToAnalysis, sendToStudio } from './tutorial-routing.js';
