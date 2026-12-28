// YOUS-PRO Studio 5.4 path B: Visual Browser + Inspector + color/audio
// panels. Pure-logic tests run without a DOM; DOM tests run against a
// small fake-DOM shim (no jsdom in this repo) that implements only the
// narrow API the 5.4 panels use. Card previews are asserted to be drawn
// live from the item's own evaluators (canvas calls recorded), never a
// stored image: no <img> is created for effect/template/transition cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildBrowserCatalog, browserCatalogCounts, browserDragPayload,
  drawBrowserPreview, parseBrowserDrop, searchBrowserCatalog,
  FavoritesStore54, PreviewCache54, PreviewSession54, VisualBrowser54,
  BROWSER_DRAG_MIME, type BrowserItem,
} from '../src/renderer/ui54-browser.js';
import {
  Inspector54, addInspectorKeyframe, inspectorKeyframeList,
  inspectorPropValue, removeInspectorKeyframe,
} from '../src/renderer/ui54-inspector.js';
import { ColorPanel } from '../src/renderer/colorPanel.js';
import { AudioPanel, drawWaveformPeaks } from '../src/renderer/audioPanel.js';
import { Features52 } from '../src/renderer/features52.js';
import { setClipGrade, updateClipProps } from '../src/core/timeline.js';
import { defaultAudioFx, normalizeAudioFx } from '../src/core/timeAudio51.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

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
  constructor(private canvas: FakeElement) {}
  private rec(name: string, ...args: unknown[]): void { this.calls.push([name, ...args]); }
  fillRect(...a: unknown[]): void { this.rec('fillRect', ...a); }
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
  width = 0;
  height = 0;
  isConnected = true;
  private text = '';
  private ctx: FakeCtx | null = null;
  constructor(tag: string) { this.tagName = tag.toUpperCase(); }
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
  set textContent(v: string) { this.text = v; }
  append(...nodes: FakeElement[]): void {
    for (const n of nodes) { n.parent = this; this.children.push(n); }
  }
  appendChild(n: FakeElement): FakeElement { this.append(n); return n; }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = [];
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
  setAttribute(k: string, v: string): void { this.attributes.set(k, v); }
  getAttribute(k: string): string | null { return this.attributes.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attributes.has(k); }
  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((f) => f !== fn));
  }
  dispatchEvent(ev: Record<string, unknown>): boolean {
    const event = { ...ev, target: this, preventDefault: () => undefined, stopPropagation: () => undefined };
    for (const fn of this.listeners.get(String(ev.type)) ?? []) fn(event);
    return true;
  }
  click(): void { this.dispatchEvent({ type: 'click' }); }
  querySelector(sel: string): FakeElement | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  querySelectorAll(sel: string): FakeElement[] {
    const out: FakeElement[] = [];
    const match = (n: FakeElement): boolean => {
      if (sel.startsWith('.')) return n.classList.contains(sel.slice(1));
      if (sel.includes('.')) {
        const [tag, cls] = sel.split('.');
        return n.tagName.toLowerCase() === tag && n.classList.contains(cls!);
      }
      return n.tagName.toLowerCase() === sel;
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
  contains(node: FakeElement | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
  getContext(_kind: string): FakeCtx {
    if (!this.ctx) this.ctx = new FakeCtx(this);
    return this.ctx;
  }
  toDataURL(): string { return 'data:image/png;base64,AAAA'; }
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 320, height: 180 };
  }
  setPointerCapture(): void { /* noop */ }
  focus(): void { /* noop */ }
}

function installDom(): void {
  const g = globalThis as Record<string, unknown>;
  if (g.document) return;
  g.document = {
    createElement: (tag: string) => new FakeElement(tag),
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
    set src(_v: string) { this.onload?.(); }
  };
  try {
    Object.defineProperty(g, 'navigator', {
      value: { clipboard: { writeText: async () => undefined, readText: async () => '' } },
      configurable: true,
    });
  } catch { /* Node's navigator is read-only: clipboard paths are not exercised here */ }
}

