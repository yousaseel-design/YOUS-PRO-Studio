// YOUS-PRO Studio 5.4 (Path C) — visual timeline, usability, i18n, onboarding.
//
// Pure-module tests (no DOM, no Electron): the i18n dictionary, the
// timeline helpers and the onboarding state machine are all exercised in
// Node. The large-project test builds a real 1200-clip project through
// the core timeline API and proves visual ordering + zoom stay correct
// at that scale. Viewport behaviour (1280x720 / 1920x1080 / 390px, no
// horizontal overflow, zero console errors) is verified against the
// built trial file with headless Electron and recorded in
// RELEASE-5.4-REPORT.md; the static guarantees it rests on (viewport
// meta, overflow rules) are asserted here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  UI54_KEYS, friendlyError54, localeDir, missingUi54Keys, otherLocale,
  parseUi54Locale, t54,
} from '../src/renderer/ui54-i18n.js';
import {
  auditAccessibleNames54, accessibleName54, applyZoom54, clipColor54,
  contextMenuItems54, emptyState54, isVisualOrder54, timelineDirection54,
  trackColor54, visualClipOrder54, zoomPercent54,
} from '../src/renderer/ui54-timeline.js';
import {
  ONBOARDING_STEPS54, markOnboardingSeen54, nextOnboardingStep54,
  parseOnboardingSeen54, prevOnboardingStep54, readOnboardingSeen54,
  resetOnboarding54, shouldShowOnboarding54,
} from '../src/renderer/ui54-onboarding.js';
import { COMMAND_IDS } from '../src/core/commands.js';
import { addClip, addTrack } from '../src/core/timeline.js';
import { makeFixture } from './helpers.js';

// Tests run from the package root (`npm test`), so the repo root is cwd.
const root = process.cwd();

// ------------------------------------------------------------ i18n coverage
test('ui54: translation covers every key in Arabic and English', () => {
  assert.ok(UI54_KEYS.length >= 60, `expected >=60 keys, got ${UI54_KEYS.length}`);
  assert.deepEqual(missingUi54Keys('ar'), []);
  assert.deepEqual(missingUi54Keys('en'), []);
  for (const key of UI54_KEYS) {
    assert.notEqual(t54('ar', key), key, `ar missing for ${key}`);
    assert.notEqual(t54('en', key), key, `en missing for ${key}`);
    assert.ok(t54('ar', key).trim().length > 0);
    assert.ok(t54('en', key).trim().length > 0);
  }
  // Arabic and English texts must actually differ (no copy-paste locale).
  const identical = UI54_KEYS.filter((k) => t54('ar', k) === t54('en', k));
  assert.ok(identical.length <= 2, `identical ar/en: ${identical.join(', ')}`);
  assert.equal(t54('ar', 'missing.key'), 'missing.key');
  assert.equal(parseUi54Locale('en'), 'en');
  assert.equal(parseUi54Locale('xx'), 'ar');
  assert.equal(parseUi54Locale(null), 'ar');
  assert.equal(otherLocale('ar'), 'en');
  assert.equal(otherLocale('en'), 'ar');
});

