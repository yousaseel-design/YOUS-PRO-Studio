/**
 * YOUS-PRO Studio 5.1 — speed remapping (speed curve + reverse) and
 * creative/clean-up audio effects (pitch, echo, denoise, de-esser, hum
 * notch, reverse) plus energy VAD with a speech-ducking envelope.
 *
 * Pure logic only: no I/O, no DOM, no Electron. The coordinator wires this
 * into the model (clip fields), scene evaluation (source frame / audio
 * segments), export (ffmpeg filter strings built here) and the UI
 * (presets below). Nothing here duplicates phase-4 audio (EQ, compressor,
 * loudness, sidechain ducking, silence removal live in audio.ts).
 *
 * Design rule for 5.1 (owner's direction): professional and smooth first,
 * feature count second. Concretely:
 * - Presets produce a clean result immediately; every amount is a single
 *   0..1 knob with a safe ceiling that cannot badly distort on its own.
 * - DSP is O(n) per effect (denoise is STFT but chunked to bound memory);
 *   one second of stereo through the full chain is measured in the tests
 *   and stays far below real time, so preview never freezes.
 * - Preview DSP and export ffmpeg filters implement the same settings in
 *   the same order with matched gains where the ffmpeg filter allows it
 *   (echo taps are identical; denoise/de-esser are close equivalents,
 *   not bit-identical — see per-effect notes).
 *
 * Conventions match audio.ts: gains dB, frequencies Hz, times ms unless
 * named *Sec; builders clamp to safe ranges and throw on non-finite
 * numbers instead of emitting a broken filter graph; sample buffers are
 * interleaved Float32Array and are never mutated.
 */

// ------------------------------------------------------------------ helpers

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

function reqFinite(v: number, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`${what}: يجب أن يكون رقماً منتهياً`);
  }
  return v;
}

/** Safe plain-decimal formatting for ffmpeg graphs (numbers only). */
function fmt(n: number): string {
  const s = String(Number(n.toFixed(6)));
  return s === '-0' ? '0' : s;
}

function checkPcm(samples: Float32Array, sampleRate: number, channels: number): number {
  if (!(samples instanceof Float32Array)) {
    throw new Error('العينات: يجب أن تكون Float32Array');
  }
  reqFinite(sampleRate, 'معدل العينة');
  if (sampleRate < 1000 || sampleRate > 384_000) {
    throw new Error('معدل العينة: يجب أن يكون بين 1000 و384000');
  }
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) {
    throw new Error('عدد القنوات: يجب أن يكون عدداً صحيحاً بين 1 و8');
  }
  for (let i = 0; i < samples.length; i++) {
    if (!Number.isFinite(samples[i]!)) throw new Error('العينات تحتوي قيمة غير منتهية');
  }
  return Math.floor(samples.length / channels);
}

// ===========================================================================
// 1) Speed curve / time remapping
// ===========================================================================

/**
 * A speed keyframe on clip-local progress: `at` is 0..1 across the clip's
 * timeline duration, `speed` is a multiplier relative to the clip's base
 * speed. `easing` governs interpolation from this keyframe to the next
 * (same convention as keyframes.ts): 'linear', 'hold' (step), or 'smooth'
 * (smoothstep — zero slope at keyframes, the default choice for ramps so
 * speed changes never jerk).
 */
export type SpeedEasing = 'linear' | 'smooth' | 'hold';

export interface SpeedKeyframe {
  at: number;
  speed: number;
  easing?: SpeedEasing;
}

export interface SpeedCurve {
  keyframes: SpeedKeyframe[];
  /** Play the source range backwards (source progress 1 -> 0). */
  reverse?: boolean;
}

/**
 * Duration semantics — the coordinator must pick one per clip:
 *
 * - 'fixed' (recommended default): the clip's timeline duration does NOT
 *   change when the curve is edited, so neighbours never ripple. The
 *   whole source range is always consumed exactly once; the curve only
 *   redistributes *when* each source moment appears. The effective
 *   instantaneous speed is `baseSpeed * speedAt(p) / meanSpeed`, so
 *   scaling every keyframe by the same factor changes nothing — only the
 *   shape matters. This is what `sourceProgressAt` implements directly.
 * - 'natural': the mean of the curve stretches/shrinks the clip:
 *   `duration = sourceSpan / (baseSpeed * meanSpeed)` and the effective
 *   instantaneous speed is `baseSpeed * speedAt(p)`. Editing the curve
 *   then changes duration, so the coordinator must ripple/trim
 *   neighbours explicitly. Provided for editors who expect a 2x ramp to
 *   halve the clip; not the default because it surprises on a crowded
 *   timeline.
 *
 * In both modes `sourceProgressAt(curve, 0) === 0` and
 * `sourceProgressAt(curve, 1) === 1` exactly (1 and 0 when reversed),
 * and the mapping is strictly monotonic because speed is clamped > 0.
 * A true freeze (speed 0) is intentionally not representable here — it
 * would break invertibility; use the phase-6 `frozen` clip flag instead.
 */
export type SpeedDurationMode = 'fixed' | 'natural';

/** Safe multiplier range for curve keyframes (relative to base speed). */
export const SPEED_CURVE_MIN = 0.1;
export const SPEED_CURVE_MAX = 8;

export function validateSpeedCurve(curve: unknown): string[] {
  const errors: string[] = [];
  if (typeof curve !== 'object' || curve === null || Array.isArray(curve)) {
    return ['منحنى السرعة يجب أن يكون كائناً'];
  }
  const c = curve as Partial<SpeedCurve>;
  if (!Array.isArray(c.keyframes)) {
    errors.push('keyframes يجب أن تكون مصفوفة');
  } else {
    if (c.keyframes.length > 256) errors.push('عدد كي فريم السرعة يتجاوز 256');
    let prevAt = -Infinity;
    c.keyframes.forEach((kf, i) => {
      if (typeof kf !== 'object' || kf === null) {
        errors.push(`keyframes[${i}] يجب أن يكون كائناً`);
        return;
      }
      if (!Number.isFinite(kf.at) || kf.at < 0 || kf.at > 1) {
        errors.push(`keyframes[${i}].at يجب أن يكون بين 0 و1`);
      } else {
        if (kf.at <= prevAt) errors.push(`keyframes[${i}].at غير مرتب أو مكرر`);
        prevAt = kf.at;
      }
      if (!Number.isFinite(kf.speed) || kf.speed < SPEED_CURVE_MIN || kf.speed > SPEED_CURVE_MAX) {
        errors.push(`keyframes[${i}].speed يجب أن يكون بين ${SPEED_CURVE_MIN} و${SPEED_CURVE_MAX}`);
      }
      if (kf.easing !== undefined && !['linear', 'smooth', 'hold'].includes(kf.easing)) {
        errors.push(`keyframes[${i}].easing غير معروف`);
      }
    });
  }
  if (c.reverse !== undefined && typeof c.reverse !== 'boolean') {
    errors.push('reverse يجب أن يكون قيمة منطقية');
  }
  return errors;
}

/**
 * Clamp/sort/dedupe a curve for evaluation. Non-finite values throw;
 * out-of-range values clamp to the safe range; duplicate `at` keeps the
 * last keyframe; an empty curve becomes constant speed 1. Speed before
 * the first / after the last keyframe holds that keyframe's value, so
 * keyframes need not sit exactly on 0 and 1.
 */
export function normalizeSpeedCurve(curve: SpeedCurve): SpeedCurve {
  if (!curve || !Array.isArray(curve.keyframes)) {
    throw new Error('منحنى السرعة: keyframes يجب أن تكون مصفوفة');
  }
  const sorted = curve.keyframes.map((kf) => ({
    at: clamp(reqFinite(kf.at, 'موضع كي فريم السرعة'), 0, 1),
    speed: clamp(reqFinite(kf.speed, 'سرعة كي فريم'), SPEED_CURVE_MIN, SPEED_CURVE_MAX),
    easing: kf.easing ?? 'smooth',
  })).sort((a, b) => a.at - b.at);
  const keyframes: SpeedKeyframe[] = [];
  for (const kf of sorted) {
    if (keyframes.length > 0 && keyframes[keyframes.length - 1]!.at === kf.at) {
      keyframes[keyframes.length - 1] = kf;
    } else {
      keyframes.push(kf);
    }
  }
  if (keyframes.length === 0) keyframes.push({ at: 0, speed: 1, easing: 'smooth' });
  return { keyframes, reverse: curve.reverse === true };
}

