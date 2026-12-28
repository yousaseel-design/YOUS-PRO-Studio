/**
 * captions.ts — وحدة كابشن نقية (SRT / WebVTT) ل YOUS-PRO Studio 5.0.
 *
 * نموذج النص: نص عادي فقط (plain text)، متعدد الأسطر بـ '\n'، يدعم العربية
 * RTL كما هي دون أي معالجة اتجاه. السياسات الصارمة الموثّقة هنا:
 *
 * - التوقيتات ملي ثانية صحيحة: startMs >= 0 و endMs > startMs، وسقف زمني
 *   99:59:59.999، ومدة الكيو الواحد لا تتجاوز ساعة.
 * - حدود عدد/طول: انظر CAPTION_LIMITS. تُرفض المدخلات فوقها بأخطاء واضحة.
 * - النص: لا أحرف تحكم (عدا '\n' و '\t' داخلياً)، لا محارف تجاوز اتجاه
 *   (bidi overrides)، لا أسطر فارغة، وكل سطر بلا مسافات طرفية.
 * - HTML: أي وسم شبيه بوسوم HTML داخل نص الكيو مرفوض في النموذج، لأن SRT
 *   لا يملك آلية هروب (escaping) ومشغّلاته تفسّر الوسوم. عند الاستيراد
 *   تُجرَّد وسوم التنسيق المعروفة فقط (SRT: b/i/u/s/font، وVTT:
 *   b/i/u/c/v/lang/ruby/rt ووسوم الطابع الزمني) وتُرفض الوسوم الخطيرة أو
 *   غير المعروفة (script/iframe/سمات on* / javascript: ...). عند تصدير VTT
 *   تُهرَّب &, <, > دفاعاً إضافياً فتبقى المقارنات مثل «5 < 6» نصاً خاملاً.
 * - التداخل: ملفات SRT/VTT قد تحتوي كيوهات متداخلة شرعياً، لذا يقبلها
 *   التحليل والتصدير ويحفظانها. لكن validateCues بسياستها الافتراضية
 *   'reject' تعلن التداخل خطأً (مسار كابشن واحد في المحرر)، ويمكن تخفيفه
 *   إلى 'report' (تحذير) أو 'allow' (تجاهل).
 * - ترتيب الملف: يجب أن تكون بدايات الكيوهات غير متناقصة؛ «التوقيت
 *   المعكوس» (كيو يبدأ قبل سابقه) مرفوض عند التحليل. التصدير يرتّب نسخة
 *   مرتبة (startMs ثم endMs ثم id) فلا يغيّر مدخلاته.
 * - المعرّفات: SRT لا يحمل معرّفات، فيولّد التحليل cue-1, cue-2, ...
 *   والتصدير يرقّم من 1 تسلسلياً. VTT يحفظ المعرّف كسطر تعريف، ويولّد
 *   cue-N عند غيابه، ويرفض المعرّفات المكررة.
 * - تحويل الإطارات: fps كسري {num, den} بحساب كسري دقيق (BigInt) وتقريب
 *   لأقرب قيمة مع رفع النصف (round half up)؛ الخطأ <= 0.5 من وحدة الهدف.
 */

export interface CaptionCue {
  id: string;
  /** بداية الكيو بالملي ثانية، عدد صحيح >= 0. */
  startMs: number;
  /** نهاية الكيو بالملي ثانية، عدد صحيح > startMs (النهاية غير شاملة). */
  endMs: number;
  /** نص عادي متعدد الأسطر بـ '\n'، بلا أسطر فارغة أو مسافات طرفية. */
  text: string;
}

export interface FrameRate {
  num: number;
  den: number;
}

export const CAPTION_LIMITS = Object.freeze({
  /** أقصى عدد كيوهات في قائمة/ملف واحد. */
  maxCues: 10_000,
  /** أقصى طول لمدخل التحليل بالأحرف (يُفحص قبل أي تحليل). */
  maxInputLength: 10_000_000,
  /** أقصى طول لنص الكيو الواحد بالأحرف. */
  maxTextLength: 2_000,
  /** أقصى طول لسطر واحد داخل النص. */
  maxLineLength: 500,
  /** أقصى عدد أسطر في نص الكيو. */
  maxLines: 20,
  /** أقصى طول لمعرّف الكيو. */
  maxIdLength: 128,
  /** أقصى طابع زمني: 99:59:59.999 بالملي ثانية. */
  maxTimeMs: 359_999_999,
  /** أقصى مدة لكيو واحد: ساعة. */
  maxDurationMs: 3_600_000,
});

export type CaptionErrorCode =
  | 'INVALID_INPUT' | 'EMPTY_INPUT' | 'INPUT_TOO_LARGE' | 'TOO_MANY_CUES'
  | 'INVALID_CUE' | 'INVALID_ID' | 'DUPLICATE_ID'
  | 'INVALID_TIME' | 'END_NOT_AFTER_START' | 'DURATION_TOO_LONG'
  | 'EMPTY_TEXT' | 'TEXT_TOO_LONG' | 'LINE_TOO_LONG' | 'TOO_MANY_LINES'
  | 'CONTROL_CHARACTER' | 'UNSAFE_HTML'
  | 'INVALID_HEADER' | 'INVALID_INDEX' | 'INVALID_TIMESTAMP'
  | 'INVALID_FORMAT' | 'INVALID_SETTINGS' | 'OUT_OF_ORDER' | 'OVERLAP'
  | 'INVALID_FPS' | 'INVALID_FRAME' | 'INVALID_DELTA'
  | 'SPLIT_OUT_OF_RANGE' | 'MERGE_EMPTY' | 'OUT_OF_RANGE';

