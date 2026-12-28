/**
 * Template catalog + user templates (phase 3).
 * Templates are pure data (never code): a list of element specs with
 * relative timing/layering. Instantiating creates ordinary editable clips;
 * user templates serialize selected clips to the same data shape and are
 * strictly validated on import (no paths, no code, bounded counts).
 */
import {
  activeSequence, clipDurationFrames, clipEndFrame, clone, defaultAnimation,
  defaultAudio, defaultColorAdjust, defaultColorGrade, defaultTextStyle, defaultTransform, makeTrack, newId,
  type BackgroundStyle, type Clip, type ClipAnimation, type EditorState, type ShapeStyle,
  type TextStyle, type Transform,
} from './model.js';
import { validateProjectViaRegistry as validateProject } from './projectValidator.js';
import { shapeById } from './shapesCatalog.js';

export interface TemplateElement {
  kind: 'text' | 'shape' | 'background';
  name: string;
  /** 0 = bottom layer; higher paints above. */
  layer: number;
  offsetFrames: number;
  durationFrames: number;
  transform: Transform;
  opacity: number;
  text?: string;
  textStyle?: TextStyle;
  shape?: ShapeStyle;
  background?: BackgroundStyle;
  animation?: ClipAnimation;
}

export interface TemplateData {
  format: 'youspro-template';
  version: 1;
  id: string;
  name: string;
  category: string;
  description: string;
  durationFrames: number;
  elements: TemplateElement[];
}

const anim = (
  inPreset: ClipAnimation['in']['preset'], outPreset: ClipAnimation['out']['preset'] = 'fade',
  durationFrames = 15,
): ClipAnimation => ({
  in: { preset: inPreset, durationFrames, easing: 'ease-out' },
  out: { preset: outPreset, durationFrames: Math.min(12, durationFrames), easing: 'ease-in' },
});

const text = (
  name: string, layer: number, content: string, style: Partial<TextStyle>,
  transform: Partial<Transform> = {}, durationFrames = 150, animation?: ClipAnimation,
): TemplateElement => ({
  kind: 'text', name, layer, offsetFrames: 0, durationFrames,
  transform: { ...defaultTransform(), ...transform }, opacity: 1,
  text: content, textStyle: { ...defaultTextStyle(), ...style },
  animation: animation ?? anim('rise'),
});
const shape = (
  name: string, layer: number, catalogId: string, width: number, height: number,
  transform: Partial<Transform> = {}, durationFrames = 150,
): TemplateElement => ({
  kind: 'shape', name, layer, offsetFrames: 0, durationFrames,
  transform: { ...defaultTransform(), ...transform }, opacity: 1,
  shape: { catalogId, width, height, flipX: false, flipY: false },
  animation: anim('scale'),
});
const bg = (color1: string, color2: string, angle = 135, durationFrames = 150): TemplateElement => ({
  kind: 'background', name: 'خلفية القالب', layer: 0, offsetFrames: 0, durationFrames,
  transform: defaultTransform(), opacity: 1,
  background: { type: 'gradient', color1, color2, angle },
});

