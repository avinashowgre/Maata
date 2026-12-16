// Live connections, independent of the WebSocket library. Relays ciphertext and typing signals.
// conn: {send(text), close(code, reason), busy()}
export function createLive({ auth, active, api, users, sessions, rate, connected }) {
  const peers = new Map();
  function send(conn, data) {
    if (conn.busy()) return conn.close(1013, 'Slow connection');
    conn.send(JSON.stringify(data));
  }
  const valid = ctx => sessions.get(ctx.token) === ctx.id && users.get(ctx.id) && !users.get(ctx.id).deleted;
  function notify(ids) {
    for (const [conn, ctx] of peers) {
      if (!ctx.id) continue;
      if (!valid(ctx)) conn.close(1008, 'Session revoked');
      else if (!ids || ids.includes(ctx.id)) send(conn, { type: 'changed' });
    }
  }
  // request: {headers, ip} of the connection. Returns handlers for its messages and its end.
  function open(conn, request) {
    const ctx = { id: null, token: null, working: false };
    peers.set(conn, ctx);
    const deadline = setTimeout(() => { if (!ctx.id) conn.close(1008, 'Authentication required'); }, 5000);
    deadline.unref?.();
    return {
      valid: () => !ctx.id || valid(ctx),
      closed() { clearTimeout(deadline); peers.delete(conn); },
      async message(raw) {
        if (ctx.working) {
          // A typing signal can share a packet with a send; drop it rather than treat it as an overlapping command.
          try { if (JSON.parse(raw).type === 'typing') return; } catch {}
          return conn.close(1008, 'Concurrent commands');
        }
        ctx.working = true;
        try {
          if (typeof raw !== 'string') throw Error('Text frames required');
          const m = JSON.parse(raw);
          rate('socket:' + (ctx.id || request.ip), 240, 60000);
          if (!ctx.id) {
            if (m.type !== 'auth' || typeof m.token !== 'string' || m.token.length !== 64) throw Error('Authentication required');
            const u = auth({ headers: { authorization: 'Bearer ' + m.token } });
            // Keep the newest three. 4000 tells an older tab to wait until it is looked at again.
            const mine = [...peers].filter(([, c]) => c.id === u.id);
            for (const [old, c] of mine.slice(0, Math.max(0, mine.length - 2))) { c.id = null; peers.delete(old); old.close(4000, 'Opened elsewhere'); }
            ctx.id = u.id;
            ctx.token = m.token;
            clearTimeout(deadline);
            return send(conn, { type: 'ready' });
          }
          const u = auth({ headers: { authorization: 'Bearer ' + ctx.token } });
          active(u);
          // Typing is relayed only inside an accepted, unblocked conversation. It is never stored or logged.
          if (m.type === 'typing') {
            if (typeof m.target === 'string' && connected(u.id, m.target)) for (const [other, c] of peers) if (c.id === m.target) send(other, { type: 'typing', from: u.id, on: m.on === true });
            return;
          }
          if (m.type !== 'send' || typeof m.rid !== 'string' || m.rid.length > 80 || !m.body || typeof m.body !== 'object') throw Error('Unknown command');
          // The same consent, block, suspension, quota and validation path as HTTP.
          const response = { status: 500, writeHead(status) { this.status = status; }, end(body) { send(conn, { type: 'result', rid: m.rid, status: this.status, data: JSON.parse(body) }); } };
          try { await api({ ...request, method: 'POST', headers: { ...request.headers, authorization: 'Bearer ' + ctx.token } }, response, '/api/send', m.body); }
          catch (e) { send(conn, { type: 'result', rid: m.rid, status: e.status || 500, data: { error: e.status ? e.message : 'Server error.' } }); }
        } catch { conn.close(1008, 'Invalid command or session'); } finally { ctx.working = false; }
      },
    };
  }
  return { open, notify };
}
