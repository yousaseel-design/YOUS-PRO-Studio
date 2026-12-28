# تقرير المرحلة الثانية — مسار بناء Windows لـYOUS-PRO Studio 6.0.1

التاريخ: 2026-12-28
الأساس: حزمة مصدر المرحلة الأولى
`YOUS-PRO-Studio-6.0.1-Phase1-Source.zip`
(SHA-256: `0871453a0ddd74e4303c226bc1541967bf56b8616e8e883a36dc7b97ddb71214`).

## الخلاصة الصريحة

هذه المرحلة تجهز **مسار بناء Windows x64 كاملاً وقابلاً للتشغيل**
محلياً وعبر GitHub Actions، مع فحص ما بعد التغليف. هي ليست مثبت
Windows مبنياً هنا: بيئة الفحص الحالية Linux، ولا يوجد فيها PowerShell
أو Visual Studio/MSVC أو npm، فلم يُبنَ `yous-engine.exe` أو
`whisper-cli.exe` أو مثبت NSIS، ولم يُختبر التطبيق تشغيلياً على
Windows في هذه المرحلة.

## ما أُضيف أو عُدّل

### مسار البناء المحلي

- `scripts/build-windows.ps1`: مسار fail-fast واحد على Windows:
  فحص Node ‏20+ وnpm وCMake وGit وPython، ثم `npm ci`، تقرير
  `npm audit` ظاهر، `npm run typecheck`، `npm test`، بناء المحرك
  الأصلي Release، CTest Release، اختبار بروتوكول المحرك مع denoise،
  نسخ `yous-engine.exe` إلى `native/bin/win32-x64/`، بناء Whisper،
  جلب FFmpeg windows-x64 المثبت البصمة، تغليف NSIS مع
  `YOUS_REQUIRE_FFMPEG=1` و`YOUS_REQUIRE_NATIVE=1` و
  `YOUS_REQUIRE_WHISPER=1`، ثم فحص الحزمة وطباعة SHA-256 وقائمة
  قبول يدوي.
- مفاتيح `-SkipInstall` و`-SkipTests` و`-SkipWhisper` و`-SkipFFmpeg`
  تتخطى إعادة العمل فقط؛ لا تلغي اشتراط وجود الثنائيات عند التغليف.
- `package.json`: أُضيف `build:win:release` و`verify:win-package`.
  وصُحح `build:native` ليختار `--config Release` و`test:native`
  ليختار `-C Release`، لأن مولد Visual Studio متعدد الإعدادات وكان
  يمكن أن يبني/يختبر Debug افتراضياً.

### مسار CI

- `.github/workflows/windows-build.yml`: تشغيل يدوي أو عند وسم `v*`،
  على `windows-2022`، Node ‏20 مع cache npm، Python ‏3.12، متغيرات
  اشتراط الثنائيات الثلاثة، تشغيل سكربت PowerShell نفسه، ورفع
  `release/*.exe` و`release/SHA256SUMS.txt` كartifact لمدة 14 يوماً.
- التوقيع اختياري من أسرار `CSC_LINK` و`CSC_KEY_PASSWORD`. غيابهما
  يبقي لاحقة `-unsigned` ولا يخترع شهادة.
- يجب أن يكون جذر المشروع هو جذر مستودع GitHub حتى يظهر workflow.

### فحص ما بعد التغليف

- `scripts/verify-windows-package.mjs`: يفحص وجود مثبت 6.0.1 win x64
  غير فارغ، يكتب `SHA256SUMS.txt`، ويتحقق من
  `win-unpacked/resources` بما فيه `app.asar`،
  `native/win32-x64/yous-engine.exe`،
  `whisper/win32-x64/whisper-cli.exe`،
  `ffmpeg/windows-x64/ffmpeg.exe` و`ffprobe.exe`، SBOM بإصدار الحزمة،
  التراخيص، والأشكال الـ137.
- يرفض تسرب مجلدات Linux/macOS للمحرك وWhisper وFFmpeg، ويرفض علامات
  غياب FFmpeg/Whisper داخل حزمة إصدار.
- على Windows يشغّل الثنائيات المضمّنة فعلياً: `yous-engine info`
  وقياس denoise و`ffmpeg -version` و`ffprobe -version` و
  `whisper-cli --version`. على غير Windows يتخطى التنفيذ صراحة ويبقي
  الفحص البنيوي.

### موارد المنصة الهدف فقط

- أزيلت من `build.extraResources` العامة إدخالات `vendor/whisper`
  و`native/bin` التي كانت ستنسخ كل المنصات إلى كل حزمة.
- صارت FFmpeg والمحرك وWhisper إدخالات per-platform في Linux وWindows
  وmacOS، بمسارات تشغيل مطابقة لبحث التطبيق:
  `resources/ffmpeg/<target>/` و`resources/native/<platform-arch>/`
  و`resources/whisper/<platform-arch>/`.
