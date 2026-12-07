import { frenchNoteName } from './example-guide.js';
import { NARRATION_REASON } from './glossary.js';
import { LONG_TUTORIAL_SECONDS } from './tutorial-duration.js';
import { coverageText, remainingRanges } from './tutorial-chunks.js';
import { mentionedTutorialTimes } from './tutorial-clock.js';

const LANGUAGES_IN_FRENCH = new Intl.DisplayNames(['fr'], { type: 'language' });
const SHORT_TUTORIAL_SECONDS = 90;
const LONG_SPEECH_CHARS = 2200;
const ATTACK_WINDOW = 0.06;
const PHRASE_GAP = 0.6;
const MAX_ATTACKS = 112;
const MELODY = /\b(?:m[ée]lodi\w*|melod\w*|ligne(?! de basse)|dessus|voix (?:haute|sup[ée]rieure)|top notes?)\b/i;
export const TUTORIAL_REFERENCE = /\b(?:vid[ée]o|tutos?|tutoriels?|prof(?:esseur)?|cover|pianiste|video|teacher)\b/i;
const LOCAL_REFERENCE = /\b(?:ici|ce passage|ce moment|l[àa]-dessus|qu['’]a-t-il voulu dire)\b/i;
const MELODY_CUE = /m[ée]lodi|melody|top (?:line|notes?)|voix (?:du dessus|sup[ée]rieure)|ligne (?:du dessus|de notes)/i;

export const asksAboutTutorialMelody = (question) => MELODY.test(question)
  && !/\b(?:ma|mon|mes)\s+(?:m[ée]lodie|ligne|dessus|jeu|session)\b/i.test(question);

export function asksForCoverAnalysis(question = '') {
  const text = fold(question);
  if (/\b(?:mon jeu|ma prestation|ma prise|my playing|my performance|ici|ce passage|ce moment|la-dessus|here|this passage|this part|at that moment)\b/.test(text)
    || /\bla[\s?!.,]*$/.test(text)
    || mentionedTutorialTimes(question).length) return false;
  if (/\b(?:voicings?|accords?|chords?|drop\s?\d|gammes?|scales?|melod\w*|main gauche|left hand|main droite|right hand|pedal\w*|au debut|a la fin|dans le pont|in the bridge|at the (?:start|end))\b/.test(text)) return false;
  return /\b(?:analy[sz]\w*|break down)\b.{0,35}\b(?:jeu|cover|tuto\w*|video|playing|performance)\b/.test(text)
    || /\bqu['’]est-ce (?:qu['’](?:il|elle)|que le pianiste) fait\b/.test(text)
    || /\bwhat (?:(?:is (?:he|she|the pianist)|are they) (?:doing|playing)|does (?:he|she|the pianist) (?:do|play))\b/.test(text);
}

export const COVER_ANALYSIS_GUIDANCE = 'Réponds directement avec les rubriques Tonalité, Accords de base, Parties et Techniques. Donne les tonalités et les degrés fournis, les parties datées et les premières occurrences des techniques avec leur nom anglais. Signale les éléments indéterminés et la couverture partielle si elle est indiquée. Utilise uniquement les résultats calculés. Aucune phrase d’accroche, aucun commentaire général.';
export const PLAYED_SCALE_GUIDANCE = 'Pour attribuer une gamme au jeu dans la vidéo, nomme uniquement les gammes jouées du relevé daté et explique la note caractéristique et son rôle sur les accords. Si une autre gamme contient les mêmes notes sans être confirmée, précise que le relevé ne la montre pas jouée en entier.';

function stamp(seconds) {
  const tenths = Math.round(seconds * 10);
  const whole = Math.floor(tenths / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')},${tenths % 10}`;
}

function datedRange(start, end) {
  return `[${stamp(start)}${Number.isFinite(end) && end > start ? `–${stamp(end)}` : ''}]`;
}

function questionWindow(question, moment) {
  const times = mentionedTutorialTimes(question);
  if (times.length) return { start: times[0], end: times[1] > times[0] ? times[1] : times[0] + 8 };
  return moment?.chosen || LOCAL_REFERENCE.test(question) ? moment : null;
}

export function isLongTutorialContext(context) {
  return Array.isArray(context?.coverage) || context?.duration > LONG_TUTORIAL_SECONDS;
}

export function tutorialCoverageGap(context, start, end) {
  if (!Array.isArray(context?.coverage) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const duration = context.duration || Infinity;
  if (start >= duration) return `La vidéo s’arrête à ${stamp(duration)}.`;
  const gaps = remainingRanges({ start, end: Math.min(end, duration) }, context.coverage);
  return gaps.length ? `Ce passage n’est pas encore entièrement analysé (${gaps.map(({ start: a, end: b }) => datedRange(a, b)).join(', ')}).` : null;
}

export function requestedTutorialWindow(question, context) {
  const chapters = context.chapters || [];
  if (chapters.length && !mentionedTutorialTimes(question).length) {
    const number = question.match(/\b(?:chapitre|chapter)\s+(?:n[°º]\s*)?(\d+)\b/i);
    if (number && chapters[Number(number[1]) - 1]) return chapters[Number(number[1]) - 1];
    const text = fold(question);
    const byTitle = chapters.filter(({ title }) => title.length >= 5 && text.includes(fold(title)));
    if (byTitle.length === 1) return byTitle[0];
  }
  return questionWindow(question, context.moment);
}

const SOLFEGE = { do: 'C', re: 'D', mi: 'E', fa: 'F', sol: 'G', la: 'A', si: 'B' };
const PITCH_CLASSES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SEARCH_STOP_WORDS = new Set(['accord', 'accords', 'comment', 'connait', 'demande', 'explique', 'joue', 'note', 'notes',
  'passage', 'pianiste', 'professeur', 'quand', 'quels', 'quelle', 'savoir', 'tutoriel', 'video']);
const fold = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const searchWords = (text) => (fold(text).match(/[\p{L}\p{N}]+/gu) || []).filter((word) => word.length >= 4 && !SEARCH_STOP_WORDS.has(word));

function musicalTerms(question) {
  const chords = new Set();
  const pitchClasses = new Set();
  const pitch = (name, accidental) => {
    const change = ['#', '♯', 'diese'].includes(fold(accidental)) ? 1 : ['b', '♭', 'bemol'].includes(fold(accidental)) ? -1 : 0;
    pitchClasses.add((PITCH_CLASSES[name] + change + 12) % 12);
  };
  for (const [, root, accidental, suffix] of question.matchAll(/\b([A-G])([#♯b♭]?)(maj(?:7|9|11|13)?|m(?:aj)?(?:7|9|11|13)?|min\d*|dim\d*|aug\d*|sus[24]?|add\d+|\d+)?(?![\p{L}\d])/gu)) {
    pitch(root, accidental);
    if (suffix) chords.add(fold(`${root}${accidental}${suffix}`).replaceAll('♯', '#').replaceAll('♭', 'b'));
  }
  for (const [, name, accidental] of fold(question).matchAll(/\b(do|re|mi|fa|sol|la|si)(?:\s*([#♯b♭]|diese|bemol))?(?![\p{L}\d])/gu)) {
    if (!accidental && (name === 'la' || name === 'si')) continue;
    pitch(SOLFEGE[name], accidental);
  }
  return { chords, pitchClasses };
}

function excerptLines(rows, max, maxChars) {
  const chosen = [];
  let room = maxChars;
  const ranked = rows.filter(({ score }) => score > 0).sort((a, b) => b.score - a.score || a.start - b.start);
  const local = new Set(ranked.filter((row) => row.local).slice(0, 2));
  for (const row of [...local, ...ranked.filter((item) => !local.has(item))]) {
    if (chosen.length >= max || room < 45) break;
    const text = row.text.slice(0, Math.min(room - 1, 180));
    chosen.push({ ...row, text: text.length < row.text.length ? `${text}…` : text });
    room -= text.length + 1;
  }
  return chosen.sort((a, b) => a.start - b.start).map(({ text }) => text);
}

/** Un plan daté, une fenêtre locale et des occurrences retrouvées dans le relevé. */
export function longTutorialPromptEvidence(context, question = '') {
  const chapters = context.chapters || [];
  const requested = requestedTutorialWindow(question, context);
  const now = context.moment?.now ?? context.now ?? context.coverage?.[0]?.start ?? 0;
  const chapter = chapters.find(({ start, end }) => now >= start && now < end);
  const window = requested || chapter || { start: Math.max(0, now - 15), end: now + 20 };
  const near = (item) => item.start < window.end && (item.end ?? item.start + 0.01) > window.start;
  const localStart = Math.min(window.end - 0.001, Math.max(window.start, requested ? window.start : now - 10));
  const distance = (item) => Math.abs(item.start - localStart);
  const localScore = (item) => Number(near(item)) * (6 + 4 / (1 + distance(item) / 10));
  const terms = new Set(searchWords(question));
  const { pitchClasses, chords } = musicalTerms(question);
  const plan = excerptLines(chapters.map((item, index) => ({
    start: item.start, local: near(item), score: (near(item) ? 20 : 2) + searchWords(item.title).filter((word) => terms.has(word)).length * 15
      + (index === 0 || index === chapters.length - 1 ? 2 : 0),
    text: `${index + 1} · ${item.title} ${datedRange(item.start, item.end)}`,
  })), 16, 950);
  const lines = [];
  if (plan.length) {
    lines.push('## Chapitres de la vidéo', ...plan);
    if (plan.length < chapters.length) lines.push(`${chapters.length - plan.length} autres chapitres.`);
  }
  if (Array.isArray(context.coverage)) {
    lines.push(coverageText(context.coverage, context.duration) + '.');
    if (remainingRanges({ start: 0, end: context.duration }, context.coverage).length) {
      lines.push('Tout instant hors des plages analysées reste inconnu. Dis-le si la question porte sur un de ces instants.');
    }
  }
  lines.push(`Fenêtre consultée ${datedRange(window.start, window.end)}.`);
  const gap = tutorialCoverageGap(context, window.start, Math.min(window.end, context.duration || Infinity));
  if (gap) lines.push(gap);
  const status = speechStatus(context.narration);
  if (status) lines.push(status);

  const speech = excerptLines(tutorialSpeech(context).map((item) => {
    const matches = [...new Set(searchWords(item.text))].filter((word) => terms.has(word)).length;
    const played = musicalTerms(item.text);
    const named = [...played.chords].some((name) => chords.has(name)) || [...played.pitchClasses].some((pc) => pitchClasses.has(pc));
    return {
      start: item.start, local: near(item),
      score: localScore(item) + matches * 20 + Number(named) * 14,
      text: `${datedRange(item.start, item.end)} ${item.text}`,
    };
  }), 7, 850);
  if (speech.length) lines.push('## Extraits de parole (transcription automatique)', ...speech);

  const chordLines = excerptLines((context.chords || []).map((item) => {
    const name = fold(item.label).replaceAll('♯', '#').replaceAll('♭', 'b');
    const played = musicalTerms(item.label || '');
    const pitchMatch = [...played.pitchClasses].some((pc) => pitchClasses.has(pc));
    return {
      start: item.start, local: near(item), score: localScore(item) + Number(chords.has(name)) * 30 + Number(pitchMatch) * 12,
      text: `${datedRange(item.start, item.end)} ${item.label}`,
    };
  }), 9, 450);
  if (chordLines.length) lines.push('## Accords dans les extraits', ...chordLines);

  const notesByAttack = new Map();
  for (const item of context.noteEvents || []) {
    if (!Number.isInteger(item.midi) || !Number.isFinite(item.start) || (!near(item) && !pitchClasses.has(item.midi % 12))) continue;
    const bucket = Math.round(item.start / ATTACK_WINDOW);
    if (!notesByAttack.has(bucket)) notesByAttack.set(bucket, { start: item.start, midis: new Set() });
    const attack = notesByAttack.get(bucket);
    attack.start = Math.min(attack.start, item.start);
    attack.midis.add(item.midi);
  }
  const notes = excerptLines([...notesByAttack.values()].map(({ start, midis }) => ({
    start, local: near({ start }), score: localScore({ start }) + Number([...midis].some((midi) => pitchClasses.has(midi % 12))) * 17,
    text: `${datedRange(start)} ${[...midis].sort((a, b) => a - b).slice(0, 10).map((midi) => frenchNoteName(midi)).join(' · ')}`,
  })), 12, 585);
  if (notes.length) lines.push('## Notes dans les extraits (groupées par attaque)', ...notes);
  return lines;
}

function speechScore(line, window, terms, melody) {
  const end = line.end ?? line.start;
  const near = window && line.start <= window.end + 4 && end >= window.start - 4;
  const words = line.text.toLowerCase();
  return Number(Boolean(near)) * 20 + Number(melody && MELODY_CUE.test(line.text)) * 12
    + terms.filter((word) => words.includes(word)).length;
}

export function tutorialSpeech(context) {
  const transcript = context.transcript?.length ? context.transcript : context.moment?.transcript;
  return (Array.isArray(transcript) ? transcript : []).filter((line) => Number.isFinite(line?.start)
    && line.start >= 0 && typeof line.text === 'string' && line.text.trim());
}

function speechStatus(narration) {
  if (narration?.available === false) {
    if (narration.reason === NARRATION_REASON.NO_SPEECH) return 'La transcription n’a détecté aucune parole exploitable.';
    const reason = narration.reason === NARRATION_REASON.FAILED ? 'La transcription a échoué.'
      : narration.reason === NARRATION_REASON.DEPENDENCY ? 'La reconnaissance vocale est indisponible.'
        : 'La parole n’a pas été transcrite.';
    return `${reason} Si on te demande ce qu’il dit, précise : « Je n’ai pas pu entendre ce qu’il dit. »`;
  }
  if (narration?.available && /^[a-z]{2,3}$/.test(narration.language ?? '')) {
    if (narration.languageProbability != null && narration.languageProbability < 0.6) {
      const guess = /^[a-z]{2,3}$/.test(narration.detectedLanguage ?? '')
        ? ` (${LANGUAGES_IN_FRENCH.of(narration.detectedLanguage)} suggéré par Whisper)`
        : '';
      return `Détection de la langue incertaine${guess}. La transcription a été retentée en français.`;
    }
    return `Le professeur parle en ${LANGUAGES_IN_FRENCH.of(narration.language)} (langue détectée).`;
  }
  return null;
}

export function tutorialPromptEvidence(context, question = '') {
  const speech = tutorialSpeech(context).sort((a, b) => a.start - b.start);
  const short = Number.isFinite(context.duration) && context.duration > 0 && context.duration <= SHORT_TUTORIAL_SECONDS;
  const melody = asksAboutTutorialMelody(question);
  const window = questionWindow(question, context.moment);
  const terms = question.toLowerCase().match(/[\p{L}]{5,}/gu) || [];
  const ranked = speech.map((line) => ({ line, score: speechScore(line, window, terms, melody) }))
    .sort((a, b) => b.score - a.score);
  let room = LONG_SPEECH_CHARS;
  const excerpt = short ? speech : ranked.flatMap(({ line }) => {
    if (room < 80) return [];
    const cueIndex = melody ? line.text.search(MELODY_CUE) : -1;
    const from = line.text.length > room && cueIndex >= room - 80 ? Math.max(0, cueIndex - 160) : 0;
    const text = line.text.length <= room ? line.text
      : `${from ? '…' : ''}${line.text.slice(from, from + room - 2)}…`;
    room -= text.length + 24;
    return [{ ...line, text }];
  }).sort((a, b) => a.start - b.start);
  const complete = excerpt.length === speech.length && excerpt.every((line, i) => line.text === speech[i].text)
    && (context.transcript?.length || !context.moment?.transcriptMore);
  const status = speechStatus(context.narration);
  const lines = status ? ['', status] : [];
  if (excerpt.length) lines.push('',
    `## Parole du professeur (${complete ? 'transcription intégrale disponible' : 'extraits pertinents'} ; transcription automatique, noms de notes parfois mal reconnus)`,
    ...excerpt.map((line) => `${datedRange(line.start, line.end)} ${line.text}`),
  );
  if (melody) {
    const cue = ranked.find(({ line }) => MELODY_CUE.test(line.text))?.line;
    const start = window ? window.start : short ? 0 : Math.max(0, (cue?.start ?? 0) - 4);
    const end = window ? window.end : short ? Infinity : start + 40;
    const notes = upperAttacks(context.noteEvents, start, end);
    lines.push('', '## Voix du dessus relevée (note la plus aiguë par groupe d’attaques ; à recouper avec la démonstration décrite)');
    if (notes.length) {
      lines.push(...phraseLines(notes.slice(0, MAX_ATTACKS)));
      if (notes.length > MAX_ATTACKS || (!short && !window)) lines.push('Extrait du relevé. Pour la suite, préciser le passage.');
    } else {
      lines.push('Aucune voix du dessus exploitable dans ce passage du relevé.');
    }
  }
  return lines;
}

/** Une attaque de basse seule ou un ornement peut apparaître dans ce relevé brut. */
function upperAttacks(noteEvents, start, end) {
  const sorted = (Array.isArray(noteEvents) ? noteEvents : []).filter((note) =>
    Number.isInteger(note?.midi) && note.midi >= 21 && note.midi <= 108
    && Number.isFinite(note.start) && note.start >= start && note.start < end)
    .sort((a, b) => a.start - b.start);
  const attacks = [];
  for (const note of sorted) {
    const attack = attacks.at(-1);
    if (attack && note.start - attack.start <= ATTACK_WINDOW) attack.midi = Math.max(attack.midi, note.midi);
    else attacks.push({ start: note.start, midi: note.midi });
  }
  return attacks;
}

function phraseLines(attacks) {
  const phrases = [];
  for (const attack of attacks) {
    const phrase = phrases.at(-1);
    if (phrase && attack.start - phrase.at(-1).start <= PHRASE_GAP && phrase.length < 16) phrase.push(attack);
    else phrases.push([attack]);
  }
  return phrases.map((phrase) => `${datedRange(phrase[0].start, phrase.at(-1).start)} ${phrase.map(({ midi }) => frenchNoteName(midi)).join(' → ')}`);
}

export const TUTORIAL_EVIDENCE_GUIDANCE = "Pour expliquer la vidéo, croise la parole datée du professeur et ce qu'il joue. Réponds en français et conserve les citations dans la langue d’origine. Ses explications priment pour comprendre son intention. Si la parole et le relevé divergent, signale le désaccord et l'incertitude de la transcription ou du relevé. La voix du dessus est calculée à partir des attaques relevées : relie-la au passage montré et distingue-la de la basse, des noms d'accords et du jeu MIDI de l'utilisateur. Si les données ne permettent pas d'identifier les notes ou le passage, dis que tu ne sais pas. N'invente aucune note ni parole. Ne nomme que les techniques, gammes et voicings fournis par l'application.";