export class CaptionError extends Error {
  constructor(
    readonly code: CaptionErrorCode,
    message: string,
    readonly line?: number,
  ) {
    super(message);
    this.name = 'CaptionError';
  }
}

function fail(code: CaptionErrorCode, message: string, line?: number): never {
  throw new CaptionError(code, message, line);
}

export interface CaptionIssue {
  code: CaptionErrorCode;
  message: string;
  severity: 'error' | 'warning';
  cueId?: string;
  index?: number;
}

export type OverlapPolicy = 'reject' | 'report' | 'allow';

export interface CaptionValidationReport {
  valid: boolean;
  issues: CaptionIssue[];
}

// ---------------------------------------------------------------------------
// تحقق أساسي
// ---------------------------------------------------------------------------

/** أحرف تحكم C0/C1 و DEL، عدا '\t' و '\n' المسموحين داخلياً. */
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
/** محارف تجاوز/عزل الاتجاه و BOM داخل النص: خطيرة للعرض وسبوفينغ. */
const BIDI_RE = /[\u202A-\u202E\u2066-\u2069\uFEFF]/;
/** وسم شبيه بـ HTML: <b> أو </b> أو <!-- أو <? أو وسم غير مغلق في آخر سطر. */
const TAG_LIKE_RE = /<!--|<!\[CDATA\[|<!DOCTYPE|<\?|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>|<\/?[A-Za-z][^>\n]*$/im;
const DANGEROUS_ATTR_RE = /\bon\w+\s*=|javascript\s*:|data\s*:\s*text\/html/i;
const RESERVED_ID_RE = /^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/;

function hasUnpairedSurrogate(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** يفحص كيو واحداً ويعيد كل مشاكله دون رمي. قائمة فارغة = سليم. */
export function validateCue(cue: unknown, index?: number): CaptionIssue[] {
  const issues: CaptionIssue[] = [];
  const at = index === undefined ? '' : ` (الكيو رقم ${index + 1})`;
  const push = (code: CaptionErrorCode, message: string, cueId?: string): void => {
    issues.push({ code, message: message + at, severity: 'error', cueId, index });
  };
  if (!isRecord(cue)) {
    push('INVALID_CUE', 'الكيو ليس كائناً');
    return issues;
  }
  const { id, startMs, endMs, text } = cue;
  const cueId = typeof id === 'string' && id !== '' ? id : undefined;

  if (typeof id !== 'string' || id === '' || id !== id.trim()) {
    push('INVALID_ID', 'معرّف الكيو فارغ أو بمسافات طرفية', cueId);
  } else if (id.length > CAPTION_LIMITS.maxIdLength) {
    push('INVALID_ID', `معرّف الكيو أطول من ${CAPTION_LIMITS.maxIdLength} حرفاً`, cueId);
  } else if (CONTROL_RE.test(id) || BIDI_RE.test(id) || id.includes('\n') || id.includes('-->')) {
    push('INVALID_ID', 'معرّف الكيو يحتوي أحرف تحكم أو "-->"', cueId);
  } else if (RESERVED_ID_RE.test(id)) {
    push('INVALID_ID', `معرّف الكيو «${id}» محجوز في WebVTT`, cueId);
  }

  const startOk = typeof startMs === 'number' && Number.isInteger(startMs)
    && startMs >= 0 && startMs <= CAPTION_LIMITS.maxTimeMs;
  const endOk = typeof endMs === 'number' && Number.isInteger(endMs)
    && endMs >= 0 && endMs <= CAPTION_LIMITS.maxTimeMs;
  if (!startOk) push('INVALID_TIME', `بداية الكيو ليست ملي ثانية صحيحة ضمن الحد: ${String(startMs)}`, cueId);
  if (!endOk) push('INVALID_TIME', `نهاية الكيو ليست ملي ثانية صحيحة ضمن الحد: ${String(endMs)}`, cueId);
  if (startOk && endOk) {
    const s = startMs as number;
    const e = endMs as number;
    if (e <= s) push('END_NOT_AFTER_START', `نهاية الكيو (${e}) ليست بعد بدايته (${s})`, cueId);
    else if (e - s > CAPTION_LIMITS.maxDurationMs) {
      push('DURATION_TOO_LONG', `مدة الكيو تتجاوز ${CAPTION_LIMITS.maxDurationMs} ملي ثانية`, cueId);
    }
  }

  if (typeof text !== 'string' || text.trim() === '') {
    push('EMPTY_TEXT', 'نص الكيو فارغ', cueId);
  } else {
    if (text.length > CAPTION_LIMITS.maxTextLength) {
      push('TEXT_TOO_LONG', `نص الكيو أطول من ${CAPTION_LIMITS.maxTextLength} حرفاً`, cueId);
    }
    if (CONTROL_RE.test(text) || BIDI_RE.test(text) || hasUnpairedSurrogate(text)) {
      push('CONTROL_CHARACTER', 'نص الكيو يحتوي أحرف تحكم أو تجاوز اتجاه أو سوروغيت غير مقترن', cueId);
    }
    if (TAG_LIKE_RE.test(text)) {
      push('UNSAFE_HTML', 'نص الكيو يحتوي وسم HTML؛ النموذج نص عادي فقط', cueId);
    }
    const lines = text.split('\n');
    if (lines.length > CAPTION_LIMITS.maxLines) {
      push('TOO_MANY_LINES', `نص الكيو أكثر من ${CAPTION_LIMITS.maxLines} سطراً`, cueId);
    }
    for (const line of lines) {
      if (line === '' || line !== line.trim()) {
        push('EMPTY_TEXT', 'نص الكيو يحتوي سطراً فارغاً أو مسافات طرفية', cueId);
        break;
      }
      if (line.length > CAPTION_LIMITS.maxLineLength) {
        push('LINE_TOO_LONG', `سطر في الكيو أطول من ${CAPTION_LIMITS.maxLineLength} حرفاً`, cueId);
        break;
      }
    }
  }
  return issues;
}

function copyCue(cue: CaptionCue): CaptionCue {
  return { id: cue.id, startMs: cue.startMs, endMs: cue.endMs, text: cue.text };
}

/** يتحقق من كيو ويرمي CaptionError عند أول مشكلة، ويعيد نسخة نظيفة. */
export function assertValidCue(cue: CaptionCue): CaptionCue {
  const issues = validateCue(cue);
  const first = issues[0];
  if (first) fail(first.code, first.message);
  return copyCue(cue);
}

/**
 * يتحقق من قائمة كاملة (عدد، كل كيو، تفرّد المعرّفات) ويرمي عند أول مشكلة.
 * التداخل غير مرفوض هنا (شرعي في الملفات)؛ انظر validateCues لسياسته.
 * يعيد نسخاً جديدة فلا تُعدَّل المدخلات أبداً.
 */
export function assertValidCues(cues: readonly CaptionCue[]): CaptionCue[] {
  if (!Array.isArray(cues)) fail('INVALID_INPUT', 'قائمة الكيوهات ليست مصفوفة');
  if (cues.length > CAPTION_LIMITS.maxCues) {
    fail('TOO_MANY_CUES', `عدد الكيوهات ${cues.length} يتجاوز الحد ${CAPTION_LIMITS.maxCues}`);
  }
  const seen = new Set<string>();
  return cues.map((cue, i) => {
    const issues = validateCue(cue, i);
    const first = issues[0];
    if (first) fail(first.code, first.message);
    if (seen.has(cue.id)) fail('DUPLICATE_ID', `معرّف كيو مكرر: «${cue.id}»`);
    seen.add(cue.id);
    return copyCue(cue);
  });
}

function compareCues(a: CaptionCue, b: CaptionCue): number {
  if (a.startMs !== b.startMs) return a.startMs - b.startMs;
  if (a.endMs !== b.endMs) return a.endMs - b.endMs;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * تقرير تحقق شامل دون رمي (عدا مدخل ليس مصفوفة): مشاكل كل كيو، المعرّفات
 * المكررة، تجاوز العدد، ترتيب غير تصاعدي (تحذير)، وتداخلات حسب السياسة:
 * 'reject' (الافتراضية) خطأ، 'report' تحذير، 'allow' تجاهل تام.
 */
export function validateCues(
  cues: readonly CaptionCue[],
  options: { overlap?: OverlapPolicy } = {},
): CaptionValidationReport {
  if (!Array.isArray(cues)) fail('INVALID_INPUT', 'قائمة الكيوهات ليست مصفوفة');
  const policy = options.overlap ?? 'reject';
  if (policy !== 'reject' && policy !== 'report' && policy !== 'allow') {
    fail('INVALID_INPUT', `سياسة تداخل غير معروفة: ${String(policy)}`);
  }
  const issues: CaptionIssue[] = [];
  if (cues.length > CAPTION_LIMITS.maxCues) {
    issues.push({
      code: 'TOO_MANY_CUES', severity: 'error',
      message: `عدد الكيوهات ${cues.length} يتجاوز الحد ${CAPTION_LIMITS.maxCues}`,
    });
  }
  const seen = new Set<string>();
  cues.forEach((cue, i) => {
    issues.push(...validateCue(cue, i));
    if (isRecord(cue) && typeof cue.id === 'string' && cue.id !== '') {
      if (seen.has(cue.id)) {
        issues.push({
          code: 'DUPLICATE_ID', severity: 'error', cueId: cue.id, index: i,
          message: `معرّف كيو مكرر: «${cue.id}»`,
        });
      }
      seen.add(cue.id);
    }
  });
  // ترتيب البدايات كما وردت (تحذير فقط؛ sortCues يصلحه).
  for (let i = 1; i < cues.length; i++) {
    const prev = cues[i - 1];
    const cur = cues[i];
    if (prev && cur && Number.isInteger(prev.startMs) && Number.isInteger(cur.startMs)
      && cur.startMs < prev.startMs) {
      issues.push({
        code: 'OUT_OF_ORDER', severity: 'warning', cueId: cur.id, index: i,
        message: `الكيو «${cur.id}» يبدأ قبل سابقه`,
      });
    }
  }
  if (policy !== 'allow') {
    const timed = cues
      .filter((c) => isRecord(c) && Number.isInteger(c.startMs) && Number.isInteger(c.endMs)
        && (c.endMs as number) > (c.startMs as number))
      .slice()
      .sort(compareCues);
    let holder: CaptionCue | undefined;
    for (const cue of timed) {
      if (holder && cue.startMs < holder.endMs) {
        issues.push({
          code: 'OVERLAP',
          severity: policy === 'reject' ? 'error' : 'warning',
          cueId: cue.id,
          message: `الكيو «${cue.id}» يتداخل مع «${holder.id}»`,
        });
      }
      if (!holder || cue.endMs > holder.endMs) holder = cue;
    }
  }
  return { valid: !issues.some((i) => i.severity === 'error'), issues };
}

// ---------------------------------------------------------------------------
// طوابع زمنية
// ---------------------------------------------------------------------------

function formatTimestamp(ms: number, sep: ',' | '.'): string {
  if (!Number.isInteger(ms) || ms < 0 || ms > CAPTION_LIMITS.maxTimeMs) {
    fail('INVALID_TIME', `طابع زمني خارج الحد: ${String(ms)}`);
  }
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor(ms / 60_000) % 60;
  const s = Math.floor(ms / 1_000) % 60;
  const milli = ms % 1_000;
  const p2 = (n: number): string => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)}${sep}${String(milli).padStart(3, '0')}`;
}

/** HH:MM:SS,mmm بدقة ملي ثانية. */
export function formatSrtTimestamp(ms: number): string { return formatTimestamp(ms, ','); }
/** HH:MM:SS.mmm بدقة ملي ثانية. */
export function formatVttTimestamp(ms: number): string { return formatTimestamp(ms, '.'); }

const SRT_TS_RE = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
/** VTT: HH:MM:SS.mmm أو MM:SS.mmm (الدقائق بلا ساعات قد تتجاوز 59). */
const VTT_TS_RE = /^(?:(\d{2,}):([0-5]\d):|(\d{2,}):)([0-5]\d)\.(\d{3})$/;

function parseSrtTimestamp(token: string, line: number): number {
  const m = SRT_TS_RE.exec(token);
  if (!m) fail('INVALID_TIMESTAMP', `طابع زمني SRT فاسد: «${token}» (المتوقع HH:MM:SS,mmm)`, line);
  const ms = Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1_000 + Number(m[4]);
  if (ms > CAPTION_LIMITS.maxTimeMs) fail('INVALID_TIMESTAMP', `طابع زمني يتجاوز الحد: «${token}»`, line);
  return ms;
}

function parseVttTimestamp(token: string, line: number): number {
  const m = VTT_TS_RE.exec(token);
  if (!m) fail('INVALID_TIMESTAMP', `طابع زمني VTT فاسد: «${token}» (المتوقع HH:MM:SS.mmm أو MM:SS.mmm)`, line);
  const hours = m[1] === undefined ? 0 : Number(m[1]);
  const minutes = m[2] === undefined ? Number(m[3]) : Number(m[2]);
  const ms = hours * 3_600_000 + minutes * 60_000 + Number(m[4]) * 1_000 + Number(m[5]);
  if (ms > CAPTION_LIMITS.maxTimeMs) fail('INVALID_TIMESTAMP', `طابع زمني يتجاوز الحد: «${token}»`, line);
  return ms;
}

// ---------------------------------------------------------------------------
// تحليل الملفات
// ---------------------------------------------------------------------------

interface SourceLine { text: string; line: number }

function prepareInput(input: string, kind: string): SourceLine[] {
  if (typeof input !== 'string') fail('INVALID_INPUT', `مدخل ${kind} ليس نصاً`);
  if (input.length > CAPTION_LIMITS.maxInputLength) {
    fail('INPUT_TOO_LARGE', `حجم ملف ${kind} يتجاوز الحد ${CAPTION_LIMITS.maxInputLength} حرفاً`);
  }
  const noBom = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const normalized = noBom.replace(/\r\n?/g, '\n');
  if (hasUnpairedSurrogate(normalized)) {
    fail('CONTROL_CHARACTER', `ملف ${kind} يحتوي سوروغيت غير مقترن`);
  }
  const ctrl = CONTROL_RE.exec(normalized);
  if (ctrl) {
    const line = normalized.slice(0, ctrl.index).split('\n').length;
    fail('CONTROL_CHARACTER', `ملف ${kind} يحتوي حرف تحكم`, line);
  }
  return normalized.split('\n').map((text, i) => ({ text, line: i + 1 }));
}

/** يقسم الأسطر إلى كتل مفصولة بأسطر فارغة، مع أرقام الأسطر الأصلية. */
function splitBlocks(lines: readonly SourceLine[]): SourceLine[][] {
  const blocks: SourceLine[][] = [];
  let current: SourceLine[] = [];
  for (const l of lines) {
    if (l.text.trim() === '') {
      if (current.length > 0) { blocks.push(current); current = []; }
    } else {
      current.push(l);
    }
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

const TAG_SCAN_RE = /<[^>\n]*>/g;
const TAG_NAME_RE = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:[.\s][^>]*)?\/?>$/;
const VTT_TIME_TAG_RE = /^<\d{2,}:\d{2}:\d{2}\.\d{3}>$/;

/**
 * يجرّد وسوم التنسيق المعروفة من سطر نص، ويرفض أي وسم خطير/غير معروف أو
 * سمة خطيرة. علامة '<' غير المتبوعة بحرف (مثل «5 < 6» أو «<3») تبقى نصاً.
 */
function stripKnownTags(
  line: string, allowed: ReadonlySet<string>, allowTimeTags: boolean, lineNo: number,
): string {
  const stripped = line.replace(TAG_SCAN_RE, (tag) => {
    if (allowTimeTags && VTT_TIME_TAG_RE.test(tag)) return '';
    const m = TAG_NAME_RE.exec(tag);
    if (!m) return tag; // ليست وسماً (مثل < 6 >)؛ تبقى نصاً ويحكمها التحقق لاحقاً
    const name = (m[1] as string).toLowerCase();
    if (DANGEROUS_ATTR_RE.test(tag)) {
      fail('UNSAFE_HTML', `وسم بسمات خطيرة مرفوض: «${tag}»`, lineNo);
    }
    if (!allowed.has(name)) {
      fail('UNSAFE_HTML', `وسم غير مدعوم أو خطير مرفوض: <${name}>`, lineNo);
    }
    return '';
  });
  // وسم غير مغلق متبقٍّ مثل «نص <b» خطير/فاسد.
  if (/<\/?[A-Za-z][^>\n]*$/.test(stripped)) {
    fail('UNSAFE_HTML', 'وسم غير مغلق في نص الكيو', lineNo);
  }
  return stripped;
}

const SRT_TAGS: ReadonlySet<string> = new Set(['b', 'i', 'u', 's', 'font']);
const VTT_TAGS: ReadonlySet<string> = new Set(['b', 'i', 'u', 'c', 'v', 'lang', 'ruby', 'rt']);

const ENTITY_RE = /&(#x[0-9A-Fa-f]+|#\d+|amp|lt|gt|nbsp|lrm|rlm);/g;

/** يفك كيانات VTT المعروفة بمرور واحد؛ غير المعروفة تبقى كما هي. */
function decodeVttEntities(line: string, lineNo: number): string {
  return line.replace(ENTITY_RE, (_whole, body: string) => {
    switch (body) {
      case 'amp': return '&';
      case 'lt': return '<';
      case 'gt': return '>';
      case 'nbsp': return '\u00A0';
      case 'lrm': return '\u200E';
      case 'rlm': return '\u200F';
      default: {
        const cp = body.startsWith('#x')
          ? parseInt(body.slice(2), 16)
          : parseInt(body.slice(1), 10);
        if (!Number.isInteger(cp) || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
          fail('INVALID_FORMAT', `كيان حرفي فاسد: &${body};`, lineNo);
        }
        if ((cp < 0x20 && cp !== 0x09) || (cp >= 0x7f && cp <= 0x9f)) {
          fail('CONTROL_CHARACTER', `كيان حرف تحكم مرفوض: &${body};`, lineNo);
        }
        return String.fromCodePoint(cp);
      }
    }
  });
}

/** يحوّل أسطر الحمولة إلى نص النموذج: تجريد وسوم، فك كيانات (VTT)، تقليم. */
function payloadText(
  payload: readonly SourceLine[], kind: 'srt' | 'vtt', timingLine: number,
): string {
  if (payload.length === 0) fail('EMPTY_TEXT', 'كيو بلا نص', timingLine);
  const lines = payload.map((l) => {
    const stripped = kind === 'srt'
      ? stripKnownTags(l.text, SRT_TAGS, false, l.line)
      : decodeVttEntities(stripKnownTags(l.text, VTT_TAGS, true, l.line), l.line);
    return stripped.trim();
  });
  if (lines.some((l) => l === '')) {
    fail('EMPTY_TEXT', 'نص الكيو فارغ أو سطر منه فارغ بعد تجريد الوسوم', payload[0]?.line ?? timingLine);
  }
  return lines.join('\n');
}

function checkedCue(cue: CaptionCue, line: number): CaptionCue {
  const issues = validateCue(cue);
  const first = issues[0];
  if (first) fail(first.code, first.message, line);
  return cue;
}

function checkOrderAndCount(cues: readonly CaptionCue[], cue: CaptionCue, line: number): void {
  if (cues.length >= CAPTION_LIMITS.maxCues) {
    fail('TOO_MANY_CUES', `عدد الكيوهات يتجاوز الحد ${CAPTION_LIMITS.maxCues}`, line);
  }
  const prev = cues[cues.length - 1];
  if (prev && cue.startMs < prev.startMs) {
    fail('OUT_OF_ORDER', `توقيت معكوس: كيو يبدأ عند ${cue.startMs} بعد كيو يبدأ عند ${prev.startMs}`, line);
  }
}

const SRT_TIMING_RE = /^(\S+)[ \t]+-->[ \t]+(\S+)$/;

/**
 * يحلّل SRT صارماً: BOM و CRLF مقبولان، الترقيم تسلسلي من 1، التوقيت
 * HH:MM:SS,mmm فقط، وسوم التنسيق المعروفة تُجرَّد، والباقي الفاسد مرفوض.
 * المعرّفات مولّدة cue-1, cue-2, ... لأن SRT لا يحمل معرّفات.
 */
export function parseSrt(input: string): CaptionCue[] {
  const lines = prepareInput(input, 'SRT');
  const blocks = splitBlocks(lines);
  if (blocks.length === 0) fail('EMPTY_INPUT', 'ملف SRT فارغ: لا كيوهات');
  const cues: CaptionCue[] = [];
  blocks.forEach((block, bi) => {
    const indexLine = block[0] as SourceLine;
    const expected = bi + 1;
    if (!/^\d+$/.test(indexLine.text.trim()) || Number(indexLine.text.trim()) !== expected) {
      fail('INVALID_INDEX', `ترقيم SRT فاسد: المتوقع ${expected} ووجد «${indexLine.text.trim()}»`, indexLine.line);
    }
    const timing = block[1];
    if (!timing) fail('INVALID_FORMAT', 'كيو SRT بلا سطر توقيت', indexLine.line);
    const m = SRT_TIMING_RE.exec(timing.text.trim());
    if (!m) {
      fail('INVALID_TIMESTAMP', `سطر توقيت SRT فاسد: «${timing.text.trim()}»`, timing.line);
    }
    const startMs = parseSrtTimestamp(m[1] as string, timing.line);
    const endMs = parseSrtTimestamp(m[2] as string, timing.line);
    const text = payloadText(block.slice(2), 'srt', timing.line);
    const cue = checkedCue({ id: `cue-${expected}`, startMs, endMs, text }, timing.line);
    checkOrderAndCount(cues, cue, timing.line);
    cues.push(cue);
  });
  return cues;
}

const VTT_TIMING_RE = /^(\S+)[ \t]+-->[ \t]+(\S+)(?:[ \t]+(.+))?$/;
const VTT_SETTING_KEYS: ReadonlySet<string> = new Set(
  ['align', 'line', 'position', 'size', 'vertical', 'region'],
);

/**
 * يحلّل WebVTT صارماً: ترويسة WEBVTT إلزامية (BOM مقبول)، كتل NOTE/STYLE/
 * REGION تُتخطى، إعدادات الكيو المعروفة تُقبل وتُهمل (نموذجنا لا يحفظها)،
 * المعرّف اختياري ويُولَّد cue-N عند غيابه، والوسوم المعروفة تُجرَّد مع
 * فك الكيانات. ملف بترويسة فقط يعيد قائمة فارغة (صالح في المواصفة).
 */
export function parseVtt(input: string): CaptionCue[] {
  const lines = prepareInput(input, 'WebVTT');
  const header = lines[0];
  if (!header || !/^WEBVTT(?:[ \t].*)?$/.test(header.text)) {
    fail('INVALID_HEADER', 'ترويسة WEBVTT مفقودة أو فاسدة', 1);
  }
  const blocks = splitBlocks(lines.slice(1));
  const cues: CaptionCue[] = [];
  const seenIds = new Set<string>();
  for (const block of blocks) {
    const first = block[0] as SourceLine;
    const firstText = first.text.trim();
    if (/^NOTE(?:[ \t]|$)/.test(firstText) || firstText === 'STYLE' || firstText === 'REGION') {
      continue;
    }
    let id: string | undefined;
    let timing: SourceLine;
    let payload: SourceLine[];
    if (firstText.includes('-->')) {
      timing = first;
      payload = block.slice(1);
    } else {
      id = firstText;
      const second = block[1];
      if (!second || !second.text.includes('-->')) {
        fail('INVALID_FORMAT', `كيو VTT بلا سطر توقيت بعد المعرّف «${id}»`, first.line);
      }
      timing = second;
      payload = block.slice(2);
    }
    const m = VTT_TIMING_RE.exec(timing.text.trim());
    if (!m) fail('INVALID_TIMESTAMP', `سطر توقيت VTT فاسد: «${timing.text.trim()}»`, timing.line);
    const startMs = parseVttTimestamp(m[1] as string, timing.line);
    const endMs = parseVttTimestamp(m[2] as string, timing.line);
    const settings = m[3];
    if (settings !== undefined) {
      for (const token of settings.split(/[ \t]+/)) {
        const sm = /^([A-Za-z-]+):(\S+)$/.exec(token);
        if (!sm || !VTT_SETTING_KEYS.has((sm[1] as string).toLowerCase())) {
          fail('INVALID_SETTINGS', `إعداد كيو VTT فاسد أو غير معروف: «${token}»`, timing.line);
        }
      }
    }
    const cueId = id ?? `cue-${cues.length + 1}`;
    if (seenIds.has(cueId)) fail('DUPLICATE_ID', `معرّف كيو VTT مكرر: «${cueId}»`, first.line);
    const text = payloadText(payload, 'vtt', timing.line);
    const cue = checkedCue({ id: cueId, startMs, endMs, text }, timing.line);
    checkOrderAndCount(cues, cue, timing.line);
    seenIds.add(cueId);
    cues.push(cue);
  }
  return cues;
}

// ---------------------------------------------------------------------------
// تصدير
// ---------------------------------------------------------------------------

/**
 * يصدّر SRT مرقّماً من 1، مرتباً، بتوقيتات HH:MM:SS,mmm. يرفض أي كيو فاسد
 * أو نص فيه وسم HTML (لا هروب في SRT). قائمة فارغة تعيد ''.
 */
export function formatSrt(cues: readonly CaptionCue[]): string {
  const sorted = sortCues(cues);
  if (sorted.length === 0) return '';
  return sorted
    .map((cue, i) => `${i + 1}\n${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}\n${cue.text}`)
    .join('\n\n') + '\n';
}

function escapeVttText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * يصدّر WebVTT بترويسة WEBVTT ومعرّف كل كيو، مرتباً، مع تهريب &, <, >
 * في النص (تنقية وسوم VTT). قائمة فارغة تعيد 'WEBVTT\n'.
 */
export function formatVtt(cues: readonly CaptionCue[]): string {
  const sorted = sortCues(cues);
  if (sorted.length === 0) return 'WEBVTT\n';
  return 'WEBVTT\n\n' + sorted
    .map((cue) => `${cue.id}\n${formatVttTimestamp(cue.startMs)} --> ${formatVttTimestamp(cue.endMs)}\n${escapeVttText(cue.text)}`)
    .join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------
// عمليات نقية
// ---------------------------------------------------------------------------

/** نسخة مرتبة (startMs ثم endMs ثم id) بعد تحقق كامل؛ المدخل لا يُعدَّل. */
export function sortCues(cues: readonly CaptionCue[]): CaptionCue[] {
  return assertValidCues(cues).sort(compareCues);
}

export interface SplitCueOptions {
  firstId?: string;
  secondId?: string;
  firstText?: string;
  secondText?: string;
}

/**
 * يقسم كيواً عند atMs (داخل مداه حصراً) إلى كيوين متلاصقين.
 * النص الافتراضي: تقسيم الكلمات تناسبياً مع موضع القطع زمنياً عند أقرب حد
 * كلمة (تضيع فواصل الأسطر)؛ كلمة واحدة تُنسخ للطرفين. المعرّفان الافتراضيان
 * `${id}-a` و `${id}-b`. كل ذلك قابل للتجاوز بالخيارات.
 */
export function splitCue(
  cue: CaptionCue, atMs: number, options: SplitCueOptions = {},
): [CaptionCue, CaptionCue] {
  const base = assertValidCue(cue);
  if (!Number.isInteger(atMs) || atMs <= base.startMs || atMs >= base.endMs) {
    fail('SPLIT_OUT_OF_RANGE', `نقطة القسمة ${String(atMs)} ليست داخل الكيو (${base.startMs}..${base.endMs})`);
  }
  let defaultFirst = base.text;
  let defaultSecond = base.text;
  const words = base.text.split(/\s+/).filter((w) => w !== '');
  if (words.length >= 2) {
    const fraction = (atMs - base.startMs) / (base.endMs - base.startMs);
    const k = Math.min(words.length - 1, Math.max(1, Math.round(words.length * fraction)));
    defaultFirst = words.slice(0, k).join(' ');
    defaultSecond = words.slice(k).join(' ');
  }
  const first = assertValidCue({
    id: options.firstId ?? `${base.id}-a`,
    startMs: base.startMs, endMs: atMs, text: options.firstText ?? defaultFirst,
  });
  const second = assertValidCue({
    id: options.secondId ?? `${base.id}-b`,
    startMs: atMs, endMs: base.endMs, text: options.secondText ?? defaultSecond,
  });
  if (first.id === second.id) fail('DUPLICATE_ID', `معرّفا نصفي القسمة متطابقان: «${first.id}»`);
  return [first, second];
}

export interface MergeCuesOptions {
  id?: string;
  /** فاصل النصوص، افتراضياً سطر جديد. */
  separator?: string;
}

/**
 * يدمج كيواً واحداً أو أكثر في كيو واحد: من أبكر بداية إلى آخر نهاية
 * (الفجوات بينها تُبتلع)، والنصوص مرتبة زمنياً مفصولة بـ separator،
 * والمعرّف الافتراضي معرّف أول كيو زمنياً.
 */
export function mergeCues(
  cues: readonly CaptionCue[], options: MergeCuesOptions = {},
): CaptionCue {
  const sorted = sortCues(cues);
  const first = sorted[0];
  if (!first) fail('MERGE_EMPTY', 'لا كيوهات للدمج');
  const separator = options.separator ?? '\n';
  if (typeof separator !== 'string') fail('INVALID_INPUT', 'فاصل الدمج ليس نصاً');
  return assertValidCue({
    id: options.id ?? first.id,
    startMs: first.startMs,
    endMs: Math.max(...sorted.map((c) => c.endMs)),
    text: sorted.map((c) => c.text).join(separator),
  });
}

export interface ShiftCuesOptions {
  /**
   * عند true تُقلَّص الإزاحة الفعلية جماعياً حتى لا يخرج أي كيو عن
   * [0, maxTimeMs] مع حفظ المدد والفجوات؛ افتراضياً الخروج خطأ.
   */
  clampToRange?: boolean;
}

/** يزيح كل الكيوهات بـ deltaMs (صحيح، قد يكون سالباً) دون تعديل المدخل. */
export function shiftCues(
  cues: readonly CaptionCue[], deltaMs: number, options: ShiftCuesOptions = {},
): CaptionCue[] {
  const valid = assertValidCues(cues);
  if (!Number.isSafeInteger(deltaMs)) {
    fail('INVALID_DELTA', `الإزاحة ليست عدداً صحيحاً: ${String(deltaMs)}`);
  }
  if (valid.length === 0) return [];
  const minStart = Math.min(...valid.map((c) => c.startMs));
  const maxEnd = Math.max(...valid.map((c) => c.endMs));
  let effective = deltaMs;
  if (options.clampToRange) {
    effective = Math.min(
      Math.max(deltaMs, -minStart),
      CAPTION_LIMITS.maxTimeMs - maxEnd,
    );
  } else if (minStart + deltaMs < 0 || maxEnd + deltaMs > CAPTION_LIMITS.maxTimeMs) {
    fail('OUT_OF_RANGE', `الإزاحة ${deltaMs} تخرج بكيو عن النطاق الزمني المسموح`);
  }
  return valid.map((cue) => ({
    ...cue, startMs: cue.startMs + effective, endMs: cue.endMs + effective,
  }));
}

/**
 * الكيو الفعّال عند timeMs: startMs <= t < endMs (النهاية غير شاملة).
 * عند التداخل يفوز الأبكر بداية ثم الأقصر ثم الأصغر معرّفاً. يعيد نسخة
 * أو undefined. مسار ساخن: يفحص الوقت فقط ويفترض كيوهات مُتحققاً منها.
 */
export function cueAtTime(
  cues: readonly CaptionCue[], timeMs: number,
): CaptionCue | undefined {
  if (!Array.isArray(cues)) fail('INVALID_INPUT', 'قائمة الكيوهات ليست مصفوفة');
  if (!Number.isInteger(timeMs) || timeMs < 0 || timeMs > CAPTION_LIMITS.maxTimeMs) {
    fail('INVALID_TIME', `وقت البحث ليس ملي ثانية صحيحة ضمن الحد: ${String(timeMs)}`);
  }
  let best: CaptionCue | undefined;
  for (const cue of cues) {
    if (cue.startMs <= timeMs && timeMs < cue.endMs) {
      if (!best || compareCues(cue, best) < 0) best = cue;
    }
  }
  return best ? copyCue(best) : undefined;
}

// ---------------------------------------------------------------------------
// إطارات <-> ملي ثانية
// ---------------------------------------------------------------------------

function assertFrameRate(fps: FrameRate): FrameRate {
  if (!isRecord(fps)
    || !Number.isInteger(fps.num) || !Number.isInteger(fps.den)
    || (fps.num as number) < 1 || (fps.den as number) < 1
    || (fps.num as number) > 1_000_000 || (fps.den as number) > 1_000_000) {
    fail('INVALID_FPS', `معدل إطارات فاسد: ${JSON.stringify(fps)}`);
  }
  const value = (fps.num as number) / (fps.den as number);
  if (value < 0.001 || value > 1000) {
    fail('INVALID_FPS', `معدل إطارات خارج النطاق 0.001..1000: ${value}`);
  }
  return { num: fps.num as number, den: fps.den as number };
}

/** قسمة كسرية دقيقة بتقريب لأقرب عدد صحيح ورفع النصف (لأعداد غير سالبة). */
function divideRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (2n * numerator + denominator) / (2n * denominator);
}

/**
 * إطار -> ملي ثانية: round(frame * den * 1000 / num) بحساب كسري دقيق
 * وتقريب نصف لأعلى؛ الخطأ <= 0.5ms. مثال 30000/1001: الإطار 30 = 1001ms.
 */
export function framesToMs(frame: number, fps: FrameRate): number {
  const rate = assertFrameRate(fps);
  if (!Number.isSafeInteger(frame) || frame < 0) {
    fail('INVALID_FRAME', `رقم إطار فاسد: ${String(frame)}`);
  }
  const ms = divideRoundHalfUp(
    BigInt(frame) * BigInt(rate.den) * 1000n, BigInt(rate.num),
  );
  if (ms > BigInt(CAPTION_LIMITS.maxTimeMs)) {
    fail('OUT_OF_RANGE', `الإطار ${frame} يتجاوز السقف الزمني للكابشن`);
  }
  return Number(ms);
}

/**
 * ملي ثانية -> إطار: round(ms * num / (den * 1000)) بتقريب نصف لأعلى؛
 * الخطأ <= 0.5 إطار. ليست معكوساً تاماً عموماً، لكن عند fps <= 1000 يكون
 * framesToMs ثم msToFrames معيداً للإطار الأصلي دائماً.
 */
export function msToFrames(ms: number, fps: FrameRate): number {
  const rate = assertFrameRate(fps);
  if (!Number.isInteger(ms) || ms < 0 || ms > CAPTION_LIMITS.maxTimeMs) {
    fail('INVALID_TIME', `ملي ثانية فاسدة: ${String(ms)}`);
  }
  return Number(divideRoundHalfUp(
    BigInt(ms) * BigInt(rate.num), BigInt(rate.den) * 1000n,
  ));
}
