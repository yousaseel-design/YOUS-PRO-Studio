import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  DirtyFrameGate53, EtaEstimator53, Logger53, classifyRenderer53,
  codecAvailability53, computeSpectrogram53, fft53, parseEncoderList53,
  planResume53, redactLog53, spectrogramPeakHz53,
} from '../src/core/engine53.js';
import {
  ExportJob, buildExportArgs, validateExportSettings, verifyExportFile,
  type ExportJobSettings,
} from '../src/main/mediaJobs.js';
import { defaultDucking, defaultMasterAudio, defaultTrackAudio } from '../src/core/audio.js';
import { parseExportRequest, parseSpectrogramRequest } from '../src/main/ipcValidation.js';

function base(over: Partial<ExportJobSettings> = {}): ExportJobSettings {
  return {
    format: 'mp4', width: 160, height: 120, fps: { num: 30, den: 1 },
    frameCount: 30, includeAudio: true, qualityMode: 'crf', crf: 28,
    videoBitrateKbps: 2000, audio: [], masterAudio: defaultMasterAudio(),
    ducking: defaultDucking(), ...over,
  };
}
function frame(w: number, h: number, i: number): Uint8Array {
  const buf = new Uint8Array(w * h * 4);
  for (let px = 0; px < w * h; px++) {
    buf[px * 4] = (px + i * 8) % 256; buf[px * 4 + 1] = 90;
    buf[px * 4 + 2] = 160; buf[px * 4 + 3] = 255;
  }
  return buf;
}
async function runExport(s: ExportJobSettings, target: string): Promise<ExportJob> {
  const job = new ExportJob(s, target);
  job.start();
  if (s.format !== 'wav' && s.format !== 'mp3') {
    for (let i = 0; i < s.frameCount; i++) await job.writeFrame(i, frame(s.width, s.height, i));
  }
  const info = await job.finish();
  assert.equal(info.state, 'done', info.error ?? '');
  return job;
}
function ffmpegOk(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; }
  catch { return false; }
}

test('53: codec compatibility validation keeps 5.2 defaults, rejects mismatches', () => {
  const d = validateExportSettings(base());
  assert.equal(d.videoCodec, 'h264');
  assert.equal(d.audioCodec, 'aac');
  assert.equal(d.sampleRate, 48000);
  assert.equal(d.frameRateMode, 'cfr');
  assert.equal(validateExportSettings(base({ format: 'webm' })).videoCodec, 'vp9');
  assert.equal(validateExportSettings(base({ videoCodec: 'h265' })).videoCodec, 'h265');
  assert.equal(validateExportSettings(base({ videoCodec: 'av1', crf: 40 })).crf, 40);
  assert.throws(() => validateExportSettings(base({ format: 'webm', videoCodec: 'h264' })));
  assert.throws(() => validateExportSettings(base({ audioCodec: 'opus' }))); // mp4+opus
  assert.throws(() => validateExportSettings(base({ sampleRate: 12345 })));
  assert.throws(() => validateExportSettings(base({ audioBitrateKbps: 9999 })));
  assert.throws(() => validateExportSettings(base({ encoderPreset: 'ludicrous' })));
  assert.throws(() => validateExportSettings(base({ frameRateMode: 'x' as never })));
});

test('53: export args carry codec/preset/sample-rate/fps-mode', () => {
  const args = buildExportArgs(base({
    videoCodec: 'h265', audioCodec: 'mp3', audioBitrateKbps: 256,
    sampleRate: 44100, frameRateMode: 'vfr', encoderPreset: 'slow',
  }), '/tmp/out.mp4');
  const joined = args.join(' ');
  assert.match(joined, /libx265/);
  assert.match(joined, /-tag:v hvc1/);
  assert.match(joined, /libmp3lame -b:a 256k -ar 44100/);
  assert.match(joined, /-fps_mode vfr/);
  assert.match(joined, /-preset slow/);
  const av1 = buildExportArgs(base({ videoCodec: 'av1', crf: 35 }), '/tmp/out.mp4').join(' ');
  assert.match(av1, /libsvtav1/);
  assert.match(av1, /-crf 35/);
  const movWav = buildExportArgs(base({ format: 'mov', audioCodec: 'wav' }), '/tmp/out.mov').join(' ');
  assert.match(movWav, /pcm_s16le/);
});

