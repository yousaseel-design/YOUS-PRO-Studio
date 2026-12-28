/**
 * Pure animation / transition / text-layout math (phase 3, widened in 5.1).
 * Shared by scene evaluation (preview + export) and unit tests.
 * No I/O, no DOM: text wrapping takes a measure callback.
 *
 * 5.1 quality bar: every preset ships with a designed default duration,
 * Arabic catalog metadata (category + keywords + lightweight preview data
 * for live cards / lazy loading), smooth eased motion that settles exactly
 * at identity, and a reduced-motion path that collapses movement to a
 * plain fade. New state fields (rotation/blur/clip shapes/...) are always
 * present with identity defaults so older consumers keep working.
 */
import type {
  AnimationPreset, ClipAnimation, Easing, TransitionDirection, TransitionIn, TransitionType,
} from './model.js';

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function applyEasing(easing: Easing, t: number): number {
  const x = clamp01(t);
  switch (easing) {
    case 'ease-in': return x * x;
    case 'ease-out': return 1 - (1 - x) * (1 - x);
    case 'ease-in-out': return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
    default: return x;
  }
}

/** Smooth curves used by the 5.1 presets (all fix 0 and 1 exactly). */
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;
export const easeInOutCubic = (t: number): number => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
};
/** Gentle overshoot (~1.1 peak) for pop-style entrances. */
export const easeOutBack = (t: number): number => {
  const x = clamp01(t); const c = 1.70158;
  return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
};
export const easeOutBounce = (t: number): number => {
  const x = clamp01(t); const n = 7.5625; const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) return n * (x - 1.5 / d) ** 2 + 0.75;
  if (x < 2.5 / d) return n * (x - 2.25 / d) ** 2 + 0.9375;
  return n * (x - 2.625 / d) ** 2 + 0.984375;
};
export const easeOutElastic = (t: number): number => {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  return 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
};

export interface MotionOptions {
  /** Respect prefers-reduced-motion: movement collapses to a plain fade. */
  reducedMotion?: boolean;
}

// ------------------------------------------------------------------ catalogs

export interface AnimationCatalogEntry {
  preset: Exclude<AnimationPreset, 'none'>;
  nameAr: string;
  category: string;
  description: string;
  keywords: string[];
  /** Designed default so one click already looks right. */
  defaultDurationFrames: number;
  defaultEasing: Easing;
  /** Lightweight data for a live preview card (no assets to load). */
  preview: { text: string; durationFrames: number; loop: boolean };
}

const animEntry = (
  preset: AnimationCatalogEntry['preset'], nameAr: string, category: string,
  description: string, keywords: string[], defaultDurationFrames: number,
  defaultEasing: Easing = 'ease-out',
): AnimationCatalogEntry => ({
  preset, nameAr, category, description, keywords, defaultDurationFrames, defaultEasing,
  preview: { text: 'نص تجريبي', durationFrames: Math.max(30, defaultDurationFrames * 2), loop: true },
});

