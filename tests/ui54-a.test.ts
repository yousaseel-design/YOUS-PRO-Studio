// YOUS-PRO Studio 5.4 — Lane A tests: Design System theme, start screen,
// workspace layout persistence + column reorder, media library (grid/list,
// search/filter, virtualization, drag-and-drop adds a clip).
// Pure helpers are imported directly; static checks guard the HTML/CSS and
// the main.ts wiring (every new static button must be wired, like the
// phase-3/4/5 guards).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyWorkspacePreset, clonePreferences, defaultPreferences,
  parsePreferencesJson, serializePreferences, validatePreferences,
  withLayoutSizes,
  type Preferences,
} from '../src/core/preferences.js';
import { addAssetToTimeline } from '../src/core/timeline.js';
import { BUILTIN_TEMPLATES } from '../src/core/templates.js';
import { makeProject } from '../src/core/model.js';
import { addMediaClip, makeFixture } from './helpers.js';
import {
  ASSET_DRAG_TYPE, LIBRARY_CATEGORIES, assetMetaLine54, dragPayloadForAsset,
  filterMediaAssets, formatBytes54, formatDuration54, parseAssetDrop,
  parseLibraryCategory, parseLibrarySort, parseLibraryViewMode,
  virtualWindow,
  type LibraryFilters,
} from '../src/renderer/ui54-library.js';
import {
  MAX_RECENTS, filterRecents, filterTemplates, loadRecents, projectInfo54,
  recordRecent, removeRecent, showStartScreenOnStartup, sortRecovery,
  tileHue,
  type RecentProject54,
} from '../src/renderer/ui54-start.js';
import {
  THEME_STORAGE_KEY, applyTheme, loadStoredTheme, parseTheme, reorderColumns,
  toggleTheme,
} from '../src/renderer/workspace.js';
import type { RecoveryInfo } from '../src/shared/ipc.js';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

class FakeStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null { return this.map.get(key) ?? null; }
  setItem(key: string, value: string): void { this.map.set(key, value); }
  removeItem(key: string): void { this.map.delete(key); }
}

/** Minimal document stub: applyTheme only touches dataset + one button. */
function installFakeDocument(): { dataset: Record<string, string> } {
  const dataset: Record<string, string> = {};
  (globalThis as unknown as { document: unknown }).document = {
    documentElement: { dataset },
    getElementById: () => null,
  };
  return { dataset };
}

const asRecord = (p: Preferences) => JSON.parse(JSON.stringify(p)) as Record<string, unknown>;

// ------------------------------------------------------------- theme
test('theme: parse + load + apply + toggle with a stub document', () => {
  assert.equal(parseTheme('light'), 'light');
  assert.equal(parseTheme('dark'), 'dark');
  assert.equal(parseTheme('nope'), 'dark');
  assert.equal(parseTheme(undefined), 'dark');
  const storage = new FakeStorage();
  assert.equal(loadStoredTheme(storage), 'dark');
  storage.setItem(THEME_STORAGE_KEY, 'light');
  assert.equal(loadStoredTheme(storage), 'light');
  const { dataset } = installFakeDocument();
  applyTheme('light');
  assert.equal(dataset.theme, 'light');
  applyTheme('dark');
  assert.equal(dataset.theme, 'dark');
  const next = toggleTheme(storage, 'dark');
  assert.equal(next, 'light');
  assert.equal(storage.getItem(THEME_STORAGE_KEY), 'light');
  assert.equal(dataset.theme, 'light');
});

// ------------------------------------------------------------- layout persistence
test('layout: custom sizes + column order survive serialize/parse', () => {
  const prefs = defaultPreferences();
  const sized = withLayoutSizes(prefs, {
    libraryWidth: 420, inspectorWidth: 380, timelineHeight: 500,
  });
  assert.equal(sized.layout.sizes.libraryWidth, 420);
  assert.equal(sized.activeWorkspace, 'custom');
  const reordered = clonePreferences(sized);
  reordered.layout.order = reorderColumns(reordered.layout.order, 0, 2);
  assert.deepEqual(reordered.layout.order, ['preview', 'inspector', 'library']);
  const roundTripped = parsePreferencesJson(serializePreferences(reordered));
  assert.deepEqual(roundTripped, validatePreferences(asRecord(reordered)));
  assert.equal(roundTripped.layout.sizes.timelineHeight, 500);
  assert.deepEqual(roundTripped.layout.order, ['preview', 'inspector', 'library']);
  // Presets still apply cleanly on top of a custom layout.
  const preset = applyWorkspacePreset(roundTripped, 'color');
  assert.equal(preset.layout.panels.color, true);
  assert.equal(preset.activeWorkspace, 'color');
});

