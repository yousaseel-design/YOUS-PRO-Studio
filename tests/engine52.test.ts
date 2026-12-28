import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AdaptivePreviewScale52, ByteLruCache52, CancelledError52,
  CancellationSource52, ObjectPool52, estimateVram52, measureSync52,
  planExportChunks52, planProxy52, processWithBudget52, runChunked52,
} from '../src/core/engine52.js';

const MB = 1024 * 1024;

// ------------------------------------------------------------ LRU cache

test('byte LRU: evicts least-recently-used by bytes and by count', () => {
  const evicted: string[] = [];
  const cache = new ByteLruCache52<string>(100, 10, (k) => evicted.push(k));
  assert.equal(cache.set('a', 'A', 40), true);
  cache.set('b', 'B', 40);
  cache.set('c', 'C', 40); // 120 > 100 -> evict a
  assert.deepEqual(evicted, ['a']);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.stats().bytes, 80);
  // get promotes: b is now MRU, so the next eviction takes c.
  assert.equal(cache.get('b'), 'B');
  cache.set('d', 'D', 40);
  assert.deepEqual(evicted, ['a', 'c']);
  assert.deepEqual(cache.keysOldestFirst(), ['b', 'd']);
  // peek does not promote.
  assert.equal(cache.peek('b'), 'B');
  cache.set('e', 'E', 40);
  assert.deepEqual(evicted, ['a', 'c', 'b']);
  // Replacing a key adjusts byte accounting.
  cache.set('d', 'D2', 10);
  assert.equal(cache.stats().bytes, 50);
  assert.equal(cache.get('d'), 'D2');
  // Oversize item is rejected without flushing the cache.
  assert.equal(cache.set('huge', 'H', 101), false);
  assert.equal(cache.stats().rejectedOversize, 1);
  assert.equal(cache.has('d'), true);
  // Entry-count bound.
  const small = new ByteLruCache52<number>(1_000_000, 2);
  small.set('x', 1, 1);
  small.set('y', 2, 1);
  small.set('z', 3, 1);
  assert.deepEqual(small.keysOldestFirst(), ['y', 'z']);
  // Stats + delete + clear (clear notifies onEvict).
  const stats = cache.stats();
  assert.ok(stats.hits >= 2 && stats.misses >= 1 && stats.evictions === 3);
  assert.equal(cache.delete('d'), true);
  assert.equal(cache.delete('d'), false);
  const before = evicted.length;
  cache.clear();
  assert.ok(evicted.length > before);
  assert.equal(cache.stats().entries, 0);
  assert.throws(() => new ByteLruCache52(0), RangeError);
  assert.throws(() => cache.set('k', 'v', -1), RangeError);
});

test('object pool: reuse, reset, bounded idle, double-release safe', () => {
  let made = 0;
  const pool = new ObjectPool52(
    () => ({ id: ++made, dirty: false }),
    (o) => { o.dirty = false; },
    2,
  );
  const a = pool.acquire();
  const b = pool.acquire();
  a.dirty = true;
  pool.release(a);
  const c = pool.acquire();
  assert.equal(c, a); // reused
  assert.equal(c.dirty, false); // reset ran
  pool.release(c);
  pool.release(c); // double release ignored
  pool.release({ id: 999, dirty: false }); // foreign object ignored
  assert.equal(pool.stats().idle, 1);
  pool.release(b);
  const d = pool.acquire();
  const e = pool.acquire();
  const f = pool.acquire();
  pool.release(d);
  pool.release(e);
  pool.release(f); // idle cap 2 -> one dropped
  const stats = pool.stats();
  assert.equal(stats.idle, 2);
  assert.equal(stats.droppedOverflow, 1);
  assert.equal(stats.inUse, 0);
  pool.drain();
  assert.equal(pool.stats().idle, 0);
});

// ------------------------------------------------------------ proxy