export const ANIMATION_CATALOG: readonly AnimationCatalogEntry[] = [
  animEntry('fade', 'تلاشٍ ناعم', 'أساسية', 'ظهور واختفاء تدريجي هادئ', ['شفافية', 'هادئ'], 15),
  animEntry('slide', 'انزلاق', 'حركة', 'يدخل منزلقاً من الجانب', ['جانب', 'دخول'], 18),
  animEntry('rise', 'صعود', 'حركة', 'يصعد من الأسفل مع تلاشٍ', ['أسفل', 'عنوان'], 18),
  animEntry('scale', 'تكبير', 'حركة', 'يكبر من حجم أصغر حتى يستقر', ['حجم', 'زووم'], 18),
  animEntry('words', 'كلمة كلمة', 'نصية', 'تظهر الكلمات تباعاً', ['كلمات', 'قراءة'], 30, 'linear'),
  animEntry('lines', 'سطر سطر', 'نصية', 'تظهر الأسطر تباعاً', ['أسطر', 'فقرة'], 30, 'linear'),
  animEntry('drop', 'سقوط مرتد', 'مرحة', 'يسقط من الأعلى ويرتد عند الهبوط', ['سقوط', 'ارتداد', 'مرح'], 24),
  animEntry('bounce', 'نطّاط', 'مرحة', 'يدخل بنطّة خفيفة من الأسفل', ['نط', 'مرح', 'أطفال'], 24),
  animEntry('pop', 'انبثاق', 'مرحة', 'ينبثق بتجاوز بسيط للحجم ثم يستقر', ['انبثاق', 'سعر', 'تنبيه'], 16),
  animEntry('spin', 'دوران', 'حركة', 'يدور ربع دورة أثناء الظهور', ['دوران', 'لف'], 24),
  animEntry('blur-in', 'وضوح تدريجي', 'سينمائية', 'يبدأ ضبابياً ثم يتضح', ['ضباب', 'تركيز', 'سينمائي'], 24),
  animEntry('typewriter', 'آلة كاتبة', 'نصية', 'تظهر الحروف حرفاً حرفاً', ['حروف', 'كتابة', 'طرفية'], 36, 'linear'),
  animEntry('wave', 'موجة', 'مرحة', 'يتموّج بلطف أثناء الدخول', ['موجة', 'تموج'], 24),
  animEntry('swing', 'تأرجح', 'مرحة', 'يتأرجح كبندول ثم يستقر', ['تأرجح', 'بندول'], 28),
  animEntry('zoom-out', 'اقتراب من بعيد', 'سينمائية', 'يبدأ كبيراً ويستقر على حجمه', ['زووم', 'اقتراب'], 22),
  animEntry('slide-left', 'دخول من اليسار', 'حركة', 'ينزلق داخلاً من اليسار', ['يسار', 'جانب'], 18),
  animEntry('slide-right', 'دخول من اليمين', 'حركة', 'ينزلق داخلاً من اليمين', ['يمين', 'جانب'], 18),
  animEntry('flip', 'قلب أفقي', 'حركة', 'ينقلب حول محوره العمودي', ['قلب', 'ثلاثي'], 22),
  animEntry('elastic', 'مطّاطي', 'مرحة', 'يتمدد بمرونة ثم يستقر', ['مطاط', 'مرونة'], 30),
  animEntry('shake', 'اهتزاز تنبيه', 'تنبيه', 'اهتزاز قصير يلفت الانتباه', ['اهتزاز', 'تنبيه', 'خطأ'], 18, 'linear'),
  animEntry('glow', 'توهج', 'سينمائية', 'يتوهج لحظياً عند الظهور', ['توهج', 'ضوء', 'نيون'], 24),
  animEntry('tracking', 'تباعد حروف', 'سينمائية', 'تتقارب الحروف المتباعدة حتى تستقر', ['حروف', 'تباعد', 'عنوان', 'سينمائي'], 30),
];

export interface TransitionCatalogEntry {
  type: TransitionType;
  nameAr: string;
  category: string;
  description: string;
  keywords: string[];
  defaultDurationFrames: number;
  defaultDirection: TransitionDirection;
  needsPrevious: boolean;
  preview: { durationFrames: number; colorA: string; colorB: string; loop: boolean };
}

const trEntry = (
  type: TransitionType, nameAr: string, category: string, description: string,
  keywords: string[], defaultDurationFrames: number,
  defaultDirection: TransitionDirection = 'right', needsPrevious = true,
): TransitionCatalogEntry => ({
  type, nameAr, category, description, keywords, defaultDurationFrames, defaultDirection,
  needsPrevious,
  preview: { durationFrames: 45, colorA: '#2563eb', colorB: '#f59e0b', loop: true },
});

