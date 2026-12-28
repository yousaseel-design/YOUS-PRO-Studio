import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addBrushStroke52, addVectorPoint52, alignElements52, blurBrushAlphaAt52,
  blurBrushCoverage52, chooseFfmpegSource52, closeMagneticGaps52,
  collectSnapTargets52, containsArabic52, convertVectorPointMode52,
  defaultBlurBrushMask52, defaultVectorShape52, detectTextDirection52,
  distributeElements52, evaluateVectorSegment52, findMagneticGaps52,
  fitBoxWithin52, graphemeClusters52, groupBounds52, isMagneticContiguous52,
  lockAspectResize52, magneticDuration52, magneticInsert52, magneticMove52,
  magneticRemove52, magneticSnap52, magneticSnapClipMove52,
  makeVectorPoint52, mergeBlurBrushMasks52, moveVectorPoint52,
  normalizeBlurBrushMask52, normalizeTextSpacing52, pointInVectorShape52,
  rasterizeBlurBrush52, removeVectorPoint52, sampleVectorPath52,
  setVectorHandle52, siblingFfmpegToolPath52, simplifyBrushStroke52,
  validateBlurBrushMask52, validateCustomFfmpegPath52,
  validateVectorShape52, vectorSegmentCount52, vectorShapeArea52,
  vectorShapeBounds52,
  type BlurBrushMask52, type MagneticClip52, type VectorShape52,
} from '../src/core/gaps52.js';

const clip = (id: string, startFrame: number, durationFrames: number): MagneticClip52 =>
  ({ id, startFrame, durationFrames });
const starts = (clips: MagneticClip52[]) => clips.map((c) => `${c.id}@${c.startFrame}`);

// ------------------------------------------------------------ magnetic

test('magnetic snap: playhead/markers/clip edges with threshold and tie priority', () => {
  const targets = collectSnapTargets52({
    clips: [clip('a', 0, 100), clip('b', 150, 50)],
    playheadFrame: 120, markerFrames: [300], inFrame: 10, outFrame: null,
    excludeClipIds: new Set(['b']),
  });
  // b excluded: its edges are absent, a's edges present.
  assert.ok(!targets.some((t) => t.clipId === 'b'));
  assert.equal(magneticSnap52(118, targets, 5).frame, 120);
  assert.equal(magneticSnap52(118, targets, 5).snappedTo?.kind, 'playhead');
  assert.equal(magneticSnap52(103, targets, 5).frame, 100); // a end
  assert.equal(magneticSnap52(297, targets, 5).snappedTo?.kind, 'marker');
  assert.equal(magneticSnap52(130, targets, 5).snappedTo, null); // out of threshold
  assert.equal(magneticSnap52(120, targets, 0).snappedTo, null); // disabled
  // Exact threshold boundary snaps; one past it does not.
  assert.equal(magneticSnap52(125, targets, 5).frame, 120);
  assert.equal(magneticSnap52(126, targets, 5).snappedTo, null);
  // Tie: equidistant playhead vs marker -> playhead wins.
  const tie = collectSnapTargets52({ clips: [], playheadFrame: 100, markerFrames: [110] });
  assert.equal(magneticSnap52(105, tie, 10).snappedTo?.kind, 'playhead');
});

test('magnetic snap clip move: either edge, never before zero', () => {
  const targets = collectSnapTargets52({
    clips: [clip('a', 0, 100)], playheadFrame: 200,
  });
  // End edge (start 148 + 50 = 198) snaps to playhead 200.
  const byEnd = magneticSnapClipMove52(148, 50, targets, 5);
  assert.equal(byEnd.frame, 150);
  assert.equal(byEnd.edge, 'end');
  // Start edge snaps to a's end.
  const byStart = magneticSnapClipMove52(97, 50, targets, 5);
  assert.equal(byStart.frame, 100);
  assert.equal(byStart.edge, 'start');
  // No snap: clamped at 0.
  assert.equal(magneticSnapClipMove52(-30, 50, targets, 5).frame, 0);
  assert.throws(() => magneticSnapClipMove52(0, 0, targets, 5), RangeError);
});

