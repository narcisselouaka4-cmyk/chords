import assert from 'node:assert/strict';
import { transcribeTutorialAudio } from '../../electron/tutorial-transcription.js';
import { packAnalysis, unpackAnalysis } from './tutorial-memory.js';
import { readTutorial } from './tutorial-reading.js';
import { tutorialPromptEvidence } from './tutorial-prompt-evidence.js';

const wavPath = '/test/speech.wav';
const segments = [{ start: 607.021, end: 613.456, text: 'Keep the top note.' }];
const english = { ok: true, language: 'en', languageProbability: 0.96, model: 'small', segments };
const french = { ...english, language: 'fr', languageProbability: 1, segments: [{ ...segments[0], text: 'Garde la note du dessus.' }] };
const calls = [];

function transcribe(seconds, ...results) {
  calls.length = 0;
  return transcribeTutorialAudio(wavPath, {
    size: seconds * 176_400 + 78, model: 'small',
    runTranscriber: async (args, options) => {
      calls.push({ args, ...options });
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    },
  });
}

const autoArgs = ['transcribe', wavPath, '--model=small'];
const automatic = await transcribe(1800, english);
assert.deepEqual(calls, [{ args: autoArgs, timeoutMs: 2_820_001 }]);
assert.equal(automatic.language, 'en');
assert.equal(automatic.detectedLanguage, 'en');
assert.equal(automatic.languageProbability, 0.96);
assert.deepEqual(automatic.segments, segments);

await transcribe(20, { ...english, languageProbability: 0.6 });
assert.deepEqual(calls, [{ args: autoArgs, timeoutMs: 150_001 }]);

const fallback = await transcribe(600, { ...english, languageProbability: 0.59 }, french);
assert.deepEqual(calls, [
  { args: autoArgs, timeoutMs: 1_020_001 },
  { args: [...autoArgs, '--language=fr'], timeoutMs: 1_020_001 },
]);
assert.equal(fallback.language, 'fr');
assert.equal(fallback.detectedLanguage, 'en');
assert.equal(fallback.languageProbability, 0.59);
assert.deepEqual(fallback.segments, french.segments);

const silence = await transcribe(20, { ...english, segments: [] });
assert.equal(silence.reason, 'no-speech');
const failed = await transcribe(600, { ...english, languageProbability: 0.59 }, new Error('Transcription trop longue.'));
assert.equal(failed.reason, 'failed');
assert.equal(failed.detail, 'Transcription trop longue.');
assert.equal(failed.languageProbability, 0.59);

for (const raw of [automatic, fallback, silence, failed]) {
  const reading = await readTutorial({
    api: { pedagogie: {
      analyzeVideo: async () => ({ ok: true, implemented: false, reason: 'NoKeyboardRows' }),
      transcribeVideo: async () => raw,
    } },
    path: '/test/tutorial.mp4', duration: 1800, signal: new AbortController().signal, report: () => {},
  });
  const { analysis, narration } = unpackAnalysis(packAnalysis({ ...reading, narration: reading.narrationView }));
  assert.equal(analysis.narration.languageProbability, raw.languageProbability);
  const prompt = tutorialPromptEvidence({ duration: 1800, transcript: narration, narration: analysis.narration }).join('\n');
  if (raw === automatic) {
    assert.match(prompt, /Le professeur parle en anglais/);
    assert.ok(prompt.includes('[10:07,0–10:13,5] Keep the top note.'));
  } else if (raw === fallback) {
    assert.match(prompt, /Détection de la langue incertaine/);
  } else if (raw === silence) {
    assert.match(prompt, /aucune parole exploitable/);
  } else {
    assert.deepEqual(narration, []);
    assert.equal(analysis.narration.reason, 'failed');
    assert.equal(analysis.narration.detail, 'Transcription trop longue.');
    assert.match(reading.status.message, /La parole du pianiste n’a pas pu être transcrite/);
    assert.match(prompt, /La transcription a échoué.*Je n’ai pas pu entendre ce qu’il dit/);
  }
}

console.log('Transcription des tutoriels : langue, repli, délai et état communiqué au Copilote vérifiés.');
