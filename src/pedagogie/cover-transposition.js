import { explainCoverTechnique } from './cover-technique-explanations.js';
import { keyName, respell, structureKey } from './song-structure.js';
import { transposeChordLabel } from './teacher-notes.js';

const pc = (value) => ((value % 12) + 12) % 12;
const LETTER = { C: 'Do', D: 'Ré', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
const SOLFEGE = Object.fromEntries(Object.entries(LETTER).map(([letter, name]) => [name, letter]));
const letterPc = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function movedKey(key, shift) {
  if (!key) return key;
  const tonic = transposeChordLabel('C', key.rootPc + shift);
  const transposed = structureKey(tonic + (key.minor ? 'm' : ''));
  return { ...key, ...transposed, guessed: key.guessed, name: keyName(transposed), originalName: key.name };
}

export function coverPitchName(pitch, key) {
  const symbol = respell(transposeChordLabel('C', pc(pitch)), key);
  return LETTER[symbol[0]] + symbol.slice(1).replace(/#/g, '♯').replace(/b/g, '♭');
}

function movedText(text, shift, key) {
  if (!text) return text;
  const named = /\b(Do|Ré|Mi|Fa|Sol|La|Si)([b#♭♯]{0,2})(-?\d+)?(?![\p{L}\p{N}])/gu;
  const symbol = /\b[A-G][#b]?(?:(?:maj|min|dim|sus|add|alt|m|ø|°)\d*|[2345679]|1[013])?(?:[#b]\d+)?(?:\/[A-G][#b]?)?(?![\p{L}\p{N}])/gu;
  return text.replace(symbol, (label) => respell(transposeChordLabel(label, shift), key))
    .replace(named, (token, root, accidental, octave, at, source) => {
      const before = source.slice(0, at);
      const after = source.slice(at + token.length);
      // Éviter les articles et la conjonction quand La ou Si ne désignent pas une note.
      if (!accidental && !octave && !/(?:[–→+]\s*|(?:sur|par|vers|en|de|note|basse)\s+)$/.test(before)
        && !/^\s*[–→+]/.test(after) && ['La', 'Si'].includes(root)) return token;
      const sourcePitch = letterPc[SOLFEGE[root]] + accidental.replace(/[b♭]/g, '-').replace(/[#♯]/g, '+')
        .split('').reduce((sum, mark) => sum + (mark === '+' ? 1 : -1), 0);
      const midi = sourcePitch + shift + (octave ? 12 * (Number(octave) + 1) : 0);
      return coverPitchName(midi, key) + (octave ? Math.floor(midi / 12) - 1 : '');
    });
}

export function transposeCoverAnalysis(analysis, shift) {
  if (!shift) return analysis;
  const key = movedKey(analysis.key, shift);
  const keys = (analysis.keys || []).map((span) => ({ ...span, key: movedKey(span.key, shift) }));
  const keyAt = (at) => keys.find((span) => span.start <= at && span.end > at)?.key ?? key;
  const chordLabel = (label, localKey) => respell(transposeChordLabel(label.replace(/♯/g, '#').replace(/♭/g, 'b'), shift), localKey);
  const moveBase = (base, localKey) => base?.map((t) => ({ ...t, chord: chordLabel(t.chord, localKey), originalChord: t.chord }));
  const base = moveBase(analysis.base, key);
  const bases = (analysis.bases || []).map((b) => {
    const newKey = movedKey(b.key, shift);
    return { ...b, key: newKey, base: moveBase(b.base, newKey) };
  });
  const parts = (analysis.parts || []).map((p) => {
    const newKey = movedKey(p.key, shift);
    return { ...p, key: newKey, base: moveBase(p.base, newKey) };
  });
  const chords = (analysis.explanationChords || []).map((c) => ({ ...c, label: chordLabel(c.label || '', keyAt(c.start)) }));
  const movedOccurrence = (t) => {
    const at = t.occurrenceStart ?? t.start;
    const localKey = keyAt(at);
    const tonic = Number.isInteger(t.tonic) ? pc(t.tonic + shift) : t.tonic;
    return { ...t, tonic, detail: movedText(t.detail, shift, localKey),
      keys: (t.keys || []).map((note) => note + shift), characteristic: t.characteristic
        ? { ...t.characteristic, pitch: pc(t.characteristic.pitch + shift) } : t.characteristic };
  };
  const termOf = (term, occurrence) => Number.isInteger(occurrence.tonic)
    ? term.replace(/\s*\([^)]*\)$/, '') + ` (${coverPitchName(occurrence.tonic, keyAt(occurrence.start))})` : term;
  const scales = (analysis.summary || []).filter((t) => t.id.startsWith('scale-')).flatMap((t) => t.occurrences
    .filter((occurrence) => occurrence.hand === 'rh')
    .map((occurrence) => {
      const moved = movedOccurrence(occurrence);
      return { ...moved, term: termOf(t.term, moved) };
    }));
  const explained = (t, occurrence) => {
    const at = occurrence.occurrenceStart ?? occurrence.start;
    const localKey = keyAt(at);
    const localBase = parts.find((p) => p.start <= at && p.end > at && p.base?.length)?.base ?? base;
    if (!analysis.explanationChords) {
      return { effect: movedText(occurrence.effect, shift, localKey), reuse: movedText(occurrence.reuse, shift, localKey),
        characteristicName: movedText(occurrence.characteristicName, shift, localKey) };
    }
    const { effect, reuse, characteristicName } = explainCoverTechnique(t, occurrence, chords, localBase, { scales, parts });
    return { effect, reuse: occurrence.scaleRange ? reuse : movedText(reuse, shift, localKey), characteristicName };
  };
  const moveSummary = (summary) => summary?.map((t) => {
    const occurrences = t.occurrences.map((o) => {
      const moved = movedOccurrence(o);
      return { ...moved, ...explained(t, moved) };
    });
    return { ...t, term: occurrences.length ? termOf(t.term, occurrences[0]) : t.term, occurrences };
  });
  const techniques = (analysis.techniques || []).map((t) => {
    const moved = movedOccurrence(t);
    return { ...moved, term: termOf(t.term, moved), ...explained(t, moved) };
  });
  const baseTimeline = (analysis.baseTimeline || []).map((span) => ({ ...span, chord: chordLabel(span.chord, keyAt(span.start)) }));
  return { ...analysis, key, keys, base, bases, parts, techniques, shift, explanationChords: chords, baseTimeline,
    summary: moveSummary(analysis.summary), displaySummary: moveSummary(analysis.displaySummary) };
}