test('magnetic close gaps / contiguity / duration', () => {
  const gappy = [clip('b', 200, 50), clip('a', 10, 100), clip('c', 400, 25)];
  assert.deepEqual(findMagneticGaps52(gappy), [
    { afterClipId: 'a', startFrame: 110, durationFrames: 90 },
    { afterClipId: 'b', startFrame: 250, durationFrames: 150 },
  ]);
  assert.equal(isMagneticContiguous52(gappy), false);
  const packed = closeMagneticGaps52(gappy);
  assert.deepEqual(starts(packed), ['a@0', 'b@100', 'c@150']);
  assert.equal(isMagneticContiguous52(packed), true);
  assert.equal(magneticDuration52(packed), 175);
  assert.deepEqual(closeMagneticGaps52([], 0), []);
  assert.deepEqual(starts(closeMagneticGaps52(gappy, 30)), ['a@30', 'b@130', 'c@180']);
  // Input untouched.
  assert.equal(gappy[0]!.startFrame, 200);
  // Overlap input is repaired by packing in start order.
  assert.deepEqual(
    starts(closeMagneticGaps52([clip('a', 0, 100), clip('b', 50, 100)])),
    ['a@0', 'b@100'],
  );
  assert.throws(() => closeMagneticGaps52([clip('a', 0, 0)]), RangeError);
  assert.throws(() => closeMagneticGaps52([clip('a', 0, 10), clip('a', 20, 10)]), RangeError);
  assert.throws(() => closeMagneticGaps52([clip('a', -1, 10)]), RangeError);
});

test('magnetic insert pushes right, appends, prepends, never overlaps', () => {
  const track = [clip('a', 0, 100), clip('b', 100, 100), clip('c', 200, 100)];
  // Insert inside b: b and c shift right by the new duration.
  assert.deepEqual(
    starts(magneticInsert52(track, { id: 'x', durationFrames: 40 }, 150)),
    ['a@0', 'x@100', 'b@140', 'c@240'],
  );
  // Insert exactly on a boundary goes before the clip starting there.
  assert.deepEqual(
    starts(magneticInsert52(track, { id: 'x', durationFrames: 40 }, 100)),
    ['a@0', 'x@100', 'b@140', 'c@240'],
  );
  // Past the end appends contiguously (magnetic), before start prepends.
  assert.deepEqual(
    starts(magneticInsert52(track, { id: 'x', durationFrames: 40 }, 9999)),
    ['a@0', 'b@100', 'c@200', 'x@300'],
  );
  assert.deepEqual(
    starts(magneticInsert52(track, { id: 'x', durationFrames: 40 }, -50)),
    ['x@0', 'a@40', 'b@140', 'c@240'],
  );
  // Gaps in the existing track close around the insert.
  const gappy = [clip('a', 0, 100), clip('b', 300, 100)];
  const inserted = magneticInsert52(gappy, { id: 'x', durationFrames: 50 }, 150);
  assert.deepEqual(starts(inserted), ['a@0', 'x@100', 'b@150']);
  assert.equal(isMagneticContiguous52(inserted), true);
  assert.throws(() => magneticInsert52(track, { id: 'a', durationFrames: 10 }, 0), RangeError);
  assert.throws(() => magneticInsert52(track, { id: 'x', durationFrames: 0 }, 0), RangeError);
});