installDom();

function collectText(n: FakeElement): string {
  return n.textContent;
}
function allButtons(root: FakeElement): FakeElement[] {
  return root.querySelectorAll('button');
}
function buttonByText(root: FakeElement, text: string): FakeElement | undefined {
  return allButtons(root).find((b) => b.textContent.includes(text));
}
function inputByLabel(root: FakeElement, label: string): FakeElement | undefined {
  return root.querySelectorAll('input')
    .find((i) => i.getAttribute('aria-label') === label);
}
const tick = async (n = 3): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};

// ------------------------------------------------------------- catalog
test('browser catalog covers all 5.3 content: 44 transitions, 120 templates, 137 shapes, 16 cinematic', () => {
  const catalog = buildBrowserCatalog();
  const counts = browserCatalogCounts(catalog);
  assert.equal(catalog.length, 473);
  assert.equal(counts.transition, 44);
  assert.equal(counts.template, 120);
  assert.equal(counts.shape, 137);
  assert.equal(counts.cinematic, 16);
  assert.equal(counts.background, 28);
  assert.equal(counts.particle, 16);
  assert.equal(counts.effect, 6);
  assert.equal(counts.text, 22);
  assert.equal(counts.motion, 7);
  assert.equal(counts.vfx, 8);
  assert.equal(counts.emoji, 55);
  assert.equal(counts.social, 14);
  const ids = new Set(catalog.map((it) => it.id));
  assert.equal(ids.size, catalog.length);
});

test('browser search is Arabic-tolerant and filters by category', () => {
  const catalog = buildBrowserCatalog();
  const neon = searchBrowserCatalog(catalog, 'نيون');
  assert.ok(neon.length >= 1);
  assert.ok(neon.some((it) => it.category === 'template'));
  assert.ok(searchBrowserCatalog(catalog, 'تلاش').length >= 2);
  const transitions = searchBrowserCatalog(catalog, '', { category: 'transition' });
  assert.equal(transitions.length, 44);
  assert.equal(searchBrowserCatalog(catalog, 'zzz-no-match').length, 0);
  // Multi-word query: every word must match.
  assert.ok(searchBrowserCatalog(catalog, 'انترو قناة').length >= 1);
});

// ------------------------------------------------------------- favorites
test('favorites persist through a real file-backed adapter and prune unknown ids', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yous54-fav-'));
  const file = join(dir, 'favorites.json');
  const adapter = {
    load: (): string[] => {
      try {
        return JSON.parse(readFileSync(file, 'utf8')) as string[];
      } catch { return []; }
    },
    save: (ids: string[]): void => { writeFileSync(file, JSON.stringify(ids)); },
  };
  const catalog = buildBrowserCatalog();
  const store = new FavoritesStore54(adapter);
  assert.equal(store.isFavorite('tpl52-intro-neon-channel'), false);
  assert.equal(store.toggle('tpl52-intro-neon-channel'), true);
  const reloaded = new FavoritesStore54(adapter);
  assert.equal(reloaded.isFavorite('tpl52-intro-neon-channel'), true);
  assert.equal(reloaded.toggle('tpl52-intro-neon-channel'), false);
  assert.equal(new FavoritesStore54(adapter).isFavorite('tpl52-intro-neon-channel'), false);
  store.toggle('no-such-item');
  store.prune(new Set(catalog.map((it) => it.id)));
  assert.equal(store.isFavorite('no-such-item'), false);
});

