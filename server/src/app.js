// HTTP API: Google kirish + sessiya, hujjat o'qish/so'rov/tranzaksiya, SSE orqali jonli o'zgarishlar, statik sayt.
import fs from 'node:fs';
import path from 'node:path';
import {canRead, canWrite, context, PUBLIC_COLLECTIONS, equal} from './rules.js';
import {validateBoards63} from './production-rules.js';
import {recordReceipts, invalidatedReceipts} from './receipts.js';
import {AuthError} from './google.js';
import {CallError} from './telegram.js';

const COOKIE = 'ff_session';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const MAX_BODY = 2 * 1024 * 1024;
const MAX_DOC = 1024 * 1024;
const OPS = new Set(['==', '!=', '<', '<=', '>', '>=']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };

function send(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), ...headers});
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'invalid-argument', 'So‘rov juda katta.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'invalid-argument', 'JSON noto‘g‘ri.')); }
    });
    req.on('error', reject);
  });
}

const cookieValue = (req, name) => {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
};

const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function checkPath(col, id) {
  if (typeof col !== 'string' || !PUBLIC_COLLECTIONS.has(col)) fail(403, 'permission-denied', 'Ruxsat yo‘q.');
  if (typeof id !== 'string' || !id.length || id.length > 1500 || id.includes('/') || id === '.' || id === '..') fail(400, 'invalid-argument', 'Hujjat ID noto‘g‘ri.');
}
function checkData(data) {
  if (!isMap(data)) fail(400, 'invalid-argument', 'Hujjat obyekt bo‘lishi kerak.');
  const depth = (v, d) => {
    if (d > 20) fail(400, 'invalid-argument', 'Hujjat juda chuqur.');
    if (Array.isArray(v)) v.forEach(x => depth(x, d + 1));
    else if (isMap(v)) Object.values(v).forEach(x => depth(x, d + 1));
  };
  depth(data, 0);
  if (Buffer.byteLength(JSON.stringify(data)) > MAX_DOC) fail(400, 'invalid-argument', 'Hujjat 1 MB dan katta.');
}

function compare(a, op, b) {
  if (op === '==') return JSON.stringify(a) === JSON.stringify(b);
  if (op === '!=') return a !== undefined && JSON.stringify(a) !== JSON.stringify(b);
  if (typeof a !== typeof b || !['string', 'number'].includes(typeof a)) return false;
  return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
}

