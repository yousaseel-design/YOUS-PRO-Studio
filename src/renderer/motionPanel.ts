/**
 * Phase-5 motion workspace: general keyframes (strip + value/speed curve
 * editor + easing handles), sequence camera, ZNCC motion tracking with
 * element binding, and stabilization. Every edit is a core command.
 */
import {
  clipDurationFrames, clipEndFrame, clone, newId,
  type AnimatableProp, type Clip, type ClipKeyframes, type Keyframe,
  type KeyframeTrack, type TrackingAnalysis,
} from '../core/model.js';
import {
  copyKeyframes, evaluatePositionTrack, evaluateTrack, moveKeyframe,
  pasteKeyframesAt, removeKeyframe, upsertKeyframe, velocityAt,
} from '../core/keyframes.js';
import { smoothTrack } from '../core/motion.js';
import { evaluateClipAnimated, staticPropValue, trackingPointAt } from '../core/animated.js';
import {
  addStabilizationAnalysis, addTrackingAnalysis, removeStabilizationAnalysis,
  removeTrackingAnalysis, setCamera, setClipKeyframes, setClipStabilization,
  setClipTrackingLink,
} from '../core/timeline.js';
import {
  checkInput, el, numInput, panelButton, selectInput, type PanelHost,
} from './panelContext.js';

const PROP_LABELS: Record<AnimatableProp, string> = {
  position: 'الموضع', scale: 'المقياس', scaleX: 'إطالة أفقية', scaleY: 'إطالة عمودية', rotation: 'الدوران', opacity: 'الشفافية',
  anchorX: 'ارتكاز X', anchorY: 'ارتكاز Y', fontSize: 'حجم الخط',
  shapeWidth: 'عرض الشكل', shapeHeight: 'ارتفاع الشكل', fillColor: 'لون التعبئة',
  exposure: 'التعريض', brightness: 'السطوع', contrast: 'التباين',
  saturation: 'التشبع', audioGainDb: 'كسب الصوت', audioPan: 'توازن الصوت',
  maskX: 'قناع X', maskY: 'قناع Y', maskW: 'عرض القناع', maskH: 'ارتفاع القناع',
  maskFeather: 'نعومة القناع',
  depth: 'عمق البارالاكس', fxBlur: 'تمويه المؤثر', fxSharpen: 'حدة المؤثر',
  fxGlow: 'توهج المؤثر', fxGrain: 'حبيبات المؤثر', fxChromatic: 'انحراف لوني',
  fxPixelate: 'بكسلة المؤثر',
};

function propsForClip(clip: Clip): AnimatableProp[] {
  const base: AnimatableProp[] = [
    'position', 'scale', 'rotation', 'opacity', 'anchorX', 'anchorY',
    'exposure', 'brightness', 'contrast', 'saturation', 'audioGainDb', 'audioPan', 'depth',
    'fxBlur', 'fxSharpen', 'fxGlow', 'fxGrain', 'fxChromatic', 'fxPixelate',
  ];
  if (clip.kind === 'text') base.push('fontSize', 'fillColor');
  if (clip.kind === 'shape') base.push('shapeWidth', 'shapeHeight');
  if (clip.kind === 'background') base.push('fillColor');
  return base;
}

export class MotionPanel {
  private prop: AnimatableProp = 'position';
  private curveMode: 'value' | 'speed' = 'value';
  private clipboard: { prop: AnimatableProp; keyframes: KeyframeTrack } | null = null;
  private trackBox: { x: number; y: number; w: number; h: number } | null = null;
  private direction: 'forward' | 'backward' = 'forward';
  private smoothing = 5;
  private useScale = true;
  private stabStrength = 1;
  private stabSmoothing = 15;
  private stabCropZoom = 1.08;
  private jobId: string | null = null;
  private progressEl: HTMLProgressElement | null = null;
  private progressLabel: HTMLElement | null = null;

  constructor(private root: HTMLElement, private host: PanelHost) {
    host.yous?.onMotionUpdate((info) => {
      if (info.jobId !== this.jobId) return;
      if (this.progressEl) this.progressEl.value = info.progress;
      if (this.progressLabel) {
        this.progressLabel.textContent =
          `${info.stage} · ${Math.round(info.progress * 100)}%`;
      }
    });
  }

  // ---------------------------------------------------------- keyframe helpers
  private localFrame(clip: Clip): number {
    return Math.min(clipDurationFrames(clip) - 1,
      Math.max(0, this.host.playhead() - clip.startFrame));
  }

  private valueAt(clip: Clip, prop: AnimatableProp, local: number): number | number[] {
    const track = clip.keyframes?.[prop];
    const fallback = staticPropValue(clip, prop);
    if (!track || track.length === 0) return fallback;
    if (prop === 'position') {
      return evaluatePositionTrack(track, local, fallback as [number, number]);
    }
    return evaluateTrack(track, local, fallback as never,
      { angular: prop === 'rotation' });
  }

  private setTrack(clip: Clip, prop: AnimatableProp, track: KeyframeTrack | null,
    label: string, coalesce?: string): boolean {
    const keyframes: ClipKeyframes = { ...(clip.keyframes ?? {}) };
    if (track === null || track.length === 0) delete keyframes[prop];
    else keyframes[prop] = track;
    return this.host.run(label,
      (s) => setClipKeyframes(s, clip.id, keyframes), coalesce);
  }

