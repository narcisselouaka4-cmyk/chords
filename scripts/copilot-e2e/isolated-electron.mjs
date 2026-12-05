// [Claude] — 2026-11-11 — Lance l'application Electron dans un bac à sable de données, pour les
// essais de bout en bout pilotés par le protocole de débogage (puppeteer-core).
//
// INCIDENT À NE PAS REPRODUIRE (10/11/2026) : des essais lancés sur le profil réel ont écrasé les
// vraies clés d'API par des valeurs factices. Ici, RIEN ne touche au profil ni aux données réels :
//   - HOME est remplacé : `os.homedir()` rend le dossier isolé, donc `~/PianoJazzChords`
//     (conversations, souvenirs, sessions, tutoriels) est un dossier neuf ;
//   - `--user-data-dir` : le profil Electron (localStorage, clés enregistrées) est un dossier neuf ;
//   - `--password-store=basic` : le trousseau du système n'est pas utilisé ;
//   - `--mute-audio` : aucun son ne sort pendant les essais ;
//   - un affichage virtuel (weston sans écran) : aucune fenêtre n'apparaît sur le bureau ;
//   - avant toute écriture, on DEMANDE à l'application où elle range ses données, et on arrête
//     tout si la réponse n'est pas le dossier isolé.
// L'application charge le build (`dist/`) : lancer `npm run build` avant un essai.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import puppeteer from 'puppeteer-core';
import { assertIsolatedRoot, checkDirectory, realHome } from './test-root.mjs';

export { assertIsolatedRoot, createTestRoot } from './test-root.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForActivePort(file, child) {
  for (let i = 0; i < 160; i += 1) {
    if (child.exitCode !== null || child.signalCode !== null) break;
    if (fs.existsSync(file)) {
      const port = Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
      if (port > 0) return port;
    }
    await sleep(250);
  }
  throw new Error('Electron n’a pas publié son port de débogage.');
}

async function waitForDebugger(port, child, timeoutMs = 40000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error(`Electron s'est arrêté au lancement (code ${child.exitCode ?? child.signalCode}).`);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (res.ok) return;
    } catch (_) { /* pas encore prêt */ }
    await sleep(250);
  }
  throw new Error('Le port de débogage d\'Electron ne répond pas.');
}

/** Affichage virtuel : un compositeur Wayland sans écran, pour ne rien afficher sur le bureau réel. */
async function startVirtualDisplay({ base, width, height }) {
  const runtime = process.env.XDG_RUNTIME_DIR;
  if (!runtime) throw new Error('XDG_RUNTIME_DIR absent : affichage virtuel impossible.');
  const socket = `pjc-e2e-${process.pid}-${Date.now() % 100000}`;
  const out = fs.openSync(path.join(base, 'weston.log'), 'a');
  const weston = spawn('weston', ['--backend=headless', '--renderer=pixman', `--socket=${socket}`, `--width=${width}`, `--height=${height}`, '--idle-time=0'], { stdio: ['ignore', out, out] });
  fs.closeSync(out);
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    process.removeListener('exit', stop);
    weston.kill('SIGTERM');
  };
  process.prependOnceListener('exit', stop);
  let spawnError;
  weston.once('error', (error) => { spawnError = error; });
  try {
    const started = Date.now();
    while (!fs.existsSync(path.join(runtime, socket))) {
      if (spawnError) throw spawnError;
      if (weston.exitCode !== null) throw new Error(`L'affichage virtuel s'est arrêté (code ${weston.exitCode}) : voir weston.log.`);
      if (Date.now() - started > 10000) throw new Error('L\'affichage virtuel ne démarre pas.');
      await sleep(100);
    }
    return { socket, stop };
  } catch (error) {
    stop();
    throw error;
  }
}

/**
 * Lance Electron isolé et rend la page de l'application.
 * @param {{root: string, debugPort?: number, headless?: boolean, width?: number, height?: number, profileCopyFrom?: string, devServer?: boolean, devUrl?: string, onSpawn?: Function}} options
 *   headless : vrai (défaut) = affichage virtuel, aucune fenêtre sur le bureau ; faux = fenêtre réelle.
 */
