// YOUS-PRO Studio 5.0 — Phase 2 renderer: program compositor preview,
// decoder pool, proxies, streaming export queue.
// Arabic RTL UI, LTR timeline. No innerHTML with user content: DOM is built
// with createElement/textContent only. All document edits go through core
// commands on EditorStore; session changes (playhead/selection) via setSession.
import {
  APP_VERSION, activeSequence, clipDurationFrames, clipEndFrame, clone, defaultAnimation,
  defaultClipMask,
  defaultColorGrade, defaultDucking, defaultMasterAudio, defaultTrackAudio,
  defaultTextStyle, findClip, formatTimecode,
  fpsValue, makeEditorState, makeProject, makeSession, newId, sequenceDurationFrames,
  type AnimatableProp, type BackgroundStyle, type Clip, type ClipKeyframes,
  type ClipMask,
  type EditorState, type KeyframeTrack, type Marker, type MediaAsset, type Project,
  type TextStyle, type Track, type TrackKind, type TransitionIn,
} from '../core/model.js';
import { evaluateClipAnimated, hexToRgb, rgbToHex } from '../core/animated.js';
import { evaluateTrack, removeKeyframe, upsertKeyframe } from '../core/keyframes.js';
import { formatSrt, formatVtt, framesToMs } from '../core/captions.js';
import { SHAPES_CATALOG, SHAPE_CATEGORIES, shapeById } from '../core/shapesCatalog.js';
import {
  BUILTIN_TEMPLATES, applyTemplate, templateFromClips, validateTemplateData,
  type TemplateData,
} from '../core/templates.js';
import { ensureFonts, ensureShapeImage, setShapeReadyCallback, shapeThumbnailUrl } from './generated.js';
import {
  EditorStore, addAssetToTimeline, addClip, addElementClip, addMarker, addTrack, bladeAt,
  buildEdgeIndex, clampPpf, duplicateClips, frameToPx, moveClips, pxToFrame,
  addTrackingAnalysis, removeClips, removeRangesFromTrack, removeTrack,
  setCaptionCues, setClipGrade, setClipKeyframes, setClipTrackingLink,
  setMarkerChapter,
  setClipTransition,
  setDucking, setMasterAudio, setTrackAudio, setTrackFlags, slideClip, slipClip, snapFrame,
  splitClip, trimClip, updateClipProps, zoomAround, type ClipPatch, type TrimMode,
} from '../core/timeline.js';
import { validateProject } from '../core/validate.js';
import {
  collectAudioSegments, collectRangeWarnings, evaluateScene,
  type SceneEvaluation, type SceneLayer,
} from '../core/scene.js';
import type {
  ExportJobInfo, ExportRequest, ProxyStatus, RecoveryInfo, WaveformResult,
} from '../shared/ipc.js';
import { Compositor } from './compositor.js';
import { ColorPanel } from './colorPanel.js';
import { AudioPanel } from './audioPanel.js';
import { MotionPanel } from './motionPanel.js';
import { CaptionsPanel } from './captionsPanel.js';
import type { PanelHost } from './panelContext.js';
import { MediaPool } from './mediaPool.js';
import {
  applyWorkspacePreset, defaultPreferences, parsePreferencesJson,
  resetWorkspaceLayout, validatePreferences, withPanelVisibility,
  type PanelId, type Preferences,
} from '../core/preferences.js';
import {
  COMMAND_DEFINITIONS, COMMAND_IDS, CommandRegistry, DEFAULT_BINDINGS,
  clampClipMask, effectiveBinding, formatBinding, resolveCommandId,
  type CommandDefinition,
} from '../core/commands.js';
import { formatChapters } from '../core/chapters.js';
import {
  announce, applyDocumentPreferences, applyLayout, applyTheme, initWorkspace,
  loadStoredTheme, renderWorkspaceBar, toggleTheme,
  type UiTheme54, type WorkspaceHost,
} from './workspace.js';
// 5.4 Lane A (Design System + start screen + workspace + media library).
// Other 5.4 lanes own their files; this lane touches main.ts only in the
// start/layout/library sections marked below.
import {
  LIBRARY_CATEGORIES, Library54, parseLibraryCategory,
  type Library54Host,
} from './ui54-library.js';
import {
  StartScreen54, projectInfo54, showStartScreenOnStartup,
  type RecentProject54, type StartScreenHost,
} from './ui54-start.js';
import { CommandPalette } from './commandPalette.js';
// 5.5 Lane A: original SVG identity + shell (modes/motion/fullscreen).
import {
  decorateIcons55, logoSvg55, setIconLabel55, svgElement55, type IconName55,
} from './ui55-icons.js';
import {
  WORK_MODES55, applyMotion55, isFullscreen55, loadMotionPref55,
  modeForWorkspace55, motionEnabled55, osPrefersReducedMotion55,
  saveMotionPref55, togglePreviewFullscreen55, type MotionPref55,
  // 5.6 Lane A: Simple/Advanced density, More menu, trial banner.
  SIMPLE_CAPS56, applyDensity56, capSizes56, compactPresetSizes56,
  initTopMenu56, loadBannerDismissed56, loadDensity56,
  saveBannerDismissed56, saveDensity56, type WorkspaceDensity56,
} from './ui55-shell.js';
import { SettingsPanel } from './settingsPanel.js';
// 5.4 (Path C): bilingual UI, visual timeline helpers, first-run tour.
import {
  UI54_LOCALE_KEY, friendlyError54, localeDir, otherLocale, parseUi54Locale,
  t54, type Ui54Locale,
} from './ui54-i18n.js';
import { initUi57, syncUi57Labels, toggleUi57 } from './ui57.js';
import { registerUiStateStore58, setBounded58 } from './ui58-state.js';
import {
  previewHitClip59, timelinePress59, type PreviewLayer59,
} from './ui59-inspector.js';
import {
  bulkSection59, openProjectSettings59, type ProjectBulkHost59,
} from './ui59-project-bulk.js';
import {
  applyBulkClipPatch59, bulkApplicable, moveSelection59,
} from '../core/bulkEdit59.js';
import {
  dragTransform59, displayCorners59, handlePositions59,
  type HandleId59, type Point59, type TransformBox59,
} from './ui59-transform.js';
import {
  classifyDrop59, DROP_MIME59, makeDraggable59, parseDrop59,
  type DropPayload59,
} from './ui59-drop.js';
import { BROWSER_DRAG_MIME } from './ui54-browser.js';
import {
  auditAccessibleNames54, clipGradient55, clipHoverStyle56, clipHoverTitle56,
  contextMenuItems56, emptyState54, formatRulerLabel55, menuItemLabel56,
  toolTooltip55, trackColor54, trimEdgePx56, zoomPercent54,
} from './ui54-timeline.js';
import {
  OnboardingTour54, readOnboardingSeen54, shouldShowOnboarding54,
} from './ui54-onboarding.js';
import { Features51 } from './features51.js';
import { Features52 } from './features52.js';
import {
  AdaptivePreviewScale52, ByteLruCache52, CancellationSource52,
  planExportChunks52,
} from '../core/engine52.js';
import { DirtyFrameGate53 } from '../core/engine53.js';
import {
  CINEMATIC_PRESETS_52, TEMPLATES_52, defaultBackground52,
  defaultParticle52, defaultTransitionParams52, instantiateCinematic52,
  normalizeCinematic52, toTemplateData52,
} from '../core/content52.js';
import { defaultVectorShape52 } from '../core/gaps52.js';
import { ANIMATION_CATALOG, TRANSITION_CATALOG } from '../core/effects.js';
import {
  BLEND_CATALOG, defaultMotionStyle, defaultVfxStyle, defaultBackgroundStyle51,
} from '../core/content51.js';
import { defaultClipEffects, normalizeLayerStyle59 } from '../core/fx51.js';
import { SPEED_CURVE_PRESETS } from '../core/timeAudio51.js';
import { mutateProject51 } from '../core/timeline.js';
import { moveTrack51, planFilmstrip51, selectClipsInPixelRect51 } from '../core/tools51.js';

// ---------------------------------------------------------------- dom helpers
function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text: string, title: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', undefined, text);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}
/** 5.5: button with a real SVG icon (never an emoji glyph). */
function iconButton(
  icon: IconName55, label: string, title: string, onClick: () => void,
): HTMLButtonElement {
  const b = button(label, title, onClick);
  setIconLabel55(b, icon, label || undefined, 15);
  if (!label) b.classList.add('btn-icon55');
  return b;
}

/** 5.5: logo as a parsed SVG node (no innerHTML sink anywhere). */
function logoImg55(size: number, variant: string): Element {
  return svgElement55(logoSvg55(size, variant));
}

const ui = {
  projectName: byId<HTMLInputElement>('project-name'),
  dirtyDot: byId('dirty-dot'),
  status: byId('status'),
  electronWarning: byId('electron-warning'),
  recoveryBar: byId('recovery-bar'),
  libraryList: byId('library-list'),
  librarySearch: byId<HTMLInputElement>('library-search'),
  libraryCategory: byId<HTMLSelectElement>('library-category'),
  libraryHint: byId('library-hint'),
  previewStage: byId('preview-stage'),
  previewTitle: byId('preview-title'),
  previewBackend: byId('preview-backend'),
  previewPerf: byId('preview-perf'),
  previewEmpty: byId('preview-empty'),
  programCanvas: byId<HTMLCanvasElement>('program-canvas'),
  safeCanvas: byId<HTMLCanvasElement>('safe-area-canvas'),
  previewQuality: byId<HTMLSelectElement>('preview-quality'),
  useProxy: byId<HTMLInputElement>('chk-use-proxy'),
  exportPanel: byId('export-panel'),
  exportSummary: byId('export-summary-line'),
  exportWarnings: byId('export-warnings'),
  exportJobs: byId('export-jobs'),
  exportFormat: byId<HTMLSelectElement>('export-format'),
  exportScale: byId<HTMLSelectElement>('export-scale'),
  exportRange: byId<HTMLSelectElement>('export-range'),
  exportQualityMode: byId<HTMLSelectElement>('export-quality-mode'),
  exportCrf: byId<HTMLInputElement>('export-crf'),
  exportBitrate: byId<HTMLInputElement>('export-bitrate'),
  exportCrfField: byId('export-crf-field'),
  exportBitrateField: byId('export-bitrate-field'),
  exportAudio: byId<HTMLInputElement>('export-audio'),
  exportVideoCodec: byId<HTMLSelectElement>('export-video-codec'),
  exportAudioCodec: byId<HTMLSelectElement>('export-audio-codec'),
  exportAudioBitrate: byId<HTMLInputElement>('export-audio-bitrate'),
  exportSampleRate: byId<HTMLSelectElement>('export-sample-rate'),
  exportFpsMode: byId<HTMLSelectElement>('export-fps-mode'),
  exportPreset: byId<HTMLSelectElement>('export-preset'),
  timecode: byId('timecode'),
  durationLabel: byId('duration-label'),
  inspectorBody: byId('inspector-body'),
  trackHeaders: byId('track-headers'),
  canvasWrap: byId('canvas-wrap'),
  canvas: byId<HTMLCanvasElement>('timeline-canvas'),
  zoomSlider: byId<HTMLInputElement>('zoom-slider'),
  hScroll: byId<HTMLInputElement>('h-scroll'),
  btnUndo: byId<HTMLButtonElement>('btn-undo'),
  btnRedo: byId<HTMLButtonElement>('btn-redo'),
  btnPlay: byId<HTMLButtonElement>('btn-play'),
  btnSnap: byId<HTMLButtonElement>('btn-snap'),
  colorPanel: byId('color-panel'),
  colorPanelBody: byId('color-panel-body'),
  audioPanel: byId('audio-panel'),
  audioPanelBody: byId('audio-panel-body'),
  motionPanel: byId('motion-panel'),
  motionPanelBody: byId('motion-panel-body'),
  captionsPanel: byId('captions-panel'),
  captionsPanelBody: byId('captions-panel-body'),
  settingsPanel: byId('settings-panel'),
  settingsPanelBody: byId('settings-panel-body'),
  btnLoop: byId<HTMLButtonElement>('btn-loop'),
  btnSafeArea: byId<HTMLButtonElement>('btn-safe-area'),
  btnGuides: byId<HTMLButtonElement>('btn-guides'),
  exportSidecar: byId<HTMLSelectElement>('export-sidecar'),
  snapshotFormat: byId<HTMLSelectElement>('snapshot-format'),
};
const electronButtons = ['btn-open', 'btn-save', 'btn-save-as', 'btn-import', 'btn-import-2',
  'btn-export-queue', 'btn-snapshot', 'btn-clear-proxy']
  .map((id) => byId<HTMLButtonElement>(id));

// ---------------------------------------------------------------- state
const store = new EditorStore(makeEditorState());
const yous = window.yous; // undefined when opened in a plain browser
type Tool = 'select' | 'trim' | 'ripple' | 'roll' | 'slip' | 'slide' | 'blade';
let tool: Tool = 'select';
let snapEnabled = true;

// ---------------------------------------------------------------- 5.4 UI state (Path C)
// UI language lives in localStorage (not Preferences — that file is owned
// by another path in 5.4). Default Arabic; toggling applies instantly
// without a restart. The timeline itself always stays LTR: only the
// document direction follows the locale.
let ui54Locale: Ui54Locale = 'ar';
let panels55Ready = false;
try {
  ui54Locale = parseUi54Locale(window.localStorage.getItem(UI54_LOCALE_KEY));
} catch {
  ui54Locale = 'ar';
}
let ppf = 3; // pixels per frame
let viewStartFrame = 0;
let selectedAssetId: string | null = null;
// 5.4 Lane A state: theme, media-library + start-screen instances (created
// in the wiring section), and the current project file name for recents.
let currentTheme: UiTheme54 = loadStoredTheme(localStorage);
let currentProjectFileName: string | null = null;
let library54: Library54 | null = null;
let startScreen54: StartScreen54 | null = null;
type LibraryTab = 'media' | 'text' | 'shapes' | 'templates' | 'elements' | 'layouts' | 'animations' | 'transitions51' | 'content52';
let libraryTab: LibraryTab = 'media';
// 5.9 two-level library navigation: level 1 is the tabs menu filling
// the panel; pressing a tab opens only that section (level 2, tabs
// hidden) with a back button returning to the menu. The panel starts
// at the menu; closing/reopening the panel keeps the current level
// and section (search/filters/favourites inside a section are DOM
// state and survive both levels untouched).
let libraryOpen59 = false;
let transitionDurationSec = 0.5;
const sequenceStack51: string[] = [];
const features51 = new Features51({
  state: () => store.state,
  run: (label, fn, coalesce) => run(label, fn, coalesce),
  status: (msg, isError) => setStatus(msg, isError),
  render: (light) => render(light ? { light: true } : {}),
  setSelection: (ids) => store.setSession({ selection: ids }),
  setActiveSequence: (id) => {
    sequenceStack51.push(store.state.session.activeSequenceId);
    store.setSession({ activeSequenceId: id, selection: [], playheadFrame: 0 });
    render();
  },
  mergeAssets: (assets) => mergeAssets(assets),
  yous,
});
const features52 = new Features52({
  state: () => store.state,
  run: (label, fn, coalesce) => run(label, fn, coalesce),
  status: (msg, isError) => setStatus(msg, isError),
  render: (light) => render(light ? { light: true } : {}),
  yous,
  previewCanvas: () => ui.programCanvas,
  layerRect: (clip) => layerRect52(clip),
  clipBox: (clip) => clipBox52(clip),
  selectClips: (ids) => { store.setSession({ selection: ids }); },
});
// 5.9 project settings + bulk edit host (ui59-project-bulk.ts).
const projectBulkHost59: ProjectBulkHost59 = {
  state: () => store.state,
  locale: () => ui54Locale,
  run: (label, fn) => run(label, fn),
  status: (msg, isError) => setStatus(msg, isError),
  announce: (msg) => announce(msg),
  render: () => render(),
  copySelection: () => features51.copySelection(),
  pasteSelection: () => void features51.pasteAtPlayhead(),
  duplicateSelection: () => bulkDuplicate59(),
  deleteSelection: (ripple) => bulkDelete59(ripple),
  align: (mode) => { features52.alignSelected(mode as never); },
  distribute: (axis) => { features52.distributeSelected(axis); },
};
let lastDirtySent: boolean | null = null;

// playback
let playing = false;
let rafId = 0;
let lastTickTs = 0;
let playheadFloat = 0;

// Phase 2 program preview: compositor + decoder pool + proxy state.
const compositor = new Compositor(ui.programCanvas);
const proxyStatuses = new Map<string, ProxyStatus>();
const pool = new MediaPool(
  () => ui.useProxy.checked,
  (assetId) => proxyStatuses.get(assetId)?.state === 'ready',
);
pool.onError = (_assetId, message) => setStatus(message, true);
let previewQuality = 0.5;
let previewAdaptive = false;
const adaptivePreview52 = new AdaptivePreviewScale52(1000 / 30);
const dirtyGate53 = new DirtyFrameGate53();
let loopEnabled = false;
let safeAreaEnabled = false;
let guidesEnabled = false; // grid guides overlay (preview only, never exported)
let drawMsEma = 0;
let droppedFrames = 0;
let lastPerfUpdate = 0;
let sourcePlaying = false;
// Phase 4: color/audio panels, bypass/alpha/pick preview modes, waveforms.
let gradeBypass = false;
let alphaPreview = false;
let pickMode = false;
const waveformCache = new Map<string, { peaks: { min: number; max: number }[]; durationSec: number }>();
export const WAVEFORM_CACHE_CAP58 = 64;
export const FILMSTRIP_CACHE_CAP58 = 256;
const waveformPending = new Set<string>();
const thumbnailCache52 = new ByteLruCache52<string>(32 * 1024 * 1024, 256);
const thumbnailPending51 = new Set<string>();
const filmstripCache51 = new Map<string, HTMLImageElement>();

const RULER_H = 22; // 5.9: slimmer ruler, more room for tracks
// 5.6 lane C: trim grab width lives in ui54-timeline (trimEdgePx56,
// 12px capped at a third of the clip) — was a hard-to-hit 6px.
const SNAP_PX = 8;

function seq() { return activeSequence(store.state); }
function fps() { return fpsValue(seq().fps); }
function errText(e: unknown): string { return e instanceof Error ? e.message : String(e); }

const statusLog: string[] = [];
function setStatus(msg: string, isError = false): void {
  ui.status.textContent = msg;
  ui.status.classList.toggle('error', isError);
  // 5.6: in-progress messages get a visible busy dot; errors are also
  // announced to screen readers instead of only turning red.
  ui.status.classList.toggle('busy56',
    !isError && /(جارٍ|جار |يتم الآن|…$)/.test(msg.trim()));
  ui.status.title = msg;
  if (isError) announce(msg);
  statusLog.push(`${new Date().toISOString()} ${isError ? '[خطأ] ' : ''}${msg}`);
  if (statusLog.length > 200) statusLog.splice(0, statusLog.length - 200);
}

/** Run a core command; CommandError messages (Arabic) go to the status bar. */
function run(label: string, fn: (s: EditorState) => EditorState, coalesceKey?: string): boolean {
  try {
    store.execute(label, fn, coalesceKey);
    setStatus(label);
    render();
    return true;
  } catch (e) {
    // 5.4: raw engine text is never shown bare; the user gets a friendly
    // bilingual sentence, the raw text stays in the diagnostic log.
    setStatus(friendlyError54(ui54Locale, errText(e)), true);
    render();
    return false;
  }
}

function selectedClip(): { track: Track; clip: Clip } | undefined {
  const id = store.state.session.selection[0];
  return id ? findClip(seq(), id) : undefined;
}
function selectedAsset(): MediaAsset | undefined {
  return selectedAssetId
    ? store.state.project.mediaPool.find((a) => a.id === selectedAssetId)
    : undefined;
}
function assetOfClip(clip: Clip): MediaAsset | undefined {
  return clip.mediaId
    ? store.state.project.mediaPool.find((a) => a.id === clip.mediaId)
    : undefined;
}
function setPlayhead(frame: number): void {
  const f = Math.max(0, Math.round(frame));
  playheadFloat = f;
  store.setSession({ playheadFrame: f });
}

// 5.9 instant properties: clicking an element shows its inspector at
// once — un-collapse the panel if needed (persisted via Preferences,
// Simple mode included) and, when a docked drawer is covering it
// (styles.css hides the inspector beside a drawer), mark the body so
// the inspector reappears next to the drawer instead of closing it.
// The mark is dropped when the user collapses the inspector or opens/
// closes a drawer, so those layouts keep their previous behaviour
// until the next element click. Decision logic: ui59-inspector.ts.
const DRAWER_PANELS59: PanelId[] = [
  'color', 'audio', 'motion', 'captions', 'export', 'settings',
];
function revealInspector59(): void {
  document.body.classList.add('inspector59');
  if (!preferences.layout.panels.inspector) {
    setPanelVisible('inspector', true);
  }
}
/** Select clips and show their properties immediately (5.9). */
function selectAndReveal59(ids: string[]): void {
  if (ids.length === 0) return;
  selectedAssetId = null;
  store.setSession({ selection: ids });
  revealInspector59();
  render();
}
/** Run a command that creates clip(s), then show their properties. */
function runAndSelect59(
  label: string,
  fn: (s: EditorState) => {
    state: EditorState; clipId?: string; clipIds?: string[];
  },
): boolean {
  let ids: string[] = [];
  const ok = run(label, (s) => {
    const result = fn(s);
    ids = result.clipIds ?? (result.clipId ? [result.clipId] : []);
    return result.state;
  });
  if (ok) selectAndReveal59(ids);
  return ok;
}

// ------------------------------------------------- phase-6 clip features
// Core contract (schema v6): Clip.enabled?/mask?/fadeInFrames?/
// fadeOutFrames?/frozen?, Marker.chapter?, mask keyframe props
// maskX/maskY/maskW/maskH/maskFeather. Every write below goes through the
// expanded updateClipProps (mask: null removes the mask) or a core marker
// command, i.e. undoable and validated. Defaults: enabled=true, fades=0,
// frozen=false. Frozen clips hold sourceIn's frame and are silent.
type ClipFeaturePatch = Pick<ClipPatch,
  'enabled' | 'mask' | 'fadeInFrames' | 'fadeOutFrames' | 'frozen'
  | 'sourceIn' | 'sourceOut'>;
type MaskKeyframeProp = 'maskX' | 'maskY' | 'maskW' | 'maskH' | 'maskFeather';

function markerChapter(marker: Marker): boolean { return marker.chapter === true; }
function maskKeyframeTrack(clip: Clip, prop: MaskKeyframeProp): KeyframeTrack {
  return clip.keyframes?.[prop] ?? [];
}

/** Write feature fields on one clip via the expanded updateClipProps. */
function patchClipFeatures(
  label: string, clipId: string, patch: ClipFeaturePatch, coalesceKey?: string,
): boolean {
  const ok = run(label,
    (st) => updateClipProps(st, clipId, patch), coalesceKey);
  // Coalesced slider/field drags announce via the status bar only, so the
  // screen reader is not flooded on every input event.
  if (ok && !coalesceKey) announce(label);
  return ok;
}

/** Apply a feature patch to every selected clip as one undoable step. */
function patchSelectedFeatures(
  label: string,
  makePatch: (clip: Clip) => ClipFeaturePatch | null,
  emptyMessage: string,
): boolean {
  const ids = store.state.session.selection;
  const targets: { clip: Clip; patch: ClipFeaturePatch }[] = [];
  for (const id of ids) {
    const found = findClip(seq(), id);
    if (!found) continue;
    const patch = makePatch(found.clip);
    if (patch) targets.push({ clip: found.clip, patch });
  }
  if (targets.length === 0) {
    setStatus(emptyMessage, true);
    announce(emptyMessage);
    return false;
  }
  const ok = run(label, (st) => {
    let next = st;
    for (const t of targets) {
      next = updateClipProps(next, t.clip.id, t.patch);
    }
    return next;
  });
  if (ok) announce(label);
  return ok;
}

/**
 * Marker edits (label/chapter/delete/add-chapter) as one undoable step.
 * Same draft-clone + validateProject pattern as project renaming; the
 * chapter flag is validated by the v6 schema.
 */
function mutateMarkers(
  label: string,
  fn: (markers: (Marker & { chapter?: boolean })[]) => void,
  coalesceKey?: string,
): boolean {
  const ok = run(label, (st) => {
    const project = clone(st.project);
    const sequence = project.sequences.find((x) => x.id === st.session.activeSequenceId)
      ?? project.sequences[0]!;
    const markers = sequence.markers as (Marker & { chapter?: boolean })[];
    fn(markers);
    markers.sort((a, b) => a.frame - b.frame);
    return { ...st, project: validateProject(project) };
  }, coalesceKey);
  if (ok && !coalesceKey) announce(label); // typing a label must not flood SR
  return ok;
}

/** Toggle chapter flag on the marker at the playhead, or add one there. */
function chapterMarkerAtPlayhead(): void {
  const frame = store.state.session.playheadFrame;
  const existing = seq().markers.find((m) => m.frame === frame);
  if (existing) {
    const label = markerChapter(existing)
      ? 'إلغاء تعليم الفصل' : 'تعليم العلامة كفصل';
    if (run(label, (st) => setMarkerChapter(st, existing.id, !markerChapter(existing)))) {
      announce(label);
    }
    return;
  }
  if (run('علامة فصل عند المؤشر',
    (st) => addMarker(st, frame, '', newId, true))) {
    announce('علامة فصل عند المؤشر');
  }
}

// ---------------------------------------------------------------- render
interface RenderOpts { light?: boolean; skipLibrary?: boolean; skipInspector?: boolean; }

function render(opts: RenderOpts = {}): void {
  const state = store.state;
  const s = seq();
  if (document.activeElement !== ui.projectName) ui.projectName.value = state.project.name;
  ui.dirtyDot.classList.toggle('dirty', store.dirty);
  ui.dirtyDot.title = store.dirty ? 'تغييرات غير محفوظة' : 'لا تغييرات غير محفوظة';
  if (yous && lastDirtySent !== store.dirty) {
    lastDirtySent = store.dirty;
    yous.setDirty(store.dirty);
  }
  ui.btnUndo.disabled = !store.canUndo;
  ui.btnRedo.disabled = !store.canRedo;
  setIconLabel55(ui.btnUndo, 'undo', store.undoLabel ? `تراجع: ${truncate(store.undoLabel, 16)}` : 'تراجع', 15);
  setIconLabel55(ui.btnRedo, 'redo', store.redoLabel ? `إعادة: ${truncate(store.redoLabel, 16)}` : 'إعادة', 15);
  ui.btnUndo.title = store.undoLabel ? `تراجع عن: ${store.undoLabel} (Ctrl+Z)` : 'تراجع (Ctrl+Z)';
  ui.btnRedo.title = store.redoLabel ? `إعادة: ${store.redoLabel} (Ctrl+Y)` : 'إعادة (Ctrl+Y)';
  // 5.4: undo/redo are always visible buttons (top bar) with an accessible
  // name that names the action they will undo/redo; disabled when empty.
  ui.btnUndo.setAttribute('aria-label', store.canUndo
    ? `${t54(ui54Locale, 'app.undo')}: ${store.undoLabel ?? ''} (Ctrl+Z)`
    : t54(ui54Locale, 'app.nothingToUndo'));
  ui.btnRedo.setAttribute('aria-label', store.canRedo
    ? `${t54(ui54Locale, 'app.redo')}: ${store.redoLabel ?? ''} (Ctrl+Y)`
    : t54(ui54Locale, 'app.nothingToRedo'));
  const zoomLabel54 = document.getElementById('ui54-zoom-label');
  if (zoomLabel54) zoomLabel54.textContent = `${zoomPercent54(ppf)}٪`;
  setIconLabel55(ui.btnPlay, playing ? 'pause' : 'play', playing ? 'إيقاف' : 'تشغيل', 16);
  ui.btnSnap.classList.toggle('active', snapEnabled);
  ui.btnSnap.setAttribute('aria-pressed', String(snapEnabled));
  ui.btnLoop.classList.toggle('active', loopEnabled);
  ui.btnLoop.setAttribute('aria-pressed', String(loopEnabled));
  ui.btnSafeArea.classList.toggle('active', safeAreaEnabled);
  ui.btnSafeArea.setAttribute('aria-pressed', String(safeAreaEnabled));
  ui.btnGuides.classList.toggle('active', guidesEnabled);
  ui.btnGuides.setAttribute('aria-pressed', String(guidesEnabled));
  document.querySelectorAll<HTMLButtonElement>('.lib-tab').forEach((b) => {
    const active = b.dataset.lib === libraryTab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
    const active = b.dataset.tool === tool;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
  ui.zoomSlider.setAttribute('aria-valuetext', `${ppf.toFixed(2)} بكسل لكل إطار`);
  const parentBtn = document.getElementById('btn-parent-seq');
  if (parentBtn) parentBtn.hidden = sequenceStack51.length === 0;
  ui.timecode.textContent = formatTimecode(state.session.playheadFrame, s.fps);
  const dur = sequenceDurationFrames(s);
  ui.durationLabel.textContent = `/ ${formatTimecode(dur, s.fps)}`;
  // zoom slider is log-scaled between MIN_PPF..MAX_PPF via clampPpf bounds
  if (document.activeElement !== ui.zoomSlider) {
    ui.zoomSlider.value = String(Math.round(ppfToSlider(ppf)));
  }
  syncHScroll();
  renderPreview();
  drawTimeline();
  if (opts.light) return; // playhead-only change (playback/scrub)
  if (!opts.skipLibrary) renderLibrary();
  updateExportSummary();
  const focusInInspector = ui.inspectorBody.contains(document.activeElement);
  if (!opts.skipInspector && !focusInInspector) renderInspector();
  renderTrackHeaders();
  // 5.4 empty states: timeline overlay + inspector note when nothing is
  // selected (renderInspector leaves the body empty in that case).
  syncUi54EmptyStates();
  if (!ui.colorPanel.hidden) colorPanel.render();
  if (!ui.audioPanel.hidden) audioPanel.render();
  if (!ui.motionPanel.hidden) motionPanel.render();
  if (!ui.captionsPanel.hidden) captionsPanel.render();
  ensureWaveforms();
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

// ---------------------------------------------------------------- 5.4 UI (Path C)
// Visual timeline + usability + Arabic/English. Styles live in styles.css
// (5.6: injected <style> was blocked by CSP style-src 'self' in Electron).


/** Apply the current locale to the document and all 5.4-owned controls. */
function applyUi54Locale(): void {
  document.documentElement.lang = ui54Locale;
  document.documentElement.dir = localeDir(ui54Locale);
  // The timeline never flips: time stays left-to-right in both languages.
  const scroll = document.getElementById('timeline-scroll');
  if (scroll) scroll.dir = 'ltr';
  const footer = document.getElementById('timeline-footer');
  if (footer) footer.dir = 'ltr';
  ui.canvas.dir = 'ltr';
  commandPalette.setLocale(ui54Locale);
  syncUi57Labels(ui54Locale);
  if (panels55Ready) { colorPanel.setLocale(ui54Locale); audioPanel.setLocale(ui54Locale); }
  const langBtn = document.getElementById('ui54-lang-btn');
  if (langBtn) {
    setIconLabel55(langBtn as HTMLButtonElement, 'globe', ui54Locale === 'ar' ? 'EN' : 'عربي', 15);
    langBtn.setAttribute('aria-label', t54(ui54Locale, 'app.languageSwitch'));
    langBtn.title = t54(ui54Locale, 'app.languageSwitch');
  }
  const tourBtn = document.getElementById('ui54-tour-btn');
  if (tourBtn) setIconLabel55(tourBtn as HTMLButtonElement, 'sparkles', t54(ui54Locale, 'onboarding.reopen'), 15);
  syncShell56Labels();
}

function setUi54Locale(next: Ui54Locale): void {
  ui54Locale = next;
  try {
    window.localStorage.setItem(UI54_LOCALE_KEY, next);
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
  syncUiState58({ locale: next });
  applyUi54Locale();
  setStatus(next === 'ar' ? t54('ar', 'app.languageSwitchedAr') : t54('en', 'app.languageSwitchedEn'));
  render();
}

/** Repair any interactive button that has no accessible name (5.4 audit). */
function auditUi54Buttons(): number {
  const probes = [...document.querySelectorAll('button')].map((b) => ({
    el: b,
    text: b.textContent ?? '',
    title: b.title,
    ariaLabel: b.getAttribute('aria-label') ?? undefined,
  }));
  const { missing } = auditAccessibleNames54(probes);
  for (const i of missing) {
    const probe = probes[i]!;
    const fallback = (probe.title || probe.text || probe.el.id || 'button').trim();
    probe.el.setAttribute('aria-label', fallback);
  }
  return missing.length;
}

// ---------------------------------------------------------- empty states
let ui54TimelineEmpty: HTMLElement | null = null;

function buildUi54TimelineEmpty(): void {
  const state = emptyState54('timeline');
  const overlay = el('div', 'ui54-empty-overlay');
  overlay.hidden = true;
  overlay.setAttribute('role', 'status');
  const title = el('h3', undefined, t54(ui54Locale, state.titleKey));
  const body = el('p', undefined, t54(ui54Locale, state.bodyKey));
  const actions = el('div', 'ui54-empty-actions');
  const importBtn = button(t54(ui54Locale, 'empty.timeline.import'),
    t54(ui54Locale, 'empty.timeline.import'), () => executeCommand('project.import'));
  const trackBtn = button(t54(ui54Locale, 'empty.timeline.addTrack'),
    t54(ui54Locale, 'empty.timeline.addTrack'), () => executeCommand('track.addVideo'));
  actions.append(importBtn, trackBtn);
  overlay.append(title, body, actions);
  ui.canvasWrap.append(overlay);
  ui54TimelineEmpty = overlay;
}

function syncUi54EmptyStates(): void {
  const totalClips = seq().tracks.reduce((n, t) => n + t.clips.length, 0);
  if (ui54TimelineEmpty) ui54TimelineEmpty.hidden = totalClips > 0;
  // Inspector: renderInspector leaves the body empty with no selection.
  if (ui.inspectorBody.childElementCount === 0
    && !ui.inspectorBody.querySelector('.ui54-empty-note')) {
    const state = emptyState54('inspector');
    const note = el('div', 'ui54-empty-note');
    const title = el('b', undefined, t54(ui54Locale, state.titleKey));
    note.append(title, document.createTextNode(t54(ui54Locale, state.bodyKey)));
    ui.inspectorBody.append(note);
  }
}

// ---------------------------------------------------------- shortcuts dialog
function openShortcutsDialog54(): void {
  document.querySelector('.ui54-shortcuts-overlay')?.remove();
  const overlay = el('div', 'ui54-shortcuts-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t54(ui54Locale, 'shortcuts.title'));
  const dialog = el('div', 'ui54-shortcuts-dialog');
  const title = el('h2', undefined, t54(ui54Locale, 'shortcuts.title'));
  const sub = el('p', 'hint', t54(ui54Locale, 'shortcuts.subtitle'));
  dialog.append(title, sub);
  // Real bindings from the registry + the user's overrides.
  const byCategory = new Map<string, CommandDefinition[]>();
  for (const def of COMMAND_DEFINITIONS) {
    const list = byCategory.get(def.categoryAr) ?? [];
    list.push(def);
    byCategory.set(def.categoryAr, list);
  }
  for (const [category, defs] of byCategory) {
    dialog.append(el('div', 'ui54-shortcut-cat', category));
    for (const def of defs) {
      const row = el('div', 'ui54-shortcut-row');
      const name = el('span', 'ui54-shortcut-title',
        ui54Locale === 'ar' ? def.titleAr : def.titleEn);
      const binding = effectiveBinding(def, preferences.shortcuts);
      const kbd = el('kbd', undefined,
        binding ? formatBinding(binding) : t54(ui54Locale, 'shortcuts.noBinding'));
      kbd.dir = 'ltr';
      row.append(name, kbd);
      dialog.append(row);
    }
  }
  const close = button(t54(ui54Locale, 'shortcuts.close'),
    t54(ui54Locale, 'shortcuts.close'), () => overlay.remove());
  close.classList.add('ui54-primary');
  dialog.append(close);
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  // 5.7 fix: Escape closes the dialog (it did nothing before).
  overlay.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); overlay.remove(); }
  });
  document.body.append(overlay);
  close.focus();
}


// ------------------------------------------------- 5.9 about the developer
// Developer info carried over exactly from 4.4.5 (openAbout/US_SOC):
// same bio, avatar, logo, seven social links with their handles,
// URLs, brand colors and icons, and the rights line. Only the chrome
// follows the current neutral identity, and the version shown comes
// from the app itself (diagnostics), so it reads 5.9.0 once integrated.
const DEVELOPER_SOCIAL59: readonly [string, string, string, string, string][] = [
  ['تليجرام', '@ASEEL_YOUS', 'https://t.me/ASEEL_YOUS', '#229ED9', '<path d="M21.9 4.1 2.7 11.5c-.9.4-.9 1.1-.2 1.3l4.9 1.5 1.9 5.8c.2.6.4.8.9.8.4 0 .6-.2.9-.5l2.4-2.3 4.9 3.6c.9.5 1.5.2 1.8-.8l3.2-15.2c.3-1.3-.5-1.9-1.5-1.5zM8.8 13.4l9.6-6c.5-.3.9-.1.5.2l-7.800 7.100-.3 3.300z" fill="currentColor"/>'],
  ['إنستغرام', '@aseel_yous', 'https://www.instagram.com/aseel_yous', 'linear-gradient(45deg,#f9a63b,#e1306c 50%,#7b3fe4)', '<rect x="3.500" y="3.500" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.300" cy="6.700" r="1.200" fill="currentColor"/>'],
  ['واتساب', '+97733443846', 'https://wa.me/97733443846', '#25D366', '<path d="M20.500 3.500A11.900 11.900 0 0 0 12.100 0C5.500 0 .100 5.400 .100 12c0 2.100.500 4.200 1.500 6L0 24l6.100-1.600A11.900 11.900 0 0 0 12 24h.100C18.700 24 24 18.600 24 12c0-3.200-1.200-6.200-3.500-8.500zM12.100 21.900c-1.900 0-3.800-.500-5.400-1.500l-.400-.200-3.600 1 1-3.500-.200-.400A9.800 9.800 0 0 1 2.600 12c0-5.300 4.300-9.600 9.600-9.600 2.600 0 5 1 6.800 2.800a9.600 9.600 0 0 1 2.800 6.800c-.100 5.400-4.400 9.900-9.700 9.900z" fill="currentColor"/><path d="M17.600 14.600c-.300-.200-1.700-.900-2-.900-.300-.100-.500-.200-.700.200-.200.300-.800.900-1.1-.200.100-.400.100-.700 0-.300-.200-1.200-.400-2.300-1.400-.800-.700-1.300-1.500-1.500-1.800-.200-.300 0-.500.100-.700.100-.100.300-.300.300-.500.100-.200 0-.400 0-.600 0-.200-.100-.500-.800-1.100-1.100-.300-.300-.600-.300-.800-.300h-.600c-.200 0-.600.200-.900.500-.300.300-1.200 1.100-1.200 2.700s1.200 3.100 1.400 3.300c.200.200 2.300 3.600 5.600 5 .800.300 1.400.500 1.900.600.800.300 1.500.200 2.100.100.600-.100 1.700-.700 1.900-1.400.200-.700.200-1.300.100-1.400-.100-.200-.300-.300-.600-.400z" fill="#fff"/>'],
  ['يوتيوب', '@ASEEL_YOUS', 'https://www.youtube.com/@ASEEL_YOUS', '#FF0000', '<rect x="2" y="5" width="20" height="14" rx="4.500" fill="currentColor"/><path d="M10 9l5.500 3-5.500 3z" fill="#FF0000"/>'],
  ['تيك توك', '@ASEEL_YOUS', 'https://www.tiktok.com/@ASEEL_YOUS', '#111', '<path d="M16.600 3c.3 2.300 1.600 3.700 3.900 3.900v3c-1.400.1-2.700-.4-3.900-1.200v6.200c0 3.400-2.500 5.600-5.500 5.600-3.200 0-5.400-2.500-5.400-5.400 0-3.300 2.800-5.700 6.200-5.300v3.100c-1.700-.4-3 .6-3 2.100 0 1.200.9 2.200 2.200 2.200 1.400 0 2.200-1 2.200-2.400V3z" fill="currentColor"/>'],
  ['منصة إكس', '@ASEEL_YOUS', 'https://x.com/ASEEL_YOUS', '#14171a', '<path d="M17.500 3h3.100l-6.800 7.700L22 21h-6.200l-4.900-6.300L5.300 21H2.200l7.200-8.300L2 3h6.400l4.400 5.800zm-1.100 16.200h1.700L7.700 4.700H5.900z" fill="currentColor"/>'],
  ['فيسبوك', 'ASEEL_YOUS', 'https://Fb.com/ASEEL_YOUS', '#1877F2', '<path d="M14 8V6.500c0-.7.2-1.100 1.200-1.100H17V2.200C16.700 2.100 15.700 2 14.600 2 12.100 2 10.400 3.500 10.400 6.200V8H7.500v3.400h2.900V22H14V11.400h2.700l.4-3.400z" fill="currentColor"/>'],
];

const assetUrl59 = (rel: string): string => new URL(`../assets/${rel}`, import.meta.url).href;

function openAboutDeveloper59(): void {
  document.querySelector('.about59-overlay')?.remove();
  const overlay = el('div', 'ui54-shortcuts-overlay about59-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'عن المطوّر');
  const dialog = el('div', 'ui54-shortcuts-dialog about59');
  const head = el('div', 'about59-head');
  const logo = el('img', 'about59-logo');
  logo.src = assetUrl59('yous-pro-studio.png');
  logo.alt = '';
  const headText = el('div');
  headText.append(el('h2', undefined, 'Yous Pro Studio'),
    el('p', 'hint', 'برنامج مونتاج وموشن احترافي'));
  head.append(logo, headText);
  const dev = el('div', 'about59-dev');
  const avatar = el('img', 'about59-avatar');
  avatar.src = assetUrl59('developer-avatar.png');
  avatar.alt = 'صورة المطوّر ASEEL YOUS';
  const devCopy = el('div', 'about59-copy');
  devCopy.append(el('b', undefined, 'نبذة عن المطوّر'),
    el('p', undefined, 'ASEEL YOUS — مطوّر Yous Pro Studio. صُمّم البرنامج ليجمع المونتاج والموشن جرافيك وشاشات التقسيم والصوت الاحترافي في أداة واحدة عربية سهلة الاستخدام. تابعني على المنصات أدناه لآخر التحديثات والأدوات الجديدة والتواصل المباشر.'));
  dev.append(avatar, devCopy);
  const grid = el('div', 'about59-soc');
  for (const [name, handle, url, bg, icon] of DEVELOPER_SOCIAL59) {
    const badge = el('span', 'about59-badge');
    badge.style.background = bg;
    const svgDoc = new DOMParser().parseFromString(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`,
      'image/svg+xml');
    badge.append(document.importNode(svgDoc.documentElement, true));
    const text = el('span', 'about59-tx');
    text.append(el('b', undefined, name), el('small', undefined, handle));
    const copy = el('button', 'about59-copy-btn', 'نسخ');
    copy.type = 'button';
    copy.title = 'نسخ الرابط';
    copy.addEventListener('click', (ev) => {
      ev.stopPropagation();
      void navigator.clipboard?.writeText(url)
        .then(() => setStatus('نُسخ الرابط'))
        .catch(() => setStatus(url));
    });
    const link = el('a', 'about59-link');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = url;
    link.append(badge, text, copy);
    link.addEventListener('click', (ev) => {
      // Electron: open through the allowlisted IPC, never navigate.
      if (yous?.openExternal) {
        ev.preventDefault();
        void yous.openExternal(url);
      }
    });
    grid.append(link);
  }
  const version = el('div', 'about59-ver',
    `Yous Pro Studio © ${new Date().getFullYear()} — جميع الحقوق محفوظة للمطوّر`);
  const versionLine = el('div', 'about59-ver');
  const brandVer = document.querySelector('.brand-ver55')?.textContent?.trim();
  versionLine.textContent = brandVer ? `الإصدار ${brandVer}` : '';
  void yous?.getDiagnostics?.()
    .then((info) => {
      if (info?.appVersion) versionLine.textContent = `الإصدار ${info.appVersion}`;
    })
    .catch(() => undefined);
  const close = button('إغلاق', 'إغلاق', () => overlay.remove());
  close.classList.add('ui54-primary');
  dialog.append(head, dev, grid, versionLine, version, close);
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  overlay.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); overlay.remove(); }
  });
  document.body.append(overlay);
  close.focus();
}

// ---------------------------------------------------------- clip context menu
let ui54ContextMenu: HTMLElement | null = null;

function closeClipContextMenu54(): void {
  ui54ContextMenu?.remove();
  ui54ContextMenu = null;
}

function showClipContextMenu54(clientX: number, clientY: number): void {
  closeClipContextMenu54();
  const menu = el('div', 'ui54-context-menu');
  menu.style.maxHeight = 'min(78vh, 640px)';
  menu.style.overflowY = 'auto';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', t54(ui54Locale, 'menu.clipTitle'));
  const selected = store.state.session.selection;
  const found = selectedClip();
  const items = contextMenuItems56({
    hasSelection: selected.length > 0,
    selectionCount: selected.length,
    // Paste stays enabled: the real paste handler reports an empty
    // clipboard itself (copy may have happened via Ctrl+C or another app).
    canPaste: true,
    hasCompound: Boolean(found?.clip.sequenceId),
    hasPreviousClip: Boolean(found && found.track.clips.some(
      (c) => c.id !== found.clip.id
        && c.startFrame + clipDurationFrames(c) <= found.clip.startFrame)),
  });
  let lastGroup = '';
  for (const item of items) {
    if (item.groupKey !== lastGroup) {
      lastGroup = item.groupKey;
      const groupHead = el('div', 'ui56-menu-group', t54(ui54Locale, item.groupKey));
      groupHead.style.padding = '7px 10px 3px';
      groupHead.style.fontSize = '11.5px';
      groupHead.style.fontWeight = '700';
      groupHead.style.color = 'var(--muted, #9aa1b5)';
      menu.append(groupHead);
    }
    const def = item.commandId
      ? COMMAND_DEFINITIONS.find((d) => d.id === item.commandId) : undefined;
    const binding = def ? effectiveBinding(def, preferences.shortcuts) : null;
    const shortcut = binding ? formatBinding(binding) : null;
    const label = t54(ui54Locale, item.labelKey);
    const b = button('', menuItemLabel56(label, shortcut), () => {
      closeClipContextMenu54();
      if (item.quickAction === 'addText') addTextPreset('free');
      else if (item.quickAction === 'quickTransition') {
        applyTransitionType('cross-dissolve');
      } else executeCommand(item.commandId);
    });
    b.style.display = 'flex';
    b.style.alignItems = 'center';
    b.style.gap = '10px';
    const labelSpan = el('span', 'ui56-menu-label', label);
    labelSpan.style.flex = '1';
    labelSpan.style.textAlign = 'start';
    b.append(labelSpan);
    if (shortcut) {
      const kbd = el('kbd', undefined, shortcut);
      kbd.dir = 'ltr';
      kbd.style.fontFamily = 'Consolas, monospace';
      kbd.style.fontSize = '11px';
      kbd.style.color = 'var(--muted, #9aa1b5)';
      kbd.style.border = '1px solid var(--border, #33384a)';
      kbd.style.borderRadius = '4px';
      kbd.style.padding = '1px 5px';
      b.append(kbd);
    }
    b.setAttribute('aria-label', menuItemLabel56(label, shortcut));
    b.setAttribute('role', 'menuitem');
    b.disabled = item.disabled;
    if (item.danger) b.classList.add('danger');
    menu.append(b);
  }
  document.body.append(menu);
  // Clamp inside the viewport so the menu is never cut off.
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(clientX, window.innerWidth - rect.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(clientY, window.innerHeight - rect.height - 4))}px`;
  ui54ContextMenu = menu;
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
}

// ---------------------------------------------------------- 5.4 controls
const onboardingTour54 = new OnboardingTour54({
  locale: () => ui54Locale,
  onDone: () => setStatus(t54(ui54Locale, 'app.ready')),
});

function initUi54Controls(): void {
    // Language toggle in the top bar (instant, no restart).
  const topActions = document.querySelector('.top-actions');
  if (topActions && !document.getElementById('ui54-lang-btn')) {
    const langBtn = iconButton('globe', ui54Locale === 'ar' ? 'EN' : 'عربي',
      t54(ui54Locale, 'app.languageSwitch'), () => setUi54Locale(otherLocale(ui54Locale)));
    langBtn.id = 'ui54-lang-btn';
    langBtn.type = 'button';
    // 5.6: language lives in the More menu with the other utilities.
    langBtn.setAttribute('role', 'menuitem');
    (document.getElementById('top-more-menu56') ?? topActions).append(langBtn);
  }
  // Zoom - / % / + next to the zoom slider (buttons + slider + shortcuts).
  const toolbar = document.getElementById('timeline-toolbar');
  const zoomSlider = document.getElementById('zoom-slider');
  if (toolbar && zoomSlider && !document.getElementById('ui54-zoom-out')) {
    const group = el('span', 'ui54-zoom-group');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t54(ui54Locale, 'timeline.zoomLevel'));
    const out = button('-', t54(ui54Locale, 'timeline.zoomOut'), () => executeCommand('view.zoomOut'));
    out.id = 'ui54-zoom-out';
    out.setAttribute('aria-label', t54(ui54Locale, 'timeline.zoomOut'));
    const label = el('span', undefined, `${zoomPercent54(ppf)}٪`);
    label.id = 'ui54-zoom-label';
    label.setAttribute('aria-label', t54(ui54Locale, 'timeline.zoomLevel'));
    const inn = button('+', t54(ui54Locale, 'timeline.zoomIn'), () => executeCommand('view.zoomIn'));
    inn.id = 'ui54-zoom-in';
    inn.setAttribute('aria-label', t54(ui54Locale, 'timeline.zoomIn'));
    group.append(out, label, inn);
    const zoomLabel = toolbar.querySelector('.zoom-label');
    toolbar.insertBefore(group, zoomLabel ?? zoomSlider);
  }
  // Tour button at the end of the timeline toolbar. (5.9: the
  // shortcuts button left this bar at the user's request; the dialog
  // itself stays reachable with the ? key and the command palette.)
  if (toolbar && !document.getElementById('ui54-tour-btn')) {
    const tourBtn = iconButton('sparkles', t54(ui54Locale, 'onboarding.reopen'),
      t54(ui54Locale, 'onboarding.reopen'),
      () => onboardingTour54.show(window.localStorage, true));
    tourBtn.id = 'ui54-tour-btn';
    tourBtn.type = 'button';
    toolbar.append(tourBtn);
  }
  // 5.6 lane C: one-click basic tasks in the timeline toolbar (text and
  // transition used to need a library-tab trip). Two small buttons, also
  // present in Simple density; the library tabs keep every preset/type.
  if (toolbar && !document.getElementById('ui56-quick-text')) {
    const quickText = button(t54(ui54Locale, 'timeline.quickText'),
      t54(ui54Locale, 'timeline.quickTextHint'), () => addTextPreset('free'));
    quickText.id = 'ui56-quick-text';
    quickText.classList.add('ui56-quick-btn');
    quickText.style.minHeight = '23px';
    quickText.style.fontWeight = '600';
    quickText.setAttribute('aria-label', t54(ui54Locale, 'menu.addText'));
    const quickTransition = button(t54(ui54Locale, 'timeline.quickTransition'),
      t54(ui54Locale, 'timeline.quickTransitionHint'),
      () => applyTransitionType('cross-dissolve'));
    quickTransition.id = 'ui56-quick-transition';
    quickTransition.classList.add('ui56-quick-btn');
    quickTransition.style.minHeight = '23px';
    quickTransition.style.fontWeight = '600';
    quickTransition.setAttribute('aria-label',
      t54(ui54Locale, 'menu.quickTransition'));
    const toolGroup = toolbar.querySelector('.tool-group');
    toolGroup?.after(quickText, quickTransition);
  }
  // Tool buttons: real explanation + live shortcut in the tooltip.
  document.querySelectorAll<HTMLButtonElement>('.tool-btn[data-tool]')
    .forEach((btn) => {
      const tip = toolTooltip55(btn.dataset.tool ?? '');
      if (!tip) return;
      const def = COMMAND_DEFINITIONS.find((d) => d.id === tip.commandId);
      const binding = def ? effectiveBinding(def, preferences.shortcuts) : null;
      btn.title = menuItemLabel56(
        `${t54(ui54Locale, tip.titleKey)} — ${t54(ui54Locale, tip.bodyKey)}`,
        binding ? formatBinding(binding) : null);
      btn.setAttribute('aria-label', t54(ui54Locale, tip.titleKey));
    });
  buildUi54TimelineEmpty();
  // Clip context menu (right-click on the timeline canvas).
  ui.canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const rect = ui.canvas.getBoundingClientRect();
    const hit = hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
    if (hit?.clip && !store.state.session.selection.includes(hit.clip.id)) {
      store.setSession({ selection: [hit.clip.id] });
      // 5.9: right-clicking an element shows its properties too
      // (without moving the playhead — it is a menu gesture).
      revealInspector59();
      render();
    }
    showClipContextMenu54(ev.clientX, ev.clientY);
  });
  document.addEventListener('pointerdown', (ev) => {
    if (ui54ContextMenu && !ui54ContextMenu.contains(ev.target as Node)) {
      closeClipContextMenu54();
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && ui54ContextMenu) closeClipContextMenu54();
    if (ev.key === '?' && !(ev.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]')) {
      ev.preventDefault();
      openShortcutsDialog54();
    }
  });
  applyUi54Locale();
  const repaired = auditUi54Buttons();
  if (repaired > 0) console.info(`[ui54] repaired ${repaired} buttons without accessible names`);
}

// ---------------------------------------------------------- 5.5 shell
let motionPref55: MotionPref55 = loadMotionPref55(localStorage);

// ---------------------------------------------------------- 5.6 shell
// Simple/Advanced density (localStorage, like theme/motion). Switching
// only changes chrome — project, selection and playhead are untouched.
let density56: WorkspaceDensity56 = loadDensity56(localStorage);
applyDensity56(density56);

/** Compact built-in preset sizes so the preview starts larger (5.6).
 * Custom/user layouts pass through untouched; dragging a splitter
 * marks the layout custom, restoring full size control. */
function normalizePreferences56(prefs: Preferences): Preferences {
  const sizes = compactPresetSizes56(prefs.activeWorkspace, prefs.layout.sizes);
  if (sizes.libraryWidth === prefs.layout.sizes.libraryWidth
    && sizes.inspectorWidth === prefs.layout.sizes.inspectorWidth
    && sizes.timelineHeight === prefs.layout.sizes.timelineHeight
    && sizes.drawerHeight === prefs.layout.sizes.drawerHeight) return prefs;
  return { ...prefs, layout: { ...prefs.layout, sizes } };
}

/** Apply layout, with Simple-density caps as a visual overlay only
 * (stored sizes survive, so Advanced restores them exactly). */
function applyLayout56(prefs: Preferences): PanelId[] {
  if (density56 !== 'simple') return applyLayout(prefs);
  // 5.9: the timeline height is the user's (splitter drag / arrows) in
  // Simple too — capping it here made dragging look broken. Side panels
  // keep their Simple caps; the stored sizes still survive untouched.
  const capped = capSizes56(prefs.layout.sizes, SIMPLE_CAPS56);
  return applyLayout({
    ...prefs,
    layout: { ...prefs.layout,
      sizes: { ...capped, timelineHeight: prefs.layout.sizes.timelineHeight } },
  });
}

function syncDensity56Buttons(): void {
  for (const [id, value] of [
    ['btn-density-simple56', 'simple'],
    ['btn-density-advanced56', 'advanced'],
  ] as const) {
    document.getElementById(id)?.setAttribute(
      'aria-pressed', String(density56 === value));
  }
}

function setDensity56(next: WorkspaceDensity56): void {
  density56 = next;
  saveDensity56(localStorage, next);
  syncUiState58({ density: next });
  applyDensity56(next);
  syncDensity56Buttons();
  applyLayout56(preferences);
  render({ light: true });
  setStatus(t54(ui54Locale,
    next === 'simple' ? 'shell56.simpleOn' : 'shell56.advancedOn'));
}

/** Bilingual labels for the 5.6 shell controls (instant locale switch). */
function syncShell56Labels(): void {
  const simple = document.getElementById('btn-density-simple56') as HTMLButtonElement | null;
  if (simple) {
    setIconLabel55(simple, 'sparkles', t54(ui54Locale, 'shell56.simple'), 15);
    simple.title = t54(ui54Locale, 'shell56.simpleHint');
  }
  const advanced = document.getElementById('btn-density-advanced56') as HTMLButtonElement | null;
  if (advanced) {
    setIconLabel55(advanced, 'sliders', t54(ui54Locale, 'shell56.advanced'), 15);
    advanced.title = t54(ui54Locale, 'shell56.advancedHint');
  }
  const more = document.getElementById('btn-top-more56') as HTMLButtonElement | null;
  if (more) {
    setIconLabel55(more, 'chevronDown', t54(ui54Locale, 'shell56.more'), 15);
    more.title = t54(ui54Locale, 'shell56.moreHint');
  }
  const menu = document.getElementById('top-more-menu56');
  menu?.setAttribute('aria-label', t54(ui54Locale, 'shell56.moreHint'));
  for (const [id, key] of [
    ['btn-panel-library56', 'shell56.toggleLibrary'],
    ['btn-panel-inspector56', 'shell56.toggleInspector'],
    ['btn-panel-timeline56', 'shell56.toggleTimeline'],
  ] as const) {
    const btn = document.getElementById(id) as HTMLButtonElement | null;
    if (btn) {
      setIconLabel55(btn, 'eye', t54(ui54Locale, key), 15);
      btn.title = t54(ui54Locale, key);
    }
  }
  const bannerClose = document.getElementById('btn-electron-warning-close');
  if (bannerClose) {
    bannerClose.setAttribute('aria-label', t54(ui54Locale, 'shell56.bannerClose'));
    bannerClose.title = t54(ui54Locale, 'shell56.bannerClose');
  }
  const bannerText = document.getElementById('electron-warning-text');
  // The browser-trial build owns its (more detailed) banner text.
  if (bannerText && bannerText.dataset.trial56 !== '1') {
    bannerText.textContent = t54(ui54Locale, 'shell56.bannerText');
  }
  for (const [id, key] of [
    ['btn-library-collapse56', 'shell56.collapseLibrary'],
    ['btn-inspector-collapse56', 'shell56.collapseInspector'],
  ] as const) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.setAttribute('aria-label', t54(ui54Locale, key));
      btn.title = t54(ui54Locale, key);
    }
  }
  syncDensity56Buttons();
}

/** Effective UI-motion state -> body class + toggle button chrome. */
function syncMotion55(): boolean {
  const enabled = motionEnabled55(
    motionPref55, osPrefersReducedMotion55(), preferences.reduceMotion);
  applyMotion55(enabled);
  const btn = document.getElementById('btn-motion55') as HTMLButtonElement | null;
  if (btn) {
    btn.setAttribute('aria-pressed', String(enabled));
    btn.classList.toggle('active', enabled);
    btn.title = enabled
      ? 'حركات الواجهة: مفعّلة — انقر للتعطيل'
      : 'حركات الواجهة: معطّلة — انقر للتفعيل (يحترم إعداد تقليل الحركة في النظام)';
  }
  return enabled;
}

/** Mode segmented control (مونتاج/ألوان/صوت/مؤثرات) over real presets. */
function renderModeBar55(): void {
  const bar = document.getElementById('mode-bar');
  if (!bar) return;
  const current = modeForWorkspace55(preferences.activeWorkspace);
  bar.replaceChildren();
  for (const mode of WORK_MODES55) {
    const btn = iconButton(mode.icon, mode.nameAr,
      `وضع ${mode.nameAr} (${mode.nameEn}) — تخطيط ولوحات هذا الوضع`,
      () => executeCommand(mode.commandId));
    btn.classList.add('mode-btn55');
    btn.dataset.mode = mode.id;
    btn.setAttribute('aria-label', mode.nameAr);
    const active = current === mode.id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    bar.append(btn);
  }
  if (current === null) {
    const custom = el('span', 'mode-custom55', 'مخصص');
    custom.title = 'تخطيط مخصص أو مساحة مستخدم — اختر وضعاً للعودة إلى تخطيط جاهز';
    bar.append(custom);
  }
}

/** Fullscreen chrome sync (button icon/label follow the real state). */
function syncFullscreen55(): void {
  const btn = document.getElementById('btn-fullscreen55') as HTMLButtonElement | null;
  if (!btn) return;
  const active = isFullscreen55();
  setIconLabel55(btn, active ? 'fullscreenExit' : 'fullscreen',
    active ? 'خروج من ملء الشاشة' : 'ملء الشاشة', 15);
  btn.setAttribute('aria-pressed', String(active));
}

async function toggleFullscreen55(): Promise<void> {
  try {
    const result = await togglePreviewFullscreen55(ui.previewStage);
    if (result === 'unsupported') {
      setStatus('ملء الشاشة غير مدعوم في هذه البيئة', true);
    } else {
      setStatus(result === 'entered'
        ? 'معاينة بملء الشاشة — Esc للخروج' : 'خرجت من ملء الشاشة');
    }
  } catch (e) {
    setStatus(`تعذّر ملء الشاشة: ${errText(e)}`, true);
  }
  syncFullscreen55();
}

/** Brand/start logos + static icon decoration + 5.5 control wiring. */
function initUi55Shell(): void {
  const brand = document.getElementById('brand-logo');
  if (brand) brand.replaceChildren(logoImg55(34, 'brand'));
  const startLogo = document.getElementById('start-logo');
  if (startLogo) startLogo.replaceChildren(logoImg55(92, 'start'));
  decorateIcons55(document);
  renderModeBar55();
  syncMotion55();
  syncFullscreen55();
  document.addEventListener('fullscreenchange', syncFullscreen55);
  // 5.6: More menu (original buttons), Simple/Advanced, banner close,
  // panel toggles + panel-head collapse — all real commands/actions.
  const moreBtn = byId<HTMLButtonElement>('btn-top-more56');
  const moreMenu = document.getElementById('top-more-menu56');
  if (moreBtn && moreMenu) initTopMenu56(moreBtn, moreMenu);
  on('btn-density-simple56', () => setDensity56('simple'));
  on('btn-workspace57', () => toggleUi57('btn-workspace57'));
  const trackSize = document.getElementById('track-size57') as HTMLSelectElement | null;
  trackSize?.addEventListener('change', () => {
    setAllTrackHeights57(trackSize.value);
    trackSize.selectedIndex = 0;
  });
  on('btn-density-advanced56', () => setDensity56('advanced'));
  on('btn-electron-warning-close', () => {
    saveBannerDismissed56(localStorage, true);
    syncUiState58({ bannerDismissed: true });
    ui.electronWarning.hidden = true;
    setStatus(t54(ui54Locale, 'shell56.bannerDismissed'));
  });
  on('btn-panel-library56', () => executeCommand('panel.toggleLibrary'));
  on('btn-panel-inspector56', () => executeCommand('panel.toggleInspector'));
  on('btn-panel-timeline56', () => executeCommand('panel.toggleTimeline'));
  on('btn-library-collapse56', () => executeCommand('panel.toggleLibrary'));
  on('btn-inspector-collapse56', () => executeCommand('panel.toggleInspector'));
  applyDensity56(density56);
  syncShell56Labels();
}

/** Show the first-run tour once; safe to call on every launch. */
function maybeShowOnboarding54(): void {
  try {
    // Lane A owns the start screen (ui54-start.ts): if it is visible on
    // this launch, do not stack a second overlay on top of it — the tour
    // is not marked seen, so it shows on a later launch instead. The
    // toolbar «جولة تعريفية» button always reopens it on demand.
    if (startScreen54?.visible) return;
    if (shouldShowOnboarding54(readOnboardingSeen54(window.localStorage))) {
      onboardingTour54.show(window.localStorage);
    }
  } catch {
    // Storage unavailable: skip the tour rather than failing startup.
  }
}
const LOG_MIN = Math.log(0.02), LOG_MAX = Math.log(40);
function ppfToSlider(v: number): number { return ((Math.log(clampPpf(v)) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 1000; }
function sliderToPpf(v: number): number { return clampPpf(Math.exp(LOG_MIN + (v / 1000) * (LOG_MAX - LOG_MIN))); }

function visibleFrames(): number { return ui.canvasWrap.clientWidth / ppf; }
function maxViewStart(): number {
  return Math.max(0, sequenceDurationFrames(seq()) + fps() * 10 - visibleFrames());
}
function syncHScroll(): void {
  viewStartFrame = Math.min(Math.max(0, viewStartFrame), Math.max(maxViewStart(), viewStartFrame));
  ui.hScroll.max = String(Math.ceil(Math.max(maxViewStart(), viewStartFrame)));
  if (document.activeElement !== ui.hScroll) ui.hScroll.value = String(Math.round(viewStartFrame));
}

// ---------------------------------------------------------------- library
const KIND_AR: Record<MediaAsset['kind'], string> = { video: 'فيديو', audio: 'صوت', image: 'صورة' };
const STATE_AR: Record<MediaAsset['state'], string> = {
  online: 'متصل', offline: 'غير متصل', unsupported: 'غير مدعوم',
};

function assetMeta(a: MediaAsset): string {
  const parts: string[] = [KIND_AR[a.kind]];
  if (a.probe.width && a.probe.height) parts.push(`${a.probe.width}×${a.probe.height}`);
  if (a.probe.durationSec !== undefined) parts.push(formatTimecode(a.probe.durationSec * fps(), seq().fps));
  if (a.probe.videoCodec) parts.push(a.probe.videoCodec);
  if (a.probe.audioCodec) parts.push(a.probe.audioCodec);
  if (a.probe.channels) parts.push(`${a.probe.channels} قناة`);
  return parts.join(' · ');
}

// 5.4 Lane A: the media tab is rendered by Library54 (ui54-library.ts) —
// grid/list, virtualized rows, real thumbnails/waveforms, search/filter.
// The host below is the only place that touches main.ts caches / the bridge.
function renderMediaLibrary(): void {
  if (!library54) {
    ui.libraryList.replaceChildren();
    return;
  }
  library54.setFilters({
    query: ui.librarySearch.value,
    category: parseLibraryCategory(ui.libraryCategory.value),
  });
  syncLibraryViewButtons();
}

/** Keep the Grid/List toggle buttons in sync with the library view mode. */
function syncLibraryViewButtons(): void {
  const grid = document.getElementById('btn-lib-grid');
  const list = document.getElementById('btn-lib-list');
  const mode = library54?.view ?? 'grid';
  grid?.setAttribute('aria-pressed', String(mode === 'grid'));
  list?.setAttribute('aria-pressed', String(mode === 'list'));
}


// ---------------------------------------------------------------- library (phase 3)
const TEXT_PRESETS: { id: string; name: string; desc: string; text: string;
  style: Partial<TextStyle>; y: number }[] = [
  { id: 'title', name: 'عنوان رئيسي', desc: 'خط Cairo عريض كبير في المنتصف', text: 'عنوان رئيسي',
    style: { fontSize: 110, boxWidth: 1400, boxHeight: 220 }, y: 0 },
  { id: 'lower', name: 'شريط سفلي', desc: 'اسم على خلفية داكنة أسفل الشاشة', text: 'الاسم هنا',
    style: { fontSize: 54, align: 'start', boxWidth: 800, boxHeight: 100,
      backgroundColor: '#0f172a', backgroundOpacity: 0.85, padding: 22 }, y: 380 },
  { id: 'quote', name: 'اقتباس أميري', desc: 'خط Amiri كلاسيكي', text: '«نص الاقتباس هنا»',
    style: { fontFamily: 'Amiri', fontSize: 68, boxWidth: 1100, boxHeight: 260 }, y: 0 },
  { id: 'free', name: 'نص حر', desc: 'صندوق نص قابل للتحرير بالكامل', text: 'اكتب هنا',
    style: { fontSize: 64, boxWidth: 900, boxHeight: 200 }, y: 0 },
];
const TRANSITION_DEFS: { type: TransitionIn['type']; name: string; desc: string }[] = [
  { type: 'cross-dissolve', name: 'تلاشٍ متقاطع', desc: 'يمزج المقطعين تدريجياً' },
  { type: 'fade-black', name: 'تلاشٍ إلى الأسود', desc: 'يخفت للأسود ثم يظهر التالي' },
  { type: 'fade-white', name: 'تلاشٍ إلى الأبيض', desc: 'يخفت للأبيض ثم يظهر التالي' },
  { type: 'wipe', name: 'مسح Wipe', desc: 'يكشف المقطع التالي بحافة متحركة' },
  { type: 'slide', name: 'انزلاق Slide', desc: 'يدفع المقطع السابق خارجاً' },
  { type: 'zoom', name: 'تكبير Zoom', desc: 'يقترب التالي بينما يبتعد السابق' },
];
const BACKGROUND_PRESETS: { name: string; style: BackgroundStyle }[] = [
  { name: 'أسود', style: { type: 'solid', color1: '#000000', color2: '#000000', angle: 0 } },
  { name: 'أبيض', style: { type: 'solid', color1: '#ffffff', color2: '#ffffff', angle: 0 } },
  { name: 'أزرق ليلي', style: { type: 'gradient', color1: '#0f172a', color2: '#2563eb', angle: 135 } },
  { name: 'غروب', style: { type: 'gradient', color1: '#7c2d12', color2: '#f59e0b', angle: 120 } },
  { name: 'أخضر', style: { type: 'gradient', color1: '#052e16', color2: '#16a34a', angle: 135 } },
  { name: 'وردي', style: { type: 'gradient', color1: '#831843', color2: '#ec4899', angle: 150 } },
];

function elementDuration(): number { return Math.max(1, Math.round(5 * fps())); }

function addTextPreset(
  presetId: string, atFrame?: number, trackId?: string,
): void {
  const preset = TEXT_PRESETS.find((t) => t.id === presetId) ?? TEXT_PRESETS[3]!;
  runAndSelect59(`إضافة نص «${preset.name}»`, (s) => addElementClip(s, {
    atFrame, preferredTrackId: trackId,
    kind: 'text', name: preset.name, sourceIn: 0, sourceOut: elementDuration(),
    text: preset.text,
    textStyle: { ...defaultTextStyle(), ...preset.style },
    transform: { x: 0, y: preset.y, scale: 1, rotation: 0 },
    animation: {
      in: { preset: 'rise', durationFrames: 15, easing: 'ease-out' },
      out: { preset: 'fade', durationFrames: 12, easing: 'ease-in' },
    },
  }));
}

function addShapeClip(catalogId: string, atFrame?: number, trackId?: string): void {
  const entry = shapeById(catalogId);
  if (!entry) { setStatus('شكل غير معروف', true); return; }
  const input = {
    kind: 'shape' as const, name: entry.nameAr, sourceIn: 0, sourceOut: elementDuration(),
    shape: { catalogId, width: 420, height: 420, flipX: false, flipY: false },
    animation: {
      in: { preset: 'scale' as const, durationFrames: 12, easing: 'ease-out' as const },
      out: { preset: 'fade' as const, durationFrames: 10, easing: 'ease-in' as const },
    },
  };
  if (trackId !== undefined && atFrame !== undefined) {
    runAndSelect59(`إضافة شكل «${entry.nameAr}»`, (s) => addClip(s, {
      ...input, trackId, startFrame: Math.max(0, Math.round(atFrame)),
    }));
  } else {
    runAndSelect59(`إضافة شكل «${entry.nameAr}»`, (s) => addElementClip(s, { ...input, atFrame }));
  }
  void ensureShapeImage(catalogId).then(() => render({ light: true }));
}

function addBackgroundClip(
  style: BackgroundStyle, name: string, atFrame?: number, trackId?: string,
): void {
  runAndSelect59(`إضافة خلفية «${name}»`, (s) => addElementClip(s, {
    atFrame, preferredTrackId: trackId,
    kind: 'background', name: `خلفية ${name}`, sourceIn: 0,
    sourceOut: elementDuration(), background: clone(style),
  }));
}

function loadUserTemplates(): TemplateData[] {
  const inProject = store.state.project.userTemplates ?? [];
  if (inProject.length) return [...inProject];
  // Legacy 5.0 localStorage templates still show; saving moves them in-project.
  try {
    const raw = localStorage.getItem('yous-user-templates');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown[];
    if (!Array.isArray(parsed)) return [];
    const out: TemplateData[] = [];
    for (const item of parsed.slice(0, 100)) {
      try { out.push(validateTemplateData(item)); } catch { /* skip corrupt */ }
    }
    return out;
  } catch { return []; }
}

function applyTemplateData(template: TemplateData, atFrame?: number): void {
  runAndSelect59(`تطبيق قالب «${template.name}»`, (s) =>
    applyTemplate(s, template, atFrame ?? s.session.playheadFrame));
  for (const el of template.elements) {
    if (el.shape) void ensureShapeImage(el.shape.catalogId).then(() => render({ light: true }));
  }
}

function saveSelectedAsTemplate(): void {
  features51.saveSelectionAsProjectTemplate();
}

function exportUserTemplates(): void {
  const list = loadUserTemplates();
  if (list.length === 0) { setStatus('لا قوالب مستخدم لتصديرها', true); return; }
  const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'youspro-templates.json';
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  setStatus('صُدّرت قوالب المستخدم JSON');
}

function importUserTemplates(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      const parsed = JSON.parse(text) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const valid: TemplateData[] = [];
      for (const item of items.slice(0, 100)) valid.push(validateTemplateData(item));
      run(`استيراد ${valid.length} قالب داخل المشروع`, (s) =>
        mutateProject51(s, (draft) => {
          const existing = draft.project.userTemplates ?? [];
          const now = new Date().toISOString();
          draft.project.userTemplates = [...existing, ...valid.map((t) => ({
            ...t, source: 'user' as const, createdAt: now, updatedAt: now,
          }))];
        }));
    }).catch((e) => setStatus(`فشل استيراد القالب: ${errText(e)}`, true));
  });
  input.click();
}

function applyTransitionType(type: TransitionIn['type']): void {
  const found = selectedClip();
  if (!found) { setStatus('حدّد المقطع الذي يبدأ عنده الانتقال أولاً', true); return; }
  const durationFrames = Math.max(1, Math.round(transitionDurationSec * fps()));
  run('تطبيق انتقال', (s) => setClipTransition(s, found.clip.id, {
    type, durationFrames, direction: 'right',
  }));
}

function templatePreviewCanvas(template: TemplateData): HTMLCanvasElement {
  const canvas = el('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, 320, 180);
  const sorted = [...template.elements].sort((a, b) => a.layer - b.layer);
  for (const elm of sorted) {
    if (elm.kind === 'background' && elm.background) {
      const grad = ctx.createLinearGradient(0, 0, 320, 180);
      grad.addColorStop(0, elm.background.color1);
      grad.addColorStop(1, elm.background.color2);
      ctx.fillStyle = elm.background.type === 'solid' ? elm.background.color1 : grad;
      ctx.fillRect(0, 0, 320, 180);
    } else if (elm.kind === 'shape' && elm.shape) {
      const img = new Image();
      img.src = shapeThumbnailUrl(elm.shape.catalogId);
      const draw = () => {
        const w = elm.shape!.width / 6;
        const h = elm.shape!.height / 6;
        ctx.drawImage(img, 160 + elm.transform.x / 6 - w / 2, 90 + elm.transform.y / 6 - h / 2, w, h);
      };
      if (img.complete && img.naturalWidth > 0) draw();
      else img.addEventListener('load', draw);
    } else if (elm.kind === 'text' && elm.textStyle) {
      ctx.fillStyle = elm.textStyle.color;
      ctx.font = `${elm.textStyle.fontWeight} ${Math.max(10, elm.textStyle.fontSize / 6)}px Cairo, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((elm.text ?? '').split('\n')[0] ?? '',
        160 + elm.transform.x / 6, 90 + elm.transform.y / 6, 300);
    }
  }
  return canvas;
}

function libCard(title: string, desc: string, onClick: () => void): HTMLButtonElement {
  const card = button('', title, onClick);
  card.className = 'lib-card';
  card.append(el('b', undefined, title), el('small', undefined, desc));
  return card;
}

/** Reflect the two-level library navigation into the panel (5.9). */
function syncLibraryNav59(): void {
  const panel = document.getElementById('library-panel');
  panel?.classList.toggle('lib-open59', libraryOpen59);
  const back = document.getElementById('library-back59');
  if (back) back.hidden = !libraryOpen59;
  const title = document.getElementById('library-section-title59');
  if (title) {
    title.textContent = document.querySelector<HTMLButtonElement>(
      `.lib-tab[data-lib="${libraryTab}"]`)?.textContent ?? '';
  }
}

/** Category filter options per section (media/shapes/templates). */
function setupLibraryCategory59(tab: LibraryTab): void {
  if (tab === 'media') {
    ui.libraryCategory.replaceChildren();
    for (const cat of LIBRARY_CATEGORIES) {
      const opt = el('option', undefined, cat.nameAr);
      opt.value = cat.id;
      ui.libraryCategory.append(opt);
    }
    ui.libraryCategory.value = library54?.currentFilters.category ?? 'all';
  } else if (tab === 'shapes') {
    ui.libraryCategory.replaceChildren();
    const all = el('option', undefined, 'كل الفئات');
    all.value = '';
    ui.libraryCategory.append(all);
    for (const cat of SHAPE_CATEGORIES) {
      const opt = el('option', undefined, cat.nameAr);
      opt.value = cat.id;
      ui.libraryCategory.append(opt);
    }
    ui.libraryCategory.value = '';
  } else if (tab === 'templates') {
    ui.libraryCategory.replaceChildren();
    const all = el('option', undefined, 'كل الفئات');
    all.value = '';
    ui.libraryCategory.append(all);
    const cats = [...new Set(
      [...BUILTIN_TEMPLATES, ...loadUserTemplates()].map((t) => t.category))];
    for (const cat of cats) {
      const opt = el('option', undefined, cat);
      opt.value = cat;
      ui.libraryCategory.append(opt);
    }
    ui.libraryCategory.value = '';
  }
}

/** Open one library section alone (level 2), panel included (5.9). */
function openLibrarySection59(tab: LibraryTab): void {
  libraryTab = tab;
  libraryOpen59 = true;
  setupLibraryCategory59(tab);
  if (!preferences.layout.panels.library) setPanelVisible('library', true);
  renderLibrary();
}

/** Back from a section to the tabs menu (level 1). */
function closeLibrarySection59(): void {
  libraryOpen59 = false;
  syncLibraryNav59();
  document.querySelector<HTMLButtonElement>(
    `.lib-tab[data-lib="${libraryTab}"]`)?.focus();
}

function renderLibrary(): void {
  document.querySelectorAll<HTMLButtonElement>('.lib-tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.lib === libraryTab);
  });
  syncLibraryNav59();
  // Level 1: the tabs menu fills the panel; section content (and its
  // search/filter state) stays untouched until a tab is pressed.
  if (!libraryOpen59) return;
  const query = ui.librarySearch.value.trim().toLowerCase();
  const matches = (text: string) => !query || text.toLowerCase().includes(query);
  // 5.4 Lane A: the media tab owns the virtual list classes; other tabs
  // render plain block content into the same container.
  if (libraryTab !== 'media') {
    ui.libraryList.classList.remove('lib54-virtual', 'lib54-grid-mode', 'lib54-list-mode');
  }
  ui.libraryCategory.hidden = libraryTab !== 'shapes' && libraryTab !== 'templates'
    && libraryTab !== 'media';
  if (libraryTab === 'media') {
    ui.libraryHint.textContent = 'اسحب أصلاً إلى التايملاين، أو أفلت ملفات من النظام في أي مكان بالنافذة.';
    renderMediaLibrary();
    return;
  }
  ui.libraryList.replaceChildren();
  if (libraryTab === 'content52') {
    ui.libraryHint.textContent =
      'محتوى 5.2: 120 قالباً و20 انتقالاً ومؤثرات سينمائية وخلفيات وجسيمات — معاينة حية قبل الإدراج.';
    features52.renderLibraryTab(ui.libraryList, query);
    return;
  }
  if (features51.renderLibraryTab(libraryTab, ui.libraryList, query)) {
    ui.libraryHint.textContent = libraryTab === 'elements'
      ? 'عناصر ومؤثرات وخلفيات وإيموجي — معاينة حية عند التمرير، نقر للإضافة عند المؤشر.'
      : libraryTab === 'layouts'
        ? 'تقسيم شاشة وفسيفساء ومونتاج تلقائي وعرض صور — كل بناء عملية واحدة قابلة للتراجع.'
        : libraryTab === 'animations'
          ? 'حدّد مقطعاً ثم انقر حركة؛ المعاينة تعمل عند التمرير/التركيز.'
          : 'حدّد المقطع الثاني ثم انقر انتقالاً؛ المعاينة تعمل عند التمرير/التركيز.';
    return;
  }
  if (libraryTab === 'text') {
    ui.libraryHint.textContent = 'انقر لإضافة نص عند المؤشر، ثم حرّره من الخصائص.';
    // 5.9: free text first and unmissable — it existed as a preset card
    // and a small toolbar button, but the user could not find it.
    if (matches('إضافة نص حر')) {
      const freeBtn = button('إضافة نص حر',
        'إضافة نص حر عند المؤشر بنقرة واحدة — حرّره من الخصائص، وقوالب أكثر في تبويب «نصوص»',
        () => addTextPreset('free'));
      freeBtn.id = 'btn-free-text59';
      freeBtn.classList.add('free-text59');
      makeDraggable59(freeBtn, { v: 1, source: 'text-preset', ref: 'free' });
      ui.libraryList.append(freeBtn);
    }
    for (const preset of TEXT_PRESETS) {
      if (!matches(`${preset.name} ${preset.desc}`)) continue;
      const card = libCard(preset.name, preset.desc, () => addTextPreset(preset.id));
      makeDraggable59(card, { v: 1, source: 'text-preset', ref: preset.id });
      ui.libraryList.append(card);
    }
    // 5.9 fonts as draggable cards: drop on a text clip to apply the
    // font, drop on empty timeline to create text in that font.
    const fontTitle = el('div', 'insp-sub',
      'خطوط — اسحب خطاً على مقطع نص لتطبيقه، أو على التايملاين لإنشاء نص به');
    ui.libraryList.append(fontTitle);
    const families = ['Cairo', 'Tajawal', 'Amiri',
      ...(store.state.project.userFonts ?? []).map((f) => f.familyName)];
    for (const family of families) {
      if (!matches(`خط ${family} font`)) continue;
      const card = libCard(family, 'أبجدية ABC 123 — خط قابل للسحب',
        () => applyFontDrop59(family, undefined, undefined, undefined));
      card.classList.add('font59-card');
      const preview = card.querySelector('small');
      if (preview) {
        preview.style.fontFamily = `"${family.replace(/"/g, '')}", sans-serif`;
        preview.style.fontSize = '18px';
      }
      makeDraggable59(card, { v: 1, source: 'font', ref: family });
      ui.libraryList.append(card);
    }
    return;
  }
  if (libraryTab === 'shapes') {
    ui.libraryHint.textContent = 'أشكال Word_Shapes_2 المرفقة (137 ملصقاً شفافاً). انقر للإضافة أو اسحب للتايملاين.';
    const category = ui.libraryCategory.value;
    const grid = el('div', 'shape-grid');
    let shown = 0;
    for (const entry of SHAPES_CATALOG) {
      if (category && entry.category !== category) continue;
      if (!matches(`${entry.nameAr} ${entry.categoryAr} ${entry.id}`)) continue;
      shown++;
      const cell = button('', `${entry.nameAr} — ${entry.categoryAr}`, () => addShapeClip(entry.id));
      cell.className = 'shape-cell';
      cell.draggable = true;
      cell.dataset.shapeId = entry.id;
      const img = el('img');
      img.src = shapeThumbnailUrl(entry.id);
      img.alt = entry.nameAr;
      img.loading = 'lazy';
      cell.append(img, el('span', undefined, entry.nameAr));
      makeDraggable59(cell, { v: 1, source: 'shape', ref: entry.id });
      cell.addEventListener('dragstart', (ev) => {
        ev.dataTransfer?.setData('application/x-yous-shape', entry.id);
      });
      grid.append(cell);
    }
    if (shown === 0) grid.append(el('div', 'empty-note', 'لا أشكال مطابقة للبحث.'));
    ui.libraryList.append(grid);
    return;
  }
  if (libraryTab === 'templates') {
    ui.libraryHint.textContent = 'قوالب بيانات قابلة للتحرير بعد إضافتها عند المؤشر.';
    const actions = el('div', 'lib-actions');
    actions.append(
      button('حفظ المحدد كقالب', 'حفظ عناصر النص/الشكل/الخلفية المحددة كقالب', saveSelectedAsTemplate),
      button('استيراد قالب JSON', 'استيراد قوالب بيانات بتحقق صارم', importUserTemplates),
      button('تصدير قوالبي', 'تنزيل قوالب المستخدم كملف JSON', exportUserTemplates),
    );
    ui.libraryList.append(actions);
    const category = ui.libraryCategory.value;
    const all = [...BUILTIN_TEMPLATES, ...loadUserTemplates()];
    let shown = 0;
    for (const template of all) {
      if (category && template.category !== category) continue;
      if (!matches(`${template.name} ${template.category} ${template.description}`)) continue;
      shown++;
      const card = libCard(template.name, `${template.category} · ${template.description}`,
        () => applyTemplateData(template));
      makeDraggable59(card, { v: 1, source: 'template', ref: template.id });
      card.prepend(templatePreviewCanvas(template));
      ui.libraryList.append(card);
      if ((store.state.project.userTemplates ?? []).some((t) => t.id === template.id)) {
        const del = button(`حذف قالب «${template.name}»`, 'حذف قالب المستخدم من المشروع',
          () => features51.deleteProjectTemplate(template.id));
        del.className = 'lib51-delete';
        ui.libraryList.append(del);
      }
    }
    if (shown === 0) ui.libraryList.append(el('div', 'empty-note', 'لا قوالب مطابقة.'));
    const bgTitle = el('div', 'insp-sub', 'خلفيات مولّدة (لون/تدرج)');
    const swatches = el('div', 'swatch-row');
    for (const preset of BACKGROUND_PRESETS) {
      const sw = button('', `إضافة خلفية ${preset.name}`, () => addBackgroundClip(preset.style, preset.name));
      sw.className = 'swatch';
      sw.style.background = preset.style.type === 'solid'
        ? preset.style.color1
        : `linear-gradient(135deg, ${preset.style.color1}, ${preset.style.color2})`;
      makeDraggable59(sw, { v: 1, source: 'background-preset', ref: preset.name });
      swatches.append(sw);
    }
    ui.libraryList.append(bgTitle, swatches);
    return;
  }
  // transitions51 handled by Features51 above.
}
// ---------------------------------------------------------------- preview
function gainToVolume(gainDb: number): number {
  return Math.min(1, Math.max(0, Math.pow(10, gainDb / 20)));
}

function sourceScene(asset: MediaAsset): SceneEvaluation {
  const s = seq();
  const layer: SceneLayer = {
    kind: 'media', clipId: `source-${asset.id}`, trackId: 'source', name: asset.name,
    startFrame: 0, endFrame: Math.max(1, Math.round((asset.probe.durationSec ?? 5) * fps())),
    sourceFrame: 0, sourceTimeSec: 0, speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1, blendMode: 'normal',
    assetId: asset.id, assetKind: asset.kind, assetState: asset.state,
    hasAudio: Boolean(asset.probe.audioCodec || asset.probe.channels),
  };
  return {
    sequenceId: s.id, frame: 0, width: s.width, height: s.height, fps: s.fps,
    backgroundColor: s.backgroundColor ?? '#000000',
    layers: [layer], audioLayers: [], warnings: [], masterAudio: s.masterAudio, ducking: s.ducking,
  };
}

function currentScene(): { scene: SceneEvaluation; isSource: boolean } {
  const asset = selectedAsset();
  if (asset && store.state.session.selection.length === 0) {
    return { scene: sourceScene(asset), isSource: true };
  }
  const s = seq();
  return {
    scene: evaluateScene(store.state.project, s.id, store.state.session.playheadFrame),
    isSource: false,
  };
}

function fitPreviewCanvas(): void {
  const s = seq();
  const stageW = Math.max(160, ui.previewStage.clientWidth - 8);
  const stageH = Math.max(120, ui.previewStage.clientHeight - 8);
  const fit = Math.min(stageW / s.width, stageH / s.height);
  const cssW = Math.max(80, Math.floor(s.width * fit));
  const cssH = Math.max(45, Math.floor(s.height * fit));
  ui.programCanvas.style.width = `${cssW}px`;
  ui.programCanvas.style.height = `${cssH}px`;
  const effectiveQuality = previewAdaptive ? adaptivePreview52.scale : previewQuality;
  const internalW = Math.max(2, Math.round(s.width * effectiveQuality / 2) * 2);
  const internalH = Math.max(2, Math.round(s.height * effectiveQuality / 2) * 2);
  compositor.resize(internalW, internalH);
  // Safe-area overlay exactly over the program canvas.
  const stageRect = ui.previewStage.getBoundingClientRect();
  const canvasRect = ui.programCanvas.getBoundingClientRect();
  ui.safeCanvas.style.left = `${canvasRect.left - stageRect.left}px`;
  ui.safeCanvas.style.top = `${canvasRect.top - stageRect.top}px`;
  ui.safeCanvas.style.width = `${canvasRect.width}px`;
  ui.safeCanvas.style.height = `${canvasRect.height}px`;
  if (ui.safeCanvas.width !== Math.round(canvasRect.width)) {
    ui.safeCanvas.width = Math.round(canvasRect.width);
    ui.safeCanvas.height = Math.round(canvasRect.height);
  }
  drawSafeArea();
}

/**
 * Preview-only overlays on the safe-area canvas: safe areas and/or grid
 * guides (rule-of-thirds + center + frame border). This canvas sits above
 * the program canvas and is never part of the composited/exported frame.
 */
function drawSafeArea(): void {
  ui.safeCanvas.hidden = !safeAreaEnabled && !guidesEnabled
    && features52.editMode === 'none';
  if (ui.safeCanvas.hidden) return;
  const ctx = ui.safeCanvas.getContext('2d');
  if (!ctx) return;
  const { width: w, height: h } = ui.safeCanvas;
  ctx.clearRect(0, 0, w, h);
  if (safeAreaEnabled) {
    ctx.strokeStyle = 'rgba(255,211,77,0.85)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9); // action safe 90%
    ctx.strokeStyle = 'rgba(79,140,255,0.85)';
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8); // title safe 80%
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.beginPath();
    ctx.moveTo(w / 2 - 10, h / 2); ctx.lineTo(w / 2 + 10, h / 2);
    ctx.moveTo(w / 2, h / 2 - 10); ctx.lineTo(w / 2, h / 2 + 10);
    ctx.stroke();
  }
  features52.drawOverlay(ctx);
  if (guidesEnabled) {
    // Frame border.
    ctx.strokeStyle = 'rgba(62,207,142,0.9)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0.75, 0.75, w - 1.5, h - 1.5);
    // Rule-of-thirds lines.
    ctx.strokeStyle = 'rgba(62,207,142,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const f of [1 / 3, 2 / 3]) {
      ctx.moveTo(w * f, 0); ctx.lineTo(w * f, h);
      ctx.moveTo(0, h * f); ctx.lineTo(w, h * f);
    }
    ctx.stroke();
    // Center cross + thirds intersection dots.
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.moveTo(w / 2 - 14, h / 2); ctx.lineTo(w / 2 + 14, h / 2);
    ctx.moveTo(w / 2, h / 2 - 14); ctx.lineTo(w / 2, h / 2 + 14);
    ctx.stroke();
    ctx.fillStyle = 'rgba(62,207,142,0.9)';
    for (const fx of [1 / 3, 2 / 3]) {
      for (const fy of [1 / 3, 2 / 3]) {
        ctx.beginPath();
        ctx.arc(w * fx, h * fy, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

function renderPreview(): void {
  const { scene, isSource } = currentScene();
  const s = seq();
  const gpu53 = compositor.gpuInfo();
  ui.previewBackend.textContent = compositor.mode === 'webgl2'
    ? `WebGL2${gpu53.kind === 'hardware' ? ' · GPU' : gpu53.kind === 'software' ? ' · برمجي' : ''}`
    : 'Canvas2D (احتياطي CPU)';
  ui.previewBackend.title = gpu53.renderer ?? 'لا معلومات GPU';
  ui.previewTitle.textContent = isSource
    ? `مصدر: ${selectedAsset()?.name ?? ''}`
    : `${s.name} · ${scene.layers.length} طبقة${scene.warnings.length ? ' · تنبيه: أصول غير متصلة' : ''}`;
  fitPreviewCanvas();
  syncTransformHandles59(isSource ? null : scene);
  if (!isSource) {
    pool.sync(scene.layers, scene.audioLayers, store.state.session.playheadFrame, fps(), playing, s.masterAudio, s.ducking);
  }
  const selectedId = store.state.session.selection[0] ?? null;
  // 5.3: skip redraw of an unchanged static scene (no media layers, not
  // playing). Media scenes always redraw — decoder frames change silently.
  const staticScene53 = !playing && !scene.layers.some((l) => l.kind === 'media');
  if (staticScene53) {
    const key53 = `${compositor.width}x${compositor.height}|${scene.width}x${scene.height}|${scene.backgroundColor ?? ''}|${store.state.session.playheadFrame}|`
      + `${gradeBypass ? selectedId : ''}|${alphaPreview ? selectedId : ''}|`
      + JSON.stringify(scene.layers);
    if (!dirtyGate53.shouldDraw(key53)) return;
  } else {
    dirtyGate53.invalidate();
  }
  const { drawMs, missing } = compositor.render(scene, (layer) => pool.sourceFor(layer), {
    bypassGradeClipId: gradeBypass ? selectedId : null,
    alphaPreviewClipId: alphaPreview ? selectedId : null,
  });
  if (!ui.colorPanel.hidden) colorPanel.refreshScopes();
  drawMsEma = drawMsEma === 0 ? drawMs : drawMsEma * 0.85 + drawMs * 0.15;
  if (previewAdaptive) adaptivePreview52.observe(drawMs);
  const now = performance.now();
  if (now - lastPerfUpdate > 250) {
    lastPerfUpdate = now;
    ui.previewPerf.textContent =
      `${compositor.width}×${compositor.height} · ${drawMsEma.toFixed(1)}ms · dropped ${droppedFrames}`
      + (previewAdaptive ? ` · تكيفي ${Math.round(adaptivePreview52.scale * 100)}٪` : '');
  }
  const empty = scene.layers.length === 0;
  ui.previewEmpty.hidden = !empty;
  if (empty) {
    ui.previewEmpty.replaceChildren(
      el('div', 'big', 'لا طبقات عند المؤشر'),
      el('div', undefined, 'أضف وسائط إلى التايملاين أو حرّك المؤشر إلى مقطع.'),
    );
  } else if (missing > 0 && !playing) {
    // A decoder is still loading or an asset is offline: the frame shows
    // the remaining layers; the title already flags offline assets.
    ui.previewEmpty.hidden = true;
  }
}

/** Full-resolution snapshot of the program frame, saved through main. */
async function snapshotFrame(): Promise<void> {
  if (!yous) { setStatus('اللقطة تحتاج تطبيق Electron', true); return; }
  try {
    const s = seq();
    const scene = evaluateScene(store.state.project, s.id, store.state.session.playheadFrame);
    await ensureFonts();
    for (const layer of scene.layers) {
      if (layer.kind === 'shape') await ensureShapeImage(layer.shape.catalogId);
    }
    const offscreen = document.createElement('canvas');
    const snap = new Compositor(offscreen);
    snap.resize(s.width, s.height);
    const sources = new Map<string, TexImageSource | null>();
    for (const layer of scene.layers) {
      if (layer.kind === 'media') sources.set(layer.clipId, await pool.prepareForExport(layer));
    }
    snap.render(scene, (layer) => sources.get(layer.clipId) ?? null);
    const format = ui.snapshotFormat.value as 'png' | 'jpg' | 'webp';
    const mime = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const bytes = await snap.toImageBytes(mime, 0.92);
    const result = await yous.saveSnapshot(bytes, format);
    setStatus(result.canceled ? 'أُلغيت اللقطة' : `حُفظت اللقطة ${result.fileName ?? ''}`);
  } catch (e) {
    setStatus(`فشلت اللقطة: ${errText(e)}`, true);
  }
}

async function ensureProxy(assetId: string): Promise<void> {
  if (!yous) return;
  try {
    const status = await yous.ensureProxy(assetId);
    proxyStatuses.set(assetId, status);
    setStatus(status.state === 'ready' ? 'النسخة الخفيفة جاهزة' : 'جارٍ إنشاء النسخة الخفيفة…');
    render({ skipInspector: true });
  } catch (e) {
    setStatus(`فشل إنشاء النسخة الخفيفة: ${errText(e)}`, true);
  }
}

async function refreshProxyStatuses(): Promise<void> {
  if (!yous) return;
  try {
    for (const status of await yous.listProxies()) proxyStatuses.set(status.assetId, status);
  } catch { /* proxy listing must never block the editor */ }
}

// ---------------------------------------------------------------- inspector
function numField(
  label: string, value: number, step: string,
  onValue: (v: number) => boolean, title?: string,
): HTMLElement {
  const wrap = el('div', 'field');
  const input = el('input');
  input.type = 'number';
  input.step = step;
  input.value = String(Math.round(value * 1000) / 1000);
  if (title) input.title = title;
  let lastGood = value;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    if (input.value.trim() !== '' && Number.isFinite(v) && onValue(v)) lastGood = v;
  });
  input.addEventListener('change', () => {
    input.value = String(Math.round(lastGood * 1000) / 1000);
    window.setTimeout(() => render(), 0);
  });
  input.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), input);
  return wrap;
}


function selectField(
  label: string, value: string, options: [string, string][],
  onValue: (v: string) => boolean,
): HTMLElement {
  const wrap = el('div', 'field');
  const select = el('select');
  for (const [v, text] of options) {
    const opt = el('option', undefined, text);
    opt.value = v;
    select.append(opt);
  }
  select.value = value;
  select.addEventListener('change', () => {
    onValue(select.value);
    window.setTimeout(() => render(), 0);
  });
  select.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), select);
  return wrap;
}
function colorField(label: string, value: string, onValue: (v: string) => boolean): HTMLElement {
  const wrap = el('div', 'field');
  const input = el('input');
  input.type = 'color';
  input.value = value;
  input.addEventListener('input', () => onValue(input.value));
  input.addEventListener('change', () => window.setTimeout(() => render(), 0));
  input.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), input);
  return wrap;
}
function checkField(label: string, value: boolean, onValue: (v: boolean) => boolean): HTMLElement {
  const wrap = el('div', 'field');
  const lab = el('label', 'check-label');
  const check = el('input');
  check.type = 'checkbox';
  check.checked = value;
  check.addEventListener('change', () => {
    onValue(check.checked);
    window.setTimeout(() => render(), 0);
  });
  lab.append(check, document.createTextNode(label));
  wrap.append(lab);
  return wrap;
}

/**
 * Phase-6 clip features in the inspector: enable/disable, mask (type,
 * geometry sliders, invert, keyframe diamonds), fade in/out (seconds),
 * freeze frame. Every control writes through patchClipFeatures /
 * setClipKeyframes, so all of it is undoable and announced.
 */
function clipFeatureSection(clip: Clip, localFrame: number): HTMLElement {
  const section = el('section', 'feature-section');
  section.setAttribute('aria-label', 'التفعيل والقناع والتلاشي والتجميد');
  section.append(el('h3', undefined, 'التفعيل والقناع والتلاشي والتجميد'));
  const feat = clip;
  const grid = el('div', 'field-grid');

  const toggleRow = (
    label: string, value: boolean, title: string,
    onToggle: (next: boolean) => void,
  ): HTMLElement => {
    const wrap = el('div', 'field');
    const lab = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = value;
    check.title = title;
    check.setAttribute('aria-label', label);
    check.addEventListener('change', () => {
      onToggle(check.checked);
      window.setTimeout(() => render(), 0);
    });
    lab.append(check, document.createTextNode(label));
    wrap.append(lab);
    return wrap;
  };

  grid.append(toggleRow(
    'المقطع مفعّل', feat.enabled ?? true,
    'المعطّل لا يظهر في المعاينة ولا التصدير ولا يُسمع صوته (Shift+E)',
    (next) => patchClipFeatures(
      next ? 'تفعيل المقطع' : 'تعطيل المقطع', clip.id, { enabled: next }),
  ));
  if (clip.kind === 'media' || clip.kind === 'sequence') {
    grid.append(toggleRow(
      'تجميد الإطار', feat.frozen ?? false,
      'إبقاء إطار واحد ثابتاً طوال المقطع (Shift+F)',
      (next) => patchClipFeatures(
        next ? 'تجميد إطار المقطع' : 'إلغاء تجميد المقطع', clip.id, { frozen: next }),
    ));
  }

  // Fades in seconds (stored as frames; 0 = no fade).
  const rate = fps();
  const fadeField = (
    label: string, frames: number, apply: (frames: number) => ClipFeaturePatch,
  ): HTMLElement => numField(label, frames / rate, '0.1', (seconds) => {
    const next = Math.max(0, Math.min(clipDurationFrames(clip),
      Math.round(seconds * rate)));
    return patchClipFeatures(label, clip.id, apply(next), `fade:${clip.id}:${label}`);
  }, 'بالثواني؛ صفر يعني بلا تلاشٍ');
  grid.append(
    fadeField('تلاشي الدخول (ثانية)', feat.fadeInFrames ?? 0,
      (frames) => ({ fadeInFrames: frames })),
    fadeField('تلاشي الخروج (ثانية)', feat.fadeOutFrames ?? 0,
      (frames) => ({ fadeOutFrames: frames })),
  );
  section.append(grid);

  if (clip.kind === 'media' || clip.kind === 'sequence') {
    const playhead = store.state.session.playheadFrame;
    const inside = playhead >= clip.startFrame && playhead < clipEndFrame(clip);
    const freezeBtn = button(
      'تجميد إطار المؤشر',
      inside
        ? 'تجميد المقطع على الإطار عند المؤشر: تُزاح نافذة المصدر لتبدأ منه ويُفعَّل التجميد'
        : 'حرّك المؤشر داخل المقطع أولاً لتجميد إطاره',
      () => {
        // Shift the source window so it starts at the playhead's source
        // frame (duration unchanged), then freeze on that first frame.
        // Unfreezing resumes playback from the same frame. If the shifted
        // window exceeds the source, core validation rejects it honestly.
        const delta = Math.round((playhead - clip.startFrame) * clip.speed);
        patchClipFeatures('تجميد إطار المؤشر', clip.id, {
          frozen: true,
          sourceIn: clip.sourceIn + delta,
          sourceOut: clip.sourceOut + delta,
        });
      },
    );
    freezeBtn.disabled = !inside || (feat.frozen ?? false);
    freezeBtn.setAttribute('aria-label', 'تجميد إطار المؤشر');
    const row = el('div', 'panel-actions');
    row.append(freezeBtn);
    section.append(row, el('p', 'feature-note',
      'التجميد يُبقي أول إطار من نافذة المصدر ثابتاً؛ «تجميد إطار المؤشر» ' +
      'يُزيح النافذة لتبدأ من إطار المؤشر دون تغيير مدة المقطع.'));
  }

  // Mask (visual clips; captions keep their own styling path).
  if (clip.kind !== 'caption') {
    section.append(el('h4', undefined, 'القناع'));
    const mask = feat.mask;
    const typeRow = el('div', 'field-grid');
    typeRow.append(selectField(
      'نوع القناع', mask?.type ?? 'none',
      [['none', 'بلا قناع'], ['rect', 'مستطيل'], ['ellipse', 'دائري']],
      (v) => {
        if (v === 'none') {
          return patchClipFeatures('إزالة القناع', clip.id, { mask: null });
        }
        const type = v as 'rect' | 'ellipse';
        const next = clampClipMask(mask ? { ...mask, type } : { ...defaultClipMask(), type });
        return patchClipFeatures(
          type === 'rect' ? 'قناع مستطيل' : 'قناع دائري', clip.id, { mask: next });
      },
    ));
    if (mask) {
      typeRow.append(toggleRow('عكس القناع', mask.invert,
        'إظهار ما خارج القناع وإخفاء ما داخله',
        (next) => patchClipFeatures(
          next ? 'عكس القناع' : 'إلغاء عكس القناع', clip.id,
          { mask: clampClipMask({ ...mask, invert: next }) })));
    }
    section.append(typeRow);

    if (mask) {
      section.append(el('p', 'feature-note',
        'الأبعاد كسور من مستطيل الطبقة (٪). تحرير خاصية لها كي فريم ' +
        'يكتب كي فريم عند المؤشر بدل القيمة الثابتة.'));
      const maskProps: [MaskKeyframeProp, 'x' | 'y' | 'w' | 'h' | 'feather', string][] = [
        ['maskX', 'x', 'موضع القناع X'],
        ['maskY', 'y', 'موضع القناع Y'],
        ['maskW', 'w', 'عرض القناع'],
        ['maskH', 'h', 'ارتفاع القناع'],
        ['maskFeather', 'feather', 'تنعيم حواف القناع'],
      ];
      for (const [prop, key, label] of maskProps) {
        const track = maskKeyframeTrack(clip, prop);
        const staticValue = mask[key] as number;
        const value = track.length > 0
          ? evaluateTrack(track, localFrame, staticValue)
          : staticValue;
        const row = el('div', 'mask-slider-row');
        const slider = el('input');
        slider.type = 'range';
        slider.min = '0';
        slider.max = key === 'feather' ? '50' : '100';
        slider.step = '1';
        slider.value = String(Math.round(value * 100));
        slider.setAttribute('aria-label', `${label} (بالمئة)`);
        const readout = el('span', 'mask-value', `${Math.round(value * 100)}%`);
        slider.addEventListener('input', () => {
          const next = Number(slider.value) / 100;
          readout.textContent = `${slider.value}%`;
          if (track.length > 0) {
            const existing = track.find((kf) => kf.frame === localFrame);
            const keyframes = {
              ...(clip.keyframes ?? {}),
              [prop]: upsertKeyframe(track, {
                frame: localFrame, value: next,
                easing: existing?.easing ?? 'bezier',
                ...(existing?.bezier ? { bezier: existing.bezier } : {}),
              }),
            } as ClipKeyframes;
            run(`كي فريم ${label}`,
              (st) => setClipKeyframes(st, clip.id, keyframes),
              `kf:${clip.id}:${prop}`);
          } else {
            patchClipFeatures(label, clip.id,
              { mask: clampClipMask({ ...mask, [key]: next }) },
              `mask:${clip.id}:${key}`);
          }
        });
        slider.addEventListener('change', () => window.setTimeout(() => render(), 0));
        row.append(el('label', undefined, label), slider, readout);
        section.append(row);

        // Keyframe diamond row, same pattern as the phase-5 properties.
        const has = track.some((kf) => kf.frame === localFrame);
        const diamondRow = el('div', 'kf-diamond-row');
        diamondRow.append(el('span', 'prop-name', `${label} (${track.length})`));
        const prevBtn = iconButton('chevronLeft', '', `كي فريم ${label} السابق`, () => {
          const target = [...track].reverse().find((kf) => kf.frame < localFrame);
          if (target) { setPlayhead(clip.startFrame + target.frame); render({ light: true }); }
          else setStatus('لا كي فريم سابق', true);
        });
        prevBtn.setAttribute('aria-label', `كي فريم ${label} السابق`);
        const diamondBtn = iconButton(has ? 'keyframe' : 'keyframeOff', '',
          `إضافة/حذف كي فريم ${label} عند المؤشر`, () => {
            const next = has
              ? removeKeyframe(track, localFrame)
              : upsertKeyframe(track, { frame: localFrame, value, easing: 'bezier' });
            const keyframes = { ...(clip.keyframes ?? {}) } as
              Record<string, KeyframeTrack>;
            if (next.length > 0) keyframes[prop] = next;
            else delete keyframes[prop];
            const label2 = has ? `حذف كي فريم ${label}` : `إضافة كي فريم ${label}`;
            if (run(label2, (st) => setClipKeyframes(
              st, clip.id, keyframes as ClipKeyframes))) announce(label2);
          });
        diamondBtn.setAttribute('aria-label', `إضافة/حذف كي فريم ${label} عند المؤشر`);
        diamondBtn.setAttribute('aria-pressed', String(has));
        const nextBtn = iconButton('chevronRight', '', `كي فريم ${label} التالي`, () => {
          const target = track.find((kf) => kf.frame > localFrame);
          if (target) { setPlayhead(clip.startFrame + target.frame); render({ light: true }); }
          else setStatus('لا كي فريم تالٍ', true);
        });
        nextBtn.setAttribute('aria-label', `كي فريم ${label} التالي`);
        diamondRow.append(prevBtn, diamondBtn, nextBtn);
        section.append(diamondRow);
      }
    }
  }
  return section;
}

/**
 * Markers & chapters (sequence inspector): jump, rename, mark as chapter,
 * delete — all undoable — plus chapter export. There is no general
 * text-file save channel, so export is an honest copy-to-clipboard dialog
 * showing the exact YouTube-format text, not a fake save button.
 */
function markersSection(): HTMLElement {
  const section = el('section', 'feature-section');
  section.setAttribute('aria-label', 'العلامات والفصول');
  section.append(el('h3', undefined, 'العلامات والفصول'));
  const s = seq();
  const actions = el('div', 'panel-actions');
  actions.append(
    iconButton('marker', 'علامة عند المؤشر', 'إضافة علامة عند المؤشر (M)',
      () => executeCommand('edit.marker')),
    iconButton('chapter', 'فصل عند المؤشر', 'علامة فصل عند المؤشر (Shift+M)',
      () => executeCommand('edit.chapterMarker')),
    button('تصدير الفصول', 'عرض الفصول ونسخها بصيغة يوتيوب (Alt+C)',
      () => executeCommand('markers.exportChapters')),
  );
  section.append(actions);
  if (s.markers.length === 0) {
    section.append(el('p', 'feature-note',
      'لا علامات بعد. أضف علامة بـ M أو علامة فصل بـ Shift+M، ' +
      'ثم صدّر الفصول لنسخها إلى وصف الفيديو.'));
    return section;
  }
  for (const marker of s.markers) {
    const chapter = markerChapter(marker);
    const row = el('div', chapter ? 'marker-row is-chapter' : 'marker-row');
    const goBtn = button(formatTimecode(marker.frame, s.fps),
      `الذهاب إلى العلامة عند ${formatTimecode(marker.frame, s.fps)}`, () => {
        setPlayhead(marker.frame);
        render({ light: true });
        announce(`المؤشر عند ${formatTimecode(marker.frame, s.fps)}`);
      });
    goBtn.classList.add('marker-time');
    goBtn.setAttribute('aria-label',
      `الذهاب إلى ${chapter ? 'الفصل' : 'العلامة'} عند ${formatTimecode(marker.frame, s.fps)}`);
    const labelInput = el('input');
    labelInput.type = 'text';
    labelInput.value = marker.label;
    labelInput.placeholder = chapter ? 'عنوان الفصل…' : 'اسم العلامة…';
    labelInput.setAttribute('aria-label',
      `اسم ${chapter ? 'الفصل' : 'العلامة'} عند ${formatTimecode(marker.frame, s.fps)}`);
    labelInput.addEventListener('input', () => {
      mutateMarkers('تسمية العلامة', (markers) => {
        const target = markers.find((m) => m.id === marker.id);
        if (target) target.label = labelInput.value;
      }, `marker-label:${marker.id}`);
    });
    labelInput.addEventListener('change',
      () => window.setTimeout(() => render(), 0));
    const chapterLab = el('label', 'check-label');
    const chapterCheck = el('input');
    chapterCheck.type = 'checkbox';
    chapterCheck.checked = chapter;
    chapterCheck.setAttribute('aria-label',
      `تعليم العلامة عند ${formatTimecode(marker.frame, s.fps)} كفصل`);
    chapterCheck.addEventListener('change', () => {
      const next = chapterCheck.checked;
      const label = next ? 'تعليم العلامة كفصل' : 'إلغاء تعليم الفصل';
      if (run(label, (st) => setMarkerChapter(st, marker.id, next))) announce(label);
      window.setTimeout(() => render(), 0);
    });
    chapterLab.append(chapterCheck, document.createTextNode('فصل'));
    const deleteBtn = iconButton('trash', '', 'حذف العلامة', () => {
      mutateMarkers('حذف العلامة', (markers) => {
        const at = markers.findIndex((m) => m.id === marker.id);
        if (at >= 0) markers.splice(at, 1);
      });
    });
    deleteBtn.setAttribute('aria-label',
      `حذف ${chapter ? 'الفصل' : 'العلامة'} عند ${formatTimecode(marker.frame, s.fps)}`);
    row.append(goBtn, labelInput, chapterLab, deleteBtn);
    section.append(row);
  }
  return section;
}

// Chapters export dialog (built once, reused). Copy is real: async
// clipboard API with a select+execCommand fallback; failure is announced
// and the text stays selected for manual copying.
let chaptersOverlay: HTMLElement | null = null;
let chaptersText: HTMLTextAreaElement | null = null;
let chaptersNote: HTMLElement | null = null;
let chaptersMarkAllBtn: HTMLButtonElement | null = null;

function buildChaptersDialog(): void {
  const overlay = el('div', 'chapters-overlay');
  overlay.hidden = true;
  const dialog = el('div', 'chapters-dialog');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', 'تصدير الفصول');
  const note = el('p', 'feature-note');
  const text = el('textarea', 'chapters-text');
  text.readOnly = true;
  text.setAttribute('aria-label', 'نص الفصول بصيغة يوتيوب');
  const actions = el('div', 'panel-actions');
  const copyBtn = button('نسخ الفصول', 'نسخ نص الفصول إلى الحافظة', () => {
    void copyChapters();
  });
  const markAllBtn = button('تعليم كل العلامات كفصول',
    'تعليم كل علامات التسلسل كفصول ثم تحديث النص', () => {
      mutateMarkers('تعليم كل العلامات كفصول', (markers) => {
        for (const marker of markers) marker.chapter = true;
      });
      refreshChaptersDialog();
    });
  const closeBtn = button('إغلاق', 'إغلاق حوار الفصول (Escape)',
    () => closeChaptersDialog());
  actions.append(copyBtn, markAllBtn, closeBtn);
  dialog.append(el('h3', undefined, 'تصدير الفصول'), note, text, actions);
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (ev) => {
    if (ev.target === overlay) closeChaptersDialog();
  });
  document.body.append(overlay);
  chaptersOverlay = overlay;
  chaptersText = text;
  chaptersNote = note;
  chaptersMarkAllBtn = markAllBtn;
}

function refreshChaptersDialog(): void {
  if (!chaptersText || !chaptersNote || !chaptersMarkAllBtn) return;
  const s = seq();
  const text = formatChapters(s.markers, s.fps);
  chaptersText.value = text;
  const chapterCount = s.markers.filter((m) => markerChapter(m)).length;
  chaptersMarkAllBtn.hidden = s.markers.length === 0
    || chapterCount === s.markers.length;
  if (chapterCount === 0) {
    chaptersNote.textContent = s.markers.length === 0
      ? 'لا علامات في التسلسل بعد — أضف علامة فصل بـ Shift+M عند كل بداية فصل، ثم عُد هنا.'
      : 'لا علامة معلَّمة كفصل بعد. علّم علامات من قسم «العلامات والفصول» في الخصائص، أو علّم الكل من الزر أدناه.';
  } else {
    const first = s.markers.filter((m) => markerChapter(m))
      .sort((a, b) => a.frame - b.frame)[0]!;
    chaptersNote.textContent =
      `${chapterCount} فصل بصيغة يوتيوب — انسخها إلى وصف الفيديو.` +
      (first.frame !== 0
        ? ' تنبيه: يوتيوب يشترط أن يبدأ أول فصل عند 00:00.'
        : '');
  }
}

async function copyChapters(): Promise<void> {
  if (!chaptersText) return;
  const text = chaptersText.value;
  if (!text) {
    setStatus('لا فصول لنسخها بعد', true);
    announce('لا فصول لنسخها بعد');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    chaptersText.focus();
    chaptersText.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    if (!copied) {
      setStatus('تعذر النسخ التلقائي — النص محدد، انسخه يدوياً (Ctrl+C)', true);
      announce('تعذر النسخ التلقائي، النص محدد للنسخ اليدوي');
      return;
    }
  }
  setStatus('نُسخت الفصول إلى الحافظة');
  announce('نُسخت الفصول إلى الحافظة');
}

function openChaptersDialog(): void {
  if (!chaptersOverlay) buildChaptersDialog();
  refreshChaptersDialog();
  chaptersOverlay!.hidden = false;
  chaptersText?.focus();
  chaptersText?.select();
  announce('حوار تصدير الفصول');
}

function closeChaptersDialog(): void {
  if (chaptersOverlay) chaptersOverlay.hidden = true;
}

function chaptersDialogOpen(): boolean {
  return Boolean(chaptersOverlay && !chaptersOverlay.hidden);
}


/** 5.9 Properties groups (like 4.4.5 grp): collapsible groups with a
 * live summary, per element kind. Existing controls are MOVED into
 * groups by their label — nothing is removed or recreated. */
function propertiesGroups59(
  grid: HTMLElement, kind: string, summaries: Record<string, string>,
): HTMLElement[] {
  const kindTitle: Record<string, string> = {
    text: 'النص والخط', shape: 'الشكل', background: 'الخلفية',
    caption: 'الكابشن', adjustment: 'طبقة التعديل', motion: 'الموشن',
    vector: 'الشكل المتجهي', particles: 'الجسيمات والإضاءة', vfx: 'المؤثر البصري',
  };
  const order = ['kind', 'transform', 'appearance', 'audio', 'timing', 'motion'] as const;
  const titles: Record<string, string> = {
    kind: kindTitle[kind] ?? 'العنصر', transform: 'التحويل',
    appearance: 'خيارات الدمج', audio: 'الصوت', timing: 'التوقيت والقص',
    motion: 'الحركة والانتقال',
  };
  const groupOf = (label: string): string => {
    if (/^(X|Y) \(بكسل\)|المقياس|الدوران|ارتكاز/.test(label)) return 'transform';
    if (/الشفافية 0|وضع الدمج|خيارات الدمج/.test(label)) return 'appearance';
    if (/الكسب|التوازن|^الصوت$/.test(label)) return 'audio';
    if (/^الاسم$|البداية|دخول المصدر|خروج المصدر|السرعة/.test(label)) return 'timing';
    if (/حركة|مدة الدخول|مدة الخروج|تخفيف|انتقال|اتجاه الانتقال|مدة الانتقال/.test(label)) return 'motion';
    return 'kind';
  };
  const buckets = new Map<string, HTMLElement[]>();
  for (const child of Array.from(grid.children) as HTMLElement[]) {
    const label = child.querySelector('label')?.textContent?.trim() ?? '';
    const key = groupOf(label);
    buckets.set(key, [...(buckets.get(key) ?? []), child]);
  }
  const out: HTMLElement[] = [];
  for (const key of order) {
    const fields = buckets.get(key);
    if (!fields?.length) continue;
    // Media/sequence have no kind-specific fields beyond the shared
    // ones; their kind bucket would only hold stray notes.
    const details = el('details', 'grp59');
    details.dataset.group59 = key;
    if (key === 'kind' || key === 'transform') details.open = true;
    const summary = el('summary', 'grp59-head');
    summary.append(el('span', 'grp59-title', titles[key]),
      el('span', 'grp59-sum', summaries[key] ?? ''));
    const inner = el('div', 'field-grid grp59-body');
    inner.append(...fields);
    details.append(summary, inner);
    out.push(details);
  }
  return out;
}

function renderInspector(): void {
  const body = ui.inspectorBody;
  body.replaceChildren();
  const s = seq();
  const selection = store.state.session.selection;
  const found = selectedClip();

  if (found && selection.length === 1) {
    const { track, clip } = found;
    const kindAr = {
      media: 'مقطع وسائط', sequence: 'تسلسل متداخل', adjustment: 'طبقة تعديل',
      caption: 'كابشن', text: 'نص', shape: 'شكل', background: 'خلفية', motion: 'عنصر موشن', vfx: 'مؤثر بصري', vector: 'شكل متجهي', particles: 'جسيمات/إضاءة',
    }[clip.kind];
    body.append(
      el('div', 'insp-title', clip.name),
      el('div', 'insp-sub',
        `${kindAr} · مسار «${track.name}» · المدة ${clipDurationFrames(clip)} إطار · ` +
        `ينتهي عند ${formatTimecode(clipEndFrame(clip), s.fps)}` +
        (clip.enabled === false ? ' · معطّل' : '') +
        (clip.frozen ? ' · مجمّد' : '') +
        (clip.mask ? ' · مقنّع' : '')),
    );
    if (clip.kind === 'media' || clip.kind === 'adjustment') {
      const gradeBtn = iconButton('palette', 'فتح مساحة اللون', 'درجة وعجلات ومنحنيات وLUT وكروما لهذا المقطع',
        () => toggleColorPanel(true));
      const gradeRow = el('div', 'panel-actions');
      gradeRow.append(gradeBtn);
      body.append(gradeRow);
    }
    const patch = (label: string, field: string, p: ClipPatch): boolean =>
      run(label, (st) => updateClipProps(st, clip.id, p), `clip:${clip.id}:${field}`);
    // Phase 5: fields show the animated value at the playhead; editing a
    // keyframed property writes a keyframe at the playhead instead.
    const localFrame = Math.min(clipDurationFrames(clip) - 1,
      Math.max(0, store.state.session.playheadFrame - clip.startFrame));
    const animated = evaluateClipAnimated(clip, localFrame);
    const animNum = (
      label: string, prop: AnimatableProp, comp: number | null, value: number,
      step: string, staticPatch: (v: number) => ClipPatch,
    ): HTMLElement => numField(label, value, step, (v) => {
      const track = clip.keyframes?.[prop];
      if (track && track.length > 0) {
        const existing = track.find((kf) => kf.frame === localFrame);
        let nextValue: number | number[];
        if (comp === null) nextValue = v;
        else {
          const base = existing && Array.isArray(existing.value)
            ? [...existing.value]
            : prop === 'position'
              ? [animated.transform.x, animated.transform.y]
              : [0, 0, 0];
          base[comp] = v;
          nextValue = base;
        }
        const keyframes: ClipKeyframes = {
          ...(clip.keyframes ?? {}),
          [prop]: upsertKeyframe(track, {
            frame: localFrame, value: nextValue,
            easing: existing?.easing ?? 'bezier',
            ...(existing?.bezier ? { bezier: existing.bezier } : {}),
            ...(existing?.spatial ? { spatial: existing.spatial } : {}),
          }),
        };
        return run(`كي فريم ${label}`,
          (st) => setClipKeyframes(st, clip.id, keyframes),
          `kf:${clip.id}:${prop}`);
      }
      return patch(label, prop, staticPatch(v));
    });
    const animColor = (
      label: string, value: string, staticPatch: (v: string) => ClipPatch,
    ): HTMLElement => colorField(label, value, (v) => {
      const track = clip.keyframes?.fillColor;
      if (track && track.length > 0) {
        const existing = track.find((kf) => kf.frame === localFrame);
        const keyframes: ClipKeyframes = {
          ...(clip.keyframes ?? {}),
          fillColor: upsertKeyframe(track, {
            frame: localFrame, value: hexToRgb(v),
            easing: existing?.easing ?? 'bezier',
          }),
        };
        return run(`كي فريم ${label}`,
          (st) => setClipKeyframes(st, clip.id, keyframes),
          `kf:${clip.id}:fillColor`);
      }
      return patch(label, 'fillColor', staticPatch(v));
    });
    const grid = el('div', 'field-grid');
    const nameWrap = el('div', 'field wide');
    const nameInput = el('input');
    nameInput.type = 'text';
    nameInput.value = clip.name;
    nameInput.addEventListener('input', () => {
      if (nameInput.value.trim()) patch('تسمية المقطع', 'name', { name: nameInput.value });
    });
    nameInput.addEventListener('change', () => window.setTimeout(() => render(), 0));
    nameInput.setAttribute('aria-label', 'الاسم');
  nameWrap.append(el('label', undefined, 'الاسم'), nameInput);
    grid.append(nameWrap);
    grid.append(
      numField('البداية (إطار)', clip.startFrame, '1', (v) => patch('نقل المقطع', 'start', { startFrame: v })),
      numField('دخول المصدر', clip.sourceIn, '1', (v) => patch('قص الدخول', 'sourceIn', { sourceIn: v })),
      numField('خروج المصدر', clip.sourceOut, '1', (v) => patch('قص الخروج', 'sourceOut', { sourceOut: v })),
      numField('السرعة ×', clip.speed, '0.05', (v) => patch('سرعة المقطع', 'speed', { speed: v })),
      animNum('الشفافية 0–1', 'opacity', null, animated.opacity, '0.05', (v) => ({ opacity: v })),
      animNum('X (بكسل)', 'position', 0, animated.transform.x, '1', (v) => ({ transform: { x: v } })),
      animNum('Y (بكسل)', 'position', 1, animated.transform.y, '1', (v) => ({ transform: { y: v } })),
      animNum('المقياس', 'scale', null, animated.transform.scale, '0.05', (v) => ({ transform: { scale: v } })),
      animNum('إطالة أفقية', 'scaleX', null, animated.transform.scaleX ?? 1, '0.05', (v) => ({ transform: { scaleX: v } })),
      animNum('إطالة عمودية', 'scaleY', null, animated.transform.scaleY ?? 1, '0.05', (v) => ({ transform: { scaleY: v } })),
      animNum('الدوران °', 'rotation', null, animated.transform.rotation, '1', (v) => ({ transform: { rotation: v } })),
      animNum('ارتكاز X', 'anchorX', null, animated.transform.anchorX ?? 0, '5', (v) => ({ transform: { anchorX: v } })),
      animNum('ارتكاز Y', 'anchorY', null, animated.transform.anchorY ?? 0, '5', (v) => ({ transform: { anchorY: v } })),
      animNum('الكسب dB', 'audioGainDb', null, animated.audio.gainDb, '0.5', (v) => ({ audio: { gainDb: v } })),
      animNum('التوازن -1..1', 'audioPan', null, animated.audio.pan, '0.05', (v) => ({ audio: { pan: v } })),
    );
    if (clip.kind !== 'adjustment' && clip.kind !== 'caption') {
      const blendWrap = el('div', 'field');
      const blendSelect = el('select');
      const blendLabels: Record<string, string> = Object.fromEntries(
        BLEND_CATALOG.map((b) => [b.mode, b.nameAr]));
      for (const [value, label] of Object.entries(blendLabels)) {
        const opt = el('option', undefined, label);
        opt.value = value;
        blendSelect.append(opt);
      }
      blendSelect.value = clip.blendMode;
      blendSelect.addEventListener('change', () => {
        patch('وضع الدمج', 'blend', { blendMode: blendSelect.value as Clip['blendMode'] });
        window.setTimeout(() => render(), 0);
      });
      blendSelect.setAttribute('aria-label', 'وضع الدمج');
  blendWrap.append(el('label', undefined, 'وضع الدمج'), blendSelect);
      grid.append(blendWrap);
      // 5.9 blending options (4.4.5): stroke / color overlay /
      // gradient overlay / outer glow, same scene+compositor path
      // in preview and export, undoable via patch.
      const layerStyle = normalizeLayerStyle59(clip.layerStyle);
      const stylePatch = (
        label: string, key: string,
        mutate: (style: ReturnType<typeof normalizeLayerStyle59>) => void,
      ): boolean => {
        const next = normalizeLayerStyle59(clip.layerStyle);
        mutate(next);
        return patch(label, key, { layerStyle: next });
      };
      grid.append(
        checkField('خيارات الدمج: حد خارجي Stroke', layerStyle.stroke.enabled,
          (v) => stylePatch('حد خارجي', 'ls-stroke-on',
            (st) => { st.stroke.enabled = v; })),
        colorField('خيارات الدمج: لون الحد', layerStyle.stroke.color,
          (v) => stylePatch('لون الحد', 'ls-stroke-color',
            (st) => { st.stroke.color = v; })),
        numField('خيارات الدمج: سماكة الحد px', layerStyle.stroke.sizePx, '1',
          (v) => stylePatch('سماكة الحد', 'ls-stroke-size',
            (st) => { st.stroke.sizePx = v; })),
        numField('خيارات الدمج: شفافية الحد 0–1', layerStyle.stroke.opacity, '0.05',
          (v) => stylePatch('شفافية الحد', 'ls-stroke-op',
            (st) => { st.stroke.opacity = v; })),
        checkField('خيارات الدمج: تراكب لوني', layerStyle.colorOverlay.enabled,
          (v) => stylePatch('تراكب لوني', 'ls-color-on',
            (st) => { st.colorOverlay.enabled = v; })),
        colorField('خيارات الدمج: لون التراكب', layerStyle.colorOverlay.color,
          (v) => stylePatch('لون التراكب', 'ls-color',
            (st) => { st.colorOverlay.color = v; })),
        numField('خيارات الدمج: شفافية التراكب اللوني 0–1',
          layerStyle.colorOverlay.opacity, '0.05',
          (v) => stylePatch('شفافية التراكب اللوني', 'ls-color-op',
            (st) => { st.colorOverlay.opacity = v; })),
        checkField('خيارات الدمج: تراكب متدرج', layerStyle.gradientOverlay.enabled,
          (v) => stylePatch('تراكب متدرج', 'ls-grad-on',
            (st) => { st.gradientOverlay.enabled = v; })),
        colorField('خيارات الدمج: متدرج من', layerStyle.gradientOverlay.color1,
          (v) => stylePatch('لون المتدرج الأول', 'ls-grad1',
            (st) => { st.gradientOverlay.color1 = v; })),
        colorField('خيارات الدمج: متدرج إلى', layerStyle.gradientOverlay.color2,
          (v) => stylePatch('لون المتدرج الثاني', 'ls-grad2',
            (st) => { st.gradientOverlay.color2 = v; })),
        numField('خيارات الدمج: زاوية المتدرج °', layerStyle.gradientOverlay.angleDeg, '5',
          (v) => stylePatch('زاوية المتدرج', 'ls-grad-angle',
            (st) => { st.gradientOverlay.angleDeg = v; })),
        numField('خيارات الدمج: شفافية المتدرج 0–1',
          layerStyle.gradientOverlay.opacity, '0.05',
          (v) => stylePatch('شفافية المتدرج', 'ls-grad-op',
            (st) => { st.gradientOverlay.opacity = v; })),
        checkField('خيارات الدمج: توهج خارجي', layerStyle.outerGlow.enabled,
          (v) => stylePatch('توهج خارجي', 'ls-glow-on',
            (st) => { st.outerGlow.enabled = v; })),
        colorField('خيارات الدمج: لون التوهج', layerStyle.outerGlow.color,
          (v) => stylePatch('لون التوهج', 'ls-glow-color',
            (st) => { st.outerGlow.color = v; })),
        numField('خيارات الدمج: حجم التوهج px', layerStyle.outerGlow.sizePx, '2',
          (v) => stylePatch('حجم التوهج', 'ls-glow-size',
            (st) => { st.outerGlow.sizePx = v; })),
        numField('خيارات الدمج: انتشار التوهج 0–1', layerStyle.outerGlow.spread, '0.05',
          (v) => stylePatch('انتشار التوهج', 'ls-glow-spread',
            (st) => { st.outerGlow.spread = v; })),
        numField('خيارات الدمج: شفافية التوهج 0–1', layerStyle.outerGlow.opacity, '0.05',
          (v) => stylePatch('شفافية التوهج', 'ls-glow-op',
            (st) => { st.outerGlow.opacity = v; })),
      );
      const muteWrap = el('div', 'field');
      const muteLabel = el('label', 'check-label');
      const muteCheck = el('input');
      muteCheck.type = 'checkbox';
      muteCheck.checked = clip.muted;
      muteCheck.addEventListener('change', () => {
        patch(clip.muted ? 'إلغاء كتم المقطع' : 'كتم المقطع', 'muted', { muted: muteCheck.checked });
        window.setTimeout(() => render(), 0);
      });
      muteLabel.append(muteCheck, document.createTextNode('كتم صوت المقطع'));
      muteLabel.setAttribute('aria-label', 'الصوت');
  muteWrap.append(el('label', undefined, 'الصوت'), muteLabel);
      grid.append(muteWrap);
    }
    if (clip.kind === 'adjustment') {
      grid.append(
        animNum('السطوع -1..1', 'brightness', null, animated.grade.brightness, '0.05',
          (v) => ({ adjustment: { brightness: v } })),
        animNum('التباين 0..2', 'contrast', null, animated.grade.contrast, '0.05',
          (v) => ({ adjustment: { contrast: v } })),
        animNum('التشبع 0..2', 'saturation', null, animated.grade.saturation, '0.05',
          (v) => ({ adjustment: { saturation: v } })),
      );
      const note = el('div', 'field wide');
      note.append(el('label', undefined,
        'تُطبق طبقة التعديل على كل ما تحتها في ترتيب الطبقات، في المعاينة والتصدير.'));
      grid.append(note);
    }
    if (clip.kind === 'caption') {
      const textWrap = el('div', 'field wide');
      const area = el('textarea');
      area.rows = 3;
      area.value = clip.text ?? '';
      area.placeholder = 'نص الترجمة…';
      area.addEventListener('input', () => patch('نص الكابشن', 'text', { text: area.value }));
      area.addEventListener('change', () => window.setTimeout(() => render(), 0));
      area.setAttribute('aria-label', 'نص الكابشن');
  textWrap.append(el('label', undefined, 'نص الكابشن'), area);
      grid.append(textWrap);
    }
    if (clip.kind === 'text' && clip.textStyle) {
      const st = clip.textStyle;
      const textWrap = el('div', 'field wide');
      const area = el('textarea');
      area.rows = 3;
      area.value = clip.text ?? '';
      area.placeholder = 'نص العنصر…';
      area.addEventListener('input', () => patch('نص العنصر', 'text', { text: area.value }));
      area.addEventListener('change', () => window.setTimeout(() => render(), 0));
      area.setAttribute('aria-label', 'النص');
  textWrap.append(el('label', undefined, 'النص'), area);
      grid.append(textWrap);
      grid.append(
        selectField('الخط', st.fontFamily,
          [['Cairo', 'Cairo'], ['Tajawal', 'Tajawal'], ['Amiri', 'Amiri'],
            ...(store.state.project.userFonts ?? []).map(
              (f): [string, string] => [f.familyName, `${f.familyName} (مستخدم)`])],
          (v) => patch('خط النص', 'font', { textStyle: { fontFamily: v as TextStyle['fontFamily'] } })),
        selectField('الوزن', String(st.fontWeight), [['400', 'عادي'], ['700', 'عريض']],
          (v) => patch('وزن الخط', 'weight', { textStyle: { fontWeight: Number(v) as 400 | 700 } })),
        animNum('حجم الخط', 'fontSize', null, animated.textStyle?.fontSize ?? st.fontSize, '1', (v) => ({ textStyle: { fontSize: v } })),
        animColor('لون النص', animated.textStyle?.color ?? st.color, (v) => ({ textStyle: { color: v } })),
        selectField('الاتجاه', st.direction, [['rtl', 'عربي RTL'], ['ltr', 'لاتيني LTR']],
          (v) => patch('اتجاه النص', 'dir', { textStyle: { direction: v as TextStyle['direction'] } })),
        selectField('المحاذاة', st.align,
          [['start', 'البداية'], ['center', 'المنتصف'], ['end', 'النهاية']],
          (v) => patch('محاذاة النص', 'align', { textStyle: { align: v as TextStyle['align'] } })),
        numField('عرض الصندوق', st.boxWidth, '10', (v) => patch('صندوق النص', 'boxW', { textStyle: { boxWidth: v } })),
        numField('ارتفاع الصندوق', st.boxHeight, '10', (v) => patch('صندوق النص', 'boxH', { textStyle: { boxHeight: v } })),
        numField('ارتفاع السطر', st.lineHeight, '0.05', (v) => patch('ارتفاع السطر', 'lineH', { textStyle: { lineHeight: v } })),
        colorField('لون الحد', st.strokeColor, (v) => patch('حد النص', 'strokeColor', { textStyle: { strokeColor: v } })),
        numField('سماكة الحد', st.strokeWidth, '0.5', (v) => patch('حد النص', 'strokeW', { textStyle: { strokeWidth: v } })),
        colorField('لون الظل', st.shadowColor, (v) => patch('ظل النص', 'shadowColor', { textStyle: { shadowColor: v } })),
        numField('تمويه الظل', st.shadowBlur, '1', (v) => patch('ظل النص', 'shadowBlur', { textStyle: { shadowBlur: v } })),
        colorField('لون الخلفية', st.backgroundColor, (v) => patch('خلفية النص', 'bgColor', { textStyle: { backgroundColor: v } })),
        numField('شفافية الخلفية', st.backgroundOpacity, '0.05', (v) => patch('خلفية النص', 'bgOp', { textStyle: { backgroundOpacity: v } })),
        numField('الحشوة', st.padding, '2', (v) => patch('حشوة النص', 'padding', { textStyle: { padding: v } })),
        numField('استدارة الزوايا', st.cornerRadius, '2', (v) => patch('زوايا النص', 'radius', { textStyle: { cornerRadius: v } })),
      );
    }
    if (clip.kind === 'shape' && clip.shape) {
      const entry = shapeById(clip.shape.catalogId);
      const note = el('div', 'field wide');
      note.append(el('label', undefined,
        `الشكل المرفق: ${entry?.nameAr ?? clip.shape.catalogId} · ${entry?.categoryAr ?? ''}`));
      grid.append(note,
        animNum('عرض الشكل', 'shapeWidth', null, animated.shape?.width ?? clip.shape.width, '10', (v) => ({ shape: { width: v } })),
        animNum('ارتفاع الشكل', 'shapeHeight', null, animated.shape?.height ?? clip.shape.height, '10', (v) => ({ shape: { height: v } })),
        checkField('قلب أفقي', clip.shape.flipX, (v) => patch('قلب الشكل', 'flipX', { shape: { flipX: v } })),
        checkField('قلب عمودي', clip.shape.flipY, (v) => patch('قلب الشكل', 'flipY', { shape: { flipY: v } })),
      );
    }
    if (clip.kind === 'background' && clip.background) {
      const bgStyle = clip.background;
      grid.append(
        selectField('نوع الخلفية', bgStyle.type, [['solid', 'لون ثابت'], ['gradient', 'تدرج']],
          (v) => patch('نوع الخلفية', 'bgType', { background: { type: v as BackgroundStyle['type'] } })),
        animColor('اللون الأول', animated.background?.color1 ?? bgStyle.color1, (v) => ({ background: { color1: v } })),
        colorField('اللون الثاني', bgStyle.color2, (v) => patch('لون الخلفية', 'bgC2', { background: { color2: v } })),
        numField('زاوية التدرج °', bgStyle.angle, '5', (v) => patch('زاوية التدرج', 'bgAngle', { background: { angle: v } })),
      );
    }
    // Animation presets + transition (visual clips)
    if (clip.kind !== 'caption' && clip.kind !== 'adjustment') {
      const animation = clip.animation ?? defaultAnimation();
      const presetOptions: [string, string][] = [
        ['none', 'بدون'],
        ...ANIMATION_CATALOG.map((a): [string, string] => [a.preset, a.nameAr]),
      ];
      const easingOptions: [string, string][] = [
        ['linear', 'خطي'], ['ease-in', 'تسارع'], ['ease-out', 'تباطؤ'], ['ease-in-out', 'ناعم'],
      ];
      const patchAnim = (label: string, field: string, next: typeof animation): boolean =>
        patch(label, field, { animation: next });
      grid.append(
        selectField('حركة الدخول', animation.in.preset, presetOptions, (v) => patchAnim(
          'حركة الدخول', 'animIn',
          { ...animation, in: { ...animation.in, preset: v as typeof animation.in.preset } })),
        numField('مدة الدخول (إطار)', animation.in.durationFrames, '1', (v) => patchAnim(
          'مدة حركة الدخول', 'animInDur',
          { ...animation, in: { ...animation.in, durationFrames: Math.round(v) } })),
        selectField('تخفيف الدخول', animation.in.easing, easingOptions, (v) => patchAnim(
          'تخفيف الدخول', 'animInEase',
          { ...animation, in: { ...animation.in, easing: v as typeof animation.in.easing } })),
        selectField('حركة الخروج', animation.out.preset, presetOptions, (v) => patchAnim(
          'حركة الخروج', 'animOut',
          { ...animation, out: { ...animation.out, preset: v as typeof animation.out.preset } })),
        numField('مدة الخروج (إطار)', animation.out.durationFrames, '1', (v) => patchAnim(
          'مدة حركة الخروج', 'animOutDur',
          { ...animation, out: { ...animation.out, durationFrames: Math.round(v) } })),
      );
      const tr = clip.transitionIn;
      grid.append(
        selectField('انتقال الدخول', tr?.type ?? 'none', [
          ['none', 'بدون انتقال'],
          ...TRANSITION_CATALOG.map((d): [string, string] => [d.type, d.nameAr]),
        ], (v) => {
          if (v === 'none') {
            return run('إزالة الانتقال', (st2) => setClipTransition(st2, clip.id, null));
          }
          return run('تغيير الانتقال', (st2) => setClipTransition(st2, clip.id, {
            type: v as TransitionIn['type'],
            durationFrames: tr?.durationFrames ?? Math.max(1, Math.round(0.5 * fps())),
            direction: tr?.direction ?? 'right',
          }));
        }),
      );
      if (tr) {
        grid.append(
          numField('مدة الانتقال (إطار)', tr.durationFrames, '1', (v) => run(
            'مدة الانتقال', (st2) => setClipTransition(st2, clip.id,
              { ...tr, durationFrames: Math.round(v) }))),
          selectField('اتجاه الانتقال', tr.direction,
            [['right', 'يمين'], ['left', 'يسار'], ['down', 'أسفل'], ['up', 'أعلى']],
            (v) => run('اتجاه الانتقال', (st2) => setClipTransition(st2, clip.id,
              { ...tr, direction: v as TransitionIn['direction'] }))),
        );
      }
    }
    const anim59 = clip.animation ?? defaultAnimation();
    body.append(...propertiesGroups59(grid, clip.kind, {
      kind: kindAr,
      transform: `X ${Math.round(animated.transform.x)} · Y ${Math.round(animated.transform.y)} · مقياس ${animated.transform.scale.toFixed(2)} · ${Math.round(animated.transform.rotation)}°`,
      appearance: `شفافية ${Math.round(animated.opacity * 100)}%`,
      audio: `${animated.audio.gainDb.toFixed(1)} dB${clip.muted ? ' · مكتوم' : ''}`,
      timing: `${clipDurationFrames(clip)} إطار · سرعة ×${clip.speed}`,
      motion: `${anim59.in.preset} / ${anim59.out.preset}`,
    }));
    body.append(clipFeatureSection(clip, localFrame));
    body.append(features51.inspectorSection(clip));
    const section52 = features52.inspectorSection(clip);
    if (section52) body.append(section52);
    // Phase-5 keyframe diamonds per property + motion/captions shortcuts.
    const motionHead = el('div', 'panel-actions');
    motionHead.append(
      iconButton('film', 'مساحة الحركة', 'كي فريم ومنحنيات وتتبع وتثبيت وكاميرا',
        () => toggleMotionPanel(true)),
      iconButton('captions', 'مساحة الكابشن', 'cues وأنماط وSRT/VTT',
        () => toggleCaptionsPanel(true)),
    );
    body.append(motionHead);
    const diamondProps: [AnimatableProp, string][] = [
      ['position', 'الموضع'], ['scale', 'المقياس'], ['rotation', 'الدوران'],
      ['opacity', 'الشفافية'], ['anchorX', 'ارتكاز X'], ['anchorY', 'ارتكاز Y'],
      ['exposure', 'التعريض'], ['brightness', 'السطوع'], ['contrast', 'التباين'],
      ['saturation', 'التشبع'], ['audioGainDb', 'كسب الصوت'], ['audioPan', 'توازن الصوت'],
      ...(clip.kind === 'text'
        ? [['fontSize', 'حجم الخط'], ['fillColor', 'لون النص']] as [AnimatableProp, string][]
        : []),
      ...(clip.kind === 'shape'
        ? [['shapeWidth', 'عرض الشكل'], ['shapeHeight', 'ارتفاع الشكل']] as [AnimatableProp, string][]
        : []),
      ...(clip.kind === 'background'
        ? [['fillColor', 'لون الخلفية']] as [AnimatableProp, string][] : []),
    ];
    for (const [prop, label] of diamondProps) {
      const track = clip.keyframes?.[prop] ?? [];
      const has = track.some((kf) => kf.frame === localFrame);
      const row = el('div', 'kf-diamond-row');
      row.append(el('span', 'prop-name', `${label} (${track.length})`));
      row.append(
        iconButton('chevronLeft', '', `كي فريم ${label} السابق`, () => {
          const target = [...track].reverse().find((kf) => kf.frame < localFrame);
          if (target) { setPlayhead(clip.startFrame + target.frame); render({ light: true }); }
          else setStatus('لا كي فريم سابق', true);
        }),
        iconButton(has ? 'keyframe' : 'keyframeOff', '', `إضافة/حذف كي فريم ${label} عند المؤشر`, () => {
          const value = prop === 'position'
            ? [animated.transform.x, animated.transform.y]
            : prop === 'fillColor'
              ? hexToRgb(animated.textStyle?.color
                ?? animated.background?.color1 ?? '#ffffff')
              : ({
                scale: animated.transform.scale, rotation: animated.transform.rotation,
                opacity: animated.opacity,
                anchorX: animated.transform.anchorX ?? 0,
                anchorY: animated.transform.anchorY ?? 0,
                exposure: animated.grade.exposure,
                brightness: animated.grade.brightness,
                contrast: animated.grade.contrast,
                saturation: animated.grade.saturation,
                audioGainDb: animated.audio.gainDb, audioPan: animated.audio.pan,
                fontSize: animated.textStyle?.fontSize ?? 72,
                shapeWidth: animated.shape?.width ?? 200,
                shapeHeight: animated.shape?.height ?? 200,
              } as Record<string, number>)[prop] ?? 0;
          const next = has
            ? removeKeyframe(track, localFrame)
            : upsertKeyframe(track, { frame: localFrame, value, easing: 'bezier' });
          const keyframes: ClipKeyframes = { ...(clip.keyframes ?? {}) };
          if (next.length > 0) keyframes[prop] = next;
          else delete keyframes[prop];
          run(has ? `حذف كي فريم ${label}` : `إضافة كي فريم ${label}`,
            (st) => setClipKeyframes(st, clip.id, keyframes));
        }),
        iconButton('chevronRight', '', `كي فريم ${label} التالي`, () => {
          const target = track.find((kf) => kf.frame > localFrame);
          if (target) { setPlayhead(clip.startFrame + target.frame); render({ light: true }); }
          else setStatus('لا كي فريم تالٍ', true);
        }),
      );
      body.append(row);
    }
    const asset = assetOfClip(clip);
    if (asset) {
      body.append(el('div', 'insp-sub', `المصدر: ${asset.name} (${STATE_AR[asset.state]})`));
    }
    return;
  }

  if (selection.length > 1) {
    body.append(
      el('div', 'insp-title', `${selection.length} مقاطع محددة`),
      el('div', 'insp-sub', 'اسحب أيّاً منها لنقل المجموعة، أو انسخها/جمّعها مركّباً/احفظها قالباً.'),
    );
    const row = el('div', 'panel-actions');
    row.append(
      button('نسخ المحدد', 'نسخ للحافظة (Ctrl+C)', () => features51.copySelection()),
      button('مقطع مركّب', 'تجميع المحدد في تسلسل متداخل', () => features51.makeCompound()),
      button('حفظ كقالب', 'حفظ المحدد قالباً داخل المشروع',
        () => features51.saveSelectionAsProjectTemplate()),
    );
    body.append(row);
    // 5.9 bulk edit: shared properties + group operations.
    body.append(bulkSection59(projectBulkHost59));
    return;
  }

  const asset = selectedAsset();
  if (asset) {
    body.append(
      el('div', 'insp-title', asset.name),
      el('div', 'insp-sub', `${assetMeta(asset)} · ${STATE_AR[asset.state]}`),
    );
  }
  body.append(el('div', 'insp-title', `التسلسل: ${s.name}`));
  const clipCount = s.tracks.reduce((n, t) => n + t.clips.length, 0);
  const rows: [string, string][] = [
    ['الأبعاد', `${s.width}×${s.height}`],
    ['معدل الإطارات', `${s.fps.num}/${s.fps.den} (${Math.round(fps() * 100) / 100} fps)`],
    ['معدل الصوت', `${s.sampleRate} Hz`],
    ['لون الخلفية', s.backgroundColor ?? '#000000'],
    ['المدة', formatTimecode(sequenceDurationFrames(s), s.fps)],
    ['المسارات / المقاطع', `${s.tracks.length} / ${clipCount}`],
    ['العلامات', String(s.markers.length)],
  ];
  for (const [k, v] of rows) {
    const row = el('div', 'kv');
    row.append(el('span', undefined, k), el('b', undefined, v));
    body.append(row);
  }
  const settingsRow = el('div', 'panel-actions');
  const settingsBtn = button('إعدادات المشروع…',
    'أبعاد الفيديو ومعدل الإطارات ومعدل الصوت ولون الخلفية',
    () => executeCommand('project.settings'));
  settingsBtn.id = 'btn-project-settings59';
  settingsRow.append(settingsBtn);
  body.append(settingsRow);
  body.append(markersSection());
  const guide = el('div', 'guide');
  guide.append(
    el('div', undefined, 'حدّد مقطعاً لتحرير خصائصه هنا. اختصارات أساسية:'),
  );
  const shortcuts: [string, string][] = [
    ['Space', 'تشغيل/إيقاف'], ['الأسهم', 'إطار (Shift = 10)'], ['I / O', 'نطاق الدخول/الخروج'],
    ['Ctrl+K', 'تقسيم عند المؤشر'], ['Ctrl+D', 'تكرار'], ['Delete', 'حذف'],
    ['M', 'علامة'], ['Shift+M', 'علامة فصل'], ['Shift+E', 'تفعيل/تعطيل مقطع'],
    ['Shift+F', 'تجميد إطار'], ['G', 'أدلة الشبكة'],
    ['+ / -', 'تكبير التايملاين'], ['Ctrl+Z / Y', 'تراجع/إعادة'],
  ];
  for (const [key, desc] of shortcuts) {
    const line = el('div');
    const kbd = el('kbd', undefined, key);
    line.append(kbd, document.createTextNode(` ${desc}`));
    guide.append(line);
  }
  body.append(guide);
}

// ---------------------------------------------------------------- track headers
const TRACK_KIND_AR: Record<TrackKind, string> = {
  video: 'فيديو', audio: 'صوت', adjustment: 'تعديل', caption: 'ترجمة',
};

function renderTrackHeaders(): void {
  ui.trackHeaders.replaceChildren();
  const spacer = el('div', 'ruler-spacer', 'المسارات');
  spacer.style.height = `${RULER_H}px`;
  ui.trackHeaders.append(spacer);
  seq().tracks.forEach((track, trackIndex) => {
    const head = el('div', 'track-head');
    head.style.height = `${track.height}px`;
    // 5.9: slim tracks (default 48/42) get one clear row — name, kind and
    // the flag buttons at 26px. Secondary controls (colour, height, order,
    // delete) live in a second row on tall tracks and behind the sliders
    // toggle on slim ones, so nothing is removed, only decluttered.
    const compact = track.height <= 54;
    head.classList.toggle('compact59', compact);
    head.classList.toggle('tiny59', track.height < 34);
    head.classList.toggle('is-locked59', track.locked);
    head.classList.toggle('is-muted59', track.muted);
    head.classList.toggle('is-hidden59', track.hidden);
    if (track.color) head.style.borderInlineStart = `4px solid ${track.color}`;
    const flag = (
      icon: IconName55, on: boolean, title: string, cls: string,
      apply: (t: Track) => Partial<Pick<Track, 'locked' | 'muted' | 'hidden'>>,
    ) => {
      const b = iconButton(icon, '', title, () => {
        run(title, (s) => setTrackFlags(s, track.id, apply(track)));
      });
      b.classList.add('track-flag59', cls);
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', title);
      return b;
    };
    const nameInput = el('input', 'track-name51');
    nameInput.type = 'text'; nameInput.value = track.name;
    nameInput.setAttribute('aria-label', `اسم المسار ${track.name}`);
    nameInput.addEventListener('change', () => {
      const name = nameInput.value.trim();
      if (name) run('تسمية مسار', (st) => setTrackFlags(st, track.id, { name }));
    });
    const colorInput = el('input', 'track-color51');
    colorInput.type = 'color'; colorInput.value = track.color ?? '#4f8cff';
    colorInput.title = 'لون المسار';
    colorInput.setAttribute('aria-label', `لون المسار ${track.name}`);
    colorInput.addEventListener('change', () => {
      run('لون مسار', (st) => setTrackFlags(st, track.id, { color: colorInput.value }));
    });
    const heightInput = el('input', 'track-height51');
    heightInput.type = 'number'; heightInput.min = '24'; heightInput.max = '400';
    heightInput.step = '4'; heightInput.value = String(track.height);
    heightInput.title = 'ارتفاع المسار';
    heightInput.setAttribute('aria-label', `ارتفاع المسار ${track.name}`);
    heightInput.addEventListener('change', () => {
      const height = Math.min(400, Math.max(24, Math.round(Number(heightInput.value) || track.height)));
      run('ارتفاع مسار', (st) => setTrackFlags(st, track.id, { height }));
    });
    const upBtn = iconButton('chevronUp', '', `نقل «${track.name}» لأعلى`, () => {
      run('ترتيب مسار', (st) => mutateProject51(st, (draft) => {
        const sq = seq();
        const idx = draft.project.sequences.findIndex((x) => x.id === sq.id);
        draft.project.sequences[idx] = moveTrack51(
          draft.project.sequences[idx]!, track.id, 'up');
      }));
    });
    const downBtn = iconButton('chevronDown', '', `نقل «${track.name}» لأسفل`, () => {
      run('ترتيب مسار', (st) => mutateProject51(st, (draft) => {
        const sq = seq();
        const idx = draft.project.sequences.findIndex((x) => x.id === sq.id);
        draft.project.sequences[idx] = moveTrack51(
          draft.project.sequences[idx]!, track.id, 'down');
      }));
    });
    const flags = el('span', 'track-flags59');
    flags.setAttribute('role', 'group');
    flags.setAttribute('aria-label', `حالة المسار ${track.name}`);
    flags.append(flag(track.locked ? 'lock' : 'unlock', track.locked,
      track.locked ? `فتح قفل «${track.name}»` : `قفل «${track.name}»`, 'flag-lock59',
      (t) => ({ locked: !t.locked })));
    // Mute only where audio can exist (audio + video tracks); hide only
    // where something is drawn. A flag already set on another kind keeps
    // its button so the state can always be undone from here.
    if (track.kind === 'audio' || track.kind === 'video' || track.muted) {
      flags.append(flag(track.muted ? 'mute' : 'volume', track.muted,
        track.muted ? `إلغاء كتم «${track.name}»` : `كتم «${track.name}»`, 'flag-mute59',
        (t) => ({ muted: !t.muted })));
    }
    if (track.kind !== 'audio' || track.hidden) {
      flags.append(flag(track.hidden ? 'eyeOff' : 'eye', track.hidden,
        track.hidden ? `إظهار «${track.name}»` : `إخفاء «${track.name}»`, 'flag-hide59',
        (t) => ({ hidden: !t.hidden })));
    }
    const mainRow = el('div', 'track-main59');
    mainRow.append(nameInput, el('span', 't-kind', TRACK_KIND_AR[track.kind]), flags);
    const subRow = el('div', 'track-sub59');
    subRow.append(colorInput, heightInput, upBtn, downBtn);
    if (track.clips.length === 0) {
      const deleteTrackBtn = iconButton('trash', '', `حذف المسار الفارغ «${track.name}»`, () => {
        run(`حذف مسار «${track.name}»`, (s) => removeTrack(s, track.id));
      });
      deleteTrackBtn.setAttribute('aria-label', `حذف المسار الفارغ «${track.name}»`);
      subRow.append(deleteTrackBtn);
    }
    if (compact) {
      const propsBtn = iconButton('sliders', '', `خصائص المسار «${track.name}»`, () => {
        const open = head.classList.toggle('open59');
        propsBtn.setAttribute('aria-expanded', String(open));
      });
      propsBtn.classList.add('track-props59');
      propsBtn.setAttribute('aria-expanded', 'false');
      propsBtn.setAttribute('aria-label', `خصائص المسار «${track.name}»`);
      mainRow.append(propsBtn);
      head.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && head.classList.contains('open59')) {
          head.classList.remove('open59');
          propsBtn.setAttribute('aria-expanded', 'false');
          propsBtn.focus();
        }
      });
    }
    head.append(mainRow, subRow);
    const grip = el('div', 'track-resize57');
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'horizontal');
    grip.setAttribute('aria-label', `ارتفاع المسار ${track.name}`);
    grip.title = 'اسحب لتغيير ارتفاع المسار';
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      grip.setPointerCapture(ev.pointerId);
      const startY = ev.clientY;
      const next = (y: number) => Math.min(400,
        Math.max(24, Math.round(track.height + y - startY)));
      grip.onpointermove = (e) => { head.style.height = `${next(e.clientY)}px`; };
      grip.onpointerup = (e) => {
        grip.onpointermove = null;
        grip.onpointerup = null;
        const height = next(e.clientY);
        if (height !== track.height) {
          run('ارتفاع مسار', (st) => setTrackFlags(st, track.id, { height }));
        }
      };
    });
    head.append(grip);
    ui.trackHeaders.append(head);
  });
}
/** 5.9: one undoable step that sizes every track (S / M / L), scaled to
 * the slim defaults — M is the default (48 visual / 42 audio). */
function setAllTrackHeights57(value: string): void {
  const sizes: Record<string, { visual: number; audio: number }> = {
    s: { visual: 36, audio: 32 },
    m: { visual: 48, audio: 42 },
    l: { visual: 84, audio: 72 },
  };
  const size = sizes[value];
  if (!size) return;
  run('ارتفاع كل المسارات', (st) => mutateProject51(st, (draft) => {
    const sq = draft.project.sequences.find((x) => x.id === seq().id);
    for (const t of sq?.tracks ?? []) {
      t.height = t.kind === 'audio' ? size.audio : size.visual;
    }
  }));
}

// ---------------------------------------------------------------- timeline draw
function trackTop(index: number): number {
  let y = RULER_H;
  const tracks = seq().tracks;
  for (let i = 0; i < index; i++) y += tracks[i]!.height;
  return y;
}
function timelineHeight(): number {
  return RULER_H + seq().tracks.reduce((n, t) => n + t.height, 0);
}

const CLIP_COLORS: Record<string, string> = {
  video: '#2f6fd0', image: '#7a4fd0', audio: '#2e9e62',
  adjustment: '#d07f2f', caption: '#1f9e9a', sequence: '#4a55c9',
  text: '#c2185b', shape: '#00838f', background: '#5d4037',
  motion: '#7c3aed', vfx: '#db2777', vector: '#0e7490', particles: '#b45309',
};
function clipColor(clip: Clip): string {
  if (clip.kind !== 'media') return CLIP_COLORS[clip.kind]!;
  const asset = assetOfClip(clip);
  return CLIP_COLORS[asset?.kind ?? 'video']!;
}

let snapIndicatorFrame: number | null = null;
let hoverClipId56: string | null = null;

function drawTimeline(): void {
  const canvas = ui.canvas;
  const width = ui.canvasWrap.clientWidth;
  const height = timelineHeight();
  if (width <= 0) return;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const s = seq();
  const session = store.state.session;
  const x = (frame: number) => frameToPx(frame, viewStartFrame, ppf);

  ctx.fillStyle = '#191c25';
  ctx.fillRect(0, 0, width, height);

  // in/out range shading
  if (session.inFrame !== null || session.outFrame !== null) {
    const from = x(session.inFrame ?? 0);
    const to = x(session.outFrame ?? sequenceDurationFrames(s));
    ctx.fillStyle = 'rgba(79,140,255,0.13)';
    ctx.fillRect(Math.max(0, from), RULER_H, Math.min(width, to) - Math.max(0, from), height - RULER_H);
  }

  // track rows
  s.tracks.forEach((track, i) => {
    const top = trackTop(i);
    ctx.fillStyle = i % 2 ? '#1d2029' : '#20232f';
    ctx.fillRect(0, top, width, track.height);
    // 5.4: kind-coloured gutter strip at the row head (video blue,
    // audio green, adjustment amber, caption teal) — matches the track
    // header colour, so a track is recognisable at a glance.
    ctx.fillStyle = trackColor54(track.kind);
    ctx.fillRect(0, top, 4, track.height);
    if (track.locked) {
      ctx.fillStyle = 'rgba(255,179,64,0.06)';
      ctx.fillRect(0, top, width, track.height);
    }
    ctx.strokeStyle = '#33384a';
    ctx.beginPath();
    ctx.moveTo(0, top + track.height - 0.5);
    ctx.lineTo(width, top + track.height - 0.5);
    ctx.stroke();
  });

  // clips
  const selection = new Set(session.selection);
  s.tracks.forEach((track, i) => {
    const top = trackTop(i);
    for (const clip of track.clips) {
      const cx = x(clip.startFrame);
      const cw = Math.max(2, clipDurationFrames(clip) * ppf);
      if (cx + cw < 0 || cx > width) continue;
      const cy = top + 4;
      const ch = track.height - 8;
      const feat = clip;
      const disabled = feat.enabled === false;
      ctx.globalAlpha = disabled ? 0.35
        : track.hidden ? 0.35 : track.muted ? 0.6 : 1;
      const grad55 = clipGradient55(clip.kind, assetOfClip(clip)?.kind);
      const fill55 = ctx.createLinearGradient(cx, cy, cx, cy + ch);
      fill55.addColorStop(0, grad55.top);
      fill55.addColorStop(1, grad55.bottom);
      ctx.fillStyle = fill55;
      ctx.beginPath();
      ctx.roundRect(cx, cy, cw, ch, 5);
      ctx.fill();
      ctx.strokeStyle = grad55.border;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (disabled && cw > 8) {
        // Hatched + dashed outline: visibly out of the program.
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(cx, cy, cw, ch, 5);
        ctx.clip();
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        for (let hx = cx - ch; hx < cx + cw; hx += 9) {
          ctx.moveTo(hx, cy + ch);
          ctx.lineTo(hx + ch, cy);
        }
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = 'rgba(255,255,255,0.75)';
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.roundRect(cx + 0.5, cy + 0.5, Math.max(2, cw - 1), ch - 1, 5);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      // Fade wedges: translucent ramp showing the fade span at each end.
      const fadeInPx = Math.min(cw, (feat.fadeInFrames ?? 0) * ppf);
      const fadeOutPx = Math.min(cw, (feat.fadeOutFrames ?? 0) * ppf);
      if (fadeInPx > 3) {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.moveTo(cx, cy + ch);
        ctx.lineTo(cx + fadeInPx, cy);
        ctx.lineTo(cx + fadeInPx, cy + ch);
        ctx.closePath();
        ctx.fill();
      }
      if (fadeOutPx > 3) {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        ctx.moveTo(cx + cw, cy + ch);
        ctx.lineTo(cx + cw - fadeOutPx, cy);
        ctx.lineTo(cx + cw - fadeOutPx, cy + ch);
        ctx.closePath();
        ctx.fill();
      }
      if (feat.mask && cw > 16 && ch > 14) {
        // Dashed inset rectangle: this clip is masked.
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(cx + 4.5, cy + 4.5, cw - 9, ch - 9);
        ctx.setLineDash([]);
      }
      if (feat.frozen && cw > 18) {
        // Pause badge at the clip head: frozen frame.
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.beginPath();
        ctx.roundRect(cx + cw - 17, cy + 3, 14, 14, 3);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillRect(cx + cw - 13.5, cy + 6, 2.5, 8);
        ctx.fillRect(cx + cw - 9, cy + 6, 2.5, 8);
      }
      // trim handles (5.6: wider/brighter on hover or selection, with a
      // grip line so the grabbable edge reads before the drag)
      const hover56 = clipHoverStyle56(
        selection.has(clip.id), hoverClipId56 === clip.id, cw);
      ctx.fillStyle = `rgba(0,0,0,${hover56.handleAlpha})`;
      ctx.fillRect(cx, cy, hover56.handlePx, ch);
      ctx.fillRect(cx + cw - hover56.handlePx, cy, hover56.handlePx, ch);
      if (hoverClipId56 === clip.id && !selection.has(clip.id) && cw > 10) {
        ctx.strokeStyle = hover56.outlineColor;
        ctx.lineWidth = hover56.outlineWidth;
        ctx.beginPath();
        ctx.roundRect(cx + 1, cy + 1, Math.max(2, cw - 2), ch - 2, 5);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (selection.has(clip.id)) {
        // 5.4: prominent selection — gold outline plus a soft outer glow,
        // so the selected clip reads clearly at any zoom or track colour.
        ctx.save();
        ctx.strokeStyle = 'rgba(255,211,77,0.35)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.roundRect(cx + 1, cy + 1, Math.max(2, cw - 2), ch - 2, 5);
        ctx.stroke();
        ctx.restore();
        ctx.strokeStyle = '#ffd34d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(cx + 1, cy + 1, Math.max(2, cw - 2), ch - 2, 5);
        ctx.stroke();
        ctx.lineWidth = 1;
      }
      if (clip.transitionIn && cw > 10) {
        ctx.fillStyle = 'rgba(255,211,77,0.9)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.min(cw, clip.transitionIn.durationFrames * ppf), cy);
        ctx.lineTo(cx, cy + ch);
        ctx.closePath();
        ctx.fill();
      }
      // 5.7: filmstrip first (full strength), waveform on top of it in its
      // own lane, then the name on a dark band so it always stays readable.
      const wave = clip.mediaId ? waveformCache.get(clip.mediaId) : undefined;
      const hasWave = !!wave && wave.durationSec > 0 && cw > 12 && ch > 14;
      let hasStrip = false;
      // 5.1 filmstrip: lazy thumbnails for wide visual clips.
      if (clip.mediaId && cw > 44 && ch > 26 && yous) {
        const asset = assetOfClip(clip);
        if (asset && asset.kind !== 'audio' && asset.state === 'online') {
          const plan = planFilmstrip51({
            clip, fps: s.fps, clipWidthPx: cw,
            contentHash: asset.contentHash, targetThumbWidthPx: Math.max(48, Math.round(ch * 1.6)),
            thumbHeightPx: Math.max(24, Math.round(ch)),
          });
          ctx.save();
          ctx.beginPath(); ctx.roundRect(cx + 1, cy + 1, cw - 2, ch - 2, 4); ctx.clip();
          for (const sample of plan.samples) {
            const key = `${clip.mediaId}:${sample.sourceTimeSec.toFixed(2)}`;
            let img = filmstripCache51.get(key);
            if (!img) {
              img = new Image();
              setBounded58(filmstripCache51, key, img, FILMSTRIP_CACHE_CAP58);
              const atSec = sample.sourceTimeSec;
              void yous.assetThumbnail(clip.mediaId, atSec, 160).then((r) => {
                if (r?.dataUrl) { img!.src = r.dataUrl; img!.onload = () => drawTimeline(); }
              }).catch(() => undefined);
            }
            if (img.complete && img.naturalWidth > 0) {
              // Cover-crop: thumbnails keep their aspect ratio.
              const sw = Math.min(img.naturalWidth, img.naturalHeight * (sample.widthPx / ch));
              const sh = sw * (ch / sample.widthPx);
              ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh,
                cx + sample.xPx, cy, sample.widthPx, ch);
              hasStrip = true;
            }
          }
          ctx.restore();
        }
      }
      if (hasWave) {
        const asset = store.state.project.mediaPool.find((a) => a.id === clip.mediaId);
        const srcFps = asset?.probe.fps ? asset.probe.fps.num / asset.probe.fps.den : fps();
        const startSec = clip.sourceIn / srcFps;
        const endSec = clip.sourceOut / srcFps;
        const lane = hasStrip ? Math.max(12, ch * 0.4) : ch - 6;
        const laneTop = hasStrip ? cy + ch - lane - 1 : cy + 3;
        ctx.save();
        ctx.beginPath(); ctx.roundRect(cx + 1, cy + 1, cw - 2, ch - 2, 4); ctx.clip();
        if (hasStrip) {
          ctx.fillStyle = 'rgba(0,0,0,0.62)';
          ctx.fillRect(cx, laneTop, cw, lane + 1);
        }
        // Filled envelope, one column per pixel of the visible part only.
        const midY = laneTop + lane / 2;
        const amp = lane / 2 - 1;
        const from = Math.max(0, Math.floor(-cx));
        const to = Math.min(Math.ceil(cw), Math.ceil(width - cx));
        ctx.fillStyle = 'rgba(225,240,255,0.85)';
        for (let px = from; px < to; px++) {
          const sec = startSec + (px / Math.max(1, cw)) * (endSec - startSec);
          const idx = Math.min(wave!.peaks.length - 1,
            Math.max(0, Math.floor((sec / wave!.durationSec) * wave!.peaks.length)));
          const peak = wave!.peaks[idx]!;
          const top = midY - Math.max(0, peak.max) * amp;
          const bottom = midY - Math.min(0, peak.min) * amp;
          ctx.fillRect(cx + px, top, 1, Math.max(1, bottom - top));
        }
        ctx.restore();
      }
      if (cw > 34) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx + 4, cy, cw - 8, ch);
        ctx.clip();
        ctx.font = '12px Cairo, "Segoe UI", Tahoma, sans-serif';
        ctx.textBaseline = 'middle';
        const label = (clip.kind === 'caption' || clip.kind === 'text') && clip.text ? clip.text : clip.name;
        const media = hasStrip || hasWave;
        const ly = media ? cy + 10 : cy + ch / 2;
        if (media) {
          ctx.fillStyle = 'rgba(0,0,0,0.6)';
          ctx.fillRect(cx + 5, cy + 2, Math.min(cw - 10, ctx.measureText(label).width + 10), 17);
        }
        ctx.fillStyle = '#fff';
        // Mixed names read by their first letter; the timeline stays LTR.
        ctx.direction = /^[^A-Za-z\u0591-\u08ff]*[\u0591-\u08ff]/.test(label) ? 'rtl' : 'ltr';
        ctx.textAlign = 'left';
        ctx.fillText(label, cx + 10, ly);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
  });

  // ruler
  ctx.fillStyle = '#232633';
  ctx.fillRect(0, 0, width, RULER_H);
  ctx.strokeStyle = '#33384a';
  ctx.beginPath();
  ctx.moveTo(0, RULER_H - 0.5);
  ctx.lineTo(width, RULER_H - 0.5);
  ctx.stroke();
  const step = tickStepFrames();
  const firstTick = Math.max(0, Math.floor(viewStartFrame / step) * step);
  ctx.font = '10px Consolas, monospace';
  ctx.textBaseline = 'alphabetic';
  for (let f = firstTick; x(f) <= width; f += step) {
    const tx = x(f);
    ctx.strokeStyle = '#5a6178';
    ctx.beginPath();
    ctx.moveTo(tx, RULER_H - 8);
    ctx.lineTo(tx, RULER_H);
    ctx.stroke();
    ctx.fillStyle = '#9aa1b5';
    ctx.fillText(formatRulerLabel55(f, s.fps.num / s.fps.den), tx + 3, 12);
    // minor ticks
    const minor = step / 5;
    if (minor * ppf >= 6) {
      ctx.strokeStyle = '#3c4157';
      for (let m = 1; m < 5; m++) {
        const mx = x(f + minor * m);
        if (mx > width) break;
        ctx.beginPath();
        ctx.moveTo(mx, RULER_H - 4);
        ctx.lineTo(mx, RULER_H);
        ctx.stroke();
      }
    }
  }

  // markers (chapter markers: amber flag instead of the green diamond)
  for (const marker of s.markers) {
    const mx = x(marker.frame);
    if (mx < -10 || mx > width + 10) continue;
    const chapter = markerChapter(marker);
    ctx.strokeStyle = chapter ? 'rgba(255,179,64,0.6)' : 'rgba(62,207,142,0.55)';
    ctx.beginPath();
    ctx.moveTo(mx, RULER_H);
    ctx.lineTo(mx, height);
    ctx.stroke();
    if (chapter) {
      ctx.fillStyle = '#ffb340';
      ctx.fillRect(mx - 0.75, 12, 1.5, 15); // flag pole
      ctx.beginPath();
      ctx.moveTo(mx, 12);
      ctx.lineTo(mx + 10, 15.5);
      ctx.lineTo(mx, 19);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillStyle = '#3ecf8e';
      ctx.beginPath();
      ctx.moveTo(mx, 14);
      ctx.lineTo(mx + 5, 20);
      ctx.lineTo(mx, 26);
      ctx.lineTo(mx - 5, 20);
      ctx.closePath();
      ctx.fill();
    }
    if (marker.label) {
      ctx.font = '10px "Segoe UI", Tahoma, sans-serif';
      ctx.fillStyle = chapter ? '#ffb340' : '#3ecf8e';
      ctx.fillText(marker.label, mx + (chapter ? 12 : 7), 24);
    }
  }

  // snap indicator
  if (snapIndicatorFrame !== null) {
    const sx = x(snapIndicatorFrame);
    ctx.strokeStyle = '#ffb340';
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // playhead
  const px = x(session.playheadFrame);
  if (px >= -2 && px <= width + 2) {
    ctx.strokeStyle = '#ff4757';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.fillStyle = '#ff4757';
    ctx.beginPath();
    ctx.moveTo(px - 6, 0);
    ctx.lineTo(px + 6, 0);
    ctx.lineTo(px, 10);
    ctx.closePath();
    ctx.fill();
    // 5.4: precise time readout next to the playhead head (timecode at
    // the current frame, always LTR even in the Arabic RTL chrome).
    const tc = formatTimecode(session.playheadFrame, s.fps);
    ctx.font = '11px Consolas, monospace';
    const tcW = ctx.measureText(tc).width + 10;
    const tcX = Math.min(Math.max(2, px + 8), Math.max(2, width - tcW - 2));
    ctx.fillStyle = 'rgba(10,12,20,0.88)';
    ctx.beginPath();
    ctx.roundRect(tcX, 3, tcW, 16, 4);
    ctx.fill();
    ctx.fillStyle = '#ff8a93';
    ctx.textBaseline = 'middle';
    ctx.fillText(tc, tcX + 5, 11.5);
    ctx.textBaseline = 'alphabetic';
  }
}

/** Ruler tick step (frames) so labels stay ~80px apart at any zoom. */
function tickStepFrames(): number {
  const f = fps();
  const candidates = [
    1, 2, 5, 10, 15, Math.round(f), Math.round(f * 2), Math.round(f * 5),
    Math.round(f * 10), Math.round(f * 15), Math.round(f * 30), Math.round(f * 60),
    Math.round(f * 120), Math.round(f * 300), Math.round(f * 600),
  ];
  for (const c of candidates) if (c * ppf >= 80) return Math.max(1, c);
  return Math.round(f * 600);
}

// ---------------------------------------------------------------- timeline input
interface Hit { track: Track; trackIndex: number; clip?: Clip; frame: number; edge?: 'start' | 'end'; }

function hitTest(offsetX: number, offsetY: number): Hit | null {
  const frame = pxToFrame(offsetX, viewStartFrame, ppf);
  if (offsetY < RULER_H) return null;
  const tracks = seq().tracks;
  for (let i = 0; i < tracks.length; i++) {
    const top = trackTop(i);
    const track = tracks[i]!;
    if (offsetY >= top && offsetY < top + track.height) {
      const clip = track.clips.find(
        (c) => frame >= c.startFrame && frame < clipEndFrame(c),
      );
      let edge: Hit['edge'];
      if (clip) {
        const leftPx = frameToPx(clip.startFrame, viewStartFrame, ppf);
        const rightPx = frameToPx(clipEndFrame(clip), viewStartFrame, ppf);
        const edgePx = trimEdgePx56(rightPx - leftPx);
        if (offsetX - leftPx <= edgePx) edge = 'start';
        else if (rightPx - offsetX <= edgePx) edge = 'end';
      }
      return { track, trackIndex: i, clip, frame, edge };
    }
  }
  return null;
}

type DragMode = 'move' | TrimMode | 'slip' | 'slide';
interface DragState {
  mode: DragMode;
  label: string;
  startX: number;
  clipId: string;
  ids: string[];
  edge: 'start' | 'end';
  origStart: number;
  origEnd: number;
  targetTrackId: string | undefined;
  /** 5.9 group drag: layer delta applied to every selected clip. */
  trackDelta59?: number;
  origTrackId: string;
}
let drag: DragState | null = null;
let scrubbing = false;
let marquee51: { x1: number; y1: number; x2: number; y2: number } | null = null;

function canvasPos(ev: PointerEvent): { x: number; y: number } {
  const rect = ui.canvas.getBoundingClientRect();
  return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
}

ui.canvas.addEventListener('pointerdown', (ev) => {
  if (ev.button !== 0) return;
  const { x, y } = canvasPos(ev);
  ui.canvas.setPointerCapture(ev.pointerId);

  // 5.9: click anywhere seeks, clicking an element reveals its
  // properties — conflicts (blade / trim / Shift-toggle / marquee)
  // are decided in ui59-inspector.ts (timelinePress59).
  if (y < RULER_H) { // ruler: seek + scrub
    scrubbing = true;
    setPlayhead(pxToFrame(x, viewStartFrame, ppf));
    render({ light: true });
    return;
  }
  const hit = hitTest(x, y);
  if (!hit || !hit.clip) {
    // Empty track area or below the tracks: seek now, scrub on drag,
    // marquee selection alongside (settled on release, as before).
    scrubbing = true;
    marquee51 = { x1: x, y1: y, x2: x, y2: y };
    selectedAssetId = null;
    setPlayhead(pxToFrame(x, viewStartFrame, ppf));
    render({ light: true });
    return;
  }
  const clip = hit.clip;
  const selection = store.state.session.selection;
  const press59 = timelinePress59(
    tool, hit.edge ? 'clip-edge' : 'clip',
    ev.shiftKey, selection.includes(clip.id));

  if (press59.split) {
    const at = Math.round(hit.frame);
    run('تقسيم بالمشفرة', (s) => splitClip(s, clip.id, at).state);
    return;
  }

  // selection: Shift adds/toggles, plain click selects (keeping group if inside it)
  if (ev.shiftKey) {
    store.setSession({
      selection: selection.includes(clip.id)
        ? selection.filter((id) => id !== clip.id)
        : [...selection, clip.id],
    });
    // Shift-add seeks + reveals; Shift-toggle off does neither.
    if (press59.seek) setPlayhead(hit.frame);
    if (press59.revealInspector) revealInspector59();
    render();
    return;
  }
  if (!selection.includes(clip.id)) store.setSession({ selection: [clip.id] });
  selectedAssetId = null;
  // Clip body: playhead jumps to the press point and properties show
  // at once; the drag below (move/trim/slip/slide) then owns the
  // gesture. Trim grabs reveal without seeking.
  if (press59.seek) setPlayhead(hit.frame);
  if (press59.revealInspector) revealInspector59();

  const ids = store.state.session.selection;
  let mode: DragMode;
  let edge: 'start' | 'end' = hit.edge ?? 'end';
  if (tool === 'select') mode = hit.edge ? 'trim' : 'move';
  else if (tool === 'trim' || tool === 'ripple' || tool === 'roll') {
    mode = tool;
    if (!hit.edge) {
      const midPx = frameToPx((clip.startFrame + clipEndFrame(clip)) / 2, viewStartFrame, ppf);
      edge = x < midPx ? 'start' : 'end';
    }
  } else mode = tool as 'slip' | 'slide'; // blade returned above

  const labels: Record<DragMode, string> = {
    move: 'نقل مقطع', trim: 'قص مقطع', ripple: 'قص مموّج',
    roll: 'قص متدحرج', slip: 'انزلاق مصدر', slide: 'تحريك مقطع',
  };
  drag = {
    mode, label: labels[mode], startX: x, clipId: clip.id,
    ids: mode === 'move' ? [...ids] : [clip.id],
    edge, origStart: clip.startFrame, origEnd: clipEndFrame(clip),
    targetTrackId: undefined, origTrackId: clip.trackId,
  };
  try {
    store.beginTransaction(drag.label);
  } catch (e) {
    drag = null;
    setStatus(errText(e), true);
  }
  render();
});

ui.canvas.addEventListener('pointermove', (ev) => {
  const { x, y } = canvasPos(ev);
  if (marquee51) {
    marquee51.x2 = x; marquee51.y2 = y;
    // 5.9: empty-area drag scrubs the playhead (preview included)
    // while the marquee runs; the rect is drawn over the result.
    if (scrubbing) {
      setPlayhead(pxToFrame(x, viewStartFrame, ppf));
      render({ light: true });
    } else drawTimeline();
    const ctx = ui.canvas.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.strokeStyle = '#ffd34d';
      ctx.fillStyle = 'rgba(255,211,77,0.15)';
      const rx = Math.min(marquee51.x1, x), ry = Math.min(marquee51.y1, y);
      const rw = Math.abs(x - marquee51.x1), rh = Math.abs(y - marquee51.y1);
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
    }
    return;
  }
  if (scrubbing) {
    setPlayhead(pxToFrame(x, viewStartFrame, ppf));
    render({ light: true });
    return;
  }
  if (!drag) { // hover cursor + clip highlight + tooltip (5.6)
    const hit = y >= RULER_H ? hitTest(x, y) : null;
    ui.canvas.style.cursor =
      tool === 'blade' ? 'crosshair'
      : hit?.edge || tool === 'trim' || tool === 'ripple' || tool === 'roll' ? 'ew-resize'
      : hit?.clip ? 'grab' : 'default';
    const nextHover = hit?.clip?.id ?? null;
    ui.canvas.title = hit?.clip ? clipHoverTitle56({
      name: hit.clip.name, kind: hit.clip.kind,
      durationFrames: clipDurationFrames(hit.clip), fps: fps(),
      edge: hit.edge === 'start' ? 'start' : hit.edge === 'end' ? 'end' : null,
      disabled: hit.clip.enabled === false,
    }, ui54Locale) : '';
    if (nextHover !== hoverClipId56) {
      hoverClipId56 = nextHover;
      drawTimeline();
    }
    return;
  }

  let delta = Math.round((x - drag.startX) / ppf);
  snapIndicatorFrame = null;
  if (snapEnabled && drag.mode !== 'slip') {
    // snap the moving edge (clip start for move/slide, trimmed edge otherwise)
    const anchor = drag.mode === 'move' || drag.mode === 'slide'
      ? drag.origStart
      : drag.edge === 'start' ? drag.origStart : drag.origEnd;
    const index = buildEdgeIndex(store.state, new Set(drag.ids));
    const snapped = snapFrame(anchor + delta, index, SNAP_PX / ppf);
    if (snapped.snappedTo !== null) {
      delta = snapped.frame - anchor;
      snapIndicatorFrame = snapped.snappedTo;
    }
  }

  if (features52.magneticEnabled && drag.mode === 'move' && drag.ids.length === 1) {
    const snappedStart = features52.magneticSnapStart(
      drag.ids[0]!, drag.origStart + delta, drag.origTrackId);
    if (snappedStart !== drag.origStart + delta) {
      snapIndicatorFrame = snappedStart;
      delta = snappedStart - drag.origStart;
    }
  }

  if (drag.mode === 'move') {
    // 5.9: group drag also moves across layers (same track delta for
    // every selected clip; locked clips are excluded by the core).
    const hit = hitTest(x, y);
    if (hit) {
      const tracks = seq().tracks;
      const from = tracks.findIndex((t) => t.id === drag!.origTrackId);
      const to = tracks.indexOf(hit.track);
      drag.trackDelta59 = from >= 0 && to >= 0 ? to - from : 0;
      drag.targetTrackId = drag.ids.length === 1 && hit.track.id !== drag.origTrackId
        ? hit.track.id
        : undefined;
    }
  }

  const d = drag;
  try {
    store.updateTransaction((s) => {
      switch (d.mode) {
        case 'move':
          return d.ids.length > 1
            ? moveSelection59(s, d.ids, delta, d.trackDelta59 ?? 0).state
            : moveClips(s, d.ids, delta, d.targetTrackId);
        case 'trim': case 'ripple': case 'roll':
          return trimClip(s, d.clipId, d.edge, delta, d.mode);
        case 'slip': return slipClip(s, d.clipId, delta);
        case 'slide': return slideClip(s, d.clipId, delta);
      }
    });
    setStatus(d.label);
  } catch (e) {
    // invalid intermediate position (overlap/locked/bounds): keep last good
    // preview from the transaction and tell the user why.
    setStatus(errText(e), true);
  }
  render({ skipLibrary: true });
});

function endDrag(commit: boolean): void {
  if (!drag) return;
  if (commit) store.commitTransaction();
  else store.cancelTransaction();
  drag = null;
  snapIndicatorFrame = null;
  render();
}
ui.canvas.addEventListener('pointerup', (ev) => {
  scrubbing = false;
  if (marquee51) {
    const m = marquee51;
    marquee51 = null;
    if (Math.abs(m.x2 - m.x1) < 4 && Math.abs(m.y2 - m.y1) < 4) {
      // Plain empty click: playhead already moved on press; selection
      // clears as before and the inspector is NOT opened (5.9).
      if (!ev.shiftKey) store.setSession({ selection: [] });
    } else {
      const ids = selectClipsInPixelRect51(seq(), m, {
        viewStartFrame, pxPerFrame: ppf, tracksTopPx: RULER_H,
      });
      store.setSession({
        selection: ev.shiftKey
          ? [...new Set([...store.state.session.selection, ...ids])] : ids,
      });
      // 5.9: a marquee that selected elements shows their properties.
      if (ids.length > 0) revealInspector59();
      setStatus(`حُدّد ${ids.length} مقطعاً بالمستطيل`);
    }
    render();
    return;
  }
  endDrag(true);
});
ui.canvas.addEventListener('pointercancel', () => {
  scrubbing = false;
  marquee51 = null;
  endDrag(false);
});
ui.canvas.addEventListener('pointerleave', () => {
  if (hoverClipId56 !== null) {
    hoverClipId56 = null;
    ui.canvas.title = '';
    drawTimeline();
  }
});

// 5.9: the empty area below the tracks (visible when the timeline
// panel is taller than the tracks) seeks/scrubs like empty track
// space; a plain click there clears the selection, as on the canvas.
let belowScrub59: { x: number } | null = null;
const timelineScroll59 = document.getElementById('timeline-scroll');
timelineScroll59?.addEventListener('pointerdown', (ev) => {
  const rect = ui.canvas.getBoundingClientRect();
  if (ev.button !== 0 || ev.target === ui.canvas
    || ev.clientY <= rect.bottom || ev.clientX < rect.left) return;
  belowScrub59 = { x: ev.clientX };
  scrubbing = true;
  timelineScroll59.setPointerCapture(ev.pointerId);
  setPlayhead(pxToFrame(ev.clientX - rect.left, viewStartFrame, ppf));
  render({ light: true });
});
timelineScroll59?.addEventListener('pointermove', (ev) => {
  if (!belowScrub59 || !scrubbing) return;
  const rect = ui.canvas.getBoundingClientRect();
  setPlayhead(pxToFrame(ev.clientX - rect.left, viewStartFrame, ppf));
  render({ light: true });
});
timelineScroll59?.addEventListener('pointerup', (ev) => {
  if (!belowScrub59) return;
  const small = Math.abs(ev.clientX - belowScrub59.x) < 4;
  belowScrub59 = null;
  scrubbing = false;
  if (small && !ev.shiftKey) {
    store.setSession({ selection: [] });
    render();
  }
});

// zoom: Ctrl+wheel around the mouse; horizontal scroll: Shift+wheel / scrollbar
ui.canvas.addEventListener('wheel', (ev) => {
  const { x } = canvasPos(ev as unknown as PointerEvent);
  if (ev.ctrlKey || ev.metaKey) {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
    const z = zoomAround(viewStartFrame, ppf, factor, x);
    viewStartFrame = z.viewStartFrame;
    ppf = z.ppf;
    render({ light: true });
  } else if (ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) {
    ev.preventDefault();
    const delta = ev.shiftKey ? ev.deltaY : ev.deltaX;
    viewStartFrame = Math.max(0, viewStartFrame + delta / ppf);
    render({ light: true });
  }
}, { passive: false });

ui.zoomSlider.addEventListener('input', () => {
  const centerPx = ui.canvasWrap.clientWidth / 2;
  const z = zoomAround(viewStartFrame, ppf, sliderToPpf(Number(ui.zoomSlider.value)) / ppf, centerPx);
  viewStartFrame = z.viewStartFrame;
  ppf = z.ppf;
  render({ light: true });
});
ui.hScroll.addEventListener('input', () => {
  viewStartFrame = Number(ui.hScroll.value);
  render({ light: true });
});

function zoomFit(): void {
  const width = ui.canvasWrap.clientWidth;
  const dur = Math.max(sequenceDurationFrames(seq()), fps() * 10);
  ppf = clampPpf(width / dur);
  viewStartFrame = 0;
  render({ light: true });
}
function zoomStep(factor: number): void {
  const z = zoomAround(viewStartFrame, ppf, factor, ui.canvasWrap.clientWidth / 2);
  viewStartFrame = z.viewStartFrame;
  ppf = z.ppf;
  render({ light: true });
}

// 5.9 drag anything from the library to the timeline: media, text
// presets, templates, transitions, fonts, effects, shapes, motion,
// backgrounds, emoji/symbols, layouts (ui59-drop.ts payload). A drop
// indicator shows the target track/frame (or the clip an apply-item
// will land on; red = locked track). Locked tracks refuse clearly;
// every drop is one undo step.
let dropIndicator59: HTMLDivElement | null = null;
let dropLine59: HTMLDivElement | null = null;

function hideDropIndicator59(): void {
  if (dropIndicator59) dropIndicator59.hidden = true;
  if (dropLine59) dropLine59.hidden = true;
}

function showDropIndicator59(
  hit: Hit | null, applyToClip: boolean,
): void {
  if (!dropIndicator59) {
    dropIndicator59 = el('div', 'drop59-indicator');
    dropLine59 = el('div', 'drop59-line');
    ui.canvasWrap.append(dropIndicator59, dropLine59);
  }
  if (!hit) { hideDropIndicator59(); return; }
  const top = trackTop(hit.trackIndex);
  const frame = Math.max(0, Math.round(hit.frame));
  const x = frameToPx(frame, viewStartFrame, ppf);
  dropLine59!.hidden = false;
  dropLine59!.style.left = `${x}px`;
  dropLine59!.style.top = `${RULER_H}px`;
  dropLine59!.style.height = `${timelineHeight() - RULER_H}px`;
  dropIndicator59.hidden = false;
  dropIndicator59.classList.toggle('locked59', hit.track.locked);
  if (applyToClip && hit.clip) {
    const left = frameToPx(hit.clip.startFrame, viewStartFrame, ppf);
    const right = frameToPx(clipEndFrame(hit.clip), viewStartFrame, ppf);
    dropIndicator59.style.left = `${left}px`;
    dropIndicator59.style.width = `${Math.max(8, right - left)}px`;
  } else {
    dropIndicator59.style.left = `${x}px`;
    dropIndicator59.style.width = `${Math.max(24, elementDuration() * ppf)}px`;
  }
  dropIndicator59.style.top = `${top}px`;
  dropIndicator59.style.height = `${hit.track.height}px`;
}

const DROP_TYPES59 = [
  DROP_MIME59, BROWSER_DRAG_MIME,
  'application/x-yous-asset', 'application/x-yous-shape',
];

function dropPayloadFrom59(dt: DataTransfer | null): DropPayload59 | null {
  if (!dt) return null;
  const unified = parseDrop59(dt.getData(DROP_MIME59));
  if (unified) return unified;
  const browserRaw = dt.getData(BROWSER_DRAG_MIME);
  if (browserRaw) {
    try {
      const parsed = JSON.parse(browserRaw) as { id?: string };
      if (parsed.id) return { v: 1, source: 'browser', ref: parsed.id };
    } catch { /* fall through */ }
  }
  const shapeId = dt.getData('application/x-yous-shape');
  if (shapeId) return { v: 1, source: 'shape', ref: shapeId };
  const assetId = dt.getData('application/x-yous-asset');
  if (assetId) return { v: 1, source: 'asset', ref: assetId };
  return null;
}

/** Font drop: on a text clip apply (bulk when it is in a
 *  multi-selection); on empty timeline create text in that font. */
function applyFontDrop59(
  family: string, frame: number | undefined, trackId: string | undefined,
  targetClipId: string | undefined,
): void {
  const s = seq();
  const target = targetClipId ? findClip(s, targetClipId) : undefined;
  if (target && target.clip.kind === 'text') {
    const selection = store.state.session.selection;
    const ids = selection.length > 1 && selection.includes(target.clip.id)
      ? selection : [target.clip.id];
    let applied = 0;
    let locked = 0;
    const ok = run(`تطبيق خط «${family}»`, (st) => {
      let next = st;
      for (const id of ids) {
        const found = findClip(activeSequence(next), id);
        if (!found || found.clip.kind !== 'text') continue;
        if (found.track.locked) { locked++; continue; }
        next = updateClipProps(next, id, {
          textStyle: { fontFamily: family as TextStyle['fontFamily'] },
        });
        applied++;
      }
      if (applied === 0) {
        throw new Error('كل مقاطع النص المستهدفة على مسارات مقفلة');
      }
      return next;
    });
    if (ok) {
      selectAndReveal59(ids.filter((id) => {
        const f = findClip(seq(), id);
        return f && f.clip.kind === 'text';
      }));
      setStatus(`طُبق خط «${family}» على ${applied} مقطع نص`
        + (locked ? ` · استُثني ${locked} مقفلاً` : ''));
    }
    return;
  }
  if (target && target.clip.kind !== 'text') {
    setStatus('الخط يُفلات على مقطع نص لتطبيقه، أو على مكان فارغ لإنشاء نص به', true);
    return;
  }
  runAndSelect59(`نص بخط «${family}»`, (st) => addElementClip(st, {
    atFrame: frame, preferredTrackId: trackId,
    kind: 'text', name: `نص ${family}`, sourceIn: 0,
    sourceOut: elementDuration(), text: 'اكتب هنا',
    textStyle: {
      ...defaultTextStyle(),
      fontFamily: family as TextStyle['fontFamily'],
    },
    animation: {
      in: { preset: 'rise', durationFrames: 15, easing: 'ease-out' },
      out: { preset: 'fade', durationFrames: 12, easing: 'ease-in' },
    },
  }));
}

function handleLibraryDrop59(payload: DropPayload59, hit: Hit | null): void {
  const frame = hit ? Math.max(0, Math.round(hit.frame))
    : store.state.session.playheadFrame;
  const trackId = hit?.track.kind === 'video' ? hit.track.id : undefined;
  const action = classifyDrop59(payload);
  if (hit?.track.locked && action !== 'layout') {
    setStatus(
      `المسار «${hit.track.name}» مقفل — افتح قفله أو أفلت على مسار آخر`, true);
    return;
  }
  switch (payload.source) {
    case 'asset': {
      const asset = store.state.project.mediaPool
        .find((a) => a.id === payload.ref);
      if (!asset) { setStatus('الوسيط غير موجود في المكتبة', true); return; }
      if (!hit) {
        runAndSelect59(`إضافة «${asset.name}»`,
          (st) => addAssetToTimeline(st, asset.id));
        return;
      }
      const duration = asset.kind === 'image'
        ? Math.round(5 * fps())
        : Math.max(1, Math.floor((asset.probe.durationSec ?? 5) * fps()));
      runAndSelect59(`إضافة «${asset.name}»`, (st) => addClip(st, {
        trackId: hit.track.id, kind: 'media', name: asset.name,
        mediaId: asset.id, startFrame: frame, sourceIn: 0,
        sourceOut: duration,
      }));
      return;
    }
    case 'shape':
      addShapeClip(payload.ref, frame, trackId);
      return;
    case 'text-preset':
      addTextPreset(payload.ref, frame, trackId);
      return;
    case 'template': {
      const template = [...BUILTIN_TEMPLATES, ...loadUserTemplates()]
        .find((t) => t.id === payload.ref);
      if (!template) { setStatus('القالب غير موجود', true); return; }
      applyTemplateData(template, frame);
      return;
    }
    case 'background-preset': {
      const preset = BACKGROUND_PRESETS.find((b) => b.name === payload.ref);
      if (!preset) { setStatus('الخلفية غير موجودة', true); return; }
      addBackgroundClip(preset.style, preset.name, frame, trackId);
      return;
    }
    case 'font':
      applyFontDrop59(payload.ref, frame, trackId, hit?.clip?.id);
      return;
    case 'layout':
      features51.applySplitLayout(payload.ref as never, frame);
      return;
    case 'browser': {
      const item = features52.browserItemById59(payload.ref);
      if (!item) { setStatus('عنصر المكتبة غير معروف', true); return; }
      if (action === 'apply-clip' && !hit?.clip) {
        setStatus('أفلت الانتقال/التأثير على مقطع في التايملاين لتطبيقه عليه', true);
        return;
      }
      const ok = features52.applyBrowserItemAtDrop59(
        item, frame, trackId, hit?.clip?.id);
      if (ok) {
        setStatus(action === 'apply-clip'
          ? `طُبق «${item.title}» على المقطع المستهدف`
          : `أُضيف «${item.title}» عند إطار الإفلات`);
        render();
      }
      return;
    }
  }
}

ui.canvas.addEventListener('dragover', (ev) => {
  if (!ev.dataTransfer?.types.some((t) => DROP_TYPES59.includes(t))) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'copy';
  const rect = ui.canvas.getBoundingClientRect();
  const hit = hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
  // Apply-items highlight the clip; create-items show the landing slot.
  // The payload itself is unreadable during dragover (browser security),
  // so a clip under the cursor is highlighted either way.
  showDropIndicator59(hit, Boolean(hit?.clip));
});
ui.canvas.addEventListener('dragleave', () => hideDropIndicator59());
ui.canvas.addEventListener('drop', (ev) => {
  const payload = dropPayloadFrom59(ev.dataTransfer);
  hideDropIndicator59();
  if (!payload) return;
  ev.preventDefault();
  ev.stopPropagation();
  const rect = ui.canvas.getBoundingClientRect();
  const hit = hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
  handleLibraryDrop59(payload, hit);
});

// drop OS files anywhere on the window -> main imports them via webUtils paths
window.addEventListener('dragover', (ev) => {
  if (ev.dataTransfer?.types.includes('Files')) {
    ev.preventDefault();
    document.body.classList.add('drag-over');
  }
});
window.addEventListener('dragleave', (ev) => {
  if (!ev.relatedTarget) document.body.classList.remove('drag-over');
});
window.addEventListener('drop', (ev) => {
  document.body.classList.remove('drag-over');
  const files = ev.dataTransfer ? [...ev.dataTransfer.files] : [];
  if (files.length === 0) return;
  ev.preventDefault();
  if (!yous) {
    setStatus('استيراد الملفات المسقطة يحتاج تطبيق Electron', true);
    return;
  }
  void importFiles(files);
});

// ---------------------------------------------------------------- playback
function playbackEnd(): number {
  const session = store.state.session;
  if (session.outFrame !== null) return session.outFrame;
  const dur = sequenceDurationFrames(seq());
  if (dur > 0) return dur;
  const asset = selectedAsset();
  if (asset?.probe.durationSec) return Math.floor(asset.probe.durationSec * fps());
  return 0;
}

function stopPlayback(): void {
  playing = false;
  sourcePlaying = false;
  cancelAnimationFrame(rafId);
  pool.pauseAll();
  render({ light: true });
}

function togglePlay(): void {
  if (playing) { stopPlayback(); return; }
  const asset = selectedAsset();
  if (asset && store.state.session.selection.length === 0 && asset.kind !== 'image') {
    // Source playback: play the library asset itself through the pool.
    if (asset.state !== 'online') {
      setStatus('المصدر غير متصل أو غير مدعوم', true);
      return;
    }
    const entry = pool.ensure(`source-${asset.id}`, asset.id, asset.kind);
    if (!entry || !(entry.el instanceof HTMLMediaElement)) return;
    playing = true;
    sourcePlaying = true;
    const media = entry.el;
    if (media.ended) media.currentTime = 0;
    void media.play().catch(() => setStatus('تعذّر تشغيل المصدر', true));
    const tickSource = () => {
      if (!playing || !sourcePlaying) return;
      render({ light: true });
      if (media.ended || media.paused) { stopPlayback(); return; }
      rafId = requestAnimationFrame(tickSource);
    };
    rafId = requestAnimationFrame(tickSource);
    render({ light: true });
    return;
  }
  const session = store.state.session;
  const end = playbackEnd();
  if (end <= 0) {
    setStatus('لا شيء للتشغيل — أضف مقاطع إلى التايملاين أولاً', true);
    return;
  }
  let start = session.playheadFrame;
  if (session.inFrame !== null && start < session.inFrame) start = session.inFrame;
  if (start >= end) start = session.inFrame ?? 0;
  setPlayhead(start);
  playing = true;
  sourcePlaying = false;
  droppedFrames = 0;
  lastTickTs = performance.now();
  const tick = (ts: number) => {
    if (!playing) return;
    const rawDt = (ts - lastTickTs) / 1000;
    lastTickTs = ts;
    if (rawDt > 1.5 / fps()) droppedFrames += Math.max(0, Math.round(rawDt * fps()) - 1);
    const dt = Math.min(0.25, rawDt);
    playheadFloat += dt * fps();
    if (playheadFloat >= playbackEnd()) {
      if (loopEnabled) {
        setPlayhead(store.state.session.inFrame ?? 0);
      } else {
        setPlayhead(playbackEnd());
        stopPlayback();
        return;
      }
    }
    store.setSession({ playheadFrame: Math.floor(playheadFloat) });
    render({ light: true }); // drawProgram syncs decoders + audio
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  render({ light: true });
}

function stepFrames(delta: number): void {
  if (playing) stopPlayback();
  setPlayhead(store.state.session.playheadFrame + delta);
  render({ light: true });
}

// ---------------------------------------------------------------- edit actions
function freeSlot(track: Track, startAt: number, duration: number): number {
  let start = Math.max(0, startAt);
  const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
  for (const c of sorted) {
    if (start + duration <= c.startFrame) break;
    if (start < clipEndFrame(c)) start = clipEndFrame(c);
  }
  return start;
}

/** Add an adjustment/caption clip at the playhead on the first suitable
 *  track, creating that track in the same undoable command if needed. */
function addOverlayClip(kind: 'adjustment' | 'caption'): void {
  const label = kind === 'adjustment' ? 'إضافة طبقة تعديل' : 'إضافة كابشن';
  run(label, (s) => {
    let state = s;
    let track = activeSequence(state).tracks.find((t) => t.kind === kind && !t.locked);
    if (!track) {
      state = addTrack(state, kind).state;
      track = activeSequence(state).tracks.find((t) => t.kind === kind && !t.locked)!;
    }
    const duration = Math.round(5 * fpsValue(activeSequence(state).fps));
    return addClip(state, {
      trackId: track.id, kind,
      name: kind === 'adjustment' ? 'طبقة تعديل' : 'كابشن',
      startFrame: freeSlot(track, state.session.playheadFrame, duration),
      sourceIn: 0, sourceOut: duration,
      ...(kind === 'caption' ? { text: 'نص الترجمة' } : {}),
    }).state;
  });
}

function setInOut(which: 'in' | 'out'): void {
  const session = store.state.session;
  const frame = session.playheadFrame;
  if (which === 'in') {
    const out = session.outFrame !== null && session.outFrame <= frame ? null : session.outFrame;
    store.setSession({ inFrame: frame, outFrame: out });
    setStatus(`بداية النطاق عند ${formatTimecode(frame, seq().fps)}`);
  } else {
    if (frame <= 0) { setStatus('نهاية النطاق يجب أن تكون بعد الصفر', true); return; }
    const inn = session.inFrame !== null && session.inFrame >= frame ? null : session.inFrame;
    store.setSession({ outFrame: frame, inFrame: inn });
    setStatus(`نهاية النطاق عند ${formatTimecode(frame, seq().fps)}`);
  }
  render({ light: true });
}

/** 5.9 bulk delete/duplicate: locked-track clips are excluded and
 *  counted (same policy as every bulk operation); the plain keyboard
 *  delete below still refuses the whole selection when locked. */
function bulkUnlockedIds59(): { ids: string[]; locked: number } {
  const s = seq();
  const ids: string[] = [];
  let locked = 0;
  for (const id of store.state.session.selection) {
    const found = findClip(s, id);
    if (!found) continue;
    if (found.track.locked) locked++;
    else ids.push(id);
  }
  return { ids, locked };
}
function bulkDelete59(ripple: boolean): void {
  const { ids, locked } = bulkUnlockedIds59();
  if (ids.length === 0) {
    setStatus('كل المحدد على مسارات مقفلة — افتح القفل أولاً', true);
    return;
  }
  if (run(ripple ? 'حذف جماعي مموّج' : 'حذف جماعي',
    (st) => removeClips(st, ids, ripple))) {
    setStatus(`حُذف ${ids.length} عنصراً جماعياً`
      + (locked ? ` · استُثني ${locked} على مسارات مقفلة` : ''));
  }
}
function bulkDuplicate59(): void {
  const { ids, locked } = bulkUnlockedIds59();
  if (ids.length === 0) {
    setStatus('كل المحدد على مسارات مقفلة — افتح القفل أولاً', true);
    return;
  }
  if (run('تكرار جماعي', (st) => duplicateClips(st, ids).state)) {
    setStatus(`كُرّر ${ids.length} عنصراً جماعياً`
      + (locked ? ` · استُثني ${locked} على مسارات مقفلة` : ''));
  }
}

function deleteSelection(ripple: boolean): void {
  const ids = store.state.session.selection;
  if (ids.length === 0) { setStatus('لا شيء محدد للحذف', true); return; }
  if (run(ripple ? 'حذف مموّج' : 'حذف مقطع', (s) => removeClips(s, ids, ripple))) {
    announce(ripple ? 'حُذف المحدد حذفاً مموّجاً' : 'حُذف المحدد');
  }
}

// ---------------------------------------------------------------- project io
function strippedProject(): Project {
  const project = clone(store.state.project);
  for (const asset of project.mediaPool) delete asset.absPath;
  return project;
}

function mergeAssets(incoming: MediaAsset[]): void {
  if (incoming.length === 0) return;
  run(`استيراد ${incoming.length} وسيط`, (s) => {
    const pool = [...s.project.mediaPool];
    for (const asset of incoming) {
      const i = pool.findIndex((a) => a.id === asset.id);
      if (i >= 0) pool[i] = asset;
      else pool.push(asset);
    }
    return { ...s, project: validateProject({ ...clone(s.project), mediaPool: pool }) };
  });
  selectedAssetId = incoming[0]!.id;
  store.setSession({ selection: [] });
  render();
}

async function importFiles(files: File[]): Promise<void> {
  if (!yous) return;
  try {
    const result = await yous.importDroppedFiles(files);
    mergeAssets(result.assets);
    if (result.errors.length) setStatus(result.errors.join(' · '), true);
    else if (result.assets.length) setStatus(`استُورد ${result.assets.length} وسيط`);
  } catch (e) {
    setStatus(`فشل الاستيراد: ${errText(e)}`, true);
  }
}

async function importDialog(): Promise<void> {
  if (!yous) return;
  try {
    const result = await yous.importAssets();
    if (result.canceled) return;
    mergeAssets(result.assets);
    if (result.errors.length) setStatus(result.errors.join(' · '), true);
  } catch (e) {
    setStatus(`فشل الاستيراد: ${errText(e)}`, true);
  }
}

async function relink(assetId: string): Promise<void> {
  if (!yous) return;
  try {
    const asset = await yous.relinkAsset(assetId);
    if (!asset) { setStatus('أُلغيت إعادة الربط'); return; }
    run(`إعادة ربط «${asset.name}»`, (s) => ({
      ...s,
      project: validateProject({
        ...clone(s.project),
        mediaPool: s.project.mediaPool.map((a) => (a.id === asset.id ? asset : a)),
      }),
    }));
    pool.clear(); // decoders must reopen the relinked file
    render();
  } catch (e) {
    setStatus(`فشلت إعادة الربط: ${errText(e)}`, true);
  }
}

function loadProject(project: Project, message: string, markDirty = false): void {
  if (playing) stopPlayback();
  const clean = validateProject(project);
  store.load({ project: clean, session: makeSession(clean) });
  selectedAssetId = null;
  sequenceStack51.length = 0;
  pool.clear();
  void features51.loadProjectFonts(clean);
  void refreshProxyStatuses();
  viewStartFrame = 0;
  setPlayhead(0);
  if (markDirty) {
    // recovered work is unsaved by definition: one undoable no-op edit so the
    // dirty flag (and the close guard) reflect that.
    store.execute('استرجاع مشروع', (s) => ({
      ...s,
      project: validateProject({ ...clone(s.project), modifiedAt: new Date().toISOString() }),
    }));
  }
  setStatus(message);
  // 5.4 Lane A: entering a project dismisses the start screen, and the
  // project joins the recent list (thumbnail captured asynchronously).
  startScreen54?.hide();
  render();
  void recordCurrentProjectRecent();
}

/** Program-canvas snapshot (best effort; WebGL readback may be blank). */
function captureProjectThumbnail(): string | null {
  try {
    const src = ui.programCanvas;
    if (!src || src.width === 0 || src.height === 0) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = Math.max(1, Math.round((320 * src.height) / src.width));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch { return null; }
}

/**
 * 5.4 Lane A: record the loaded project in the recent list. The thumbnail
 * is a real frame: first the first online visual asset (assetThumbnail),
 * falling back to a program-canvas snapshot; without either, the start
 * screen shows a name-derived gradient tile — never a stock picture.
 */
async function recordCurrentProjectRecent(): Promise<void> {
  if (!startScreen54) return;
  const project = store.state.project;
  const info = projectInfo54(project);
  const entry: RecentProject54 = {
    projectId: project.id,
    name: project.name,
    fileName: currentProjectFileName ?? `${project.name}.youspro`,
    savedAt: project.modifiedAt,
    clips: info.clips,
    tracks: info.tracks,
  };
  const firstVisual = project.mediaPool.find(
    (a) => (a.kind === 'video' || a.kind === 'image') && a.state === 'online',
  );
  if (yous && firstVisual) {
    try {
      const thumb = await yous.assetThumbnail(firstVisual.id,
        Math.min(1, (firstVisual.probe.durationSec ?? 2) / 2), 320);
      if (thumb?.dataUrl) entry.thumbDataUrl = thumb.dataUrl;
    } catch { /* thumbnail is optional */ }
  }
  if (!entry.thumbDataUrl) {
    const shot = captureProjectThumbnail();
    if (shot) entry.thumbDataUrl = shot;
  }
  startScreen54.recordRecent(entry, localStorage);
}

/** 5.4 Lane A: restore one autosave snapshot (shared by the start screen). */
async function restoreRecovery(projectId: string): Promise<void> {
  if (!yous) { setStatus('الاسترداد يحتاج تطبيق Electron', true); return; }
  try {
    const loaded = await yous.loadRecovery(projectId);
    if (!loaded) { setStatus('لقطة الاسترداد غير متاحة', true); return; }
    loadProject(loaded.project, 'استُرجع المشروع — احفظه لتثبيته', true);
  } catch (e) {
    setStatus(`فشل الاسترجاع: ${errText(e)}`, true);
  }
}

function newProject(): void {
  if (store.dirty && !window.confirm(ui54Locale === 'en'
    ? 'There are unsaved changes. Create a new project and discard them?' : 'هناك تغييرات غير محفوظة. إنشاء مشروع جديد وتركها؟')) return;
  loadProject(makeProject(), 'مشروع جديد');
}

async function openProject(): Promise<void> {
  if (!yous) return;
  try {
    const result = await yous.openProject();
    if (result.canceled || !result.project) return;
    if (store.dirty && !window.confirm(ui54Locale === 'en'
    ? 'There are unsaved changes. Open the project and discard them?' : 'هناك تغييرات غير محفوظة. فتح المشروع وتركها؟')) return;
    currentProjectFileName = result.fileName ?? null;
    loadProject(result.project, `فُتح ${result.fileName ?? 'المشروع'}`);
  } catch (e) {
    setStatus(`فشل الفتح: ${errText(e)}`, true);
  }
}

/** Returns true when the project is safely saved (false if user canceled). */
async function saveProject(saveAs: boolean): Promise<boolean> {
  if (!yous) {
    setStatus('الحفظ يحتاج تطبيق Electron', true);
    return false;
  }
  try {
    const result = await yous.saveProject(strippedProject(), saveAs);
    if (result.canceled) {
      setStatus('أُلغي الحفظ');
      return false;
    }
    store.markSaved();
    currentProjectFileName = result.fileName ?? currentProjectFileName;
    setStatus(`حُفظ ${result.fileName ?? 'المشروع'}`);
    announce(`حُفظ المشروع ${result.fileName ?? ''}`);
    render();
    void recordCurrentProjectRecent();
    return true;
  } catch (e) {
    setStatus(`فشل الحفظ: ${errText(e)}`, true);
    return false;
  }
}

// ---------------------------------------------------------------- recovery
async function initRecovery(): Promise<void> {
  if (!yous) return;
  let items: RecoveryInfo[] = [];
  try {
    items = await yous.listRecovery();
  } catch {
    return; // recovery listing must never block startup
  }
  if (items.length === 0) return;
  ui.recoveryBar.replaceChildren();
  ui.recoveryBar.append(el('span', undefined, 'وُجدت لقطات استرداد من جلسة سابقة:'));
  for (const item of items) {
    const wrap = el('span', 'recovery-item');
    const when = new Date(item.savedAt).toLocaleString('ar');
    wrap.append(el('span', undefined, `«${item.projectName}» (${when})`));
    wrap.append(button('استرجاع', 'فتح لقطة الاسترداد', () => {
      void (async () => {
        try {
          const loaded = await yous.loadRecovery(item.projectId);
          if (!loaded) { setStatus('لقطة الاسترداد غير متاحة', true); return; }
          loadProject(loaded.project, `استُرجع «${item.projectName}» — احفظه لتثبيته`, true);
          wrap.remove();
          if (!ui.recoveryBar.querySelector('.recovery-item')) ui.recoveryBar.hidden = true;
        } catch (e) {
          setStatus(`فشل الاسترجاع: ${errText(e)}`, true);
        }
      })();
    }));
    wrap.append(button('تجاهل', 'حذف لقطة الاسترداد', () => {
      void yous.discardRecovery(item.projectId).catch(() => false).then(() => {
        wrap.remove();
        if (!ui.recoveryBar.querySelector('.recovery-item')) ui.recoveryBar.hidden = true;
      });
    }));
    ui.recoveryBar.append(wrap);
  }
  ui.recoveryBar.hidden = false;
}

// ---------------------------------------------------------------- export
interface PendingExport {
  format: string;
  project: Project;
  sequenceId: string;
  rangeStart: number;
  frameCount: number;
  width: number;
  height: number;
}
const exportJobs = new Map<string, ExportJobInfo>();
const pendingExports = new Map<string, PendingExport>();
const readyBeforeKnown = new Set<string>();
const streamingExports = new Set<string>();
let exportWarningsConfirmed = false;
let lastWarningsKey = '';

function exportRange(): { start: number; end: number } | null {
  const s = seq();
  const session = store.state.session;
  if (ui.exportRange.value === 'inout') {
    if (session.inFrame === null || session.outFrame === null || session.outFrame <= session.inFrame) {
      return null;
    }
    return { start: session.inFrame, end: session.outFrame };
  }
  const dur = sequenceDurationFrames(s);
  return dur > 0 ? { start: 0, end: dur } : null;
}

function exportDims(): { width: number; height: number } {
  const s = seq();
  // 5.3 resolution presets fit inside the target box keeping aspect.
  const presets: Record<string, { width: number; height: number }> = {
    '720p': { width: 1280, height: 720 }, '1080p': { width: 1920, height: 1080 },
    '2k': { width: 2560, height: 1440 }, '4k': { width: 3840, height: 2160 },
  };
  const preset = presets[ui.exportScale.value];
  if (preset) {
    const scale = Math.min(preset.width / s.width, preset.height / s.height);
    return {
      width: Math.max(2, Math.round(s.width * scale / 2) * 2),
      height: Math.max(2, Math.round(s.height * scale / 2) * 2),
    };
  }
  const scale = Number(ui.exportScale.value) || 1;
  return {
    width: Math.max(2, Math.round(s.width * scale / 2) * 2),
    height: Math.max(2, Math.round(s.height * scale / 2) * 2),
  };
}

function currentExportWarnings(): string[] {
  const range = exportRange();
  if (!range) return [];
  return collectRangeWarnings(store.state.project, seq().id, range.start, range.end);
}

function updateExportSummary(): void {
  if (ui.exportPanel.hidden) return;
  const range = exportRange();
  const dims = exportDims();
  const warnings = currentExportWarnings();
  ui.exportSummary.textContent = range
    ? `${dims.width}×${dims.height} · ${range.end - range.start} إطار · ${formatTimecode(range.end - range.start, seq().fps)} · ${ui.exportFormat.value.toUpperCase()}`
    : 'لا نطاق صالح للتصدير — أضف مقاطع أو عيّن دخولاً/خروجاً';
  const key = warnings.join('|');
  if (key !== lastWarningsKey) {
    lastWarningsKey = key;
    exportWarningsConfirmed = false;
  }
  ui.exportWarnings.hidden = warnings.length === 0;
  if (warnings.length > 0) {
    ui.exportWarnings.replaceChildren();
    ui.exportWarnings.append(el('div', undefined,
      `تحذير قبل التصدير: ${warnings.join(' · ')}. ستظهر الطبقات المتأثرة سوداء/صامتة. التصدير من الأصل دائماً لا من النسخة الخفيفة.`));
    const label = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.id = 'export-confirm-warnings';
    check.checked = exportWarningsConfirmed;
    check.addEventListener('change', () => { exportWarningsConfirmed = check.checked; });
    label.append(check, document.createTextNode('أفهم وأريد التصدير رغم التحذير'));
    ui.exportWarnings.append(label);
  }
  ui.exportCrfField.hidden = ui.exportQualityMode.value !== 'crf';
  ui.exportBitrateField.hidden = ui.exportQualityMode.value !== 'bitrate';
  ui.exportCrf.max = (ui.exportFormat.value === 'webm' || ui.exportVideoCodec.value === 'av1' || ui.exportVideoCodec.value === 'vp9') ? '63' : '51';
  // 5.3: keep codec selects within container compatibility.
  const vCompat: Record<string, string[]> = {
    mp4: ['h264', 'h265', 'av1'], mov: ['h264', 'h265'], webm: ['vp9', 'av1'],
    gif: [], wav: [], mp3: [],
  };
  const aCompat: Record<string, string[]> = {
    mp4: ['aac', 'mp3'], mov: ['aac', 'mp3', 'wav'], webm: ['opus'],
    gif: [], wav: ['wav'], mp3: ['mp3'],
  };
  const syncCodec = (sel: HTMLSelectElement, allowed: string[]): void => {
    for (const opt of [...sel.options]) opt.disabled = !allowed.includes(opt.value);
    sel.disabled = allowed.length === 0;
    if (allowed.length > 0 && !allowed.includes(sel.value)) sel.value = allowed[0]!;
  };
  syncCodec(ui.exportVideoCodec, vCompat[ui.exportFormat.value] ?? []);
  syncCodec(ui.exportAudioCodec, aCompat[ui.exportFormat.value] ?? []);
  const audioOnly51 = ui.exportFormat.value === 'wav' || ui.exportFormat.value === 'mp3';
  const gif51 = ui.exportFormat.value === 'gif';
  ui.exportAudio.disabled = audioOnly51 || gif51;
  if (audioOnly51) ui.exportAudio.checked = true;
  if (gif51) ui.exportAudio.checked = false;
}

const JOB_STATE_AR: Record<ExportJobInfo['state'], string> = {
  queued: 'بالانتظار', running: 'جارٍ التصدير', done: 'اكتمل',
  failed: 'فشل', canceled: 'أُلغي',
};

function renderExportJobs(): void {
  ui.exportJobs.replaceChildren();
  if (exportJobs.size === 0) {
    ui.exportJobs.append(el('div', 'empty-note', 'لا مهام تصدير بعد.'));
    return;
  }
  for (const job of [...exportJobs.values()].reverse()) {
    const row = el('div', 'export-job');
    row.append(
      el('span', 'job-name', job.targetName),
      el('span', `job-state ${job.state}`,
        `${JOB_STATE_AR[job.state]} · ${job.framesWritten}/${job.frameCount} إطار` +
        `${job.state === 'running' && job.etaSec != null ? ` · متبقٍ ~${Math.ceil(job.etaSec)}ث` : ''}`),
    );
    const progress = el('progress');
    progress.max = 1;
    progress.value = job.state === 'done' ? 1 : job.progress;
    row.append(progress);
    if (job.state === 'queued' || job.state === 'running') {
      row.append(button('إلغاء', 'إلغاء مهمة التصدير وحذف الناتج المؤقت', () => {
        void yous?.cancelExport(job.id).catch((e) => setStatus(errText(e), true));
      }));
    }
    if (job.resumable) {
      row.append(button('استئناف', 'إعادة إضافة التصدير بنفس الإعدادات (يبدأ من أول إطار؛ الناتج المؤقت التالف لا يُستكمل)', () => {
        void queueExport();
      }));
    }
    if (job.summary) {
      const sum = job.summary;
      row.append(el('div', 'job-summary',
        `تحقق ffprobe: ${sum.width}×${sum.height} · ${sum.durationSec.toFixed(2)}ث · ` +
        `${Math.round(sum.fps * 100) / 100} fps · فيديو ${sum.videoCodec}` +
        `${sum.hasAudio ? ` · صوت ${sum.audioCodec ?? ''}` : ' · بلا صوت'} · ` +
        `${(sum.sizeBytes / 1024 / 1024).toFixed(2)} MB`));
    }
    if (job.error) row.append(el('div', 'job-summary', `السبب: ${job.error}`));
    ui.exportJobs.append(row);
  }
}

async function queueExport(): Promise<void> {
  if (!yous) { setStatus('التصدير يحتاج تطبيق Electron', true); return; }
  const range = exportRange();
  if (!range) {
    setStatus('لا نطاق صالح للتصدير — أضف مقاطع أو عيّن دخولاً/خروجاً', true);
    return;
  }
  const warnings = currentExportWarnings();
  if (warnings.length > 0 && !exportWarningsConfirmed) {
    setStatus('راجع تحذير الأصول غير المتصلة وأكّد التصدير أولاً', true);
    updateExportSummary();
    return;
  }
  const s = seq();
  const dims = exportDims();
  const includeAudio = ui.exportFormat.value === 'gif' ? false
    : ui.exportFormat.value === 'wav' || ui.exportFormat.value === 'mp3' ? true
    : ui.exportAudio.checked;
  const request: ExportRequest = {
    format: ui.exportFormat.value as ExportRequest['format'],
    width: dims.width,
    height: dims.height,
    fps: s.fps,
    frameCount: range.end - range.start,
    includeAudio,
    qualityMode: ui.exportQualityMode.value as ExportRequest['qualityMode'],
    crf: Math.round(Number(ui.exportCrf.value) || 18),
    videoBitrateKbps: Math.round(Number(ui.exportBitrate.value) || 12000),
    audio: includeAudio
      ? collectAudioSegments(store.state.project, s.id, range.start, range.end)
        .map(({ clipId: _clipId, ...seg }) => seg)
      : [],
    masterAudio: clone(s.masterAudio),
    ducking: clone(s.ducking),
    videoCodec: ui.exportVideoCodec.value as ExportRequest['videoCodec'],
    audioCodec: ui.exportAudioCodec.value as ExportRequest['audioCodec'],
    audioBitrateKbps: Math.round(Number(ui.exportAudioBitrate.value) || 192),
    sampleRate: Number(ui.exportSampleRate.value) || 48000,
    frameRateMode: ui.exportFpsMode.value as ExportRequest['frameRateMode'],
    encoderPreset: ui.exportPreset.value,
    engineMode: preferences.engine60.mode,
    nativeEnhance: preferences.engine60.nativeEnhance,
    engineThreads: preferences.engine60.threads,
    suggestedName: `${store.state.project.name}-${s.name}`,
  };
  if (ui.exportSidecar.value === 'srt' || ui.exportSidecar.value === 'vtt') {
    const rangeStartMs = framesToMs(range.start, s.fps);
    const rangeEndMs = framesToMs(range.end, s.fps);
    const cues = s.captions.cues
      .filter((cue) => cue.endMs > rangeStartMs && cue.startMs < rangeEndMs)
      .map((cue) => ({
        ...cue,
        startMs: Math.max(0, cue.startMs - rangeStartMs),
        endMs: Math.max(1, Math.min(cue.endMs, rangeEndMs) - rangeStartMs),
      }))
      .filter((cue) => cue.endMs > cue.startMs);
    if (cues.length === 0) {
      setStatus('لا كابشن داخل نطاق التصدير للملف الجانبي', true);
      return;
    }
    request.captionSidecar = {
      format: ui.exportSidecar.value,
      content: ui.exportSidecar.value === 'vtt' ? formatVtt(cues) : formatSrt(cues),
    };
  }
  // Snapshot the document: edits after queueing must not change this export.
  const snapshot: PendingExport = {
    format: request.format,
    project: clone(store.state.project),
    sequenceId: s.id,
    rangeStart: range.start,
    frameCount: request.frameCount,
    width: dims.width,
    height: dims.height,
  };
  try {
    const result = await yous.startExport(request);
    if (result.canceled || !result.job) {
      setStatus('أُلغي التصدير قبل اختيار الوجهة');
      return;
    }
    exportJobs.set(result.job.id, result.job);
    pendingExports.set(result.job.id, snapshot);
    renderExportJobs();
    setStatus(`أُضيفت مهمة التصدير «${result.job.targetName}» إلى الطابور`);
    if (readyBeforeKnown.delete(result.job.id)) void streamExport(result.job.id);
  } catch (e) {
    setStatus(`فشل بدء التصدير: ${errText(e)}`, true);
  }
}

/**
 * Stream frames for a running job: same scene evaluation + same compositor
 * as the program preview, at full export resolution, one frame at a time
 * (each IPC invoke is the backpressure signal; nothing accumulates).
 */
async function streamExport(jobId: string): Promise<void> {
  if (!yous || streamingExports.has(jobId)) return;
  const pending = pendingExports.get(jobId);
  if (!pending) return;
  streamingExports.add(jobId);
  const exportPool = new MediaPool(() => false, () => false); // originals only
  const offscreen = document.createElement('canvas');
  const renderer = new Compositor(offscreen);
  try {
    await ensureFonts();
    renderer.resize(pending.width, pending.height);
    const framesToStream = pending.format === 'wav' || pending.format === 'mp3'
      ? 0 : pending.frameCount;
    // 5.2: chunked streaming with cooperative cancellation between chunks;
    // frames still flow one by one (backpressure unchanged), but the UI
    // thread yields at chunk boundaries sized by a memory budget.
    const chunkPlan = planExportChunks52({
      totalFrames: framesToStream, width: pending.width, height: pending.height,
      memoryBudgetBytes: 256 * 1024 * 1024, layers: 6, maxChunkFrames: 120,
    });
    const cancelSource = new CancellationSource52();
    let streamed = 0;
    // 5.8: one reused frame buffer for the whole export (no per-frame
    // full-frame copy; the IPC send is awaited before reuse).
    const frameBuffer58 = new Uint8ClampedArray(pending.width * pending.height * 4);
    for (const chunk of chunkPlan.chunks) {
      for (let i = chunk.startFrame; i < chunk.endFrame; i++) {
      const job = exportJobs.get(jobId);
      if (job?.state === 'canceled' || job?.state === 'failed') {
        cancelSource.cancel('export job canceled');
        return;
      }
      cancelSource.token.throwIfCancelled();
      const scene = evaluateScene(pending.project, pending.sequenceId, pending.rangeStart + i);
      const sources = new Map<string, TexImageSource | null>();
      for (const layer of scene.layers) {
        if (layer.kind === 'media') {
          sources.set(layer.clipId, await exportPool.prepareForExport(layer));
        } else if (layer.kind === 'shape') {
          await ensureShapeImage(layer.shape.catalogId);
        }
      }
      renderer.render(scene, (layer) => sources.get(layer.clipId) ?? null);
      const pixels = renderer.readPixelsInto58(frameBuffer58);
      await yous.exportFrame(jobId, i,
        new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
      streamed += 1;
      }
      void streamed;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const info = await yous.finishExport(jobId);
    exportJobs.set(jobId, info);
    renderExportJobs();
    const exportMessage = info.state === 'done'
      ? `اكتمل التصدير «${info.targetName}» وتم التحقق منه`
      : `انتهى التصدير بحالة ${JOB_STATE_AR[info.state]}${info.error ? `: ${info.error}` : ''}`;
    setStatus(exportMessage, info.state !== 'done');
    announce(exportMessage);
  } catch (e) {
    setStatus(`فشل التصدير: ${errText(e)}`, true);
    await yous.cancelExport(jobId).catch(() => false);
  } finally {
    streamingExports.delete(jobId);
    pendingExports.delete(jobId);
    exportPool.clear();
    renderer.dispose();
  }
}

function toggleExportPanel(open?: boolean): void {
  setPanelVisible('export', open ?? !preferences.layout.panels.export);
}

// ---------------------------------------------------------------- phase 4 panels
function ensureWaveforms(): void {
  if (!yous) return;
  for (const track of seq().tracks) {
    for (const clip of track.clips) {
      if (!clip.mediaId || waveformCache.has(clip.mediaId) || waveformPending.has(clip.mediaId)) continue;
      const asset = store.state.project.mediaPool.find((a) => a.id === clip.mediaId);
      if (!asset || asset.kind === 'image' || asset.state !== 'online') continue;
      const assetId = clip.mediaId;
      waveformPending.add(assetId);
      void yous.audioWaveform(assetId, 1024).then((result) => {
        setBounded58(waveformCache, assetId, result, WAVEFORM_CACHE_CAP58);
        drawTimeline();
      }).catch(() => undefined).finally(() => waveformPending.delete(assetId));
    }
  }
}

const colorPanel = new ColorPanel(ui.colorPanelBody, {
  locale: () => ui54Locale,
  getClip: () => selectedClip(),
  applyGrade: (label, grade, coalesce) => {
    const ids = store.state.session.selection;
    // 5.9: grade applies to every applicable selected clip at once.
    if (ids.length > 1) {
      return run(label, (s) => applyBulkClipPatch59(s, ids, (clip, track) =>
        bulkApplicable(s, { track, clip }, 'brightness')
          ? { grade: clone(grade) } : null).state, coalesce);
    }
    const found = selectedClip();
    if (!found) return false;
    return run(label, (s) => setClipGrade(s, found.clip.id, grade), coalesce);
  },
  status: (msg, isError) => setStatus(msg, isError),
  importLut: async () => {
    if (!yous) throw new Error('استيراد LUT يحتاج تطبيق Electron');
    const result = await yous.importLut();
    return result.canceled ? null : (result.lut ?? null);
  },
  getPreviewPixels: () => compositor.width > 0
    ? { data: compositor.readPixels(), width: compositor.width, height: compositor.height }
    : null,
  setPickMode: (enabled) => {
    pickMode = enabled;
    ui.programCanvas.style.cursor = enabled ? 'crosshair' : '';
  },
  setAlphaPreview: (enabled) => { alphaPreview = enabled; render({ light: true }); },
  setBypass: (enabled) => { gradeBypass = enabled; render({ light: true }); },
  refreshPreview: () => render({ light: true }),
});

const audioPanel = new AudioPanel(ui.audioPanelBody, {
  locale: () => ui54Locale,
  getSequence: () => seq(),
  getSelectedClip: () => selectedClip(),
  applyTrackAudio: (label, trackId, audio, coalesce) =>
    run(label, (s) => setTrackAudio(s, trackId, audio), coalesce),
  applyMaster: (label, master, coalesce) =>
    run(label, (s) => setMasterAudio(s, master), coalesce),
  applyDucking: (label, ducking, coalesce) =>
    run(label, (s) => setDucking(s, ducking), coalesce),
  setTrackMuted: (trackId, muted) => {
    run(muted ? 'كتم مسار' : 'إلغاء كتم مسار', (s) => setTrackFlags(s, trackId, { muted }));
  },
  meters: () => pool.meters(),
  status: (msg, isError) => setStatus(msg, isError),
  // 5.7 fix: the panel's waveform hooks were never connected.
  getWaveformPeaks: (assetId) => waveformCache.get(assetId) ?? null,
  ...(yous ? {
    requestWaveform: async (assetId: string) => {
      const result = await yous.audioWaveform(assetId, 1024);
      setBounded58(waveformCache, assetId, result, WAVEFORM_CACHE_CAP58);
      drawTimeline();
      return result;
    },
  } : {}),
  measureLoudness: async () => {
    if (!yous) throw new Error('قياس الجهارة يحتاج تطبيق Electron');
    const s = seq();
    const durationFrames = Math.max(1, sequenceDurationFrames(s));
    const audio = collectAudioSegments(store.state.project, s.id, 0, durationFrames)
      .map(({ clipId: _clipId, ...seg }) => seg);
    return yous.measureLoudnessMix({
      durationSec: durationFrames / fps(),
      audio,
      masterAudio: clone(s.masterAudio),
      ducking: clone(s.ducking),
    });
  },
  spectrogram: async (assetId) => {
    if (!yous) throw new Error('المطياف يحتاج تطبيق Electron أو تجربة المتصفح');
    return yous.audioSpectrogram(assetId);
  },
  detectSilence: async (assetId, thresholdDb, minDurationSec) => {
    if (!yous) throw new Error('كشف الصمت يحتاج تطبيق Electron');
    return yous.audioSilence(assetId, thresholdDb, minDurationSec);
  },
  removeSilence: (clip, trackId, regions, paddingSec) => {
    const asset = store.state.project.mediaPool.find((a) => a.id === clip.mediaId);
    const srcFps = asset?.probe.fps ? asset.probe.fps.num / asset.probe.fps.den : fps();
    const ranges = regions
      .map((r) => ({
        startFrame: clip.startFrame + Math.round(((r.startSec + paddingSec) * srcFps - clip.sourceIn) / clip.speed),
        endFrame: clip.startFrame + Math.round(((r.endSec - paddingSec) * srcFps - clip.sourceIn) / clip.speed),
      }))
      .filter((r) => r.endFrame > r.startFrame
        && r.startFrame < clipEndFrame(clip) && r.endFrame > clip.startFrame)
      .map((r) => ({
        startFrame: Math.max(clip.startFrame, r.startFrame),
        endFrame: Math.min(clipEndFrame(clip), r.endFrame),
      }))
      .filter((r) => r.endFrame > r.startFrame);
    if (ranges.length === 0) {
      setStatus('لا صمتات داخل نطاق المقطع المحدد بعد الحشوة', true);
      return false;
    }
    return run('إزالة الصمتات', (s) => removeRangesFromTrack(s, trackId, ranges));
  },
  prepareRecording: async () => {
    if (!yous) throw new Error('التسجيل يحتاج تطبيق Electron');
    return yous.prepareRecording();
  },
  saveRecording: async (wav, name) => {
    if (!yous) throw new Error('التسجيل يحتاج تطبيق Electron');
    const { asset } = await yous.saveRecording(wav, name);
    return asset;
  },
  addRecordingToTimeline: (asset, latencyMs) => {
    mergeAssets([asset]);
    const atFrame = Math.max(0,
      store.state.session.playheadFrame + Math.round((latencyMs / 1000) * fps()));
    run(`إضافة تعليق «${asset.name}»`, (s) => addAssetToTimeline(s, asset.id, atFrame).state);
  },
  fps: () => fps(),
});

function toggleColorPanel(open?: boolean): void {
  setPanelVisible('color', open ?? !preferences.layout.panels.color);
}
function toggleAudioPanel(open?: boolean): void {
  setPanelVisible('audio', open ?? !preferences.layout.panels.audio);
}
window.setInterval(() => {
  if (!ui.audioPanel.hidden) audioPanel.refreshMeters();
}, 100);

// Phase 5 panels.
let boxPickCallback: ((box: { x: number; y: number; w: number; h: number }) => void) | null = null;
const panelHost: PanelHost = {
  getSequence: () => seq(),
  getClip: () => selectedClip(),
  playhead: () => store.state.session.playheadFrame,
  setPlayhead: (frame) => setPlayhead(frame),
  run: (label, fn, coalesce) => run(label, fn, coalesce),
  status: (msg, isError) => setStatus(msg, isError),
  assetOfClip: (clip) => assetOfClip(clip),
  fps: () => fps(),
  yous,
  startBoxPick: (onBox) => {
    boxPickCallback = onBox;
    ui.programCanvas.style.cursor = 'crosshair';
    setStatus('اسحب على المعاينة لرسم صندوق الهدف');
  },
  refresh: () => render(),
};
panels55Ready = true;
const motionPanel = new MotionPanel(ui.motionPanelBody, panelHost);
const captionsPanel = new CaptionsPanel(ui.captionsPanelBody, panelHost);
function toggleMotionPanel(open?: boolean): void {
  setPanelVisible('motion', open ?? !preferences.layout.panels.motion);
}
function toggleCaptionsPanel(open?: boolean): void {
  setPanelVisible('captions', open ?? !preferences.layout.panels.captions);
}
function toggleSettingsPanel(open?: boolean): void {
  setPanelVisible('settings', open ?? !preferences.layout.panels.settings);
}

// Drag-select tracking target box on the program preview.
{
  let start: { x: number; y: number } | null = null;
  let overlay: HTMLDivElement | null = null;
  const normalized = (ev: PointerEvent) => {
    const rect = ui.programCanvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height)),
      rect,
    };
  };
  ui.programCanvas.addEventListener('pointerdown', (ev) => {
    if (!boxPickCallback) return;
    const p = normalized(ev);
    start = { x: p.x, y: p.y };
    overlay = el('div');
    overlay.id = 'track-box-overlay';
    ui.previewStage.append(overlay);
    ui.programCanvas.setPointerCapture(ev.pointerId);
  });
  ui.programCanvas.addEventListener('pointermove', (ev) => {
    if (!boxPickCallback || !start || !overlay) return;
    const p = normalized(ev);
    const stageRect = ui.previewStage.getBoundingClientRect();
    const x0 = Math.min(start.x, p.x), x1 = Math.max(start.x, p.x);
    const y0 = Math.min(start.y, p.y), y1 = Math.max(start.y, p.y);
    overlay.style.left = `${p.rect.left - stageRect.left + x0 * p.rect.width}px`;
    overlay.style.top = `${p.rect.top - stageRect.top + y0 * p.rect.height}px`;
    overlay.style.width = `${(x1 - x0) * p.rect.width}px`;
    overlay.style.height = `${(y1 - y0) * p.rect.height}px`;
  });
  ui.programCanvas.addEventListener('pointerup', (ev) => {
    if (!boxPickCallback || !start) return;
    const p = normalized(ev);
    const box = {
      x: Math.min(start.x, p.x), y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y),
    };
    const callback = boxPickCallback;
    boxPickCallback = null;
    start = null;
    overlay?.remove();
    overlay = null;
    ui.programCanvas.style.cursor = '';
    if (box.w < 0.01 || box.h < 0.01) {
      setStatus('صندوق الهدف صغير جداً — أعد الرسم', true);
      return;
    }
    callback(box);
  });
}

// 5.9 direct text editing: double-click ANY text in the preview —
// the text under the cursor is selected (preview hit test), its
// properties revealed, and an editor opens over its actual box with
// its font/colour/alignment/direction. Enter or Ctrl+Enter or
// clicking outside saves (one undo step), Shift+Enter is a newline,
// Escape cancels. Locked tracks select but refuse the edit.
ui.programCanvas.addEventListener('dblclick', (ev) => {
  if (pickMode || boxPickCallback || features52.editMode !== 'none') return;
  const rect = ui.programCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const s = seq();
  const point = {
    x: ((ev.clientX - rect.left) / rect.width) * s.width,
    y: ((ev.clientY - rect.top) / rect.height) * s.height,
  };
  const scene = evaluateScene(
    store.state.project, s.id, store.state.session.playheadFrame);
  const layers: PreviewLayer59[] = scene.layers.map((layer) => ({
    clipId: layer.clipId,
    kind: layer.kind,
    opacity: layer.opacity,
    transform: layer.transform,
    scaleXMul: layer.scaleXMul,
    box: layer.box,
    captionPosition: layer.kind === 'caption'
      ? layer.captionStyle?.position : undefined,
  }));
  const clipId = previewHitClip59(
    layers, point, s.width, s.height, (id) => Boolean(findClip(s, id)));
  const found = clipId ? findClip(s, clipId) : undefined;
  if (!found || found.clip.kind !== 'text' || !found.clip.textStyle) {
    setStatus('انقر نقراً مزدوجاً على نص في المعاينة لتحريره مباشرة');
    return;
  }
  const clip = found.clip;
  selectAndReveal59([clip.id]);
  announce(clip.name);
  if (found.track.locked) {
    setStatus(
      `المسار «${found.track.name}» مقفل — افتح قفله أولاً لتحرير النص`, true);
    return;
  }
  const layer = scene.layers.find((l) => l.clipId === clip.id);
  const style = (layer?.kind === 'text' ? layer.textStyle : undefined)
    ?? clip.textStyle!;
  const stageRect = ui.previewStage.getBoundingClientRect();
  const kx = rect.width / s.width;
  const ky = rect.height / s.height;
  const scale = layer?.transform.scale ?? clip.transform.scale;
  const boxW = (layer?.box?.width ?? style.boxWidth) * scale
    * (layer?.transform.scaleX ?? 1) * kx;
  const boxH = (layer?.box?.height ?? style.boxHeight) * scale
    * (layer?.transform.scaleY ?? 1) * ky;
  const cx = rect.left - stageRect.left
    + (s.width / 2 + (layer?.transform.x ?? clip.transform.x)) * kx;
  const cy = rect.top - stageRect.top
    + (s.height / 2 + (layer?.transform.y ?? clip.transform.y)) * ky;
  const area = el('textarea', 'direct-text51 direct-text59');
  area.value = clip.text ?? '';
  area.setAttribute('aria-label', 'تحرير النص مباشرة على المعاينة');
  area.dir = style.direction;
  area.style.left = `${cx}px`;
  area.style.top = `${cy}px`;
  area.style.width = `${Math.max(120, boxW)}px`;
  area.style.height = `${Math.max(44, boxH)}px`;
  area.style.transform = `translate(-50%, -50%) rotate(${layer?.transform.rotation ?? clip.transform.rotation}deg)`;
  area.style.fontFamily = `"${style.fontFamily.replace(/"/g, '')}", Cairo, sans-serif`;
  area.style.fontSize = `${Math.max(12, style.fontSize * scale * ky)}px`;
  area.style.fontWeight = String(style.fontWeight);
  area.style.color = style.color;
  area.style.textAlign = style.align === 'start'
    ? (style.direction === 'rtl' ? 'right' : 'left')
    : style.align === 'end'
      ? (style.direction === 'rtl' ? 'left' : 'right') : 'center';
  area.style.lineHeight = String(style.lineHeight);
  if (style.backgroundOpacity > 0) {
    area.style.background = style.backgroundColor;
  }
  ui.previewStage.append(area);
  area.focus();
  area.select();
  let done = false;
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    const value = area.value;
    area.remove();
    if (commit && value !== (clip.text ?? '')) {
      run('تحرير نص مباشرة', (st) => updateClipProps(st, clip.id, { text: value }));
      setStatus('حُفظ النص — تراجع واحد يعيده');
    } else {
      if (!commit) setStatus('أُلغي تحرير النص');
      render({ light: true });
    }
  };
  area.addEventListener('keydown', (keyEv) => {
    keyEv.stopPropagation();
    if (keyEv.key === 'Escape') finish(false);
    else if (keyEv.key === 'Enter' && !keyEv.shiftKey) {
      keyEv.preventDefault();
      finish(true);
    }
  });
  area.addEventListener('blur', () => finish(true));
  area.addEventListener('pointerdown', (downEv) => downEv.stopPropagation());
});

// 5.9 instant properties from the preview: clicking an element at the
// playhead selects the topmost clip under the point and reveals its
// inspector. Picking modes keep the click for themselves (chroma pick,
// tracking box, blur-brush/vector editing); clicking empty preview
// changes nothing (deselect stays on the empty timeline). Audio clips
// have no picture, so they are selected in the timeline.
ui.programCanvas.addEventListener('click', (ev) => {
  if (Date.now() < suppressPreviewClick59) return;
  if (pickMode || boxPickCallback || features52.editMode !== 'none') return;
  const rect = ui.programCanvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const s = seq();
  const point = {
    x: ((ev.clientX - rect.left) / rect.width) * s.width,
    y: ((ev.clientY - rect.top) / rect.height) * s.height,
  };
  const scene = evaluateScene(
    store.state.project, s.id, store.state.session.playheadFrame);
  const layers: PreviewLayer59[] = scene.layers.map((layer) => ({
    clipId: layer.clipId,
    kind: layer.kind,
    opacity: layer.opacity,
    transform: layer.transform,
    scaleXMul: layer.scaleXMul,
    box: layer.box,
    captionPosition: layer.kind === 'caption'
      ? layer.captionStyle?.position : undefined,
  }));
  const clipId = previewHitClip59(
    layers, point, s.width, s.height, (id) => Boolean(findClip(s, id)));
  if (!clipId) return;
  const selection = store.state.session.selection;
  if (ev.shiftKey && selection.includes(clipId)) {
    // Shift-toggle off: deselect only, never reveal (5.9).
    store.setSession({ selection: selection.filter((id) => id !== clipId) });
    render();
    return;
  }
  selectAndReveal59(ev.shiftKey ? [...selection, clipId] : [clipId]);
  const found = findClip(s, clipId);
  if (found) announce(found.clip.name);
});

// 5.9 transform handles («مستطيل 8 نقاط» like 4.4.5): selecting a
// visual element shows an 8-point rectangle in the preview — corner
// drag resizes (Shift = uniform scale, aspect preserved), edge drag
// stretches (scaleX/scaleY), inside drag moves, top handle rotates,
// Alt+corner or Warp mode drags skewQuad corners freely. Geometry is
// pure in ui59-transform.ts; here is the overlay + drag transaction
// (one undo step per drag). Keyframed position/scale/rotation/stretch
// write a keyframe at the playhead, like the inspector fields.
// Picking modes (chroma/tracking box/blur-brush/vector) hide the
// handles and keep the preview; clicking outside the rectangle still
// selects another element; locked tracks show the rectangle but a
// drag explains the lock instead of editing.
let warpMode59 = false;
let suppressPreviewClick59 = 0;
interface TransformOverlay59 {
  root: HTMLDivElement;
  svg: SVGSVGElement;
  polygon: SVGPolygonElement;
  rotateLine: SVGLineElement;
  interior: HTMLDivElement;
  handles: Map<HandleId59, HTMLButtonElement>;
}
let transformOverlay59: TransformOverlay59 | null = null;
interface TransformDrag59 {
  clipId: string;
  handle: HandleId59;
  startBox: TransformBox59;
  startPointer: Point59;
  localFrame: number;
  label: string;
  moved: boolean;
}
let transformDrag59: TransformDrag59 | null = null;

const HANDLE_LABELS59: Record<HandleId59, string> = {
  nw: 'تغيير الحجم من الزاوية العلوية اليسرى',
  n: 'إطالة عمودية من الحافة العلوية',
  ne: 'تغيير الحجم من الزاوية العلوية اليمنى',
  e: 'إطالة أفقية من الحافة اليمنى',
  se: 'تغيير الحجم من الزاوية السفلية اليمنى',
  s: 'إطالة عمودية من الحافة السفلية',
  sw: 'تغيير الحجم من الزاوية السفلية اليسرى',
  w: 'إطالة أفقية من الحافة اليسرى',
  rotate: 'تدوير العنصر',
  move: 'نقل العنصر',
};
const HANDLE_CURSORS59: Record<HandleId59, string> = {
  nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
  rotate: 'grab', move: 'move',
};

function ensureTransformOverlay59(): TransformOverlay59 {
  if (transformOverlay59) return transformOverlay59;
  const root = el('div', 'transform59-overlay');
  root.hidden = true;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'transform59-svg');
  const polygon = document.createElementNS(
    'http://www.w3.org/2000/svg', 'polygon');
  polygon.setAttribute('class', 'transform59-rect');
  const rotateLine = document.createElementNS(
    'http://www.w3.org/2000/svg', 'line');
  rotateLine.setAttribute('class', 'transform59-rotate-line');
  svg.append(polygon, rotateLine);
  const interior = el('div', 'transform59-interior');
  interior.title = 'اسحب لنقل العنصر';
  const handles = new Map<HandleId59, HTMLButtonElement>();
  root.append(svg, interior);
  for (const id of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rotate'] as HandleId59[]) {
    const handle = el('button', `transform59-handle handle-${id}`);
    handle.type = 'button';
    handle.dataset.handle59 = id;
    handle.title = HANDLE_LABELS59[id];
    handle.setAttribute('aria-label', HANDLE_LABELS59[id]);
    handle.style.cursor = HANDLE_CURSORS59[id];
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      startTransformDrag59(id, ev);
    });
    handles.set(id, handle);
    root.append(handle);
  }
  interior.addEventListener('pointerdown', (ev) => {
    if (ev.shiftKey) {
      // Shift+click toggles selection off, as on the bare preview.
      const selection = store.state.session.selection;
      if (selection.length === 1) {
        store.setSession({ selection: [] });
        suppressPreviewClick59 = Date.now() + 250;
        render();
      }
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    startTransformDrag59('move', ev);
  });
  interior.addEventListener('dblclick', (ev) => {
    // Keep direct text editing reachable on the selected text clip.
    ui.programCanvas.dispatchEvent(new MouseEvent('dblclick', {
      clientX: ev.clientX, clientY: ev.clientY, bubbles: true,
    }));
  });
  ui.previewStage.append(root);
  transformOverlay59 = { root, svg, polygon, rotateLine, interior, handles };
  return transformOverlay59;
}

/** Display box for the single selected visual clip, or null. */
function selectedTransformBox59(
  scene: SceneEvaluation,
): { box: TransformBox59; clipId: string; locked: boolean } | null {
  const selection = store.state.session.selection;
  if (selection.length !== 1) return null;
  const found = selectedClip();
  if (!found) return null;
  const { track, clip } = found;
  if (track.hidden || clip.enabled === false) return null;
  if (clip.kind === 'adjustment' || clip.kind === 'caption') return null;
  const frame = store.state.session.playheadFrame;
  if (frame < clip.startFrame || frame >= clipEndFrame(clip)) return null;
  const layer = scene.layers.find((l) => l.clipId === clip.id);
  if (!layer || layer.kind === 'adjustment' || layer.kind === 'caption') {
    return null;
  }
  const s = seq();
  let boxW = layer.box?.width ?? s.width;
  let boxH = layer.box?.height ?? s.height;
  if (!layer.box && clip.mediaId) {
    const asset = assetOfClip(clip);
    if (asset?.probe.width && asset.probe.height) {
      const fit = Math.min(s.width / asset.probe.width, s.height / asset.probe.height);
      boxW = asset.probe.width * fit;
      boxH = asset.probe.height * fit;
    }
  }
  const localFrame = Math.min(clipDurationFrames(clip) - 1,
    Math.max(0, frame - clip.startFrame));
  const animated = evaluateClipAnimated(clip, localFrame);
  const rad = (layer.transform.rotation * Math.PI) / 180;
  const ax = (layer.transform.anchorX ?? 0) * layer.transform.scale;
  const ay = (layer.transform.anchorY ?? 0) * layer.transform.scale;
  const box: TransformBox59 = {
    cx: s.width / 2 + layer.transform.x
      - (Math.cos(rad) * ax - Math.sin(rad) * ay),
    cy: s.height / 2 + layer.transform.y
      - (Math.sin(rad) * ax + Math.cos(rad) * ay),
    boxW,
    boxH,
    // Drag math writes the clip's own animated values; display scale
    // comes from the layer (parent/transition included) via scaleXMul
    // approximation on X and the ratio folded into box size on Y.
    transform: {
      ...animated.transform,
      rotation: layer.transform.rotation,
    },
    scaleXMul: (layer.scaleXMul ?? 1)
      * (layer.transform.scale / Math.max(0.001, animated.transform.scale)),
    skewQuad: clip.skewQuad,
  };
  // Fold any Y display-scale difference (parent/transition) into boxH
  // so half extents match the painted layer.
  box.boxH = boxH * (layer.transform.scale
    / Math.max(0.001, animated.transform.scale));
  return { box, clipId: clip.id, locked: track.locked };
}

function syncTransformHandles59(scene: SceneEvaluation | null): void {
  const overlay = ensureTransformOverlay59();
  const picking = pickMode || boxPickCallback || features52.editMode !== 'none';
  const found = scene && !picking ? selectedTransformBox59(scene) : null;
  if (!found) {
    overlay.root.hidden = true;
    return;
  }
  const s = seq();
  const stageRect = ui.previewStage.getBoundingClientRect();
  const canvasRect = ui.programCanvas.getBoundingClientRect();
  if (canvasRect.width <= 0 || canvasRect.height <= 0) {
    overlay.root.hidden = true;
    return;
  }
  const kx = canvasRect.width / s.width;
  const ky = canvasRect.height / s.height;
  const originX = canvasRect.left - stageRect.left;
  const originY = canvasRect.top - stageRect.top;
  const toCss = (p: Point59): Point59 => ({
    x: originX + p.x * kx,
    y: originY + p.y * ky,
  });
  overlay.root.hidden = false;
  overlay.root.classList.toggle('warp59', warpMode59);
  overlay.root.classList.toggle('locked59', found.locked);
  overlay.svg.setAttribute('width', String(stageRect.width));
  overlay.svg.setAttribute('height', String(stageRect.height));
  const corners = displayCorners59(found.box).map(toCss);
  overlay.polygon.setAttribute('points',
    corners.map((p) => `${p.x},${p.y}`).join(' '));
  const positions = handlePositions59(found.box, 30 / Math.max(kx, 0.01));
  const topMid = toCss(positions.n);
  const rotatePos = toCss(positions.rotate);
  overlay.rotateLine.setAttribute('x1', String(topMid.x));
  overlay.rotateLine.setAttribute('y1', String(topMid.y));
  overlay.rotateLine.setAttribute('x2', String(rotatePos.x));
  overlay.rotateLine.setAttribute('y2', String(rotatePos.y));
  for (const [id, handle] of overlay.handles) {
    const pos = toCss(positions[id as Exclude<HandleId59, 'move'>]);
    handle.style.left = `${pos.x}px`;
    handle.style.top = `${pos.y}px`;
  }
  const centre = toCss({ x: found.box.cx, y: found.box.cy });
  const halfW = (found.box.boxW / 2) * found.box.transform.scale
    * (found.box.transform.scaleX ?? 1) * found.box.scaleXMul;
  const halfH = (found.box.boxH / 2) * found.box.transform.scale
    * (found.box.transform.scaleY ?? 1);
  overlay.interior.style.left = `${centre.x}px`;
  overlay.interior.style.top = `${centre.y}px`;
  overlay.interior.style.width = `${Math.max(4, halfW * 2 * kx)}px`;
  overlay.interior.style.height = `${Math.max(4, halfH * 2 * ky)}px`;
  overlay.interior.style.transform =
    `translate(-50%, -50%) rotate(${found.box.transform.rotation}deg)`;
  overlay.interior.style.cursor = found.locked ? 'not-allowed' : 'move';
}

function pointerSeqPoint59(ev: PointerEvent): Point59 {
  const rect = ui.programCanvas.getBoundingClientRect();
  const s = seq();
  return {
    x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * s.width,
    y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * s.height,
  };
}

function startTransformDrag59(handle: HandleId59, ev: PointerEvent): void {
  if (pickMode || boxPickCallback || features52.editMode !== 'none') return;
  const found = selectedClip();
  if (!found) return;
  if (found.track.locked) {
    setStatus(
      `المسار «${found.track.name}» مقفل — افتح قفله أولاً لتعديل العنصر من المعاينة`,
      true);
    return;
  }
  const s = seq();
  const scene = evaluateScene(
    store.state.project, s.id, store.state.session.playheadFrame);
  const selected = selectedTransformBox59(scene);
  if (!selected) return;
  const warp = warpMode59 || ev.altKey;
  const label = warp && handle !== 'move' && handle !== 'rotate'
    ? 'Warp من المعاينة'
    : handle === 'move' ? 'نقل عنصر من المعاينة'
      : handle === 'rotate' ? 'تدوير عنصر من المعاينة'
        : 'تحجيم عنصر من المعاينة';
  const frame = store.state.session.playheadFrame;
  transformDrag59 = {
    clipId: found.clip.id,
    handle,
    startBox: selected.box,
    startPointer: pointerSeqPoint59(ev),
    localFrame: Math.min(clipDurationFrames(found.clip) - 1,
      Math.max(0, frame - found.clip.startFrame)),
    label,
    moved: false,
  };
  try {
    store.beginTransaction(label);
  } catch {
    transformDrag59 = null;
    return;
  }
  const onMove = (moveEv: PointerEvent): void => {
    const drag = transformDrag59;
    if (!drag) return;
    drag.moved = true;
    const result = dragTransform59(
      drag.startBox, drag.handle, drag.startPointer,
      pointerSeqPoint59(moveEv),
      { shiftKey: moveEv.shiftKey, warp: warpMode59 || moveEv.altKey });
    try {
      store.updateTransaction((state) =>
        applyTransformDrag59(state, drag, result));
      setStatus(drag.label);
    } catch (e) {
      setStatus(errText(e), true);
    }
    render({ skipLibrary: true });
  };
  const onUp = (): void => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey, true);
    const drag = transformDrag59;
    transformDrag59 = null;
    if (!drag) return;
    store.commitTransaction();
    suppressPreviewClick59 = Date.now() + 250;
    if (drag.moved) {
      setStatus(drag.label);
      announce(drag.label);
    }
    render();
  };
  const onKey = (keyEv: KeyboardEvent): void => {
    if (keyEv.key !== 'Escape' || !transformDrag59) return;
    keyEv.preventDefault();
    keyEv.stopPropagation();
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('keydown', onKey, true);
    transformDrag59 = null;
    store.cancelTransaction();
    suppressPreviewClick59 = Date.now() + 250;
    setStatus('أُلغي تعديل المعاينة');
    render();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('keydown', onKey, true);
}

/** Write a drag result: keyframed props get a keyframe at the
 *  playhead, static props patch directly, warp writes skewQuad. */
function applyTransformDrag59(
  state: EditorState,
  drag: TransformDrag59,
  result: ReturnType<typeof dragTransform59>,
): EditorState {
  const found = findClip(activeSequence(state), drag.clipId);
  if (!found) return state;
  const clip = found.clip;
  const animated = evaluateClipAnimated(clip, drag.localFrame);
  const t = result.transform;
  const nextX = animated.transform.x + result.centreShift.x;
  const nextY = animated.transform.y + result.centreShift.y;
  const values: [AnimatableProp, number | number[]][] = [
    ['position', [nextX, nextY]],
    ['scale', t.scale],
    ['scaleX', t.scaleX ?? 1],
    ['scaleY', t.scaleY ?? 1],
    ['rotation', t.rotation],
  ];
  const startValues: Record<string, number | number[]> = {
    position: [animated.transform.x, animated.transform.y],
    scale: animated.transform.scale,
    scaleX: animated.transform.scaleX ?? 1,
    scaleY: animated.transform.scaleY ?? 1,
    rotation: animated.transform.rotation,
  };
  let next = state;
  const staticTransform: Partial<Clip['transform']> = {};
  const keyframes: ClipKeyframes = { ...(clip.keyframes ?? {}) };
  let keyframesChanged = false;
  for (const [prop, value] of values) {
    const before = startValues[prop]!;
    const changed = Array.isArray(value)
      ? Math.abs(value[0]! - (before as number[])[0]!) > 1e-9
        || Math.abs(value[1]! - (before as number[])[1]!) > 1e-9
      : Math.abs(value - (before as number)) > 1e-9;
    if (!changed) continue;
    const track = clip.keyframes?.[prop];
    if (track && track.length > 0) {
      const existing = track.find((kf) => kf.frame === drag.localFrame);
      keyframes[prop] = upsertKeyframe(track, {
        frame: drag.localFrame, value,
        easing: existing?.easing ?? 'bezier',
        ...(existing?.bezier ? { bezier: existing.bezier } : {}),
        ...(existing?.spatial ? { spatial: existing.spatial } : {}),
      });
      keyframesChanged = true;
    } else if (prop === 'position') {
      staticTransform.x = nextX;
      staticTransform.y = nextY;
    } else {
      staticTransform[prop as 'scale' | 'scaleX' | 'scaleY' | 'rotation'] =
        value as number;
    }
  }
  if (Object.keys(staticTransform).length > 0 || result.skewQuad) {
    next = updateClipProps(next, drag.clipId, {
      ...(Object.keys(staticTransform).length > 0
        ? { transform: staticTransform } : {}),
      ...(result.skewQuad ? { skewQuad: result.skewQuad } : {}),
    });
  }
  if (keyframesChanged) {
    next = setClipKeyframes(next, drag.clipId, keyframes);
  }
  return next;
}

// Chroma key color picking from the program preview.
ui.programCanvas.addEventListener('click', (ev) => {
  if (!pickMode) return;
  const rect = ui.programCanvas.getBoundingClientRect();
  const x = Math.min(compositor.width - 1,
    Math.max(0, Math.floor(((ev.clientX - rect.left) / rect.width) * compositor.width)));
  const y = Math.min(compositor.height - 1,
    Math.max(0, Math.floor(((ev.clientY - rect.top) / rect.height) * compositor.height)));
  const pixels = compositor.readPixels();
  const i = (y * compositor.width + x) * 4;
  const hex = '#' + [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!]
    .map((v) => v.toString(16).padStart(2, '0')).join('');
  colorPanel.onPickedColor(hex);
});

// ---------------------------------------------------------------- phase 6
// Preferences (workspaces/settings/shortcuts), the single command registry,
// command palette, and settings drawer. Preferences persist in main's
// userData store via IPC (localStorage only in plain-browser mode).
let preferences: Preferences = defaultPreferences();
let persistTimer = 0;
let autosaveTimer = 0;

/** 5.8: UI state lives in Preferences (validated IPC to main's store);
 * localStorage remains only as the plain-browser/trial fallback and as
 * the migration source for values saved before 5.8. */
let uiStateReady58 = false;
function syncUiState58(patch: Partial<Preferences['uiState']>): void {
  if (!uiStateReady58) return;
  preferences = { ...preferences, uiState: { ...preferences.uiState, ...patch } };
  persistPreferences();
}

function persistPreferences(): void {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    if (yous) {
      void yous.setSettings(preferences).catch((e: unknown) => {
        setStatus(`تعذر حفظ الإعدادات: ${errText(e)}`, true);
      });
    } else {
      try {
        localStorage.setItem('yous-preferences-v1', JSON.stringify(preferences));
      } catch { /* browser storage full/blocked: settings stay session-only */ }
    }
  }, 250);
}

/** Recovery-snapshot autosave at the user-configured interval (0 = off). */
function restartAutosave(): void {
  window.clearInterval(autosaveTimer);
  autosaveTimer = 0;
  if (!yous || preferences.autosaveIntervalSec <= 0) return;
  autosaveTimer = window.setInterval(() => {
    if (store.dirty) void yous.writeRecovery(strippedProject()).catch(() => false);
  }, preferences.autosaveIntervalSec * 1000);
}

function onPanelShown(panel: PanelId): void {
  if (panel === 'color') colorPanel.render(true);
  else if (panel === 'audio') audioPanel.render(true);
  else if (panel === 'motion') motionPanel.render();
  else if (panel === 'captions') captionsPanel.render();
  else if (panel === 'settings') settingsPanel.render();
  else if (panel === 'export') { updateExportSummary(); renderExportJobs(); }
}

/**
 * Single entry point for preference changes: validate, apply layout/scale/
 * motion, refresh chrome, restart autosave, persist (debounced).
 */
function updatePreferences(
  next: Preferences, announceMessage?: string, opts: { persist?: boolean } = {},
): void {
  let valid: Preferences;
  try {
    valid = validatePreferences(next, {
      knownCommandIds: COMMAND_IDS, defaultBindings: DEFAULT_BINDINGS,
    });
  } catch (e) {
    setStatus(`إعدادات غير صالحة: ${errText(e)}`, true);
    return;
  }
  preferences = normalizePreferences56(valid);
  applyDocumentPreferences(preferences);
  renderModeBar55();
  syncMotion55();
  const becameVisible = applyLayout56(preferences);
  // 5.9: a drawer that just opened (button or workspace preset) covers
  // the inspector again until the next element click reveals it.
  if (becameVisible.some((p) => DRAWER_PANELS59.includes(p))) {
    document.body.classList.remove('inspector59');
  }
  for (const panel of becameVisible) onPanelShown(panel);
  renderWorkspaceBar(workspaceHost);
  if (preferences.layout.panels.settings
    && !ui.settingsPanel.contains(document.activeElement)
    && !becameVisible.includes('settings')) {
    settingsPanel.render();
  }
  restartAutosave();
  if (opts.persist !== false) persistPreferences();
  if (announceMessage) {
    setStatus(announceMessage);
    announce(announceMessage);
  }
  render({ light: true });
}

function setPanelVisible(panel: PanelId, visible: boolean): void {
  // 5.9: collapsing the inspector by hand, or toggling a drawer, ends
  // the click-revealed inspector state (see revealInspector59).
  if ((panel === 'inspector' && !visible) || DRAWER_PANELS59.includes(panel)) {
    document.body.classList.remove('inspector59');
  }
  if (preferences.layout.panels[panel] === visible) {
    if (visible) onPanelShown(panel);
    return;
  }
  try {
    updatePreferences(withPanelVisibility(preferences, panel, visible));
  } catch (e) {
    setStatus(errText(e), true);
  }
}

async function initPreferences(): Promise<void> {
  try {
    if (yous) {
      const loaded = await yous.getSettings();
      updatePreferences(loaded.preferences, undefined, { persist: false });
      if (loaded.recoveredFromCorrupt) {
        setStatus('ملف الإعدادات كان تالفاً فاستُخدمت الافتراضيات وحُفظ التالف جانباً', true);
      }
    } else {
      const raw = localStorage.getItem('yous-preferences-v1');
      if (raw) {
        updatePreferences(parsePreferencesJson(raw, {
          knownCommandIds: COMMAND_IDS, defaultBindings: DEFAULT_BINDINGS,
        }), undefined, { persist: false });
      }
    }
  } catch {
    // Corrupt stored settings: apply defaults (incl. autosave) and say so.
    updatePreferences(preferences, undefined, { persist: false });
    setStatus('تعذر قراءة الإعدادات المحفوظة — استُخدمت الافتراضيات', true);
  }
  applyUiState58();
}

/** Apply Preferences UI state, migrating pre-5.8 localStorage values
 * when the stored state is still at defaults. */
function applyUiState58(): void {
  const st = preferences.uiState;
  const local = {
    theme: currentTheme, locale: ui54Locale, density: density56,
    motion: motionPref55,
    bannerDismissed: loadBannerDismissed56(localStorage),
  };
  const storedIsDefault = st.theme === 'dark' && st.locale === 'ar'
    && st.density === 'advanced' && st.motion === 'on' && !st.bannerDismissed
    && st.favorites.length === 0 && st.recentItems.length === 0;
  const localDiffers = local.theme !== 'dark' || local.locale !== 'ar'
    || local.density !== 'advanced' || local.motion !== 'on'
    || local.bannerDismissed;
  uiStateReady58 = true;
  registerUiStateStore58({
    load: (key) => {
      const ids = preferences.uiState[key];
      return ids.length > 0 ? [...ids] : null;
    },
    save: (key, ids) => syncUiState58({ [key]: ids }),
  });
  if (storedIsDefault && localDiffers) {
    syncUiState58(local);
    return;
  }
  currentTheme = st.theme;
  applyTheme(currentTheme);
  if (ui54Locale !== st.locale) { ui54Locale = st.locale; applyUi54Locale(); }
  if (density56 !== st.density) {
    density56 = st.density;
    applyDensity56(density56);
    syncDensity56Buttons();
  }
  motionPref55 = st.motion;
  syncMotion55();
  if (!yous) ui.electronWarning.hidden = st.bannerDismissed;
}

const workspaceHost: WorkspaceHost = {
  getPreferences: () => preferences,
  updatePreferences: (prefs, announceMessage) => updatePreferences(prefs, announceMessage),
  executeCommand: (id) => executeCommand(id),
  status: (msg, isError) => setStatus(msg, isError),
};

function setTool(next: Tool): void {
  tool = next;
  setStatus(`الأداة: ${next === 'select' ? 'تحديد' : next === 'trim' ? 'قص'
    : next === 'ripple' ? 'Ripple' : next === 'roll' ? 'Roll'
      : next === 'slip' ? 'Slip' : next === 'slide' ? 'Slide' : 'شفرة'}`);
  render({ light: true });
}

async function clearProxyCache(): Promise<void> {
  if (!yous) { setStatus('مسح الكاش يحتاج تطبيق Electron', true); return; }
  try {
    const removed = await yous.clearProxyCache();
    proxyStatuses.clear();
    await refreshProxyStatuses();
    setStatus(`مُسحت النسخ الخفيفة المخزنة (${removed} ملف)`);
    announce('مُسح كاش البروكسي');
    render({ skipInspector: true });
  } catch (e) {
    setStatus(`فشل مسح الكاش: ${errText(e)}`, true);
  }
}

function applyWorkspacePresetCommand(presetId: string, nameAr: string): void {
  updatePreferences(
    applyWorkspacePreset(preferences, presetId), `مساحة ${nameAr}`,
  );
}

// Phase-6 expansion command implementations (selected clips, one undo step).
function toggleSelectedEnabled(): void {
  const first = selectedClip();
  const target = !(first && (first.clip.enabled ?? true));
  patchSelectedFeatures(
    target ? 'تفعيل المقطع' : 'تعطيل المقطع',
    () => ({ enabled: target }),
    'حدّد مقطعاً أولاً لتفعيله أو تعطيله',
  );
}

function toggleSelectedFrozen(): void {
  const first = selectedClip();
  const target = !(first && (first.clip.frozen ?? false));
  patchSelectedFeatures(
    target ? 'تجميد إطار المقطع' : 'إلغاء تجميد المقطع',
    (clip) => (clip.kind === 'media' || clip.kind === 'sequence'
      ? { frozen: target }
      : null),
    'التجميد لمقاطع الوسائط والتسلسلات المتداخلة المحددة فقط',
  );
}

function applySelectedMask(type: 'rect' | 'ellipse' | null): void {
  patchSelectedFeatures(
    type === null ? 'إزالة القناع'
      : type === 'rect' ? 'قناع مستطيل' : 'قناع دائري',
    (clip) => {
      if (clip.kind === 'caption') return null;
      if (type === null) {
        return clip.mask ? { mask: null } : null;
      }
      const existing = clip.mask;
      return {
        mask: clampClipMask(existing ? { ...existing, type } : { ...defaultClipMask(), type }),
      };
    },
    type === null
      ? 'لا قناع على المقطع المحدد لإزالته'
      : 'حدّد مقطعاً بصرياً أولاً لتطبيق القناع',
  );
}

function quickFade(side: 'in' | 'out'): void {
  const quick = Math.max(1, Math.round(0.5 * fps()));
  patchSelectedFeatures(
    side === 'in' ? 'تلاشي دخول سريع' : 'تلاشي خروج سريع',
    (clip) => {
      const feat = clip;
      const current = (side === 'in' ? feat.fadeInFrames : feat.fadeOutFrames) ?? 0;
      const next = current === quick
        ? 0
        : Math.min(quick, clipDurationFrames(clip));
      return side === 'in' ? { fadeInFrames: next } : { fadeOutFrames: next };
    },
    'حدّد مقطعاً أولاً للتلاشي السريع',
  );
}

/** 5.9 bulk nudge (Alt+arrows): move selection in time / across layers. */
function nudgeSelection59(deltaFrames: number, deltaTracks: number): void {
  const ids = store.state.session.selection;
  if (ids.length === 0) { setStatus('حدّد عنصراً أولاً للنقل', true); return; }
  let skipped = 0;
  const ok = run(deltaTracks !== 0 ? 'نقل جماعي بين الطبقات' : 'نقل جماعي', (s) => {
    const result = moveSelection59(s, ids, deltaFrames, deltaTracks);
    skipped = result.skippedLocked;
    return result.state;
  });
  if (ok && skipped > 0) {
    setStatus(`نُقل المحدد — استُثني ${skipped} على مسارات مقفلة`);
  }
}

/**
 * Every command definition has exactly one real handler here; buttons,
 * shortcuts and the palette all execute through this registry.
 */
const commandHandlers: Record<string, () => void> = {
  'project.new': () => newProject(),
  'project.open': () => void openProject(),
  'project.save': () => void saveProject(false),
  'project.saveAs': () => void saveProject(true),
  'project.import': () => void importDialog(),
  'project.exportOpen': () => toggleExportPanel(true),
  'project.settings': () => openProjectSettings59(projectBulkHost59),
  'edit.undo': () => {
    if (store.undo()) { setStatus('تراجع'); announce('تراجع'); render(); }
    else setStatus('لا شيء للتراجع عنه');
  },
  'edit.redo': () => {
    if (store.redo()) { setStatus('إعادة'); announce('إعادة'); render(); }
    else setStatus('لا شيء لإعادته');
  },
  'edit.split': () => run('تقسيم عند المؤشر', (s) => bladeAt(s, s.session.playheadFrame)),
  'edit.duplicate': () => {
    const ids = store.state.session.selection;
    if (ids.length === 0) { setStatus('لا شيء محدد للتكرار', true); return; }
    run('تكرار مقطع', (s) => duplicateClips(s, ids).state);
  },
  'edit.delete': () => deleteSelection(false),
  'edit.rippleDelete': () => deleteSelection(true),
  'edit.marker': () => run('إضافة علامة', (s) => addMarker(s, s.session.playheadFrame)),
  'edit.chapterMarker': () => chapterMarkerAtPlayhead(),
  'edit.setIn': () => setInOut('in'),
  'edit.setOut': () => setInOut('out'),
  'edit.clearInOut': () => {
    store.setSession({ inFrame: null, outFrame: null });
    setStatus('مُسح نطاق الدخول/الخروج');
    render({ light: true });
  },
  'edit.nudgeLeft': () => nudgeSelection59(-1, 0),
  'edit.nudgeRight': () => nudgeSelection59(1, 0),
  'edit.nudgeLayerUp': () => nudgeSelection59(0, -1),
  'edit.nudgeLayerDown': () => nudgeSelection59(0, 1),
  'edit.snapToggle': () => {
    snapEnabled = !snapEnabled;
    setStatus(snapEnabled ? 'المغناطيس مفعّل' : 'المغناطيس معطّل');
    render({ light: true });
  },
  'playback.toggle': () => togglePlay(),
  'playback.goStart': () => {
    if (playing) stopPlayback();
    setPlayhead(store.state.session.inFrame ?? 0);
    render({ light: true });
  },
  'playback.goEnd': () => {
    if (playing) stopPlayback();
    setPlayhead(playbackEnd());
    render({ light: true });
  },
  'playback.prevFrame': () => stepFrames(-1),
  'playback.nextFrame': () => stepFrames(1),
  'playback.prev10': () => stepFrames(-10),
  'playback.next10': () => stepFrames(10),
  'playback.loopToggle': () => {
    loopEnabled = !loopEnabled;
    setStatus(loopEnabled ? 'التكرار مفعّل' : 'التكرار معطّل');
    render({ light: true });
  },
  'playback.safeAreaToggle': () => {
    safeAreaEnabled = !safeAreaEnabled;
    drawSafeArea();
    const message = safeAreaEnabled ? 'المنطقة الآمنة ظاهرة' : 'المنطقة الآمنة مخفية';
    setStatus(message);
    announce(message);
    render({ light: true });
  },
  'playback.guidesToggle': () => {
    guidesEnabled = !guidesEnabled;
    drawSafeArea();
    const message = guidesEnabled ? 'أدلة الشبكة ظاهرة' : 'أدلة الشبكة مخفية';
    setStatus(message);
    announce(message);
    render({ light: true });
  },
  'playback.snapshot': () => void snapshotFrame(),
  'view.zoomIn': () => zoomStep(1.25),
  'view.zoomOut': () => zoomStep(1 / 1.25),
  'view.zoomFit': () => zoomFit(),
  'tool.select': () => setTool('select'),
  'tool.trim': () => setTool('trim'),
  'tool.ripple': () => setTool('ripple'),
  'tool.roll': () => setTool('roll'),
  'tool.slip': () => setTool('slip'),
  'tool.slide': () => setTool('slide'),
  'tool.blade': () => setTool('blade'),
  'track.addVideo': () => run('إضافة مسار فيديو', (s) => addTrack(s, 'video').state),
  'track.addAudio': () => run('إضافة مسار صوت', (s) => addTrack(s, 'audio').state),
  'track.addAdjustment': () => run('إضافة مسار تعديل', (s) => addTrack(s, 'adjustment').state),
  'track.addCaption': () => run('إضافة مسار ترجمة', (s) => addTrack(s, 'caption').state),
  'clip.addAdjustment': () => addOverlayClip('adjustment'),
  'clip.addCaption': () => addOverlayClip('caption'),
  'clip.toggleEnabled': () => toggleSelectedEnabled(),
  'clip.toggleFrozen': () => toggleSelectedFrozen(),
  'clip.maskRect': () => applySelectedMask('rect'),
  'clip.maskEllipse': () => applySelectedMask('ellipse'),
  'clip.maskRemove': () => applySelectedMask(null),
  'clip.fadeInQuick': () => quickFade('in'),
  'clip.fadeOutQuick': () => quickFade('out'),
  'markers.exportChapters': () => openChaptersDialog(),
  'workspace.editing': () => applyWorkspacePresetCommand('editing', 'المونتاج'),
  'workspace.color': () => applyWorkspacePresetCommand('color', 'اللون'),
  'workspace.audio': () => applyWorkspacePresetCommand('audio', 'الصوت'),
  'workspace.motion': () => applyWorkspacePresetCommand('motion', 'الحركة'),
  'workspace.captions': () => applyWorkspacePresetCommand('captions', 'الكابشن'),
  'workspace.reset': () => updatePreferences(
    resetWorkspaceLayout(preferences), 'أُعيد ضبط التخطيط الافتراضي',
  ),
  'panel.toggleLibrary': () => setPanelVisible('library', !preferences.layout.panels.library),
  'panel.toggleInspector': () => setPanelVisible('inspector', !preferences.layout.panels.inspector),
  'panel.toggleTimeline': () => setPanelVisible('timeline', !preferences.layout.panels.timeline),
  'panel.toggleColor': () => toggleColorPanel(),
  'panel.toggleAudio': () => toggleAudioPanel(),
  'panel.toggleMotion': () => toggleMotionPanel(),
  'panel.toggleCaptions': () => toggleCaptionsPanel(),
  'app.commandPalette': () => commandPalette.toggle(),
  'app.settings': () => toggleSettingsPanel(),
  'app.aboutDeveloper': () => openAboutDeveloper59(),
  'app.shortcuts': () => {
    setPanelVisible('settings', true);
    settingsPanel.render('shortcuts');
  },
  'edit.copy': () => features51.copySelection(),
  'edit.paste': () => void features51.pasteAtPlayhead(),
  'edit.selectAll': () => features51.selectAll(),
  'edit.closeGaps': () => features51.closeGaps(),
  'clip.compound': () => features51.makeCompound(),
  'clip.openCompound': () => features51.openCompound(),
  'clip.crossfade': () => features51.crossfadeSelected(),
  'library.elements': () => { openLibrarySection59('elements'); render(); },
  'library.layouts': () => { openLibrarySection59('layouts'); render(); },
  'library.animations': () => { openLibrarySection59('animations'); render(); },
  'library.transitions': () => { openLibrarySection59('transitions51'); render(); },
  'library.openverse': () => features51.openOpenverseModal(),
  'library.importFont': () => void features51.importFont(),
  'app.clearProxyCache': () => void clearProxyCache(),
};

const commandRegistry = new CommandRegistry(COMMAND_DEFINITIONS);
for (const [id, handler] of Object.entries(commandHandlers)) {
  commandRegistry.register(id, handler);
}

function executeCommand(id: string): void {
  if (!commandRegistry.execute(id)) {
    setStatus(`أمر غير متاح: ${id}`, true);
  }
}

const commandPalette = new CommandPalette({
  definitions: () => COMMAND_DEFINITIONS,
  shortcutOverrides: () => preferences.shortcuts,
  execute: (id) => executeCommand(id),
  locale: () => ui54Locale,
});


/** 5.9 settings: local fonts — import, live preview, delete. Wired to
 * the existing userFonts system (features51.importFont); imported
 * fonts appear in the text font list and render in preview/export. */
function localFontsSection59(rerender: () => void): HTMLElement {
  const section = el('section', 'settings-section');
  section.setAttribute('aria-label', 'الخطوط المحلية');
  const heading = el('h3', undefined, 'الخطوط المحلية');
  heading.tabIndex = -1;
  section.append(heading);
  section.append(el('p', 'hint',
    'استورد خطاً من جهازك (TTF أو OTF أو WOFF أو WOFF2) ليظهر في قائمة خطوط النصوص ويُستخدم في المعاينة والتصدير، ويبقى محفوظاً مع المشروع.'));
  const importBtn = button('استيراد خط محلي',
    'اختر ملف خط TTF/OTF/WOFF/WOFF2 من جهازك',
    () => { void features51.importFont().then(rerender); });
  importBtn.id = 'btn-settings-import-font59';
  section.append(importBtn);
  const fonts = store.state.project.userFonts ?? [];
  if (fonts.length === 0) {
    section.append(el('p', 'hint', 'لا خطوط محلية مضافة بعد.'));
  }
  for (const font of fonts) {
    const row = el('div', 'font59-row');
    const preview = el('span', 'font59-preview', 'أبجدية ABC 123');
    preview.style.fontFamily = `"${font.familyName.replace(/"/g, '')}", sans-serif`;
    const meta = el('span', 'font59-meta',
      `${font.familyName} · ${font.format.toUpperCase()} · ${Math.round(font.sizeBytes / 1024)} ك.ب`);
    const del = button('حذف الخط', `حذف خط «${font.familyName}» من المشروع`, () => {
      run(`حذف خط «${font.familyName}»`, (st) => mutateProject51(st, (draft) => {
        draft.project.userFonts = (draft.project.userFonts ?? [])
          .filter((f) => f.id !== font.id);
      }));
      rerender();
    });
    del.classList.add('font59-delete');
    makeDraggable59(row, { v: 1, source: 'font', ref: font.familyName });
    row.title = 'اسحب الخط إلى التايملاين أو على مقطع نص';
    row.append(preview, meta, del);
    section.append(row);
  }
  return section;
}

const settingsPanel = new SettingsPanel(ui.settingsPanelBody, {
  getPreferences: () => preferences,
  updatePreferences: (prefs, announceMessage) => updatePreferences(prefs, announceMessage),
  executeCommand: (id) => executeCommand(id),
  status: (msg, isError) => setStatus(msg, isError),
  yous,
  logLines: () => [...statusLog],
  clearWaveformCache: () => {
    const removed = waveformCache.size;
    waveformCache.clear();
    drawTimeline();
    return removed;
  },
  extraSections: () => [
    localFontsSection59(() => settingsPanel.render()),
    ...features52.settingsSections(() => settingsPanel.render()),
  ],
});

// ---------------------------------------------------------- 5.2 helpers
function clipBox52(clip: Clip): { id: string; x: number; y: number; width: number; height: number } {
  const s = seq();
  let w = s.width; let h = s.height;
  if (clip.kind === 'text' && clip.textStyle) {
    w = clip.textStyle.boxWidth; h = clip.textStyle.boxHeight;
  } else if (clip.kind === 'vector') {
    w = 640; h = 640;
  } else if (clip.kind === 'shape') {
    w = 480; h = 480;
  } else if (clip.mediaId) {
    const asset = store.state.project.mediaPool.find((a) => a.id === clip.mediaId);
    if (asset?.probe.width && asset.probe.height) {
      const fit = Math.min(s.width / asset.probe.width, s.height / asset.probe.height);
      w = asset.probe.width * fit; h = asset.probe.height * fit;
    }
  } else if (clip.kind === 'motion' && clip.motion) {
    w = clip.motion.width; h = clip.motion.height;
  }
  const scale = clip.transform.scale || 1;
  const width = w * scale * (clip.transform.scaleX ?? 1);
  const height = h * scale * (clip.transform.scaleY ?? 1);
  return {
    id: clip.id,
    x: s.width / 2 + clip.transform.x - width / 2,
    y: s.height / 2 + clip.transform.y - height / 2,
    width, height,
  };
}

function layerRect52(clip: Clip): { x: number; y: number; w: number; h: number } | null {
  const s = seq();
  const canvasRect = ui.programCanvas.getBoundingClientRect();
  if (canvasRect.width <= 0 || canvasRect.height <= 0) return null;
  const box = clipBox52(clip);
  const kx = canvasRect.width / s.width;
  const ky = canvasRect.height / s.height;
  return { x: box.x * kx, y: box.y * ky, w: box.width * kx, h: box.height * ky };
}

// ---------------------------------------------------------------- wiring
// 5.4 Lane A — media library host: main.ts caches + bridge, Library54
// owns the grid/list DOM only.
const libraryHost: Library54Host = {
  getAssets: () => store.state.project.mediaPool,
  selectedAssetId: () => selectedAssetId,
  selectAsset: (id) => {
    selectedAssetId = id;
    store.setSession({ selection: [] });
    // 5.9: clicking a library element shows its properties too.
    revealInspector59();
    render();
  },
  addAssetToTimeline: (assetId) => {
    const asset = store.state.project.mediaPool.find((a) => a.id === assetId);
    if (!asset) return;
    runAndSelect59(`إضافة «${asset.name}»`, (s) => addAssetToTimeline(s, asset.id));
  },
  relinkAsset: (assetId) => { void relink(assetId); },
  ensureProxy: (assetId) => { void ensureProxy(assetId); },
  cancelProxy: (assetId) => {
    void yous?.cancelProxy(assetId).catch((e) => setStatus(errText(e), true));
  },
  cachedThumbnail: (assetId) => thumbnailCache52.get(assetId),
  fetchThumbnail: async (asset) => {
    const cached = thumbnailCache52.get(asset.id);
    if (cached) return cached;
    if (!yous || thumbnailPending51.has(asset.id)) return null;
    thumbnailPending51.add(asset.id);
    try {
      const r = await yous.assetThumbnail(asset.id,
        Math.min(1, (asset.probe.durationSec ?? 2) / 2), 320);
      if (r?.dataUrl) {
        thumbnailCache52.set(asset.id, r.dataUrl, r.dataUrl.length * 2);
        return r.dataUrl;
      }
      return null;
    } catch { return null; }
    finally { thumbnailPending51.delete(asset.id); }
  },
  cachedWaveform: (assetId) => waveformCache.get(assetId),
  fetchWaveform: async (asset) => {
    const cached = waveformCache.get(asset.id);
    if (cached) return cached;
    if (!yous || waveformPending.has(asset.id)) return null;
    waveformPending.add(asset.id);
    try {
      const result: WaveformResult = await yous.audioWaveform(asset.id, 260);
      setBounded58(waveformCache, asset.id, result, WAVEFORM_CACHE_CAP58);
      return result;
    } catch { return null; }
    finally { waveformPending.delete(asset.id); }
  },
  proxyBadge: (assetId) => {
    const asset = store.state.project.mediaPool.find((a) => a.id === assetId);
    if (!asset || asset.kind !== 'video') return null;
    const proxy = proxyStatuses.get(assetId);
    if (!proxy || proxy.state === 'none') return null;
    const text = {
      queued: 'نسخة خفيفة: بالانتظار',
      running: `نسخة خفيفة: ${Math.round(proxy.progress * 100)}٪`,
      ready: 'نسخة خفيفة جاهزة',
      failed: 'فشلت النسخة الخفيفة',
      canceled: 'أُلغيت النسخة الخفيفة',
      none: '',
    }[proxy.state];
    return { text, className: `proxy-${proxy.state}`, title: proxy.error };
  },
  proxyAction: (assetId) => {
    const asset = store.state.project.mediaPool.find((a) => a.id === assetId);
    if (!asset || asset.kind !== 'video' || asset.state !== 'online') return null;
    const proxy = proxyStatuses.get(assetId);
    if (proxy?.state === 'running' || proxy?.state === 'queued') {
      return { label: 'إلغاء النسخة الخفيفة', title: 'إيقاف إنشاء النسخة الخفيفة', cancel: true };
    }
    if (proxy?.state !== 'ready') {
      return {
        label: 'إنشاء نسخة خفيفة',
        title: 'نسخة خفيفة للمعاينة السلسة (التصدير من الأصل دائماً)',
        cancel: false,
      };
    }
    return null;
  },
  status: (message, isError) => setStatus(message, isError),
};

// 5.4 Lane A — start screen host: real open/new/template/recovery actions.
const startHost: StartScreenHost = {
  newProject: () => executeCommand('project.new'),
  openProject: () => openProject(),
  openRecent: (entry) => {
    if (entry.projectId === store.state.project.id) {
      startScreen54?.hide();
      return;
    }
    // No open-by-path IPC exists in 5.3: the real file dialog opens so the
    // user picks the project file (its name is shown on the card).
    setStatus(`اختر ملف «${entry.fileName}» من حوار الفتح`);
    void openProject();
  },
  removeRecentEntry: (projectId) => startScreen54?.removeRecent(projectId, localStorage),
  clearRecents: () => startScreen54?.clearRecents(localStorage),
  openTemplate: (template) => {
    applyTemplateData(template);
    startScreen54?.hide();
  },
  listRecovery: () => (yous ? yous.listRecovery() : Promise.resolve([])),
  loadRecovery: (projectId) => restoreRecovery(projectId),
  discardRecovery: async (projectId) => {
    await yous?.discardRecovery(projectId).catch(() => false);
  },
  getTemplates: () => [
    ...BUILTIN_TEMPLATES,
    ...loadUserTemplates(),
    ...TEMPLATES_52.map((t) => toTemplateData52(t)),
  ],
  getCurrentProjectInfo: () => projectInfo54(store.state.project),
  getCurrentProjectId: () => store.state.project.id,
  onEnterWorkspace: () => {
    setStatus('مساحة العمل');
    render({ light: true });
  },
  status: (message, isError) => setStatus(message, isError),
};

library54 = new Library54(ui.libraryList, libraryHost);
startScreen54 = new StartScreen54(byId('start-screen'), startHost, localStorage);

function on(id: string, handler: () => void): void {
  byId<HTMLButtonElement>(id).addEventListener('click', handler);
}

document.querySelectorAll<HTMLButtonElement>('.lib-tab').forEach((b) => {
  b.addEventListener('click', () => {
    openLibrarySection59((b.dataset.lib ?? 'media') as LibraryTab);
  });
});
on('btn-library-back59', () => closeLibrarySection59());
document.getElementById('library-panel')?.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || !libraryOpen59) return;
  if ((ev.target as HTMLElement).closest('input, textarea, select')) return;
  ev.preventDefault();
  closeLibrarySection59();
});
ui.librarySearch.addEventListener('input', () => renderLibrary());
ui.libraryCategory.addEventListener('change', () => renderLibrary());


on('btn-new', () => executeCommand('project.new'));
on('btn-open', () => executeCommand('project.open'));
on('btn-save', () => executeCommand('project.save'));
on('btn-save-as', () => executeCommand('project.saveAs'));
on('btn-import', () => executeCommand('project.import'));
on('btn-import-2', () => executeCommand('project.import'));
on('btn-undo', () => executeCommand('edit.undo'));
on('btn-redo', () => executeCommand('edit.redo'));
on('btn-go-start', () => executeCommand('playback.goStart'));
on('btn-go-end', () => executeCommand('playback.goEnd'));
on('btn-prev-frame', () => executeCommand('playback.prevFrame'));
on('btn-next-frame', () => executeCommand('playback.nextFrame'));
on('btn-play', () => executeCommand('playback.toggle'));
on('btn-snap', () => executeCommand('edit.snapToggle'));
on('btn-magnetic52', () => {
  const btn = byId<HTMLButtonElement>('btn-magnetic52');
  const enabled = features52.toggleMagnetic();
  btn.classList.toggle('active', enabled);
  btn.setAttribute('aria-pressed', String(enabled));
});
on('btn-close-gaps52', () => features52.closeGaps());
on('btn-magnetic-insert52', () => features52.magneticInsertSlot());
on('btn-split', () => executeCommand('edit.split'));
on('btn-duplicate', () => executeCommand('edit.duplicate'));
on('btn-delete', () => executeCommand('edit.delete'));
on('btn-ripple-delete', () => executeCommand('edit.rippleDelete'));
on('btn-add-track-video', () => executeCommand('track.addVideo'));
on('btn-add-track-audio', () => executeCommand('track.addAudio'));
on('btn-add-track-adjustment', () => executeCommand('track.addAdjustment'));
on('btn-add-track-caption', () => executeCommand('track.addCaption'));
on('btn-add-adjustment', () => executeCommand('clip.addAdjustment'));
on('btn-add-caption', () => executeCommand('clip.addCaption'));
on('btn-set-in', () => executeCommand('edit.setIn'));
on('btn-set-out', () => executeCommand('edit.setOut'));
on('btn-clear-inout', () => executeCommand('edit.clearInOut'));
on('btn-marker', () => executeCommand('edit.marker'));
on('btn-chapter-marker', () => executeCommand('edit.chapterMarker'));
on('btn-chapters', () => executeCommand('markers.exportChapters'));
on('btn-guides', () => executeCommand('playback.guidesToggle'));
on('btn-warp59', () => {
  warpMode59 = !warpMode59;
  const btn = document.getElementById('btn-warp59');
  btn?.setAttribute('aria-pressed', String(warpMode59));
  btn?.classList.toggle('active', warpMode59);
  setStatus(warpMode59
    ? 'وضع Warp مفعّل: اسحب زوايا مستطيل التحديد بحرية'
    : 'وضع Warp معطّل');
  render({ light: true });
});
on('btn-zoom-fit', () => executeCommand('view.zoomFit'));
on('btn-loop', () => executeCommand('playback.loopToggle'));
on('btn-safe-area', () => executeCommand('playback.safeAreaToggle'));
on('btn-snapshot', () => executeCommand('playback.snapshot'));
on('btn-color-open', () => executeCommand('panel.toggleColor'));
on('btn-color-close', () => toggleColorPanel(false));
on('btn-audio-open', () => executeCommand('panel.toggleAudio'));
on('btn-audio-close', () => toggleAudioPanel(false));
on('btn-motion-open', () => executeCommand('panel.toggleMotion'));
on('btn-motion-close', () => toggleMotionPanel(false));
on('btn-captions-open', () => executeCommand('panel.toggleCaptions'));
on('btn-captions-close', () => toggleCaptionsPanel(false));
on('btn-export-open', () => executeCommand('project.exportOpen'));
on('btn-export-close', () => toggleExportPanel(false));
on('btn-export-queue', () => void queueExport());
on('btn-palette-open', () => executeCommand('app.commandPalette'));
on('btn-settings-open', () => executeCommand('app.settings'));
on('btn-project-settings59-more', () => executeCommand('project.settings'));
on('btn-settings-close', () => toggleSettingsPanel(false));
// 5.4 Lane A — theme toggle, start screen, library Grid/List, start screen.
on('btn-theme', () => {
  currentTheme = toggleTheme(localStorage, currentTheme);
  syncUiState58({ theme: currentTheme });
  setStatus(currentTheme === 'light' ? 'المظهر الفاتح مفعّل' : 'المظهر الداكن مفعّل');
});
on('btn-start-screen', () => startScreen54?.show());
on('btn-about59', () => openAboutDeveloper59());
on('btn-fullscreen55', () => void toggleFullscreen55());
on('btn-motion55', () => {
  motionPref55 = motionPref55 === 'on' ? 'off' : 'on';
  saveMotionPref55(localStorage, motionPref55);
  syncUiState58({ motion: motionPref55 });
  const enabled = syncMotion55();
  setStatus(enabled
    ? 'حركات الواجهة مفعّلة'
    : 'حركات الواجهة معطّلة (انتقالات فورية)');
});
on('btn-lib-grid', () => { library54?.setViewMode('grid'); syncLibraryViewButtons(); });
on('btn-lib-list', () => { library54?.setViewMode('list'); syncLibraryViewButtons(); });
on('btn-start-new', () => executeCommand('project.new'));
on('btn-start-open', () => executeCommand('project.open'));
on('btn-start-enter', () => startScreen54?.hide());
on('btn-start-clear-recents', () => startScreen54?.clearRecents(localStorage));
on('btn-clear-proxy', () => executeCommand('app.clearProxyCache'));
on('btn-copy-clips', () => executeCommand('edit.copy'));
on('btn-paste-clips', () => executeCommand('edit.paste'));
on('btn-select-all', () => executeCommand('edit.selectAll'));
on('btn-compound', () => executeCommand('clip.compound'));
on('btn-parent-seq', () => {
  const parent = sequenceStack51.pop();
  if (parent) {
    store.setSession({ activeSequenceId: parent, selection: [], playheadFrame: 0 });
    render();
  }
});
ui.previewQuality.addEventListener('change', () => {
  previewAdaptive = ui.previewQuality.value === 'adaptive';
  if (!previewAdaptive) previewQuality = Number(ui.previewQuality.value) || 0.5;
  setStatus(`جودة المعاينة: ${ui.previewQuality.selectedOptions[0]?.textContent ?? ''}`);
  render({ light: true });
});
on('btn-proxy-info59', () => setStatus(
  'نسخة أصغر من الفيديو لمعاينة سلسة، والتصدير من الأصل دائماً'));
ui.useProxy.addEventListener('change', () => {
  pool.clear(); // decoders reopen from proxy/original per the toggle
  setStatus(ui.useProxy.checked
    ? 'المعاينة من النسخ الخفيفة عند توفرها (التصدير من الأصل دائماً)'
    : 'المعاينة من الأصول مباشرة');
  render({ light: true });
});
for (const control of [ui.exportFormat, ui.exportScale, ui.exportRange,
  ui.exportQualityMode, ui.exportCrf, ui.exportBitrate, ui.exportAudio,
  ui.exportSidecar, ui.exportVideoCodec, ui.exportAudioCodec,
  ui.exportAudioBitrate, ui.exportSampleRate, ui.exportFpsMode, ui.exportPreset]) {
  control.addEventListener('change', updateExportSummary);
  control.addEventListener('input', updateExportSummary);
}

document.querySelectorAll<HTMLButtonElement>('.tool-btn').forEach((b) => {
  b.addEventListener('click', () => executeCommand(`tool.${b.dataset.tool ?? 'select'}`));
});

ui.projectName.addEventListener('input', () => {
  const name = ui.projectName.value;
  if (!name.trim()) return;
  try {
    store.execute('تسمية المشروع', (s) => ({
      ...s, project: validateProject({ ...clone(s.project), name }),
    }), 'project-name');
    setStatus('تسمية المشروع');
    render();
  } catch (e) {
    setStatus(errText(e), true);
  }
});
ui.projectName.addEventListener('change', () => window.setTimeout(() => render(), 0));

// ---------------------------------------------------------------- shortcuts
// All shortcuts resolve through the command registry + user overrides
// (core/commands.ts). Plain-key commands never fire while typing in a
// field; Ctrl/Cmd commands (save, palette, workspaces…) work everywhere.
window.addEventListener('keydown', (ev) => {
  if (settingsPanel.capturing) return; // capture listener owns this press
  const target = ev.target as HTMLElement;
  const inField = !!target.closest('input, textarea, select, [contenteditable="true"]');
  const mod = ev.ctrlKey || ev.metaKey;

  if (ev.key === 'Escape') {
    if (chaptersDialogOpen()) { closeChaptersDialog(); return; }
    if (commandPalette.open) { commandPalette.close(); return; }
    if (drag) { endDrag(false); setStatus('أُلغي السحب'); }
    else if (inField) (target as HTMLElement).blur();
    return;
  }
  let commandId = resolveCommandId(COMMAND_DEFINITIONS, preferences.shortcuts, ev);
  // Fixed aliases (only when the combo is not assigned to another command):
  // Ctrl/Cmd+Shift+Z = redo, Backspace = delete (Shift+Backspace = ripple).
  if (!commandId && mod && ev.shiftKey && ev.code === 'KeyZ') commandId = 'edit.redo';
  if (!commandId && !mod && ev.code === 'Backspace') {
    commandId = ev.shiftKey ? 'edit.rippleDelete' : 'edit.delete';
  }
  if (!commandId) return;
  const definition = COMMAND_DEFINITIONS.find((d) => d.id === commandId);
  const binding = definition
    ? effectiveBinding(definition, preferences.shortcuts) : null;
  if (inField && !(binding?.mod ?? mod)) return; // typing belongs to the field
  // 5.9: copy/paste/select-all inside an editable field are text
  // operations, not clip operations — let the field handle them.
  if (inField && (commandId === 'edit.copy' || commandId === 'edit.paste'
    || commandId === 'edit.selectAll')) return;
  ev.preventDefault();
  executeCommand(commandId);
});

// ---------------------------------------------------------------- init
if (!yous) {
  const bannerDismissed = loadBannerDismissed56(localStorage);
  ui.electronWarning.hidden = bannerDismissed;
  for (const b of electronButtons) {
    b.disabled = true;
    b.title = 'يحتاج تطبيق Electron (الحفظ/الفتح/الاستيراد)';
  }
  if (!bannerDismissed) {
    setStatus('وضع المتصفح: التحرير يعمل، الحفظ والاستيراد يحتاجان Electron', true);
  }
} else {
  yous.onRequestSaveAndClose(() => {
    void (async () => {
      if (!store.dirty) { yous.confirmClose(); return; }
      const saved = await saveProject(false);
      if (saved) yous.confirmClose();
      else setStatus('أُلغي الحفظ — لم تُغلق النافذة', true);
    })();
  });
  // Recovery-snapshot autosave interval comes from preferences;
  // initPreferences/updatePreferences (re)starts it via restartAutosave().
  void initRecovery();
  void refreshProxyStatuses().then(() => render({ skipInspector: true }));
  yous.onOpenExternalProject((result) => {
    if (result.canceled || !result.project) return;
    currentProjectFileName = result.fileName ?? null;
    loadProject(result.project, `فُتح ${result.fileName ?? 'المشروع'}`);
  });
  yous.onProxyUpdate((status) => {
    proxyStatuses.set(status.assetId, status);
    if (status.state === 'ready') setStatus('أصبحت النسخة الخفيفة جاهزة للمعاينة');
    if (status.state === 'failed') setStatus(`فشل إنشاء النسخة الخفيفة: ${status.error ?? ''}`, true);
    renderLibrary();
  });
  yous.onExportUpdate((info) => {
    exportJobs.set(info.id, info);
    renderExportJobs();
  });
  yous.onExportReady((jobId) => {
    if (pendingExports.has(jobId)) void streamExport(jobId);
    else readyBeforeKnown.add(jobId);
  });
  void yous.listExports().then((jobs) => {
    for (const job of jobs) exportJobs.set(job.id, job);
    renderExportJobs();
  }).catch(() => undefined);
}

initWorkspace(workspaceHost);
applyDocumentPreferences(preferences);
preferences = normalizePreferences56(preferences);
applyLayout56(preferences);
renderWorkspaceBar(workspaceHost);
// 5.4 Lane A: instant theme (data-theme) and the start screen on launch
// (skipped in smoke mode and when the user disabled it).
applyTheme(currentTheme);
if (!new URLSearchParams(window.location.search).has('smoke')
  && showStartScreenOnStartup(localStorage)) {
  startScreen54?.show();
}
void initPreferences();
setShapeReadyCallback(() => render({ light: true }));
void ensureFonts().then((ok) => {
  if (ok) render({ light: true });
});
new ResizeObserver(() => drawTimeline()).observe(ui.canvasWrap);
new ResizeObserver(() => render({ light: true })).observe(ui.previewStage);
initUi54Controls();
initUi57(ui54Locale);
initUi55Shell();
render();
zoomFit();
maybeShowOnboarding54();

// ---------------------------------------------------------------- smoke hooks
// Exposed only with ?smoke=1 (main adds it in --smoke-test mode). The golden
// test builds a known layered scene from main-registered fixtures, reads the
// program pixel, exports through the real streaming path, and reports back;
// main then compares the exported pixel with ffmpeg.
if (new URLSearchParams(window.location.search).has('smoke')) {
  const testApi = {
    compositorMode: compositor.mode,
    /** 5.9 actual-UI verification: project settings, bulk edit,
     *  transform handles, direct text edit, library drops, blending
     *  options. Driven by main when YOUS_59_DIR is set; leaves a
     *  staged scene for the screenshot, then run59StyleStage(). */
    async run59(): Promise<Record<string, unknown>> {
      const out: Record<string, unknown> = {};
      // Clear smoke-interaction leftovers (tour/chapters dialogs) so
      // the staged scene and screenshot are unobstructed.
      document.querySelectorAll('.modal51-backdrop').forEach((n) => n.remove());
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent?.includes('تخط'))?.click();
      [...document.querySelectorAll('button')]
        .filter((b) => b.textContent?.trim() === 'إغلاق')
        .forEach((b) => b.click());
      document.querySelectorAll('.modal51-backdrop')
        .forEach((n) => n.remove());
      document.querySelectorAll<HTMLElement>('.chapters-overlay')
        .forEach((n) => { n.hidden = true; });
      document.querySelectorAll('[class*="tour"], [class*="onboarding"]')
        .forEach((n) => { if (n instanceof HTMLElement) n.remove(); });
      await ensureShapeImage('031_heart');
      const project = makeProject('اختبار 5.9');
      const sequence = project.sequences[0]!;
      sequence.width = 1280;
      sequence.height = 720;
      sequence.fps = { num: 30, den: 1 };
      let state: EditorState = { project, session: makeSession(project) };
      const bg = addElementClip(state, {
        kind: 'background', name: 'خلفية', sourceIn: 0, sourceOut: 90,
        background: { type: 'gradient', color1: '#0f172a', color2: '#2563eb', angle: 135 },
      });
      state = bg.state;
      const text = addElementClip(state, {
        kind: 'text', name: 'عنوان', text: 'مرحباً بالعالم',
        sourceIn: 0, sourceOut: 90,
        textStyle: {
          ...defaultTextStyle(), fontSize: 84, boxWidth: 900, boxHeight: 180,
          color: '#ffffff', backgroundOpacity: 0,
        },
      });
      state = text.state;
      state = addTrack(state, 'video').state;
      const shape = addElementClip(state, {
        kind: 'shape', name: 'شكل', sourceIn: 0, sourceOut: 90,
        shape: { catalogId: '031_heart', width: 300, height: 300, flipX: false, flipY: false },
        transform: { x: -420, y: 180, scale: 1, rotation: 0 },
      });
      state = shape.state;
      store.load(state);
      selectedAssetId = null;
      setPlayhead(10);
      const clip = (id: string) => findClip(seq(), id)!.clip;
      const wait = () => new Promise((r) => setTimeout(r, 60));

      // --- transform handles: select text, drag corner/edge/warp
      selectAndReveal59([text.clipId]);
      render();
      await wait();
      out.handlesVisible = document.querySelectorAll(
        '.transform59-handle').length;
      out.overlayHidden = document.querySelector<HTMLElement>(
        '.transform59-overlay')?.hidden;
      const dragHandle = async (
        id: string, dx: number, dy: number, alt = false,
      ): Promise<void> => {
        const handle = document.querySelector<HTMLElement>(
          `.transform59-handle.handle-${id}`)!;
        const r = handle.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        handle.dispatchEvent(new PointerEvent('pointerdown', {
          clientX: x, clientY: y, bubbles: true, altKey: alt, pointerId: 1,
        }));
        window.dispatchEvent(new PointerEvent('pointermove', {
          clientX: x + dx, clientY: y + dy, bubbles: true, altKey: alt, pointerId: 1,
        }));
        window.dispatchEvent(new PointerEvent('pointerup', {
          clientX: x + dx, clientY: y + dy, bubbles: true, altKey: alt, pointerId: 1,
        }));
        await wait();
      };
      await dragHandle('se', 60, 30);
      out.cornerScaleX = clip(text.clipId).transform.scaleX;
      out.cornerScaleY = clip(text.clipId).transform.scaleY;
      store.undo(); render(); await wait();
      out.cornerUndoScaleX = clip(text.clipId).transform.scaleX ?? 1;
      await dragHandle('e', 50, 0);
      out.edgeScaleX = clip(text.clipId).transform.scaleX;
      store.undo(); render(); await wait();
      await dragHandle('ne', 40, -25, true);
      out.warpCorner = clip(text.clipId).skewQuad?.corners[1];
      store.undo(); render(); await wait();

      // --- direct text edit: double-click the Arabic text itself
      const canvasRect = ui.programCanvas.getBoundingClientRect();
      ui.programCanvas.dispatchEvent(new MouseEvent('dblclick', {
        clientX: canvasRect.left + canvasRect.width / 2,
        clientY: canvasRect.top + canvasRect.height / 2, bubbles: true,
      }));
      await wait();
      const editor = document.querySelector<HTMLTextAreaElement>('.direct-text59');
      out.textEditorOpened = Boolean(editor);
      out.textEditorDir = editor?.dir;
      if (editor) {
        editor.value = 'نص عربي محرر مباشرة';
        editor.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', bubbles: true,
        }));
        await wait();
      }
      out.textAfterEdit = clip(text.clipId).text;
      store.undo(); render(); await wait();
      out.textAfterUndo = clip(text.clipId).text;

      // --- project settings: vertical + fps 30->60, then undo
      executeCommand('project.settings');
      await wait();
      const widthInput = document.getElementById('ps59-width') as HTMLInputElement;
      const heightInput = document.getElementById('ps59-height') as HTMLInputElement;
      const fpsSelect = document.getElementById('ps59-fps') as HTMLSelectElement;
      out.settingsOpened = Boolean(widthInput);
      widthInput.value = '1080';
      heightInput.value = '1920';
      fpsSelect.value = '60/1';
      document.getElementById('ps59-apply')?.click();
      await wait();
      out.seqAfterSettings = `${seq().width}x${seq().height}`;
      out.fpsAfterSettings = seq().fps;
      out.textDurationAfterFps = clipDurationFrames(clip(text.clipId));
      out.canvasAspect = Math.round(
        (ui.programCanvas.getBoundingClientRect().width
          / ui.programCanvas.getBoundingClientRect().height) * 100) / 100;
      store.undo(); render(); await wait();
      out.seqAfterUndo = `${seq().width}x${seq().height}`;
      out.textDurationAfterUndo = clipDurationFrames(clip(text.clipId));

      // --- bulk edit: 3 elements, opacity + gain, undo once each
      store.setSession({ selection: [bg.clipId, text.clipId, shape.clipId] });
      render();
      await wait();
      const opacityInput = document.querySelector<HTMLInputElement>(
        'input[data-bulk-prop="opacity"]');
      out.bulkSectionVisible = Boolean(opacityInput);
      if (opacityInput) {
        opacityInput.value = '0.5';
        document.querySelector<HTMLButtonElement>(
          'button[data-bulk-apply="opacity"]')?.click();
        await wait();
      }
      out.bulkOpacities = [bg.clipId, text.clipId, shape.clipId]
        .map((id) => clip(id).opacity);
      store.undo(); render(); await wait();
      out.bulkOpacityAfterUndo = clip(text.clipId).opacity;
      // Library effect on the multi-selection (bulk), then group move.
      const fxItem = features52.browserItemById59('fx51:blur');
      out.bulkEffectApplied = fxItem
        ? features52.applyBrowserItem(fxItem, 'drag') : false;
      out.bulkEffectOnText = clip(text.clipId).effects?.blur.enabled;
      store.undo(); render(); await wait();
      document.getElementById('btn-bulk-move-fwd59')?.click();
      await wait();
      out.bulkMovedStart = clip(text.clipId).startFrame;
      store.undo(); render(); await wait();

      // --- library drops onto the timeline canvas
      const dropOnTimeline = async (
        payload: DropPayload59, frame: number, trackIndex: number,
      ): Promise<void> => {
        const rect = ui.canvas.getBoundingClientRect();
        const x = rect.left + frameToPx(frame, viewStartFrame, ppf);
        const y = rect.top + trackTop(trackIndex) + 8;
        const dt = new DataTransfer();
        dt.setData(DROP_MIME59, JSON.stringify(payload));
        ui.canvas.dispatchEvent(new DragEvent('dragover', {
          clientX: x, clientY: y, bubbles: true, dataTransfer: dt,
        }));
        out.dropIndicatorVisible = !document.querySelector<HTMLElement>(
          '.drop59-indicator')?.hidden;
        ui.canvas.dispatchEvent(new DragEvent('drop', {
          clientX: x, clientY: y, bubbles: true, dataTransfer: dt,
        }));
        await wait();
      };
      const clipsBefore = seq().tracks.flatMap((t) => t.clips).length;
      await dropOnTimeline(
        { v: 1, source: 'text-preset', ref: 'title' }, 120, 0);
      out.dropTextClips = seq().tracks.flatMap((t) => t.clips).length - clipsBefore;
      const droppedText = seq().tracks.flatMap((t) => t.clips)
        .find((c) => c.kind === 'text' && c.startFrame >= 120);
      out.dropTextStart = droppedText?.startFrame;
      store.undo(); render(); await wait();
      // Transition dropped on the text clip applies to it.
      const textTrackIndex = seq().tracks.findIndex(
        (t) => t.clips.some((c) => c.id === text.clipId));
      store.setSession({ selection: [] });
      await dropOnTimeline(
        { v: 1, source: 'browser', ref: 'tr52:ink-reveal' }, 20, textTrackIndex);
      out.dropTransition = clip(text.clipId).transition52?.id;
      store.undo(); render(); await wait();
      // Effect dropped on the shape clip.
      const shapeTrackIndex = seq().tracks.findIndex(
        (t) => t.clips.some((c) => c.id === shape.clipId));
      await dropOnTimeline(
        { v: 1, source: 'browser', ref: 'fx51:glow' }, 20, shapeTrackIndex);
      out.dropEffect = clip(shape.clipId).effects?.glow.enabled;
      out.dropEffectStatus = document.getElementById('status')?.textContent;
      out.dropEffectSelection = [...store.state.session.selection];
      out.shapeTrackIndex = shapeTrackIndex;
      store.undo(); render(); await wait();
      // Font dropped on the text clip applies the font.
      await dropOnTimeline(
        { v: 1, source: 'font', ref: 'Amiri' }, 20, textTrackIndex);
      out.dropFont = clip(text.clipId).textStyle?.fontFamily;
      store.undo(); render(); await wait();

      // --- blending options on text + shape (staged for screenshot)
      const style = normalizeLayerStyle59(undefined);
      style.stroke = { enabled: true, color: '#000000', sizePx: 5, opacity: 1 };
      style.gradientOverlay = {
        enabled: true, color1: '#f59e0b', color2: '#ef4444',
        angleDeg: 90, opacity: 1,
      };
      style.outerGlow = {
        enabled: true, color: '#facc15', sizePx: 28, spread: 0.3, opacity: 0.9,
      };
      run('خيارات الدمج', (s) => {
        let next = updateClipProps(s, text.clipId, { layerStyle: style });
        const shapeStyle = normalizeLayerStyle59(undefined);
        shapeStyle.colorOverlay = { enabled: true, color: '#22c55e', opacity: 0.8 };
        shapeStyle.outerGlow = {
          enabled: true, color: '#38bdf8', sizePx: 24, spread: 0.2, opacity: 0.9,
        };
        next = updateClipProps(next, shape.clipId, { layerStyle: shapeStyle });
        return next;
      });
      selectAndReveal59([text.clipId]);
      setPlayhead(10);
      render();
      await wait();
      out.blendingGroupVisible = document.body.textContent
        ?.includes('خيارات الدمج') ?? false;
      out.compositorMode = compositor.mode;
      const pixels59 = compositor.readPixels();
      let warm59 = 0;
      for (let i = 0; i < pixels59.length; i += 4) {
        if (pixels59[i]! > 180 && pixels59[i + 1]! > 80
          && pixels59[i + 1]! < 220 && pixels59[i + 2]! < 110) warm59++;
      }
      out.styleWarmPixels = warm59;
      const heartI = (135 * compositor.width + 55) * 4;
      out.heartPixel = Array.from(pixels59.slice(heartI, heartI + 4));
      out.canvasSize = `${compositor.width}x${compositor.height}`;
      out.finalSeq = `${seq().width}x${seq().height}@${seq().fps.num}/${seq().fps.den}`;
      out.finalTextStyle = clip(text.clipId).layerStyle;
      out.sceneTextStyle = evaluateScene(store.state.project, seq().id, 10)
        .layers.find((l) => l.clipId === text.clipId)?.layerStyle;
      out.finalShapeStyle = clip(shape.clipId).layerStyle;
      out.ok = out.handlesVisible === 9
        && out.textEditorOpened === true
        && out.seqAfterSettings === '1080x1920'
        && out.textDurationAfterFps === 180
        && out.bulkSectionVisible === true
        && out.dropTextClips === 1
        && Boolean(out.dropTransition)
        && out.dropEffect === true
        && out.dropFont === 'Amiri';
      return out;
    },
    async runGolden(assets: MediaAsset[]): Promise<Record<string, unknown>> {
      const red = assets.find((a) => a.name === 'red.png');
      const blue = assets.find((a) => a.name === 'blue.png');
      const tone = assets.find((a) => a.name === 'tone.wav');
      if (!red || !blue || !tone) return { ok: false, error: 'fixtures missing' };
      const project = makeProject('ذهبي');
      const sequence = project.sequences[0]!;
      sequence.width = 64;
      sequence.height = 64;
      sequence.fps = { num: 10, den: 1 };
      project.mediaPool.push(...assets);
      let state: EditorState = { project, session: makeSession(project) };
      const trackOf = (kind: TrackKind, index = 0) =>
        activeSequence(state).tracks.filter((t) => t.kind === kind)[index]!;
      const add = (trackId: string, kind: Clip['kind'], name: string,
        mediaId: string | undefined, sourceOut: number) => {
        const result = addClip(state, {
          trackId, kind, name, mediaId, startFrame: 0, sourceIn: 0, sourceOut,
        });
        state = result.state;
        return result.clipId;
      };
      add(trackOf('video', 1).id, 'media', 'red', red.id, 10);
      const blueClip = add(trackOf('video', 0).id, 'media', 'blue', blue.id, 10);
      state = updateClipProps(state, blueClip, { opacity: 0.5 });
      const adjClip = add(trackOf('adjustment').id, 'adjustment', 'سطوع', undefined, 10);
      state = updateClipProps(state, adjClip, { adjustment: { brightness: 0.1 } });
      add(trackOf('audio').id, 'media', 'tone', tone.id, 10);
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      setPlayhead(5);
      // Wait for decoders, then draw and read the center pixel.
      const scene = evaluateScene(store.state.project, seq().id, 5);
      for (const layer of scene.layers) {
        if (layer.kind === 'media') await pool.prepareForExport(layer);
      }
      render({ light: true });
      const diagnostics = scene.layers.map((layer) => ({
        kind: layer.kind, name: layer.name,
        assetState: layer.kind === 'media' ? layer.assetState : null,
        hasSource: layer.kind === 'media' ? Boolean(pool.sourceFor(layer)) : null,
      }));
      const pixels = compositor.readPixels();
      const center = (32 * compositor.width + 32) * 4;
      const previewPixel = [pixels[center], pixels[center + 1], pixels[center + 2]];
      // Perf probe: 30 composite draws at 640x360 with the same scene.
      const perfCanvas = document.createElement('canvas');
      const perfComp = new Compositor(perfCanvas);
      perfComp.resize(640, 360);
      const perfSources = new Map<string, TexImageSource | null>();
      for (const layer of scene.layers) {
        if (layer.kind === 'media') perfSources.set(layer.clipId, pool.sourceFor(layer));
      }
      const perfStart = performance.now();
      for (let i = 0; i < 30; i++) {
        perfComp.render(scene, (layer) => perfSources.get(layer.clipId) ?? null);
      }
      const perfMsPerFrame = (performance.now() - perfStart) / 30;
      // Snapshot through main (golden dir), then a real export.
      await snapshotFrame();
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '10';
      ui.exportAudio.checked = true;
      updateExportSummary();
      const exportStart = performance.now();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      const exportMs = performance.now() - exportStart;
      return {
        ok: job?.state === 'done',
        backend: compositor.mode,
        previewPixel,
        // red + blue@50% = (128,0,128); brightness +0.1 -> ~(153,26,153)
        expectedPixel: [153, 26, 153],
        perfMsPerFrame: Math.round(perfMsPerFrame * 100) / 100,
        exportMs: Math.round(exportMs),
        jobState: job?.state ?? 'none',
        jobError: job?.error ?? null,
        diagnostics,
        summary: job?.summary ?? null,
      };
    },
    async runGoldenPhase3(): Promise<Record<string, unknown>> {
      const fontsOk = await ensureFonts();
      const shapeOk = Boolean(await ensureShapeImage('031_heart'));
      const project = makeProject('ذهبي3');
      const sequence = project.sequences[0]!;
      sequence.width = 320;
      sequence.height = 180;
      sequence.fps = { num: 10, den: 1 };
      let state: EditorState = { project, session: makeSession(project) };
      state = addTrack(state, 'video').state;
      const bgA = addElementClip(state, {
        kind: 'background', name: 'أحمر', sourceIn: 0, sourceOut: 10,
        background: { type: 'solid', color1: '#ff0000', color2: '#ff0000', angle: 0 },
      });
      state = bgA.state;
      const bgTrackId = findClip(activeSequence(state), bgA.clipId)!.track.id;
      const bgB = addClip(state, {
        trackId: bgTrackId, kind: 'background', name: 'أزرق', startFrame: 10,
        sourceIn: 0, sourceOut: 10,
        background: { type: 'solid', color1: '#0000ff', color2: '#0000ff', angle: 0 },
      });
      state = setClipTransition(bgB.state, bgB.clipId, {
        type: 'cross-dissolve', durationFrames: 10, direction: 'right',
      });
      const shape = addElementClip(state, {
        kind: 'shape', name: 'قلب', sourceIn: 0, sourceOut: 20, atFrame: 0,
        shape: { catalogId: '031_heart', width: 110, height: 110, flipX: false, flipY: false },
        transform: { x: -100, y: 0, scale: 1, rotation: 0 },
      });
      state = shape.state;
      const text = addElementClip(state, {
        kind: 'text', name: 'عنوان', sourceIn: 0, sourceOut: 20, atFrame: 0,
        text: 'مرحباً بالعالم',
        textStyle: {
          ...defaultTextStyle(), fontSize: 42, boxWidth: 300, boxHeight: 90,
          shadowBlur: 0,
        },
        transform: { x: 30, y: 55, scale: 1, rotation: 0 },
      });
      state = text.state;
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      setPlayhead(15);
      render({ light: true });
      const pixels = compositor.readPixels();
      const px = (x: number, y: number) => {
        const i = (y * compositor.width + x) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      };
      const cornerPixel = px(8, 8);
      // Content proof: many pixels differ from the transition background.
      let contentPixels = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
        if (Math.abs(r - cornerPixel[0]!) > 40 || Math.abs(g - cornerPixel[1]!) > 40
          || Math.abs(b - cornerPixel[2]!) > 40) contentPixels++;
      }
      // Perf probe: text+shape scene draws.
      const scene = evaluateScene(store.state.project, seq().id, 15);
      const perfCanvas = document.createElement('canvas');
      const perfComp = new Compositor(perfCanvas);
      perfComp.resize(640, 360);
      const perfStart = performance.now();
      for (let i = 0; i < 30; i++) perfComp.render(scene, () => null);
      const perfMsPerFrame = (performance.now() - perfStart) / 30;
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '10';
      ui.exportAudio.checked = false;
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }

      return {
        ok: job?.state === 'done' && fontsOk && shapeOk && contentPixels > 200,
        backend: compositor.mode, fontsOk, shapeOk,
        previewPixel: cornerPixel,
        expectedPixel: [128, 0, 128],
        contentPixels,
        perfMsPerFrame: Math.round(perfMsPerFrame * 100) / 100,
        layers: scene.layers.map((l) => l.kind),
        jobState: job?.state ?? 'none',
        jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },
    async runGoldenPhase4(assets: MediaAsset[]): Promise<Record<string, unknown>> {
      const bg = assets.find((a) => a.name === 'bg-blue.png');
      const fg = assets.find((a) => a.name === 'fg-green.png');
      const voice = assets.find((a) => a.name === 'voice.wav');
      const music = assets.find((a) => a.name === 'music.wav');
      if (!bg || !fg || !voice || !music || !yous) {
        return { ok: false, error: 'phase4 fixtures missing' };
      }
      const project = makeProject('ذهبي4');
      const sequence = project.sequences[0]!;
      sequence.width = 160;
      sequence.height = 120;
      sequence.fps = { num: 10, den: 1 };
      project.mediaPool.push(...assets);
      let state: EditorState = { project, session: makeSession(project) };
      const trackOf = (kind: TrackKind, index = 0) =>
        activeSequence(state).tracks.filter((t) => t.kind === kind)[index]!;
      const add = (trackId: string, name: string, mediaId: string) => {
        const result = addClip(state, {
          trackId, kind: 'media', name, mediaId, startFrame: 0, sourceIn: 0, sourceOut: 20,
        });
        state = result.state;
        return result.clipId;
      };
      // Bottom video track = background, top = green-screen foreground.
      add(trackOf('video', 1).id, 'bg', bg.id);
      const fgClip = add(trackOf('video', 0).id, 'fg', fg.id);
      const grade = defaultColorGrade();
      grade.exposure = 0.25;
      grade.saturation = 1.2;
      grade.lutPreset = 'warm';
      grade.lutIntensity = 0.8;
      grade.chroma = {
        enabled: true, keyColor: '#00ff00', similarity: 0.25, smoothness: 0.1, spill: 0.5,
      };
      state = setClipGrade(state, fgClip, grade);
      // Audio: voice (tone in second half) + music, ducking + loudness target.
      const voiceTrack = trackOf('audio', 0);
      add(voiceTrack.id, 'voice', voice.id);
      state = addTrack(state, 'audio').state;
      const musicTrack = activeSequence(state).tracks.filter((t) => t.kind === 'audio')[1]!;
      add(musicTrack.id, 'music', music.id);
      state = setTrackAudio(state, voiceTrack.id,
        { ...defaultTrackAudio(), role: 'voice' });
      state = setTrackAudio(state, musicTrack.id,
        { ...defaultTrackAudio(), role: 'music', gainDb: 0 });
      state = setDucking(state, {
        enabled: true, amountDb: 12, thresholdDb: -45, attackMs: 10, releaseMs: 100,
      });
      state = setMasterAudio(state, { ...defaultMasterAudio(), loudnessTargetLufs: -16 });
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      setPlayhead(15);
      const scene = evaluateScene(store.state.project, seq().id, 15);
      for (const layer of scene.layers) {
        if (layer.kind === 'media') await pool.prepareForExport(layer);
      }
      render({ light: true });
      const pixels = compositor.readPixels();
      const px = (x: number, y: number) => {
        const i = (y * compositor.width + x) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      };
      const centerPixel = px(80, 60); // red box, graded + warm LUT
      const cornerPixel = px(6, 6); // green keyed out -> blue background
      // Perf probe: graded+chroma+LUT scene at 640x360, 30 draws.
      const perfCanvas = document.createElement('canvas');
      const perfComp = new Compositor(perfCanvas);
      perfComp.resize(640, 360);
      const perfSources = new Map<string, TexImageSource | null>();
      for (const layer of scene.layers) {
        if (layer.kind === 'media') perfSources.set(layer.clipId, pool.sourceFor(layer));
      }
      const perfStart = performance.now();
      for (let i = 0; i < 30; i++) {
        perfComp.render(scene, (layer) => perfSources.get(layer.clipId) ?? null);
      }
      const perfMsPerFrame = (performance.now() - perfStart) / 30;
      // Loudness: ducked vs unducked mix, measured in main (BS.1770).
      const s = seq();
      const segments = collectAudioSegments(store.state.project, s.id, 0, 20)
        .map(({ clipId: _clipId, ...seg }) => seg);
      const measure = (duckingEnabled: boolean) => yous.measureLoudnessMix({
        durationSec: 2,
        audio: segments,
        masterAudio: { ...clone(s.masterAudio), loudnessTargetLufs: null },
        ducking: { ...clone(s.ducking), enabled: duckingEnabled },
      });
      const ducked = await measure(true);
      const unducked = await measure(false);
      // Real export with grade+LUT+chroma video and ducked/loudnorm audio.
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '10';
      ui.exportAudio.checked = true;
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return {
        ok: job?.state === 'done',
        backend: compositor.mode,
        previewPixel: centerPixel,
        cornerPixel,
        perfMsPerFrame: Math.round(perfMsPerFrame * 100) / 100,
        duckedIntegrated: ducked.integratedLufs,
        unduckedIntegrated: unducked.integratedLufs,
        loudnormCrossCheck: ducked.loudnormIntegratedLufs,
        truePeakDb: ducked.truePeakDb,
        jobState: job?.state ?? 'none',
        jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },

    async runGoldenPhase5(assets: MediaAsset[]): Promise<Record<string, unknown>> {
      const moving = assets.find((a) => a.name === 'moving.mp4');
      const shaky = assets.find((a) => a.name === 'shaky.mp4');
      if (!moving || !shaky || !yous) return { ok: false, error: 'phase5 fixtures missing' };
      await ensureFonts();
      await ensureShapeImage('031_heart');
      const project = makeProject('ذهبي5');
      const sequence = project.sequences[0]!;
      sequence.width = 320;
      sequence.height = 180;
      sequence.fps = { num: 30, den: 1 };
      project.mediaPool.push(...assets);
      let state: EditorState = { project, session: makeSession(project) };
      const trackOf = (kind: TrackKind, index = 0) =>
        activeSequence(state).tracks.filter((t) => t.kind === kind)[index]!;
      state = addTrack(state, 'video').state;
      const media = addClip(state, {
        trackId: trackOf('video', 2).id, kind: 'media', name: 'moving',
        mediaId: moving.id, startFrame: 0, sourceIn: 0, sourceOut: 60,
      });
      state = media.state;
      // Real tracking job in main over sequential frames.
      const trackResult = await yous.trackMotion({
        jobId: newId(), assetId: moving.id, startSec: 0, durationSec: 2,
        fps: { num: 30, den: 1 }, direction: 'forward',
        box: { x: 30 / 320, y: 70 / 180, w: 36 / 320, h: 36 / 180 },
        smoothingWindow: 1,
      });
      // Known path: center (48+3i, 88+round(10*sin(i/6))).
      let sq = 0, counted = 0, lostCount = 0;
      for (const point of trackResult.points) {
        if (point.lost) { lostCount++; continue; }
        const expectedX = 48 + 3 * point.frameOffset;
        const expectedY = 88 + Math.round(10 * Math.sin(point.frameOffset / 6));
        sq += (point.x * 320 - expectedX) ** 2 + (point.y * 180 - expectedY) ** 2;
        counted++;
      }
      const trackingRmsPx = Math.sqrt(sq / Math.max(1, counted));
      const analysisId = newId();
      state = addTrackingAnalysis(state, {
        id: analysisId, name: 'تتبع ذهبي', sourceClipId: media.clipId,
        box: { x: 30, y: 70, w: 36, h: 36 },
        points: trackResult.points.map((point) => ({
          frame: point.frameOffset, x: point.x * 320, y: point.y * 180,
          scale: point.scale, rotation: 0,
          confidence: point.confidence, lost: point.lost,
        })),
        createdAt: new Date().toISOString(),
      });
      // Bound heart shape follows the target.
      const heart = addElementClip(state, {
        kind: 'shape', name: 'قلب مربوط', sourceIn: 0, sourceOut: 60, atFrame: 0,
        shape: { catalogId: '031_heart', width: 44, height: 44, flipX: false, flipY: false },
      });
      state = setClipTrackingLink(heart.state, heart.clipId, {
        trackId: analysisId, offsetX: 0, offsetY: 0,
        useScale: false, useRotation: false, baseScale: 1, baseRotation: 0,
      });
      // Keyframed Arabic text sweeping across the top.
      const text = addElementClip(state, {
        kind: 'text', name: 'عنوان متحرك', sourceIn: 0, sourceOut: 60, atFrame: 0,
        text: 'حركة',
        textStyle: {
          ...defaultTextStyle(), fontSize: 30, boxWidth: 140, boxHeight: 50,
          shadowBlur: 0, color: '#ffd34d',
        },
        transform: { x: -100, y: -65, scale: 1, rotation: 0 },
      });
      state = setClipKeyframes(text.state, text.clipId, {
        position: [
          { frame: 0, value: [-100, -65], easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
          { frame: 59, value: [100, -65], easing: 'linear' },
        ],
        opacity: [
          { frame: 0, value: 0.3, easing: 'linear' },
          { frame: 30, value: 1, easing: 'linear' },
        ],
      });
      state = setCaptionCues(state, [
        { id: 'golden-cue', startMs: 500, endMs: 1500, text: 'كابشن عربي ذهبي' },
      ]);
      // Real stabilization analysis on the shaky fixture.
      const stabResult = await yous.stabilizeMotion({
        jobId: newId(), assetId: shaky.id, startSec: 0, durationSec: 2,
        fps: { num: 30, den: 1 }, direction: 'forward', smoothingWindow: 15,
      });
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      setPlayhead(30);
      const scene = evaluateScene(store.state.project, seq().id, 30);
      for (const layer of scene.layers) {
        if (layer.kind === 'media') await pool.prepareForExport(layer);
        if (layer.kind === 'shape') await ensureShapeImage(layer.shape.catalogId);
      }
      render({ light: true });
      const pixels = compositor.readPixels();
      let cx = 0, cy = 0, redCount = 0;
      for (let y = 0; y < compositor.height; y++) {
        for (let x = 0; x < compositor.width; x++) {
          const i = (y * compositor.width + x) * 4;
          if (pixels[i + 2]! > 180 && pixels[i]! > 80 && pixels[i]! < 200 && pixels[i + 1]! < 150) {
            cx += x; cy += y; redCount++;
          }
        }
      }
      const previewCentroid = redCount > 0
        ? [cx / redCount, cy / redCount] : null;
      const expectedCenter = [48 + 3 * 30, 88 + Math.round(10 * Math.sin(30 / 6))];
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '10';
      ui.exportAudio.checked = false;
      ui.exportSidecar.value = 'srt';
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return {
        ok: job?.state === 'done',
        backend: compositor.mode,
        trackingRmsPx: Math.round(trackingRmsPx * 1000) / 1000,
        trackingLost: lostCount,
        trackingFrames: trackResult.framesAnalyzed,
        trackingMs: trackResult.elapsedMs,
        analysisSize: [trackResult.analysisWidth, trackResult.analysisHeight],
        jitterBefore: Math.round(stabResult.jitterBefore * 1000) / 1000,
        jitterAfter: Math.round(stabResult.jitterAfter * 1000) / 1000,
        stabilizeMs: stabResult.elapsedMs,
        previewCentroid, expectedCenter, redCount,
        jobState: job?.state ?? 'none',
        jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },

    async runGoldenPhase6(): Promise<Record<string, unknown>> {
      // Final golden: Arabic text + user shape + color grade + keyframes +
      // burned caption in one real export (320x180, 2s @10fps).
      const fontsOk = await ensureFonts();
      const shapeOk = Boolean(await ensureShapeImage('031_heart'));
      const project = makeProject('ذهبي6');
      const sequence = project.sequences[0]!;
      sequence.width = 320;
      sequence.height = 180;
      sequence.fps = { num: 10, den: 1 };
      let state: EditorState = { project, session: makeSession(project) };
      state = addTrack(state, 'video').state;
      const bg = addElementClip(state, {
        kind: 'background', name: 'خلفية', sourceIn: 0, sourceOut: 20,
        background: { type: 'solid', color1: '#204060', color2: '#204060', angle: 0 },
      });
      state = bg.state;
      const grade = defaultColorGrade();
      grade.exposure = 0.3;
      grade.saturation = 1.3;
      state = setClipGrade(state, bg.clipId, grade);
      const shape = addElementClip(state, {
        kind: 'shape', name: 'قلب متحرك', sourceIn: 0, sourceOut: 20, atFrame: 0,
        shape: { catalogId: '031_heart', width: 90, height: 90, flipX: false, flipY: false },
        transform: { x: -90, y: -10, scale: 1, rotation: 0 },
      });
      state = setClipKeyframes(shape.state, shape.clipId, {
        position: [
          { frame: 0, value: [-90, -10], easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
          { frame: 19, value: [90, -10], easing: 'linear' },
        ],
        rotation: [
          { frame: 0, value: -12, easing: 'linear' },
          { frame: 19, value: 12, easing: 'linear' },
        ],
      });
      const text = addElementClip(state, {
        kind: 'text', name: 'عنوان نهائي', sourceIn: 0, sourceOut: 20, atFrame: 0,
        text: 'الإصدار النهائي',
        textStyle: {
          ...defaultTextStyle(), fontSize: 34, boxWidth: 280, boxHeight: 60,
          shadowBlur: 0, color: '#ffd34d',
        },
        transform: { x: 0, y: -62, scale: 1, rotation: 0 },
      });
      state = updateClipProps(text.state, shape.clipId, {
        mask: { type: 'ellipse', x: 0.05, y: 0.05, w: 0.9, h: 0.9, feather: 0.15, invert: false },
      });
      state = updateClipProps(state, text.clipId, { fadeInFrames: 5, fadeOutFrames: 5 });
      const disabled = addElementClip(state, {
        kind: 'shape', name: 'معطّل', sourceIn: 0, sourceOut: 20, atFrame: 0,
        shape: { catalogId: '031_heart', width: 200, height: 200, flipX: false, flipY: false },
      });
      state = updateClipProps(disabled.state, disabled.clipId, { enabled: false });
      state = setCaptionCues(state, [
        { id: 'golden6-cue', startMs: 300, endMs: 1700, text: 'كابشن الإصدار النهائي' },
      ]);
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      setPlayhead(10);
      render({ light: true });
      const pixels = compositor.readPixels();
      const px = (x: number, y: number) => {
        const i = (y * compositor.width + x) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      };
      const cornerPixel = px(8, 8);
      let contentPixels = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
        if (Math.abs(r - cornerPixel[0]!) > 40 || Math.abs(g - cornerPixel[1]!) > 40
          || Math.abs(b - cornerPixel[2]!) > 40) contentPixels++;
      }
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '10';
      ui.exportAudio.checked = false;
      ui.exportSidecar.value = 'srt';
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }

      return {
        ok: job?.state === 'done' && fontsOk && shapeOk && contentPixels > 200,
        backend: compositor.mode, fontsOk, shapeOk, contentPixels,
        previewPixel: cornerPixel,
        jobState: job?.state ?? 'none',
        jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },

    async runGolden51(): Promise<Record<string, unknown>> {
      // 5.1 golden: procedural background + split-screen halves + motion
      // chart + VFX + blurred/glowing shape + speed-curve text, real export.
      const fontsOk = await ensureFonts();
      const shapeOk = Boolean(await ensureShapeImage('031_heart'));
      const project = makeProject('ذهبي51');
      const sequence = project.sequences[0]!;
      sequence.width = 320; sequence.height = 180;
      sequence.fps = { num: 10, den: 1 };
      let state: EditorState = { project, session: makeSession(project) };
      for (let i = 0; i < 5; i++) state = addTrack(state, 'video').state;
      const bg = addElementClip(state, {
        kind: 'background', name: 'خلفية إجرائية', sourceIn: 0, sourceOut: 20,
        background: {
          type: 'gradient', color1: '#0f172a', color2: '#1d4ed8', angle: 135,
          procedural: defaultBackgroundStyle51('mesh-gradient'),
        },
      });
      state = bg.state;
      // Split-screen halves (rect masks) above the background.
      for (const [x, color] of [[0, '#7c2d12'], [0.5, '#134e4a']] as const) {
        const half = addElementClip(state, {
          kind: 'background', name: 'نصف شاشة', sourceIn: 0, sourceOut: 20,
          background: { type: 'solid', color1: color, color2: color, angle: 0 },
        });
        state = updateClipProps(half.state, half.clipId, {
          mask: { type: 'rect', x, y: 0, w: 0.5, h: 1, feather: 0, invert: false },
          opacity: 0.55,
        });
      }
      const motion = addClip(state, {
        trackId: state.project.sequences[0]!.tracks
          .filter((t) => t.kind === 'video')[0]!.id,
        kind: 'motion', name: 'رسم بياني', startFrame: 0, sourceIn: 0, sourceOut: 20,
        motion: defaultMotionStyle('bar'),
        transform: { x: -70, y: 10, scale: 0.62, rotation: 0 },
      });
      state = motion.state;
      const vfx = addClip(state, {
        trackId: state.project.sequences[0]!.tracks
          .filter((t) => t.kind === 'video')[1]!.id,
        kind: 'vfx', name: 'جسيمات', startFrame: 0, sourceIn: 0, sourceOut: 20,
        vfx: defaultVfxStyle('particles'), blendMode: 'screen',
      });
      state = vfx.state;
      const shape = addElementClip(state, {
        kind: 'shape', name: 'قلب بمؤثرات', sourceIn: 0, sourceOut: 20, atFrame: 0,
        shape: { catalogId: '031_heart', width: 80, height: 80, flipX: false, flipY: false },
        transform: { x: 105, y: -35, scale: 1, rotation: 0 },
      });
      const fx = defaultClipEffects();
      fx.blur = { enabled: true, radiusPx: 3 };
      fx.glow = { ...fx.glow, enabled: true };
      fx.grain = { ...fx.grain, enabled: true, amount: 0.15 };
      state = updateClipProps(shape.state, shape.clipId, { effects: fx });
      const text = addElementClip(state, {
        kind: 'text', name: 'عنوان 5.1', sourceIn: 0, sourceOut: 20, atFrame: 0,
        text: 'Ultimate 5.1',
        textStyle: { ...defaultTextStyle(), fontSize: 26, boxWidth: 260, boxHeight: 44, color: '#ffffff' },
        transform: { x: 0, y: -68, scale: 1, rotation: 0 },
      });
      state = updateClipProps(text.state, text.clipId, {
        speedCurve: JSON.parse(JSON.stringify(
          SPEED_CURVE_PRESETS.find((x) => x.id === 'slow-middle')!.curve)),
      });
      store.load(state);
      selectedAssetId = null;
      previewQuality = 1;
      ui.previewQuality.value = '1';
      // Smoothness: 30 preview renders at 320x180 with the full 5.1 stack.
      const frameTimes: number[] = [];
      for (let f = 0; f < 30; f++) {
        const t0 = performance.now();
        setPlayhead(f % 20);
        render({ light: true });
        frameTimes.push(performance.now() - t0);
      }
      frameTimes.sort((a, b) => a - b);
      const medianFrameMs = Math.round(frameTimes[15]! * 10) / 10;
      setPlayhead(12);
      render({ light: true });
      const pixels = compositor.readPixels();
      let contentPixels = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 90) contentPixels++;
      }
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '1';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '12';
      ui.exportAudio.checked = false;
      ui.exportSidecar.value = 'none';
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 90000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }

      return {
        ok: job?.state === 'done' && fontsOk && shapeOk && contentPixels > 200,
        backend: compositor.mode, fontsOk, shapeOk, contentPixels,
        medianFrameMs, frameMsMax: Math.round(frameTimes[29]! * 10) / 10,
        jobState: job?.state ?? 'none', jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },


    async runGolden52(): Promise<Record<string, unknown>> {
      // 5.2 golden: template + transition52 + blur brush + vector +
      // particles + background52 + cinematic letterbox, real MP4 export,
      // preview pixel sampled for main-process export comparison.
      const fontsOk = await ensureFonts();
      const project = makeProject('ذهبي52');
      const sequence = project.sequences[0]!;
      sequence.width = 1280; sequence.height = 720;
      sequence.fps = { num: 10, den: 1 };
      let state: EditorState = { project, session: makeSession(project) };
      for (let i = 0; i < 6; i++) state = addTrack(state, 'video').state;
      const DUR = 60;
      const bgStyle = defaultBackground52('bokeh-field');
      const bg = addElementClip(state, {
        kind: 'background', name: 'خلفية 5.2', sourceIn: 0, sourceOut: DUR, atFrame: 0,
        background: {
          type: 'gradient', color1: bgStyle.colors[0]!, color2: bgStyle.colors[1]!,
          angle: 135, background52: bgStyle,
        },
      });
      state = bg.state;
      // Two solids with a 5.2 transition on the second.
      const solidA = addElementClip(state, {
        kind: 'background', name: 'أحمر', sourceIn: 0, sourceOut: 30, atFrame: 0,
        background: { type: 'solid', color1: '#b91c1c', color2: '#b91c1c', angle: 0 },
        opacity: 0.85,
      });
      state = solidA.state;
      const solidB = addClip(state, {
        trackId: state.project.sequences[0]!.tracks
          .find((t) => t.clips.some((c) => c.id === solidA.clipId))!.id,
        kind: 'background', name: 'أخضر', startFrame: 30, sourceIn: 0, sourceOut: 30,
        background: { type: 'solid', color1: '#15803d', color2: '#15803d', angle: 0 },
        opacity: 0.85,
        transition52: {
          id: 'ink-reveal', durationFrames: 12,
          params: defaultTransitionParams52('ink-reveal'),
        },
        blurBrush: {
          type: 'blur-brush', blurRadiusPx: 28, invert: false,
          strokes: [{
            mode: 'blur', radius: 0.12, strength: 0.95, softness: 0.6,
            points: [{ x: 0.35, y: 0.45 }, { x: 0.55, y: 0.55 }, { x: 0.7, y: 0.45 }],
          }],
        },
      });
      state = solidB.state;
      const vector = addElementClip(state, {
        kind: 'vector', name: 'متجهي', sourceIn: 0, sourceOut: DUR, atFrame: 0,
        vectorShape: defaultVectorShape52(),
        transform: { x: 420, y: -180, scale: 0.55, rotation: 0 },
      });
      state = vector.state;
      const particles = addElementClip(state, {
        kind: 'particles', name: 'جمرات', sourceIn: 0, sourceOut: DUR, atFrame: 0,
        particles52: defaultParticle52('embers'), blendMode: 'screen',
      });
      state = particles.state;
      // Template 5.2 scaled from its 1920 design space to 1280.
      const template = TEMPLATES_52[0]!;
      const applied = applyTemplate(state, toTemplateData52(template), 0);
      state = applied.state;
      state = mutateProject51(state, (draft) => {
        const seq = draft.project.sequences[0]!;
        for (const track of seq.tracks) {
          for (const clip of track.clips) {
            if (!applied.clipIds.includes(clip.id)) continue;
            clip.transform = {
              ...clip.transform,
              x: clip.transform.x * (2 / 3),
              y: clip.transform.y * (2 / 3),
              scale: clip.transform.scale * (2 / 3),
            };
            if (clip.sourceOut > DUR) clip.sourceOut = DUR;
          }
        }
      });
      const cine = normalizeCinematic52(instantiateCinematic52(
        CINEMATIC_PRESETS_52.find((c) => c.letterbox.enabled)?.id
          ?? CINEMATIC_PRESETS_52[0]!.id));
      cine.letterbox.enabled = true;
      if (!state.project.sequences[0]!.tracks.some((t) => t.kind === 'adjustment')) {
        state = addTrack(state, 'adjustment').state;
      }
      const adjTrack = state.project.sequences[0]!.tracks
        .find((t) => t.kind === 'adjustment')!;
      const adj = addClip(state, {
        trackId: adjTrack.id, kind: 'adjustment', name: 'سينمائي 5.2',
        startFrame: 0, sourceIn: 0, sourceOut: DUR,
        cinematic52: cine, gradeOverride: JSON.parse(JSON.stringify(cine.grade)),
      });
      state = adj.state;
      validateProject(JSON.parse(JSON.stringify(state.project)));
      store.load(state);
      selectedAssetId = null;
      previewQuality = 0.5;
      ui.previewQuality.value = '0.5';
      const frameTimes: number[] = [];
      for (let f = 0; f < 30; f++) {
        const t0 = performance.now();
        setPlayhead(f % DUR);
        render({ light: true });
        frameTimes.push(performance.now() - t0);
      }
      frameTimes.sort((a, b) => a - b);
      const medianFrameMs = Math.round(frameTimes[15]! * 10) / 10;
      setPlayhead(36); // inside transition52, letterbox visible
      render({ light: true });
      const pixels = compositor.readPixels();
      const pw = compositor.width; const ph = compositor.height;
      let contentPixels = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 90) contentPixels++;
      }
      const sampleAt = (fx: number, fy: number): number[] => {
        const x = Math.min(pw - 1, Math.floor(pw * fx));
        const y = Math.min(ph - 1, Math.floor(ph * fy));
        const idx = (y * pw + x) * 4;
        return [pixels[idx]!, pixels[idx + 1]!, pixels[idx + 2]!];
      };
      const previewPixel = sampleAt(0.5, 0.5);
      const letterboxPixel = sampleAt(0.5, 0.02);
      toggleExportPanel(true);
      ui.exportFormat.value = 'mp4';
      ui.exportScale.value = '0.5';
      ui.exportRange.value = 'full';
      ui.exportQualityMode.value = 'crf';
      ui.exportCrf.value = '12';
      ui.exportAudio.checked = false;
      ui.exportSidecar.value = 'none';
      updateExportSummary();
      await queueExport();
      const deadline = Date.now() + 120000;
      let job: ExportJobInfo | undefined;
      while (Date.now() < deadline) {
        job = [...exportJobs.values()].at(-1);
        if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      return {
        ok: job?.state === 'done' && fontsOk && contentPixels > 500,
        backend: compositor.mode, fontsOk, contentPixels,
        medianFrameMs, frameMsMax: Math.round(frameTimes[29]! * 10) / 10,
        previewPixel, letterboxPixel,
        templateClips: applied.clipIds.length,
        jobState: job?.state ?? 'none', jobError: job?.error ?? null,
        summary: job?.summary ?? null,
      };
    },

    async runGolden56(assets: MediaAsset[]): Promise<Record<string, unknown>> {
      // 5.6 product test: real multi-track project — videos at three
      // resolutions, three audio tracks, Arabic + English text, transition,
      // effects, keyframes and color grade — exported at 1080p and 4K
      // through the real export path, with a save/restore round-trip.
      const byName = (n: string) => assets.find((a) => a.name === n);
      const v720 = byName('vid720.mp4'); const v360 = byName('vid360.mp4');
      const v1080 = byName('vid1080.mp4');
      const voice = byName('voice56.wav'); const music = byName('music56.wav');
      const bed = byName('bed56.wav');
      if (!v720 || !v360 || !v1080 || !voice || !music || !bed || !yous) {
        return { ok: false, error: 'golden56 fixtures missing' };
      }
      const fontsOk = await ensureFonts();
      const project = makeProject('golden56-1080');
      const sequence = project.sequences[0]!;
      sequence.width = 1920; sequence.height = 1080;
      sequence.fps = { num: 10, den: 1 };
      project.mediaPool.push(...assets);
      let state: EditorState = { project, session: makeSession(project) };
      for (let i = 0; i < 4; i++) state = addTrack(state, 'video').state;
      for (let i = 0; i < 2; i++) state = addTrack(state, 'audio').state;
      const DUR = 20;
      const trackOf = (kind: TrackKind, index = 0) =>
        activeSequence(state).tracks.filter((t) => t.kind === kind)[index]!;
      const addMedia = (trackId: string, name: string, mediaId: string,
        extra: Record<string, unknown> = {}) => {
        const result = addClip(state, {
          trackId, kind: 'media', name, mediaId, startFrame: 0,
          sourceIn: 0, sourceOut: DUR, ...extra,
        } as never);
        state = result.state;
        return result.clipId;
      };
      // Bottom: 720p full frame; above: 360p inset; above: 1080p graded,
      // semi-transparent, with a 5.2 transition and clip effects.
      addMedia(trackOf('video', 3).id, 'vid720', v720.id);
      addMedia(trackOf('video', 2).id, 'vid360', v360.id, {
        transform: { x: -560, y: 300, scale: 0.42, rotation: 0 }, opacity: 0.92,
      });
      const topClip = addMedia(trackOf('video', 1).id, 'vid1080', v1080.id, {
        opacity: 0.55,
        transition52: {
          id: 'ink-reveal', durationFrames: 8,
          params: defaultTransitionParams52('ink-reveal'),
        },
      });
      const grade = defaultColorGrade();
      grade.exposure = 0.2; grade.saturation = 1.25; grade.temperature = 0.15;
      state = setClipGrade(state, topClip, grade);
      const fx = defaultClipEffects();
      fx.glow = { ...fx.glow, enabled: true };
      fx.grain = { ...fx.grain, enabled: true, amount: 0.12 };
      state = updateClipProps(state, topClip, { effects: fx });
      // Arabic + English text, keyframed.
      const textAr = addElementClip(state, {
        kind: 'text', name: 'عنوان عربي', sourceIn: 0, sourceOut: DUR, atFrame: 0,
        text: 'منتج جاهز للاستخدام اليومي',
        textStyle: {
          ...defaultTextStyle(), fontSize: 64, boxWidth: 1100, boxHeight: 110,
          color: '#ffd34d',
        },
        transform: { x: 0, y: -420, scale: 1, rotation: 0 },
      });
      state = setClipKeyframes(textAr.state, textAr.clipId, {
        position: [
          { frame: 0, value: [-260, -420], easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
          { frame: DUR - 1, value: [260, -420], easing: 'linear' },
        ],
        opacity: [
          { frame: 0, value: 0.25, easing: 'linear' },
          { frame: 8, value: 1, easing: 'linear' },
        ],
      });
      const textEn = addElementClip(state, {
        kind: 'text', name: 'English title', sourceIn: 0, sourceOut: DUR, atFrame: 0,
        text: `YOUS-PRO Studio ${APP_VERSION}`,
        textStyle: {
          ...defaultTextStyle(), fontSize: 44, boxWidth: 760, boxHeight: 80,
          color: '#ffffff',
        },
        transform: { x: 0, y: 440, scale: 1, rotation: 0 },
      });
      state = textEn.state;
      // Three audio tracks with roles + ducking.
      const voiceTrack = trackOf('audio', 0);
      addMedia(voiceTrack.id, 'voice', voice.id);
      const musicTrack = trackOf('audio', 1);
      addMedia(musicTrack.id, 'music', music.id);
      const bedTrack = trackOf('audio', 2);
      addMedia(bedTrack.id, 'bed', bed.id);
      state = setTrackAudio(state, voiceTrack.id, { ...defaultTrackAudio(), role: 'voice' });
      state = setTrackAudio(state, musicTrack.id, { ...defaultTrackAudio(), role: 'music', gainDb: -10 });
      state = setTrackAudio(state, bedTrack.id, { ...defaultTrackAudio(), role: 'none', gainDb: -18 });
      state = setDucking(state, {
        enabled: true, amountDb: 10, thresholdDb: -45, attackMs: 10, releaseMs: 100,
      });
      state = setCaptionCues(state, [
        { id: 'g56-cue', startMs: 200, endMs: 1800, text: 'كابشن اختبار المنتج 5.6' },
      ]);
      validateProject(JSON.parse(JSON.stringify(state.project)));
      // Save/restore round-trip: serialize, validate, reload, compare shape.
      const savedJson = JSON.stringify(state.project);
      const restored = validateProject(JSON.parse(savedJson));
      const clipCount = (p: typeof state.project) =>
        p.sequences[0]!.tracks.reduce((n, t) => n + t.clips.length, 0);
      const clipsBefore = clipCount(state.project);
      const clipsAfter = clipCount(restored as typeof state.project);
      store.load({ project: restored as typeof state.project, session: makeSession(restored as typeof state.project) });
      selectedAssetId = null;
      previewQuality = 0.25;
      ui.previewQuality.value = '0.25';
      setPlayhead(10);
      render({ light: true });
      const pixels = compositor.readPixels();
      let contentPixels = 0;
      for (let i = 0; i < pixels.length; i += 16) {
        if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 90) contentPixels++;
      }
      const exportOnce = async (scale: string, timeoutMs: number) => {
        toggleExportPanel(true);
        ui.exportFormat.value = 'mp4';
        ui.exportScale.value = scale;
        ui.exportRange.value = 'full';
        ui.exportQualityMode.value = 'crf';
        ui.exportCrf.value = '18';
        ui.exportAudio.checked = true;
        ui.exportSidecar.value = 'none';
        updateExportSummary();
        const t0 = performance.now();
        await queueExport();
        const deadline = Date.now() + timeoutMs;
        let job: ExportJobInfo | undefined;
        while (Date.now() < deadline) {
          job = [...exportJobs.values()].at(-1);
          if (job && (job.state === 'done' || job.state === 'failed' || job.state === 'canceled')) break;
          await new Promise((r) => setTimeout(r, 250));
        }
        return {
          state: job?.state ?? 'none', error: job?.error ?? null,
          summary: job?.summary ?? null,
          wallSec: Math.round((performance.now() - t0) / 100) / 10,
        };
      };
      const export1080 = await exportOnce('1080p', 300000);
      store.state.project.name = 'golden56-4k';
      const export4k = await exportOnce('4k', 600000);
      return {
        ok: export1080.state === 'done' && export4k.state === 'done'
          && fontsOk && contentPixels > 500 && clipsBefore === clipsAfter && clipsBefore >= 8,
        backend: compositor.mode, fontsOk, contentPixels,
        clipsBefore, clipsAfter,
        tracks: store.state.project.sequences[0]!.tracks.length,
        export1080, export4k,
        projectJson: savedJson,
      };
    },
  };
  (window as unknown as { __yousTest: typeof testApi }).__yousTest = testApi;
}
