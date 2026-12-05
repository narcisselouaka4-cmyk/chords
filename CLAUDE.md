# Piano Jazz Chords — Guide de travail pour Claude

> Ce fichier est le contrat de travail entre l'utilisateur et Claude sur ce projet.
> Il fixe l'architecture, les conventions, les commandes et les pièges déjà connus.

## 0. Mémoire du projet — lire en premier

La mémoire persistante du projet est **un seul** coffre Obsidian, **hors du dépôt** *(depuis
le 14/10/2026, ADR-049 du coffre)* :

```
/home/visiteur/Documents/zic-vault/
```

C'est un dépôt Git à part (GitLab privé `narcisselouaka4-cmyk/zic-vault`). L'ancien vault
`/home/visiteur/.openclaw/workspace/apps/piano-jazz-chord/` est une archive : ne plus y écrire.
Une mémoire interne d'IA n'est qu'une copie ; en cas d'écart, le coffre fait foi.

**Avant toute tâche non triviale, lire `00_AGENT_START_HERE.md` dans ce coffre**,
puis `index.md`, `state/current-state.md`, `state/current-work.md`,
`state/next-actions.md`.

On y trouve : les invariants à ne pas casser (`contracts/`), les décisions
(`decisions/ADR-*`), les expériences déjà tentées et rejetées (`experiments/`),
les concepts musicaux partagés (`concepts/`), les sources brutes (`raw/`) et la
Definition of Done du module Analyse
(`features/analyse-definition-of-done.md`).

Le coffre doit être **mis à jour à chaque commit applicatif**, sans attendre une nouvelle
demande ni la fin de plusieurs sessions (consigne explicite de Narcisse du 26/10/2026).
Voir aussi `AGENTS.md` : note du module, SHA du code, `state/`, entrée datée en fin de
`log.md`, liens depuis les hubs et `index.md` ; `experiments/` ou `decisions/` si pertinent.
Commiter le coffre par chemins explicites. La publication distante suit la dernière
consigne explicite de Narcisse ; ne pas confondre commit local et push.

## Après chaque commit (obligatoire)

Le coffre Obsidian (`/home/visiteur/Documents/zic-vault`) est la mémoire du projet.
Pour chaque changement commité :

1. Lancer tests et build ; noter précisément ce qui n'a **pas** été vérifié (ex. « pas testé dans Electron »). Ne jamais dire « fait » sans preuve.
2. Commiter le code sur la branche de travail, par chemins explicites : jamais `git add -A` ni `git add .`, jamais caches, `apikeys` ni `.env`.
3. Si le coffre est accessible, y intégrer directement le changement : comportement, fichiers, SHA applicatif, vérifications, limites et prochaines actions ; actualiser `state/`, `log.md`, hubs et index.
4. Si le coffre est inaccessible, écrire `docs/vault-a-reporter/AAAA-MM-JJ-sujet.md` avec un frontmatter (`title`, `type`, `date`, `status`, `tags`), le SHA applicatif, les éléments ci-dessus, les décisions/expériences pertinentes et les questions restantes. La réponse signale explicitement que le report est en attente.
5. Commiter la documentation ; distinguer dans le bilan ce qui est intégré au coffre, ce qui reste à reporter et ce qui a réellement été publié. Respecter la dernière consigne de publication de Narcisse.

Une session qui retrouve accès au coffre intègre les notes en attente avec leurs SHA, puis
met à jour `state/`, `log.md` et `index.md` et commite le coffre. `scripts/sync-vault.sh`
dépose seulement les nouvelles notes dans `<coffre>/a-integrer/` sans rien écraser : cette
copie ne remplace pas leur classement ni leur intégration.

---

## 1. Vue d'ensemble

**Application** : Piano Jazz Chords — application desktop Electron + Vite + vanilla JS pour l'apprentissage interactif du jazz au piano.

**Stack**
- Electron 32 + Vite 5
- Vanilla JS (modules ES)
- Web Audio API + AudioWorklet (SoundTouch via `@soundtouchjs/audio-worklet`)
- Python backend local pour extraction audio, waveform, pitch-shift, Demucs
- Stockage utilisateur sous `~/PianoJazzChords/Studio/<trackId>/`

