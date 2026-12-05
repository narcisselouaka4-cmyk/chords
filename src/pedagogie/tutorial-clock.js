// m:ss, h:mm:ss et fractions en secondes, dans la question ou dans une réponse.
export const TUTORIAL_TIME_PATTERN = /(^|[^\d:,.])((?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:[,.](\d+))?)(?![\d:])/g;

export function tutorialTimeSeconds(hours, minutes, seconds, fraction) {
  return Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction || 0}`);
}

export function mentionedTutorialTimes(text) {
  return [...String(text || '').matchAll(TUTORIAL_TIME_PATTERN)]
    .map(([, , , hours, minutes, seconds, fraction]) => tutorialTimeSeconds(hours, minutes, seconds, fraction));
}
