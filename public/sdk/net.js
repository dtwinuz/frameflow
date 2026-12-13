// O'z serverimizga so'rovlar. Xato `code` maydoni Firebase'dagidek ('permission-denied', 'aborted', ...).
export class FFError extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = 'FFError'; }
}

async function parse(res) {
  let body = null;
  try { body = await res.json(); } catch { /* bo'sh */ }
  if (res.ok) return body;
  if (res.status === 401) window.dispatchEvent(new Event('ff-unauthenticated'));
  throw new FFError(body?.code || 'http-' + res.status, body?.error || 'Server xatosi: HTTP ' + res.status);
}

export async function post(path, body) {
  let res;
  try {
    res = await fetch(path, {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json', 'x-ff': '1'}, body: JSON.stringify(body ?? {})});
  } catch { throw new FFError('unavailable', 'Server bilan aloqa yo‘q. Internetni tekshiring.'); }
  return parse(res);
}

export async function get(path) {
  let res;
  try { res = await fetch(path, {credentials: 'same-origin', headers: {accept: 'application/json'}}); }
  catch { throw new FFError('unavailable', 'Server bilan aloqa yo‘q. Internetni tekshiring.'); }
  return parse(res);
}