test('magnetic move reorders by dragged center and remove closes the hole', () => {
  const track = [clip('a', 0, 100), clip('b', 100, 100), clip('c', 200, 100)];
  assert.deepEqual(starts(magneticMove52(track, 'a', 260)), ['b@0', 'c@100', 'a@200']);
  assert.deepEqual(starts(magneticMove52(track, 'c', 0)), ['c@0', 'a@100', 'b@200']);
  // Small nudge inside its own slot: order unchanged.
  assert.deepEqual(starts(magneticMove52(track, 'b', 110)), ['a@0', 'b@100', 'c@200']);
  assert.throws(() => magneticMove52(track, 'nope', 0), RangeError);
  assert.deepEqual(starts(magneticRemove52(track, ['b'])), ['a@0', 'c@100']);
  assert.deepEqual(magneticRemove52(track, ['a', 'b', 'c']), []);
  assert.throws(() => magneticRemove52(track, ['nope']), RangeError);
});

// ------------------------------------------------------------ blur brush

const strokeMask = (over: Partial<BlurBrushMask52> = {}): BlurBrushMask52 => ({
  type: 'blur-brush',
  blurRadiusPx: 24,
  invert: false,
  strokes: [{
    mode: 'blur', radius: 0.2, strength: 1, softness: 0,
    points: [{ x: 0.5, y: 0.5 }],
  }],
  ...over,
});

test('blur brush alpha: hard dab, soft falloff, erase, invert', () => {
  const hard = strokeMask();
  assert.equal(blurBrushAlphaAt52(hard, 0.5, 0.5, 100, 100), 1);
  assert.equal(blurBrushAlphaAt52(hard, 0.5, 0.65, 100, 100), 1); // inside r=20px
  assert.equal(blurBrushAlphaAt52(hard, 0.5, 0.9, 100, 100), 0); // outside
  const soft = strokeMask({
    strokes: [{ mode: 'blur', radius: 0.2, strength: 1, softness: 1, points: [{ x: 0.5, y: 0.5 }] }],
  });
  const mid = blurBrushAlphaAt52(soft, 0.5, 0.6, 100, 100); // halfway to edge
  assert.ok(mid > 0.4 && mid < 0.6, `mid falloff ${mid}`);
  // Strength caps the peak; overlapping dabs saturate toward 1.
  const weak = strokeMask({
    strokes: [{ mode: 'blur', radius: 0.2, strength: 0.5, softness: 0, points: [{ x: 0.5, y: 0.5 }] }],
  });
  assert.equal(blurBrushAlphaAt52(weak, 0.5, 0.5, 100, 100), 0.5);
  const doubled = addBrushStroke52(weak, weak.strokes[0]!);
  assert.equal(blurBrushAlphaAt52(doubled, 0.5, 0.5, 100, 100), 0.75);
  // Erase paints back down; order matters.
  const erased = addBrushStroke52(hard, {
    mode: 'erase', radius: 0.2, strength: 1, softness: 0, points: [{ x: 0.5, y: 0.5 }],
  });
  assert.equal(blurBrushAlphaAt52(erased, 0.5, 0.5, 100, 100), 0);
  // Polyline stroke covers the segment between points, not just dabs.
  const line = strokeMask({
    strokes: [{
      mode: 'blur', radius: 0.05, strength: 1, softness: 0,
      points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }],
    }],
  });
  assert.equal(blurBrushAlphaAt52(line, 0.5, 0.5, 100, 100), 1);
  assert.equal(blurBrushAlphaAt52(line, 0.5, 0.2, 100, 100), 0);
  // Invert flips everywhere.
  const inverted = strokeMask({ invert: true });
  assert.equal(blurBrushAlphaAt52(inverted, 0.5, 0.5, 100, 100), 0);
  assert.equal(blurBrushAlphaAt52(inverted, 0, 0, 100, 100), 1);
});

