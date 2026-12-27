// 5.9 additions: preview transform handles geometry, library drop
// payload classification, blending-options layer styles + migration.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dragTransform59, handlePositions59, type TransformBox59,
} from '../src/renderer/ui59-transform.js';
import {
  classifyDrop59, encodeDrop59, parseDrop59,
} from '../src/renderer/ui59-drop.js';
import {
  applyLayerStyleRaster59, defaultLayerStyle59, isActiveLayerStyle59,
  normalizeLayerStyle59, validateLayerStyle59,
} from '../src/core/fx51.js';
import { validateProject } from '../src/core/validate.js';
import { defaultTextStyle } from '../src/core/model.js';
import { evaluateScene } from '../src/core/scene.js';
import { addElementClip, updateClipProps } from '../src/core/timeline.js';
import { clipOf, makeFixture } from './helpers.js';

const box = (rotation = 0): TransformBox59 => ({
  cx: 960, cy: 540, boxW: 400, boxH: 200,
  transform: { x: 0, y: 0, scale: 1, rotation },
  scaleXMul: 1,
});

test('transform59: 8 handles + rotate around the element', () => {
  const pos = handlePositions59(box(), 30);
  assert.deepEqual(pos.nw, { x: 760, y: 440 });
  assert.deepEqual(pos.se, { x: 1160, y: 640 });
  assert.deepEqual(pos.n, { x: 960, y: 440 });
  assert.deepEqual(pos.e, { x: 1160, y: 540 });
  assert.equal(pos.rotate.y, 410);
});

test('transform59: corner free resize stretches X/Y, opposite fixed', () => {
  const start = box();
  const result = dragTransform59(start, 'se',
    { x: 1160, y: 640 }, { x: 1360, y: 690 },
    { shiftKey: false, warp: false });
  assert.equal(result.transform.scaleX, 1.5);
  assert.equal(result.transform.scaleY, 1.25);
  // Centre shifts half the growth; nw corner stays at (760,440).
  assert.equal(result.centreShift.x, 100);
  assert.equal(result.centreShift.y, 25);
});

test('transform59: Shift+corner is uniform scale (aspect preserved)', () => {
  const result = dragTransform59(box(), 'se',
    { x: 1160, y: 640 }, { x: 1560, y: 840 },
    { shiftKey: true, warp: false });
  assert.equal(result.transform.scale, 2);
  assert.equal(result.transform.scaleX, undefined);
});

test('transform59: edge drag stretches one axis only', () => {
  const east = dragTransform59(box(), 'e',
    { x: 1160, y: 540 }, { x: 1260, y: 540 },
    { shiftKey: false, warp: false });
  assert.equal(east.transform.scaleX, 1.25);
  assert.equal(east.transform.scaleY, undefined);
  const north = dragTransform59(box(), 'n',
    { x: 960, y: 440 }, { x: 960, y: 390 },
    { shiftKey: false, warp: false });
  assert.equal(north.transform.scaleY, 1.25);
});

test('transform59: move + rotation (Shift snaps 15°)', () => {
  const moved = dragTransform59(box(), 'move',
    { x: 960, y: 540 }, { x: 1010, y: 500 },
    { shiftKey: false, warp: false });
  assert.deepEqual(moved.centreShift, { x: 50, y: -40 });
  const rotated = dragTransform59(box(), 'rotate',
    { x: 960, y: 410 }, { x: 1090, y: 540 },
    { shiftKey: false, warp: false });
  assert.ok(Math.abs(rotated.transform.rotation - 90) < 0.001);
  const snapped = dragTransform59(box(), 'rotate',
    { x: 960, y: 410 }, { x: 990, y: 415 },
    { shiftKey: true, warp: false });
  assert.equal(snapped.transform.rotation % 15, 0);
});