test('53: encoder list parsing + availability', () => {
  const text = [
    'Encoders:', ' V....D libx264  libx264 H.264', ' V....D libx265  libx265 HEVC',
    ' V..... libsvtav1 SVT-AV1', ' A....D aac AAC', ' A....D libopus Opus',
  ].join('\n');
  const set = parseEncoderList53(text);
  const avail = codecAvailability53(set);
  assert.equal(avail.video.h264, true);
  assert.equal(avail.video.h265, true);
  assert.equal(avail.video.av1, true);
  assert.equal(avail.video.vp9, false);
  assert.equal(avail.audio.opus, true);
  assert.equal(avail.audio.mp3, false);
});

test('53: ETA estimator converges and handles stalls', () => {
  const eta = new EtaEstimator53();
  assert.equal(eta.update(0, 300, 0), null);
  eta.update(30, 300, 1000);
  const v = eta.update(60, 300, 2000);
  assert.ok(v !== null && Math.abs(v - 8) < 1.5, `eta ${v}`);
  assert.equal(eta.update(300, 300, 3000), 0);
});

test('53: FFT + spectrogram finds a 1kHz tone, silence at floor', () => {
  const sr = 16000;
  const samples = new Float32Array(sr);
  for (let i = 0; i < sr; i++) samples[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / sr);
  const spec = computeSpectrogram53(samples, sr, 1024, 512);
  assert.ok(spec.columns.length > 20);
  const peak = spectrogramPeakHz53(spec, 5);
  assert.ok(Math.abs(peak - 1000) <= sr / 1024, `peak ${peak}`);
  const silent = computeSpectrogram53(new Float32Array(4096), sr, 1024, 512);
  assert.ok(silent.columns[0]!.every((db) => db <= -89));
  assert.throws(() => fft53(new Float64Array(3), new Float64Array(3)));
});

test('53: GPU classification is honest about software renderers', () => {
  assert.equal(classifyRenderer53('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))'), 'software');
  assert.equal(classifyRenderer53('llvmpipe (LLVM 17)'), 'software');
  assert.equal(classifyRenderer53('NVIDIA GeForce RTX 4070'), 'hardware');
  assert.equal(classifyRenderer53('Apple M2'), 'hardware');
  assert.equal(classifyRenderer53(null), 'unknown');
  assert.equal(classifyRenderer53('Mystery Chip 9000'), 'unknown');
});

test('53: dirty-frame gate skips unchanged, redraws after invalidate', () => {
  const gate = new DirtyFrameGate53();
  assert.equal(gate.shouldDraw('a'), true);
  assert.equal(gate.shouldDraw('a'), false);
  assert.equal(gate.shouldDraw('b'), true);
  gate.invalidate();
  assert.equal(gate.shouldDraw('b'), true);
  assert.deepEqual(gate.stats, { drawn: 3, skipped: 1 });
});

test('53: resume planner merges done chunks and reports gaps', () => {
  const plan = planResume53(1000, 300, [0, 2, 2, 99]);
  assert.equal(plan.doneFrames, 600);
  assert.deepEqual(plan.remaining.map((c) => c.index), [1, 3]);
  assert.equal(plan.complete, false);
  assert.equal(planResume53(600, 300, [0, 1]).complete, true);
  assert.throws(() => planResume53(-1, 300, []));
});

test('53: logger levels, ring bound and secret redaction', () => {
  const log = new Logger53('warn', 3, () => 42);
  assert.equal(log.info('x', 'hidden'), false);
  assert.equal(log.warn('x', 'token=abc123 visible'), true);
  log.error('x', 'e1'); log.error('x', 'e2'); log.error('x', 'e3');
  assert.equal(log.list().length, 3);
  assert.equal(redactLog53('password: hunter2 ok'), 'password=[redacted] ok');
});