test('proxy plan: 4K/8K downscale, even dims, native detection, budgets', () => {
  const uhd = planProxy52(3840, 2160);
  assert.deepEqual([uhd.width, uhd.height], [1920, 1080]);
  assert.equal(uhd.isNative, false);
  assert.ok(Math.abs(uhd.scale - 0.5) < 1e-9);
  assert.equal(uhd.frameBytes, 1920 * 1080 * 4);
  const eightK = planProxy52(7680, 4320);
  assert.deepEqual([eightK.width, eightK.height], [1920, 1080]);
  // Vertical 4K: long edge is the height.
  const vertical = planProxy52(2160, 3840);
  assert.deepEqual([vertical.width, vertical.height], [1080, 1920]);
  // Already small: native, no upscale, odd dims rounded down to even.
  const hd = planProxy52(1280, 720);
  assert.equal(hd.isNative, true);
  assert.deepEqual([hd.width, hd.height], [1280, 720]);
  assert.deepEqual(
    [planProxy52(1919, 1079).width, planProxy52(1919, 1079).height],
    [1918, 1078],
  );
  // Height cap binds before long edge.
  const capped = planProxy52(3840, 2160, { maxHeight: 720 });
  assert.deepEqual([capped.width, capped.height], [1280, 720]);
  // Pixel budget binds.
  const budgeted = planProxy52(3840, 2160, { maxPixels: 1280 * 720 });
  assert.ok(budgeted.width * budgeted.height <= 1280 * 720);
  // Bitrate suggestion is sane and bounded.
  assert.ok(uhd.suggestedBitrateBps > 1_000_000 && uhd.suggestedBitrateBps <= 25_000_000);
  assert.throws(() => planProxy52(0, 100), RangeError);
});

// ------------------------------------------------------------ export chunks

test('export chunking covers exactly and respects the memory budget', () => {
  // 1080p, 4 layers + accumulator = 5 RGBA frames of ~8.3MB per frame-step.
  const plan = planExportChunks52({
    totalFrames: 1000, width: 1920, height: 1080,
    memoryBudgetBytes: 256 * MB, layers: 4,
  });
  assert.equal(plan.bytesPerFrame, 1920 * 1080 * 4 * 5);
  assert.equal(plan.framesPerChunk, Math.floor(256 * MB / plan.bytesPerFrame));
  let cursor = 0;
  for (const chunk of plan.chunks) {
    assert.equal(chunk.startFrame, cursor);
    assert.ok(chunk.estimatedBytes <= 256 * MB);
    cursor = chunk.endFrame;
  }
  assert.equal(cursor, 1000);
  // 4K with a tight budget still progresses at minChunkFrames.
  const tight = planExportChunks52({
    totalFrames: 90, width: 3840, height: 2160,
    memoryBudgetBytes: 16 * MB, layers: 8, minChunkFrames: 5,
  });
  assert.equal(tight.framesPerChunk, 5);
  assert.equal(tight.chunks.length, 18);
  // Huge budget is capped by maxChunkFrames; zero frames -> no chunks.
  const capped = planExportChunks52({
    totalFrames: 5000, width: 640, height: 360,
    memoryBudgetBytes: 64 * 1024 * MB, maxChunkFrames: 600,
  });
  assert.equal(capped.framesPerChunk, 600);
  assert.equal(planExportChunks52({
    totalFrames: 0, width: 640, height: 360, memoryBudgetBytes: MB,
  }).chunks.length, 0);
  assert.throws(() => planExportChunks52({
    totalFrames: -1, width: 640, height: 360, memoryBudgetBytes: MB,
  }), RangeError);
});

// ------------------------------------------------------------ VRAM

test('VRAM estimate: layers, mipmaps, copies, framebuffers, overhead', () => {
  const est = estimateVram52({
    frameWidth: 1920, frameHeight: 1080,
    layers: [
      { width: 3840, height: 2160 }, // 4K source texture
      { width: 1920, height: 1080, mipmaps: true, copies: 2 },
    ],
    framebuffers: 2,
    overheadFactor: 1,
  });
  assert.equal(est.breakdownBytes[0], 3840 * 2160 * 4);
  assert.equal(est.breakdownBytes[1], Math.ceil(1920 * 1080 * 4 * (4 / 3) * 2));
  assert.equal(est.breakdownBytes[2], 1920 * 1080 * 4 * 2);
  assert.equal(est.bytes, est.breakdownBytes.reduce((s, b) => s + b, 0));
  assert.ok(Math.abs(est.mebibytes - est.bytes / MB) < 1e-9);
  // Default overhead inflates by 10%; 4K stack is meaningfully bigger.
  const uhd = estimateVram52({
    frameWidth: 3840, frameHeight: 2160,
    layers: Array.from({ length: 6 }, () => ({ width: 3840, height: 2160 })),
  });
  assert.ok(uhd.mebibytes > 200, `4K VRAM ${uhd.mebibytes}MiB`);
  assert.throws(() => estimateVram52({
    frameWidth: 0, frameHeight: 10, layers: [],
  }), RangeError);
});

// ------------------------------------------------------------ cancellation

