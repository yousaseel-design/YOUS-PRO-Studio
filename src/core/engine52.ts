/**
 * YOUS-PRO Studio 5.2 — pure engine/performance helpers: byte-bounded LRU
 * cache, object pooling, proxy scaling for 4K sources, memory-bounded
 * export chunking, VRAM estimation, cooperative cancellation / time-sliced
 * work, and adaptive preview scaling. No I/O, no DOM, no timers except an
 * injectable yield, so every piece is unit-testable and shared by preview
 * and export (preview/export parity starts with shared budgets).
 */

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

// ===========================================================================
// Byte-bounded LRU cache
// ===========================================================================

export interface LruStats52 {
  hits: number;
  misses: number;
  evictions: number;
  rejectedOversize: number;
  bytes: number;
  entries: number;
}

/**
 * LRU cache bounded by total bytes *and* entry count (frame/texture caches
 * blow up by bytes, metadata caches by count — bound both). `get` promotes,
 * `peek` does not. An item larger than the whole budget is rejected rather
 * than flushing everything else. Optional `onEvict` lets the owner release
 * GPU/native resources for evicted values.
 */
export class ByteLruCache52<V> {
  private readonly map = new Map<string, { value: V; bytes: number }>();
  private bytesTotal = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private rejectedOversize = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly maxEntries: number = 512,
    private readonly onEvict?: (key: string, value: V) => void,
  ) {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
      throw new RangeError('ByteLruCache52: maxBytes must be positive');
    }
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new RangeError('ByteLruCache52: maxEntries must be an integer >= 1');
    }
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    // Promote to most-recently-used (Map keeps insertion order).
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  peek(key: string): V | undefined {
    return this.map.get(key)?.value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  /**
   * Insert/replace. Returns false (storing nothing, evicting nothing) when
   * the item alone exceeds the byte budget.
   */
  set(key: string, value: V, bytes: number): boolean {
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new RangeError('ByteLruCache52.set: bytes must be finite and >= 0');
    }
    if (bytes > this.maxBytes) {
      this.rejectedOversize++;
      return false;
    }
    const existing = this.map.get(key);
    if (existing) {
      this.bytesTotal -= existing.bytes;
      this.map.delete(key);
    }
    this.map.set(key, { value, bytes });
    this.bytesTotal += bytes;
    while (this.bytesTotal > this.maxBytes || this.map.size > this.maxEntries) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      // Never evict the entry we just inserted (it fits by the check above,
      // so the loop must reach it only if it is the sole entry).
      if (oldest.value === key && this.map.size === 1) break;
      this.evictKey(oldest.value);
    }
    return true;
  }

  delete(key: string): boolean {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.map.delete(key);
    this.bytesTotal -= entry.bytes;
    return true;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, entry] of this.map) this.onEvict(key, entry.value);
    }
    this.map.clear();
    this.bytesTotal = 0;
  }

  private evictKey(key: string): void {
    const entry = this.map.get(key);
    if (!entry) return;
    this.map.delete(key);
    this.bytesTotal -= entry.bytes;
    this.evictions++;
    this.onEvict?.(key, entry.value);
  }

  /** Keys from least- to most-recently used. */
  keysOldestFirst(): string[] {
    return [...this.map.keys()];
  }

  stats(): LruStats52 {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      rejectedOversize: this.rejectedOversize,
      bytes: this.bytesTotal,
      entries: this.map.size,
    };
  }
}

// ===========================================================================
// Object pool (reuse frame buffers / scratch objects, bounded)
// ===========================================================================

export interface PoolStats52 {
  created: number;
  reused: number;
  released: number;
  droppedOverflow: number;
  inUse: number;
  idle: number;
}

/**
 * Bounded pool: `acquire` reuses an idle object or creates one, `release`
 * resets and keeps it for reuse up to `maxIdle` (overflow is dropped for
 * GC). Double-release and releasing foreign objects are ignored, so a
 * buggy caller cannot corrupt the pool.
 */
export class ObjectPool52<T> {
  private readonly idle: T[] = [];
  private readonly inUseSet = new Set<T>();
  private created = 0;
  private reused = 0;
  private released = 0;
  private droppedOverflow = 0;

