// m:ss, h:mm:ss et fractions en secondes, dans la question ou dans une réponse.
export const TUTORIAL_TIME_PATTERN = /(^|[^\d:,.])((?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?:[,.](\d+))?)(?![\d:])/g;

export function tutorialTimeSeconds(hours, minutes, seconds, fraction) {
  return Number(hours || 0) * 3600 + Number(minutes) * 60 + Number(seconds) + Number(`0.${fraction || 0}`);
}

export function mentionedTutorialTimes(text) {
  return [...String(text || '').matchAll(TUTORIAL_TIME_PATTERN)]
    .map(([, , , hours, minutes, seconds, fraction]) => tutorialTimeSeconds(hours, minutes, seconds, fraction));
}

export function parseTutorialRange(startText, endText, duration) {
  const parse = (input) => {
    const match = input.trim().match(/^(\d{1,3}):([0-5]\d)(?:[,.](\d{1,3}))?$/);
    return match ? tutorialTimeSeconds(0, ...match.slice(1)) : NaN;
  };
  const start = parse(startText);
  const end = parse(endText);
  return start >= 0 && end > start && end <= duration ? { start, end } : null;
}

export function formatTutorialRangeTime(seconds) {
  const ms = Math.round(seconds * 1000);
  const minutes = Math.floor(ms / 60000);
  const rest = ms % 60000 / 1000;
  return `${minutes}:${rest < 10 ? '0' : ''}${String(rest).replace('.', ',')}`;
}
