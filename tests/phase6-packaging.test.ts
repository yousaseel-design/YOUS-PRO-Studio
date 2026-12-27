// Phase 6 packaging: pure configuration / icon / metadata checks.
// No electron-builder run, no network — these guard the packaging contract
// (unsigned-by-default, no invented update server, icon validity,
// .youspro association, bundled-assets layout) in the normal test suite.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

function projectRoot(): string {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, 'package.json')) &&
        existsSync(path.join(dir, 'assets', 'shapes'))) return dir;
    dir = path.dirname(dir);
  }
  throw new Error('project root not found');
}
const ROOT = projectRoot();
const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const build = pkg.build ?? {};

test('package identity is the 6.0.1 release', () => {
  assert.equal(pkg.version, '6.0.1');
  assert.equal(pkg.productName, 'YOUS-PRO Studio');
  assert.equal(pkg.main, 'dist/main/main.js');
  assert.ok(pkg.devDependencies?.['electron-builder'], 'electron-builder devDependency');
  assert.ok(!pkg.dependencies || Object.keys(pkg.dependencies).length === 0,
    'no runtime npm dependencies');
  for (const s of ['dist:linux', 'dist:win', 'dist:mac', 'pack:dir', 'icon', 'sbom',
    'build:win:release', 'verify:win-package', 'build:native', 'test:native']) {
    assert.ok(pkg.scripts?.[s], `script ${s}`);
  }
  assert.ok(pkg.scripts['build:native'].includes('--config Release'),
    'native build selects Release on multi-config generators');
  assert.ok(pkg.scripts['test:native'].includes('-C Release'),
    'native tests select Release on multi-config generators');
});

test('electron-builder config: association, resources, unsigned naming', () => {
  assert.match(build.appId ?? '', /^[a-z0-9]+(\.[a-z0-9-]+)+$/i);
  assert.equal(build.asar, true);
  assert.ok(build.files?.includes('dist/**'));
  const assoc = (build.fileAssociations ?? []).find((a: any) => a.ext === 'youspro');
  assert.ok(assoc, '.youspro file association');
  assert.equal(assoc.mimeType, 'application/x-youspro-project');
  const extra = build.extraResources ?? [];
  assert.ok(extra.some((e: any) => e.from === 'assets' && e.to === 'assets'),
    'shapes/fonts extraResources');
  // FFmpeg, the native engine, and Whisper are per-platform. A global
  // vendor/whisper or native/bin entry would ship wrong-platform binaries.
  const platformResources: Record<string, Array<[string, string]>> = {
    linux: [
      ['vendor/ffmpeg/linux-x64', 'ffmpeg/linux-x64'],
      ['native/bin/linux-x64', 'native/linux-x64'],
      ['vendor/whisper/linux-x64', 'whisper/linux-x64'],
    ],
    win: [
      ['vendor/ffmpeg/windows-x64', 'ffmpeg/windows-x64'],
      ['native/bin/win32-x64', 'native/win32-x64'],
      ['vendor/whisper/win32-x64', 'whisper/win32-x64'],
    ],
    mac: [
      ['vendor/ffmpeg/macos-${arch}', 'ffmpeg/macos-${arch}'],
      ['native/bin/darwin-${arch}', 'native/darwin-${arch}'],
      ['vendor/whisper/darwin-${arch}', 'whisper/darwin-${arch}'],
    ],
  };
  for (const [plat, entries] of Object.entries(platformResources)) {
    const platExtra = build[plat]?.extraResources ?? [];
    for (const [from, to] of entries) {
      assert.ok(platExtra.some((e: any) => e.from === from && e.to === to),
        `per-platform extraResources ${from} -> ${to} for ${plat}`);
    }
  }
  assert.ok(!extra.some((e: any) => e.from === 'vendor/whisper' || e.from === 'native/bin'),
    'no all-platform native/whisper extraResources');
  assert.ok(extra.some((e: any) => String(e.from).includes('THIRD-PARTY-LICENSES')),
    'licenses shipped');
  // Unsigned by default and labelled as such; no default update server.
  assert.ok(String(build.artifactName).includes('-unsigned'));
  assert.equal(build.publish, undefined, 'no publish config / no default update server');
});