  constructor(
    private readonly factory: () => T,
    private readonly reset: (obj: T) => void = () => undefined,
    private readonly maxIdle: number = 32,
  ) {
    if (!Number.isInteger(maxIdle) || maxIdle < 0) {
      throw new RangeError('ObjectPool52: maxIdle must be an integer >= 0');
    }
  }

  acquire(): T {
    const pooled = this.idle.pop();
    let obj: T;
    if (pooled !== undefined) {
      obj = pooled;
      this.reused++;
    } else {
      obj = this.factory();
      this.created++;
    }
    this.inUseSet.add(obj);
    return obj;
  }

  release(obj: T): void {
    if (!this.inUseSet.delete(obj)) return; // double/foreign release: ignore
    this.released++;
    this.reset(obj);
    if (this.idle.length < this.maxIdle) this.idle.push(obj);
    else this.droppedOverflow++;
  }

  /** Drop all idle objects (e.g. on project close / memory pressure). */
  drain(): void {
    this.idle.length = 0;
  }

  stats(): PoolStats52 {
    return {
      created: this.created,
      reused: this.reused,
      released: this.released,
      droppedOverflow: this.droppedOverflow,
      inUse: this.inUseSet.size,
      idle: this.idle.length,
    };
  }
}

// ===========================================================================
// Proxy scaling (4K -> editing proxy)
// ===========================================================================

export interface ProxyPlan52 {
  width: number;
  height: number;
  /** Applied scale (<= 1 unless allowUpscale). */
  scale: number;
  /** True when the source already fits and no proxy is needed. */
  isNative: boolean;
  /** RGBA8 bytes for one decoded proxy frame. */
  frameBytes: number;
  /** Suggested proxy video bitrate (bits/sec) for a visually clean proxy. */
  suggestedBitrateBps: number;
}

const evenDown = (v: number): number => Math.max(2, Math.floor(v / 2) * 2);

/**
 * Plan a proxy size: fit the source inside a max long-edge / max height /
 * max pixel budget (whichever binds first), never upscale by default, and
 * round dimensions down to even numbers (H.264/VP9 chroma subsampling).
 * Defaults target a 1920 long edge, so 3840x2160 -> 1920x1080 (1/2) and
 * 7680x4320 -> 1920x1080 (1/4).
 */
export function planProxy52(
  sourceWidth: number,
  sourceHeight: number,
  options: {
    maxLongEdge?: number;
    maxHeight?: number;
    maxPixels?: number;
    allowUpscale?: boolean;
    fps?: number;
  } = {},
): ProxyPlan52 {
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight)
    || sourceWidth < 2 || sourceHeight < 2) {
    throw new RangeError('planProxy52: source dimensions must be >= 2');
  }
  const maxLongEdge = options.maxLongEdge ?? 1920;
  const maxHeight = options.maxHeight ?? Infinity;
  const maxPixels = options.maxPixels ?? Infinity;
  if (!(maxLongEdge >= 2) || !(maxHeight >= 2) || !(maxPixels >= 4)) {
    throw new RangeError('planProxy52: limits are too small');
  }
  let scale = Math.min(
    maxLongEdge / Math.max(sourceWidth, sourceHeight),
    maxHeight / sourceHeight,
    Math.sqrt(maxPixels / (sourceWidth * sourceHeight)),
  );
  if (!options.allowUpscale) scale = Math.min(1, scale);
  const isNative = scale >= 1;
  const width = isNative && !options.allowUpscale
    ? evenDown(sourceWidth)
    : evenDown(sourceWidth * scale);
  const height = isNative && !options.allowUpscale
    ? evenDown(sourceHeight)
    : evenDown(sourceHeight * scale);
  const fps = options.fps ?? 30;
  // ~0.12 bits/pixel/frame is a clean editing proxy for H.264; floor it so
  // tiny proxies stay watchable, cap it so 1080p proxies stay light.
  const bitrate = clamp(
    Math.round(width * height * fps * 0.12), 800_000, 25_000_000,
  );
  return {
    width,
    height,
    scale: width / sourceWidth,
    isNative,
    frameBytes: width * height * 4,
    suggestedBitrateBps: bitrate,
  };
}