  private toggleKeyframe(clip: Clip, prop: AnimatableProp): void {
    const local = this.localFrame(clip);
    const track = clip.keyframes?.[prop] ?? [];
    if (track.some((kf) => kf.frame === local)) {
      this.setTrack(clip, prop, removeKeyframe(track, local),
        `حذف كي فريم ${PROP_LABELS[prop]}`);
    } else {
      const value = this.valueAt(clip, prop, local);
      this.setTrack(clip, prop,
        upsertKeyframe(track, { frame: local, value: clone(value), easing: 'bezier' }),
        `إضافة كي فريم ${PROP_LABELS[prop]}`);
    }
  }

  private gotoKeyframe(clip: Clip, prop: AnimatableProp, dir: 1 | -1): void {
    const local = this.localFrame(clip);
    const frames = (clip.keyframes?.[prop] ?? []).map((kf) => kf.frame);
    const target = dir > 0
      ? frames.find((f) => f > local)
      : [...frames].reverse().find((f) => f < local);
    if (target === undefined) {
      this.host.status(dir > 0 ? 'لا كي فريم تالٍ' : 'لا كي فريم سابق', true);
      return;
    }
    this.host.setPlayhead(clip.startFrame + target);
    this.host.refresh();
  }

  // ---------------------------------------------------------- render
  render(): void {
    const root = this.root;
    if (root.contains(document.activeElement)
      && document.activeElement?.tagName === 'INPUT'
      && (document.activeElement as HTMLInputElement).type === 'number') return;
    root.replaceChildren();
    const seq = this.host.getSequence();
    const found = this.host.getClip();
    root.append(this.cameraSection());
    if (!found) {
      root.append(el('div', 'empty-note',
        'حدّد مقطعاً لتحرير كي فريماته أو تتبعه أو تثبيته. الكاميرا أعلاه تعمل على التسلسل كله.'));
      root.append(this.analysesSection(null));
      return;
    }
    const { clip } = found;
    if (!propsForClip(clip).includes(this.prop)) this.prop = 'position';
    root.append(this.keyframeSection(clip));
    root.append(this.trackingSection(clip));
    root.append(this.stabilizationSection(clip));
    root.append(this.analysesSection(clip));
    void seq;
  }

  private section(title: string): HTMLElement {
    const wrap = el('div', 'motion-section');
    wrap.append(el('h3', undefined, title));
    return wrap;
  }

  private keyframeSection(clip: Clip): HTMLElement {
    const wrap = this.section(`كي فريمات «${clip.name}»`);
    const local = this.localFrame(clip);
    const track = clip.keyframes?.[this.prop] ?? [];
    const atKf = track.find((kf) => kf.frame === local);
    const controls = el('div', 'panel-actions');
    controls.append(
      selectInput('الخاصية', this.prop,
        propsForClip(clip).map((p): [string, string] => [p, PROP_LABELS[p]]),
        (v) => { this.prop = v as AnimatableProp; this.render(); }),
      panelButton('◂ السابق', 'الانتقال للكي فريم السابق',
        () => this.gotoKeyframe(clip, this.prop, -1)),
      panelButton(atKf ? '◆ حذف عند المؤشر' : '◇ إضافة عند المؤشر',
        'إضافة/حذف كي فريم للخاصية عند المؤشر',
        () => this.toggleKeyframe(clip, this.prop)),
      panelButton('التالي ▸', 'الانتقال للكي فريم التالي',
        () => this.gotoKeyframe(clip, this.prop, 1)),
      panelButton('نسخ', 'نسخ كي فريمات الخاصية', () => {
        this.clipboard = { prop: this.prop, keyframes: copyKeyframes(track) };
        this.host.status(`نُسخ ${track.length} كي فريم`);
      }),
      panelButton('لصق عند المؤشر', 'لصق الكي فريمات المنسوخة بدءاً من المؤشر', () => {
        if (!this.clipboard || this.clipboard.keyframes.length === 0) {
          this.host.status('لا كي فريمات منسوخة', true);
          return;
        }
        if (this.clipboard.prop !== this.prop) {
          this.host.status('المنسوخ لخاصية مختلفة الشكل', true);
          return;
        }
        this.setTrack(clip, this.prop,
          pasteKeyframesAt(track, this.clipboard.keyframes, local),
          'لصق كي فريمات');
      }),
      panelButton('مسح الخاصية', 'حذف كل كي فريمات الخاصية',
        () => this.setTrack(clip, this.prop, null, 'مسح كي فريمات الخاصية')),
    );
    wrap.append(controls);
    wrap.append(el('div', 'hint',
      `${track.length} كي فريم · المؤشر المحلي ${local} من ${clipDurationFrames(clip)} · ` +
      'اسحب الألماسات في الشريط زمنياً، والنقاط في المنحنى قيمةً وزمناً.'));
    wrap.append(this.stripCanvas(clip));
    const curveControls = el('div', 'panel-actions');
    curveControls.append(
      selectInput('المنحنى', this.curveMode,
        [['value', 'القيمة'], ['speed', 'السرعة']],
        (v) => { this.curveMode = v as 'value' | 'speed'; this.render(); }),
    );
    if (atKf) {
      curveControls.append(
        selectInput('تخفيف الكي فريم الحالي', atKf.easing,
          [['linear', 'خطي'], ['hold', 'ثبات Hold'], ['bezier', 'بيزييه']],
          (v) => {
            const next = upsertKeyframe(track, {
              ...clone(atKf), easing: v as Keyframe['easing'],
              ...(v === 'bezier' && !atKf.bezier
                ? { bezier: [0.42, 0, 0.58, 1] as [number, number, number, number] }
                : {}),
            });
            this.setTrack(clip, this.prop, next, 'تخفيف الكي فريم');
          }),
      );
    }
    wrap.append(curveControls);
    wrap.append(this.curveCanvas(clip));
    if (atKf?.easing === 'bezier') wrap.append(this.easingCanvas(clip, atKf));
    if (this.prop === 'position' && atKf) {
      const spatial = atKf.spatial ?? { in: [0, 0] as [number, number], out: [0, 0] as [number, number] };
      const grid = el('div', 'field-grid');
      const setSpatial = (patch: Partial<typeof spatial>) => {
        this.setTrack(clip, 'position', upsertKeyframe(track, {
          ...clone(atKf), spatial: { ...clone(spatial), ...patch },
        }), 'مقابض المسار المكاني', `spatial:${clip.id}:${local}`);
      };
      grid.append(
        numInput('مقبض خروج X', spatial.out[0], '5',
          (v) => setSpatial({ out: [v, spatial.out[1]] })),
        numInput('مقبض خروج Y', spatial.out[1], '5',
          (v) => setSpatial({ out: [spatial.out[0], v] })),
        numInput('مقبض دخول X', spatial.in[0], '5',
          (v) => setSpatial({ in: [v, spatial.in[1]] })),
        numInput('مقبض دخول Y', spatial.in[1], '5',
          (v) => setSpatial({ in: [spatial.in[0], v] })),
      );
      wrap.append(el('div', 'hint', 'مقابض المسار المكاني Bézier للموضع (بكسل نسبي):'), grid);
    }
    return wrap;
  }

