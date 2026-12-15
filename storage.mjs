// Single-instance durable storage. Encryption at rest, NOT end-to-end encryption.
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
export function openStorage(file, hexKey) {
 if(!/^[a-fA-F0-9]{64}$/.test(hexKey||'')) throw Error('MAATA_STORAGE_KEY must be 32 bytes in hex');
 const key=Buffer.from(hexKey,'hex');
 mkdirSync(path.dirname(path.resolve(file)),{recursive:true,mode:0o700});
 const db=new DatabaseSync(file); chmodSync(file,0o600);
 db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK(id=1), data BLOB NOT NULL)');
 const read=db.prepare('SELECT data FROM snapshot WHERE id=1');
 const write=db.prepare('INSERT INTO snapshot VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
 return {
  load(){const row=read.get();if(!row)return null;const b=Buffer.from(row.data);const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12));d.setAAD(Buffer.from('maata-state-v1'));d.setAuthTag(b.subarray(12,28));return JSON.parse(Buffer.concat([d.update(b.subarray(28)),d.final()]));},
  save(value){const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',key,nonce);c.setAAD(Buffer.from('maata-state-v1'));const enc=Buffer.concat([c.update(JSON.stringify(value)),c.final()]);write.run(Buffer.concat([nonce,c.getAuthTag(),enc]));},
  close(){db.close()}
 };
}
