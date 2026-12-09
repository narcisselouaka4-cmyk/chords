// [Claude] — 2026-10-03 — Pédagogie IA, lot 5 : la mémoire des tutoriels.
//
// Narcisse a choisi « Analyse gardée en mémoire » et « Accueil en vignettes ». Le relevé
// d'un tuto (accords, notes du prof, parole, tonalité) est gardé dans un fichier à côté
// des données de l'application : rouvrir un tuto déjà lu est instantané, sans refaire
// la lecture des images ni l'écoute du son. Une petite fiche par tuto (vignette, durée,
// date du relevé) nourrit l'accueil en cartes.
//
//   ~/PianoJazzChords/Pedagogie/memoire/index.json   fiches de l'accueil, par chemin
//   ~/PianoJazzChords/Pedagogie/memoire/<clé>.json   relevé complet d'un tuto
//
// La conversation du Copilote sur un tuto est déjà gardée par le Copilote lui-même
// (copilot-history.js, reprise par resumeOrStartConversation) : rien à faire ici.
//
// Les nouveaux relevés sont liés au contenu. La taille et la date restent le contrôle
// de migration des anciens relevés, dont seule la clé de chemin était connue.
//
// Les accès au disque passent par l'API `files` d'Electron (preload), injectée : le
// module se teste sans Electron (test-tutorial-memory.js). Refaire le relevé d'un tuto
// réécrit simplement son fichier.

import { summarizeTutorial } from './tutorial-gallery-summary.js';
import { splitTime } from './passage-range.js';

export const MEMORY_VERSION = 1;

