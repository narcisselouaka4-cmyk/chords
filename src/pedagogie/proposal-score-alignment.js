// Calage musical en secondes absolues : indépendant du passage et du lecteur.
export const ALIGNMENT_KEY = 'pjc.pedagogie.scoreAlign';
export function readScoreAlignment(path, storage = null) {
  try {
    storage ??= globalThis.localStorage;
    const value = JSON.parse(storage?.getItem(ALIGNMENT_KEY) || '{}')[path];
    return value && Number.isFinite(value.beatSeconds) && value.beatSeconds > 0 && Number.isFinite(value.downbeatSeconds) ? value : null;
  } catch { return null; }
}
export function writeScoreAlignment(path, value, storage = null) {
  try {
    storage ??= globalThis.localStorage;
    const all = JSON.parse(storage?.getItem(ALIGNMENT_KEY) || '{}');
    if (value) all[path] = value; else delete all[path];
    storage?.setItem(ALIGNMENT_KEY, JSON.stringify(all));
  } catch { /* Le calage courant reste utilisable sans stockage. */ }
}
export function shiftedAlignment(score, previous, { factor = 1, beats = 0 } = {}) {
  const beatSeconds = (previous?.beatSeconds || score.meter.beatSeconds) / factor;
  const downbeatSeconds = (previous?.downbeatSeconds ?? score.origin) + beats * beatSeconds;
  return { beatSeconds, downbeatSeconds };
}
