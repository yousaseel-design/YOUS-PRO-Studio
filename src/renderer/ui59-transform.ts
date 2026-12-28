// YOUS-PRO Studio 5.9: preview transform handles («مستطيل 8 نقاط»).
//
// Asil asked for the 4.4.5-style selection rectangle in the preview:
// 8 handles to resize/stretch, drag inside to move, a rotation handle,
// and Warp (free corner drag) — instead of inspector sliders only.
// This module is the pure geometry; main.ts owns the overlay DOM and
// the drag transaction (one undo step per drag, keyframe-at-playhead
// aware). All coordinates are sequence pixels unless noted.
//
// Model mapping (all real, preview + export share the scene):
//   - move            -> transform.x/y (position keyframe if present)
//   - corner drag     -> free resize: transform.scaleX/scaleY
//   - Shift+corner    -> uniform transform.scale (aspect preserved)
//   - edge drag       -> stretch: scaleX (left/right) or scaleY
//   - rotation handle -> transform.rotation (Shift snaps to 15°)
//   - Warp corner     -> skewQuad.corners[i] offset (Alt or Warp mode)
// Opposite corner/edge stays fixed during resize/stretch; the centre
// shifts accordingly. Rotation is honoured: drags are computed in the
// element's local (rotated) axes.
import type { SkewQuad, Transform } from '../core/model.js';
import {
  defaultSkewQuad, isConvexQuad, normalizeSkewQuad, quadCorners,
} from '../core/fx51.js';

export interface Point59 { x: number; y: number }

export type HandleId59 =
  | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate' | 'move';

export const HANDLE_IDS59: readonly HandleId59[] = [
  'nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w',
];

/** Display geometry of the selected element at the playhead. */
export interface TransformBox59 {
  /** Centre in sequence px (anchor shift already applied). */
  cx: number;
  cy: number;
  /** Unscaled element box (sequence px). */
  boxW: number;
  boxH: number;
  /** Animated transform at the playhead. */
  transform: Transform;
  /** Animation/transition horizontal multiplier (display only). */
  scaleXMul: number;
  skewQuad?: SkewQuad;
}

export function halfExtents59(box: TransformBox59): { halfW: number; halfH: number } {
  const t = box.transform;
  return {
    halfW: (box.boxW / 2) * t.scale * (t.scaleX ?? 1) * box.scaleXMul,
    halfH: (box.boxH / 2) * t.scale * (t.scaleY ?? 1),
  };
}

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Local (unrotated, centre-relative) -> sequence point. */
export function localToSeq59(box: TransformBox59, p: Point59): Point59 {
  const r = rad(box.transform.rotation);
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return {
    x: box.cx + p.x * cos - p.y * sin,
    y: box.cy + p.x * sin + p.y * cos,
  };
}

/** Sequence point -> local (unrotated, centre-relative). */
export function seqToLocal59(box: TransformBox59, p: Point59): Point59 {
  const r = rad(-box.transform.rotation);
  const dx = p.x - box.cx;
  const dy = p.y - box.cy;
  return {
    x: dx * Math.cos(r) - dy * Math.sin(r),
    y: dx * Math.sin(r) + dy * Math.cos(r),
  };
}

/** The 4 display corners [nw, ne, se, sw] in sequence px, warp applied. */
export function displayCorners59(box: TransformBox59): Point59[] {
  const { halfW, halfH } = halfExtents59(box);
  const quad = box.skewQuad ? quadCorners(box.skewQuad) : null;
  const base: Point59[] = [
    { x: -halfW, y: -halfH }, { x: halfW, y: -halfH },
    { x: halfW, y: halfH }, { x: -halfW, y: halfH },
  ];
  return base.map((p, i) => {
    if (!quad) return localToSeq59(box, p);
    // Quad corners are fractions of the layer size from its top-left.
    return localToSeq59(box, {
      x: (quad[i]!.x - 0.5) * halfW * 2,
      y: (quad[i]!.y - 0.5) * halfH * 2,
    });
  });
}

