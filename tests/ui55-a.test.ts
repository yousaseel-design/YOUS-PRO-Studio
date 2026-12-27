// YOUS-PRO Studio 5.5 — Lane A tests: original SVG identity (logo + icon
// set), no emoji/symbol glyphs in Lane A files, work modes over real
// workspace presets, preview fullscreen, layout reset path, UI-motion
// gating (toggle + Preferences + OS), and dark/light premium themes.
// Pure helpers are imported directly; static checks guard HTML/CSS/main
// wiring so a renamed id or dropped class fails loudly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ICON_NAMES55, ICON_PATHS55, iconSvg55, isIconName55, logoSvg55,
} from '../src/renderer/ui55-icons.js';
import {
  MOTION_STORAGE_KEY55, WORK_MODES55, isFullscreen55, loadMotionPref55,
  modeForWorkspace55, motionEnabled55, parseMotionPref55, saveMotionPref55,
  togglePreviewFullscreen55, workMode55,
} from '../src/renderer/ui55-shell.js';
import { workspacePreset } from '../src/core/preferences.js';

const ROOT = process.cwd();
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8');

const LANE_A_FILES = [
  'src/renderer/styles.css',
  'src/renderer/index.html',
  'src/renderer/ui54-start.ts',
  'src/renderer/workspace.ts',
  'src/renderer/main.ts',
  'src/renderer/ui55-icons.ts',
  'src/renderer/ui55-shell.ts',
];

