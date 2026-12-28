/**
 * Pure keyframe engine for YOUS-PRO Studio 5.0 (phase 5).
 *
 * No I/O, no dependencies, and no function here mutates its inputs: every
 * operation returns fresh keyframe objects (deep-cloned values/handles).
 *
 * Semantics
 * ---------
 * - A track is an array of keyframes. Keyframe frames are integers >= 0;
 *   evaluation frames may be fractional (sub-frame preview / motion blur).
 * - A keyframe's `easing` governs the segment from that keyframe to the
 *   NEXT one: 'hold' keeps the value until the next keyframe frame, where
 *   it jumps; 'linear' interpolates evenly; 'bezier' applies a CSS-style
 *   cubic-bezier(x1, y1, x2, y2) timing function (x handles in [0, 1],
 *   y handles finite, so overshoot/anticipation are allowed). A 'bezier'
 *   keyframe without handles uses DEFAULT_BEZIER_HANDLES (ease-in-out).
 * - Before the first / after the last keyframe the value is held constant.
 * - Values are scalars or fixed-length number arrays (point [x, y],
 *   color [r, g, b] / [r, g, b, a]); arrays interpolate component-wise.
 * - With `{ angular: true }` scalar values are degrees and interpolate
 *   along the shortest circular path (350 -> 10 passes through 0);
 *   interpolated results are normalized to [0, 360).
 * - Position tracks (value [x, y]) may carry spatial handles:
 *   `spatial.out` is the offset of the outgoing control point from this
 *   keyframe's position, `spatial.in` the offset of the incoming control
 *   point. `evaluatePositionTrack` walks the spatial cubic Bezier between
 *   the two positions with the eased temporal progress as its parameter,
 *   so the path shape and the timing are independent (After Effects style).
 * - `splitTrackAtFrame` cuts a track into [left, right] at an integer
 *   frame, inserting an evaluated keyframe at the cut. For linear/hold
 *   segments the cut is exact. For bezier segments the timing curve (and
 *   the spatial curve, when present) is subdivided analytically, which
 *   reproduces the original motion exactly (up to
 *   floating-point error, < 1e-6 for typical value ranges; see tests).
 *   When a subdivided timing handle would fall outside the valid
 *   cubic-bezier domain (extreme handles, or a cut where the eased
 *   progress is ~0 or ~1), extra intermediate keyframes are inserted
 *   recursively so every piece stays valid and exact; only when the
 *   segment is a single frame long and still degenerate are handles
 *   clamped, which is then an approximation.
 * - `velocityAt` returns the derivative per frame (same shape as the
 *   value). At an interior keyframe it is the right-hand derivative
 *   (segment starting there); at the last keyframe, the left-hand one;
 *   outside the keyframed range it is zero. Spatial position tracks get
 *   the true path derivative.
 *
 * Validation is separate from evaluation: `validateTrack` reports every
 * problem (NaN/Infinity, negative or non-integer frames, duplicates,
 * unsorted frames, malformed handles, inconsistent value shapes, bounds).
 * Evaluation/operations throw on individually malformed keyframes but
 * tolerate unsorted input / duplicate frames (sorted, last one wins) so a
 * render loop never depends on editor bookkeeping.
 */

export type EasingType = 'linear' | 'hold' | 'bezier';
export type BezierHandles = [number, number, number, number];
export type Vec2 = [number, number];

export interface SpatialHandles {
  /** Offset of the incoming spatial control point from this position. */
  in: Vec2;
  /** Offset of the outgoing spatial control point from this position. */
  out: Vec2;
}

export type KeyframeValue = number | number[];

export interface Keyframe {
  frame: number;
  value: KeyframeValue;
  easing: EasingType;
  /** Cubic-bezier timing handles [x1, y1, x2, y2]; x in [0,1], y finite. */
  bezier?: BezierHandles;
  /** Spatial (motion-path) handles; only meaningful for [x, y] values. */
  spatial?: SpatialHandles;
}

export type KeyframeTrack = Keyframe[];

export interface EvaluateOptions {
  /** Treat scalar values as degrees; interpolate the shortest way round. */
  angular?: boolean;
}

export interface VelocityOptions extends EvaluateOptions {
  /** Shape reference used when the track is empty. */
  fallback?: KeyframeValue;
}

