import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FrameCache60, PerfMonitor60, autoGpuThreshold60, buildRenderGraph60,
  decideRoute60, dirtyNodes60, graphHash60, summarizeBench60,
  validateEngineSettings60, DEFAULT_ENGINE_SETTINGS60,
  type BenchResult60, type DeviceCaps60, type EngineMode60,
  type RenderLayer60, type TaskKind60,
} from '../src/core/engine60.js';

const MB = 1024 * 1024;

function caps(over: Partial<DeviceCaps60> = {}): DeviceCaps60 {
  return {
    cpuThreads: 4, simd: ['avx2'], gpuAvailable: true,
    gpuKind: 'hardware', hwEncoders: ['h264_nvenc'],
    nativeAvailable: true, ...over,
  };
}
const noGpu = (): DeviceCaps60 => caps({
  gpuAvailable: false, gpuKind: 'none', hwEncoders: [],
});
const softwareGpu = (): DeviceCaps60 => caps({
  gpuKind: 'software', hwEncoders: [],
});

// ---------------------------------------------------------- decideRoute60

test('cpu-only never selects GPU, even for huge encode with hw encoder', () => {
  for (const task of ['preview', 'export-encode', 'frame-effect',
    'audio', 'proxy', 'thumbnail'] as TaskKind60[]) {
    const d = decideRoute60('cpu-only', caps(), task, 512 * MB);
    assert.equal(d.route, 'cpu-native', task);
    assert.equal(d.estimatedTransferMs, 0);
  }
});

test('cpu-only without native engine uses cpu-js', () => {
  const d = decideRoute60('cpu-only', caps({ nativeAvailable: false }),
    'preview', 64 * MB);
  assert.equal(d.route, 'cpu-js');
});

test('gpu-only without GPU is explicitly unavailable, no silent fallback', () => {
  for (const task of ['preview', 'frame-effect', 'thumbnail',
    'export-encode', 'proxy'] as TaskKind60[]) {
    const d = decideRoute60('gpu-only', noGpu(), task, 64 * MB);
    assert.equal(d.route, 'unavailable', task);
    assert.match(d.reasonEn, /no silent CPU fallback/);
    assert.match(d.reasonAr, /دون رجوع صامت/);
    assert.equal(d.estimatedTransferMs, 0);
  }
});

test('gpu-only uses webgl for visual tasks and hwencode for encode tasks', () => {
  assert.equal(decideRoute60('gpu-only', caps(), 'preview', 1024).route,
    'gpu-webgl');
  assert.equal(decideRoute60('gpu-only', caps(), 'frame-effect', 1024).route,
    'gpu-webgl');
  assert.equal(decideRoute60('gpu-only', caps(), 'thumbnail', 1024).route,
    'gpu-webgl');
  assert.equal(decideRoute60('gpu-only', caps(), 'export-encode', 1024).route,
    'gpu-hwencode');
  assert.equal(decideRoute60('gpu-only', caps(), 'proxy', 1024).route,
    'gpu-hwencode');
});

test('gpu-only audio is unavailable even with a GPU (no GPU audio route)', () => {
  assert.equal(decideRoute60('gpu-only', caps(), 'audio', 64 * MB).route,
    'unavailable');
});

test('software GPU does not count as acceleration', () => {
  assert.equal(decideRoute60('gpu-only', softwareGpu(), 'preview', 64 * MB).route,
    'unavailable');
  const pref = decideRoute60('gpu-preferred', softwareGpu(), 'preview', 64 * MB);
  assert.equal(pref.route, 'cpu-native');
  assert.match(pref.reasonEn, /software-only/);
  assert.equal(decideRoute60('auto', softwareGpu(), 'preview', 64 * MB).route,
    'cpu-native');
});

test('hw encoder works for encode even when WebGL GPU is absent', () => {
  const c = caps({ gpuAvailable: false, gpuKind: 'none' });
  assert.equal(decideRoute60('gpu-only', c, 'export-encode', MB).route,
    'gpu-hwencode');
  // ...but it does not conjure a WebGL route for preview.
  assert.equal(decideRoute60('gpu-only', c, 'preview', MB).route, 'unavailable');
});

