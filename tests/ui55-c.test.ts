// YOUS-PRO Studio 5.5 (Lane C) — Premium Visual Experience tests:
// i18n coverage for the 5.5 vocabulary, timeline LTR under RTL, reduced
// motion, grouped context menu + tool tooltips/shortcuts, ruler/thumbnail/
// waveform helpers, contrast, palette recents/categories/highlight,
// onboarding 8 steps, color wheel geometry, audio meter/peak helpers.
// Pure-module tests only (no DOM, no Electron).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UI54_KEYS, formatUi54, friendlyError54, localeDir, missingUi54Keys,
  motionDuration55, parseMotionPreference55, resolveReducedMotion55, t54,
  REDUCED_MOTION_CLASS55, UI55_MOTION_KEY,
} from '../src/renderer/ui54-i18n.js';
import {
  TOOL_TOOLTIPS55, ZOOM_STEPS55, clipColor55, clipGradient55,
  clipVisualStyle55, contextMenuItems55, contrastRatio55, cursorForTrimZone55,
  ellipsize55, emptyState55, ensurePlayheadVisible55, formatRulerLabel55,
  formatTimecode55, nextZoom55, rulerTicks55, shadeHex55, textOnColor55,
  thumbnailSlots55, timelineDirection54, toolTooltip55, trackColor55,
  trackHeaderControls55, trimZone55, visualClipOrder54, waveformBars55,
} from '../src/renderer/ui54-timeline.js';
import {
  ONBOARDING_STEPS54, ONBOARDING_STEPS55, nextOnboardingStep54,
  onboardingProgress55, prevOnboardingStep54,
} from '../src/renderer/ui54-onboarding.js';
import {
  highlightParts55, paletteCategories55, parseRecent55, pushRecent55,
  PALETTE_RECENT_KEY55, PALETTE_RECENT_MAX55,
} from '../src/renderer/commandPalette.js';
import { wheelOffset55, wheelTriplet55 } from '../src/renderer/colorPanel.js';
import {
  meterPercent55, panLabelKey55, peakDb55, waveformRegion55,
} from '../src/renderer/audioPanel.js';
import { COMMAND_DEFINITIONS, COMMAND_IDS } from '../src/core/commands.js';

const root = process.cwd();

// ------------------------------------------------------------ i18n 5.5
test('ui55: 5.5 vocabulary is complete in Arabic and English', () => {
  assert.ok(UI54_KEYS.length >= 220, `expected >=220 keys, got ${UI54_KEYS.length}`);
  assert.deepEqual(missingUi54Keys('ar'), []);
  assert.deepEqual(missingUi54Keys('en'), []);
  const groups = ['start.', 'workspace.', 'preview.', 'library.', 'inspector.',
    'timeline.', 'menu.', 'color.', 'audio.', 'palette.', 'onboarding.',
    'motion.', 'empty.', 'error.', 'common.'];
  for (const group of groups) {
    const keys = UI54_KEYS.filter((k) => k.startsWith(group));
    assert.ok(keys.length >= 3, `group ${group} too small: ${keys.length}`);
    for (const key of keys) {
      assert.notEqual(t54('ar', key), key, `ar missing ${key}`);
      assert.notEqual(t54('en', key), key, `en missing ${key}`);
    }
  }
  // No copy-paste locale: ar/en differ except the app title.
  const identical = UI54_KEYS.filter((k) => t54('ar', k) === t54('en', k));
  assert.ok(identical.length <= 2, `identical ar/en: ${identical.join(', ')}`);
  // Arabic values actually contain Arabic (except brand/LUT-style terms).
  const noArabic = UI54_KEYS.filter(
    (k) => !/[\u0600-\u06FF]/.test(t54('ar', k)));
  assert.ok(noArabic.length <= 2, `ar without Arabic: ${noArabic.join(', ')}`);
});

