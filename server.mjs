// Runs Maata on Node (Render, your own machine, tests). The rules live in core.mjs.
import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createCore } from './core.mjs';
const list=x=>(x||'').split(',').map(v=>v.trim()).filter(Boolean);
const tlsKey=process.env.MAATA_TLS_KEY, tlsCert=process.env.MAATA_TLS_CERT;
if(Boolean(tlsKey)!==Boolean(tlsCert))throw new Error('Provide both TLS key and certificate paths.');
const tlsOptions=tlsKey?{key:readFileSync(tlsKey),cert:readFileSync(tlsCert),minVersion:'TLSv1.2'}:null;
const originFor=r=>process.env.MAATA_ORIGIN||`${tlsOptions?'https':'http'}://${r.headers.host}`;
const base=fileURLToPath(new URL('./public/',import.meta.url));
const pilot=process.env.MAATA_MODE==='pilot';
if(!pilot&&process.env.MAATA_HOST&&!['127.0.0.1','localhost','::1'].includes(process.env.MAATA_HOST))throw Error('Local mode must bind to loopback.');
const admin=process.env.MAATA_ADMIN_TOKEN || randomBytes(24).toString('hex');
const inviteCodes=list(process.env.MAATA_INVITES);
if(pilot&&(!/^https:\/\/[^/]+$/.test(process.env.MAATA_ORIGIN||'')||!process.env.MAATA_DB||!process.env.MAATA_STORAGE_KEY||!process.env.MAATA_ADMIN_TOKEN||admin.length<32||!inviteCodes.length||process.env.MAATA_REQUIRE_WS!=='1'))throw Error('Pilot requires HTTPS origin, durable storage, strong admin token, invitations and WebSocket support.');
const storage=process.env.MAATA_DB?await (await import('./storage.mjs')).openStorage(process.env.MAATA_DB,process.env.MAATA_STORAGE_KEY):null;
// Number of trusted reverse proxies in front of this process (0 = none). Only then is
// X-Forwarded-For believed, counting from the right, so clients cannot spoof their address.
const proxyHops=Number(process.env.MAATA_TRUST_PROXY||0);
if(!Number.isInteger(proxyHops)||proxyHops<0||proxyHops>5)throw Error('MAATA_TRUST_PROXY must be the number of trusted proxies (0-5).');
if(pilot&&!proxyHops&&!tlsOptions)console.warn('MAATA_TRUST_PROXY is not set: behind a reverse proxy all testers share one address for rate limits.');
const clientIp=r=>{if(proxyHops){const xs=String(r.headers['x-forwarded-for']||'').split(',').map(x=>x.trim()).filter(Boolean);if(xs.length>=proxyHops)return xs.at(-proxyHops);}return r.socket.remoteAddress};
const core=createCore({storage,pilot,admin,inviteCodes,appOriginList:list(process.env.MAATA_APP_ORIGINS),originFor,clientIp});
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const files={'/':'index.html','/index.html':'index.html','/app.js':'app.js','/style.css':'style.css','/manifest.webmanifest':'manifest.webmanifest','/sw.js':'sw.js','/favicon.ico':'icon-192.png','/icon-192.png':'icon-192.png','/icon-512.png':'icon-512.png','/secure.js':'secure.js','/home.js':'home.js','/crypto/maata_crypto.js':'crypto/maata_crypto.js','/crypto/maata_crypto_bg.wasm':'crypto/maata_crypto_bg.wasm','/admin.html':'admin.html','/admin.js':'admin.js','/mockups.html':'mockups.html','/mockups.css':'mockups.css'};
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.wasm':'application/wasm'};
const handler=async(r,res)=>{try{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');if(pilot)res.setHeader('Strict-Transport-Security','max-age=31536000');const p=new URL(r.url,'http://localhost').pathname;if(p.startsWith('/api/'))return await core.handleApi(r,res,p);if(r.method!=='GET'||!files[p])fail(404,'Not found.');const f=path.join(base,files[p]);const data=await readFile(f);res.writeHead(200,{'Content-Type':types[path.extname(f)],'Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Cache-Control':'no-cache'});res.end(data)}catch(e){if(!res.headersSent){res.writeHead(e.status||500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:e.status?e.message:'Server error.'}))}else res.end()}};
export const server=tlsOptions?https.createServer(tlsOptions,handler):http.createServer(handler);server.requestTimeout=15000;server.headersTimeout=10000;server.maxHeadersCount=50;server.maxConnections=300;const sweeper=setInterval(()=>{try{core.cleanup()}catch{}},60000);sweeper.unref();server.on('close',()=>{clearInterval(sweeper);storage?.close()});
try{const {attachRealtime}=await import('./realtime.mjs');core.setNotify(await attachRealtime(server,core));}catch(e){if(process.env.MAATA_REQUIRE_WS==='1'||e.code!=='ERR_MODULE_NOT_FOUND'||!String(e.message).includes("'ws'"))throw e;console.warn('Optional ws dependency unavailable; HTTP polling fallback enabled.');}
if(process.argv[1]===fileURLToPath(import.meta.url)){server.listen(Number(process.env.PORT||4173),process.env.MAATA_HOST||'127.0.0.1',()=>{console.log(`Maata local prototype: ${tlsOptions?'https':'http'}://127.0.0.1:${server.address().port}\n${pilot?'INVITE-ONLY ENGINEERING PILOT':'LOCAL TEST ONLY'} — encrypted messages, not yet independently reviewed; ${storage?'durable encrypted storage':'volatile server state'}.\n${pilot?'Admin token configured externally.':'Admin token: '+admin}`)})}
