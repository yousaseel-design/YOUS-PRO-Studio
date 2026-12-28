/**
 * transcriptionMain52.ts — منطق العملية الرئيسية للتفريغ الصوتي المحلي (5.2).
 *
 * حدود أمان Electron:
 * - لا استيراد Electron هنا؛ المنسّق يمرر userDataDir ومسارات الموارد،
 *   والواجهة لا ترسل مسارات حرة أبداً: النموذج بمعرّف من الكتالوج فقط،
 *   وملف الإدخال/الاستيراد يأتي من حوار نظام في main أو من سجل الأصول.
 * - كل ملفات النماذج والمؤقتات داخل <userData>/transcription حصراً،
 *   بأسماء ثابتة من الكتالوج، مع رفض الروابط الرمزية في مجلد النماذج.
 * - التنزيل اختياري وبطلب صريح فقط، من رابط الكتالوج المثبت وحده،
 *   ويُقبل فقط بعد مطابقة الحجم الدقيق وبصمة SHA-256؛ أي اختلاف يحذف
 *   الملف الجزئي ولا يترك نموذجاً مشكوكاً فيه.
 * - المحرك (whisper-cli من whisper.cpp، MIT) يُشغَّل argv بلا shell،
 *   بمهلة وإلغاء وحدود حجم للإدخال والناتج، وبيئة مقيدة.
 * - لا سحابة في التفريغ نفسه: الصوت لا يغادر الجهاز؛ الشبكة للتنزيل
 *   الاختياري للنموذج فقط.
 *
 * حالة التغليف: الثنائي غير مضمّن بعد في الحزمة؛ resolveWhisperEngine
 * يبحث في مواضع التغليف المتفق عليها ثم PATH، وغيابه حالة صريحة
 * ENGINE_MISSING برسالة عربية، لا زر وهمي.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import {
  assertValidDescriptor,
  buildTranscriptionResult,
  deriveModelStatus,
  getModelDescriptor,
  parseWhisperJson,
  TRANSCRIPTION_LIMITS,
  TRANSCRIPTION_MODELS,
  TranscriptionError,
  validateTimeoutMs,
  validateTranscriptionOptions,
  type ModelStatus,
  type TranscriptionModelDescriptor,
  type TranscriptionModelId,
  type TranscriptionResult,
} from '../core/transcription52.js';
import { APP_VERSION } from '../core/model.js';

function fail(code: ConstructorParameters<typeof TranscriptionError>[0], message: string): never {
  throw new TranscriptionError(code, message);
}

// ---------------------------------------------------------------------------
// حل مسار المحرك
// ---------------------------------------------------------------------------

export type WhisperEngineSource = 'env' | 'bundled' | 'vendor' | 'path' | 'missing';

export interface WhisperEngineStatus {
  available: boolean;
  source: WhisperEngineSource;
  /** مسار مطلق، أو اسم مجرد عند مصدر PATH، أو null عند الغياب. */
  enginePath: string | null;
  messageAr: string;
}

export interface ResolveEngineOptions {
  env?: Record<string, string | undefined>;
  /** Electron process.resourcesPath (الحزمة). */
  resourcesPath?: string;
  /** Electron app.getAppPath() أو جذر المشروع تطويرياً. */
  appPath?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  /** قابل للحقن في الاختبارات. */
  isExecutableFile?: (p: string) => Promise<boolean>;
}

