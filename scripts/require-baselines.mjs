import {readdir} from 'node:fs/promises';
import path from 'node:path';
const root='tests/visual/baselines/linux';
const names=['01-welcome-age','02-discover','03-request-sent','04-requests','05-chat-list','06-conversation','07-report','08-profile','09-empty','10-restricted','11-moderation'];
async function walk(p){let files=[];for(const e of await readdir(p,{withFileTypes:true})){const x=path.join(p,e.name);files.push(...(e.isDirectory()?await walk(x):[x]));}return files;}
for(const project of ['mobile','tablet','desktop']){let files=[];try{files=await walk(path.join(root,project));}catch(e){if(e.code!=='ENOENT')throw e;}const have=new Set(files.map(f=>path.basename(f)));for(const name of names)if(!have.has(name+'.png'))throw Error(`Missing approved baseline ${project}/${name}.png. See CI_README.md; never update snapshots automatically in CI.`);}
console.log('33 required baseline filenames present. Human review is still required.');
