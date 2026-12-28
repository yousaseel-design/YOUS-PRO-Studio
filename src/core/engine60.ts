/**
 * YOUS-PRO Studio 6.0 — hybrid engine core (pure, dependency-free).
 *
 * Everything here is deterministic decision/bookkeeping logic: route
 * selection between CPU (native/JS) and GPU (WebGL/hardware encode),
 * a render graph with dirty-node diffing, a byte-bounded LRU frame
 * cache, a frame-time monitor, benchmark summarising and strict
 * settings validation. No I/O, no globals mutated, inputs never
 * mutated. Anything that looks like a timing number produced by
 * decideRoute60 is an *estimate* from a documented cost model,
 * never a measurement of the current device.
 */

// ------------------------------------------------------------- routing

export type EngineMode60 = 'auto' | 'cpu-only' | 'gpu-preferred' | 'gpu-only';

export interface DeviceCaps60 {
  /** Logical CPU threads reported by the host (>= 1 when sane). */
  cpuThreads: number;
  /** SIMD feature names, e.g. ['avx2', 'neon']. Empty = none/unknown. */
  simd: string[];
  /** Whether a GPU API (WebGL) is reachable at all. */
  gpuAvailable: boolean;
  /**
   * 'hardware' = real GPU, 'software' = CPU-backed renderer exposed
   * through the GPU API (no acceleration benefit), 'none' = no GPU.
   */
  gpuKind: 'hardware' | 'software' | 'none';
  /** Hardware encoder names, e.g. ['h264_nvenc', 'h264_videotoolbox']. */
  hwEncoders: string[];
  /** Whether the native (non-JS) CPU engine is available. */
  nativeAvailable: boolean;
}

export type TaskKind60 =
  | 'preview' | 'export-encode' | 'frame-effect'
  | 'audio' | 'proxy' | 'thumbnail';

export type Route60 =
  | 'cpu-native' | 'cpu-js' | 'gpu-webgl' | 'gpu-hwencode' | 'unavailable';

export interface RouteDecision60 {
  route: Route60;
  reasonAr: string;
  reasonEn: string;
  /**
   * Estimated CPU->GPU transfer cost in ms from the cost model below.
   * This is an ESTIMATE for decision-making, not a measurement.
   * 0 for CPU routes (no transfer) and for 'unavailable'.
   */
  estimatedTransferMs: number;
}

/**
 * Transfer cost model (estimates, deliberately conservative):
 * fixed submission overhead + bytes / effective bus bandwidth.
 * 8 MB/ms ~ 8 GB/s effective upload; 6 MB/ms for the encode path
 * (extra surface conversion). Real devices vary widely; these
 * numbers only rank options, they do not predict frame times.
 */
export const GPU_TRANSFER_FIXED_MS60 = 0.35;
export const GPU_TRANSFER_BYTES_PER_MS60 = 8_000_000;
export const HWENCODE_TRANSFER_FIXED_MS60 = 0.5;
export const HWENCODE_TRANSFER_BYTES_PER_MS60 = 6_000_000;

/**
 * Base payload size at/above which 'auto' prefers the GPU (when a
 * usable GPU path exists). Below it, transfer + submission overhead
 * usually costs more than just doing the work on the CPU.
 * Audio has no GPU route at any size (Infinity).
 */
export const AUTO_GPU_THRESHOLD_BYTES60: Record<TaskKind60, number> = {
  preview: 2 * 1024 * 1024,
  'frame-effect': 1024 * 1024,
  thumbnail: 4 * 1024 * 1024,
  'export-encode': 8 * 1024 * 1024,
  proxy: 16 * 1024 * 1024,
  audio: Number.POSITIVE_INFINITY,
};

const MODES60: ReadonlySet<string> = new Set(
  ['auto', 'cpu-only', 'gpu-preferred', 'gpu-only']);
const TASKS60: ReadonlySet<string> = new Set(
  ['preview', 'export-encode', 'frame-effect', 'audio', 'proxy', 'thumbnail']);
const ENCODE_TASKS60: ReadonlySet<TaskKind60> = new Set(['export-encode', 'proxy']);

interface NormalizedCaps60 {
  cpuThreads: number;
  simd: string[];
  gpuAvailable: boolean;
  gpuKind: 'hardware' | 'software' | 'none';
  hwEncoders: string[];
  nativeAvailable: boolean;
  /** Real GPU usable for WebGL work. Software renderers do not count. */
  webglUsable: boolean;
  /** Hardware encoder present (may exist even if WebGL is blocked). */
  hwEncodeUsable: boolean;
}

function cleanStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value.slice(0, 64)) {
    if (typeof item === 'string' && item.length > 0 && item.length <= 128) {
      out.push(item);
    }
  }
  return out;
}

/** Defensive normalisation: hostile/malformed caps degrade, never crash. */
function normalizeCaps60(caps: unknown): NormalizedCaps60 | null {
  if (caps === null || typeof caps !== 'object' || Array.isArray(caps)) return null;
  let raw: Record<string, unknown>;
  try {
    raw = caps as Record<string, unknown>;
    // Touch every field inside try: a throwing getter must not escape.
    void raw.cpuThreads; void raw.simd; void raw.gpuAvailable;
    void raw.gpuKind; void raw.hwEncoders; void raw.nativeAvailable;
  } catch {
    return null;
  }
  const threadsRaw = raw.cpuThreads;
  const cpuThreads = typeof threadsRaw === 'number' && Number.isFinite(threadsRaw)
    ? Math.min(256, Math.max(1, Math.floor(threadsRaw)))
    : 1;
  const gpuKind = raw.gpuKind === 'hardware' || raw.gpuKind === 'software'
    ? raw.gpuKind : 'none';
  const gpuAvailable = raw.gpuAvailable === true;
  const hwEncoders = cleanStringList(raw.hwEncoders);
  return {
    cpuThreads,
    simd: cleanStringList(raw.simd),
    gpuAvailable,
    gpuKind,
    hwEncoders,
    nativeAvailable: raw.nativeAvailable === true,
    webglUsable: gpuAvailable && gpuKind === 'hardware',
    hwEncodeUsable: hwEncoders.length > 0,
  };
}

/**
 * Effective 'auto' GPU threshold for a task on this device.
 * A strong CPU (many threads + SIMD) keeps more work on the CPU
 * (threshold x2); a weak CPU (<=2 threads, no SIMD) offloads sooner
 * (threshold /2). Audio stays Infinity.
 */
export function autoGpuThreshold60(task: TaskKind60, caps: DeviceCaps60): number {
  const base = AUTO_GPU_THRESHOLD_BYTES60[task];
  if (!Number.isFinite(base)) return base;
  const c = normalizeCaps60(caps);
  if (!c) return base;
  if (c.cpuThreads >= 8 && c.simd.length > 0) return base * 2;
  if (c.cpuThreads <= 2 && c.simd.length === 0) return base / 2;
  return base;
}

