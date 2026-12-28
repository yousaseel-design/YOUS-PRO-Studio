// YOUS-PRO Studio 5.5 (path B): premium media library (evolved from 5.4).
// Grid/List view, real thumbnails + waveforms, search/filter/categories,
// virtualized rendering for long lists, and drag-and-drop to the timeline.
// Pure helpers are DOM-free so node tests can import this module; the
// Library54 class only touches the DOM through the container it is given.
// Thumbnails/waveforms come from the host (main.ts owns the caches and the
// yous bridge); this module never invents placeholder media.
import type { MediaAsset } from '../core/model.js';
import type { WaveformResult } from '../shared/ipc.js';

export type LibraryViewMode = 'grid' | 'list';
export type LibraryCategory =
  | 'all' | 'video' | 'audio' | 'image' | 'offline' | 'unsupported';
export type LibrarySort = 'name' | 'newest' | 'size' | 'duration';

export interface LibraryFilters {
  query: string;
  category: LibraryCategory;
  sort: LibrarySort;
  /** 5.5: folder filter ('' / undefined = all folders). */
  folder?: string;
}

export const LIBRARY_VIEW_KEY = 'yous-library54-view-v1';
export const LIBRARY_SORT_KEY = 'yous-library54-sort-v1';
/** Drag payload type the timeline drop handler already understands. */
export const ASSET_DRAG_TYPE = 'application/x-yous-asset';

export const LIBRARY_CATEGORIES: { id: LibraryCategory; nameAr: string }[] = [
  { id: 'all', nameAr: 'الكل' },
  { id: 'video', nameAr: 'فيديو' },
  { id: 'audio', nameAr: 'صوت' },
  { id: 'image', nameAr: 'صورة' },
  { id: 'offline', nameAr: 'غير متصل' },
  { id: 'unsupported', nameAr: 'غير مدعوم' },
];

export function parseLibraryViewMode(value: unknown): LibraryViewMode {
  return value === 'list' ? 'list' : 'grid';
}

export function parseLibrarySort(value: unknown): LibrarySort {
  return value === 'newest' || value === 'size' || value === 'duration'
    ? value : 'name';
}

export function parseLibraryCategory(value: unknown): LibraryCategory {
  const ids = LIBRARY_CATEGORIES.map((c) => c.id);
  return typeof value === 'string' && (ids as string[]).includes(value)
    ? value as LibraryCategory : 'all';
}

export function defaultLibraryFilters(): LibraryFilters {
  return { query: '', category: 'all', sort: 'name' };
}

/**
 * 5.6: Arabic-tolerant search normalization shared by the media library
 * and the Visual Browser. Folds hamza/alef variants (إ أ آ ٱ → ا), ة→ه,
 * ى→ي, ؤ→و, ئ→ي, Persian ی/ک, strips diacritics/tatweel, folds
 * Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩ and ۰۱۲۳…) to Latin, strips Latin
 * accents, and lowercases. So «اجازه», «إجازة» and «إِجَازَة» all match,
 * and «٥٢» finds "52".
 */
export function normalizeArabicSearch56(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[إأآٱا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .trim().toLowerCase();
}

/** One cached Arabic collator (localeCompare rebuilds it per call). */
export const arabicCollator56 = new Intl.Collator('ar');

/** Normalized search haystacks, cached per asset object (signature-checked
 *  so a relinked/renamed asset never serves a stale haystack). */
const assetHaystackCache56 = new WeakMap<MediaAsset, {
  name: string; kind: string; state: string; relPath: string;
  videoCodec: string; audioCodec: string; hay: string;
}>();
function assetHaystack56(asset: MediaAsset): string {
  const cached = assetHaystackCache56.get(asset);
  if (cached && cached.name === asset.name && cached.kind === asset.kind
    && cached.state === asset.state
    && cached.relPath === (asset.relPath ?? '')
    && cached.videoCodec === (asset.probe.videoCodec ?? '')
    && cached.audioCodec === (asset.probe.audioCodec ?? '')) {
    return cached.hay;
  }
  const folder = assetFolder55(asset);
  const kindAr = asset.kind === 'video' ? 'فيديو'
    : asset.kind === 'audio' ? 'صوت' : 'صورة';
  const stateAr = asset.state === 'offline' ? 'غير متصل مفقود'
    : asset.state === 'unsupported' ? 'غير مدعوم' : 'متصل';
  const hay = normalizeArabicSearch56(
    `${asset.name} ${asset.kind} ${kindAr} ${stateAr} ${folder} ${asset.relPath ?? ''} ${asset.probe.videoCodec ?? ''} ${asset.probe.audioCodec ?? ''}`,
  );
  assetHaystackCache56.set(asset, {
    name: asset.name, kind: asset.kind, state: asset.state,
    relPath: asset.relPath ?? '',
    videoCodec: asset.probe.videoCodec ?? '',
    audioCodec: asset.probe.audioCodec ?? '', hay,
  });
  return hay;
}

/**
 * Search (Arabic-normalized, multi-word: every word must match) +
 * category + folder + sort. Haystacks are cached, so repeated searches
 * over thousands of assets stay sub-millisecond per keystroke.
 */
export function filterMediaAssets(
  assets: readonly MediaAsset[], filters: LibraryFilters,
): MediaAsset[] {
  const words = normalizeArabicSearch56(filters.query).split(/\s+/).filter(Boolean);
  const out: MediaAsset[] = [];
  for (const asset of assets) {
    if (filters.folder && assetFolder55(asset) !== filters.folder) continue;
    if (filters.category === 'offline' && asset.state !== 'offline') continue;
    if (filters.category === 'unsupported' && asset.state !== 'unsupported') continue;
    if (filters.category === 'video' || filters.category === 'audio'
      || filters.category === 'image') {
      if (asset.kind !== filters.category) continue;
    }
    if (words.length > 0) {
      const hay = assetHaystack56(asset);
      if (!words.every((word) => hay.includes(word))) continue;
    }
    out.push(asset);
  }
  const byName = (a: MediaAsset, b: MediaAsset) =>
    arabicCollator56.compare(a.name, b.name);
  if (filters.sort === 'newest') out.sort((a, b) => b.mtimeMs - a.mtimeMs || byName(a, b));
  else if (filters.sort === 'size') out.sort((a, b) => b.size - a.size || byName(a, b));
  else if (filters.sort === 'duration') {
    out.sort((a, b) => (b.probe.durationSec ?? 0) - (a.probe.durationSec ?? 0) || byName(a, b));
  } else out.sort(byName);
  return out;
}

export function formatBytes54(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} بايت`;
  const units = ['ك.ب', 'م.ب', 'غ.ب', 'ت.ب'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]!}`;
}