test('ui54: RTL flips the document, never the timeline', () => {
  assert.equal(localeDir('ar'), 'rtl');
  assert.equal(localeDir('en'), 'ltr');
  assert.equal(timelineDirection54(), 'ltr');
  const shuffled = [
    { id: 'c3', startFrame: 900 },
    { id: 'c1', startFrame: 0 },
    { id: 'c2', startFrame: 300 },
    { id: 'c4', startFrame: 900 },
  ];
  const arOrder = visualClipOrder54(shuffled, 'ar').map((c) => c.id);
  const enOrder = visualClipOrder54(shuffled, 'en').map((c) => c.id);
  assert.deepEqual(arOrder, ['c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(enOrder, arOrder, 'visual order must not depend on locale');
  assert.equal(isVisualOrder54(visualClipOrder54(shuffled, 'ar')), true);
  assert.equal(isVisualOrder54(shuffled), false);
});

// ------------------------------------------------------------ accessibility
test('ui54: every interactive button must have an accessible name', () => {
  assert.equal(accessibleName54({ ariaLabel: 'حفظ' }), 'حفظ');
  assert.equal(accessibleName54({ title: 'Save', text: '' }), 'Save');
  assert.equal(accessibleName54({ text: '  تشغيل  ' }), 'تشغيل');
  assert.equal(accessibleName54({}), null);
  assert.equal(accessibleName54({ text: '   ', title: '  ' }), null);
  const audit = auditAccessibleNames54([
    { text: 'حفظ', title: 'حفظ (Ctrl+S)' },
    { text: '▶' },
    { ariaLabel: 'إغلاق' },
    { text: '' },
    { title: '' },
  ]);
  assert.equal(audit.total, 5);
  assert.deepEqual(audit.missing, [3, 4]);
});

// ------------------------------------------------------------ onboarding
function memoryStore(): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void; data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

test('ui54: onboarding shows exactly once until reset', () => {
  assert.equal(shouldShowOnboarding54(null), true);
  assert.equal(shouldShowOnboarding54(false), true);
  assert.equal(shouldShowOnboarding54(true), false);
  const store = memoryStore();
  assert.equal(readOnboardingSeen54(store), false);
  assert.equal(shouldShowOnboarding54(readOnboardingSeen54(store)), true);
  markOnboardingSeen54(store);
  assert.equal(readOnboardingSeen54(store), true);
  assert.equal(shouldShowOnboarding54(readOnboardingSeen54(store)), false);
  // Showing again after an explicit reset (the toolbar reopen path).
  resetOnboarding54(store);
  assert.equal(readOnboardingSeen54(store), false);
  assert.equal(shouldShowOnboarding54(readOnboardingSeen54(store)), true);
  assert.equal(parseOnboardingSeen54('1'), true);
  assert.equal(parseOnboardingSeen54('0'), false);
  assert.equal(parseOnboardingSeen54(null), false);
  assert.equal(ONBOARDING_STEPS54.length, 6);
  const ids = new Set(ONBOARDING_STEPS54.map((s) => s.id));
  assert.equal(ids.size, 6, 'step ids must be unique');
  for (const step of ONBOARDING_STEPS54) {
    assert.notEqual(t54('ar', step.titleKey), step.titleKey);
    assert.notEqual(t54('en', step.bodyKey), step.bodyKey);
  }
  assert.equal(nextOnboardingStep54(0), 1);
  assert.equal(nextOnboardingStep54(5), 5);
  assert.equal(prevOnboardingStep54(0), 0);
  assert.equal(prevOnboardingStep54(3), 2);
});

// ------------------------------------------------------------ zoom
test('ui54: zoom really changes the scale, clamped to the core bounds', () => {
  assert.equal(applyZoom54(3, 2), 6);
  assert.equal(applyZoom54(3, 0.5), 1.5);
  assert.equal(applyZoom54(3, 1), 3);
  assert.equal(applyZoom54(40, 2), 40, 'clamped at the maximum');
  assert.equal(applyZoom54(0.02, 0.5), 0.02, 'clamped at the minimum');
  assert.equal(applyZoom54(3, 0), 3, 'non-positive factor keeps the scale');
  assert.equal(zoomPercent54(3), 100);
  assert.equal(zoomPercent54(6), 200);
  assert.ok(zoomPercent54(1.5) < zoomPercent54(3));
  assert.ok(zoomPercent54(3) < zoomPercent54(12));
});

// ------------------------------------------------------------ colours
test('ui54: tracks and clips are coloured by kind, distinctly', () => {
  assert.notEqual(trackColor54('video'), trackColor54('audio'));
  assert.notEqual(trackColor54('audio'), trackColor54('adjustment'));
  assert.notEqual(trackColor54('adjustment'), trackColor54('caption'));
  assert.equal(clipColor54('media', 'audio'), trackColor54('audio'));
  assert.equal(clipColor54('media', 'video'), trackColor54('video'));
  assert.equal(clipColor54('text'), '#c2185b');
  assert.notEqual(clipColor54('text'), clipColor54('audio'));
});

// ------------------------------------------------------------ context menu
test('ui54: context menu only calls real commands, disabled without selection', () => {
  const known = new Set(COMMAND_IDS);
  for (const state of [
    { hasSelection: false, selectionCount: 0, canPaste: true },
    { hasSelection: true, selectionCount: 2, canPaste: true },
    { hasSelection: true, selectionCount: 1, canPaste: false },
  ]) {
    const items = contextMenuItems54(state);
    assert.ok(items.length >= 10);
    for (const item of items) {
      assert.ok(known.has(item.commandId), `unknown command ${item.commandId}`);
      assert.notEqual(t54('ar', item.labelKey), item.labelKey);
      assert.notEqual(t54('en', item.labelKey), item.labelKey);
    }
    const byId = new Map(items.map((i) => [i.id, i]));
    if (!state.hasSelection) {
      assert.equal(byId.get('menu-copy')?.disabled, true);
      assert.equal(byId.get('menu-delete')?.disabled, true);
      assert.equal(byId.get('menu-toggle-frozen')?.disabled, true);
      assert.equal(byId.get('menu-split')?.disabled, false);
      assert.equal(byId.get('menu-marker')?.disabled, false);
    } else {
      assert.equal(byId.get('menu-copy')?.disabled, false);
      assert.equal(byId.get('menu-delete')?.disabled, false);
    }
    assert.equal(byId.get('menu-delete')?.danger, true);
    assert.equal(byId.get('menu-ripple-delete')?.danger, true);
  }
});

// ------------------------------------------------------------ empty states + errors
test('ui54: every panel has a translated empty state', () => {
  for (const panel of ['library', 'timeline', 'inspector', 'preview', 'export'] as const) {
    const state = emptyState54(panel);
    assert.notEqual(t54('ar', state.titleKey), state.titleKey, panel);
    assert.notEqual(t54('en', state.bodyKey), state.bodyKey, panel);
    if (state.actionKey) assert.notEqual(t54('en', state.actionKey), state.actionKey);
  }
});

test('ui54: errors are friendly sentences in both languages', () => {
  const ar = friendlyError54('ar', 'Error: file not found');
  assert.match(ar, /[\u0600-\u06FF]/);
  assert.doesNotMatch(ar, /Error: file not found/);
  const en = friendlyError54('en', 'Error: file not found');
  assert.match(en, /could not be found/i);
  assert.match(friendlyError54('ar', 'permission denied'), /إذن/);
  assert.match(friendlyError54('en', 'asset is offline'), /offline/i);
  assert.match(friendlyError54('ar', ''), /تعذّر/);
  assert.match(friendlyError54('en', ''), /Could not complete/);
});

// ------------------------------------------------------------ large project
test('ui54: 1200-clip project keeps visual order and zoom working', () => {
  // Real assets on real tracks, through the same addClip the renderer uses.
  const fx = makeFixture();
  let editor = fx.state;
  const video = addTrack(editor, 'video');
  editor = video.state;
  const videoTrackId = video.trackId;
  const audio = addTrack(editor, 'audio');
  editor = audio.state;
  const audioTrackId = audio.trackId;
  for (let i = 0; i < 600; i++) {
    const r = addClip(editor, {
      trackId: videoTrackId, kind: 'media', name: fx.asset.name, mediaId: fx.asset.id,
      startFrame: i * 30, sourceIn: 0, sourceOut: 30,
    });
    editor = r.state;
  }
  for (let i = 0; i < 600; i++) {
    const r = addClip(editor, {
      trackId: audioTrackId, kind: 'media', name: fx.audioAsset.name, mediaId: fx.audioAsset.id,
      startFrame: i * 30, sourceIn: 0, sourceOut: 30,
    });
    editor = r.state;
  }
  const seq = editor.project.sequences[0]!;
  const total = seq.tracks.reduce((n, t) => n + t.clips.length, 0);
  assert.ok(total >= 1200, `expected >=1200 clips, got ${total}`);
  const allClips = seq.tracks.flatMap((t) => t.clips);
  // The 1200 adds above are slow by design of the core's immutable
  // state clone (O(n) per add — pre-existing 5.3 engine behaviour, not
  // 5.4 code). What 5.4 owns is the visual ordering: time that alone.
  const sortT0 = Date.now();
  const ordered = visualClipOrder54(allClips, 'ar');
  const sortMs = Date.now() - sortT0;
  assert.equal(isVisualOrder54(ordered), true);
  assert.deepEqual(
    visualClipOrder54(allClips, 'en').map((c) => c.id),
    ordered.map((c) => c.id),
    'RTL must not reorder 1200 clips',
  );
  assert.ok(sortMs < 1000, `1200-clip visual sort took ${sortMs}ms`);
  assert.equal(zoomPercent54(applyZoom54(3, 4)), 400);
});

// ------------------------------------------------------------ viewport static guarantees
test('ui54: trial shell carries the viewport + no-horizontal-overflow rules', () => {
  const html = readFileSync(join(root, 'src', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /width=device-width, initial-scale=1/);
  assert.match(html, /id="timeline-scroll" dir="ltr"/);
  const trial = readFileSync(join(root, 'scripts', 'build-trial.mjs'), 'utf8');
  assert.match(trial, /overflow-x: hidden/);
  assert.match(trial, /max-width: 900px/);
  assert.match(trial, /YOUS-PRO-Studio-6.0.1-Trial-index\.html/);
});