**Commandes essentielles**
```bash
npm run dev        # Vite + Electron en parallèle (dev)
npm run build      # Build de production dans ../dist
npm run test:chords
```

**Tests de régression**
```bash
node src/analyzer/test-regression-part1.js
node src/chord-engine/test-regression-part3.js
```

---

## 2. Architecture du Studio — Workflow en 4 étapes

Le module Studio suit **obligatoirement** un workflow de 4 étapes.

### Étape 0 : Arrivée sur l'onglet
- Aucun morceau sélectionné.
- L'écran affiche l'**accueil du Studio** (`.studio-empty-hero`) : ce que
  l'onglet sait faire, et deux actions — importer un fichier, ou reprendre un
  morceau déjà importé. *(changé le 02/10/2026 : auparavant, la liste
  « Morceaux importés » occupait seule le centre de l'écran en grand ; elle
  demandait de choisir avant d'avoir dit à quoi sert l'onglet.)*
- *(changé le 13/10/2026)* La barre du haut (« Musiques importées » / « Importer un fichier ») est
  retirée : elle doublonnait les deux boutons du milieu. « Reprendre un morceau importé » ouvre la
  **roue des morceaux** (`src/ui/components/track-wheel.{js,css}`, classe `.wheel-open` sur
  `#studio-tab`) : les titres en demi-cercle qu'on fait glisser (souris, molette, ↑ ↓), avec une
  recherche à côté, un déploiement en éventail à l'ouverture, et le morceau choisi à 3 h
  (Ouvrir / Renommer / Supprimer). Sans bouton d'import dans la roue. Une fois un morceau chargé,
  la liste redevient le panneau « Musiques importées » de gauche (autre animation).
- Vidéo, waveform, contrôles, stems sont masqués.

### Étape 1 : Ciblage
- L'utilisateur choisit un morceau dans la liste de gauche.
- Au centre : lecteur vidéo (ou fond musical audio) + **waveform globale**.
- En dessous : bouton **Play/Pause natif** + bouton **Confirmer la région**.
- L'utilisateur écoute le morceau et trace une région de **maximum 5 minutes** sur la waveform.
- L'interface avancée (transpose, stems) est masquée / inactive.
- Dès qu'une région est tracée, le curseur et la durée affichée se calent sur la région, pas sur le fichier entier.
- *(changé le 09/10/2026)* Un morceau de **5 minutes ou moins** n'a pas d'étape 1 à faire : dès
  la fin du chargement, la région devient le morceau entier et la séparation démarre seule
  (une tentative automatique par morceau et par séance ; en cas d'échec, l'étape 1 reste).
- Pendant le chargement et le traitement, les boutons de région (Confirmer, ↩, ↺) sont inactifs.
- Au lâcher d'un marqueur de région, la lecture s'y place : début de la région (ou région
  déplacée), 3 s avant la fin pour le marqueur de fin.
- « Revenir au début » (◀◀) ramène au début de la région dès qu'elle est tracée, et au début
  du morceau sinon.
- Une petite flèche ▼ au-dessus de la waveform (`#studio-handle-grip-start`) attrape le marqueur
  de début de région. Un double-clic sur la waveform ne réinitialise **plus** la région (↺ le fait).

### Étape 2 : Traitement
- Overlay plein écran avec loader, **limité à l'onglet Studio** (les onglets Analyse/Entraînement restent accessibles).
- La lecture est mise en pause automatiquement.
- Découpage de la région WAV (`getRegionTrimmedPath`) pour Demucs.
- Séparation des pistes avec Demucs, ou stems simulés si Demucs absent.
- La séparation est asynchrone ; l'utilisateur peut aller dans d'autres onglets.
- *(ajouté le 09/10/2026)* Sous la barre de progression, « Annuler et revenir à la sélection »
  arrête la séparation (Demucs est tué) et ramène à l'étape 1 avec la région tracée, à
  modifier puis reconfirmer.

### Étape 3 : Studio Pro
- Les pistes séparées sont chargées.
- Transposition ±12 demi-tons.
- Mute / Solo / Volume par stem en temps réel.
- La lecture reste synchronisée entre l'audio et la vidéo.