export function formatDuration54(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** One honest metadata line from the asset's real probe data. */
export function assetMetaLine54(asset: MediaAsset): string {
  const kindAr = asset.kind === 'video' ? 'فيديو'
    : asset.kind === 'audio' ? 'صوت' : 'صورة';
  const parts: string[] = [kindAr];
  if (asset.probe.width && asset.probe.height) {
    parts.push(`${asset.probe.width}×${asset.probe.height}`);
  }
  if (asset.probe.durationSec !== undefined) {
    parts.push(formatDuration54(asset.probe.durationSec));
  }
  parts.push(formatBytes54(asset.size));
  if (asset.probe.videoCodec) parts.push(asset.probe.videoCodec);
  if (asset.probe.audioCodec) parts.push(asset.probe.audioCodec);
  if (asset.probe.channels) parts.push(`${asset.probe.channels} قناة`);
  return parts.join(' · ');
}

/**
 * Folder (مجلد) an asset belongs to, from its project-relative path when
 * the host provides one; assets without a path group under «بدون مجلد».
 * The renderer normally receives sanitized assets (no absPath), so this
 * never invents a filesystem location.
 */
export function assetFolder55(asset: MediaAsset): string {
  const rel = (asset.relPath ?? '').replace(/\\/g, '/');
  const slash = rel.lastIndexOf('/');
  if (slash <= 0) return 'بدون مجلد';
  return rel.slice(0, slash);
}

/** Folder groups with counts, largest first (for the folder filter). */
export function libraryFolders55(
  assets: readonly MediaAsset[],
): { folder: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const asset of assets) {
    const folder = assetFolder55(asset);
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([folder, count]) => ({ folder, count }))
    .sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder, 'ar'));
}

export interface MissingMediaInfo55 {
  missing: boolean;
  unsupported: boolean;
  /** Arabic explanation shown on the card, '' when the asset is fine. */
  reasonAr: string;
  canRelink: boolean;
}

/** Missing/unsupported media state, for the unmistakable card treatment. */
export function missingMediaInfo55(asset: MediaAsset): MissingMediaInfo55 {
  if (asset.state === 'offline') {
    return {
      missing: true, unsupported: false, canRelink: true,
      reasonAr: 'وسائط مفقودة — الملف غير موجود في مكانه. أعد ربطه لاستعادة المعاينة والتصدير.',
    };
  }
  if (asset.state === 'unsupported') {
    return {
      missing: false, unsupported: true, canRelink: false,
      reasonAr: 'صيغة غير مدعومة — لا يمكن معاينة هذا الملف أو إضافته إلى التايملاين.',
    };
  }
  return { missing: false, unsupported: false, reasonAr: '', canRelink: false };
}

export function countMissing55(assets: readonly MediaAsset[]): number {
  return assets.filter((a) => a.state === 'offline').length;
}

