#!/usr/bin/env bash
# VPS'dagi yagona deploy kirish nuqtasi. GitHub Actions kaliti authorized_keys'da
#   command="/opt/frameflow/remote-deploy.sh",restrict
# bilan cheklangan: kalit faqat shu skriptni ishga tushira oladi, boshqa hech narsa qila olmaydi.
# Kirish: stdin = `docker save frameflow:<sha> | gzip`, buyruq = "deploy <sha>".
# Yangi versiya sog'lom bo'lmasa, avvalgisiga avtomatik qaytadi.
set -euo pipefail
ROOT=/opt/frameflow
cd "$ROOT"

if [[ ! "${SSH_ORIGINAL_COMMAND:-}" =~ ^deploy\ ([0-9a-f]{7,40})$ ]]; then
  echo "Foydalanish: deploy <git-sha>" >&2
  exit 2
fi
SHA="${BASH_REMATCH[1]}"

exec 9>"$ROOT/.deploy.lock"
flock -n 9 || { echo "Boshqa deploy hali tugamagan." >&2; exit 3; }

echo "==> image yuklanmoqda: frameflow:$SHA"
gunzip | docker load
docker image inspect "frameflow:$SHA" > /dev/null

PREV="$(sed -n 's/^FRAMEFLOW_TAG=//p' .env)"
set_tag() {
  if grep -q '^FRAMEFLOW_TAG=' .env; then sed -i "s/^FRAMEFLOW_TAG=.*/FRAMEFLOW_TAG=$1/" .env; else echo "FRAMEFLOW_TAG=$1" >> .env; fi
}

healthy() {
  for _ in $(seq 40); do
    if docker exec frameflow wget -qO- http://127.0.0.1:8080/api/health > /dev/null 2>&1; then return 0; fi
    sleep 1
  done
  return 1
}

set_tag "$SHA"
docker compose up -d --remove-orphans
if healthy; then
  echo "==> tayyor: frameflow:$SHA (avvalgi: ${PREV:-none})"
  echo "$(date -u +%FT%TZ) $SHA" >> "$ROOT/deploys.log"
  # Oxirgi 3 ta versiyani saqlab, eskilarini o'chiradi
  docker images frameflow --format '{{.Tag}} {{.CreatedAt}}' | sort -k2 -r | awk 'NR>3 {print $1}' \
    | while read -r old; do [[ "$old" != "$SHA" && "$old" != "$PREV" ]] && docker rmi "frameflow:$old" > /dev/null || true; done
  exit 0
fi

echo "!! yangi versiya sog'lom emas — loglar:" >&2
docker logs --tail 50 frameflow >&2 || true
if [[ -n "$PREV" ]]; then
  echo "==> avvalgi versiyaga qaytarilmoqda: $PREV" >&2
  set_tag "$PREV"
  docker compose up -d
fi
exit 1
