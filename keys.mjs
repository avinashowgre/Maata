// Server side of end-to-end encryption. The server holds public keys and checks signatures with
// Node's built-in Ed25519. It has no private keys and no code that could decrypt a message.
import { createPublicKey, verify } from 'node:crypto';

const isKey = k => typeof k === 'string' && /^[A-Za-z0-9+/]{43}$/.test(k);
const isSignature = s => typeof s === 'string' && /^[A-Za-z0-9+/]{86}$/.test(s);
const ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function signedBy(signingKey, message, signature) {
  if (!isKey(signingKey) || !isSignature(signature)) return false;
  try {
    const key = createPublicKey({ key: Buffer.concat([ED25519_PREFIX, Buffer.from(signingKey, 'base64')]), format: 'der', type: 'spki' });
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(signature, 'base64'));
  } catch { return false; }
}

// What each signature covers. public/secure.js builds exactly the same strings.
export const identityText = (identity, signing) => JSON.stringify(['maata-identity-v1', identity, signing]);
export const oneTimeText = (identity, key) => JSON.stringify(['maata-one-time-v1', identity, key]);
export const messageText = m => JSON.stringify(['maata-message-v1', m.from, m.to, m.id, m.at, m.text]);

export function validOneTimeKeys(list, keys, max) {
  return Array.isArray(list) && list.length <= max && new Set(list.map(x => x?.key)).size === list.length
    && list.every(x => x && isKey(x.key) && signedBy(keys.signing, oneTimeText(keys.identity, x.key), x.signature));
}
export function validIdentity(k) {
  return Boolean(k) && isKey(k.identity) && isKey(k.signing) && k.identity !== 'A'.repeat(43)
    && signedBy(k.signing, identityText(k.identity, k.signing), k.signature);
}
// Evidence is accepted only if its claimed author really signed that exact text, recipient and id.
export function validEvidence(m, author) {
  return typeof m.id === 'string' && /^[\w-]{10,80}$/.test(m.id) && typeof m.text === 'string' && m.text.length <= 4000
    && Number.isSafeInteger(m.at) && Boolean(author?.keys) && signedBy(author.keys.signing, messageText(m), m.signature);
}
