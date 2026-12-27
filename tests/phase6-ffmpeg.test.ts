import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  REQUIRED_ENCODERS, REQUIRED_FILTERS,
  bundledCandidateDirs, evaluateCapabilities, parseChecksumsFile,
  parseEncoders, parseFfmpegVersion, parseFilters, platformKey,
  resolveFfmpegRuntime, sha256Matches,
  type CommandRunner,
} from '../src/main/ffmpegRuntime.js';

const VERSION_TEXT = [
  'ffmpeg version n8.1.3-1018-g945159fc5b-20261130 Copyright (c) 2000-2026 the FFmpeg developers',
  'built with gcc 16.2.0 (crosstool-NG 1.29.0.36_fbb6372)',
  'configuration: --prefix=/ffbuild/prefix --enable-gpl --enable-version3 --enable-libx264 --enable-libvpx --enable-libopus',
  'libavutil      60. 26.104 / 60. 26.104',
].join('\n');

const ENCODERS_TEXT = [
  'Encoders:',
  ' V..... = Video',
  ' ------',
  ' V....D libx264              libx264 H.264 / AVC (codec h264)',
  ' V....D libvpx-vp9           libvpx VP9 (codec vp9)',
  ' A....D aac                  AAC (Advanced Audio Coding)',
  ' A....D libopus              libopus Opus (codec opus)',
].join('\n');

const FILTERS_TEXT = [
  'Filters:',
  '  T. = Timeline support',
  ...REQUIRED_FILTERS.map((f) => ` .. ${f.padEnd(20)} A->A       description`),
].join('\n');

function fakeRunner(behavior: (file: string, args: string[]) => { code: number | null; stdout: string }):
  CommandRunner {
  return async (file, args) => ({ stderr: '', ...behavior(file, args) });
}

const goodRunner = fakeRunner((_file, args) => {
  if (args.includes('-version')) return { code: 0, stdout: VERSION_TEXT };
  if (args.includes('-encoders')) return { code: 0, stdout: ENCODERS_TEXT };
  if (args.includes('-filters')) return { code: 0, stdout: FILTERS_TEXT };
  return { code: 1, stdout: '' };
});

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-ffmpeg-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

async function fakeBinaries(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  for (const name of ['ffmpeg', 'ffprobe']) {
    await fs.writeFile(path.join(dir, name), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }
}

// ------------------------------------------------------------ pure parsing

test('parseFfmpegVersion extracts version and GPLv3 license', () => {
  const parsed = parseFfmpegVersion(VERSION_TEXT);
  assert.equal(parsed?.version, 'n8.1.3-1018-g945159fc5b-20261130');
  assert.equal(parsed?.license, 'GPL-3.0-or-later');
  assert.equal(parseFfmpegVersion('not ffmpeg output'), null);
  assert.equal(parseFfmpegVersion(''), null);
  const lgplish = parseFfmpegVersion('ffmpeg version 8.1\nconfiguration: --enable-libvpx');
  assert.equal(lgplish?.license, 'unknown');
});

test('parseEncoders/parseFilters read real listing shapes', () => {
  const enc = parseEncoders(ENCODERS_TEXT);
  for (const name of REQUIRED_ENCODERS) assert.ok(enc.has(name), name);
  const fil = parseFilters(FILTERS_TEXT);
  for (const name of REQUIRED_FILTERS) assert.ok(fil.has(name), name);
  // Real filter lines carry timeline/slice flags in the first column.
  const real = parseFilters(' TS bass              A->A       Boost or cut lower frequencies.\n' +
    ' .. sidechaincompress AA->A      Sidechain compressor.');
  assert.ok(real.has('bass') && real.has('sidechaincompress'));
});

test('evaluateCapabilities reports missing names', () => {
  const ok = evaluateCapabilities(ENCODERS_TEXT, FILTERS_TEXT);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.missing, []);
  const bad = evaluateCapabilities(' V....D libx264 x', '');
  assert.equal(bad.ok, false);
  assert.ok(bad.missing.includes('libvpx-vp9'));
  assert.ok(bad.missing.includes('loudnorm'));
  assert.equal(bad.encoders['libx264'], true);
});

test('sha256Matches accepts only equal 64-hex digests', () => {
  const digest = '3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da';
  assert.equal(sha256Matches(digest, digest), true);
  assert.equal(sha256Matches(digest.toUpperCase(), digest), true);
  // One flipped nibble must be refused (the fetch script relies on this).
  assert.equal(sha256Matches(digest.replace('3', '4'), digest), false);
  assert.equal(sha256Matches(digest.slice(0, 63), digest), false);
  assert.equal(sha256Matches('not-a-hash', digest), false);
  assert.equal(sha256Matches(null, digest), false);
  assert.equal(sha256Matches(digest, undefined), false);
});