/** Full honest detail rows for one asset (real probe data only). */
export function assetDetails55(asset: MediaAsset): [string, string][] {
  const rows: [string, string][] = [
    ['الاسم', asset.name],
    ['النوع', KIND_AR[asset.kind]],
    ['الحالة', STATE_AR[asset.state]],
    ['المجلد', assetFolder55(asset)],
    ['الحجم', formatBytes54(asset.size)],
  ];
  if (asset.probe.durationSec !== undefined) {
    rows.push(['المدة', formatDuration54(asset.probe.durationSec)]);
  }
  if (asset.probe.width && asset.probe.height) {
    rows.push(['الدقة', `${asset.probe.width}×${asset.probe.height}`]);
  }
  if (asset.probe.fps && asset.probe.fps.den > 0) {
    const fps = asset.probe.fps.num / asset.probe.fps.den;
    rows.push(['معدل الإطارات', `${Math.round(fps * 100) / 100} fps`]);
  }
  if (asset.probe.container) rows.push(['الحاوية', asset.probe.container]);
  if (asset.probe.videoCodec) rows.push(['ترميز الفيديو', asset.probe.videoCodec]);
  if (asset.probe.audioCodec) rows.push(['ترميز الصوت', asset.probe.audioCodec]);
  if (asset.probe.channels) rows.push(['قنوات الصوت', String(asset.probe.channels)]);
  if (asset.probe.sampleRate) {
    rows.push(['معدل العينة', `${asset.probe.sampleRate} Hz`]);
  }
  if (asset.probe.rotation) rows.push(['الدوران', `${asset.probe.rotation}°`]);
  if (asset.mtimeMs > 0) {
    rows.push(['آخر تعديل', new Date(asset.mtimeMs).toLocaleString('ar')]);
  }
  return rows;
}

/**
 * Bounded LRU cache for thumbnails/waveforms: entry cap plus an optional
 * byte budget (data-URL length), so thousands of assets cannot grow the
 * renderer heap without limit.
 */
export class LruCache55<V> {
  private map = new Map<string, V>();
  private bytes = 0;
  constructor(
    readonly maxEntries = 96,
    readonly maxBytes = 0,
    private sizeOf: (value: V) => number = () => 0,
  ) {}
  get(key: string): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }
  set(key: string, value: V): void {
    const old = this.map.get(key);
    if (old !== undefined) {
      this.bytes -= this.sizeOf(old);
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.bytes += this.sizeOf(value);
    while (this.map.size > 0
      && (this.map.size > this.maxEntries
        || (this.maxBytes > 0 && this.bytes > this.maxBytes))) {
      const first = this.map.keys().next().value!;
      this.bytes -= this.sizeOf(this.map.get(first)!);
      this.map.delete(first);
    }
  }
  has(key: string): boolean { return this.map.has(key); }
  delete(key: string): void {
    const old = this.map.get(key);
    if (old !== undefined) this.bytes -= this.sizeOf(old);
    this.map.delete(key);
  }
  clear(): void { this.map.clear(); this.bytes = 0; }
  get size(): number { return this.map.size; }
  get byteSize(): number { return this.bytes; }
}

/**
 * Virtual window: which items of a uniform-height list/grid to render.
 * `itemHeight` is a row height (grid rows included); `columns` is 1 for a
 * list. Returns [start, end) item indexes, clamped, with overscan.
 */
export function virtualWindow(
  total: number, itemHeight: number, columns: number,
  scrollTop: number, viewportHeight: number, overscan = 4,
): { start: number; end: number } {
  if (total <= 0 || itemHeight <= 0 || columns <= 0) return { start: 0, end: 0 };
  const rows = Math.ceil(total / columns);
  const firstRow = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const lastRow = Math.min(
    rows - 1,
    Math.ceil((scrollTop + viewportHeight) / itemHeight) + overscan,
  );
  return {
    start: firstRow * columns,
    end: Math.min(total, (lastRow + 1) * columns),
  };
}

/** Encode the drag payload the timeline drop handler reads. */
export function dragPayloadForAsset(assetId: string): { type: string; value: string } {
  return { type: ASSET_DRAG_TYPE, value: assetId };
}

/** Decode a drop: returns the asset id when the payload type matches. */
export function parseAssetDrop(
  types: readonly string[], getData: (type: string) => string,
): string | null {
  if (!types.includes(ASSET_DRAG_TYPE)) return null;
  const id = getData(ASSET_DRAG_TYPE).trim();
  return id.length > 0 ? id : null;
}

// ------------------------------------------------------------- rendering
export interface Library54Host {
  getAssets(): MediaAsset[];
  selectedAssetId(): string | null;
  selectAsset(id: string | null): void;
  addAssetToTimeline(assetId: string): void;
  relinkAsset(assetId: string): void;
  ensureProxy(assetId: string): void;
  cancelProxy(assetId: string): void;
  /** Cached thumbnail data URL, if already fetched. */
  cachedThumbnail(assetId: string): string | undefined;
  fetchThumbnail(asset: MediaAsset): Promise<string | null>;
  cachedWaveform(assetId: string): WaveformResult | undefined;
  fetchWaveform(asset: MediaAsset): Promise<WaveformResult | null>;
  /** Proxy badge text for a video asset, or null when none applies. */
  proxyBadge(assetId: string): { text: string; className: string; title?: string } | null;
  /** Proxy action for a video asset: create or cancel, or null. */
  proxyAction(assetId: string): { label: string; title: string; cancel: boolean } | null;
  status(message: string, isError?: boolean): void;
}