export const TRANSITION_CATALOG: readonly TransitionCatalogEntry[] = [
  trEntry('cross-dissolve', 'تلاشٍ متقاطع', 'أساسية', 'يمزج المقطعين تدريجياً', ['مزج', 'ناعم'], 15),
  trEntry('fade-black', 'تلاشٍ للأسود', 'أساسية', 'يخفت للأسود ثم يظهر الجديد', ['أسود', 'فاصل'], 20, 'right', false),
  trEntry('fade-white', 'تلاشٍ للأبيض', 'أساسية', 'يخفت للأبيض ثم يظهر الجديد', ['أبيض', 'حلم'], 20, 'right', false),
  trEntry('wipe', 'مسح', 'حركة', 'يكشف الجديد بحافة مستقيمة', ['مسح', 'حافة'], 18),
  trEntry('slide', 'دفع منزلق', 'حركة', 'يدفع الجديد القديم خارجاً', ['دفع', 'انزلاق'], 18),
  trEntry('zoom', 'زووم', 'حركة', 'يكبر الجديد فوق القديم المتلاشي', ['زووم', 'تكبير'], 20),
  trEntry('iris-circle', 'فتحة دائرية', 'أشكال', 'ينكشف الجديد من دائرة تتسع', ['دائرة', 'فتحة', 'كلاسيكي'], 24),
  trEntry('iris-diamond', 'فتحة معيّنة', 'أشكال', 'ينكشف الجديد من معيّن يتسع', ['معين', 'فتحة'], 24),
  trEntry('barn-door', 'باب مزدوج', 'أشكال', 'ينفتح كالباب من المنتصف', ['باب', 'منتصف'], 22),
  trEntry('cover', 'تغطية', 'حركة', 'ينزلق الجديد فوق القديم الثابت', ['تغطية', 'فوق'], 18),
  trEntry('uncover', 'كشف بانزلاق', 'حركة', 'ينزلق القديم كاشفاً الجديد تحته', ['كشف', 'تحت'], 18),
  trEntry('whip-pan', 'مسحة سريعة', 'طاقة', 'حركة كاميرا خاطفة مع ضباب حركة', ['سريع', 'كاميرا', 'طاقة'], 12),
  trEntry('spin-zoom', 'دوران وزووم', 'طاقة', 'يدور الجديد مكبراً حتى يستقر', ['دوران', 'زووم', 'طاقة'], 22),
  trEntry('blur-dissolve', 'مزج ضبابي', 'سينمائية', 'يمتزج عبر ضبابية ناعمة', ['ضباب', 'مزج', 'حلم'], 24),
  trEntry('glitch-cut', 'قطع رقمي', 'طاقة', 'تشويش رقمي قصير عند القطع', ['تشويش', 'رقمي', 'تقنية'], 12),
  trEntry('flash', 'ومضة', 'طاقة', 'ومضة بيضاء قصيرة بين المقطعين', ['ومضة', 'فلاش'], 12, 'right', false),
  trEntry('page-turn', 'قلب صفحة', 'أشكال', 'ينقلب الجديد كصفحة كتاب', ['صفحة', 'كتاب'], 24),
  trEntry('cube-rotate', 'مكعب دوّار', 'أشكال', 'يدور المقطعان كوجهي مكعب', ['مكعب', 'ثلاثي'], 24),
  trEntry('diagonal-wipe', 'مسح قطري', 'حركة', 'يكشف بحافة قطرية مائلة', ['قطري', 'مائل'], 20),
  trEntry('blinds', 'شرائح', 'أشكال', 'ينكشف عبر شرائح عمودية', ['شرائح', 'ستارة'], 24),
  trEntry('mosaic-dissolve', 'فسيفساء', 'أشكال', 'تظهر خلايا فسيفسائية تباعاً', ['فسيفساء', 'خلايا'], 24),
  trEntry('zoom-blur', 'زووم ضبابي', 'سينمائية', 'اندفاع زووم مع ضبابية', ['زووم', 'ضباب', 'اندفاع'], 18),
  trEntry('dip-color', 'غمس لوني', 'أساسية', 'يخفت للون نيلي عميق ثم يظهر الجديد', ['لون', 'نيلي', 'فاصل'], 20, 'right', false),
  trEntry('split-reveal', 'كشف منقسم', 'أشكال', 'ينكشف من الجانبين نحو المنتصف', ['منقسم', 'جانبان'], 22),
];

const matches = (query: string, fields: string[]): boolean => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => f.toLowerCase().includes(q));
};

export function searchAnimations(query: string): AnimationCatalogEntry[] {
  return ANIMATION_CATALOG.filter((e) => matches(query, [e.preset, e.nameAr, e.category, ...e.keywords]));
}
export function searchTransitions(query: string): TransitionCatalogEntry[] {
  return TRANSITION_CATALOG.filter((e) => matches(query, [e.type, e.nameAr, e.category, ...e.keywords]));
}
export function animationCatalogEntry(preset: AnimationPreset): AnimationCatalogEntry | undefined {
  return ANIMATION_CATALOG.find((e) => e.preset === preset);
}
export function transitionCatalogEntry(type: TransitionType): TransitionCatalogEntry | undefined {
  return TRANSITION_CATALOG.find((e) => e.type === type);
}

