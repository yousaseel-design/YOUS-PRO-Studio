// Phase-6 expansion UI: new commands (enable/mask/fades/freeze/guides/
// chapters) have real renderer handlers and conflict-free shortcuts, the
// new static buttons are wired, the inspector/timeline/guides/chapters
// surfaces exist in the renderer, and the pure helpers behave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  COMMAND_DEFINITIONS, clampClipMask, findShortcutConflicts,
  resolveCommandId, searchCommands,
} from '../src/core/commands.js';
import { formatChapters } from '../src/core/chapters.js';
import { defaultClipMask, type Marker } from '../src/core/model.js';

const NEW_COMMANDS = [
  'clip.toggleEnabled', 'clip.toggleFrozen', 'clip.maskRect',
  'clip.maskEllipse', 'clip.maskRemove', 'clip.fadeInQuick',
  'clip.fadeOutQuick', 'playback.guidesToggle', 'edit.chapterMarker',
  'markers.exportChapters',
] as const;

const read = (rel: string): Promise<string> =>
  readFile(join(process.cwd(), rel), 'utf8');

test('new feature commands are defined bilingually with real handlers', async () => {
  const main = await read('src/renderer/main.ts');
  for (const id of NEW_COMMANDS) {
    const def = COMMAND_DEFINITIONS.find((d) => d.id === id);
    assert.ok(def, `definition ${id}`);
    assert.ok(def!.titleAr.length > 0 && def!.titleEn.length > 0, id);
    assert.ok(main.includes(`'${id}':`), `handler for ${id}`);
  }
  // Palette search finds them in Arabic and English.
  const ids = (q: string) => searchCommands(COMMAND_DEFINITIONS, q).map((h) => h.definition.id);
  assert.ok(ids('قناع').includes('clip.maskRect'));
  assert.ok(ids('mask').includes('clip.maskEllipse'));
  assert.ok(ids('فصول').includes('markers.exportChapters'));
  assert.ok(ids('guides').includes('playback.guidesToggle'));
  assert.ok(ids('تجميد').includes('clip.toggleFrozen'));
  assert.ok(ids('تلاشي').includes('clip.fadeInQuick'));
});

test('new shortcuts do not conflict and resolve to their commands', () => {
  assert.deepEqual(findShortcutConflicts(COMMAND_DEFINITIONS, {}), []);
  const ev = (code: string, mods: Partial<{
    ctrl: boolean; shift: boolean; alt: boolean;
  }> = {}) => ({
    code, ctrlKey: mods.ctrl ?? false, metaKey: false,
    shiftKey: mods.shift ?? false, altKey: mods.alt ?? false,
  });
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyE', { shift: true })),
    'clip.toggleEnabled');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyF', { shift: true })),
    'clip.toggleFrozen');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyG')),
    'playback.guidesToggle');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyM', { shift: true })),
    'edit.chapterMarker');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyM', { alt: true })),
    'clip.maskRect');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {},
    ev('KeyI', { alt: true, shift: true })), 'clip.fadeInQuick');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {},
    ev('KeyO', { alt: true, shift: true })), 'clip.fadeOutQuick');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyC', { alt: true })),
    'markers.exportChapters');
  // Pre-existing neighbours still resolve to themselves.
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyM')), 'edit.marker');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyF')), 'view.zoomFit');
  assert.equal(resolveCommandId(COMMAND_DEFINITIONS, {}, ev('KeyI', { alt: true })),
    'edit.clearInOut');
});

test('new static buttons exist, are wired, and expose pressed state', async () => {
  const html = await read('src/renderer/index.html');
  const main = await read('src/renderer/main.ts');
  for (const id of ['btn-guides', 'btn-chapter-marker', 'btn-chapters']) {
    assert.ok(html.includes(`id="${id}"`), `button #${id}`);
    assert.ok(main.includes(`on('${id}'`), `wiring for #${id}`);
  }
  // Guides button sits next to safe-area and reports aria-pressed.
  assert.ok(html.indexOf('btn-safe-area') < html.indexOf('btn-guides'));
  assert.ok(html.includes('id="btn-guides" type="button"'));
  assert.match(html, /id="btn-guides"[^>]*aria-pressed="false"/);
  assert.ok(main.includes("ui.btnGuides.setAttribute('aria-pressed'"));
});

test('inspector, guides, timeline and chapters surfaces are real', async () => {
  const main = await read('src/renderer/main.ts');
  // Inspector feature section writes through the expanded updateClipProps.
  for (const marker of [
    'clipFeatureSection', 'المقطع مفعّل', 'عكس القناع', 'تلاشي الدخول (ثانية)',
    'تجميد إطار المؤشر', "'maskX'", "'maskY'", "'maskW'", "'maskH'",
    "'maskFeather'", 'patchClipFeatures', 'updateClipProps(st, clipId, patch)',
  ]) {
    assert.ok(main.includes(marker), marker);
  }
  // Grid guides: thirds + center + border on the preview-only overlay.
  for (const marker of ['guidesEnabled', '1 / 3', '2 / 3', 'أدلة الشبكة ظاهرة']) {
    assert.ok(main.includes(marker), marker);
  }
  // Timeline: disabled hatch, fade wedges, mask inset, frozen badge,
  // chapter flag markers.
  for (const marker of [
    'feat.enabled === false', 'fadeInFrames', 'fadeOutFrames',
    'feat.mask', 'feat.frozen', 'markerChapter(marker)',
  ]) {
    assert.ok(main.includes(marker), marker);
  }
  // Chapters: core formatter, real clipboard copy with fallback, dialog.
  for (const marker of [
    "from '../core/chapters.js'", 'formatChapters(s.markers, s.fps)',
    'navigator.clipboard.writeText', "execCommand('copy')",
    'نسخ الفصول', 'markersSection', 'setMarkerChapter',
  ]) {
    assert.ok(main.includes(marker), marker);
  }
  const css = await read('src/renderer/styles.css');
  for (const marker of ['.feature-section', '.mask-slider-row', '.marker-row',
    '.chapters-dialog', '#btn-guides.active']) {
    assert.ok(css.includes(marker), marker);
  }
});

test('clampClipMask keeps geometry inside the core bounds', () => {
  const wild = clampClipMask({
    type: 'ellipse', x: -5, y: 9, w: 0, h: 7, feather: 3, invert: true,
  });
  assert.deepEqual(wild, {
    type: 'ellipse', x: -1, y: 2, w: 0.01, h: 2, feather: 0.5, invert: true,
  });
  assert.deepEqual(clampClipMask(defaultClipMask()), defaultClipMask());
  const nan = clampClipMask({
    type: 'rect', x: Number.NaN, y: 0.2, w: 0.5, h: 0.5,
    feather: Number.NaN, invert: false,
  });
  assert.equal(nan.x, -1);
  assert.equal(nan.feather, 0);
});

test('chapter export text comes from chapter markers only', () => {
  const markers: Marker[] = [
    { id: 'a', frame: 0, label: 'المقدمة', chapter: true },
    { id: 'b', frame: 750, label: 'علامة عادية' },
    { id: 'c', frame: 1500, label: '', chapter: true },
  ];
  assert.equal(
    formatChapters(markers, { num: 25, den: 1 }),
    '00:00:00 المقدمة\n00:01:00 فصل 2\n',
  );
  assert.equal(formatChapters([], 25), '');
});
