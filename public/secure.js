// End-to-end encryption on this device. All cryptography comes from vodozemac (public/crypto, built
// from crypto/) and the browser's Web Crypto. This file decides what is encrypted, checked and saved.
//
// Rules it keeps:
// - Nothing readable is ever handed to the network. If encryption fails, sending fails.
// - New session state is saved BEFORE a message leaves, and together with a message when it arrives,
//   so a crash or second tab can never reuse a key or lose a message.
// - A person's keys are remembered the first time. If they ever differ, the chat stops.
import init, { Account, Session, verify } from '/crypto/maata_crypto.js';

const b64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192)); return btoa(s); };
const unb64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const problem = (message, code) => Object.assign(new Error(message), { code });
const identityText = (identity, signing) => JSON.stringify(['maata-identity-v1', identity, signing]);
const oneTimeText = (identity, key) => JSON.stringify(['maata-one-time-v1', identity, key]);
const messageText = m => JSON.stringify(['maata-message-v1', m.from, m.to, m.id, m.at, m.text]);

/* ---------- Storage ---------- */
const db = await new Promise((resolve, reject) => {
  const r = indexedDB.open('maata-local', 2);
  r.onupgradeneeded = () => { for (const [name, options] of [['messages', { keyPath: 'id' }], ['device', undefined]]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, options); };
  r.onblocked = () => reject(problem('Close other Maata tabs and try again.'));
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); resolve(r.result); };
  r.onerror = () => reject(r.error);
});
// One transaction across both stores: everything in `work` is saved, or none of it.
function tx(mode, work) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(['messages', 'device'], mode, { durability: 'strict' });
    const request = work(t.objectStore('messages'), t.objectStore('device'));
    t.oncomplete = () => resolve(request?.result);
    t.onabort = t.onerror = () => reject(t.error || problem('Could not save on this device.'));
  });
}
const get = key => tx('readonly', (_, device) => device.get(key));
export const allMessages = () => tx('readonly', messages => messages.getAll());
export const removeMessages = ids => tx('readwrite', messages => { for (const id of ids) messages.delete(id); });
export const wipe = () => exclusive(() => tx('readwrite', (messages, device) => { messages.clear(); device.clear(); }));

// Session state must change one step at a time, across every open tab.
let queue = Promise.resolve();
function exclusive(work) {
  if (navigator.locks) return navigator.locks.request('maata-keys', work);
  const run = queue.then(work, work);
  queue = run.catch(() => {});
  return run;
}

/* ---------- This device's identity ---------- */
let loading;
const ready = () => loading ||= init().catch(e => { loading = undefined; throw problem('Encryption could not start in this browser. Update it or try another one.', 'unsupported'); });

export const warm = () => ready().catch(() => {});

// Saved key material is itself encrypted with a key the browser will use but never reveal.
async function storageKey() {
  const saved = await get('storage-key');
  if (saved) return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: saved.iv }, saved.wrap, saved.data));
  const raw = crypto.getRandomValues(new Uint8Array(32)), iv = crypto.getRandomValues(new Uint8Array(12));
  const wrap = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrap, raw);
  await tx('readwrite', (_, device) => { device.put({ wrap, iv, data }, 'storage-key'); });
  return raw;
}
const signedOneTime = (account, count) => JSON.parse(account.newOneTimeKeys(count)).map(key => ({ key, signature: account.sign(oneTimeText(account.identityKey(), key)) }));

export const hasDevice = async () => Boolean(await get('account'));
// Creates a fresh identity. `register` sends the public half to the server.
export function createDevice(register) {
  return exclusive(async () => {
    await ready();
    const secret = await storageKey(), account = new Account();
    const identity = account.identityKey(), signing = account.signingKey();
    const oneTime = signedOneTime(account, 50);
    account.markPublished();
    const saved = account.save(secret);
    await tx('readwrite', (_, device) => { device.put(saved, 'account'); });
    return register({ keys: { identity, signing, signature: account.sign(identityText(identity, signing)) }, oneTime });
  });
}
export function topUp(upload) {
  return exclusive(async () => {
    await ready();
    const secret = await storageKey(), account = Account.load(await get('account'), secret);
    const oneTime = signedOneTime(account, 40);
    // Private halves are saved first, so a published key can always be used.
    await tx('readwrite', (_, device) => { device.put(account.save(secret), 'account'); });
    await upload(oneTime);
    account.markPublished();
    await tx('readwrite', (_, device) => { device.put(account.save(secret), 'account'); });
  });
}

