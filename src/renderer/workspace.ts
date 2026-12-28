// Phase 6 renderer: workspace layout application — preset/user workspaces,
// panel visibility/order, draggable + keyboard-adjustable splitters, the
// workspace bar, UI scale / reduce-motion application, and the screen-reader
// announcer. Layout state itself lives in core/preferences.ts values owned
// by main.ts; this module only reflects them into the DOM.
import {
  PANEL_IDS, WORKSPACE_PRESETS, applyUserWorkspace, clonePreferences,
  withLayoutSizes,
  type ColumnPanelId, type PanelId, type Preferences, type WorkspaceSizes,
} from '../core/preferences.js';
import { el } from './panelContext.js';
import { setIconLabel55, type IconName55 } from './ui55-icons.js';

// ------------------------------------------------- 5.4 Lane A: theme
/** Theme lives outside Preferences (core/preferences.ts is not Lane A):
 * persisted in localStorage and applied instantly via data-theme on <html>. */
export type UiTheme54 = 'dark' | 'light';
export const THEME_STORAGE_KEY = 'yous-theme-v1';

export function parseTheme(value: unknown): UiTheme54 {
  return value === 'light' ? 'light' : 'dark';
}

export function loadStoredTheme(
  storage: Pick<Storage, 'getItem'> | null,
): UiTheme54 {
  try { return parseTheme(storage?.getItem(THEME_STORAGE_KEY)); } catch { return 'dark'; }
}

/** Apply instantly (no reload): data-theme drives the Design System. */
export function applyTheme(theme: UiTheme54): void {
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById('btn-theme') as HTMLButtonElement | null;
  if (btn) {
    setIconLabel55(btn, theme === 'light' ? 'sun' : 'moon',
      theme === 'light' ? 'فاتح' : 'داكن');
    btn.setAttribute('aria-pressed', String(theme === 'light'));
    btn.title = theme === 'light'
      ? 'التبديل إلى المظهر الداكن' : 'التبديل إلى المظهر الفاتح';
  }
}

export function toggleTheme(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null, current: UiTheme54,
): UiTheme54 {
  const next: UiTheme54 = current === 'light' ? 'dark' : 'light';
  try { storage?.setItem(THEME_STORAGE_KEY, next); } catch { /* ignore */ }
  applyTheme(next);
  return next;
}

// ------------------------------------------------- 5.4 Lane A: column reorder
/** Pure reorder of the three workspace columns (index-based, clamped). */
export function reorderColumns(
  order: readonly ColumnPanelId[], from: number, to: number,
): ColumnPanelId[] {
  if (from < 0 || from >= order.length || to < 0 || to >= order.length) {
    return [...order];
  }
  const next = [...order];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

function applyColumnOrder(host: WorkspaceHost, order: ColumnPanelId[]): void {
  const next = clonePreferences(host.getPreferences());
  next.layout.order = order;
  next.activeWorkspace = 'custom';
  host.updatePreferences(next, 'أُعيد ترتيب أعمدة مساحة العمل');
}

export interface WorkspaceHost {
  getPreferences(): Preferences;
  /** Replace preferences (applies layout, persists, re-renders chrome). */
  updatePreferences(prefs: Preferences, announce?: string): void;
  executeCommand(id: string): void;
  status(message: string, isError?: boolean): void;
}

const PANEL_ELEMENTS: Record<PanelId, string> = {
  library: 'library-panel',
  preview: 'preview-panel',
  inspector: 'inspector-panel',
  timeline: 'timeline-panel',
  color: 'color-panel',
  audio: 'audio-panel',
  motion: 'motion-panel',
  captions: 'captions-panel',
  export: 'export-panel',
  settings: 'settings-panel',
};

export const PANEL_NAMES_AR: Record<PanelId, string> = {
  library: 'المكتبة',
  preview: 'المعاينة',
  inspector: 'الخصائص',
  timeline: 'التايملاين',
  color: 'لوحة اللون',
  audio: 'خلاط الصوت',
  motion: 'لوحة الحركة',
  captions: 'لوحة الكابشن',
  export: 'لوحة التصدير',
  settings: 'الإعدادات',
};

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing element #${id}`);
  return node;
}

