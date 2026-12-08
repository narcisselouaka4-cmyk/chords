// Tests de sound-reconcile.js : recouper l'image avec le son (octaves, lacunes, glissandos, garde-fou).
import { reconcileWithSound, normalizeSoundNotes, findRuns, soundCheckSentence } from './sound-reconcile.js';

let pass = 0; let fail = 0;
const check = (label, ok) => { if (ok) { pass += 1; console.log('  ✓', label); } else { fail += 1; console.log('  ✗', label); } };

const img = (midi, start, end = start + 0.5, hand = 'rh') => ({ midi, start, end, hand });
const snd = (midi, onset, offset = onset + 0.5, velocity = 80) => ({ midi, onset, offset, velocity });

// Un petit morceau : 8 accords de 2 notes, une note toutes les 0,6 s.
const phrase = (shift = 0) => Array.from({ length: 10 }, (_, i) => img(60 + (i % 5) * 2 + shift, 1 + i * 0.6));
const heard = () => Array.from({ length: 10 }, (_, i) => snd(60 + (i % 5) * 2, 1.03 + i * 0.6));

{
  const r = reconcileWithSound(phrase(), heard());
  check('tout confirmé : rien ne change', r.report.reliable && r.report.confirmed === 10 && r.report.octaveFixed === 0 && r.notes.length === 10);
  check('les notes gardent leur main', r.notes.every((n) => n.hand === 'rh'));
}
{
  // Une seule note vue une octave trop haut.
  const imageNotes = phrase();
  imageNotes[4] = { ...imageNotes[4], midi: imageNotes[4].midi + 12 };
  const r = reconcileWithSound(imageNotes, heard());
  check('une octave fausse est corrigée', r.report.octaveFixed === 1 && r.notes.find((n) => Math.abs(n.start - 3.4) < 0.01).midi === 68);
  check('l\'ancienne hauteur est gardée (octaveFrom)', r.notes.find((n) => Math.abs(n.start - 3.4) < 0.01).octaveFrom === 80);
}
{
  // Tout l'écran décalé d'une octave (clavier dessiné mal calé) : tout est corrigé, le son est cru.
  const r = reconcileWithSound(phrase(12), heard());
  check('toute la lecture décalée d\'une octave : toutes les notes sont corrigées', r.report.reliable && r.report.octaveFixed === 10 && r.report.confirmed === 0);
  check('… et retrouvent les bonnes hauteurs', r.notes.every((n, i) => n.midi === 60 + (i % 5) * 2));
  const r2 = reconcileWithSound(phrase(-24), heard());
  check('décalage de deux octaves : corrigé aussi', r2.report.octaveFixed === 10);
  const r3 = reconcileWithSound(phrase(36), heard());
  check('au-delà de deux octaves : pas de correction (le son est jugé peu fiable)', !r3.report.reliable && r3.report.octaveFixed === 0);
}
{
  // Lacune : l'image ne voit rien de 4 s à 8 s, le son entend un passage.
  const imageNotes = [img(60, 1), img(62, 1.6), img(64, 2.2), img(65, 9), img(67, 9.6)];
  const soundNotes = [snd(60, 1.02), snd(62, 1.62), snd(64, 2.22), snd(72, 5), snd(71, 5.5), snd(69, 6), snd(65, 9.02), snd(67, 9.62)];
  const r = reconcileWithSound(imageNotes, soundNotes);
  check('une lacune de l\'image est comblée par le son', r.report.addedGap === 3 && r.notes.length === 8);
  check('les notes ajoutées sont marquées « son »', r.notes.filter((n) => n.from === 'son').length === 3 && r.notes.filter((n) => n.from === 'son').every((n) => n.kind === 'gap'));
  check('les notes ajoutées gardent leur force', r.notes.filter((n) => n.from === 'son').every((n) => n.velocity > 0 && n.velocity <= 1));
  check('les notes restent triées dans le temps', r.notes.every((n, i, a) => i === 0 || a[i - 1].start <= n.start));
}
{
  // Glissando : une gamme de Do montante, 12 notes en 0,6 s ; l'image n'en voit qu'une sur deux.
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79];
  const soundNotes = scale.map((m, i) => snd(m, 2 + i * 0.05, 2.9));
  const imageNotes = scale.filter((_, i) => i % 2 === 0).map((m, k) => img(m, 2 + k * 0.1, 2.9, 'rh'));
  // + du contexte confirmé avant et après
  const ctx = [img(48, 0.5), img(50, 1.0), img(52, 4.0), img(53, 4.5)];
  const ctxSound = [snd(48, 0.52), snd(50, 1.02), snd(52, 4.02), snd(53, 4.52)];
  const r = reconcileWithSound([...ctx, ...imageNotes].sort((a, b) => a.start - b.start), [...ctxSound, ...soundNotes]);
  check('un glissando vu à moitié est complété', r.report.addedSlide === 6 && r.notes.length === ctx.length + 12);
  check('les notes ajoutées à un glissando prennent la main de la note voisine', r.notes.filter((n) => n.kind === 'slide').every((n) => n.hand === 'rh'));
  check('la gamme complète est là', JSON.stringify(r.notes.filter((n) => n.start >= 2 && n.start < 3).map((n) => n.midi).sort((a, b) => a - b)) === JSON.stringify(scale));
  check('findRuns reconnaît la montée', findRuns(imageNotes).length === 1);
  const bars = [...ctx, ...imageNotes].sort((a, b) => a.start - b.start);
  const visuallyBound = reconcileWithSound(bars, [...ctxSound, ...soundNotes, snd(45, 7)], { imageIsAuthority: true });
  check('les barres fixent le jeu malgré les notes entendues dans un glissando ou un blanc',
    visuallyBound.report.reliable && visuallyBound.report.addedSlide === 0 && visuallyBound.report.addedGap === 0
    && visuallyBound.report.heardOnly === 7 && visuallyBound.notes.map((n) => n.midi).join() === bars.map((n) => n.midi).join());
}
{
  // Au milieu d'un accord, une note entendue en trop (résonance) n'est PAS ajoutée.
  const imageNotes = [img(48, 1, 3, 'lh'), img(55, 1, 3, 'lh'), img(64, 1, 3, 'rh'), img(60, 4, 6, 'lh'), img(67, 4, 6, 'rh')];
  const soundNotes = [snd(48, 1.02, 3), snd(55, 1.02, 3), snd(64, 1.02, 3), snd(59, 1.1, 2), snd(60, 4.02, 6), snd(67, 4.02, 6)];
  const r = reconcileWithSound(imageNotes, soundNotes);
  check('une note entendue en trop dans un accord est comptée, pas ajoutée', r.report.heardOnly === 1 && r.notes.length === 5);
}
{
  // Son peu fiable (rien à voir avec l'image) : rien ne change.
  const r = reconcileWithSound(phrase(), Array.from({ length: 30 }, (_, i) => snd(30 + ((i * 7) % 20), 0.5 + i * 0.3)));
  check('un son qui ne recoupe pas l\'image n\'est pas cru', !r.report.reliable && r.report.reason === 'unreliable' && r.notes.length === 10 && r.report.octaveFixed === 0);
  check('… et aucune note n\'est ajoutée', r.report.addedGap === 0 && r.report.addedSlide === 0);
}
{
  check('sans son : l\'image seule', reconcileWithSound(phrase(), []).report.reason === 'no-sound');
  check('sans image : rien à recouper', reconcileWithSound([], heard()).report.reason === 'no-image');
  const n = normalizeSoundNotes([snd(60, 1, 1.01), snd(61, 2, 3, 5), snd(20, 3), snd(62, 4, 5, 90)]);
  check('le bruit est écarté (trop court, trop faible, hors du piano)', n.length === 1 && n[0].midi === 62);
  check('la force 0-127 est ramenée entre 0 et 1', Math.abs(n[0].velocity - 90 / 127) < 1e-9);
}
{
  const input = phrase(); const copy = JSON.stringify(input);
  reconcileWithSound(input, heard());
  check('les notes de l\'image passées en entrée ne sont pas modifiées', JSON.stringify(input) === copy);
  const s = soundCheckSentence(reconcileWithSound(phrase(12), heard()).report);
  check('la phrase pour l\'écran dit ce qui a été corrigé', /10 octaves corrigées/.test(s));
  check('la phrase dit aussi quand le son n\'a pas servi', /image seule/.test(soundCheckSentence({ reason: 'unreliable' })));
  // [Claude] — 2026-11-01 — Un échec de la transcription dit sa raison (modèle non téléchargé…).
  const why = soundCheckSentence({ reliable: false, reason: 'no-sound', detail: 'Le modèle de transcription n\'a pas pu être téléchargé' });
  check('un échec de la transcription dit sa raison', /pas pu être téléchargé/.test(why) && /image seule/.test(why));
  check('sans raison connue, la phrase reste simple', soundCheckSentence({ reason: 'no-sound' }) === 'Le son n\'a pas pu être transcrit : les notes viennent de l\'image seule.');
}