// [Claude] — 2026-10-09 — Révision de la LECTURE du clavier dessiné. Narcisse a refait son test du
// lick de « Gospel Piano Harmony Secrets » (0:20–0:22) : « Copilot ne joue que 4 ou 5 des 19 à 26
// notes ». Un tuto déjà lu revient de la mémoire sans relire la vidéo : son relevé à 8 images/s,
// fait avant la relecture fine des passages rapides, revenait tel quel. Un relevé lu à l'image
// d'une révision plus ancienne est donc relu (une fois). Certaines révisions s'appliquent à tous les relevés.
//   1 : 8 images/s
//   2 : + relecture à 30 images/s des passages rapides (fine-reading.js)
//   3 : [Claude] — 2026-10-14 — clavier sous les mains du prof, touches allumées seulement à la
//       frappe (flash-notes.js), noire voisine qui déborde. Un tuto relevé AU SON faute de clavier
//       reconnu est aussi relu une fois : son clavier peut l'être maintenant (« Next Level Worship »).
//   4 : [Claude] — 2026-10-16 — noires allumées en rouge (saturation franche ≠ peau), et surtout
//       clavier TEINTÉ : la couleur du clavier au repos est apprise par image, au lieu de supposer
//       qu'elle est grise. Sans cette révision, un relevé déjà gardé garderait sa lecture fausse —
//       « Passing chords… Drop 2 » restait à 52 touches allumées, et le Copilote continuait de dire
//       qu'aucune note n'avait été lue. Voir bugs/open/pedagogie-clavier-teinte-tout-lu-comme-allume.
//   5 : [Claude] — 2026-10-16 — Relevés de la révision 4 à jeter. Narcisse : « le Copilote fait très
//       clairement n'importe quoi » en rejouant « Amazing Grace ». Mesuré : le relevé gardé de cette
//       vidéo (relu le 16/10 à 12:22) ne contient que 127 notes, dont 90 en octave 2, là où celui du
//       4 octobre en avait 603, en octaves 3 et 4. Or le code actuel, rejoué hors Electron exactement
//       comme l'application le lance (8 i/s + relecture fine à 30 i/s, mêmes modules), rend 603 notes
//       en octaves 3 et 4 : la lecture est bonne, c'est le relevé ENREGISTRÉ qui est abîmé. Cette
//       révision le fait relire. Si une vidéo revient encore abîmée, la cause est dans ce que seul
//       Electron fait (sondes de géométrie, fenêtres de relecture) : la chercher là, pas dans la
//       couleur des touches (vérifiée identique à l'ancienne lecture, 575 touches lues sur 176 images).
//   6 : [Claude] — 2026-10-28 — La cause de la révision 5 était bien dans les SONDES de géométrie.
//       « Amazing Grace » montre deux claviers de même étendue (le clavier dessiné qui s'allume, en
//       haut ; le vrai piano sous les mains, en bas). Depuis le 14/10, le vrai piano est aussi reconnu
//       (stratégie « bande ») : 5 sondes sur 24 le voyaient, et l'une d'elles, avec une noire de plus,
//       l'emportait. Plus rien ne s'allumait : 97 notes rejouées de 0:03 à 2:55 au lieu de 562.
//       format-detector.js fait voter d'abord sur l'EMPLACEMENT du clavier ; les relevés lus avec
//       l'ancienne règle sont relus.
//   7 : [Claude] — 2026-11-01 — La transcription du piano au son échouait toujours (modèle non
//       téléchargé ou refusé par torch >= 2.6 : electron/piano-transcriber.py). Les relevés lus sans
//       elle sont relus, pour que le son recoupe enfin l'image.
//   8 : [Codex] — 2026-11-15 — Relecture des noires au corps de la touche (le bord
//       restait gris sur « Rebelion »), fins lues conservées même sur un rendu bref,
//       et aucune pédale inventée pour le rejeu d'un clavier dessiné.
//   9 : [Codex] — 2026-11-15 — Le moteur Electron atteste sa propre version :
//       un ancien processus principal ne doit pas produire un cache « à jour »
//       après le seul rechargement de l'interface. Durées brèves recoupées au son.
//  10 : [Codex] — 2026-11-16 — Nuances individuelles et microtiming recoupés
//       au son ; le volume global ne remplace plus les vélocités transcrites.
//  11 : [Codex] — 2026-11-16 — Quasi-contacts de phrase corroborés image/son,
//       précision des fins à la milliseconde, vraies tenues longues préservées.
// 12 : [Claude] — 2026-12-05 — Pendant la parole, aucune note n'est ajoutée au seul son (sa voix était transcrite
//      comme du piano : 316 notes fausses sur un Short de Narcisse).
// 13 : Langue et confiance de la transcription parlée, sur tous les types de relevé.
// 14 : Barres du piano-roll et signalement des relevés image très incomplets.
// 15 : Passe fine et regroupement des contours d'une même barre.
export const READING_REVISION = 15;
const SPEECH_READING_REVISION = 13;
const DRAWN_READING_REVISION = 14;
/** Version du lecteur d'images chargé dans le processus principal Electron. */
export const IMAGE_READER_REVISION = 2;
/** Révision propre aux barres : les autres claviers dessinés conservent leur relevé. */
// 4 : [Claude] — 2026-12-07 — Blanches voisines tenues ensemble (bande sans bord intérieur) : Noir 1:25.
// 5 : [Claude] — 2026-12-07 — Barres colorées moirées : tenues entières (Just the Two of Us : 1 755 → 158 éclats).
// 6 : [Codex] — 2026-12-07 — Attaques et fins projetées avec une vitesse variable selon la hauteur ou le passage.
// 7 : [Codex] — 2026-12-07 — Cadences alternées, appuis près d'une fin commune et contours immobiles.
// 8 : [Codex] — 2026-12-07 — Bords masqués, deux barres superposées et transitions de cadence.
// 9 : [Codex] — 2026-12-08 — Contours intermittents écartés et mains attribuées par attaque.
// 10 : [Codex] — 2026-12-08 — Têtes roses sombres retrouvées par l'étiquette et la frappe du clavier.
// 11 : [Claude] — 2026-12-08 — Fin d'une tenue recueillie par un reflet rendue à la note suivie (Do5 de 0:45).
// 12 : [Claude] — 2026-12-08 — Étiquette blanche lue sur la colonne voisine écartée (Do2 sous les Ré♭2).
// 13 : [Claude] — 2026-12-09 — Barre coupée par son nom réunie (Do6 bégayés de 0:37) ; débordements d'une
//      blanche sur la noire voisine écartés (Fa♯2 de 0:35, La♭3 de 0:34) ; bord gris du nom écarté.
export const ROLL_READING_REVISION = 13;
// 1 : Nuances des barres recoupées sur des fenêtres où le retard son-image est stable.
// 2 : [Claude] — 2026-12-08 — Retard son-image suivi de proche en proche, tout le morceau écouté ;
//     dates du jeu entendu pour le rejeu (performanceStart).
export const ROLL_SOUND_READING_REVISION = 2;

