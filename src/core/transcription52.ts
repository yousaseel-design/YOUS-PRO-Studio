/**
 * transcription52.ts — نواة التفريغ الصوتي المحلي (5.2)، وحدة نقية بلا Node.
 *
 * المحرك: whisper.cpp (MIT، © The ggml authors) — ثنائي `whisper-cli` يُشغَّل
 * من العملية الرئيسية فقط (انظر src/main/transcriptionMain52.ts)؛ هذه الوحدة
 * لا تشغّل شيئاً ولا تلمس الشبكة أو القرص.
 *
 * النماذج: أوزان OpenAI Whisper الأصلية (MIT، © OpenAI) محوّلة إلى صيغة
 * ggml ومنشورة في مستودع HuggingFace الرسمي للمشروع `ggerganov/whisper.cpp`
 * (بطاقة المستودع: license: mit). لا تُضمَّن النماذج في حزمة التطبيق؛ تُنزَّل
 * عند الطلب الصريح من المستخدم إلى userData وتُتحقق بصمتها SHA-256 وحجمها
 * الدقيقان قبل القبول، أو تُستورد من ملف محلي بنفس التحقق.
 *
 * البصمات والأحجام أدناه قِيست فعلياً من الملفات المنزّلة من المصدر الرسمي
 * بتاريخ 2026-12-22 (SHA-256 كاملة، لا SHA-1 المختصرة في README المستودع):
 *   ggml-tiny.bin  77,691,713 بايت
 *   ggml-base.bin 147,951,465 بايت
 * النموذجان متعددا اللغات (ليسا .en) ويدعمان العربية؛ base أدق عربياً من
 * tiny مقابل ضعف الحجم تقريباً وزمن معالجة أطول على CPU.
 *
 * سياسات صارمة:
 * - لا URL حر: التنزيل من روابط الكتالوج المثبتة هنا فقط.
 * - ناتج المحرك (JSON) يُحلَّل تحققاً صارماً: بنية وأزمنة ونصوص ضمن حدود،
 *   وأي انحراف خطأ واضح لا تخمين صامت.
 * - النص المفرّغ يُنظَّف (أحرف تحكم/تجاوز اتجاه تُحذف، مسافات تُدمج) ثم
 *   يمر بتحقق الكابشن نفسه (captions.ts) فلا يدخل المحرر كيو فاسد.
 */
import { assertValidCues, CAPTION_LIMITS, type CaptionCue } from './captions.js';

// ---------------------------------------------------------------------------
// الكتالوج المثبت
// ---------------------------------------------------------------------------

export type TranscriptionModelId = 'tiny' | 'base';

export interface TranscriptionModelDescriptor {
  id: TranscriptionModelId;
  /** اسم الملف داخل مجلد النماذج في userData (ثابت، لا يأتي من المستخدم). */
  fileName: string;
  /** رابط التنزيل الرسمي الوحيد المسموح لهذا النموذج. */
  downloadUrl: string;
  /** الحجم الدقيق بالبايت كما قِيس من المصدر الرسمي. */
  sizeBytes: number;
  /** SHA-256 كاملة (hex صغيرة) كما قِيست من الملف الرسمي. */
  sha256: string;
  license: 'MIT';
  /** وصف عربي للمستخدم: الحجم/الجودة/السرعة. */
  labelAr: string;
  /** ذاكرة تقريبية لازمة أثناء التشغيل على CPU بالميغابايت (تقدير موثّق). */
  approxRamMb: number;
}

export const TRANSCRIPTION_MODELS: readonly TranscriptionModelDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'tiny',
    fileName: 'ggml-tiny.bin',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',
    sizeBytes: 77_691_713,
    sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21',
    license: 'MIT',
    labelAr: 'Tiny — الأسرع والأصغر (74 ميغابايت)، دقة عربية محدودة',
    approxRamMb: 390,
  }),
  Object.freeze({
    id: 'base',
    fileName: 'ggml-base.bin',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
    sizeBytes: 147_951_465,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
    license: 'MIT',
    labelAr: 'Base — توازن الحجم والدقة (141 ميغابايت)، موصى به للعربية',
    approxRamMb: 500,
  }),
]);

