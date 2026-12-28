/**
 * YOUS-PRO Studio 5.1 content library — pure data + math, no I/O, no DOM.
 *
 * Motion elements (charts/counters/routes), procedural VFX, procedural
 * backgrounds, emoji/social symbols, split-screen layouts, Ken Burns
 * plans, an auto-montage planner and blend-mode math. Everything here is
 * deterministic (seeded) and renderer-agnostic: geometry is returned in
 * relative 0..1 frame fractions (or px where stated) so Canvas2D, WebGL
 * and the exporter can all paint the same result.
 *
 * Quality bar (5.1): every preset carries designed defaults (sizes,
 * colors, timings) that look right with one click, Arabic catalog
 * metadata (category + keywords) for search/lazy UI, lightweight preview
 * data for live cards, and reduced-motion paths that still the movement
 * without hiding the content. No bundled or protected assets: emoji are
 * Unicode text glyphs, social symbols are generic drawn shapes, and the
 * only shape library remains the user's Word_Shapes_2 stickers.
 *
 * Integration notes for the coordinator are in the 5.1 content report;
 * in short: model.ts unions were widened minimally (BlendMode,
 * AnimationPreset, TransitionType) — validate.ts allow-lists, scene.ts
 * layer kinds and the compositor still need to learn the new values.
 */
import type { BlendMode, TransitionIn } from './model.js';
import { easeOutCubic, type MotionOptions } from './effects.js';

export class ContentError extends Error {
  readonly code = 'CONTENT51';
  constructor(message: string) { super(message); this.name = 'ContentError'; }
}
function fail(msg: string): never { throw new ContentError(msg); }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const isHexColor = (v: unknown): v is string => typeof v === 'string' && COLOR_RE.test(v);

function reqFinite(v: unknown, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${label} يجب أن يكون رقماً منتهياً`);
  return v;
}
function reqString(v: unknown, label: string, max = 256): string {
  if (typeof v !== 'string' || v.length > max || v.includes('\0')) fail(`${label} غير صالح`);
  return v;
}
function reqColor(v: unknown, label: string): string {
  if (!isHexColor(v)) fail(`${label} يجب أن يكون لوناً بصيغة #rrggbb`);
  return (v as string).toLowerCase();
}

