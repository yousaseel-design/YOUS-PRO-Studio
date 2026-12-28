/**
 * YOUS-PRO Studio 5.2 — pure logic for the remaining 5.1 gaps (except
 * transcription): magnetic timeline, blur-brush mask, vector point editor,
 * custom FFmpeg path validation/priority, and shape/text editing helpers.
 *
 * Conventions follow the existing core modules: no I/O, no DOM, immutable
 * inputs (every operation returns new objects), coordinates for masks and
 * vector shapes are fractions of the layer rect (like mask.ts), frames are
 * integers, and validation returns human-readable problem lists so the
 * document validator can reuse them. Nothing here replaces the 137 PNG
 * Word_Shapes_2 stickers — the vector shape is an additional element kind.
 */

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);
const isFiniteNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

// ===========================================================================
// 1) Magnetic timeline (main storyline)
// ===========================================================================

/** Minimal clip shape the magnetic logic needs; real Clip objects adapt via
 *  `{ id, startFrame, durationFrames: clipDurationFrames(clip) }`. */
export interface MagneticClip52 {
  id: string;
  startFrame: number;
  durationFrames: number;
}

export type SnapTargetKind52 =
  | 'playhead' | 'marker' | 'clip-start' | 'clip-end' | 'in' | 'out' | 'zero';

export interface SnapTarget52 { frame: number; kind: SnapTargetKind52; clipId?: string; }

export interface MagneticSnapResult52 {
  frame: number;
  snappedTo: SnapTarget52 | null;
  /** Signed delta applied to the requested frame (0 when unsnapped). */
  delta: number;
}

function assertMagneticClips(clips: readonly MagneticClip52[]): void {
  const seen = new Set<string>();
  for (const c of clips) {
    if (!c || typeof c.id !== 'string' || c.id.length === 0) {
      throw new RangeError('magnetic clip: id must be a non-empty string');
    }
    if (seen.has(c.id)) throw new RangeError(`magnetic clip: duplicate id ${c.id}`);
    seen.add(c.id);
    if (!Number.isInteger(c.startFrame) || c.startFrame < 0) {
      throw new RangeError(`magnetic clip ${c.id}: startFrame must be an integer >= 0`);
    }
    if (!Number.isInteger(c.durationFrames) || c.durationFrames < 1) {
      throw new RangeError(`magnetic clip ${c.id}: durationFrames must be an integer >= 1`);
    }
  }
}

const byStart = (a: MagneticClip52, b: MagneticClip52): number =>
  a.startFrame - b.startFrame || a.id.localeCompare(b.id);

/** Collect snap targets: playhead, in/out, markers, clip edges, frame 0. */
export function collectSnapTargets52(input: {
  clips: readonly MagneticClip52[];
  playheadFrame?: number;
  markerFrames?: readonly number[];
  inFrame?: number | null;
  outFrame?: number | null;
  excludeClipIds?: ReadonlySet<string>;
}): SnapTarget52[] {
  assertMagneticClips(input.clips);
  const targets: SnapTarget52[] = [{ frame: 0, kind: 'zero' }];
  const push = (frame: number | null | undefined, kind: SnapTargetKind52, clipId?: string) => {
    if (frame === null || frame === undefined) return;
    if (!Number.isFinite(frame)) return;
    targets.push({ frame: Math.max(0, Math.round(frame)), kind, ...(clipId ? { clipId } : {}) });
  };
  push(input.playheadFrame, 'playhead');
  push(input.inFrame, 'in');
  push(input.outFrame, 'out');
  for (const m of input.markerFrames ?? []) push(m, 'marker');
  for (const c of input.clips) {
    if (input.excludeClipIds?.has(c.id)) continue;
    push(c.startFrame, 'clip-start', c.id);
    push(c.startFrame + c.durationFrames, 'clip-end', c.id);
  }
  return targets.sort((a, b) => a.frame - b.frame);
}

// Tie-break priority when two targets are equally near: the playhead is what
// the user is looking at, then markers, then clip edges.
const SNAP_PRIORITY: Record<SnapTargetKind52, number> = {
  playhead: 0, marker: 1, in: 2, out: 2, 'clip-end': 3, 'clip-start': 3, zero: 4,
};

/**
 * Snap `frame` to the nearest target within `thresholdFrames` (inclusive).
 * A threshold <= 0 disables snapping. Equidistant targets resolve by kind
 * priority, then by the smaller frame, so the result is deterministic.
 */
export function magneticSnap52(
  frame: number, targets: readonly SnapTarget52[], thresholdFrames: number,
): MagneticSnapResult52 {
  const requested = Math.round(frame);
  if (!Number.isFinite(requested) || !(thresholdFrames > 0) || targets.length === 0) {
    return { frame: requested, snappedTo: null, delta: 0 };
  }
  let best: SnapTarget52 | null = null;
  let bestDist = Infinity;
  for (const t of targets) {
    const dist = Math.abs(t.frame - requested);
    if (dist > thresholdFrames) continue;
    if (dist < bestDist
      || (dist === bestDist && best !== null
        && (SNAP_PRIORITY[t.kind] < SNAP_PRIORITY[best.kind]
          || (SNAP_PRIORITY[t.kind] === SNAP_PRIORITY[best.kind] && t.frame < best.frame)))) {
      best = t;
      bestDist = dist;
    }
  }
  if (!best) return { frame: requested, snappedTo: null, delta: 0 };
  return { frame: best.frame, snappedTo: best, delta: best.frame - requested };
}

/**
 * Snap a dragged clip by either edge: the start edge and the end edge both
 * compete, the smaller correction wins (start edge wins ties). The result
 * never goes before frame 0.
 */
export function magneticSnapClipMove52(
  startFrame: number, durationFrames: number,
  targets: readonly SnapTarget52[], thresholdFrames: number,
): MagneticSnapResult52 & { edge: 'start' | 'end' | null } {
  if (!Number.isInteger(durationFrames) || durationFrames < 1) {
    throw new RangeError('magneticSnapClipMove52: durationFrames must be an integer >= 1');
  }
  const start = Math.round(startFrame);
  const byStartEdge = magneticSnap52(start, targets, thresholdFrames);
  const byEndEdge = magneticSnap52(start + durationFrames, targets, thresholdFrames);
  const startOk = byStartEdge.snappedTo !== null && byStartEdge.frame >= 0;
  const endStart = byEndEdge.frame - durationFrames;
  const endOk = byEndEdge.snappedTo !== null && endStart >= 0;
  if (startOk && (!endOk || Math.abs(byStartEdge.delta) <= Math.abs(byEndEdge.delta))) {
    return { ...byStartEdge, edge: 'start' };
  }
  if (endOk) {
    return {
      frame: endStart, snappedTo: byEndEdge.snappedTo,
      delta: endStart - start, edge: 'end',
    };
  }
  return { frame: Math.max(0, start), snappedTo: null, delta: Math.max(0, start) - start, edge: null };
}

/** Gaps between consecutive clips (sorted by start); empty when contiguous. */
export function findMagneticGaps52(
  clips: readonly MagneticClip52[],
): { afterClipId: string; startFrame: number; durationFrames: number }[] {
  assertMagneticClips(clips);
  const sorted = [...clips].sort(byStart);
  const gaps: { afterClipId: string; startFrame: number; durationFrames: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prevEnd = sorted[i - 1]!.startFrame + sorted[i - 1]!.durationFrames;
    if (sorted[i]!.startFrame > prevEnd) {
      gaps.push({
        afterClipId: sorted[i - 1]!.id,
        startFrame: prevEnd,
        durationFrames: sorted[i]!.startFrame - prevEnd,
      });
    }
  }
  return gaps;
}