/** Named proxy presets (long-edge targets) for the settings UI. */
export const PROXY_PRESETS52 = [
  { id: 'full', nameAr: 'كامل (بدون بروكسي)', maxLongEdge: Infinity },
  { id: 'half', nameAr: 'نصف (1920)', maxLongEdge: 1920 },
  { id: 'quarter', nameAr: 'ربع (1280)', maxLongEdge: 1280 },
  { id: 'eighth', nameAr: 'ثُمن (854)', maxLongEdge: 854 },
] as const;

// ===========================================================================
// Export chunking under a memory budget
// ===========================================================================

export interface ExportChunk52 {
  index: number;
  startFrame: number;
  /** Exclusive end frame. */
  endFrame: number;
  frames: number;
  estimatedBytes: number;
}

export interface ExportChunkPlan52 {
  chunks: ExportChunk52[];
  framesPerChunk: number;
  bytesPerFrame: number;
  totalFrames: number;
}

/**
 * Split an export into chunks that each fit a memory budget, so long/4K
 * exports stream instead of accumulating frames. Bytes per frame defaults
 * to RGBA8 x (layers + 1 accumulator) — the compositor ping-pongs two
 * framebuffers and holds one source texture per visible layer. Chunks
 * cover [0, totalFrames) exactly, in order, with no gaps or overlaps.
 */
export function planExportChunks52(input: {
  totalFrames: number;
  width: number;
  height: number;
  memoryBudgetBytes: number;
  /** Visible layers held simultaneously (default 4). */
  layers?: number;
  bytesPerPixel?: number;
  maxChunkFrames?: number;
  minChunkFrames?: number;
}): ExportChunkPlan52 {
  const { totalFrames, width, height, memoryBudgetBytes } = input;
  if (!Number.isInteger(totalFrames) || totalFrames < 0) {
    throw new RangeError('planExportChunks52: totalFrames must be an integer >= 0');
  }
  if (!(width >= 1) || !(height >= 1) || !(memoryBudgetBytes > 0)) {
    throw new RangeError('planExportChunks52: size and budget must be positive');
  }
  const layers = input.layers ?? 4;
  const bytesPerPixel = input.bytesPerPixel ?? 4;
  if (!(layers >= 0) || !(bytesPerPixel > 0)) {
    throw new RangeError('planExportChunks52: layers/bytesPerPixel are invalid');
  }
  const bytesPerFrame = Math.ceil(width * height * bytesPerPixel * (layers + 1));
  const minChunk = Math.max(1, Math.floor(input.minChunkFrames ?? 1));
  const maxChunk = Math.max(minChunk, Math.floor(input.maxChunkFrames ?? 1800));
  const byBudget = Math.floor(memoryBudgetBytes / bytesPerFrame);
  const framesPerChunk = clamp(byBudget, minChunk, maxChunk);
  const chunks: ExportChunk52[] = [];
  for (let start = 0, index = 0; start < totalFrames; start += framesPerChunk, index++) {
    const end = Math.min(totalFrames, start + framesPerChunk);
    chunks.push({
      index,
      startFrame: start,
      endFrame: end,
      frames: end - start,
      estimatedBytes: (end - start) * bytesPerFrame,
    });
  }
  return { chunks, framesPerChunk, bytesPerFrame, totalFrames };
}

// ===========================================================================
// VRAM estimation
// ===========================================================================

export interface VramLayer52 {
  width: number;
  height: number;
  /** Bytes per pixel (RGBA8 = 4, RGBA16F = 8). Default 4. */
  bytesPerPixel?: number;
  /** Include a full mip chain (+1/3). Default false. */
  mipmaps?: boolean;
  /** Copies held at once (ping-pong = 2). Default 1. */
  copies?: number;
}

export interface VramEstimate52 {
  bytes: number;
  mebibytes: number;
  /** Per-input breakdown, same order: layers first, then framebuffers. */
  breakdownBytes: number[];
}

/**
 * Estimate GPU memory for a layer stack: each layer texture (+ optional
 * mip chain) times its copies, plus `framebuffers` full-frame targets
 * (the compositor uses 2 ping-pong accumulators), plus a driver overhead
 * factor (default 10%).
 */
