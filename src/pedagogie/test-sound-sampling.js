// Tests de sound-sampling.js : choisir les extraits à faire écouter au modèle de transcription.
import { pickSoundWindows, windowsArgument, windowsToSpans, busiestWindow } from './sound-sampling.js';
import { cleanTeacherNotes } from './teacher-activity.js';

let pass = 0; let fail = 0;
const check = (label, ok) => { if (ok) { pass += 1; console.log('  ✓', label); } else { fail += 1; console.log('  ✗', label); } };

// Notes régulières : une toutes les 0,5 s sur toute la durée.
const dense = (duration) => Array.from({ length: Math.floor(duration * 2) }, (_, i) => ({ start: i * 0.5 }));

{
  const w = pickSoundWindows(dense(40), 40);
  check('vidéo courte (≤ 60 s) : on écoute tout', w.length === 1 && w[0].start === 0 && w[0].duration === 40);
}
{
  const w = pickSoundWindows(dense(1134), 1134);
  check('vidéo de 19 min : 4 extraits, un par quart', w.length === 4);
  check('… de 20 s chacun, soit 80 s au lieu de 1134 s', w.every((x) => x.duration === 20) && w.reduce((s, x) => s + x.duration, 0) === 80);
  check('… sans chevauchement, dans l\'ordre', w.every((x, i) => i === 0 || x.start >= w[i - 1].start + w[i - 1].duration));
  check('… chacun dans son quart', w.every((x, i) => x.start >= (i * 1134) / 4 - 1e-6 && x.start + x.duration <= ((i + 1) * 1134) / 4 + 1e-6));
}
{
  // Un tuto où le prof ne joue pas dans le 1er quart (il parle) : ce quart est sauté, pas inventé.
  const notes = dense(400).filter((n) => n.start >= 100);
  const w = pickSoundWindows(notes, 400);
  check('un quart où l\'image ne voit rien est sauté', w.length === 3 && w.every((x) => x.start >= 100));
}
{
  // La fenêtre choisie est la plus dense du quart : un passage chargé entre 150 et 170 s.
  const notes = [...dense(400).filter((n) => n.start % 2 === 0), ...Array.from({ length: 200 }, (_, i) => ({ start: 150 + i * 0.1 }))];
  const w = pickSoundWindows(notes, 400);
  const second = w.find((x) => x.start < 200 && x.start >= 100);
  check('la fenêtre se cale sur le passage le plus chargé', second && second.start >= 148 && second.start <= 152);
}
{
  check('aucune note vue : aucun extrait (l\'appelant décide)', pickSoundWindows([], 600).length === 0);
  check('durée inconnue : aucun extrait', pickSoundWindows(dense(100), NaN).length === 0 && pickSoundWindows(dense(100), 0).length === 0);
  check('--windows : « début:durée » séparés par des virgules', windowsArgument([{ start: 12.04, duration: 20 }, { start: 300, duration: 20 }]) === '12:20,300:20');
  const spans = windowsToSpans([{ start: 10, duration: 20 }]);
  check('plages de temps pour le recoupement', spans[0].start === 10 && spans[0].end === 30);
}

{
  // [Claude] — 2026-11-02 — Le moment le plus joué, pour y chercher le tempo. Sur un tutoriel
  // où le prof parle l'essentiel du temps, l'autocorrélation sur la vidéo entière est ambiguë
  // (SALSA, 19 min : confiance 0,00) ; sur le moment le plus joué, elle devient « probable ».
  const notes = [];
  for (let t = 300; t < 330; t += 0.5) notes.push({ start: t });   // 60 notes entre 5:00 et 5:30
  for (let t = 10; t < 15; t += 1) notes.push({ start: t });        // 5 notes au début
  const w = busiestWindow(notes, 600);
  check('la fenêtre tombe sur le moment le plus joué', w && w.start >= 295 && w.start <= 302, JSON.stringify(w));
  check('elle dure trente secondes par défaut', w && Math.round(w.end - w.start) === 30, JSON.stringify(w));
  check('une autre durée est possible', busiestWindow(notes, 600, { length: 20 }).end - busiestWindow(notes, 600, { length: 20 }).start === 20);
  // On préfère ne rien dire plutôt que de désigner un moment où il ne joue pas.
  check('trop peu de notes : aucune fenêtre', busiestWindow([{ start: 5 }, { start: 6 }], 600) === null);
  check('aucune note : aucune fenêtre', busiestWindow([], 600) === null && busiestWindow(null, 600) === null);
  check('durée inconnue : aucune fenêtre', busiestWindow(notes, 0) === null && busiestWindow(notes, NaN) === null);
  // Une vidéo plus courte que la fenêtre : il n'y a rien à choisir, on la prend entière.
  const court = busiestWindow(Array.from({ length: 20 }, (_, i) => ({ start: i })), 25);
  check('vidéo plus courte que la fenêtre : elle entière', court && court.start === 0 && court.end === 25, JSON.stringify(court));
  check('vidéo courte mais presque rien joué : aucune fenêtre', busiestWindow([{ start: 1 }], 25) === null);
}

{
  // Un titre coloré est pris pour un amas de touches ; il ne doit pas
  // détourner le recoupement audio des premières phrases réellement jouées.
  const title = Array.from({ length: 70 }, (_, i) => ({ midi: 35 + i, start: 1, end: 1.2 }));
  const music = Array.from({ length: 120 }, (_, i) => ({ midi: 60 + i % 5, start: 11.75 + i * 0.13, end: 11.85 + i * 0.13 }));
  const raw = [...title, ...music];
  const before = pickSoundWindows(raw, 113);
  const after = pickSoundWindows(cleanTeacherNotes(raw, { source: 'image' }), 113);
  check('un faux amas du titre attirait la première fenêtre vers zéro', before[0].start === 0);
  check('après nettoyage, le son couvre les premières phrases jusqu’à 0:23',
    after[0].start >= 7 && after[0].start <= 11.75 && after[0].start + after[0].duration >= 23);
  check('le budget audio reste borné à quatre extraits de vingt secondes', after.reduce((sum, w) => sum + w.duration, 0) <= 80);
}

console.log(`\n${pass} réussis, ${fail} échoués`);
if (fail) process.exit(1);
