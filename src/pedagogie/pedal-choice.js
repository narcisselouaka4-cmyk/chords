// Préférence de rejeu par chemin de tutoriel ; le stockage reste facultatif.
export const PEDAL_CHOICE_KEY = 'pjc.pedagogie.pedalChoice';
const choices = new Set(['pianist', 'chord', 'none']);
export function readPedalChoice(path) {
  try {
    const value = JSON.parse(globalThis.localStorage.getItem(PEDAL_CHOICE_KEY) || '{}')?.[path];
    return choices.has(value) ? value : null;
  } catch (_) { return null; }
}
export function writePedalChoice(path, choice) {
  if (!path || !choices.has(choice)) return;
  try {
    let saved;
    try { saved = JSON.parse(globalThis.localStorage.getItem(PEDAL_CHOICE_KEY) || '{}'); } catch (_) { saved = {}; }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = {};
    globalThis.localStorage.setItem(PEDAL_CHOICE_KEY, JSON.stringify({ ...saved, [path]: choice }));
  } catch (_) { /* Le rejeu fonctionne aussi sans stockage. */ }
}
export function measuredTutorialPedals(analysis) {
  return !analysis?.pedalsSampled && analysis?.pedals?.length ? analysis.pedals : null;
}
export function tutorialPedalChoice(path, pedals, choice = readPedalChoice(path)) {
  return choice === 'none' || choice === 'chord' ? choice : pedals?.length ? 'pianist' : 'chord';
}
export function tutorialPedals(path, pedals, choice) {
  const selected = tutorialPedalChoice(path, pedals, choice);
  return selected === 'none' ? [] : selected === 'pianist' ? pedals : null;
}
