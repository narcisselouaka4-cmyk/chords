// Export sans DOM du modèle gravé ; les durées restent dans ses unités de double croche.
const TYPES = { w: 'whole', h: 'half', q: 'quarter', 8: 'eighth', 16: '16th' };
const KINDS = {
  '': 'major', m: 'minor', '7': 'dominant', maj7: 'major-seventh', m7: 'minor-seventh',
  dim: 'diminished', aug: 'augmented', sus4: 'suspended-fourth', maj9: 'major-ninth',
  maj13: 'major-13th', m9: 'minor-ninth', m11: 'minor-11th', m13: 'minor-13th',
  m6: 'minor-sixth', '6': 'major-sixth', '9': 'dominant-ninth', '11': 'dominant-11th',
  '13': 'dominant-13th', dim7: 'diminished-seventh',
};

function xml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Racine ou basse d'un accord, avec son altération éventuelle. */
function chordPitch(name, accidental, element) {
  const alter = accidental ? `<${element}-alter>${accidental === '#' ? 1 : -1}</${element}-alter>` : '';
  return `<${element}><${element}-step>${name}</${element}-step>${alter}</${element}>`;
}

function harmony(name, offset = 0) {
  const match = /^([A-G])([b#]?)(maj13|maj9|maj7|m13|m11|m9|m7|m6|m|13|11|9|7|6|dim7|dim|aug|sus4)?(?:\/([A-G])([b#]?))?$/.exec(name);
  if (!match) {
    return '<direction><direction-type>'
      + `<words>${xml(name)}</words></direction-type><offset>${offset}</offset></direction>`;
  }
  const root = chordPitch(match[1], match[2], 'root');
  const bass = match[4] ? chordPitch(match[4], match[5], 'bass') : '';
  return `<harmony>${root}<kind>${KINDS[match[3] || '']}</kind>${bass}<offset>${offset}</offset></harmony>`;
}

function pitchXML(pitch) {
  const accidental = pitch.name.slice(1);
  const alter = accidental ? `<alter>${accidental === '#' ? 1 : -1}</alter>` : '';
  return `<pitch><step>${xml(pitch.name[0])}</step>${alter}<octave>${pitch.octave}</octave></pitch>`;
}

/** Les liaisons sonores et gravées sont toutes deux nécessaires dans MusicXML. */
function ties(pitch, element) {
  const stop = pitch?.tiedFromPrevious ? `<${element} type="stop"/>` : '';
  const start = pitch?.tiedToNext ? `<${element} type="start"/>` : '';
  return stop + start;
}

function note(event, pitch, staff, chord = false) {
  const dotted = event.code.endsWith('d');
  const code = dotted ? event.code.slice(0, -1) : event.code;
  const type = TYPES[code] || '16th';
  const notations = ties(pitch, 'tied');
  return '<note>'
    + (chord ? '<chord/>' : '')
    + (event.rest ? '<rest/>' : pitchXML(pitch))
    + `<duration>${event.to - event.from}</duration>`
    + ties(pitch, 'tie')
    + `<voice>${staff}</voice><type>${type}</type>`
    + (dotted ? '<dot/>' : '')
    + `<staff>${staff}</staff>`
    + (notations ? `<notations>${notations}</notations>` : '')
    + '</note>';
}

function attributes(score) {
  return '<attributes><divisions>4</divisions>'
    + `<key><fifths>${score.keySignature?.fifths || 0}</fifths></key>`
    + '<time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>'
    + '<clef number="1"><sign>G</sign><line>2</line></clef>'
    + '<clef number="2"><sign>F</sign><line>4</line></clef></attributes>';
}

function tempo(score) {
  return '<direction><direction-type><metronome><beat-unit>quarter</beat-unit>'
    + `<per-minute>${score.meter.bpm}</per-minute></metronome></direction-type>`
    + `<sound tempo="${score.meter.bpm}"/></direction>`;
}

function staffXML(events, number) {
  return events.map((event) => event.rest
    ? note(event, null, number)
    : event.keys.map((pitch, index) => note(event, pitch, number, index > 0)).join('')).join('');
}

function measure(bar, index, score) {
  const header = index === 0 ? attributes(score) + tempo(score) : '';
  const harmonies = bar.chords.map((chord) => harmony(chord.name, chord.at - bar.from)).join('');
  return `<measure number="${index + 1}">${header}${harmonies}`
    + staffXML(bar.treble, 1)
    + '<backup><duration>16</duration></backup>'
    + staffXML(bar.bass, 2)
    + '</measure>';
}

export function proposalScoreMusicXML(score, { title = 'Partition' } = {}) {
  if (!score || score.empty) throw new Error('Aucune note à exporter.');
  const measures = score.bars.map((bar, index) => measure(bar, index, score)).join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="4.0">'
    + `<work><work-title>${xml(title)}</work-title></work>`
    + '<part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>'
    + `<part id="P1">${measures}</part></score-partwise>\n`;
}