{
  // Décalage d'octave GÉNÉRAL (mesuré sur « Above All » : 85 % des notes retrouvées étaient à +12).
  // Les notes que le son ne confirme pas suivent le même décalage.
  const imageNotes = [...phrase(12), img(72 + 12, 20), img(74 + 12, 21), img(76 + 12, 22)];
  const r = reconcileWithSound(imageNotes, heard());
  check('le décalage général est repéré', r.report.reliable && r.report.globalShift === -12);
  check('les notes non confirmées sont ramenées avec les autres', r.report.octaveInferred === 3
    && [72, 74, 76].every((m) => r.notes.some((n) => n.midi === m && n.start >= 20)));
  check('… et gardent leur hauteur d\'origine', r.notes.filter((n) => n.start >= 20).every((n) => n.octaveFrom === n.midi + 12));
}
{
  // Trop peu de notes retrouvées : un décalage ne se généralise pas sur 4 notes.
  const heardFew = Array.from({ length: 4 }, (_, i) => snd(60 + (i % 5) * 2, 1.03 + i * 0.6));
  const imageNotes = [...Array.from({ length: 4 }, (_, i) => img(72 + (i % 5) * 2, 1 + i * 0.6)), img(90, 30), img(91, 31), img(92, 32), img(93, 33), img(94, 34), img(95, 35)];
  const r = reconcileWithSound(imageNotes, heardFew, { minReliable: 0.2 });
  check('peu de notes retrouvées : pas de généralisation', r.report.globalShift === 0 && r.report.octaveInferred === 0);
}
{
  // Moitié des notes juste, moitié décalée : ce n'est pas un défaut de calage, on ne généralise pas.
  const imageNotes = phrase().map((n, i) => (i < 5 ? n : { ...n, midi: n.midi + 12 }));
  imageNotes.push(img(100, 40), img(101, 41));
  const r = reconcileWithSound(imageNotes, heard());
  check('moitié juste, moitié décalée : pas de généralisation', r.report.globalShift === 0 && r.report.octaveInferred === 0);
}
{
  // Jamais hors du clavier : une note qui sortirait de 21–108 est laissée.
  const imageNotes = [...phrase(12), img(105, 20), img(107, 21)];
  const r = reconcileWithSound(imageNotes, heard());
  check('le décalage général reste dans le clavier', r.report.globalShift === -12 && r.notes.every((n) => n.midi >= 21 && n.midi <= 108));
}

