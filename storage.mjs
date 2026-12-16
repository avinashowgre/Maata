// Records in a local SQLite file, for running on Node.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { openRecords } from './records.mjs';

export function openStorage(file, hexKey) {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS record (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data BLOB NOT NULL) WITHOUT ROWID');
  const put = db.prepare('INSERT INTO record VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data');
  const del = db.prepare('DELETE FROM record WHERE id=?');
  const all = db.prepare('SELECT id,kind,data FROM record');
  const records = openRecords({
    all: () => all.iterate(),
    put: (id, kind, data) => put.run(id, kind, data),
    del: id => del.run(id),
    transaction(work) {
      db.exec('BEGIN IMMEDIATE');
      try { work(); db.exec('COMMIT'); } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
    },
  }, hexKey);

  // Upgrade a v0.2.3 whole-state snapshot in one transaction.
  function migrate() {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='snapshot'").get()) return;
    const row = db.prepare('SELECT data FROM snapshot WHERE id=1').get(), changes = [];
    if (row) {
      const { secret, ...state } = records.unseal('maata-state-v1', row.data);
      changes.push(['meta', 'secret', secret]);
      for (const [kind, entries] of Object.entries(state))
        for (const e of entries) changes.push(Array.isArray(e) ? [kind, e[0], e[1]] : [kind, e, true]);
    }
    records.write(changes, () => db.exec('DROP TABLE snapshot'));
  }
  return { load() { migrate(); return records.load(); }, write: changes => records.write(changes), close() { db.close(); } };
}
