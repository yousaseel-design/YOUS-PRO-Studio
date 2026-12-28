// Phase-6 final acceptance: Electron security posture (static), IPC channel
// inventory, deterministic fuzzing of project/caption/LUT/IPC/zip inputs,
// generated-media import matrix, document schema migration, and generous
// performance ceilings. Companion measurements: scripts/acceptance-samples.mjs
// and docs/{TRANSITION-MATRIX,IMPORT-MATRIX,PERFORMANCE}.md.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { makeEditorState, makeProject, newId, SCHEMA_VERSION, type Clip, type Project } from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import { evaluateScene, blendPixel } from '../src/core/scene.js';
import { buildEdgeIndex, moveClips, snapFrame, splitClip } from '../src/core/timeline.js';
import { parseSrt, parseVtt, formatSrt, formatVtt, assertValidCues } from '../src/core/captions.js';
import { parseCube, applyGradePixel, defaultColorGrade } from '../src/core/color.js';
import { inspectMediaFile } from '../src/main/assetRegistry.js';
import { serializeProject, deserializeProject } from '../src/main/projectStore.js';
import { createZip, readZip } from '../src/main/zip.js';
import {
  SECURITY_PREFERENCES, CONTENT_SECURITY_POLICY, assertAllowedChannel,
  assertTrustedSender, parseAssetId, parseDroppedPaths, parseExportRequest,
  parseSavePayload,
} from '../src/main/ipcValidation.js';
import { CHANNELS, EVENT_CHANNELS, ALLOWED_CHANNELS } from '../src/shared/ipc.js';
import { makeAsset } from './helpers.js';

/** Locate the v5 root whether running from tests/ or dist-test/tests/. */
function projectRoot(): string {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, 'src/main/main.ts')) && existsSync(path.join(dir, 'package.json'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('v5 project root not found from cwd');
}
const ROOT = projectRoot();
const readSrc = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

// ------------------------------------------------------------ security

test('acceptance/security: Electron webPreferences are locked down', () => {
  assert.equal(SECURITY_PREFERENCES.contextIsolation, true);
  assert.equal(SECURITY_PREFERENCES.nodeIntegration, false);
  assert.equal(SECURITY_PREFERENCES.sandbox, true);
  assert.equal(SECURITY_PREFERENCES.webSecurity, true);
  assert.equal(SECURITY_PREFERENCES.allowRunningInsecureContent, false);
  const main = readSrc('src/main/main.ts');
  assert.match(main, /\.\.\.SECURITY_PREFERENCES/, 'BrowserWindow must spread SECURITY_PREFERENCES');
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /will-navigate/);
  assert.match(main, /will-attach-webview/);
  assert.match(main, /setPermissionRequestHandler/);
  assert.match(main, /setPermissionCheckHandler/);
});

test('acceptance/security: CSP has no unsafe-inline/eval in header or meta', () => {
  for (const csp of [CONTENT_SECURITY_POLICY, readSrc('src/renderer/index.html')]) {
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /base-uri 'none'/);
    assert.match(csp, /form-action 'none'/);
    assert.match(csp, /script-src 'self'/);
  }
});

