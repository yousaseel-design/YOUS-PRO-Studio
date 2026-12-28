import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  ExportJob, ExportQueue, ProxyManager,
  buildExportArgs, buildProxyArgs, validateExportSettings, verifyExportFile,
  type ExportJobSettings, type ProxyAssetInput,
} from '../src/main/mediaJobs.js';
import { defaultDucking, defaultMasterAudio, defaultTrackAudio } from '../src/core/audio.js';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-media-jobs-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

function baseSettings(over: Partial<ExportJobSettings> = {}): ExportJobSettings {
  return {
    format: 'mp4', width: 160, height: 120, fps: { num: 30, den: 1 },
    frameCount: 30, includeAudio: true, qualityMode: 'crf', crf: 23,
    videoBitrateKbps: 2500, audio: [], masterAudio: defaultMasterAudio(), ducking: defaultDucking(),
    ...over,
  };
}

function makeFrame(width: number, height: number, index: number): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      buf[o] = (x + index * 8) % 256;
      buf[o + 1] = (y + index * 4) % 256;
      buf[o + 2] = 128;
      buf[o + 3] = 255;
    }
  }
  return buf;
}

async function writeAllFrames(job: ExportJob, s: ExportJobSettings): Promise<void> {
  for (let i = 0; i < s.frameCount; i++) {
    await job.writeFrame(i, makeFrame(s.width, s.height, i));
  }
}

test('validateExportSettings rejects dangerous/invalid settings', () => {
  assert.equal(validateExportSettings(baseSettings()).width, 160);
  // odd dimensions / too small / pixel budget
  assert.throws(() => validateExportSettings(baseSettings({ width: 161 })));
  assert.throws(() => validateExportSettings(baseSettings({ height: 119 })));
  assert.throws(() => validateExportSettings(baseSettings({ width: 8 })));
  assert.throws(() => validateExportSettings(baseSettings({ width: 7680, height: 4320 })));
  // fps out of range, unknown fps key
  assert.throws(() => validateExportSettings(baseSettings({ fps: { num: 240, den: 1 } })));
  assert.throws(() => validateExportSettings(baseSettings({ fps: { num: 1, den: 2 } })));
  assert.throws(() => validateExportSettings({ ...baseSettings(), fps: { num: 30, den: 1, extra: 1 } }));
  // frameCount zero / duration over 2h
  assert.throws(() => validateExportSettings(baseSettings({ frameCount: 0 })));
  assert.throws(() => validateExportSettings(baseSettings({ frameCount: 864001 })));
  assert.throws(() => validateExportSettings(baseSettings({ fps: { num: 1, den: 1 }, frameCount: 7201 })));
  // crf range depends on format
  assert.throws(() => validateExportSettings(baseSettings({ crf: 52 })));
  assert.throws(() => validateExportSettings(baseSettings({ format: 'webm', crf: 64 })));
  assert.equal(validateExportSettings(baseSettings({ format: 'webm', crf: 63 })).crf, 63);
  // bitrate range
  assert.throws(() => validateExportSettings(baseSettings({ videoBitrateKbps: 99 })));
  assert.throws(() => validateExportSettings(baseSettings({ videoBitrateKbps: 100001 })));
  // unknown top-level key, wrong types
  assert.throws(() => validateExportSettings({ ...baseSettings(), shell: 'rm -rf /' }));
  assert.throws(() => validateExportSettings(null));
  assert.throws(() => validateExportSettings(baseSettings({ includeAudio: 'yes' as unknown as boolean })));
  // audio clip validation
  const clip = {
    assetId: 'a1', path: '/tmp/tone.wav', startSec: 0, durationSec: 0.5,
    sourceInSec: 0, speed: 1, gainDb: 0, pan: 0, trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio(),
  };
  assert.equal(validateExportSettings(baseSettings({ audio: [clip] })).audio.length, 1);
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, path: '/tmp/a\0b.wav' }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, path: '' }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, startSec: 1.6, durationSec: 0.5 }] }))); // ends 2.1 > 1s duration + 1s tolerance
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, durationSec: 0 }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, speed: 21 }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, gainDb: 25 }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, pan: -1.5 }] })));
  assert.throws(() => validateExportSettings(baseSettings({ audio: [{ ...clip, startSec: Number.NaN }] })));
  assert.throws(() => validateExportSettings(baseSettings({
    audio: [{ ...clip, evil: true } as typeof clip],
  })));
  assert.throws(() => validateExportSettings(baseSettings({
    audio: Array.from({ length: 201 }, () => ({ ...clip })),
  })));
});