test('reorderColumns: moves, clamps, never mutates', () => {
  const order = ['library', 'preview', 'inspector'] as const;
  assert.deepEqual(reorderColumns(order, 0, 2), ['preview', 'inspector', 'library']);
  assert.deepEqual(reorderColumns(order, 2, 0), ['inspector', 'library', 'preview']);
  assert.deepEqual(reorderColumns(order, 1, 1), [...order]);
  assert.deepEqual(reorderColumns(order, -1, 0), [...order]);
  assert.deepEqual(reorderColumns(order, 0, 9), [...order]);
  assert.deepEqual(order, ['library', 'preview', 'inspector']);
});

// ------------------------------------------------------------- library: filter/sort
test('library: Arabic search, categories and sorts use real probe data', () => {
  const fx = makeFixture();
  const assets = fx.state.project.mediaPool;
  const base: LibraryFilters = { query: '', category: 'all', sort: 'name' };
  assert.equal(filterMediaAssets(assets, base).length, 2);
  const videoOnly = filterMediaAssets(assets, { ...base, category: 'video' });
  assert.equal(videoOnly.length, 1);
  assert.equal(videoOnly[0]!.name, 'clip.mp4');
  const audioOnly = filterMediaAssets(assets, { ...base, category: 'audio' });
  assert.equal(audioOnly.length, 1);
  assert.equal(audioOnly[0]!.name, 'voice.wav');
  // Search matches name and codec fields (5.6: Arabic kind/state words indexed too).
  assert.equal(filterMediaAssets(assets, { ...base, query: 'voice' }).length, 1);
  assert.equal(filterMediaAssets(assets, { ...base, query: 'صوت' }).length, 1);
  assert.equal(filterMediaAssets(assets, { ...base, query: 'clip' }).length, 1);
  assert.equal(filterMediaAssets(assets, { ...base, query: 'غير موجود' }).length, 0);
  const offline = filterMediaAssets(
    [{ ...assets[0]!, state: 'offline' as const }],
    { ...base, category: 'offline' },
  );
  assert.equal(offline.length, 1);
  const newest = filterMediaAssets(assets, { ...base, sort: 'newest' });
  assert.equal(newest[0]!.mtimeMs, 1700000000000);
  // Categories list is complete and parseable.
  assert.deepEqual(
    LIBRARY_CATEGORIES.map((c) => c.id),
    ['all', 'video', 'audio', 'image', 'offline', 'unsupported'],
  );
  assert.equal(parseLibraryCategory('video'), 'video');
  assert.equal(parseLibraryCategory('bogus'), 'all');
  assert.equal(parseLibraryViewMode('list'), 'list');
  assert.equal(parseLibraryViewMode('grid'), 'grid');
  assert.equal(parseLibraryViewMode('x'), 'grid');
  assert.equal(parseLibrarySort('duration'), 'duration');
  assert.equal(parseLibrarySort('x'), 'name');
});

test('library: metadata line, sizes and durations are real values', () => {
  const fx = makeFixture();
  const [video, audio] = fx.state.project.mediaPool;
  assert.equal(formatBytes54(0), '0 بايت');
  assert.equal(formatBytes54(1024), '1.0 ك.ب');
  assert.equal(formatBytes54(1536), '1.5 ك.ب');
  assert.equal(formatBytes54(5 * 1024 * 1024), '5.0 م.ب');
  assert.equal(formatDuration54(0), '0:00');
  assert.equal(formatDuration54(61), '1:01');
  assert.equal(formatDuration54(3661), '1:01:01');
  assert.equal(formatDuration54(undefined), '—');
  const line = assetMetaLine54(video!);
  assert.ok(line.includes('فيديو'), line);
  assert.ok(line.includes('1920×1080'), line);
  assert.ok(line.includes('1:00'), line);
  assert.ok(line.includes('1.0 ك.ب'), line);
  assert.ok(assetMetaLine54(audio!).includes('2 قناة'));
});

