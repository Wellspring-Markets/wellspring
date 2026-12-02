import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

// Commit the signed outbox independently of the lease before sending it to the RPC.
export function sqliteStore(file) {
  return async (_env, namespace, run) => {
    const db = new DatabaseSync(file);
    const owner = randomUUID();
    try {
      db.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS keeper (name TEXT PRIMARY KEY, owner TEXT, until_ms INTEGER NOT NULL, state TEXT NOT NULL)');
      const lease = db.prepare(`INSERT INTO keeper VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE
        SET owner=excluded.owner, until_ms=excluded.until_ms WHERE keeper.until_ms <= ?`);
      const now = Date.now();
      const initial = JSON.stringify({cursor:0,lastSlot:-1,pending:null});
      if (!lease.run(namespace,owner,now+180000,initial,now).changes) return {status:'busy'};
      try {
        const state = JSON.parse(db.prepare('SELECT state FROM keeper WHERE name=?').get(namespace).state);
        const save = db.prepare('UPDATE keeper SET state=? WHERE name=? AND owner=? AND until_ms>?');
        return await run(state, async () => {
          if (!save.run(JSON.stringify(state),namespace,owner,Date.now()).changes) throw Error('Local keeper lease expired');
        });
      } finally { db.prepare('UPDATE keeper SET owner=NULL, until_ms=0 WHERE name=? AND owner=?').run(namespace,owner); }
    } finally { db.close(); }
  };
}
