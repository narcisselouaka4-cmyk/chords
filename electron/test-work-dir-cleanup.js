// Exécute la purge utilisée par l'IPC sur une arborescence synthétique.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const source = await fs.readFile(new URL('./main.js', import.meta.url), 'utf8');
const purge = source.match(/^async function purgeWorkDirs\([\s\S]+?^}/m)?.[0];
assert.ok(purge);
const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pjc-work-dir-test-'));
try {
  const active = path.join(workDir, 'region-400');
  const testProfile = path.join(workDir, 'e2e', 'pjc-e2e-example', 'profile');
  const unrelated = 'analyze-500';
  for (const dir of ['analyze-100', 'playback-200', 'region-300']) await fs.mkdir(path.join(workDir, dir));
  await fs.mkdir(active);
  await fs.mkdir(testProfile, { recursive: true });
  await fs.writeFile(path.join(workDir, unrelated), 'fixture à préserver');

  const context = vm.createContext({ fs, path, getWorkRoot: () => workDir, active });
  await vm.runInContext(`${purge}\npurgeWorkDirs(active)`, context);
  assert.deepEqual((await fs.readdir(workDir)).sort(), [unrelated, 'e2e', 'region-400']);
  await vm.runInContext('purgeWorkDirs()', context);
  assert.deepEqual((await fs.readdir(workDir)).sort(), [unrelated, 'e2e']);
  assert.ok((await fs.stat(testProfile)).isDirectory());
} finally {
  await fs.rm(workDir, { recursive: true, force: true });
}