// ------------------------------------------------------------- preview cache + session
test('preview cache is a bounded LRU: 1200 generated previews keep at most 64', () => {
  const cache = new PreviewCache54(64, 4 * 1024 * 1024);
  const start = Date.now();
  for (let i = 0; i < 1200; i++) {
    cache.set(cache.key(`item-${i}`), `data:image/png;base64,${'A'.repeat(100)}`);
  }
  assert.ok(cache.size <= 64);
  assert.equal(cache.has(cache.key('item-0')), false);
  assert.equal(cache.has(cache.key('item-1199')), true);
  assert.ok(Date.now() - start < 500, '1200 cache inserts must be fast');
  // LRU touch keeps a hot entry.
  cache.get(cache.key('item-1150'));
  for (let i = 1200; i < 1210; i++) cache.set(cache.key(`item-${i}`), 'data:image/png;base64,AAAA');
  assert.equal(cache.has(cache.key('item-1150')), true);
});

test('preview-before-apply session: preview then confirm applies, preview then cancel reverts without applying', () => {
  const catalog = buildBrowserCatalog();
  const item = catalog.find((it) => it.category === 'template')!;
  const calls: string[] = [];
  const session = new PreviewSession54({
    preview: () => calls.push('preview'),
    cancelPreview: () => calls.push('cancel'),
    apply: (it, via) => { calls.push(`apply:${via}`); return true; },
  });
  session.preview(item);
  assert.deepEqual(calls, ['preview']);
  assert.equal(session.pendingItem?.id, item.id);
  assert.equal(session.confirm(), true);
  assert.deepEqual(calls, ['preview', 'apply:confirm']);
  assert.equal(session.pendingItem, null);
  session.preview(item);
  session.cancel();
  assert.deepEqual(calls, ['preview', 'apply:confirm', 'preview', 'cancel']);
  assert.equal(session.confirm(), false);
});

test('drag payload round-trips through the browser MIME type', () => {
  const catalog = buildBrowserCatalog();
  const item = catalog.find((it) => it.id.startsWith('tr52:'))!;
  const payload = browserDragPayload(item);
  const found = parseBrowserDrop({
    getData: (type: string) => (type === BROWSER_DRAG_MIME ? payload : ''),
  }, catalog);
  assert.equal(found?.id, item.id);
  assert.equal(parseBrowserDrop({ getData: () => '' }, catalog), null);
  assert.equal(parseBrowserDrop(null, catalog), null);
});

// ------------------------------------------------------------- live previews
test('card previews are generated from the effect itself, not a stored image', () => {
  const catalog = buildBrowserCatalog();
  const kinds = ['transition52', 'template52', 'cinematic52', 'background52',
    'particle52', 'motion51', 'vfx51', 'animation51', 'clip-effect'];
  for (const kind of kinds) {
    const item = catalog.find((it) => it.payload.kind === kind)!;
    const canvas = new FakeElement('canvas');
    canvas.width = 320; canvas.height = 180;
    const ctx = canvas.getContext('2d');
    drawBrowserPreview(ctx as unknown as CanvasRenderingContext2D, item, 320, 180, 0.65);
    // Real drawing happened (fillRect/arc/fillText), and no image element
    // was created: the preview is paint, not a stored picture.
    assert.ok(ctx.calls.length > 3, `${kind}: expected draw calls, got ${ctx.calls.length}`);
    assert.ok(ctx.calls.some((c) => (c as unknown[])[0] === 'fillRect'), `${kind}: fillRect`);
    // Deterministic: same item + progress draws the same ops.
    const canvas2 = new FakeElement('canvas');
    const ctx2 = canvas2.getContext('2d');
    drawBrowserPreview(ctx2 as unknown as CanvasRenderingContext2D, item, 320, 180, 0.65);
    assert.deepEqual(ctx2.calls, ctx.calls);
  }
});

test('1000+ card stress: search and cache over 1200 items stay fast', () => {
  const base = buildBrowserCatalog();
  const stress: BrowserItem[] = [];
  for (let i = 0; i < 1200; i++) {
    const src = base[i % base.length]!;
    stress.push({ ...src, id: `${src.id}#${i}`, title: `${src.title} ${i}` });
  }
  const start = Date.now();
  const found = searchBrowserCatalog(stress, 'نيون');
  assert.ok(found.length >= 1);
  assert.ok(Date.now() - start < 500, 'search over 1200 items must be fast');
  const cache = new PreviewCache54();
  for (const it of stress) cache.set(cache.key(it.id), 'data:image/png;base64,AAAA');
  assert.ok(cache.size <= 64);
});