export function estimateVram52(input: {
  frameWidth: number;
  frameHeight: number;
  layers: readonly VramLayer52[];
  framebuffers?: number;
  framebufferBytesPerPixel?: number;
  overheadFactor?: number;
}): VramEstimate52 {
  if (!(input.frameWidth >= 1) || !(input.frameHeight >= 1)) {
    throw new RangeError('estimateVram52: frame size must be positive');
  }
  const breakdown: number[] = [];
  for (const layer of input.layers) {
    if (!(layer.width >= 1) || !(layer.height >= 1)) {
      throw new RangeError('estimateVram52: layer size must be positive');
    }
    const bpp = layer.bytesPerPixel ?? 4;
    const copies = layer.copies ?? 1;
    if (!(bpp > 0) || !(copies >= 1)) {
      throw new RangeError('estimateVram52: bytesPerPixel/copies are invalid');
    }
    let bytes = layer.width * layer.height * bpp;
    if (layer.mipmaps) bytes *= 4 / 3;
    breakdown.push(Math.ceil(bytes * copies));
  }
  const framebuffers = input.framebuffers ?? 2;
  if (!Number.isInteger(framebuffers) || framebuffers < 0) {
    throw new RangeError('estimateVram52: framebuffers must be an integer >= 0');
  }
  if (framebuffers > 0) {
    const fbBytes = input.frameWidth * input.frameHeight
      * (input.framebufferBytesPerPixel ?? 4) * framebuffers;
    breakdown.push(Math.ceil(fbBytes));
  }
  const overhead = input.overheadFactor ?? 1.1;
  if (!(overhead >= 1)) throw new RangeError('estimateVram52: overheadFactor must be >= 1');
  const bytes = Math.ceil(breakdown.reduce((s, b) => s + b, 0) * overhead);
  return { bytes, mebibytes: bytes / (1024 * 1024), breakdownBytes: breakdown };
}

// ===========================================================================
// Cooperative cancellation + time-sliced work
// ===========================================================================

export class CancelledError52 extends Error {
  constructor(message = 'أُلغيت العملية') {
    super(message);
    this.name = 'CancelledError52';
  }
}

export interface CancellationToken52 {
  readonly cancelled: boolean;
  readonly reason: string | null;
  throwIfCancelled(): void;
  onCancel(listener: () => void): () => void;
}

export class CancellationSource52 {
  private isCancelled = false;
  private cancelReason: string | null = null;
  private readonly listeners = new Set<() => void>();

  readonly token: CancellationToken52;

  constructor() {
    const source = this;
    this.token = {
      get cancelled() { return source.isCancelled; },
      get reason() { return source.cancelReason; },
      throwIfCancelled() {
        if (source.isCancelled) {
          throw new CancelledError52(source.cancelReason ?? undefined);
        }
      },
      onCancel(listener: () => void) {
        if (source.isCancelled) {
          listener();
          return () => undefined;
        }
        source.listeners.add(listener);
        return () => { source.listeners.delete(listener); };
      },
    };
  }

  cancel(reason?: string): void {
    if (this.isCancelled) return;
    this.isCancelled = true;
    this.cancelReason = reason ?? null;
    for (const listener of [...this.listeners]) {
      try { listener(); } catch { /* a listener must not block cancel */ }
    }
    this.listeners.clear();
  }
}

const defaultYield = (): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Run `fn` over [0, total) in chunks, yielding to the event loop between
 * chunks and honoring cancellation. Returns how many items completed;
 * on cancel it throws CancelledError52 with `completed` attached via the
 * progress callback having reported the last finished count.
 */
export async function runChunked52(input: {
  total: number;
  chunkSize: number;
  fn: (start: number, endExclusive: number) => void | Promise<void>;
  token?: CancellationToken52;
  onProgress?: (completed: number, total: number) => void;
  yieldFn?: () => Promise<void>;
}): Promise<number> {
  if (!Number.isInteger(input.total) || input.total < 0) {
    throw new RangeError('runChunked52: total must be an integer >= 0');
  }
  if (!Number.isInteger(input.chunkSize) || input.chunkSize < 1) {
    throw new RangeError('runChunked52: chunkSize must be an integer >= 1');
  }
  const yieldFn = input.yieldFn ?? defaultYield;
  let completed = 0;
  while (completed < input.total) {
    input.token?.throwIfCancelled();
    const end = Math.min(input.total, completed + input.chunkSize);
    await input.fn(completed, end);
    completed = end;
    input.onProgress?.(completed, input.total);
    if (completed < input.total) await yieldFn();
  }
  return completed;
}

