import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAPTION_LIMITS, CaptionError, cueAtTime, formatSrt, formatSrtTimestamp,
  formatVtt, formatVttTimestamp, framesToMs, mergeCues, msToFrames,
  parseSrt, parseVtt, shiftCues, sortCues, splitCue, validateCue,
  validateCues, type CaptionCue, type CaptionErrorCode,
} from '../src/core/captions.js';

const cue = (over: Partial<CaptionCue> = {}): CaptionCue => ({
  id: 'c1', startMs: 1_000, endMs: 3_500, text: 'مرحباً بالعالم', ...over,
});

function expectCode(fn: () => unknown, code: CaptionErrorCode): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof CaptionError, `expected CaptionError, got ${String(err)}`);
    assert.equal(err.code, code);
    assert.ok(err.message.length > 0);
    return true;
  });
}

const ARABIC_CUES: CaptionCue[] = [
  { id: 'intro', startMs: 0, endMs: 1_234, text: 'أهلاً وسهلاً بكم\nفي هذا الدرس' },
  { id: 'middle', startMs: 61_001, endMs: 64_999, text: 'نشرح اليوم المونتاج الاحترافي' },
  { id: 'late', startMs: 3_599_000, endMs: 3_600_001, text: 'شكراً لمتابعتكم' },
];

test('captions: SRT roundtrip preserves Arabic, multiline text and exact ms', () => {
  const srt = formatSrt(ARABIC_CUES);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:01,234\nأهلاً وسهلاً بكم\nفي هذا الدرس\n\n2\n/);
  assert.match(srt, /00:01:01,001 --> 00:01:04,999/);
  assert.match(srt, /00:59:59,000 --> 01:00:00,001/);
  const parsed = parseSrt(srt);
  // SRT carries no ids: generated cue-N, everything else identical.
  assert.deepEqual(parsed, ARABIC_CUES.map((c, i) => ({ ...c, id: `cue-${i + 1}` })));
  assert.equal(formatSrt(parsed), srt);
});

test('captions: VTT roundtrip preserves ids, Arabic and exact ms', () => {
  const vtt = formatVtt(ARABIC_CUES);
  assert.ok(vtt.startsWith('WEBVTT\n\nintro\n00:00:00.000 --> 00:00:01.234\n'));
  assert.deepEqual(parseVtt(vtt), ARABIC_CUES);
  assert.equal(formatVtt(parseVtt(vtt)), vtt);
});

test('captions: VTT export escapes angle brackets and ampersands, roundtrip exact', () => {
  const cues = [cue({ text: 'إذا كان 5 < 6 & 7 > 2 فالنتيجة <3' })];
  const vtt = formatVtt(cues);
  assert.ok(vtt.includes('5 &lt; 6 &amp; 7 &gt; 2'));
  assert.deepEqual(parseVtt(vtt), cues);
  // SRT has no escaping but comparison text is not a tag, so it roundtrips too.
  assert.deepEqual(parseSrt(formatSrt(cues)), [{ ...cues[0], id: 'cue-1' }]);
});

test('captions: parseSrt accepts BOM/CRLF and strips known formatting tags', () => {
  const parsed = parseSrt(
    '\uFEFF1\r\n00:00:00,500 --> 00:00:02,000\r\n<i>نص</i> <b>عربي</b>\r\n\r\n'
    + '2\r\n00:00:02,500 --> 00:00:04,250\r\n<font color="#fff">سطر</font>\r\n',
  );
  assert.deepEqual(parsed, [
    { id: 'cue-1', startMs: 500, endMs: 2_000, text: 'نص عربي' },
    { id: 'cue-2', startMs: 2_500, endMs: 4_250, text: 'سطر' },
  ]);
});

