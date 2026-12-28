# Feature Preservation Matrix — YOUS-PRO Studio 5.2 → 5.3 (+ واجهة 5.4)

> أُنشئت قبل أي تعديل 5.3 (2026-12-22) بفحص مصدر 5.2.0 كاملاً
> (`src/core` 24 وحدة، `src/main` 11، `src/renderer` 16، `scripts` 11،
> 31 ملف اختبار / 365 اختباراً). القاعدة: لا حذف أو تعطيل أو تقليص أي
> ميزة 5.2؛ الميزة «محفوظة» فقط إن بقيت وظيفتها الفعلية قابلة للاستخدام
> والاختبار، لا لمجرد بقاء اسمها. عمود «حالة 5.3» يُحدَّث عند الإغلاق
> بنتيجة الاختبار الفعلية. قسم «واجهة 5.4 — المسار ج» في الأسفل يوثّق
> حالة كل ميزة بعد تحسينات الواجهة 5.4 (Timeline بصري، سهولة استخدام،
> عربي/إنجليزي): لا ميزة حُذفت أو عُطّلت أو ضعُفت في 5.4.

## Timeline والمقاطع والمسارات

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| نموذج مستند مخطط v8، إطارات صحيحة، FPS كسري، تسلسلات متداخلة وكشف دورات | `core/model.ts`، `core/validate.ts` | `core.test.ts`، `project.test.ts` | محفوظ — 386/386 + smoke/golden |
| ترحيل مخطط v1–v7 ورفض الأحدث | `core/validate.ts` | `project.test.ts`، `integration51/52` | محفوظ — 386/386 + smoke/golden |
| إضافة/حذف/تكرار/نقل/قصّ Ripple/Roll/Slip/Slide/تقسيم/Blade | `core/timeline.ts` | `core.test.ts` | محفوظ — 386/386 + smoke/golden |
| Magnetic Timeline: التصاق Playhead/علامات/حواف، إدراج يزيح، إغلاق فجوات، قفل مسارات | `core/gaps52.ts` | `gaps52.test.ts` | محفوظ — 386/386 + smoke/golden |
| Snap بفهرس مرتب، Zoom، In/Out وحلقة، Markers/Chapters | `core/timeline.ts`، `core/chapters.ts` | `core.test.ts`، `phase6-features` | محفوظ — 386/386 + smoke/golden |
| Compound Clips فتح/عودة، Copy/Paste مقاطع، تحديد جماعي/Marquee/الكل | `core/tools51.ts` | `tools51.test.ts` | محفوظ — 386/386 + smoke/golden |
| إدارة مسارات: اسم/لون/ارتفاع/ترتيب/قفل/Mute/Solo | `core/tools51.ts`، `renderer/main.ts` | `tools51.test.ts` | محفوظ — 386/386 + smoke/golden |
| Undo/Redo لكل عملية وسحب كمعاملة واحدة | `core/model.ts` (EditorState) | `core.test.ts` | محفوظ — 386/386 + smoke/golden |
| Filmstrip مصغرات كسولة + Waveforms حقيقية | `renderer/main.ts`، `main/audioAnalysis.ts` | `integration51`، smoke | محفوظ — 386/386 + smoke/golden |
| تفعيل/تعطيل مقطع، تجميد إطار، Fade صوت/صورة | `core/scene.ts` | `phase6-features` | محفوظ — 386/386 + smoke/golden |

