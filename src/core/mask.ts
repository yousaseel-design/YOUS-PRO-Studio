/**
 * Phase-6 clip mask alpha math (pure). This is the reference implementation
 * shared by the Canvas2D compositor path; the WebGL2 fragment shader in
 * src/renderer/compositor.ts mirrors these exact formulas so both paths
 * agree semantically (same signed-distance field, same feather curve).
 *
 * Coordinates: mask x/y/w/h are fractions of the layer rect (x,y top-left).
 * Feather is a fraction of the layer's smaller pixel dimension; alpha is 1
 * well inside the shape, 0 well outside, 0.5 exactly on the edge, with a
 * smoothstep ramp across +/- featherPx around the edge.
 */
import type { ClipMask } from './model.js';

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * Signed distance in layer pixels from point (u, v) — layer-rect fractions —
 * to the mask shape edge. Negative inside, positive outside.
 * Rect distance is exact; ellipse uses the standard approximation
 * (|q| - 1) * min(rx, ry) with q the radius-normalized offset.
 */
export function maskSignedDistancePx(
  mask: ClipMask, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  const px = u * layerWpx;
  const py = v * layerHpx;
  const mx = mask.x * layerWpx;
  const my = mask.y * layerHpx;
  const mw = mask.w * layerWpx;
  const mh = mask.h * layerHpx;
  if (mask.type === 'ellipse') {
    const rx = Math.max(0.001, mw / 2);
    const ry = Math.max(0.001, mh / 2);
    const qx = (px - (mx + mw / 2)) / rx;
    const qy = (py - (my + mh / 2)) / ry;
    return (Math.hypot(qx, qy) - 1) * Math.min(rx, ry);
  }
  const dx = Math.max(mx - px, px - (mx + mw));
  const dy = Math.max(my - py, py - (my + mh));
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
    + Math.min(Math.max(dx, dy), 0);
}

/** Mask alpha 0..1 at layer-rect fraction (u, v), honoring feather/invert. */
export function maskAlphaAt(
  mask: ClipMask, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  const dist = maskSignedDistancePx(mask, u, v, layerWpx, layerHpx);
  const featherPx = mask.feather * Math.min(layerWpx, layerHpx);
  let alpha: number;
  if (featherPx <= 0.001) {
    alpha = dist <= 0 ? 1 : 0;
  } else {
    const t = clamp01((dist + featherPx) / (2 * featherPx));
    alpha = 1 - (t * t * (3 - 2 * t)); // smoothstep ramp, 0.5 at the edge
  }
  return mask.invert ? 1 - alpha : alpha;
}

// ---------------------------------------------------------------------------
// 5.1 free-path (polygon) mask. Same coordinate/feather conventions as the
// phase-6 rect/ellipse mask: points are fractions of the layer rect (they may
// sit outside it, -1..2, like the rect mask's x/y), feather is a fraction of
// the layer's smaller pixel dimension, alpha is 1 well inside, 0 well
// outside, 0.5 on an edge, smoothstep across +/- featherPx. The signed
// distance is the exact distance to the nearest polygon edge (in layer
// pixels), signed by an even-odd point-in-polygon test, so self-intersecting
// paths cut holes where the winding crosses twice. This is the CPU reference;
// a GPU path can mirror it with a point-list uniform or a rasterized alpha
// texture produced from freeMaskAlphaAt.
// ---------------------------------------------------------------------------

export interface MaskPoint { x: number; y: number; }

export interface FreeMask {
  type: 'free';
  /** Polygon vertices in layer-rect fractions, implicitly closed. */
  points: MaskPoint[];
  /** 0..0.5, fraction of the layer's smaller pixel dimension. */
  feather: number;
  invert: boolean;
}

/** Rect/ellipse (phase 6) or free polygon (5.1). */
export type AnyClipMask = ClipMask | FreeMask;

export const MIN_FREE_MASK_POINTS = 3;
export const MAX_FREE_MASK_POINTS = 256;
/** Vertex coordinates are layer-rect fractions allowed in this range. */
export const FREE_MASK_COORD_MIN = -1;
export const FREE_MASK_COORD_MAX = 2;

export function isFreeMask(mask: AnyClipMask): mask is FreeMask {
  return mask.type === 'free';
}

export function defaultFreeMask(): FreeMask {
  return {
    type: 'free',
    points: [
      { x: 0.5, y: 0.08 }, { x: 0.92, y: 0.9 }, { x: 0.08, y: 0.9 },
    ],
    feather: 0,
    invert: false,
  };
}

