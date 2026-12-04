// [Claude] — 2026-12-04 — Banc du Copilote « généraliste » (Narcisse, 03/12 : « un ChatGPT version pianiste, tous
// styles, dans n'importe quel contexte »). Chaque question dit où elle doit aller :
//   model : le modèle répond (une question générale ne doit jamais être captée par un raccourci local) ;
//   local : une réponse exacte de l'application est attendue (rejeu de son jeu, commande de mémoire) ;
//   any   : les deux sont acceptables.
// ctx : none | tuto | session | take | exercise. Les questions viennent d'un utilisateur déjà à l'aise avec l'app.

const M = 'model';

const general = [
  // Théorie et harmonie, tous styles
  ['C’est quoi un accord de septième de dominante ?', M],
  ['Explique-moi le mode dorien simplement', M],
  ['Quelle différence entre un accord sus2 et sus4 ?', M],
  ['Pourquoi le ii-V-I est si important en jazz ?', M],
  ['c koi une quinte diminuée', M],
  ['Comment marche une substitution tritonique ?', M],
  ['Qu’est-ce qu’un accord slash, genre C/E ?', M],
  ['C’est quoi la gamme blues ?', M],
  ['Comment construire un accord de neuvième ?', M],
  ['What is a tritone substitution?', M],
  ['Explain modal interchange in simple words', M],
  ['Quelle est la différence entre majeur et mineur à l’oreille ?', M],
  // Gospel / worship
  ['Comment voicer un 7#9 en gospel ?', M],
  ['C’est quoi un passing chord en gospel ?', M],
  ['Comment accompagner un chant de louange lent ?', M],
  ['Quels accords pour une progression 1-4-5 en worship ?', M],
  ['C’est quoi le « 2-5-1 gospel » avec le diminué ?', M],
  // Jazz
  ['Comment jouer une walking bass à la main gauche ?', M],
  ['C’est quoi un voicing rootless ?', M],
  ['Comment jouer du stride ?', M],
  ['Quels standards apprendre en premier ?', M],
  ['Comment Bill Evans voicait ses accords ?', M],
  ['Explique-moi le comping en jazz', M],
  // R&B / soul / pop
  ['Comment faire des accords neo soul ?', M],
  ['C’est quoi les accords typiques du R&B des années 90 ?', M],
  ['Comment accompagner une chanson pop au piano ?', M],
  ['Quels accords pour un morceau à la Alicia Keys ?', M],
  ['Comment jouer des arpèges pour une ballade pop ?', M],
  // Blues / boogie
  ['Comment jouer un blues en 12 mesures ?', M],
  ['Apprends-moi une main gauche boogie-woogie', M],
  ['C’est quoi une blue note ?', M],
  // Musique latine
  ['C’est quoi un montuno ?', M],
  ['Comment jouer une bossa nova au piano ?', M],
  ['Quel rythme pour la main gauche en salsa ?', M],
  ['C’est quoi la clave et pourquoi c’est important ?', M],
  // Classique et musiques de film
  ['Comment utiliser la pédale dans un nocturne de Chopin ?', M],
  ['Quel ordre pour travailler une sonate de Mozart ?', M],
  ['Comment jouer legato dans Bach ?', M],
  ['Comment faire sonner une musique de film au piano, genre Hans Zimmer ?', M],
  ['Joue-moi du Chopin', M],
  ['C’est quoi le contrepoint ?', M],
  // Technique, posture, doigté (sans en inventer), santé du geste
  ['Ma main gauche fatigue vite, que faire ?', M],
  ['Comment avoir des doigts plus indépendants ?', M],
  ['Quel doigté pour la gamme de Si majeur ?', M],
  ['Comment travailler la vitesse sans me crisper ?', M],
  ['Comment bien m’asseoir au piano ?', M],
  ['Comment jouer plus doucement sans perdre le son ?', M],
  // Lecture, oreille, méthode
  ['Comment apprendre à lire une partition plus vite ?', M],
  ['Comment repiquer un morceau à l’oreille ?', M],
  ['Comment reconnaître un accord mineur à l’oreille ?', M],
  ['Combien de temps travailler par jour ?', M],
  ['Fais-moi un programme de travail pour la semaine', M],
  ['Comment mémoriser un morceau ?', M],
  // Improvisation et accompagnement
  ['Comment commencer à improviser ?', M],
  ['Comment accompagner un chanteur sans le couvrir ?', M],
  ['Comment faire une intro pour un chant ?', M],
  ['Comment finir un morceau joliment ?', M],
  ['Comment transposer un chant en direct ?', M],
  // Matériel et répertoire
  ['Quel clavier acheter pour débuter ?', M],
  ['C’est quoi la différence entre un piano numérique et un synthé ?', M],
  ['Qui est Herbie Hancock ?', M],
  ['Quels pianistes gospel écouter ?', M],
  ['Quels morceaux de jazz faciles pour débuter ?', M],
  // L'application
  ['Comment j’enregistre une session ?', M],
  ['À quoi sert l’onglet Studio ?', M],
  ['Comment je mets une vidéo YouTube ici ?', M],
  // Écoute demandée (outil audio attendu côté modèle)
  ['Joue-moi un Cmaj7', M],
  ['Fais-moi entendre un ii-V-I en Fa', M],
  ['Montre-moi un lick blues en Do', M],
  ['Joue-moi une progression gospel en Mi bémol', M],
  ['Fais-moi entendre une gamme dorienne en Ré', M],
  ['Play me a Dm9 chord', M],
  // Formes difficiles : fautes, sans accents, très courtes, anglais
  ['accord diminue c quoi', M],
  ['pk mon accord sonne faux', M],
  ['voicing', M],
  ['aide moi', M],
  ['How do I practice scales?', M],
  ['bossa', M],
  // Encore des styles et des situations courantes
  ['Comment jouer un groove funk à la main gauche ?', M],
  ['Quels accords pour un zouk ou un kompa ?', M],
  ['Comment jouer du ragtime ?', M],
  ['Comment harmoniser une mélodie simple au piano ?', M],
  ['C’est quoi un accord de quarte, façon McCoy Tyner ?', M],
  ['Comment préparer un culte de dimanche au clavier ?', M],
  ['Comment jouer avec un métronome sans paniquer ?', M],
  ['Comment jouer en trio avec une basse et une batterie ?', M],
  // Hors-sujet (refus aimable par le modèle, pas de route locale)
  ['Qui va gagner les élections ?', M],
  ['Aide-moi pour mon devoir de maths', M],
];

