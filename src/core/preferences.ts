// Phase 6: user preferences — workspaces, panel layout, settings, shortcut
// overrides, and diagnostic-log redaction. Pure module (no DOM, no fs):
// the renderer applies these values, main persists them via settingsStore.
// Validation is strict: unknown fields, out-of-range values, oversized or
// hostile payloads are rejected, never silently repaired (except a missing
// settings file, which main treats as first run).
import { clone } from './model.js';
import {
  DEFAULT_ENGINE_SETTINGS60, validateEngineSettings60,
  type EngineSettings60,
} from './engine60.js';
export type { EngineSettings60 };

export class PreferencesError extends Error {}

export type PanelId =
  | 'library' | 'preview' | 'inspector' | 'timeline'
  | 'color' | 'audio' | 'motion' | 'captions' | 'export' | 'settings';
export type ColumnPanelId = 'library' | 'preview' | 'inspector';

export const PANEL_IDS: readonly PanelId[] = [
  'library', 'preview', 'inspector', 'timeline',
  'color', 'audio', 'motion', 'captions', 'export', 'settings',
];
export const COLUMN_PANEL_IDS: readonly ColumnPanelId[] = ['library', 'preview', 'inspector'];

export interface WorkspaceSizes {
  libraryWidth: number;
  inspectorWidth: number;
  timelineHeight: number;
  drawerHeight: number;
}

export interface WorkspaceLayout {
  panels: Record<PanelId, boolean>;
  /** Visual order of the three columns (RTL: first item is rightmost). */
  order: ColumnPanelId[];
  sizes: WorkspaceSizes;
}

export interface UserWorkspace {
  name: string;
  layout: WorkspaceLayout;
}

/** A remappable key binding. `mod` means Ctrl on Windows/Linux, Cmd on macOS. */
export interface KeyBinding {
  code: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}

/** 5.8: UI state that used to live only in localStorage. Persisted with
 * Preferences through the existing validated IPC (settingsStore in main);
 * missing in older files = defaults, then migrated from localStorage. */
export interface UiState58 {
  theme: 'dark' | 'light';
  locale: 'ar' | 'en';
  density: 'simple' | 'advanced';
  motion: 'on' | 'off';
  bannerDismissed: boolean;
  favorites: string[];
  recentItems: string[];
  paletteRecent: string[];
  inspectorSections: string[];
  libraryView: 'grid' | 'list';
  librarySort: string;
  drawerWidth: number;
  startScreen: boolean;
  onboardingSeen: boolean;
}

export function defaultUiState58(): UiState58 {
  return {
    theme: 'dark', locale: 'ar', density: 'advanced', motion: 'on',
    bannerDismissed: false, favorites: [], recentItems: [],
    paletteRecent: [], inspectorSections: [], libraryView: 'grid',
    librarySort: 'name', drawerWidth: 0, startScreen: true,
    onboardingSeen: false,
  };
}

export interface Preferences {
  version: 1;
  /** Recovery-snapshot interval in seconds; 0 disables autosave snapshots. */
  autosaveIntervalSec: number;
  /** UI text/control scale, 0.8..1.5. */
  uiScale: number;
  reduceMotion: boolean;
  /** Preset id, `user:<name>`, or `custom` after manual layout changes. */
  activeWorkspace: string;
  layout: WorkspaceLayout;
  userWorkspaces: UserWorkspace[];
  /** Per-command shortcut overrides; null unbinds the command. */
  shortcuts: Record<string, KeyBinding | null>;
  /** 5.3 diagnostic log level (missing in 5.2 files = 'info'). */
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** 5.8 UI state (missing in older files = defaults + migration). */
  uiState: UiState58;
  /** 6.0 hybrid engine settings (missing in older files = defaults). */
  engine60: EngineSettings60;
}

export const PREF_LIMITS = {
  maxJsonLength: 256 * 1024,
  autosaveMinSec: 10,
  autosaveMaxSec: 3600,
  uiScaleMin: 0.8,
  uiScaleMax: 1.5,
  libraryWidth: [180, 640] as const,
  inspectorWidth: [180, 640] as const,
  timelineHeight: [160, 720] as const,
  drawerHeight: [220, 900] as const,
  maxUserWorkspaces: 20,
  maxWorkspaceNameLength: 40,
  maxShortcutOverrides: 128,
} as const;

