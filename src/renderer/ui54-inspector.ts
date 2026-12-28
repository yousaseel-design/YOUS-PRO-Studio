// YOUS-PRO Studio 5.5 (path B): premium Inspector (evolved from 5.4).
// One panel for the selected clip with collapsible sections — Transform
// (Position/Scale/Rotation/anchor), Opacity, Crop, Mask, Effects, Color,
// Audio, Speed and Keyframes — each header carrying a live summary so
// nothing is stacked open at once. Every control is bound to the clip's
// real values through the host's undoable `run` (updateClipProps /
// setClipKeyframes), so every change is a real command and Ctrl+Z
// reverses it. Open/closed state persists (the host recreates this panel
// on render). No decorative controls: with no clip selected the panel
// says so and shows nothing to drag.
import { staticPropValue } from '../core/animated.js';
import { defaultColorGrade, type ColorGrade } from '../core/color.js';
import { defaultClipEffects, normalizeClipEffects, type ClipEffects } from '../core/fx51.js';
import { removeKeyframe, upsertKeyframe, type Keyframe } from '../core/keyframes.js';
import {
  clipDurationFrames, defaultClipMask, defaultTransform,
  type AnimatableProp, type Clip, type ClipKeyframes, type EditorState,
  type Track,
} from '../core/model.js';
import {
  setClipKeyframes, updateClipProps, type ClipPatch,
} from '../core/timeline.js';
import { el } from './panelContext.js';

export interface Inspector54Host {
  getClip(): { track: Track; clip: Clip } | undefined;
  run(label: string, fn: (s: EditorState) => EditorState, coalesceKey?: string): boolean;
  status(message: string, isError?: boolean): void;
  /** Clip-local frame under the playhead (for keyframe add). */
  playheadLocalFrame(): number;
  fps(): number;
  render?(): void;
}

export const INSPECTOR_KEYFRAME_PROPS: readonly [AnimatableProp, string][] = [
  ['position', 'الموضع'], ['scale', 'المقياس'], ['rotation', 'الدوران'],
  ['opacity', 'الشفافية'], ['exposure', 'التعريض'], ['brightness', 'السطوع'],
  ['contrast', 'التباين'], ['saturation', 'التشبع'],
  ['audioGainDb', 'كسب الصوت'], ['audioPan', 'توازن الصوت'],
  ['maskX', 'قناع X'], ['maskY', 'قناع Y'], ['maskW', 'قناع W'], ['maskH', 'قناع H'],
  ['maskFeather', 'ريشة القناع'], ['fxBlur', 'تمويه'], ['fxSharpen', 'حدة'],
  ['fxGlow', 'توهج'], ['fxGrain', 'حبيبات'], ['fxChromatic', 'انحراف لوني'],
  ['fxPixelate', 'بكسلة'],
];

/** Current (static) value of an animatable prop on a clip. */
export function inspectorPropValue(clip: Clip, prop: AnimatableProp): number | number[] {
  return staticPropValue(clip, prop);
}

/** Pure keyframe add: returns the next EditorState (undoable via host.run). */
export function addInspectorKeyframe(
  state: EditorState, clipId: string, prop: AnimatableProp, frame: number,
  value: number | number[],
): EditorState {
  const clip = state.project.sequences
    .flatMap((s) => s.tracks).flatMap((t) => t.clips)
    .find((c) => c.id === clipId);
  if (!clip) throw new Error('المقطع غير موجود');
  const track = clip.keyframes?.[prop] ?? [];
  const next: ClipKeyframes = { ...(clip.keyframes ?? {}) };
  next[prop] = upsertKeyframe(track, { frame, value, easing: 'bezier' });
  return setClipKeyframes(state, clipId, next);
}

export function removeInspectorKeyframe(
  state: EditorState, clipId: string, prop: AnimatableProp, frame: number,
): EditorState {
  const clip = state.project.sequences
    .flatMap((s) => s.tracks).flatMap((t) => t.clips)
    .find((c) => c.id === clipId);
  if (!clip) throw new Error('المقطع غير موجود');
  const track = clip.keyframes?.[prop] ?? [];
  const nextTrack = removeKeyframe(track, frame);
  const next: ClipKeyframes = { ...(clip.keyframes ?? {}) };
  if (nextTrack.length > 0) next[prop] = nextTrack;
  else delete next[prop];
  return setClipKeyframes(state, clipId, next);
}

export function inspectorKeyframeList(clip: Clip): { prop: AnimatableProp; frame: number; value: number | number[] }[] {
  const out: { prop: AnimatableProp; frame: number; value: number | number[] }[] = [];
  for (const [prop] of INSPECTOR_KEYFRAME_PROPS) {
    for (const kf of clip.keyframes?.[prop] ?? []) {
      out.push({ prop, frame: kf.frame, value: kf.value });
    }
  }
  return out.sort((a, b) => a.frame - b.frame);
}

// ------------------------------------------------------------- 5.5 sections
export type InspectorSectionId55 =
  | 'transform' | 'opacity' | 'crop' | 'mask' | 'effects'
  | 'color' | 'audio' | 'speed' | 'keyframes';

export const INSPECTOR_SECTIONS_55: readonly {
  id: InspectorSectionId55; titleAr: string; defaultOpen: boolean;
}[] = [
  { id: 'transform', titleAr: 'التحويل Transform', defaultOpen: true },
  { id: 'opacity', titleAr: 'الشفافية Opacity', defaultOpen: true },
  { id: 'crop', titleAr: 'القص Crop', defaultOpen: false },
  { id: 'mask', titleAr: 'القناع Mask', defaultOpen: false },
  { id: 'effects', titleAr: 'المؤثرات Effects', defaultOpen: false },
  { id: 'color', titleAr: 'اللون Color', defaultOpen: false },
  { id: 'audio', titleAr: 'الصوت Audio', defaultOpen: false },
  { id: 'speed', titleAr: 'السرعة Speed', defaultOpen: false },
  { id: 'keyframes', titleAr: 'الكي فريم Keyframes', defaultOpen: false },
];

