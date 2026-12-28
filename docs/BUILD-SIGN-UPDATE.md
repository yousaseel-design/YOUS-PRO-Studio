# البناء والتغليف والتوقيع والتحديث — YOUS-PRO Studio 6.0.1

> **الحالة الحالية: الحزم غير موقّعة (UNSIGNED).** لم تُؤكَّد بعد منصة
> الإصدار ولا شهادة توقيع ولا خادم تحديث، فلا توجد شهادة مخترعة ولا
> خادم افتراضي. أسماء الملفات الناتجة تحمل لاحقة `-unsigned` صراحة،
> وستظهر تحذيرات SmartScreen على Windows وGatekeeper على macOS عند
> تشغيلها — هذا متوقع لحزمة غير موقّعة، لا عطل فيها.

## نظرة عامة

- أداة التغليف: **electron-builder 26** (devDependency)، وإعدادها في
  حقل `build` داخل `package.json`.
- نقطة الدخول الموحّدة: `scripts/dist.mjs` — يفحص الأيقونة والتراخيص
  وffmpeg المضمّن (`scripts/prepare-packaging.mjs`) ثم يشغّل
  electron-builder، ويحقن إعدادات التوقيع/التوثيق/التحديث من متغيرات
  البيئة فقط إن وُجدت.
- `appId`: ‏`com.youspro.studio` · `productName`: ‏`YOUS-PRO Studio`
  (قابلان للتغيير قبل أول إصدار موقّع؛ تغيير appId بعد النشر يكسر
  التحديث التلقائي وارتباط الملفات).
- ارتباط ملفات `.youspro` معرّف في `fileAssociations`
  (MIME: ‏`application/x-youspro-project`) فيسجّله المثبّت على
  Windows/macOS/Linux.
- لا تبعيات npm وقت تشغيل؛ الحزمة تحمل `dist/**` داخل `app.asar`،
  والأشكال (137 PNG) والخطوط (Cairo/Tajawal/Amiri + تراخيص OFL) في
  موضعين: داخل asar عبر `dist/web/assets` (للمعارض)، ونسخة ملفات
  حقيقية في `resources/assets/` عبر `extraResources` (لعمليات main
  وffmpeg التي تحتاج مسارات حقيقية لا تقرأ asar). يرافقها
  `resources/THIRD-PARTY-LICENSES.md` و`resources/SBOM.json`.

## أوامر البناء

```bash
npm install            # مرة واحدة
npm run dist:linux     # AppImage + tar.gz (x64) -> release/
npm run dist:win       # مثبّت NSIS (x64) -> release/ (يتطلب الثنائيات جاهزة)
npm run build:win:release # مسار إصدار Windows الكامل من PowerShell
npm run verify:win-package # فحص حزمة Windows بعد التغليف
npm run dist:mac       # dmg + zip (x64 + arm64) -> release/  [على macOS فقط]
npm run pack:dir       # مجلد تطبيق غير مضغوط للفحص السريع
npm run icon           # إعادة توليد الأيقونة برمجياً (build/icon.*)
npm run sbom           # إعادة توليد SBOM وقائمة التراخيص
```

### مسار إصدار Windows الكامل (المرحلة الثانية)

