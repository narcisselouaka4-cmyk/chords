import path from 'node:path';
import { createTestRoot, launchIsolatedApp } from './isolated-electron.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const root = createTestRoot('spec6-ui');
let app = await launchIsolatedApp({ root, width: 1920, height: 1022 });
const results = [];
const pause = ms => new Promise(r => setTimeout(r, ms));
try {
  let p = app.page;
  await p.waitForSelector('#exercise-library-btn');
  await p.evaluate(() => {
    document.dispatchEvent(new CustomEvent('app-switch-tab', { detail: { tab: 'practice' } }));
    document.dispatchEvent(new CustomEvent('app-switch-training-view', { detail: { view: 'exercise' } }));
  });
  await p.click('#exercise-library-btn');
  const id = 'latin-like-it-montuno-1';
  await p.click(`[data-id="${id}"]`);
  await p.type('#exercise-library-search', 'I Like It');
  await p.click('.tab-btn[data-tab="copilot"]');
  assert.equal(await p.$eval('#exercise-library', el => getComputedStyle(el).display), 'none');
  assert.equal(await p.$eval('#practice-view-copilot', el => getComputedStyle(el).visibility), 'visible');
  await p.click('[data-view="exercise"]');
  assert.equal(await p.$eval('#exercise-library-search', el => el.value), 'I Like It');
  await p.click('[data-tab="studio"]');
  await p.click('[data-tab="practice"]');
  assert.equal(await p.$eval('#exercise-library', el => el.hidden), false);
  results.push('Navigation Bibliothèque → Copilot → Exercices et Studio → Entraînement : état conservé.');
  await p.screenshot({ path: path.join(root, 'spec6-library-dark-1920.png') });
  await app.stop();
  app = await launchIsolatedApp({ root, width: 1920, height: 1022 });
  p = app.page;
  await p.waitForSelector('#exercise-library-card, .exercise-library-card');
  assert.equal(await p.$eval('#exercise-library', el => el.hidden), false);
  assert.equal(await p.$eval('#exercise-library-search', el => el.value), 'I Like It');
  assert.equal(await p.$eval('.exercise-library-card.is-selected', el => el.dataset.id), id);
  results.push('Relance Electron même profil isolé : bibliothèque et recherche restaurées.');
  await p.click(`[data-study-select="${id}"]`);
  for (const theme of ['dark', 'light']) {
    await p.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), theme);
    for (const [width,height] of [[1920,1022],[1280,800]]) {
      await p.setViewport({width,height});
      await pause(200);
      await p.screenshot({path:path.join(root, `spec6-work-${theme}-${width}.png`)});
      await p.click('[data-action="toggle-favorite"]');
      await p.screenshot({path:path.join(root, `spec6-favorite-${theme}-${width}.png`)});
      await p.click('[data-action="toggle-favorite"]');
      await p.click('#exercise-demo-drums');
      await pause(450);
      await p.screenshot({path:path.join(root, `spec6-drums-${theme}-${width}.png`)});
      await p.keyboard.press('Escape');
      assert.equal(await p.$eval('#exercise-drums-fan',el=>el.hidden),true);
    }
  }
  await p.click('#exercise-demo-drums');
  await p.click('[data-drum-style="bossa"]');
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('pjc-view-drum-style'))),'bossa');
  await p.evaluateOnNewDocument(() => {
    window.audioStarts = 0;
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function(...args) { window.audioStarts++; return start.apply(this,args); };
  });
  await p.reload({waitUntil:'load'});
  await p.waitForSelector('#exercise-demo-btn:not([hidden])');
  assert.equal(await p.evaluate(()=>window.audioStarts),0);
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('pjc-view-drum-style'))),'bossa');
  assert.match(await p.$eval('#exercise-brief-title',el=>el.textContent),/I Like It/);
  await p.click('[data-tab="studio"]');
  await p.reload({waitUntil:'load'});
  await p.waitForFunction(()=>document.querySelector('[data-tab="studio"]')?.classList.contains('active'));
  assert.equal(await p.evaluate(()=>window.audioStarts),0);
  await p.reload({waitUntil:'load'});
  await pause(2500);
  assert.equal(await p.evaluate(()=>window.audioStarts || 0),0);
  assert.equal(await p.$eval('#exercise-demo-btn',el=>el.hidden),false);
  assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('pjc-view-drum-style'))),'bossa');
  results.push('Étude, mode et style retenus ; aucune lecture automatique ; menu clavier et Échap opérationnels.');
  fs.writeFileSync(path.join(root, 'spec6-ui-results.json'),JSON.stringify(results,null,2));
  console.log(results.join('\n'));
} finally { await app.stop(); }
