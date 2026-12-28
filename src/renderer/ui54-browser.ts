// YOUS-PRO Studio 5.5 (path B): premium Visual Browser (evolved from 5.4).
// One browsable, searchable library for every 5.3 item — clip effects,
// transitions (24 × 5.1 + 20 × 5.2 = 44), templates (120), cinematic
// presets (16), backgrounds (12 × 5.1 + 16 × 5.2), particles (16),
// motion/VFX elements, the 137 Word_Shapes_2 stickers, animated text
// (22), emoji and social symbols. No stored preview images: every card
// preview is a small canvas drawn live from the item's own data — the
// same evaluators/geometry the scene uses (evaluateTransition52,
// generateParticles52, backgroundGeometry52, …) — and cached only in a
// bounded in-memory LRU. Cards are lazy (IntersectionObserver when
// available), draggable (real apply on drop), favouritable (persisted
// through the injected favorites adapter, default localStorage), and
// preview-before-apply: hovering/clicking a card previews it without
// committing; only «تطبيق» (or a drag) commits it.
import {
  BACKGROUND_CATALOG, EMOJI_CATALOG, MOTION_CATALOG, SOCIAL_SYMBOLS,
  VFX_CATALOG, backgroundGeometry, defaultBackgroundStyle51,
  defaultMotionStyle, defaultVfxStyle, generateVfxElements, motionGeometry,
  seededRandom, socialSymbolGeometry,
  type BackgroundDrawOp, type SocialSymbolId, type VfxElement,
} from '../core/content51.js';
import { uiStateList58 } from './ui58-state.js';
import {
  BACKGROUNDS_52, CINEMATIC_PRESETS_52, PARTICLES_52, TEMPLATES_52,
  TRANSITIONS_52, backgroundGeometry52, cinematicById52, defaultBackground52,
  defaultParticle52, defaultTransitionParams52, evaluateTransition52,
  generateParticles52, letterboxGeometry52, normalizeCinematic52,
  templateById52, transitionById52,
} from '../core/content52.js';
import {
  ANIMATION_CATALOG, TRANSITION_CATALOG, evaluateAnimation,
  evaluateTransition,
} from '../core/effects.js';
import { applyGradePixel } from '../core/color.js';
import { defaultClipEffects } from '../core/fx51.js';
import { SHAPES_CATALOG, shapeById } from '../core/shapesCatalog.js';
import { el } from './panelContext.js';
import { arabicCollator56, normalizeArabicSearch56 } from './ui54-library.js';

export { normalizeArabicSearch56 };

/**
 * Shape sticker image loader, injected by the host (Features52 builds it
 * from the catalog entry's asset path — no import.meta, so this module
 * stays importable from the Node test build). Without a loader, shape
 * cards draw an outline + label instead of a fake picture.
 */
export type ShapeImageLoader = (catalogId: string) => HTMLImageElement | null;
let shapeImageLoader: ShapeImageLoader | null = null;
export function setShapeImageLoader(fn: ShapeImageLoader | null): void {
  shapeImageLoader = fn;
}
export function shapeStickerImage(catalogId: string): HTMLImageElement | null {
  return shapeImageLoader?.(catalogId) ?? null;
}

export type BrowserCategory =
  | 'effect' | 'transition' | 'template' | 'cinematic' | 'background'
  | 'particle' | 'motion' | 'vfx' | 'shape' | 'text' | 'emoji' | 'social';

export const BROWSER_CATEGORIES: readonly { id: BrowserCategory; nameAr: string }[] = [
  { id: 'effect', nameAr: 'مؤثرات مقطع' },
  { id: 'transition', nameAr: 'انتقالات' },
  { id: 'template', nameAr: 'قوالب' },
  { id: 'cinematic', nameAr: 'سينمائي' },
  { id: 'background', nameAr: 'خلفيات' },
  { id: 'particle', nameAr: 'جسيمات وإضاءة' },
  { id: 'motion', nameAr: 'عناصر موشن' },
  { id: 'vfx', nameAr: 'مؤثرات VFX' },
  { id: 'shape', nameAr: 'ملصقات وأشكال' },
  { id: 'text', nameAr: 'نصوص متحركة' },
  { id: 'emoji', nameAr: 'إيموجي' },
  { id: 'social', nameAr: 'رموز اجتماعية' },
];

export interface BrowserItem {
  id: string;
  category: BrowserCategory;
  title: string;
  desc: string;
  keywords: string;
  /** Opaque apply payload, interpreted by the host (Features52). */
  payload: { kind: string; ref: string; data?: Record<string, unknown> };
}

const item = (
  id: string, category: BrowserCategory, title: string, desc: string,
  keywords: string, payload: BrowserItem['payload'],
): BrowserItem => ({ id, category, title, desc, keywords, payload });

/** The full unified catalog, built from the 5.3 catalogs — nothing invented. */
export function buildBrowserCatalog(): BrowserItem[] {
  const out: BrowserItem[] = [];
  const fxDefs: [string, string, string][] = [
    ['blur', 'تمويه', 'تمويه ناعم للمقطع بكي فريم'],
    ['sharpen', 'حدة', 'زيادة حدة التفاصيل'],
    ['glow', 'توهج', 'توهج ناعم حول المناطق المضيئة'],
    ['grain', 'حبيبات فيلم', 'حبيبات فيلم سينمائية'],
    ['chromatic', 'انحراف لوني', 'انفصال ألوان على الحواف'],
    ['pixelate', 'بكسلة', 'تكبير بكسلات بأسلوب ريترو'],
  ];
  for (const [key, name, desc] of fxDefs) {
    out.push(item(`fx51:${key}`, 'effect', name, desc, `مؤثر ${name}`,
      { kind: 'clip-effect', ref: key }));
  }
  for (const e of TRANSITION_CATALOG) {
    out.push(item(`tr51:${e.type}`, 'transition', e.nameAr,
      `${e.category} · ${e.description}`, `${e.nameAr} ${e.category} ${e.keywords.join(' ')}`,
      { kind: 'transition51', ref: e.type, data: { colorA: e.preview.colorA, colorB: e.preview.colorB } }));
  }
  for (const e of TRANSITIONS_52) {
    out.push(item(`tr52:${e.id}`, 'transition', e.nameAr, e.description,
      `${e.nameAr} ${e.keywords.join(' ')}`, { kind: 'transition52', ref: e.id }));
  }
  for (const t of TEMPLATES_52) {
    out.push(item(`tpl52:${t.id}`, 'template', t.name,
      `${t.category} · ${t.description}`, `${t.name} ${t.category} ${t.keywords.join(' ')}`,
      { kind: 'template52', ref: t.id, data: { palette: [...t.palette] } }));
  }
  for (const c of CINEMATIC_PRESETS_52) {
    out.push(item(`cine52:${c.id}`, 'cinematic', c.nameAr, c.description,
      `${c.nameAr} ${c.category} ${c.keywords.join(' ')}`,
      { kind: 'cinematic52', ref: c.id, data: { swatches: [...c.swatches] } }));
  }
  for (const b of BACKGROUND_CATALOG) {
    out.push(item(`bg51:${b.kind}`, 'background', b.nameAr, b.description,
      `${b.nameAr} ${b.keywords.join(' ')}`, { kind: 'background51', ref: b.kind }));
  }
  for (const b of BACKGROUNDS_52) {
    out.push(item(`bg52:${b.kind}`, 'background', b.nameAr, b.description,
      `${b.nameAr} ${b.keywords.join(' ')}`, { kind: 'background52', ref: b.kind }));
  }
  for (const p of PARTICLES_52) {
    out.push(item(`part52:${p.kind}`, 'particle', p.nameAr, p.description,
      `${p.nameAr} ${p.category} ${p.keywords.join(' ')}`, { kind: 'particle52', ref: p.kind }));
  }
  for (const m of MOTION_CATALOG) {
    out.push(item(`motion51:${m.kind}`, 'motion', m.nameAr, m.description,
      `${m.nameAr} ${m.keywords.join(' ')}`, { kind: 'motion51', ref: m.kind }));
  }
  for (const v of VFX_CATALOG) {
    out.push(item(`vfx51:${v.kind}`, 'vfx', v.nameAr,
      `${v.category} · ${v.description}`, `${v.nameAr} ${v.keywords.join(' ')}`,
      { kind: 'vfx51', ref: v.kind }));
  }
  for (const s of SHAPES_CATALOG) {
    out.push(item(`shape:${s.id}`, 'shape', s.nameAr,
      `${s.categoryAr} · ملصق شفاف`, `${s.nameAr} ${s.categoryAr} ${s.id}`,
      { kind: 'shape', ref: s.id }));
  }
  for (const a of ANIMATION_CATALOG) {
    out.push(item(`anim51:${a.preset}`, 'text', a.nameAr,
      `${a.category} · ${a.description}`, `${a.nameAr} ${a.keywords.join(' ')}`,
      { kind: 'animation51', ref: a.preset }));
  }
  for (const e of EMOJI_CATALOG) {
    out.push(item(`emoji:${e.id}`, 'emoji', e.nameAr,
      `${e.category} · ${e.glyph}`, `${e.nameAr} ${e.category} ${e.keywords.join(' ')}`,
      { kind: 'emoji', ref: e.id, data: { glyph: e.glyph } }));
  }
  for (const s of SOCIAL_SYMBOLS) {
    out.push(item(`social:${s.id}`, 'social', s.nameAr,
      `${s.category} · ${s.ctaAr ?? s.glyph}`, `${s.nameAr} ${s.keywords.join(' ')}`,
      { kind: 'social', ref: s.id, data: { glyph: s.glyph, color: s.defaultColor } }));
  }
  return out;
}

export function browserCatalogCounts(items: readonly BrowserItem[]): Record<BrowserCategory, number> {
  const counts = {} as Record<BrowserCategory, number>;
  for (const c of BROWSER_CATEGORIES) counts[c.id] = 0;
  for (const it of items) counts[it.category] += 1;
  return counts;
}

const haystackCache = new WeakMap<BrowserItem, string>();
function haystack(it: BrowserItem): string {
  let cached = haystackCache.get(it);
  if (cached === undefined) {
    // 5.6: also index the category name, payload kind/ref and id, so
    // «٥٢» / "52" / "template52" / a shape id all find their items.
    const categoryAr = BROWSER_CATEGORIES.find((c) => c.id === it.category)?.nameAr ?? '';
    cached = normalizeArabicSearch56(
      `${it.title} ${it.desc} ${it.keywords} ${categoryAr} ${it.payload.kind} ${it.payload.ref} ${it.id}`,
    );
    haystackCache.set(it, cached);
  }
  return cached;
}

const keywordsKeyCache56 = new WeakMap<BrowserItem, string>();
function keywordsKey56(it: BrowserItem): string {
  let cached = keywordsKeyCache56.get(it);
  if (cached === undefined) {
    cached = normalizeArabicSearch56(it.keywords);
    keywordsKeyCache56.set(it, cached);
  }
  return cached;
}

const titleKeyCache56 = new WeakMap<BrowserItem, string>();
function titleKey56(it: BrowserItem): string {
  let cached = titleKeyCache56.get(it);
  if (cached === undefined) {
    cached = normalizeArabicSearch56(it.title);
    titleKeyCache56.set(it, cached);
  }
  return cached;
}

export type BrowserSort55 = 'catalog' | 'title' | 'recent';
/** 5.6: library source filter (which generation the item came from). */
export type BrowserSource56 = 'all' | '51' | '52' | 'shape' | 'studio';

export function browserItemSource56(item: BrowserItem): Exclude<BrowserSource56, 'all'> {
  if (item.payload.kind.endsWith('52')) return '52';
  if (item.payload.kind.endsWith('51')) return '51';
  if (item.payload.kind === 'shape') return 'shape';
  return 'studio';
}

export interface BrowserFilterOptions55 {
  category?: BrowserCategory | 'all';
  /** 5.6: multi-category filter; takes precedence over `category`. */
  categories?: readonly BrowserCategory[];
  /** 5.6: source generation filter (5.1 / 5.2 / Word_Shapes_2 / studio). */
  source?: BrowserSource56;
  favoritesOnly?: boolean;
  favorites?: ReadonlySet<string>;
  /** 5.5: only items used recently (ids, most recent first). */
  recentOnly?: boolean;
  recentIds?: readonly string[];
  sort?: BrowserSort55;
}

/**
 * Arabic-tolerant search over title/description/keywords/category/ref
 * (5.6: hamza/digit/Persian folding via normalizeArabicSearch56,
 * multi-category + source filters, and relevance ranking when a query
 * is present and no explicit sort is chosen: exact/prefix title matches
 * first, then title, keyword and description matches; catalog order
 * breaks ties).
 */
