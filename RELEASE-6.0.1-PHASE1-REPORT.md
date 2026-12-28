# YOUS-PRO Studio 6.0.1 — تقرير المرحلة الأولى

التاريخ: 2026-12-28

## نطاق المرحلة

بدأت هذه المرحلة من الحزمة الحالية كما هي، دون حذف أي ميزة، وهدفها
إغلاق ما يمكن إغلاقه في المصدر قبل بناء Windows: سلسلة denoise،
هوية الإصدار، اختبارات denoise، وفحوص التغليف للثنائيات المطلوبة.
ليست هذه المرحلة مثبت Windows نهائياً، ولا تدّعي تنفيذ GPU حقيقي.

## ما تم

### denoise

- اكتملت سلسلة الأنواع في TypeScript: خريطة مهام التصدير في
  `src/main/main.ts` صارت `sharpen | denoise` بدل `sharpen | blur`،
  و`NativeEngine60.processFrame` صارت تقبل `denoise` صراحة.
- قياس `bench` في المحرك الأصلي صار ينفذ `yous::denoise` فعلياً عند
  اختيار `denoise` بدل السقوط في فرع `blend`، مع تصحيح قائمة
  العمليات في رسالة الخطأ وUsage، واختيار مخزن الإخراج الصحيح
  لحساب checksum.
- أضيفت تغطية denoise إلى اختبار بروتوكول المحرك
  (`native/tests/test_protocol.py`): إطار صاخب، تغير البكسلات، حفظ
  alpha، وbench denoise.
- أضيفت تغطية إلى اختبار تكامل TypeScript
  (`tests/engine60-integration.test.ts`): تحليل IPC لقيمة denoise،
  معالجة إطار حقيقية عبر العميل عند وجود الثنائي، حفظ alpha، وbench.

### هوية الإصدار 6.0.1

- أضيف ثابت `APP_VERSION = '6.0.1'` في `src/core/model.ts` ليكون
  مصدر إصدار TypeScript، واستخدمته بيانات `.youspro` الافتراضية،
  عنوان نافذة Electron، نص مشروع العينة، وUser-Agent تنزيل نموذج
  التفريغ.
- حدّثت هوية الحزمة في `package.json` و`package-lock.json`، واجهة
  البداية والشريط العلوي، وصف Linux، سلسلة إصدار المحرك الأصلي،
  README، ملاحظات الإصدار، دليل المستخدم، ووثيقة البناء.
- أعيد توليد `docs/SBOM.json` و`docs/THIRD-PARTY-LICENSES.md`
  بسكربت المشروع، فصار إصدار المكون 6.0.1 مع الحفاظ على بصمة
  whisper-cli Linux المسجلة عند غياب الثنائي محلياً.
- تقارير الإصدارات السابقة وملفات trial التاريخية لم تُعَد كتابتها؛
  نسخة trial الحالية ما تزال 6.0 ولم يُعَد توليدها في هذه المرحلة.
- في ZIP التسليم ضُبطت صلاحية التنفيذ لثنائي Linux
  `native/bin/linux-x64/yous-engine` وسكربتي `run-linux.sh` و
  `run-macos.command`، لأنها كانت `100644` في الحزمة الواردة.

### فحوص التغليف

- صار `scripts/dist.mjs` يمرر `YOUS_PACK_TARGET` فعلياً إلى
  `scripts/prepare-packaging.mjs` قبل electron-builder.
- صار فحص ما قبل التغليف يتحقق من الثنائي الفعلي غير الفارغ
  للمحرك الأصلي وWhisper بحسب الهدف:
  Windows ‏`win32-x64`، Linux ‏`linux-x64`، وmacOS ‏`darwin-x64`
  و`darwin-arm64`.
- بناء التطوير يحذّر ويكمل مع علامة غياب واضحة لWhisper، أما بناء
  الإصدار فيفشل قبل التغليف عند ضبط `YOUS_REQUIRE_NATIVE=1` أو
  `YOUS_REQUIRE_WHISPER=1` وغياب الثنائي المطلوب، إلى جانب
  `YOUS_REQUIRE_FFMPEG=1` الموجود أصلاً.
