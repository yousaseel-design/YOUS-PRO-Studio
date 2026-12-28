// Phase 6 renderer: Ctrl/Cmd+K command palette. Fuzzy Arabic/English search
// over the single command registry (core/commands.ts), full keyboard
// navigation (arrows/Home/End/Enter/Escape), listbox ARIA semantics, and
// real execution through the host. No innerHTML: DOM built with textContent.
//
// 5.5 Premium: recent commands (persisted, shown on empty query), category
// filter chips, live result count, clear button, matched-text highlight,
// PageUp/PageDown jumps, grouped headings on empty query, reduced-motion
// support. Pure helpers (recent list, categories, highlight) are exported
// for Node tests.
import {
  effectiveBinding, formatBinding, searchCommands,
  type CommandDefinition,
} from '../core/commands.js';
import type { KeyBinding } from '../core/preferences.js';
import { el } from './panelContext.js';
import {
  currentReducedMotion55, formatUi54, t54, REDUCED_MOTION_CLASS55,
  type Ui54Locale,
} from './ui54-i18n.js';

export interface CommandPaletteHost {
  definitions(): readonly CommandDefinition[];
  shortcutOverrides(): Readonly<Record<string, KeyBinding | null>>;
  execute(id: string): void;
  /** Current UI locale; defaults to Arabic when the host does not provide one. */
  locale?(): Ui54Locale;
}

// ------------------------------------------------------------ pure helpers
/** localStorage key for recent palette commands (5.5). */
export const PALETTE_RECENT_KEY55 = 'youspro.palette.recent.v55';
export const PALETTE_RECENT_MAX55 = 6;

/** Parse a stored recent-command list; anything malformed becomes []. */
export function parseRecent55(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === 'string')
      .slice(0, PALETTE_RECENT_MAX55);
  } catch {
    return [];
  }
}

/** Move `id` to the front of the recent list, deduped and capped. */
export function pushRecent55(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, PALETTE_RECENT_MAX55);
}

/** Distinct categories in first-appearance order. */
export function paletteCategories55(
  definitions: readonly CommandDefinition[],
): string[] {
  const seen: string[] = [];
  for (const def of definitions) {
    if (!seen.includes(def.categoryAr)) seen.push(def.categoryAr);
  }
  return seen;
}

export interface HighlightPart55 { text: string; match: boolean }

/**
 * Split `text` around the first case-insensitive occurrence of `query`
 * for <mark> highlighting. No query / no match → one unmatched part.
 */
export function highlightParts55(text: string, query: string): HighlightPart55[] {
  const q = query.trim();
  if (!q) return [{ text, match: false }];
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return [{ text, match: false }];
  const parts: HighlightPart55[] = [];
  if (idx > 0) parts.push({ text: text.slice(0, idx), match: false });
  parts.push({ text: text.slice(idx, idx + q.length), match: true });
  if (idx + q.length < text.length) {
    parts.push({ text: text.slice(idx + q.length), match: false });
  }
  return parts;
}

export class CommandPalette {
  private readonly overlay: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private readonly chips: HTMLElement;
  private readonly count: HTMLElement;
  private hits: CommandDefinition[] = [];
  private activeIndex = 0;
  private previouslyFocused: HTMLElement | null = null;
  private category: string | null = null;
  private recent: string[] = [];
  open = false;
  private locale: Ui54Locale = 'ar';

  /** 5.4: switch the palette language live (no restart). Re-renders if open. */
  setLocale(locale: Ui54Locale): void {
    this.locale = locale;
    this.overlay.setAttribute('aria-label', t54(locale, 'palette.title'));
    this.input.placeholder = t54(locale, 'palette.placeholder');
    this.list.setAttribute('aria-label', t54(locale, 'palette.results'));
    const hint = this.overlay.querySelector('.palette-hint');
    if (hint) hint.textContent = t54(locale, 'palette.hint');
    const label = this.overlay.querySelector('.palette-label');
    if (label) label.textContent = t54(locale, 'palette.placeholder');
    const clear = this.overlay.querySelector('.ui55-palette-clear');
    if (clear) {
      clear.textContent = t54(locale, 'palette.clear');
      clear.setAttribute('aria-label', t54(locale, 'palette.clear'));
    }
    this.renderChips();
    if (this.open) this.refresh();
  }

  private t(key: string): string {
    return t54(this.locale, key);
  }

