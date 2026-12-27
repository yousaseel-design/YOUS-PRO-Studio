// Generates a simplified SBOM + third-party license list from
// package-lock.json (no network, no extra dependencies):
//   docs/SBOM.json                  CycloneDX-flavoured component list
//   docs/THIRD-PARTY-LICENSES.md    human-readable table (shipped in the
//                                   package via extraResources)
// YOUS-PRO Studio has NO runtime npm dependencies: everything in the lock
// file is a devDependency (Electron, TypeScript, electron-builder and
// their trees). The shipped app contains the Electron runtime itself
// (MIT; Chromium notices ship inside the package as
// LICENSES.chromium.html), the bundled OFL fonts, and the user-supplied
// shape stickers (no license stated in the supplied pack).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));

const components = [];
for (const [path, entry] of Object.entries(lock.packages ?? {})) {
  if (!path.startsWith('node_modules/') || !entry.version) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
  let license = entry.license ?? null;
  if (!license) {
    try {
      const depPkg = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'));
      license = typeof depPkg.license === 'string' ? depPkg.license
        : depPkg.license?.type ?? null;
    } catch { /* not installed (optional/platform dep) */ }
  }
  components.push({
    type: 'library',
    name,
    version: entry.version,
    purl: `pkg:npm/${name.replace('@', '%40')}@${entry.version}`,
    licenses: license ? [{ license: { id: license } }] : [],
    hashes: entry.integrity
      ? [{ alg: entry.integrity.startsWith('sha512-') ? 'SHA-512' : 'SHA-1', content: entry.integrity }]
      : [],
    properties: [
      { name: 'yous:scope', value: entry.dev ? 'devDependency' : 'runtime' },
      ...(entry.resolved ? [{ name: 'yous:resolved', value: entry.resolved }] : []),
    ],
  });
}
// Non-npm native component: whisper.cpp (MIT), the local transcription
// engine. It is NOT in package-lock.json, so it must be added here in the
// generator — never hand-edited into docs/SBOM.json: a hand-added entry
// without a CycloneDX `licenses` array fails the packaging test
// ("every component has a license") and is lost on regeneration.
// Source: ggerganov/whisper.cpp (upstream, now ggml-org/whisper.cpp),
// tag v1.9.6, commit 96ec4d9823e9d0211944172da35f9f29134af990.
// Bundling status is per-platform and honest: the Linux x64 whisper-cli
// binary is bundled in packages built here; Windows/macOS binaries are
// NOT bundled here (README placeholder in vendor/whisper/<platform>/,
// build per scripts/build-whisper.mjs). Models are never shipped.
const WHISPER_TAG = 'v1.9.6';
const WHISPER_COMMIT = '96ec4d9823e9d0211944172da35f9f29134af990';
const whisperCli = join(root, 'vendor', 'whisper', 'linux-x64', 'whisper-cli');
let recordedWhisperCliSha256 = null;
try {
  const existingSbom = JSON.parse(readFileSync(join(root, 'docs', 'SBOM.json'), 'utf8'));
  const existingWhisper = (existingSbom.components ?? [])
    .find((c) => c.name === 'whisper.cpp');
  recordedWhisperCliSha256 = (existingWhisper?.properties ?? [])
    .find((p) => p.name === 'yous:linux-x64-whisper-cli-sha256')?.value ?? null;
} catch { /* first generation: no recorded hash yet */ }
const whisperCliSha256 = existsSync(whisperCli)
  ? createHash('sha256').update(readFileSync(whisperCli)).digest('hex')
  : recordedWhisperCliSha256;
