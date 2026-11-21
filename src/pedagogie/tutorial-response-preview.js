// L'aperçu reste du texte brut ; aucun contenu de réponse n'est interprété comme du HTML.
export function tutorialResponsePreview(content, limit = 160) {
  const text = String(content || '')
    .replace(/```[^\n]*\n?/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim();
  const letters = Array.from(text);
  return letters.length > limit ? letters.slice(0, Math.max(0, limit - 1)).join('') + '…' : text;
}