test('visual browser renders every catalog card with a live canvas, fav and apply controls', () => {
  const root = new FakeElement('div');
  const applied: { id: string; via: string }[] = [];
  const browser = new VisualBrowser54(root as unknown as HTMLElement, {
    apply: (item, via) => { applied.push({ id: item.id, via }); return true; },
  });
  browser.render();
  const grid = root.querySelector('.ui54-browser-grid')!;
  assert.ok(grid, 'grid rendered');
  assert.equal(grid.children.length, 473);
  const cards = grid.querySelectorAll('button');
  assert.ok(cards.length >= 473);
  const canvases = grid.querySelectorAll('canvas');
  assert.equal(canvases.length, 473);
  // Every card preview canvas was painted live (stub ctx recorded calls).
  assert.ok(canvases.every((c) => c.getContext('2d').calls.length > 0));
  // No <img> elements anywhere in the browser: previews are canvases.
  assert.equal(grid.querySelectorAll('img').length, 0);
  // Apply button on a card commits via confirm path.
  const firstCard = grid.children[0]!;
  const applyBtn = buttonByText(firstCard, 'تطبيق')!;
  applyBtn.click();
  assert.equal(applied.length, 1);
  assert.equal(applied[0]!.via, 'confirm');
  // Favorite toggle persists in the in-memory adapter.
  const favBtn = firstCard.querySelectorAll('button').find((b) => b.classList.contains('ui54-fav'))!;
  favBtn.click();
  assert.equal(browser.favorites.isFavorite(firstCard.dataset.itemId!), true);
});