export function panelElement(panel: PanelId): HTMLElement {
  return byId(PANEL_ELEMENTS[panel]);
}

/** Announce an important action to screen readers (polite live region). */
export function announce(message: string): void {
  const region = document.getElementById('sr-announcer');
  if (!region) return;
  region.textContent = '';
  window.setTimeout(() => { region.textContent = message; }, 30);
}

/** UI scale (root font + control padding var) and reduce-motion class. */
export function applyDocumentPreferences(prefs: Preferences): void {
  document.documentElement.style.setProperty('--ui-scale', String(prefs.uiScale));
  document.body.classList.toggle('reduce-motion', prefs.reduceMotion);
}

// ------------------------------------------------------------- splitters
interface SplitterSpec {
  element: HTMLElement;
  /** Panel whose size this splitter controls (null = timeline height). */
  panel: 'library' | 'inspector' | null;
}

let splitters: SplitterSpec[] = [];
let workspaceHost: WorkspaceHost | null = null;

function makeSplitter(
  panel: 'library' | 'inspector' | null, label: string,
): HTMLElement {
  const node = el('div', panel ? 'splitter splitter-v' : 'splitter splitter-h');
  node.tabIndex = 0;
  node.setAttribute('role', 'separator');
  node.setAttribute('aria-orientation', panel ? 'vertical' : 'horizontal');
  node.setAttribute('aria-label', label);
  node.title = `${label} — اسحب أو استخدم الأسهم`;
  const grip = el('span', 'splitter-grip55');
  grip.setAttribute('aria-hidden', 'true');
  node.append(grip);
  return node;
}

function sizeKey(panel: 'library' | 'inspector' | null): keyof WorkspaceSizes {
  return panel === 'library' ? 'libraryWidth'
    : panel === 'inspector' ? 'inspectorWidth' : 'timelineHeight';
}

const SIZE_BOUNDS: Record<keyof WorkspaceSizes, [number, number]> = {
  libraryWidth: [180, 640],
  inspectorWidth: [180, 640],
  timelineHeight: [160, 720],
  drawerHeight: [220, 900],
};

function clampSize(key: keyof WorkspaceSizes, value: number): number {
  const [min, max] = SIZE_BOUNDS[key];
  return Math.min(max, Math.max(min, Math.round(value)));
}

function commitSizes(patch: Partial<WorkspaceSizes>): void {
  if (!workspaceHost) return;
  try {
    workspaceHost.updatePreferences(
      withLayoutSizes(workspaceHost.getPreferences(), patch),
    );
  } catch (e) {
    applyLayout(workspaceHost.getPreferences());
    workspaceHost.status(e instanceof Error ? e.message : String(e), true);
  }
}

