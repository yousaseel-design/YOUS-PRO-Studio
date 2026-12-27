// 6.0 engine benchmark: real measured numbers only.
// Native C++ (bench CLI) vs a plain JS color loop vs FFmpeg hw-encoder
// probe (a listed encoder without a device FAILS the probe and is reported
// as unavailable — never as GPU acceleration).
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = process.platform === 'win32' ? 'yous-engine.exe' : 'yous-engine';
const native = [join(root, 'native', 'build', exe),
  join(root, 'native', 'bin', `${process.platform}-${process.arch}`, exe)]
  .find((p) => existsSync(p));

function nativeBench(width, height, frames, threads, op) {
  const r = spawnSync(native, ['bench', '--width', width, '--height', height,
    '--frames', frames, '--threads', threads, '--op', op].map(String),
    { encoding: 'utf8', timeout: 300000 });
  if (r.status !== 0) throw new Error(`native bench failed: ${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').at(-1));
}

function jsColorBench(width, height, frames) {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) { buf[i] = 90; buf[i + 1] = 140; buf[i + 2] = 200; buf[i + 3] = 255; }
  const t0 = performance.now();
  let checksum = 0;
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < buf.length; i += 4) {
      const r = buf[i] * 1.1, g = buf[i + 1] * 1.1, b = buf[i + 2] * 1.1;
      const avg = (r + g + b) / 3;
      buf[i] = avg + (r - avg) * 1.2;
      buf[i + 1] = avg + (g - avg) * 1.2;
      buf[i + 2] = avg + (b - avg) * 1.2;
    }
    checksum += buf[f * 4];
  }
  const ms = performance.now() - t0;
  return { ms, fps: frames / (ms / 1000), checksum };
}

function hwProbe() {
  const enc = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  const listed = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_vaapi', 'h264_videotoolbox']
    .filter((n) => new RegExp(`^\\s*V[^\\s]*\\s+${n}\\s`, 'm').test(enc.stdout ?? ''));
  return listed.map((encoder) => {
    const pre = encoder.endsWith('_vaapi') ? ['-vaapi_device', '/dev/dri/renderD128'] : [];
    const vf = encoder.endsWith('_vaapi') ? ['-vf', 'format=nv12,hwupload'] : [];
    const t0 = performance.now();
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...pre,
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=2',
      ...vf, '-frames:v', '60', '-c:v', encoder, '-f', 'null', '-'],
      { encoding: 'utf8', timeout: 60000 });
    return { encoder, proven: r.status === 0, ms: performance.now() - t0,
      error: r.status === 0 ? null : (r.stderr ?? '').trim().split('\n').at(-1) };
  });
}

const sizes = [[1920, 1080, 60], [2560, 1440, 40], [3840, 2160, 30]];
const results = { at: new Date().toISOString(), platform: process.platform,
  arch: process.arch, native: native ?? null, rows: [], hwEncoders: [] };
if (native) {
  const info = spawnSync(native, ['info'], { encoding: 'utf8' });
  results.nativeInfo = JSON.parse(info.stdout);
  for (const [w, h, frames] of sizes) {
    for (const op of ['color', 'blur', 'blend']) {
      for (const threads of [1, 0]) {
        const r = nativeBench(w, h, frames, threads, op);
        results.rows.push({ kind: 'native', op, width: w, height: h, frames,
          threads: r.threads, ms: r.ms, fps: r.fps, simd: r.simd });
        console.log(`native ${op} ${w}x${h} t=${r.threads}: ${r.fps.toFixed(1)} fps (${r.ms.toFixed(0)}ms/${frames}f)`);
      }
    }
    const js = jsColorBench(w, h, Math.min(frames, 20));
    results.rows.push({ kind: 'js', op: 'color', width: w, height: h,
      frames: Math.min(frames, 20), threads: 1, ms: js.ms, fps: js.fps });
    console.log(`js color ${w}x${h}: ${js.fps.toFixed(1)} fps`);
  }
} else {
  console.log('native engine not built; JS + hw probe only');
}
results.hwEncoders = hwProbe();
for (const h of results.hwEncoders) {
  console.log(`hw ${h.encoder}: ${h.proven ? `PROVEN ${h.ms.toFixed(0)}ms` : `not proven (${h.error})`}`);
}
results.memory = process.memoryUsage();
const out = join(root, 'docs', 'bench-engine60.json');
writeFileSync(out, `${JSON.stringify(results, null, 2)}\n`);
console.log(`wrote ${out}`);