/** Smart one-click defaults from the catalog. */
export function smartTransition(type: TransitionType): TransitionIn {
  const e = transitionCatalogEntry(type);
  return {
    type,
    durationFrames: e?.defaultDurationFrames ?? 15,
    direction: e?.defaultDirection ?? 'right',
  };
}
export function smartAnimation(preset: AnimationPreset): ClipAnimation {
  const e = animationCatalogEntry(preset);
  const duration = e?.defaultDurationFrames ?? 15;
  return {
    in: { preset, durationFrames: duration, easing: e?.defaultEasing ?? 'ease-out' },
    out: { preset: 'fade', durationFrames: Math.min(12, duration), easing: 'ease-in' },
  };
}

// ---------------------------------------------------------------- animation

export interface AnimationState {
  opacityMul: number;
  /** Offset as a fraction of sequence width/height. */
  offsetX: number;
  offsetY: number;
  scaleMul: number;
  /** 5.1 fields (identity defaults keep older consumers compatible). */
  scaleXMul: number;
  rotationDeg: number;
  /** Blur radius in px at 1080p reference height. */
  blurPx: number;
  skewXDeg: number;
  /** Extra letter spacing in em (tracking preset). */
  letterSpacingEm: number;
  /** 0..1 glow strength for a shadow/outer-glow pass. */
  glowStrength: number;
  /** Word/line reveal progress 0..1, or null when not revealing. */
  reveal: { mode: 'words' | 'lines'; progress: number } | null;
  /** 5.1 typewriter char reveal 0..1 (separate field so scene.ts, which
   *  only knows words/lines, keeps compiling until integration). */
  charReveal: number | null;
}

const IDENTITY: AnimationState = {
  opacityMul: 1, offsetX: 0, offsetY: 0, scaleMul: 1, scaleXMul: 1,
  rotationDeg: 0, blurPx: 0, skewXDeg: 0, letterSpacingEm: 0, glowStrength: 0,
  reveal: null, charReveal: null,
};

function sideState(preset: AnimationPreset, eased: number, entering: boolean): AnimationState {
  // eased: 0 at the clip edge, 1 fully settled. For exit we pass
  // (1 - progress) so the same shapes run in reverse.
  const t = clamp01(eased);
  const k = 1 - t;
  switch (preset) {
    case 'fade': return { ...IDENTITY, opacityMul: t };
    case 'slide': return { ...IDENTITY, opacityMul: t, offsetX: (entering ? 0.35 : -0.35) * k };
    case 'rise': return { ...IDENTITY, opacityMul: t, offsetY: 0.18 * k };
    case 'scale': return { ...IDENTITY, opacityMul: t, scaleMul: 0.6 + 0.4 * t };
    case 'words': return { ...IDENTITY, reveal: { mode: 'words', progress: t } };
    case 'lines': return { ...IDENTITY, reveal: { mode: 'lines', progress: t } };
    case 'drop':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 2),
        offsetY: -0.22 * (1 - easeOutBounce(t)),
      };
    case 'bounce':
      return { ...IDENTITY, opacityMul: Math.min(1, t * 2), offsetY: 0.16 * (1 - easeOutBounce(t)) };
    case 'pop':
      return { ...IDENTITY, opacityMul: Math.min(1, t * 2.5), scaleMul: 0.5 + 0.5 * easeOutBack(t) };
    case 'spin':
      return {
        ...IDENTITY, opacityMul: t, rotationDeg: (entering ? -90 : 90) * k * k,
        scaleMul: 0.7 + 0.3 * easeOutCubic(t),
      };
    case 'blur-in':
      return { ...IDENTITY, opacityMul: t, blurPx: 24 * k, scaleMul: 1.06 - 0.06 * t };
    case 'typewriter':
      return { ...IDENTITY, charReveal: t };
    case 'wave':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 2),
        offsetY: Math.sin(t * Math.PI * 2) * 0.02 * k,
        rotationDeg: Math.sin(t * Math.PI * 2) * 2.5 * k,
      };
    case 'swing':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 2),
        rotationDeg: 14 * k * Math.sin(k * Math.PI * 1.5),
      };
    case 'zoom-out':
      return { ...IDENTITY, opacityMul: t, scaleMul: 1.6 - 0.6 * easeOutCubic(t) };
    case 'slide-left':
      return { ...IDENTITY, opacityMul: t, offsetX: -0.35 * k };
    case 'slide-right':
      return { ...IDENTITY, opacityMul: t, offsetX: 0.35 * k };
    case 'flip':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 2),
        scaleXMul: Math.max(0.02, Math.sin((t * Math.PI) / 2)),
        skewXDeg: 8 * k,
      };
    case 'elastic':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 2.5),
        scaleMul: 0.6 + 0.4 * easeOutElastic(t),
      };
    case 'shake':
      return {
        ...IDENTITY, opacityMul: Math.min(1, t * 3),
        offsetX: Math.sin(t * Math.PI * 10) * 0.012 * k,
      };
    case 'glow':
      return {
        ...IDENTITY, opacityMul: t, glowStrength: Math.sin(t * Math.PI),
        scaleMul: 0.96 + 0.04 * t,
      };
    case 'tracking':
      return {
        ...IDENTITY, opacityMul: t, letterSpacingEm: 0.35 * k, blurPx: 6 * k,
      };
    default: return IDENTITY;
  }
}