// ------------------------------------------------------------- inspector (pure)
test('inspector keyframe helpers add and remove a keyframe on a real clip', () => {
  const fx = makeFixture();
  const { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  const clip = clipOf(state, clipId);
  assert.equal(inspectorPropValue(clip, 'scale'), 1);
  const withKf = addInspectorKeyframe(state, clipId, 'scale', 10, 2);
  const clip2 = clipOf(withKf, clipId);
  assert.equal(clip2.keyframes?.scale?.length, 1);
  assert.equal(clip2.keyframes?.scale?.[0]?.value, 2);
  assert.equal(inspectorKeyframeList(clip2).length, 1);
  const removed = removeInspectorKeyframe(withKf, clipId, 'scale', 10);
  assert.equal(clipOf(removed, clipId).keyframes?.scale, undefined);
  assert.equal(inspectorKeyframeList(clipOf(removed, clipId)).length, 0);
});

// ------------------------------------------------------------- inspector (DOM + undo)
test('inspector slider changes a clip value through run, and undo reverses it', () => {
  const fx = makeFixture();
  const added = addMediaClip(fx, fx.state, 0, 0, 90);
  let state = added.state;
  const id = added.clipId;
  const history: typeof state[] = [];
  const root = new FakeElement('div');
  const inspector = new Inspector54(root as unknown as HTMLElement, {
    getClip: () => {
      const clip = clipOf(state, id);
      const track = state.project.sequences[0]!.tracks.find((t) => t.id === clip.trackId)!;
      return { track, clip };
    },
    run: (_label, fn, _coalesce) => {
      history.push(JSON.parse(JSON.stringify(state)) as typeof state);
      state = fn(state);
      return true;
    },
    status: () => undefined,
    playheadLocalFrame: () => 0,
    fps: () => 30,
    render: () => inspector.render(),
  });
  inspector.render();
  const scale = inputByLabel(root, 'المقياس Scale')!;
  scale.value = '2';
  scale.dispatchEvent({ type: 'input' });
  assert.equal(clipOf(state, id).transform.scale, 2);
  // Undo: restore the snapshot taken by run.
  state = history.pop()!;
  assert.equal(clipOf(state, id).transform.scale, 1);
  // Keyframe add from the panel, then delete from its list.
  const addBtn = buttonByText(root, 'إضافة كي فريم')!;
  addBtn.click();
  assert.equal(clipOf(state, id).keyframes?.position?.length, 1);
  const delBtn = buttonByText(root, 'حذف')!;
  delBtn.click();
  assert.equal(clipOf(state, id).keyframes?.position, undefined);
});

// ------------------------------------------------------------- color panel: LUT browser
test('LUT browser lists real .cube files from disk and applies one', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'yous54-lut-'));
  await writeFile(join(dir, 'teal-orange.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 1 1\n');
  await writeFile(join(dir, 'noir.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 1 1\n');
  await writeFile(join(dir, 'notes.txt'), 'not a lut');
  const fx = makeFixture();
  let state = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const id = state.project.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!.id;
  const root = new FakeElement('div');
  const panel = new ColorPanel(root as unknown as HTMLElement, {
    getClip: () => {
      const clip = clipOf(state, id);
      const track = state.project.sequences[0]!.tracks.find((t) => t.id === clip.trackId)!;
      return { track, clip };
    },
    applyGrade: (_label, grade) => {
      state = setClipGrade(state, id, grade);
      return true;
    },
    status: () => undefined,
    importLut: async () => null,
    getPreviewPixels: () => null,
    setPickMode: () => undefined,
    setAlphaPreview: () => undefined,
    setBypass: () => undefined,
    refreshPreview: () => undefined,
    listLutFiles: async () => {
      const names = (await readdir(dir)).filter((n) => n.endsWith('.cube')).sort();
      return names.map((name) => ({ name, path: join(dir, name) }));
    },
    // Real LUT shape: 3D size 2 needs 2^3*3 = 24 data values.
    loadLutFile: async (path) => ({
      name: path.split('/').pop() ?? path, dimension: 3, size: 2,
      data: Array.from({ length: 24 }, (_, i) => (i % 3) / 2), intensity: 1,
    }),
  });
  panel.render(true);
  await tick();
  const text = collectText(root);
  assert.ok(text.includes('teal-orange.cube'), 'real .cube file listed');
  assert.ok(text.includes('noir.cube'), 'second .cube file listed');
  assert.ok(!text.includes('notes.txt'), 'non-.cube file is not listed');
  const fileBtn = buttonByText(root, 'noir.cube')!;
  fileBtn.click();
  await tick(6);
  assert.equal(clipOf(state, id).grade.lut?.name, 'noir.cube');
});

