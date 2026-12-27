#!/usr/bin/env node
// 5.3 export benchmark: multi-track audio project rendered through the real
// ExportJob (raw RGBA frames -> ffmpeg), 1080p and 4K samples.
// Usage: npm run build && node scripts/export53-bench.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jobs = await import(path.join(root, 'dist/main/mediaJobs.js'));
const audio = await import(path.join(root, 'dist/core/audio.js'));
const dir = mkdtempSync(path.join(tmpdir(), 'yous53-bench-'));
function ff(args) { execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]); }
// Three real audio tracks: voice tone, music chord, noise bed.
ff(['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=12', '-c:a', 'pcm_s16le', path.join(dir, 'voice.wav')]);
ff(['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=554:sample_rate=48000:duration=12', '-filter_complex', '[0][1]amix=inputs=2', '-c:a', 'pcm_s16le', path.join(dir, 'music.wav')]);
ff(['-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=12:amplitude=0.05', '-c:a', 'pcm_s16le', path.join(dir, 'bed.wav')]);
const trackAudio = (role) => ({ ...audio.defaultTrackAudio(), role });
async function bench(label, settings) {
  const target = path.join(dir, `${label}.${settings.format}`);
  const job = new jobs.ExportJob(settings, target);
  const t0 = performance.now();
  job.start();
  const frame = new Uint8Array(settings.width * settings.height * 4);
  for (let i = 0; i < settings.frameCount; i++) {
    for (let px = 0; px < frame.length; px += 4096) {
      frame[px] = (i * 7 + px / 4096) % 256; frame[px + 1] = 80; frame[px + 2] = 140; frame[px + 3] = 255;
    }
    await job.writeFrame(i, frame);
  }
  const info = await job.finish();
  const wallSec = (performance.now() - t0) / 1000;
  const durSec = settings.frameCount / (settings.fps.num / settings.fps.den);
  console.log(JSON.stringify({
    label, state: info.state, error: info.error ?? null,
    width: settings.width, height: settings.height, frames: settings.frameCount,
    durationSec: durSec, wallSec: Math.round(wallSec * 100) / 100,
    realtimeFactor: Math.round((durSec / wallSec) * 100) / 100,
    sizeBytes: info.state === 'done' ? statSync(target).size : 0,
    summary: info.summary ?? null, etaSec: info.etaSec ?? null,
  }));
  if (info.state !== 'done') process.exitCode = 1;
}
const clips = (dur) => [
  { assetId: 'v', path: path.join(dir, 'voice.wav'), startSec: 0, durationSec: dur, sourceInSec: 0, speed: 1, gainDb: -3, pan: 0, trackId: 't-voice', trackAudio: trackAudio('voice') },
  { assetId: 'm', path: path.join(dir, 'music.wav'), startSec: 0, durationSec: dur, sourceInSec: 0, speed: 1, gainDb: -12, pan: 0.2, trackId: 't-music', trackAudio: trackAudio('music') },
  { assetId: 'b', path: path.join(dir, 'bed.wav'), startSec: 0, durationSec: dur, sourceInSec: 0, speed: 1, gainDb: -18, pan: -0.2, trackId: 't-bed', trackAudio: trackAudio('none') },
];
const base = {
  format: 'mp4', fps: { num: 30, den: 1 }, includeAudio: true,
  qualityMode: 'crf', crf: 23, videoBitrateKbps: 12000,
  masterAudio: audio.defaultMasterAudio(),
  ducking: { ...audio.defaultDucking(), enabled: true },
};
// 1080p, 10 seconds, 3 audio tracks with ducking.
await bench('1080p10s-h264', { ...base, width: 1920, height: 1080, frameCount: 300, audio: clips(10) });
// 4K, 2 seconds.
await bench('4k2s-h264', { ...base, width: 3840, height: 2160, frameCount: 60, audio: clips(2) });
// 1080p H.265 4 seconds for codec comparison.
await bench('1080p4s-h265', { ...base, width: 1920, height: 1080, frameCount: 120, audio: clips(4), videoCodec: 'h265' });
rmSync(dir, { recursive: true, force: true });
