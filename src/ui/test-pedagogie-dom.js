// [Claude] — 2026-09-05 — Test de contrat DOM pour Pédagogie IA.
// Exécutable avec : node src/ui/test-pedagogie-dom.js
//
// Même rôle que test-coach-dom.js : vérifier que le contrat entre index.html,
// main.js, pedagogie-tab.js, preload.cjs, electron/main.js et practice.css
// tient. C'est la classe de panne déjà vécue sur ce projet — un identifiant ou
// un import qui dérive d'un fichier à l'autre et éteint une partie de
// l'interface sans le dire.

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..', '..');
const readText = (p) => readFileSync(resolve(projectRoot, p), 'utf-8');

const html = readText('src/index.html');
const mainJs = readText('src/main.js');
const tabJs = readText('src/ui/pedagogie-tab.js');
const practiceCss = readText('src/ui/refonte/practice.css');
const preload = readText('electron/preload.cjs');
const electronMain = readText('electron/main.js');
const electronMainCode = stripComments(electronMain);

/** Retire les commentaires : un invariant porte sur le code, pas sur sa doc. */
function stripComments(source) {
  // Les commentaires de LIGNE sont retirés d'abord, et les blocs ensuite.
  // L'ordre inverse est un piège réel, rencontré ici : un commentaire de ligne
  // qui cite un chemin comme « src/pedagogie/* » contient la séquence
  // d'ouverture d'un bloc, et le motif de bloc avalait alors tout le fichier
  // jusqu'au prochain « */ » — faisant échouer des contrôles portant sur du
  // code parfaitement présent.
  return source
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
}
const tabCode = stripComments(tabJs);
const readingCode = stripComments(readText('src/pedagogie/tutorial-reading.js'));
const jobsCode = stripComments(readText('src/pedagogie/tutorial-jobs.js'));