// ------------------------------------------------------------- workspaces
function layout(
  panels: Partial<Record<PanelId, boolean>>,
  order: ColumnPanelId[],
  sizes: WorkspaceSizes,
): WorkspaceLayout {
  const full = {} as Record<PanelId, boolean>;
  for (const id of PANEL_IDS) full[id] = panels[id] ?? false;
  return { panels: full, order: [...order], sizes: { ...sizes } };
}

export interface WorkspacePreset {
  id: string;
  nameAr: string;
  nameEn: string;
  layout: WorkspaceLayout;
}

export const WORKSPACE_PRESETS: readonly WorkspacePreset[] = [
  {
    id: 'editing', nameAr: 'مونتاج', nameEn: 'Editing',
    layout: layout(
      { library: true, preview: true, inspector: true, timeline: true },
      ['library', 'preview', 'inspector'],
      { libraryWidth: 290, inspectorWidth: 300, timelineHeight: 330, drawerHeight: 420 },
    ),
  },
  {
    id: 'color', nameAr: 'لون', nameEn: 'Color',
    layout: layout(
      { preview: true, inspector: true, timeline: true, color: true },
      ['preview', 'inspector', 'library'],
      { libraryWidth: 260, inspectorWidth: 320, timelineHeight: 240, drawerHeight: 460 },
    ),
  },
  {
    id: 'audio', nameAr: 'صوت', nameEn: 'Audio',
    layout: layout(
      { preview: true, inspector: true, timeline: true, audio: true },
      ['preview', 'inspector', 'library'],
      { libraryWidth: 260, inspectorWidth: 300, timelineHeight: 300, drawerHeight: 460 },
    ),
  },
  {
    id: 'motion', nameAr: 'حركة', nameEn: 'Motion',
    layout: layout(
      { library: true, preview: true, inspector: true, timeline: true, motion: true },
      ['inspector', 'preview', 'library'],
      { libraryWidth: 240, inspectorWidth: 320, timelineHeight: 300, drawerHeight: 460 },
    ),
  },
  {
    id: 'captions', nameAr: 'كابشن', nameEn: 'Captions',
    layout: layout(
      { preview: true, inspector: true, timeline: true, captions: true },
      ['preview', 'inspector', 'library'],
      { libraryWidth: 260, inspectorWidth: 300, timelineHeight: 260, drawerHeight: 420 },
    ),
  },
];

export function workspacePreset(id: string): WorkspacePreset | undefined {
  return WORKSPACE_PRESETS.find((p) => p.id === id);
}

export function defaultPreferences(): Preferences {
  return {
    version: 1,
    autosaveIntervalSec: 30,
    uiScale: 1,
    reduceMotion: false,
    activeWorkspace: 'editing',
    layout: clone(workspacePreset('editing')!.layout),
    userWorkspaces: [],
    shortcuts: {},
    logLevel: 'info',
    uiState: defaultUiState58(),
    engine60: { ...DEFAULT_ENGINE_SETTINGS60 },
  };
}

export function clonePreferences(prefs: Preferences): Preferences {
  return clone(prefs);
}

/** Apply a built-in preset; other preferences (shortcuts, scale…) survive. */
export function applyWorkspacePreset(prefs: Preferences, presetId: string): Preferences {
  const preset = workspacePreset(presetId);
  if (!preset) throw new PreferencesError(`مساحة عمل غير معروفة: ${presetId}`);
  const next = clonePreferences(prefs);
  next.activeWorkspace = preset.id;
  next.layout = clone(preset.layout);
  return next;
}

export function applyUserWorkspace(prefs: Preferences, name: string): Preferences {
  const found = prefs.userWorkspaces.find((w) => w.name === name);
  if (!found) throw new PreferencesError(`مساحة مستخدم غير موجودة: ${name}`);
  const next = clonePreferences(prefs);
  next.activeWorkspace = `user:${name}`;
  next.layout = clone(found.layout);
  return next;
}

