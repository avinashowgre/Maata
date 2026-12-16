// Runs against the compiled WebAssembly, the same code phones will run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initSync, Account, Session, verify } from '../pkg-web/maata_crypto.js';
initSync({ module: readFileSync(new URL('../pkg-web/maata_crypto_bg.wasm', import.meta.url)) });

function pair() {
  const ann = new Account(), ben = new Account();
  const [otk] = JSON.parse(ben.newOneTimeKeys(1));
  ben.markPublished();
  return { ann, ben, otk, out: ann.startSession(ben.identityKey(), otk) };
}

test('two people talk in both directions, and the server only sees ciphertext', () => {
  const { ann, ben, out } = pair();
  const first = out.encrypt('meet at the bookshop 😊');
  assert.equal(Buffer.from(first.body).includes(Buffer.from('bookshop')), false);
  const accepted = ben.acceptSession(ann.identityKey(), first.body);
  assert.equal(accepted.text, 'meet at the bookshop 😊');
  const back = accepted.takeSession();
  const reply = back.encrypt('yes');
  assert.equal(out.decrypt(reply.kind, reply.body), 'yes');
  const next = out.encrypt('great');
  assert.equal(next.kind, 1);
  assert.equal(back.decrypt(next.kind, next.body), 'great');
});

test('the same text never encrypts to the same bytes', () => {
  const { out } = pair();
  assert.notDeepEqual(out.encrypt('hi').body, out.encrypt('hi').body);
});

test('changed and replayed messages are refused', () => {
  const { ann, ben, out } = pair();
  const back = ben.acceptSession(ann.identityKey(), out.encrypt('one').body).takeSession();
  const reply = back.encrypt('two'); out.decrypt(reply.kind, reply.body);
  const m = out.encrypt('three'), bad = Uint8Array.from(m.body);
  bad[bad.length - 12] ^= 1;
  assert.throws(() => back.decrypt(m.kind, bad));
  assert.equal(back.decrypt(m.kind, m.body), 'three');
  assert.throws(() => back.decrypt(m.kind, m.body));
});

test('messages can arrive out of order', () => {
  const { ann, ben, out } = pair();
  const back = ben.acceptSession(ann.identityKey(), out.encrypt('0').body).takeSession();
  const a = out.encrypt('a'), b = out.encrypt('b');
  assert.equal(back.decrypt(b.kind, b.body), 'b');
  assert.equal(back.decrypt(a.kind, a.body), 'a');
});

test('a third person cannot read or impersonate', () => {
  const { ann, ben, out } = pair(), eve = new Account(), m = out.encrypt('private');
  assert.throws(() => eve.acceptSession(ann.identityKey(), m.body));
  assert.throws(() => ben.acceptSession(eve.identityKey(), m.body));
});

test('a one-time key works once', () => {
  const { ann, ben, otk, out } = pair();
  ben.acceptSession(ann.identityKey(), out.encrypt('first').body);
  const again = new Account(), second = again.startSession(ben.identityKey(), otk);
  assert.throws(() => ben.acceptSession(again.identityKey(), second.encrypt('reuse').body));
});

test('all-zero keys are refused (the flaw reported in February 2026)', () => {
  const zero = Buffer.alloc(32).toString('base64').replace(/=+$/, '');
  assert.throws(() => new Account().startSession(zero, zero));
});

test('saved state survives a restart and needs the right storage key', () => {
  const { ann, ben, out } = pair(), key = randomBytes(32);
  const ben2 = Account.load(ben.save(key), key);
  assert.equal(ben2.identityKey(), ben.identityKey());
  const back = ben2.acceptSession(ann.identityKey(), out.encrypt('hello').body).takeSession();
  const saved = back.save(key), m = out.encrypt('after restart');
  assert.equal(Session.load(saved, key).decrypt(m.kind, m.body), 'after restart');
  assert.throws(() => Session.load(saved, randomBytes(32)));
  assert.throws(() => Account.load(ben.save(key), randomBytes(32)));
  assert.throws(() => ben.save(randomBytes(16)));
});

test('signatures prove who wrote a reported message', () => {
  const ann = new Account(), ben = new Account(), text = JSON.stringify(['maata-message-v1', 'ann', 'ben', 'id-1', 'abusive text']);
  const s = ann.sign(text);
  assert.equal(verify(ann.signingKey(), text, s), true);
  assert.equal(verify(ann.signingKey(), text + '!', s), false);
  assert.equal(verify(ben.signingKey(), text, s), false);
  assert.equal(verify('nonsense', text, s), false);
});
