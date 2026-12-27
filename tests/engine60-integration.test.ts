// 6.0 hybrid engine integration: preferences migration, hw-encoder args,
// IPC validation, and the native client against the real C++ binary when
// it has been built (native/build). The native test is explicit about the
// binary's presence instead of silently skipping the whole file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { defaultPreferences, validatePreferences } from '../src/core/preferences.js';
import { buildExportArgs, validateExportSettings } from '../src/main/mediaJobs.js';
import {
  NativeEngine60, parseHwEncoders60, hwEncoderName60, nativeBinaryCandidates60,
} from '../src/main/nativeEngine60.js';
import { parseExportRequest } from '../src/main/ipcValidation.js';
import { defaultMasterAudio, defaultDucking } from '../src/core/model.js';

test('6.0 preferences: engine60 defaults + migration from 5.9 file', () => {
  const prefs = defaultPreferences();
  assert.equal(prefs.engine60.mode, 'auto');
  const { engine60: _drop, ...legacy } = prefs;
  const migrated = validatePreferences(legacy);
  assert.equal(migrated.engine60.mode, 'auto');
  assert.equal(migrated.engine60.nativeEnhance, 'none');
  const custom = validatePreferences({
    ...prefs,
    engine60: { mode: 'gpu-only', threads: 4, cacheMB: 256, nativeEnhance: 'sharpen' },
  });
  assert.equal(custom.engine60.mode, 'gpu-only');
  assert.throws(() => validatePreferences({
    ...prefs, engine60: { mode: 'turbo', threads: 0, cacheMB: 512, nativeEnhance: 'none' },
  }));
  assert.throws(() => validatePreferences({
    ...prefs, engine60: { mode: 'auto', threads: 999, cacheMB: 512, nativeEnhance: 'none' },
  }));
});

const baseSettings = {
  format: 'mp4', width: 1920, height: 1080, fps: { num: 30, den: 1 },
  frameCount: 60, includeAudio: false, qualityMode: 'crf', crf: 18,
  videoBitrateKbps: 12000, audio: [],
  masterAudio: defaultMasterAudio(),
  ducking: defaultDucking(),
};

test('6.0 export args: software default unchanged, hw encoders mapped', () => {
  const soft = buildExportArgs(baseSettings as never, '/tmp/out.mp4');
  assert.ok(soft.includes('libx264'));
  const nv = buildExportArgs({ ...baseSettings, hwEncoder: 'h264_nvenc' } as never, '/tmp/out.mp4');
  assert.ok(nv.includes('h264_nvenc') && nv.includes('-cq'));
  assert.ok(!nv.includes('libx264'));
  const va = buildExportArgs({ ...baseSettings, hwEncoder: 'h264_vaapi' } as never, '/tmp/out.mp4');
  assert.ok(va.indexOf('-vaapi_device') > -1);
  assert.ok(va.indexOf('-vaapi_device') < va.indexOf('pipe:0'), 'vaapi device before inputs');
  assert.ok(va.join(' ').includes('format=nv12,hwupload'));
  assert.throws(() => validateExportSettings({ ...baseSettings, hwEncoder: 'h264_evil' }));
  assert.throws(() => validateExportSettings({ ...baseSettings, hwEncoder: '-i' }));
});

test('6.0 hw encoder parsing + naming', () => {
  const text = ' V....D h264_nvenc  NVIDIA\n V..... h264_qsv Intel\n A..... aac AAC\n';
  assert.deepEqual(parseHwEncoders60(text).sort(), ['h264_nvenc', 'h264_qsv']);
  assert.equal(hwEncoderName60('h265', 'videotoolbox'), 'hevc_videotoolbox');
  assert.equal(hwEncoderName60('vp9', 'nvenc'), null);
  const candidates = nativeBinaryCandidates60({
    resourcesPath: '/res', appPath: '/app', platform: 'win32', arch: 'x64', env: {},
  });
  assert.ok(candidates[0]!.endsWith(path.join('native', 'win32-x64', 'yous-engine.exe')));
});

test('6.0 IPC: export engine fields validated, unknown rejected', () => {
  const req = {
    format: 'mp4', width: 1280, height: 720, fps: { num: 30, den: 1 },
    frameCount: 30, includeAudio: false, qualityMode: 'crf', crf: 18,
    videoBitrateKbps: 8000, audio: [],
    masterAudio: baseSettings.masterAudio, ducking: baseSettings.ducking,
    suggestedName: 'x', engineMode: 'gpu-only', nativeEnhance: 'sharpen', engineThreads: 4,
  };
  const parsed = parseExportRequest(req);
  assert.equal(parsed.engineMode, 'gpu-only');
  assert.equal(parsed.nativeEnhance, 'sharpen');
  const parsedDenoise = parseExportRequest({ ...req, nativeEnhance: 'denoise' });
  assert.equal(parsedDenoise.nativeEnhance, 'denoise');
  assert.throws(() => parseExportRequest({ ...req, engineMode: 'turbo' }));
  assert.throws(() => parseExportRequest({ ...req, hwEncoder: 'h264_nvenc' }));
});

test('6.0 native client: real binary info/frame/bench when built', async (t) => {
  const appPath = path.join(process.cwd());
  const engine = new NativeEngine60({ appPath });
  if (!engine.binaryPath || !existsSync(engine.binaryPath)) {
    t.diagnostic('native binary not built in this environment; client reports unavailable');
    const info = await engine.info();
    assert.equal(info.available, false);
    assert.ok(info.error);
    return;
  }
  try {
    const info = await engine.info();
    assert.equal(info.available, true);
    assert.ok(info.cpuThreads >= 1);
    const rgba = Buffer.alloc(64 * 64 * 4, 128);
    const out = await engine.processFrame('sharpen', 64, 64, rgba, { amount: 0.6 }, 2);
    assert.equal(out.rgba.length, rgba.length);
    const bench = await engine.bench(640, 360, 10, 1, 'color');
    assert.ok(bench.fps > 0);
    const noisy = Buffer.alloc(33 * 19 * 4);
    for (let y = 0; y < 19; y++) {
      for (let x = 0; x < 33; x++) {
        const i = (y * 33 + x) * 4;
        const v = (x + y) % 7 === 0 ? 255 : 128;
        noisy[i] = v; noisy[i + 1] = v; noisy[i + 2] = v; noisy[i + 3] = 173;
      }
    }
    const denoised = await engine.processFrame(
      'denoise', 33, 19, noisy, { strength: 0.8 }, 2);
    assert.equal(denoised.rgba.length, noisy.length);
    assert.ok(!denoised.rgba.equals(noisy), 'denoise changes noisy pixels');
    for (let i = 3; i < denoised.rgba.length; i += 4) {
      assert.equal(denoised.rgba[i], 173, 'denoise preserves alpha');
    }
    const denoiseBench = await engine.bench(320, 180, 3, 2, 'denoise');
    assert.equal(denoiseBench.op, 'denoise');
    assert.ok(denoiseBench.fps > 0);
    await assert.rejects(() => engine.processFrame('color', 64, 64, Buffer.alloc(10)));
  } finally {
    engine.dispose();
  }
});