{
  // Transcription PAR EXTRAITS : seul le début est écouté ; l'image est une octave trop haut partout.
  const long = Array.from({ length: 30 }, (_, i) => img(72 + (i % 5) * 2, 1 + i * 0.6));
  const spans = [{ start: 0, end: 10 }];
  const heardEarly = Array.from({ length: 15 }, (_, i) => snd(60 + (i % 5) * 2, 1.03 + i * 0.6));
  const r = reconcileWithSound(long, heardEarly, { spans });
  check('par extraits : seules les notes vues dans les extraits sont recoupées', r.report.sampled && r.report.studied === 15 && r.report.confirmed + r.report.octaveFixed === 15);
  check('par extraits : le décalage trouvé s\'applique au reste de la vidéo', r.report.globalShift === -12 && r.notes.every((n) => n.midi >= 60 && n.midi <= 68));
  check('par extraits : les notes hors extraits sont comptées comme déduites', r.report.octaveInferred === 15);
  const noSpan = reconcileWithSound(long, heardEarly);
  check('sans extraits : comportement inchangé (tout le son est supposé là)', noSpan.report.sampled === false && noSpan.report.studied === 30);
}
{
  // Un son qui ne recoupe pas l'image DANS les extraits n'est pas cru, même si l'image est longue.
  const long = Array.from({ length: 30 }, (_, i) => img(60 + (i % 5) * 2, 1 + i * 0.6));
  const unrelated = Array.from({ length: 15 }, (_, i) => snd(61 + (i % 3) * 7, 1.03 + i * 0.6));
  const r = reconcileWithSound(long, unrelated, { spans: [{ start: 0, end: 10 }] });
  check('par extraits : un son sans rapport avec l\'image n\'est pas cru', !r.report.reliable && r.report.octaveInferred === 0 && r.notes.every((n, i) => n.midi === 60 + (i % 5) * 2));
  const none = reconcileWithSound(long, unrelated, { spans: [{ start: 500, end: 520 }] });
  check('par extraits : aucun extrait ne tombe sur des notes vues : rien n\'est changé', !none.report.reliable && none.notes.length === 30);
}

