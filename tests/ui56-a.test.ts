// YOUS-PRO Studio 5.6 — Lane A tests: decluttered shell (grouped top
// bar with no lost actions), small dismissible trial banner,
// Simple/Advanced density, larger preview (area model), WCAG contrast
// of the text tokens, and bilingual strings for every new control.
// Pure helpers are imported directly; static checks guard the
// HTML/CSS/main/build-trial wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BANNER_STORAGE_KEY56, CHROME_AFTER56, CHROME_BEFORE56, CHROME_SIMPLE56,
  DENSITY_STORAGE_KEY56, SIMPLE_CAPS56, TOPBAR_ACTIONS55, TOPBAR_MENU56,
  TOPBAR_MODE_COUNT56, TOPBAR_PRIMARY56, capSizes56, compactPresetSizes56,
  contrastRatio56, loadBannerDismissed56, loadDensity56,
  parseBannerDismissed56, parseDensity56, previewArea56,
  relativeLuminance56, saveBannerDismissed56, saveDensity56,
} from '../src/renderer/ui55-shell.js';
import { UI54_STRINGS, t54 } from '../src/renderer/ui54-i18n.js';
import { workspacePreset } from '../src/core/preferences.js';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

function fakeStorage(): {
  store: Map<string, string>;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
} {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { store.set(k, v); },
  };
}

// ------------------------------------------------------------- density
test('density: Simple/Advanced parse, persist, default Advanced', () => {
  assert.equal(parseDensity56('simple'), 'simple');
  assert.equal(parseDensity56('advanced'), 'advanced');
  assert.equal(parseDensity56('junk'), 'advanced');
  assert.equal(parseDensity56(undefined), 'advanced');
  const storage = fakeStorage();
  assert.equal(loadDensity56(storage), 'advanced');
  saveDensity56(storage, 'simple');
  assert.equal(storage.store.get(DENSITY_STORAGE_KEY56), 'simple');
  assert.equal(loadDensity56(storage), 'simple');
  saveDensity56(storage, 'advanced');
  assert.equal(loadDensity56(storage), 'advanced');
  assert.equal(loadDensity56(null), 'advanced');
  // Hostile storage never throws.
  const hostile = { getItem: () => { throw new Error('x'); } };
  assert.equal(loadDensity56(hostile), 'advanced');
});