/** Save the current layout under a user name (replacing a same-named one). */
export function saveUserWorkspace(prefs: Preferences, rawName: string): Preferences {
  const name = validateWorkspaceName(rawName);
  const next = clonePreferences(prefs);
  const existing = next.userWorkspaces.findIndex(
    (w) => w.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  );
  const entry: UserWorkspace = { name, layout: clone(next.layout) };
  if (existing >= 0) next.userWorkspaces[existing] = entry;
  else {
    if (next.userWorkspaces.length >= PREF_LIMITS.maxUserWorkspaces) {
      throw new PreferencesError(
        `الحد الأقصى لمساحات المستخدم ${PREF_LIMITS.maxUserWorkspaces}`,
      );
    }
    next.userWorkspaces.push(entry);
  }
  next.activeWorkspace = `user:${name}`;
  return next;
}

export function deleteUserWorkspace(prefs: Preferences, name: string): Preferences {
  const next = clonePreferences(prefs);
  const before = next.userWorkspaces.length;
  next.userWorkspaces = next.userWorkspaces.filter((w) => w.name !== name);
  if (next.userWorkspaces.length === before) {
    throw new PreferencesError(`مساحة مستخدم غير موجودة: ${name}`);
  }
  if (next.activeWorkspace === `user:${name}`) next.activeWorkspace = 'custom';
  return next;
}

/** Reset only the layout to the default (editing) workspace. */
export function resetWorkspaceLayout(prefs: Preferences): Preferences {
  return applyWorkspacePreset(prefs, 'editing');
}

/** Manual layout edits mark the workspace as custom. */
export function withPanelVisibility(
  prefs: Preferences, panel: PanelId, visible: boolean,
): Preferences {
  const next = clonePreferences(prefs);
  next.layout.panels[panel] = visible;
  if (!COLUMN_PANEL_IDS.some((id) => next.layout.panels[id])) {
    throw new PreferencesError('يجب أن تبقى لوحة عمود واحدة ظاهرة على الأقل');
  }
  next.activeWorkspace = 'custom';
  return next;
}

export function withLayoutSizes(
  prefs: Preferences, sizes: Partial<WorkspaceSizes>,
): Preferences {
  const next = clonePreferences(prefs);
  next.layout.sizes = validateSizes({ ...next.layout.sizes, ...sizes }, 'sizes');
  next.activeWorkspace = 'custom';
  return next;
}

// ------------------------------------------------------------- validation
const BINDING_CODE = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Space|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown|Delete|Backspace|Insert|Equal|Minus|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Backquote)$/;
const COMMAND_ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;
const CONTROL_OR_BIDI = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

export function isValidBindingCode(code: unknown): code is string {
  return typeof code === 'string' && BINDING_CODE.test(code);
}

/** Reserved combos that would break the app/OS and cannot be assigned. */
export function isReservedBinding(binding: KeyBinding): boolean {
  if (binding.code === 'Escape' || binding.code === 'Tab') return true;
  if (binding.mod && (binding.code === 'KeyQ' || binding.code === 'KeyW')) return true;
  return false;
}

export function validateKeyBinding(input: unknown, where = 'binding'): KeyBinding {
  const obj = asRecord(input, where);
  exactKeys(obj, ['code', 'mod', 'shift', 'alt'], where);
  if (!isValidBindingCode(obj.code)) {
    throw new PreferencesError(`${where}.code غير صالح`);
  }
  for (const key of ['mod', 'shift', 'alt'] as const) {
    if (typeof obj[key] !== 'boolean') {
      throw new PreferencesError(`${where}.${key} يجب أن يكون منطقياً`);
    }
  }
  const binding: KeyBinding = {
    code: obj.code, mod: obj.mod as boolean,
    shift: obj.shift as boolean, alt: obj.alt as boolean,
  };
  if (isReservedBinding(binding)) {
    throw new PreferencesError(`${where} اختصار محجوز لا يمكن تعيينه`);
  }
  return binding;
}

