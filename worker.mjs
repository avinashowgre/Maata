// Runs Maata on Cloudflare's free plan. The rules live in core.mjs, the same ones Node uses.
// One Durable Object holds all state: a single writer, so consent and blocks can never race.
import { DurableObject } from 'cloudflare:workers';
import { createCore } from './core.mjs';
import { createLive } from './live.mjs';
import { openRecords } from './records.mjs';

const list = x => (x || '').split(',').map(v => v.trim()).filter(Boolean);
const refuse = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

export class Maata extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    sql.exec('CREATE TABLE IF NOT EXISTS record (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data BLOB NOT NULL) WITHOUT ROWID');
    const storage = openRecords({
      all: () => sql.exec('SELECT id,kind,data FROM record'),
      put: (id, kind, data) => { sql.exec('INSERT INTO record VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data', id, kind, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)); },
      del: id => { sql.exec('DELETE FROM record WHERE id=?', id); },
      transaction: work => ctx.storage.transactionSync(work),
    }, env.MAATA_STORAGE_KEY);
    this.testing = env.MAATA_OPEN_TEST === '1';
    this.core = createCore({
      storage,
      pilot: !this.testing,
      admin: env.MAATA_ADMIN_TOKEN || '',
      inviteCodes: list(env.MAATA_INVITES),
      appOriginList: list(env.MAATA_APP_ORIGINS),
      originFor: r => r.origin,
      clientIp: r => r.ip,
      // Memory and disk could now differ. Restart from what was really saved.
      onStorageFailure: () => setTimeout(() => ctx.abort('Storage write failed'), 100),
    });
    this.live = createLive(this.core);
    this.core.setNotify(this.live.notify);
    this.connections = 0;
  }

  async fetch(request) {
    const url = new URL(request.url), local = ['127.0.0.1', 'localhost'].includes(url.hostname);
    // The open test mode has no invitations, so it must never answer on a public address.
    if (this.testing && !local) return refuse(503, 'Test mode is for local use only.');
    const r = {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      origin: url.origin,
      ip: (this.testing && request.headers.get('x-forwarded-for')) || request.headers.get('cf-connecting-ip') || 'unknown',
      [Symbol.asyncIterator]: async function* () { if (request.body) yield* request.body; },
    };
    if (url.pathname === '/realtime') return this.connect(request, r);

    let status = 200, body = null;
    const headers = new Headers();
    const res = {
      statusCode: 200, headersSent: false,
      setHeader(name, value) { headers.set(name, value); },
      writeHead(code, more = {}) { status = this.statusCode = code; this.headersSent = true; for (const [k, v] of Object.entries(more)) headers.set(k, v); },
      end(data) { if (data !== undefined) body = data; },
    };
    await this.core.handleApi(r, res, url.pathname);
    return new Response(body, { status, headers });
  }

  connect(request, r) {
    try {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket' || !this.core.originOk(r) || this.connections >= 200) throw Error();
      this.core.rate('upgrade:' + r.ip, 60, 60000);
    } catch { return refuse(403, 'Connection refused.'); }
    const [client, ws] = Object.values(new WebSocketPair());
    ws.accept();
    this.connections++;
    const peer = this.live.open({
      send: text => { try { ws.send(text); } catch { /* closed while sending */ } },
      close: (code, reason) => { try { ws.close(code, reason); } catch { /* already closed */ } end(); },
      busy: () => false,
    }, r);
    let ended = false;
    const end = () => { if (!ended) { ended = true; this.connections--; peer.closed(); } };
    ws.addEventListener('message', e => peer.message(typeof e.data === 'string' && e.data.length <= 34000 ? e.data : null));
    ws.addEventListener('close', () => { try { ws.close(); } catch { /* already closed */ } end(); });
    ws.addEventListener('error', end);
    return new Response(null, { status: 101, webSocket: client });
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/api/') && pathname !== '/realtime') return env.ASSETS.fetch(request);
    if (!/^[a-fA-F0-9]{64}$/.test(env.MAATA_STORAGE_KEY || '') || (env.MAATA_OPEN_TEST !== '1' && (!env.MAATA_ADMIN_TOKEN || !env.MAATA_INVITES)))
      return refuse(503, 'Maata is not set up yet: add MAATA_STORAGE_KEY, MAATA_ADMIN_TOKEN and MAATA_INVITES as secrets.');
    return env.MAATA.getByName('maata').fetch(request);
  },
};
