// Analyse du relevé existant. Les secondes restent celles de la vidéo, y compris pour un tuto partiel.
import { coverHarmony } from './cover-harmony.js';
import { coverGridForWindow } from './cover-note-harmony.js';
import { coverPerformanceParts } from './cover-form.js';
import { BASS_MOTIFS, coveredSeconds, coverPerformanceTimeline, coverTechniqueCandidates, summarizeTechniques, sustainedCoverTechniques } from './cover-techniques.js';
import { mergeTutorialNotes } from './tutorial-note-events.js';
import { analyzedRanges, remainingRanges } from './tutorial-chunks.js';
import { keyText, readSpokenTheory } from './spoken-theory.js';
import { tutorialSpeech } from './tutorial-prompt-evidence.js';
import { explainCoverTechnique } from './cover-technique-explanations.js';
import { clock } from './tutorial-moment.js';
import { frenchPitchName } from './example-guide.js';
import { coverPitchName } from './cover-transposition.js';
import { baseChordTimeline } from './cover-base-timeline.js';

const MIN_PART_SECONDS = 15;
const SHORT_SILENCE_SECONDS = 5;
const SHORT_COVER_SECONDS = 90;

function consolidateParts(parts, windows, duration) {
  // Une coupure du relevé ne peut jamais être comblée par une fusion.
  return windows.flatMap((window) => {
    const merged = [];
    for (const part of parts.filter((p) => p.start >= window.start && p.end <= window.end)) {
      const previous = merged.at(-1);
      if (previous && part.key?.name === previous.key?.name
        && part.start > previous.end && part.start - previous.end <= SHORT_SILENCE_SECONDS) previous.end = part.end;
      else merged.push({ ...part });
    }
    const singleKey = new Set(merged.map((part) => part.key?.name).filter(Boolean)).size <= 1;
    const limit = singleKey && duration <= SHORT_COVER_SECONDS ? 2 : Infinity;
    while (merged.length > 1) {
      let index = merged.findIndex((part) => part.name !== 'Intro' && part.end - part.start < MIN_PART_SECONDS);
      if (index < 0 && merged.length > limit) index = merged.indexOf(merged.reduce((shortest, part) =>
        part.end - part.start < shortest.end - shortest.start ? part : shortest));
      if (index < 0) break;
      const short = merged[index];
      const left = merged[index - 1];
      const right = merged[index + 1];
      const neighbor = [left, right].filter(Boolean).sort((a, b) => {
        const same = (p) => Boolean(short.key && short.key.name === p.key?.name);
        const gap = (p) => p === left ? short.start - p.end : p.start - short.end;
        return Number(same(b)) - Number(same(a)) || gap(a) - gap(b)
          || (b.end - b.start) - (a.end - a.start);
      })[0];
      const retained = neighbor.key?.name === short.key?.name
        ? (neighbor.start < short.start ? neighbor : short)
        : (neighbor.key || !short.key ? neighbor : short);
      merged.splice(Math.min(index, merged.indexOf(neighbor)), 2, {
        ...retained, start: Math.min(neighbor.start, short.start), end: Math.max(neighbor.end, short.end),
      });
    }
    return merged;
  });
}

/**
 * @returns {{key: object|null, base: object[], order: string[]|null, bases: object[],
 * keys: object[], parts: object[], techniques: object[], summary: object[], coverage: object[]|null, partial: boolean, duration: number}}
 */
