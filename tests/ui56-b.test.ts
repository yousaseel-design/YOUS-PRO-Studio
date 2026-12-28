// YOUS-PRO Studio 5.6 path B: preview audit (every one of the 473 cards
// drawn from its own data — no placeholder/generic previews), Arabic-
// normalized search + compound filters + facet counts, media-library
// search, and generous performance bounds for 473/5000-item libraries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  BROWSER_CATEGORIES, ChunkedRender55, VisualBrowser54,
  browserCatalogCounts, browserFacetCounts56, browserItemSource56,
  browserPreviewSource56, browserWindow55, buildBrowserCatalog,
  drawBrowserPreview, memoizedShapeImage56, normalizeArabicSearch56,
  searchBrowserCatalog, shapeImageReady56, type BrowserItem,
} from '../src/renderer/ui54-browser.js';
import {
  Library54, filterMediaAssets, type Library54Host,
} from '../src/renderer/ui54-library.js';
import { templateById52 } from '../src/core/content52.js';
import type { MediaAsset } from '../src/core/model.js';
import { makeAsset } from './helpers.js';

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
  shadowColor = '';
  shadowBlur = 0;
  private rec(name: string, ...args: unknown[]): void {
    this.calls.push([name, this.fillStyle, this.strokeStyle, this.globalAlpha,
      this.font, this.shadowBlur, ...args]);
  }
  strokeRect(...a: unknown[]): void { this.rec('strokeRect', ...a); }
  measureText(t: string): { width: number } { return { width: String(t).length * 10 }; }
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
// ------------------------------------------------------------- preview audit
function drawCalls(item: BrowserItem, p = 0.65): unknown[][] {
  const canvas = new FakeElement('canvas');
  canvas.width = 480; canvas.height = 270;
  const ctx = canvas.getContext('2d');
  drawBrowserPreview(ctx as unknown as CanvasRenderingContext2D, item, 480, 270, p);
  return ctx.calls;
}

/** Draw-op signature with text contents blanked (geometry/styles only). */
function signature(item: BrowserItem): string {
  const ops = drawCalls(item).map((c) =>
    (c[0] === 'fillText' ? ['fillText', c[1], c[4], c[7], c[8]] : c));
  return createHash('sha1').update(JSON.stringify(ops)).digest('hex');
}

test('preview audit: all 473 items classify to a real preview source', () => {
  const catalog = buildBrowserCatalog();
  assert.equal(catalog.length, 473);
  const expected: Record<string, string> = {
    effect: 'effect-simulation', transition: 'scene-evaluator',
    template: 'element-layout', cinematic: 'grade-sample',
    background: 'scene-evaluator', particle: 'scene-evaluator',
    motion: 'scene-evaluator', vfx: 'scene-evaluator',
    shape: 'real-asset', text: 'scene-evaluator',
    emoji: 'glyph-geometry', social: 'glyph-geometry',
  };
  for (const cat of BROWSER_CATEGORIES) {
    const items = catalog.filter((it) => it.category === cat.id);
    assert.ok(items.length > 0, cat.id);
    for (const item of items) {
      const { source, detailAr } = browserPreviewSource56(item);
      assert.equal(source, expected[cat.id], `${item.id} source`);
      assert.ok(detailAr.length > 5, `${item.id} detail`);
    }
  }
});

test('preview audit: previews are distinct per item, not generic placeholders', () => {
  const catalog = buildBrowserCatalog();
  const distinct = (category: string): number => new Set(
    catalog.filter((it) => it.category === category).map(signature)).size;
  // Before 5.6: transitions 27/44, templates 16/120 (palette only),
  // motion 5/7 (bars for every kind), social 12/14 (bare glyphs).
  assert.equal(distinct('transition'), 44, 'every transition draws its own mask/state');
  assert.ok(distinct('template') >= 115, `templates distinct: ${distinct('template')}/120`);
  assert.equal(distinct('motion'), 7, 'each motion kind has its own geometry');
  assert.equal(distinct('social'), 14, 'each social symbol has its own geometry');
  assert.equal(distinct('effect'), 6, 'each clip effect simulates its own operation');
  assert.equal(distinct('cinematic'), 16);
  assert.equal(distinct('background'), 28);
  assert.equal(distinct('particle'), 16);
  assert.equal(distinct('vfx'), 8);
  assert.ok(distinct('text') >= 19, `text animations distinct: ${distinct('text')}/22`);
  // Emoji distinctness is the glyph itself.
  const glyphs = new Set(catalog.filter((it) => it.category === 'emoji')
    .map((it) => drawCalls(it).find((c) => c[0] === 'fillText')?.[6]));
  assert.equal(glyphs.size, 55);
});

