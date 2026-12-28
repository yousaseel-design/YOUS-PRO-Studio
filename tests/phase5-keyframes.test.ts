import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  copyKeyframes,
  cubicBezierEasing,
  cubicBezierEasingDerivative,
  evaluatePositionTrack,
  evaluateTrack,
  hasKeyframe,
  isValidTrack,
  keyframeAtFrame,
  moveKeyframe,
  normalizeAngleDeg,
  normalizeTrack,
  offsetKeyframes,
  pasteKeyframes,
  pasteKeyframesAt,
  positionVelocityAt,
  removeKeyframe,
  sampleTrack,
  shortestAngleDelta,
  splitTrackAtFrame,
  upsertKeyframe,
  validateKeyframe,
  validateTrack,
  velocityAt,
  type Keyframe,
  type KeyframeTrack,
} from '../src/core/keyframes.js';

const approx = (actual: number, expected: number, tol = 1e-9, msg = ''): void => {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${msg} expected ${expected}, got ${actual} (tol ${tol})`,
  );
};
const approxVec = (actual: readonly number[], expected: readonly number[], tol = 1e-9): void => {
  assert.equal(actual.length, expected.length);
  expected.forEach((e, i) => approx(actual[i]!, e, tol, `component ${i}:`));
};
const kf = (frame: number, value: Keyframe['value'], easing: Keyframe['easing'] = 'linear'): Keyframe =>
  ({ frame, value, easing });

/** Max |original - split| over sampled frames; left up to cut, right after. */
function splitMaxError(
  track: KeyframeTrack,
  cut: number,
  options: { angular?: boolean } = {},
): number {
  const [left, right] = splitTrackAtFrame(track, cut, options);
  const first = track[0]!.frame;
  const last = track[track.length - 1]!.frame;
  let maxError = 0;
  for (let frame = first; frame <= last; frame += 0.37) {
    const original = evaluateTrack(track, frame, 0, options);
    const rebuilt = evaluateTrack(frame <= cut ? left : right, frame, 0, options);
    const diff = options.angular
      ? Math.abs(shortestAngleDelta(original as number, rebuilt as number))
      : Math.abs((original as number) - (rebuilt as number));
    maxError = Math.max(maxError, diff);
  }
  return maxError;
}

// ---------------------------------------------------------------------------
// Evaluation: scalar / array / hold / ends / fallback
// ---------------------------------------------------------------------------

test('keyframes: linear scalar evaluation, fractional frames, held ends', () => {
  const track = [kf(10, 100), kf(30, 300)];
  approx(evaluateTrack(track, 10, 0), 100);
  approx(evaluateTrack(track, 20, 0), 200);
  approx(evaluateTrack(track, 15, 0), 150);
  approx(evaluateTrack(track, 12.5, 0), 125);
  approx(evaluateTrack(track, 30, 0), 300);
  // Before first / after last: constant hold.
  approx(evaluateTrack(track, -50, 0), 100);
  approx(evaluateTrack(track, 0, 0), 100);
  approx(evaluateTrack(track, 999, 0), 300);
});

test('keyframes: empty track returns a clone of the fallback', () => {
  approx(evaluateTrack([], 42, 7), 7);
  const fallback = [1, 2, 3];
  const result = evaluateTrack([], 0, fallback);
  assert.deepEqual(result, [1, 2, 3]);
  result[0] = 99;
  assert.equal(fallback[0], 1, 'fallback must not be mutated through the result');
});

test('keyframes: hold easing jumps exactly at the next keyframe', () => {
  const track = [kf(0, 10, 'hold'), kf(10, 20, 'hold'), kf(20, 30)];
  approx(evaluateTrack(track, 0, 0), 10);
  approx(evaluateTrack(track, 9.999, 0), 10);
  approx(evaluateTrack(track, 10, 0), 20);
  approx(evaluateTrack(track, 19.5, 0), 20);
  approx(evaluateTrack(track, 20, 0), 30);
});

test('keyframes: array values (point/color) interpolate component-wise', () => {
  const color = [kf(0, [0, 100, 255]), kf(10, [100, 200, 55])];
  approxVec(evaluateTrack(color, 5, [0, 0, 0]), [50, 150, 155]);
  approxVec(evaluateTrack(color, 2.5, [0, 0, 0]), [25, 125, 205]);
  const point = [kf(0, [0, 0]), kf(4, [40, -80])];
  approxVec(evaluateTrack(point, 1, [0, 0]), [10, -20]);
  // Result is a fresh array, not a reference into the track.
  const atStart = evaluateTrack(point, 0, [0, 0]);
  atStart[0] = 12345;
  approxVec(evaluateTrack(point, 0, [0, 0]), [0, 0]);
});

test('keyframes: evaluation tolerates unsorted input, duplicate frame last wins', () => {
  const track = [kf(20, 200), kf(0, 0), kf(10, 50), kf(10, 100)];
  approx(evaluateTrack(track, 10, 0), 100);
  approx(evaluateTrack(track, 15, 0), 150);
  assert.deepEqual(normalizeTrack(track).map((k) => k.frame), [0, 10, 20]);
});

test('keyframes: evaluation rejects malformed input', () => {
  assert.throws(() => evaluateTrack([kf(0, Number.NaN)], 0, 0), TypeError);
  assert.throws(() => evaluateTrack([kf(-1, 0)], 0, 0), TypeError);
  assert.throws(() => evaluateTrack([kf(0, 0)], Number.NaN, 0), TypeError);
  assert.throws(() => evaluateTrack([kf(0, [1, 2])], 0, 0), TypeError); // fallback shape
  assert.throws(
    () => evaluateTrack([kf(0, 0), kf(10, [1, 2])], 5, 0),
    TypeError,
  );
});

// ---------------------------------------------------------------------------
// Cubic-bezier easing
// ---------------------------------------------------------------------------

test('keyframes: cubic-bezier easing known values', () => {
  // Identity handles reproduce linear progress.
  approx(cubicBezierEasing([0, 0, 1, 1], 0.3), 0.3, 1e-12);
  // x(t)=t^3, y(t)=3t^2-2t^3: u=0.125 -> t=0.5 -> y=0.5.
  approx(cubicBezierEasing([0, 0, 0, 1], 0.125), 0.5, 1e-12);
  // Symmetric ease-in-out passes through the center.
  approx(cubicBezierEasing([0.42, 0, 0.58, 1], 0.5), 0.5, 1e-12);
  // Endpoints and clamping.
  approx(cubicBezierEasing([0.42, 0, 0.58, 1], 0), 0);
  approx(cubicBezierEasing([0.42, 0, 0.58, 1], 1), 1);
  approx(cubicBezierEasing([0.42, 0, 0.58, 1], -2), 0);
  approx(cubicBezierEasing([0.42, 0, 0.58, 1], 5), 1);
  // Ease-in starts slower than linear, ease-out faster.
  assert.ok(cubicBezierEasing([0.42, 0, 1, 1], 0.5) < 0.5);
  assert.ok(cubicBezierEasing([0, 0, 0.58, 1], 0.5) > 0.5);
  assert.throws(() => cubicBezierEasing([1.5, 0, 0.5, 1], 0.5), RangeError);
  assert.throws(() => cubicBezierEasing([0.5, 0, -0.1, 1], 0.5), RangeError);
});

test('keyframes: bezier segment evaluation incl. overshoot and default handles', () => {
  const track: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [0, 0, 0, 1] },
    kf(80, 200),
  ];
  approx(evaluateTrack(track, 10, 0), 100, 1e-9); // u=0.125 -> progress 0.5

  const overshoot: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [0.34, 1.56, 0.64, 1] },
    kf(100, 100),
  ];
  let peak = -Infinity;
  for (let f = 0; f <= 100; f += 1) peak = Math.max(peak, evaluateTrack(overshoot, f, 0));
  assert.ok(peak > 105, `overshoot easing should exceed the end value, peak ${peak}`);
  approx(evaluateTrack(overshoot, 100, 0), 100);

  // No handles stored -> ease-in-out default, midpoint is exact.
  const defaulted: KeyframeTrack = [{ frame: 0, value: 0, easing: 'bezier' }, kf(40, 80)];
  approx(evaluateTrack(defaulted, 20, 0), 40, 1e-9);
});

test('keyframes: cubic-bezier derivative known values', () => {
  // [0,0,0,1] at u=0.125 (t=0.5): y'=1.5, x'=0.75 -> ratio 2.
  approx(cubicBezierEasingDerivative([0, 0, 0, 1], 0.125), 2, 1e-9);
  approx(cubicBezierEasingDerivative([0, 0, 1, 1], 0.3), 1, 1e-9);
  // [1,0,0,1] has a vertical tangent at u=0.5.
  assert.equal(cubicBezierEasingDerivative([1, 0, 0, 1], 0.5), Number.POSITIVE_INFINITY);
});

// ---------------------------------------------------------------------------
// Angular interpolation
// ---------------------------------------------------------------------------

test('keyframes: angular interpolation takes the shortest path', () => {
  approx(normalizeAngleDeg(370), 10);
  approx(normalizeAngleDeg(-10), 350);
  approx(shortestAngleDelta(350, 10), 20);
  approx(shortestAngleDelta(10, 350), -20);
  approx(shortestAngleDelta(0, 180), 180);
  approx(shortestAngleDelta(0, 270), -90);

  const spin = [kf(0, 350), kf(20, 10)];
  approx(evaluateTrack(spin, 10, 0, { angular: true }), 0);
  approx(evaluateTrack(spin, 5, 0, { angular: true }), 355);
  approx(evaluateTrack(spin, 15, 0, { angular: true }), 5);
  // Without the option it goes the long way through 180.
  approx(evaluateTrack(spin, 10, 0), 180);

  const reverse = [kf(0, 10), kf(20, 350)];
  approx(evaluateTrack(reverse, 10, 0, { angular: true }), 0);
  approx(evaluateTrack(reverse, 5, 0, { angular: true }), 5);
});

// ---------------------------------------------------------------------------
// Spatial position tracks
// ---------------------------------------------------------------------------

const spatialTrack = (easing: Keyframe['easing'] = 'linear'): KeyframeTrack => [
  {
    frame: 0,
    value: [0, 0],
    easing,
    ...(easing === 'bezier' ? { bezier: [0, 0, 1, 1] as [number, number, number, number] } : {}),
    spatial: { in: [0, 0], out: [0, 100] },
  },
  { frame: 40, value: [100, 0], easing: 'linear', spatial: { in: [0, 100], out: [0, 0] } },
];

test('keyframes: spatial Bezier path known points', () => {
  const track = spatialTrack();
  approxVec(evaluatePositionTrack(track, 0, [9, 9]), [0, 0]);
  // s=0.5: weights 1/8,3/8,3/8,1/8 over (0,0),(0,100),(100,100),(100,0).
  approxVec(evaluatePositionTrack(track, 20, [9, 9]), [50, 75]);
  // s=0.25: weights .421875,.421875,.140625,.015625.
  approxVec(evaluatePositionTrack(track, 10, [9, 9]), [15.625, 56.25]);
  approxVec(evaluatePositionTrack(track, 40, [9, 9]), [100, 0]);
  approxVec(evaluatePositionTrack(track, -5, [9, 9]), [0, 0]);
  approxVec(evaluatePositionTrack(track, 99, [9, 9]), [100, 0]);
  // Identity bezier timing walks the same path as linear timing.
  approxVec(evaluatePositionTrack(spatialTrack('bezier'), 20, [9, 9]), [50, 75], 1e-9);
});

test('keyframes: position track without spatial handles is a straight line', () => {
  const track = [kf(0, [0, 0]), kf(10, [100, 50])];
  approxVec(evaluatePositionTrack(track, 5, [0, 0]), [50, 25]);
  approxVec(evaluatePositionTrack([], 5, [3, 4]), [3, 4]);
  const held: KeyframeTrack = [
    { frame: 0, value: [10, 10], easing: 'hold', spatial: { in: [0, 0], out: [50, 50] } },
    { frame: 10, value: [90, 90], easing: 'linear', spatial: { in: [-50, -50], out: [0, 0] } },
  ];
  approxVec(evaluatePositionTrack(held, 9, [0, 0]), [10, 10]);
  approxVec(evaluatePositionTrack(held, 10, [0, 0]), [90, 90]);
  assert.throws(() => evaluatePositionTrack([kf(0, 5)], 0, [0, 0]), TypeError);
});

// ---------------------------------------------------------------------------
// Velocity
// ---------------------------------------------------------------------------

test('keyframes: velocityAt linear / hold / outside / keyframe conventions', () => {
  const track = [kf(0, 0), kf(10, 100), kf(20, 200, 'hold'), kf(30, 500)];
  approx(velocityAt(track, 5) as number, 10);
  approx(velocityAt(track, 15) as number, 10);
  // Interior keyframe: right-hand derivative (hold segment -> 0).
  approx(velocityAt(track, 20) as number, 0);
  approx(velocityAt(track, 25) as number, 0);
  // Last keyframe: left-hand derivative of the final segment; here that
  // segment is 'hold', so 0. With a linear final segment it is its slope.
  approx(velocityAt(track, 30) as number, 0);
  approx(velocityAt([kf(0, 0), kf(10, 100), kf(20, 400)], 20) as number, 30);
  approx(velocityAt(track, -1) as number, 0);
  approx(velocityAt(track, 31) as number, 0);
  approx(velocityAt([], 0) as number, 0);
  approxVec(velocityAt([], 0, { fallback: [1, 2] }) as number[], [0, 0]);

  const kink = [kf(0, 0), kf(10, 10), kf(20, 110)];
  approx(velocityAt(kink, 10) as number, 10); // right segment slope
  approx(velocityAt(kink, 9.999) as number, 1, 1e-9);
});

test('keyframes: velocityAt bezier / angular / array / spatial', () => {
  const bezier: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [0, 0, 0, 1] },
    kf(80, 200),
  ];
  // u=0.125: easing derivative 2, delta 200 over 80 frames -> 5/frame.
  approx(velocityAt(bezier, 10) as number, 5, 1e-9);

  const spin = [kf(0, 350), kf(20, 10)];
  approx(velocityAt(spin, 10, { angular: true }) as number, 1); // +20deg / 20f
  approx(velocityAt(spin, 10) as number, -17);

  const color = [kf(0, [0, 100, 255]), kf(10, [100, 200, 55])];
  approxVec(velocityAt(color, 5) as number[], [10, 10, -20]);

  // Spatial path derivative at s=0.5 is (150, 0) over 40 frames.
  approxVec(positionVelocityAt(spatialTrack(), 20), [3.75, 0], 1e-9);
  approxVec(positionVelocityAt([], 0), [0, 0]);
  assert.throws(() => positionVelocityAt([kf(0, 1)], 0), TypeError);
});

// ---------------------------------------------------------------------------
// Pure editing operations
// ---------------------------------------------------------------------------

test('keyframes: upsert inserts sorted, replaces same frame, pure', () => {
  const original = [kf(0, 0), kf(20, 200)];
  const snapshot = JSON.stringify(original);
  const inserted = upsertKeyframe(original, kf(10, 100));
  assert.deepEqual(inserted.map((k) => k.frame), [0, 10, 20]);
  const replaced = upsertKeyframe(inserted, kf(10, 111, 'hold'));
  assert.equal(replaced.length, 3);
  approx(evaluateTrack(replaced, 15, 0), 111);
  assert.equal(JSON.stringify(original), snapshot, 'input must not be mutated');
  assert.throws(() => upsertKeyframe(original, kf(-1, 0)), TypeError);
  assert.throws(() => upsertKeyframe(original, kf(5, [1, 2])), TypeError);
});

test('keyframes: remove and move (incl. onto an existing keyframe)', () => {
  const track = [kf(0, 0), kf(10, 100), kf(20, 200)];
  assert.deepEqual(removeKeyframe(track, 10).map((k) => k.frame), [0, 20]);
  assert.deepEqual(removeKeyframe(track, 99).map((k) => k.frame), [0, 10, 20]);

  const moved = moveKeyframe(track, 10, 15);
  assert.deepEqual(moved.map((k) => [k.frame, k.value]), [[0, 0], [15, 100], [20, 200]]);
  const onto = moveKeyframe(track, 10, 20);
  assert.deepEqual(onto.map((k) => [k.frame, k.value]), [[0, 0], [20, 100]]);
  assert.deepEqual(moveKeyframe(track, 10, 10).map((k) => k.frame), [0, 10, 20]);
  assert.throws(() => moveKeyframe(track, 99, 5), RangeError);
  assert.throws(() => moveKeyframe(track, 10, -5), RangeError);
  assert.deepEqual(track.map((k) => k.frame), [0, 10, 20], 'input untouched');
});

test('keyframes: copy / paste with offset, collisions, paste-at', () => {
  const track = [kf(0, 0), kf(10, 100), kf(20, 200), kf(30, 300)];
  const copied = copyKeyframes(track, 10, 20);
  assert.deepEqual(copied.map((k) => k.frame), [10, 20]);
  assert.deepEqual(copyKeyframes(track).map((k) => k.frame), [0, 10, 20, 30]);

  const pasted = pasteKeyframes(track, copied, 100);
  assert.deepEqual(pasted.map((k) => k.frame), [0, 10, 20, 30, 110, 120]);
  approx(evaluateTrack(pasted, 115, 0), 150);

  // Pasting over existing frames replaces them.
  const overwritten = pasteKeyframes(track, copied, 10);
  assert.deepEqual(
    overwritten.map((k) => [k.frame, k.value]),
    [[0, 0], [10, 100], [20, 100], [30, 200]],
  );

  const at = pasteKeyframesAt([kf(0, 0)], copied, 50);
  assert.deepEqual(at.map((k) => k.frame), [0, 50, 60]);

  assert.deepEqual(offsetKeyframes(copied, -10).map((k) => k.frame), [0, 10]);
  assert.throws(() => offsetKeyframes(copied, -11), RangeError);
  assert.throws(() => pasteKeyframes(track, copied, -11), RangeError);
  assert.throws(() => copyKeyframes(track, 20, 10), RangeError);
  // Copied keyframes are deep clones.
  copied[0]!.value = 999;
  approx(evaluateTrack(track, 10, 0), 100);
});

test('keyframes: lookup helpers and sampling', () => {
  const track = [kf(0, 0), kf(10, 100)];
  assert.equal(hasKeyframe(track, 10), true);
  assert.equal(hasKeyframe(track, 5), false);
  assert.equal(keyframeAtFrame(track, 10)?.value, 100);
  assert.equal(keyframeAtFrame(track, 5), undefined);
  assert.deepEqual(sampleTrack(track, [0, 5, 10], 0), [0, 50, 100]);
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

test('keyframes: validateTrack accepts good tracks and reports every flaw', () => {
  const good: KeyframeTrack = [
    { frame: 0, value: [0, 0], easing: 'bezier', bezier: [0.42, 0, 0.58, 1], spatial: { in: [0, 0], out: [10, 10] } },
    { frame: 10, value: [100, 50], easing: 'hold', spatial: { in: [-10, 0], out: [0, 0] } },
  ];
  assert.deepEqual(validateTrack(good), { valid: true, errors: [] });
  assert.equal(isValidTrack(good), true);
  assert.equal(isValidTrack([]), true);
  assert.equal(isValidTrack('nope'), false);

  const bad = (track: unknown): string[] => validateTrack(track).errors;
  assert.ok(bad([kf(0, Number.NaN)]).length > 0, 'NaN value');
  assert.ok(bad([kf(0, Number.POSITIVE_INFINITY)]).length > 0, 'Infinity value');
  assert.ok(bad([kf(-1, 0)]).length > 0, 'negative frame');
  assert.ok(bad([kf(1.5, 0)]).length > 0, 'non-integer frame');
  assert.ok(bad([kf(0, 0), kf(0, 1)]).some((e) => e.includes('duplicates')));
  assert.ok(bad([kf(10, 0), kf(5, 1)]).some((e) => e.includes('out of order')));
  assert.ok(bad([kf(0, 0), kf(10, [1, 2])]).length > 0, 'shape mismatch');
  assert.ok(
    bad([{ frame: 0, value: 0, easing: 'bezier', bezier: [1.2, 0, 0.5, 1] }]).length > 0,
    'bezier x1 out of [0,1]',
  );
  assert.ok(
    bad([{ frame: 0, value: 0, easing: 'bezier', bezier: [0.5, Number.NaN, 0.5, 1] }]).length > 0,
    'bezier NaN handle',
  );
  assert.ok(
    bad([{ frame: 0, value: 0, easing: 'bezier', bezier: [0.5, 0, 0.5] }]).length > 0,
    'bezier wrong length',
  );
  assert.ok(
    bad([{ frame: 0, value: 5, easing: 'linear', spatial: { in: [0, 0], out: [1, 1] } }]).length > 0,
    'spatial on scalar',
  );
  assert.ok(
    bad([{ frame: 0, value: [0, 0], easing: 'linear', spatial: { in: [0], out: [1, 1] } }]).length > 0,
    'spatial handle wrong length',
  );
  assert.ok(bad([{ frame: 0, value: 0, easing: 'bounce' }]).length > 0, 'unknown easing');
  assert.ok(bad([kf(200_000_000, 0)]).length > 0, 'frame beyond bound');
  assert.ok(validateKeyframe(null).length > 0);
  assert.deepEqual(validateKeyframe(kf(3, 4)), []);
});

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

test('keyframes: split linear and hold segments is exact', () => {
  const linear = [kf(0, 0), kf(40, 400), kf(80, 0)];
  assert.ok(splitMaxError(linear, 25) < 1e-12);
  const [left, right] = splitTrackAtFrame(linear, 25);
  approx(evaluateTrack(left, 25, 0), 250);
  approx(evaluateTrack(right, 25, 0), 250);
  assert.deepEqual(left.map((k) => k.frame), [0, 25]);
  assert.deepEqual(right.map((k) => k.frame), [25, 40, 80]);

  const hold = [kf(0, 10, 'hold'), kf(40, 90), kf(80, 0)];
  assert.ok(splitMaxError(hold, 25) < 1e-12);
  const [holdLeft, holdRight] = splitTrackAtFrame(hold, 25);
  approx(evaluateTrack(holdLeft, 39, 0), 10);
  approx(evaluateTrack(holdRight, 39.999, 0), 10);
  approx(evaluateTrack(holdRight, 40, 0), 90);
});

test('keyframes: split bezier segment preserves motion (max error < 1e-6)', () => {
  const ease: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
    kf(100, 100),
    { frame: 160, value: 20, easing: 'bezier', bezier: [0.25, 0.1, 0.25, 1] },
    kf(220, 90),
  ];
  const error = splitMaxError(ease, 37);
  assert.ok(error < 1e-6, `declared bound 1e-6, actual max error ${error}`);
  const [left, right] = splitTrackAtFrame(ease, 37);
  assert.equal(validateTrack(left).valid, true, validateTrack(left).errors.join('; '));
  assert.equal(validateTrack(right).valid, true, validateTrack(right).errors.join('; '));
  approx(evaluateTrack(left, 37, 0), evaluateTrack(ease, 37, 0), 1e-9);
  approx(evaluateTrack(right, 37, 0), evaluateTrack(ease, 37, 0), 1e-9);

  // Overshoot easing (progress leaves [0,1]) also subdivides exactly.
  const overshoot: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [0.34, 1.56, 0.64, 1] },
    kf(100, 100),
  ];
  const overshootError = splitMaxError(overshoot, 63);
  assert.ok(overshootError < 1e-6, `overshoot split error ${overshootError}`);
});

test('keyframes: split extreme bezier handles stays valid via extra keyframes', () => {
  // [1,0,0,1] subdivided at u=0.9 would need an x handle > 1; the split
  // must insert intermediate keyframes instead of emitting invalid handles.
  // Declared bound is looser here because this easing has a vertical
  // tangent at u=0.5, which amplifies solver error.
  const extreme: KeyframeTrack = [
    { frame: 0, value: 0, easing: 'bezier', bezier: [1, 0, 0, 1] },
    kf(100, 100),
  ];
  const [left, right] = splitTrackAtFrame(extreme, 90);
  assert.equal(validateTrack(left).valid, true, validateTrack(left).errors.join('; '));
  assert.equal(validateTrack(right).valid, true, validateTrack(right).errors.join('; '));
  assert.ok(left.length > 2, 'intermediate keyframes should be inserted');
  const error = splitMaxError(extreme, 90);
  assert.ok(error < 5e-3, `declared bound 5e-3, actual max error ${error}`);
});

test('keyframes: split spatial position track preserves the path', () => {
  const track: KeyframeTrack = [
    {
      frame: 0,
      value: [0, 0],
      easing: 'bezier',
      bezier: [0.42, 0, 0.58, 1],
      spatial: { in: [0, 0], out: [0, 120] },
    },
    { frame: 40, value: [160, 40], easing: 'linear', spatial: { in: [-80, 60], out: [0, 0] } },
  ];
  const [left, right] = splitTrackAtFrame(track, 13);
  assert.equal(validateTrack(left).valid, true, validateTrack(left).errors.join('; '));
  assert.equal(validateTrack(right).valid, true, validateTrack(right).errors.join('; '));
  let maxError = 0;
  for (let frame = 0; frame <= 40; frame += 0.31) {
    const original = evaluatePositionTrack(track, frame, [0, 0]);
    const rebuilt = evaluatePositionTrack(frame <= 13 ? left : right, frame, [0, 0]);
    maxError = Math.max(
      maxError,
      Math.abs(original[0] - rebuilt[0]),
      Math.abs(original[1] - rebuilt[1]),
    );
  }
  assert.ok(maxError < 1e-6, `declared bound 1e-6, actual max error ${maxError}`);
});

test('keyframes: split angular track preserves the shortest-path motion', () => {
  const spin: KeyframeTrack = [
    { frame: 0, value: 350, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
    kf(40, 30),
  ];
  const error = splitMaxError(spin, 17, { angular: true });
  assert.ok(error < 1e-6, `angular split error ${error}`);
});

test('keyframes: split at a keyframe / before first / after last / empty', () => {
  const track = [kf(10, 100), kf(20, 200), kf(30, 300)];
  const [atLeft, atRight] = splitTrackAtFrame(track, 20);
  assert.deepEqual(atLeft.map((k) => k.frame), [10, 20]);
  assert.deepEqual(atRight.map((k) => k.frame), [20, 30]);

  const [beforeLeft, beforeRight] = splitTrackAtFrame(track, 4);
  assert.deepEqual(beforeLeft.map((k) => k.frame), [4]);
  approx(evaluateTrack(beforeLeft, 4, 0), 100);
  assert.deepEqual(beforeRight.map((k) => k.frame), [10, 20, 30]);
  approx(evaluateTrack(beforeRight, 15, 0), 150);

  const [afterLeft, afterRight] = splitTrackAtFrame(track, 45);
  assert.deepEqual(afterLeft.map((k) => k.frame), [10, 20, 30]);
  assert.deepEqual(afterRight.map((k) => k.frame), [45]);
  approx(evaluateTrack(afterRight, 45, 0), 300);

  assert.deepEqual(splitTrackAtFrame([], 10), [[], []]);
  assert.throws(() => splitTrackAtFrame(track, 10.5), RangeError);
  assert.throws(() => splitTrackAtFrame(track, -1), RangeError);
});

test('keyframes: split is pure and sides are independent clones', () => {
  const track: KeyframeTrack = [
    { frame: 0, value: [0, 0], easing: 'bezier', bezier: [0.42, 0, 0.58, 1], spatial: { in: [0, 0], out: [0, 50] } },
    { frame: 40, value: [100, 0], easing: 'linear', spatial: { in: [0, 50], out: [0, 0] } },
  ];
  const snapshot = JSON.stringify(track);
  const [left, right] = splitTrackAtFrame(track, 15);
  assert.equal(JSON.stringify(track), snapshot, 'input must not be mutated');
  (left[left.length - 1]!.value as number[])[0] = 9999;
  assert.notEqual((right[0]!.value as number[])[0], 9999);
  assert.equal(JSON.stringify(track), snapshot);
});