async function defaultIsExecutableFile(p: string): Promise<boolean> {
  try {
    const st = await fs.lstat(p);
    if (!st.isFile() || st.isSymbolicLink()) return false;
    await fs.access(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * ترتيب البحث عن whisper-cli (لا مسارات من الواجهة):
 *   1. $YOUS_WHISPER_CLI (مطلق فقط، للاختبارات/التطوير)
 *   2. <resourcesPath>/whisper/whisper-cli[.exe]   (تغليف مستقبلي)
 *   3. <appPath>/vendor/whisper/<platform>-<arch>/whisper-cli[.exe]
 *   4. whisper-cli على PATH (يُتحقق بوجوده فعلياً في أحد مجلدات PATH)
 */
export async function resolveWhisperEngine(
  options: ResolveEngineOptions = {},
): Promise<WhisperEngineStatus> {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const check = options.isExecutableFile ?? defaultIsExecutableFile;
  const exe = platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const candidates: Array<{ source: WhisperEngineSource; p: string }> = [];

  const envPath = env.YOUS_WHISPER_CLI;
  if (envPath && path.isAbsolute(envPath)) candidates.push({ source: 'env', p: envPath });
  if (options.resourcesPath) {
    candidates.push({ source: 'bundled', p: path.join(options.resourcesPath, 'whisper', exe) });
    // 5.3 packaging ships vendor/whisper/<platform>-<arch>/ under resources.
    candidates.push({
      source: 'bundled',
      p: path.join(options.resourcesPath, 'whisper', `${platform}-${arch}`, exe),
    });
  }
  if (options.appPath) {
    candidates.push({
      source: 'vendor',
      p: path.join(options.appPath, 'vendor', 'whisper', `${platform}-${arch}`, exe),
    });
  }
  for (const c of candidates) {
    if (await check(c.p)) {
      return {
        available: true, source: c.source, enginePath: c.p,
        messageAr: 'محرك التفريغ المحلي (whisper.cpp) جاهز',
      };
    }
  }
  const pathDirs = (env.PATH ?? '').split(path.delimiter).filter((d) => d !== '');
  for (const dir of pathDirs) {
    const p = path.join(dir, exe);
    if (await check(p)) {
      return {
        available: true, source: 'path', enginePath: p,
        messageAr: 'محرك التفريغ المحلي (whisper.cpp) جاهز من PATH النظام',
      };
    }
  }
  return {
    available: false, source: 'missing', enginePath: null,
    messageAr: 'محرك التفريغ المحلي غير متاح لهذه المنصة في هذه الحزمة؛ ابنِه بـscripts/build-whisper.mjs أو ضع whisper-cli على PATH',
  };
}

// ---------------------------------------------------------------------------
// تشغيل عملية بمهلة وإلغاء
// ---------------------------------------------------------------------------

export interface RunProcessOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  /** فترة السماح بين SIGTERM وSIGKILL. */
  killGraceMs?: number;
  /** سقف ما يُحتفظ به من stderr للتشخيص. */
  maxStderrBytes?: number;
}

export interface RunProcessResult {
  code: number | null;
  stderrTail: string;
}

/** spawn بلا shell وبيئة مقيدة؛ مهلة/إلغاء يقتلان العملية فعلياً. */
export function runProcess(
  file: string,
  args: readonly string[],
  options: RunProcessOptions,
): Promise<RunProcessResult> {
  const killGraceMs = options.killGraceMs ?? 5_000;
  const maxStderr = options.maxStderrBytes ?? 64 * 1024;
  return new Promise<RunProcessResult>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new TranscriptionError('CANCELLED', 'أُلغيت العملية قبل بدئها'));
      return;
    }
    let child: ChildProcess;
    try {
      child = spawn(file, [...args], {
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { PATH: process.env.PATH ?? '', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
      });
    } catch (err) {
      reject(new TranscriptionError('ENGINE_FAILED', `تعذر تشغيل المحرك: ${String(err)}`));
      return;
    }
    let stderr = '';
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      options.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    let terminating: 'timeout' | 'cancelled' | null = null;
    const kill = (reason: 'timeout' | 'cancelled'): void => {
      if (terminating !== null || settled) return;
      terminating = reason;
      try { child.kill('SIGTERM'); } catch { /* ماتت أصلاً */ }
      killTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ماتت أصلاً */ }
      }, killGraceMs);
      killTimer.unref?.();
    };
    const onAbort = (): void => kill('cancelled');
    const timeoutTimer = setTimeout(() => kill('timeout'), options.timeoutMs);
    timeoutTimer.unref?.();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-maxStderr);
    });
    child.on('error', (err) => finish(() => reject(
      new TranscriptionError('ENGINE_FAILED', `فشل تشغيل المحرك: ${err.message}`),
    )));
    child.on('close', (code) => finish(() => {
      if (terminating === 'timeout') {
        reject(new TranscriptionError('TIMEOUT',
          `تجاوزت العملية مهلة ${options.timeoutMs} ملي ثانية وأُوقفت`));
      } else if (terminating === 'cancelled') {
        reject(new TranscriptionError('CANCELLED', 'أُلغيت العملية وأُوقف المحرك'));
      } else {
        resolve({ code, stderrTail: stderr });
      }
    }));
  });
}