test('template preview lays out the real elements (texts, aspect, timing)', () => {
  const catalog = buildBrowserCatalog();
  const item = catalog.find((it) => it.id === 'tpl52:tpl52-intro-neon-channel')!;
  const tpl = templateById52('tpl52-intro-neon-channel')!;
  const texts = drawCalls(item, 0.9)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6]));
  for (const element of tpl.elements.filter((e) => e.kind === 'text')) {
    assert.ok(texts.some((t) => t.includes(element.text!.slice(0, 6))),
      `template text drawn: ${element.text}`);
  }
  // Vertical template is pillarboxed and tagged with its aspect.
  const vertical = catalog.find((it) => it.payload.kind === 'template52'
    && templateById52(it.payload.ref)?.aspect === '9:16')!;
  const vTexts = drawCalls(vertical, 0.9)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6]));
  assert.ok(vTexts.includes('9:16'), 'aspect tag drawn');
  // Early progress: late elements (badge) have not entered yet.
  const early = drawCalls(item, 0.02)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6]));
  assert.ok(!early.some((t) => t.includes('اشترك')), 'badge not yet visible at p=0.02');
});

test('cinematic preview grades the sample scene and honors real letterbox', () => {
  const catalog = buildBrowserCatalog();
  const teal = catalog.find((it) => it.id === 'cine52:cine-teal-orange')!;
  const arctic = catalog.find((it) => it.id === 'cine52:cine-arctic-blue')!;
  const noir = catalog.find((it) => it.id === 'cine52:cine-noir')!;
  const hasBar = (item: BrowserItem): boolean => drawCalls(item).some((c) =>
    c[0] === 'fillRect' && c[6] === 0 && c[7] === 0 && c[8] === 480
    && typeof c[9] === 'number' && (c[9] as number) > 5 && (c[9] as number) < 80);
  assert.equal(hasBar(teal), true, 'teal-orange has 2.39 letterbox bars');
  assert.equal(hasBar(arctic), false, 'arctic has no letterbox — no fake bars');
  // Noir saturation 0: graded scene fills are grayscale rgb(v,v,v).
  const fills = drawCalls(noir)
    .map((c) => String(c[1]))
    .filter((f) => f.startsWith('rgb('));
  assert.ok(fills.length > 3);
  for (const f of fills.slice(0, 12)) {
    const [r, g, b] = f.slice(4, -1).split(',').map(Number);
    assert.ok(Math.abs(r! - g!) <= 1 && Math.abs(g! - b!) <= 1, `grayscale: ${f}`);
  }
});

test('motion previews use per-kind geometry (pie/route/counter/progress)', () => {
  const catalog = buildBrowserCatalog();
  const byRef = (ref: string): BrowserItem =>
    catalog.find((it) => it.id === `motion51:${ref}`)!;
  const pieArcs = drawCalls(byRef('pie')).filter((c) => c[0] === 'arc');
  assert.ok(pieArcs.length >= 4, 'pie slices are arcs');
  const routeTexts = drawCalls(byRef('route'))
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6]));
  assert.ok(routeTexts.includes('الرياض') && routeTexts.includes('جدة'),
    'route waypoint labels drawn');
  const counterTexts = drawCalls(byRef('counter'), 1)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6]));
  assert.ok(counterTexts.some((t) => t.includes('125')), 'counter value drawn');
  const progressRects = drawCalls(byRef('progress'), 1)
    .filter((c) => c[0] === 'fillRect');
  assert.ok(progressRects.length >= 3, 'progress track + fill drawn');
});

