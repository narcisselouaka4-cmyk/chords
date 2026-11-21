---
title: "Pédagogie IA — partition du Copilote au vrai tempo, avec armure ; audit et maquettes"
type: feature-note
date: 2026-11-21
status: correctif-local-validation-electron-ouverte
tags: [pedagogie-ia, copilote-ia, partition, rebelion, audit, maquettes]
---

# Partition du Copilote : vrai tempo et armure (Rebelion)

**SHA applicatif** : `71ac2eb` (branche `review/retrait-sous-onglets-loop`, au-dessus de `5fb3586`). Aucun push.
**Coffre** : non accessible en écriture depuis cette session → report en attente.
Implémentation : Codex (worker Orca, 2 tours) ; spec, mesures, relecture et commit : Claude.

## Constat de Narcisse

« REBELION - Aprende FACIL el solo de Piano (Chelito de Castro) » : la vidéo montre la partition
officielle (do mineur, 3 bémols). La « Partition » du Copilote sous « Passage relevé dans la
vidéo » (906 notes, 0:11 → 1:53) ne lui ressemblait pas ; « il invente des clés ».

## Causes vérifiées dans le code

- `buildNotesExample` (`copilot-demo.js`) fixe `tempo: 60` par convention du lecteur (1 s = 1 temps).
  `scoreSources` traitait tout exemple non `playing` comme ÉCRIT à ce tempo : pour un passage du prof,
  une seconde réelle devenait une noire. Rythmes et barres sans rapport avec la musique ; légende
  fausse (« Exemple écrit par l'application, à 60 à la noire »).
- `proposal-score-render.js` n'avait pas d'armure (`applyAccidentals(…, 'C')`, choix du jalon 3 du
  11/11) : un ♭ devant presque chaque note.
- La tonalité détectée du tuto est « Bb » ; la partition officielle est en do mineur.

## Mesures sur le relevé gardé (`Pedagogie/memoire/159ea526.json`, lecture seule)

- Armure minimisant les altérations : 3 ♭ → 111 notes hors armure ; 2 ♭ → 211 ; 0 → 354.
- Pulsation : ancien estimateur 159 bpm, confiance 28 % ; grille fine double croche + phase libre :
  104 à la noire, 86 % des attaques à ≤ 30 ms, dérive moyenne 15 ms. Tempo stable (jeu sur la bande).

## Ce qui change (`71ac2eb`)

- Marqueur `timing: 'performance' | 'written'` : `buildNotesExample` → performance ; exemples
  d'accords en battues (`buildChordExample`) → written.
- `estimatePerformancePulse` : grille à la double croche, phase libre, deux passes (1 ms puis 0,1 ms).
- `chooseKeySignature` : armure −7…+7 minimisant les altérations, à partir de 16 attaques
  distinctes ; tonalité connue puis accords seulement pour départager. En dessous : pas d'armure
  (comportement d'avant). Gravure `addKeySignature` + altérations relatives à l'armure.
- Calcul seulement à l'ouverture de « Partition », cache par source : 906 notes ≈ 53–67 ms
  (≈ 950 ms au rendu de chaque message dans le premier tour) ; 40 notes ≈ 4 ms.
- Légende : pulsation + confiance, armure « déduite des notes », barres supposées.
- Test du modèle 86/86 avec un cas synthétique de 200 attaques ; plus aucune lecture des données
  de Narcisse dans le dépôt (défaut déjà corrigé le 13/11, réintroduit puis retiré au tour 2).

## Vérifications

Toutes les suites `src/pedagogie/test-*.js` (hors `test-suggestion-tone.js`, instable avant tout
changement : 1 échec sur 3), `test-pedagogie-dom`, `test-chords`, régressions parties 1 et 3,
`npm run build`, `git diff --check` : OK.
**Non vérifié** : affichage dans Electron, lisibilité réelle par Narcisse.

## Ce qui reste différent de la partition officielle (non fait, décision à prendre)

- Mètre : 4/4 supposé à ♩ ≈ 104 ; la partition officielle peut être en 2/2 (même grille, barres
  deux fois plus courtes). Premier temps et levées non détectés.
- Portées réparties autour du Do central, pas par main (le relevé n'a pas de main : `hand: null`).
- Reproduire **à l'identique** la partition affichée dans la vidéo demanderait de la lire à l'image
  (reconnaissance optique de partition) ou d'importer la partition officielle : chantier complexe,
  à planifier, pas commencé.
- Défaut préexistant relevé : un accord seul sans tonalité (C7) s'écrit avec A♯ au lieu de B♭.

## Audit Pédagogie IA (21/11) et maquettes

Lu : code (`src/ui/pedagogie-tab.js`, 116 modules `src/pedagogie/`, CSS `astra-pedagogie.css`,
barre du passage, métronome), balisage, coffre (ADR-058, notes d'interface), capture de Narcisse
(1920×1080, sombre). Constats sur l'écran du tuto : plage affichée trois fois ; deux « Agrandir »
voisins ; quatre commandes de lecture (vidéo, barre, carte du rejeu, transport du clavier) et deux
vitesses ; bande de 3 boutons qui coûte ~60 px de hauteur ; étiquettes d'action absentes dès le
premier message ; « Refaire l'analyse » au premier plan ; partition minuscule dans la colonne de
droite. La disposition vidéo à gauche / Copilote à droite reste bonne (choix de Narcisse du 03/10).

Maquettes (privées) : https://claude.ai/artifact/WWDngvEiuRsDC2JnRSL8FR — Aujourd'hui annoté ;
A épuré ; B partition en grand + un seul lecteur ; C vidéo d'abord, Copilote en tiroir.
Décision demandée à Narcisse par la porte Orca `gate_39c44c64ae8d` (tâche `task_c3a81fcc90eb`,
bloquée). Rien n'est implémenté.

## À faire dans le coffre

Ranger sous `features/pedagogie-ia/`, compléter [[bugs/open/pedagogie-rebelion-rejeu-noires-et-durees]]
ou ouvrir une note partition, mettre à jour `state/` (current-state, current-work, next-actions),
`log.md`, le hub Pédagogie IA et le jalon 3 de la partition (l'armure n'est plus « jamais »).
