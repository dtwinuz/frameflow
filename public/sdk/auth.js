// firebase-auth o'rnida: Google Identity Services (token client) → server sessiyasi (HttpOnly cookie).
import {post, get} from './net.js';

const auth = {app: null, currentUser: null};
const listeners = new Set();
let known = false, prepared = null, tokenClient = null, pending = null;

const toUser = u => ({uid: u.uid, email: u.email, emailVerified: true, providerData: [{providerId: 'google.com'}]});

function emit(user) {
  auth.currentUser = user;
  known = true;
  for (const fn of listeners) { try { fn(user); } catch (e) { console.error(e); } }
}

function loadGis() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Google kirish oynasini yuklab bo‘lmadi. Internetni tekshiring.'));
    document.head.appendChild(s);
  });
}

async function prepare() {
  const cfg = await get('/api/config');
  if (!cfg?.googleClientId) throw new Error('Google kirishi serverda sozlanmagan.');
  await loadGis();
  tokenClient = window.google.accounts.oauth2.initTokenClient({
    client_id: cfg.googleClientId,
    scope: 'openid email profile',
    callback: r => { const p = pending; pending = null; p?.resolve(r); },
    error_callback: e => {
      const p = pending; pending = null;
      p?.reject(new Error(e?.type === 'popup_closed' ? 'Kirish oynasi yopildi.' : e?.type === 'popup_failed_to_open' ? 'Brauzer kirish oynasini blokladi. Qayta bosing.' : 'Google kirishi bekor qilindi.'));
    },
  });
}
const ready = () => (prepared ??= prepare().catch(e => { prepared = null; throw e; }));

// Telegram Mini App: sayt bot ichida ochilsa, ulangan Telegram akkaunt orqali Google'siz kiradi.
const inTelegram = () => /tgWebAppData=/.test(location.hash) || /tgWebAppData=/.test(sessionStorage.getItem('ff_tg_hash') || '');
function loadTelegram() {
  return new Promise(resolve => {
    if (window.Telegram?.WebApp) return resolve(window.Telegram.WebApp);
    const s = document.createElement('script');
    s.src = 'https://telegram.org/js/telegram-web-app.js';
    s.onload = () => resolve(window.Telegram?.WebApp ?? null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}
async function telegramLogin() {
  if (/tgWebAppData=/.test(location.hash)) sessionStorage.setItem('ff_tg_hash', location.hash);
  const tg = await loadTelegram();
  if (!tg?.initData) return null;
  tg.ready();
  tg.expand?.();
  const r = await post('/api/auth/telegram', {initData: tg.initData});
  return r?.user ? toUser(r.user) : null;
}

async function refresh() {
  try {
    const r = await get('/api/auth/me');
    if (r?.user) return emit(toUser(r.user));
    if (inTelegram()) return emit(await telegramLogin());
    emit(null);
  } catch (e) {
    if (inTelegram()) window.Telegram?.WebApp?.showAlert?.(e.message);
    emit(null);
  }
}

window.addEventListener('ff-unauthenticated', () => { if (auth.currentUser) emit(null); });

export function getAuth(app) {
  if (!auth.app) {
    auth.app = app;
    ready().catch(() => {});
    refresh();
  }
  return auth;
}

export function onAuthStateChanged(a, fn) {
  listeners.add(fn);
  if (known) fn(auth.currentUser);
  return () => listeners.delete(fn);
}

export class GoogleAuthProvider {}

export async function signInWithPopup() {
  // requestAccessToken foydalanuvchi bosgan zahoti (await'dan oldin) chaqirilishi kerak, aks holda brauzer popup'ni bloklaydi.
  if (!tokenClient) {
    await ready();
    throw new Error('Google kirishi tayyor bo‘ldi. Tugmani yana bir marta bosing.');
  }
  const response = await new Promise((resolve, reject) => {
    pending?.reject(new Error('Kirish qayta boshlandi.'));
    pending = {resolve, reject};
    tokenClient.requestAccessToken({prompt: 'select_account'});
  });
  if (response?.error || !response?.access_token) throw new Error('Google kirishi bekor qilindi.');
  const r = await post('/api/auth/google', {accessToken: response.access_token});
  const user = toUser(r.user);
  emit(user);
  return {user};
}

export async function signOut() {
  try { await post('/api/auth/logout'); } finally { emit(null); }
}
