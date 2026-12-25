import {collections63, roleFields63, validGroups, mayRead63, mayWrite63} from './production-rules.js';
// Firestore xavfsizlik qoidalarining (eski firestore.rules) server tomonidagi aniq nusxasi.
// Har bir o'qish va yozish shu yerdan o'tadi; brauzerdagi tekshiruvlar faqat qulaylik uchun.

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = v => typeof v === 'string';
const isInt = v => Number.isInteger(v);
const isBool = v => typeof v === 'boolean';
const isList = Array.isArray;
const size = s => [...s].length;
const full = (s, re) => isStr(s) && new RegExp('^(?:' + re + ')$').test(s);
const hasAll = (d, ks) => ks.every(k => has(d, k));
const hasOnly = (d, ks) => Object.keys(d).every(k => ks.includes(k));
const dget = (d, k, def) => (has(d, k) ? d[k] : def);
const DATE = '[0-9]{4}-[0-9]{2}-[0-9]{2}';
const TIME = '([01][0-9]|2[0-3]):[0-5][0-9]';
const EMP_ID = 'emp-[A-Za-z0-9_-]+';

export function equal(a, b) {
  if (a === b) return true;
  if (isList(a) || isList(b)) return isList(a) && isList(b) && a.length === b.length && a.every((x, i) => equal(x, b[i]));
  if (isMap(a) && isMap(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => has(b, k) && equal(a[k], b[k]));
  }
  return false;
}

const affected = (n, o) => [...new Set([...Object.keys(n), ...Object.keys(o)])].filter(k => !(has(n, k) && has(o, k) && equal(n[k], o[k])));
const onlyAffects = (n, o, ks) => affected(n, o).every(k => ks.includes(k));
const affectsAny = (n, o, ks) => affected(n, o).some(k => ks.includes(k));

/** auth: {uid, email} | null; get(col, id): hozirgi (yozuvdan oldingi) hujjat yoki null. */
export function context(auth, get) {
  const uid = auth?.uid;
  const google = () => !!auth && isStr(auth.uid) && isStr(auth.email);
  const me = () => (google() ? get('users', uid) : null);
  const self = id => google() && uid === id;
  const active = () => google() && me()?.status === 'active';
  const admin = () => active() && me().admin === true;
  const supervisor = () => active() && me().supervisor === true;
  const staff = () => admin() || supervisor();
  const exists = (col, id) => isStr(id) && get(col, id) !== null;
  const activeOwner = id => isStr(id) && get('users', id)?.status === 'active';
  const activeSupervisor = id => activeOwner(id) && get('users', id).supervisor === true;
  return {auth, uid, get, google, self, active, admin, supervisor, staff, exists, activeOwner, activeSupervisor};
}

const pic = s => isStr(s) && size(s) <= 150000 && (s === '' || full(s, 'data:image/jpeg;base64,[A-Za-z0-9+/=]+'));

function validUser(d) {
  return hasAll(d, ['email', 'first', 'last', 'photo', 'status', 'admin', 'supervisor', 'created'])
    && hasOnly(d, ['email', 'first', 'last', 'photo', 'status', 'admin', 'supervisor', 'created', 'artist', 'historyHidden', 'projectManager', 'modelingLead', 'libraryEdit', 'shotAreas'])
    && roleFields63(d) && isStr(d.email) && isStr(d.first) && size(d.first) <= 60 && isStr(d.last) && size(d.last) <= 60 && pic(d.photo)
    && ['pending', 'active', 'revoked', 'blocked', 'archived'].includes(d.status)
    && isBool(dget(d, 'artist', false)) && isBool(dget(d, 'historyHidden', false))
    && (!dget(d, 'historyHidden', false) || d.status === 'revoked')
    && (!dget(d, 'artist', false) || !d.supervisor)
    && isBool(d.admin) && isBool(d.supervisor) && isInt(d.created) && d.created > 0
    && (d.status === 'active' || (!d.admin && !d.supervisor));
}

const approverId = d => dget(d, 'approver', d.creator);
const lastAction = d => { const h = dget(d, 'history', []); return isList(h) ? h[h.length - 1]?.action : undefined; };