export const TRANSCRIPTION_LIMITS = Object.freeze({
  /** أقصى حجم ملف صوت/فيديو مدخل للتفريغ (2 GiB). */
  maxInputBytes: 2 * 1024 * 1024 * 1024,
  /** أقصى حجم JSON ناتج من المحرك يُقرأ في الذاكرة (64 MiB). */
  maxEngineJsonBytes: 64 * 1024 * 1024,
  /** أقصى عدد مقاطع يقبلها المحلل من ناتج واحد. */
  maxSegments: 50_000,
  /** أقصى طول نص مقطع واحد من المحرك قبل التنظيف/التقسيم. */
  maxSegmentTextLength: 4_000,
  /** مهلة التفريغ الافتراضية: ساعتان (صوت طويل على CPU بطيء). */
  defaultTimeoutMs: 2 * 60 * 60 * 1000,
  /** سقف المهلة القابلة للطلب. */
  maxTimeoutMs: 6 * 60 * 60 * 1000,
  /** مهلة تنزيل النموذج الافتراضية. */
  downloadTimeoutMs: 30 * 60 * 1000,
  minThreads: 1,
  maxThreads: 16,
  minBeamSize: 1,
  maxBeamSize: 10,
});

export type TranscriptionErrorCode =
  | 'INVALID_INPUT' | 'UNKNOWN_MODEL' | 'INVALID_LANGUAGE' | 'INVALID_OPTIONS'
  | 'MODEL_NOT_INSTALLED' | 'MODEL_CORRUPT' | 'MODEL_HASH_MISMATCH'
  | 'MODEL_SIZE_MISMATCH' | 'DOWNLOAD_FAILED' | 'IMPORT_FAILED'
  | 'ENGINE_MISSING' | 'ENGINE_FAILED' | 'ENGINE_OUTPUT_INVALID'
  | 'INPUT_MISSING' | 'INPUT_TOO_LARGE' | 'TIMEOUT' | 'CANCELLED'
  | 'UNSAFE_PATH' | 'IO_FAILED';

export class TranscriptionError extends Error {
  constructor(
    readonly code: TranscriptionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TranscriptionError';
  }
}

function fail(code: TranscriptionErrorCode, message: string): never {
  throw new TranscriptionError(code, message);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** يبحث عن نموذج في الكتالوج؛ أي معرّف آخر (بما فيه مسارات) مرفوض. */
export function getModelDescriptor(
  id: unknown,
  catalog: readonly TranscriptionModelDescriptor[] = TRANSCRIPTION_MODELS,
): TranscriptionModelDescriptor {
  if (typeof id !== 'string') fail('UNKNOWN_MODEL', 'معرّف النموذج ليس نصاً');
  const found = catalog.find((m) => m.id === id);
  if (!found) fail('UNKNOWN_MODEL', `نموذج تفريغ غير معروف: «${id}»`);
  return found;
}

/** تحقق بنيوي من واصف نموذج (للكتالوجات المحقونة في الاختبارات/التطوير). */
export function assertValidDescriptor(d: TranscriptionModelDescriptor): TranscriptionModelDescriptor {
  if (!isRecord(d)) fail('INVALID_INPUT', 'واصف النموذج ليس كائناً');
  if (typeof d.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(d.id)) {
    fail('INVALID_INPUT', `معرّف نموذج فاسد: ${String(d.id)}`);
  }
  if (typeof d.fileName !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(d.fileName)
    || d.fileName.includes('..')) {
    fail('INVALID_INPUT', `اسم ملف نموذج فاسد: ${String(d.fileName)}`);
  }
  let url: URL;
  try { url = new URL(d.downloadUrl); } catch { fail('INVALID_INPUT', 'رابط تنزيل النموذج فاسد'); }
  if (url.protocol !== 'https:') fail('INVALID_INPUT', 'رابط تنزيل النموذج يجب أن يكون https');
  if (!Number.isSafeInteger(d.sizeBytes) || d.sizeBytes <= 0) {
    fail('INVALID_INPUT', 'حجم النموذج ليس عدداً موجباً');
  }
  if (typeof d.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha256)) {
    fail('INVALID_INPUT', 'بصمة SHA-256 للنموذج فاسدة');
  }
  return d;
}

// ---------------------------------------------------------------------------
// حالة النموذج
// ---------------------------------------------------------------------------