  private stripCanvas(clip: Clip): HTMLCanvasElement {
    const canvas = el('canvas', 'kf-strip');
    canvas.width = 900; canvas.height = 54;
    canvas.title = 'شريط الكي فريم: اسحب ألماسة لتحريكها زمنياً، انقر لنقل المؤشر';
    const duration = Math.max(1, clipDurationFrames(clip));
    const draw = () => {
      const ctx = canvas.getContext('2d')!;
      const { width: w, height: h } = canvas;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#1b1f27'; ctx.fillRect(0, 0, w, h);
      const xFor = (f: number) => 12 + (f / duration) * (w - 24);
      ctx.strokeStyle = '#3a4152';
      ctx.beginPath(); ctx.moveTo(12, h / 2); ctx.lineTo(w - 12, h / 2); ctx.stroke();
      for (const prop of propsForClip(clip)) {
        const isCurrent = prop === this.prop;
        for (const kf of clip.keyframes?.[prop] ?? []) {
          const x = xFor(kf.frame);
          ctx.fillStyle = isCurrent ? '#ffd34d' : '#5b7db1';
          ctx.beginPath();
          ctx.moveTo(x, h / 2 - 8); ctx.lineTo(x + 7, h / 2);
          ctx.lineTo(x, h / 2 + 8); ctx.lineTo(x - 7, h / 2);
          ctx.closePath(); ctx.fill();
        }
      }
      const px = xFor(this.localFrame(clip));
      ctx.strokeStyle = '#ff5c5c';
      ctx.beginPath(); ctx.moveTo(px, 2); ctx.lineTo(px, h - 2); ctx.stroke();
    };
    draw();
    let dragging: number | null = null;
    const frameAt = (ev: PointerEvent): number => {
      const rect = canvas.getBoundingClientRect();
      const ratio = (ev.clientX - rect.left) / rect.width;
      return Math.round(((ratio * canvas.width - 12) / (canvas.width - 24)) * duration);
    };
    canvas.addEventListener('pointerdown', (ev) => {
      const frame = frameAt(ev);
      const track = clip.keyframes?.[this.prop] ?? [];
      const near = track.find((kf) => Math.abs(kf.frame - frame) <= Math.max(1, duration * 0.01));
      if (near) {
        dragging = near.frame;
        canvas.setPointerCapture(ev.pointerId);
      } else {
        this.host.setPlayhead(clip.startFrame + Math.min(duration - 1, Math.max(0, frame)));
        this.host.refresh();
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (dragging === null) return;
      const frame = Math.min(duration - 1, Math.max(0, frameAt(ev)));
      if (frame === dragging) return;
      const track = clip.keyframes?.[this.prop] ?? [];
      if (track.some((kf) => kf.frame === frame)) return;
      if (this.setTrack(clip, this.prop, moveKeyframe(track, dragging, frame),
        'تحريك كي فريم', `kfmove:${clip.id}:${this.prop}`)) {
        dragging = frame;
        const fresh = this.host.getClip()?.clip;
        if (fresh) Object.assign(clip, fresh);
        draw();
      }
    });
    canvas.addEventListener('pointerup', () => { dragging = null; this.host.refresh(); });
    return canvas;
  }

  private curveCanvas(clip: Clip): HTMLCanvasElement {
    const canvas = el('canvas', 'kf-curve');
    canvas.width = 900; canvas.height = 180;
    canvas.title = 'محرر المنحنيات: اسحب نقطة لتغيير قيمتها وزمنها';
    const duration = Math.max(1, clipDurationFrames(clip));
    const prop = this.prop;
    const components = prop === 'position' ? [0, 1] : prop === 'fillColor' ? [0, 1, 2] : [null];
    const valueOf = (frame: number, comp: number | null): number => {
      if (this.curveMode === 'speed') {
        const track = clip.keyframes?.[prop] ?? [];
        const v = velocityAt(track, frame, {
          fallback: staticPropValue(clip, prop), angular: prop === 'rotation',
        });
        return comp === null ? (v as number) : ((v as number[])[comp] ?? 0);
      }
      const v = this.valueAt(clip, prop, frame);
      return comp === null ? (v as number) : ((v as number[])[comp] ?? 0);
    };
    let min = Infinity, max = -Infinity;
    for (let f = 0; f <= duration; f += Math.max(1, Math.floor(duration / 120))) {
      for (const comp of components) {
        const v = valueOf(f, comp);
        min = Math.min(min, v); max = Math.max(max, v);
      }
    }
    if (!Number.isFinite(min)) { min = 0; max = 1; }
    if (max - min < 1e-6) { max += 0.5; min -= 0.5; }
    const pad = (max - min) * 0.15;
    min -= pad; max += pad;
    const xFor = (f: number) => 36 + (f / duration) * (canvas.width - 48);
    const yFor = (v: number) =>
      canvas.height - 18 - ((v - min) / (max - min)) * (canvas.height - 36);
    const draw = () => {
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#151922'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = '#2c3342';
      ctx.beginPath();
      ctx.moveTo(36, yFor(0)); ctx.lineTo(canvas.width - 12, yFor(0)); ctx.stroke();
      ctx.fillStyle = '#8b93a5'; ctx.font = '11px sans-serif';
      ctx.fillText(max.toFixed(2), 2, 14);
      ctx.fillText(min.toFixed(2), 2, canvas.height - 4);
      const colors = ['#ffd34d', '#4fc3f7', '#ff8a80'];
      components.forEach((comp, ci) => {
        ctx.strokeStyle = colors[ci]!;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let f = 0; f <= duration; f++) {
          const x = xFor(f), y = yFor(valueOf(f, comp));
          if (f === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.lineWidth = 1;
        for (const kf of clip.keyframes?.[prop] ?? []) {
          const v = comp === null ? (kf.value as number) : ((kf.value as number[])[comp] ?? 0);
          ctx.fillStyle = colors[ci]!;
          ctx.beginPath();
          ctx.arc(xFor(kf.frame), yFor(this.curveMode === 'speed' ? valueOf(kf.frame, comp) : v),
            5, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      const px = xFor(this.localFrame(clip));
      ctx.strokeStyle = '#ff5c5c';
      ctx.beginPath(); ctx.moveTo(px, 2); ctx.lineTo(px, canvas.height - 2); ctx.stroke();
    };
    draw();
    let drag: { frame: number; comp: number | null } | null = null;
    canvas.addEventListener('pointerdown', (ev) => {
      if (this.curveMode === 'speed') {
        this.host.status('منحنى السرعة للعرض؛ حرّر القيمة أو التخفيف لتغييره');
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
      const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
      let best: { frame: number; comp: number | null; dist: number } | null = null;
      for (const kf of clip.keyframes?.[prop] ?? []) {
        for (const comp of components) {
          const v = comp === null ? (kf.value as number) : ((kf.value as number[])[comp] ?? 0);
          const dist = Math.hypot(xFor(kf.frame) - mx, yFor(v) - my);
          if (!best || dist < best.dist) best = { frame: kf.frame, comp, dist };
        }
      }
      if (best && best.dist < 18) {
        drag = { frame: best.frame, comp: best.comp };
        canvas.setPointerCapture(ev.pointerId);
      }
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const rect = canvas.getBoundingClientRect();
      const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
      const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
      const frame = Math.min(duration - 1, Math.max(0,
        Math.round(((mx - 36) / (canvas.width - 48)) * duration)));
      const value = min + ((canvas.height - 18 - my) / (canvas.height - 36)) * (max - min);
      const track = clip.keyframes?.[prop] ?? [];
      const kf = track.find((k) => k.frame === drag!.frame);
      if (!kf) return;
      if (frame !== drag.frame && track.some((k) => k.frame === frame)) return;
      let nextValue: number | number[];
      if (drag.comp === null) nextValue = value;
      else {
        nextValue = [...(kf.value as number[])];
        nextValue[drag.comp] = prop === 'fillColor'
          ? Math.min(255, Math.max(0, value)) : value;
      }
      let next = removeKeyframe(track, drag.frame);
      next = upsertKeyframe(next, { ...clone(kf), frame, value: nextValue });
      if (this.setTrack(clip, prop, next, 'تحرير منحنى القيمة',
        `kfcurve:${clip.id}:${prop}`)) {
        drag.frame = frame;
        const fresh = this.host.getClip()?.clip;
        if (fresh) Object.assign(clip, fresh);
        draw();
      }
    });
    canvas.addEventListener('pointerup', () => { drag = null; this.host.refresh(); });
    return canvas;
  }

  private easingCanvas(clip: Clip, kf: Keyframe): HTMLElement {
    const wrap = el('div', 'easing-wrap');
    wrap.append(el('div', 'hint', 'مقابض تخفيف Bézier (اسحب النقطتين):'));
    const canvas = el('canvas', 'kf-easing');
    canvas.width = 220; canvas.height = 150;
    const handles = kf.bezier ?? [0.42, 0, 0.58, 1];
    const draw = (h: readonly number[]) => {
      const ctx = canvas.getContext('2d')!;
      const { width: w, height: ht } = canvas;
      const xFor = (u: number) => 16 + u * (w - 32);
      const yFor = (v: number) => ht - 16 - ((v + 0.4) / 1.8) * (ht - 32);
      ctx.clearRect(0, 0, w, ht);
      ctx.fillStyle = '#151922'; ctx.fillRect(0, 0, w, ht);
      ctx.strokeStyle = '#2c3342';
      ctx.strokeRect(xFor(0), yFor(1), xFor(1) - xFor(0), yFor(0) - yFor(1));
      ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xFor(0), yFor(0));
      ctx.bezierCurveTo(xFor(h[0]!), yFor(h[1]!), xFor(h[2]!), yFor(h[3]!), xFor(1), yFor(1));
      ctx.stroke(); ctx.lineWidth = 1;
      ctx.strokeStyle = '#5b7db1';
      ctx.beginPath();
      ctx.moveTo(xFor(0), yFor(0)); ctx.lineTo(xFor(h[0]!), yFor(h[1]!));
      ctx.moveTo(xFor(1), yFor(1)); ctx.lineTo(xFor(h[2]!), yFor(h[3]!));
      ctx.stroke();
      ctx.fillStyle = '#4fc3f7';
      for (const [hx, hy] of [[h[0]!, h[1]!], [h[2]!, h[3]!]] as [number, number][]) {
        ctx.beginPath(); ctx.arc(xFor(hx), yFor(hy), 6, 0, Math.PI * 2); ctx.fill();
      }
    };
    draw(handles);
    let dragIndex: 0 | 1 | null = null;
    const pos = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
        y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
      };
    };
    canvas.addEventListener('pointerdown', (ev) => {
      const p = pos(ev);
      const xFor = (u: number) => 16 + u * (canvas.width - 32);
      const yFor = (v: number) => canvas.height - 16 - ((v + 0.4) / 1.8) * (canvas.height - 32);
      const d0 = Math.hypot(xFor(handles[0]!) - p.x, yFor(handles[1]!) - p.y);
      const d1 = Math.hypot(xFor(handles[2]!) - p.x, yFor(handles[3]!) - p.y);
      dragIndex = d0 <= d1 ? 0 : 1;
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (dragIndex === null) return;
      const p = pos(ev);
      const u = Math.min(1, Math.max(0, (p.x - 16) / (canvas.width - 32)));
      const v = ((canvas.height - 16 - p.y) / (canvas.height - 32)) * 1.8 - 0.4;
      const next: [number, number, number, number] = [...handles] as never;
      next[dragIndex * 2] = u;
      next[dragIndex * 2 + 1] = Math.min(2, Math.max(-1, v));
      const track = clip.keyframes?.[this.prop] ?? [];
      if (this.setTrack(clip, this.prop,
        upsertKeyframe(track, { ...clone(kf), bezier: next }),
        'مقابض التخفيف', `kfease:${clip.id}:${this.prop}`)) {
        handles.splice(0, 4, ...next);
        draw(handles);
      }
    });
    canvas.addEventListener('pointerup', () => { dragIndex = null; this.host.refresh(); });
    wrap.append(canvas);
    return wrap;
  }

  // ---------------------------------------------------------- camera
  private cameraSection(): HTMLElement {
    const seq = this.host.getSequence();
    const cam = seq.camera;
    const frame = this.host.playhead();
    const wrap = this.section('كاميرا التسلسل');
    const apply = (patch: Partial<typeof cam>, label: string, coalesce?: string) =>
      this.host.run(label, (s) => setCamera(s, { ...clone(cam), ...patch }), coalesce);
    const grid = el('div', 'field-grid');
    grid.append(
      numInput('كاميرا X', cam.x, '5', (v) => apply({ x: v }, 'موضع الكاميرا', 'cam:x')),
      numInput('كاميرا Y', cam.y, '5', (v) => apply({ y: v }, 'موضع الكاميرا', 'cam:y')),
      numInput('مقياس الكاميرا', cam.scale, '0.05',
        (v) => apply({ scale: v }, 'مقياس الكاميرا', 'cam:scale')),
      numInput('دوران الكاميرا °', cam.rotation, '1',
        (v) => apply({ rotation: v }, 'دوران الكاميرا', 'cam:rot')),
    );
    wrap.append(grid);
    const row = el('div', 'panel-actions');
    const diamond = (label: string, prop: 'position' | 'scale' | 'rotation',
      value: number | number[]) => {
      const track = cam.keyframes[prop] ?? [];
      const has = track.some((kf) => kf.frame === frame);
      return panelButton(`${has ? '◆' : '◇'} ${label} (${track.length})`,
        `إضافة/حذف كي فريم ${label} للكاميرا عند المؤشر`, () => {
          const next = has
            ? removeKeyframe(track, frame)
            : upsertKeyframe(track, { frame, value: clone(value), easing: 'bezier' });
          const keyframes = { ...cam.keyframes };
          if (next.length > 0) keyframes[prop] = next;
          else delete keyframes[prop];
          apply({ keyframes }, `كي فريم كاميرا ${label}`);
        });
    };
    row.append(
      diamond('موضع', 'position', [cam.x, cam.y]),
      diamond('مقياس', 'scale', cam.scale),
      diamond('دوران', 'rotation', cam.rotation),
      panelButton('تصفير الكاميرا', 'إعادة الكاميرا للوضع المحايد وحذف كي فريماتها',
        () => apply({ x: 0, y: 0, scale: 1, rotation: 0, keyframes: {} }, 'تصفير الكاميرا')),
    );
    wrap.append(row, el('div', 'hint',
      'تُطبق الكاميرا على المشهد كله في المعاينة والتصدير (عدا حرق الكابشن).'));
    return wrap;
  }

  // ---------------------------------------------------------- tracking
  private containRect(clip: Clip): { x: number; y: number; w: number; h: number } | null {
    const asset = this.host.assetOfClip(clip);
    const seq = this.host.getSequence();
    const srcW = asset?.probe.width ?? 0;
    const srcH = asset?.probe.height ?? 0;
    if (!asset || srcW < 1 || srcH < 1) return null;
    const fit = Math.min(seq.width / srcW, seq.height / srcH);
    const w = srcW * fit * clip.transform.scale;
    const h = srcH * fit * clip.transform.scale;
    return {
      x: seq.width / 2 + clip.transform.x - w / 2,
      y: seq.height / 2 + clip.transform.y - h / 2,
      w, h,
    };
  }

  private progressRow(): HTMLElement {
    const row = el('div', 'panel-actions');
    this.progressEl = el('progress');
    this.progressEl.max = 1;
    this.progressEl.value = 0;
    this.progressLabel = el('span', 'muted', this.jobId ? 'جارٍ التحليل…' : '');
    row.append(this.progressEl, this.progressLabel);
    if (this.jobId) {
      row.append(panelButton('إلغاء التحليل', 'إيقاف تحليل الحركة الجاري', () => {
        if (this.jobId) void this.host.yous?.cancelMotion(this.jobId);
      }));
    }
    return row;
  }

  private trackingSection(clip: Clip): HTMLElement {
    const wrap = this.section('تتبع الحركة');
    const asset = this.host.assetOfClip(clip);
    if (clip.kind !== 'media' || asset?.kind !== 'video') {
      wrap.append(el('div', 'hint',
        'حدّد مقطع فيديو، ضع المؤشر على إطار البداية، ارسم صندوق الهدف على المعاينة، ثم شغّل التتبع. بعدها اربط نصاً/شكلاً/مقطعاً بالنتيجة من قائمة التحليلات.'));
      return wrap;
    }
    const controls = el('div', 'panel-actions');
    controls.append(
      panelButton(this.trackBox ? 'إعادة رسم صندوق الهدف' : 'رسم صندوق الهدف على المعاينة',
        'اسحب على المعاينة لتحديد منطقة الهدف عند المؤشر الحالي', () => {
          this.host.startBoxPick((box) => {
            this.trackBox = box;
            this.host.status('حُدد صندوق الهدف — شغّل التتبع الآن');
            this.render();
          });
        }),
      selectInput('الاتجاه', this.direction,
        [['forward', 'أمامي من المؤشر'], ['backward', 'خلفي إلى بداية المقطع']],
        (v) => { this.direction = v as 'forward' | 'backward'; }),
      numInput('تنعيم المسار (إطارات)', this.smoothing, '2',
        (v) => { this.smoothing = Math.max(1, Math.round(v)); }),
      panelButton('▶ تشغيل التتبع', 'تتبع ZNCC متعدد المقاييس عبر إطارات متسلسلة',
        () => void this.runTracking(clip)),
    );
    wrap.append(controls);
    if (this.trackBox) {
      wrap.append(el('div', 'hint',
        `الصندوق: x=${Math.round(this.trackBox.x * 100)}% y=${Math.round(this.trackBox.y * 100)}% ` +
        `${Math.round(this.trackBox.w * 100)}%×${Math.round(this.trackBox.h * 100)}% من إطار التسلسل`));
    }
    wrap.append(this.progressRow());
    return wrap;
  }

  private async runTracking(clip: Clip): Promise<void> {
    const yous = this.host.yous;
    if (!yous) { this.host.status('التتبع يحتاج تطبيق Electron', true); return; }
    if (!this.trackBox) {
      this.host.status('ارسم صندوق الهدف على المعاينة أولاً', true);
      return;
    }
    const asset = this.host.assetOfClip(clip);
    const rect = this.containRect(clip);
    const seq = this.host.getSequence();
    if (!asset || !rect) { this.host.status('أبعاد الفيديو غير معروفة', true); return; }
    // Sequence-normalized box -> source-normalized box.
    const boxPx = {
      x: this.trackBox.x * seq.width, y: this.trackBox.y * seq.height,
      w: this.trackBox.w * seq.width, h: this.trackBox.h * seq.height,
    };
    const box = {
      x: (boxPx.x - rect.x) / rect.w, y: (boxPx.y - rect.y) / rect.h,
      w: boxPx.w / rect.w, h: boxPx.h / rect.h,
    };
    if (box.x < 0 || box.y < 0 || box.x + box.w > 1 || box.y + box.h > 1
      || box.w < 0.005 || box.h < 0.005) {
      this.host.status('صندوق الهدف خارج منطقة الفيديو المعروضة', true);
      return;
    }
    const playhead = this.host.playhead();
    const segmentStart = this.direction === 'forward'
      ? Math.min(Math.max(playhead, clip.startFrame), clipEndFrame(clip) - 1)
      : clip.startFrame;
    const segmentEnd = this.direction === 'forward'
      ? clipEndFrame(clip)
      : Math.min(Math.max(playhead + 1, clip.startFrame + 1), clipEndFrame(clip));
    const frames = segmentEnd - segmentStart;
    if (frames < 2) { this.host.status('نطاق التتبع أقصر من إطارين', true); return; }
    const fps = this.host.fps();
    const startSec = (clip.sourceIn
      + (segmentStart - clip.startFrame) * clip.speed) / fps;
    const jobId = newId();
    this.jobId = jobId;
    this.render();
    try {
      const result = await yous.trackMotion({
        jobId, assetId: asset.id, startSec,
        durationSec: frames / fps, fps: seq.fps,
        direction: this.direction, box,
        smoothingWindow: this.smoothing,
      });
      const analysis: TrackingAnalysis = {
        id: newId(),
        name: `تتبع ${clip.name}`,
        sourceClipId: clip.id,
        box: boxPx,
        points: result.points.map((point) => ({
          frame: segmentStart + point.frameOffset,
          x: rect.x + point.x * rect.w,
          y: rect.y + point.y * rect.h,
          scale: point.scale, rotation: point.rotation ?? 0,
          confidence: point.confidence, lost: point.lost,
        })),
        createdAt: new Date().toISOString(),
      };
      this.host.run('حفظ تحليل التتبع', (s) => addTrackingAnalysis(s, analysis));
      const lost = analysis.points.filter((p) => p.lost).length;
      this.host.status(
        `اكتمل التتبع: ${result.framesAnalyzed} إطار عند ${result.analysisWidth}×${result.analysisHeight} ` +
        `في ${(result.elapsedMs / 1000).toFixed(1)}ث · فقدان ${lost} إطار (معلّم ومستوفى)`);
    } catch (e) {
      this.host.status(`فشل التتبع: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      this.jobId = null;
      this.render();
    }
  }

  // ---------------------------------------------------------- stabilization
  private stabilizationSection(clip: Clip): HTMLElement {
    const wrap = this.section('تثبيت الاهتزاز');
    const asset = this.host.assetOfClip(clip);
    if (clip.kind !== 'media' || asset?.kind !== 'video') {
      wrap.append(el('div', 'hint', 'حدّد مقطع فيديو لتحليل اهتزازه وتثبيته.'));
      return wrap;
    }
    const seq = this.host.getSequence();
    const analysis = clip.stabilization
      ? seq.stabilizationAnalyses.find((a) => a.id === clip.stabilization!.analysisId)
      : undefined;
    const applySettings = (patch: Partial<NonNullable<Clip['stabilization']>>) => {
      if (!clip.stabilization) return;
      this.host.run('إعدادات التثبيت', (s) => setClipStabilization(s, clip.id,
        { ...clip.stabilization!, ...patch }), `stab:${clip.id}`);
    };
    const controls = el('div', 'panel-actions');
    controls.append(
      panelButton('▶ تحليل وتثبيت المقطع',
        'قياس الإزاحة بين إطارات متسلسلة وتنعيم مسار الكاميرا مع كشف قطع المشهد',
        () => void this.runStabilize(clip)),
    );
    wrap.append(controls, this.progressRow());
    const grid = el('div', 'field-grid');
    grid.append(
      numInput('قوة التثبيت 0–1', clip.stabilization?.strength ?? this.stabStrength, '0.05',
        (v) => {
          this.stabStrength = Math.min(1, Math.max(0, v));
          applySettings({ strength: this.stabStrength });
        }),
      numInput('نافذة التنعيم (إطارات)', clip.stabilization?.smoothing ?? this.stabSmoothing, '2',
        (v) => { this.stabSmoothing = Math.max(1, Math.round(v)); }),
      numInput('تكبير تعويض القص ×', clip.stabilization?.cropZoom ?? this.stabCropZoom, '0.01',
        (v) => {
          this.stabCropZoom = Math.min(3, Math.max(1, v));
          applySettings({ cropZoom: this.stabCropZoom });
        }),
    );
    wrap.append(grid);
    if (clip.stabilization && analysis) {
      const row = el('div', 'panel-actions');
      row.append(
        checkInput('التثبيت مفعّل', clip.stabilization.enabled,
          (v) => applySettings({ enabled: v })),
        panelButton('إزالة التثبيت', 'حذف تحليل التثبيت من المقطع', () => {
          const id = clip.stabilization!.analysisId;
          this.host.run('إزالة التثبيت', (s) => removeStabilizationAnalysis(s, id));
        }),
      );
      wrap.append(row, el('div', 'hint',
        `اهتزاز مسار الكاميرا (RMS التسارع عند دقة التحليل): ` +
        `${analysis.jitterBefore.toFixed(2)} ← ${analysis.jitterAfter.toFixed(2)} px/frame² · ` +
        `${analysis.points.length} إطار · قطع مشهد: ${analysis.points.filter((p) => p.sceneCut).length}`));
    }
    return wrap;
  }

  private async runStabilize(clip: Clip): Promise<void> {
    const yous = this.host.yous;
    if (!yous) { this.host.status('التثبيت يحتاج تطبيق Electron', true); return; }
    const asset = this.host.assetOfClip(clip);
    const rect = this.containRect(clip);
    const seq = this.host.getSequence();
    if (!asset || !rect) { this.host.status('أبعاد الفيديو غير معروفة', true); return; }
    const fps = this.host.fps();
    const frames = clipDurationFrames(clip);
    const jobId = newId();
    this.jobId = jobId;
    this.render();
    try {
      const result = await yous.stabilizeMotion({
        jobId, assetId: asset.id,
        startSec: clip.sourceIn / fps,
        durationSec: frames / fps, fps: seq.fps,
        direction: 'forward', smoothingWindow: this.stabSmoothing,
      });
      const analysis = {
        id: newId(), sourceClipId: clip.id,
        points: result.points.map((point) => ({
          frame: clip.startFrame + point.frameOffset,
          dx: point.dx * rect.w, dy: point.dy * rect.h,
          confidence: point.confidence, sceneCut: point.sceneCut,
        })),
        jitterBefore: result.jitterBefore, jitterAfter: result.jitterAfter,
        createdAt: new Date().toISOString(),
      };
      const settings = {
        analysisId: analysis.id, enabled: true,
        strength: this.stabStrength, smoothing: this.stabSmoothing,
        cropZoom: this.stabCropZoom,
      };
      this.host.run('حفظ تحليل التثبيت', (s) =>
        setClipStabilization(addStabilizationAnalysis(s, analysis), clip.id, settings));
      this.host.status(
        `اكتمل التثبيت: ${result.framesAnalyzed} إطار عند ${result.analysisWidth}×${result.analysisHeight} ` +
        `في ${(result.elapsedMs / 1000).toFixed(1)}ث · اهتزاز ${result.jitterBefore.toFixed(2)} ← ${result.jitterAfter.toFixed(2)}`);
    } catch (e) {
      this.host.status(`فشل التثبيت: ${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      this.jobId = null;
      this.render();
    }
  }

  // ---------------------------------------------------------- analyses / binding
  private analysesSection(clip: Clip | null): HTMLElement {
    const seq = this.host.getSequence();
    const wrap = this.section('تحليلات التتبع والربط');
    if (seq.trackingAnalyses.length === 0) {
      wrap.append(el('div', 'hint', 'لا تحليلات تتبع بعد.'));
      return wrap;
    }
    const controls = el('div', 'panel-actions');
    controls.append(checkInput('ربط المقياس أيضاً', this.useScale,
      (v) => { this.useScale = v; }));
    wrap.append(controls);
    for (const analysis of seq.trackingAnalyses) {
      const lost = analysis.points.filter((p) => p.lost).length;
      const row = el('div', 'analysis-row');
      row.append(el('span', undefined,
        `${analysis.name} · ${analysis.points.length} نقطة · فقدان ${lost}`));
      if (clip) {
        const bound = clip.trackingLink?.trackId === analysis.id;
        row.append(panelButton(bound ? 'فك ربط المحدد' : 'ربط المحدد بهذا المسار',
          'جعل المقطع المحدد (نص/شكل/مقطع) يتبع الهدف في المعاينة والتصدير', () => {
            if (bound) {
              this.host.run('فك ربط التتبع', (s) => setClipTrackingLink(s, clip.id, null));
              return;
            }
            const point = trackingPointAt(analysis, this.host.playhead())
              ?? analysis.points[0];
            if (!point) return;
            const animated = evaluateClipAnimated(clip,
              Math.max(0, this.host.playhead() - clip.startFrame));
            this.host.run('ربط بالتتبع', (s) => setClipTrackingLink(s, clip.id, {
              trackId: analysis.id,
              offsetX: animated.transform.x - (point.x - seq.width / 2),
              offsetY: animated.transform.y - (point.y - seq.height / 2),
              useScale: this.useScale, useRotation: false,
              baseScale: animated.transform.scale / Math.max(0.001, point.scale),
              baseRotation: animated.transform.rotation,
            }));
          }));
      }
      row.append(
        panelButton('تنعيم النقاط', 'استيفاء نقاط الفقدان وتنعيم غاوسي للمسار', () => {
          const smoothed = smoothTrack(analysis.points.map((p) => ({
            frame: p.frame, x: p.x, y: p.y, scale: p.scale,
            confidence: p.confidence, lost: p.lost,
          })), 5);
          const next: TrackingAnalysis = {
            ...analysis,
            points: smoothed.map((p, i) => ({
              ...analysis.points[i]!, x: p.x, y: p.y,
            })),
          };
          this.host.run('تنعيم مسار التتبع', (s) => addTrackingAnalysis(s, next));
        }),
        panelButton('حذف', 'حذف تحليل التتبع وفك روابطه', () => {
          this.host.run('حذف تحليل التتبع',
            (s) => removeTrackingAnalysis(s, analysis.id));
        }),
      );
      wrap.append(row);
    }
    wrap.append(el('div', 'hint',
      'الدوران لا يُقاس في تتبع القالب الحالي، لذا الربط للموضع والمقياس فقط.'));
    return wrap;
  }
}