test('encode tasks do not use webgl when no hw encoder exists', () => {
  const c = caps({ hwEncoders: [] });
  assert.equal(decideRoute60('gpu-only', c, 'export-encode', 64 * MB).route,
    'unavailable');
  const pref = decideRoute60('gpu-preferred', c, 'export-encode', 64 * MB);
  assert.equal(pref.route, 'cpu-native');
  assert.match(pref.reasonEn, /WebGL alone cannot encode/);
});

test('gpu-preferred takes GPU for small payloads, falls back explicitly', () => {
  assert.equal(decideRoute60('gpu-preferred', caps(), 'preview', 100).route,
    'gpu-webgl');
  const fb = decideRoute60('gpu-preferred', noGpu(), 'preview', 100);
  assert.equal(fb.route, 'cpu-native');
  assert.match(fb.reasonEn, /explicit CPU fallback/);
  assert.match(fb.reasonAr, /رجوع صريح/);
});

test('audio runs on CPU in auto/gpu-preferred/cpu-only', () => {
  for (const mode of ['auto', 'gpu-preferred', 'cpu-only'] as EngineMode60[]) {
    assert.equal(decideRoute60(mode, caps(), 'audio', 1024 * MB).route,
      'cpu-native', mode);
  }
});

test('auto keeps small payloads on CPU and offloads large ones', () => {
  assert.equal(decideRoute60('auto', caps(), 'preview', 100 * 1024).route,
    'cpu-native');
  assert.equal(decideRoute60('auto', caps(), 'preview', 32 * MB).route,
    'gpu-webgl');
  assert.equal(decideRoute60('auto', caps(), 'thumbnail', 100 * 1024).route,
    'cpu-native');
  assert.equal(decideRoute60('auto', caps(), 'export-encode', MB).route,
    'cpu-native');
  assert.equal(decideRoute60('auto', caps(), 'export-encode', 256 * MB).route,
    'gpu-hwencode');
  assert.equal(decideRoute60('auto', caps(), 'proxy', 256 * MB).route,
    'gpu-hwencode');
});

test('auto large payload without GPU falls back explicitly', () => {
  const d = decideRoute60('auto', noGpu(), 'frame-effect', 64 * MB);
  assert.equal(d.route, 'cpu-native');
  assert.match(d.reasonEn, /explicit CPU fallback/);
});

test('auto threshold adapts to CPU strength', () => {
  const strong = caps({ cpuThreads: 16, simd: ['avx2'] });
  const weak = caps({ cpuThreads: 2, simd: [] });
  const mid = caps({ cpuThreads: 4, simd: ['avx2'] });
  assert.equal(autoGpuThreshold60('preview', mid), 2 * MB);
  assert.equal(autoGpuThreshold60('preview', strong), 4 * MB);
  assert.equal(autoGpuThreshold60('preview', weak), MB);
  assert.equal(autoGpuThreshold60('audio', weak), Number.POSITIVE_INFINITY);
  // 3 MB preview: CPU on strong machine, GPU on weak machine.
  assert.equal(decideRoute60('auto', strong, 'preview', 3 * MB).route,
    'cpu-native');
  assert.equal(decideRoute60('auto', weak, 'preview', 3 * MB).route,
    'gpu-webgl');
});

test('auto boundary: bytes exactly at threshold offloads', () => {
  assert.equal(decideRoute60('auto', caps(), 'preview', 2 * MB).route,
    'gpu-webgl');
  assert.equal(decideRoute60('auto', caps(), 'preview', 2 * MB - 1).route,
    'cpu-native');
});

test('transfer estimate grows with bytes and is labelled an estimate', () => {
  const small = decideRoute60('gpu-only', caps(), 'preview', MB);
  const large = decideRoute60('gpu-only', caps(), 'preview', 64 * MB);
  assert.ok(small.estimatedTransferMs > 0);
  assert.ok(large.estimatedTransferMs > small.estimatedTransferMs);
  assert.match(small.reasonEn, /estimate, not a measurement/);
  assert.match(small.reasonAr, /تقدير لا قياس/);
  const enc = decideRoute60('gpu-only', caps(), 'export-encode', 64 * MB);
  assert.ok(enc.estimatedTransferMs > large.estimatedTransferMs);
});