test('parseChecksumsFile reads sha256sum format', () => {
  const map = parseChecksumsFile(
    '3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da  ffmpeg-linux.tar.xz\n' +
    'garbage line\n' +
    '69F58130894C67902D03A475CC3FAEC8ED621118F803B32A954D430035762264 *ffmpeg-win.zip\n');
  assert.equal(map.get('ffmpeg-linux.tar.xz'),
    '3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da');
  assert.equal(map.get('ffmpeg-win.zip'),
    '69f58130894c67902d03a475cc3faec8ed621118f803b32a954d430035762264');
  assert.equal(map.size, 2);
});

test('bundledCandidateDirs order: env override, resources, vendor', () => {
  const dirs = bundledCandidateDirs({
    env: { YOUS_FFMPEG_DIR: '/opt/ff' },
    resourcesPath: '/app/resources',
    appPath: '/proj/v5',
    platform: 'linux', arch: 'x64',
  });
  assert.deepEqual(dirs, [
    '/opt/ff',
    '/app/resources/ffmpeg',
    '/app/resources/ffmpeg/linux-x64',
    '/proj/v5/vendor/ffmpeg/linux-x64',
    '/proj/vendor/ffmpeg/linux-x64',
  ]);
  assert.equal(platformKey('win32', 'x64'), 'windows-x64');
  assert.equal(platformKey('darwin', 'arm64'), 'macos-arm64');
});

// --------------------------------------------------------------- resolution

test('resolver prefers a working bundled copy', async (t) => {
  const dir = await tempDir(t);
  const bundled = path.join(dir, 'resources', 'ffmpeg');
  await fakeBinaries(bundled);
  const status = await resolveFfmpegRuntime({
    resourcesPath: path.join(dir, 'resources'),
    env: {}, platform: 'linux', arch: 'x64', runner: goodRunner,
  });
  assert.equal(status.source, 'bundled');
  assert.equal(status.ffmpegPath, path.join(bundled, 'ffmpeg'));
  assert.equal(status.version, 'n8.1.3-1018-g945159fc5b-20261130');
  assert.equal(status.license, 'GPL-3.0-or-later');
  assert.equal(status.capabilities.ok, true);
});

test('resolver falls through a capability-less bundled copy to PATH', async (t) => {
  const dir = await tempDir(t);
  await fakeBinaries(path.join(dir, 'resources', 'ffmpeg'));
  const runner = fakeRunner((file, args) => {
    const bundled = file.includes('resources');
    if (args.includes('-version')) return { code: 0, stdout: VERSION_TEXT };
    if (args.includes('-encoders')) {
      return { code: 0, stdout: bundled ? ' V....D mpeg4 x' : ENCODERS_TEXT };
    }
    if (args.includes('-filters')) return { code: 0, stdout: FILTERS_TEXT };
    return { code: 1, stdout: '' };
  });
  const status = await resolveFfmpegRuntime({
    resourcesPath: path.join(dir, 'resources'),
    env: {}, platform: 'linux', arch: 'x64', runner,
  });
  assert.equal(status.source, 'path');
  assert.equal(status.ffmpegPath, 'ffmpeg');
  assert.ok(status.diagnostics.some((d) => d.includes('libx264')));
  assert.ok(status.messageAr.includes('PATH'));
});

test('resolver reports missing with Arabic message when nothing works', async (t) => {
  const dir = await tempDir(t);
  const runner = fakeRunner(() => ({ code: null, stdout: '' }));
  const status = await resolveFfmpegRuntime({
    resourcesPath: path.join(dir, 'nope'),
    appPath: path.join(dir, 'also-nope'),
    env: {}, platform: 'linux', arch: 'x64', runner,
  });
  assert.equal(status.source, 'missing');
  assert.equal(status.ffmpegPath, null);
  assert.equal(status.ffprobePath, null);
  assert.ok(status.messageAr.includes('ffmpeg'));
  assert.ok(status.diagnostics.length >= 2);
});

test('resolver honors YOUS_FFMPEG_DIR and dev vendor layout', async (t) => {
  const dir = await tempDir(t);
  const override = path.join(dir, 'override');
  await fakeBinaries(override);
  const viaEnv = await resolveFfmpegRuntime({
    env: { YOUS_FFMPEG_DIR: override },
    platform: 'linux', arch: 'x64', runner: goodRunner,
  });
  assert.equal(viaEnv.source, 'bundled');
  assert.equal(viaEnv.ffmpegPath, path.join(override, 'ffmpeg'));

  const appPath = path.join(dir, 'proj', 'v5');
  await fakeBinaries(path.join(dir, 'proj', 'vendor', 'ffmpeg', 'linux-x64'));
  const viaVendor = await resolveFfmpegRuntime({
    appPath, env: {}, platform: 'linux', arch: 'x64', runner: goodRunner,
  });
  assert.equal(viaVendor.source, 'bundled');
  assert.equal(viaVendor.ffmpegPath,
    path.join(dir, 'proj', 'vendor', 'ffmpeg', 'linux-x64', 'ffmpeg'));
});
