// TEMPORAIRE (Narcisse, 22/11) : outil de superposition, à retirer.
import { resumeAudio } from '../audio/simple-synth.js';
import { createDemoPlayer } from '../exercise-demo-player.js';
import { replayTimeAt, replayLinkReason } from '../ui/components/tutorial-replay-link.js';
import { videoTimeAt } from './example-transport.js';
import './dev-superposition.css';

export function bindDevSuperposition({ root, video, getPath, unlink, onStop }) {
  const menu = root.querySelector('#pedagogie-options-menu');
  const button = document.createElement('button');
  button.type = 'button'; button.setAttribute('role', 'menuitem');
  const label = 'Superposer pianiste + Copilote (outil temporaire)';
  menu.append(button);
  let replay = null, panel = null, interval = null, saved = null, player = null, attempt = null;
  let offset = 0, balance = .5, samples = [], total = { sum: 0, count: 0, max: 0 }, timers = new Map(), timerId = 0;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  const paint = () => {
    const reason = !replay ? 'Aucun rejeu de cette vidéo' : replayLinkReason(replay.example, getPath());
    button.disabled = Boolean(reason); button.textContent = label + (reason ? ` — ${reason}` : '');
  };
  const virtualNow = () => (replayTimeAt(replay.example, video.currentTime) - offset / 1000) * 1000;
  function pause() {
    player?.pause();
    video.pause();
  }
  function stop() {
    attempt = null;
    if (!saved && !player && !panel) return;
    clearInterval(interval); interval = null; player?.stop(); player = null; timers.clear();
    video.pause();
    if (saved) { video.muted = saved.muted; video.volume = saved.volume; video.playbackRate = saved.rate; saved = null; }
    panel?.remove(); panel = null;
    onStop?.();
  }
  button.addEventListener('click', async () => {
    stop(); unlink(); emit('copilot-stop-example');
    const pending = {};
    attempt = pending;
    try { await resumeAudio(); }
    catch { button.title = 'Le son ne peut pas être démarré'; return; }
    if (attempt !== pending) return;
    saved = { muted: video.muted, volume: video.volume, rate: video.playbackRate };
    video.muted = false; video.volume = 1 - balance; video.playbackRate = 1;
    video.currentTime = videoTimeAt(replay.example, 0); offset = 0; samples = []; total = { sum: 0, count: 0, max: 0 };
    panel = document.createElement('section'); panel.className = 'pedagogie-dev-superposition';
    panel.innerHTML = `<strong>Superposition temporaire</strong><output aria-live="polite"></output>
      <label>Décalage Copilote (ms) <input data-offset type="range" min="-200" max="200" step="10" value="0"><span>0 ms</span></label>
      <label>Balance pianiste / Copilote <input data-balance type="range" min="0" max="1" step="0.05" value="0.5"></label>
      <p>Les pauses raccourcies du pianiste font sauter la vidéo. Écart de programmation, hors latence audio matérielle.</p>
      <button type="button">Arrêter</button>`;
    root.append(panel); panel.querySelector('button').addEventListener('click', stop);
    panel.querySelector('[data-offset]').addEventListener('input', (e) => {
      offset = Number(e.target.value); panel.querySelector('label span').textContent = `${offset} ms`;
    });
    panel.querySelector('[data-balance]').addEventListener('input', (e) => {
      balance = Number(e.target.value); video.volume = 1 - balance;
    });
    // Une file de notes est interrogée toutes les 4 ms depuis l'horloge vidéo, sans horloge audio concurrente.
    // Les écarts sont mesurés au déclenchement des callbacks, avant la sortie son / MIDI.
    player = createDemoPlayer({
      now: virtualNow,
      setTimer(fn, ms) { const id = ++timerId; timers.set(id, { fn, at: virtualNow() + ms }); return id; },
      clearTimer(id) { timers.delete(id); },
      send(type, a, b) { emit('pedagogie-dev-note', { type, a, b: type === 'noteOn' ? b * balance : b }); },
      onEnd: () => { if (interval) stop(); },
    });
    let videoStarted = false;
    video.play().then(
      () => { videoStarted = true; },
      () => { if (attempt === pending) stop(); },
    );
    player.play(replay.example, { tempo: replay.example.tempo || 60, startDelay: 0 });
    interval = setInterval(() => {
      if (!videoStarted || video.paused || video.seeking) return;
      const marker = replay.example.markers?.find((m) => video.currentTime >= m.videoStart && video.currentTime < m.videoEnd);
      if (marker) { video.currentTime = marker.videoEnd; return; }
      const at = virtualNow(), wall = performance.now();
      for (const [id, task] of [...timers]) if (task.at <= at) {
        const error = Math.abs(at - task.at);
        total.sum += error; total.count += 1; total.max = Math.max(total.max, error);
        timers.delete(id); samples.push({ wall, error }); task.fn();
        if (!panel) return;
      }
      samples = samples.filter((s) => wall - s.wall < 1000);
      const mean = samples.reduce((sum, s) => sum + s.error, 0) / (samples.length || 1);
      const max = Math.max(0, ...samples.map((s) => s.error));
      panel.querySelector('output').textContent = `Écart : moyenne ${mean.toFixed(1)} ms · max ${max.toFixed(1)} ms (dernière seconde)`;
      panel.dataset.mean = mean; panel.dataset.max = max;
      panel.dataset.totalMean = total.sum / (total.count || 1); panel.dataset.totalMax = total.max;
      emit('copilot-example-frame', { id: replay.id, position: at / 1000 });
    }, 4);
  });
  video.addEventListener('pause', () => { if (player?.isPlaying()) player.pause(); });
  video.addEventListener('playing', () => {
    queueMicrotask(() => { if (!video.paused && player?.isPaused()) player.resume(); });
  });
  video.addEventListener('ended', stop);
  video.addEventListener('seeked', () => {
    if (player && replay) player.seek(virtualNow() / 1000 * (replay.example.tempo || 60) / 60);
  });
  document.addEventListener('pedagogie-replay-available' , ({ detail }) => {
    if (detail.path !== getPath()) return;
    if (replay?.id !== detail.id) { stop(); replay = detail; } paint();
  });
  paint();
  return { pause, stop, isActive: () => Boolean(panel), reset() { stop(); replay = null; paint(); } };
}