function wireSplitter(spec: SplitterSpec): void {
  const { element, panel } = spec;
  element.addEventListener('pointerdown', (ev) => {
    if (!workspaceHost) return;
    ev.preventDefault();
    element.setPointerCapture(ev.pointerId);
    const prefs = workspaceHost.getPreferences();
    const startSize = prefs.layout.sizes[sizeKey(panel)];
    const startX = ev.clientX;
    const startY = ev.clientY;
    // Direction: widening happens when dragging away from the preview.
    let sign = 1;
    if (panel) {
      const panelRect = panelElement(panel).getBoundingClientRect();
      const previewRect = panelElement('preview').getBoundingClientRect();
      sign = (panelRect.left + panelRect.width / 2)
        > (previewRect.left + previewRect.width / 2) ? -1 : 1;
    }
    const onMove = (move: PointerEvent) => {
      const delta = panel
        ? (move.clientX - startX) * sign
        : startY - move.clientY; // drag up = taller timeline
      const next = clampSize(sizeKey(panel), startSize + delta);
      // Live preview only; commit (validate+persist) on release.
      if (panel === 'library') panelElement('library').style.width = `${next}px`;
      else if (panel === 'inspector') panelElement('inspector').style.width = `${next}px`;
      else panelElement('timeline').style.height = `${next}px`;
      element.setAttribute('aria-valuenow', String(next));
      element.setAttribute('aria-valuetext', `${next} بكسل`);
    };
    const onUp = (up: PointerEvent) => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
      const delta = panel
        ? (up.clientX - startX) * sign
        : startY - up.clientY;
      commitSizes({ [sizeKey(panel)]: clampSize(sizeKey(panel), startSize + delta) });
    };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
  });
  element.addEventListener('keydown', (ev) => {
    if (!workspaceHost) return;
    // 5.9: arrows ±10 (Shift = fine ±1), PageUp/PageDown ±50,
    // Home/End jump to the bounds — the timeline splitter in particular
    // must be fully usable without a pointer.
    const step = ev.shiftKey ? 1 : 10;
    let delta = 0;
    let absolute: number | null = null;
    const [min, max] = SIZE_BOUNDS[sizeKey(panel)];
    if (ev.key === 'Home') absolute = min;
    else if (ev.key === 'End') absolute = max;
    else if (ev.key === 'PageUp') delta = panel ? 50 : 50;
    else if (ev.key === 'PageDown') delta = -50;
    else if (panel) {
      if (ev.key === 'ArrowLeft') delta = -step;
      else if (ev.key === 'ArrowRight') delta = step;
    } else {
      if (ev.key === 'ArrowUp') delta = step;
      else if (ev.key === 'ArrowDown') delta = -step;
    }
    if (delta === 0 && absolute === null) return;
    ev.preventDefault();
    const current = workspaceHost.getPreferences().layout.sizes[sizeKey(panel)];
    commitSizes({ [sizeKey(panel)]:
      clampSize(sizeKey(panel), absolute ?? current + delta) });
  });
}

/** Create splitters once; call before the first applyLayout. */
export function initWorkspace(host: WorkspaceHost): void {
  workspaceHost = host;
  const workspace = byId('workspace');
  const librarySplitter = makeSplitter('library', 'تغيير عرض المكتبة');
  const inspectorSplitter = makeSplitter('inspector', 'تغيير عرض الخصائص');
  workspace.append(librarySplitter, inspectorSplitter);
  const timelineSplitter = makeSplitter(null, 'تغيير ارتفاع التايملاين');
  const timeline = panelElement('timeline');
  timeline.parentElement?.insertBefore(timelineSplitter, timeline);
  splitters = [
    { element: librarySplitter, panel: 'library' },
    { element: inspectorSplitter, panel: 'inspector' },
    { element: timelineSplitter, panel: null },
  ];
  for (const spec of splitters) wireSplitter(spec);
}

// ------------------------------------------------------------- layout
/**
 * Reflect a layout into the DOM: visibility, column order/widths (flex row,
 * RTL so the first column is rightmost), splitter placement, timeline and
 * drawer heights. Returns panels that just became visible.
 */
