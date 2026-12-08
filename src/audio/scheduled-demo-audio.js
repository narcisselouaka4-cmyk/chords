// Voix réservées au rejeu. Les relâchements sont programmés sur un gain
// distinct de l'enveloppe d'attaque pour pouvoir les déplacer sans la refaire.
export function createScheduledVoices({ context, destination, startVoice }) {
  const output = context.createGain();
  output.connect(destination);
  let held = new Map();
  let sustained = new Map();
  let pedal = false;
  let future = [];

  const now = () => context.currentTime * 1000;

  function cancelAfter(at) {
    // Une refrappe peut avoir remplacé une voix dans la fenêtre d'anticipation.
    // Revenir en arrière dans l'ordre inverse restitue aussi les doigts et la pédale.
    while (future.length && future.at(-1).at > at) {
      const entry = future.pop();
      for (const undo of entry.undo.reverse()) undo();
      ({ held, sustained, pedal } = entry);
    }
    future = [];
  }

  function start(note, velocity, when, undo) {
    const gate = context.createGain();
    gate.connect(output);
    const voice = startVoice(note, velocity, gate, when);
    const dispose = () => {
      for (const source of voice.oscillators) {
        source.stop(context.currentTime);
        source.disconnect();
      }
      for (const gain of voice.gains) gain.disconnect();
      voice.masterGain.disconnect();
      voice.filter?.disconnect();
      gate.disconnect();
    };
    undo.push(dispose);
    return { gate, dispose };
  }

  function release(voice, when, seconds, undo = []) {
    const { gate, dispose } = voice;
    gate.gain.setValueAtTime(1, when);
    gate.gain.exponentialRampToValueAtTime(0.001, when + seconds);
    gate.gain.setValueAtTime(0, when + seconds);
    // Le minuteur ne fait que libérer les nœuds, après l'extinction du son.
    const end = when + seconds + 0.1;
    let cleanup;
    const collect = () => {
      const remaining = end * 1000 - now();
      if (remaining > 0) cleanup = setTimeout(collect, Math.max(16, remaining));
      else dispose();
    };
    cleanup = setTimeout(collect, Math.max(16, end * 1000 - now()));
    undo.push(() => {
      clearTimeout(cleanup);
      gate.gain.cancelScheduledValues(when);
    });
  }

  function send(type, a, b, at) {
    if (type !== 'sustain' && (!Number.isInteger(a) || a < 0 || a > 127)) return;
    const currentTime = now();
    while (future.length && future[0].at <= currentTime) future.shift();
    const when = at / 1000;
    const undo = [];
    if (at > currentTime) future.push({ at, undo, held: new Map(held), sustained: new Map(sustained), pedal });
    if (type === 'noteOn') {
      const previous = held.get(a) || sustained.get(a);
      if (previous) release(previous, when, 0.05, undo);
      const velocity = Number.isFinite(b) && b >= 0 && b <= 1 ? b : 0.8;
      if (velocity > 0) held.set(a, start(a, velocity, when, undo));
      else held.delete(a);
      sustained.delete(a);
    } else if (type === 'noteOff') {
      const voice = held.get(a);
      if (!voice) return;
      held.delete(a);
      if (pedal) sustained.set(a, voice);
      else release(voice, when, 0.3, undo);
    } else if (type === 'sustain') {
      pedal = a;
      if (!pedal) {
        for (const voice of sustained.values()) release(voice, when, 0.34, undo);
        sustained.clear();
      }
    }
  }

  function stop(at) {
    cancelAfter(at);
    const when = at / 1000;
    for (const voice of held.values()) release(voice, when, 0.3);
    for (const voice of sustained.values()) release(voice, when, 0.34);
    held.clear();
    sustained.clear();
    pedal = false;
  }

  return {
    now, send, cancelAfter, stop,
    setMuted: (muted) => { output.gain.value = muted ? 0 : 1; },
  };
}