export const INSPECTOR_SECTIONS_KEY55 = 'youspro55-inspector-sections-v1';

export function defaultOpenSections55(): Set<InspectorSectionId55> {
  return new Set(INSPECTOR_SECTIONS_55.filter((s) => s.defaultOpen).map((s) => s.id));
}

/** Parse persisted open-section ids; unknown/garbage falls back to defaults. */
export function parseOpenSections55(raw: unknown): Set<InspectorSectionId55> {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch { return defaultOpenSections55(); }
  }
  if (!Array.isArray(list)) return defaultOpenSections55();
  const known = new Set<string>(INSPECTOR_SECTIONS_55.map((s) => s.id));
  return new Set(list.filter(
    (x): x is InspectorSectionId55 => typeof x === 'string' && known.has(x)));
}

export function toggleOpenSection55(
  open: ReadonlySet<InspectorSectionId55>, id: InspectorSectionId55,
): Set<InspectorSectionId55> {
  const next = new Set(open);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** One-line live summary shown on a (possibly collapsed) section header. */
export function inspectorSectionSummary55(
  clip: Clip, id: InspectorSectionId55,
): string {
  switch (id) {
    case 'transform':
      return `X ${round2(clip.transform.x)} · Y ${round2(clip.transform.y)}`
        + ` · مقياس ${round2(clip.transform.scale)} · ${round2(clip.transform.rotation)}°`;
    case 'opacity':
      return `${Math.round(clip.opacity * 100)}٪ · ${clip.blendMode}`;
    case 'crop':
      return clip.mask
        ? `${Math.round(clip.mask.w * 100)}٪×${Math.round(clip.mask.h * 100)}٪`
        : 'لا قص';
    case 'mask':
      return clip.mask
        ? `${clip.mask.type === 'ellipse' ? 'بيضاوي' : 'مستطيل'}`
          + ` · ريشة ${Math.round(clip.mask.feather * 100)}٪`
          + (clip.mask.invert ? ' · معكوس' : '')
        : 'لا قناع';
    case 'effects': {
      const fx = normalizeClipEffects(clip.effects ?? defaultClipEffects());
      const on = [fx.blur, fx.sharpen, fx.glow, fx.grain, fx.chromatic, fx.pixelate]
        .filter((e) => e.enabled).length;
      return on === 0 ? 'لا مؤثرات مفعّلة' : `${on} مفعّلة`;
    }
    case 'color':
      return `تعريض ${round2(clip.grade.exposure)} · تباين ${round2(clip.grade.contrast)}`
        + ` · تشبع ${round2(clip.grade.saturation)}`;
    case 'audio':
      return clip.muted ? 'مكتوم'
        : `${round2(clip.audio.gainDb)} dB · توازن ${round2(clip.audio.pan)}`;
    case 'speed':
      return `${round2(clip.speed)}×${clip.frozen ? ' · تجميد إطار' : ''}`;
    case 'keyframes': {
      const n = inspectorKeyframeList(clip).length;
      return n === 0 ? 'لا كي فريم' : `${n} كي فريم`;
    }
  }
}

// ------------------------------------------------------------- 5.6 sections
const near56 = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

/** True when a section differs from its defaults (header dot in 5.6). */
export function inspectorSectionModified56(
  clip: Clip, id: InspectorSectionId55,
): boolean {
  switch (id) {
    case 'transform': {
      const t = clip.transform;
      return !(near56(t.x, 0) && near56(t.y, 0) && near56(t.scale, 1)
        && near56(t.rotation, 0) && near56(t.anchorX ?? 0, 0)
        && near56(t.anchorY ?? 0, 0));
    }
    case 'opacity':
      return !near56(clip.opacity, 1) || clip.blendMode !== 'normal';
    case 'crop':
      return Boolean(clip.mask) && !(near56(clip.mask!.x, 0)
        && near56(clip.mask!.y, 0) && near56(clip.mask!.w, 1)
        && near56(clip.mask!.h, 1));
    case 'mask':
      return Boolean(clip.mask);
    case 'effects': {
      const fx = normalizeClipEffects(clip.effects ?? defaultClipEffects());
      return [fx.blur, fx.sharpen, fx.glow, fx.grain, fx.chromatic, fx.pixelate]
        .some((e) => e.enabled);
    }
    case 'color':
      return JSON.stringify(clip.grade) !== JSON.stringify(defaultColorGrade());
    case 'audio':
      return clip.muted || !near56(clip.audio.gainDb, 0) || !near56(clip.audio.pan, 0);
    case 'speed':
      return !near56(clip.speed, 1) || Boolean(clip.frozen)
        || (clip.fadeInFrames ?? 0) > 0 || (clip.fadeOutFrames ?? 0) > 0;
    case 'keyframes':
      return inspectorKeyframeList(clip).length > 0;
  }
}

/**
 * Patch that resets one section to defaults, or null when the section
 * has nothing to reset (no mask / keyframes, which clear separately).
 * Every reset goes through the host's undoable run — Ctrl+Z reverses it.
 */
export function inspectorSectionResetPatch56(
  clip: Clip, id: InspectorSectionId55,
): ClipPatch | null {
  switch (id) {
    case 'transform':
      return { transform: { ...defaultTransform(), anchorX: 0, anchorY: 0 } };
    case 'opacity':
      return { opacity: 1, blendMode: 'normal' };
    case 'crop':
      return clip.mask
        ? { mask: { ...clip.mask, x: 0, y: 0, w: 1, h: 1 } } : null;
    case 'mask':
      return clip.mask ? { mask: null } : null;
    case 'effects':
      return { effects: defaultClipEffects() };
    case 'color':
      return { grade: defaultColorGrade() };
    case 'audio':
      return { audio: { gainDb: 0, pan: 0 }, muted: false };
    case 'speed':
      return { speed: 1, fadeInFrames: 0, fadeOutFrames: 0, frozen: false };
    case 'keyframes':
      return null;
  }
}

/** Normalize a color value to #rrggbb for <input type=color>, or fallback. */
export function normalizeHexColor55(value: string, fallback = '#ffffff'): string {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) {
    return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  }
  return fallback;
}