function validTask(d) {
  return hasAll(d, ['title', 'description', 'owner', 'priority', 'due', 'status', 'created', 'creator', 'submitted', 'reviewed', 'feedback'])
    && hasOnly(d, ['title', 'description', 'owner', 'priority', 'due', 'status', 'created', 'creator', 'submitted', 'reviewed', 'feedback', 'history', 'deleted', 'hiddenNotes', 'assignedAt', 'approver'])
    && isStr(approverId(d)) && size(approverId(d)) > 0
    && isList(dget(d, 'hiddenNotes', [])) && dget(d, 'hiddenNotes', []).length <= 500
    && isInt(dget(d, 'assignedAt', d.created)) && dget(d, 'assignedAt', d.created) > 0
    && isBool(dget(d, 'deleted', false))
    && isList(dget(d, 'history', [])) && dget(d, 'history', []).length <= 500
    && isStr(d.title) && size(d.title) > 0 && size(d.title) <= 160
    && isStr(d.description) && size(d.description) <= 2000
    && isStr(d.owner) && ['A', 'B', 'C'].includes(d.priority)
    && isStr(d.due) && (d.due === '' || full(d.due, DATE))
    && ['open', 'review', 'done'].includes(d.status)
    && isInt(d.created) && d.created > 0 && isStr(d.creator)
    && isInt(d.submitted) && d.submitted >= 0 && isInt(d.reviewed) && d.reviewed >= 0
    && isStr(d.feedback) && size(d.feedback) <= 2000;
}

function taskRules(c) {
  const validEvent = (e, o, n) => isMap(e)
    && hasAll(e, ['actor', 'at', 'from', 'to', 'note', 'action']) && hasOnly(e, ['actor', 'at', 'from', 'to', 'note', 'action'])
    && e.actor === c.uid && isInt(e.at) && e.at > 0 && e.from === o.status && e.to === n.status
    && isStr(e.note) && size(e.note) <= 1000
    && ['submit', 'withdraw', 'approve', 'unapprove', 'return', 'undo', 'redo', 'note', 'delete', 'status'].includes(e.action);
  const appended = (o, n) => {
    const prev = dget(o, 'history', []), next = dget(n, 'history', []);
    return isList(prev) && isList(next) && next.length === prev.length + 1
      && prev.every((x, i) => equal(x, next[i])) && validEvent(next[prev.length], o, n);
  };
  const unchangedHistory = (o, n) => equal(dget(o, 'history', []), dget(n, 'history', []));
  const leadChange = (o, n) => c.active() && o.owner === c.uid && !dget(o, 'deleted', false) && !dget(n, 'deleted', false) && appended(o, n) && (
    (o.status === n.status && onlyAffects(n, o, ['history']) && ['note', 'undo', 'redo'].includes(lastAction(n)))
    || (['open', 'review'].includes(o.status) && ['open', 'review'].includes(n.status) && o.status !== n.status
      && onlyAffects(n, o, ['status', 'submitted', 'history'])
      && ((n.status === 'review' && n.submitted > 0 && ['submit', 'undo', 'redo'].includes(lastAction(n)))
        || (n.status === 'open' && n.submitted === 0 && ['withdraw', 'undo', 'redo'].includes(lastAction(n))))));
  const designatedReviewer = d => c.supervisor() && approverId(d) === c.uid;
  const approverChange = (o, n) => !affectsAny(n, o, ['approver']) || (c.admin() && c.activeSupervisor(approverId(n)));

  return {
    create: n => c.supervisor() && validTask(n) && c.activeSupervisor(approverId(n))
      && (c.admin() || approverId(n) === c.uid) && c.activeOwner(n.owner) && n.creator === c.uid
      && n.status === 'open' && n.submitted === 0 && n.reviewed === 0 && n.feedback === ''
      && !dget(n, 'deleted', false) && dget(n, 'history', []).length === 0 && dget(n, 'hiddenNotes', []).length === 0,
    update: (o, n) => validTask(n) && (
      (c.staff() && !dget(o, 'deleted', false) && onlyAffects(n, o, ['hiddenNotes']))
      || (c.admin() && !dget(o, 'deleted', false) && onlyAffects(n, o, ['history']) && appended(o, n) && ['note', 'undo', 'redo'].includes(lastAction(n)))
      || (c.admin() && !dget(o, 'deleted', false) && onlyAffects(n, o, ['approver']) && c.activeSupervisor(approverId(n)))
      || (c.supervisor() && approverChange(o, n)
        && (n.status === o.status || designatedReviewer(o) || (n.owner !== o.owner && n.status === 'open'))
        && n.creator === o.creator && equal(n.created, o.created)
        && (n.owner === o.owner || c.activeOwner(n.owner))
        && ((n.status === o.status && dget(n, 'deleted', false) === dget(o, 'deleted', false) && unchangedHistory(o, n)) || appended(o, n))
        && (n.status === o.status
          || (o.status === 'review' && ['open', 'done'].includes(n.status))
          || (o.status === 'done' && ['review', 'open'].includes(n.status))
          || (o.status === 'open' && n.status === 'done')
          || (o.status === 'open' && n.status === 'review' && o.owner === c.uid)
          || (n.owner !== o.owner && n.status === 'open')
          || (appended(o, n) && ['undo', 'redo'].includes(lastAction(n)))))
      || leadChange(o, n)),
  };
}