test('cooperative cancellation: token, listeners, chunked runner', async () => {
  const source = new CancellationSource52();
  assert.equal(source.token.cancelled, false);
  let notified = 0;
  const off = source.token.onCancel(() => { notified++; });
  source.token.onCancel(() => { throw new Error('listener boom'); });
  source.cancel('user');
  source.cancel('again'); // idempotent
  assert.equal(source.token.cancelled, true);
  assert.equal(source.token.reason, 'user');
  assert.equal(notified, 1);
  off();
  assert.throws(() => source.token.throwIfCancelled(), CancelledError52);
  // Late listener fires immediately.
  let late = 0;
  source.token.onCancel(() => { late++; });
  assert.equal(late, 1);

  // Chunked runner completes and reports progress.
  const progress: number[] = [];
  const done = await runChunked52({
    total: 100, chunkSize: 30,
    fn: () => undefined,
    onProgress: (completed) => progress.push(completed),
    yieldFn: () => Promise.resolve(),
  });
  assert.equal(done, 100);
  assert.deepEqual(progress, [30, 60, 90, 100]);

  // Cancel mid-run stops before the next chunk.
  const source2 = new CancellationSource52();
  let processed = 0;
  await assert.rejects(
    runChunked52({
      total: 100, chunkSize: 10,
      fn: (start, end) => {
        processed = end;
        if (end >= 30) source2.cancel();
      },
      token: source2.token,
      yieldFn: () => Promise.resolve(),
    }),
    CancelledError52,
  );
  assert.equal(processed, 30);
});

test('time-sliced processing respects budget and resumes', () => {
  const items = Array.from({ length: 1000 }, (_, i) => i);
  let clock = 0;
  const now = () => clock;
  const seen: number[] = [];
  const first = processWithBudget52({
    items, budgetMs: 25, now, checkEvery: 100,
    fn: (item) => { seen.push(item); clock += 0.25; },
  });
  assert.equal(first.done, false);
  assert.equal(first.nextIndex, 100); // 100 items * 0.25ms = budget spent
  const rest = processWithBudget52({
    items, startIndex: first.nextIndex, budgetMs: 10_000, now, checkEvery: 100,
    fn: (item) => { seen.push(item); },
  });
  assert.equal(rest.done, true);
  assert.equal(seen.length, 1000);
  assert.equal(seen[999], 999);
  // Cancellation aborts the slice.
  const source = new CancellationSource52();
  source.cancel();
  assert.throws(() => processWithBudget52({
    items, budgetMs: 10, token: source.token, fn: () => undefined,
  }), CancelledError52);
});

// ------------------------------------------------------------ adaptive scale

test('adaptive preview scale steps down under load, recovers slowly', () => {
  const adaptive = new AdaptivePreviewScale52(33);
  assert.equal(adaptive.scale, 1);
  // Fast frames keep full scale.
  for (let i = 0; i < 20; i++) adaptive.observe(10);
  assert.equal(adaptive.scale, 1);
  // Sustained slow frames step down (not all the way in one spike).
  let scale = adaptive.observe(90);
  for (let i = 0; i < 30; i++) scale = adaptive.observe(90);
  assert.ok(scale < 1 && scale >= 0.25, `scale under load ${scale}`);
  const loadedScale = scale;
  // A few fast frames do not bounce it back (hysteresis)...
  for (let i = 0; i < 5; i++) adaptive.observe(5);
  assert.equal(adaptive.scale, loadedScale);
  // ...but sustained headroom recovers it.
  for (let i = 0; i < 400; i++) adaptive.observe(5);
  assert.equal(adaptive.scale, 1);
  adaptive.reset();
  assert.equal(adaptive.scale, 1);
  assert.equal(adaptive.emaFrameMs, null);
  // Garbage input is ignored.
  assert.equal(adaptive.observe(Number.NaN), 1);
});

// ------------------------------------------------------------ measurements

test('measurements: LRU + chunk planning throughput (reported, loose bound)', () => {
  const cache = new ByteLruCache52<number>(64 * MB, 100_000);
  const lru = measureSync52('lru set+get 50k', 50_000, (i) => {
    cache.set(`frame-${i % 5000}`, i, 1920 * 1080 * 4);
    cache.get(`frame-${(i * 7) % 5000}`);
  });
  console.log(
    `PERF52 ${lru.label}: ${lru.totalMs.toFixed(2)}ms total, ${lru.perOpUs.toFixed(2)}us/op`,
  );
  assert.ok(lru.totalMs < 5000, `LRU too slow: ${lru.totalMs}ms`);
  assert.ok(cache.stats().bytes <= 64 * MB);

  const planning = measureSync52('export chunk plan 10k', 10_000, () => {
    planExportChunks52({
      totalFrames: 108_000, width: 3840, height: 2160,
      memoryBudgetBytes: 64 * 1024 * MB, layers: 6,
    });
  });
  console.log(
    `PERF52 ${planning.label}: ${planning.totalMs.toFixed(2)}ms total, `
    + `${planning.perOpUs.toFixed(2)}us/op`,
  );
  assert.ok(planning.totalMs < 5000);
});