test('transform59: warp corner moves skewQuad, folded quad refused', () => {
  const result = dragTransform59(box(), 'ne',
    { x: 1160, y: 440 }, { x: 1240, y: 400 },
    { shiftKey: false, warp: true });
  assert.ok(result.skewQuad);
  assert.ok(Math.abs(result.skewQuad!.corners[1].x - 0.2) < 1e-9);
  assert.ok(Math.abs(result.skewQuad!.corners[1].y - -0.2) < 1e-9);
  const folded = dragTransform59(box(), 'ne',
    { x: 1160, y: 440 }, { x: 700, y: 700 },
    { shiftKey: false, warp: true });
  // Non-convex result keeps the start quad (identity here).
  assert.deepEqual(folded.skewQuad!.corners[1], { x: 0, y: 0 });
});

test('transform59: rotated element drags in local axes', () => {
  const start = box(90);
  const pos = handlePositions59(start, 30);
  // Rotated 90°: the se handle sits left-below centre.
  assert.ok(pos.se.x < 960 && pos.se.y > 540);
  const result = dragTransform59(start, 'e',
    pos.e, { x: pos.e.x, y: pos.e.y + 100 },
    { shiftKey: false, warp: false });
  assert.ok((result.transform.scaleX ?? 1) > 1);
});

test('drop59: payload round-trip + classification', () => {
  const payload = { v: 1 as const, source: 'browser' as const, ref: 'tr52:fade' };
  assert.deepEqual(parseDrop59(encodeDrop59(payload)), payload);
  assert.equal(parseDrop59('nope'), null);
  assert.equal(parseDrop59('{"v":2}'), null);
  assert.equal(classifyDrop59(payload), 'apply-clip');
  assert.equal(classifyDrop59({ v: 1, source: 'browser', ref: 'fx51:blur' }),
    'apply-clip');
  assert.equal(classifyDrop59({ v: 1, source: 'browser', ref: 'anim51:rise' }),
    'apply-clip');
  assert.equal(classifyDrop59({ v: 1, source: 'browser', ref: 'tpl52:x' }),
    'create');
  assert.equal(classifyDrop59({ v: 1, source: 'font', ref: 'Amiri' }), 'font');
  assert.equal(classifyDrop59({ v: 1, source: 'layout', ref: 'grid-2x2' }),
    'layout');
  assert.equal(classifyDrop59({ v: 1, source: 'text-preset', ref: 'title' }),
    'create');
});

function squareRaster(): Uint8ClampedArray {
  const w = 40;
  const h = 40;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 10; y < 30; y++) {
    for (let x = 10; x < 30; x++) {
      const i = (y * w + x) * 4;
      data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; data[i + 3] = 255;
    }
  }
  return data;
}
const px = (
  r: { data: Uint8ClampedArray; width: number }, x: number, y: number,
): number[] => {
  const i = (y * r.width + x) * 4;
  return [r.data[i]!, r.data[i + 1]!, r.data[i + 2]!, r.data[i + 3]!];
};

test('style59: stroke expands outside the silhouette', () => {
  const style = defaultLayerStyle59();
  style.stroke = { enabled: true, color: '#ff0000', sizePx: 4, opacity: 1 };
  const out = applyLayerStyleRaster59(squareRaster(), 40, 40, style, 1);
  assert.ok(out.pad >= 4);
  const c = out.pad + 20;
  assert.deepEqual(px(out, c, c), [255, 255, 255, 255]); // centre intact
  const strokePx = px(out, out.pad + 7, c); // 3px left of the square
  assert.ok(strokePx[0]! > 200 && strokePx[3]! > 200, JSON.stringify(strokePx));
  assert.equal(px(out, 0, 0)[3], 0); // far corner transparent
});

