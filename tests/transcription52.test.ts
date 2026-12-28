import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  deriveModelStatus,
  getModelDescriptor,
  parseWhisperJson,
  segmentsToCues,
  TRANSCRIPTION_MODELS,
  TranscriptionError,
  validateTranscriptionOptions,
  type TranscriptionErrorCode,
  type TranscriptionModelDescriptor,
} from '../src/core/transcription52.js';
import {
  resolveWhisperEngine,
  TranscriptionService52,
} from '../src/main/transcriptionMain52.js';

function expectCode(fn: () => unknown, code: TranscriptionErrorCode): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof TranscriptionError, `expected TranscriptionError, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

async function expectRejectCode(p: Promise<unknown>, code: TranscriptionErrorCode): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof TranscriptionError, `expected TranscriptionError, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

// نموذج وهمي صغير للاختبارات: نفس آلية الحجم+البصمة دون 148 ميغابايت.
const FAKE_MODEL_BYTES = Buffer.from('FAKE-GGML-MODEL-FOR-TESTS-0123456789');
const FAKE_DESCRIPTOR: TranscriptionModelDescriptor = {
  id: 'base',
  fileName: 'ggml-base.bin',
  downloadUrl: 'https://example.invalid/ggml-base.bin',
  sizeBytes: FAKE_MODEL_BYTES.length,
  sha256: createHash('sha256').update(FAKE_MODEL_BYTES).digest('hex'),
  license: 'MIT',
  labelAr: 'نموذج اختبار',
  approxRamMb: 1,
};

async function makeService(over: Partial<ConstructorParameters<typeof TranscriptionService52>[0]> = {}) {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-tr52-'));
  const service = new TranscriptionService52({
    userDataDir,
    enginePath: null,
    catalog: [FAKE_DESCRIPTOR],
    killGraceMs: 200,
    ...over,
  });
  return { userDataDir, service };
}

async function writeExecutable(dir: string, name: string, body: string): Promise<string> {
  const p = path.join(dir, name);
  await fs.writeFile(p, `#!/usr/bin/env node\n${body}\n`, { mode: 0o755 });
  return p;
}

const FAKE_ENGINE_OK = `
const fs = require('node:fs');
const args = process.argv.slice(2);
const of = args[args.indexOf('-of') + 1];
const lang = args[args.indexOf('-l') + 1];
if (lang !== 'ar') { console.error('bad lang ' + lang); process.exit(3); }
fs.writeFileSync(of + '.json', JSON.stringify({ transcription: [
  { offsets: { from: 0, to: 2400 }, text: ' مرحبا بكم في برنامج المونتاج ' },
  { offsets: { from: 2400, to: 2600 }, text: '   ' },
  { offsets: { from: 2300, to: 5200 }, text: 'اليوم نشرح التفريغ الصوتي العربي المحلي دون سحابة وبجودة عالية جدا للمستخدمين' },
]}));
`;