const KIND_AR: Record<MediaAsset['kind'], string> = {
  video: 'فيديو', audio: 'صوت', image: 'صورة',
};
const STATE_AR: Record<MediaAsset['state'], string> = {
  online: 'متصل', offline: 'غير متصل', unsupported: 'غير مدعوم',
};

const LIST_ROW_H = 96;
const GRID_COL_W = 208;
const GRID_ROW_H = 248;

function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS55 = 'http://www.w3.org/2000/svg';

/** Inline SVG icons (no emoji-as-icon): broken link / play triangle. */
function libIcon55(kind: 'missing' | 'play' | 'audio' | 'image'): SVGElement {
  const svg = (document.createElementNS ? document.createElementNS(SVG_NS55, 'svg') : document.createElement('svg')) as unknown as SVGElement;
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', kind === 'play' ? '18' : '30');
  svg.setAttribute('height', kind === 'play' ? '18' : '30');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ui55-icon', `ui55-icon-${kind}`);
  const path = (document.createElementNS ? document.createElementNS(SVG_NS55, 'path') : document.createElement('path')) as unknown as SVGElement;
  const d = kind === 'play'
    ? 'M8 5v14l11-7z'
    : kind === 'audio'
      ? 'M4 10v4h3l5 4V6l-5 4H4zm12.5 2a3.5 3.5 0 0 0-2-3.15v6.3a3.5 3.5 0 0 0 2-3.15z'
      : kind === 'image'
        ? 'M4 5h16v14H4zM4 16l5-5 3 3 3-3 5 5M8.5 8.5h.01'
        : 'M10.6 13.4a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1.5 1.5M13.4 10.6a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1.5-1.5M4 4l16 16';
  path.setAttribute('d', d);
  path.setAttribute('fill', kind === 'play' || kind === 'audio' ? 'currentColor' : 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function drawWaveform(
  canvas: HTMLCanvasElement, wave: WaveformResult,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const peaks = wave.peaks;
  if (peaks.length === 0) return;
  const mid = h / 2;
  // Center line, then real peak bars (min..max per bucket).
  ctx.fillStyle = 'rgba(154,161,181,0.35)';
  ctx.fillRect(0, mid, w, 1);
  ctx.fillStyle = '#4f8cff';
  const step = w / peaks.length;
  for (let i = 0; i < peaks.length; i++) {
    const p = peaks[i]!;
    const top = mid - Math.max(1, p.max * mid);
    const height = Math.max(1, (p.max - p.min) * mid);
    ctx.fillRect(i * step, top, Math.max(1, step - 0.5), height);
  }
}

/**
 * Virtualized media grid/list. Only the visible window (+overscan) is in
 * the DOM, so 2000+ assets stay fast; thumbnails and waveforms load lazily
 * per visible asset through the host.
 */
export class Library54 {
  private container: HTMLElement;
  private host: Library54Host;
  private viewMode: LibraryViewMode;
  private filters: LibraryFilters;
  private items: MediaAsset[] = [];
  private columns = 1;
  private raf = 0;
  /** Bounded LRU caches: thousands of assets stay within a fixed budget. */
  private thumbCache = new LruCache55<string>(96, 12 * 1024 * 1024, (v) => v.length);
  private waveCache = new LruCache55<WaveformResult>(64);
  private pendingThumbs = new Set<string>();
  private pendingWaves = new Set<string>();
  private toolbarEl: HTMLElement | null = null;
  private toolbarSignature = '';
  private toolbarAssetsRef: MediaAsset[] | null = null;
  private detailsEl: HTMLElement | null = null;
  private detailsAssetId: string | null = null;
  /** 5.6: signature of the last rendered window; scrolls that stay inside
   *  the same window skip the DOM rebuild entirely. */
  private windowSignature = '';
  /** Bumped when a thumbnail/waveform arrives so the window repaints. */
  private mediaVersion56 = 0;

  constructor(container: HTMLElement, host: Library54Host) {
    this.container = container;
    this.host = host;
    let storedView: unknown = null;
    let storedSort: unknown = null;
    try {
      storedView = localStorage.getItem(LIBRARY_VIEW_KEY);
      storedSort = localStorage.getItem(LIBRARY_SORT_KEY);
    } catch { /* storage unavailable: defaults */ }
    this.viewMode = parseLibraryViewMode(storedView);
    this.filters = { ...defaultLibraryFilters(), sort: parseLibrarySort(storedSort) };
    this.container.classList.add('lib54-virtual');
    this.container.addEventListener('scroll', () => {
      if (this.raf) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        this.renderWindow();
      });
    });
  }

  get view(): LibraryViewMode { return this.viewMode; }
  get currentFilters(): LibraryFilters { return { ...this.filters }; }

  setViewMode(mode: LibraryViewMode): void {
    this.viewMode = mode;
    try { localStorage.setItem(LIBRARY_VIEW_KEY, mode); } catch { /* ignore */ }
    this.render(true);
  }

  setFilters(patch: Partial<LibraryFilters>): void {
    const next = { ...this.filters, ...patch };
    const changed = next.query !== this.filters.query
      || next.category !== this.filters.category
      || next.sort !== this.filters.sort
      || (next.folder ?? '') !== (this.filters.folder ?? '');
    this.filters = next;
    if (patch.sort) {
      try { localStorage.setItem(LIBRARY_SORT_KEY, next.sort); } catch { /* ignore */ }
    }
    // Scroll resets only when the filter actually changed; plain re-renders
    // (proxy status, selection) keep the scroll position.
    this.render(changed);
  }

  /** Recompute the filtered list and render the visible window. */
  render(resetScroll = false): void {
    this.items = filterMediaAssets(this.host.getAssets(), this.filters);
    this.container.classList.toggle('lib54-grid-mode', this.viewMode === 'grid');
    this.container.classList.toggle('lib54-list-mode', this.viewMode === 'list');
    // Host-driven renders always repaint (proxy badges/selection may have
    // changed); only scroll-driven renders may skip an unchanged window.
    this.renderWindow(resetScroll, true);
  }

  /** Re-render visible rows only (e.g. after a thumbnail arrived). */
  refreshVisible(): void { this.renderWindow(false, true); }

  private rowHeight(): number {
    return this.viewMode === 'grid' ? GRID_ROW_H : LIST_ROW_H;
  }

  private computeColumns(): number {
    if (this.viewMode === 'list') return 1;
    const width = this.container.clientWidth || GRID_COL_W;
    return Math.max(1, Math.floor(width / GRID_COL_W));
  }

  /** Folder/sort/missing toolbar, built once and refreshed on data change. */
  private ensureToolbar(): HTMLElement {
    const assets = this.host.getAssets();
    const filterKey = `${this.filters.folder ?? ''}#${this.filters.sort}#${this.filters.category}`;
    if (this.toolbarEl && assets === this.toolbarAssetsRef
      && this.toolbarSignature.endsWith(`#${filterKey}`)) {
      return this.toolbarEl;
    }
    this.toolbarAssetsRef = assets;
    const folders = libraryFolders55(assets);
    const missing = countMissing55(assets);
    const signature = `${folders.map((f) => `${f.folder}:${f.count}`).join('|')}#${missing}#${this.filters.folder ?? ''}#${this.filters.sort}#${this.filters.category}`;
    if (this.toolbarEl && signature === this.toolbarSignature) return this.toolbarEl;
    this.toolbarSignature = signature;
    const bar = makeEl('div', 'lib55-toolbar');
    bar.style.position = 'sticky';
    bar.style.top = '0';
    bar.style.zIndex = '6';
    const folderSelect = makeEl('select', 'lib55-folder-select');
    folderSelect.setAttribute('aria-label', 'تصفية حسب المجلد');
    const allOpt = makeEl('option', undefined, `كل المجلدات (${assets.length})`);
    allOpt.value = '';
    folderSelect.append(allOpt);
    for (const { folder, count } of folders) {
      const opt = makeEl('option', undefined, `${folder} (${count})`);
      opt.value = folder;
      folderSelect.append(opt);
    }
    folderSelect.value = this.filters.folder ?? '';
    folderSelect.addEventListener('change', () => {
      this.setFilters({ folder: folderSelect.value });
    });
    const sortSelect = makeEl('select', 'lib55-sort-select');
    sortSelect.setAttribute('aria-label', 'فرز الوسائط');
    const sortOptions: [LibrarySort, string][] = [
      ['name', 'فرز: الاسم'], ['newest', 'فرز: الأحدث'],
      ['size', 'فرز: الحجم'], ['duration', 'فرز: المدة'],
    ];
    for (const [value, text] of sortOptions) {
      const opt = makeEl('option', undefined, text);
      opt.value = value;
      sortSelect.append(opt);
    }
    sortSelect.value = this.filters.sort;
    sortSelect.addEventListener('change', () => {
      this.setFilters({ sort: parseLibrarySort(sortSelect.value) });
    });
    bar.append(folderSelect, sortSelect);
    if (missing > 0) {
      const missingBtn = makeEl('button',
        this.filters.category === 'offline' ? 'lib55-missing-btn active' : 'lib55-missing-btn',
        `وسائط مفقودة (${missing})`);
      missingBtn.type = 'button';
      missingBtn.title = 'عرض الوسائط المفقودة فقط لإعادة ربطها';
      missingBtn.setAttribute('aria-pressed', String(this.filters.category === 'offline'));
      missingBtn.addEventListener('click', () => {
        this.setFilters({
          category: this.filters.category === 'offline' ? 'all' : 'offline',
        });
      });
      bar.append(missingBtn);
    }
    if (this.toolbarEl?.parentElement === this.container) {
      this.toolbarEl.replaceWith(bar);
    }
    this.toolbarEl = bar;
    return bar;
  }

  /** Asset details popover (sticky at the bottom of the scroll area). */
  private showDetails(asset: MediaAsset): void {
    this.closeDetails();
    this.detailsAssetId = asset.id;
    const box = makeEl('div', 'lib55-details');
    box.style.position = 'sticky';
    box.style.bottom = '8px';
    box.style.zIndex = '7';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', `تفاصيل ${asset.name}`);
    const head = makeEl('div', 'lib55-details-head');
    head.append(makeEl('b', undefined, asset.name));
    const close = makeEl('button', 'lib55-details-close', 'إغلاق');
    close.type = 'button';
    close.addEventListener('click', () => this.closeDetails());
    head.append(close);
    box.append(head);
    const info = missingMediaInfo55(asset);
    if (info.reasonAr) box.append(makeEl('p', 'lib55-missing-reason', info.reasonAr));
    const table = makeEl('dl', 'lib55-details-grid');
    for (const [label, value] of assetDetails55(asset)) {
      table.append(makeEl('dt', undefined, label), makeEl('dd', undefined, value));
    }
    box.append(table);
    const actions = makeEl('div', 'asset-actions');
    if (info.canRelink) {
      const relinkBtn = makeEl('button', 'lib55-relink primary54', 'إعادة ربط الملف');
      relinkBtn.type = 'button';
      relinkBtn.addEventListener('click', () => this.host.relinkAsset(asset.id));
      actions.append(relinkBtn);
    }
    const addBtn = makeEl('button', undefined, '+ إضافة للتايملاين');
    addBtn.type = 'button';
    addBtn.disabled = asset.state === 'unsupported';
    addBtn.addEventListener('click', () => this.host.addAssetToTimeline(asset.id));
    actions.append(addBtn);
    box.append(actions);
    this.detailsEl = box;
    this.container.append(box);
  }

  private closeDetails(): void {
    this.detailsEl?.remove();
    this.detailsEl = null;
    this.detailsAssetId = null;
  }

  private renderWindow(resetScroll = false, force = false): void {
    if (resetScroll) this.container.scrollTop = 0;
    const total = this.items.length;
    const toolbar = this.ensureToolbar();
    let spacerEl = this.container.querySelector<HTMLElement>(':scope > .lib54-spacer');
    if (!spacerEl) {
      // First render (or after an empty state): toolbar + spacer (+details).
      const details = this.detailsEl;
      this.container.replaceChildren(toolbar);
      spacerEl = makeEl('div', 'lib54-spacer');
      this.container.append(spacerEl);
      if (details) this.container.append(details);
    } else if (toolbar.parentElement !== this.container) {
      spacerEl.before(toolbar);
    }
    if (total === 0) {
      this.windowSignature = '';
      spacerEl.style.height = 'auto';
      spacerEl.replaceChildren(
        makeEl('div', 'empty-note', 'لا وسائط مطابقة.\nاستورد ملفات أو أفلتها هنا لبدء المونتاج.'),
      );
      return;
    }
    this.columns = this.computeColumns();
    const rowH = this.rowHeight();
    const rows = Math.ceil(total / this.columns);
    const toolbarH = toolbar.offsetHeight || 0;
    const win = virtualWindow(
      total, rowH, this.columns,
      Math.max(0, this.container.scrollTop - toolbarH),
      this.container.clientHeight || 400,
    );
    spacerEl.style.height = `${rows * rowH}px`;
    // 5.6: a scroll that stays inside the same rendered window (same
    // items, selection, view, media version) must not rebuild the DOM —
    // previously every scroll frame rebuilt every visible card.
    const signature = `${win.start}:${win.end}:${this.columns}:${this.viewMode}`
      + `:${this.host.selectedAssetId() ?? ''}:${this.mediaVersion56}`
      + `:${this.items[win.start]?.id ?? ''}:${this.items[win.end - 1]?.id ?? ''}:${total}`;
    if (!force && signature === this.windowSignature
      && spacerEl.children.length > 0) {
      return;
    }
    this.windowSignature = signature;
    // Remove rows outside the window; rebuild the window.
    spacerEl.replaceChildren();
    for (let i = win.start; i < win.end; i++) {
      const asset = this.items[i]!;
      const rowIndex = Math.floor(i / this.columns);
      const colIndex = i % this.columns;
      const node = this.viewMode === 'grid'
        ? this.buildGridCard(asset) : this.buildListRow(asset);
      node.style.top = `${rowIndex * rowH}px`;
      node.style.height = `${rowH}px`;
      if (this.viewMode === 'grid') {
        node.style.left = `${colIndex * (100 / this.columns)}%`;
        node.style.width = `${100 / this.columns}%`;
      }
      spacerEl.append(node);
    }
  }

  private wireCommon(
    node: HTMLElement, asset: MediaAsset, selected: boolean,
  ): void {
    node.classList.toggle('selected', selected);
    const info = missingMediaInfo55(asset);
    node.classList.toggle('lib55-missing', info.missing);
    node.classList.toggle('lib55-unsupported', info.unsupported);
    node.draggable = asset.state !== 'unsupported';
    node.tabIndex = 0;
    node.title = info.missing
      ? 'وسائط مفقودة — استخدم «إعادة ربط» لاستعادة الملف'
      : 'انقر للمعاينة — اسحب إلى التايملاين — نقر مزدوج للإضافة عند المؤشر';
    node.setAttribute('aria-label', `${asset.name} — ${assetMetaLine54(asset)}`);
    node.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      this.host.selectAsset(asset.id);
    });
    node.addEventListener('dblclick', () => this.host.addAssetToTimeline(asset.id));
    node.addEventListener('keydown', (ev) => {
      if ((ev.target as HTMLElement).closest('button, select, input')) return;
      if (ev.key === 'Enter' && ev.shiftKey) {
        ev.preventDefault();
        this.host.addAssetToTimeline(asset.id);
      } else if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.host.selectAsset(asset.id);
      }
    });
    node.addEventListener('dragstart', (ev) => {
      const payload = dragPayloadForAsset(asset.id);
      ev.dataTransfer?.setData(payload.type, payload.value);
      ev.dataTransfer?.setData('text/plain', payload.value);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
    });
  }

  private thumbElement(asset: MediaAsset): HTMLElement {
    const info = missingMediaInfo55(asset);
    if (info.missing || info.unsupported) {
      const wrap = makeEl('div',
        info.missing ? 'lib54-thumb lib55-thumb-missing' : 'lib54-thumb lib55-thumb-unsupported');
      wrap.append(libIcon55('missing'));
      wrap.append(makeEl('span', 'lib55-missing-label',
        info.missing ? 'وسائط مفقودة' : 'صيغة غير مدعومة'));
      wrap.setAttribute('role', 'img');
      wrap.setAttribute('aria-label', info.reasonAr);
      return wrap;
    }
    const cached = this.thumbCache.get(asset.id)
      ?? this.host.cachedThumbnail(asset.id);
    if (cached) this.thumbCache.set(asset.id, cached);
    if (asset.kind === 'video' || asset.kind === 'image') {
      const wrap = makeEl('div', 'lib54-thumb lib55-thumb');
      if (cached) {
        const img = makeEl('img', 'lib54-thumb-img');
        img.src = cached;
        img.alt = '';
        img.loading = 'lazy';
        wrap.append(img);
      } else {
        wrap.append(libIcon55(asset.kind === 'video' ? 'play' : 'image'));
        wrap.append(makeEl('span', 'lib54-thumb-ph', KIND_AR[asset.kind]));
        if (!this.pendingThumbs.has(asset.id)) {
          this.pendingThumbs.add(asset.id);
          void this.host.fetchThumbnail(asset).then((url) => {
            if (url) {
              this.thumbCache.set(asset.id, url);
              this.mediaVersion56 += 1;
              this.refreshVisible();
            }
          }).catch(() => undefined).finally(() => {
            this.pendingThumbs.delete(asset.id);
          });
        }
      }
      if (asset.kind === 'video') {
        const play = makeEl('span', 'lib55-play-badge');
        play.append(libIcon55('play'));
        wrap.append(play);
      }
      if (asset.probe.durationSec !== undefined) {
        wrap.append(makeEl('span', 'lib55-thumb-badge lib55-duration-badge',
          formatDuration54(asset.probe.durationSec)));
      }
      if (asset.probe.width && asset.probe.height) {
        wrap.append(makeEl('span', 'lib55-thumb-badge lib55-res-badge',
          `${asset.probe.width}×${asset.probe.height}`));
      }
      return wrap;
    }
    const wrap = makeEl('div', 'lib54-thumb lib54-thumb-kind lib55-thumb-audio');
    wrap.append(libIcon55('audio'));
    wrap.append(makeEl('span', 'lib54-thumb-ph', KIND_AR[asset.kind]));
    if (asset.probe.durationSec !== undefined) {
      wrap.append(makeEl('span', 'lib55-thumb-badge lib55-duration-badge',
        formatDuration54(asset.probe.durationSec)));
    }
    return wrap;
  }

  private waveformElement(asset: MediaAsset): HTMLElement | null {
    if (asset.kind !== 'audio' || asset.state !== 'online') return null;
    const wrap = makeEl('div', 'lib54-wave lib55-wave');
    const cached = this.waveCache.get(asset.id) ?? this.host.cachedWaveform(asset.id);
    if (cached) {
      this.waveCache.set(asset.id, cached);
      const canvas = makeEl('canvas', 'lib54-wave-canvas lib55-wave-canvas');
      canvas.width = 360;
      canvas.height = 52;
      canvas.setAttribute('aria-label', `موجة صوتية: ${asset.name}`);
      wrap.append(canvas);
      requestAnimationFrame(() => drawWaveform(canvas, cached));
      return wrap;
    }
    if (!this.pendingWaves.has(asset.id)) {
      this.pendingWaves.add(asset.id);
      void this.host.fetchWaveform(asset).then((wave) => {
        if (wave) {
          this.waveCache.set(asset.id, wave);
          this.mediaVersion56 += 1;
          this.refreshVisible();
        }
      }).catch(() => undefined).finally(() => {
        this.pendingWaves.delete(asset.id);
      });
    }
    wrap.append(makeEl('span', 'lib54-wave-ph', 'جارٍ تحميل الموجة…'));
    return wrap;
  }

  private actionButtons(asset: MediaAsset): HTMLElement {
    const actions = makeEl('div', 'asset-actions');
    const addBtn = makeEl('button', undefined, '+ إضافة للتايملاين');
    addBtn.type = 'button';
    addBtn.title = 'إضافة عند المؤشر على أول مسار مناسب';
    addBtn.setAttribute('aria-label', `إضافة ${asset.name} إلى التايملاين`);
    addBtn.disabled = asset.state === 'unsupported';
    if (asset.state === 'unsupported') addBtn.title = 'صيغة غير مدعومة';
    addBtn.addEventListener('click', () => this.host.addAssetToTimeline(asset.id));
    actions.append(addBtn);
    const detailsBtn = makeEl('button', 'lib55-details-btn', 'تفاصيل');
    detailsBtn.type = 'button';
    detailsBtn.title = 'مدة ودقة وحجم وترميز الوسيط';
    detailsBtn.setAttribute('aria-label', `تفاصيل ${asset.name}`);
    detailsBtn.addEventListener('click', () => {
      if (this.detailsAssetId === asset.id) this.closeDetails();
      else this.showDetails(asset);
    });
    actions.append(detailsBtn);
    if (asset.state === 'offline') {
      const relinkBtn = makeEl('button', 'lib55-relink primary54', 'إعادة ربط');
      relinkBtn.type = 'button';
      relinkBtn.title = 'اختيار الملف من جديد';
      relinkBtn.setAttribute('aria-label', `إعادة ربط ${asset.name}`);
      relinkBtn.addEventListener('click', () => this.host.relinkAsset(asset.id));
      actions.append(relinkBtn);
    }
    const proxy = this.host.proxyAction(asset.id);
    if (proxy) {
      const proxyBtn = makeEl('button', undefined, proxy.label);
      proxyBtn.type = 'button';
      proxyBtn.title = proxy.title;
      proxyBtn.setAttribute('aria-label', `${proxy.label} — ${asset.name}`);
      proxyBtn.addEventListener('click', () => {
        if (proxy.cancel) this.host.cancelProxy(asset.id);
        else this.host.ensureProxy(asset.id);
      });
      actions.append(proxyBtn);
    }
    return actions;
  }

  private nameLine(asset: MediaAsset): HTMLElement {
    const nameLine = makeEl('div', 'asset-name', asset.name);
    const badge = makeEl('span', `badge ${asset.state}`, STATE_AR[asset.state]);
    nameLine.append(badge);
    const proxy = this.host.proxyBadge(asset.id);
    if (proxy) {
      const proxyBadge = makeEl('span', `badge ${proxy.className}`, proxy.text);
      if (proxy.title) proxyBadge.title = proxy.title;
      nameLine.append(proxyBadge);
    }
    return nameLine;
  }

  private buildGridCard(asset: MediaAsset): HTMLElement {
    const card = makeEl('div', 'lib54-card');
    card.append(this.thumbElement(asset));
    const wave = this.waveformElement(asset);
    if (wave) card.append(wave);
    card.append(this.nameLine(asset));
    card.append(makeEl('div', 'asset-meta', assetMetaLine54(asset)));
    const info = missingMediaInfo55(asset);
    if (info.reasonAr) card.append(makeEl('div', 'lib55-missing-reason', info.reasonAr));
    card.append(this.actionButtons(asset));
    this.wireCommon(card, asset, this.host.selectedAssetId() === asset.id);
    return card;
  }

  private buildListRow(asset: MediaAsset): HTMLElement {
    const row = makeEl('div', 'asset-row lib54-row');
    const thumb = this.thumbElement(asset);
    thumb.classList.add('lib54-row-thumb');
    row.append(thumb);
    const wave = this.waveformElement(asset);
    const body = makeEl('div', 'lib54-row-body');
    body.append(this.nameLine(asset));
    body.append(makeEl('div', 'asset-meta', assetMetaLine54(asset)));
    const info = missingMediaInfo55(asset);
    if (info.reasonAr) body.append(makeEl('div', 'lib55-missing-reason', info.reasonAr));
    if (wave) body.append(wave);
    row.append(body, this.actionButtons(asset));
    this.wireCommon(row, asset, this.host.selectedAssetId() === asset.id);
    return row;
  }
}
