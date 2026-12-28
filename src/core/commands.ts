// Phase 6: the single command registry. Definitions (Arabic/English titles,
// keywords, default shortcuts) live here as pure data; the renderer registers
// a real handler for every definition and feeds buttons, menus, shortcuts
// and the Ctrl/Cmd+K palette from this one list. Fuzzy search normalizes
// Arabic orthography so «حفظ»/«حفض»-style variants and English both match.
import {
  isReservedBinding, validateKeyBinding, PreferencesError,
  type KeyBinding,
} from './preferences.js';
import type { ClipMask } from './model.js';

export type { KeyBinding };

export interface CommandDefinition {
  id: string;
  titleAr: string;
  titleEn: string;
  categoryAr: string;
  keywords: string;
  defaultBinding: KeyBinding | null;
}

const mod = (code: string, shift = false): KeyBinding =>
  ({ code, mod: true, shift, alt: false });
const plain = (code: string, shift = false): KeyBinding =>
  ({ code, mod: false, shift, alt: false });
const alt = (code: string, shift = false): KeyBinding =>
  ({ code, mod: false, shift, alt: true });

export const COMMAND_DEFINITIONS: readonly CommandDefinition[] = [
  // Project
  { id: 'project.new', titleAr: 'مشروع جديد', titleEn: 'New Project', categoryAr: 'مشروع', keywords: 'انشاء ملف جديد new', defaultBinding: mod('KeyN') },
  { id: 'project.open', titleAr: 'فتح مشروع', titleEn: 'Open Project', categoryAr: 'مشروع', keywords: 'فتح ملف open', defaultBinding: mod('KeyO') },
  { id: 'project.save', titleAr: 'حفظ المشروع', titleEn: 'Save Project', categoryAr: 'مشروع', keywords: 'حفظ تخزين save', defaultBinding: mod('KeyS') },
  { id: 'project.saveAs', titleAr: 'حفظ باسم', titleEn: 'Save As', categoryAr: 'مشروع', keywords: 'حفظ باسم نسخة save as', defaultBinding: mod('KeyS', true) },
  { id: 'project.import', titleAr: 'استيراد وسائط', titleEn: 'Import Media', categoryAr: 'مشروع', keywords: 'استيراد فيديو صوت صورة import media', defaultBinding: mod('KeyI') },
  { id: 'project.exportOpen', titleAr: 'فتح لوحة التصدير', titleEn: 'Open Export', categoryAr: 'مشروع', keywords: 'تصدير اخراج export render', defaultBinding: mod('KeyE') },
  { id: 'project.settings', titleAr: 'إعدادات المشروع', titleEn: 'Project Settings', categoryAr: 'مشروع', keywords: 'اعدادات مشروع ابعاد دقة اطارات fps عمودي خلفية صوت project settings dimensions resolution frame rate', defaultBinding: null },
  // Edit
  { id: 'edit.undo', titleAr: 'تراجع', titleEn: 'Undo', categoryAr: 'تحرير', keywords: 'تراجع الغاء undo', defaultBinding: mod('KeyZ') },
  { id: 'edit.redo', titleAr: 'إعادة', titleEn: 'Redo', categoryAr: 'تحرير', keywords: 'اعادة redo', defaultBinding: mod('KeyY') },
  { id: 'edit.split', titleAr: 'تقسيم عند المؤشر', titleEn: 'Split at Playhead', categoryAr: 'تحرير', keywords: 'تقسيم قص قطع شفرة split blade cut', defaultBinding: plain('KeyS') },
  { id: 'edit.duplicate', titleAr: 'تكرار المحدد', titleEn: 'Duplicate Selection', categoryAr: 'تحرير', keywords: 'تكرار نسخ duplicate copy', defaultBinding: mod('KeyD') },
  { id: 'edit.delete', titleAr: 'حذف المحدد', titleEn: 'Delete Selection', categoryAr: 'تحرير', keywords: 'حذف ازالة delete remove', defaultBinding: plain('Delete') },
  { id: 'edit.rippleDelete', titleAr: 'حذف مموّج', titleEn: 'Ripple Delete', categoryAr: 'تحرير', keywords: 'حذف متموج ripple delete', defaultBinding: plain('Delete', true) },
  { id: 'edit.marker', titleAr: 'علامة عند المؤشر', titleEn: 'Add Marker', categoryAr: 'تحرير', keywords: 'علامة marker', defaultBinding: plain('KeyM') },
  { id: 'edit.chapterMarker', titleAr: 'علامة فصل عند المؤشر', titleEn: 'Chapter Marker at Playhead', categoryAr: 'تحرير', keywords: 'فصل علامة فصل chapter marker youtube', defaultBinding: plain('KeyM', true) },
  { id: 'edit.setIn', titleAr: 'تعيين بداية النطاق', titleEn: 'Set In Point', categoryAr: 'تحرير', keywords: 'دخول بداية نطاق in point', defaultBinding: plain('KeyI') },
  { id: 'edit.setOut', titleAr: 'تعيين نهاية النطاق', titleEn: 'Set Out Point', categoryAr: 'تحرير', keywords: 'خروج نهاية نطاق out point', defaultBinding: plain('KeyO') },
  { id: 'edit.clearInOut', titleAr: 'مسح نطاق الدخول/الخروج', titleEn: 'Clear In/Out', categoryAr: 'تحرير', keywords: 'مسح نطاق clear range', defaultBinding: { code: 'KeyI', mod: false, shift: false, alt: true } },
  { id: 'edit.snapToggle', titleAr: 'تبديل المغناطيس', titleEn: 'Toggle Snapping', categoryAr: 'تحرير', keywords: 'مغناطيس محاذاة snap magnet', defaultBinding: null },
  { id: 'edit.nudgeLeft', titleAr: 'نقل المحدد إطاراً للخلف', titleEn: 'Nudge Selection Back', categoryAr: 'تحرير', keywords: 'نقل جماعي تحريك nudge move selection', defaultBinding: alt('ArrowLeft') },
  { id: 'edit.nudgeRight', titleAr: 'نقل المحدد إطاراً للأمام', titleEn: 'Nudge Selection Forward', categoryAr: 'تحرير', keywords: 'نقل جماعي تحريك nudge move selection', defaultBinding: alt('ArrowRight') },
  { id: 'edit.nudgeLayerUp', titleAr: 'نقل المحدد طبقة لأعلى', titleEn: 'Move Selection Layer Up', categoryAr: 'تحرير', keywords: 'نقل طبقة مسار جماعي layer up move selection', defaultBinding: alt('ArrowUp') },
  { id: 'edit.nudgeLayerDown', titleAr: 'نقل المحدد طبقة لأسفل', titleEn: 'Move Selection Layer Down', categoryAr: 'تحرير', keywords: 'نقل طبقة مسار جماعي layer down move selection', defaultBinding: alt('ArrowDown') },
  // Playback
  { id: 'playback.toggle', titleAr: 'تشغيل / إيقاف', titleEn: 'Play / Pause', categoryAr: 'تشغيل', keywords: 'تشغيل ايقاف معاينة play pause', defaultBinding: plain('Space') },
  { id: 'playback.goStart', titleAr: 'الذهاب إلى البداية', titleEn: 'Go to Start', categoryAr: 'تشغيل', keywords: 'بداية اول start home', defaultBinding: plain('Home') },
  { id: 'playback.goEnd', titleAr: 'الذهاب إلى النهاية', titleEn: 'Go to End', categoryAr: 'تشغيل', keywords: 'نهاية اخر end', defaultBinding: plain('End') },
  { id: 'playback.prevFrame', titleAr: 'إطار سابق', titleEn: 'Previous Frame', categoryAr: 'تشغيل', keywords: 'اطار سابق خطوة previous frame', defaultBinding: plain('ArrowLeft') },
  { id: 'playback.nextFrame', titleAr: 'إطار تالٍ', titleEn: 'Next Frame', categoryAr: 'تشغيل', keywords: 'اطار تالي خطوة next frame', defaultBinding: plain('ArrowRight') },
  { id: 'playback.prev10', titleAr: 'عشرة إطارات للخلف', titleEn: 'Back 10 Frames', categoryAr: 'تشغيل', keywords: 'عشرة اطارات خلف back', defaultBinding: plain('ArrowLeft', true) },
  { id: 'playback.next10', titleAr: 'عشرة إطارات للأمام', titleEn: 'Forward 10 Frames', categoryAr: 'تشغيل', keywords: 'عشرة اطارات امام forward', defaultBinding: plain('ArrowRight', true) },
  { id: 'playback.loopToggle', titleAr: 'تبديل التكرار', titleEn: 'Toggle Loop', categoryAr: 'تشغيل', keywords: 'تكرار حلقة loop repeat', defaultBinding: plain('KeyL') },
  { id: 'playback.safeAreaToggle', titleAr: 'تبديل المنطقة الآمنة', titleEn: 'Toggle Safe Area', categoryAr: 'تشغيل', keywords: 'منطقة امنة ادلة safe area guides', defaultBinding: null },
  { id: 'playback.guidesToggle', titleAr: 'تبديل أدلة الشبكة', titleEn: 'Toggle Grid Guides', categoryAr: 'تشغيل', keywords: 'ادلة شبكة اثلاث مركز تكوين guides grid thirds center', defaultBinding: plain('KeyG') },
  { id: 'playback.snapshot', titleAr: 'لقطة إطار PNG', titleEn: 'Snapshot PNG', categoryAr: 'تشغيل', keywords: 'لقطة صورة اطار snapshot png', defaultBinding: null },
  // Timeline view & tools
  { id: 'view.zoomIn', titleAr: 'تكبير التايملاين', titleEn: 'Zoom In Timeline', categoryAr: 'عرض', keywords: 'تكبير زوم zoom in', defaultBinding: plain('Equal') },
  { id: 'view.zoomOut', titleAr: 'تصغير التايملاين', titleEn: 'Zoom Out Timeline', categoryAr: 'عرض', keywords: 'تصغير زوم zoom out', defaultBinding: plain('Minus') },
  { id: 'view.zoomFit', titleAr: 'ملاءمة التسلسل للعرض', titleEn: 'Zoom to Fit', categoryAr: 'عرض', keywords: 'ملاءمة احتواء fit zoom', defaultBinding: plain('KeyF') },
  { id: 'tool.select', titleAr: 'أداة التحديد', titleEn: 'Select Tool', categoryAr: 'أدوات', keywords: 'تحديد نقل select move', defaultBinding: plain('KeyV') },
  { id: 'tool.trim', titleAr: 'أداة القص', titleEn: 'Trim Tool', categoryAr: 'أدوات', keywords: 'قص trim', defaultBinding: plain('KeyT') },
  { id: 'tool.ripple', titleAr: 'أداة القص المموّج', titleEn: 'Ripple Tool', categoryAr: 'أدوات', keywords: 'قص متموج ripple', defaultBinding: null },
  { id: 'tool.roll', titleAr: 'أداة القص المتدحرج', titleEn: 'Roll Tool', categoryAr: 'أدوات', keywords: 'قص متدحرج roll', defaultBinding: null },
  { id: 'tool.slip', titleAr: 'أداة الانزلاق', titleEn: 'Slip Tool', categoryAr: 'أدوات', keywords: 'انزلاق مصدر slip', defaultBinding: null },
  { id: 'tool.slide', titleAr: 'أداة التحريك', titleEn: 'Slide Tool', categoryAr: 'أدوات', keywords: 'تحريك جيران slide', defaultBinding: null },
  { id: 'tool.blade', titleAr: 'أداة الشفرة', titleEn: 'Blade Tool', categoryAr: 'أدوات', keywords: 'شفرة تقسيم blade', defaultBinding: plain('KeyB') },
  // Tracks & clips
  { id: 'track.addVideo', titleAr: 'إضافة مسار فيديو', titleEn: 'Add Video Track', categoryAr: 'مسارات', keywords: 'مسار فيديو track video', defaultBinding: null },
  { id: 'track.addAudio', titleAr: 'إضافة مسار صوت', titleEn: 'Add Audio Track', categoryAr: 'مسارات', keywords: 'مسار صوت track audio', defaultBinding: null },
  { id: 'track.addAdjustment', titleAr: 'إضافة مسار تعديل', titleEn: 'Add Adjustment Track', categoryAr: 'مسارات', keywords: 'مسار تعديل adjustment track', defaultBinding: null },
  { id: 'track.addCaption', titleAr: 'إضافة مسار ترجمة', titleEn: 'Add Caption Track', categoryAr: 'مسارات', keywords: 'مسار ترجمة كابشن caption track', defaultBinding: null },
  { id: 'clip.addAdjustment', titleAr: 'طبقة تعديل عند المؤشر', titleEn: 'Adjustment Layer at Playhead', categoryAr: 'مسارات', keywords: 'طبقة تعديل adjustment layer', defaultBinding: null },
  { id: 'clip.addCaption', titleAr: 'كابشن عند المؤشر', titleEn: 'Caption at Playhead', categoryAr: 'مسارات', keywords: 'كابشن ترجمة caption cue', defaultBinding: null },
  // Phase-6 expansion: clip enable/mask/fades/freeze + chapter export.
  { id: 'clip.toggleEnabled', titleAr: 'تفعيل/تعطيل المقطع', titleEn: 'Enable/Disable Clip', categoryAr: 'مقاطع', keywords: 'تفعيل تعطيل اخفاء مقطع enable disable clip bypass', defaultBinding: plain('KeyE', true) },
  { id: 'clip.toggleFrozen', titleAr: 'تجميد/إلغاء تجميد الإطار', titleEn: 'Freeze/Unfreeze Frame', categoryAr: 'مقاطع', keywords: 'تجميد اطار ثابت freeze frame still hold', defaultBinding: plain('KeyF', true) },
  { id: 'clip.maskRect', titleAr: 'قناع مستطيل', titleEn: 'Rectangular Mask', categoryAr: 'مقاطع', keywords: 'قناع مستطيل قص mask rectangle crop', defaultBinding: alt('KeyM') },
  { id: 'clip.maskEllipse', titleAr: 'قناع دائري', titleEn: 'Elliptical Mask', categoryAr: 'مقاطع', keywords: 'قناع دائري بيضاوي mask ellipse circle', defaultBinding: null },
  { id: 'clip.maskRemove', titleAr: 'إزالة القناع', titleEn: 'Remove Mask', categoryAr: 'مقاطع', keywords: 'ازالة حذف قناع remove mask clear', defaultBinding: null },
  { id: 'clip.fadeInQuick', titleAr: 'تلاشي دخول سريع', titleEn: 'Quick Fade In', categoryAr: 'مقاطع', keywords: 'تلاشي دخول ظهور تدريجي fade in dissolve', defaultBinding: alt('KeyI', true) },
  { id: 'clip.fadeOutQuick', titleAr: 'تلاشي خروج سريع', titleEn: 'Quick Fade Out', categoryAr: 'مقاطع', keywords: 'تلاشي خروج اختفاء تدريجي fade out dissolve', defaultBinding: alt('KeyO', true) },
  { id: 'markers.exportChapters', titleAr: 'تصدير الفصول', titleEn: 'Export Chapters', categoryAr: 'تحرير', keywords: 'فصول تصدير يوتيوب نسخ chapters export youtube timestamps', defaultBinding: alt('KeyC') },
  // Workspaces & panels
  { id: 'workspace.editing', titleAr: 'مساحة المونتاج', titleEn: 'Editing Workspace', categoryAr: 'مساحات', keywords: 'مساحة مونتاج workspace editing', defaultBinding: mod('Digit1') },
  { id: 'workspace.color', titleAr: 'مساحة اللون', titleEn: 'Color Workspace', categoryAr: 'مساحات', keywords: 'مساحة لون تدرج workspace color grade', defaultBinding: mod('Digit2') },
  { id: 'workspace.audio', titleAr: 'مساحة الصوت', titleEn: 'Audio Workspace', categoryAr: 'مساحات', keywords: 'مساحة صوت خلاط workspace audio mixer', defaultBinding: mod('Digit3') },
  { id: 'workspace.motion', titleAr: 'مساحة الحركة', titleEn: 'Motion Workspace', categoryAr: 'مساحات', keywords: 'مساحة حركة كي فريم تتبع workspace motion keyframe', defaultBinding: mod('Digit4') },
  { id: 'workspace.captions', titleAr: 'مساحة الكابشن', titleEn: 'Captions Workspace', categoryAr: 'مساحات', keywords: 'مساحة كابشن ترجمة workspace captions subtitles', defaultBinding: mod('Digit5') },
  { id: 'workspace.reset', titleAr: 'إعادة ضبط المساحة الافتراضية', titleEn: 'Reset Workspace Layout', categoryAr: 'مساحات', keywords: 'اعادة ضبط تخطيط افتراضي reset layout', defaultBinding: null },
  { id: 'panel.toggleLibrary', titleAr: 'إظهار/إخفاء المكتبة', titleEn: 'Toggle Library Panel', categoryAr: 'لوحات', keywords: 'مكتبة وسائط library panel', defaultBinding: null },
  { id: 'panel.toggleInspector', titleAr: 'إظهار/إخفاء الخصائص', titleEn: 'Toggle Properties Panel', categoryAr: 'لوحات', keywords: 'مفتش خصائص inspector panel', defaultBinding: null },
  { id: 'panel.toggleTimeline', titleAr: 'إظهار/إخفاء التايملاين', titleEn: 'Toggle Timeline Panel', categoryAr: 'لوحات', keywords: 'تايملاين خط زمني timeline panel', defaultBinding: null },
  { id: 'panel.toggleColor', titleAr: 'إظهار/إخفاء لوحة اللون', titleEn: 'Toggle Color Panel', categoryAr: 'لوحات', keywords: 'لوحة لون color panel', defaultBinding: null },
  { id: 'panel.toggleAudio', titleAr: 'إظهار/إخفاء خلاط الصوت', titleEn: 'Toggle Audio Mixer', categoryAr: 'لوحات', keywords: 'خلاط صوت audio mixer panel', defaultBinding: null },
  { id: 'panel.toggleMotion', titleAr: 'إظهار/إخفاء لوحة الحركة', titleEn: 'Toggle Motion Panel', categoryAr: 'لوحات', keywords: 'لوحة حركة motion panel', defaultBinding: null },
  { id: 'panel.toggleCaptions', titleAr: 'إظهار/إخفاء لوحة الكابشن', titleEn: 'Toggle Captions Panel', categoryAr: 'لوحات', keywords: 'لوحة كابشن captions panel', defaultBinding: null },
  // App
  { id: 'app.commandPalette', titleAr: 'لوحة الأوامر', titleEn: 'Command Palette', categoryAr: 'تطبيق', keywords: 'اوامر بحث palette commands search', defaultBinding: mod('KeyK') },
  { id: 'app.settings', titleAr: 'الإعدادات', titleEn: 'Settings', categoryAr: 'تطبيق', keywords: 'اعدادات تفضيلات settings preferences', defaultBinding: mod('Comma') },
  { id: 'app.aboutDeveloper', titleAr: 'عن المطوّر', titleEn: 'About the Developer', categoryAr: 'تطبيق', keywords: 'مطور عن aseel yous تواصل about developer', defaultBinding: null },
  { id: 'app.shortcuts', titleAr: 'تحرير الاختصارات', titleEn: 'Edit Shortcuts', categoryAr: 'تطبيق', keywords: 'اختصارات مفاتيح shortcuts keybindings', defaultBinding: null },
  { id: 'edit.copy', titleAr: 'نسخ المقاطع المحددة', titleEn: 'Copy Clips', categoryAr: 'تحرير', keywords: 'نسخ حافظة copy clipboard', defaultBinding: mod('KeyC') },
  { id: 'edit.paste', titleAr: 'لصق عند المؤشر', titleEn: 'Paste at Playhead', categoryAr: 'تحرير', keywords: 'لصق حافظة paste clipboard', defaultBinding: mod('KeyV') },
  { id: 'edit.selectAll', titleAr: 'تحديد كل المقاطع', titleEn: 'Select All Clips', categoryAr: 'تحرير', keywords: 'تحديد الكل select all', defaultBinding: mod('KeyA') },
  { id: 'edit.closeGaps', titleAr: 'إغلاق فجوات المسارات', titleEn: 'Close Track Gaps', categoryAr: 'تحرير', keywords: 'فجوات مغناطيسي gaps magnetic close', defaultBinding: null },
  { id: 'clip.compound', titleAr: 'إنشاء مقطع مركّب', titleEn: 'Make Compound Clip', categoryAr: 'مقاطع', keywords: 'مركب متداخل compound nested', defaultBinding: null },
  { id: 'clip.openCompound', titleAr: 'فتح المقطع المركّب', titleEn: 'Open Compound Clip', categoryAr: 'مقاطع', keywords: 'فتح مركب متداخل compound nested open', defaultBinding: null },
  { id: 'clip.crossfade', titleAr: 'تلاشٍ متقاطع مع السابق', titleEn: 'Crossfade with Previous', categoryAr: 'مقاطع', keywords: 'تلاشي متقاطع crossfade dissolve', defaultBinding: null },
  { id: 'library.elements', titleAr: 'مكتبة العناصر والمؤثرات', titleEn: 'Elements Library', categoryAr: 'مكتبات', keywords: 'موشن عناصر مؤثرات خلفيات ايموجي motion vfx elements', defaultBinding: null },
  { id: 'library.layouts', titleAr: 'تخطيطات ومونتاج تلقائي', titleEn: 'Layouts and Auto Montage', categoryAr: 'مكتبات', keywords: 'تقسيم شاشة فسيفساء مونتاج تلقائي عرض صور split mosaic montage slideshow', defaultBinding: null },
  { id: 'library.animations', titleAr: 'حركات النص والعناصر', titleEn: 'Text Animations', categoryAr: 'مكتبات', keywords: 'حركات نص دخول animation text', defaultBinding: null },
  { id: 'library.transitions', titleAr: 'مكتبة الانتقالات', titleEn: 'Transitions Library', categoryAr: 'مكتبات', keywords: 'انتقالات transition dissolve wipe', defaultBinding: null },
  { id: 'library.openverse', titleAr: 'صور مجانية Openverse', titleEn: 'Free Images Openverse', categoryAr: 'مكتبات', keywords: 'صور مجانية ترخيص openverse free images', defaultBinding: null },
  { id: 'library.importFont', titleAr: 'استيراد خط محلي', titleEn: 'Import Local Font', categoryAr: 'مكتبات', keywords: 'خط استيراد font import', defaultBinding: null },
  { id: 'app.clearProxyCache', titleAr: 'مسح النسخ الخفيفة المخزنة (بروكسي)', titleEn: 'Clear Proxy Cache', categoryAr: 'تطبيق', keywords: 'مسح كاش بروكسي وكيل cache proxy clear', defaultBinding: null },
];

