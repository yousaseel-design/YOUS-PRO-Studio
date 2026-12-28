/**
 * 5.1 content library tests: motion elements, VFX, procedural backgrounds,
 * emoji/social symbols, split layouts, Ken Burns, auto-montage, blend math,
 * widened transitions/animations and the expanded template catalog.
 * Quality gates: every preset ships safe designed defaults, settles exactly
 * at identity, and collapses gracefully under reduced motion.
 */
import test from 'node:test';
import '../src/core/validate.js'; // registers project validator for templates
import assert from 'node:assert/strict';
import {
  BACKGROUND_CATALOG, BLEND_CATALOG, EMOJI_CATALOG, MOTION_CATALOG, SOCIAL_SYMBOLS,
  SPLIT_LAYOUT_CATALOG, VFX_CATALOG, ContentError,
  backgroundGeometry, blendChannel, blendPixel51, defaultBackgroundStyle51,
  defaultMotionStyle, defaultVfxStyle, emojiById, fitMediaToCell, formatMotionValue,
  generateVfxElements, kenBurnsAt, kenBurnsPreset, motionGeometry, normalizeMotionStyle,
  normalizeVfxStyle, planAutoMontage, planPhotoSlideshow, searchBackgrounds, searchEmoji,
  searchMotion, searchSocialSymbols, searchVfx, socialSymbolGeometry, splitLayout,
  validateBackgroundStyle51, validateKenBurnsPlan, validateMotionStyle, validateVfxStyle,
  type MotionKind, type VfxKind,
} from '../src/core/content51.js';
import {
  ANIMATION_CATALOG, TRANSITION_CATALOG, evaluateAnimation, evaluateTransition,
  searchAnimations, searchTransitions, smartAnimation, smartTransition,
  transitionNeedsPrevious,
} from '../src/core/effects.js';
import { BUILTIN_TEMPLATES, applyTemplate, validateTemplateData } from '../src/core/templates.js';
import { clone, makeEditorState, makeProject, type BlendMode } from '../src/core/model.js';
import { shapeById } from '../src/core/shapesCatalog.js';

const approx = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) <= eps;

// ---------------------------------------------------------------- motion

test('motion: every catalog preset validates and has safe designed defaults', () => {
  assert.equal(MOTION_CATALOG.length, 7);
  for (const entry of MOTION_CATALOG) {
    const style = validateMotionStyle(clone(entry.style));
    assert.ok(style.width >= 120 && style.height >= 100, entry.kind);
    assert.ok(style.fontSize >= 12 && style.fontSize <= 200, entry.kind);
    assert.ok(style.backgroundOpacity >= 0 && style.backgroundOpacity <= 1, entry.kind);
    assert.ok(entry.defaultDurationFrames >= 30, entry.kind);
    assert.ok(entry.nameAr.length > 0 && entry.keywords.length > 0, entry.kind);
    const geo = motionGeometry(style, 1);
    assert.equal(geo.kind, entry.kind);
  }
  assert.ok(searchMotion('أعمدة').some((e) => e.kind === 'bar'));
  assert.equal(searchMotion('').length, 7);
});

test('motion: bar geometry ratios, rects inside plot, animated values', () => {
  const style = { ...defaultMotionStyle('bar'), values: [10, 20, 40], labels: ['أ', 'ب', 'ج'] };
  const geo = motionGeometry(style, 1);
  assert.equal(geo.kind, 'bar');
  if (geo.kind !== 'bar') return;
  assert.deepEqual(geo.bars.map((b) => b.ratio), [0.25, 0.5, 1]);
  for (const bar of geo.bars) {
    assert.ok(bar.rect.x >= 0 && bar.rect.x + bar.rect.w <= 1);
    assert.ok(bar.rect.y >= 0 && bar.rect.y + bar.rect.h <= 1);
    assert.ok(bar.rect.h > 0);
  }
  const mid = motionGeometry(style, 0.5);
  assert.equal(mid.kind, 'bar');
  if (mid.kind === 'bar') assert.ok(mid.bars[2]!.rect.h < geo.bars[2]!.rect.h);
  const still = motionGeometry({ ...style, animate: false }, 0);
  if (still.kind === 'bar') assert.equal(still.bars[2]!.rect.h, geo.bars[2]!.rect.h);
  const reduced = motionGeometry(style, 0, { reducedMotion: true });
  if (reduced.kind === 'bar') assert.equal(reduced.bars[2]!.rect.h, geo.bars[2]!.rect.h);
});