/** True when clips form one contiguous, non-overlapping run (order-free). */
export function isMagneticContiguous52(clips: readonly MagneticClip52[]): boolean {
  assertMagneticClips(clips);
  const sorted = [...clips].sort(byStart);
  for (let i = 1; i < sorted.length; i++) {
    const prevEnd = sorted[i - 1]!.startFrame + sorted[i - 1]!.durationFrames;
    if (sorted[i]!.startFrame !== prevEnd) return false;
  }
  return true;
}

/**
 * Pack clips contiguously in their current order starting at `baseFrame`
 * (default 0 — the main storyline starts at the sequence start). This is
 * the "close all gaps" operation; overlapping input is also repaired by
 * packing, since order (not old positions) defines the result.
 */
export function closeMagneticGaps52(
  clips: readonly MagneticClip52[], baseFrame = 0,
): MagneticClip52[] {
  assertMagneticClips(clips);
  if (!Number.isInteger(baseFrame) || baseFrame < 0) {
    throw new RangeError('closeMagneticGaps52: baseFrame must be an integer >= 0');
  }
  let cursor = baseFrame;
  return [...clips].sort(byStart).map((c) => {
    const placed = { ...c, startFrame: cursor };
    cursor += c.durationFrames;
    return placed;
  });
}

/**
 * Magnetic insert: the new clip takes the slot at/after `atFrame` (the
 * first clip whose end is past `atFrame` is pushed right, together with
 * everything after it) and the whole track is re-packed contiguously, so
 * the result never overlaps and never leaves a gap. Dropping past the end
 * appends; dropping before the base prepends.
 */
export function magneticInsert52(
  clips: readonly MagneticClip52[],
  newClip: { id: string; durationFrames: number },
  atFrame: number,
  baseFrame = 0,
): MagneticClip52[] {
  assertMagneticClips(clips);
  if (!newClip || typeof newClip.id !== 'string' || newClip.id.length === 0
    || !Number.isInteger(newClip.durationFrames) || newClip.durationFrames < 1) {
    throw new RangeError('magneticInsert52: newClip needs an id and durationFrames >= 1');
  }
  if (clips.some((c) => c.id === newClip.id)) {
    throw new RangeError(`magneticInsert52: duplicate id ${newClip.id}`);
  }
  if (!Number.isFinite(atFrame)) throw new RangeError('magneticInsert52: atFrame must be finite');
  const sorted = [...clips].sort(byStart);
  const at = Math.max(baseFrame, Math.round(atFrame));
  let index = sorted.findIndex((c) => c.startFrame + c.durationFrames > at);
  if (index < 0) index = sorted.length;
  const order = [
    ...sorted.slice(0, index),
    { id: newClip.id, startFrame: at, durationFrames: newClip.durationFrames },
    ...sorted.slice(index),
  ];
  // Pack preserving `order` (closeMagneticGaps52 would re-sort by the
  // placeholder startFrame, so pack inline here).
  let cursor = baseFrame;
  return order.map((c) => {
    const placed = { ...c, startFrame: cursor };
    cursor += c.durationFrames;
    return placed;
  });
}

/**
 * Magnetic move/reorder: the clip is lifted out and re-inserted at the slot
 * its dragged start edge falls into among the packed remaining clips (the
 * first clip whose end is past the drop frame is pushed right, exactly
 * like magneticInsert52), then everything re-packs. Moving within its own
 * slot is a no-op position-wise (gaps still close).
 */
export function magneticMove52(
  clips: readonly MagneticClip52[], clipId: string, toFrame: number, baseFrame = 0,
): MagneticClip52[] {
  assertMagneticClips(clips);
  const moving = clips.find((c) => c.id === clipId);
  if (!moving) throw new RangeError(`magneticMove52: clip not found: ${clipId}`);
  if (!Number.isFinite(toFrame)) throw new RangeError('magneticMove52: toFrame must be finite');
  const rest = closeMagneticGaps52(clips.filter((c) => c.id !== clipId), baseFrame);
  const drop = Math.max(baseFrame, Math.round(toFrame));
  let index = rest.findIndex((c) => c.startFrame + c.durationFrames > drop);
  if (index < 0) index = rest.length;
  const order = [...rest.slice(0, index), moving, ...rest.slice(index)];
  let cursor = baseFrame;
  return order.map((c) => {
    const placed = { ...c, startFrame: cursor };
    cursor += c.durationFrames;
    return placed;
  });
}

/** Magnetic delete: remove clips and close the holes they leave. */
export function magneticRemove52(
  clips: readonly MagneticClip52[], clipIds: readonly string[], baseFrame = 0,
): MagneticClip52[] {
  assertMagneticClips(clips);
  const remove = new Set(clipIds);
  for (const id of remove) {
    if (!clips.some((c) => c.id === id)) {
      throw new RangeError(`magneticRemove52: clip not found: ${id}`);
    }
  }
  return closeMagneticGaps52(clips.filter((c) => !remove.has(c.id)), baseFrame);
}

/** Total span of a packed track (end of the last clip), 0 when empty. */
export function magneticDuration52(clips: readonly MagneticClip52[]): number {
  assertMagneticClips(clips);
  return clips.reduce((end, c) => Math.max(end, c.startFrame + c.durationFrames), 0);
}

// ===========================================================================
// 2) Blur brush (painted mask)
// ===========================================================================

/**
 * A painted blur mask: ordered brush strokes over the layer rect. Points are
 * layer-rect fractions (may stray slightly outside, -0.5..1.5). `radius` is
 * a fraction of the layer's smaller pixel dimension (same convention as mask
 * feather in mask.ts). Alpha 1 = fully blurred, 0 = sharp. 'blur' strokes
 * paint alpha up, 'erase' strokes paint it back down, in stroke order.
 */
export interface BrushPoint52 { x: number; y: number; }

export interface BrushStroke52 {
  mode: 'blur' | 'erase';
  points: BrushPoint52[];
  /** 0.005..0.5, fraction of the layer's smaller dimension. */
  radius: number;
  /** 0..1 peak alpha contribution. */
  strength: number;
  /** 0..1: 0 = hard edge, 1 = falloff across the whole radius. */
  softness: number;
}

export interface BlurBrushMask52 {
  type: 'blur-brush';
  strokes: BrushStroke52[];
  /** Blur radius in px at 1080p reference height, applied where alpha = 1. */
  blurRadiusPx: number;
  invert: boolean;
}

export const MAX_BRUSH_STROKES52 = 128;
export const MAX_BRUSH_POINTS_PER_STROKE52 = 4096;
export const MAX_BRUSH_POINTS_TOTAL52 = 16384;
export const BRUSH_COORD_MIN52 = -0.5;
export const BRUSH_COORD_MAX52 = 1.5;
/** Raster grids are capped so a hostile mask cannot allocate unbounded RAM. */
export const MAX_BRUSH_RASTER_CELLS52 = 1024 * 1024;

export function defaultBlurBrushMask52(): BlurBrushMask52 {
  return { type: 'blur-brush', strokes: [], blurRadiusPx: 24, invert: false };
}