export type ModelInstallState =
  | 'not-installed'   // لا ملف
  | 'installed'       // الحجم والبصمة مطابقان للكتالوج
  | 'size-mismatch'   // ملف موجود بحجم مختلف (ناقص/تالف/نموذج آخر)
  | 'hash-mismatch'   // الحجم مطابق والبصمة مختلفة (تلف أو عبث)
  | 'unverified';     // موجود بالحجم الصحيح ولم تُفحص البصمة بعد

export interface ModelObservation {
  exists: boolean;
  sizeBytes?: number;
  /** بصمة محسوبة فعلياً، أو undefined إن لم تُحسب. */
  sha256?: string;
}

export interface ModelStatus {
  id: TranscriptionModelId;
  state: ModelInstallState;
  expectedSizeBytes: number;
  actualSizeBytes: number | null;
  /** true فقط عندما ثبتت مطابقة البصمة فعلياً. */
  hashVerified: boolean;
  labelAr: string;
}

/** يشتق حالة النموذج من ملاحظة القرص — دالة نقية قابلة للاختبار. */
export function deriveModelStatus(
  descriptor: TranscriptionModelDescriptor,
  observed: ModelObservation,
): ModelStatus {
  const base = {
    id: descriptor.id,
    expectedSizeBytes: descriptor.sizeBytes,
    labelAr: descriptor.labelAr,
  };
  if (!observed.exists) {
    return { ...base, state: 'not-installed', actualSizeBytes: null, hashVerified: false };
  }
  const actual = typeof observed.sizeBytes === 'number' ? observed.sizeBytes : null;
  if (actual !== descriptor.sizeBytes) {
    return { ...base, state: 'size-mismatch', actualSizeBytes: actual, hashVerified: false };
  }
  if (observed.sha256 === undefined) {
    return { ...base, state: 'unverified', actualSizeBytes: actual, hashVerified: false };
  }
  if (observed.sha256.toLowerCase() !== descriptor.sha256) {
    return { ...base, state: 'hash-mismatch', actualSizeBytes: actual, hashVerified: false };
  }
  return { ...base, state: 'installed', actualSizeBytes: actual, hashVerified: true };
}

// ---------------------------------------------------------------------------
// خيارات التفريغ
// ---------------------------------------------------------------------------

/**
 * لغات يقبلها whisper.cpp برموزها؛ 'auto' للكشف التلقائي. العربية 'ar'
 * هي الافتراضية في الواجهة، والقائمة مقصودة محدودة بما يخدم مستخدمي
 * البرنامج فعلاً بدل تمرير أي نص حر إلى سطر أوامر المحرك.
 */
export const TRANSCRIPTION_LANGUAGES = Object.freeze([
  'auto', 'ar', 'en', 'fr', 'de', 'es', 'tr', 'fa', 'ur', 'he', 'ru', 'zh', 'ja', 'ko', 'hi', 'it', 'pt', 'nl', 'id', 'ms',
] as const);
export type TranscriptionLanguage = (typeof TRANSCRIPTION_LANGUAGES)[number];

export interface TranscriptionOptions {
  language: TranscriptionLanguage;
  /** خيوط CPU للمحرك (1..16). */
  threads: number;
  /** عرض شعاع البحث (1..10)؛ 5 افتراضي whisper.cpp. */
  beamSize: number;
  /** ترجمة إلى الإنجليزية بدل التفريغ بلغة المصدر. */
  translate: boolean;
  /** إزاحة زمنية تُضاف إلى كل كيو (موضع المقطع على الخط الزمني). */
  offsetMs: number;
}

export const DEFAULT_TRANSCRIPTION_OPTIONS: Readonly<TranscriptionOptions> = Object.freeze({
  language: 'ar',
  threads: 4,
  beamSize: 5,
  translate: false,
  offsetMs: 0,
});