// ---------------------------------------------------------------------------
// خدمة التفريغ
// ---------------------------------------------------------------------------

export interface TranscriptionServiceOptions {
  /** Electron app.getPath('userData') — يمرره المنسّق، لا الواجهة. */
  userDataDir: string;
  /** مسار whisper-cli المحلول، أو null إن غاب (حالة صريحة). */
  enginePath: string | null;
  /** مسار ffmpeg لتحويل الإدخال إلى WAV 16kHz أحادي؛ بدونه يُقبل WAV فقط. */
  ffmpegPath?: string | null;
  /** كتالوج بديل للاختبارات فقط؛ افتراضياً الكتالوج المثبت. */
  catalog?: readonly TranscriptionModelDescriptor[];
  /** قابل للحقن في الاختبارات. */
  fetchImpl?: typeof fetch;
  killGraceMs?: number;
}

export interface DownloadProgress {
  modelId: TranscriptionModelId;
  receivedBytes: number;
  totalBytes: number;
}

export interface TranscribeRequest {
  /** مسار مطلق لملف صوت/فيديو من سجل الأصول أو حوار نظام في main. */
  inputPath: string;
  modelId: TranscriptionModelId;
  /** خيارات خام تُتحقق في النواة (لغة/خيوط/شعاع/ترجمة/إزاحة). */
  options?: unknown;
  timeoutMs?: unknown;
  signal?: AbortSignal;
}

async function sha256OfFile(p: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(p), new Transform({
    transform(chunk: Buffer, _enc, cb) { hash.update(chunk); cb(); },
  }));
  return hash.digest('hex');
}