test('buildExportArgs: mp4/webm, audio graph, silence, no-audio', () => {
  const clip = {
    assetId: 'a1', path: '/tmp/tone.wav', startSec: 0.25, durationSec: 0.5,
    sourceInSec: 1, speed: 4, gainDb: -6, pan: -1, trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio(),
  };
  const clip2 = { ...clip, assetId: 'a2', startSec: 0, speed: 0.25, pan: 1 };
  const args = buildExportArgs(baseSettings({ audio: [clip, clip2] }), '/tmp/.out.tmp.mp4');
  const joined = args.join(' ');
  assert.ok(args.includes('pipe:0'));
  assert.ok(joined.includes('-f rawvideo -pix_fmt rgba -s 160x120 -r 30/1 -i pipe:0'));
  assert.ok(joined.includes('-progress pipe:1'));
  assert.ok(joined.includes('-nostats'));
  assert.ok(joined.includes('-c:v libx264'));
  assert.ok(joined.includes('-preset veryfast'));
  assert.ok(joined.includes('-crf 23'));
  assert.ok(joined.includes('-c:a aac -b:a 192k'));
  assert.ok(joined.includes('-movflags +faststart'));
  assert.equal(args[args.length - 1], '/tmp/.out.tmp.mp4');
  const filter = args[args.indexOf('-filter_complex') + 1]!;
  assert.ok(filter.includes('atrim=start=1:end=3'), filter); // 1 + 0.5*4
  assert.ok(filter.includes('atempo=2,atempo=2'), filter); // speed 4 chained
  assert.ok(filter.includes('atempo=0.5,atempo=0.5'), filter); // speed 0.25 chained
  assert.ok(filter.includes('aresample=48000'), filter);
  assert.ok(filter.includes('volume=-6dB'), filter);
  assert.ok(filter.includes('pan=stereo|c0=1*c0|c1=0*c1'), filter); // hard left
  assert.ok(filter.includes('pan=stereo|c0=0*c0|c1=1*c1'), filter); // hard right
  assert.ok(filter.includes('adelay=250|250'), filter);
  assert.ok(filter.includes('amix=inputs=2'), filter);
  assert.ok(filter.includes('apad,atrim=0:1'), filter);

  // includeAudio with no clips -> generated silence
  const silence = buildExportArgs(baseSettings({ audio: [] }), '/tmp/.o.mp4').join(' ');
  assert.ok(silence.includes('anullsrc=channel_layout=stereo:sample_rate=48000'));
  assert.ok(silence.includes('-c:a aac'));

  // no audio at all
  const muted = buildExportArgs(baseSettings({ includeAudio: false, audio: [clip] }), '/tmp/.o.mp4');
  assert.ok(muted.includes('-an'));
  assert.ok(!muted.join(' ').includes('/tmp/tone.wav'));

  // bitrate mode mp4: b:v and no crf
  const br = buildExportArgs(baseSettings({ qualityMode: 'bitrate' }), '/tmp/.o.mp4').join(' ');
  assert.ok(br.includes('-b:v 2500k'));
  assert.ok(!br.includes('-crf'));

  // webm crf mode: vp9 + b:v 0 + opus
  const webm = buildExportArgs(baseSettings({ format: 'webm', crf: 32 }), '/tmp/.o.webm').join(' ');
  assert.ok(webm.includes('-c:v libvpx-vp9'));
  assert.ok(webm.includes('-crf 32 -b:v 0'));
  assert.ok(webm.includes('-deadline good -cpu-used 4'));
  assert.ok(webm.includes('-c:a libopus -b:a 160k'));

  // proxy args
  const proxy = buildProxyArgs('/tmp/in.mov', '/tmp/.p.tmp.mp4').join(' ');
  assert.ok(proxy.includes("scale=w='min(960,iw)':h='min(540,ih)'"));
  assert.ok(proxy.includes('force_divisible_by=2'));
  assert.ok(proxy.includes("fps=fps='min(30,source_fps)'"));
  assert.ok(proxy.includes('-map 0:a:0?'));
  assert.ok(proxy.includes('-crf 28'));
  assert.ok(proxy.includes('-c:a aac -b:a 128k'));
  assert.throws(() => buildProxyArgs('/tmp/a\0b', '/tmp/x.mp4'));
});