interface SpeedSegment {
  a: number; b: number; speedA: number; speedB: number; easing: SpeedEasing;
}

function speedSegments(curve: SpeedCurve): SpeedSegment[] {
  const kfs = normalizeSpeedCurve(curve).keyframes;
  const pts: SpeedKeyframe[] = [];
  if (kfs[0]!.at > 0) pts.push({ at: 0, speed: kfs[0]!.speed, easing: 'linear' });
  pts.push(...kfs);
  if (pts[pts.length - 1]!.at < 1) {
    pts.push({ at: 1, speed: pts[pts.length - 1]!.speed, easing: 'linear' });
  }
  const segs: SpeedSegment[] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    segs.push({
      a: pts[i]!.at, b: pts[i + 1]!.at,
      speedA: pts[i]!.speed, speedB: pts[i + 1]!.speed,
      easing: pts[i]!.easing ?? 'smooth',
    });
  }
  if (segs.length === 0) segs.push({ a: 0, b: 1, speedA: pts[0]!.speed, speedB: pts[0]!.speed, easing: 'linear' });
  return segs;
}

function segmentSpeed(seg: SpeedSegment, p: number): number {
  if (seg.easing === 'hold') return seg.speedA;
  const u = clamp((p - seg.a) / (seg.b - seg.a), 0, 1);
  const s = seg.easing === 'smooth' ? u * u * (3 - 2 * u) : u;
  return seg.speedA + (seg.speedB - seg.speedA) * s;
}

/** Instantaneous curve multiplier at local progress `p` (clamped 0..1). */
export function speedAt(curve: SpeedCurve, p: number): number {
  reqFinite(p, 'تقدم المقطع المحلي');
  const x = clamp(p, 0, 1);
  const segs = speedSegments(curve);
  for (const seg of segs) {
    if (x < seg.b || seg === segs[segs.length - 1]) {
      // At an exact interior keyframe the segment starting there wins,
      // so a 'hold' step reports the new value at its keyframe.
      return segmentSpeed(seg, x);
    }
  }
  return segs[segs.length - 1]!.speedB;
}

/**
 * Numeric integral of the speed multiplier from 0 to `p` (Simpson's rule
 * per segment, 24 intervals). For the supported easings (constant,
 * linear, cubic smoothstep) Simpson is exact up to floating point, so
 * this is both the documented numeric integration and analytically
 * accurate; endpoints are exact by construction in sourceProgressAt.
 */
function integrateSpeed(segs: SpeedSegment[], p: number): number {
  const x = clamp(p, 0, 1);
  let total = 0;
  for (const seg of segs) {
    if (x <= seg.a) break;
    const end = Math.min(x, seg.b);
    const n = 24;
    const h = (end - seg.a) / n;
    let sum = segmentSpeed(seg, seg.a) + segmentSpeed(seg, end);
    for (let i = 1; i < n; i++) {
      sum += (i % 2 === 1 ? 4 : 2) * segmentSpeed(seg, seg.a + i * h);
    }
    total += (sum * h) / 3;
    if (x <= seg.b) break;
  }
  return total;
}

/** Mean multiplier over the clip: integral of speed over progress 0..1. */
export function meanSpeed(curve: SpeedCurve): number {
  return integrateSpeed(speedSegments(curve), 1);
}

/**
 * Normalized source progress for local progress `p`: the fraction of the
 * source range consumed by the time the clip has played fraction `p` of
 * its timeline duration. Exactly 0 at p=0 and 1 at p=1 (reversed curve:
 * 1 and 0), strictly monotonic. This is the 'fixed' duration semantics;
 * see SpeedDurationMode.
 */
export function sourceProgressAt(curve: SpeedCurve, p: number): number {
  reqFinite(p, 'تقدم المقطع المحلي');
  const x = clamp(p, 0, 1);
  if (x === 0) return curve.reverse ? 1 : 0;
  if (x === 1) return curve.reverse ? 0 : 1;
  const segs = speedSegments(curve);
  const fwd = integrateSpeed(segs, x) / integrateSpeed(segs, 1);
  return curve.reverse ? 1 - fwd : fwd;
}

