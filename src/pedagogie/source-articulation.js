// Raccords de phrase, indépendants des barres de mesure et du style.
// On ne comble qu'un quasi-contact confirmé à l'image ET au son, jamais un
// silence ou un détaché net. La petite marge de jeu est une articulation
// calculée, distincte d'une durée effectivement transcrite.

const round3 = (n) => Math.round(n * 1000) / 1000;
const hand = (n) => /^(lh|left|l)$/i.test(n.hand) ? 'lh' : /^(rh|right|r)$/i.test(n.hand) ? 'rh' : null;

export const SOURCE_LINK_DEFAULTS = {
  together: 0.06,
  maxInterval: 12,
  maxSoundGap: 0.025,
  maxVisualGap: 0.08,
  minGateShare: 0.75,
  maxExtension: 0.04,
  overlap: 0.008,
};

/**
 * @param {object[]} notes - notes sur l'horloge image, après recoupement
 * @param {Map<object, object>} heard - note → note audio, paires déjà alignées
 * @returns {Map<object, {end: number, to: number, midi: number, overlap: number}>}
 * Aucun objet d'entrée n'est modifié. Sans deux attaques audio concordantes,
 * le raccord reste inconnu. Une autre attaque de la même voix fait obstacle :
 * on ne la saute pas pour chercher plus loin une note qui conviendrait.
 */
export function sourcePhraseLinks(notes, heard, options = {}) {
  const o = { ...SOURCE_LINK_DEFAULTS, ...options };
  const links = new Map();
  const sorted = notes.filter((n) => Number.isFinite(n.start) && Number.isFinite(n.end))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);
  const tracks = new Map([[null, sorted], ['lh', []], ['rh', []]]);
  const nextSame = new Map();
  const lastPitch = new Map();
  for (let i = sorted.length - 1; i >= 0; i--) {
    nextSame.set(sorted[i], lastPitch.get(sorted[i].midi));
    lastPitch.set(sorted[i].midi, sorted[i]);
  }
  for (const n of sorted) if (hand(n)) tracks.get(hand(n)).push(n);
  for (const n of sorted) {
    const s = heard.get(n);
    if (!s || !(s.end > s.start)) continue;
    const track = tracks.get(hand(n));
    let lo = 0; let hi = track.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (track[mid].start <= n.start + o.together) lo = mid + 1;
      else hi = mid;
    }
    if (lo === track.length) continue;
    const first = track[lo].start;
    const attack = [];
    for (let i = lo; i < track.length && track[i].start <= first + o.together; i++) attack.push(track[i]);
    const target = attack.sort((a, b) => Math.abs(a.midi - n.midi) - Math.abs(b.midi - n.midi) || a.start - b.start)[0];
    if (target.midi === n.midi || Math.abs(target.midi - n.midi) > o.maxInterval) continue;
    const t = heard.get(target);
    if (!t || t.start <= s.start) continue;
    const visualGap = (target.imageStart ?? target.start) - (n.imageEnd ?? n.end);
    const soundGap = t.start - s.end;
    if (visualGap > o.maxVisualGap + 1e-9 || soundGap > o.maxSoundGap + 1e-9) continue;
    if ((s.end - s.start) / (t.start - s.start) < o.minGateShare) continue;
    // La même touche ne peut pas se chevaucher avec sa propre refrappe.
    const repeat = nextSame.get(n);
    const end = round3(Math.min(target.start + o.overlap, repeat ? repeat.start - 0.001 : Infinity));
    const extension = end - n.end;
    if (extension < 0.001 || extension > o.maxExtension + 1e-9 || end <= target.start) continue;
    links.set(n, { end, to: target.start, midi: target.midi, overlap: round3(end - target.start) });
  }
  return links;
}
