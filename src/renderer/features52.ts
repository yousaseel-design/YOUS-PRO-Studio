// YOUS-PRO Studio 5.2 renderer features: 120 templates, 20 transitions,
// cinematic/background/particle libraries with live previews, Magnetic
// Timeline operations, Blur Brush + Vector point editing on the program
// preview, align/distribute, custom FFmpeg settings and honest local
// transcription settings (engine bundled per-platform in 5.3 (Linux verified); the run button
// stays disabled with an explicit reason until a real whisper-cli exists).
import {
  activeSequence, clipDurationFrames, clipEndFrame, defaultTextStyle, findClip, fpsValue,
  type Clip, type EditorState, type Sequence,
} from '../core/model.js';
import {
  addClip, addElementClip, addTrack, mutateProject51, setCaptionCues,
  setClipTransition, updateClipProps,
} from '../core/timeline.js';
import { applyTemplate } from '../core/templates.js';
import {
  BACKGROUNDS_52, CINEMATIC_PRESETS_52, PARTICLES_52, TEMPLATES_52,
  TEMPLATE_CATEGORIES_52, TRANSITIONS_52, defaultBackground52,
  defaultParticle52, defaultTransitionParams52, evaluateTransition52,
  filterTemplates52, instantiateCinematic52, normalizeCinematic52,
  searchContent52, toTemplateData52,
  type BackgroundKind52, type CinematicPreset52, type ParticleKind52,
  type Template52, type Transition52Id,
} from '../core/content52.js';
import {
  addBrushStroke52, addVectorPoint52, alignElements52,
  closeMagneticGaps52, collectSnapTargets52, defaultVectorShape52,
  distributeElements52,
  magneticSnapClipMove52, moveVectorPoint52, removeVectorPoint52,
  setVectorHandle52, simplifyBrushStroke52,
  type AlignMode52, type BlurBrushMask52, type BrushStroke52,
  type ElementBox52, type VectorShape52,
} from '../core/gaps52.js';
import {
  TRANSCRIPTION_LANGUAGES, type TranscriptionModelId,
} from '../core/transcription52.js';
import type {
  Ffmpeg52Status, TranscriptionStatus, YousDesktopApi,
} from '../shared/ipc.js';
import { checkInput, el, numInput, panelButton, selectInput } from './panelContext.js';
import { makeDraggable59 } from './ui59-drop.js';
import { background52Raster, particles52Raster, vector52Raster } from './generated52.js';
import {
  buildBrowserCatalog, VisualBrowser54, type BrowserItem,
} from './ui54-browser.js';
import {
  defaultBackgroundStyle51, defaultMotionStyle, defaultVfxStyle,
} from '../core/content51.js';
import { defaultClipEffects, normalizeClipEffects } from '../core/fx51.js';
import { shapeById } from '../core/shapesCatalog.js';
import {
  smartAnimation, smartTransition, transitionNeedsPrevious,
} from '../core/effects.js';
import {
  applyBulkClipPatch59, bulkApplicable, type BulkResult,
} from '../core/bulkEdit59.js';
import type { ClipPatch } from '../core/timeline.js';
import type { Track } from '../core/model.js';

export interface Features52Host {
  state(): EditorState;
  run(label: string, fn: (s: EditorState) => EditorState, coalesceKey?: string): boolean;
  status(message: string, isError?: boolean): void;
  render(light?: boolean): void;
  yous: YousDesktopApi | undefined;
  previewCanvas(): HTMLCanvasElement;
  /** Layer rect of a clip in preview-canvas CSS pixels, or null. */
  layerRect(clip: Clip): { x: number; y: number; w: number; h: number } | null;
  clipBox(clip: Clip): ElementBox52;
  /** Optional undo (wired by main.ts) — enables preview-before-apply
   *  revert in the 5.4 Visual Browser. Without it the browser previews
   *  on its live cards only. */
  undo?(): boolean;
  /** 5.9 drop-on-clip: select the drop target before applying. */
  selectClips?(ids: string[]): void;
}

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const reducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
  || document.body.classList.contains('no-motion55')
  || (() => { try { return window.localStorage.getItem('yous-motion55-v1') === 'off'; } catch { return false; } })();

function livePreview(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, p: number) => void,
): HTMLCanvasElement {
  const canvas = el('canvas', 'lib51-preview');
  canvas.width = 320; canvas.height = 180;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d')!;
  let raf = 0; let start = 0;
  const paint = (p: number) => { try { draw(ctx, 320, 180, p); } catch { /* preview only */ } };
  paint(0.65);
  const tick = (ts: number) => {
    if (!start) start = ts;
    paint(((ts - start) / 1600) % 1);
    raf = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (reducedMotion() || raf) return;
    start = 0; raf = requestAnimationFrame(tick);
  };
  const end = () => { cancelAnimationFrame(raf); raf = 0; paint(0.65); };
  canvas.addEventListener('pointerenter', begin);
  canvas.addEventListener('pointerleave', end);
  return canvas;
}

function card52(
  title: string, desc: string, onClick: () => void,
  preview?: HTMLCanvasElement, browserItemId?: string,
): HTMLButtonElement {
  const card = panelButton('', `${title} — ${desc}`, onClick);
  if (browserItemId) {
    makeDraggable59(card, { v: 1, source: 'browser', ref: browserItemId });
  }
  card.className = 'lib-card lib51-card';
  if (preview) card.append(preview);
  card.append(el('b', undefined, title), el('small', undefined, desc));
  card.addEventListener('focus', () => preview?.dispatchEvent(new Event('pointerenter')));
  card.addEventListener('blur', () => preview?.dispatchEvent(new Event('pointerleave')));
  return card;
}

function sectionTitle(text: string): HTMLElement {
  return el('div', 'lib51-section', text);
}

function colorInput(
  label: string, value: string, onValue: (v: string) => void,
): HTMLElement {
  const wrap = el('div', 'field');
  const input = el('input');
  input.type = 'color';
  input.value = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => onValue(input.value));
  wrap.append(el('label', undefined, label), input);
  return wrap;
}

export type PreviewEditMode52 = 'none' | 'brush' | 'vector';

export class Features52 {
  magneticEnabled = false;
  editMode: PreviewEditMode52 = 'none';
  private brushMode: 'blur' | 'erase' = 'blur';
  private brushRadius = 0.08;
  private brushStrength = 0.9;
  private brushSoftness = 0.6;
  private brushBlurPx = 24;
  private currentStroke: BrushStroke52 | null = null;
  private vectorPointIndex = 0;
  private dragVector: { point: number; handle: 'inHandle' | 'outHandle' | null } | null = null;
  private librarySection: 'templates' | 'transitions' | 'cinematic' | 'backgrounds' | 'particles' | 'browser54' = 'templates';
  private browser54: VisualBrowser54 | null = null;
  private browser54Root: HTMLElement | null = null;
  private templateCategory = 'all';
  private ffmpegStatus: Ffmpeg52Status | null = null;
  private transcription: TranscriptionStatus | null = null;
  private transcriptionBusy = '';
  private transcriptionProgress = '';
  private selectedModel: TranscriptionModelId = 'base';
  private selectedLanguage = 'ar';
  private selectedAssetId = '';
  private settingsRerender: (() => void) | null = null;
  /** 5.9: placement of the library drop currently being applied. */
  private drop59: { frame: number; trackId?: string } | null = null;

  private placement59(): { atFrame?: number; preferredTrackId?: string } {
    return this.drop59
      ? { atFrame: this.drop59.frame, preferredTrackId: this.drop59.trackId }
      : {};
  }

  /** 5.9: apply a Visual Browser item dropped on the timeline.
   *  Apply-items target the clip under the drop (bulk when it is part
   *  of a multi-selection); create-items land at frame/track. */
  applyBrowserItemAtDrop59(
    item: BrowserItem, frame: number, trackId: string | undefined,
    targetClipId: string | undefined,
  ): boolean {
    const selection = this.host.state().session.selection;
    if (targetClipId && !(selection.length > 1 && selection.includes(targetClipId))) {
      this.host.selectClips?.([targetClipId]);
    }
    this.drop59 = { frame, trackId };
    try {
      return this.applyBrowserItem(item, 'drag');
    } finally {
      this.drop59 = null;
    }
  }

  /** Look up a catalog item by id for the timeline drop handler. */
  private catalog59: BrowserItem[] | null = null;
  browserItemById59(id: string): BrowserItem | null {
    const catalog = this.browser54?.catalog
      ?? (this.catalog59 ??= buildBrowserCatalog());
    return catalog.find((it) => it.id === id) ?? null;
  }

  constructor(private host: Features52Host) {
    const canvas = host.previewCanvas();
    canvas.addEventListener('pointerdown', (ev) => this.onPreviewDown(ev), true);
    canvas.addEventListener('pointermove', (ev) => this.onPreviewMove(ev), true);
    canvas.addEventListener('pointerup', (ev) => this.onPreviewUp(ev), true);
    host.yous?.onTranscriptionProgress?.((info) => {
      this.transcriptionProgress = info.totalBytes
        ? `${info.messageAr} ${Math.round(100 * (info.receivedBytes ?? 0) / info.totalBytes)}٪`
        : info.messageAr;
      this.settingsRerender?.();
    });
  }