test('ui55: formatUi54 fills placeholders in both locales', () => {
  assert.equal(formatUi54('en', 'palette.count', { count: 7 }), '7 command(s)');
  assert.ok(formatUi54('ar', 'palette.count', { count: 7 }).includes('7'));
  assert.equal(
    formatUi54('en', 'onboarding.progress', { step: 3, total: 8 }),
    'Step 3 of 8');
  // Unknown placeholders survive untouched.
  assert.ok(formatUi54('en', 'palette.count', {}).includes('{count}'));
});

test('ui55: friendly errors cover export/disk/memory/decode/save', () => {
  assert.equal(friendlyError54('en', 'ENOSPC: no space left'),
    t54('en', 'error.diskFull'));
  assert.equal(friendlyError54('en', 'export failed'), t54('en', 'error.exportFailed'));
  assert.equal(friendlyError54('ar', 'out of memory'), t54('ar', 'error.memory'));
  assert.equal(friendlyError54('en', 'codec decode error'), t54('en', 'error.decode'));
  assert.equal(friendlyError54('en', 'could not save project'), t54('en', 'error.saveFailed'));
});

// ------------------------------------------------------------ RTL / LTR
test('ui55: document flips with locale, timeline stays LTR', () => {
  assert.equal(localeDir('ar'), 'rtl');
  assert.equal(localeDir('en'), 'ltr');
  assert.equal(timelineDirection54(), 'ltr');
  const clips = [
    { id: 'c', startFrame: 300 }, { id: 'a', startFrame: 0 },
    { id: 'b', startFrame: 120 },
  ];
  for (const locale of ['ar', 'en'] as const) {
    assert.deepEqual(
      visualClipOrder54(clips, locale).map((c) => c.id), ['a', 'b', 'c']);
  }
  // Ruler ticks ascend in frame and x in both locales (locale-free API).
  const ticks = rulerTicks55(0, 1200, 3, 30);
  assert.ok(ticks.length > 5);
  for (let i = 1; i < ticks.length; i++) {
    assert.ok(ticks[i]!.frame > ticks[i - 1]!.frame);
    assert.ok(ticks[i]!.xPx > ticks[i - 1]!.xPx);
  }
  assert.ok(ticks.some((t) => t.major && t.label !== null));
  assert.ok(ticks.filter((t) => !t.major).every((t) => t.label === null));
});

// ------------------------------------------------------------ reduced motion
test('ui55: reduced-motion preference resolves and zeroes durations', () => {
  assert.equal(parseMotionPreference55('reduce'), 'reduce');
  assert.equal(parseMotionPreference55('full'), 'full');
  assert.equal(parseMotionPreference55('auto'), 'auto');
  assert.equal(parseMotionPreference55('bogus'), 'auto');
  assert.equal(parseMotionPreference55(null), 'auto');
  assert.equal(resolveReducedMotion55('reduce', false), true);
  assert.equal(resolveReducedMotion55('full', true), false);
  assert.equal(resolveReducedMotion55('auto', true), true);
  assert.equal(resolveReducedMotion55('auto', false), false);
  assert.equal(motionDuration55('reduce', false, 180), 0);
  assert.equal(motionDuration55('auto', true, 180), 0);
  assert.equal(motionDuration55('full', true, 180), 180);
  assert.equal(motionDuration55('auto', false, 180), 180);
  assert.equal(REDUCED_MOTION_CLASS55, 'ui55-reduced-motion');
  assert.ok(UI55_MOTION_KEY.includes('motion'));
  // Motion strings exist for the settings UI (Lane A).
  for (const key of ['motion.title', 'motion.auto', 'motion.reduce',
    'motion.full', 'motion.hint']) {
    assert.notEqual(t54('ar', key), key);
    assert.notEqual(t54('en', key), key);
  }
});

