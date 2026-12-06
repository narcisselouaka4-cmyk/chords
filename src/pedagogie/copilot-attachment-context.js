import { consultLibrary } from './library-combine.js';
import { playingPortrait } from './copilot-attachment-sources.js';
import { isLongTutorialContext } from './tutorial-prompt-evidence.js';

const MAX_CHORDS = 36;
const MAX_LINES = 22;
const MAX_TEXT = 160;

function text(value, limit = MAX_TEXT) {
  if (typeof value !== 'string') return undefined;
  return value.length > limit ? value.slice(0, limit - 1) + '…' : value;
}

function linesOf(lines, limit = MAX_LINES) {
  if (!Array.isArray(lines)) return [];
  const head = lines.filter((line) => typeof line === 'string').slice(0, limit).map((line) => text(line));
  if (lines.length > limit) head.push('Relevé résumé : ' + (lines.length - limit) + ' lignes supplémentaires.');
  return head;
}

export function consultantExercise(key, title) {
  const name = key?.startsWith('exercice:') ? key.slice('exercice:'.length) : key;
  if (!name) return null;
  const found = consultLibrary({ id: name });
  if (!found.ok) return null;
  return { title: title || name, description: linesOf(found.content.split('\n')).join('\n'), chords: [], attempts: [] };
}

function compactChords(raw) {
  return (Array.isArray(raw) ? raw.slice(0, MAX_CHORDS) : []).flatMap((chord) => {
    const label = text(typeof chord === 'string' ? chord : chord?.label, 64);
    if (!label) return [];
    return [{ label, start: Number.isFinite(chord?.start) ? chord.start : undefined, end: Number.isFinite(chord?.end) ? chord.end : undefined }];
  });
}

function noteNames(chord) {
  return (Array.isArray(chord) ? chord : []).filter(Number.isInteger).slice(0, 24);
}

export function compactAttachmentContext(kind, title, raw) {
  const type = kind === 'youtube' ? 'tutorial' : kind;
  const name = text(raw.name || title);
  const key = text(typeof raw.key === 'string' ? raw.key : raw.key?.label, 64);
  const duration = Number.isFinite(raw.duration) ? raw.duration : null;
  const tempo = Number.isFinite(raw.tempo) ? raw.tempo : null;
  const partial = raw.chords?.length > MAX_CHORDS ? 'Relevé résumé : ' + MAX_CHORDS + ' accords sur ' + raw.chords.length + ', au début.' : '';
  const chords = compactChords(raw.chords);
  if (type === 'tutorial') {
    const long = isLongTutorialContext(raw);
    const summary = [
      text(raw.summary), long ? '' : partial,
    ].filter(Boolean).join(' ');
    return {
      type, name, key, duration, path: raw.path, chords: long ? raw.chords : chords, transcript: raw.transcript, summary,
      analysisChords: raw.analysisChords || raw.chords, fromSound: raw.fromSound,
      narration: raw.narration,
      notesTimeline: linesOf(raw.notesTimeline, 16), sourceLabel: text(raw.sourceLabel), notesUnavailable: text(raw.notesUnavailable),
      // Données du lecteur. Le prompt lit notesTimeline ; il ne sérialise pas ces événements.
      noteEvents: raw.noteEvents, pedals: raw.pedals, keyboard: raw.keyboard, moment: raw.moment, activity: raw.activity,
      coverage: raw.coverage, chapters: raw.chapters, now: raw.now,
    };
  }
  if (type === 'session') {
    return {
      type, name, key, tempo, duration, chords, sessionId: raw.sessionId, source: text(raw.source), comments: text(raw.comments),
      noteCount: raw.noteCount, chordCount: raw.chordCount, events: raw.events,
      portrait: linesOf(raw.portrait || playingPortrait(raw.events)),
    };
  }
  if (type === 'exercise') {
    const exerciseChords = (Array.isArray(raw.chords) ? raw.chords.slice(0, 18) : []).map((chord) => ({
      name: text(chord.name, 64), degree: text(chord.degree, 24), lh: noteNames(chord.lh), rh: noteNames(chord.rh),
      current: Boolean(chord.current), passing: Boolean(chord.passing), roles: linesOf(chord.roles, 12), technique: text(chord.technique, 48),
    }));
    const truncated = raw.chords?.length > 18 ? 'Relevé résumé : 18 accords sur ' + raw.chords.length + '.' : '';
    return {
      type, name, key, title: text(raw.title || name), id: raw.id, practice: raw.practice,
      contentKind: text(raw.contentKind), route: text(raw.route), interpretation: text(raw.interpretation, 340),
      technique: text(raw.technique), harmonicColor: text(raw.harmonicColor), keyProgress: text(raw.keyProgress), stepProgress: text(raw.stepProgress),
      description: [text(raw.description, 1400), truncated].filter(Boolean).join('\n'),
      chords: exerciseChords, study: raw.study,
      attempts: (raw.attempts || []).slice(0, 8).map((a) => ({ expected: text(a.expected, 64), heard: text(a.heard, 64), notes: noteNames(a.notes) })),
    };
  }

  return {
    type, name, key, tempo, duration, chords,
    summary: text(raw.summary, 300),
    lines: [
      ...(duration ? ['Durée : ' + Math.round(duration * 10) / 10 + ' s.'] : []),
      ...linesOf(raw.lines || (type === 'take' ? playingPortrait(raw.events) : null)),
      ...(partial ? [partial] : []),
    ],
    ...(type === 'take' ? { events: raw.events } : {}),
  };
}