/** Signed polygon area in fraction^2 (shoelace); sign follows winding. */
export function polygonArea(points: readonly MaskPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/**
 * Structural validation for a free mask (for the document validator).
 * Returns human-readable problems; empty array means valid. A degenerate
 * (near-zero-area) polygon is reported, since it can never show anything.
 */
export function validateFreeMask(mask: unknown): string[] {
  const errors: string[] = [];
  if (mask === null || typeof mask !== 'object') return ['free mask: expected an object'];
  const m = mask as Partial<FreeMask>;
  if (m.type !== 'free') errors.push('free mask: type must be "free"');
  if (!Array.isArray(m.points)) {
    errors.push('free mask: points must be an array');
  } else {
    if (m.points.length < MIN_FREE_MASK_POINTS) {
      errors.push(`free mask: needs at least ${MIN_FREE_MASK_POINTS} points, got ${m.points.length}`);
    }
    if (m.points.length > MAX_FREE_MASK_POINTS) {
      errors.push(`free mask: at most ${MAX_FREE_MASK_POINTS} points, got ${m.points.length}`);
    }
    m.points.forEach((p, i) => {
      if (p === null || typeof p !== 'object'
        || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        errors.push(`free mask: point ${i} must have finite x/y`);
        return;
      }
      if (p.x < FREE_MASK_COORD_MIN || p.x > FREE_MASK_COORD_MAX
        || p.y < FREE_MASK_COORD_MIN || p.y > FREE_MASK_COORD_MAX) {
        errors.push(
          `free mask: point ${i} outside ${FREE_MASK_COORD_MIN}..${FREE_MASK_COORD_MAX} layer fractions`,
        );
      }
    });
    if (errors.length === 0 && Math.abs(polygonArea(m.points)) < 1e-9) {
      errors.push('free mask: polygon is degenerate (zero area)');
    }
  }
  if (!Number.isFinite(m.feather) || (m.feather as number) < 0 || (m.feather as number) > 0.5) {
    errors.push('free mask: feather must be within 0..0.5');
  }
  if (typeof m.invert !== 'boolean') errors.push('free mask: invert must be a boolean');
  return errors;
}

/**
 * Coerce untrusted/partial input into a valid FreeMask: non-finite points are
 * dropped, coordinates clamped to the allowed range, consecutive duplicates
 * (and a closing duplicate of the first point) removed, count capped.
 * Returns null when fewer than 3 usable points remain or the polygon is
 * degenerate — callers should treat null as "no mask", never render garbage.
 */
export function normalizeFreeMask(input: unknown): FreeMask | null {
  if (input === null || typeof input !== 'object') return null;
  const m = input as Partial<FreeMask>;
  if (!Array.isArray(m.points)) return null;
  const clampCoord = (v: number): number =>
    Math.min(FREE_MASK_COORD_MAX, Math.max(FREE_MASK_COORD_MIN, v));
  const points: MaskPoint[] = [];
  for (const p of m.points) {
    if (p === null || typeof p !== 'object'
      || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const point = { x: clampCoord(p.x), y: clampCoord(p.y) };
    const prev = points[points.length - 1];
    if (prev && Math.abs(prev.x - point.x) < 1e-9 && Math.abs(prev.y - point.y) < 1e-9) continue;
    points.push(point);
    if (points.length >= MAX_FREE_MASK_POINTS) break;
  }
  while (points.length > 1) {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) points.pop();
    else break;
  }
  if (points.length < MIN_FREE_MASK_POINTS) return null;
  if (Math.abs(polygonArea(points)) < 1e-9) return null;
  const feather = Number.isFinite(m.feather)
    ? Math.min(0.5, Math.max(0, m.feather as number)) : 0;
  return { type: 'free', points, feather, invert: m.invert === true };
}

/** Even-odd point-in-polygon test in layer-rect fractions. */
export function pointInPolygon(
  points: readonly MaskPoint[], u: number, v: number,
): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if ((a.y > v) !== (b.y > v)) {
      const xCross = a.x + ((v - a.y) / (b.y - a.y)) * (b.x - a.x);
      if (u < xCross) inside = !inside;
    }
  }
  return inside;
}

function distanceToSegmentPx(
  px: number, py: number, ax: number, ay: number, bx: number, by: number,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const lenSq = abx * abx + aby * aby;
  const t = lenSq <= 0 ? 0
    : Math.min(1, Math.max(0, ((px - ax) * abx + (py - ay) * aby) / lenSq));
  return Math.hypot(px - (ax + t * abx), py - (ay + t * aby));
}

/**
 * Signed distance in layer pixels from (u, v) to the nearest polygon edge.
 * Negative inside, positive outside (same convention as maskSignedDistancePx).
 * Exact edge distance, so feather is uniform even at sharp corners.
 * Cost is O(points) per query; rasterizers should bound the scan to the
 * polygon bbox expanded by featherPx.
 */
export function polygonSignedDistancePx(
  points: readonly MaskPoint[], u: number, v: number,
  layerWpx: number, layerHpx: number,
): number {
  const px = u * layerWpx;
  const py = v * layerHpx;
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const d = distanceToSegmentPx(
      px, py, a.x * layerWpx, a.y * layerHpx, b.x * layerWpx, b.y * layerHpx,
    );
    if (d < best) best = d;
  }
  if (!Number.isFinite(best)) return Number.POSITIVE_INFINITY;
  return pointInPolygon(points, u, v) ? -best : best;
}

/** Free-mask alpha 0..1 at layer-rect fraction (u, v), honoring feather/invert. */
export function freeMaskAlphaAt(
  mask: FreeMask, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  if (mask.points.length < MIN_FREE_MASK_POINTS) return mask.invert ? 1 : 0;
  const dist = polygonSignedDistancePx(mask.points, u, v, layerWpx, layerHpx);
  const featherPx = mask.feather * Math.min(layerWpx, layerHpx);
  let alpha: number;
  if (featherPx <= 0.001) {
    alpha = dist <= 0 ? 1 : 0;
  } else {
    const t = clamp01((dist + featherPx) / (2 * featherPx));
    alpha = 1 - (t * t * (3 - 2 * t));
  }
  return mask.invert ? 1 - alpha : alpha;
}

/** Alpha for any mask kind; the single entry point compositors should call. */
export function anyMaskAlphaAt(
  mask: AnyClipMask, u: number, v: number, layerWpx: number, layerHpx: number,
): number {
  return mask.type === 'free'
    ? freeMaskAlphaAt(mask, u, v, layerWpx, layerHpx)
    : maskAlphaAt(mask, u, v, layerWpx, layerHpx);
}