export function validateWorkspaceName(raw: unknown): string {
  if (typeof raw !== 'string') throw new PreferencesError('اسم مساحة العمل يجب أن يكون نصاً');
  const name = raw.trim();
  if (name.length === 0 || name.length > PREF_LIMITS.maxWorkspaceNameLength) {
    throw new PreferencesError(
      `اسم مساحة العمل بين 1 و${PREF_LIMITS.maxWorkspaceNameLength} حرفاً`,
    );
  }
  if (CONTROL_OR_BIDI.test(name)) {
    throw new PreferencesError('اسم مساحة العمل يحتوي أحرف تحكم غير مسموحة');
  }
  return name;
}

function asRecord(input: unknown, where: string): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new PreferencesError(`${where} يجب أن يكون كائناً`);
  }
  return input as Record<string, unknown>;
}

function exactKeys(
  obj: Record<string, unknown>, allowed: readonly string[], where: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new PreferencesError(`${where}: حقل مجهول «${key}»`);
    }
  }
  for (const key of allowed) {
    if (!(key in obj)) throw new PreferencesError(`${where}: حقل مفقود «${key}»`);
  }
}

function intInRange(
  value: unknown, min: number, max: number, where: string,
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new PreferencesError(`${where} يجب أن يكون عدداً صحيحاً بين ${min} و${max}`);
  }
  return value;
}

function validateSizes(input: unknown, where: string): WorkspaceSizes {
  const obj = asRecord(input, where);
  exactKeys(obj, ['libraryWidth', 'inspectorWidth', 'timelineHeight', 'drawerHeight'], where);
  return {
    libraryWidth: intInRange(obj.libraryWidth, ...PREF_LIMITS.libraryWidth, `${where}.libraryWidth`),
    inspectorWidth: intInRange(obj.inspectorWidth, ...PREF_LIMITS.inspectorWidth, `${where}.inspectorWidth`),
    timelineHeight: intInRange(obj.timelineHeight, ...PREF_LIMITS.timelineHeight, `${where}.timelineHeight`),
    drawerHeight: intInRange(obj.drawerHeight, ...PREF_LIMITS.drawerHeight, `${where}.drawerHeight`),
  };
}

function validateLayout(input: unknown, where: string): WorkspaceLayout {
  const obj = asRecord(input, where);
  exactKeys(obj, ['panels', 'order', 'sizes'], where);
  const panelsObj = asRecord(obj.panels, `${where}.panels`);
  exactKeys(panelsObj, PANEL_IDS, `${where}.panels`);
  const panels = {} as Record<PanelId, boolean>;
  for (const id of PANEL_IDS) {
    if (typeof panelsObj[id] !== 'boolean') {
      throw new PreferencesError(`${where}.panels.${id} يجب أن يكون منطقياً`);
    }
    panels[id] = panelsObj[id] as boolean;
  }
  if (!COLUMN_PANEL_IDS.some((id) => panels[id])) {
    throw new PreferencesError(`${where}.panels: لوحة عمود واحدة ظاهرة على الأقل`);
  }
  if (!Array.isArray(obj.order) || obj.order.length !== COLUMN_PANEL_IDS.length) {
    throw new PreferencesError(`${where}.order يجب أن يضم اللوحات الثلاث`);
  }
  const order: ColumnPanelId[] = [];
  for (const entry of obj.order) {
    if (!COLUMN_PANEL_IDS.includes(entry as ColumnPanelId) || order.includes(entry as ColumnPanelId)) {
      throw new PreferencesError(`${where}.order يحتوي قيمة غير صالحة أو مكررة`);
    }
    order.push(entry as ColumnPanelId);
  }
  return { panels, order, sizes: validateSizes(obj.sizes, `${where}.sizes`) };
}

export interface ValidatePreferencesOptions {
  /** When given, shortcut overrides for unknown commands are rejected. */
  knownCommandIds?: ReadonlySet<string>;
  /** When given, effective-shortcut conflicts are rejected. */
  defaultBindings?: ReadonlyMap<string, KeyBinding | null>;
}

function bindingKey(b: KeyBinding): string {
  return `${b.mod ? 'M' : ''}${b.shift ? 'S' : ''}${b.alt ? 'A' : ''}:${b.code}`;
}

