/**
 * Pure motion math for YOUS-PRO Studio 5.0 (phase 5): template tracking,
 * frame-to-frame shift estimation, scene-cut detection, and camera-path
 * stabilization. No I/O, no dependencies, inputs are never mutated.
 *
 * Frames are single-channel grayscale. `Uint8ClampedArray` data is 0..255.
 * `Float32Array` data is expected on the same 0..255 scale, except in
 * `sceneCutScore`, where a Float32 frame whose maximum is <= 1.5 is treated
 * as normalized 0..1 and scaled by 255 (ZNCC itself is scale-invariant, so
 * tracking/shift do not care).
 *
 * Performance bounds:
 * - Frames larger than `maxDimension` (default 480 px on the long side) are
 *   box-average downscaled by an integer factor before matching; returned
 *   coordinates are mapped back to original frame pixels. Position
 *   quantization is therefore roughly `factor` px, partially recovered by
 *   parabolic sub-pixel refinement of the correlation peak.
 * - The template is sampled on a grid of at most 64x64 points (tracking) or
 *   96x96 points (shift), so one candidate evaluation costs at most ~4k/~9k
 *   multiply-adds. Tracking a frame costs roughly
 *   `scales * (2*searchRadius+1)^2 * gridPoints`; with the defaults
 *   (3 scales, radius 16 at working resolution) that is ~13M operations.
 *   Callers tracking large motions should raise `searchRadius` knowingly or
 *   lower `maxDimension`.
 * - `sceneCutScore` is O(pixels) with stride sampling above ~1M pixels.
 *
 * Corrupt input (non-integer/non-positive dimensions, data length mismatch,
 * non-finite Float32 samples, absurd sizes) is rejected with TypeError /
 * RangeError instead of producing silent garbage.
 */

export interface GrayFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray | Float32Array;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TrackPoint {
  /** Index into the frames array passed to `trackTemplate`. */
  frame: number;
  /** Top-left corner of the tracked box, original frame pixels. */
  x: number;
  y: number;
  /** Box size relative to the initial box (1 = initial size). */
  scale: number;
  /** 0..1, the clamped ZNCC peak. Frame 0 is 1 by definition. */
  confidence: number;
  /** True when confidence fell below the threshold (e.g. occlusion). */
  lost: boolean;
}

export interface TrackOptions {
  /** Search radius around the previous position, original frame pixels. Default 16. */
  searchRadius?: number;
  /** Candidate scales relative to the initial box. Default [0.9, 1, 1.1]. */
  scales?: readonly number[];
  /** Confidence below this marks the point lost. Default 0.6. */
  confidenceThreshold?: number;
  /** Long-side cap for the internal working resolution. Default 480. */
  maxDimension?: number;
  /**
   * Template adaptation rate 0..1. Default 0 (template fixed from frame 0,
   * which is occlusion-safe). When > 0, accepted matches blend into the
   * template; lost frames never update it.
   */
  templateUpdate?: number;
}

export interface ShiftEstimate {
  /** Content displacement from frame a to frame b, original frame pixels. */
  dx: number;
  dy: number;
  /** 0..1, the clamped ZNCC peak. 0 when the central region is flat. */
  confidence: number;
}

export interface ShiftOptions {
  /** Maximum absolute shift searched, original frame pixels. Default 16. */
  maxShift?: number;
  /** Long-side cap for the internal working resolution. Default 480. */
  maxDimension?: number;
}

export interface PathPoint {
  x: number;
  y: number;
}

export interface StabilizeOptions {
  /** 0..1, clamped. 1 = follow the smoothed path fully. Default 1. */
  strength?: number;
  /** Gaussian smoothing window in frames (odd). Default 9. */
  window?: number;
}

export interface StabilizationResult {
  /** Cumulative camera path, length = shifts.length + 1, starting at (0,0). */
  path: PathPoint[];
  smoothedPath: PathPoint[];
  /** Per-frame correction to apply, same length as `path`. */
  corrections: PathPoint[];
  /** path + corrections. */
  correctedPath: PathPoint[];
  jitterBefore: number;
  jitterAfter: number;
}

const MAX_SIDE = 16384;
const MAX_PIXELS = 100_000_000;
const TRACK_GRID = 64;
const SHIFT_GRID = 96;
const EPS = 1e-9;