test('blur brush rasterize + coverage + safety limits', () => {
  const grid = rasterizeBlurBrush52(strokeMask(), 20, 20);
  assert.equal(grid.length, 400);
  assert.equal(grid[10 * 20 + 10], 1);
  assert.equal(grid[0], 0);
  const coverage = blurBrushCoverage52(grid);
  assert.ok(coverage.mean > 0 && coverage.mean < 0.5);
  assert.equal(coverage.max, 1);
  assert.ok(coverage.fractionAboveHalf > 0);
  assert.deepEqual(blurBrushCoverage52(new Float32Array(0)),
    { mean: 0, max: 0, fractionAboveHalf: 0 });
  assert.throws(() => rasterizeBlurBrush52(strokeMask(), 0, 10), RangeError);
  assert.throws(() => rasterizeBlurBrush52(strokeMask(), 2000, 2000), RangeError);
  // Validation catches hostile shapes.
  assert.ok(validateBlurBrushMask52(null).length > 0);
  assert.ok(validateBlurBrushMask52({ type: 'blur-brush', strokes: 'x' }).length > 0);
  const tooMany = strokeMask({
    strokes: Array.from({ length: 129 }, () => strokeMask().strokes[0]!),
  });
  assert.ok(validateBlurBrushMask52(tooMany).some((e) => e.includes('strokes')));
  assert.throws(() => addBrushStroke52(tooMany, strokeMask().strokes[0]!), RangeError);
  assert.equal(validateBlurBrushMask52(defaultBlurBrushMask52()).length, 0);
  // Normalize clamps instead of trusting.
  const normalized = normalizeBlurBrushMask52({
    type: 'blur-brush', blurRadiusPx: 9999, invert: 'yes',
    strokes: [{ mode: 'weird', radius: 9, strength: 5, softness: -1, points: [{ x: 99, y: 0.5 }, { x: 'a', y: 1 }] }],
  });
  assert.ok(normalized);
  assert.equal(normalized!.blurRadiusPx, 200);
  assert.equal(normalized!.strokes[0]!.radius, 0.5);
  assert.equal(normalized!.strokes[0]!.points.length, 1);
  assert.equal(normalized!.strokes[0]!.points[0]!.x, 1.5);
  assert.equal(normalizeBlurBrushMask52(42), null);
  // Merge keeps order (b erases a) and simplify thins points.
  const merged = mergeBlurBrushMasks52(strokeMask(), {
    ...defaultBlurBrushMask52(),
    strokes: [{ mode: 'erase', radius: 0.2, strength: 1, softness: 0, points: [{ x: 0.5, y: 0.5 }] }],
  });
  assert.equal(blurBrushAlphaAt52(merged, 0.5, 0.5, 100, 100), 0);
  const dense = {
    mode: 'blur' as const, radius: 0.1, strength: 1, softness: 0.5,
    points: Array.from({ length: 101 }, (_, i) => ({ x: i / 100, y: 0.5 })),
  };
  const simplified = simplifyBrushStroke52(dense, 0.1);
  assert.ok(simplified.points.length >= 10 && simplified.points.length <= 12);
  assert.equal(simplified.points[0]!.x, 0);
  assert.equal(simplified.points[simplified.points.length - 1]!.x, 1);
});

// ------------------------------------------------------------ vector editor