/** Inverse of sourceProgressAt (bisection on the monotonic mapping). */
export function localProgressAtSource(curve: SpeedCurve, sourceProgress: number): number {
  reqFinite(sourceProgress, 'تقدم المصدر');
  const q = clamp(sourceProgress, 0, 1);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const v = sourceProgressAt(curve, mid);
    if (curve.reverse ? v > q : v < q) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Effective instantaneous playback speed (source seconds per timeline
 * second, relative to 1x) at local progress `p`, given the clip's base
 * speed and duration mode. Use this for preview playbackRate, audio
 * atempo of a sub-segment, and motion-blur estimates.
 */
export function effectiveSpeedAt(
  curve: SpeedCurve, p: number, baseSpeed = 1, mode: SpeedDurationMode = 'fixed',
): number {
  const base = clamp(reqFinite(baseSpeed, 'السرعة الأساسية'), 0.05, 20);
  const raw = speedAt(curve, p);
  const signed = curve.reverse ? -raw : raw;
  return mode === 'natural' ? base * signed : (base * signed) / meanSpeed(curve);
}

/**
 * Timeline duration in frames for a source span under the chosen mode.
 * 'fixed' ignores the curve shape (duration = span / baseSpeed, exactly
 * today's clipDurationFrames); 'natural' divides by the curve mean too.
 */
export function speedCurveDurationFrames(
  curve: SpeedCurve, sourceSpanFrames: number, baseSpeed = 1,
  mode: SpeedDurationMode = 'fixed',
): number {
  reqFinite(sourceSpanFrames, 'مدى المصدر');
  const base = clamp(reqFinite(baseSpeed, 'السرعة الأساسية'), 0.05, 20);
  const divisor = mode === 'natural' ? base * meanSpeed(curve) : base;
  return Math.max(1, Math.round(Math.abs(sourceSpanFrames) / divisor));
}

/**
 * Source frame (float, in the containing sequence's frame units) for a
 * clip-local frame. Progress is end-exclusive, `p = localFrame /
 * durationFrames`, matching scene.ts (`sourceIn + localFrame * speed`
 * with duration = span / speed): at localFrame = durationFrames the
 * result is exactly sourceOut (sourceIn when reversed). For a reversed
 * clip at localFrame 0 the result is sourceOut — an exclusive end
 * instant; clamp seeks to `sourceOut - 1` frame when fetching a frame.
 */
export function sourceFrameAt(
  curve: SpeedCurve, localFrame: number, durationFrames: number,
  sourceIn: number, sourceOut: number,
): number {
  reqFinite(localFrame, 'إطار المقطع المحلي');
  reqFinite(durationFrames, 'مدة المقطع');
  reqFinite(sourceIn, 'بداية المصدر');
  reqFinite(sourceOut, 'نهاية المصدر');
  if (durationFrames <= 0) throw new Error('مدة المقطع يجب أن تكون أكبر من صفر');
  const p = clamp(localFrame / durationFrames, 0, 1);
  return sourceIn + (sourceOut - sourceIn) * sourceProgressAt(curve, p);
}

export interface SpeedRemap {
  curve: SpeedCurve;
  meanSpeed: number;
  speedAt(p: number): number;
  sourceProgressAt(p: number): number;
  localProgressAtSource(q: number): number;
  effectiveSpeedAt(p: number, baseSpeed?: number, mode?: SpeedDurationMode): number;
  durationFrames(sourceSpanFrames: number, baseSpeed?: number, mode?: SpeedDurationMode): number;
  sourceFrameAt(localFrame: number, durationFrames: number, sourceIn: number, sourceOut: number): number;
}

/**
 * Precomputed remap for hot paths (preview per frame, export segment
 * subdivision): segment integrals are computed once, each query is a
 * short Simpson sum over at most the segments before `p`.
 */
export function createSpeedRemap(input: SpeedCurve): SpeedRemap {
  const curve = normalizeSpeedCurve(input);
  const segs = speedSegments(curve);
  const mean = integrateSpeed(segs, 1);
  const progress = (p: number): number => {
    const x = clamp(reqFinite(p, 'تقدم المقطع المحلي'), 0, 1);
    if (x === 0) return curve.reverse ? 1 : 0;
    if (x === 1) return curve.reverse ? 0 : 1;
    const fwd = integrateSpeed(segs, x) / mean;
    return curve.reverse ? 1 - fwd : fwd;
  };
  return {
    curve,
    meanSpeed: mean,
    speedAt: (p) => speedAt(curve, p),
    sourceProgressAt: progress,
    localProgressAtSource: (q) => {
      const target = clamp(reqFinite(q, 'تقدم المصدر'), 0, 1);
      let lo = 0; let hi = 1;
      for (let i = 0; i < 60; i++) {
        const mid = (lo + hi) / 2;
        if (curve.reverse ? progress(mid) > target : progress(mid) < target) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    },
    effectiveSpeedAt: (p, baseSpeed = 1, mode = 'fixed') =>
      effectiveSpeedAt(curve, p, baseSpeed, mode),
    durationFrames: (span, baseSpeed = 1, mode = 'fixed') =>
      speedCurveDurationFrames(curve, span, baseSpeed, mode),
    sourceFrameAt: (localFrame, durationFrames, sourceIn, sourceOut) =>
      sourceFrameAt(curve, localFrame, durationFrames, sourceIn, sourceOut),
  };
}

export interface SpeedCurvePreset {
  id: string;
  labelAr: string;
  curve: SpeedCurve;
}

/** One-click ramps with gentle, non-distorting values. */
export const SPEED_CURVE_PRESETS: SpeedCurvePreset[] = [
  { id: 'constant', labelAr: 'سرعة ثابتة', curve: { keyframes: [{ at: 0, speed: 1 }, { at: 1, speed: 1 }] } },
  { id: 'ramp-up', labelAr: 'تسارع تدريجي', curve: { keyframes: [{ at: 0, speed: 0.5 }, { at: 1, speed: 2 }] } },
  { id: 'ramp-down', labelAr: 'تباطؤ تدريجي', curve: { keyframes: [{ at: 0, speed: 2 }, { at: 1, speed: 0.5 }] } },
  {
    id: 'slow-middle', labelAr: 'بطيء في المنتصف',
    curve: { keyframes: [{ at: 0, speed: 1 }, { at: 0.5, speed: 0.35 }, { at: 1, speed: 1 }] },
  },
  {
    id: 'fast-middle', labelAr: 'سريع في المنتصف',
    curve: { keyframes: [{ at: 0, speed: 0.7 }, { at: 0.5, speed: 2.2 }, { at: 1, speed: 0.7 }] },
  },
  {
    id: 'reverse', labelAr: 'عكس الاتجاه',
    curve: { keyframes: [{ at: 0, speed: 1 }, { at: 1, speed: 1 }], reverse: true },
  },
];

// ===========================================================================
// 2) Audio effects: settings, presets, preview DSP
// ===========================================================================

/**
 * Per-clip creative/clean-up audio effects (5.1). Every amount is a
 * single 0..1 knob; 0 = off. Safe ceilings are enforced by
 * normalizeAudioFx so no single knob can badly distort:
 * pitch ±12 semitones (presets stay within ±4), echo first-repeat gain
 * ≤ 0.55 with energy compensation, denoise/de-ess/hum amounts ≤ 1 with
 * internal floors that always keep some original signal.
 */
export interface AudioFxSettings {
  /** Pitch shift in semitones, -12..12. Duration preserved (see DSP). */
  pitchSemitones: number;
  /** Echo first-repeat gain 0..0.55 (0 = off). Repeats decay geometrically. */
  echoMix: number;
  /** Echo delay 40..1000 ms. */
  echoDelayMs: number;
  /** Stationary-noise reduction amount 0..1. */
  denoise: number;
  /** Sibilance reduction amount 0..1. */
  deess: number;
  /** Mains frequency for hum notch, 40..70 Hz (50 or 60 typical). */
  humHz: number;
  /** Hum notch depth amount 0..1 (fundamental + 2 harmonics). */
  humAmount: number;
  /** Reverse the clip's audio (applied first in the chain). */
  reverse: boolean;
}

export function defaultAudioFx(): AudioFxSettings {
  return {
    pitchSemitones: 0, echoMix: 0, echoDelayMs: 280,
    denoise: 0, deess: 0, humHz: 50, humAmount: 0, reverse: false,
  };
}

/** Clamp a partial/unknown-shaped settings object to safe ranges. */
export function normalizeAudioFx(input: Partial<AudioFxSettings> = {}): AudioFxSettings {
  const d = defaultAudioFx();
  const num = (v: number | undefined, fallback: number, what: string): number =>
    v === undefined ? fallback : reqFinite(v, what);
  return {
    pitchSemitones: clamp(num(input.pitchSemitones, d.pitchSemitones, 'طبقة الصوت'), -12, 12),
    echoMix: clamp(num(input.echoMix, d.echoMix, 'مزيج الصدى'), 0, 0.55),
    echoDelayMs: clamp(num(input.echoDelayMs, d.echoDelayMs, 'تأخير الصدى'), 40, 1000),
    denoise: clamp(num(input.denoise, d.denoise, 'تنقية الضوضاء'), 0, 1),
    deess: clamp(num(input.deess, d.deess, 'إزالة الصفير'), 0, 1),
    humHz: clamp(num(input.humHz, d.humHz, 'تردد الطنين'), 40, 70),
    humAmount: clamp(num(input.humAmount, d.humAmount, 'مقدار الطنين'), 0, 1),
    reverse: input.reverse === true,
  };
}

export function isAudioFxActive(fx: Partial<AudioFxSettings>): boolean {
  const f = normalizeAudioFx(fx);
  return f.reverse || Math.abs(f.pitchSemitones) >= 0.01 || f.echoMix >= 0.005
    || f.denoise >= 0.005 || f.deess >= 0.005 || f.humAmount >= 0.005;
}

export interface AudioFxPreset {
  id: string;
  labelAr: string;
  fx: AudioFxSettings;
}

/**
 * Smart defaults: each preset is tuned to sound clean immediately on
 * typical voice/music without further tweaking, and stays well inside
 * the safe ceilings. 'clean-voice' is the recommended one-click fix for
 * phone-recorded speech.
 */
export const AUDIO_FX_PRESETS: AudioFxPreset[] = [
  {
    id: 'clean-voice', labelAr: 'تنقية صوت',
    fx: { ...defaultAudioFx(), denoise: 0.45, deess: 0.35, humAmount: 0.6 },
  },
  {
    id: 'strong-clean', labelAr: 'تنقية قوية',
    fx: { ...defaultAudioFx(), denoise: 0.75, deess: 0.55, humAmount: 0.9 },
  },
  {
    id: 'room-echo', labelAr: 'صدى قاعة خفيف',
    fx: { ...defaultAudioFx(), echoMix: 0.22, echoDelayMs: 260 },
  },
  {
    id: 'deep-voice', labelAr: 'صوت أعمق',
    fx: { ...defaultAudioFx(), pitchSemitones: -3 },
  },
  {
    id: 'bright-voice', labelAr: 'صوت أفتح',
    fx: { ...defaultAudioFx(), pitchSemitones: 2 },
  },
  {
    id: 'reverse', labelAr: 'عكس الصوت',
    fx: { ...defaultAudioFx(), reverse: true },
  },
];

// ------------------------------------------------------------- DSP: basics

/** Reverse frame order (channels stay together). Pure. */
export function reverseSamples(samples: Float32Array, channels: number): Float32Array {
  const frames = checkPcm(samples, 48_000, channels);
  const out = new Float32Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const src = (frames - 1 - i) * channels;
    for (let ch = 0; ch < channels; ch++) out[i * channels + ch] = samples[src + ch]!;
  }
  return out;
}

/**
 * Feed-forward echo: three repeats at D, 2D, 3D with gains m, m², m³
 * (m = echoMix), scaled by 1/sqrt(1+m²+m⁴+m⁶) so total energy is
 * preserved and the dry signal only drops ~1 dB at maximum mix. This is
 * exactly what the ffmpeg aecho builder emits, so preview and export
 * match. The tail beyond the buffer end is truncated — extend the
 * segment by echoTailSec() if the tail must ring out.
 */
export function applyEcho(
  samples: Float32Array, sampleRate: number, channels: number,
  echoMix: number, echoDelayMs: number,
): Float32Array {
  const frames = checkPcm(samples, sampleRate, channels);
  const m = clamp(reqFinite(echoMix, 'مزيج الصدى'), 0, 0.55);
  const delayMs = clamp(reqFinite(echoDelayMs, 'تأخير الصدى'), 40, 1000);
  const out = new Float32Array(samples.length);
  if (m < 0.005 || frames === 0) { out.set(samples); return out; }
  const delay = Math.max(1, Math.round((delayMs / 1000) * sampleRate));
  const comp = 1 / Math.sqrt(1 + m * m + m ** 4 + m ** 6);
  const gains = [m, m * m, m ** 3];
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      let v = samples[i * channels + ch]!;
      for (let t = 0; t < 3; t++) {
        const src = i - delay * (t + 1);
        if (src >= 0) v += gains[t]! * samples[src * channels + ch]!;
      }
      out[i * channels + ch] = v * comp;
    }
  }
  return out;
}