/** Handle positions in sequence px (8 points + rotation handle). */
export function handlePositions59(
  box: TransformBox59, rotateOffsetPx: number,
): Record<Exclude<HandleId59, 'move'>, Point59> {
  const corners = displayCorners59(box);
  const mid = (a: Point59, b: Point59): Point59 => ({
    x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
  });
  const topMid = mid(corners[0]!, corners[1]!);
  const centre = { x: box.cx, y: box.cy };
  const dx = topMid.x - centre.x;
  const dy = topMid.y - centre.y;
  const len = Math.hypot(dx, dy) || 1;
  return {
    nw: corners[0]!, n: topMid, ne: corners[1]!,
    e: mid(corners[1]!, corners[2]!), se: corners[2]!,
    s: mid(corners[2]!, corners[3]!), sw: corners[3]!,
    w: mid(corners[3]!, corners[0]!),
    rotate: {
      x: topMid.x + (dx / len) * rotateOffsetPx,
      y: topMid.y + (dy / len) * rotateOffsetPx,
    },
  };
}

export interface TransformDragResult59 {
  /** New animated transform values (position/scale/rotation/stretch). */
  transform: Transform;
  /** Centre shift in sequence px (caller adds it to position). */
  centreShift: Point59;
  /** New skewQuad for warp drags; undefined = unchanged. */
  skewQuad?: SkewQuad;
}

const clampScale = (v: number): number =>
  Math.min(100, Math.max(0.001, v));

const CORNER_SIGNS: Record<string, { sx: number; sy: number; index: number }> = {
  nw: { sx: -1, sy: -1, index: 0 },
  ne: { sx: 1, sy: -1, index: 1 },
  se: { sx: 1, sy: 1, index: 2 },
  sw: { sx: -1, sy: 1, index: 3 },
};

/**
 * Compute the result of dragging `handle` to sequence point `pointer`,
 * given the box/transform captured at drag start. `startPointer` is
 * where the drag began. Pure: same inputs, same result.
 */
