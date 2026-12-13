#!/usr/bin/env bash
# Tashqi monitor (GitHub Actions, har 10 daqiqa): sayt, Telegram webhook va zaxira yoshi.
# Muammo boshlanganda, o'zgarganda va har 2 soatda eslatma; tiklanganda bitta xabar.
# Holat .monitor/state da (actions/cache orqali yugurishlar orasida saqlanadi).
# Muhit: SITE, TG_TOKEN, ALERT_CHAT_IDS (vergul bilan).
set -uo pipefail
SITE="${SITE:-https://frameflow.dtwin.uz}"
STATE=.monitor/state
mkdir -p .monitor
now=$(date +%s)
problems=()

health=$(curl -sS --max-time 20 --retry 2 --retry-delay 15 --retry-all-errors "$SITE/api/health" 2>&1) \
  || problems+=("sayt javob bermayapti: ${health:0:120}")
if [ ${#problems[@]} -eq 0 ]; then
  if [ "$(jq -r '.ok' <<<"$health" 2>/dev/null)" != "true" ]; then
    problems+=("health ok emas: ${health:0:120}")
  else
    off=$(jq -r '.backup.offsiteHours // "null"' <<<"$health")
    loc=$(jq -r '.backup.localHours // "null"' <<<"$health")
    if [ "$off" = "null" ]; then problems+=("serverdan tashqari zaxira hali yo'q");
    elif awk "BEGIN{exit !($off > 27)}"; then problems+=("serverdan tashqari zaxira ${off} soat oldin olingan"); fi
    if [ "$loc" = "null" ] || awk "BEGIN{exit !($loc > 26)}"; then problems+=("lokal zaxira eskirgan: ${loc} soat"); fi
    pending=$(jq -r '.telegram.pending // 0' <<<"$health")
    [ "$pending" -ge 10 ] && problems+=("${pending} ta Telegram xabari navbatda qolib ketgan")
  fi
fi

tg() { printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$TG_TOKEN" "$1"; }
if [ -n "${TG_TOKEN:-}" ]; then
  info=$(tg getWebhookInfo | curl -sS --max-time 20 --config - 2>&1)
  if [ "$(jq -r '.ok' <<<"$info" 2>/dev/null)" != "true" ]; then
    problems+=("Telegram API javob bermadi")
  else
    url=$(jq -r '.result.url' <<<"$info"); err=$(jq -r '.result.last_error_date // 0' <<<"$info")
    queued=$(jq -r '.result.pending_update_count // 0' <<<"$info")
    [ "$url" != "$SITE/telegram-webhook" ] && problems+=("bot webhook noto'g'ri: [$url]")
    # Telegram→VPS ba'zan bitta timeout beradi va o'zi qayta yetkazadi (pending 0) — bu shovqin.
    # Muammo: yaqinda xato bo'lgan VA hali yetkazilmagan update bor, yoki navbat o'sib ketgan.
    if [ $((now - err)) -lt 1200 ] && [ "$queued" -gt 0 ]; then
      problems+=("bot webhook xatosi, ${queued} ta xabar kutyapti: $(jq -r '.result.last_error_message' <<<"$info")")
    elif [ "$queued" -ge 20 ]; then
      problems+=("botda ${queued} ta xabar qayta ishlanmay turibdi")
    fi
  fi
fi

send() {
  [ -n "${TG_TOKEN:-}" ] || { echo "TG_TOKEN yo'q: $1"; return; }
  IFS=',' read -ra chats <<<"${ALERT_CHAT_IDS:-}"
  for c in "${chats[@]}"; do
    tg sendMessage | curl -sS -o /dev/null --max-time 20 --config - --data-urlencode "chat_id=$c" --data-urlencode "text=$1" || true
  done
}

read -r prev since last sig <<<"$(cat "$STATE" 2>/dev/null || echo ok)"
if [ ${#problems[@]} -eq 0 ]; then
  echo "OK $health"
  if [ "$prev" = "down" ]; then send "✅ FrameFlow tiklandi ($(( (now - since) / 60 )) daqiqa muammo bo'ldi)."; fi
  echo ok > "$STATE"
  exit 0
fi

text=$(printf '🔴 FrameFlow monitor:\n'; printf '• %s\n' "${problems[@]}")
cur=$(printf '%s' "${problems[*]}" | sed 's/[0-9.]\+//g' | sha1sum | cut -c1-12)
echo "$text"
if [ "$prev" != "down" ]; then since=$now; fi
if [ "$prev" != "down" ] || [ "$cur" != "$sig" ] || [ $((now - last)) -ge 7200 ]; then
  send "$text"
  last=$now
fi
echo "down $since $last $cur" > "$STATE"
