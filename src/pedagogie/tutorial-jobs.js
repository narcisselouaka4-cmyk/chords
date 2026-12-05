import { createTutorialMemory } from './tutorial-memory.js';
import { isMp4Name, libraryFolder, listTutorialFiles, tutorialDisplayName } from './tutorial-library.js';
import { keyboardReading, readTutorial } from './tutorial-reading.js';
import { youtubeVideoId } from './youtube-url.js';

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
    duration: Number(link?.duration) || stat.duration || Number(card?.duration) || null,
    title: card?.name || link?.title || basename(path),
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
  return {
    analysis: saved.analysis,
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
    update(entry, { state: 'failed', step: status.message, status, error: status.message });
  }

  function ready(entry, result, savedAt = null, cached = false) {
    update(entry, {
      state: 'ready', progress: 1, step: cached ? 'Analyse retrouvée' : 'Guide prêt',
      result, cached, analyzedAt: savedAt, keyboard: result.keyboard, status: result.status,
    });
  }

  function useMedia(entry, media) {
    const { path, key, title, youtubeId, duration } = media;
    update(entry, { path, key, title, youtubeId, duration });
  }

  async function prepare(entry) {
    const api = getApi();
    const memory = await getMemory(api);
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
      useMedia(entry, entry.media);
      const saved = entry.force ? null : await loadReading(api, memory, entry.media);
      signal.throwIfAborted();
      if (saved) ready(entry, resultFromMemory(saved), saved.savedAt, true);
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
      const { fingerprint, key, title, youtubeId, duration } = media;
      await memory?.updateCard(media.path, { fingerprint, mediaKey: key, title, youtubeId, duration });
      return media;
    } finally {
      signal.removeEventListener('abort', abort);
      unsubscribe?.();
    }
  }

  async function run(entry, { api, memory }) {
    const signal = entry.controller.signal;
    let media = entry.media && await identifyPath(api, memory, entry.media.path);
    if (!media || (entry.job.youtubeUrl && media.key !== entry.job.key)) media = await download(entry, api, memory);
    signal.throwIfAborted();
    useMedia(entry, media);
    if (!entry.force) {
      // Un travail précédent a pu analyser une copie pendant que celui-ci attendait.
      const saved = await memory?.loadAnalysis(media.path, media.stat, media);
      signal.throwIfAborted();
      if (saved) { ready(entry, resultFromMemory(saved), saved.savedAt, true); return; }
    }
    if (!api?.pedagogie?.analyzeVideo) throw new Error('L’analyse vidéo est indisponible dans cet environnement.');
    const report = (patch) => update(entry, patch);
    update(entry, { startedAt: entry.job.startedAt || Date.now() });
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
          if (!terminal(entry.job)) fail(entry, { message: messageOf(err), tone: 'error', details: '' });
        } finally {
          active = null;
        }
      }
    } finally {
      draining = false;
    }
  }

  function enqueueTutorial({ path, youtubeUrl, force = false } = {}) {
    if (Boolean(path) === Boolean(youtubeUrl)) throw new Error('Choisis un fichier MP4 ou un lien YouTube.');
    if (path && !isMp4Name(path)) throw new Error('Seuls les fichiers .mp4 peuvent être analysés.');
    const youtubeId = youtubeUrl ? youtubeVideoId(youtubeUrl) : undefined;
    if (youtubeUrl && !youtubeId) throw new Error('Lien YouTube invalide. Colle un lien vers une vidéo ou un Short.');
    for (const { job } of jobs.values()) {
      if (!terminal(job) && (path ? job.path === path : job.youtubeId === youtubeId)) return job.id;
    }
    const id = globalThis.crypto.randomUUID();
    const entry = { controller: new AbortController(), force, job: { id, path, youtubeUrl, youtubeId } };
    jobs.set(id, entry);
    pending.push(entry);
    entry.prepared = Promise.resolve().then(() => prepare(entry)).catch((err) => {
      if (!terminal(entry.job)) fail(entry, { message: messageOf(err), tone: 'error', details: '' });
    });
    update(entry, { state: 'queued', progress: 0, step: 'En attente', key: youtubeId ? `youtube:${youtubeId}` : null, startedAt: null });
    void drain();
    return id;
  }

  function cancel(id) {
    const entry = jobs.get(id);
    if (!entry || terminal(entry.job) || entry.saving) return false;
    const message = 'Analyse annulée.';
    entry.controller.abort(new Error(message));
    update(entry, { state: 'failed', cancelled: true, step: message, error: message, status: { message, tone: 'info', details: '' } });
    return true;
  }

  function subscribe(callback) {
    subscribers.add(callback);
    return () => subscribers.delete(callback);
  }

  return {
    enqueueTutorial, jobOf: (id) => jobs.get(id)?.job, subscribe, cancel,
    activeJob: () => active?.job,
    pendingJobForPath: (path) => [...jobs.values()].find(({ job }) => job.path === path && !terminal(job))?.job,
  };
}

export const { enqueueTutorial, jobOf, subscribe, cancel, activeJob, pendingJobForPath } = createTutorialJobs();

/** Recherche locale seule, y compris la migration, pour rattacher une vidéo déjà lue. */
export async function findAnalyzedTutorial(path) {
  const api = globalThis.window?.electronAPI;
  const memory = await getTutorialMemory(api);
  if (!memory) return null;
  const media = await identifyPath(api, memory, path);
  const saved = await loadReading(api, memory, media);
  return saved ? { key: media.key, title: media.title, path, keyboard: resultFromMemory(saved).keyboard } : null;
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