test('real MP4 export with audio clip, verified by ffprobe, no temp left', { timeout: 120_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const tone = path.join(dir, 'tone.wav');
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-c:a', 'pcm_s16le', tone,
  ]);
  const settings = baseSettings({
    audio: [{
      assetId: 'tone', path: tone, startSec: 0.25, durationSec: 0.5,
      sourceInSec: 0, speed: 2, gainDb: -6, pan: 0.5, trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio(),
    }],
  });
  const target = path.join(dir, 'out.mp4');
  const updates: string[] = [];
  const job = new ExportJob(settings, target, { onUpdate: (i) => updates.push(i.state) });
  assert.equal(job.state, 'queued');
  job.start();
  assert.equal(job.state, 'running');
  await writeAllFrames(job, settings);
  const info = await job.finish();
  assert.equal(info.state, 'done', info.error);
  assert.equal(info.progress, 1);
  assert.equal(info.framesWritten, 30);
  assert.equal(info.targetName, 'out.mp4');
  assert.ok(info.summary);
  assert.equal(info.summary!.videoCodec, 'h264');
  assert.equal(info.summary!.audioCodec, 'aac');
  assert.equal(info.summary!.hasAudio, true);
  assert.equal(info.summary!.width, 160);
  assert.equal(info.summary!.height, 120);
  assert.ok(Math.abs(info.summary!.fps - 30) < 1, `fps=${info.summary!.fps}`);
  assert.ok(info.summary!.durationSec > 0.9 && info.summary!.durationSec < 1.15,
    `duration=${info.summary!.durationSec}`);
  assert.ok(info.summary!.sizeBytes > 1000);
  assert.ok(existsSync(target));
  assert.deepEqual((await fs.readdir(dir)).sort(), ['out.mp4', 'tone.wav']);
  assert.ok(updates.includes('running') && updates.includes('done'));
  // verifyExportFile independently
  const summary = await verifyExportFile(target);
  assert.equal(summary.videoCodec, 'h264');
  const audioOnly = await verifyExportFile(tone); // 5.1: WAV/MP3 audio-only accepted
  assert.equal(audioOnly.hasAudio, true);
  assert.equal(audioOnly.videoCodec, '');
});

test('real WebM export with generated silence', { timeout: 120_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const settings = baseSettings({
    format: 'webm', crf: 32, fps: { num: 15, den: 1 }, frameCount: 15, audio: [],
  });
  const target = path.join(dir, 'out.webm');
  const job = new ExportJob(settings, target);
  job.start();
  await writeAllFrames(job, settings);
  const info = await job.finish();
  assert.equal(info.state, 'done', info.error);
  assert.equal(info.summary!.videoCodec, 'vp9');
  assert.equal(info.summary!.audioCodec, 'opus');
  assert.equal(info.summary!.hasAudio, true);
  assert.ok(info.summary!.durationSec > 0.85 && info.summary!.durationSec < 1.2,
    `duration=${info.summary!.durationSec}`);
  assert.deepEqual(await fs.readdir(dir), ['out.webm']);
});

