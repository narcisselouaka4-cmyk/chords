# Exercices et navigation — retours du 24 novembre 2026

Travail non commité, sur `review/retrait-sous-onglets-loop`. Aucun accès à un fournisseur IA,
aucune donnée réelle utilisée. Les lancements passent exclusivement par `launchIsolatedApp`.

## Changements

- `src/main.js` : le suivi des étapes de démo est regroupé dans une frame ; les études
  n'énumèrent plus les choix de notes supérieures inutiles. La frise conserve ses éléments
  tant que les accords et la notation sont identiques, et déplace son repère.
- `src/main.js`, `src/practice-exercise.js` : préférences versionnées par clés `pjc-view-*`,
  stockage facultatif sous try/catch. Onglet principal, sous-vue, bibliothèque, recherche,
  catégorie, sélection, mode, étude, tonalité, étape, technique, variantes et filtres sont
  conservés. Les taux de lecture, interprétations et vues phrase/accords conservent leur
  stockage existant. La restauration régénère les cibles ; une étude disparue est ignorée.
- `src/ui/components/exercise-workspace.css` : la bibliothèque reste montée mais ne masque
  plus Copilot ni les autres vues. Le menu Batterie est déployé latéralement sur deux arcs,
  hors des colonnes défilantes ; seuls les styles du manifeste existant sont proposés.
  Flèches, Home/End, Entrée et Échap fonctionnent ; changer d'onglet ferme ce menu.
- `src/index.html` : lecteur identifié sous la tonalité et au-dessus de l'écoute.
  Les intitulés demandés sont alignés dans les contrôles et leurs infobulles.
- Les gestes contenant au moins trois classes de hauteur sont soumis au détecteur existant,
  avec `allowRootless: false`, uniquement en lecture. Les gestes non identifiés conservent
  leurs notes. Une octave ou une tierce ne devient pas artificiellement une triade.
  Les étoiles utilisent des paires opaques : contraste 10,29:1 en sombre et 7,80:1 en clair,
  avec contour inactif et étoile pleine active (captures inspectées dans les deux thèmes).
- Favoris : contour/plein et couleurs opaques. Contrastes texte/fond calculés : **10,29:1**
  en sombre et **7,80:1** en clair, indépendamment de l'accent choisi.

## Mesures de fluidité

Reproduction dans Electron isolé muet, 1920×1022 : même étude `latin-like-it-montuno-1`,
aperçu Bibliothèque puis Travailler puis Écouter la démo. Interception de
`AudioBufferSourceNode.start`, 12 secondes par chemin ; les écarts sont mesurés en ms
avec `performance.now`, sans modifier le lecteur ni l'audio.

Les 30 premiers intervalles d'attaques espacées de plus de 30 ms sont homologues entre
les deux chemins. Écart absolu entre Bibliothèque et Parcours :

| Version | Moyenne | Médiane | Maximum |
| --- | ---: | ---: | ---: |
| Avant | 13,36 ms | 9,75 ms | 87,50 ms |
| Après suivi différé | 2,76 ms | 1,15 ms | 19,60 ms |
| Après cache de frise | 2,33 ms | 0,75 ms | 7,60 ms |

Premier intervalle : 172,6 / 260,1 ms avant ; 177,6 / 181,9 ms après cache.
Le parcours complet déclenchait 97 sources sur cette fenêtre avant comme après.
Le rendu complet synchrone de la carte/frise dans `onStep` différait du chemin aperçu.
Il pouvait retarder les attaques voisines ; les deux chemins emploient le même lecteur.

Preuves brutes : `/tmp/spec6-before.json`, `/tmp/spec6-after.json`,
`/tmp/spec6-final.json`, `/tmp/spec6-measure-*.log`. Reproduction :
`node scripts/copilot-e2e/exercises-fluidity.mjs <identifiant-neuf>` après build.
Ce sont des mesures de déclenchement du synthétiseur, pas une capture de sortie audio,
ni une garantie sur toutes les études, machines ou sorties VST/MIDI.

## Tempo : conserver les valeurs, expliciter les unités

Les deux montunos I Like It Like That portent `score.tempo = 138`,
`performanceRate = 1.3`, `pulseBeats = 2`. La source temporelle encodée est donc à
138 noires/min ; le 1× de présentation actuel accélère de 30 %, à **179,4 noires/min**.
Le lecteur de batterie reçoit **89,7 blanches/min**, affichées arrondies à 90 BPM.
Le piano et la batterie partagent la position et l'origine temporelle du lecteur :
la batterie divise à la fois le tempo et la position par `pulseBeats`.
Le facteur 1,3 préexistait à cette tâche ; aucun tempo n'est modifié ici.

WAV réellement mesurés avec `wave` : salsa **5,287619 s / 8 temps**, contre 5,333333 s
théoriques à 90 BPM ; merengue **33,583923 s / 80 temps**, contre 33,566434 s à 143 BPM.
Ces styles déclarent `fitToBeats`, qui normalise le fichier entier sur le cycle déclaré.
Les différences brutes de longueur ne prouvent pas un décalage de lecture.
Le tempo du tutoriel n'a pas été remesuré à l'oreille : la comparaison s'appuie sur les
données source préexistantes et leurs tests de correspondance temporelle.

## Vérifications

- 189 suites existantes découvertes dans `src/**/test-*.js` et `src/*.test.js` :
  **187 réussies**. `src/ui/test-training-dom.js` reste l'exception connue.
  `src/practice-exercise.test.js` donne **561/562** : attente ancienne « C6 shell lu C6 ».
  Rejouée avec le module exact de HEAD copié temporairement, même échec 561/562 ;
  les copies temporaires ont été supprimées. Aucun changement du moteur d'accords.
- Nouveau `src/exercise-view-preferences.test.js` réussi : étude, ton, étape,
  disparition d'étude et préférence invalide. Suites latines ciblées réussies.
- `npm run test:chords` **98/98**, régressions 1 et 3, `npm run build`, `git diff --check` réussis.
- `scripts/copilot-e2e/exercises-navigation.mjs` : navigation Bibliothèque → Copilot →
  Exercices, Studio → Entraînement, arrêt puis relance du même profil isolé,
  recherche/sélection retrouvées. Un rechargement avec Studio actif restaure aussi Studio ;
  le compteur instrumenté des sources audio reste à zéro au démarrage.
  Captures sombre/clair 1920×1022 et 1280×800,
  lecteur, favoris inactifs/actifs et Batterie ouverte ; inspection visuelle effectuée.

Captures : `/tmp/spec6-library-dark-1920.png`, `/tmp/spec6-work-{dark,light}-{1920,1280}.png`,
`/tmp/spec6-favorite-{dark,light}-{1920,1280}.png`, `/tmp/spec6-drums-{dark,light}-{1920,1280}.png`.
Résultats : `/tmp/spec6-ui-results.json`, `/tmp/spec6-suites.json` ; journaux dans `/tmp/spec6-*.log`.

## Limites et suite

Pas d'écoute humaine : l'outil d'isolation coupe la sortie. Pas de clavier MIDI physique
ni de validation VST, aucun tutoriel téléchargé/relu, aucun changement Studio/Analyse,
Chordify, READING_REVISION ou moteur harmonique. La batterie reste volontairement
désactivée au lancement ; son style est restauré, sans son automatique.
Le coordinateur doit relire puis commiter, et reporter chaque commit au coffre avec
son SHA applicatif ; aucun commit ni push n'a été effectué par ce travail.