export function searchBrowserCatalog(
  items: readonly BrowserItem[], query: string,
  opts: BrowserFilterOptions55 = {},
): BrowserItem[] {
  const q = normalizeArabicSearch56(query);
  const words = q ? q.split(/\s+/).filter(Boolean) : [];
  const recentRank = new Map<string, number>();
  (opts.recentIds ?? []).forEach((id, i) => recentRank.set(id, i));
  const categorySet = opts.categories && opts.categories.length > 0
    ? new Set(opts.categories) : null;
  const scored: { it: BrowserItem; score: number; index: number }[] = [];
  items.forEach((it, index) => {
    if (categorySet) {
      if (!categorySet.has(it.category)) return;
    } else if (opts.category && opts.category !== 'all' && it.category !== opts.category) return;
    if (opts.source && opts.source !== 'all' && browserItemSource56(it) !== opts.source) return;
    if (opts.favoritesOnly && !(opts.favorites?.has(it.id))) return;
    if (opts.recentOnly && !recentRank.has(it.id)) return;
    if (words.length === 0) {
      scored.push({ it, score: 0, index });
      return;
    }
    const hay = haystack(it);
    if (!words.every((word) => hay.includes(word))) return;
    const title = titleKey56(it);
    let score = 0;
    if (title === q) score += 100;
    else if (title.startsWith(q)) score += 60;
    for (const word of words) {
      if (title.split(/\s+/).some((w) => w.startsWith(word))) score += 25;
      else if (title.includes(word)) score += 15;
      else if (keywordsKey56(it).includes(word)) score += 6;
      else score += 2; // description/category/ref match
    }
    scored.push({ it, score, index });
  });
  const out = scored.map((s) => s.it);
  if (opts.sort === 'title') {
    out.sort((a, b) => arabicCollator56.compare(a.title, b.title));
  } else if (opts.sort === 'recent' || opts.recentOnly) {
    // Recently used first; never-used items keep catalog order after them.
    out.sort((a, b) =>
      (recentRank.get(a.id) ?? Number.MAX_SAFE_INTEGER)
      - (recentRank.get(b.id) ?? Number.MAX_SAFE_INTEGER));
  } else if (words.length > 0) {
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.map((s) => s.it);
  }
  return out;
}

/**
 * 5.6: per-category result counts for the current query/filters,
 * ignoring the category filter itself — so category chips can show how
 * many matches each category holds under the active search.
 */
export function browserFacetCounts56(
  items: readonly BrowserItem[], query: string,
  opts: BrowserFilterOptions55 = {},
): Record<BrowserCategory, number> {
  const { category: _c, categories: _cs, ...rest } = opts;
  return browserCatalogCounts(searchBrowserCatalog(items, query, rest));
}

/** Short honest meta line for a card, derived from the item's own payload. */
export function browserItemMeta55(item: BrowserItem): string {
  const category = BROWSER_CATEGORIES.find((c) => c.id === item.category)?.nameAr
    ?? item.category;
  const source = item.payload.kind.endsWith('52') ? 'مكتبة 5.2'
    : item.payload.kind.endsWith('51') ? 'مكتبة 5.1'
      : item.payload.kind === 'shape' ? 'Word_Shapes_2'
        : 'مكتبة الاستوديو';
  return `${category} · ${source}`;
}

/**
 * Whether hovering this item can show real motion: its preview drawing
 * depends on progress through the scene evaluators (transitions, effects,
 * particles, backgrounds, motion/VFX, animated text, cinematic, templates).
 * Static glyphs/stickers only get a gentle scale pulse, still progress-driven.
 */
export function browserItemAnimatable55(item: BrowserItem): boolean {
  return item.category !== 'emoji' && item.category !== 'social';
}

/**
 * 5.6 preview audit: where every card's preview actually comes from.
 * No category is a stored/placeholder picture:
 * - scene-evaluator: drawn by the same pure evaluator/geometry the
 *   scene/export uses (transitions, backgrounds, particles, VFX,
 *   motion, animated text);
 * - element-layout: the item's own editable elements laid out at their
 *   real positions/timing (templates);
 * - grade-sample: a fixed sample scene graded by the preset's real
 *   ColorGrade/effects/letterbox (cinematic);
 * - effect-simulation: the same sample scene with the clip effect's
 *   operation applied at its default parameters;
 * - real-asset: the actual Word_Shapes_2 PNG (a labelled outline shows
 *   only until it loads, and is never cached as the preview);
 * - glyph-geometry: the item's own glyph / vector symbol geometry.
 */
export type PreviewSource56 =
  | 'scene-evaluator' | 'element-layout' | 'grade-sample'
  | 'effect-simulation' | 'real-asset' | 'glyph-geometry';

export function browserPreviewSource56(
  item: BrowserItem,
): { source: PreviewSource56; detailAr: string } {
  switch (item.payload.kind) {
    case 'transition51':
      return { source: 'scene-evaluator', detailAr: 'evaluateTransition: قصّ/قناع/إزاحة/ضبابية الانتقال نفسه' };
    case 'transition52':
      return { source: 'scene-evaluator', detailAr: 'evaluateTransition52: قناع (خلايا/مضلع/دائرة) وإزاحة وانحراف لوني' };
    case 'template52':
      return { source: 'element-layout', detailAr: 'عناصر القالب الحقيقية بمواضعها وتوقيتها وحركات دخولها' };
    case 'cinematic52':
      return { source: 'grade-sample', detailAr: 'مشهد عينة ثابت مدرّج بدرجة اللون والمؤثرات والليتربوكس الفعلية' };
    case 'background51':
      return { source: 'scene-evaluator', detailAr: 'backgroundGeometry للخلفية الإجرائية' };
    case 'background52':
      return { source: 'scene-evaluator', detailAr: 'backgroundGeometry52 للخلفية الإجرائية' };
    case 'particle52':
      return { source: 'scene-evaluator', detailAr: 'generateParticles52 ببذرة ثابتة' };
    case 'vfx51':
      return { source: 'scene-evaluator', detailAr: 'generateVfxElements ببذرة ثابتة' };
    case 'motion51':
      return { source: 'scene-evaluator', detailAr: 'motionGeometry لنوع العنصر (أعمدة/خط/دائرة/عداد/مسار…)' };
    case 'animation51':
      return { source: 'scene-evaluator', detailAr: 'evaluateAnimation: إزاحة/دوران/كشف كلمات/كتابة/تباعد' };
    case 'clip-effect':
      return { source: 'effect-simulation', detailAr: 'مشهد عينة مع عملية المؤثر بمعاملاته الافتراضية' };
    case 'shape':
      return { source: 'real-asset', detailAr: 'ملصق Word_Shapes_2 PNG الحقيقي بنسبة أبعاده' };
    case 'emoji':
      return { source: 'glyph-geometry', detailAr: 'حرف الإيموجي نفسه من الكتالوج' };
    case 'social':
      return { source: 'glyph-geometry', detailAr: 'هندسة الرمز المتجهية socialSymbolGeometry بلونه وزر CTA' };
    default:
      return { source: 'glyph-geometry', detailAr: 'عنوان العنصر' };
  }
}

/**
 * 5.6: memoized shape-sticker loading. The host loader builds a fresh
 * Image per call; without memoization every paint restarted the load
 * and the labelled fallback got cached as the card preview forever.
 * One Image per (loader, catalog id) is kept and reused.
 */
const shapeImageMemo56 = new WeakMap<ShapeImageLoader, Map<string, HTMLImageElement | null>>();
export function memoizedShapeImage56(
  loader: ShapeImageLoader | null, catalogId: string,
): HTMLImageElement | null {
  if (!loader) return null;
  let byId = shapeImageMemo56.get(loader);
  if (!byId) {
    byId = new Map();
    shapeImageMemo56.set(loader, byId);
  }
  if (!byId.has(catalogId)) byId.set(catalogId, loader(catalogId));
  return byId.get(catalogId) ?? null;
}

/** True when the sticker PNG is actually decoded and drawable. */
export function shapeImageReady56(img: HTMLImageElement | null): boolean {
  return !!img && img.complete !== false && (img.naturalWidth ?? 0) > 0;
}

// ------------------------------------------------------------- recent items
export interface RecentStorage55 {
  load(): string[];
  save(ids: string[]): void;
}

function localStorageRecent(key = 'youspro55-recent-v1'): RecentStorage55 {
  return {
    load(): string[] {
      try {
        const raw = globalThis.localStorage?.getItem(key);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === 'string') : [];
      } catch { return []; }
    },
    save(ids: string[]): void {
      try { globalThis.localStorage?.setItem(key, JSON.stringify(ids)); } catch { /* full/blocked */ }
    },
  };
}

/** Most-recently-used item ids (newest first), bounded and persisted. */
export class RecentStore55 {
  private ids: string[] = [];
  constructor(
    private storage: RecentStorage55 = uiStateList58('recentItems', localStorageRecent()),
    private cap = 48,
  ) {
    const seen = new Set<string>();
    for (const id of this.storage.load()) {
      if (!seen.has(id) && this.ids.length < this.cap) {
        seen.add(id);
        this.ids.push(id);
      }
    }
  }
  list(): string[] { return [...this.ids]; }
  has(id: string): boolean { return this.ids.includes(id); }
  touch(id: string): void {
    this.ids = [id, ...this.ids.filter((x) => x !== id)].slice(0, this.cap);
    this.storage.save([...this.ids]);
  }
  clear(): void {
    this.ids = [];
    this.storage.save([]);
  }
  prune(known: ReadonlySet<string>): void {
    const next = this.ids.filter((id) => known.has(id));
    if (next.length !== this.ids.length) {
      this.ids = next;
      this.storage.save([...this.ids]);
    }
  }
}

// ------------------------------------------------------------- progressive rendering
/**
 * Chunked (progressive) rendering state: only `rendered` of `total` cards
 * are in the DOM; a sentinel / "show more" advances by one chunk. Keeps a
 * 473-item (or multi-thousand-item) library light on first paint while
 * every card stays reachable by scrolling.
 */
export class ChunkedRender55 {
  rendered: number;
  constructor(
    readonly total: number,
    readonly chunkSize = 60,
  ) {
    this.rendered = Math.min(total, chunkSize);
  }
  get done(): boolean { return this.rendered >= this.total; }
  get remaining(): number { return Math.max(0, this.total - this.rendered); }
  /** Advance one chunk; returns the new rendered count. */
  advance(): number {
    this.rendered = Math.min(this.total, this.rendered + this.chunkSize);
    return this.rendered;
  }
  showAll(): number {
    this.rendered = this.total;
    return this.rendered;
  }
}

/**
 * Virtual-window math for a uniform card grid (used to size the first
 * progressive chunk to the viewport and available to a fully windowed
 * host): returns the [start, end) item indexes intersecting the viewport
 * plus overscan rows.
 */
export function browserWindow55(
  total: number, columns: number, rowHeight: number,
  scrollTop: number, viewportHeight: number, overscanRows = 2,
): { start: number; end: number } {
  if (total <= 0 || columns <= 0 || rowHeight <= 0) return { start: 0, end: 0 };
  const rows = Math.ceil(total / columns);
  const firstRow = Math.max(0, Math.floor(scrollTop / rowHeight) - overscanRows);
  const lastRow = Math.min(
    rows - 1,
    Math.ceil((scrollTop + Math.max(0, viewportHeight)) / rowHeight) + overscanRows,
  );
  return {
    start: Math.min(total, firstRow * columns),
    end: Math.min(total, (lastRow + 1) * columns),
  };
}

/** Columns that fit a container width at a minimum premium card width. */
export function browserColumns55(containerWidth: number, minCardWidth = 220, gap = 12): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1;
  return Math.max(1, Math.floor((containerWidth + gap) / (minCardWidth + gap)));
}

// ------------------------------------------------------------- animated preview
export interface PreviewScheduler55 {
  request(cb: (ts: number) => void): number;
  cancel(id: number): void;
  now(): number;
}

export const rafScheduler55: PreviewScheduler55 = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (id) => cancelAnimationFrame(id),
  now: () => performance.now(),
};

/**
 * Light hover/selection animation loop for one card. Progress advances
 * with wall-clock time and loops; `stop()` cancels the pending frame and
 * restores the static preview exactly once. Reduced-motion hosts never
 * start it (the caller checks), and a stopped animator draws nothing more.
 */
export class AnimatedPreview55 {
  private rafId = 0;
  private startedAt = 0;
  private running = false;
  /** Last progress drawn (0..1), exposed for tests/diagnostics. */
  progress = 0;
  constructor(
    private draw: (progress: number) => void,
    private restore: () => void,
    private scheduler: PreviewScheduler55 = rafScheduler55,
    private durationMs = 1600,
  ) {}
  get isRunning(): boolean { return this.running; }
  start(): void {
    if (this.running) return;
    this.running = true;
    this.startedAt = this.scheduler.now();
    const tick = (ts: number) => {
      if (!this.running) return;
      this.progress = (((ts - this.startedAt) / this.durationMs) % 1 + 1) % 1;
      this.draw(this.progress);
      if (this.running) this.rafId = this.scheduler.request(tick);
    };
    this.rafId = this.scheduler.request(tick);
  }
  stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.rafId) this.scheduler.cancel(this.rafId);
    this.rafId = 0;
    this.restore();
  }
}

// ------------------------------------------------------------- favorites
export interface FavoritesStorage {
  load(): string[];
  save(ids: string[]): void;
}

function localStorageFavorites(key = 'youspro54-favorites-v1'): FavoritesStorage {
  return {
    load(): string[] {
      try {
        const raw = globalThis.localStorage?.getItem(key);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
      } catch { return []; }
    },
    save(ids: string[]): void {
      try { globalThis.localStorage?.setItem(key, JSON.stringify(ids)); } catch { /* full/blocked */ }
    },
  };
}

