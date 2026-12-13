#!/usr/bin/env bash
# VPS'da cron'dan ishlaydi (/etc/cron.d/frameflow-backup), 21:50 UTC = 02:50 Toshkent.
# 1) Jonli SQLite'dan izchil nusxa (WAL bilan ham) + integrity_check.
# 2) AES-256 (openssl, pbkdf2) bilan shifrlab github.com/dtwinuz/frameflow-backups (private) ga push; oxirgi 30 kun.
#    Repoga faqat shu repo uchun yozish huquqli deploy kalit bilan kiriladi. Parol faqat VPS'da
#    (/opt/frameflow/.backup-key) va egasining kompyuterida — repoda yo'q.
# 3) data/offsite-backup.json ga vaqtni yozadi: /api/health uni ko'rsatadi, tashqi monitor eskirsa ogohlantiradi.
# Xato bo'lsa: Telegram'i ulangan Admin'larga xabar (bot token .env dan).
set -euo pipefail
umask 077
ROOT=/opt/frameflow
cd "$ROOT"

DAY="$(date -u +%Y%m%d)"
REPO_DIR="$ROOT/offsite"
REMOTE=git@github.com:dtwinuz/frameflow-backups.git
KEY_FILE="$ROOT/.backup-key"
SSH_KEY="$ROOT/.backup-ssh/id_ed25519"
KEEP_REMOTE=30
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

alert() {
  trap - ERR
  set +e
  local text="⚠️ FrameFlow zaxira xatosi ($DAY): $1"
  local token
  token="$(sed -n 's/^TELEGRAM_BOT_TOKEN=//p' .env)"
  [ -n "$token" ] || return 0
  python3 -I - data/frameflow.db <<'PY' | while read -r chat; do
import sqlite3, sys, json
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
rows = dict(db.execute("SELECT id, data FROM docs WHERE col = 'telegramLinks'").fetchall())
for uid, data in db.execute("SELECT id, data FROM docs WHERE col = 'users'"):
    u = json.loads(data)
    if u.get("admin") is True and u.get("status") == "active" and uid in rows:
        print(json.loads(rows[uid])["chatId"])
PY
    printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token" \
      | curl -sS -o /dev/null --max-time 20 --config - --data-urlencode "chat_id=$chat" --data-urlencode "text=$text" || true
  done
}
trap 'code=$?; alert "qator $LINENO, kod $code — /var/log/frameflow-backup.log"; exit $code' ERR

# 1) izchil nusxa
python3 -I - data/frameflow.db "$WORK/frameflow.db" <<'PY'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
dst = sqlite3.connect(sys.argv[2])
with dst:
    src.backup(dst)
r = dst.execute("PRAGMA integrity_check").fetchone()[0]
dst.close(); src.close()
if r != "ok":
    sys.exit(f"integrity_check: {r}")
PY

# 2) serverdan tashqari
export GIT_SSH_COMMAND="ssh -i $SSH_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes"
if [ ! -d "$REPO_DIR/.git" ]; then
  rm -rf "$REPO_DIR"
  git clone -q "$REMOTE" "$REPO_DIR" 2>/dev/null || { git init -q -b main "$REPO_DIR"; git -C "$REPO_DIR" remote add origin "$REMOTE"; }
fi
cd "$REPO_DIR"
git config user.name "frameflow backup"
git config user.email "backup@frameflow.dtwin.uz"
git fetch -q origin main 2>/dev/null && git reset -q --hard origin/main || true

mkdir -p private
gzip -c "$WORK/frameflow.db" \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:$KEY_FILE" -out "private/frameflow-$DAY.db.gz.enc"
ls -1 private/frameflow-*.db.gz.enc | sort | head -n -"$KEEP_REMOTE" | xargs -r rm -f --

cat > RESTORE.md <<'MD'
# frameflow.dtwin.uz zaxirasi

Har kuni 02:50 (Toshkent) VPS'dan yoziladi (`/opt/frameflow/backup.sh`, manba: dtwinuz/frameflow `deploy/backup.sh`).
`private/frameflow-YYYYMMDD.db.gz.enc` — SQLite baza (AES-256, oxirgi 30 kun).

Kalit: VPS `/opt/frameflow/.backup-key`, egasining kompyuterida `C:\Profile\dtwinuz\frameflow\backup-key`. Repoda yo'q.

## Tiklash

```bash
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass file:backup-key \
  -in private/frameflow-YYYYMMDD.db.gz.enc | gunzip > frameflow.db
# VPS: docker stop frameflow; /opt/frameflow/data/frameflow.db{,-wal,-shm} ni chetga oling,
# frameflow.db ni o'rniga qo'ying; chown 1000:1000; docker start frameflow
```
MD

git add -A
if git diff --cached --quiet; then
  echo "$DAY offsite: o'zgarish yo'q"
else
  git commit -q -m "backup $DAY"
  git push -q origin HEAD:main
  echo "$DAY offsite: push $(git rev-parse --short HEAD)"
fi

# 3) monitor uchun belgi (konteyner /data ichidan o'qiydi)
printf '{"at":"%s","commit":"%s"}\n' "$(date -u +%FT%TZ)" "$(git rev-parse --short HEAD)" > "$ROOT/data/offsite-backup.json.tmp"
chown 1000:1000 "$ROOT/data/offsite-backup.json.tmp"
chmod 644 "$ROOT/data/offsite-backup.json.tmp"
mv "$ROOT/data/offsite-backup.json.tmp" "$ROOT/data/offsite-backup.json"
echo "$DAY ok: $(du -h "private/frameflow-$DAY.db.gz.enc" | cut -f1) shifrlangan"
