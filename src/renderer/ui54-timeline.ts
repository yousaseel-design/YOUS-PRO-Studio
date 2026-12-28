// YOUS-PRO Studio 5.4 (Path C) — visual timeline helpers.
//
// Pure module: no DOM, no imports at runtime (type-only import of the
// core model). All functions are unit-testable in Node.
//
// Design rules enforced here:
//  * Visual clip order is ALWAYS ascending startFrame, in every locale.
//    RTL flips the chrome (panels, text), never the time axis.
//  * Track/clip colours are keyed by kind, so a video clip is blue and an
//    audio clip is green whether the UI is Arabic or English.
//  * The context menu only lists commands that exist in the real registry
//    (core/commands.ts); the renderer executes them, it never re-implements
//    their behaviour.
import type { Clip, TrackKind } from '../core/model.js';

/** Track-header / timeline gutter colour per track kind. */
export const TRACK_COLORS54: Record<TrackKind, string> = {
  video: '#2f6fd0',
  audio: '#2e9e62',
  adjustment: '#d07f2f',
  caption: '#1f9e9a',
};

export function trackColor54(kind: TrackKind): string {
  return TRACK_COLORS54[kind];
}

/** Clip fill colour per clip kind (media clips resolve via their asset). */
export const CLIP_KIND_COLORS54: Record<string, string> = {
  video: '#2f6fd0',
  image: '#7a4fd0',
  audio: '#2e9e62',
  adjustment: '#d07f2f',
  caption: '#1f9e9a',
  sequence: '#4a55c9',
  text: '#c2185b',
  shape: '#00838f',
  background: '#5d4037',
  motion: '#7c3aed',
  vfx: '#db2777',
  vector: '#0e7490',
  particles: '#b45309',
};

export function clipColor54(kind: string, assetKind?: string): string {
  if (kind !== 'media') return CLIP_KIND_COLORS54[kind] ?? '#2f6fd0';
  return CLIP_KIND_COLORS54[assetKind ?? 'video'] ?? '#2f6fd0';
}

/** Timeline direction is LTR in every locale: time flows left → right. */
export function timelineDirection54(): 'ltr' {
  return 'ltr';
}

export const ZOOM_MIN_PPF54 = 0.02;
export const ZOOM_MAX_PPF54 = 40;
export const ZOOM_BASE_PPF54 = 3;

/**
 * Apply a zoom factor to pixels-per-frame, clamped to the same bounds the
 * core zoom uses (clampPpf: 0.02..40). Returns the new scale — the caller
 * still owns viewStartFrame anchoring (core zoomAround).
 */
export function applyZoom54(ppf: number, factor: number): number {
  const next = ppf * factor;
  if (!Number.isFinite(next) || next <= 0) return ppf;
  return Math.min(ZOOM_MAX_PPF54, Math.max(ZOOM_MIN_PPF54, next));
}

/** Zoom level as a percentage of the default scale (3 px/frame = 100%). */
export function zoomPercent54(ppf: number): number {
  return Math.max(1, Math.round((ppf / ZOOM_BASE_PPF54) * 100));
}

export interface VisualClipLike {
  id: string;
  startFrame: number;
}

/**
 * Clips in visual (left → right) order: ascending startFrame, ties broken
 * by id for determinism. The `locale` parameter exists only to prove the
 * invariant: the result must not depend on it.
 */