test('zero bytes is valid; cpu route has zero transfer estimate', () => {
  assert.equal(decideRoute60('auto', caps(), 'preview', 0).route, 'cpu-native');
  assert.equal(decideRoute60('gpu-only', caps(), 'preview', 0).route,
    'gpu-webgl');
});

test('hostile routing inputs return unavailable instead of throwing', () => {
  const bad: [unknown, unknown, unknown, unknown][] = [
    ['turbo', caps(), 'preview', MB],
    ['auto', caps(), 'render-everything', MB],
    ['auto', caps(), 'preview', -1],
    ['auto', caps(), 'preview', Number.NaN],
    ['auto', caps(), 'preview', Number.POSITIVE_INFINITY],
    ['auto', caps(), 'preview', '1024'],
    ['auto', null, 'preview', MB],
    ['auto', undefined, 'preview', MB],
    ['auto', 'gpu please', 'preview', MB],
    ['auto', [], 'preview', MB],
    [null, caps(), 'preview', MB],
  ];
  for (const [mode, c, task, bytes] of bad) {
    const d = decideRoute60(mode as EngineMode60, c as DeviceCaps60,
      task as TaskKind60, bytes as number);
    assert.equal(d.route, 'unavailable', JSON.stringify([mode, task, bytes]));
    assert.ok(d.reasonAr.length > 0 && d.reasonEn.length > 0);
  }
});

test('malformed caps fields degrade safely', () => {
  const weird = {
    cpuThreads: 'many', simd: 'avx2', gpuAvailable: 'yes',
    gpuKind: 'quantum', hwEncoders: [42, '', null], nativeAvailable: 1,
  } as unknown as DeviceCaps60;
  // Nothing usable is claimed: gpu-only unavailable, cpu-only cpu-js.
  assert.equal(decideRoute60('gpu-only', weird, 'preview', MB).route,
    'unavailable');
  assert.equal(decideRoute60('cpu-only', weird, 'preview', MB).route, 'cpu-js');
});

test('throwing caps getter does not escape decideRoute60', () => {
  const evil = {};
  Object.defineProperty(evil, 'cpuThreads', {
    get() { throw new Error('boom'); },
  });
  const d = decideRoute60('auto', evil as DeviceCaps60, 'preview', MB);
  assert.equal(d.route, 'unavailable');
});

test('huge byte counts stay finite', () => {
  const d = decideRoute60('gpu-only', caps(), 'preview',
    Number.MAX_SAFE_INTEGER);
  assert.equal(d.route, 'gpu-webgl');
  assert.ok(Number.isFinite(d.estimatedTransferMs));
});

test('decideRoute60 does not mutate caps', () => {
  const c = caps();
  const snapshot = JSON.stringify(c);
  decideRoute60('auto', c, 'preview', 64 * MB);
  assert.equal(JSON.stringify(c), snapshot);
});

// ---------------------------------------------------------- render graph

function layer(over: Partial<RenderLayer60> = {}): RenderLayer60 {
  return {
    clipId: 'clip-a', kind: 'video', opacity: 1,
    blendMode: 'normal', hasEffects: false, ...over,
  };
}

test('graph orders source->effect->blend->output per layer', () => {
  const g = buildRenderGraph60([
    layer({ clipId: 'a', hasEffects: true }),
    layer({ clipId: 'b', kind: 'text', opacity: 0.5, blendMode: 'screen' }),
  ]);
  assert.deepEqual(g.nodes.map((n) => n.id), [
    'source:a', 'effect:a', 'blend:a', 'source:b', 'blend:b', 'output',
  ]);
  assert.deepEqual(g.edges, [
    { from: 'source:a', to: 'effect:a' },
    { from: 'effect:a', to: 'blend:a' },
    { from: 'source:b', to: 'blend:b' },
    { from: 'blend:a', to: 'blend:b' },
    { from: 'blend:b', to: 'output' },
  ]);
  const blendB = g.nodes.find((n) => n.id === 'blend:b')!;
  assert.equal(blendB.opacity, 0.5);
  assert.equal(blendB.blendMode, 'screen');
  assert.equal(blendB.layerIndex, 1);
});

test('empty layer stack is a lone output node', () => {
  const g = buildRenderGraph60([]);
  assert.deepEqual(g.nodes.map((n) => n.id), ['output']);
  assert.deepEqual(g.edges, []);
  assert.ok(g.hash.length > 0);
});

