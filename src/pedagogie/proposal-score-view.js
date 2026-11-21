import { readScoreAlignment, writeScoreAlignment, shiftedAlignment } from './proposal-score-alignment.js';
import { exportProposalScore } from './proposal-score-export.js';
import { videoTimeAt } from './example-transport.js';
// [Claude] — 2026-11-11 — « Partition » sous une prise, une proposition ou un exemple du Copilote.
//
// Pour les pianistes lecteurs : deux portées, les accords au-dessus, ce qui est joué et pas une
// simple liste d'accords. Repliée par défaut ; la gravure (VexFlow) n'est chargée qu'à l'ouverture.
// Ce qui est estimé est dit sous la partition (pulsation, barres de mesure, arrondi, portées) :
// une prise libre n'est jamais présentée comme une partition certaine. La lecture, elle, garde
// le rythme exact et la partition la suit par le temps réel.
import { buildProposalScore, scorePositionAt } from './proposal-score-model.js';
import { proposalChordGrid } from './proposal-chord-grid.js';

const openScores = new Set();
const views = new WeakMap();
const activeScores = new Set();
let enlarged = null;
const liveAlignments = new Map();
export const closeProposalScorePanel = () => enlarged?.close();
const closeEnlarged = closeProposalScorePanel;
if (typeof document !== 'undefined') {
  document.addEventListener('pedagogie-selection-change', closeEnlarged);
  document.addEventListener('app-switch-training-view', closeEnlarged);
}

const node = (tag, className = '', text = '') => { const n = document.createElement(tag); if (className) n.className = className; if (text) n.textContent = text; return n; };

/**
 * Les partitions disponibles pour un résultat : le jeu d'origine, puis chaque proposition ;
 * à défaut, l'exemple seul (accord ou progression nommés).
 * @returns {{label: string, playbackId: string, events: object[], chordLabels: {at: number, name: string}[], key: string}[]}
 */
export function scoreSources(result, { originalId = '', variantIds = [], id = '', notation = 'english' } = {}) {
  if (!result) return [];
  const grid = proposalChordGrid(result, { notation });
  const labelsOf = (rowIndex) => (grid ? grid.columns.map((c) => c.cells[rowIndex]).filter(Boolean).map((cell) => ({ at: cell.at, name: cell.name })) : []);
  const key = result.originalTake?.key || result.example?.source?.key || '';
  const sources = [];
  const variants = Array.isArray(result.variants) && result.variants.length ? result.variants : null;
  if (result.originalTake?.events?.length) {
    const row = grid ? grid.rows.findIndex((r) => r.original) : -1;
    sources.push({ label: 'Ton jeu', playbackId: originalId, events: result.originalTake.events, chordLabels: row >= 0 ? labelsOf(row) : [], key });
  }
  if (variants) {
    variants.forEach((variant, index) => {
      if (!variant?.example?.events?.length) return;
      const row = grid ? grid.rows.findIndex((r) => !r.original && r.variantIndex === index) : -1;
      sources.push({ label: variants.length > 1 ? `Proposition ${index + 1}` : 'Proposition', playbackId: variantIds[index] || '', example: variant.example, timing: variant.example.timing || 'performance', unitsPerSecond: (Number(variant.example.tempo) || 60) / 60, writtenTempo: variant.example.timing === 'written' ? (Number(variant.example.tempo) || 60) : null, events: variant.example.events, chordLabels: row >= 0 ? labelsOf(row) : [], key });
    });
  } else if (result.example?.events?.length) {
    // Exemple nommé : son nom au-dessus de la première mesure.
    const first = result.example.events.find((e) => e.type === 'noteOn');
    // Le marqueur distingue des battues écrites des secondes du jeu ; le lecteur est converti.
    const tempo = Number(result.example.tempo) || 60;
    sources.push({ label: result.example.title || 'Exemple', playbackId: id, example: result.example, events: result.example.events, chordLabels: result.example.title && first ? [{ at: first.time, name: result.example.title }] : [], key, timing: result.example.timing || 'performance', writtenTempo: result.example.timing === 'written' ? tempo : null, unitsPerSecond: tempo / 60 });
  }
  // Le rejeu de la prise porte le même nom que la prise : une seule partition, pas deux onglets jumeaux.
  const seen = new Set();
  return sources.filter((source) => { const twin = `${source.label}|${source.events.length}`; if (seen.has(twin)) return false; seen.add(twin); return true; });
}

/**
 * Le bloc « Partition » (replié), ou null s'il n'y a rien à écrire.
 * @param {object} result toolResult d'une réponse du Copilote
 * @param {{id?: string, originalId?: string, variantIds?: string[], notation?: string, formatChord?: Function}} options
 */
