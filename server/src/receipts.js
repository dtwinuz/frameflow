import {receiptKey64, version64} from '../../public/sdk/assignment64.js';

const col = 'ffReceipts64';
const parse = (value, fallback) => {
  try { return JSON.parse(value) ?? fallback; } catch { return fallback; }
};

function board(get, kind, id) {
  const key = kind + '_' + id + '_';
  const first = get('ffBoards63', key + '0');
  if (!first) return {};
  let content = first.content;
  for (let i = 1; i < first.n; i++) content += get('ffBoards63', key + i)?.content ?? '';
  return parse(content, {});
}

function openDaily(get, owner, date, hidden) {
  const tasks = new Map();
  const day = get('ffDaily63', date + '_' + owner);
  if (day?.owner !== owner || day.date !== date || get('ffAway63', owner + '_' + date)) return tasks;
  const meta = board(get, 'day', date);
  const {updates} = parse(day.result, {});
  const states = new Map();
  if (Array.isArray(updates)) for (const row of updates) if (row) states.set(row.id, row.state);
  for (const t of parse(day.plan, [])) {
    const paused = meta.off?.includes?.(t.group) || hidden?.includes?.(t.group) ||
      meta.excused59?.some?.(e => e?.id === owner && e.g === t.group);
    // Ambiguous legacy IDs must never acknowledge another row.
    if (tasks.has(t.id) || paused || ['done', 'cancel'].includes(states.get(t.id))) tasks.set(t.id, null);
    else tasks.set(t.id, t);
  }
  return tasks;
}

// Validate the whole batch synchronously before the caller starts its single SQLite write.
// Identity and timestamps are server-owned. A duplicate POST never moves the first time.
export function recordReceipts(ctx, body, fail) {
  const {uid, get} = ctx;
  const {action, items} = body ?? {};
  const deny = () => fail(403, 'permission-denied', 'Vazifa sizga biriktirilmagan yoki faol emas.');
  const invalid = () => fail(400, 'invalid-argument', 'Qabul so‘rovi noto‘g‘ri.');
  if (!ctx.active()) deny();
  if (!['seen', 'accept'].includes(action) || !Array.isArray(items) || !items.length || items.length > 200) invalid();
  const now = Date.now(), days = new Map(), changes = new Map();
  let hidden;
  for (const item of items) {
    const {date, id, version} = item ?? {};
    if (typeof id !== 'string' || !id || id.length > 1500 || typeof version !== 'string' ||
        typeof date !== 'string' || (date && !/^\d{4}-\d\d-\d\d$/.test(date))) invalid();
    let t;
    if (date) {
      if (!days.has(date)) {
        hidden ??= board(get, 'org', 'main').prefs?.org59?.hidden ?? [];
        days.set(date, openDaily(get, uid, date, hidden));
      }
      t = days.get(date).get(id);
      if (!t) deny();
    } else {
      t = get('tasks', id);
      if (t?.owner !== uid || t.deleted || t.status !== 'open') deny();
    }
    if (version !== version64(t, date)) fail(409, 'aborted', 'Vazifa o‘zgardi. Qayta oching.');
    const key = receiptKey64(uid, date, id), prev = get(col, key);
    if (prev?.accepted || (prev?.seen && action === 'seen')) continue;
    const seen = prev?.seen || now;
    const data = {owner: uid, date, taskId: id, seen, accepted: action === 'accept' ? Math.max(now, seen) : 0,
      revised: action !== 'accept' && !!prev?.revised};
    changes.set(key, {col, id: key, data});
  }
  return [...changes.values()];
}

// Append invalidations to the same transaction, including edits from older clients.
// No backfill, rewriting of old plans or changes to the task history are required.
export function invalidatedReceipts(changes, get) {
  const out = new Map();
  function compare(owner, date, id, old, next) {
    if (next && version64(old, date) === version64(next, date)) return;
    const key = receiptKey64(owner, date, id), before = get(col, key);
    if (!before) return;
    const data = next && (before.accepted || before.revised)
      ? {...before, seen: 0, accepted: 0, revised: true} : null;
    out.set(key, {col, id: key, before, data});
  }
  for (const {col: name, id, before, data} of changes) {
    if (!before) continue;
    if (name === 'tasks') {
      const sameOwner = data && !data.deleted && data.owner === before.owner;
      compare(before.owner, '', id, before, sameOwner ? data : null);
    } else if (name === 'ffDaily63' && before.plan !== data?.plan) {
      const next = new Map(parse(data?.plan, []).map(t => [t.id, t]));
      for (const t of parse(before.plan, [])) compare(before.owner, before.date, t.id, t, next.get(t.id));
    }
  }
  return [...out.values()];
}
