#!/usr/bin/env node
// YOUS-PRO Studio 5.3 cross-platform runtime check.
// Run on the target OS (Windows/macOS/Linux) from the source tree or beside
// an unpacked package:  node scripts/cross-platform-check.mjs [resourcesDir]
// Verifies: platform/arch, bundled ffmpeg/ffprobe execute + encoders,
// whisper-cli executes, shapes count, and a real 1s export via ffmpeg.
// Exit code 0 only when every check that applies passes.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const resources = process.argv[2] ? path.resolve(process.argv[2]) : root;
const exe = process.platform === 'win32' ? '.exe' : '';
const results = [];
function check(name, fn) {
  try { const detail = fn(); results.push({ name, ok: true, detail: detail ?? '' }); }
  catch (e) { results.push({ name, ok: false, detail: String(e?.message ?? e).slice(0, 300) }); }
}
function findFile(candidates) { return candidates.find((c) => existsSync(c)) ?? null; }
function run(file, args) {
  return execFileSync(file, args, { encoding: 'utf8', timeout: 60000, windowsHide: true });
}

check('platform', () => `${process.platform}/${process.arch} node ${process.version}`);
const platKey = `${process.platform}-${process.arch}`;
const ffmpeg = findFile([
  path.join(resources, 'ffmpeg', platKey, `ffmpeg${exe}`),
  path.join(resources, 'ffmpeg', process.platform, `ffmpeg${exe}`),
  path.join(resources, 'vendor', 'ffmpeg', platKey, `ffmpeg${exe}`),
  path.join(resources, 'vendor', 'ffmpeg', process.platform, `ffmpeg${exe}`),
  `ffmpeg${exe}`,
]);
const ffprobe = findFile([
  path.join(resources, 'ffmpeg', platKey, `ffprobe${exe}`),
  path.join(resources, 'ffmpeg', process.platform, `ffprobe${exe}`),
  path.join(resources, 'vendor', 'ffmpeg', platKey, `ffprobe${exe}`),
  path.join(resources, 'vendor', 'ffmpeg', process.platform, `ffprobe${exe}`),
  `ffprobe${exe}`,
]);
let encoders = '';
check('ffmpeg executes', () => {
  if (!ffmpeg) throw new Error('ffmpeg not found');
  const v = run(ffmpeg, ['-version']).split('\n')[0];
  encoders = run(ffmpeg, ['-hide_banner', '-encoders']);
  return `${ffmpeg} :: ${v}`;
});
check('ffprobe executes', () => {
  if (!ffprobe) throw new Error('ffprobe not found');
  return run(ffprobe, ['-version']).split('\n')[0];
});
for (const enc of ['libx264', 'libx265', 'libsvtav1', 'libvpx-vp9', 'aac', 'libopus', 'libmp3lame']) {
  check(`encoder ${enc}`, () => {
    if (!encoders.includes(enc)) throw new Error('missing');
    return 'present';
  });
}
const whisper = findFile([
  path.join(resources, 'whisper', `whisper-cli${exe}`),
  // Packaged layout (extraResources vendor/whisper -> resources/whisper):
  path.join(resources, 'whisper', platKey, `whisper-cli${exe}`),
  path.join(resources, 'vendor', 'whisper', platKey, `whisper-cli${exe}`),
]);
check('whisper-cli executes', () => {
  if (!whisper) throw new Error('whisper-cli not bundled for this platform');
  const out = run(whisper, ['--version']);
  if (!/whisper.cpp version/i.test(out)) throw new Error('unexpected --version output');
  return whisper;
});
check('137 user shapes present', () => {
  const shapesDir = findFile([
    path.join(resources, 'assets', 'shapes'),
    path.join(root, 'assets', 'shapes'),
  ]);
  if (!shapesDir) throw new Error('assets/shapes not found');
  let count = 0;
  const walk = (d) => {
    for (const e of readdirSync(d)) {
      const p = path.join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (e.endsWith('.png')) count++;
    }
  };
  walk(shapesDir);
  if (count !== 137) throw new Error(`found ${count} PNGs, expected 137`);
  return `${count} PNGs`;
});
check('real 1s export + ffprobe verify', () => {
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg/ffprobe missing');
  const out = path.join(tmpdir(), `yous53-check-${process.pid}.mp4`);
  run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out]);
  const probe = run(ffprobe, ['-v', 'error', '-show_entries',
    'stream=codec_name', '-of', 'csv=p=0', out]);
  if (!probe.includes('h264') || !probe.includes('aac')) {
    throw new Error(`unexpected streams: ${probe.trim()}`);
  }
  return probe.trim().replace(/\n/g, ',');
});
let failed = 0;
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  if (!r.ok) failed++;
}
console.log(`\n${results.length - failed}/${results.length} checks passed on ${platKey}`);
process.exit(failed ? 1 : 0);
