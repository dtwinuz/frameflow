import {test, before, after} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHmac} from 'node:crypto';
import {openStore} from '../src/store.js';
import {createApp} from '../src/app.js';
import {createTelegram} from '../src/telegram.js';

const TOKEN = '123456:TEST-token';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-test-'));
const store = openStore(path.join(dir, 'db.sqlite'));
const sent = [];
const fakeFetch = async (url, init) => {
  const method = url.split('/').pop(), body = JSON.parse(init.body || '{}');
  sent.push({method, body});
  const result = method === 'getMe' ? {username: 'frameflow_test_bot'} : true;
  return {ok: true, status: 200, json: async () => ({ok: true, result})};
};
const telegram = createTelegram({store, token: TOKEN, site: 'https://frameflow.test', fetchImpl: fakeFetch, log: {error() {}}});
const app = createApp({
  store, telegram, log: {error() {}, info() {}},
  config: {googleClientId: 'cid', adminEmails: new Set(['admin@x.uz']), secureCookies: false, devLogin: true, staticDir: path.resolve(import.meta.dirname, '../../public')},
  verify: async () => { throw new Error('not used'); },
});
const server = http.createServer(app.handler);
let base;
before(() => new Promise(r => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
after(() => { for (const c of app.clients) c.res.end(); server.close(); store.close(); fs.rmSync(dir, {recursive: true, force: true}); });

function client() {
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(base + p, {method, headers: {'content-type': 'application/json', 'x-ff': '1', ...(cookie ? {cookie} : {})}, body: body === undefined ? undefined : JSON.stringify(body)});
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const json = await res.json().catch(() => null);
    return {status: res.status, json};
  };
  return {
    post: (p, b = {}) => call('POST', p, b),
    get: p => call('GET', p),
    cookie: () => cookie,
    login: async (email) => (await call('POST', '/api/auth/dev', {email})).json.user,
  };
}
const set = (col, id, data) => ({op: 'set', col, id, data});
const update = (col, id, data) => ({op: 'update', col, id, data});

let admin, lead, A, L;
const task = () => ({title: 'Sahna 12 animatsiya', description: '', owner: L.uid, priority: 'A', due: '2026-12-20', status: 'open', created: 1, creator: A.uid, submitted: 0, reviewed: 0, feedback: '', approver: A.uid, history: [], hiddenNotes: []});

test('kirishsiz API 401, CSRF headersiz 403, health va statik ochiq', async () => {
  assert.equal((await client().post('/api/db/get', {col: 'tasks', id: 'x'})).status, 401);
  assert.equal((await fetch(base + '/api/auth/logout', {method: 'POST'})).status, 403);
  assert.equal((await fetch(base + '/api/health')).status, 200);
  const html = await (await fetch(base + '/')).text();
  assert.match(html, /\/sdk\/store\.js/);
  assert.doesNotMatch(html, /gstatic|firebase-config/);
  assert.equal((await fetch(base + '/server/src/app.js')).status, 404);
  assert.doesNotMatch(await (await fetch(base + '/%2e%2e/server/src/app.js')).text(), /createApp/);
});

test('ADMIN_EMAILS admin bootstrap; yangi foydalanuvchi pending, ruxsatsiz o‘qiy olmaydi', async () => {
  admin = client(); A = await admin.login('admin@x.uz');
  const me = await admin.post('/api/db/get', {col: 'users', id: A.uid});
  assert.equal(me.json.data.status, 'active');
  assert.equal(me.json.data.admin, true);

  lead = client(); L = await lead.login('lead@x.uz');
  const doc = {email: 'lead@x.uz', first: 'Ali', last: 'Valiyev', photo: '', status: 'pending', admin: false, supervisor: false, created: Date.now()};
  assert.equal((await lead.post('/api/db/commit', {writes: [set('users', L.uid, {...doc, admin: true})]})).status, 403);
  assert.equal((await lead.post('/api/db/commit', {writes: [set('users', L.uid, doc)]})).status, 200);
  assert.equal((await lead.post('/api/db/query', {col: 'tasks'})).json.docs.length, 0);
  assert.equal((await lead.post('/api/db/get', {col: 'tasks', id: 'any'})).status, 403);
});

test('admin tasdiqlaydi, vazifa yaratadi; lead faqat ruxsat etilgan o‘zgarishni qila oladi', async () => {
  assert.equal((await admin.post('/api/db/commit', {writes: [update('users', L.uid, {status: 'active'})]})).status, 200);
  assert.equal((await lead.post('/api/db/commit', {writes: [set('tasks', 't1', task())]})).status, 403);
  assert.equal((await admin.post('/api/db/commit', {writes: [set('tasks', 't1', task())]})).status, 200);
  const t = (await lead.post('/api/db/get', {col: 'tasks', id: 't1'})).json.data;
  assert.equal((await lead.post('/api/db/commit', {writes: [set('tasks', 't1', {...t, title: 'boshqa'})]})).status, 403);
  const submitted = {...t, status: 'review', submitted: Date.now(), history: [{actor: L.uid, at: Date.now(), from: 'open', to: 'review', note: '', action: 'submit'}]};
  assert.equal((await lead.post('/api/db/commit', {writes: [set('tasks', 't1', submitted)]})).status, 200);
});

test('tranzaksiya: eskirgan o‘qish 409 aborted', async () => {
  const cur = await admin.post('/api/db/get', {col: 'deadlines', id: 'd1'});
  const d = {project: 'Multfilm', episode: 3, due: '2026-12-31'};
  assert.equal((await admin.post('/api/db/commit', {reads: [{col: 'deadlines', id: 'd1', ver: cur.json.ver}], writes: [set('deadlines', 'd1', d)]})).status, 200);
  const r = await admin.post('/api/db/commit', {reads: [{col: 'deadlines', id: 'd1', ver: cur.json.ver}], writes: [set('deadlines', 'd1', {...d, episode: 4})]});
  assert.equal(r.status, 409);
  assert.equal(r.json.code, 'aborted');
});

test('telegram yopiq to‘plamlari brauzerga berilmaydi', async () => {
  assert.equal((await admin.post('/api/db/get', {col: 'telegramLinks', id: A.uid})).status, 403);
  assert.equal((await admin.post('/api/db/commit', {writes: [set('telegramLinks', A.uid, {chatId: '1'})]})).status, 403);
});

test('SSE: lead vazifa o‘zgarishini darhol oladi, ko‘ra olmaydigan hujjat kelmaydi', async () => {
  const res = await fetch(base + '/api/db/events', {headers: {cookie: lead.cookie()}});
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  const nextChange = async () => {
    for (;;) {
      const i = buf.indexOf('\n\n');
      if (i >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        const line = chunk.split('\n').find(l => l.startsWith('data: '));
        if (line) { const msg = JSON.parse(line.slice(6)); if (msg.changes.length) return msg; }
        continue;
      }
      const {value} = await reader.read(); buf += dec.decode(value);
    }
  };
  await admin.post('/api/db/commit', {writes: [set('employees', 'emp-1', {first: 'X', last: 'Y', email: '', photo: '', department: '', position: '', start: '2026-01-01', required: true, status: 'active', end: '', linked: '', created: 1})]});
  const t = (await admin.post('/api/db/get', {col: 'tasks', id: 't1'})).json.data;
  await admin.post('/api/db/commit', {writes: [set('tasks', 't1', {...t, hiddenNotes: ['ok']})]});
  const msg = await nextChange();
  assert.deepEqual(msg.changes.map(c => c.col + '/' + c.id), ['tasks/t1']); // employees lead'ga yuborilmadi
  assert.deepEqual(msg.changes[0].data.hiddenNotes, ['ok']);
  await reader.cancel();
});

test('telegram: vazifa biriktirilsa lead’ga, topshirilsa supervisor’ga xabar (Mini App tugmasi bilan)', async () => {
  store.apply([
    {col: 'telegramLinks', id: L.uid, data: {chatId: '111'}}, {col: 'telegramChats', id: '111', data: {uid: L.uid}},
    {col: 'telegramLinks', id: A.uid, data: {chatId: '222'}}, {col: 'telegramChats', id: '222', data: {uid: A.uid}},
  ]);
  sent.length = 0;
  await admin.post('/api/db/commit', {writes: [set('tasks', 't2', task())]});
  await new Promise(r => setTimeout(r, 50));
  const assigned = sent.filter(s => s.method === 'sendMessage');
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].body.chat_id, '111');
  assert.equal(assigned[0].body.text, '🔔 Sizda yangi vazifa bor!\nVazifani ko‘rish uchun saytga kiring.');
  assert.deepEqual(assigned[0].body.reply_markup.inline_keyboard[0][0], {text: 'Saytga kirish', web_app: {url: 'https://frameflow.test'}});

  sent.length = 0;
  const t = (await lead.post('/api/db/get', {col: 'tasks', id: 't2'})).json.data;
  await lead.post('/api/db/commit', {writes: [set('tasks', 't2', {...t, status: 'review', submitted: Date.now(), history: [{actor: L.uid, at: Date.now(), from: 'open', to: 'review', note: '', action: 'submit'}]})]});
  await new Promise(r => setTimeout(r, 50));
  const review = sent.filter(s => s.method === 'sendMessage');
  assert.equal(review.length, 1);
  assert.equal(review[0].body.chat_id, '222');
  assert.equal(review[0].body.text, '📋 Sizda tasdiqlash uchun yangi vazifa bor!');
});

