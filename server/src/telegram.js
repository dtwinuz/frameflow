// Telegram bildirishnomalari (eski Firebase Functions: telegramAccount, telegramWebhook, taskTelegram).
// Bot token faqat .env da (TELEGRAM_BOT_TOKEN); bo'lmasa Telegram o'chiq, sayt ishlayveradi.
import {randomBytes, createHash, createHmac, timingSafeEqual} from 'node:crypto';

const hash = s => createHash('sha256').update(s).digest('hex');

export class CallError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

export function createTelegram({store, token, site, fetchImpl = fetch, log = console}) {
  const enabled = !!token;
  const read = (col, id) => store.get(col, id)?.data ?? null;
  const webhookSecret = () => createHmac('sha256', token).update('frame-flow-webhook-v1').digest('hex');

  async function api(method, body = {}) {
    let res, data;
    // Ulanish uzilsa (javob kelmagan) 3 marta urinadi; timeout'da qaytarmaydi, aks holda xabar ikki marta borishi mumkin.
    for (let attempt = 1; !res; attempt++) {
      try {
        res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
          method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
        });
      } catch (e) {
        if (attempt >= 3 || e?.name === 'TimeoutError') throw new Error('Telegram network request failed');
        await new Promise(r => setTimeout(r, attempt * 1000));
      }
    }
    try { data = await res.json(); } catch { throw new Error('Telegram response invalid'); }
    if (!res.ok || !data.ok) throw new Error(`Telegram API error ${data.error_code || res.status}`);
    return data.result;
  }
  const send = (chatId, text) => api('sendMessage', {
    chat_id: chatId, text, link_preview_options: {is_disabled: true},
    reply_markup: {inline_keyboard: [[{text: 'Saytga kirish', web_app: {url: site}}]]},
  });

  /** Webhook va bot menyusidagi "FrameFlow" Mini App tugmasi. Server ishga tushganda va Admin "setup" bosganda. */
  async function setup() {
    await api('setWebhook', {url: site + '/telegram-webhook', secret_token: webhookSecret(), allowed_updates: ['message'], drop_pending_updates: false});
    await api('setChatMenuButton', {menu_button: {type: 'web_app', text: 'FrameFlow', web_app: {url: site}}});
  }

  /** Mini App initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) → ulangan sayt foydalanuvchisi. */
  function miniAppUser(initData) {
    if (!enabled) throw new CallError('unavailable', 'Telegram bot serverda sozlanmagan.', 503);
    if (typeof initData !== 'string' || initData.length > 8192) throw new CallError('unauthenticated', 'Telegram ma’lumoti noto‘g‘ri.', 401);
    const params = new URLSearchParams(initData), got = params.get('hash') || '';
    params.delete('hash');
    const check = [...params.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
    const secret = createHmac('sha256', 'WebAppData').update(token).digest();
    const want = Buffer.from(createHmac('sha256', secret).update(check).digest('hex')), have = Buffer.from(got);
    if (have.length !== want.length || !timingSafeEqual(have, want)) throw new CallError('unauthenticated', 'Telegram imzosi tasdiqlanmadi.', 401);
    if (!(Date.now() / 1000 - Number(params.get('auth_date')) < 3600)) throw new CallError('unauthenticated', 'Telegram sessiyasi eskirgan. Mini App’ni qayta oching.', 401);
    let tgUser;
    try { tgUser = JSON.parse(params.get('user') || ''); } catch { /* quyida */ }
    if (!Number.isSafeInteger(tgUser?.id)) throw new CallError('unauthenticated', 'Telegram foydalanuvchisi topilmadi.', 401);
    const uid = read('telegramChats', String(tgUser.id))?.uid, p = uid ? read('users', uid) : null;
    if (!p || read('telegramLinks', uid)?.chatId !== String(tgUser.id)) {
      throw new CallError('unauthenticated', 'Telegram saytga ulanmagan. Avval brauzerda Google bilan kiring: Profil → Telegram → Ulash.', 401);
    }
    return {uid, email: String(p.email || '').toLowerCase(), chatId: String(tgUser.id)};
  }

  /** Brauzerdagi Telegram oynasi: status | setup | link | unlink. */
  async function account(session, action) {
    if (!enabled) throw new CallError('unavailable', 'Telegram bot serverda sozlanmagan.', 503);
    const uid = session.uid, p = read('users', uid);
    if (!p || p.status !== 'active') throw new CallError('permission-denied', 'Faol foydalanuvchi kerak.', 403);
    const connected = () => read('telegramLinks', uid) !== null;
    if (action === 'status') return {connected: connected()};
    if (action === 'setup') {
      if (!p.admin) throw new CallError('permission-denied', 'Faqat Admin.', 403);
      try {
        await setup();
      } catch { throw new CallError('unavailable', 'Telegram webhook sozlanmadi.', 503); }
      return {connected: connected()};
    }
    if (action === 'link') {
      let bot;
      try { bot = await api('getMe'); } catch { throw new CallError('unavailable', 'Bot tokenini tekshiring.', 503); }
      if (!bot?.username || !/^[A-Za-z0-9_]+$/.test(bot.username)) throw new CallError('internal', 'Bot username topilmadi.', 500);
      const code = randomBytes(24).toString('base64url'), key = hash(code), expires = Date.now() + 600000;
      const oldKey = read('telegramPending', uid)?.key;
      store.apply([
        ...(oldKey ? [{col: 'telegramCodes', id: oldKey, data: null}] : []),
        {col: 'telegramCodes', id: key, data: {uid, expires}},
        {col: 'telegramPending', id: uid, data: {key, expires}},
      ]);
      return {connected: connected(), url: `https://t.me/${bot.username}?start=${code}`};
    }
    if (action === 'unlink') {
      const chat = read('telegramLinks', uid)?.chatId, key = read('telegramPending', uid)?.key;
      const changes = [];
      if (chat && read('telegramChats', chat)?.uid === uid) changes.push({col: 'telegramChats', id: chat, data: null});
      if (key) changes.push({col: 'telegramCodes', id: key, data: null});
      changes.push({col: 'telegramPending', id: uid, data: null}, {col: 'telegramLinks', id: uid, data: null});
      store.apply(changes);
      return {connected: false};
    }
    throw new CallError('invalid-argument', 'Noma’lum amal.');
  }

  /** POST /telegram-webhook. Qaytaradi: HTTP status. */
  async function webhook(headerSecret, body) {
    if (!enabled) return 404;
    const expected = Buffer.from(webhookSecret()), actual = Buffer.from(String(headerSecret || ''));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return 403;
    const msg = body?.message;
    if (msg?.chat?.type !== 'private' || !Number.isSafeInteger(msg.chat.id) || msg.chat.id <= 0 || msg.from?.id !== msg.chat.id) return 200;
    const chatId = String(msg.chat.id), text = String(msg.text || '');
    const m = text.match(/^\/start(?:@[A-Za-z0-9_]+)? ([A-Za-z0-9_-]{32})$/);
    try {
      if (m) {
        const result = linkChat(hash(m[1]), chatId);
        await send(chatId, result === 'ok' ? '✅ Telegram akkauntingiz muvaffaqiyatli ulandi.'
          : result === 'used' ? 'Bu Telegram akkaunti boshqa foydalanuvchiga ulangan.'
            : 'Havola eskirgan. Sayt profilidan yangi ulash havolasini oling.');
      } else if (/^\/start(?:\s|$)/.test(text)) {
        await send(chatId, 'Telegramni ulash uchun sayt profilidagi Telegram → Ulash tugmasidan foydalaning.');
      }
      return 200;
    } catch {
      log.error('Telegram webhook processing failed');
      return 500;
    }
  }

  function linkChat(key, chatId) {
    const code = read('telegramCodes', key);
    if (!code || code.expires < Date.now()) return 'expired';
    const uid = code.uid, u = read('users', uid), q = read('telegramPending', uid), l = read('telegramLinks', uid), c = read('telegramChats', chatId);
    if (u?.status !== 'active' || q?.key !== key) return 'expired';
    if (c && c.uid !== uid) return 'used';
    const changes = [];
    const oldChat = l?.chatId;
    if (oldChat && oldChat !== chatId && read('telegramChats', oldChat)?.uid === uid) changes.push({col: 'telegramChats', id: oldChat, data: null});
    changes.push(
      {col: 'telegramLinks', id: uid, data: {chatId, connectedAt: Date.now()}},
      {col: 'telegramChats', id: chatId, data: {uid}},
      {col: 'telegramCodes', id: key, data: null},
      {col: 'telegramPending', id: uid, data: null},
    );
    store.apply(changes);
    return 'ok';
  }

  function notifications(before, after) {
    if (!after || after.deleted) return [];
    const live = before && !before.deleted, out = [];
    if (after.owner && (!live || before.owner !== after.owner)) out.push({kind: 'assigned', uid: after.owner});
    const reviewer = after.approver || after.creator;
    if (after.status === 'review' && reviewer && (!live || before.status !== 'review' || (before.approver || before.creator) !== reviewer)) out.push({kind: 'review', uid: reviewer});
    return out;
  }

  /** Xabar hali o'rinlimi (vazifa holati o'zgarmaganmi) — bo'lsa qabul qiluvchining chat id'si. */
  function recipient(kind, uid, taskId) {
    const person = read('users', uid), link = read('telegramLinks', uid), now = read('tasks', taskId);
    if (!now || now.deleted || person?.status !== 'active' || !link?.chatId) return null;
    if (kind === 'assigned' && (now.owner !== uid || now.status !== 'open')) return null;
    if (kind === 'review' && (!person.supervisor || now.status !== 'review' || (now.approver || now.creator) !== uid)) return null;
    return link.chatId;
  }

  /** Bitta xabarni yuboradi va natijani telegramEvents'ga yozadi (sent | failed | skipped). */
  async function deliver(claimId, ev) {
    const chatId = recipient(ev.kind, ev.uid, ev.taskId), attempts = (ev.attempts || 0) + 1;
    if (!chatId) return void store.apply([{col: 'telegramEvents', id: claimId, data: {...ev, state: 'skipped', at: Date.now()}}]);
    store.apply([{col: 'telegramEvents', id: claimId, data: {...ev, state: 'sending', attempts, at: Date.now()}}]);
    let state = 'sent';
    try {
      await send(chatId, ev.kind === 'assigned'
        ? '🔔 Sizda yangi vazifa bor!\nVazifani ko‘rish uchun saytga kiring.'
        : '📋 Sizda tasdiqlash uchun yangi vazifa bor!');
    } catch {
      state = 'failed';
      log.error('Telegram notification failed', ev.kind, 'attempt', attempts);
    }
    store.apply([{col: 'telegramEvents', id: claimId, data: {...ev, state, attempts, at: Date.now()}}]);
    return state;
  }

  /** Vazifa yozilgandan keyin (commit tugagach) chaqiriladi; xatolar saytni to'xtatmaydi. */
  async function taskWritten(eventId, taskId, before, after) {
    if (!enabled) return;
    for (const n of notifications(before, after)) {
      if (!recipient(n.kind, n.uid, taskId)) continue;
      const claimId = hash(`${eventId}:${n.kind}:${n.uid}`);
      if (read('telegramEvents', claimId)) continue;
      await deliver(claimId, {kind: n.kind, uid: n.uid, taskId, created: Date.now(), attempts: 0});
    }
  }

  // Ketmay qolgan xabarlar: 24 soat ichida, oraliq 5, 10, 20, 40, 60, 60... daqiqa.
  // 'sending' 10 daqiqadan ko'p tursa (jarayon yiqilgan) — u ham qayta yuboriladi.
  const RETRY_WINDOW = 24 * 3600e3, STALE_SENDING = 10 * 60e3, KEEP_EVENTS = 30 * 24 * 3600e3;
  const backoff = attempts => Math.min(5 * 60e3 * 2 ** Math.max(attempts - 1, 0), 3600e3);
  let retrying = false;
  async function retryFailed(now = Date.now()) {
    if (!enabled || retrying) return {resent: 0, gaveUp: 0};
    retrying = true;
    let resent = 0, gaveUp = 0;
    try {
      for (const {id, data: ev} of store.list('telegramEvents')) {
        const created = ev.created ?? ev.at;
        if (['sent', 'skipped', 'gaveup'].includes(ev.state)) {
          if (now - ev.at > KEEP_EVENTS) store.apply([{col: 'telegramEvents', id, data: null}]);
          continue;
        }
        const due = ev.state === 'failed' ? now - ev.at >= backoff(ev.attempts || 1) : now - ev.at >= STALE_SENDING;
        if (!due) continue;
        if (!ev.taskId || now - created > RETRY_WINDOW) {
          store.apply([{col: 'telegramEvents', id, data: {...ev, state: 'gaveup', at: now}}]);
          gaveUp++;
          continue;
        }
        if (await deliver(id, ev) === 'sent') resent++;
      }
    } finally { retrying = false; }
    if (gaveUp) await alertAdmins('notify-gaveup', `⚠️ FrameFlow: ${gaveUp} ta Telegram bildirishnoma 24 soat ichida yetkazilmadi.`);
    return {resent, gaveUp};
  }

  /** Ogohlantirish: Telegram'i ulangan faol Admin'larga. Bir xil kalit 1 soatda bir marta. */
  const alerted = new Map();
  async function alertAdmins(key, text) {
    if (!enabled || Date.now() - (alerted.get(key) || 0) < 3600e3) return 0;
    alerted.set(key, Date.now());
    let n = 0;
    for (const {id, data: u} of store.list('users')) {
      const chatId = u.admin && u.status === 'active' ? read('telegramLinks', id)?.chatId : null;
      if (!chatId) continue;
      try { await api('sendMessage', {chat_id: chatId, text}); n++; } catch { log.error('Telegram alert failed', key); }
    }
    return n;
  }

  /** /api/health uchun: yetkazilmagan va voz kechilgan xabarlar soni. */
  function stats() {
    const s = {pending: 0, gaveup: 0};
    for (const {data: ev} of store.list('telegramEvents')) {
      if (ev.state === 'failed' || ev.state === 'sending') s.pending++;
      else if (ev.state === 'gaveup') s.gaveup++;
    }
    return s;
  }

  return {enabled, setup, miniAppUser, account, webhook, taskWritten, retryFailed, alertAdmins, stats};
}
