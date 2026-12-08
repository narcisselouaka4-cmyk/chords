import { analyzeTutorialCover } from '../../pedagogie/cover-analysis.js';
import { techniqueFamily } from '../../pedagogie/cover-techniques.js';
import { readCopilotContext, resolveAttachmentContext } from '../../pedagogie/copilot-context.js';
import { mergeTutorialNotes } from '../../pedagogie/tutorial-note-events.js';
import { guessHands } from '../../pedagogie/teacher-notes.js';
import { coverTechniqueTime, coverTechniqueTooltip } from '../../pedagogie/cover-technique-explanations.js';
import { transposeCoverAnalysis } from '../../pedagogie/cover-transposition.js';

const LABEL_GAP = 6;
const coverHand = (hand) => hand?.startsWith('l') ? 'lh' : hand?.startsWith('r') ? 'rh' : null;

function lastStarted(items, seconds) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (items[middle].start <= seconds) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

export function coverNoteColors(notes, techniques, { seconds, shift = 0, hand, isShown }) {
  const colors = new Map();
  const wanted = coverHand(hand);
  for (let index = lastStarted(notes, seconds); index >= 0 && notes[index].lastRelease > seconds; index--) {
    const note = notes[index];
    const midi = note.midi + shift;
    if (note.end <= seconds || (wanted && note.hand !== wanted) || (isShown && !isShown(midi))) continue;
    const technique = techniques.find((item) => (item.scope === 'both' || item.scope === note.hand)
      && item.keys.includes(note.midi));
    if (!colors.has(midi) || technique) colors.set(midi, technique ? techniqueFamily(technique.id) : '');
  }
  return colors;
}

/**
 * Allume les touches jouées (`painted` : touche → famille déjà posée, mis à jour). Toute note
 * jouée est allumée ; celle qui relève d'une technique prend en plus la couleur de sa famille.
 * [Claude] — 2026-12-08 — L'allumage de base avait disparu avec les couleurs de main (25af477) :
 * seules les notes d'une technique s'allumaient.
 */
export function paintCoverKeys(painted, next) {
  for (const node of painted.keys()) {
    if (next.has(node)) continue;
    node.removeAttribute('data-cover-lit');
    node.removeAttribute('data-technique-family');
  }
  for (const [node, family] of next) {
    if (painted.has(node) && painted.get(node) === family) continue;
    node.dataset.coverLit = '';
    if (family) node.dataset.techniqueFamily = family;
    else node.removeAttribute('data-technique-family');
  }
  painted.clear();
  for (const [node, family] of next) painted.set(node, family);
}

export function stabilizedAnchor(previous, target) {
  return previous && Math.abs(target.midi - previous.midi) <= 6 ? previous : target;
}

export function placeTechniqueLabels(labels, width) {
  const clamp = (x, size) => Math.min(width - size / 2, Math.max(size / 2, x));
  const placed = labels.map(({ center, size }) => clamp(center, size));
  if (labels.length < 2) return placed;
  const [left, right] = placed[0] <= placed[1] ? [0, 1] : [1, 0];
  const separation = (labels[left].size + labels[right].size) / 2 + LABEL_GAP;
  if (placed[right] - placed[left] < separation) {
    const middle = (placed[left] + placed[right]) / 2;
    placed[left] = Math.min(width - labels[right].size - LABEL_GAP - labels[left].size / 2,
      Math.max(labels[left].size / 2, middle - separation / 2));
    placed[right] = placed[left] + separation;
  }
  return placed;
}

function prepareReading(context) {
  const analysis = analyzeTutorialCover(context);
  const timelines = new Map([[0, Map.groupBy(analysis.techniques, (item) => item.scope)]]);
  const baseLines = new Map([[0, analysis.baseTimeline || []]]);
  let lastRelease = 0;
  const notes = guessHands(mergeTutorialNotes(context.noteEvents || [])).map((note) => {
    lastRelease = Math.max(lastRelease, note.end);
    return { ...note, lastRelease };
  });
  return { analysis, timelines, baseLines, notes };
}