function cloneGrade(g: ColorGrade): ColorGrade {
  return JSON.parse(JSON.stringify(g)) as ColorGrade;
}

/**
 * 5.6 inspector styling via CSSOM, not a <style> element: the app CSP
 * (style-src 'self') blocks injected style elements in Electron, while
 * element.style assignments are allowed. styles.css is lane A's file.
 */
function styleDot56(dot: HTMLElement): void {
  dot.style.width = '8px';
  dot.style.height = '8px';
  dot.style.borderRadius = '50%';
  dot.style.flex = 'none';
  dot.style.background = 'var(--accent, #4f8cff)';
  dot.style.visibility = 'hidden';
}

export class Inspector54 {
  private keyframeProp: AnimatableProp = 'position';
  private openSections: Set<InspectorSectionId55>;
  /** Live header bits per section, refreshed after every patch (5.6:
   *  summaries used to go stale while dragging because the host skips
   *  inspector re-render while focus is inside it). */
  private headBits56 = new Map<InspectorSectionId55,
    { summary: HTMLElement; dot: HTMLElement; reset: HTMLButtonElement | null }>();

  constructor(private root: HTMLElement, private host: Inspector54Host) {
    let raw: string | null = null;
    try { raw = globalThis.localStorage?.getItem(INSPECTOR_SECTIONS_KEY55) ?? null; }
    catch { /* storage unavailable: defaults */ }
    this.openSections = parseOpenSections55(raw);
  }

  /** Currently open section ids (for hosts/tests). */
  get openSectionIds55(): InspectorSectionId55[] {
    return INSPECTOR_SECTIONS_55.map((s) => s.id).filter((id) => this.openSections.has(id));
  }

  private persistSections(): void {
    try {
      globalThis.localStorage?.setItem(
        INSPECTOR_SECTIONS_KEY55, JSON.stringify([...this.openSections]));
    } catch { /* full/blocked */ }
  }

  /** Fresh clip from the host (sections must not patch from stale snapshots). */
  private freshClip(fallback: Clip): Clip {
    return this.host.getClip()?.clip ?? fallback;
  }

  /** Refresh every section header (summary + modified dot + reset state)
   *  from the fresh clip, without rebuilding the panel. */
  private refreshHeads56(fallback: Clip): void {
    const clip = this.freshClip(fallback);
    for (const [id, bits] of this.headBits56) {
      bits.summary.textContent = inspectorSectionSummary55(clip, id);
      const modified = inspectorSectionModified56(clip, id);
      bits.dot.classList.toggle('on', modified);
      bits.dot.style.visibility = modified ? 'visible' : 'hidden';
      bits.dot.title = modified ? 'قيم معدّلة عن الافتراضي' : '';
      if (bits.reset) {
        const canReset = id === 'keyframes'
          ? inspectorKeyframeList(clip).length > 0
          : inspectorSectionResetPatch56(clip, id) !== null && modified;
        bits.reset.disabled = !canReset;
        bits.reset.title = canReset
          ? 'إعادة ضبط هذا القسم إلى الافتراضي (قابل للتراجع Ctrl+Z)'
          : 'القسم على قيمه الافتراضية';
      }
    }
  }

