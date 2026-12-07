import * as tutorialJobs from './tutorial-jobs.js';
import { coverageText } from './tutorial-chunks.js';
import { youtubeVideoId } from './youtube-url.js';
import { isMp4Name } from './tutorial-library.js';
import { getTutorialMemory } from './tutorial-jobs.js';
import { keyboardReading } from './tutorial-reading.js';
import * as sourceReaders from './copilot-attachment-sources.js';
import { readCopilotContext } from './copilot-context.js';
import { sessionFingerprint } from './conversation-continuity.js';
import { liveTake } from '../recorder/live-take.js';
import { sendToAnalysis, sendToStudio } from './tutorial-routing.js';

const ATTACHMENTS_EVENT = 'copilot-attachments-change';
const noConversation = 'Ouvre une conversation pour joindre cette source.';
const videoTitle = (path) => typeof path === 'string' ? path.split(/[/\\]/).pop().replace(/\.mp4$/i, '') : 'Vidéo';
const ready = (ref, title, extra = {}) => ({ ref, title, status: 'ready', progress: 1, step: 'Prêt', ...extra });
const failure = (error) => ({ status: 'failed', error, step: 'Échec' });

async function readAnalyzedTutorial(key) {
  const memory = await getTutorialMemory();
  const saved = await memory?.loadAnalysisByKey(key);
  if (!saved) return null;
  const cards = await memory.readIndex();
  const existing = Object.entries(cards).filter(([, card]) => card.mediaKey === key);
  const files = globalThis.window?.electronAPI?.files;
  for (const [candidate, card] of existing) {
    if (await files?.exists?.(candidate).catch(() => false)) {
      const match = await tutorialJobs.findAnalyzedTutorial(candidate).catch(() => null);
      if (match?.key !== key) continue;
      return { ...match, title: card.name || card.title || match.title, youtubeId: card.youtubeId };
    }
  }
  // Le relevé par contenu reste utile même si le fichier n'est plus accessible.
  return {
    key, title: saved.title || videoTitle(saved.path), youtubeId: saved.youtubeId,
    keyboard: saved.keyboard || keyboardReading({ implemented: saved.analysis.source === 'video', reason: saved.analysis.reason }),
  };
}

