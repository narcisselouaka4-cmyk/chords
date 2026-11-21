---
title: Audit du retrait des sous-onglets Réharmonisation, Masterclass et Vue d'ensemble
type: feature-note
date: 2026-11-21
status: à intégrer
tags: [analyse, audit, retrait-sous-onglets, tests]
---

# Audit du retrait des sous-onglets (Analyse)

**Branche** : `refactor/retrait-sous-onglets` (audit mené depuis `review/retrait-sous-onglets-loop`, même HEAD 5fb3586).
**SHA applicatif** : `a6681c5` (correctifs de l'audit). Commit de retrait : `adc803c`. Base de comparaison : `7a7eead`.
**Coffre** : inaccessible à cette session (hors des dossiers autorisés) → report en attente. Rien n'est poussé.

## Périmètre réel
`HEAD` est 169 commits au-delà d'adc803c (Pédagogie, Copilote, Temps réel…). L'audit porte sur adc803c et sur ce que les commits suivants ont fait des mêmes zones, pas sur les 353 fichiers de `7a7eead..HEAD`.

## Constats
- Le hero `#analyzer-hero` / `#analyzer-study-empty` n'existe plus à HEAD : retiré volontairement par `4657779` (28/10, demande de Narcisse « très mal placée »). Ce n'est pas une régression ; Tonalité/Tempo/Accords principaux sont dans `.an-project-bar`.
- Déséquilibre `</div>` d'`#analyzer-results` : identique à la base à adc803c (pas aggravé), corrigé à HEAD par `99fe14e` (parse strict : 0 erreur).
- Routage : sous-onglets `grid` et `corriger` seuls ; démarrage sur Grille ; aucun sous-onglet persisté dans `localStorage`.
- Quota IA : `src/ai/usage-cap.js` reste branché dans Réglages (`main.js`, `#ai-usage*`) et incrémenté par `openai-config.js`.
- Aucun appel résiduel à `generateReharmonization` / `generateMasterclass`.
- Boutons d'export `analyzer-export-*` : déjà absents du HTML à la base ; handlers null-safe (préexistant).

## Corrigé (`a6681c5`)
- `tests/ui/test-analysis-workspace.js` plantait à l'import de `voicing-preview.js` (supprimé). Import retiré, assertions sur Réharmonisation / Masterclass / Vue d'ensemble / aperçu de voicing inversées. Résultat 8/10.
- `src/index.html` : commentaire périmé renvoyant à « Vue d'ensemble ».

## Vérifications
- `test-chords` (98/98), `test-regression-part1`, `test-regression-part3`, `test:chords`, `npm run build` : OK.
- Tous les `test-*.js` : 10 échecs à la base 7a7eead ; à HEAD `test-training-dom` et `tests/ui/test-analysis-workspace` (2 assertions préexistantes : message « Outils », `analyzer-back-btn`), tous deux déjà en échec à la base, non corrigés.
- `src/pedagogie/test-suggestion-tone.js` : instable (1 échec sur 3 essais, génération d'exercices), ajouté après adc803c, hors périmètre.
- Relecture indépendante par Codex (2 tours) : aucune régression trouvée.
- **Non vérifié** : aucun essai dans Electron, aucun appel réseau IA réel.

## Laissé en l'état (décisions de Narcisse)
- `scripts/validate_exp034_r1.mjs` et `src/melody/test-exp031-validation.mjs` importent des modules supprimés par adc803c (`ERR_MODULE_NOT_FOUND`). Ce sont les reproducteurs des expériences EXP-031 / EXP-034 (note du coffre `experiments/EXP-034-tensions-disponibles-voicing.md`). Codex les avait supprimés ; restaurés. À supprimer ou réécrire.
- CSS mort : `reharm-*` et `masterclass-*` dans `src/ui/refonte/analyse.css` (~105 lignes), `analyzer-overview-*` dans `src/ui/components/analyzer-workspace.css`. À nettoyer après validation visuelle clair/sombre.

## À valider dans Electron
Tonalité/Tempo/Accords principaux à côté du titre (fenêtre étroite) ; grille d'accords et « Corriger » en thèmes clair et sombre ; mode agrandi de la grille (Échap revient à l'état précédent) ; compteur d'appels IA et historique dans Réglages.

## À faire dans le coffre
`state/current-state.md`, `state/current-work.md`, `state/next-actions.md`, entrée datée en fin de `log.md`, lien depuis le hub Analyse et `index.md`.
