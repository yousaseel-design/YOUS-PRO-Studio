// YOUS-PRO Studio 5.6 — Lane C tests: easier timeline editing (12px trim
// targets, hover feedback, grouped context menu with quick actions and
// visible shortcuts), clearer Inspector (modified dots, per-section
// reset, live summaries), and the measured click paths for the five
// basic tasks. Pure helpers + static wiring checks; no DOM/Electron.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  TASK_CLICK_PATHS56, TRIM_EDGE_PX56, clipHoverStyle56, clipHoverTitle56,
  contextMenuItems54, contextMenuItems55, contextMenuItems56,
  menuItemLabel56, trimEdgeAt56, trimEdgePx56,
} from '../src/renderer/ui54-timeline.js';
import {
  INSPECTOR_SECTIONS_55, inspectorSectionModified56,
  inspectorSectionResetPatch56, inspectorSectionSummary55,
} from '../src/renderer/ui54-inspector.js';
import { t54 } from '../src/renderer/ui54-i18n.js';
import { COMMAND_IDS } from '../src/core/commands.js';
import { defaultColorGrade } from '../src/core/color.js';
import { defaultClipEffects } from '../src/core/fx51.js';
import {
  defaultAudio, defaultColorAdjust, defaultTransform, type Clip,
} from '../src/core/model.js';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

function baseClip56(over: Partial<Clip> = {}): Clip {
  return {
    id: 'c1', kind: 'media', name: 'مقطع', trackId: 't1',
    startFrame: 0, sourceIn: 0, sourceOut: 150, speed: 1,
    transform: defaultTransform(), opacity: 1, blendMode: 'normal',
    muted: false, adjustment: defaultColorAdjust(),
    grade: defaultColorGrade(), audio: defaultAudio(),
    ...over,
  };
}

// ------------------------------------------------------------ trim target
test('ui56-c: trim edge is 12px, capped at a third of narrow clips', () => {
  assert.equal(TRIM_EDGE_PX56, 12);
  assert.ok(TRIM_EDGE_PX56 > 6, 'bigger than the old 6px target');
  assert.equal(trimEdgePx56(300), 12);
  assert.equal(trimEdgePx56(36), 12);
  assert.equal(trimEdgePx56(30), 10);
  assert.equal(trimEdgePx56(9), 3);
  assert.equal(trimEdgePx56(0), 0);
  assert.equal(trimEdgePx56(-5), 0);
  assert.equal(trimEdgePx56(Number.NaN), 0);
  // Narrow clips keep a draggable body between the two edge zones.
  assert.equal(trimEdgeAt56(2, 30), 'start');
  assert.equal(trimEdgeAt56(15, 30), null);
  assert.equal(trimEdgeAt56(28, 30), 'end');
  assert.equal(trimEdgeAt56(11, 300), 'start');
  assert.equal(trimEdgeAt56(289, 300), 'end');
  assert.equal(trimEdgeAt56(-1, 300), null);
  assert.equal(trimEdgeAt56(301, 300), null);
});

test('ui56-c: hover is visible but weaker than selection', () => {
  const idle = clipHoverStyle56(false, false, 200);
  const hover = clipHoverStyle56(false, true, 200);
  const selected = clipHoverStyle56(true, true, 200);
  assert.equal(idle.outlineWidth, 0);
  assert.ok(hover.outlineWidth > 0 && hover.outlineWidth < selected.outlineWidth);
  assert.ok(hover.handlePx > idle.handlePx);
  assert.ok(hover.handleAlpha > idle.handleAlpha);
  assert.equal(selected.outlineColor, '#ffd34d');
});

test('ui56-c: hover tooltip names the clip, length and edit action', () => {
  const ar = clipHoverTitle56({
    name: 'لقطة', kind: 'media', durationFrames: 150, fps: 30, edge: null,
  }, 'ar');
  assert.match(ar, /لقطة/);
  assert.match(ar, /5\.0s/);
  assert.match(ar, /اسحب الحواف للقص/);
  const edge = clipHoverTitle56({
    name: 'لقطة', kind: 'media', durationFrames: 150, fps: 30,
    edge: 'end', disabled: true,
  }, 'ar');
  assert.match(edge, /قص النهاية/);
  assert.match(edge, /معطّل/);
  const en = clipHoverTitle56({
    name: 'Shot', kind: 'media', durationFrames: 90, fps: 30, edge: 'start',
  }, 'en');
  assert.match(en, /trim the start/);
});

