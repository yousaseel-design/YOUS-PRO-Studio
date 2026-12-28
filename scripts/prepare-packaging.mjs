// Pre-packaging checks run by scripts/dist.mjs before electron-builder.
//
// 1. Icon: regenerates build/icon.* if the master PNG is missing.
// 2. Licenses/SBOM: regenerates docs/THIRD-PARTY-LICENSES.md + docs/SBOM.json
//    if missing (they are shipped via extraResources).
// 3. Bundled ffmpeg: electron-builder copies only the target platform's
//    vendor/ffmpeg/<target>/ directory into resources/ffmpeg/<target>/
//    (per-platform extraResources in package.json). The binaries are fetched
//    separately by scripts/fetch-ffmpeg.mjs (for example
//    vendor/ffmpeg/linux-x64/ffmpeg or vendor/ffmpeg/windows-x64/ffmpeg.exe).
//    - Development packaging without them must not fail: a clearly named
//      placeholder file is created so the extraResources source exists,
//      and a loud warning is printed. The app then falls back to ffmpeg
//      on PATH (or reports it missing) at runtime.
//    - Release packaging sets YOUS_REQUIRE_FFMPEG=1: missing binaries
//      abort the build instead of silently shipping without ffmpeg.
// 4. Native engine + Whisper: when YOUS_PACK_TARGET names a platform, the
//    matching yous-engine and whisper-cli binaries are checked. Development
//    packaging warns and continues; release packaging sets
//    YOUS_REQUIRE_NATIVE=1 and/or YOUS_REQUIRE_WHISPER=1 to abort instead
//    of silently shipping a package with those features unavailable.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLACEHOLDER = join(root, 'vendor', 'ffmpeg', 'README-FFMPEG-MISSING.txt');
const HOST_ENGINE_KEY = `${process.platform}-${process.arch}`;
const HOST_FFMPEG_KEY = process.platform === 'win32'
  ? `windows-${process.arch}`
  : process.platform === 'darwin'
    ? `macos-${process.arch}`
    : `linux-${process.arch}`;
const HOST_FFMPEG_PLACEHOLDER = join(
  root, 'vendor', 'ffmpeg', HOST_FFMPEG_KEY, 'README-FFMPEG-MISSING.txt');

function runScript(name) {
  const r = spawnSync(process.execPath, [join(root, 'scripts', name)], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`prepare-packaging: scripts/${name} failed`);
    process.exit(r.status ?? 1);
  }
}

if (!existsSync(join(root, 'build', 'icon.png'))) runScript('generate-icon.mjs');
if (!existsSync(join(root, 'docs', 'THIRD-PARTY-LICENSES.md')) ||
    !existsSync(join(root, 'docs', 'SBOM.json'))) {
  runScript('sbom.mjs');
}

function findFfmpegBinaries(dir, found = []) {
  if (!existsSync(dir)) return found;
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) findFfmpegBinaries(p, found);
    else if (/^ff(mpeg|probe)(\.exe)?$/.test(entry)) found.push(p);
  }
  return found;
}

// 5.3: when dist.mjs passes YOUS_PACK_TARGET, require the *target* platform's
// binaries (linux-x64 / windows-x64 / macos-x64+macos-arm64), not just any.
const PACK_TARGET = process.env.YOUS_PACK_TARGET || '';
const TARGET_KEYS = PACK_TARGET === 'linux' ? ['linux-x64']
  : PACK_TARGET === 'win' ? ['windows-x64']
  : PACK_TARGET === 'mac' ? ['macos-x64', 'macos-arm64'] : [];
// Per-platform extraResources sources must exist even in development
// packaging; an empty target directory is explicit and lets the runtime
// fall back/report missing instead of failing inside electron-builder.
for (const key of TARGET_KEYS.length > 0 ? TARGET_KEYS : [HOST_FFMPEG_KEY]) {
  mkdirSync(join(root, 'vendor', 'ffmpeg', key), { recursive: true });
}
function targetBinaries() {
  const all = [];
  for (const key of TARGET_KEYS) {
    const exe = key.startsWith('windows') ? '.exe' : '';
    const ff = join(root, 'vendor', 'ffmpeg', key, `ffmpeg${exe}`);
    const fp = join(root, 'vendor', 'ffmpeg', key, `ffprobe${exe}`);
    if (existsSync(ff) && existsSync(fp)) all.push(ff, fp);
  }
  return all;
}
const binaries = TARGET_KEYS.length > 0 ? targetBinaries()
  : findFfmpegBinaries(join(root, 'vendor', 'ffmpeg'));