export function applyLayout(prefs: Preferences): PanelId[] {
  const becameVisible: PanelId[] = [];
  for (const panel of PANEL_IDS) {
    const node = panelElement(panel);
    const visible = prefs.layout.panels[panel];
    if (visible && node.hidden) becameVisible.push(panel);
    node.hidden = !visible;
  }
  const { order, sizes } = prefs.layout;
  const visibleColumns = order.filter((id) => prefs.layout.panels[id]);
  order.forEach((id: ColumnPanelId, index) => {
    const node = panelElement(id);
    node.style.order = String(index * 2);
    if (id === 'preview') {
      node.style.flex = '1 1 240px';
      node.style.width = '';
    } else {
      const width = id === 'library' ? sizes.libraryWidth : sizes.inspectorWidth;
      // Without the preview, side panels share the space instead of stranding it.
      node.style.flex = prefs.layout.panels.preview ? `0 1 ${width}px` : '1 1 0';
      node.style.width = `${width}px`;
    }
  });
  for (const spec of splitters) {
    if (spec.panel === null) {
      spec.element.hidden = !prefs.layout.panels.timeline;
      spec.element.setAttribute('aria-valuenow', String(sizes.timelineHeight));
      spec.element.setAttribute('aria-valuemin', '160');
      spec.element.setAttribute('aria-valuemax', '720');
      spec.element.setAttribute('aria-valuetext', `${sizes.timelineHeight} بكسل`);
      continue;
    }
    const panel = spec.panel;
    const adjacent = visibleColumns.includes(panel)
      && visibleColumns.includes('preview')
      && Math.abs(visibleColumns.indexOf(panel)
        - visibleColumns.indexOf('preview')) === 1;
    spec.element.hidden = !adjacent;
    const between = Math.min(order.indexOf(panel), order.indexOf('preview'));
    spec.element.style.order = String(between * 2 + 1);
    spec.element.setAttribute('aria-valuenow',
      String(panel === 'library' ? sizes.libraryWidth : sizes.inspectorWidth));
    spec.element.setAttribute('aria-valuemin', '180');
    spec.element.setAttribute('aria-valuemax', '640');
  }
  panelElement('timeline').style.height = `${sizes.timelineHeight}px`;
  for (const drawer of ['color', 'audio', 'motion', 'captions', 'export', 'settings'] as PanelId[]) {
    panelElement(drawer).style.maxHeight = `min(${sizes.drawerHeight}px, 52vh)`;
  }
  // Top-bar toggle buttons reflect drawer state.
  const toggleButtons: [PanelId, string][] = [
    ['color', 'btn-color-open'], ['audio', 'btn-audio-open'],
    ['motion', 'btn-motion-open'], ['captions', 'btn-captions-open'],
    ['settings', 'btn-settings-open'], ['export', 'btn-export-open'],
  ];
  for (const [panel, id] of toggleButtons) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.classList.toggle('active', prefs.layout.panels[panel]);
      btn.setAttribute('aria-pressed', String(prefs.layout.panels[panel]));
    }
  }
  return becameVisible;
}