/** Seconds of echo tail after the clip end (3 repeats), 0 when off. */
export function echoTailSec(fx: Partial<AudioFxSettings>): number {
  const f = normalizeAudioFx(fx);
  return f.echoMix >= 0.005 ? (3 * f.echoDelayMs) / 1000 : 0;
}

interface BiquadCoeffs { b0: number; b1: number; b2: number; a1: number; a2: number }

/** RBJ notch (band-reject) coefficients, a0 normalized to 1. */
function notchCoeffs(freqHz: number, q: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * clamp(freqHz, 10, sampleRate * 0.49)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0, b1: (-2 * cos) / a0, b2: 1 / a0,
    a1: (-2 * cos) / a0, a2: (1 - alpha) / a0,
  };
}

/** RBJ low-pass coefficients (Q = 1/sqrt(2), Butterworth), a0 = 1. */
function lowpassCoeffs(freqHz: number, sampleRate: number): BiquadCoeffs {
  const w0 = (2 * Math.PI * clamp(freqHz, 100, sampleRate * 0.49)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  return {
    b0: ((1 - cos) / 2) / a0, b1: (1 - cos) / a0, b2: ((1 - cos) / 2) / a0,
    a1: (-2 * cos) / a0, a2: (1 - alpha) / a0,
  };
}

function runBiquadMix(
  samples: Float32Array, frames: number, channels: number,
  coeffs: BiquadCoeffs, mix: number,
): Float32Array {
  const out = new Float32Array(samples.length);
  const state = new Float64Array(channels * 4); // x1 x2 y1 y2 per channel
  for (let i = 0; i < frames; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const idx = i * channels + ch;
      const x = samples[idx]!;
      const s = ch * 4;
      const y = coeffs.b0 * x + coeffs.b1 * state[s]! + coeffs.b2 * state[s + 1]!
        - coeffs.a1 * state[s + 2]! - coeffs.a2 * state[s + 3]!;
      state[s + 1] = state[s]!; state[s] = x;
      state[s + 3] = state[s + 2]!; state[s + 2] = y;
      out[idx] = (1 - mix) * x + mix * y;
    }
  }
  return out;
}

/**
 * Mains-hum removal: narrow RBJ notches at humHz and its 2nd/3rd
 * harmonics (amount scaled 1 / 0.7 / 0.5), Q ≈ 10 so neighbouring
 * speech fundamentals survive. `amount` is the dry/wet mix of each
 * notch: at amount 1 a steady tone exactly on humHz is removed almost
 * completely after ~100 ms of settling; if the real hum drifts a few Hz
 * off humHz the reduction is shallower (set humHz to the measured
 * mains frequency). Very low voices with energy exactly at 50/60 Hz
 * will lose that component — that is the unavoidable trade of a notch.
 */
export function applyHumNotch(
  samples: Float32Array, sampleRate: number, channels: number,
  humHz: number, humAmount: number,
): Float32Array {
  const frames = checkPcm(samples, sampleRate, channels);
  const amount = clamp(reqFinite(humAmount, 'مقدار الطنين'), 0, 1);
  const base = clamp(reqFinite(humHz, 'تردد الطنين'), 40, 70);
  if (amount < 0.005 || frames === 0) return new Float32Array(samples);
  let current: Float32Array = new Float32Array(samples);
  const harmonics: [number, number, number][] = [
    [base, amount, 10], [base * 2, amount * 0.7, 14], [base * 3, amount * 0.5, 18],
  ];
  for (const [freq, mix, q] of harmonics) {
    current = runBiquadMix(current, frames, channels, notchCoeffs(freq, q, sampleRate), mix);
  }
  return current;
}

/**
 * Dynamic de-esser: splits off the high band (one-pole high-pass at
 * ~4.5 kHz), follows its envelope (1 ms attack / 60 ms release, linked
 * across channels so the stereo image does not wander), and subtracts a
 * smoothed fraction of the high band only while sibilance is loud
 * (envelope above ≈ -30 dBFS, full effect by ≈ -12 dBFS). Low/mid
 * speech is untouched; steady bright content (cymbals, hiss) above the
 * threshold will also be pulled down — keep amount ≤ ~0.6 for music.
 */