// ------------------------------------------------------------ context menu
test('ui56-c: context menu keeps every 5.4/5.5 command, adds quick actions', () => {
  const state = {
    hasSelection: true, selectionCount: 1, canPaste: true,
    hasCompound: true, hasPreviousClip: true,
  };
  const items = contextMenuItems56(state);
  const commandIds = new Set(items.map((i) => i.commandId).filter(Boolean));
  for (const old of [...contextMenuItems54(state), ...contextMenuItems55(state)]) {
    assert.ok(commandIds.has(old.commandId), `lost command ${old.commandId}`);
  }
  for (const item of items) {
    if (item.commandId) {
      assert.ok(COMMAND_IDS.has(item.commandId),
        `not a real command: ${item.commandId}`);
    }
    assert.notEqual(t54('ar', item.labelKey), item.labelKey, item.labelKey);
    assert.notEqual(t54('en', item.labelKey), item.labelKey, item.labelKey);
    assert.notEqual(t54('ar', item.groupKey), item.groupKey, item.groupKey);
  }
  // Quick group first: text + transition + color/audio workspaces.
  assert.deepEqual(items.slice(0, 4).map((i) => i.id), [
    'menu-quick-text', 'menu-quick-transition', 'menu-open-color', 'menu-open-audio',
  ]);
  assert.equal(items[0]!.quickAction, 'addText');
  assert.equal(items[1]!.quickAction, 'quickTransition');
  assert.equal(items[2]!.commandId, 'workspace.color');
  assert.equal(items[3]!.commandId, 'workspace.audio');
  // Without a selection the transition is disabled, text still works.
  const none = contextMenuItems56({ ...state, hasSelection: false, selectionCount: 0 });
  assert.equal(none.find((i) => i.id === 'menu-quick-transition')!.disabled, true);
  assert.equal(none.find((i) => i.id === 'menu-quick-text')!.disabled, false);
  assert.equal(menuItemLabel56('قص عند المؤشر', 'S'), 'قص عند المؤشر  (S)');
  assert.equal(menuItemLabel56('قص عند المؤشر', null), 'قص عند المؤشر');
});

// ------------------------------------------------------------ click paths
test('ui56-c: five basic tasks measured; text/transition lose a click', () => {
  assert.equal(TASK_CLICK_PATHS56.length, 5);
  const byId = new Map(TASK_CLICK_PATHS56.map((t) => [t.id, t]));
  assert.ok(byId.get('addText')!.after.length < byId.get('addText')!.before.length);
  assert.ok(
    byId.get('addTransition')!.after.length
      < byId.get('addTransition')!.before.length);
  for (const id of ['trimClip', 'export', 'openColorAudio'] as const) {
    assert.ok(byId.get(id)!.after.length <= byId.get(id)!.before.length, id);
  }
  // The quick buttons the paths rely on are really wired in main.ts.
  const main = read('src/renderer/main.ts');
  assert.match(main, /ui56-quick-text/);
  assert.match(main, /ui56-quick-transition/);
  assert.match(main, /addTextPreset\('free'\)/);
  assert.match(main, /applyTransitionType\('cross-dissolve'\)/);
  // Export / color / audio entry points still exist in the shell.
  const html = read('src/renderer/index.html');
  assert.match(html, /id="btn-export-open"/);
  assert.match(html, /id="mode-bar"/);
});