let total = 0;
let passed = 0;
function check(name, condition, detail = '') {
  total++;
  if (condition) { passed++; console.log(`  ✓ ${name}`); }
  else { console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`); process.exitCode = 1; }
}

// ---------------------------------------------------------------------------
// 1. La pilule est réelle
// ---------------------------------------------------------------------------

// [Refonte Astra 12/09] — la pilule porte maintenant une icône SVG et son
// libellé dans un <span> : on la reconnaît par son data-view, pas par son texte brut.
const pill = html.match(/<button[^>]*data-view="pedagogie"[^>]*>[\s\S]*?<\/button>/)?.[0];
check('La pilule « Pédagogie IA » existe', !!pill);
if (pill) {
  check('La pilule porte data-view="pedagogie"', pill.includes('data-view="pedagogie"'), pill);
  check('La pilule n\'est plus désactivée', !pill.includes('disabled'), pill);
  check('La pilule n\'est plus un placeholder', !pill.includes('is-placeholder'), pill);
}
check('Plus aucune pilule d\'Entraînement n\'est un placeholder',
  !/practice-mode-btn is-placeholder/.test(html));

// ---------------------------------------------------------------------------
// 2. La vue sœur existe
// ---------------------------------------------------------------------------

check('La vue #practice-view-pedagogie existe', html.includes('id="practice-view-pedagogie"'));
check('La vue est cachée par défaut',
  /id="practice-view-pedagogie"[^>]*style="display: none;"/.test(html));

// ---------------------------------------------------------------------------
// 3. Contrat d'identifiants entre le JS et le HTML
// ---------------------------------------------------------------------------

const ids = [...tabJs.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]);
check('pedagogie-tab.js référence des identifiants', ids.length > 0);
// pedagogie-calibration-overlay et pedagogie-ready-toast (le message « prêt », posé sur
// <body>) sont créés dynamiquement, pas dans le HTML statique.
const missing = ids.filter((id) => !['pedagogie-calibration-overlay', 'pedagogie-ready-toast'].includes(id) && !html.includes(`id="${id}"`));
check('Tous les identifiants lus par pedagogie-tab.js existent dans index.html',
  missing.length === 0, missing.join(', '));

// ---------------------------------------------------------------------------
// 4. Bascule de vue et initialisation
// ---------------------------------------------------------------------------

check('main.js expose la vue dans ses références DOM',
  mainJs.includes("practiceViewPedagogie: document.getElementById('practice-view-pedagogie')"));
check('La table de vues contient pedagogie', /dedicatedViews\s*=\s*\{[^}]*pedagogie:/s.test(mainJs));
check('La table de vues contient toujours coach', /dedicatedViews\s*=\s*\{[^}]*coach:/s.test(mainJs));
check('La table de vues contient toujours Sessions MIDI',
  /dedicatedViews\s*=\s*\{[^}]*'midi-sessions':/s.test(mainJs));
check('main.js importe initPedagogieTab', mainJs.includes("from './ui/pedagogie-tab.js'"));
// [Régression 2026-09-06] — init() est blindé : l'appel est passé de
// `initPedagogieTab();` à `safeInit('initPedagogieTab', initPedagogieTab);`.
// Le câblage reste vérifié par la présence du nom dans l'appel.
check('main.js appelle initPedagogieTab()',
  /safeInit\(\s*'initPedagogieTab'\s*,\s*initPedagogieTab\s*\)|initPedagogieTab\(\)/.test(mainJs));

// ---------------------------------------------------------------------------
// 5. Chaîne IPC complète
// ---------------------------------------------------------------------------

check('Le handler IPC pedagogie:analyze-video existe',
  electronMain.includes("handleTutorial('pedagogie:analyze-video'"));
check('Le preload actif expose analyzeVideo',
  preload.includes("ipcRenderer.invoke('pedagogie:analyze-video'"));
check('Le contrôleur appelle bien cet IPC', readingCode.includes('pedagogie.analyzeVideo'));
check('L\'extraction d\'images réutilise ffmpeg, comme le remux Studio',
  /spawn\('ffmpeg'/.test(electronMain));
check('Les images sont lues en flux, jamais toutes gardées en mémoire',
  electronMain.includes('streamFrames'));
check('Le handler impose le plafond partagé de 2 heures (VideoTooLong)',
  electronMain.includes('VideoTooLong') && /duration\s*>\s*MAX_TUTORIAL_SECONDS/.test(electronMainCode)
  && readText('src/pedagogie/tutorial-duration.js').includes('MAX_TUTORIAL_SECONDS = 2 * 60 * 60'));
check('Le nombre d\'images de sondage scale avec la durée jusqu\'à un plafond',
  electronMain.includes('Math.min(60, Math.max(24, Math.ceil(duration / 30)))'));
check('Le contrôle de durée se fait avant collectFrames',
  /duration\s*>\s*MAX_TUTORIAL_SECONDS[\s\S]*?collectFrames/.test(electronMainCode));
check('La relecture fine longue est distribuée dans un budget borné',
  electronMain.includes('capBusyWindows(requestedWindows')
  && electronMain.includes('FINE_READING_BUDGET_SECONDS'));
const streamFramesCode = electronMainCode.match(/async function streamFrames[\s\S]*?\n  \}/)?.[0] || '';
check('Le flux vidéo réutilise un tampon d\'image au lieu de Buffer.concat',
  streamFramesCode.includes('Buffer.allocUnsafe(frameBytes)') && !streamFramesCode.includes('Buffer.concat'));
check('La transcription de la parole démarre après la lecture vidéo, pas en parallèle',
  /let transcriptionPromise = null;[\s\S]*?const transcription = \(\) =>/.test(readingCode)
  && !/const transcriptionPromise = runTranscription\(api, path\)/.test(readingCode)
  && readingCode.indexOf('await api.pedagogie.analyzeVideo') < readingCode.indexOf('await transcription()'));

// ---------------------------------------------------------------------------
// 6. Le repli audio réutilise le pipeline existant
// ---------------------------------------------------------------------------

check('Le repli audio passe par analyzer.processFile, pas par un second moteur',
  readingCode.includes('analyzer.processFile'));
check('Le repli audio demande le mode posthoc_discriminator',
  readingCode.includes('posthoc_discriminator'));
check('Le repli audio traduit les bornes par le module pur, pas à la main',
  readingCode.includes('normalizeAnalyzerChords'));
check('La traduction lit bien startTime/endTime, les noms du moteur',
  readText('src/pedagogie/audio-fallback.js').includes('c?.startTime')
  && readText('src/pedagogie/audio-fallback.js').includes('c?.endTime'));

// ---------------------------------------------------------------------------
// 6 bis. Transcription locale de la bande son (non affichée : alimente le Copilot)
// ---------------------------------------------------------------------------

const transcriber = readText('electron/transcriber.py');

check('Le handler IPC pedagogie:transcribe-video existe',
  electronMain.includes("handleTutorial('pedagogie:transcribe-video'"));
check('Le preload actif expose transcribeVideo',
  preload.includes("ipcRenderer.invoke('pedagogie:transcribe-video'"));
check('Le contrôleur appelle bien cet IPC', readingCode.includes('pedagogie.transcribeVideo'));

check('La transcription réutilise l\'extraction audio existante, pas une seconde',
  /extractTrackAudio\([^)]*wavPath/.test(electronMain));
check('La disponibilité de faster-whisper est vérifiée avant de lancer quoi que ce soit',
  electronMain.includes("'import faster_whisper'"));
check('Les trois indisponibilités sont distinguées par l\'IPC',
  electronMain.includes('return await transcribeTutorialAudio(')
  && ["'dependency-missing'", "'no-speech'", "'failed'"].every((reason) => readText('electron/tutorial-transcription.js').includes(reason)));
check('Le contrôleur traduit le retour par le module pur',
  readingCode.includes('normalizeTranscription') && readingCode.includes('alignNarration'));

check('Le script Python suit le contrat du dépôt : JSON sur stdout, journaux sur stderr',
  transcriber.includes('print(json.dumps(') && transcriber.includes('file=sys.stderr'));
check('La taille de modèle est une constante nommée, pas une valeur enfouie',
  /DEFAULT_MODEL\s*=\s*"/.test(transcriber));
check('Le garde-fou anti-hallucination est en place (VAD + seuil de silence)',
  transcriber.includes('vad_filter=True') && transcriber.includes('no_speech_prob'));
check('Aucun texte n\'est simulé quand la dépendance manque (contrairement aux stems Demucs)',
  !/simulated.*transcri|fake.*transcript/i.test(electronMain));

check('La transcription a son propre dossier de travail, pour ne pas purger celui de l\'analyse',
  electronMain.includes('createTranscribeDir'));

// [Claude] — 2026-10-03 — Plus de résumé automatique (Narcisse : « un résumé est trop
// court et manque d'explications ») : le Copilote, intégré à l'écran, explique à la demande.
check('Plus de résumé automatique : aucun appel à explainNarration depuis l\'écran',
  !tabCode.includes('explainNarration') && !tabCode.includes('maybeAutoSummarize'));
check('explainNarration suit le patron des autres appels IA (401/403 et 429 nommés)',
  readText('src/ai/ai-client.js').includes('fetchNarrationExplanation'));
check('Masterclass et Réharmonisation retirées : plus de generateMasterclass/generateReharmonization',
  !readText('src/ai/ai-client.js').includes('export async function generateMasterclass')
  && !readText('src/ai/ai-client.js').includes('export async function generateReharmonization'));

// ---------------------------------------------------------------------------
// 6 ter. Refonte Phase 1 — bibliothèque propre, vidéo principale, résumé Copilot
// ---------------------------------------------------------------------------

const tutorialLib = readText('src/pedagogie/tutorial-library.js');
const tutorialLibCode = stripComments(tutorialLib);

check('Le contrôleur n\'utilise PLUS le magasin Studio (studio-storage ni media-library)',
  !tabCode.includes('studio-storage') && !tabCode.includes('media-library'),
  'un import résiduel empêcherait l\'indépendance des bibliothèques');
check('La bibliothèque de tutoriels est un module à part, pas une modification du magasin',
  readText('src/recorder/studio-storage.js').includes('STUDIO_DIR_NAME')
  && !readText('src/recorder/studio-storage.js').includes('tutorial'));
check('La bibliothèque de tutoriels ne retient que des .mp4',
  tutorialLib.includes('.mp4') && /toLowerCase\(\)\.endsWith/.test(tutorialLib));
check('La bibliothèque liste le dossier par files.readDir, sans copie ni Track_ID',
  tutorialLibCode.includes('readDir') && !tutorialLibCode.includes('Track_'),
  'le code doit lister, pas copier au listing');
check('Le sélecteur de dossier existe côté IPC (openDirectory)',
  electronMain.includes("ipcMain.handle('pedagogie:select-tutorial-folder'")
  && /properties:\s*\['openDirectory'\]/.test(electronMain));
check('Le preload expose selectTutorialFolder',
  preload.includes("ipcRenderer.invoke('pedagogie:select-tutorial-folder'"));
check('L\'import copie dans le dossier configuré (readBinary/writeBinary), sans entrée Studio',
  tutorialLib.includes('readBinary') && tutorialLib.includes('writeBinary')
  && !tutorialLib.includes('importToLibrary'));

// La vidéo est la fenêtre principale de l'écran. L'attribut controls est
// positionné dynamiquement par renderVideo() : pas de controls avant la lecture
// (l'overlay d'aperçu remplace les contrôles natifs), controls activé ensuite.
check('Le lecteur vidéo principal existe dans le HTML',
  html.includes('id="pedagogie-video-player"') && /<video[^>]*id="pedagogie-video-player"/.test(html));
check('Les contrôles natifs sont remplacés par le transport commun',
  tabCode.includes('els.videoPlayer.controls = true')
  && !html.includes('id="pedagogie-transport"') && html.includes('controls playsinline'));
check('La vidéo est un SEUL élément natif avec le son (pas la paire muette + audio du Studio)',
  tabJs.includes("video/mp4") && !/video\.muted\s*=\s*true/.test(tabCode));
check('Le montage vidéo passe par files.readBinary (CSP : jamais fetch(blob))',
  tabCode.includes('readBinary') && !tabCode.includes('fetch('));
check('La vidéo est montée depuis un blob, comme dans le Studio',
  tabCode.includes('URL.createObjectURL'));
check('L\'URL blob est libérée avant chaque nouveau montage (pas de fuite)',
  tabCode.includes('URL.revokeObjectURL'));

// La carte « Ce que dit le professeur » a été retirée : la transcription
// alimente maintenant le Copilot IA, elle n'a plus sa propre carte.
check('La carte « Ce que dit le pianiste » est supprimée',
  !html.includes('id="pedagogie-narration-card"'));
check('Le badge « traduit automatiquement » est supprimé',
  !html.includes('id="pedagogie-translation-badge"'));
check('Le bouton « Approfondir avec l\'IA » est supprimé',
  !html.includes('id="pedagogie-explain-btn"'));
check('L\'ancien conteneur de transcription est supprimé',
  !html.includes('id="pedagogie-transcript"'));
check('Les styles de transcription ligne/ligne-time/badge sont supprimés',
  !practiceCss.includes('.pedagogie-line')
  && !practiceCss.includes('.pedagogie-line-time')
  && !practiceCss.includes('.pedagogie-translation-badge'));

// La vidéo est montée dès la sélection d'un tutoriel (aperçu de la première
// frame) ; l'overlay de lecture disparaît quand playbackStarted passe à true.
check('Un état distinct playbackStarted est introduit',
  tabCode.includes('let playbackStarted') && tabCode.includes('playbackStarted = true'));
check('La vidéo est montée dès la sélection d\'un tutoriel',
  /renderVideo\([^)]*\)[\s\S]*?if \(!selectedPath\)/.test(tabCode) && tabCode.includes('mountVideo(selectedPath)'));
// [Claude] — 2026-10-03 — Plus de bouton « Lire ce tutoriel » : la vidéo est prête dès que le
// tuto est analysé ; avant, l'écran d'attente la couvre.
check('Plus de bouton « Lire ce tutoriel » : la vidéo est prête une fois le tuto analysé',
  !html.includes('id="pedagogie-analyze-btn"') && !html.includes('id="pedagogie-video-overlay"')
  && /function applyReading\(job\) \{[^}]*playbackStarted = true;/.test(tabCode));
check('selectTrack() remet playbackStarted à false',
  /function selectTrack\(path\) \{[\s\S]*?resetTutorialView\(\);/.test(tabCode)
  && /function resetTutorialView\(\) \{[^}]*playbackStarted = false;/.test(tabCode));
check('Supprimer le tuto ouvert (ou changer de vue) ramène aux cartes, lecture remise à zéro',
  /async function removeTutorial\(tut\)[\s\S]*?closeTutorial\(\)/.test(tabCode) && /function closeTutorial\(\)[\s\S]*?resetTutorialView\(\)/.test(tabCode));
check('Le lecteur devient prêt à réception du relevé de son propre tutoriel',
  /const here = selectedPath === path;[\s\S]*?if \(here\) \{[\s\S]*?if \(state === 'ready' \|\| freshPart\) \{\s*applyReading\(result\);/.test(tabCode));

// [Claude] — 2026-10-03 — Le Copilote est INTÉGRÉ à Pédagogie IA (Narcisse : « pourquoi
// ne pas intégrer directement Copilot IA au sein de Pédagogie IA, plutôt que d'être
// redirigé vers un onglet séparé ? ») : sa conversation est déplacée dans le panneau.
const dockCode = readText('src/pedagogie/copilot-dock.js');
check('Le panneau du Copilote est dans l\'écran, à droite de la vidéo',
  html.includes('id="pedagogie-copilot-panel"') && html.includes('id="pedagogie-copilot-slot"')
  && html.indexOf('id="pedagogie-video-card"') < html.indexOf('id="pedagogie-copilot-panel"'));
check('La conversation du Copilote est déplacée (un seul moteur), puis remise dans son onglet',
  tabCode.includes('dockCopilot(') && tabCode.includes('undockCopilot()')
  && dockCode.includes("'copilot-chat-area'") && dockCode.includes('homeMarker.after('));
check('Le Copilote passe en mode tutoriel sur le tuto ouvert',
  tabCode.includes("'copilot-open-tutorial'"));
check('Plus de raccourci vers l\'onglet Copilote',
  !html.includes('id="pedagogie-copilot-shortcut"') && !/detail:\s*\{\s*view:\s*['"]copilot['"]/.test(tabCode));
check('Les styles du Copilote valent aussi dans le panneau (même spécificité)',
  practiceCss.includes(':is(#practice-view-copilot, #pedagogie-copilot-panel) .copilot-input')
  && readText('src/ui/refonte/astra-bridge.css').includes(':is(#practice-view-copilot, #pedagogie-copilot-panel) .copilot-example-text'));
check('Le Copilote reçoit le moment ; son en-tête garde une description en lecture seule',
  tabCode.includes('momentContext(') && html.includes('id="pedagogie-moment-range"') && !html.includes('id="pedagogie-moment-length"'));
check('Écrire au Copilote n\'interrompt pas la vidéo (07/12) ; un moment cité place la vidéo',
  !tabCode.includes("'copilot-input') pauseVideo()") && tabCode.includes("'pedagogie-seek'")
  && readText('src/pedagogie/copilot-tab.js').includes("'pedagogie-seek'"));

// Plus de question « Tutoriel ou Cover ? » ni de résumé du cours (choix de Narcisse).
// Le balisage de la vue seule, sans ses commentaires.
const pedagogieView = html.slice(html.indexOf('id="practice-view-pedagogie"'), html.indexOf('id="practice-view-copilot"'))
  .replace(/<!--[\s\S]*?-->/g, '');
check('Plus de question « Tutoriel ou Cover ? »',
  !pedagogieView.includes('pedagogie-category-card') && !tabCode.includes('categoryPickerOpen') && !pedagogieView.includes('🎓'));
check('Plus de carte « Résumé du cours »',
  !pedagogieView.includes('pedagogie-copilot-summary-text') && !pedagogieView.includes('Résumé du cours') && !tabCode.includes('Génération du résumé'));
check('Plus de fiches du glossaire à l\'écran',
  !html.includes('id="pedagogie-glossary"'));
check('Les détails techniques (V2N, pip, git lfs) sont repliés, le message reste en clair',
  tabCode.includes("'Détails techniques'") && readingCode.includes('note(readingStatus(technical'));

const audioOnlyJs = readText('src/pedagogie/video-analysis.js');
check('Le panneau notes ne répète plus le badge de provenance (explainUnrecognised retiré du rendu notes)',
  !readText('src/pedagogie/video-analysis.js').includes('kind: \'format\'')
  && !readText('src/pedagogie/video-analysis.js').includes('kind: \'source\''));
check('buildNotes garde ce qui n\'est dit nulle part ailleurs (octave, tierces, non résolus, glossaire)',
  audioOnlyJs.includes('anchorIsHeuristic') && audioOnlyJs.includes('thirdless')
  && audioOnlyJs.includes('unresolved') && audioOnlyJs.includes('missingConcepts'));
// [Refonte Astra 12/09] — Le panneau « Ce que l'application ne garantit pas »
// a été retiré de l'écran sur demande de Narcisse (un seul onglet conservé,
// « Résumé du cours »). L'assertion vérifie désormais son ABSENCE, DOM et JS.
check('Le panneau notes a bien été retiré, markup et JS',
  !html.includes('id="pedagogie-notes-card"') && !tabCode.includes('els.notesCard'));
// [Claude] — 2026-10-13 — Pédagogie IA a sa PROPRE bibliothèque : plus de dossier à choisir.
check('La bibliothèque intégrée n’exige pas de choisir un dossier',
  !html.includes('pedagogie-home-folder-btn') && !tabCode.includes('Choisir le dossier des tutoriels') && !tabCode.includes('chooseFolder'));
check('Un ancien dossier inaccessible propose une nouvelle sélection native, pas une autorisation automatique',
  tabCode.includes('if (legacyProblem)') && tabCode.includes('Retrouver le dossier')
  && tabCode.includes('async function locateLegacyFolder()') && tabCode.includes('pedagogie?.selectTutorialFolder')
  && preload.includes("ipcRenderer.invoke('files:directory-status', dirPath)")
  && electronMain.includes("ipcMain.handle('files:directory-status'"));
check('Les vidéos importées sont copiées dans la bibliothèque de l\'application (Pedagogie/bibliotheque)',
  tabCode.includes('libraryFolder') && readText('src/pedagogie/tutorial-library.js').includes("LIBRARY_SUBDIR = 'Pedagogie/bibliotheque'"));
check('La galerie a une seule entrée Ajouter, en dernière carte',
  tabCode.includes('els.importBtn.hidden = !hasTutorial') && !html.includes('pedagogie-home-import-btn')
  && html.includes('id="pedagogie-gallery-add-btn"') && tabCode.includes('bindGalleryAddMenu(galleryAddBtn')
  && tabCode.includes("els.homeGrid.insertBefore(buildCard(tut), els.galleryAdd)"));
check('Les cartes proposent un retrait de la galerie distinct de leur ouverture',
  tabCode.includes("className: 'tr-icon-button pedago-card-remove'")
  && tabCode.includes('onClick: () => removeFromGallery(tut, item)')
  && /id="pedagogie-gallery-undo"[\s\S]*?Retiré de la liste[\s\S]*?Annuler/.test(html));
check('Le titre du tutoriel a quitté la sous-navigation', !html.includes('id="pedagogie-title"'));
check('L\'ancien dossier se reprend d\'un clic dans la bibliothèque (importLegacy)',
  html.includes('id="pedagogie-legacy-hint"') && tabCode.includes('async function importLegacy()') && tabCode.includes('Reprendre mes'));
check('translateNarrationSegments n\'est plus importée dans pedagogie-tab.js',
  !tabCode.includes('translateNarrationSegments'));
check('maybeTranslate n\'existe plus dans pedagogie-tab.js',
  !tabCode.includes('maybeTranslate'));
check('La traduction automatique n\'est plus tentée ici',
  !tabCode.includes('translationFailed') && !tabCode.includes('translated ='));
check('Aucune explication automatique de la parole : le Copilote explique à la demande',
  !tabCode.includes('maybeAutoSummarize'));

// ---------------------------------------------------------------------------
// 7. Garde-fous du projet
// ---------------------------------------------------------------------------

check('Le contrôleur ne redessine pas le clavier virtuel',
  !tabCode.includes('keyboard-svg') && !tabCode.includes('virtual-keyboard')
  && !tabCode.includes('hero-mini-kb'));
check('Le contrôleur ne touche pas au chantier Coach',
  !tabCode.includes('coach-tab.js') && !tabCode.includes('/coach/'));
check('Aucune décision musicale dans le contrôleur : pas d\'appel direct au moteur d\'accords',
  !tabCode.includes('detectChord'));
check('Le nommage passe par le moteur d\'accords existant, pas par un second',
  readText('src/pedagogie/chord-labeling.js').includes("from '../chord-engine/index.js'"));
check('Le faux ami chord-engine/pedagogy.js n\'est pas réutilisé par erreur',
  !tabCode.includes('chord-engine/pedagogy'));

// ---------------------------------------------------------------------------
// 8. Les deux skins
// ---------------------------------------------------------------------------

const g = (practiceCss.match(/:root\[data-skin='global'\] #practice-view-pedagogie/g) || []).length;
const v = (practiceCss.match(/:root\[data-skin='v2'\] #practice-view-pedagogie/g) || []).length;
check('practice.css habille la vue en skin Global', g > 20, `${g} règles`);
check('practice.css habille la vue en skin v2', v > 20, `${v} règles`);
for (const sel of ['.pedagogie-layout', '.pedagogie-card', '.pedagogie-chip', '.pedagogie-track-row',
  '.pedagogie-secondary-btn']) {
  check(`« ${sel} » est stylé dans les deux skins`,
    practiceCss.includes(`:root[data-skin='global'] #practice-view-pedagogie ${sel}`)
    && practiceCss.includes(`:root[data-skin='v2'] #practice-view-pedagogie ${sel}`));
}

