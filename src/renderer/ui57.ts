// YOUS-PRO Studio 5.7 — shell polish: menus that hold the less-used
// controls. Controls are MOVED, never recreated, so ids, listeners,
// disabled state and tests of behaviour stay exactly as before.

import { setIconLabel55 } from './ui55-icons.js';
import { EN57 } from './ui57-en.js';
import { createTranslator57 } from './ui57-translate.js';

export type Ui57Locale = 'ar' | 'en';

interface Group57 { key: keyof typeof TEXT57; ids: readonly string[] }

export const TEXT57 = {
  workspace: { ar: 'مساحة العمل', en: 'Workspace' },
  workspaceHint: { ar: 'مساحات العمل وإظهار اللوحات وترتيبها', en: 'Workspaces, panel visibility and order' },
  magnetic: { ar: 'التحرير المغناطيسي', en: 'Magnetic editing' },
  tracks: { ar: 'إضافة مسار أو طبقة', en: 'Add track or layer' },
  range: { ar: 'النطاق والعلامات', en: 'Range and markers' },
  clipboard: { ar: 'الحافظة والتحديد', en: 'Clipboard and selection' },
  help: { ar: 'المساعدة', en: 'Help' },
} as const;

/** Timeline tool groups, in display order. 5.9: every tool sits
 * directly in the two-row toolbar (the user asked for smaller tools
 * arranged in two rows, no shortcuts button in this bar); these
 * groups document the grouping and guard that no control is lost. */
export const TIMELINE_MENU57: readonly Group57[] = [
  { key: 'magnetic', ids: ['btn-magnetic52', 'btn-close-gaps52', 'btn-magnetic-insert52'] },
  { key: 'tracks', ids: ['btn-add-track-video', 'btn-add-track-audio', 'btn-add-track-adjustment',
    'btn-add-track-caption', 'btn-add-adjustment', 'btn-add-caption'] },
  { key: 'range', ids: ['btn-set-in', 'btn-set-out', 'btn-clear-inout', 'btn-marker',
    'btn-chapter-marker', 'btn-chapters'] },
  { key: 'clipboard', ids: ['btn-duplicate', 'btn-copy-clips', 'btn-paste-clips', 'btn-select-all',
    'btn-ripple-delete', 'btn-compound'] },
  { key: 'help', ids: ['ui54-tour-btn'] },
];

const wrappers: { button: HTMLButtonElement; panel: HTMLElement }[] = [];
let locale57: Ui57Locale = 'ar';

function closeAll(except?: HTMLElement): void {
  for (const w of wrappers) {
    if (w.panel === except) continue;
    w.panel.classList.remove('open57');
    w.button.setAttribute('aria-expanded', 'false');
  }
}

/** Place a fixed popover under (or above) its button, inside the viewport. */
function place(button: HTMLElement, panel: HTMLElement): void {
  const b = button.getBoundingClientRect();
  panel.style.maxHeight = '';
  const width = panel.offsetWidth;
  const rtl = document.documentElement.dir === 'rtl';
  const wanted = rtl ? b.left : b.right - width;
  panel.style.left = `${Math.max(8, Math.min(wanted, window.innerWidth - width - 8))}px`;
  const below = window.innerHeight - b.bottom - 12;
  const above = b.top - 12;
  const height = panel.scrollHeight;
  if (height <= below || below >= above) {
    panel.style.top = `${b.bottom + 6}px`;
    panel.style.maxHeight = `${below}px`;
  } else {
    const h = Math.min(height, above);
    panel.style.top = `${b.top - h - 6}px`;
    panel.style.maxHeight = `${h}px`;
  }
}

function wire(button: HTMLButtonElement, panel: HTMLElement): void {
  wrappers.push({ button, panel });
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', panel.id);
}

/** Open or close one of the 5.7 popovers (the click handler of its button). */
export function toggleUi57(buttonId: string): void {
  const w = wrappers.find((x) => x.button.id === buttonId);
  if (!w) return;
  const open = !w.panel.classList.contains('open57');
  closeAll();
  if (!open) return;
  w.panel.classList.add('open57');
  w.button.setAttribute('aria-expanded', 'true');
  place(w.button, w.panel);
  w.panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
}

const translatePage57 = createTranslator57(EN57);

export function syncUi57Labels(locale: Ui57Locale): void {
  locale57 = locale;
  const set = (id: string, key: keyof typeof TEXT57, hint: keyof typeof TEXT57): void => {
    const b = document.getElementById(id);
    if (!b) return;
    setIconLabel55(b as HTMLButtonElement, 'chevronDown', TEXT57[key][locale], 14);
    b.title = TEXT57[hint][locale];
  };
  set('btn-workspace57', 'workspace', 'workspaceHint');
  for (const head of document.querySelectorAll<HTMLElement>('[data-group57]')) {
    head.textContent = TEXT57[head.dataset.group57 as keyof typeof TEXT57][locale];
  }
  translatePage57(locale === 'en');
}