// ------------------------------------------------------------ context menu
test('ui55: grouped context menu uses only real commands', () => {
  const none = contextMenuItems55({
    hasSelection: false, selectionCount: 0, canPaste: false,
  });
  assert.ok(none.length >= 20);
  const ids = new Set(none.map((i) => i.id));
  assert.equal(ids.size, none.length, 'menu ids unique');
  for (const item of none) {
    assert.ok(COMMAND_IDS.has(item.commandId),
      `unknown command ${item.commandId}`);
    assert.notEqual(t54('ar', item.labelKey), item.labelKey);
    assert.notEqual(t54('en', item.labelKey), item.labelKey);
    assert.notEqual(t54('ar', item.groupKey), item.groupKey);
  }
  const byId = new Map(none.map((i) => [i.id, i]));
  assert.equal(byId.get('menu-copy')!.disabled, true);
  assert.equal(byId.get('menu-paste')!.disabled, true);
  assert.equal(byId.get('menu-split')!.disabled, false);
  assert.equal(byId.get('menu-delete')!.danger, true);

  const sel = contextMenuItems55({
    hasSelection: true, selectionCount: 2, canPaste: true,
    hasCompound: true, hasPreviousClip: true,
  });
  const selById = new Map(sel.map((i) => [i.id, i]));
  assert.equal(selById.get('menu-copy')!.disabled, false);
  assert.equal(selById.get('menu-paste')!.disabled, false);
  assert.equal(selById.get('menu-crossfade')!.disabled, false);
  assert.equal(selById.get('menu-open-compound')!.disabled, false);

  const noPrev = contextMenuItems55({
    hasSelection: true, selectionCount: 1, canPaste: false,
  });
  const np = new Map(noPrev.map((i) => [i.id, i]));
  assert.equal(np.get('menu-crossfade')!.disabled, true);
  assert.equal(np.get('menu-open-compound')!.disabled, true);
});

// ------------------------------------------------------------ tooltips/shortcuts
test('ui55: tool tooltips explain complex tools with real shortcuts', () => {
  assert.ok(TOOL_TOOLTIPS55.length >= 9);
  for (const tip of TOOL_TOOLTIPS55) {
    assert.ok(COMMAND_IDS.has(tip.commandId), tip.commandId);
    assert.notEqual(t54('ar', tip.titleKey), tip.titleKey);
    assert.notEqual(t54('en', tip.bodyKey), tip.bodyKey);
    assert.ok(t54('ar', tip.bodyKey).length > 10, 'body explains the tool');
  }
  assert.equal(toolTooltip55('ripple')!.commandId, 'tool.ripple');
  assert.equal(toolTooltip55('nope'), null);
  // Every tooltip command exists in the registry (shortcut source).
  const defIds = new Set(COMMAND_DEFINITIONS.map((d) => d.id));
  for (const tip of TOOL_TOOLTIPS55) assert.ok(defIds.has(tip.commandId));
});

// ------------------------------------------------------------ timeline visuals
test('ui55: clip colours, gradients and readable text', () => {
  assert.equal(trackColor55('video'), '#3b82f6');
  assert.equal(clipColor55('media', 'audio'), clipColor55('audio'));
  assert.equal(clipColor55('unknown-kind'), '#3b82f6');
  const grad = clipGradient55('video');
  assert.notEqual(grad.top, grad.bottom);
  assert.ok(contrastRatio55(grad.text, clipColor55('video')) >= 3,
    'label text contrasts with clip fill');
  assert.equal(shadeHex55('#000000', 1), '#ffffff');
  assert.equal(shadeHex55('#ffffff', -1), '#000000');
  assert.equal(shadeHex55('not-a-color', 0.5), 'not-a-color');
  assert.equal(textOnColor55('#000000'), '#ffffff');
  assert.equal(textOnColor55('#ffffff'), '#10131c');
  assert.ok(contrastRatio55('#000000', '#ffffff') > 20);
  assert.equal(contrastRatio55('#123456', '#123456'), 1);
});