test('cancel during writing removes temp and target; frame order enforced', { timeout: 60_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const settings = baseSettings({
    width: 640, height: 360, frameCount: 300, includeAudio: false,
  });
  const target = path.join(dir, 'big.mp4');
  const job = new ExportJob(settings, target);
  job.start();
  await assert.rejects(() => job.writeFrame(1, makeFrame(640, 360, 1))); // out of order
  await assert.rejects(() => job.writeFrame(0, new Uint8Array(100))); // wrong size
  for (let i = 0; i < 3; i++) await job.writeFrame(i, makeFrame(640, 360, i));
  await job.cancel();
  assert.equal(job.state, 'canceled');
  assert.equal((await job.wait()).state, 'canceled');
  assert.ok(!existsSync(target));
  assert.deepEqual(await fs.readdir(dir), []);
  await assert.rejects(() => job.writeFrame(3, makeFrame(640, 360, 3)));
});

test('export with missing audio file fails cleanly', { timeout: 60_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const settings = baseSettings({
    frameCount: 15,
    audio: [{
      assetId: 'ghost', path: path.join(dir, 'nope.wav'), startSec: 0,
      durationSec: 0.5, sourceInSec: 0, speed: 1, gainDb: 0, pan: 0, trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio(),
    }],
  });
  const target = path.join(dir, 'out.mp4');
  const job = new ExportJob(settings, target);
  job.start();
  for (let i = 0; i < settings.frameCount; i++) {
    try { await job.writeFrame(i, makeFrame(160, 120, i)); } catch { break; }
  }
  const info = await job.finish();
  assert.equal(info.state, 'failed');
  assert.ok(info.error && info.error.length > 0);
  assert.ok(!existsSync(target));
  assert.deepEqual(await fs.readdir(dir), []);
});

test('queue with maxConcurrent=1 keeps second queued until first ends', { timeout: 120_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const readyIds: string[] = [];
  let resolveSecondReady!: () => void;
  const secondReady = new Promise<void>((r) => { resolveSecondReady = r; });
  const queue = new ExportQueue({
    maxConcurrent: 1,
    onReady: (job) => {
      readyIds.push(job.id);
      if (readyIds.length === 2) resolveSecondReady();
    },
  });
  const s1 = baseSettings({ frameCount: 300, includeAudio: false });
  const s2 = baseSettings({ frameCount: 15, fps: { num: 15, den: 1 }, includeAudio: false });
  const first = queue.enqueue(s1, path.join(dir, 'first.mp4'));
  const second = queue.enqueue(s2, path.join(dir, 'second.mp4'));
  assert.equal(first.state, 'running');
  assert.equal(second.state, 'queued');
  assert.deepEqual(readyIds, [first.id]);
  assert.equal(queue.get(second.id), second);
  assert.equal(queue.list().length, 2);

  assert.equal(await queue.cancel(first.id), true);
  await secondReady;
  assert.equal(second.state, 'running');
  await writeAllFrames(second, s2);
  const info = await second.finish();
  assert.equal(info.state, 'done', info.error);
  assert.equal(info.summary!.hasAudio, false);
  assert.equal(await queue.cancel(second.id), false); // already done
  assert.equal(await queue.cancel('no-such-id'), false);
  assert.ok(!existsSync(path.join(dir, 'first.mp4')));
  assert.ok(existsSync(path.join(dir, 'second.mp4')));
});

