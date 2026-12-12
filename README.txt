V43 FIX — Spark: firebase deploy --only firestore:rules,hosting --project frame-flow-uz
Telegram server source retained but not configured for deployment.

V42 — Users History, role selection, and shared workspace layout.
Deploy on Spark: firebase deploy --only firestore:rules,hosting --project frame-flow-uz
History removal hides revoked identities while retaining task and attendance IDs. Blocked identities must be unblocked before removal. Artist uses existing regular-user permissions. Admin flag is retained.

V40 — standardized layout and user access management.
Deploy on Spark without Telegram Functions:
  firebase deploy --only firestore:rules,hosting --project frame-flow-uz
Blocked users cannot reapply. Unblocking sets pending; approve separately.

V39: All Team / Google pre-registration. Deploy (Spark, no bot): firebase deploy --only firestore:rules,hosting --project frame-flow-uz
Existing approval process remains. Invitations do not grant access or permit assigning tasks before approval. Existing employee records remain managed via All Team settings icon.

V34: Kalendar ekranga moslashadi; V33 bot, Firebase qoidalari va qolgan funksiyalar o‘zgarmagan. V33 allaqachon deploy qilingan bo‘lsa, faqat hosting deploy yetarli.

FRAME FLOW V33 — Firebase + Telegram

V32 ma'lumotlari saqlanadi: mavjud tasks, users, employees, attendance, interruptions, deadlines va settings collectionlari o'zgarmaydi. Task uchun ixtiyoriy approver maydoni qo'shiladi; eski tasklar uchun creator tasdiqlovchi sifatida ishlatiladi. Agar u endi faol Supervisor bo'lmasa, Admin vazifa tafsilotidan yangi tasdiqlovchi tanlashi kerak. Admin+Supervisor yangi vazifa yaratganda tanlaydi; Supervisor (Admin emas) yaratgan vazifaga o'zi tasdiqlovchi bo'ladi. Faqat belgilangan faol Supervisor tasdiqlashi/qaytarishi mumkin. Mavjud Supervisor yaratish/tahrirlash huquqlari saqlangan. Admin-only profil vazifa tafsilotidan tasdiqlovchini o'zgartiradi. Oddiy saytga kirmaydigan xodimlarda task yoki Telegram linki mavjud emas.

DEPLOY (Windows CMD):
1. https://console.firebase.google.com/project/frame-flow-uz/usage/details sahifasida Blaze tarifiga o'ting. Cloud Functions uchun to'lov akkaunti talab qilinadi. Budget alert o'rnating (alert xarajatni avtomatik to'xtatmaydi).
2. Telegram @BotFather -> /newbot -> nom -> unique username (bot bilan tugaydi). Tokenni nusxalang. Tokenni chatga, HTMLga, Gitga yoki Firestorega kiritmang.
3. ZIPni chiqarib, FrameFlow_V33 papkasida (firebase.json yonida) CMD oching.
   firebase functions:secrets:set TELEGRAM_BOT_TOKEN --project frame-flow-uz
   Prompt paydo bo'lganda tokenni kiriting.
   npm --prefix functions install
   firebase deploy --only functions,firestore:rules,hosting --project frame-flow-uz
   Firebase CLI eski bo'lsa npm install -g firebase-tools buyrug'i bilan yangilang. Node.js 22 tavsiya qilinadi. Deploy paytida Cloud Build / Eventarc / Secret Manager API va IAM ruxsatlari talab qilinishi mumkin. Xato bo'lsa tokenni ko'rsatmasdan CMD xatosini yuboring.
4. https://frame-flow-uz.web.app -> Ctrl+F5 -> Admin profili -> Telegram -> Sozlash -> Botni faollashtirish. Bu Telegram webhookni HTTPS endpointga bog'laydi. Faqat ushbu loyiha uchun yaratilgan yangi bot tokenidan foydalaning.
5. Har bir faol sayt foydalanuvchisi profili -> Telegram -> Sozlash -> Ulash -> havolani ochadi -> START bosadi -> saytda Tekshirish. Bir martalik 10 daqiqalik linkni boshqalarga bermang. Telegram akkaunti faqat bitta sayt akkauntiga ulanadi. Istalgan payt Uzish mumkin.
6. Test: A Admin+Supervisor vazifa yaratib B Leadga biriktirsin, C Supervisorni tasdiqlovchi tanlasin. B yangi vazifa xabarini oladi; B topshirsa C tasdiqlash xabarini oladi. Boshqa Supervisor tasdiqlash huquqiga ega emas. Xabarlar faqat umumiy matn va sayt havolasi. Bot yubormagan xabarlar uchun sayt vazifasi saqlanadi; Telegramga qayta avtomatik yuborish hozircha yo'q. Firebase Logs va telegramEvents (server-only) orqali yetkazish holati tekshiriladi. Eski vazifalar deploy bilan ommaviy yuborilmaydi.

TEXNIK: Node.js 22, Firebase Functions v2 us-central1, Firestore tasks trigger, Telegram webhook maxfiy header, token Secret Manager. Ulanish kodlari hash va muddat bilan serverda, mapping private. Telegram ma'lumotlari mijozga ochilmaydi. Firestore security rules tasdiqlovchi huquqini tekshiradi. Blaze xarajatlari foydalanishga bog'liq; 3 instance cheklovi mutlaq xarajat limiti emas.

TEST: HTML/JS va Functions JS sintaksisi node --check bilan; Chromium lokal simulatsiyada kalendar navigatsiyasi, Admin tasdiqlovchi tanlashi va almashtirishi, Lead topshirishi, tayinlangan Supervisor tasdiqlashi, boshqa Supervisor UI cheklovi, Telegram demo ogohlantirishi muvaffaqiyatli tekshirildi. Haqiqiy Firebase rules emulator, npm dependencies, Telegram API va production deploy ushbu muhitda sinovdan o'tkazilmagan. Bot tokeni va Firebase billing/deploy huquqi kerak. Bot ishga tushgan deb hisoblamang — 6-qadam bilan tasdiqlang.

V37: Loyiha muddatlari kalendarida sana orqali yangi muddat qo‘shiladi; pastda tanlangan oy bo‘yicha jami muddatlar soni ko‘rinadi. Deploy: firebase deploy --only hosting --project frame-flow-uz


V38: Shared monthly calendar layout; hosting-only deployment.

V43: Attendance compact cells; All Tasks / My Tasks newest first; date filter by creation date (Tashkent) or deadline. Hosting-only deploy; no rules change.