export async function launchIsolatedApp({ root, debugPort = 0, headless = true, width = 1920, height = 1080, profileCopyFrom = null, devServer = false, devUrl, onSpawn } = {}) {
  const base = assertIsolatedRoot(root);
  const home = path.join(base, 'home');
  const profile = path.join(base, 'profile');
  const tmp = path.join(base, 'tmp');
  for (const dir of [home, profile, tmp]) checkDirectory(dir);
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(tmp, { recursive: true });
  // [Claude] — 2026-11-12 — Essais avec les vraies clés, autorisés par Narcisse : on travaille sur une
  // COPIE de son profil (lecture seule de l'original), jamais sur le profil lui-même. Les clés y
  // restent chiffrées ; l'application les déchiffre par le trousseau du système, comme d'habitude.
  if (profileCopyFrom && !fs.existsSync(path.join(profile, 'Local Storage'))) {
    const skip = new Set(['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'Crashpad', 'blob_storage', 'Shared Dictionary']);
    fs.cpSync(profileCopyFrom, profile, {
      recursive: true,
      filter: (src) => !skip.has(path.basename(src)) && !/Singleton/.test(path.basename(src))
        && !fs.lstatSync(src).isSymbolicLink(),
    });
    fs.writeFileSync(path.join(base, '.config-ecrite-par-essai'), 'copie du profil réel');
    fs.writeFileSync(path.join(base, '.copie-de-profil'), new Date().toISOString());
  }
  fs.mkdirSync(profile, { recursive: true });
  const copied = fs.existsSync(path.join(base, '.copie-de-profil'));
  if (!fs.existsSync(path.join(REPO, 'dist', 'index.html'))) throw new Error('dist/index.html absent : lancer `npm run build` d\'abord.');

  const env = {
    ...process.env,
    HOME: home,
    TMPDIR: tmp,
    TMP: tmp,
    TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    // L'affichage reste celui de la session ; son autorisation se lit dans le vrai dossier personnel.
    XAUTHORITY: process.env.XAUTHORITY || path.join(realHome, '.Xauthority'),
    // devServer : pages servies par Vite (http://localhost:5173), l'origine où l'application de
    // développement range ses réglages ; nécessaire pour retrouver ceux d'une copie de profil.
    NODE_ENV: devServer ? 'development' : 'production',
    ...(devUrl ? { PJC_DEV_URL: devUrl } : {}),
    PJC_E2E: '1',
  };
  const display = headless ? await startVirtualDisplay({ base, width, height }) : null;
  if (display) { env.WAYLAND_DISPLAY = display.socket; delete env.DISPLAY; }
  const args = [
    '.',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${debugPort}`,
    ...(copied ? [] : ['--password-store=basic']),
    '--mute-audio',
    '--no-first-run',
    ...(display ? ['--ozone-platform=wayland', '--disable-gpu'] : []),
  ];
  const activePortFile = path.join(profile, 'DevToolsActivePort');
  if (!debugPort) fs.rmSync(activePortFile, { force: true });
  const log = fs.openSync(path.join(base, 'electron.log'), 'a');
  const child = spawn(electron, args, { cwd: REPO, env, detached: process.platform !== 'win32', stdio: ['ignore', log, log] });
  fs.closeSync(log);
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const failed = new Promise((_, reject) => child.once('error', reject));
  let browser;
  const signalGroup = (signal) => {
    if (!child.pid) return;
    if (process.platform === 'win32') child.kill(signal);
    else {
      try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  };
  const onExit = () => {
    try { signalGroup('SIGKILL'); } finally { display?.stop(); }
  };
  process.prependOnceListener('exit', onExit);

  const stopApp = async () => {
    browser?.disconnect();
    try {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        child.kill('SIGTERM');
        await Promise.race([exited, sleep(3000)]);
      }
    } finally {
      onExit();
      process.removeListener('exit', onExit);
    }
    if (child.pid) await exited;
  };
  let stopping;
  const stop = () => stopping ??= stopApp();

  try {
    onSpawn?.(child);
    const port = debugPort || await Promise.race([failed, waitForActivePort(activePortFile, child)]);
    await Promise.race([failed, waitForDebugger(port, child)]);
    browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null });
    let page = null;
    for (let i = 0; i < 80 && !page; i += 1) {
      page = (await browser.pages()).find((p) => /index\.html|(?:localhost|127\.0\.0\.1):\d+/.test(p.url())) || null;
      if (!page) await sleep(250);
    }
    if (!page) throw new Error('Fenêtre de l\'application introuvable.');
    await page.waitForFunction(() => Boolean(window.electronAPI?.files?.homeDir), { timeout: 30000 });

    // Garde-fou : où l'application range-t-elle ses données ? Rien n'a encore été écrit par l'essai.
    const reportedHome = await page.evaluate(() => window.electronAPI.files.homeDir());
    if (path.resolve(reportedHome) !== home) throw new Error(`ARRÊT : l'application utilise ${reportedHome} et non le dossier isolé ${home}.`);
    const storedConfig = await page.evaluate(() => localStorage.getItem('piano-jazz-ai-config'));
    const storedKeys = await page.evaluate(() => localStorage.getItem('piano-jazz-ai-keys'));
    if (storedConfig && !fs.existsSync(path.join(base, '.config-ecrite-par-essai'))) {
      throw new Error('ARRÊT : ce profil contient déjà une configuration d\'IA que l\'essai n\'a pas écrite.');
    }
    // Des clés enregistrées dans un profil d'essai ne viennent jamais de l'essai : on s'arrête.
    if (storedKeys && !copied) throw new Error('ARRÊT : ce profil d\'essai contient des clés enregistrées ; il ne vient pas de l\'essai.');
    await page.setViewport({ width, height }).catch(() => {});
    return { browser, page, child, home, profile, root: base, stop, hadKeys: Boolean(storedKeys) };
  } catch (err) {
    await stop();
    throw err;
  }
}

/** Configure le faux fournisseur dans le profil isolé (clé de test en clair, jamais une vraie clé). */
export async function configureMockProvider(app, { baseUrl, model = 'mock-model' }) {
  if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(`${baseUrl}/`)) throw new Error('Le fournisseur d\'essai doit être local (127.0.0.1).');
  fs.writeFileSync(path.join(app.root, '.config-ecrite-par-essai'), new Date().toISOString());
  await app.page.evaluate((config) => {
    localStorage.setItem('piano-jazz-ai-config', JSON.stringify(config));
  }, { baseUrl, apiKey: 'cle-de-test-locale', model, monthlyCap: 50 });
  await app.page.reload({ waitUntil: 'load' });
  await app.page.waitForFunction(() => Boolean(window.electronAPI?.files?.homeDir), { timeout: 30000 });
}