/** Simple-mode guide: each step drives a real, already-wired control. */
function initGuide57(): void {
  const click = (id: string) => (document.getElementById(id) as HTMLButtonElement | null)?.click();
  const steps: Record<string, () => void> = {
    import: () => click('btn-import'),
    media: () => document.querySelector<HTMLButtonElement>('.lib-tab[data-lib="media"]')?.click(),
    split: () => click('btn-split'),
    text: () => click('ui56-quick-text'),
    transition: () => click('ui56-quick-transition'),
    export: () => click('btn-export-open'),
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('#guide57 [data-step57]')) {
    b.addEventListener('click', () => steps[b.dataset.step57!]?.());
  }
}

const DRAWER_KEY57 = 'yous-drawer-width57';

/** A drag/arrow handle that sizes the side-docked drawer. */
function initDrawerResize57(): void {
  const handle = document.createElement('div');
  handle.id = 'drawer-resize57';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', 'تغيير عرض اللوحة الجانبية');
  document.body.append(handle);
  let width = 420;
  try { width = Number(localStorage.getItem(DRAWER_KEY57)) || 420; } catch { /* default */ }
  const apply = (w: number): void => {
    width = Math.min(Math.max(320, w), Math.max(320, Math.round(window.innerWidth * 0.5)));
    document.body.style.setProperty('--drawer-w57', `${width}px`);
    handle.setAttribute('aria-valuenow', String(width));
    try { localStorage.setItem(DRAWER_KEY57, String(width)); } catch { /* session only */ }
    window.dispatchEvent(new Event('resize'));
  };
  apply(width);
  // The drawer sits on the inline-end side: left in RTL, right in LTR.
  const widthAt = (x: number): number =>
    (document.documentElement.dir === 'rtl' ? x : window.innerWidth - x) - 8;
  handle.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    handle.setPointerCapture(ev.pointerId);
    handle.onpointermove = (e) => apply(widthAt(e.clientX));
    handle.onpointerup = () => { handle.onpointermove = null; handle.onpointerup = null; };
  });
  handle.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault(); ev.stopPropagation();
    const grow = (ev.key === 'ArrowRight') === (document.documentElement.dir === 'rtl');
    apply(width + (grow ? 20 : -20));
  });
}

/** Typed text takes its direction from its own first letter (Arabic or Latin). */
function initAutoDirection57(): void {
  const fields = 'input:not([type]), input[type="text"], input[type="search"], textarea';
  const apply = (root: Element): void => {
    const list = Array.from(root.querySelectorAll<HTMLElement>(fields));
    if (root.matches(fields)) list.push(root as HTMLElement);
    for (const el of list) if (!el.hasAttribute('dir')) el.dir = 'auto';
  };
  apply(document.body);
  new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach((n) => { if (n instanceof Element) apply(n); });
    }
  }).observe(document.body, { childList: true, subtree: true });
}

export function initUi57(locale: Ui57Locale): void {
  // 5.9 two-row toolbar: secondary tools are icon-only (their full
  // name stays in the tooltip and aria-label) so every tool fits in
  // two compact rows instead of hiding in a menu.
  for (const group of TIMELINE_MENU57) {
    for (const id of group.ids) {
      const node = document.getElementById(id);
      if (!node) continue;
      node.classList.add('icon-only59');
      if (!node.getAttribute('aria-label')) {
        node.setAttribute('aria-label', node.getAttribute('title') || node.textContent?.trim() || id);
      }
    }
  }
  initAutoDirection57();
  initGuide57();
  initDrawerResize57();
  const bar = document.getElementById('workspace-bar');
  const ws = document.getElementById('btn-workspace57') as HTMLButtonElement | null;
  if (bar && ws) wire(ws, bar);

  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (wrappers.some((w) => w.panel.contains(t) || w.button.contains(t))) return;
    closeAll();
  });
  document.addEventListener('keydown', (e) => {
    const openOne = wrappers.find((w) => w.panel.classList.contains('open57'));
    if (!openOne) return;
    if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      closeAll(); openOne.button.focus();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(openOne.panel.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
      .filter((b) => b.offsetParent !== null);
    if (!items.length) return;
    e.preventDefault(); e.stopPropagation();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    items[(at + step + items.length) % items.length]!.focus();
  }, true);
  // Only a real window resize closes popovers (not our own layout events).
  let size57 = `${window.innerWidth}x${window.innerHeight}`;
  window.addEventListener('resize', () => {
    const next = `${window.innerWidth}x${window.innerHeight}`;
    if (next !== size57) { size57 = next; closeAll(); }
  });
  syncUi57Labels(locale);
}
