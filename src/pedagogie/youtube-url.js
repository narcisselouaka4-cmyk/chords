/** Identifiant d'une vidéo YouTube individuelle, sans chaîne ni playlist. */
export function youtubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!/^https?:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)\//i.test(text) || /[\s\\]/.test(text)) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  let id;
  if (url.hostname === 'youtu.be') {
    id = /^\/([\w-]{11})\/?$/.exec(url.pathname)?.[1];
  } else if (url.pathname === '/watch' && url.searchParams.getAll('v').length === 1) {
    id = url.searchParams.get('v');
  } else {
    id = /^\/shorts\/([\w-]{11})\/?$/.exec(url.pathname)?.[1];
  }
  return /^[\w-]{11}$/.test(id || '') ? id : null;
}