export function applyDeesser(
  samples: Float32Array, sampleRate: number, channels: number, amountIn: number,
): Float32Array {
  const frames = checkPcm(samples, sampleRate, channels);
  const amount = clamp(reqFinite(amountIn, 'إزالة الصفير'), 0, 1);
  const out = new Float32Array(samples);
  if (amount < 0.005 || frames === 0) return out;
  // 4th-order Butterworth low-pass (two cascaded RBJ biquads) so the
  // high band really contains the sibilance and almost no voice body.
  const lp = lowpassCoeffs(4500, sampleRate);
  const attack = 1 - Math.exp(-1 / (0.001 * sampleRate));
  const release = 1 - Math.exp(-1 / (0.06 * sampleRate));
  const gainAttack = 1 - Math.exp(-1 / (0.002 * sampleRate));
  const gainRelease = 1 - Math.exp(-1 / (0.08 * sampleRate));
  const threshLin = 10 ** (-30 / 20);
  const fullLin = 10 ** (-12 / 20);
  const lpState = new Float64Array(channels * 8); // 2 stages x (x1 x2 y1 y2)
  const hf = new Float64Array(channels);
  let env = 0;
  let reduction = 0;
  for (let i = 0; i < frames; i++) {
    let peak = 0;
    for (let ch = 0; ch < channels; ch++) {
      const x = samples[i * channels + ch]!;
      let v = x;
      for (let stage = 0; stage < 2; stage++) {
        const o = ch * 8 + stage * 4;
        const y = lp.b0 * v + lp.b1 * lpState[o]! + lp.b2 * lpState[o + 1]!
          - lp.a1 * lpState[o + 2]! - lp.a2 * lpState[o + 3]!;
        lpState[o + 1] = lpState[o]!; lpState[o] = v;
        lpState[o + 3] = lpState[o + 2]!; lpState[o + 2] = y;
        v = y;
      }
      hf[ch] = x - v;
      peak = Math.max(peak, Math.abs(hf[ch]!));
    }
    env += (peak - env) * (peak > env ? attack : release);
    const target = amount * 0.9 * clamp(
      (env - threshLin) / (fullLin - threshLin), 0, 1,
    );
    reduction += (target - reduction)
      * (target > reduction ? gainAttack : gainRelease);
    if (reduction > 0.0005) {
      for (let ch = 0; ch < channels; ch++) {
        const idx = i * channels + ch;
        out[idx] = samples[idx]! - reduction * hf[ch]!;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------- DSP: denoise

/** Iterative radix-2 FFT (in place). `invert` applies conjugate scaling. */
function fft(re: Float64Array, im: Float64Array, invert: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]!; re[i] = re[j]!; re[j] = tr;
      const ti = im[i]!; im[i] = im[j]!; im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((invert ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]!;
        const ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * cwr - im[i + k + len / 2]! * cwi;
        const vi = re[i + k + len / 2]! * cwi + im[i + k + len / 2]! * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nextWr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nextWr;
      }
    }
  }
  if (invert) {
    for (let i = 0; i < n; i++) { re[i] = re[i]! / n; im[i] = im[i]! / n; }
  }
}

/**
 * Spectral-gate denoise of one segment (interleaved). Noise magnitude
 * per frequency bin is estimated from the quietest 15% of frames in the
 * segment (speech pauses), gains follow a soft spectral-subtraction
 * curve with a floor, smoothed over time and neighbouring bins to avoid
 * musical noise, and one gain set is shared by all channels.
 */
function denoiseSegment(
  samples: Float32Array, frames: number, channels: number, amount: number,
): Float32Array {
  const fftSize = 1024;
  const hop = 256;
  const bins = fftSize / 2 + 1;
  const pad = fftSize;
  const paddedFrames = frames + pad * 2;
  const frameCount = Math.max(1, Math.ceil((paddedFrames - fftSize) / hop) + 1);
  const window = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / fftSize);
  }
  // Half-spectra per channel: [frame][bin] complex in re/im arrays.
  const specRe: Float32Array[] = [];
  const specIm: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) {
    specRe.push(new Float32Array(frameCount * bins));
    specIm.push(new Float32Array(frameCount * bins));
  }
  const frameEnergy = new Float64Array(frameCount);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let f = 0; f < frameCount; f++) {
    const start = f * hop - pad;
    for (let ch = 0; ch < channels; ch++) {
      for (let i = 0; i < fftSize; i++) {
        const src = start + i;
        const v = src >= 0 && src < frames ? samples[src * channels + ch]! : 0;
        re[i] = v * window[i]!;
        im[i] = 0;
      }
      fft(re, im, false);
      for (let b = 0; b < bins; b++) {
        specRe[ch]![f * bins + b] = re[b]!;
        specIm[ch]![f * bins + b] = im[b]!;
      }
    }
    let e = 0;
    for (let b = 0; b < bins; b++) {
      let mag2 = 0;
      for (let ch = 0; ch < channels; ch++) {
        const sr2 = specRe[ch]![f * bins + b]!; const si2 = specIm[ch]![f * bins + b]!;
        mag2 += sr2 * sr2 + si2 * si2;
      }
      e += mag2;
    }
    frameEnergy[f] = e;
  }
  // Noise estimate from the quietest frames (at least 3, at most 15%).
  const order = [...frameEnergy.keys()].sort((a, b) => frameEnergy[a]! - frameEnergy[b]!);
  const quietCount = clamp(Math.round(frameCount * 0.15), Math.min(3, frameCount), frameCount);
  const noiseMag = new Float64Array(bins);
  for (let qi = 0; qi < quietCount; qi++) {
    const f = order[qi]!;
    for (let b = 0; b < bins; b++) {
      let mag2 = 0;
      for (let ch = 0; ch < channels; ch++) {
        const sr2 = specRe[ch]![f * bins + b]!; const si2 = specIm[ch]![f * bins + b]!;
        mag2 += sr2 * sr2 + si2 * si2;
      }
      noiseMag[b] = noiseMag[b]! + Math.sqrt(mag2 / channels);
    }
  }
  for (let b = 0; b < bins; b++) noiseMag[b] = (noiseMag[b]! / quietCount) * 1.15;

  // Gains: soft spectral subtraction with floor, smoothed in time/freq.
  const floor = Math.max(0.03, (1 - amount) ** 1.5);
  const over = 0.8 + 1.1 * amount;
  const gains = new Float32Array(frameCount * bins);
  const prevGain = new Float64Array(bins).fill(1);
  for (let f = 0; f < frameCount; f++) {
    for (let b = 0; b < bins; b++) {
      let mag2 = 0;
      for (let ch = 0; ch < channels; ch++) {
        const sr2 = specRe[ch]![f * bins + b]!; const si2 = specIm[ch]![f * bins + b]!;
        mag2 += sr2 * sr2 + si2 * si2;
      }
      const mag = Math.sqrt(mag2 / channels);
      const ratio = mag > 1e-12 ? (over * noiseMag[b]!) / mag : 1;
      let g = Math.sqrt(Math.max(floor * floor, 1 - ratio * ratio));
      // Temporal smoothing: fall fast, recover slowly (less pumping).
      const prev = prevGain[b]!;
      g = g < prev ? prev + (g - prev) * 0.7 : prev + (g - prev) * 0.25;
      prevGain[b] = g;
      gains[f * bins + b] = g;
    }
    // 3-bin frequency smoothing against musical noise.
    let left = gains[f * bins]!;
    for (let b = 1; b < bins - 1; b++) {
      const mid = gains[f * bins + b]!;
      const right = gains[f * bins + b + 1]!;
      gains[f * bins + b] = (left + 2 * mid + right) / 4;
      left = mid;
    }
  }

  // Overlap-add reconstruction with window-envelope normalization.
  const out = new Float32Array(frames * channels);
  const envelope = new Float64Array(frames);
  for (let f = 0; f < frameCount; f++) {
    const start = f * hop - pad;
    for (let ch = 0; ch < channels; ch++) {
      for (let b = 0; b < bins; b++) {
        const g = gains[f * bins + b]!;
        re[b] = specRe[ch]![f * bins + b]! * g;
        im[b] = specIm[ch]![f * bins + b]! * g;
      }
      for (let b = bins; b < fftSize; b++) {
        re[b] = re[fftSize - b]!;
        im[b] = -im[fftSize - b]!;
      }
      fft(re, im, true);
      for (let i = 0; i < fftSize; i++) {
        const dst = start + i;
        if (dst >= 0 && dst < frames) {
          out[dst * channels + ch] = out[dst * channels + ch]! + re[i]! * window[i]!;
          if (ch === 0) envelope[dst] = envelope[dst]! + window[i]! * window[i]!;
        }
      }
    }
  }
  for (let i = 0; i < frames; i++) {
    const env = envelope[i]!;
    if (env > 1e-6) {
      for (let ch = 0; ch < channels; ch++) {
        out[i * channels + ch] = out[i * channels + ch]! / env;
      }
    }
  }
  return out;
}

/**
 * Stationary-noise reduction (fan, hiss, room tone) via spectral
 * gating, processed in ~2 s chunks with context so memory stays bounded
 * on long clips and the noise estimate adapts locally. Works best when
 * the clip contains brief pauses (normal speech); a continuous steady
 * tone with no pauses can be mistaken for noise and pulled down, and
 * non-stationary noise (traffic, keyboard) is only partly reduced.
 * Amount 0.45 (the clean-voice preset) is deliberately gentle.
 */
export function applyDenoise(
  samples: Float32Array, sampleRate: number, channels: number, amountIn: number,
): Float32Array {
  const frames = checkPcm(samples, sampleRate, channels);
  const amount = clamp(reqFinite(amountIn, 'تنقية الضوضاء'), 0, 1);
  if (amount < 0.005 || frames === 0) return new Float32Array(samples);
  const out = new Float32Array(samples.length);
  const coreFrames = Math.max(4096, Math.round(sampleRate * 2));
  const context = 1024;
  for (let start = 0; start < frames; start += coreFrames) {
    const end = Math.min(frames, start + coreFrames);
    const segStart = Math.max(0, start - context);
    const segEnd = Math.min(frames, end + context);
    const segment = samples.subarray(segStart * channels, segEnd * channels);
    const cleaned = denoiseSegment(
      new Float32Array(segment), segEnd - segStart, channels, amount,
    );
    const offset = (start - segStart) * channels;
    out.set(cleaned.subarray(offset, offset + (end - start) * channels), start * channels);
  }
  return out;
}

// ------------------------------------------------------------ DSP: pitch