test('vector shape: default valid, bounds/area/hit-test sane', () => {
  const shape = defaultVectorShape52();
  assert.deepEqual(validateVectorShape52(shape), []);
  assert.equal(vectorSegmentCount52(shape), 4);
  const bounds = vectorShapeBounds52(shape);
  assert.ok(Math.abs(bounds.x - 0.16) < 0.01 && Math.abs(bounds.width - 0.68) < 0.01);
  const area = Math.abs(vectorShapeArea52(shape));
  const circleArea = Math.PI * 0.34 * 0.34;
  assert.ok(Math.abs(area - circleArea) / circleArea < 0.02, `area ${area}`);
  assert.equal(pointInVectorShape52(shape, 0.5, 0.5), true);
  assert.equal(pointInVectorShape52(shape, 0.02, 0.02), false);
  // Segment endpoints are exact (within float representation).
  const segStart = evaluateVectorSegment52(shape, 0, 0);
  assert.ok(Math.abs(segStart.x - 0.5) < 1e-9 && Math.abs(segStart.y - 0.16) < 1e-9);
  const segEnd = evaluateVectorSegment52(shape, 0, 1);
  assert.ok(Math.abs(segEnd.x - 0.84) < 1e-9 && Math.abs(segEnd.y - 0.5) < 1e-9);
  assert.throws(() => evaluateVectorSegment52(shape, 4, 0.5), RangeError);
  // Straight-line shape: midpoint is the average.
  const line: VectorShape52 = {
    type: 'vector', closed: false, fill: null,
    stroke: { color: '#ffffff', opacity: 1, width: 0.01 },
    points: [makeVectorPoint52(0, 0), makeVectorPoint52(1, 1)],
  };
  assert.deepEqual(evaluateVectorSegment52(line, 0, 0.5), { x: 0.5, y: 0.5 });
  assert.equal(vectorShapeArea52(line), 0);
  assert.equal(sampleVectorPath52(line, 4).length, 5); // 4 samples + end point
});

test('vector editing ops are immutable and enforce minimums', () => {
  const shape = defaultVectorShape52();
  const added = addVectorPoint52(shape, 1, makeVectorPoint52(0.9, 0.2));
  assert.equal(added.points.length, 5);
  assert.equal(shape.points.length, 4); // original untouched
  const removed = removeVectorPoint52(added, 1);
  assert.equal(removed.points.length, 4);
  const triangle: VectorShape52 = {
    ...shape,
    points: [makeVectorPoint52(0.5, 0.1), makeVectorPoint52(0.9, 0.9), makeVectorPoint52(0.1, 0.9)],
  };
  assert.throws(() => removeVectorPoint52(triangle, 0), RangeError); // closed min 3
  assert.throws(() => addVectorPoint52(shape, 99, makeVectorPoint52(0, 0)), RangeError);
  // Moving a point carries its handles by the same delta.
  const moved = moveVectorPoint52(shape, 0, 0.6, 0.2);
  assert.ok(Math.abs(moved.points[0]!.outHandle!.x - (shape.points[0]!.outHandle!.x + 0.1)) < 1e-9);
  assert.ok(Math.abs(moved.points[0]!.outHandle!.y - (shape.points[0]!.outHandle!.y + 0.04)) < 1e-9);
});

test('vector handles: symmetric mirrors, smooth keeps length, corner free', () => {
  const shape = defaultVectorShape52(); // point 0 is symmetric
  const sym = setVectorHandle52(shape, 0, 'outHandle', { x: 0.7, y: 0.1 });
  assert.ok(Math.abs(sym.points[0]!.inHandle!.x - 0.3) < 1e-9);
  assert.ok(Math.abs(sym.points[0]!.inHandle!.y - 0.22) < 1e-9);
  const smoothBase = convertVectorPointMode52(shape, 0, 'smooth');
  const inLenBefore = Math.hypot(
    smoothBase.points[0]!.inHandle!.x - 0.5, smoothBase.points[0]!.inHandle!.y - 0.16,
  );
  const smooth = setVectorHandle52(smoothBase, 0, 'outHandle', { x: 0.5, y: 0.4 });
  const inH = smooth.points[0]!.inHandle!;
  // Collinear opposite direction (straight up), original length kept.
  assert.ok(Math.abs(inH.x - 0.5) < 1e-9 && inH.y < 0.16);
  assert.ok(Math.abs(Math.hypot(inH.x - 0.5, inH.y - 0.16) - inLenBefore) < 1e-9);
  const cornerBase = convertVectorPointMode52(shape, 0, 'corner');
  const corner = setVectorHandle52(cornerBase, 0, 'outHandle', { x: 0.7, y: 0.1 });
  assert.deepEqual(corner.points[0]!.inHandle, shape.points[0]!.inHandle);
  // Converting a handle-less point to smooth creates handles.
  const plain: VectorShape52 = {
    type: 'vector', closed: true, fill: { color: '#ff0000', opacity: 1 }, stroke: null,
    points: [makeVectorPoint52(0.5, 0.1), makeVectorPoint52(0.9, 0.9), makeVectorPoint52(0.1, 0.9)],
  };
  const smoothed = convertVectorPointMode52(plain, 0, 'smooth');
  assert.ok(smoothed.points[0]!.inHandle && smoothed.points[0]!.outHandle);
  // Removing both handles demotes to corner.
  let demoted = setVectorHandle52(shape, 0, 'inHandle', null);
  demoted = setVectorHandle52(demoted, 0, 'outHandle', null);
  assert.equal(demoted.points[0]!.mode, 'corner');
});

