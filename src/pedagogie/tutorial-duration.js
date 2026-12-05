export const MAX_TUTORIAL_SECONDS = 2 * 60 * 60;
export const LONG_TUTORIAL_SECONDS = 10 * 60;
export const TUTORIAL_CHUNK_SECONDS = 5 * 60;
export const TUTORIAL_OVERLAP_SECONDS = 3;
export const TUTORIAL_LIMIT_MESSAGE = 'Pédagogie IA analyse les tutoriels de 2 heures au plus.';
// Secondes de calcul par minute sur le banc FFmpeg/Electron (i5-10310U).
const CUT_SECONDS = 7.53;
const IMAGE_SECONDS = 2.85;
const SPEECH_SECONDS = 23.82;
const PIANO_SECONDS = 334.58;
const AUDIO_CHECK_SECONDS = 29.64;
const RECONCILE_SECONDS = 0.05;

export function tutorialEstimate(duration) {
  // Référence clavier visible : quatre extraits de 20 s par morceau de 5 min.
  const cost = CUT_SECONDS + IMAGE_SECONDS + SPEECH_SECONDS + PIANO_SECONDS * (80 / TUTORIAL_CHUNK_SECONDS)
    + AUDIO_CHECK_SECONDS + RECONCILE_SECONDS;
  return Math.max(1, Math.round(duration * cost / 3600));
}

export function tutorialEstimateText(duration) {
  return `Analyse complète : environ ${tutorialEstimate(duration)} min`;
}