  render(): void {
    this.headBits56.clear();
    const found = this.host.getClip();
    this.root.replaceChildren();
    this.root.classList.add('ui54-inspector', 'ui55-inspector');
    this.root.append(el('h3', undefined, 'الخصائص'));
    if (!found) {
      this.root.append(el('p', 'hint',
        'حدّد مقطعاً في التايملاين لعرض خصائصه وتحريرها. '
        + 'اختصارات سريعة: S تقسيم عند المؤشر · B شفرة · T قص · '
        + 'نقرة يمين على مقطع للإجراءات السريعة.'));
      return;
    }
    const { clip } = found;
    const patch = (label: string, p: ClipPatch, coalesce?: string): boolean => {
      const ok = this.host.run(label, (s) => updateClipProps(s, clip.id, p),
        coalesce ?? `insp54:${clip.id}:${label}`);
      this.refreshHeads56(clip);
      return ok;
    };
    const head = el('div', 'ui55-insp-head');
    const durSec = this.host.fps() > 0
      ? clipDurationFrames(clip) / this.host.fps() : 0;
    head.append(
      el('span', 'ui55-insp-clip', `${clip.name} · ${clip.kind}`),
      el('span', 'ui56-insp-clipmeta',
        `${durSec.toFixed(durSec < 10 ? 1 : 0)} ث · يبدأ عند إطار ${clip.startFrame}`),
    );
    const enabledWrap = el('label', 'check-label ui55-insp-enabled');
    const enabled = el('input');
    enabled.type = 'checkbox';
    enabled.checked = clip.enabled !== false;
    enabled.setAttribute('aria-label', 'تفعيل المقطع');
    enabled.title = 'تعطيل المقطع يخفيه من المعاينة والتصدير دون حذفه';
    enabled.addEventListener('change', () => {
      patch(enabled.checked ? 'تفعيل مقطع' : 'تعطيل مقطع', { enabled: enabled.checked });
      this.host.render?.();
    });
    enabledWrap.append(enabled, document.createTextNode('مفعّل'));
    const expandAll = el('button', 'ui55-insp-expand', 'توسيع الكل');
    expandAll.type = 'button';
    expandAll.title = 'فتح كل أقسام الخصائص';
    expandAll.addEventListener('click', () => {
      this.openSections = new Set(INSPECTOR_SECTIONS_55.map((s) => s.id));
      this.persistSections();
      this.render();
    });
    const collapseAll = el('button', 'ui55-insp-collapse', 'طي الكل');
    collapseAll.type = 'button';
    collapseAll.title = 'طي كل الأقسام — الملخصات تبقى ظاهرة على العناوين';
    collapseAll.addEventListener('click', () => {
      this.openSections = new Set();
      this.persistSections();
      this.render();
    });
    head.append(enabledWrap, expandAll, collapseAll);
    this.root.append(head);
    this.root.append(
      this.section(clip, 'transform', [
        this.subhead('الموضع Position'),
        this.sliderNumber('الموضع X (بكسل)', clip.transform.x, -2000, 2000, 1,
          (v) => patch('موضع X', { transform: { x: v } }, `insp54:${clip.id}:x`), 0),
        this.sliderNumber('الموضع Y (بكسل)', clip.transform.y, -1200, 1200, 1,
          (v) => patch('موضع Y', { transform: { y: v } }, `insp54:${clip.id}:y`), 0),
        this.subhead('المقياس والدوران Scale / Rotation'),
        this.sliderNumber('المقياس Scale', clip.transform.scale, 0.05, 8, 0.01,
          (v) => patch('المقياس', { transform: { scale: v } }, `insp54:${clip.id}:scale`), 1),
        this.sliderNumber('الدوران °', clip.transform.rotation, -180, 180, 0.5,
          (v) => patch('الدوران', { transform: { rotation: v } }, `insp54:${clip.id}:rot`), 0),
        this.subhead('نقطة الارتكاز Anchor'),
        this.sliderNumber('ارتكاز X (بكسل)', clip.transform.anchorX ?? 0, -1000, 1000, 1,
          (v) => patch('ارتكاز X', { transform: { anchorX: v } }, `insp54:${clip.id}:anchorX`), 0),
        this.sliderNumber('ارتكاز Y (بكسل)', clip.transform.anchorY ?? 0, -1000, 1000, 1,
          (v) => patch('ارتكاز Y', { transform: { anchorY: v } }, `insp54:${clip.id}:anchorY`), 0),
      ], patch),
      this.section(clip, 'opacity', [
        this.sliderNumber('الشفافية Opacity', clip.opacity, 0, 1, 0.01,
          (v) => patch('الشفافية', { opacity: v }, `insp54:${clip.id}:opacity`), 1),
        this.selectField('وضع المزج', clip.blendMode,
          (['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
            'soft-light', 'hard-light', 'difference', 'exclusion',
            'color-dodge', 'color-burn'] as const).map((m): [string, string] => [m, m]),
          (v) => patch('وضع المزج', { blendMode: v as Clip['blendMode'] })),
      ], patch),
      this.cropSection(clip, patch),
      this.maskSection(clip, patch),
      this.effectsSection(clip, patch),
      this.colorSection(clip, patch),
      this.audioSection(clip, patch),
      this.speedSection(clip, patch),
      this.keyframesSection(clip),
    );
  }

  private subhead(text: string): HTMLElement {
    return el('h5', 'ui55-insp-subhead', text);
  }