function validEmployee(c, d, id) {
  return hasAll(d, ['first', 'last', 'email', 'photo', 'department', 'position', 'start', 'required', 'status', 'end', 'linked', 'created'])
    && hasOnly(d, ['first', 'last', 'email', 'photo', 'department', 'position', 'start', 'required', 'status', 'end', 'linked', 'created', 'attendanceRev', 'groups59']) && validGroups(dget(d, 'groups59', []))
    && isStr(d.first) && size(d.first) <= 60 && isStr(d.last) && size(d.last) <= 60
    && isStr(d.email) && size(d.email) <= 320 && pic(d.photo)
    && isStr(d.department) && size(d.department) <= 80 && isStr(d.position) && size(d.position) <= 100
    && full(d.start, DATE) && isBool(d.required) && ['active', 'inactive'].includes(d.status)
    && isStr(d.end) && (d.end === '' || full(d.end, DATE))
    && isStr(d.linked) && ((d.linked === '' && full(id, EMP_ID)) || (d.linked === id && c.exists('users', id)))
    && isInt(d.created) && d.created > 0 && isInt(dget(d, 'attendanceRev', 0)) && dget(d, 'attendanceRev', 0) >= 0;
}

function validAttendance(c, d, id) {
  return hasAll(d, ['owner', 'date', 'status', 'reasonType', 'note', 'checkIn', 'checkOut', 'updatedBy', 'updatedAt'])
    && hasOnly(d, ['owner', 'date', 'status', 'reasonType', 'note', 'checkIn', 'checkOut', 'updatedBy', 'updatedAt', 'from58', 'seen58'])
    && isStr(dget(d, 'from58', '')) && isBool(dget(d, 'seen58', false))
    && isStr(d.owner) && full(d.date, DATE) && id === d.owner + '_' + d.date
    && ['present', 'late', 'absent'].includes(d.status) && isStr(d.reasonType) && isStr(d.note) && size(d.note) <= 1000
    && ((d.status === 'present' && d.reasonType === '')
      || (['late', 'absent'].includes(d.status) && ((d.status === 'absent' && dget(d, 'from58', '') !== '' && d.reasonType === '') || d.reasonType === 'unexcused' || (d.reasonType === 'excused' && size(d.note) > 0))))
    && isStr(d.checkIn) && isStr(d.checkOut) && (d.checkIn === '' || full(d.checkIn, TIME)) && (d.checkOut === '' || full(d.checkOut, TIME))
    && (d.status !== 'absent' || (d.checkIn === '' && d.checkOut === '')) && (d.checkOut === '' || d.checkIn !== '')
    && d.updatedBy === c.uid && isInt(d.updatedAt) && d.updatedAt > 0;
}

const validInterruption = d => hasAll(d, ['date', 'start', 'end', 'note']) && hasOnly(d, ['date', 'start', 'end', 'note'])
  && full(d.date, DATE) && isInt(d.start) && isInt(d.end) && d.start >= 0 && d.end <= 1439 && d.start < d.end
  && isStr(d.note) && size(d.note) > 0 && size(d.note) <= 2000;

const validDeadline = d => hasAll(d, ['project', 'episode', 'due']) && hasOnly(d, ['project', 'episode', 'due', 'pipeline'])
  && isStr(dget(d, 'pipeline', '')) && size(dget(d, 'pipeline', '')) <= 80 && (!has(d, 'pipeline') || size(d.pipeline) > 0)
  && isStr(d.project) && size(d.project) > 0 && size(d.project) <= 160
  && isInt(d.episode) && d.episode >= 1 && d.episode <= 999999 && full(d.due, DATE);

const validInvite = (d, id) => hasAll(d, ['email', 'first', 'last', 'created']) && hasOnly(d, ['email', 'first', 'last', 'created'])
  && d.email === id && size(id) <= 160 && id === id.toLowerCase()
  && isStr(d.first) && size(d.first) > 0 && size(d.first) <= 60
  && isStr(d.last) && size(d.last) > 0 && size(d.last) <= 60 && isInt(d.created) && d.created > 0;