/* ---------- The other person ---------- */
const same = (a, b) => a?.identity === b?.identity && a?.signing === b?.signing;
async function trusted(person) {
  const known = await get('person:' + person.id);
  if (known) {
    if (!same(known.keys, person.keys)) throw problem('This person’s security keys changed unexpectedly. Don’t continue this chat until you’ve checked with them another way.', 'keys-changed');
    return known;
  }
  const k = person.keys;
  if (!k || !verify(k.signing, identityText(k.identity, k.signing), k.signature)) throw problem('This person’s security keys are not valid.', 'keys-invalid');
  const record = { keys: { identity: k.identity, signing: k.signing }, checked: false };
  await tx('readwrite', (_, device) => { device.put(record, 'person:' + person.id); });
  return record;
}
// 60 digits made from both people's keys. Both phones show the same code unless someone is in between.
export async function safetyCode(me, person) {
  await ready();
  const record = await trusted(person);
  const sides = [[me.id, me.keys.identity, me.keys.signing], [person.id, record.keys.identity, record.keys.signing]].sort((a, b) => a[0] < b[0] ? -1 : 1);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-512', new TextEncoder().encode(JSON.stringify(['maata-safety-v1', sides]))));
  const groups = Array.from({ length: 12 }, (_, i) => String(hash.subarray(i * 5, i * 5 + 5).reduce((n, b) => n * 256 + b, 0) % 100000).padStart(5, '0'));
  return { groups, checked: record.checked };
}
export async function markChecked(id, checked) {
  const record = await get('person:' + id);
  await tx('readwrite', (_, device) => { device.put({ ...record, checked }, 'person:' + id); });
}
export const isChecked = async id => Boolean((await get('person:' + id))?.checked);

/* ---------- Sending ---------- */
// Returns what to give the server. Asking again for the same draft returns the same bytes, so a
// retry can never be delivered twice or reuse a key.
export function lock(me, person, draft, claim) {
  return exclusive(async () => {
    const waiting = await get('out:' + draft.id);
    if (waiting) return waiting.packet;
    await ready();
    const { keys } = await trusted(person), secret = await storageKey();
    const account = Account.load(await get('account'), secret);
    if (account.identityKey() !== me.keys.identity) throw problem('This device’s keys don’t match the account.', 'wrong-device');
    let { list = [], restart = false } = await get('sessions:' + person.id) || {};
    if (!list.length || restart) {
      let offer;
      try { offer = await claim(); } catch (e) { if (!list.length) throw e; }
      if (offer) {
        if (!same(offer.keys, keys)) throw problem('This person’s security keys changed unexpectedly. Don’t continue this chat until you’ve checked with them another way.', 'keys-changed');
        if (!verify(keys.signing, oneTimeText(keys.identity, offer.oneTime.key), offer.oneTime.signature)) throw problem('This person’s security keys are not valid.', 'keys-invalid');
        list = [account.startSession(keys.identity, offer.oneTime.key).save(secret), ...list].slice(0, 5);
        restart = false;
      }
    }
    const text = draft.text.toWellFormed?.() ?? draft.text;
    const message = { id: draft.id, from: me.id, to: person.id, at: Date.now(), text };
    message.signature = account.sign(messageText(message));
    // Padding hides the exact length: every message is rounded up to a multiple of 256 characters.
    const inner = JSON.stringify({ ...message, v: 1, pad: '' }), padded = JSON.stringify({ ...message, v: 1, pad: ' '.repeat((256 - inner.length % 256) % 256) });
    const session = Session.load(list[0], secret), sealed = session.encrypt(padded);
    list = [session.save(secret), ...list.slice(1)];
    const packet = { target: person.id, id: draft.id, kind: sealed.kind, body: b64(sealed.body) };
    await tx('readwrite', (_, device) => {
      device.put({ list, restart }, 'sessions:' + person.id);
      device.put({ packet, message }, 'out:' + draft.id);
    });
    return packet;
  });
}
export async function sent(draftId, time) {
  const out = await get('out:' + draftId);
  if (!out) return;
  const m = out.message;
  await tx('readwrite', (messages, device) => {
    messages.put({ id: `${m.from}:${m.id}`, ref: m.id, from: m.from, to: m.to, text: m.text, at: m.at, signature: m.signature, time });
    device.delete('out:' + draftId);
  });
}
export const discard = draftId => tx('readwrite', (_, device) => { device.delete('out:' + draftId); });
// Messages locked before a crash or lost connection, oldest first.
export async function unsent(meId) {
  const keys = (await tx('readonly', (_, device) => device.getAllKeys())).filter(k => String(k).startsWith('out:'));
  const all = await Promise.all(keys.map(get));
  return all.filter(o => o?.message.from === meId).sort((a, b) => a.message.at - b.message.at).map(o => o.packet);
}