- صحّح اختيار امتداد `.exe` لFFmpeg ليعتمد على هدف البناء لا نظام
  الجهاز الذي يشغّل السكربت.

## التحقق الذي تم فعلاً في بيئة الفحص

بيئة الفحص فيها Node ‏16.20.2 وPython ‏3.9.25، ولا تحتوي npm أو
TypeScript أو CMake أو مترجم C++. المشروع نفسه يتطلب Node ‏20 أو
أحدث للتطوير، لذلك النتائج التالية محدودة بما أمكن تشغيله هنا ولا
تستبدل اختبارات المشروع الكاملة.

| الفحص | النتيجة |
|---|---|
| `node --check` لسكربتات `prepare-packaging.mjs` و`dist.mjs` و`sbom.mjs` | نجح |
| توليد SBOM بسكربت المشروع | نجح: 309 مكونات، إصدار المكون 6.0.1، وبصمة Whisper المسجلة محفوظة |
| فحص اتساق الإصدار في package/lock/model/CMake/device/index/README | كله 6.0.1 |
| فحص سلسلة denoise الثابت في main/nativeEngine/native/tests | موجودة ومتسقة |
| فحص تغليف Windows بثنائيات مؤقتة | غياب المحرك مع `YOUS_REQUIRE_NATIVE=1` فشل كما يجب، غياب Whisper مع `YOUS_REQUIRE_WHISPER=1` فشل كما يجب، وجود الكل نجح، ووضع التطوير حذّر وكمل |
| اختبار بروتوكول المحرك على ثنائي Linux المرفق | لم يعمل في بيئة الفحص لأن الثنائي يتطلب GLIBC ‏2.38 غير المتوفرة هنا |

الثنائيات المؤقتة التي استخدمت لفحص منطق التغليف لم تُضمّن في
حزمة التسليم.

## ما لم يتم بعد

- لم يُشغّل `npm run typecheck` أو `npm test` أو smoke Electron هنا
  لغياب npm/TypeScript وNode المطلوب.
- لم يُبنَ المحرك الأصلي ولم يُشغّل CTest هنا لغياب CMake والمترجم.
  ثنائي Linux المرفق سابق لهذه المرحلة؛ مصدر المحرك محدّث، لكن يجب
  إعادة بنائه قبل ادعاء أن الثنائي المرفق يحمل إصلاح bench وإصدار
  6.0.1 في `info`.
- لم يُبنَ `yous-engine.exe` ولا `whisper-cli.exe`، ولم يُبنَ أو
  يُختبر مثبت Windows على Windows فعلي.
- CUDA وVulkan وMetal ما تزال scaffolds؛ لا توجد GPU kernels حقيقية
  منفذة أو مقاسة في هذه المرحلة.
- نسخة trial ما تزال 6.0.

## أوامر الإكمال والتحقق على جهاز تطوير

```bash
npm install
npm run typecheck
npm test
npm run build:native
npm run test:native
```

ثم اختبار البروتوكول بمسار الثنائي المبني، مثال Linux:

```bash
python3 native/tests/test_protocol.py native/build/yous-engine
```

وعلى Windows بعد بناء المحرك وWhisper وجلب FFmpeg:

```powershell
npm install
npm run typecheck
npm test
npm run build:native
npm run test:native
python native/tests/test_protocol.py native/build/Release/yous-engine.exe
Copy-Item native/build/Release/yous-engine.exe native/bin/win32-x64/yous-engine.exe -Force
node scripts/build-whisper.mjs
node scripts/fetch-ffmpeg.mjs --platform windows-x64
$env:YOUS_REQUIRE_FFMPEG='1'
$env:YOUS_REQUIRE_NATIVE='1'
$env:YOUS_REQUIRE_WHISPER='1'
npm run dist:win
```

بعدها يجب تثبيت الحزمة الناتجة على Windows فعلي واختبار فتح مشروع،
استيراد وسائط، تصدير denoise وsharpen، التفريغ، والحفظ وإعادة الفتح
قبل وصفها بأنها إصدار Windows نهائي.