/** Linear-interpolation resample by `ratio` (>1 = shorter/higher). */
function resampleLinear(
  samples: Float32Array, frames: number, channels: number, ratio: number,
): Float32Array {
  const outFrames = Math.max(1, Math.round(frames / ratio));
  const out = new Float32Array(outFrames * channels);
  for (let i = 0; i < outFrames; i++) {
    const pos = i * ratio;
    const i0 = Math.min(frames - 1, Math.floor(pos));
    const i1 = Math.min(frames - 1, i0 + 1);
    const frac = pos - Math.floor(pos);
    for (let ch = 0; ch < channels; ch++) {
      const a = samples[i0 * channels + ch]!;
      const b = samples[i1 * channels + ch]!;
      out[i * channels + ch] = a + (b - a) * frac;
    }
  }
  return out;
}

/**
 * WSOLA-lite time stretch by `factor` (>1 = longer, pitch unchanged):
 * Hann grains with a correlation search (coarse + refine, mono mix,
 * same offset for all channels) so grains join in phase. Good quality
 * for the ±0.5..2x range pitch compensation needs; extreme factors get
 * the usual WSOLA doubling/phasiness.
 */
function timeStretchWsola(
  samples: Float32Array, frames: number, channels: number,
  sampleRate: number, factor: number,
): Float32Array {
  if (frames === 0 || Math.abs(factor - 1) < 0.001) return new Float32Array(samples);
  let grain = 256;
  while (grain < sampleRate * 0.021 && grain < 2048) grain <<= 1;
  grain = Math.min(grain, Math.max(64, frames));
  const synthHop = Math.max(16, Math.floor(grain / 4));
  const overlap = grain - synthHop;
  const search = Math.floor(grain / 4);
  const outFrames = Math.max(1, Math.round(frames * factor));
  const out = new Float32Array(outFrames * channels);
  const envelope = new Float64Array(outFrames);
  const window = new Float64Array(grain);
  for (let i = 0; i < grain; i++) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / grain);
  }
  const monoMix = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let v = 0;
    for (let ch = 0; ch < channels; ch++) v += samples[i * channels + ch]!;
    monoMix[i] = v / channels;
  }
  let prevAnalysis = -1;
  for (let y = 0; y < outFrames; y += synthHop) {
    let x = Math.round(y / factor);
    if (prevAnalysis >= 0 && overlap > 0) {
      // Natural continuation of the previous grain starts here; find the
      // candidate near nominal x whose head best matches it.
      const refStart = prevAnalysis + synthHop;
      const corrLen = Math.min(overlap, 512);
      const score = (cand: number): number => {
        let dot = 0;
        let eRef = 0;
        let eCand = 0;
        for (let i = 0; i < corrLen; i += 2) {
          const r = refStart + i < frames ? monoMix[refStart + i]! : 0;
          const c = cand + i >= 0 && cand + i < frames ? monoMix[cand + i]! : 0;
          dot += r * c; eRef += r * r; eCand += c * c;
        }
        return dot / Math.sqrt(Math.max(1e-12, eRef * eCand));
      };
      let best = x;
      let bestScore = -Infinity;
      for (let off = -search; off <= search; off += 4) {
        const s = score(x + off);
        if (s > bestScore) { bestScore = s; best = x + off; }
      }
      for (let off = -3; off <= 3; off++) {
        const s = score(best + off);
        if (s > bestScore) { bestScore = s; best += off; }
      }
      x = best;
    }
    prevAnalysis = x;
    for (let i = 0; i < grain; i++) {
      const dst = y + i;
      if (dst >= outFrames) break;
      const src = x + i;
      const w = window[i]!;
      envelope[dst] = envelope[dst]! + w;
      if (src >= 0 && src < frames) {
        for (let ch = 0; ch < channels; ch++) {
          out[dst * channels + ch] = out[dst * channels + ch]!
            + samples[src * channels + ch]! * w;
        }
      }
    }
  }
  for (let i = 0; i < outFrames; i++) {
    const env = envelope[i]!;
    if (env > 1e-6) {
      for (let ch = 0; ch < channels; ch++) {
        out[i * channels + ch] = out[i * channels + ch]! / env;
      }
    }
  }
  return out;
}

/**
 * Pitch shift by semitones via linear-interpolation resampling.
 * With `preserveDuration` (default) a WSOLA stretch compensates the
 * length change so the clip stays in sync — the same recipe the ffmpeg
 * builder uses (asetrate + aresample + atempo). Without it the duration
 * scales by 2^(-semitones/12) (tape-style). Formants move with pitch
 * (chipmunk/deep-voice character); ±12 is allowed but artifacts grow
 * beyond about ±7 semitones. Linear interpolation slightly dulls very
 * high frequencies when pitching down.
 */
export function applyPitchShift(
  samples: Float32Array, sampleRate: number, channels: number,
  semitones: number, preserveDuration = true,
): Float32Array {
  const frames = checkPcm(samples, sampleRate, channels);
  const semi = clamp(reqFinite(semitones, 'طبقة الصوت'), -12, 12);
  if (Math.abs(semi) < 0.01 || frames === 0) return new Float32Array(samples);
  const ratio = 2 ** (semi / 12);
  const shifted = resampleLinear(samples, frames, channels, ratio);
  if (!preserveDuration) return shifted;
  const stretched = timeStretchWsola(
    shifted, Math.floor(shifted.length / channels), channels, sampleRate, ratio,
  );
  // Trim/pad to the exact original length so sync is sample-exact.
  const out = new Float32Array(frames * channels);
  out.set(stretched.subarray(0, Math.min(stretched.length, out.length)));
  return out;
}

/**
 * Full preview chain in export order:
 * reverse -> hum notch -> denoise -> de-ess -> pitch -> echo.
 * Only active effects run, so an all-off settings object is a cheap
 * copy. Pitch preserves duration; echo tail is truncated at the buffer
 * end (see echoTailSec).
 */
export function applyAudioFx(
  samples: Float32Array, sampleRate: number, channels: number,
  fxIn: Partial<AudioFxSettings>,
): Float32Array {
  checkPcm(samples, sampleRate, channels);
  const fx = normalizeAudioFx(fxIn);
  let current: Float32Array = new Float32Array(samples);
  if (fx.reverse) current = reverseSamples(current, channels);
  if (fx.humAmount >= 0.005) {
    current = applyHumNotch(current, sampleRate, channels, fx.humHz, fx.humAmount);
  }
  if (fx.denoise >= 0.005) {
    current = applyDenoise(current, sampleRate, channels, fx.denoise);
  }
  if (fx.deess >= 0.005) {
    current = applyDeesser(current, sampleRate, channels, fx.deess);
  }
  if (Math.abs(fx.pitchSemitones) >= 0.01) {
    current = applyPitchShift(current, sampleRate, channels, fx.pitchSemitones, true);
  }
  if (fx.echoMix >= 0.005) {
    current = applyEcho(current, sampleRate, channels, fx.echoMix, fx.echoDelayMs);
  }
  return current;
}

// ===========================================================================
// 3) Voice activity detection + speech ducking envelope
// ===========================================================================

export interface SpeechRegion {
  startSec: number;
  endSec: number;
  /** Loudest frame RMS inside the region, dBFS. */
  peakDb: number;
  /** Mean frame RMS inside the region, dBFS. */
  meanDb: number;
}

export interface VadOptions {
  /** Analysis frame length (default 20 ms). */
  frameMs?: number;
  /**
   * Sensitivity 0..1 (default 0.5): higher lowers the adaptive
   * threshold toward the noise floor (catches quiet speech, more false
   * positives on music/noise).
   */
  sensitivity?: number;
  /** Keep a region open this long after speech drops (default 250 ms). */
  hangoverMs?: number;
  /** Merge regions separated by less than this gap (default 350 ms). */
  minGapMs?: number;
  /** Drop regions shorter than this after merging (default 120 ms). */
  minSpeechMs?: number;
  /** Extend region starts backwards by this much (default 80 ms). */
  preRollMs?: number;
}

const VAD_FLOOR_DB = -90;

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return VAD_FLOOR_DB;
  const idx = clamp(Math.floor(q * sorted.length), 0, sorted.length - 1);
  return sorted[idx]!;
}