## المعاينة والتركيب والمحرك

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| تقييم مشهد نقي واحد للمعاينة واللقطة والتصدير | `core/scene.ts` | `scene.test.ts`، goldens | محفوظ — 386/386 + smoke/golden |
| WebGL2 Compositor + بديل Canvas2D بنفس الدلالات ومؤشر مسار نشط | `renderer/compositor.ts` | golden Electron | محفوظ — 386/386 + smoke/golden |
| طبقات: ترتيب/إخفاء/Transform/Opacity/12 Blend Mode/Adjustment | `core/scene.ts`، `renderer/compositor.ts` | `scene.test.ts` | محفوظ — 386/386 + smoke/golden |
| كاميرا تسلسل بكي فريم + عمق طبقات وParallax | `core/scene.ts`، `core/fx51.ts` | `fx51.test.ts` | محفوظ — 386/386 + smoke/golden |
| مجمّع فك ترميز، مزامنة متعدد المقاطع، Scrub | `renderer/mediaPool.ts` | smoke/golden | محفوظ — 386/386 + smoke/golden |
| جودة معاينة ومقياس تكيفي، زمن إطار/إطارات ساقطة، Safe Area وشبكات | `core/engine52.ts`، `renderer/main.ts` | `engine52.test.ts` | محفوظ — 386/386 + smoke/golden |
| Proxy FFmpeg ببصمة محتوى، تقدم/إلغاء، كاش محدود وإخلاء | `main/mediaJobs.ts` | `media-jobs.test.ts`، `engine52` | محفوظ — 386/386 + smoke/golden |
| كاش LRU محدود بالبايت لموارد الرسم/الفرشاة/المصغرات | `core/engine52.ts` | `engine52.test.ts` | محفوظ — 386/386 + smoke/golden |
| لقطة PNG/JPG/WebP بدقة كاملة | `main/main.ts`، renderer | `integration51` | محفوظ — 386/386 + smoke/golden |

## التصدير

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| MP4 H.264/AAC وWebM VP9/Opus وMOV وGIF وWAV وMP3 بثّاً لا تجميع ذاكرة | `main/mediaJobs.ts` | `media-jobs`، `integration51/52` | محفوظ — 386/386 + smoke/golden |
| CRF/Bitrate، قائمة انتظار، تقدم، إلغاء، ذرّية Temp+Rename، ffprobe تحقق | `main/mediaJobs.ts` | `media-jobs.test.ts` | محفوظ — 386/386 + smoke/golden |
| تصدير مجزأ بإلغاء تعاوني، تحذيرات Offline صريحة | `core/engine52.ts`، renderer | `engine52`، `integration52` | محفوظ — 386/386 + smoke/golden |
| ترجمة جانبية SRT/VTT وحرق Captions | `core/captions.ts`، main | `phase5-captions`، golden | محفوظ — 386/386 + smoke/golden |
| اختيار مسار FFmpeg من الإعدادات بفحص قدرات، أولوية مخصص>مضمّن>PATH | `main/ffmpegRuntime.ts`، `renderer/settingsPanel.ts` | `gaps52`، `phase6-ffmpeg` | محفوظ — 386/386 + smoke/golden |
| FFmpeg مضمّن GPL مثبت البصمة وتراخيصه | `scripts/ffmpeg-manifest.json`، `fetch-ffmpeg.mjs` | `phase6-ffmpeg/packaging` | محفوظ — 386/386 + smoke/golden |

## اللون والمؤثرات والحركة

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| Grade كامل: تعريض…Hue، Lift/Gamma/Gain، منحنيات RGB، Vignette، نسخ/لصق/Bypass/قبل-بعد | `core/color.ts`، `renderer/colorPanel.ts` | `phase4-color/integration` | محفوظ — 386/386 + smoke/golden |
| LUT ‏.cube 1D/3D داخل المشروع، Tetrahedral، 6 Presets | `core/color.ts` | `phase4-color` | محفوظ — 386/386 + smoke/golden |
| Scopes حية: Histogram/Waveform/Parade/Vectorscope | `renderer/colorPanel.ts` | smoke | محفوظ — 386/386 + smoke/golden |
| Chroma Key انتقاء/تشابه/نعومة/Spill + معاينة ألفا | `core/color.ts`، compositor | `phase4-integration` golden | محفوظ — 386/386 + smoke/golden |
| مؤثرات مقطع: Blur/Sharpen/Glow/Grain/Chromatic/Pixelate بكي فريم | `core/fx51.ts` | `fx51.test.ts` | محفوظ — 386/386 + smoke/golden |
| 16 مؤثراً سينمائياً (درجة+توهج/حبيبات/انحراف+Letterbox) | `core/content52.ts` | `content52.test.ts` | محفوظ — 386/386 + smoke/golden |
| أقنعة مستطيل/دائرة/مسار حر/Blur Brush مرسومة، Feather/Invert/كي فريم | `core/mask.ts`، `core/gaps52.ts` | `gaps52`، `phase6-features` | محفوظ — 386/386 + smoke/golden |
| Skew/Quad Perspective، Parent/Child، محاذاة وتوزيع | `core/fx51.ts`، `core/gaps52.ts` | `fx51`، `gaps52` | محفوظ — 386/386 + smoke/golden |
| Keyframes عامة Bézier/سرعة/مسار مكاني، نسخ/لصق، تقسيم يحفظ الحركة | `core/keyframes.ts` | `phase5-keyframes` | محفوظ — 386/386 + smoke/golden |
| Speed Curve/Time Remap، Reverse صوت/صورة | `core/timeAudio51.ts` | `time-audio51` | محفوظ — 386/386 + smoke/golden |
| Motion Tracking ZNCC أمامي/خلفي + دوران مقاس وربط عناصر | `main/motionAnalysis.ts`، `core/motion.ts` | `phase5-motion/integration` | محفوظ — 386/386 + smoke/golden |
| Stabilization إزاحة وكشف قطع وقوة وتنعيم وZoom تعويضي | `main/motionAnalysis.ts` | `phase5-motion` | محفوظ — 386/386 + smoke/golden |
| Presets حركة/كاميرا، Ken Burns، مونتاج تلقائي وسلايدشو على الإيقاع | `core/content51.ts`، `core/tools51.ts` | `content51`، `tools51` | محفوظ — 386/386 + smoke/golden |