export function validateBlurBrushMask52(mask: unknown): string[] {
  const errors: string[] = [];
  if (mask === null || typeof mask !== 'object') return ['blur brush: expected an object'];
  const m = mask as Partial<BlurBrushMask52>;
  if (m.type !== 'blur-brush') errors.push('blur brush: type must be "blur-brush"');
  if (!Array.isArray(m.strokes)) {
    errors.push('blur brush: strokes must be an array');
  } else {
    if (m.strokes.length > MAX_BRUSH_STROKES52) {
      errors.push(`blur brush: at most ${MAX_BRUSH_STROKES52} strokes, got ${m.strokes.length}`);
    }
    let totalPoints = 0;
    m.strokes.forEach((s, i) => {
      if (s === null || typeof s !== 'object') {
        errors.push(`blur brush: stroke ${i} must be an object`);
        return;
      }
      if (s.mode !== 'blur' && s.mode !== 'erase') {
        errors.push(`blur brush: stroke ${i} mode must be "blur" or "erase"`);
      }
      if (!isFiniteNum(s.radius) || s.radius < 0.005 || s.radius > 0.5) {
        errors.push(`blur brush: stroke ${i} radius must be within 0.005..0.5`);
      }
      if (!isFiniteNum(s.strength) || s.strength < 0 || s.strength > 1) {
        errors.push(`blur brush: stroke ${i} strength must be within 0..1`);
      }
      if (!isFiniteNum(s.softness) || s.softness < 0 || s.softness > 1) {
        errors.push(`blur brush: stroke ${i} softness must be within 0..1`);
      }
      if (!Array.isArray(s.points) || s.points.length < 1) {
        errors.push(`blur brush: stroke ${i} needs at least 1 point`);
        return;
      }
      if (s.points.length > MAX_BRUSH_POINTS_PER_STROKE52) {
        errors.push(`blur brush: stroke ${i} has more than ${MAX_BRUSH_POINTS_PER_STROKE52} points`);
      }
      totalPoints += s.points.length;
      s.points.forEach((p, j) => {
        if (p === null || typeof p !== 'object' || !isFiniteNum(p.x) || !isFiniteNum(p.y)
          || p.x < BRUSH_COORD_MIN52 || p.x > BRUSH_COORD_MAX52
          || p.y < BRUSH_COORD_MIN52 || p.y > BRUSH_COORD_MAX52) {
          errors.push(`blur brush: stroke ${i} point ${j} outside ${BRUSH_COORD_MIN52}..${BRUSH_COORD_MAX52}`);
        }
      });
    });
    if (totalPoints > MAX_BRUSH_POINTS_TOTAL52) {
      errors.push(`blur brush: at most ${MAX_BRUSH_POINTS_TOTAL52} points total, got ${totalPoints}`);
    }
  }
  if (!isFiniteNum(m.blurRadiusPx) || m.blurRadiusPx < 0 || m.blurRadiusPx > 200) {
    errors.push('blur brush: blurRadiusPx must be within 0..200');
  }
  if (typeof m.invert !== 'boolean') errors.push('blur brush: invert must be a boolean');
  return errors;
}

/**
 * Coerce untrusted input into a valid mask (clamp + cap), or null when the
 * shape is unusable. Strokes with no usable points are dropped.
 */
export function normalizeBlurBrushMask52(input: unknown): BlurBrushMask52 | null {
  if (input === null || typeof input !== 'object') return null;
  const m = input as Partial<BlurBrushMask52>;
  if (!Array.isArray(m.strokes)) return null;
  const strokes: BrushStroke52[] = [];
  let total = 0;
  for (const raw of m.strokes) {
    if (strokes.length >= MAX_BRUSH_STROKES52 || total >= MAX_BRUSH_POINTS_TOTAL52) break;
    if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.points)) continue;
    const points: BrushPoint52[] = [];
    for (const p of raw.points) {
      if (points.length >= MAX_BRUSH_POINTS_PER_STROKE52
        || total + points.length >= MAX_BRUSH_POINTS_TOTAL52) break;
      if (p === null || typeof p !== 'object' || !isFiniteNum(p.x) || !isFiniteNum(p.y)) continue;
      points.push({
        x: clamp(p.x, BRUSH_COORD_MIN52, BRUSH_COORD_MAX52),
        y: clamp(p.y, BRUSH_COORD_MIN52, BRUSH_COORD_MAX52),
      });
    }
    if (points.length === 0) continue;
    total += points.length;
    strokes.push({
      mode: raw.mode === 'erase' ? 'erase' : 'blur',
      points,
      radius: isFiniteNum(raw.radius) ? clamp(raw.radius, 0.005, 0.5) : 0.08,
      strength: isFiniteNum(raw.strength) ? clamp01(raw.strength) : 1,
      softness: isFiniteNum(raw.softness) ? clamp01(raw.softness) : 0.5,
    });
  }
  return {
    type: 'blur-brush',
    strokes,
    blurRadiusPx: isFiniteNum(m.blurRadiusPx) ? clamp(m.blurRadiusPx, 0, 200) : 24,
    invert: m.invert === true,
  };
}

/** Append a stroke (immutable); throws when a safety limit would break. */
export function addBrushStroke52(
  mask: BlurBrushMask52, stroke: BrushStroke52,
): BlurBrushMask52 {
  const next: BlurBrushMask52 = {
    ...mask,
    strokes: [...mask.strokes, { ...stroke, points: stroke.points.map((p) => ({ ...p })) }],
  };
  const errors = validateBlurBrushMask52(next);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  return next;
}

/** Merge two masks (b's strokes paint after a's); a's blur settings win. */
export function mergeBlurBrushMasks52(
  a: BlurBrushMask52, b: BlurBrushMask52,
): BlurBrushMask52 {
  const next: BlurBrushMask52 = {
    ...a,
    strokes: [
      ...a.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })),
      ...b.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p })) })),
    ],
  };
  const errors = validateBlurBrushMask52(next);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  return next;
}

/**
 * Thin a stroke's points: drop points closer than `minDistance` (layer
 * fractions) to the last kept point; first and last points always survive.
 * Keeps freehand input inside the point budget without changing the shape
 * materially.
 */
export function simplifyBrushStroke52(
  stroke: BrushStroke52, minDistance: number,
): BrushStroke52 {
  if (!(minDistance > 0) || stroke.points.length <= 2) {
    return { ...stroke, points: stroke.points.map((p) => ({ ...p })) };
  }
  const kept: BrushPoint52[] = [{ ...stroke.points[0]! }];
  for (let i = 1; i < stroke.points.length - 1; i++) {
    const p = stroke.points[i]!;
    const last = kept[kept.length - 1]!;
    if (Math.hypot(p.x - last.x, p.y - last.y) >= minDistance) kept.push({ ...p });
  }
  kept.push({ ...stroke.points[stroke.points.length - 1]! });
  return { ...stroke, points: kept };
}