export function validatePreferences(
  input: unknown, opts: ValidatePreferencesOptions = {},
): Preferences {
  const obj = asRecord(input, 'preferences');
  exactKeys(obj, [
    'version', 'autosaveIntervalSec', 'uiScale', 'reduceMotion',
    'activeWorkspace', 'layout', 'userWorkspaces', 'shortcuts',
    ...('logLevel' in obj ? ['logLevel'] : []),
    ...('uiState' in obj ? ['uiState'] : []),
    ...('engine60' in obj ? ['engine60'] : []),
  ], 'preferences');
  const uiState = validateUiState58(obj.uiState);
  const engineResult = validateEngineSettings60(obj.engine60 ?? {});
  if (!engineResult.ok) {
    throw new PreferencesError(`preferences.engine60 غير صالح: ${engineResult.errors.join(',')}`);
  }
  const engine60 = engineResult.settings;
  const logLevel = obj.logLevel ?? 'info';
  if (!['debug', 'info', 'warn', 'error'].includes(logLevel as string)) {
    throw new PreferencesError('preferences.logLevel غير صالح');
  }
  if (obj.version !== 1) throw new PreferencesError('preferences.version غير مدعوم');
  const autosave = obj.autosaveIntervalSec;
  if (autosave !== 0) {
    intInRange(autosave, PREF_LIMITS.autosaveMinSec, PREF_LIMITS.autosaveMaxSec,
      'preferences.autosaveIntervalSec');
  }
  if (typeof obj.uiScale !== 'number' || !Number.isFinite(obj.uiScale)
    || obj.uiScale < PREF_LIMITS.uiScaleMin || obj.uiScale > PREF_LIMITS.uiScaleMax) {
    throw new PreferencesError(
      `preferences.uiScale بين ${PREF_LIMITS.uiScaleMin} و${PREF_LIMITS.uiScaleMax}`,
    );
  }
  if (typeof obj.reduceMotion !== 'boolean') {
    throw new PreferencesError('preferences.reduceMotion يجب أن يكون منطقياً');
  }
  if (typeof obj.activeWorkspace !== 'string' || obj.activeWorkspace.length > 64
    || CONTROL_OR_BIDI.test(obj.activeWorkspace)) {
    throw new PreferencesError('preferences.activeWorkspace غير صالح');
  }
  const layoutValue = validateLayout(obj.layout, 'preferences.layout');

  if (!Array.isArray(obj.userWorkspaces)
    || obj.userWorkspaces.length > PREF_LIMITS.maxUserWorkspaces) {
    throw new PreferencesError('preferences.userWorkspaces قائمة كبيرة أو غير صالحة');
  }
  const userWorkspaces: UserWorkspace[] = [];
  const seenNames = new Set<string>();
  obj.userWorkspaces.forEach((entry, i) => {
    const where = `preferences.userWorkspaces[${i}]`;
    const rec = asRecord(entry, where);
    exactKeys(rec, ['name', 'layout'], where);
    const name = validateWorkspaceName(rec.name);
    const folded = name.toLocaleLowerCase();
    if (seenNames.has(folded)) {
      throw new PreferencesError(`اسم مساحة مستخدم مكرر: ${name}`);
    }
    seenNames.add(folded);
    userWorkspaces.push({ name, layout: validateLayout(rec.layout, `${where}.layout`) });
  });

  const active = obj.activeWorkspace;
  const activeOk = active === 'custom' || workspacePreset(active) !== undefined
    || (active.startsWith('user:')
      && userWorkspaces.some((w) => w.name === active.slice('user:'.length)));
  if (!activeOk) throw new PreferencesError('preferences.activeWorkspace يشير لمساحة غير موجودة');

  const shortcutsObj = asRecord(obj.shortcuts, 'preferences.shortcuts');
  const shortcutKeys = Object.keys(shortcutsObj);
  if (shortcutKeys.length > PREF_LIMITS.maxShortcutOverrides) {
    throw new PreferencesError('preferences.shortcuts تجاوز الحد الأقصى');
  }
  const shortcuts: Record<string, KeyBinding | null> = {};
  for (const key of shortcutKeys) {
    if (!COMMAND_ID.test(key)
      || key.split('.').some((seg) => ['__proto__', 'constructor', 'prototype'].includes(seg))) {
      throw new PreferencesError(`preferences.shortcuts: معرّف أمر غير صالح «${key}»`);
    }
    if (opts.knownCommandIds && !opts.knownCommandIds.has(key)) {
      throw new PreferencesError(`preferences.shortcuts: أمر مجهول «${key}»`);
    }
    const value = shortcutsObj[key];
    shortcuts[key] = value === null
      ? null
      : validateKeyBinding(value, `preferences.shortcuts.${key}`);
  }
  if (opts.defaultBindings) {
    const used = new Map<string, string>();
    for (const [id, fallback] of opts.defaultBindings) {
      const effective = id in shortcuts ? shortcuts[id]! : fallback;
      if (!effective) continue;
      const key = bindingKey(effective);
      const other = used.get(key);
      if (other) {
        throw new PreferencesError(`تعارض اختصارات بين «${other}» و«${id}»`);
      }
      used.set(key, id);
    }
  }

  return {
    version: 1,
    autosaveIntervalSec: autosave as number,
    uiScale: obj.uiScale,
    reduceMotion: obj.reduceMotion,
    logLevel: logLevel as Preferences['logLevel'],
    activeWorkspace: active,
    layout: layoutValue,
    userWorkspaces,
    shortcuts,
    uiState,
    engine60,
  };
}

