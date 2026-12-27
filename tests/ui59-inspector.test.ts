// YOUS-PRO Studio 5.9: instant properties (click any element -> its
// inspector shows at once) + click anywhere in the timeline to seek.
// Pure decisions live in src/renderer/ui59-inspector.ts; DOM behaviour
// is verified in Electron/Xvfb (see the 5.9 report), these tests pin
// the decision table and the wiring contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  previewHitClip59, timelinePress59, type PreviewLayer59,
} from '../src/renderer/ui59-inspector.js';

const root = join(__dirname, '..', '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const main = read('src/renderer/main.ts');
const css = read('src/renderer/styles.css');
const layer59 = css.slice(css.indexOf('5.9 LAYER'));

test('5.9 ruler press seeks and scrubs with every tool', () => {
  for (const tool of ['select', 'trim', 'blade'] as const) {
    const p = timelinePress59(tool, 'ruler', false, false);
    assert.equal(p.seek, true, tool);
    assert.equal(p.scrub, true, tool);
    assert.equal(p.revealInspector, false, tool);
    assert.equal(p.selection, 'none', tool);
  }
});

test('5.9 empty area and below-tracks seek + scrub + marquee, no reveal', () => {
  for (const hit of ['empty', 'below-tracks'] as const) {
    const p = timelinePress59('select', hit, false, false);
    assert.deepEqual(
      [p.seek, p.scrub, p.marquee, p.revealInspector, p.dragClip],
      [true, true, true, false, false], hit);
  }
  // Even with the blade tool, empty space is a seek, not a split.
  assert.equal(timelinePress59('blade', 'empty', false, false).split, false);
});

test('5.9 clip body press selects, reveals and seeks; drag owns the gesture', () => {
  for (const tool of ['select', 'slip', 'slide'] as const) {
    const p = timelinePress59(tool, 'clip', false, false);
    assert.deepEqual(
      [p.seek, p.scrub, p.revealInspector, p.dragClip, p.selection],
      [true, false, true, true, 'replace-or-keep'], tool);
  }
});

test('5.9 trim grabs reveal without seeking (edge or trim tools)', () => {
  const edge = timelinePress59('select', 'clip-edge', false, false);
  assert.deepEqual([edge.seek, edge.revealInspector, edge.dragClip],
    [false, true, true]);
  for (const tool of ['trim', 'ripple', 'roll'] as const) {
    for (const hit of ['clip', 'clip-edge'] as const) {
      const p = timelinePress59(tool, hit, false, false);
      assert.deepEqual([p.seek, p.revealInspector, p.dragClip],
        [false, true, true], `${tool}/${hit}`);
    }
  }
});

test('5.9 blade splits only: handler seeks/reveals nothing (core parks playhead on cut)', () => {
  for (const hit of ['clip', 'clip-edge'] as const) {
    const p = timelinePress59('blade', hit, false, false);
    assert.deepEqual(
      [p.split, p.seek, p.revealInspector, p.dragClip, p.selection],
      [true, false, false, false, 'none'], hit);
  }
});

test('5.9 Shift-add seeks + reveals; Shift-toggle off does neither', () => {
  const add = timelinePress59('select', 'clip', true, false);
  assert.deepEqual([add.seek, add.revealInspector, add.selection, add.dragClip],
    [true, true, 'toggle', false]);
  const off = timelinePress59('select', 'clip', true, true);
  assert.deepEqual([off.seek, off.revealInspector, off.selection],
    [false, false, 'toggle']);
});

const layer = (patch: Partial<PreviewLayer59>): PreviewLayer59 => ({
  clipId: 'c1', kind: 'media', opacity: 1,
  transform: { x: 0, y: 0, scale: 1, rotation: 0 },
  ...patch,
});
const all = () => true;

test('5.9 preview hit picks the topmost element under the point', () => {
  const layers = [
    layer({ clipId: 'video' }),
    layer({
      clipId: 'text', kind: 'text', box: { width: 400, height: 100 },
      transform: { x: 0, y: 300, scale: 1, rotation: 0 },
    }),
    layer({
      clipId: 'shape', kind: 'shape', box: { width: 200, height: 200 },
    }),
  ];
  // Center: shape (top) wins over the full-frame video below it.
  assert.equal(previewHitClip59(layers, { x: 960, y: 540 }, 1920, 1080, all),
    'shape');
  // Text band below center, outside the shape.
  assert.equal(previewHitClip59(layers, { x: 960, y: 840 }, 1920, 1080, all),
    'text');
  // Corner: only the video.
  assert.equal(previewHitClip59(layers, { x: 40, y: 40 }, 1920, 1080, all),
    'video');
});

test('5.9 preview hit skips adjustment, synthetic, invisible, nested layers', () => {
  const layers = [
    layer({ clipId: 'video' }),
    layer({ clipId: 'adj', kind: 'adjustment' }),
    layer({ clipId: 'video:underlay', kind: 'solid' }),
    layer({ clipId: 'ghost', kind: 'text', opacity: 0 }),
    layer({ clipId: 'nested-leaf', kind: 'text' }),
  ];
  assert.equal(
    previewHitClip59(layers, { x: 960, y: 540 }, 1920, 1080,
      (id) => id !== 'nested-leaf'),
    'video');
  assert.equal(previewHitClip59([], { x: 0, y: 0 }, 1920, 1080, all), null);
});

test('5.9 preview hit honours scale, rotation and the caption band', () => {
  const scaled = [layer({
    clipId: 'motion', kind: 'motion', box: { width: 200, height: 200 },
    transform: { x: 0, y: 0, scale: 2, rotation: 0 },
  })];
  assert.equal(previewHitClip59(scaled, { x: 1150, y: 540 }, 1920, 1080, all),
    'motion');
  assert.equal(previewHitClip59(scaled, { x: 1200, y: 540 }, 1920, 1080, all),
    null);
  const rotated = [layer({
    clipId: 'shape', kind: 'shape', box: { width: 400, height: 100 },
    transform: { x: 0, y: 0, scale: 1, rotation: 90 },
  })];
  // 90 degrees: the long axis is vertical now.
  assert.equal(previewHitClip59(rotated, { x: 960, y: 720 }, 1920, 1080, all),
    'shape');
  assert.equal(previewHitClip59(rotated, { x: 1140, y: 540 }, 1920, 1080, all),
    null);
  const caption = [layer({ clipId: 'cap', kind: 'caption' })];
  assert.equal(previewHitClip59(caption, { x: 960, y: 950 }, 1920, 1080, all),
    'cap');
  assert.equal(previewHitClip59(caption, { x: 960, y: 540 }, 1920, 1080, all),
    null);
});

test('5.9 wiring: reveal un-collapses and survives a docked drawer', () => {
  assert.ok(main.includes("document.body.classList.add('inspector59')"));
  assert.ok(main.includes("setPanelVisible('inspector', true)"));
  // Collapsing by hand / toggling a drawer ends the revealed state.
  assert.ok(main.includes("panel === 'inspector' && !visible"));
  assert.ok(main.includes('DRAWER_PANELS59.includes(panel)'));
  assert.ok(main.includes('becameVisible.some((p) => DRAWER_PANELS59.includes(p))'));
  // CSS: collapsed panels really hide; revealed inspector returns
  // beside a docked drawer without closing it.
  assert.ok(layer59.includes('#workspace > .panel[hidden] { display: none; }'));
  assert.match(layer59,
    /body\.inspector59:has\(> \.drawer:not\(\[hidden\]\)\) #inspector-panel \{\s+display: flex;/);
});

test('5.9 wiring: timeline press, marquee, preview and library paths', () => {
  // Press decision drives seek/reveal; empty press seeks immediately.
  assert.ok(main.includes('timelinePress59('));
  assert.ok(main.includes('if (press59.seek) setPlayhead(hit.frame);'));
  assert.ok(main.includes('if (press59.revealInspector) revealInspector59();'));
  // Empty-area drag scrubs with the preview; marquee reveals on select.
  assert.ok(main.includes('if (ids.length > 0) revealInspector59();'));
  // Preview click selects the topmost element; picking modes keep it.
  assert.ok(main.includes('previewHitClip59('));
  assert.ok(main.includes("features52.editMode !== 'none'"));
  assert.ok(main.includes('pickMode || boxPickCallback'));
  // Applied library elements (text/shape/background/template/asset)
  // are selected with their properties shown.
  assert.ok(main.includes('function runAndSelect59('));
  assert.ok((main.match(/runAndSelect59\(/g) ?? []).length >= 8);
  assert.ok(main.includes('revealInspector59();\n    render();\n  },'));
});

test('5.9 UI text is not selectable, editable fields stay selectable', () => {
  assert.match(layer59, /body, body \* \{\s+-webkit-user-select: none;\s+user-select: none;/);
  assert.match(layer59,
    /input, textarea, select,[\s\S]*?\[contenteditable="true"\][\s\S]*?-webkit-user-select: text;\s+user-select: text;/);
});

test('5.9 library two-level navigation wiring', () => {
  const html = read('src/renderer/index.html');
  // Back bar with a clear back button + section title.
  assert.ok(html.includes('id="library-back59"'));
  assert.ok(html.includes('id="btn-library-back59"'));
  assert.ok(html.includes('رجوع إلى قائمة التبويبات'));
  // Starts at the tabs menu; tab press opens only that section;
  // back (button or Escape) returns to the menu.
  assert.ok(main.includes('let libraryOpen59 = false;'));
  assert.ok(main.includes('openLibrarySection59((b.dataset.lib'));
  assert.ok(main.includes("on('btn-library-back59', () => closeLibrarySection59())"));
  assert.ok(main.includes("ev.key !== 'Escape' || !libraryOpen59"));
  // Commands / Ctrl+K open the section directly at level 2, and the
  // panel itself is un-collapsed if needed.
  for (const tab of ['elements', 'layouts', 'animations', 'transitions51']) {
    assert.ok(main.includes(`openLibrarySection59('${tab}')`), tab);
  }
  assert.ok(main.includes("setPanelVisible('library', true)"));
  // Level 1 renders no section content (search/filter state kept).
  assert.ok(main.includes('if (!libraryOpen59) return;'));
  // CSS: menu fills the panel at level 1; tabs gone at level 2.
  assert.match(layer59,
    /#library-panel:not\(\.lib-open59\) #library-tabs \{[^}]*flex-direction: column;/);
  assert.match(layer59,
    /#library-panel\.lib-open59 #library-tabs \{ display: none; \}/);
  assert.match(layer59, /#library-back59\[hidden\] \{ display: none; \}/);
});

test('5.9 timeline toolbar: two compact rows, no shortcuts button', () => {
  const html = read('src/renderer/index.html');
  const ui57 = read('src/renderer/ui57.ts');
  // Shortcuts button is gone from the bar and its old menu group; the
  // dialog itself stays (? key + command palette).
  assert.ok(!main.includes('ui54-shortcuts-btn'));
  assert.ok(!ui57.includes('ui54-shortcuts-btn'));
  assert.ok(main.includes('openShortcutsDialog54'));
  assert.ok(read('src/core/commands.ts').includes("'app.shortcuts'"));
  // Every tool is in the bar now (no Tools popover hiding them).
  assert.ok(!html.includes('btn-timeline-more57'));
  assert.ok(!html.includes('timeline-menu57'));
  assert.match(layer59, /#timeline-toolbar, body\.simple56 #timeline-toolbar \{[^}]*flex-wrap: wrap;/);
  assert.match(layer59, /#timeline-toolbar button, #timeline-toolbar select \{[^}]*height: 23px;/);
  assert.ok(ui57.includes("node.classList.add('icon-only59')"));
  // Slimmer ruler + footer give the height back to the tracks.
  assert.ok(main.includes('const RULER_H = 22;'));
  assert.match(layer59, /#h-scroll \{ height: 12px;/);
});

test('5.9 properties: renamed from inspector, grouped per kind', () => {
  const html = read('src/renderer/index.html');
  assert.ok(html.includes('<h2>الخصائص</h2>'));
  assert.ok(!html.includes('المفتش'));
  assert.ok(read('src/core/commands.ts')
    .includes("titleAr: 'إظهار/إخفاء الخصائص', titleEn: 'Toggle Properties Panel'"));
  assert.ok(main.includes('propertiesGroups59(grid, clip.kind'));
  for (const title of ['النص والخط', 'التحويل', 'المظهر', 'الصوت',
    'التوقيت والقص', 'الحركة والانتقال']) {
    assert.ok(main.includes(title), title);
  }
  assert.match(layer59, /\.grp59 \{/);
});

test('5.9 developer info carried from 4.4.5 with safe links', () => {
  for (const handle of ['@ASEEL_YOUS', '@aseel_yous', '+97733443846', 'ASEEL_YOUS']) {
    assert.ok(main.includes(handle), handle);
  }
  for (const url of ['https://t.me/ASEEL_YOUS',
    'https://www.instagram.com/aseel_yous', 'https://wa.me/97733443846',
    'https://www.youtube.com/@ASEEL_YOUS', 'https://www.tiktok.com/@ASEEL_YOUS',
    'https://x.com/ASEEL_YOUS', 'https://Fb.com/ASEEL_YOUS']) {
    assert.ok(main.includes(url), url);
  }
  assert.ok(main.includes('ASEEL YOUS — مطوّر Yous Pro Studio'));
  assert.ok(main.includes('جميع الحقوق محفوظة للمطوّر'));
  assert.ok(main.includes("assetUrl59('developer-avatar.png')"));
  assert.ok(main.includes("assetUrl59('yous-pro-studio.png')"));
  assert.ok(main.includes('yous.openExternal(url)'));
  assert.ok(read('src/renderer/index.html').includes('id="btn-about59"'));
  // Main-process allowlist: developer hosts only, HTTPS only.
  const validation = read('src/main/ipcValidation.ts');
  assert.ok(validation.includes("'t.me', 'www.instagram.com', 'wa.me'"));
  assert.ok(validation.includes("parsed.protocol === 'https:'"));
});
