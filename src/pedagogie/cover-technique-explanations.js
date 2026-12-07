import { frenchNoteName } from './example-guide.js';
import { clock } from './tutorial-moment.js';
import { parseChordName } from './note-roles.js';

const REUSE = {
  arpeggio: 'Sur un accord de Do majeur, joue Do–Mi–Sol–Do l’un après l’autre.',
  'approach-chord': 'Avant Do majeur, joue brièvement Ré♭ majeur, puis descends toutes les voix d’un demi-ton.',
  'backdoor-progression': 'Pour revenir en Do majeur, joue Fm7 puis B♭7 avant Cmaj7.',
  'bass-line-inversions': 'Essaie C → Dm → C/E → F. La basse monte Do–Ré–Mi–Fa.',
  'block-chords': 'Double une mélodie à l’octave et place deux notes de l’accord entre les deux.',
  'chromatic-approach': 'Pour arriver sur Mi, monte Do♯–Ré–Ré♯–Mi en notes courtes.',
  'chromatic-neighbor': 'Sur Do majeur, essaie Mi–Ré♯–Mi. Écoute le retour sur Mi.',
  cluster: 'À la fin d’une phrase en Do, joue Si–Do–Ré ensemble, puis écoute le relâchement sur Do.',
  'final-cluster': 'Essaie Si–Do–Ré ensemble sur le dernier temps d’une phrase, puis laisse le silence.',
  'drop-2': 'Joue Do–Mi–Sol–Si serrés, puis descends Sol d’une octave.',
  'drop-3': 'Joue Do–Mi–Sol–Si serrés, puis descends Mi d’une octave.',
  'drop-2-3': 'Joue Do–Mi–Sol–Si serrés, puis descends Mi et Sol d’une octave.',
  'drop-2-4': 'Joue Do–Mi–Sol–Si serrés, puis descends Do et Sol d’une octave.',
  enclosure: 'Vise le Mi de Do majeur. Joue Fa, puis Ré♯, puis pose-toi sur Mi.',
  'gospel-walk-up': 'En Do, joue C → Dm → C/E → F pour mener la basse de Do à Fa.',
  'grace-notes': 'Effleure Ré♯ juste avant le Mi de Do majeur, puis tiens Mi.',
  'melodic-line': 'Répète un motif simple à gauche et crée à droite une phrase dont certaines attaques tombent entre celles de la basse.',
  'modal-interchange': 'Dans Do majeur, joue F puis Fm avant de revenir à C. Écoute le La s’abaisser en La♭.',
  montuno: 'Répète les mêmes accords syncopés sur deux mesures. Place certaines attaques entre les temps.',
  octaves: 'Double une basse Do–Fa–Sol à l’octave sur C–F–G pour donner du poids à chaque changement.',
  ostinato: 'Répète Do–Sol–Mi–Sol à gauche sur le même rythme et pose une courte mélodie par-dessus.',
  'passing-diminished': 'Entre C et Dm7, glisse C♯dim7 pour faire monter la basse Do–Do♯–Ré.',
  'pedal-point': 'Garde Do à la basse sous C, Dm et F. Écoute ce qui change au-dessus de cette note fixe.',
  'quartal-voicing': 'Empile Ré–Sol–Do à droite et change la basse de Ré à Sol pour comparer la couleur.',
  'repeated-note': 'Répète Sol dans le haut du clavier pendant que C → Am → F → G change en dessous.',
  'rootless-voicing': 'Sur C7, joue Mi–Si♭–Ré–La quand une basse ou un autre instrument donne Do.',
  run: 'Relie deux notes d’un accord par un trait rapide dans la gamme, puis tiens la note d’arrivée.',
  'secondary-dominant': 'Pour mettre Am en valeur dans Do majeur, joue E7 juste avant Am.',
  sequence: 'Joue Do–Ré–Mi, puis Ré–Mi–Fa, puis Mi–Fa–Sol en gardant le rythme.',
  'shell-voicing': 'Sur C7, compare Do–Mi–Si♭ à l’accord complet. Garde ces trois notes pour libérer la main droite.',
  stride: 'Avec la main gauche seule, alterne Do grave et Mi–Sol–Si dans le médium, puis fais de même sur Fa.',
  'sus-chords': 'Sur G, joue Sol–Do–Ré, puis remplace Do par Si pour entendre la résolution.',
  'tritone-sub': 'Avant C, essaie D♭7 à la place de G7. Écoute la basse descendre Ré♭–Do.',
  turnaround: 'Pour relancer une boucle en Do, joue Cmaj7 → Am7 → Dm7 → G7 → Cmaj7.',
  'upper-structure': 'Pose une triade de Ré majeur au-dessus de la tierce et de la septième de C7.',
  'walking-bass': 'Sur C puis F, marche Do–Ré–Mi–Sol puis Fa, une note à chaque temps.',
};