test('duplicate clipIds get occurrence-suffixed unique ids', () => {
  const g = buildRenderGraph60([layer(), layer(), layer()]);
  const ids = g.nodes.map((n) => n.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('source:clip-a#2'));
  assert.ok(ids.includes('blend:clip-a#3'));
});

test('graph hash is stable and sensitive to every layer property', () => {
  const base = [layer({ hasEffects: true }), layer({ clipId: 'b' })];
  const h1 = buildRenderGraph60(base).hash;
  const h2 = buildRenderGraph60(base.map((l) => ({ ...l }))).hash;
  assert.equal(h1, h2);
  assert.equal(graphHash60(buildRenderGraph60(base)), h1);
  const variants: RenderLayer60[][] = [
    [layer({ hasEffects: false }), layer({ clipId: 'b' })],
    [layer({ hasEffects: true, opacity: 0.9 }), layer({ clipId: 'b' })],
    [layer({ hasEffects: true, blendMode: 'multiply' }), layer({ clipId: 'b' })],
    [layer({ hasEffects: true, kind: 'image' }), layer({ clipId: 'b' })],
    [layer({ clipId: 'b' }), layer({ hasEffects: true })], // reorder
    [layer({ hasEffects: true })], // removed layer
    [...base, layer({ clipId: 'c' })], // added layer
  ];
  for (const v of variants) {
    assert.notEqual(buildRenderGraph60(v).hash, h1);
  }
  assert.notEqual(buildRenderGraph60([]).hash, h1);
});

test('graphHash60 ignores a tampered stored hash field', () => {
  const g = buildRenderGraph60([layer()]);
  const tampered = { ...g, hash: 'forged', graphHash: 'forged' };
  assert.equal(graphHash60(tampered), g.hash);
});

test('dirtyNodes60: identical graphs dirty nothing, null prev dirties all', () => {
  const g = buildRenderGraph60([layer({ hasEffects: true })]);
  assert.deepEqual(dirtyNodes60(g, buildRenderGraph60(
    [layer({ hasEffects: true })])), []);
  assert.deepEqual(dirtyNodes60(null, g), g.nodes.map((n) => n.id));
});

test('dirtyNodes60: opacity/blend change dirties blend+output only', () => {
  const prev = buildRenderGraph60([layer({ hasEffects: true })]);
  assert.deepEqual(
    dirtyNodes60(prev, buildRenderGraph60(
      [layer({ hasEffects: true, opacity: 0.25 })])),
    ['blend:clip-a', 'output']);
  assert.deepEqual(
    dirtyNodes60(prev, buildRenderGraph60(
      [layer({ hasEffects: true, blendMode: 'overlay' })])),
    ['blend:clip-a', 'output']);
});

test('dirtyNodes60: kind change dirties source and everything downstream', () => {
  const prev = buildRenderGraph60([layer({ hasEffects: true })]);
  assert.deepEqual(
    dirtyNodes60(prev, buildRenderGraph60(
      [layer({ hasEffects: true, kind: 'image' })])),
    ['source:clip-a', 'effect:clip-a', 'blend:clip-a', 'output']);
});

test('dirtyNodes60: toggling effects on/off', () => {
  const off = buildRenderGraph60([layer()]);
  const on = buildRenderGraph60([layer({ hasEffects: true })]);
  assert.deepEqual(dirtyNodes60(off, on),
    ['effect:clip-a', 'blend:clip-a', 'output']);
  assert.deepEqual(dirtyNodes60(on, off), ['blend:clip-a', 'output']);
});

test('dirtyNodes60: adding/removing/reordering layers', () => {
  const one = buildRenderGraph60([layer({ clipId: 'a' })]);
  const two = buildRenderGraph60(
    [layer({ clipId: 'a' }), layer({ clipId: 'b', hasEffects: true })]);
  assert.deepEqual(dirtyNodes60(one, two),
    ['source:b', 'effect:b', 'blend:b', 'output']);
  assert.deepEqual(dirtyNodes60(two, one), ['output']);
  const swapped = buildRenderGraph60(
    [layer({ clipId: 'b', hasEffects: true }), layer({ clipId: 'a' })]);
  // Sources/effect unchanged; both blends + output re-render.
  assert.deepEqual(dirtyNodes60(two, swapped),
    ['blend:b', 'blend:a', 'output']);
  assert.deepEqual(dirtyNodes60(one, buildRenderGraph60([])), ['output']);
});

