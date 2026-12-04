import { getEffectiveChord } from '../chord-engine/chord-display.js';
import { readGridView } from '../analyzer/grid-project.js';
import { buildProjectPath, extractCachedAnalysis, tryApplyProjectOverrides, validateProjectSchema, verifyAudioIdentity } from '../ui/chord-editor.js';
import { getOriginalPath, listTracks, loadMetadata } from '../recorder/studio-storage.js';
import { getStems } from '../audio/stem-separator.js';
import { listSessions, loadSession } from '../recorder/session-manager.js';
import { reviewTake, takeContextLines } from '../recorder/take-review.js';

const titleOf = (path) => String(path || '').split(/[/\\]/).pop();
const seconds = (x) => Number(x) > 0 ? Number(x) : null;
const stemNames = { bass: 'Basse', drums: 'Batterie', vocals: 'Voix', other: 'Autres instruments', piano: 'Piano', guitar: 'Guitare' };
const files = () => globalThis.window?.electronAPI?.files;

export async function readMyPlayingList() {
  if (!files()) return [];
  return (await listSessions()).filter((session) => session.sourceType !== 'audio' && (session.noteCount > 0 || session.preview?.length))
    .map(({ id, name, date, duration }) => ({ id, title: name || id, date, duration }));
}

export async function readPlayingSession(id) {
  if (!files() || !/^Session_\d+$/.test(id || '')) return null;
  const { session, events } = await loadSession(id);
  if (!events.some((event) => event.type === 'note_on' && event.velocity > 0)) return null;
  const { name, date, duration, key, tempo, noteCount, chordCount, comments } = session;
  return { sessionId: id, name, date, duration, key, tempo, noteCount, chordCount, comments, events, source: 'Session MIDI enregistrée' };
}

export function playingPortrait(events) {
  if (!Array.isArray(events) || !events.some((event) => event.type === 'note_on' && event.velocity > 0)) return [];
  // Ce portrait est un extrait. Les événements originaux restent disponibles pour le rejeu.
  const limit = 4000;
  const review = reviewTake(events.slice(0, limit));
  const lines = takeContextLines(review, { title: '## Jeu enregistré au clavier', maxChords: 12 });
  if (events.length > limit) lines.unshift(`Portrait du début de la prise (${limit} événements MIDI sur ${events.length}).`);
  return lines;
}

/** Lecture des projets présents à côté d'un média, avec les corrections déjà enregistrées. */
async function savedGrid(path, title) {
  if (!path || !files()?.readFile || !files()?.stat) return null;
  const id = buildProjectPath(path);
  try {
    const stored = await files().readFile(id);
    if (!stored) return null;
    const project = JSON.parse(stored);
    if (!validateProjectSchema(project)) return null;
    const analysis = extractCachedAnalysis(project);
    if (!analysis) return null;
    const stat = await files().stat(path);
    if (!stat || !verifyAudioIdentity(project.audio, { path, size: stat.size, modifiedAt: stat.mtimeMs })) return null;
    tryApplyProjectOverrides(project, analysis.chords);
    return { id, title, path, date: project.analysis?.savedAt, analysis, grid: readGridView(project, analysis) };
  } catch {
    return null;
  }
}

async function libraryTrack(track) {
  const [meta, originalPath] = await Promise.all([loadMetadata(track.id), getOriginalPath(track.id)]);
  if (!meta || !originalPath) return null;
  return { id: track.id, title: meta.name || titleOf(originalPath), originalPath, meta };
}

async function knownGrids(track) {
  const paths = [...new Set([track.originalPath, track.meta.sourcePath].filter(Boolean))];
  return (await Promise.all(paths.map((path) => savedGrid(path, track.title)))).filter(Boolean);
}

export async function readStudioTracks() {
  if (!files()) return [];
  const tracks = await Promise.all((await listTracks({ readOnly: true })).map(async (entry) => {
    const track = await libraryTrack(entry).catch(() => null);
    if (!track) return null;
    const stems = await getStems(track.id).catch(() => ({}));
    return {
      id: track.id, title: track.title, date: track.meta.importedAt, duration: seconds(track.meta.duration),
      stems: Object.keys(stems).filter((key) => stemNames[key] && stems[key]).map((id) => ({ id, title: stemNames[id] })),
    };
  }));
  return tracks.filter(Boolean);
}

export function analysisGridContext(record) {
  const { analysis, grid, title } = record;
  const { settings, rhythm } = grid || {};
  const tempo = seconds(settings?.tempoOverride || rhythm?.tempo || analysis.tempo);
  const chords = (analysis.chords || []).map((chord) => ({
    start: chord.startTime, end: chord.endTime, label: getEffectiveChord(chord), role: chord.role,
    inStructuralLoop: chord.inStructuralLoop === true,
  })).filter((chord) => typeof chord.label === 'string' && chord.label);
  const meter = settings?.beatsPerBar && settings?.beatUnit ? [settings.beatsPerBar, settings.beatUnit].join('/') : analysis.timeSignature;
  const lines = [
    ...(meter ? [`Mesure : ${meter}.`] : []),
    ...(Number.isFinite(settings?.downbeatSeconds) ? [`Premier temps réglé à ${settings.downbeatSeconds} s.`] : []),
  ];
  const loop = chords.filter((chord) => chord.inStructuralLoop);
  if (loop.length) {
    const labels = loop.map(({ label }) => label).filter((label, index, list) => label !== list[index - 1]);
    lines.push(`Accords repérés dans la boucle structurelle (${loop.length} segments) : ${labels.slice(0, 12).join(' → ')}${labels.length > 12 ? ' …' : ''}.`);
  }
  if (typeof analysis.structure === 'string') lines.push(analysis.structure);
  return {
    name: title, duration: seconds(analysis.duration), key: analysis.key?.label || analysis.key?.name || analysis.key,
    tempo: tempo && tempo * (settings?.tempoMultiplier || 1), chords, lines,
  };
}

export async function readStudioTrack(id, stem, current) {
  if (!files() || !/^Track_\d+$/.test(id || '')) return null;
  const entry = (await listTracks({ readOnly: true })).find((track) => track.id === id);
  const track = entry && await libraryTrack(entry);
  if (!track) return null;
  if (stem && (!Object.hasOwn(stemNames, stem) || !(await getStems(id))?.[stem])) return null;
  const live = current && [track.originalPath, track.meta.sourcePath].includes(current.path) ? current : null;
  const saved = live || (await knownGrids(track))[0];
  const context = saved ? analysisGridContext(saved) : {};
  const region = track.meta.region;
  const duration = stem
    ? (region?.confirmed ? seconds(region.end - region.start) : null)
    : seconds(track.meta.duration) || context.duration;
  const name = stem ? `${track.title} · ${stemNames[stem]}` : track.title;
  const summary = saved
    ? (stem ? 'La tonalité, le tempo et les accords proviennent du morceau original. La piste isolée a sa propre durée.' : 'Relevé disponible dans Analyse.')
    : 'Ce morceau ne possède pas de grille d’accords, de tonalité ou de tempo enregistrés dans Analyse.';
  return { ...context, name, duration, summary, stem: stem || null };
}

export async function readAnalysisGrids(current) {
  const result = new Map(current ? [[current.id, current]] : []);
  if (!files()) return [...result.values()];
  const tracks = await listTracks({ readOnly: true });
  for (const entry of tracks) {
    const track = await libraryTrack(entry).catch(() => null);
    if (!track) continue;
    for (const grid of await knownGrids(track)) if (!result.has(grid.id)) result.set(grid.id, grid);
  }
  return [...result.values()];
}