export function isCurrentImageReader(result) {
  return result?.readerRevision === IMAGE_READER_REVISION
    && (!Array.isArray(result.rollNotes) || result.rollRevision === ROLL_READING_REVISION);
}
/** Relit les anciens relevés et vérifie aussi la version du lecteur de clavier dessiné. */
export function staleImageReading(analysis) {
  if (!analysis) return false;
  const drawn = analysis.source === 'video' || /clavier dessiné/.test(String(analysis.notesSource || ''));
  const revision = Number(analysis.readingRevision) || 1;
  if (analysis.rollRevision != null || analysis.rollSpeed || analysis.notesSource === 'image (barres défilantes)') {
    if (analysis.rollRevision !== ROLL_READING_REVISION) return true;
    const sound = analysis.soundCheck;
    const needsWindows = !sound || (sound.reliable && sound.performanceAlignment == null && sound.reason !== 'sparse-image');
    if (needsWindows && analysis.rollSoundRevision !== ROLL_SOUND_READING_REVISION) return true;
  }
  if (drawn) return revision < DRAWN_READING_REVISION || analysis.imageReaderRevision !== IMAGE_READER_REVISION;
  return (analysis.source === 'audio' || analysis.source === 'v2n') && revision < SPEECH_READING_REVISION;
}