  private seq(): Sequence {
    return activeSequence(this.host.state());
  }

  private selectedClip(): Clip | undefined {
    const id = this.host.state().session.selection[0];
    return id ? findClip(this.seq(), id)?.clip : undefined;
  }

  private fps(): number {
    return fpsValue(this.seq().fps);
  }

  /** 5.9: library item on a multi-selection applies to every
   *  applicable unlocked clip at once (one undo step); null = single. */
  private bulkLibrary59(
    label: string,
    makePatch: (clip: Clip, track: Track) => ClipPatch | null,
  ): boolean | null {
    const ids = this.host.state().session.selection;
    if (ids.length <= 1) return null;
    let result: BulkResult | null = null;
    const ok = this.host.run(label, (s) => {
      result = applyBulkClipPatch59(s, ids, makePatch);
      return result.state;
    });
    if (ok && result) {
      const r = result as BulkResult;
      this.host.status(`${label}: طُبق جماعياً على ${r.applied} عنصراً`
        + (r.skippedLocked ? ` · استُثني ${r.skippedLocked} على مسارات مقفلة` : '')
        + (r.skippedInapplicable ? ` · لا ينطبق على ${r.skippedInapplicable}` : ''));
    }
    return ok;
  }

  // ------------------------------------------------------------ library
  renderLibraryTab(list: HTMLElement, query: string): void {
    const chips = el('div', 'lib-actions');
    const sections: [typeof this.librarySection, string][] = [
      ['browser54', 'المتصفح المرئي 5.4'],
      ['templates', `قوالب 5.2 (${TEMPLATES_52.length})`],
      ['transitions', `انتقالات (${TRANSITIONS_52.length})`],
      ['cinematic', `سينمائي (${CINEMATIC_PRESETS_52.length})`],
      ['backgrounds', `خلفيات (${BACKGROUNDS_52.length})`],
      ['particles', `جسيمات (${PARTICLES_52.length})`],
    ];
    for (const [id, label] of sections) {
      const b = panelButton(label, `عرض قسم ${label}`, () => {
        this.librarySection = id;
        this.host.render(true);
      });
      if (id === this.librarySection) b.classList.add('active');
      chips.append(b);
    }
    list.append(chips);
    if (this.librarySection === 'browser54') { this.renderBrowser54(list); return; }
    if (this.librarySection === 'templates') this.renderTemplates(list, query);
    else if (this.librarySection === 'transitions') this.renderTransitions(list, query);
    else if (this.librarySection === 'cinematic') this.renderCinematic(list, query);
    else if (this.librarySection === 'backgrounds') this.renderBackgrounds(list, query);
    else this.renderParticles(list, query);
  }

  // ------------------------------------------------------------ 5.4 visual browser
  private renderBrowser54(list: HTMLElement): void {
    if (!this.browser54Root) this.browser54Root = el('div', 'browser54-slot');
    if (!this.browser54) {
      const host = this.host;
      this.browser54 = new VisualBrowser54(this.browser54Root, {
        apply: (item, via) => this.applyBrowserItem(item, via),
        // Preview-before-apply on the program preview only when main
        // wires undo(); otherwise the browser previews on its live cards
        // and the confirm path applies directly.
        ...(host.undo ? {
          preview: (item) => { this.applyBrowserItem(item, 'preview'); },
          cancelPreview: () => { host.undo?.(); },
          undoPreview: () => host.undo?.() ?? false,
        } : {}),
        status: (msg, isError) => host.status(msg, isError),
        reducedMotion: () => reducedMotion(),
        shapeImage: (catalogId) => {
          const entry = shapeById(catalogId);
          if (!entry || typeof Image === 'undefined') return null;
          const img = new Image();
          // Renderer is served from app://app/renderer/; assets live in
          // app://app/assets/ (see scripts/copy-static.mjs).
          img.src = `../assets/${entry.file}`;
          return img;
        },
      });
    }
    list.append(this.browser54Root);
    this.browser54.render();
  }

  /** Apply one Visual Browser item through the existing 5.1/5.2 commands. */
  applyBrowserItem(item: BrowserItem, via: 'click' | 'drag' | 'confirm' | 'preview'): boolean {
    const host = this.host;
    const label = `${via === 'preview' ? 'معاينة 5.4: ' : ''}${item.title}`;
    const { kind, ref } = item.payload;
    const dur = (sec: number) => Math.max(30, Math.round(sec * this.fps()));
    switch (kind) {
      case 'template52': return this.applyTemplate52(ref);
      case 'transition52': return this.applyTransition52(ref as never);
      case 'cinematic52': return this.applyCinematic52(ref);
      case 'background52': return this.addBackground52(ref as never);
      case 'particle52': return this.addParticles52(ref as never);
      case 'transition51': {
        const tr = smartTransition(ref as never);
        tr.durationFrames = Math.max(1, Math.round(tr.durationFrames * this.fps() / 30));
        const bulk = this.bulkLibrary59(label, (clip, track) => {
          if (!bulkApplicable(host.state(), { track, clip }, 'opacity')) return null;
          if (tr.durationFrames > clipDurationFrames(clip)) return null;
          if (transitionNeedsPrevious(tr) && !track.clips.some(
            (c) => c.id !== clip.id && clipEndFrame(c) === clip.startFrame)) return null;
          return { transitionIn: clone(tr) };
        });
        if (bulk !== null) return bulk;
        const clip = this.selectedClip();
        if (!clip) { host.status('حدّد المقطع الذي يبدأ عنده الانتقال أولاً', true); return false; }
        return host.run(label, (s) => setClipTransition(s, clip.id, tr));
      }
      case 'animation51': {
        const bulk = this.bulkLibrary59(label, (clip, track) =>
          bulkApplicable(host.state(), { track, clip }, 'opacity')
            ? { animation: smartAnimation(ref as never) } : null);
        if (bulk !== null) return bulk;
        const clip = this.selectedClip();
        if (!clip) { host.status('حدّد مقطعاً أولاً لتطبيق حركة النص/العنصر', true); return false; }
        return host.run(label, (s) =>
          updateClipProps(s, clip.id, { animation: smartAnimation(ref as never) }));
      }
      case 'motion51': return host.run(label, (s) => addElementClip(s, {
        ...this.placement59(),
        kind: 'motion', name: item.title, sourceIn: 0, sourceOut: dur(4),
        motion: { ...defaultMotionStyle(ref as never) },
        animation: smartAnimation('rise'),
      }).state);
      case 'vfx51': return host.run(label, (s) => addElementClip(s, {
        ...this.placement59(),
        kind: 'vfx', name: item.title, sourceIn: 0, sourceOut: dur(5),
        vfx: { ...defaultVfxStyle(ref as never) },
        blendMode: ref === 'glow' || ref === 'light-leak' ? 'screen' : 'normal',
      }).state);
      case 'background51': {
        const style = defaultBackgroundStyle51(ref as never);
        return host.run(label, (s) => addElementClip(s, {
          ...this.placement59(),
          kind: 'background', name: `خلفية ${item.title}`, sourceIn: 0, sourceOut: dur(5),
          background: {
            type: 'gradient', color1: style.colors[0]!, color2: style.colors[1]!,
            angle: style.angleDeg, procedural: style,
          },
        }).state);
      }
      case 'shape': {
        const entry = shapeById(ref);
        if (!entry) { host.status('شكل غير معروف', true); return false; }
        return host.run(label, (s) => addElementClip(s, {
          ...this.placement59(),
          kind: 'shape', name: entry.nameAr, sourceIn: 0, sourceOut: dur(4),
          shape: { catalogId: ref, width: 420, height: 420, flipX: false, flipY: false },
          animation: smartAnimation('pop'),
        }).state);
      }
      case 'emoji': return host.run(label, (s) => addElementClip(s, {
        ...this.placement59(),
        kind: 'text', name: item.title, text: String(item.payload.data?.glyph ?? '◆'),
        sourceIn: 0, sourceOut: dur(4),
        textStyle: {
          ...defaultTextStyle(), fontSize: 220, boxWidth: 420, boxHeight: 320,
          backgroundOpacity: 0, strokeWidth: 0, shadowBlur: 0,
        },
        animation: smartAnimation('pop'),
      }).state);
      case 'social': {
        const glyph = String(item.payload.data?.glyph ?? '▶');
        return host.run(label, (s) => addElementClip(s, {
          ...this.placement59(),
          kind: 'text', name: item.title, text: glyph, sourceIn: 0, sourceOut: dur(4),
          textStyle: {
            ...defaultTextStyle(), fontSize: 64, boxWidth: 720, boxHeight: 150,
            color: '#ffffff', backgroundColor: String(item.payload.data?.color ?? '#ef4444'),
            backgroundOpacity: 0.95, cornerRadius: 75, padding: 24,
          },
          animation: smartAnimation('pop'),
        }).state);
      }
      case 'clip-effect': {
        const withEffect = (clip: Clip) => {
          const fx = normalizeClipEffects(clip.effects ?? defaultClipEffects());
          const next = { ...fx };
          if (ref === 'blur') next.blur = { enabled: true, radiusPx: 12 };
          else if (ref === 'sharpen') next.sharpen = { enabled: true, amount: 0.8 };
          else if (ref === 'glow') next.glow = { ...next.glow, enabled: true, intensity: 0.8 };
          else if (ref === 'grain') next.grain = { ...next.grain, enabled: true, amount: 0.4 };
          else if (ref === 'chromatic') next.chromatic = { ...next.chromatic, enabled: true, shiftPx: 6 };
          else if (ref === 'pixelate') next.pixelate = { enabled: true, blockSizePx: 12 };
          else return null;
          return next;
        };
        const bulk = this.bulkLibrary59(label, (clip, track) => {
          if (!bulkApplicable(host.state(), { track, clip }, 'opacity')) return null;
          const next = withEffect(clip);
          return next ? { effects: next } : null;
        });
        if (bulk !== null) return bulk;
        const clip = this.selectedClip();
        if (!clip) { host.status('حدّد مقطعاً أولاً لتطبيق المؤثر', true); return false; }
        const next = withEffect(clip);
        if (!next) return false;
        return host.run(label, (s) => updateClipProps(s, clip.id, { effects: next }));
      }
      default:
        host.status(`عنصر غير مدعوم في المتصفح: ${item.id}`, true);
        return false;
    }
  }

