# البناء والتشغيل — 5.7.0

المتطلبات: Node.js 20 أو أحدث واتصال بالإنترنت لأول تثبيت.

| النظام | تشغيل من المصدر | بناء حزمة التثبيت |
|---|---|---|
| Windows 10/11 | `run-windows.bat` | `npm run dist:win` (مثبّت NSIS) |
| macOS | `./run-macos.command` | `npm run dist:mac` (dmg يحتاج جهاز macOS) |
| Linux | `./run-linux.sh` | `npm run dist:linux` (AppImage و tar.gz) |

قبل الحزمة: `npm install` ثم `node scripts/fetch-ffmpeg.mjs` ثم `npm test`.
التوقيع والتوثيق: `docs/BUILD-SIGN-UPDATE.md`.

تنبيه: سكربتات التشغيل الثلاثة جديدة ولم تُشغَّل على أي نظام، ولم تُبنَ أي حزمة تثبيت لـ5.7.0.

نسخة المتصفح (معاينة الواجهة فقط): `trial/YOUS-PRO-Studio-5.7-Trial-index.html`.
