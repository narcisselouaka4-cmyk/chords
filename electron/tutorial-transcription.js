// extractTrackAudio produit du PCM 16 bits stéréo à 44,1 kHz.
// La taille du WAV inclut son en-tête : elle majore légèrement la durée audio.
const PCM_BYTES_PER_SECOND = 44_100 * 2 * 2;
const MIN_LANGUAGE_PROBABILITY = 0.6;

export async function transcribeTutorialAudio(wavPath, { size, model, runTranscriber }) {
  const durationMs = size / PCM_BYTES_PER_SECOND * 1000;
  const timeoutMs = 120_000 + Math.ceil(1.5 * durationMs);
  const args = ['transcribe', wavPath];
  if (model) args.push(`--model=${model}`);

  const detected = await runTranscriber(args, { timeoutMs });
  const detectedLanguage = detected?.language ?? null;
  const languageProbability = Number.isFinite(detected?.languageProbability) ? detected.languageProbability : null;
  const fallback = detected?.ok && languageProbability != null && languageProbability < MIN_LANGUAGE_PROBABILITY;
  const raw = fallback
    ? await runTranscriber([...args, '--language=fr'], { timeoutMs })
      .catch((err) => ({ ok: false, message: err.message }))
    : detected;
  const detection = { detectedLanguage, languageProbability };

  if (!raw?.ok) {
    const reason = raw?.reason === 'MissingDependency' ? 'dependency-missing' : 'failed';
    return { available: false, reason, detail: raw?.message ?? null, ...detection };
  }

  const metadata = { language: raw.language ?? null, model: raw.model ?? null, ...detection };
  return Array.isArray(raw.segments) && raw.segments.length
    ? { available: true, segments: raw.segments, ...metadata }
    : { available: false, reason: 'no-speech', ...metadata };
}