test('motion: line reveal, pie slices sum to full circle, counter/progress/stat', () => {
  const line = motionGeometry(defaultMotionStyle('line'), 1);
  assert.equal(line.kind, 'line');
  if (line.kind === 'line') {
    assert.equal(line.points.length, 6);
    assert.ok(line.areaPolygon.length >= 8);
    const half = motionGeometry(defaultMotionStyle('line'), 0.4);
    if (half.kind === 'line') assert.ok(half.points.length < 6);
  }
  const pie = motionGeometry(defaultMotionStyle('pie'), 1);
  assert.equal(pie.kind, 'pie');
  if (pie.kind === 'pie') {
    const sweep = pie.slices.reduce((s, x) => s + (x.endAngle - x.startAngle), 0);
    assert.ok(approx(sweep, Math.PI * 2, 1e-9), String(sweep));
    assert.ok(approx(pie.slices.reduce((s, x) => s + x.ratio, 0), 1));
    assert.equal(pie.slices[0]!.displayValue, '45٪');
  }
  const counter = motionGeometry(defaultMotionStyle('counter'), 1);
  assert.equal(counter.kind, 'counter');
  if (counter.kind === 'counter') assert.equal(counter.displayValue, '125,000');
  const progress = motionGeometry(defaultMotionStyle('progress'), 1);
  assert.equal(progress.kind, 'progress');
  if (progress.kind === 'progress') {
    assert.ok(approx(progress.ratio, 0.72));
    assert.ok(approx(progress.fillRect.w, progress.trackRect.w * 0.72));
    assert.equal(progress.displayValue, '72٪');
  }
  const stat = motionGeometry(defaultMotionStyle('stat'), 0.5);
  if (stat.kind === 'stat') assert.ok(stat.value > 0 && stat.value < 94);
});

test('motion: route draws partial polyline with marker on the path', () => {
  const style = defaultMotionStyle('route');
  const full = motionGeometry(style, 1);
  assert.equal(full.kind, 'route');
  if (full.kind !== 'route') return;
  assert.ok(full.totalLength > 0);
  assert.ok(approx(full.drawnLength, full.totalLength));
  assert.deepEqual(full.marker, { x: 0.88, y: 0.3 });
  const half = motionGeometry(style, 0.5);
  if (half.kind === 'route') {
    assert.ok(half.drawnLength < full.totalLength);
    assert.ok(half.drawnPoints.length >= 2);
  }
  const zero = motionGeometry(style, 0);
  if (zero.kind === 'route') assert.equal(zero.drawnLength, 0);
});

test('motion: validation rejects corrupt data, normalize clamps UI edits', () => {
  const good = defaultMotionStyle('bar');
  assert.throws(() => validateMotionStyle(null), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, kind: 'radar' }), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, values: [1, Number.NaN] }), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, values: [5] }), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, colors: ['red'] }), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, width: 10 }), ContentError);
  assert.throws(() => validateMotionStyle({ ...good, evil: 1 }), ContentError);
  assert.throws(
    () => validateMotionStyle({ ...defaultMotionStyle('pie'), values: [10, -5] }), ContentError);
  assert.throws(
    () => validateMotionStyle({ ...defaultMotionStyle('route'), routePoints: [{ x: 2, y: 0, label: 'x' }, { x: 0, y: 0, label: 'y' }] }),
    ContentError);
  const normalized = normalizeMotionStyle({ kind: 'bar', width: 99999, colors: ['bad'], values: [] });
  assert.equal(normalized.width, 7680);
  assert.ok(normalized.colors.length > 0 && normalized.values.length > 0);
  assert.equal(formatMotionValue(1234567.5, 1, ' ر.س'), '1,234,567.5 ر.س');
  assert.equal(formatMotionValue(-42, 0, '٪'), '-42٪');
});