  constructor(private readonly host: CommandPaletteHost) {
    this.locale = host.locale?.() ?? 'ar';
    try {
      this.recent = parseRecent55(
        window.localStorage.getItem(PALETTE_RECENT_KEY55));
    } catch { this.recent = []; }
    this.overlay = el('div', 'palette-overlay ui55-palette-overlay');
    this.overlay.hidden = true;
    const dialog = el('div', 'palette-dialog ui55-palette-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', t54(this.locale, 'palette.title'));
    const label = el('label', 'palette-label', t54(this.locale, 'palette.placeholder'));
    label.htmlFor = 'palette-input';
    const inputRow = el('div', 'ui55-palette-input-row');
    inputRow.style.display = 'flex';
    inputRow.style.gap = '6px';
    inputRow.style.alignItems = 'stretch';
    this.input = el('input', 'palette-input');
    this.input.id = 'palette-input';
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.style.flex = '1';
    this.input.placeholder = t54(this.locale, 'palette.placeholder');
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-expanded', 'true');
    this.input.setAttribute('aria-controls', 'palette-list');
    this.input.setAttribute('aria-autocomplete', 'list');
    const clearBtn = el('button', 'ui55-palette-clear', t54(this.locale, 'palette.clear'));
    clearBtn.type = 'button';
    clearBtn.setAttribute('aria-label', t54(this.locale, 'palette.clear'));
    clearBtn.title = t54(this.locale, 'palette.clear');
    clearBtn.addEventListener('click', () => {
      this.input.value = '';
      this.category = null;
      this.renderChips();
      this.refresh();
      this.input.focus();
    });
    inputRow.append(this.input, clearBtn);
    this.chips = el('div', 'ui55-palette-chips');
    this.chips.setAttribute('role', 'group');
    this.chips.setAttribute('aria-label', t54(this.locale, 'palette.categoryFilter'));
    this.chips.style.display = 'flex';
    this.chips.style.flexWrap = 'wrap';
    this.chips.style.gap = '4px';
    this.list = el('div', 'palette-list');
    this.list.id = 'palette-list';
    this.list.setAttribute('role', 'listbox');
    this.list.setAttribute('aria-label', t54(this.locale, 'palette.results'));
    this.count = el('div', 'ui55-palette-count palette-hint');
    this.count.setAttribute('aria-live', 'polite');
    const hint = el('div', 'palette-hint', t54(this.locale, 'palette.hint'));
    dialog.append(label, inputRow, this.chips, this.list, this.count, hint);
    this.overlay.append(dialog);
    document.body.append(this.overlay);
    this.renderChips();

    this.overlay.addEventListener('pointerdown', (ev) => {
      if (ev.target === this.overlay) this.close();
    });
    this.input.addEventListener('input', () => this.refresh());
    this.input.addEventListener('keydown', (ev) => this.onKeyDown(ev));
  }

  private renderChips(): void {
    this.chips.replaceChildren();
    const mk = (value: string | null, text: string) => {
      const chip = el('button', 'ui55-palette-chip', text);
      chip.type = 'button';
      const active = this.category === value;
      chip.classList.toggle('active', active);
      chip.setAttribute('aria-pressed', String(active));
      chip.addEventListener('click', () => {
        this.category = value;
        this.renderChips();
        this.refresh();
        this.input.focus();
      });
      markCategory57(chip, text);
      this.chips.append(chip);
    };
    mk(null, this.t('palette.allCategories'));
    for (const cat of paletteCategories55(this.host.definitions())) {
      mk(cat, cat);
    }
  }

  toggle(): void {
    if (this.open) this.close();
    else this.show();
  }

  show(): void {
    this.previouslyFocused = document.activeElement as HTMLElement | null;
    this.open = true;
    this.overlay.hidden = false;
    this.overlay.classList.toggle(
      REDUCED_MOTION_CLASS55, currentReducedMotion55());
    this.input.value = '';
    this.category = null;
    this.renderChips();
    this.refresh();
    this.input.focus();
  }

  close(): void {
    this.open = false;
    this.overlay.hidden = true;
    this.previouslyFocused?.focus?.();
  }

  private refresh(): void {
    const query = this.input.value.trim();
    const defs = this.host.definitions();
    let hits: CommandDefinition[];
    if (!query && this.category === null && this.recent.length > 0) {
      // Empty query: recent commands first, then the full registry.
      const byId = new Map(defs.map((d) => [d.id, d]));
      const recentDefs = this.recent
        .map((id) => byId.get(id))
        .filter((d): d is CommandDefinition => Boolean(d));
      const rest = defs.filter((d) => !this.recent.includes(d.id));
      hits = [...recentDefs, ...rest].slice(0, 40);
    } else {
      hits = searchCommands(defs, query, 80).map((hit) => hit.definition);
      if (this.category !== null) {
        hits = hits.filter((d) => d.categoryAr === this.category);
      }
      hits = hits.slice(0, 40);
    }
    this.hits = hits;
    this.activeIndex = 0;
    this.renderList();
  }

