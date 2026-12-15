import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
const ignored=new Set(['node_modules','.git','dist','test-results','playwright-report','baselines','www','android','ios']);
async function scan(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory()&&!ignored.has(e.name))await scan(p);else if(e.isFile()&&/\.(mjs|js)$/.test(e.name)){const r=spawnSync(process.execPath,['--check',p],{stdio:'inherit'});if(r.status!==0)throw Error(`Syntax validation failed: ${p}`);}}}
await scan('.');console.log('JavaScript syntax checks passed.');
