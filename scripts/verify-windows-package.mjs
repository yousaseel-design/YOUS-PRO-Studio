#!/usr/bin/env node
// Verify a Windows package produced by `npm run dist:win`.
//
// Structural checks always run: installer presence, win-unpacked resources,
// target-only FFmpeg/native/Whisper binaries, SBOM version, licenses, and
// the 137 bundled shapes. Execution checks run only on Windows (or are
// skipped with --skip-exec): yous-engine info + denoise bench, FFmpeg,
// FFprobe, and whisper-cli.
//
// Usage: node scripts/verify-windows-package.mjs [--release-dir DIR]
//        [--skip-exec]
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
let releaseDir = path.join(root, 'release');
let skipExec = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--release-dir') releaseDir = path.resolve(args[++i]);
  else if (args[i] === '--skip-exec') skipExec = true;
  else throw new Error(`unknown argument: ${args[i]}`);
}

const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail: detail ?? '' });
  } catch (error) {
    results.push({ name, ok: false, detail: String(error?.message ?? error).slice(0, 500) });
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function nonEmptyFile(file) {
  assert(existsSync(file), `missing: ${file}`);
  const stat = statSync(file);
  assert(stat.isFile() && stat.size > 0, `empty or not a file: ${file}`);
  return `${path.relative(root, file)} (${stat.size} bytes)`;
}
function countPngs(dir) {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countPngs(child);
    else if (entry.name.toLowerCase().endsWith('.png')) count++;
  }
  return count;
}
function run(file, runArgs) {
  const result = spawnSync(file, runArgs, {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  assert(!result.error, `${file} could not start: ${result.error?.message}`);
  assert(result.status === 0, `${file} ${runArgs.join(' ')} exited ${result.status}: ${output.slice(0, 300)}`);
  return output;
}
function parseJsonObject(output, label) {
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  assert(start >= 0 && end > start, `${label} did not print a JSON object: ${output.slice(0, 300)}`);
  return JSON.parse(output.slice(start, end + 1));
}

let installers = [];
check('Windows installer exists and is non-empty', () => {
  assert(existsSync(releaseDir), `missing release directory: ${releaseDir}`);
  installers = readdirSync(releaseDir)
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .filter((name) => name.includes(pkg.version) && name.includes('win') && name.includes('x64'))
    .map((name) => path.join(releaseDir, name))
    .filter((file) => statSync(file).isFile() && statSync(file).size > 0)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  assert(installers.length > 0,
    `no YOUS-PRO Studio ${pkg.version} win x64 installer under ${releaseDir}`);
  return installers.map((file) => path.basename(file)).join(', ');
});

check('installer SHA-256 sums written', () => {
  assert(installers.length > 0, 'no installer to hash');
  const lines = installers.map((file) => {
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
    return `${hash}  ${path.basename(file)}`;
  });
  const sums = path.join(releaseDir, 'SHA256SUMS.txt');
  writeFileSync(sums, `${lines.join('\n')}\n`, 'utf8');
  return lines.join('; ');
});

const resources = path.join(releaseDir, 'win-unpacked', 'resources');
const required = [
  ['app.asar', path.join(resources, 'app.asar')],
  ['native engine', path.join(resources, 'native', 'win32-x64', 'yous-engine.exe')],
  ['Whisper engine', path.join(resources, 'whisper', 'win32-x64', 'whisper-cli.exe')],
  ['FFmpeg', path.join(resources, 'ffmpeg', 'windows-x64', 'ffmpeg.exe')],
  ['FFprobe', path.join(resources, 'ffmpeg', 'windows-x64', 'ffprobe.exe')],
  ['SBOM', path.join(resources, 'SBOM.json')],
  ['third-party licenses', path.join(resources, 'THIRD-PARTY-LICENSES.md')],
];
for (const [label, file] of required) {
  check(`bundled ${label}`, () => nonEmptyFile(file));
}

check('bundled SBOM version matches package', () => {
  const sbom = JSON.parse(readFileSync(path.join(resources, 'SBOM.json'), 'utf8'));
  assert(sbom.metadata?.component?.version === pkg.version,
    `SBOM version ${sbom.metadata?.component?.version} != package ${pkg.version}`);
  return pkg.version;
});

check('137 bundled shapes', () => {
  const shapes = path.join(resources, 'assets', 'shapes');
  assert(existsSync(shapes), `missing: ${shapes}`);
  const count = countPngs(shapes);
  assert(count === 137, `found ${count} PNG shapes, expected 137`);
  return `${count} PNGs`;
});

const wrongPlatformPaths = [
  path.join(resources, 'native', 'linux-x64'),
  path.join(resources, 'native', 'darwin-x64'),
  path.join(resources, 'native', 'darwin-arm64'),
  path.join(resources, 'whisper', 'linux-x64'),
  path.join(resources, 'whisper', 'darwin-x64'),
  path.join(resources, 'whisper', 'darwin-arm64'),
  path.join(resources, 'ffmpeg', 'linux-x64'),
  path.join(resources, 'ffmpeg', 'macos-x64'),
  path.join(resources, 'ffmpeg', 'macos-arm64'),
  path.join(resources, 'whisper', 'README-WHISPER-MISSING.txt'),
  path.join(resources, 'whisper', 'win32-x64', 'README-WHISPER-MISSING.txt'),
  path.join(resources, 'ffmpeg', 'README-FFMPEG-MISSING.txt'),
  path.join(resources, 'ffmpeg', 'windows-x64', 'README-FFMPEG-MISSING.txt'),
];
check('no wrong-platform binaries or missing-engine markers', () => {
  const present = wrongPlatformPaths.filter((file) => existsSync(file));
  assert(present.length === 0, `unexpected paths: ${present.join(', ')}`);
  return 'target-only resources';
});

if (process.platform === 'win32' && !skipExec) {
  const engine = path.join(resources, 'native', 'win32-x64', 'yous-engine.exe');
  check('bundled yous-engine info version', () => {
    const info = parseJsonObject(run(engine, ['info']), 'yous-engine info');
    assert(info.version === pkg.version, `engine version ${info.version} != ${pkg.version}`);
    return `version ${info.version}`;
  });
  check('bundled yous-engine denoise bench', () => {
    const bench = parseJsonObject(run(engine, [
      'bench', '--width', '320', '--height', '180', '--frames', '3',
      '--threads', '2', '--op', 'denoise',
    ]), 'yous-engine bench');
    assert(bench.op === 'denoise', `bench op ${bench.op} != denoise`);
    assert(Number(bench.fps) > 0, `bench fps ${bench.fps} is not positive`);
    return `denoise ${bench.fps} fps`;
  });
  check('bundled FFmpeg executes', () => {
    const output = run(path.join(resources, 'ffmpeg', 'windows-x64', 'ffmpeg.exe'), ['-version']);
    assert(/ffmpeg version/i.test(output), 'unexpected ffmpeg -version output');
    return output.split(/\r?\n/)[0];
  });
  check('bundled FFprobe executes', () => {
    const output = run(path.join(resources, 'ffmpeg', 'windows-x64', 'ffprobe.exe'), ['-version']);
    assert(/ffprobe version/i.test(output), 'unexpected ffprobe -version output');
    return output.split(/\r?\n/)[0];
  });
  check('bundled whisper-cli executes', () => {
    const output = run(path.join(resources, 'whisper', 'win32-x64', 'whisper-cli.exe'), ['--version']);
    assert(/whisper\.cpp version/i.test(output), 'unexpected whisper-cli --version output');
    return output.split(/\r?\n/).find((line) => /whisper\.cpp version/i.test(line)) ?? 'version printed';
  });
} else {
  console.log(`SKIP  bundled-binary execution checks (${skipExec ? '--skip-exec' : `host is ${process.platform}, not win32`})`);
}

let failed = 0;
for (const result of results) {
  console.log(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}${result.detail ? ` - ${result.detail}` : ''}`);
  if (!result.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} Windows package checks passed`);
process.exit(failed ? 1 : 0);