// ------------------------------------------------------------------- VFX

test('vfx: every preset has safe defaults and deterministic bounded elements', () => {
  assert.equal(VFX_CATALOG.length, 8);
  for (const entry of VFX_CATALOG) {
    const style = validateVfxStyle(clone(entry.style));
    assert.ok(style.count > 0 && style.count <= 2000, entry.kind);
    assert.ok(style.intensity > 0 && style.intensity <= 1, entry.kind);
    assert.ok(style.opacity > 0 && style.opacity <= 1, entry.kind);
    assert.ok(entry.defaultDurationFrames >= 30, entry.kind);
    const a = generateVfxElements(style, 0.37);
    const b = generateVfxElements(style, 0.37);
    assert.deepEqual(a, b, `${entry.kind} must be deterministic`);
    assert.equal(a.length, style.count, entry.kind);
    for (const el of a) {
      assert.ok(el.opacity >= 0 && el.opacity <= 1, entry.kind);
      assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y), entry.kind);
      assert.ok(el.size > 0, entry.kind);
    }
    const later = generateVfxElements(style, 0.62);
    assert.notDeepEqual(a, later, `${entry.kind} must move over time`);
    const reduced = generateVfxElements(style, 0.37, { reducedMotion: true });
    assert.ok(reduced.length < a.length, `${entry.kind} reduced motion thins field`);
  }
  assert.ok(searchVfx('مطر').some((e) => e.kind === 'rain'));
});

test('vfx: seed changes the field; validation rejects corrupt styles', () => {
  const rain = defaultVfxStyle('rain');
  assert.notDeepEqual(
    generateVfxElements(rain, 0.5), generateVfxElements({ ...rain, seed: 99 }, 0.5));
  assert.throws(() => validateVfxStyle({ ...rain, kind: 'fireworks' }), ContentError);
  assert.throws(() => validateVfxStyle({ ...rain, count: 5000 }), ContentError);
  assert.throws(() => validateVfxStyle({ ...rain, color: 'blue' }), ContentError);
  assert.throws(() => validateVfxStyle({ ...rain, intensity: 2 }), ContentError);
  assert.throws(() => generateVfxElements(rain, Number.NaN), ContentError);
  const normalized = normalizeVfxStyle({ kind: 'snow', count: 99999, opacity: 5 });
  assert.equal(normalized.count, 2000);
  assert.equal(normalized.opacity, 1);
  const kinds: VfxKind[] = ['particles', 'glow', 'speed-lines', 'light-leak', 'film-grain', 'confetti', 'rain', 'snow'];
  for (const kind of kinds) assert.ok(generateVfxElements(defaultVfxStyle(kind), 0).length > 0);
});

// ------------------------------------------------------------- backgrounds