test('dirtyNodes60: bottom layer change propagates through upper blends', () => {
  const prev = buildRenderGraph60(
    [layer({ clipId: 'a' }), layer({ clipId: 'b' })]);
  const next = buildRenderGraph60(
    [layer({ clipId: 'a', opacity: 0.5 }), layer({ clipId: 'b' })]);
  assert.deepEqual(dirtyNodes60(prev, next),
    ['blend:a', 'blend:b', 'output']);
});

test('buildRenderGraph60 rejects malformed layers', () => {
  const bad: unknown[] = [
    null, 'layers', [null], [42],
    [layer({ clipId: '' })],
    [layer({ clipId: 'x'.repeat(257) })],
    [layer({ kind: '' })],
    [layer({ opacity: -0.1 })],
    [layer({ opacity: 1.1 })],
    [layer({ opacity: Number.NaN })],
    [layer({ opacity: Number.POSITIVE_INFINITY })],
    [layer({ blendMode: '' })],
    [{ ...layer(), hasEffects: 'yes' }],
    [{ clipId: 'a' }],
  ];
  for (const input of bad) {
    assert.throws(
      () => buildRenderGraph60(input as RenderLayer60[]), TypeError,
      JSON.stringify(input));
  }
  assert.throws(
    () => buildRenderGraph60(Array.from({ length: 1025 }, () => layer())),
    TypeError);
  // Boundary opacities are fine.
  assert.ok(buildRenderGraph60([layer({ opacity: 0 })]));
  assert.ok(buildRenderGraph60([layer({ opacity: 1 })]));
});

test('graph functions reject malformed graphs', () => {
  const g = buildRenderGraph60([layer()]);
  assert.throws(() => graphHash60(null as never), TypeError);
  assert.throws(() => graphHash60({ nodes: 'x', edges: [] } as never), TypeError);
  assert.throws(() => dirtyNodes60(g, { nodes: [{}], edges: [] } as never),
    TypeError);
  assert.throws(() => dirtyNodes60({ nodes: [], edges: [{}] } as never, g),
    TypeError);
});

// ---------------------------------------------------------- frame cache

test('cache get/put/has/evict basics with inferred byte size', () => {
  const cache = new FrameCache60(1024);
  const frame = new Uint8Array(256);
  assert.equal(cache.put('f1', frame), true);
  assert.equal(cache.get('f1'), frame);
  assert.equal(cache.has('f1'), true);
  assert.equal(cache.get('missing'), undefined);
  assert.deepEqual(cache.stats(),
    { hits: 1, misses: 1, bytes: 256, evictions: 0 });
  assert.equal(cache.evict('f1'), true);
  assert.equal(cache.evict('f1'), false);
  assert.equal(cache.stats().bytes, 0);
  assert.equal(cache.size, 0);
});

test('cache rejects items larger than capacity, keeping old entry', () => {
  const cache = new FrameCache60(100);
  assert.equal(cache.put('a', new Uint8Array(101)), false);
  assert.equal(cache.size, 0);
  assert.equal(cache.put('a', new Uint8Array(50)), true);
  assert.equal(cache.put('a', new Uint8Array(101)), false);
  assert.equal(cache.get('a')!.byteLength, 50);
  assert.equal(cache.stats().bytes, 50);
  // Exactly capacity fits.
  assert.equal(cache.put('b', new Uint8Array(100)), true);
  assert.equal(cache.stats().bytes, 100);
});

test('cache evicts least-recently-used first', () => {
  const cache = new FrameCache60<string>(300);
  cache.put('a', 'A', 100);
  cache.put('b', 'B', 100);
  cache.put('c', 'C', 100);
  assert.equal(cache.get('a'), 'A'); // a now most-recent; b is LRU
  cache.put('d', 'D', 100);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('c'), true);
  assert.equal(cache.has('d'), true);
  assert.equal(cache.stats().evictions, 1);
  assert.equal(cache.stats().bytes, 300);
});

