// [Claude] — 2026-09-24 — Lecteur des démos d'exercice (practice-demo.js).
// Il joue les évènements dans le temps et les confie à `send`, qui les fait
// passer par le même chemin qu'un vrai clavier MIDI (touches, son ou sortie MIDI,
// accord détecté) sans faire avancer l'exercice (voir feedDemoEvent, main.js).
//
// Une même note peut être tenue deux fois (basse d'approche et voicing) : on
// compte les appuis et on ne la relâche qu'au dernier relâchement, sinon la
// première fin couperait la seconde.
//
// [Claude] — 2026-10-03 — Comme un lecteur (Narcisse : « il faudrait un système pour
// pouvoir revenir en arrière manuellement quand le copilote joue, un peu comme sur un
// lecteur ») : pause, reprise, aller à un instant (−5 s). Une reprise au milieu d'un
// accord le rejoue : la pédale est remise dans son état, et les notes tenues à cet
// instant sont rejouées, puis la suite part à son heure.
//
// [Claude] — 2026-10-04 — Narcisse : « quand j'appuie sur pause pour observer un accord
// particulier, il faudrait que le jeu en bas se mette réellement en pause et fige
// l'affichage » ; « si je redescends avec le curseur […], il faudrait que le jeu en bas
// rembobine aussi », sans « cumul d'accords » ; et « un mode sans pédale ». En pause, le son
// s'arrête mais les touches de l'instant restent allumées (`show` / `hide` : la touche sans
// le son) ; aller à un autre instant montre les touches de cet instant, et seulement elles
// (calculées à cet instant, jamais accumulées). Sans la pédale (setPedal), chaque note
// s'arrête quand le doigt se lève.

const START_DELAY_MS = 80;
const AUDIO_LOOKAHEAD_MS = 180;
const AUDIO_TICK_MS = 16;
/** [Claude] — 2026-10-04 — Vitesses de lecture permises (1 : le tempo de la démo). */
const MIN_RATE = 0.25;
const MAX_RATE = 2;
const clampRate = (rate) => {
  const r = Number(rate);
  return Number.isFinite(r) && r > 0 ? Math.min(MAX_RATE, Math.max(MIN_RATE, r)) : 1;
};
const defaultNow = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/**
 * [Claude] — 2026-10-04 — Ce qui sonne à l'instant `at` d'une démo (évènements triés par
 * temps) : les notes tenues (nombre d'appuis, force), celles que la pédale prolonge après
 * leur relâchement, la pédale et le dernier repère d'accord.
 * @param {object[]} events - évènements triés par temps
 * @param {number} at - l'instant, en temps de la démo
 * @param {{inclusive?: boolean}} [options] - inclusive : ce qui tombe pile à `at` compte (ce
 *   qu'on voit à cet instant) ; sinon seul un relâchement pile à `at` compte (une reprise :
 *   les attaques de cet instant partent à leur heure)
 * @returns {{held: Map<number, {count: number, velocity: number}>, sustained: Map<number, number>,
 *   pedal: boolean, lastStep: object|null}}
 */
export function stateAt(events, at, { inclusive = false } = {}) {
  const t = Number(at) || 0;
  const counts = inclusive ? (e) => e.time <= t : (e) => playedBefore(e, t);
  const held = new Map(); // note → { count, velocity }
  const sustained = new Map(); // note → force : relâchée, la pédale la fait encore sonner
  let pedal = false;
  let lastStep = null;
  for (const e of events || []) {
    if (e.time > t) break;
    if (!counts(e)) continue;
    if (e.type === 'sustain') {
      pedal = Boolean(e.value);
      if (!pedal) sustained.clear();
    } else if (e.type === 'step') lastStep = e;
    else if (e.type === 'noteOn') {
      const d = held.get(e.note) || { count: 0, velocity: e.velocity };
      d.count += 1;
      d.velocity = e.velocity;
      held.set(e.note, d);
      sustained.delete(e.note);
    } else if (e.type === 'noteOff') {
      const d = held.get(e.note);
      if (d && --d.count <= 0) {
        held.delete(e.note);
        if (pedal) sustained.set(e.note, d.velocity);
      }
    }
  }
  return { held, sustained, pedal, lastStep };
}

/**
 * Ce qui s'est joué avant une reprise à `at`. Un relâchement pile à cet instant en fait
 * partie : la note ne serait rejouée que pour être aussitôt relâchée.
 */
const playedBefore = (e, at) => e.time < at || (at > 0 && e.time === at && e.type === 'noteOff');