/**
 * Speech regions from per-frame RMS levels (dBFS, one value per
 * `frameSec`). Adaptive threshold: noise floor = 10th percentile of
 * frame levels; entry threshold = floor + margin (margin 18 dB at
 * sensitivity 0 down to 6 dB at 1), capped so continuous loud speech
 * with no pauses is still detected, and never below -55 dBFS so digital
 * silence/noise-only material yields no regions. Hysteresis (exit 6 dB
 * below entry) plus hangover/min-gap merging keep words together.
 *
 * Honest limit: this is energy VAD, not a speech model — loud music,
 * applause or a slammed door also count as "speech". It is meant for
 * ducking music under a voice track, where that failure mode is mild.
 */
export function detectSpeechFromFrameDb(
  frameDb: readonly number[], frameSec: number, options: VadOptions = {},
): SpeechRegion[] {
  reqFinite(frameSec, 'مدة إطار VAD');
  if (frameSec <= 0 || frameSec > 1) throw new Error('مدة إطار VAD يجب أن تكون بين 0 و1 ثانية');
  if (frameDb.length === 0) return [];
  const sensitivity = clamp(reqFinite(options.sensitivity ?? 0.5, 'حساسية VAD'), 0, 1);
  const hangoverFrames = Math.max(0, Math.round((options.hangoverMs ?? 250) / 1000 / frameSec));
  const minGapFrames = Math.max(0, Math.round((options.minGapMs ?? 350) / 1000 / frameSec));
  const minSpeechFrames = Math.max(1, Math.round((options.minSpeechMs ?? 120) / 1000 / frameSec));
  const preRollFrames = Math.max(0, Math.round((options.preRollMs ?? 80) / 1000 / frameSec));

  const levels = frameDb.map((v) => (Number.isFinite(v) ? Math.max(v, VAD_FLOOR_DB) : VAD_FLOOR_DB));
  const sorted = [...levels].sort((a, b) => a - b);
  const noiseFloor = percentile(sorted, 0.1);
  const loudRef = percentile(sorted, 0.9);
  const margin = 18 - 12 * sensitivity;
  let threshold = Math.max(-55, noiseFloor + margin);
  // Continuous speech: floor estimate sits inside speech; keep the
  // threshold below the loud reference so regions still form.
  threshold = Math.min(threshold, loudRef - 3);
  if (loudRef < -55) return []; // nothing but silence / faint noise
  const exitThreshold = threshold - 6;

  interface RawRegion { start: number; end: number }
  const raw: RawRegion[] = [];
  let inSpeech = false;
  let start = 0;
  let belowCount = 0;
  for (let i = 0; i < levels.length; i++) {
    if (!inSpeech) {
      if (levels[i]! >= threshold) { inSpeech = true; start = i; belowCount = 0; }
    } else if (levels[i]! >= exitThreshold) {
      belowCount = 0;
    } else {
      belowCount++;
      if (belowCount > hangoverFrames) {
        raw.push({ start, end: i - belowCount + 1 });
        inSpeech = false;
        belowCount = 0;
      }
    }
  }
  if (inSpeech) raw.push({ start, end: levels.length });

  // Merge close regions, expand pre-roll, drop too-short ones.
  const merged: RawRegion[] = [];
  for (const r of raw) {
    const prev = merged[merged.length - 1];
    if (prev && r.start - prev.end <= minGapFrames) prev.end = r.end;
    else merged.push({ ...r });
  }
  const regions: SpeechRegion[] = [];
  for (const r of merged) {
    const startFrame = Math.max(0, r.start - preRollFrames);
    if (r.end - startFrame < minSpeechFrames) continue;
    let peak = VAD_FLOOR_DB;
    let sum = 0;
    for (let i = startFrame; i < r.end; i++) {
      peak = Math.max(peak, levels[i]!);
      sum += levels[i]!;
    }
    regions.push({
      startSec: startFrame * frameSec,
      endSec: Math.min(levels.length * frameSec, r.end * frameSec),
      peakDb: peak,
      meanDb: sum / Math.max(1, r.end - startFrame),
    });
  }
  return regions;
}

/** Speech regions directly from interleaved PCM (frame RMS, all channels). */
export function detectSpeechRegions(
  samples: Float32Array, sampleRate: number, channels: number,
  options: VadOptions = {},
): SpeechRegion[] {
  const frames = checkPcm(samples, sampleRate, channels);
  const frameMs = clamp(reqFinite(options.frameMs ?? 20, 'إطار VAD'), 5, 100);
  const frameFrames = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const frameDb: number[] = [];
  for (let start = 0; start < frames; start += frameFrames) {
    const end = Math.min(frames, start + frameFrames);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const v = samples[i * channels + ch]!;
        sumSq += v * v;
      }
    }
    const meanSq = sumSq / ((end - start) * channels);
    frameDb.push(meanSq > 0 ? Math.max(VAD_FLOOR_DB, 10 * Math.log10(meanSq)) : VAD_FLOOR_DB);
  }
  return detectSpeechFromFrameDb(frameDb, frameFrames / sampleRate, options);
}

export interface SpeechDuckOptions {
  /** Duck depth in dB (default 9, clamped 0..24). */
  amountDb?: number;
  /** Time to reach ~95% of the dip (default 120 ms). */
  attackMs?: number;
  /** Time to recover ~95% after speech (default 450 ms). */
  releaseMs?: number;
  /** Start ducking this long before each region (default 120 ms). */
  lookaheadMs?: number;
  /** Envelope point spacing (default 0.05 s). */
  hopSec?: number;
}

export interface DuckPoint { timeSec: number; gainDb: number }

/**
 * Music-ducking gain envelope from VAD speech regions: target gain is
 * -amountDb from `lookaheadMs` before each region until its end, else
 * 0 dB; a one-pole smoother with attack/release defined as ~95% settle
 * times makes the dip land smoothly just as speech starts and recover
 * gently after it. Points cover [0, durationSec] inclusive at hopSec
 * spacing, usable identically for preview gain automation and export
 * (see ffmpegVolumeExpression). Unlike phase-4 duckEnvelopeDb this is
 * driven by detected regions, not a fixed RMS threshold.
 */
export function speechDuckEnvelope(
  regions: readonly SpeechRegion[], durationSec: number,
  options: SpeechDuckOptions = {},
): DuckPoint[] {
  reqFinite(durationSec, 'مدة غلاف الخفض');
  if (durationSec < 0) throw new Error('مدة غلاف الخفض لا يمكن أن تكون سالبة');
  const amount = clamp(reqFinite(options.amountDb ?? 9, 'مقدار الخفض'), 0, 24);
  const attackMs = clamp(reqFinite(options.attackMs ?? 120, 'هجوم الخفض'), 5, 5000);
  const releaseMs = clamp(reqFinite(options.releaseMs ?? 450, 'تحرر الخفض'), 5, 10_000);
  const lookaheadSec = clamp(reqFinite(options.lookaheadMs ?? 120, 'تقدم الخفض'), 0, 2000) / 1000;
  const hopSec = clamp(reqFinite(options.hopSec ?? 0.05, 'خطوة غلاف الخفض'), 0.005, 1);
  const spans = regions
    .filter((r) => Number.isFinite(r.startSec) && Number.isFinite(r.endSec) && r.endSec > r.startSec)
    .map((r) => ({ start: r.startSec - lookaheadSec, end: r.endSec }))
    .sort((a, b) => a.start - b.start);

  const points: DuckPoint[] = [];
  const steps = Math.floor(durationSec / hopSec + 1e-9);
  let gain = 0;
  for (let s = 0; s <= steps; s++) {
    const t = s * hopSec;
    const active = spans.some((sp) => t >= sp.start && t < sp.end);
    const target = active ? -amount : 0;
    if (s === 0) {
      gain = target; // already ducked if speech starts at t=0
    } else {
      const settleMs = target < gain ? attackMs : releaseMs;
      const coeff = 1 - Math.exp(-(3 * hopSec * 1000) / settleMs);
      gain += (target - gain) * coeff;
      if (Math.abs(gain) < 0.001) gain = 0;
    }
    points.push({ timeSec: t, gainDb: gain });
  }
  if (durationSec - steps * hopSec > 1e-9) {
    points.push({ timeSec: durationSec, gainDb: gain });
  }
  return points;
}