export interface ValidateOptions {
  maxFrame?: number;
  maxKeyframes?: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export const MAX_KEYFRAME_FRAME = 100_000_000;
export const MAX_KEYFRAMES_PER_TRACK = 100_000;
export const MAX_ABS_KEYFRAME_VALUE = 1e12;
export const MAX_ABS_SPATIAL_HANDLE = 1e12;
export const MAX_ABS_BEZIER_Y = 1e6;
/** Ease-in-out, used when easing is 'bezier' but no handles are stored. */
export const DEFAULT_BEZIER_HANDLES: Readonly<BezierHandles> = Object.freeze(
  [0.42, 0, 0.58, 1] as BezierHandles,
);

const EASINGS: readonly EasingType[] = ['linear', 'hold', 'bezier'];
const MAX_SPLIT_DEPTH = 64;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

export function cloneValue<T extends KeyframeValue>(value: T): T {
  return (Array.isArray(value) ? [...value] : value) as T;
}

export function cloneKeyframe(keyframe: Keyframe): Keyframe {
  const copy: Keyframe = { ...keyframe, value: cloneValue(keyframe.value) };
  if (keyframe.bezier) copy.bezier = [...keyframe.bezier] as BezierHandles;
  if (keyframe.spatial) {
    copy.spatial = {
      in: [...keyframe.spatial.in] as Vec2,
      out: [...keyframe.spatial.out] as Vec2,
    };
  }
  return copy;
}

/** Deep clone preserving order (and any duplicates). */
export function cloneTrack(track: readonly Keyframe[]): KeyframeTrack {
  return track.map(cloneKeyframe);
}

const valueShape = (value: KeyframeValue): number =>
  Array.isArray(value) ? value.length : 0; // 0 = scalar

const zeroLike = (value: KeyframeValue): KeyframeValue =>
  Array.isArray(value) ? value.map(() => 0) : 0;

function assertEvaluationFrame(frame: number): void {
  if (!isFiniteNumber(frame)) {
    throw new TypeError(`frame must be a finite number, got ${String(frame)}`);
  }
}

function assertKeyframeFrame(frame: number, label = 'frame'): void {
  if (!Number.isInteger(frame) || frame < 0 || frame > MAX_KEYFRAME_FRAME) {
    throw new RangeError(
      `${label} must be an integer in [0, ${MAX_KEYFRAME_FRAME}], got ${String(frame)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function checkTuple(
  v: unknown,
  length: number,
  label: string,
  errors: string[],
): v is number[] {
  if (!Array.isArray(v) || v.length !== length) {
    errors.push(`${label} must be an array of ${length} numbers`);
    return false;
  }
  for (let i = 0; i < length; i += 1) {
    if (!isFiniteNumber(v[i])) errors.push(`${label}[${i}] must be a finite number`);
  }
  return true;
}

/** Validate one keyframe (runtime-shaped input); returns error strings. */
export function validateKeyframe(keyframe: unknown, label = 'keyframe'): string[] {
  const errors: string[] = [];
  if (typeof keyframe !== 'object' || keyframe === null || Array.isArray(keyframe)) {
    return [`${label} must be an object`];
  }
  const kf = keyframe as Partial<Keyframe>;

  if (!Number.isInteger(kf.frame) || (kf.frame as number) < 0) {
    errors.push(`${label}.frame must be an integer >= 0`);
  } else if ((kf.frame as number) > MAX_KEYFRAME_FRAME) {
    errors.push(`${label}.frame exceeds maximum ${MAX_KEYFRAME_FRAME}`);
  }

  if (typeof kf.value === 'number') {
    if (!Number.isFinite(kf.value)) errors.push(`${label}.value must be finite`);
    else if (Math.abs(kf.value) > MAX_ABS_KEYFRAME_VALUE) {
      errors.push(`${label}.value exceeds maximum magnitude ${MAX_ABS_KEYFRAME_VALUE}`);
    }
  } else if (Array.isArray(kf.value)) {
    if (kf.value.length < 1 || kf.value.length > 8) {
      errors.push(`${label}.value array length must be in [1, 8]`);
    }
    kf.value.forEach((component, i) => {
      if (!isFiniteNumber(component)) {
        errors.push(`${label}.value[${i}] must be a finite number`);
      } else if (Math.abs(component) > MAX_ABS_KEYFRAME_VALUE) {
        errors.push(`${label}.value[${i}] exceeds maximum magnitude`);
      }
    });
  } else {
    errors.push(`${label}.value must be a number or an array of numbers`);
  }

  if (!EASINGS.includes(kf.easing as EasingType)) {
    errors.push(`${label}.easing must be 'linear', 'hold' or 'bezier'`);
  }

  if (kf.bezier !== undefined) {
    if (checkTuple(kf.bezier, 4, `${label}.bezier`, errors)) {
      const [x1, y1, x2, y2] = kf.bezier as BezierHandles;
      if (isFiniteNumber(x1) && (x1 < 0 || x1 > 1)) {
        errors.push(`${label}.bezier x1 must be in [0, 1]`);
      }
      if (isFiniteNumber(x2) && (x2 < 0 || x2 > 1)) {
        errors.push(`${label}.bezier x2 must be in [0, 1]`);
      }
      if (isFiniteNumber(y1) && Math.abs(y1) > MAX_ABS_BEZIER_Y) {
        errors.push(`${label}.bezier y1 exceeds maximum magnitude ${MAX_ABS_BEZIER_Y}`);
      }
      if (isFiniteNumber(y2) && Math.abs(y2) > MAX_ABS_BEZIER_Y) {
        errors.push(`${label}.bezier y2 exceeds maximum magnitude ${MAX_ABS_BEZIER_Y}`);
      }
    }
  }

  if (kf.spatial !== undefined) {
    if (!Array.isArray(kf.value) || kf.value.length !== 2) {
      errors.push(`${label}.spatial is only valid for [x, y] position values`);
    }
    if (typeof kf.spatial !== 'object' || kf.spatial === null) {
      errors.push(`${label}.spatial must be an object with in/out handles`);
    } else {
      for (const side of ['in', 'out'] as const) {
        const handle = (kf.spatial as SpatialHandles)[side];
        if (checkTuple(handle, 2, `${label}.spatial.${side}`, errors)) {
          handle.forEach((component, i) => {
            if (isFiniteNumber(component) && Math.abs(component) > MAX_ABS_SPATIAL_HANDLE) {
              errors.push(`${label}.spatial.${side}[${i}] exceeds maximum magnitude`);
            }
          });
        }
      }
    }
  }

  return errors;
}

/**
 * Validate a whole track: every keyframe plus ordering (strictly
 * increasing frames, no duplicates), consistent value shapes and bounds.
 */
export function validateTrack(
  track: unknown,
  options: ValidateOptions = {},
): ValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(track)) {
    return { valid: false, errors: ['track must be an array of keyframes'] };
  }
  const maxKeyframes = options.maxKeyframes ?? MAX_KEYFRAMES_PER_TRACK;
  if (track.length > maxKeyframes) {
    errors.push(`track has ${track.length} keyframes, maximum is ${maxKeyframes}`);
  }
  const maxFrame = options.maxFrame ?? MAX_KEYFRAME_FRAME;

  let shape: number | undefined;
  let previousFrame: number | undefined;
  track.forEach((keyframe, i) => {
    errors.push(...validateKeyframe(keyframe, `keyframes[${i}]`));
    const kf = keyframe as Partial<Keyframe> | null;
    if (!kf || typeof kf !== 'object') return;
    if (isFiniteNumber(kf.frame)) {
      if (kf.frame > maxFrame) {
        errors.push(`keyframes[${i}].frame exceeds maximum ${maxFrame}`);
      }
      if (previousFrame !== undefined) {
        if (kf.frame === previousFrame) {
          errors.push(`keyframes[${i}].frame ${kf.frame} duplicates the previous keyframe`);
        } else if (kf.frame < previousFrame) {
          errors.push(`keyframes[${i}].frame ${kf.frame} is out of order (previous ${previousFrame})`);
        }
      }
      previousFrame = kf.frame;
    }
    if (typeof kf.value === 'number' || Array.isArray(kf.value)) {
      const s = valueShape(kf.value as KeyframeValue);
      if (shape === undefined) shape = s;
      else if (s !== shape) {
        errors.push(`keyframes[${i}].value shape does not match earlier keyframes`);
      }
    }
  });

  return { valid: errors.length === 0, errors };
}

export function isValidTrack(track: unknown): track is KeyframeTrack {
  return validateTrack(track).valid;
}

/**
 * Throw if any keyframe is individually malformed or shapes disagree.
 * Ordering/duplicates are tolerated here (normalizeTrack fixes them).
 */
function assertEvaluable(track: readonly Keyframe[]): void {
  const errors: string[] = [];
  let shape: number | undefined;
  track.forEach((keyframe, i) => {
    errors.push(...validateKeyframe(keyframe, `keyframes[${i}]`));
    if (keyframe && (typeof keyframe.value === 'number' || Array.isArray(keyframe.value))) {
      const s = valueShape(keyframe.value);
      if (shape === undefined) shape = s;
      else if (s !== shape) errors.push(`keyframes[${i}].value shape mismatch`);
    }
  });
  if (errors.length > 0) throw new TypeError(`invalid keyframe track: ${errors.join('; ')}`);
}

function assertFallbackShape(
  track: readonly Keyframe[],
  fallback: KeyframeValue,
): void {
  const fallbackErrors: string[] = [];
  if (typeof fallback === 'number') {
    if (!Number.isFinite(fallback)) fallbackErrors.push('fallback must be finite');
  } else if (Array.isArray(fallback)) {
    fallback.forEach((c, i) => {
      if (!isFiniteNumber(c)) fallbackErrors.push(`fallback[${i}] must be finite`);
    });
  } else {
    fallbackErrors.push('fallback must be a number or an array of numbers');
  }
  if (fallbackErrors.length > 0) throw new TypeError(fallbackErrors.join('; '));
  if (track.length > 0 && valueShape(fallback) !== valueShape(track[0]!.value)) {
    throw new TypeError('fallback shape does not match track value shape');
  }
}

/**
 * Sorted deep clone with duplicate frames removed (the last keyframe at a
 * frame wins). Throws on malformed keyframes.
 */
export function normalizeTrack(track: readonly Keyframe[]): KeyframeTrack {
  assertEvaluable(track);
  const sorted = cloneTrack(track).sort((a, b) => a.frame - b.frame);
  const result: KeyframeTrack = [];
  for (const kf of sorted) {
    if (result.length > 0 && result[result.length - 1]!.frame === kf.frame) {
      result[result.length - 1] = kf;
    } else {
      result.push(kf);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Angles
// ---------------------------------------------------------------------------

/** Normalize degrees to [0, 360). */
export function normalizeAngleDeg(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

/** Shortest signed delta in degrees from `from` to `to`, in (-180, 180]. */
export function shortestAngleDelta(from: number, to: number): number {
  const d = to - from;
  return 180 - (((180 - d) % 360) + 360) % 360;
}

// ---------------------------------------------------------------------------
// Cubic-bezier timing
// ---------------------------------------------------------------------------

function assertBezierHandles(handles: BezierHandles): void {
  const errors: string[] = [];
  if (checkTuple(handles, 4, 'bezier', errors)) {
    const [x1, , x2] = handles;
    if (x1 < 0 || x1 > 1) errors.push('bezier x1 must be in [0, 1]');
    if (x2 < 0 || x2 > 1) errors.push('bezier x2 must be in [0, 1]');
  }
  if (errors.length > 0) throw new RangeError(errors.join('; '));
}

/** One component of a cubic Bezier with endpoints 0 and 1. */
function bezierComponent(p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t;
}

function bezierComponentDerivative(p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2);
}

function bezierComponentSecondDerivative(p1: number, p2: number, t: number): number {
  return 6 * ((3 * t - 2) * p1 + (1 - 3 * t) * p2 + t);
}

/**
 * Solve x(t) = u for the curve parameter t (Newton iteration bracketed by
 * bisection; x is monotonic because x1, x2 are in [0, 1]). Accurate to
 * ~1e-12 in x.
 */
export function solveCubicBezierParameter(handles: BezierHandles, u: number): number {
  assertBezierHandles(handles);
  const [x1, , x2] = handles;
  const target = clamp(u, 0, 1);
  if (target === 0) return 0;
  if (target === 1) return 1;
  let lo = 0;
  let hi = 1;
  let t = target;
  for (let i = 0; i < 64; i += 1) {
    const x = bezierComponent(x1, x2, t) - target;
    if (Math.abs(x) < 1e-13) break;
    if (x > 0) hi = t;
    else lo = t;
    const slope = bezierComponentDerivative(x1, x2, t);
    let next = slope > 1e-12 ? t - x / slope : Number.NaN;
    if (!Number.isFinite(next) || next <= lo || next >= hi) next = (lo + hi) / 2;
    if (Math.abs(next - t) < 1e-15) {
      t = next;
      break;
    }
    t = next;
  }
  return t;
}

/** CSS cubic-bezier timing function: eased progress for input u in [0,1]. */
export function cubicBezierEasing(handles: BezierHandles, u: number): number {
  assertBezierHandles(handles);
  const target = clamp(u, 0, 1);
  if (target === 0) return 0;
  if (target === 1) return 1;
  const t = solveCubicBezierParameter(handles, target);
  return bezierComponent(handles[1], handles[3], t);
}

/** d(eased progress)/d(u) of a cubic-bezier timing function. */
export function cubicBezierEasingDerivative(handles: BezierHandles, u: number): number {
  assertBezierHandles(handles);
  const target = clamp(u, 0, 1);
  const t = solveCubicBezierParameter(handles, target);
  const dx = bezierComponentDerivative(handles[0], handles[2], t);
  const dy = bezierComponentDerivative(handles[1], handles[3], t);
  if (Math.abs(dx) > 1e-12) return dy / dx;
  if (Math.abs(dy) > 1e-12) return dy > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  // Both derivatives vanish: use the second-derivative limit, else numeric.
  const ddx = bezierComponentSecondDerivative(handles[0], handles[2], t);
  const ddy = bezierComponentSecondDerivative(handles[1], handles[3], t);
  if (Math.abs(ddx) > 1e-12) return ddy / ddx;
  const h = 1e-6;
  const a = Math.max(0, target - h);
  const b = Math.min(1, target + h);
  return (cubicBezierEasing(handles, b) - cubicBezierEasing(handles, a)) / (b - a);
}

/** Eased progress of a segment at raw progress u in [0, 1]. */
export function easedProgress(keyframe: Keyframe, u: number): number {
  const target = clamp(u, 0, 1);
  switch (keyframe.easing) {
    case 'hold':
      return target >= 1 ? 1 : 0;
    case 'bezier':
      return cubicBezierEasing(keyframe.bezier ?? [...DEFAULT_BEZIER_HANDLES], target);
    default:
      return target;
  }
}

function easedProgressDerivative(keyframe: Keyframe, u: number): number {
  switch (keyframe.easing) {
    case 'hold':
      return 0;
    case 'bezier':
      return cubicBezierEasingDerivative(
        keyframe.bezier ?? [...DEFAULT_BEZIER_HANDLES],
        clamp(u, 0, 1),
      );
    default:
      return 1;
  }
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/** Index of the last keyframe at or before `frame`, or -1. Track sorted. */
function locateSegment(track: readonly Keyframe[], frame: number): number {
  let lo = 0;
  let hi = track.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid]!.frame <= frame) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

function interpolateValue(
  a: KeyframeValue,
  b: KeyframeValue,
  s: number,
  angular: boolean,
): KeyframeValue {
  if (s === 0) return cloneValue(a);
  if (typeof a === 'number' && typeof b === 'number') {
    if (angular) return normalizeAngleDeg(a + shortestAngleDelta(a, b) * s);
    return a + (b - a) * s;
  }
  const av = a as number[];
  const bv = b as number[];
  return av.map((component, i) => component + (bv[i]! - component) * s);
}

/**
 * Evaluate a track at a (possibly fractional) frame. Empty tracks return
 * a clone of `fallback`; values hold constant outside the keyframed range.
 */
export function evaluateTrack<T extends KeyframeValue>(
  track: readonly Keyframe[],
  frame: number,
  fallback: T,
  options: EvaluateOptions = {},
): T {
  assertEvaluationFrame(frame);
  assertFallbackShape(track, fallback);
  if (track.length === 0) return cloneValue(fallback);
  const normalized = normalizeTrack(track);
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  if (frame <= first.frame) return cloneValue(first.value) as T;
  if (frame >= last.frame) return cloneValue(last.value) as T;
  const i = locateSegment(normalized, frame);
  const a = normalized[i]!;
  const b = normalized[i + 1]!;
  const u = (frame - a.frame) / (b.frame - a.frame);
  const s = easedProgress(a, u);
  return interpolateValue(a.value, b.value, s, options.angular === true) as T;
}

/** Sample a track at several frames. */
export function sampleTrack<T extends KeyframeValue>(
  track: readonly Keyframe[],
  frames: readonly number[],
  fallback: T,
  options: EvaluateOptions = {},
): T[] {
  return frames.map((frame) => evaluateTrack(track, frame, fallback, options));
}

// --- Spatial (motion path) -------------------------------------------------

type Point = [number, number];

const subPoint = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]];

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const w0 = u * u * u;
  const w1 = 3 * u * u * t;
  const w2 = 3 * u * t * t;
  const w3 = t * t * t;
  return [
    w0 * p0[0] + w1 * p1[0] + w2 * p2[0] + w3 * p3[0],
    w0 * p0[1] + w1 * p1[1] + w2 * p2[1] + w3 * p3[1],
  ];
}

function cubicPointDerivative(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  t: number,
): Point {
  const u = 1 - t;
  const a = subPoint(p1, p0);
  const b = subPoint(p2, p1);
  const c = subPoint(p3, p2);
  return [
    3 * u * u * a[0] + 6 * u * t * b[0] + 3 * t * t * c[0],
    3 * u * u * a[1] + 6 * u * t * b[1] + 3 * t * t * c[1],
  ];
}

/** Control points of the spatial segment a -> b, or null if straight. */
function spatialControlPoints(a: Keyframe, b: Keyframe): [Point, Point, Point, Point] | null {
  if (!Array.isArray(a.value) || a.value.length !== 2) return null;
  if (!a.spatial && !b.spatial) return null;
  const p0 = [a.value[0]!, a.value[1]!] as Point;
  const end = b.value as number[];
  const p3 = [end[0]!, end[1]!] as Point;
  const out = a.spatial?.out ?? [0, 0];
  const into = b.spatial?.in ?? [0, 0];
  return [
    p0,
    [p0[0] + out[0], p0[1] + out[1]],
    [p3[0] + into[0], p3[1] + into[1]],
    p3,
  ];
}

/**
 * Evaluate a position track ([x, y] values) honoring spatial Bezier
 * handles: the eased temporal progress parameterizes the spatial curve.
 * Segments without spatial handles move in a straight line.
 */
export function evaluatePositionTrack(
  track: readonly Keyframe[],
  frame: number,
  fallback: Vec2,
): Vec2 {
  assertEvaluationFrame(frame);
  assertFallbackShape(track, fallback);
  if (track.length > 0 && valueShape(track[0]!.value) !== 2) {
    throw new TypeError('position track values must be [x, y] arrays');
  }
  if (track.length === 0) return [...fallback] as Vec2;
  const normalized = normalizeTrack(track);
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  if (frame <= first.frame) return [...(first.value as number[])] as Vec2;
  if (frame >= last.frame) return [...(last.value as number[])] as Vec2;
  const i = locateSegment(normalized, frame);
  const a = normalized[i]!;
  const b = normalized[i + 1]!;
  const u = (frame - a.frame) / (b.frame - a.frame);
  const s = easedProgress(a, u);
  const control = spatialControlPoints(a, b);
  if (control) return cubicPoint(control[0], control[1], control[2], control[3], s);
  return interpolateValue(a.value, b.value, s, false) as Vec2;
}

// ---------------------------------------------------------------------------
// Velocity
// ---------------------------------------------------------------------------

/**
 * Derivative of the track value per frame at `frame` (for a speed-graph
 * editor). See the module header for the keyframe/outside conventions.
 */
export function velocityAt(
  track: readonly Keyframe[],
  frame: number,
  options: VelocityOptions = {},
): KeyframeValue {
  assertEvaluationFrame(frame);
  if (track.length === 0) {
    return options.fallback !== undefined ? zeroLike(options.fallback) : 0;
  }
  const normalized = normalizeTrack(track);
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;
  if (frame < first.frame || frame > last.frame || normalized.length === 1) {
    return zeroLike(first.value);
  }
  // Segment starting at/before frame; at the last keyframe use the final
  // segment (left-hand derivative).
  const i = Math.min(locateSegment(normalized, frame), normalized.length - 2);
  const a = normalized[i]!;
  const b = normalized[i + 1]!;
  const duration = b.frame - a.frame;
  const u = clamp((frame - a.frame) / duration, 0, 1);
  if (a.easing === 'hold') return zeroLike(a.value);
  const dsdu = easedProgressDerivative(a, u);
  const control = spatialControlPoints(a, b);
  if (control) {
    const s = easedProgress(a, u);
    const d = cubicPointDerivative(control[0], control[1], control[2], control[3], s);
    const scale = dsdu / duration;
    return [d[0] * scale, d[1] * scale];
  }
  if (typeof a.value === 'number' && typeof b.value === 'number') {
    const delta = options.angular
      ? shortestAngleDelta(a.value, b.value)
      : b.value - a.value;
    return (delta * dsdu) / duration;
  }
  const av = a.value as number[];
  const bv = b.value as number[];
  return av.map((component, j) => ((bv[j]! - component) * dsdu) / duration);
}

/** Velocity of a position track, as [vx, vy] per frame. */
export function positionVelocityAt(
  track: readonly Keyframe[],
  frame: number,
  fallback: Vec2 = [0, 0],
): Vec2 {
  if (track.length > 0 && valueShape(track[0]!.value) !== 2) {
    throw new TypeError('position track values must be [x, y] arrays');
  }
  const v = velocityAt(track, frame, { fallback });
  return v as Vec2;
}

// ---------------------------------------------------------------------------
// Pure editing operations
// ---------------------------------------------------------------------------

export function keyframeAtFrame(
  track: readonly Keyframe[],
  frame: number,
): Keyframe | undefined {
  const found = normalizeTrack(track).find((kf) => kf.frame === frame);
  return found ? cloneKeyframe(found) : undefined;
}

export function hasKeyframe(track: readonly Keyframe[], frame: number): boolean {
  return track.some((kf) => kf.frame === frame);
}

function assertShapeCompatible(
  track: readonly Keyframe[],
  keyframe: Keyframe,
): void {
  if (track.length > 0 && valueShape(track[0]!.value) !== valueShape(keyframe.value)) {
    throw new TypeError('keyframe value shape does not match track value shape');
  }
}

/**
 * Insert a keyframe, replacing any existing keyframe at the same frame.
 * Result is sorted with no duplicate frames; input is not mutated.
 */
export function upsertKeyframe(
  track: readonly Keyframe[],
  keyframe: Keyframe,
): KeyframeTrack {
  const errors = validateKeyframe(keyframe);
  if (errors.length > 0) throw new TypeError(errors.join('; '));
  assertShapeCompatible(track, keyframe);
  const rest = normalizeTrack(track).filter((kf) => kf.frame !== keyframe.frame);
  rest.push(cloneKeyframe(keyframe));
  return rest.sort((a, b) => a.frame - b.frame);
}

export const insertKeyframe = upsertKeyframe;

/** Remove the keyframe at `frame` (no-op if absent). Pure. */
export function removeKeyframe(
  track: readonly Keyframe[],
  frame: number,
): KeyframeTrack {
  assertKeyframeFrame(frame);
  return normalizeTrack(track).filter((kf) => kf.frame !== frame);
}

export const deleteKeyframe = removeKeyframe;

/**
 * Move the keyframe at `fromFrame` to `toFrame`. A keyframe already at
 * the destination is replaced by the moved one. Throws if there is no
 * keyframe at `fromFrame`. Pure.
 */
export function moveKeyframe(
  track: readonly Keyframe[],
  fromFrame: number,
  toFrame: number,
): KeyframeTrack {
  assertKeyframeFrame(fromFrame, 'fromFrame');
  assertKeyframeFrame(toFrame, 'toFrame');
  const normalized = normalizeTrack(track);
  const source = normalized.find((kf) => kf.frame === fromFrame);
  if (!source) throw new RangeError(`no keyframe at frame ${fromFrame}`);
  if (fromFrame === toFrame) return normalized;
  const rest = normalized.filter(
    (kf) => kf.frame !== fromFrame && kf.frame !== toFrame,
  );
  rest.push({ ...cloneKeyframe(source), frame: toFrame });
  return rest.sort((a, b) => a.frame - b.frame);
}

/**
 * Copy keyframes in the inclusive frame range (default: whole track).
 * Frames stay absolute; combine with pasteKeyframes' offset to relocate.
 */
export function copyKeyframes(
  track: readonly Keyframe[],
  startFrame?: number,
  endFrame?: number,
): KeyframeTrack {
  if (startFrame !== undefined) assertKeyframeFrame(startFrame, 'startFrame');
  if (endFrame !== undefined) assertKeyframeFrame(endFrame, 'endFrame');
  if (startFrame !== undefined && endFrame !== undefined && startFrame > endFrame) {
    throw new RangeError('startFrame must be <= endFrame');
  }
  return normalizeTrack(track).filter(
    (kf) =>
      (startFrame === undefined || kf.frame >= startFrame) &&
      (endFrame === undefined || kf.frame <= endFrame),
  );
}

/** Shift keyframes by an integer offset (may be negative). Pure. */
export function offsetKeyframes(
  keyframes: readonly Keyframe[],
  offsetFrames: number,
): KeyframeTrack {
  if (!Number.isInteger(offsetFrames)) {
    throw new RangeError(`offsetFrames must be an integer, got ${String(offsetFrames)}`);
  }
  return normalizeTrack(keyframes).map((kf) => {
    const frame = kf.frame + offsetFrames;
    if (frame < 0 || frame > MAX_KEYFRAME_FRAME) {
      throw new RangeError(
        `offset ${offsetFrames} moves keyframe at ${kf.frame} out of range`,
      );
    }
    return { ...kf, frame };
  });
}

export const shiftKeyframes = offsetKeyframes;

/**
 * Paste copied keyframes into a track shifted by `offsetFrames`,
 * replacing existing keyframes at colliding frames. Pure.
 */
export function pasteKeyframes(
  track: readonly Keyframe[],
  copied: readonly Keyframe[],
  offsetFrames = 0,
): KeyframeTrack {
  const shifted = offsetKeyframes(copied, offsetFrames);
  if (shifted.length === 0) return normalizeTrack(track);
  assertShapeCompatible(track, shifted[0]!);
  const pastedFrames = new Set(shifted.map((kf) => kf.frame));
  const rest = normalizeTrack(track).filter((kf) => !pastedFrames.has(kf.frame));
  return [...rest, ...shifted].sort((a, b) => a.frame - b.frame);
}

/** Paste so the first copied keyframe lands exactly at `atFrame`. Pure. */
export function pasteKeyframesAt(
  track: readonly Keyframe[],
  copied: readonly Keyframe[],
  atFrame: number,
): KeyframeTrack {
  assertKeyframeFrame(atFrame, 'atFrame');
  if (copied.length === 0) return normalizeTrack(track);
  const firstFrame = Math.min(...copied.map((kf) => kf.frame));
  return pasteKeyframes(track, copied, atFrame - firstFrame);
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

interface SegmentSplit {
  left: KeyframeTrack;
  right: KeyframeTrack;
}

function holdCutKeyframe(source: Keyframe, frame: number): Keyframe {
  const cut = cloneKeyframe(source);
  cut.frame = frame;
  cut.easing = 'hold';
  delete cut.bezier;
  if (Array.isArray(cut.value) && cut.value.length === 2 && cut.spatial) {
    cut.spatial = { in: [0, 0], out: [0, 0] };
  }
  return cut;
}

interface PieceInfo {
  /** Normalized cubic-bezier handles for this piece (bezier easing only). */
  handles?: BezierHandles;
  /** Spatial handle offsets for this piece (position tracks only). */
  spatialOut?: Vec2;
  spatialIn?: Vec2;
  /** True when the piece cannot be represented with valid handles. */
  problem: boolean;
}

/**
 * Split the single segment a -> b at `frame` (strictly inside). Returns
 * left keyframes [a', ..., cut] and right [cut', ..., b'] reproducing
 * the original segment motion. See the module header for exactness.
 *
 * Each side is built as a chain of pieces; every piece's timing/spatial
 * handles are computed directly from the ORIGINAL segment curves via the
 * exact Hermite form of the subdivided cubic, so pieces never compound
 * error. A piece whose normalized timing handles would leave the valid
 * cubic-bezier domain is subdivided at its midpoint frame (the interval
 * strictly shrinks, so this terminates); a one-frame piece that is still
 * degenerate gets clamped handles as a last resort.
 */
function splitSegment(
  a: Keyframe,
  b: Keyframe,
  frame: number,
  options: EvaluateOptions,
): SegmentSplit {
  if (a.easing === 'hold') {
    const cutLeft = holdCutKeyframe(a, frame);
    return {
      left: [cloneKeyframe(a), cutLeft],
      right: [cloneKeyframe(cutLeft), cloneKeyframe(b)],
    };
  }

  const control = spatialControlPoints(a, b);
  const duration = b.frame - a.frame;
  const progressAt = (f: number): { u: number; s: number } => {
    const u = (f - a.frame) / duration;
    return { u, s: easedProgress(a, u) };
  };
  const valueAt = (f: number): KeyframeValue => {
    const { s } = progressAt(f);
    if (control) return cubicPoint(control[0], control[1], control[2], control[3], s);
    return interpolateValue(a.value, b.value, s, options.angular === true);
  };

  const pieceInfo = (f0: number, f1: number): PieceInfo => {
    const start = progressAt(f0);
    const end = progressAt(f1);
    const info: PieceInfo = { problem: false };

    if (a.easing === 'bezier') {
      const handles = a.bezier ?? [...DEFAULT_BEZIER_HANDLES];
      const t0 = solveCubicBezierParameter(handles, start.u);
      const t1 = solveCubicBezierParameter(handles, end.u);
      // Exact control points of the timing-curve piece (Hermite form):
      // M1 = M0 + P'(t0)*(t1-t0)/3, M2 = M3 - P'(t1)*(t1-t0)/3.
      const dt = (t1 - t0) / 3;
      const m1: Point = [
        start.u + bezierComponentDerivative(handles[0], handles[2], t0) * dt,
        start.s + bezierComponentDerivative(handles[1], handles[3], t0) * dt,
      ];
      const m2: Point = [
        end.u - bezierComponentDerivative(handles[0], handles[2], t1) * dt,
        end.s - bezierComponentDerivative(handles[1], handles[3], t1) * dt,
      ];
      const du = end.u - start.u;
      const ds = end.s - start.s;
      if (Math.abs(ds) < 1e-15) {
        // Eased progress returns to its start value inside this piece;
        // a single segment cannot reproduce the excursion. Subdivide.
        info.handles = [
          (m1[0] - start.u) / du, 0,
          (m2[0] - start.u) / du, 0,
        ];
        info.problem = true;
      } else {
        info.handles = [
          (m1[0] - start.u) / du,
          (m1[1] - start.s) / ds,
          (m2[0] - start.u) / du,
          (m2[1] - start.s) / ds,
        ];
        const h = info.handles;
        info.problem =
          !h.every(Number.isFinite) ||
          h[0] < -1e-12 || h[0] > 1 + 1e-12 ||
          h[2] < -1e-12 || h[2] > 1 + 1e-12 ||
          Math.abs(h[1]) > 1e4 || Math.abs(h[3]) > 1e4;
      }
    }

    if (control) {
      const ds = (end.s - start.s) / 3;
      const d0 = cubicPointDerivative(control[0], control[1], control[2], control[3], start.s);
      const d1 = cubicPointDerivative(control[0], control[1], control[2], control[3], end.s);
      info.spatialOut = [d0[0] * ds, d0[1] * ds];
      info.spatialIn = [-d1[0] * ds, -d1[1] * ds];
    }

    return info;
  };

  const clampHandles = (h: BezierHandles): BezierHandles => [
    clamp(h[0], 0, 1),
    clamp(h[1], -MAX_ABS_BEZIER_Y, MAX_ABS_BEZIER_Y),
    clamp(h[2], 0, 1),
    clamp(h[3], -MAX_ABS_BEZIER_Y, MAX_ABS_BEZIER_Y),
  ];

  /** Keyframes covering [f0, f1] of the original segment, inclusive. */
  const buildChain = (f0: number, f1: number, depth: number): KeyframeTrack => {
    const info = pieceInfo(f0, f1);
    if (info.problem && f1 - f0 >= 2 && depth < MAX_SPLIT_DEPTH) {
      const mid = f0 + Math.floor((f1 - f0) / 2);
      const first = buildChain(f0, mid, depth + 1);
      const second = buildChain(mid, f1, depth + 1);
      const junction = cloneKeyframe(second[0]!);
      if (control) {
        junction.spatial = {
          in: first[first.length - 1]!.spatial
            ? ([...first[first.length - 1]!.spatial!.in] as Vec2)
            : [0, 0],
          out: junction.spatial ? junction.spatial.out : [0, 0],
        };
      }
      return [...first.slice(0, -1), junction, ...second.slice(1)];
    }
    const startKf: Keyframe = { frame: f0, value: valueAt(f0), easing: a.easing };
    if (info.handles) startKf.bezier = clampHandles(info.handles);
    if (control) {
      startKf.spatial = { in: [0, 0], out: info.spatialOut ?? [0, 0] };
    }
    const endKf: Keyframe = { frame: f1, value: valueAt(f1), easing: a.easing };
    if (control) {
      endKf.spatial = { in: info.spatialIn ?? [0, 0], out: [0, 0] };
    }
    return [startKf, endKf];
  };

  const left = buildChain(a.frame, frame, 0);
  const right = buildChain(frame, b.frame, 0);

  // Restore endpoint identity (extra props, outer spatial handles).
  const aLeft: Keyframe = {
    ...cloneKeyframe(a),
    frame: a.frame,
    value: left[0]!.value,
    easing: a.easing,
  };
  if (left[0]!.bezier) aLeft.bezier = left[0]!.bezier;
  else delete aLeft.bezier;
  if (control) {
    aLeft.spatial = {
      in: a.spatial ? ([...a.spatial.in] as Vec2) : [0, 0],
      out: left[0]!.spatial ? left[0]!.spatial.out : [0, 0],
    };
  }
  left[0] = aLeft;

  const bRight: Keyframe = {
    ...cloneKeyframe(b),
    frame: b.frame,
    value: right[right.length - 1]!.value,
  };
  if (control) {
    bRight.spatial = {
      in: right[right.length - 1]!.spatial
        ? right[right.length - 1]!.spatial!.in
        : [0, 0],
      out: b.spatial ? ([...b.spatial.out] as Vec2) : [0, 0],
    };
  }
  right[right.length - 1] = bRight;

  // The two cut keyframes share frame/value; give each the full spatial
  // handles and let the left one carry the rightward easing so extending
  // the left track behaves like the original.
  const cutLeft = left[left.length - 1]!;
  const cutRight = right[0]!;
  cutLeft.easing = cutRight.easing;
  if (cutRight.bezier) cutLeft.bezier = [...cutRight.bezier] as BezierHandles;
  else delete cutLeft.bezier;
  if (control) {
    const spatialIn = cutLeft.spatial ? cutLeft.spatial.in : [0, 0] as Vec2;
    const spatialOut = cutRight.spatial ? cutRight.spatial.out : [0, 0] as Vec2;
    cutLeft.spatial = { in: [...spatialIn] as Vec2, out: [...spatialOut] as Vec2 };
    cutRight.spatial = { in: [...spatialIn] as Vec2, out: [...spatialOut] as Vec2 };
  }

  return { left, right };
}

function splitTrackInternal(
  track: readonly Keyframe[],
  frame: number,
  options: EvaluateOptions,
): [KeyframeTrack, KeyframeTrack] {
  const normalized = normalizeTrack(track);
  if (normalized.length === 0) return [[], []];
  const first = normalized[0]!;
  const last = normalized[normalized.length - 1]!;

  if (frame < first.frame) {
    return [[holdCutKeyframe(first, frame)], normalized];
  }
  if (frame > last.frame) {
    return [normalized, [holdCutKeyframe(last, frame)]];
  }
  const exactIndex = normalized.findIndex((kf) => kf.frame === frame);
  if (exactIndex >= 0) {
    return [
      normalized.slice(0, exactIndex + 1).map(cloneKeyframe),
      normalized.slice(exactIndex).map(cloneKeyframe),
    ];
  }
  const i = locateSegment(normalized, frame);
  const segment = splitSegment(normalized[i]!, normalized[i + 1]!, frame, options);
  return [
    [...normalized.slice(0, i).map(cloneKeyframe), ...segment.left],
    [...segment.right, ...normalized.slice(i + 2).map(cloneKeyframe)],
  ];
}

/**
 * Split a track at an integer frame into [left, right] tracks that each
 * reproduce the original motion on their side of the cut (see header for
 * exactness guarantees). Both sides contain a keyframe at the cut frame
 * (except splitting an empty track, which yields two empty tracks).
 * Pure: the input track is not mutated.
 */
export function splitTrackAtFrame(
  track: readonly Keyframe[],
  frame: number,
  options: EvaluateOptions = {},
): [KeyframeTrack, KeyframeTrack] {
  assertKeyframeFrame(frame);
  assertEvaluable(track);
  return splitTrackInternal(track, frame, options);
}