// ------------------------------------------------------------- workspace bar
/** Preset/user workspace switcher + panel toggles (all real commands). */
export function renderWorkspaceBar(host: WorkspaceHost): void {
  const bar = document.getElementById('workspace-bar');
  if (!bar) return;
  const prefs = host.getPreferences();
  bar.replaceChildren();
  bar.append(el('span', 'workspace-bar-label ws55-label', 'مساحات العمل'));
  const group = el('div', 'workspace-group');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'مساحات العمل الجاهزة');
  const presetIcons: Record<string, IconName55> = {
    editing: 'timeline', color: 'palette', audio: 'volume',
    motion: 'wand', captions: 'captions',
  };
  for (const preset of WORKSPACE_PRESETS) {
    const btn = el('button', 'ws55-chip');
    setIconLabel55(btn, presetIcons[preset.id] ?? 'layout', preset.nameAr, 14);
    btn.type = 'button';
    const active = prefs.activeWorkspace === preset.id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    btn.title = `مساحة ${preset.nameAr} (${preset.nameEn})`;
    btn.addEventListener('click', () => host.executeCommand(`workspace.${preset.id}`));
    group.append(btn);
  }
  bar.append(group);
  if (prefs.userWorkspaces.length > 0) {
    const userGroup = el('div', 'workspace-group');
    userGroup.setAttribute('role', 'group');
    userGroup.setAttribute('aria-label', 'مساحات المستخدم');
    for (const ws of prefs.userWorkspaces) {
      const btn = el('button', 'ws55-chip');
      setIconLabel55(btn, 'layout', ws.name, 14);
      btn.type = 'button';
      const active = prefs.activeWorkspace === `user:${ws.name}`;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.title = `مساحة المستخدم «${ws.name}»`;
      btn.addEventListener('click', () => {
        // Applied through preferences directly (no per-name command id).
        try {
          host.updatePreferences(
            applyUserWorkspace(host.getPreferences(), ws.name),
            `مساحة «${ws.name}»`,
          );
        } catch (e) {
          host.status(e instanceof Error ? e.message : String(e), true);
        }
      });
      userGroup.append(btn);
    }
    bar.append(userGroup);
  }
  if (prefs.activeWorkspace === 'custom') {
    bar.append(el('span', 'badge', 'تخطيط مخصص'));
  }
  const toggles = el('div', 'workspace-group workspace-toggles');
  toggles.setAttribute('role', 'group');
  toggles.setAttribute('aria-label', 'إظهار وإخفاء اللوحات');
  const toggleDefs: [PanelId, string][] = [
    ['library', 'panel.toggleLibrary'],
    ['inspector', 'panel.toggleInspector'],
    ['timeline', 'panel.toggleTimeline'],
  ];
  for (const [panel, commandId] of toggleDefs) {
    const btn = el('button', 'ws55-chip ws55-toggle');
    btn.type = 'button';
    const visible = prefs.layout.panels[panel];
    setIconLabel55(btn, visible ? 'eye' : 'eyeOff', PANEL_NAMES_AR[panel], 14);
    btn.classList.toggle('active', visible);
    btn.setAttribute('aria-pressed', String(visible));
    btn.title = `${visible ? 'إخفاء' : 'إظهار'} ${PANEL_NAMES_AR[panel]}`;
    btn.addEventListener('click', () => host.executeCommand(commandId));
    toggles.append(btn);
  }
  bar.append(toggles);
  // 5.4 Lane A: column reorder (drag or arrow keys) + layout reset.
  const orderGroup = el('div', 'workspace-group workspace-order');
  orderGroup.setAttribute('role', 'group');
  orderGroup.setAttribute('aria-label', 'ترتيب أعمدة مساحة العمل');
  orderGroup.append(el('span', 'workspace-bar-label ws55-label', 'ترتيب الأعمدة'));
  const columnNames: Record<ColumnPanelId, string> = {
    library: 'المكتبة', preview: 'المعاينة', inspector: 'الخصائص',
  };
  prefs.layout.order.forEach((col, index) => {
    const chip = el('button', 'workspace-order-chip', columnNames[col]);
    chip.type = 'button';
    chip.draggable = true;
    chip.setAttribute('aria-label',
      `عمود ${columnNames[col]} — اسحب لإعادة الترتيب أو استخدم الأسهم`);
    chip.title = 'اسحب لإعادة ترتيب الأعمدة، أو ركّز هنا واستخدم الأسهم يمين/يسار';
    chip.addEventListener('dragstart', (ev) => {
      ev.dataTransfer?.setData('application/x-yous-column', String(index));
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
    });
    chip.addEventListener('dragover', (ev) => {
      if (ev.dataTransfer?.types.includes('application/x-yous-column')) {
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      }
    });
    chip.addEventListener('drop', (ev) => {
      const from = Number(ev.dataTransfer?.getData('application/x-yous-column'));
      if (!Number.isInteger(from) || from === index) return;
      ev.preventDefault();
      applyColumnOrder(host, reorderColumns(host.getPreferences().layout.order, from, index));
    });
    chip.addEventListener('keydown', (ev) => {
      let to = -1;
      if (ev.key === 'ArrowLeft') to = index + 1;
      else if (ev.key === 'ArrowRight') to = index - 1;
      if (to < 0 || to >= prefs.layout.order.length) return;
      ev.preventDefault();
      applyColumnOrder(host, reorderColumns(host.getPreferences().layout.order, index, to));
      const nextChip = bar.querySelectorAll<HTMLButtonElement>('.workspace-order-chip')[to];
      nextChip?.focus();
    });
    orderGroup.append(chip);
  });
  bar.append(orderGroup);
  const resetBtn = el('button', 'ws55-chip ws55-reset');
  setIconLabel55(resetBtn, 'history', 'إعادة التخطيط الافتراضي', 14);
  resetBtn.type = 'button';
  resetBtn.title = 'إعادة ضبط التخطيط إلى مساحة المونتاج الافتراضية';
  resetBtn.setAttribute('aria-label', 'إعادة ضبط التخطيط الافتراضي');
  resetBtn.addEventListener('click', () => host.executeCommand('workspace.reset'));
  bar.append(resetBtn);
}