/**
 * Evaluate entrance/exit animation for a clip at `frameInClip` (0-based)
 * of `durationFrames`. Outside both windows the identity is returned.
 * When windows overlap the stronger (smaller opacity / reveal) wins.
 * With reducedMotion every preset collapses to a plain fade.
 */
const nz = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : v);

export function evaluateAnimation(
  animation: ClipAnimation | undefined, frameInClip: number, durationFrames: number,
  options: MotionOptions = {},
): AnimationState {
  const state = evaluateAnimationRaw(animation, frameInClip, durationFrames, options);
  return {
    ...state, offsetX: nz(state.offsetX), offsetY: nz(state.offsetY),
    rotationDeg: nz(state.rotationDeg), skewXDeg: nz(state.skewXDeg),
    blurPx: nz(state.blurPx), glowStrength: nz(state.glowStrength),
  };
}

function evaluateAnimationRaw(
  animation: ClipAnimation | undefined, frameInClip: number, durationFrames: number,
  options: MotionOptions = {},
): AnimationState {
  if (!animation || durationFrames <= 0) return IDENTITY;
  const presetOf = (p: AnimationPreset): AnimationPreset => (options.reducedMotion ? 'fade' : p);
  let result: AnimationState = IDENTITY;
  const inn = animation.in;
  if (inn.preset !== 'none' && inn.durationFrames > 0 && frameInClip < inn.durationFrames) {
    result = sideState(
      presetOf(inn.preset), applyEasing(inn.easing, frameInClip / inn.durationFrames), true,
    );
  }
  const out = animation.out;
  const outStart = durationFrames - out.durationFrames;
  if (out.preset !== 'none' && out.durationFrames > 0 && frameInClip >= outStart) {
    const progress = (frameInClip - outStart) / out.durationFrames;
    const exit = sideState(presetOf(out.preset), 1 - applyEasing(out.easing, progress), false);
    result = {
      opacityMul: Math.min(result.opacityMul, exit.opacityMul),
      offsetX: result.offsetX + exit.offsetX,
      offsetY: result.offsetY + exit.offsetY,
      scaleMul: result.scaleMul * exit.scaleMul,
      scaleXMul: result.scaleXMul * exit.scaleXMul,
      rotationDeg: result.rotationDeg + exit.rotationDeg,
      blurPx: Math.max(result.blurPx, exit.blurPx),
      skewXDeg: result.skewXDeg + exit.skewXDeg,
      letterSpacingEm: Math.max(result.letterSpacingEm, exit.letterSpacingEm),
      glowStrength: Math.max(result.glowStrength, exit.glowStrength),
      reveal: exit.reveal && (!result.reveal || exit.reveal.progress < result.reveal.progress)
        ? exit.reveal : result.reveal,
      charReveal: exit.charReveal !== null
        && (result.charReveal === null || exit.charReveal < result.charReveal)
        ? exit.charReveal : result.charReveal,
    };
  }
  return result;
}

// ---------------------------------------------------------------- transitions

export interface ClipRect { x0: number; y0: number; x1: number; y1: number; }

export interface TransitionState {
  inOpacity: number;
  outOpacity: number;
  /** Offsets as fractions of sequence width/height. */
  inOffsetX: number;
  inOffsetY: number;
  outOffsetX: number;
  outOffsetY: number;
  inScaleMul: number;
  outScaleMul: number;
  /** Reveal rect for the incoming layer, fractions of the frame. */
  inClipRect: ClipRect | null;
  /** Solid color layer to paint between outgoing and incoming, if any. */
  underlayColor: string | null;
  /** 5.1 fields (identity defaults keep older consumers compatible). */
  inScaleXMul: number;
  outScaleXMul: number;
  inRotationDeg: number;
  outRotationDeg: number;
  /** Blur radius in px at 1080p reference height. */
  inBlurPx: number;
  outBlurPx: number;
  inSkewXDeg: number;
  outSkewXDeg: number;
  /** Circular reveal (center + radius, fractions; radius in frame-width units). */
  inClipCircle: { cx: number; cy: number; r: number } | null;
  /** Polygonal reveal, points in frame fractions. */
  inClipPolygon: { x: number; y: number }[] | null;
  /** Multi-rect reveal (blinds / mosaic / split). */
  inClipRects: ClipRect[] | null;
  underlayOpacity: number;
}