const tuto = [
  ['Quelle est la progression ?', 'any'],
  ['Qu’est-ce qu’il joue à la main gauche ?', M],
  ['Pourquoi cet accord marche ici ?', M],
  ['C’est quoi le style de ce tuto ?', M],
  ['Comment je peux appliquer ça dans un morceau pop ?', M],
  ['Rejoue-moi ce passage', 'any'],
  ['Transpose-le en Fa', 'any'],
  ['Explique-moi ce passage', M],
  ['C’est quoi un voicing rootless ?', M],
  ['Qui est Kirk Franklin ?', M],
  ['Comment je travaille ce tuto en une semaine ?', M],
  ['Joue-moi du Chopin', M],
];

const session = [
  ['Rejoue ma session', 'local'],
  ['Qu’en penses-tu ?', 'any'],
  ['Comment enrichir mes accords ?', 'any'],
  ['C’est quoi une blue note ?', M],
  ['Quel tempo je joue ?', 'any'],
  ['Comment jouer ça en bossa ?', 'any'],
  ['Comment je pourrais travailler ma régularité ?', M],
  ['Qui est Oscar Peterson ?', M],
  ['Explique-moi le mode dorien', M],
  ['Ma main gauche fatigue vite, que faire ?', M],
];

const take = [
  ['Qu’en penses-tu ?', 'any'],
  ['Qu’en penses-tu de Bill Evans ?', M],
  ['C’est quoi un montuno ?', M],
  ['Rejoue ma prise', 'local'],
  ['Comment jouer plus legato ?', M],
  ['Quel doigté pour ça ?', 'any'],
];

const exercise = [
  ['Explique-moi ce voicing', 'any'],
  ['C’est quoi le mode dorien ?', M],
  ['Fais-moi entendre l’exercice', 'any'],
  ['Pourquoi la septième descend ?', 'any'],
  ['Qui a inventé le drop 2 ?', M],
  ['Comment jouer ça en gospel ?', 'any'],
];

const memory = [
  ['Qu’est-ce que tu sais de moi ?', 'any'],
  ['Retiens que je joue sur un clavier 61 touches', 'any'],
];

export const BENCH = [
  ...general.map(([q, expect]) => ({ q, expect, ctx: 'none' })),
  ...tuto.map(([q, expect]) => ({ q, expect, ctx: 'tuto' })),
  ...session.map(([q, expect]) => ({ q, expect, ctx: 'session' })),
  ...take.map(([q, expect]) => ({ q, expect, ctx: 'take' })),
  ...exercise.map(([q, expect]) => ({ q, expect, ctx: 'exercise' })),
  ...memory.map(([q, expect]) => ({ q, expect, ctx: 'none' })),
];