// ------------------------------------------------------------- identity
test('logo: original SVG mark with gradient, play head and perforations', () => {
  const logo = logoSvg55(92, 'start');
  assert.match(logo, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" class="logo55" width="92" height="92"/);
  assert.match(logo, /linearGradient id="ypg-start"/);
  assert.match(logo, /#7c5cff/);
  assert.match(logo, /#00c2a8/);
  assert.match(logo, /aria-label="YOUS-PRO Studio"/);
  // Unique gradient ids per instance; hostile uid is sanitized.
  assert.match(logoSvg55(34, 'brand'), /ypg-brand/);
  assert.doesNotMatch(logoSvg55(34, '"><script>'), /<script>/);
  // Size is clamped, never interpolated raw.
  assert.match(logoSvg55(99999), /width="240"/);
});

test('icons: unified set covers the shell, all paths are real SVG', () => {
  assert.ok(ICON_NAMES55.length >= 48, `only ${ICON_NAMES55.length} icons`);
  for (const needed of [
    'plus', 'folderOpen', 'save', 'import', 'export', 'palette', 'sliders',
    'film', 'captions', 'command', 'settings', 'moon', 'sun', 'home',
    'undo', 'redo', 'play', 'pause', 'loop', 'magnet', 'scissors',
    'fullscreen', 'fullscreenExit', 'activity', 'trash', 'lock', 'eye',
    'keyframe', 'globe', 'keyboard', 'sparkles', 'timeline', 'wand',
  ] as const) {
    assert.ok(isIconName55(needed), `missing icon ${needed}`);
  }
  for (const name of ICON_NAMES55) {
    assert.match(ICON_PATHS55[name], /<(path|circle|rect)/, name);
    const svg = iconSvg55(name, 16);
    assert.match(svg, /viewBox="0 0 24 24"/);
    assert.match(svg, /stroke="currentColor"/);
    assert.match(svg, /aria-hidden="true"/);
  }
  assert.equal(isIconName55('not-an-icon'), false);
  assert.equal(isIconName55(undefined), false);
});

test('no emoji or symbol glyphs remain in Lane A files', () => {
  const glyphs = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2190}-\u{21FF}]/u;
  for (const file of LANE_A_FILES) {
    const hit = read(file).match(glyphs);
    assert.equal(hit, null, `${file} still contains glyph ${hit?.[0]}`);
  }
});

test('index.html: every data-icon names a real icon; shell ids exist', () => {
  const html = read('src/renderer/index.html');
  const icons = [...html.matchAll(/data-icon="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(icons.length >= 30, `only ${icons.length} icon buttons`);
  for (const icon of icons) assert.ok(isIconName55(icon), `unknown data-icon ${icon}`);
  for (const id of [
    'brand-logo', 'mode-bar', 'btn-fullscreen55', 'btn-motion55',
    'start-logo', 'start-screen', 'btn-start-new', 'btn-start-open',
    'btn-start-enter', 'start-search', 'recent-list', 'start-templates',
    'start-recovery', 'start-info-body', 'preview-stage', 'workspace-bar',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id}`);
  }
  assert.match(html, /YOUS-PRO Studio 6\.0/);
});

// ------------------------------------------------------------- work modes
test('work modes: four modes map onto real workspace presets', () => {
  assert.deepEqual(WORK_MODES55.map((m) => m.id),
    ['editing', 'color', 'audio', 'effects']);
  assert.deepEqual(WORK_MODES55.map((m) => m.nameAr),
    ['مونتاج', 'ألوان', 'صوت', 'مؤثرات']);
  for (const mode of WORK_MODES55) {
    assert.ok(workspacePreset(mode.workspaceId),
      `${mode.id} -> missing preset ${mode.workspaceId}`);
    assert.equal(mode.commandId, `workspace.${mode.workspaceId}`);
    assert.ok(isIconName55(mode.icon));
    assert.equal(workMode55(mode.id), mode);
  }
  assert.equal(modeForWorkspace55('editing'), 'editing');
  assert.equal(modeForWorkspace55('motion'), 'effects');
  assert.equal(modeForWorkspace55('captions'), null);
  assert.equal(modeForWorkspace55('custom'), null);
  assert.equal(modeForWorkspace55('user:mine'), null);
});

test('layout reset + mode bar are wired in main/workspace', () => {
  const main = read('src/renderer/main.ts');
  assert.match(main, /renderModeBar55\(\)/);
  assert.match(main, /executeCommand\(mode\.commandId\)/);
  assert.match(main, /'workspace\.reset': \(\) => updatePreferences\(\s*resetWorkspaceLayout/);
  const workspace = read('src/renderer/workspace.ts');
  assert.match(workspace, /إعادة التخطيط الافتراضي/);
  assert.match(workspace, /host\.executeCommand\('workspace\.reset'\)/);
  // Splitters (drag resize) and panel toggles survive the redesign.
  assert.match(workspace, /splitter-grip55/);
  assert.match(workspace, /panel\.toggleLibrary/);
  assert.match(workspace, /panel\.toggleInspector/);
  assert.match(workspace, /panel\.toggleTimeline/);
});

// ------------------------------------------------------------- fullscreen
test('fullscreen: enters, exits, and reports unsupported honestly', async () => {
  let requested = 0;
  let exited = 0;
  const doc = {
    fullscreenElement: null as Element | null,
    exitFullscreen: async () => { exited++; doc.fullscreenElement = null; },
  };
  const target = {
    requestFullscreen: async () => {
      requested++;
      doc.fullscreenElement = target as unknown as Element;
    },
  };
  assert.equal(isFullscreen55(doc), false);
  assert.equal(await togglePreviewFullscreen55(target, doc), 'entered');
  assert.equal(requested, 1);
  assert.equal(isFullscreen55(doc), true);
  assert.equal(await togglePreviewFullscreen55(target, doc), 'exited');
  assert.equal(exited, 1);
  assert.equal(await togglePreviewFullscreen55({}, doc), 'unsupported');
  const main = read('src/renderer/main.ts');
  assert.match(main, /togglePreviewFullscreen55\(ui\.previewStage\)/);
  assert.match(main, /on\('btn-fullscreen55'/);
  assert.match(main, /fullscreenchange/);
});

// ------------------------------------------------------------- UI motion
test('motion: toggle persists; OS/Preferences reduce always wins', () => {
  assert.equal(parseMotionPref55('off'), 'off');
  assert.equal(parseMotionPref55('on'), 'on');
  assert.equal(parseMotionPref55('junk'), 'on');
  assert.equal(parseMotionPref55(undefined), 'on');
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  assert.equal(loadMotionPref55(storage), 'on');
  saveMotionPref55(storage, 'off');
  assert.equal(store.get(MOTION_STORAGE_KEY55), 'off');
  assert.equal(loadMotionPref55(storage), 'off');
  assert.equal(motionEnabled55('on', false, false), true);
  assert.equal(motionEnabled55('off', false, false), false);
  assert.equal(motionEnabled55('on', true, false), false);
  assert.equal(motionEnabled55('on', false, true), false);
  const css = read('src/renderer/styles.css');
  assert.match(css, /body\.no-motion55 \*/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /body\.reduce-motion \*/);
  const main = read('src/renderer/main.ts');
  assert.match(main, /on\('btn-motion55'/);
  assert.match(main, /osPrefersReducedMotion55\(\)/);
});

// ------------------------------------------------------------- themes + CSS contract
test('themes: premium dark default and light override both complete', () => {
  const css = read('src/renderer/styles.css');
  for (const token of [
    '--bg', '--panel', '--border', '--text', '--muted', '--accent',
    '--violet', '--teal', '--brand-grad', '--glass', '--glow',
  ]) {
    const occurrences = css.split(`${token}:`).length - 1;
    assert.ok(occurrences >= 2, `${token} defined ${occurrences}x (need dark+light)`);
  }
  assert.match(css, /html\[data-theme="light"\]/);
  const workspace = read('src/renderer/workspace.ts');
  assert.match(workspace, /setIconLabel55\(btn, theme === 'light' \? 'sun' : 'moon'/);
});

test('CSS contract: shared classes for lanes B/C are defined', () => {
  const css = read('src/renderer/styles.css');
  for (const cls of [
    '.card55', '.thumb55', '.thumb55-anim', '.badge55', '.chip55',
    '.section55', '.section55-head', '.section55-body', '.section55-chev',
    '.field55', '.slider55', '.empty55', '.menu55', '.menu55-item',
    '.menu55-sep', '.palette55-dialog', '.onboard55', '.drawer55',
    '.scope55', '.meter55', '.btn55', '.icon55', '.mode-bar55',
    '.start55-hero', '.start55-card', '#preview-stage:fullscreen',
    '[data-tooltip]::after', '.timeline55-clip',
  ]) {
    assert.ok(css.includes(cls), `missing CSS class ${cls}`);
  }
  // RTL stays RTL; the timeline is never flipped by the 5.5 layer.
  assert.doesNotMatch(css, /#timeline-(scroll|canvas|inner)[^{]*\{[^}]*direction:\s*rtl/);
});

test('start screen: hero, big cards, template canvas previews', () => {
  const start = read('src/renderer/ui54-start.ts');
  assert.match(start, /templatePreview55/);
  assert.match(start, /start55-card/);
  assert.match(start, /emptyNote55/);
  const main = read('src/renderer/main.ts');
  assert.match(main, /logoImg55\(92, 'start'\)/);
  assert.match(main, /logoImg55\(34, 'brand'\)/);
  assert.match(main, /decorateIcons55\(document\)/);
});
