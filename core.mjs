// Every rule of Maata, independent of where it runs: accounts, consent, blocking, reports,
// moderation and the relay of encrypted messages. server.mjs runs it on Node and worker.mjs on
// Cloudflare, so there is one copy of the safety rules.
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { TrackedMap, TrackedSet } from './tracked.mjs';
import { validEvidence, validIdentity, validOneTimeKeys } from './keys.mjs';

// storage: {load, write} or null for memory only. originFor(r) and clientIp(r) describe a request.
export function createCore({ storage, pilot, admin, inviteCodes, appOriginList, originFor, clientIp, onStorageFailure = () => {} }) {
const appOrigins=new Set(appOriginList);
for(const o of appOrigins)if(!/^(capacitor|https|http):\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)||(pilot&&o.startsWith('http:')))throw Error('MAATA_APP_ORIGINS contains an invalid origin: '+o);
const originOk=r=>r.headers.origin===originFor(r)||appOrigins.has(r.headers.origin);
const users=new TrackedMap(), sessions=new TrackedMap(), requests=new TrackedMap(), queue=new TrackedMap(), reports=new TrackedMap(), blocks=new TrackedSet(), limits=new TrackedMap(), dedup=new TrackedMap(), prekeys=new TrackedMap(), links=new TrackedMap();
const sanctionedEvidence=new TrackedSet(), usedInvites=new TrackedSet();
const digest=x=>createHash('sha256').update(x).digest('hex');
if(pilot&&(admin.length<32||!inviteCodes.length||inviteCodes.some(x=>x.length<24)))throw Error('Pilot requires a strong admin token and random invitation codes of at least 24 characters.');
const invites=new Set(inviteCodes.map(digest));
const saved=storage?.load();
// Written once so that opening the database with the wrong key fails immediately.
const secret=saved?Buffer.from(saved.meta.find(([k])=>k==='secret')[1],'hex'):randomBytes(32);
const maps={users,sessions,requests,queue,reports,dedup,limits,prekeys,links};const sets={blocks,sanctionedEvidence,usedInvites};
if(saved){for(const [name,map] of Object.entries(maps))for(const [k,v] of saved[name]||[])map.set(k,v);for(const [name,set] of Object.entries(sets))for(const [k] of saved[name]||[])set.add(k);for(const u of users.values())u.last=0;}
for(const x of [...Object.values(maps),...Object.values(sets)])x.dirty.clear();
let storageFailed=false;
function commit(){
  if(!storage){for(const x of [...Object.values(maps),...Object.values(sets)])x.dirty.clear();return;}
  if(storageFailed)throw Error('Storage unavailable');
  const changes=[];
  for(const [name,map] of Object.entries(maps))for(const k of map.dirty)changes.push([name,k,map.get(k)]);
  for(const [name,set] of Object.entries(sets))for(const k of set.dirty)changes.push([name,k,set.has(k)?true:undefined]);
  if(!changes.length)return;
  try{storage.write(changes);}catch(e){storageFailed=true;console.error('Durable write failed; service disabled.');onStorageFailure();throw e;}
  for(const x of [...Object.values(maps),...Object.values(sets)])x.dirty.clear();
}
if(storage&&!saved)storage.write([['meta','secret',secret.toString('hex')]]);
const key=(a,b)=>`${a}:${b}`, pair=(a,b)=>[a,b].sort().join(':'), now=()=>Date.now();
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const rate=(k,max,window)=>{let xs=(limits.get(k)||[]).filter(x=>x>now()-window);if(xs.length>=max)fail(429,'Please slow down.');xs.push(now());limits.set(k,xs)};
const publicUser=u=>({id:u.id,name:u.name,online:!u.deleted&&u.strikes<3&&!(u.until>now())&&u.last>now()-35000 && u.visibility==='available',visibility:u.visibility==='invisible'?'offline':u.visibility});
const blocked=(a,b)=>blocks.has(key(a,b))||blocks.has(key(b,a));
const connected=(a,b)=>!blocked(a,b)&&requests.get(pair(a,b))?.status==='accepted';
// Cancelled, expired and ended requests can be asked again. A decline is final for the person
// who was declined; only the person who declined can reach out later.
const canAsk=(x,id)=>['expired','cancelled','ended'].includes(x.status)||(x.status==='declined'&&x.to===id);
// Public keys go only to people in an accepted conversation.
const withKeys=(u,on)=>({...publicUser(u),...(on&&u.keys?{keys:u.keys}:{})});
const auth=r=>{const u=users.get(sessions.get((r.headers.authorization||'').replace(/^Bearer /,'')));if(!u||u.deleted)fail(401,'Session unavailable.');return u};
const active=u=>{if(u.strikes>=3||u.until>now())fail(403,'Account restricted.');};
// Invite links. links: digest(code) -> {code, by, time, usedBy}. `by` is a member id or 'operator'.
const LINKS=3, LINK_LIFE=604800000, LINK_WAIT=86400000;
const linksBy=id=>[...links.values()].filter(x=>x.by===id);
// People who joined with an operator's code can invite at once; invited people wait a day.
const invitesFrom=u=>u.invitedBy&&u.invitedBy!=='operator'?u.joined+LINK_WAIT:0;
const newLink=by=>{const code=randomBytes(12).toString('hex');links.set(digest(code),{code,by,time:now(),usedBy:null});return code};
const openLink=hash=>{const x=links.get(hash);if(!x||x.usedBy||x.time<now()-LINK_LIFE)return null;if(x.by==='operator')return x;const u=users.get(x.by);return u&&!u.deleted&&u.strikes<3&&!(u.until>now())?x:null};
const dropLinks=id=>{for(const [k,x] of links)if(x.by===id&&!x.usedBy)links.delete(k)};
let lastCleanup=0;
const cleanup=()=>{if(now()-lastCleanup<1000)return;lastCleanup=now();let changed=false;for(const [k,m] of queue)if(m.time<now()-604800000){queue.delete(k);changed=true;}for(const [k,r] of requests)if(r.status==='pending'&&r.time<now()-86400000){r.status='expired';requests.touch(k);changed=true;}for(const [k,x] of links)if(!x.usedBy&&x.time<now()-LINK_LIFE){links.delete(k);changed=true;}for(const [k,x] of dedup)if(x.time<now()-604800000){dedup.delete(k);changed=true;}for(const [k,x] of limits)if(x.at(-1)<now()-3600000)limits.delete(k);if(changed)commit()};
async function body(r,max=65536){let n=0,parts=[];for await(const c of r){n+=c.length;if(n>max)fail(413,'Request too large.');parts.push(c)}try{const value=JSON.parse(Buffer.concat(parts).toString()||'{}');if(!value||typeof value!=='object'||Array.isArray(value))fail(400,'Expected a JSON object.');return value}catch{fail(400,'Invalid JSON object.')}}
let notify=()=>{};
function output(r,s,d){r.writeHead(s,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});r.end(JSON.stringify(d))}
const reasonList=['Harassment','Unwanted sexual messages','Spam or scam','Threats','Suspected underage user','Other'];
async function api(r,res,p,providedBody){if(storageFailed)fail(503,'Storage unavailable.');cleanup();const method=r.method;const reply=(status,data)=>{if(method==='POST'&&status<300)commit();return output(res,status,data)};// Reports may carry 100 messages of 4,000 characters, so they get a larger limit, but only for a signed-in user.
if(p==='/api/report'&&method==='POST')auth(r);
const b=method==='POST'?(providedBody??await body(r,p==='/api/report'?2500000:65536)):{};const ip=clientIp(r);
if(p.startsWith('/api/admin/')&&appOrigins.has(r.headers.origin))fail(403,'Origin denied.');
if(pilot&&!originOk(r)&&method==='POST')fail(403,'Origin required.');
if(method==='GET'&&p==='/api/config')return reply(200,{inviteRequired:pilot});
if(r.headers.origin&&!originOk(r))fail(403,'Origin denied.');
if(p==='/api/register'&&method==='POST'){rate('reg:'+ip,20,3600000);const invite=typeof b.invite==='string'&&b.invite.length<=256?digest(b.invite.trim()):'';const link=openLink(invite);if(pilot&&!link&&(!invites.has(invite)||usedInvites.has(invite)))fail(403,'This invitation isn’t valid. It may have been used or have expired.');if(b.adult!==true||b.agree!==true)fail(400,'Adult declaration and agreement required.');const name=String(b.name||'').trim().normalize('NFKC');if(!/^[\p{L}\p{N}_ -]{2,24}$/u.test(name)||/^(admin|moderator|maata|support|deleted user)$/i.test(name))fail(400,'Choose a valid username (2–24 characters).');if(!validIdentity(b.keys)||!validOneTimeKeys(b.oneTime,b.keys,100)||!b.oneTime.length)fail(400,'This app version cannot encrypt messages. Refresh or update it.');if([...users.values()].some(u=>!u.deleted&&u.name.toLowerCase()===name.toLowerCase()))fail(409,'Username is taken.');if([...users.values()].filter(u=>!u.deleted).length>=100)fail(503,'Prototype capacity reached.');const u={id:randomUUID(),name,last:now(),visibility:'available',strikes:0,until:0,joined:now(),invitedBy:link?link.by:'operator',keys:{identity:b.keys.identity,signing:b.keys.signing,signature:b.keys.signature}};const token=randomBytes(32).toString('hex');users.set(u.id,u);prekeys.set(u.id,b.oneTime.map(({key,signature})=>({key,signature})));sessions.set(token,u.id);if(link){link.usedBy=u.id;link.code=null;links.touch(invite);}if(pilot){if(!link)usedInvites.add(invite);/* The one-use invitation is the limit; only failed attempts count. */limits.set('reg:'+ip,limits.get('reg:'+ip).slice(0,-1));}return reply(201,{token,user:publicUser(u)})}
if(p.startsWith('/api/admin/')){if(r.headers.authorization!==`Bearer ${admin}`)fail(403,'Admin token required.');if(p==='/api/admin/reports'&&method==='GET')return reply(200,{reports:[...reports.values()].sort((a,b)=>(a.status!=='pending')-(b.status!=='pending')||b.time-a.time).map(x=>({...x,reporterName:users.get(x.reporter)?.name||'Deleted user',targetName:users.get(x.target)?.name||'Deleted user',targetStrikes:users.get(x.target)?.strikes||0,targetInvitedBy:inviterName(x.target),targetInvited:linksBy(x.target).filter(y=>y.usedBy).map(y=>({name:users.get(y.usedBy)?.name||'Deleted user',strikes:users.get(y.usedBy)?.strikes||0})),targetPast:[...reports.values()].filter(y=>y.target===x.target&&y.id!==x.id&&['strike','emergency'].includes(y.status)).map(y=>({reason:y.reason,status:y.status,reviewed:y.reviewed}))})),appeals:[...users.values()].filter(u=>!u.deleted&&u.appeal?.status==='pending').map(u=>({user:u.id,name:u.name,strikes:u.strikes,until:u.until,reason:u.sanction?.reason,text:u.appeal.text,time:u.appeal.time}))});if(p==='/api/admin/invites'&&method==='POST'){const n=Number(b.count);if(!Number.isInteger(n)||n<1||n>20)fail(400,'Choose between 1 and 20.');if([...links.values()].filter(x=>x.by==='operator'&&!x.usedBy).length+n>100)fail(409,'There are already many unused links.');return reply(201,{codes:Array.from({length:n},()=>newLink('operator'))})}if(p==='/api/admin/appeal'&&method==='POST'){const u=users.get(b.user);if(!u||u.deleted||u.appeal?.status!=='pending')fail(409,'Appeal not pending.');if(!['uphold','lift'].includes(b.action))fail(400,'Invalid decision.');if(String(b.note||'').trim().length<5)fail(400,'Document reason.');u.appeal={...u.appeal,status:b.action==='lift'?'lifted':'upheld',note:String(b.note).slice(0,500),reviewed:now()};if(b.action==='lift'){u.strikes=u.sanction?.before??Math.max(0,u.strikes-1);u.until=0;u.sanction=null;}users.touch(u.id);return reply(200,{ok:true})}if(p==='/api/admin/resolve'&&method==='POST'){const x=reports.get(b.id);if(!x||x.status!=='pending')fail(409,'Report not pending.');if(!['dismiss','strike','emergency'].includes(b.action))fail(400,'Invalid decision.');if(b.action!=='dismiss'&&String(b.note||'').trim().length<5)fail(400,'Document reason.');if(b.action!=='dismiss'){const fresh=x.evidence.filter(m=>m.from===x.target&&!sanctionedEvidence.has(m.signature));if(!fresh.length)fail(400,'A sanction requires new evidence authored by the reported user.');for(const m of fresh)sanctionedEvidence.add(m.signature);}x.status=b.action;x.note=String(b.note||'').slice(0,500);x.reviewed=now();const u=users.get(x.target);if(u&&b.action!=='dismiss'){const before=u.strikes;if(b.action==='emergency')u.strikes=3;else u.strikes++;if(u.strikes===2)u.until=now()+86400000;if(u.strikes>=2)dropLinks(u.id);if(u.strikes>=2)for(const [k,m] of queue)if(m.from===u.id||m.to===u.id)queue.delete(k);u.sanction={reason:x.reason,time:now(),before};u.appeal=null;users.touch(u.id);}reports.touch(x.id);return reply(200,{ok:true})}fail(404,'Unknown admin route.')}
const u=auth(r);const wasOnline=publicUser(u).online;u.last=now();if(!wasOnline&&publicUser(u).online)notify();const id=u.id;const target=()=>{const v=users.get(b.target);if(!v||v.deleted||v.id===id)fail(404,'User unavailable.');return v};
if(p==='/api/state'&&method==='GET'){return reply(200,{me:{...publicUser(u),keys:u.keys,oneTimeLeft:(prekeys.get(id)||[]).length,strikes:u.strikes,until:u.until,sanction:u.strikes&&u.sanction?{reason:u.sanction.reason,time:u.sanction.time}:null,appeal:u.appeal?{status:u.appeal.status}:null,invites:{left:Math.max(0,LINKS-linksBy(id).length),from:invitesFrom(u),open:linksBy(id).filter(x=>!x.usedBy).map(x=>({code:x.code,until:x.time+LINK_LIFE})),joined:linksBy(id).filter(x=>x.usedBy).length}},people:[...users.values()].filter(v=>v.id!==id&&!v.deleted&&v.strikes<3&&v.until<=now()&&!blocked(id,v.id)&&publicUser(v).online).map(publicUser),requests:[...requests.values()].filter(x=>x.from===id||x.to===id).map(x=>({...x,other:withKeys(users.get(x.from===id?x.to:x.from)||{id:'deleted',name:'Deleted user'},x.status==='accepted')})),blocked:[...blocks].filter(k=>k.startsWith(id+':')).map(k=>users.get(k.split(':')[1])).filter(Boolean).map(publicUser),inbox:[...queue.values()].filter(m=>m.to===id&&connected(m.from,id)&&u.strikes<3&&u.until<=now())})}
if(p==='/api/delete'&&method==='POST'){u.deleted=true;u.name='Deleted user';u.appeal=null;prekeys.delete(id);dropLinks(id);users.touch(id);for(const [k,v] of sessions)if(v===id)sessions.delete(k);for(const [k,m] of queue)if(m.from===id||m.to===id)queue.delete(k);for(const x of requests.values())if(x.from===id||x.to===id){x.status='ended';requests.touch(pair(x.from,x.to));}return reply(200,{ok:true})}
if(p==='/api/report'&&method==='POST'){const v=users.get(b.target);if(!v||v.id===id)fail(404,'User unavailable.');rate('report:'+id,10,3600000);if(!reasonList.includes(b.reason))fail(400,'Choose a report reason.');const evidence=b.evidence||[];if(!Array.isArray(evidence)||evidence.length>100||evidence.some(m=>!m||!((m.from===v.id&&m.to===id)||(m.from===id&&m.to===v.id))||!validEvidence(m,m.from===id?u:v)))fail(400,'A message could not be proven genuine.');if(reports.size>=1000)fail(503,'Report capacity reached. Contact the pilot operator.');if([...reports.values()].some(x=>x.reporter===id&&x.target===v.id&&x.status==='pending'))fail(409,'A report is already pending.');const rid=randomUUID();reports.set(rid,{id:rid,reporter:id,target:v.id,reason:b.reason,evidence:evidence.map(({id,from,to,text,at,signature})=>({id,from,to,text,at,signature})),status:'pending',time:now()});if(b.block===true){blocks.add(key(id,v.id));const x=requests.get(pair(id,v.id));if(x){x.status='ended';requests.touch(pair(id,v.id));}for(const [k,m] of queue)if(pair(m.from,m.to)===pair(id,v.id))queue.delete(k)}return reply(201,{id:rid})}
if(p==='/api/ack'&&method==='POST'){if(!Array.isArray(b.ids)||b.ids.length>500)fail(400,'Invalid acknowledgement.');for(const mid of b.ids)if(queue.get(mid)?.to===id)queue.delete(mid);return reply(200,{ok:true})}
// Safety actions stay available to restricted accounts.
if(['/api/block','/api/end'].includes(p)&&method==='POST'){const v=target();if(p.endsWith('block'))blocks.add(key(id,v.id));const x=requests.get(pair(id,v.id));if(x){x.status='ended';requests.touch(pair(id,v.id));}for(const [k,m] of queue)if(pair(m.from,m.to)===pair(id,v.id))queue.delete(k);return reply(200,{ok:true})}
if(p==='/api/unblock'&&method==='POST'){if(!blocks.delete(key(id,String(b.target))))fail(404,'User is not blocked.');return reply(200,{ok:true})}
if(p==='/api/appeal'&&method==='POST'){if(!(u.strikes>=3||u.until>now()))fail(409,'Account is not restricted.');if(u.appeal)fail(409,'You have already asked for a review of this decision.');const text=String(b.text||'').trim();if(text.length<10||text.length>1000)fail(400,'Write between 10 and 1,000 characters.');u.appeal={text,time:now(),status:'pending'};users.touch(id);return reply(201,{ok:true})}
active(u);
// Top up the single-use keys others need to start an encrypted chat with this device.
if(p==='/api/keys'&&method==='POST'){rate('keys:'+id,30,3600000);const have=prekeys.get(id)||[];if(!validOneTimeKeys(b.oneTime,u.keys,100))fail(400,'Invalid keys.');const known=new Set(have.map(x=>x.key));prekeys.set(id,[...have,...b.oneTime.filter(x=>!known.has(x.key)).map(({key,signature})=>({key,signature}))].slice(-100));return reply(200,{left:prekeys.get(id).length})}
// Hand out one single-use key, once, and only inside an accepted conversation.
if(p==='/api/claim'&&method==='POST'){const v=target();active(v);if(!connected(id,v.id))fail(403,'Chat consent required.');rate('claim:'+id,30,3600000);const have=prekeys.get(v.id)||[];if(!have.length)fail(409,'This person’s device has no keys ready. Try again when they’re online.');const oneTime=have[0];prekeys.set(v.id,have.slice(1));return reply(200,{keys:v.keys,oneTime})}
if(p==='/api/invite'&&method==='POST'){if(invitesFrom(u)>now())fail(403,'You can invite people one day after joining.');if(linksBy(id).length>=LINKS)fail(409,'You have used all your invitations.');rate('invite:'+id,10,3600000);const code=newLink(id);return reply(201,{code})}
if(p==='/api/uninvite'&&method==='POST'){const k=digest(String(b.code||'')),x=links.get(k);if(x?.by!==id||x.usedBy)fail(404,'Link not found.');links.delete(k);return reply(200,{ok:true})}
if(p==='/api/visibility'&&method==='POST'){if(!['available','busy','invisible'].includes(b.value))fail(400,'Invalid availability.');u.visibility=b.value;users.touch(id);return reply(200,{ok:true})}
if(p==='/api/request'&&method==='POST'){const v=target();active(v);if(!publicUser(v).online||blocked(id,v.id))fail(403,'User unavailable.');const k=pair(id,v.id),old=requests.get(k);if(old&&!canAsk(old,id))fail(409,old.status==='declined'?'This person is not available.':'A request or conversation already exists.');rate('req:'+id,5,3600000);requests.set(k,{id:randomUUID(),from:id,to:v.id,status:'pending',time:now()});return reply(201,{ok:true})}
if(p==='/api/decision'&&method==='POST'){const v=target(),x=requests.get(pair(id,v.id));if(!x||x.status!=='pending'||(b.action==='cancel'?x.from!==id:x.to!==id)||!['accept','decline','cancel'].includes(b.action))fail(403,'Invalid request decision.');if(b.action==='accept'){active(v);if(blocked(id,v.id))fail(403,'Blocked.')}x.status={accept:'accepted',decline:'declined',cancel:'cancelled'}[b.action];requests.touch(pair(id,v.id));return reply(200,{ok:true})}
if(p==='/api/send'&&method==='POST'){const v=target();active(v);if(!connected(id,v.id))fail(403,'Chat consent required.');
// Only Olm ciphertext is accepted. A readable message is an error, never a fallback.
if('text' in b)fail(400,'Messages must be encrypted. Refresh or update the app.');if(![0,1].includes(b.kind)||typeof b.body!=='string'||b.body.length<40||b.body.length>30000||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.body)||typeof b.id!=='string'||!/^[\w-]{10,80}$/.test(b.id))fail(400,'Invalid message.');
const k=key(id,b.id),old=dedup.get(k),hash=digest(b.kind+':'+b.body);if(old){if(old.to!==v.id||old.hash!==hash)fail(409,'Message ID already used with different content.');return reply(200,{message:{id:old.id,ref:b.id,from:id,to:v.id,time:old.time}})}
rate('msg:'+id,60,60000);if([...queue.values()].filter(m=>m.to===v.id).length>=100||queue.size>=2000||dedup.size>=100000)fail(503,'Delivery queue full.');
const m={id:randomUUID(),ref:b.id,from:id,to:v.id,kind:b.kind,body:b.body,time:now()};queue.set(m.id,m);dedup.set(k,{id:m.id,to:v.id,hash,time:m.time});const result=reply(201,{message:{id:m.id,ref:m.ref,from:id,to:v.id,time:m.time}});notify([id,v.id]);return result}
fail(404,'Unknown route.');}

const inviterName=id=>{const by=users.get(id)?.invitedBy;return !by||by==='operator'?null:users.get(by)?.name||'Deleted user'};

// Shared by both hosts: cross-origin rules for the installed app, then the API, then live updates.
async function handleApi(r,res,p){
  try{
    if(!p.startsWith('/api/admin/')&&appOrigins.has(r.headers.origin)){
      res.setHeader('Access-Control-Allow-Origin',r.headers.origin);res.setHeader('Vary','Origin');
      if(r.method==='OPTIONS'){res.writeHead(204,{'Access-Control-Allow-Methods':'GET, POST','Access-Control-Allow-Headers':'Authorization, Content-Type','Access-Control-Max-Age':'600'});return res.end();}
    }
    await api(r,res,p);
    if(r.method==='POST'&&res.statusCode<300&&!['/api/send','/api/ack'].includes(p))notify();
  }catch(e){if(!res.headersSent)output(res,e.status||500,{error:e.status?e.message:'Server error.'});else res.end();if(!e.status)console.error('Unexpected error',e.message);}
}
return { handleApi, api, auth, active, users, sessions, rate, connected, originOk, clientIp, cleanup:()=>{if(!storageFailed)cleanup();}, setNotify(f){notify=f;} };
}