test('cache replacement adjusts bytes and recency without eviction', () => {
  const cache = new FrameCache60<string>(300);
  cache.put('a', 'A', 100);
  cache.put('b', 'B', 100);
  cache.put('a', 'A2', 200);
  assert.equal(cache.stats().bytes, 300);
  assert.equal(cache.stats().evictions, 0);
  cache.put('c', 'C', 100); // evicts b (LRU), a was refreshed
  assert.equal(cache.has('b'), false);
  assert.equal(cache.get('a'), 'A2');
});

test('cache evicts multiple entries for one large item', () => {
  const cache = new FrameCache60<string>(300);
  cache.put('a', 'A', 100);
  cache.put('b', 'B', 100);
  cache.put('c', 'C', 100);
  cache.put('big', 'BIG', 250);
  assert.equal(cache.stats().evictions, 3);
  assert.equal(cache.stats().bytes, 250);
  assert.equal(cache.size, 1);
});

test('cache rejects invalid keys and sizes without side effects', () => {
  const cache = new FrameCache60<string>(100);
  for (const key of ['', 'x'.repeat(513), 42, null]) {
    assert.equal(cache.put(key as string, 'v', 10), false);
  }
  for (const size of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(cache.put('k', 'v', size), false, String(size));
  }
  assert.equal(cache.put('k', 'no-size-inferable'), false);
  assert.equal(cache.size, 0);
  assert.equal(cache.get('' as string), undefined);
  assert.equal(cache.stats().misses, 1);
});

test('cache constructor rejects invalid capacities', () => {
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY,
    '1024', null]) {
    assert.throws(() => new FrameCache60(bad as number), RangeError,
      String(bad));
  }
  assert.equal(new FrameCache60(1).maxBytes, 1);
});

test('cache clear drops entries but keeps cumulative counters', () => {
  const cache = new FrameCache60(100);
  cache.put('a', new Uint8Array(10));
  cache.get('a');
  cache.clear();
  assert.equal(cache.size, 0);
  assert.deepEqual(cache.stats(),
    { hits: 1, misses: 0, bytes: 0, evictions: 0 });
});

test('cache stats snapshot is a copy', () => {
  const cache = new FrameCache60(100);
  cache.put('a', new Uint8Array(10));
  const s = cache.stats();
  s.bytes = 999999;
  assert.equal(cache.stats().bytes, 10);
});

// ---------------------------------------------------------- perf monitor

test('perf monitor reports fps/avg/p95/max/samples', () => {
  const mon = new PerfMonitor60();
  let s = mon.record(10);
  assert.deepEqual(s, { fps: 100, avgMs: 10, p95Ms: 10, maxMs: 10, samples: 1 });
  for (let i = 0; i < 19; i++) s = mon.record(20);
  assert.equal(s.samples, 20);
  assert.equal(s.maxMs, 20);
  assert.equal(s.p95Ms, 20);
  assert.ok(Math.abs(s.avgMs - 19.5) < 1e-9);
  assert.ok(Math.abs(s.fps - 1000 / 19.5) < 1e-9);
});

test('perf p95 is nearest-rank, not max, on a spread', () => {
  const mon = new PerfMonitor60(1000);
  for (let ms = 1; ms <= 100; ms++) mon.record(ms);
  const s = mon.snapshot();
  assert.equal(s.p95Ms, 95);
  assert.equal(s.maxMs, 100);
  assert.equal(s.avgMs, 50.5);
});

test('perf window is bounded and drops oldest samples', () => {
  const mon = new PerfMonitor60(3);
  mon.record(100);
  mon.record(10);
  mon.record(10);
  const s = mon.record(10);
  assert.equal(s.samples, 3);
  assert.equal(s.maxMs, 10);
  assert.equal(s.avgMs, 10);
});

test('perf monitor ignores hostile samples without throwing', () => {
  const mon = new PerfMonitor60();
  mon.record(16);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5,
    60_001, '16', null, undefined]) {
    const s = mon.record(bad as number);
    assert.equal(s.samples, 1, String(bad));
    assert.equal(s.avgMs, 16);
  }
  assert.equal(mon.record(60_000).samples, 2); // boundary accepted
});

test('perf monitor empty snapshot and reset', () => {
  const mon = new PerfMonitor60();
  assert.deepEqual(mon.snapshot(),
    { fps: 0, avgMs: 0, p95Ms: 0, maxMs: 0, samples: 0 });
  mon.record(16);
  mon.reset();
  assert.equal(mon.snapshot().samples, 0);
});

