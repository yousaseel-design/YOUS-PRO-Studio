import assert from 'node:assert/strict';
import { defaultDucking, defaultMasterAudio, defaultTrackAudio } from '../src/core/audio.js';
import { execFileSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { makeProject } from '../src/core/model.js';
import {
  AssetRegistry, hashFileStreaming, inspectMediaFile, kindForExtension,
  parseFfprobeJson, parseRangeHeader, sanitizeAsset,
} from '../src/main/assetRegistry.js';
import {
  assertAllowedChannel, assertTrustedSender, isAllowedNavigation, parseAssetId,
  parseDroppedPaths, parseExportFrame, parseExportRequest, parseJobId, parseSavePayload,
  parseSnapshotPng, CONTENT_SECURITY_POLICY, SECURITY_PREFERENCES,
} from '../src/main/ipcValidation.js';
import { makeAsset } from './helpers.js';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-assets-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

test('extension kinds and range parsing', () => {
  assert.equal(kindForExtension('a.MP4'), 'video');
  assert.equal(kindForExtension('a.wav'), 'audio');
  assert.equal(kindForExtension('a.png'), 'image');
  assert.equal(kindForExtension('a.exe'), null);
  assert.deepEqual(parseRangeHeader('bytes=0-99', 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRangeHeader('bytes=500-', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseRangeHeader('bytes=-100', 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRangeHeader('bytes=0-99999', 1000), { start: 0, end: 999 });
  assert.equal(parseRangeHeader('bytes=1000-', 1000), null);
  assert.equal(parseRangeHeader('garbage', 1000), null);
  assert.equal(parseRangeHeader(null, 1000), null);
});

test('ffprobe JSON parsing (video+audio, rotation, attached pic ignored)', () => {
  const parsed = parseFfprobeJson({
    format: { format_name: 'mov,mp4,m4a', duration: '12.5' },
    streams: [
      { codec_type: 'video', codec_name: 'mjpeg', width: 320, height: 320, disposition: { attached_pic: 1 } },
      {
        codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080,
        avg_frame_rate: '30000/1001', disposition: { attached_pic: 0 },
        side_data_list: [{ rotation: -90 }],
      },
      { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000' },
    ],
  });
  assert.equal(parsed.hasVideo, true);
  assert.equal(parsed.hasAudio, true);
  assert.equal(parsed.probe.videoCodec, 'h264');
  assert.deepEqual(parsed.probe.fps, { num: 30000, den: 1001 });
  assert.equal(parsed.probe.rotation, -90);
  assert.equal(parsed.probe.durationSec, 12.5);
  assert.equal(parsed.probe.channels, 2);
  const empty = parseFfprobeJson({});
  assert.equal(empty.hasVideo, false);
});

test('inspect real ffmpeg-generated media: probe, hash, kind, unsupported rejection', async (t) => {
  if (!ffmpegAvailable()) { t.skip('ffmpeg not available'); return; }
  const dir = await tempDir(t);
  const videoPath = path.join(dir, 'sample.mp4');
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', videoPath,
  ], { stdio: 'ignore' });
  const asset = await inspectMediaFile(videoPath);
  assert.equal(asset.kind, 'video');
  assert.equal(asset.state, 'online');
  assert.equal(asset.probe.width, 320);
  assert.equal(asset.probe.height, 240);
  assert.ok(Math.abs((asset.probe.durationSec ?? 0) - 2) < 0.3, `duration ${asset.probe.durationSec}`);
  assert.equal(asset.probe.channels, 1);
  assert.match(asset.contentHash, /^[0-9a-f]{64}$/);
  assert.equal(asset.contentHash, await hashFileStreaming(videoPath));
  assert.equal(sanitizeAsset(asset).absPath, undefined);

  const audioPath = path.join(dir, 'tone.wav');
  execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=1', audioPath], { stdio: 'ignore' });
  const audio = await inspectMediaFile(audioPath);
  assert.equal(audio.kind, 'audio');
  assert.equal(audio.state, 'online');
  assert.ok((audio.probe.sampleRate ?? 0) > 0);

  const imagePath = path.join(dir, 'pic.png');
  execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1', imagePath], { stdio: 'ignore' });
  const image = await inspectMediaFile(imagePath);
  assert.equal(image.kind, 'image');
  assert.equal(image.state, 'online');

  // Disguised file: text with .mp4 extension must not be marked online.
  const fakePath = path.join(dir, 'fake.mp4');
  await fs.writeFile(fakePath, 'this is not a video at all');
  const fake = await inspectMediaFile(fakePath);
  assert.equal(fake.state, 'unsupported');

  await assert.rejects(() => inspectMediaFile(path.join(dir, 'x.exe')), /امتداد/);
  await assert.rejects(() => inspectMediaFile(path.join(dir, 'missing.mp4')));
});

test('registry: sanitize, attachPaths rejects unknown/renderer paths, relink by hash only', async (t) => {
  const dir = await tempDir(t);
  const original = path.join(dir, 'orig.png');
  const copy = path.join(dir, 'elsewhere', 'renamed.png');
  const impostor = path.join(dir, 'orig2.png');
  await fs.mkdir(path.dirname(copy), { recursive: true });
  // Minimal PNG signature bytes are enough for hash/relink logic with probe off.
  const pngBytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(500, 7)]);
  await fs.writeFile(original, pngBytes);
  await fs.writeFile(copy, pngBytes);
  await fs.writeFile(impostor, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(500, 9)]));

  const registry = new AssetRegistry();
  const asset = await inspectMediaFile(original, { probe: false });
  const sanitized = registry.register(asset);
  assert.equal(sanitized.absPath, undefined);
  assert.equal(registry.pathFor(asset.id), original);

  const project = makeProject();
  project.mediaPool.push(sanitized);
  const attached = registry.attachPaths(structuredClone(project));
  assert.equal(attached.mediaPool[0]!.absPath, original);

  const unknown = makeProject();
  unknown.mediaPool.push(makeAsset());
  assert.throws(() => registry.attachPaths(unknown), /unknown asset/);

  // Relink to a renamed copy with identical content: OK.
  const relinked = await registry.relink(asset.id, copy, { probe: false });
  assert.equal(relinked.state, 'online');
  assert.equal(registry.pathFor(asset.id), copy);
  // Same size, different content: rejected even though the name could match.
  await assert.rejects(() => registry.relink(asset.id, impostor, { probe: false }), /بصمة/);
  // Auto-find by hash in a directory.
  const found = await registry.findRelinkCandidate(asset.id, dir);
  assert.ok(found === original || found === copy, `found ${found}`);
  // Refresh after deletion -> offline.
  await fs.unlink(copy);
  const refreshed = await registry.refresh(asset.id, { probe: false });
  assert.equal(refreshed!.state, 'offline');
});