const dirVector = (d: TransitionDirection): { x: number; y: number } => ({
  left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 },
}[d]);

/** Deterministic 0..1 hash for mosaic cell ordering. */
const cellHash = (i: number): number => {
  let h = (i + 1) * 2654435761 % 4294967296;
  h = (h ^ (h >> 13)) * 1274126177 % 4294967296;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
};

/**
 * Transition state at progress p (0 = fully outgoing, 1 = fully incoming).
 * Direction is the direction the incoming image travels / the wipe edge
 * moves: 'right' means the new clip enters from the left moving right,
 * revealing left-to-right. Every type is exactly identity for the
 * incoming clip at p=1 and hides it (opacity/clip/off-frame) at p=0.
 * With reducedMotion every type collapses to a cross-dissolve.
 */
export function evaluateTransition(
  transition: TransitionIn, progress: number, options: MotionOptions = {},
): TransitionState {
  const state = evaluateTransitionRaw(transition, progress, options);
  return {
    ...state,
    inOffsetX: nz(state.inOffsetX), inOffsetY: nz(state.inOffsetY),
    outOffsetX: nz(state.outOffsetX), outOffsetY: nz(state.outOffsetY),
    inRotationDeg: nz(state.inRotationDeg), outRotationDeg: nz(state.outRotationDeg),
    inBlurPx: nz(state.inBlurPx), outBlurPx: nz(state.outBlurPx),
    inSkewXDeg: nz(state.inSkewXDeg), outSkewXDeg: nz(state.outSkewXDeg),
  };
}