export function createApp({store, config, verify, telegram, log = console, health = () => ({})}) {
  const getter = (col, id) => store.get(col, id)?.data ?? null;
  const clients = new Set();
  const staticRoot = path.resolve(config.staticDir);

  // Telegram Web/Desktop Mini App'ni web.telegram.org ichidagi iframe'da ochadi: u yerda Lax cookie saqlanmaydi,
  // shuning uchun Telegram sessiyasi Partitioned (CHIPS) cookie oladi. CSRF'dan x-ff sarlavhasi himoya qiladi.
  const sessionCookie = (token, maxAge, embedded = false) => `${COOKIE}=${token}; Path=/; HttpOnly; Max-Age=${maxAge}`
    + (embedded && config.secureCookies ? '; SameSite=None; Secure; Partitioned' : `; SameSite=Lax${config.secureCookies ? '; Secure' : ''}`);
  const findSession = token => {
    const s = store.sessions.find(token, SESSION_MS);
    if (s?.tg && getter('telegramLinks', s.uid)?.chatId !== s.tg) { store.sessions.remove(token); return null; }
    return s;
  };
  const sessionOf = req => findSession(cookieValue(req, COOKIE));
  const requireSession = req => sessionOf(req) ?? fail(401, 'unauthenticated', 'Qayta kiring.');

  function broadcast(changes) {
    const pub = changes.filter(c => PUBLIC_COLLECTIONS.has(c.col));
    if (!pub.length) return;
    for (const client of clients) {
      if (!findSession(client.token)) { clients.delete(client); client.res.end(); continue; }
      const ctx = context(client.session, getter);
      const out = [];
      for (const c of pub) {
        const now = c.data !== null && canRead(ctx, 'get', c.col, c.id, c.data);
        const was = c.before !== null && canRead(ctx, 'get', c.col, c.id, c.before);
        if (now) out.push({col: c.col, id: c.id, ver: c.ver, data: c.data});
        else if (was) out.push({col: c.col, id: c.id, ver: c.ver, data: null});
      }
      if (out.length) client.res.write(`data: ${JSON.stringify({seq: store.seq(), changes: out})}\n\n`);
    }
  }

  /** Server ichidan yozish (masalan admin bootstrap) — qoidalarsiz, lekin brauzerlarga tarqatiladi. */
  function writeInternal(changes) {
    const withBefore = changes.map(c => ({...c, before: getter(c.col, c.id)}));
    broadcast(store.apply(changes).map((c, i) => ({...c, before: withBefore[i].before})));
  }

  function ensureAdmin(uid, email, g) {
    if (!config.adminEmails.has(email)) return;
    const cur = getter('users', uid);
    if (cur?.status === 'active' && cur.admin === true && cur.supervisor === true) return;
    const next = {
      email: cur?.email ?? email,
      first: cur?.first || g.first || email.split('@')[0].slice(0, 60),
      last: cur?.last || g.last || '-',
      photo: cur?.photo ?? '',
      status: 'active', admin: true, supervisor: true,
      created: cur?.created ?? Date.now(),
    };
    writeInternal([{col: 'users', id: uid, data: next}]);
    log.info?.(`admin bootstrap: ${email}`);
  }

  // uid Google sub'ga bog'lanadi; email bo'yicha faqat hali hech kimga bog'lanmagan (import qilingan) akkaunt bir marta olinadi.
  function uidFor(g) {
    const bound = getter('googleSubs', g.sub)?.uid;
    if (bound) return bound;
    const byEmail = store.userIdByEmail(g.email);
    const claimed = byEmail && store.list('googleSubs').some(r => r.data.uid === byEmail);
    const uid = byEmail && !claimed ? byEmail : 'g' + g.sub;
    store.apply([{col: 'googleSubs', id: g.sub, data: {uid, email: g.email, at: Date.now()}}]);
    return uid;
  }

  function login(res, g) {
    const uid = uidFor(g);
    ensureAdmin(uid, g.email, g);
    const token = store.sessions.create(uid, g.email, SESSION_MS);
    send(res, 200, {user: {uid, email: g.email}}, {'set-cookie': sessionCookie(token, SESSION_MS / 1000)});
  }

  function commit(session, body) {
    const reads = Array.isArray(body.reads) ? body.reads : [], writes = Array.isArray(body.writes) ? body.writes : [];
    if (reads.length > 500 || writes.length > 500 || !writes.length) fail(400, 'invalid-argument', 'Yozuvlar soni noto‘g‘ri.');
    for (const r of reads) {
      checkPath(r?.col, r?.id);
      if (!canRead(context(session, getter), 'get', r.col, r.id, getter(r.col, r.id))) fail(403, 'permission-denied', 'Ruxsat yo‘q.');
      if ((store.get(r.col, r.id)?.ver ?? 0) !== r.ver) fail(409, 'aborted', 'Ma’lumot boshqa joyda o‘zgardi.');
    }
    const originals = new Map(), staged = new Map();
    for (const w of writes) {
      checkPath(w?.col, w?.id);
      const key = w.col + '/' + w.id;
      if (!originals.has(key)) originals.set(key, getter(w.col, w.id));
      const cur = staged.has(key) ? staged.get(key) : originals.get(key);
      let next;
      if (w.op === 'set') { checkData(w.data); next = structuredClone(w.data); }
      else if (w.op === 'update') {
        checkData(w.data);
        if (cur === null) fail(404, 'not-found', 'Hujjat topilmadi.');
        next = {...cur, ...structuredClone(w.data)};
      } else if (w.op === 'delete') next = null;
      else fail(400, 'invalid-argument', 'Noma’lum amal.');
      staged.set(key, next);
    }
    const ctx = context(session, getter);
    const changes = [];
    for (const [key, next] of staged) {
      const i = key.indexOf('/'), col = key.slice(0, i), id = key.slice(i + 1), before = originals.get(key);
      if (before === null && next === null) continue;
      if (!canWrite(ctx, col, id, before, next)) fail(403, 'permission-denied', 'Ruxsat yo‘q.');
      changes.push({col, id, data: next, before});
    }
    if (!changes.length) return store.seq();
    if (!validateBoards63(ctx, changes, store, equal)) fail(403, 'permission-denied', 'V63 board yoki Library ruxsati noto‘g‘ri.');
    for (const reset of invalidatedReceipts(changes, getter)) changes.push(reset);
    const applied = store.apply(changes.map(({col, id, data}) => ({col, id, data})));
    const withBefore = applied.map((c, i) => ({...c, before: changes[i].before}));
    broadcast(withBefore);
    for (const c of withBefore) {
      if (c.col === 'tasks') telegram.taskWritten(String(c.ver), c.id, c.before, c.data).catch(e => log.error('telegram', e.message));
    }
    return store.seq();
  }

  function events(req, res, session) {
    res.writeHead(200, {'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no'});
    res.write(`retry: 3000\ndata: ${JSON.stringify({seq: store.seq(), changes: []})}\n\n`);
    const client = {res, session, token: cookieValue(req, COOKIE)};
    clients.add(client);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); clients.delete(client); });
  }

  function serveStatic(req, res, pathname) {
    let rel;
    try { rel = decodeURIComponent(pathname); } catch { rel = '/'; }
    let file = path.resolve(staticRoot, '.' + path.posix.normalize('/' + rel));
    if (!file.startsWith(staticRoot + path.sep) && file !== staticRoot) file = path.join(staticRoot, 'index.html');
    let stat = null;
    try { stat = fs.statSync(file); } catch { /* yo'q */ }
    if (!stat || stat.isDirectory()) {
      if (path.extname(rel) && rel !== '/') { res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'}); res.end('Not found'); return; }
      file = path.join(staticRoot, 'index.html');
    }
    const ext = path.extname(file).toLowerCase();
    const noCache = ext === '.html' || file.includes(path.sep + 'sdk' + path.sep);
    res.writeHead(200, {'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': noCache ? 'no-cache' : 'public, max-age=3600'});
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).pipe(res);
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://local');
    const {pathname} = url, method = req.method;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "frame-ancestors 'self' https://web.telegram.org");
    res.setHeader('referrer-policy', 'strict-origin-when-cross-origin');

    if (pathname === '/api/health') {
      // 503 faqat DB ishlamasa (deploy rollback shunga qaraydi); qolgani tashqi monitor uchun ma'lumot.
      let db = true;
      try { store.count(); } catch { db = false; }
      return send(res, db ? 200 : 503, {ok: db, release: 'V64', ...(db ? {telegram: telegram.stats(), ...health()} : {})});
    }
    if (pathname === '/telegram-webhook' && method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      res.writeHead(await telegram.webhook(req.headers['x-telegram-bot-api-secret-token'], body)); res.end();
      return;
    }
    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') fail(405, 'invalid-argument', 'Method not allowed');
      return serveStatic(req, res, pathname);
    }
    if (method === 'POST' && req.headers['x-ff'] !== '1') fail(403, 'permission-denied', 'So‘rov rad etildi.');

    if (pathname === '/api/config' && method === 'GET') return send(res, 200, {googleClientId: config.googleClientId || null});
    if (pathname === '/api/auth/me' && method === 'GET') {
      const s = sessionOf(req);
      return send(res, 200, {user: s ? {uid: s.uid, email: s.email} : null});
    }
    if (pathname === '/api/auth/google' && method === 'POST') {
      const body = await readBody(req);
      return login(res, await verify(body.accessToken));
    }
    if (pathname === '/api/auth/telegram' && method === 'POST') {
      const body = await readBody(req), u = telegram.miniAppUser(body.initData);
      const token = store.sessions.create(u.uid, u.email, SESSION_MS, u.chatId);
      return send(res, 200, {user: {uid: u.uid, email: u.email}}, {'set-cookie': sessionCookie(token, SESSION_MS / 1000, true)});
    }
    if (pathname === '/api/auth/dev' && method === 'POST' && config.devLogin) {
      const body = await readBody(req), email = String(body.email || '').toLowerCase();
      if (!/^[^@\s]+@[^@\s]+$/.test(email)) fail(400, 'invalid-argument', 'Email noto‘g‘ri.');
      return login(res, {sub: 'dev-' + (typeof body.sub === 'string' ? body.sub : email), email, first: body.first || '', last: body.last || ''});
    }
    if (pathname === '/api/auth/logout' && method === 'POST') {
      store.sessions.remove(cookieValue(req, COOKIE));
      return send(res, 200, {ok: true}, {'set-cookie': [sessionCookie('', 0), sessionCookie('', 0, true)]});
    }

    const session = requireSession(req);
    if (pathname === '/api/db/events' && method === 'GET') return events(req, res, session);
    const body = method === 'POST' ? await readBody(req) : {};
    const ctx = () => context(session, getter);

    if (pathname === '/api/task-receipts' && method === 'POST') {
      const changes = recordReceipts(ctx(), body, fail);
      if (changes.length) writeInternal(changes);
      return send(res, 200, {ok: true, seq: store.seq()});
    }
    if (pathname === '/api/db/get' && method === 'POST') {
      checkPath(body.col, body.id);
      const row = store.get(body.col, body.id);
      if (!canRead(ctx(), 'get', body.col, body.id, row?.data ?? null)) fail(403, 'permission-denied', 'Ruxsat yo‘q.');
      return send(res, 200, {data: row?.data ?? null, ver: row?.ver ?? 0, seq: store.seq()});
    }
    if (pathname === '/api/db/query' && method === 'POST') {
      if (typeof body.col !== 'string' || !PUBLIC_COLLECTIONS.has(body.col)) fail(403, 'permission-denied', 'Ruxsat yo‘q.');
      const where = Array.isArray(body.where) ? body.where : [];
      if (where.length > 10 || where.some(w => !Array.isArray(w) || typeof w[0] !== 'string' || !OPS.has(w[1]))) fail(400, 'invalid-argument', 'So‘rov noto‘g‘ri.');
      const limit = Number.isInteger(body.limit) && body.limit > 0 ? Math.min(body.limit, 100000) : Infinity;
      const c = ctx(), docs = [];
      for (const row of store.list(body.col)) {
        if (!where.every(([f, op, v]) => compare(row.data[f], op, v))) continue;
        if (!canRead(c, 'list', body.col, row.id, row.data)) continue;
        docs.push(row);
        if (docs.length >= limit) break;
      }
      return send(res, 200, {docs, seq: store.seq()});
    }
    if (pathname === '/api/db/commit' && method === 'POST') return send(res, 200, {ok: true, seq: commit(session, body)});
    if (pathname === '/api/fn/telegramAccount' && method === 'POST') {
      return send(res, 200, {result: await telegram.account(session, body?.data?.action)});
    }
    fail(404, 'not-found', 'Topilmadi.');
  }

  async function handler(req, res) {
    try {
      await route(req, res);
    } catch (e) {
      const status = e instanceof HttpError || e instanceof AuthError || e instanceof CallError ? e.status : 500;
      if (status === 500) log.error('request failed', req.method, req.url, e);
      if (res.headersSent) { res.end(); return; }
      send(res, status, {code: e.code || 'internal', error: status === 500 ? 'Server xatosi.' : e.message});
    }
  }

  return {handler, writeInternal, clients};
}
