// Les deux lectures du même appui peuvent se chevaucher ou démarrer à quelques images d'écart.
export function mergeTutorialNotes(notes = []) {
  const sorted = notes.filter((n) => Number.isInteger(n?.midi) && n.midi >= 21 && n.midi <= 108
    && Number.isFinite(n.start) && n.start >= 0).sort((a, b) => a.start - b.start);
  const lastByPitch = new Map();
  const merged = [];
  for (const note of sorted) {
    const end = Number.isFinite(note.end) && note.end > note.start ? note.end : note.start + 0.12;
    const last = lastByPitch.get(note.midi);
    const distinctBar = last?.rollBar && note.rollBar && note.start >= last.end;
    if (last && !distinctBar && note.start - last.start <= 0.060000001) {
      last.end = Math.max(last.end, end);
      if (!last.hand) last.hand = note.hand;
    } else {
      const event = { ...note, end };
      merged.push(event);
      lastByPitch.set(note.midi, event);
    }
  }
  return merged;
}
