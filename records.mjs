// Encrypted records over any small SQL store. Encryption at rest, separate from the end-to-end
// encryption of messages. Each record is its own encrypted row, so a write costs what changed.
// Row ids are keyed hashes: session tokens and account ids never appear in plaintext.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

// driver: {all(), put(id, kind, data), del(id), transaction(work)}
export function openRecords(driver, hexKey) {
  if (!/^[a-fA-F0-9]{64}$/.test(hexKey || '')) throw Error('MAATA_STORAGE_KEY must be 32 bytes in hex');
  const key = Buffer.from(hexKey, 'hex');
  const idKey = createHmac('sha256', key).update('maata-row-id-v2').digest();
  const rowId = (kind, k) => createHmac('sha256', idKey).update(JSON.stringify([kind, k])).digest('hex');
  const seal = (aad, value) => {
    const nonce = randomBytes(12), c = createCipheriv('aes-256-gcm', key, nonce);
    c.setAAD(Buffer.from(aad));
    const enc = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
    return Buffer.concat([nonce, c.getAuthTag(), enc]);
  };
  const unseal = (aad, data) => {
    const b = Buffer.from(data), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
  };
  return {
    unseal,
    // changes: [kind, key, value]; value undefined deletes the record. All or nothing.
    write(changes, also = () => {}) {
      driver.transaction(() => {
        for (const [kind, k, value] of changes) {
          const id = rowId(kind, k);
          if (value === undefined) driver.del(id);
          else driver.put(id, kind, seal(`${kind}:${id}`, [k, value]));
        }
        also();
      });
    },
    // {kind: [[key, value], ...]} or null when empty. Throws on a wrong key.
    load() {
      const out = {};
      let any = false;
      for (const r of driver.all()) {
        any = true;
        (out[r.kind] ||= []).push(unseal(`${r.kind}:${r.id}`, r.data));
      }
      return any ? out : null;
    },
  };
}