function evaluateTransitionRaw(
  transition: TransitionIn, progress: number, options: MotionOptions = {},
): TransitionState {
  const p = clamp01(progress);
  const base: TransitionState = {
    inOpacity: 1, outOpacity: 1,
    inOffsetX: 0, inOffsetY: 0, outOffsetX: 0, outOffsetY: 0,
    inScaleMul: 1, outScaleMul: 1, inClipRect: null, underlayColor: null,
    inScaleXMul: 1, outScaleXMul: 1, inRotationDeg: 0, outRotationDeg: 0,
    inBlurPx: 0, outBlurPx: 0, inSkewXDeg: 0, outSkewXDeg: 0,
    inClipCircle: null, inClipPolygon: null, inClipRects: null, underlayOpacity: 1,
  };
  const type = options.reducedMotion ? 'cross-dissolve' : transition.type;
  const v = dirVector(transition.direction);
  const e = easeInOutCubic(p); // smooth progress for the 5.1 types
  const horizontal = transition.direction === 'left' || transition.direction === 'right';
  switch (type) {
    case 'cross-dissolve':
      return { ...base, inOpacity: p };
    case 'fade-black':
    case 'fade-white':
    case 'dip-color': {
      const underlayColor = type === 'fade-black' ? '#000000'
        : type === 'fade-white' ? '#ffffff' : '#312e81';
      if (p < 0.5) return { ...base, outOpacity: 1 - p * 2, inOpacity: 0, underlayColor };
      return { ...base, outOpacity: 0, inOpacity: (p - 0.5) * 2, underlayColor };
    }
    case 'wipe': {
      const rect = { x0: 0, y0: 0, x1: 1, y1: 1 };
      if (transition.direction === 'right') rect.x1 = p;
      else if (transition.direction === 'left') rect.x0 = 1 - p;
      else if (transition.direction === 'down') rect.y1 = p;
      else rect.y0 = 1 - p;
      return { ...base, inClipRect: rect };
    }
    case 'slide':
      return {
        ...base,
        inOffsetX: -v.x * (1 - p), inOffsetY: -v.y * (1 - p),
        outOffsetX: v.x * p, outOffsetY: v.y * p,
      };
    case 'zoom':
      return {
        ...base,
        inOpacity: p, inScaleMul: 0.55 + 0.45 * p,
        outOpacity: 1 - p, outScaleMul: 1 + 0.25 * p,
      };
    case 'iris-circle':
      return { ...base, inClipCircle: { cx: 0.5, cy: 0.5, r: e * 0.85 } };
    case 'iris-diamond': {
      const r = e;
      return {
        ...base,
        inClipPolygon: [
          { x: 0.5, y: 0.5 - r }, { x: 0.5 + r, y: 0.5 },
          { x: 0.5, y: 0.5 + r }, { x: 0.5 - r, y: 0.5 },
        ],
      };
    }
    case 'barn-door': {
      const half = e / 2;
      const rect = horizontal
        ? { x0: 0.5 - half, y0: 0, x1: 0.5 + half, y1: 1 }
        : { x0: 0, y0: 0.5 - half, x1: 1, y1: 0.5 + half };
      return { ...base, inClipRect: rect };
    }
    case 'cover':
      return { ...base, inOffsetX: -v.x * (1 - e), inOffsetY: -v.y * (1 - e) };
    case 'uncover': {
      // Outgoing slides away; incoming is clipped to the revealed strip so
      // the pair always covers the frame (outgoing paints under incoming).
      const rect = { x0: 0, y0: 0, x1: 1, y1: 1 };
      if (transition.direction === 'right') rect.x1 = e;
      else if (transition.direction === 'left') rect.x0 = 1 - e;
      else if (transition.direction === 'down') rect.y1 = e;
      else rect.y0 = 1 - e;
      return {
        ...base, inClipRect: rect,
        outOffsetX: v.x * e, outOffsetY: v.y * e,
      };
    }
    case 'whip-pan': {
      const blur = Math.sin(p * Math.PI) * 28;
      return {
        ...base,
        inOffsetX: -v.x * (1 - e), inOffsetY: -v.y * (1 - e),
        outOffsetX: v.x * e, outOffsetY: v.y * e,
        inBlurPx: blur, outBlurPx: blur,
        inScaleMul: 1 + 0.05 * Math.sin(p * Math.PI),
        outScaleMul: 1 + 0.05 * Math.sin(p * Math.PI),
      };
    }
    case 'spin-zoom':
      return {
        ...base,
        inOpacity: p, inRotationDeg: -90 * (1 - e) ** 2, inScaleMul: 0.5 + 0.5 * e,
        outOpacity: 1 - p, outRotationDeg: 45 * e * e, outScaleMul: 1 + 0.3 * e,
      };
    case 'blur-dissolve':
      return {
        ...base, inOpacity: p, inBlurPx: 24 * (1 - p),
        outOpacity: 1 - p * 0.5, outBlurPx: 24 * p,
      };
    case 'glitch-cut': {
      if (p >= 1) return base;
      const stepped = Math.floor(p * 4) / 4;
      const jitter = Math.sin(p * 127.1) * 0.02 * (1 - p);
      return {
        ...base,
        inOpacity: stepped, inOffsetX: jitter, inSkewXDeg: Math.sin(p * 311.7) * 6 * (1 - p),
        outOpacity: 1 - stepped, outOffsetX: -jitter,
      };
    }
    case 'flash':
      return {
        ...base, inOpacity: p, outOpacity: 1 - p,
        underlayColor: '#ffffff', underlayOpacity: Math.sin(p * Math.PI),
      };
    case 'page-turn': {
      const rect = horizontal
        ? { x0: transition.direction === 'right' ? 0 : 1 - e, y0: 0, x1: transition.direction === 'right' ? e : 1, y1: 1 }
        : { x0: 0, y0: transition.direction === 'down' ? 0 : 1 - e, x1: 1, y1: transition.direction === 'down' ? e : 1 };
      return {
        ...base, inClipRect: rect,
        inScaleXMul: horizontal ? 0.3 + 0.7 * e : 1,
        inSkewXDeg: horizontal ? -10 * (1 - e) : 0,
        underlayColor: '#000000', underlayOpacity: 0.25 * Math.sin(p * Math.PI),
      };
    }
    case 'cube-rotate': {
      const a = (e * Math.PI) / 2;
      return {
        ...base,
        inScaleXMul: Math.max(0.001, Math.sin(a)), inOffsetX: v.x * (1 - e) * 0.5,
        outScaleXMul: Math.max(0.001, Math.cos(a)), outOffsetX: -v.x * e * 0.5,
        outOpacity: e >= 1 ? 0 : 1,
      };
    }
    case 'diagonal-wipe': {
      // Half-plane x + y <= 2e intersected with the unit square.
      const s = 2 * e;
      const poly = s <= 1
        ? [{ x: 0, y: 0 }, { x: s, y: 0 }, { x: 0, y: s }]
        : [
          { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: s - 1 },
          { x: s - 1, y: 1 }, { x: 0, y: 1 },
        ];
      return { ...base, inClipPolygon: poly };
    }
    case 'blinds': {
      const strips = 6;
      const rects: ClipRect[] = [];
      for (let i = 0; i < strips; i++) {
        if (horizontal) {
          rects.push({ x0: i / strips, y0: 0, x1: (i + e) / strips, y1: 1 });
        } else {
          rects.push({ x0: 0, y0: i / strips, x1: 1, y1: (i + e) / strips });
        }
      }
      return { ...base, inClipRects: rects };
    }
    case 'mosaic-dissolve': {
      const cols = 8; const rows = 5;
      const rects: ClipRect[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (cellHash(r * cols + c) < p) {
            rects.push({ x0: c / cols, y0: r / rows, x1: (c + 1) / cols, y1: (r + 1) / rows });
          }
        }
      }
      return { ...base, inClipRects: rects };
    }
    case 'zoom-blur':
      return {
        ...base,
        inOpacity: p, inScaleMul: 1.8 - 0.8 * e, inBlurPx: 30 * (1 - p),
        outOpacity: 1 - p, outScaleMul: 1 + 0.2 * e, outBlurPx: 20 * p,
      };
    case 'split-reveal': {
      const half = e / 2;
      const rects: ClipRect[] = horizontal
        ? [
          { x0: 0, y0: 0, x1: half, y1: 1 },
          { x0: 1 - half, y0: 0, x1: 1, y1: 1 },
        ]
        : [
          { x0: 0, y0: 0, x1: 1, y1: half },
          { x0: 0, y0: 1 - half, x1: 1, y1: 1 },
        ];
      return { ...base, inClipRects: rects };
    }
    default:
      return base;
  }
}