---

## 3. Architecture audio du Studio

### Principe fondamental

La lecture Studio est gérée par **un seul AudioContext principal** qui pilote tout :
- le fichier original sous forme d'**AudioBuffer décodé nativement** (Étape 1),
- les stems séparés sous forme d'**AudioBuffers décodés** (Étape 3),
- la vidéo (HTMLVideoElement) pour l'image,
- le curseur de progression,
- le pitch-shifting en temps réel.

**Aucun son natif** ne sort de l'élément `<video>` ou `<audio>`. La vidéo est muette ; elle est synchronisée manuellement sur le temps calculé par l'AudioContext pour rester en phase avec SoundTouch.

### Pourquoi des AudioBuffers natifs

Les éléments `<audio>` et les `MediaElementSourceNode` posent des problèmes spécifiques aux conteneurs MP4/M4A :
- freezes à 2 secondes,
- désynchronisation image/son,
- bruit sourd au démarrage.

En décodant systématiquement les fichiers WAV extraits en `AudioBuffer` via `AudioContext.decodeAudioData()`, on uniformise le comportement quel que soit le format d'origine (MP3, MP4, M4A, etc.).

### Composants clés

| Fichier | Rôle |
|---------|------|
| `src/ui/studio-tab.js` | Logique UI + orchestration du Studio, lecteur "master" bufferisé |
| `src/audio/stem-mixer.js` | Mixer multi-pistes (bass, drums, vocals, other, piano) basé sur AudioBuffers natifs |
| `src/audio/pitch-shifter.js` | Factory SoundTouch AudioWorklet |
| `src/audio/stem-separator.js` | Interface IPC avec Demucs |
| `electron/main.js` | IPCs extraction, séparation, waveform, pitch-shift |

### Règles impératives

1. **Un seul AudioContext** pour tout le Studio. Le `stem-mixer` reçoit le contexte partagé via `createStemMixer(audioCtx)`.
2. **La vidéo est muette.** Jamais de son natif depuis le `<video>`.
3. **Tous les fichiers audio passent par `decodeAudioData()`** avant d'être joués.
4. **Le pitch-shifting s'applique au graphe AudioContext**, pas à un fichier pré-rendu.
5. **Les stems sont chargés dès l'Étape 3** et conservés en mémoire pour mute/solo instantanés.
6. **Pas de mode hybride.** Le bouton "Écouter les pistes séparées" n'existe plus.

---

## 4. Synchronisation audio / vidéo

### Problème connu à éviter
La boucle `requestAnimationFrame` qui modifiait `video.playbackRate` causait un bégaiement autour de 20s-21s.

### Solution
- La vidéo est calée explicitement sur le temps de l'AudioContext / SoundTouch.
- On n'utilise **pas** `video.playbackRate` pour rattraper la dérive.
- *(09/10/2026)* Recalage par `currentTime` seulement au-delà de 0,12 s de dérive, jamais pendant
  un saut (`video.seeking`), au plus un toutes les 0,8 s : chaque recalage fige l'image.
- Le curseur et le HTMLVideoElement suivent le temps courant du premier stem actif (ou du mix master).

---

## 5. Pitch-shifter SoundTouch

### Contraintes
- Le tempo et le rate doivent rester verrouillés à `1.0`.
- Seul le `pitch` (ratio) change.
- La transposition doit pouvoir changer **en cours de lecture** sans coupure.
- Revenir à `0` demi-ton ne doit ni couper le son ni crasher.

### Bonnes pratiques
- Éviter de recréer le nœud SoundTouch à chaque changement : utiliser `setPitch()`.
- Nettoyer les buffers internes (`clear()` / `flush()`) seulement quand on change radicalement de source, pas à chaque pas de transposition.
- À transposition 0, ne pas bypasser brutalement le graphe si cela casse la lecture en cours.
- *(09/10/2026)* Étape 3 : **un seul** SoundTouch, sur le bus des pistes (pistes → volumes → bus),
  branché seulement si la transposition est non nulle ; à 0 le bus va droit à la sortie. Le
  rebranchement se fait au moment où les sources redémarrent (comme avant à chaque changement
  de transposition). Cinq SoundTouch (un par piste) dépassaient le budget temps réel → son
  haché. SoundTouch retarde le son de ~135 ms : `getCurrentTime()` du mixeur en tient compte.