test('ui55: clip visual state — selection outline, hatch, trim handles', () => {
  const sel = clipVisualStyle55({ selected: true });
  assert.equal(sel.outlineWidth, 2);
  assert.equal(sel.showTrimHandles, true);
  assert.equal(sel.opacity, 1);
  const dis = clipVisualStyle55({ selected: false, disabled: true });
  assert.equal(dis.hatch, true);
  assert.ok(dis.opacity < 1);
  assert.equal(clipVisualStyle55({ selected: false, locked: true }).hatch, true);
  assert.ok(clipVisualStyle55({ selected: false, hidden: true }).opacity
    < clipVisualStyle55({ selected: false, muted: true }).opacity);
  assert.equal(clipVisualStyle55({ selected: false }).outlineWidth, 0);
});

test('ui55: trim zones and cursors', () => {
  assert.equal(trimZone55(2, 100), 'left');
  assert.equal(trimZone55(98, 100), 'right');
  assert.equal(trimZone55(50, 100), 'body');
  assert.equal(trimZone55(-1, 100), null);
  assert.equal(trimZone55(101, 100), null);
  // Narrow clip keeps a body zone.
  assert.equal(trimZone55(6, 12), 'body');
  assert.equal(cursorForTrimZone55('left'), 'ew-resize');
  assert.equal(cursorForTrimZone55('body'), 'grab');
  assert.equal(cursorForTrimZone55(null), 'default');
});

test('ui55: timecode and ruler labels', () => {
  assert.equal(formatTimecode55(0, 30), '00:00:00:00');
  assert.equal(formatTimecode55(30 * 65 + 15, 30), '00:01:05:15');
  assert.equal(formatTimecode55(-50, 30), '00:00:00:00');
  assert.equal(formatRulerLabel55(0, 30), '0:00');
  assert.equal(formatRulerLabel55(30 * 90, 30), '1:30');
  assert.equal(formatRulerLabel55(30 * 3661, 30), '1:01:01');
  // Zoomed far out: major step grows, tick count stays bounded.
  const wide = rulerTicks55(0, 1000, 0.02, 30);
  assert.ok(wide.length > 0 && wide.length < 200);
  assert.deepEqual(rulerTicks55(0, 0, 3, 30), []);
});

test('ui55: thumbnail slots inside video clips', () => {
  assert.deepEqual(thumbnailSlots55(30, 300), []);
  const slots = thumbnailSlots55(560, 300);
  assert.equal(slots.length, 10);
  for (let i = 0; i < slots.length; i++) {
    assert.ok(slots[i]!.localFrame >= 0 && slots[i]!.localFrame < 300);
    if (i > 0) assert.ok(slots[i]!.xPx > slots[i - 1]!.xPx);
  }
  assert.ok(thumbnailSlots55(100000, 300).length <= 24);
});

test('ui55: in-clip waveform bars slice real peaks to the used range', () => {
  const peaks = Array.from({ length: 100 }, (_, i) => ({
    min: -i / 100, max: i / 100,
  }));
  const bars = waveformBars55(peaks, 300, 10, 0, 10);
  assert.equal(bars.length, 100);
  assert.ok(bars[99]!.amplitude > bars[0]!.amplitude);
  // Second half only: amplitudes start high.
  const half = waveformBars55(peaks, 300, 10, 5, 5);
  assert.ok(half[0]!.amplitude >= 0.49);
  assert.deepEqual(waveformBars55([], 300, 10, 0, 10), []);
  assert.deepEqual(waveformBars55(peaks, 6, 10, 0, 10), []);
});

test('ui55: discrete zoom steps and playhead-follow scroll', () => {
  assert.equal(nextZoom55(3, 1), 4.5);
  assert.equal(nextZoom55(3, -1), 2);
  assert.equal(nextZoom55(ZOOM_STEPS55[ZOOM_STEPS55.length - 1]!, 1), 40);
  assert.equal(nextZoom55(ZOOM_STEPS55[0]!, -1), ZOOM_STEPS55[0]);
  assert.equal(ensurePlayheadVisible55(0, 100, 500), null);
  assert.equal(ensurePlayheadVisible55(0, 600, 500), 100);
  assert.equal(ensurePlayheadVisible55(500, 100, 500), 100);
  assert.equal(ensurePlayheadVisible55(500, 0, 500, 50), 0);
});