/** يتحقق من خيارات قادمة من أي مصدر (IPC مثلاً) ويعيد نسخة مكتملة آمنة. */
export function validateTranscriptionOptions(input: unknown): TranscriptionOptions {
  if (input === undefined || input === null) return { ...DEFAULT_TRANSCRIPTION_OPTIONS };
  if (!isRecord(input)) fail('INVALID_OPTIONS', 'خيارات التفريغ ليست كائناً');
  const allowed = new Set(['language', 'threads', 'beamSize', 'translate', 'offsetMs']);
  for (const key of Object.keys(input)) {
    if (!allowed.has(key)) fail('INVALID_OPTIONS', `خيار تفريغ غير معروف: «${key}»`);
  }
  const out: TranscriptionOptions = { ...DEFAULT_TRANSCRIPTION_OPTIONS };
  if (input.language !== undefined) {
    if (typeof input.language !== 'string'
      || !(TRANSCRIPTION_LANGUAGES as readonly string[]).includes(input.language)) {
      fail('INVALID_LANGUAGE', `لغة تفريغ غير مدعومة: ${String(input.language)}`);
    }
    out.language = input.language as TranscriptionLanguage;
  }
  if (input.threads !== undefined) {
    if (!Number.isInteger(input.threads)
      || (input.threads as number) < TRANSCRIPTION_LIMITS.minThreads
      || (input.threads as number) > TRANSCRIPTION_LIMITS.maxThreads) {
      fail('INVALID_OPTIONS', `عدد الخيوط خارج النطاق: ${String(input.threads)}`);
    }
    out.threads = input.threads as number;
  }
  if (input.beamSize !== undefined) {
    if (!Number.isInteger(input.beamSize)
      || (input.beamSize as number) < TRANSCRIPTION_LIMITS.minBeamSize
      || (input.beamSize as number) > TRANSCRIPTION_LIMITS.maxBeamSize) {
      fail('INVALID_OPTIONS', `عرض الشعاع خارج النطاق: ${String(input.beamSize)}`);
    }
    out.beamSize = input.beamSize as number;
  }
  if (input.translate !== undefined) {
    if (typeof input.translate !== 'boolean') fail('INVALID_OPTIONS', 'خيار الترجمة ليس منطقياً');
    out.translate = input.translate;
  }
  if (input.offsetMs !== undefined) {
    if (!Number.isInteger(input.offsetMs) || (input.offsetMs as number) < 0
      || (input.offsetMs as number) > CAPTION_LIMITS.maxTimeMs) {
      fail('INVALID_OPTIONS', `إزاحة زمنية فاسدة: ${String(input.offsetMs)}`);
    }
    out.offsetMs = input.offsetMs as number;
  }
  return out;
}

/** يتحقق من مهلة مطلوبة ويعيدها، أو الافتراضية عند غيابها. */
export function validateTimeoutMs(input: unknown): number {
  if (input === undefined || input === null) return TRANSCRIPTION_LIMITS.defaultTimeoutMs;
  if (!Number.isInteger(input) || (input as number) < 1_000
    || (input as number) > TRANSCRIPTION_LIMITS.maxTimeoutMs) {
    fail('INVALID_OPTIONS', `مهلة التفريغ خارج النطاق: ${String(input)}`);
  }
  return input as number;
}

// ---------------------------------------------------------------------------
// ناتج المحرك -> مقاطع -> كيوهات
// ---------------------------------------------------------------------------

export interface TranscriptionSegment {
  startMs: number;
  endMs: number;
  /** نص منظّف (بلا أحرف تحكم/تجاوز اتجاه، مسافات مدمجة، مقلّم). */
  text: string;
}

export interface TranscriptionResult {
  language: TranscriptionLanguage;
  modelId: TranscriptionModelId;
  segments: TranscriptionSegment[];
  cues: CaptionCue[];
  /** النص الكامل المفرّغ (المقاطع مفصولة بمسافة). */
  fullText: string;
}