## الصوت والكابشن

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| Mixer مسارات+Master: Gain/Pan/Mute/Solo/أدوار/عدادات Peak-RMS | `core/audio.ts`، `renderer/audioPanel.ts` | `phase4-audio` | محفوظ — 386/386 + smoke/golden |
| EQ رباعي، Compressor، Limiter، BS.1770 وNormalisation ‏-14/-16/-23 | `core/audio.ts`، `main/audioAnalysis.ts` | `phase4-audio` | محفوظ — 386/386 + smoke/golden |
| Ducking بـVAD ذكي + Sidechain تصدير، كشف صمت وحذف Ripple | `core/audio.ts`، `core/timeAudio51.ts` | `phase4-audio`، `time-audio51` | محفوظ — 386/386 + smoke/golden |
| Pitch ‏±12، Reverb، Denoise طيفي، De-Esser، Hum ‏50/60، Crossfade، Echo | `core/timeAudio51.ts` | `time-audio51` | محفوظ — 386/386 + smoke/golden |
| تسجيل صوتي بإذن عند البدء فقط + إزاحة كمون | renderer + main | `assets-ipc` (بلا مايك فعلي) | محفوظ — 386/386 + smoke/golden |
| Captions عربية RTL تحرير/تقسيم/دمج/إزاحة، أنماط، SRT/VTT صارم | `core/captions.ts`، `renderer/captionsPanel.ts` | `phase5-captions` | محفوظ — 386/386 + smoke/golden |
| إدارة نموذج Whisper MIT: تنزيل مثبت بصمة/استيراد/حذف/تقدم/إلغاء (المحرك غير مضمّن في 5.2) | `core/transcription52.ts`، `main/transcriptionMain52.ts` | `transcription52` | محفوظ — 386/386 + smoke/golden |

## المحتوى والنصوص والأشكال

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| 120 قالباً عربياً قابلاً للتحرير 10 فئات + بحث ومعاينة قبل الإدراج | `core/content52.ts` | `content52.test.ts` | محفوظ — 386/386 + smoke/golden |
| قوالب مستخدم داخل المشروع + JSON صارم التحقق | `core/templates.ts`، `core/tools51.ts` | `phase3`، `tools51` | محفوظ — 386/386 + smoke/golden |
| 44 انتقالاً بمعاينة حية ومعاملات | `core/effects.ts`، `core/content52.ts` | `content52`، smoke | محفوظ — 386/386 + smoke/golden |
| عناصر Motion: رسوم بيانية/عداد/إحصائية/تقدم/مسار، VFX إجرائية، 12+16 خلفية، 16 جسيماً/إضاءة | `core/content51.ts`، `core/content52.ts` | `content51/52` | محفوظ — 386/386 + smoke/golden |
| نص عربي RTL/LTR، خطوط Cairo/Tajawal/Amiri مضمّنة OFL، أنماط و22 حركة نص، فلاتر نص، تحرير مباشر | `core/animated.ts`، renderer | `phase3`، `content51` | محفوظ — 386/386 + smoke/golden |
| خطوط مستخدم محلية محققة + تحذير مفقود | `core/tools51.ts`، main | `tools51` | محفوظ — 386/386 + smoke/golden |
| أشكال اصيل 137 PNG ‏9 فئات بحث/مصغرات/سحب، تحرير Transform/Flip/Blend | `assets/shapes/`، `core/shapesCatalog.ts` | `phase3`، فحص حزم | محفوظ — 386/386 + smoke/golden |
| Vector Point Editor Bézier رسم/نقاط/مقابض/تعبئة/حد | `core/gaps52.ts` | `gaps52.test.ts` | محفوظ — 386/386 + smoke/golden |
| Emoji نصية 55، رموز اجتماعية مرسومة 14، 11 تخطيط Split/Mosaic، Openverse بترخيص ومصور | `core/content51.ts`، main | `content51` | محفوظ — 386/386 + smoke/golden |