// ------------------------------------------------------------- audio panel
test('waveform draws real peaks and audio FX sliders change the selected clip', () => {
  // Pure draw: one bar per peak bucket.
  const canvas = new FakeElement('canvas');
  const ctx = canvas.getContext('2d');
  const peaks = Array.from({ length: 64 }, (_, i) => ({
    min: -Math.abs(Math.sin(i / 8)), max: Math.abs(Math.sin(i / 8)),
  }));
  drawWaveformPeaks(ctx as unknown as CanvasRenderingContext2D, peaks, 640, 140);
  assert.equal(ctx.calls.filter((c) => (c as unknown[])[0] === 'fillRect').length, 65);

  const fx = makeFixture();
  let state = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const id = state.project.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!.id;
  const root = new FakeElement('div');
  const panel = new AudioPanel(root as unknown as HTMLElement, {
    getSequence: () => state.project.sequences[0]!,
    getSelectedClip: () => {
      const clip = clipOf(state, id);
      const track = state.project.sequences[0]!.tracks.find((t) => t.id === clip.trackId)!;
      return { track, clip };
    },
    applyTrackAudio: () => true,
    applyMaster: () => true,
    applyDucking: () => true,
    setTrackMuted: () => undefined,
    meters: () => ({
      tracks: new Map(),
      master: { peakDb: -20, rmsDb: -30 },
    }),
    status: () => undefined,
    measureLoudness: async () => {
      throw new Error('not used');
    },
    detectSilence: async () => [],
    spectrogram: async () => {
      throw new Error('not used');
    },
    removeSilence: () => false,
    prepareRecording: async () => false,
    saveRecording: async () => { throw new Error('not used'); },
    addRecordingToTimeline: () => undefined,
    fps: () => 30,
    getWaveformPeaks: () => ({ peaks, durationSec: 3 }),
    applyClipAudioFx: (_label, clipId, fxSettings) => {
      state = updateClipProps(state, clipId, { audioFx: normalizeAudioFx(fxSettings) });
      return true;
    },
  });
  panel.render(true);
  const waveCanvas = root.querySelector('.ui54-waveform-canvas')!;
  assert.ok(waveCanvas, 'large waveform canvas rendered');
  assert.ok(waveCanvas.getContext('2d').calls.length > 10, 'waveform painted from real peaks');
  const denoise = inputByLabel(root, 'تنقية الضوضاء Noise Reduction')!;
  denoise.value = '0.6';
  denoise.dispatchEvent({ type: 'input' });
  assert.equal(clipOf(state, id).audioFx?.denoise, 0.6);
  const deess = inputByLabel(root, 'إزالة الصفير De-Esser')!;
  deess.value = '0.4';
  deess.dispatchEvent({ type: 'input' });
  assert.equal(clipOf(state, id).audioFx?.deess, 0.4);
  void defaultAudioFx;
});

// ------------------------------------------------------------- features52 browser wiring
test('features52 applies browser items through real commands (template, transition, clip effect)', () => {
  const fx = makeFixture();
  let state = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const id = state.project.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!.id;
  state = {
    ...state,
    session: { ...state.session, selection: [id], playheadFrame: 0 },
  };
  const previewCanvas = new FakeElement('canvas');
  const f52 = new Features52({
    state: () => state,
    run: (_label, fn, _coalesce) => { state = fn(state); return true; },
    status: () => undefined,
    render: () => undefined,
    yous: undefined,
    previewCanvas: () => previewCanvas as unknown as HTMLCanvasElement,
    layerRect: () => null,
    clipBox: (clip) => ({
      id: clip.id, x: clip.transform.x, y: clip.transform.y, width: 100, height: 100,
    }),
  });
  const catalog = buildBrowserCatalog();
  const template = catalog.find((it) => it.payload.kind === 'template52')!;
  assert.equal(f52.applyBrowserItem(template, 'drag'), true);
  assert.ok(state.project.sequences[0]!.tracks.flatMap((t) => t.clips).length > 1,
    'template inserted clips');
  // Template insertion re-selects its own clips; re-select the media clip
  // before applying clip-targeted browser items.
  state = { ...state, session: { ...state.session, selection: [id] } };
  const fxItem = catalog.find((it) => it.payload.kind === 'clip-effect' && it.payload.ref === 'blur')!;
  assert.equal(f52.applyBrowserItem(fxItem, 'confirm'), true);
  assert.equal(clipOf(state, id).effects?.blur.enabled, true);
  const tr = catalog.find((it) => it.payload.kind === 'transition52')!;
  assert.equal(f52.applyBrowserItem(tr, 'confirm'), true);
  assert.equal(clipOf(state, id).transition52?.id, tr.payload.ref);
  const shape = catalog.find((it) => it.payload.kind === 'shape')!;
  assert.equal(f52.applyBrowserItem(shape, 'drag'), true);
  // The 5.4 browser chip is offered in the content52 library.
  const list = new FakeElement('div');
  f52.renderLibraryTab(list as unknown as HTMLElement, '');
  assert.ok(collectText(list).includes('المتصفح المرئي 5.4'));
});
