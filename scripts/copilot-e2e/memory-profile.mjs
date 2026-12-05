// Linux : npm run build && node scripts/copilot-e2e/memory-profile.mjs
// Le rapport Markdown sort sur stdout. PJC_E2E_KEEP=1 conserve les mesures détaillées.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createTestServer } from './dev-server.mjs';
import { configureMockProvider, launchIsolatedApp } from './isolated-electron.mjs';
import { startMockProvider } from './mock-provider.mjs';
import { createTestRoot, realHome } from './test-root.mjs';

const root = createTestRoot('profil-rss');
const pythonPath = path.join(realHome, '.local', 'lib', 'python3.13', 'site-packages');
process.env.PYTHONPATH ||= pythonPath;
process.env.PYTHONDONTWRITEBYTECODE = '1';
process.env.HF_HUB_OFFLINE = '1';
process.env.TRANSFORMERS_OFFLINE = '1';

function processTree(mainPid) {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,pgid=,rss=,comm=,args='], { encoding: 'utf8' })
    .trim().split('\n').map((line) => {
      const [, pid, ppid, pgid, rss, command, args] = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/);
      return { pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), rss: Number(rss), command, args };
    });
  const group = new Set(rows.filter(({ pgid, pid, args }) => pgid === mainPid || pid === mainPid
    || args.includes(`--database=${path.join(root, 'profile', 'Crashpad')}`)).map(({ pid }) => pid));
  let count;
  do {
    count = group.size;
    for (const { pid, ppid } of rows) if (group.has(ppid)) group.add(pid);
  } while (group.size !== count);
  return rows.filter(({ pid }) => group.has(pid)).map(({ pid, rss, command, args }) => ({
    pid, rss, role: pid === mainPid ? 'main' : /^python/.test(command) ? 'python'
      : args.match(/--type=([\w-]+)/)?.[1] || command,
  }));
}

// Suivi sans conserver de référence forte aux AudioContext de la page.
function installRendererProbe() {
  const audio = [];
  for (const name of ['AudioContext', 'webkitAudioContext']) {
    if (!window[name]) continue;
    window[name] = new Proxy(window[name], {
      construct(target, args, newTarget) {
        const context = Reflect.construct(target, args, newTarget);
        audio.push(new WeakRef(context));
        return context;
      },
    });
  }
  const intervals = new Set();
  const setInterval = window.setInterval;
  window.setInterval = (...args) => {
    const id = setInterval(...args);
    intervals.add(id);
    return id;
  };
  for (const name of ['clearTimeout', 'clearInterval']) {
    const clear = window[name];
    window[name] = (id) => {
      intervals.delete(Number(id));
      return clear(id);
    };
  }
  window.readMemoryProfile = () => ({
    audioCreated: audio.length,
    audioLive: audio.filter((ref) => {
      const context = ref.deref();
      return context && context.state !== 'closed';
    }).length,
    intervals: intervals.size,
    usedHeap: performance.memory?.usedJSHeapSize,
  });
}

const samples = [];
const checkpoints = [];
const started = performance.now();
let phase = 'Démarrage';
let mainPid, timer, app, server, mock, cdp;
let failure;
let questions = 0;
let cycles = 0;
let analyzed = false;
let copilotRequests = 0;
const sample = () => {
  const processes = processTree(mainPid);
  if (!processes.length) return;
  const rss = processes.reduce((total, process) => total + process.rss, 0);
  samples.push({ seconds: (performance.now() - started) / 1000, phase, rss, processes });
};
async function checkpoint(name) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const values = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
  checkpoints.push({
    name, listeners: values.JSEventListeners, nodes: values.Nodes,
    ...(await app.page.evaluate(() => window.readMemoryProfile())),
  });
}
async function rest(name) {
  phase = name;
  await sleep(60000);
  await checkpoint(name);
}

