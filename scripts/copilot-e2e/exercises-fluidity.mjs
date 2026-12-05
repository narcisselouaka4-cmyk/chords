import path from "node:path";
import { createTestRoot, launchIsolatedApp } from "./isolated-electron.mjs";
import fs from "node:fs";
const tag=process.argv[2]||"before";
if (!/^[\w-]+$/.test(tag)) throw new Error("Nom de mesure invalide.");
const root = createTestRoot("spec6");
const app=await launchIsolatedApp({root,width:1920,height:1022});
try {
 const p=app.page;
 await p.waitForSelector("#exercise-library-btn");
 await p.evaluate(()=>{
   document.dispatchEvent(new CustomEvent("app-switch-training-view",{detail:{view:"exercise"}}));
   document.dispatchEvent(new CustomEvent("app-switch-tab",{detail:{tab:"practice"}}));
 });
 await p.click("#exercise-library-btn");
 const id=await p.evaluate(()=>[...document.querySelectorAll("[data-id]")].find(x=>x.textContent.includes("I Like It"))?.dataset.id);
 if(!id)throw Error("study absent");
 await p.click(`[data-id="${id}"]`);
 // Mesurer le déclenchement effectif des sources du synthétiseur, sans sortie sonore.
 await p.evaluate(()=>{
   window.samples=[];
   const start=AudioBufferSourceNode.prototype.start;
   AudioBufferSourceNode.prototype.start=function(...args){
     window.samples.push(performance.now());
     return start.apply(this,args);
   };
 });
 const measure=async(selector)=>{
   await p.evaluate(()=>window.samples=[]);
   await p.click(selector);
   await new Promise(r=>setTimeout(r,12000));
   return p.evaluate(()=>{
     const a=window.samples;
     const gaps=a.slice(1).map((x,i)=>x-a[i]).filter(x=>x>30);
     return {count:a.length,gaps};
   });
 };
 const preview=await measure("#exercise-library [data-library-transport] [data-pause]");
 await p.click(`[data-study-select="${id}"]`);
 const movement=await measure("#exercise-demo-transport [data-pause]");
 await p.click("#exercise-demo-transport [data-stop]");
 await p.screenshot({path:path.join(root, `spec6-${tag}.png`)});
 fs.writeFileSync(path.join(root, `spec6-${tag}.json`),JSON.stringify({id,preview,movement},null,2));
 console.log(JSON.stringify({id,preview,movement}));
}finally{await app.stop();}
