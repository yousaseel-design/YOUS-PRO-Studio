import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FxFrameCache, MOTION_PRESETS, TEXT_FILTER_PRESETS,
  affineMatrix, applyClipEffects, applyMatrix3, applyParallax,
  boxBlurRgba, chromaticRgba, clipEffectsCacheKey, composeTransforms,
  defaultClipEffects, defaultSkewQuad, defaultTextFilters,
  estimateTemplateRotation, generateMotionPreset, glowRgba,
  gradientEndpoints, grainRgba, homographyFromPoints, isConvexQuad,
  isIdentityClipEffects, isIdentitySkewQuad, multiplyMatrix3,
  normalizeClipEffects, normalizeSkewQuad, normalizeTextFilters,
  parallaxFactor, parallaxOffset, pixelateRgba, quadCorners,
  quadHomography, resolveParentChain, sharpenRgba, textFilterDrawPlan,
  validateClipEffects, validateParenting, validateSkewQuad,
  validateTextFilters,
  type ClipEffects, type LayerNode,
} from '../src/core/fx51.js';
import {
  anyMaskAlphaAt, defaultFreeMask, freeMaskAlphaAt, normalizeFreeMask,
  pointInPolygon, polygonSignedDistancePx, validateFreeMask,
  type FreeMask,
} from '../src/core/mask.js';
import { evaluateTrack, validateTrack } from '../src/core/keyframes.js';
import type { GrayFrame } from '../src/core/motion.js';

const rgba = (
  w: number, h: number,
  fill: (x: number, y: number) => [number, number, number, number],
): Uint8ClampedArray => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const [r, g, b, a] = fill(x, y);
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
    }
  }
  return data;
};
const px = (d: Uint8ClampedArray, w: number, x: number, y: number): number[] => {
  const i = (y * w + x) * 4;
  return [d[i]!, d[i + 1]!, d[i + 2]!, d[i + 3]!];
};
const near = (a: number, b: number, eps: number, msg?: string): void => {
  assert.ok(Math.abs(a - b) <= eps, msg ?? `${a} !~= ${b} (eps ${eps})`);
};

// ------------------------------------------------------------ clip effects

test('clip effects: defaults are off but pre-tuned; normalize clamps', () => {
  const d = defaultClipEffects();
  assert.equal(isIdentityClipEffects(d), true);
  assert.deepEqual(validateClipEffects(d), []);
  const n = normalizeClipEffects({
    blur: { enabled: true, radiusPx: 999 },
    sharpen: { enabled: true, amount: -5 },
    grain: { enabled: true, amount: Number.NaN, seed: -1 },
    chromatic: { enabled: true, shiftPx: 3, angleDeg: 370 },
    pixelate: { enabled: true, blockSizePx: 8.6 },
  });
  assert.equal(n.blur.radiusPx, 48);
  assert.equal(n.sharpen.amount, 0);
  assert.equal(n.grain.amount, d.grain.amount); // NaN -> tuned default
  assert.equal(n.chromatic.angleDeg, 10);
  assert.equal(n.pixelate.blockSizePx, 9);
  assert.equal(isIdentityClipEffects(n), false);
  assert.ok(validateClipEffects({ blur: { enabled: 'yes', radiusPx: 999 } }).length > 0);
  assert.ok(validateClipEffects(null).length > 0);
});

test('box blur: uniform frame unchanged, impulse spreads, input untouched', () => {
  const flat = rgba(16, 16, () => [80, 120, 160, 255]);
  assert.deepEqual([...boxBlurRgba(flat, 16, 16, 5)], [...flat]);
  const impulse = rgba(21, 21, (x, y) => (x === 10 && y === 10
    ? [255, 255, 255, 255] : [0, 0, 0, 255]));
  const before = [...impulse];
  const blurred = boxBlurRgba(impulse, 21, 21, 2);
  assert.deepEqual([...impulse], before);
  const center = px(blurred, 21, 10, 10)[0]!;
  assert.ok(center > 0 && center < 60, `center ${center}`);
  assert.ok(px(blurred, 21, 12, 10)[0]! > 0, 'energy reached radius edge');
  assert.equal(px(blurred, 21, 14, 10)[0], 0);
  let sum = 0;
  for (let i = 0; i < blurred.length; i += 4) sum += blurred[i]!;
  near(sum, 255, 30, 'blur roughly conserves energy');
  const copy = boxBlurRgba(flat, 16, 16, 0);
  assert.deepEqual([...copy], [...flat]);
  assert.notEqual(copy, flat);
});

