# تراخيص الطرف الثالث — YOUS-PRO Studio

الإصدار: 6.0.1 · مولّد آلياً بـ`scripts/sbom.mjs` من `package-lock.json` (لا يُحرَّر يدوياً).

## ما يُشحن فعلياً داخل الحزمة

- **Electron** (MIT) ومكوّنات Chromium: إشعاراتها داخل الحزمة في `LICENSES.chromium.html` و`LICENSE.electron.txt`.
- **خطوط Cairo وTajawal وAmiri**: SIL Open Font License 1.1 — ملفات `LICENSE-*.txt` بجانب الخطوط في `assets/fonts/` (وداخل الحزمة).
- **أشكال Word_Shapes_2** (137 PNG): حزمة أرفقها صاحب المشروع؛ لا يذكر ملف الحزمة ترخيصاً، ولا يُدّعى ترخيص غير مذكور.
- **ffmpeg/ffprobe المضمّنة** (عند توفرها في `vendor/ffmpeg/`): ترخيصها بحسب بناء الثنائيات المجلوبة (عادة LGPL/GPL) — يوثّقه سكربت الجلب مع البصمات، ويجب مراجعته قبل أي توزيع.
- **whisper.cpp v1.9.6 (تفريغ 5.3)**: MIT (ggerganov/whisper.cpp، المنبع الحالي ggml-org/whisper.cpp) — ثنائي whisper-cli لـLinux x64 مضمّن في حزمة Linux المبنية هنا؛ ثنائيات Windows/macOS غير مضمّنة في الحزم المبنية هنا (ملف README يشرح الغياب في كل حزمة، والبناء عبر `scripts/build-whisper.mjs`). نماذج ggml لا تُشحن داخل أي حزمة — تُنزّل اختيارياً بطلب صريح من مستودع HuggingFace الرسمي مع تحقق SHA-256.
- **لا تبعيات npm وقت تشغيل**: كل ما في القائمة أدناه devDependencies (بناء واختبار فقط) ولا يدخل كودها في التطبيق المشحون عدا Electron نفسه.

## ملخص تراخيص تبعيات التطوير

| الترخيص | عدد الحزم |
|---|---|
| MIT | 217 |
| ISC | 35 |
| Apache-2.0 | 28 |
| BSD-3-Clause | 9 |
| BlueOak-1.0.0 | 9 |
| BSD-2-Clause | 5 |
| Python-2.0 | 1 |
| WTFPL OR ISC | 1 |
| WTFPL | 1 |
| 0BSD | 1 |
| (MIT OR CC0-1.0) | 1 |
| (WTFPL OR MIT) | 1 |

## القائمة الكاملة (309 حزمة)

