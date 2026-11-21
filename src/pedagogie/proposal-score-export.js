// L'export utilise les IPC de fichiers existants ; la sélection de destination est injectable
// pour vérifier le parcours sans ouvrir de dialogue natif pendant les essais isolés.
import { proposalScoreMusicXML } from './proposal-score-musicxml.js';
export async function exportProposalScore(score, { title = 'Partition', files = globalThis.window?.electronAPI?.files } = {}) {
  if (!files?.saveDialog || !files?.writeFile) throw new Error('L’export est indisponible dans cet environnement.');
  const start = score.bars[0]?.startSeconds || 0;
  const end = score.bars.at(-1)?.startSeconds + 4 * score.meter.beatSeconds;
  const filename = title.replace(/[\\/:*?"<>|]/g, '-');
  const destination = await files.saveDialog({
    defaultPath: `${filename}-${start.toFixed(1)}-${end.toFixed(1)}.musicxml`,
    filters: [{ name: 'MusicXML', extensions: ['musicxml'] }],
  });
  if (!destination) return null;
  await files.writeFile(destination, proposalScoreMusicXML(score, { title }));
  return destination;
}
