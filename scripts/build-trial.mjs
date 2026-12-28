// Build the single-file browser trial:
//   releases/YOUS-PRO-Studio-6.0.1-Trial-index.html
// Run after `npm run build` (or via `npm run build:trial`). It bundles the
// compiled renderer+core ES modules into one inline module, embeds the
// 137 user shape stickers and the OFL fonts as data URLs, injects the
// browser adapter (scripts/trial-browser.js) as window.yous, and adds a
// sample project + trial banner + small-screen CSS. The Electron build and
// its sources are not modified; trial-only patches apply to the bundle text.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const webRoot = join(root, 'dist', 'web');
if (!existsSync(join(webRoot, 'renderer', 'main.js'))) {
  console.log('dist/web missing — running npm run build first');
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });
}

// ---------------------------------------------------------- module bundle
const modules = new Map();
function moduleId(absPath) { return relative(webRoot, absPath).split('\\').join('/'); }
function loadModule(absPath) {
  const id = moduleId(absPath);
  if (modules.has(id)) return id;
  modules.set(id, { code: '', exported: [] }); // cycle-safe placeholder
  let code = readFileSync(absPath, 'utf8');
  const deps = [];
  const importedNames = new Set();
  code = code.replace(
    /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?$/gm,
    (_m, names, spec) => {
      const depId = loadModule(resolve(dirname(absPath), spec));
      deps.push(depId);
      const bindings = names.split(',').map((s) => s.trim()).filter(Boolean)
        .map((n) => n.replace(/\s+as\s+/, ': ')).join(', ');
      for (const n of names.split(',').map((s) => s.trim()).filter(Boolean)) {
        importedNames.add(n.split(/\s+as\s+/).pop());
      }
      return `const { ${bindings} } = __require(${JSON.stringify(depId)});`;
    });
  if (/^import\s/m.test(code)) throw new Error(`unhandled import form in ${id}`);
  const exported = [];
  code = code.replace(/^export\s*\{([^}]*)\}\s*from\s*'([^']+)';?$/gm,
    (_m, names, spec) => {
      const depId = loadModule(resolve(dirname(absPath), spec));
      const parts = names.split(',').map((s) => s.trim()).filter(Boolean);
      const fresh = parts.filter((part) => !importedNames.has(part.split(/\s+as\s+/).pop()));
      for (const part of parts) exported.push(part.split(/\s+as\s+/).pop());
      if (!fresh.length) return '';
      const bindings = fresh.map((n) => n.replace(/\s+as\s+/, ': ')).join(', ');
      return `const { ${bindings} } = __require(${JSON.stringify(depId)});`;
    });
  code = code.replace(/^export\s+(async\s+function|function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_m, kind, name) => { exported.push(name); return `${kind} ${name}`; });
  code = code.replace(/^export\s*\{([^}]*)\};?$/gm, (_m, names) => {
    for (const part of names.split(',').map((s) => s.trim()).filter(Boolean)) {
      const [local, alias] = part.split(/\s+as\s+/);
      exported.push(alias ? `${alias}: ${local}` : local);
    }
    return '';
  });
  if (/^export\s/m.test(code)) throw new Error(`unhandled export form in ${id}`);
  modules.set(id, { code, exported });
  return id;
}
const entryId = loadModule(join(webRoot, 'renderer', 'main.js'));

// Trial-only patches on the bundled text (Electron sources untouched).
function patch(id, fn) {
  const mod = modules.get(id);
  if (!mod) throw new Error(`missing module ${id}`);
  mod.code = fn(mod.code);
}
patch('renderer/generated.js', (code) => code.replace(
  /const assetUrl = \(rel\) => new URL\(`\.\.\/assets\/\$\{rel\}`, import\.meta\.url\)\.href;/,
  'const assetUrl = (rel) => window.__YOUS_ASSETS__[rel] || "";'));
patch('renderer/mediaPool.js', (code) => code
  .replace(/`app:\/\/media\/\$\{assetId\}(\?proxy=1)?`/g, 'window.__YOUS_MEDIA_URL__(assetId)')
  .replace(/img\.crossOrigin = 'anonymous';/g, '')
  .replace(/audio\.crossOrigin = 'anonymous';/g, '')
  .replace(/video\.crossOrigin = 'anonymous';/g, ''));