test('backgrounds: 12 procedural presets, bounded ops, deterministic', () => {
  assert.equal(BACKGROUND_CATALOG.length, 12);
  for (const entry of BACKGROUND_CATALOG) {
    const style = validateBackgroundStyle51(clone(entry.style));
    assert.ok(style.colors.length >= 2 && style.colors.length <= 4, entry.kind);
    const ops = backgroundGeometry(style, 0.3);
    assert.ok(ops.length >= 2 && ops.length <= 1000, `${entry.kind}: ${ops.length} ops`);
    assert.deepEqual(ops, backgroundGeometry(style, 0.3), entry.kind);
    for (const op of ops) assert.ok(op.opacity >= 0 && op.opacity <= 1, entry.kind);
  }
  assert.ok(searchBackgrounds('نجوم').some((e) => e.kind === 'stars'));
  const animated = backgroundGeometry(defaultBackgroundStyle51('waves'), 0.1);
  const animatedLater = backgroundGeometry(defaultBackgroundStyle51('waves'), 0.6);
  assert.notDeepEqual(animated, animatedLater);
  const reducedA = backgroundGeometry(defaultBackgroundStyle51('waves'), 0.1, { reducedMotion: true });
  const reducedB = backgroundGeometry(defaultBackgroundStyle51('waves'), 0.6, { reducedMotion: true });
  assert.deepEqual(reducedA, reducedB);
  assert.throws(
    () => validateBackgroundStyle51({ ...defaultBackgroundStyle51('dots'), colors: ['#000000'] }),
    ContentError);
  assert.throws(
    () => validateBackgroundStyle51({ ...defaultBackgroundStyle51('dots'), scale: 99 }),
    ContentError);
});

// ---------------------------------------------------------- emoji / social

test('emoji & social: searchable catalogs, drawn geometry, no brand assets', () => {
  assert.ok(EMOJI_CATALOG.length >= 48);
  const ids = new Set(EMOJI_CATALOG.map((e) => e.id));
  assert.equal(ids.size, EMOJI_CATALOG.length);
  for (const e of EMOJI_CATALOG) {
    assert.ok(e.glyph.length > 0 && e.nameAr.length > 0 && e.category.length > 0, e.id);
  }
  assert.ok(searchEmoji('قلب').some((e) => e.id === 'heart'));
  assert.equal(emojiById('rocket')?.glyph, '🚀');
  assert.equal(emojiById('nope'), undefined);

  assert.ok(SOCIAL_SYMBOLS.length >= 12);
  for (const s of SOCIAL_SYMBOLS) {
    assert.ok(s.ctaAr !== undefined && s.defaultColor.startsWith('#'), s.id);
    const ops = socialSymbolGeometry(s.id);
    assert.ok(ops.length >= 1, s.id);
    for (const op of ops) {
      const points = op.op === 'polygon' || op.op === 'path' ? op.points : [];
      for (const p of points) assert.ok(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1, s.id);
    }
  }
  assert.ok(searchSocialSymbols('جرس').some((e) => e.id === 'bell'));
  assert.throws(() => socialSymbolGeometry('brand-logo' as never), ContentError);
});

// ------------------------------------------------------------ split layouts

test('split layouts: cells inside frame, counts match catalog, pip overlays', () => {
  for (const entry of SPLIT_LAYOUT_CATALOG) {
    const cells = splitLayout(entry.id);
    assert.equal(cells.length, entry.cellCount, entry.id);
    for (const c of cells) {
      assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9, entry.id);
      assert.ok(c.w > 0.05 && c.h > 0.05, entry.id);
    }
    if (entry.id !== '2-pip') {
      // Non-overlay layouts must not overlap.
      for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
          const a = cells[i]!; const b = cells[j]!;
          const overlap = a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9
            && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;
          assert.ok(!overlap, `${entry.id} cells ${i}/${j} overlap`);
        }
      }
    }
  }
  assert.equal(splitLayout('4-grid', 0)[0]!.w, 0.5);
  assert.throws(() => splitLayout('2-side', 0.5), ContentError);
  assert.throws(() => splitLayout('nope' as never), ContentError);
});

test('fitMediaToCell: cover crops the long side, contain keeps whole source', () => {
  const cell = splitLayout('2-side')[0]!;
  const wide = fitMediaToCell(cell, 16 / 9, 21 / 9, 'cover');
  assert.ok(wide.crop.w < 1 && wide.crop.h === 1);
  assert.ok(approx(wide.crop.x, (1 - wide.crop.w) / 2));
  const tall = fitMediaToCell(cell, 16 / 9, 9 / 16, 'cover');
  assert.ok(tall.crop.h < 1 && tall.crop.w === 1);
  const contain = fitMediaToCell(cell, 16 / 9, 21 / 9, 'contain');
  assert.deepEqual(contain.crop, { x: 0, y: 0, w: 1, h: 1 });
  assert.throws(() => fitMediaToCell(cell, 0, 1), ContentError);
});