/**
 * Les évènements sans la pédale. [Claude] — 2026-10-04 — Une note tenue au doigt pendant un
 * changement de pédale (rejeu d'un passage du prof : notes d'approche) retrouve sa vraie fin
 * (`withoutPedalAt`) : sans la pédale, chaque note s'arrête quand le doigt se lève.
 */
export function withoutPedal(events) {
  const kept = (events || []).filter((e) => e.type !== 'sustain');
  if (!kept.some((e) => Number.isFinite(e.withoutPedalAt))) return kept;
  // À temps égal, les relâchements d'abord (une touche rejouée à l'instant où elle se lève).
  const rank = (e) => (e.type === 'noteOff' ? 0 : 1);
  return kept
    .map((e, i) => ({ e: Number.isFinite(e.withoutPedalAt) ? { ...e, time: e.withoutPedalAt } : e, i }))
    .sort((a, b) => a.e.time - b.e.time || rank(a.e) - rank(b.e) || a.i - b.i)
    .map(({ e }) => e);
}

/**
 * @param {{
 *   send: (type: 'noteOn'|'noteOff'|'sustain'|'show'|'hide', a: number|boolean, b?: number, audioScheduled?: boolean) => void,
 *   getScheduledAudio?: () => ({now: () => number, send: Function, cancelAfter: Function, stop: Function}|null),
 *   onStep?: (step: number) => void,
 *   onPassing?: (after: number) => void, // accord de passage joué après l'accord `after`
 *   onEnd?: (reason: 'finished'|'stopped') => void,
 *   onStart?: () => void,
 *   setTimer?: (fn: Function, ms: number) => any,
 *   clearTimer?: (id: any) => void,
 *   now?: () => number, // horloge en millisecondes (simulée dans les tests)
 * }} options - `show` / `hide` : allumer / éteindre une touche sans le son.
 * Avec une sortie anticipée, `send` reçoit true en quatrième argument : le son
 * est déjà programmé sur l'horloge de cette sortie (en millisecondes).
 */
