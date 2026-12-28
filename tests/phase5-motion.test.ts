import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cumulativePath, detectSceneCut, downscaleGrayFrame, estimateShift,
  jitterMetric, sceneCutScore, smoothPath, smoothTrack,
  stabilizationCorrections, trackTemplate, validateGrayFrame,
  type GrayFrame, type TrackPoint,
} from '../src/core/motion.js';

/** Deterministic RNG so every run generates identical frames. */
const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const makeFrame = (
  width: number, height: number,
  fill: (x: number, y: number) => number,
): GrayFrame => {
  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data[y * width + x] = fill(x, y);
  }
  return { width, height, data };
};

/** Smooth dark background, clearly unlike the random target texture. */
const background = (width: number, height: number): GrayFrame =>
  makeFrame(width, height, (x, y) => 24 + (x / width) * 24 + (y / height) * 10);

const makePattern = (w: number, h: number, seed: number): Uint8ClampedArray => {
  const rand = mulberry32(seed);
  const pattern = new Uint8ClampedArray(w * h);
  for (let i = 0; i < pattern.length; i++) pattern[i] = Math.floor(rand() * 256);
  return pattern;
};

const paste = (
  frame: GrayFrame, pattern: Uint8ClampedArray, pw: number, ph: number,
  x: number, y: number, scale = 1,
): void => {
  const dw = Math.round(pw * scale);
  const dh = Math.round(ph * scale);
  const data = frame.data as Uint8ClampedArray;
  // Bilinear resampling, as a real camera/optics would render a scaled
  // target; nearest-neighbour would alias the per-pixel random texture.
  for (let dy = 0; dy < dh; dy++) {
    const sy = Math.min(ph - 1, Math.max(0, (dy + 0.5) / scale - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(ph - 1, y0 + 1);
    const fy = sy - y0;
    for (let dx = 0; dx < dw; dx++) {
      const sx = Math.min(pw - 1, Math.max(0, (dx + 0.5) / scale - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(pw - 1, x0 + 1);
      const fx = sx - x0;
      const top = pattern[y0 * pw + x0]! * (1 - fx) + pattern[y0 * pw + x1]! * fx;
      const bottom = pattern[y1 * pw + x0]! * (1 - fx) + pattern[y1 * pw + x1]! * fx;
      data[(y + dy) * frame.width + (x + dx)] = top * (1 - fy) + bottom * fy;
    }
  }
};

const fillRect = (
  frame: GrayFrame, x: number, y: number, w: number, h: number, value: number,
): void => {
  const data = frame.data as Uint8ClampedArray;
  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) data[(y + dy) * frame.width + (x + dx)] = value;
  }
};

const rmsError = (
  points: readonly TrackPoint[], truth: readonly { x: number; y: number }[],
): number => {
  let sumSq = 0;
  points.forEach((p, i) => {
    sumSq += (p.x - truth[i]!.x) ** 2 + (p.y - truth[i]!.y) ** 2;
  });
  return Math.sqrt(sumSq / points.length);
};

test('motion: ZNCC tracking follows a known path within the declared RMS bound', () => {
  const W = 160;
  const H = 120;
  const pw = 28;
  const ph = 20;
  const pattern = makePattern(pw, ph, 7);
  const truth = Array.from({ length: 12 }, (_, i) => ({
    x: 16 + 3 * i,
    y: 48 + Math.round(3 * Math.sin(i * 0.7)),
  }));
  const frames = truth.map((pos) => {
    const frame = background(W, H);
    paste(frame, pattern, pw, ph, pos.x, pos.y);
    return frame;
  });
  const box = { x: truth[0]!.x, y: truth[0]!.y, w: pw, h: ph };
  const points = trackTemplate(frames, box, { searchRadius: 8 });
  const rms = rmsError(points, truth);
  const RMS_BOUND_PX = 0.75;
  console.log(`[phase5-motion] tracking RMS = ${rms.toFixed(3)} px (bound ${RMS_BOUND_PX} px)`);
  assert.equal(points.length, frames.length);
  assert.ok(points.every((p) => !p.lost), 'no frame should be lost');
  assert.ok(points.every((p) => p.confidence > 0.9), 'clean matches stay confident');
  assert.ok(rms < RMS_BOUND_PX, `RMS ${rms} px exceeds bound ${RMS_BOUND_PX} px`);
  // Inputs are not mutated.
  assert.deepEqual(box, { x: truth[0]!.x, y: truth[0]!.y, w: pw, h: ph });
});

test('motion: multi-scale search follows a growing target', () => {
  const pw = 30;
  const ph = 24;
  const pattern = makePattern(pw, ph, 11);
  const scales = [1, 1, 1.1, 1.1];
  const frames = scales.map((scale, i) => {
    const frame = background(160, 120);
    const cx = 70 + 2 * i;
    const cy = 60;
    paste(
      frame, pattern, pw, ph,
      Math.round(cx - (pw * scale) / 2), Math.round(cy - (ph * scale) / 2), scale,
    );
    return frame;
  });
  const points = trackTemplate(
    frames,
    { x: 70 - pw / 2, y: 60 - ph / 2, w: pw, h: ph },
    { searchRadius: 8, scales: [0.9, 1, 1.1] },
  );
  console.log(
    `[phase5-motion] scale track: ${points.map((p) => `${p.scale}@${p.confidence.toFixed(3)}`).join(' ')}`,
  );
  assert.ok(points.every((p) => !p.lost));
  assert.ok(points[3]!.scale >= 1.05, `expected scale ~1.1, got ${points[3]!.scale}`);
  assert.ok(points[3]!.confidence > 0.8);
});

test('motion: full occlusion marks lost, partial drops confidence, then reacquires', () => {
  const pw = 28;
  const ph = 20;
  const pattern = makePattern(pw, ph, 21);
  const truth = Array.from({ length: 8 }, (_, i) => ({ x: 20 + 2 * i, y: 50 }));
  const frames = truth.map((pos, i) => {
    const frame = background(160, 120);
    paste(frame, pattern, pw, ph, pos.x, pos.y);
    if (i === 4) fillRect(frame, pos.x, pos.y, pw, ph, 128); // full occlusion
    if (i === 5) fillRect(frame, pos.x + pw / 2, pos.y, pw / 2, ph, 128); // half
    return frame;
  });
  const points = trackTemplate(
    frames, { x: truth[0]!.x, y: truth[0]!.y, w: pw, h: ph }, { searchRadius: 10 },
  );
  console.log(
    `[phase5-motion] occlusion confidences: ${points.map((p) => p.confidence.toFixed(3)).join(' ')}` +
    ` lost: ${points.map((p) => (p.lost ? '1' : '0')).join('')}`,
  );
  assert.equal(points[4]!.lost, true, 'fully occluded frame must be lost');
  assert.ok(points[4]!.confidence < 0.6);
  assert.ok(
    points[5]!.confidence < 0.9 && points[5]!.confidence < points[3]!.confidence,
    `partial occlusion should lower confidence, got ${points[5]!.confidence}`,
  );
  assert.equal(points[6]!.lost, false, 'target reacquired after occlusion');
  assert.ok(Math.abs(points[6]!.x - truth[6]!.x) < 1);
  assert.equal(points[7]!.lost, false);

  // smoothTrack interpolates the lost point but keeps its flag/confidence.
  const smoothed = smoothTrack(points, 3);
  assert.equal(smoothed[4]!.lost, true);
  assert.equal(smoothed[4]!.confidence, points[4]!.confidence);
  assert.ok(
    Math.abs(smoothed[4]!.x - truth[4]!.x) < 1.5,
    `interpolated x ${smoothed[4]!.x} vs truth ${truth[4]!.x}`,
  );
});

test('motion: estimateShift recovers a known displacement', () => {
  const W = 128;
  const H = 96;
  const rand = mulberry32(3);
  const a = makeFrame(W, H, () => Math.floor(rand() * 256));
  const dx = 5;
  const dy = -3;
  const b = makeFrame(W, H, (x, y) => {
    const sx = x - dx;
    const sy = y - dy;
    return sx >= 0 && sx < W && sy >= 0 && sy < H ? a.data[sy * W + sx]! : 0;
  });
  const shift = estimateShift(a, b, { maxShift: 12 });
  console.log(
    `[phase5-motion] shift estimate dx=${shift.dx.toFixed(3)} dy=${shift.dy.toFixed(3)}` +
    ` confidence=${shift.confidence.toFixed(3)} (truth dx=${dx} dy=${dy})`,
  );
  assert.ok(Math.abs(shift.dx - dx) < 0.6, `dx ${shift.dx}`);
  assert.ok(Math.abs(shift.dy - dy) < 0.6, `dy ${shift.dy}`);
  assert.ok(shift.confidence > 0.95);

  const identity = estimateShift(a, a, { maxShift: 12 });
  assert.ok(Math.abs(identity.dx) < 0.6 && Math.abs(identity.dy) < 0.6);
  assert.ok(identity.confidence > 0.99);

  // Flat frames have nothing to match: zero shift, zero confidence, no throw.
  const flat = makeFrame(W, H, () => 100);
  assert.deepEqual(estimateShift(flat, flat), { dx: 0, dy: 0, confidence: 0 });
});

test('motion: scene-cut score separates cuts from shifts and noise', () => {
  const W = 128;
  const H = 96;
  const dark = makeFrame(W, H, (x, y) => 20 + (x / W) * 30 + (y / H) * 10);
  const bright = makeFrame(W, H, (x, y) => 240 - (x / W) * 30 - (y / H) * 10);
  const rand = mulberry32(9);
  const noisy = makeFrame(
    W, H, (x, y) => dark.data[y * W + x]! + Math.floor(rand() * 7) - 3,
  );
  const cutScore = sceneCutScore(dark, bright);
  const noiseScore = sceneCutScore(dark, noisy);
  console.log(
    `[phase5-motion] scene-cut scores: cut=${cutScore.toFixed(3)} noise=${noiseScore.toFixed(3)}`,
  );
  assert.ok(cutScore > 0.35, `cut score ${cutScore}`);
  assert.equal(detectSceneCut(dark, bright), true);
  assert.ok(noiseScore < 0.1, `noise score ${noiseScore}`);
  assert.equal(detectSceneCut(dark, noisy), false);
  assert.equal(sceneCutScore(dark, dark), 0);
});

test('motion: stabilization measurably reduces jitter, strength scales corrections', () => {
  // Steady pan (dx=2) plus alternating shake: the classic stabilization case.
  const shifts = Array.from({ length: 40 }, (_, i) => ({
    dx: 2 + (i % 2 === 0 ? 1.5 : -1.5),
    dy: i % 2 === 0 ? 1 : -1,
  }));
  const result = stabilizationCorrections(shifts, { strength: 1, window: 9 });
  console.log(
    `[phase5-motion] jitter before=${result.jitterBefore.toFixed(3)}` +
    ` after=${result.jitterAfter.toFixed(3)} px/frame^2`,
  );
  assert.equal(result.path.length, shifts.length + 1);
  assert.deepEqual(result.path[0], { x: 0, y: 0 });
  assert.ok(Math.abs(result.path[40]!.x - 80) < 1e-9, 'pan accumulates to 80 px');
  assert.ok(result.jitterAfter < result.jitterBefore * 0.5,
    `jitter ${result.jitterBefore} -> ${result.jitterAfter} should at least halve`);

  const off = stabilizationCorrections(shifts, { strength: 0, window: 9 });
  assert.ok(off.corrections.every((c) => c.x === 0 && c.y === 0));
  assert.equal(off.jitterAfter, off.jitterBefore);

  const half = stabilizationCorrections(shifts, { strength: 0.5, window: 9 });
  const mid = 20;
  assert.ok(Math.abs(half.corrections[mid]!.x - result.corrections[mid]!.x / 2) < 1e-9);
  assert.ok(half.jitterAfter < half.jitterBefore);

  // Strength above 1 is clamped, not amplified.
  const clamped = stabilizationCorrections(shifts, { strength: 5, window: 9 });
  assert.deepEqual(clamped.corrections, result.corrections);

  // A constant-velocity path has no jitter; smoothing keeps it straight.
  const straight = cumulativePath(Array.from({ length: 10 }, () => ({ dx: 3, dy: -1 })));
  assert.equal(jitterMetric(straight), 0);
  const smoothed = smoothPath(straight, 5);
  assert.ok(Math.abs(smoothed[5]!.x - straight[5]!.x) < 1e-9);
});

test('motion: smoothTrack reduces jitter and preserves lost flags', () => {
  const points: TrackPoint[] = Array.from({ length: 12 }, (_, i) => ({
    frame: i,
    x: i * 4 + (i % 2 === 0 ? 2 : -2),
    y: 10,
    scale: 1,
    confidence: i === 5 ? 0.2 : 0.95,
    lost: i === 5,
  }));
  const smoothed = smoothTrack(points, 5);
  const deviation = (pts: readonly TrackPoint[]): number => {
    let sumSq = 0;
    let n = 0;
    for (let i = 2; i <= 9; i++) {
      if (pts[i]!.lost) continue;
      sumSq += (pts[i]!.x - i * 4) ** 2;
      n++;
    }
    return Math.sqrt(sumSq / n);
  };
  console.log(
    `[phase5-motion] smoothTrack deviation ${deviation(points).toFixed(3)}` +
    ` -> ${deviation(smoothed).toFixed(3)} px`,
  );
  assert.ok(deviation(smoothed) < deviation(points));
  assert.equal(smoothed[5]!.lost, true);
  assert.equal(smoothed[5]!.confidence, 0.2);
  assert.ok(Math.abs(smoothed[5]!.x - 20) < 2, 'lost point interpolated near the path');
  // Original points untouched.
  assert.equal(points[5]!.x, 18);
});

test('motion: large frames track through the internal downscale', () => {
  const pw = 56;
  const ph = 40;
  const pattern = makePattern(pw, ph, 5);
  const truth = Array.from({ length: 6 }, (_, i) => ({ x: 100 + 6 * i, y: 280 + 2 * i }));
  const frames = truth.map((pos) => {
    const frame = background(800, 600);
    paste(frame, pattern, pw, ph, pos.x, pos.y);
    return frame;
  });
  const down = downscaleGrayFrame(frames[0]!, 480);
  assert.equal(down.factor, 2);
  const points = trackTemplate(
    frames, { x: truth[0]!.x, y: truth[0]!.y, w: pw, h: ph }, { searchRadius: 16 },
  );
  const rms = rmsError(points, truth);
  console.log(`[phase5-motion] downscaled (x2) tracking RMS = ${rms.toFixed(3)} px`);
  assert.ok(points.every((p) => !p.lost));
  assert.ok(rms < 2.5, `downscaled RMS ${rms} px`);
});

test('motion: corrupt frames and options are rejected', () => {
  const good = background(64, 48);
  assert.throws(
    () => validateGrayFrame({ width: 64, height: 48, data: new Uint8ClampedArray(10) }),
    RangeError,
  );
  assert.throws(
    () => validateGrayFrame({ width: 0, height: 48, data: new Uint8ClampedArray(0) }),
    RangeError,
  );
  assert.throws(
    () => validateGrayFrame({ width: 4.5, height: 48, data: new Uint8ClampedArray(216) }),
    RangeError,
  );
  const nanData = new Float32Array(64 * 48).fill(10);
  nanData[100] = Number.NaN;
  assert.throws(
    () => validateGrayFrame({ width: 64, height: 48, data: nanData }),
    RangeError,
  );
  assert.throws(
    () => validateGrayFrame({ width: 2, height: 2, data: [1, 2, 3, 4] as never }),
    TypeError,
  );

  assert.throws(() => trackTemplate([], { x: 0, y: 0, w: 8, h: 8 }), RangeError);
  assert.throws(
    () => trackTemplate([good], { x: 60, y: 0, w: 28, h: 20 }), RangeError,
    'box outside the frame',
  );
  const flat = makeFrame(64, 48, () => 90);
  assert.throws(
    () => trackTemplate([flat, flat], { x: 10, y: 10, w: 20, h: 16 }), RangeError,
    'flat template has no texture',
  );
  assert.throws(
    () => trackTemplate([good, background(32, 48)], { x: 4, y: 4, w: 20, h: 16 }),
    RangeError, 'mismatched frame dimensions',
  );
  const pattern = makePattern(20, 16, 4);
  const textured = background(64, 48);
  paste(textured, pattern, 20, 16, 10, 10);
  assert.throws(
    () => trackTemplate([textured], { x: 10, y: 10, w: 20, h: 16 }, { scales: [3] }),
    RangeError,
  );
  assert.throws(
    () => trackTemplate([textured], { x: 10, y: 10, w: 20, h: 16 }, { searchRadius: -1 }),
    RangeError,
  );

  assert.throws(() => estimateShift(good, background(32, 48)), RangeError);
  assert.throws(() => sceneCutScore(good, background(64, 24)), RangeError);
  assert.throws(() => detectSceneCut(good, good, 2), RangeError);
  assert.throws(() => cumulativePath([{ dx: Number.NaN, dy: 0 }]), RangeError);
  assert.throws(
    () => stabilizationCorrections([{ dx: 1, dy: 0 }], { strength: Number.NaN }),
    RangeError,
  );
  assert.throws(() => smoothTrack([], 0), RangeError);
});