test('platform targets: linux AppImage+tar.gz, win NSIS, mac dmg hardened', () => {
  const linuxTargets = (build.linux?.target ?? []).map((t: any) => t.target ?? t);
  assert.ok(linuxTargets.includes('AppImage'));
  assert.ok(linuxTargets.includes('tar.gz'));
  assert.equal(build.linux?.icon, 'build/icons');
  const winTargets = (build.win?.target ?? []).map((t: any) => t.target ?? t);
  assert.ok(winTargets.includes('nsis'));
  assert.equal(build.win?.icon, 'build/icon.ico');
  assert.equal(build.nsis?.oneClick, false);
  assert.equal(build.nsis?.allowToChangeInstallationDirectory, true);
  const macTargets = (build.mac?.target ?? []).map((t: any) => t.target ?? t);
  assert.ok(macTargets.includes('dmg'));
  assert.equal(build.mac?.icon, 'build/icon.icns');
  assert.equal(build.mac?.hardenedRuntime, true);
  assert.equal(build.mac?.notarize, false, 'notarization off until Apple credentials exist');
  assert.ok(String(build.mac?.entitlements).endsWith('entitlements.mac.plist'));
  const plist = readFileSync(path.join(ROOT, 'build', 'entitlements.mac.plist'), 'utf8');
  assert.ok(plist.includes('com.apple.security.cs.allow-jit'));
  assert.ok(plist.includes('com.apple.security.device.audio-input'));
  assert.ok(build.mac?.extendInfo?.NSMicrophoneUsageDescription);
});

