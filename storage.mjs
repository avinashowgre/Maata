// Single-instance durable storage. Encryption at rest, NOT end-to-end encryption.
// Each record is its own encrypted row, so a write costs what changed rather than
// the size of the whole database. Row ids are keyed hashes: session tokens and
// account ids never appear in the file in plaintext.
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';

export function openStorage(file, hexKey) {
  if (!/^[a-fA-F0-9]{64}$/.test(hexKey || '')) throw Error('MAATA_STORAGE_KEY must be 32 bytes in hex');
  const key = Buffer.from(hexKey, 'hex');
  const idKey = createHmac('sha256', key).update('maata-row-id-v2').digest();
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS record (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data BLOB NOT NULL) WITHOUT ROWID');

  const rowId = (kind, k) => createHmac('sha256', idKey).update(JSON.stringify([kind, k])).digest('hex');
  const seal = (aad, value) => {
    const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', key, nonce);
    c.setAAD(Buffer.from(aad));
    const enc = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
    return Buffer.concat([nonce, c.getAuthTag(), enc]);
  };
  const unseal = (aad, data) => {
    const b = Buffer.from(data), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]));
  };
  const put = db.prepare('INSERT INTO record VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
  const del = db.prepare('DELETE FROM record WHERE id=?');
  const all = db.prepare('SELECT id,kind,data FROM record');
  const hasLegacy = () => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='snapshot'").get());

  // changes: [kind, key, value]; value undefined deletes the record.
  function write(changes, dropLegacy = false) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const [kind, k, value] of changes) {
        const id = rowId(kind, k);
        if (value === undefined) del.run(id);
        else put.run(id, kind, seal(`${kind}:${id}`, [k, value]));
      }
      if (dropLegacy) db.exec('DROP TABLE snapshot');
      db.exec('COMMIT');
    } catch (e) {
      try { db.exec('ROLLBACK'); } catch {}
      throw e;
    }
  }

  // Upgrade a v0.2.3 whole-state snapshot in one transaction.
  function migrate() {
    if (!hasLegacy()) return;
    const row = db.prepare('SELECT data FROM snapshot WHERE id=1').get();
    const changes = [];
    if (row) {
      const { secret, ...state } = unseal('maata-state-v1', row.data);
      changes.push(['meta', 'secret', secret]);
      for (const [kind, entries] of Object.entries(state))
        for (const e of entries) changes.push(Array.isArray(e) ? [kind, e[0], e[1]] : [kind, e, true]);
    }
    write(changes, true);
  }

  return {
    // Returns {kind: [[key, value], ...]} or null when empty. Throws on a wrong key.
    load() {
      migrate();
      const out = {};
      let any = false;
      for (const r of all.iterate()) {
        any = true;
        (out[r.kind] ||= []).push(unseal(`${r.kind}:${r.id}`, r.data));
      }
      return any ? out : null;
    },
    write,
    close() { db.close(); },
  };
}
