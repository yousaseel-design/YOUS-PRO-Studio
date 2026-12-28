// YOUS-PRO Studio 5.5 path B: premium Visual Browser (473 items), media
// library, and collapsible Inspector. Pure-logic tests plus DOM tests on
// a small fake-DOM shim (no jsdom in this repo). Animated previews are
// driven by an injected manual scheduler so progress/stop are asserted
// deterministically; virtualization/progressive rendering assert that
// only a window/chunk of a large library is in the DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AnimatedPreview55, ChunkedRender55, RecentStore55, VisualBrowser54,
  browserColumns55, browserItemAnimatable55, browserItemMeta55,
  browserWindow55, buildBrowserCatalog, drawBrowserPreview,
  searchBrowserCatalog, type PreviewScheduler55,
} from '../src/renderer/ui54-browser.js';
import {
  Library54, LruCache55, assetDetails55, assetFolder55, countMissing55,
  filterMediaAssets, libraryFolders55, missingMediaInfo55, virtualWindow,
  type Library54Host,
} from '../src/renderer/ui54-library.js';
import {
  INSPECTOR_SECTIONS_55, Inspector54, inspectorSectionSummary55,
  normalizeHexColor55, parseOpenSections55, toggleOpenSection55,
} from '../src/renderer/ui54-inspector.js';
import type { MediaAsset } from '../src/core/model.js';
import { addMediaClip, clipOf, makeAsset, makeFixture } from './helpers.js';

// ------------------------------------------------------------- fake DOM
type Listener = (ev: Record<string, unknown>) => void;

class FakeCtx {
  calls: unknown[][] = [];
  fillStyle = '';
  strokeStyle = '';
  font = '';
  textAlign = '';
  textBaseline = '';
  globalAlpha = 1;
  lineWidth = 1;
  private rec(name: string, ...args: unknown[]): void { this.calls.push([name, ...args]); }
  fillRect(...a: unknown[]): void { this.rec('fillRect', ...a); }
  clearRect(...a: unknown[]): void { this.rec('clearRect', ...a); }
  fillText(...a: unknown[]): void { this.rec('fillText', ...a); }
  beginPath(): void { this.rec('beginPath'); }
  arc(...a: unknown[]): void { this.rec('arc', ...a); }
  fill(): void { this.rec('fill'); }
  stroke(): void { this.rec('stroke'); }
  moveTo(...a: unknown[]): void { this.rec('moveTo', ...a); }
  lineTo(...a: unknown[]): void { this.rec('lineTo', ...a); }
  save(): void { this.rec('save'); }
  restore(): void { this.rec('restore'); }
  translate(...a: unknown[]): void { this.rec('translate', ...a); }
  rotate(...a: unknown[]): void { this.rec('rotate', ...a); }
  scale(...a: unknown[]): void { this.rec('scale', ...a); }
  clip(): void { this.rec('clip'); }
  closePath(): void { this.rec('closePath'); }
  drawImage(...a: unknown[]): void { this.rec('drawImage', ...a); }
  rect(...a: unknown[]): void { this.rec('rect', ...a); }
  createLinearGradient(...a: unknown[]): { addColorStop(): void } {
    this.rec('createLinearGradient', ...a);
    return { addColorStop: () => this.rec('addColorStop') };
  }
  createRadialGradient(...a: unknown[]): { addColorStop(): void } {
    this.rec('createRadialGradient', ...a);
    return { addColorStop: () => this.rec('addColorStop') };
  }
}