test('vector validation is strict', () => {
  const shape = defaultVectorShape52();
  assert.ok(validateVectorShape52({ ...shape, fill: null, stroke: null }).length > 0);
  assert.ok(validateVectorShape52({
    ...shape, fill: { color: 'red', opacity: 1 },
  }).some((e) => e.includes('color')));
  assert.ok(validateVectorShape52({
    ...shape, closed: false, // open + fill is invalid
  }).some((e) => e.includes('open')));
  assert.ok(validateVectorShape52({
    ...shape, points: shape.points.slice(0, 2),
  }).length > 0);
  const wild = {
    ...shape,
    points: shape.points.map((p, i) => (i === 0 ? { ...p, x: 99 } : p)),
  };
  assert.ok(validateVectorShape52(wild).length > 0);
});

// ------------------------------------------------------------ ffmpeg path

test('custom ffmpeg path validation: accepts absolute, rejects dangerous', () => {
  assert.deepEqual(
    validateCustomFfmpegPath52('/usr/local/bin/ffmpeg'),
    { ok: true, normalized: '/usr/local/bin/ffmpeg', code: null, reasonAr: null },
  );
  assert.equal(validateCustomFfmpegPath52('/opt/My Tools/ffmpeg').ok, true); // spaces ok
  assert.equal(validateCustomFfmpegPath52('/usr//local/./bin/ffmpeg').ok, false); // '.' segment
  for (const bad of [
    'ffmpeg', './ffmpeg', '../bin/ffmpeg', '~/bin/ffmpeg', '/usr/../etc/ffmpeg',
    '/usr/bin/ffmpeg; rm -rf /', '/usr/bin/$(whoami)', '/usr/bin/ffmpeg\n',
    '/usr/bin/notffmpeg', '', '   ', '/proc/self/exe', '//server/share/ffmpeg',
    '/usr/bin/ffmpeg ', ' /usr/bin/ffmpeg', '/usr/bin/ff*',
  ]) {
    assert.equal(validateCustomFfmpegPath52(bad).ok, false, `should reject: ${JSON.stringify(bad)}`);
  }
  assert.equal(validateCustomFfmpegPath52(42).ok, false);
  // Directory kind accepts a folder, rejects traversal inside it.
  assert.equal(validateCustomFfmpegPath52('/opt/ffmpeg/', { kind: 'directory' }).normalized, '/opt/ffmpeg');
  assert.equal(validateCustomFfmpegPath52('/opt/../etc', { kind: 'directory' }).ok, false);
  // Windows rules.
  const win = { platform: 'win32' as const };
  assert.equal(validateCustomFfmpegPath52('C:\\Program Files\\ffmpeg\\ffmpeg.exe', win).ok, true);
  assert.equal(
    validateCustomFfmpegPath52('C:/ffmpeg/ffmpeg.exe', win).normalized,
    'C:\\ffmpeg\\ffmpeg.exe',
  );
  for (const bad of [
    'ffmpeg.exe', 'C:ffmpeg.exe', '\\\\server\\share\\ffmpeg.exe',
    'C:\\ffmpeg\\ffmpeg.exe:evil', 'C:\\ffmpeg\\%PATH%\\ffmpeg.exe',
    'C:\\ffmpeg\\ffmpeg', 'C:\\ffmpeg.\\ffmpeg.exe',
  ]) {
    assert.equal(validateCustomFfmpegPath52(bad, win).ok, false, `win reject: ${bad}`);
  }
  assert.equal(siblingFfmpegToolPath52('/usr/bin/ffmpeg'), '/usr/bin/ffprobe');
  assert.equal(siblingFfmpegToolPath52('C:\\ffmpeg\\ffprobe.exe', 'win32'), 'C:\\ffmpeg\\ffmpeg.exe');
});