{
  // Rebelion : l'animation éteint trop tôt les touches ; le son a ici 130 ms
  // de retard sur l'image mais des durées cohérentes. Garder les attaques de
  // l'image et traduire seulement la durée entendue, sans pédale ni grille.
  const image = Array.from({ length: 10 }, (_, i) => img(48 + i, i * 0.4, i * 0.4 + 0.1));
  const audio = image.map((n) => snd(n.midi, n.start + 0.13, n.start + 0.35));
  const original = JSON.stringify(image);
  const result = reconcileWithSound(image, audio, { refineDurations: true });
  check('durées : son décalé de 130 ms reconnu, sans déplacement des attaques',
    result.report.durationAlignment === 0.13 && result.notes.every((n, i) => n.start === image[i].start && n.midi === image[i].midi));
  check('durées : dix fins brèves complétées avec la durée entendue',
    result.report.durationExtended === 10 && result.notes.every((n) => Math.abs(n.end - n.start - 0.22) < 0.011));
  check('durées : fin visuelle originale et provenance conservées, entrées intactes',
    result.notes.every((n, i) => n.imageEnd === image[i].end && n.durationSource === 'sound' && n.hand === image[i].hand)
    && JSON.stringify(image) === original);
  check('durées : explicitées dans le rapport lisible', /10 durées brèves/.test(soundCheckSentence(result.report)));
  const disabled = reconcileWithSound(image, audio);
  check('durées : autres parcours inchangés sans activation explicite',
    disabled.report.durationExtended === 0 && disabled.notes.every((n, i) => n.end === image[i].end));
  const shorter = reconcileWithSound(image, image.map((n) => snd(n.midi, n.start + 0.13, n.start + 0.19)), { refineDurations: true });
  check('durées : une note réellement brève ne devient pas legato',
    shorter.report.durationExtended === 0 && shorter.notes.every((n, i) => n.end === image[i].end));
  const jitter = reconcileWithSound(image, image.map((n, i) => {
    const shift = i % 2 ? 0.2 : -0.2;
    return snd(n.midi, n.start + shift, n.start + shift + 0.3);
  }), { refineDurations: true });
  check('durées : pas de rallongement quand les horloges ne concordent pas', jitter.report.durationExtended === 0);
  const partial = reconcileWithSound(image, audio.slice(0, 8), { refineDurations: true, spans: [{ start: 0, end: 3 }] });
  check('durées : rien n’est modifié hors des extraits réellement transcrits',
    partial.report.durationExtended === 8 && partial.notes.filter((n) => n.start >= 3).every((n, i) => n.end === image[i + 8].end));
  const few = reconcileWithSound(image.slice(0, 4), audio.slice(0, 4), { refineDurations: true });
  check('durées : trop peu de correspondances ne suffisent pas à estimer le décalage', few.report.durationExtended === 0);
  const capped = reconcileWithSound(image, image.map((n) => snd(n.midi, n.start + 0.13, n.start + 0.68)), { refineDurations: true });
  check('durées : extension bornée à 250 ms, sans tenir une harmonie entière',
    capped.report.durationExtended === 10 && capped.notes.every((n, i) => n.end - image[i].end <= 0.251));
  const resonance = reconcileWithSound(image, image.map((n) => snd(n.midi, n.start + 0.13, n.start + 2)), { refineDurations: true });
  check('durées : les longues résonances du modèle ne prolongent pas les touches', resonance.report.durationExtended === 0);
  const repetitions = image.map((n, i) => img(60, i * 0.2, i * 0.2 + 0.08));
  const repeated = reconcileWithSound(repetitions, repetitions.map((n) => snd(60, n.start + 0.01, n.start + 0.31)), { refineDurations: true });
  check('durées : une tenue ne dépasse jamais la refrappe suivante de la même note',
    repeated.report.durationExtended === 10 && repeated.notes.slice(0, -1).every((n, i) => n.end < repeated.notes[i + 1].start));
}

