// A real Maata device for server tests: the same WebAssembly and message format the app uses.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { initSync, Account } from '../public/crypto/maata_crypto.js';
initSync({ module: readFileSync(new URL('../public/crypto/maata_crypto_bg.wasm', import.meta.url)) });
export function device() {
  const account = new Account(), identity = account.identityKey(), signing = account.signingKey(), sessions = new Map();
  const oneTime = (n = 5) => { const list = JSON.parse(account.newOneTimeKeys(n)).map(key => ({ key, signature: account.sign(JSON.stringify(['maata-one-time-v1', identity, key])) })); account.markPublished(); return list; };
  const d = {
    account, oneTime,
    public: () => ({ keys: { identity, signing, signature: account.sign(JSON.stringify(['maata-identity-v1', identity, signing])) }, oneTime: oneTime() }),
    sign: (from, to, text, id = randomUUID(), at = Date.now()) => ({ id, from, to, text, at, signature: account.sign(JSON.stringify(['maata-message-v1', from, to, id, at, text])) }),
    // offer: what /api/claim returned
    seal(target, text, id = randomUUID(), offer) {
      if (!sessions.has(target)) sessions.set(target, account.startSession(offer.keys.identity, offer.oneTime.key));
      const e = sessions.get(target).encrypt(text);
      return { target, id, kind: e.kind, body: Buffer.from(e.body).toString('base64') };
    },
    open(from, theirIdentity, m) {
      const body = Buffer.from(m.body, 'base64');
      if (sessions.has(from)) return sessions.get(from).decrypt(m.kind, body);
      const a = account.acceptSession(theirIdentity, body);
      sessions.set(from, a.takeSession());
      return a.text;
    },
  };
  return d;
}