// ------------------------------------------------------------ inspector
test('ui56-c: inspector sections report modified vs default honestly', () => {
  const clip = baseClip56();
  for (const { id } of INSPECTOR_SECTIONS_55) {
    assert.equal(inspectorSectionModified56(clip, id), false, id);
  }
  const edited = baseClip56({
    transform: { x: 10, y: 0, scale: 1, rotation: 0 },
    opacity: 0.5,
    mask: { type: 'rect', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0, invert: false },
    effects: { ...defaultClipEffects(), blur: { enabled: true, radiusPx: 6 } },
    grade: { ...defaultColorGrade(), exposure: 0.5 },
    audio: { gainDb: -6, pan: 0 },
    speed: 2,
    keyframes: { opacity: [{ frame: 0, value: 0, easing: 'linear' }] },
  });
  for (const { id } of INSPECTOR_SECTIONS_55) {
    assert.equal(inspectorSectionModified56(edited, id), true, id);
  }
});

test('ui56-c: per-section reset patches restore defaults, nothing else', () => {
  const clip = baseClip56({
    transform: { x: 10, y: 5, scale: 2, rotation: 30, anchorX: 4, anchorY: 4 },
    opacity: 0.5, blendMode: 'screen',
    mask: { type: 'ellipse', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.2, invert: true },
    speed: 2, fadeInFrames: 10, fadeOutFrames: 10, frozen: true,
    muted: true, audio: { gainDb: -6, pan: 0.5 },
  });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'transform'),
    { transform: { x: 0, y: 0, scale: 1, rotation: 0, anchorX: 0, anchorY: 0 } });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'opacity'),
    { opacity: 1, blendMode: 'normal' });
  // Crop reset keeps mask style (type/feather/invert), full frame only.
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'crop'),
    { mask: { type: 'ellipse', x: 0, y: 0, w: 1, h: 1, feather: 0.2, invert: true } });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'mask'), { mask: null });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'effects'),
    { effects: defaultClipEffects() });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'color'),
    { grade: defaultColorGrade() });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'audio'),
    { audio: { gainDb: 0, pan: 0 }, muted: false });
  assert.deepEqual(inspectorSectionResetPatch56(clip, 'speed'),
    { speed: 1, fadeInFrames: 0, fadeOutFrames: 0, frozen: false });
  assert.equal(inspectorSectionResetPatch56(clip, 'keyframes'), null);
  // Nothing to reset without a mask.
  const bare = baseClip56();
  assert.equal(inspectorSectionResetPatch56(bare, 'crop'), null);
  assert.equal(inspectorSectionResetPatch56(bare, 'mask'), null);
  // Summaries still describe the edited clip (5.5 API preserved).
  assert.match(inspectorSectionSummary55(clip, 'speed'), /2×/);
});

test('ui56-c: inspector wiring — live heads, defaults, honest inputs', () => {
  const src = read('src/renderer/ui54-inspector.ts');
  // Live summary/dot refresh after every patch (was stale while dragging).
  assert.match(src, /refreshHeads56/);
  assert.match(src, /ui56-insp-dot/);
  assert.match(src, /إعادة ضبط القسم/);
  // Slider defaults + double-click reset + invalid-number restore.
  assert.match(src, /defaultValue\?: number/);
  assert.match(src, /dblclick/);
  assert.match(src, /قيمة غير صالحة/);
  // Effect slider drag auto-enables; keyframe uses click-time playhead.
  assert.match(src, /السحب يفعّل المؤثر/);
  assert.match(src, /const atFrame = this\.host\.playheadLocalFrame\(\)/);
  // No section or control removed: all nine sections still rendered.
  for (const { id } of INSPECTOR_SECTIONS_55) {
    assert.ok(src.includes(`'${id}'`), id);
  }
});

// ------------------------------------------------------------ timeline wiring
test('ui56-c: main.ts wiring is minimal and uses the lane-C helpers', () => {
  const main = read('src/renderer/main.ts');
  assert.match(main, /trimEdgePx56\(rightPx - leftPx\)/);
  assert.match(main, /hoverClipId56/);
  assert.match(main, /clipHoverTitle56\(/);
  assert.match(main, /contextMenuItems56\(/);
  assert.match(main, /toolTooltip55\(/);
  assert.ok(!main.includes('EDGE_PX'), 'old 6px edge constant gone');
  // Timeline engine untouched by lane C.
  const timeline = read('src/renderer/ui54-timeline.ts');
  assert.ok(!timeline.includes('trimClip('), 'no engine logic in helpers');
});