- *(09/10/2026)* Une fois branché, SoundTouch le reste jusqu'au morceau suivant : changer de
  transposition n'est qu'un `setPitch()` en direct, sans relancer les pistes. À chaque relance
  (saut, Play), le mixeur prend un SoundTouch **neuf** (`createPitchShifterNow`) : la
  bibliothèque n'a pas de `clear()`, et l'ancien nœud rejouait ~0,13 s de l'ancienne position.
  Pendant ce délai de démarrage (`getWarmupRemaining()`), la vidéo attend sur la bonne image.
- Barre de lecture : pendant le glisser, seul l'affichage suit ; le saut se fait au lâcher.

---

## 6. Conventions de code

- **Langue des commentaires** : français.
- **Nommage** : camelCase, identifiants en anglais pour le code, UI en français.
- **Variables globales d'état Studio** dans `src/ui/studio-tab.js` (voir section 8).
- **Build** doit rester OK à chaque modification (`npm run build`).
- **Tests de régression** Partie 1 et Partie 3 ne doivent pas casser.

---

## 7. Pièges techniques mémorisés

### Audio
- `createMediaElementSource()` sur un élément `<audio>` détourne définitivement sa sortie native. **Ne plus utiliser cette API** : le Studio passe par `AudioBufferSourceNode` après `decodeAudioData()`.
- Les conteneurs MP4/M4A via `<audio>`/`MediaElementSource` provoquent des freezes à 2s, des lags d'image et un bruit sourd. La solution est le décodage natif en `AudioBuffer`.
- L'autoplay policy d'Electron nécessite une interaction utilisateur pour réveiller l'AudioContext.
- `crossOrigin='anonymous'` sur un blob URL est inutile et peut causer des blocages.
- **La Content Security Policy d'Electron bloque `fetch(blob:...)`** en `connect-src`. Pour charger un fichier audio dans `decodeAudioData()`, il faut impérativement passer par l'IPC `files:read-binary` et utiliser l'ArrayBuffer retourné. Ne jamais faire `fetch(blobUrl)` pour l'audio.

### UI
- Les overlays plein écran avec `pointer-events:none` peuvent quand même flouter et décourager l'utilisateur. Préférer un message flottant compact.
- Le bouton **Confirmer la région** doit être visible dès l'Étape 1, mais désactivé tant qu'aucune région n'est tracée.
- L'écran de chargement doit être `position: absolute` dans `.studio-tab` pour ne bloquer que l'onglet Studio, et la lecture doit être mise en pause automatiquement.
- **L'écran d'attente est un composant commun** : `src/ui/components/loader-chroma.{js,css}`.
  Poser `<div data-chroma-stage></div>` dans le markup ; `mountChromaStages()`
  (appelé une fois depuis `main.js`) le remplit. Ne pas réécrire de spinner.
- L'étape 0 du Studio repose sur une grille à deux rangées
  (`:root[data-skin] #studio-tab.stage-0 { grid-template-rows: auto minmax(0,1fr) }`) :
  le bloc de skin plus haut dans `studio.css` impose `minmax(0,1fr)` avec une
  spécificité supérieure, d'où le `:root[data-skin]` en préfixe.
- Pistes séparées repliées en rond : « Lecture » et « Export » quittent la colonne de droite et se
  rangent en une rangée collée au-dessus du lecteur, dans le même cadre (`#studio-controls-lecture` ;
  mêmes éléments, déplacés par `applyStemsCollapsed`) ; « Export » y devient un petit menu. La
  colonne centrale se recentre dans la page sans changer de largeur ; Atelier et Scène ont les
  mêmes colonnes (même largeur de vidéo). En mode enregistrement, la rangée est masquée.