{
  // Une horloge commune + de vrais petits écarts d'attaque, indépendants de la
  // force et de la hauteur. Le pianiste joue ici la basse plus fort que le dessus.
  const image = Array.from({ length: 12 }, (_, i) => img(48 + i % 3 * 12, 1 + i * 0.3, 1.08 + i * 0.3));
  const audio = image.map((n, i) => snd(n.midi, n.start + 0.13 + (i % 3 - 1) * 0.015,
    n.start + 0.21 + (i % 3 - 1) * 0.015, 100 - i % 3 * 25));
  const input = JSON.stringify(image);
  const r = reconcileWithSound(image, audio, { refineTiming: true, refineDurations: true });
  check('Expression : chaque force entendue est copiée individuellement',
    r.report.velocityMeasured === 12 && r.notes.every((n, i) => n.velocity === audio[i].velocity / 127 && n.velocitySource === 'sound'));
  check('Microtiming : horloge globale soustraite, petits écarts mesurés conservés',
    r.report.timingRefined === 8 && r.notes.every((n, i) => Math.abs(n.start - (audio[i].onset - 0.13)) < 0.001));
  check('Microtiming : durée brève conservée, pas de legato ajouté',
    r.notes.every((n) => Math.abs(n.end - n.start - 0.08) < 0.001));
  check('Microtiming : original traçable et entrées intactes',
    JSON.stringify(image) === input && r.notes.filter((n) => n.timingSource).every((n, i) => Number.isFinite(n.imageStart) && Number.isFinite(n.imageEnd)));
  const noTiming = reconcileWithSound(image, audio);
  check('Sans activation : attaques visuelles conservées, nuances recoupées',
    noTiming.report.timingRefined === 0 && noTiming.report.velocityMeasured === 12 && noTiming.notes.every((n, i) => n.start === image[i].start));
  const noVelocity = reconcileWithSound(image, audio, { refineVelocities: false });
  check('Sans activation des nuances : aucune force inventée', noVelocity.notes.every((n) => n.velocity === undefined));
  const noValue = reconcileWithSound(image, audio.map(({ velocity, ...n }) => n));
  check('Une vélocité absente du son ne devient pas une mesure', noValue.report.velocityMeasured === 0 && noValue.notes.every((n) => n.velocitySource === undefined));
  const unstable = reconcileWithSound(image, audio.map((n, i) => {
    const onset = image[i].start + (i % 2 ? 0.22 : -0.1);
    return { ...n, onset, offset: onset + 0.08 };
  }), { refineTiming: true });
  check('Horloges instables : ni nuance individuelle ni microtiming ne sont transférés',
    unstable.report.velocityMeasured === 0 && unstable.report.timingRefined === 0);
  const outlier = reconcileWithSound(image, audio.map((n, i) => i === 5 ? { ...n, onset: n.onset + 0.09 } : n), { refineTiming: true });
  check('Une attaque trop éloignée du décalage commun garde son image',
    outlier.notes[5].start === image[5].start && outlier.notes[5].velocity === undefined);
  const partial = reconcileWithSound(image, audio.slice(0, 8), { spans: [{ start: 0, end: 3.2 }], refineTiming: true });
  check('Hors des extraits : aucune nuance ni attaque supposée',
    partial.notes.filter((n) => n.start >= 3.2).every((n) => !n.velocitySource && !n.timingSource));
  const gap = reconcileWithSound(image, [...audio, snd(80, 8.13, 8.33, 93)], { refineTiming: true });
  const added = gap.notes.find((n) => n.from === 'son');
  check('Une note ajoutée au son partage l’horloge des notes vues, avec sa nuance exacte',
    added?.start === 8 && added.end === 8.2 && added.soundStart === 8.13 && added.velocity === 93 / 127);
  const repeated = image.map((n, i) => img(60, 1 + i * 0.2, 1.08 + i * 0.2));
  const reread = reconcileWithSound(repeated, repeated.map((n, i) => {
    const onset = n.start + 0.13 + (i % 3 - 1) * 0.015;
    return snd(60, onset, onset + 0.3);
  }), { refineTiming: true, refineDurations: true });
  check('Microtiming et tenue combinés : le relâchement précède toujours la refrappe suivante',
    reread.notes.slice(0, -1).every((n, i) => n.end < reread.notes[i + 1].start));
}