function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  assert.deepEqual([...b.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    `${file} PNG signature`);
  assert.equal(b.toString('ascii', 12, 16), 'IHDR');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

test('generated icon set is valid (PNG master, ICO, ICNS, linux sizes)', () => {
  assert.deepEqual(pngSize(path.join(ROOT, 'build', 'icon.png')), { w: 1024, h: 1024 });
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    const f = path.join(ROOT, 'build', 'icons', `${size}x${size}.png`);
    assert.deepEqual(pngSize(f), { w: size, h: size }, f);
  }
  const ico = readFileSync(path.join(ROOT, 'build', 'icon.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1, 'ICO type');
  const count = ico.readUInt16LE(4);
  assert.ok(count >= 6, 'ICO entries');
  for (let i = 0; i < count; i++) {
    const off = ico.readUInt32LE(6 + i * 16 + 12);
    const len = ico.readUInt32LE(6 + i * 16 + 8);
    assert.ok(off + len <= ico.length, 'ICO entry within file');
    assert.equal(ico[off], 0x89, 'ICO entry is PNG');
  }
  const icns = readFileSync(path.join(ROOT, 'build', 'icon.icns'));
  assert.equal(icns.toString('ascii', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length, 'ICNS declared length');
  const types: string[] = [];
  for (let off = 8; off + 8 <= icns.length;) {
    types.push(icns.toString('ascii', off, off + 4));
    off += icns.readUInt32BE(off + 4);
  }
  for (const t of ['ic07', 'ic08', 'ic09', 'ic10']) assert.ok(types.includes(t), `ICNS ${t}`);
});

test('packaging scripts encode the env-only signing/update contract', () => {
  const dist = readFileSync(path.join(ROOT, 'scripts', 'dist.mjs'), 'utf8');
  for (const needle of ['CSC_LINK', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID', 'YOUS_UPDATE_URL', "'--publish', 'never'", 'generic', 'UNSIGNED']) {
    assert.ok(dist.includes(needle), `dist.mjs mentions ${needle}`);
  }
  const prep = readFileSync(path.join(ROOT, 'scripts', 'prepare-packaging.mjs'), 'utf8');
  assert.ok(prep.includes('YOUS_REQUIRE_FFMPEG'));
  assert.ok(prep.includes('YOUS_REQUIRE_NATIVE'));
  assert.ok(prep.includes('YOUS_REQUIRE_WHISPER'));
  assert.ok(prep.includes('vendor'));
  assert.ok(dist.includes('YOUS_PACK_TARGET: target'),
    'dist passes the selected target to prepare-packaging');
  assert.ok(existsSync(path.join(ROOT, 'scripts', 'generate-icon.mjs')));
  assert.ok(existsSync(path.join(ROOT, 'scripts', 'sbom.mjs')));
  const workflow = readFileSync(
    path.join(ROOT, '.github', 'workflows', 'windows-build.yml'), 'utf8');
  for (const needle of ['windows-2022', 'actions/setup-node@v4',
    'scripts/build-windows.ps1', 'YOUS_REQUIRE_NATIVE', 'actions/upload-artifact@v4']) {
    assert.ok(workflow.includes(needle), `windows workflow mentions ${needle}`);
  }
  const windowsBuild = readFileSync(
    path.join(ROOT, 'scripts', 'build-windows.ps1'), 'utf8');
  for (const needle of ['npm ci', 'npm run typecheck', 'npm test',
    'native/tests/test_protocol.py', 'scripts/build-whisper.mjs',
    'scripts/fetch-ffmpeg.mjs --platform windows-x64', 'YOUS_REQUIRE_WHISPER',
    'npm run dist:win', 'scripts/verify-windows-package.mjs']) {
    assert.ok(windowsBuild.includes(needle), `build-windows.ps1 mentions ${needle}`);
  }
  const verifyWindows = readFileSync(
    path.join(ROOT, 'scripts', 'verify-windows-package.mjs'), 'utf8');
  for (const needle of ['win-unpacked', 'yous-engine.exe', 'whisper-cli.exe',
    'denoise', 'SHA256SUMS.txt']) {
    assert.ok(verifyWindows.includes(needle), `verify-windows-package mentions ${needle}`);
  }
});

test('docs, SBOM and bundled asset metadata are present and consistent', () => {
  const doc = readFileSync(path.join(ROOT, 'docs', 'BUILD-SIGN-UPDATE.md'), 'utf8');
  for (const needle of ['CSC_LINK', 'CSC_KEY_PASSWORD', 'APPLE_TEAM_ID',
    'YOUS_UPDATE_URL', 'YOUS_REQUIRE_FFMPEG', 'غير موقّعة', 'open-file',
    'scripts/build-windows.ps1', '.github/workflows/windows-build.yml',
    'scripts/verify-windows-package.mjs']) {
    assert.ok(doc.includes(needle), `BUILD-SIGN-UPDATE.md mentions ${needle}`);
  }
  const sbom = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'SBOM.json'), 'utf8'));
  assert.equal(sbom.metadata?.component?.version, pkg.version);
  assert.ok(Array.isArray(sbom.components) && sbom.components.length > 50);
  assert.ok(sbom.components.every((c: any) => c.licenses?.length > 0),
    'every component has a license');
  assert.ok(sbom.components.some((c: any) => c.name === 'electron-builder'));
  const licenses = readFileSync(path.join(ROOT, 'docs', 'THIRD-PARTY-LICENSES.md'), 'utf8');
  assert.ok(licenses.includes('OFL') || licenses.includes('Open Font License'));

  // Bundled assets the package claims to ship.
  let shapes = 0;
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir)) {
      const p = path.join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith('.png')) shapes++;
    }
  };
  walk(path.join(ROOT, 'assets', 'shapes'));
  assert.equal(shapes, 137);
  for (const lic of ['LICENSE-cairo.txt', 'LICENSE-tajawal.txt', 'LICENSE-amiri.txt']) {
    assert.ok(existsSync(path.join(ROOT, 'assets', 'fonts', lic)), lic);
  }
});