function distanceToSegment(
  px: number, py: number, ax: number, ay: number, bx: number, by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  const t = lenSq <= 0 ? 0
    : clamp(((px - ax) * abx + (py - ay) * aby) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

/** Distance in layer pixels from (u, v) to a stroke's polyline. */
function strokeDistancePx(
  stroke: BrushStroke52, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  const px = u * layerWpx;
  const py = v * layerHpx;
  const pts = stroke.points;
  if (pts.length === 1) {
    return Math.hypot(px - pts[0]!.x * layerWpx, py - pts[0]!.y * layerHpx);
  }
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = distanceToSegment(
      px, py, a.x * layerWpx, a.y * layerHpx, b.x * layerWpx, b.y * layerHpx,
    );
    if (d < best) best = d;
  }
  return best;
}

/** Brush falloff: 1 inside the hard core, smoothstep to 0 at the radius. */
function brushFalloff(distPx: number, radiusPx: number, softness: number): number {
  if (distPx >= radiusPx) return 0;
  const inner = radiusPx * (1 - clamp01(softness));
  if (distPx <= inner) return 1;
  const t = (distPx - inner) / Math.max(1e-9, radiusPx - inner);
  const s = t * t * (3 - 2 * t);
  return 1 - s;
}

/** Blur alpha 0..1 at layer fraction (u, v). CPU reference for GPU paths. */
export function blurBrushAlphaAt52(
  mask: BlurBrushMask52, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  const minDim = Math.min(layerWpx, layerHpx);
  let alpha = 0;
  for (const stroke of mask.strokes) {
    const radiusPx = stroke.radius * minDim;
    const dist = strokeDistancePx(stroke, u, v, layerWpx, layerHpx);
    if (dist >= radiusPx) continue;
    const contribution = clamp01(stroke.strength) * brushFalloff(dist, radiusPx, stroke.softness);
    if (stroke.mode === 'blur') {
      // Screen-style accumulation: overlapping dabs saturate, never exceed 1.
      alpha += (1 - alpha) * contribution;
    } else {
      alpha *= 1 - contribution;
    }
  }
  alpha = clamp01(alpha);
  return mask.invert ? 1 - alpha : alpha;
}

/**
 * Rasterize to a row-major alpha grid (cell centers sampled). Each stroke
 * only scans its bounding box expanded by the radius, so cost tracks the
 * painted area, not the whole frame. Grid size is safety-capped.
 */
export function rasterizeBlurBrush52(
  mask: BlurBrushMask52, width: number, height: number,
): Float32Array {
  if (!Number.isInteger(width) || !Number.isInteger(height)
    || width < 1 || height < 1 || width * height > MAX_BRUSH_RASTER_CELLS52) {
    throw new RangeError(
      `rasterizeBlurBrush52: grid must be positive integers within ${MAX_BRUSH_RASTER_CELLS52} cells`,
    );
  }
  const grid = new Float32Array(width * height);
  const minDim = Math.min(width, height);
  for (const stroke of mask.strokes) {
    const radiusPx = stroke.radius * minDim;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of stroke.points) {
      minX = Math.min(minX, p.x * width);
      maxX = Math.max(maxX, p.x * width);
      minY = Math.min(minY, p.y * height);
      maxY = Math.max(maxY, p.y * height);
    }
    const x0 = Math.max(0, Math.floor(minX - radiusPx));
    const x1 = Math.min(width - 1, Math.ceil(maxX + radiusPx));
    const y0 = Math.max(0, Math.floor(minY - radiusPx));
    const y1 = Math.min(height - 1, Math.ceil(maxY + radiusPx));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dist = strokeDistancePx(
          stroke, (x + 0.5) / width, (y + 0.5) / height, width, height,
        );
        if (dist >= radiusPx) continue;
        const contribution = clamp01(stroke.strength)
          * brushFalloff(dist, radiusPx, stroke.softness);
        const i = y * width + x;
        grid[i] = stroke.mode === 'blur'
          ? grid[i]! + (1 - grid[i]!) * contribution
          : grid[i]! * (1 - contribution);
      }
    }
  }
  if (mask.invert) {
    for (let i = 0; i < grid.length; i++) grid[i] = 1 - grid[i]!;
  }
  return grid;
}

/** Coverage statistics for UI ("how much of the frame is blurred"). */
export function blurBrushCoverage52(grid: Float32Array): {
  mean: number; max: number; fractionAboveHalf: number;
} {
  if (grid.length === 0) return { mean: 0, max: 0, fractionAboveHalf: 0 };
  let sum = 0;
  let max = 0;
  let above = 0;
  for (const v of grid) {
    sum += v;
    if (v > max) max = v;
    if (v > 0.5) above++;
  }
  return { mean: sum / grid.length, max, fractionAboveHalf: above / grid.length };
}

// ===========================================================================
// 3) Vector point editor (Bézier shape — addition to the PNG stickers)
// ===========================================================================

/**
 * An editable vector shape. Points are layer-rect fractions (-1..2, like
 * the free mask). Each point may carry in/out Bézier handles (absolute
 * positions, also fractions); a missing handle means a straight corner on
 * that side. `mode`: 'corner' = handles independent, 'smooth' = handles
 * stay collinear (lengths independent), 'symmetric' = collinear + equal
 * length. Fill/stroke are independent; at least one must be present.
 */
export interface VectorHandle52 { x: number; y: number; }

export interface VectorPoint52 {
  x: number; y: number;
  inHandle: VectorHandle52 | null;
  outHandle: VectorHandle52 | null;
  mode: 'corner' | 'smooth' | 'symmetric';
}

export interface VectorShape52 {
  type: 'vector';
  points: VectorPoint52[];
  closed: boolean;
  fill: { color: string; opacity: number } | null;
  /** width is a fraction of the layer's smaller dimension (0..0.25). */
  stroke: { color: string; opacity: number; width: number } | null;
}

export const MIN_VECTOR_POINTS52 = 2;
export const MAX_VECTOR_POINTS52 = 256;
export const VECTOR_COORD_MIN52 = -1;
export const VECTOR_COORD_MAX52 = 2;

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function makeVectorPoint52(
  x: number, y: number, mode: VectorPoint52['mode'] = 'corner',
): VectorPoint52 {
  return { x, y, inHandle: null, outHandle: null, mode };
}

/** A friendly starting shape: a smooth closed blob the user can reshape. */
export function defaultVectorShape52(): VectorShape52 {
  const cx = 0.5, cy = 0.5, r = 0.34, k = r * 0.5523; // circle approx. handle
  const pt = (
    x: number, y: number, inH: VectorHandle52, outH: VectorHandle52,
  ): VectorPoint52 => ({ x, y, inHandle: inH, outHandle: outH, mode: 'symmetric' });
  return {
    type: 'vector',
    closed: true,
    fill: { color: '#2563eb', opacity: 1 },
    stroke: { color: '#ffffff', opacity: 1, width: 0.008 },
    points: [
      pt(cx, cy - r, { x: cx - k, y: cy - r }, { x: cx + k, y: cy - r }),
      pt(cx + r, cy, { x: cx + r, y: cy - k }, { x: cx + r, y: cy + k }),
      pt(cx, cy + r, { x: cx + k, y: cy + r }, { x: cx - k, y: cy + r }),
      pt(cx - r, cy, { x: cx - r, y: cy + k }, { x: cx - r, y: cy - k }),
    ],
  };
}