test('ui55: track header controls as data', () => {
  const audio = trackHeaderControls55('audio',
    { locked: true, muted: false, hidden: false, solo: true });
  const byId = new Map(audio.map((c) => [c.id, c]));
  assert.equal(byId.get('lock')!.active, true);
  assert.equal(byId.get('lock')!.labelKey, 'timeline.trackUnlock');
  assert.equal(byId.get('solo')!.applicable, true);
  assert.equal(byId.get('hide')!.applicable, false);
  const caption = trackHeaderControls55('caption',
    { locked: false, muted: false, hidden: true });
  const cap = new Map(caption.map((c) => [c.id, c]));
  assert.equal(cap.get('mute')!.applicable, false);
  assert.equal(cap.get('hide')!.labelKey, 'timeline.trackShow');
  for (const c of [...audio, ...caption]) {
    assert.notEqual(t54('ar', c.labelKey), c.labelKey);
    assert.notEqual(t54('en', c.labelKey), c.labelKey);
  }
});

test('ui55: empty states for every panel resolve to real strings', () => {
  for (const panel of ['timeline', 'library', 'inspector', 'preview',
    'export', 'color', 'audio', 'motion', 'captions', 'search',
    'recent'] as const) {
    const state = emptyState55(panel);
    assert.notEqual(t54('ar', state.titleKey), state.titleKey, panel);
    assert.notEqual(t54('en', state.bodyKey), state.bodyKey, panel);
    if (state.actionKey) {
      assert.notEqual(t54('ar', state.actionKey), state.actionKey, panel);
    }
  }
  assert.equal(ellipsize55('short', 10), 'short');
  assert.equal(ellipsize55('a very long clip name', 8), 'a very …');
});

// ------------------------------------------------------------ palette
test('ui55: palette recents, categories and highlight', () => {
  assert.deepEqual(parseRecent55(null), []);
  assert.deepEqual(parseRecent55('not json'), []);
  assert.deepEqual(parseRecent55('{"x":1}'), []);
  assert.deepEqual(parseRecent55('["a",2,"b"]'), ['a', 'b']);
  let recent: string[] = [];
  for (const id of ['a', 'b', 'c', 'a']) recent = pushRecent55(recent, id);
  assert.deepEqual(recent, ['a', 'c', 'b']);
  for (let i = 0; i < 20; i++) recent = pushRecent55(recent, `cmd${i}`);
  assert.equal(recent.length, PALETTE_RECENT_MAX55);
  assert.ok(PALETTE_RECENT_KEY55.includes('palette'));

  const cats = paletteCategories55(COMMAND_DEFINITIONS);
  assert.ok(cats.length >= 5);
  assert.equal(new Set(cats).size, cats.length);

  assert.deepEqual(highlightParts55('Split Clip', ''),
    [{ text: 'Split Clip', match: false }]);
  const parts = highlightParts55('Split Clip', 'clip');
  assert.deepEqual(parts, [
    { text: 'Split ', match: false },
    { text: 'Clip', match: true },
  ]);
  assert.deepEqual(highlightParts55('Split', 'zzz'),
    [{ text: 'Split', match: false }]);
});

