// Hujjatlar ombori: SQLite (node:sqlite), Firestore'dagi to'plam/hujjat tuzilmasi saqlangan.
// Har yozuv global `seq` ni oshiradi; hujjat `ver` = o'sha seq (tranzaksiya to'qnashuvini aniqlash uchun).
import {DatabaseSync} from 'node:sqlite';
import crypto from 'node:crypto';

export function openStore(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, ver INTEGER NOT NULL, PRIMARY KEY (col, id)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, uid TEXT NOT NULL, email TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
  `);
  // Telegram Mini App orqali ochilgan sessiya qaysi chat'ga bog'langanini saqlaydi (uzilsa sessiya ham bekor).
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(c => c.name === 'tg')) db.exec("ALTER TABLE sessions ADD COLUMN tg TEXT NOT NULL DEFAULT ''");
  const q = {
    get: db.prepare('SELECT data, ver FROM docs WHERE col = ? AND id = ?'),
    list: db.prepare('SELECT id, data, ver FROM docs WHERE col = ? ORDER BY id'),
    put: db.prepare('INSERT INTO docs (col, id, data, ver) VALUES (?, ?, ?, ?) ON CONFLICT (col, id) DO UPDATE SET data = excluded.data, ver = excluded.ver'),
    del: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
    seqGet: db.prepare("SELECT v FROM meta WHERE k = 'seq'"),
    seqSet: db.prepare("INSERT INTO meta (k, v) VALUES ('seq', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v"),
    byEmail: db.prepare("SELECT id FROM docs WHERE col = 'users' AND lower(json_extract(data, '$.email')) = ? ORDER BY id LIMIT 1"),
    count: db.prepare('SELECT COUNT(*) AS n FROM docs'),
    sessionAdd: db.prepare('INSERT INTO sessions (hash, uid, email, created, expires, tg) VALUES (?, ?, ?, ?, ?, ?)'),
    sessionGet: db.prepare('SELECT uid, email, expires, tg FROM sessions WHERE hash = ? AND expires > ?'),
    sessionExtend: db.prepare('UPDATE sessions SET expires = ? WHERE hash = ?'),
    sessionDel: db.prepare('DELETE FROM sessions WHERE hash = ?'),
    sessionPurge: db.prepare('DELETE FROM sessions WHERE expires <= ?'),
  };
  let seq = Number(q.seqGet.get()?.v ?? 0);
  const hash = token => crypto.createHash('sha256').update(token).digest('hex');

  return {
    db,
    seq: () => seq,
    count: () => Number(q.count.get().n),
    get(col, id) {
      const row = q.get.get(col, id);
      return row ? {data: JSON.parse(row.data), ver: Number(row.ver)} : null;
    },
    list(col) {
      return q.list.all(col).map(r => ({id: r.id, data: JSON.parse(r.data), ver: Number(r.ver)}));
    },
    userIdByEmail: email => q.byEmail.get(email.toLowerCase())?.id ?? null,
    /** changes: [{col, id, data|null}] — bitta SQLite tranzaksiyasida. */
    apply(changes) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const out = [];
        for (const c of changes) {
          const ver = ++seq;
          if (c.data === null) q.del.run(c.col, c.id);
          else q.put.run(c.col, c.id, JSON.stringify(c.data), ver);
          out.push({...c, ver});
        }
        q.seqSet.run(String(seq));
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        seq = Number(q.seqGet.get()?.v ?? 0);
        throw e;
      }
    },
    sessions: {
      create(uid, email, ttlMs, tg = '') {
        const token = crypto.randomBytes(32).toString('base64url'), now = Date.now();
        q.sessionAdd.run(hash(token), uid, email, now, now + ttlMs, tg);
        return token;
      },
      find(token, ttlMs) {
        if (!token) return null;
        const h = hash(token), now = Date.now(), row = q.sessionGet.get(h, now);
        if (!row) return null;
        if (row.expires - now < ttlMs / 2) q.sessionExtend.run(now + ttlMs, h);
        return {uid: row.uid, email: row.email, tg: row.tg};
      },
      remove: token => token && q.sessionDel.run(hash(token)),
      purge: () => q.sessionPurge.run(Date.now()),
    },
    backup(file) {
      db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    },
    close: () => db.close(),
  };
}
