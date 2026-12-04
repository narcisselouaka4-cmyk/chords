import { goToPlayback } from '../audio/now-playing.js';
import { isMp4Name } from './tutorial-library.js';

async function openTutorial(tab, path, importer) {
  if (!isMp4Name(path)) throw new Error('Choisis un tutoriel MP4.');
  const files = globalThis.window?.electronAPI?.files;
  if (!await files?.stat?.(path)) throw new Error('La vidéo du tutoriel est introuvable.');
  goToPlayback(tab);
  return importer(path);
}

export async function sendToAnalysis(path) {
  const { importAnalysisFile } = await import('../ui/analyzer-tab.js');
  return openTutorial('analysis', path, importAnalysisFile);
}

export async function sendToStudio(path) {
  const { importFile } = await import('../ui/studio-tab.js');
  return openTutorial('studio', path, importFile);
}
