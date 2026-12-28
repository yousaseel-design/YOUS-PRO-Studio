// YOUS-PRO Studio 5.5 — Lane A: shell logic (work modes, UI motion,
// preview fullscreen). Pure helpers are DOM-free for node tests; the DOM
// appliers are thin. Modes map onto the real 5.4 workspace presets, so a
// mode switch is a genuine layout change (panels/drawers/sizes), never a
// cosmetic tab. UI motion respects, in order: the explicit in-app toggle
// (localStorage), the Preferences reduce-motion setting, and the OS
// prefers-reduced-motion media query — any "reduce" signal wins.
import type { IconName55 } from './ui55-icons.js';

export type WorkMode55 = 'editing' | 'color' | 'audio' | 'effects';

export interface WorkModeDef55 {
  id: WorkMode55;
  nameAr: string;
  nameEn: string;
  icon: IconName55;
  /** Existing workspace preset command that realizes this mode. */
  commandId: string;
  /** activeWorkspace value the preset produces. */
  workspaceId: string;
}

export const WORK_MODES55: readonly WorkModeDef55[] = [
  { id: 'editing', nameAr: 'مونتاج', nameEn: 'Editing', icon: 'timeline', commandId: 'workspace.editing', workspaceId: 'editing' },
  { id: 'color', nameAr: 'ألوان', nameEn: 'Color', icon: 'palette', commandId: 'workspace.color', workspaceId: 'color' },
  { id: 'audio', nameAr: 'صوت', nameEn: 'Audio', icon: 'volume', commandId: 'workspace.audio', workspaceId: 'audio' },
  { id: 'effects', nameAr: 'مؤثرات', nameEn: 'Effects', icon: 'wand', commandId: 'workspace.motion', workspaceId: 'motion' },
];

export function workMode55(id: WorkMode55): WorkModeDef55 {
  return WORK_MODES55.find((m) => m.id === id) ?? WORK_MODES55[0]!;
}

/** Which mode (if any) an activeWorkspace value corresponds to. Custom and
 * user layouts return null — the mode bar then shows no forced selection. */
export function modeForWorkspace55(activeWorkspace: string): WorkMode55 | null {
  return WORK_MODES55.find((m) => m.workspaceId === activeWorkspace)?.id ?? null;
}

// ------------------------------------------------------------- UI motion
export const MOTION_STORAGE_KEY55 = 'yous-motion55-v1';
/** 'on' = animations allowed by the user toggle; 'off' = user disabled. */
export type MotionPref55 = 'on' | 'off';

export function parseMotionPref55(value: unknown): MotionPref55 {
  return value === 'off' ? 'off' : 'on';
}

export function loadMotionPref55(
  storage: Pick<Storage, 'getItem'> | null,
): MotionPref55 {
  try { return parseMotionPref55(storage?.getItem(MOTION_STORAGE_KEY55)); }
  catch { return 'on'; }
}

export function saveMotionPref55(
  storage: Pick<Storage, 'setItem'> | null, pref: MotionPref55,
): void {
  try { storage?.setItem(MOTION_STORAGE_KEY55, pref); } catch { /* ignore */ }
}

/**
 * Effective animation state. The user toggle can only turn motion OFF;
 * the OS preference and the Preferences reduce-motion setting also force
 * it off, so no single switch can re-enable motion against accessibility.
 */
export function motionEnabled55(
  pref: MotionPref55,
  osPrefersReduced: boolean,
  preferencesReduceMotion: boolean,
): boolean {
  return pref === 'on' && !osPrefersReduced && !preferencesReduceMotion;
}