export class FavoritesStore54 {
  private ids = new Set<string>();
  constructor(private storage: FavoritesStorage = uiStateList58('favorites', localStorageFavorites())) {
    // Keep only ids that exist in the catalog when one is supplied later;
    // unknown ids are dropped on first toggle/list to avoid stale entries.
    for (const id of this.storage.load()) this.ids.add(id);
  }
  isFavorite(id: string): boolean { return this.ids.has(id); }
  toggle(id: string): boolean {
    if (this.ids.has(id)) this.ids.delete(id);
    else this.ids.add(id);
    this.storage.save([...this.ids]);
    return this.ids.has(id);
  }
  list(): string[] { return [...this.ids]; }
  prune(known: ReadonlySet<string>): void {
    let changed = false;
    for (const id of [...this.ids]) {
      if (!known.has(id)) { this.ids.delete(id); changed = true; }
    }
    if (changed) this.storage.save([...this.ids]);
  }
}

// ------------------------------------------------------------- preview cache
/** Bounded LRU for generated card previews (data URLs of live canvases). */
export class PreviewCache54 {
  private map = new Map<string, string>();
  private bytes = 0;
  constructor(
    readonly maxEntries = 64,
    readonly maxBytes = 4 * 1024 * 1024,
  ) {}
  key(itemId: string, progress = 0.65): string { return `${itemId}@${progress.toFixed(2)}`; }
  get(key: string): string | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    // LRU touch.
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }
  set(key: string, dataUrl: string): void {
    const old = this.map.get(key);
    if (old !== undefined) { this.bytes -= old.length; this.map.delete(key); }
    this.map.set(key, dataUrl);
    this.bytes += dataUrl.length;
    while ((this.map.size > this.maxEntries || this.bytes > this.maxBytes)
      && this.map.size > 0) {
      const first = this.map.keys().next().value!;
      this.bytes -= this.map.get(first)!.length;
      this.map.delete(first);
    }
  }
  has(key: string): boolean { return this.map.has(key); }
  get size(): number { return this.map.size; }
  clear(): void { this.map.clear(); this.bytes = 0; }
}

// ------------------------------------------------------------- preview session
export interface PreviewSessionHost {
  preview?(item: BrowserItem): void;
  cancelPreview?(): void;
  undoPreview?(): boolean;
  apply(item: BrowserItem, via: 'confirm' | 'drag' | 'click'): boolean | void;
  status?(message: string, isError?: boolean): void;
}

/**
 * Preview-before-apply state machine. `preview` shows the item on the
 * program preview without committing (host-supplied); `confirm` commits
 * it; `cancel` reverts the temporary preview (undo/cancelPreview) and
 * clears the pending item. With no host preview support, previewing is
 * the live card animation itself and confirm applies directly.
 */
export class PreviewSession54 {
  private pending: BrowserItem | null = null;
  private previewed = false;
  constructor(private host: PreviewSessionHost) {}
  get pendingItem(): BrowserItem | null { return this.pending; }
  preview(item: BrowserItem): void {
    if (this.pending?.id === item.id && this.previewed) return;
    this.cancel();
    this.pending = item;
    if (this.host.preview) {
      this.host.preview(item);
      this.previewed = true;
    } else {
      this.previewed = false;
      this.host.status?.(`معاينة «${item.title}» على البطاقة — اضغط «تطبيق» للتثبيت`);
    }
  }
  confirm(): boolean {
    if (!this.pending) return false;
    const item = this.pending;
    this.pending = null;
    this.previewed = false;
    const ok = this.host.apply(item, 'confirm');
    return ok !== false;
  }
  cancel(): void {
    if (!this.pending) return;
    if (this.previewed) {
      if (this.host.cancelPreview) this.host.cancelPreview();
      else if (this.host.undoPreview) this.host.undoPreview();
    }
    this.pending = null;
    this.previewed = false;
  }
}

// ------------------------------------------------------------- live preview drawing
// 5.6: every preview is generated from the item's own data through the
// same evaluators/geometry the scene uses (see browserPreviewSource56).
// Only the long-standing canvas subset is used (fillRect/fillText/arc/
// path/transform/gradient) so headless fakes and the trial HTML render
// the identical op stream.

type Ctx = CanvasRenderingContext2D;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