test('IPC validation: channels, sender, payloads, dropped paths, security prefs', () => {
  assert.equal(assertAllowedChannel('project:save'), 'project:save');
  assert.throws(() => assertAllowedChannel('shell:exec'));
  assert.throws(() => assertAllowedChannel(42));
  assert.doesNotThrow(() => assertTrustedSender('app://app/renderer/index.html', true));
  assert.throws(() => assertTrustedSender('https://evil.example/', true));
  assert.throws(() => assertTrustedSender('app://app/renderer/index.html', false));
  assert.throws(() => assertTrustedSender(undefined, true));

  const project = makeProject();
  const parsed = parseSavePayload({ project, saveAs: false });
  assert.equal(parsed.project.id, project.id);
  assert.throws(() => parseSavePayload({ project, saveAs: 'yes' }));
  assert.throws(() => parseSavePayload({ project, saveAs: false, path: '/etc/passwd' }));
  const withPath = structuredClone(project);
  withPath.mediaPool.push({ ...makeAsset(), absPath: '/etc/passwd' });
  assert.throws(() => parseSavePayload({ project: withPath, saveAs: false }), /paths are rejected/);
  assert.throws(() => parseSavePayload(null));
  assert.throws(() => parseSavePayload({ project: { schemaVersion: 1 }, saveAs: false }));

  assert.equal(parseAssetId('123e4567-e89b-42d3-a456-426614174000'), '123e4567-e89b-42d3-a456-426614174000');
  assert.throws(() => parseAssetId('../../etc/passwd'));
  assert.deepEqual(parseDroppedPaths(['/home/user/a.mp4']), ['/home/user/a.mp4']);
  assert.throws(() => parseDroppedPaths(['relative/a.mp4']));
  assert.throws(() => parseDroppedPaths(['/a\0b']));
  assert.throws(() => parseDroppedPaths('not-array'));

  assert.equal(SECURITY_PREFERENCES.contextIsolation, true);
  assert.equal(SECURITY_PREFERENCES.nodeIntegration, false);
  assert.equal(SECURITY_PREFERENCES.sandbox, true);
  assert.equal(SECURITY_PREFERENCES.webSecurity, true);
  assert.match(CONTENT_SECURITY_POLICY, /object-src 'none'/);
  assert.ok(!CONTENT_SECURITY_POLICY.includes('unsafe-inline'));
  assert.ok(!CONTENT_SECURITY_POLICY.includes('unsafe-eval'));
  assert.equal(isAllowedNavigation('app://app/renderer/index.html'), true);
  assert.equal(isAllowedNavigation('https://example.com'), false);
  assert.equal(isAllowedNavigation('file:///etc/passwd'), false);
});