export function createDemoPlayer({ send, getScheduledAudio, onStep, onPassing, onEnd, onStart, setTimer = setTimeout, clearTimer = clearTimeout, now = defaultNow }) {
  let timers = [];
  const held = new Map(); // note → nombre d'appuis en cours
  // [Claude] — 2026-10-04 — Touches allumées sans le son (en pause) : note → force.
  const shown = new Map();
  let pedal = false;
  let playing = false; // ça sonne (pas en pause)
  let paused = false;
  let token = null;
  // La démo en cours : ses évènements dans l'ordre du temps (`allEvents`, et `events` :
  // ceux qu'on joue, sans la pédale si on l'a enlevée), sa fin et son tempo.
  let demo = null;
  let withPedal = true;
  // [Claude] — 2026-10-04 — La vitesse (Narcisse : « régler la vitesse selon ce que l'on veut
  // (0,5× ; 0,75× ; 1×…) : ça évite de lui demander à chaque fois de ralentir »).
  let speed = 1;
  // Où en est la lecture : le temps (de la démo) au dernier départ, l'horloge à ce
  // départ, et le temps où elle s'est mise en pause.
  let fromBeat = 0;
  let startedAt = 0;
  let pausedAt = 0;
  // [Claude] — 2026-10-04 — Les évènements programmés et pas encore joués (leur rang dans
  // `demo.events`) : un changement de vitesse ne reprogramme qu'eux, sans rien rejouer.
  let pending = new Set();
  let audio = null;
  let audioTimer;
  let pumpAudio;
  const clock = () => audio ? audio.now() : now();
  const sendVisual = (...event) => {
    if (audio) send(event[0], event[1], event[2], true);
    else send(...event);
  };

  function fire(event, keys = held, emit = sendVisual, visual = true) {
    switch (event.type) {
      case 'noteOn': {
        const count = keys.get(event.note) || 0;
        // Note déjà tenue : on la relâche pour la rejouer (nouvelle attaque).
        if (count > 0) emit('noteOff', event.note);
        emit('noteOn', event.note, event.velocity);
        keys.set(event.note, count + 1);
        break;
      }
      case 'noteOff': {
        const count = keys.get(event.note) || 0;
        if (count <= 1) {
          keys.delete(event.note);
          if (count === 1) emit('noteOff', event.note);
        } else {
          keys.set(event.note, count - 1);
        }
        break;
      }
      case 'sustain':
        if (visual) pedal = Boolean(event.value);
        emit('sustain', Boolean(event.value));
        break;
      case 'step':
        if (visual) onStep?.(event.step);
        break;
      case 'passing':
        if (visual) onPassing?.(event.passing);
        break;
      default:
        break;
    }
  }

  function releaseAll() {
    audio?.stop(clock());
    for (const note of held.keys()) sendVisual('noteOff', note);
    held.clear();
    if (pedal) sendVisual('sustain', false);
    pedal = false;
  }

  /**
   * Montre en silence les touches enfoncées à l'instant `at`, comme pendant le rejeu.
   */
  function showAt(at) {
    const { held: down, lastStep } = stateAt(demo.events, at, { inclusive: true });
    if (lastStep) onStep?.(lastStep.step);
    for (const note of [...shown.keys()].sort((a, b) => a - b)) {
      if (down.has(note)) continue;
      send('hide', note);
      shown.delete(note);
    }
    for (const [note, { velocity }] of [...down].sort((a, b) => a[0] - b[0])) {
      if (shown.has(note)) continue;
      send('show', note, velocity);
      shown.set(note, velocity);
    }
  }

  /** Éteint les touches montrées sans le son. */
  function hideShown() {
    for (const note of [...shown.keys()].sort((a, b) => a - b)) send('hide', note);
    shown.clear();
  }

  function clearTimers() {
    if (audioTimer != null) clearTimer(audioTimer);
    audioTimer = null;
    pumpAudio = null;
    timers.forEach((id) => clearTimer(id));
    timers = [];
  }

  /** Où en est la lecture, en temps de la démo. */
  function positionAt(at) {
    if (!demo) return 0;
    if (paused) return pausedAt;
    if (!playing) return 0;
    return Math.min(demo.endBeat, fromBeat + Math.max(0, at - startedAt) / demo.msPerBeat);
  }
  const position = () => positionAt(clock());

  /** Point commun de départ pour la batterie : phase à l'instant prévu,
   * attente initiale du piano comprise. Les millisecondes sont relatives. */
  function syncPoint(leadMs = 30) {
    const at = clock();
    const delayMs = Math.max(0, leadMs, playing ? startedAt - at : 0);
    const beat = playing && demo
      ? Math.min(demo.endBeat, fromBeat + Math.max(0, at + delayMs - startedAt) / demo.msPerBeat)
      : position();
    return { delayMs, beat };
  }

  function finish() {
    clearTimers();
    releaseAll();
    hideShown();
    playing = false;
    paused = false;
    token = null;
    demo = null;
    audio = null;
    onEnd?.('finished');
  }

  /**
   * Joue la démo en cours à partir du temps `beat`. Ce qui s'est joué avant cet instant
   * donne son état : la pédale, les notes encore tenues (rejouées) et le dernier repère.
   */
  function startFrom(beat, delayMs, notifyStart = false) {
    clearTimers();
    releaseAll();
    hideShown();
    const current = token;
    const { events, endBeat } = demo;
    const at = Math.max(0, Math.min(Number(beat) || 0, endBeat));
    const { held: down, pedal: sustain, lastStep } = stateAt(events, at);
    fromBeat = at;
    startedAt = clock() + delayMs;
    playing = true;
    paused = false;
    if (notifyStart) onStart?.();
    if (!playing || token !== current) return;
    const chase = (keys, emit, visual) => {
      if (lastStep) fire(lastStep, keys, emit, visual);
      if (sustain) fire({ type: 'sustain', value: true }, keys, emit, visual);
      // Une seule attaque par note tenue, même tenue deux fois.
      for (const [note, d] of down) {
        emit('noteOn', note, d.velocity);
        keys.set(note, d.count);
      }
    };
    // Le lecteur vidéo de superposition fournit sa propre horloge et ses minuteurs.
    if (!audio && at > 0) {
      const restore = () => { if (token === current) chase(held, sendVisual, true); };
      if (delayMs > 0) timers.push(setTimer(restore, delayMs));
      else restore();
    }
    pending = new Set();
    events.forEach((e, i) => {
      if (!playedBefore(e, at)) pending.add(i);
    });
    if (audio) scheduleAudio(at > 0 ? chase : null);
    else schedule(at);
  }

  /** Un tic programme d'abord le son ; les callbacks d'interface attendent l'heure de lecture. */
  function scheduleAudio(chase = null) {
    const { events, endBeat, msPerBeat } = demo;
    const queue = [...pending];
    const keys = new Map(held);
    const timeOf = (beat) => startedAt + Math.max(0, beat - fromBeat) * msPerBeat;
    const finishAt = timeOf(endBeat) + 250;
    let audioIndex = 0;
    let visualIndex = 0;
    let chaseAudio = chase;
    let chaseVisual = chase;

    const pump = (at, horizon = AUDIO_LOOKAHEAD_MS) => {
      const until = at + horizon;
      const emitter = (time) => {
        const when = Math.max(time, at);
        return (type, a, b) => audio.send(type, a, b, when);
      };
      if (chaseAudio && startedAt <= until) {
        chaseAudio(keys, emitter(startedAt), false);
        chaseAudio = null;
      }
      while (audioIndex < queue.length) {
        const time = events[queue[audioIndex]].time;
        const when = timeOf(time);
        if (when > until) break;
        // Même horodatage pour toutes les notes de l'accord, même si ce tic arrive en retard.
        const emit = emitter(when);
        do {
          fire(events[queue[audioIndex++]], keys, emit, false);
        } while (events[queue[audioIndex]]?.time === time);
      }

      if (chaseVisual && startedAt <= at) {
        const restore = chaseVisual;
        chaseVisual = null;
        restore(held, sendVisual, true);
        if (pumpAudio !== pump) return;
      }
      while (visualIndex < queue.length && timeOf(events[queue[visualIndex]].time) <= at) {
        const i = queue[visualIndex++];
        pending.delete(i);
        fire(events[i]);
        if (pumpAudio !== pump) return;
      }
      if (at >= finishAt) finish();
    };
    pumpAudio = pump;
    const tick = () => {
      if (pumpAudio !== pump) return;
      audioTimer = null;
      pump(clock());
      if (pumpAudio === pump) audioTimer = setTimer(tick, AUDIO_TICK_MS);
    };
    tick();
  }

  /**
   * [Claude] — 2026-10-04 — Programme ce qui n'a pas encore été joué, depuis l'instant `at`
   * au tempo courant, puis la fin.
   */
  function schedule(at) {
    const current = token;
    const { events, endBeat, msPerBeat } = demo;
    const batches = new Map();
    for (const i of pending) {
      const time = events[i].time;
      if (!batches.has(time)) batches.set(time, []);
      batches.get(time).push(i);
    }
    // L'accord est livré dans le même tour de la boucle, en gardant l'ordre
    // des événements. Tous les délais partent de l'horloge de lecture.
    for (const [time, indices] of batches) {
      timers.push(setTimer(() => {
        if (token !== current) return;
        for (const i of indices) {
          pending.delete(i);
          fire(events[i]);
          if (token !== current) break;
        }
      }, Math.max(0, startedAt + Math.max(0, time - at) * msPerBeat - now())));
    }
    timers.push(setTimer(() => {
      if (token === current) finish();
    }, Math.max(0, startedAt + Math.max(0, endBeat - at) * msPerBeat + 250 - now())));
  }

  /**
   * Joue une démo ({events, beats}) au tempo donné (noires par minute). Une
   * démo en cours est arrêtée d'abord.
   * @param {{tempo?: number, pedal?: boolean, rate?: number}} [options] - pedal : false, sans la
   *   pédale ; rate : la vitesse (0,5 : deux fois plus lent ; de 0,25 à 2)
   * @returns {object} jeton de lecture (pour savoir si c'est toujours elle qui joue)
   */
  function play({ events, beats }, { tempo = 72, pedal: usePedal = true, rate = 1, startDelay = START_DELAY_MS, position = 0, paused: startPaused } = {}) {
    stop(false);
    audio = getScheduledAudio?.() ?? null;
    withPedal = usePedal !== false;
    speed = clampRate(rate);
    const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.time - b.e.time || a.i - b.i).map(({ e }) => e);
    // La durée compte la pédale, même enlevée : le curseur garde la même longueur.
    const endBeat = sorted.reduce((max, e) => Math.max(max, e.time), Number(beats) || 0);
    // Le tempo de la démo, à la vitesse choisie (0,5× : deux fois plus lent, les mêmes notes).
    demo = { allEvents: sorted, events: withPedal ? sorted : withoutPedal(sorted), endBeat, tempo, msPerBeat: 60000 / (tempo * speed) };
    const current = {};
    token = current;
    if (startPaused) {
      paused = true;
      seek(position);
    } else {
      startFrom(position, startDelay, true);
    }
    return current;
  }

  /**
   * Pause : le son s'arrête (tout est relâché, pédale comprise) ; la position est gardée, et
   * les touches de cet instant restent allumées.
   */
  function pause() {
    if (!playing || !demo) return false;
    pausedAt = position();
    clearTimers();
    releaseAll();
    playing = false;
    paused = true;
    showAt(pausedAt);
    return true;
  }

  /** Reprise là où la pause a laissé la lecture. */
  function resume() {
    if (!paused || !demo) return false;
    startFrom(pausedAt, 0, true);
    return true;
  }

  /**
   * Va à un instant (en temps de la démo) : la lecture continue, ou la pause y reste et le
   * clavier montre les touches de cet instant.
   */
  function seek(beat) {
    if (!demo) return false;
    const at = Math.max(0, Math.min(Number(beat) || 0, demo.endBeat));
    if (paused) {
      pausedAt = at;
      showAt(at);
      return true;
    }
    if (!playing) return false;
    startFrom(at, 0);
    return true;
  }

  /**
   * [Claude] — 2026-10-04 — Avec ou sans la pédale (Narcisse : « avec la pédale, il y a une
   * telle flopée de notes qu'on ne distingue pas bien le jeu du prof »). Sans elle, chaque
   * note s'arrête quand le doigt se lève. La lecture continue du même instant ; en pause, le
   * clavier montre les touches enfoncées. (Chaque play() dit le sien, avec la pédale par défaut.)
   */
  function setPedal(on) {
    withPedal = on !== false;
    if (!demo) return false;
    demo.events = withPedal ? demo.allEvents : withoutPedal(demo.allEvents);
    if (playing) startFrom(position(), 0);
    else if (paused) showAt(pausedAt);
    return true;
  }

  /**
   * [Claude] — 2026-10-04 — La vitesse de lecture (0,5× : deux fois plus lent). En lecture,
   * elle change du même instant, sans coupure : rien n'est relâché ni rejoué, la suite est
   * seulement reprogrammée. En pause, elle vaudra à la reprise.
   */
  function setRate(rate) {
    speed = clampRate(rate);
    if (!demo) return false;
    const atTime = clock();
    const at = positionAt(atTime);
    const nextMsPerBeat = 60000 / (demo.tempo * speed);
    if (!playing || (audio && !pumpAudio)) {
      demo.msPerBeat = nextMsPerBeat;
      return true;
    }
    // Le départ attendu (les 80 ms du début) reste attendu.
    const wait = Math.max(0, startedAt - atTime);
    // Une reprise dont l'état n'est pas encore rejoué repart simplement.
    if (wait > 0 && fromBeat > 0) {
      demo.msPerBeat = nextMsPerBeat;
      startFrom(at, wait);
      return true;
    }
    if (audio) {
      const current = pumpAudio;
      // Conserver les attaques et relâchements déjà partis, y compris si
      // l'affichage a pris du retard. Seul l'avenir est annulé et recalculé.
      current(atTime, 0);
      if (pumpAudio !== current) return true;
      audio.cancelAfter(atTime);
    }
    clearTimers();
    demo.msPerBeat = nextMsPerBeat;
    fromBeat = at;
    startedAt = atTime + wait;
    if (audio) scheduleAudio();
    else schedule(at);
    return true;
  }

  /** Arrête la démo : tout est relâché, pédale comprise ; les touches figées s'éteignent. */
  function stop(notify = true) {
    const wasActive = playing || paused;
    clearTimers();
    token = null;
    playing = false;
    paused = false;
    demo = null;
    releaseAll();
    hideShown();
    audio = null;
    if (wasActive && notify) onEnd?.('stopped');
  }

  return {
    play,
    stop,
    pause,
    resume,
    seek,
    setPedal,
    setRate,
    position,
    syncPoint,
    /** Durée de la démo, en temps. */
    duration: () => (demo ? demo.endBeat : 0),
    isPlaying: () => playing,
    isPaused: () => paused,
    /** Elle joue, ou elle est en pause. */
    isActive: () => playing || paused,
    isCurrent: (t) => t != null && t === token,
    /** [Claude] — 2026-10-04 — La pédale est jouée (true), ou enlevée. */
    pedal: () => withPedal,
    /** La vitesse de lecture (1 : le tempo de la démo). */
    rate: () => speed,
    /** La démo en cours a une pédale (qu'on peut enlever). */
    hasPedal: () => Boolean(demo?.allEvents.some((e) => e.type === 'sustain')),
    /** La force d'une touche allumée sans le son (en pause), ou null. */
    shownVelocity: (note) => (shown.has(note) ? shown.get(note) : null),
  };
}