// ---------------------------------------------------------------- Ken Burns

test('ken burns: presets stay inside overscan, ease smoothly, reduced = still', () => {
  const directions = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'pan-up', 'pan-down', 'zoom-pan-diagonal'] as const;
  for (const dir of directions) {
    const plan = kenBurnsPreset(dir, 150);
    validateKenBurnsPlan(plan);
    const start = kenBurnsAt(plan, 0);
    const end = kenBurnsAt(plan, 149);
    assert.deepEqual(start, plan.from, dir);
    assert.ok(approx(end.scale, plan.to.scale), dir);
    assert.ok(approx(end.x, plan.to.x), dir);
    const mid = kenBurnsAt(plan, 75);
    assert.ok(mid.scale >= 1 && mid.scale <= plan.from.scale + plan.to.scale, dir);
    assert.deepEqual(kenBurnsAt(plan, 75, { reducedMotion: true }), { scale: 1, x: 0, y: 0 });
  }
  assert.throws(() => kenBurnsPreset('zoom-in', 0), ContentError);
  assert.throws(() => kenBurnsPreset('zoom-in', 150, 2), ContentError);
  assert.throws(() => validateKenBurnsPlan({
    durationFrames: 100, easing: 'linear',
    from: { scale: 1, x: 0.4, y: 0 }, to: { scale: 1.1, x: 0, y: 0 },
  }), ContentError);
});

// ------------------------------------------------------------- auto montage

test('auto montage: sequential plan with transitions, title, center trim', () => {
  const plan = planAutoMontage([
    { id: 'a', kind: 'video', durationFrames: 600, label: 'لقطة أ' },
    { id: 'b', kind: 'image', durationFrames: 90, label: 'صورة ب' },
    { id: 'c', kind: 'video', durationFrames: 60, label: 'لقطة ج' },
  ], { titleText: 'رحلتنا' });
  assert.equal(plan.clips.length, 3);
  assert.equal(plan.operation.undoableAsSingle, true);
  assert.equal(plan.operation.clipCount, 3);
  assert.equal(plan.clips[0]!.startFrame, 0);
  assert.equal(plan.clips[0]!.textOverlay, 'رحلتنا');
  assert.equal(plan.clips[0]!.transitionIn, null);
  assert.equal(plan.clips[0]!.sourceIn, (600 - 90) / 2); // center trim
  assert.ok(plan.clips[1]!.transitionIn);
  assert.ok(plan.clips[1]!.kenBurns, 'image clip gets Ken Burns');
  assert.equal(plan.clips[2]!.durationFrames, 60); // capped by source
  assert.equal(plan.totalDurationFrames,
    plan.clips.reduce((s, c) => s + c.durationFrames, 0));
  for (let i = 1; i < plan.clips.length; i++) {
    assert.equal(plan.clips[i]!.startFrame,
      plan.clips[i - 1]!.startFrame + plan.clips[i - 1]!.durationFrames);
  }
});