export function osPrefersReducedMotion55(): boolean {
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

/** Reflect the effective state: body.no-motion55 + html[data-motion]. */
export function applyMotion55(enabled: boolean): void {
  document.body.classList.toggle('no-motion55', !enabled);
  document.documentElement.dataset.motion = enabled ? 'on' : 'off';
}

// ------------------------------------------------------------- fullscreen
export interface FullscreenDoc55 {
  fullscreenElement: Element | null;
  exitFullscreen?: () => Promise<void>;
}

export interface FullscreenTarget55 {
  requestFullscreen?: (options?: FullscreenOptions) => Promise<void>;
}

export function isFullscreen55(doc: FullscreenDoc55 = document): boolean {
  return doc.fullscreenElement !== null && doc.fullscreenElement !== undefined;
}

export type FullscreenResult55 = 'entered' | 'exited' | 'unsupported';

/**
 * Toggle real fullscreen on the preview stage. Returns what happened so
 * the caller can report honestly instead of pretending it worked.
 */
export async function togglePreviewFullscreen55(
  target: FullscreenTarget55,
  doc: FullscreenDoc55 = document,
): Promise<FullscreenResult55> {
  if (isFullscreen55(doc)) {
    if (typeof doc.exitFullscreen !== 'function') return 'unsupported';
    await doc.exitFullscreen();
    return 'exited';
  }
  if (typeof target.requestFullscreen !== 'function') return 'unsupported';
  await target.requestFullscreen();
  return 'entered';
}

// =====================================================================
// 5.6 Lane A — Final UX Refinement: decluttered shell.
// Pure helpers (density, banner dismissal, compact preset sizes,
// preview-area model, contrast) are DOM-free for node tests; the DOM
// appliers (top "More" menu, density class) are thin. No 5.5 function
// is removed: overflow top-bar actions move into a real menu that
// contains the very same buttons (same ids, same handlers).
// =====================================================================

// ------------------------------------------------- Simple / Advanced
/** Workspace density: 'simple' folds advanced chrome away (workspace
 * bar, splitters, secondary timeline/preview tools) and enlarges the
 * preview; 'advanced' restores everything. Project state is never
 * touched — this only changes chrome. Persisted like theme/motion. */
export type WorkspaceDensity56 = 'simple' | 'advanced';
export const DENSITY_STORAGE_KEY56 = 'yous-workspace-density56-v1';

export function parseDensity56(value: unknown): WorkspaceDensity56 {
  return value === 'simple' ? 'simple' : 'advanced';
}

export function loadDensity56(
  storage: Pick<Storage, 'getItem'> | null,
): WorkspaceDensity56 {
  try { return parseDensity56(storage?.getItem(DENSITY_STORAGE_KEY56)); }
  catch { return 'advanced'; }
}

export function saveDensity56(
  storage: Pick<Storage, 'setItem'> | null, density: WorkspaceDensity56,
): void {
  try { storage?.setItem(DENSITY_STORAGE_KEY56, density); } catch { /* ignore */ }
}

/** Reflect density on <body> + <html data-density> for CSS. */
export function applyDensity56(density: WorkspaceDensity56): void {
  document.body.classList.toggle('simple56', density === 'simple');
  document.body.classList.toggle('advanced56', density === 'advanced');
  document.documentElement.dataset.density = density;
}

// ------------------------------------------------- trial banner
/** The orange browser-trial banner (#electron-warning). Dismissal is
 * remembered locally so it never crowds the preview twice. */
export const BANNER_STORAGE_KEY56 = 'yous-trial-banner-dismissed56-v1';

export function parseBannerDismissed56(value: unknown): boolean {
  return value === '1' || value === 'true';
}

export function loadBannerDismissed56(
  storage: Pick<Storage, 'getItem'> | null,
): boolean {
  try { return parseBannerDismissed56(storage?.getItem(BANNER_STORAGE_KEY56)); }
  catch { return false; }
}

export function saveBannerDismissed56(
  storage: Pick<Storage, 'setItem'> | null, dismissed: boolean,
): void {
  try { storage?.setItem(BANNER_STORAGE_KEY56, dismissed ? '1' : '0'); }
  catch { /* ignore */ }
}

// ------------------------------------------------- top-bar grouping
/** Buttons that stay visible in the decluttered top bar (14, was 22).
 * Mode buttons are rendered into #mode-bar by renderModeBar55. */
export const TOPBAR_PRIMARY56: readonly string[] = [
  'btn-new', 'btn-open', 'btn-save', 'btn-import',
  'btn-export-open', 'btn-undo', 'btn-redo',
  'btn-density-simple56', 'btn-density-advanced56', 'btn-top-more56',
];
/** Work-mode buttons rendered dynamically (editing/color/audio/effects). */
export const TOPBAR_MODE_COUNT56 = WORK_MODES55.length;
/** Overflow actions: the original 5.5 buttons, moved into the real
 * "More" menu (same ids/handlers) plus panel toggles and the language
 * button that main.ts appends. Nothing is dropped. */
export const TOPBAR_MENU56: readonly string[] = [
  'btn-save-as',
  'btn-color-open', 'btn-audio-open', 'btn-motion-open', 'btn-captions-open',
  'btn-palette-open', 'btn-motion55', 'btn-theme', 'btn-settings-open',
  'btn-start-screen',
  'btn-panel-library56', 'btn-panel-inspector56', 'btn-panel-timeline56',
  'ui54-lang-btn',
];
/** Every top-bar action that existed in 5.5 (22 visible buttons). */
export const TOPBAR_ACTIONS55: readonly string[] = [
  'btn-new', 'btn-open', 'btn-save', 'btn-save-as', 'btn-import',
  'btn-color-open', 'btn-audio-open', 'btn-motion-open', 'btn-captions-open',
  'btn-export-open', 'btn-undo', 'btn-redo', 'btn-palette-open',
  'btn-motion55', 'btn-theme', 'btn-settings-open', 'btn-start-screen',
  'ui54-lang-btn',
];

// ------------------------------------------------- compact preset sizes
export interface LayoutSizes56 {
  libraryWidth: number;
  inspectorWidth: number;
  timelineHeight: number;
  drawerHeight: number;
}

/** Caps applied to built-in workspace presets in 5.6 so the preview
 * starts larger. Custom/user layouts are never capped, and dragging a
 * splitter (which marks the layout custom) restores full control. */
export const PRESET_CAPS56: Record<string, LayoutSizes56> = {
  editing: { libraryWidth: 252, inspectorWidth: 272, timelineHeight: 292, drawerHeight: 400 },
  color: { libraryWidth: 252, inspectorWidth: 288, timelineHeight: 272, drawerHeight: 400 },
  audio: { libraryWidth: 252, inspectorWidth: 288, timelineHeight: 272, drawerHeight: 400 },
  motion: { libraryWidth: 240, inspectorWidth: 288, timelineHeight: 272, drawerHeight: 400 },
  captions: { libraryWidth: 252, inspectorWidth: 288, timelineHeight: 272, drawerHeight: 400 },
};

/** Simple-density caps (visual overlay only; stored sizes survive). */
export const SIMPLE_CAPS56: LayoutSizes56 = {
  libraryWidth: 232, inspectorWidth: 248, timelineHeight: 252, drawerHeight: 360,
};

export function capSizes56(
  sizes: LayoutSizes56, caps: LayoutSizes56,
): LayoutSizes56 {
  return {
    libraryWidth: Math.min(sizes.libraryWidth, caps.libraryWidth),
    inspectorWidth: Math.min(sizes.inspectorWidth, caps.inspectorWidth),
    timelineHeight: Math.min(sizes.timelineHeight, caps.timelineHeight),
    drawerHeight: Math.min(sizes.drawerHeight, caps.drawerHeight),
  };
}

/** Compact a built-in preset's sizes; unknown/custom ids pass through. */
export function compactPresetSizes56(
  presetId: string, sizes: LayoutSizes56,
): LayoutSizes56 {
  const caps = PRESET_CAPS56[presetId];
  return caps ? capSizes56(sizes, caps) : { ...sizes };
}

// ------------------------------------------------- preview-area model
/** Chrome metrics (px) for the default editing layout, measured from
 * the 5.5 DOM/CSS (Electron, no trial banner, drawers closed) and the
 * 5.6 CSS. Used by tests to prove the preview really grew. */
export interface ChromeMetrics56 {
  topbar: number;
  workspaceBar: number;
  workspacePadY: number;
  workspacePadX: number;
  library: number;
  inspector: number;
  splittersX: number;
  timeline: number;
  splitterH: number;
  timelineMarginBottom: number;
  /** Panel head + stage margins + preview tools + transport. */
  previewChromeY: number;
  stageMarginX: number;
}

export const CHROME_BEFORE56: ChromeMetrics56 = {
  topbar: 51, workspaceBar: 49, workspacePadY: 14, workspacePadX: 20,
  library: 290, inspector: 300, splittersX: 16, timeline: 330,
  splitterH: 8, timelineMarginBottom: 10, previewChromeY: 190,
  stageMarginX: 24,
};

export const CHROME_AFTER56: ChromeMetrics56 = {
  topbar: 51, workspaceBar: 32, workspacePadY: 10, workspacePadX: 16,
  library: 252, inspector: 272, splittersX: 16, timeline: 292,
  splitterH: 8, timelineMarginBottom: 8, previewChromeY: 140,
  stageMarginX: 12,
};

export const CHROME_SIMPLE56: ChromeMetrics56 = {
  ...CHROME_AFTER56,
  workspaceBar: 0, library: 232, inspector: 248, timeline: 252,
};

export interface PreviewArea56 {
  panelWidth: number;
  panelHeight: number;
  stageWidth: number;
  stageHeight: number;
  /** Stage area as a percentage of the whole window. */
  stagePct: number;
  panelPct: number;
}

export function previewArea56(
  windowWidth: number, windowHeight: number, m: ChromeMetrics56,
): PreviewArea56 {
  const panelWidth = Math.max(0, windowWidth - m.workspacePadX
    - m.library - m.inspector - m.splittersX);
  const panelHeight = Math.max(0, windowHeight - m.topbar - m.workspaceBar
    - m.workspacePadY - m.timeline - m.splitterH - m.timelineMarginBottom);
  const stageWidth = Math.max(0, panelWidth - m.stageMarginX);
  const stageHeight = Math.max(0, panelHeight - m.previewChromeY);
  const windowArea = windowWidth * windowHeight;
  return {
    panelWidth, panelHeight, stageWidth, stageHeight,
    stagePct: windowArea ? (100 * stageWidth * stageHeight) / windowArea : 0,
    panelPct: windowArea ? (100 * panelWidth * panelHeight) / windowArea : 0,
  };
}

// ------------------------------------------------- contrast (WCAG)
function channelLuminance56(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Relative luminance of a #rgb/#rrggbb color (NaN if unparsable). */
export function relativeLuminance56(hex: string): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return Number.NaN;
  let h = m[1]!;
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channelLuminance56(r)
    + 0.7152 * channelLuminance56(g)
    + 0.0722 * channelLuminance56(b);
}

/** WCAG contrast ratio between two hex colors (1..21). */
export function contrastRatio56(fg: string, bg: string): number {
  const a = relativeLuminance56(fg);
  const b = relativeLuminance56(bg);
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.NaN;
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  return (hi + 0.05) / (lo + 0.05);
}

// ------------------------------------------------- "More" menu (DOM)
export interface TopMenu56 {
  open(): void;
  close(restoreFocus?: boolean): void;
  readonly isOpen: boolean;
}

/**
 * Wire the real overflow menu: toggle button + menu containing the
 * original action buttons. Closes on item activation, outside press
 * and Escape; ArrowUp/Down move between items. Idempotent per pair
 * via a dataset flag so re-init never double-wires.
 */
export function initTopMenu56(
  button: HTMLButtonElement, menu: HTMLElement,
): TopMenu56 {
  const items = (): HTMLButtonElement[] =>
    [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  const api: TopMenu56 = {
    get isOpen() { return !menu.hidden; },
    open() {
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
    },
    close(restoreFocus = false) {
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (restoreFocus) button.focus();
    },
  };
  if (button.dataset.menu56Wired === '1') return api;
  button.dataset.menu56Wired = '1';
  button.addEventListener('click', (ev) => {
    if (api.isOpen) { api.close(); return; }
    api.open();
    // Keyboard activation (detail 0) lands focus on the first item.
    if (ev.detail === 0) items()[0]?.focus();
  });
  menu.addEventListener('click', (ev) => {
    if ((ev.target as HTMLElement).closest('button')) api.close();
  });
  menu.addEventListener('keydown', (ev) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === 'Escape') { ev.preventDefault(); api.close(true); }
    else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const next = ev.key === 'ArrowDown'
        ? list[(index + 1) % list.length]
        : list[(index - 1 + list.length) % list.length];
      next?.focus();
    } else if (ev.key === 'Home') { ev.preventDefault(); list[0]?.focus(); }
    else if (ev.key === 'End') {
      ev.preventDefault(); list[list.length - 1]?.focus();
    }
  });
  document.addEventListener('pointerdown', (ev) => {
    if (api.isOpen && !menu.contains(ev.target as Node)
      && !button.contains(ev.target as Node)) api.close();
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && api.isOpen) api.close(true);
  });
  return api;
}
