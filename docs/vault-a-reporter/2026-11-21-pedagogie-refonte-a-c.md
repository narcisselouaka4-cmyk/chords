---
title: "Pédagogie IA — refonte A puis C, lecteur unique, partition en grand, mesures calées, MusicXML"
type: feature-note
date: 2026-11-21
status: implemente-verifie-electron-isole-validation-narcisse-ouverte
tags: [pedagogie-ia, copilote-ia, interface, partition, musicxml, rebelion, codex]
---

# Pédagogie IA — refonte A puis C (21/11/2026)

Branche `review/retrait-sous-onglets-loop`, commits locaux **sans push** :
`9f6d28b` (A, petites modifications), `3be0b22` (modifications moyennes), `bbc54f5` (disposition C),
au-dessus de `71ac2eb` (partition au vrai tempo, armure ; voir
`2026-11-21-pedagogie-partition-tempo-armure.md`). Coffre non accessible en écriture : report en attente.

**Méthode** (consigne de Narcisse du 21/11) : Codex, worker Orca `--agent codex`, fait l'implémentation ;
Claude rédige les specs, mesure, relit le diff et les captures, commite. Codex ne commite pas.
Tours de relecture : tâche 1 = 1 ; tâche 2 = 2 (doublon « Partition », vidéo écrasée en 1280×800,
lignes de 525 caractères) ; tâche 3 = 1.

## Décision de Narcisse

Maquettes : https://claude.ai/artifact/WWDngvEiuRsDC2JnRSL8FR (aujourd'hui annoté, A, B, C).
Porte Orca `gate_39c44c64ae8d` levée : « petites modifications, puis moyennes, puis A puis C ».

**Écart volontaire avec la maquette A** : pas d'étiquettes permanentes sous la saisie. Narcisse les a fait
retirer le 05/11 (`7fd66a3`, bloc « Continuer ») ; elles vivent sous la réponse. Les quatre étiquettes du
tuto apparaissent dans l'accueil vide du Copilote (il disait « choisis une étiquette » sans en montrer)
et, en disposition C, dans la colonne repliée. **À confirmer par Narcisse.**

## Ce qui change

### A — écran épuré (`9f6d28b`)
- Bande de boutons supprimée : titre du tuto, « Tutoriels ① » (tiroir = seule entrée bibliothèque ;
  « ← Mes tutoriels » retiré de la vue tuto) et « Importer » dans la rangée des sous-onglets
  (Pédagogie seulement) ; état MIDI réduit à sa pastille sous 1500 px.
- Plage affichée une fois (bulle de la barre, avec durée) ; en-tête du Copilote : « Regarde le passage
  choisi sous la vidéo » / « Suit la vidéo ». `momentContext` inchangé.
- Agrandir la vidéo ⤢ et Élargir le Copilote ⇔ en icônes distinctes ; menu « ⋯ » (Refaire l'analyse,
  Calibrer).

### Moyennes (`3be0b22`)
- **Lecteur unique** sous la vidéo (`#pedagogie-transport`, `components/tutorial-transport.js`) :
  ▶/❚❚, ⟲ 5 s, temps, volume, « La vidéo | Le rejeu au piano ». En rejeu : vidéo muette dont l'image
  suit `videoTimeAt` (recalage > 0,12 s, jamais pendant `seeking`, ≥ 0,8 s d'intervalle). Commandes
  natives du `<video>` retirées. Carte du rejeu compacte dans Pédagogie ; onglet Copilot IA inchangé.
  Le lecteur piano reste celui de `main.js` (aucun second lecteur).
- **Partition en grand** : panneau pleine largeur au-dessus du clavier, même modèle en cache.
- **Caler les mesures** (÷2, ×2, premier temps ◀ ▶), en temps absolu par tutoriel
  (`localStorage pjc.pedagogie.scoreAlign`, `proposal-score-alignment.js`).
- **Export MusicXML 4.0** (`proposal-score-musicxml.js`, `proposal-score-export.js`) via
  `files.saveDialog` + `files.writeFile`, sans nouvel IPC.

### C — vidéo d'abord (`bbc54f5`)
≥ 1100 px : Copilote replié par défaut en colonne de 220 px (`#pedagogie-copilot-rail`,
`components/tutorial-copilot-rail.js`) : Ouvrir, étiquettes + Qu'en penses-tu, aperçu de la dernière
réponse (`tutorial-response-preview.js`) avec pastille. « Rejoue ce passage » joue sans ouvrir ; les
autres ouvrent avec la demande écrite, non envoyée. Ouvert = disposition précédente (poignée, largeur).
État retenu (`pedagogie-copilot-collapsed`). < 1100 px inchangé.

## Rebelion : la partition officielle (vidéo fournie par Narcisse)

`~/Téléchargements/REBELION - Aprende FACIL … No le pegue a la negra.mp4` : partition SalsaPartituras
défilant par pages, 4/4, 3 bémols, Cm / B♭7 toutes les deux mesures. Mesuré : page toutes les
8,075 s, 7 mesures par page → **mesure 1,154 s, ♩ = 208, écrite en croches**. L'app écrivait ♩ = 104
en doubles croches (a priori « autour de 100 ») : deux mesures officielles par mesure. Avec ×2 et un
temps vers la droite, débuts de mesure à **≤ 0,14 s** des changements de page (19,9 → 84,5 s).
Les mains sont colorées sur le clavier de la vidéo (bleu en bas, vert en haut) : piste pour répartir
les portées par main (le relevé a `hand: null`).

## Vérifications

Chaque lot : contrat DOM (184 → 188 → 191 → 195 contrôles), toutes les suites `src/pedagogie` et
`src/ui` (exceptions connues identiques à la base : `test-training-dom`, `tests/ui/test-analysis-workspace`,
`test-suggestion-tone` instable), nouveaux tests (transport, calage, MusicXML, colonne, aperçu),
`test-chords` 98/98, régressions 1 et 3, build, `diff --check`. Parcours Electron **isolé**
(`scripts/copilot-e2e/isolated-electron.mjs`, HOME/profil neufs, vidéo synthétique, faux fournisseur)
en 1920×1022 et 1280×800, sombre et clair ; captures hors dépôt (`/tmp/pjc-e2e-*`).

**Non vérifié** : vraie application de Narcisse (ses commits ne sont pas sur sa branche, voir plus bas),
vrai tutoriel, écoute, MIDI physique, ouverture du MusicXML dans MuseScore/Dorico, boîte native
d'enregistrement (simulée), fournisseur IA réel.

## Limites et suites possibles

- Calage manuel : rien ne détecte seul le premier temps ni le tempo d'écriture. Automatique possible
  pour les vidéos à partition défilante (changements de page + barres de mesure) : chantier à planifier.
- Portées autour du Do central, pas par main ; couleurs des mains de la vidéo non exploitées (lecture
  d'image, READING_REVISION).
- Défaut préexistant : un accord seul sans tonalité (C7) s'écrit A♯ au lieu de B♭.
- Le checkout principal `/home/visiteur/piano-jazz-chords` (branche `refactor/retrait-sous-onglets`,
  celle que lance Narcisse) a des modifications non commitées d'une autre session (`index.html`,
  `main.js`, `theme.css`…) ; ces commits n'y sont pas. Les y amener demandera une fusion soignée
  (`src/index.html` modifié des deux côtés).

## À faire dans le coffre

Ranger sous `features/pedagogie-ia/`, lien depuis le hub Pédagogie IA et Copilote IA, mettre à jour
`state/` et `log.md` ; ADR possible : « Pédagogie IA : vidéo d'abord, Copilote repliable, lecteur unique ».