// ---------------------------------------------------------------------------
// 9. Honnêteté de l'affichage
// ---------------------------------------------------------------------------

// 27/11 : Narcisse ne veut plus de « Lu à l'image + son » sur la vidéo (fait en amont) ; menu natif vidé.
check('La provenance du relevé n\'est plus affichée sur la vidéo ; menu « ⋮ » natif sans téléchargement ni plein écran',
  tabCode.includes("els.format.style.display = 'none';\n  if (!analysis) return;")
  && /id="pedagogie-video-player"[^>]*controlslist="nodownload nofullscreen noremoteplayback noplaybackrate"[^>]*disablepictureinpicture/.test(html));
// [Claude] — 2026-09-25 — « Calibrer le clavier » revient (retiré à la refonte
// Astra), mais caché tant qu'il ne sert à rien : V2N ne lit un vrai clavier filmé
// qu'après les 4 coins. Il n'apparaît que si V2N est prêt sur cette machine.
check('« Calibrer le clavier » : caché par défaut, montré seulement si V2N peut lire l\'image',
  /id="pedagogie-calibrate-btn"[^>]*hidden|hidden[^>]*id="pedagogie-calibrate-btn"/.test(html)
    && /calibrateBtn\.hidden = !\(v2nState\?\.available/.test(tabCode)
    && !html.includes('id="pedagogie-calibrate-v2n-btn"'));

// ---------------------------------------------------------------------------
// 10. [Claude] — 2026-10-03 — Lot 5 : mémoire des tutos et accueil en cartes
// ---------------------------------------------------------------------------

const pedagoCss = readText('src/ui/refonte/astra-pedagogie.css');
check('Le relevé est gardé après une lecture réussie, et rouvert sans relire la vidéo',
  jobsCode.includes('createTutorialMemory') && jobsCode.includes('await memory?.saveAnalysis({ ...result')
  && /await loadReading[\s\S]*?ready\(entry, resultFromMemory\(saved\), saved.savedAt, true\);/.test(jobsCode));
check('Un tuto déjà analysé s\'ouvre sans nouvelle analyse ; « Refaire l\'analyse » relit tout',
  /if \(!isTooLong\(path\)\) analyzeSelected\(false\);/.test(tabCode)
  && /function analyzeSelected\(force = true, ranges = null\)[\s\S]*?enqueueTutorial\(\{ path, force, startAt, ranges \}\)/.test(tabCode)
  && /entry.force \? null : await loadReading\(/.test(jobsCode)
  && /id="pedagogie-redo-btn"[^>]*hidden[^>]*>Refaire l'analyse</.test(html) && /redoBtn\?\.addEventListener\('click', \(\) => \{ analyzeSelected\(\); \}\)/.test(tabCode));
check('Accueil en cartes : vignette, durée, « Déjà lu »',
  html.includes('id="pedagogie-home-grid"') && tabCode.includes("className: 'pedago-card-thumb'") && tabCode.includes('cardDuration(card.duration)')
  && tabCode.includes('`Prêt · analysé le ${day}`') && pedagoCss.includes('#practice-view-pedagogie .pedago-card {'));
check('Vignette : même ffmpeg et même sonde que la lecture des images (IPC pedagogie:thumbnail)',
  electronMain.includes("ipcMain.handle('pedagogie:thumbnail'") && /probeVideoDimensions\(filePath\)[\s\S]{0,400}resolveFfmpeg\(\)[\s\S]{0,600}thumbnailArgs\(filePath, at, width\)/.test(electronMainCode)
  && preload.includes("ipcRenderer.invoke('pedagogie:thumbnail'") && tabCode.includes('api.thumbnail(tut.path'));
check('Sans ffmpeg : la vignette est prise sur la vidéo pendant la lecture',
  /addEventListener\('timeupdate', captureThumbnailFromPlayer\)/.test(tabCode) && tabCode.includes("toDataURL('image/jpeg'"));
check('Une carte dit « Analyse en cours… » quand on est revenu aux cartes pendant une analyse',
  tabCode.includes("reading: 'Analyse en cours…'") && /refreshCard\(path\);/.test(tabCode));

// ---------------------------------------------------------------------------
// 10 ter. [Claude] — 2026-10-03 — Analyse à l'import, Copilote fermé tant que ce n'est pas
// prêt (Narcisse : « un temps de chargement, comme dans l'onglet Analyse et l'onglet Studio »)
// ---------------------------------------------------------------------------
check('Écran d\'attente de l\'analyse : la scène commune, l\'étape, le temps écoulé, « tu peux aller ailleurs »',
  /id="pedagogie-reading"[^>]*hidden[\s\S]*?<div data-chroma-stage><\/div>[\s\S]*?id="pedagogie-reading-step"[\s\S]*?id="pedagogie-reading-elapsed"/.test(html)
  && tabCode.includes('Tu peux aller dans les autres onglets') && /readingTicker = !finished && isReadingHere\(\) \? setInterval\(renderReading, 1000\)/.test(tabCode));
check('Le Copilote s\'ouvre dès qu\'un relevé est utilisable',
  /const ready = Boolean\(selectedPath && analysis\);/.test(tabCode) && /if \(viewActive && ready && els\.copilotSlot\)/.test(tabCode));
check('Importer : contrôle du plafond avant la copie et choix du périmètre pour un tuto long',
  /api\.pedagogie\.thumbnail\(filePath, \{ width: 360 \}\)/.test(tabCode)
  && /duration > MAX_TUTORIAL_SECONDS[\s\S]{0,300}TUTORIAL_LIMIT_MESSAGE/.test(tabCode) && /importNotice\(''\);\s*selectTrack\(path\);/.test(tabCode)
  && html.includes('id="pedagogie-analysis-estimate"') && html.includes('Tout analyser') && html.includes('Choisir une partie'));
check('Prêt : un message ouvre le tuto quand il n’est pas déjà visible dans la vue ou la galerie',
  tabCode.includes('if (!job.cached && !(isViewVisible() && (here || !selectedPath))) showReadyToast(path);')
  && tabCode.includes("id: 'pedagogie-ready-toast'")
  && /function openTutorialAnywhere\(path[,)]/.test(tabCode));
check('Un tuto trop long, ou une analyse qui n\'aboutit pas, est dit (et « Relancer l\'analyse »)',
  tabCode.includes("title = 'Tutoriel trop long'") && tabCode.includes("title = 'L\\'analyse n\\'a pas abouti'")
  && /els\.readingRetry\?\.addEventListener\('click', \(\) => \{ analyzeSelected\(\); \}\)/.test(tabCode));

// ---------------------------------------------------------------------------
// 10 bis. [Claude] — 2026-10-03 — Retour aux cartes (Narcisse : « une fois qu'on a choisi
// un tutoriel, on n'a pas d'option qui permette d'en changer »)
// ---------------------------------------------------------------------------
check('Une seule entrée Tutoriels dans la sous-navigation, plus de bande ni retour aux cartes',
  !html.includes('id="pedagogie-back-btn"')
  && html.indexOf('id="pedagogie-library-btn"') < html.indexOf('id="practice-body"')
  && /id="pedagogie-library-btn" data-astra-open="pedagogie-library-drawer"/.test(html)
  && html.includes('<span>Tutoriels</span>') && tabCode.includes('`Tutoriels, ${tutorials.length}`')
  && !/<div class="tr-view-heading">/.test(html.slice(html.indexOf('id="practice-view-pedagogie"'), html.indexOf('id="pedagogie-home"'))));
check('Le tiroir « Bibliothèque » (recherche, filtre, renommer, supprimer) remplace le dossier ; pas de liste « Mes tutoriels »',
  html.includes('id="pedagogie-library-drawer"') && html.includes('id="pedagogie-library-list"') && html.includes('data-astra-open="pedagogie-library-drawer"')
  && !html.includes('pedagogie-track-list') && !tabCode.includes('els.trackList')
  && tabCode.includes('function renderLibraryDrawer()') && tabCode.includes('function startRename(') && tabCode.includes('async function removeTutorial('));
check('Le titre et le sous-titre de Pédagogie IA sont retirés',
  !/id="practice-view-pedagogie"[\s\S]{0,400}<h1>/.test(html) && !html.includes('La vidéo du pianiste, et le Copilote pour comprendre et appliquer'));
check('Retour aux cartes : vidéo arrêtée, plus de tuto ouvert, le Copilote quitte le mode tuto',
  /function closeTutorial\(\) \{[\s\S]*?pauseVideo\(\);[\s\S]*?selectedPath = null;[\s\S]*?destroyVideo\(\);[\s\S]*?new CustomEvent\('pedagogie-selection-change', \{ detail: \{ path: null \} \}\)/.test(tabCode));
check('Un relevé est un travail à part : il continue après le retour aux cartes et reste gardé sous son tuto',
  tabCode.includes('subscribe(onTutorialJob)') && tabCode.includes('pendingJobForPath(path)')
  && !/function closeTutorial\(\) \{[^}]*cancel\(/.test(tabCode)
  && /const entry = pending.shift\(\);[\s\S]*?await run\(entry, inputs\);/.test(jobsCode));
// [Claude] — 2026-11-13 — Le sélecteur « Style » a été retiré le 04/11/2026 (b717592, coffre :
// interpretations-multiples-et-lecteur-sobre) : la demande part toujours en « auto », et le style
// vient de ce que dit le pianiste. L'ancien contrôle exigeait encore la liste dans la page.
check('Plus de sélecteur « Style » : la demande part en « auto », le style vient de ce que dit le pianiste',
  !html.includes('id="copilot-style-select"') && !html.includes('class="copilot-style"')
  && /const copilotStyleId = 'auto';\s*const res = await sendCopilotMessage\(\{[^}]*copilotStyleId[^}]*\}\);/.test(stripComments(readText('src/pedagogie/copilot-tab.js')))
  && /const styledProgression\s*=\s*\(call,\s*askedText\)\s*=>/.test(stripComments(readText('src/pedagogie/copilot-client.js')))
  // La ligne de la case : « Qu'en penses-tu ? », la dictée, puis le bouton d'envoi.
  && /<div class="tr-composer-tools">[\s\S]*?id="copilot-review-btn"[\s\S]*?id="copilot-mic-btn"[\s\S]*?<button class="copilot-send-btn"/.test(html));


// ---------------------------------------------------------------------------
// 11. [Claude] — 2026-10-03 — Lot 6 : outils de travail
// ---------------------------------------------------------------------------

const copilotTabCode = stripComments(readText('src/pedagogie/copilot-tab.js'));
// [Claude] — 2026-10-04 — De 0,25× à 2× (Narcisse : « une plus large plage de choix »).
check('Vitesse de la vidéo, de 0,25× à 2× : playbackRate du lecteur, hauteur du son gardée',
  /speed = clampSpeed\(value, 1\);/.test(tabCode) && !/SPEEDS/.test(tabCode)
  && /video\.preservesPitch = true;[\s\S]{0,80}video\.playbackRate = speed/.test(tabCode)
  && html.includes('id="pedagogie-speed"'));
// [Claude] — 2026-10-03 — Lot 4 : la boucle A-B est devenue « Boucler » sur la barre du passage.
check('« Boucler » : la vidéo tourne sur le passage choisi, un saut voulu hors du passage n\'est pas ramené',
  /wasInside && \(t >= passage\.end \|\| video\.ended\) && t - lastLoopTime < 1\.5/.test(tabCode)
  && /if \(!looping \|\| !passage \|\| !video\)/.test(tabCode) && !html.includes('id="pedagogie-loop"'));
check('Sous un exemple du Copilote : « Ajouter à Ma grille » et « Ajouter aux Favoris », reçus par Exercices (main.js)',
  copilotTabCode.includes("new CustomEvent('exercise-save-grid'") && copilotTabCode.includes("new CustomEvent('exercise-add-favorites'")
  && mainJs.includes("document.addEventListener('exercise-save-grid'") && mainJs.includes("document.addEventListener('exercise-add-favorites'")
  && mainJs.includes("document.addEventListener('exercise-open-grid'"));

// ---------------------------------------------------------------------------
// 12. [Claude] — 2026-10-03 — Ne rejouer que ce que le prof joue (vidéo de Narcisse : sa voix
// transcrite comme un piano, rejouée en « vrille » ; Amazing Grace : rejeu sans pédale)
// ---------------------------------------------------------------------------
check('Le Copilote reçoit les notes JOUÉES (sans celles de sa voix), et les moments joue / parle',
  /const view = teacherView\(\);/.test(tabCode) && /const noteEvents = view\.played;/.test(tabCode)
  && /activity: view\.spans,/.test(tabCode) && /chordsWhilePlaying\(allChords, view\.spans\)/.test(tabCode));
check('Sa pédale, entendue au son, est gardée avec le relevé et passée au Copilote',
  /built\.pedals = \(piano\.pedals \|\| \[\]\)/.test(readingCode) && /pedals: measuredTutorialPedals\(analysis\)/.test(tabCode));

// ---------------------------------------------------------------------------
// 13. [Claude] — 2026-10-03 — La plage du Copilote, choisie sans rien taper, 10 min au plus ; la
// frise repliée (Narcisse : « une minute, c'est trop court », « des champs présélectionnés
// (heures, minutes de 0 à 59) », « autant garder [les étiquettes] repliées par défaut »)
// ---------------------------------------------------------------------------
check('Le Copilote parle de la plage choisie (sinon des 30 dernières secondes)',
  /passageWindow\(video\?\.currentTime, \{ length: FOLLOW_SECONDS, fixed: passage, duration: video\?\.duration \}\)/.test(tabCode)
  && /length: FOLLOW_SECONDS,\s*fixed: passage,/.test(tabCode));
check('Plus de liste 10 / 20 / 30 / 60 s ni de boucle A-B à part',
  !tabCode.includes('passageSeconds') && !tabCode.includes('els.momentLength') && !tabCode.includes('els.loop ')
  && !tabCode.includes('fromLoop'));

// ---------------------------------------------------------------------------
// 14. [Claude] — 2026-10-03 — La barre de lecture des exemples du Copilote (Narcisse : « revenir
// en arrière manuellement quand le copilote joue, un peu comme sur un lecteur »)
// ---------------------------------------------------------------------------
const playerCode = stripComments(readText('src/exercise-demo-player.js'));
const bridgeCss = readText('src/ui/refonte/astra-bridge.css');
check('Le lecteur sait faire pause, reprendre, aller à un instant ; la reprise remet la pédale et les notes tenues',
  /return \{\s*play,\s*stop,\s*pause,\s*resume,\s*seek,\s*(?:setPedal,\s*)?(?:setRate,\s*)?position,/.test(playerCode)
  && /if \(sustain\) fire\(\{ type: 'sustain', value: true \}\);/.test(playerCode) && /send\('noteOn', note, d\.velocity\);/.test(playerCode));
check('main.js : commandes de la carte (pause, reprise, −5 s, aller à) et position envoyée toutes les 250 ms',
  mainJs.includes("document.addEventListener('copilot-example-control'") && /exampleTicker = setInterval\(sendExampleProgress, 250\);/.test(mainJs)
  && mainJs.includes("new CustomEvent('copilot-example-progress'") && /else if \(action === 'back'\) demoPlayer\.seek\(demoPlayer\.position\(\) - /.test(mainJs));
check('La carte : Pause / Reprendre, « ⟲ 5 s », curseur, moments où le pianiste parle, phrase pendant sa pause',
  copilotTabCode.includes("'data-action': 'toggle'") && copilotTabCode.includes("'data-action': 'back'")
  && copilotTabCode.includes("className: 'copilot-transport-range'") && /markerSpans\(example, duration\)/.test(copilotTabCode)
  && /markerNote\(markerAt\(example, position, \{ after: 2\.5 \}\)\)/.test(copilotTabCode)
  && copilotTabCode.includes("document.addEventListener('copilot-example-progress'"));
check('« Voir dans la vidéo » : l\'exemple se met en pause, la vidéo va à l\'instant correspondant',
  copilotTabCode.includes("text: 'Voir dans la vidéo'") && /videoTimeAt\(example, exampleProgress\?\.id === id \? exampleProgress\.position : 0\)/.test(copilotTabCode)
  && /if \(!examplePaused\) control\('pause'\);/.test(copilotTabCode));
check('La barre n\'est montrée que sous l\'exemple qui joue, et ses styles valent dans les deux vues',
  /if \(transport && !playing && !transport\.hidden\)/.test(copilotTabCode)
  && bridgeCss.includes(':is(#practice-view-copilot, #pedagogie-copilot-panel) .copilot-example-transport {')
  && bridgeCss.includes('.copilot-transport-range::-webkit-slider-thumb'));

// ---------------------------------------------------------------------------
// 15. [Claude] — 2026-10-03 — Agrandir le Copilote (Narcisse : « la fenêtre est trop petite […]
// si on l'agrandit, la fenêtre vidéo sera forcément impactée […] il faut trouver un moyen »)
// ---------------------------------------------------------------------------
check('Une poignée entre la vidéo et le Copilote (séparateur réglable au clavier)',
  /class="pedago-stage"[\s\S]*?<div class="pedago-resizer" id="pedagogie-resizer" role="separator" aria-orientation="vertical"[\s\S]*?tabindex="0"[\s\S]*?<aside class="pedago-copilot" id="pedagogie-copilot-panel"/.test(html));
check('La grille partage la largeur : la vidéo prend le reste, le Copilote sa part (300 px au moins, la vidéo 380 px)',
  pedagoCss.includes('grid-template-columns: minmax(0, 1fr) 16px clamp(300px, var(--pedago-copilot-share, 38%), calc(100% - 396px));')
  && /els\.split\?\.style\.setProperty\('--pedago-copilot-share'/.test(tabCode));
check('Tirer la poignée, les flèches, Entrée, le double-clic',
  /handle\.setPointerCapture\(e\.pointerId\)/.test(tabCode) && /setCopilotShare\(shareAt\(e\.clientX, els\.split\.getBoundingClientRect\(\)\), \{ save: false \}\)/.test(tabCode)
  && /handle\.addEventListener\('dblclick', \(\) => setCopilotShare\(DEFAULT_SHARE\)\)/.test(tabCode) && /shareForKey\(copilotShare, e\.key\)/.test(tabCode));
check('Le bouton « Agrandir » / « Réduire » dans l\'en-tête du Copilote, la largeur retenue',
  /<button type="button" class="pedago-copilot-size" id="pedagogie-copilot-size" aria-pressed="false"/.test(html)
  && /els\.sizeBtn\?\.addEventListener\('click', \(\) => setCopilotShare\(toggledShare\(copilotShare\)\)\)/.test(tabCode)
  && /localStorage\.setItem\(COPILOT_WIDTH_KEY, String\(copilotShare\)\)/.test(tabCode) && /setCopilotShare\(storedShare\(savedShare\), \{ save: false \}\)/.test(tabCode));
check('Fenêtre étroite (l\'un sous l\'autre) : ni poignée ni bouton',
  /@media \(max-width: 1099px\)[\s\S]*?#practice-view-pedagogie \.pedago-resizer,\s*#pedagogie-copilot-panel \.pedago-copilot-size \{ display: none; \}/.test(pedagoCss));

// ---------------------------------------------------------------------------
// 16. [Claude] — 2026-10-04 — Étiquettes : ce qui est écrit part (Narcisse : « pour chaque
// étiquette, il y a une question » qu'on ne voit pas ; « “Voicing”, on ne comprend pas vraiment
// le sens »)
// ---------------------------------------------------------------------------
const chipTags = [...html.matchAll(/<button type="button" class="copilot-chip" data-message="([^"]+)">([^<]+)<\/button>/g)];
// [Claude] — 2026-11-13 — Le bloc fixe « Continuer » et ses six étiquettes ont été supprimés le
// 05/11/2026 à la demande de Narcisse (7fd66a3, coffre : suggestions-contextuelles-et-accueil-epure) :
// les suites vivent sous la réponse reçue. L'ancien contrôle exigeait encore six étiquettes.
check('Plus de bloc fixe « Continuer » : aucune étiquette permanente dans la page',
  chipTags.length === 0 && !/class="copilot-chip"/.test(html) && !html.includes('>Voicing</button>')
  && /function renderActionChips\(actions\) \{/.test(copilotTabCode), chipTags.map(([, m, t]) => `${t} → ${m}`).join(' / '));
// Accueil : les portes d'entrée du 13/10 (« Par où commencer », « Comment accompagner », « Rends
// mes accords plus beaux »). « Explique ce voicing » (Exercices) est parti avec les étiquettes fixes.
const welcomeActions = [...(copilotTabCode.match(/const welcomeActions = \[[\s\S]*?\];/)?.[0] || '').matchAll(/\{ label: '([^']+)', icon: \w+, message: '([^']+)' \}/g)];
check('Accueil du Copilote : le libellé est la question envoyée',
  welcomeActions.length === 3 && welcomeActions.every(([, label, message]) => message.replace(/[.]$/, '') === label.replace(/[.]$/, ''))
  && welcomeActions.some(([, label]) => label === 'Comment accompagner une chanson ?'), welcomeActions.map(([, l, m]) => `${l} → ${m}`).join(' / '));
check('Un choix écrit la phrase dans la case, sans l\'envoyer ; « Envoyer » (ou Entrée) l\'envoie',
  /function prepare\(message\) \{[\s\S]*?els\.input\.value = message;/.test(copilotTabCode) && !copilotTabCode.includes('sendPrepared(')
  && copilotTabCode.includes("text: 'Envoyer'") && /prepare\(otherKeyQuestion\(id\)\)/.test(copilotTabCode)
  && /const write = \(\) => prepare\(applyQuestion\(choice\)\);/.test(copilotTabCode)
  && copilotTabCode.includes("text: 'Annuler'") && copilotTabCode.includes('cancelChooserOnEscape'));
// [Claude] — 2026-11-13 — Depuis le 05/11 : libellé court sur le bouton, la demande complète au
// survol puis dans la case (un clic la prépare, il peut la modifier avant d'envoyer).
check('Suggestions sous les réponses : libellé court, la demande complète au survol puis dans la case, sans « Demander »',
  /btn\.appendChild\(el\('span', \{ text: action\.label \|\| message \}\)\);/.test(copilotTabCode)
  // 04/12 : un bouton « Ouvrir … dans Exercices » ouvre l'exercice au lieu de préparer un message.
  && /title: message,[\s\S]{0,260}?action\.chooser \? toggleChooser\(action\.chooser,\s*event\.currentTarget\) : prepareAction\(message\),/.test(copilotTabCode)
  && copilotTabCode.includes("'copilot-open-exercise-request'")
  && !copilotTabCode.includes("el('small', { text: 'Demander' })")
  && readText('src/pedagogie/copilot-client.js').includes('avec label = message'));

// ---------------------------------------------------------------------------
// 17. [Claude] — 2026-10-04 — Réponses courtes, détail sur demande (Narcisse : « il y a trop de
// détails, trop d'inscriptions » ; son choix : courtes, le détail sur demande)
// ---------------------------------------------------------------------------
const copilotPrompt = readText('src/pedagogie/copilot-client.js');
// [Claude] — 2026-11-13 — Depuis le 11/11, la brièveté est dite dans le cadre pédagogique commun
// (teaching-language.js), que la règle 4 applique à toutes les réponses ; l'ancien contrôle
// cherchait le texte de l'ancienne règle 4 (« environ 80 mots »).
const teachingText = readText('src/pedagogie/teaching-language.js');
check('Consignes : une réponse courte par défaut, l\'explication détaillée sur demande',
  teachingText.includes('Deux ou trois phrases courtes, séparées en petits paragraphes, suffisent normalement')
  && teachingText.includes('Les explications théoriques détaillées viennent sur demande')
  && /const COPILOT_SYSTEM_PROMPT = `[^`]*?\$\{TEACHING_GUIDANCE\}/.test(copilotPrompt)
  && copilotPrompt.includes('4. Applique le cadre pédagogique ci-dessus à toutes les réponses, y compris les détails')
  && copilotPrompt.includes('rédige ton explication (courte : règle 4)')
  && !copilotPrompt.includes('Rédige donc ton explication complète'));
check('Les notes écrites par l\'application sont repliées sous la réponse (« Les notes, accord par accord »)',
  /const \{ text, notes \} = isUser \? \{ text: msg\.content, notes: '' \} : splitAnswerNotes\((?:extractTextToolCalls\(msg\.content\)\.content|msg\.content), msg\.toolResult\?\.transferText\);/.test(copilotTabCode)
  && /if \(notes\) content\.appendChild\(renderNotesDetails\(notes\)\);/.test(copilotTabCode)
  && /el\('details', \{ className: 'copilot-notes' \}, \[\s*el\('summary', \{ text: 'Les notes, accord par accord' \}\)/.test(copilotTabCode)
  && bridgeCss.includes(':is(#practice-view-copilot, #pedagogie-copilot-panel) .copilot-notes > summary {'));
check('« Plus de détails » sous la dernière réponse seulement ; les erreurs sont marquées',
  /const lastAnswer = tail\?\.role === 'assistant' && !tail\.isTyping \? tail : null;/.test(copilotTabCode)
  && /renderOneMessage\(msg, \{ last: msg === lastAnswer \}\)/.test(copilotTabCode)
  // [Claude] — 2026-11-13 — L'appel porte aussi la source et la prise (05/11) ; l'erreur garde
  // son code et ses détails (11/11) ; la consigne a été reformulée.
  && /const actions = answerActions\(msg, \{ last,[^}]*asked: asked\?\.role === 'user' \? asked\.content : '' \}\);/.test(copilotTabCode)
  && (copilotTabCode.match(/content: copilotErrorText\((?:[^()]|\([^()]*\))*\), isError: true/g) || []).length === 2
  && copilotPrompt.includes('ne propose pas « Plus de détails », déjà présent dans l\'application'));

// ---------------------------------------------------------------------------
// 18. [Claude] — 2026-10-04 — Le lecteur des exemples (Narcisse : la pause doit « figer
// l'affichage » ; le curseur doit faire « rembobiner » le clavier, sans « cumul d'accords » ;
// « un mode sans pédale »)
// ---------------------------------------------------------------------------
const mainCode = stripComments(mainJs);
check('Le clavier reçoit « show » / « hide » : la touche sans le son ni la sortie MIDI',
  /const display = type === 'show' \|\| type === 'hide';\s*const toOutput = !display && isMidiOutputActive\(\);/.test(mainCode)
  && /if \(type === 'noteOn' \|\| type === 'show'\) handleNoteOn\(a - state\.transpose, b, true, !toOutput && !display\);/.test(mainCode)
  && /else if \(type === 'noteOff' \|\| type === 'hide'\) handleNoteOff\(a - state\.transpose, true, !toOutput && !display\);/.test(mainCode));
check('Pause : le son s\'arrête, le curseur recalcule les touches enfoncées à chaque instant',
  /function pause\(\) \{[\s\S]*?releaseAll\(\);[\s\S]*?showAt\(pausedAt\);/.test(playerCode)
  && /if \(paused\) \{\s*pausedAt = at;\s*showAt\(at\);/.test(playerCode)
  // [Claude] — 2026-11-13 — `lastStep` en plus : l'accord affiché suit aussi le curseur.
  && /const \{ held: down, lastStep \} = stateAt\(demo\.events, at, \{ inclusive: true \}\);/.test(playerCode));
check('Le curseur tiré : « scrub » (le son se tait, le clavier suit), « scrub-end » (la lecture reprend si elle jouait)',
  /control\('scrub', \{ seconds: Number\(range\.value\) \}\);/.test(copilotTabCode) && /control\('scrub-end', \{ seconds: Number\(range\.value\) \}\);/.test(copilotTabCode)
  && /action === 'scrub' && Number\.isFinite\(at\)\) \{\s*if \(!demoContext\.scrub\) demoContext\.scrub = \{ resume: demoPlayer\.isPlaying\(\) \};/.test(mainCode)
  && /if \(scrub\?\.resume\) demoPlayer\.resume\(\);/.test(mainCode)
  && /paused: demoPlayer\.isPaused\(\) && !demoContext\.scrub\?\.resume,/.test(mainCode));
check('Sans la pédale : le bouton « Pédale » (exemples qui en ont une), le choix retenu et passé au lecteur',
  /if \(!example\.togglePedalReplay && hasPedalEvents\(example\)\) \{\s*(?:row|settings)\.appendChild\(el\('button', \{[\s\S]*?'data-action': 'pedal',/.test(copilotTabCode)
  && /localStorage\.setItem\(PEDAL_KEY, examplePedal \? 'on' : 'off'\);/.test(copilotTabCode)
  && /detail: \{ id, example, pedal: example\.pedalReplay \|\| example\.togglePedalReplay \? true : examplePedal, rate: exampleRate,/.test(copilotTabCode)
  // [Claude] — 2026-11-13 — Le choix est aussi gardé dans le contexte de lecture (`demoContext.pedal`).
  && /const pedal = e\.detail\.pedal !== false;/.test(mainCode) && /\{ tempo, pedal, rate: Number\(e\.detail\.rate\) \|\| 1 \}/.test(mainCode)
  && /else if \(action === 'pedal'\) \{\s*demoContext\.pedal = e\.detail\.on !== false;\s*demoPlayer\.setPedal\(demoContext\.pedal\);/.test(mainCode)
  && bridgeCss.includes('.copilot-transport-pedal[aria-pressed="false"]'));
check('Une touche figée jouée puis relâchée par le pianiste redevient jaune',
  /const shown = state\.isPlayback \? null : demoPlayer\.shownVelocity\(transposed\);\s*if \(shown !== null\) feedDemoEvent\('show', transposed, shown\);/.test(mainCode));

// ---------------------------------------------------------------------------
// 19. [Claude] — 2026-10-04 — La structure d'un tuto (Narcisse : « quand je demande la
// progression, je ne demande pas les accords que joue le pianiste du début jusqu'à la fin […]
// c'est la structure de la musique, la boucle »), puis ce que font ses lignes.
// ---------------------------------------------------------------------------
const clientCode = stripComments(readText('src/pedagogie/copilot-client.js'));
check('Pédagogie IA donne la structure du tuto au Copilote (calculée une fois par relevé)',
  /import \{ songStructure, harmonicTokens, structureKey, keyCoverage \} from '\.\.\/pedagogie\/song-structure\.js';/.test(tabCode)
  && /structure: long \? null : tutorialStructure\(structureChords, noteEvents\),/.test(tabCode) && /structure = songStructure\(\{ chords, notes, key \}\);/.test(tabCode)
  // Sans les « accords » d'une seule note (une note de mélodie lue comme un accord).
  // Mais un accord lu au son (sans notes : midis vide) reste.
  && /Array\.isArray\(s\.midis\) && s\.midis\.length > 0 && new Set\(s\.midis\.map\(\(m\) => \(\(m % 12\) \+ 12\) % 12\)\)\.size < 2/.test(tabCode));
check('Le contexte : la structure avant la grille, le passage situé dans la structure, ses lignes',
  clientCode.indexOf('lines.push(...structureLines(context.structure));') > 0
  && clientCode.indexOf('lines.push(...structureLines(context.structure));') < clientCode.indexOf("'## Grille relevée'")
  && /lines\.push\(\.\.\.structureMomentLines\(context\.structure, context\.moment\)\);/.test(clientCode)
  && /lines\.push\(\.\.\.movesLines\(lineMoves\(\{ notes: context\.noteEvents, chords: context\.chords, structure: context\.structure, start: context\.moment\.start, end: context\.moment\.end \}\)\)\);/.test(clientCode));
check('Règle 21 : la progression est la boucle, jamais la liste des accords joués',
  readText('src/pedagogie/copilot-client.js').includes("21. Progression d'un tutoriel") && readText('src/pedagogie/copilot-client.js').includes('jamais avec la liste des accords joués du début à la fin'));

// ---------------------------------------------------------------------------
// 20. [Claude] — 2026-10-04 — La vitesse des exemples (Narcisse : « régler la vitesse selon ce
// que l'on veut (0,5× ; 0,75× ; 1×…) : ça évite de lui demander à chaque fois de ralentir »)
// ---------------------------------------------------------------------------
check('La barre de lecture : le choix de vitesse (0,25× à 2×), retenu, passé au lecteur au départ et en cours de lecture',
  /const rate = createSpeedMenu\(\{\s*value: exampleRate,[\s\S]*?onChange: \(value\) => setExampleRate\(value\),\s*\}\);/.test(copilotTabCode)
  && /exampleRate = clampSpeed\(rate, 1\);/.test(copilotTabCode) && /return clampSpeed\(localStorage\.getItem\(RATE_KEY\), 1\);/.test(copilotTabCode)
  && /localStorage\.setItem\(RATE_KEY, String\(exampleRate\)\);/.test(copilotTabCode)
  && /action: 'rate', rate: exampleRate/.test(copilotTabCode)
  && /detail: \{ id, example, pedal: example\.pedalReplay \|\| example\.togglePedalReplay \? true : examplePedal, rate: exampleRate,/.test(copilotTabCode)
  && /\{ tempo, pedal, rate: Number\(e\.detail\.rate\) \|\| 1 \}/.test(mainCode)
  && /else if \(action === 'rate'\) demoPlayer\.setRate\(Number\(e\.detail\.rate\) \|\| 1\);/.test(mainCode)
  && /function setRate\(rate\) \{/.test(playerCode) && /const MIN_RATE = 0\.25;\s*const MAX_RATE = 2;/.test(playerCode));
check('La vitesse change sans coupure : rien n\'est relâché ni rejoué, la suite est reprogrammée',
  /function setRate\(rate\) \{[\s\S]*?clearTimers\(\);\s*fromBeat = at;\s*startedAt = now\(\) \+ wait;\s*schedule\(at\);/.test(playerCode)
  && !/function setRate\(rate\) \{[^}]*releaseAll\(\)/.test(playerCode));
check('Règle 8 : à « ralentis », le Copilote rappelle où se règle la vitesse (« Vitesse », sous l\'exemple)',
  readText('src/pedagogie/copilot-client.js').includes('dans sa barre de lecture (« Vitesse » : de 0,25× à 2×, par pas de 0,05) : son choix est gardé pour les exemples suivants.'));
check('Vitesse et pédale sur la ligne du dessous, à droite (la première ligne garde sa place au curseur)',
  // Un <span>, pas un <label> : un clic dans le panneau ouvrirait et fermerait le menu.
  /const settings = el\('div', \{ className: 'copilot-transport-settings' \}, \[\s*el\('span', \{ className: 'copilot-transport-rate-label' \}, \[el\('span', \{ text: 'Vitesse' \}\), rate\]\),/.test(copilotTabCode)
  && /foot\.appendChild\(settings\);\s*box\.appendChild\(foot\);/.test(copilotTabCode)
  && !/className: 'copilot-transport-row' \}, \[[^\]]*\brate,/.test(copilotTabCode)
  && bridgeCss.includes('.copilot-transport-settings {') && bridgeCss.includes('.copilot-transport-foot {'));

// ---------------------------------------------------------------------------
// 21. [Claude] — 2026-10-04 — Ce que la lecture prend pour des touches (Narcisse, « Amazing
// Grace » de Cory Henry : Si6 → Si7 rejoués de 0:38 à 0:42, que le pianiste ne joue pas).
// ---------------------------------------------------------------------------
const activityCode = stripComments(readText('src/pedagogie/teacher-activity.js'));
check('Les notes du pianiste sont nettoyées de ce que la lecture a pris pour des touches, toutes sources',
  /export function cleanTeacherNotes\(notes, \{ source = '' \} = \{\}\) \{\s*const read = pianoNotes\(notes\);\s*const odd = readingArtifacts\(read, \{ source \}\)\.notes;/.test(activityCode)
  && activityCode.indexOf('readingArtifacts(read, { source })') < activityCode.indexOf('if (!fromSound(source)) return list;')
  && /export const KEY_BLOCK = 6;/.test(activityCode));
check('La grille du relevé en usage est corrigée (relevé gardé et analyse neuve), le fichier gardé non',
  /analysis = readingInUse\(job\.analysis\);/.test(tabCode) && /applyReading\(result\);/.test(tabCode)
  && /return withoutReadingArtifacts\(raw, \{ source: raw\.notesSource \|\| \(raw\.source === 'audio' \? 'son' : 'image'\) \}\);/.test(tabCode)
  && jobsCode.includes('await memory?.saveAnalysis({ ...result'));

// ---------------------------------------------------------------------------
// 22. [Claude] — 2026-10-04 — Jamais d'appel d'outil écrit en texte sous les yeux du pianiste
// (Narcisse : « suggest_actions(actions=[{label: …, message: …}]) » dans les réponses).
// ---------------------------------------------------------------------------
check('Chaque réponse du modèle est nettoyée de ses appels écrits en texte (relances comprises)',
  /return \{ ok: true, choice: withTextToolCalls\(choice\)(?:, diagnostics)? \};/.test(clientCode)
  && /if \(!toolsMode\) \{\s*const written = \(first\.choice\.tool_calls \|\| \[\]\)\.filter\(\(c\) => c\?\.function\?\.name === 'suggest_actions'\);/.test(clientCode));
check('Une réponse gardée est montrée sans appel écrit ; la règle 14 dit de ne jamais l\'écrire',
  /splitAnswerNotes\(extractTextToolCalls\(msg\.content\)\.content, msg\.toolResult\?\.transferText\)/.test(copilotTabCode)
  // [Claude] — 2026-11-13 — Consignes du 11/11 : la règle 14 demande l'appel d'outil, et le cadre
  // commun interdit d'écrire un nom d'outil ou du JSON dans la réponse.
  && readText('src/pedagogie/copilot-client.js').includes('14. Si une suite est utile, appelle suggest_actions')
  && readText('src/pedagogie/copilot-client.js').includes('Ne recopie aucune instruction de génération de suggestions dans ta réponse')
  && readText('src/pedagogie/teaching-language.js').includes("N'écris jamais de nom d'outil, de JSON ni ton raisonnement"));

// ---------------------------------------------------------------------------
// 23. [Claude] — 2026-10-04 — La fenêtre sous la vidéo, en une seule carte (Narcisse : « plus
// épurée, plus lisible, mieux organisée, visuellement plus moderne, moins chargée »).
// ---------------------------------------------------------------------------
check('La carte : un filet entre ses étages visibles, cachée quand tout l\'est',
  pedagoCss.includes('.pedago-under:not(:has(> :not([hidden]):not([style*="display: none"]))) { display: none; }')
  && pedagoCss.includes('.pedago-under > :not([hidden]):not([style*="display: none"]) ~ :not([hidden]):not([style*="display: none"])'));

// ---------------------------------------------------------------------------
// 24. [Claude] — 2026-10-04 — Le réglage de vitesse commun (ui/components/speed-menu.js) : les
// exemples du Copilote et la vidéo (Narcisse : « je veux vouloir imposer une vitesse, mais
// avec une plus large plage de choix »).
// ---------------------------------------------------------------------------
const speedMenuCode = stripComments(readText('src/ui/components/speed-menu.js'));
const speedMenuCss = readText('src/ui/components/speed-menu.css');
check('Le réglage commun : sa feuille liée dans index.html, importé par le Copilote et par Pédagogie IA',
  html.includes('<link rel="stylesheet" href="./ui/components/speed-menu.css" />')
  && /from '\.\.\/ui\/components\/speed-menu\.js'/.test(copilotTabCode) && /from '\.\/components\/speed-menu\.js'/.test(tabCode));
check('Le panneau : un popover (jamais coupé par la conversation), le bouton en est l\'invocateur, il se ferme si la page défile ou à Échap',
  /node\('div', 'speed-menu-panel', \{ popover: 'auto', role: 'dialog', 'aria-label': name \}\)/.test(speedMenuCode)
  && /button\.popoverTargetElement = panel;/.test(speedMenuCode)
  && /window\.addEventListener\('scroll', onScroll, true\);/.test(speedMenuCode)
  // Échap, géré par le panneau lui-même : astra-shell.js annule la touche pour toute la page.
  && /panel\.addEventListener\('keydown', \(e\) => \{\s*if \(e\.key !== 'Escape'\) return;\s*e\.stopPropagation\(\);\s*close\(\);\s*button\.focus\(\);/.test(speedMenuCode)
  && speedMenuCss.includes('.speed-menu .speed-menu-panel {') && /position: fixed;\s*inset: auto;/.test(speedMenuCss));
check('Le panneau : 5 vitesses courantes, un curseur de 0,25 à 2 (pas de 0,05), − et + ; le bouton dit la vitesse',
  /type: 'range', min: String\(SPEED_MIN\), max: String\(SPEED_MAX\), step: String\(SPEED_STEP\)/.test(speedMenuCode)
  && /'aria-haspopup': 'dialog', 'aria-expanded': 'false'/.test(speedMenuCode)
  && /button\.setAttribute\('aria-label', `\$\{name\} : \$\{label\}`\);/.test(speedMenuCode)
  && /range\.setAttribute\('aria-valuetext', label\);/.test(speedMenuCode));


// ---------------------------------------------------------------------------
// 30. [Claude] — 2026-10-14 — Refonte : la barre du passage (régions, comme le Studio), le guide du
// tuto (étapes, résultat final, mouvements) à côté du Copilote, plus d'« Accords relevés ».
// ---------------------------------------------------------------------------
const timelineCode = stripComments(readText('src/ui/components/passage-timeline.js'));
check('« Accords relevés » est retiré (frise, liste, réglage gardé)',
  !html.includes('id="pedagogie-strip"') && !html.includes('id="pedagogie-grid"') && !tabCode.includes('stripOpen') && !tabCode.includes('STRIP_KEY'));
check('Plus de listes Début / Fin : la barre du passage, sous la vidéo, avec « Boucler » et « Effacer »',
  /id="pedagogie-passage"[^>]*hidden[\s\S]*?id="pedagogie-timeline"[\s\S]*?id="pedagogie-region-chip"[\s\S]*?id="pedagogie-passage-loop"[\s\S]*?id="pedagogie-passage-follow"/.test(html)
  && !html.includes('id="pedagogie-passage-start"') && !tabCode.includes('timeOptions('));
check('La barre : glisser trace une région, ses poignées la règlent, un clic place la vidéo',
  timelineCode.includes("mode: onHandle ? `edge-${onHandle}` : inside ? 'move' : 'new'") && timelineCode.includes("if (!d.mode.startsWith('edge')) onSeek(timeAt(e.clientX));"));
check('La région s\'anime à la pose, l\'en-tête du Copilote s\'allume',
  timelineCode.includes("region.classList.add('is-new');") && readText('src/ui/components/passage-timeline.css').includes('@keyframes passage-region-in')
  && /function pulseMoment\(\) \{/.test(tabCode));
check('Une bulle d\'aide (une fois) dit à quoi sert la barre, au lieu d\'un petit texte gris',
  html.includes('id="pedagogie-timeline-tip"') && html.includes('le Copilote regardera ce que le pianiste y joue') && /localStorage\.setItem\(TIP_KEY, '1'\)/.test(tabCode));
check('Le passage : 10 min au plus, le Copilote le regarde (sinon les 30 dernières secondes)',
  /if \(end - start > MAX_PASSAGE_SECONDS\) end = start \+ MAX_PASSAGE_SECONDS;/.test(tabCode)
  && /passageWindow\(video\?\.currentTime, \{ length: FOLLOW_SECONDS, fixed: passage, duration: video\?\.duration \}\)/.test(tabCode));
check('La barre prend la durée de l\'analyse tant que la vidéo n\'est pas chargée',
  /Number\(analysis\?\.stats\?\.duration\) \|\| 0/.test(tabCode));


// [Claude] — 2026-10-16 — Le « Guide du tuto » est RETIRÉ (Narcisse : « je ne vois aucune plus-value
// au guide du tuto, donc on va l'enlever […] on gardera simplement le copilote, et puis basta »).
// Ces contrôles veillent à ce qu'il ne revienne pas par la fenêtre.
const copilotCode = stripComments(readText('src/pedagogie/copilot-client.js'));
const exists = (rel) => existsSync(resolve(projectRoot, rel));
check('Plus de panneau « Guide du tuto » ni d\'onglets : le panneau de droite est le Copilote seul',
  !html.includes('pedagogie-guide-slot') && !html.includes('pedagogie-tab-guide') && !html.includes('pedago-panel-tabs')
  && !exists('src/ui/pedagogie-guide.js') && !tabCode.includes('createGuidePanel'));
check('Les modules du guide sont supprimés (guide, chapitres, cases, contrôle de cohérence)',
  ['src/pedagogie/tutorial-guide.js', 'src/pedagogie/guide-chapters.js', 'src/pedagogie/guide-highlights.js', 'src/pedagogie/demo-check.js']
    .every((f) => !exists(f)));
check('Le Copilote ne rejoue plus un « résultat final » reconstitué par l\'application',
  !copilotCode.includes('play_final_result') && !copilotCode.includes('guideLines')
  && !readText('src/pedagogie/tutorial-questions.js').includes("kind: 'final'"));
// [Claude] — 2026-10-16 — Narcisse, sur les bandes dessinées dans la barre : « les enlever et ne
// laisser qu'une barre vide pour tracer la région. je prefere ».
check('La barre garde le tracé de région et les chapitres servent au choix puis à la navigation',
  !tabCode.includes('chordSteps') && !tabCode.includes('chapterSteps') && !/steps:/.test(tabCode)
  && timelineCode.includes('state.choosing ? onChapter(index) : onSeek(start, { chapter: true })')
  && timelineCode.includes("button.setAttribute('aria-pressed'")
  && html.includes('id="pedagogie-analyze-selection"')
  && html.includes('id="pedagogie-analysis-ranges"'));
// [Claude] — 2026-10-16 — En retirant les onglets, j'ai emporté la règle qui donnait sa hauteur au
// conteneur du Copilote : la case de conversation sortait de l'écran (Narcisse : « y'a plus de chat
// pour discuter »). Sans `flex: 1` + `min-height: 0` sur le parent, le `flex: 1` du slot ne vaut rien.
check('La conversation du Copilote garde sa hauteur (sinon la case de saisie sort de l\'écran)',
  /#pedagogie-copilot-panel \.pedago-panel-slots \{[^}]*flex: 1;[^}]*min-height: 0;/.test(readText('src/ui/refonte/pedagogie-guide.css'))
  && /#pedagogie-copilot-panel \.pedago-copilot-slot \{[^}]*flex: 1;[^}]*min-height: 0;/.test(readText('src/ui/refonte/astra-pedagogie.css')));
// La tonalité que le prof ANNONCE est gardée : elle corrigeait des degrés faux, et elle alimente
// maintenant la structure que lit le Copilote, non plus le guide.
check('La tonalité annoncée par le pianiste l\'emporte encore, sur la structure du Copilote',
  tabCode.includes("from '../pedagogie/spoken-theory.js'") && /function announcedKey\(said, chords\)/.test(tabCode)
  && /keyCoverage\(candidate, tokens\) >= keyCoverage\(measured, tokens\)/.test(tabCode));
// [Claude] — 2026-10-16 — Ce que le prof annonce (tonalité, degrés, ses mots) remonte à l'écran et au
// Copilote : le guide disait « 4 → 1 » quand le tuto dit « from the chord I to the chord V ».

// Proposition A : chaque contrôle retiré possède son remplacement explicite.
check('La plage et sa durée vivent sur la barre seule ; le Copilote décrit son contexte',
  timelineCode.includes('durationText(r.end - r.start)')
  && timelineCode.includes(' · ')
  && tabCode.includes('els.regionChip.hidden = true;')
  && tabCode.includes('els.regionChip.hidden = false;')
  && tabCode.includes("win?.chosen ? 'Regarde le passage choisi sous la vidéo' : 'Suit la vidéo'")
  && tabCode.includes('momentContext('));
check('Deux icônes distinctes, avec libellés accessibles mis à jour',
  /id="pedagogie-video-size"[^>]*aria-label="Agrandir la vidéo"[^>]*>[\s\S]*?⤢/.test(html)
  && /id="pedagogie-copilot-size"[\s\S]*?aria-label="Élargir le Copilote"[^>]*>[\s\S]*?⇔/.test(html)
  && tabCode.includes("els.sizeBtn.setAttribute('aria-label', els.sizeBtn.title)"));
check('Les actions secondaires vivent dans un menu avec navigation clavier et retour du focus',
  /id="pedagogie-options-btn"[^>]*aria-label="Plus d'options"[^>]*aria-haspopup="menu"/.test(html)
  && /id="pedagogie-options-menu" role="menu"[\s\S]*?role="menuitem"[^>]*id="pedagogie-calibrate-btn"[\s\S]*?role="menuitem"[^>]*id="pedagogie-redo-btn"/.test(html)
  && tabCode.includes("['ArrowDown', 'ArrowUp']") && tabCode.includes("event.key === 'Escape'")
  && tabCode.includes("if (!event.target.closest('.pedago-options')) closeOptions()")
  && tabCode.includes('optionsButton.focus({ preventScroll: true })')
  && tabCode.includes('v2nState?.available && selectedPath && (needsKeyboard || getV2nCorners(selectedPath))'));
check('Les trois actions du tutoriel restent dans le compositeur après une réponse, sans doublon dans l’accueil',
  copilotTabCode.includes("actions.id = 'tutorial-permanent-actions'")
  && copilotTabCode.includes('els.input.parentElement.before(actions)')
  && !copilotTabCode.slice(copilotTabCode.indexOf('function renderTutorialWelcome'),
    copilotTabCode.indexOf('function autoGrowInput')).includes('renderActionChips(TUTORIAL_QUICK_ACTIONS)')
  && copilotTabCode.includes('toggleChooser(action.chooser,event.currentTarget) : prepareAction(message)'));
const tutorialTransportCode = stripComments(readText('src/ui/components/tutorial-replay-link.js'));
check('Boucler / Effacer restent avec vitesse, métronome et options, sans transport unique',
  /id="pedagogie-video-actions"[\s\S]*?id="pedagogie-passage-loop"[\s\S]*?id="pedagogie-passage-follow"[\s\S]*?id="pedagogie-speed"[\s\S]*?id="pedagogie-metronome"[\s\S]*?id="pedagogie-options-btn"/.test(html)
  && !html.includes('id="pedagogie-transport"'));
check('La liaison est facultative et restitue volume et son',
  tutorialTransportCode.includes('linked = false') && tutorialTransportCode.includes('video.muted = saved.muted')
  && tutorialTransportCode.includes('video.volume = saved.volume')
  && copilotTabCode.includes("'aria-pressed': String(replayIsLinked(id))") && copilotTabCode.includes('Lier la vidéo au Copilote'));
check('Le rejeu corrige les petites dérives par la vitesse et espace les recalages vidéo',
  tutorialTransportCode.includes('!video.seeking') && tutorialTransportCode.includes('> MAX_DRIFT')
  && tutorialTransportCode.includes('now - lastSeek >= 1500') && tutorialTransportCode.includes('1 + correction'));
// 22/11 : plus de partition dans Copilot IA ni Pédagogie IA (modules conservés, sans branchement).
check('Plus de partition ni de « Agrandir la partition » dans le Copilote',
  !copilotTabCode.includes('proposal-score-view') && !copilotTabCode.includes('renderProposalScore')
  && !copilotTabCode.includes('refreshProposalScores') && !copilotTabCode.includes('closeProposalScorePanel'));
check('L’interrupteur « Vidéo » n’existe que dans Pédagogie IA (créé là, masqué dans Copilot IA), à côté de « Pédale »',
  copilotTabCode.includes("currentMode === 'tutorial' && els.messages?.closest?.('#pedagogie-copilot-panel')")
  && copilotTabCode.includes("className: 'copilot-card-toggles'")
  && pedagoCss.includes('#practice-view-copilot .copilot-card-video-btn { display: none; }')
  && !copilotTabCode.includes('pedagogie-replay-link-choice'));

// Disposition C : le repli n'altère ni la largeur ouverte ni la conversation unique.
const railCode = stripComments(readText('src/ui/components/tutorial-copilot-rail.js'));
check('Le Copilote dispose de sa colonne et des commandes accessibles d’ouverture/repli',
  html.includes('id="pedagogie-copilot-rail"') && html.includes('id="pedagogie-copilot-collapse"')
  && /id="pedagogie-copilot-open" aria-expanded="false"\s*aria-controls="pedagogie-copilot-panel"/.test(html)
  && /id="pedagogie-copilot-unread"[^>]*hidden/.test(html));
check('Le repli est retenu, actif dès 1100 px, sans changer la part du panneau ouvert',
  railCode.includes("'pedagogie-copilot-collapsed-v2'")
  && railCode.includes("window.matchMedia('(min-width: 1100px)')")
  && railCode.includes('localStorage.setItem(COLLAPSED_KEY, String(collapsed))')
  && !railCode.includes('--pedago-copilot-share')
  && railCode.includes('rail.inert = !ready'));
check('Les actions de colonne réutilisent la préparation et les choix existants',
  railCode.includes('TUTORIAL_QUICK_ACTIONS') && railCode.includes('pedagogie-rail-action')
  && copilotTabCode.includes('void toggleReviewCapture().then((passage)')
  && copilotTabCode.includes('!draftTake && !els.input.value.trim() && wantsToHear(message)')
  && copilotTabCode.includes('beforeDraft?.()')
  && copilotTabCode.includes('else prepareAction(message, { beforeDraft: openPanel })')
  && copilotTabCode.includes('toggleChooser(action.chooser, chooserButton)'));
check('L’aperçu et la pastille suivent la réponse reçue dans le tutoriel courant',
  copilotTabCode.includes('publishTutorialPreview(true)') && railCode.includes('event.detail?.path !== getPath()')
  && railCode.includes('event.detail.received && wide.matches && collapsed')
  && railCode.includes('if (!effective) unread.hidden = true'));