export function renderProposalScore(result, options = {}) {
  for (const previous of activeScores) if (!previous.isConnected) activeScores.delete(previous);
  // À la création du message, vérifie seulement qu'une attaque peut être écrite.
  // La pulsation et les mesures attendent l'ouverture de leur onglet.
  const sources = scoreSources(result, options).filter((source) => source.events.some((e) =>
    (e.type === 'noteOn' || e.type === 'note_on') && (e.velocity ?? 1) > 0 && Number.isInteger(e.note)));
  for (const source of sources) {
    const example = source.example;
    if (options.tutorialPath && example && source.timing !== 'written' && Number.isFinite(videoTimeAt(example, 0))) {
      source.videoExample = example;
      source.events = source.events.map((event) => ({ ...event, time: videoTimeAt(example, event.time / (source.unitsPerSecond || 1)) }));
      source.chordLabels = source.chordLabels.map((label) => ({ ...label, at: videoTimeAt(example, label.at / (source.unitsPerSecond || 1)) }));
    }
  }
  if (!sources.length) return null;
  const details = node('details', 'copilot-score');
  details.append(node('summary', '', 'Partition'));
  const body = node('div', 'copilot-score-body');
  const tabs = node('div', 'copilot-score-tabs');
  tabs.setAttribute('role', 'tablist');
  const sheet = node('div', 'copilot-score-sheet');
  const caption = node('p', 'copilot-score-caption');
  const toolbar = node('div', 'copilot-score-toolbar');
  const enlarge = node('button', '', 'Agrandir la partition');
  enlarge.type = 'button';
  toolbar.append(enlarge);
  body.append(tabs, toolbar, sheet, caption);
  details.append(body);
  const state = { sources, selected: Math.min(sources.length - 1, sources.findIndex((s) => s.label.startsWith('Proposition')) >= 0 ? sources.findIndex((s) => s.label.startsWith('Proposition')) : 0), drawing: null, drawnFor: -1 };
  views.set(details, state);
  activeScores.add(details);
  let alignment = liveAlignments.has(options.tutorialPath) ? liveAlignments.get(options.tutorialPath) : readScoreAlignment(options.tutorialPath);
  let panel = null;
  function closePanel() {
    if (!panel) return;
    details.append(body);
    panel.remove(); panel = null;
    enlarged = null;
    enlarge.textContent = 'Agrandir la partition';
    state.drawing = null;
    void draw();
  }
  enlarge.addEventListener('click', () => {
    if (panel) { closePanel(); return; }
    const host = details.closest('#practice-view-pedagogie, #practice-view-copilot');
    if (!host) return;
    closeEnlarged();
    panel = node('section', 'pedagogie-score-panel');
    panel.setAttribute('aria-label', 'Partition agrandie');
    panel.append(body); host.append(panel);
    enlarged = { close: closePanel };
    enlarge.textContent = 'Réduire';
    details.open = true;
    state.drawing = null;
    void draw();
  });
  const alignmentTools = node('span', 'copilot-score-align');
  const change = (action) => {
    const source = state.sources[state.selected];
    alignment = action === 'reset' ? null : shiftedAlignment(source.score, alignment, action);
    if (options.tutorialPath) {
      liveAlignments.set(options.tutorialPath, alignment);
      writeScoreAlignment(options.tutorialPath, alignment);
    }
    for (const item of state.sources) delete item.score;
    state.drawing = null;
    void draw();
    if (options.tutorialPath) for (const other of activeScores) {
      if (!other.isConnected) { activeScores.delete(other); continue; }
      if (other !== details && views.get(other)?.tutorialPath === options.tutorialPath) views.get(other).refreshAlignment();
    }
  };
  state.tutorialPath = options.tutorialPath;
  state.refreshAlignment = () => { state.drawing = null; void draw(); };
  for (const [label, action] of [['÷2', { factor: 0.5 }], ['×2', { factor: 2 }], ['Premier temps ◀', { beats: -1 }], ['Premier temps ▶', { beats: 1 }], ['Réinitialiser', 'reset']]) {
    const button = node('button', '', label); button.type = 'button';
    button.addEventListener('click', () => change(action)); alignmentTools.append(button);
  }
  const alignmentStatus = node('span', 'copilot-score-alignment-status');
  alignmentStatus.setAttribute('aria-live', 'polite');
  toolbar.append(alignmentTools, alignmentStatus);
  const exportButton = node('button', '', 'Exporter (MusicXML)'); exportButton.type = 'button';
  const exportStatus = node('span', 'copilot-score-export-status'); exportStatus.setAttribute('role', 'status');
  toolbar.append(exportButton, exportStatus);
  exportButton.addEventListener('click', async () => {
    const files = globalThis.window?.electronAPI?.files;
    if (!files?.saveDialog || !files?.writeFile) { exportStatus.textContent = 'L’export est indisponible dans cet environnement.'; return; }
    try {
      const source = state.sources[state.selected];
      const destination = await exportProposalScore(source.score, { title: source.label, files });
      if (!destination) return;
      exportStatus.textContent = 'Partition exportée.';
    } catch (error) { exportStatus.textContent = `L’export a échoué : ${error.message}`; }
  });

  async function draw() {
    if (!details.open) return;
    const selected = state.selected;
    const source = state.sources[selected];
    if (options.tutorialPath && liveAlignments.has(options.tutorialPath) && alignment !== liveAlignments.get(options.tutorialPath)) {
      alignment = liveAlignments.get(options.tutorialPath);
      for (const item of state.sources) delete item.score;
    }
    // Cache propre à chaque source : changer d'onglet ou rouvrir ne réestime pas le jeu.
    source.score ??= buildProposalScore({ ...source, alignment: source.timing === 'written' ? null : alignment });
    alignmentTools.hidden = source.timing === 'written';
    const pulseLabel = alignment && source.timing !== 'written' ? 'Mesures calées par toi' : 'Pulsation estimée';
    alignmentStatus.textContent = `${pulseLabel} · ♩ = ${source.score.meter?.bpm || '—'}`;
    if (source.score.empty) return;
    // [Claude] — 2026-11-12 — Plus léger (Narcisse : « ça prend trop de place ») : la première limite
    // reste lisible d'emblée ; les autres sont repliées sous « Ce qui est estimé », jamais retirées.
    const [head, ...rest] = source.score.limits;
    caption.replaceChildren(document.createTextNode(`${alignment && source.timing !== 'written' ? 'Mesures calées par toi. ' : ''}${head || ''} La lecture garde le rythme exact.`));
    if (rest.length) {
      const more = node('details', 'copilot-score-limits');
      more.append(node('summary', '', 'Ce qui est estimé'), node('span', '', ` ${rest.join(' ')}`));
      caption.append(' ', more);
    }
    caption.classList.toggle('is-uncertain', !source.score.meter.certain);
    [...tabs.children].forEach((button, index) => { button.setAttribute('aria-selected', String(index === state.selected)); button.classList.toggle('is-active', index === state.selected); });
    details.dataset.playbackId = source.playbackId || '';
    try {
      const { drawProposalScore } = await import('./proposal-score-render.js');
      // L'import peut finir après un changement d'onglet ou la fermeture du bloc.
      if (!details.open || state.selected !== selected) return;
      state.drawing = drawProposalScore(sheet, source.score, { formatChord: options.formatChord, scale: panel ? (window.innerHeight <= 850 ? 0.72 : 1) : 0.72 });
      state.drawnFor = selected;
    } catch (err) {
      console.warn('[Copilot] Partition non affichée :', err);
      sheet.replaceChildren(node('p', 'copilot-score-caption', 'La partition n’a pas pu être affichée. La lecture et la grille restent disponibles.'));
      state.drawing = null;
    }
  }
  state.sources.forEach((source, index) => {
    const button = node('button', 'copilot-score-tab', source.label);
    button.type = 'button';
    button.setAttribute('role', 'tab');
    button.addEventListener('click', () => { state.selected = index; state.drawing = null; return draw(); });
    tabs.append(button);
  });
  if (state.sources.length < 2) tabs.hidden = true;
  details.addEventListener('toggle', () => {
    if (options.id) (details.open ? openScores.add(options.id) : openScores.delete(options.id));
    if (details.open) return draw();
  });
  if (options.id && openScores.has(options.id)) { details.open = true; queueMicrotask(draw); }
  return details;
}

/** Suit la lecture : la note en cours est mise en valeur, d'après le temps réel du lecteur. */
export function refreshProposalScores(root, playingId, progress) {
  if (!root) return;
  for (const details of root.querySelectorAll('.copilot-score')) {
    const state = views.get(details);
    if (!state?.drawing) continue;
    const source = state.sources[state.selected];
    const playing = Boolean(playingId) && source.playbackId === playingId && Number.isFinite(progress?.position);
    // La position du lecteur est dans le même repère que les évènements (secondes de la prise).
    const seconds = source.videoExample ? videoTimeAt(source.videoExample, progress?.position) : progress?.position * (source.unitsPerSecond || 1);
    const position = playing ? scorePositionAt(source.score, seconds) : null;
    state.drawing.highlight(position ? position.unit : null);
  }
}
