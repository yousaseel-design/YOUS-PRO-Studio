/**
 * YOUS-PRO Studio 5.2 content library — pure data + math, no I/O, no DOM.
 *
 * Adds, in one self-contained module (no existing file modified):
 *  - 120 editable design/intro templates in 10 Arabic categories. Every
 *    template is ordinary editable elements (Arabic text, Word_Shapes_2
 *    sticker shapes, gradient backgrounds, in/out animation, staggered
 *    timing) — never a flattened picture. `toTemplateData52` converts to
 *    the existing TemplateData shape so `applyTemplate` can place them;
 *    `instantiateTemplate52` mints fresh element ids with deep copies.
 *  - 20 new transitions beyond the 24 in effects.ts, each with editable
 *    parameters and a pure evaluator (mask/opacity/offset/blur at t) so
 *    the UI can preview before applying.
 *  - Cinematic look presets (grade + clip effects + letterbox), new
 *    procedural backgrounds and light/particle presets, all with pure
 *    deterministic geometry functions that preview and export can share.
 *  - Arabic-aware search/filter across every catalog.
 *
 * Integration note: transition ids here are new strings, not members of
 * the model TransitionType union yet; the coordinator widens that union
 * (and validate.ts) when wiring them into clips. Until then they are
 * previewable catalog data with a complete evaluator.
 */
import {
  clone, defaultTextStyle, defaultTransform, newId,
  type AnimationPreset, type ClipAnimation, type TextStyle, type Transform,
} from './model.js';
import type { TemplateData, TemplateElement } from './templates.js';
import {
  seededRandom, type BackgroundDrawOp, type VfxElement,
} from './content51.js';
import { defaultColorGrade, type ColorGrade } from './color.js';
import { defaultClipEffects, type ClipEffects } from './fx51.js';
import { shapeById } from './shapesCatalog.js';

export class Content52Error extends Error {
  readonly code = 'CONTENT52';
  constructor(message: string) { super(message); this.name = 'Content52Error'; }
}
function fail(msg: string): never { throw new Content52Error(msg); }

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const easeInOut = (t: number): number => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
};
const easeOut = (t: number): number => 1 - (1 - clamp01(t)) ** 3;

/** Arabic-aware normalization for search: diacritics/tatweel stripped,
 *  alef/ya/ta-marbuta variants folded, Latin lowercased. */
export function normalizeArabic52(s: string): string {
  return s
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .trim().toLowerCase();
}
const matchesQuery = (query: string, fields: readonly string[]): boolean => {
  const q = normalizeArabic52(query);
  if (!q) return true;
  const hay = fields.map(normalizeArabic52);
  return q.split(/\s+/).every((word) => hay.some((f) => f.includes(word)));
};

// ------------------------------------------------------------- templates

export type TemplateCategory52 =
  | 'انترو' | 'عناوين متحركة' | 'موشن جرافيك عربي' | 'اجتماعي' | 'أعمال'
  | 'أخبار' | 'رياضة' | 'مناسبات' | 'تعليم' | 'منتجات';
export const TEMPLATE_CATEGORIES_52: readonly TemplateCategory52[] = [
  'انترو', 'عناوين متحركة', 'موشن جرافيك عربي', 'اجتماعي', 'أعمال',
  'أخبار', 'رياضة', 'مناسبات', 'تعليم', 'منتجات',
];
export type TemplateAspect52 = '16:9' | '9:16' | '1:1' | '4:5';
export type TemplateRole52 =
  | 'background' | 'decoration' | 'accent' | 'kicker' | 'headline'
  | 'subheadline' | 'badge' | 'list-item' | 'attribution';

/** A TemplateElement plus stable role metadata; strips cleanly to the
 *  existing TemplateElement shape (see toTemplateData52). */
export interface TemplateElement52 extends TemplateElement {
  elementId: string;
  role: TemplateRole52;
}

export interface Template52 {
  format: 'youspro-template-52';
  version: 2;
  id: string;
  name: string;
  category: TemplateCategory52;
  description: string;
  durationFrames: number;
  aspect: TemplateAspect52;
  keywords: string[];
  /** [bgFrom, bgTo, foreground, accent] for preview cards. */
  palette: string[];
  elements: TemplateElement52[];
}

interface Palette { bg1: string; bg2: string; fg: string; muted: string; accent: string; badgeBg: string; badgeFg: string; light: boolean }
const PALETTES: readonly Palette[] = [
  { bg1: '#020617', bg2: '#1e3a8a', fg: '#ffffff', muted: '#bfdbfe', accent: '#38bdf8', badgeBg: '#2563eb', badgeFg: '#ffffff', light: false },
  { bg1: '#1c0a00', bg2: '#9a3412', fg: '#fff7ed', muted: '#fed7aa', accent: '#f59e0b', badgeBg: '#b91c1c', badgeFg: '#ffffff', light: false },
  { bg1: '#022c22', bg2: '#065f46', fg: '#ecfdf5', muted: '#a7f3d0', accent: '#34d399', badgeBg: '#047857', badgeFg: '#ffffff', light: false },
  { bg1: '#2e1065', bg2: '#7c3aed', fg: '#f5f3ff', muted: '#ddd6fe', accent: '#c4b5fd', badgeBg: '#db2777', badgeFg: '#ffffff', light: false },
  { bg1: '#450a0a', bg2: '#991b1b', fg: '#fef2f2', muted: '#fecaca', accent: '#fbbf24', badgeBg: '#111827', badgeFg: '#fbbf24', light: false },
  { bg1: '#f8fafc', bg2: '#dbeafe', fg: '#0f172a', muted: '#475569', accent: '#2563eb', badgeBg: '#0f172a', badgeFg: '#ffffff', light: true },
  { bg1: '#fff7ed', bg2: '#fde68a', fg: '#451a03', muted: '#92400e', accent: '#d97706', badgeBg: '#b45309', badgeFg: '#ffffff', light: true },
  { bg1: '#0c0a09', bg2: '#44403c', fg: '#fafaf9', muted: '#d6d3d1', accent: '#e7c873', badgeBg: '#e7c873', badgeFg: '#1c1917', light: false },
  { bg1: '#082f49', bg2: '#0e7490', fg: '#ecfeff', muted: '#a5f3fc', accent: '#22d3ee', badgeBg: '#f59e0b', badgeFg: '#451a03', light: false },
  { bg1: '#831843', bg2: '#db2777', fg: '#fdf2f8', muted: '#fbcfe8', accent: '#fde68a', badgeBg: '#ffffff', badgeFg: '#9d174d', light: false },
  { bg1: '#111827', bg2: '#065f46', fg: '#f0fdf4', muted: '#bbf7d0', accent: '#4ade80', badgeBg: '#16a34a', badgeFg: '#ffffff', light: false },
  { bg1: '#fef3c7', bg2: '#fbbf24', fg: '#451a03', muted: '#78350f', accent: '#b91c1c', badgeBg: '#b91c1c', badgeFg: '#ffffff', light: true },
  { bg1: '#18181b', bg2: '#4c1d95', fg: '#faf5ff', muted: '#ddd6fe', accent: '#a78bfa', badgeBg: '#7c3aed', badgeFg: '#ffffff', light: false },
  { bg1: '#0f172a', bg2: '#0f766e', fg: '#f0fdfa', muted: '#99f6e4', accent: '#2dd4bf', badgeBg: '#f97316', badgeFg: '#ffffff', light: false },
  { bg1: '#fdf2f8', bg2: '#fbcfe8', fg: '#500724', muted: '#9d174d', accent: '#db2777', badgeBg: '#db2777', badgeFg: '#ffffff', light: true },
  { bg1: '#1a2e05', bg2: '#3f6212', fg: '#f7fee7', muted: '#d9f99d', accent: '#a3e635', badgeBg: '#365314', badgeFg: '#ecfccb', light: false },
];

const IN_ANIMS: readonly AnimationPreset[] = [
  'rise', 'scale', 'slide', 'words', 'pop', 'tracking', 'lines', 'bounce',
  'drop', 'blur-in', 'typewriter', 'wave', 'swing', 'elastic', 'flip', 'glow',
];
const OUT_ANIMS: readonly AnimationPreset[] = ['fade', 'slide', 'scale', 'zoom-out', 'fade'];

const anim52 = (preset: AnimationPreset, frames: number, out: AnimationPreset = 'fade'): ClipAnimation => ({
  in: { preset, durationFrames: frames, easing: 'ease-out' },
  out: { preset: out, durationFrames: Math.min(12, frames), easing: 'ease-in' },
});

interface Spec {
  id: string; name: string; kicker: string; headline: string; sub: string;
  badge: string; shape: string; layout: number;
}
type SpecRow = readonly [string, string, string, string, string, string, string, number];
const spec = (r: SpecRow): Spec => ({
  id: r[0], name: r[1], kicker: r[2], headline: r[3], sub: r[4], badge: r[5], shape: r[6], layout: r[7],
});

/**
 * Twelve distinct layout builders. Each composes background, sticker
 * decoration, accent shape and staggered Arabic texts differently
 * (alignment, panels, rotation, corners, lists, quote typography), so
 * templates sharing a category still look and move differently.
 * Coordinates are sequence px offsets from frame center (1920×1080 ref);
 * vertical/square aspects narrow the text boxes and stretch the stack.
 */
function buildElements(
  s: Spec, p: Palette, aspect: TemplateAspect52, duration: number,
  inAnim: AnimationPreset, outAnim: AnimationPreset, angle: number,
): TemplateElement52[] {
  const vertical = aspect === '9:16' || aspect === '4:5';
  const W = vertical ? 880 : 1400;               // headline box width
  const subW = vertical ? 800 : 1150;
  const yMul = aspect === '9:16' ? 1.55 : aspect === '4:5' ? 1.2 : 1;
  const els: TemplateElement52[] = [];
  let n = 0;
  const push = (el: Omit<TemplateElement52, 'elementId'>): void => {
    els.push({ ...el, elementId: `${s.id}-el${n++}` });
  };
  const bgEl = (): void => push({
    kind: 'background', name: 'خلفية القالب', layer: 0, offsetFrames: 0,
    durationFrames: duration, transform: defaultTransform(), opacity: 1,
    background: { type: 'gradient', color1: p.bg1, color2: p.bg2, angle },
    role: 'background',
  });
  const shapeEl = (
    name: string, catalogId: string, w: number, h: number,
    t: Partial<Transform>, role: TemplateRole52 = 'decoration', offset = 0, opacity = 1,
  ): void => push({
    kind: 'shape', name, layer: role === 'accent' ? 1 : 2, offsetFrames: offset,
    durationFrames: duration - offset,
    transform: { ...defaultTransform(), ...t }, opacity,
    shape: { catalogId, width: w, height: h, flipX: false, flipY: false },
    animation: anim52('scale', 18, outAnim), role,
  });
  const textEl = (
    name: string, role: TemplateRole52, content: string,
    style: Partial<TextStyle>, t: Partial<Transform>, offset: number,
    preset: AnimationPreset = inAnim,
  ): void => push({
    kind: 'text', name, layer: role === 'badge' ? 6 : role === 'headline' ? 4 : 5,
    offsetFrames: offset, durationFrames: duration - offset,
    transform: { ...defaultTransform(), ...t }, opacity: 1, text: content,
    textStyle: {
      ...defaultTextStyle(), color: p.fg, shadowBlur: p.light ? 0 : 12, ...style,
    },
    animation: anim52(preset, 16 + (offset % 3) * 4, outAnim), role,
  });
  const kicker = (t: Partial<Transform>, align: TextStyle['align'] = 'center', offset = 4): void =>
    textEl('تمهيد', 'kicker', s.kicker, {
      fontSize: 40, color: p.accent, align, boxWidth: subW, boxHeight: 80,
    }, t, offset, 'tracking');
  const headline = (
    t: Partial<Transform>, align: TextStyle['align'] = 'center', size = 104, offset = 10,
    extra: Partial<TextStyle> = {},
  ): void => textEl('العنوان الرئيسي', 'headline', s.headline, {
    fontSize: vertical ? Math.min(size, 88) : size, align, boxWidth: W, boxHeight: 300, ...extra,
  }, t, offset);
  const sub = (t: Partial<Transform>, align: TextStyle['align'] = 'center', offset = 20): void =>
    textEl('الوصف', 'subheadline', s.sub, {
      fontSize: 44, fontWeight: 400, color: p.muted, align, boxWidth: subW, boxHeight: 170,
    }, t, offset, 'fade');
  const badge = (t: Partial<Transform>, offset = 28): void =>
    textEl('شارة', 'badge', s.badge, {
      fontSize: 42, color: p.badgeFg, boxWidth: 640, boxHeight: 100,
      backgroundColor: p.badgeBg, backgroundOpacity: 1, padding: 18, cornerRadius: 50,
      shadowBlur: 0,
    }, t, offset, 'pop');
  const accentLine = (x: number, y: number, w = 420, rotation = 0): void =>
    shapeEl('خط مميز', '001_line', w, 18, { x, y, rotation }, 'accent', 6);

  bgEl();
  switch (s.layout % 12) {
    case 0: // hero center: emblem above, stacked center texts
      shapeEl('شعار بصري', s.shape, 260, 260, { y: -300 * yMul });
      kicker({ y: -120 * yMul });
      headline({ y: 20 * yMul });
      sub({ y: 210 * yMul });
      badge({ y: 360 * yMul });
      break;
    case 1: // split: emblem right, start-aligned texts left (RTL reading)
      shapeEl('شعار بصري', s.shape, 480, 480, { x: vertical ? 0 : 560, y: vertical ? -430 : -40 });
      kicker({ x: vertical ? 0 : -330, y: (vertical ? -120 : -250) * yMul }, vertical ? 'center' : 'start');
      headline({ x: vertical ? 0 : -330, y: (vertical ? 30 : -80) * yMul }, vertical ? 'center' : 'start', 92);
      accentLine(vertical ? 0 : -560, (vertical ? 190 : 90) * yMul, 360);
      sub({ x: vertical ? 0 : -330, y: (vertical ? 290 : 200) * yMul }, vertical ? 'center' : 'start');
      badge({ x: vertical ? 0 : -480, y: (vertical ? 450 : 350) * yMul });
      break;
    case 2: // split mirrored: emblem left, end-aligned texts right
      shapeEl('شعار بصري', s.shape, 440, 440, { x: vertical ? 0 : -580, y: vertical ? 430 : 60 });
      kicker({ x: vertical ? 0 : 330, y: (vertical ? -430 : -260) * yMul }, vertical ? 'center' : 'end');
      headline({ x: vertical ? 0 : 330, y: (vertical ? -280 : -90) * yMul }, vertical ? 'center' : 'end', 92);
      sub({ x: vertical ? 0 : 330, y: (vertical ? -90 : 110) * yMul }, vertical ? 'center' : 'end');
      badge({ x: vertical ? 0 : 500, y: (vertical ? 60 : 300) * yMul });
      break;
    case 3: // lower third: panel band at bottom, badge top corner
      shapeEl('شعار بصري', s.shape, 200, 200, { x: vertical ? -280 : -760, y: -380 * yMul });
      badge({ x: vertical ? 180 : 640, y: -400 * yMul }, 6);
      kicker({ x: vertical ? 0 : -160, y: 190 * yMul }, vertical ? 'center' : 'start', 8);
      headline({ x: vertical ? 0 : -160, y: 320 * yMul }, vertical ? 'center' : 'start', 80, 12, {
        backgroundColor: p.light ? '#ffffff' : '#020617', backgroundOpacity: 0.78,
        padding: 26, cornerRadius: 16, boxWidth: vertical ? 880 : 1500, boxHeight: 190,
      });
      sub({ x: vertical ? 0 : -160, y: 450 * yMul }, vertical ? 'center' : 'start', 22);
      break;
    case 4: // top banner kicker, headline mid, emblem bottom corner
      textEl('شريط علوي', 'kicker', s.kicker, {
        fontSize: 44, color: p.badgeFg, boxWidth: vertical ? 880 : 1920, boxHeight: 110,
        backgroundColor: p.badgeBg, backgroundOpacity: 1, padding: 20, cornerRadius: 0, shadowBlur: 0,
      }, { y: -470 * yMul }, 4, 'slide');
      headline({ y: -160 * yMul }, 'center', 112);
      accentLine(0, 30 * yMul, 560);
      sub({ y: 150 * yMul });
      shapeEl('شعار بصري', s.shape, 220, 220, { x: vertical ? 300 : 740, y: 350 * yMul }, 'decoration', 24);
      badge({ x: vertical ? -140 : -420, y: 360 * yMul });
      break;
    case 5: // card: centered panel texts, emblem overlapping top edge
      headline({ y: -60 * yMul }, 'center', 88, 10, {
        backgroundColor: p.light ? '#ffffff' : '#0f172a', backgroundOpacity: 0.88,
        padding: 40, cornerRadius: 36, boxWidth: vertical ? 900 : 1280, boxHeight: 330,
      });
      shapeEl('شعار بصري', s.shape, 210, 210, { y: -300 * yMul }, 'decoration', 2);
      kicker({ y: -170 * yMul }, 'center', 14);
      sub({ y: 170 * yMul }, 'center', 22);
      badge({ y: 330 * yMul });
      break;
    case 6: // diagonal energy: rotated headline + slanted accents
      shapeEl('شريط مائل', '069_minus', 1500, 90, { y: -330 * yMul, rotation: -8 }, 'accent', 0, 0.5);
      shapeEl('شعار بصري', s.shape, 300, 300, { x: vertical ? 260 : 660, y: -300 * yMul, rotation: 10 });
      kicker({ x: vertical ? 0 : -240, y: -210 * yMul, rotation: -3 }, vertical ? 'center' : 'start');
      headline({ x: vertical ? 0 : -240, y: -40 * yMul, rotation: -3 }, vertical ? 'center' : 'start', 100);
      sub({ x: vertical ? 0 : -240, y: 160 * yMul, rotation: -3 }, vertical ? 'center' : 'start');
      badge({ x: vertical ? 0 : -520, y: 330 * yMul, rotation: -3 });
      break;
    case 7: // framed: four corner ornaments around centered text
      for (const [cx, cy] of [[-800, -420], [800, -420], [-800, 420], [800, 420]] as const) {
        shapeEl('زخرفة ركن', s.shape, 150, 150,
          { x: vertical ? cx * 0.52 : cx, y: cy * yMul }, 'accent', 0, 0.9);
      }
      kicker({ y: -240 * yMul });
      headline({ y: -60 * yMul }, 'center', 108);
      accentLine(0, 110 * yMul, 480);
      sub({ y: 220 * yMul });
      badge({ y: 370 * yMul });
      break;
    case 8: // big badge burst: badge text over burst shape, headline aside
      shapeEl('انفجار الشارة', '111_explosion', 560, 560, { x: vertical ? 0 : -560, y: vertical ? -330 : -60 });
      textEl('شارة كبيرة', 'badge', s.badge, {
        fontSize: 64, color: '#451a03', boxWidth: 460, boxHeight: 220, shadowBlur: 0,
      }, { x: vertical ? 0 : -560, y: vertical ? -330 : -60 }, 16, 'scale');
      kicker({ x: vertical ? 0 : 330, y: (vertical ? 40 : -260) * yMul }, vertical ? 'center' : 'start');
      headline({ x: vertical ? 0 : 330, y: (vertical ? 190 : -90) * yMul }, vertical ? 'center' : 'start', 90);
      sub({ x: vertical ? 0 : 330, y: (vertical ? 370 : 130) * yMul }, vertical ? 'center' : 'start');
      shapeEl('شعار بصري', s.shape, 170, 170, { x: vertical ? 320 : 780, y: 360 * yMul }, 'decoration', 26);
      break;
    case 9: { // list: headline top, three staggered bullet rows from sub
      const items = s.sub.split('•').map((x) => x.trim()).filter(Boolean);
      const rows = items.length >= 2 ? items.slice(0, 3) : [s.sub, s.kicker, s.badge];
      shapeEl('شعار بصري', s.shape, 190, 190, { x: vertical ? 320 : 760, y: -390 * yMul });
      kicker({ x: vertical ? 0 : -220, y: -400 * yMul }, vertical ? 'center' : 'start');
      headline({ x: vertical ? 0 : -220, y: -250 * yMul }, vertical ? 'center' : 'start', 88);
      rows.forEach((item, i) => {
        textEl(`نقطة ${i + 1}`, 'list-item', `✓ ${item}`, {
          fontSize: 46, fontWeight: 400, color: p.muted, align: vertical ? 'center' : 'start',
          boxWidth: vertical ? 860 : 1200, boxHeight: 100,
          backgroundColor: p.light ? '#ffffff' : '#020617', backgroundOpacity: 0.45,
          padding: 16, cornerRadius: 14,
        }, { x: vertical ? 0 : -300, y: (-40 + i * 150) * yMul }, 18 + i * 10, 'slide');
      });
      badge({ x: vertical ? 0 : -560, y: 430 * yMul }, 52);
      break;
    }
    case 10: // quote typography: Amiri, attribution, soft emblem
      shapeEl('شعار بصري', s.shape, 240, 240, { y: -330 * yMul }, 'decoration', 0, 0.95);
      kicker({ y: -180 * yMul }, 'center', 6);
      headline({ y: 0 }, 'center', 92, 12, { fontFamily: 'Amiri', lineHeight: 1.5 });
      accentLine(0, 190 * yMul, 340);
      textEl('المصدر', 'attribution', s.sub, {
        fontFamily: 'Amiri', fontSize: 42, fontWeight: 400, color: p.muted,
        boxWidth: subW, boxHeight: 110,
      }, { y: 290 * yMul }, 24, 'fade');
      badge({ y: 420 * yMul }, 34);
      break;
    default: // 11 minimal editorial: small kicker, bottom-left headline
      kicker({ x: vertical ? 0 : -480, y: -430 * yMul }, vertical ? 'center' : 'start', 4);
      shapeEl('شعار بصري', s.shape, 170, 170, { x: vertical ? 300 : 780, y: -410 * yMul });
      accentLine(vertical ? 0 : -620, 60 * yMul, 300);
      headline({ x: vertical ? 0 : -300, y: 210 * yMul }, vertical ? 'center' : 'start', 96);
      sub({ x: vertical ? 0 : -300, y: 380 * yMul }, vertical ? 'center' : 'start');
      badge({ x: vertical ? 0 : 620, y: 420 * yMul });
      break;
  }
  return els;
}

