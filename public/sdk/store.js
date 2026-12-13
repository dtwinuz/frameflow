// firebase-firestore o'rnida: index.html ishlatadigan qism (doc, collection, query, where, limit,
// getDocFromServer, getDocsFromServer, onSnapshot, setDoc, updateDoc, deleteDoc, runTransaction).
// Jonli yangilanish: bitta SSE ulanish (/api/db/events), server faqat foydalanuvchi o'qiy oladigan hujjatlarni yuboradi.
import {post, get, FFError} from './net.js';

const clone = v => (v == null ? v : structuredClone(v));

export const getFirestore = app => ({app, type: 'firestore'});
export const doc = (db, col, id) => ({type: 'document', firestore: db, col, id, path: col + '/' + id});
export const collection = (db, col) => ({type: 'collection', firestore: db, col, where: [], limit: 0});
export const where = (field, op, value) => ({kind: 'where', field, op, value});
export const limit = n => ({kind: 'limit', n});
export function query(base, ...constraints) {
  const q = {...base, type: 'query', where: [...base.where]};
  for (const c of constraints) {
    if (c.kind === 'where') q.where.push([c.field, c.op, c.value]);
    else if (c.kind === 'limit') q.limit = c.n;
  }
  return q;
}

const META = Object.freeze({fromCache: false, hasPendingWrites: false});
class DocumentSnapshot {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._data = data ?? null; this.metadata = META; }
  exists() { return this._data !== null; }
  data() { return this._data === null ? undefined : clone(this._data); }
  get(field) { return this._data === null ? undefined : clone(this._data[field]); }
}
class QuerySnapshot {
  constructor(q, entries) {
    this.query = q;
    this.docs = entries.map(([id, data]) => new DocumentSnapshot(doc(q.firestore, q.col, id), data));
    this.size = this.docs.length;
    this.empty = this.size === 0;
    this.metadata = META;
  }
  forEach(fn) { this.docs.forEach(fn); }
}

function compare(a, op, b) {
  if (op === '==') return JSON.stringify(a) === JSON.stringify(b);
  if (op === '!=') return a !== undefined && JSON.stringify(a) !== JSON.stringify(b);
  if (typeof a !== typeof b || !['string', 'number'].includes(typeof a)) return false;
  return op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : a >= b;
}
const matches = (q, data) => q.where.every(([f, op, v]) => compare(data?.[f], op, v));
const byId = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);

export async function getDocFromServer(ref) {
  const r = await post('/api/db/get', {col: ref.col, id: ref.id});
  return new DocumentSnapshot(ref, r.data);
}
export async function getDocsFromServer(q) {
  const r = await post('/api/db/query', {col: q.col, where: q.where, limit: q.limit || undefined});
  return new QuerySnapshot(q, r.docs.map(d => [d.id, d.data]));
}

const commit = (writes, reads = []) => post('/api/db/commit', {reads, writes});
export const setDoc = (ref, data) => commit([{op: 'set', col: ref.col, id: ref.id, data}]).then(() => undefined);
export const updateDoc = (ref, data) => commit([{op: 'update', col: ref.col, id: ref.id, data}]).then(() => undefined);
export const deleteDoc = ref => commit([{op: 'delete', col: ref.col, id: ref.id}]).then(() => undefined);

export async function runTransaction(db, fn) {
  for (let attempt = 0; ; attempt++) {
    const reads = new Map(), writes = [];
    const tx = {
      async get(ref) {
        const r = await post('/api/db/get', {col: ref.col, id: ref.id});
        if (!reads.has(ref.path)) reads.set(ref.path, {col: ref.col, id: ref.id, ver: r.ver || 0});
        return new DocumentSnapshot(ref, r.data);
      },
      set(ref, data) { writes.push({op: 'set', col: ref.col, id: ref.id, data: clone(data)}); return tx; },
      update(ref, data) { writes.push({op: 'update', col: ref.col, id: ref.id, data: clone(data)}); return tx; },
      delete(ref) { writes.push({op: 'delete', col: ref.col, id: ref.id}); return tx; },
    };
    const result = await fn(tx);
    if (!writes.length) return result;
    try {
      await commit(writes, [...reads.values()]);
      return result;
    } catch (e) {
      if (e.code === 'aborted' && attempt < 4) { await new Promise(r => setTimeout(r, 50 + Math.random() * 150 * (attempt + 1))); continue; }
      throw e;
    }
  }
}

