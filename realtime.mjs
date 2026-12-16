// Transport only: relays ciphertext and typing signals. Use maintained ws, never custom framing.
import { WebSocketServer, WebSocket } from 'ws';
export async function attachRealtime(server,{originOk,auth,active,api,users,sessions,rate,clientIp,connected}){
 const wss=new WebSocketServer({noServer:true,maxPayload:34000,perMessageDeflate:false,clientTracking:true});
 const peers=new Map();
 function send(ws,data){if(ws.readyState!==WebSocket.OPEN)return;if(ws.bufferedAmount>65536){ws.close(1013,'Slow connection');return;}ws.send(JSON.stringify(data));}
 function notify(ids){for(const [ws,ctx] of peers){if(!ctx.id)continue;const u=users.get(ctx.id);if(!u||u.deleted||sessions.get(ctx.token)!==ctx.id){ws.close(1008,'Session revoked');continue;}if(!ids||ids.includes(ctx.id))send(ws,{type:'changed'});}}
 server.on('upgrade',(req,socket,head)=>{
  try{if(req.url!=='/realtime'||!originOk(req)||wss.clients.size>=200)throw Error();rate('upgrade:'+clientIp(req),60,60000);wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws,req));}catch{socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
 });
 wss.on('connection',(ws,req)=>{
  const ip=clientIp(req);const ctx={id:null,token:null,alive:true,working:false};peers.set(ws,ctx);
  const deadline=setTimeout(()=>{if(!ctx.id)ws.close(1008,'Authentication required');},5000);deadline.unref();
  ws.on('error',()=>{});ws.on('pong',()=>{ctx.alive=true;});
  ws.on('close',()=>{clearTimeout(deadline);peers.delete(ws);});
  ws.on('message',async(raw,binary)=>{
   // A typing signal can share a packet with a send; drop it rather than treat it as an overlapping command.
   if(ctx.working){try{if(JSON.parse(raw.toString()).type==='typing')return;}catch{}ws.close(1008,'Concurrent commands');return;}ctx.working=true;
   try{if(binary)throw Error('Text frames required');const m=JSON.parse(raw.toString());rate('socket:'+(ctx.id||ip),240,60000);
    if(!ctx.id){if(m.type!=='auth'||typeof m.token!=='string'||m.token.length!==64)throw Error('Authentication required');const u=auth({headers:{authorization:'Bearer '+m.token}});if([...peers.values()].filter(x=>x.id===u.id).length>=3)throw Error('Connection limit');ctx.id=u.id;ctx.token=m.token;clearTimeout(deadline);send(ws,{type:'ready'});return;}
    const u=auth({headers:{authorization:'Bearer '+ctx.token}});active(u);
    // Typing is relayed only inside an accepted, unblocked conversation. It is never stored or logged.
    if(m.type==='typing'){if(typeof m.target==='string'&&connected(u.id,m.target))for(const [other,c] of peers)if(c.id===m.target)send(other,{type:'typing',from:u.id,on:m.on===true});return;}
    if(m.type!=='send'||typeof m.rid!=='string'||m.rid.length>80||!m.body||typeof m.body!=='object')throw Error('Unknown command');
    // The same server-side consent, block, suspension, quota and validation path as HTTP.
    const response={status:500,writeHead(status){this.status=status;},end(body){send(ws,{type:'result',rid:m.rid,status:this.status,data:JSON.parse(body)});}};
    try{await api({method:'POST',headers:{...req.headers,authorization:'Bearer '+ctx.token},socket:req.socket},response,'/api/send',m.body);}catch(e){send(ws,{type:'result',rid:m.rid,status:e.status||500,data:{error:e.status?e.message:'Server error.'}});}
   }catch{ws.close(1008,'Invalid command or session');}finally{ctx.working=false;}
  });
 });
 const heartbeat=setInterval(()=>{for(const [ws,ctx] of peers){if(!ctx.alive){ws.terminate();continue;}if(ctx.id&&sessions.get(ctx.token)!==ctx.id){ws.close(1008,'Session revoked');continue;}ctx.alive=false;ws.ping();}},25000);heartbeat.unref();
 server.on('close',()=>{clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();wss.close();});
 return notify;
}