test('style59: color + gradient overlays tint inside only', () => {
  const style = defaultLayerStyle59();
  style.colorOverlay = { enabled: true, color: '#0000ff', opacity: 1 };
  const out = applyLayerStyleRaster59(squareRaster(), 40, 40, style, 1);
  assert.deepEqual(px(out, 20, 20), [0, 0, 255, 255]);
  assert.equal(px(out, 2, 2)[3], 0);
  const grad = defaultLayerStyle59();
  grad.gradientOverlay = {
    enabled: true, color1: '#ff0000', color2: '#0000ff',
    angleDeg: 0, opacity: 1,
  };
  const gout = applyLayerStyleRaster59(squareRaster(), 40, 40, grad, 1);
  assert.ok(px(gout, 11, 20)[0]! > 180); // left = red
  assert.ok(px(gout, 29, 20)[2]! > 180); // right = blue
});

test('style59: outer glow halos around, spread solidifies', () => {
  const style = defaultLayerStyle59();
  style.outerGlow = {
    enabled: true, color: '#00ff00', sizePx: 12, spread: 0.2, opacity: 1,
  };
  const out = applyLayerStyleRaster59(squareRaster(), 40, 40, style, 1);
  assert.ok(out.pad >= 12);
  const halo = px(out, out.pad + 4, out.pad + 20);
  assert.ok(halo[1]! > 80 && halo[3]! > 40, JSON.stringify(halo));
  assert.deepEqual(px(out, out.pad + 20, out.pad + 20), [255, 255, 255, 255]);
});

test('style59: normalize/validate/active', () => {
  assert.equal(isActiveLayerStyle59(undefined), false);
  assert.equal(isActiveLayerStyle59(defaultLayerStyle59()), false);
  const on = defaultLayerStyle59();
  on.stroke.enabled = true;
  assert.equal(isActiveLayerStyle59(on), true);
  assert.deepEqual(validateLayerStyle59(on), []);
  assert.ok(validateLayerStyle59({ stroke: { enabled: 'x' } }).length > 0);
  const clamped = normalizeLayerStyle59({
    stroke: { enabled: true, color: 'red', sizePx: 999, opacity: 5 },
  });
  assert.equal(clamped.stroke.sizePx, 64);
  assert.equal(clamped.stroke.opacity, 1);
  assert.equal(clamped.stroke.color, '#000000');
});

test('style59: schema-8 project without layerStyle loads; with it round-trips', () => {
  const fx = makeFixture();
  const added = addElementClip(fx.state, {
    kind: 'text', name: 'نص', text: 'مرحبا', sourceIn: 0, sourceOut: 90,
    textStyle: defaultTextStyle(),
  });
  // Pre-5.9 document: no layerStyle anywhere -> validates unchanged.
  const before = validateProject(JSON.parse(JSON.stringify(added.state.project)));
  assert.equal(before.schemaVersion, 8);
  const style = defaultLayerStyle59();
  style.outerGlow.enabled = true;
  style.stroke.enabled = true;
  const styled = updateClipProps(added.state, added.clipId, { layerStyle: style });
  const roundTrip = validateProject(JSON.parse(JSON.stringify(styled.project)));
  const clip = roundTrip.sequences[0]!.tracks
    .flatMap((t) => t.clips).find((c) => c.id === added.clipId)!;
  assert.equal(clip.layerStyle?.outerGlow.enabled, true);
  assert.equal(clip.layerStyle?.stroke.enabled, true);
  // Scene carries it to the compositor (preview + export path).
  const scene = evaluateScene(styled.project,
    styled.session.activeSequenceId, 0);
  const layer = scene.layers.find((l) => l.clipId === added.clipId);
  assert.equal(layer?.layerStyle?.stroke.enabled, true);
  // Invalid style is rejected, not silently dropped.
  const bad = JSON.parse(JSON.stringify(styled.project)) as {
    sequences: { tracks: { clips: { layerStyle?: unknown }[] }[] }[];
  };
  for (const track of bad.sequences[0]!.tracks) {
    for (const c of track.clips) {
      if (c.layerStyle) c.layerStyle = { stroke: { enabled: true } };
    }
  }
  assert.throws(() => validateProject(bad), /layerStyle/);
  assert.equal(clipOf(styled, added.clipId).layerStyle?.stroke.sizePx, 6);
});