const SPECS: Record<TemplateCategory52, SpecRow[]> = {
  'انترو': [
    ['intro-neon-channel', 'انترو قناة نيون', 'أهلاً بكم في', 'قناة النور الرقمية', 'محتوى أسبوعي في التقنية والإبداع', 'اشترك الآن', '032_lightning', 0],
    ['intro-cinematic-logo', 'انترو شعار سينمائي', 'تقدّم لكم', 'استوديو الأفق', 'حكايات تُروى بالصورة والصوت', 'منذ 2020', '023_hexagon', 7],
    ['intro-podcast-wave', 'انترو بودكاست صوتي', 'بودكاست أسبوعي', 'حديث المساء', 'حوارات عميقة مع صنّاع التغيير', 'حلقة جديدة كل خميس', '136_sound_button', 1],
    ['intro-gaming-arena', 'انترو ألعاب حماسي', 'استعد للمعركة', 'ساحة الأبطال', 'بث مباشر وتحديات يومية', 'العب معنا', '105_star_8', 6],
    ['intro-cooking-show', 'انترو برنامج طبخ', 'من مطبخنا إلى مائدتكم', 'نكهات عربية', 'وصفات أصيلة بخطوات بسيطة', 'وصفة كل يوم', '047_donut', 2],
    ['intro-travel-vlog', 'انترو مدونة سفر', 'رحلة جديدة تبدأ', 'حول العالم بالعربية', 'مدن وشواطئ وتجارب لا تُنسى', 'تابع الرحلة', '033_sun', 11],
    ['intro-tech-review', 'انترو مراجعات تقنية', 'تقنية بلا تعقيد', 'مراجعة اليوم', 'نختبر الأجهزة قبل أن تشتريها', 'اختبار حقيقي', '100_display', 4],
    ['intro-kids-fun', 'انترو أطفال مرح', 'هيا نلعب ونتعلم', 'عالم الصغار', 'أغاني وقصص وأنشطة ممتعة', 'للأعمار 3–8', '036_smiley', 5],
    ['intro-news-program', 'انترو برنامج إخباري', 'نشرة المساء', 'الحدث اليوم', 'تغطية شاملة لأهم الأخبار', 'مباشر 9 مساءً', '137_movie_button', 3],
    ['intro-fitness-coach', 'انترو مدرب لياقة', 'صحتك أولاً', 'تمرين اليوم', 'برامج منزلية بلا معدات', 'ابدأ الآن', '127_home_button', 8],
    ['intro-documentary', 'انترو وثائقي هادئ', 'وثائقي خاص', 'ذاكرة المكان', 'رحلة في تاريخ المدن العربية', 'الجزء الأول', '034_moon', 10],
    ['intro-business-talk', 'انترو حوار أعمال', 'لقاءات ملهمة', 'روّاد الأعمال', 'قصص نجاح من السوق العربي', 'موسم جديد', '112_seal', 9],
  ],
  'عناوين متحركة': [
    ['title-bold-reveal', 'عنوان جريء منكشف', 'الفصل الأول', 'البداية الحقيقية', 'حيث تتغير كل القواعد', 'شاهد الآن', '049_right_arrow', 0],
    ['title-lower-name', 'اسم متحدث سفلي', 'ضيف الحلقة', 'د. سارة الحربي', 'استشارية التحول الرقمي', 'خبير معتمد', '028_ellipse', 3],
    ['title-chapter-two', 'عنوان فصل ثانٍ', 'الفصل الثاني', 'نقطة التحول', 'قرارات تصنع المستقبل', 'تابع القراءة', '063_curved_up_arrow', 11],
    ['title-quote-wisdom', 'عنوان اقتباس حكمة', 'قالوا قديماً', '«الوقت كالسيف إن لم تقطعه قطعك»', '— حكمة عربية خالدة', 'تأمل', '119_rect_callout', 10],
    ['title-breaking', 'عنوان خبر رئيسي', 'العنوان الأبرز', 'اتفاق تاريخي يُوقَّع اليوم', 'تفاصيل كاملة بعد قليل', 'تغطية خاصة', '032_lightning', 4],
    ['title-countdown', 'عنوان عدّ تنازلي', 'الانطلاق بعد', '3 • 2 • 1 انطلق!', 'استعد لأقوى لحظات الموسم', 'قريباً جداً', '111_explosion', 8],
    ['title-list-steps', 'عنوان خطوات مرقمة', 'دليلك العملي', 'ثلاث خطوات للنجاح', 'خطط بذكاء • نفّذ بثبات • قيّم وتطوّر', 'طبّق اليوم', '075_alternate_process', 9],
    ['title-split-name', 'عنوان منقسم جانبي', 'تعرف على', 'فريق العمل الجديد', 'خبرات متنوعة وهدف واحد', 'أهلاً بالجميع', '088_punched_tape', 1],
    ['title-frame-award', 'عنوان جائزة مؤطر', 'جائزة العام', 'أفضل محتوى عربي', 'تقديراً للإبداع والتميز', 'مبروك الفوز', '103_star_5', 7],
    ['title-diagonal-sale', 'عنوان تخفيض مائل', 'عرض الموسم', 'خصومات حتى 70٪', 'على جميع المنتجات المختارة', 'لفترة محدودة', '114_ribbon_2', 6],
    ['title-card-event', 'بطاقة فعالية', 'دعوة خاصة', 'ملتقى المبدعين 2026', 'الرياض • مركز الملك فهد الثقافي', 'سجّل مقعدك', '126_blank_button', 5],
    ['title-minimal-film', 'عنوان فيلم بسيط', 'فيلم قصير', 'آخر قطار إلى المدينة', 'إخراج: ليلى منصور', 'عرض أول', '137_movie_button', 2],
  ],
  'موشن جرافيك عربي': [
    ['motion-stats-growth', 'موشن نمو الإحصائيات', 'أرقام تتحدث', 'نمو بنسبة 148٪', 'مبيعات الربع الأخير مقارنة بالعام الماضي', 'بيانات موثقة', '065_curved_left_arrow', 1],
    ['motion-arabic-letters', 'موشن حروف عربية', 'جمال الحرف العربي', 'أ ب ت ث ج ح خ', 'رحلة الخط العربي عبر القرون', 'فن وتراث', '120_round_callout', 0],
    ['motion-map-route', 'موشن مسار خريطة', 'مسار الرحلة', 'من الرياض إلى جدة', '950 كم عبر الطائف ومكة المكرمة', '5 محطات', '004_curve', 2],
    ['motion-counter-users', 'موشن عدّاد مستخدمين', 'مجتمعنا يكبر', '250,000 مشترك', 'شكراً لثقتكم ودعمكم المتواصل', 'هدفنا مليون', '104_star_6', 8],
    ['motion-process-steps', 'موشن خطوات عملية', 'كيف نعمل؟', 'من الفكرة إلى الإطلاق', 'بحث • تصميم • تطوير • إطلاق', 'منهجية واضحة', '074_process', 9],
    ['motion-compare-bars', 'موشن مقارنة أعمدة', 'مقارنة سريعة', 'قبل وبعد التطوير', 'سرعة مضاعفة واستهلاك أقل للطاقة', 'نتائج مختبرة', '009_rectangle', 4],
    ['motion-calligraphy', 'موشن خط عربي', 'لوحة خطية متحركة', 'بسم الله الرحمن الرحيم', 'بخط الثلث الجلي على مهل', 'خطاط معتمد', '118_vertical_scroll', 10],
    ['motion-timeline', 'موشن خط زمني', 'محطات تاريخية', 'مئة عام من التقدم', 'من أول بث إذاعي إلى البث الرقمي', 'من 1926 إلى 2026', '003_line_double_arrow', 11],
    ['motion-pie-share', 'موشن حصة سوقية', 'توزيع السوق', 'حصتنا 42٪ من السوق', 'الصدارة للعام الثالث على التوالي', 'تقرير سنوي', '042_pie', 5],
    ['motion-weather-map', 'موشن طقس متحرك', 'حالة الطقس غداً', 'مشمس مع نسيم شمالي', 'العظمى 34° والصغرى 21° في العاصمة', 'تحديث صباحي', '033_sun', 3],
    ['motion-energy-flow', 'موشن تدفق طاقة', 'طاقة متجددة', 'شمس ورياح وماء', 'نحو مستقبل أخضر مستدام للجميع', 'رؤية 2030', '115_wave', 6],
    ['motion-ramadan-crescent', 'موشن هلال رمضان', 'أجواء رمضانية', 'رمضان كريم', 'تقبل الله صيامكم وقيامكم', 'شهر الخير', '034_moon', 7],
  ],
  'اجتماعي': [
    ['social-reel-hook', 'هوك ريلز قوي', 'توقف عن التمرير!', 'سرّ لم يخبرك به أحد', 'شاهد حتى النهاية لتعرف الإجابة', 'شارك صديقك', '032_lightning', 0],
    ['social-follow-cta', 'دعوة متابعة', 'انضم إلينا', 'تابعنا للمزيد', 'محتوى يومي يلهمك ويطوّر مهاراتك', 'فعّل الجرس', '031_heart', 5],
    ['social-before-after', 'قبل وبعد', 'تحول مذهل', 'قبل × بعد', 'نتيجة 30 يوماً من الالتزام اليومي', 'ابدأ تحديك', '053_left_right_arrow', 1],
    ['social-question', 'سؤال للمتابعين', 'رأيك يهمنا', 'ما اختيارك؟', 'اكتب إجابتك في التعليقات الآن', 'نقرأ كل الردود', '128_help_button', 4],
    ['social-tips-list', 'نصائح سريعة', 'احفظ المنشور', '5 نصائح ذهبية', 'نظّم وقتك • ركّز على هدف واحد • راجع تقدمك', 'احفظه لاحقاً', '112_seal', 9],
    ['social-live-now', 'بث مباشر الآن', 'نحن على الهواء', 'بث مباشر الآن', 'اسألنا أي شيء وسنجيب فوراً', 'انضم للبث', '136_sound_button', 3],
    ['social-thank-you', 'شكر للمتابعين', 'من القلب', 'شكراً 100 ألف مرة', 'وجودكم هو سر استمرارنا وتطورنا', 'نحبكم', '031_heart', 7],
    ['social-trend-challenge', 'تحدي رائج', 'تحدي الأسبوع', 'جرّب هذا التحدي', 'صوّر محاولتك وشاركها معنا اليوم', '#تحدي_الأسبوع', '111_explosion', 6],
    ['social-quote-day', 'اقتباس اليوم', 'حكمة اليوم', '«من جدّ وجد ومن زرع حصد»', 'ابدأ يومك بهذه الطاقة الإيجابية', 'صباح الخير', '035_cloud', 10],
    ['social-story-poll', 'استطلاع قصة', 'صوّت الآن', 'قهوة أم شاي؟', 'نتيجتكم ستحدد موضوع الغد', 'شارك بصوتك', '029_circle', 2],
    ['social-new-video', 'فيديو جديد', 'نزل الآن', 'فيديو جديد على القناة', 'رابط المشاهدة في أول تعليق', 'شاهده الآن', '130_forward_button', 8],
    ['social-minimal-vibe', 'أجواء هادئة', 'لحظة هدوء', 'تنفس بعمق', 'دقيقة واحدة من السكون تعيد توازنك', 'استرخِ', '116_double_wave', 11],
  ],
  'أعمال': [
    ['biz-quarter-results', 'نتائج ربع سنوية', 'تقرير الأداء', 'أرباح الربع الثالث', 'نمو الإيرادات بنسبة 23٪ عن العام الماضي', 'نتائج قياسية', '065_curved_left_arrow', 1],
    ['biz-new-branch', 'افتتاح فرع جديد', 'نقترب منكم أكثر', 'افتتحنا فرعنا الجديد', 'حي الياسمين — طريق الملك فهد', 'زورونا اليوم', '127_home_button', 0],
    ['biz-team-values', 'قيم الفريق', 'ثقافتنا', 'قيمنا الأساسية', 'الشفافية • الجودة • رضا العميل', 'نعمل بها يومياً', '023_hexagon', 9],
    ['biz-investor-pitch', 'عرض مستثمرين', 'فرصة استثمارية', 'جولة تمويل جديدة', 'نبحث عن شركاء لبناء المستقبل معنا', 'تواصل معنا', '112_seal', 5],
    ['biz-webinar', 'ندوة إلكترونية', 'ندوة مجانية', 'التسويق الرقمي الحديث', 'الثلاثاء 8 مساءً بتوقيت الرياض', 'احجز مقعدك', '100_display', 4],
    ['biz-partnership', 'إعلان شراكة', 'شراكة استراتيجية', 'معاً نحو الأفضل', 'تعاون يجمع الخبرة والابتكار', 'إعلان رسمي', '086_connector', 2],
    ['biz-job-hiring', 'إعلان توظيف', 'انضم لفريقنا', 'نبحث عن مصمم موشن', 'خبرة سنتين وملف أعمال قوي', 'قدّم الآن', '080_document', 3],
    ['biz-ceo-quote', 'كلمة الرئيس التنفيذي', 'رسالة القيادة', '«العميل أولاً دائماً»', '— الرئيس التنفيذي للشركة', 'رؤيتنا', '119_rect_callout', 10],
    ['biz-milestone', 'إنجاز مؤسسي', 'محطة مهمة', 'مليون عميل يثق بنا', 'شكراً لشركائنا وفريقنا الرائع', 'إنجاز جماعي', '103_star_5', 7],
    ['biz-conference', 'مؤتمر أعمال', 'المؤتمر السنوي', 'قمة الابتكار 2026', 'أكثر من 50 متحدثاً من 12 دولة', 'سجّل مبكراً', '137_movie_button', 6],
    ['biz-service-launch', 'إطلاق خدمة', 'خدمة جديدة', 'استشارات عن بُعد', 'احجز جلستك الأولى مجاناً هذا الأسبوع', 'جرّب الآن', '126_blank_button', 8],
    ['biz-annual-report', 'تقرير سنوي', 'حصاد العام', 'التقرير السنوي 2026', 'أرقام وإنجازات وخطط العام القادم', 'اقرأ التقرير', '081_multidocument', 11],
  ],
  'أخبار': [
    ['news-breaking-bar', 'شريط خبر عاجل', 'عاجل', 'قرارات جديدة تُعلن الآن', 'تابعوا التغطية المباشرة لحظة بلحظة', 'مباشر', '032_lightning', 3],
    ['news-weather-alert', 'تنبيه طقس', 'تحذير جوي', 'أمطار غزيرة متوقعة', 'الدفاع المدني يدعو لأخذ الحيطة والحذر', 'تنبيه رسمي', '035_cloud', 4],
    ['news-election', 'تغطية انتخابات', 'الاستحقاق الانتخابي', 'نتائج الفرز الأولية', 'نسب المشاركة تجاوزت التوقعات', 'تغطية خاصة', '112_seal', 1],
    ['news-economy', 'نشرة اقتصادية', 'الأسواق اليوم', 'المؤشر يغلق مرتفعاً', 'مكاسب قوية لقطاعي البنوك والطاقة', 'إغلاق السوق', '065_curved_left_arrow', 2],
    ['news-press-conf', 'مؤتمر صحفي', 'مؤتمر صحفي', 'تصريحات رسمية مهمة', 'الوزير يعلن خطة التطوير الجديدة', 'بث مباشر', '136_sound_button', 0],
    ['news-traffic', 'حالة المرور', 'حركة المرور', 'ازدحام على الطريق الدائري', 'يُنصح باستخدام الطرق البديلة', 'تحديث مروري', '049_right_arrow', 3],
    ['news-health', 'نشرة صحية', 'صحتك تهمنا', 'حملة تطعيم موسعة', 'المراكز الصحية تستقبل المراجعين مجاناً', 'خبر صحي', '068_plus', 5],
    ['news-culture', 'خبر ثقافي', 'الثقافة والفنون', 'مهرجان التراث ينطلق', 'فعاليات تجمع الحرفيين والفنانين', 'دعوة عامة', '114_ribbon_2', 7],
    ['news-tech', 'خبر تقني', 'التقنية اليوم', 'إطلاق شبكة الجيل الجديد', 'سرعات قياسية تصل إلى المدن الكبرى', 'خبر تقني', '100_display', 6],
    ['news-obituary', 'نعي رسمي', 'ببالغ الحزن والأسى', 'ننعى فقيد الوطن', 'إنا لله وإنا إليه راجعون', 'تعزية', '034_moon', 10],
    ['news-fact-check', 'تحقق من خبر', 'تحقق قبل النشر', 'حقيقة الادعاء المتداول', 'فريقنا راجع المصادر الرسمية كاملة', 'لا للإشاعات', '128_help_button', 9],
    ['news-morning-brief', 'موجز الصباح', 'صباح الخير', 'أهم عناوين اليوم', 'سياسة واقتصاد ورياضة في خمس دقائق', 'موجز يومي', '033_sun', 11],
  ],
  'رياضة': [
    ['sport-match-day', 'يوم المباراة', 'قمة الجولة', 'الأهلي × الاتحاد', 'ملعب الجوهرة — الجمعة 9 مساءً', 'احجز تذكرتك', '032_lightning', 0],
    ['sport-final-score', 'النتيجة النهائية', 'انتهت المباراة', 'فوز مستحق 3 — 1', 'هاتريك تاريخي لنجم الفريق الأول', 'مبروك الفوز', '111_explosion', 8],
    ['sport-champion', 'بطل الدوري', 'رسمياً', 'أبطال الدوري 2026', 'موسم استثنائي توّج بالذهب', 'البطل', '103_star_5', 7],
    ['sport-transfer', 'صفقة انتقال', 'سوق الانتقالات', 'صفقة الموسم تمت', 'النجم الدولي يوقّع لأربعة مواسم', 'رسمياً', '080_document', 4],
    ['sport-lineup', 'تشكيلة الفريق', 'التشكيلة الأساسية', 'خطة 4-3-3 هجومية', 'عودة القائد بعد غياب طويل للإصابة', 'قبل المباراة', '086_connector', 9],
    ['sport-marathon', 'ماراثون المدينة', 'سباق التحمل', 'ماراثون الرياض الدولي', '42 كيلومتراً عبر معالم العاصمة', 'سجّل الآن', '049_right_arrow', 6],
    ['sport-gym-challenge', 'تحدي لياقة', 'تحدي 30 يوماً', 'جسم أقوى في شهر', 'تمارين يومية وتغذية متوازنة', 'ابدأ اليوم', '068_plus', 1],
    ['sport-derby-hype', 'حماس الديربي', 'ديربي العاصمة', 'ليلة لا تُنسى', 'جماهير غفيرة وأجواء استثنائية', 'كونوا بالموعد', '105_star_8', 2],
    ['sport-medal', 'ميدالية ذهبية', 'إنجاز أولمبي', 'ذهب للوطن', 'رقم قياسي جديد في سباق 100 متر', 'فخرنا', '112_seal', 5],
    ['sport-coach-quote', 'تصريح المدرب', 'بعد المباراة', '«لعبنا بروح الأبطال»', '— مدرب الفريق في المؤتمر الصحفي', 'تصريح', '119_rect_callout', 10],
    ['sport-standings', 'جدول الترتيب', 'صدارة الدوري', 'الفرق الثلاثة الأولى', 'نقطة واحدة تفصل المتصدر عن ملاحقيه', 'بعد الجولة 20', '075_alternate_process', 3],
    ['sport-youth-academy', 'أكاديمية ناشئين', 'مستقبل الكرة', 'أكاديمية الناشئين', 'تسجيل مفتوح للأعمار 8–16 سنة', 'انضم إلينا', '036_smiley', 11],
  ],
  'مناسبات': [
    ['event-wedding-invite', 'دعوة زفاف', 'يسرّنا دعوتكم', 'أحمد ♥ سارة', 'السبت 14 فبراير — قاعة النور الكبرى', 'حضوركم يسعدنا', '031_heart', 7],
    ['event-birthday', 'عيد ميلاد', 'يوم مميز', 'عيد ميلاد سعيد يا نورة', 'سنة جديدة مليئة بالفرح والنجاح', 'كل عام وأنت بخير', '047_donut', 0],
    ['event-graduation', 'حفل تخرج', 'حصاد السنوات', 'مبروك التخرج', 'دفعة 2026 — كلية الهندسة', 'فخورون بكم', '103_star_5', 5],
    ['event-ramadan-greeting', 'تهنئة رمضان', 'شهر مبارك', 'رمضان كريم', 'أعاده الله عليكم بالخير والبركات', 'تقبل الله طاعتكم', '034_moon', 10],
    ['event-eid-greeting', 'تهنئة عيد', 'عيدكم مبارك', 'كل عام وأنتم بخير', 'عيد فطر سعيد على الجميع', 'عيد سعيد', '033_sun', 1],
    ['event-newborn', 'مولود جديد', 'بشرى سارة', 'رزقنا بمولودة', 'أهلاً بالصغيرة ليلى إلى عالمنا', 'بارك الله لكم', '035_cloud', 2],
    ['event-national-day', 'اليوم الوطني', 'وطننا الغالي', 'اليوم الوطني السعودي', 'همة حتى القمة — 23 سبتمبر', 'دام عزك يا وطن', '114_ribbon_2', 4],
    ['event-anniversary', 'ذكرى زواج', 'سنوات من الحب', 'عشر سنوات معاً', 'وما زالت الحكاية في بدايتها', 'ذكرى سعيدة', '031_heart', 11],
    ['event-baby-shower', 'حفل استقبال مولود', 'قريباً جداً', 'نستقبل صغيرنا', 'حفل استقبال المولود يوم الجمعة', 'شاركونا الفرحة', '036_smiley', 8],
    ['event-retirement', 'حفل تقاعد', 'شكراً لعطائك', 'مسيرة 35 عاماً', 'نودّع اليوم قامة من قامات العمل', 'وفقك الله', '112_seal', 3],
    ['event-housewarming', 'منزل جديد', 'بيت العمر', 'انتقلنا لمنزلنا الجديد', 'اللهم اجعله منزل خير وبركة', 'دعواتكم', '127_home_button', 6],
    ['event-charity-gala', 'حفل خيري', 'عطاء يجمعنا', 'أمسية الخير السنوية', 'ريع الحفل لدعم الأسر المتعففة', 'تبرع الآن', '068_plus', 9],
  ],
  'تعليم': [
    ['edu-lesson-intro', 'مقدمة درس', 'الدرس الثالث', 'مدخل إلى الكسور', 'مفهوم الكسر ومقارنة الكسور البسيطة', 'رياضيات', '042_pie', 0],
    ['edu-exam-tips', 'نصائح اختبار', 'استعداد ذكي', 'قبل الاختبار بيوم', 'راجع الملخص • نم مبكراً • جهّز أدواتك', 'بالتوفيق', '080_document', 9],
    ['edu-science-fact', 'حقيقة علمية', 'هل تعلم؟', 'الماء يغطي 71٪ من الأرض', 'ومعظمها مياه مالحة في المحيطات', 'معلومة اليوم', '028_ellipse', 8],
    ['edu-language', 'درس لغة عربية', 'لغتنا الجميلة', 'الفاعل والمفعول به', 'أمثلة تطبيقية من القرآن والشعر', 'نحو عربي', '120_round_callout', 1],
    ['edu-history', 'درس تاريخ', 'من صفحات التاريخ', 'قيام الدولة السعودية', 'محطات مفصلية في تاريخ الجزيرة', 'تاريخ وطن', '118_vertical_scroll', 10],
    ['edu-coding-kids', 'برمجة للأطفال', 'برمج لعبتك الأولى', 'مقدمة سكراتش', 'اسحب الكتل وابنِ مغامرتك الخاصة', 'للصغار', '100_display', 5],
    ['edu-study-plan', 'خطة مذاكرة', 'نظّم وقتك', 'خطة 7 أيام للمراجعة', 'ساعتان يومياً تكفيان للتميز', 'ابدأ الخطة', '074_process', 4],
    ['edu-physics', 'فيزياء مبسطة', 'قوانين الطبيعة', 'الجاذبية الأرضية', 'لماذا تسقط الأشياء نحو الأسفل؟', 'فيزياء', '052_down_arrow', 2],
    ['edu-english-words', 'كلمات إنجليزية', 'كلمة اليوم', 'Perseverance = المثابرة', 'جملة مثال: المثابرة مفتاح النجاح', 'تعلم يومياً', '128_help_button', 3],
    ['edu-math-trick', 'حيلة رياضية', 'احسب بسرعة', 'ضرب الأعداد في 11', 'حيلة ذكية تختصر عليك الوقت', 'جرّبها', '070_multiply', 6],
    ['edu-geography', 'جغرافيا العالم', 'حول العالم', 'أطول أنهار العالم', 'النيل والأمازون واليانغتسي', 'جغرافيا', '115_wave', 7],
    ['edu-motivation', 'تحفيز طلاب', 'رسالة للطلاب', '«العلم نور والجهل ظلام»', 'كل يوم تعلم شيئاً جديداً', 'استمر', '103_star_5', 11],
  ],
  'منتجات': [
    ['product-phone-launch', 'إطلاق هاتف', 'جديد كلياً', 'هاتف برو إكس الجديد', 'كاميرا 200 ميجابكسل وبطارية تدوم يومين', 'اطلب مسبقاً', '100_display', 1],
    ['product-price-drop', 'تخفيض سعر', 'عرض خاص', 'خصم 40٪ اليوم', 'على تشكيلة الشتاء كاملة في المتجر', 'تسوّق الآن', '111_explosion', 8],
    ['product-skincare', 'منتج عناية', 'بشرة مشرقة', 'سيروم فيتامين سي', 'نتائج ملحوظة خلال أسبوعين فقط', 'جرّبيه', '037_teardrop', 2],
    ['product-coffee', 'قهوة مختصة', 'محمصة محلية', 'بن عربي فاخر', 'تحميص طازج يصلك لباب بيتك', 'اطلب قهوتك', '047_donut', 0],
    ['product-watch', 'ساعة ذكية', 'رفيق صحتك', 'ساعة نبض برو', 'تتبع النوم والرياضة والأكسجين', 'إصدار 2026', '029_circle', 5],
    ['product-shoes', 'حذاء رياضي', 'انطلق بخفة', 'حذاء العدّائين', 'نعل مرن يمتص الصدمات بالكامل', 'مقاسات جديدة', '049_right_arrow', 6],
    ['product-perfume', 'عطر فاخر', 'عطر الموسم', 'عود وعنبر', 'ثبات يدوم 12 ساعة كاملة', 'هدية مثالية', '112_seal', 10],
    ['product-laptop', 'حاسوب محمول', 'قوة متنقلة', 'لابتوب الأعمال الرفيع', 'وزن 990 غراماً وأداء بلا حدود', 'ضمان سنتين', '100_display', 4],
    ['product-food-delivery', 'توصيل طعام', 'جائع؟', 'توصيل خلال 30 دقيقة', 'أشهى المطاعم تصل إلى بابك ساخنة', 'اطلب الآن', '127_home_button', 3],
    ['product-car', 'سيارة جديدة', 'قيادة المستقبل', 'كهربائية بالكامل', 'مدى 600 كم بشحنة واحدة', 'احجز تجربة قيادة', '063_curved_up_arrow', 11],
    ['product-bundle', 'حزمة منتجات', 'وفّر أكثر', 'حزمة العائلة الكاملة', 'ثلاثة منتجات بسعر منتجين فقط', 'عرض الحزمة', '081_multidocument', 9],
    ['product-limited', 'إصدار محدود', 'كمية محدودة', 'إصدار الذكرى العاشرة', '500 قطعة مرقمة حول العالم فقط', 'قبل النفاد', '103_star_5', 7],
  ],
};