## المشاريع والواجهة والأمان

| الميزة 5.2 | الملف | الاختبار | حالة 5.3 |
|---|---|---|---|
| ‏.youspro حاوية دفاعية، حفظ ذرّي، ‏.bak دوّارة، Dirty وتحذير إغلاق، Recovery | `main/projectStore.ts`، `main/zip.ts` | `project.test.ts` | محفوظ — 386/386 + smoke/golden |
| سجل أصول بالعملية الرئيسية، ffprobe، بصمة SHA-256، Online/Offline/Unsupported، Relink بالبصمة | `main/assetRegistry.ts` | `assets-ipc.test.ts` | محفوظ — 386/386 + smoke/golden |
| مساحات عمل جاهزة/مخصصة، إظهار لوحات، فواصل قابلة للسحب | `renderer/workspace.ts` | `phase6-ui` | محفوظ — 386/386 + smoke/golden |
| Command Palette عربي/إنجليزي، اختصارات قابلة لإعادة تعيين وكشف تعارض | `core/commands.ts`، `renderer/commandPalette.ts` | `phase6-ui` | محفوظ — 386/386 + smoke/golden |
| إعدادات محققة JSON استيراد/تصدير، Autosave، مقياس واجهة، كاش، تشخيص وسجل منقّح | `core/preferences.ts`، `main/settingsStore.ts` | `phase6-ui/features` | محفوظ — 386/386 + smoke/golden |
| إمكانية وصول ARIA/تركيز/قارئ شاشة/تقليل حركة، صفر عناصر بلا اسم | renderer | smoke | محفوظ — 386/386 + smoke/golden |
| أمان Electron: عزل سياق/Sandbox/CSP/app://‏/IPC Allowlist محقق/منع تنقل ونوافذ/أذونات مرفوضة افتراضياً | `main/main.ts`، `main/preload.ts`، `shared/ipc.ts`، `main/ipcValidation.ts` | `assets-ipc`، smoke | محفوظ — 386/386 + smoke/golden |
| نسخة HTML تجربة ملف واحد بلا شبكة، 137 شكلاً وخطوط مضمّنة، WebM تجريبي | `scripts/build-trial.mjs`، `trial-browser.js` | فحص file:// 390px | محفوظ — 386/386 + smoke/golden |
| أيقونة مولّدة، ربط .youspro، نسخة وحيدة، SBOM وتراخيص | `scripts/generate-icon.mjs`، `sbom.mjs`، package.json | `phase6-packaging` | محفوظ — 386/386 + smoke/golden (أُصلح مولّد SBOM في 5.3.0: مكوّن whisper.cpp صار CycloneDX سليماً بترخيص MIT؛ كان مُضافاً يدوياً بلا `licenses` ففشل اختبار التغليف) |

## إضافات 5.3 المخططة (لا تحل محل أي بند أعلاه)

- تصدير H.265/AV1 وأوضاع Bitrate/جودة موسعة وETA واستئناف حيث أمكن.
- Spectrogram، كشف GPU فعلي ومسار CPU، تحسينات كاش/رسم مقاسة.
- محرك Whisper حقيقي مضمّن/مبني ومختبر عربياً وإنجليزياً.
- حزم Windows/macOS/Linux مبنية ومتحقق منها بنيوياً، وتشغيل Linux فعلي.

## ما أضافته 5.3 (لا تكرار لميزات 5.2)

