# FrameFlow
Studio Production Management System — vazifalar, tasdiqlash, kalendar, loyiha muddatlari, davomat.

Jonli: https://frameflow.dtwin.uz · Telegram bot + Mini App.

## Tuzilma (Firebase'siz)

| Qism | Fayl | Vazifasi |
|---|---|---|
| Sayt | `public/index.html` | Butun UI (bitta fayl) |
| Brauzer SDK | `public/sdk/*.js` | Firebase API'si o'rnida: `store.js` (hujjat/so'rov/tranzaksiya/jonli), `auth.js` (Google + Telegram Mini App kirishi), `functions.js` |
| Server | `server/src/index.js`, `app.js` | Node 24, tashqi paketsiz: API, SSE jonli yangilanish, statik fayllar |
| Ruxsatlar | `server/src/rules.js` | Eski `firestore.rules` ning aniq nusxasi — har o'qish/yozish shu yerdan o'tadi |
| Baza | `server/src/store.js` | SQLite (`/data/frameflow.db`), kunlik zaxira `/data/backups/` |
| Telegram | `server/src/telegram.js` | Vazifa biriktirilsa → Lead'ga, topshirilsa (galochka) → tasdiqlovchi Supervisor'ga xabar; "Saytga kirish" tugmasi Mini App'ni ochadi |

## Lokal ishga tushirish

```bash
npm test                      # server testlari
GOOGLE_CLIENT_ID=... npm run dev   # http://localhost:8080, DEV_LOGIN=1: POST /api/auth/dev {email}
```

## Deploy (dtwin VPS)

- `main`ga merge → GitHub Actions: test → Docker image → `docker save | ssh` → VPS `/opt/frameflow/remote-deploy.sh` (sog'liq tekshiruvi, xato bo'lsa avvalgi versiyaga qaytadi).
- Sozlamalar `/opt/frameflow/.env` (repo'da emas): `GOOGLE_CLIENT_ID`, `PUBLIC_ORIGIN`, `ADMIN_EMAILS` (vergul bilan; birinchi Admin'lar), `TELEGRAM_BOT_TOKEN`, `BACKUP_DAYS`.
- Telegram webhook va bot menyusidagi Mini App tugmasi server ishga tushganda o'zi sozlanadi.
- Mini App'da kirish: foydalanuvchi avval brauzerda Google bilan kirib, Profil → Telegram → Ulash qiladi; keyin bot ichida Google'siz ochiladi.

## Eski Firebase ma'lumotlarini ko'chirish

Eski saytda Admin: Sozlamalar → Data backup → JSON fayl. Keyin VPS'da:

```bash
docker exec -i frameflow node server/import.js - < FrameFlow_backup_....json && docker restart frameflow
```

Foydalanuvchilar o'sha Google email bilan kirganda eski akkauntiga (vazifalar, davomat) ulanadi.