- `scripts/prepare-packaging.mjs` ينشئ مجلدات مصادر الهدف اللازمة
  حتى لا يفشل electron-builder في بناء تطوير ناقص، ويضع علامات غياب
  داخل مجلد الهدف، مع بقاء فشل الإصدار إلزامياً عند ضبط متغيرات
  `YOUS_REQUIRE_*=1`.
- أزيل `win.signExecutable: false` حتى لا يعارض توقيعاً حقيقياً عند
  توفر `CSC_LINK`؛ بلا شهادة تبقى الحزمة غير موقعة وموسومة.
- `.gitignore` صار يستبعد بناء native وblockmap و`.env` وشهادات
  `.pfx`/`.p12`.

### اختبارات ووثائق

- `tests/phase6-packaging.test.ts`: يتحقق من سكربتات Windows، اختيار
  Release، موارد المنصة الهدف فقط وغياب الموارد العامة لكل المنصات،
  ووجود workflow وسكربتي البناء والفحص ومحتواهما الأساسي، وذكرها في
  وثيقة البناء.
- حدّثت `README.md` و`RELEASE-NOTES.md` و`PATCH-6.0.1-WORKLOG.md`
  و`docs/BUILD-SIGN-UPDATE.md` بمسار Windows ومتطلباته وحدوده.

## التحقق المنفذ فعلياً في هذه البيئة

| الفحص | النتيجة |
|---|---|
| `node --check scripts/verify-windows-package.mjs` | ناجح |
| `node --check scripts/prepare-packaging.mjs` | ناجح |
| تحليل YAML لworkflow | ناجح: `windows-2022`، تشغيل يدوي/وسم `v*`، 6 خطوات، متغيرات الاشتراط الثلاثة |
| فحص `package.json` | ناجح: الإصدار 6.0.1، سكربتا Windows، Release في native، موارد هدف فقط، لا `signExecutable:false` |
| فحص بنيوي وهمي لحزمة Windows | ناجح 12/12، مع تخطي تنفيذ الثنائيات لأن المضيف Linux |
| إدخال مجلد Linux وهمي داخل موارد Windows | فشل متوقع في فحص تسرب المنصات |
| إدخال علامة غياب Whisper وهمية | فشل متوقع في فحص علامات الغياب |
| `prepare-packaging` لهدف win بثنائيات وهمية كاملة واشتراطات إلزامية | ناجح |
| حذف Whisper الوهمي مع `YOUS_REQUIRE_WHISPER=1` | فشل متوقع قبل التغليف |
| `prepare-packaging` لوضع `dir` على مضيف Linux ناقص | ناجح مع تحذيرات وعلامات غياب ومجلدات مضيف |
| فحص ثابت لسكربت PowerShell | الخطوات الأساسية موجودة والأقواس متوازنة؛ لم يُنفذ لعدم وجود PowerShell هنا |

لم تُشغّل هنا مجموعة `npm test` أو typecheck الكاملة لأن npm
و`node_modules` غير متوفرين في بيئة الفحص، ولم يُشغّل بناء Windows.
هذه الخطوات جزء إلزامي من مسار PowerShell/CI نفسه.

## الخطوة التالية المطلوبة للإغلاق الفعلي

اختر أحد المسارين:

1. **GitHub Actions**: ارفع محتويات جذر المشروع إلى مستودع GitHub،
   ثم Actions ← **Windows build (6.0.1)** ← Run workflow. عند النجاح
   نزّل artifact المثبت و`SHA256SUMS.txt`.
2. **جهاز Windows**: ثبّت Node ‏20+ وPython ‏3 وGit وCMake وVisual
   Studio 2022 مع Desktop development with C++، ثم شغّل
   `npm run build:win:release`.

بعد إنتاج المثبت، القبول اليدوي الإلزامي على Windows:

- تثبيت NSIS وتشغيل التطبيق.
- إنشاء/فتح مشروع، استيراد وسائط، حفظ، إغلاق، إعادة فتح.
- تصدير مرة مع denoise ومرة مع sharpen والتحقق من الناتج.
- تفريغ محلي بنموذج Whisper منزّل.
- التأكد أن النقر المزدوج على `.youspro` يفتح المشروع.
- تسجيل اسم المثبت وحجمه وSHA-256، وهل هو موقّع أم `-unsigned`،
  وأي تحذير SmartScreen.

حتى تكتمل هذه الخطوات، الوصف الدقيق هو: **مسار بناء Windows مجهز
ومفحوص بنيوياً، لا إصدار Windows نهائي مختبر**. CUDA وVulkan وMetal
ما تزال scaffolds غير منفذة كما في المرحلة الأولى.