test('auto montage: beat snapping, target cap, seeded shuffle, rejection', () => {
  const media = Array.from({ length: 8 }, (_, i) => ({
    id: `m${i}`, kind: 'video' as const, durationFrames: 900,
  }));
  const beatPlan = planAutoMontage(media, { bpm: 120, fps: 30, clipDurationFrames: 100 });
  // 120bpm@30fps => beat = 15 frames; 100 snaps to 105.
  assert.equal(beatPlan.clips[0]!.durationFrames, 105);
  const capped = planAutoMontage(media, { targetDurationFrames: 200 });
  assert.ok(capped.totalDurationFrames <= 200);
  const shuffledA = planAutoMontage(media, { order: 'shuffle-seeded', seed: 5 });
  const shuffledB = planAutoMontage(media, { order: 'shuffle-seeded', seed: 5 });
  assert.deepEqual(shuffledA.clips.map((c) => c.mediaId), shuffledB.clips.map((c) => c.mediaId));
  assert.notDeepEqual(shuffledA.clips.map((c) => c.mediaId), media.map((m) => m.id));
  assert.throws(() => planAutoMontage([]), ContentError);
  assert.throws(() => planAutoMontage([{ id: 'x', kind: 'video', durationFrames: 0 }]), ContentError);
  assert.throws(() => planAutoMontage(media, { bpm: 1000 }), ContentError);
  assert.throws(() => planAutoMontage(media, { targetDurationFrames: 5 }), ContentError);
  assert.throws(() => planAutoMontage(media, { minClipFrames: 200, maxClipFrames: 100 }), ContentError);
});

test('photo slideshow: equal slots, alternating Ken Burns, dissolves', () => {
  const plan = planPhotoSlideshow(['p1', 'p2', 'p3'], 120);
  assert.equal(plan.clips.length, 3);
  assert.equal(plan.totalDurationFrames, 360);
  assert.ok(plan.clips.every((c) => c.kenBurns));
  assert.notDeepEqual(plan.clips[0]!.kenBurns, plan.clips[1]!.kenBurns);
  assert.equal(plan.clips[1]!.transitionIn?.type, 'cross-dissolve');
  assert.throws(() => planPhotoSlideshow([]), ContentError);
});

// -------------------------------------------------------------------- blend

test('blend: 12 modes match CSS formulas at known points', () => {
  assert.equal(BLEND_CATALOG.length, 12);
  const modes = BLEND_CATALOG.map((e) => e.mode);
  assert.equal(new Set(modes).size, 12);
  for (const mode of modes) {
    for (const [dst, src] of [[0, 0], [1, 1], [0.3, 0.7], [0.8, 0.2]] as const) {
      const out = blendChannel(mode, dst, src);
      assert.ok(out >= 0 && out <= 1, `${mode} ${dst} ${src}`);
    }
    assert.equal(blendChannel(mode, 0.42, 0.42) >= 0, true);
  }
  assert.equal(blendChannel('multiply', 0.5, 0.5), 0.25);
  assert.equal(blendChannel('screen', 0.5, 0.5), 0.75);
  assert.equal(blendChannel('difference', 0.8, 0.3), 0.5);
  assert.equal(blendChannel('darken', 0.8, 0.3), 0.3);
  assert.equal(blendChannel('lighten', 0.8, 0.3), 0.8);
  assert.equal(blendChannel('color-dodge', 0.5, 1), 1);
  assert.equal(blendChannel('color-burn', 0.5, 0), 0);
  const px = blendPixel51({ r: 0, g: 0, b: 0 }, { r: 255, g: 128, b: 0 }, 'screen', 1);
  assert.deepEqual(px, { r: 255, g: 128, b: 0 });
  const half = blendPixel51({ r: 100, g: 100, b: 100 }, { r: 200, g: 200, b: 200 }, 'normal', 0.5);
  assert.deepEqual(half, { r: 150, g: 150, b: 150 });
  const untouched = blendPixel51(
    { r: 10, g: 20, b: 30 }, { r: 200, g: 200, b: 200 }, 'multiply' as BlendMode, 0);
  assert.deepEqual(untouched, { r: 10, g: 20, b: 30 });
});

// ------------------------------------------------------- transitions/anim