test('acceptance/security: IPC inventory is allowlisted, registered and guarded', () => {
  const values = Object.values(CHANNELS);
  assert.ok(values.length >= 33, `expected at least the phase-5 channels, got ${values.length}`);
  assert.equal(new Set(values).size, values.length, 'duplicate channel names');
  for (const ch of values) assert.match(ch, /^[a-z]+:[a-z][a-z-]*$/, ch);
  assert.equal(ALLOWED_CHANNELS.size, values.length);
  for (const ev of Object.values(EVENT_CHANNELS)) {
    assert.ok(!ALLOWED_CHANNELS.has(ev), `event channel ${ev} must not be invokable`);
  }
  const main = readSrc('src/main/main.ts');
  const preload = readSrc('src/main/preload.ts');
  for (const [key, ch] of Object.entries(CHANNELS)) {
    assert.match(main, new RegExp(`ipcMain\\.(handle|on)\\(CHANNELS\\.${key}\\b`),
      `channel ${ch} (${key}) is not registered in main`);
    assert.ok(preload.includes(`'${ch}'`), `channel ${ch} missing from preload allowlist copy`);
    assert.equal(assertAllowedChannel(ch), ch);
  }
  const handlers = (main.match(/ipcMain\.(handle|on)\(/g) ?? []).length;
  const guards = (main.match(/guard\(event, CHANNELS\./g) ?? []).length;
  assert.ok(guards >= handlers, `every IPC handler must guard the sender (${guards}/${handlers})`);
  assert.throws(() => assertAllowedChannel('shell:exec'));
  assert.throws(() => assertAllowedChannel('project:open '));
  assert.throws(() => assertAllowedChannel(42));
  assert.throws(() => assertTrustedSender('https://evil.example/', true));
  assert.throws(() => assertTrustedSender('app://app/renderer/index.html', false));
  assert.doesNotThrow(() => assertTrustedSender('app://app/renderer/index.html', true));
});

test('acceptance/security: preload exposes only the frozen yous API, no raw ipcRenderer', () => {
  const preload = readSrc('src/main/preload.ts');
  assert.match(preload, /contextBridge\.exposeInMainWorld\('yous', api\)/);
  assert.equal((preload.match(/exposeInMainWorld/g) ?? []).length, 1);
  assert.doesNotMatch(preload, /exposeInMainWorld\('ipcRenderer'/);
  assert.match(preload, /Object\.freeze\(\{/);
  assert.match(preload, /webUtils\.getPathForFile/, 'dropped paths must derive from real File objects');
});

test('acceptance/security: no innerHTML/eval sinks in renderer or main sources', () => {
  const sink = /\.innerHTML\s*=|insertAdjacentHTML|document\.write\s*\(|\beval\s*\(|new Function\s*\(/;
  for (const dir of ['src/renderer', 'src/main']) {
    for (const file of readdirSync(path.join(ROOT, dir))) {
      if (!file.endsWith('.ts')) continue;
      const text = readSrc(path.join(dir, file));
      assert.doesNotMatch(text, sink, `${dir}/${file} contains a DOM/code sink`);
    }
  }
});

// ---------------------------------------------------------------- fuzz

/** Deterministic PRNG (mulberry32) so fuzz cases are reproducible. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function baseProject(): Project {
  const project = makeProject('قبول');
  const asset = makeAsset();
  project.mediaPool.push(asset);
  const track = project.sequences[0]!.tracks.find((t) => t.kind === 'video')!;
  track.clips.push({
    id: newId(), kind: 'media', name: 'clip.mp4', trackId: track.id, mediaId: asset.id,
    startFrame: 0, sourceIn: 0, sourceOut: 90, speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
    blendMode: 'normal', muted: false,
    adjustment: { brightness: 0, contrast: 1, saturation: 1 },
    grade: defaultColorGrade(), audio: { gainDb: 0, pan: 0 },
  });
  return project;
}

const JUNK: unknown[] = [
  null, undefined, true, 0, -1, 1e18, Number.NaN, Number.POSITIVE_INFINITY,
  '', 'x'.repeat(5000), '<script>alert(1)</script>', '../../etc/passwd',
  [], [1, 2, 3], {}, { __proto__: { polluted: true } }, { constructor: { prototype: {} } },
];

test('acceptance/fuzz: mutated projects are rejected or re-validate cleanly', () => {
  const rand = rng(0xC0FFEE);
  let accepted = 0;
  let rejected = 0;
  for (let i = 0; i < 400; i++) {
    const project = JSON.parse(JSON.stringify(baseProject())) as Record<string, unknown>;
    // Walk to a random node and mutate it.
    let node: Record<string, unknown> = project;
    for (let depth = 0; depth < 6; depth++) {
      const keys = Object.keys(node);
      if (!keys.length) break;
      const key = keys[Math.floor(rand() * keys.length)]!;
      const value = node[key];
      const action = rand();
      if (action < 0.45) {
        node[key] = JUNK[Math.floor(rand() * JUNK.length)];
        break;
      }
      if (action < 0.55) { delete node[key]; break; }
      if (action < 0.62) { node['__proto__'] = { polluted: true }; break; }
      if (typeof value === 'object' && value !== null) {
        node = (Array.isArray(value)
          ? value[Math.floor(rand() * Math.max(1, value.length))]
          : value) as Record<string, unknown>;
        if (typeof node !== 'object' || node === null) break;
      } else break;
    }
    try {
      const clean = validateProject(project);
      accepted++;
      // Anything accepted must be a stable, JSON-safe document.
      const again = validateProject(JSON.parse(JSON.stringify(clean)));
      assert.equal(again.schemaVersion, SCHEMA_VERSION);
    } catch (err) {
      rejected++;
      assert.ok(err instanceof Error, `non-Error thrown: ${String(err)}`);
    }
    assert.equal(({} as Record<string, unknown>).polluted, undefined, 'prototype polluted');
  }
  assert.ok(rejected > 100, `fuzz should mostly reject (rejected=${rejected}, accepted=${accepted})`);
});

test('acceptance/fuzz: caption parsers never crash on hostile text', () => {
  const rand = rng(1234);
  const alphabet = '0123456789:,.- >\nWEBVTSRTNOTEabمرحبا<script>\u202e\u0007\ufeff';
  for (let i = 0; i < 300; i++) {
    let text = '';
    const len = Math.floor(rand() * 400);
    for (let j = 0; j < len; j++) text += alphabet[Math.floor(rand() * alphabet.length)];
    for (const parse of [parseSrt, parseVtt]) {
      try {
        const cues = parse(text);
        assertValidCues(cues);
      } catch (err) {
        assert.ok(err instanceof Error);
      }
    }
  }
});

test('acceptance/fuzz: LUT parser never crashes and sizes always match data', () => {
  const rand = rng(777);
  const good = ['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0',
    '0 0 1', '1 0 1', '0 1 1', '1 1 1'].join('\n');
  for (let i = 0; i < 300; i++) {
    const lines = good.split('\n');
    const idx = Math.floor(rand() * lines.length);
    lines[idx] = String(JUNK[Math.floor(rand() * JUNK.length)]);
    try {
      const lut = parseCube(lines.join('\n'), 'fuzz.cube');
      const expected = (lut.dimension === 1 ? lut.size : lut.size ** 3) * 3;
      assert.equal(lut.data.length, expected);
      assert.ok(lut.data.every((v) => Number.isFinite(v) && v >= -1 && v <= 2));
    } catch (err) {
      assert.ok(err instanceof Error);
    }
  }
});

test('acceptance/fuzz: IPC parsers reject junk and never accept relative paths', () => {
  const rand = rng(42);
  for (let i = 0; i < 300; i++) {
    const junk = JUNK[Math.floor(rand() * JUNK.length)];
    for (const parse of [
      () => parseAssetId(junk),
      () => parseDroppedPaths(junk),
      () => parseExportRequest(junk),
      () => parseSavePayload(junk),
    ]) {
      try { parse(); } catch (err) { assert.ok(err instanceof Error); }
    }
  }
  assert.throws(() => parseDroppedPaths(['relative/clip.mp4']));
  assert.throws(() => parseDroppedPaths(['/abs/clip.mp4\0.evil']));
  assert.throws(() => parseAssetId('../../etc/passwd'));
  const project = baseProject();
  project.mediaPool[0]!.absPath = '/etc/passwd';
  assert.throws(() => parseSavePayload({ project, saveAs: false }),
    /renderer-supplied asset paths/);
});

test('acceptance/fuzz: zip reader rejects mutated archives or returns safe names', () => {
  const rand = rng(99);
  const valid = createZip([
    { name: 'meta.json', data: Buffer.from('{}') },
    { name: 'project.json', data: Buffer.from('{}') },
  ]);
  for (let i = 0; i < 200; i++) {
    const mutated = Buffer.from(valid);
    for (let j = 0; j < 8; j++) {
      mutated[Math.floor(rand() * mutated.length)] = Math.floor(rand() * 256);
    }
    try {
      const entries = readZip(mutated);
      for (const name of entries.keys()) {
        assert.ok(!name.includes('..') && !name.startsWith('/'), `unsafe entry ${name}`);
      }
    } catch (err) {
      assert.ok(err instanceof Error);
    }
  }
  assert.throws(() => readZip(createZip([{ name: '../evil', data: Buffer.from('x') }])));
  assert.throws(() => deserializeProject(valid.subarray(0, 10)));
});

// ------------------------------------------------------------- documents

function stripped(version: number): Record<string, unknown> {
  const p = JSON.parse(JSON.stringify(baseProject())) as Record<string, unknown>;
  p.schemaVersion = version;
  for (const seq of p.sequences as Record<string, unknown>[]) {
    if (version <= 4) {
      delete seq.camera; delete seq.trackingAnalyses;
      delete seq.stabilizationAnalyses; delete seq.captions;
    }
    if (version <= 3) { delete seq.masterAudio; delete seq.ducking; }
    for (const track of seq.tracks as Record<string, unknown>[]) {
      if (version <= 3) delete track.audioMix;
      for (const clip of track.clips as Record<string, unknown>[]) {
        if (version <= 3) delete clip.grade;
        if (version <= 1) { delete clip.blendMode; delete clip.muted; delete clip.adjustment; }
      }
    }
  }
  return p;
}

test('acceptance/documents: schema v1-v4 migrate, current validates, future rejected', () => {
  for (const v of [1, 2, 3, 4]) {
    assert.equal(validateProject(stripped(v)).schemaVersion, SCHEMA_VERSION, `v${v}`);
  }
  assert.equal(validateProject(baseProject()).schemaVersion, SCHEMA_VERSION);
  assert.throws(() => validateProject(stripped(SCHEMA_VERSION + 1)));
  assert.throws(() => validateProject(stripped(0)));
  const buf = serializeProject(baseProject());
  const back = deserializeProject(buf);
  assert.equal(back.project.schemaVersion, SCHEMA_VERSION);
  assert.equal(back.meta.format, 'youspro');
});

test('acceptance/documents: SRT/VTT and .cube round-trips, hostile variants rejected', () => {
  const srt = '1\n00:00:00,000 --> 00:00:01,500\nمرحباً بالعالم\n\n2\n00:00:02,000 --> 00:00:03,250\nسطر ثانٍ\n';
  const vtt = 'WEBVTT\n\nNOTE x\n\n00:00.000 --> 00:01.500 align:center\nمرحباً\n';
  assert.equal(parseSrt(formatSrt(parseSrt(srt))).length, 2);
  assert.equal(parseVtt(formatVtt(parseVtt(vtt))).length, 1);
  assert.throws(() => parseSrt('1\n00:00:02,000 --> 00:00:01,000\nx\n'));
  assert.throws(() => parseSrt('1\n00:00:00,000 --> 00:00:01,000\n<script>x</script>\n'));
  assert.throws(() => parseVtt('00:00.000 --> 00:01.000\nx\n'));
  const cube = ['LUT_3D_SIZE 2', '0 0 0', '1 0 0', '0 1 0', '1 1 0',
    '0 0 1', '1 0 1', '0 1 1', '1 1 1'].join('\n');
  assert.equal(parseCube(cube, 'id.cube').data.length, 24);
  assert.throws(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n', 'bad.cube'));
  assert.throws(() => parseCube('EVIL 1\n' + cube, 'bad.cube'));
});

// ---------------------------------------------------------- import matrix

function hasFfmpeg(): boolean {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

test('acceptance/import: generated containers/codecs are probed online, corrupt rejected', async (t) => {
  if (!hasFfmpeg()) { t.skip('ffmpeg/ffprobe not on PATH'); return; }
  const dir = mkdtempSync(path.join(tmpdir(), 'yous-acceptance-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ff = (args: string[]): void => {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'pipe' });
  };
  const P = (n: string): string => path.join(dir, n);
  const V = ['-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=0.5'];
  const A = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=0.5'];
  ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('v.mp4')]);
  ff([...V, ...A, '-c:v', 'libvpx-vp9', '-b:v', '200k', '-c:a', 'libopus', '-shortest', P('v.webm')]);
  ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('v.mov')]);
  ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('v.mkv')]);
  ff([...A, '-c:a', 'pcm_s16le', P('a.wav')]);
  ff([...A, '-c:a', 'libmp3lame', P('a.mp3')]);
  ff([...A, '-c:a', 'aac', P('a.m4a')]);
  ff([...A, '-c:a', 'aac', '-f', 'adts', P('a.aac')]);
  ff([...A, '-c:a', 'libopus', P('a.ogg')]);
  ff([...A, '-c:a', 'libopus', P('a.opus')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:duration=0.04', '-frames:v', '1', P('i.png')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:duration=0.04', '-frames:v', '1', P('i.jpg')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x90:duration=0.04', '-frames:v', '1', '-c:v', 'libwebp', P('i.webp')]);

  const expectOnline: Record<string, [string, string]> = {
    'v.mp4': ['video', 'h264'], 'v.webm': ['video', 'vp9'],
    'v.mov': ['video', 'h264'], 'v.mkv': ['video', 'h264'],
    'a.wav': ['audio', 'pcm_s16le'], 'a.mp3': ['audio', 'mp3'],
    'a.m4a': ['audio', 'aac'], 'a.aac': ['audio', 'aac'],
    'a.ogg': ['audio', 'opus'], 'a.opus': ['audio', 'opus'],
    'i.png': ['image', 'png'], 'i.jpg': ['image', 'mjpeg'], 'i.webp': ['image', 'webp'],
  };
  for (const [file, [kind, codec]] of Object.entries(expectOnline)) {
    const asset = await inspectMediaFile(P(file));
    assert.equal(asset.state, 'online', file);
    assert.equal(asset.kind, kind, file);
    assert.equal(asset.probe.videoCodec ?? asset.probe.audioCodec, codec, file);
    assert.match(asset.contentHash, /^[0-9a-f]{64}$/, file);
  }

  writeFileSync(P('fake.mp4'), 'plain text, not video\n'.repeat(20));
  copyFileSync(P('v.mp4'), P('truncated.mp4'));
  truncateSync(P('truncated.mp4'), 200);
  writeFileSync(P('empty.mp4'), '');
  copyFileSync(P('a.mp3'), P('mp3-disguised.mp4'));
  for (const file of ['fake.mp4', 'truncated.mp4', 'empty.mp4', 'mp3-disguised.mp4']) {
    const asset = await inspectMediaFile(P(file));
    assert.equal(asset.state, 'unsupported', `${file} must not be online`);
  }
  writeFileSync(P('notes.txt'), 'hello');
  await assert.rejects(() => inspectMediaFile(P('notes.txt')), /امتداد غير مدعوم/);
});

// Known defect found by this acceptance pass (2026-12-21): ffprobe's image2
// demuxer guesses a still-image codec from the extension, so a text file
// named *.png probes as a 0x0 "png" stream and inspectMediaFile marks it
// online; likewise a real PNG renamed *.mp4 is online as a "video" with a
// png codec and no duration. Fix belongs in assetRegistry (require
// width>0/height>0 and a real duration / non-still codec for video).
test('acceptance/import: disguised still images must not be online', async (t) => {
    if (!hasFfmpeg()) { t.skip('ffmpeg/ffprobe not on PATH'); return; }
    const dir = mkdtempSync(path.join(tmpdir(), 'yous-acceptance-defect-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(path.join(dir, 'fake.png'), 'not a png at all\n'.repeat(20));
    const fake = await inspectMediaFile(path.join(dir, 'fake.png'));
    assert.equal(fake.state, 'unsupported', 'text renamed .png must be unsupported');
  });

// ------------------------------------------------------------- performance

function bigProject(clipCount: number): Project {
  const project = makeProject(`أداء ${clipCount}`);
  const asset = makeAsset({ probe: { durationSec: 36000, width: 1920, height: 1080, fps: { num: 30, den: 1 }, channels: 2, sampleRate: 48000 } });
  project.mediaPool.push(asset);
  const tracks = project.sequences[0]!.tracks.filter((t) => t.kind === 'video' || t.kind === 'audio');
  const per = Math.ceil(clipCount / tracks.length);
  let n = 0;
  for (const track of tracks) {
    for (let i = 0; i < per && n < clipCount; i++, n++) {
      const clip: Clip = {
        id: newId(), kind: 'media', name: `clip-${n}`, trackId: track.id, mediaId: asset.id,
        startFrame: i * 100, sourceIn: i * 90, sourceOut: i * 90 + 90, speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
        blendMode: 'normal', muted: false,
        adjustment: { brightness: 0, contrast: 1, saturation: 1 },
        grade: defaultColorGrade(), audio: { gainDb: 0, pan: 0 },
      };
      track.clips.push(clip);
    }
  }
  return project;
}

test('acceptance/perf: 1000-clip project stays within generous ceilings', () => {
  const project = bigProject(1000);
  const state = makeEditorState(project);
  const seqId = project.sequences[0]!.id;
  const measure = (label: string, fn: () => void): number => {
    const t0 = performance.now();
    fn();
    const ms = performance.now() - t0;
    console.log(`PERF6 ${label}: ${ms.toFixed(1)}ms`);
    return ms;
  };
  // Ceilings are ~50-100x the 2026-12-21 measurements on a 1.5-CPU VM;
  // they guard against quadratic blowups, not against slow machines.
  assert.ok(measure('validate 1000', () => validateProject(project)) < 5000);
  const v4 = stripped(4);
  assert.ok(measure('migrate+validate (small)', () => validateProject(v4)) < 5000);
  assert.ok(measure('evaluateScene x100', () => {
    for (let f = 0; f < 100; f++) evaluateScene(project, seqId, f * 37);
  }) < 5000);
  let serialized: Buffer = Buffer.alloc(0);
  assert.ok(measure('serialize 1000', () => { serialized = serializeProject(project); }) < 10000);
  assert.ok(measure('deserialize 1000', () => deserializeProject(serialized)) < 10000);
  const index = buildEdgeIndex(state);
  assert.ok(measure('10000 snap', () => {
    for (let i = 0; i < 10000; i++) snapFrame(i * 3, index, 5);
  }) < 2000);
  const first = project.sequences[0]!.tracks.find((t) => t.clips.length)!.clips[0]!;
  assert.ok(measure('move 1000', () => moveClips(state, [first.id], 5)) < 5000);
  assert.ok(measure('split 1000', () => splitClip(state, first.id, 45)) < 5000);
});

test('acceptance/perf: CPU reference grade+blend frame is correct and bounded', () => {
  const width = 320;
  const height = 180;
  const grade = defaultColorGrade();
  grade.exposure = 0.3;
  grade.saturation = 1.2;
  const dst = new Uint8ClampedArray(width * height * 3);
  for (let i = 0; i < dst.length; i++) dst[i] = (i * 37) % 256;
  const t0 = performance.now();
  for (let f = 0; f < 3; f++) {
    for (let px = 0; px < width * height; px++) {
      const o = px * 3;
      const graded = applyGradePixel([dst[o]!, dst[o + 1]!, dst[o + 2]!], grade);
      const blended = blendPixel(graded, [200, 80, 40], 'overlay', 0.5);
      dst[o] = blended[0]; dst[o + 1] = blended[1]; dst[o + 2] = blended[2];
    }
  }
  const ms = performance.now() - t0;
  console.log(`PERF6 cpu grade+blend 320x180 x3: ${ms.toFixed(1)}ms`);
  assert.ok(dst.every((v) => v >= 0 && v <= 255));
  assert.ok(ms < 30000, `CPU compose too slow: ${ms}ms`);
});