const ASPECTS: Record<TemplateCategory52, readonly TemplateAspect52[]> = {
  'انترو': ['16:9', '16:9', '16:9', '9:16', '16:9', '9:16', '16:9', '1:1', '16:9', '9:16', '16:9', '16:9'],
  'عناوين متحركة': ['16:9', '16:9', '16:9', '16:9', '16:9', '9:16', '16:9', '16:9', '1:1', '9:16', '4:5', '16:9'],
  'موشن جرافيك عربي': ['16:9', '1:1', '16:9', '16:9', '16:9', '16:9', '4:5', '16:9', '1:1', '16:9', '16:9', '9:16'],
  'اجتماعي': ['9:16', '9:16', '9:16', '9:16', '4:5', '9:16', '1:1', '9:16', '4:5', '9:16', '9:16', '9:16'],
  'أعمال': ['16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '1:1', '16:9', '16:9', '16:9', '4:5', '16:9'],
  'أخبار': ['16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9', '16:9'],
  'رياضة': ['16:9', '16:9', '16:9', '16:9', '16:9', '9:16', '9:16', '16:9', '1:1', '16:9', '16:9', '4:5'],
  'مناسبات': ['4:5', '1:1', '16:9', '9:16', '1:1', '4:5', '16:9', '4:5', '1:1', '16:9', '1:1', '16:9'],
  'تعليم': ['16:9', '9:16', '1:1', '16:9', '16:9', '16:9', '4:5', '16:9', '9:16', '9:16', '16:9', '1:1'],
  'منتجات': ['16:9', '9:16', '4:5', '1:1', '16:9', '9:16', '4:5', '16:9', '9:16', '16:9', '1:1', '4:5'],
};

function buildCatalog(): Template52[] {
  const out: Template52[] = [];
  TEMPLATE_CATEGORIES_52.forEach((category, ci) => {
    SPECS[category].forEach((row, i) => {
      const s = spec(row);
      const palette = PALETTES[(ci * 5 + i * 3 + s.layout) % PALETTES.length]!;
      const aspect = ASPECTS[category][i]!;
      const duration = 105 + ((ci * 7 + i * 13 + s.layout * 9) % 6) * 15;
      const inAnim = IN_ANIMS[(ci * 3 + i * 5 + s.layout) % IN_ANIMS.length]!;
      const outAnim = OUT_ANIMS[(ci + i + s.layout) % OUT_ANIMS.length]!;
      const angle = [135, 90, 160, 45, 120, 180, 60, 100][(ci + i * 3) % 8]!;
      out.push({
        format: 'youspro-template-52', version: 2,
        id: `tpl52-${s.id}`, name: s.name, category,
        description: `${s.headline} — ${s.sub}`,
        durationFrames: duration, aspect,
        keywords: [category, s.kicker, s.badge, aspect],
        palette: [palette.bg1, palette.bg2, palette.fg, palette.accent],
        elements: (() => {
          const els = buildElements(s, palette, aspect, duration, inAnim, outAnim, angle);
          // applyTemplate maps one layer to one track, so layers must be
          // unique per element; renumber preserving paint order.
          els.map((e, i) => ({ e, i }))
            .sort((a, b) => a.e.layer - b.e.layer || a.i - b.i)
            .forEach(({ e }, rank) => { e.layer = rank; });
          return els;
        })(),
      });
    });
  });
  return out;
}

export const TEMPLATES_52: readonly Template52[] = buildCatalog();

export function templateById52(id: string): Template52 | undefined {
  return TEMPLATES_52.find((t) => t.id === id);
}
export function templatesByCategory52(category: TemplateCategory52): Template52[] {
  return TEMPLATES_52.filter((t) => t.category === category);
}
export function templateCategoryCounts52(): { category: TemplateCategory52; count: number }[] {
  return TEMPLATE_CATEGORIES_52.map((category) => ({
    category, count: templatesByCategory52(category).length,
  }));
}
export interface TemplateFilter52 {
  category?: TemplateCategory52; aspect?: TemplateAspect52; query?: string;
}
export function filterTemplates52(filter: TemplateFilter52 = {}): Template52[] {
  return TEMPLATES_52.filter((t) =>
    (filter.category === undefined || t.category === filter.category)
    && (filter.aspect === undefined || t.aspect === filter.aspect)
    && matchesQuery(filter.query ?? '', [t.id, t.name, t.category, t.description, ...t.keywords]));
}
export function searchTemplates52(query: string): Template52[] {
  return filterTemplates52({ query });
}

/** Content fingerprint (FNV-1a over element data, ids/names excluded):
 *  two templates that merely rename each other collide here. */
export function templateFingerprint52(t: Template52): string {
  const body = JSON.stringify(t.elements.map((e) => [
    e.kind, e.role, e.layer, e.offsetFrames, e.durationFrames, e.opacity,
    e.text ?? '', e.shape?.catalogId ?? '', e.background ?? null,
    e.transform, e.textStyle ? [e.textStyle.fontFamily, e.textStyle.fontSize, e.textStyle.color, e.textStyle.align] : null,
    e.animation ? [e.animation.in.preset, e.animation.out.preset] : null,
  ]));
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const ARABIC_RE = /[؀-ۿ]/;
/** Structural validation of a 5.2 template (catalog or user-supplied). */
export function validateTemplate52(v: unknown): Template52 {
  if (!isRecord(v)) fail('قالب 5.2 يجب أن يكون كائناً');
  if (v.format !== 'youspro-template-52' || v.version !== 2) fail('صيغة قالب 5.2 غير مدعومة');
  if (typeof v.id !== 'string' || !v.id || v.id.length > 128) fail('معرف قالب غير صالح');
  if (typeof v.name !== 'string' || !v.name) fail('اسم قالب غير صالح');
  if (!TEMPLATE_CATEGORIES_52.includes(v.category as TemplateCategory52)) fail('فئة قالب غير معروفة');
  if (typeof v.durationFrames !== 'number' || !Number.isInteger(v.durationFrames)
    || v.durationFrames < 30 || v.durationFrames > 3600) fail('مدة قالب غير صالحة');
  if (!Array.isArray(v.elements) || v.elements.length < 3 || v.elements.length > 32) {
    fail('عناصر القالب يجب أن تكون 3..32');
  }
  const seen = new Set<string>();
  let arabicTexts = 0;
  for (const raw of v.elements as unknown[]) {
    if (!isRecord(raw)) fail('عنصر قالب غير صالح');
    if (typeof raw.elementId !== 'string' || seen.has(raw.elementId)) fail('معرف عنصر مكرر أو مفقود');
    seen.add(raw.elementId);
    if (raw.kind === 'text') {
      if (typeof raw.text !== 'string' || !raw.text) fail('عنصر نص بلا نص');
      if (ARABIC_RE.test(raw.text)) arabicTexts++;
    }
    if (raw.kind === 'shape') {
      const catalogId = (raw.shape as { catalogId?: unknown } | undefined)?.catalogId;
      if (typeof catalogId !== 'string' || !shapeById(catalogId)) fail('شكل قالب غير معروف في الكتالوج');
    }
    if (typeof raw.offsetFrames !== 'number' || typeof raw.durationFrames !== 'number'
      || raw.offsetFrames < 0 || raw.durationFrames < 1
      || raw.offsetFrames + raw.durationFrames > (v.durationFrames as number)) {
      fail('توقيت عنصر خارج مدة القالب');
    }
  }
  if (arabicTexts === 0) fail('القالب بلا نص عربي قابل للتحرير');
  return clone(v) as unknown as Template52;
}

/** Convert to the existing TemplateData shape for applyTemplate. */
export function toTemplateData52(t: Template52): TemplateData {
  const valid = validateTemplate52(t);
  return {
    format: 'youspro-template', version: 1,
    id: valid.id, name: valid.name, category: valid.category,
    description: valid.description, durationFrames: valid.durationFrames,
    elements: valid.elements.map((e) => {
      const { elementId: _id, role: _role, ...rest } = e;
      return clone(rest);
    }),
  };
}

export interface InstantiatedTemplate52 {
  templateId: string;
  instanceId: string;
  name: string;
  category: TemplateCategory52;
  aspect: TemplateAspect52;
  durationFrames: number;
  /** Fresh editable elements: new ids, deep copies, no shared references
   *  with the catalog template or with other instances. */
  elements: (TemplateElement52 & { id: string })[];
}
export function instantiateTemplate52(
  t: Template52, idGen: () => string = newId,
): InstantiatedTemplate52 {
  const valid = validateTemplate52(t);
  return {
    templateId: valid.id, instanceId: idGen(), name: valid.name,
    category: valid.category, aspect: valid.aspect,
    durationFrames: valid.durationFrames,
    elements: valid.elements.map((e) => ({ ...clone(e), id: idGen() })),
  };
}

// ------------------------------------------------------------ transitions

export type Transition52Id =
  | 'ink-reveal' | 'torn-paper' | 'glass-shatter' | 'ripple-wave' | 'vortex-swirl'
  | 'pixel-sort' | 'rgb-shift-cut' | 'light-streak' | 'film-burn' | 'heart-iris'
  | 'star-iris' | 'hex-tiles' | 'checker-flip' | 'curtain-sway' | 'venetian-horizontal'
  | 'wave-wipe' | 'circle-grid' | 'diagonal-slice' | 'book-fold' | 'prism-split';

export interface TransitionParams52 {
  /** Edge softness 0..1 (feather of the reveal mask). */
  softness: number;
  /** Effect strength 0..1 (blur/distortion/shift amount). */
  intensity: number;
  direction: 'left' | 'right' | 'up' | 'down';
  /** Deterministic seed for tile/cell ordering. */
  seed: number;
  /** Accent/underlay color #rrggbb. */
  color: string;
}
export interface Transition52Entry {
  id: Transition52Id; nameAr: string; category: string; description: string;
  keywords: string[]; defaultDurationFrames: number; needsPrevious: boolean;
  preview: { durationFrames: number; colorA: string; colorB: string; loop: boolean };
  defaultParams: TransitionParams52;
}
const tr52 = (
  id: Transition52Id, nameAr: string, category: string, description: string,
  keywords: string[], frames: number, params: Partial<TransitionParams52> = {},
  needsPrevious = true,
): Transition52Entry => ({
  id, nameAr, category, description, keywords, defaultDurationFrames: frames,
  needsPrevious,
  preview: { durationFrames: 45, colorA: '#2563eb', colorB: '#f59e0b', loop: true },
  defaultParams: {
    softness: 0.35, intensity: 0.7, direction: 'right', seed: 52, color: '#f59e0b', ...params,
  },
});

export const TRANSITIONS_52: readonly Transition52Entry[] = [
  tr52('ink-reveal', 'انتشار الحبر', 'عضوية', 'ينتشر الجديد كبقعة حبر غير منتظمة الحواف', ['حبر', 'بقعة', 'عضوي'], 26, { softness: 0.6, color: '#111827' }),
  tr52('torn-paper', 'تمزيق الورق', 'عضوية', 'يتمزق القديم كالورق كاشفاً الجديد بحافة خشنة', ['ورق', 'تمزيق', 'خشن'], 22, { softness: 0.15, color: '#f5f5f4' }),
  tr52('glass-shatter', 'تحطم الزجاج', 'طاقة', 'يتحطم القديم إلى شظايا مثلثة تتطاير', ['زجاج', 'تحطم', 'شظايا'], 20, { intensity: 0.9 }),
  tr52('ripple-wave', 'تموّج الماء', 'عضوية', 'تموج دائري يشوّه الصورة ثم يستقر على الجديد', ['ماء', 'تموج', 'موجة'], 24, { intensity: 0.65 }),
  tr52('vortex-swirl', 'دوّامة', 'طاقة', 'يدور المشهد كدوامة نحو المركز ويخرج الجديد', ['دوامة', 'دوران', 'حلزون'], 24, { intensity: 0.85 }),
  tr52('pixel-sort', 'فرز البكسلات', 'رقمية', 'تُفرز البكسلات في خطوط ممتدة ثم تتجمع صورة جديدة', ['بكسل', 'فرز', 'رقمي'], 18, { intensity: 0.8 }),
  tr52('rgb-shift-cut', 'قطع إزاحة لونية', 'رقمية', 'تنفصل قنوات الألوان وتنزلق عند القطع', ['ألوان', 'إزاحة', 'تشويش'], 12, { intensity: 0.75 }),
  tr52('light-streak', 'خط ضوئي عابر', 'سينمائية', 'شعاع ضوئي يعبر الشاشة كاشفاً الجديد خلفه', ['ضوء', 'شعاع', 'عدسة'], 16, { softness: 0.5, color: '#fde68a' }, false),
  tr52('film-burn', 'احتراق الفيلم', 'سينمائية', 'يحترق إطار الفيلم من الحواف بتوهج برتقالي', ['فيلم', 'احتراق', 'قديم'], 22, { color: '#ea580c', softness: 0.55 }, false),
  tr52('heart-iris', 'فتحة قلب', 'أشكال', 'ينكشف الجديد من قلب يتسع من المركز', ['قلب', 'فتحة', 'رومانسي'], 24, { color: '#db2777' }),
  tr52('star-iris', 'فتحة نجمة', 'أشكال', 'ينكشف الجديد من نجمة خماسية دوّارة', ['نجمة', 'فتحة', 'احتفال'], 24, { color: '#fbbf24' }),
  tr52('hex-tiles', 'بلاطات سداسية', 'أشكال', 'تظهر بلاطات سداسية تباعاً بترتيب موجي', ['سداسي', 'بلاط', 'خلية'], 24),
  tr52('checker-flip', 'مربعات منقلبة', 'أشكال', 'تنقلب مربعات رقعة الشطرنج واحدة تلو الأخرى', ['مربعات', 'انقلاب', 'رقعة'], 24),
  tr52('curtain-sway', 'ستارة متمايلة', 'حركة', 'تنسحب ستارة متموجة كاشفة المشهد الجديد', ['ستارة', 'مسرح', 'تمايل'], 26, { softness: 0.45, color: '#7f1d1d' }),
  tr52('venetian-horizontal', 'شرائح أفقية', 'أشكال', 'شرائح أفقية تنفتح كستارة معدنية', ['شرائح', 'أفقي', 'ستارة'], 22),
  tr52('wave-wipe', 'مسح متموّج', 'حركة', 'حافة مسح جيبية تتموج أثناء العبور', ['مسح', 'موجة', 'حافة'], 20, { softness: 0.4 }),
  tr52('circle-grid', 'شبكة دوائر', 'أشكال', 'دوائر صغيرة تتسع في شبكة حتى تغطي الإطار', ['دوائر', 'شبكة', 'نقاط'], 24),
  tr52('diagonal-slice', 'شرائح قطرية', 'حركة', 'شرائح قطرية تنزلق باتجاهات متناوبة', ['شرائح', 'قطري', 'انزلاق'], 20, { intensity: 0.8 }),
  tr52('book-fold', 'طيّ كتاب', 'أشكال', 'ينطوي القديم كصفحة سميكة حول محور عمودي', ['كتاب', 'طي', 'صفحة'], 24),
  tr52('prism-split', 'انقسام منشوري', 'سينمائية', 'ينقسم المشهد إلى أشرطة منشورية ملونة تنزاح', ['منشور', 'ألوان', 'انقسام'], 18, { intensity: 0.7, color: '#38bdf8' }),
];

export function transitionById52(id: string): Transition52Entry | undefined {
  return TRANSITIONS_52.find((t) => t.id === id);
}
export function searchTransitions52(query: string): Transition52Entry[] {
  return TRANSITIONS_52.filter((t) =>
    matchesQuery(query, [t.id, t.nameAr, t.category, t.description, ...t.keywords]));
}
/** Fresh editable parameter copy (never the catalog object). */
export function defaultTransitionParams52(id: Transition52Id): TransitionParams52 {
  const entry = transitionById52(id);
  if (!entry) fail(`انتقال 5.2 غير معروف: ${id}`);
  return { ...entry!.defaultParams };
}
export function validateTransitionParams52(
  id: Transition52Id, input: Partial<TransitionParams52> = {},
): TransitionParams52 {
  const d = defaultTransitionParams52(id);
  const num = (v: unknown, fallback: number, label: string): number => {
    if (v === undefined) return fallback;
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${label} يجب أن يكون رقماً منتهياً`);
    return clamp01(v as number);
  };
  const direction = input.direction ?? d.direction;
  if (!['left', 'right', 'up', 'down'].includes(direction)) fail('اتجاه انتقال غير صالح');
  const color = input.color ?? d.color;
  if (!COLOR_RE.test(color)) fail('لون انتقال يجب أن يكون #rrggbb');
  const seed = input.seed ?? d.seed;
  if (!Number.isFinite(seed)) fail('بذرة انتقال غير صالحة');
  return {
    softness: num(input.softness, d.softness, 'نعومة الحافة'),
    intensity: num(input.intensity, d.intensity, 'شدة الانتقال'),
    direction, seed: Math.round(Math.abs(seed)) % 1_000_000, color: color.toLowerCase(),
  };
}

export interface TransitionMask52 {
  kind: 'alpha' | 'rects' | 'circle' | 'polygon' | 'cells';
  /** Fraction of the frame the incoming clip covers, 0..1. */
  coverage: number;
  /** Edge feather width as frame fraction. */
  feather: number;
  rects: { x0: number; y0: number; x1: number; y1: number }[];
  circle: { cx: number; cy: number; r: number } | null;
  polygon: { x: number; y: number }[];
  /** Revealed cell indices for tile transitions (grid cols×rows). */
  cells: number[]; cols: number; rows: number;
}
export interface TransitionState52 {
  id: Transition52Id;
  progress: number;
  eased: number;
  inOpacity: number; outOpacity: number;
  inOffsetX: number; inOffsetY: number; outOffsetX: number; outOffsetY: number;
  inScale: number; outScale: number;
  inRotationDeg: number; outRotationDeg: number;
  inBlurPx: number; outBlurPx: number;
  /** RGB channel separation in px at 1080p reference. */
  rgbShiftPx: number;
  /** Generic warp/distortion strength 0..1 for shader consumers. */
  distortion: number;
  mask: TransitionMask52;
  underlayColor: string | null;
  underlayOpacity: number;
}

const cellOrder = (count: number, seed: number): number[] => {
  const rand = seededRandom(seed * 977 + count);
  return Array.from({ length: count }, (_, i) => i)
    .map((i) => ({ i, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.i);
};

/**
 * Pure transition evaluator: state at progress t (0 = fully outgoing,
 * 1 = fully incoming, exactly identity for the incoming clip).
 * Reduced motion collapses every type to a plain cross-dissolve.
 * Preview cards sample this directly — no rendering side effects.
 */
export function evaluateTransition52(
  id: Transition52Id, t: number,
  paramsInput: Partial<TransitionParams52> = {},
  options: { reducedMotion?: boolean } = {},
): TransitionState52 {
  if (!Number.isFinite(t)) fail('تقدم الانتقال غير منتهٍ');
  const params = validateTransitionParams52(id, paramsInput);
  const p = clamp01(t);
  const e = easeInOut(p);
  const s = params.intensity;
  const feather = params.softness * 0.25;
  const dirSign = params.direction === 'left' || params.direction === 'up' ? -1 : 1;
  const horizontal = params.direction === 'left' || params.direction === 'right';
  const state: TransitionState52 = {
    id, progress: p, eased: e,
    inOpacity: 1, outOpacity: 1,
    inOffsetX: 0, inOffsetY: 0, outOffsetX: 0, outOffsetY: 0,
    inScale: 1, outScale: 1, inRotationDeg: 0, outRotationDeg: 0,
    inBlurPx: 0, outBlurPx: 0, rgbShiftPx: 0, distortion: 0,
    mask: {
      kind: 'alpha', coverage: e, feather, rects: [], circle: null,
      polygon: [], cells: [], cols: 0, rows: 0,
    },
    underlayColor: null, underlayOpacity: 0,
  };
  if (options.reducedMotion) {
    state.inOpacity = p; state.mask.coverage = p;
    return state;
  }
  const bell = Math.sin(p * Math.PI); // 0 at both ends, 1 mid-way
  const tiles = (cols: number, rows: number, wave: boolean): void => {
    const total = cols * rows;
    const order = wave
      ? Array.from({ length: total }, (_, i) => i).sort((a, b) => {
          const da = (a % cols) / cols + Math.floor(a / cols) / rows;
          const db = (b % cols) / cols + Math.floor(b / cols) / rows;
          return da - db;
        })
      : cellOrder(total, params.seed);
    const shown = Math.round(e * total);
    state.mask = {
      ...state.mask, kind: 'cells', coverage: shown / total,
      cells: order.slice(0, shown).sort((a, b) => a - b), cols, rows,
    };
    if (p >= 1) state.mask.coverage = 1;
    if (p <= 0) { state.mask.coverage = 0; state.mask.cells = []; }
  };
  const polygonReveal = (points: { x: number; y: number }[], coverage: number): void => {
    state.mask = { ...state.mask, kind: 'polygon', polygon: points, coverage: clamp01(coverage) };
  };
  const starPoints = (cx: number, cy: number, r: number, rot: number): { x: number; y: number }[] =>
    Array.from({ length: 10 }, (_, i) => {
      const a = rot + (i * Math.PI) / 5 - Math.PI / 2;
      const rad = i % 2 === 0 ? r : r * 0.45;
      return { x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad * 1.4 };
    });
  const heartPoints = (cx: number, cy: number, r: number): { x: number; y: number }[] =>
    Array.from({ length: 28 }, (_, i) => {
      const a = (i / 28) * Math.PI * 2;
      const x = 16 * Math.sin(a) ** 3;
      const y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a);
      return { x: cx + (x / 17) * r, y: cy - (y / 17) * r * 1.35 };
    });

  switch (id) {
    case 'ink-reveal': {
      const r = e * 1.05;
      const pts = Array.from({ length: 24 }, (_, i) => {
        const a = (i / 24) * Math.PI * 2;
        const wobble = 1 + 0.22 * s * Math.sin(a * 3 + params.seed) * (1 - e);
        return { x: 0.5 + Math.cos(a) * r * wobble, y: 0.5 + Math.sin(a) * r * 1.5 * wobble };
      });
      polygonReveal(pts, e);
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.35 * s;
      break;
    }
    case 'torn-paper': {
      const edge = dirSign > 0 ? e : 1 - e;
      const pts: { x: number; y: number }[] = [];
      const rand = seededRandom(params.seed * 31 + 7);
      const jitters = Array.from({ length: 13 }, () => (rand() - 0.5) * 0.07 * s * bell);
      if (horizontal) {
        pts.push({ x: dirSign > 0 ? 0 : 1, y: 0 });
        jitters.forEach((j, i) => pts.push({ x: clamp01(edge + j), y: i / 12 }));
        pts.push({ x: dirSign > 0 ? 0 : 1, y: 1 });
      } else {
        pts.push({ x: 0, y: dirSign > 0 ? 0 : 1 });
        jitters.forEach((j, i) => pts.push({ x: i / 12, y: clamp01(edge + j) }));
        pts.push({ x: 1, y: dirSign > 0 ? 0 : 1 });
      }
      polygonReveal(pts, e);
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.5;
      break;
    }
    case 'glass-shatter': {
      tiles(6, 4, false);
      state.outOffsetY = -0.25 * e * s;
      state.outRotationDeg = 6 * e * s;
      state.outOpacity = 1 - e * 0.6;
      state.distortion = bell * s;
      if (p >= 1) state.outOpacity = 0;
      break;
    }
    case 'ripple-wave': {
      state.inOpacity = e; state.outOpacity = 1 - e * 0.85;
      state.distortion = bell * s;
      state.inScale = 1 + 0.06 * bell * s;
      state.mask.coverage = e;
      if (p >= 1) state.outOpacity = 0;
      break;
    }
    case 'vortex-swirl': {
      state.inOpacity = e; state.outOpacity = 1 - e;
      state.inRotationDeg = -140 * (1 - e) * s;
      state.outRotationDeg = 140 * e * s;
      state.inScale = 0.35 + 0.65 * e;
      state.outScale = 1 - 0.65 * e;
      state.inBlurPx = bell * 10 * s; state.outBlurPx = bell * 10 * s;
      state.distortion = bell * s;
      break;
    }
    case 'pixel-sort': {
      const bands = 14;
      const rects = Array.from({ length: bands }, (_, i) => {
        const local = clamp01(e * 1.6 - (i / bands) * 0.6);
        return horizontal
          ? { x0: 0, y0: i / bands, x1: local, y1: (i + 1) / bands }
          : { x0: i / bands, y0: 0, x1: (i + 1) / bands, y1: local };
      });
      state.mask = { ...state.mask, kind: 'rects', rects, coverage: e };
      state.distortion = bell * s;
      state.rgbShiftPx = bell * 6 * s;
      break;
    }
    case 'rgb-shift-cut': {
      state.inOpacity = p < 0.5 ? 0 : 1;
      state.outOpacity = p < 0.5 ? 1 : 0;
      state.rgbShiftPx = bell * 26 * s;
      state.inOffsetX = (p < 0.5 ? 0 : (1 - p) * 2) * 0.03 * s * dirSign;
      state.outOffsetX = (p < 0.5 ? -p * 2 : 0) * 0.03 * s * dirSign;
      state.mask.coverage = p; // cut progress; opacity flips at midpoint
      break;
    }
    case 'light-streak': {
      const x = -0.3 + e * 1.6;
      state.mask = {
        ...state.mask, kind: 'rects', coverage: e,
        rects: [{ x0: 0, y0: 0, x1: clamp01(x), y1: 1 }],
      };
      state.underlayColor = params.color;
      state.underlayOpacity = bell * 0.75 * s;
      state.inBlurPx = bell * 4 * s;
      break;
    }
    case 'film-burn': {
      const r = 0.15 + e * 1.1;
      state.mask = {
        ...state.mask, kind: 'circle', coverage: e,
        circle: { cx: 0.82, cy: 0.18, r },
      };
      state.underlayColor = params.color;
      state.underlayOpacity = bell * 0.85 * s;
      state.inOpacity = clamp01(e * 1.4);
      state.outOpacity = 1 - e;
      state.distortion = bell * 0.4 * s;
      break;
    }
    case 'heart-iris':
      polygonReveal(heartPoints(0.5, 0.52, e * 1.15), e);
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.25;
      break;
    case 'star-iris':
      polygonReveal(starPoints(0.5, 0.5, e * 1.25, (1 - e) * 0.9 * s), e);
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.25;
      break;
    case 'hex-tiles': tiles(8, 5, true); break;
    case 'checker-flip': {
      tiles(8, 5, false);
      state.distortion = bell * 0.5 * s;
      break;
    }
    case 'curtain-sway': {
      const edge = e;
      const pts: { x: number; y: number }[] = [{ x: 0, y: 0 }];
      for (let i = 0; i <= 12; i++) {
        const y = i / 12;
        pts.push({ x: clamp01(edge + Math.sin(y * Math.PI * 3 + p * 6) * 0.045 * s * bell), y });
      }
      pts.push({ x: 0, y: 1 });
      polygonReveal(pts, e);
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.45;
      break;
    }
    case 'venetian-horizontal': {
      const bands = 7;
      const rects = Array.from({ length: bands }, (_, i) => {
        const local = clamp01(e * 1.35 - (i / bands) * 0.35);
        const cy = (i + 0.5) / bands;
        const half = (local * 0.5) / bands;
        return { x0: 0, y0: cy - half, x1: 1, y1: cy + half };
      });
      state.mask = { ...state.mask, kind: 'rects', rects, coverage: e };
      break;
    }
    case 'wave-wipe': {
      const pts: { x: number; y: number }[] = [{ x: 0, y: 0 }];
      for (let i = 0; i <= 16; i++) {
        const y = i / 16;
        pts.push({ x: clamp01(e + Math.sin(y * Math.PI * 4) * 0.06 * s * bell), y });
      }
      pts.push({ x: 0, y: 1 });
      polygonReveal(pts, e);
      break;
    }
    case 'circle-grid': {
      const cols = 6; const rows = 4;
      const rects: TransitionMask52['rects'] = [];
      for (let rI = 0; rI < rows; rI++) {
        for (let cI = 0; cI < cols; cI++) {
          const delay = ((cI + rI) / (cols + rows)) * 0.45;
          const local = clamp01((e - delay) / 0.55);
          const cx = (cI + 0.5) / cols; const cy = (rI + 0.5) / rows;
          const rad = local * 0.11;
          rects.push({ x0: cx - rad, y0: cy - rad * 1.6, x1: cx + rad, y1: cy + rad * 1.6 });
        }
      }
      state.mask = { ...state.mask, kind: 'rects', rects, coverage: e, cols, rows };
      break;
    }
    case 'diagonal-slice': {
      const bands = 6;
      const rects = Array.from({ length: bands }, (_, i) => {
        const local = clamp01(e * 1.4 - (i / bands) * 0.4);
        const shift = (1 - local) * (i % 2 === 0 ? 1 : -1) * s;
        return {
          x0: clamp01(shift > 0 ? 0 : shift), y0: i / bands,
          x1: clamp01(shift > 0 ? 1 - shift + 1 : 1), y1: (i + 1) / bands,
        };
      });
      state.mask = { ...state.mask, kind: 'rects', rects, coverage: e };
      state.inOffsetX = (1 - e) * 0.08 * s * dirSign;
      break;
    }
    case 'book-fold': {
      state.inOpacity = e; state.outOpacity = 1 - e;
      state.outScale = 1 - 0.55 * e * s;
      state.outOffsetX = -0.28 * e * s * dirSign;
      state.outRotationDeg = -4 * e * s;
      state.inScale = 0.82 + 0.18 * e;
      state.inOffsetX = 0.12 * (1 - e) * dirSign;
      state.distortion = bell * 0.6 * s;
      state.mask.coverage = e;
      break;
    }
    case 'prism-split': {
      state.inOpacity = e; state.outOpacity = 1 - e;
      state.rgbShiftPx = bell * 18 * s;
      state.inOffsetX = (1 - e) * 0.05 * dirSign;
      state.outOffsetX = -e * 0.05 * dirSign;
      state.distortion = bell * s;
      state.underlayColor = params.color; state.underlayOpacity = bell * 0.3;
      state.mask.coverage = e;
      break;
    }
    default: return fail(`انتقال 5.2 غير معروف: ${id as string}`);
  }
  // Exact endpoints for every type.
  if (p <= 0) {
    state.mask.coverage = 0;
    if (state.mask.kind === 'alpha') state.inOpacity = 0;
    state.outOpacity = Math.max(state.outOpacity, id === 'rgb-shift-cut' ? 1 : state.outOpacity);
  }
  if (p >= 1) {
    state.inOpacity = 1; state.outOpacity = 0;
    state.inOffsetX = 0; state.inOffsetY = 0;
    state.inScale = 1; state.inRotationDeg = 0; state.inBlurPx = 0;
    state.rgbShiftPx = 0; state.distortion = 0;
    state.mask.coverage = 1; state.underlayOpacity = 0;
  }
  state.inOpacity = clamp01(state.inOpacity);
  state.outOpacity = clamp01(state.outOpacity);
  state.mask.coverage = clamp01(state.mask.coverage);
  state.underlayOpacity = clamp01(state.underlayOpacity);
  return state;
}

/** Sampled states for hover/preview-before-apply UI. */
export function transitionPreview52(
  id: Transition52Id, samples = 9, params: Partial<TransitionParams52> = {},
): TransitionState52[] {
  const n = clamp(Math.round(samples) || 9, 2, 61);
  return Array.from({ length: n }, (_, i) => evaluateTransition52(id, i / (n - 1), params));
}

// ------------------------------------------------------- cinematic looks

export interface Letterbox52 {
  enabled: boolean;
  /** Target picture aspect, e.g. 2.39 for scope, 1.85, 4/3. */
  aspect: number;
  color: string;
  opacity: number;
}
export interface CinematicPreset52 {
  id: string; nameAr: string; category: string; description: string;
  keywords: string[];
  /** Full editable grade (fresh copy per instantiate). */
  grade: ColorGrade;
  /** Full editable clip effects (glow/grain/chromatic/...). */
  effects: ClipEffects;
  letterbox: Letterbox52;
  fadeInFrames: number; fadeOutFrames: number; fadeColor: string;
  /** Preview swatches [shadow, mid, highlight]. */
  swatches: string[];
}

interface CinematicSpec {
  id: string; nameAr: string; category: string; description: string;
  keywords: string[]; swatches: string[];
  grade: Partial<ColorGrade>;
  fx: { glow?: Partial<ClipEffects['glow']>; grain?: Partial<ClipEffects['grain']>;
    chromatic?: Partial<ClipEffects['chromatic']>; sharpen?: Partial<ClipEffects['sharpen']>;
    blur?: Partial<ClipEffects['blur']> };
  letterbox?: Partial<Letterbox52>; fade?: number; fadeColor?: string;
}
const cine = (s: CinematicSpec): CinematicPreset52 => {
  const grade: ColorGrade = { ...defaultColorGrade(), ...clone(s.grade) };
  const effects = defaultClipEffects();
  if (s.fx.glow) effects.glow = { ...effects.glow, enabled: true, ...s.fx.glow };
  if (s.fx.grain) effects.grain = { ...effects.grain, enabled: true, ...s.fx.grain };
  if (s.fx.chromatic) effects.chromatic = { ...effects.chromatic, enabled: true, ...s.fx.chromatic };
  if (s.fx.sharpen) effects.sharpen = { ...effects.sharpen, enabled: true, ...s.fx.sharpen };
  if (s.fx.blur) effects.blur = { ...effects.blur, enabled: true, ...s.fx.blur };
  return {
    id: s.id, nameAr: s.nameAr, category: s.category, description: s.description,
    keywords: s.keywords, grade, effects,
    letterbox: { enabled: false, aspect: 2.39, color: '#000000', opacity: 1, ...s.letterbox },
    fadeInFrames: s.fade ?? 0, fadeOutFrames: s.fade ?? 0,
    fadeColor: s.fadeColor ?? '#000000', swatches: [...s.swatches],
  };
};

export const CINEMATIC_PRESETS_52: readonly CinematicPreset52[] = [
  cine({ id: 'cine-teal-orange', nameAr: 'برتقالي وسماوي', category: 'سينمائية', description: 'تباين هوليوودي: بشرة دافئة وظلال سماوية', keywords: ['هوليوود', 'تباين', 'دافئ'], swatches: ['#0f3b4c', '#c97b4a', '#f6d7b0'], grade: { contrast: 1.18, saturation: 1.12, temperature: 8, lift: { r: -0.02, g: 0.01, b: 0.05 }, gain: { r: 1.08, g: 1.0, b: 0.92 }, vignette: { amount: 0.32, midpoint: 0.55, feather: 0.6 } }, fx: { grain: { amount: 0.08 }, sharpen: { amount: 0.35 } }, letterbox: { enabled: true, aspect: 2.39 } }),
  cine({ id: 'cine-noir', nameAr: 'نوار أبيض وأسود', category: 'كلاسيكية', description: 'أبيض وأسود عالي التباين بظلال عميقة', keywords: ['أبيض', 'أسود', 'غموض'], swatches: ['#050505', '#6b7280', '#f9fafb'], grade: { saturation: 0, contrast: 1.35, brightness: -0.03, vignette: { amount: 0.55, midpoint: 0.45, feather: 0.5 } }, fx: { grain: { amount: 0.16, sizePx: 2 } }, letterbox: { enabled: true, aspect: 1.85 } }),
  cine({ id: 'cine-vintage-70s', nameAr: 'فيلم سبعينات', category: 'كلاسيكية', description: 'ألوان باهتة دافئة وحبيبات فيلم واضحة', keywords: ['قديم', 'باهت', 'فيلم'], swatches: ['#4a3220', '#b07d4f', '#ecd9b0'], grade: { saturation: 0.72, contrast: 0.92, temperature: 14, lift: { r: 0.05, g: 0.03, b: 0.0 }, vignette: { amount: 0.4, midpoint: 0.5, feather: 0.7 } }, fx: { grain: { amount: 0.22, sizePx: 2, monochrome: false } }, fade: 12 }),
  cine({ id: 'cine-desert-gold', nameAr: 'ذهبي صحراوي', category: 'طبيعة', description: 'دفء رمال الصحراء وقت الغروب', keywords: ['صحراء', 'ذهبي', 'غروب'], swatches: ['#57350f', '#d99a3d', '#ffe9bd'], grade: { temperature: 22, saturation: 1.15, contrast: 1.08, exposure: 0.06, gain: { r: 1.1, g: 1.02, b: 0.85 } }, fx: { glow: { radiusPx: 18, intensity: 0.35, threshold: 0.7 } }, letterbox: { enabled: true, aspect: 2.39 } }),
  cine({ id: 'cine-arctic-blue', nameAr: 'أزرق قطبي', category: 'طبيعة', description: 'برودة زرقاء نظيفة لمشاهد الثلج والبحر', keywords: ['بارد', 'أزرق', 'ثلج'], swatches: ['#0b2a44', '#4d8fb8', '#e8f6ff'], grade: { temperature: -20, saturation: 0.9, contrast: 1.1, lift: { r: -0.02, g: 0.0, b: 0.05 } }, fx: { sharpen: { amount: 0.5 } } }),
  cine({ id: 'cine-neon-night', nameAr: 'نيون ليلي', category: 'حضرية', description: 'أضواء نيون مشبعة وتوهج ليلي', keywords: ['نيون', 'ليل', 'مدينة'], swatches: ['#12082e', '#7c3aed', '#22d3ee'], grade: { saturation: 1.35, contrast: 1.22, brightness: -0.04, tint: 10 }, fx: { glow: { radiusPx: 22, intensity: 0.85, threshold: 0.45 }, chromatic: { shiftPx: 3 } } }),
  cine({ id: 'cine-soft-romance', nameAr: 'رومانسي ناعم', category: 'ناعمة', description: 'توهج حالم وبشرة ناعمة لأجواء رومانسية', keywords: ['رومانسي', 'ناعم', 'حالم'], swatches: ['#5b3742', '#d99aa8', '#fff1f2'], grade: { saturation: 0.95, contrast: 0.94, exposure: 0.08, temperature: 6 }, fx: { glow: { radiusPx: 28, intensity: 0.55, threshold: 0.55 }, blur: { radiusPx: 2 } }, fade: 18, fadeColor: '#ffffff' }),
  cine({ id: 'cine-action-punch', nameAr: 'أكشن نابض', category: 'طاقة', description: 'حدة وتباين عالٍ لمشاهد الحركة', keywords: ['أكشن', 'حدة', 'طاقة'], swatches: ['#1a0505', '#b91c1c', '#fbbf24'], grade: { contrast: 1.28, saturation: 1.2, vibrance: 0.25, vignette: { amount: 0.35, midpoint: 0.5, feather: 0.55 } }, fx: { sharpen: { amount: 0.9 }, grain: { amount: 0.06 } }, letterbox: { enabled: true, aspect: 2.39 } }),
  cine({ id: 'cine-documentary', nameAr: 'وثائقي طبيعي', category: 'واقعية', description: 'ألوان صادقة بلا مبالغة للوثائقيات', keywords: ['وثائقي', 'طبيعي', 'واقعي'], swatches: ['#2f3a2e', '#7a8b6f', '#eef2e4'], grade: { saturation: 0.96, contrast: 1.05, vibrance: 0.08 }, fx: { sharpen: { amount: 0.3 } } }),
  cine({ id: 'cine-horror-green', nameAr: 'رعب أخضر', category: 'رعب', description: 'خضرة مرضية وظلال خانقة', keywords: ['رعب', 'أخضر', 'مظلم'], swatches: ['#04150a', '#1f5c38', '#b7d9a8'], grade: { saturation: 0.8, contrast: 1.25, brightness: -0.08, tint: -14, lift: { r: -0.03, g: 0.04, b: -0.02 }, vignette: { amount: 0.65, midpoint: 0.4, feather: 0.45 } }, fx: { grain: { amount: 0.18 } }, letterbox: { enabled: true, aspect: 2.39 } }),
  cine({ id: 'cine-pastel-dream', nameAr: 'باستيل حالم', category: 'ناعمة', description: 'ألوان باستيل فاتحة لأجواء مرحة', keywords: ['باستيل', 'فاتح', 'مرح'], swatches: ['#8aa5c4', '#e8b4c8', '#fff7ed'], grade: { saturation: 0.85, contrast: 0.9, exposure: 0.1, lift: { r: 0.04, g: 0.04, b: 0.05 } }, fx: { glow: { radiusPx: 20, intensity: 0.4, threshold: 0.65 } }, fade: 10, fadeColor: '#ffffff' }),
  cine({ id: 'cine-cyberpunk', nameAr: 'سايبربانك', category: 'حضرية', description: 'وردي وسماوي صارخان بانحراف لوني', keywords: ['مستقبلي', 'وردي', 'سماوي'], swatches: ['#160a2e', '#db2777', '#22d3ee'], grade: { saturation: 1.45, contrast: 1.25, hue: 8, tint: 16 }, fx: { chromatic: { shiftPx: 6 }, glow: { radiusPx: 16, intensity: 0.7, threshold: 0.5 } } }),
  cine({ id: 'cine-golden-hour', nameAr: 'الساعة الذهبية', category: 'طبيعة', description: 'وهج الشمس قبل الغروب على الوجوه', keywords: ['غروب', 'ذهبي', 'شمس'], swatches: ['#4a2408', '#e08a3c', '#ffedc2'], grade: { temperature: 26, exposure: 0.05, saturation: 1.1, gain: { r: 1.12, g: 1.03, b: 0.82 } }, fx: { glow: { radiusPx: 24, intensity: 0.5, threshold: 0.6 } }, fade: 8 }),
  cine({ id: 'cine-faded-memory', nameAr: 'ذكرى باهتة', category: 'كلاسيكية', description: 'سواد مرفوع وألوان ذاكرة قديمة', keywords: ['ذكرى', 'باهت', 'حنين'], swatches: ['#3d3830', '#9c8f7a', '#f3ead8'], grade: { saturation: 0.65, contrast: 0.85, lift: { r: 0.09, g: 0.08, b: 0.07 }, vignette: { amount: 0.3, midpoint: 0.55, feather: 0.75 } }, fx: { grain: { amount: 0.14, sizePx: 2 } }, fade: 20 }),
  cine({ id: 'cine-underwater', nameAr: 'تحت الماء', category: 'طبيعة', description: 'زرقة عميقة وانكسار ضوئي مائي', keywords: ['ماء', 'بحر', 'غوص'], swatches: ['#03222e', '#0e7490', '#a5f3fc'], grade: { temperature: -16, tint: -8, saturation: 1.05, contrast: 1.06, lift: { r: -0.04, g: 0.02, b: 0.06 } }, fx: { chromatic: { shiftPx: 2 }, glow: { radiusPx: 14, intensity: 0.35, threshold: 0.6 } } }),
  cine({ id: 'cine-studio-clean', nameAr: 'استوديو نظيف', category: 'واقعية', description: 'إضاءة استوديو محايدة للمنتجات والمقابلات', keywords: ['استوديو', 'منتج', 'نظيف'], swatches: ['#334155', '#94a3b8', '#ffffff'], grade: { saturation: 1.02, contrast: 1.06, vibrance: 0.1 }, fx: { sharpen: { amount: 0.45 } } }),
];

export function cinematicById52(id: string): CinematicPreset52 | undefined {
  return CINEMATIC_PRESETS_52.find((p) => p.id === id);
}
export function searchCinematic52(query: string): CinematicPreset52[] {
  return CINEMATIC_PRESETS_52.filter((p) =>
    matchesQuery(query, [p.id, p.nameAr, p.category, p.description, ...p.keywords]));
}
/** Deep-copied preset safe to store on a clip and edit freely. */
export function instantiateCinematic52(id: string): CinematicPreset52 {
  const preset = cinematicById52(id);
  if (!preset) fail(`مؤثر سينمائي غير معروف: ${id}`);
  return clone(preset!);
}
/**
 * Catalog presets author temperature/tint on a -100..100 scale; the color
 * grade stores -1..1 (color.ts). Normalize a fresh copy for storage on a
 * clip so schema validation and preview/export agree on the same values.
 */
export function normalizeCinematic52(preset: CinematicPreset52): CinematicPreset52 {
  const out = clone(preset);
  const norm = (v: number): number => Math.max(-1, Math.min(1, Math.abs(v) > 1 ? v / 100 : v));
  out.grade.temperature = norm(out.grade.temperature);
  out.grade.tint = norm(out.grade.tint);
  return out;
}
/** Letterbox bar geometry for a frame of width×height px. */
export function letterboxGeometry52(
  letterbox: Letterbox52, width: number, height: number,
): { barHeight: number; top: { y: number; h: number }; bottom: { y: number; h: number }; pictureHeight: number } {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    fail('أبعاد إطار غير صالحة للتربوكس');
  }
  if (!letterbox.enabled || !(letterbox.aspect > 0)) {
    return { barHeight: 0, top: { y: 0, h: 0 }, bottom: { y: height, h: 0 }, pictureHeight: height };
  }
  const pictureHeight = Math.min(height, width / letterbox.aspect);
  const barHeight = (height - pictureHeight) / 2;
  return {
    barHeight,
    top: { y: 0, h: barHeight },
    bottom: { y: height - barHeight, h: barHeight },
    pictureHeight,
  };
}

// ------------------------------------------------- procedural backgrounds

export type BackgroundKind52 =
  | 'islamic-geometry' | 'topo-lines' | 'halftone' | 'bauhaus' | 'sunset-bands'
  | 'neon-grid-floor' | 'bokeh-field' | 'mountain-layers' | 'city-skyline'
  | 'spiral-galaxy' | 'circuit-board' | 'watercolor-blobs' | 'retro-sun'
  | 'arabesque-arches' | 'paper-cut-waves' | 'star-chart';

export interface BackgroundStyle52 {
  kind: BackgroundKind52;
  colors: string[];
  scale: number;
  opacity: number;
  seed: number;
  animate: boolean;
}
const BG52_DEFAULTS: Record<BackgroundKind52, Omit<BackgroundStyle52, 'kind'>> = {
  'islamic-geometry': { colors: ['#042f2e', '#d4af37', '#0f766e'], scale: 1, opacity: 0.85, seed: 8, animate: true },
  'topo-lines': { colors: ['#f5f0e6', '#8a6d3b'], scale: 1, opacity: 0.7, seed: 5, animate: false },
  halftone: { colors: ['#fff7ed', '#db2777'], scale: 1, opacity: 0.8, seed: 3, animate: false },
  bauhaus: { colors: ['#f4ead5', '#b91c1c', '#1d4ed8', '#f59e0b'], scale: 1, opacity: 1, seed: 9, animate: false },
  'sunset-bands': { colors: ['#2e1065', '#db2777', '#f59e0b', '#fde68a'], scale: 1, opacity: 1, seed: 4, animate: true },
  'neon-grid-floor': { colors: ['#0b0620', '#db2777', '#22d3ee'], scale: 1, opacity: 0.9, seed: 6, animate: true },
  'bokeh-field': { colors: ['#111827', '#fbbf24', '#38bdf8', '#f472b6'], scale: 1, opacity: 0.75, seed: 12, animate: true },
  'mountain-layers': { colors: ['#dbeafe', '#93c5fd', '#3b82f6', '#1e3a8a'], scale: 1, opacity: 1, seed: 7, animate: false },
  'city-skyline': { colors: ['#0f172a', '#1e293b', '#fbbf24'], scale: 1, opacity: 1, seed: 15, animate: false },
  'spiral-galaxy': { colors: ['#020617', '#a78bfa', '#f0abfc', '#ffffff'], scale: 1, opacity: 0.95, seed: 21, animate: true },
  'circuit-board': { colors: ['#052e16', '#22c55e', '#bbf7d0'], scale: 1, opacity: 0.85, seed: 18, animate: false },
  'watercolor-blobs': { colors: ['#fdf6ec', '#f9a8d4', '#93c5fd', '#fde68a'], scale: 1, opacity: 0.65, seed: 11, animate: true },
  'retro-sun': { colors: ['#1e1b4b', '#f59e0b', '#db2777'], scale: 1, opacity: 1, seed: 2, animate: true },
  'arabesque-arches': { colors: ['#fff7ed', '#b45309', '#92400e'], scale: 1, opacity: 0.9, seed: 14, animate: false },
  'paper-cut-waves': { colors: ['#ecfeff', '#67e8f9', '#0891b2', '#164e63'], scale: 1, opacity: 1, seed: 10, animate: true },
  'star-chart': { colors: ['#0a1128', '#fde68a', '#93c5fd'], scale: 1, opacity: 0.95, seed: 42, animate: true },
};

export function defaultBackground52(kind: BackgroundKind52): BackgroundStyle52 {
  const d = BG52_DEFAULTS[kind];
  if (!d) fail(`خلفية 5.2 غير معروفة: ${kind as string}`);
  return { kind, ...d, colors: [...d.colors] };
}
export function validateBackground52(v: unknown): BackgroundStyle52 {
  if (!isRecord(v)) fail('نمط خلفية 5.2 يجب أن يكون كائناً');
  if (!(v.kind as string in BG52_DEFAULTS)) fail('نوع خلفية 5.2 غير مدعوم');
  const kind = v.kind as BackgroundKind52;
  const d = defaultBackground52(kind);
  const colors = v.colors ?? d.colors;
  if (!Array.isArray(colors) || colors.length < 2 || colors.length > 4
    || colors.some((c) => typeof c !== 'string' || !COLOR_RE.test(c))) {
    fail('ألوان خلفية 5.2 يجب أن تكون 2..4 بصيغة #rrggbb');
  }
  const num = (x: unknown, fb: number, lo: number, hi: number, label: string): number => {
    const n = x === undefined ? fb : x;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi) fail(`${label} خارج النطاق`);
    return n as number;
  };
  return {
    kind, colors: (colors as string[]).map((c) => c.toLowerCase()),
    scale: num(v.scale, d.scale, 0.25, 4, 'مقياس الخلفية'),
    opacity: num(v.opacity, d.opacity, 0, 1, 'شفافية الخلفية'),
    seed: Math.round(num(v.seed, d.seed, 0, 1_000_000_000, 'بذرة الخلفية')),
    animate: typeof v.animate === 'boolean' ? v.animate : d.animate,
  };
}

export interface BackgroundEntry52 {
  kind: BackgroundKind52; nameAr: string; category: string; description: string;
  keywords: string[]; preview: { colors: string[]; loop: boolean }; style: BackgroundStyle52;
}
const bg52Entry = (
  kind: BackgroundKind52, nameAr: string, description: string, keywords: string[],
): BackgroundEntry52 => {
  const style = defaultBackground52(kind);
  return {
    kind, nameAr, category: 'خلفيات', description, keywords,
    preview: { colors: [...style.colors], loop: style.animate }, style,
  };
};
export const BACKGROUNDS_52: readonly BackgroundEntry52[] = [
  bg52Entry('islamic-geometry', 'زخرفة إسلامية', 'نجوم ثمانية متشابكة بخطوط ذهبية', ['زخرفة', 'إسلامي', 'هندسي']),
  bg52Entry('topo-lines', 'خطوط طبوغرافية', 'منحنيات ارتفاع كخرائط الجبال', ['خريطة', 'منحنيات', 'جبال']),
  bg52Entry('halftone', 'نقاط هافتون', 'نقاط متدرجة الحجم بأسلوب الطباعة', ['نقاط', 'طباعة', 'بوب']),
  bg52Entry('bauhaus', 'باوهاوس', 'أشكال هندسية أولية بألوان جريئة', ['هندسي', 'ألوان', 'حديث']),
  bg52Entry('sunset-bands', 'أشرطة الغروب', 'طبقات غروب أفقية متوهجة', ['غروب', 'أشرطة', 'دافئ']),
  bg52Entry('neon-grid-floor', 'أرضية نيون', 'شبكة منظور نيون بأسلوب الثمانينات', ['نيون', 'شبكة', 'ريترو']),
  bg52Entry('bokeh-field', 'حقل بوكيه', 'دوائر ضوئية ضبابية ملونة', ['بوكيه', 'ضوء', 'ضبابي']),
  bg52Entry('mountain-layers', 'طبقات جبلية', 'سلاسل جبال متدرجة العمق', ['جبال', 'طبيعة', 'طبقات']),
  bg52Entry('city-skyline', 'أفق المدينة', 'مبانٍ ليلية بنوافذ مضيئة', ['مدينة', 'ليل', 'مباني']),
  bg52Entry('spiral-galaxy', 'مجرة حلزونية', 'أذرع نجمية تدور حول نواة مضيئة', ['مجرة', 'فضاء', 'نجوم']),
  bg52Entry('circuit-board', 'لوحة دوائر', 'مسارات إلكترونية ونقاط لحام', ['تقنية', 'دوائر', 'إلكترونيات']),
  bg52Entry('watercolor-blobs', 'بقع ألوان مائية', 'بقع شفافة ناعمة متداخلة', ['مائي', 'ناعم', 'فن']),
  bg52Entry('retro-sun', 'شمس ريترو', 'شمس مخططة فوق أفق ليلي', ['شمس', 'ريترو', 'ثمانينات']),
  bg52Entry('arabesque-arches', 'أقواس عربية', 'أقواس مدببة متكررة كالعمارة الأندلسية', ['أقواس', 'عربي', 'عمارة']),
  bg52Entry('paper-cut-waves', 'أمواج ورقية', 'طبقات موج مقصوصة كالورق', ['أمواج', 'ورق', 'بحر']),
  bg52Entry('star-chart', 'خريطة نجوم', 'كوكبات موصولة بخطوط رفيعة', ['نجوم', 'كوكبات', 'سماء']),
];
export function searchBackgrounds52(query: string): BackgroundEntry52[] {
  return BACKGROUNDS_52.filter((b) =>
    matchesQuery(query, [b.kind, b.nameAr, b.category, b.description, ...b.keywords]));
}

/** Bounded deterministic paint ops (frame fractions), like content51. */
export function backgroundGeometry52(
  styleInput: BackgroundStyle52, progress = 0, options: { reducedMotion?: boolean } = {},
): BackgroundDrawOp[] {
  const style = validateBackground52(styleInput);
  if (!Number.isFinite(progress)) fail('تقدم الخلفية غير منتهٍ');
  const drift = style.animate && !options.reducedMotion ? clamp01(progress) : 0;
  const [base, c1, c2, c3] = [
    style.colors[0]!, style.colors[1]!,
    style.colors[2] ?? style.colors[1]!, style.colors[3] ?? style.colors[1]!,
  ];
  const o = style.opacity;
  const ops: BackgroundDrawOp[] = [{ op: 'fill', color: base, opacity: 1 }];
  const rand = seededRandom(style.seed * 131 + style.kind.length * 17);
  const star = (cx: number, cy: number, r: number, points: number, rot: number) =>
    Array.from({ length: points * 2 }, (_, i) => {
      const a = rot + (i * Math.PI) / points;
      const rad = i % 2 === 0 ? r : r * 0.55;
      return { x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad * 1.5 };
    });
  switch (style.kind) {
    case 'islamic-geometry': {
      const step = 0.16 / style.scale;
      for (let y = step / 2; y < 1.05; y += step) {
        for (let x = step / 2; x < 1.05 && ops.length < 220; x += step) {
          ops.push({
            op: 'polygon', color: c1, opacity: o * 0.8,
            points: star(x, y, step * 0.42, 8, drift * 0.4),
          });
          ops.push({
            op: 'circle', x, y, r: step * 0.1, color: c2, opacity: o, stroke: true,
          });
        }
      }
      break;
    }
    case 'topo-lines': {
      for (let ring = 1; ring <= 14; ring++) {
        const pts = Array.from({ length: 33 }, (_, i) => {
          const a = (i / 32) * Math.PI * 2;
          const wob = 1 + 0.16 * Math.sin(a * 3 + ring * 0.7) + 0.08 * Math.sin(a * 5 - ring);
          const r = ring * 0.035 * style.scale * wob;
          return { x: 0.62 + Math.cos(a) * r, y: 0.45 + Math.sin(a) * r * 1.5 };
        });
        ops.push({ op: 'polygon', points: pts, color: c1, opacity: o * (1 - ring / 22) });
      }
      break;
    }
    case 'halftone': {
      const step = 0.045 / style.scale;
      for (let y = step / 2; y < 1; y += step) {
        for (let x = step / 2; x < 1 && ops.length < 800; x += step) {
          const r = step * 0.42 * clamp01((x + (1 - y)) / 1.6);
          if (r > 0.001) ops.push({ op: 'circle', x, y, r, color: c1, opacity: o, stroke: false });
        }
      }
      break;
    }
    case 'bauhaus': {
      const shapes: BackgroundDrawOp[] = [
        { op: 'circle', x: 0.22, y: 0.3, r: 0.16, color: c1, opacity: o, stroke: false },
        { op: 'rect', x: 0.55, y: 0.12, w: 0.3, h: 0.3, color: c2, opacity: o, rotationDeg: 0 },
        { op: 'polygon', color: c3, opacity: o, points: [{ x: 0.15, y: 0.88 }, { x: 0.45, y: 0.55 }, { x: 0.7, y: 0.88 }] },
        { op: 'circle', x: 0.82, y: 0.72, r: 0.13, color: c3, opacity: o, stroke: true },
        { op: 'rect', x: 0.05, y: 0.55, w: 0.22, h: 0.08, color: c2, opacity: o, rotationDeg: -18 },
        { op: 'line', x0: 0.5, y0: 0.95, x1: 0.95, y1: 0.5, color: c1, opacity: o, width: 0.012 },
      ];
      ops.push(...shapes);
      break;
    }
    case 'sunset-bands': {
      [c3, c2, c1, base].forEach((color, i) => {
        const y = 0.18 + i * 0.2 + Math.sin(drift * Math.PI * 2 + i) * 0.008;
        ops.push({
          op: 'rect', x: 0, y, w: 1, h: 0.22, color, opacity: o * (0.55 + i * 0.15), rotationDeg: 0,
        });
      });
      ops.push({ op: 'circle', x: 0.5, y: 0.52, r: 0.17, color: c3, opacity: o, stroke: false });
      break;
    }
    case 'neon-grid-floor': {
      const horizon = 0.55;
      for (let i = 0; i <= 12; i++) {
        const x = i / 12;
        ops.push({
          op: 'line', x0: 0.5 + (x - 0.5) * 0.25, y0: horizon,
          x1: x * 1.6 - 0.3, y1: 1, color: c1, opacity: o * 0.8, width: 0.0022,
        });
      }
      for (let i = 0; i < 9; i++) {
        const f = ((i / 9) + drift * 0.11) % 1;
        const y = horizon + f * f * (1 - horizon);
        ops.push({ op: 'line', x0: 0, y0: y, x1: 1, y1: y, color: c2, opacity: o * (0.25 + f * 0.75), width: 0.0022 });
      }
      ops.push({ op: 'circle', x: 0.5, y: 0.34, r: 0.15, color: c1, opacity: o * 0.85, stroke: false });
      break;
    }
    case 'bokeh-field': {
      for (let i = 0; i < 46; i++) {
        const x = rand(); const y = rand(); const r = (0.02 + rand() * 0.075) * style.scale;
        ops.push({
          op: 'radial-gradient', cx: x + Math.sin(drift * 6.28 + i) * 0.012, cy: y,
          r, colors: [[c1, c2, c3][i % 3]!, base], opacity: o * (0.35 + rand() * 0.5),
        });
      }
      break;
    }
    case 'mountain-layers': {
      [c1, c2, c3].forEach((color, layer) => {
        const pts: { x: number; y: number }[] = [{ x: 0, y: 1 }];
        const peaks = 7 + layer * 2;
        for (let i = 0; i <= peaks; i++) {
          pts.push({
            x: i / peaks,
            y: 0.38 + layer * 0.18 - (i % 2 === 0 ? 0.16 - layer * 0.03 : 0) - rand() * 0.04,
          });
        }
        pts.push({ x: 1, y: 1 });
        ops.push({ op: 'polygon', points: pts, color, opacity: o });
      });
      break;
    }
    case 'city-skyline': {
      let x = 0;
      while (x < 1 && ops.length < 420) {
        const w = 0.05 + rand() * 0.07;
        const h = 0.28 + rand() * 0.45;
        ops.push({ op: 'rect', x, y: 1 - h, w, h, color: c1, opacity: o, rotationDeg: 0 });
        for (let wy = 1 - h + 0.04; wy < 0.96; wy += 0.055) {
          for (let wx = x + 0.012; wx < x + w - 0.012; wx += 0.026) {
            if (rand() < 0.45) {
              ops.push({
                op: 'rect', x: wx, y: wy, w: 0.013, h: 0.02,
                color: c2, opacity: o * (0.5 + rand() * 0.5), rotationDeg: 0,
              });
            }
          }
        }
        x += w + 0.008;
      }
      break;
    }
    case 'spiral-galaxy': {
      for (let i = 0; i < 260; i++) {
        const arm = i % 2;
        const f = rand();
        const a = arm * Math.PI + f * 4.2 + drift * 0.6 + (rand() - 0.5) * 0.35;
        const r = 0.03 + f * 0.42;
        ops.push({
          op: 'circle', x: 0.5 + Math.cos(a) * r, y: 0.5 + Math.sin(a) * r * 0.72,
          r: 0.0016 + rand() * 0.0035, color: [c1, c2, c3][i % 3]!,
          opacity: o * (1 - f * 0.6), stroke: false,
        });
      }
      ops.push({ op: 'radial-gradient', cx: 0.5, cy: 0.5, r: 0.2, colors: [c3, base], opacity: o * 0.9 });
      break;
    }
    case 'circuit-board': {
      for (let i = 0; i < 26; i++) {
        let x = rand(); let y = rand();
        for (let seg = 0; seg < 4; seg++) {
          const nx = clamp01(x + (rand() - 0.5) * 0.4);
          const ny = seg % 2 === 0 ? y : clamp01(y + (rand() - 0.5) * 0.4);
          ops.push({ op: 'line', x0: x, y0: y, x1: nx, y1: ny, color: c1, opacity: o * 0.8, width: 0.0024 });
          x = nx; y = ny;
        }
        ops.push({ op: 'circle', x, y, r: 0.008, color: c2, opacity: o, stroke: false });
      }
      break;
    }
    case 'watercolor-blobs': {
      for (let i = 0; i < 9; i++) {
        const cx = rand(); const cy = rand(); const r = 0.14 + rand() * 0.2;
        const pts = Array.from({ length: 17 }, (_, k) => {
          const a = (k / 16) * Math.PI * 2;
          const wob = 1 + 0.28 * Math.sin(a * 3 + i * 2.1 + drift * 3);
          return { x: cx + Math.cos(a) * r * wob, y: cy + Math.sin(a) * r * 1.3 * wob };
        });
        ops.push({ op: 'polygon', points: pts, color: [c1, c2, c3][i % 3]!, opacity: o * 0.55 });
      }
      break;
    }
    case 'retro-sun': {
      ops.push({ op: 'circle', x: 0.5, y: 0.58, r: 0.26, color: c1, opacity: o, stroke: false });
      for (let i = 0; i < 6; i++) {
        const y = 0.58 + i * 0.045 + ((drift * 0.045) % 0.045);
        ops.push({ op: 'rect', x: 0.2, y, w: 0.6, h: 0.012 + i * 0.004, color: base, opacity: o, rotationDeg: 0 });
      }
      ops.push({ op: 'rect', x: 0, y: 0.86, w: 1, h: 0.14, color: c2, opacity: o * 0.5, rotationDeg: 0 });
      break;
    }
    case 'arabesque-arches': {
      const step = 0.14 / style.scale;
      for (let row = 0; row < 4; row++) {
        for (let x = step / 2; x < 1.05 && ops.length < 160; x += step) {
          const yBase = 0.08 + row * 0.24;
          const pts = Array.from({ length: 13 }, (_, k) => {
            const a = (k / 12) * Math.PI;
            return {
              x: x + Math.cos(a) * step * 0.42,
              y: yBase + 0.2 - Math.sin(a) * 0.2 - (k === 6 ? 0.035 : 0),
            };
          });
          ops.push({ op: 'polygon', points: pts, color: row % 2 ? c2 : c1, opacity: o * 0.75 });
        }
      }
      break;
    }
    case 'paper-cut-waves': {
      [c1, c2, c3].forEach((color, layer) => {
        const pts: { x: number; y: number }[] = [];
        for (let i = 0; i <= 24; i++) {
          const x = i / 24;
          pts.push({
            x, y: 0.45 + layer * 0.17
              + Math.sin((x * 2.2 + drift + layer * 0.4) * Math.PI * 2) * 0.045,
          });
        }
        pts.push({ x: 1, y: 1 }, { x: 0, y: 1 });
        ops.push({ op: 'polygon', points: pts, color, opacity: o });
      });
      break;
    }
    case 'star-chart': {
      const stars = Array.from({ length: 90 }, () => ({ x: rand(), y: rand(), r: rand() }));
      for (const st of stars) {
        ops.push({
          op: 'circle', x: st.x, y: st.y, r: 0.0014 + st.r * 0.0028,
          color: st.r < 0.3 ? c1 : c2,
          opacity: o * (0.5 + st.r * 0.5) * (0.72 + 0.28 * Math.sin(drift * 12.56 + st.x * 40 + st.y * 17)),
          stroke: false,
        });
      }
      for (let i = 0; i < stars.length - 1; i += 6) {
        const a = stars[i]!; const b = stars[i + 3]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) < 0.4) {
          ops.push({ op: 'line', x0: a.x, y0: a.y, x1: b.x, y1: b.y, color: c2, opacity: o * 0.45, width: 0.0012 });
        }
      }
      break;
    }
    default: break;
  }
  return ops;
}

// -------------------------------------------------- light & particles

export type ParticleKind52 =
  | 'embers' | 'fireflies' | 'dust-motes' | 'sparks' | 'bubbles' | 'petals'
  | 'autumn-leaves' | 'magic-sparkle' | 'smoke-wisps' | 'shooting-stars'
  | 'floating-hearts' | 'lens-flare' | 'god-rays' | 'bokeh-orbs'
  | 'aurora-ribbons' | 'electric-arcs';

export interface ParticleStyle52 {
  kind: ParticleKind52;
  count: number;
  seed: number;
  color: string;
  secondaryColor: string;
  intensity: number;
  size: number;
  speed: number;
  opacity: number;
}
const PARTICLE_DEFAULTS: Record<ParticleKind52, Omit<ParticleStyle52, 'kind'>> = {
  embers: { count: 110, seed: 31, color: '#f97316', secondaryColor: '#fbbf24', intensity: 0.9, size: 0.006, speed: 1, opacity: 0.95 },
  fireflies: { count: 55, seed: 37, color: '#fde68a', secondaryColor: '#a3e635', intensity: 0.85, size: 0.009, speed: 0.6, opacity: 0.95 },
  'dust-motes': { count: 140, seed: 41, color: '#fef3c7', secondaryColor: '#ffffff', intensity: 0.5, size: 0.004, speed: 0.45, opacity: 0.6 },
  sparks: { count: 90, seed: 43, color: '#fbbf24', secondaryColor: '#ffffff', intensity: 1, size: 0.005, speed: 1.5, opacity: 1 },
  bubbles: { count: 70, seed: 47, color: '#bae6fd', secondaryColor: '#ffffff', intensity: 0.7, size: 0.016, speed: 0.8, opacity: 0.75 },
  petals: { count: 65, seed: 53, color: '#f9a8d4', secondaryColor: '#fbcfe8', intensity: 0.85, size: 0.014, speed: 0.7, opacity: 0.95 },
  'autumn-leaves': { count: 60, seed: 59, color: '#ea580c', secondaryColor: '#b45309', intensity: 0.9, size: 0.018, speed: 0.75, opacity: 1 },
  'magic-sparkle': { count: 80, seed: 61, color: '#fde68a', secondaryColor: '#c4b5fd', intensity: 0.95, size: 0.011, speed: 1, opacity: 1 },
  'smoke-wisps': { count: 26, seed: 67, color: '#d4d4d8', secondaryColor: '#a1a1aa', intensity: 0.45, size: 0.09, speed: 0.5, opacity: 0.4 },
  'shooting-stars': { count: 14, seed: 71, color: '#ffffff', secondaryColor: '#93c5fd', intensity: 0.95, size: 0.006, speed: 1.6, opacity: 1 },
  'floating-hearts': { count: 42, seed: 73, color: '#f472b6', secondaryColor: '#fb7185', intensity: 0.9, size: 0.02, speed: 0.65, opacity: 0.95 },
  'lens-flare': { count: 9, seed: 79, color: '#fde68a', secondaryColor: '#7dd3fc', intensity: 0.8, size: 0.05, speed: 0.4, opacity: 0.8 },
  'god-rays': { count: 11, seed: 83, color: '#fef3c7', secondaryColor: '#ffffff', intensity: 0.55, size: 0.05, speed: 0.35, opacity: 0.55 },
  'bokeh-orbs': { count: 38, seed: 89, color: '#fbbf24', secondaryColor: '#f472b6', intensity: 0.7, size: 0.045, speed: 0.5, opacity: 0.65 },
  'aurora-ribbons': { count: 5, seed: 97, color: '#34d399', secondaryColor: '#38bdf8', intensity: 0.75, size: 0.08, speed: 0.5, opacity: 0.7 },
  'electric-arcs': { count: 16, seed: 101, color: '#7dd3fc', secondaryColor: '#e0f2fe', intensity: 0.95, size: 0.004, speed: 1.8, opacity: 1 },
};

export function defaultParticle52(kind: ParticleKind52): ParticleStyle52 {
  const d = PARTICLE_DEFAULTS[kind];
  if (!d) fail(`جسيمات 5.2 غير معروفة: ${kind as string}`);
  return { kind, ...d };
}
export function validateParticle52(v: unknown): ParticleStyle52 {
  if (!isRecord(v)) fail('نمط جسيمات يجب أن يكون كائناً');
  if (!(v.kind as string in PARTICLE_DEFAULTS)) fail('نوع جسيمات 5.2 غير مدعوم');
  const kind = v.kind as ParticleKind52;
  const d = defaultParticle52(kind);
  const num = (x: unknown, fb: number, lo: number, hi: number, label: string): number => {
    const n = x === undefined ? fb : x;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi) fail(`${label} خارج النطاق`);
    return n as number;
  };
  const color = (x: unknown, fb: string, label: string): string => {
    const c = x === undefined ? fb : x;
    if (typeof c !== 'string' || !COLOR_RE.test(c)) fail(`${label} يجب أن يكون #rrggbb`);
    return (c as string).toLowerCase();
  };
  return {
    kind,
    count: Math.round(num(v.count, d.count, 0, 2000, 'عدد الجسيمات')),
    seed: Math.round(num(v.seed, d.seed, 0, 1_000_000_000, 'بذرة الجسيمات')),
    color: color(v.color, d.color, 'لون الجسيمات'),
    secondaryColor: color(v.secondaryColor, d.secondaryColor, 'اللون الثانوي'),
    intensity: num(v.intensity, d.intensity, 0, 1, 'شدة الجسيمات'),
    size: num(v.size, d.size, 0.0005, 1, 'حجم الجسيمات'),
    speed: num(v.speed, d.speed, 0, 5, 'سرعة الجسيمات'),
    opacity: num(v.opacity, d.opacity, 0, 1, 'شفافية الجسيمات'),
  };
}

export interface ParticleEntry52 {
  kind: ParticleKind52; nameAr: string; category: 'جسيمات' | 'إضاءة';
  description: string; keywords: string[]; defaultDurationFrames: number;
  preview: { durationFrames: number; loop: boolean }; style: ParticleStyle52;
}
const particleEntry = (
  kind: ParticleKind52, nameAr: string, category: 'جسيمات' | 'إضاءة',
  description: string, keywords: string[], frames: number,
): ParticleEntry52 => ({
  kind, nameAr, category, description, keywords, defaultDurationFrames: frames,
  preview: { durationFrames: 60, loop: true }, style: defaultParticle52(kind),
});
export const PARTICLES_52: readonly ParticleEntry52[] = [
  particleEntry('embers', 'جمر متطاير', 'جسيمات', 'شرر نار يصعد ويخبو', ['نار', 'جمر', 'شرر'], 150),
  particleEntry('fireflies', 'يراعات مضيئة', 'إضاءة', 'نقاط ضوء وامضة تنجرف ليلاً', ['يراعات', 'ليل', 'وميض'], 180),
  particleEntry('dust-motes', 'غبار ضوئي', 'إضاءة', 'ذرات غبار تطفو في شعاع الشمس', ['غبار', 'شمس', 'هدوء'], 180),
  particleEntry('sparks', 'شرر معدني', 'جسيمات', 'شرر ينفجر بقوس جاذبية', ['شرر', 'معدن', 'انفجار'], 90),
  particleEntry('bubbles', 'فقاعات صاعدة', 'جسيمات', 'فقاعات تتمايل صاعدة كالماء', ['فقاعات', 'ماء', 'صعود'], 150),
  particleEntry('petals', 'بتلات ورد', 'جسيمات', 'بتلات تتساقط مرفرفة', ['ورد', 'بتلات', 'رومانسي'], 180),
  particleEntry('autumn-leaves', 'أوراق خريف', 'جسيمات', 'أوراق برتقالية تدور مع الريح', ['خريف', 'أوراق', 'ريح'], 180),
  particleEntry('magic-sparkle', 'بريق سحري', 'إضاءة', 'نجيمات تلمع وتنطفئ كالسحر', ['سحر', 'بريق', 'نجوم'], 120),
  particleEntry('smoke-wisps', 'خيوط دخان', 'جسيمات', 'دخان ناعم يتصاعد ويتبدد', ['دخان', 'ضباب', 'تصاعد'], 180),
  particleEntry('shooting-stars', 'شهب', 'إضاءة', 'شهب تعبر السماء بخطوط مضيئة', ['شهب', 'سماء', 'ليل'], 120),
  particleEntry('floating-hearts', 'قلوب عائمة', 'جسيمات', 'قلوب وردية تصعد متمايلة', ['قلوب', 'حب', 'رومانسي'], 150),
  particleEntry('lens-flare', 'وهج عدسة', 'إضاءة', 'حلقات وهج عدسة على محور الضوء', ['عدسة', 'وهج', 'شمس'], 150),
  particleEntry('god-rays', 'أشعة سماوية', 'إضاءة', 'حزم ضوء مائلة عبر الغيوم', ['أشعة', 'ضوء', 'سماء'], 180),
  particleEntry('bokeh-orbs', 'كرات بوكيه', 'إضاءة', 'كرات ضوئية ضبابية عائمة', ['بوكيه', 'ضوء', 'ضبابي'], 180),
  particleEntry('aurora-ribbons', 'أشرطة شفق', 'إضاءة', 'أشرطة شفق متموجة ملونة', ['شفق', 'سماء', 'أخضر'], 240),
  particleEntry('electric-arcs', 'أقواس كهربائية', 'إضاءة', 'ومضات برق صغيرة متكسرة', ['كهرباء', 'برق', 'طاقة'], 90),
];
export function searchParticles52(query: string): ParticleEntry52[] {
  return PARTICLES_52.filter((p) =>
    matchesQuery(query, [p.kind, p.nameAr, p.category, p.description, ...p.keywords]));
}

const wrap01 = (v: number): number => ((v % 1) + 1) % 1;

/**
 * Deterministic particle/light elements at progress 0..1 (loop-friendly).
 * Each kind has its own motion law (buoyancy, gravity arcs, flutter,
 * flicker, flare axis...). Reduced motion freezes travel and thins count.
 */
export function generateParticles52(
  styleInput: ParticleStyle52, progress: number,
  options: { reducedMotion?: boolean } = {},
): VfxElement[] {
  const style = validateParticle52(styleInput);
  if (!Number.isFinite(progress)) fail('تقدم الجسيمات غير منتهٍ');
  const p = clamp01(progress);
  const travel = options.reducedMotion ? 0 : p * style.speed;
  const count = options.reducedMotion ? Math.ceil(style.count / 3) : style.count;
  const rand = seededRandom(style.seed * 1009 + style.kind.length * 13);
  const out: VfxElement[] = [];
  for (let i = 0; i < count; i++) {
    const rx = rand(); const ry = rand(); const rs = rand(); const ro = rand(); const rc = rand();
    const color = rc < 0.55 ? style.color : style.secondaryColor;
    const baseOpacity = style.opacity * style.intensity * (0.35 + 0.65 * ro);
    const size = style.size * (0.55 + rs * 0.9);
    let el: VfxElement = {
      shape: 'circle', x: rx, y: ry, size, length: 0,
      opacity: baseOpacity, rotationDeg: 0, color,
    };
    const sway = Math.sin((p * 2 + ro * 6.28) * Math.PI);
    switch (style.kind) {
      case 'embers':
        el = { ...el, x: wrap01(rx + sway * 0.03 + travel * 0.05),
          y: wrap01(ry - travel * (0.35 + rs * 0.4)),
          opacity: baseOpacity * (0.4 + 0.6 * Math.abs(Math.sin((p * 3 + ro) * Math.PI))) };
        break;
      case 'fireflies':
        el = { ...el, shape: 'blob',
          x: wrap01(rx + Math.sin((p + ro) * 6.28) * 0.05),
          y: wrap01(ry + Math.cos((p * 0.8 + ro) * 6.28) * 0.04),
          opacity: baseOpacity * (0.15 + 0.85 * (0.5 + 0.5 * Math.sin((p * 2 + ro * 4) * Math.PI))) };
        break;
      case 'dust-motes':
        el = { ...el, x: wrap01(rx + travel * 0.06 + sway * 0.012),
          y: wrap01(ry + Math.sin((p + ro) * 6.28) * 0.02),
          opacity: baseOpacity * (0.5 + 0.5 * Math.sin((p + ro * 2) * Math.PI)) };
        break;
      case 'sparks': {
        const phase = wrap01(ro + travel * 0.9);
        const angle = rx * Math.PI * 2;
        const v = 0.25 + rs * 0.35;
        el = { ...el, shape: 'streak',
          x: 0.5 + Math.cos(angle) * v * phase,
          y: 0.55 + Math.sin(angle) * v * phase + 0.45 * phase * phase,
          length: 0.03 + rs * 0.05, rotationDeg: (angle * 180) / Math.PI + phase * 40,
          opacity: baseOpacity * (1 - phase) };
        break;
      }
      case 'bubbles':
        el = { ...el, x: wrap01(rx + sway * 0.025),
          y: wrap01(ry - travel * (0.22 + rs * 0.3)),
          size: size * (0.8 + 0.3 * Math.sin((p * 3 + ro) * 6.28)),
          opacity: baseOpacity * 0.85 };
        break;
      case 'petals':
      case 'autumn-leaves': {
        const fall = travel * (0.2 + rs * 0.28);
        el = { ...el, shape: 'rect',
          x: wrap01(rx + Math.sin((p * 2.5 + ro * 6.28) * Math.PI) * 0.06 + travel * 0.04),
          y: wrap01(ry + fall),
          rotationDeg: (ro * 360 + travel * (style.kind === 'petals' ? 260 : 420) * (rs - 0.3)) % 360,
          opacity: baseOpacity };
        break;
      }
      case 'magic-sparkle': {
        const twinkle = 0.5 + 0.5 * Math.sin((p * 4 + ro * 8) * Math.PI);
        el = { ...el, shape: 'streak', length: size * (1 + twinkle * 2.4),
          size: size * (0.5 + twinkle), rotationDeg: ro * 90,
          opacity: baseOpacity * twinkle };
        break;
      }
      case 'smoke-wisps':
        el = { ...el, shape: 'blob',
          x: wrap01(rx + sway * 0.04 + travel * 0.03),
          y: wrap01(ry - travel * (0.14 + rs * 0.16)),
          size: size * (1 + wrap01(ry - travel * 0.2) * 0.8),
          opacity: baseOpacity * 0.7 };
        break;
      case 'shooting-stars': {
        const phase = wrap01(ro * 2 + travel * 1.1);
        el = { ...el, shape: 'streak',
          x: wrap01(rx + phase * 0.55), y: wrap01(ry * 0.6 + phase * 0.35),
          length: 0.1 + rs * 0.14, rotationDeg: 32,
          opacity: baseOpacity * Math.sin(phase * Math.PI) };
        break;
      }
      case 'floating-hearts':
        el = { ...el, shape: 'blob',
          x: wrap01(rx + sway * 0.035),
          y: wrap01(ry - travel * (0.18 + rs * 0.22)),
          rotationDeg: sway * 16,
          opacity: baseOpacity * (0.7 + 0.3 * Math.sin((p * 2 + ro) * Math.PI)) };
        break;
      case 'lens-flare': {
        // Ghost circles strung along the axis from light source (0.78,0.22)
        // through frame center, drifting slowly with progress.
        const f = i / Math.max(1, count - 1);
        const srcX = 0.78 - travel * 0.05; const srcY = 0.22 + travel * 0.03;
        el = { ...el, shape: 'blob',
          x: srcX + (0.5 - srcX) * f * 1.7 + (rx - 0.5) * 0.02,
          y: srcY + (0.5 - srcY) * f * 1.7 + (ry - 0.5) * 0.02,
          size: style.size * (0.4 + f * 1.5) * (0.7 + rs * 0.6),
          opacity: baseOpacity * (1 - f * 0.55) };
        break;
      }
      case 'god-rays': {
        const f = count <= 1 ? 0.5 : i / (count - 1);
        el = { ...el, shape: 'streak',
          x: 0.08 + f * 0.84 + Math.sin(p * 6.28 + f * 4) * 0.015,
          y: 0.42, length: 0.95, size: style.size * (0.5 + rs),
          rotationDeg: 68 + (f - 0.5) * 26,
          opacity: baseOpacity * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin((p * 1.5 + ro * 3) * Math.PI))) };
        break;
      }
      case 'bokeh-orbs':
        el = { ...el, shape: 'blob',
          x: wrap01(rx + Math.sin((p + ro) * 6.28) * 0.03),
          y: wrap01(ry - travel * 0.05),
          size: size * (0.8 + 0.35 * Math.sin((p * 2 + ro) * 6.28)),
          opacity: baseOpacity * 0.8 };
        break;
      case 'aurora-ribbons': {
        const layer = i % 5;
        el = { ...el, shape: 'blob', x: 0.5,
          y: 0.16 + layer * 0.11 + Math.sin((p * 1.4 + layer * 0.7) * Math.PI) * 0.035,
          size: style.size * (1.6 - layer * 0.18), length: 1.05,
          rotationDeg: Math.sin((p + layer) * 3.14) * 5,
          opacity: baseOpacity * (0.85 - layer * 0.13),
          color: layer % 2 ? style.secondaryColor : style.color };
        break;
      }
      case 'electric-arcs': {
        const flicker = seededRandom(style.seed * 7919 + Math.floor(p * 180) * 131 + i * 17)();
        el = { ...el, shape: 'streak', x: rx, y: ry,
          length: 0.05 + rs * 0.16, rotationDeg: ro * 360,
          opacity: flicker < 0.45 ? baseOpacity : baseOpacity * 0.12 };
        break;
      }
      default: break;
    }
    el.opacity = clamp01(el.opacity);
    out.push(el);
  }
  return out;
}

// ------------------------------------------------------------ unified search

export interface ContentSearch52 {
  templates: Template52[];
  transitions: Transition52Entry[];
  cinematic: CinematicPreset52[];
  backgrounds: BackgroundEntry52[];
  particles: ParticleEntry52[];
}
export function searchContent52(query: string): ContentSearch52 {
  return {
    templates: searchTemplates52(query),
    transitions: searchTransitions52(query),
    cinematic: searchCinematic52(query),
    backgrounds: searchBackgrounds52(query),
    particles: searchParticles52(query),
  };
}
export function contentCounts52(): {
  templates: number; transitions: number; cinematic: number;
  backgrounds: number; particles: number;
} {
  return {
    templates: TEMPLATES_52.length,
    transitions: TRANSITIONS_52.length,
    cinematic: CINEMATIC_PRESETS_52.length,
    backgrounds: BACKGROUNDS_52.length,
    particles: PARTICLES_52.length,
  };
}