test('sandboxed preload: only electron import, channels match shared contract', async () => {
  const { CHANNELS } = await import('../src/shared/ipc.js');
  const src = await fs.readFile(path.join(process.cwd(), 'src/main/preload.ts'), 'utf8');
  const runtimeImports = [...src.matchAll(/^import\s+(?!type)[^;]*from\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(runtimeImports, ['electron']);
  for (const channel of Object.values(CHANNELS)) {
    assert.ok(src.includes(`'${channel}'`), `preload missing channel ${channel}`);
  }
});

test('Phase 2 IPC validation: export request, frames, snapshot, job ids', () => {
  const assetId = '123e4567-e89b-42d3-a456-426614174000';
  const valid = {
    format: 'mp4', width: 1920, height: 1080, fps: { num: 30000, den: 1001 },
    frameCount: 300, includeAudio: true, qualityMode: 'crf', crf: 18,
    videoBitrateKbps: 12000,
    audio: [{ assetId, startSec: 0, durationSec: 5, sourceInSec: 1, speed: 1, gainDb: -3, pan: 0.5, trackId: '123e4567-e89b-42d3-a456-426614174001', trackAudio: defaultTrackAudio() }],
    masterAudio: defaultMasterAudio(), ducking: defaultDucking(),
    suggestedName: '../../etc/evil',
  };
  const parsed = parseExportRequest(valid);
  assert.equal(parsed.width, 1920);
  assert.ok(!parsed.suggestedName.includes('/'), 'suggested name must be a bare file name');
  // Renderer-supplied paths / unknown fields are rejected everywhere.
  assert.throws(() => parseExportRequest({ ...valid, targetPath: '/tmp/x.mp4' }));
  assert.throws(() => parseExportRequest({
    ...valid, audio: [{ ...valid.audio[0], path: '/etc/passwd' }],
  }));
  assert.throws(() => parseExportRequest({ ...valid, width: 1919 }), /even/);
  assert.throws(() => parseExportRequest({ ...valid, width: 7680, height: 4320 }), /4K/);
  assert.throws(() => parseExportRequest({ ...valid, crf: 99 }));
  assert.throws(() => parseExportRequest({ ...valid, format: 'avi' }));
  assert.throws(() => parseExportRequest({ ...valid, frameCount: 0 }));
  assert.throws(() => parseExportRequest({
    ...valid, audio: [{ ...valid.audio[0], assetId: '../../etc/passwd' }],
  }));
  assert.throws(() => parseExportRequest({
    ...valid, audio: [{ ...valid.audio[0], startSec: 9999 }],
  }));
  assert.equal(parseJobId(assetId), assetId);
  assert.throws(() => parseJobId('not-a-job'));
  const frame = parseExportFrame({ jobId: assetId, index: 3, data: new Uint8Array(16) });
  assert.equal(frame.index, 3);
  assert.throws(() => parseExportFrame({ jobId: assetId, index: -1, data: new Uint8Array(16) }));
  assert.throws(() => parseExportFrame({ jobId: assetId, index: 0, data: [1, 2, 3] }));
  assert.throws(() => parseExportFrame({ jobId: assetId, index: 0, data: new Uint8Array(0) }));
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);
  assert.equal(parseSnapshotPng(png).byteLength, 10);
  assert.throws(() => parseSnapshotPng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), /not a PNG/);
  assert.throws(() => parseSnapshotPng('data:image/png;base64,AAAA'));
});