const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/** Throws TypeError/RangeError on any structurally corrupt frame. */
export function validateGrayFrame(frame: GrayFrame, name = 'frame'): void {
  if (frame === null || typeof frame !== 'object') {
    throw new TypeError(`${name}: expected a GrayFrame object`);
  }
  const { width, height, data } = frame;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`${name}: width/height must be positive integers, got ${width}x${height}`);
  }
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new RangeError(`${name}: dimensions ${width}x${height} exceed supported limits`);
  }
  if (!(data instanceof Uint8ClampedArray) && !(data instanceof Float32Array)) {
    throw new TypeError(`${name}: data must be Uint8ClampedArray or Float32Array`);
  }
  if (data.length !== width * height) {
    throw new RangeError(
      `${name}: data length ${data.length} does not match ${width}x${height}=${width * height}`,
    );
  }
  if (data instanceof Float32Array) {
    for (let i = 0; i < data.length; i++) {
      if (!Number.isFinite(data[i]!)) {
        throw new RangeError(`${name}: non-finite sample at index ${i}`);
      }
    }
  }
}

function validateMaxDimension(value: number | undefined): number {
  const maxDimension = value ?? 480;
  if (!isFiniteNumber(maxDimension) || maxDimension < 32) {
    throw new RangeError(`maxDimension must be a finite number >= 32, got ${value}`);
  }
  return Math.floor(maxDimension);
}

export interface DownscaledFrame {
  frame: GrayFrame;
  /** Integer factor applied; 1 when the frame already fit. */
  factor: number;
}

/**
 * Box-average downscale so the long side fits `maxDimension`. Returns the
 * original frame (factor 1) when it already fits. Coordinates in the
 * downscaled frame multiply by `factor` to return to original pixels.
 */
