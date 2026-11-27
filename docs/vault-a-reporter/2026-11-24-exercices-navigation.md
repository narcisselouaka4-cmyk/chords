---
title: "Exercices — démo fluide, état des vues conservé, batterie au choix ; pédale en bouton unique"
type: feature-note
date: 2026-11-24
status: implemente-verifie-electron-isole-validation-narcisse-ouverte
tags: [exercices, navigation, pedagogie-ia, codex]
---

# 24/11/2026 — Exercices et navigation ; bouton Pédale

SHA : `277f56a` et `7f6d141` (Pédagogie : un seul bouton « Pédale » allumé/éteint, sur la carte, réglable
avant l'écoute) ; `986499d` (Exercices). Rapatriés sur `refactor/retrait-sous-onglets`. Aucun push.
Rapport détaillé de Codex : `docs/qa/2026-11-24-exercices-navigation.md`.

- Fluidité de « Écouter la démo » dans Parcours harmonique : écart avec la Bibliothèque 13,4 → 2,3 ms en
  moyenne (cause : rendu complet carte + frise à chaque pas).
- État des vues conservé partout, y compris après relance (clés `pjc-view-*`) ; la Bibliothèque ne
  masque plus les autres sous-onglets.
- Lecteur de démo replacé ; intitulés « Motif du morceau », « Phrase du morceau », « Accords plaqués »,
  « Écouter la démo » (proposés par Claude, à confirmer par Narcisse) ; batterie au choix en éventail ;
  noms d'accords ; étoile des favoris contrastée.
- Tempo **non modifié** : I Like It Like That noté 138 à la noire, joué au 1× à ×1,3 (décision du 12/11)
  = 179 à la noire / 90 à la blanche. **Question ouverte** : 1× = tempo du tuto pour les études tirées d'un
  tuto ?
- Échec préexistant : `practice-exercise.test.js` 561/562 (C6 shell), identique avant la tâche.
- Pédale automatique « fidèle » au jeu : mise de côté par Narcisse (bonus).

## 27/11/2026 — Design des lecteurs (fait par Claude, à la demande de Narcisse)

`534dd79`. Narcisse veut des lecteurs « professionnels, comme YouTube / Deezer / Spotify » et le design fait par
Claude plutôt que Codex. Mini-lecteur commun des Exercices (`components/exercise-transport.js`) ; bug de la
Bibliothèque (la barre de la carte affichée suivait la démo d'une autre carte) corrigé ; barre de Sessions MIDI
remplie (une surcharge de thème cachait le remplissage) ; cascade uniforme façon Synthesia, message d'accueil
retiré ; Pédagogie : badge « Lu à l'image + son » et menu « ⋮ » natif retirés, interrupteurs « Vidéo » /
« Pédale » à témoin lumineux ; Temps réel : bouton icône. Vérifié en captures isolées (1920, sombre/clair) et
parcours Pédagogie 11/11. **Reste** : lecteur global « en cours de lecture » entre onglets (proposition à
valider), harmonisation des lecteurs des cartes du Copilote, du Studio et d'Analyse.

## 27/11/2026 (suite) — lecteur global, gestes, Temps réel

- `e904b76` : « En cours de lecture » dans la barre du clavier, une seule lecture à la fois (choix de Narcisse).
  Registre `src/audio/now-playing.js` (Codex) pour Studio, Analyse, Pédagogie (vidéo, rejeu lié, superposition
  temporaire), Copilote, Exercices, Sessions ; lecteur visuel `components/now-playing-dock.{js,css}` (Claude).
  Crochets minimes dans le Studio (moteur et synchro inchangés). Parcours Electron isolé de Codex : pause entre
  sources, rejeu lié, superposition. **Non vérifié** : écoute réelle, MIDI physique, vrai fichier Studio.
- `035d306` : gestes écrits en accords ou liens (`src/written-gesture-label.js`, « Fa · dixième majeure »,
  « Do · octave », note seule « Fa3 ») ; Temps réel : déploiement / rétraction animés, icône fixe (mesurée :
  même position et même taille dans les deux états, y compris pendant une lecture).
- Reste : harmoniser les lecteurs des cartes du Copilote, du Studio et d'Analyse avec le nouveau langage.

## 27/11/2026 (nuit) — lectures simultanées et volume par lecture

`acebe07`. Interrupteur « Simultané » (éteint par défaut, retenu), panneau « Lectures en cours » (barre, volume,
commandes par lecture, tout mettre en pause / tout arrêter). Codex a atteint sa limite d'abonnement en cours de tâche ;
Claude a terminé (relecture du remaniement de `simple-synth.js` : voie de rejeu des Sessions séparée dans le même
AudioContext, clavier MIDI direct inchangé ; garde ajoutée sur la pédale ; volume du Studio appliqué à une sortie
recréée). Copilote et Exercices partagent le piano de l'app : pas de volume séparé ni de lecture simultanée entre eux.
Parcours isolé vérifié (démo + Session ensemble, volume 30 %, retour au mode exclusif). Non vérifié : écoute réelle,
vrai fichier Studio, MIDI physique.