test('sharpen: flat unchanged, step edge overshoots both sides', () => {
  const flat = rgba(8, 8, () => [100, 100, 100, 200]);
  assert.deepEqual([...sharpenRgba(flat, 8, 8, 1)], [...flat]);
  const edge = rgba(8, 4, (x) => (x < 4 ? [100, 100, 100, 255] : [200, 200, 200, 255]));
  const out = sharpenRgba(edge, 8, 4, 0.5);
  assert.ok(px(out, 8, 3, 1)[0]! < 100, 'dark side darker');
  assert.ok(px(out, 8, 4, 1)[0]! > 200, 'bright side brighter');
  assert.equal(px(out, 8, 4, 1)[3], 255);
});

test('glow: bright dot blooms, dark frame below threshold untouched', () => {
  const dark = rgba(16, 16, () => [30, 30, 30, 255]);
  const darkOut = glowRgba(dark, 16, 16, { radiusPx: 6, intensity: 1, threshold: 0.6 });
  assert.deepEqual([...darkOut], [...dark]);
  const dot = rgba(31, 31, (x, y) => (x === 15 && y === 15
    ? [255, 240, 200, 255] : [10, 10, 10, 255]));
  const out = glowRgba(dot, 31, 31, { radiusPx: 6, intensity: 1, threshold: 0.5 });
  assert.ok(px(out, 31, 19, 15)[0]! > 10, 'neighbor brightened by bloom');
  assert.ok(px(out, 31, 15, 15)[0]! >= 250);
  assert.equal(px(out, 31, 19, 15)[3], 255);
  // Glow only brightens (screen blend), never darkens.
  for (let i = 0; i < out.length; i++) assert.ok(out[i]! >= dot[i]! - 1);
});

test('grain: deterministic per seed+frame, animated across frames', () => {
  const base = rgba(32, 32, () => [128, 128, 128, 255]);
  const opts = { amount: 0.2, seed: 42, frame: 5, monochrome: true };
  const a = grainRgba(base, 32, 32, opts);
  const b = grainRgba(base, 32, 32, opts);
  const nextFrame = grainRgba(base, 32, 32, { ...opts, frame: 6 });
  const otherSeed = grainRgba(base, 32, 32, { ...opts, seed: 43 });
  assert.deepEqual([...a], [...b]);
  assert.notDeepEqual([...a], [...nextFrame]);
  assert.notDeepEqual([...a], [...otherSeed]);
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    sum += a[i]!;
    assert.equal(a[i], a[i + 1], 'monochrome: channels move together');
    assert.equal(a[i + 3], 255, 'alpha preserved');
  }
  near(sum / (32 * 32), 128, 4, 'grain mean stays at base level');
  assert.deepEqual([...grainRgba(base, 32, 32, { amount: 0 })], [...base]);
});