  /**
   * Collapsible section: header button (title + live summary + chevron)
   * toggles the body in place and persists; body stays in the DOM hidden
   * so keyboard/screen-reader order and host re-renders stay stable.
   */
  private section(
    clip: Clip, id: InspectorSectionId55, rows: HTMLElement[],
    patch?: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const def = INSPECTOR_SECTIONS_55.find((s) => s.id === id)!;
    const open = this.openSections.has(id);
    const sec = el('section',
      open ? 'ui54-insp-section ui55-insp-section ui55-open' : 'ui54-insp-section ui55-insp-section');
    sec.dataset.section = id;
    const header = el('button', 'ui55-insp-section-head');
    header.type = 'button';
    header.setAttribute('aria-expanded', String(open));
    header.setAttribute('aria-label', `${def.titleAr} — ${open ? 'طي' : 'توسيع'}`);
    const chevron = (document.createElementNS ? document.createElementNS('http://www.w3.org/2000/svg', 'svg') : document.createElement('svg')) as unknown as SVGElement;
    chevron.setAttribute('viewBox', '0 0 24 24');
    chevron.setAttribute('width', '16');
    chevron.setAttribute('height', '16');
    chevron.setAttribute('aria-hidden', 'true');
    chevron.classList.add('ui55-icon', 'ui55-insp-chevron');
    const chevronPath = (document.createElementNS ? document.createElementNS('http://www.w3.org/2000/svg', 'path') : document.createElement('path')) as unknown as SVGElement;
    chevronPath.setAttribute('d', 'M6 9l6 6 6-6');
    chevronPath.setAttribute('fill', 'none');
    chevronPath.setAttribute('stroke', 'currentColor');
    chevronPath.setAttribute('stroke-width', '2');
    chevronPath.setAttribute('stroke-linecap', 'round');
    chevron.append(chevronPath);
    const summary = el('span', 'ui55-insp-section-summary',
      inspectorSectionSummary55(clip, id));
    const dot = el('span', 'ui56-insp-dot');
    dot.setAttribute('aria-hidden', 'true');
    styleDot56(dot);
    header.append(
      el('span', 'ui55-insp-section-title', def.titleAr),
      dot, summary, chevron,
    );
    const body = el('div', 'ui55-insp-section-body');
    body.hidden = !open;
    // 5.6: one standard reset per section (undoable), disabled while the
    // section sits on its defaults so state is honest at a glance.
    let resetBtn: HTMLButtonElement | null = null;
    if (patch || id === 'keyframes') {
      const row = el('div', 'ui56-insp-reset-row');
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.gap = '8px';
      row.style.justifyContent = 'space-between';
      row.style.marginBottom = '6px';
      resetBtn = el('button', 'ui56-insp-reset',
        id === 'keyframes' ? 'مسح كل الكي فريم' : 'إعادة ضبط القسم');
      resetBtn.type = 'button';
      resetBtn.style.minHeight = '32px';
      resetBtn.style.padding = '4px 12px';
      resetBtn.setAttribute('aria-label',
        `${id === 'keyframes' ? 'مسح كل الكي فريم' : 'إعادة ضبط قسم'} ${def.titleAr}`);
      resetBtn.addEventListener('click', () => {
        if (id === 'keyframes') {
          const ok = this.host.run('مسح كي فريم المقطع',
            (st) => setClipKeyframes(st, clip.id, {}));
          if (ok) this.host.status('مُسحت كل الكي فريم — Ctrl+Z للتراجع');
          this.host.render?.();
          return;
        }
        const resetPatch = inspectorSectionResetPatch56(
          this.freshClip(clip), id);
        if (!resetPatch || !patch) return;
        if (patch(`إعادة ضبط ${def.titleAr}`, resetPatch)) {
          this.host.status(`أُعيد ضبط ${def.titleAr} — Ctrl+Z للتراجع`);
        }
        this.host.render?.();
      });
      row.append(
        el('span', 'hint', 'نقطة زرقاء = قيم معدّلة عن الافتراضي'),
        resetBtn,
      );
      body.append(row);
    }
    body.append(...rows);
    this.headBits56.set(id, { summary, dot, reset: resetBtn });
    header.addEventListener('click', () => {
      this.openSections = toggleOpenSection55(this.openSections, id);
      this.persistSections();
      const nowOpen = this.openSections.has(id);
      body.hidden = !nowOpen;
      sec.classList.toggle('ui55-open', nowOpen);
      header.setAttribute('aria-expanded', String(nowOpen));
      header.setAttribute('aria-label', `${def.titleAr} — ${nowOpen ? 'طي' : 'توسيع'}`);
    });
    sec.append(header, body);
    this.refreshHeads56(clip);
    return sec;
  }

  private colorField(
    label: string, value: string, onValue: (hex: string) => void,
  ): HTMLElement {
    const wrap = el('div', 'field ui55-color-field');
    const input = el('input', 'ui55-color-input');
    input.type = 'color';
    input.value = normalizeHexColor55(value);
    input.setAttribute('aria-label', label);
    input.title = `${label} — انقر لاختيار لون`;
    const hex = el('span', 'val ui55-color-hex', normalizeHexColor55(value));
    input.addEventListener('input', () => {
      hex.textContent = input.value;
      onValue(normalizeHexColor55(input.value));
    });
    input.addEventListener('change', () => this.host.render?.());
    wrap.append(el('label', undefined, label), input, hex);
    return wrap;
  }

  private sliderNumber(
    label: string, value: number, min: number, max: number, step: number,
    onValue: (v: number) => void, defaultValue?: number,
  ): HTMLElement {
    const row = el('div', 'slider-row ui55-slider-row');
    const slider = el('input');
    slider.type = 'range';
    slider.min = String(min); slider.max = String(max); slider.step = String(step);
    slider.value = String(value);
    slider.setAttribute('aria-label', label);
    slider.style.minHeight = '28px';
    const num = el('input');
    num.type = 'number';
    num.min = String(min); num.max = String(max); num.step = String(step);
    num.value = String(Math.round(value * 1000) / 1000);
    num.setAttribute('aria-label', `${label} (رقم)`);
    const val = el('span', 'val', String(Math.round(value * 1000) / 1000));
    if (defaultValue !== undefined) {
      const hint = `${label} — الافتراضي ${defaultValue}، نقرة مزدوجة على المنزلق للإعادة`;
      slider.title = hint;
      num.title = hint;
    }
    let lastGood = value;
    const apply = (v: number): boolean => {
      if (!Number.isFinite(v)) {
        // 5.6: never leave an invalid number sitting in the field —
        // restore the real value and say why.
        num.value = String(Math.round(lastGood * 1000) / 1000);
        this.host.status(`قيمة غير صالحة لـ«${label}» — بقيت ${lastGood}`, true);
        return false;
      }
      const clamped = Math.max(min, Math.min(max, v));
      lastGood = clamped;
      slider.value = String(clamped);
      num.value = String(Math.round(clamped * 1000) / 1000);
      val.textContent = String(Math.round(clamped * 1000) / 1000);
      onValue(clamped);
      return true;
    };
    slider.addEventListener('input', () => apply(Number(slider.value)));
    num.addEventListener('change', () => {
      if (num.value.trim() === '') { apply(Number.NaN); return; }
      apply(Number(num.value));
    });
    slider.addEventListener('change', () => this.host.render?.());
    if (defaultValue !== undefined) {
      slider.addEventListener('dblclick', () => {
        if (apply(defaultValue)) this.host.render?.();
      });
    }
    row.append(el('span', undefined, label), slider, num, val);
    return row;
  }