export function dragTransform59(
  start: TransformBox59,
  handle: HandleId59,
  startPointer: Point59,
  pointer: Point59,
  opts: { shiftKey: boolean; warp: boolean },
): TransformDragResult59 {
  const t0 = start.transform;
  const transform: Transform = { ...t0 };
  const { halfW, halfH } = halfExtents59(start);
  const local = seqToLocal59(start, pointer);
  const startLocal = seqToLocal59(start, startPointer);
  const noShift: Point59 = { x: 0, y: 0 };

  if (handle === 'move') {
    return {
      transform,
      centreShift: {
        x: pointer.x - startPointer.x,
        y: pointer.y - startPointer.y,
      },
    };
  }

  if (handle === 'rotate') {
    const angleOf = (p: Point59): number =>
      Math.atan2(p.y - start.cy, p.x - start.cx) * 180 / Math.PI;
    let rotation = t0.rotation + (angleOf(pointer) - angleOf(startPointer));
    if (opts.shiftKey) rotation = Math.round(rotation / 15) * 15;
    transform.rotation = rotation;
    return { transform, centreShift: noShift };
  }

  const corner = CORNER_SIGNS[handle];
  if (corner && opts.warp) {
    // Warp: move this corner freely; offset is a fraction of layer size.
    const quad = normalizeSkewQuad(start.skewQuad ?? defaultSkewQuad());
    const dxFrac = (local.x - startLocal.x) / Math.max(1, halfW * 2);
    const dyFrac = (local.y - startLocal.y) / Math.max(1, halfH * 2);
    const corners = quad.corners.map((c, i) => i === corner.index
      ? {
          x: Math.min(1, Math.max(-1, c.x + dxFrac)),
          y: Math.min(1, Math.max(-1, c.y + dyFrac)),
        }
      : { ...c }) as SkewQuad['corners'];
    const next: SkewQuad = { ...quad, corners };
    // Refuse folded (non-convex) quads: keep the start quad.
    if (!isConvexQuad(quadCorners(next))) {
      return { transform, centreShift: noShift, skewQuad: quad };
    }
    return { transform, centreShift: noShift, skewQuad: next };
  }

  if (corner) {
    const opp: Point59 = { x: -corner.sx * halfW, y: -corner.sy * halfH };
    if (opts.shiftKey) {
      // Uniform scale about the opposite corner (aspect preserved).
      const diag: Point59 = { x: corner.sx * halfW * 2, y: corner.sy * halfH * 2 };
      const len2 = diag.x * diag.x + diag.y * diag.y;
      const f = len2 > 0
        ? ((local.x - opp.x) * diag.x + (local.y - opp.y) * diag.y) / len2
        : 1;
      const factor = Math.min(50, Math.max(0.02, f));
      transform.scale = clampScale(t0.scale * factor);
      const centreLocal: Point59 = {
        x: opp.x + (0 - opp.x) * factor,
        y: opp.y + (0 - opp.y) * factor,
      };
      const shifted = localToSeq59(start, centreLocal);
      return {
        transform,
        centreShift: { x: shifted.x - start.cx, y: shifted.y - start.cy },
      };
    }
    // Free corner resize: stretch X and Y independently.
    const newHalfW = Math.max(2, Math.abs(local.x - opp.x) / 2);
    const newHalfH = Math.max(2, Math.abs(local.y - opp.y) / 2);
    transform.scaleX = clampScale((t0.scaleX ?? 1) * (newHalfW / halfW));
    transform.scaleY = clampScale((t0.scaleY ?? 1) * (newHalfH / halfH));
    const centreLocal: Point59 = {
      x: (opp.x + local.x) / 2,
      y: (opp.y + local.y) / 2,
    };
    const shifted = localToSeq59(start, centreLocal);
    return {
      transform,
      centreShift: { x: shifted.x - start.cx, y: shifted.y - start.cy },
    };
  }

  // Edge handles: stretch one axis, opposite edge fixed. In warp mode
  // the edge pair of quad corners moves instead (same visual stretch,
  // stored as warp); the plain path uses scaleX/scaleY.
  const horizontal = handle === 'e' || handle === 'w';
  const sign = handle === 'e' || handle === 's' ? 1 : -1;
  if (opts.warp) {
    const quad = normalizeSkewQuad(start.skewQuad ?? defaultSkewQuad());
    const indices = handle === 'e' ? [1, 2]
      : handle === 'w' ? [0, 3]
        : handle === 's' ? [2, 3] : [0, 1];
    const dFrac = horizontal
      ? (local.x - startLocal.x) / Math.max(1, halfW * 2)
      : (local.y - startLocal.y) / Math.max(1, halfH * 2);
    const corners = quad.corners.map((c, i) => {
      if (!indices.includes(i)) return { ...c };
      return horizontal
        ? { x: Math.min(1, Math.max(-1, c.x + dFrac)), y: c.y }
        : { x: c.x, y: Math.min(1, Math.max(-1, c.y + dFrac)) };
    }) as SkewQuad['corners'];
    const next: SkewQuad = { ...quad, corners };
    if (!isConvexQuad(quadCorners(next))) {
      return { transform, centreShift: noShift, skewQuad: quad };
    }
    return { transform, centreShift: noShift, skewQuad: next };
  }
  if (horizontal) {
    const oppX = -sign * halfW;
    const newHalfW = Math.max(2, Math.abs(local.x - oppX) / 2);
    transform.scaleX = clampScale((t0.scaleX ?? 1) * (newHalfW / halfW));
    const shifted = localToSeq59(start, { x: (oppX + local.x) / 2, y: 0 });
    return {
      transform,
      centreShift: { x: shifted.x - start.cx, y: shifted.y - start.cy },
    };
  }
  const oppY = -sign * halfH;
  const newHalfH = Math.max(2, Math.abs(local.y - oppY) / 2);
  transform.scaleY = clampScale((t0.scaleY ?? 1) * (newHalfH / halfH));
  const shifted = localToSeq59(start, { x: 0, y: (oppY + local.y) / 2 });
  return {
    transform,
    centreShift: { x: shifted.x - start.cx, y: shifted.y - start.cy },
  };
}