try {
  const mediaDir = path.join(root, 'home', 'PianoJazzChords');
  fs.mkdirSync(mediaDir, { recursive: true });
  const video = path.join(mediaDir, 'accord-do.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x240:r=8:d=6',
    '-f', 'lavfi', '-i', 'aevalsrc=0.15*(sin(2*PI*261.63*t)+sin(2*PI*329.63*t)+sin(2*PI*392*t)):d=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video]);
  server = await createTestServer(root);
  mock = await startMockProvider();
  app = await launchIsolatedApp({
    root, devServer: true, devUrl: server.url,
    onSpawn(child) {
      mainPid = child.pid;
      sample();
      timer = setInterval(() => {
        try { sample(); } catch (error) {
          failure ??= error;
          clearInterval(timer);
        }
      }, 2000);
    },
  });
  const { page } = app;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    const allowed = [new URL(server.url).origin, new URL(mock.url).origin].includes(url.origin)
      || ['blob:', 'data:', 'file:'].includes(url.protocol);
    void (allowed ? request.continue() : request.abort()).catch(() => {});
  });
  await page.evaluateOnNewDocument(installRendererProbe);
  await configureMockProvider(app, { baseUrl: mock.url });
  cdp = await page.createCDPSession();
  await cdp.send('Performance.enable');
  await page.waitForSelector('.tab-btn[data-tab="copilot"]', { visible: true });
  await rest('Repos initial (60 s)');

  phase = 'Copilote (20 questions)';
  await page.click('.tab-btn[data-tab="copilot"]');
  await page.waitForSelector('#copilot-input', { visible: true });
  for (let i = 1; i <= 20; i += 1) {
    const reply = `Voici le conseil de piano simulé numéro ${i}.`;
    mock.enqueue({ text: reply, delayMs: 350 });
    await page.type('#copilot-input', `Question de piano ${i} : comment travailler un accord majeur ?`);
    await page.keyboard.press('Enter');
    await page.waitForFunction((text) => {
      const rows = document.querySelectorAll('#copilot-messages .copilot-message.is-assistant');
      return rows[rows.length - 1]?.textContent.includes(text)
        && document.querySelector('#copilot-send-btn')?.getAttribute('aria-label') === 'Envoyer la question';
    }, { timeout: 20000 }, reply);
    questions += 1;
  }
  copilotRequests = mock.requests.length;
  assert.equal(copilotRequests, 20);
  await checkpoint('Après les questions');

  phase = 'Analyse de la vidéo (6 s)';
  const attached = await page.evaluate(async (file) => (await import('/pedagogie/copilot-attach.js')).attachVideoFile(file), video);
  assert.equal(attached.status, 'processing');
  await page.waitForSelector('.copilot-attachment:is(.is-ready, .is-failed)', { visible: true, timeout: 180000 });
  assert.ok(await page.$('.copilot-attachment.is-ready'),
    await page.$eval('.copilot-attachment', (attachment) => attachment.textContent));
  analyzed = true;
  await checkpoint('Analyse terminée');
  await rest('Repos après analyse (60 s)');

  phase = 'Vue tuto (10 cycles)';
  for (let i = 1; i <= 10; i += 1) {
    await page.click('.copilot-tuto-open .copilot-tuto-btn');
    await page.waitForSelector('.copilot-tuto-back', { visible: true });
    await sleep(1100);
    await checkpoint(`Ouverte ${i}`);
    await page.click('.copilot-tuto-back');
    await page.waitForFunction(() => document.querySelector('#practice-tab')?.dataset.trainingView === 'copilot');
    await sleep(1100);
    await checkpoint(`Fermée ${i}`);
    cycles += 1;
  }
  phase = 'Repos final (10 s)';
  await sleep(10000);
  await checkpoint('Repos final');
} catch (error) {
  failure ??= error;
} finally {
  clearInterval(timer);
  try {
    await Promise.all([app?.stop(), server?.close(), mock?.close()]);
  } catch (error) {
    failure ??= error;
  }
}

const mib = (kib) => (kib / 1024).toFixed(1);
const totalPeak = samples.reduce((max, row) => !max || row.rss > max.rss ? row : max, null);
const lines = [
  '# Profil mémoire Electron isolé',
  '',
  `Mesure du ${new Date().toISOString()} sur Linux. Échantillon RSS toutes les 2 s. Vite local, Electron ${process.arch}, Weston sans écran, GPU matériel désactivé. Fournisseur HTTP factice. Python 3.13, paquets indiqués par PYTHONPATH. Vidéo synthétique 320 × 240, 6 secondes.`,
  '',
  `Questions validées : ${questions}/20 (${copilotRequests} requêtes). Vidéo prête : ${analyzed ? 'oui' : 'non'}. Cycles Vue tuto : ${cycles}/10.`,
  '',
  '| Phase | Échantillons | Pic RSS (Mio) | Dernier RSS (Mio) | Pic Python (Mio cumulés) | Python à la fin |',
  '|---|---:|---:|---:|---:|---:|',
];
for (const name of new Set(samples.map((row) => row.phase))) {
  const rows = samples.filter((row) => row.phase === name);
  const pythonOf = (row) => row.processes.filter(({ role }) => role === 'python');
  const pythonPeak = Math.max(...rows.map((row) => pythonOf(row).reduce((sum, { rss }) => sum + rss, 0)));
  lines.push(`| ${name} | ${rows.length} | ${mib(Math.max(...rows.map(({ rss }) => rss)))} | ${mib(rows.at(-1).rss)} | ${mib(pythonPeak)} | ${pythonOf(rows.at(-1)).length} |`);
}
if (totalPeak) {
  const byRole = new Map();
  for (const { rss, role } of totalPeak.processes) byRole.set(role, (byRole.get(role) || 0) + rss);
  lines.push('', `Pic global : ${mib(totalPeak.rss)} Mio pendant « ${totalPeak.phase} » à ${totalPeak.seconds.toFixed(1)} s (${[...byRole].map(([role, rss]) => `${role} ${mib(rss)} Mio`).join(', ')}).`);
}
lines.push('', '| Point de mesure | Heap JS (Mio) | Nœuds DOM | Écouteurs | AudioContext créés / actifs | Intervalles |',
  '|---|---:|---:|---:|---:|---:|');
for (const point of checkpoints) {
  if (/^(Ouverte|Fermée) [2-9]$/.test(point.name)) continue;
  lines.push(`| ${point.name} | ${mib(point.usedHeap / 1024)} | ${point.nodes} | ${point.listeners} | ${point.audioCreated} / ${point.audioLive} | ${point.intervals} |`);
}
lines.push('', 'Le RSS cumulé peut compter plusieurs fois les pages partagées. Les compteurs du renderer sont observés sans forcer le ramasse-miettes et ne couvrent que les AudioContext et intervalles créés dans la fenêtre instrumentée. Vite, Weston, le fournisseur et le script de mesure sont hors du total.', '');
if (failure) {
  lines.push(`Mesure interrompue pendant « ${phase} » — ${failure.message}`, '');
  console.error(failure);
  process.exitCode = 1;
}
fs.writeFileSync(path.join(root, 'mesures.json'), JSON.stringify({ samples, checkpoints }, null, 2));
console.log(lines.join('\n'));