test('shape preview: real PNG contain-fit, pending fallback never final', () => {
  const catalog = buildBrowserCatalog();
  const item = catalog.find((it) => it.category === 'shape')!;
  let loaderCalls = 0;
  const pendingImg = {
    complete: false, naturalWidth: 0, naturalHeight: 0,
    addEventListener: () => undefined,
  } as unknown as HTMLImageElement;
  const loader = (): HTMLImageElement => { loaderCalls += 1; return pendingImg; };
  const canvas = new FakeElement('canvas');
  const ctx = canvas.getContext('2d');
  const result = drawBrowserPreview(
    ctx as unknown as CanvasRenderingContext2D, item, 480, 270, 0.65, loader);
  assert.equal(result.complete, false, 'loading sticker is not a final preview');
  assert.deepEqual(result.pendingShapes, [item.payload.ref]);
  assert.equal(shapeImageReady56(pendingImg), false);
  // Memoized: repeated draws reuse one Image per (loader, id).
  drawBrowserPreview(ctx as unknown as CanvasRenderingContext2D, item, 480, 270, 0.65, loader);
  memoizedShapeImage56(loader, item.payload.ref);
  assert.equal(loaderCalls, 1, 'host loader called once (was: fresh Image per paint)');
  // Loaded sticker: contain-fit preserves natural aspect (200x100 -> 2:1).
  const readyImg = {
    complete: true, naturalWidth: 200, naturalHeight: 100,
  } as unknown as HTMLImageElement;
  const canvas2 = new FakeElement('canvas');
  const ctx2 = canvas2.getContext('2d');
  const done = drawBrowserPreview(
    ctx2 as unknown as CanvasRenderingContext2D, item, 480, 270, 0.65, () => readyImg);
  assert.equal(done.complete, true);
  const draw = ctx2.calls.find((c) => c[0] === 'drawImage')!;
  const dw = draw[9] as number, dh = draw[10] as number;
  assert.ok(Math.abs(dw / dh - 2) < 0.01, `contain aspect kept: ${dw}x${dh}`);
});

test('animated-text preview is centered and reveals by evaluator state', () => {
  const catalog = buildBrowserCatalog();
  const fade = catalog.find((it) => it.id === 'anim51:fade')!;
  const calls = drawCalls(fade, 0.65);
  const translate = calls.find((c) => c[0] === 'translate'
    && Math.abs((c[6] as number) - 240) < 1)!;
  assert.ok(translate, 'centered transform');
  const text = calls.find((c) => c[0] === 'fillText')!;
  assert.equal(text[7], 0, 'text at local center (was drawn at card corner)');
  const words = catalog.find((it) => it.id === 'anim51:words')!;
  const earlyText = drawCalls(words, 0.1)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6])).join(' ');
  const lateText = drawCalls(words, 0.95)
    .filter((c) => c[0] === 'fillText').map((c) => String(c[6])).join(' ');
  assert.ok(earlyText.length < lateText.length, 'words reveal grows with progress');
});

// ------------------------------------------------------------- search/filters
test('Arabic normalization folds hamza, ta-marbuta, digits, Persian, accents', () => {
  assert.equal(normalizeArabicSearch56('إِجَازَة'), 'اجازه');
  assert.equal(normalizeArabicSearch56('أهلااً بالعالم'), 'اهلاا بالعالم');
  assert.equal(normalizeArabicSearch56('٥٢'), '52');
  assert.equal(normalizeArabicSearch56('۵۲'), '52');
  assert.equal(normalizeArabicSearch56('نیون'), 'نيون');
  assert.equal(normalizeArabicSearch56('Café'), 'cafe');
  assert.equal(normalizeArabicSearch56('موسيقى'), 'موسيقي');
});

test('browser search: normalized variants match, relevance ranks title first', () => {
  const catalog = buildBrowserCatalog();
  const a = searchBrowserCatalog(catalog, 'إنتقالات').map((it) => it.id);
  const b = searchBrowserCatalog(catalog, 'انتقالات').map((it) => it.id);
  assert.deepEqual(a, b);
  assert.ok(a.length >= 44, 'category name is indexed');
  assert.deepEqual(
    searchBrowserCatalog(catalog, '٥٢').map((it) => it.id),
    searchBrowserCatalog(catalog, '52').map((it) => it.id));
  assert.ok(searchBrowserCatalog(catalog, '52').length > 100);
  assert.ok(searchBrowserCatalog(catalog, 'نیون').length >= 1, 'Persian yeh matches');
  // Exact-title query returns that item first.
  const target = catalog.find((it) => it.category === 'cinematic')!;
  assert.equal(searchBrowserCatalog(catalog, target.title)[0]?.id, target.id);
  // Compound: multi-category + source + favorites intersect.
  const tpl52 = searchBrowserCatalog(catalog, '', {
    categories: ['template', 'cinematic'], source: '52',
  });
  assert.equal(tpl52.length, 136);
  assert.ok(tpl52.every((it) => browserItemSource56(it) === '52'));
  const shapes = searchBrowserCatalog(catalog, '', { source: 'shape' });
  assert.equal(shapes.length, 137);
  const favs = new Set([tpl52[0]!.id, shapes[0]!.id]);
  assert.deepEqual(
    searchBrowserCatalog(catalog, '', {
      categories: ['template'], favoritesOnly: true, favorites: favs,
    }).map((it) => it.id),
    [tpl52[0]!.id]);
});