class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  className = '';
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  value = '';
  checked = false;
  disabled = false;
  hidden = false;
  draggable = false;
  tabIndex = -1;
  width = 0;
  height = 0;
  clientWidth = 0;
  clientHeight = 0;
  offsetHeight = 0;
  scrollTop = 0;
  isConnected = true;
  private text = '';
  private ctx: FakeCtx | null = null;
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
  get parentElement(): FakeElement | null { return this.parent; }
  get classList(): {
    add(...c: string[]): void; remove(...c: string[]): void;
    toggle(c: string, force?: boolean): boolean; contains(c: string): boolean;
  } {
    const self = this;
    return {
      add(...c: string[]): void {
        for (const x of c) if (!self.classList.contains(x)) {
          self.className = self.className ? `${self.className} ${x}` : x;
        }
      },
      remove(...c: string[]): void {
        self.className = self.className.split(' ').filter((x) => x && !c.includes(x)).join(' ');
      },
      toggle(c: string, force?: boolean): boolean {
        const has = self.classList.contains(c);
        const next = force ?? !has;
        if (next) self.classList.add(c); else self.classList.remove(c);
        return next;
      },
      contains(c: string): boolean { return self.className.split(' ').includes(c); },
    };
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) { this.text = v; this.children = []; }
  append(...nodes: FakeElement[]): void {
    for (const n of nodes) { n.parent = this; this.children.push(n); }
  }
  appendChild(n: FakeElement): FakeElement { this.append(n); return n; }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = [];
    this.text = '';
    this.append(...nodes);
  }
  remove(): void {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  after(...nodes: FakeElement[]): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    nodes.forEach((n, i) => {
      n.parent = this.parent;
      this.parent!.children.splice(idx + 1 + i, 0, n);
    });
  }
  before(...nodes: FakeElement[]): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    nodes.forEach((n, i) => {
      n.parent = this.parent;
      this.parent!.children.splice(idx + i, 0, n);
    });
  }
  replaceWith(node: FakeElement): void {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    node.parent = this.parent;
    this.parent.children[idx] = node;
    this.parent = null;
  }
  closest(sel: string): FakeElement | null {
    let node: FakeElement | null = this;
    while (node) {
      if (sel.split(',').some((part) => {
        const p = part.trim();
        return p.startsWith('.')
          ? node!.classList.contains(p.slice(1))
          : node!.tagName.toLowerCase() === p;
      })) return node;
      node = node.parent;
    }
    return null;
  }
  setAttribute(k: string, v: string): void { this.attributes.set(k, v); }
  getAttribute(k: string): string | null { return this.attributes.get(k) ?? null; }
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  dispatchEvent(ev: Record<string, unknown>): boolean {
    const event = {
      ...ev, target: this,
      preventDefault: () => undefined, stopPropagation: () => undefined,
    };
    for (const fn of this.listeners.get(String(ev.type)) ?? []) fn(event);
    return true;
  }
  click(): void { this.dispatchEvent({ type: 'click' }); }
  querySelector(sel: string): FakeElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): FakeElement[] {
    const clean = sel.replace(':scope > ', '');
    const out: FakeElement[] = [];
    const match = (n: FakeElement): boolean => {
      if (clean.startsWith('.')) return n.classList.contains(clean.slice(1));
      if (clean.includes('.')) {
        const [tag, cls] = clean.split('.');
        return n.tagName.toLowerCase() === tag && n.classList.contains(cls!);
      }
      return n.tagName.toLowerCase() === clean;
    };
    const walk = (n: FakeElement): void => {
      for (const c of n.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  getContext(_kind: string): FakeCtx {
    if (!this.ctx) this.ctx = new FakeCtx();
    return this.ctx;
  }
  toDataURL(): string { return 'data:image/png;base64,AAAA'; }
  focus(): void { /* noop */ }
}

const memoryStorage = new Map<string, string>();
function installDom(): void {
  const g = globalThis as Record<string, unknown>;
  if (g.document) return;
  g.document = {
    createElement: (tag: string) => new FakeElement(tag),
    createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
    createTextNode: (text: string) => {
      const n = new FakeElement('#text');
      n.textContent = text;
      return n;
    },
    activeElement: null,
    body: new FakeElement('body'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  g.window = g;
  g.matchMedia = () => ({ matches: false, addEventListener: () => undefined });
  g.Image = class {
    onload: (() => void) | null = null;
    complete = true;
    naturalWidth = 10;
    set src(_v: string) { this.onload?.(); }
  };
  g.localStorage = {
    getItem: (k: string) => memoryStorage.get(k) ?? null,
    setItem: (k: string, v: string) => { memoryStorage.set(k, v); },
    removeItem: (k: string) => { memoryStorage.delete(k); },
  };
  g.requestAnimationFrame = (cb: (ts: number) => void) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id as unknown as NodeJS.Timeout);
}

installDom();

function buttonByText(root: FakeElement, text: string): FakeElement | undefined {
  return root.querySelectorAll('button').find((b) => b.textContent.includes(text));
}

// ------------------------------------------------------------- animated preview
test('animated preview advances progress over time and stop() halts + restores once', () => {
  let now = 1000;
  let nextId = 1;
  const pending = new Map<number, (ts: number) => void>();
  const scheduler: PreviewScheduler55 = {
    request: (cb) => { const id = nextId++; pending.set(id, cb); return id; },
    cancel: (id) => { pending.delete(id); },
    now: () => now,
  };
  const frame = (ts: number) => {
    now = ts;
    const cbs = [...pending.values()];
    pending.clear();
    for (const cb of cbs) cb(ts);
  };
  const drawn: number[] = [];
  let restores = 0;
  const anim = new AnimatedPreview55(
    (p) => drawn.push(p), () => { restores += 1; }, scheduler, 1600);
  anim.start();
  assert.equal(anim.isRunning, true);
  frame(1000); // p = 0
  frame(1400); // p = 0.25
  frame(1800); // p = 0.5
  frame(2600); // p wraps to 0
  assert.deepEqual(drawn, [0, 0.25, 0.5, 0]);
  assert.equal(anim.progress, 0);
  anim.stop();
  assert.equal(anim.isRunning, false);
  assert.equal(restores, 1);
  frame(3000); // nothing scheduled anymore
  assert.equal(drawn.length, 4, 'no draws after stop');
  anim.stop(); // idempotent: restore not called again
  assert.equal(restores, 1);
  // Restart works after stop.
  anim.start();
  frame(3400);
  assert.equal(drawn.length, 5);
  anim.stop();
});

test('hover drawing really changes with progress for transitions and effects', () => {
  const catalog = buildBrowserCatalog();
  for (const kind of ['transition52', 'transition51', 'clip-effect', 'particle52']) {
    const item = catalog.find((it) => it.payload.kind === kind)!;
    assert.equal(browserItemAnimatable55(item), true, kind);
    const callsAt = (p: number): string => {
      const canvas = new FakeElement('canvas');
      const ctx = canvas.getContext('2d');
      drawBrowserPreview(
        ctx as unknown as CanvasRenderingContext2D, item, 480, 270, p);
      return JSON.stringify(ctx.calls);
    };
    assert.notEqual(callsAt(0.1), callsAt(0.9), `${kind}: progress changes drawing`);
    assert.equal(callsAt(0.5), callsAt(0.5), `${kind}: deterministic`);
  }
  const emoji = catalog.find((it) => it.category === 'emoji')!;
  assert.equal(browserItemAnimatable55(emoji), false);
  assert.ok(browserItemMeta55(emoji).includes('إيموجي'));
});

// ------------------------------------------------------------- browser filters
test('browser filters: category + favorites + recent + sort combine for real', () => {
  const catalog = buildBrowserCatalog();
  assert.equal(catalog.length, 473);
  const tpl = catalog.filter((it) => it.category === 'template');
  const favs = new Set([tpl[0]!.id, tpl[1]!.id]);
  const recentIds = [tpl[1]!.id, tpl[0]!.id, catalog[0]!.id];
  // Favorites only within templates.
  assert.equal(searchBrowserCatalog(catalog, '', {
    category: 'template', favoritesOnly: true, favorites: favs,
  }).length, 2);
  // Recent only: exactly the used ids, most recent first.
  const recent = searchBrowserCatalog(catalog, '', { recentOnly: true, recentIds });
  assert.deepEqual(recent.map((it) => it.id), recentIds);
  // Recent + favorites intersect.
  assert.deepEqual(
    searchBrowserCatalog(catalog, '', {
      recentOnly: true, recentIds, favoritesOnly: true, favorites: favs,
    }).map((it) => it.id),
    [tpl[1]!.id, tpl[0]!.id]);
  // Sort by title is alphabetical; sort by recent puts used items first.
  const byTitle = searchBrowserCatalog(catalog, '', { category: 'cinematic', sort: 'title' });
  const titles = byTitle.map((it) => it.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, 'ar')));
  const byRecent = searchBrowserCatalog(catalog, '', { sort: 'recent', recentIds });
  assert.deepEqual(byRecent.slice(0, 3).map((it) => it.id), recentIds);
  // Search still Arabic-tolerant on top of filters.
  assert.ok(searchBrowserCatalog(catalog, 'نيون', { category: 'template' }).length >= 1);
});

test('recent store: touch moves to front, caps, persists, prunes unknown', () => {
  let saved: string[] = [];
  const adapter = { load: () => saved, save: (ids: string[]) => { saved = ids; } };
  const store = new RecentStore55(adapter, 3);
  store.touch('a'); store.touch('b'); store.touch('a'); store.touch('c'); store.touch('d');
  assert.deepEqual(store.list(), ['d', 'c', 'a']);
  assert.deepEqual(new RecentStore55(adapter, 3).list(), ['d', 'c', 'a']);
  store.prune(new Set(['d', 'a']));
  assert.deepEqual(store.list(), ['d', 'a']);
  store.clear();
  assert.deepEqual(store.list(), []);
});

// ------------------------------------------------------------- virtualization / progressive
test('virtual window + columns math bounds a multi-thousand grid', () => {
  assert.equal(browserColumns55(1200), 5);
  assert.equal(browserColumns55(0), 1);
  const win = browserWindow55(5000, 5, 300, 300 * 100, 900);
  assert.ok(win.end - win.start <= 5 * 9, `window ${win.start}..${win.end} bounded`);
  assert.ok(win.start <= 500 && win.end > 500);
  assert.deepEqual(browserWindow55(0, 5, 300, 0, 900), { start: 0, end: 0 });
  const last = browserWindow55(473, 4, 300, 300 * 200, 900);
  assert.equal(last.end, 473);
  // Library virtual window (same contract, list mode).
  const lib = virtualWindow(3000, 96, 1, 96 * 1500, 600);
  assert.ok(lib.end - lib.start < 30);
});

test('chunked rendering: first chunk bounded, advance reaches the total', () => {
  const chunk = new ChunkedRender55(473, 60);
  assert.equal(chunk.rendered, 60);
  assert.equal(chunk.done, false);
  assert.equal(chunk.remaining, 413);
  let guard = 0;
  while (!chunk.done && guard++ < 50) chunk.advance();
  assert.equal(chunk.rendered, 473);
  assert.equal(chunk.advance(), 473);
});

test('visual browser progressively renders 473 cards and records recents on apply', () => {
  const g = globalThis as Record<string, unknown>;
  const observers: { cb: (e: unknown[]) => void; targets: FakeElement[] }[] = [];
  class FakeIO {
    targets: FakeElement[] = [];
    constructor(public cb: (e: unknown[]) => void) { observers.push(this); }
    observe(t: FakeElement): void { this.targets.push(t); }
    unobserve(t: FakeElement): void {
      this.targets = this.targets.filter((x) => x !== t);
    }
    disconnect(): void { this.targets = []; }
  }
  g.IntersectionObserver = FakeIO;
  try {
    const root = new FakeElement('div');
    root.clientWidth = 1100;
    const applied: string[] = [];
    const browser = new VisualBrowser54(root as unknown as HTMLElement, {
      apply: (item) => { applied.push(item.id); return true; },
      favorites: { load: () => [], save: () => undefined },
      recent: { load: () => [], save: () => undefined },
    });
    browser.render();
    const grid = root.querySelector('.ui54-browser-grid')!;
    assert.ok(grid.children.length < 473,
      `first chunk ${grid.children.length} < 473`);
    assert.ok(grid.children.length >= 36);
    assert.ok(buttonByText(root, 'عرض المزيد'), 'show-more fallback exists');
    // 5.8 virtualization: advancing keeps DOM bounded (two chunks max)
    // while the window reaches the end of the 473-item catalog.
    let guard = 0;
    while (browser.windowRange58.end < 473 && guard++ < 50) browser.advanceChunk();
    assert.equal(browser.windowRange58.end, 473);
    assert.ok(grid.children.length <= 121,
      `bounded DOM window: ${grid.children.length} nodes for 473 items`);
    assert.equal(buttonByText(root, 'عرض المزيد'), undefined);
    // Scrolling back up restores earlier cards.
    guard = 0;
    while (browser.windowRange58.start > 0 && guard++ < 50) browser.retreatChunk58();
    assert.equal(browser.windowRange58.start, 0);
    assert.ok(grid.children.length <= 121);
    // Cards are large, carry meta info, and have preview + apply + fav.
    const card = grid.children[0]!;
    const canvas = card.querySelector('canvas')!;
    assert.equal(canvas.width, 480);
    assert.equal(canvas.height, 270);
    assert.ok(card.querySelector('.ui55-card-meta')!.textContent.length > 0);
    assert.ok(buttonByText(card, 'معاينة'));
    // Apply records the item as recent.
    buttonByText(card, 'تطبيق')!.click();
    assert.equal(applied.length, 1);
    assert.deepEqual(browser.recent.list(), [applied[0]]);
    // Recent filter now shows exactly that item.
    buttonByText(root, 'الأخيرة')!.click();
    const grid2 = root.querySelector('.ui54-browser-grid')!;
    assert.equal(grid2.children.length, 1);
    assert.equal(grid2.children[0]!.dataset.itemId, applied[0]);
  } finally {
    delete g.IntersectionObserver;
  }
});

// ------------------------------------------------------------- media library
function libraryHost(assets: MediaAsset[], calls: string[]): Library54Host {
  return {
    getAssets: () => assets,
    selectedAssetId: () => null,
    selectAsset: (id) => calls.push(`select:${id}`),
    addAssetToTimeline: (id) => calls.push(`add:${id}`),
    relinkAsset: (id) => calls.push(`relink:${id}`),
    ensureProxy: () => undefined,
    cancelProxy: () => undefined,
    cachedThumbnail: () => 'data:image/png;base64,AAAA',
    fetchThumbnail: async () => 'data:image/png;base64,AAAA',
    cachedWaveform: () => ({
      peaks: Array.from({ length: 64 }, (_, i) => ({
        min: -Math.abs(Math.sin(i / 6)), max: Math.abs(Math.sin(i / 6)),
      })),
      durationSec: 12,
    }),
    fetchWaveform: async () => null,
    proxyBadge: () => null,
    proxyAction: () => null,
    status: () => undefined,
  };
}

test('library folders, folder filter, missing info and details are real', () => {
  const a = makeAsset({ id: 'a', name: 'intro.mp4', relPath: 'video/intro.mp4' });
  const b = makeAsset({ id: 'b', name: 'broll.mp4', relPath: 'video/broll.mp4' });
  const c = makeAsset({
    id: 'c', name: 'voice.wav', kind: 'audio', state: 'offline',
    relPath: 'audio/voice.wav',
    probe: { durationSec: 95, channels: 2, sampleRate: 48000, audioCodec: 'pcm' },
  });
  const d = makeAsset({ id: 'd', name: 'logo.png', kind: 'image', state: 'unsupported' });
  assert.equal(assetFolder55(a), 'video');
  assert.equal(assetFolder55(d), 'بدون مجلد');
  const folders = libraryFolders55([a, b, c, d]);
  assert.deepEqual(folders[0], { folder: 'video', count: 2 });
  assert.deepEqual(
    folders.slice(1).map((f) => f.folder).sort(),
    ['audio', 'بدون مجلد'].sort());
  const base = { query: '', category: 'all' as const, sort: 'name' as const };
  // Name sort: broll.mp4 before intro.mp4.
  assert.deepEqual(
    filterMediaAssets([a, b, c, d], { ...base, folder: 'video' }).map((x) => x.id),
    ['b', 'a']);
  assert.equal(countMissing55([a, b, c, d]), 1);
  const missing = missingMediaInfo55(c);
  assert.equal(missing.missing, true);
  assert.equal(missing.canRelink, true);
  assert.ok(missing.reasonAr.includes('مفقودة'));
  assert.equal(missingMediaInfo55(d).unsupported, true);
  assert.equal(missingMediaInfo55(a).missing, false);
  const details = new Map(assetDetails55(c));
  assert.equal(details.get('المدة'), '1:35');
  assert.equal(details.get('المجلد'), 'audio');
  assert.equal(details.get('معدل العينة'), '48000 Hz');
  assert.equal(details.get('الحالة'), 'غير متصل');
});

test('thumbnail/waveform LRU cache is bounded by entries and bytes', () => {
  const cache = new LruCache55<string>(8, 100, (v) => v.length);
  for (let i = 0; i < 200; i++) cache.set(`k${i}`, 'x'.repeat(30));
  assert.ok(cache.size <= 8);
  assert.ok(cache.byteSize <= 100);
  assert.equal(cache.has('k0'), false);
  assert.equal(cache.has('k199'), true);
  cache.get('k197');
  cache.set('new', 'y'.repeat(10));
  assert.equal(cache.has('k197'), true, 'LRU touch protects hot entry');
});

test('library virtualizes 2000 assets and missing media offers a real relink', () => {
  const assets: MediaAsset[] = [];
  for (let i = 0; i < 2000; i++) {
    assets.push(makeAsset({ id: `asset-${i}`, name: `clip-${String(i).padStart(4, '0')}.mp4` }));
  }
  assets.push(makeAsset({
    id: 'gone', name: 'aaa-gone.mp4', state: 'offline',
  }));
  const calls: string[] = [];
  const container = new FakeElement('div');
  container.clientWidth = 640;
  container.clientHeight = 600;
  const library = new Library54(
    container as unknown as HTMLElement, libraryHost(assets, calls));
  library.render(true);
  const cards = container.querySelectorAll('.lib54-card');
  assert.ok(cards.length > 0 && cards.length < 80,
    `only a window is in the DOM (${cards.length} of 2001)`);
  // Toolbar: folder + sort selects and the missing-media filter button.
  assert.ok(container.querySelector('.lib55-folder-select'));
  assert.ok(container.querySelector('.lib55-sort-select'));
  const missingBtn = buttonByText(container, 'وسائط مفقودة (1)')!;
  assert.ok(missingBtn);
  missingBtn.click();
  const missingCards = container.querySelectorAll('.lib55-missing');
  assert.equal(missingCards.length, 1);
  assert.ok(container.textContent.includes('وسائط مفقودة'));
  assert.ok(container.textContent.includes('إعادة ربط'));
  // Relink button calls the host with the missing asset id.
  buttonByText(container, 'إعادة ربط')!.click();
  assert.deepEqual(calls, ['relink:gone']);
  // Details popover shows the reason and its own relink action.
  buttonByText(container, 'تفاصيل')!.click();
  const details = container.querySelector('.lib55-details')!;
  assert.ok(details, 'details popover rendered');
  assert.ok(details.textContent.includes('aaa-gone.mp4'));
  assert.ok(details.textContent.includes('مفقودة'));
  buttonByText(details, 'إعادة ربط الملف')!.click();
  assert.deepEqual(calls, ['relink:gone', 'relink:gone']);
});

// ------------------------------------------------------------- inspector
test('inspector sections: Mask present, collapse toggles, summaries, persistence', () => {
  const ids = INSPECTOR_SECTIONS_55.map((s) => s.id);
  assert.deepEqual(ids, [
    'transform', 'opacity', 'crop', 'mask', 'effects',
    'color', 'audio', 'speed', 'keyframes',
  ]);
  assert.ok(INSPECTOR_SECTIONS_55.some((s) => s.titleAr.includes('Mask')));
  // Pure parse/toggle.
  assert.deepEqual([...parseOpenSections55('not json')].sort(), ['opacity', 'transform']);
  assert.deepEqual([...parseOpenSections55(['mask', 'bogus', 3])], ['mask']);
  assert.deepEqual([...toggleOpenSection55(new Set(['transform']), 'mask')].sort(),
    ['mask', 'transform']);
  assert.equal(normalizeHexColor55('#0F0'), '#00ff00');
  assert.equal(normalizeHexColor55('red'), '#ffffff');

  memoryStorage.clear();
  const fx = makeFixture();
  const added = addMediaClip(fx, fx.state, 0, 0, 90);
  let state = added.state;
  const id = added.clipId;
  const makeInspector = (root: FakeElement) => new Inspector54(
    root as unknown as HTMLElement, {
      getClip: () => {
        const clip = clipOf(state, id);
        const track = state.project.sequences[0]!.tracks
          .find((t) => t.id === clip.trackId)!;
        return { track, clip };
      },
      run: (_label, fn) => { state = fn(state); return true; },
      status: () => undefined,
      playheadLocalFrame: () => 0,
      fps: () => 30,
      render: () => undefined,
    });
  const root = new FakeElement('div');
  const inspector = makeInspector(root);
  inspector.render();
  const sections = root.querySelectorAll('.ui55-insp-section');
  assert.equal(sections.length, 9);
  const byId = new Map(sections.map((s) => [s.dataset.section, s]));
  assert.ok(byId.has('mask') && byId.has('crop'));
  // Default: transform open, mask collapsed but present with a summary.
  const maskSec = byId.get('mask')!;
  const maskHead = maskSec.querySelector('.ui55-insp-section-head')!;
  const maskBody = maskSec.querySelector('.ui55-insp-section-body')!;
  assert.equal(maskHead.getAttribute('aria-expanded'), 'false');
  assert.equal(maskBody.hidden, true);
  assert.ok(maskHead.textContent.includes('لا قناع'));
  assert.equal(byId.get('transform')!.querySelector('.ui55-insp-section-body')!.hidden, false);
  // Toggle mask open in place; state persists for a recreated panel.
  maskHead.click();
  assert.equal(maskHead.getAttribute('aria-expanded'), 'true');
  assert.equal(maskBody.hidden, false);
  assert.ok(inspector.openSectionIds55.includes('mask'));
  const root2 = new FakeElement('div');
  const inspector2 = makeInspector(root2);
  assert.ok(inspector2.openSectionIds55.includes('mask'),
    'open sections survive panel recreation');
  inspector2.render();
  const mask2 = root2.querySelectorAll('.ui55-insp-section')
    .find((s) => s.dataset.section === 'mask')!;
  assert.equal(mask2.querySelector('.ui55-insp-section-body')!.hidden, false);
  // Add a mask from the Mask section, then summary reflects it.
  buttonByText(mask2, 'إضافة قناع')!.click();
  assert.ok(clipOf(state, id).mask, 'mask added through undoable run');
  assert.ok(inspectorSectionSummary55(clipOf(state, id), 'mask').includes('مستطيل'));
  assert.ok(inspectorSectionSummary55(clipOf(state, id), 'crop').includes('٪'));
  // Color pickers exist (chroma key) and write through run.
  const colorInputs = root2.querySelectorAll('input')
    .filter((i) => i.getAttribute('aria-label') === 'لون الكروما');
  assert.equal(colorInputs.length, 1);
  colorInputs[0]!.value = '#ff0000';
  colorInputs[0]!.dispatchEvent({ type: 'input' });
  assert.equal(clipOf(state, id).grade.chroma.keyColor, '#ff0000');
  // Transform slider still bound (5.4 behavior preserved).
  const scale = root2.querySelectorAll('input')
    .find((i) => i.getAttribute('aria-label') === 'المقياس Scale')!;
  scale.value = '2';
  scale.dispatchEvent({ type: 'input' });
  assert.equal(clipOf(state, id).transform.scale, 2);
  // Speed preset button is a real command.
  buttonByText(root2, '0.5×')!.click();
  assert.equal(clipOf(state, id).speed, 0.5);
});