| الإضافة | الملف | الاختبار |
|---|---|---|
| تفريغ Whisper حقيقي: whisper.cpp v1.9.6 MIT مبني Linux x64 (SHA-256 ‏8090cc85…)، نماذج tiny/base مثبتة البصمة، تنزيل اختياري صريح، بلا سحابة | `vendor/whisper/linux-x64/whisper-cli`، `main/transcriptionMain52.ts`، `scripts/build-whisper.mjs` | `engine53.test.ts` (JSON حقيقي عربي/إنجليزي) + تشغيل عبر الخدمة نفسها: JFK مثالي، عربي base WER ‏36.7% |
| خيارات تصدير احترافية: H.264/H.265/AV1/VP9، AAC/Opus/MP3/WAV، CRF حتى 63، bitrate/quality/sample rate، CFR/VFR، presets 720p–4K و24–60fps، ETA، استئناف صادق (إعادة من الصفر بعد فشل/إلغاء) | `core/engine53.ts`، `main/mediaJobs.ts`، `renderer/main.ts` | `engine53.test.ts` (تصدير H.265/AV1 حقيقي + ffprobe) + `export53-bench.mjs` |
| Spectrogram حقيقي (STFT + Hann، dBFS) في main والتجربة، ولوحة صوت | `core/engine53.ts`، `main/main.ts`، `renderer/audioPanel.ts` | `engine53.test.ts` (ذروة 1kHz) |
| كشف GPU فعلي + تصنيف برمجي/عتادي، و`dispose()` لمورد WebGL، وبوابة إطار متسخ (لا إعادة رسم للمشهد الثابت) | `renderer/compositor.ts`، `core/engine53.ts` | `engine53.test.ts` + smoke (Canvas2D بعد حظر WebGL2 في VM) |
| تسجيل مستوى قابل للتحكم (logLevel) + تنقيح أسرار من السجلات | `core/preferences.ts`، `core/engine53.ts`، `renderer/settingsPanel.ts` | `engine53.test.ts` |
| تغليف لكل منصة: FFmpeg خاص بكل منصة (لا تضمين خاطئ)، whisper لكل منصة، فحص هدف المنصة قبل البناء، macOS zip x64+arm64، Windows Portable zip (NSIS يتطلب Windows/CI لأن wine لا يشغّل PE32 في هذه البيئة)، dmg يتطلب macOS | `package.json`، `scripts/dist.mjs`، `scripts/prepare-packaging.mjs`، `scripts/fetch-ffmpeg.mjs` | `phase6-packaging.test.ts` + فحص بنيوي لكل حزمة + `cross-platform-check.mjs` 13/13 من الحزمة المفكوكة Linux (أُصلح مسار whisper في السكربت ليتطابق مع تخطيط الحزمة الفعلي `resources/whisper/linux-x64/whisper-cli`) |

## واجهة 5.4 — المسار ج (Timeline بصري + سهولة استخدام + عربي/إنجليزي)

> أُضيف في 2026-12-22 مع إصدار 5.4.0. القاعدة: لا حذف أو تعطيل أو إضعاف
> أي ميزة 5.3؛ كل عنصر مرئي جديد مربوط بوظيفته الحقيقية (لا أزرار
> شكلية)، ومنطق محرك Timeline لم يتغيّر (رسمٌ وقوائم وترجمة فقط).
> عمود «حالة واجهة 5.4» يُملأ بنتيجة الاختبار الفعلية عند الإغلاق.

### التايملاين البصري