{
  // [Claude] — 2026-12-05 — Short de Narcisse : pendant qu'il parle, sa voix était transcrite comme du piano et comblait
  // les « lacunes ». Même lacune qu'au-dessus : pendant la parole, rien n'est ajouté ; hors parole, rien ne change.
  const imageNotes = [img(60, 1), img(62, 1.6), img(64, 2.2), img(65, 9), img(67, 9.6)];
  const soundNotes = [snd(60, 1.02), snd(62, 1.62), snd(64, 2.22), snd(72, 5), snd(71, 5.5), snd(69, 6), snd(65, 9.02), snd(67, 9.62)];
  const talking = reconcileWithSound(imageNotes, soundNotes, { speech: [{ start: 4.5, end: 7 }] });
  check('pendant la parole : aucune note ajoutée au seul son', talking.report.addedGap === 0 && talking.report.speechSkipped === 3 && talking.notes.length === 5);
  const silent = reconcileWithSound(imageNotes, soundNotes, { speech: [{ start: 10, end: 12 }] });
  check('hors de la parole : la lacune est comblée comme avant', silent.report.addedGap === 3 && silent.report.speechSkipped === 0);
}

{
  const phrase = (from) => Array.from({ length: 12 }, (_, i) => img(60 + i % 7, from + 0.26 * i));
  const left = phrase(0.5);
  const right = phrase(8.5);
  const unstable = phrase(4.5);
  const image = [...left, ...unstable, ...right];
  const at = (n, shift, velocity) => snd(n.midi, n.start + shift, n.start + shift + 0.2, velocity);
  const sound = [...left.map(n => at(n, 0.135, 91)), ...right.map(n => at(n, -0.13, 61)),
    ...unstable.map((n, i) => at(n, [0.21, -0.17, 0.05, -0.23, 0.14, -0.02, 0.24, -0.11, 0.09, -0.2, 0.18, -0.06][i], 105))];
  const options = { imageIsAuthority: true, spans: [{ start: 0, end: 12 }] };
  const r = reconcileWithSound(image, sound, options);
  check('Barres : deux retards contradictoires recoupent les forces des deux passages',
    r.report.performanceAlignment === null && r.report.velocityMeasured === 24
    && r.notes.every((n, i) => n.start === image[i].start && n.end === image[i].end
      && (n.start < 4 ? n.velocity === 91 / 127 : n.start >= 8 ? n.velocity === 61 / 127 : !n.velocitySource)));

  const ambiguous = [img(81, 2.00), img(81, 2.04), img(84, 2.50)];
  const withRepeats = reconcileWithSound([...image, ...ambiguous], [...sound,
    snd(81, 2.155, 2.355, 99), snd(84, 2.62, 2.82, 99), snd(84, 2.65, 2.85, 100)], options);
  check('Barres : deux frappes vues pour une entendue et le cas inverse restent sans force individuelle',
    withRepeats.report.velocityMeasured === 24
    && withRepeats.notes.filter(n => n.midi >= 81).every(n => n.velocitySource === undefined));

  const isolated = reconcileWithSound([...image, img(85, 15)],
    [...sound, snd(85, 15.135, 15.335, 105)], { ...options, spans: [{ start: 0, end: 16 }] });
  check('Barres : même à la bonne hauteur et au bon retard, une note isolée loin de toute phrase reste sans force',
    isolated.report.velocityMeasured === 24 && !isolated.notes.find(n => n.midi === 85).velocitySource);

  const interrupted = reconcileWithSound(image, sound.map(s =>
    s.onset > 2.45 && s.onset < 4 ? { ...s, onset: s.onset - 0.2, offset: s.offset - 0.2 } : s), options);
  check('Barres : un saut de retard en pleine phrase ouvre un nouveau tronçon, chaque côté garde son retard',
    interrupted.notes.filter(n => n.start < 4).every(n => n.velocitySource === 'sound'
      && n.performanceStart === Math.round((n.start + (n.start < 2.3 ? 0.135 : -0.065)) * 1000) / 1000)
    && interrupted.notes.filter(n => n.start >= 8).every(n => n.velocitySource === 'sound'));
  const tooShort = reconcileWithSound(image, sound.map(s => s.onset > 3.0 && s.onset < 4 ? { ...s, onset: s.onset - 0.2, offset: s.offset - 0.2 } : s), options);
  check('Barres : un saut sur moins de cinq notes ne suffit pas à fonder un nouveau retard',
    tooShort.notes.filter(n => n.start > 3 && n.start < 4).every(n => !n.velocitySource));
}