/* ---------- Receiving ---------- */
function unlock(person, keys, m, account, sessions, secret) {
  const body = unb64(m.body), { list = [] } = sessions;
  for (let i = 0; i < list.length; i++) {
    try {
      const session = Session.load(list[i], secret), text = session.decrypt(m.kind, body);
      // The session that worked last is used for the next reply.
      return { text, sessions: { list: [session.save(secret), ...list.filter((_, j) => j !== i)], restart: false } };
    } catch { /* not this session */ }
  }
  if (m.kind !== 0) throw problem('No matching session.');
  const accepted = account.acceptSession(keys.identity, body);
  return { text: accepted.text, sessions: { list: [accepted.takeSession().save(secret), ...list].slice(0, 5), restart: false }, account: account.save(secret) };
}
// Unlocks, checks and saves each message. Returns the server ids that are safely stored and can be deleted there.
export function receive(me, people, inbox) {
  return exclusive(async () => {
    await ready();
    const done = [], fresh = [], secret = await storageKey();
    for (const m of inbox) {
      const id = `${m.from}:${m.ref}`, person = people.get(m.from);
      if (!person?.keys) continue;
      if (await tx('readonly', messages => messages.get(id))) { done.push(m.id); continue; }
      const account = Account.load(await get('account'), secret);
      const before = await get('sessions:' + m.from) || {};
      let stored, opened;
      try {
        const { keys } = await trusted(person);
        opened = unlock(person, keys, m, account, before, secret);
        const inner = JSON.parse(opened.text);
        const matches = inner.v === 1 && inner.id === m.ref && inner.from === m.from && inner.to === me.id && typeof inner.text === 'string' && inner.text.length <= 4000 && Number.isSafeInteger(inner.at);
        if (!matches || !verify(keys.signing, messageText(inner), inner.signature)) throw problem('Not genuine.');
        stored = { id, ref: m.ref, from: m.from, to: m.to, text: inner.text, at: inner.at, signature: inner.signature, time: m.time };
      } catch (e) {
        if (e.code === 'keys-changed' || e.code === 'keys-invalid') continue; // left on the server; the chat shows a warning
        stored = { id, ref: m.ref, from: m.from, to: m.to, text: '', locked: true, time: m.time };
      }
      const sessions = opened?.sessions || { ...before, restart: true };
      await tx('readwrite', (messages, device) => {
        messages.put(stored);
        device.put(sessions, 'sessions:' + m.from);
        if (opened?.account) device.put(opened.account, 'account');
      });
      done.push(m.id);
      fresh.push(stored);
    }
    return { done, fresh };
  });
}
// null when everything is fine, otherwise the reason this chat must not continue.
export async function concern(person) {
  if (!person?.keys) return null;
  try { await ready(); await trusted(person); return null; } catch (e) { return e.message; }
}