| الميزة 5.3 | ما غيّرته واجهة 5.4 | حالة واجهة 5.4 |
|---|---|---|
| مسارات فيديو/صوت/تعديل/ترجمة بألوان أسماء قابلة للتخصيص | شريط لون نوع المسار (أزرق/أخضر/كهرماني/تركوازي) عند رأس كل صف + لون المقاطع حسب النوع كما كان | محفوظ — رسم فقط، `drawTimeline` في `renderer/main.ts` |
| Filmstrip مصغرات كسولة + Waveforms حقيقية داخل المقاطع | بلا تغيير في المنطق؛ المصغرات والموجات ما زالت تُرسم داخل المقاطع كما في 5.3 | محفوظ — 421/421 (ضمنها `ui54-c`) |
| Zoom (منزلق + Ctrl+عجلة + اختصارات) | أزرار − / + ونسبة مئوية حية بجانب المنزلق؛ المنزلق والعجلة والاختصارات كما كانت | محفوظ — `ui54-c`: الزوم يغيّر المقياس فعلاً ويُقيَّد 0.02–40 |
| تحديد مقطع، قص/نقل/سحب وإفلات، Snap مغناطيسي | تحديد أبرز: حدود ذهبية سميكة + توهج خارجي؛ السحب والإفلات والـSnap بلا تغيير | محفوظ — منطق `core/timeline.ts` لم يُمس |
| مؤشر زمني Playhead | شريحة Timecode دقيقة بجانب رأس المؤشر (LTR دائماً) | محفوظ — رسم فقط |
| قص/نسخ/حذف/تجميد/تعطيل/تلاشي عبر الأزرار والاختصارات | قائمة سياقية (زر أيمن) تستدعي الأوامر الحقيقية نفسها من السجل؛ لا أوامر جديدة ولا بدائل | محفوظ — `ui54-c`: كل بنود القائمة أوامر موجودة في `COMMAND_IDS` |

### سهولة الاستخدام

| الميزة 5.3 | ما غيّرته واجهة 5.4 | حالة واجهة 5.4 |
|---|---|---|
| Tooltips على الأزرار (title) | تدقيق آلي عند البدء: كل زر تفاعلي بلا اسم وصول يُصلَح بنسخ `title`/النص إلى `aria-label` | محفوظ — `ui54-c`: التدقيق يكشف الأزرار بلا اسم |
| Command Palette عربي/إنجليزي | تتبع لغة الواجهة فوراً (عناوين ونتائج وتلميحات)، بلا إعادة تشغيل | محفوظ — `renderer/commandPalette.ts` |
| اختصارات قابلة لإعادة التعيين وكشف تعارض | حوار اختصارات جديد (مفتاح `?`) يعرض الاختصارات الحقيقية من السجل + تجاوزات المستخدم | محفوظ — يقرأ `COMMAND_DEFINITIONS` و`preferences.shortcuts` |
| Undo/Redo لكل عملية | الزران ظاهران في الشريط العلوي كما كانا، مع `aria-label` يسمّي العملية التي ستُلغى/تُعاد، ومعطّلان عند فراغ السجل | محفوظ — `store.canUndo/canRedo` كما في 5.3 |
| رسائل حالة/أخطاء عربية | رسائل الأخطاء صارت جملاً مفهومة عربية/إنجليزية حسب اللغة (لا نص محرك خام)؛ النص الخام يبقى في سجل التشخيص | محفوظ — `ui54-c`: أخطاء ودّية في اللغتين |
| لوحات فارغة (مكتبة/معاينة/تصدير) | Empty States جذابة لكل لوحة فارغة: تايملاين (مع زرّي استيراد/إضافة مسار يعملان) + مفتش + مكتبة + معاينة + تصدير | محفوظ — `ui54-c`: كل لوحة لها حالة فارغة مترجمة |

### عربي/إنجليزي وRTL

| الميزة 5.3 | ما غيّرته واجهة 5.4 | حالة واجهة 5.4 |
|---|---|---|
| واجهة عربية RTL، خطوط Cairo/Tajawal/Amiri مضمّنة | قاموس ترجمة كامل (90+ مفتاحاً) لكل عناصر الواجهة الجديدة والظاهرة، وتبديل فوري عربي/إنجليزي بزر في الشريط العلوي دون إعادة تشغيل | محفوظ — `ui54-c`: التغطية 100٪ في اللغتين |
| اتجاه التحرير يسار→يمين للزمن | RTL يقلب الواجهة فقط؛ التايملاين (مسطرة/مقاطع/مؤشر/معاينة) يبقى LTR في اللغتين | محفوظ — `ui54-c`: ترتيب 1200 مقطع بصرياً متطابق في ar/en |
| شاشة بداية/جولة أول استخدام | جولة تعريفية 6 خطوات تظهر مرة واحدة فقط (localStorage)، تُغلق وتُعاد من زر «جولة تعريفية» في شريط التايملاين؛ لا تتراكب مع شاشة بداية المسار أ إن ظهرت | محفوظ — `ui54-c`: مرة واحدة حتى إعادة الضبط |