/** Ancienne clé de chemin et identifiant historique du catalogue : FNV-1a 32 bits. */
export function memoryKey(path) {
  let hash = 0x811c9dc5;
  for (const ch of String(path || '')) {
    hash ^= ch.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Dossier de la mémoire, sous le dossier personnel. */
export function memoryDir(home) {
  return `${String(home || '').replace(/\/+$/, '')}/PianoJazzChords/Pedagogie/memoire`;
}

const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

/**
 * Le relevé à garder : ce que l'écran recalculerait à la lecture.
 * @param {{path: string, stat?: {size: number, mtimeMs: number}|null, analysis: object,
 *   comparison?: object|null, narration?: object[], key?: string|null,
 *   notesUnavailable?: string|null, status?: {message: string, details?: string}|null}} entry
 * @param {Date} [now]
 */
export function packAnalysis({ path, stat = null, analysis, comparison = null, narration = [], key = null, notesUnavailable = null, status = null }, now = new Date()) {
  return {
    version: MEMORY_VERSION,
    path,
    size: Number.isFinite(stat?.size) ? stat.size : null,
    mtimeMs: Number.isFinite(stat?.mtimeMs) ? stat.mtimeMs : null,
    savedAt: now.toISOString(),
    analysis: clone(analysis),
    comparison: clone(comparison),
    narration: clone(narration) || [],
    key,
    notesUnavailable,
    status: clone(status),
  };
}

/**
 * Le relevé gardé, s'il est encore celui de ce fichier ; null sinon (autre version de
 * la mémoire, fichier remplacé, contenu illisible).
 * @param {object|null} saved
 * @param {{size: number, mtimeMs: number}|null} stat - état actuel du fichier
 */
export function unpackAnalysis(saved, stat = null) {
  if (!saved || typeof saved !== 'object' || saved.version !== MEMORY_VERSION) return null;
  if (!saved.analysis || !Array.isArray(saved.analysis.segments)) return null;
  if (saved.analysis.coverage && saved.analysis.readingRevision !== READING_REVISION
    && (saved.parts || saved.analysis.readingRevision !== DRAWN_READING_REVISION)) return null;
  if (staleImageReading(saved.analysis)) return null;
  if (stat && saved.size != null && (saved.size !== stat.size || Math.round(saved.mtimeMs) !== Math.round(stat.mtimeMs))) return null;
  return saved;
}

/**
 * Instant de la vignette : un peu après le début (les tutos s'ouvrent souvent sur un
 * titre ou un visage), 12 % de la durée, entre 1 s et 60 s, avant la fin.
 */
export function thumbnailTime(duration) {
  const d = Number(duration);
  if (!Number.isFinite(d) || d <= 0) return 0;
  return Math.round(Math.min(Math.max(1, d * 0.12), 60, Math.max(0, d - 0.5)) * 10) / 10;
}

/**
 * Arguments ffmpeg de la vignette (electron/main.js, « pedagogie:thumbnail ») : une
 * seule image JPEG sur la sortie standard, prise à `at` secondes, large de `width`, de
 * la vraie piste vidéo (jamais l'image de couverture d'une vidéo YouTube).
 */
export function thumbnailArgs(filePath, at, width = 360) {
  return ['-v', 'error', '-ss', String(at), '-i', filePath, '-map', '0:V:0', '-frames:v', '1',
    '-vf', `scale=${Math.round(width)}:-2`, '-q:v', '5', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'];
}

/** Durée « 12:05 » d'une fiche (ou ''). */
export function cardDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const { h, m, s: second } = splitTime(seconds);
  const s = String(second).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * La mémoire, sur le disque. `files` : l'API d'Electron (readFile, writeFile, ensureDir,
 * exists) ; `home` : le dossier personnel.
 */
export function createTutorialMemory(files, home) {
  const dir = memoryDir(home);
  const indexPath = `${dir}/index.json`;
  const analysisPath = (path, mediaKey) => {
    const [kind, value] = String(mediaKey || '').split(':');
    let name = memoryKey(path);
    if (kind === 'media' && /^[a-f0-9]{64}$/.test(value)) name = `media${value}`;
    if (kind === 'youtube' && /^[\w-]{11}$/.test(value)) {
      // Le nom sur disque reste portable et distingue les ID YouTube selon la casse.
      name = `youtube${[...value].map((ch) => ch.charCodeAt(0).toString(16)).join('')}`;
    }
    return `${dir}/${name}.json`;
  };
  let ready = null;
  let indexPromise = null;
  // Les écritures de l'index se suivent (lire, changer, écrire) : jamais deux à la fois.
  let queue = Promise.resolve();

  const ensure = () => {
    if (!ready) ready = Promise.resolve(files?.ensureDir?.(dir)).catch(() => null);
    return ready;
  };
  const serialize = (task) => {
    const operation = queue.then(task);
    queue = operation.catch(() => {});
    return operation;
  };
  const readJson = async (path) => {
    try {
      if (files?.exists && !(await files.exists(path))) return null;
      const text = await files.readFile(path);
      return text ? JSON.parse(text) : null;
    } catch (_) {
      return null;
    }
  };

  /** Les fiches de l'accueil : { [chemin]: { duration, thumb, analyzedAt } }. */
  function readIndex() {
    indexPromise ??= readJson(indexPath).then((saved) => (
      saved?.cards && typeof saved.cards === 'object' ? saved.cards : {}
    ));
    return indexPromise;
  }

  async function writeCard(path, patch) {
    await ensure();
    const cards = await readIndex();
    const card = { ...(cards[path] || {}), ...patch };
    await files.writeFile(indexPath, JSON.stringify({ version: MEMORY_VERSION, cards: { ...cards, [path]: card } }));
    cards[path] = card;
    return card;
  }

  /** Complète la fiche d'un tuto (vignette, durée, date du relevé). */
  function updateCard(path, patch) {
    return serialize(() => writeCard(path, patch)).catch((err) => {
      console.warn('[Pedagogie] fiche non enregistrée :', err?.message || err);
      return null;
    });
  }

  function attachAnalysis(path, packed, media) {
    return readIndex().then((cards) => {
      const card = cards[path];
      const duration = media?.duration || packed.duration || packed.analysis.stats?.duration || card?.duration;
      const chapters = media?.chapters?.length ? media.chapters : packed.analysis.chapters || card?.chapters;
      const shared = !packed.gallery && media?.key && Object.values(cards).find((candidate) =>
        candidate?.mediaKey === media.key && candidate.analyzedAt === packed.savedAt && candidate.gallery);
      return writeCard(path, {
        analyzedAt: packed.savedAt,
        ...(media?.key ? { mediaKey: media.key, fingerprint: media.fingerprint, youtubeId: media.youtubeId } : {}),
        ...(card?.fingerprint && media?.fingerprint && card.fingerprint !== media.fingerprint ? { thumb: null } : {}),
        ...(media?.title ? { title: media.title } : {}),
        ...(duration > 0 ? { duration } : {}),
        ...(Number.isFinite(packed.size) ? { analyzedSize: packed.size } : {}),
        ...(Number.isFinite(packed.mtimeMs) ? { analyzedMtimeMs: packed.mtimeMs } : {}),
        ...(chapters?.length ? { chapters } : {}),
        gallery: packed.gallery ?? shared?.gallery ?? summarizeTutorial(packed, duration, chapters),
      });
    });
  }

  /** Garde le relevé d'un tuto, et note sur sa fiche qu'il est lu. */
  function saveAnalysis(entry) {
    const packed = packAnalysis(entry);
    if (entry.media) Object.assign(packed, {
      mediaKey: entry.media.key,
      fingerprint: entry.media.fingerprint,
      title: entry.media.title,
      duration: entry.media.duration,
      youtubeId: entry.media.youtubeId,
      keyboard: entry.keyboard,
      v2nState: entry.v2nState,
      ...(entry.parts ? { parts: entry.parts } : {}),
    });
    packed.gallery = summarizeTutorial(packed, entry.media?.duration || packed.analysis.stats?.duration,
      entry.media?.chapters?.length ? entry.media.chapters : packed.analysis.chapters);
    return serialize(async () => {
      await ensure();
      await files.writeFile(analysisPath(entry.path, packed.mediaKey), JSON.stringify(packed));
      await attachAnalysis(entry.path, packed, entry.media);
      return packed;
    });
  }

  /** Migre l'ancien relevé au premier accès, en conservant la date et le fichier d'origine. */
  async function loadAnalysis(path, stat = null, media = null) {
    if (!media?.key) return unpackAnalysis(await readJson(analysisPath(path)), stat);
    const target = analysisPath(path, media.key);
    return serialize(async () => {
      const current = await readJson(target);
      if (current) {
        const sameContent = (media.youtubeId && !current.analysis?.coverage) || current.fingerprint === media.fingerprint;
        const saved = current.mediaKey === media.key && sameContent && unpackAnalysis(current);
        if (!saved) return null;
        const cards = await readIndex();
        const card = cards[path];
        if (card?.mediaKey !== media.key || card.analyzedAt !== saved.savedAt || card.fingerprint !== media.fingerprint || !card.gallery) {
          await attachAnalysis(path, saved, media).catch((err) => console.warn('[Pedagogie] fiche non enregistrée :', err.message));
        }
        return saved;
      }
      // Sans état actuel du fichier, la concordance avec un ancien relevé ne peut pas être vérifiée.
      const legacy = stat && unpackAnalysis(await readJson(analysisPath(path)), stat);
      if (!legacy || legacy.path !== path || legacy.size == null || legacy.mtimeMs == null) return null;
      const migrated = { ...legacy, mediaKey: media.key, fingerprint: media.fingerprint, duration: media.duration, title: media.title };
      try {
        await ensure();
        await files.writeFile(target, JSON.stringify(migrated));
        await attachAnalysis(path, migrated, media);
      } catch (err) {
        console.warn('[Pedagogie] relevé ancien non migré :', err?.message || err);
      }
      return migrated;
    });
  }

  /** Récupère les anciens résumés et les relevés écrits avant leur fiche (par ex. après un arrêt). */
  let galleryIndex;
  function readGalleryIndex() {
    galleryIndex ??= serialize(async () => {
      const cards = await readIndex();
      const known = new Set();
      const register = async (file, indexedPath) => {
        const saved = await readJson(file);
        const path = saved?.path;
        if (saved?.version !== MEMORY_VERSION || !/\.mp4$/i.test(path || '')
          || !Array.isArray(saved.analysis?.segments) || !saved.savedAt
          || file !== analysisPath(path, saved.mediaKey)) return;
        // Une ancienne révision peut encore renseigner la galerie. L'ouverture
        // continue de passer par loadAnalysis et ses contrôles de validité.
        const media = saved.mediaKey ? { key: saved.mediaKey, fingerprint: saved.fingerprint,
          youtubeId: saved.youtubeId, title: saved.title, duration: saved.duration } : null;
        const target = indexedPath || path;
        const previous = cards[target];
        if (previous?.analyzedAt > saved.savedAt && previous.gallery) return;
        if (previous?.mediaKey && previous.mediaKey !== saved.mediaKey) return;
        try {
          await attachAnalysis(target, saved, media);
        } catch (err) {
          console.warn('[Pedagogie] résumé de galerie non enregistré :', err.message);
        }
      };
      for (const [path, card] of Object.entries(cards)) {
        if (!card?.analyzedAt) continue;
        const file = analysisPath(path, card.mediaKey);
        known.add(file);
        if (!card.gallery) await register(file, path);
      }
      const filesInMemory = files.readDir ? await files.readDir(dir).catch(() => []) : [];
      for (const { name, isFile } of filesInMemory) {
        if (!isFile || !/^(?:[a-f0-9]{8}|media[a-f0-9]{64}|youtube[a-f0-9]{22})\.json$/.test(name)) continue;
        const file = `${dir}/${name}`;
        if (!known.has(file)) await register(file);
      }
      return cards;
    });
    return galleryIndex;
  }

  function restoreGalleryPath(previousPath, path, card, media) {
    return serialize(async () => {
      const previous = await readJson(analysisPath(previousPath, card.mediaKey));
      if (!previous || !Array.isArray(previous.analysis?.segments)) return null;
      if (!card.mediaKey) {
        const migrated = { ...previous, path, mediaKey: media.key, fingerprint: media.fingerprint,
          title: card.title || media.title, duration: media.duration };
        const destination = analysisPath(path, media.key);
        if (!(await readJson(destination))) await files.writeFile(destination, JSON.stringify(migrated));
      }
      const saved = await readJson(analysisPath(path, media.key));
      if (!saved) return null;
      await attachAnalysis(path, saved, { ...media, title: card.title || media.title });
      const current = (await readIndex())[path];
      return writeCard(path, { name: current.name || card.name, thumb: current.thumb || card.thumb });
    });
  }

  /** Oublie un tuto : sa fiche et son relevé (la vidéo n'est pas touchée ici). */
  function forget(path) {
    return serialize(async () => {
      await ensure();
      const cards = await readIndex();
      const mediaKey = cards[path]?.mediaKey;
      delete cards[path];
      await files.writeFile(indexPath, JSON.stringify({ version: MEMORY_VERSION, cards }));
      try { await files.deleteFile?.(analysisPath(path)); } catch (_) { /* pas de relevé gardé */ }
      if (mediaKey && !Object.values(cards).some((card) => card.mediaKey === mediaKey)) {
        try { await files.deleteFile?.(analysisPath(path, mediaKey)); } catch (_) { /* pas de relevé gardé */ }
      }
      return true;
    }).catch((err) => {
      console.warn('[Pedagogie] fiche non effacée :', err?.message || err);
      return false;
    });
  }

  /** Relevé déjà rattaché à un contenu, utilisable même après déplacement de la vidéo. */
  async function loadAnalysisByKey(key) {
    if (!/^(?:media:[a-f0-9]{64}|youtube:[\w-]{11})$/.test(key || '')) return null;
    const saved = await readJson(analysisPath('', key));
    return saved?.mediaKey === key ? unpackAnalysis(saved) : null;
  }

  return { dir, readIndex, readGalleryIndex, restoreGalleryPath, updateCard, saveAnalysis, loadAnalysis, loadAnalysisByKey, analysisPath, forget };
}