function initData(user, token = TOKEN, authDate = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({auth_date: String(authDate), query_id: 'q1', user: JSON.stringify(user)});
  const check = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}

test('Mini App: imzolangan initData ulangan foydalanuvchini kiritadi, soxtasi va ulanmagani rad', async () => {
  const c = client();
  const ok = await c.post('/api/auth/telegram', {initData: initData({id: 111, first_name: 'Ali'})});
  assert.equal(ok.status, 200);
  assert.equal(ok.json.user.uid, L.uid);
  assert.equal((await c.get('/api/auth/me')).json.user.uid, L.uid);
  assert.equal((await client().post('/api/auth/telegram', {initData: initData({id: 111}, 'boshqa:token')})).status, 401);
  assert.equal((await client().post('/api/auth/telegram', {initData: initData({id: 999})})).status, 401);
  assert.equal((await client().post('/api/auth/telegram', {initData: initData({id: 111}, TOKEN, 1000)})).status, 401);
});

test('Telegram ulash: link → /start kod → bog‘lanadi', async () => {
  const r = await lead.post('/api/fn/telegramAccount', {data: {action: 'link'}});
  assert.equal(r.status, 200);
  const code = r.json.result.url.split('start=')[1];
  const {createHmac: h} = await import('node:crypto');
  const secret = h('sha256', TOKEN).update('frame-flow-webhook-v1').digest('hex');
  const res = await fetch(base + '/telegram-webhook', {method: 'POST', headers: {'content-type': 'application/json', 'x-telegram-bot-api-secret-token': secret},
    body: JSON.stringify({message: {chat: {id: 333, type: 'private'}, from: {id: 333}, text: '/start ' + code}})});
  assert.equal(res.status, 200);
  assert.equal(store.get('telegramLinks', L.uid).data.chatId, '333');
  assert.equal((await lead.post('/api/fn/telegramAccount', {data: {action: 'status'}})).json.result.connected, true);
});

