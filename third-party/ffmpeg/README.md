# FFmpeg المضمّن — المصدر والترخيص وعرض المصدر

يوزّع YOUS-PRO Studio 5.0 Pro برنامجي `ffmpeg` و`ffprobe` كعمليتين
منفصلتين (يُشغَّلان عبر spawn بلا shell ويتبادلان البيانات عبر أنابيب
وملفات؛ لا ربط مكتبي داخل عملية التطبيق). هذا المجلد يوثّق مصدرهما
وترخيصهما كما يلزم عند إعادة التوزيع.

## الترخيص: GPL-3.0-or-later (ليس LGPL)

كل البناءات المثبّتة في `scripts/ffmpeg-manifest.json` مُعدّة بـ
`--enable-gpl --enable-version3` وتشمل `libx264`، لذا فالثنائيان
مرخّصان بموجب **GNU General Public License v3 or later**. النص الكامل
في `LICENSE-GPL-3.0.txt` (نسخة `LICENSE.txt` كما جاءت داخل أرشيف
Linux المثبّت نفسه، SHA-256:
`8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903`).
يُتحقق من ذلك آلياً من سطر `configuration:` في `ffmpeg -version`
(انظر `src/main/ffmpegRuntime.ts`).

تقييم بديل LGPL: بناءات BtbN بنسخة `lgpl` تحذف المكتبات GPL-only
وفي مقدمتها libx264 وlibx265. البديل H.264 المحتمل هو libopenh264
(BSD-2-Clause من Cisco، موجود أيضاً في بناء GPL المثبّت)، لكن
التطبيق يطلب المرمّز `libx264` صراحة في التصدير والبروكسي
(`-preset veryfast -crf …`)، وlibopenh264 لا يقبل نفس الخيارات ولا
يقدّم نفس الجودة/التحكم بالمعدل. التبديل إليه يغيّر توافق التصدير
الحالي دون إثبات مكافئ، فلم يُعتمد. إن أراد صاحب المشروع توزيعاً
غير GPL مستقبلاً فهذا قرار منتج يحتاج إعادة اختبار جودة H.264 كاملة.

## البناءات المثبّتة

| المنصة | المزوّد | الإصدار | الحالة هنا |
|---|---|---|---|
| linux-x64 | FFmpeg-Builds (BtbN) على GitHub، وسم `autobuild-2026-11-30-12-45` (نهاية شهر، يُحتفظ به سنتين) | `n8.1.3-1018-g945159fc5b-20261130` فرع 8.1، GPL static | نُزّل وفُحصت بصمته وشُغّل واختُبر ترميزه فعلياً |
| windows-x64 | نفس إصدار BtbN أعلاه | نفس الإصدار، win64 GPL static | البصمة من `checksums.sha256` للناشر؛ لم يُنزَّل ولم يُشغَّل هنا |
| macos-arm64 | Martin Riedl (ffmpeg.martin-riedl.de) — BtbN لا ينشر macOS | 9.1 بناء `1795207104_9.1` | البصمات من ملفات `.sha256` للناشر وقدراته من `versions.txt`/`codecs.txt`؛ لم يُشغَّل هنا |
| macos-x64 | Martin Riedl | 9.1 بناء `1795212433_9.1` | كما أعلاه؛ الناشر ينهي بناءات Intel في يناير 2027 |

الروابط والبصمات الدقيقة في `scripts/ffmpeg-manifest.json`، والجلب
عبر `scripts/fetch-ffmpeg.mjs` الذي يرفض أي بصمة غير مطابقة قبل الفك
ولا ينفّذ شيئاً من الأرشيف. اختلاف إصدار macOS (9.1) عن
Linux/Windows (8.1) موثّق في المانيفست.

بصمات Linux المثبتة (2026-12-21):
- الأرشيف `ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz`:
  `3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da`
  (مطابقة لملف `checksums.sha256` في نفس الإصدار ولـdigest أصل GitHub)
- `ffmpeg`: `080f4ec79a5f2a28e59cbacb4be1319dbefb7cf31fd5656418a9429c1b553e51`
- `ffprobe`: `06c42aceb3540ac7d536c1e8ce865259e3f39df211c6acb53c48606ef54fdea2`

## عرض المصدر (Corresponding Source)

- مصدر FFmpeg: فرع `release/8.1` عند الالتزام `945159fc5b`
  (من اسم الإصدار `n8.1.3-1018-g945159fc5b`) —
  https://github.com/FFmpeg/FFmpeg وhttps://ffmpeg.org/releases/
  (لـmacOS: إصدار 9.1 من نفس المصدر).
- سكربتات بناء Linux/Windows وتثبيت إصدارات كل مكوّن:
  https://github.com/FFmpeg-Builds/FFmpeg-Builds
  (كل مكوّن له سكربت في `scripts.d/` يذكر `SCRIPT_REPO` و`SCRIPT_COMMIT`).
- سكربت بناء macOS: https://git.martin-riedl.de/ffmpeg/build-script
- مكوّنات رئيسية: x264 https://code.videolan.org/videolan/x264 ·
  libvpx https://chromium.googlesource.com/webm/libvpx ·
  Opus https://github.com/xiph/opus

عند توزيع نسخة مغلفة من التطبيق يجب أن ترافق الثنائيات: نص GPL-3.0
هذا، وإشعارات المكونات (`NOTICES.md`)، وروابط المصدر أعلاه (أو عرض
مكتوب صالح وفق GPL §6). لا تُقدَّم هذه البناءات على أنها LGPL.

## حدود

- Linux x64 يحتاج glibc ≥ 2.28 (هدف بناء BtbN).
- Windows/macOS غير مختبرين في بيئة المرحلة السادسة؛ يجب تشغيل فحص
  القدرات (`resolveFfmpegRuntime`) وتصدير تجريبي على كل منصة قبل
  الاعتماد عليها في إصدار.
- الثنائيات لا تُحفظ في حزمة المصدر؛ تُجلب إلى `vendor/ffmpeg/<platform>/`
  خارجها، وفي التطبيق المغلف توضع في `resources/ffmpeg/`.