function hexRgb(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbCss = (r: number, g: number, b: number): string =>
  `rgb(${Math.round(Math.max(0, Math.min(255, r)))},${Math.round(Math.max(0, Math.min(255, g)))},${Math.round(Math.max(0, Math.min(255, b)))})`;

function drawBackgroundOps(
  ctx: Ctx, ops: readonly BackgroundDrawOp[], w: number, h: number,
): void {
  // Fast path (5.6): most ops need no transform, so save/restore per op
  // (hundreds per card) is skipped; only rotated rects pay for it.
  let alpha = 1;
  for (const op of ops) {
    const a = clamp01(op.opacity);
    if (a !== alpha) { ctx.globalAlpha = a; alpha = a; }
    switch (op.op) {
      case 'fill': ctx.fillStyle = op.color; ctx.fillRect(0, 0, w, h); break;
      case 'linear-gradient': {
        const rad = (op.angleDeg * Math.PI) / 180;
        const dx = (Math.cos(rad) * w) / 2, dy = (Math.sin(rad) * h) / 2;
        const grad = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
        op.colors.forEach((c, i) => grad.addColorStop(op.colors.length === 1 ? 0 : i / (op.colors.length - 1), c));
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h); break;
      }
      case 'radial-gradient': {
        const grad = ctx.createRadialGradient(op.cx * w, op.cy * h, 0, op.cx * w, op.cy * h, op.r * Math.max(w, h));
        op.colors.forEach((c, i) => grad.addColorStop(op.colors.length === 1 ? 0 : i / (op.colors.length - 1), c));
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h); break;
      }
      case 'circle':
        ctx.beginPath(); ctx.arc(op.x * w, op.y * h, Math.max(0.5, op.r * h), 0, Math.PI * 2);
        if (op.stroke) { ctx.strokeStyle = op.color; ctx.lineWidth = 1.5; ctx.stroke(); }
        else { ctx.fillStyle = op.color; ctx.fill(); }
        break;
      case 'rect': {
        ctx.fillStyle = op.color;
        if (!op.rotationDeg) {
          ctx.fillRect(op.x * w - (op.w * w) / 2, op.y * h - (op.h * h) / 2, op.w * w, op.h * h);
        } else {
          ctx.save();
          ctx.translate(op.x * w, op.y * h);
          ctx.rotate((op.rotationDeg * Math.PI) / 180);
          ctx.fillRect((-op.w * w) / 2, (-op.h * h) / 2, op.w * w, op.h * h);
          ctx.restore();
        }
        break;
      }
      case 'line':
        ctx.strokeStyle = op.color; ctx.lineWidth = Math.max(1, op.width * h);
        ctx.beginPath(); ctx.moveTo(op.x0 * w, op.y0 * h); ctx.lineTo(op.x1 * w, op.y1 * h); ctx.stroke();
        break;
      case 'polygon':
        ctx.beginPath();
        op.points.forEach((pt, i) => (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
        ctx.closePath(); ctx.fillStyle = op.color; ctx.fill();
        break;
    }
  }
  if (alpha !== 1) ctx.globalAlpha = 1;
}

function drawVfxElements(
  ctx: Ctx, elements: readonly VfxElement[], w: number, h: number,
): void {
  // Fast path (5.6): unrotated circles/rects/streaks draw in place with
  // no save/translate/rotate — the common case for particles/VFX, which
  // generate hundreds of elements per card.
  let alpha = 1;
  let color = '';
  for (const e of elements) {
    const a = clamp01(e.opacity);
    if (a !== alpha) { ctx.globalAlpha = a; alpha = a; }
    if (e.color !== color) { ctx.fillStyle = e.color; color = e.color; }
    const r = Math.max(0.5, e.size * h);
    const x = e.x * w, y = e.y * h;
    if (!e.rotationDeg) {
      if (e.shape === 'circle' || e.shape === 'blob') {
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      } else if (e.shape === 'rect') {
        ctx.fillRect(x - r, y - r / 2, r * 2, r);
      } else {
        ctx.fillRect(x - e.length * w, y - r / 3, e.length * w * 2, (r * 2) / 3);
      }
      continue;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((e.rotationDeg * Math.PI) / 180);
    if (e.shape === 'circle' || e.shape === 'blob') {
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    } else if (e.shape === 'rect') {
      ctx.fillRect(-r, -r / 2, r * 2, r);
    } else {
      ctx.fillRect(-e.length * w, -r / 3, e.length * w * 2, (r * 2) / 3);
    }
    ctx.restore();
  }
  if (alpha !== 1) ctx.globalAlpha = 1;
}

function label(ctx: Ctx, text: string, w: number, h: number): void {
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '700 22px Cairo, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2);
}

function textAt(
  ctx: Ctx, text: string, x: number, y: number,
  font: string, color: string, align: CanvasTextAlign = 'center',
): void {
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

/**
 * Fixed sample scene for cinematic grades and clip effects: the same
 * sky/sun/mountains/ground for every item, so differences between
 * cards are exactly the preset/effect being previewed. `mapColor`
 * transforms each base color (the real grade for cinematic presets).
 */
const SAMPLE_SCENE: { sky: [number, number, number][]; sun: [number, number, number];
  far: [number, number, number]; near: [number, number, number];
  ground: [number, number, number]; tree: [number, number, number];
  roof: [number, number, number] } = {
  sky: [[56, 130, 246], [147, 197, 253], [254, 215, 170]],
  sun: [253, 224, 71],
  far: [100, 116, 139],
  near: [51, 85, 110],
  ground: [34, 120, 60],
  tree: [22, 101, 52],
  roof: [185, 28, 28],
};

function drawSampleScene(
  ctx: Ctx, w: number, h: number,
  mapColor: (rgb: [number, number, number], uv: { x: number; y: number }) => string,
  dx = 0, dy = 0,
): void {
  const grad = ctx.createLinearGradient(0, dy, 0, h + dy);
  SAMPLE_SCENE.sky.forEach((c, i) =>
    grad.addColorStop(i / (SAMPLE_SCENE.sky.length - 1), mapColor(c, { x: 0.5, y: i / 2 })));
  ctx.fillStyle = grad;
  ctx.fillRect(dx, dy, w, h);
  // Sun.
  ctx.fillStyle = mapColor(SAMPLE_SCENE.sun, { x: 0.72, y: 0.3 });
  ctx.beginPath(); ctx.arc(dx + w * 0.72, dy + h * 0.3, h * 0.13, 0, Math.PI * 2); ctx.fill();
  // Far + near mountains.
  const ridge = (base: number, peaks: [number, number][], color: [number, number, number]) => {
    ctx.fillStyle = mapColor(color, { x: 0.5, y: base });
    ctx.beginPath();
    ctx.moveTo(dx, dy + h * base);
    for (const [px, py] of peaks) ctx.lineTo(dx + w * px, dy + h * py);
    ctx.lineTo(dx + w, dy + h * base);
    ctx.closePath(); ctx.fill();
  };
  ridge(0.78, [[0.18, 0.42], [0.38, 0.62], [0.58, 0.38], [0.8, 0.6]], SAMPLE_SCENE.far);
  ridge(0.88, [[0.25, 0.58], [0.5, 0.74], [0.75, 0.55]], SAMPLE_SCENE.near);
  // Ground, house, trees.
  ctx.fillStyle = mapColor(SAMPLE_SCENE.ground, { x: 0.5, y: 0.95 });
  ctx.fillRect(dx, dy + h * 0.86, w, h * 0.14);
  ctx.fillStyle = mapColor([245, 245, 244], { x: 0.3, y: 0.8 });
  ctx.fillRect(dx + w * 0.24, dy + h * 0.72, w * 0.13, h * 0.15);
  ctx.fillStyle = mapColor(SAMPLE_SCENE.roof, { x: 0.3, y: 0.68 });
  ctx.beginPath();
  ctx.moveTo(dx + w * 0.22, dy + h * 0.72);
  ctx.lineTo(dx + w * 0.305, dy + h * 0.62);
  ctx.lineTo(dx + w * 0.39, dy + h * 0.72);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = mapColor(SAMPLE_SCENE.tree, { x: 0.55, y: 0.8 });
  for (const tx of [0.52, 0.6, 0.88]) {
    ctx.beginPath(); ctx.arc(dx + w * tx, dy + h * 0.78, h * 0.07, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(dx + w * tx - 2, dy + h * 0.82, 4, h * 0.06);
  }
}

/** Two distinguishable motif layers for transition previews (قبل/بعد). */
function drawMotifLayer(
  ctx: Ctx, w: number, h: number, color: string, variant: 'out' | 'in',
): void {
  ctx.fillStyle = color;
  ctx.fillRect(-w * 0.6, -h * 0.6, w * 2.2, h * 2.2);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  if (variant === 'out') {
    ctx.beginPath(); ctx.arc(w * 0.3, h * 0.42, h * 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(w * 0.12, h * 0.72, w * 0.5, h * 0.07);
  } else {
    ctx.beginPath();
    ctx.moveTo(w * 0.62, h * 0.2); ctx.lineTo(w * 0.84, h * 0.62); ctx.lineTo(w * 0.4, h * 0.62);
    ctx.closePath(); ctx.fill();
    ctx.fillRect(w * 0.38, h * 0.72, w * 0.5, h * 0.07);
  }
  textAt(ctx, variant === 'out' ? 'قبل' : 'بعد', w * 0.5, h * 0.9,
    `700 ${Math.max(13, Math.round(h * 0.09))}px Cairo, sans-serif`, 'rgba(255,255,255,0.95)');
}

/** Thin progress bar at the card foot (hover animation position). */
function progressBar56(ctx: Ctx, w: number, h: number, p: number): void {
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, h - 4, w, 4);
  ctx.globalAlpha = 0.9;
  ctx.fillRect(0, h - 4, Math.round(w * p), 4);
  ctx.restore();
}

interface DrawResult56 { complete: boolean; pendingShapes: string[] }
const DONE56: DrawResult56 = { complete: true, pendingShapes: [] };

/**
 * Draw a live card preview from the item's own effect/scene data.
 * No stored image is involved; deterministic for the same item+progress.
 * Returns whether the drawing is final: shape stickers that are still
 * loading report `complete: false` + their ids, so callers must not
 * cache the transient fallback as the card preview (5.6 fix).
 */
export function drawBrowserPreview(
  ctx: Ctx, item: BrowserItem, w: number, h: number, progress = 0.65,
  loader: ShapeImageLoader | null = shapeImageLoader,
): DrawResult56 {
  const p = clamp01(progress);
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, w, h);
  const { kind, ref, data } = item.payload;
  const pendingShapes: string[] = [];
  try {
    if (kind === 'transition51') {
      // Full evaluator state (5.6): outgoing layer transform/opacity,
      // underlay, and the incoming clip rect/circle/polygon/rects —
      // previously wipe/iris/blinds/mosaic all drew the same full rect.
      const colorA = (data?.colorA as string) ?? '#2563eb';
      const colorB = (data?.colorB as string) ?? '#f59e0b';
      const st = evaluateTransition(
        { type: ref as never, durationFrames: 45, direction: 'right' }, p, {});
      ctx.save();
      ctx.globalAlpha = clamp01(st.outOpacity);
      ctx.translate(w / 2 + st.outOffsetX * w, h / 2 + st.outOffsetY * h);
      ctx.rotate((st.outRotationDeg * Math.PI) / 180);
      ctx.scale(st.outScaleMul * st.outScaleXMul, st.outScaleMul);
      ctx.translate(-w / 2, -h / 2);
      drawMotifLayer(ctx, w, h, colorA, 'out');
      ctx.restore();
      if (st.underlayColor && st.underlayOpacity > 0) {
        ctx.save();
        ctx.globalAlpha = clamp01(st.underlayOpacity);
        ctx.fillStyle = st.underlayColor;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      ctx.save();
      ctx.globalAlpha = clamp01(st.inOpacity);
      if (st.inClipRect) {
        ctx.beginPath();
        ctx.rect(st.inClipRect.x0 * w, st.inClipRect.y0 * h,
          (st.inClipRect.x1 - st.inClipRect.x0) * w, (st.inClipRect.y1 - st.inClipRect.y0) * h);
        ctx.clip();
      } else if (st.inClipCircle) {
        ctx.beginPath();
        ctx.arc(st.inClipCircle.cx * w, st.inClipCircle.cy * h,
          st.inClipCircle.r * w, 0, Math.PI * 2);
        ctx.clip();
      } else if (st.inClipPolygon && st.inClipPolygon.length > 0) {
        ctx.beginPath();
        st.inClipPolygon.forEach((pt, i) =>
          (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
        ctx.closePath(); ctx.clip();
      } else if (st.inClipRects && st.inClipRects.length > 0) {
        ctx.beginPath();
        for (const r of st.inClipRects) {
          ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
        }
        ctx.clip();
      }
      ctx.translate(w / 2 + st.inOffsetX * w, h / 2 + st.inOffsetY * h);
      ctx.rotate((st.inRotationDeg * Math.PI) / 180);
      ctx.scale(st.inScaleMul * st.inScaleXMul, st.inScaleMul);
      ctx.translate(-w / 2, -h / 2);
      if (st.inBlurPx > 0.5) {
        // Motion/zoom blur: offset ghost copies scaled by the blur radius.
        const spread = Math.min(26, st.inBlurPx * (h / 1080) * 6);
        ctx.globalAlpha = clamp01(st.inOpacity) * 0.35;
        ctx.save(); ctx.translate(-spread, 0); drawMotifLayer(ctx, w, h, colorB, 'in'); ctx.restore();
        ctx.save(); ctx.translate(spread, 0); drawMotifLayer(ctx, w, h, colorB, 'in'); ctx.restore();
        ctx.globalAlpha = clamp01(st.inOpacity) * 0.75;
      }
      drawMotifLayer(ctx, w, h, colorB, 'in');
      ctx.restore();
      progressBar56(ctx, w, h, p);
      return DONE56;
    }
    if (kind === 'transition52') {
      // Full evaluator state (5.6): cells masks, alpha/offset/scale/
      // rotation, underlay, RGB shift and distortion were previously
      // ignored, so tile/alpha transitions all drew a plain orange rect.
      const entry = transitionById52(ref as never);
      const params = defaultTransitionParams52(ref as never);
      const st = evaluateTransition52(ref as never, p, params);
      const colorA = entry?.preview.colorA ?? '#2563eb';
      const colorB = entry?.preview.colorB ?? '#f59e0b';
      ctx.save();
      ctx.globalAlpha = clamp01(st.outOpacity);
      ctx.translate(w / 2 + st.outOffsetX * w, h / 2 + st.outOffsetY * h);
      ctx.rotate((st.outRotationDeg * Math.PI) / 180);
      ctx.scale(st.outScale, st.outScale);
      ctx.translate(-w / 2, -h / 2);
      drawMotifLayer(ctx, w, h, colorA, 'out');
      ctx.restore();
      if (st.underlayColor && st.underlayOpacity > 0) {
        ctx.save();
        ctx.globalAlpha = clamp01(st.underlayOpacity);
        ctx.fillStyle = st.underlayColor;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      const drawIn = (dx: number, alphaMul: number, tint: string | null): void => {
        ctx.save();
        ctx.globalAlpha = clamp01(st.inOpacity * alphaMul);
        const mask = st.mask;
        if (mask.kind === 'circle' && mask.circle) {
          ctx.beginPath();
          ctx.arc(mask.circle.cx * w, mask.circle.cy * h,
            mask.circle.r * Math.max(w, h), 0, Math.PI * 2);
          ctx.clip();
        } else if (mask.kind === 'rects') {
          ctx.beginPath();
          for (const r of mask.rects) ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
          ctx.clip();
        } else if (mask.kind === 'cells' && mask.cols > 0 && mask.rows > 0) {
          ctx.beginPath();
          const cw = w / mask.cols, ch = h / mask.rows;
          for (const cell of mask.cells) {
            ctx.rect((cell % mask.cols) * cw, Math.floor(cell / mask.cols) * ch, cw, ch);
          }
          ctx.clip();
        } else if (mask.kind === 'polygon' && mask.polygon.length > 0) {
          ctx.beginPath();
          mask.polygon.forEach((pt, i) =>
            (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
          ctx.closePath(); ctx.clip();
        }
        ctx.translate(w / 2 + st.inOffsetX * w + dx, h / 2 + st.inOffsetY * h);
        ctx.rotate((st.inRotationDeg * Math.PI) / 180);
        ctx.scale(st.inScale, st.inScale);
        ctx.translate(-w / 2, -h / 2);
        if (st.distortion > 0.05 && !tint) {
          // Warp: vertical slices offset by a sine whose amplitude is
          // the evaluator's distortion strength (ripple/vortex/prism…).
          const slices = 18;
          const sw = w / slices;
          for (let i = 0; i < slices; i++) {
            const off = Math.sin((i / slices) * Math.PI * 3 + p * Math.PI * 2)
              * st.distortion * h * 0.06;
            ctx.save();
            ctx.beginPath(); ctx.rect(i * sw, -h * 0.2, sw + 1, h * 1.4); ctx.clip();
            ctx.translate(0, off);
            drawMotifLayer(ctx, w, h, colorB, 'in');
            ctx.restore();
          }
        } else {
          drawMotifLayer(ctx, w, h, tint ?? colorB, 'in');
        }
        ctx.restore();
      };
      if (st.rgbShiftPx > 0.5) {
        const shift = Math.min(30, st.rgbShiftPx * (w / 1920) * 4);
        drawIn(-shift, 0.45, '#dc2626');
        drawIn(shift, 0.45, '#0891b2');
      }
      if (st.inBlurPx > 0.5) {
        const spread = Math.min(26, st.inBlurPx * (h / 1080) * 6);
        drawIn(-spread, 0.3, null);
        drawIn(spread, 0.3, null);
      }
      drawIn(0, 1, null);
      // Accent edge in the transition's own default color.
      if (params.color && st.mask.coverage > 0 && st.mask.coverage < 1) {
        ctx.fillStyle = params.color;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(Math.round(w * st.mask.coverage) - 1, 0, 2, h);
        ctx.globalAlpha = 1;
      }
      progressBar56(ctx, w, h, p);
      return DONE56;
    }
    if (kind === 'template52') {
      // Real element layout (5.6): background, sticker shapes and every
      // text element at its authored position/size/color/timing with
      // its in-animation — previously only the palette gradient + title.
      const tpl = templateById52(ref);
      if (!tpl) {
        const palette = (data?.palette as string[]) ?? ['#1e293b', '#0f172a', '#f59e0b'];
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, palette[0] ?? '#1e293b');
        grad.addColorStop(1, palette[1] ?? '#0f172a');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
        label(ctx, item.title, w, h);
        return DONE56;
      }
      const aspect = tpl.aspect === '9:16' ? 9 / 16
        : tpl.aspect === '1:1' ? 1 : tpl.aspect === '4:5' ? 4 / 5 : 16 / 9;
      let fw = w, fh = w / aspect;
      if (fh > h) { fh = h; fw = h * aspect; }
      const fx = (w - fw) / 2, fy = (h - fh) / 2;
      if (fw < w || fh < h) {
        ctx.fillStyle = '#0b1120'; ctx.fillRect(0, 0, w, h);
      }
      const frame = Math.round(p * tpl.durationFrames);
      const sx = fw / 1920, sy = fh / 1080;
      const elements = [...tpl.elements].sort((a, b) => a.layer - b.layer);
      for (const element of elements) {
        const local = frame - element.offsetFrames;
        if (local < 0 || local > element.durationFrames) continue;
        const anim = element.animation
          ? evaluateAnimation(element.animation, local, element.durationFrames, {})
          : null;
        const alpha = clamp01(element.opacity * (anim?.opacityMul ?? 1));
        if (alpha <= 0.01 && element.kind !== 'background') continue;
        const cx = fx + fw / 2 + (element.transform.x + (anim?.offsetX ?? 0) * 1920) * sx;
        const cy = fy + fh / 2 + (element.transform.y + (anim?.offsetY ?? 0) * 1080) * sy;
        ctx.save();
        ctx.globalAlpha = alpha;
        if (element.kind === 'background' && element.background) {
          const bg = element.background;
          if (bg.background52) {
            ctx.translate(fx, fy);
            drawBackgroundOps(ctx, backgroundGeometry52(bg.background52, p), fw, fh);
          } else if (bg.procedural) {
            ctx.translate(fx, fy);
            drawBackgroundOps(ctx, backgroundGeometry(bg.procedural, p), fw, fh);
          } else if (bg.type === 'gradient') {
            const rad = ((bg.angle - 90) * Math.PI) / 180;
            const dx = (Math.cos(rad) * fw) / 2, dy = (Math.sin(rad) * fh) / 2;
            const grad = ctx.createLinearGradient(
              fx + fw / 2 - dx, fy + fh / 2 - dy, fx + fw / 2 + dx, fy + fh / 2 + dy);
            grad.addColorStop(0, bg.color1);
            grad.addColorStop(1, bg.color2);
            ctx.fillStyle = grad;
            ctx.fillRect(fx, fy, fw, fh);
          } else {
            ctx.fillStyle = bg.color1;
            ctx.fillRect(fx, fy, fw, fh);
          }
        } else if (element.kind === 'shape' && element.shape) {
          const bw = element.shape.width * sx * element.transform.scale * (anim?.scaleMul ?? 1);
          const bh = element.shape.height * sy * element.transform.scale * (anim?.scaleMul ?? 1);
          ctx.translate(cx, cy);
          ctx.rotate(((element.transform.rotation + (anim?.rotationDeg ?? 0)) * Math.PI) / 180);
          if (element.shape.flipX) ctx.scale(-1, 1);
          if (element.shape.flipY) ctx.scale(1, -1);
          const img = memoizedShapeImage56(loader, element.shape.catalogId);
          if (shapeImageReady56(img)) {
            ctx.drawImage(img!, -bw / 2, -bh / 2, bw, bh);
          } else {
            if (loader) pendingShapes.push(element.shape.catalogId);
            // Layout-accurate accent block at the sticker's real box
            // until the PNG arrives (then the card repaints).
            ctx.fillStyle = tpl.palette[3] ?? '#f59e0b';
            ctx.globalAlpha = alpha * 0.85;
            ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
          }
        } else if (element.kind === 'text' && element.text && element.textStyle) {
          const style = element.textStyle;
          const scaleMul = element.transform.scale * (anim?.scaleMul ?? 1);
          const fontPx = Math.max(7, style.fontSize * sy * scaleMul);
          const boxW = style.boxWidth * sx * scaleMul;
          const boxH = Math.max(fontPx * 1.5, style.boxHeight * sy * scaleMul);
          ctx.translate(cx, cy);
          ctx.rotate(((element.transform.rotation + (anim?.rotationDeg ?? 0)) * Math.PI) / 180);
          if (style.backgroundOpacity > 0) {
            ctx.save();
            ctx.globalAlpha = alpha * style.backgroundOpacity;
            ctx.fillStyle = style.backgroundColor;
            const pillH = Math.min(boxH, fontPx * 2.1);
            ctx.fillRect(-boxW / 2, -pillH / 2, boxW, pillH);
            ctx.restore();
          }
          if ((anim?.glowStrength ?? 0) > 0.05 || (anim?.blurPx ?? 0) > 0.5) {
            ctx.shadowColor = style.color;
            ctx.shadowBlur = Math.min(24, (anim?.glowStrength ?? 0) * 22 + (anim?.blurPx ?? 0) * 0.4);
          }
          const align: CanvasTextAlign = style.align === 'start' ? 'right'
            : style.align === 'end' ? 'left' : 'center';
          const tx = align === 'right' ? boxW / 2 - style.padding * sx
            : align === 'left' ? -boxW / 2 + style.padding * sx : 0;
          let text = element.text;
          if (anim?.charReveal !== null && anim?.charReveal !== undefined) {
            text = text.slice(0, Math.ceil(text.length * clamp01(anim.charReveal)));
          } else if (anim?.reveal?.mode === 'words') {
            const words = text.split(/\s+/);
            text = words.slice(0, Math.max(1, Math.ceil(words.length * anim.reveal.progress))).join(' ');
          }
          // Shrink to the authored box when the platform can measure.
          let px = fontPx;
          const measure = (ctx as { measureText?: (t: string) => { width: number } }).measureText;
          if (measure) {
            ctx.font = `${style.fontWeight} ${px}px ${style.fontFamily}, Cairo, sans-serif`;
            const width = measure.call(ctx, text).width;
            if (width > boxW && width > 0) px = Math.max(7, (px * boxW) / width);
          }
          const spacing = (anim?.letterSpacingEm ?? 0) * px;
          if (spacing > 0.5) text = text.split('').join(' '.repeat(Math.min(3, Math.round(spacing / 4))));
          textAt(ctx, text, tx, 0,
            `${style.fontWeight} ${px}px ${style.fontFamily}, Cairo, sans-serif`,
            style.color, align);
          ctx.shadowBlur = 0;
        }
        ctx.restore();
      }
      // Aspect tag so vertical/square templates read honestly on a 16:9 card.
      if (tpl.aspect !== '16:9') {
        textAt(ctx, tpl.aspect, w - 26, h - 14,
          '700 13px Cairo, sans-serif', 'rgba(255,255,255,0.75)');
      }
      return { complete: pendingShapes.length === 0, pendingShapes };
    }
    if (kind === 'cinematic52') {
      // Graded sample scene (5.6): the preset's real ColorGrade (via
      // applyGradePixel incl. vignette), its clip effects and its
      // letterbox geometry — previously a swatch gradient + always-on
      // black bars, even for presets without letterbox.
      const preset = cinematicById52(ref);
      if (!preset) {
        const sw = (data?.swatches as string[]) ?? ['#334155', '#64748b', '#0f172a'];
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, sw[0] ?? '#334155');
        grad.addColorStop(1, sw[2] ?? '#0f172a');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
        label(ctx, item.title, w, h);
        return DONE56;
      }
      const normalized = normalizeCinematic52(preset);
      const grade = normalized.grade;
      const fx = normalized.effects;
      const graded = (rgb: [number, number, number], uv: { x: number; y: number }): string => {
        const [r, g, b] = applyGradePixel(rgb, grade, 1, uv);
        return rgbCss(r, g, b);
      };
      if (fx.chromatic.enabled && fx.chromatic.shiftPx > 0) {
        const shift = Math.min(14, fx.chromatic.shiftPx * 2) * (0.4 + 0.6 * p);
        ctx.save(); ctx.globalAlpha = 0.35;
        drawSampleScene(ctx, w, h, (rgb) => rgbCss(rgb[0], 0, 0), -shift, 0);
        drawSampleScene(ctx, w, h, (rgb) => rgbCss(0, rgb[1], rgb[2]), shift, 0);
        ctx.restore();
      }
      drawSampleScene(ctx, w, h, graded);
      if (fx.glow.enabled) {
        const glow = ctx.createRadialGradient(w * 0.72, h * 0.3, 0, w * 0.72, h * 0.3, h * 0.55);
        glow.addColorStop(0, `rgba(255,240,200,${(0.45 * fx.glow.intensity).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(255,240,200,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
      }
      if (fx.blur.enabled && fx.blur.radiusPx > 0) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.4, fx.blur.radiusPx * 0.08);
        drawSampleScene(ctx, w, h, graded, 3, 0);
        ctx.restore();
      }
      if (fx.grain.enabled && fx.grain.amount > 0) {
        const rand = seededRandom(1234567 + Math.floor(p * 8) * 977);
        const dots = Math.round(fx.grain.amount * 900);
        const size = Math.max(1, fx.grain.sizePx);
        for (let i = 0; i < dots; i++) {
          const v = rand() > 0.5 ? 255 : 0;
          ctx.fillStyle = fx.grain.monochrome
            ? `rgba(${v},${v},${v},0.35)`
            : `rgba(${Math.round(rand() * 255)},${Math.round(rand() * 255)},${Math.round(rand() * 255)},0.3)`;
          ctx.fillRect(rand() * w, rand() * h, size, size);
        }
      }
      if (fx.sharpen.enabled && fx.sharpen.amount > 0) {
        ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.7, fx.sharpen.amount * 0.6).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.86); ctx.lineTo(w, h * 0.86);
        ctx.stroke();
      }
      const lb = letterboxGeometry52(normalized.letterbox, w, h);
      if (lb.barHeight > 0) {
        ctx.save();
        ctx.globalAlpha = clamp01(normalized.letterbox.opacity);
        ctx.fillStyle = normalized.letterbox.color;
        ctx.fillRect(0, lb.top.y, w, lb.top.h);
        ctx.fillRect(0, lb.bottom.y, w, lb.bottom.h);
        ctx.restore();
      }
      // Fade in/out in the preset's fade color at the loop edges.
      const fadeFrames = Math.max(normalized.fadeInFrames, normalized.fadeOutFrames);
      if (fadeFrames > 0) {
        const edge = Math.min(p, 1 - p);
        const alpha = clamp01(1 - edge / 0.18) * 0.85;
        if (alpha > 0.02) {
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.fillStyle = normalized.fadeColor;
          ctx.fillRect(0, 0, w, h);
          ctx.restore();
        }
      }
      return DONE56;
    }
    if (kind === 'background51') {
      const style = defaultBackgroundStyle51(ref as never);
      drawBackgroundOps(ctx, backgroundGeometry(style, p), w, h);
      return DONE56;
    }
    if (kind === 'background52') {
      const style = defaultBackground52(ref as never);
      drawBackgroundOps(ctx, backgroundGeometry52(style, p), w, h);
      return DONE56;
    }
    if (kind === 'particle52') {
      ctx.fillStyle = '#0b1120'; ctx.fillRect(0, 0, w, h);
      drawVfxElements(ctx, generateParticles52(defaultParticle52(ref as never), p), w, h);
      return DONE56;
    }
    if (kind === 'vfx51') {
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#1e293b'); grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
      drawVfxElements(ctx, generateVfxElements(defaultVfxStyle(ref as never), p), w, h);
      return DONE56;
    }
    if (kind === 'motion51') {
      // Real per-kind geometry (5.6): motionGeometry for bar/line/pie/
      // counter/progress/route/stat — previously every kind drew bars
      // (counter/progress/stat were identical, route drew nothing).
      const style = defaultMotionStyle(ref as never);
      ctx.fillStyle = '#0b1120'; ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.globalAlpha = clamp01(style.backgroundOpacity);
      ctx.fillStyle = style.backgroundColor;
      ctx.fillRect(w * 0.04, h * 0.05, w * 0.92, h * 0.9);
      ctx.restore();
      const geo = motionGeometry(style, p);
      const titlePx = Math.max(14, Math.round(h * 0.085));
      textAt(ctx, style.title, w / 2, h * 0.13,
        `700 ${titlePx}px Cairo, sans-serif`, style.textColor);
      if (style.subtitle) {
        textAt(ctx, style.subtitle, w / 2, h * 0.13 + titlePx * 0.95,
          `400 ${Math.round(titlePx * 0.68)}px Cairo, sans-serif`, style.textColor);
      }
      const labelPx = Math.max(10, Math.round(h * 0.055));
      if (geo.kind === 'bar') {
        for (const bar of geo.bars) {
          ctx.fillStyle = bar.color;
          ctx.fillRect(bar.rect.x * w, bar.rect.y * h, bar.rect.w * w, bar.rect.h * h);
          textAt(ctx, bar.displayValue, (bar.rect.x + bar.rect.w / 2) * w,
            bar.rect.y * h - labelPx * 0.7, `700 ${labelPx}px Cairo, sans-serif`, style.textColor);
          textAt(ctx, bar.label, (bar.rect.x + bar.rect.w / 2) * w, h * 0.9,
            `400 ${labelPx}px Cairo, sans-serif`, style.textColor);
        }
      } else if (geo.kind === 'line') {
        if (geo.areaPolygon.length > 2) {
          ctx.save();
          ctx.globalAlpha = 0.3;
          ctx.fillStyle = geo.color;
          ctx.beginPath();
          geo.areaPolygon.forEach((pt, i) =>
            (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
          ctx.closePath(); ctx.fill();
          ctx.restore();
        }
        ctx.strokeStyle = geo.color;
        ctx.lineWidth = Math.max(2, h * 0.012);
        ctx.beginPath();
        geo.points.forEach((pt, i) =>
          (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
        ctx.stroke();
        for (const pt of geo.points) {
          if (!pt.label) continue;
          ctx.fillStyle = geo.color;
          ctx.beginPath(); ctx.arc(pt.x * w, pt.y * h, Math.max(3, h * 0.016), 0, Math.PI * 2); ctx.fill();
          textAt(ctx, pt.label, pt.x * w, h * 0.9,
            `400 ${labelPx}px Cairo, sans-serif`, style.textColor);
        }
      } else if (geo.kind === 'pie') {
        const cx = w * 0.38, cy = h * 0.58, r = h * 0.3;
        for (const slice of geo.slices) {
          ctx.fillStyle = slice.color;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, r, slice.startAngle, slice.endAngle);
          ctx.closePath(); ctx.fill();
        }
        geo.slices.forEach((slice, i) => {
          const ly = h * (0.4 + i * 0.13);
          ctx.fillStyle = slice.color;
          ctx.fillRect(w * 0.62, ly - labelPx * 0.45, labelPx * 0.9, labelPx * 0.9);
          textAt(ctx, `${slice.label} ${slice.displayValue}`, w * 0.62 + labelPx * 1.3, ly,
            `400 ${labelPx}px Cairo, sans-serif`, style.textColor, 'left');
        });
      } else if (geo.kind === 'counter' || geo.kind === 'stat') {
        if (geo.kind === 'stat') {
          const cx = w / 2, cy = h * 0.58, r = h * 0.27;
          ctx.strokeStyle = 'rgba(148,163,184,0.35)';
          ctx.lineWidth = Math.max(6, h * 0.045);
          ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = style.colors[0] ?? '#2563eb';
          ctx.beginPath();
          ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + clamp01(geo.value / 100) * Math.PI * 2);
          ctx.stroke();
        }
        textAt(ctx, geo.displayValue, w / 2, h * 0.58,
          `700 ${Math.round(h * 0.17)}px Cairo, sans-serif`,
          geo.kind === 'stat' ? style.textColor : (style.colors[0] ?? '#2563eb'));
        textAt(ctx, geo.label, w / 2, h * 0.82,
          `400 ${labelPx + 2}px Cairo, sans-serif`, style.textColor);
      } else if (geo.kind === 'progress') {
        ctx.fillStyle = 'rgba(148,163,184,0.35)';
        ctx.fillRect(geo.trackRect.x * w, geo.trackRect.y * h, geo.trackRect.w * w, geo.trackRect.h * h);
        ctx.fillStyle = geo.color;
        ctx.fillRect(geo.fillRect.x * w, geo.fillRect.y * h, geo.fillRect.w * w, geo.fillRect.h * h);
        textAt(ctx, geo.displayValue, w / 2, h * 0.42,
          `700 ${Math.round(h * 0.14)}px Cairo, sans-serif`, geo.color);
        textAt(ctx, geo.label, w / 2, h * 0.78,
          `400 ${labelPx + 2}px Cairo, sans-serif`, style.textColor);
      } else if (geo.kind === 'route') {
        ctx.strokeStyle = 'rgba(148,163,184,0.4)';
        ctx.lineWidth = Math.max(2, h * 0.01);
        ctx.beginPath();
        geo.points.forEach((pt, i) =>
          (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
        ctx.stroke();
        ctx.strokeStyle = geo.color;
        ctx.lineWidth = Math.max(3, h * 0.016);
        ctx.beginPath();
        geo.drawnPoints.forEach((pt, i) =>
          (i === 0 ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h)));
        ctx.stroke();
        for (const pt of geo.points) {
          ctx.fillStyle = geo.color;
          ctx.beginPath(); ctx.arc(pt.x * w, pt.y * h, Math.max(3.5, h * 0.018), 0, Math.PI * 2); ctx.fill();
          textAt(ctx, pt.label, pt.x * w, pt.y * h - labelPx,
            `700 ${labelPx}px Cairo, sans-serif`, style.textColor);
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(geo.marker.x * w, geo.marker.y * h, Math.max(4, h * 0.022), 0, Math.PI * 2);
        ctx.fill();
      }
      return DONE56;
    }
    if (kind === 'shape') {
      // Transparency checkerboard + the real PNG, contain-fit by its
      // natural aspect (5.6; previously stretched to a fixed box, and
      // the loading fallback was cached as the preview).
      const cell = Math.max(36, Math.round(w / 8));
      ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1f2937';
      for (let y = 0; y * cell < h; y++) {
        for (let x = 0; x * cell < w; x++) {
          if ((x + y) % 2 === 0) ctx.fillRect(x * cell, y * cell, cell, cell);
        }
      }
      const img = memoizedShapeImage56(loader, ref);
      if (shapeImageReady56(img)) {
        const iw = img!.naturalWidth || 1, ih = img!.naturalHeight || 1;
        const pulse = 0.96 + 0.04 * Math.sin(p * Math.PI);
        const scale = Math.min((w * 0.82) / iw, (h * 0.82) / ih) * pulse;
        const dw = iw * scale, dh = ih * scale;
        ctx.drawImage(img!, (w - dw) / 2, (h - dh) / 2, dw, dh);
        return DONE56;
      }
      if (loader) pendingShapes.push(ref);
      ctx.strokeStyle = '#5a8cff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.rect(w * 0.25, h * 0.18, w * 0.5, h * 0.64); ctx.stroke();
      label(ctx, item.title, w, h * 0.92);
      const entry = shapeById(ref);
      if (entry) {
        textAt(ctx, entry.categoryAr, w / 2, h * 0.92 + 26,
          '400 14px Cairo, sans-serif', 'rgba(255,255,255,0.65)');
      }
      return { complete: pendingShapes.length === 0, pendingShapes };
    }
    if (kind === 'animation51') {
      // Full evaluator state (5.6) and a center fix: the sample text
      // was drawn at (w,h) — the card corner — because label() was
      // called inside an already-centered transform.
      const st = evaluateAnimation(
        { in: { preset: ref as never, durationFrames: 45, easing: 'ease-out' },
          out: { preset: 'none', durationFrames: 1, easing: 'linear' } },
        Math.round(p * 44), 90, {});
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#1e293b'); grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
      ctx.save();
      ctx.globalAlpha = clamp01(st.opacityMul);
      ctx.translate(w / 2 + st.offsetX * w, h / 2 + st.offsetY * h);
      ctx.rotate((st.rotationDeg * Math.PI) / 180);
      ctx.scale(st.scaleMul * st.scaleXMul, st.scaleMul);
      if (st.glowStrength > 0.05 || st.blurPx > 0.5) {
        ctx.shadowColor = '#93c5fd';
        ctx.shadowBlur = Math.min(28, st.glowStrength * 26 + st.blurPx * 0.5);
      }
      const lines = ['عنوان متحرك', 'سطر ثانٍ للمعاينة'];
      let shown = lines;
      if (st.charReveal !== null) {
        const full = lines.join(' ');
        shown = [full.slice(0, Math.ceil(full.length * clamp01(st.charReveal)))];
      } else if (st.reveal?.mode === 'words') {
        const words = lines.join(' ').split(/\s+/);
        shown = [words.slice(0, Math.max(1, Math.ceil(words.length * st.reveal.progress))).join(' ')];
      } else if (st.reveal?.mode === 'lines') {
        shown = lines.slice(0, Math.max(1, Math.ceil(lines.length * st.reveal.progress)));
      }
      const spacing = st.letterSpacingEm > 0.01
        ? ' '.repeat(Math.min(4, Math.round(st.letterSpacingEm * 12))) : '';
      shown.forEach((line, i) => {
        const text = spacing ? line.split('').join(spacing) : line;
        textAt(ctx, text, 0, (i - (shown.length - 1) / 2) * h * 0.2,
          `700 ${Math.round(h * (i === 0 ? 0.15 : 0.11))}px Cairo, sans-serif`,
          i === 0 ? '#ffffff' : '#93c5fd');
      });
      ctx.shadowBlur = 0;
      ctx.restore();
      return DONE56;
    }
    if (kind === 'clip-effect') {
      // The effect's own operation on the sample scene at its default
      // parameters (5.6) — previously identical generic dots for all
      // six effects (blur and glow were indistinguishable).
      const fx = defaultClipEffects();
      const strength = 0.35 + 0.65 * p;
      const identity = (rgb: [number, number, number]): string => rgbCss(rgb[0], rgb[1], rgb[2]);
      if (ref === 'pixelate') {
        const block = Math.max(6, Math.round(fx.pixelate.blockSizePx * 2.2 * strength));
        // Sample the scene's base colors per block (sky/sun/mountain/ground).
        for (let y = 0; y < h; y += block) {
          for (let x = 0; x < w; x += block) {
            const u = (x + block / 2) / w, v = (y + block / 2) / h;
            const sunD = Math.hypot(u - 0.72, (v - 0.3) * 1.7);
            const rgb = sunD < 0.13 ? SAMPLE_SCENE.sun
              : v > 0.86 ? SAMPLE_SCENE.ground
                : v > 0.68 ? SAMPLE_SCENE.near
                  : v > 0.52 ? SAMPLE_SCENE.far
                    : SAMPLE_SCENE.sky[v < 0.25 ? 0 : v < 0.45 ? 1 : 2]!;
            ctx.fillStyle = identity(rgb);
            ctx.fillRect(x, y, block, block);
          }
        }
      } else if (ref === 'chromatic') {
        const shift = Math.max(2, fx.chromatic.shiftPx * 3 * strength);
        ctx.save(); ctx.globalAlpha = 0.55;
        drawSampleScene(ctx, w, h, (rgb) => rgbCss(rgb[0], 0, 0), -shift, 0);
        drawSampleScene(ctx, w, h, (rgb) => rgbCss(0, rgb[1], rgb[2]), shift, 0);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = 0.65;
        drawSampleScene(ctx, w, h, identity);
        ctx.restore();
      } else if (ref === 'blur') {
        const spread = Math.max(2, fx.blur.radiusPx * 1.6 * strength);
        ctx.save(); ctx.globalAlpha = 0.4;
        drawSampleScene(ctx, w, h, identity, -spread, 0);
        drawSampleScene(ctx, w, h, identity, spread, 0);
        drawSampleScene(ctx, w, h, identity, 0, -spread * 0.6);
        drawSampleScene(ctx, w, h, identity, 0, spread * 0.6);
        ctx.restore();
        ctx.save(); ctx.globalAlpha = 0.55;
        drawSampleScene(ctx, w, h, identity);
        ctx.restore();
      } else if (ref === 'glow') {
        ctx.fillStyle = '#0b1120'; ctx.fillRect(0, 0, w, h);
        drawSampleScene(ctx, w, h, (rgb) =>
          rgbCss(rgb[0] * 0.55, rgb[1] * 0.55, rgb[2] * 0.6));
        const radius = h * (0.35 + fx.glow.radiusPx / 64) * strength;
        const glow = ctx.createRadialGradient(w * 0.72, h * 0.3, 0, w * 0.72, h * 0.3, radius);
        glow.addColorStop(0, `rgba(253,224,71,${(0.75 * fx.glow.intensity).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(253,224,71,0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
        ctx.save();
        ctx.shadowColor = '#fde047';
        ctx.shadowBlur = fx.glow.radiusPx * strength;
        ctx.fillStyle = '#fef9c3';
        ctx.beginPath(); ctx.arc(w * 0.72, h * 0.3, h * 0.13, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else if (ref === 'grain') {
        drawSampleScene(ctx, w, h, identity);
        const rand = seededRandom(fx.grain.seed + Math.floor(p * 8) * 131);
        const dots = Math.round(fx.grain.amount * 1400 * strength);
        const size = Math.max(1, fx.grain.sizePx);
        for (let i = 0; i < dots; i++) {
          const v = rand() > 0.5 ? 255 : 0;
          ctx.fillStyle = fx.grain.monochrome
            ? `rgba(${v},${v},${v},0.4)`
            : `rgba(${Math.round(rand() * 255)},${Math.round(rand() * 255)},${Math.round(rand() * 255)},0.35)`;
          ctx.fillRect(rand() * w, rand() * h, size, size);
        }
      } else {
        // sharpen: crisp scene + high-contrast edge strokes whose
        // strength follows the default sharpen amount.
        drawSampleScene(ctx, w, h, identity);
        ctx.strokeStyle = `rgba(255,255,255,${Math.min(0.9, fx.sharpen.amount * strength).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.86); ctx.lineTo(w, h * 0.86);
        ctx.moveTo(w * 0.22, h * 0.72); ctx.lineTo(w * 0.305, h * 0.62); ctx.lineTo(w * 0.39, h * 0.72);
        ctx.stroke();
        ctx.strokeStyle = `rgba(0,0,0,${Math.min(0.7, fx.sharpen.amount * 0.8 * strength).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(0, h * 0.86 + 3); ctx.lineTo(w, h * 0.86 + 3);
        ctx.stroke();
      }
      textAt(ctx, item.title, w / 2, h * 0.93,
        `700 ${Math.max(13, Math.round(h * 0.08))}px Cairo, sans-serif`,
        'rgba(255,255,255,0.95)');
      return DONE56;
    }
    if (kind === 'emoji') {
      const grad = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, h * 0.75);
      grad.addColorStop(0, '#1e293b'); grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
      ctx.font = `${Math.round(h * 0.52)}px sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      // The glyph is the item's own content (emoji catalog).
      ctx.fillText((data?.glyph as string) ?? item.title, w / 2, h * 0.46);
      textAt(ctx, item.title, w / 2, h * 0.86,
        `400 ${Math.max(12, Math.round(h * 0.07))}px Cairo, sans-serif`,
        'rgba(255,255,255,0.8)');
      return DONE56;
    }
    if (kind === 'social') {
      // Vector symbol geometry in its default color + CTA (5.6):
      // previously a bare glyph, so اشتراك/متابعة (both ➕) and
      // تشغيل/موقع were indistinguishable.
      const entry = SOCIAL_SYMBOLS.find((s) => s.id === ref);
      const color = (data?.color as string) ?? entry?.defaultColor ?? '#2563eb';
      ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, w, h);
      const ops = socialSymbolGeometry(ref as SocialSymbolId);
      const box = h * 0.52;
      const bx = w / 2 - box / 2, by = h * 0.1;
      ctx.fillStyle = color;
      ctx.fillRect(bx - box * 0.22, by - box * 0.14, box * 1.44, box * 1.28);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#ffffff';
      for (const op of ops) {
        if (op.op === 'polygon') {
          ctx.beginPath();
          op.points.forEach((pt, i) =>
            (i === 0 ? ctx.moveTo(bx + pt.x * box, by + pt.y * box)
              : ctx.lineTo(bx + pt.x * box, by + pt.y * box)));
          ctx.closePath(); ctx.fill();
        } else if (op.op === 'circle') {
          ctx.beginPath();
          ctx.arc(bx + op.x * box, by + op.y * box, op.r * box, 0, Math.PI * 2);
          ctx.fill();
        } else if (op.op === 'rect') {
          ctx.fillRect(bx + op.x * box, by + op.y * box, op.w * box, op.h * box);
        } else {
          ctx.lineWidth = Math.max(2, op.width * box);
          ctx.beginPath();
          op.points.forEach((pt, i) =>
            (i === 0 ? ctx.moveTo(bx + pt.x * box, by + pt.y * box)
              : ctx.lineTo(bx + pt.x * box, by + pt.y * box)));
          if (op.closed) ctx.closePath();
          ctx.stroke();
        }
      }
      const cta = entry?.ctaAr || item.title;
      textAt(ctx, cta, w / 2, h * 0.84,
        `700 ${Math.max(14, Math.round(h * 0.09))}px Cairo, sans-serif`, '#ffffff');
      return DONE56;
    }
    label(ctx, item.title, w, h);
    return DONE56;
  } catch {
    // Preview must never break the library: fall back to the title.
    try { ctx.globalAlpha = 1; ctx.shadowBlur = 0; } catch { /* fake ctx */ }
    label(ctx, item.title, w, h);
    return { complete: false, pendingShapes };
  }
}
// ------------------------------------------------------------- drag & drop
export const BROWSER_DRAG_MIME = 'application/x-youspro-browser-item';

export function browserDragPayload(item: BrowserItem): string {
  return JSON.stringify({ id: item.id, kind: item.payload.kind, ref: item.payload.ref });
}

export function parseBrowserDrop(
  dataTransfer: { getData(type: string): string } | null,
  catalog: readonly BrowserItem[],
): BrowserItem | null {
  if (!dataTransfer) return null;
  const raw = dataTransfer.getData(BROWSER_DRAG_MIME) || dataTransfer.getData('text/plain');
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && 'id' in parsed) {
      return catalog.find((it) => it.id === (parsed as { id: string }).id) ?? null;
    }
  } catch { /* not JSON: fall through to plain id */ }
  return catalog.find((it) => it.id === raw) ?? null;
}

// ------------------------------------------------------------- the browser UI
export interface VisualBrowserHost extends PreviewSessionHost {
  favorites?: FavoritesStorage;
  /** 5.5: recent-items storage (default localStorage). */
  recent?: RecentStorage55;
  shapeImage?: ShapeImageLoader;
  /** 5.5: host reduce-motion preference (settings); OS preference also honored. */
  reducedMotion?: () => boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Inline SVG star icon (no emoji-as-icon): filled when favorite. */
function starIcon(filled: boolean): SVGElement {
  const svg = (document.createElementNS ? document.createElementNS(SVG_NS, 'svg') : document.createElement('svg')) as unknown as SVGElement;
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ui55-icon');
  const path = (document.createElementNS ? document.createElementNS(SVG_NS, 'path') : document.createElement('path')) as unknown as SVGElement;
  path.setAttribute('d',
    'M12 2.6l2.9 5.9 6.5.95-4.7 4.58 1.1 6.47L12 17.45l-5.8 3.05 1.1-6.47L2.6 9.45l6.5-.95z');
  path.setAttribute('fill', filled ? 'currentColor' : 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.7');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

export class VisualBrowser54 {
  readonly catalog: BrowserItem[];
  readonly favorites: FavoritesStore54;
  readonly recent: RecentStore55;
  /** Bounded LRU of generated card previews (5.5: larger cards, larger cap). */
  readonly cache = new PreviewCache54(128, 8 * 1024 * 1024);
  readonly session: PreviewSession54;
  private category: BrowserCategory | 'all' = 'all';
  private favoritesOnly = false;
  private recentOnly = false;
  private sort: BrowserSort55 = 'catalog';
  private source56: BrowserSource56 = 'all';
  private query = '';
  /** 5.6: id lookup + counts cached once (paintCard/chips are hot). */
  private readonly byId56 = new Map<string, BrowserItem>();
  private readonly counts56: Record<BrowserCategory, number>;
  /** Last visible list + grid signature: unchanged results skip DOM work. */
  private lastItems56: BrowserItem[] = [];
  private gridSignature56 = '';
  private searchTimer56: ReturnType<typeof setTimeout> | null = null;
  private favoritesSetCache56: { key: string; set: Set<string> } | null = null;
  private observer: IntersectionObserver | null = null;
  private sentinelObserver: IntersectionObserver | null = null;
  /** 5.8 virtualization: DOM holds a bounded window of cards; earlier
   * cards are replaced by a top spacer of their measured height and are
   * restored when the user scrolls back up (retreatChunk58). */
  private windowStart58 = 0;
  private topSpacerPx58 = 0;
  private topObserver58: IntersectionObserver | null = null;
  private chunk: ChunkedRender55 | null = null;
  private activeAnimator: AnimatedPreview55 | null = null;
  private activeCanvas: HTMLCanvasElement | null = null;

  constructor(
    private root: HTMLElement,
    private host: VisualBrowserHost,
  ) {
    this.catalog = buildBrowserCatalog();
    for (const it of this.catalog) this.byId56.set(it.id, it);
    this.counts56 = browserCatalogCounts(this.catalog);
    this.favorites = new FavoritesStore54(host.favorites);
    this.favorites.prune(new Set(this.catalog.map((it) => it.id)));
    this.recent = new RecentStore55(host.recent);
    this.recent.prune(new Set(this.catalog.map((it) => it.id)));
    // Applying (confirm/drag/click) records the item as recently used.
    this.session = new PreviewSession54({
      ...host,
      apply: (item, via) => {
        const ok = host.apply(item, via);
        if (ok !== false) this.recent.touch(item.id);
        return ok;
      },
    });
    if (typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const canvas = entry.target as HTMLCanvasElement;
          this.paintCard(canvas);
          this.observer?.unobserve(canvas);
        }
      }, { rootMargin: '320px' });
      this.sentinelObserver = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) this.advanceChunk();
      }, { rootMargin: '480px' });
      this.topObserver58 = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) this.retreatChunk58();
      }, { rootMargin: '480px' });
    }
  }

  get counts(): Record<BrowserCategory, number> {
    return this.counts56;
  }

  /** Current filter state (for hosts/tests). */
  get filters55(): {
    category: BrowserCategory | 'all'; favoritesOnly: boolean;
    recentOnly: boolean; sort: BrowserSort55; query: string;
    source: BrowserSource56;
  } {
    return {
      category: this.category, favoritesOnly: this.favoritesOnly,
      recentOnly: this.recentOnly, sort: this.sort, query: this.query,
      source: this.source56,
    };
  }

  private favoritesSet56(): Set<string> {
    const list = this.favorites.list();
    const key = list.join('\n');
    if (!this.favoritesSetCache56 || this.favoritesSetCache56.key !== key) {
      this.favoritesSetCache56 = { key, set: new Set(list) };
    }
    return this.favoritesSetCache56.set;
  }

  visibleItems(): BrowserItem[] {
    return searchBrowserCatalog(this.catalog, this.query, {
      category: this.category,
      source: this.source56,
      favoritesOnly: this.favoritesOnly,
      favorites: this.favoritesSet56(),
      recentOnly: this.recentOnly,
      recentIds: this.recent.list(),
      sort: this.sort,
    });
  }

  /** Per-category match counts under the active query/filters (5.6). */
  facetCounts56(): Record<BrowserCategory, number> {
    return browserFacetCounts56(this.catalog, this.query, {
      source: this.source56,
      favoritesOnly: this.favoritesOnly,
      favorites: this.favoritesSet56(),
      recentOnly: this.recentOnly,
      recentIds: this.recent.list(),
    });
  }

  private reducedMotion(): boolean {
    if (this.host.reducedMotion?.()) return true;
    return typeof matchMedia !== 'undefined'
      && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  render(): void {
    this.stopAnimation();
    this.root.replaceChildren();
    this.root.classList.add('ui54-browser', 'ui55-browser');
    const toolbar = el('div', 'ui54-browser-toolbar ui55-browser-toolbar');
    const search = el('input', 'ui55-browser-search');
    search.type = 'search';
    search.placeholder = 'بحث سريع في كل المكتبات…';
    search.setAttribute('aria-label', 'بحث في المتصفح المرئي');
    search.value = this.query;
    // 5.6: debounced search — a grid rebuild per keystroke over 473
    // cards was the main typing lag; Enter/change flushes immediately.
    search.addEventListener('input', () => {
      this.query = search.value;
      if (this.searchTimer56) clearTimeout(this.searchTimer56);
      this.searchTimer56 = setTimeout(() => {
        this.searchTimer56 = null;
        this.renderGrid();
      }, 110);
    });
    search.addEventListener('change', () => {
      this.query = search.value;
      if (this.searchTimer56) { clearTimeout(this.searchTimer56); this.searchTimer56 = null; }
      this.renderGrid();
    });
    const favBtn = el('button', this.favoritesOnly ? 'ui55-filter-btn active' : 'ui55-filter-btn');
    favBtn.type = 'button';
    favBtn.title = 'عرض المفضلة فقط';
    favBtn.setAttribute('aria-pressed', String(this.favoritesOnly));
    favBtn.append(starIcon(this.favoritesOnly),
      document.createTextNode(` المفضلة (${this.favorites.list().length})`));
    favBtn.addEventListener('click', () => {
      this.favoritesOnly = !this.favoritesOnly;
      this.render();
    });
    const recentBtn = el('button',
      this.recentOnly ? 'ui55-filter-btn active' : 'ui55-filter-btn',
      `الأخيرة (${this.recent.list().length})`);
    recentBtn.type = 'button';
    recentBtn.title = 'العناصر المستخدمة حديثاً فقط، الأحدث أولاً';
    recentBtn.setAttribute('aria-pressed', String(this.recentOnly));
    recentBtn.addEventListener('click', () => {
      this.recentOnly = !this.recentOnly;
      this.render();
    });
    const sortSelect = el('select', 'ui55-browser-sort');
    sortSelect.setAttribute('aria-label', 'ترتيب العناصر');
    const sortOptions: [BrowserSort55, string][] = [
      ['catalog', 'ترتيب المكتبة'], ['title', 'الاسم أ–ي'], ['recent', 'الأحدث استخداماً'],
    ];
    for (const [value, text] of sortOptions) {
      const opt = el('option', undefined, text);
      opt.value = value;
      sortSelect.append(opt);
    }
    sortSelect.value = this.sort;
    sortSelect.addEventListener('change', () => {
      this.sort = sortSelect.value as BrowserSort55;
      this.renderGrid();
    });
    const sourceSelect = el('select', 'ui56-browser-source');
    sourceSelect.setAttribute('aria-label', 'مصدر المكتبة');
    const sourceOptions: [BrowserSource56, string][] = [
      ['all', 'كل المصادر'], ['52', 'مكتبة 5.2'], ['51', 'مكتبة 5.1'],
      ['shape', 'Word_Shapes_2'], ['studio', 'مكتبة الاستوديو'],
    ];
    for (const [value, text] of sourceOptions) {
      const opt = el('option', undefined, text);
      opt.value = value;
      sourceSelect.append(opt);
    }
    sourceSelect.value = this.source56;
    sourceSelect.addEventListener('change', () => {
      this.source56 = sourceSelect.value as BrowserSource56;
      this.render();
    });
    toolbar.append(search, favBtn, recentBtn, sortSelect, sourceSelect);
    if (this.query || this.category !== 'all' || this.favoritesOnly || this.recentOnly
      || this.source56 !== 'all') {
      const clear = el('button', 'ui55-filter-btn', 'مسح الفلاتر');
      clear.type = 'button';
      clear.addEventListener('click', () => {
        this.query = '';
        this.category = 'all';
        this.favoritesOnly = false;
        this.recentOnly = false;
        this.source56 = 'all';
        this.render();
      });
      toolbar.append(clear);
    }
    const chips = el('div', 'ui54-browser-chips ui55-browser-chips');
    // 5.6: chip counts reflect the active search/filters (facet counts),
    // not just the static catalog totals.
    const facets = this.facetCounts56();
    const facetTotal = Object.values(facets).reduce((a, b) => a + b, 0);
    const allBtn = el('button', this.category === 'all' ? 'active' : undefined,
      `الكل (${facetTotal})`);
    allBtn.type = 'button';
    allBtn.dataset.category = 'all';
    allBtn.addEventListener('click', () => { this.category = 'all'; this.render(); });
    chips.append(allBtn);
    for (const c of BROWSER_CATEGORIES) {
      const b = el('button', this.category === c.id ? 'active' : undefined,
        `${c.nameAr} (${facets[c.id]})`);
      b.type = 'button';
      b.dataset.category = c.id;
      b.addEventListener('click', () => { this.category = c.id; this.render(); });
      chips.append(b);
    }
    const pending = this.session.pendingItem;
    const pendingBar = el('div', 'ui54-browser-pending ui55-browser-pending',
      pending ? `معاينة مؤقتة: «${pending.title}» — لم تُثبَّت بعد.` : '');
    pendingBar.hidden = !pending;
    if (pending) {
      const confirm = el('button', 'primary54', 'تطبيق');
      confirm.type = 'button';
      confirm.addEventListener('click', () => { this.session.confirm(); this.render(); });
      const cancel = el('button', undefined, 'إلغاء المعاينة');
      cancel.type = 'button';
      cancel.addEventListener('click', () => { this.session.cancel(); this.render(); });
      pendingBar.append(confirm, cancel);
    }
    const count = el('div', 'ui54-browser-count ui55-browser-count');
    count.setAttribute('aria-live', 'polite');
    this.root.append(toolbar, chips, pendingBar, count);
    this.renderGrid();
  }

  private renderGrid(): void {
    const items = this.visibleItems();
    this.lastItems56 = items;
    // 5.6: identical result set (e.g. typing a character that changes
    // nothing, or re-render with the same filters) keeps the existing
    // DOM/cards/painted previews instead of rebuilding everything.
    const signature = `${items.length}:${items.map((it) => it.id).join(',')}`
      + `|${this.session.pendingItem?.id ?? ''}`;
    const existingGrid = this.root.querySelector('.ui54-browser-grid');
    if (existingGrid && signature === this.gridSignature56) {
      this.updateCount(items.length);
      this.updateChips56();
      return;
    }
    this.gridSignature56 = signature;
    this.stopAnimation();
    existingGrid?.remove();
    this.root.querySelector('.ui55-browser-more')?.remove();
    // Progressive rendering: with an IntersectionObserver (real browser)
    // only the first chunk is in the DOM and scrolling appends more;
    // without layout/observer support everything renders at once.
    const chunkSize = this.observer
      ? Math.max(36, browserColumns55(this.root.clientWidth || 0) * 12)
      : items.length;
    this.chunk = new ChunkedRender55(items.length, Math.max(1, chunkSize));
    this.windowStart58 = 0;
    this.topSpacerPx58 = 0;
    const grid = el('div', 'ui54-browser-grid ui55-browser-grid');
    grid.setAttribute('role', 'list');
    if (items.length === 0) {
      grid.append(el('div', 'empty-note',
        'لا عناصر مطابقة — جرّب بحثاً آخر أو امسح الفلاتر.'));
    }
    for (const item of items.slice(0, this.chunk.rendered)) {
      grid.append(this.card(item));
    }
    const pendingBar = this.root.querySelector('.ui54-browser-pending');
    if (pendingBar) pendingBar.after(grid);
    else this.root.append(grid);
    this.updateCount(items.length);
    this.updateChips56();
    if (!this.chunk.done) {
      const more = el('div', 'ui55-browser-more');
      const moreBtn = el('button', 'ui55-more-btn',
        `عرض المزيد (${this.chunk.remaining} متبقٍ)`);
      moreBtn.type = 'button';
      moreBtn.addEventListener('click', () => this.advanceChunk());
      more.append(moreBtn);
      grid.after(more);
      if (this.sentinelObserver) this.sentinelObserver.observe(more);
    }
    // The selected (pending-preview) card keeps animating after re-render.
    const pending = this.session.pendingItem;
    if (pending) {
      const canvas = [...grid.querySelectorAll('canvas')]
        .find((c) => c.dataset.itemId === pending.id);
      if (canvas) this.startAnimation(canvas, pending);
    }
  }

  /** Refresh chip facet counts in place after a search (5.6). */
  private updateChips56(): void {
    const chips = this.root.querySelector('.ui54-browser-chips');
    if (!chips) return;
    const facets = this.facetCounts56();
    const total = Object.values(facets).reduce((a, b) => a + b, 0);
    for (const btn of chips.querySelectorAll('button')) {
      const cat = (btn as HTMLElement).dataset.category;
      if (cat === 'all') btn.textContent = `الكل (${total})`;
      else if (cat) {
        const name = BROWSER_CATEGORIES.find((c) => c.id === cat)?.nameAr ?? cat;
        btn.textContent = `${name} (${facets[cat as BrowserCategory] ?? 0})`;
      }
    }
  }

  private updateCount(total: number): void {
    const count = this.root.querySelector('.ui54-browser-count');
    if (!count) return;
    const shown = this.chunk?.rendered ?? total;
    count.textContent =
      `${total} عنصراً من ${this.catalog.length}`
      + (shown < total ? ` — يُعرض ${shown} الآن ويُحمَّل الباقي بالتمرير` : '')
      + ` · معاينات حية، كاش ${this.cache.size}/${this.cache.maxEntries}`;
  }

  /** Current DOM window [start, end) of the visible list (5.8). */
  get windowRange58(): { start: number; end: number } {
    return { start: this.windowStart58, end: this.chunk?.rendered ?? 0 };
  }

  private gridCards58(grid: HTMLElement): HTMLElement[] {
    return [...grid.children].filter(
      (c) => !(c as HTMLElement).classList?.contains('ui58-grid-spacer'),
    ) as HTMLElement[];
  }

  private syncSpacer58(grid: HTMLElement): void {
    let spacer = grid.querySelector('.ui58-grid-spacer') as HTMLElement | null;
    if (this.topSpacerPx58 <= 0) { spacer?.remove(); return; }
    if (!spacer) {
      spacer = el('div', 'ui58-grid-spacer');
      spacer.setAttribute('aria-hidden', 'true');
      if (grid.firstChild) (grid.firstChild as HTMLElement).before(spacer);
      else grid.append(spacer);
      this.topObserver58?.observe(spacer);
    }
    spacer.style.height = `${Math.round(this.topSpacerPx58)}px`;
  }

  /** Append the next chunk; trim the front so DOM stays bounded (5.8). */
  advanceChunk(): void {
    if (!this.chunk || this.chunk.done) return;
    const grid = this.root.querySelector('.ui54-browser-grid');
    if (!grid) return;
    const items = this.lastItems56.length === this.chunk.total
      ? this.lastItems56 : this.visibleItems();
    const from = this.chunk.rendered;
    this.chunk.advance();
    for (const item of items.slice(from, this.chunk.rendered)) {
      grid.append(this.card(item));
    }
    // Virtualization cap: at most two chunks of cards live in the DOM.
    const cap = this.chunk.chunkSize * 2;
    let cards = this.gridCards58(grid as HTMLElement);
    while (cards.length > cap && this.windowStart58 < from) {
      const drop = Math.min(this.chunk.chunkSize, cards.length - cap);
      const first = cards[0]!;
      const next = cards[drop];
      const removedPx = next && first
        ? Math.max(0, (next as HTMLElement).offsetTop - (first as HTMLElement).offsetTop)
        : 0;
      for (const c of cards.slice(0, drop)) {
        const canvas = c.querySelector('canvas');
        if (canvas) this.observer?.unobserve(canvas);
        if (this.activeCanvas === canvas) this.stopAnimation();
        c.remove();
      }
      this.windowStart58 += drop;
      this.topSpacerPx58 += removedPx;
      cards = this.gridCards58(grid as HTMLElement);
    }
    this.syncSpacer58(grid as HTMLElement);
    this.updateCount(items.length);
    const more = this.root.querySelector('.ui55-browser-more');
    if (this.chunk.done) {
      if (more && this.sentinelObserver) this.sentinelObserver.unobserve(more);
      more?.remove();
    } else if (more) {
      const btn = more.querySelector('button');
      if (btn) btn.textContent = `عرض المزيد (${this.chunk.remaining} متبقٍ)`;
    }
  }

  /** Scrolling back up restores the previous chunk (5.8). */
  retreatChunk58(): void {
    if (!this.chunk || this.windowStart58 <= 0) return;
    const grid = this.root.querySelector('.ui54-browser-grid') as HTMLElement | null;
    if (!grid) return;
    const items = this.lastItems56.length === this.chunk.total
      ? this.lastItems56 : this.visibleItems();
    const drop = Math.min(this.chunk.chunkSize, this.windowStart58);
    const start = this.windowStart58 - drop;
    const cardsBefore = this.gridCards58(grid);
    const anchorTop = cardsBefore[0]?.offsetTop ?? 0;
    const frag: HTMLElement[] = items.slice(start, this.windowStart58)
      .map((item) => this.card(item));
    const spacer = grid.querySelector('.ui58-grid-spacer');
    if (spacer) spacer.after(...frag);
    else if (grid.firstChild) (grid.firstChild as HTMLElement).before(...frag);
    else grid.append(...frag);
    // Trim the tail back to the cap and shrink the spacer by the height
    // the restored rows actually occupy, keeping scroll position stable.
    let cards = this.gridCards58(grid);
    const cap = this.chunk.chunkSize * 2;
    while (cards.length > cap) {
      const tail = cards[cards.length - 1]!;
      const canvas = tail.querySelector('canvas');
      if (canvas) this.observer?.unobserve(canvas);
      if (this.activeCanvas === canvas) this.stopAnimation();
      tail.remove();
      this.chunk.rendered -= 1;
      cards = this.gridCards58(grid);
    }
    this.windowStart58 = start;
    const restoredPx = Math.max(0, (cardsBefore[0]?.offsetTop ?? anchorTop) - anchorTop);
    this.topSpacerPx58 = Math.max(0, this.topSpacerPx58 - restoredPx);
    if (this.windowStart58 === 0) this.topSpacerPx58 = 0;
    this.syncSpacer58(grid);
    this.updateCount(items.length);
    // The show-more sentinel may need to come back after retreating.
    if (!this.chunk.done && !this.root.querySelector('.ui55-browser-more')) {
      const more = el('div', 'ui55-browser-more');
      const moreBtn = el('button', 'ui55-more-btn',
        `عرض المزيد (${this.chunk.remaining} متبقٍ)`);
      moreBtn.type = 'button';
      moreBtn.addEventListener('click', () => this.advanceChunk());
      more.append(moreBtn);
      grid.after(more);
      if (this.sentinelObserver) this.sentinelObserver.observe(more);
    }
  }

  private paintCard(canvas: HTMLCanvasElement): void {
    const itemId = canvas.dataset.itemId;
    if (!itemId) return;
    const item = this.byId56.get(itemId);
    if (!item) return;
    const key = this.cache.key(item.id);
    const cached = this.cache.get(key);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (cached) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.src = cached;
      return;
    }
    const loader = this.host.shapeImage ?? shapeImageLoader;
    const result = drawBrowserPreview(ctx, item, canvas.width, canvas.height, 0.65, loader);
    if (!result.complete) {
      // 5.6 fix: a sticker PNG is still loading — the labelled fallback
      // must NOT be cached as the preview (it previously was, so shape
      // and template cards kept the placeholder forever). Repaint with
      // the real image when it arrives.
      for (const shapeId of result.pendingShapes) {
        const img = memoizedShapeImage56(loader, shapeId);
        if (img && !shapeImageReady56(img)) {
          const waitKey = `${item.id}:${shapeId}`;
          if (canvas.dataset.pendingShape56 !== waitKey) {
            canvas.dataset.pendingShape56 = waitKey;
            img.addEventListener?.('load', () => {
              delete canvas.dataset.pendingShape56;
              if (canvas.dataset.itemId === item.id) this.paintCard(canvas);
            });
          }
        }
      }
      return;
    }
    try {
      const url = canvas.toDataURL('image/png');
      if (url.startsWith('data:image/png')) this.cache.set(key, url);
    } catch { /* headless canvas without toDataURL: keep live drawing */ }
  }

  private card(item: BrowserItem): HTMLElement {
    const pending = this.session.pendingItem?.id === item.id;
    const card = el('div', pending ? 'ui54-card ui55-card ui55-selected' : 'ui54-card ui55-card');
    card.draggable = true;
    card.tabIndex = 0;
    card.dataset.itemId = item.id;
    card.setAttribute('role', 'listitem');
    card.setAttribute('aria-label',
      `${item.title} — ${item.desc} (انقر للمعاينة، زر تطبيق للتثبيت، أو اسحب إلى التايملاين)`);
    const canvas = el('canvas', 'ui54-card-preview ui55-card-preview');
    canvas.width = 480; canvas.height = 270;
    canvas.dataset.itemId = item.id;
    canvas.setAttribute('aria-hidden', 'true');
    if (this.observer) this.observer.observe(canvas);
    else this.paintCard(canvas);
    const fav = el('button',
      this.favorites.isFavorite(item.id) ? 'ui54-fav ui55-fav active' : 'ui54-fav ui55-fav');
    fav.type = 'button';
    fav.title = 'إضافة/إزالة من المفضلة';
    fav.setAttribute('aria-label', `مفضلة ${item.title}`);
    fav.setAttribute('aria-pressed', String(this.favorites.isFavorite(item.id)));
    fav.append(starIcon(this.favorites.isFavorite(item.id)));
    fav.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const on = this.favorites.toggle(item.id);
      fav.replaceChildren(starIcon(on));
      fav.classList.toggle('active', on);
      fav.setAttribute('aria-pressed', String(on));
      if (this.favoritesOnly && !on) this.renderGrid();
    });
    const previewBtn = el('button', 'ui55-preview-btn', 'معاينة');
    previewBtn.type = 'button';
    previewBtn.title = 'معاينة قبل التطبيق دون تثبيت';
    previewBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.session.preview(item);
      this.render();
    });
    const applyBtn = el('button', 'ui54-apply ui55-apply primary54', 'تطبيق');
    applyBtn.type = 'button';
    applyBtn.title = 'تثبيت العنصر (بعد المعاينة)';
    applyBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.session.preview(item);
      this.session.confirm();
      this.render();
    });
    const actions = el('div', 'ui55-card-actions');
    actions.append(previewBtn, applyBtn);
    const meta = el('small', 'ui55-card-meta', browserItemMeta55(item));
    const title = el('b', 'ui55-card-title', item.title);
    const desc = el('small', 'ui55-card-desc', item.desc);
    card.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      this.session.preview(item);
      this.render();
    });
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.session.preview(item);
        this.render();
      }
    });
    card.addEventListener('pointerenter', () => this.startAnimation(canvas, item));
    card.addEventListener('pointerleave', () => {
      if (this.activeCanvas === canvas) this.stopAnimation();
    });
    card.addEventListener('focus', () => this.startAnimation(canvas, item));
    card.addEventListener('blur', () => {
      if (this.activeCanvas === canvas) this.stopAnimation();
    });
    card.addEventListener('dragstart', (ev) => {
      ev.dataTransfer?.setData(BROWSER_DRAG_MIME, browserDragPayload(item));
      ev.dataTransfer?.setData('text/plain', item.id);
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = 'copy';
        try { ev.dataTransfer.setDragImage(canvas, 24, 24); } catch { /* optional */ }
      }
    });
    card.append(canvas, fav, title, meta, desc, actions);
    return card;
  }

  /**
   * Hover/focus animated preview: redraws the live preview across progress
   * through the item's scene evaluators. One animator at a time; stops on
   * pointer-leave/blur/render and never starts under reduced motion.
   */
  private startAnimation(canvas: HTMLCanvasElement, item: BrowserItem): void {
    if (this.reducedMotion() || !browserItemAnimatable55(item)) return;
    if (typeof requestAnimationFrame === 'undefined') return;
    if (this.activeCanvas === canvas && this.activeAnimator?.isRunning) return;
    this.stopAnimation();
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const animator = new AnimatedPreview55(
      (p) => drawBrowserPreview(ctx, item, canvas.width, canvas.height, p,
        this.host.shapeImage ?? shapeImageLoader),
      () => this.paintCard(canvas),
    );
    this.activeAnimator = animator;
    this.activeCanvas = canvas;
    canvas.classList.add('ui55-animating');
    animator.start();
  }

  private stopAnimation(): void {
    this.activeCanvas?.classList.remove('ui55-animating');
    this.activeAnimator?.stop();
    this.activeAnimator = null;
    this.activeCanvas = null;
  }

  /** Apply a drop payload (from a card drag) against the catalog. */
  handleDrop(dataTransfer: { getData(type: string): string } | null): boolean {
    const item = parseBrowserDrop(dataTransfer, this.catalog);
    if (!item) return false;
    const ok = this.host.apply(item, 'drag');
    if (ok !== false) this.recent.touch(item.id);
    return ok !== false;
  }
}