/**
 * Process items until a time budget is spent (checked every `checkEvery`
 * items to keep clock reads cheap), returning the unprocessed remainder
 * count. The caller reschedules (rAF/setTimeout) and calls again — this
 * keeps the UI responsive during analysis/rasterization passes.
 */
export function processWithBudget52<T>(input: {
  items: readonly T[];
  startIndex?: number;
  budgetMs: number;
  fn: (item: T, index: number) => void;
  token?: CancellationToken52;
  now?: () => number;
  checkEvery?: number;
}): { nextIndex: number; done: boolean; processed: number } {
  const now = input.now ?? (() => performance.now());
  const checkEvery = Math.max(1, Math.floor(input.checkEvery ?? 64));
  const start = clamp(Math.floor(input.startIndex ?? 0), 0, input.items.length);
  const deadline = now() + Math.max(0, input.budgetMs);
  let i = start;
  while (i < input.items.length) {
    input.token?.throwIfCancelled();
    const sliceEnd = Math.min(input.items.length, i + checkEvery);
    for (; i < sliceEnd; i++) input.fn(input.items[i]!, i);
    if (i < input.items.length && now() >= deadline) break;
  }
  return { nextIndex: i, done: i >= input.items.length, processed: i - start };
}

// ===========================================================================
// Adaptive preview scale (frame-time driven, with hysteresis)
// ===========================================================================

export const PREVIEW_SCALES52 = [1, 0.75, 0.5, 0.35, 0.25] as const;

/**
 * Tracks an EMA of preview frame time and recommends a render scale from
 * PREVIEW_SCALES52. Steps down quickly when over budget, steps up only
 * after sustained headroom, so the preview does not oscillate.
 */
export class AdaptivePreviewScale52 {
  private emaMs: number | null = null;
  private scaleIndex = 0;
  private headroomFrames = 0;

  constructor(
    private readonly budgetMs: number = 1000 / 30,
    private readonly alpha: number = 0.15,
  ) {
    if (!(budgetMs > 0)) throw new RangeError('AdaptivePreviewScale52: budgetMs must be positive');
    if (!(alpha > 0 && alpha <= 1)) throw new RangeError('AdaptivePreviewScale52: alpha must be 0..1');
  }

  get scale(): number {
    return PREVIEW_SCALES52[this.scaleIndex]!;
  }

  get emaFrameMs(): number | null {
    return this.emaMs;
  }

  /** Feed one measured frame time; returns the (possibly new) scale. */
  observe(frameMs: number): number {
    if (!Number.isFinite(frameMs) || frameMs < 0) return this.scale;
    this.emaMs = this.emaMs === null
      ? frameMs
      : this.emaMs + this.alpha * (frameMs - this.emaMs);
    if (this.emaMs > this.budgetMs && this.scaleIndex < PREVIEW_SCALES52.length - 1) {
      this.scaleIndex++;
      this.headroomFrames = 0;
      // Reset the EMA toward the budget so one bad spike steps down once,
      // not repeatedly on stale history.
      this.emaMs = this.budgetMs;
    } else if (this.emaMs < this.budgetMs * 0.55 && this.scaleIndex > 0) {
      this.headroomFrames++;
      if (this.headroomFrames >= 45) {
        this.scaleIndex--;
        this.headroomFrames = 0;
        this.emaMs = this.budgetMs * 0.8;
      }
    } else {
      this.headroomFrames = 0;
    }
    return this.scale;
  }

  reset(): void {
    this.emaMs = null;
    this.scaleIndex = 0;
    this.headroomFrames = 0;
  }
}

// ===========================================================================
// Tiny benchmark helper (used by tests/diagnostics; results are reported,
// never asserted tightly, to stay stable on slow CI machines)
// ===========================================================================

export function measureSync52(
  label: string, iterations: number, fn: (i: number) => void,
): { label: string; iterations: number; totalMs: number; perOpUs: number } {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new RangeError('measureSync52: iterations must be an integer >= 1');
  }
  const start = performance.now();
  for (let i = 0; i < iterations; i++) fn(i);
  const totalMs = performance.now() - start;
  return {
    label,
    iterations,
    totalMs,
    perOpUs: (totalMs * 1000) / iterations,
  };
}
