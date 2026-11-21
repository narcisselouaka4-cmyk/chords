// Le calage est commun aux passages du même tutoriel, dans le repère absolu de la vidéo.
import assert from 'node:assert/strict';
import { buildProposalScore } from './proposal-score-model.js';
import { shiftedAlignment, readScoreAlignment, writeScoreAlignment } from './proposal-score-alignment.js';
const events = Array.from({ length: 32 }, (_, i) => [{ type: 'noteOn', note: 60, time: 20 + i * .2885 }, { type: 'noteOff', note: 60, time: 20.2 + i * .2885 }]).flat();
const base = buildProposalScore({ events, pulse: { beatSeconds: .577, phase: 19.9, confidence: 1 } });
const alignment = shiftedAlignment(base, null, { factor: 2 });
assert.equal(alignment.beatSeconds, .2885);
const moved = shiftedAlignment(base, alignment, { beats: 1 });
assert.equal(moved.downbeatSeconds, alignment.downbeatSeconds + .2885);
for (const part of [events, events.filter((e) => e.time >= 23)]) {
  const score = buildProposalScore({ events: part, alignment: moved });
  assert.ok(score.limits.includes('Mesures calées par toi.'));
  for (const bar of score.bars) assert.ok(Math.abs((bar.startSeconds - moved.downbeatSeconds) / (4 * moved.beatSeconds) - Math.round((bar.startSeconds - moved.downbeatSeconds) / (4 * moved.beatSeconds))) < 1e-8);
}
let content = '{}'; const storage = { getItem: () => content, setItem: (key, value) => { content = value; } };
writeScoreAlignment('tutoriel', moved, storage); assert.deepEqual(readScoreAlignment('tutoriel', storage), moved);
assert.equal(readScoreAlignment('autre', storage), null);writeScoreAlignment('tutoriel', null, storage);assert.equal(readScoreAlignment('tutoriel', storage), null);
assert.equal(readScoreAlignment('tutoriel', { getItem: () => { throw Error(); } }), null);
writeScoreAlignment('tutoriel', moved, { getItem: () => { throw Error(); } });
console.log('Calage : tempo ×2, décalage, mesures absolues entre passages et stockage indisponible vérifiés.');