### نسخة تجربة المتصفح

| الميزة 5.3 | ما غيّرته واجهة 5.4 | حالة واجهة 5.4 |
|---|---|---|
| نسخة HTML ملف واحد، 137 شكلاً وخطوط مضمّنة، WebM تجريبي | أُعيد بناؤها بالواجهة الجديدة (`YOUS-PRO-Studio-5.4-Trial-index.html`)؛ مشروع العينة والبانر محدّثان؛ قواعد 390px صريحة بلا فيض أفقي | محفوظ — فحص `file://` بلا أخطاء كونسول (انظر RELEASE-5.4-REPORT.md) |

## قسم 5.5 — Premium Visual Experience (2026-12-22)

> أُضيف مع إصدار 5.5.0. القاعدة: واجهة/تجربة فقط، لا حذف أو تعطيل أو
> إضعاف أي ميزة 5.4 أو المحرك، ولا نسخ واجهات/شعارات برامج أخرى.
> الحالة من الاختبارات الفعلية: 464/464 (421 من 5.4 + 43 جديدة
> `ui55-a/b/c`)، وصور قبل/بعد في `docs/screenshots/`.

| مجال 5.4 | ما غيّرته واجهة 5.5 | حالة 5.5 |
|---|---|---|
| الهوية والثيم | شعار SVG أصلي (Y + رأس تشغيل + ثقوب فيلم)، 63 أيقونة SVG موحدة بلا إيموجي، Dark فخم وLight كامل، إضاءات محيطية وزجاج وظلال | محفوظ ومطوّر — `ui55-a` |
| شاشة البداية | شعار 92px، بحث كبسولي، بطاقات مشاريع أخيرة وقوالب كبيرة بمعاينات canvas، استعادة وحالة مشروع | محفوظ — صور قبل/بعد 01 |
| مساحة المونتاج | معاينة مركزية بإطار سينمائي، شريط علوي مجمّع زجاجي، أوضاع مونتاج/ألوان/صوت/مؤثرات، Full Screen حقيقي للمعاينة، إظهار/إخفاء وسحب حدود واستعادة تخطيط | محفوظ — `ui55-a` (fullscreen enter/exit/unsupported) |
| مكتبة 473 عنصراً | بطاقات كبيرة 480×270، معاينة متحركة عند hover/تركيز/تحديد من مقيّمات المشهد، Favorites/Recent/فلاتر/فرز، سحب وإفلات، تحميل تدريجي وكاش LRU 128/8MB | محفوظ — `ui55-b`، بحث 473 في 0.242ms |
| مكتبة الوسائط | مصغرات أكبر، موجات صوت حقيقية، مجلدات/فرز، Missing Media واضح مع إعادة ربط حقيقية، لوحة تفاصيل، Virtualization | محفوظ — `ui55-b` (2001 أصل) |
| Timeline | تدرجات مقاطع حسب النوع، مسطرة LTR بملصقات زمنية، قائمة سياقية مجمعة 22 أمراً حقيقياً، أدوات بتوولتيب واختصارات | محفوظ — `ui55-c`، محرك Timeline لم يُمس |
| Inspector | 9 أقسام قابلة للطي (Transform/Opacity/Crop/Mask/Effects/Color/Audio/Speed/Keyframes) بملخصات حية ومنزلقات وأرقام ومنتقيات لون وسرعات جاهزة | محفوظ — `ui55-b`، تعديلات Undoable |
| اللون | عجلات 112px قابلة للوحة المفاتيح، منحنيات ومقاييس أكبر، متصفح LUT ببحث وحالة نشطة، عربي/إنجليزي فوري | محفوظ — `ui55-c` |
| الصوت | موجة بتدرج وخطوط dB وقراءة Peak، Spectrogram أكبر، Mixer وDucking وEQ وDe-Esser وتنقية، عربي/إنجليزي فوري | محفوظ — `ui55-c` |
| تجربة الاستخدام | Command Palette بأخيرة وفئات وتمييز نتائج، جولة 8 خطوات، Empty States، أخطاء ودية، حركات واجهة قابلة للتعطيل وتحترم تقليل حركة النظام | محفوظ — `ui55-a/c` |
| عربي/إنجليزي وRTL | ~340 مفتاح ترجمة، تبديل فوري دون فقد حالة المشروع، RTL للواجهة وTimeline LTR دائماً | محفوظ — فحص Electron فعلي |
| نسخة HTML | أُعيد بناؤها بواجهة 5.5 (`YOUS-PRO-Studio-5.5-Trial-index.html`)، 137 شكلاً مضمناً | محفوظ — صفر أخطاء كونسول، بلا فيض أفقي 390px |