### Pédagogie IA (lecture du tutoriel)
- *(14/10/2026)* Les notes du prof viennent de l'**image** (clavier dessiné, ou V2N) ET sont recoupées
  avec le **son** : `src/pedagogie/sound-reconcile.js` compare avec la transcription du piano au son
  (`transcribePiano`, lancée en parallèle de l'image) et corrige les octaves, comble les lacunes
  de l'image et les glissandos. Si le son ne recoupe pas l'image (< 30 %), rien n'est changé. Le
  rapport est dans `analysis.soundCheck` ; `notesSource` ne contient **pas** « son » (sinon
  `fromSound()` traiterait les notes comme issues du son).
- *(14/10/2026)* Clavier dessiné **sous les mains du prof** (« Next Level Worship ») : le détecteur
  (`keyboard-geometry.js`, stratégie « bande ») accepte un motif de noires cassé au milieu par les mains
  (`longestValidRun`) ; la peau n'est pas une touche allumée (`key-detection.js`) ; une blanche allumée
  seulement en haut est lue à hauteur des noires ; `keyboardPresence` + `presenceMin` (posé par
  `format-detector.js`) font lire *aucune* note quand le clavier n'est plus à l'écran (titre, prof seul,
  écran de fin).
- *(14/10/2026)* Métronome sous la vidéo (`components/metronome-menu.*`, `audio/metronome.js`) : tempo
  cherché dans le niveau sonore (`pedagogie/tempo-estimate.js`, IPC `pedagogie:loudness`), clics
  libres ou calés sur les temps de la vidéo (suit pause, saut, vitesse). Réglages par tutoriel
  (`localStorage`, clé `pjc.pedagogie.metronome`).
- *(14/10/2026)* Rendu **« éclair »** (`pedagogie/flash-notes.js`) : certains tutos n'allument une
  touche qu'à l'attaque (≈ 0,3 s). Détecté par `isFlashRendering` ; les notes sont alors tenues
  jusqu'au prochain changement d'harmonie (`holdFlashNotes`) et les accords sont groupés par
  harmonie (`flashSegments`), sinon chaque accord n'a que deux ou trois notes.
- *(14/10/2026)* Une blanche n'est lue « en haut » (hauteur des noires) que si aucune noire voisine
  n'est allumée : un repère vert large sur une noire allumait la blanche d'à côté (faux demi-tons).
- *(14/10/2026)* **Guide du tuto** (`pedagogie/tutorial-guide.js`, `buildTutorialGuide`) : les
  étapes (deux mains, main gauche seule, main droite seule, ligne du dessus, il parle), les parties
  (une par tonalité, même boucle en degrés), le **résultat final** (la boucle jouée d'un trait, ou
  rassemblée à partir des mains montrées séparément) et les **mouvements** relevés (passage,
  chromatisme, marche, modulation). `findMovements` ne répond qu'avec ce que le tuto montre (sinon
  « pas directement » + les chemins par ses accords). Le Copilote reçoit le guide (`guideLines`) et
  l'outil `play_final_result`. Titres et phrases des étapes en français : une demande à l'IA
  (`guide-summaries.js`), gardée dans la mémoire du tuto (`guideFr`).
- *(14/10/2026)* Sous la vidéo, la **barre du tuto** (`components/passage-timeline.{js,css}`) : les
  étapes en couleurs et la **région du Copilote** comme dans le Studio (tracer, déplacer, poignées,
  double-clic sur une étape). Plus de listes Début / Fin ni de frise « Accords relevés ». Le panneau
  de droite a deux onglets : **Guide** (`ui/pedagogie-guide.js`) et **Copilote**.