test('transitions: 24 catalogued, smart defaults safe, endpoints exact', () => {
  assert.equal(TRANSITION_CATALOG.length, 24);
  assert.ok(TRANSITION_CATALOG.length >= 20);
  for (const entry of TRANSITION_CATALOG) {
    assert.ok(entry.defaultDurationFrames >= 10 && entry.defaultDurationFrames <= 30, entry.type);
    assert.ok(entry.nameAr.length > 0 && entry.keywords.length > 0, entry.type);
    assert.ok(entry.preview.durationFrames > 0, entry.type);
    const tr = smartTransition(entry.type);
    assert.equal(tr.durationFrames, entry.defaultDurationFrames);
    assert.equal(transitionNeedsPrevious(tr), entry.needsPrevious, entry.type);
    const end = evaluateTransition(tr, 1);
    assert.equal(end.inOpacity, 1, entry.type);
    assert.equal(end.inOffsetX, 0, entry.type);
    assert.equal(end.inOffsetY, 0, entry.type);
    assert.equal(end.inScaleMul, 1, entry.type);
    assert.equal(end.inRotationDeg, 0, entry.type);
    assert.equal(end.inBlurPx, 0, entry.type);
    const start = evaluateTransition(tr, 0);
    const hidden = start.inOpacity === 0
      || (start.inClipRect !== null
        && (start.inClipRect.x1 - start.inClipRect.x0) * (start.inClipRect.y1 - start.inClipRect.y0) === 0)
      || (start.inClipCircle !== null && start.inClipCircle.r === 0)
      || (start.inClipRects !== null
        && start.inClipRects.every((r) => (r.x1 - r.x0) * (r.y1 - r.y0) === 0))
      || (start.inClipPolygon !== null
        && start.inClipPolygon.every((p) => p.x === start.inClipPolygon![0]!.x
          || p.y === start.inClipPolygon![0]!.y))
      || Math.abs(start.inOffsetX) >= 0.5 || Math.abs(start.inOffsetY) >= 0.5
      || start.inScaleXMul <= 0.01;
    assert.ok(hidden, `${entry.type} must hide incoming at p=0`);
    const mid = evaluateTransition(tr, 0.5);
    for (const v of [mid.inOpacity, mid.outOpacity, mid.inOffsetX, mid.inBlurPx]) {
      assert.ok(Number.isFinite(v), entry.type);
    }
  }
  assert.ok(searchTransitions('دائرة').some((e) => e.type === 'iris-circle'));
});

test('transitions: new shapes carry real geometry; reduced motion dissolves', () => {
  const iris = evaluateTransition(smartTransition('iris-circle'), 0.5);
  assert.ok(iris.inClipCircle && iris.inClipCircle.r > 0.3 && iris.inClipCircle.r < 0.6);
  const blinds = evaluateTransition(smartTransition('blinds'), 0.5);
  assert.equal(blinds.inClipRects?.length, 6);
  const mosaic0 = evaluateTransition(smartTransition('mosaic-dissolve'), 0);
  assert.equal(mosaic0.inClipRects?.length, 0);
  const mosaic1 = evaluateTransition(smartTransition('mosaic-dissolve'), 1);
  assert.equal(mosaic1.inClipRects?.length, 40);
  const whip = evaluateTransition(smartTransition('whip-pan'), 0.5);
  assert.ok(whip.inBlurPx > 20);
  const glitch = evaluateTransition(smartTransition('glitch-cut'), 0.5);
  assert.ok(glitch.inOpacity > 0 && glitch.inOpacity < 1);
  const reduced = evaluateTransition(smartTransition('glitch-cut'), 0.5, { reducedMotion: true });
  assert.equal(reduced.inOpacity, 0.5);
  assert.equal(reduced.inOffsetX, 0);
  assert.equal(reduced.inSkewXDeg, 0);
});