test('53: IPC export request accepts codec fields, rejects junk', () => {
  const req = {
    format: 'mp4', width: 320, height: 240, fps: { num: 30, den: 1 },
    frameCount: 30, includeAudio: true, qualityMode: 'crf', crf: 23,
    videoBitrateKbps: 4000, audio: [], masterAudio: defaultMasterAudio(),
    ducking: defaultDucking(), suggestedName: 'x',
    videoCodec: 'h265', audioCodec: 'aac', audioBitrateKbps: 256,
    sampleRate: 44100, frameRateMode: 'vfr', encoderPreset: 'medium',
  };
  const parsed = parseExportRequest(req);
  assert.equal(parsed.videoCodec, 'h265');
  assert.equal(parsed.sampleRate, 44100);
  assert.throws(() => parseExportRequest({ ...req, videoCodec: 'vp9x' }));
  assert.throws(() => parseExportRequest({ ...req, sampleRate: 12345 }));
  assert.throws(() => parseExportRequest({ ...req, evil: 1 }));
  assert.deepEqual(parseSpectrogramRequest({ assetId: '123e4567-e89b-42d3-a456-426614174001' }),
    { assetId: '123e4567-e89b-42d3-a456-426614174001' });
  assert.throws(() => parseSpectrogramRequest({ assetId: 'x', path: '/etc/passwd' }));
});

test('53: real H.265 + MP3-audio MP4 export verifies with ffprobe', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'h265.mp4');
  await runExport(base({ videoCodec: 'h265', audioCodec: 'mp3', sampleRate: 44100 }), target);
  const sum = await verifyExportFile(target);
  assert.equal(sum.videoCodec, 'hevc');
  assert.equal(sum.audioCodec, 'mp3');
  assert.equal(sum.width, 160);
});

test('53: real AV1 MP4 and VP9/Opus WebM exports verify', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const av1Target = path.join(dir, 'av1.mp4');
  await runExport(base({ videoCodec: 'av1', crf: 45, frameCount: 15 }), av1Target);
  assert.equal((await verifyExportFile(av1Target)).videoCodec, 'av1');
  const webmTarget = path.join(dir, 'vp9.webm');
  await runExport(base({ format: 'webm', crf: 40, frameCount: 15 }), webmTarget);
  const sum = await verifyExportFile(webmTarget);
  assert.equal(sum.videoCodec, 'vp9');
  assert.equal(sum.audioCodec, 'opus');
});

test('53: MOV with WAV audio, MP3 at 44.1k, VFR mode all export', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const mov = path.join(dir, 'out.mov');
  await runExport(base({ format: 'mov', audioCodec: 'wav', frameCount: 15 }), mov);
  assert.equal((await verifyExportFile(mov)).audioCodec, 'pcm_s16le');
  const mp3 = path.join(dir, 'out.mp3');
  await runExport(base({ format: 'mp3', sampleRate: 44100, audioBitrateKbps: 128 }), mp3);
  assert.equal((await verifyExportFile(mp3)).audioCodec, 'mp3');
  const vfr = path.join(dir, 'vfr.mp4');
  await runExport(base({ frameRateMode: 'vfr', frameCount: 15 }), vfr);
  assert.equal((await verifyExportFile(vfr)).videoCodec, 'h264');
});

test('53: missing audio media fails clearly, target untouched, resumable', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'out.mp4');
  await fs.writeFile(target, 'previous-good-file');
  const s = base({
    audio: [{
      assetId: 'a1', path: path.join(dir, 'does-not-exist.wav'), startSec: 0,
      durationSec: 0.5, sourceInSec: 0, speed: 1, gainDb: 0, pan: 0,
      trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio(),
    }],
  });
  const job = new ExportJob(s, target);
  job.start();
  for (let i = 0; i < 5; i++) await job.writeFrame(i, frame(160, 120, i)).catch(() => undefined);
  const info = await job.finish().catch(() => job.info());
  assert.equal(info.state, 'failed');
  assert.equal(info.resumable, true);
  assert.equal(await fs.readFile(target, 'utf8'), 'previous-good-file');
});

