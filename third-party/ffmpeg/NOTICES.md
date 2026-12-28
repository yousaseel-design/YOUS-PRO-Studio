# إشعارات الطرف الثالث — FFmpeg ومكوناته

الثنائيان `ffmpeg` و`ffprobe` المضمّنان (انظر `README.md` في هذا
المجلد للمصدر والبصمات) مرخّصان بموجب **GPL-3.0-or-later**
(`LICENSE-GPL-3.0.txt`). المكونات التالية ذات صلة مباشرة بقدرات
يستخدمها التطبيق؛ القائمة الكاملة لمكونات البناء في سكربتات
`scripts.d/` لدى مزوّد البناء، وسطر `configuration:` في
`ffmpeg -version` يعدد ما فُعّل فعلاً.

| المكوّن | الاستخدام في التطبيق | الترخيص | النص |
|---|---|---|---|
| FFmpeg | المحرك كله | LGPL-2.1-or-later أساساً، والبناء ككل GPL-3.0-or-later بسبب `--enable-gpl --enable-version3` | `LICENSE-GPL-3.0.txt` |
| libx264 | ترميز H.264 (MP4 وبروكسي) | GPL-2.0-or-later | `x264-COPYING.txt` |
| libvpx | ترميز VP9 (WebM) | BSD-3-Clause | `libvpx-LICENSE.txt` |
| Opus (libopus) | ترميز صوت WebM | BSD-3-Clause | `opus-COPYING.txt` |
| AAC encoder | ترميز صوت MP4 | مدمج في FFmpeg (LGPL) | — |
| فلاتر loudnorm/sidechaincompress/acompressor/alimiter/bass/treble/equalizer | سلسلة الصوت الاحترافية | مدمجة في FFmpeg (LGPL، وبعضها GPL ضمن البناء) | — |

نصوص `x264-COPYING.txt` و`libvpx-LICENSE.txt` و`opus-COPYING.txt`
جُلبت من مستودعات مشاريعها الرسمية في 2026-12-21. إشعارات حقوق
النشر الأصلية داخل كل نص كما هي.

روابط المصدر وعرض المصدر الكامل في `README.md`.