// ------------------------------------------------------------ onboarding
test('ui55: onboarding grows to 8 steps, 5.4 list preserved', () => {
  assert.equal(ONBOARDING_STEPS54.length, 6);
  assert.equal(ONBOARDING_STEPS55.length, 8);
  const ids = ONBOARDING_STEPS55.map((s) => s.id);
  assert.equal(new Set(ids).size, 8);
  assert.equal(ids[ids.length - 1], 'export');
  assert.ok(ids.includes('color-audio'));
  assert.ok(ids.includes('shortcuts-motion'));
  for (const step of ONBOARDING_STEPS55) {
    assert.notEqual(t54('ar', step.titleKey), step.titleKey);
    assert.notEqual(t54('en', step.bodyKey), step.bodyKey);
    assert.ok(step.target.startsWith('#'));
  }
  assert.equal(nextOnboardingStep54(7, 8), 7);
  assert.equal(nextOnboardingStep54(0, 8), 1);
  assert.equal(prevOnboardingStep54(0), 0);
  assert.equal(onboardingProgress55(0, 8), 0);
  assert.equal(onboardingProgress55(7, 8), 1);
  assert.ok(onboardingProgress55(3, 8) > 0 && onboardingProgress55(3, 8) < 1);
});

// ------------------------------------------------------------ color/audio helpers
test('ui55: color wheel geometry round-trips', () => {
  const neutral = wheelOffset55({ r: 1, g: 1, b: 1 }, 1, 0.6);
  assert.ok(Math.abs(neutral.x) < 1e-9 && Math.abs(neutral.y) < 1e-9);
  assert.equal(neutral.common, 0);
  const tinted = wheelTriplet55(0.5, 0, 1, 0, 0.6);
  const back = wheelOffset55(tinted, 1, 0.6);
  assert.ok(Math.abs(back.x - 0.5) < 1e-9, `x=${back.x}`);
  assert.ok(Math.abs(back.y) < 1e-9, `y=${back.y}`);
  // Outside the disc clamps to the rim.
  const rim = wheelTriplet55(3, 0, 0, 0, 0.2);
  assert.ok(Math.abs(rim.r - 0.2) < 1e-9);
});

test('ui55: audio pan/meter/peak/region helpers', () => {
  assert.equal(panLabelKey55(-0.8), 'audio.panLeft');
  assert.equal(panLabelKey55(0), 'audio.panCenter');
  assert.equal(panLabelKey55(0.8), 'audio.panRight');
  assert.equal(meterPercent55(0), 100);
  assert.equal(meterPercent55(-60), 0);
  assert.equal(meterPercent55(-30), 50);
  assert.equal(peakDb55([]), -90);
  assert.ok(Math.abs(peakDb55([{ min: -1, max: 1 }])) < 0.01);
  assert.ok(Math.abs(peakDb55([{ min: -0.5, max: 0.5 }]) + 6.02) < 0.05);
  assert.deepEqual(waveformRegion55(2, 6, 10), { start: 0.2, end: 0.6 });
  assert.deepEqual(waveformRegion55(-5, 99, 10), { start: 0, end: 1 });
  assert.deepEqual(waveformRegion55(1, 2, 0), { start: 0, end: 1 });
});

// ------------------------------------------------------------ source guarantees
test('ui55: Lane C sources carry no emoji-as-icon and keep 5.4 APIs', () => {
  const files = [
    'src/renderer/ui54-timeline.ts', 'src/renderer/ui54-i18n.ts',
    'src/renderer/ui54-onboarding.ts', 'src/renderer/colorPanel.ts',
    'src/renderer/audioPanel.ts', 'src/renderer/commandPalette.ts',
  ];
  for (const file of files) {
    const src = readFileSync(join(root, file), 'utf8');
    assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src),
      `${file} contains an emoji/symbol icon`);
  }
  const timeline = readFileSync(join(root, files[0]!), 'utf8');
  for (const name of ['contextMenuItems54', 'emptyState54', 'trackColor54',
    'visualClipOrder54', 'contextMenuItems55', 'rulerTicks55']) {
    assert.ok(timeline.includes(name), `missing ${name}`);
  }
  const palette = readFileSync(join(root, files[5]!), 'utf8');
  assert.ok(palette.includes('setLocale'));
  assert.ok(palette.includes('PALETTE_RECENT_KEY55'));
});