  private selectField(
    label: string, value: string, options: readonly [string, string][],
    onValue: (v: string) => void,
  ): HTMLElement {
    const wrap = el('div', 'field');
    const select = el('select');
    for (const [v, text] of options) {
      const opt = el('option', undefined, text);
      opt.value = v;
      select.append(opt);
    }
    select.value = value;
    select.setAttribute('aria-label', label);
    select.title = label;
    select.addEventListener('change', () => onValue(select.value));
    wrap.append(el('label', undefined, label), select);
    return wrap;
  }

  private checkField(label: string, value: boolean, onValue: (v: boolean) => void): HTMLElement {
    const wrap = el('div', 'field');
    const lab = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = value;
    check.setAttribute('aria-label', label);
    check.title = label;
    check.addEventListener('change', () => onValue(check.checked));
    lab.append(check, document.createTextNode(label));
    wrap.append(lab);
    return wrap;
  }

  /** Crop geometry (mask rect/ellipse position + size, as % of frame). */
  private cropSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const mask = clip.mask;
    const rows: HTMLElement[] = [];
    if (!mask) {
      const add = el('button', undefined, 'إضافة قص (مستطيل)');
      add.type = 'button';
      add.addEventListener('click', () => {
        patch('إضافة قناع قص', { mask: defaultClipMask() });
        this.host.render?.();
      });
      rows.push(add, el('p', 'hint', 'لا قص على هذا المقطع بعد — أضف قصاً لتحديد منطقة العرض.'));
    } else {
      const patchMask = (label: string, part: Partial<NonNullable<Clip['mask']>>, key: string) => {
        const current = this.freshClip(clip).mask ?? mask;
        patch(label, { mask: { ...current, ...part } }, `insp54:${clip.id}:${key}`);
      };
      rows.push(
        this.sliderNumber('قص X ٪', mask.x * 100, 0, 100, 0.5,
          (v) => patchMask('قص X', { x: v / 100 }, 'maskX'), 0),
        this.sliderNumber('قص Y ٪', mask.y * 100, 0, 100, 0.5,
          (v) => patchMask('قص Y', { y: v / 100 }, 'maskY'), 0),
        this.sliderNumber('عرض القص ٪', mask.w * 100, 1, 100, 0.5,
          (v) => patchMask('عرض القص', { w: v / 100 }, 'maskW'), 100),
        this.sliderNumber('ارتفاع القص ٪', mask.h * 100, 1, 100, 0.5,
          (v) => patchMask('ارتفاع القص', { h: v / 100 }, 'maskH'), 100),
      );
    }
    return this.section(clip, 'crop', rows, patch);
  }

  /** Mask style: shape type, feather, invert, remove. */
  private maskSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const mask = clip.mask;
    const rows: HTMLElement[] = [];
    if (!mask) {
      const add = el('button', undefined, 'إضافة قناع');
      add.type = 'button';
      add.addEventListener('click', () => {
        patch('إضافة قناع', { mask: defaultClipMask() });
        this.host.render?.();
      });
      rows.push(add, el('p', 'hint', 'لا قناع على هذا المقطع بعد.'));
    } else {
      const patchMask = (label: string, part: Partial<NonNullable<Clip['mask']>>, key?: string) => {
        const current = this.freshClip(clip).mask ?? mask;
        patch(label, { mask: { ...current, ...part } },
          key ? `insp54:${clip.id}:${key}` : undefined);
      };
      rows.push(
        this.selectField('نوع القناع', mask.type,
          [['rect', 'مستطيل'], ['ellipse', 'بيضاوي']],
          (v) => patchMask('نوع القناع', { type: v as 'rect' | 'ellipse' })),
        this.sliderNumber('ريشة القناع', mask.feather, 0, 1, 0.01,
          (v) => patchMask('ريشة القناع', { feather: v }, 'maskF'), 0),
        this.checkField('عكس القناع', mask.invert,
          (v) => patchMask('عكس القناع', { invert: v })),
      );
      const del = el('button', 'btn-danger', 'إزالة القناع والقص');
      del.type = 'button';
      del.addEventListener('click', () => {
        patch('إزالة القناع', { mask: null });
        this.host.render?.();
      });
      rows.push(del);
    }
    return this.section(clip, 'mask', rows, patch);
  }

  private effectsSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const fx: ClipEffects = normalizeClipEffects(clip.effects ?? defaultClipEffects());
    const rows: HTMLElement[] = [];
    type Make = (cur: ClipEffects, on: boolean, v: number) => ClipEffects;
    const defs: [string, boolean, number, number, number, Make][] = [
      ['تمويه', fx.blur.enabled, fx.blur.radiusPx, 0, 48,
        (cur, on, v) => ({ ...cur, blur: { enabled: on, radiusPx: v } })],
      ['حدة', fx.sharpen.enabled, fx.sharpen.amount, 0, 2,
        (cur, on, v) => ({ ...cur, sharpen: { enabled: on, amount: v } })],
      ['توهج', fx.glow.enabled, fx.glow.intensity, 0, 2,
        (cur, on, v) => ({ ...cur, glow: { ...cur.glow, enabled: on, intensity: v } })],
      ['حبيبات', fx.grain.enabled, fx.grain.amount, 0, 1,
        (cur, on, v) => ({ ...cur, grain: { ...cur.grain, enabled: on, amount: v } })],
      ['انحراف لوني', fx.chromatic.enabled, fx.chromatic.shiftPx, 0, 24,
        (cur, on, v) => ({ ...cur, chromatic: { ...cur.chromatic, enabled: on, shiftPx: v } })],
      ['بكسلة', fx.pixelate.enabled, fx.pixelate.blockSizePx, 1, 64,
        (cur, on, v) => ({ ...cur, pixelate: { enabled: on, blockSizePx: Math.max(1, Math.round(v)) } })],
    ];
    for (const [label, on, value, min, max, make] of defs) {
      const wrap = el('div', 'fx54-row ui55-fx-row');
      const check = el('input');
      check.type = 'checkbox';
      check.checked = on;
      check.setAttribute('aria-label', `تفعيل ${label}`);
      const applyFx = (enabled: boolean, v: number, coalesce = false) => {
        const cur = normalizeClipEffects(
          this.freshClip(clip).effects ?? defaultClipEffects());
        patch(`مؤثر ${label}`, { effects: make(cur, enabled, v) },
          coalesce ? `insp54:${clip.id}:fx:${label}` : undefined);
      };
      check.addEventListener('change', () => {
        applyFx(check.checked, Number(slider.value));
        this.host.render?.();
      });
      const slider = el('input');
      slider.type = 'range';
      slider.min = String(min); slider.max = String(max);
      slider.step = max <= 2 ? '0.01' : '1';
      slider.value = String(value);
      slider.setAttribute('aria-label', label);
      const num = el('input', 'ui55-fx-num');
      num.type = 'number';
      num.min = String(min); num.max = String(max);
      num.step = slider.step;
      num.value = String(Math.round(value * 100) / 100);
      num.setAttribute('aria-label', `${label} (رقم)`);
      slider.title = `${label} — السحب يفعّل المؤثر تلقائياً`;
      slider.addEventListener('input', () => {
        num.value = slider.value;
        if (!check.checked) check.checked = true;
        applyFx(true, Number(slider.value), true);
      });
      slider.addEventListener('change', () => this.host.render?.());
      num.addEventListener('change', () => {
        const v = Math.max(min, Math.min(max, Number(num.value)));
        if (!Number.isFinite(v)) return;
        slider.value = String(v);
        if (!check.checked) check.checked = true;
        applyFx(true, v);
        this.host.render?.();
      });
      wrap.append(check, el('span', undefined, label), slider, num);
      rows.push(wrap);
    }
    return this.section(clip, 'effects', rows, patch);
  }

  private colorSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const g = clip.grade;
    const grade = (label: string, mutate: (x: ColorGrade) => void, key: string) => {
      const next = cloneGrade(this.freshClip(clip).grade ?? g);
      mutate(next);
      patch(label, { grade: next }, `insp54:${clip.id}:${key}`);
    };
    const rows: HTMLElement[] = [
      this.sliderNumber('التعريض EV', g.exposure, -4, 4, 0.01,
        (v) => grade('التعريض', (x) => { x.exposure = v; }, 'exposure'), 0),
      this.sliderNumber('التباين', g.contrast, 0, 2, 0.01,
        (v) => grade('التباين', (x) => { x.contrast = v; }, 'contrast'), 1),
      this.sliderNumber('التشبع', g.saturation, 0, 3, 0.01,
        (v) => grade('التشبع', (x) => { x.saturation = v; }, 'saturation'), 1),
      this.sliderNumber('حيوية اللون', g.vibrance, -1, 1, 0.01,
        (v) => grade('حيوية اللون', (x) => { x.vibrance = v; }, 'vibrance'), 0),
      this.sliderNumber('الحرارة', g.temperature, -1, 1, 0.01,
        (v) => grade('الحرارة', (x) => { x.temperature = v; }, 'temperature'), 0),
      this.sliderNumber('الصبغة', g.tint, -1, 1, 0.01,
        (v) => grade('الصبغة', (x) => { x.tint = v; }, 'tint'), 0),
      this.sliderNumber('إزاحة الصبغة °', g.hue, -180, 180, 1,
        (v) => grade('إزاحة الصبغة', (x) => { x.hue = v; }, 'hue'), 0),
      this.sliderNumber('السطوع', g.brightness, -1, 1, 0.01,
        (v) => grade('السطوع', (x) => { x.brightness = v; }, 'brightness'), 0),
      this.sliderNumber('تعتيم الحواف', g.vignette.amount, 0, 1, 0.01,
        (v) => grade('تعتيم الحواف', (x) => { x.vignette.amount = v; }, 'vignette'), 0),
      this.subhead('مفتاح الكروما Chroma Key'),
      this.checkField('تفعيل الكروما', g.chroma.enabled,
        (v) => grade('تفعيل الكروما', (x) => { x.chroma.enabled = v; }, 'chromaOn')),
      this.colorField('لون الكروما', g.chroma.keyColor,
        (hex) => grade('لون الكروما', (x) => { x.chroma.keyColor = hex; }, 'chromaColor')),
      this.sliderNumber('تشابه الكروما', g.chroma.similarity, 0, 1, 0.01,
        (v) => grade('تشابه الكروما', (x) => { x.chroma.similarity = v; }, 'chromaSim'), 0.25),
    ];
    // Text colors (only on text clips — real textStyle values).
    if (clip.textStyle) {
      const ts = clip.textStyle;
      rows.push(
        this.subhead('ألوان النص'),
        this.colorField('لون النص', ts.color,
          (hex) => patch('لون النص', { textStyle: { color: hex } },
            `insp54:${clip.id}:textColor`)),
        this.colorField('لون حد النص', ts.strokeColor,
          (hex) => patch('لون حد النص', { textStyle: { strokeColor: hex } },
            `insp54:${clip.id}:textStroke`)),
        this.colorField('لون ظل النص', ts.shadowColor,
          (hex) => patch('لون ظل النص', { textStyle: { shadowColor: hex } },
            `insp54:${clip.id}:textShadow`)),
        this.colorField('خلفية النص', ts.backgroundColor,
          (hex) => patch('خلفية النص', { textStyle: { backgroundColor: hex } },
            `insp54:${clip.id}:textBg`)),
      );
    }
    // Background colors (only on background clips).
    if (clip.background) {
      const bg = clip.background;
      rows.push(
        this.subhead('ألوان الخلفية'),
        this.colorField('لون الخلفية 1', bg.color1,
          (hex) => patch('لون الخلفية 1', { background: { color1: hex } },
            `insp54:${clip.id}:bg1`)),
        this.colorField('لون الخلفية 2', bg.color2,
          (hex) => patch('لون الخلفية 2', { background: { color2: hex } },
            `insp54:${clip.id}:bg2`)),
      );
    }
    return this.section(clip, 'color', rows, patch);
  }

  private audioSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    return this.section(clip, 'audio', [
      this.sliderNumber('كسب الصوت dB', clip.audio.gainDb, -48, 12, 0.5,
        (v) => patch('كسب صوت المقطع', { audio: { gainDb: v } }, `insp54:${clip.id}:gain`), 0),
      this.sliderNumber('التوازن Pan', clip.audio.pan, -1, 1, 0.05,
        (v) => patch('توازن صوت المقطع', { audio: { pan: v } }, `insp54:${clip.id}:pan`), 0),
      this.checkField('كتم صوت المقطع', clip.muted,
        (v) => patch('كتم صوت المقطع', { muted: v })),
    ], patch);
  }

  private speedSection(
    clip: Clip,
    patch: (label: string, p: ClipPatch, coalesce?: string) => boolean,
  ): HTMLElement {
    const presets = el('div', 'ui55-speed-presets');
    for (const preset of [0.25, 0.5, 1, 1.5, 2, 4]) {
      const b = el('button',
        Math.abs(clip.speed - preset) < 0.001 ? 'ui55-speed-preset active' : 'ui55-speed-preset',
        `${preset}×`);
      b.type = 'button';
      b.setAttribute('aria-label', `سرعة ${preset}×`);
      b.addEventListener('click', () => {
        patch('سرعة المقطع', { speed: preset });
        this.host.render?.();
      });
      presets.append(b);
    }
    return this.section(clip, 'speed', [
      this.sliderNumber('السرعة ×', clip.speed, 0.1, 4, 0.05,
        (v) => patch('سرعة المقطع', { speed: v }, `insp54:${clip.id}:speed`), 1),
      presets,
      this.sliderNumber('تلاشي دخول (إطار)', clip.fadeInFrames ?? 0, 0, 120, 1,
        (v) => patch('تلاشي دخول', { fadeInFrames: Math.round(v) }), 0),
      this.sliderNumber('تلاشي خروج (إطار)', clip.fadeOutFrames ?? 0, 0, 120, 1,
        (v) => patch('تلاشي خروج', { fadeOutFrames: Math.round(v) }), 0),
      this.checkField('تجميد الإطار', Boolean(clip.frozen),
        (v) => patch('تجميد إطار', { frozen: v })),
    ], patch);
  }

  private keyframesSection(clip: Clip): HTMLElement {
    const rows: HTMLElement[] = [];
    const frame = this.host.playheadLocalFrame();
    const propRow = el('div', 'field');
    const select = el('select');
    for (const [prop, label] of INSPECTOR_KEYFRAME_PROPS) {
      const opt = el('option', undefined, label);
      opt.value = prop;
      select.append(opt);
    }
    select.value = this.keyframeProp;
    select.setAttribute('aria-label', 'خاصية الكي فريم');
    select.addEventListener('change', () => {
      this.keyframeProp = select.value as AnimatableProp;
      this.render();
    });
    const value = inspectorPropValue(clip, this.keyframeProp);
    const valueText = Array.isArray(value)
      ? `[${value.map((v) => Math.round(v * 100) / 100).join('، ')}]`
      : String(Math.round((value as number) * 1000) / 1000);
    propRow.append(el('label', undefined, 'الخاصية'), select,
      el('span', 'val', `القيمة الحالية: ${valueText} · الإطار المحلي ${frame}`));
    rows.push(propRow);
    const add = el('button', 'primary54', 'إضافة كي فريم عند المؤشر');
    add.type = 'button';
    add.title = 'يحفظ قيمة الخاصية الحالية عند موضع المؤشر الحالي';
    add.addEventListener('click', () => {
      const freshValue = inspectorPropValue(this.freshClip(clip), this.keyframeProp);
      const atFrame = this.host.playheadLocalFrame();
      const ok = this.host.run(`إضافة كي فريم ${this.keyframeProp}`, (s) =>
        addInspectorKeyframe(s, clip.id, this.keyframeProp, atFrame, freshValue));
      if (ok) this.host.render?.();
      else this.host.status('تعذّر إضافة الكي فريم', true);
    });
    rows.push(add);
    const list = inspectorKeyframeList(clip);
    if (list.length === 0) {
      rows.push(el('p', 'hint', 'لا كي فريم على هذا المقطع بعد.'));
    } else {
      for (const kf of list) {
        const row = el('div', 'kf54-row');
        const label = INSPECTOR_KEYFRAME_PROPS.find(([p]) => p === kf.prop)?.[1] ?? kf.prop;
        const del = el('button', undefined, 'حذف');
        del.type = 'button';
        del.setAttribute('aria-label', `حذف كي فريم ${label} عند الإطار ${kf.frame}`);
        del.addEventListener('click', () => {
          this.host.run(`حذف كي فريم ${label}`, (s) =>
            removeInspectorKeyframe(s, clip.id, kf.prop, kf.frame));
          this.host.render?.();
        });
        row.append(
          el('span', undefined, `${label} · إطار ${kf.frame} · ${Array.isArray(kf.value) ? `[${kf.value.join('، ')}]` : kf.value}`),
          del,
        );
        rows.push(row);
      }
    }
    return this.section(clip, 'keyframes', rows);
  }
}

export type { Keyframe };