if (TARGET_KEYS.length > 0 && binaries.length < TARGET_KEYS.length * 2) {
  console.error(
    `prepare-packaging: YOUS_PACK_TARGET=${PACK_TARGET} requires ffmpeg+ffprobe under ` +
    `vendor/ffmpeg/${TARGET_KEYS.join(' and ')}. Run scripts/fetch-ffmpeg.mjs for each. ` +
    'Aborting release build.');
  process.exit(1);
}
if (binaries.length > 0) {
  if (existsSync(PLACEHOLDER)) rmSync(PLACEHOLDER);
  if (existsSync(HOST_FFMPEG_PLACEHOLDER)) rmSync(HOST_FFMPEG_PLACEHOLDER);
  console.log(`prepare-packaging: bundled ffmpeg found (${binaries.length} binaries under vendor/ffmpeg/)`);
} else if (process.env.YOUS_REQUIRE_FFMPEG === '1') {
  console.error(
    'prepare-packaging: YOUS_REQUIRE_FFMPEG=1 but no ffmpeg/ffprobe binaries under ' +
    'vendor/ffmpeg/<platform>/. Run scripts/fetch-ffmpeg.mjs first. Aborting release build.',
  );
  process.exit(1);
} else {
  mkdirSync(join(root, 'vendor', 'ffmpeg', HOST_FFMPEG_KEY), { recursive: true });
  writeFileSync(HOST_FFMPEG_PLACEHOLDER,
    'Bundled ffmpeg was NOT present when this package was built.\n' +
    'This is a development package: the app falls back to ffmpeg/ffprobe on PATH.\n' +
    'Release builds must run scripts/fetch-ffmpeg.mjs and set YOUS_REQUIRE_FFMPEG=1.\n');
  writeFileSync(PLACEHOLDER,
    'Bundled ffmpeg was NOT present when this package was built.\n' +
    'This is a development package: the app falls back to ffmpeg/ffprobe on PATH.\n' +
    'Release builds must run scripts/fetch-ffmpeg.mjs and set YOUS_REQUIRE_FFMPEG=1.\n');
  console.warn(
    'prepare-packaging: WARNING no bundled ffmpeg under vendor/ffmpeg/ — ' +
    'packaging anyway (development package, placeholder marker included). ' +
    'Set YOUS_REQUIRE_FFMPEG=1 for release builds.',
  );
}

// 6.0.1: target-specific native engine and Whisper checks. The source tree
// ships placeholder READMEs under native/bin/<platform>/, so existence of a
// directory is not enough: the actual executable must exist and be non-empty.
function isNonEmptyFile(p) {
  return existsSync(p) && statSync(p).isFile() && statSync(p).size > 0;
}
const ENGINE_TARGETS = PACK_TARGET === 'linux'
  ? [{ key: 'linux-x64', nativeExe: 'yous-engine', whisperExe: 'whisper-cli' }]
  : PACK_TARGET === 'win'
    ? [{ key: 'win32-x64', nativeExe: 'yous-engine.exe', whisperExe: 'whisper-cli.exe' }]
    : PACK_TARGET === 'mac'
      ? [
          { key: 'darwin-x64', nativeExe: 'yous-engine', whisperExe: 'whisper-cli' },
          { key: 'darwin-arm64', nativeExe: 'yous-engine', whisperExe: 'whisper-cli' },
        ]
      : [];
const ENGINE_DIR_TARGETS = ENGINE_TARGETS.length > 0
  ? ENGINE_TARGETS
  : [{ key: HOST_ENGINE_KEY }];