  private renderTemplates(list: HTMLElement, query: string): void {
    const catWrap = el('div', 'field');
    const select = el('select');
    select.setAttribute('aria-label', 'فئة قوالب 5.2');
    const all = el('option', undefined, 'كل الفئات (120)');
    all.value = 'all';
    select.append(all);
    for (const cat of TEMPLATE_CATEGORIES_52) {
      const opt = el('option', undefined, `${cat} (12)`);
      opt.value = cat;
      select.append(opt);
    }
    select.value = this.templateCategory;
    select.addEventListener('change', () => {
      this.templateCategory = select.value;
      this.host.render(true);
    });
    catWrap.append(el('label', undefined, 'الفئة'), select);
    list.append(catWrap);
    const found = query.trim()
      ? searchContent52(query).templates
      : filterTemplates52(this.templateCategory === 'all'
        ? {}
        : { category: this.templateCategory as Template52['category'] });
    list.append(sectionTitle(
      `قوالب 5.2 — ${found.length} قالباً؛ معاينة حية عند التمرير، والنقر يدرج عناصر قابلة للتحرير عند المؤشر`));
    const grid = el('div', 'lib51-grid');
    for (const template of found) {
      const preview = livePreview((ctx, w, h, p) => this.drawTemplatePreview(ctx, w, h, p, template));
      grid.append(card52(template.name,
        `${template.category} · ${template.description}`,
        () => this.applyTemplate52(template.id), preview, `tpl52:${template.id}`));
    }
    list.append(grid);
  }