// ---- Jonli tinglovchilar ----
const listeners = new Set();
let source = null, closeTimer = null;

function ensureSource() {
  clearTimeout(closeTimer);
  if (source) return;
  source = new EventSource('/api/db/events');
  source.onopen = () => { for (const l of listeners) l.load(); };
  source.onmessage = e => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (!msg.changes?.length) return;
    for (const l of listeners) l.event(msg);
  };
  source.onerror = () => {
    // HTTP xato (401 yoki server qayta ishga tushmoqda) bo'lsa EventSource yopiladi: sessiyani tekshirib qayta ulanamiz.
    if (source?.readyState === EventSource.CLOSED) {
      source = null;
      setTimeout(async () => {
        if (!listeners.size) return;
        try { if (!(await get('/api/auth/me'))?.user) { window.dispatchEvent(new Event('ff-unauthenticated')); return; } } catch { /* tarmoq: qayta urinamiz */ }
        if (listeners.size) ensureSource();
      }, 3000);
    }
  };
}
function releaseSource() {
  if (listeners.size) return;
  closeTimer = setTimeout(() => { if (!listeners.size && source) { source.close(); source = null; } }, 1000);
}

export function onSnapshot(target, ...args) {
  if (args[0] && typeof args[0] === 'object' && typeof args[1] === 'function') args.shift();
  let [next, onError] = args;
  if (next && typeof next === 'object') ({next, error: onError} = next);
  const isDoc = target.type === 'document';
  const cache = new Map(); // id -> {data, ver}
  let loading = false, loaded = false, buffered = [], stopped = false;

  const emit = () => {
    if (stopped || !loaded) return;
    try {
      if (isDoc) next(new DocumentSnapshot(target, cache.get(target.id)?.data ?? null));
      else next(new QuerySnapshot(target, [...cache].map(([id, v]) => [id, v.data]).sort(byId)));
    } catch (e) { console.error(e); }
  };
  const apply = change => {
    if (change.col !== target.col || (isDoc && change.id !== target.id)) return false;
    const cur = cache.get(change.id);
    if (cur && cur.ver >= change.ver) return false;
    if (change.data !== null && (isDoc || matches(target, change.data))) cache.set(change.id, {data: change.data, ver: change.ver});
    else if (cur) cache.delete(change.id);
    else return false;
    return true;
  };

  const listener = {
    async load() {
      if (stopped || loading) return;
      loading = true;
      buffered = [];
      let seq = 0;
      try {
        if (isDoc) {
          const r = await post('/api/db/get', {col: target.col, id: target.id});
          cache.clear();
          if (r.data !== null) cache.set(target.id, {data: r.data, ver: r.ver});
          seq = r.seq;
        } else {
          const r = await post('/api/db/query', {col: target.col, where: target.where, limit: target.limit || undefined});
          cache.clear();
          for (const d of r.docs) cache.set(d.id, {data: d.data, ver: d.ver});
          seq = r.seq;
        }
        for (const msg of buffered) if (msg.seq > seq) msg.changes.forEach(apply);
        buffered = [];
        loaded = true;
        loading = false;
        emit();
      } catch (e) {
        loading = false;
        if (!stopped && onError) onError(e instanceof FFError ? e : new FFError('unavailable', e.message));
      }
    },
    event(msg) {
      if (stopped) return;
      if (loading) { buffered.push(msg); return; }
      if (!loaded) return;
      let changed = false;
      for (const c of msg.changes) changed = apply(c) || changed;
      if (changed) emit();
    },
  };
  listeners.add(listener);
  const wasOpen = source?.readyState === EventSource.OPEN;
  ensureSource();
  if (wasOpen) listener.load();
  return () => { stopped = true; listeners.delete(listener); releaseSource(); };
}