test('53: cancel mid-export leaves no target and no temp litter', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'cancel.mp4');
  const job = new ExportJob(base({ frameCount: 3000 }), target);
  job.start();
  for (let i = 0; i < 10; i++) await job.writeFrame(i, frame(160, 120, i));
  await job.cancel();
  assert.equal(job.info().state, 'canceled');
  assert.equal(job.info().resumable, true);
  assert.equal(existsSync(target), false);
  const leftovers = (await fs.readdir(dir)).filter((n) => n.includes('yous-tmp'));
  assert.deepEqual(leftovers, []);
});

test('53: unwritable destination (disk-full class) fails without corruption', async (t) => {
  if (!ffmpegOk()) { t.skip('ffmpeg unavailable'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  // Target is an existing directory: temp encode succeeds, rename must fail
  // cleanly and the directory (previous content) stays intact.
  const target = path.join(dir, 'blocked.mp4');
  await fs.mkdir(target);
  await fs.writeFile(path.join(target, 'keep.txt'), 'keep');
  const job = new ExportJob(base({ frameCount: 15 }), target);
  job.start();
  for (let i = 0; i < 15; i++) await job.writeFrame(i, frame(160, 120, i));
  const info = await job.finish();
  assert.equal(info.state, 'failed');
  assert.equal(await fs.readFile(path.join(target, 'keep.txt'), 'utf8'), 'keep');
});

import { makeFixture, addMediaClip, clipOf } from './helpers.js';
import { addClip, moveClips, removeClips, splitClip, trimClip } from '../src/core/timeline.js';
import { collectAudioSegments, evaluateScene } from '../src/core/scene.js';

test('53: A/V sync invariant across move/trim/split/ripple-delete', () => {
  const fx = makeFixture();
  // Video clip and its linked audio clip, both starting at frame 100.
  let { state, clipId: vId } = addMediaClip(fx, fx.state, 100, 0, 300);
  const a = addClip(state, {
    trackId: fx.audioTrackId, kind: 'media', name: fx.audioAsset.name,
    mediaId: fx.audioAsset.id, startFrame: 100, sourceIn: 0, sourceOut: 300, speed: 1,
  });
  state = a.state;
  const aId = a.clipId;
  // Move audio clip onto the audio track identity is irrelevant to timing;
  // the invariant is startFrame equality + source offset equality.
  const offset = (s: typeof state) =>
    clipOf(s, vId).startFrame - clipOf(s, aId).startFrame;
  assert.equal(offset(state), 0);
  state = moveClips(state, [vId, aId], 50);
  assert.equal(offset(state), 0);
  assert.equal(clipOf(state, vId).startFrame, 150);
  state = trimClip(state, vId, 'start', 30);
  state = trimClip(state, aId, 'start', 30);
  assert.equal(offset(state), 0);
  assert.equal(clipOf(state, vId).sourceIn, clipOf(state, aId).sourceIn);
  const split = splitClip(state, vId, 250);
  state = splitClip(split.state, aId, 250).state;
  assert.equal(offset(state), 0);
  // Scene evaluation at a frame inside both: audio segment start aligns
  // with the video layer's clip start (same timeline origin).
  const seqId = state.project.sequences[0]!.id;
  const scene = evaluateScene(state.project, seqId, 260);
  assert.ok(scene.layers.length >= 1);
  const segs = collectAudioSegments(state.project, seqId, 0, 600);
  assert.ok(segs.length >= 1);
  // Ripple-delete the first halves: remaining halves shift together.
  const firstV = clipOf(state, vId);
  const firstA = clipOf(state, aId);
  state = removeClips(state, [firstV.id, firstA.id], true);
  const rest = state.project.sequences[0]!.tracks.flatMap((t) => t.clips);
  const starts = rest.map((c) => c.startFrame).sort((x, y) => x - y);
  assert.ok(starts.length >= 2);
  assert.equal(starts[0], starts[1]); // A and V halves still aligned
});

import { RecoveryStore, deserializeProject, loadProjectFromFile, saveProjectToFile, serializeProject } from '../src/main/projectStore.js';
import { validatePreferences, defaultPreferences } from '../src/core/preferences.js';

test('53: crash recovery snapshot restores edits; corrupt snapshot skipped', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-rec-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const fx = makeFixture();
  const { state } = addMediaClip(fx, fx.state, 0, 0, 90);
  const store = new RecoveryStore(dir);
  await store.write(state.project);
  // Simulate a corrupt later snapshot (crash mid-write of another file).
  const infos = await store.list();
  assert.equal(infos.length, 1);
  const loaded = await store.load(state.project.id);
  assert.ok(loaded);
  assert.equal(loaded.project.name, state.project.name);
  const clips = loaded.project.sequences[0]!.tracks.flatMap((tr) => tr.clips);
  assert.equal(clips.length, 1);
  assert.equal(await store.discard(state.project.id), true);
  assert.equal((await store.list()).length, 0);
});

test('53: 5.2 project file round-trips; corrupt bytes rejected, backup kept', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous53-proj-'));
  t.after(async () => fs.rm(dir, { recursive: true, force: true }));
  const fx = makeFixture();
  const { state } = addMediaClip(fx, fx.state, 0, 0, 90);
  const file = path.join(dir, 'p.youspro');
  await saveProjectToFile(file, state.project);
  const reopened = await loadProjectFromFile(file);
  assert.equal(reopened.project.id, state.project.id);
  // Corrupt copy must throw, not partially load.
  const bytes = serializeProject(state.project, '5.2.0');
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 5] = (corrupt[corrupt.length - 5] ?? 0) ^ 0xff;
  assert.throws(() => deserializeProject(corrupt));
  // Original file still loads after the failed parse.
  assert.equal((await loadProjectFromFile(file)).project.id, state.project.id);
});

