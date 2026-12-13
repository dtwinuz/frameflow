// FrameFlow server: http.createServer + SQLite. Sozlamalar muhit o'zgaruvchilaridan (VPS: /opt/frameflow/.env).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {openStore} from './store.js';
import {createApp} from './app.js';
import {verifyAccessToken} from './google.js';
import {createTelegram} from './telegram.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const DATA_DIR = env.DATA_DIR || path.resolve(here, '../../data');
const PORT = Number(env.PORT || 8080);
const ORIGIN = (env.PUBLIC_ORIGIN || 'https://frameflow.dtwin.uz').replace(/\/+$/, '');
const BACKUP_DAYS = Number(env.BACKUP_DAYS || 14);

fs.mkdirSync(path.join(DATA_DIR, 'backups'), {recursive: true});
const store = openStore(path.join(DATA_DIR, 'frameflow.db'));
const config = {
  googleClientId: env.GOOGLE_CLIENT_ID || '',
  adminEmails: new Set(String(env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)),
  secureCookies: ORIGIN.startsWith('https://'),
  devLogin: env.DEV_LOGIN === '1' && env.NODE_ENV !== 'production',
  staticDir: env.STATIC_DIR || path.resolve(here, '../../public'),
};
const telegram = createTelegram({store, token: env.TELEGRAM_BOT_TOKEN || '', site: ORIGIN});
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
// Zaxira yoshi (soat): lokal — shu jarayonning kunlik nusxasi; offsite — VPS'dagi deploy/backup.sh yozadigan belgi.
const ageHours = ms => (ms ? Math.round((Date.now() - ms) / 360e3) / 10 : null);
function health() {
  let local = 0, offsite = 0;
  try { for (const f of fs.readdirSync(BACKUP_DIR)) if (/^frameflow-\d{8}\.db$/.test(f)) local = Math.max(local, fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs); } catch { /* yo'q */ }
  try { offsite = Date.parse(JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'offsite-backup.json'), 'utf8')).at) || 0; } catch { /* hali yo'q */ }
  return {backup: {localHours: ageHours(local), offsiteHours: ageHours(offsite)}};
}
const app = createApp({store, config, telegram, health, verify: token => verifyAccessToken(token, {clientId: config.googleClientId})});

function dailyBackup() {
  try {
    const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const dir = path.join(DATA_DIR, 'backups'), file = path.join(dir, `frameflow-${day}.db`);
    if (!fs.existsSync(file)) store.backup(file);
    const old = fs.readdirSync(dir).filter(f => /^frameflow-\d{8}\.db$/.test(f)).sort().slice(0, -BACKUP_DAYS);
    for (const f of old) fs.rmSync(path.join(dir, f));
    store.sessions.purge();
  } catch (e) {
    console.error('backup failed', e.message);
    telegram.alertAdmins('local-backup', '⚠️ FrameFlow: lokal zaxira olinmadi — ' + e.message).catch(() => {});
  }
}
dailyBackup();
setInterval(dailyBackup, 3600 * 1000).unref();
setInterval(() => telegram.retryFailed().then(r => { if (r.resent || r.gaveUp) console.log('telegram retry', JSON.stringify(r)); }, e => console.error('telegram retry:', e.message)), 60e3).unref();

if (telegram.enabled) telegram.setup().then(() => console.log('telegram: webhook + menu tayyor'), e => console.error('telegram setup:', e.message));

const server = http.createServer(app.handler);
server.keepAliveTimeout = 65000;
server.listen(PORT, () => {
  console.log(`frameflow :${PORT} data=${DATA_DIR} docs=${store.count()} google=${config.googleClientId ? 'on' : 'OFF'} telegram=${telegram.enabled ? 'on' : 'off'} admins=${config.adminEmails.size}`);
});
const stop = () => { server.close(); for (const c of app.clients) c.res.end(); store.close(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