test('catalog: pinned tiny/base descriptors carry measured size and sha256', () => {
  const tiny = getModelDescriptor('tiny');
  const base = getModelDescriptor('base');
  assert.equal(tiny.sizeBytes, 77_691_713);
  assert.equal(tiny.sha256, 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21');
  assert.equal(base.sizeBytes, 147_951_465);
  assert.equal(base.sha256, '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe');
  for (const m of TRANSCRIPTION_MODELS) {
    assert.ok(m.downloadUrl.startsWith('https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'));
    assert.equal(m.license, 'MIT');
  }
  expectCode(() => getModelDescriptor('../../etc/passwd'), 'UNKNOWN_MODEL');
  expectCode(() => getModelDescriptor('large'), 'UNKNOWN_MODEL');
  expectCode(() => getModelDescriptor(42), 'UNKNOWN_MODEL');
});

test('deriveModelStatus: not-installed / unverified / installed / mismatches', () => {
  const d = FAKE_DESCRIPTOR;
  assert.equal(deriveModelStatus(d, { exists: false }).state, 'not-installed');
  assert.equal(deriveModelStatus(d, { exists: true, sizeBytes: 3 }).state, 'size-mismatch');
  assert.equal(
    deriveModelStatus(d, { exists: true, sizeBytes: d.sizeBytes }).state, 'unverified');
  assert.equal(
    deriveModelStatus(d, { exists: true, sizeBytes: d.sizeBytes, sha256: '0'.repeat(64) }).state,
    'hash-mismatch');
  const ok = deriveModelStatus(d, { exists: true, sizeBytes: d.sizeBytes, sha256: d.sha256 });
  assert.equal(ok.state, 'installed');
  assert.equal(ok.hashVerified, true);
});

test('validateTranscriptionOptions: defaults, strict keys and ranges', () => {
  assert.deepEqual(validateTranscriptionOptions(undefined), {
    language: 'ar', threads: 4, beamSize: 5, translate: false, offsetMs: 0,
  });
  assert.equal(validateTranscriptionOptions({ language: 'auto', threads: 8 }).threads, 8);
  expectCode(() => validateTranscriptionOptions({ language: 'xx' }), 'INVALID_LANGUAGE');
  expectCode(() => validateTranscriptionOptions({ language: 'ar; rm -rf /' }), 'INVALID_LANGUAGE');
  expectCode(() => validateTranscriptionOptions({ threads: 0 }), 'INVALID_OPTIONS');
  expectCode(() => validateTranscriptionOptions({ threads: 99 }), 'INVALID_OPTIONS');
  expectCode(() => validateTranscriptionOptions({ beamSize: 1.5 }), 'INVALID_OPTIONS');
  expectCode(() => validateTranscriptionOptions({ offsetMs: -1 }), 'INVALID_OPTIONS');
  expectCode(() => validateTranscriptionOptions({ shell: 'x' }), 'INVALID_OPTIONS');
});

test('parseWhisperJson: Arabic segments cleaned, empty dropped, strict failures', () => {
  const segments = parseWhisperJson(JSON.stringify({
    transcription: [
      { offsets: { from: 0, to: 2000 }, text: '  أهلا   وسهلا \u202Eبكم ' },
      { offsets: { from: 2000, to: 2100 }, text: '   ' },
      { offsets: { from: 2100, to: 2100 }, text: 'نبدأ' },
    ],
  }));
  assert.deepEqual(segments, [
    { startMs: 0, endMs: 2000, text: 'أهلا وسهلا بكم' },
    { startMs: 2100, endMs: 2101, text: 'نبدأ' },
  ]);
  expectCode(() => parseWhisperJson('not json'), 'ENGINE_OUTPUT_INVALID');
  expectCode(() => parseWhisperJson({}), 'ENGINE_OUTPUT_INVALID');
  expectCode(() => parseWhisperJson({
    transcription: [{ offsets: { from: -5, to: 10 }, text: 'x' }],
  }), 'ENGINE_OUTPUT_INVALID');
  expectCode(() => parseWhisperJson({
    transcription: [
      { offsets: { from: 5000, to: 6000 }, text: 'أ' },
      { offsets: { from: 4000, to: 4500 }, text: 'ب' },
    ],
  }), 'ENGINE_OUTPUT_INVALID');
});

test('segmentsToCues: overlap clamped, long text split, offset applied', () => {
  const cues = segmentsToCues([
    { startMs: 0, endMs: 2400, text: 'مرحبا بكم في برنامج المونتاج' },
    { startMs: 2300, endMs: 9000, text: 'اليوم نشرح التفريغ الصوتي العربي المحلي دون سحابة وبجودة عالية جدا لجميع المستخدمين في كل مكان' },
  ], { offsetMs: 10_000 });
  assert.equal(cues[0]?.startMs, 10_000);
  assert.equal(cues[0]?.endMs, 12_300); // قُصّت نهاية الأول عند بداية الثاني
  assert.ok(cues.length >= 3, `expected split cues, got ${cues.length}`);
  for (let i = 1; i < cues.length; i++) {
    assert.ok((cues[i]?.startMs ?? 0) >= (cues[i - 1]?.endMs ?? 0), 'no overlap');
  }
  for (const cue of cues) {
    assert.ok(cue.text.split('\n').length <= 2);
    assert.ok(cue.endMs > cue.startMs);
  }
  assert.equal(cues[cues.length - 1]?.endMs, 19_000);
});

test('service: download verifies size+sha256, rejects corrupt bytes, delete works', async () => {
  const { service } = await makeService({
    fetchImpl: (async () => new Response(new Uint8Array(FAKE_MODEL_BYTES))) as typeof fetch,
  });
  assert.equal((await service.getModelStatus('base')).state, 'not-installed');
  const progress: number[] = [];
  const status = await service.downloadModel('base', {
    onProgress: (p) => progress.push(p.receivedBytes),
  });
  assert.equal(status.state, 'installed');
  assert.equal(status.hashVerified, true);
  assert.equal((await service.getModelStatus('base', true)).state, 'installed');
  assert.equal((await service.deleteModel('base')).state, 'not-installed');

  const corrupt = Buffer.from(FAKE_MODEL_BYTES);
  corrupt[0] = (corrupt[0] ?? 0) ^ 0xff;
  const { service: bad } = await makeService({
    fetchImpl: (async () => new Response(new Uint8Array(corrupt))) as typeof fetch,
  });
  await expectRejectCode(bad.downloadModel('base'), 'MODEL_HASH_MISMATCH');
  assert.equal((await bad.getModelStatus('base')).state, 'not-installed');

  const { service: short } = await makeService({
    fetchImpl: (async () => new Response(new Uint8Array(FAKE_MODEL_BYTES.subarray(0, 5)))) as typeof fetch,
  });
  await expectRejectCode(short.downloadModel('base'), 'MODEL_SIZE_MISMATCH');
  assert.equal((await short.getModelStatus('base')).state, 'not-installed');
});

test('service: import local model verifies hash; wrong file rejected', async () => {
  const { userDataDir, service } = await makeService();
  const src = path.join(userDataDir, 'downloaded-elsewhere.bin');
  await fs.writeFile(src, FAKE_MODEL_BYTES);
  assert.equal((await service.importModel('base', src)).state, 'installed');

  const { userDataDir: dir2, service: service2 } = await makeService();
  const wrong = path.join(dir2, 'wrong.bin');
  await fs.writeFile(wrong, Buffer.alloc(FAKE_MODEL_BYTES.length, 7));
  await expectRejectCode(service2.importModel('base', wrong), 'MODEL_HASH_MISMATCH');
  await expectRejectCode(service2.importModel('base', 'relative/path.bin'), 'IMPORT_FAILED');
  await expectRejectCode(service2.importModel('../evil', src), 'UNKNOWN_MODEL');
});

test('service: transcribe end-to-end with fake engine+ffmpeg produces Arabic cues', async () => {
  const { userDataDir, service: setup } = await makeService();
  const enginePath = await writeExecutable(userDataDir, 'whisper-cli', FAKE_ENGINE_OK);
  const ffmpegPath = await writeExecutable(userDataDir, 'ffmpeg', `
const fs = require('node:fs');
fs.writeFileSync(process.argv[process.argv.length - 1], Buffer.alloc(44));
`);
  const { service } = await makeService({ userDataDir, enginePath, ffmpegPath });
  void setup;
  const inputPath = path.join(userDataDir, 'voice.mp4');
  await fs.writeFile(inputPath, Buffer.alloc(1024));

  // قبل تثبيت النموذج: خطأ صريح لا نتيجة وهمية.
  await expectRejectCode(
    service.transcribe({ inputPath, modelId: 'base' }), 'MODEL_NOT_INSTALLED');

  const src = path.join(userDataDir, 'model.bin');
  await fs.writeFile(src, FAKE_MODEL_BYTES);
  await service.importModel('base', src);

  const result = await service.transcribe({
    inputPath, modelId: 'base', options: { language: 'ar', offsetMs: 5_000 },
  });
  assert.equal(result.modelId, 'base');
  assert.equal(result.segments.length, 2);
  assert.ok(result.fullText.includes('مرحبا بكم في برنامج المونتاج'));
  assert.equal(result.cues[0]?.startMs, 5_000);
  assert.ok(result.cues.every((c) => c.endMs > c.startMs));
  // المؤقتات حُذفت.
  const tmpEntries = await fs.readdir(path.join(userDataDir, 'transcription', 'tmp'));
  assert.deepEqual(tmpEntries, []);
});

test('service: engine missing / input missing / timeout / cancel are explicit', async () => {
  const { userDataDir, service } = await makeService();
  const inputPath = path.join(userDataDir, 'voice.wav');
  await fs.writeFile(inputPath, Buffer.alloc(64));
  await expectRejectCode(
    service.transcribe({ inputPath, modelId: 'base' }), 'ENGINE_MISSING');

  const sleepEngine = await writeExecutable(userDataDir, 'whisper-cli-sleep',
    'setTimeout(() => {}, 60_000);');
  const { service: slow } = await makeService({ userDataDir, enginePath: sleepEngine });
  const src = path.join(userDataDir, 'model.bin');
  await fs.writeFile(src, FAKE_MODEL_BYTES);
  await slow.importModel('base', src);
  await expectRejectCode(
    slow.transcribe({ inputPath, modelId: 'base', timeoutMs: 1_000 }), 'TIMEOUT');

  const controller = new AbortController();
  const pending = slow.transcribe({
    inputPath, modelId: 'base', timeoutMs: 60_000, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 150);
  await expectRejectCode(pending, 'CANCELLED');

  await expectRejectCode(
    slow.transcribe({ inputPath: path.join(userDataDir, 'nope.wav'), modelId: 'base' }),
    'INPUT_MISSING');
});

test('resolveWhisperEngine: env/bundled/vendor/PATH order and honest missing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-tr52-eng-'));
  const exe = await writeExecutable(dir, 'whisper-cli', 'process.exit(0);');

  const fromEnv = await resolveWhisperEngine({ env: { YOUS_WHISPER_CLI: exe, PATH: '' } });
  assert.equal(fromEnv.available, true);
  assert.equal(fromEnv.source, 'env');

  const fromPath = await resolveWhisperEngine({ env: { PATH: dir } });
  assert.equal(fromPath.available, true);
  assert.equal(fromPath.source, 'path');

  const missing = await resolveWhisperEngine({ env: { PATH: '/nonexistent-dir-xyz' } });
  assert.equal(missing.available, false);
  assert.equal(missing.source, 'missing');
  assert.ok(missing.messageAr.length > 0);

  // مسار env نسبي لا يُقبل (لا مسارات حرة).
  const relative = await resolveWhisperEngine({
    env: { YOUS_WHISPER_CLI: 'whisper-cli', PATH: '/nonexistent-dir-xyz' },
  });
  assert.equal(relative.available, false);
});