| الحزمة | الإصدار | الترخيص | النطاق |
|---|---|---|---|
| @electron-internal/extract-zip | 1.0.11 | MIT | devDependency |
| @electron/asar | 3.4.1 | MIT | devDependency |
| @electron/fuses | 1.8.0 | MIT | devDependency |
| @electron/get | 3.1.0 | MIT | devDependency |
| @electron/get | 5.1.1 | MIT | devDependency |
| @electron/notarize | 2.5.0 | MIT | devDependency |
| @electron/osx-sign | 1.3.3 | BSD-2-Clause | devDependency |
| @electron/rebuild | 4.2.1 | MIT | devDependency |
| @electron/universal | 2.0.3 | MIT | devDependency |
| @electron/windows-sign | 1.2.2 | BSD-2-Clause | devDependency |
| @isaacs/fs-minipass | 4.0.1 | ISC | devDependency |
| @malept/cross-spawn-promise | 2.0.0 | Apache-2.0 | devDependency |
| @malept/flatpak-bundler | 0.4.0 | MIT | devDependency |
| @noble/hashes | 1.8.0 | MIT | devDependency |
| @noble/hashes | 1.8.2 | MIT | devDependency |
| @peculiar/asn1-schema | 2.11.1 | MIT | devDependency |
| @peculiar/json-schema | 1.1.12 | MIT | devDependency |
| @peculiar/utils | 2.0.3 | MIT | devDependency |
| @peculiar/webcrypto | 1.7.2 | MIT | devDependency |
| @sindresorhus/is | 4.6.0 | MIT | devDependency |
| @szmarczak/http-timer | 4.0.6 | MIT | devDependency |
| @types/cacheable-request | 6.0.3 | MIT | devDependency |
| @types/debug | 4.1.13 | MIT | devDependency |
| @types/fs-extra | 9.0.13 | MIT | devDependency |
| @types/http-cache-semantics | 4.2.0 | MIT | devDependency |
| @types/keyv | 3.1.4 | MIT | devDependency |
| @types/ms | 2.1.0 | MIT | devDependency |
| @types/node | 24.19.5 | MIT | devDependency |
| @types/node | 26.6.12 | MIT | devDependency |
| @types/responselike | 1.0.3 | MIT | devDependency |
| @typescript/typescript-aix-ppc64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-android-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-darwin-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-darwin-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-freebsd-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-freebsd-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-arm | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-loong64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-mips64el | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-ppc64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-riscv64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-s390x | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-linux-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-netbsd-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-netbsd-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-openbsd-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-openbsd-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-sunos-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-win32-arm64 | 7.1.2 | Apache-2.0 | devDependency |
| @typescript/typescript-win32-x64 | 7.1.2 | Apache-2.0 | devDependency |
| @xmldom/xmldom | 0.8.15 | MIT | devDependency |
| abbrev | 4.0.0 | ISC | devDependency |
| agent-base | 7.1.4 | MIT | devDependency |
| ajv | 8.20.0 | MIT | devDependency |
| ansi-regex | 5.0.1 | MIT | devDependency |
| ansi-styles | 4.3.0 | MIT | devDependency |
| app-builder-lib | 26.18.0 | MIT | devDependency |
| argparse | 2.0.1 | Python-2.0 | devDependency |
| asn1js | 3.1.0 | BSD-3-Clause | devDependency |
| async | 3.2.6 | MIT | devDependency |
| async-exit-hook | 2.0.1 | MIT | devDependency |
| asynckit | 0.4.0 | MIT | devDependency |
| at-least-node | 1.0.0 | ISC | devDependency |
| aws4 | 1.13.2 | MIT | devDependency |
| balanced-match | 1.0.2 | MIT | devDependency |
| balanced-match | 1.0.2 | MIT | devDependency |
| balanced-match | 1.0.2 | MIT | devDependency |
| balanced-match | 1.0.2 | MIT | devDependency |
| balanced-match | 1.0.2 | MIT | devDependency |
| balanced-match | 4.0.4 | MIT | devDependency |
| base64-js | 1.5.1 | MIT | devDependency |
| bluebird | 3.7.2 | MIT | devDependency |
| boolean | 3.2.0 | MIT | devDependency |
| brace-expansion | 1.1.22 | MIT | devDependency |
| brace-expansion | 1.1.22 | MIT | devDependency |
| brace-expansion | 1.1.22 | MIT | devDependency |
| brace-expansion | 2.1.8 | MIT | devDependency |
| brace-expansion | 2.1.8 | MIT | devDependency |
| brace-expansion | 5.1.6 | MIT | devDependency |
| buffer-from | 1.1.2 | MIT | devDependency |
| builder-util | 26.16.0 | MIT | devDependency |
| builder-util-runtime | 9.7.0 | MIT | devDependency |
| bytestreamjs | 2.0.1 | BSD-3-Clause | devDependency |
| cacheable-lookup | 5.0.4 | MIT | devDependency |
| cacheable-request | 7.0.4 | MIT | devDependency |
| call-bind-apply-helpers | 1.0.2 | MIT | devDependency |
| chalk | 4.1.2 | MIT | devDependency |
| chownr | 3.0.0 | BlueOak-1.0.0 | devDependency |
| chromium-pickle-js | 0.2.0 | MIT | devDependency |
| ci-info | 4.3.1 | MIT | devDependency |
| ci-info | 4.5.0 | MIT | devDependency |
| cliui | 8.0.1 | ISC | devDependency |
| clone-response | 1.0.3 | MIT | devDependency |
| color-convert | 2.0.1 | MIT | devDependency |
| color-name | 1.1.4 | MIT | devDependency |
| combined-stream | 1.0.8 | MIT | devDependency |
| commander | 5.1.0 | MIT | devDependency |
| commander | 9.5.0 | MIT | devDependency |
| compare-version | 0.1.2 | MIT | devDependency |
| concat-map | 0.0.1 | MIT | devDependency |
| core-util-is | 1.0.3 | MIT | devDependency |
| cross-dirname | 0.1.0 | MIT | devDependency |
| cross-spawn | 7.1.2 | MIT | devDependency |
| debug | 4.4.3 | MIT | devDependency |
| decompress-response | 6.0.0 | MIT | devDependency |
| defer-to-connect | 2.0.1 | MIT | devDependency |
| define-data-property | 1.1.4 | MIT | devDependency |
| define-properties | 1.2.1 | MIT | devDependency |
| delayed-stream | 1.0.0 | MIT | devDependency |
| detect-node | 2.1.0 | MIT | devDependency |
| dir-compare | 4.2.0 | MIT | devDependency |
| dmg-builder | 26.18.0 | MIT | devDependency |
| dotenv | 16.6.1 | BSD-2-Clause | devDependency |
| dotenv-expand | 11.0.7 | BSD-2-Clause | devDependency |
| dunder-proto | 1.0.1 | MIT | devDependency |
| duplexer2 | 0.1.4 | BSD-3-Clause | devDependency |
| ejs | 3.1.10 | Apache-2.0 | devDependency |
| electron | 45.8.2 | MIT | devDependency |
| electron-builder | 26.18.0 | MIT | devDependency |
| electron-builder-squirrel-windows | 26.18.0 | MIT | devDependency |
| electron-publish | 26.18.0 | MIT | devDependency |
| electron-winstaller | 5.4.0 | MIT | devDependency |
| emoji-regex | 8.0.0 | MIT | devDependency |
| end-of-stream | 1.4.5 | MIT | devDependency |
| env-paths | 2.2.1 | MIT | devDependency |
| env-paths | 2.2.1 | MIT | devDependency |
| env-paths | 3.0.0 | MIT | devDependency |
| err-code | 2.0.3 | MIT | devDependency |
| es-define-property | 1.0.1 | MIT | devDependency |
| es-errors | 1.3.0 | MIT | devDependency |
| es-object-atoms | 1.1.2 | MIT | devDependency |
| es-set-tostringtag | 2.1.0 | MIT | devDependency |
| es6-error | 4.1.1 | MIT | devDependency |
| escalade | 3.2.0 | MIT | devDependency |
| escape-string-regexp | 4.0.0 | MIT | devDependency |
| exponential-backoff | 3.1.3 | Apache-2.0 | devDependency |
| fast-deep-equal | 3.1.3 | MIT | devDependency |
| fast-uri | 3.1.9 | BSD-3-Clause | devDependency |
| fdir | 6.5.0 | MIT | devDependency |
| filelist | 1.0.6 | Apache-2.0 | devDependency |
| form-data | 4.0.7 | MIT | devDependency |
| fs-extra | 10.1.0 | MIT | devDependency |
| fs-extra | 11.3.1 | MIT | devDependency |
| fs-extra | 11.4.1 | MIT | devDependency |
| fs-extra | 11.4.1 | MIT | devDependency |
| fs-extra | 7.0.1 | MIT | devDependency |
| fs-extra | 8.1.0 | MIT | devDependency |
| fs-extra | 9.1.0 | MIT | devDependency |
| fs-extra | 9.1.0 | MIT | devDependency |
| fs-extra | 9.1.0 | MIT | devDependency |
| fs.realpath | 1.0.0 | ISC | devDependency |
| function-bind | 1.1.2 | MIT | devDependency |
| get-caller-file | 2.0.5 | ISC | devDependency |
| get-intrinsic | 1.3.0 | MIT | devDependency |
| get-proto | 1.0.1 | MIT | devDependency |
| get-stream | 5.2.0 | MIT | devDependency |
| glob | 7.2.3 | ISC | devDependency |
| global-agent | 3.0.0 | BSD-3-Clause | devDependency |
| globalthis | 1.0.4 | MIT | devDependency |
| gopd | 1.2.0 | MIT | devDependency |
| got | 11.8.6 | MIT | devDependency |
| graceful-fs | 4.2.12 | BlueOak-1.0.0 | devDependency |
| has-flag | 4.0.0 | MIT | devDependency |
| has-property-descriptors | 1.0.2 | MIT | devDependency |
| has-symbols | 1.1.0 | MIT | devDependency |
| has-tostringtag | 1.0.2 | MIT | devDependency |
| hasown | 2.0.4 | MIT | devDependency |
| hosted-git-info | 4.1.0 | ISC | devDependency |
| http-cache-semantics | 4.3.0 | BSD-2-Clause | devDependency |
| http-proxy-agent | 7.0.2 | MIT | devDependency |
| http2-wrapper | 1.0.3 | MIT | devDependency |
| https-proxy-agent | 7.0.6 | MIT | devDependency |
| inflight | 1.0.6 | ISC | devDependency |
| inherits | 2.0.4 | ISC | devDependency |
| is-fullwidth-code-point | 3.0.0 | MIT | devDependency |
| isarray | 1.0.0 | MIT | devDependency |
| isbinaryfile | 4.0.10 | MIT | devDependency |
| isbinaryfile | 5.0.7 | MIT | devDependency |
| isexe | 2.0.0 | ISC | devDependency |
| isexe | 3.1.5 | BlueOak-1.0.0 | devDependency |
| isexe | 4.0.0 | BlueOak-1.0.0 | devDependency |
| jake | 10.9.4 | Apache-2.0 | devDependency |
| jiti | 2.7.0 | MIT | devDependency |
| js-yaml | 4.3.3 | MIT | devDependency |
| json-buffer | 3.0.1 | MIT | devDependency |
| json-schema-traverse | 1.0.0 | MIT | devDependency |
| json-stringify-safe | 5.0.1 | ISC | devDependency |
| json5 | 2.2.3 | MIT | devDependency |
| jsonfile | 4.0.0 | MIT | devDependency |
| jsonfile | 4.0.0 | MIT | devDependency |
| jsonfile | 6.2.1 | MIT | devDependency |
| keyv | 4.5.4 | MIT | devDependency |
| lazy-val | 1.0.5 | MIT | devDependency |
| lodash | 4.18.1 | MIT | devDependency |
| lowercase-keys | 2.0.0 | MIT | devDependency |
| lru-cache | 6.0.0 | ISC | devDependency |
| matcher | 3.0.0 | MIT | devDependency |
| math-intrinsics | 1.1.0 | MIT | devDependency |
| mime | 2.6.0 | MIT | devDependency |
| mime-db | 1.52.0 | MIT | devDependency |
| mime-types | 2.1.35 | MIT | devDependency |
| mimic-response | 1.0.1 | MIT | devDependency |
| mimic-response | 3.1.0 | MIT | devDependency |
| minimatch | 10.2.6 | BlueOak-1.0.0 | devDependency |
| minimatch | 3.1.5 | ISC | devDependency |
| minimatch | 3.1.5 | ISC | devDependency |
| minimatch | 3.1.5 | ISC | devDependency |
| minimatch | 5.1.9 | ISC | devDependency |
| minimatch | 9.0.9 | ISC | devDependency |
| minimist | 1.2.8 | MIT | devDependency |
| minipass | 7.1.3 | BlueOak-1.0.0 | devDependency |
| minizlib | 3.1.0 | MIT | devDependency |
| mkdirp | 0.5.6 | MIT | devDependency |
| ms | 2.1.3 | MIT | devDependency |
| node-abi | 4.45.0 | MIT | devDependency |
| node-api-version | 0.2.1 | MIT | devDependency |
| node-gyp | 12.4.0 | MIT | devDependency |
| node-int64 | 0.4.0 | MIT | devDependency |
| nopt | 9.0.0 | ISC | devDependency |
| normalize-url | 6.1.0 | MIT | devDependency |
| object-keys | 1.1.1 | MIT | devDependency |
| once | 1.4.0 | ISC | devDependency |
| p-cancelable | 2.1.1 | MIT | devDependency |
| p-limit | 3.1.0 | MIT | devDependency |
| path-is-absolute | 1.0.1 | MIT | devDependency |
| path-key | 3.1.1 | MIT | devDependency |
| pe-library | 0.4.1 | MIT | devDependency |
| picocolors | 1.1.1 | ISC | devDependency |
| picomatch | 4.0.7 | MIT | devDependency |
| pkijs | 3.4.3 | BSD-3-Clause | devDependency |
| plist | 3.1.0 | MIT | devDependency |
| postject | 1.0.0-alpha.6 | MIT | devDependency |
| proc-log | 6.1.0 | ISC | devDependency |
| process-nextick-args | 2.0.1 | MIT | devDependency |
| progress | 2.0.3 | MIT | devDependency |
| promise-retry | 2.0.1 | MIT | devDependency |
| proper-lockfile | 4.1.2 | MIT | devDependency |
| pump | 3.0.4 | MIT | devDependency |
| pvtsutils | 1.3.6 | MIT | devDependency |
| pvutils | 1.2.0 | MIT | devDependency |
| quick-lru | 5.1.1 | MIT | devDependency |
| read-binary-file-arch | 1.0.6 | MIT | devDependency |
| readable-stream | 2.3.8 | MIT | devDependency |
| require-directory | 2.1.1 | MIT | devDependency |
| require-from-string | 2.0.2 | MIT | devDependency |
| resedit | 1.7.2 | MIT | devDependency |
| resolve-alpn | 1.2.1 | MIT | devDependency |
| responselike | 2.0.1 | MIT | devDependency |
| retry | 0.12.0 | MIT | devDependency |
| rimraf | 2.6.3 | ISC | devDependency |
| roarr | 2.15.4 | BSD-3-Clause | devDependency |
| safe-buffer | 5.1.2 | MIT | devDependency |
| sanitize-filename | 1.6.5 | WTFPL OR ISC | devDependency |
| sax | 1.8.1 | BlueOak-1.0.0 | devDependency |
| semver | 5.7.3 | ISC | devDependency |
| semver | 6.3.2 | ISC | devDependency |
| semver | 7.7.4 | ISC | devDependency |
| semver | 7.8.6 | ISC | devDependency |
| semver-compare | 1.0.0 | MIT | devDependency |
| serialize-error | 7.0.1 | MIT | devDependency |
| shebang-command | 2.0.0 | MIT | devDependency |
| shebang-regex | 3.0.0 | MIT | devDependency |
| signal-exit | 3.0.7 | ISC | devDependency |
| simple-update-notifier | 2.0.0 | MIT | devDependency |
| source-map | 0.6.1 | BSD-3-Clause | devDependency |
| source-map-support | 0.5.21 | MIT | devDependency |
| sprintf-js | 1.1.3 | BSD-3-Clause | devDependency |
| stat-mode | 1.0.0 | MIT | devDependency |
| string_decoder | 1.1.1 | MIT | devDependency |
| string-width | 4.2.3 | MIT | devDependency |
| strip-ansi | 6.0.1 | MIT | devDependency |
| sumchecker | 3.0.1 | Apache-2.0 | devDependency |
| supports-color | 7.2.0 | MIT | devDependency |
| tar | 7.5.24 | BlueOak-1.0.0 | devDependency |
| temp | 0.9.4 | MIT | devDependency |
| temp-file | 3.4.0 | MIT | devDependency |
| tiny-async-pool | 1.3.0 | MIT | devDependency |
| tinyglobby | 0.2.17 | MIT | devDependency |
| tmp | 0.2.7 | MIT | devDependency |
| tmp-promise | 3.0.3 | MIT | devDependency |
| truncate-utf8-bytes | 1.0.2 | WTFPL | devDependency |
| tslib | 2.9.1 | 0BSD | devDependency |
| type-fest | 0.13.1 | (MIT OR CC0-1.0) | devDependency |
| typescript | 7.1.2 | Apache-2.0 | devDependency |
| undici | 6.29.2 | MIT | devDependency |
| undici | 7.30.5 | MIT | devDependency |
| undici-types | 7.24.6 | MIT | devDependency |
| undici-types | 8.9.0 | MIT | devDependency |
| universalify | 0.1.2 | MIT | devDependency |
| universalify | 0.1.2 | MIT | devDependency |
| universalify | 2.0.1 | MIT | devDependency |
| unzipper | 0.12.5 | MIT | devDependency |
| utf8-byte-length | 1.0.5 | (WTFPL OR MIT) | devDependency |
| util-deprecate | 1.0.2 | MIT | devDependency |
| webcrypto-core | 1.9.2 | MIT | devDependency |
| which | 2.0.2 | ISC | devDependency |
| which | 5.0.0 | ISC | devDependency |
| which | 6.0.1 | ISC | devDependency |
| whisper.cpp | v1.9.6 (96ec4d9823e9d0211944172da35f9f29134af990) | MIT | native binary — Linux x64 bundled; Windows/macOS not bundled in packages built here |
| wrap-ansi | 7.0.0 | MIT | devDependency |
| wrappy | 1.0.2 | ISC | devDependency |
| xmlbuilder | 15.1.1 | MIT | devDependency |
| y18n | 5.0.8 | ISC | devDependency |
| yallist | 4.0.0 | ISC | devDependency |
| yallist | 5.0.0 | BlueOak-1.0.0 | devDependency |
| yargs | 17.7.3 | MIT | devDependency |
| yargs-parser | 21.1.1 | ISC | devDependency |
| yocto-queue | 0.1.0 | MIT | devDependency |