export function visualClipOrder54<T extends VisualClipLike>(
  clips: readonly T[], _locale: 'ar' | 'en',
): T[] {
  return [...clips].sort((a, b) => {
    if (a.startFrame !== b.startFrame) return a.startFrame - b.startFrame;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** True when the clips are already in ascending visual order. */
export function isVisualOrder54<T extends VisualClipLike>(
  clips: readonly T[],
): boolean {
  for (let i = 1; i < clips.length; i++) {
    if (clips[i]!.startFrame < clips[i - 1]!.startFrame) return false;
  }
  return true;
}

// ------------------------------------------------------------ context menu
export interface ContextMenuItem54 {
  /** Stable id (menu-*) for tests and telemetry. */
  id: string;
  /** Real command id in core/commands.ts — executed, never faked. */
  commandId: string;
  /** i18n key in UI54_STRINGS for the label. */
  labelKey: string;
  disabled: boolean;
  danger?: boolean;
}

export interface ContextMenuState54 {
  hasSelection: boolean;
  selectionCount: number;
  /** True when something was copied in this session (paste target). */
  canPaste: boolean;
}

/**
 * The clip context menu, as data. Every entry maps to a real command
 * handler in the renderer; entries that need a selection are disabled
 * (not hidden) when there is none, so the menu stays predictable.
 */
export function contextMenuItems54(state: ContextMenuState54): ContextMenuItem54[] {
  const sel = state.hasSelection;
  return [
    { id: 'menu-split', commandId: 'edit.split', labelKey: 'menu.cut', disabled: false },
    { id: 'menu-copy', commandId: 'edit.copy', labelKey: 'menu.copy', disabled: !sel },
    { id: 'menu-paste', commandId: 'edit.paste', labelKey: 'menu.paste', disabled: !state.canPaste },
    { id: 'menu-duplicate', commandId: 'edit.duplicate', labelKey: 'menu.duplicate', disabled: !sel },
    { id: 'menu-delete', commandId: 'edit.delete', labelKey: 'menu.delete', disabled: !sel, danger: true },
    { id: 'menu-ripple-delete', commandId: 'edit.rippleDelete', labelKey: 'menu.rippleDelete', disabled: !sel, danger: true },
    { id: 'menu-toggle-enabled', commandId: 'clip.toggleEnabled', labelKey: 'menu.toggleEnabled', disabled: !sel },
    { id: 'menu-toggle-frozen', commandId: 'clip.toggleFrozen', labelKey: 'menu.toggleFrozen', disabled: !sel },
    { id: 'menu-fade-in', commandId: 'clip.fadeInQuick', labelKey: 'menu.fadeIn', disabled: !sel },
    { id: 'menu-fade-out', commandId: 'clip.fadeOutQuick', labelKey: 'menu.fadeOut', disabled: !sel },
    { id: 'menu-compound', commandId: 'clip.compound', labelKey: 'menu.compound', disabled: !sel },
    { id: 'menu-marker', commandId: 'edit.marker', labelKey: 'menu.marker', disabled: false },
    { id: 'menu-set-in', commandId: 'edit.setIn', labelKey: 'menu.setIn', disabled: false },
    { id: 'menu-set-out', commandId: 'edit.setOut', labelKey: 'menu.setOut', disabled: false },
  ];
}

// ------------------------------------------------------------ empty states
export type EmptyPanel54 = 'library' | 'timeline' | 'inspector' | 'preview' | 'export';

export interface EmptyState54 {
  titleKey: string;
  bodyKey: string;
  /** i18n key of the primary action, or null when the panel has none. */
  actionKey: string | null;
}

export function emptyState54(panel: EmptyPanel54): EmptyState54 {
  switch (panel) {
    case 'timeline':
      return { titleKey: 'empty.timeline.title', bodyKey: 'empty.timeline.body', actionKey: 'empty.timeline.import' };
    case 'library':
      return { titleKey: 'empty.library.title', bodyKey: 'empty.library.body', actionKey: 'empty.timeline.import' };
    case 'inspector':
      return { titleKey: 'empty.inspector.title', bodyKey: 'empty.inspector.body', actionKey: null };
    case 'preview':
      return { titleKey: 'empty.preview.title', bodyKey: 'empty.preview.body', actionKey: null };
    case 'export':
      return { titleKey: 'empty.export.title', bodyKey: 'empty.export.body', actionKey: null };
    default:
      return { titleKey: 'empty.timeline.title', bodyKey: 'empty.timeline.body', actionKey: null };
  }
}

// ------------------------------------------------------------ accessibility
export interface AccessibleProbe54 {
  text?: string;
  title?: string;
  ariaLabel?: string;
}

/** Accessible name of a button-like probe, or null when it has none. */
export function accessibleName54(probe: AccessibleProbe54): string | null {
  const label = (probe.ariaLabel ?? '').trim()
    || (probe.title ?? '').trim()
    || (probe.text ?? '').trim();
  return label ? label : null;
}

/**
 * Audit a list of button probes: returns the total and the indices of
 * buttons with no accessible name. The renderer runs this at startup and
 * repairs every miss by copying `title` (or visible text) into aria-label.
 */
export function auditAccessibleNames54(
  buttons: readonly AccessibleProbe54[],
): { total: number; missing: number[] } {
  const missing: number[] = [];
  buttons.forEach((b, i) => {
    if (accessibleName54(b) === null) missing.push(i);
  });
  return { total: buttons.length, missing };
}

/** Clip label shown inside a timeline clip (text/caption clips show text). */
export function clipLabel54(clip: Pick<Clip, 'kind' | 'name' | 'text'>): string {
  if ((clip.kind === 'caption' || clip.kind === 'text') && clip.text) return clip.text;
  return clip.name;
}

// ============================================================ 5.5 premium
// Pure visual helpers for the 5.5 timeline. Lane A (main.ts canvas +
// styles.css) consumes these; nothing here touches core/timeline or the
// editing engine. Class names Lane A should style are documented in the
// Lane C report (ui55-*); colours/gradients below are data, not CSS.

// ------------------------------------------------------------ colour system
/** Premium 5.5 track colours: deeper, harmonious, distinct per kind. */
export const TRACK_COLORS55: Record<TrackKind, string> = {
  video: '#3b82f6',
  audio: '#22b573',
  adjustment: '#f59e0b',
  caption: '#14b8a6',
};

export function trackColor55(kind: TrackKind): string {
  return TRACK_COLORS55[kind];
}

export const CLIP_KIND_COLORS55: Record<string, string> = {
  video: '#3b82f6',
  image: '#8b5cf6',
  audio: '#22b573',
  adjustment: '#f59e0b',
  caption: '#14b8a6',
  sequence: '#6366f1',
  text: '#ec4899',
  shape: '#06b6d4',
  background: '#78716c',
  motion: '#a855f7',
  vfx: '#f43f5e',
  vector: '#0ea5e9',
  particles: '#f97316',
};

export function clipColor55(kind: string, assetKind?: string): string {
  if (kind !== 'media') return CLIP_KIND_COLORS55[kind] ?? '#3b82f6';
  return CLIP_KIND_COLORS55[assetKind ?? 'video'] ?? '#3b82f6';
}

function parseHex55(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex55(r: number, g: number, b: number): string {
  const c = (v: number) => Math.min(255, Math.max(0, Math.round(v)))
    .toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Lighten (amount>0) or darken (amount<0) a #rrggbb colour, amount -1..1. */
export function shadeHex55(hex: string, amount: number): string {
  const rgb = parseHex55(hex);
  if (!rgb) return hex;
  const t = Math.min(1, Math.max(-1, amount));
  const mix = (v: number) => t >= 0 ? v + (255 - v) * t : v * (1 + t);
  return toHex55(mix(rgb[0]), mix(rgb[1]), mix(rgb[2]));
}

export interface ClipGradient55 {
  top: string;
  bottom: string;
  border: string;
  /** Readable label colour on this fill (contrast-checked). */
  text: string;
}

/** Vertical premium gradient + border + readable text colour for a clip. */
export function clipGradient55(kind: string, assetKind?: string): ClipGradient55 {
  const base = clipColor55(kind, assetKind);
  return {
    top: shadeHex55(base, 0.22),
    bottom: shadeHex55(base, -0.18),
    border: shadeHex55(base, -0.38),
    text: textOnColor55(base),
  };
}

// ------------------------------------------------------------ contrast
/** WCAG relative luminance of a #rrggbb colour (0..1). */
export function relativeLuminance55(hex: string): number {
  const rgb = parseHex55(hex);
  if (!rgb) return 0;
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

/** WCAG contrast ratio between two #rrggbb colours (1..21). */
export function contrastRatio55(a: string, b: string): number {
  const la = relativeLuminance55(a);
  const lb = relativeLuminance55(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Pick near-white or near-black text, whichever contrasts more. */
export function textOnColor55(background: string): string {
  return contrastRatio55(background, '#ffffff')
    >= contrastRatio55(background, '#10131c') ? '#ffffff' : '#10131c';
}

// ------------------------------------------------------------ clip state
export interface ClipVisualState55 {
  selected: boolean;
  hovered?: boolean;
  disabled?: boolean;
  locked?: boolean;
  muted?: boolean;
  hidden?: boolean;
}

export interface ClipVisualStyle55 {
  opacity: number;
  /** Selection/hover outline width in px (0 = none). */
  outlineWidth: number;
  outlineColor: string;
  /** Draw diagonal hatching (disabled/locked clips). */
  hatch: boolean;
  /** Show visible trim handles on both edges. */
  showTrimHandles: boolean;
}

/**
 * Visual treatment for a clip state. Selection always wins a clear 2px
 * amber outline (visible on every clip colour); disabled/locked clips are
 * dimmed + hatched so state reads without colour alone.
 */
export function clipVisualStyle55(state: ClipVisualState55): ClipVisualStyle55 {
  let opacity = 1;
  if (state.hidden) opacity = 0.35;
  else if (state.disabled) opacity = 0.45;
  else if (state.muted) opacity = 0.65;
  return {
    opacity,
    outlineWidth: state.selected ? 2 : state.hovered ? 1 : 0,
    outlineColor: state.selected ? '#ffb340' : 'rgba(255,255,255,0.65)',
    hatch: Boolean(state.disabled || state.locked),
    showTrimHandles: Boolean(state.selected || state.hovered),
  };
}

export type TrimZone55 = 'left' | 'right' | 'body';

/**
 * Which part of a clip the pointer is over, for visible trim handles and
 * cursors. Edge zones are at most a third of the clip so narrow clips
 * still have a draggable body.
 */
export function trimZone55(
  xInClipPx: number, clipWidthPx: number, edgePx = 8,
): TrimZone55 | null {
  if (clipWidthPx <= 0 || xInClipPx < 0 || xInClipPx > clipWidthPx) return null;
  const edge = Math.min(edgePx, clipWidthPx / 3);
  if (xInClipPx <= edge) return 'left';
  if (xInClipPx >= clipWidthPx - edge) return 'right';
  return 'body';
}

export function cursorForTrimZone55(zone: TrimZone55 | null): string {
  if (zone === 'left' || zone === 'right') return 'ew-resize';
  if (zone === 'body') return 'grab';
  return 'default';
}

// ------------------------------------------------------------ ruler/timecode
/** HH:MM:SS:FF timecode for a frame (LTR digits in every locale). */
export function formatTimecode55(frame: number, fps: number): string {
  const f = Math.max(0, Math.floor(frame));
  const rate = Math.max(1, Math.round(fps));
  const ff = f % rate;
  const totalSec = Math.floor(f / rate);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (v: number) => String(v).padStart(2, '0');
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

/** Short ruler label: M:SS under an hour, H:MM:SS above. */
export function formatRulerLabel55(frame: number, fps: number): string {
  const totalSec = Math.max(0, Math.floor(frame / Math.max(1, fps)));
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (v: number) => String(v).padStart(2, '0');
  return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

export interface RulerTick55 {
  frame: number;
  xPx: number;
  major: boolean;
  /** Label for major ticks, null for minor ticks. */
  label: string | null;
}

const RULER_STEPS_SEC55 = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/**
 * Ruler ticks for the visible window: the major step is the smallest
 * "nice" interval at least ~72px wide, with 4 minor ticks between majors.
 * Ticks are ascending in frame (LTR) regardless of locale.
 */
export function rulerTicks55(
  viewStartFrame: number, viewWidthPx: number, ppf: number, fps: number,
): RulerTick55[] {
  if (viewWidthPx <= 0 || ppf <= 0 || fps <= 0) return [];
  const pxPerSec = ppf * fps;
  const majorSec = RULER_STEPS_SEC55.find((s) => s * pxPerSec >= 72)
    ?? RULER_STEPS_SEC55[RULER_STEPS_SEC55.length - 1]!;
  const majorFrames = Math.max(1, Math.round(majorSec * fps));
  const minorFrames = Math.max(1, Math.round(majorFrames / 5));
  const viewEndFrame = viewStartFrame + viewWidthPx / ppf;
  const first = Math.max(0, Math.floor(viewStartFrame / minorFrames) * minorFrames);
  const ticks: RulerTick55[] = [];
  for (let frame = first; frame <= viewEndFrame; frame += minorFrames) {
    const major = frame % majorFrames === 0;
    ticks.push({
      frame,
      xPx: (frame - viewStartFrame) * ppf,
      major,
      label: major ? formatRulerLabel55(frame, fps) : null,
    });
    if (ticks.length > 2000) break; // safety at extreme zoom-out
  }
  return ticks;
}

// ------------------------------------------------------------ thumbnails/waveform in clip
export interface ThumbnailSlot55 {
  /** Left edge inside the clip, px. */
  xPx: number;
  widthPx: number;
  /** Source frame this thumbnail should show (clip-local). */
  localFrame: number;
}

/**
 * Filmstrip slots inside a video clip: one thumbnail per ~56px (16:9-ish
 * at typical track heights), never for clips narrower than 40px, capped
 * so a very long clip stays cheap to draw.
 */
export function thumbnailSlots55(
  clipWidthPx: number, clipDurationFrames: number, maxSlots = 24,
): ThumbnailSlot55[] {
  if (clipWidthPx < 40 || clipDurationFrames <= 0) return [];
  const count = Math.min(maxSlots, Math.max(1, Math.floor(clipWidthPx / 56)));
  const widthPx = clipWidthPx / count;
  const slots: ThumbnailSlot55[] = [];
  for (let i = 0; i < count; i++) {
    slots.push({
      xPx: i * widthPx,
      widthPx,
      localFrame: Math.floor(((i + 0.5) / count) * clipDurationFrames),
    });
  }
  return slots;
}

export interface WaveformBar55 {
  xPx: number;
  /** Peak amplitude 0..1 for this bar. */
  amplitude: number;
}

/**
 * Resample real source peaks into in-clip waveform bars, sliced to the
 * clip's used source range. `peaks` cover the whole source uniformly;
 * sourceIn/duration are in seconds. Returns [] when there is no data —
 * the caller draws nothing rather than a fake waveform.
 */
export function waveformBars55(
  peaks: readonly { min: number; max: number }[],
  clipWidthPx: number,
  sourceDurationSec: number,
  sourceInSec: number,
  clipDurationSec: number,
  barPx = 3,
): WaveformBar55[] {
  if (peaks.length === 0 || clipWidthPx < 12 || sourceDurationSec <= 0
    || clipDurationSec <= 0) return [];
  const count = Math.max(1, Math.floor(clipWidthPx / barPx));
  const bars: WaveformBar55[] = [];
  for (let i = 0; i < count; i++) {
    const t0 = sourceInSec + (i / count) * clipDurationSec;
    const t1 = sourceInSec + ((i + 1) / count) * clipDurationSec;
    const i0 = Math.min(peaks.length - 1,
      Math.max(0, Math.floor((t0 / sourceDurationSec) * peaks.length)));
    const i1 = Math.min(peaks.length,
      Math.max(i0 + 1, Math.ceil((t1 / sourceDurationSec) * peaks.length)));
    let amp = 0;
    for (let j = i0; j < i1; j++) {
      const p = peaks[j]!;
      amp = Math.max(amp, Math.abs(p.max), Math.abs(p.min));
    }
    bars.push({ xPx: i * barPx, amplitude: Math.min(1, amp) });
  }
  return bars;
}

// ------------------------------------------------------------ zoom & scroll
/** Discrete premium zoom steps (px/frame) for +/- buttons and keys. */
export const ZOOM_STEPS55: readonly number[] = [
  0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3, 4.5, 6, 9, 12,
  18, 24, 32, 40,
];

/** Next discrete zoom step in `dir` (+1 in, -1 out), clamped to bounds. */
export function nextZoom55(ppf: number, dir: 1 | -1): number {
  if (dir > 0) {
    return ZOOM_STEPS55.find((s) => s > ppf + 1e-9)
      ?? ZOOM_STEPS55[ZOOM_STEPS55.length - 1]!;
  }
  const below = [...ZOOM_STEPS55].reverse().find((s) => s < ppf - 1e-9);
  return below ?? ZOOM_STEPS55[0]!;
}

/** Clamp a view start frame so the window never scrolls before 0. */
export function clampViewStart55(viewStartFrame: number): number {
  return Math.max(0, viewStartFrame);
}

/**
 * New view start that keeps the playhead visible with a margin, or null
 * when it already is (so playback does not jitter the scroll).
 */
export function ensurePlayheadVisible55(
  viewStartFrame: number, playheadFrame: number, visibleFrames: number,
  marginFrames = 0,
): number | null {
  if (visibleFrames <= 0) return null;
  const margin = Math.min(marginFrames, visibleFrames / 4);
  if (playheadFrame < viewStartFrame + margin) {
    return clampViewStart55(playheadFrame - margin);
  }
  if (playheadFrame > viewStartFrame + visibleFrames - margin) {
    return clampViewStart55(playheadFrame - visibleFrames + margin);
  }
  return null;
}

// ------------------------------------------------------------ context menu 5.5
export interface ContextMenuItem55 extends ContextMenuItem54 {
  /** i18n key of the group heading (menu.group*). */
  groupKey: string;
}

export interface ContextMenuState55 extends ContextMenuState54 {
  /** True when the selection includes a compound clip. */
  hasCompound?: boolean;
  /** True when a clip sits immediately before the selection. */
  hasPreviousClip?: boolean;
}

/**
 * Grouped premium clip context menu. Every commandId is a real registry
 * command; selection-dependent entries are disabled, never hidden, and
 * danger entries stay last in their group.
 */
export function contextMenuItems55(state: ContextMenuState55): ContextMenuItem55[] {
  const sel = state.hasSelection;
  const item = (
    id: string, commandId: string, labelKey: string, groupKey: string,
    disabled: boolean, danger = false,
  ): ContextMenuItem55 => ({ id, commandId, labelKey, groupKey, disabled, danger });
  return [
    item('menu-split', 'edit.split', 'menu.cut', 'menu.groupEdit', false),
    item('menu-copy', 'edit.copy', 'menu.copy', 'menu.groupEdit', !sel),
    item('menu-paste', 'edit.paste', 'menu.paste', 'menu.groupEdit', !state.canPaste),
    item('menu-duplicate', 'edit.duplicate', 'menu.duplicate', 'menu.groupEdit', !sel),
    item('menu-select-all', 'edit.selectAll', 'menu.selectAll', 'menu.groupEdit', false),
    item('menu-close-gaps', 'edit.closeGaps', 'menu.closeGaps', 'menu.groupEdit', false),
    item('menu-toggle-enabled', 'clip.toggleEnabled', 'menu.toggleEnabled', 'menu.groupClip', !sel),
    item('menu-toggle-frozen', 'clip.toggleFrozen', 'menu.toggleFrozen', 'menu.groupClip', !sel),
    item('menu-fade-in', 'clip.fadeInQuick', 'menu.fadeIn', 'menu.groupClip', !sel),
    item('menu-fade-out', 'clip.fadeOutQuick', 'menu.fadeOut', 'menu.groupClip', !sel),
    item('menu-crossfade', 'clip.crossfade', 'menu.crossfade', 'menu.groupClip',
      !sel || !state.hasPreviousClip),
    item('menu-compound', 'clip.compound', 'menu.compound', 'menu.groupClip', !sel),
    item('menu-open-compound', 'clip.openCompound', 'menu.openCompound',
      'menu.groupClip', !sel || !state.hasCompound),
    item('menu-delete', 'edit.delete', 'menu.delete', 'menu.groupClip', !sel, true),
    item('menu-ripple-delete', 'edit.rippleDelete', 'menu.rippleDelete',
      'menu.groupClip', !sel, true),
    item('menu-marker', 'edit.marker', 'menu.marker', 'menu.groupRange', false),
    item('menu-chapter', 'edit.chapterMarker', 'menu.chapterMarker', 'menu.groupRange', false),
    item('menu-set-in', 'edit.setIn', 'menu.setIn', 'menu.groupRange', false),
    item('menu-set-out', 'edit.setOut', 'menu.setOut', 'menu.groupRange', false),
    item('menu-clear-inout', 'edit.clearInOut', 'menu.clearInOut', 'menu.groupRange', false),
    item('menu-snap', 'edit.snapToggle', 'menu.snapToggle', 'menu.groupRange', false),
    item('menu-zoom-fit', 'view.zoomFit', 'menu.zoomFit', 'menu.groupRange', false),
  ];
}

// ------------------------------------------------------------ track header
export interface TrackControl55 {
  id: 'lock' | 'mute' | 'hide' | 'solo';
  labelKey: string;
  /** Pressed/active state for aria-pressed + .on styling. */
  active: boolean;
  /** Only meaningful for this track kind (solo: audio/video). */
  applicable: boolean;
}

export interface TrackHeaderState55 {
  locked: boolean;
  muted: boolean;
  hidden: boolean;
  solo?: boolean;
}

/** Track-header controls as data (Lane A renders; state lives in core). */
export function trackHeaderControls55(
  kind: TrackKind, state: TrackHeaderState55,
): TrackControl55[] {
  return [
    {
      id: 'lock', active: state.locked, applicable: true,
      labelKey: state.locked ? 'timeline.trackUnlock' : 'timeline.trackLock',
    },
    {
      id: 'mute', active: state.muted, applicable: kind === 'audio' || kind === 'video',
      labelKey: state.muted ? 'timeline.trackUnmute' : 'timeline.trackMute',
    },
    {
      id: 'solo', active: Boolean(state.solo),
      applicable: kind === 'audio' || kind === 'video',
      labelKey: 'timeline.trackSolo',
    },
    {
      id: 'hide', active: state.hidden, applicable: kind !== 'audio',
      labelKey: state.hidden ? 'timeline.trackShow' : 'timeline.trackHide',
    },
  ];
}

// ------------------------------------------------------------ tool tooltips
export interface ToolTooltip55 {
  tool: string;
  titleKey: string;
  bodyKey: string;
  /** Real command whose shortcut the tooltip should show. */
  commandId: string;
}

/** Short explanations for the complex timeline tools (5.5 tooltips). */
export const TOOL_TOOLTIPS55: readonly ToolTooltip55[] = [
  { tool: 'select', titleKey: 'timeline.toolSelect', bodyKey: 'timeline.toolSelectHint', commandId: 'tool.select' },
  { tool: 'trim', titleKey: 'timeline.toolTrim', bodyKey: 'timeline.toolTrimHint', commandId: 'tool.trim' },
  { tool: 'ripple', titleKey: 'timeline.toolRipple', bodyKey: 'timeline.toolRippleHint', commandId: 'tool.ripple' },
  { tool: 'roll', titleKey: 'timeline.toolRoll', bodyKey: 'timeline.toolRollHint', commandId: 'tool.roll' },
  { tool: 'slip', titleKey: 'timeline.toolSlip', bodyKey: 'timeline.toolSlipHint', commandId: 'tool.slip' },
  { tool: 'slide', titleKey: 'timeline.toolSlide', bodyKey: 'timeline.toolSlideHint', commandId: 'tool.slide' },
  { tool: 'blade', titleKey: 'timeline.toolBlade', bodyKey: 'timeline.toolBladeHint', commandId: 'tool.blade' },
  { tool: 'snap', titleKey: 'timeline.snap', bodyKey: 'timeline.snapHint', commandId: 'edit.snapToggle' },
  { tool: 'zoomFit', titleKey: 'timeline.zoomFit', bodyKey: 'timeline.zoomHint', commandId: 'view.zoomFit' },
];

export function toolTooltip55(tool: string): ToolTooltip55 | null {
  return TOOL_TOOLTIPS55.find((t) => t.tool === tool) ?? null;
}

// ------------------------------------------------------------ empty states 5.5
export type EmptyPanel55 = EmptyPanel54 | 'color' | 'audio' | 'motion'
  | 'captions' | 'search' | 'recent';

export function emptyState55(panel: EmptyPanel55): EmptyState54 {
  switch (panel) {
    case 'color':
      return { titleKey: 'empty.color.title', bodyKey: 'empty.color.body', actionKey: null };
    case 'audio':
      return { titleKey: 'empty.audio.title', bodyKey: 'empty.audio.body', actionKey: 'timeline.addAudioTrack' };
    case 'motion':
      return { titleKey: 'empty.motion.title', bodyKey: 'empty.motion.body', actionKey: null };
    case 'captions':
      return { titleKey: 'empty.captions.title', bodyKey: 'empty.captions.body', actionKey: null };
    case 'search':
      return { titleKey: 'empty.search.title', bodyKey: 'empty.search.body', actionKey: null };
    case 'recent':
      return { titleKey: 'empty.recent.title', bodyKey: 'empty.recent.body', actionKey: null };
    default:
      return emptyState54(panel);
  }
}

/** Ellipsize a clip label to fit, keeping the start (names read LTR/RTL). */
export function ellipsize55(text: string, maxChars: number): string {
  if (maxChars <= 1) return text.slice(0, Math.max(0, maxChars));
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1)}…`;
}

// ============================================================ 5.6 lane C
// Easier editing: bigger trim targets, hover feedback data, a grouped
// context menu with visible shortcuts + quick actions, and the measured
// click paths for the five basic tasks. Pure data/helpers — main.ts
// (lane A file, minimal documented wiring) renders and executes.

// ------------------------------------------------------------ trim target
/**
 * Trim-edge grab width. 5.5 used 6px — hard to hit with a mouse and
 * nearly impossible by touch. 12px matches common editor handles; the
 * zone is capped at a third of the clip so narrow clips keep a
 * draggable body (same rule as trimZone55).
 */
export const TRIM_EDGE_PX56 = 12;

export function trimEdgePx56(clipWidthPx: number): number {
  if (!Number.isFinite(clipWidthPx) || clipWidthPx <= 0) return 0;
  return Math.min(TRIM_EDGE_PX56, clipWidthPx / 3);
}

/** Which edge (if any) a pointer x inside a clip grabs, 5.6 sizing. */
export function trimEdgeAt56(
  xInClipPx: number, clipWidthPx: number,
): 'start' | 'end' | null {
  if (clipWidthPx <= 0 || xInClipPx < 0 || xInClipPx > clipWidthPx) return null;
  const edge = trimEdgePx56(clipWidthPx);
  if (xInClipPx <= edge) return 'start';
  if (xInClipPx >= clipWidthPx - edge) return 'end';
  return null;
}

// ------------------------------------------------------------ hover
export interface ClipHoverStyle56 {
  outlineWidth: number;
  outlineColor: string;
  /** Trim-handle grip width to draw on each edge (px). */
  handlePx: number;
  handleAlpha: number;
}

/**
 * Hover vs selection treatment: selection stays the strong gold outline;
 * hover gets a thinner white outline + brighter/wider trim grips so the
 * grabbable edges are obvious before the drag starts.
 */
export function clipHoverStyle56(
  selected: boolean, hovered: boolean, clipWidthPx: number,
): ClipHoverStyle56 {
  return {
    outlineWidth: selected ? 2 : hovered ? 1.5 : 0,
    outlineColor: selected ? '#ffd34d' : 'rgba(255,255,255,0.9)',
    handlePx: Math.min(trimEdgePx56(clipWidthPx), hovered || selected ? 7 : 5),
    handleAlpha: hovered || selected ? 0.55 : 0.35,
  };
}

export interface ClipHoverInfo56 {
  name: string;
  kind: string;
  durationFrames: number;
  fps: number;
  edge: 'start' | 'end' | null;
  disabled?: boolean;
}

/** Canvas tooltip for the hovered clip: identity, length, how to edit. */
export function clipHoverTitle56(
  info: ClipHoverInfo56, locale: 'ar' | 'en' = 'ar',
): string {
  const sec = info.fps > 0 ? info.durationFrames / info.fps : 0;
  const dur = `${sec.toFixed(sec < 10 ? 1 : 0)}s`;
  if (locale === 'en') {
    const action = info.edge
      ? `Drag to trim the ${info.edge === 'start' ? 'start' : 'end'}`
      : 'Drag to move · drag edges to trim · right-click for actions';
    return `${info.name} · ${info.kind} · ${dur}${info.disabled ? ' · disabled' : ''}\n${action}`;
  }
  const action = info.edge
    ? `اسحب لقص ${info.edge === 'start' ? 'البداية' : 'النهاية'}`
    : 'اسحب للنقل · اسحب الحواف للقص · نقرة يمين للإجراءات';
  return `${info.name} · ${info.kind} · ${dur}${info.disabled ? ' · معطّل' : ''}\n${action}`;
}

// ------------------------------------------------------------ context menu 5.6
export type QuickAction56 = 'addText' | 'quickTransition';

export interface ContextMenuItem56 extends ContextMenuItem55 {
  /** Non-registry quick action the renderer runs directly (real edit). */
  quickAction?: QuickAction56;
}

export interface ContextMenuState56 extends ContextMenuState55 {}

/**
 * 5.6 clip context menu: a quick-actions group first (the two basic
 * tasks that used to need a library-tab trip, plus Color/Audio
 * workspaces as real registry commands), then the full grouped 5.5 menu
 * unchanged — nothing removed. Shortcut labels are added by the
 * renderer from the live registry bindings (menuItemLabel56).
 */
export function contextMenuItems56(state: ContextMenuState56): ContextMenuItem56[] {
  const sel = state.hasSelection;
  const quick: ContextMenuItem56[] = [
    {
      id: 'menu-quick-text', commandId: '', labelKey: 'menu.addText',
      groupKey: 'menu.groupQuick', disabled: false, quickAction: 'addText',
    },
    {
      id: 'menu-quick-transition', commandId: '', labelKey: 'menu.quickTransition',
      groupKey: 'menu.groupQuick', disabled: !sel, quickAction: 'quickTransition',
    },
    {
      id: 'menu-open-color', commandId: 'workspace.color', labelKey: 'menu.openColor',
      groupKey: 'menu.groupQuick', disabled: false,
    },
    {
      id: 'menu-open-audio', commandId: 'workspace.audio', labelKey: 'menu.openAudio',
      groupKey: 'menu.groupQuick', disabled: false,
    },
  ];
  return [...quick, ...contextMenuItems55(state)];
}

/** Menu label with its shortcut appended, e.g. "قص عند المؤشر  (S)". */
export function menuItemLabel56(label: string, shortcut: string | null): string {
  return shortcut ? `${label}  (${shortcut})` : label;
}

// ------------------------------------------------------------ click paths
export interface TaskClickPath56 {
  id: 'addText' | 'addTransition' | 'trimClip' | 'export' | 'openColorAudio';
  titleAr: string;
  /** Clicks before 5.6 lane C (after lane A declutter), step by step. */
  before: readonly string[];
  /** Clicks with the 5.6 quick actions. A drag counts as one step. */
  after: readonly string[];
}

/**
 * Measured click paths for the five basic tasks, from the real UI
 * structure after lane A (index.html + main.ts wiring). Selection of
 * the target clip is counted where the task needs one. Export keeps
 * its settings step on purpose (format/destination are real choices);
 * Color/Audio were already one click via the mode bar.
 */
export const TASK_CLICK_PATHS56: readonly TaskClickPath56[] = [
  {
    id: 'addText', titleAr: 'إضافة نص',
    before: ['تبويب «نصوص» في المكتبة', 'بطاقة قالب النص'],
    after: ['زر «+ نص» في شريط التايملاين'],
  },
  {
    id: 'addTransition', titleAr: 'إضافة انتقال',
    before: ['تحديد المقطع الثاني', 'تبويب «انتقالات» في المكتبة', 'بطاقة الانتقال'],
    after: ['تحديد المقطع الثاني', 'زر «+ انتقال» في شريط التايملاين'],
  },
  {
    id: 'trimClip', titleAr: 'قص مقطع',
    before: ['سحب حافة 6px (هدف صعب الإمساك)'],
    after: ['سحب حافة 12px مع تمييز hover وتلميح'],
  },
  {
    id: 'export', titleAr: 'تصدير',
    before: ['زر «تصدير» في الشريط العلوي', '«إضافة إلى طابور التصدير»', 'حوار اختيار الوجهة'],
    after: ['زر «تصدير» في الشريط العلوي', '«إضافة إلى طابور التصدير»', 'حوار اختيار الوجهة'],
  },
  {
    id: 'openColorAudio', titleAr: 'فتح اللون أو الصوت',
    before: ['زر «ألوان»/«صوت» في شريط الأوضاع'],
    after: ['زر «ألوان»/«صوت» في شريط الأوضاع (أو من قائمة المقطع السياقية)'],
  },
];
