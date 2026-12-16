// What is specific to Cloudflare: permanent storage, invitations, headers, sockets and setup errors.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { device } from '../device.mjs';
import { startWorker } from './runtime.mjs';
const port = 4290, origin = `http://127.0.0.1:${port}`;
const call = async (p, body, token = '', headers = {}) => {
  const r = await fetch(`${origin}/api/${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { Origin: origin, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return [r.status, await r.json(), r.headers];
};
const join = async (name, more = {}, d = device()) => { const [s, r] = await call('register', { name, adult: true, agree: true, ...more, ...d.public() }); assert.equal(s, 201, JSON.stringify(r)); return { d, id: r.user.id, token: r.token }; };

test('accounts, chats and waiting messages survive a full restart', async () => {
  let w = await startWorker({ port }), a, b;
  try {
    a = await join('Alice'); b = await join('Bob');
    assert.equal((await call('request', { target: b.id }, a.token))[0], 201);
    assert.equal((await call('decision', { target: a.id, action: 'accept' }, b.token))[0], 200);
    const [, offer] = await call('claim', { target: b.id }, a.token);
    assert.equal((await call('send', a.d.seal(b.id, 'kept overnight', undefined, offer), a.token))[0], 201);
    assert.equal((await call('report', { target: a.id, reason: 'Threats', evidence: [a.d.sign(a.id, b.id, 'signed words')] }, b.token))[0], 201);
    assert.equal((await call('report', { target: a.id, reason: 'Threats', evidence: [{ ...a.d.sign(a.id, b.id, 'signed words'), text: 'changed' }] }, b.token))[0], 400);
    await w.stop();
    w = await startWorker({ port, state: w.dir });
    const [status, s] = await call('state', undefined, b.token);
    assert.equal(status, 200);
    assert.equal(s.requests[0].status, 'accepted');
    assert.equal(b.d.open(a.id, s.requests[0].other.keys.identity, s.inbox[0]), 'kept overnight');
    assert.equal((await call('admin/reports', undefined, 'synthetic-visual-test-admin', { Origin: origin }))[1].reports.length, 1);
    // The wrong storage key must never open the data or start empty over it.
    await w.stop();
    w = await startWorker({ port, state: w.dir, broken: true, vars: { MAATA_STORAGE_KEY: 'cd'.repeat(32) } });
    assert.ok((await fetch(`${origin}/api/state`, { headers: { Authorization: 'Bearer ' + b.token } })).status >= 500);
    await w.stop();
    w = await startWorker({ port, state: w.dir });
    assert.equal((await call('state', undefined, b.token))[0], 200);
  } finally { await w.stop(); }
});

test('live updates, typing, and only the newest three connections', async () => {
  const w = await startWorker({ port });
  try {
    const a = await join('Alice'), b = await join('Bob');
    await call('request', { target: b.id }, a.token); await call('decision', { target: a.id, action: 'accept' }, b.token);
    const connect = (u, from = origin) => new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/realtime`, { origin: from });
      ws.seen = []; ws.ended = new Promise(r => ws.on('close', r));
      ws.on('error', reject);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: u.token })));
      ws.on('message', d => { const m = JSON.parse(d); ws.seen.push(m); if (m.type === 'ready') resolve(ws); });
    });
    const until = async f => { for (let i = 0; i < 60; i++) { if (f()) return; await new Promise(r => setTimeout(r, 50)); } assert.fail('Timed out: ' + f); };
    await assert.rejects(connect(a, 'https://evil.example'));
    const wa = await connect(a), wb = await connect(b);
    wa.send(JSON.stringify({ type: 'typing', target: b.id, on: true }));
    await until(() => wb.seen.some(m => m.type === 'typing' && m.from === a.id && m.on));
    const [, offer] = await call('claim', { target: b.id }, a.token);
    wa.send(JSON.stringify({ type: 'send', rid: 'r1', body: a.d.seal(b.id, 'live', undefined, offer) }));
    await until(() => wa.seen.some(m => m.type === 'result' && m.status === 201));
    await until(() => wb.seen.some(m => m.type === 'changed'));
    const more = [await connect(b), await connect(b), await connect(b)];
    assert.equal(await wb.ended, 4000);
    for (const ws of [wa, ...more]) ws.close();
  } finally { await w.stop(); }
});

test('real setup: invitations required, pages protected, test mode and missing secrets refused', async () => {
  const invite = 'a-long-random-invitation-code-1', real = { MAATA_OPEN_TEST: '', MAATA_INVITES: invite, MAATA_ADMIN_TOKEN: 'x'.repeat(40) };
  let w = await startWorker({ port, vars: real });
  try {
    assert.equal((await call('config'))[1].inviteRequired, true);
    assert.equal((await call('register', { name: 'Nobody', adult: true, agree: true, invite: 'wrong', ...device().public() }))[0], 403);
    const a = await join('Invited', { invite });
    assert.equal((await call('register', { name: 'Second', adult: true, agree: true, invite, ...device().public() }))[0], 403);
    assert.equal((await call('visibility', { value: 'busy' }, a.token, { Origin: 'https://evil.example' }))[0], 403);
    assert.equal((await call('state', undefined, a.token, { Origin: 'https://localhost' }))[2].get('access-control-allow-origin'), 'https://localhost');
    const page = await fetch(origin + '/');
    assert.match(await page.text(), /Maata/);
    assert.match(page.headers.get('content-security-policy'), /wasm-unsafe-eval/);
    assert.equal((await fetch(origin + '/crypto/maata_crypto_bg.wasm')).headers.get('content-type'), 'application/wasm');
    assert.equal((await fetch(origin + '/server.mjs')).status, 404);
    await w.stop();
    w = await startWorker({ port, vars: { ...real, MAATA_INVITES: '' } });
    assert.equal((await call('config'))[0], 503);
  } finally { await w.stop(); }
});