{
  const image = [0.35, 2.35].flatMap(start =>
    Array.from({ length: 10 }, (_, i) => img(60 + i, start + i * 0.15)));
  const sound = image.map(n => {
    const at = n.start + (n.start < 2 ? 0.13 : -0.13);
    return snd(n.midi, at, at + 0.12, 86);
  });
  const r = reconcileWithSound(image, sound, { spans: [{ start: 0, end: 4 }], imageIsAuthority: true });
  check('Barres : deux phrases à retards opposés, séparées d’un court silence, sont suivies toutes les deux',
    r.report.velocityMeasured === 20 && r.report.performanceTracked === 20
    && r.notes.every((n, i) => n.start === image[i].start && n.velocity === 86 / 127
      && n.performanceStart === Math.round((n.start + (n.start < 2 ? 0.13 : -0.13)) * 1000) / 1000));
}

{
  // Une barre tenue couvre deux frappes entendues de la même touche (MIDI des barres fusionné).
  const image = Array.from({ length: 10 }, (_, i) => img(60 + i, 0.4 + i * 0.2, 0.55 + i * 0.2));
  image.push(img(72, 2.6, 3.4));
  // Le retard dérive de −180 à +180 ms : pas d'horloge globale, le retard est suivi.
  const drift = (t) => Math.round(250 * (t - 1.5) / 1.5) / 1000;
  const sound = image.map(n => snd(n.midi, n.start + drift(n.start), n.start + drift(n.start) + 0.15, 80));
  const r = reconcileWithSound(image, [...sound, snd(72, 3.2, 3.5, 96)], { spans: [{ start: 0, end: 4 }], imageIsAuthority: true });
  const strikes = r.notes.filter(n => n.midi === 72);
  check('Barres : une refrappe entendue pendant une barre tenue coupe la barre et s’ajoute, avec sa force',
    r.report.performanceAlignment === null && r.report.addedRestrike === 1 && strikes.length === 2
    && strikes[0].end < strikes[1].start && strikes[1].performanceStart === 3.2
    && strikes[1].velocity === 96 / 127 && strikes[1].from === 'son');
  const soft = reconcileWithSound(image, [...sound, snd(72, 3.2, 3.5, 20)], { spans: [{ start: 0, end: 4 }], imageIsAuthority: true });
  check('Barres : une attaque entendue trop faible (résonance) ne crée pas de refrappe',
    !soft.report.addedRestrike && soft.notes.filter(n => n.midi === 72).length === 1);
}

console.log(`\n${pass} réussis, ${fail} échoués`);
if (fail) process.exit(1);
