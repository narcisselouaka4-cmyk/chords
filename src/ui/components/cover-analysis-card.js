import { clock } from '../../pedagogie/tutorial-moment.js';
import { techniqueFamily } from '../../pedagogie/cover-techniques.js';
import { coverTechniqueTime, coverTechniqueTooltip } from '../../pedagogie/cover-technique-explanations.js';

const SHORT_GESTURES = new Set(['ostinato', 'octaves', 'shell-voicing', 'grace-notes', 'arpeggio', 'repeated-note']);

function orderedBase({ base = [], order }) {
  const chords = [...base].sort((a, b) => b.seconds - a.seconds);
  if (!order?.length) return chords;
  return [...order.map((degree) => chords.find((chord) => chord.degree === degree)).filter(Boolean),
    ...chords.filter((chord) => !order.includes(chord.degree))];
}

export function renderCoverAnalysis(doc, analysis, navigate) {
  const make = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const panel = make('section', 'cover-analysis');
  panel.setAttribute('aria-label', 'Analyse du jeu');
  const row = (title) => {
    const section = make('div', 'cover-analysis-row');
    const values = make('div', 'cover-analysis-values');
    section.append(make('h3', '', title), values);
    panel.append(section);
    return values;
  };
  const keys = row('Tonalité');
  const mainKey = make('strong', '', analysis.key?.name || 'Indéterminée');
  if (analysis.key?.originalName) mainKey.title = `Original : ${analysis.key.originalName}`;
  keys.append(mainKey);
  for (const part of analysis.keys || analysis.parts) {
    if (!part.key || part.key.name === analysis.key?.name) continue;
    const otherKey = make('span', 'cover-other-key', `${part.key.name} de ${clock(part.start)} à ${clock(part.end)}`);
    if (part.key.originalName) otherKey.title = `Original : ${part.key.originalName}`;
    keys.append(otherKey);
  }
  const base = row('Accords de base');
  for (const { chord, degree, originalChord } of orderedBase(analysis)) {
    const chip = make('span', 'cover-chord', chord);
    if (originalChord) chip.title = `Original : ${originalChord}`;
    chip.append(make('small', '', degree));
    base.append(chip);
  }
  if (!base.childElementCount) base.append(make('span', '', 'Indéterminés'));
  if (analysis.harmonyLimit) panel.append(make('p', 'cover-other-key', analysis.harmonyLimit));

  if (analysis.parts.length) {
    const plan = make('div', 'cover-plan');
    plan.setAttribute('role', 'group');
    plan.setAttribute('aria-label', 'Plan de la vidéo');
    for (const part of analysis.parts) {
      // La tonalité n'est rappelée que si la partie module : sinon « · Ré » se répète sur chaque case.
      const shortKey = part.key && part.key.name !== analysis.key?.name ? part.key.name.split(' ')[0] : '';
      const name = shortKey ? `${part.name} · ${shortKey}` : part.name;
      const button = make('button', 'cover-part', name);
      button.type = 'button';
      button.style.flexGrow = String(part.end - part.start);
      button.dataset.key = String(Math.max(0, analysis.bases.findIndex(({ key }) => key.name === part.key?.name)) % 4);
      const other = part.key?.name !== analysis.key?.name && analysis.bases.find(({ key }) => key.name === part.key?.name);
      const chords = other && orderedBase(other).map(({ chord, degree }) => `${chord} (${degree})`).join(' · ');
      button.title = [`${part.name} · ${part.key?.name || 'Tonalité indéterminée'} · ${clock(part.start)}–${clock(part.end)}`, part.reason, chords].filter(Boolean).join('\n');
      button.setAttribute('aria-label', button.title);
      button.disabled = !analysis.path;
      button.addEventListener('click', () => navigate({ path: analysis.path, start: part.start }));
      plan.append(button);
    }
    panel.append(plan);
  }
  const techniques = row('Techniques');
  for (const technique of analysis.displaySummary ?? analysis.summary.filter((t) => !SHORT_GESTURES.has(t.id))) {
    const first = technique.occurrences[0];
    if (!first) continue;
    const button = make('button', 'cover-technique', technique.term);
    button.type = 'button';
    button.title = [coverTechniqueTime(first), coverTechniqueTooltip(first)].filter(Boolean).join('\n');
    button.dataset.techniqueFamily = techniqueFamily(technique.id);
    button.disabled = !analysis.path;
    button.addEventListener('click', () => navigate({
      path: analysis.path, start: first.start, end: Math.min(analysis.duration, first.start + 8),
    }));
    techniques.append(button);
  }
  if (!techniques.childElementCount) techniques.append(make('span', 'cover-other-key', analysis.fromSound
    ? 'Notes lues au son : techniques non nommées' : 'Aucune technique identifiée'));
  return panel;
}