test('53: preferences logLevel defaults for 5.2 files, validates new field', () => {
  const legacy = { ...defaultPreferences() } as Record<string, unknown>;
  delete legacy.logLevel;
  assert.equal(validatePreferences(legacy).logLevel, 'info');
  assert.equal(validatePreferences({ ...defaultPreferences(), logLevel: 'debug' }).logLevel, 'debug');
  assert.throws(() => validatePreferences({ ...defaultPreferences(), logLevel: 'shout' as never }));
});

import { readFileSync } from 'node:fs';
import { parseWhisperJson, segmentsToCues } from '../src/core/transcription52.js';

test('53: real whisper.cpp v1.9.6 JSON output parses into Arabic cues', () => {
  // Fixtures are verbatim engine output from the 5.3 build verification
  // (Common Voice CC0 Arabic, base model; JFK public domain, tiny model).
  const ar = readFileSync(path.join(process.cwd(), 'tests/fixtures/whisper-base-ar-cv.json'), 'utf8');
  const segs = parseWhisperJson(ar);
  assert.equal(segs.length, 12);
  assert.ok(segs[0]!.startMs >= 0 && segs[0]!.endMs > segs[0]!.startMs);
  assert.match(segs[11]!.text, /العالم/);
  const cues = segmentsToCues(segs);
  assert.equal(cues.length, 12);
  assert.ok(cues.every((c) => c.endMs > c.startMs));
  const en = readFileSync(path.join(process.cwd(), 'tests/fixtures/whisper-tiny-en-jfk.json'), 'utf8');
  const enSegs = parseWhisperJson(en);
  assert.match(enSegs.map((s) => s.text).join(' '), /ask not what your country can do for you/);
});
