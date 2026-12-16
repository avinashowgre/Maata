// What the server may and may not do with encrypted messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { device } from './device.mjs';
process.env.MAATA_ADMIN_TOKEN = 'test-admin';
const { server } = await import('../server.mjs');
await new Promise(r => server.listen(0, '127.0.0.1', r));
test.after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}/api/`;
const call = async (p, body, token = '') => {
  const r = await fetch(base + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return [r.status, await r.json()];
};
let n = 0;
async function join(d = device()) {
  const [s, r] = await call('register', { name: 'Person ' + n++, adult: true, agree: true, ...d.public() });
  assert.equal(s, 201);
  return { d, id: r.user.id, token: r.token };
}
async function pair() {
  const a = await join(), b = await join();
  await call('request', { target: b.id }, a.token);
  await call('decision', { target: a.id, action: 'accept' }, b.token);
  return [a, b];
}
const state = u => call('state', undefined, u.token).then(r => r[1]);

test('a message travels encrypted; the server never holds the text', async () => {
  const [a, b] = await pair(), [, offer] = await call('claim', { target: b.id }, a.token);
  const packet = a.d.seal(b.id, 'the secret plan', undefined, offer);
  const [status, reply] = await call('send', packet, a.token);
  assert.equal(status, 201);
  const s = await state(b);
  for (const seen of [packet, reply, s]) assert.equal(JSON.stringify(seen).includes('secret plan'), false);
  assert.equal(b.d.open(a.id, s.requests[0].other.keys.identity, s.inbox[0]), 'the secret plan');
});

test('readable or malformed messages are refused, never relayed', async () => {
  const [a, b] = await pair(), body = 'A'.repeat(80), id = 'message-0001';
  for (const bad of [{ text: 'hello' }, { text: 'hello', kind: 1, body }, { kind: 2, body }, { kind: 1, body: 'plain words here, not base64 at all, really!!' }, { kind: 1, body: 'AAAA' }, { kind: 1, body: 'A'.repeat(30001) }])
    assert.equal((await call('send', { target: b.id, id, ...bad }, a.token))[0], 400);
  assert.equal((await state(b)).inbox.length, 0);
});

test('accounts need valid, self-signed keys', async () => {
  const good = device().public(), other = device().public(), base = { adult: true, agree: true };
  const zero = 'A'.repeat(43);
  for (const bad of [{}, { keys: good.keys }, { ...good, oneTime: [] }, { keys: { ...good.keys, identity: other.keys.identity }, oneTime: good.oneTime }, { keys: good.keys, oneTime: other.oneTime }, { keys: { ...good.keys, identity: zero }, oneTime: good.oneTime }])
    assert.equal((await call('register', { name: 'Bad ' + n++, ...base, ...bad }))[0], 400);
});

test('single-use keys: given once, only inside a chat, and can be topped up', async () => {
  const [a, b] = await pair(), c = await join();
  assert.equal((await call('claim', { target: b.id }, c.token))[0], 403);
  const seen = new Set();
  for (let i = 0; i < 5; i++) seen.add((await call('claim', { target: b.id }, a.token))[1].oneTime.key);
  assert.equal(seen.size, 5);
  assert.equal((await call('claim', { target: b.id }, a.token))[0], 409);
  assert.equal((await state(b)).me.oneTimeLeft, 0);
  assert.equal((await call('keys', { oneTime: c.d.oneTime(3) }, b.token))[0], 400);
  assert.deepEqual(await call('keys', { oneTime: b.d.oneTime(3) }, b.token), [200, { left: 3 }]);
  assert.equal((await call('claim', { target: b.id }, a.token))[0], 200);
});

test('public keys are shown only to people who both accepted', async () => {
  const a = await join(), b = await join();
  await call('request', { target: b.id }, a.token);
  assert.equal((await state(a)).requests[0].other.keys, undefined);
  assert.equal((await state(a)).people.some(p => p.keys), false);
  await call('decision', { target: a.id, action: 'accept' }, b.token);
  assert.ok((await state(a)).requests[0].other.keys.identity);
  await call('block', { target: a.id }, b.token);
  assert.equal((await state(a)).requests[0].other.keys, undefined);
});

test('reports: only words the person really signed, to this person, count as evidence', async () => {
  const [a, b] = await pair(), c = await join();
  const report = evidence => call('report', { target: a.id, reason: 'Threats', evidence }, b.token).then(r => r[0]);
  const real = a.d.sign(a.id, b.id, 'a real threat');
  assert.equal(await report([{ ...real, text: 'something worse' }]), 400);
  assert.equal(await report([{ ...real, at: real.at + 1 }]), 400);
  assert.equal(await report([b.d.sign(a.id, b.id, 'forged by the reporter')]), 400);
  assert.equal(await report([a.d.sign(a.id, c.id, 'said to someone else')]), 400);
  assert.equal(await report([{ ...real, to: c.id }]), 400);
  assert.equal(await report([real]), 201);
  const r = (await call('admin/reports', undefined, 'test-admin'))[1].reports.find(x => x.target === a.id);
  assert.equal(r.evidence[0].text, 'a real threat');
});