for (const t of ENGINE_DIR_TARGETS) {
  mkdirSync(join(root, 'native', 'bin', t.key), { recursive: true });
  mkdirSync(join(root, 'vendor', 'whisper', t.key), { recursive: true });
}
const missingNative = [];
const missingWhisper = [];
for (const t of ENGINE_TARGETS) {
  const nativeRel = `native/bin/${t.key}/${t.nativeExe}`;
  const whisperRel = `vendor/whisper/${t.key}/${t.whisperExe}`;
  if (!isNonEmptyFile(join(root, 'native', 'bin', t.key, t.nativeExe))) {
    missingNative.push(nativeRel);
  }
  if (!isNonEmptyFile(join(root, 'vendor', 'whisper', t.key, t.whisperExe))) {
    missingWhisper.push(whisperRel);
  }
}
if (missingNative.length > 0) {
  const message =
    `prepare-packaging: missing native engine for YOUS_PACK_TARGET=${PACK_TARGET}: ` +
    `${missingNative.join(', ')}. Build it with CMake/MSVC and place it at that path.`;
  if (process.env.YOUS_REQUIRE_NATIVE === '1') {
    console.error(`${message} Aborting release build.`);
    process.exit(1);
  }
  console.warn(`${message} Packaging anyway (development package). ` +
    'Set YOUS_REQUIRE_NATIVE=1 for release builds.');
} else if (ENGINE_TARGETS.length > 0) {
  console.log(`prepare-packaging: native engine found for ${PACK_TARGET}`);
}
const whisperPlaceholder = join(root, 'vendor', 'whisper', 'README-WHISPER-MISSING.txt');
if (missingWhisper.length > 0) {
  const message =
    `prepare-packaging: missing Whisper engine for YOUS_PACK_TARGET=${PACK_TARGET}: ` +
    `${missingWhisper.join(', ')}. Build it with scripts/build-whisper.mjs on the target OS.`;
  if (process.env.YOUS_REQUIRE_WHISPER === '1') {
    console.error(`${message} Aborting release build.`);
    process.exit(1);
  }
  mkdirSync(join(root, 'vendor', 'whisper'), { recursive: true });
  for (const t of ENGINE_TARGETS) {
    if (!isNonEmptyFile(join(root, 'vendor', 'whisper', t.key, t.whisperExe))) {
      writeFileSync(join(root, 'vendor', 'whisper', t.key, 'README-WHISPER-MISSING.txt'),
        'Bundled whisper-cli was NOT present when this package was built.\n' +
        'Transcription reports ENGINE_MISSING until a real whisper-cli is bundled.\n' +
        'Release builds must run scripts/build-whisper.mjs and set YOUS_REQUIRE_WHISPER=1.\n');
    }
  }
  writeFileSync(whisperPlaceholder,
    'Bundled whisper-cli was NOT present when this package was built.\n' +
    'Transcription reports ENGINE_MISSING until a real whisper-cli is bundled.\n' +
    'Release builds must run scripts/build-whisper.mjs and set YOUS_REQUIRE_WHISPER=1.\n');
  console.warn(`${message} Packaging anyway (development package, placeholder marker included). ` +
    'Set YOUS_REQUIRE_WHISPER=1 for release builds.');
} else if (ENGINE_TARGETS.length > 0) {
  if (existsSync(whisperPlaceholder)) rmSync(whisperPlaceholder);
  for (const t of ENGINE_TARGETS) {
    const marker = join(root, 'vendor', 'whisper', t.key, 'README-WHISPER-MISSING.txt');
    if (existsSync(marker)) rmSync(marker);
  }
  console.log(`prepare-packaging: Whisper engine found for ${PACK_TARGET}`);
} else {
  // pack:dir copies only the host platform's whisper directory. Warn and
  // mark it explicitly when the host engine has not been built yet.
  const hostWhisperExe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const hostMarker = join(
    root, 'vendor', 'whisper', HOST_ENGINE_KEY, 'README-WHISPER-MISSING.txt');
  if (!isNonEmptyFile(join(root, 'vendor', 'whisper', HOST_ENGINE_KEY, hostWhisperExe))) {
    mkdirSync(join(root, 'vendor', 'whisper', HOST_ENGINE_KEY), { recursive: true });
    writeFileSync(hostMarker,
      'Bundled whisper-cli was NOT present when this package was built.\n' +
      'Transcription reports ENGINE_MISSING until a real whisper-cli is bundled.\n');
    writeFileSync(whisperPlaceholder,
      'Bundled whisper-cli was NOT present when this package was built.\n' +
      'Transcription reports ENGINE_MISSING until a real whisper-cli is bundled.\n');
    console.warn('prepare-packaging: WARNING no host whisper-cli; ' +
      'created a placeholder marker for development packaging.');
  } else {
    if (existsSync(whisperPlaceholder)) rmSync(whisperPlaceholder);
    if (existsSync(hostMarker)) rmSync(hostMarker);
  }
}