test('perf monitor constructor validates window size', () => {
  for (const bad of [0, -1, 1.5, Number.NaN, 10_001]) {
    assert.throws(() => new PerfMonitor60(bad), RangeError, String(bad));
  }
  assert.equal(new PerfMonitor60(1).windowSize, 1);
  assert.equal(new PerfMonitor60().windowSize, 120);
});

// ---------------------------------------------------------- bench summary

test('bench summary ranks cpu/gpu/hybrid fastest first', () => {
  const summary = summarizeBench60([
    { kind: 'cpu', avgMs: 20, samples: 100 },
    { kind: 'gpu', avgMs: 8, samples: 100 },
    { kind: 'hybrid', avgMs: 10, samples: 100 },
  ]);
  assert.equal(summary.best, 'gpu');
  assert.deepEqual(summary.ranking.map((r) => r.kind),
    ['gpu', 'hybrid', 'cpu']);
  assert.equal(summary.gpuPresent, true);
  assert.equal(summary.ranking[0]!.slowdownVsBest, 1);
  assert.equal(summary.ranking[2]!.slowdownVsBest, 2.5);
  assert.equal(summary.ranking[0]!.fps, 125);
  assert.match(summary.noteEn, /GPU result is present/);
});

test('bench summary explicitly declares missing GPU result', () => {
  const summary = summarizeBench60([
    { kind: 'cpu', avgMs: 20 },
    { kind: 'hybrid', avgMs: 12 },
  ]);
  assert.equal(summary.best, 'hybrid');
  assert.equal(summary.gpuPresent, false);
  assert.match(summary.noteEn, /no standalone GPU result/);
  assert.match(summary.noteAr, /لا توجد نتيجة GPU/);
});

test('bench summary empty/invalid input has no best and no GPU', () => {
  for (const input of [[], null, undefined, 'fast',
    [{ kind: 'gpu', avgMs: Number.NaN }],
    [{ kind: 'tpu', avgMs: 1 }],
    [{ kind: 'cpu', avgMs: -3 }],
    [null, 42]]) {
    const summary = summarizeBench60(input as BenchResult60[]);
    assert.equal(summary.best, null, JSON.stringify(input));
    assert.deepEqual(summary.ranking, []);
    assert.equal(summary.gpuPresent, false);
    assert.match(summary.noteEn, /no GPU result/);
  }
});

test('bench summary aggregates repeated runs sample-weighted', () => {
  const summary = summarizeBench60([
    { kind: 'cpu', avgMs: 10, samples: 300 },
    { kind: 'cpu', avgMs: 20, samples: 100 },
    { kind: 'gpu', avgMs: 12, samples: 50 },
  ]);
  const cpu = summary.ranking.find((r) => r.kind === 'cpu')!;
  assert.equal(cpu.avgMs, 12.5);
  assert.equal(cpu.samples, 400);
  assert.equal(summary.best, 'gpu');
});

test('bench summary ties break toward the simpler route', () => {
  const summary = summarizeBench60([
    { kind: 'hybrid', avgMs: 10 },
    { kind: 'gpu', avgMs: 10 },
    { kind: 'cpu', avgMs: 10 },
  ]);
  assert.deepEqual(summary.ranking.map((r) => r.kind),
    ['cpu', 'gpu', 'hybrid']);
  assert.equal(summary.best, 'cpu');
});

// ---------------------------------------------------------- settings

test('settings: full valid input passes through', () => {
  const r = validateEngineSettings60({
    mode: 'gpu-preferred', threads: 8, cacheMB: 1024,
    nativeEnhance: 'sharpen',
  });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(r.settings, {
      mode: 'gpu-preferred', threads: 8, cacheMB: 1024,
      nativeEnhance: 'sharpen',
    });
    assert.deepEqual(r.errors, []);
  }
});

test('settings: missing fields fall back to defaults', () => {
  const r = validateEngineSettings60({});
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.settings, { ...DEFAULT_ENGINE_SETTINGS60 });
  const partial = validateEngineSettings60({ mode: 'cpu-only' });
  assert.equal(partial.ok, true);
  if (partial.ok) {
    assert.equal(partial.settings.mode, 'cpu-only');
    assert.equal(partial.settings.cacheMB,
      DEFAULT_ENGINE_SETTINGS60.cacheMB);
  }
});

