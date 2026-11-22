---
title: "Pédagogie IA — corrections après l'essai de Narcisse (22/11)"
type: feature-note
date: 2026-11-22
status: implemente-verifie-electron-isole-ecoute-narcisse-ouverte
tags: [pedagogie-ia, copilote-ia, interface, outil-temporaire, codex]
---

# Pédagogie IA — corrections après l'essai du 22/11

**SHA applicatif** : `27db6e6` (au-dessus de `bbc54f5`), branche `review/retrait-sous-onglets-loop`,
rapatrié en avance rapide sur `refactor/retrait-sous-onglets` (dossier de l'app de Narcisse), ses
modifications non commitées réappliquées sans conflit. Aucun push. Coffre non accessible : report en attente.

## Retours de Narcisse et réponses
- **Écran d'entrée** : il veut la disposition A (vidéo à gauche, conversation à droite) ; le repli C par
  défaut était une erreur de lecture de « A puis C ». → Copilote déployé par défaut (clé
  `pedagogie-copilot-collapsed-v2`), « Replier / Déployer le Copilote » en toutes lettres, « Lire » supprimé.
- **Régression** : lancer la vidéo lançait le rejeu (consigne du coordinateur : mode rejeu choisi dès
  qu'un rejeu existe). → vidéo et Copilote indépendants : commandes natives de la vidéo et lecteur complet
  de la carte restaurés, choix « La vidéo / Le rejeu » et transport unique retirés. Case
  « Lier la vidéo au Copilote » décochée par défaut (son du Copilote seul, image qui suit, dans les deux
  sens ; grisée pour un rejeu transposé).
- **Étiquettes** : trois permanentes en mode tuto (« Explique-moi ce passage », « Rejoue-le au piano »,
  « Transpose-le… ») — décision du 22/11 qui remplace, pour ce mode, le retrait du 05/11.
  « Applique-le à… » retirée : transfert vers une autre progression jamais validé à l'oreille (Narcisse
  doute que le Copilote en soit capable). La demande tapée reste reconnue.
- **Vocabulaire** : « prof / professeur » → « pianiste » dans les textes visibles et les consignes de l'IA
  (narration : « le pianiste de la vidéo »).
- **Outil TEMPORAIRE « Superposer pianiste + Copilote »** (menu ⋯) pour vérifier la copie à l'oreille :
  la vidéo donne l'horloge, écart mesuré en direct, décalage ± 200 ms, balance. Mesure isolée : moyenne
  4,5 ms, max 36,6 ms sur 10 s (écart de programmation, hors latence audio). **À retirer** à la demande de
  Narcisse : `src/pedagogie/dev-superposition.{js,css}`, branchements `// TEMPORAIRE` dans
  `pedagogie-tab.js` et `main.js`, option `startDelay` de `exercise-demo-player.js`, section du parcours
  `scripts/copilot-e2e/tutorial-corrections.e2e.mjs`.

## Vérifications
Toutes les suites `src/pedagogie` et `src/ui` (sauf `test-training-dom` et `test-suggestion-tone`, connus),
`test-chords`, régressions 1 et 3, build, `diff --check` ; nouveau `test-tutorial-replay-link` ; parcours
Electron isolé 11/11 (1920 et 1280, sombre et clair). Dans le dossier de l'app après rapatriement : contrat
DOM, réglages, clavier, liaison, Copilot-tab et build passent.
**Non vérifié** : écoute par Narcisse, superposition sur sa machine, MIDI physique.

## À faire dans le coffre
Ranger sous `features/pedagogie-ia/`, mettre à jour `state/`, `log.md`, hubs ; noter l'outil temporaire
dans `state/next-actions.md` (rappel de retrait).

## Suite du 22/11 — partition retirée, pédale du rejeu

- `415f960` : plus de partition dans Copilot IA ni Pédagogie IA (Narcisse : « pas très
  représentatif ») ; modules `proposal-score-*` conservés sans branchement pour un éventuel usage dans
  Exercices ; Temps réel et Analyse inchangés. « Lier la vidéo au Copilote » n'apparaît plus que dans
  Pédagogie IA.
- `07d7b5c` : tuto « Passing chords are overrated, use Drop 2 Inner Voicings » au rejeu trop sec. Cause :
  `cccbc60` (15/11, Rebelion) mettait `analysis.pedals = []`, lu comme « pédale interdite ». Écoute comparée
  (0–20 s, même piano FluidR3) : sans pédale / pédale à chaque accord / sans pédale + réverb → Narcisse :
  « clairement » la pédale à chaque accord. Transcription au son (Kong) : pédale détectée 41 % du temps en
  fragments de 0,1–0,5 s, non exploitable telle quelle (réverb du mixage probable). Correctif : repli
  « à chaque accord » quand rien n'est mesuré, choix « Pédale : à chaque accord | sans » sur la carte,
  retenu par tuto (`pjc.pedagogie.pedalChoice`) ; Rebelion : choisir « sans » une fois. Écoutes dans
  `~/PianoJazzChords/.work/ecoute-drop2-pedale/`.