/** Deterministic PRNG (mulberry32) — same seed, same picture, every render. */
export function seededRandom(seed: number): () => number {
  let a = (Math.floor(Math.abs(seed)) || 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- blend math

export interface BlendCatalogEntry {
  mode: BlendMode; nameAr: string; description: string; keywords: string[];
}
export const BLEND_CATALOG: readonly BlendCatalogEntry[] = [
  { mode: 'normal', nameAr: 'عادي', description: 'يغطي ما تحته بشفافيته فقط', keywords: ['عادي'] },
  { mode: 'multiply', nameAr: 'ضرب', description: 'يغمّق: مثالي للظلال والورق', keywords: ['تغميق', 'ظل'] },
  { mode: 'screen', nameAr: 'شاشة', description: 'يفتّح: مثالي للتوهج والنار', keywords: ['تفتيح', 'توهج'] },
  { mode: 'overlay', nameAr: 'تراكب', description: 'تباين: يغمّق الداكن ويفتّح الفاتح', keywords: ['تباين'] },
  { mode: 'darken', nameAr: 'الأدكن', description: 'يأخذ الأدكن من الطبقتين', keywords: ['داكن'] },
  { mode: 'lighten', nameAr: 'الأفتح', description: 'يأخذ الأفتح من الطبقتين', keywords: ['فاتح'] },
  { mode: 'soft-light', nameAr: 'ضوء ناعم', description: 'تراكب لطيف منخفض التباين', keywords: ['ناعم', 'لطيف'] },
  { mode: 'hard-light', nameAr: 'ضوء قاسٍ', description: 'تراكب قوي عالي التباين', keywords: ['قوي', 'تباين'] },
  { mode: 'difference', nameAr: 'فرق', description: 'الفرق المطلق بين الطبقتين', keywords: ['فرق', 'عكس'] },
  { mode: 'exclusion', nameAr: 'استبعاد', description: 'فرق أنعم بتباين أقل', keywords: ['فرق', 'ناعم'] },
  { mode: 'color-dodge', nameAr: 'تفادي لوني', description: 'تفتيح شديد نحو الأبيض', keywords: ['تفتيح', 'أبيض'] },
  { mode: 'color-burn', nameAr: 'حرق لوني', description: 'تغميق شديد نحو الأسود', keywords: ['تغميق', 'أسود'] },
];

/** Blend one channel; dst/src/result are 0..1. Matches CSS blend formulas. */
export function blendChannel(mode: BlendMode, dst: number, src: number): number {
  const a = clamp01(dst); const b = clamp01(src);
  switch (mode) {
    case 'multiply': return a * b;
    case 'screen': return 1 - (1 - a) * (1 - b);
    case 'overlay': return a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 'darken': return Math.min(a, b);
    case 'lighten': return Math.max(a, b);
    case 'soft-light':
      return b <= 0.5
        ? a - (1 - 2 * b) * a * (1 - a)
        : a + (2 * b - 1) * (Math.sqrt(a) - a);
    case 'hard-light': return b < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case 'difference': return Math.abs(a - b);
    case 'exclusion': return a + b - 2 * a * b;
    case 'color-dodge': return b >= 1 ? 1 : Math.min(1, a / (1 - b));
    case 'color-burn': return b <= 0 ? 0 : 1 - Math.min(1, (1 - a) / b);
    default: return b;
  }
}

export interface RgbPixel { r: number; g: number; b: number; }

/**
 * Blend src over dst with opacity (channels 0..255). Coordinator: scene.ts
 * blendPixel can delegate here once it learns the widened BlendMode union.
 */
export function blendPixel51(
  dst: RgbPixel, src: RgbPixel, mode: BlendMode, opacity: number,
): RgbPixel {
  const t = clamp01(opacity);
  const mix = (d: number, s: number): number =>
    clamp(d + (blendChannel(mode, d / 255, s / 255) * 255 - d) * t, 0, 255);
  return { r: mix(dst.r, src.r), g: mix(dst.g, src.g), b: mix(dst.b, src.b) };
}

// ---------------------------------------------------------------- motion

export type MotionKind = 'bar' | 'line' | 'pie' | 'counter' | 'progress' | 'route' | 'stat';

export interface RoutePoint { x: number; y: number; label: string; }

export interface MotionStyle {
  kind: MotionKind;
  title: string;
  subtitle: string;
  /** Category labels (Arabic). For counter/progress/stat only labels[0] shows. */
  labels: string[];
  values: number[];
  /** One color per value; cycles when shorter. */
  colors: string[];
  /** Element box in sequence px. */
  width: number;
  height: number;
  animate: boolean;
  /** Suffix after numbers, e.g. '٪' or ' ر.س'. */
  unit: string;
  decimals: number;
  backgroundColor: string;
  backgroundOpacity: number;
  textColor: string;
  fontSize: number;
  /** Route waypoints in 0..1 box fractions (kind 'route'). */
  routePoints: RoutePoint[];
  cornerRadius: number;
}

export const MOTION_PALETTE: readonly string[] = [
  '#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6', '#06b6d4', '#ec4899', '#84cc16',
];

const MOTION_SAMPLES: Record<MotionKind, Partial<MotionStyle>> = {
  bar: {
    title: 'مبيعات الأشهر', subtitle: 'بالألف ريال',
    labels: ['يناير', 'فبراير', 'مارس', 'أبريل'], values: [42, 68, 55, 90], unit: '',
  },
  line: {
    title: 'نمو المتابعين', subtitle: 'آخر ستة أشهر',
    labels: ['يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
    values: [12, 19, 17, 28, 34, 47], unit: ' ألف',
  },
  pie: {
    title: 'مصادر الزيارات', subtitle: 'توزيع المنصات',
    labels: ['بحث', 'اجتماعي', 'مباشر', 'أخرى'], values: [45, 30, 15, 10], unit: '٪',
  },
  counter: {
    title: 'مشترك جديد', subtitle: 'هذا العام', labels: ['مشترك'], values: [125000], unit: '',
  },
  progress: {
    title: 'اكتمال المشروع', subtitle: 'المرحلة الحالية', labels: ['التقدم'], values: [72], unit: '٪',
  },
  route: {
    title: 'مسار الرحلة', subtitle: 'من الرياض إلى جدة', labels: [], values: [],
    routePoints: [
      { x: 0.12, y: 0.78, label: 'الرياض' }, { x: 0.38, y: 0.45, label: 'الطائف' },
      { x: 0.62, y: 0.58, label: 'مكة' }, { x: 0.88, y: 0.3, label: 'جدة' },
    ],
  },
  stat: {
    title: 'نسبة رضا العملاء', subtitle: 'استبيان 2026', labels: ['رضا العملاء'],
    values: [94], unit: '٪',
  },
};

/** Designed one-click defaults per kind (sample Arabic data included). */
export function defaultMotionStyle(kind: MotionKind): MotionStyle {
  const sample = MOTION_SAMPLES[kind];
  return {
    kind,
    title: sample.title ?? 'عنصر موشن',
    subtitle: sample.subtitle ?? '',
    labels: [...(sample.labels ?? [])],
    values: [...(sample.values ?? [])],
    colors: [...MOTION_PALETTE],
    width: kind === 'counter' || kind === 'stat' ? 760 : 1100,
    height: kind === 'progress' ? 360 : kind === 'counter' || kind === 'stat' ? 460 : 680,
    animate: true,
    unit: sample.unit ?? '',
    decimals: 0,
    backgroundColor: '#0f172a',
    backgroundOpacity: 0.88,
    textColor: '#ffffff',
    fontSize: 44,
    routePoints: (sample.routePoints ?? []).map((p) => ({ ...p })),
    cornerRadius: 28,
  };
}

const MOTION_KINDS: readonly MotionKind[] = ['bar', 'line', 'pie', 'counter', 'progress', 'route', 'stat'];

/**
 * Strictly validate unknown data as a MotionStyle and return a normalized
 * copy (colors lowercased, labels padded to values). Rejects corrupt data
 * instead of silently painting nonsense.
 */
export function validateMotionStyle(v: unknown): MotionStyle {
  if (!isRecord(v)) fail('نمط الموشن يجب أن يكون كائناً');
  const allowed = ['kind', 'title', 'subtitle', 'labels', 'values', 'colors', 'width', 'height',
    'animate', 'unit', 'decimals', 'backgroundColor', 'backgroundOpacity', 'textColor',
    'fontSize', 'routePoints', 'cornerRadius'];
  for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`حقل موشن مجهول: ${k}`);
  if (!MOTION_KINDS.includes(v.kind as MotionKind)) fail('نوع عنصر موشن غير مدعوم');
  const kind = v.kind as MotionKind;
  const d = defaultMotionStyle(kind);
  const labelsRaw = v.labels ?? d.labels;
  const valuesRaw = v.values ?? d.values;
  if (!Array.isArray(labelsRaw) || labelsRaw.length > 24) fail('تسميات الموشن غير صالحة');
  if (!Array.isArray(valuesRaw) || valuesRaw.length > 24) fail('قيم الموشن غير صالحة');
  const labels = labelsRaw.map((l, i) => reqString(l, `تسمية ${i}`, 80));
  const values = valuesRaw.map((x, i) => reqFinite(x, `قيمة ${i}`));
  if (kind !== 'route' && values.length === 0) fail('عنصر الموشن يحتاج قيمة واحدة على الأقل');
  if ((kind === 'bar' || kind === 'line' || kind === 'pie') && values.length < 2) {
    fail('الرسم البياني يحتاج قيمتين على الأقل');
  }
  if (kind === 'pie' && values.some((x) => x < 0)) fail('قيم الرسم الدائري لا تكون سالبة');
  if (kind === 'pie' && values.reduce((s, x) => s + x, 0) <= 0) fail('مجموع الرسم الدائري يجب أن يكون موجباً');
  while (labels.length < values.length) labels.push(`عنصر ${labels.length + 1}`);
  const colorsRaw = v.colors ?? d.colors;
  if (!Array.isArray(colorsRaw) || colorsRaw.length === 0 || colorsRaw.length > 24) {
    fail('ألوان الموشن غير صالحة');
  }
  const colors = colorsRaw.map((c, i) => reqColor(c, `لون ${i}`));
  const routeRaw = v.routePoints ?? d.routePoints;
  if (!Array.isArray(routeRaw) || routeRaw.length > 32) fail('نقاط المسار غير صالحة');
  const routePoints = routeRaw.map((p, i) => {
    if (!isRecord(p)) fail(`نقطة مسار ${i} غير صالحة`);
    const x = reqFinite(p.x, `نقطة مسار ${i}.x`); const y = reqFinite(p.y, `نقطة مسار ${i}.y`);
    if (x < 0 || x > 1 || y < 0 || y > 1) fail(`نقطة مسار ${i} خارج الصندوق`);
    return { x, y, label: reqString(p.label ?? '', `نقطة مسار ${i}.label`, 80) };
  });
  if (kind === 'route' && routePoints.length < 2) fail('المسار يحتاج نقطتين على الأقل');
  const num = (x: unknown, fallback: number, lo: number, hi: number, label: string): number => {
    const n = x === undefined ? fallback : reqFinite(x, label);
    if (n < lo || n > hi) fail(`${label} خارج النطاق ${lo}..${hi}`);
    return n;
  };
  if (v.animate !== undefined && typeof v.animate !== 'boolean') fail('animate يجب أن يكون منطقياً');
  return {
    kind,
    title: reqString(v.title ?? d.title, 'عنوان الموشن', 120),
    subtitle: reqString(v.subtitle ?? d.subtitle, 'عنوان فرعي', 160),
    labels: labels.slice(0, Math.max(values.length, labels.length)),
    values, colors,
    width: num(v.width, d.width, 120, 7680, 'عرض الموشن'),
    height: num(v.height, d.height, 100, 4320, 'ارتفاع الموشن'),
    animate: (v.animate as boolean | undefined) ?? d.animate,
    unit: reqString(v.unit ?? d.unit, 'وحدة الموشن', 24),
    decimals: Math.round(num(v.decimals, d.decimals, 0, 4, 'منازل عشرية')),
    backgroundColor: reqColor(v.backgroundColor ?? d.backgroundColor, 'لون خلفية الموشن'),
    backgroundOpacity: num(v.backgroundOpacity, d.backgroundOpacity, 0, 1, 'شفافية خلفية الموشن'),
    textColor: reqColor(v.textColor ?? d.textColor, 'لون نص الموشن'),
    fontSize: num(v.fontSize, d.fontSize, 12, 200, 'حجم خط الموشن'),
    routePoints,
    cornerRadius: num(v.cornerRadius, d.cornerRadius, 0, 200, 'استدارة زوايا الموشن'),
  };
}

/** Lenient normalization for UI edits: fill defaults, clamp, never throw on shape. */
export function normalizeMotionStyle(input: Partial<MotionStyle> & { kind: MotionKind }): MotionStyle {
  const d = defaultMotionStyle(input.kind);
  const merged: MotionStyle = { ...d, ...input };
  merged.width = clamp(Number.isFinite(merged.width) ? merged.width : d.width, 120, 7680);
  merged.height = clamp(Number.isFinite(merged.height) ? merged.height : d.height, 100, 4320);
  merged.fontSize = clamp(Number.isFinite(merged.fontSize) ? merged.fontSize : d.fontSize, 12, 200);
  merged.backgroundOpacity = clamp01(
    Number.isFinite(merged.backgroundOpacity) ? merged.backgroundOpacity : d.backgroundOpacity);
  merged.decimals = clamp(Math.round(merged.decimals) || 0, 0, 4);
  merged.values = merged.values.filter((x) => Number.isFinite(x)).slice(0, 24);
  if (merged.kind !== 'route' && merged.values.length === 0) merged.values = [...d.values];
  merged.colors = merged.colors.filter(isHexColor).map((c) => c.toLowerCase());
  if (merged.colors.length === 0) merged.colors = [...MOTION_PALETTE];
  return validateMotionStyle(merged);
}

/** Grouped number with fixed decimals + unit, e.g. 125,000 / 72٪. */
export function formatMotionValue(value: number, decimals = 0, unit = ''): string {
  if (!Number.isFinite(value)) fail('قيمة غير منتهية للتنسيق');
  const fixed = Math.abs(value).toFixed(clamp(Math.round(decimals), 0, 4));
  const [int, frac] = fixed.split('.');
  const grouped = (int ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}${grouped}${frac ? `.${frac}` : ''}${unit}`;
}

export interface MotionBar {
  label: string; value: number; ratio: number; color: string;
  rect: { x: number; y: number; w: number; h: number }; displayValue: string;
}
export interface MotionSlice {
  label: string; value: number; ratio: number; color: string;
  startAngle: number; endAngle: number; displayValue: string;
}
export type MotionGeometry =
  | { kind: 'bar'; bars: MotionBar[]; maxValue: number }
  | { kind: 'line'; points: { x: number; y: number; label: string; value: number; displayValue: string }[];
      areaPolygon: { x: number; y: number }[]; color: string; minValue: number; maxValue: number }
  | { kind: 'pie'; slices: MotionSlice[]; total: number }
  | { kind: 'counter' | 'stat'; displayValue: string; value: number; label: string; ratio: number }
  | { kind: 'progress'; ratio: number; displayValue: string; label: string;
      trackRect: { x: number; y: number; w: number; h: number };
      fillRect: { x: number; y: number; w: number; h: number }; color: string }
  | { kind: 'route'; points: RoutePoint[]; drawnPoints: { x: number; y: number }[];
      marker: { x: number; y: number }; totalLength: number; drawnLength: number; color: string };

/**
 * Pure drawing geometry in 0..1 box fractions at animation progress.
 * Plot area reserves headroom for title (top 22%) and labels (bottom 14%)
 * so a renderer only paints. Reduced motion / animate=false => final state.
 */
export function motionGeometry(
  styleInput: MotionStyle, progress: number, options: MotionOptions = {},
): MotionGeometry {
  const style = validateMotionStyle(styleInput);
  if (!Number.isFinite(progress)) fail('تقدم الموشن غير منتهٍ');
  const raw = clamp01(progress);
  const t = !style.animate || options.reducedMotion ? 1 : easeOutCubic(raw);
  const colorAt = (i: number): string => style.colors[i % style.colors.length]!;
  const plot = { x: 0.08, y: 0.24, w: 0.84, h: 0.58 };
  switch (style.kind) {
    case 'bar': {
      const maxValue = Math.max(...style.values.map(Math.abs), 1e-9);
      const slot = plot.w / style.values.length;
      const bars = style.values.map((value, i) => {
        const ratio = Math.abs(value) / maxValue;
        const h = plot.h * ratio * t;
        return {
          label: style.labels[i] ?? '', value, ratio, color: colorAt(i),
          rect: { x: plot.x + slot * i + slot * 0.18, y: plot.y + plot.h - h, w: slot * 0.64, h },
          displayValue: formatMotionValue(value * t, style.decimals, style.unit),
        };
      });
      return { kind: 'bar', bars, maxValue };
    }
    case 'line': {
      const minValue = Math.min(...style.values);
      const maxValue = Math.max(...style.values);
      const span = Math.max(maxValue - minValue, 1e-9);
      const all = style.values.map((value, i) => ({
        x: plot.x + (plot.w * i) / (style.values.length - 1),
        y: plot.y + plot.h * (1 - (value - minValue) / span),
        label: style.labels[i] ?? '', value,
        displayValue: formatMotionValue(value, style.decimals, style.unit),
      }));
      // Reveal left-to-right: keep whole points up to t, interpolate the tip.
      const revealX = plot.x + plot.w * t;
      const points = all.filter((p) => p.x <= revealX + 1e-9);
      if (t > 0 && t < 1 && points.length < all.length) {
        const prev = points[points.length - 1] ?? all[0]!;
        const next = all[points.length]!;
        const f = next.x === prev.x ? 0 : (revealX - prev.x) / (next.x - prev.x);
        points.push({
          x: revealX, y: prev.y + (next.y - prev.y) * f,
          label: '', value: prev.value + (next.value - prev.value) * f, displayValue: '',
        });
      }
      const areaPolygon = points.length
        ? [...points.map((p) => ({ x: p.x, y: p.y })),
          { x: points[points.length - 1]!.x, y: plot.y + plot.h },
          { x: plot.x, y: plot.y + plot.h }]
        : [];
      return { kind: 'line', points, areaPolygon, color: colorAt(0), minValue, maxValue };
    }
    case 'pie': {
      const total = style.values.reduce((s, x) => s + x, 0);
      let angle = -Math.PI / 2;
      const slices = style.values.map((value, i) => {
        const ratio = value / total;
        const sweep = ratio * Math.PI * 2 * t;
        const slice: MotionSlice = {
          label: style.labels[i] ?? '', value, ratio, color: colorAt(i),
          startAngle: angle, endAngle: angle + sweep,
          displayValue: formatMotionValue(ratio * 100, style.decimals, '٪'),
        };
        angle += ratio * Math.PI * 2;
        return slice;
      });
      return { kind: 'pie', slices, total };
    }
    case 'counter':
    case 'stat': {
      const target = style.values[0]!;
      const value = target * t;
      return {
        kind: style.kind, value, ratio: t,
        label: style.labels[0] ?? style.title,
        displayValue: formatMotionValue(value, style.decimals, style.unit),
      };
    }
    case 'progress': {
      const target = clamp(style.values[0]!, 0, 100);
      const ratio = (target / 100) * t;
      const trackRect = { x: 0.1, y: 0.52, w: 0.8, h: 0.14 };
      return {
        kind: 'progress', ratio, label: style.labels[0] ?? style.title,
        displayValue: formatMotionValue(target * t, style.decimals, style.unit || '٪'),
        trackRect,
        fillRect: { ...trackRect, w: trackRect.w * ratio },
        color: colorAt(0),
      };
    }
    case 'route': {
      const pts = style.routePoints;
      const segLens: number[] = [];
      let totalLength = 0;
      for (let i = 1; i < pts.length; i++) {
        const len = Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y);
        segLens.push(len); totalLength += len;
      }
      const drawnLength = totalLength * t;
      if (t >= 1) {
        const all = pts.map((pt) => ({ x: pt.x, y: pt.y }));
        return {
          kind: 'route', points: pts.map((pt) => ({ ...pt })), drawnPoints: all,
          marker: { ...all[all.length - 1]! }, totalLength,
          drawnLength: totalLength, color: colorAt(0),
        };
      }
      const drawnPoints: { x: number; y: number }[] = [{ x: pts[0]!.x, y: pts[0]!.y }];
      let remaining = drawnLength;
      for (let i = 0; i < segLens.length && remaining > 0; i++) {
        const a = pts[i]!; const b = pts[i + 1]!; const len = segLens[i]!;
        if (remaining >= len) {
          drawnPoints.push({ x: b.x, y: b.y }); remaining -= len;
        } else {
          const f = len === 0 ? 0 : remaining / len;
          drawnPoints.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
          remaining = 0;
        }
      }
      const marker = drawnPoints[drawnPoints.length - 1]!;
      return {
        kind: 'route', points: pts.map((p) => ({ ...p })), drawnPoints,
        marker: { ...marker }, totalLength, drawnLength, color: colorAt(0),
      };
    }
    default: return fail('نوع موشن غير مدعوم');
  }
}

export interface MotionCatalogEntry {
  kind: MotionKind; nameAr: string; category: string; description: string;
  keywords: string[]; defaultDurationFrames: number;
  preview: { durationFrames: number; loop: boolean };
  style: MotionStyle;
}
const motionEntry = (
  kind: MotionKind, nameAr: string, description: string, keywords: string[],
  defaultDurationFrames: number,
): MotionCatalogEntry => ({
  kind, nameAr, category: 'موشن', description, keywords, defaultDurationFrames,
  preview: { durationFrames: 60, loop: true }, style: defaultMotionStyle(kind),
});
export const MOTION_CATALOG: readonly MotionCatalogEntry[] = [
  motionEntry('bar', 'رسم أعمدة', 'أعمدة متحركة لمقارنة القيم', ['أعمدة', 'مقارنة', 'إحصائيات'], 120),
  motionEntry('line', 'رسم خطي', 'خط نمو يُرسم تدريجياً', ['خط', 'نمو', 'اتجاه'], 150),
  motionEntry('pie', 'رسم دائري', 'شرائح نسب مئوية', ['دائري', 'نسب', 'توزيع'], 120),
  motionEntry('counter', 'عدّاد أرقام', 'رقم كبير يعدّ حتى الهدف', ['عداد', 'رقم', 'مشتركين'], 90),
  motionEntry('progress', 'شريط تقدم', 'نسبة إنجاز بشريط ممتلئ', ['تقدم', 'إنجاز', 'نسبة'], 90),
  motionEntry('route', 'مسار خريطة', 'خط مسار يُرسم بين نقاط موسومة', ['خريطة', 'مسار', 'رحلة'], 150),
  motionEntry('stat', 'بطاقة إحصائية', 'رقم بارز مع عنوانه', ['إحصائية', 'رقم', 'بطاقة'], 90),
];
export function searchMotion(query: string): MotionCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...MOTION_CATALOG];
  return MOTION_CATALOG.filter((e) =>
    [e.kind, e.nameAr, e.category, ...e.keywords].some((f) => f.toLowerCase().includes(q)));
}

// ---------------------------------------------------------------- VFX

export type VfxKind =
  | 'particles' | 'glow' | 'speed-lines' | 'light-leak'
  | 'film-grain' | 'confetti' | 'rain' | 'snow';

export interface VfxStyle {
  kind: VfxKind;
  /** Element count (bounded; grain uses it as density). */
  count: number;
  seed: number;
  color: string;
  secondaryColor: string;
  /** 0..1 overall strength (opacity/size multiplier). */
  intensity: number;
  /** Base element size as a fraction of frame height. */
  size: number;
  /** Motion speed multiplier (1 = designed default). */
  speed: number;
  opacity: number;
  /** Direction of travel in degrees (0 = right, 90 = down). */
  angleDeg: number;
}

const VFX_DEFAULTS: Record<VfxKind, Omit<VfxStyle, 'kind'>> = {
  particles: { count: 90, seed: 7, color: '#fbbf24', secondaryColor: '#ffffff', intensity: 0.8, size: 0.008, speed: 1, opacity: 0.9, angleDeg: -90 },
  glow: { count: 14, seed: 11, color: '#38bdf8', secondaryColor: '#818cf8', intensity: 0.55, size: 0.16, speed: 0.6, opacity: 0.5, angleDeg: 0 },
  'speed-lines': { count: 48, seed: 5, color: '#ffffff', secondaryColor: '#bae6fd', intensity: 0.85, size: 0.004, speed: 1.4, opacity: 0.85, angleDeg: 0 },
  'light-leak': { count: 6, seed: 3, color: '#f59e0b', secondaryColor: '#ef4444', intensity: 0.6, size: 0.42, speed: 0.5, opacity: 0.55, angleDeg: 20 },
  'film-grain': { count: 700, seed: 13, color: '#ffffff', secondaryColor: '#000000', intensity: 0.35, size: 0.0022, speed: 1, opacity: 0.5, angleDeg: 0 },
  confetti: { count: 120, seed: 9, color: '#ec4899', secondaryColor: '#22c55e', intensity: 0.95, size: 0.012, speed: 1, opacity: 1, angleDeg: 90 },
  rain: { count: 160, seed: 17, color: '#93c5fd', secondaryColor: '#dbeafe', intensity: 0.7, size: 0.003, speed: 1.6, opacity: 0.65, angleDeg: 100 },
  snow: { count: 130, seed: 19, color: '#ffffff', secondaryColor: '#e0f2fe', intensity: 0.85, size: 0.006, speed: 0.7, opacity: 0.95, angleDeg: 90 },
};
const VFX_KINDS = Object.keys(VFX_DEFAULTS) as VfxKind[];

export function defaultVfxStyle(kind: VfxKind): VfxStyle {
  return { kind, ...VFX_DEFAULTS[kind] };
}

export function validateVfxStyle(v: unknown): VfxStyle {
  if (!isRecord(v)) fail('نمط VFX يجب أن يكون كائناً');
  const allowed = ['kind', 'count', 'seed', 'color', 'secondaryColor', 'intensity',
    'size', 'speed', 'opacity', 'angleDeg'];
  for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`حقل VFX مجهول: ${k}`);
  if (!VFX_KINDS.includes(v.kind as VfxKind)) fail('نوع VFX غير مدعوم');
  const kind = v.kind as VfxKind;
  const d = defaultVfxStyle(kind);
  const num = (x: unknown, fallback: number, lo: number, hi: number, label: string): number => {
    const n = x === undefined ? fallback : reqFinite(x, label);
    if (n < lo || n > hi) fail(`${label} خارج النطاق ${lo}..${hi}`);
    return n;
  };
  const count = Math.round(num(v.count, d.count, 0, 2000, 'عدد عناصر VFX'));
  return {
    kind, count,
    seed: Math.round(num(v.seed, d.seed, 0, 1_000_000_000, 'بذرة VFX')),
    color: reqColor(v.color ?? d.color, 'لون VFX'),
    secondaryColor: reqColor(v.secondaryColor ?? d.secondaryColor, 'لون VFX الثانوي'),
    intensity: num(v.intensity, d.intensity, 0, 1, 'شدة VFX'),
    size: num(v.size, d.size, 0.0005, 1, 'حجم VFX'),
    speed: num(v.speed, d.speed, 0, 5, 'سرعة VFX'),
    opacity: num(v.opacity, d.opacity, 0, 1, 'شفافية VFX'),
    angleDeg: num(v.angleDeg, d.angleDeg, -360, 360, 'زاوية VFX'),
  };
}

export function normalizeVfxStyle(input: Partial<VfxStyle> & { kind: VfxKind }): VfxStyle {
  const d = defaultVfxStyle(input.kind);
  const m: VfxStyle = { ...d, ...input };
  m.count = clamp(Math.round(Number.isFinite(m.count) ? m.count : d.count), 0, 2000);
  m.intensity = clamp01(Number.isFinite(m.intensity) ? m.intensity : d.intensity);
  m.opacity = clamp01(Number.isFinite(m.opacity) ? m.opacity : d.opacity);
  m.size = clamp(Number.isFinite(m.size) ? m.size : d.size, 0.0005, 1);
  m.speed = clamp(Number.isFinite(m.speed) ? m.speed : d.speed, 0, 5);
  if (!isHexColor(m.color)) m.color = d.color;
  if (!isHexColor(m.secondaryColor)) m.secondaryColor = d.secondaryColor;
  return validateVfxStyle(m);
}

export interface VfxElement {
  shape: 'circle' | 'rect' | 'streak' | 'blob';
  /** Center in 0..1 frame fractions (may sit slightly off-frame). */
  x: number; y: number;
  /** Size as a fraction of frame height. */
  size: number;
  /** Streak length as a fraction of frame width (0 for non-streaks). */
  length: number;
  opacity: number;
  rotationDeg: number;
  color: string;
}

const wrap01 = (v: number): number => ((v % 1) + 1) % 1;

/**
 * Deterministic VFX elements at clip progress 0..1 (loop-friendly: motion
 * wraps). Same style+progress always yields the same elements, so preview
 * and export match frame-for-frame. Reduced motion freezes travel and
 * thins the field instead of removing the effect.
 */
export function generateVfxElements(
  styleInput: VfxStyle, progress: number, options: MotionOptions = {},
): VfxElement[] {
  const style = validateVfxStyle(styleInput);
  if (!Number.isFinite(progress)) fail('تقدم VFX غير منتهٍ');
  const p = clamp01(progress);
  const travel = options.reducedMotion ? 0 : p * style.speed;
  const count = options.reducedMotion ? Math.ceil(style.count / 3) : style.count;
  const rand = seededRandom(style.seed * 1000 + style.kind.length);
  const elements: VfxElement[] = [];
  const angle = (style.angleDeg * Math.PI) / 180;
  const vx = Math.cos(angle); const vy = Math.sin(angle);
  for (let i = 0; i < count; i++) {
    const rx = rand(); const ry = rand(); const rs = rand(); const ro = rand(); const rc = rand();
    const color = rc < 0.5 ? style.color : style.secondaryColor;
    const baseOpacity = style.opacity * style.intensity * (0.35 + 0.65 * ro);
    const size = style.size * (0.5 + rs) * (0.6 + 0.4 * style.intensity);
    let el: VfxElement = {
      shape: 'circle', x: rx, y: ry, size, length: 0,
      opacity: baseOpacity, rotationDeg: 0, color,
    };
    switch (style.kind) {
      case 'particles': {
        const drift = travel * (0.25 + rs * 0.5);
        el = {
          ...el, x: wrap01(rx + vx * drift + Math.sin((p + rx) * Math.PI * 2) * 0.01),
          y: wrap01(ry + vy * drift),
          opacity: baseOpacity * (0.55 + 0.45 * Math.sin((p * 2 + ro) * Math.PI * 2)),
        };
        break;
      }
      case 'glow': {
        const pulse = 0.75 + 0.25 * Math.sin((p + ro) * Math.PI * 2);
        el = {
          ...el, shape: 'blob',
          x: wrap01(rx + vx * travel * 0.05), y: wrap01(ry + vy * travel * 0.05),
          size: size * pulse, opacity: baseOpacity * pulse,
        };
        break;
      }
      case 'speed-lines': {
        // Radial streaks bursting from center; phase cycles outward.
        const theta = rx * Math.PI * 2;
        const phase = wrap01(ry + travel * (0.6 + rs * 0.8));
        const radius = 0.12 + phase * 0.55;
        el = {
          ...el, shape: 'streak',
          x: 0.5 + Math.cos(theta) * radius, y: 0.5 + Math.sin(theta) * radius,
          length: 0.06 + phase * 0.22, rotationDeg: (theta * 180) / Math.PI,
          opacity: baseOpacity * Math.sin(phase * Math.PI),
        };
        break;
      }
      case 'light-leak': {
        el = {
          ...el, shape: 'blob',
          x: wrap01(rx + vx * travel * 0.12), y: wrap01(ry + vy * travel * 0.12),
          size: size * (0.8 + 0.4 * Math.sin((p + ro) * Math.PI * 2)),
          opacity: baseOpacity * (0.6 + 0.4 * Math.sin((p * 1.5 + ro) * Math.PI * 2)),
        };
        break;
      }
      case 'film-grain': {
        // Re-seed per frame bucket so grain dances but stays deterministic.
        const bucket = options.reducedMotion ? 0 : Math.floor(p * 240);
        const gr = seededRandom(style.seed * 7919 + bucket * 104729 + i * 31);
        el = {
          ...el, x: gr(), y: gr(), size: style.size * (0.6 + gr()),
          opacity: style.opacity * style.intensity * gr(),
          color: gr() < 0.5 ? style.color : style.secondaryColor,
        };
        break;
      }
      case 'confetti': {
        const fall = travel * (0.35 + rs * 0.45);
        el = {
          ...el, shape: 'rect',
          x: wrap01(rx + Math.sin((p * 3 + ro * 6) * Math.PI) * 0.03),
          y: wrap01(ry + fall),
          rotationDeg: (ro * 360 + travel * 540 * (rs - 0.5)) % 360,
          color: [style.color, style.secondaryColor, '#f59e0b', '#2563eb'][i % 4]!,
        };
        break;
      }
      case 'rain': {
        const fall = travel * (0.9 + rs * 0.7);
        el = {
          ...el, shape: 'streak',
          x: wrap01(rx + vx * fall * 0.25), y: wrap01(ry + vy * fall),
          length: 0.035 + rs * 0.05, rotationDeg: style.angleDeg,
        };
        break;
      }
      case 'snow': {
        const fall = travel * (0.18 + rs * 0.3);
        el = {
          ...el,
          x: wrap01(rx + Math.sin((p * 2 + ro * 6.28) * Math.PI) * 0.025),
          y: wrap01(ry + fall),
          opacity: baseOpacity * (0.7 + 0.3 * Math.sin((p + ro) * Math.PI * 2)),
        };
        break;
      }
      default: break;
    }
    el.opacity = clamp01(el.opacity);
    elements.push(el);
  }
  return elements;
}

export interface VfxCatalogEntry {
  kind: VfxKind; nameAr: string; category: string; description: string;
  keywords: string[]; defaultDurationFrames: number;
  preview: { durationFrames: number; loop: boolean };
  style: VfxStyle;
}
const vfxEntry = (
  kind: VfxKind, nameAr: string, category: string, description: string,
  keywords: string[], defaultDurationFrames: number,
): VfxCatalogEntry => ({
  kind, nameAr, category, description, keywords, defaultDurationFrames,
  preview: { durationFrames: 60, loop: true }, style: defaultVfxStyle(kind),
});
export const VFX_CATALOG: readonly VfxCatalogEntry[] = [
  vfxEntry('particles', 'جسيمات متطايرة', 'أجواء', 'نقاط ضوئية تطفو بهدوء', ['جسيمات', 'غبار', 'ضوء'], 150),
  vfxEntry('glow', 'توهج ناعم', 'أجواء', 'بقع توهج نابضة خفيفة', ['توهج', 'نيون', 'ضوء'], 150),
  vfxEntry('speed-lines', 'خطوط سرعة', 'طاقة', 'خطوط تنطلق من المركز', ['سرعة', 'أنمي', 'طاقة'], 60),
  vfxEntry('light-leak', 'تسرب ضوئي', 'سينمائية', 'وهج دافئ يتسرب عبر الإطار', ['ضوء', 'سينمائي', 'دافئ'], 150),
  vfxEntry('film-grain', 'حبيبات فيلم', 'سينمائية', 'حبيبات فيلم كلاسيكية راقصة', ['فيلم', 'حبيبات', 'قديم'], 300),
  vfxEntry('confetti', 'قصاصات احتفال', 'احتفال', 'قصاصات ملونة تتساقط دوّارة', ['احتفال', 'قصاصات', 'عيد'], 120),
  vfxEntry('rain', 'مطر', 'طقس', 'خطوط مطر مائلة سريعة', ['مطر', 'طقس', 'شتاء'], 150),
  vfxEntry('snow', 'ثلج', 'طقس', 'ندف ثلج تنجرف بهدوء', ['ثلج', 'طقس', 'شتاء'], 180),
];
export function searchVfx(query: string): VfxCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...VFX_CATALOG];
  return VFX_CATALOG.filter((e) =>
    [e.kind, e.nameAr, e.category, ...e.keywords].some((f) => f.toLowerCase().includes(q)));
}

// ------------------------------------------------------- procedural backgrounds

export type ProceduralBackgroundKind =
  | 'mesh-gradient' | 'dots' | 'grid' | 'diagonal-stripes' | 'rings' | 'waves'
  | 'stars' | 'checker' | 'vignette' | 'rays' | 'noise' | 'aurora';

export interface ProceduralBackgroundStyle {
  kind: ProceduralBackgroundKind;
  /** 2..4 colors; [0] is the base. */
  colors: string[];
  angleDeg: number;
  /** Pattern scale multiplier (1 = designed default). */
  scale: number;
  opacity: number;
  seed: number;
  /** Slow drift over the clip (disabled by reduced motion). */
  animate: boolean;
}

const BG_DEFAULTS: Record<ProceduralBackgroundKind, Omit<ProceduralBackgroundStyle, 'kind'>> = {
  'mesh-gradient': { colors: ['#1e3a8a', '#7c3aed', '#db2777', '#0ea5e9'], angleDeg: 135, scale: 1, opacity: 1, seed: 4, animate: true },
  dots: { colors: ['#0f172a', '#38bdf8'], angleDeg: 0, scale: 1, opacity: 0.5, seed: 4, animate: false },
  grid: { colors: ['#111827', '#334155'], angleDeg: 0, scale: 1, opacity: 0.6, seed: 4, animate: false },
  'diagonal-stripes': { colors: ['#7f1d1d', '#b91c1c'], angleDeg: 45, scale: 1, opacity: 0.55, seed: 4, animate: true },
  rings: { colors: ['#082f49', '#0ea5e9'], angleDeg: 0, scale: 1, opacity: 0.5, seed: 4, animate: true },
  waves: { colors: ['#042f2e', '#14b8a6', '#0d9488'], angleDeg: 0, scale: 1, opacity: 0.7, seed: 4, animate: true },
  stars: { colors: ['#020617', '#ffffff', '#fde68a'], angleDeg: 0, scale: 1, opacity: 0.95, seed: 42, animate: true },
  checker: { colors: ['#1f2937', '#374151'], angleDeg: 0, scale: 1, opacity: 0.8, seed: 4, animate: false },
  vignette: { colors: ['#334155', '#020617'], angleDeg: 0, scale: 1, opacity: 0.85, seed: 4, animate: false },
  rays: { colors: ['#451a03', '#f59e0b'], angleDeg: 0, scale: 1, opacity: 0.45, seed: 4, animate: true },
  noise: { colors: ['#18181b', '#52525b'], angleDeg: 0, scale: 1, opacity: 0.35, seed: 8, animate: false },
  aurora: { colors: ['#022c22', '#34d399', '#38bdf8', '#a78bfa'], angleDeg: 20, scale: 1, opacity: 0.8, seed: 6, animate: true },
};
const BG_KINDS = Object.keys(BG_DEFAULTS) as ProceduralBackgroundKind[];

export function defaultBackgroundStyle51(kind: ProceduralBackgroundKind): ProceduralBackgroundStyle {
  const d = BG_DEFAULTS[kind];
  return { kind, ...d, colors: [...d.colors] };
}

export function validateBackgroundStyle51(v: unknown): ProceduralBackgroundStyle {
  if (!isRecord(v)) fail('نمط الخلفية يجب أن يكون كائناً');
  const allowed = ['kind', 'colors', 'angleDeg', 'scale', 'opacity', 'seed', 'animate'];
  for (const k of Object.keys(v)) if (!allowed.includes(k)) fail(`حقل خلفية مجهول: ${k}`);
  if (!BG_KINDS.includes(v.kind as ProceduralBackgroundKind)) fail('نوع خلفية غير مدعوم');
  const kind = v.kind as ProceduralBackgroundKind;
  const d = defaultBackgroundStyle51(kind);
  const colorsRaw = v.colors ?? d.colors;
  if (!Array.isArray(colorsRaw) || colorsRaw.length < 2 || colorsRaw.length > 4) {
    fail('ألوان الخلفية يجب أن تكون 2..4');
  }
  const num = (x: unknown, fallback: number, lo: number, hi: number, label: string): number => {
    const n = x === undefined ? fallback : reqFinite(x, label);
    if (n < lo || n > hi) fail(`${label} خارج النطاق ${lo}..${hi}`);
    return n;
  };
  if (v.animate !== undefined && typeof v.animate !== 'boolean') fail('animate يجب أن يكون منطقياً');
  return {
    kind,
    colors: colorsRaw.map((c, i) => reqColor(c, `لون خلفية ${i}`)),
    angleDeg: num(v.angleDeg, d.angleDeg, -360, 360, 'زاوية الخلفية'),
    scale: num(v.scale, d.scale, 0.25, 4, 'مقياس الخلفية'),
    opacity: num(v.opacity, d.opacity, 0, 1, 'شفافية الخلفية'),
    seed: Math.round(num(v.seed, d.seed, 0, 1_000_000_000, 'بذرة الخلفية')),
    animate: (v.animate as boolean | undefined) ?? d.animate,
  };
}

export type BackgroundDrawOp =
  | { op: 'fill'; color: string; opacity: number }
  | { op: 'linear-gradient'; colors: string[]; angleDeg: number; opacity: number }
  | { op: 'radial-gradient'; cx: number; cy: number; r: number; colors: string[]; opacity: number }
  | { op: 'circle'; x: number; y: number; r: number; color: string; opacity: number; stroke: boolean }
  | { op: 'rect'; x: number; y: number; w: number; h: number; color: string; opacity: number; rotationDeg: number }
  | { op: 'line'; x0: number; y0: number; x1: number; y1: number; color: string; opacity: number; width: number }
  | { op: 'polygon'; points: { x: number; y: number }[]; color: string; opacity: number };

/**
 * Bounded list of paint ops (frame fractions) for a procedural background.
 * Op count is capped so a background never becomes a perf problem.
 */
export function backgroundGeometry(
  styleInput: ProceduralBackgroundStyle, progress = 0, options: MotionOptions = {},
): BackgroundDrawOp[] {
  const style = validateBackgroundStyle51(styleInput);
  if (!Number.isFinite(progress)) fail('تقدم الخلفية غير منتهٍ');
  const drift = style.animate && !options.reducedMotion ? clamp01(progress) : 0;
  const [base, c1, c2, c3] = [style.colors[0]!, style.colors[1]!, style.colors[2] ?? style.colors[1]!, style.colors[3] ?? style.colors[1]!];
  const o = style.opacity;
  const ops: BackgroundDrawOp[] = [{ op: 'fill', color: base, opacity: 1 }];
  const rand = seededRandom(style.seed * 131 + style.kind.length);
  switch (style.kind) {
    case 'mesh-gradient': {
      const centers = [[0.15, 0.2], [0.85, 0.15], [0.8, 0.85], [0.2, 0.9]];
      [c1, c2, c3, base].forEach((color, i) => {
        const [cx, cy] = centers[i]!;
        ops.push({
          op: 'radial-gradient',
          cx: cx! + Math.sin((drift + i * 0.25) * Math.PI * 2) * 0.04,
          cy: cy! + Math.cos((drift + i * 0.25) * Math.PI * 2) * 0.04,
          r: 0.75, colors: [color, base], opacity: o * 0.85,
        });
      });
      break;
    }
    case 'dots': {
      const step = 0.055 / style.scale;
      for (let y = step / 2; y < 1; y += step) {
        for (let x = step / 2; x < 1 && ops.length < 900; x += step) {
          ops.push({ op: 'circle', x, y, r: step * 0.16, color: c1, opacity: o, stroke: false });
        }
      }
      break;
    }
    case 'grid': {
      const step = 0.0625 / style.scale;
      for (let x = step; x < 1; x += step) {
        ops.push({ op: 'line', x0: x, y0: 0, x1: x, y1: 1, color: c1, opacity: o, width: 0.0016 });
      }
      for (let y = step; y < 1; y += step) {
        ops.push({ op: 'line', x0: 0, y0: y, x1: 1, y1: y, color: c1, opacity: o, width: 0.0016 });
      }
      break;
    }
    case 'diagonal-stripes': {
      const w = 0.07 / style.scale;
      const shift = (drift * w * 2) % (w * 2);
      for (let x = -1 + shift; x < 1.2 && ops.length < 120; x += w * 2) {
        ops.push({
          op: 'polygon', color: c1, opacity: o,
          points: [{ x, y: 1 }, { x: x + w, y: 1 }, { x: x + w + 1, y: 0 }, { x: x + 1, y: 0 }],
        });
      }
      break;
    }
    case 'rings': {
      for (let i = 1; i <= 7; i++) {
        const r = (i * 0.11 * style.scale + drift * 0.05) % 0.85;
        ops.push({
          op: 'circle', x: 0.5, y: 0.5, r, color: c1,
          opacity: o * (1 - r / 0.9), stroke: true,
        });
      }
      break;
    }
    case 'waves': {
      [c1, c2].forEach((color, layer) => {
        const points: { x: number; y: number }[] = [];
        for (let i = 0; i <= 24; i++) {
          const x = i / 24;
          const y = 0.55 + layer * 0.16
            + Math.sin((x * 2 + drift + layer * 0.35) * Math.PI * 2) * 0.05 * style.scale;
          points.push({ x, y });
        }
        points.push({ x: 1, y: 1 }, { x: 0, y: 1 });
        ops.push({ op: 'polygon', points, color, opacity: o * (layer === 0 ? 0.55 : 0.85) });
      });
      break;
    }
    case 'stars': {
      for (let i = 0; i < 180; i++) {
        const twinkle = 0.55 + 0.45 * Math.sin((drift * 3 + rand()) * Math.PI * 2);
        ops.push({
          op: 'circle', x: rand(), y: rand(), r: (0.0012 + rand() * 0.0024) * style.scale,
          color: rand() < 0.25 ? c2 : c1, opacity: o * twinkle, stroke: false,
        });
      }
      break;
    }
    case 'checker': {
      const cell = 0.125 / style.scale;
      let row = 0;
      for (let y = 0; y < 1; y += cell, row++) {
        let col = 0;
        for (let x = 0; x < 1 && ops.length < 600; x += cell, col++) {
          if ((row + col) % 2 === 0) {
            ops.push({
              op: 'rect', x, y, w: cell, h: cell, color: c1, opacity: o, rotationDeg: 0,
            });
          }
        }
      }
      break;
    }
    case 'vignette': {
      ops[0] = { op: 'fill', color: base, opacity: 1 };
      ops.push({
        op: 'radial-gradient', cx: 0.5, cy: 0.5, r: 0.85 * style.scale,
        colors: [base, c1], opacity: o,
      });
      break;
    }
    case 'rays': {
      const rays = 12;
      for (let i = 0; i < rays; i++) {
        const a0 = ((i / rays) + drift * 0.03) * Math.PI * 2;
        const a1 = a0 + Math.PI / rays;
        ops.push({
          op: 'polygon', color: c1, opacity: o * 0.6,
          points: [
            { x: 0.5, y: 0.5 },
            { x: 0.5 + Math.cos(a0) * 1.2, y: 0.5 + Math.sin(a0) * 1.2 },
            { x: 0.5 + Math.cos(a1) * 1.2, y: 0.5 + Math.sin(a1) * 1.2 },
          ],
        });
      }
      break;
    }
    case 'noise': {
      for (let i = 0; i < 500; i++) {
        ops.push({
          op: 'rect', x: rand(), y: rand(), w: 0.004 * style.scale, h: 0.004 * style.scale,
          color: rand() < 0.5 ? c1 : base, opacity: o * rand(), rotationDeg: 0,
        });
      }
      break;
    }
    case 'aurora': {
      [c1, c2, c3].forEach((color, layer) => {
        const points: { x: number; y: number }[] = [];
        for (let i = 0; i <= 24; i++) {
          const x = i / 24;
          const y = 0.18 + layer * 0.13
            + Math.sin((x * 1.5 + drift * 0.7 + layer * 0.4) * Math.PI * 2) * 0.07;
          points.push({ x, y });
        }
        for (let i = 24; i >= 0; i--) {
          const x = i / 24;
          points.push({ x, y: points[i]!.y + 0.16 });
        }
        ops.push({ op: 'polygon', points, color, opacity: o * 0.4 });
      });
      break;
    }
    default: break;
  }
  return ops;
}

export interface BackgroundCatalogEntry {
  kind: ProceduralBackgroundKind; nameAr: string; category: string;
  description: string; keywords: string[];
  preview: { colors: string[]; loop: boolean };
  style: ProceduralBackgroundStyle;
}
const bgEntry = (
  kind: ProceduralBackgroundKind, nameAr: string, description: string, keywords: string[],
): BackgroundCatalogEntry => {
  const style = defaultBackgroundStyle51(kind);
  return {
    kind, nameAr, category: 'خلفيات', description, keywords,
    preview: { colors: [...style.colors], loop: style.animate }, style,
  };
};
export const BACKGROUND_CATALOG: readonly BackgroundCatalogEntry[] = [
  bgEntry('mesh-gradient', 'تدرج شبكي', 'بقع لونية ناعمة متداخلة', ['تدرج', 'ملون', 'حديث']),
  bgEntry('dots', 'نقاط', 'شبكة نقاط خفيفة', ['نقاط', 'نمط']),
  bgEntry('grid', 'شبكة', 'خطوط شبكية تقنية', ['شبكة', 'تقنية', 'مخطط']),
  bgEntry('diagonal-stripes', 'خطوط قطرية', 'أشرطة مائلة متحركة', ['خطوط', 'مائل', 'رياضة']),
  bgEntry('rings', 'حلقات', 'حلقات تتسع من المركز', ['حلقات', 'دوائر']),
  bgEntry('waves', 'أمواج', 'طبقات موجية ناعمة', ['أمواج', 'بحر', 'ناعم']),
  bgEntry('stars', 'نجوم', 'سماء نجمية وامضة', ['نجوم', 'ليل', 'سماء']),
  bgEntry('checker', 'مربعات', 'رقعة مربعات متناوبة', ['مربعات', 'شطرنج']),
  bgEntry('vignette', 'تظليل حواف', 'إضاءة مركزية وحواف داكنة', ['تظليل', 'تركيز', 'سينمائي']),
  bgEntry('rays', 'أشعة', 'أشعة دوّارة من المركز', ['أشعة', 'شمس', 'احتفال']),
  bgEntry('noise', 'ضوضاء', 'ملمس حبيبي خفيف', ['ضوضاء', 'ملمس', 'فيلم']),
  bgEntry('aurora', 'شفق قطبي', 'أشرطة ضوئية متموجة', ['شفق', 'أخضر', 'سماء']),
];
export function searchBackgrounds(query: string): BackgroundCatalogEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...BACKGROUND_CATALOG];
  return BACKGROUND_CATALOG.filter((e) =>
    [e.kind, e.nameAr, e.category, ...e.keywords].some((f) => f.toLowerCase().includes(q)));
}

// ---------------------------------------------------------- emoji & social

export interface EmojiEntry {
  id: string; glyph: string; nameAr: string; category: string; keywords: string[];
}
const emoji = (
  id: string, glyph: string, nameAr: string, category: string, keywords: string[] = [],
): EmojiEntry => ({ id, glyph, nameAr, category, keywords });

/**
 * Unicode text glyphs only — rendered by the system emoji font, no bundled
 * artwork and no protected assets. Insert as a text clip.
 */
export const EMOJI_CATALOG: readonly EmojiEntry[] = [
  emoji('smile', '😀', 'وجه مبتسم', 'وجوه', ['سعيد', 'ابتسامة']),
  emoji('laugh', '😂', 'ضحك', 'وجوه', ['مضحك', 'دموع']),
  emoji('love-face', '😍', 'وجه عاشق', 'وجوه', ['حب', 'قلوب']),
  emoji('cool', '😎', 'وجه واثق', 'وجوه', ['نظارة', 'رائع']),
  emoji('think', '🤔', 'يفكر', 'وجوه', ['تفكير', 'سؤال']),
  emoji('surprise', '😮', 'مندهش', 'وجوه', ['دهشة', 'صدمة']),
  emoji('cry', '😢', 'حزين', 'وجوه', ['بكاء', 'حزن']),
  emoji('angry', '😠', 'غاضب', 'وجوه', ['غضب']),
  emoji('party', '🥳', 'احتفال', 'وجوه', ['حفلة', 'عيد']),
  emoji('sleepy', '😴', 'نعسان', 'وجوه', ['نوم']),
  emoji('thumbs-up', '👍', 'إعجاب', 'إيماءات', ['موافق', 'جيد']),
  emoji('clap', '👏', 'تصفيق', 'إيماءات', ['برافو']),
  emoji('wave-hand', '👋', 'تلويح', 'إيماءات', ['سلام', 'مرحبا']),
  emoji('point-right', '👉', 'إشارة يمين', 'إيماءات', ['انظر', 'هنا']),
  emoji('ok-hand', '👌', 'ممتاز', 'إيماءات', ['تمام']),
  emoji('muscle', '💪', 'قوة', 'إيماءات', ['عضلات', 'رياضة']),
  emoji('heart', '❤️', 'قلب أحمر', 'رموز', ['حب']),
  emoji('fire', '🔥', 'نار', 'رموز', ['رائج', 'حماس']),
  emoji('star', '⭐', 'نجمة', 'رموز', ['تقييم', 'مفضل']),
  emoji('sparkles', '✨', 'بريق', 'رموز', ['جديد', 'سحر']),
  emoji('check', '✅', 'صح', 'رموز', ['تم', 'موافق']),
  emoji('cross', '❌', 'خطأ', 'رموز', ['لا', 'ممنوع']),
  emoji('warning', '⚠️', 'تحذير', 'رموز', ['تنبيه']),
  emoji('question', '❓', 'سؤال', 'رموز', ['استفهام']),
  emoji('exclaim', '❗', 'تعجب', 'رموز', ['مهم']),
  emoji('bulb', '💡', 'فكرة', 'أشياء', ['مصباح', 'نصيحة']),
  emoji('camera', '📷', 'كاميرا', 'أشياء', ['تصوير']),
  emoji('clapper', '🎬', 'كلاكيت', 'أشياء', ['فيلم', 'سينما']),
  emoji('mic', '🎤', 'ميكروفون', 'أشياء', ['غناء', 'بودكاست']),
  emoji('music', '🎵', 'موسيقى', 'أشياء', ['أغنية', 'لحن']),
  emoji('gift', '🎁', 'هدية', 'أشياء', ['عيد', 'مفاجأة']),
  emoji('trophy', '🏆', 'كأس', 'أشياء', ['فوز', 'بطولة']),
  emoji('money', '💰', 'مال', 'أشياء', ['ربح', 'سعر']),
  emoji('cart', '🛒', 'عربة تسوق', 'أشياء', ['شراء', 'متجر']),
  emoji('phone', '📱', 'هاتف', 'أشياء', ['جوال', 'تطبيق']),
  emoji('laptop', '💻', 'حاسوب', 'أشياء', ['تقنية', 'عمل']),
  emoji('book', '📚', 'كتب', 'أشياء', ['قراءة', 'تعليم']),
  emoji('coffee', '☕', 'قهوة', 'طعام', ['مشروب']),
  emoji('pizza', '🍕', 'بيتزا', 'طعام', ['أكل']),
  emoji('burger', '🍔', 'برجر', 'طعام', ['أكل']),
  emoji('cake', '🎂', 'كعكة', 'طعام', ['عيد ميلاد', 'حلوى']),
  emoji('soccer', '⚽', 'كرة قدم', 'رياضة', ['مباراة', 'هدف']),
  emoji('basketball', '🏀', 'كرة سلة', 'رياضة', ['مباراة']),
  emoji('car', '🚗', 'سيارة', 'سفر', ['قيادة']),
  emoji('plane', '✈️', 'طائرة', 'سفر', ['رحلة', 'طيران']),
  emoji('sun', '☀️', 'شمس', 'طبيعة', ['نهار', 'صيف']),
  emoji('moon', '🌙', 'قمر', 'طبيعة', ['ليل']),
  emoji('rain-cloud', '🌧️', 'مطر', 'طبيعة', ['طقس', 'شتاء']),
  emoji('snowflake', '❄️', 'ثلج', 'طبيعة', ['شتاء', 'برد']),
  emoji('rocket', '🚀', 'صاروخ', 'رموز', ['انطلاق', 'نمو']),
  emoji('target', '🎯', 'هدف', 'رموز', ['دقة', 'تركيز']),
  emoji('bell', '🔔', 'جرس', 'رموز', ['تنبيه', 'اشتراك']),
  emoji('pin', '📍', 'موقع', 'رموز', ['مكان', 'خريطة']),
  emoji('clock', '⏰', 'منبه', 'رموز', ['وقت', 'موعد']),
  emoji('calendar', '📅', 'تقويم', 'رموز', ['تاريخ', 'موعد']),
];
export function searchEmoji(query: string): EmojiEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...EMOJI_CATALOG];
  return EMOJI_CATALOG.filter((e) =>
    [e.id, e.nameAr, e.category, ...e.keywords].some((f) => f.toLowerCase().includes(q)));
}
export function emojiById(id: string): EmojiEntry | undefined {
  return EMOJI_CATALOG.find((e) => e.id === id);
}

export type SocialSymbolId =
  | 'play' | 'pause' | 'heart' | 'thumbs-up' | 'bell' | 'share' | 'comment'
  | 'subscribe' | 'follow' | 'link' | 'mail' | 'location' | 'live' | 'download';

export interface SocialSymbolEntry {
  id: SocialSymbolId; nameAr: string; category: string; keywords: string[];
  /** Generic Unicode glyph fallback (text clip). */
  glyph: string;
  /** Suggested call-to-action label. */
  ctaAr: string;
  defaultColor: string;
}
/**
 * Generic drawn symbols (play/heart/bell/share...) — deliberately NOT
 * platform brand logos, which are protected assets. Geometry below is
 * original simple shapes in a 0..1 box.
 */
export const SOCIAL_SYMBOLS: readonly SocialSymbolEntry[] = [
  { id: 'play', nameAr: 'تشغيل', category: 'اجتماعي', keywords: ['فيديو', 'تشغيل'], glyph: '▶', ctaAr: 'شاهد الآن', defaultColor: '#ef4444' },
  { id: 'pause', nameAr: 'إيقاف مؤقت', category: 'اجتماعي', keywords: ['إيقاف'], glyph: '⏸', ctaAr: '', defaultColor: '#ffffff' },
  { id: 'heart', nameAr: 'إعجاب', category: 'اجتماعي', keywords: ['حب', 'لايك'], glyph: '♥', ctaAr: 'أعجبني', defaultColor: '#ec4899' },
  { id: 'thumbs-up', nameAr: 'إبهام لأعلى', category: 'اجتماعي', keywords: ['لايك', 'موافق'], glyph: '👍', ctaAr: 'أعجبني', defaultColor: '#2563eb' },
  { id: 'bell', nameAr: 'جرس تنبيه', category: 'اجتماعي', keywords: ['تنبيه', 'اشتراك'], glyph: '🔔', ctaAr: 'فعّل الجرس', defaultColor: '#f59e0b' },
  { id: 'share', nameAr: 'مشاركة', category: 'اجتماعي', keywords: ['شارك', 'إرسال'], glyph: '↗', ctaAr: 'شارك الفيديو', defaultColor: '#10b981' },
  { id: 'comment', nameAr: 'تعليق', category: 'اجتماعي', keywords: ['تعليق', 'رأي'], glyph: '💬', ctaAr: 'اكتب تعليقك', defaultColor: '#38bdf8' },
  { id: 'subscribe', nameAr: 'اشتراك', category: 'اجتماعي', keywords: ['اشترك', 'قناة'], glyph: '➕', ctaAr: 'اشترك الآن', defaultColor: '#dc2626' },
  { id: 'follow', nameAr: 'متابعة', category: 'اجتماعي', keywords: ['تابع', 'حساب'], glyph: '➕', ctaAr: 'تابعنا', defaultColor: '#7c3aed' },
  { id: 'link', nameAr: 'رابط', category: 'اجتماعي', keywords: ['رابط', 'موقع'], glyph: '🔗', ctaAr: 'الرابط في الوصف', defaultColor: '#0ea5e9' },
  { id: 'mail', nameAr: 'بريد', category: 'اجتماعي', keywords: ['بريد', 'تواصل'], glyph: '✉', ctaAr: 'راسلنا', defaultColor: '#64748b' },
  { id: 'location', nameAr: 'موقع', category: 'اجتماعي', keywords: ['مكان', 'عنوان'], glyph: '📍', ctaAr: 'الموقع', defaultColor: '#ef4444' },
  { id: 'live', nameAr: 'بث مباشر', category: 'اجتماعي', keywords: ['مباشر', 'لايف'], glyph: '●', ctaAr: 'مباشر الآن', defaultColor: '#dc2626' },
  { id: 'download', nameAr: 'تنزيل', category: 'اجتماعي', keywords: ['حمل', 'تنزيل'], glyph: '⬇', ctaAr: 'حمّل الآن', defaultColor: '#059669' },
];
export function searchSocialSymbols(query: string): SocialSymbolEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...SOCIAL_SYMBOLS];
  return SOCIAL_SYMBOLS.filter((e) =>
    [e.id, e.nameAr, e.category, e.ctaAr, ...e.keywords].some((f) => f.toLowerCase().includes(q)));
}

export type SymbolDrawOp =
  | { op: 'polygon'; points: { x: number; y: number }[] }
  | { op: 'circle'; x: number; y: number; r: number }
  | { op: 'rect'; x: number; y: number; w: number; h: number; radius: number }
  | { op: 'path'; points: { x: number; y: number }[]; width: number; closed: boolean };

/** Original simple vector geometry (0..1 box) for each social symbol. */
export function socialSymbolGeometry(id: SocialSymbolId): SymbolDrawOp[] {
  switch (id) {
    case 'play': return [{ op: 'polygon', points: [{ x: 0.32, y: 0.22 }, { x: 0.8, y: 0.5 }, { x: 0.32, y: 0.78 }] }];
    case 'pause': return [
      { op: 'rect', x: 0.3, y: 0.24, w: 0.14, h: 0.52, radius: 0.03 },
      { op: 'rect', x: 0.56, y: 0.24, w: 0.14, h: 0.52, radius: 0.03 },
    ];
    case 'heart': return [{
      op: 'path', width: 0.06, closed: true,
      points: [
        { x: 0.5, y: 0.86 }, { x: 0.16, y: 0.52 }, { x: 0.14, y: 0.3 },
        { x: 0.3, y: 0.16 }, { x: 0.5, y: 0.3 }, { x: 0.7, y: 0.16 },
        { x: 0.86, y: 0.3 }, { x: 0.84, y: 0.52 },
      ],
    }];
    case 'thumbs-up': return [{
      op: 'polygon',
      points: [
        { x: 0.24, y: 0.44 }, { x: 0.42, y: 0.44 }, { x: 0.5, y: 0.16 },
        { x: 0.62, y: 0.16 }, { x: 0.58, y: 0.4 }, { x: 0.84, y: 0.4 },
        { x: 0.78, y: 0.84 }, { x: 0.42, y: 0.84 }, { x: 0.42, y: 0.44 },
        { x: 0.24, y: 0.44 }, { x: 0.24, y: 0.84 }, { x: 0.14, y: 0.84 },
        { x: 0.14, y: 0.44 },
      ],
    }];
    case 'bell': return [
      {
        op: 'path', width: 0.06, closed: true,
        points: [
          { x: 0.5, y: 0.14 }, { x: 0.68, y: 0.3 }, { x: 0.7, y: 0.58 },
          { x: 0.8, y: 0.72 }, { x: 0.2, y: 0.72 }, { x: 0.3, y: 0.58 },
          { x: 0.32, y: 0.3 },
        ],
      },
      { op: 'circle', x: 0.5, y: 0.84, r: 0.07 },
    ];
    case 'share': return [
      { op: 'circle', x: 0.24, y: 0.5, r: 0.11 },
      { op: 'circle', x: 0.76, y: 0.22, r: 0.11 },
      { op: 'circle', x: 0.76, y: 0.78, r: 0.11 },
      { op: 'path', width: 0.07, closed: false, points: [{ x: 0.33, y: 0.44 }, { x: 0.67, y: 0.28 }] },
      { op: 'path', width: 0.07, closed: false, points: [{ x: 0.33, y: 0.56 }, { x: 0.67, y: 0.72 }] },
    ];
    case 'comment': return [
      { op: 'rect', x: 0.14, y: 0.2, w: 0.72, h: 0.48, radius: 0.12 },
      { op: 'polygon', points: [{ x: 0.3, y: 0.68 }, { x: 0.3, y: 0.88 }, { x: 0.52, y: 0.68 }] },
    ];
    case 'subscribe':
    case 'follow': return [
      { op: 'rect', x: 0.42, y: 0.18, w: 0.16, h: 0.64, radius: 0.04 },
      { op: 'rect', x: 0.18, y: 0.42, w: 0.64, h: 0.16, radius: 0.04 },
    ];
    case 'link': return [
      { op: 'path', width: 0.09, closed: false, points: [{ x: 0.42, y: 0.58 }, { x: 0.58, y: 0.42 }] },
      { op: 'circle', x: 0.34, y: 0.66, r: 0.17 },
      { op: 'circle', x: 0.66, y: 0.34, r: 0.17 },
    ];
    case 'mail': return [
      { op: 'rect', x: 0.12, y: 0.26, w: 0.76, h: 0.48, radius: 0.05 },
      { op: 'path', width: 0.06, closed: false, points: [{ x: 0.14, y: 0.3 }, { x: 0.5, y: 0.56 }, { x: 0.86, y: 0.3 }] },
    ];
    case 'location': return [
      {
        op: 'path', width: 0.06, closed: true,
        points: [
          { x: 0.5, y: 0.9 }, { x: 0.24, y: 0.56 }, { x: 0.24, y: 0.36 },
          { x: 0.5, y: 0.12 }, { x: 0.76, y: 0.36 }, { x: 0.76, y: 0.56 },
        ],
      },
      { op: 'circle', x: 0.5, y: 0.4, r: 0.11 },
    ];
    case 'live': return [
      { op: 'circle', x: 0.5, y: 0.5, r: 0.2 },
      { op: 'path', width: 0.05, closed: false, points: [{ x: 0.24, y: 0.3 }, { x: 0.14, y: 0.5 }, { x: 0.24, y: 0.7 }] },
      { op: 'path', width: 0.05, closed: false, points: [{ x: 0.76, y: 0.3 }, { x: 0.86, y: 0.5 }, { x: 0.76, y: 0.7 }] },
    ];
    case 'download': return [
      { op: 'polygon', points: [{ x: 0.42, y: 0.14 }, { x: 0.58, y: 0.14 }, { x: 0.58, y: 0.52 }, { x: 0.76, y: 0.52 }, { x: 0.5, y: 0.8 }, { x: 0.24, y: 0.52 }, { x: 0.42, y: 0.52 }] },
      { op: 'rect', x: 0.2, y: 0.86, w: 0.6, h: 0.07, radius: 0.03 },
    ];
    default: return fail('رمز اجتماعي غير مدعوم');
  }
}

// ------------------------------------------------------------- split layouts

export type SplitLayoutId =
  | '2-side' | '2-stack' | '2-pip' | '3-columns' | '3-rows' | '3-main-side'
  | '4-grid' | '4-columns' | 'mosaic-5' | 'mosaic-6' | 'mosaic-9';

export interface LayoutCell {
  index: number;
  role: 'main' | 'cell' | 'pip';
  /** Relative frame rect 0..1. */
  x: number; y: number; w: number; h: number;
}

export interface SplitLayoutEntry {
  id: SplitLayoutId; nameAr: string; category: string; description: string;
  keywords: string[]; cellCount: number; defaultGap: number;
}
const layoutEntry = (
  id: SplitLayoutId, nameAr: string, description: string, keywords: string[], cellCount: number,
): SplitLayoutEntry => ({
  id, nameAr, category: 'تخطيطات', description, keywords, cellCount, defaultGap: 0.012,
});
export const SPLIT_LAYOUT_CATALOG: readonly SplitLayoutEntry[] = [
  layoutEntry('2-side', 'جنباً إلى جنب', 'مقطعان متساويان أفقياً', ['اثنان', 'مقارنة', 'مقابلة'], 2),
  layoutEntry('2-stack', 'فوق وتحت', 'مقطعان متساويان عمودياً', ['اثنان', 'عمودي'], 2),
  layoutEntry('2-pip', 'صورة داخل صورة', 'رئيسي كامل ونافذة صغيرة بالزاوية', ['نافذة', 'تعليق', 'وجه'], 2),
  layoutEntry('3-columns', 'ثلاثة أعمدة', 'ثلاثة مقاطع متساوية', ['ثلاثة', 'أعمدة'], 3),
  layoutEntry('3-rows', 'ثلاثة صفوف', 'ثلاثة مقاطع مكدسة', ['ثلاثة', 'صفوف'], 3),
  layoutEntry('3-main-side', 'رئيسي وجانبيان', 'رئيسي كبير واثنان جانبيان', ['رئيسي', 'جانبي'], 3),
  layoutEntry('4-grid', 'شبكة أربعة', 'أربعة مقاطع 2×2', ['أربعة', 'شبكة', 'مكالمات'], 4),
  layoutEntry('4-columns', 'أربعة أعمدة', 'أربعة مقاطع متجاورة', ['أربعة', 'أعمدة'], 4),
  layoutEntry('mosaic-5', 'فسيفساء خمسة', 'رئيسي وأربعة صغار', ['فسيفساء', 'خمسة'], 5),
  layoutEntry('mosaic-6', 'فسيفساء ستة', 'شبكة 3×2', ['فسيفساء', 'ستة'], 6),
  layoutEntry('mosaic-9', 'فسيفساء تسعة', 'شبكة 3×3', ['فسيفساء', 'تسعة', 'جدار'], 9),
];

/** Relative cells for a split/mosaic layout. Gap is a frame fraction. */
export function splitLayout(id: SplitLayoutId, gap = 0.012): LayoutCell[] {
  if (!Number.isFinite(gap) || gap < 0 || gap > 0.1) fail('فجوة التخطيط يجب أن تكون 0..0.1');
  const cell = (index: number, x: number, y: number, w: number, h: number,
    role: LayoutCell['role'] = 'cell'): LayoutCell => ({ index, role, x, y, w, h });
  const grid = (cols: number, rows: number): LayoutCell[] => {
    const cells: LayoutCell[] = [];
    const w = (1 - gap * (cols + 1)) / cols;
    const h = (1 - gap * (rows + 1)) / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        cells.push(cell(r * cols + c, gap + c * (w + gap), gap + r * (h + gap), w, h));
      }
    }
    return cells;
  };
  switch (id) {
    case '2-side': return grid(2, 1);
    case '2-stack': return grid(1, 2);
    case '3-columns': return grid(3, 1);
    case '3-rows': return grid(1, 3);
    case '4-grid': return grid(2, 2);
    case '4-columns': return grid(4, 1);
    case 'mosaic-6': return grid(3, 2);
    case 'mosaic-9': return grid(3, 3);
    case '2-pip': return [
      cell(0, 0, 0, 1, 1, 'main'),
      cell(1, 1 - 0.3 - gap * 2, 1 - 0.3 - gap * 2, 0.3, 0.3, 'pip'),
    ];
    case '3-main-side': {
      const mainW = 0.66 - gap;
      const sideW = 1 - mainW - gap * 3;
      const sideH = (1 - gap * 3) / 2;
      return [
        cell(0, gap, gap, mainW, 1 - gap * 2, 'main'),
        cell(1, gap * 2 + mainW, gap, sideW, sideH),
        cell(2, gap * 2 + mainW, gap * 2 + sideH, sideW, sideH),
      ];
    }
    case 'mosaic-5': {
      const mainW = 0.58 - gap;
      const sideW = (1 - mainW - gap * 4) / 2;
      const sideH = (1 - gap * 3) / 2;
      const cells = [cell(0, gap, gap, mainW, 1 - gap * 2, 'main')];
      for (let i = 0; i < 4; i++) {
        const c = i % 2; const r = Math.floor(i / 2);
        cells.push(cell(i + 1, gap * 2 + mainW + c * (sideW + gap), gap + r * (sideH + gap), sideW, sideH));
      }
      return cells;
    }
    default: return fail('تخطيط تقسيم غير مدعوم');
  }
}

export interface CellFit {
  /** Scale to apply to media (relative to filling the frame). */
  scale: number;
  offsetX: number; offsetY: number;
  /** Source crop rect in 0..1 media fractions (cover mode). */
  crop: { x: number; y: number; w: number; h: number };
}

/** How media of `mediaAspect` fits a layout cell of a frame of `frameAspect`. */
export function fitMediaToCell(
  cellRect: { w: number; h: number }, frameAspect: number, mediaAspect: number,
  mode: 'cover' | 'contain' = 'cover',
): CellFit {
  if (!(cellRect.w > 0) || !(cellRect.h > 0) || !(frameAspect > 0) || !(mediaAspect > 0)
    || !Number.isFinite(frameAspect) || !Number.isFinite(mediaAspect)) {
    fail('أبعاد ملاءمة الخلية غير صالحة');
  }
  const cellAspect = (cellRect.w * frameAspect) / cellRect.h;
  if (mode === 'contain') {
    const scale = Math.min(cellAspect / mediaAspect, 1);
    return { scale, offsetX: 0, offsetY: 0, crop: { x: 0, y: 0, w: 1, h: 1 } };
  }
  if (mediaAspect > cellAspect) {
    const w = cellAspect / mediaAspect;
    return { scale: 1, offsetX: 0, offsetY: 0, crop: { x: (1 - w) / 2, y: 0, w, h: 1 } };
  }
  const h = mediaAspect / cellAspect;
  return { scale: 1, offsetX: 0, offsetY: 0, crop: { x: 0, y: (1 - h) / 2, w: 1, h } };
}

// ---------------------------------------------------------------- Ken Burns

export interface KenBurnsKeyframe { scale: number; x: number; y: number; }
export interface KenBurnsPlan {
  durationFrames: number;
  from: KenBurnsKeyframe;
  to: KenBurnsKeyframe;
  easing: 'linear' | 'ease-in-out';
}
export type KenBurnsDirection =
  | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'pan-up' | 'pan-down'
  | 'zoom-pan-diagonal';

/** Gentle designed defaults: 12% zoom, pan within the overscan margin. */
export function kenBurnsPreset(
  direction: KenBurnsDirection, durationFrames = 150, zoomAmount = 0.12,
): KenBurnsPlan {
  if (!Number.isInteger(durationFrames) || durationFrames < 1 || durationFrames > 100000) {
    fail('مدة Ken Burns غير صالحة');
  }
  if (!Number.isFinite(zoomAmount) || zoomAmount < 0 || zoomAmount > 1) {
    fail('مقدار زووم Ken Burns يجب أن يكون 0..1');
  }
  const z = 1 + zoomAmount;
  const pan = zoomAmount / 2; // stays inside the zoomed margin
  const plans: Record<KenBurnsDirection, [KenBurnsKeyframe, KenBurnsKeyframe]> = {
    'zoom-in': [{ scale: 1, x: 0, y: 0 }, { scale: z, x: 0, y: 0 }],
    'zoom-out': [{ scale: z, x: 0, y: 0 }, { scale: 1, x: 0, y: 0 }],
    'pan-left': [{ scale: z, x: pan, y: 0 }, { scale: z, x: -pan, y: 0 }],
    'pan-right': [{ scale: z, x: -pan, y: 0 }, { scale: z, x: pan, y: 0 }],
    'pan-up': [{ scale: z, x: 0, y: pan }, { scale: z, x: 0, y: -pan }],
    'pan-down': [{ scale: z, x: 0, y: -pan }, { scale: z, x: 0, y: pan }],
    'zoom-pan-diagonal': [
      { scale: 1 + zoomAmount / 2, x: -pan / 2, y: -pan / 2 },
      { scale: z, x: pan / 2, y: pan / 2 },
    ],
  };
  const pair = plans[direction];
  if (!pair) fail('اتجاه Ken Burns غير مدعوم');
  return { durationFrames, from: { ...pair[0] }, to: { ...pair[1] }, easing: 'ease-in-out' };
}

export function validateKenBurnsPlan(v: unknown): KenBurnsPlan {
  if (!isRecord(v)) fail('خطة Ken Burns يجب أن تكون كائناً');
  const kf = (raw: unknown, label: string): KenBurnsKeyframe => {
    if (!isRecord(raw)) fail(`${label} غير صالح`);
    const scale = reqFinite(raw.scale, `${label}.scale`);
    const x = reqFinite(raw.x, `${label}.x`); const y = reqFinite(raw.y, `${label}.y`);
    if (scale < 1 || scale > 4) fail(`${label}.scale يجب أن يكون 1..4 حتى لا تظهر حواف فارغة`);
    const margin = (scale - 1) / 2 + 1e-9;
    if (Math.abs(x) > margin || Math.abs(y) > margin) {
      fail(`${label} يتجاوز هامش الزووم وسيكشف حوافاً فارغة`);
    }
    return { scale, x, y };
  };
  const durationFrames = v.durationFrames;
  if (typeof durationFrames !== 'number' || !Number.isInteger(durationFrames)
    || durationFrames < 1 || durationFrames > 100000) fail('مدة Ken Burns غير صالحة');
  if (v.easing !== 'linear' && v.easing !== 'ease-in-out') fail('تخفيف Ken Burns غير مدعوم');
  return {
    durationFrames, from: kf(v.from, 'from'), to: kf(v.to, 'to'),
    easing: v.easing as KenBurnsPlan['easing'],
  };
}

/** Transform at a frame; x/y are frame fractions, scale multiplies cover-fit. */
export function kenBurnsAt(
  planInput: KenBurnsPlan, frame: number, options: MotionOptions = {},
): KenBurnsKeyframe {
  const plan = validateKenBurnsPlan(planInput);
  if (!Number.isFinite(frame)) fail('إطار Ken Burns غير منتهٍ');
  if (options.reducedMotion) return { scale: 1, x: 0, y: 0 };
  const raw = plan.durationFrames <= 1 ? 1 : clamp01(frame / (plan.durationFrames - 1));
  const t = plan.easing === 'linear' ? raw
    : raw < 0.5 ? 2 * raw * raw : 1 - ((-2 * raw + 2) ** 2) / 2;
  const mix = (a: number, b: number): number => a + (b - a) * t;
  return {
    scale: mix(plan.from.scale, plan.to.scale),
    x: mix(plan.from.x, plan.to.x), y: mix(plan.from.y, plan.to.y),
  };
}

// ------------------------------------------------------------- auto montage

export interface MontageMediaInput {
  id: string;
  kind: 'video' | 'image' | 'audio';
  /** Source length in frames (images: use a large value or the slot length). */
  durationFrames: number;
  label?: string;
}

export interface AutoMontageOptions {
  /** Stop adding clips once this total is reached (frames). */
  targetDurationFrames?: number;
  /** Designed slot length per clip before beat snapping. Default 90 (3s@30). */
  clipDurationFrames?: number;
  minClipFrames?: number;
  maxClipFrames?: number;
  /** Cut on a musical grid: slot lengths snap to multiples of beatFrames. */
  beatFrames?: number;
  /** Or derive the grid from tempo at the sequence fps. */
  bpm?: number;
  fps?: number;
  /** Transition applied at every cut after the first. */
  transition?: TransitionIn | null;
  /** Title text overlaid on the first clip. */
  titleText?: string;
  order?: 'sequential' | 'shuffle-seeded';
  seed?: number;
  /** Give image clips alternating Ken Burns plans. Default true. */
  kenBurnsForImages?: boolean;
}

export interface PlannedClip {
  mediaId: string;
  kind: MontageMediaInput['kind'];
  label: string;
  startFrame: number;
  durationFrames: number;
  sourceIn: number;
  sourceOut: number;
  transitionIn: TransitionIn | null;
  textOverlay: string | null;
  kenBurns: KenBurnsPlan | null;
}

export interface AutoMontagePlan {
  clips: PlannedClip[];
  totalDurationFrames: number;
  /** Integration: apply as ONE undoable command with this label. */
  operation: { kind: 'auto-montage'; labelAr: string; undoableAsSingle: true; clipCount: number };
}

const KB_CYCLE: KenBurnsDirection[] = [
  'zoom-in', 'pan-right', 'zoom-out', 'pan-left', 'zoom-pan-diagonal', 'pan-down',
];

/**
 * Pure auto-montage planner: media + rhythm + transition + title in,
 * a concrete clip list out. Deterministic (seeded shuffle), beat-snapped
 * when a tempo/grid is given, never exceeds source lengths, and designed
 * so the coordinator applies it as a single undoable operation.
 */
export function planAutoMontage(
  media: readonly MontageMediaInput[], options: AutoMontageOptions = {},
): AutoMontagePlan {
  if (!Array.isArray(media) || media.length === 0) fail('المونتاج التلقائي يحتاج وسائط');
  if (media.length > 500) fail('وسائط المونتاج التلقائي أكثر من 500');
  for (const m of media) {
    if (!m || typeof m.id !== 'string' || m.id.length === 0) fail('معرف وسائط غير صالح');
    if (m.kind !== 'video' && m.kind !== 'image' && m.kind !== 'audio') fail('نوع وسائط غير مدعوم');
    if (!Number.isInteger(m.durationFrames) || m.durationFrames < 1) {
      fail(`مدة الوسائط ${m.id} غير صالحة`);
    }
  }
  const minClip = options.minClipFrames ?? 30;
  const maxClip = options.maxClipFrames ?? 300;
  const slotWanted = options.clipDurationFrames ?? 90;
  for (const [v, label] of [[minClip, 'أدنى مقطع'], [maxClip, 'أقصى مقطع'], [slotWanted, 'مدة المقطع']] as const) {
    if (!Number.isInteger(v) || v < 1 || v > 100000) fail(`${label} غير صالح`);
  }
  if (minClip > maxClip) fail('أدنى مدة مقطع أكبر من أقصاها');
  let beat = options.beatFrames;
  if (beat === undefined && options.bpm !== undefined) {
    const fps = options.fps ?? 30;
    if (!Number.isFinite(options.bpm) || options.bpm < 30 || options.bpm > 300) fail('إيقاع BPM غير صالح');
    if (!Number.isFinite(fps) || fps <= 0 || fps > 240) fail('fps غير صالح');
    beat = Math.max(1, Math.round((60 / options.bpm) * fps));
  }
  if (beat !== undefined && (!Number.isInteger(beat) || beat < 1 || beat > 100000)) {
    fail('شبكة الإيقاع غير صالحة');
  }
  const target = options.targetDurationFrames;
  if (target !== undefined && (!Number.isInteger(target) || target < minClip)) {
    fail('المدة المستهدفة أصغر من أدنى مقطع');
  }
  const snap = (frames: number): number => {
    let f = clamp(Math.round(frames), minClip, maxClip);
    if (beat) f = clamp(Math.max(beat, Math.round(f / beat) * beat), minClip, maxClip);
    return f;
  };
  const ordered = [...media];
  if (options.order === 'shuffle-seeded') {
    const rand = seededRandom(options.seed ?? 1);
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j]!, ordered[i]!];
    }
  } else if (options.order !== undefined && options.order !== 'sequential') {
    fail('ترتيب مونتاج غير مدعوم');
  }
  const transition = options.transition === undefined
    ? { type: 'cross-dissolve' as const, durationFrames: 12, direction: 'right' as const }
    : options.transition;
  if (transition !== null) {
    if (!Number.isInteger(transition.durationFrames) || transition.durationFrames < 1) {
      fail('مدة انتقال المونتاج غير صالحة');
    }
  }
  const clips: PlannedClip[] = [];
  let cursor = 0;
  for (const m of ordered) {
    if (target !== undefined && cursor >= target) break;
    let duration = snap(slotWanted);
    if (m.kind !== 'image') duration = Math.min(duration, m.durationFrames);
    if (target !== undefined) {
      const remaining = target - cursor;
      if (remaining < minClip) break;
      duration = Math.min(duration, remaining);
      // Keep the final clip on the beat grid when it still fits the target.
      if (beat && duration === remaining && remaining >= beat) {
        duration = Math.max(beat, Math.floor(remaining / beat) * beat);
      }
    }
    if (duration < 1) continue;
    // Center-trim long sources so the best middle shows, not the head.
    const sourceIn = m.kind === 'image' ? 0
      : Math.max(0, Math.floor((m.durationFrames - duration) / 2));
    clips.push({
      mediaId: m.id, kind: m.kind, label: m.label ?? m.id,
      startFrame: cursor, durationFrames: duration,
      sourceIn, sourceOut: sourceIn + duration,
      transitionIn: clips.length === 0 || transition === null
        ? null
        : { ...transition, durationFrames: Math.min(transition.durationFrames, Math.floor(duration / 2)) },
      textOverlay: clips.length === 0 && options.titleText ? options.titleText : null,
      kenBurns: m.kind === 'image' && (options.kenBurnsForImages ?? true)
        ? kenBurnsPreset(KB_CYCLE[clips.length % KB_CYCLE.length]!, duration)
        : null,
    });
    cursor += duration;
  }
  if (clips.length === 0) fail('تعذّر تخطيط أي مقطع من الوسائط المعطاة');
  return {
    clips,
    totalDurationFrames: cursor,
    operation: {
      kind: 'auto-montage', labelAr: 'مونتاج تلقائي',
      undoableAsSingle: true, clipCount: clips.length,
    },
  };
}

/** Photo slideshow: equal slots, alternating Ken Burns, gentle dissolves. */
export function planPhotoSlideshow(
  imageIds: readonly string[], framesPerPhoto = 120,
  transition: TransitionIn | null = { type: 'cross-dissolve', durationFrames: 15, direction: 'right' },
): AutoMontagePlan {
  if (!Array.isArray(imageIds) || imageIds.length === 0) fail('عرض الصور يحتاج صورة واحدة على الأقل');
  return planAutoMontage(
    imageIds.map((id) => ({ id, kind: 'image' as const, durationFrames: framesPerPhoto })),
    {
      clipDurationFrames: framesPerPhoto, minClipFrames: Math.min(30, framesPerPhoto),
      maxClipFrames: Math.max(framesPerPhoto, 30), transition, kenBurnsForImages: true,
    },
  );
}