test('real proxy generation, cache hit, clear, invalid input, cancel, prune', { timeout: 180_000 }, async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await tempDir(t);
  const src = path.join(dir, 'src.mp4');
  execFileSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000:duration=2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-shortest', src,
  ]);
  const hash = createHash('sha256').update(await fs.readFile(src)).digest('hex');
  const asset: ProxyAssetInput = {
    assetId: 'asset-1', path: src, contentHash: hash, kind: 'video', durationSec: 2,
  };
  const cacheDir = path.join(dir, 'cache');
  const manager = new ProxyManager(cacheDir);
  assert.equal(manager.statusFor(asset).state, 'none');
  assert.equal(manager.pathFor(asset), null);

  const status = await manager.ensure(asset);
  assert.equal(status.state, 'ready', status.error);
  assert.equal(status.progress, 1);
  const proxyPath = manager.pathFor(asset);
  assert.equal(proxyPath, path.join(cacheDir, `${hash}.mp4`));
  const summary = await verifyExportFile(proxyPath!);
  assert.equal(summary.videoCodec, 'h264');
  assert.equal(summary.audioCodec, 'aac');
  assert.equal(summary.width, 960);
  assert.equal(summary.height, 540);
  assert.ok(summary.fps <= 30.01, `fps=${summary.fps}`);
  assert.ok(summary.durationSec > 1.8 && summary.durationSec < 2.2);

  // cache hit + list
  assert.equal((await manager.ensure(asset)).state, 'ready');
  assert.equal(manager.statusFor(asset).state, 'ready');
  assert.ok(manager.list().some((s) => s.assetId === 'asset-1' && s.state === 'ready'));
  assert.deepEqual(await fs.readdir(cacheDir), [`${hash}.mp4`]);

  // invalid inputs reject / report none
  await assert.rejects(() => manager.ensure({ ...asset, kind: 'audio' }));
  await assert.rejects(() => manager.ensure({ ...asset, contentHash: '../escape' }));
  await assert.rejects(() => manager.ensure({ ...asset, contentHash: 'XYZ' }));
  assert.equal(manager.statusFor({ ...asset, contentHash: '../escape' }).state, 'none');
  assert.equal(manager.pathFor({ ...asset, contentHash: '../escape' }), null);

  // clear cache
  assert.equal(await manager.clearCache(), 1);
  assert.equal(manager.pathFor(asset), null);
  assert.equal(manager.statusFor(asset).state, 'none');

  // cancel immediately after ensure
  const cancelManager = new ProxyManager(path.join(dir, 'cache-cancel'));
  const cancelAsset: ProxyAssetInput = {
    assetId: 'asset-2', path: src, contentHash: 'b'.repeat(64), kind: 'video', durationSec: 2,
  };
  const pending = cancelManager.ensure(cancelAsset);
  assert.equal(await cancelManager.cancel('asset-2'), true);
  assert.equal((await pending).state, 'canceled');
  assert.equal(cancelManager.pathFor(cancelAsset), null);
  assert.equal(await cancelManager.cancel('asset-2'), false);
  const cancelDirFiles = await fs.readdir(path.join(dir, 'cache-cancel')).catch(() => [] as string[]);
  assert.deepEqual(cancelDirFiles, []);

  // prune: tiny budget evicts the older proxy after a newer one succeeds
  const pruneManager = new ProxyManager(path.join(dir, 'cache-prune'), { maxCacheBytes: 1024 });
  const a1: ProxyAssetInput = { assetId: 'p1', path: src, contentHash: 'a'.repeat(64), kind: 'video', durationSec: 2 };
  const a2: ProxyAssetInput = { assetId: 'p2', path: src, contentHash: 'c'.repeat(64), kind: 'video', durationSec: 2 };
  assert.equal((await pruneManager.ensure(a1)).state, 'ready');
  assert.ok(pruneManager.pathFor(a1));
  assert.equal((await pruneManager.ensure(a2)).state, 'ready');
  assert.equal(pruneManager.pathFor(a1), null); // evicted (oldest, over budget)
  assert.ok(pruneManager.pathFor(a2)); // just-created kept
});