components.push({
  type: 'library',
  name: 'whisper.cpp',
  version: `${WHISPER_TAG} (${WHISPER_COMMIT})`,
  purl: `pkg:github/ggml-org/whisper.cpp@${WHISPER_TAG}`,
  externalReferences: [{ type: 'vcs', url: 'https://github.com/ggml-org/whisper.cpp' }],
  licenses: [{ license: { id: 'MIT' } }],
  hashes: [],
  properties: [
    { name: 'yous:scope', value: 'native binary — Linux x64 bundled; Windows/macOS not bundled in packages built here' },
    { name: 'yous:source', value: `ggerganov/whisper.cpp ${WHISPER_TAG} (${WHISPER_COMMIT})` },
    { name: 'yous:purpose', value: 'Local speech transcription engine (whisper-cli)' },
    ...(whisperCliSha256
      ? [{ name: 'yous:linux-x64-whisper-cli-sha256', value: whisperCliSha256 }]
      : []),
  ],
});
components.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.5',
  version: 1,
  metadata: {
    component: {
      type: 'application',
      name: pkg.productName ?? pkg.name,
      version: pkg.version,
      licenses: [{ license: { name: pkg.license } }],
    },
    properties: [
      { name: 'yous:generatedBy', value: 'scripts/sbom.mjs from package-lock.json' },
      { name: 'yous:runtimeNpmDependencies', value: 'none' },
    ],
  },
  components,
};

mkdirSync(join(root, 'docs'), { recursive: true });
writeFileSync(join(root, 'docs', 'SBOM.json'), JSON.stringify(sbom, null, 2) + '\n');

const byLicense = new Map();
for (const c of components) {
  const lic = c.licenses[0]?.license.id ?? 'UNKNOWN';
  byLicense.set(lic, (byLicense.get(lic) ?? 0) + 1);
}
const lines = [
  '# تراخيص الطرف الثالث — YOUS-PRO Studio',
  '',
  `الإصدار: ${pkg.version} · مولّد آلياً بـ\`scripts/sbom.mjs\` من \`package-lock.json\` (لا يُحرَّر يدوياً).`,
  '',
  '## ما يُشحن فعلياً داخل الحزمة',
  '',
  '- **Electron** (MIT) ومكوّنات Chromium: إشعاراتها داخل الحزمة في `LICENSES.chromium.html` و`LICENSE.electron.txt`.',
  '- **خطوط Cairo وTajawal وAmiri**: SIL Open Font License 1.1 — ملفات `LICENSE-*.txt` بجانب الخطوط في `assets/fonts/` (وداخل الحزمة).',
  '- **أشكال Word_Shapes_2** (137 PNG): حزمة أرفقها صاحب المشروع؛ لا يذكر ملف الحزمة ترخيصاً، ولا يُدّعى ترخيص غير مذكور.',
  '- **ffmpeg/ffprobe المضمّنة** (عند توفرها في `vendor/ffmpeg/`): ترخيصها بحسب بناء الثنائيات المجلوبة (عادة LGPL/GPL) — يوثّقه سكربت الجلب مع البصمات، ويجب مراجعته قبل أي توزيع.',
  '- **whisper.cpp v1.9.6 (تفريغ 5.3)**: MIT (ggerganov/whisper.cpp، المنبع الحالي ggml-org/whisper.cpp) — ثنائي whisper-cli لـLinux x64 مضمّن في حزمة Linux المبنية هنا؛ ثنائيات Windows/macOS غير مضمّنة في الحزم المبنية هنا (ملف README يشرح الغياب في كل حزمة، والبناء عبر `scripts/build-whisper.mjs`). نماذج ggml لا تُشحن داخل أي حزمة — تُنزّل اختيارياً بطلب صريح من مستودع HuggingFace الرسمي مع تحقق SHA-256.',
  '- **لا تبعيات npm وقت تشغيل**: كل ما في القائمة أدناه devDependencies (بناء واختبار فقط) ولا يدخل كودها في التطبيق المشحون عدا Electron نفسه.',
  '',
  '## ملخص تراخيص تبعيات التطوير',
  '',
  '| الترخيص | عدد الحزم |',
  '|---|---|',
  ...[...byLicense.entries()].sort((a, b) => b[1] - a[1])
    .map(([lic, n]) => `| ${lic} | ${n} |`),
  '',
  `## القائمة الكاملة (${components.length} حزمة)`,
  '',
  '| الحزمة | الإصدار | الترخيص | النطاق |',
  '|---|---|---|---|',
  ...components.map((c) =>
    `| ${c.name} | ${c.version} | ${c.licenses[0]?.license.id ?? 'UNKNOWN'} | ${c.properties[0].value} |`),
  '',
];
writeFileSync(join(root, 'docs', 'THIRD-PARTY-LICENSES.md'), lines.join('\n'));
console.log(`sbom: docs/SBOM.json + docs/THIRD-PARTY-LICENSES.md (${components.length} components)`);