patch('renderer/main.js', (code) => code
  .replace(
    /const assetUrl59 = \(rel\) => new URL\(`\.\.\/assets\/\$\{rel\}`, import\.meta\.url\)\.href;/,
    'const assetUrl59 = (rel) => window.__YOUS_ASSETS__[rel] || "";')
  .replace('`تحقق ffprobe: ', '`تصدير متصفح تجريبي: ')
  .replace('وتم التحقق منه', 'ونُزّل إلى جهازك')
  .replace('void initPreferences();',
    'window.__YOUS_DEFAULT_PREFS__ = defaultPreferences();\nvoid initPreferences();')
  .replace(/\nrender\(\);\nzoomFit\(\);/, `
render();
zoomFit();
// ---- browser-trial sample project (injected by build-trial.mjs) ----
try {
  loadProject(makeProject('مشروع تجريبي'), 'مشروع عينة جاهز للتجربة');
  addBackgroundClip({ type: 'gradient', color1: '#0f172a', color2: '#2563eb', angle: 135 }, 'أزرق ليلي');
  addShapeClip('031_heart');
  addTextPreset('title');
  features51.addMotion('bar');
  features52.addParticles52('embers');
  features52.addVector52();
  run('كابشن عينة', (s) => setCaptionCues(s, [{
    id: newId(), startMs: 300, endMs: 4200,
    text: 'مرحباً بك في نسخة تجربة المتصفح',
  }]));
  setPlayhead(Math.round(fps() * 1.2));
  store.markSaved();
  render();
  zoomFit();
  setStatus('مشروع عينة 5.6: خلفية + قلب من أشكالك + نص عربي + موشن + جسيمات وشكل متجهي — جرّب تبويب «محتوى 5.2» (120 قالباً) وانقر بزر الفأرة الأيمن على مقطع لقائمة الإجراءات');
} catch (e) { setStatus('تعذر إنشاء مشروع العينة: ' + errText(e), true); }
window.__YOUS_TRIAL_READY__ = true;`));

const bundle = [
  'const __modules = {}; const __cache = {};',
  'function __require(id) {',
  '  if (__cache[id]) return __cache[id];',
  '  const exports = {}; __cache[id] = exports;',
  '  __modules[id](exports); return exports;',
  '}',
  ...[...modules.entries()].map(([id, mod]) =>
    `__modules[${JSON.stringify(id)}] = function (__exports) {\n${mod.code}\n` +
    `Object.assign(__exports, { ${mod.exported.join(', ')} });\n};`),
  `__require(${JSON.stringify(entryId)});`,
].join('\n');
if (bundle.includes('app://media')) throw new Error('bundle still references app://media');
if (bundle.includes('import.meta')) throw new Error('bundle still references import.meta');

// ---------------------------------------------------------- embedded assets
const assets = {};
let shapeCount = 0;
function embed(dir, prefix, mime) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) embed(abs, `${prefix}${entry.name}/`, mime);
    else if (/\.(png|woff2)$/.test(entry.name)) {
      assets[prefix + entry.name] =
        `data:${mime};base64,${readFileSync(abs).toString('base64')}`;
      if (prefix.startsWith('shapes/')) shapeCount++;
    }
  }
}
embed(join(root, 'assets', 'shapes'), 'shapes/', 'image/png');
embed(join(root, 'assets', 'fonts'), 'fonts/', 'font/woff2');
if (shapeCount !== 137) throw new Error(`expected 137 shapes, embedded ${shapeCount}`);
const licenses = ['LICENSE-cairo.txt', 'LICENSE-tajawal.txt', 'LICENSE-amiri.txt']
  .map((f) => `<!-- ${f}\n${readFileSync(join(root, 'assets', 'fonts', f), 'utf8')}\n-->`)
  .join('\n');