/** Les fonctions du menu utilisent les mutations sérialisées existantes du Copilote. */
export function createCopilotAttachments({
  getCopilot = () => import('./copilot-tab.js'),
  eventTarget = globalThis.document,
  getElectron = () => globalThis.window?.electronAPI,
  jobs = tutorialJobs,
  readers = sourceReaders,
  analyzedTutorial = readAnalyzedTutorial,
  currentAnalysis = () => readCopilotContext('analysis'),
  isCapturing = () => liveTake.isCapturing(),
} = {}) {
  const watching = new Map();
  const restoring = new Set();
  let activeCapture = null;
  let startingCapture = false;

  async function reserve(kind, title, initialKey, options) {
    const id = globalThis.crypto.randomUUID();
    const item = { id, kind, title, status: 'processing', progress: 0, ref: { key: initialKey || id } };
    let conversationId = options?.conversationId;
    let copilot;
    const pin = ({ detail }) => {
      if (detail?.attachments?.some((attachment) => attachment.id === id)) conversationId = detail.conversationId;
    };
    try {
      eventTarget?.addEventListener(ATTACHMENTS_EVENT, pin);
      copilot = await getCopilot();
      await copilot.addConversationAttachment(item, conversationId);
    } catch (err) {
      console.warn('[Copilote] ouverture de la pièce jointe :', err);
    } finally {
      eventTarget?.removeEventListener(ATTACHMENTS_EVENT, pin);
    }
    return { item, conversationId, copilot };
  }

  async function update(record, patch) {
    if (!record.conversationId) return false;
    try {
      return await record.copilot.updateConversationAttachment(record.item.id, patch, record.conversationId);
    } catch (err) {
      console.warn('[Copilote] mise à jour de la pièce jointe :', err);
      return false;
    }
  }

  async function remove(record) {
    try {
      await record.copilot.removeConversationAttachment(record.item.id, record.conversationId);
    } catch (err) {
      console.warn('[Copilote] retrait de la pièce jointe :', err);
    }
  }

  // Tous les retours du menu suivent la forme d'une pièce jointe, sauf un dialogue annulé.
  async function attach(kind, title, key, options, operation, error) {
    function showInGallery(patch) {
      if (!patch || patch.status === 'failed' || !['tutorial', 'youtube'].includes(kind)) return;
      eventTarget?.dispatchEvent(new CustomEvent('tutorial-gallery-reopen', {
        detail: { path: patch.ref?.path, key: patch.ref?.key || key },
      }));
    }
    if (options?.gallery) {
      try {
        const patch = await operation(null);
        showInGallery(patch);
        return patch;
      } catch (err) {
        console.warn('[Pédagogie] ajout de vidéo :', err);
        return failure(error);
      }
    }
    const record = await reserve(kind, title, key, options);
    if (!record.conversationId) return { ...record.item, ...failure(noConversation) };
    try {
      const patch = await operation(record);
      if (!patch) { await remove(record); return null; }
      if (patch.status !== 'processing') await update(record, patch);
      showInGallery(patch);
      return { ...record.item, ...patch };
    } catch (err) {
      console.warn('[Copilote] source jointe indisponible :', err);
      const patch = failure(error);
      await update(record, patch);
      return { ...record.item, ...patch };
    }
  }

  const mediaRef = (source, previousKey) => ({
    key: source.key || previousKey, path: source.path, ...(source.youtubeId ? { youtubeId: source.youtubeId } : {}),
  });

  function watch(record, jobId, initial = record.item) {
    const { item, conversationId } = record;
    let owners = watching.get(jobId);
    if (!owners) { owners = new Set(); watching.set(jobId, owners); }
    if (owners.has(item.id)) return;
    owners.add(item.id);
    let stopped = false;
    let lastPatch;
    let subscription;
    const stop = (cancel = false) => {
      if (stopped) return;
      stopped = true;
      subscription?.();
      eventTarget?.removeEventListener(ATTACHMENTS_EVENT, removed);
      owners.delete(item.id);
      if (!owners.size) {
        watching.delete(jobId);
        if (cancel) jobs.cancel(jobId);
      }
    };
    const removed = ({ detail }) => {
      if (detail?.conversationId === conversationId && !detail.attachments?.some(({ id }) => id === item.id)) stop(true);
    };
    function observe(job) {
      if (stopped || job?.id !== jobId) return;
      const coverage = job.result?.analysis?.coverage;
      const finished = job.state === 'ready' || job.state === 'failed';
      const fields = {
        ref: mediaRef(job, initial.ref.key), title: job.title || initial.title,
        step: coverage ? coverageText(coverage, job.duration) : job.step,
        progress: Math.round(job.progress * 100) / 100, keyboard: job.keyboard,
        status: coverage?.length ? 'ready' : finished ? job.state : 'processing',
        ...(job.state === 'failed' ? { error: job.error || 'Cette vidéo n’a pas pu être analysée.' } : {}),
      };
      const signature = JSON.stringify(fields);
      if (signature === lastPatch) return;
      lastPatch = signature;
      void update(record, fields).then((kept) => {
        if (!kept && lastPatch === signature) stop(true);
      });
      if (finished) stop();
    }
    eventTarget?.addEventListener(ATTACHMENTS_EVENT, removed);
    subscription = jobs.subscribe(observe);
    observe(jobs.jobOf(jobId));
  }

  async function restoreTutorialAttachments(attachments, conversationId) {
    if (!conversationId) return;
    for (const item of attachments || []) {
      const path = item.ref?.path;
      if (!path || !['tutorial', 'youtube'].includes(item.kind)
        || !['processing', 'ready'].includes(item.status) || restoring.has(item.id)) continue;
      const job = jobs.pendingJobForPath?.(path);
      if (job && watching.get(job.id)?.has(item.id)) continue;
      if (!job && item.status !== 'processing') continue;
      restoring.add(item.id);
      try {
        const record = { item, conversationId, copilot: await getCopilot() };
        if (job) watch(record, job.id);
        else {
          // Une dernière sauvegarde a pu précéder la fermeture de l’application et de son observateur.
          const cached = await jobs.findAnalyzedTutorial(path);
          if (cached) await update(record, ready(mediaRef(cached), cached.title, { keyboard: cached.keyboard, step: cached.step }));
        }
      } catch (err) {
        console.warn('[Copilote] reprise de la pièce jointe indisponible :', err.message);
      } finally {
        restoring.delete(item.id);
      }
    }
  }

  function attachVideoFile(path, options) {
    return attach('tutorial', videoTitle(path), path, options, async (record) => {
      const selected = path ?? await getElectron()?.studio?.selectVideoFile?.();
      if (!selected) return null;
      const file = typeof selected === 'string' ? selected : selected.path || selected.filePath;
      if (!isMp4Name(file)) return failure('Choisis une vidéo au format MP4.');
      const cached = await jobs.findAnalyzedTutorial(file);
      if (cached) return ready(mediaRef(cached), cached.title, { keyboard: cached.keyboard, step: cached.step });
      const ref = { key: file, path: file };
      const patch = { ref, title: videoTitle(file), status: 'processing' };
      if (record && !await update(record, patch)) return null;
      const jobId = jobs.enqueueTutorial({ path: file });
      if (!record) return { ...patch, jobId };
      watch(record, jobId, patch);
      return patch;
    }, 'Cette vidéo n’a pas pu être ouverte.');
  }

  function attachYoutube(url, options) {
    const id = youtubeVideoId(url);
    return attach('youtube', 'Vidéo YouTube', id && 'youtube:' + id, options, (record) => {
      if (!id) return failure('Colle un lien vers une vidéo YouTube ou un Short.');
      const jobId = jobs.enqueueTutorial({ youtubeUrl: url });
      if (!record) return { status: 'processing', jobId };
      watch(record, jobId);
      return { status: 'processing' };
    }, 'Le téléchargement YouTube n’a pas pu démarrer.');
  }

  function attachAnalyzedTutorial(key, options) {
    return attach(typeof key === 'string' && key.startsWith('youtube:') ? 'youtube' : 'tutorial', 'Tutoriel analysé', key, options, async () => {
      const source = await analyzedTutorial(key);
      return source ? ready(mediaRef(source), source.title, { keyboard: source.keyboard, step: source.step }) : failure('Ce relevé de tutoriel est introuvable.');
    }, 'Ce relevé de tutoriel ne peut pas être ouvert.');
  }

  async function list(read) {
    try { return await read(); } catch { return []; }
  }

  function attachSession(id, options) {
    return attach('session', 'Session MIDI', id, options, async () => {
      const session = await readers.readPlayingSession(id);
      if (!session) return failure('Cette session MIDI ne contient aucune note ou est introuvable.');
      return ready({ key: id, fingerprint: sessionFingerprint(session) }, session.name || id);
    }, 'Cette session MIDI ne peut pas être ouverte.');
  }

  async function startPlayingCapture(options) {
    if (startingCapture || activeCapture || isCapturing()) return failure('Une prise est déjà en cours.');
    startingCapture = true;
    try {
      const record = await reserve('take', 'Ton jeu', null, options);
      if (!record.conversationId) return { ...record.item, ...failure(noConversation) };
      if (!record.copilot.toggleReviewCapture || isCapturing()) {
        const patch = failure('La capture n’est pas disponible ou une prise est déjà en cours.');
        await update(record, patch);
        return { ...record.item, ...patch };
      }
      try {
        await record.copilot.toggleReviewCapture();
      } catch {
        const patch = failure('La capture n’a pas pu démarrer.');
        await update(record, patch);
        return { ...record.item, ...patch };
      }
      activeCapture = record;
      return record.item;
    } finally {
      startingCapture = false;
    }
  }

  async function stopPlayingCapture() {
    const record = activeCapture;
    if (!record) return failure('Démarre une prise pour pouvoir la joindre.');
    activeCapture = null;
    let take;
    try { if (isCapturing()) take = await record.copilot.toggleReviewCapture(); } catch { /* aucune prise disponible */ }
    const patch = take?.events?.length
      ? ready({ key: record.item.id, take }, record.item.title)
      : failure('La prise est terminée ou aucune note n’a été jouée.');
    await update(record, patch);
    return { ...record.item, ...patch };
  }

  function attachStudioTrack(id, stem, options) {
    return attach('studio', 'Morceau du Studio', id, options, async () => {
      const context = await readers.readStudioTrack(id, stem, currentAnalysis());
      return context ? ready({ key: id, stem: stem || null, context }, context.name) : failure('Ce morceau ou cette piste du Studio est introuvable.');
    }, 'Ce morceau du Studio ne peut pas être ouvert.');
  }

  function attachAnalysisGrid(id, options) {
    return attach('analysis', 'Grille d’Analyse', id, options, async () => {
      const entries = await readers.readAnalysisGrids(currentAnalysis());
      const grid = entries.find((entry) => entry.id === id);
      return grid ? ready({ key: id, context: readers.analysisGridContext(grid) }, grid.title) : failure('Cette grille d’Analyse est introuvable.');
    }, 'Cette grille d’Analyse ne peut pas être ouverte.');
  }

  return {
    attachVideoFile, attachYoutube, attachAnalyzedTutorial, attachSession, startPlayingCapture, stopPlayingCapture, attachStudioTrack, attachAnalysisGrid,
    restoreTutorialAttachments,
    listMyPlaying: () => list(readers.readMyPlayingList),
    listStudioTracks: () => list(readers.readStudioTracks),
    listAnalysisGrids: () => list(async () => (await readers.readAnalysisGrids(currentAnalysis())).map(({ id, title, date, analysis }) => ({
      id, title, date, duration: analysis.duration,
    }))),
  };
}

export const {
  attachVideoFile, attachYoutube, attachAnalyzedTutorial, listMyPlaying, attachSession, startPlayingCapture,
  stopPlayingCapture, listStudioTracks, attachStudioTrack, listAnalysisGrids, attachAnalysisGrid,
  restoreTutorialAttachments,
} = createCopilotAttachments();

export { sendToAnalysis, sendToStudio };
export { listAnalyzedTutorials } from './tutorial-jobs.js';

/** Actions disponibles sur une vidéo jointe dont le clavier lumineux n'a pas pu être lu. */
export function tutorialAttachmentRoutes(attachment) {
  const path = attachment?.ref?.path;
  if (!path || attachment?.keyboard?.readable !== false || !['tutorial', 'youtube'].includes(attachment.kind)) return null;
  return { path, sendToAnalysis: () => sendToAnalysis(path), sendToStudio: () => sendToStudio(path) };
}
