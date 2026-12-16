// One test per server-side defect found in the v0.2.3 review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createCipheriv, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openStorage } from '../storage.mjs';
import { device } from './device.mjs';

let haveWs = true; try { await import('ws'); } catch (e) { if (process.env.MAATA_REQUIRE_WS === '1') throw e; haveWs = false; }
const ADMIN = 'regression-admin-token-of-enough-length';
async function withServer(env, fn) {
  const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, MAATA_MODE: 'local', MAATA_ADMIN_TOKEN: ADMIN, PORT: '0', MAATA_REQUIRE_WS: '0', ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const base = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(Error('Startup timeout')), 5000);
      child.stdout.on('data', d => { out += d; const m = out.match(/127\.0\.0\.1:(\d+)/); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } });
      child.once('exit', c => { clearTimeout(timer); reject(Error('Server exited ' + c)); });
    });
    const call = async (p, body, token = '', headers = {}) => {
      const r = await fetch(`${base}/api/${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return [r.status, await r.json()];
    };
    const join = async name => { const d = device(), [s, b] = await call('register', { name, adult: true, agree: true, ...d.public() }); assert.equal(s, 201); return { id: b.user.id, token: b.token, d }; };
    const ask = (a, b) => call('request', { target: b.id }, a.token).then(r => r[0]);
    const decide = (a, b, action) => call('decision', { target: b.id, action }, a.token).then(r => r[0]);
    const send = async (a, b, text, id = randomBytes(8).toString('hex')) => { const [s] = await call('send', { target: b.id, id, kind: 1, body: Buffer.from(text.padEnd(60)).toString('base64') }, a.token); return [s, { message: a.d.sign(a.id, b.id, text, id) }]; };
    return await fn({ base, call, join, ask, decide, send });
  } finally {
    if (child.exitCode === null) { const done = once(child, 'exit'); child.kill(); await done; }
  }
}

test('requests: cancelled and ended can be retried, a decline is final for the person declined', () => withServer({}, async ({ call, join, ask, decide }) => {
  const a = await join('Alice'), b = await join('Bob');
  assert.equal(await ask(a, b), 201);
  assert.equal(await ask(a, b), 409);
  assert.equal(await decide(a, b, 'cancel'), 200);
  assert.equal(await ask(b, a), 201);
  assert.equal(await decide(a, b, 'accept'), 200);
  assert.equal((await call('end', { target: a.id }, b.token))[0], 200);
  assert.equal(await ask(a, b), 201);
  assert.equal(await decide(b, a, 'decline'), 200);
  assert.equal(await ask(a, b), 409);
  assert.equal(await ask(b, a), 201);
}));

test('unblock removes only your own block', () => withServer({}, async ({ call, join, ask }) => {
  const a = await join('Alice'), b = await join('Bob');
  await call('block', { target: b.id }, a.token);
  await call('block', { target: a.id }, b.token);
  assert.equal((await call('state', undefined, a.token))[1].blocked.length, 1);
  assert.equal((await call('unblock', { target: b.id }, a.token))[0], 200);
  assert.equal((await call('unblock', { target: b.id }, a.token))[0], 404);
  assert.equal(await ask(a, b), 403);
  assert.equal((await call('unblock', { target: a.id }, b.token))[0], 200);
  assert.equal(await ask(a, b), 201);
}));

test('a report can carry 30 long messages; large bodies still need a session', () => withServer({}, async ({ call, join, ask, decide, send }) => {
  const a = await join('Alice'), b = await join('Bob');
  await ask(a, b); await decide(b, a, 'accept');
  const evidence = [];
  for (let i = 0; i < 30; i++) evidence.push((await send(a, b, 'x'.repeat(2500)))[1].message);
  assert.equal((await call('report', { target: a.id, reason: 'Threats', evidence, block: true }, b.token))[0], 201);
  assert.equal((await call('report', { pad: 'x'.repeat(100000) }))[0], 401);
  assert.equal((await call('send', { pad: 'x'.repeat(100000) }, a.token))[0], 413);
}));

test('restriction reason, one appeal per decision, and lifting; restricted users can still block', () => withServer({}, async ({ call, join, ask, decide, send }) => {
  const a = await join('Alice'), b = await join('Bob');
  await ask(a, b); await decide(b, a, 'accept');
  const m = (await send(a, b, 'bad'))[1].message;
  assert.equal((await call('appeal', { text: 'nothing to appeal yet' }, a.token))[0], 409);
  await call('report', { target: a.id, reason: 'Harassment', evidence: [m] }, b.token);
  const report = (await call('admin/reports', undefined, ADMIN))[1].reports[0];
  assert.deepEqual([report.reporterName, report.targetName, report.targetStrikes], ['Bob', 'Alice', 0]);
  await call('admin/resolve', { id: report.id, action: 'emergency', note: 'Test decision' }, ADMIN);
  let mine = (await call('state', undefined, a.token))[1].me;
  assert.equal(mine.strikes, 3);
  assert.equal(mine.sanction.reason, 'Harassment');
  assert.equal(JSON.stringify(mine).includes('Test decision'), false);
  assert.equal((await call('block', { target: b.id }, a.token))[0], 200);
  assert.equal((await call('appeal', { text: 'Please look at this again' }, a.token))[0], 201);
  assert.equal((await call('appeal', { text: 'Please look at this again' }, a.token))[0], 409);
  assert.equal((await call('admin/appeal', { user: a.id, action: 'lift', note: 'Overturned' }, a.token))[0], 403);
  assert.equal((await call('admin/reports', undefined, ADMIN))[1].appeals.length, 1);
  assert.equal((await call('admin/appeal', { user: a.id, action: 'lift', note: 'Overturned' }, ADMIN))[0], 200);
  mine = (await call('state', undefined, a.token))[1].me;
  assert.equal(mine.strikes, 0);
}));

test('pilot: more than 20 testers can join through one proxy; failed attempts stay limited and cannot be spoofed', { skip: haveWs ? false : 'Install optional ws dependency to run this test' }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'maata-'));
  const invites = Array.from({ length: 30 }, (_, i) => `pilot-invite-${i}-`.padEnd(32, 'x'));
  const origin = 'https://maata.example';
  try {
    await withServer({ MAATA_MODE: 'pilot', MAATA_ORIGIN: origin, MAATA_REQUIRE_WS: '1', MAATA_DB: path.join(dir, 's.db'), MAATA_STORAGE_KEY: 'ab'.repeat(32), MAATA_INVITES: invites.join(','), MAATA_TRUST_PROXY: '1' }, async ({ call }) => {
      const one = device().public();
      const reg = (i, invite, ip) => call('register', { name: 'Tester' + i, adult: true, agree: true, invite, ...one }, '', { Origin: origin, 'X-Forwarded-For': ip }).then(r => r[0]);
      for (let i = 0; i < 28; i++) assert.equal(await reg(i, invites[i], '9.9.9.9'), 201);
      for (let i = 0; i < 20; i++) assert.equal(await reg('x' + i, 'wrong', `1.2.3.${i}, 8.8.8.8`), 403);
      assert.equal(await reg('y', 'wrong', '5.5.5.5, 8.8.8.8'), 429);
      assert.equal(await reg('z', invites[28], '7.7.7.7'), 201);
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('missing static files are 404, favicon exists', () => withServer({}, async ({ base }) => {
  assert.equal((await fetch(base + '/icon.svg')).status, 404);
  assert.equal((await fetch(base + '/favicon.ico')).status, 200);
}));

test('in-place changes survive a restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'maata-'));
  const env = { MAATA_DB: path.join(dir, 's.db'), MAATA_STORAGE_KEY: 'cd'.repeat(32) };
  let a, b, c;
  try {
    await withServer(env, async ({ call, join, ask, decide, send }) => {
      a = await join('Alice'); b = await join('Bob'); c = await join('Carol');
      await ask(a, b); await decide(b, a, 'accept');
      const m = (await send(a, b, 'evidence'))[1].message;
      await call('report', { target: a.id, reason: 'Threats', evidence: [m] }, b.token);
      const id = (await call('admin/reports', undefined, ADMIN))[1].reports[0].id;
      await call('admin/resolve', { id, action: 'strike', note: 'Confirmed' }, ADMIN);
      await call('visibility', { value: 'busy' }, b.token);
      await call('end', { target: a.id }, b.token);
      await call('block', { target: c.id }, a.token);
      await call('block', { target: b.id }, a.token);
      await call('unblock', { target: b.id }, a.token);
      await call('delete', {}, c.token);
    });
    await withServer(env, async ({ call }) => {
      const s = (await call('state', undefined, a.token))[1];
      assert.equal(s.me.strikes, 1);
      assert.equal(s.me.sanction.reason, 'Threats');
      assert.deepEqual(s.blocked.map(x => x.id), [c.id]);
      assert.equal(s.requests[0].status, 'ended');
      assert.equal((await call('state', undefined, b.token))[1].me.visibility, 'busy');
      assert.equal((await call('state', undefined, c.token))[0], 401);
      assert.equal((await call('admin/reports', undefined, ADMIN))[1].reports[0].status, 'strike');
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a v0.2.3 database is upgraded in place', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'maata-')), file = path.join(dir, 's.db'), hex = 'ef'.repeat(32);
  try {
    const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', Buffer.from(hex, 'hex'), nonce);
    c.setAAD(Buffer.from('maata-state-v1'));
    const enc = Buffer.concat([c.update(JSON.stringify({ secret: 'aa', users: [['u1', { name: 'Alice' }]], blocks: ['u1:u2'] })), c.final()]);
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE snapshot (id INTEGER PRIMARY KEY, data BLOB NOT NULL)');
    old.prepare('INSERT INTO snapshot VALUES(1,?)').run(Buffer.concat([nonce, c.getAuthTag(), enc]));
    old.close();
    const wrong = openStorage(file, '00'.repeat(32));
    assert.throws(() => wrong.load());
    wrong.close();
    for (let i = 0; i < 2; i++) {
      const db = openStorage(file, hex);
      assert.deepEqual(db.load(), { meta: [['secret', 'aa']], users: [['u1', { name: 'Alice' }]], blocks: [['u1:u2', true]] });
      db.close();
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('installed app origins: allowed for chat, never for moderation, and others refused', () => withServer({ MAATA_APP_ORIGINS: 'capacitor://localhost,https://localhost' }, async ({ base, call }) => {
  for (const Origin of ['capacitor://localhost', 'https://localhost']) {
    const pre = await fetch(base + '/api/register', { method: 'OPTIONS', headers: { Origin, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), Origin);
    assert.equal((await fetch(base + '/api/config', { headers: { Origin } })).headers.get('access-control-allow-origin'), Origin);
    assert.equal((await call('admin/reports', undefined, ADMIN, { Origin }))[0], 403);
  }
  const bad = { Origin: 'https://evil.example' };
  const pre = await fetch(base + '/api/register', { method: 'OPTIONS', headers: bad });
  assert.equal(pre.headers.get('access-control-allow-origin'), null);
  assert.equal((await call('register', { name: 'Mallory', adult: true, agree: true, ...device().public() }, '', bad))[0], 403);
}));

test('app bundle: https only, no moderation page, Android backup disabled', async () => {
  const { build } = await import('../mobile/scripts/build-web.mjs');
  const { mkdir, readFile, readdir, writeFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(tmpdir(), 'maata-'));
  try {
    const www = path.join(dir, 'www');
    await assert.rejects(build('http://chat.example.com', www));
    await assert.rejects(build('', www));
    await build('https://chat.example.com', www);
    assert.deepEqual((await readdir(www)).sort(), ['app.js', 'crypto', 'home.js', 'icon-192.png', 'icon-512.png', 'index.html', 'secure.js', 'style.css']);
    assert.match(await readFile(path.join(www, 'index.html'), 'utf8'), /connect-src 'self' https:\/\/chat\.example\.com wss:\/\/chat\.example\.com/);
    const main = path.join(dir, 'main');
    await mkdir(main);
    await writeFile(path.join(main, 'AndroidManifest.xml'), '<manifest><application android:allowBackup="true" android:label="x"><activity/></application></manifest>');
    for (let i = 0; i < 2; i++) {
      const child = spawn(process.execPath, ['mobile/scripts/harden-android.mjs', main]);
      assert.equal((await once(child, 'exit'))[0], 0);
    }
    const xml = await readFile(path.join(main, 'AndroidManifest.xml'), 'utf8');
    assert.equal(xml.match(/allowBackup="false"/g).length, 1);
    assert.equal(xml.match(/dataExtractionRules=/g).length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('invite links: single use, limited, delayed for new people, and dead once their creator is suspended', { skip: haveWs ? false : 'Install optional ws dependency to run this test' }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'maata-')), origin = 'https://maata.example', own = ['operator-code-number-one-1', 'operator-code-number-two-2'];
  const env = { MAATA_MODE: 'pilot', MAATA_ORIGIN: origin, MAATA_REQUIRE_WS: '1', MAATA_DB: path.join(dir, 's.db'), MAATA_STORAGE_KEY: 'ab'.repeat(32), MAATA_INVITES: own.join(','), MAATA_TRUST_PROXY: '1' };
  let kept, n = 0;
  try {
    await withServer(env, async ({ call }) => {
      const at = { Origin: origin, 'X-Forwarded-For': '9.9.9.9' };
      const post = (p, b, t) => call(p, b, t, at);
      const join = async invite => { const d = device(), [s, r] = await post('register', { name: 'Member ' + n++, adult: true, agree: true, invite, ...d.public() }); return [s, r.user && { id: r.user.id, token: r.token, d }]; };
      const mine = async u => (await call('state', undefined, u.token))[1].me.invites;
      const [, ann] = await join(own[0]);
      assert.deepEqual(await mine(ann), { left: 3, from: 0, open: [], joined: 0 });
      const codes = [];
      for (let i = 0; i < 3; i++) codes.push((await post('invite', {}, ann.token))[1].code);
      assert.equal((await post('invite', {}, ann.token))[0], 409);
      // Cancelling frees a place; nobody else can cancel it.
      const [, bob] = await join(codes[0]);
      assert.equal((await post('uninvite', { code: codes[1] }, bob.token))[0], 404);
      assert.equal((await post('uninvite', { code: codes[1] }, ann.token))[0], 200);
      assert.equal((await join(codes[1]))[0], 403);
      // Used once only, and the code is not shown again.
      assert.equal((await join(codes[0]))[0], 403);
      const after = await mine(ann);
      assert.deepEqual([after.left, after.joined, after.open.map(x => x.code)], [1, 1, [codes[2]]]);
      // Someone who was invited waits a day.
      assert.equal((await post('invite', {}, bob.token))[0], 403);
      assert.ok((await mine(bob)).from > Date.now() + 23 * 3600000);
      // Suspending Ann kills her open link, and the moderator sees who came in through her.
      await post('request', { target: bob.id }, ann.token); await post('decision', { target: ann.id, action: 'accept' }, bob.token);
      await post('report', { target: ann.id, reason: 'Threats', evidence: [ann.d.sign(ann.id, bob.id, 'bad')] }, bob.token);
      const r = (await call('admin/reports', undefined, ADMIN))[1].reports[0];
      assert.deepEqual([r.targetInvitedBy, r.targetInvited], [null, [{ name: 'Member 1', strikes: 0 }]]);
      assert.equal((await post('admin/resolve', { id: r.id, action: 'emergency', note: 'Confirmed' }, ADMIN))[0], 200);
      assert.equal((await join(codes[2]))[0], 403);
      assert.equal((await post('invite', {}, ann.token))[0], 403);
      // Operator links.
      assert.equal((await post('admin/invites', { count: 2 }, bob.token))[0], 403);
      assert.equal((await post('admin/invites', { count: 21 }, ADMIN))[0], 400);
      const [s, made] = await post('admin/invites', { count: 2 }, ADMIN);
      assert.equal(s, 201);
      const [joined, cat] = await join(made.codes[0]);
      assert.equal(joined, 201);
      assert.equal((await mine(cat)).from, 0);
      kept = made.codes;
    });
    await withServer(env, async ({ call }) => {
      const at = { Origin: origin, 'X-Forwarded-For': '9.9.9.8' }, join = async invite => (await call('register', { name: 'Later ' + n++, adult: true, agree: true, invite, ...device().public() }, '', at))[0];
      assert.equal(await join(kept[0]), 403);
      assert.equal(await join(kept[1]), 201);
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
