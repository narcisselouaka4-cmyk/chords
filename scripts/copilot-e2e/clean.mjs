// Supprime les essais terminés (y compris ceux gardés via PJC_E2E_KEEP=1).
import fs from 'node:fs';
import path from 'node:path';
import { checkDirectory, ownerFile, testName, testParent } from './test-root.mjs';

function isRunning(pid) {
  if (!/^[1-9]\d*$/.test(pid)) return false;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function hasActiveRunner(dir) {
  const marker = path.join(dir, ownerFile);
  if (fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile()
      && isRunning(fs.readFileSync(marker, 'utf8'))) return true;

  // Chromium Linux : le verrou du profil existait aussi avant le marqueur du lanceur.
  const profile = path.join(dir, 'profile');
  if (!fs.lstatSync(profile, { throwIfNoEntry: false })?.isDirectory()) return false;
  const lock = path.join(profile, 'SingletonLock');
  if (!fs.lstatSync(lock, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  return isRunning(fs.readlinkSync(lock).split('-').at(-1));
}

for (const parent of [testParent, '/tmp']) {
  checkDirectory(parent);
  if (!fs.existsSync(parent)) continue;
  for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
    const matches = parent === '/tmp' ? entry.name.startsWith('pjc-e2e-') : testName.test(entry.name);
    if (!entry.isDirectory() || !matches) continue;
    const dir = path.join(parent, entry.name);
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || (process.getuid && stat.uid !== process.getuid())) continue;
    try {
      if (hasActiveRunner(dir)) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      console.log(`Essai supprimé : ${dir}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
