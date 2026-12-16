export const fixedTime = Date.parse('2026-01-15T10:42:00Z');
const person = (id,name) => ({id,name,online:true,visibility:'available'});
export const me = {...person('test-a','SkyWalker'),strikes:0,until:0};
export const people = [person('test-b','Moonlight'),person('test-c','OceanSoul'),person('test-d','BlueSky'),person('test-e','Dreamer')];
const request = (p,status,from=me.id) => ({id:`req-${p.id}`,from,to:from===me.id?p.id:me.id,status,time:fixedTime,other:p});
const message = (id,from,to,text,time) => ({id,ref:id,from,to,text,time,at:time,signature:'synthetic-only'});
export const messages = [message('msg-1','test-b',me.id,'Hey! How is your day going? 😊',fixedTime-120000),message('msg-2',me.id,'test-b','Pretty good! Just relaxing.',fixedTime-60000)];
export async function mockSession(page, screen='discover') {
  await page.clock.setFixedTime(new Date(fixedTime));
  let state={me:{...me},people:people.map(x=>({...x})),requests:[],blocked:[],inbox:[]};
  if (screen==='requests') state.requests=[request(people[1],'pending',people[1].id),request(people[2],'pending')];
  if (screen==='chat') {state.requests=[request(people[0],'accepted')];}
  if (screen==='empty') state.people=[];
  if (screen==='suspended') {state.me.strikes=3;state.people=[];state.me.sanction={reason:'Harassment',time:fixedTime};}
  if (!['welcome','home'].includes(screen)) await page.addInitScript(({me,messages})=>{localStorage.setItem('maata.session','synthetic-visual-token');localStorage.setItem('maata.profile',JSON.stringify(me));
    // A device that already has keys and, on the chat screen, two opened messages.
    const r=indexedDB.open('maata-local',2);r.onupgradeneeded=()=>{const m=r.result.createObjectStore('messages',{keyPath:'id'}),d=r.result.createObjectStore('device');d.put('synthetic','account');for(const x of messages)m.put(x);};r.onsuccess=()=>r.result.close();},{me:state.me,messages:screen==='chat'?messages:[]});
  await page.routeWebSocket('**/realtime',ws=>ws.onMessage(raw=>{const m=JSON.parse(String(raw));if(m.type==='auth')ws.send(JSON.stringify({type:'ready'}));}));
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;const method=route.request().method();
    const json=(body,status=200)=>route.fulfill({status,json:body});
    if(path==='/api/state'&&method==='GET')return json(state);
    if(path==='/api/ack'&&method==='POST'){const ids=route.request().postDataJSON().ids;state.inbox=state.inbox.filter(m=>!ids.includes(m.id));return json({ok:true});}
    if(path==='/api/request'&&method==='POST'){const p=state.people.find(p=>p.id===route.request().postDataJSON().target);if(!p)return json({error:'Unknown fixture user'},404);state.requests.push(request(p,'pending'));return json({ok:true},201);}
    if(path==='/api/admin/reports'&&method==='GET')return json({reports:[{id:'R-1001',reporter:'test-a',target:'test-b',reason:'Harassment',status:'pending',reporterName:'SkyWalker',targetName:'Moonlight',targetStrikes:1,targetPast:[{reason:'Spam or scam',status:'strike',reviewed:fixedTime-86400000}],time:fixedTime,evidence:[message('report-1','test-b','test-a','Synthetic reported text',fixedTime)]}]});
    return json({error:'Unexpected visual fixture API: '+path},400);
  });
  await page.goto(screen==='admin'?'/admin.html':screen==='welcome'?'/#join':'/');
}