/** Interpolated duck gain (dB) at time `tSec` from envelope points. */
export function duckGainDbAt(points: readonly DuckPoint[], tSec: number): number {
  if (points.length === 0) return 0;
  const t = clamp(reqFinite(tSec, 'زمن غلاف الخفض'), points[0]!.timeSec, points[points.length - 1]!.timeSec);
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    if (t >= a.timeSec && t <= b.timeSec) {
      const u = b.timeSec > a.timeSec ? (t - a.timeSec) / (b.timeSec - a.timeSec) : 0;
      return a.gainDb + (b.gainDb - a.gainDb) * u;
    }
  }
  return points[points.length - 1]!.gainDb;
}

/**
 * ffmpeg `volume` filter with a piecewise-linear gain expression from
 * envelope points (numbers only, safe to embed). Points are simplified
 * (changes < 0.15 dB dropped, at most 200 segments) so the expression
 * stays parseable; returns null when the envelope never ducks.
 * Use with `eval=frame` semantics — included in the filter string.
 */
export function ffmpegVolumeExpression(points: readonly DuckPoint[]): string | null {
  const simplified: DuckPoint[] = [];
  for (const p of points) {
    if (!Number.isFinite(p.timeSec) || !Number.isFinite(p.gainDb)) continue;
    const prev = simplified[simplified.length - 1];
    if (!prev || Math.abs(p.gainDb - prev.gainDb) >= 0.15) simplified.push(p);
  }
  if (simplified.length === 0) return null;
  if (simplified.every((p) => Math.abs(p.gainDb) < 0.05)) return null;
  const capped = simplified.slice(0, 200);
  const lin = (db: number): string => fmt(10 ** (clamp(db, -48, 12) / 20));
  // Nested if(lt(t,T), lerp, ...) from last segment backwards.
  let expr = lin(capped[capped.length - 1]!.gainDb);
  for (let i = capped.length - 2; i >= 0; i--) {
    const a = capped[i]!;
    const b = capped[i + 1]!;
    const dt = Math.max(1e-6, b.timeSec - a.timeSec);
    const ga = 10 ** (clamp(a.gainDb, -48, 12) / 20);
    const gb = 10 ** (clamp(b.gainDb, -48, 12) / 20);
    const slope = (gb - ga) / dt;
    expr = `if(lt(t,${fmt(b.timeSec)}),${fmt(ga)}+${fmt(slope)}*(t-${fmt(a.timeSec)}),${expr})`;
  }
  return `volume='${expr}':eval=frame`;
}

// ===========================================================================
// 4) ffmpeg filter builders (export equivalents of the DSP above)
// ===========================================================================

/** Decompose a tempo factor into atempo stages, each within 0.5..2. */
function atempoStages(factor: number): string[] {
  const stages: number[] = [];
  let remaining = factor;
  while (remaining > 2) { stages.push(2); remaining /= 2; }
  while (remaining < 0.5) { stages.push(0.5); remaining /= 0.5; }
  stages.push(remaining);
  return stages.map((f) => `atempo=${fmt(f)}`);
}

/**
 * Pitch shift preserving duration: asetrate scales pitch+tempo,
 * aresample returns to the graph rate, atempo restores duration.
 * Returns [] when the shift is negligible.
 */
export function ffmpegPitchFilters(semitones: number, sampleRate = 48_000): string[] {
  const semi = clamp(reqFinite(semitones, 'طبقة الصوت'), -12, 12);
  const sr = Math.round(clamp(reqFinite(sampleRate, 'معدل العينة'), 8000, 192_000));
  if (Math.abs(semi) < 0.01) return [];
  const ratio = 2 ** (semi / 12);
  return [
    `asetrate=${Math.round(sr * ratio)}`,
    `aresample=${sr}`,
    ...atempoStages(1 / ratio),
  ];
}

/** Echo identical to applyEcho (same taps, same energy compensation). */
export function ffmpegEchoFilter(echoMix: number, echoDelayMs: number): string | null {
  const m = clamp(reqFinite(echoMix, 'مزيج الصدى'), 0, 0.55);
  const delay = Math.round(clamp(reqFinite(echoDelayMs, 'تأخير الصدى'), 40, 1000));
  if (m < 0.005) return null;
  const comp = 1 / Math.sqrt(1 + m * m + m ** 4 + m ** 6);
  // aecho: y = out_gain * (in_gain*x + sum(decay_i * x_delayed_i))
  return `aecho=1:${fmt(comp)}:${delay}|${delay * 2}|${delay * 3}`
    + `:${fmt(m)}|${fmt(m * m)}|${fmt(m ** 3)}`;
}

/**
 * FFT denoise. `nr` is noise reduction in dB mapped from amount
 * (0.45 preset ≈ 11 dB, full amount 24 dB); tn=1 tracks the noise floor
 * over time (speech pauses teach it), gs=3 smooths gains against
 * musical noise. Close equivalent of applyDenoise, not bit-identical.
 */
export function ffmpegDenoiseFilter(amountIn: number): string | null {
  const amount = clamp(reqFinite(amountIn, 'تنقية الضوضاء'), 0, 1);
  if (amount < 0.005) return null;
  const nr = clamp(amount * 24, 0.01, 30);
  return `afftdn=nr=${fmt(nr)}:nf=-50:tn=1:gs=3`;
}

/** De-esser: intensity = amount, max reduction grows with amount. */
export function ffmpegDeesserFilter(amountIn: number): string | null {
  const amount = clamp(reqFinite(amountIn, 'إزالة الصفير'), 0, 1);
  if (amount < 0.005) return null;
  const max = 0.35 + 0.55 * amount;
  return `deesser=i=${fmt(amount)}:m=${fmt(max)}:f=0.55`;
}

/** Hum notches at fundamental + harmonics, mirroring applyHumNotch. */
export function ffmpegHumFilters(humHz: number, humAmount: number): string[] {
  const amount = clamp(reqFinite(humAmount, 'مقدار الطنين'), 0, 1);
  const base = clamp(reqFinite(humHz, 'تردد الطنين'), 40, 70);
  if (amount < 0.005) return [];
  const harmonics: [number, number, number][] = [
    [base, amount, 10], [base * 2, amount * 0.7, 14], [base * 3, amount * 0.5, 18],
  ];
  return harmonics.map(([freq, mix, q]) =>
    `bandreject=frequency=${fmt(freq)}:width_type=q:width=${fmt(q)}:mix=${fmt(mix)}`);
}

/**
 * Reverse. Note: areverse buffers the whole segment in memory — the
 * coordinator must apply it after atrim on a bounded clip segment,
 * never on an unbounded stream.
 */
export function ffmpegReverseFilter(): string {
  return 'areverse';
}

/**
 * Ordered export filter list for a clip's AudioFx, same order as
 * applyAudioFx: reverse -> hum -> denoise -> de-ess -> pitch -> echo.
 * Insert into the per-clip chain in mediaJobs after atempo/aresample
 * (pitch builder assumes the graph sample rate, default 48000).
 */
export function ffmpegAudioFxFilters(
  fxIn: Partial<AudioFxSettings>, sampleRate = 48_000,
): string[] {
  const fx = normalizeAudioFx(fxIn);
  const out: string[] = [];
  if (fx.reverse) out.push(ffmpegReverseFilter());
  out.push(...ffmpegHumFilters(fx.humHz, fx.humAmount));
  const denoise = ffmpegDenoiseFilter(fx.denoise);
  if (denoise) out.push(denoise);
  const deesser = ffmpegDeesserFilter(fx.deess);
  if (deesser) out.push(deesser);
  out.push(...ffmpegPitchFilters(fx.pitchSemitones, sampleRate));
  const echo = ffmpegEchoFilter(fx.echoMix, fx.echoDelayMs);
  if (echo) out.push(echo);
  return out;
}

/** Comma-joined chain for direct insertion, '' when no effect is active. */
export function ffmpegAudioFxChain(
  fxIn: Partial<AudioFxSettings>, sampleRate = 48_000,
): string {
  return ffmpegAudioFxFilters(fxIn, sampleRate).join(',');
}