test('ffmpeg priority: custom valid+working > bundled > PATH > missing', () => {
  const bundled = { path: '/app/ffmpeg', probeOk: true };
  const onPath = { path: 'ffmpeg', probeOk: true };
  const custom = chooseFfmpegSource52({
    customPath: '/opt/ffmpeg/bin/ffmpeg', customProbeOk: true, bundled, path: onPath,
  });
  assert.equal(custom.source, 'custom');
  assert.equal(custom.ffmpegPath, '/opt/ffmpeg/bin/ffmpeg');
  // Invalid custom falls through with a diagnostic, never blocks.
  const invalid = chooseFfmpegSource52({
    customPath: 'relative/ffmpeg', customProbeOk: true, bundled, path: onPath,
  });
  assert.equal(invalid.source, 'bundled');
  assert.ok(invalid.diagnosticsAr.length > 0);
  // Valid shape but broken binary also falls through.
  const broken = chooseFfmpegSource52({
    customPath: '/opt/ffmpeg/bin/ffmpeg', customProbeOk: false, bundled, path: onPath,
  });
  assert.equal(broken.source, 'bundled');
  // No custom, broken bundled -> PATH; nothing -> missing.
  assert.equal(chooseFfmpegSource52({
    bundled: { path: '/app/ffmpeg', probeOk: false }, path: onPath,
  }).source, 'path');
  const missing = chooseFfmpegSource52({
    bundled: { path: null, probeOk: false }, path: { path: null, probeOk: false },
  });
  assert.equal(missing.source, 'missing');
  assert.equal(missing.ffmpegPath, null);
});

// ------------------------------------------------------------ align/text

const box = (id: string, x: number, y: number, width: number, height: number) =>
  ({ id, x, y, width, height });

test('align/distribute/group bounds', () => {
  const boxes = [box('a', 0, 0, 100, 50), box('b', 200, 80, 60, 20), box('c', 90, 200, 40, 40)];
  assert.deepEqual(groupBounds52(boxes), { id: '__group__', x: 0, y: 0, width: 260, height: 240 });
  assert.equal(groupBounds52([]), null);
  assert.deepEqual(alignElements52(boxes, 'left').map((b) => b.x), [0, 0, 0]);
  assert.deepEqual(alignElements52(boxes, 'right').map((b) => b.x), [160, 200, 220]);
  assert.deepEqual(alignElements52(boxes, 'center-x').map((b) => b.x), [80, 100, 110]);
  assert.deepEqual(alignElements52(boxes, 'bottom').map((b) => b.y), [190, 220, 200]);
  // Align a single box to the frame reference.
  const centered = alignElements52([box('a', 0, 0, 200, 100)], 'center-x',
    { x: 0, y: 0, width: 1920, height: 1080 });
  assert.equal(centered[0]!.x, 860);
  // Distribute gaps: outer boxes fixed, equal empty space between.
  const row = [box('a', 0, 0, 100, 10), box('b', 130, 0, 100, 10), box('c', 500, 0, 100, 10)];
  assert.deepEqual(distributeElements52(row, 'x', 'gaps').map((b) => b.x), [0, 250, 500]);
  assert.deepEqual(distributeElements52(row, 'x', 'centers').map((b) => b.x), [0, 250, 500]);
  // Different widths: gaps mode still equalizes empty space.
  const mixed = [box('a', 0, 0, 50, 10), box('b', 60, 0, 200, 10), box('c', 400, 0, 50, 10)];
  const dist = distributeElements52(mixed, 'x', 'gaps');
  const gap1 = dist[1]!.x - (dist[0]!.x + 50);
  const gap2 = dist[2]!.x - (dist[1]!.x + 200);
  assert.ok(Math.abs(gap1 - gap2) < 1e-9);
  // Fewer than 3: no-op copy; vertical axis works too.
  assert.deepEqual(distributeElements52(row.slice(0, 2), 'x'), row.slice(0, 2));
  const col = [box('a', 0, 0, 10, 100), box('b', 0, 130, 10, 100), box('c', 0, 500, 10, 100)];
  assert.deepEqual(distributeElements52(col, 'y').map((b) => b.y), [0, 250, 500]);
  assert.throws(() => alignElements52([box('a', 0, 0, -1, 10)], 'left'), RangeError);
});