test('chromatic: red/blue fringes on opposite sides of an edge', () => {
  const img = rgba(16, 4, (x) => (x < 8 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const out = chromaticRgba(img, 16, 4, { shiftPx: 2, angleDeg: 0 });
  assert.deepEqual(px(out, 16, 6, 1), [255, 0, 0, 255], 'red fringe left of edge');
  assert.deepEqual(px(out, 16, 9, 1), [255, 255, 0, 255], 'blue missing right of edge');
  assert.deepEqual(px(out, 16, 2, 1), [0, 0, 0, 255]);
  assert.deepEqual([...chromaticRgba(img, 16, 4, { shiftPx: 0 })], [...img]);
});

test('pixelate: exact block averages including alpha', () => {
  const img = rgba(4, 4, (x, y) => [x * 40, y * 40, 100, x < 2 ? 255 : 0]);
  const out = pixelateRgba(img, 4, 4, 2);
  assert.deepEqual(px(out, 4, 0, 0), [20, 20, 100, 255]);
  assert.deepEqual(px(out, 4, 1, 1), [20, 20, 100, 255]);
  assert.deepEqual(px(out, 4, 3, 3), [100, 100, 100, 0]);
  assert.deepEqual([...pixelateRgba(img, 4, 4, 1)], [...img]);
});

test('applyClipEffects: pipeline, identity copy, size guards, cache', () => {
  const img = rgba(24, 24, (x, y) => [x * 10, y * 10, 128, 255]);
  const identity = applyClipEffects(img, 24, 24, defaultClipEffects());
  assert.deepEqual([...identity], [...img]);
  assert.notEqual(identity, img);
  const fx: ClipEffects = normalizeClipEffects({
    blur: { enabled: true, radiusPx: 3 },
    grain: { enabled: true, amount: 0.15, seed: 9 },
  });
  const out1 = applyClipEffects(img, 24, 24, fx, 0);
  const out2 = applyClipEffects(img, 24, 24, fx, 0);
  assert.deepEqual([...out1], [...out2]);
  assert.notDeepEqual([...out1], [...img]);
  assert.throws(() => applyClipEffects(img, 10, 10, fx), RangeError);
  assert.throws(() => boxBlurRgba(img, 5000, 5000, 2), RangeError);
  assert.notEqual(
    clipEffectsCacheKey(fx, 24, 24, 0), clipEffectsCacheKey(fx, 24, 24, 1),
    'grain frame is part of the key',
  );
  const noGrain = normalizeClipEffects({ blur: { enabled: true, radiusPx: 3 } });
  assert.equal(
    clipEffectsCacheKey(noGrain, 24, 24, 0), clipEffectsCacheKey(noGrain, 24, 24, 99),
  );
  const cache = new FxFrameCache(2, 1024);
  cache.set('a', new Uint8ClampedArray(400));
  cache.set('b', new Uint8ClampedArray(400));
  assert.ok(cache.get('a'));
  cache.set('c', new Uint8ClampedArray(400));
  assert.equal(cache.get('b'), undefined, 'LRU evicted least recent');
  assert.ok(cache.byteSize <= 1024);
  cache.set('huge', new Uint8ClampedArray(2048));
  assert.equal(cache.get('huge'), undefined, 'oversize frame not cached');
});

// ---------------------------------------------------------------- free mask

const triangle: FreeMask = {
  type: 'free',
  points: [{ x: 0.5, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }],
  feather: 0, invert: false,
};

test('free mask: inside/outside, feather midpoint, invert', () => {
  assert.equal(freeMaskAlphaAt(triangle, 0.5, 0.6, 200, 200), 1);
  assert.equal(freeMaskAlphaAt(triangle, 0.05, 0.05, 200, 200), 0);
  assert.equal(freeMaskAlphaAt({ ...triangle, invert: true }, 0.5, 0.6, 200, 200), 0);
  const feathered = { ...triangle, feather: 0.1 };
  // Midpoint of the base edge (y=0.9) sits exactly on the boundary.
  near(freeMaskAlphaAt(feathered, 0.5, 0.9, 200, 200), 0.5, 0.02);
  const justInside = freeMaskAlphaAt(feathered, 0.5, 0.86, 200, 200);
  const justOutside = freeMaskAlphaAt(feathered, 0.5, 0.94, 200, 200);
  assert.ok(justInside > 0.5 && justOutside < 0.5);
  assert.ok(justInside > justOutside);
  assert.equal(freeMaskAlphaAt(feathered, 0.5, 0.5, 200, 200), 1);
  // Signed distance: sign + magnitude in px.
  near(polygonSignedDistancePx(triangle.points, 0.5, 0.8, 200, 200), -20, 1);
  near(polygonSignedDistancePx(triangle.points, 0.5, 1.0, 200, 200), 20, 1);
});

test('free mask: concave polygon, validation, normalization', () => {
  const arrow = [
    { x: 0, y: 0 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }, { x: 0.3, y: 0.5 },
  ];
  assert.equal(pointInPolygon(arrow, 0.6, 0.5), true);
  assert.equal(pointInPolygon(arrow, 0.1, 0.5), false, 'notch is outside');
  assert.deepEqual(validateFreeMask(triangle), []);
  assert.ok(validateFreeMask({ ...triangle, points: triangle.points.slice(0, 2) }).length > 0);
  assert.ok(validateFreeMask({
    ...triangle, points: [...triangle.points, { x: 5, y: 0 }],
  }).length > 0);
  assert.ok(validateFreeMask({
    type: 'free', feather: 0, invert: false,
    points: [{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }],
  }).some((e) => e.includes('degenerate')));
  const normalized = normalizeFreeMask({
    type: 'free', feather: 9, invert: true,
    points: [
      { x: 0.5, y: 0.1 }, { x: 0.5, y: 0.1 }, // consecutive duplicate
      { x: 3, y: 0.9 }, // clamped to 2
      { x: 0.1, y: 0.9 }, { x: 0.5, y: 0.1 }, // closing duplicate
    ],
  });
  assert.ok(normalized);
  assert.equal(normalized.points.length, 3);
  assert.equal(normalized.points[1]!.x, 2);
  assert.equal(normalized.feather, 0.5);
  assert.equal(normalizeFreeMask({ points: [{ x: 0, y: 0 }] }), null);
  assert.equal(normalizeFreeMask(null), null);
  assert.deepEqual(validateFreeMask(defaultFreeMask()), []);
  // anyMaskAlphaAt still serves the phase-6 rect mask unchanged.
  const rect = { type: 'rect' as const, x: 0.25, y: 0.25, w: 0.5, h: 0.5, feather: 0, invert: false };
  assert.equal(anyMaskAlphaAt(rect, 0.5, 0.5, 100, 100), 1);
  assert.equal(anyMaskAlphaAt(triangle, 0.5, 0.6, 100, 100), 1);
});

// ------------------------------------------------------------- skew / quad

test('affine matrix: translate/scale/rotate/skew/anchor', () => {
  const moved = affineMatrix({ x: 10, y: 20, scaleX: 2, scaleY: 3 });
  assert.deepEqual(applyMatrix3(moved, { x: 1, y: 1 }), { x: 12, y: 23 });
  const rotated = affineMatrix({ rotationDeg: 90 });
  const p = applyMatrix3(rotated, { x: 1, y: 0 })!;
  near(p.x, 0, 1e-9); near(p.y, 1, 1e-9);
  const skewed = affineMatrix({ skewXDeg: 45 });
  const s = applyMatrix3(skewed, { x: 0, y: 1 })!;
  near(s.x, 1, 1e-9); near(s.y, 1, 1e-9);
  const anchored = affineMatrix({ scaleX: 2, scaleY: 2, anchorX: 5, anchorY: 5 });
  assert.deepEqual(applyMatrix3(anchored, { x: 5, y: 5 }), { x: 5, y: 5 });
  const composed = multiplyMatrix3(
    affineMatrix({ x: 10, y: 0 }), affineMatrix({ scaleX: 2, scaleY: 2 }),
  );
  assert.deepEqual(applyMatrix3(composed, { x: 1, y: 1 }), { x: 12, y: 2 });
});

test('homography: exact corner mapping, perspective, degenerate rejected', () => {
  const unit = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  const identity = homographyFromPoints(unit, unit)!;
  const c = applyMatrix3(identity, { x: 0.3, y: 0.7 })!;
  near(c.x, 0.3, 1e-9); near(c.y, 0.7, 1e-9);
  const trapezoid = [
    { x: 0.2, y: 0 }, { x: 0.8, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
  ];
  const h = homographyFromPoints(unit, trapezoid)!;
  unit.forEach((src, i) => {
    const mapped = applyMatrix3(h, src)!;
    near(mapped.x, trapezoid[i]!.x, 1e-9);
    near(mapped.y, trapezoid[i]!.y, 1e-9);
  });
  const center = applyMatrix3(h, { x: 0.5, y: 0.5 })!;
  near(center.x, 0.5, 1e-9);
  near(center.y, 0.375, 1e-9, 'center maps to diagonal intersection');
  assert.equal(homographyFromPoints(unit, [
    { x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 },
  ]), null, 'collinear triple rejected');
  assert.equal(homographyFromPoints(unit, [
    { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 },
  ]), null, 'duplicate rejected');
  assert.equal(homographyFromPoints(unit, unit.slice(0, 3)), null);
});

test('skew quad: corners, convexity, homography, validation', () => {
  const identity = defaultSkewQuad();
  assert.equal(isIdentitySkewQuad(identity), true);
  assert.deepEqual(validateSkewQuad(identity), []);
  const h = quadHomography(identity)!;
  const p = applyMatrix3(h, { x: 0.25, y: 0.75 })!;
  near(p.x, 0.25, 1e-9); near(p.y, 0.75, 1e-9);
  const tilted = normalizeSkewQuad({
    skewXDeg: 999,
    corners: [{ x: 0.1, y: 0 }, { x: -0.1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
  });
  assert.equal(tilted.skewXDeg, 60, 'skew clamped to slider limit');
  const corners = quadCorners(normalizeSkewQuad({
    corners: [{ x: 0.1, y: 0.05 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
  }));
  assert.deepEqual(corners[0], { x: 0.1, y: 0.05 });
  assert.equal(isConvexQuad(corners), true);
  assert.equal(isConvexQuad([
    { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 1 },
  ]), false, 'bowtie is not convex');
  const folded = normalizeSkewQuad({
    corners: [{ x: 0.9, y: 0.9 }, { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
  });
  assert.equal(quadHomography(folded), null);
  assert.ok(validateSkewQuad(folded).length > 0);
  assert.ok(validateSkewQuad({ skewXDeg: 0, skewYDeg: 0, corners: [] }).length > 0);
});

// ------------------------------------------------- parenting + parallax

test('parenting: world transform composes through the chain', () => {
  const nodes: LayerNode[] = [
    { id: 'root', transform: { x: 100, y: 50, scale: 2, rotationDeg: 0, opacity: 0.5 } },
    { id: 'mid', parentId: 'root', transform: { x: 10, y: 0, scale: 1, rotationDeg: 90 } },
    { id: 'leaf', parentId: 'mid', transform: { x: 5, y: 0, scale: 1, rotationDeg: 0, opacity: 0.5 }, depth: 0.8 },
    { id: 'free', transform: { x: 1, y: 2, scale: 1, rotationDeg: 0 } },
  ];
  const leaf = resolveParentChain(nodes, 'leaf');
  assert.ok(leaf.ok);
  assert.deepEqual(leaf.chain, ['root', 'mid', 'leaf']);
  // root scale 2: mid lands at (100+20, 50); leaf offset rotated 90deg, scaled 2.
  near(leaf.transform.x, 120, 1e-9);
  near(leaf.transform.y, 60, 1e-9);
  near(leaf.transform.scale, 2, 1e-9);
  near(leaf.transform.rotationDeg, 90, 1e-9);
  near(leaf.transform.opacity, 0.25, 1e-9);
  assert.equal(leaf.depth, 0.8);
  const origin = applyMatrix3(leaf.matrix, { x: 0, y: 0 })!;
  near(origin.x, 120, 1e-9); near(origin.y, 60, 1e-9);
  const free = resolveParentChain(nodes, 'free');
  assert.ok(free.ok && free.chain.length === 1);
  assert.deepEqual(validateParenting(nodes), []);
  const composed = composeTransforms([
    { x: 10, y: 0, scale: 1, rotationDeg: 0 },
    { x: 0, y: 5, scale: 1, rotationDeg: 0 },
  ]);
  assert.deepEqual(applyMatrix3(composed.matrix, { x: 0, y: 0 }), { x: 10, y: 5 });
});

test('parenting: cycle / missing / depth reported, never hangs', () => {
  const cyclic: LayerNode[] = [
    { id: 'a', parentId: 'b', transform: { x: 0, y: 0, scale: 1, rotationDeg: 0 } },
    { id: 'b', parentId: 'a', transform: { x: 0, y: 0, scale: 1, rotationDeg: 0 } },
  ];
  const cycle = resolveParentChain(cyclic, 'a');
  assert.ok(!cycle.ok && cycle.error === 'cycle');
  assert.ok(validateParenting(cyclic).some((e) => e.includes('cycle')));
  const orphan: LayerNode[] = [
    { id: 'a', parentId: 'ghost', transform: { x: 0, y: 0, scale: 1, rotationDeg: 0 } },
  ];
  const missing = resolveParentChain(orphan, 'a');
  assert.ok(!missing.ok && missing.error === 'missing-parent');
  assert.ok(validateParenting(orphan).length > 0);
  const notFound = resolveParentChain(orphan, 'zzz');
  assert.ok(!notFound.ok && notFound.error === 'not-found');
  const deep: LayerNode[] = Array.from({ length: 40 }, (_, i) => ({
    id: `n${i}`,
    parentId: i === 0 ? null : `n${i - 1}`,
    transform: { x: 0, y: 0, scale: 1, rotationDeg: 0 },
  }));
  const tooDeep = resolveParentChain(deep, 'n39');
  assert.ok(!tooDeep.ok && tooDeep.error === 'too-deep');
  assert.ok(resolveParentChain(deep, 'n39', 64).ok);
  assert.ok(validateParenting([
    { id: 'a', parentId: 'a', transform: { x: 0, y: 0, scale: 1, rotationDeg: 0 } },
  ]).length > 0);
});

test('parallax: far layers glued, near layers counter-shift', () => {
  assert.equal(parallaxFactor(0), 0);
  assert.equal(parallaxFactor(1), 1);
  assert.ok(parallaxFactor(0.5) < 0.5, 'mid depth moves gently');
  assert.deepEqual(parallaxOffset({ x: 100, y: 40 }, 0), { x: -0, y: -0 });
  assert.deepEqual(parallaxOffset({ x: 100, y: 40 }, 1), { x: -100, y: -40 });
  const moved = applyParallax({ x: 10, y: 10, scale: 1 }, { x: 50, y: 0 }, 1);
  assert.equal(moved.x, -40);
  assert.equal(moved.scale, 1);
});

// ------------------------------------------------------------ text filters

test('text filters: normalize, validate, draw plan order and scale', () => {
  const d = defaultTextFilters();
  assert.deepEqual(validateTextFilters(d), []);
  assert.deepEqual(textFilterDrawPlan(d), [{ op: 'fill', gradient: null }]);
  const messy = normalizeTextFilters({
    shadow: { enabled: true, color: 'red', opacity: 7, blurPx: 999 },
    glow: { enabled: true, strength: 99 },
    outline: { enabled: true, widthPx: -2 },
    gradient: { enabled: true, angleDeg: -90 },
  });
  assert.equal(messy.shadow.color, '#000000', 'bad color -> default');
  assert.equal(messy.shadow.opacity, 1);
  assert.equal(messy.shadow.blurPx, 64);
  assert.equal(messy.glow.strength, 4);
  assert.equal(messy.outline.widthPx, 0);
  assert.equal(messy.gradient.angleDeg, 270);
  const plan = textFilterDrawPlan(normalizeTextFilters({
    shadow: { enabled: true, blurPx: 10, offsetY: 4 },
    glow: { enabled: true, blurPx: 20, strength: 3 },
    outline: { enabled: true, widthPx: 2 },
    gradient: { enabled: true, color1: '#ffffff', color2: '#000000', angleDeg: 90 },
  }), 2);
  assert.deepEqual(plan.map((o) => o.op), ['shadow', 'glow', 'outline', 'fill']);
  const shadow = plan[0]!;
  assert.ok(shadow.op === 'shadow' && shadow.blurPx === 20 && shadow.offsetY === 8);
  const glow = plan[1]!;
  assert.ok(glow.op === 'glow' && glow.passes === 3 && glow.blurPx === 40);
  const fill = plan[3]!;
  assert.ok(fill.op === 'fill' && fill.gradient?.angleDeg === 90);
  assert.ok(validateTextFilters({ shadow: { enabled: true, color: 'x' } }).length > 0);
  for (const [name, preset] of Object.entries(TEXT_FILTER_PRESETS)) {
    assert.deepEqual(validateTextFilters(preset), [], `preset ${name} valid`);
    assert.deepEqual(normalizeTextFilters(preset), preset, `preset ${name} normalized`);
  }
});

test('gradient endpoints follow the background angle convention', () => {
  assert.deepEqual(gradientEndpoints(0, 200, 100), { x0: 0, y0: 50, x1: 200, y1: 50 });
  const vertical = gradientEndpoints(90, 200, 100);
  near(vertical.x0, 100, 1e-9); near(vertical.y0, 0, 1e-9);
  near(vertical.x1, 100, 1e-9); near(vertical.y1, 100, 1e-9);
});

// ----------------------------------------------------------- motion presets

test('motion presets: catalog complete, tracks valid and clean-ended', () => {
  assert.equal(MOTION_PRESETS.length, 8);
  for (const info of MOTION_PRESETS) {
    const tracks = generateMotionPreset(info.id, { durationFrames: 90 });
    for (const [name, track] of Object.entries(tracks)) {
      const result = validateTrack(track);
      assert.ok(result.valid, `${info.id}.${name}: ${result.errors.join('; ')}`);
      assert.equal(track[0]!.frame, 0);
      assert.equal(track[track.length - 1]!.frame, 89);
    }
  }
  const zoomIn = generateMotionPreset('slow-zoom-in', { durationFrames: 60 });
  assert.equal(evaluateTrack(zoomIn.scale, 0, 1), 1);
  near(evaluateTrack(zoomIn.scale, 59, 1) as number, 1.12, 1e-9);
  const mid = evaluateTrack(zoomIn.scale, 29.5, 1) as number;
  assert.ok(mid > 1 && mid < 1.12, 'smooth mid-zoom');
  const zoomOut = generateMotionPreset('slow-zoom-out', { durationFrames: 60 });
  near(evaluateTrack(zoomOut.scale, 0, 1) as number, 1.12, 1e-9);
  assert.equal(evaluateTrack(zoomOut.scale, 59, 1), 1);
  const push = generateMotionPreset('push-in', { durationFrames: 60 });
  const pushMid = evaluateTrack(push.scale, 24, 1) as number;
  assert.ok(pushMid > 1.25, `push lands most zoom early (${pushMid})`);
  const rotate = generateMotionPreset('rotate-slow', { durationFrames: 60 });
  assert.equal(evaluateTrack(rotate.rotation, 0, 0), -2);
  assert.equal(evaluateTrack(rotate.rotation, 59, 0), 2);
  const panL = generateMotionPreset('pan-left', { durationFrames: 60, width: 1000 });
  const panR = generateMotionPreset('pan-right', { durationFrames: 60, width: 1000 });
  assert.ok((evaluateTrack(panL.position, 59, [0, 0]) as number[])[0]! < 0);
  assert.ok((evaluateTrack(panR.position, 59, [0, 0]) as number[])[0]! > 0);
  const camera = generateMotionPreset('camera-pan-zoom', { durationFrames: 60 });
  near(evaluateTrack(camera.scale, 59, 1) as number, 1.15, 1e-9);
  // Duration is clamped to something sane.
  const tiny = generateMotionPreset('slow-zoom-in', { durationFrames: 1 });
  assert.equal(tiny.scale[tiny.scale.length - 1]!.frame, 1);
});

test('gentle shake: deterministic, bounded, starts/ends at origin', () => {
  const a = generateMotionPreset('gentle-shake', { durationFrames: 120, width: 1920, seed: 3 });
  const b = generateMotionPreset('gentle-shake', { durationFrames: 120, width: 1920, seed: 3 });
  assert.deepEqual(a, b);
  assert.deepEqual(a.position[0]!.value, [0, 0]);
  assert.deepEqual(a.position[a.position.length - 1]!.value, [0, 0]);
  const amp = 1920 * 0.004;
  let maxSeen = 0;
  for (const k of a.position) {
    const [x, y] = k.value as number[];
    assert.ok(Math.abs(x!) <= amp + 1e-9 && Math.abs(y!) <= amp + 1e-9);
    maxSeen = Math.max(maxSeen, Math.abs(x!));
  }
  assert.ok(maxSeen > amp * 0.3, 'shake actually moves');
});

// -------------------------------------------------------- rotation tracking

/** Asymmetric smooth pattern: a few gaussian blobs, no symmetry to fool ZNCC. */
const pattern = (dx: number, dy: number): number => {
  const blob = (cx: number, cy: number, s: number, amp: number): number =>
    amp * Math.exp(-(((dx - cx) ** 2) + ((dy - cy) ** 2)) / (2 * s * s));
  return 40 + blob(-10, -6, 5, 180) + blob(9, 3, 3.5, 150)
    + blob(2, 12, 4, 110) + blob(-4, 8, 2.5, -60) + dx * 0.8;
};

const rotatedScene = (angleDeg: number): { template: GrayFrame; frame: GrayFrame } => {
  const tSize = 48;
  const fSize = 96;
  const templateData = new Uint8ClampedArray(tSize * tSize);
  for (let y = 0; y < tSize; y++) {
    for (let x = 0; x < tSize; x++) {
      templateData[y * tSize + x] = pattern(x - (tSize - 1) / 2, y - (tSize - 1) / 2);
    }
  }
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const frameData = new Uint8ClampedArray(fSize * fSize);
  const c = (fSize - 1) / 2;
  for (let y = 0; y < fSize; y++) {
    for (let x = 0; x < fSize; x++) {
      const qx = x - c, qy = y - c;
      // Content rotated clockwise by angleDeg: frame(q) = pattern(R(-a) q).
      frameData[y * fSize + x] = pattern(cos * qx + sin * qy, -sin * qx + cos * qy);
    }
  }
  return {
    template: { width: tSize, height: tSize, data: templateData },
    frame: { width: fSize, height: fSize, data: frameData },
  };
};

test('rotation estimation recovers known angles with high confidence', () => {
  for (const angle of [0, 20, -30, 42.5]) {
    const { template, frame } = rotatedScene(angle);
    const est = estimateTemplateRotation(template, frame, { x: 47.5, y: 47.5 });
    near(est.angleDeg, angle, 1.5, `angle ${angle}: got ${est.angleDeg}`);
    assert.ok(est.confidence > 0.9, `confidence ${est.confidence} at ${angle}`);
    assert.equal(est.flat, false);
  }
  const wide = rotatedScene(90);
  const est90 = estimateTemplateRotation(
    wide.template, wide.frame, { x: 47.5, y: 47.5 }, { maxAngleDeg: 120 },
  );
  near(est90.angleDeg, 90, 1.5);
  const flat: GrayFrame = {
    width: 32, height: 32, data: new Uint8ClampedArray(32 * 32).fill(128),
  };
  const flatEst = estimateTemplateRotation(flat, wide.frame, { x: 47.5, y: 47.5 });
  assert.deepEqual(
    { angle: flatEst.angleDeg, conf: flatEst.confidence, flat: flatEst.flat },
    { angle: 0, conf: 0, flat: true },
  );
});

// --------------------------------------------------------------- performance

test('performance: 640x360 through five effects stays preview-smooth', () => {
  const w = 640, h = 360;
  const img = rgba(w, h, (x, y) => [
    (x * 255) / w, (y * 255) / h, ((x + y) % 256), 255,
  ]);
  const fx = normalizeClipEffects({
    blur: { enabled: true, radiusPx: 8 },
    sharpen: { enabled: true, amount: 0.6 },
    chromatic: { enabled: true, shiftPx: 3 },
    glow: { enabled: true, radiusPx: 14, intensity: 0.7, threshold: 0.6 },
    grain: { enabled: true, amount: 0.12, seed: 1 },
  });
  applyClipEffects(img, w, h, fx, 0); // warm up JIT
  const times: number[] = [];
  for (let frame = 1; frame <= 5; frame++) {
    const t0 = performance.now();
    applyClipEffects(img, w, h, fx, frame);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[2]!;
  console.log(
    `fx51 perf: 640x360 blur+sharpen+chromatic+glow+grain median ${median.toFixed(1)}ms `
    + `(runs: ${times.map((t) => t.toFixed(1)).join(', ')}ms)`,
  );
  // Generous ceiling for shared CI hardware; the printed median is the
  // real smoothness evidence (target: low tens of ms on a desktop).
  assert.ok(median < 500, `median ${median}ms too slow for live preview`);
  // Blur cost must not grow with radius (sliding window, O(n)).
  const t0 = performance.now();
  boxBlurRgba(img, w, h, 48);
  const bigRadius = performance.now() - t0;
  console.log(`fx51 perf: 640x360 box blur radius 48 in ${bigRadius.toFixed(1)}ms`);
  assert.ok(bigRadius < 200, `radius-48 blur ${bigRadius}ms`);
});