/** « Bb » → « B♭ » pour l'affichage. */
const typeset = (chord) => chord.replace(/^([A-G])b/, '$1♭').replace(/^([A-G])#/, '$1♯');

export function bindCoverKeyboard({ row, keyboard, video, getFrame }) {
  if (!row || !keyboard || !video) return;
  const doc = row.ownerDocument;
  const panel = row.closest('#keyboard-panel');
  const labels = new Map([...row.children].map((node) => {
    const term = doc.createElement('span');
    const time = doc.createElement('span');
    time.className = 'cover-technique-time';
    node.replaceChildren(term, time);
    return [node.dataset.scope, { node, term, time }];
  }));
  const painted = new Map();
  let source = null;
  let frame = null;
  let svg = null;
  let geometry = null;
  let geometryDirty = true;
  let keyNodes = new Map();
  let visible = false;
  const readings = new WeakMap();
  // Progression du tuto (accord de base et degré), à droite de la barre du clavier, avant les interrupteurs ; la case
  // « Accord » de gauche reste l'accord joué en direct (astra-shell.js).
  const progression = doc.getElementById('keyboard-readout-progression');
  const progressionChord = progression?.querySelector('strong');

  function showBase(span) {
    if (!progressionChord) return;
    const key = span ? `${span.chord}|${span.degree}` : '';
    if ((progression.dataset.base || '') === key) return;
    progression.dataset.base = key;
    progression.hidden = !span;
    if (!span) {
      progressionChord.replaceChildren();
      progression.removeAttribute('title');
      return;
    }
    const degree = doc.createElement('small');
    degree.textContent = span.degree;
    progressionChord.replaceChildren(typeset(span.chord), degree);
    progression.title = 'Progression en cours (accord de base et degré), lue sur la basse de la main gauche';
  }

  const paint = (next) => paintCoverKeys(painted, next);

  function hide() {
    showBase(null);
    if (!visible && !painted.size) return;
    visible = false;
    row.setAttribute('aria-hidden', 'true');
    for (const label of labels.values()) {
      label.node.hidden = true;
      label.item = null;
      label.anchor = null;
    }
    if (painted.size) paint(new Map());
  }

  async function load(entry) {
    const live = readCopilotContext('tutorial');
    const context = live?.path === entry.path ? live : await resolveAttachmentContext({
      kind: 'tutorial', status: 'ready', ref: { path: entry.path },
    });
    if (source !== entry || !context) return;
    if (!Array.isArray(context.noteEvents)) return;
    let data = readings.get(context.noteEvents);
    if (!data) {
      data = prepareReading(context);
      readings.set(context.noteEvents, data);
    }
    entry.data = data;
    schedule();
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(update);
  }

  function invalidateGeometry() {
    geometryDirty = true;
    schedule();
  }

  function update() {
    frame = null;
    const playing = getFrame();
    if (!playing || panel.classList.contains('collapsed')) {
      hide();
      return;
    }
    if (source?.path !== playing.path || source?.identity !== playing.identity) {
      hide();
      source = { path: playing.path, identity: playing.identity };
      void load(source).catch((error) => console.warn('[Pédagogie] Techniques du clavier indisponibles :', error));
    }
    if (!source.data) return;
    const { analysis, timelines, baseLines, notes } = source.data;
    schedule();
    const { seconds, shift = 0 } = playing;
    const hand = coverHand(playing.hand);
    if (!Number.isFinite(seconds)) { hide(); return; }
    if (!timelines.has(shift)) {
      const view = transposeCoverAnalysis(analysis, shift);
      timelines.set(shift, Map.groupBy(view.techniques.map((item, i) => ({ ...item, keys: analysis.techniques[i].keys })), (item) => item.scope));
      baseLines.set(shift, view.baseTimeline || []);
    }
    const spans = baseLines.get(shift);
    const span = spans[lastStarted(spans, seconds)];
    showBase(!playing.videoOnly && span && span.end > seconds ? span : null);
    const active = [];
    let visibilityChanged = false;
    for (const [scope, label] of labels) {
      const items = timelines.get(shift).get(scope) || [];
      const item = items[lastStarted(items, seconds)];
      const visible = Boolean(!playing.videoOnly && item && item.end > seconds && (!hand || scope === 'both' || scope === hand));
      if (visible) active.push({ item, label });
      if (label.node.hidden === visible) {
        label.node.hidden = !visible;
        visibilityChanged = true;
      }
      if (!visible) { label.item = null; label.anchor = null; }
    }
    if (visible !== (active.length > 0) || row.getAttribute('aria-hidden') !== String(!active.length)) {
      visible = active.length > 0;
      row.setAttribute('aria-hidden', String(!visible));
    }
    const keyboardSvg = keyboard.firstElementChild;
    const layoutChanged = geometryDirty || svg !== keyboardSvg;
    if (layoutChanged) {
      svg = keyboardSvg;
      geometryDirty = false;
      const { left, width } = row.getBoundingClientRect();
      keyNodes = new Map([...keyboard.querySelectorAll('.note[data-midi]')].map((node) => [Number(node.dataset.midi), node]));
      geometry = { width, left, midis: [...keyNodes.keys()].sort((a, b) => a - b) };
    }
    const { left, width, midis } = geometry;
    let place = layoutChanged || visibilityChanged;
    const sizing = active.map(({ item, label }) => {
      if (layoutChanged || label.item !== item || label.shift !== shift) {
        place = true;
        const keys = item.keys.map((midi) => midi + shift);
        const keyCenter = (midi) => {
          const clipped = Math.min(midis.at(-1), Math.max(midis[0], midi));
          const box = keyNodes.get(clipped)?.querySelector('.piano-key')?.getBoundingClientRect();
          return box ? box.left - left + box.width / 2 : width / 2;
        };
        const low = Math.min(...keys);
        const high = Math.max(...keys);
        const target = keys.length ? { midi: (low + high) / 2, center: (keyCenter(low) + keyCenter(high)) / 2 }
          : { midi: (midis[0] + midis.at(-1)) / 2, center: width / 2 };
        label.anchor = stabilizedAnchor(layoutChanged || label.shift !== shift ? null : label.anchor, target);
        if (label.item !== item) {
          label.term.textContent = item.term;
          label.time.textContent = coverTechniqueTime(item);
          label.node.title = coverTechniqueTooltip(item);
          label.node.dataset.techniqueFamily = techniqueFamily(item.id);
        }
        label.item = item;
        label.shift = shift;
        label.size = label.node.getBoundingClientRect().width;
      }
      return { center: label.anchor.center, size: label.size };
    });
    if (place) {
      const positions = placeTechniqueLabels(sizing, width);
      active.forEach(({ label }, index) => {
        const left = `${positions[index]}px`;
        if (label.node.style.left !== left) label.node.style.left = left;
      });
    }
    // [Claude] — 2026-12-08 — Touches, étiquettes de technique et progression seulement pendant le rejeu
    // du Copilote (Narcisse) : la vidéo seule n'affiche rien sur le clavier.
    paint(playing.videoOnly ? new Map()
      : new Map([...coverNoteColors(notes, active.map(({ item }) => item), playing)]
        .filter(([midi]) => keyNodes.has(midi)).map(([midi, family]) => [keyNodes.get(midi), family])));
  }

  for (const type of ['playing', 'pause', 'seeked', 'ended', 'emptied', 'ratechange']) video.addEventListener(type, schedule);
  for (const type of ['copilot-example-state', 'copilot-example-progress', 'app-switch-training-view', 'app-switch-tab']) {
    doc.addEventListener(type, schedule);
  }
  new MutationObserver(schedule).observe(panel, { attributes: true, attributeFilter: ['class'] });
  const resize = new ResizeObserver(invalidateGeometry);
  resize.observe(row);
  resize.observe(keyboard);
  keyboard.addEventListener('scroll', invalidateGeometry);
}