function estimateTransferMs60(route: Route60, bytes: number): number {
  if (route === 'gpu-webgl') {
    return round3(GPU_TRANSFER_FIXED_MS60 + bytes / GPU_TRANSFER_BYTES_PER_MS60);
  }
  if (route === 'gpu-hwencode') {
    return round3(HWENCODE_TRANSFER_FIXED_MS60
      + bytes / HWENCODE_TRANSFER_BYTES_PER_MS60);
  }
  return 0;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function decision60(
  route: Route60, bytes: number, reasonAr: string, reasonEn: string,
): RouteDecision60 {
  return { route, reasonAr, reasonEn, estimatedTransferMs: estimateTransferMs60(route, bytes) };
}

const ESTIMATE_AR = 'تكلفة النقل تقدير لا قياس';
const ESTIMATE_EN = 'transfer cost is an estimate, not a measurement';

/**
 * Decide where a task runs.
 *
 * Rules:
 * - 'cpu-only' never selects a GPU route.
 * - 'gpu-only' selects a GPU route or returns 'unavailable'
 *   explicitly — it never falls back to the CPU silently.
 * - 'gpu-preferred' takes the GPU when usable, otherwise falls back
 *   to the CPU and says so in the reason.
 * - 'auto' keeps small payloads on the CPU and offloads large ones
 *   when a usable GPU path exists.
 * - Audio always runs on the CPU (no GPU audio route exists), so
 *   'gpu-only' + audio is 'unavailable'.
 * - Encode tasks (export/proxy) use 'gpu-hwencode' only when a
 *   hardware encoder is present; WebGL alone cannot encode.
 * - A software GPU renderer is not treated as GPU acceleration.
 * - Invalid mode/task/bytes/caps return 'unavailable', never throw.
 */
export function decideRoute60(
  mode: EngineMode60, caps: DeviceCaps60, task: TaskKind60, bytes: number,
): RouteDecision60 {
  if (typeof mode !== 'string' || !MODES60.has(mode)
    || typeof task !== 'string' || !TASKS60.has(task)
    || typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return decision60('unavailable', 0,
      'مدخلات قرار التوجيه غير صالحة؛ لا مسار متاح',
      'Invalid routing inputs; no route available');
  }
  const c = normalizeCaps60(caps);
  if (!c) {
    return decision60('unavailable', 0,
      'قدرات الجهاز غير صالحة؛ لا مسار متاح',
      'Invalid device capabilities; no route available');
  }

  const cpuRoute: Route60 = c.nativeAvailable ? 'cpu-native' : 'cpu-js';
  const cpuWhyAr = c.nativeAvailable ? 'المحرك الأصلي متاح' : 'المحرك الأصلي غير متاح، يُستخدم JavaScript';
  const cpuWhyEn = c.nativeAvailable ? 'native engine available' : 'native engine unavailable, using JavaScript';
  const isEncode = ENCODE_TASKS60.has(task);
  const gpuRoute: Route60 | null = task === 'audio'
    ? null
    : isEncode
      ? (c.hwEncodeUsable ? 'gpu-hwencode' : null)
      : (c.webglUsable ? 'gpu-webgl' : null);

  const gpuDecision = (): RouteDecision60 => decision60(gpuRoute!, bytes,
    isEncode
      ? `مشفّر عتادي متاح (${c.hwEncoders[0]}؛ ${ESTIMATE_AR})`
      : `GPU عتادي متاح عبر WebGL (${ESTIMATE_AR})`,
    isEncode
      ? `hardware encoder available (${c.hwEncoders[0]}; ${ESTIMATE_EN})`
      : `hardware GPU available via WebGL (${ESTIMATE_EN})`);

  const noGpuWhyAr = task === 'audio'
    ? 'لا يوجد مسار GPU للصوت'
    : isEncode
      ? 'لا يوجد مشفّر عتادي (WebGL وحده لا يُشفّر)'
      : c.gpuAvailable && c.gpuKind === 'software'
        ? 'الـGPU برمجي فقط (يُشغَّل على المعالج) فلا يُعدّ تسريعاً'
        : 'لا يوجد GPU عتادي متاح';
  const noGpuWhyEn = task === 'audio'
    ? 'there is no GPU route for audio'
    : isEncode
      ? 'no hardware encoder (WebGL alone cannot encode)'
      : c.gpuAvailable && c.gpuKind === 'software'
        ? 'GPU is software-only (CPU-backed), not real acceleration'
        : 'no hardware GPU available';

  switch (mode) {
    case 'cpu-only':
      return decision60(cpuRoute, bytes,
        `وضع المعالج فقط: ${cpuWhyAr}`,
        `CPU-only mode: ${cpuWhyEn}`);
    case 'gpu-only':
      if (gpuRoute) return gpuDecision();
      return decision60('unavailable', 0,
        `وضع GPU فقط و${noGpuWhyAr}؛ غير متاح صراحة دون رجوع صامت للمعالج`,
        `GPU-only mode and ${noGpuWhyEn}; explicitly unavailable, no silent CPU fallback`);
    case 'gpu-preferred':
      if (gpuRoute) return gpuDecision();
      return decision60(cpuRoute, bytes,
        `تفضيل GPU لكن ${noGpuWhyAr}؛ رجوع صريح للمعالج (${cpuWhyAr})`,
        `GPU preferred but ${noGpuWhyEn}; explicit CPU fallback (${cpuWhyEn})`);
    case 'auto': {
      if (task === 'audio') {
        return decision60(cpuRoute, bytes,
          `الصوت يعمل على المعالج دائماً (${cpuWhyAr})`,
          `audio always runs on the CPU (${cpuWhyEn})`);
      }
      const threshold = autoGpuThreshold60(task, caps);
      if (bytes < threshold) {
        return decision60(cpuRoute, bytes,
          `حمولة صغيرة (${bytes} بايت) دون عتبة الإحالة للـGPU؛ المعالج أرخص من النقل (${cpuWhyAr})`,
          `small payload (${bytes} bytes) below the GPU offload threshold; CPU is cheaper than transfer (${cpuWhyEn})`);
      }
      if (gpuRoute) return gpuDecision();
      return decision60(cpuRoute, bytes,
        `حمولة كبيرة لكن ${noGpuWhyAr}؛ رجوع صريح للمعالج (${cpuWhyAr})`,
        `large payload but ${noGpuWhyEn}; explicit CPU fallback (${cpuWhyEn})`);
    }
  }
}

// ---------------------------------------------------------- render graph

export interface RenderLayer60 {
  clipId: string;
  /** Layer kind, e.g. 'video' | 'image' | 'text' | 'audio' (free-form). */
  kind: string;
  /** 0..1 inclusive. */
  opacity: number;
  blendMode: string;
  hasEffects: boolean;
}

export type RenderNodeType60 = 'source' | 'effect' | 'blend' | 'output';

export interface RenderNode60 {
  id: string;
  type: RenderNodeType60;
  clipId: string | null;
  layerIndex: number | null;
  /** Set on source/effect nodes, null elsewhere. */
  kind: string | null;
  /** Set on blend nodes, null elsewhere. */
  opacity: number | null;
  /** Set on blend nodes, null elsewhere. */
  blendMode: string | null;
  /**
   * Canonical signature of everything this node depends on.
   * dirtyNodes60 compares signatures, so e.g. an opacity change
   * dirties blend+output but not source/effect.
   */
  signature: string;
}

export interface RenderEdge60 {
  from: string;
  to: string;
}

export interface RenderGraph60 {
  /** Ordered bottom layer first; 'output' is always last. */
  nodes: RenderNode60[];
  edges: RenderEdge60[];
  /** Stable content hash (same value as graphHash). */
  hash: string;
  /** Stable content hash (same value as hash). */
  graphHash: string;
}

export const MAX_RENDER_LAYERS60 = 1024;

function validateLayer60(layer: unknown, index: number): RenderLayer60 {
  const fail = (why: string): never => {
    throw new TypeError(`buildRenderGraph60: layer ${index} ${why}`);
  };
  if (layer === null || typeof layer !== 'object' || Array.isArray(layer)) {
    fail('is not an object');
  }
  const l = layer as Record<string, unknown>;
  if (typeof l.clipId !== 'string' || l.clipId.length === 0 || l.clipId.length > 256) {
    fail('has an invalid clipId');
  }
  if (typeof l.kind !== 'string' || l.kind.length === 0 || l.kind.length > 64) {
    fail('has an invalid kind');
  }
  if (typeof l.opacity !== 'number' || !Number.isFinite(l.opacity)
    || l.opacity < 0 || l.opacity > 1) {
    fail('has opacity outside 0..1');
  }
  if (typeof l.blendMode !== 'string' || l.blendMode.length === 0
    || l.blendMode.length > 64) {
    fail('has an invalid blendMode');
  }
  if (typeof l.hasEffects !== 'boolean') fail('has a non-boolean hasEffects');
  return {
    clipId: l.clipId as string,
    kind: l.kind as string,
    opacity: l.opacity as number,
    blendMode: l.blendMode as string,
    hasEffects: l.hasEffects as boolean,
  };
}

/**
 * Build the render graph for a layer stack (bottom first).
 * Per layer: source -> [effect] -> blend, each blend also takes the
 * previous blend as input; the top blend feeds 'output'. With no
 * layers the graph is a single 'output' node. Duplicate clipIds get
 * occurrence-suffixed ids ('source:clip#2'). Throws TypeError on
 * malformed layers — a bad graph must never render silently.
 */
export function buildRenderGraph60(layers: RenderLayer60[]): RenderGraph60 {
  if (!Array.isArray(layers)) {
    throw new TypeError('buildRenderGraph60: layers must be an array');
  }
  if (layers.length > MAX_RENDER_LAYERS60) {
    throw new TypeError(
      `buildRenderGraph60: too many layers (${layers.length} > ${MAX_RENDER_LAYERS60})`);
  }
  const clean = layers.map((l, i) => validateLayer60(l, i));
  const nodes: RenderNode60[] = [];
  const edges: RenderEdge60[] = [];
  const seen = new Map<string, number>();
  let prevBlendId: string | null = null;

  clean.forEach((layer, index) => {
    const occurrence = (seen.get(layer.clipId) ?? 0) + 1;
    seen.set(layer.clipId, occurrence);
    const suffix = occurrence > 1 ? `#${occurrence}` : '';
    const sourceId = `source:${layer.clipId}${suffix}`;
    const effectId = `effect:${layer.clipId}${suffix}`;
    const blendId = `blend:${layer.clipId}${suffix}`;

    nodes.push({
      id: sourceId, type: 'source', clipId: layer.clipId, layerIndex: index,
      kind: layer.kind, opacity: null, blendMode: null,
      signature: JSON.stringify(['source', layer.clipId, layer.kind]),
    });
    let blendInput = sourceId;
    if (layer.hasEffects) {
      nodes.push({
        id: effectId, type: 'effect', clipId: layer.clipId, layerIndex: index,
        kind: layer.kind, opacity: null, blendMode: null,
        signature: JSON.stringify(['effect', layer.clipId, layer.kind]),
      });
      edges.push({ from: sourceId, to: effectId });
      blendInput = effectId;
    }
    nodes.push({
      id: blendId, type: 'blend', clipId: layer.clipId, layerIndex: index,
      kind: null, opacity: layer.opacity, blendMode: layer.blendMode,
      signature: JSON.stringify(
        ['blend', layer.clipId, index, layer.opacity, layer.blendMode,
          blendInput, prevBlendId]),
    });
    edges.push({ from: blendInput, to: blendId });
    if (prevBlendId !== null) edges.push({ from: prevBlendId, to: blendId });
    prevBlendId = blendId;
  });

  nodes.push({
    id: 'output', type: 'output', clipId: null, layerIndex: null,
    kind: null, opacity: null, blendMode: null,
    signature: JSON.stringify(['output', prevBlendId, clean.length]),
  });
  if (prevBlendId !== null) edges.push({ from: prevBlendId, to: 'output' });

  const graph: RenderGraph60 = { nodes, edges, hash: '', graphHash: '' };
  graph.hash = graphHash60(graph);
  graph.graphHash = graph.hash;
  return graph;
}

/** cyrb53 — small, stable, seedable string hash (not cryptographic). */
function cyrb53(str: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
    ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
    ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function assertGraph60(graph: unknown, fn: string): RenderGraph60 {
  if (graph === null || typeof graph !== 'object' || Array.isArray(graph)) {
    throw new TypeError(`${fn}: graph must be an object`);
  }
  const g = graph as RenderGraph60;
  if (!Array.isArray(g.nodes) || !Array.isArray(g.edges)) {
    throw new TypeError(`${fn}: graph needs nodes[] and edges[]`);
  }
  for (const n of g.nodes) {
    if (n === null || typeof n !== 'object'
      || typeof n.id !== 'string' || typeof n.signature !== 'string') {
      throw new TypeError(`${fn}: malformed node`);
    }
  }
  for (const e of g.edges) {
    if (e === null || typeof e !== 'object'
      || typeof e.from !== 'string' || typeof e.to !== 'string') {
      throw new TypeError(`${fn}: malformed edge`);
    }
  }
  return g;
}

/**
 * Stable content hash of a graph: same layers in the same order
 * always hash identically across runs/processes; any change to a
 * node, its position or an edge changes the hash. Recomputed from
 * nodes/edges, so a tampered stored hash field has no effect.
 */
export function graphHash60(graph: RenderGraph60): string {
  const g = assertGraph60(graph, 'graphHash60');
  const canonical = JSON.stringify([
    g.nodes.map((n) => [n.id, n.type, n.clipId, n.layerIndex,
      n.kind, n.opacity, n.blendMode, n.signature]),
    g.edges.map((e) => [e.from, e.to]),
  ]);
  const a = cyrb53(canonical, 0x60).toString(16).padStart(14, '0');
  const b = cyrb53(canonical, 0x5eed).toString(16).padStart(14, '0');
  return `g60-${a}${b}`;
}

/**
 * Node ids that must re-render to go from prev to next, in next's
 * node order: nodes whose signature changed or that are new, plus
 * everything downstream of them. Removed nodes are not returned
 * (they no longer exist) but their former downstream neighbours are
 * seeded dirty. prev === null means "nothing rendered yet": every
 * node is dirty. Identical graphs return [].
 */
export function dirtyNodes60(
  prev: RenderGraph60 | null, next: RenderGraph60,
): string[] {
  const nextG = assertGraph60(next, 'dirtyNodes60');
  if (prev === null || prev === undefined) return nextG.nodes.map((n) => n.id);
  const prevG = assertGraph60(prev, 'dirtyNodes60');

  const prevById = new Map(prevG.nodes.map((n) => [n.id, n]));
  const nextIds = new Set(nextG.nodes.map((n) => n.id));
  const dirty = new Set<string>();

  for (const node of nextG.nodes) {
    const before = prevById.get(node.id);
    if (!before || before.signature !== node.signature) dirty.add(node.id);
  }
  // Removed nodes dirty whatever they used to feed (if it still exists).
  for (const edge of prevG.edges) {
    if (!nextIds.has(edge.from) && nextIds.has(edge.to)) dirty.add(edge.to);
  }
  // Propagate downstream through next's edges.
  const downstream = new Map<string, string[]>();
  for (const edge of nextG.edges) {
    const list = downstream.get(edge.from);
    if (list) list.push(edge.to); else downstream.set(edge.from, [edge.to]);
  }
  const queue = [...dirty];
  while (queue.length > 0) {
    const id = queue.pop()!;
    for (const to of downstream.get(id) ?? []) {
      if (!dirty.has(to)) { dirty.add(to); queue.push(to); }
    }
  }
  return nextG.nodes.filter((n) => dirty.has(n.id)).map((n) => n.id);
}

// ------------------------------------------------------------- frame cache

export interface FrameCacheStats60 {
  hits: number;
  misses: number;
  /** Bytes currently accounted (sum of stored entry sizes). */
  bytes: number;
  /** Capacity-driven LRU evictions (manual evict() does not count). */
  evictions: number;
}

interface CacheEntry60<T> {
  value: T;
  bytes: number;
}

/**
 * Byte-bounded LRU cache for decoded frames.
 * put() returns false (storing nothing, existing entry untouched)
 * when the item is larger than the whole capacity or its size is
 * invalid. Size is taken from the explicit byteSize argument, or
 * inferred from Uint8Array/ArrayBuffer/{byteLength} values.
 */
export class FrameCache60<T = Uint8Array> {
  readonly maxBytes: number;
  private readonly map = new Map<string, CacheEntry60<T>>();
  private hits = 0;
  private misses = 0;
  private bytes = 0;
  private evictions = 0;

  constructor(maxBytes: number) {
    if (typeof maxBytes !== 'number' || !Number.isSafeInteger(maxBytes)
      || maxBytes <= 0) {
      throw new RangeError(
        'FrameCache60: maxBytes must be a positive safe integer');
    }
    this.maxBytes = maxBytes;
  }

  get size(): number { return this.map.size; }

  private static validKey(key: unknown): key is string {
    return typeof key === 'string' && key.length > 0 && key.length <= 512;
  }

  private static inferBytes(value: unknown): number | null {
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    if (value !== null && typeof value === 'object'
      && typeof (value as { byteLength?: unknown }).byteLength === 'number') {
      return (value as { byteLength: number }).byteLength;
    }
    return null;
  }

  /** Fetch and mark most-recently-used. Counts hit/miss. */
  get(key: string): T | undefined {
    if (!FrameCache60.validKey(key)) { this.misses++; return undefined; }
    const entry = this.map.get(key);
    if (!entry) { this.misses++; return undefined; }
    this.map.delete(key);
    this.map.set(key, entry);
    this.hits++;
    return entry.value;
  }

  /** Presence check without touching recency or stats. */
  has(key: string): boolean {
    return FrameCache60.validKey(key) && this.map.has(key);
  }

  /**
   * Insert/replace. Evicts least-recently-used entries until the new
   * item fits. Returns false without side effects when the key/size
   * is invalid or the item exceeds total capacity.
   */
  put(key: string, value: T, byteSize?: number): boolean {
    if (!FrameCache60.validKey(key)) return false;
    const size = byteSize === undefined
      ? FrameCache60.inferBytes(value)
      : byteSize;
    if (size === null || typeof size !== 'number'
      || !Number.isSafeInteger(size) || size <= 0 || size > this.maxBytes) {
      return false;
    }
    const existing = this.map.get(key);
    if (existing) {
      this.bytes -= existing.bytes;
      this.map.delete(key);
    }
    while (this.bytes + size > this.maxBytes) {
      const oldest = this.map.keys().next();
      if (oldest.done) break;
      const evicted = this.map.get(oldest.value)!;
      this.map.delete(oldest.value);
      this.bytes -= evicted.bytes;
      this.evictions++;
    }
    this.map.set(key, { value, bytes: size });
    this.bytes += size;
    return true;
  }

  /** Manually remove one entry. Returns true if it existed. */
  evict(key: string): boolean {
    if (!FrameCache60.validKey(key)) return false;
    const entry = this.map.get(key);
    if (!entry) return false;
    this.map.delete(key);
    this.bytes -= entry.bytes;
    return true;
  }

  /** Drop everything. Stats counters are kept (they are cumulative). */
  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  stats(): FrameCacheStats60 {
    return {
      hits: this.hits, misses: this.misses,
      bytes: this.bytes, evictions: this.evictions,
    };
  }
}

// ------------------------------------------------------------- performance

export interface PerfStats60 {
  /** 1000 / avgMs; 0 when there are no samples. */
  fps: number;
  avgMs: number;
  /** Nearest-rank 95th percentile. */
  p95Ms: number;
  maxMs: number;
  samples: number;
}

export const DEFAULT_PERF_WINDOW60 = 120;
export const MAX_PERF_WINDOW60 = 10_000;
/** Samples above this are treated as garbage, not frame times. */
export const MAX_FRAME_MS60 = 60_000;

/**
 * Bounded-window frame-time monitor. record() ignores invalid
 * samples (NaN/Infinity/<=0/absurd) instead of throwing, so a bad
 * timestamp can never crash the render loop; it returns the current
 * stats either way.
 */
export class PerfMonitor60 {
  readonly windowSize: number;
  private readonly samples: number[] = [];

  constructor(windowSize: number = DEFAULT_PERF_WINDOW60) {
    if (typeof windowSize !== 'number' || !Number.isSafeInteger(windowSize)
      || windowSize < 1 || windowSize > MAX_PERF_WINDOW60) {
      throw new RangeError(
        `PerfMonitor60: windowSize must be an integer in 1..${MAX_PERF_WINDOW60}`);
    }
    this.windowSize = windowSize;
  }

  record(frameMs: number): PerfStats60 {
    if (typeof frameMs === 'number' && Number.isFinite(frameMs)
      && frameMs > 0 && frameMs <= MAX_FRAME_MS60) {
      this.samples.push(frameMs);
      if (this.samples.length > this.windowSize) this.samples.shift();
    }
    return this.snapshot();
  }

  snapshot(): PerfStats60 {
    const n = this.samples.length;
    if (n === 0) return { fps: 0, avgMs: 0, p95Ms: 0, maxMs: 0, samples: 0 };
    const sorted = [...this.samples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const avgMs = sum / n;
    const p95Index = Math.min(n - 1, Math.ceil(0.95 * n) - 1);
    return {
      fps: 1000 / avgMs,
      avgMs,
      p95Ms: sorted[p95Index]!,
      maxMs: sorted[n - 1]!,
      samples: n,
    };
  }

  reset(): void { this.samples.length = 0; }
}

export type BenchKind60 = 'cpu' | 'gpu' | 'hybrid';

export interface BenchResult60 {
  kind: BenchKind60;
  /** Mean frame/task time in ms for this run. Must be > 0. */
  avgMs: number;
  /** Optional sample count; weights aggregation across runs. */
  samples?: number;
}

export interface BenchRank60 {
  kind: BenchKind60;
  avgMs: number;
  fps: number;
  samples: number;
  /** avgMs relative to the best entry (1 = best). */
  slowdownVsBest: number;
}

export interface BenchSummary60 {
  /** Fastest kind, or null when there are no valid results. */
  best: BenchKind60 | null;
  /** Fastest first; ties break cpu < gpu < hybrid (simpler first). */
  ranking: BenchRank60[];
  /** True only when a standalone 'gpu' result exists. */
  gpuPresent: boolean;
  noteAr: string;
  noteEn: string;
}

const BENCH_KINDS60: ReadonlySet<string> = new Set(['cpu', 'gpu', 'hybrid']);
const BENCH_TIE_ORDER60: Record<BenchKind60, number> = { cpu: 0, gpu: 1, hybrid: 2 };

/**
 * Compare cpu/gpu/hybrid benchmark runs. Multiple runs of one kind
 * are aggregated (sample-weighted when samples are given). Invalid
 * entries are ignored. The absence of a GPU result is stated
 * explicitly in both notes — never implied or papered over; a
 * 'hybrid' result does not count as a standalone GPU result.
 */
export function summarizeBench60(results: BenchResult60[]): BenchSummary60 {
  const totals = new Map<BenchKind60, { weightedMs: number; weight: number; samples: number }>();
  if (Array.isArray(results)) {
    for (const entry of results.slice(0, 10_000)) {
      if (entry === null || typeof entry !== 'object') continue;
      const { kind, avgMs, samples } = entry as BenchResult60;
      if (typeof kind !== 'string' || !BENCH_KINDS60.has(kind)) continue;
      if (typeof avgMs !== 'number' || !Number.isFinite(avgMs)
        || avgMs <= 0 || avgMs > MAX_FRAME_MS60) continue;
      const weight = typeof samples === 'number' && Number.isSafeInteger(samples)
        && samples > 0 ? samples : 1;
      const acc = totals.get(kind) ?? { weightedMs: 0, weight: 0, samples: 0 };
      acc.weightedMs += avgMs * weight;
      acc.weight += weight;
      acc.samples += typeof samples === 'number' && Number.isSafeInteger(samples)
        && samples > 0 ? samples : 0;
      totals.set(kind, acc);
    }
  }

  const aggregated = [...totals.entries()].map(([kind, acc]) => ({
    kind,
    avgMs: acc.weightedMs / acc.weight,
    samples: acc.samples,
  })).sort((a, b) => (a.avgMs - b.avgMs)
    || (BENCH_TIE_ORDER60[a.kind] - BENCH_TIE_ORDER60[b.kind]));

  const gpuPresent = totals.has('gpu');
  if (aggregated.length === 0) {
    return {
      best: null, ranking: [], gpuPresent: false,
      noteAr: 'لا توجد نتائج قياس صالحة، ولا توجد نتيجة GPU',
      noteEn: 'No valid benchmark results, and no GPU result present',
    };
  }
  const bestAvg = aggregated[0]!.avgMs;
  const ranking: BenchRank60[] = aggregated.map((r) => ({
    kind: r.kind,
    avgMs: r.avgMs,
    fps: 1000 / r.avgMs,
    samples: r.samples,
    slowdownVsBest: r.avgMs / bestAvg,
  }));
  const best = ranking[0]!.kind;
  return {
    best,
    ranking,
    gpuPresent,
    noteAr: gpuPresent
      ? `الأسرع: ${best}؛ توجد نتيجة GPU للمقارنة`
      : `الأسرع: ${best}؛ لا توجد نتيجة GPU مستقلة في هذه القياسات فلا مقارنة GPU ممكنة`,
    noteEn: gpuPresent
      ? `Fastest: ${best}; a GPU result is present for comparison`
      : `Fastest: ${best}; no standalone GPU result in these measurements, so no GPU comparison is possible`,
  };
}

// ------------------------------------------------------------- settings

export type NativeEnhance60 = 'none' | 'sharpen' | 'denoise';

export interface EngineSettings60 {
  mode: EngineMode60;
  /** 0 = auto (host decides), otherwise 1..64. */
  threads: number;
  /** Frame-cache budget in MiB, 16..4096. */
  cacheMB: number;
  nativeEnhance: NativeEnhance60;
}

export const DEFAULT_ENGINE_SETTINGS60: Readonly<EngineSettings60> = Object.freeze({
  mode: 'auto', threads: 0, cacheMB: 512, nativeEnhance: 'none',
});

export type ValidateEngineSettingsResult60 =
  | { ok: true; settings: EngineSettings60; errors: [] }
  | { ok: false; settings: null; errors: string[] };

const SETTINGS_KEYS60: ReadonlySet<string> = new Set(
  ['mode', 'threads', 'cacheMB', 'nativeEnhance']);
const ENHANCE60: ReadonlySet<string> = new Set(['none', 'sharpen', 'denoise']);

/**
 * Strictly validate engine settings from an untrusted source
 * (persisted JSON, IPC payload, UI state).
 *
 * - Missing fields fall back to DEFAULT_ENGINE_SETTINGS60.
 * - Unknown/excess keys (including '__proto__' and symbol keys)
 *   are rejected, as are arrays, class instances and non-objects.
 * - Numbers must be real integers in range: numeric strings, NaN,
 *   Infinity, fractions and booleans are all rejected.
 * Errors are stable machine-readable codes, e.g. 'threads:range'.
 * Never throws and never mutates the input.
 */
export function validateEngineSettings60(
  input: unknown,
): ValidateEngineSettingsResult60 {
  const errors: string[] = [];
  const reject = (): ValidateEngineSettingsResult60 => (
    { ok: false, settings: null, errors });

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    errors.push('settings:not-object');
    return reject();
  }
  const proto = Object.getPrototypeOf(input) as unknown;
  if (proto !== Object.prototype && proto !== null) {
    errors.push('settings:not-plain-object');
    return reject();
  }

  let keys: (string | symbol)[];
  const values: Record<string, unknown> = {};
  try {
    keys = Reflect.ownKeys(input);
    for (const key of keys) {
      if (typeof key === 'string' && SETTINGS_KEYS60.has(key)) {
        values[key] = (input as Record<string, unknown>)[key];
      }
    }
  } catch {
    errors.push('settings:unreadable');
    return reject();
  }
  for (const key of keys) {
    if (typeof key !== 'string' || !SETTINGS_KEYS60.has(key)) {
      errors.push(`settings:unknown-key:${String(key)}`);
    }
  }

  const settings: EngineSettings60 = { ...DEFAULT_ENGINE_SETTINGS60 };

  if ('mode' in values) {
    if (typeof values.mode === 'string' && MODES60.has(values.mode)) {
      settings.mode = values.mode as EngineMode60;
    } else errors.push('mode:invalid');
  }
  if ('threads' in values) {
    const v = values.threads;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 64) {
      settings.threads = v;
    } else errors.push('threads:range-0-64');
  }
  if ('cacheMB' in values) {
    const v = values.cacheMB;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 16 && v <= 4096) {
      settings.cacheMB = v;
    } else errors.push('cacheMB:range-16-4096');
  }
  if ('nativeEnhance' in values) {
    if (typeof values.nativeEnhance === 'string'
      && ENHANCE60.has(values.nativeEnhance)) {
      settings.nativeEnhance = values.nativeEnhance as NativeEnhance60;
    } else errors.push('nativeEnhance:invalid');
  }

  if (errors.length > 0) return reject();
  return { ok: true, settings, errors: [] };
}