- *(05/12/2026)* **Tutos longs (jusqu'à 2 h)** : au-delà de 10 min, durée annoncée et choix « Tout analyser » /
  chapitres cochés (bande de cases sous la barre du tuto, `passage-timeline`) / plages manuelles (sans chapitres).
  Analyse par morceaux de 5 min avec 3 s de recouvrement (`tutorial-chunks.js`), d'abord le passage regardé ; chaque
  morceau gardé aussitôt ; reprise au premier morceau manquant ; Python en `nice -n 10`, une analyse lourde à la fois.
  Chapitres YouTube (`--write-info-json`) ou déduits (`tutorial-chapters.js`). Le Copilote reçoit le plan et les extraits
  utiles à la question, jamais tout. Les longs MP4 sont lus par plages d'octets via `pjc-tutorial://video/<uuid>`.
- *(05/12/2026)* Parole : langue détectée par Whisper (repli français sous 0,60), modèle chargé hors ligne s'il est en
  cache (la vérification Hugging Face bloquait l'analyse 18 min).

### Stems
- Demucs `htdemucs_6s` produit 6 stems ; la guitare est fusionnée dans `other` pour l'UI.
- Si Demucs n'est pas installé, on génère des stems simulés (bips) pour ne pas bloquer le workflow.

### Transport (Play / Pause / Stop)
- **Play reprend exactement là où la lecture était en pause**, clampé dans la région si une région existe.
- **Stop** remet à zéro (ou au début de la région si la région est confirmée).
- Le timing affiché se calibre sur la région dès qu'elle est tracée, pas seulement après confirmation.

---

## 8. Variables d'état importantes (`src/ui/studio-tab.js`)

```js
let transpose = 0;            // demi-tons
let regionStart = 0;          // secondes
let regionEnd = null;         // secondes
let regionConfirmed = false;  // passe true à l'Étape 2
let studioStage = 0;          // 0=accueil, 1=ciblage, 2=traitement, 3=pro
```

---

## 9. Workflow préféré avec l'utilisateur

**Mode auto / don't ask** sur les corrections du Studio.
L'utilisateur fournit le contexte et les objectifs, puis Claude applique directement.
On ne redemande validation que pour les choix architecturaux majeurs ou irréversibles.

---

## 10. Checklist manuelle Studio

À valider après chaque modification audio majeure :
1. Arriver dans l'onglet Studio sans track → l'accueil apparaît (disque, titre,
   deux actions, quatre repères, pas de barre en haut à gauche) ; « Reprendre un
   morceau importé » déploie la roue des morceaux (glisser, molette, recherche,
   Échap ou « Retour » pour revenir à l'accueil).
2. Cliquer un morceau de la liste le SÉLECTIONNE seulement ; « Charger ce morceau » (sur la carte
   sélectionnée) le charge → déploiement de l'interface (vidéo, waveform, contrôles).
3. Importer un MP3 → Étape 1 → Play → son sort.
4. Importer un MP4/M4A → image + son synchronisés, pas de freeze à 2s, pas de bruit sourd.
5. Pause à 24s → Play reprend exactement à 24s.
6. Tracer une région de droite à gauche puis de gauche à droite → comportement identique.
7. Le curseur et la durée affichée se calent sur la région dès qu'elle est tracée.
8. Confirmer → loader → séparation en arrière-plan → les onglets Analyse/Entraînement restent accessibles.
9. Étape 3 → Play → son sort ; Mute/Solo instantanés.
10. Étape 3 → transposer +2 en cours de lecture → son transposé, pas de coupure, pas de lag vidéo.
11. Revenir à 0 → pas de crash.
12. Build Vite OK + tests Partie 1 + Partie 3 OK.

---

## 11. Outils de design (hors dépôt)

Deux ensembles de skills Claude Code sont utilisés pour le travail d'interface.
Ils vivent dans `.claude/skills/`, **volontairement non versionné** (13 Mo
d'outils de développement). Pour les réinstaller :

```bash
git clone --depth 1 https://github.com/pbakaus/impeccable.git /tmp/impeccable \
  && cp -r /tmp/impeccable/.claude/skills/impeccable .claude/skills/
git clone --depth 1 https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git /tmp/uiux \
  && cp -r /tmp/uiux/.claude/skills/. .claude/skills/
```

- `impeccable` — refonte et polish d'interface, avec un détecteur mécanique
  d'anti-patterns : `.claude/skills/impeccable/scripts/impeccable detect --json <fichiers>`.
  Le lanceur télécharge un binaire autonome au premier appel (réseau requis).
- `ui-ux-pro-max` et ses satellites (`ui-styling`, `design`, `design-system`,
  `brand`, `slides`, `banner-design`).

Le serveur MCP **Magic UI** est déclaré dans `.mcp.json` (versionné). Il sert
des composants React/Tailwind : hors stack ici, donc peu utile pour ce projet
en vanilla JS — la maquette Astra reste l'autorité visuelle.