/** أحرف تُحذف من نص المحرك: تحكم C0/C1 وDEL وتجاوز/عزل اتجاه وBOM. */
const STRIP_RE = /[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** ينظّف نص مقطع من المحرك دون تغيير حروفه اللغوية. */
export function cleanSegmentText(raw: string): string {
  return raw.replace(STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
}

function parseOffsetMs(value: unknown, field: string, index: number): number {
  if (!Number.isInteger(value) || (value as number) < 0
    || (value as number) > CAPTION_LIMITS.maxTimeMs) {
    fail('ENGINE_OUTPUT_INVALID', `إزاحة ${field} فاسدة في مقطع المحرك ${index + 1}: ${String(value)}`);
  }
  return value as number;
}

/**
 * يحلّل JSON ناتج whisper-cli (`-oj`): كائن فيه `transcription` مصفوفة
 * عناصرها { offsets: {from, to} بالملي ثانية, text }. المقاطع الفارغة بعد
 * التنظيف (صمت/هلوسة مسافات) تُسقَط، ونهاية لا تتجاوز البداية تُمدَّد
 * لملي ثانية واحدة بدل إسقاط كلام حقيقي، والترتيب الزمني غير التصاعدي
 * خطأ صريح لأنه يعني ناتجاً فاسداً لا يُوثق بتوقيتاته.
 */
export function parseWhisperJson(input: unknown): TranscriptionSegment[] {
  let root: unknown = input;
  if (typeof input === 'string') {
    if (input.length > TRANSCRIPTION_LIMITS.maxEngineJsonBytes) {
      fail('ENGINE_OUTPUT_INVALID', 'ناتج المحرك أكبر من الحد المسموح');
    }
    try { root = JSON.parse(input); } catch {
      fail('ENGINE_OUTPUT_INVALID', 'ناتج المحرك ليس JSON صالحاً');
    }
  }
  if (!isRecord(root) || !Array.isArray(root.transcription)) {
    fail('ENGINE_OUTPUT_INVALID', 'ناتج المحرك بلا مصفوفة transcription');
  }
  const raw = root.transcription as unknown[];
  if (raw.length > TRANSCRIPTION_LIMITS.maxSegments) {
    fail('ENGINE_OUTPUT_INVALID', `عدد مقاطع المحرك ${raw.length} يتجاوز الحد`);
  }
  const segments: TranscriptionSegment[] = [];
  let prevStart = -1;
  raw.forEach((item, i) => {
    if (!isRecord(item) || !isRecord(item.offsets) || typeof item.text !== 'string') {
      fail('ENGINE_OUTPUT_INVALID', `مقطع المحرك ${i + 1} ببنية فاسدة`);
    }
    if ((item.text as string).length > TRANSCRIPTION_LIMITS.maxSegmentTextLength) {
      fail('ENGINE_OUTPUT_INVALID', `نص مقطع المحرك ${i + 1} أطول من الحد`);
    }
    const startMs = parseOffsetMs(item.offsets.from, 'from', i);
    let endMs = parseOffsetMs(item.offsets.to, 'to', i);
    const text = cleanSegmentText(item.text as string);
    if (text === '') return; // مقطع صمت/فراغ: لا كيو له ولا يفسد فحص الترتيب
    if (startMs < prevStart) {
      fail('ENGINE_OUTPUT_INVALID', `مقاطع المحرك غير مرتبة زمنياً عند المقطع ${i + 1}`);
    }
    prevStart = startMs;
    if (endMs <= startMs) endMs = startMs + 1;
    segments.push({ startMs, endMs, text });
  });
  return segments;
}

export interface SegmentsToCuesOptions {
  /** بادئة معرّفات الكيوهات (افتراضياً 'tr'). */
  idPrefix?: string;
  /** إزاحة تُضاف لكل توقيت. */
  offsetMs?: number;
  /** أقصى أحرف في سطر الكيو الواحد قبل اللف (افتراضياً 42). */
  maxCharsPerLine?: number;
  /** أقصى أسطر في الكيو (افتراضياً 2)؛ الفائض يقسم الكيو زمنياً. */
  maxLines?: number;
}

/** يلف كلمات النص إلى أسطر لا تتجاوز الحد (كلمة أطول من الحد تبقى وحدها). */
function wrapWords(words: readonly string[], maxChars: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (line === '') line = word;
    else if (line.length + 1 + word.length <= maxChars) line += ` ${word}`;
    else { lines.push(line); line = word; }
  }
  if (line !== '') lines.push(line);
  return lines;
}

/**
 * يحوّل مقاطع المحرك إلى كيوهات كابشن صالحة لمسار واحد:
 * - تداخل طفيف بين مقطعين متتاليين يُحسم بتقصير نهاية السابق عند بداية
 *   التالي (لا تداخل في الناتج أبداً).
 * - نص طويل يُلف لأسطر، وما زاد عن maxLines يقسم الكيو إلى أجزاء متلاصقة
 *   بزمن موزع تناسبياً مع عدد الأحرف.
 * - الناتج يمر assertValidCues؛ أي فشل خطأ صريح لا كيو فاسد صامت.
 */
export function segmentsToCues(
  segments: readonly TranscriptionSegment[],
  options: SegmentsToCuesOptions = {},
): CaptionCue[] {
  if (!Array.isArray(segments)) fail('INVALID_INPUT', 'قائمة المقاطع ليست مصفوفة');
  const idPrefix = options.idPrefix ?? 'tr';
  if (typeof idPrefix !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(idPrefix)) {
    fail('INVALID_INPUT', `بادئة معرّفات فاسدة: ${String(idPrefix)}`);
  }
  const offsetMs = options.offsetMs ?? 0;
  if (!Number.isInteger(offsetMs) || offsetMs < 0 || offsetMs > CAPTION_LIMITS.maxTimeMs) {
    fail('INVALID_INPUT', `إزاحة زمنية فاسدة: ${String(offsetMs)}`);
  }
  const maxChars = options.maxCharsPerLine ?? 42;
  const maxLines = options.maxLines ?? 2;
  if (!Number.isInteger(maxChars) || maxChars < 8 || maxChars > CAPTION_LIMITS.maxLineLength) {
    fail('INVALID_INPUT', `حد أحرف السطر فاسد: ${String(maxChars)}`);
  }
  if (!Number.isInteger(maxLines) || maxLines < 1 || maxLines > CAPTION_LIMITS.maxLines) {
    fail('INVALID_INPUT', `حد أسطر الكيو فاسد: ${String(maxLines)}`);
  }

  // نسخ متحقق منها مع حسم التداخل.
  const cleaned: TranscriptionSegment[] = [];
  segments.forEach((seg, i) => {
    if (!isRecord(seg) || !Number.isInteger(seg.startMs) || !Number.isInteger(seg.endMs)
      || typeof seg.text !== 'string') {
      fail('INVALID_INPUT', `مقطع فاسد عند الفهرس ${i}`);
    }
    const text = cleanSegmentText(seg.text);
    if (text === '') return;
    const startMs = (seg.startMs as number) + offsetMs;
    let endMs = (seg.endMs as number) + offsetMs;
    if (startMs < 0 || endMs > CAPTION_LIMITS.maxTimeMs) {
      fail('INVALID_INPUT', `مقطع خارج النطاق الزمني عند الفهرس ${i}`);
    }
    if (endMs <= startMs) endMs = startMs + 1;
    const prev = cleaned[cleaned.length - 1];
    if (prev && startMs < prev.startMs) {
      fail('INVALID_INPUT', 'المقاطع غير مرتبة زمنياً');
    }
    if (prev && prev.endMs > startMs) prev.endMs = Math.max(prev.startMs + 1, startMs);
    cleaned.push({ startMs, endMs, text });
  });

  const cues: CaptionCue[] = [];
  let counter = 0;
  for (const seg of cleaned) {
    const words = seg.text.split(' ');
    const lines = wrapWords(words, maxChars);
    // مجموعات أسطر بحجم maxLines؛ كل مجموعة كيو بزمن تناسبي مع أحرفها.
    const groups: string[][] = [];
    for (let i = 0; i < lines.length; i += maxLines) groups.push(lines.slice(i, i + maxLines));
    const totalChars = groups.reduce((n, g) => n + g.join(' ').length, 0) || 1;
    const duration = seg.endMs - seg.startMs;
    let cursor = seg.startMs;
    groups.forEach((group, gi) => {
      const isLast = gi === groups.length - 1;
      const share = Math.round(duration * (group.join(' ').length / totalChars));
      const endMs = isLast ? seg.endMs : Math.min(seg.endMs - (groups.length - gi - 1), cursor + Math.max(1, share));
      counter += 1;
      cues.push({
        id: `${idPrefix}-${counter}`,
        startMs: cursor,
        endMs: Math.max(cursor + 1, endMs),
        text: group.join('\n'),
      });
      cursor = Math.max(cursor + 1, endMs);
    });
  }
  if (cues.length > CAPTION_LIMITS.maxCues) {
    fail('INVALID_INPUT', `عدد الكيوهات الناتجة ${cues.length} يتجاوز حد الكابشن`);
  }
  return assertValidCues(cues);
}

/** يجمع نتيجة كاملة من مقاطع محللة وخيارات متحقق منها. */
export function buildTranscriptionResult(
  modelId: TranscriptionModelId,
  options: TranscriptionOptions,
  segments: readonly TranscriptionSegment[],
): TranscriptionResult {
  const cues = segmentsToCues(segments, { offsetMs: options.offsetMs });
  return {
    language: options.language,
    modelId,
    segments: segments.map((s) => ({ ...s })),
    cues,
    fullText: segments.map((s) => s.text).join(' '),
  };
}
