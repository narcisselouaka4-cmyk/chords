import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const realHome = fs.realpathSync(os.userInfo().homedir);
export const testParent = path.join(realHome, 'PianoJazzChords', '.work', 'e2e');
export const testName = /^pjc-e2e-[\w-]+$/;
export const ownerFile = '.runner-pid';

// Les chemins d'essai ne traversent jamais de lien symbolique, même si sa cible est absente.
export function checkDirectory(dir) {
  const parent = path.dirname(dir);
  if (parent !== dir) checkDirectory(parent);
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (stat && !stat.isDirectory()) throw new Error(`Dossier d'essai refusé : ${dir}`);
}

export function assertIsolatedRoot(root) {
  const dir = path.resolve(root);
  if (path.dirname(dir) !== testParent || !testName.test(path.basename(dir))) {
    throw new Error(`Dossier d'essai refusé : ${dir} (attendu sous ${testParent}, préfixe pjc-e2e-)`);
  }
  checkDirectory(dir);
  return dir;
}

export function createTestRoot(label, requested) {
  if (!/^[\w-]+$/.test(label)) throw new Error('Nom de scénario invalide.');
  checkDirectory(testParent);
  const named = requested && assertIsolatedRoot(testName.test(requested) ? path.join(testParent, requested) : requested);
  fs.mkdirSync(testParent, { recursive: true, mode: 0o700 });
  const root = named || fs.mkdtempSync(path.join(testParent, `pjc-e2e-${label}-`));
  if (named) fs.mkdirSync(root, { mode: 0o700 });
  const marker = path.join(root, ownerFile);
  // exit couvre aussi les exceptions de préparation et les scripts qui appellent process.exit().
  process.once('exit', () => {
    try {
      assertIsolatedRoot(root);
      if (process.env.PJC_E2E_KEEP === '1') {
        fs.rmSync(marker, { force: true });
        console.error(`Essai conservé : ${root}`);
      } else {
        fs.rmSync(root, { recursive: true, force: true });
      }
    } catch (error) {
      console.error(`Nettoyage impossible : ${error.message}`);
      process.exitCode = 1;
    }
  });
  fs.writeFileSync(marker, String(process.pid), { flag: 'wx' });
  for (const [signal, status] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    process.once(signal, () => process.exit(status));
  }
  return root;
}