// ------------------------------------------------------------- virtualization
test('library: virtual window stays tiny for 2000+ assets (list and grid)', () => {
  const total = 2500;
  // List: 76px rows, 400px viewport.
  let win = virtualWindow(total, 76, 1, 0, 400);
  assert.equal(win.start, 0);
  assert.ok(win.end > 0 && win.end <= 20, `end=${win.end}`);
  win = virtualWindow(total, 76, 1, 76 * 1000, 400);
  assert.ok(win.start <= 1000 && 1000 < win.end, `start=${win.start} end=${win.end}`);
  assert.ok(win.end - win.start <= 20);
  assert.ok(win.end <= total);
  // Grid: 5 columns, 196px rows.
  win = virtualWindow(total, 196, 5, 196 * 200, 400);
  assert.equal(win.start % 5, 0);
  assert.ok(win.start <= 1000 && 1000 < win.end);
  assert.ok(win.end - win.start <= 5 * 12, `span=${win.end - win.start}`);
  // Edges.
  assert.deepEqual(virtualWindow(0, 76, 1, 0, 400), { start: 0, end: 0 });
  const last = virtualWindow(total, 76, 1, 76 * total, 400);
  assert.equal(last.end, total);
});

// ------------------------------------------------------------- drag and drop
test('drag-and-drop: payload round-trips and adding the asset makes a clip', () => {
  const payload = dragPayloadForAsset('asset-42');
  assert.equal(payload.type, ASSET_DRAG_TYPE);
  assert.equal(payload.type, 'application/x-yous-asset');
  const decoded = parseAssetDrop(
    ['text/plain', ASSET_DRAG_TYPE], (t) => (t === ASSET_DRAG_TYPE ? payload.value : ''),
  );
  assert.equal(decoded, 'asset-42');
  assert.equal(parseAssetDrop(['text/plain'], () => ''), null);
  assert.equal(parseAssetDrop([ASSET_DRAG_TYPE], () => '   '), null);
  // The drop target operation: the asset really lands on the timeline.
  const fx = makeFixture();
  const result = addAssetToTimeline(fx.state, fx.asset.id);
  const seq = result.state.project.sequences[0]!;
  const clips = seq.tracks.flatMap((t) => t.clips);
  assert.equal(clips.length, 1);
  assert.equal(clips[0]!.mediaId, fx.asset.id);
  assert.equal(clips[0]!.kind, 'media');
  // And the plain addClip path used by the timeline drop handler.
  const placed = addMediaClip(fx, fx.state, 30, 0, 90);
  assert.equal(placed.state.project.sequences[0]!.tracks
    .flatMap((t) => t.clips).length, 1);
});

// ------------------------------------------------------------- start screen
test('start screen: recents record/load/remove/filter with real storage rules', () => {
  const storage = new FakeStorage();
  assert.deepEqual(loadRecents(storage), []);
  const entry = (id: string, name: string): RecentProject54 => ({
    projectId: id, name, fileName: `${name}.youspro`,
    savedAt: new Date('2026-12-22T10:00:00Z').toISOString(), clips: 3, tracks: 2,
  });
  let recents = recordRecent(storage, loadRecents(storage), entry('p1', 'مشروع أ'));
  recents = recordRecent(storage, recents, entry('p2', 'مشروع ب'));
  assert.equal(recents[0]!.projectId, 'p2'); // newest first
  assert.deepEqual(loadRecents(storage), recents);
  // Re-recording the same project replaces it instead of duplicating.
  recents = recordRecent(storage, recents, entry('p1', 'مشروع أ'));
  assert.equal(recents.length, 2);
  assert.equal(recents[0]!.projectId, 'p1');
  // Oversized thumbnails are dropped, never stored.
  const big: RecentProject54 = {
    ...entry('p3', 'كبير'), thumbDataUrl: `data:image/jpeg;base64,${'x'.repeat(200_000)}`,
  };
  recents = recordRecent(storage, recents, big);
  assert.equal(recents.find((r) => r.projectId === 'p3')!.thumbDataUrl, undefined);
  // Cap at MAX_RECENTS.
  for (let i = 0; i < 12; i++) {
    recents = recordRecent(storage, recents, entry(`px${i}`, `مشروع ${i}`));
  }
  assert.equal(recents.length, MAX_RECENTS);
  assert.equal(loadRecents(storage).length, MAX_RECENTS);
  // Arabic search + removal.
  assert.equal(filterRecents(recents, 'مشروع 11').length, 1);
  assert.equal(filterRecents(recents, '').length, MAX_RECENTS);
  recents = removeRecent(storage, recents, recents[0]!.projectId);
  assert.equal(recents.length, MAX_RECENTS - 1);
  assert.deepEqual(loadRecents(storage), recents);
  // Corrupt storage never throws.
  storage.setItem('yous-recent-projects-v1', '{broken');
  assert.deepEqual(loadRecents(storage), []);
});