test('density: toggle is visible, wired, and folds advanced chrome only', () => {
  const html = read('src/renderer/index.html');
  for (const id of ['btn-density-simple56', 'btn-density-advanced56', 'density-bar56']) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  const main = read('src/renderer/main.ts');
  assert.match(main, /loadDensity56\(localStorage\)/);
  assert.match(main, /saveDensity56\(localStorage, next\)/);
  assert.match(main, /setDensity56\('simple'\)/);
  assert.match(main, /setDensity56\('advanced'\)/);
  assert.match(main, /applyLayout56\(preferences\)/);
  // Switching density must not touch the project store.
  const setDensity = main.slice(main.indexOf('function setDensity56'));
  assert.doesNotMatch(setDensity.slice(0, 600), /store\.execute|loadProject/);
  const css = read('src/renderer/styles.css');
  assert.match(css, /body\.simple56 #workspace-bar \{ display: none; \}/);
  assert.match(css, /body\.simple56 \.splitter \{ display: none; \}/);
  assert.match(css, /\.density56 button\[aria-pressed="true"\]/);
  // Simple caps are strictly tighter than the advanced preset caps.
  const editing = compactPresetSizes56('editing',
    workspacePreset('editing')!.layout.sizes);
  assert.ok(SIMPLE_CAPS56.libraryWidth < editing.libraryWidth);
  assert.ok(SIMPLE_CAPS56.inspectorWidth < editing.inspectorWidth);
  assert.ok(SIMPLE_CAPS56.timelineHeight < editing.timelineHeight);
});

// ------------------------------------------------------------- banner
test('banner: dismissal persists; close button is real and wired', () => {
  assert.equal(parseBannerDismissed56('1'), true);
  assert.equal(parseBannerDismissed56('0'), false);
  assert.equal(parseBannerDismissed56(undefined), false);
  const storage = fakeStorage();
  assert.equal(loadBannerDismissed56(storage), false);
  saveBannerDismissed56(storage, true);
  assert.equal(storage.store.get(BANNER_STORAGE_KEY56), '1');
  assert.equal(loadBannerDismissed56(storage), true);

  const html = read('src/renderer/index.html');
  assert.ok(html.includes('id="electron-warning-text"'));
  assert.ok(html.includes('id="btn-electron-warning-close"'));
  // Short, honest limits text (no full-feature promise).
  assert.match(html, /نسخة متصفح تجريبية: التحرير يعمل؛ الحفظ والفتح والاستيراد الكامل وFFmpeg في تطبيق Electron/);

  const main = read('src/renderer/main.ts');
  assert.match(main, /loadBannerDismissed56\(localStorage\)/);
  assert.match(main, /saveBannerDismissed56\(localStorage, true\)/);
  assert.match(main, /ui\.electronWarning\.hidden = true/);

  const css = read('src/renderer/styles.css');
  assert.match(css, /#electron-warning \{[^}]*padding: 4px 12px; font-size: 12\.5px;/);
  assert.match(css, /#electron-warning-text \{[^}]*white-space: nowrap;/);
});

test('banner: trial build respects dismissal and keeps the close button', () => {
  const trial = read('scripts/build-trial.mjs');
  assert.ok(trial.includes(BANNER_STORAGE_KEY56),
    'trial shell must check the same dismissal key');
  assert.match(trial, /banner\.hidden = dismissed/);
  assert.match(trial, /electron-warning-text/);
  assert.match(trial, /dataset\.trial56 = '1'/);
  // The old code overwrote banner.textContent (destroying the close
  // button) and forced the banner visible on every mutation.
  assert.doesNotMatch(trial, /banner\.textContent =/);
  assert.doesNotMatch(trial, /banner\.hidden = false/);
  // Honest trial limits stay in the short text.
  assert.match(trial, /MP4\/FFmpeg وWhisper والبروكسي والتتبع والتثبيت/);
  // Trial CSS no longer re-crowds the shell.
  assert.doesNotMatch(trial, /button \{ min-height: 36px; \}/);
  assert.doesNotMatch(trial, /#electron-warning \{ display: block;/);
});

// ------------------------------------------------------------- top bar
test('top bar: fewer visible actions, no 5.5 action lost', () => {
  const visibleAfter = TOPBAR_PRIMARY56.length + TOPBAR_MODE_COUNT56;
  assert.equal(visibleAfter, 14);
  assert.ok(visibleAfter < 22, 'must be fewer than the 22 visible in 5.5');

  const reachable = new Set([...TOPBAR_PRIMARY56, ...TOPBAR_MENU56]);
  for (const id of TOPBAR_ACTIONS55) {
    assert.ok(reachable.has(id), `5.5 action ${id} is no longer reachable`);
  }
  // No duplicates between primary and menu.
  assert.equal(reachable.size, TOPBAR_PRIMARY56.length + TOPBAR_MENU56.length);

  const html = read('src/renderer/index.html');
  for (const id of [...TOPBAR_PRIMARY56, ...TOPBAR_MENU56]) {
    if (id === 'ui54-lang-btn') continue; // appended by main.ts
    assert.ok(html.includes(`id="${id}"`), `missing #${id} in index.html`);
  }
  const main = read('src/renderer/main.ts');
  assert.match(main, /getElementById\('top-more-menu56'\)/);
  assert.match(main, /initTopMenu56\(moreBtn, moreMenu\)/);
  // Menu semantics: labelled, expandable, items are menuitems.
  assert.match(html, /id="btn-top-more56"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"/);
  assert.match(html, /id="top-more-menu56"[^>]*role="menu"[^>]*hidden/);
  assert.ok((html.match(/role="menuitem"/g) ?? []).length >= 13);
  // Every overflow button keeps its original handler wiring in main.
  for (const id of [
    'btn-save-as', 'btn-color-open', 'btn-audio-open', 'btn-motion-open',
    'btn-captions-open', 'btn-palette-open', 'btn-motion55', 'btn-theme',
    'btn-settings-open', 'btn-start-screen',
  ]) {
    assert.ok(main.includes(`on('${id}'`), `handler for ${id} lost`);
  }
  const css = read('src/renderer/styles.css');
  // The menu must not be clipped by the top bar (5.5 overflow:hidden)
  // and the bar must fit one row at 1280px (measured in Electron).
  assert.match(css, /#topbar \{ overflow: visible; \}/);
  assert.match(css, /@media \(max-width: 1400px\)/);
  // Panel toggles in the menu execute the real panel commands.
  for (const commandId of [
    'panel.toggleLibrary', 'panel.toggleInspector', 'panel.toggleTimeline',
  ]) {
    assert.ok(main.includes(`'${commandId}'`), `missing ${commandId}`);
  }
});

// ------------------------------------------------------------- preview area
test('preview: stage is measurably larger after declutter (both sizes)', () => {
  for (const [w, h] of [[1600, 872], [1280, 720]] as const) {
    const before = previewArea56(w, h, CHROME_BEFORE56);
    const after = previewArea56(w, h, CHROME_AFTER56);
    const simple = previewArea56(w, h, CHROME_SIMPLE56);
    assert.ok(after.stagePct > before.stagePct,
      `${w}x${h}: after ${after.stagePct.toFixed(1)}% <= before ${before.stagePct.toFixed(1)}%`);
    assert.ok(after.stageHeight > before.stageHeight);
    assert.ok(after.stageWidth > before.stageWidth);
    assert.ok(simple.stagePct > after.stagePct,
      `${w}x${h}: simple must enlarge the preview further`);
    assert.ok(simple.stageHeight > after.stageHeight);
  }
  // Concrete model numbers (documented in the Lane A report).
  const b1600 = previewArea56(1600, 872, CHROME_BEFORE56);
  const a1600 = previewArea56(1600, 872, CHROME_AFTER56);
  assert.ok(b1600.stagePct > 14 && b1600.stagePct < 18, `before ${b1600.stagePct}`);
  assert.ok(a1600.stagePct > 22 && a1600.stagePct < 27, `after ${a1600.stagePct}`);
  const b1280 = previewArea56(1280, 720, CHROME_BEFORE56);
  const a1280 = previewArea56(1280, 720, CHROME_AFTER56);
  assert.ok(b1280.stagePct < 8, `before ${b1280.stagePct}`);
  assert.ok(a1280.stagePct > 11, `after ${a1280.stagePct}`);
});

test('compact presets: editing defaults shrink, custom sizes untouched', () => {
  const editing = workspacePreset('editing')!.layout.sizes;
  assert.deepEqual(
    [editing.libraryWidth, editing.inspectorWidth, editing.timelineHeight],
    [290, 300, 330]);
  const compact = compactPresetSizes56('editing', editing);
  assert.deepEqual(
    [compact.libraryWidth, compact.inspectorWidth, compact.timelineHeight],
    [252, 272, 292]);
  // A user's own (custom) sizes are never capped by the preset rule.
  const custom = { libraryWidth: 500, inspectorWidth: 520, timelineHeight: 600, drawerHeight: 700 };
  assert.deepEqual(compactPresetSizes56('custom', custom), custom);
  assert.deepEqual(compactPresetSizes56('user:mine', custom), custom);
  // Capping never grows a smaller size.
  const small = { libraryWidth: 200, inspectorWidth: 210, timelineHeight: 200, drawerHeight: 300 };
  assert.deepEqual(capSizes56(small, SIMPLE_CAPS56), small);
  const main = read('src/renderer/main.ts');
  assert.match(main, /normalizePreferences56\(valid\)/);
});

// ------------------------------------------------------------- contrast
function cssTokens(block: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const m of block.matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
    if (!tokens.has(m[1]!)) tokens.set(m[1]!, m[2]!);
  }
  return tokens;
}

test('contrast: primary/secondary text meets WCAG AA in both themes', () => {
  assert.ok(Math.abs(contrastRatio56('#000000', '#ffffff') - 21) < 0.1);
  assert.ok(Number.isNaN(relativeLuminance56('not-a-color')));
  const css = read('src/renderer/styles.css');
  const rootAt = css.indexOf(':root {');
  const lightAt = css.indexOf('html[data-theme="light"] {', rootAt);
  const darkBlock = css.slice(rootAt, lightAt);
  const lightBlock = css.slice(lightAt, css.indexOf('/* ---- base ---- */', lightAt));
  for (const [name, tokens] of [
    ['dark', cssTokens(darkBlock)],
    ['light', cssTokens(lightBlock)],
  ] as const) {
    for (const fg of ['--text', '--muted', '--muted-2']) {
      for (const bg of ['--panel', '--bg']) {
        const ratio = contrastRatio56(tokens.get(fg)!, tokens.get(bg)!);
        assert.ok(ratio >= 4.5,
          `${name} ${fg} on ${bg} = ${ratio.toFixed(2)} (< 4.5)`);
      }
    }
  }
  // Trial banner text on its background, both themes.
  assert.ok(contrastRatio56('#ffd9a0', '#4a3512') >= 4.5);
  assert.ok(contrastRatio56('#7a4d00', '#fdf0d5') >= 4.5);
});

// ------------------------------------------------------------- panels
test('panels: resize/hide/reorder from 5.5 remain, collapse added', () => {
  const workspace = read('src/renderer/workspace.ts');
  // Drag + keyboard splitters, panel toggles, column reorder, reset.
  assert.match(workspace, /wireSplitter/);
  assert.match(workspace, /ArrowLeft/);
  assert.match(workspace, /panel\.toggleLibrary/);
  assert.match(workspace, /reorderColumns/);
  assert.match(workspace, /workspace\.reset/);
  // 5.6 adds panel-head collapse buttons wired to the same commands.
  const html = read('src/renderer/index.html');
  assert.ok(html.includes('id="btn-library-collapse56"'));
  assert.ok(html.includes('id="btn-inspector-collapse56"'));
  const main = read('src/renderer/main.ts');
  assert.match(main, /on\('btn-library-collapse56'.*panel\.toggleLibrary/);
  assert.match(main, /on\('btn-inspector-collapse56'.*panel\.toggleInspector/);
});

// ------------------------------------------------------------- status + i18n
test('status: busy indicator and error announcement are wired', () => {
  const main = read('src/renderer/main.ts');
  assert.match(main, /classList\.toggle\('busy56'/);
  assert.match(main, /if \(isError\) announce\(msg\)/);
  const css = read('src/renderer/styles.css');
  assert.match(css, /#status\.busy56::before/);
  assert.match(css, /#status\.error \{[^}]*background: var\(--danger-soft\)/);
});

test('i18n: every shell56 key exists in Arabic and English', () => {
  const keys = Object.keys(UI54_STRINGS).filter((k) => k.startsWith('shell56.'));
  assert.ok(keys.length >= 16, `only ${keys.length} shell56 keys`);
  for (const key of keys) {
    assert.ok(t54('ar', key).trim().length > 0, `${key} missing Arabic`);
    assert.ok(t54('en', key).trim().length > 0, `${key} missing English`);
    assert.notEqual(t54('ar', key), key);
    assert.notEqual(t54('en', key), key);
  }
  for (const key of [
    'shell56.simple', 'shell56.advanced', 'shell56.more',
    'shell56.bannerText', 'shell56.bannerClose',
    'shell56.simpleOn', 'shell56.advancedOn',
  ]) {
    assert.ok(keys.includes(key), `missing ${key}`);
  }
  const main = read('src/renderer/main.ts');
  assert.match(main, /syncShell56Labels\(\)/);
  assert.match(main, /t54\(ui54Locale, 'shell56\.more'\)/);
});