export const COMMAND_IDS: ReadonlySet<string> =
  new Set(COMMAND_DEFINITIONS.map((d) => d.id));

export const DEFAULT_BINDINGS: ReadonlyMap<string, KeyBinding | null> =
  new Map(COMMAND_DEFINITIONS.map((d) => [d.id, d.defaultBinding]));

export function commandDefinition(id: string): CommandDefinition | undefined {
  return COMMAND_DEFINITIONS.find((d) => d.id === id);
}

// ------------------------------------------------------------- registry
export type CommandHandler = () => void;

export class CommandRegistry {
  private readonly handlers = new Map<string, CommandHandler>();

  constructor(private readonly definitions: readonly CommandDefinition[]) {
    const seen = new Set<string>();
    for (const def of definitions) {
      if (seen.has(def.id)) throw new Error(`أمر مكرر في السجل: ${def.id}`);
      seen.add(def.id);
    }
  }

  register(id: string, handler: CommandHandler): void {
    if (!this.definitions.some((d) => d.id === id)) {
      throw new Error(`تسجيل معالج لأمر غير معرّف: ${id}`);
    }
    if (this.handlers.has(id)) throw new Error(`معالج مكرر للأمر: ${id}`);
    this.handlers.set(id, handler);
  }

  /** Definitions without a real handler — must be empty in the shipped UI. */
  missingHandlers(): string[] {
    return this.definitions.filter((d) => !this.handlers.has(d.id)).map((d) => d.id);
  }