const UI_ID58 = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
function uiIdList58(value: unknown, max: number, where: string): string[] {
  if (!Array.isArray(value) || value.length > max) {
    throw new PreferencesError(`${where} قائمة كبيرة أو غير صالحة`);
  }
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !UI_ID58.test(entry)) {
      throw new PreferencesError(`${where} يحتوي معرّفاً غير صالح`);
    }
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}

export function validateUiState58(input: unknown): UiState58 {
  if (input === undefined) return defaultUiState58();
  const obj = asRecord(input, 'preferences.uiState');
  exactKeys(obj, [
    'theme', 'locale', 'density', 'motion', 'bannerDismissed', 'favorites',
    'recentItems', 'paletteRecent', 'inspectorSections', 'libraryView',
    'librarySort', 'drawerWidth', 'startScreen', 'onboardingSeen',
  ], 'preferences.uiState');
  const oneOf = <T extends string>(v: unknown, allowed: readonly T[], where: string): T => {
    if (!allowed.includes(v as T)) throw new PreferencesError(`${where} غير صالح`);
    return v as T;
  };
  const bool = (v: unknown, where: string): boolean => {
    if (typeof v !== 'boolean') throw new PreferencesError(`${where} يجب أن يكون منطقياً`);
    return v;
  };
  if (typeof obj.librarySort !== 'string' || obj.librarySort.length > 32
    || CONTROL_OR_BIDI.test(obj.librarySort)) {
    throw new PreferencesError('preferences.uiState.librarySort غير صالح');
  }
  return {
    theme: oneOf(obj.theme, ['dark', 'light'] as const, 'preferences.uiState.theme'),
    locale: oneOf(obj.locale, ['ar', 'en'] as const, 'preferences.uiState.locale'),
    density: oneOf(obj.density, ['simple', 'advanced'] as const, 'preferences.uiState.density'),
    motion: oneOf(obj.motion, ['on', 'off'] as const, 'preferences.uiState.motion'),
    bannerDismissed: bool(obj.bannerDismissed, 'preferences.uiState.bannerDismissed'),
    favorites: uiIdList58(obj.favorites, 600, 'preferences.uiState.favorites'),
    recentItems: uiIdList58(obj.recentItems, 100, 'preferences.uiState.recentItems'),
    paletteRecent: uiIdList58(obj.paletteRecent, 50, 'preferences.uiState.paletteRecent'),
    inspectorSections: uiIdList58(obj.inspectorSections, 32, 'preferences.uiState.inspectorSections'),
    libraryView: oneOf(obj.libraryView, ['grid', 'list'] as const, 'preferences.uiState.libraryView'),
    librarySort: obj.librarySort,
    drawerWidth: obj.drawerWidth === 0 ? 0
      : intInRange(obj.drawerWidth, 320, 960, 'preferences.uiState.drawerWidth'),
    startScreen: bool(obj.startScreen, 'preferences.uiState.startScreen'),
    onboardingSeen: bool(obj.onboardingSeen, 'preferences.uiState.onboardingSeen'),
  };
}