const safe = fn => { try { return fn() === true; } catch { return false; } };

/** kind: 'get' | 'list'. doc: hozirgi hujjat yoki null. */
export function canRead(c, kind, col, id, doc) {
  return safe(() => {
    if (collections63.includes(col)) return mayRead63(c, kind, col, id, doc);
    switch (col) {
      case 'users':
        return (kind === 'get' && c.self(id)) || c.staff() || (c.active() && doc?.status === 'active');
      case 'teamInvites':
        return (kind === 'get' && c.google() && c.auth.email.toLowerCase() === id) || c.staff();
      case 'tasks': case 'deadlines': case 'interruptions':
        return c.active();
      case 'employees': case 'attendance':
        return c.staff();
      case 'settings':
        return id === 'main' && c.active();
      default:
        return false;
    }
  });
}

/** before/after: hujjat yoki null (null = yo'q / o'chirilgan). */
export function canWrite(c, col, id, before, after) {
  const op = before === null ? 'create' : after === null ? 'delete' : 'update';
  if (before === null && after === null) return false;
  return safe(() => {
    const o = before, n = after;
    if (collections63.includes(col)) return mayWrite63(c, col, id, o, n, onlyAffects, equal);
    switch (col) {
      case 'users':
        if (op === 'delete') return false;
        if (op === 'create') return c.self(id) && validUser(n) && n.email === c.auth.email && n.status === 'pending'
          && !['projectManager','modelingLead','libraryEdit','shotAreas'].some(k => has(n,k)) && !n.admin && !n.supervisor && !dget(n, 'artist', false) && !dget(n, 'historyHidden', false);
        return validUser(n) && (
          (c.self(id) && !['blocked', 'archived'].includes(o.status) && onlyAffects(n, o, ['first', 'last', 'photo']) && size(n.first) > 0 && size(n.last) > 0)
          || (c.self(id) && o.status === 'revoked' && isBool(o.admin) && isBool(o.supervisor) && !o.admin && !o.supervisor && n.status === 'pending' && !n.admin && !n.supervisor
            && onlyAffects(n, o, ['status', 'historyHidden']) && !dget(n, 'historyHidden', false))
          || (!c.self(id) && isBool(o.admin) && isBool(o.supervisor) && (c.admin() || (c.supervisor() && !o.admin && !o.supervisor))
            && onlyAffects(n, o, ['status', 'admin', 'supervisor', 'historyHidden']) && (
              (['pending', 'revoked', 'archived'].includes(o.status) && n.status === 'active' && !n.admin && !n.supervisor)
              || (['active', 'pending'].includes(o.status) && n.status === 'revoked')
              || (o.status === 'active' && ['blocked', 'archived'].includes(n.status))
              || (['revoked', 'archived'].includes(o.status) && n.status === 'revoked' && dget(n, 'historyHidden', false))
              || (o.status === 'blocked' && n.status === 'pending')))
          || (!c.self(id) && c.admin() && o.status === 'active' && n.status === 'active' && onlyAffects(n, o, ['supervisor', 'artist', 'projectManager', 'modelingLead', 'libraryEdit', 'shotAreas'])));
      case 'teamInvites':
        return c.staff() && (op === 'delete' || validInvite(n, id));
      case 'tasks': {
        if (op === 'delete') return false;
        const t = taskRules(c);
        return op === 'create' ? t.create(n) : t.update(o, n);
      }
      case 'deadlines':
        return c.staff() && (op === 'delete' || validDeadline(n));
      case 'employees':
        if (op === 'delete') return c.staff() && o.linked === '' && full(id, EMP_ID);
        return c.staff() && validEmployee(c, n, id);
      case 'attendance':
        if (op === 'delete') return c.staff();
        return c.staff() && validAttendance(c, n, id) && (c.exists('users', n.owner) || c.exists('employees', n.owner));
      case 'interruptions':
        return c.staff() && (op === 'delete' || validInterruption(n));
      case 'settings':
        return id === 'main' && op !== 'delete' && c.admin() && hasAll(n, ['name', 'photo']) && hasOnly(n, ['name', 'photo'])
          && isStr(n.name) && size(n.name) > 0 && size(n.name) <= 60 && pic(n.photo);
      default:
        return false;
    }
  });
}

/** Brauzer o'qiy/yoza oladigan to'plamlar. Telegram to'plamlari faqat server ichida. */
export const PUBLIC_COLLECTIONS = new Set([...collections63, 'users', 'teamInvites', 'tasks', 'deadlines', 'employees', 'attendance', 'interruptions', 'settings']);