test('captions: parseVtt accepts MM:SS.mmm, NOTE/STYLE blocks, settings, voice tags, entities', () => {
  const parsed = parseVtt([
    'WEBVTT - عنوان الملف',
    '',
    'NOTE تعليق',
    'يمتد سطرين',
    '',
    'STYLE',
    '::cue { color: lime }',
    '',
    '00:01.500 --> 00:03.000 align:start line:90%',
    '<v أصيل>مرحباً &amp; أهلاً</v>',
    '',
    'named',
    '01:02:03.004 --> 01:02:05.006',
    '<b>سطر</b> أول',
    'سطر &lt;ثانٍ&gt; لا، مقارنة 1 &lt; 2',
    '',
  ].join('\n'));
  assert.deepEqual(parsed, [
    { id: 'cue-1', startMs: 1_500, endMs: 3_000, text: 'مرحباً & أهلاً' },
    { id: 'named', startMs: 3_723_004, endMs: 3_725_006, text: 'سطر أول\nسطر <ثانٍ> لا، مقارنة 1 < 2' },
  ]);
});

test('captions: header-only VTT is empty; empty SRT and empty formats behave', () => {
  assert.deepEqual(parseVtt('WEBVTT\n'), []);
  assert.equal(formatVtt([]), 'WEBVTT\n');
  assert.equal(formatSrt([]), '');
  expectCode(() => parseSrt('  \n\n'), 'EMPTY_INPUT');
  expectCode(() => parseVtt('00:00:01.000 --> 00:00:02.000\nنص\n'), 'INVALID_HEADER');
});

test('captions: corrupt timings are rejected with clear codes', () => {
  // End before start / equal.
  expectCode(() => parseSrt('1\n00:00:03,000 --> 00:00:01,000\nنص\n'), 'END_NOT_AFTER_START');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:01.000\nنص\n'), 'END_NOT_AFTER_START');
  // Reversed cue order.
  expectCode(() => parseSrt(
    '1\n00:00:05,000 --> 00:00:06,000\nأ\n\n2\n00:00:01,000 --> 00:00:02,000\nب\n',
  ), 'OUT_OF_ORDER');
  expectCode(() => parseVtt(
    'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\nأ\n\n00:00:01.000 --> 00:00:02.000\nب\n',
  ), 'OUT_OF_ORDER');
  // Bad timestamps: seconds 60, dot instead of comma in SRT, comma in VTT, short ms.
  expectCode(() => parseSrt('1\n00:00:60,000 --> 00:01:02,000\nنص\n'), 'INVALID_TIMESTAMP');
  expectCode(() => parseSrt('1\n00:00:01.000 --> 00:00:02.000\nنص\n'), 'INVALID_TIMESTAMP');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01,000 --> 00:00:02,000\nنص\n'), 'INVALID_TIMESTAMP');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01.00 --> 00:00:02.000\nنص\n'), 'INVALID_TIMESTAMP');
  expectCode(() => parseSrt('1\nليس توقيتاً\nنص\n'), 'INVALID_TIMESTAMP');
  // Non-sequential SRT numbering and missing timing line.
  expectCode(() => parseSrt('2\n00:00:01,000 --> 00:00:02,000\nنص\n'), 'INVALID_INDEX');
  expectCode(() => parseSrt('1\n'), 'INVALID_FORMAT');
  expectCode(() => parseVtt('WEBVTT\n\nmy-id\nنص بلا توقيت\n'), 'INVALID_FORMAT');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000 bogus\nنص\n'), 'INVALID_SETTINGS');
});