export const BUILTIN_TEMPLATES: readonly TemplateData[] = [
  {
    format: 'youspro-template', version: 1, id: 'intro-title', name: 'عنوان افتتاحي',
    category: 'عناوين', description: 'عنوان كبير وفرعي على تدرج داكن مع نجمة',
    durationFrames: 150,
    elements: [
      bg('#101828', '#1d4ed8'),
      shape('نجمة العنوان', 1, '103_star_5', 220, 220, { y: -260 }),
      text('العنوان', 2, 'عنوان الفيديو', { fontSize: 110, boxWidth: 1400, boxHeight: 200 }, { y: -40 }),
      text('الفرعي', 3, 'وصف قصير يشرح المحتوى', {
        fontSize: 44, fontWeight: 400, color: '#cbd5e1', boxWidth: 1100, boxHeight: 110,
      }, { y: 120 }, 150, anim('fade')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'lower-third', name: 'شريط سفلي تعريفي',
    category: 'عناوين', description: 'اسم وصفة فوق شريط شفاف أسفل الشاشة',
    durationFrames: 180,
    elements: [
      text('الاسم', 2, 'اسم المتحدث', {
        fontSize: 54, align: 'start', boxWidth: 760, boxHeight: 90,
        backgroundColor: '#0f172a', backgroundOpacity: 0.82, padding: 22,
      }, { x: 420, y: 360 }, 180, anim('slide')),
      text('الصفة', 3, 'الصفة أو المنصب', {
        fontSize: 34, fontWeight: 400, align: 'start', color: '#93c5fd',
        boxWidth: 760, boxHeight: 70, backgroundColor: '#0f172a', backgroundOpacity: 0.82, padding: 16,
      }, { x: 420, y: 445 }, 180, anim('slide')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'quote', name: 'اقتباس',
    category: 'نصوص', description: 'اقتباس بخط أميري على خلفية هادئة',
    durationFrames: 180,
    elements: [
      bg('#1c1917', '#44403c', 90, 180),
      shape('سحابة الاقتباس', 1, '119_rect_callout', 980, 520, {}, 180),
      text('نص الاقتباس', 2, '«العلم في الصغر كالنقش على الحجر»', {
        fontFamily: 'Amiri', fontSize: 64, color: '#1c1917', boxWidth: 820, boxHeight: 300,
        shadowBlur: 0,
      }, { y: -30 }, 180, anim('words')),
      text('المصدر', 3, '— مثل عربي', {
        fontFamily: 'Amiri', fontSize: 36, fontWeight: 400, color: '#57534e',
        boxWidth: 600, boxHeight: 80, shadowBlur: 0,
      }, { y: 150 }, 180, anim('fade')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'social-vertical', name: 'عمودي اجتماعي',
    category: 'اجتماعي', description: 'عنوان جريء وشكل قلب لمقاطع قصيرة',
    durationFrames: 120,
    elements: [
      bg('#831843', '#db2777', 160, 120),
      shape('قلب', 1, '031_heart', 300, 300, { y: -300 }, 120),
      text('عنوان قصير', 2, 'شاهد للنهاية!', { fontSize: 96, boxWidth: 900, boxHeight: 220 }, {}, 120, anim('scale')),
      text('دعوة', 3, 'تابعنا لمزيد من المحتوى', {
        fontSize: 42, fontWeight: 400, boxWidth: 820, boxHeight: 100,
        backgroundColor: '#000000', backgroundOpacity: 0.45, padding: 18,
      }, { y: 260 }, 120, anim('rise')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'chapter', name: 'عنوان فصل',
    category: 'عناوين', description: 'رقم فصل وعنوان مع سهم',
    durationFrames: 120,
    elements: [
      bg('#0f172a', '#334155', 45, 120),
      text('رقم الفصل', 2, 'الفصل الأول', {
        fontSize: 44, color: '#38bdf8', boxWidth: 700, boxHeight: 90,
      }, { y: -150 }, 120, anim('fade')),
      text('عنوان الفصل', 3, 'البداية', { fontSize: 120, boxWidth: 1200, boxHeight: 220 }, { y: 0 }, 120, anim('rise')),
      shape('سهم الفصل', 1, '049_right_arrow', 360, 180, { y: 210 }, 120),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'end-screen', name: 'شاشة نهاية',
    category: 'اجتماعي', description: 'شكر ودعوة اشتراك مع ختم',
    durationFrames: 180,
    elements: [
      bg('#111827', '#065f46', 140, 180),
      shape('ختم النهاية', 1, '112_seal', 280, 280, { y: -240 }, 180),
      text('شكراً', 2, 'شكراً للمشاهدة', { fontSize: 96, boxWidth: 1200, boxHeight: 200 }, { y: 20 }, 180, anim('scale')),
      text('اشترك', 3, 'اشترك وفعّل الجرس ليصلك الجديد', {
        fontSize: 42, fontWeight: 400, boxWidth: 1000, boxHeight: 100,
      }, { y: 190 }, 180, anim('fade')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'product-price', name: 'عرض منتج وسعر',
    category: 'تسويق', description: 'انفجار سعر وعنوان منتج',
    durationFrames: 150,
    elements: [
      bg('#fef3c7', '#f59e0b', 120),
      shape('انفجار السعر', 1, '111_explosion', 520, 520, { x: -480, y: -120 }),
      text('السعر', 3, '99 ر.س', {
        fontSize: 84, color: '#7c2d12', boxWidth: 460, boxHeight: 160, shadowBlur: 0,
      }, { x: -480, y: -120 }, 150, anim('scale')),
      text('المنتج', 2, 'اسم المنتج هنا', {
        fontSize: 76, color: '#451a03', boxWidth: 860, boxHeight: 180, shadowBlur: 0,
      }, { x: 300, y: -60 }),
      text('العرض', 4, 'خصم لفترة محدودة', {
        fontSize: 42, color: '#ffffff', boxWidth: 700, boxHeight: 100,
        backgroundColor: '#b91c1c', backgroundOpacity: 1, padding: 18,
      }, { x: 300, y: 120 }, 150, anim('slide')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'news-alert', name: 'خبر عاجل',
    category: 'أخبار', description: 'شريط خبر عاجل مع برق',
    durationFrames: 180,
    elements: [
      text('عاجل', 3, 'عاجل', {
        fontSize: 52, boxWidth: 300, boxHeight: 100,
        backgroundColor: '#b91c1c', backgroundOpacity: 1, padding: 16, cornerRadius: 6,
      }, { x: 660, y: 400 }, 180, anim('slide')),
      text('نص الخبر', 2, 'نص الخبر يظهر هنا بخط واضح', {
        fontSize: 46, align: 'start', boxWidth: 1180, boxHeight: 110,
        backgroundColor: '#111827', backgroundOpacity: 0.92, padding: 20, cornerRadius: 6,
      }, { x: -180, y: 400 }, 180, anim('slide')),
      shape('برق الخبر', 1, '032_lightning', 150, 150, { x: 830, y: 250 }, 180),
    ],
  },
  // ---- 5.1: ten designed templates (18 total). Existing animation presets
  // only, so applyTemplate passes today's validate.ts unchanged; colors,
  // sizes and timings are tuned to look right with zero adjustment.
  {
    format: 'youspro-template', version: 1, id: 'intro-logo', name: 'انترو شعار قناة',
    category: 'انترو', description: 'شعار سداسي واسم قناة وشعار لفظي على تدرج ليلي',
    durationFrames: 120,
    elements: [
      bg('#020617', '#312e81', 150, 120),
      shape('شعار القناة', 1, '023_hexagon', 300, 300, { y: -230 }, 120),
      text('اسم القناة', 2, 'اسم القناة', { fontSize: 104, boxWidth: 1300, boxHeight: 190 }, { y: 30 }, 120, anim('scale')),
      text('الشعار اللفظي', 3, 'محتوى يستحق وقتك', {
        fontSize: 42, fontWeight: 400, color: '#a5b4fc', boxWidth: 900, boxHeight: 100,
      }, { y: 180 }, 120, anim('fade')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'documentary-title', name: 'عنوان وثائقي',
    category: 'وثائقي', description: 'عنوان أميري هادئ مع خط فاصل ووصف',
    durationFrames: 180,
    elements: [
      bg('#0c0a09', '#292524', 90, 180),
      text('عنوان الوثائقي', 2, 'حكاية من قلب الصحراء', {
        fontFamily: 'Amiri', fontSize: 92, color: '#f5f5f4', boxWidth: 1400, boxHeight: 200,
      }, { y: -90 }, 180, anim('words')),
      shape('خط فاصل', 1, '001_line', 520, 24, { y: 40 }, 180),
      text('وصف الوثائقي', 3, 'رحلة توثّق حياة الناس والمكان', {
        fontSize: 40, fontWeight: 400, color: '#d6d3d1', boxWidth: 1100, boxHeight: 100,
      }, { y: 140 }, 180, anim('fade')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'sports-match', name: 'مباراة رياضية',
    category: 'رياضة', description: 'مواجهة فريقين مع برق ونتيجة كبيرة',
    durationFrames: 150,
    elements: [
      bg('#450a0a', '#111827', 120),
      shape('برق المباراة', 1, '032_lightning', 240, 240, { y: -260 }),
      text('الفريقان', 2, 'الأهلي × الاتحاد', { fontSize: 92, boxWidth: 1400, boxHeight: 180 }, { y: -40 }),
      text('النتيجة', 3, '2 — 1', {
        fontSize: 110, color: '#fbbf24', boxWidth: 700, boxHeight: 190,
      }, { y: 150 }, 150, anim('scale')),
      text('موعد المباراة', 4, 'الجمعة 9 مساءً', {
        fontSize: 40, fontWeight: 400, color: '#fecaca', boxWidth: 800, boxHeight: 90,
        backgroundColor: '#000000', backgroundOpacity: 0.5, padding: 16,
      }, { y: 330 }, 150, anim('slide')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'food-dish', name: 'طبق اليوم',
    category: 'طعام', description: 'طبق شهي وسعر على خلفية دافئة',
    durationFrames: 150,
    elements: [
      bg('#431407', '#9a3412', 140),
      shape('طبق', 1, '047_donut', 340, 340, { x: 520, y: -80 }),
      text('اسم الطبق', 2, 'طبق اليوم الشهي', {
        fontSize: 84, boxWidth: 1000, boxHeight: 180, align: 'start',
      }, { x: -260, y: -120 }),
      text('وصف الطبق', 3, 'مكونات طازجة ونكهة لا تُقاوم', {
        fontSize: 42, fontWeight: 400, color: '#fed7aa', boxWidth: 1000, boxHeight: 110, align: 'start',
      }, { x: -260, y: 40 }, 150, anim('fade')),
      text('سعر الطبق', 4, 'ابتداءً من 29 ر.س', {
        fontSize: 44, boxWidth: 620, boxHeight: 100,
        backgroundColor: '#b91c1c', backgroundOpacity: 1, padding: 18,
      }, { x: -420, y: 200 }, 150, anim('slide')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'tech-review', name: 'مراجعة تقنية',
    category: 'تقنية', description: 'منتج تقني ونقاط قوة على تدرج أزرق',
    durationFrames: 150,
    elements: [
      bg('#082f49', '#0ea5e9', 135),
      shape('شاشة المنتج', 1, '100_display', 420, 320, { x: 540, y: -40 }),
      text('اسم المنتج', 2, 'مراجعة الجهاز الجديد', {
        fontSize: 78, boxWidth: 1050, boxHeight: 180, align: 'start',
      }, { x: -300, y: -140 }),
      text('نقاط القوة', 3, 'أداء أسرع • بطارية أطول • كاميرا أوضح', {
        fontSize: 40, fontWeight: 400, color: '#bae6fd', boxWidth: 1050, boxHeight: 120, align: 'start',
      }, { x: -300, y: 60 }, 150, anim('lines')),
      text('حكم المراجعة', 4, 'هل يستحق الشراء؟', {
        fontSize: 46, boxWidth: 640, boxHeight: 100,
        backgroundColor: '#0f172a', backgroundOpacity: 0.85, padding: 18,
      }, { x: -460, y: 230 }, 150, anim('rise')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'education-lesson', name: 'درس تعليمي',
    category: 'تعليم', description: 'عنوان درس ونقاط تعلم على خلفية صافية',
    durationFrames: 180,
    elements: [
      bg('#ecfdf5', '#a7f3d0', 120, 180),
      text('رقم الدرس', 2, 'الدرس الثالث', {
        fontSize: 42, color: '#047857', boxWidth: 700, boxHeight: 90, shadowBlur: 0,
      }, { y: -260 }, 180, anim('fade')),
      text('عنوان الدرس', 3, 'مدخل إلى الكسور', {
        fontSize: 96, color: '#064e3b', boxWidth: 1300, boxHeight: 190, shadowBlur: 0,
      }, { y: -110 }, 180, anim('rise')),
      text('أهداف الدرس', 4, 'سنتعلم: المقارنة والجمع والتبسيط', {
        fontSize: 44, fontWeight: 400, color: '#065f46', boxWidth: 1200, boxHeight: 110, shadowBlur: 0,
      }, { y: 80 }, 180, anim('words')),
      shape('نجمة الدرس', 1, '103_star_5', 180, 180, { y: 260 }, 180),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'real-estate', name: 'عرض عقاري',
    category: 'عقار', description: 'منزل وسعر وموقع بأسلوب نظيف',
    durationFrames: 180,
    elements: [
      bg('#f8fafc', '#cbd5e1', 100, 180),
      shape('أيقونة منزل', 1, '127_home_button', 300, 300, { x: 560, y: -120 }, 180),
      text('عنوان العقار', 2, 'فيلا عصرية للبيع', {
        fontSize: 82, color: '#0f172a', boxWidth: 1050, boxHeight: 180, align: 'start', shadowBlur: 0,
      }, { x: -300, y: -190 }, 180),
      text('مواصفات العقار', 3, '5 غرف • حديقة • مسبح خاص', {
        fontSize: 42, fontWeight: 400, color: '#334155', boxWidth: 1050, boxHeight: 110, align: 'start', shadowBlur: 0,
      }, { x: -300, y: -30 }, 180, anim('fade')),
      text('سعر العقار', 4, '1,850,000 ر.س', {
        fontSize: 58, color: '#ffffff', boxWidth: 640, boxHeight: 120,
        backgroundColor: '#047857', backgroundOpacity: 1, padding: 20, shadowBlur: 0,
      }, { x: -460, y: 140 }, 180, anim('scale')),
      text('موقع العقار', 5, 'حي الياسمين — الرياض', {
        fontSize: 40, fontWeight: 400, color: '#475569', boxWidth: 800, boxHeight: 90, align: 'start', shadowBlur: 0,
      }, { x: -380, y: 290 }, 180, anim('slide')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'wedding-invite', name: 'دعوة زفاف',
    category: 'زفاف', description: 'اسما العروسين وتاريخ بخط أميري وقلب',
    durationFrames: 210,
    elements: [
      bg('#fff7ed', '#fde68a', 90, 210),
      shape('قلب الزفاف', 1, '031_heart', 220, 220, { y: -300 }, 210),
      text('دعوة', 2, 'يسرّنا دعوتكم لحفل زفاف', {
        fontFamily: 'Amiri', fontSize: 48, fontWeight: 400, color: '#92400e',
        boxWidth: 1100, boxHeight: 110, shadowBlur: 0,
      }, { y: -130 }, 210, anim('fade')),
      text('اسما العروسين', 3, 'أحمد ♥ سارة', {
        fontFamily: 'Amiri', fontSize: 110, color: '#78350f', boxWidth: 1300, boxHeight: 210, shadowBlur: 0,
      }, { y: 20 }, 210, anim('words')),
      text('تاريخ الزفاف', 4, 'السبت 14 فبراير — قاعة النور', {
        fontSize: 42, fontWeight: 400, color: '#b45309', boxWidth: 1100, boxHeight: 100, shadowBlur: 0,
      }, { y: 210 }, 210, anim('rise')),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'travel-destination', name: 'وجهة سفر',
    category: 'سفر', description: 'وجهة سياحية وشمس على تدرج سماوي',
    durationFrames: 150,
    elements: [
      bg('#0c4a6e', '#f59e0b', 160),
      shape('شمس الوجهة', 1, '033_sun', 280, 280, { x: -640, y: -260 }),
      text('اسم الوجهة', 2, 'اكتشف العُلا', { fontSize: 104, boxWidth: 1300, boxHeight: 200 }, { y: -40 }),
      text('وصف الوجهة', 3, 'تاريخ عريق وطبيعة تخطف الأنفاس', {
        fontSize: 44, fontWeight: 400, color: '#fef3c7', boxWidth: 1200, boxHeight: 110,
      }, { y: 130 }, 150, anim('fade')),
      shape('سهم الرحلة', 4, '049_right_arrow', 320, 140, { y: 300 }),
    ],
  },
  {
    format: 'youspro-template', version: 1, id: 'podcast-episode', name: 'حلقة بودكاست',
    category: 'بودكاست', description: 'عنوان حلقة وضيف مع أيقونة صوت',
    durationFrames: 150,
    elements: [
      bg('#18181b', '#4c1d95', 135),
      shape('أيقونة الصوت', 1, '136_sound_button', 280, 280, { x: 580, y: -60 }),
      text('رقم الحلقة', 2, 'الحلقة 24', {
        fontSize: 42, color: '#c4b5fd', boxWidth: 700, boxHeight: 90, align: 'start',
      }, { x: -420, y: -230 }, 150, anim('fade')),
      text('عنوان الحلقة', 3, 'كيف تبني عادة تدوم؟', {
        fontSize: 82, boxWidth: 1100, boxHeight: 200, align: 'start',
      }, { x: -280, y: -60 }, 150, anim('lines')),
      text('ضيف الحلقة', 4, 'مع الدكتورة نورة العتيبي', {
        fontSize: 44, fontWeight: 400, color: '#ddd6fe', boxWidth: 1000, boxHeight: 110, align: 'start',
      }, { x: -330, y: 150 }, 150, anim('slide')),
    ],
  },
];

export class TemplateError extends Error {
  readonly code = 'TEMPLATE';
  constructor(message: string) { super(message); this.name = 'TemplateError'; }
}
function fail(msg: string): never { throw new TemplateError(msg); }

const MAX_ELEMENTS = 64;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Strictly validate unknown data as a template. Rejects code/paths. */
export function validateTemplateData(v: unknown): TemplateData {
  const seen = new Set<unknown>();
  const scan = (x: unknown, depth: number): void => {
    if (depth > 12) fail('قالب عميق أكثر من اللازم');
    if (typeof x === 'string') {
      if (x.includes('\0')) fail('نص قالب يحتوي NUL');
      if (/^\s*(javascript:|data:text\/html|<script)/i.test(x)) fail('محتوى قالب ممنوع');
      return;
    }
    if (typeof x === 'number' && !Number.isFinite(x)) fail('رقم غير منتهٍ في القالب');
    if (x && typeof x === 'object') {
      if (seen.has(x)) fail('مرجع دائري في القالب');
      seen.add(x);
      for (const [k, value] of Object.entries(x as Record<string, unknown>)) {
        if (FORBIDDEN_KEYS.has(k)) fail(`مفتاح ممنوع في القالب: ${k}`);
        if (/^(path|filepath|url|href|src|script|code|command|exec)$/i.test(k)) fail(`حقل ممنوع في القالب: ${k}`);
        scan(value, depth + 1);
      }
    }
  };
  scan(v, 0);
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('القالب يجب أن يكون كائناً');
  const o = v as Record<string, unknown>;
  const allowed = ['format', 'version', 'id', 'name', 'category', 'description', 'durationFrames', 'elements'];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(`حقل قالب مجهول: ${k}`);
  if (o.format !== 'youspro-template' || o.version !== 1) fail('صيغة قالب غير مدعومة');
  const str = (x: unknown, max: number, label: string): string => {
    if (typeof x !== 'string' || x.length === 0 || x.length > max) fail(`${label} غير صالح`);
    return x as string;
  };
  if (!Array.isArray(o.elements) || o.elements.length === 0 || o.elements.length > MAX_ELEMENTS) {
    fail(`عناصر القالب يجب أن تكون 1..${MAX_ELEMENTS}`);
  }
  const durationFrames = o.durationFrames;
  if (typeof durationFrames !== 'number' || !Number.isInteger(durationFrames)
    || durationFrames < 1 || durationFrames > 1_000_000) fail('مدة قالب غير صالحة');
  const elements = o.elements.map((raw, i) => validateElement(raw, i));
  return {
    format: 'youspro-template', version: 1,
    id: str(o.id, 128, 'معرف القالب'), name: str(o.name, 256, 'اسم القالب'),
    category: str(o.category, 128, 'فئة القالب'),
    description: typeof o.description === 'string' ? o.description.slice(0, 512) : '',
    durationFrames, elements,
  };
}

function validateElement(raw: unknown, index: number): TemplateElement {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(`عنصر قالب ${index} غير صالح`);
  const o = raw as Record<string, unknown>;
  const allowed = ['kind', 'name', 'layer', 'offsetFrames', 'durationFrames', 'transform',
    'opacity', 'text', 'textStyle', 'shape', 'background', 'animation'];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) fail(`حقل عنصر قالب مجهول: ${k}`);
  // Build a probe project clip through the document validator by way of
  // applyTemplate's own validation; here we check the data-level invariants.
  const kind = o.kind;
  if (kind !== 'text' && kind !== 'shape' && kind !== 'background') fail('نوع عنصر قالب غير مدعوم');
  const intIn = (x: unknown, min: number, max: number, label: string): number => {
    if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max) fail(`${label} غير صالح`);
    return x as number;
  };
  const el = clone(o) as unknown as TemplateElement;
  el.layer = intIn(o.layer, 0, 64, 'طبقة العنصر');
  el.offsetFrames = intIn(o.offsetFrames, 0, 1_000_000, 'إزاحة العنصر');
  el.durationFrames = intIn(o.durationFrames, 1, 1_000_000, 'مدة العنصر');
  if (typeof o.opacity !== 'number' || !(o.opacity >= 0 && o.opacity <= 1)) fail('شفافية عنصر غير صالحة');
  if (kind === 'shape') {
    const catalogId = (o.shape as { catalogId?: unknown } | undefined)?.catalogId;
    if (typeof catalogId !== 'string' || !shapeById(catalogId)) fail('شكل قالب غير معروف في الكتالوج');
  }
  if (kind === 'text' && typeof o.text !== 'string') fail('عنصر نص بلا نص');
  return el;
}

/** Serialize selected clips (or all clips in a range) into template data. */
export function templateFromClips(
  state: EditorState, clipIds: readonly string[], name: string,
): TemplateData {
  const seq = activeSequence(state);
  const picked: { clip: Clip; trackIndex: number }[] = [];
  seq.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) {
      if (clipIds.includes(clip.id)
        && (clip.kind === 'text' || clip.kind === 'shape' || clip.kind === 'background')) {
        picked.push({ clip, trackIndex });
      }
    }
  });
  if (picked.length === 0) fail('حدّد عناصر نص/شكل/خلفية لحفظها كقالب');
  const start = Math.min(...picked.map((p) => p.clip.startFrame));
  const end = Math.max(...picked.map((p) => clipEndFrame(p.clip)));
  const maxTrack = Math.max(...picked.map((p) => p.trackIndex));
  const elements: TemplateElement[] = picked.map(({ clip, trackIndex }) => {
    const el: TemplateElement = {
      kind: clip.kind as TemplateElement['kind'],
      name: clip.name,
      layer: maxTrack - trackIndex,
      offsetFrames: clip.startFrame - start,
      durationFrames: clipDurationFrames(clip),
      transform: clone(clip.transform),
      opacity: clip.opacity,
    };
    if (clip.text !== undefined) el.text = clip.text;
    if (clip.textStyle) el.textStyle = clone(clip.textStyle);
    if (clip.shape) el.shape = clone(clip.shape);
    if (clip.background) el.background = clone(clip.background);
    if (clip.animation) el.animation = clone(clip.animation);
    return el;
  });
  return validateTemplateData({
    format: 'youspro-template', version: 1,
    id: `user-${newId()}`, name: name.trim() || 'قالب مستخدم',
    category: 'قوالبي', description: 'قالب محفوظ من عناصر محددة',
    durationFrames: Math.max(1, end - start), elements,
  });
}

function trackFree(track: { clips: Clip[] }, start: number, end: number): boolean {
  return !track.clips.some((c) => start < clipEndFrame(c) && end > c.startFrame);
}

/**
 * Instantiate a template at/after `atFrame`: finds the first start where
 * every layer fits on its own video track (adding video tracks when the
 * template needs more layers than exist), creates ordinary editable clips
 * in one validated mutation, and selects them.
 */
export function applyTemplate(
  state: EditorState, templateInput: TemplateData, atFrame: number,
  idGen: () => string = newId,
): { state: EditorState; clipIds: string[]; startFrame: number } {
  const template = validateTemplateData(clone(templateInput));
  const draft = clone(state);
  const seq = activeSequence(draft);
  const layers = [...new Set(template.elements.map((e) => e.layer))].sort((a, b) => a - b);
  // Ensure enough unlocked video tracks (top-to-bottom; layer 0 = bottom).
  let videoTracks = seq.tracks.filter((t) => t.kind === 'video' && !t.locked);
  while (videoTracks.length < layers.length) {
    const track = makeTrack('video', `V${seq.tracks.filter((t) => t.kind === 'video').length + 1}`, idGen());
    // Insert above audio/adjustment/caption block, at the top of video stack.
    const firstVideo = seq.tracks.findIndex((t) => t.kind === 'video');
    seq.tracks.splice(firstVideo < 0 ? seq.tracks.length : firstVideo, 0, track);
    videoTracks = seq.tracks.filter((t) => t.kind === 'video' && !t.locked);
  }
  const bottomUp = [...videoTracks].reverse(); // index 0 = bottom video track
  const trackForLayer = new Map<number, typeof bottomUp[number]>();
  layers.forEach((layer, i) => trackForLayer.set(layer, bottomUp[Math.min(i, bottomUp.length - 1)]!));

  let start = Math.max(0, Math.round(atFrame));
  const fits = (s: number): boolean => template.elements.every((el) => {
    const track = trackForLayer.get(el.layer)!;
    return trackFree(track, s + el.offsetFrames, s + el.offsetFrames + el.durationFrames);
  });
  // Search forward past blocking clip ends (bounded).
  for (let guard = 0; guard < 10000 && !fits(start); guard++) {
    let next = Infinity;
    for (const el of template.elements) {
      const track = trackForLayer.get(el.layer)!;
      for (const c of track.clips) {
        if (start + el.offsetFrames < clipEndFrame(c)
          && start + el.offsetFrames + el.durationFrames > c.startFrame) {
          next = Math.min(next, clipEndFrame(c) - el.offsetFrames);
        }
      }
    }
    if (!Number.isFinite(next) || next <= start) { start += 1; } else start = next;
  }
  if (!fits(start)) fail('تعذّر إيجاد موضع حر للقالب');

  const clipIds: string[] = [];
  for (const el of template.elements) {
    const track = trackForLayer.get(el.layer)!;
    const clip: Clip = {
      id: idGen(), kind: el.kind, name: el.name, trackId: track.id,
      startFrame: start + el.offsetFrames,
      sourceIn: 0, sourceOut: el.durationFrames, speed: 1,
      transform: clone(el.transform), opacity: el.opacity,
      blendMode: 'normal', muted: false,
      adjustment: defaultColorAdjust(), grade: defaultColorGrade(), audio: defaultAudio(),
      animation: el.animation ? clone(el.animation) : defaultAnimation(),
    };
    if (el.text !== undefined) clip.text = el.text;
    if (el.textStyle) clip.textStyle = clone(el.textStyle);
    if (el.shape) clip.shape = clone(el.shape);
    if (el.background) clip.background = clone(el.background);
    track.clips.push(clip);
    track.clips.sort((a, b) => a.startFrame - b.startFrame);
    clipIds.push(clip.id);
  }
  draft.project = validateProject(draft.project);
  draft.project.modifiedAt = new Date().toISOString();
  draft.session.selection = clipIds;
  draft.session.playheadFrame = start;
  return { state: draft, clipIds, startFrame: start };
}