  private renderList(): void {
    this.list.replaceChildren();
    this.count.textContent = formatUi54(this.locale, 'palette.count',
      { count: this.hits.length });
    if (this.hits.length === 0) {
      const empty = el('div', 'empty-note ui55-empty', t54(this.locale, 'palette.noResults'));
      empty.setAttribute('role', 'status');
      this.list.append(empty);
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    const query = this.input.value.trim();
    const showRecentHeading = !query && this.category === null
      && this.recent.length > 0;
    const overrides = this.host.shortcutOverrides();
    let lastCategory: string | null = null;
    this.hits.forEach((def, index) => {
      if (showRecentHeading && index === 0) {
        const head = el('div', 'ui55-palette-group', this.t('palette.recent'));
        head.setAttribute('role', 'presentation');
        this.list.append(head);
      } else if (!query && def.categoryAr !== lastCategory
        && !(showRecentHeading && this.recent.includes(def.id))) {
        const head = el('div', 'ui55-palette-group', def.categoryAr);
        markCategory57(head, def.categoryAr);
        head.setAttribute('role', 'presentation');
        this.list.append(head);
      }
      lastCategory = def.categoryAr;
      const row = el('button', 'palette-row ui55-palette-row');
      row.type = 'button';
      row.id = `palette-option-${index}`;
      row.setAttribute('role', 'option');
      const active = index === this.activeIndex;
      row.setAttribute('aria-selected', String(active));
      row.classList.toggle('active', active);
      row.tabIndex = -1;
      // Row title follows the UI locale; the other language stays visible
      // in the meta line so both languages remain searchable.
      const titleText = this.locale === 'ar' ? def.titleAr : def.titleEn;
      const title = el('span', 'palette-title');
      for (const part of highlightParts55(titleText, query)) {
        if (part.match) {
          const mark = el('mark', 'ui55-palette-mark', part.text);
          title.append(mark);
        } else {
          title.append(document.createTextNode(part.text));
        }
      }
      const meta = el('span', 'palette-meta',
        this.locale === 'ar'
          ? `${def.categoryAr} · ${def.titleEn}`
          : `${def.titleAr} · ${def.categoryAr}`);
      const binding = formatBinding(effectiveBinding(def, overrides));
      const shortcut = el('kbd', 'palette-shortcut', binding);
      shortcut.dir = 'ltr';
      row.append(title, meta, shortcut);
      row.addEventListener('pointerenter', () => {
        if (this.activeIndex !== index) {
          this.activeIndex = index;
          this.renderList();
        }
      });
      row.addEventListener('click', () => this.executeAt(index));
      this.list.append(row);
      if (active) row.scrollIntoView({ block: 'nearest' });
    });
    this.input.setAttribute(
      'aria-activedescendant', `palette-option-${this.activeIndex}`,
    );
  }

  private executeAt(index: number): void {
    const def = this.hits[index];
    if (!def) return;
    this.recent = pushRecent55(this.recent, def.id);
    try {
      window.localStorage.setItem(
        PALETTE_RECENT_KEY55, JSON.stringify(this.recent));
    } catch { /* storage unavailable: recents simply do not persist */ }
    this.close();
    this.host.execute(def.id);
  }

  private onKeyDown(ev: KeyboardEvent): void {
    const n = this.hits.length;
    switch (ev.key) {
      case 'ArrowDown':
        ev.preventDefault();
        if (n > 0) {
          this.activeIndex = (this.activeIndex + 1) % n;
          this.renderList();
        }
        break;
      case 'ArrowUp':
        ev.preventDefault();
        if (n > 0) {
          this.activeIndex = (this.activeIndex - 1 + n) % n;
          this.renderList();
        }
        break;
      case 'PageDown':
        ev.preventDefault();
        if (n > 0) {
          this.activeIndex = Math.min(n - 1, this.activeIndex + 10);
          this.renderList();
        }
        break;
      case 'PageUp':
        ev.preventDefault();
        if (n > 0) {
          this.activeIndex = Math.max(0, this.activeIndex - 10);
          this.renderList();
        }
        break;
      case 'Home':
        ev.preventDefault();
        this.activeIndex = 0;
        this.renderList();
        break;
      case 'End':
        ev.preventDefault();
        this.activeIndex = Math.max(0, n - 1);
        this.renderList();
        break;
      case 'Enter':
        ev.preventDefault();
        this.executeAt(this.activeIndex);
        break;
      case 'Escape':
        ev.preventDefault();
        ev.stopPropagation();
        this.close();
        break;
      default:
        break;
    }
  }
}

/** Category words that mean something else elsewhere in the interface. */
function markCategory57(node: HTMLElement, category: string): void {
  if (category === 'عرض') node.dataset.en = 'View';
  if (category === 'تطبيق') node.dataset.en = 'App';
}
