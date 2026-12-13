# FrameFlow
Studio Production Management System

## Deploy (dtwin VPS)

- Jonli: https://frameflow.dtwin.uz
- `main`ga merge → GitHub Actions (`.github/workflows/ci.yml`): tekshiruv → Docker image (Caddy + `public/`) → `docker save | ssh` → VPS `/opt/frameflow/remote-deploy.sh` (sog'liq tekshiruvi, xato bo'lsa avvalgi versiyaga qaytadi).
- Ma'lumotlar o'zgarmagan holda Firebase'da (`frame-flow-uz`). Google login ishlashi uchun Firebase Console → Authentication → Settings → Authorized domains ga `frameflow.dtwin.uz` qo'shilishi kerak.
- Firebase Hosting workflow'lari (`firebase-*.yml`) faqat qo'lda ishga tushadi va o'z holicha qoldi.