## قسم 5.6 — Final UX Refinement & Product Readiness (2026-12-22)

> أُضيف مع إصدار 5.6.0 انطلاقاً من 5.5.0 (نسخة احتياطية قبل التعديلات
> في `backup-5.5/`). القاعدة: تحسين تجربة وجودة واجهة فقط، لا حذف أو
> تعطيل أي وظيفة 5.5، لا إعادة بناء محرك. الحالة من الاختبارات
> الفعلية: 498/498 (464 من 5.5 + 34 جديدة `ui56-a/b/c`)، وSmoke/Goldens
> في Electron/Xvfb كلها `ok:true` بما فيها اختبار منتج 5.6 متعدد
> المسارات بتصدير 1080p و4K.

| مجال 5.5 | ما غيّرته واجهة 5.6 | حالة 5.6 |
|---|---|---|
| مساحة المونتاج | معاينة أكبر فعلياً (مسرح 3.79%←20.98% من النافذة مع البانر عند 1600، و32.11% في Simple)، شريط علوي 22←14 زراً ظاهراً والباقي في قائمة «المزيد» بنفس الأزرار والمعالجات، خطوط/أيقونات أهم أكبر، تباين AA في الثيمين | محفوظ ومطوّر — `ui56-a` |
| بانر تجربة المتصفح | سطر صغير 31px بدل 83 قابل للإغلاق ويحفظ إغلاقه، نص حدود صادق مختصر، لا يزاحم المعاينة | محفوظ — `ui56-a` + فحص فعلي |
| مساحات العمل | Simple للمبتدئ وAdvanced للمحترف بتبديل حقيقي محفوظ يطوي المتقدم دون حذف وظائف (باقية في «المزيد» وCtrl+K)، لوحات تحجيم/إخفاء/ترتيب + أزرار طي | محفوظ — `ui56-a` |
| مكتبة 473 عنصراً | تدقيق معاينات كامل: قوالب 16←119 بصمة مميزة، انتقالات 27←44، موشن 5←7، رموز 12←14، إصلاح كاش ملصقات الأشكال ونص متحرك عند الزاوية، بحث عربي مطبّع وفلاتر مركبة وعدّادات حية، بحث دافئ 0.37←0.12ms | محفوظ ومطوّر — `ui56-b` |
| مكتبة الوسائط | بحث متعدد الكلمات مطبّع وفهرسة نوع/حالة بالعربية، فلترة 5000 أسرع ~3-4×، تخطي إعادة بناء DOM عند التمرير | محفوظ — `ui56-b` |
| Timeline | حواف قص 6←12px، Hover بإطار وتلميح، قائمة سياقية مجمعة باختصارات ظاهرة، زرا «+ نص» و«+ انتقال» سريعان (نقرات أقل)، محرك Timeline لم يُمس | محفوظ — `ui56-c` |
| Inspector | نقطة قسم معدّل + إعادة ضبط موحدة للأقسام التسعة، ملخصات حية أثناء السحب، منزلقات بقيمة افتراضية ونقرة مزدوجة للاستعادة | محفوظ — `ui56-c` |
| الرسائل والتحميل | حالة أوضح مع إعلان خطأ لقارئ الشاشة ونقطة انشغال، أزرار موجة/مطياف تعرض «جارٍ…» | محفوظ — `ui56-a/c` |
| التصدير والمنتج | اختبار منتج حقيقي: وسائط 720p/360p/1080p و3 مسارات صوت ونص عربي/إنجليزي وانتقال ومؤثرات وكي فريم ولون، تصدير 1080p و4K فعلي، حفظ/استعادة ملف مشروع، مزامنة مقاسة | محفوظ — Golden56 |
| نسخة HTML | أُعيد بناؤها بواجهة 5.6 (`YOUS-PRO-Studio-5.6-Trial-index.html`) ببانر صغير قابل للإغلاق | محفوظ — فحص Electron |