test('review: commit reads ruxsatsiz hujjat borligini sizdirmaydi', async () => {
  const stranger = client(); await stranger.login('stranger@x.uz');
  const r = await stranger.post('/api/db/commit', {reads: [{col: 'tasks', id: 't1', ver: 0}], writes: [set('deadlines', 'z', {project: 'x', episode: 1, due: '2026-01-01'})]});
  assert.equal(r.status, 403);
});

test('review: Telegram uzilsa Mini App sessiyasi ham bekor bo‘ladi', async () => {
  const c = client();
  assert.equal((await c.post('/api/auth/telegram', {initData: initData({id: 333})})).status, 200);
  assert.equal((await c.get('/api/auth/me')).json.user.uid, L.uid);
  assert.equal((await lead.post('/api/fn/telegramAccount', {data: {action: 'unlink'}})).status, 200);
  assert.equal((await c.get('/api/auth/me')).json.user, null);
});

test('review: uid Google sub’ga bog‘lanadi, email qayta ishlatilsa eski akkaunt olinmaydi', async () => {
  const sub = store.get('googleSubs', 'dev-lead@x.uz').data.uid;
  assert.equal(sub, L.uid);
  // shu email boshqa Google akkauntda (boshqa sub) — eski uid'ni ololmaydi
  const res = await fetch(base + '/api/auth/dev', {method: 'POST', headers: {'content-type': 'application/json', 'x-ff': '1'}, body: JSON.stringify({email: 'LEAD@x.uz', sub: 'other'})});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).user.uid, 'gdev-other');
});

test('Mini App iframe: HTTPS’da Telegram sessiyasi Partitioned cookie, Google sessiyasi Lax', async () => {
  const secure = createApp({store, telegram, log: {error() {}, info() {}}, verify: async () => { throw new Error('not used'); },
    config: {googleClientId: 'cid', adminEmails: new Set(), secureCookies: true, devLogin: true, staticDir: path.resolve(import.meta.dirname, '../../public')}});
  const srv = http.createServer(secure.handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, body) => fetch(url + p, {method: 'POST', headers: {'content-type': 'application/json', 'x-ff': '1'}, body: JSON.stringify(body)});
  try {
    if (!store.get('telegramLinks', L.uid)?.data) store.apply([{col: 'telegramLinks', id: L.uid, data: {chatId: '444'}}, {col: 'telegramChats', id: '444', data: {uid: L.uid}}]);
    const chat = Number(store.get('telegramLinks', L.uid).data.chatId);
    const tg = await post('/api/auth/telegram', {initData: initData({id: chat})});
    assert.equal(tg.status, 200);
    assert.match(tg.headers.get('set-cookie'), /SameSite=None; Secure; Partitioned/);
    const dev = await post('/api/auth/dev', {email: 'admin@x.uz'});
    assert.match(dev.headers.get('set-cookie'), /SameSite=Lax; Secure/);
    assert.doesNotMatch(dev.headers.get('set-cookie'), /Partitioned/);
    const out = (await post('/api/auth/logout', {})).headers.getSetCookie();
    assert.equal(out.length, 2);
    assert.ok(out.some(c => /Partitioned/.test(c)) && out.every(c => /Max-Age=0/.test(c)));
  } finally { srv.close(); }
});