  private drawTemplatePreview(
    ctx: CanvasRenderingContext2D, w: number, h: number, p: number, t: Template52,
  ): void {
    const [c1, c2, accent] = [t.palette[0] ?? '#1e293b', t.palette[1] ?? '#0f172a', t.palette[2] ?? '#f59e0b'];
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, c1); grad.addColorStop(1, c2);
    ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
    const ease = 1 - Math.pow(1 - Math.min(1, p * 1.4), 3);
    ctx.save();
    ctx.globalAlpha = ease;
    ctx.translate((1 - ease) * -30, 0);
    ctx.fillStyle = accent;
    ctx.fillRect(28, h * 0.34, 54, 6);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 30px Cairo, sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    ctx.fillText(t.name, w - 28, h * 0.52);
    ctx.globalAlpha = ease * 0.75;
    ctx.font = '400 17px Cairo, sans-serif';
    ctx.fillText(t.category, w - 28, h * 0.68);
    ctx.restore();
  }

  applyTemplate52(templateId: string): boolean {
    const template = TEMPLATES_52.find((t) => t.id === templateId);
    if (!template) return false;
    const at = this.drop59?.frame ?? this.host.state().session.playheadFrame;
    return this.host.run(`إدراج قالب 5.2: ${template.name}`, (s) =>
      applyTemplate(s, toTemplateData52(template), at).state);
  }

  private renderTransitions(list: HTMLElement, query: string): void {
    const found = query.trim()
      ? searchContent52(query).transitions
      : TRANSITIONS_52;
    list.append(sectionTitle(
      'انتقالات 5.2 — حدّد المقطع الذي يبدأ عنده الانتقال ثم انقر؛ المعاينة حية'));
    const grid = el('div', 'lib51-grid');
    for (const entry of found) {
      const preview = livePreview((ctx, w, h, p) => {
        ctx.fillStyle = '#2563eb'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,.85)';
        ctx.font = '700 26px Cairo, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('قبل', w / 2, h / 2);
        const st = evaluateTransition52(entry.id, p, defaultTransitionParams52(entry.id));
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, st.inOpacity));
        ctx.translate(w / 2 + st.inOffsetX * w, h / 2 + st.inOffsetY * h);
        ctx.rotate((st.inRotationDeg * Math.PI) / 180);
        ctx.scale(st.inScale, st.inScale);
        ctx.translate(-w / 2, -h / 2);
        if (st.mask.kind !== 'alpha') {
          ctx.beginPath();
          if (st.mask.kind === 'rects' || st.mask.kind === 'cells') {
            for (const r of st.mask.rects) {
              ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
            }
          } else if (st.mask.kind === 'circle' && st.mask.circle) {
            ctx.arc(st.mask.circle.cx * w, st.mask.circle.cy * h,
              st.mask.circle.r * Math.max(w, h), 0, Math.PI * 2);
          } else if (st.mask.kind === 'polygon') {
            st.mask.polygon.forEach((pt, i) => {
              if (i === 0) ctx.moveTo(pt.x * w, pt.y * h);
              else ctx.lineTo(pt.x * w, pt.y * h);
            });
            ctx.closePath();
          }
          ctx.clip();
        }
        ctx.fillStyle = '#f59e0b'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(0,0,0,.7)';
        ctx.fillText('بعد', w / 2, h / 2);
        ctx.restore();
        if (st.underlayOpacity > 0) {
          ctx.globalAlpha = st.underlayOpacity * 0.5;
          ctx.fillStyle = st.underlayColor ?? '#000000';
          ctx.fillRect(0, 0, w, h);
          ctx.globalAlpha = 1;
        }
      });
      grid.append(card52(entry.nameAr, entry.description,
        () => this.applyTransition52(entry.id), preview, `tr52:${entry.id}`));
    }
    list.append(grid);
  }

  applyTransition52(kind: Transition52Id): boolean {
    const entry = TRANSITIONS_52.find((t) => t.id === kind);
    const bulk = this.bulkLibrary59(
      `انتقال 5.2 جماعياً: ${entry?.nameAr ?? kind}`, (clip, track) => {
        if (!bulkApplicable(this.host.state(), { track, clip }, 'opacity')) {
          return null;
        }
        const duration = Math.max(1, Math.min(clipDurationFrames(clip),
          Math.round((entry?.defaultDurationFrames ?? 18) * this.fps() / 30)));
        return {
          transition52: {
            id: kind, durationFrames: duration,
            params: defaultTransitionParams52(kind),
          },
        };
      });
    if (bulk !== null) return bulk;
    const clip = this.selectedClip();
    if (!clip) {
      this.host.status('حدّد المقطع الذي يبدأ عنده الانتقال أولاً', true);
      return false;
    }
    const duration = Math.max(1, Math.min(clipDurationFrames(clip),
      Math.round((entry?.defaultDurationFrames ?? 18) * this.fps() / 30)));
    return this.host.run(`انتقال 5.2: ${entry?.nameAr ?? kind}`, (s) =>
      updateClipProps(s, clip.id, {
        transition52: {
          id: kind, durationFrames: duration,
          params: defaultTransitionParams52(kind),
        },
      }));
  }

  private renderCinematic(list: HTMLElement, query: string): void {
    const found = query.trim() ? searchContent52(query).cinematic : CINEMATIC_PRESETS_52;
    list.append(sectionTitle(
      'مؤثرات سينمائية — تُطبق كطبقة تعديل فوق المؤشر (قابلة للتحرير والتراجع)'));
    const grid = el('div', 'lib51-grid');
    for (const preset of found) {
      const preview = livePreview((ctx, w, h, p) => {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, preset.swatches[0] ?? '#334155');
        grad.addColorStop(0.55, preset.swatches[1] ?? '#64748b');
        grad.addColorStop(1, preset.swatches[2] ?? '#0f172a');
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,.9)';
        ctx.beginPath(); ctx.arc(w * (0.3 + 0.4 * p), h * 0.42, 26, 0, Math.PI * 2); ctx.fill();
        if (preset.letterbox.enabled) {
          const bar = h * 0.13;
          ctx.fillStyle = preset.letterbox.color;
          ctx.globalAlpha = preset.letterbox.opacity;
          ctx.fillRect(0, 0, w, bar); ctx.fillRect(0, h - bar, w, bar);
          ctx.globalAlpha = 1;
        }
      });
      grid.append(card52(preset.nameAr, preset.description,
        () => this.applyCinematic52(preset.id), preview, `cine52:${preset.id}`));
    }
    list.append(grid);
  }

  applyCinematic52(presetId: string): boolean {
    const preset = CINEMATIC_PRESETS_52.find((c) => c.id === presetId);
    if (!preset) return false;
    const normalized = normalizeCinematic52(instantiateCinematic52(preset.id));
    // 5.9: with a multi-selection the cinematic grade+effects apply to
    // every applicable clip (letterbox/fades are frame-level and stay
    // with the single-selection adjustment-layer path below).
    const bulk = this.bulkLibrary59(
      `مؤثر سينمائي جماعياً: ${preset.nameAr}`, (clip, track) =>
        bulkApplicable(this.host.state(), { track, clip }, 'brightness')
          ? {
              grade: clone(normalized.grade),
              effects: clone(normalized.effects),
            }
          : null);
    if (bulk !== null) return bulk;
    const dur = Math.round(6 * this.fps());
    const at = this.drop59?.frame ?? this.host.state().session.playheadFrame;
    return this.host.run(`مؤثر سينمائي: ${preset.nameAr}`, (s) => {
      let state = s;
      let track = activeSequence(state).tracks
        .find((t) => t.kind === 'adjustment' && !t.locked);
      if (!track) {
        state = addTrack(state, 'adjustment').state;
        track = activeSequence(state).tracks
          .find((t) => t.kind === 'adjustment' && !t.locked)!;
      }
      let start = at;
      for (let guard = 0; guard < 1000; guard++) {
        const clash = track.clips.find(
          (c) => start < clipEndFrame(c) && start + dur > c.startFrame);
        if (!clash) break;
        start = clipEndFrame(clash);
      }
      return addClip(state, {
        trackId: track.id, kind: 'adjustment',
        name: `سينمائي: ${preset.nameAr}`, startFrame: start,
        sourceIn: 0, sourceOut: dur,
        cinematic52: normalized, gradeOverride: clone(normalized.grade),
      }).state;
    });
  }

  private renderBackgrounds(list: HTMLElement, query: string): void {
    const found = query.trim() ? searchContent52(query).backgrounds : BACKGROUNDS_52;
    list.append(sectionTitle('خلفيات إجرائية 5.2 — معاينة حية، تُدرج كطبقة خلفية قابلة للتحرير'));
    const grid = el('div', 'lib51-grid');
    for (const entry of found) {
      const preview = livePreview((ctx, w, h, p) => {
        const style = defaultBackground52(entry.kind);
        const raster = background52Raster({
          kind: 'background', progress: p,
          box: { width: w, height: h },
          background: { type: 'gradient', color1: style.colors[0]!, color2: style.colors[1]!, angle: 135, background52: style },
        } as never, 1);
        if (raster) ctx.drawImage(raster, 0, 0, w, h);
      });
      grid.append(card52(entry.nameAr, entry.description,
        () => this.addBackground52(entry.kind), preview, `bg52:${entry.kind}`));
    }
    list.append(grid);
  }

  addBackground52(kind: BackgroundKind52): boolean {
    const entry = BACKGROUNDS_52.find((b) => b.kind === kind);
    const style = defaultBackground52(kind);
    return this.host.run(`خلفية 5.2: ${entry?.nameAr ?? kind}`, (s) =>
      addElementClip(s, {
        ...this.placement59(),
        kind: 'background', name: `خلفية ${entry?.nameAr ?? kind}`,
        sourceIn: 0, sourceOut: Math.round(6 * this.fps()),
        background: {
          type: 'gradient', color1: style.colors[0]!, color2: style.colors[1]!,
          angle: 135, background52: style,
        },
      }).state);
  }

  private renderParticles(list: HTMLElement, query: string): void {
    const found = query.trim() ? searchContent52(query).particles : PARTICLES_52;
    list.append(sectionTitle('جسيمات وإضاءة 5.2 — طبقة جسيمات قابلة للتحرير فوق المؤشر'));
    const grid = el('div', 'lib51-grid');
    for (const entry of found) {
      const preview = livePreview((ctx, w, h, p) => {
        ctx.fillStyle = '#0b1120'; ctx.fillRect(0, 0, w, h);
        const raster = particles52Raster({
          kind: 'particles', progress: p,
          box: { width: w, height: h },
          particles52: defaultParticle52(entry.kind),
        } as never, 1);
        ctx.drawImage(raster, 0, 0, w, h);
      });
      grid.append(card52(entry.nameAr, entry.description,
        () => this.addParticles52(entry.kind), preview, `part52:${entry.kind}`));
    }
    list.append(grid);
    const tools = el('div', 'lib-actions');
    tools.append(
      panelButton('إنشاء شكل متجهي', 'شكل Bézier قابل لتحرير النقاط على المعاينة',
        () => this.addVector52()),
      panelButton('محاذاة المحدد لليسار', 'يحتاج تحديد عنصرين أو أكثر',
        () => this.alignSelected('left')),
      panelButton('توسيط المحدد أفقياً', 'محاذاة مراكز العناصر المحددة',
        () => this.alignSelected('center-x')),
      panelButton('توزيع المحدد أفقياً', 'يحتاج ثلاثة عناصر أو أكثر',
        () => this.distributeSelected('x')),
      panelButton('توزيع المحدد عمودياً', 'يحتاج ثلاثة عناصر أو أكثر',
        () => this.distributeSelected('y')),
    );
    list.append(sectionTitle('أدوات 5.2'), tools);
  }

  addParticles52(kind: ParticleKind52): boolean {
    const entry = PARTICLES_52.find((p) => p.kind === kind);
    return this.host.run(`جسيمات: ${entry?.nameAr ?? kind}`, (s) =>
      addElementClip(s, {
        ...this.placement59(),
        kind: 'particles', name: entry?.nameAr ?? 'جسيمات',
        sourceIn: 0, sourceOut: Math.round(6 * this.fps()),
        particles52: defaultParticle52(kind),
        blendMode: 'screen',
      }).state);
  }

  addVector52(): boolean {
    return this.host.run('إنشاء شكل متجهي', (s) =>
      addElementClip(s, {
        ...this.placement59(),
        kind: 'vector', name: 'شكل متجهي',
        sourceIn: 0, sourceOut: Math.round(6 * this.fps()),
        vectorShape: defaultVectorShape52(),
      }).state);
  }

  // ------------------------------------------------------------ align
  private selectedClips(): Clip[] {
    const seq = this.seq();
    return this.host.state().session.selection
      .map((id) => findClip(seq, id)?.clip)
      .filter((c): c is Clip => Boolean(c));
  }

  /** 5.9: align/distribute exclude locked-track clips (lock policy). */
  private alignableClips(): Clip[] {
    const seq = this.seq();
    return this.host.state().session.selection
      .map((id) => findClip(seq, id))
      .filter((f): f is NonNullable<typeof f> => Boolean(f) && !f!.track.locked)
      .map((f) => f.clip);
  }

  alignSelected(mode: AlignMode52): boolean {
    const clips = this.alignableClips();
    if (clips.length < 2) {
      this.host.status('حدّد عنصرين أو أكثر للمحاذاة (Ctrl+نقر)', true);
      return false;
    }
    const boxes = clips.map((c) => this.host.clipBox(c));
    const aligned = alignElements52(boxes, mode);
    return this.host.run('محاذاة عناصر', (s) => mutateProject51(s, (draft) => {
      const seq = activeSequence(draft);
      clips.forEach((clip, i) => {
        const found = findClip(seq, clip.id);
        if (!found) return;
        const dx = aligned[i]!.x - boxes[i]!.x;
        const dy = aligned[i]!.y - boxes[i]!.y;
        found.clip.transform = {
          ...found.clip.transform,
          x: found.clip.transform.x + dx,
          y: found.clip.transform.y + dy,
        };
      });
    }));
  }

  distributeSelected(axis: 'x' | 'y'): boolean {
    const clips = this.alignableClips();
    if (clips.length < 3) {
      this.host.status('حدّد ثلاثة عناصر أو أكثر للتوزيع', true);
      return false;
    }
    const boxes = clips.map((c) => this.host.clipBox(c));
    const distributed = distributeElements52(boxes, axis);
    return this.host.run('توزيع عناصر', (s) => mutateProject51(s, (draft) => {
      const seq = activeSequence(draft);
      clips.forEach((clip, i) => {
        const found = findClip(seq, clip.id);
        if (!found) return;
        found.clip.transform = {
          ...found.clip.transform,
          x: found.clip.transform.x + (distributed[i]!.x - boxes[i]!.x),
          y: found.clip.transform.y + (distributed[i]!.y - boxes[i]!.y),
        };
      });
    }));
  }

  // ------------------------------------------------------------ magnetic
  toggleMagnetic(): boolean {
    this.magneticEnabled = !this.magneticEnabled;
    this.host.status(this.magneticEnabled
      ? 'الخط الزمني المغناطيسي مفعّل: التصاق عند السحب وإغلاق فجوات'
      : 'الخط الزمني المغناطيسي معطّل');
    return this.magneticEnabled;
  }

  /** Snap a dragged clip start through gaps52 when magnetic mode is on. */
  magneticSnapStart(clipId: string, frame: number, trackId: string): number {
    if (!this.magneticEnabled) return frame;
    const seq = this.seq();
    const found = findClip(seq, clipId);
    if (!found) return frame;
    const duration = clipDurationFrames(found.clip);
    void trackId;
    const all = seq.tracks.flatMap((track) => track.clips.map((c) => ({
      id: c.id, startFrame: c.startFrame, durationFrames: clipDurationFrames(c),
    })));
    const targets = collectSnapTargets52({
      clips: all,
      playheadFrame: this.host.state().session.playheadFrame,
      markerFrames: seq.markers.map((m) => m.frame),
      excludeClipIds: new Set([clipId]),
    });
    const result = magneticSnapClipMove52(
      frame, duration, targets, Math.max(2, Math.round(this.fps() / 4)));
    return result.frame;
  }

  closeGaps(): boolean {
    const seq = this.seq();
    const selected = this.selectedClip();
    const trackIds = selected
      ? [findClip(seq, selected.id)!.track.id]
      : seq.tracks.filter((t) => !t.locked).map((t) => t.id);
    let moved = 0;
    const ok = this.host.run('إغلاق الفجوات مغناطيسياً', (s) =>
      mutateProject51(s, (draft) => {
        const dseq = activeSequence(draft);
        for (const trackId of trackIds) {
          const track = dseq.tracks.find((t) => t.id === trackId);
          if (!track || track.locked) continue;
          const spans = track.clips.map((c) => ({
            id: c.id, startFrame: c.startFrame,
            durationFrames: clipDurationFrames(c),
          }));
          const closed = closeMagneticGaps52(spans);
          for (const span of closed) {
            const clip = track.clips.find((c) => c.id === span.id);
            if (clip && clip.startFrame !== span.startFrame) {
              clip.startFrame = span.startFrame;
              moved += 1;
            }
          }
          track.clips.sort((a, b) => a.startFrame - b.startFrame);
        }
      }));
    if (ok) this.host.status(moved ? `أُغلقت الفجوات وحُرّك ${moved} مقطعاً` : 'لا فجوات لإغلاقها');
    return ok;
  }

  /** Ripple-insert: shift clips at/after the playhead right by the selected
   *  clip duration on its track, opening a magnetic slot. */
  magneticInsertSlot(): boolean {
    const seq = this.seq();
    const clip = this.selectedClip();
    if (!clip) {
      this.host.status('حدّد مقطعاً أولاً لفتح فتحة إدراج مغناطيسية بمدته', true);
      return false;
    }
    const track = findClip(seq, clip.id)!.track;
    if (track.locked) {
      this.host.status('المسار مقفل', true);
      return false;
    }
    const at = this.host.state().session.playheadFrame;
    const amount = clipDurationFrames(clip);
    return this.host.run('إدراج مغناطيسي (فتح فتحة)', (s) =>
      mutateProject51(s, (draft) => {
        const dtrack = activeSequence(draft).tracks.find((t) => t.id === track.id)!;
        for (const c of dtrack.clips) {
          if (c.startFrame >= at) c.startFrame += amount;
        }
        dtrack.clips.sort((a, b) => a.startFrame - b.startFrame);
      }));
  }

  // ------------------------------------------------------------ inspector
  inspectorSection(clip: Clip): HTMLElement | null {
    const wrap = el('div', 'inspector52');
    wrap.append(el('h4', undefined, 'أدوات 5.2'));
    let any = false;
    const patch = (label: string, p: Parameters<typeof updateClipProps>[2]) => {
      this.host.run(label, (s) => updateClipProps(s, clip.id, p));
    };

    if (clip.transition52) {
      any = true;
      const tr = clip.transition52;
      const entry = TRANSITIONS_52.find((t) => t.id === tr.id);
      wrap.append(el('p', 'hint', `انتقال 5.2: ${entry?.nameAr ?? tr.id}`));
      wrap.append(
        numInput('مدة الانتقال (إطار)', tr.durationFrames, '1', (v) =>
          patch('مدة انتقال 5.2', {
            transition52: { ...tr, durationFrames: Math.max(1, Math.min(clipDurationFrames(clip), Math.round(v))) },
          })),
        numInput('نعومة الانتقال', tr.params.softness, '0.05', (v) =>
          patch('نعومة انتقال 5.2', {
            transition52: { ...tr, params: { ...tr.params, softness: Math.max(0, Math.min(1, v)) } },
          })),
        numInput('قوة الانتقال', tr.params.intensity, '0.05', (v) =>
          patch('قوة انتقال 5.2', {
            transition52: { ...tr, params: { ...tr.params, intensity: Math.max(0, Math.min(1, v)) } },
          })),
        selectInput('اتجاه الانتقال', tr.params.direction, [
          ['left', 'يسار'], ['right', 'يمين'], ['up', 'أعلى'], ['down', 'أسفل'],
        ], (v) => patch('اتجاه انتقال 5.2', {
          transition52: { ...tr, params: { ...tr.params, direction: v as typeof tr.params.direction } },
        })),
        colorInput('لون الانتقال', tr.params.color, (v) =>
          patch('لون انتقال 5.2', {
            transition52: { ...tr, params: { ...tr.params, color: v } },
          })),
        panelButton('إزالة انتقال 5.2', 'حذف الانتقال من هذا المقطع',
          () => patch('إزالة انتقال 5.2', { transition52: null })),
      );
    }

    if (clip.kind === 'adjustment' && clip.cinematic52) {
      any = true;
      const cine = clip.cinematic52;
      const setCine = (label: string, next: CinematicPreset52) =>
        patch(label, { cinematic52: normalizeCinematic52(next) });
      wrap.append(
        el('p', 'hint', `مؤثر سينمائي: ${cine.nameAr}`),
        checkInput('أشرطة سينمائية (Letterbox)', cine.letterbox.enabled, (v) =>
          setCine('أشرطة سينمائية', { ...cine, letterbox: { ...cine.letterbox, enabled: v } })),
        numInput('نسبة الأشرطة', cine.letterbox.aspect, '0.01', (v) =>
          setCine('نسبة الأشرطة', {
            ...cine,
            letterbox: { ...cine.letterbox, aspect: Math.max(1.2, Math.min(3.5, v)) },
          })),
        numInput('شفافية الأشرطة', cine.letterbox.opacity, '0.05', (v) =>
          setCine('شفافية الأشرطة', {
            ...cine,
            letterbox: { ...cine.letterbox, opacity: Math.max(0, Math.min(1, v)) },
          })),
        colorInput('لون الأشرطة', cine.letterbox.color, (v) =>
          setCine('لون الأشرطة', { ...cine, letterbox: { ...cine.letterbox, color: v } })),
        numInput('تلاشي دخول (إطار)', cine.fadeInFrames, '1', (v) =>
          setCine('تلاشي سينمائي', { ...cine, fadeInFrames: Math.max(0, Math.round(v)) })),
        numInput('تلاشي خروج (إطار)', cine.fadeOutFrames, '1', (v) =>
          setCine('تلاشي سينمائي', { ...cine, fadeOutFrames: Math.max(0, Math.round(v)) })),
        panelButton('إزالة المؤثر السينمائي', 'يبقي طبقة التعديل ودرجتها الحالية',
          () => patch('إزالة مؤثر سينمائي', { cinematic52: null })),
      );
    }

    if (clip.kind === 'background' && clip.background?.background52) {
      any = true;
      const bg = clip.background.background52;
      const setBg = (label: string, next: typeof bg) => patch(label, {
        background: { ...clip.background!, background52: next },
      });
      wrap.append(
        el('p', 'hint', 'خلفية إجرائية 5.2'),
        numInput('مقياس الخلفية', bg.scale, '0.1', (v) =>
          setBg('مقياس خلفية 5.2', { ...bg, scale: Math.max(0.1, Math.min(8, v)) })),
        numInput('شفافية الخلفية', bg.opacity, '0.05', (v) =>
          setBg('شفافية خلفية 5.2', { ...bg, opacity: Math.max(0, Math.min(1, v)) })),
        numInput('بذرة الخلفية', bg.seed, '1', (v) =>
          setBg('بذرة خلفية 5.2', { ...bg, seed: Math.max(0, Math.min(999999, Math.round(v))) })),
        checkInput('حركة الخلفية', bg.animate, (v) =>
          setBg('حركة خلفية 5.2', { ...bg, animate: v })),
        colorInput('لون خلفية 1', bg.colors[0] ?? '#0f172a', (v) =>
          setBg('لون خلفية 5.2', { ...bg, colors: [v, bg.colors[1] ?? '#1e293b', bg.colors[2] ?? '#f59e0b'] })),
        colorInput('لون خلفية 2', bg.colors[1] ?? '#1e293b', (v) =>
          setBg('لون خلفية 5.2', { ...bg, colors: [bg.colors[0] ?? '#0f172a', v, bg.colors[2] ?? '#f59e0b'] })),
        colorInput('لون خلفية 3', bg.colors[2] ?? '#f59e0b', (v) =>
          setBg('لون خلفية 5.2', { ...bg, colors: [bg.colors[0] ?? '#0f172a', bg.colors[1] ?? '#1e293b', v] })),
      );
    }

    if (clip.kind === 'particles' && clip.particles52) {
      any = true;
      const ps = clip.particles52;
      const setPs = (label: string, next: typeof ps) =>
        patch(label, { particles52: next });
      wrap.append(
        el('p', 'hint', 'جسيمات/إضاءة 5.2'),
        numInput('عدد الجسيمات', ps.count, '10', (v) =>
          setPs('عدد الجسيمات', { ...ps, count: Math.max(0, Math.min(2000, Math.round(v))) })),
        numInput('قوة الجسيمات', ps.intensity, '0.1', (v) =>
          setPs('قوة الجسيمات', { ...ps, intensity: Math.max(0, Math.min(3, v)) })),
        numInput('حجم الجسيمات', ps.size, '0.5', (v) =>
          setPs('حجم الجسيمات', { ...ps, size: Math.max(0.5, Math.min(64, v)) })),
        numInput('سرعة الجسيمات', ps.speed, '0.1', (v) =>
          setPs('سرعة الجسيمات', { ...ps, speed: Math.max(0, Math.min(4, v)) })),
        numInput('شفافية الجسيمات', ps.opacity, '0.05', (v) =>
          setPs('شفافية الجسيمات', { ...ps, opacity: Math.max(0, Math.min(1, v)) })),
        colorInput('لون الجسيمات', ps.color, (v) =>
          setPs('لون الجسيمات', { ...ps, color: v })),
        colorInput('لون جسيمات ثانوي', ps.secondaryColor, (v) =>
          setPs('لون الجسيمات', { ...ps, secondaryColor: v })),
      );
    }

    if (clip.kind === 'vector' && clip.vectorShape) {
      any = true;
      const shape = clip.vectorShape;
      const setShape = (label: string, next: VectorShape52) =>
        patch(label, { vectorShape: next });
      const tools = el('div', 'lib-actions');
      tools.append(
        panelButton(this.editMode === 'vector' ? 'إنهاء تحرير النقاط' : 'تحرير النقاط على المعاينة',
          'اسحب النقاط والمقابض مباشرة على المعاينة', () => {
            this.editMode = this.editMode === 'vector' ? 'none' : 'vector';
            this.host.status(this.editMode === 'vector'
              ? 'وضع تحرير النقاط: اسحب نقطة أو مقبضاً على المعاينة'
              : 'انتهى تحرير النقاط');
            this.host.render(true);
          }),
        panelButton('إضافة نقطة', 'نقطة جديدة بعد النقطة المحددة', () => {
          const at = Math.min(this.vectorPointIndex, shape.points.length - 1);
          const a = shape.points[at]!;
          const b = shape.points[(at + 1) % shape.points.length]!;
          setShape('إضافة نقطة متجهية', addVectorPoint52(shape, at + 1, {
            x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
            inHandle: null, outHandle: null, mode: 'corner',
          }));
        }),
        panelButton('حذف النقطة المحددة', 'يحتاج الشكل ثلاث نقاط على الأقل', () => {
          try {
            setShape('حذف نقطة متجهية',
              removeVectorPoint52(shape, this.vectorPointIndex));
          } catch (err) {
            this.host.status(err instanceof Error ? err.message : String(err), true);
          }
        }),
      );
      wrap.append(
        el('p', 'hint', `شكل متجهي — ${shape.points.length} نقطة؛ المحددة ${this.vectorPointIndex + 1}`),
        tools,
        numInput('رقم النقطة المحددة', this.vectorPointIndex + 1, '1', (v) => {
          this.vectorPointIndex = Math.max(0,
            Math.min(shape.points.length - 1, Math.round(v) - 1));
          this.host.render(true);
        }),
        colorInput('لون تعبئة الشكل', shape.fill?.color ?? '#2563eb', (v) =>
          setShape('تعبئة الشكل', {
            ...shape, fill: { color: v, opacity: shape.fill?.opacity ?? 1 },
          })),
        numInput('شفافية التعبئة', shape.fill?.opacity ?? 1, '0.05', (v) =>
          setShape('شفافية التعبئة', {
            ...shape,
            fill: { color: shape.fill?.color ?? '#2563eb', opacity: Math.max(0, Math.min(1, v)) },
          })),
        colorInput('لون حد الشكل', shape.stroke?.color ?? '#ffffff', (v) =>
          setShape('حد الشكل', {
            ...shape,
            stroke: { color: v, opacity: shape.stroke?.opacity ?? 1, width: shape.stroke?.width ?? 0.008 },
          })),
        numInput('عرض حد الشكل', (shape.stroke?.width ?? 0.008) * 1000, '1', (v) =>
          setShape('عرض الحد', {
            ...shape,
            stroke: {
              color: shape.stroke?.color ?? '#ffffff',
              opacity: shape.stroke?.opacity ?? 1,
              width: Math.max(0, Math.min(0.25, v / 1000)),
            },
          })),
        checkInput('شكل مغلق', shape.closed, (v) =>
          setShape('إغلاق الشكل', { ...shape, closed: v })),
      );
    }

    // Blur Brush is available on visual clips.
    if (clip.kind !== 'adjustment' && clip.kind !== 'caption') {
      any = true;
      const brush = clip.blurBrush;
      const tools = el('div', 'lib-actions');
      tools.append(
        panelButton(this.editMode === 'brush' ? 'إنهاء الرسم بالفرشاة' : 'رسم فرشاة ضبابية',
          'ارسم على المعاينة لتضبيب منطقة من هذا المقطع', () => {
            this.editMode = this.editMode === 'brush' ? 'none' : 'brush';
            this.host.status(this.editMode === 'brush'
              ? 'وضع الفرشاة الضبابية: ارسم على المعاينة'
              : 'انتهى رسم الفرشاة');
            this.host.render(true);
          }),
        panelButton('مسح ضربات الفرشاة', 'حذف كل مناطق التضبيب من المقطع',
          () => patch('مسح فرشاة ضبابية', { blurBrush: null })),
      );
      wrap.append(
        el('p', 'hint', brush
          ? `فرشاة ضبابية — ${brush.strokes.length} ضربة`
          : 'فرشاة ضبابية — لا ضربات بعد'),
        tools,
        selectInput('وضع الفرشاة', this.brushMode, [
          ['blur', 'تضبيب'], ['erase', 'محو التضبيب'],
        ], (v) => { this.brushMode = v as 'blur' | 'erase'; }),
        numInput('حجم الفرشاة', this.brushRadius, '0.01', (v) => {
          this.brushRadius = Math.max(0.005, Math.min(0.5, v));
        }),
        numInput('قوة الفرشاة', this.brushStrength, '0.05', (v) => {
          this.brushStrength = Math.max(0.05, Math.min(1, v));
        }),
        numInput('نعومة الفرشاة', this.brushSoftness, '0.05', (v) => {
          this.brushSoftness = Math.max(0, Math.min(1, v));
        }),
        numInput('قطر التضبيب (بكسل 1080p)', brush?.blurRadiusPx ?? this.brushBlurPx, '2', (v) => {
          this.brushBlurPx = Math.max(1, Math.min(200, v));
          if (brush) {
            patch('قطر التضبيب', {
              blurBrush: { ...brush, blurRadiusPx: this.brushBlurPx },
            });
          }
        }),
      );
      if (brush) {
        wrap.append(checkInput('عكس الفرشاة (تضبيب خارج الرسم)', brush.invert, (v) =>
          patch('عكس الفرشاة', { blurBrush: { ...brush, invert: v } })));
      }
    }

    const multi = this.selectedClips();
    if (multi.length >= 2) {
      any = true;
      const tools = el('div', 'lib-actions');
      tools.append(
        panelButton('محاذاة يسار', 'محاذاة العناصر المحددة', () => this.alignSelected('left')),
        panelButton('محاذاة وسط أفقي', 'محاذاة العناصر المحددة', () => this.alignSelected('center-x')),
        panelButton('محاذاة يمين', 'محاذاة العناصر المحددة', () => this.alignSelected('right')),
        panelButton('محاذاة أعلى', 'محاذاة العناصر المحددة', () => this.alignSelected('top')),
        panelButton('محاذاة وسط عمودي', 'محاذاة العناصر المحددة', () => this.alignSelected('middle-y')),
        panelButton('محاذاة أسفل', 'محاذاة العناصر المحددة', () => this.alignSelected('bottom')),
      );
      if (multi.length >= 3) {
        tools.append(
          panelButton('توزيع أفقي', 'توزيع العناصر المحددة', () => this.distributeSelected('x')),
          panelButton('توزيع عمودي', 'توزيع العناصر المحددة', () => this.distributeSelected('y')),
        );
      }
      wrap.append(el('p', 'hint', `محاذاة/توزيع — ${multi.length} عناصر محددة`), tools);
    }
    return any ? wrap : null;
  }

  // ------------------------------------------------------------ preview editing
  private previewPoint(ev: PointerEvent): { x: number; y: number } | null {
    const clip = this.selectedClip();
    if (!clip) return null;
    const rect = this.host.layerRect(clip);
    if (!rect || rect.w <= 0 || rect.h <= 0) return null;
    const canvasRect = this.host.previewCanvas().getBoundingClientRect();
    const px = ev.clientX - canvasRect.left;
    const py = ev.clientY - canvasRect.top;
    return {
      x: Math.max(-0.25, Math.min(1.25, (px - rect.x) / rect.w)),
      y: Math.max(-0.25, Math.min(1.25, (py - rect.y) / rect.h)),
    };
  }

  private onPreviewDown(ev: PointerEvent): void {
    if (this.editMode === 'none') return;
    const clip = this.selectedClip();
    const point = this.previewPoint(ev);
    if (!clip || !point) return;
    ev.preventDefault();
    ev.stopPropagation();
    this.host.previewCanvas().setPointerCapture?.(ev.pointerId);
    if (this.editMode === 'brush') {
      this.currentStroke = {
        mode: this.brushMode,
        radius: this.brushRadius,
        strength: this.brushStrength,
        softness: this.brushSoftness,
        points: [{ x: Math.max(0, Math.min(1, point.x)), y: Math.max(0, Math.min(1, point.y)) }],
      };
      this.commitStrokePreview(clip);
    } else if (clip.kind === 'vector' && clip.vectorShape) {
      const shape = clip.vectorShape;
      let best = -1; let bestDist = 0.08;
      let handle: 'inHandle' | 'outHandle' | null = null;
      shape.points.forEach((pt, i) => {
        const d = Math.hypot(pt.x - point.x, pt.y - point.y);
        if (d < bestDist) { bestDist = d; best = i; handle = null; }
        if (pt.inHandle) {
          const dh = Math.hypot(pt.inHandle.x - point.x, pt.inHandle.y - point.y);
          if (dh < bestDist) { bestDist = dh; best = i; handle = 'inHandle'; }
        }
        if (pt.outHandle) {
          const dh = Math.hypot(pt.outHandle.x - point.x, pt.outHandle.y - point.y);
          if (dh < bestDist) { bestDist = dh; best = i; handle = 'outHandle'; }
        }
      });
      if (best >= 0) {
        this.vectorPointIndex = best;
        this.dragVector = { point: best, handle };
      }
    }
  }

  private onPreviewMove(ev: PointerEvent): void {
    if (this.editMode === 'none') return;
    const clip = this.selectedClip();
    const point = this.previewPoint(ev);
    if (!clip || !point) return;
    if (this.editMode === 'brush' && this.currentStroke) {
      ev.preventDefault(); ev.stopPropagation();
      const clamped = {
        x: Math.max(0, Math.min(1, point.x)),
        y: Math.max(0, Math.min(1, point.y)),
      };
      const last = this.currentStroke.points[this.currentStroke.points.length - 1]!;
      if (Math.hypot(clamped.x - last.x, clamped.y - last.y) > 0.004) {
        this.currentStroke.points.push(clamped);
        this.commitStrokePreview(clip);
      }
    } else if (this.editMode === 'vector' && this.dragVector
      && clip.kind === 'vector' && clip.vectorShape) {
      ev.preventDefault(); ev.stopPropagation();
      const { point: index, handle } = this.dragVector;
      const shape = handle
        ? setVectorHandle52(clip.vectorShape, index, handle, point)
        : moveVectorPoint52(clip.vectorShape, index, point.x, point.y);
      this.host.run('تحريك نقطة متجهية', (s) =>
        updateClipProps(s, clip.id, { vectorShape: shape }), 'vector-drag');
    }
  }

  private onPreviewUp(ev: PointerEvent): void {
    if (this.editMode === 'brush' && this.currentStroke) {
      ev.preventDefault(); ev.stopPropagation();
      const clip = this.selectedClip();
      if (clip) this.commitStrokePreview(clip, true);
      this.currentStroke = null;
      this.host.render(true);
    }
    this.dragVector = null;
  }

  private strokeBase: BlurBrushMask52 | null = null;

  private commitStrokePreview(clip: Clip, final = false): void {
    if (!this.currentStroke) return;
    if (!this.strokeBase || this.strokeBaseClipId !== clip.id) {
      this.strokeBase = clip.blurBrush ? clone(clip.blurBrush) : null;
      this.strokeBaseClipId = clip.id;
    }
    const stroke: BrushStroke52 = simplifyBrushStroke52(this.currentStroke, 0.002);
    const base: BlurBrushMask52 = this.strokeBase ?? {
      type: 'blur-brush', strokes: [], blurRadiusPx: this.brushBlurPx, invert: false,
    };
    let next: BlurBrushMask52;
    try {
      next = addBrushStroke52({ ...base, blurRadiusPx: this.brushBlurPx }, stroke);
    } catch (err) {
      this.host.status(err instanceof Error ? err.message : String(err), true);
      return;
    }
    this.host.run(final ? 'ضربة فرشاة ضبابية' : 'رسم فرشاة ضبابية', (s) =>
      updateClipProps(s, clip.id, { blurBrush: next }), 'brush-stroke');
    if (final) {
      this.strokeBase = null;
      this.strokeBaseClipId = null;
    }
  }

  private strokeBaseClipId: string | null = null;

  /** Draw brush/vector overlays after the compositor frame (preview only;
   *  export uses the same scene without overlays). */
  drawOverlay(ctx: CanvasRenderingContext2D): void {
    const clip = this.selectedClip();
    if (!clip || this.editMode === 'none') return;
    const rect = this.host.layerRect(clip);
    if (!rect) return;
    ctx.save();
    if (this.editMode === 'vector' && clip.kind === 'vector' && clip.vectorShape) {
      const shape = clip.vectorShape;
      ctx.strokeStyle = 'rgba(56,189,248,.9)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
      shape.points.forEach((pt, i) => {
        const x = rect.x + pt.x * rect.w;
        const y = rect.y + pt.y * rect.h;
        for (const h of [pt.inHandle, pt.outHandle]) {
          if (!h) continue;
          const hx = rect.x + h.x * rect.w;
          const hy = rect.y + h.y * rect.h;
          ctx.strokeStyle = 'rgba(56,189,248,.55)';
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(hx, hy); ctx.stroke();
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath(); ctx.arc(hx, hy, 4, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = i === this.vectorPointIndex ? '#f59e0b' : '#ffffff';
        ctx.strokeStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      });
    }
    if (this.editMode === 'brush') {
      ctx.strokeStyle = 'rgba(245,158,11,.9)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    }
    ctx.restore();
  }

  // ------------------------------------------------------------ settings
  settingsSections(rerender: () => void): HTMLElement[] {
    this.settingsRerender = rerender;
    return [this.ffmpegSection(rerender), this.transcriptionSection(rerender)];
  }

  private sectionShell(title: string): HTMLElement {
    const section = el('section', 'settings-section');
    section.setAttribute('aria-label', title);
    const heading = el('h3', undefined, title);
    heading.tabIndex = -1;
    section.append(heading);
    return section;
  }

  private ffmpegSection(rerender: () => void): HTMLElement {
    const section = this.sectionShell('FFmpeg مخصص (5.2)');
    const yous = this.host.yous;
    if (!yous?.ffmpeg52Status) {
      section.append(el('p', 'hint',
        'اختيار FFmpeg مخصص متاح في نسخة Electron؛ نسخة المتصفح التجريبية لا تصل إلى ملفات النظام.'));
      return section;
    }
    if (!this.ffmpegStatus) {
      section.append(el('p', 'hint', 'جارٍ فحص حالة FFmpeg…'));
      void yous.ffmpeg52Status().then((status) => {
        this.ffmpegStatus = status;
        rerender();
      }).catch((err: unknown) => {
        this.host.status(err instanceof Error ? err.message : String(err), true);
      });
    } else {
      const st = this.ffmpegStatus;
      const sourceAr = {
        custom: 'مخصص اختاره المستخدم (أولوية أولى)',
        bundled: 'مضمّن مع التطبيق',
        path: 'من PATH النظام',
        missing: 'غير موجود',
      }[st.source];
      section.append(el('p', 'hint',
        `المصدر الفعّال: ${sourceAr}${st.version ? ` · ${st.version}` : ''}`
        + (st.customFileName ? ` · الملف المخصص: ${st.customFileName}` : '')
        + ` — ${st.messageAr}`));
    }
    const tools = el('div', 'lib-actions');
    tools.append(
      panelButton('اختيار ملف FFmpeg…',
        'يُفحص فعلياً (-version والقدرات وffprobe المجاور) قبل الحفظ', () => {
          void (async () => {
            try {
              const result = await yous.ffmpeg52Pick();
              this.ffmpegStatus = result.status;
              if (!result.canceled) {
                this.host.status('فُعّل FFmpeg المخصص بعد فحصه بنجاح');
              }
              rerender();
            } catch (err) {
              this.host.status(err instanceof Error ? err.message : String(err), true);
            }
          })();
        }),
      panelButton('مسح FFmpeg المخصص',
        'العودة إلى المضمّن ثم PATH', () => {
          void (async () => {
            try {
              this.ffmpegStatus = await yous.ffmpeg52Clear();
              this.host.status('مُسح FFmpeg المخصص');
              rerender();
            } catch (err) {
              this.host.status(err instanceof Error ? err.message : String(err), true);
            }
          })();
        }),
    );
    section.append(tools);
    return section;
  }

  private transcriptionSection(rerender: () => void): HTMLElement {
    const section = this.sectionShell('التفريغ الصوتي المحلي (5.2)');
    const yous = this.host.yous;
    if (!yous?.transcriptionStatus) {
      section.append(el('p', 'hint',
        'التفريغ المحلي يحتاج نسخة Electron ومحرك whisper-cli؛ غير متاح في نسخة المتصفح التجريبية.'));
      return section;
    }
    if (!this.transcription) {
      section.append(el('p', 'hint', 'جارٍ فحص محرك ونماذج التفريغ…'));
      void yous.transcriptionStatus().then((status) => {
        this.transcription = status;
        rerender();
      }).catch((err: unknown) => {
        this.host.status(err instanceof Error ? err.message : String(err), true);
      });
      return section;
    }
    const st = this.transcription;
    section.append(el('p', 'hint', st.engineAvailable
      ? `محرك التفريغ موجود (${st.engineSource}).`
      : `محرك التفريغ غير متاح لهذه المنصة في هذه الحزمة — ${st.engineMessageAr} `
        + 'يمكن إدارة النماذج الآن، وسيعمل زر التفريغ فور توفر محرك حقيقي.'));
    if (this.transcriptionProgress) {
      section.append(el('p', 'hint', this.transcriptionProgress));
    }
    for (const model of st.models) {
      const mb = (model.expectedSizeBytes / (1024 * 1024)).toFixed(1);
      const stateAr = {
        'not-installed': 'غير مثبّت',
        installed: 'مثبّت ومتحقق من بصمته',
        'size-mismatch': 'حجم غير مطابق',
        'hash-mismatch': 'بصمة غير مطابقة',
        unverified: 'غير متحقق',
      }[model.state];
      section.append(el('p', 'hint',
        `نموذج ${model.labelAr} — ${mb} م.ب · ${stateAr}`
        + (model.id === 'base' ? ' · موصى به للعربية' : '')));
      const tools = el('div', 'lib-actions');
      const busy = this.transcriptionBusy !== '';
      const download = panelButton(
        `تنزيل نموذج ${model.id}`,
        'تنزيل اختياري صريح من HuggingFace مع تحقق SHA-256 قبل القبول',
        () => {
          void (async () => {
            this.transcriptionBusy = `download-${model.id}`;
            rerender();
            try {
              this.transcription = await yous.transcriptionDownload(model.id);
              this.host.status(`نُزّل نموذج ${model.id} وتُحقق من بصمته`);
            } catch (err) {
              this.host.status(err instanceof Error ? err.message : String(err), true);
              this.transcription = await yous.transcriptionStatus().catch(() => this.transcription);
            } finally {
              this.transcriptionBusy = '';
              this.transcriptionProgress = '';
              rerender();
            }
          })();
        });
      download.disabled = busy || model.state === 'installed';
      const cancel = panelButton('إلغاء التنزيل', 'إيقاف تنزيل النموذج الجاري', () => {
        void yous.transcriptionDownloadCancel();
      });
      cancel.disabled = this.transcriptionBusy !== `download-${model.id}`;
      const importBtn = panelButton(`استيراد نموذج ${model.id}…`,
        'اختيار ملف ggml محلي مع نفس تحقق الحجم والبصمة', () => {
          void (async () => {
            try {
              const result = await yous.transcriptionImport(model.id);
              this.transcription = result.status;
              if (!result.canceled) this.host.status(`استُورد نموذج ${model.id} وتُحقق منه`);
              rerender();
            } catch (err) {
              this.host.status(err instanceof Error ? err.message : String(err), true);
            }
          })();
        });
      importBtn.disabled = busy;
      const del = panelButton(`حذف نموذج ${model.id}`, 'حذف ملف النموذج من الجهاز', () => {
        void (async () => {
          try {
            this.transcription = await yous.transcriptionDelete(model.id);
            this.host.status(`حُذف نموذج ${model.id}`);
            rerender();
          } catch (err) {
            this.host.status(err instanceof Error ? err.message : String(err), true);
          }
        })();
      });
      del.disabled = busy || model.state === 'not-installed';
      tools.append(download, cancel, importBtn, del);
      section.append(tools);
    }

    // Run controls: real only when engine + model exist.
    const media = this.host.state().project.mediaPool
      .filter((a) => (a.kind === 'audio' || a.kind === 'video') && a.state === 'online');
    if (!this.selectedAssetId && media[0]) this.selectedAssetId = media[0].id;
    const modelReady = st.models.some(
      (m) => m.id === this.selectedModel && m.state === 'installed');
    section.append(
      selectInput('وسيط التفريغ', this.selectedAssetId,
        media.length
          ? media.map((a) => [a.id, a.name] as [string, string])
          : [['', 'لا وسائط صوت/فيديو في المكتبة']],
        (v) => { this.selectedAssetId = v; rerender(); }),
      selectInput('نموذج التفريغ', this.selectedModel, [
        ['base', 'base — موصى به للعربية'], ['tiny', 'tiny — أسرع وأخف'],
      ], (v) => { this.selectedModel = v as TranscriptionModelId; rerender(); }),
      selectInput('لغة التفريغ', this.selectedLanguage,
        TRANSCRIPTION_LANGUAGES.map((code) => [
          code, code === 'ar' ? 'العربية (ar)' : code === 'auto' ? 'كشف تلقائي' : code,
        ] as [string, string]),
        (v) => { this.selectedLanguage = v; }),
    );
    const runTools = el('div', 'lib-actions');
    const runBtn = panelButton('تفريغ إلى ترجمة',
      'تفريغ محلي حقيقي وإضافة النتيجة إلى مسار الترجمة', () => {
        void (async () => {
          const clip = this.selectedClip();
          const offsetMs = clip
            ? Math.round(clip.startFrame * 1000 / this.fps())
            : Math.round(this.host.state().session.playheadFrame * 1000 / this.fps());
          this.transcriptionBusy = 'run';
          rerender();
          try {
            const result = await yous.transcriptionRun({
              assetId: this.selectedAssetId,
              modelId: this.selectedModel,
              language: this.selectedLanguage,
              offsetMs,
            });
            const existing = this.seq().captions.cues;
            const merged = [...existing, ...result.cues]
              .sort((a, b) => a.startMs - b.startMs);
            this.host.run('إضافة تفريغ صوتي إلى الترجمة', (s) =>
              setCaptionCues(s, merged));
            this.host.status(`اكتمل التفريغ: ${result.cues.length} سطر ترجمة`);
          } catch (err) {
            this.host.status(err instanceof Error ? err.message : String(err), true);
          } finally {
            this.transcriptionBusy = '';
            this.transcriptionProgress = '';
            rerender();
          }
        })();
      });
    const runReason = !st.engineAvailable
      ? 'معطّل: محرك whisper-cli غير متاح لهذه المنصة في هذه الحزمة'
      : !modelReady
        ? 'معطّل: نزّل النموذج المختار أو استورده أولاً'
        : !this.selectedAssetId
          ? 'معطّل: استورد وسيط صوت/فيديو أولاً'
          : '';
    runBtn.disabled = runReason !== '' || this.transcriptionBusy !== '';
    if (runReason) runBtn.title = runReason;
    const cancelRun = panelButton('إلغاء التفريغ', 'إيقاف التفريغ الجاري', () => {
      void yous.transcriptionCancel();
    });
    cancelRun.disabled = this.transcriptionBusy !== 'run';
    runTools.append(runBtn, cancelRun);
    section.append(runTools);
    if (runReason) section.append(el('p', 'hint', runReason));
    return section;
  }

  // ------------------------------------------------------------ golden helpers
  vectorPreviewDataUrl(): string {
    return vector52Raster({
      kind: 'vector', box: { width: 320, height: 320 },
      vectorShape: defaultVectorShape52(),
    } as never, 1).toDataURL();
  }
}