test('facet counts reflect query/filters and sum to the unfiltered total', () => {
  const catalog = buildBrowserCatalog();
  const facets = browserFacetCounts56(catalog, 'نيون', { category: 'template' });
  const total = Object.values(facets).reduce((x, y) => x + y, 0);
  assert.equal(total, searchBrowserCatalog(catalog, 'نيون').length);
  assert.ok(facets.template >= 1);
  assert.deepEqual(browserFacetCounts56(catalog, ''), browserCatalogCounts(catalog));
});

// ------------------------------------------------------------- media library
test('media search is Arabic-normalized, multi-word, and cache-safe', () => {
  const assets: MediaAsset[] = [
    makeAsset({ id: 'a1', name: 'مقطع إجازة ٥.mp4', relPath: 'رحلات/مقطع.mp4' }),
    makeAsset({ id: 'a2', name: 'صوت الموسيقى.wav', kind: 'audio', relPath: 'صوت/موسيقى.wav' }),
    makeAsset({ id: 'a3', name: 'intro.mp4', relPath: 'intro.mp4' }),
  ];
  const find = (q: string): string[] =>
    filterMediaAssets(assets, { query: q, category: 'all', sort: 'name' })
      .map((a) => a.id);
  assert.deepEqual(find('اجازه'), ['a1'], 'hamza/ta-marbuta folded');
  assert.deepEqual(find('مقطع اجازه 5'), ['a1'], 'multi-word + Arabic-Indic digit');
  assert.deepEqual(find('موسيقي'), ['a2'], 'alef-maqsura folded');
  assert.deepEqual(find('فيديو'), ['a1', 'a3'], 'Arabic kind name indexed');
  // Renaming an asset invalidates its cached haystack.
  assets[2]!.name = 'خاتمة.mp4';
  assets[2]!.relPath = 'خاتمة.mp4';
  assert.deepEqual(find('خاتمه'), ['a3']);
  assert.deepEqual(find('intro'), []);
});

// ------------------------------------------------------------- DOM behavior
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => { setTimeout(resolve, ms); });

test('visual browser: debounced search, facet chips, source filter, no-op skip', async () => {
  const g = globalThis as Record<string, unknown>;
  delete g.IntersectionObserver;
  const root = new FakeElement('div');
  const browser = new VisualBrowser54(root as unknown as HTMLElement, {
    apply: () => true,
    favorites: { load: () => [], save: () => undefined },
    recent: { load: () => [], save: () => undefined },
  });
  browser.render();
  const grid = (): FakeElement => root.querySelector('.ui54-browser-grid')!;
  assert.equal(grid().children.length, 473);
  // Source filter select exists and narrows to Word_Shapes_2.
  const sourceSelect = root.querySelectorAll('select')
    .find((s) => s.classList.contains('ui56-browser-source'))!;
  assert.ok(sourceSelect, 'source filter present');
  sourceSelect.value = 'shape';
  sourceSelect.dispatchEvent({ type: 'change' });
  assert.equal(grid().children.length, 137);
  assert.equal(browser.filters55.source, 'shape');
  sourceSelect.value = 'all';
  // (render() rebuilt the toolbar; re-query)
  const source2 = root.querySelectorAll('select')
    .find((s) => s.classList.contains('ui56-browser-source'))!;
  source2.value = 'all';
  source2.dispatchEvent({ type: 'change' });
  assert.equal(grid().children.length, 473);
  // Debounced search: typing does not rebuild instantly, then applies.
  const search = root.querySelectorAll('input')[0]!;
  search.value = 'نيون';
  search.dispatchEvent({ type: 'input' });
  assert.equal(grid().children.length, 473, 'debounce holds the grid');
  await sleep(180);
  assert.ok(grid().children.length < 473 && grid().children.length >= 1,
    'search applied after debounce');
  // Chip counts now reflect the search (facet counts), not catalog totals.
  const chips = root.querySelector('.ui54-browser-chips')!;
  const allChip = chips.querySelectorAll('button')
    .find((b) => b.dataset.category === 'all')!;
  assert.ok(allChip.textContent.includes(`(${grid().children.length})`),
    `facet total in chip: ${allChip.textContent}`);
  // Re-applying the same search keeps the exact same DOM nodes.
  const before = grid().children[0];
  search.dispatchEvent({ type: 'change' });
  assert.equal(grid().children[0], before, 'unchanged results skip DOM rebuild');
});