  has(id: string): boolean {
    return this.handlers.has(id);
  }

  execute(id: string): boolean {
    const handler = this.handlers.get(id);
    if (!handler) return false;
    handler();
    return true;
  }

  list(): readonly CommandDefinition[] {
    return this.definitions;
  }
}

// ------------------------------------------------------------- fuzzy search
/**
 * Normalize for search: strip Arabic diacritics/tatweel, fold إأآ→ا, ة→ه,
 * ى→ي, ؤ→و, ئ→ي, lowercase Latin, collapse whitespace.
 */
export function normalizeSearchText(text: string): string {
  return text
    .replace(/[\u064b-\u0652\u0670\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Subsequence fuzzy score; -1 when the query is not a subsequence.
 * Exact substring and word-start matches score highest, gaps are penalized.
 */
export function fuzzyScore(query: string, text: string): number {
  const q = normalizeSearchText(query);
  const t = normalizeSearchText(text);
  if (q.length === 0) return 0;
  if (t.length === 0) return -1;
  const substringAt = t.indexOf(q);
  if (substringAt >= 0) {
    return 1000 - substringAt * 2 - Math.min(5, t.length - q.length);
  }
  let score = 0;
  let ti = 0;
  let prevMatch = -2;
  for (const ch of q) {
    if (ch === ' ') continue;
    let found = -1;
    for (let i = ti; i < t.length; i++) {
      if (t[i] === ch) { found = i; break; }
    }
    if (found < 0) return -1;
    score += 10;
    if (found === prevMatch + 1) score += 8; // consecutive run
    if (found === 0 || t[found - 1] === ' ') score += 6; // word start
    score -= Math.min(6, found - ti); // gap penalty
    prevMatch = found;
    ti = found + 1;
  }
  return score;
}

export interface CommandSearchHit {
  definition: CommandDefinition;
  score: number;
}

export function searchCommands(
  definitions: readonly CommandDefinition[], query: string, limit = 30,
): CommandSearchHit[] {
  const q = query.trim();
  if (q.length === 0) {
    return definitions.slice(0, limit).map((definition) => ({ definition, score: 0 }));
  }
  const hits: CommandSearchHit[] = [];
  for (const definition of definitions) {
    const haystacks = [
      definition.titleAr, definition.titleEn,
      `${definition.categoryAr} ${definition.keywords}`, definition.id,
    ];
    let best = -1;
    for (const h of haystacks) best = Math.max(best, fuzzyScore(q, h));
    if (best >= 0) hits.push({ definition, score: best });
  }
  // Equal scores keep registry order (e.g. «حفظ» before «حفظ باسم»).
  hits.sort((a, b) => b.score - a.score
    || definitions.indexOf(a.definition) - definitions.indexOf(b.definition));
  return hits.slice(0, limit);
}

// ------------------------------------------------------------- shortcuts
export interface KeyEventLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

export function bindingFromEvent(ev: KeyEventLike): KeyBinding {
  return {
    code: ev.code,
    mod: ev.ctrlKey || ev.metaKey,
    shift: ev.shiftKey,
    alt: ev.altKey,
  };
}

export function bindingsEqual(a: KeyBinding | null, b: KeyBinding | null): boolean {
  if (a === null || b === null) return a === b;
  return a.code === b.code && a.mod === b.mod && a.shift === b.shift && a.alt === b.alt;
}

export function bindingMatchesEvent(binding: KeyBinding, ev: KeyEventLike): boolean {
  return bindingsEqual(binding, bindingFromEvent(ev));
}

export function effectiveBinding(
  definition: CommandDefinition,
  overrides: Readonly<Record<string, KeyBinding | null>>,
): KeyBinding | null {
  return definition.id in overrides
    ? overrides[definition.id]!
    : definition.defaultBinding;
}

/** Which command (if any) a key event triggers under the given overrides. */
export function resolveCommandId(
  definitions: readonly CommandDefinition[],
  overrides: Readonly<Record<string, KeyBinding | null>>,
  ev: KeyEventLike,
): string | null {
  for (const def of definitions) {
    const binding = effectiveBinding(def, overrides);
    if (binding && bindingMatchesEvent(binding, ev)) return def.id;
  }
  return null;
}

export class ShortcutConflictError extends PreferencesError {
  constructor(public readonly conflictingId: string, message: string) {
    super(message);
  }
}

/**
 * Assign (or clear, with null) a shortcut. Returns a new overrides record;
 * throws ShortcutConflictError when another command already uses the combo,
 * and PreferencesError for reserved/invalid bindings. Assigning the default
 * binding removes the override.
 */
export function assignShortcut(
  definitions: readonly CommandDefinition[],
  overrides: Readonly<Record<string, KeyBinding | null>>,
  commandId: string,
  binding: KeyBinding | null,
): Record<string, KeyBinding | null> {
  const def = definitions.find((d) => d.id === commandId);
  if (!def) throw new PreferencesError(`أمر مجهول: ${commandId}`);
  const next: Record<string, KeyBinding | null> = { ...overrides };
  if (binding === null) {
    if (def.defaultBinding === null) delete next[commandId];
    else next[commandId] = null;
    return next;
  }
  const valid = validateKeyBinding(binding, `shortcuts.${commandId}`);
  if (isReservedBinding(valid)) {
    throw new PreferencesError('اختصار محجوز لا يمكن تعيينه');
  }
  for (const other of definitions) {
    if (other.id === commandId) continue;
    if (bindingsEqual(effectiveBinding(other, overrides), valid)) {
      throw new ShortcutConflictError(
        other.id,
        `هذا الاختصار مستخدم في «${other.titleAr}» — ألغه هناك أولاً أو اختر غيره`,
      );
    }
  }
  if (bindingsEqual(def.defaultBinding, valid)) delete next[commandId];
  else next[commandId] = valid;
  return next;
}

/** All effective-binding conflicts (empty when the map is consistent). */
export function findShortcutConflicts(
  definitions: readonly CommandDefinition[],
  overrides: Readonly<Record<string, KeyBinding | null>>,
): { a: string; b: string; binding: KeyBinding }[] {
  const seen = new Map<string, string>();
  const conflicts: { a: string; b: string; binding: KeyBinding }[] = [];
  for (const def of definitions) {
    const binding = effectiveBinding(def, overrides);
    if (!binding) continue;
    const key = `${binding.mod ? 'M' : ''}${binding.shift ? 'S' : ''}`
      + `${binding.alt ? 'A' : ''}:${binding.code}`;
    const other = seen.get(key);
    if (other) conflicts.push({ a: other, b: def.id, binding });
    else seen.set(key, def.id);
  }
  return conflicts;
}

const CODE_LABELS: Record<string, string> = {
  Space: 'Space', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  Equal: '+', Minus: '-', Comma: ',', Period: '.', Slash: '/', Semicolon: ';',
  Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`',
};

export function formatBinding(binding: KeyBinding | null): string {
  if (!binding) return '—';
  const parts: string[] = [];
  if (binding.mod) parts.push('Ctrl/Cmd');
  if (binding.alt) parts.push('Alt');
  if (binding.shift) parts.push('Shift');
  const code = binding.code;
  const label = CODE_LABELS[code]
    ?? (code.startsWith('Key') ? code.slice(3)
      : code.startsWith('Digit') ? code.slice(5) : code);
  parts.push(label);
  return parts.join('+');
}

// ------------------------------------------------------ clip mask helper
// Phase-6 expansion helpers (pure, unit-tested). The clip fields themselves
// (enabled/mask/fadeInFrames/fadeOutFrames/frozen, Marker.chapter, mask
// keyframe props) belong to the core model/schema v6; these helpers only
// shape the values the UI writes through updateClipProps.

const clampRange = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;

/**
 * Keep mask geometry inside the core's validated bounds (x/y -1..2,
 * w/h 0.01..2, feather 0..0.5; fractions of the layer rect) so slider
 * edits are never rejected by schema validation.
 */
export function clampClipMask(mask: ClipMask): ClipMask {
  return {
    type: mask.type === 'ellipse' ? 'ellipse' : 'rect',
    x: clampRange(mask.x, -1, 2),
    y: clampRange(mask.y, -1, 2),
    w: clampRange(mask.w, 0.01, 2),
    h: clampRange(mask.h, 0.01, 2),
    feather: clampRange(mask.feather, 0, 0.5),
    invert: Boolean(mask.invert),
  };
}