export function validateVectorShape52(shape: unknown): string[] {
  const errors: string[] = [];
  if (shape === null || typeof shape !== 'object') return ['vector shape: expected an object'];
  const s = shape as Partial<VectorShape52>;
  if (s.type !== 'vector') errors.push('vector shape: type must be "vector"');
  if (typeof s.closed !== 'boolean') errors.push('vector shape: closed must be a boolean');
  if (!Array.isArray(s.points)) {
    errors.push('vector shape: points must be an array');
  } else {
    const min = s.closed ? 3 : MIN_VECTOR_POINTS52;
    if (s.points.length < min) {
      errors.push(`vector shape: needs at least ${min} points, got ${s.points.length}`);
    }
    if (s.points.length > MAX_VECTOR_POINTS52) {
      errors.push(`vector shape: at most ${MAX_VECTOR_POINTS52} points, got ${s.points.length}`);
    }
    const checkCoord = (v: unknown, label: string) => {
      if (!isFiniteNum(v) || v < VECTOR_COORD_MIN52 || v > VECTOR_COORD_MAX52) {
        errors.push(`vector shape: ${label} outside ${VECTOR_COORD_MIN52}..${VECTOR_COORD_MAX52}`);
      }
    };
    s.points.forEach((p, i) => {
      if (p === null || typeof p !== 'object') {
        errors.push(`vector shape: point ${i} must be an object`);
        return;
      }
      checkCoord(p.x, `point ${i} x`);
      checkCoord(p.y, `point ${i} y`);
      for (const key of ['inHandle', 'outHandle'] as const) {
        const h = p[key];
        if (h === null || h === undefined) continue;
        if (typeof h !== 'object') {
          errors.push(`vector shape: point ${i} ${key} must be an object or null`);
          continue;
        }
        checkCoord(h.x, `point ${i} ${key} x`);
        checkCoord(h.y, `point ${i} ${key} y`);
      }
      if (p.mode !== 'corner' && p.mode !== 'smooth' && p.mode !== 'symmetric') {
        errors.push(`vector shape: point ${i} mode is invalid`);
      }
    });
  }
  const checkPaint = (
    paint: VectorShape52['fill'] | VectorShape52['stroke'] | undefined, label: string,
  ) => {
    if (paint === null || paint === undefined) return;
    if (typeof paint !== 'object' || typeof paint.color !== 'string'
      || !HEX_COLOR_RE.test(paint.color)) {
      errors.push(`vector shape: ${label} color must be #rrggbb or #rrggbbaa`);
    }
    if (!isFiniteNum(paint?.opacity) || paint.opacity < 0 || paint.opacity > 1) {
      errors.push(`vector shape: ${label} opacity must be within 0..1`);
    }
  };
  checkPaint(s.fill, 'fill');
  checkPaint(s.stroke, 'stroke');
  if (s.stroke && (!isFiniteNum(s.stroke.width)
    || s.stroke.width < 0 || s.stroke.width > 0.25)) {
    errors.push('vector shape: stroke width must be within 0..0.25');
  }
  if (!s.fill && !s.stroke) {
    errors.push('vector shape: fill or stroke must be present');
  }
  if (s.closed === false && s.fill) {
    // An open path has no interior; fill would render unpredictably.
    errors.push('vector shape: open shape cannot have a fill');
  }
  return errors;
}

function cloneVectorShape(s: VectorShape52): VectorShape52 {
  return {
    ...s,
    points: s.points.map((p) => ({
      ...p,
      inHandle: p.inHandle ? { ...p.inHandle } : null,
      outHandle: p.outHandle ? { ...p.outHandle } : null,
    })),
    fill: s.fill ? { ...s.fill } : null,
    stroke: s.stroke ? { ...s.stroke } : null,
  };
}

function assertValidVector(s: VectorShape52): VectorShape52 {
  const errors = validateVectorShape52(s);
  if (errors.length > 0) throw new RangeError(errors.join('; '));
  return s;
}

function assertPointIndex(s: VectorShape52, index: number, allowEnd = false): void {
  const max = allowEnd ? s.points.length : s.points.length - 1;
  if (!Number.isInteger(index) || index < 0 || index > max) {
    throw new RangeError(`vector shape: point index ${index} out of range`);
  }
}

/** Insert a point at `index` (0..length). Immutable. */
export function addVectorPoint52(
  shape: VectorShape52, index: number, point: VectorPoint52,
): VectorShape52 {
  assertPointIndex(shape, index, true);
  const next = cloneVectorShape(shape);
  next.points.splice(index, 0, {
    ...point,
    inHandle: point.inHandle ? { ...point.inHandle } : null,
    outHandle: point.outHandle ? { ...point.outHandle } : null,
  });
  return assertValidVector(next);
}

/** Remove a point; refuses to go below the minimum for open/closed. */
export function removeVectorPoint52(
  shape: VectorShape52, index: number,
): VectorShape52 {
  assertPointIndex(shape, index);
  const next = cloneVectorShape(shape);
  next.points.splice(index, 1);
  return assertValidVector(next);
}

/** Move a point; its handles travel with it so the curve shape is kept. */
export function moveVectorPoint52(
  shape: VectorShape52, index: number, x: number, y: number,
): VectorShape52 {
  assertPointIndex(shape, index);
  const next = cloneVectorShape(shape);
  const p = next.points[index]!;
  const dx = x - p.x;
  const dy = y - p.y;
  p.x = x;
  p.y = y;
  if (p.inHandle) { p.inHandle.x += dx; p.inHandle.y += dy; }
  if (p.outHandle) { p.outHandle.x += dx; p.outHandle.y += dy; }
  return assertValidVector(next);
}

/**
 * Set one handle. For 'smooth' points the opposite handle is rotated to
 * stay collinear (keeping its own length); for 'symmetric' it mirrors
 * exactly. 'corner' points move only the dragged handle. Passing null
 * removes the handle (straight side) and demotes smooth/symmetric to
 * corner only when both handles are gone.
 */
export function setVectorHandle52(
  shape: VectorShape52, index: number,
  which: 'inHandle' | 'outHandle', handle: VectorHandle52 | null,
): VectorShape52 {
  assertPointIndex(shape, index);
  const next = cloneVectorShape(shape);
  const p = next.points[index]!;
  p[which] = handle ? { ...handle } : null;
  const otherKey = which === 'inHandle' ? 'outHandle' : 'inHandle';
  if (handle && p.mode !== 'corner') {
    const dx = handle.x - p.x;
    const dy = handle.y - p.y;
    const len = Math.hypot(dx, dy);
    if (p.mode === 'symmetric') {
      p[otherKey] = { x: p.x - dx, y: p.y - dy };
    } else if (len > 1e-12) {
      const other = p[otherKey];
      const otherLen = other ? Math.hypot(other.x - p.x, other.y - p.y) : len;
      p[otherKey] = {
        x: p.x - (dx / len) * otherLen,
        y: p.y - (dy / len) * otherLen,
      };
    }
  }
  if (!p.inHandle && !p.outHandle) p.mode = 'corner';
  return assertValidVector(next);
}

/**
 * Convert a point's mode. Converting to smooth/symmetric with both handles
 * present re-aligns the out handle onto the in handle's line (symmetric
 * also equalizes length); with one handle it creates the mirrored partner;
 * with none it creates small horizontal handles so the mode is visible.
 */
export function convertVectorPointMode52(
  shape: VectorShape52, index: number, mode: VectorPoint52['mode'],
): VectorShape52 {
  assertPointIndex(shape, index);
  const next = cloneVectorShape(shape);
  const p = next.points[index]!;
  p.mode = mode;
  if (mode !== 'corner') {
    if (!p.inHandle && !p.outHandle) {
      p.inHandle = { x: p.x - 0.05, y: p.y };
      p.outHandle = { x: p.x + 0.05, y: p.y };
    } else if (p.inHandle && !p.outHandle) {
      p.outHandle = { x: 2 * p.x - p.inHandle.x, y: 2 * p.y - p.inHandle.y };
    } else if (!p.inHandle && p.outHandle) {
      p.inHandle = { x: 2 * p.x - p.outHandle.x, y: 2 * p.y - p.outHandle.y };
    } else if (p.inHandle && p.outHandle) {
      // Re-align via the in handle as the reference direction.
      const aligned = setVectorHandle52(next, index, 'inHandle', p.inHandle);
      return aligned;
    }
  }
  return assertValidVector(next);
}

/** Number of curve segments (closed shapes wrap from last to first). */
export function vectorSegmentCount52(shape: VectorShape52): number {
  return shape.closed ? shape.points.length : Math.max(0, shape.points.length - 1);
}

