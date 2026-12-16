// Live connections on Node, using the maintained ws package. The rules live in live.mjs.
import { WebSocketServer, WebSocket } from 'ws';
import { createLive } from './live.mjs';
export async function attachRealtime(server, core) {
  const { originOk, rate, clientIp } = core, live = createLive(core);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 34000, perMessageDeflate: false, clientTracking: true });
  const open = new Map();
  server.on('upgrade', (req, socket, head) => {
    try {
      if (req.url !== '/realtime' || !originOk(req) || wss.clients.size >= 200) throw Error();
      rate('upgrade:' + clientIp(req), 60, 60000);
      wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
    } catch { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); }
  });
  wss.on('connection', (ws, req) => {
    const conn = { send: text => { if (ws.readyState === WebSocket.OPEN) ws.send(text); }, close: (code, reason) => ws.close(code, reason), busy: () => ws.bufferedAmount > 65536 };
    const peer = live.open(conn, { headers: req.headers, socket: req.socket, ip: clientIp(req) });
    ws.alive = true;
    open.set(ws, peer);
    ws.on('error', () => {});
    ws.on('pong', () => { ws.alive = true; });
    ws.on('close', () => { peer.closed(); open.delete(ws); });
    ws.on('message', (raw, binary) => peer.message(binary ? null : raw.toString()));
  });
  const heartbeat = setInterval(() => {
    for (const [ws, peer] of open) {
      if (!ws.alive) { ws.terminate(); continue; }
      if (!peer.valid()) { ws.close(1008, 'Session revoked'); continue; }
      ws.alive = false;
      ws.ping();
    }
  }, 25000);
  heartbeat.unref();
  server.on('close', () => { clearInterval(heartbeat); for (const ws of wss.clients) ws.terminate(); wss.close(); });
  return live.notify;
}