export class TranscriptionService52 {
  private readonly rootDir: string;
  private readonly modelsDir: string;
  private readonly tmpDir: string;
  private readonly catalog: readonly TranscriptionModelDescriptor[];
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: TranscriptionServiceOptions) {
    if (typeof opts.userDataDir !== 'string' || !path.isAbsolute(opts.userDataDir)) {
      fail('UNSAFE_PATH', 'مجلد userData يجب أن يكون مساراً مطلقاً من العملية الرئيسية');
    }
    this.rootDir = path.join(opts.userDataDir, 'transcription');
    this.modelsDir = path.join(this.rootDir, 'models');
    this.tmpDir = path.join(this.rootDir, 'tmp');
    this.catalog = (opts.catalog ?? TRANSCRIPTION_MODELS).map(assertValidDescriptor);
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  private descriptor(id: unknown): TranscriptionModelDescriptor {
    return getModelDescriptor(id, this.catalog);
  }

  /** مسار ملف النموذج — من اسم الكتالوج الثابت فقط، داخل modelsDir حصراً. */
  private modelPath(d: TranscriptionModelDescriptor): string {
    const p = path.resolve(this.modelsDir, d.fileName);
    if (!p.startsWith(path.resolve(this.modelsDir) + path.sep)) {
      fail('UNSAFE_PATH', 'مسار النموذج خارج مجلد النماذج');
    }
    return p;
  }

  private async ensureDirs(): Promise<void> {
    for (const dir of [this.rootDir, this.modelsDir, this.tmpDir]) {
      await fs.mkdir(dir, { recursive: true });
      const st = await fs.lstat(dir);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        fail('UNSAFE_PATH', `مجلد التفريغ ليس مجلداً حقيقياً: ${dir}`);
      }
    }
  }

  /** حالة نموذج واحد؛ verifyHash يحسب SHA-256 فعلياً عند تطابق الحجم. */
  async getModelStatus(id: unknown, verifyHash = true): Promise<ModelStatus> {
    const d = this.descriptor(id);
    const p = this.modelPath(d);
    let st;
    try {
      st = await fs.lstat(p);
    } catch {
      return deriveModelStatus(d, { exists: false });
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      return deriveModelStatus(d, { exists: true, sizeBytes: -1 });
    }
    if (st.size !== d.sizeBytes) {
      return deriveModelStatus(d, { exists: true, sizeBytes: st.size });
    }
    if (!verifyHash) return deriveModelStatus(d, { exists: true, sizeBytes: st.size });
    const sha256 = await sha256OfFile(p);
    return deriveModelStatus(d, { exists: true, sizeBytes: st.size, sha256 });
  }

  async listModelStatuses(verifyHash = false): Promise<ModelStatus[]> {
    const out: ModelStatus[] = [];
    for (const d of this.catalog) out.push(await this.getModelStatus(d.id, verifyHash));
    return out;
  }

  /**
   * تنزيل اختياري صريح من رابط الكتالوج المثبت فقط. يُكتب إلى ملف .part
   * داخل مجلد النماذج، ويُرفض تجاوز الحجم المتوقع أثناء البث، ولا يُنقل
   * إلى الاسم النهائي إلا بعد مطابقة الحجم والبصمة معاً.
   */
  async downloadModel(
    id: unknown,
    options: {
      signal?: AbortSignal;
      timeoutMs?: number;
      onProgress?: (p: DownloadProgress) => void;
    } = {},
  ): Promise<ModelStatus> {
    const d = this.descriptor(id);
    await this.ensureDirs();
    const finalPath = this.modelPath(d);
    const partPath = `${finalPath}.part`;
    const timeoutMs = options.timeoutMs ?? TRANSCRIPTION_LIMITS.downloadTimeoutMs;
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000
      || timeoutMs > TRANSCRIPTION_LIMITS.downloadTimeoutMs) {
      fail('INVALID_OPTIONS', `مهلة تنزيل فاسدة: ${String(timeoutMs)}`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    const onUserAbort = (): void => controller.abort();
    options.signal?.addEventListener('abort', onUserAbort, { once: true });
    try {
      if (options.signal?.aborted) fail('CANCELLED', 'أُلغي التنزيل قبل بدئه');
      let res: Response;
      try {
        res = await this.fetchImpl(d.downloadUrl, {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: { 'user-agent': `YOUS-PRO-Studio/${APP_VERSION} (model-download)` },
        });
      } catch (err) {
        if (options.signal?.aborted) fail('CANCELLED', 'أُلغي تنزيل النموذج');
        if (controller.signal.aborted) fail('TIMEOUT', 'تجاوز تنزيل النموذج المهلة');
        fail('DOWNLOAD_FAILED', `فشل تنزيل النموذج: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!res.ok || !res.body) {
        fail('DOWNLOAD_FAILED', `رفض مصدر النموذج الطلب (HTTP ${res.status})`);
      }
      const declared = res.headers.get('content-length');
      if (declared !== null && Number(declared) !== d.sizeBytes) {
        fail('MODEL_SIZE_MISMATCH',
          `حجم النموذج المعلن ${declared} لا يطابق المتوقع ${d.sizeBytes}`);
      }
      const hash = createHash('sha256');
      let received = 0;
      let lastReported = 0;
      const counter = new Transform({
        transform: (chunk: Buffer, _enc, cb) => {
          received += chunk.length;
          if (received > d.sizeBytes) {
            cb(new TranscriptionError('MODEL_SIZE_MISMATCH',
              'تجاوز التنزيل الحجم المتوقع للنموذج؛ أُوقف'));
            return;
          }
          hash.update(chunk);
          if (options.onProgress && received - lastReported >= 1024 * 1024) {
            lastReported = received;
            options.onProgress({ modelId: d.id, receivedBytes: received, totalBytes: d.sizeBytes });
          }
          cb(null, chunk);
        },
      });
      try {
        await pipeline(
          res.body as unknown as NodeJS.ReadableStream,
          counter,
          createWriteStream(partPath, { flags: 'w' }),
        );
      } catch (err) {
        if (options.signal?.aborted) fail('CANCELLED', 'أُلغي تنزيل النموذج');
        if (controller.signal.aborted && !(err instanceof TranscriptionError)) {
          fail('TIMEOUT', 'تجاوز تنزيل النموذج المهلة');
        }
        throw err;
      }
      if (received !== d.sizeBytes) {
        fail('MODEL_SIZE_MISMATCH',
          `حجم النموذج المنزّل ${received} لا يطابق المتوقع ${d.sizeBytes}`);
      }
      const digest = hash.digest('hex');
      if (digest !== d.sha256) {
        fail('MODEL_HASH_MISMATCH', 'بصمة SHA-256 للنموذج المنزّل لا تطابق الكتالوج؛ رُفض');
      }
      await fs.rename(partPath, finalPath);
      options.onProgress?.({ modelId: d.id, receivedBytes: received, totalBytes: d.sizeBytes });
      return deriveModelStatus(d, { exists: true, sizeBytes: received, sha256: digest });
    } catch (err) {
      await fs.rm(partPath, { force: true }).catch(() => undefined);
      throw err;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onUserAbort);
    }
  }

  /**
   * استيراد نموذج من ملف محلي اختاره المستخدم بحوار نظام (المسار من main).
   * يُنسخ مع حساب البصمة، ولا يُقبل إلا بمطابقة الحجم والبصمة للكتالوج.
   */
  async importModel(id: unknown, sourcePath: unknown): Promise<ModelStatus> {
    const d = this.descriptor(id);
    if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
      fail('IMPORT_FAILED', 'مسار ملف النموذج المستورد يجب أن يكون مطلقاً من حوار النظام');
    }
    await this.ensureDirs();
    const finalPath = this.modelPath(d);
    if (path.resolve(sourcePath) === finalPath) {
      fail('IMPORT_FAILED', 'ملف النموذج المستورد هو نفسه الملف المثبت');
    }
    let st;
    try {
      st = await fs.stat(sourcePath);
    } catch {
      fail('IMPORT_FAILED', 'ملف النموذج المستورد غير موجود');
    }
    if (!st.isFile()) fail('IMPORT_FAILED', 'ملف النموذج المستورد ليس ملفاً');
    if (st.size !== d.sizeBytes) {
      fail('MODEL_SIZE_MISMATCH',
        `حجم الملف المستورد ${st.size} لا يطابق حجم نموذج ${d.id} المتوقع ${d.sizeBytes}`);
    }
    const partPath = `${finalPath}.part`;
    const hash = createHash('sha256');
    let copied = 0;
    try {
      await pipeline(
        createReadStream(sourcePath),
        new Transform({
          transform(chunk: Buffer, _enc, cb) {
            copied += chunk.length;
            if (copied > d.sizeBytes) {
              cb(new TranscriptionError('MODEL_SIZE_MISMATCH', 'تجاوز الاستيراد الحجم المتوقع'));
              return;
            }
            hash.update(chunk);
            cb(null, chunk);
          },
        }),
        createWriteStream(partPath, { flags: 'w' }),
      );
      const digest = hash.digest('hex');
      if (copied !== d.sizeBytes || digest !== d.sha256) {
        fail('MODEL_HASH_MISMATCH',
          'بصمة الملف المستورد لا تطابق نموذج الكتالوج؛ رُفض الاستيراد');
      }
      await fs.rename(partPath, finalPath);
      return deriveModelStatus(d, { exists: true, sizeBytes: copied, sha256: digest });
    } catch (err) {
      await fs.rm(partPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  /** حذف نموذج مثبت (وملفه الجزئي إن وجد). يعيد الحالة بعد الحذف. */
  async deleteModel(id: unknown): Promise<ModelStatus> {
    const d = this.descriptor(id);
    const p = this.modelPath(d);
    await fs.rm(p, { force: true });
    await fs.rm(`${p}.part`, { force: true });
    return deriveModelStatus(d, { exists: false });
  }

  /**
   * تفريغ محلي كامل: تحقق النموذج بالبصمة، تحويل الإدخال إلى WAV 16kHz
   * أحادي بـffmpeg عند توفره، تشغيل whisper-cli بلا shell، تحليل JSON
   * صارماً، وتحويله إلى كيوهات. المؤقتات تُحذف دائماً.
   */
  async transcribe(request: TranscribeRequest): Promise<TranscriptionResult> {
    const d = this.descriptor(request.modelId);
    const options = validateTranscriptionOptions(request.options);
    const timeoutMs = validateTimeoutMs(request.timeoutMs);
    if (!this.opts.enginePath) {
      fail('ENGINE_MISSING',
        'محرك التفريغ المحلي (whisper-cli) غير متاح لهذه المنصة في هذه الحزمة');
    }
    if (typeof request.inputPath !== 'string' || !path.isAbsolute(request.inputPath)) {
      fail('INPUT_MISSING', 'مسار ملف الإدخال يجب أن يكون مطلقاً من سجل الأصول');
    }
    let inputStat;
    try {
      inputStat = await fs.stat(request.inputPath);
    } catch {
      fail('INPUT_MISSING', 'ملف الإدخال غير موجود');
    }
    if (!inputStat.isFile()) fail('INPUT_MISSING', 'ملف الإدخال ليس ملفاً');
    if (inputStat.size > TRANSCRIPTION_LIMITS.maxInputBytes) {
      fail('INPUT_TOO_LARGE',
        `حجم ملف الإدخال ${inputStat.size} يتجاوز حد التفريغ ${TRANSCRIPTION_LIMITS.maxInputBytes}`);
    }
    const status = await this.getModelStatus(d.id, true);
    if (status.state === 'not-installed') {
      fail('MODEL_NOT_INSTALLED',
        `نموذج ${d.id} غير مثبت؛ نزّله أو استورده أولاً (${d.labelAr})`);
    }
    if (status.state !== 'installed') {
      fail('MODEL_CORRUPT',
        `ملف نموذج ${d.id} تالف أو غير مطابق (${status.state})؛ احذفه وأعد تنزيله أو استيراده`);
    }
    await this.ensureDirs();
    const workDir = await fs.mkdtemp(path.join(this.tmpDir, 'job-'));
    try {
      let wavPath = request.inputPath;
      if (this.opts.ffmpegPath) {
        wavPath = path.join(workDir, 'input-16k.wav');
        const conv = await runProcess(this.opts.ffmpegPath, [
          '-hide_banner', '-loglevel', 'error', '-y',
          '-i', request.inputPath,
          '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le',
          wavPath,
        ], {
          timeoutMs: Math.min(timeoutMs, 30 * 60 * 1000),
          signal: request.signal,
          killGraceMs: this.opts.killGraceMs,
        });
        if (conv.code !== 0) {
          fail('ENGINE_FAILED',
            `فشل تحويل الصوت إلى WAV 16kHz (رمز ${conv.code}): ${conv.stderrTail.trim().slice(-500)}`);
        }
      } else if (path.extname(request.inputPath).toLowerCase() !== '.wav') {
        fail('ENGINE_FAILED',
          'لا ffmpeg متاح للتحويل؛ whisper-cli يقبل WAV 16kHz أحادياً فقط');
      }
      const outPrefix = path.join(workDir, 'result');
      const args = [
        '-m', this.modelPath(d),
        '-f', wavPath,
        '-l', options.language,
        '-t', String(options.threads),
        '-bs', String(options.beamSize),
        '-oj', '-of', outPrefix, '-np',
        ...(options.translate ? ['-tr'] : []),
      ];
      const run = await runProcess(this.opts.enginePath, args, {
        timeoutMs,
        signal: request.signal,
        killGraceMs: this.opts.killGraceMs,
      });
      if (run.code !== 0) {
        fail('ENGINE_FAILED',
          `فشل محرك التفريغ (رمز ${run.code}): ${run.stderrTail.trim().slice(-500)}`);
      }
      const jsonPath = `${outPrefix}.json`;
      let jsonStat;
      try {
        jsonStat = await fs.stat(jsonPath);
      } catch {
        fail('ENGINE_OUTPUT_INVALID', 'لم ينتج محرك التفريغ ملف JSON');
      }
      if (jsonStat.size > TRANSCRIPTION_LIMITS.maxEngineJsonBytes) {
        fail('ENGINE_OUTPUT_INVALID', 'ناتج محرك التفريغ أكبر من الحد المسموح');
      }
      const jsonText = await fs.readFile(jsonPath, 'utf8');
      const segments = parseWhisperJson(jsonText);
      return buildTranscriptionResult(d.id, options, segments);
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