/** Whether this transition needs an adjacent outgoing clip to look right. */
export function transitionNeedsPrevious(transition: TransitionIn): boolean {
  return transitionCatalogEntry(transition.type)?.needsPrevious ?? true;
}

// ---------------------------------------------------------------- text layout

/**
 * Wrap text into lines fitting `maxWidth`, measuring with `measure`.
 * Explicit newlines are preserved; long words that alone exceed the width
 * are hard-broken by grapheme clusters (Intl.Segmenter when available) so
 * Arabic letter joining inside a word is never split by the word wrapper.
 */
export function wrapTextLines(
  text: string, maxWidth: number, measure: (s: string) => number,
): string[] {
  if (!(maxWidth > 0)) return text.split('\n');
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (paragraph.trim() === '') { lines.push(''); continue; }
    const words = paragraph.split(/(\s+)/).filter((w) => w.length > 0);
    let line = '';
    const pushLine = () => { if (line.trim() !== '') lines.push(line.trim()); line = ''; };
    for (const word of words) {
      if (/^\s+$/.test(word)) {
        if (line && measure(line + ' ') <= maxWidth) line += ' ';
        continue;
      }
      const candidate = line ? `${line}${line.endsWith(' ') ? '' : ' '}${word}` : word;
      if (measure(candidate) <= maxWidth) { line = candidate; continue; }
      pushLine();
      if (measure(word) <= maxWidth) { line = word; continue; }
      // Single word wider than the box: break by grapheme clusters.
      const clusters = graphemes(word);
      let chunk = '';
      for (const g of clusters) {
        if (chunk && measure(chunk + g) > maxWidth) { lines.push(chunk); chunk = g; }
        else chunk += g;
      }
      line = chunk;
    }
    pushLine();
  }
  return lines.length > 0 ? lines : [''];
}

export function graphemes(text: string): string[] {
  const Segmenter = (Intl as unknown as {
    Segmenter?: new (locale: string, opts: { granularity: string }) => {
      segment(s: string): Iterable<{ segment: string }>;
    };
  }).Segmenter;
  if (Segmenter) {
    return [...new Segmenter('ar', { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  }
  return [...text];
}

/** Number of words/lines/chars visible at reveal progress (at least 1 when > 0). */
export function revealCount(total: number, progress: number): number {
  if (total <= 0) return 0;
  if (progress >= 1) return total;
  if (progress <= 0) return 0;
  return Math.max(1, Math.ceil(total * progress));
}