test('captions: empty text, duplicate ids and unsafe markup are rejected', () => {
  expectCode(() => parseSrt('1\n00:00:01,000 --> 00:00:02,000\n'), 'EMPTY_TEXT');
  expectCode(() => parseSrt('1\n00:00:01,000 --> 00:00:02,000\n<i></i>\n'), 'EMPTY_TEXT');
  expectCode(() => parseVtt('WEBVTT\n\nx\n00:00:01.000 --> 00:00:02.000\nأ\n\nx\n00:00:03.000 --> 00:00:04.000\nب\n'), 'DUPLICATE_ID');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<script>alert(1)</script>\n'), 'UNSAFE_HTML');
  expectCode(() => parseSrt('1\n00:00:01,000 --> 00:00:02,000\n<img src=x onerror=alert(1)>\n'), 'UNSAFE_HTML');
  expectCode(() => parseSrt('1\n00:00:01,000 --> 00:00:02,000\n<font onmouseover="x()">نص</font>\n'), 'UNSAFE_HTML');
  expectCode(() => parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nنص <b\n'), 'UNSAFE_HTML');
  // Export path rejects dangerous/control content in the model itself.
  expectCode(() => formatSrt([cue({ text: '<script>x</script>' })]), 'UNSAFE_HTML');
  expectCode(() => formatVtt([cue({ text: 'نص\u0007جرس' })]), 'CONTROL_CHARACTER');
  expectCode(() => formatVtt([cue({ text: 'نص\u202Eمعكوس' })]), 'CONTROL_CHARACTER');
  expectCode(() => parseSrt('1\n00:00:01,000 --> 00:00:02,000\nنص\u0000\n'), 'CONTROL_CHARACTER');
});

test('captions: size and count limits are enforced', () => {
  expectCode(
    () => parseVtt('x'.repeat(CAPTION_LIMITS.maxInputLength + 1)),
    'INPUT_TOO_LARGE',
  );
  const many = Array.from({ length: CAPTION_LIMITS.maxCues + 1 }, (_, i) => cue({
    id: `c${i}`, startMs: i * 2_000, endMs: i * 2_000 + 1_000,
  }));
  expectCode(() => formatSrt(many), 'TOO_MANY_CUES');
  const report = validateCues(many);
  assert.equal(report.valid, false);
  assert.ok(report.issues.some((i) => i.code === 'TOO_MANY_CUES'));
});

test('captions: validateCue catches model violations without throwing', () => {
  assert.deepEqual(validateCue(cue()), []);
  const codes = (c: unknown): string[] => validateCue(c).map((i) => i.code);
  assert.ok(codes(cue({ startMs: -1 })).includes('INVALID_TIME'));
  assert.ok(codes(cue({ startMs: 1.5 })).includes('INVALID_TIME'));
  assert.ok(codes(cue({ endMs: 1_000 })).includes('END_NOT_AFTER_START'));
  assert.ok(codes(cue({ endMs: 1_000 + CAPTION_LIMITS.maxDurationMs + 1 })).includes('DURATION_TOO_LONG'));
  assert.ok(codes(cue({ text: '   ' })).includes('EMPTY_TEXT'));
  assert.ok(codes(cue({ text: 'سطر\n\nسطر' })).includes('EMPTY_TEXT'));
  assert.ok(codes(cue({ text: 'أ'.repeat(CAPTION_LIMITS.maxLineLength + 1) })).includes('LINE_TOO_LONG'));
  assert.ok(codes(cue({ id: 'a --> b' })).includes('INVALID_ID'));
  assert.ok(codes(cue({ id: 'NOTE' })).includes('INVALID_ID'));
  assert.ok(codes(null).includes('INVALID_CUE'));
});

test('captions: validateCues overlap policy reject/report/allow', () => {
  const overlapping = [
    cue({ id: 'a', startMs: 0, endMs: 5_000 }),
    cue({ id: 'b', startMs: 3_000, endMs: 4_000 }),
    cue({ id: 'c', startMs: 5_000, endMs: 6_000 }),
  ];
  const rejected = validateCues(overlapping);
  assert.equal(rejected.valid, false);
  assert.deepEqual(
    rejected.issues.filter((i) => i.code === 'OVERLAP').map((i) => [i.cueId, i.severity]),
    [['b', 'error']],
  );
  const reported = validateCues(overlapping, { overlap: 'report' });
  assert.equal(reported.valid, true);
  assert.equal(reported.issues[0]?.severity, 'warning');
  assert.deepEqual(validateCues(overlapping, { overlap: 'allow' }).issues, []);
  // Touching cues (end == next start) do not overlap; overlaps survive a file roundtrip.
  assert.equal(validateCues([overlapping[0]!, overlapping[2]!]).valid, true);
  assert.deepEqual(parseVtt(formatVtt(overlapping)), overlapping);
  // Duplicate ids and out-of-order are reported.
  const dup = validateCues([cue(), cue({ startMs: 5_000, endMs: 6_000 })]);
  assert.ok(dup.issues.some((i) => i.code === 'DUPLICATE_ID' && i.severity === 'error'));
  const unordered = validateCues([cue({ startMs: 5_000, endMs: 6_000 }), cue({ id: 'c2' })]);
  assert.ok(unordered.issues.some((i) => i.code === 'OUT_OF_ORDER' && i.severity === 'warning'));
});

test('captions: sortCues is pure and deterministic', () => {
  const input = Object.freeze([
    Object.freeze(cue({ id: 'b', startMs: 2_000, endMs: 3_000 })),
    Object.freeze(cue({ id: 'a', startMs: 2_000, endMs: 2_500 })),
    Object.freeze(cue({ id: 'c', startMs: 0, endMs: 1_000 })),
  ]);
  const sorted = sortCues(input);
  assert.deepEqual(sorted.map((c) => c.id), ['c', 'a', 'b']);
  assert.deepEqual(input.map((c) => c.id), ['b', 'a', 'c']);
  sorted[0]!.text = 'معدّل';
  assert.equal(input[2]!.text, 'مرحباً بالعالم');
});

test('captions: splitCue splits time and words proportionally, validates bounds', () => {
  const original = Object.freeze(cue({
    id: 's', startMs: 1_000, endMs: 5_000, text: 'واحد اثنان ثلاثة أربعة',
  }));
  const [first, second] = splitCue(original, 3_000);
  assert.deepEqual(first, { id: 's-a', startMs: 1_000, endMs: 3_000, text: 'واحد اثنان' });
  assert.deepEqual(second, { id: 's-b', startMs: 3_000, endMs: 5_000, text: 'ثلاثة أربعة' });
  // Quarter point takes one of four words; explicit texts/ids win.
  assert.equal(splitCue(original, 2_000)[0].text, 'واحد');
  const custom = splitCue(original, 2_000, {
    firstId: 'x', secondId: 'y', firstText: 'أ', secondText: 'ب',
  });
  assert.deepEqual(custom.map((c) => [c.id, c.text]), [['x', 'أ'], ['y', 'ب']]);
  // Single word is copied to both halves.
  const single = splitCue(cue({ text: 'كلمة' }), 2_000);
  assert.deepEqual(single.map((c) => c.text), ['كلمة', 'كلمة']);
  expectCode(() => splitCue(original, 1_000), 'SPLIT_OUT_OF_RANGE');
  expectCode(() => splitCue(original, 5_000), 'SPLIT_OUT_OF_RANGE');
  expectCode(() => splitCue(original, 2_500.5), 'SPLIT_OUT_OF_RANGE');
});

test('captions: mergeCues joins chronologically across gaps', () => {
  const merged = mergeCues([
    cue({ id: 'b', startMs: 5_000, endMs: 7_000, text: 'الثاني' }),
    cue({ id: 'a', startMs: 1_000, endMs: 3_000, text: 'الأول' }),
  ]);
  assert.deepEqual(merged, { id: 'a', startMs: 1_000, endMs: 7_000, text: 'الأول\nالثاني' });
  assert.equal(mergeCues([cue()], { id: 'only', separator: ' ' }).id, 'only');
  expectCode(() => mergeCues([]), 'MERGE_EMPTY');
});

test('captions: shiftCues shifts, rejects out-of-range, and clamps collectively', () => {
  const input = Object.freeze([
    Object.freeze(cue({ id: 'a', startMs: 1_000, endMs: 2_000 })),
    Object.freeze(cue({ id: 'b', startMs: 4_000, endMs: 5_000 })),
  ]);
  assert.deepEqual(
    shiftCues(input, -500).map((c) => [c.startMs, c.endMs]),
    [[500, 1_500], [3_500, 4_500]],
  );
  assert.equal(input[0]!.startMs, 1_000);
  expectCode(() => shiftCues(input, -1_001), 'OUT_OF_RANGE');
  expectCode(() => shiftCues(input, 1.5), 'INVALID_DELTA');
  // Clamp reduces the whole shift so durations and gaps survive.
  assert.deepEqual(
    shiftCues(input, -9_999, { clampToRange: true }).map((c) => [c.startMs, c.endMs]),
    [[0, 1_000], [3_000, 4_000]],
  );
  assert.deepEqual(shiftCues([], 5_000), []);
});

test('captions: cueAtTime is start-inclusive, end-exclusive, overlap-deterministic', () => {
  const cues = [
    cue({ id: 'b', startMs: 2_000, endMs: 6_000 }),
    cue({ id: 'a', startMs: 1_000, endMs: 3_000 }),
  ];
  assert.equal(cueAtTime(cues, 999), undefined);
  assert.equal(cueAtTime(cues, 1_000)?.id, 'a');
  assert.equal(cueAtTime(cues, 2_500)?.id, 'a'); // earlier start wins the overlap
  assert.equal(cueAtTime(cues, 3_000)?.id, 'b'); // a's end is exclusive
  assert.equal(cueAtTime(cues, 6_000), undefined);
  expectCode(() => cueAtTime(cues, -1), 'INVALID_TIME');
});

test('captions: frame<->ms conversion with fractional fps, round half up', () => {
  const ntsc = { num: 30_000, den: 1_001 }; // 29.97
  assert.equal(framesToMs(0, ntsc), 0);
  assert.equal(framesToMs(30, ntsc), 1_001); // exactly one second of NTSC
  assert.equal(framesToMs(1, ntsc), 33); // 33.366.. -> 33
  assert.equal(msToFrames(1_001, ntsc), 30);
  assert.equal(msToFrames(33, ntsc), 1);
  // Half-up ties: 1 frame at 16fps = 62.5ms -> 63; 20ms at 25fps = 0.5 frame -> 1.
  assert.equal(framesToMs(1, { num: 16, den: 1 }), 63);
  assert.equal(msToFrames(20, { num: 25, den: 1 }), 1);
  assert.equal(framesToMs(48, { num: 24_000, den: 1_001 }), 2_002);
  // frame -> ms -> frame is the identity for fps <= 1000.
  for (const fps of [ntsc, { num: 24, den: 1 }, { num: 60_000, den: 1_001 }, { num: 120, den: 1 }]) {
    for (const frame of [0, 1, 7, 100, 12_345]) {
      assert.equal(msToFrames(framesToMs(frame, fps), fps), frame);
    }
  }
  expectCode(() => framesToMs(-1, ntsc), 'INVALID_FRAME');
  expectCode(() => framesToMs(1, { num: 0, den: 1 }), 'INVALID_FPS');
  expectCode(() => msToFrames(1_000, { num: 30, den: 0 }), 'INVALID_FPS');
  expectCode(() => msToFrames(-5, ntsc), 'INVALID_TIME');
});

test('captions: timestamp formatters are exact at boundaries', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatVttTimestamp(3_723_004), '01:02:03.004');
  assert.equal(formatSrtTimestamp(CAPTION_LIMITS.maxTimeMs), '99:59:59,999');
  expectCode(() => formatVttTimestamp(CAPTION_LIMITS.maxTimeMs + 1), 'INVALID_TIME');
  expectCode(() => formatSrtTimestamp(1.5), 'INVALID_TIME');
});