المسار المعتمد لبناء مثبت Windows x64 هو سكربت واحد يوقف عند أول فشل:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-windows.ps1
```

أو من npm على Windows:

```powershell
npm run build:win:release
```

المتطلبات: Node.js ‏20 أو أحدث، Python ‏3، Git، CMake، وVisual Studio
2022 مع عبء **Desktop development with C++** لمعمارية x64. يحتاج
التشغيل الأول اتصالاً بالشبكة لتنزيل تبعيات npm المقفلة، ومصدر
whisper.cpp، وأرشيف FFmpeg المثبت البصمة.

ينفذ السكربت بالترتيب: `npm ci`، تقرير `npm audit` ظاهراً،
`npm run typecheck`، `npm test`، بناء المحرك الأصلي Release، CTest
Release، اختبار بروتوكول المحرك مع denoise، نسخ
`yous-engine.exe` إلى `native/bin/win32-x64/`، بناء
`whisper-cli.exe`، جلب FFmpeg windows-x64، ثم `npm run dist:win` مع
`YOUS_REQUIRE_FFMPEG=1` و`YOUS_REQUIRE_NATIVE=1` و
`YOUS_REQUIRE_WHISPER=1`، وأخيراً
`scripts/verify-windows-package.mjs`.

فحص ما بعد التغليف يتحقق من وجود المثبت وكتابة `SHA256SUMS.txt`،
ومن `win-unpacked/resources` بما فيه `app.asar` والمحرك وWhisper
وFFmpeg/ffprobe وSBOM والتراخيص والأشكال الـ137، ويرفض تسرب ثنائيات
Linux/macOS أو علامات غياب المحرك. على Windows يشغّل أيضاً الثنائيات
المضمّنة فعلياً: إصدار `yous-engine info`، وقياس denoise، و
`ffmpeg -version`، و`ffprobe -version`، و`whisper-cli --version`.

بديل CI جاهز في `.github/workflows/windows-build.yml`: يعمل يدوياً من
GitHub Actions أو عند دفع وسم `v*`، على `windows-2022` مع Node ‏20
وPython ‏3.12، ويشغّل السكربت نفسه ثم يرفع المثبت و
`SHA256SUMS.txt` كartifact. يجب أن يكون جذر المشروع هو جذر المستودع
حتى يظهر workflow. التوقيع اختياري من أسرار المستودع `CSC_LINK` و
`CSC_KEY_PASSWORD`؛ غيابهما ينتج حزمة `-unsigned` صريحة.

حتى ينجح هذا المسار فعلياً على Windows أو CI ويُثبّت الناتج ويُختبر
يدوياً (فتح/حفظ مشروع، استيراد، تصدير denoise وsharpen، تفريغ،
وارتباط `.youspro`)، لا يوصف الناتج بأنه إصدار Windows نهائي مختبر.

مجلد الإخراج الافتراضي `release/` (يُفضَّل إضافته إلى `.gitignore`
مع `vendor/`). لتجربة في مجلد آخر:
`node scripts/dist.mjs linux -- -c.directories.output=/path/to/out`
(انتبه: `/tmp` الصغير لا يكفي؛ التطبيق غير المضغوط ~280MB).

### متطلبات كل منصة

| المنصة | يُبنى على | ملاحظات |
|---|---|---|
| Linux AppImage/tar.gz | Linux x64 | يعمل هنا فعلياً ومختبَر (انظر تقرير المرحلة 6). |
| Linux deb | Linux x64 | الإعداد جاهز لكن البناء يتوقف حتى تُضبط قيم حقيقية من صاحب المشروع: `build.linux.maintainer` بصيغة `الاسم <email>` و`homepage` في `package.json` (يطلبهما fpm). لم تُخترع قيم وهمية. بعد ضبطهما: `node scripts/dist.mjs linux -- --linux deb`. |
| Windows NSIS | Windows أو CI ويندوز فقط | **جُرّب في 5.3 وثبت أنه لا يعمل من Linux هنا**: makensis نفسه يعمل وينتج المثبّت، لكن electron-builder يشغّل المثبّت تحت wine لاستخراج الـuninstaller؛ wine المدمج معطوب، وwine Kron4ek 11.0 المحمول لا يشغّل PE ‏32-بت (NSIS ملف PE32) في هذه البيئة — 3 محاولات فاشلة. **المسلَّم لـWindows في 5.3 هو Portable zip** (`--win zip:x64`، بلا wine). NSIS يُبنى على Windows بـ`npm run dist:win` دون تغيير. |
| Windows Portable zip | Linux (هذا البناء) | ✅ بُني واختُبر بنيوياً في 5.3: PE32+ x86-64، 137 شكلاً، FFmpeg windows-x64 فقط. لم يُختبَر تشغيلياً على Windows فعلي. |
| macOS zip | Linux (هذا البناء) | ✅ بُني في 5.3: x64 وarm64، Mach-O صحيح، FFmpeg macos الصحيح فقط لكل معمارية، 137 شكلاً. غير موقّع/غير موثّق — Gatekeeper سيمنع الفتح بالنقر المزدوج؛ الحل `xattr -d com.apple.quarantine` أو «فتح» من قائمة السياق. لم يُختبَر تشغيلياً على macOS فعلي. |
| macOS dmg | macOS فقط | ❌ مستحيل من Linux: يحتاج `sips` ثم `hdiutil` من macOS (فشل `sips ENOENT`). يُبنى على macOS بـ`npm run dist:mac`. |

## ffmpeg المضمّن

- الثنائيات تُجلب منفصلة بـ`scripts/fetch-ffmpeg.mjs` إلى
  `vendor/ffmpeg/<target>/` (مثال: `vendor/ffmpeg/linux-x64/ffmpeg`،
  `vendor/ffmpeg/windows-x64/ffmpeg.exe`، ومعها `ffprobe`).
- لكل منصة `extraResources` خاص بها في `package.json` ينسخ مجلد
  الهدف الصحيح فقط إلى `resources/ffmpeg/<target>/` داخل الحزمة،
  فيكون المسار وقت التشغيل:
  `path.join(process.resourcesPath, 'ffmpeg', '<target>', 'ffmpeg')`
  (نقطة ربط main: تفضيل المضمّن ثم الرجوع إلى PATH).
- **غياب الثنائيات لا يفشل بناء التطوير**: يضع
  `prepare-packaging.mjs` ملف علامة `README-FFMPEG-MISSING.txt`
  ويحذّر بصوت عالٍ، والحزمة الناتجة تعتمد على ffmpeg من PATH.
- **بناء الإصدار يجب أن يفشل عند غيابها**:
  `YOUS_REQUIRE_FFMPEG=1 npm run dist:linux` (وكذلك win/mac).

## المحرك الأصلي وWhisper المضمّنان

- عند اختيار هدف في `scripts/dist.mjs` يمرَّر `YOUS_PACK_TARGET`
  إلى `scripts/prepare-packaging.mjs`، فيفحص الثنائي الفعلي لا مجرد
  وجود مجلد placeholder:
  - Windows x64: ‏`native/bin/win32-x64/yous-engine.exe` و
    `vendor/whisper/win32-x64/whisper-cli.exe`.
  - Linux x64: ‏`native/bin/linux-x64/yous-engine` و
    `vendor/whisper/linux-x64/whisper-cli`.
  - macOS: ثنائيا `darwin-x64` و`darwin-arm64` للمحرك وWhisper.
- بناء التطوير يحذّر ويكمل مع علامة غياب واضحة لWhisper عند الحاجة.
- بناء الإصدار يجب أن يضبط:
  `YOUS_REQUIRE_NATIVE=1` و`YOUS_REQUIRE_WHISPER=1` مع
  `YOUS_REQUIRE_FFMPEG=1`، فيفشل قبل electron-builder إذا غاب أي
  ثنائي مطلوب بدل شحن حزمة ناقصة بصمت.
- `extraResources` لكل منصة ينسخ ثنائيات الهدف فقط إلى
  `resources/native/<platform-arch>/` و`resources/whisper/<platform-arch>/`
  و`resources/ffmpeg/<target>/`؛ لا تُشحن ثنائيات منصات أخرى داخل
  حزمة Windows.
- المحرك الأصلي يُبنى بـCMake على نظام الهدف، وWhisper يُبنى
  بـ`scripts/build-whisper.mjs` على نظام الهدف؛ لا يُدّعى بناء
  Windows حتى يُنتج الثنائيان ويُختبر المثبت على Windows فعلي.

## التوقيع والتوثيق (متغيرات بيئة فقط)

لا شهادات في المستودع ولا قيم افتراضية. عند غياب المتغيرات تُبنى
حزمة غير موقّعة موسومة `-unsigned`؛ وعند حضورها تُحذف اللاحقة
تلقائياً من أسماء الملفات.

### Windows (وmacOS عبر الشهادة نفسها)

```bash
export CSC_LINK=/path/to/certificate.pfx   # أو رابط https أو محتوى base64
export CSC_KEY_PASSWORD='...'              # كلمة سر الشهادة
npm run dist:win
```

### macOS: توقيع + توثيق Apple

يلزم حساب Apple Developer وشهادة Developer ID في سلسلة المفاتيح
(أو عبر `CSC_LINK`/`CSC_KEY_PASSWORD` بصيغة `.p12`)، ثم:

```bash
export APPLE_ID='you@example.com'
export APPLE_APP_SPECIFIC_PASSWORD='xxxx-xxxx-xxxx-xxxx'  # كلمة سر خاصة بالتطبيق
export APPLE_TEAM_ID='XXXXXXXXXX'
npm run dist:mac
```

عند حضور الثلاثة يفعّل `scripts/dist.mjs` ‏`-c.mac.notarize=true`.
الإعداد الأساسي جاهز في `package.json`: ‏`hardenedRuntime: true`،
و`build/entitlements.mac.plist` (JIT لـV8 + إذن ميكروفون للتسجيل
الصوتي)، ووصف استخدام الميكروفون في `extendInfo`. بلا هذه
المتغيرات تبقى `notarize: false` والحزمة غير موثّقة.

## التحديث التلقائي

- **لا خادم تحديث افتراضي، والتحديث غير مفعّل في التطبيق حالياً.**
- عند توفر خادم ملفات ثابت (HTTPS) تُضبط قاعدته بمتغير واحد:

```bash
export YOUS_UPDATE_URL='https://updates.example.com/yous-pro-studio/'
npm run dist:win   # أو linux/mac
```

  عندها يحقن `scripts/dist.mjs` إعداد generic provider
  (`-c.publish.provider=generic -c.publish.url=...`) فيولّد
  electron-builder ملفات بيانات التحديث (`latest.yml` /
  `latest-linux.yml` / `latest-mac.yml` + blockmap) بجانب الحزم.
  لا يُرفع شيء تلقائياً (`--publish never` دائماً)؛ النشر خطوة يدوية
  منفصلة: ارفع الحزمة وملف `latest*.yml` إلى نفس المسار على الخادم.
- بلا `YOUS_UPDATE_URL` لا تحمل الحزمة أي بيانات تحديث.
- **ما ينقص لتفعيله فعلياً داخل التطبيق** (غير منجز، لا يُدّعى عمله):
  إضافة `electron-updater` كتبعية تشغيل، وكود فحص/تنزيل/تثبيت في
  main مع واجهة موافقة، وخادم فعلي، واختبار دورة تحديث كاملة
  بحزم موقّعة (التحديث على Windows/macOS يتطلب توقيعاً سليماً عملياً).

## فتح مشروع `.youspro` من سطر الأوامر / ارتباط الملفات

التغليف يسجّل الارتباط، ونظام التشغيل يمرّر مسار الملف إلى التطبيق
عند النقر المزدوج. نقطة الربط في `src/main/main.ts` (تُدمج مع بقية
المرحلة 6، ليست في مسار التغليف):

1. استخراج المسار: أول وسيط في `process.argv` ينتهي بـ`.youspro`
   (في الحزمة: `argv[1..]`؛ في التطوير `argv[2..]` بعد مسار التطبيق)،
   مع التحقق أنه ملف موجود فعلاً قبل أي فتح.
2. macOS: حدث `app.on('open-file', ...)` (قد يصل قبل `ready` — يُحفظ
   المسار ويُفتح بعد إنشاء النافذة).
3. نسخة ثانية أثناء التشغيل: `app.requestSingleInstanceLock()` +
   حدث `second-instance` يحمل argv النسخة الجديدة؛ يُفتح المشروع في
   النافذة الحالية بدل إطلاق نسخة ثانية.
4. الفتح نفسه عبر المسار القائم `loadProjectFromFile` وإرساله إلى
   المعارض بنفس عقد فتح المشروع الحالي، مع احترام حالة «مشروع غير
   محفوظ» قبل الاستبدال.

## الأيقونة

مولّدة برمجياً بالكامل بـ`scripts/generate-icon.mjs` (رسم SDF في
Node خالص، بلا أصول خارجية وبلا مكتبات صور): إطار فيلم بتدرّج
بنفسجي→سماوي، ثقوب شريط فيلم، ومثلث تشغيل أبيض.
النواتج في `build/`: ‏`icon.png` ‏(1024×1024)، و`icon.ico`
(7 مقاسات PNG مضمّنة)، و`icon.icns` ‏(ic07–ic14)، ومجموعة
`icons/<n>x<n>.png` للينكس. electron-builder يستطيع توليد
ICO/ICNS من PNG وحده أيضاً؛ الملفات الجاهزة تجعل البناء قابلاً
للتكرار دون أدوات إضافية.

## التراخيص وSBOM

- `npm run sbom` يولّد `docs/SBOM.json` (قائمة مكوّنات بصيغة
  CycloneDX مبسطة مع بصمات integrity من `package-lock.json`) و
  `docs/THIRD-PARTY-LICENSES.md`، ويُشحنان داخل الحزمة.
- كل تبعيات npm هي devDependencies؛ المشحون فعلياً: Electron (MIT،
  وإشعارات Chromium داخل الحزمة)، خطوط OFL، أشكال صاحب المشروع،
  وffmpeg المضمّن عند جلبه (ترخيصه بحسب بنائه — يُراجَع قبل التوزيع).

## تدقيق التبعيات (npm audit)

- شُغّل `npm audit` في بيئة تطوير سابقة فرفضه سجل الحزم
  (`403 Forbidden ... policy_denied` على نقطة
  `/-/npm/v1/security/audits/quick`) — قيد بيئي في السجل، لا نتيجة
  «نظيف». مسار Windows في `scripts/build-windows.ps1` يعيد تشغيله
  ويعرض نتيجته قبل التغليف؛ أي نتائج يجب مراجعتها قبل النشر، ولا
  تُخفى خلف نجاح البناء.
- بديل جزئي موثّق: `npm outdated` بلا أي تبعية مباشرة قديمة
  (Electron وelectron-builder وTypeScript و@types/node كلها بأحدث
  إصداراتها وقت الفحص)، وكل التبعيات devDependencies فلا كود npm
  وقت تشغيل داخل الحزمة عدا Electron نفسه.
- لا ترقيات كاسرة عشوائية: أي إصلاح audit مستقبلي يكون بترقية
  موجّهة وإعادة اختبار، لا `npm audit fix --force` أعمى.


## تحديث 5.3.0 — ما بُني فعلياً من Linux (2026-12-22)

- Linux: AppImage + tar.gz ✅ (تشغيل فعلي Xvfb + goldens + تصدير).
- Windows: Portable zip ✅ بنيوياً (NSIS ❌ من Linux — انظر الجدول؛
  سكربت اختبار جاهز `scripts/cross-platform-check.mjs` يُشغَّل على
  Windows بعد الفك).
- macOS: zip x64 + arm64 ✅ بنيوياً (dmg ❌ من Linux؛ التوقيع/
  التوثيق ❌ من Linux).
- FFmpeg لكل منصة مثبت البصمة وموجود في حزمته الصحيحة فقط
  (إصلاح خطر 5.2: `extraResources` لكل منصة + فحص هدف المنصة في
  `prepare-packaging.mjs`). macOS على FFmpeg 9.1 (Riedl) مقابل
  8.1 (BtbN) لـLinux/Windows — انحراف موثّق في المانيفست.
- كل الحزم غير موقعة (لا شهادات) وبلا خادم تحديث.
