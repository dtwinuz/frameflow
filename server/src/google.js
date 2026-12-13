// Google Identity Services token client bergan access token'ni tekshiradi (tashqi paketsiz).
// aud = bizning client ID bo'lishi shart: boshqa ilova uchun berilgan token qabul qilinmaydi.

export class AuthError extends Error {
  constructor(message) { super(message); this.status = 401; this.code = 'unauthenticated'; }
}

export async function verifyAccessToken(token, {clientId, fetchImpl = fetch}) {
  if (!clientId) throw new AuthError('Google kirishi serverda sozlanmagan.');
  if (typeof token !== 'string' || token.length < 20 || token.length > 4096 || !/^[A-Za-z0-9._~+/-]+=*$/.test(token)) {
    throw new AuthError('Google javobi noto‘g‘ri.');
  }
  let info;
  try {
    const res = await fetchImpl('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), {signal: AbortSignal.timeout(10000)});
    if (!res.ok) throw new AuthError('Google kirishi tasdiqlanmadi. Qayta urinib ko‘ring.');
    info = await res.json();
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw new AuthError('Google bilan aloqa bo‘lmadi. Qayta urinib ko‘ring.');
  }
  if (info.aud !== clientId) throw new AuthError('Token boshqa ilova uchun berilgan.');
  if (!(Number(info.expires_in) > 0)) throw new AuthError('Kirish muddati tugagan. Qayta kiring.');
  if (String(info.email_verified) !== 'true' || typeof info.email !== 'string' || typeof info.sub !== 'string') {
    throw new AuthError('Tasdiqlangan Google hisobi bilan kiring.');
  }
  let profile = {};
  try {
    const res = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {headers: {authorization: 'Bearer ' + token}, signal: AbortSignal.timeout(10000)});
    if (res.ok) profile = await res.json();
  } catch { /* ism ixtiyoriy */ }
  return {
    sub: info.sub,
    email: info.email.toLowerCase(),
    first: typeof profile.given_name === 'string' ? profile.given_name.slice(0, 60) : '',
    last: typeof profile.family_name === 'string' ? profile.family_name.slice(0, 60) : '',
  };
}