test('settings: boundary values accepted, just outside rejected', () => {
  assert.equal(validateEngineSettings60({ threads: 0 }).ok, true);
  assert.equal(validateEngineSettings60({ threads: 64 }).ok, true);
  assert.equal(validateEngineSettings60({ threads: 65 }).ok, false);
  assert.equal(validateEngineSettings60({ threads: -1 }).ok, false);
  assert.equal(validateEngineSettings60({ cacheMB: 16 }).ok, true);
  assert.equal(validateEngineSettings60({ cacheMB: 4096 }).ok, true);
  assert.equal(validateEngineSettings60({ cacheMB: 15 }).ok, false);
  assert.equal(validateEngineSettings60({ cacheMB: 4097 }).ok, false);
});

test('settings: every enum value accepted, others rejected', () => {
  for (const mode of ['auto', 'cpu-only', 'gpu-preferred', 'gpu-only']) {
    assert.equal(validateEngineSettings60({ mode }).ok, true, mode);
  }
  for (const nativeEnhance of ['none', 'sharpen', 'denoise']) {
    assert.equal(validateEngineSettings60({ nativeEnhance }).ok, true);
  }
  assert.equal(validateEngineSettings60({ mode: 'AUTO' }).ok, false);
  assert.equal(validateEngineSettings60({ mode: 'gpu' }).ok, false);
  assert.equal(validateEngineSettings60({ nativeEnhance: 'upscale' }).ok,
    false);
});

test('settings: hostile value types rejected', () => {
  const bad: unknown[] = [
    { threads: '8' }, { threads: 8.5 }, { threads: Number.NaN },
    { threads: Number.POSITIVE_INFINITY }, { threads: true },
    { threads: null }, { cacheMB: '512' }, { cacheMB: 512.5 },
    { cacheMB: Number.NaN }, { mode: 42 }, { mode: null },
    { nativeEnhance: ['sharpen'] }, { threads: [8] },
    { threads: { valueOf: () => 8 } },
  ];
  for (const input of bad) {
    const r = validateEngineSettings60(input);
    assert.equal(r.ok, false, JSON.stringify(input));
    assert.equal(r.settings, null);
    assert.ok(r.errors.length > 0);
  }
});

test('settings: excess/unknown keys rejected, incl. __proto__ and symbols', () => {
  assert.equal(validateEngineSettings60({ mode: 'auto', turbo: true }).ok,
    false);
  const proto = JSON.parse('{"mode":"auto","__proto__":{"polluted":true}}');
  const r = validateEngineSettings60(proto);
  assert.equal(r.ok, false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(validateEngineSettings60(
    { mode: 'auto', [Symbol('x')]: 1 }).ok, false);
  assert.equal(validateEngineSettings60({ constructor: {} }).ok, false);
});

test('settings: non-object and non-plain inputs rejected', () => {
  for (const input of [null, undefined, 42, 'auto', true,
    [], ['auto'], new Date(), new Map()]) {
    assert.equal(validateEngineSettings60(input).ok, false, String(input));
  }
  // Null-prototype plain object is fine.
  const bare = Object.create(null) as Record<string, unknown>;
  bare.mode = 'gpu-only';
  assert.equal(validateEngineSettings60(bare).ok, true);
});

test('settings: throwing getter rejected, input never mutated', () => {
  const evil: Record<string, unknown> = {};
  Object.defineProperty(evil, 'threads', {
    enumerable: true,
    get() { throw new Error('boom'); },
  });
  assert.equal(validateEngineSettings60(evil).ok, false);

  const input = { mode: 'auto', threads: 4 };
  const snapshot = JSON.stringify(input);
  validateEngineSettings60(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('settings: multiple errors are all reported with stable codes', () => {
  const r = validateEngineSettings60(
    { mode: 'x', threads: 999, cacheMB: 1, extra: 1 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.includes('mode:invalid'));
  assert.ok(r.errors.includes('threads:range-0-64'));
  assert.ok(r.errors.includes('cacheMB:range-16-4096'));
  assert.ok(r.errors.some((e) => e.startsWith('settings:unknown-key:')));
});