export function analyzeCover({ notes = [], chords = [], key = null, duration, coverage, transcript = [], fromSound = false } = {}) {
  const music = mergeTutorialNotes(notes || []);
  const sorted = (chords || []).filter((c) => Number.isFinite(c?.start) && c.start >= 0).sort((a, b) => a.start - b.start);
  const dated = sorted.map((c, i) => ({ ...c, label: c.label || c.name || c.chord?.label,
    end: Number.isFinite(c.end) && c.end > c.start ? c.end
    : sorted[i + 1]?.start > c.start ? sorted[i + 1].start : c.start + 0.5 }));
  const measured = Array.isArray(coverage)
    ? analyzedRanges(coverage.filter((r) => Number.isFinite(r?.start) && Number.isFinite(r.end) && r.end > r.start)) : null;
  const clipEnd = dated.reduce((max, c) => Math.max(max, c.end), measured?.at(-1)?.end || 0);
  const end = Number.isFinite(duration) && duration > 0 ? duration : music.reduce((max, n) => Math.max(max, n.end), clipEnd);
  const windows = (measured ?? [{ start: 0, end }])
    .map((r) => ({ start: Math.max(0, r.start), end: Math.min(r.end, end) })).filter((r) => r.end > r.start);
  const partial = measured !== null && remainingRanges({ start: 0, end }, windows).length > 0;
  const declared = readSpokenTheory(transcript).keys;
  const announced = new Set(declared.map((item) => keyText(item.pc, item.minor)));
  const hint = announced.size === 1 ? [...announced][0] : null;
  const grid = windows.flatMap((r) => coverGridForWindow(
    dated.filter((c) => c.start < r.end && c.end > r.start)
      .map((c) => ({ ...c, start: Math.max(c.start, r.start), end: Math.min(c.end, r.end) })),
    music, r));
  const measuredHarmony = coverHarmony(grid, music, key, windows, hint);
  const { grid: harmonicGrid, scaleLoops, ...harmony } = measuredHarmony;
  const keys = [];
  for (const { key, start, end } of harmony.parts) {
    if (!key) continue;
    const previous = keys.at(-1);
    if (previous?.key.name === key.name && start <= previous.end) previous.end = end;
    else keys.push({ key, start, end });
  }
  const candidates = [];
  const techniques = [];
  const featured = [];
  let playedSeconds = 0;
  const sourceEnd = end;
  for (const window of windows) {
    const observed = music.filter((n) => n.start >= window.start && n.start < window.end)
      .map((n) => ({ ...n, end: Math.min(n.end, window.end) }));
    playedSeconds += coveredSeconds(observed);
    const localCandidates = [];
    if (!fromSound) {
      // Les règles harmoniques et les gammes utilisent le centre du passage.
      const cuts = [window.start, ...harmony.parts.filter((p, i, all) => i > 0 && p.start > window.start && p.start < window.end
        && p.key?.name !== all[i - 1].key?.name).map((p) => p.start), window.end];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const [start, end] = cuts.slice(i, i + 2);
        const contextKey = harmony.parts.find((p) => p.end > start && p.start < end)?.key;
        const loops = scaleLoops.filter((loop) => loop.start < end && loop.end > start);
        const cycle = harmony.bases.find((base) => base.key.name === (contextKey ?? harmony.key)?.name)?.order;
        const pulse = loops.length && cycle?.length ? loops[0].period / (cycle.length * 2) : undefined;
        const local = coverTechniqueCandidates(observed.filter((n) => n.start >= start && n.start < end),
          harmonicGrid.filter((c) => c.start >= start && c.start < end), contextKey, {
            final: end === sourceEnd, octaveHabits: new Set(),
            range: { start, end, key: contextKey ?? harmony.key, loops, pulse },
          });
        localCandidates.push(...local.candidates.map((t) => ({ ...t, end: Math.min(t.end, end) })));
      }
    }
    candidates.push(...localCandidates);
    const display = sustainedCoverTechniques(localCandidates);
    featured.push(...display);
    techniques.push(...coverPerformanceTimeline(observed, display, { fromSound }));
  }
  const parts = coverPerformanceParts(measuredHarmony, music, consolidateParts(harmony.parts, windows, end), {
    techniques: featured, transcript,
  });
  const harmonyLimit = !harmony.key && music.some((n) => windows.some((r) => n.start >= r.start && n.start < r.end))
    ? 'Le passage ne fournit pas assez d’indices pour établir une tonalité et des accords de base.' : null;
  const summary = summarizeTechniques(candidates);
  const displaySummary = prioritizeCoverTechniques(summarizeTechniques(featured), playedSeconds);
  const baseAt = (start) => harmony.parts.find((part) => part.start <= start && part.end > start && part.base.length)?.base ?? harmony.base;
  const scaleContexts = summary.filter((t) => t.id.startsWith('scale-')).flatMap((t) => t.occurrences.filter((o) => o.hand === 'rh')
    .map((o) => ({ ...o, term: t.term })));
  const explain = (technique, occurrence) => explainCoverTechnique(technique, occurrence, harmonicGrid,
    baseAt(occurrence.occurrenceStart ?? occurrence.start), { scales: scaleContexts, parts });
  for (const t of techniques) Object.assign(t, explain(t, t));
  for (const t of [...summary, ...displaySummary]) {
    t.occurrences = t.occurrences.map((o) => ({ ...o, ...explain(t, o) }));
  }
  return { ...harmony, keys, parts, techniques, summary, displaySummary, playedSeconds,
    explanationChords: harmonicGrid.map(({ start, end, label }) => ({ start, end, label })),
    baseTimeline: baseChordTimeline(music, harmonicGrid, { base: harmony.base, bases: harmony.bases, keys }, end),
    coverage: measured === null ? null : windows, partial, fromSound, duration: end, harmonyLimit };
}

