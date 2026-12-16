// No bundler in this prototype. Validate static references and stage a local runtime distribution.
import './check.mjs';
import {readFile,access,cp,rm,mkdir} from 'node:fs/promises';
import path from 'node:path';
const pub='public';const required=new Set(['index.html','admin.html','app.js','admin.js','style.css','sw.js','manifest.webmanifest','secure.js','home.js','crypto/maata_crypto.js','crypto/maata_crypto_bg.wasm']);
for(const page of ['index.html','admin.html','mockups.html']){const html=await readFile(path.join(pub,page),'utf8');for(const [,ref] of html.matchAll(/(?:src|href)="\/([^"?#]+)"/g))required.add(ref);}
const manifest=JSON.parse(await readFile(path.join(pub,'manifest.webmanifest'),'utf8'));for(const icon of manifest.icons)required.add(icon.src.replace(/^\//,''));
for(const file of required)await access(path.join(pub,file));
await rm('dist',{recursive:true,force:true});await mkdir('dist');
for(const file of ['public','server.mjs','realtime.mjs','storage.mjs','tracked.mjs','keys.mjs','core.mjs','live.mjs','records.mjs','package.json','README.md','BETA_HANDOFF.md'])await cp(file,path.join('dist',file),{recursive:true});
console.log(`Local runtime staged in dist/; ${required.size} static references verified. No production deployment.`);