function segmentControlPoints(
  shape: VectorShape52, segmentIndex: number,
): [VectorHandle52, VectorHandle52, VectorHandle52, VectorHandle52] {
  const count = vectorSegmentCount52(shape);
  if (!Number.isInteger(segmentIndex) || segmentIndex < 0 || segmentIndex >= count) {
    throw new RangeError(`vector shape: segment index ${segmentIndex} out of range`);
  }
  const a = shape.points[segmentIndex]!;
  const b = shape.points[(segmentIndex + 1) % shape.points.length]!;
  return [
    { x: a.x, y: a.y },
    a.outHandle ? { ...a.outHandle } : { x: a.x, y: a.y },
    b.inHandle ? { ...b.inHandle } : { x: b.x, y: b.y },
    { x: b.x, y: b.y },
  ];
}

/** Cubic Bézier evaluation of one segment at t in 0..1 (clamped). */
export function evaluateVectorSegment52(
  shape: VectorShape52, segmentIndex: number, t: number,
): VectorHandle52 {
  const [p0, p1, p2, p3] = segmentControlPoints(shape, segmentIndex);
  const u = clamp01(t);
  const w = 1 - u;
  const a = w * w * w;
  const b = 3 * w * w * u;
  const c = 3 * w * u * u;
  const d = u * u * u;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** Flatten the path to a polyline (for masks, hit-testing, export). */
export function sampleVectorPath52(
  shape: VectorShape52, samplesPerSegment = 24,
): VectorHandle52[] {
  if (!Number.isInteger(samplesPerSegment) || samplesPerSegment < 1
    || samplesPerSegment > 512) {
    throw new RangeError('sampleVectorPath52: samplesPerSegment must be 1..512');
  }
  const out: VectorHandle52[] = [];
  const count = vectorSegmentCount52(shape);
  for (let s = 0; s < count; s++) {
    for (let i = 0; i < samplesPerSegment; i++) {
      out.push(evaluateVectorSegment52(shape, s, i / samplesPerSegment));
    }
  }
  if (!shape.closed && shape.points.length > 0) {
    const last = shape.points[shape.points.length - 1]!;
    out.push({ x: last.x, y: last.y });
  }
  return out;
}

/**
 * Exact bounds: cubic extrema are found analytically from the derivative
 * roots per segment (not just sampled), so bounds never clip a bulge.
 */
export function vectorShapeBounds52(shape: VectorShape52): {
  x: number; y: number; width: number; height: number;
} {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const include = (p: VectorHandle52) => {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  };
  for (const p of shape.points) include(p);
  const axisExtremaT = (v0: number, v1: number, v2: number, v3: number): number[] => {
    // Derivative of the cubic: quadratic A t^2 + B t + C.
    const A = -v0 + 3 * v1 - 3 * v2 + v3;
    const B = 2 * (v0 - 2 * v1 + v2);
    const C = v1 - v0;
    const roots: number[] = [];
    if (Math.abs(A) < 1e-12) {
      if (Math.abs(B) > 1e-12) roots.push(-C / B);
    } else {
      const disc = B * B - 4 * A * C;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        roots.push((-B + sq) / (2 * A), (-B - sq) / (2 * A));
      }
    }
    return roots.filter((t) => t > 0 && t < 1);
  };
  const count = vectorSegmentCount52(shape);
  for (let s = 0; s < count; s++) {
    const [p0, p1, p2, p3] = segmentControlPoints(shape, s);
    const ts = [
      ...axisExtremaT(p0.x, p1.x, p2.x, p3.x),
      ...axisExtremaT(p0.y, p1.y, p2.y, p3.y),
    ];
    for (const t of ts) include(evaluateVectorSegment52(shape, s, t));
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Signed area (fraction^2) of a closed shape via dense sampling. */
export function vectorShapeArea52(shape: VectorShape52): number {
  if (!shape.closed) return 0;
  const pts = sampleVectorPath52(shape, 64);
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** Even-odd hit test against the flattened closed path. */
export function pointInVectorShape52(
  shape: VectorShape52, x: number, y: number,
): boolean {
  if (!shape.closed) return false;
  const pts = sampleVectorPath52(shape, 48);
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if ((a.y > y) !== (b.y > y)) {
      const xCross = a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (x < xCross) inside = !inside;
    }
  }
  return inside;
}

// ===========================================================================
// 4) Custom FFmpeg path (settings) — validation + resolution priority
// ===========================================================================

export type FfmpegPlatform52 = 'win32' | 'darwin' | 'linux';

export interface CustomFfmpegPathResult52 {
  ok: boolean;
  /** Normalized path when ok (separators unified for the platform). */
  normalized: string | null;
  /** Stable machine code when rejected. */
  code: string | null;
  /** Arabic, user-facing reason when rejected. */
  reasonAr: string | null;
}

const rejectPath = (code: string, reasonAr: string): CustomFfmpegPathResult52 =>
  ({ ok: false, normalized: null, code, reasonAr });

/**
 * Pure validation for a user-supplied FFmpeg location from settings. The
 * main process must still probe the binary (version/capabilities) before
 * use — this only guarantees the *string* is a safe absolute path:
 * no relative paths, no `~`/env expansion, no UNC/network paths, no shell
 * metacharacters or control characters, no `..` traversal segments, and
 * (for kind 'file') the basename must actually be ffmpeg/ffprobe.
 */
export function validateCustomFfmpegPath52(
  input: unknown,
  options: { platform?: FfmpegPlatform52; kind?: 'file' | 'directory' } = {},
): CustomFfmpegPathResult52 {
  const platform = options.platform ?? 'linux';
  const kind = options.kind ?? 'file';
  if (typeof input !== 'string' || input.length === 0) {
    return rejectPath('EMPTY', 'المسار فارغ.');
  }
  if (input.length > 1024) return rejectPath('TOO_LONG', 'المسار طويل جداً.');
  if (input !== input.trim()) {
    return rejectPath('WHITESPACE', 'المسار يحتوي مسافات في البداية أو النهاية.');
  }
  // Control chars (incl. NUL/newline), quotes and shell metacharacters.
  // Spaces inside the path stay legal ("Program Files").
  if (/[\u0000-\u001f\u007f"'`$;|&<>(){}\[\]*?!]/.test(input)) {
    return rejectPath('BAD_CHARS', 'المسار يحتوي أحرفاً غير مسموحة.');
  }
  if (input.startsWith('~')) {
    return rejectPath('RELATIVE', 'يجب أن يكون المسار مطلقاً، لا يبدأ بـ ~.');
  }
  if (/%[^%]+%/.test(input)) {
    return rejectPath('ENV_VAR', 'لا يُسمح بمتغيرات بيئة داخل المسار.');
  }

  let normalized: string;
  let segments: string[];
  if (platform === 'win32') {
    if (/^[\\/]{2}/.test(input)) {
      return rejectPath('UNC', 'مسارات الشبكة (UNC) غير مسموحة.');
    }
    if (!/^[A-Za-z]:[\\/]/.test(input)) {
      return rejectPath('RELATIVE', 'يجب أن يكون المسار مطلقاً مثل C:\\ffmpeg\\ffmpeg.exe.');
    }
    // A second colon would be an NTFS alternate data stream or junk.
    if (input.indexOf(':', 2) !== -1) {
      return rejectPath('BAD_CHARS', 'المسار يحتوي علامة : غير مسموحة.');
    }
    normalized = input.replace(/\//g, '\\').replace(/\\{2,}/g, '\\');
    segments = normalized.slice(3).split('\\').filter((s) => s.length > 0);
    if (segments.some((s) => /[. ]$/.test(s))) {
      return rejectPath('BAD_CHARS', 'لا يجوز أن ينتهي مكوّن من المسار بنقطة أو مسافة.');
    }
  } else {
    if (!input.startsWith('/')) {
      return rejectPath('RELATIVE', 'يجب أن يكون المسار مطلقاً ويبدأ بـ /.');
    }
    if (input.startsWith('//')) {
      return rejectPath('UNC', 'مسارات الشبكة غير مسموحة.');
    }
    normalized = input.replace(/\/{2,}/g, '/');
    segments = normalized.split('/').filter((s) => s.length > 0);
    const dangerousRoots = ['proc', 'sys', 'dev'];
    if (segments.length > 0 && dangerousRoots.includes(segments[0]!)) {
      return rejectPath('DANGEROUS', 'هذا المجلد نظامي ولا يصلح موقعاً لـ FFmpeg.');
    }
  }
  if (segments.some((s) => s === '..' || s === '.')) {
    return rejectPath('TRAVERSAL', 'لا يُسمح بمكونات . أو .. داخل المسار.');
  }
  if (segments.length === 0) {
    return rejectPath('EMPTY', 'المسار يشير إلى جذر القرص فقط.');
  }
  // Strip a trailing separator for directories (but keep the root itself,
  // which was already rejected above for having no segments).
  const sep = platform === 'win32' ? '\\' : '/';
  if (normalized.length > 1 && normalized.endsWith(sep)) {
    normalized = normalized.slice(0, -1);
  }
  if (kind === 'file') {
    const base = segments[segments.length - 1]!.toLowerCase();
    const allowed = platform === 'win32'
      ? ['ffmpeg.exe', 'ffprobe.exe']
      : ['ffmpeg', 'ffprobe'];
    if (!allowed.includes(base)) {
      return rejectPath(
        'NOT_FFMPEG',
        platform === 'win32'
          ? 'يجب أن ينتهي المسار بـ ffmpeg.exe أو ffprobe.exe.'
          : 'يجب أن ينتهي المسار بـ ffmpeg أو ffprobe.',
      );
    }
  }
  return { ok: true, normalized, code: null, reasonAr: null };
}

/** Sibling ffprobe path next to a validated ffmpeg file path (and reverse). */
export function siblingFfmpegToolPath52(
  toolPath: string, platform: FfmpegPlatform52 = 'linux',
): string {
  const sep = platform === 'win32' ? '\\' : '/';
  const idx = toolPath.lastIndexOf(sep);
  const dir = idx >= 0 ? toolPath.slice(0, idx + 1) : '';
  const base = (idx >= 0 ? toolPath.slice(idx + 1) : toolPath).toLowerCase();
  const isProbe = base.startsWith('ffprobe');
  const sibling = platform === 'win32'
    ? (isProbe ? 'ffmpeg.exe' : 'ffprobe.exe')
    : (isProbe ? 'ffmpeg' : 'ffprobe');
  return dir + sibling;
}

export type FfmpegChoiceSource52 = 'custom' | 'bundled' | 'path' | 'missing';

export interface FfmpegCandidate52 {
  /** Path string as configured/found (null when not configured/found). */
  path: string | null;
  /** Result of actually probing the binary (version + capabilities). */
  probeOk: boolean;
}

export interface FfmpegChoice52 {
  source: FfmpegChoiceSource52;
  ffmpegPath: string | null;
  /** Arabic explanation lines for diagnostics/settings UI. */
  diagnosticsAr: string[];
}

/**
 * Resolution priority for 5.2: a *valid and working* custom path from
 * settings wins, then the bundled copy, then PATH. An invalid or broken
 * custom path never silently wins and never blocks the fallbacks — it is
 * reported in diagnostics so the user can fix their setting.
 */
export function chooseFfmpegSource52(input: {
  customPath?: string | null;
  customProbeOk?: boolean;
  bundled: FfmpegCandidate52;
  path: FfmpegCandidate52;
  platform?: FfmpegPlatform52;
}): FfmpegChoice52 {
  const diagnosticsAr: string[] = [];
  const custom = input.customPath ?? null;
  if (custom !== null && custom.length > 0) {
    const validation = validateCustomFfmpegPath52(custom, {
      platform: input.platform ?? 'linux', kind: 'file',
    });
    if (!validation.ok) {
      diagnosticsAr.push(`مسار FFmpeg المخصص مرفوض: ${validation.reasonAr}`);
    } else if (!input.customProbeOk) {
      diagnosticsAr.push('مسار FFmpeg المخصص صالح شكلياً لكنه لم يجتز فحص التشغيل/القدرات.');
    } else {
      return { source: 'custom', ffmpegPath: validation.normalized, diagnosticsAr };
    }
  }
  if (input.bundled.path && input.bundled.probeOk) {
    return { source: 'bundled', ffmpegPath: input.bundled.path, diagnosticsAr };
  }
  if (input.bundled.path) {
    diagnosticsAr.push('النسخة المضمّنة موجودة لكنها لم تجتز فحص القدرات.');
  }
  if (input.path.path && input.path.probeOk) {
    diagnosticsAr.push('يُستخدم FFmpeg من PATH كاحتياط.');
    return { source: 'path', ffmpegPath: input.path.path, diagnosticsAr };
  }
  diagnosticsAr.push('لم يُعثر على FFmpeg صالح في أي مصدر.');
  return { source: 'missing', ffmpegPath: null, diagnosticsAr };
}

// ===========================================================================
// 5) Shape/text editing: align, distribute, aspect lock, Arabic-safe spacing
// ===========================================================================

export interface ElementBox52 {
  id: string;
  x: number; y: number;
  width: number; height: number;
}

function assertBoxes(boxes: readonly ElementBox52[]): void {
  const seen = new Set<string>();
  for (const b of boxes) {
    if (!b || typeof b.id !== 'string' || b.id.length === 0) {
      throw new RangeError('element box: id must be a non-empty string');
    }
    if (seen.has(b.id)) throw new RangeError(`element box: duplicate id ${b.id}`);
    seen.add(b.id);
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite)
      || b.width < 0 || b.height < 0) {
      throw new RangeError(`element box ${b.id}: geometry must be finite with size >= 0`);
    }
  }
}

/** Union bounds of the boxes, or null for an empty selection. */
export function groupBounds52(boxes: readonly ElementBox52[]): ElementBox52 | null {
  assertBoxes(boxes);
  if (boxes.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { id: '__group__', x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export type AlignMode52 =
  | 'left' | 'center-x' | 'right' | 'top' | 'middle-y' | 'bottom';

/**
 * Align boxes to the selection bounds (or to an explicit reference, e.g.
 * the frame). Only the aligned axis moves; sizes never change. A single
 * box aligned to itself is a no-op, aligned to a frame it centers/edges.
 */
export function alignElements52(
  boxes: readonly ElementBox52[], mode: AlignMode52,
  reference?: Omit<ElementBox52, 'id'>,
): ElementBox52[] {
  assertBoxes(boxes);
  if (boxes.length === 0) return [];
  const ref = reference ?? groupBounds52(boxes)!;
  return boxes.map((b) => {
    const out = { ...b };
    switch (mode) {
      case 'left': out.x = ref.x; break;
      case 'center-x': out.x = ref.x + (ref.width - b.width) / 2; break;
      case 'right': out.x = ref.x + ref.width - b.width; break;
      case 'top': out.y = ref.y; break;
      case 'middle-y': out.y = ref.y + (ref.height - b.height) / 2; break;
      case 'bottom': out.y = ref.y + ref.height - b.height; break;
    }
    return out;
  });
}

/**
 * Distribute 3+ boxes along an axis. The outermost boxes stay fixed;
 * 'centers' equalizes center spacing, 'gaps' equalizes the empty space
 * between boxes. Fewer than 3 boxes is a no-op copy. Input order is
 * preserved in the output (positions are computed in sorted order).
 */
export function distributeElements52(
  boxes: readonly ElementBox52[],
  axis: 'x' | 'y',
  mode: 'centers' | 'gaps' = 'gaps',
): ElementBox52[] {
  assertBoxes(boxes);
  const result = boxes.map((b) => ({ ...b }));
  if (boxes.length < 3) return result;
  const pos = (b: ElementBox52) => (axis === 'x' ? b.x : b.y);
  const size = (b: ElementBox52) => (axis === 'x' ? b.width : b.height);
  const sorted = [...result].sort((a, b) => pos(a) - pos(b) || a.id.localeCompare(b.id));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  if (mode === 'centers') {
    const startCenter = pos(first) + size(first) / 2;
    const endCenter = pos(last) + size(last) / 2;
    const step = (endCenter - startCenter) / (sorted.length - 1);
    sorted.forEach((b, i) => {
      const center = startCenter + step * i;
      if (axis === 'x') b.x = center - b.width / 2;
      else b.y = center - b.height / 2;
    });
  } else {
    const spanStart = pos(first);
    const spanEnd = pos(last) + size(last);
    const totalSize = sorted.reduce((sum, b) => sum + size(b), 0);
    const gap = (spanEnd - spanStart - totalSize) / (sorted.length - 1);
    let cursor = spanStart;
    for (const b of sorted) {
      if (axis === 'x') b.x = cursor;
      else b.y = cursor;
      cursor += size(b) + gap;
    }
  }
  return result;
}

/**
 * Resize keeping the aspect ratio. Give exactly one of newWidth/newHeight
 * (or both: the limiting one wins, contain-style). Anchor keeps the named
 * point fixed. Minimum size is enforced without breaking the ratio.
 */
export function lockAspectResize52(
  box: ElementBox52,
  target: { width?: number; height?: number },
  options: { anchor?: 'top-left' | 'center' | 'bottom-right'; minSize?: number } = {},
): ElementBox52 {
  assertBoxes([box]);
  if (box.width <= 0 || box.height <= 0) {
    throw new RangeError('lockAspectResize52: box must have positive size');
  }
  const ratio = box.width / box.height;
  const minSize = options.minSize ?? 1;
  let width: number;
  if (target.width !== undefined && target.height !== undefined) {
    width = Math.min(target.width, target.height * ratio);
  } else if (target.width !== undefined) {
    width = target.width;
  } else if (target.height !== undefined) {
    width = target.height * ratio;
  } else {
    throw new RangeError('lockAspectResize52: give width and/or height');
  }
  if (!Number.isFinite(width)) throw new RangeError('lockAspectResize52: target must be finite');
  width = Math.max(width, minSize, minSize * ratio);
  const height = width / ratio;
  const anchor = options.anchor ?? 'top-left';
  let { x, y } = box;
  if (anchor === 'center') {
    x = box.x + (box.width - width) / 2;
    y = box.y + (box.height - height) / 2;
  } else if (anchor === 'bottom-right') {
    x = box.x + box.width - width;
    y = box.y + box.height - height;
  }
  return { ...box, x, y, width, height };
}

/** Fit a box into a container (contain = fully visible, cover = fills). */
export function fitBoxWithin52(
  box: ElementBox52,
  container: Omit<ElementBox52, 'id'>,
  mode: 'contain' | 'cover' = 'contain',
): ElementBox52 {
  assertBoxes([box]);
  if (box.width <= 0 || box.height <= 0
    || !(container.width > 0) || !(container.height > 0)) {
    throw new RangeError('fitBoxWithin52: sizes must be positive');
  }
  const scaleX = container.width / box.width;
  const scaleY = container.height / box.height;
  const scale = mode === 'contain' ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY);
  const width = box.width * scale;
  const height = box.height * scale;
  return {
    ...box,
    x: container.x + (container.width - width) / 2,
    y: container.y + (container.height - height) / 2,
    width,
    height,
  };
}

// --- Arabic-safe text spacing ------------------------------------------------

const ARABIC_RE = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const STRONG_RTL_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const STRONG_LTR_RE = /[A-Za-z\u00c0-\u024f]/;

export function containsArabic52(text: string): boolean {
  return ARABIC_RE.test(text);
}

/** Direction of the first strong character; 'rtl' default for empty text
 *  (the app is Arabic-first). */
export function detectTextDirection52(text: string): 'rtl' | 'ltr' {
  for (const ch of text) {
    if (STRONG_RTL_RE.test(ch)) return 'rtl';
    if (STRONG_LTR_RE.test(ch)) return 'ltr';
  }
  return 'rtl';
}

export interface TextSpacing52 {
  /** Letter spacing in em that is safe to apply (0 for Arabic text). */
  letterSpacingEm: number;
  /** Word spacing in em (safe for Arabic: spaces don't join letters). */
  wordSpacingEm: number;
  /** Line height multiplier after clamping for the script. */
  lineHeight: number;
  /** Line height in px for the given font size. */
  lineHeightPx: number;
  direction: 'rtl' | 'ltr';
  /** True when the requested letter spacing was suppressed for Arabic. */
  letterSpacingSuppressed: boolean;
}

/**
 * Normalize text spacing without breaking Arabic letter joining: CSS-style
 * letter-spacing inserts space *between joined letters* and visually
 * disconnects Arabic words, so for Arabic text it is forced to 0 (word
 * spacing remains available). Arabic also gets a taller minimum line
 * height so diacritics/tashkeel are not clipped.
 */
export function normalizeTextSpacing52(input: {
  text: string;
  fontSize: number;
  lineHeight?: number;
  letterSpacingEm?: number;
  wordSpacingEm?: number;
}): TextSpacing52 {
  if (!(input.fontSize > 0) || !Number.isFinite(input.fontSize)) {
    throw new RangeError('normalizeTextSpacing52: fontSize must be positive');
  }
  const arabic = containsArabic52(input.text);
  const requestedLetter = input.letterSpacingEm ?? 0;
  const letterSpacingEm = arabic ? 0 : clamp(requestedLetter, -0.05, 0.5);
  const minLineHeight = arabic ? 1.4 : 1.1;
  const lineHeight = clamp(input.lineHeight ?? (arabic ? 1.6 : 1.25), minLineHeight, 3);
  return {
    letterSpacingEm,
    wordSpacingEm: clamp(input.wordSpacingEm ?? 0, -0.1, 1),
    lineHeight,
    lineHeightPx: lineHeight * input.fontSize,
    direction: detectTextDirection52(input.text),
    letterSpacingSuppressed: arabic && requestedLetter !== 0,
  };
}

/**
 * Split into grapheme clusters (letters + their diacritics stay together),
 * the safe unit for typewriter/reveal animations on Arabic text.
 */
export function graphemeClusters52(text: string): string[] {
  const Segmenter = (Intl as unknown as {
    Segmenter?: new (locale: string, opts: { granularity: string }) => {
      segment(s: string): Iterable<{ segment: string }>;
    };
  }).Segmenter;
  if (Segmenter) {
    return [...new Segmenter('ar', { granularity: 'grapheme' }).segment(text)]
      .map((s) => s.segment);
  }
  return [...text];
}