test('animations: 22 presets, safe defaults, settle at identity, reduced=fade', () => {
  assert.equal(ANIMATION_CATALOG.length, 22);
  assert.ok(ANIMATION_CATALOG.length >= 20);
  for (const entry of ANIMATION_CATALOG) {
    assert.ok(entry.defaultDurationFrames >= 10 && entry.defaultDurationFrames <= 40, entry.preset);
    assert.ok(entry.nameAr.length > 0 && entry.keywords.length > 0, entry.preset);
    const anim = smartAnimation(entry.preset);
    const settled = evaluateAnimation(anim, 60, 200);
    assert.equal(settled.opacityMul, 1, entry.preset);
    assert.equal(settled.offsetX, 0, entry.preset);
    assert.equal(settled.offsetY, 0, entry.preset);
    assert.equal(settled.scaleMul, 1, entry.preset);
    assert.equal(settled.rotationDeg, 0, entry.preset);
    assert.equal(settled.blurPx, 0, entry.preset);
    const entering = evaluateAnimation(anim, 0, 200);
    assert.ok(entering.opacityMul < 1 || entering.reveal?.progress === 0 || entering.charReveal === 0, entry.preset);
    const reduced = evaluateAnimation(anim, 3, 200, { reducedMotion: true });
    assert.equal(reduced.offsetX, 0, entry.preset);
    assert.equal(reduced.offsetY, 0, entry.preset);
    assert.equal(reduced.rotationDeg, 0, entry.preset);
    assert.equal(reduced.blurPx, 0, entry.preset);
    assert.equal(reduced.reveal, null, entry.preset);
  }
  assert.ok(searchAnimations('آلة').some((e) => e.preset === 'typewriter'));
  const typewriter = evaluateAnimation(smartAnimation('typewriter'), 18, 200);
  assert.ok(typewriter.charReveal !== null && typewriter.charReveal > 0 && typewriter.charReveal < 1);
  const tracking = evaluateAnimation(smartAnimation('tracking'), 0, 200);
  assert.ok(tracking.letterSpacingEm > 0.3);
  const pop = evaluateAnimation(
    { in: { preset: 'pop', durationFrames: 20, easing: 'linear' }, out: { preset: 'none', durationFrames: 10, easing: 'linear' } },
    14, 200);
  assert.ok(pop.scaleMul > 1, 'pop overshoots gently then settles');
});

// ---------------------------------------------------------------- templates

test('templates: 18 built-ins, varied Arabic categories, all instantiate', () => {
  assert.ok(BUILTIN_TEMPLATES.length >= 16, String(BUILTIN_TEMPLATES.length));
  const ids = new Set(BUILTIN_TEMPLATES.map((t) => t.id));
  assert.equal(ids.size, BUILTIN_TEMPLATES.length);
  const categories = new Set(BUILTIN_TEMPLATES.map((t) => t.category));
  for (const expected of ['انترو', 'وثائقي', 'رياضة', 'طعام', 'تقنية', 'تعليم', 'عقار', 'زفاف']) {
    assert.ok(categories.has(expected), `missing category ${expected}`);
  }
  for (const template of BUILTIN_TEMPLATES) {
    validateTemplateData(clone(template));
    assert.ok(template.durationFrames >= 60 && template.durationFrames <= 300, template.id);
    assert.ok(template.elements.length >= 2 && template.elements.length <= 8, template.id);
    const state = makeEditorState(makeProject('قالب'));
    const applied = applyTemplate(state, template, 0);
    assert.equal(applied.clipIds.length, template.elements.length, template.id);
    for (const el of template.elements) {
      if (el.shape) assert.ok(shapeById(el.shape.catalogId), el.shape.catalogId);
      if (el.textStyle) {
        assert.ok(el.textStyle.fontSize >= 30, `${template.id} readable font`);
      }
    }
  }
});

test('motion kinds list stays in sync with catalog', () => {
  const kinds: MotionKind[] = ['bar', 'line', 'pie', 'counter', 'progress', 'route', 'stat'];
  assert.deepEqual(MOTION_CATALOG.map((e) => e.kind).sort(), [...kinds].sort());
  for (const kind of kinds) assert.equal(defaultMotionStyle(kind).kind, kind);
});