test('start screen: project info counts real tracks/clips/media, recovery sorts newest first', () => {
  const fx = makeFixture();
  const placed = addMediaClip(fx, fx.state, 0, 0, 90);
  const info = projectInfo54(placed.state.project);
  assert.equal(info.name, 'اختبار');
  assert.equal(info.clips, 1);
  assert.equal(info.media, 2);
  assert.equal(info.tracks, placed.state.project.sequences[0]!.tracks.length);
  assert.ok(info.durationSec > 0);
  const empty = projectInfo54(makeProject('فارغ'));
  assert.equal(empty.clips, 0);
  assert.equal(empty.media, 0);
  assert.equal(empty.durationSec, 0);
  const recovery: RecoveryInfo[] = [
    { projectId: 'a', projectName: 'قديم', savedAt: '2026-12-21T10:00:00Z', sizeBytes: 10 },
    { projectId: 'b', projectName: 'جديد', savedAt: '2026-12-22T10:00:00Z', sizeBytes: 10 },
  ];
  assert.deepEqual(sortRecovery(recovery).map((r) => r.projectId), ['b', 'a']);
  assert.equal(tileHue('مشروع أ'), tileHue('مشروع أ'));
  assert.ok(tileHue('مشروع أ') >= 0 && tileHue('مشروع أ') < 360);
  // Templates filter (built-ins really exist and are searchable).
  assert.ok(BUILTIN_TEMPLATES.length > 0);
  assert.equal(filterTemplates(BUILTIN_TEMPLATES, '').length, BUILTIN_TEMPLATES.length);
  const first = BUILTIN_TEMPLATES[0]!;
  assert.ok(filterTemplates(BUILTIN_TEMPLATES, first.name.slice(0, 3)).length >= 1);
  assert.equal(filterTemplates(BUILTIN_TEMPLATES, 'zzz-no-match').length, 0);
  const storage = new FakeStorage();
  assert.equal(showStartScreenOnStartup(storage), true);
  storage.setItem('yous-start-screen-v1', '0');
  assert.equal(showStartScreenOnStartup(storage), false);
});

// ------------------------------------------------------------- static wiring
test('start screen + theme + library exist in the static shell and are wired', () => {
  const html = read('src/renderer/index.html');
  const css = read('src/renderer/styles.css');
  const main = read('src/renderer/main.ts');
  // Start screen shell.
  for (const id of ['start-screen', 'start-search', 'recent-list', 'start-templates',
    'start-recovery', 'start-info-body', 'start-show-on-startup',
    'btn-start-new', 'btn-start-open', 'btn-start-enter', 'btn-start-clear-recents']) {
    assert.ok(html.includes(`id="${id}"`), `html #${id}`);
  }
  // Theme + library view controls.
  for (const id of ['btn-theme', 'btn-start-screen', 'btn-lib-grid', 'btn-lib-list']) {
    assert.ok(html.includes(`id="${id}"`), `html #${id}`);
  }
  assert.ok(html.includes('data-theme="dark"'), 'html default theme');
  // Every new static button is wired in main.ts (phase-3/4 guard shape).
  for (const id of ['btn-theme', 'btn-start-screen', 'btn-lib-grid', 'btn-lib-list',
    'btn-start-new', 'btn-start-open', 'btn-start-enter', 'btn-start-clear-recents']) {
    assert.ok(main.includes(`on('${id}'`), `main wires ${id}`);
  }
  // 5.4 modules are imported and instantiated; recovery/recents flow exists.
  assert.ok(main.includes("from './ui54-library.js'"), 'library module import');
  assert.ok(main.includes("from './ui54-start.js'"), 'start module import');
  assert.ok(main.includes('new Library54('), 'Library54 instance');
  assert.ok(main.includes('new StartScreen54('), 'StartScreen54 instance');
  assert.ok(main.includes('restoreRecovery('), 'recovery restore path');
  assert.ok(main.includes('recordCurrentProjectRecent('), 'recents recording');
  assert.ok(main.includes('applyTheme(currentTheme)'), 'theme applied at boot');
  // Design System tokens + light theme + new component classes.
  for (const token of ['--bg:', '--panel:', '--accent:', '--focus:', '--r-lg:',
    '--shadow-md:', '--t-fast:', '--font-mono:']) {
    assert.ok(css.includes(token), `css token ${token}`);
  }
  assert.ok(css.includes('html[data-theme="light"]'), 'light theme override');
  for (const cls of ['.lib54-virtual', '.lib54-card', '.lib54-wave-canvas',
    '.start54-recent', '.start54-template', '.workspace-order-chip',
    '#library-view-toggle', '#start-screen']) {
    assert.ok(css.includes(cls), `css ${cls}`);
  }
  assert.ok(css.includes('.btn-primary'), 'unified primary button');
  assert.ok(css.includes(':focus-visible'), 'visible focus state');
});
