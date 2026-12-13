// Eski Firebase saytidan olingan zaxirani (Sozlamalar → Data backup, format FrameFlow-backup-1) bazaga yuklaydi.
// VPS:  docker exec -i frameflow node server/import.js - < FrameFlow_backup_....json && docker restart frameflow
// Baza bo'sh bo'lmasa to'xtaydi; ustidan yozish uchun --force.
import fs from 'node:fs';
import path from 'node:path';
import {openStore} from './src/store.js';
import {PUBLIC_COLLECTIONS} from './src/rules.js';

const args = process.argv.slice(2), force = args.includes('--force'), src = args.find(a => a !== '--force');
if (!src) { console.error('Foydalanish: node server/import.js <backup.json | -> [--force]'); process.exit(2); }
const backup = JSON.parse(fs.readFileSync(src === '-' ? 0 : src, 'utf8'));
if (backup?.format !== 'FrameFlow-backup-1' || typeof backup.collections !== 'object') { console.error('Format FrameFlow-backup-1 emas.'); process.exit(2); }

const dataDir = process.env.DATA_DIR || path.resolve(import.meta.dirname, '../data');
fs.mkdirSync(dataDir, {recursive: true});
const store = openStore(path.join(dataDir, 'frameflow.db'));
if (store.count() > 0 && !force) { console.error(`Bazada ${store.count()} hujjat bor. Ustidan yozish uchun --force.`); process.exit(3); }

if (store.count() > 0) store.backup(path.join(dataDir, `before-import-${Date.now()}.db`));
const changes = [], counts = {};
for (const [col, docs] of Object.entries(backup.collections)) {
  if (!PUBLIC_COLLECTIONS.has(col) || !docs || typeof docs !== 'object') { console.warn(`o'tkazib yuborildi: ${col}`); continue; }
  for (const [id, data] of Object.entries(docs)) {
    if (data && typeof data === 'object' && !Array.isArray(data)) changes.push({col, id, data});
  }
  counts[col] = Object.keys(docs).length;
}
store.apply(changes);
console.table(counts);
console.log(`Yuklandi: ${changes.length} hujjat (zaxira ${backup.startedAt || '?'}). Endi: docker restart frameflow`);
store.close();