export function prioritizeCoverTechniques(summary, playedSeconds) {
  return summary.map((technique) => ({ ...technique, seconds: coveredSeconds(technique.occurrences) }))
    .filter((technique) => (playedSeconds > 0 && technique.seconds >= 0.05 * playedSeconds)
      || (technique.occurrences.length >= 2 && technique.seconds >= 4))
    .sort((a, b) => b.seconds - a.seconds);
}

export function analyzeTutorialCover(context) {
  return { ...analyzeCover({
    notes: context.noteEvents, chords: context.analysisChords || context.chords,
    key: context.key, duration: context.duration, coverage: context.coverage,
    transcript: tutorialSpeech(context),
    fromSound: context.fromSound || /lu au son|s[’']appuie sur le son/i.test(context.sourceLabel || ''),
  }), path: context.path || null };
}

export function coverScaleLines(analysis, window) {
  const scales = analysis.summary.filter((t) => t.id.startsWith('scale-')).flatMap((technique) =>
    technique.occurrences.filter(({ start, end }) => !window || (start < window.end && end > window.start))
      .map((occurrence) => ({ technique, occurrence })));
  if (!scales.length) return [];
  const lines = ['Gammes jouées (relevé daté) :'];
  for (const { technique, occurrence } of scales.slice(0, 24)) {
    const { hand, start, end, keys, characteristic, characteristicName, effect, reuse } = occurrence;
    const key = analysis.keys.find((part) => part.start <= start && part.end > start)?.key ?? analysis.key;
    const notes = [...new Set(keys.map((midi) => midi % 12 === characteristic?.pitch
      ? characteristicName : analysis.shift ? coverPitchName(midi, key) : frenchPitchName(midi)))].join('–');
    lines.push(`- **${technique.term}** ${clock(start)}–${clock(end)} · main ${hand === 'lh' ? 'gauche' : 'droite'} · ${notes}. ${effect} À essayer au piano. ${reuse}`);
  }
  if (scales.length > 24) lines.push(`${scales.length - 24} autres plages existent dans le relevé.`);
  return lines;
}

export function coverBassLines(analysis, window) {
  const items = analysis.summary.filter((t) => BASS_MOTIFS.has(t.id)).flatMap((t) =>
    t.occurrences.map((o) => ({ ...o, term: t.term })))
    .filter(({ start, end }) => !window || (start < window.end && end > window.start))
    .sort((a, b) => a.start - b.start);
  if (!items.length) return [];
  return ['Motifs de main gauche (relevé daté) :', ...items.slice(0, 24).map((o) =>
    `- **${o.term}** ${clock(o.start)}–${clock(o.end)} · ${o.effect} À essayer au piano. ${o.reuse}`)];
}

export function coverGestureLines(analysis, window) {
  const gestures = analysis.summary.filter((t) => !t.id.startsWith('scale-') && !BASS_MOTIFS.has(t.id))
    .map((t) => ({ term: t.term, match: t.occurrences.find(({ start, end }) => !window || (start < window.end && end > window.start)) }))
    .filter(({ match }) => match).slice(0, 8);
  return gestures.length ? ['Autres gestes relevés :', ...gestures.map(({ term, match }) =>
    `- ${term} ${clock(match.start)}–${clock(match.end)} · ${match.effect}`)] : [];
}

/** « Pourquoi ça marche ? », « pourquoi ça sonne ? » : raccourci du Copilote sur la vidéo. */
export function asksWhyItWorks(question = '') {
  return /pourquoi\s+(?:ça|ca|cela)\s+(?:marche|fonctionne|sonne)|why\s+(?:does\s+)?(?:it|this)\s+work/i.test(question);
}

/**
 * [Claude] — 2026-12-07 — Les techniques qui couvrent l'instant `seconds` (une par main au plus, d'abord
 * les gammes et les motifs de main gauche), avec leur effet et l'idée à essayer. Vide si rien ne le couvre.
 */
export function coverWhyLines(analysis, seconds) {
  const at = Number(seconds) || 0;
  const covering = analysis.summary.flatMap((t) => t.occurrences
    .filter(({ start, end }) => start <= at && end > at)
    .map((o) => ({ ...o, term: t.term, rank: t.id.startsWith('scale-') || BASS_MOTIFS.has(t.id) ? 0 : 1 })))
    .sort((a, b) => a.rank - b.rank || (b.end - b.start) - (a.end - a.start));
  const chosen = [];
  for (const o of covering) {
    const hand = o.hand || 'both';
    if (chosen.length < 3 && !chosen.some((c) => (c.hand || 'both') === hand)) chosen.push(o);
  }
  if (!chosen.length) return [];
  const part = analysis.parts.find((p) => p.start <= at && p.end > at);
  const handName = (hand) => (hand === 'lh' ? 'main gauche' : hand === 'rh' ? 'main droite' : 'deux mains');
  return [`**À ${clock(at)}**${part ? `, dans la partie ${part.name}` : ''} :`,
    ...chosen.map((o) => `- **${o.term}**, ${handName(o.hand)} (${clock(o.start)}–${clock(o.end)}) : ${o.effect}${o.reuse ? ` À essayer : ${o.reuse.charAt(0).toLowerCase()}${o.reuse.slice(1)}` : ''}`)];
}

/** Un budget en caractères, avec une date par idée, quel que soit le nombre d'occurrences. */
export function coverAnalysisLines(analysis) {
  const lines = ['## Analyse du jeu (calculée sur le relevé)'];
  if (analysis.partial) lines.push('Relevé partiel. Les zones hors couverture restent inconnues.');
  lines.push(`Tonalité principale : ${analysis.key?.name || 'indéterminée'}.`);
  if (analysis.harmonyLimit) lines.push(analysis.harmonyLimit);
  for (const { key, base, order } of analysis.bases.slice(0, 5)) {
    const harmony = base.map((c) => `${c.degree} ${c.chord}`).join(' · ');
    lines.push(`Base en ${key.name} : ${harmony || 'indéterminée'}${order ? ` | ordre récurrent ${order.join(' → ')}` : ''}.`);
  }
  if (analysis.parts.length) {
    lines.push('Parties :');
    let parts = analysis.parts;
    if (parts.length > 10) parts = [...parts.slice(0, 5), null, ...parts.slice(-5)];
    for (const part of parts) lines.push(part
      ? `- ${clock(part.start)}–${clock(part.end)} ${part.name} · ${part.key?.name || 'tonalité indéterminée'}${part.reason ? ` · ${part.reason}` : ''}`
      : `- ${analysis.parts.length - 10} autres parties dans le relevé.`);
  }
  if (analysis.summary.length) {
    lines.push('Techniques :');
    lines.push(...coverScaleLines(analysis), ...coverBassLines(analysis));
    for (const t of analysis.summary.filter((technique) => !technique.id.startsWith('scale-') && !BASS_MOTIFS.has(technique.id))) {
      const first = t.occurrences[0];
      lines.push(`- **${t.term}** ${clock(first.start)}–${clock(first.end)} (${t.occurrences.length}) · ${first.effect} À essayer au piano. ${first.reuse}`);
    }
  } else lines.push(analysis.fromSound
    ? 'Techniques : relevé au son seulement, insuffisant pour nommer les gestes.'
    : 'Techniques : aucune identifiée dans le relevé.');
  return lines;
}