export function parsePreferencesJson(
  text: string, opts: ValidatePreferencesOptions = {},
): Preferences {
  if (typeof text !== 'string' || text.length > PREF_LIMITS.maxJsonLength) {
    throw new PreferencesError('ملف الإعدادات أكبر من الحد المسموح');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PreferencesError('ملف الإعدادات ليس JSON صالحاً');
  }
  return validatePreferences(parsed, opts);
}

export function serializePreferences(prefs: Preferences): string {
  return `${JSON.stringify(validatePreferences(prefs), null, 2)}\n`;
}

// ------------------------------------------------------------- diagnostics
/**
 * Redact private paths and secrets from diagnostic text. Full home paths,
 * emails, bearer tokens, key=value secrets, JWTs and long hex blobs are
 * replaced; versions and plain messages survive.
 */
export function redactDiagnosticText(text: string): string {
  let out = String(text);
  out = out.replace(
    /\b(authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd)\b(\s*[:=]\s*)\S+/gi,
    '$1$2<redacted>',
  );
  out = out.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>');
  out = out.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '<redacted-jwt>');
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
  // Windows paths (C:\Users\name\...) and UNC shares.
  out = out.replace(/[A-Za-z]:\\[^\s"'<>|]+/g, '<path>');
  out = out.replace(/\\\\[^\s"'<>|]+/g, '<path>');
  // POSIX absolute paths under well-known roots, and ~/... home-relative.
  out = out.replace(
    /\/(?:home|Users|root|var|tmp|etc|opt|usr|mnt|media|private|Volumes)\/[^\s"'<>|]*/g,
    '<path>',
  );
  out = out.replace(/~\/[^\s"'<>|]*/g, '<path>');
  out = out.replace(/\b[0-9a-fA-F]{40,}\b/g, '<redacted-hex>');
  return out;
}

export interface DiagnosticReportInput {
  generatedAt: string;
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  ffmpeg: { available: boolean; version: string | null; source: string };
  ffprobe: { available: boolean; version: string | null; source: string };
  updateState: string;
  cache: {
    proxyBytes: number; proxyFiles: number;
    analysisBytes: number; analysisFiles: number;
  };
  logLines: readonly string[];
}

/** Build a shareable diagnostic log; every line passes through redaction. */
export function buildDiagnosticReport(input: DiagnosticReportInput): string {
  const tool = (t: DiagnosticReportInput['ffmpeg']) => (t.available
    ? `متاح — ${t.version ?? 'إصدار غير معروف'} (المصدر: ${t.source})`
    : `غير متاح (المصدر: ${t.source})`);
  const lines = [
    'YOUS-PRO Studio — سجل تشخيص منقّح',
    `أُنشئ: ${input.generatedAt}`,
    `إصدار التطبيق: ${input.appVersion}`,
    `النظام: ${input.platform} / ${input.arch}`,
    `Electron: ${input.electronVersion} · Chrome: ${input.chromeVersion} · Node: ${input.nodeVersion}`,
    `ffmpeg: ${tool(input.ffmpeg)}`,
    `ffprobe: ${tool(input.ffprobe)}`,
    `حالة التحديث: ${input.updateState}`,
    `كاش البروكسي: ${input.cache.proxyFiles} ملف، ${input.cache.proxyBytes} بايت`,
    `كاش التحليل: ${input.cache.analysisFiles} ملف، ${input.cache.analysisBytes} بايت`,
    '',
    'أحدث رسائل الواجهة:',
    ...(input.logLines.length > 0 ? input.logLines.slice(-200) : ['(لا رسائل)']),
    '',
  ];
  return redactDiagnosticText(lines.join('\n'));
}