// ---------------------------------------------------------- html assembly
let html = readFileSync(join(root, 'src', 'renderer', 'index.html'), 'utf8');
const css = readFileSync(join(root, 'src', 'renderer', 'styles.css'), 'utf8');
const trialCss = `
/* ---- browser trial: small banner + touch/small-screen (5.6) ---- */
#electron-warning { font-size: 12.5px; }
button { min-height: 32px; }
@media (pointer: coarse) { button { min-height: 38px; } }
#topbar { flex-wrap: nowrap; }
.top-actions { flex-wrap: nowrap; }
@media (max-width: 900px) {
  body { overflow-y: auto; overflow-x: hidden; }
  html { overflow-x: hidden; }
  #topbar, #workspace-bar, #timeline-panel { max-width: 100vw; }
  #workspace { flex-direction: column; overflow-y: auto; }
  #library-panel, #inspector-panel { flex: none; max-height: 46vh; }
  #preview-panel { flex: none; min-height: 52vh; }
  #project-name { width: 150px; }
  #timeline-panel { min-height: 240px; }
  button { min-height: 42px; padding: 8px 12px; }
  input, select, textarea { min-height: 38px; }
}
/* ---- 5.4: 390px phones — toolbar wraps, no horizontal overflow ---- */
@media (max-width: 480px) {
  #timeline-toolbar { flex-wrap: wrap; }
  .ui54-zoom-group { order: 99; }
  #project-name { width: 120px; }
  .top-actions { gap: 4px; }
}`;
const shim = readFileSync(join(root, 'scripts', 'trial-browser.js'), 'utf8');
const trialShell = `
<script>
(() => {
  const disableByText = (texts, reason) => {
    for (const btn of document.querySelectorAll('button')) {
      if (texts.some((t) => btn.textContent.includes(t)) && !btn.disabled) {
        btn.disabled = true; btn.title = reason;
      }
    }
  };
  // Assigns a label only when the app replaced it. The language layer edits
  // the same text node in place, so its translation is left alone.
  const setText = (el, text) => {
    if (el.__label57 && el.firstChild === el.__label57) return;
    el.textContent = text;
    el.__label57 = el.firstChild;
  };
  const apply = () => {
    const banner = document.getElementById('electron-warning');
    if (banner) {
      let dismissed = false;
      try {
        dismissed = localStorage.getItem('yous-trial-banner-dismissed56-v1') === '1';
      } catch { dismissed = false; }
      banner.hidden = dismissed;
      const bannerText = 'تجربة متصفح: التحرير والنصوص والأشكال والقوالب واللون والصوت والحركة والكابشن واستيراد الوسائط وWebM تعمل هنا؛ '
        + 'MP4/FFmpeg وWhisper والبروكسي والتتبع والتثبيت وقياس الجهارة الكامل في النسخة الكاملة Electron.';
      const textEl = document.getElementById('electron-warning-text');
      if (textEl) {
        textEl.dataset.trial56 = '1';
        setText(textEl, bannerText);
        if (textEl.title !== bannerText) textEl.title = bannerText;
      }
    }
    const proxyCheck = document.getElementById('chk-use-proxy');
    if (proxyCheck) { proxyCheck.checked = false; proxyCheck.disabled = true;
      proxyCheck.title = 'البروكسي غير متاح في نسخة تجربة المتصفح'; }
    const clearProxy = document.getElementById('btn-clear-proxy');
    if (clearProxy) { clearProxy.disabled = true;
      clearProxy.title = 'البروكسي غير متاح في نسخة تجربة المتصفح'; }
    const format = document.getElementById('export-format');
    if (format) {
      for (const opt of format.options) {
        if (['mp4', 'mov', 'gif', 'wav', 'mp3'].includes(opt.value)) {
          opt.disabled = true;
          const label = opt.value.toUpperCase() + ' — في النسخة الكاملة فقط';
          setText(opt, label);
        }
        if (opt.value === 'webm') setText(opt, 'WebM · تصدير متصفح تجريبي');
      }
      format.value = 'webm';
    }
    const queue = document.getElementById('btn-export-queue');
    if (queue) setText(queue, 'تصدير WebM تجريبي وتنزيله');
    disableByText(['إنشاء وكيل', 'Create proxy'], 'البروكسي غير متاح في نسخة تجربة المتصفح');
    disableByText(['تشغيل التتبع', 'Run tracking'], 'التتبع غير متاح في نسخة تجربة المتصفح — في النسخة الكاملة Electron');
    disableByText(['تحليل وتثبيت', 'Analyze and stabilize'], 'التثبيت غير متاح في نسخة تجربة المتصفح — في النسخة الكاملة Electron');
    disableByText(['مسح كاش البروكسي', 'مسح كاش التحليل', 'Clear Proxy Cache', 'Clear proxy cache', 'Clear analysis cache', 'Clear Analysis Cache'],
      'لا كاش سطح مكتب في نسخة تجربة المتصفح');
  };
  apply();
  new MutationObserver(apply).observe(document.body, { childList: true, subtree: true });
})();
</script>`;

html = html
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/,
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
    + 'script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; '
    + 'img-src data: blob:; media-src data: blob:; font-src data:; '
    + 'connect-src blob: data:; worker-src blob:; base-uri \'none\'; form-action \'none\'">')
  .replace(/<title>YOUS-PRO Studio [^<]*<\/title>/,
    '<title>YOUS-PRO Studio 6.0.1 — نسخة تجربة متصفح</title>')
  .replace('<link rel="stylesheet" href="./styles.css">',
    `<style>\n${css}\n${trialCss}\n</style>`)
  .replace('<script type="module" src="./main.js"></script>',
    `<script>window.__YOUS_ASSETS__ = ${JSON.stringify(assets)};</script>\n`
    + `<script>\n${shim}\n</script>\n`
    + `<script type="module">\n${bundle.replace(/<\/script/g, '<\\/script')}\n</script>\n`
    + trialShell)
  .replace('</body>', `${licenses}\n</body>`);

const outDir = join(root, '..', 'releases');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, 'YOUS-PRO-Studio-6.0.1-Trial-index.html');
writeFileSync(outPath, html);
const trialDir = join(outDir, 'trial');
mkdirSync(trialDir, { recursive: true });
writeFileSync(join(trialDir, 'index.html'), html);
const bytes = Buffer.byteLength(html);
const sha = createHash('sha256').update(html).digest('hex');
console.log(`trial: ${outPath}`);
console.log(`size: ${bytes} bytes (${(bytes / 1024 / 1024).toFixed(2)} MB)`);
console.log(`sha256: ${sha}`);
console.log(`embedded shapes: ${shapeCount}, assets total: ${Object.keys(assets).length}`);