test('media library: scroll inside the same window skips DOM rebuild', async () => {
  const assets: MediaAsset[] = Array.from({ length: 300 }, (_, i) =>
    makeAsset({ id: `m${i}`, name: `مقطع ${String(i).padStart(3, '0')}.mp4` }));
  const host: Library54Host = {
    getAssets: () => assets,
    selectedAssetId: () => null,
    selectAsset: () => undefined,
    addAssetToTimeline: () => undefined,
    relinkAsset: () => undefined,
    ensureProxy: () => undefined,
    cancelProxy: () => undefined,
    cachedThumbnail: () => undefined,
    fetchThumbnail: async () => null,
    cachedWaveform: () => undefined,
    fetchWaveform: async () => null,
    proxyBadge: () => null,
    proxyAction: () => null,
    status: () => undefined,
  };
  const container = new FakeElement('div');
  container.clientWidth = 900;
  container.clientHeight = 600;
  const library = new Library54(container as unknown as HTMLElement, host);
  library.render(true);
  const spacer = container.querySelector('.lib54-spacer')!;
  assert.ok(spacer.children.length > 0 && spacer.children.length < 300,
    'virtualized window only');
  const firstNode = spacer.children[0];
  container.scrollTop = 40; // same window (overscan covers it)
  container.dispatchEvent({ type: 'scroll' });
  await sleep(30);
  assert.equal(spacer.children[0], firstNode, 'same window: no rebuild');
  container.scrollTop = 248 * 40; // far away: new window
  container.dispatchEvent({ type: 'scroll' });
  await sleep(30);
  assert.notEqual(spacer.children[0], firstNode, 'new window: rebuilt');
});

// ------------------------------------------------------------- performance
test('performance bounds: 473/5000 search, sort, filter, draw stay fast', () => {
  const catalog = buildBrowserCatalog();
  const big: BrowserItem[] = Array.from({ length: 5000 }, (_, i) => {
    const src = catalog[i % catalog.length]!;
    return { ...src, id: `${src.id}#${i}`, title: `${src.title} ${i}` };
  });
  const timed = (label: string, budgetMs: number, fn: () => void): void => {
    fn(); // warm caches
    const t0 = Date.now();
    fn();
    const ms = Date.now() - t0;
    assert.ok(ms < budgetMs, `${label}: ${ms}ms < ${budgetMs}ms`);
  };
  timed('search 473 x50', 2000, () => {
    for (let i = 0; i < 50; i++) searchBrowserCatalog(catalog, 'نيون قالب');
  });
  timed('search 5000 x20', 3000, () => {
    for (let i = 0; i < 20; i++) searchBrowserCatalog(big, 'نيون');
  });
  timed('sort title 473 x20', 2000, () => {
    for (let i = 0; i < 20; i++) searchBrowserCatalog(catalog, '', { sort: 'title' });
  });
  const assets: MediaAsset[] = Array.from({ length: 5000 }, (_, i) =>
    makeAsset({
      id: `p${i}`, name: `مقطع إجازة ${i}.mp4`,
      relPath: `رحلات/مقطع ${i}.mp4`,
      probe: { durationSec: 60, videoCodec: 'h264', audioCodec: 'aac' },
    }));
  timed('filter media 5000 x20', 3000, () => {
    for (let i = 0; i < 20; i++) {
      filterMediaAssets(assets, { query: 'اجازه', category: 'all', sort: 'name' });
    }
  });
  timed('draw 473 previews (fake ctx)', 5000, () => {
    for (const item of catalog) drawCalls(item);
  });
  // Progressive/window math bounds a 5000-item grid's first paint.
  const chunk = new ChunkedRender55(5000, 60);
  assert.equal(chunk.rendered, 60);
  const win = browserWindow55(5000, 5, 300, 30000, 900);
  assert.ok(win.end - win.start <= 45);
});