test('Telegram API: ulanish uzilsa qayta urinadi, timeout’da qayta yubormaydi', async () => {
  let calls = 0;
  const flaky = async () => { if (++calls < 3) throw new TypeError('fetch failed'); return {ok: true, status: 200, json: async () => ({ok: true, result: true})}; };
  await createTelegram({store, token: TOKEN, site: 'https://frameflow.test', fetchImpl: flaky, log: {error() {}}}).setup();
  assert.equal(calls, 4); // setWebhook: 2 xato + 1 muvaffaqiyat, setChatMenuButton: 1
  let slow = 0;
  const timeout = async () => { slow++; throw Object.assign(new Error('t'), {name: 'TimeoutError'}); };
  await assert.rejects(createTelegram({store, token: TOKEN, site: 'https://frameflow.test', fetchImpl: timeout, log: {error() {}}}).setup());
  assert.equal(slow, 1);
});

test('qayta yuborish: ketmagan xabar keyinroq ketadi, eskirgani o‘tkaziladi, 24 soatdan keyin Admin ogohlantiriladi', async () => {
  store.apply([
    {col: 'telegramLinks', id: L.uid, data: {chatId: '444'}}, {col: 'telegramChats', id: '444', data: {uid: L.uid}},
    {col: 'telegramLinks', id: A.uid, data: {chatId: '555'}}, {col: 'telegramChats', id: '555', data: {uid: A.uid}},
  ]);
  const t = {...task(), owner: L.uid, status: 'open'};
  store.apply([{col: 'tasks', id: 'r1', data: t}, {col: 'tasks', id: 'r2', data: t}]);
  const down = async () => { throw Object.assign(new Error('t'), {name: 'TimeoutError'}); };
  const tgDown = createTelegram({store, token: TOKEN, site: 'https://frameflow.test', fetchImpl: down, log: {error() {}}});
  await tgDown.taskWritten('ev-r1', 'r1', null, t);
  await tgDown.taskWritten('ev-r2', 'r2', null, t);
  assert.equal(tgDown.stats().pending, 2);

  const got = [];
  const up = async (url, init) => { got.push(JSON.parse(init.body)); return {ok: true, status: 200, json: async () => ({ok: true, result: true})}; };
  const tg = createTelegram({store, token: TOKEN, site: 'https://frameflow.test', fetchImpl: up, log: {error() {}}});
  assert.deepEqual(await tg.retryFailed(Date.now()), {resent: 0, gaveUp: 0}); // hali vaqti emas (5 daqiqa)
  store.apply([{col: 'tasks', id: 'r2', data: {...t, owner: A.uid}}]); // r2 boshqaga o'tdi — eski xabar endi kerak emas
  assert.deepEqual(await tg.retryFailed(Date.now() + 6 * 60e3), {resent: 1, gaveUp: 0});
  assert.equal(got.length, 1);
  assert.equal(got[0].chat_id, '444');
  assert.match(got[0].text, /Sizda yangi vazifa bor/);
  assert.deepEqual(tg.stats(), {pending: 0, gaveup: 0});

  // 24 soatdan oshgan yetkazilmagan xabar — voz kechiladi, Admin'ga bitta ogohlantirish
  await tgDown.taskWritten('ev-r3', 'r1', null, {...t});
  got.length = 0;
  assert.deepEqual(await tg.retryFailed(Date.now() + 25 * 3600e3), {resent: 0, gaveUp: 1});
  assert.equal(got.length, 1);
  assert.equal(got[0].chat_id, '555');
  assert.match(got[0].text, /yetkazilmadi/);
  assert.equal(tg.stats().gaveup, 1);
});

test('health: DB, Telegram navbati va zaxira ma’lumoti', async () => {
  const h = await (await fetch(base + '/api/health')).json();
  assert.equal(h.ok, true);
  assert.equal(typeof h.telegram.pending, 'number');
  const withBackup = createApp({store, telegram, log: {error() {}, info() {}}, verify: async () => null, health: () => ({backup: {localHours: 1, offsiteHours: 3}}),
    config: {googleClientId: 'cid', adminEmails: new Set(), secureCookies: false, devLogin: false, staticDir: path.resolve(import.meta.dirname, '../../public')}});
  const srv = http.createServer(withBackup.handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const j = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/health`)).json();
    assert.deepEqual(j.backup, {localHours: 1, offsiteHours: 3});
  } finally { srv.close(); }
});