test('aspect lock and fit-within keep ratio and anchors', () => {
  const wide = box('a', 100, 100, 400, 200);
  const byWidth = lockAspectResize52(wide, { width: 200 });
  assert.deepEqual([byWidth.width, byWidth.height, byWidth.x, byWidth.y], [200, 100, 100, 100]);
  const byBoth = lockAspectResize52(wide, { width: 800, height: 200 }); // contain: height limits
  assert.deepEqual([byBoth.width, byBoth.height], [400, 200]);
  const centered = lockAspectResize52(wide, { width: 200 }, { anchor: 'center' });
  assert.deepEqual([centered.x, centered.y], [200, 150]);
  const floored = lockAspectResize52(wide, { width: 1 }, { minSize: 20 });
  assert.ok(floored.height >= 20 && Math.abs(floored.width / floored.height - 2) < 1e-9);
  assert.throws(() => lockAspectResize52(wide, {}), RangeError);
  const contained = fitBoxWithin52(wide, { x: 0, y: 0, width: 1920, height: 1080 });
  assert.ok(Math.abs(contained.width - 1920) < 1e-9 && contained.height === 960);
  const covered = fitBoxWithin52(wide, { x: 0, y: 0, width: 1920, height: 1080 }, 'cover');
  assert.ok(Math.abs(covered.height - 1080) < 1e-9 && covered.width > 1920);
});

test('Arabic-safe text spacing: no letter-spacing, taller lines, clusters', () => {
  const ar = normalizeTextSpacing52({
    text: 'مرحبا بالعالم', fontSize: 72, letterSpacingEm: 0.2, lineHeight: 1.1,
  });
  assert.equal(ar.letterSpacingEm, 0);
  assert.equal(ar.letterSpacingSuppressed, true);
  assert.equal(ar.lineHeight, 1.4); // clamped up for diacritics
  assert.equal(ar.direction, 'rtl');
  const en = normalizeTextSpacing52({
    text: 'Hello world', fontSize: 72, letterSpacingEm: 0.2, lineHeight: 1.1,
  });
  assert.equal(en.letterSpacingEm, 0.2);
  assert.equal(en.letterSpacingSuppressed, false);
  assert.equal(en.lineHeight, 1.1);
  assert.equal(en.direction, 'ltr');
  // Mixed text containing Arabic still protects joining.
  assert.equal(containsArabic52('YOUS-PRO ستوديو'), true);
  assert.equal(detectTextDirection52('123 مرحبا'), 'rtl');
  assert.equal(detectTextDirection52(''), 'rtl');
  // Grapheme clusters keep diacritics attached to their letter.
  const clusters = graphemeClusters52('بِسْمِ');
  assert.equal(clusters.join(''), 'بِسْمِ');
  assert.ok(clusters.length < 'بِسْمِ'.length);
  assert.throws(() => normalizeTextSpacing52({ text: 'x', fontSize: 0 }), RangeError);
});