export function downscaleGrayFrame(frame: GrayFrame, maxDimension = 480): DownscaledFrame {
  validateGrayFrame(frame);
  const cap = validateMaxDimension(maxDimension);
  const longSide = Math.max(frame.width, frame.height);
  if (longSide <= cap) return { frame, factor: 1 };
  const factor = Math.ceil(longSide / cap);
  const w = Math.ceil(frame.width / factor);
  const h = Math.ceil(frame.height / factor);
  const out = new Float32Array(w * h);
  const { width: sw, height: sh, data } = frame;
  for (let y = 0; y < h; y++) {
    const y0 = y * factor;
    const y1 = Math.min(y0 + factor, sh);
    for (let x = 0; x < w; x++) {
      const x0 = x * factor;
      const x1 = Math.min(x0 + factor, sw);
      let sum = 0;
      for (let sy = y0; sy < y1; sy++) {
        const row = sy * sw;
        for (let sx = x0; sx < x1; sx++) sum += data[row + sx]!;
      }
      out[y * w + x] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return { frame: { width: w, height: h, data: out }, factor };
}

/** Bilinear sample with edge clamping. Coordinates are pixel centers. */
function sampleBilinear(frame: GrayFrame, x: number, y: number): number {
  const cx = clamp(x, 0, frame.width - 1);
  const cy = clamp(y, 0, frame.height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, frame.width - 1);
  const y1 = Math.min(y0 + 1, frame.height - 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const d = frame.data;
  const w = frame.width;
  const top = d[y0 * w + x0]! * (1 - fx) + d[y0 * w + x1]! * fx;
  const bottom = d[y1 * w + x0]! * (1 - fx) + d[y1 * w + x1]! * fx;
  return top * (1 - fy) + bottom * fy;
}

/**
 * Resample the box (x,y,w,h) onto a gw x gh grid in `out`. This is how
 * multi-scale candidates are compared against a fixed-size template: the
 * candidate box is larger/smaller, the sampled grid is always the same.
 */
function extractGrid(
  frame: GrayFrame, x: number, y: number, w: number, h: number,
  gw: number, gh: number, out: Float32Array,
): void {
  for (let gy = 0; gy < gh; gy++) {
    const sy = y + ((gy + 0.5) * h) / gh - 0.5;
    const row = gy * gw;
    for (let gx = 0; gx < gw; gx++) {
      const sx = x + ((gx + 0.5) * w) / gw - 0.5;
      out[row + gx] = sampleBilinear(frame, sx, sy);
    }
  }
}

interface TemplateStats {
  centered: Float32Array;
  norm: number;
}

function templateStats(template: Float32Array): TemplateStats {
  let mean = 0;
  for (let i = 0; i < template.length; i++) mean += template[i]!;
  mean /= template.length;
  const centered = new Float32Array(template.length);
  let sumSq = 0;
  for (let i = 0; i < template.length; i++) {
    const c = template[i]! - mean;
    centered[i] = c;
    sumSq += c * c;
  }
  return { centered, norm: Math.sqrt(sumSq) };
}

/** Zero-mean normalized cross-correlation in [-1, 1]; flat patch -> -1. */
function zncc(stats: TemplateStats, patch: Float32Array): number {
  let mean = 0;
  for (let i = 0; i < patch.length; i++) mean += patch[i]!;
  mean /= patch.length;
  let num = 0;
  let sumSq = 0;
  for (let i = 0; i < patch.length; i++) {
    const c = patch[i]! - mean;
    num += c * stats.centered[i]!;
    sumSq += c * c;
  }
  const denom = stats.norm * Math.sqrt(sumSq);
  if (denom < EPS) return -1;
  return clamp(num / denom, -1, 1);
}

/** Parabolic peak offset in [-0.5, 0.5] from three correlation samples. */
function parabolicOffset(sMinus: number, s0: number, sPlus: number): number {
  const denom = sMinus - 2 * s0 + sPlus;
  if (denom >= -EPS) return 0;
  return clamp((0.5 * (sMinus - sPlus)) / denom, -0.5, 0.5);
}

/**
 * Track a textured box through `frames` by ZNCC template matching.
 *
 * The template is taken from frame 0 at `initialBox` (which must lie fully
 * inside the frame and contain texture; a flat template throws). Each later
 * frame is searched around the previous accepted position over integer
 * offsets and every candidate scale (candidate boxes keep the previous
 * center), then refined to sub-pixel accuracy parabolically. When the best
 * confidence is below `confidenceThreshold` the point is marked `lost`,
 * holds the previous position/scale, and the next frame searches around
 * that held position so the target can be reacquired after occlusion.
 * The target must remain fully inside the frame to be matched.
 */
export function trackTemplate(
  frames: readonly GrayFrame[],
  initialBox: Box,
  opts: TrackOptions = {},
): TrackPoint[] {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new RangeError('trackTemplate: frames must be a non-empty array');
  }
  frames.forEach((f, i) => validateGrayFrame(f, `frames[${i}]`));
  const first = frames[0]!;
  for (let i = 1; i < frames.length; i++) {
    if (frames[i]!.width !== first.width || frames[i]!.height !== first.height) {
      throw new RangeError(`trackTemplate: frames[${i}] dimensions differ from frames[0]`);
    }
  }
  if (
    !isFiniteNumber(initialBox?.x) || !isFiniteNumber(initialBox?.y) ||
    !isFiniteNumber(initialBox?.w) || !isFiniteNumber(initialBox?.h) ||
    initialBox.w < 4 || initialBox.h < 4 ||
    initialBox.x < 0 || initialBox.y < 0 ||
    initialBox.x + initialBox.w > first.width ||
    initialBox.y + initialBox.h > first.height
  ) {
    throw new RangeError(
      `trackTemplate: initialBox must be >= 4x4 and fully inside the frame, got ${JSON.stringify(initialBox)}`,
    );
  }
  const searchRadius = opts.searchRadius ?? 16;
  if (!isFiniteNumber(searchRadius) || searchRadius < 0 || searchRadius > 512) {
    throw new RangeError(`trackTemplate: searchRadius must be within 0..512, got ${searchRadius}`);
  }
  const threshold = opts.confidenceThreshold ?? 0.6;
  if (!isFiniteNumber(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError(`trackTemplate: confidenceThreshold must be within 0..1, got ${threshold}`);
  }
  const updateAlpha = opts.templateUpdate ?? 0;
  if (!isFiniteNumber(updateAlpha) || updateAlpha < 0 || updateAlpha > 1) {
    throw new RangeError(`trackTemplate: templateUpdate must be within 0..1, got ${updateAlpha}`);
  }
  const rawScales = opts.scales ?? [0.9, 1, 1.1];
  if (!Array.isArray(rawScales) || rawScales.length === 0 || rawScales.length > 7) {
    throw new RangeError('trackTemplate: scales must contain 1..7 entries');
  }
  const scales: number[] = [];
  for (const s of rawScales) {
    if (!isFiniteNumber(s) || s < 0.5 || s > 2) {
      throw new RangeError(`trackTemplate: each scale must be within 0.5..2, got ${s}`);
    }
    if (!scales.includes(s)) scales.push(s);
  }
  const maxDimension = validateMaxDimension(opts.maxDimension);

  const work = frames.map((f) => downscaleGrayFrame(f, maxDimension));
  const factor = work[0]!.factor;
  const wf = work.map((d) => d.frame);
  const W = wf[0]!.width;
  const H = wf[0]!.height;

  // Working-resolution box geometry.
  const bw = initialBox.w / factor;
  const bh = initialBox.h / factor;
  const gw = clamp(Math.round(bw), 2, TRACK_GRID);
  const gh = clamp(Math.round(bh), 2, TRACK_GRID);
  const template = new Float32Array(gw * gh);
  extractGrid(wf[0]!, initialBox.x / factor, initialBox.y / factor, bw, bh, gw, gh, template);
  let stats = templateStats(template);
  if (stats.norm < EPS) {
    throw new RangeError('trackTemplate: initialBox contains no texture (flat template)');
  }
  const patch = new Float32Array(gw * gh);
  const workRadius = searchRadius === 0 ? 0 : Math.max(1, Math.ceil(searchRadius / factor));

  const points: TrackPoint[] = [{
    frame: 0, x: initialBox.x, y: initialBox.y, scale: 1, confidence: 1, lost: false,
  }];
  // Previous accepted center/size in working coordinates.
  let prevCx = (initialBox.x + initialBox.w / 2) / factor;
  let prevCy = (initialBox.y + initialBox.h / 2) / factor;
  let prevScale = 1;

  const scoreAt = (
    frame: GrayFrame, cx: number, cy: number, scale: number,
  ): number | null => {
    const cw = bw * scale;
    const ch = bh * scale;
    const x = cx - cw / 2;
    const y = cy - ch / 2;
    if (x < -EPS || y < -EPS || x + cw > W + EPS || y + ch > H + EPS) return null;
    extractGrid(frame, x, y, cw, ch, gw, gh, patch);
    return zncc(stats, patch);
  };

  for (let i = 1; i < wf.length; i++) {
    const frame = wf[i]!;
    let bestScore = -Infinity;
    let bestDx = 0;
    let bestDy = 0;
    let bestScale = prevScale;
    for (const scale of scales) {
      for (let dy = -workRadius; dy <= workRadius; dy++) {
        for (let dx = -workRadius; dx <= workRadius; dx++) {
          const score = scoreAt(frame, prevCx + dx, prevCy + dy, scale);
          if (score !== null && score > bestScore) {
            bestScore = score;
            bestDx = dx;
            bestDy = dy;
            bestScale = scale;
          }
        }
      }
    }
    const confidence = bestScore === -Infinity ? 0 : clamp(bestScore, 0, 1);
    if (bestScore === -Infinity || confidence < threshold) {
      // Hold the previous position so reacquisition searches the same area.
      points.push({
        frame: i,
        x: (prevCx - (bw * prevScale) / 2) * factor,
        y: (prevCy - (bh * prevScale) / 2) * factor,
        scale: prevScale,
        confidence,
        lost: true,
      });
      continue;
    }
    // Sub-pixel refinement along each axis at the winning scale.
    const sXm = scoreAt(frame, prevCx + bestDx - 1, prevCy + bestDy, bestScale);
    const sXp = scoreAt(frame, prevCx + bestDx + 1, prevCy + bestDy, bestScale);
    const sYm = scoreAt(frame, prevCx + bestDx, prevCy + bestDy - 1, bestScale);
    const sYp = scoreAt(frame, prevCx + bestDx, prevCy + bestDy + 1, bestScale);
    const subX = sXm !== null && sXp !== null ? parabolicOffset(sXm, bestScore, sXp) : 0;
    const subY = sYm !== null && sYp !== null ? parabolicOffset(sYm, bestScore, sYp) : 0;
    prevCx += bestDx + subX;
    prevCy += bestDy + subY;
    prevScale = bestScale;
    if (updateAlpha > 0) {
      const cw = bw * bestScale;
      const ch = bh * bestScale;
      extractGrid(frame, prevCx - cw / 2, prevCy - ch / 2, cw, ch, gw, gh, patch);
      const blended = new Float32Array(template.length);
      for (let k = 0; k < template.length; k++) {
        blended[k] = template[k]! * (1 - updateAlpha) + patch[k]! * updateAlpha;
      }
      const blendedStats = templateStats(blended);
      if (blendedStats.norm >= EPS) {
        template.set(blended);
        stats = blendedStats;
      }
    }
    points.push({
      frame: i,
      x: (prevCx - (bw * prevScale) / 2) * factor,
      y: (prevCy - (bh * prevScale) / 2) * factor,
      scale: prevScale,
      confidence,
      lost: false,
    });
  }
  return points;
}

function validateWindow(window: number, name: string): number {
  if (!Number.isInteger(window) || window < 1) {
    throw new RangeError(`${name}: window must be a positive integer, got ${window}`);
  }
  return window % 2 === 0 ? window + 1 : window;
}

function gaussianWeights(window: number): number[] {
  const half = Math.floor(window / 2);
  const sigma = Math.max(1, window / 3);
  const weights: number[] = [];
  for (let d = -half; d <= half; d++) {
    weights.push(Math.exp(-(d * d) / (2 * sigma * sigma)));
  }
  return weights;
}

function smoothPositions(positions: readonly PathPoint[], window: number): PathPoint[] {
  const w = validateWindow(window, 'smooth');
  if (w === 1 || positions.length === 0) return positions.map((p) => ({ x: p.x, y: p.y }));
  const weights = gaussianWeights(w);
  const half = Math.floor(w / 2);
  return positions.map((_, i) => {
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (let d = -half; d <= half; d++) {
      const j = i + d;
      if (j < 0 || j >= positions.length) continue;
      const weight = weights[d + half]!;
      sx += positions[j]!.x * weight;
      sy += positions[j]!.y * weight;
      sw += weight;
    }
    return { x: sx / sw, y: sy / sw };
  });
}

/**
 * Post-process a track: lost positions are first filled by linear
 * interpolation between the nearest accepted neighbours (ends hold the
 * nearest accepted position), then all positions are Gaussian-smoothed.
 * `lost`, `confidence`, `frame`, and `scale` are preserved exactly; only
 * x/y change. If every point is lost, positions are returned unchanged.
 */
export function smoothTrack(points: readonly TrackPoint[], window = 5): TrackPoint[] {
  validateWindow(window, 'smoothTrack');
  const filled: PathPoint[] = points.map((p) => ({ x: p.x, y: p.y }));
  const good = points.map((p, i) => (p.lost ? -1 : i)).filter((i) => i >= 0);
  if (good.length === 0) return points.map((p) => ({ ...p }));
  for (let i = 0; i < points.length; i++) {
    if (!points[i]!.lost) continue;
    const before = [...good].reverse().find((g) => g < i);
    const after = good.find((g) => g > i);
    if (before !== undefined && after !== undefined) {
      const t = (i - before) / (after - before);
      filled[i] = {
        x: points[before]!.x + (points[after]!.x - points[before]!.x) * t,
        y: points[before]!.y + (points[after]!.y - points[before]!.y) * t,
      };
    } else {
      const src = points[(before ?? after)!]!;
      filled[i] = { x: src.x, y: src.y };
    }
  }
  const smoothed = smoothPositions(filled, window);
  return points.map((p, i) => ({ ...p, x: smoothed[i]!.x, y: smoothed[i]!.y }));
}

/**
 * Estimate the global content shift from frame `a` to frame `b` by ZNCC
 * block matching of the central half of `a` against `b`. Positive dx means
 * content moved right. The search range is clamped to the margin around
 * the central block. A flat central region yields {dx:0, dy:0,
 * confidence:0} rather than throwing, so stabilization can skip the frame.
 */
export function estimateShift(a: GrayFrame, b: GrayFrame, opts: ShiftOptions = {}): ShiftEstimate {
  validateGrayFrame(a, 'a');
  validateGrayFrame(b, 'b');
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`estimateShift: frame dimensions differ (${a.width}x${a.height} vs ${b.width}x${b.height})`);
  }
  const maxShift = opts.maxShift ?? 16;
  if (!isFiniteNumber(maxShift) || maxShift < 0 || maxShift > 1024) {
    throw new RangeError(`estimateShift: maxShift must be within 0..1024, got ${maxShift}`);
  }
  const maxDimension = validateMaxDimension(opts.maxDimension);
  const da = downscaleGrayFrame(a, maxDimension);
  const db = downscaleGrayFrame(b, maxDimension);
  const factor = da.factor;
  const fa = da.frame;
  const fb = db.frame;

  const tw = Math.max(4, Math.floor(fa.width / 2));
  const th = Math.max(4, Math.floor(fa.height / 2));
  const ox = Math.floor((fa.width - tw) / 2);
  const oy = Math.floor((fa.height - th) / 2);
  const gw = clamp(Math.round(tw), 2, SHIFT_GRID);
  const gh = clamp(Math.round(th), 2, SHIFT_GRID);
  const template = new Float32Array(gw * gh);
  extractGrid(fa, ox, oy, tw, th, gw, gh, template);
  const stats = templateStats(template);
  if (stats.norm < EPS) return { dx: 0, dy: 0, confidence: 0 };

  const marginX = Math.min(ox, fa.width - ox - tw);
  const marginY = Math.min(oy, fa.height - oy - th);
  const rangeX = Math.min(Math.ceil(maxShift / factor), marginX);
  const rangeY = Math.min(Math.ceil(maxShift / factor), marginY);
  const patch = new Float32Array(gw * gh);
  const scoreAt = (dx: number, dy: number): number => {
    extractGrid(fb, ox + dx, oy + dy, tw, th, gw, gh, patch);
    return zncc(stats, patch);
  };

  let bestScore = -Infinity;
  let bestDx = 0;
  let bestDy = 0;
  for (let dy = -rangeY; dy <= rangeY; dy++) {
    for (let dx = -rangeX; dx <= rangeX; dx++) {
      const score = scoreAt(dx, dy);
      if (score > bestScore) {
        bestScore = score;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  const subX = bestDx > -marginX && bestDx < marginX
    ? parabolicOffset(scoreAt(bestDx - 1, bestDy), bestScore, scoreAt(bestDx + 1, bestDy))
    : 0;
  const subY = bestDy > -marginY && bestDy < marginY
    ? parabolicOffset(scoreAt(bestDx, bestDy - 1), bestScore, scoreAt(bestDx, bestDy + 1))
    : 0;
  return {
    dx: (bestDx + subX) * factor,
    dy: (bestDy + subY) * factor,
    confidence: clamp(bestScore, 0, 1),
  };
}

/** 255 for normalized Float32 frames (max <= 1.5), else 1. */
function valueScale(frame: GrayFrame): number {
  if (!(frame.data instanceof Float32Array)) return 1;
  let max = -Infinity;
  for (let i = 0; i < frame.data.length; i++) {
    if (frame.data[i]! > max) max = frame.data[i]!;
  }
  return max <= 1.5 ? 255 : 1;
}

/**
 * Scene-cut score in 0..1 combining a 32-bin histogram distance (weight
 * 0.7) with normalized mean absolute difference (weight 0.3). Identical or
 * merely shifted frames score near 0; unrelated scenes score high.
 * Frames must share dimensions.
 */
export function sceneCutScore(a: GrayFrame, b: GrayFrame): number {
  validateGrayFrame(a, 'a');
  validateGrayFrame(b, 'b');
  if (a.width !== b.width || a.height !== b.height) {
    throw new RangeError(`sceneCutScore: frame dimensions differ (${a.width}x${a.height} vs ${b.width}x${b.height})`);
  }
  const scaleA = valueScale(a);
  const scaleB = valueScale(b);
  const pixels = a.width * a.height;
  const stride = Math.max(1, Math.ceil(pixels / 1_000_000));
  const bins = 32;
  const histA = new Float64Array(bins);
  const histB = new Float64Array(bins);
  let madSum = 0;
  let count = 0;
  for (let i = 0; i < pixels; i += stride) {
    const va = clamp(a.data[i]! * scaleA, 0, 255);
    const vb = clamp(b.data[i]! * scaleB, 0, 255);
    histA[Math.min(bins - 1, Math.floor(va / (256 / bins)))]! += 1;
    histB[Math.min(bins - 1, Math.floor(vb / (256 / bins)))]! += 1;
    madSum += Math.abs(va - vb);
    count++;
  }
  let histDist = 0;
  for (let k = 0; k < bins; k++) {
    histDist += Math.abs(histA[k]! / count - histB[k]! / count);
  }
  histDist /= 2;
  const madNorm = madSum / count / 255;
  return clamp(0.7 * histDist + 0.3 * madNorm, 0, 1);
}

/** True when `sceneCutScore(a, b)` reaches `threshold` (default 0.35). */
export function detectSceneCut(a: GrayFrame, b: GrayFrame, threshold = 0.35): boolean {
  if (!isFiniteNumber(threshold) || threshold < 0 || threshold > 1) {
    throw new RangeError(`detectSceneCut: threshold must be within 0..1, got ${threshold}`);
  }
  return sceneCutScore(a, b) >= threshold;
}

function validatePath(path: readonly PathPoint[], name: string): void {
  if (!Array.isArray(path)) throw new TypeError(`${name}: expected an array of points`);
  path.forEach((p, i) => {
    if (!isFiniteNumber(p?.x) || !isFiniteNumber(p?.y)) {
      throw new RangeError(`${name}[${i}]: x/y must be finite numbers`);
    }
  });
}

/** Cumulative camera path from per-frame shifts, starting at (0,0). */
export function cumulativePath(shifts: readonly { dx: number; dy: number }[]): PathPoint[] {
  if (!Array.isArray(shifts)) throw new TypeError('cumulativePath: expected an array of shifts');
  const path: PathPoint[] = [{ x: 0, y: 0 }];
  let x = 0;
  let y = 0;
  shifts.forEach((s, i) => {
    if (!isFiniteNumber(s?.dx) || !isFiniteNumber(s?.dy)) {
      throw new RangeError(`cumulativePath: shifts[${i}] dx/dy must be finite numbers`);
    }
    x += s.dx;
    y += s.dy;
    path.push({ x, y });
  });
  return path;
}

/** Gaussian-smoothed copy of a path (window in frames, odd; default 9). */
export function smoothPath(path: readonly PathPoint[], window = 9): PathPoint[] {
  validatePath(path, 'smoothPath');
  return smoothPositions(path, window);
}

/**
 * High-frequency jitter of a path: RMS magnitude of the second difference
 * (discrete acceleration) in px/frame^2. Constant-velocity pans score 0;
 * alternating shake scores high. Paths shorter than 3 points score 0.
 */
export function jitterMetric(path: readonly PathPoint[]): number {
  validatePath(path, 'jitterMetric');
  if (path.length < 3) return 0;
  let sumSq = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const ax = path[i + 1]!.x - 2 * path[i]!.x + path[i - 1]!.x;
    const ay = path[i + 1]!.y - 2 * path[i]!.y + path[i - 1]!.y;
    sumSq += ax * ax + ay * ay;
  }
  return Math.sqrt(sumSq / (path.length - 2));
}

/**
 * Stabilization corrections for a sequence of frame-to-frame shifts:
 * integrate the camera path, Gaussian-smooth it, and correct each frame by
 * `strength * (smoothed - path)`. Reports jitter before/after so callers
 * can verify the correction actually helped.
 */
export function stabilizationCorrections(
  shifts: readonly { dx: number; dy: number }[],
  opts: StabilizeOptions = {},
): StabilizationResult {
  const strengthRaw = opts.strength ?? 1;
  if (!isFiniteNumber(strengthRaw)) {
    throw new RangeError(`stabilizationCorrections: strength must be finite, got ${strengthRaw}`);
  }
  const strength = clamp(strengthRaw, 0, 1);
  const window = opts.window ?? 9;
  validateWindow(window, 'stabilizationCorrections');
  const path = cumulativePath(shifts);
  const smoothedPath = smoothPositions(path, window);
  const corrections = path.map((p, i) => ({
    x: (smoothedPath[i]!.x - p.x) * strength,
    y: (smoothedPath[i]!.y - p.y) * strength,
  }));
  const correctedPath = path.map((p, i) => ({
    x: p.x + corrections[i]!.x,
    y: p.y + corrections[i]!.y,
  }));
  return {
    path,
    smoothedPath,
    corrections,
    correctedPath,
    jitterBefore: jitterMetric(path),
    jitterAfter: jitterMetric(correctedPath),
  };
}