const NOTE_NAMES = ['Do', 'Ré♭', 'Ré', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
const noteName = (midi) => NOTE_NAMES[midi % 12];
const SCALE_ROLES = ['fondamentale', '♭9', '9e', 'tierce mineure', 'tierce majeure', 'quarte',
  '♭5', 'quinte', '♭13', '6te majeure', '♭7', '7e majeure'];
const SHARP_NAMES = ['Do', 'Do♯', 'Ré', 'Ré♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const BASS_EFFECTS = {
  stride: ['La basse grave pose l’appui, puis la dyade ou l’accord lui répond dans le médium.', 'Alterne une basse puis deux notes de l’accord suivant le même rythme.'],
  'octave-bass': ['L’octave grave suffit à marquer l’accord et laisse davantage de place à la ligne du dessus.', 'Garde une octave par accord et laisse le son de la basse se prolonger.'],
  'pulsing-octaves': ['Les octaves plus rapprochées resserrent les appuis et donnent davantage d’élan.', 'Répète la même octave à chaque temps avant le changement d’accord.'],
  'bass-notes': ['Une note grave seule laisse de l’espace à la ligne du dessus.', 'Tiens une note grave pendant que la phrase de l’autre main se termine.'],
};

function explainBass(id, start, end, { scales = [], parts = [] }) {
  const [detail, reuse] = BASS_EFFECTS[id];
  const shared = (span) => Math.min(span.end, end) - Math.max(span.start, start);
  const colors = [...new Set(scales.filter((span) => shared(span) >= Math.min(1.5, (end - start) * 0.4))
    .sort((a, b) => a.start - b.start).map((span) => span.term))];
  const phrase = colors.length === 2 ? `La main droite passe de ${colors[0]} à ${colors[1]} pendant cette plage.`
    : colors.length ? `La main droite joue notamment en ${colors.slice(0, 3).join(', ')} sur cette plage.` : '';
  const part = parts.find((span, i) => i > 0 && Math.abs(span.start - start) <= 1.5);
  const context = [
    phrase,
    part ? `Le motif arrive au moment où commence la partie « ${part.name} ».` : '',
  ].filter(Boolean);
  return { effect: [detail, ...context].join(' '), reuse };
}

function explainScale(id, occurrence, chords, base, start, end) {
  const { characteristic, tonic } = occurrence;
  const progression = [];
  const supported = base.map((chord) => parseChordName(chord.chord)).filter(Boolean);
  for (const chord of chords) {
    if (Math.min(chord.end, end) - Math.max(chord.start, start) < 0.1) continue;
    const played = parseChordName(chord.label);
    if (!played) continue;
    const anchor = supported.find((item) => item.rootPc === played.bassPc)
      || supported.find((item) => item.rootPc === played.rootPc);
    const item = anchor || (supported.length ? null : played);
    if (item && !progression.some((previous) => previous.name === item.name)) progression.push(item);
  }
  const route = progression.map((chord) => chord.name).join(' → ');
  const name = characteristic && (id === 'scale-harmonic-minor' ? SHARP_NAMES[characteristic.pitch] : noteName(characteristic.pitch));
  const roles = name ? progression.map(({ rootPc, name: chord }) => {
    const interval = (characteristic.pitch - rootPc + 12) % 12;
    const leading = id === 'scale-harmonic-minor' && (rootPc - tonic + 12) % 12 === 7;
    return `${SCALE_ROLES[interval]} sur ${chord}${leading ? `, sensible qui ramène à ${noteName(tonic)}` : ''}`;
  }) : [];
  const effect = name
    ? `${name} donne sa couleur à la gamme${roles.length ? ` : ${roles.join(' · ')}` : ''}.`
    : `La phrase reste sur les notes de cette gamme${route ? ` pendant que les accords font ${route}` : ''}.`;
  return { effect, characteristicName: name || null,
    reuse: route ? `Garde cette gamme pendant que tu joues ${route}.` : 'Garde cette gamme pour jouer une réponse à la phrase.' };
}

export function explainCoverTechnique(technique, occurrence, chords, base = [], context = {}) {
  const { keys = [], detail, hand } = occurrence;
  const start = occurrence.occurrenceStart ?? occurrence.start;
  const end = occurrence.occurrenceEnd ?? occurrence.end;
  const { id = '' } = technique;
  if (Object.hasOwn(BASS_EFFECTS, id)) return explainBass(id, start, end, context);
  if (occurrence.scaleRange) return explainScale(id, occurrence, chords, base, start, end);
  const progression = [];
  for (const chord of chords) {
    if (Math.min(chord.end, end) - Math.max(chord.start, start) < 0.1) continue;
    if (progression.at(-1) !== chord.label) progression.push(chord.label);
  }
  const harmony = progression.length > 4 ? [...progression.slice(0, 3), '…', progression.at(-1)] : progression;
  const route = harmony.join(' → ');
  let effect = detail || technique.detail || '';
  effect = effect.charAt(0).toUpperCase() + effect.slice(1).replace(/[.!?]$/, '') + '.';
  if (id === 'repeated-note' && keys.length) {
    effect = `La main droite revient sur ${noteName(keys[0])}. Cette note sert de repère ${progression.length > 1
      ? `pendant que les accords changent en dessous (${route})` : route ? `au-dessus de ${route}` : 'dans la ligne du haut'}.`;
  } else {
    if (id === 'ostinato') effect += ' Le retour du même motif donne un appui régulier à la phrase.';
    if (id === 'octaves') effect += hand === 'lh'
      ? ' L’octave renforce chaque note de basse au moment où elle change.'
      : ' L’octave fait ressortir la mélodie au-dessus de l’accompagnement.';
    if (id === 'arpeggio') effect += ' L’accord se dessine peu à peu dans le mouvement de la main.';
    if (id.startsWith('drop-')) effect += ' Les notes écartées laissent entendre plusieurs voix et gardent la ligne du haut.';
    if (keys.length && keys.length <= 6) effect += ` Notes repérées${hand === 'lh' ? ' à gauche' : hand === 'rh' ? ' à droite' : ''} : ${keys.map((midi) => frenchNoteName(midi)).join('–')}.`;
    if (route) effect += ` ${progression.length > 1 ? 'À cet endroit, les accords font' : 'Le geste est entendu sur'} ${route}.`;
  }
  const reuse = id.startsWith('scale-')
    ? `Reprends la gamme de ce passage en commençant par ${keys.length ? noteName(keys[0]) : 'sa note de départ'}, sur une basse tenue, puis invente une réponse plus courte.`
    : REUSE[id];
  return { effect, reuse };
}

export const coverTechniqueTooltip = ({ effect, reuse }) => [effect, reuse && `À essayer au piano. ${reuse}`]
  .filter(Boolean).join('\n');

export function coverTechniqueTime({ start, end, occurrenceStart = start, occurrenceEnd = end }) {
  start = occurrenceStart;
  end = occurrenceEnd;
  const first = clock(start);
  const last = clock(end);
  if (first !== last) return `${first}–${last}`;
  const tenths = (seconds) => `${clock(seconds)},${Math.floor((seconds % 1) * 10)}`;
  return `${tenths(start)}–${tenths(end)}`;
}
