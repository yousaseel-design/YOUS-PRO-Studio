// YOUS-PRO Studio 5.4/5.5 (Path C) — bilingual UI dictionary.
// 5.5 adds the shared premium vocabulary (start/workspace/preview for
// Lane A, library/inspector for Lane B, timeline/color/audio/palette/
// onboarding/motion for Lane C) plus the UI-motion preference helpers.
//
// Pure module: no DOM, no imports. Every visible string added or surfaced
// by the 5.4 UI work lives here in Arabic + English, so translation
// coverage is enumerable and testable. Existing 5.3 strings that the 5.4
// work re-surfaces (toolbar, transport, panels) are included too; core
// command titles already live in core/commands.ts (titleAr/titleEn) and
// are intentionally not duplicated here.
//
// RTL rule (documented, tested in tests/ui54-c.test.ts): the document
// direction follows the locale (ar → rtl, en → ltr), but the timeline
// itself — ruler, clips, playhead, preview order — always stays LTR
// (time flows left → right). See timelineDirection54() in ui54-timeline.ts.

export type Ui54Locale = 'ar' | 'en';

export const UI54_LOCALES: readonly Ui54Locale[] = ['ar', 'en'];

/** localStorage key for the chosen UI language (not part of Preferences). */
export const UI54_LOCALE_KEY = 'youspro.locale.v54';

/** localStorage key recording that the first-run tour was shown. */
export const UI54_ONBOARDING_KEY = 'youspro.onboarding54.seen';

export interface Ui54Entry {
  ar: string;
  en: string;
}

export type Ui54Dict = Record<string, Ui54Entry>;

/**
 * Full 5.4 string table. Keys are stable ids; values must never be empty
 * in either language (enforced by tests/ui54-c.test.ts).
 */
export const UI54_STRINGS: Ui54Dict = {
  // ---- app / top bar ----
  'app.title': { ar: 'YOUS-PRO Studio', en: 'YOUS-PRO Studio' },
  'app.newProject': { ar: 'مشروع جديد', en: 'New Project' },
  'app.openProject': { ar: 'فتح مشروع', en: 'Open Project' },
  'app.saveProject': { ar: 'حفظ المشروع', en: 'Save Project' },
  'app.saveAs': { ar: 'حفظ باسم', en: 'Save As' },
  'app.importMedia': { ar: 'استيراد وسائط', en: 'Import Media' },
  'app.undo': { ar: 'تراجع', en: 'Undo' },
  'app.redo': { ar: 'إعادة', en: 'Redo' },
  'app.nothingToUndo': { ar: 'لا شيء للتراجع عنه', en: 'Nothing to undo' },
  'app.nothingToRedo': { ar: 'لا شيء لإعادته', en: 'Nothing to redo' },
  'app.commands': { ar: 'الأوامر', en: 'Commands' },
  'app.settings': { ar: 'الإعدادات', en: 'Settings' },
  'app.language': { ar: 'اللغة', en: 'Language' },
  'app.languageSwitch': { ar: 'تبديل اللغة / Switch language', en: 'Switch language / تبديل اللغة' },
  'app.languageSwitchedAr': { ar: 'الواجهة الآن بالعربية', en: 'Interface is now in Arabic' },
  'app.languageSwitchedEn': { ar: 'Interface is now in English', en: 'Interface is now in English' },
  'app.ready': { ar: 'جاهز', en: 'Ready' },

  // ---- panels ----
  'panel.library': { ar: 'المكتبة', en: 'Library' },
  'panel.preview': { ar: 'معاينة البرنامج', en: 'Program Preview' },
  'panel.inspector': { ar: 'الخصائص', en: 'Properties' },
  'panel.timeline': { ar: 'التايملاين', en: 'Timeline' },
  'panel.color': { ar: 'اللون', en: 'Color' },
  'panel.audio': { ar: 'الصوت', en: 'Audio' },
  'panel.motion': { ar: 'الحركة', en: 'Motion' },
  'panel.captions': { ar: 'الكابشن', en: 'Captions' },
  'panel.export': { ar: 'تصدير', en: 'Export' },
  'panel.tracks': { ar: 'المسارات', en: 'Tracks' },

  // ---- timeline toolbar / zoom ----
  'timeline.zoomIn': { ar: 'تكبير التايملاين', en: 'Zoom In Timeline' },
  'timeline.zoomOut': { ar: 'تصغير التايملاين', en: 'Zoom Out Timeline' },
  'timeline.zoomFit': { ar: 'ملاءمة التسلسل للعرض', en: 'Zoom to Fit' },
  'timeline.zoomLevel': { ar: 'مستوى التكبير', en: 'Zoom Level' },
  'timeline.snap': { ar: 'مغناطيس', en: 'Snap' },
  'timeline.split': { ar: 'تقسيم', en: 'Split' },
  'timeline.duplicate': { ar: 'تكرار', en: 'Duplicate' },
  'timeline.delete': { ar: 'حذف', en: 'Delete' },
  'timeline.track': { ar: 'مسار', en: 'Track' },
  'timeline.playheadTime': { ar: 'زمن المؤشر', en: 'Playhead Time' },

  // ---- transport ----
  'transport.play': { ar: 'تشغيل', en: 'Play' },
  'transport.pause': { ar: 'إيقاف', en: 'Pause' },
  'transport.goStart': { ar: 'الذهاب إلى البداية', en: 'Go to Start' },
  'transport.goEnd': { ar: 'الذهاب إلى النهاية', en: 'Go to End' },
  'transport.prevFrame': { ar: 'إطار سابق', en: 'Previous Frame' },
  'transport.nextFrame': { ar: 'إطار تالٍ', en: 'Next Frame' },
  'transport.loop': { ar: 'تكرار', en: 'Loop' },
  'transport.nothingToPlay': {
    ar: 'لا شيء للتشغيل — أضف مقاطع إلى التايملاين أولاً',
    en: 'Nothing to play — add clips to the timeline first',
  },

  // ---- clip context menu ----
  'menu.clipTitle': { ar: 'إجراءات المقطع', en: 'Clip Actions' },
  'menu.cut': { ar: 'قص عند المؤشر', en: 'Split at Playhead' },
  'menu.copy': { ar: 'نسخ', en: 'Copy' },
  'menu.paste': { ar: 'لصق عند المؤشر', en: 'Paste at Playhead' },
  'menu.duplicate': { ar: 'تكرار', en: 'Duplicate' },
  'menu.delete': { ar: 'حذف', en: 'Delete' },
  'menu.rippleDelete': { ar: 'حذف مموّج', en: 'Ripple Delete' },
  'menu.toggleEnabled': { ar: 'تفعيل / تعطيل المقطع', en: 'Enable / Disable Clip' },
  'menu.toggleFrozen': { ar: 'تجميد / إلغاء تجميد الإطار', en: 'Freeze / Unfreeze Frame' },
  'menu.fadeIn': { ar: 'تلاشي دخول سريع', en: 'Quick Fade In' },
  'menu.fadeOut': { ar: 'تلاشي خروج سريع', en: 'Quick Fade Out' },
  'menu.compound': { ar: 'تجميع في مقطع مركّب', en: 'Make Compound Clip' },
  'menu.marker': { ar: 'علامة عند المؤشر', en: 'Add Marker at Playhead' },
  'menu.setIn': { ar: 'تعيين بداية النطاق', en: 'Set In Point' },
  'menu.setOut': { ar: 'تعيين نهاية النطاق', en: 'Set Out Point' },
  'menu.close': { ar: 'إغلاق القائمة', en: 'Close Menu' },

  // ---- command palette (5.4) ----
  'palette.title': { ar: 'لوحة الأوامر', en: 'Command Palette' },
  'palette.placeholder': {
    ar: 'ابحث عن أمر بالعربية أو الإنجليزية…',
    en: 'Search commands in Arabic or English…',
  },
  'palette.hint': {
    ar: '↑↓ للتنقل · Enter للتنفيذ · Escape للإغلاق',
    en: '↑↓ to navigate · Enter to run · Esc to close',
  },
  'palette.noResults': {
    ar: 'لا أوامر مطابقة لبحثك — جرّب كلمة أخرى بالعربية أو الإنجليزية.',
    en: 'No matching commands — try another word in Arabic or English.',
  },
  'palette.results': { ar: 'الأوامر المطابقة', en: 'Matching Commands' },

  // ---- shortcuts dialog ----
  'shortcuts.title': { ar: 'اختصارات لوحة المفاتيح', en: 'Keyboard Shortcuts' },
  'shortcuts.subtitle': {
    ar: 'الاختصارات الحقيقية من سجل الأوامر — تُعاد تعيينها من الإعدادات.',
    en: 'Real shortcuts from the command registry — remap them in Settings.',
  },
  'shortcuts.noBinding': { ar: 'بلا اختصار', en: 'No shortcut' },
  'shortcuts.close': { ar: 'إغلاق', en: 'Close' },
  'shortcuts.openButton': { ar: 'الاختصارات', en: 'Shortcuts' },

  // ---- empty states ----
  'empty.timeline.title': { ar: 'التايملاين فارغ', en: 'Timeline is Empty' },
  'empty.timeline.body': {
    ar: 'اسحب وسائط من المكتبة إلى هنا، أو استورد ملفات لتبدأ المونتاج.',
    en: 'Drag media from the library here, or import files to start editing.',
  },
  'empty.timeline.import': { ar: 'استيراد وسائط', en: 'Import Media' },
  'empty.timeline.addTrack': { ar: 'إضافة مسار فيديو', en: 'Add Video Track' },
  'empty.library.title': { ar: 'لا وسائط بعد', en: 'No Media Yet' },
  'empty.library.body': {
    ar: 'استورد فيديو أو صوتاً أو صورة لتظهر هنا.',
    en: 'Import video, audio or an image and it will appear here.',
  },
  'empty.inspector.title': { ar: 'لا شيء محدد', en: 'Nothing Selected' },
  'empty.inspector.body': {
    ar: 'انقر مقطعاً في التايملاين لعرض خصائصه هنا وتعديلها.',
    en: 'Click a clip in the timeline to see and edit its properties here.',
  },
  'empty.preview.title': { ar: 'لا إطار للمعاينة', en: 'Nothing to Preview' },
  'empty.preview.body': {
    ar: 'أضف مقاطع إلى التايملاين ثم حرّك المؤشر لرؤية الإطار.',
    en: 'Add clips to the timeline, then move the playhead to see the frame.',
  },
  'empty.export.title': { ar: 'لا مهام تصدير بعد', en: 'No Export Jobs Yet' },
  'empty.export.body': {
    ar: 'اختر الصيغة والجودة ثم أضف مهمة تصدير إلى الطابور.',
    en: 'Pick a format and quality, then queue an export job.',
  },

  // ---- onboarding (first-run tour) ----
  'onboarding.title': { ar: 'جولة سريعة في YOUS-PRO Studio', en: 'Quick Tour of YOUS-PRO Studio' },
  'onboarding.next': { ar: 'التالي', en: 'Next' },
  'onboarding.back': { ar: 'رجوع', en: 'Back' },
  'onboarding.skip': { ar: 'تخطَّ الجولة', en: 'Skip Tour' },
  'onboarding.done': { ar: 'ابدأ المونتاج', en: 'Start Editing' },
  'onboarding.reopen': { ar: 'جولة تعريفية', en: 'Take the Tour' },
  'onboarding.step1.title': { ar: 'مرحباً بك في الاستوديو', en: 'Welcome to the Studio' },
  'onboarding.step1.body': {
    ar: 'هذه جولة من 8 خطوات قصيرة. تظهر مرة واحدة فقط، ويمكنك إعادة فتحها من زر «جولة تعريفية» في شريط التايملاين.',
    en: 'This is a short 8-step tour. It appears only once; reopen it anytime from the “Take the Tour” button in the timeline toolbar.',
  },
  'onboarding.step2.title': { ar: 'التايملاين', en: 'The Timeline' },
  'onboarding.step2.body': {
    ar: 'المقاطع ملوّنة حسب نوعها: فيديو أزرق، صوت أخضر، نص وردي. اسحب المقاطع لنقلها، واسحب الحواف للقص، وانقر بزر الفأرة الأيمن لقائمة الإجراءات.',
    en: 'Clips are coloured by type: blue video, green audio, pink text. Drag clips to move them, drag edges to trim, right-click for the actions menu.',
  },
  'onboarding.step3.title': { ar: 'المكتبة', en: 'The Library' },
  'onboarding.step3.body': {
    ar: 'وسائطك ونصوصك وأشكالك الـ137 وقوالبك هنا. اسحب أي عنصر إلى التايملاين مباشرة.',
    en: 'Your media, texts, 137 shapes and templates live here. Drag any item straight onto the timeline.',
  },
  'onboarding.step4.title': { ar: 'المعاينة والتشغيل', en: 'Preview & Playback' },
  'onboarding.step4.body': {
    ar: 'مسطرة Space للتشغيل، والأسهم للتنقل إطاراً بإطار. عجلة الفأرة مع Ctrl تتحكم في تكبير التايملاين.',
    en: 'Space plays/pauses, arrow keys step frame by frame. Ctrl + mouse wheel zooms the timeline.',
  },
  'onboarding.step5.title': { ar: 'لوحة الأوامر', en: 'Command Palette' },
  'onboarding.step5.body': {
    ar: 'اضغط Ctrl+K (أو Cmd+K) وابحث عن أي أمر بالعربية أو الإنجليزية، ثم نفّذه بـEnter.',
    en: 'Press Ctrl+K (or Cmd+K), search any command in Arabic or English, then run it with Enter.',
  },
  'onboarding.step6.title': { ar: 'التصدير', en: 'Export' },
  'onboarding.step6.body': {
    ar: 'من لوحة التصدير اختر MP4 أو WebM والجودة، ثم أضف المهمة إلى الطابور. بالتوفيق في مونتاجك!',
    en: 'From the Export panel pick MP4 or WebM and a quality, then queue the job. Happy editing!',
  },

  // ---- friendly errors (5.4): shown instead of raw engine text ----
  'error.generic': {
    ar: 'تعذّر إكمال العملية. حاول مرة أخرى، وإن تكرر الخطأ أعد تشغيل التطبيق.',
    en: 'Could not complete the operation. Try again, and restart the app if it keeps failing.',
  },
  'error.notFound': {
    ar: 'تعذّر العثور على العنصر المطلوب — ربما حُذف أو نُقل.',
    en: 'The requested item could not be found — it may have been deleted or moved.',
  },
  'error.offline': {
    ar: 'الملف غير متصل — أعد ربطه من المكتبة ثم حاول مجدداً.',
    en: 'The file is offline — relink it from the library and try again.',
  },
  'error.unsupported': {
    ar: 'هذا النوع من الملفات غير مدعوم في هذه النسخة.',
    en: 'This file type is not supported in this version.',
  },
  'error.invalid': {
    ar: 'البيانات غير صالحة — تحقق من القيم ثم حاول مجدداً.',
    en: 'The data is invalid — check the values and try again.',
  },
  'error.permission': {
    ar: 'لا إذن للوصول إلى هذا الملف أو المجلد — تحقق من صلاحيات النظام.',
    en: 'No permission to access this file or folder — check the system permissions.',
  },
  'error.locked': {
    ar: 'المسار أو المقطع مقفل — افتح القفل أولاً.',
    en: 'The track or clip is locked — unlock it first.',
  },
  'error.noSelection': {
    ar: 'حدّد مقطعاً أولاً لتنفيذ هذا الإجراء.',
    en: 'Select a clip first to perform this action.',
  },
  'error.prefix': { ar: 'تعذّر إكمال العملية: ', en: 'Could not complete the operation: ' },

  // ================= 5.5 Premium Visual Experience =================
  // Keys below are the shared 5.5 vocabulary. Lane A (start/workspace/
  // preview chrome) and Lane B (library/inspector) consume the start.*,
  // workspace.*, preview.*, library.* and inspector.* groups; Lane C owns
  // timeline.*, menu.*, color.*, audio.*, palette.*, onboarding.*,
  // motion.*, empty.* and error.*. Every key exists in both languages.

  // ---- common ----
  'common.close': { ar: 'إغلاق', en: 'Close' },
  'common.cancel': { ar: 'إلغاء', en: 'Cancel' },
  'common.apply': { ar: 'تطبيق', en: 'Apply' },
  'common.reset': { ar: 'إعادة ضبط', en: 'Reset' },
  'common.search': { ar: 'بحث', en: 'Search' },
  'common.loading': { ar: 'جارٍ التحميل…', en: 'Loading…' },
  'common.on': { ar: 'مفعّل', en: 'On' },
  'common.off': { ar: 'معطّل', en: 'Off' },
  'common.help': { ar: 'مساعدة', en: 'Help' },
  'common.video': { ar: 'فيديو', en: 'Video' },
  'common.audio': { ar: 'صوت', en: 'Audio' },
  'common.more': { ar: 'المزيد', en: 'More' },
  'common.doubleClickReset': {
    ar: 'نقر مزدوج لإعادة الضبط إلى القيمة الافتراضية',
    en: 'Double-click to reset to the default value',
  },

  // ---- start screen (Lane A) ----
  'start.welcome': { ar: 'مرحباً بك في الاستوديو', en: 'Welcome to the Studio' },
  'start.subtitle': {
    ar: 'مونتاج احترافي بالعربية أولاً — ابدأ مشروعاً جديداً أو تابع من حيث توقفت.',
    en: 'Professional editing, Arabic-first — start a new project or pick up where you left off.',
  },
  'start.newProject': { ar: 'مشروع جديد', en: 'New Project' },
  'start.newProjectHint': {
    ar: 'اختر الدقة ومعدل الإطارات ثم ابدأ من تايملاين فارغ.',
    en: 'Pick resolution and frame rate, then start from an empty timeline.',
  },
  'start.openProject': { ar: 'فتح مشروع', en: 'Open Project' },
  'start.openProjectHint': {
    ar: 'افتح ملف مشروع محفوظاً من القرص.',
    en: 'Open a saved project file from disk.',
  },
  'start.recent': { ar: 'المشاريع الأخيرة', en: 'Recent Projects' },
  'start.recentEmpty': {
    ar: 'لا مشاريع أخيرة بعد — مشروعك الأول سيظهر هنا.',
    en: 'No recent projects yet — your first project will appear here.',
  },
  'start.continueEditing': { ar: 'متابعة المونتاج', en: 'Continue Editing' },
  'start.templates': { ar: 'قوالب جاهزة', en: 'Templates' },
  'start.sampleProject': { ar: 'مشروع عيّنة للتجربة', en: 'Sample Project' },
  'start.tip': {
    ar: 'تلميح: اضغط Ctrl+K للبحث عن أي أمر بالعربية أو الإنجليزية.',
    en: 'Tip: press Ctrl+K to search any command in Arabic or English.',
  },

  // ---- workspaces / chrome (Lane A) ----
  'workspace.editing': { ar: 'المونتاج', en: 'Editing' },
  'workspace.color': { ar: 'اللون', en: 'Color' },
  'workspace.audio': { ar: 'الصوت', en: 'Audio' },
  'workspace.motion': { ar: 'الحركة', en: 'Motion' },
  'workspace.captions': { ar: 'الكابشن', en: 'Captions' },
  'workspace.export': { ar: 'التصدير', en: 'Export' },
  'workspace.switchHint': {
    ar: 'مساحات العمل ترتّب اللوحات حول مهمتك الحالية دون فقد أي حالة.',
    en: 'Workspaces arrange panels around your current task without losing state.',
  },
  'workspace.fullscreen': { ar: 'ملء الشاشة', en: 'Full Screen' },
  'workspace.exitFullscreen': { ar: 'الخروج من ملء الشاشة', en: 'Exit Full Screen' },
  'workspace.collapsePanel': { ar: 'طي اللوحة', en: 'Collapse Panel' },
  'workspace.expandPanel': { ar: 'توسيع اللوحة', en: 'Expand Panel' },
  'workspace.focusPreview': { ar: 'تركيز على المعاينة', en: 'Focus Preview' },

  // ---- 5.6 declutter: Simple/Advanced, More menu, trial banner ----
  'shell56.density': { ar: 'كثافة مساحة العمل', en: 'Workspace Density' },
  'shell56.simple': { ar: 'بسيط', en: 'Simple' },
  'shell56.advanced': { ar: 'متقدم', en: 'Advanced' },
  'shell56.simpleHint': {
    ar: 'مساحة بسيطة للمبتدئ: معاينة أكبر ولوحات أقل — كل الوظائف باقية في قائمة «المزيد» ولوحة الأوامر',
    en: 'Simple workspace for beginners: bigger preview, fewer panels — every function stays in the More menu and Command Palette',
  },
  'shell56.advancedHint': {
    ar: 'مساحة متقدمة للمحترف: كل اللوحات والأدوات ظاهرة وقابلة للتحجيم وإعادة الترتيب',
    en: 'Advanced workspace for pros: every panel and tool visible, resizable and reorderable',
  },
  'shell56.simpleOn': {
    ar: 'المساحة البسيطة مفعّلة — معاينة أكبر، والوظائف المتقدمة في «المزيد» وCtrl+K',
    en: 'Simple workspace on — bigger preview; advanced functions live in More and Ctrl+K',
  },
  'shell56.advancedOn': {
    ar: 'المساحة المتقدمة مفعّلة — كل اللوحات والأدوات ظاهرة',
    en: 'Advanced workspace on — all panels and tools visible',
  },
  'shell56.more': { ar: 'المزيد', en: 'More' },
  'shell56.moreHint': {
    ar: 'المزيد من الإجراءات: حفظ باسم، لون، صوت، حركة، كابشن، أوامر، مظهر، إعدادات، إظهار اللوحات',
    en: 'More actions: Save As, Color, Audio, Motion, Captions, Commands, Theme, Settings, panel visibility',
  },
  'shell56.toggleLibrary': { ar: 'إظهار/إخفاء المكتبة', en: 'Show/Hide Library' },
  'shell56.toggleInspector': { ar: 'إظهار/إخفاء الخصائص', en: 'Show/Hide Properties' },
  'shell56.toggleTimeline': { ar: 'إظهار/إخفاء التايملاين', en: 'Show/Hide Timeline' },
  'shell56.collapseLibrary': { ar: 'طي المكتبة (تعود من «المزيد»)', en: 'Collapse Library (reopen from More)' },
  'shell56.collapseInspector': { ar: 'طي الخصائص (تعود من «المزيد»)', en: 'Collapse Properties (reopen from More)' },
  'shell56.bannerText': {
    ar: 'نسخة متصفح تجريبية: التحرير يعمل؛ الحفظ والفتح والاستيراد الكامل وFFmpeg في تطبيق Electron.',
    en: 'Browser trial: editing works; full save/open/import and FFmpeg live in the Electron app.',
  },
  'shell56.bannerClose': { ar: 'إغلاق تنبيه نسخة التجربة', en: 'Dismiss trial notice' },
  'shell56.bannerDismissed': {
    ar: 'أُخفي تنبيه التجربة — لن يظهر مجدداً على هذا الجهاز',
    en: 'Trial notice dismissed — it will not show again on this device',
  },
  'shell56.uiMotion': { ar: 'حركات الواجهة', en: 'UI Motion' },
  'shell56.startScreen': { ar: 'شاشة البداية', en: 'Start Screen' },

  // ---- preview (Lane A) ----
  'preview.safeArea': { ar: 'المنطقة الآمنة', en: 'Safe Area' },
  'preview.guides': { ar: 'أدلة التكوين', en: 'Composition Guides' },
  'preview.quality': { ar: 'جودة المعاينة', en: 'Preview Quality' },
  'preview.proxy': { ar: 'نسخة خفيفة للمعاينة (بروكسي)', en: 'Light Preview Copy (Proxy)' },
  'preview.snapshot': { ar: 'لقطة إطار', en: 'Frame Snapshot' },
  'preview.zoomFit': { ar: 'ملاءمة الإطار', en: 'Fit Frame' },
  'preview.actualSize': { ar: 'الحجم الفعلي', en: 'Actual Size' },
  'preview.timecode': { ar: 'رمز الزمن', en: 'Timecode' },
  'preview.droppedFrames': { ar: 'إطارات متخطاة', en: 'Dropped Frames' },

  // ---- library / inspector (Lane B) ----
  'library.search': { ar: 'ابحث في المكتبة…', en: 'Search the library…' },
  'library.favorites': { ar: 'المفضلة', en: 'Favorites' },
  'library.recent': { ar: 'المستخدمة أخيراً', en: 'Recently Used' },
  'library.all': { ar: 'الكل', en: 'All' },
  'library.dragHint': {
    ar: 'اسحب العنصر إلى التايملاين أو انقر نقراً مزدوجاً لإضافته عند المؤشر.',
    en: 'Drag the item to the timeline, or double-click to add it at the playhead.',
  },
  'library.previewHint': {
    ar: 'مرّر فوق العنصر لمعاينة حركته قبل إضافته.',
    en: 'Hover an item to preview its motion before adding it.',
  },
  'inspector.properties': { ar: 'الخصائص', en: 'Properties' },
  'inspector.transform': { ar: 'التحويل', en: 'Transform' },
  'inspector.opacity': { ar: 'الشفافية', en: 'Opacity' },
  'inspector.keyframe': { ar: 'إطار مفتاحي', en: 'Keyframe' },
  'inspector.resetProperty': { ar: 'إعادة ضبط الخاصية', en: 'Reset Property' },

  // ---- timeline 5.5 ----
  'timeline.toolSelect': { ar: 'أداة التحديد والنقل', en: 'Select & Move Tool' },
  'timeline.toolSelectHint': {
    ar: 'اسحب المقطع لنقله، واسحب حافتيه للقص.',
    en: 'Drag a clip to move it; drag its edges to trim.',
  },
  'timeline.toolTrim': { ar: 'أداة القص', en: 'Trim Tool' },
  'timeline.toolTrimHint': {
    ar: 'تقصير المقطع أو إطالته من الحافة دون تحريك جيرانه.',
    en: 'Shorten or lengthen a clip from its edge without moving neighbours.',
  },
  'timeline.toolRipple': { ar: 'أداة القص المموّج', en: 'Ripple Trim Tool' },
  'timeline.toolRippleHint': {
    ar: 'قص الحافة وإزاحة كل ما بعدها لإغلاق الفجوة.',
    en: 'Trim the edge and shift everything after it to close the gap.',
  },
  'timeline.toolRoll': { ar: 'أداة القص المتدحرج', en: 'Rolling Edit Tool' },
  'timeline.toolRollHint': {
    ar: 'تحريك نقطة القطع بين مقطعين متجاورين معاً.',
    en: 'Move the cut point between two neighbouring clips together.',
  },
  'timeline.toolSlip': { ar: 'أداة الانزلاق', en: 'Slip Tool' },
  'timeline.toolSlipHint': {
    ar: 'إزاحة محتوى المصدر داخل المقطع دون تغيير مكانه أو مدته.',
    en: 'Shift the source content inside the clip without moving it.',
  },
  'timeline.toolSlide': { ar: 'أداة التحريك', en: 'Slide Tool' },
  'timeline.toolSlideHint': {
    ar: 'تحريك المقطع مع قص جيرانه أو إطالتهما تلقائياً.',
    en: 'Move the clip while its neighbours trim or extend automatically.',
  },
  'timeline.toolBlade': { ar: 'أداة الشفرة', en: 'Blade Tool' },
  'timeline.toolBladeHint': {
    ar: 'انقر أي مقطع لتقسيمه عند نقطة النقر.',
    en: 'Click any clip to split it at the click point.',
  },
  'timeline.snapHint': {
    ar: 'المغناطيس يجذب الحواف إلى المؤشر والعلامات وحواف المقاطع.',
    en: 'Snapping attracts edges to the playhead, markers and clip edges.',
  },
  'timeline.zoomHint': {
    ar: 'Ctrl + عجلة الفأرة للتكبير حول المؤشر، وعجلة الفأرة للتمرير.',
    en: 'Ctrl + mouse wheel zooms around the playhead; wheel scrolls.',
  },
  'timeline.scrollHint': {
    ar: 'اسحب شريط التمرير أو استخدم عجلة الفأرة للتنقل زمنياً.',
    en: 'Drag the scrollbar or use the mouse wheel to move through time.',
  },
  'timeline.trackLock': { ar: 'قفل المسار', en: 'Lock Track' },
  'timeline.trackUnlock': { ar: 'فتح قفل المسار', en: 'Unlock Track' },
  'timeline.trackMute': { ar: 'كتم المسار', en: 'Mute Track' },
  'timeline.trackUnmute': { ar: 'إلغاء كتم المسار', en: 'Unmute Track' },
  'timeline.trackHide': { ar: 'إخفاء المسار', en: 'Hide Track' },
  'timeline.trackShow': { ar: 'إظهار المسار', en: 'Show Track' },
  'timeline.trackSolo': { ar: 'انفراد المسار', en: 'Solo Track' },
  'timeline.addVideoTrack': { ar: 'إضافة مسار فيديو', en: 'Add Video Track' },
  'timeline.addAudioTrack': { ar: 'إضافة مسار صوت', en: 'Add Audio Track' },
  'timeline.thumbnails': { ar: 'مصغرات المقاطع', en: 'Clip Thumbnails' },
  'timeline.waveform': { ar: 'موجة الصوت داخل المقطع', en: 'In-Clip Audio Waveform' },
  'timeline.ruler': { ar: 'مسطرة الزمن', en: 'Time Ruler' },
  'timeline.selectionCount': { ar: '{count} مقطع محدد', en: '{count} clip(s) selected' },
  'timeline.clipDuration': { ar: 'مدة المقطع', en: 'Clip Duration' },
  'timeline.clipDisabled': { ar: 'مقطع معطّل', en: 'Disabled Clip' },
  'timeline.clipFrozen': { ar: 'إطار مجمّد', en: 'Frozen Frame' },
  'timeline.trimLeft': { ar: 'قص من البداية', en: 'Trim Start' },
  'timeline.trimRight': { ar: 'قص من النهاية', en: 'Trim End' },
  'timeline.moveClip': { ar: 'نقل المقطع', en: 'Move Clip' },
  'timeline.expandArea': { ar: 'تكبير مساحة التايملاين', en: 'Expand Timeline Area' },
  'timeline.collapseArea': { ar: 'تصغير مساحة التايملاين', en: 'Collapse Timeline Area' },

  // ---- context menu 5.5 ----
  'menu.groupEdit': { ar: 'تحرير', en: 'Edit' },
  'menu.groupClip': { ar: 'المقطع', en: 'Clip' },
  'menu.groupRange': { ar: 'النطاق والعلامات', en: 'Range & Markers' },
  'menu.selectAll': { ar: 'تحديد كل المقاطع', en: 'Select All Clips' },
  'menu.closeGaps': { ar: 'إغلاق فجوات المسارات', en: 'Close Track Gaps' },
  'menu.crossfade': { ar: 'تلاشٍ متقاطع مع السابق', en: 'Crossfade with Previous' },
  'menu.openCompound': { ar: 'فتح المقطع المركّب', en: 'Open Compound Clip' },
  'menu.chapterMarker': { ar: 'علامة فصل عند المؤشر', en: 'Chapter Marker at Playhead' },
  'menu.clearInOut': { ar: 'مسح نطاق الدخول/الخروج', en: 'Clear In/Out Range' },
  'menu.snapToggle': { ar: 'تبديل المغناطيس', en: 'Toggle Snapping' },
  'menu.zoomFit': { ar: 'ملاءمة التسلسل للعرض', en: 'Zoom to Fit' },

  // ---- quick actions 5.6 (lane C) ----
  'menu.groupQuick': { ar: 'إجراءات سريعة', en: 'Quick Actions' },
  'menu.addText': { ar: 'إضافة نص عند المؤشر', en: 'Add Text at Playhead' },
  'menu.quickTransition': { ar: 'انتقال سريع: تلاشٍ متقاطع', en: 'Quick Transition: Cross Dissolve' },
  'menu.openColor': { ar: 'فتح مساحة اللون', en: 'Open Color Workspace' },
  'menu.openAudio': { ar: 'فتح مساحة الصوت', en: 'Open Audio Workspace' },
  'timeline.quickText': { ar: '+ نص حر', en: '+ Free Text' },
  'timeline.quickTextHint': {
    ar: 'إضافة نص حر عند المؤشر بنقرة واحدة — حرّره من الخصائص، وقوالب أكثر في تبويب «نصوص»',
    en: 'Add free text at the playhead in one click — edit it in Properties; more presets in the Text tab',
  },
  'timeline.quickTransition': { ar: '+ انتقال', en: '+ Transition' },
  'timeline.quickTransitionHint': {
    ar: 'تلاشٍ متقاطع سريع على المقطع المحدد بنقرة واحدة — أنواع أكثر في تبويب «انتقالات»',
    en: 'Quick cross-dissolve on the selected clip in one click — more types in the Transitions tab',
  },

  // ---- color 5.5 ----
  'color.title': { ar: 'درجة اللون', en: 'Color Grade' },
  'color.basics': { ar: 'الأساسيات', en: 'Basics' },
  'color.basicsHint': {
    ar: 'ابدأ بالتعريض والتباين، ثم التشبع، ثم حرارة اللون وصبغته.',
    en: 'Start with exposure and contrast, then saturation, then temperature and tint.',
  },
  'color.exposure': { ar: 'التعريض EV', en: 'Exposure EV' },
  'color.brightness': { ar: 'السطوع', en: 'Brightness' },
  'color.contrast': { ar: 'التباين', en: 'Contrast' },
  'color.saturation': { ar: 'التشبع', en: 'Saturation' },
  'color.vibrance': { ar: 'الحيوية', en: 'Vibrance' },
  'color.temperature': { ar: 'الحرارة', en: 'Temperature' },
  'color.temperatureHint': {
    ar: 'يميناً أدفأ (برتقالي)، يساراً أبرد (أزرق).',
    en: 'Right is warmer (orange), left is cooler (blue).',
  },
  'color.tint': { ar: 'الصبغة', en: 'Tint' },
  'color.tintHint': {
    ar: 'يوازن بين الأخضر والأرجواني لتصحيح إضاءة الفلورسنت.',
    en: 'Balances green vs magenta to correct fluorescent lighting.',
  },
  'color.hue': { ar: 'درجة اللون °', en: 'Hue °' },
  'color.vignette': { ar: 'التظليل الجانبي', en: 'Vignette' },
  'color.vignetteMidpoint': { ar: 'نقطة التظليل', en: 'Vignette Midpoint' },
  'color.vignetteFeather': { ar: 'نعومة التظليل', en: 'Vignette Feather' },
  'color.wheels': { ar: 'العجلات Lift / Gamma / Gain', en: 'Lift / Gamma / Gain Wheels' },
  'color.wheelsHint': {
    ar: 'Lift للظلال، Gamma للدرجات الوسطى، Gain للإضاءات. اسحب النقطة لتلوينها، والأسهم بعد التركيز للضبط الدقيق، والنقر المزدوج للتصفير.',
    en: 'Lift for shadows, Gamma for midtones, Gain for highlights. Drag the puck to tint, use arrow keys when focused for fine steps, double-click to reset.',
  },
  'color.wheelReset': { ar: 'تصفير العجلة', en: 'Reset Wheel' },
  'color.master': { ar: 'رئيسي', en: 'Master' },
  'color.curves': { ar: 'المنحنيات', en: 'Curves' },
  'color.curvesHint': {
    ar: 'انقر لإضافة نقطة واسحبها؛ الزر الأيمن يحذف نقطة وسطى. المحور الأفقي دخلٌ والعمودي خرج.',
    en: 'Click to add a point and drag it; right-click deletes a middle point. Horizontal is input, vertical is output.',
  },
  'color.channelMaster': { ar: 'رئيسي', en: 'Master' },
  'color.channelRed': { ar: 'أحمر', en: 'Red' },
  'color.channelGreen': { ar: 'أخضر', en: 'Green' },
  'color.channelBlue': { ar: 'أزرق', en: 'Blue' },
  'color.curveReset': { ar: 'تصفير المنحنى', en: 'Reset Curve' },
  'color.lut': { ar: 'جدول الألوان LUT', en: 'LUT' },
  'color.lutBrowser': { ar: 'متصفح LUT (.cube)', en: 'LUT Browser (.cube)' },
  'color.lutSearch': { ar: 'ابحث في ملفات LUT…', en: 'Search LUT files…' },
  'color.lutNone': { ar: 'بدون LUT', en: 'No LUT' },
  'color.lutPreset': { ar: 'جاهز مولّد برمجياً', en: 'Generated Preset' },
  'color.lutImport': { ar: 'استيراد .cube…', en: 'Import .cube…' },
  'color.lutRemove': { ar: 'إزالة LUT', en: 'Remove LUT' },
  'color.lutIntensity': { ar: 'شدة LUT', en: 'LUT Intensity' },
  'color.lutEmpty': {
    ar: 'لا ملفات .cube مطابقة — استورد ملفاً حقيقياً من القرص.',
    en: 'No matching .cube files — import a real file from disk.',
  },
  'color.scopes': { ar: 'مقاييس اللون', en: 'Color Scopes' },
  'color.scopesHint': {
    ar: 'المقاييس تُحسب من بكسلات المعاينة الحقيقية: Histogram للتوزيع، Waveform للإضاءة، Parade لقنوات RGB، Vectorscope للتشبع والصبغة.',
    en: 'Scopes are computed from real preview pixels: Histogram for distribution, Waveform for luma, Parade for RGB channels, Vectorscope for saturation and hue.',
  },
  'color.scopeShow': { ar: 'إظهار المقاييس', en: 'Show Scopes' },
  'color.scopeHide': { ar: 'إخفاء المقاييس', en: 'Hide Scopes' },
  'color.bypass': { ar: 'تجاوز الدرجة', en: 'Bypass Grade' },
  'color.bypassHint': {
    ar: 'إيقاف الدرجة مؤقتاً في المعاينة فقط دون حذفها.',
    en: 'Temporarily disable the grade in preview only, without deleting it.',
  },
  'color.compare': { ar: 'قبل/بعد (اضغط)', en: 'Before/After (hold)' },
  'color.compareHint': {
    ar: 'اضغط مطولاً لرؤية قبل الدرجة، وحرّر للعودة.',
    en: 'Hold to see before the grade; release to return.',
  },
  'color.copyGrade': { ar: 'نسخ الدرجة', en: 'Copy Grade' },
  'color.pasteGrade': { ar: 'لصق الدرجة', en: 'Paste Grade' },
  'color.resetGrade': { ar: 'إعادة ضبط الدرجة', en: 'Reset Grade' },
  'color.gradeEnabled': { ar: 'الدرجة مفعّلة', en: 'Grade Enabled' },
  'color.chroma': { ar: 'كروما كي (خلفية لون ثابت)', en: 'Chroma Key (solid colour background)' },
  'color.chromaHint': {
    ar: 'التقط لون الخلفية من المعاينة ثم اضبط التشابه ونعومة الحواف وكبح التسرب.',
    en: 'Pick the background colour from the preview, then tune similarity, edge smoothness and spill suppression.',
  },
  'color.chromaEnable': { ar: 'إزالة لون المفتاح', en: 'Remove Key Colour' },
  'color.keyColor': { ar: 'لون المفتاح', en: 'Key Colour' },
  'color.pickFromPreview': { ar: 'التقاط من المعاينة', en: 'Pick from Preview' },
  'color.pickActive': { ar: 'انقر المعاينة…', en: 'Click the preview…' },
  'color.similarity': { ar: 'التشابه', en: 'Similarity' },
  'color.edgeSmoothness': { ar: 'نعومة الحواف', en: 'Edge Smoothness' },
  'color.spill': { ar: 'كبح التسرب', en: 'Spill Suppression' },
  'color.alphaPreview': { ar: 'معاينة ألفا/شطرنج', en: 'Alpha/Checker Preview' },
  'color.emptyTitle': { ar: 'لا مقطع قابل للتلوين', en: 'No Gradeable Clip' },
  'color.emptyBody': {
    ar: 'حدّد مقطع فيديو/صورة أو طبقة تعديل في التايملاين لتعديل درجته. المقاييس تعمل من إطار المعاينة الحالي.',
    en: 'Select a video/image clip or an adjustment layer in the timeline to grade it. Scopes run from the current preview frame.',
  },

  // ---- audio 5.5 ----
  'audio.waveform': { ar: 'موجة المقطع المحدد', en: 'Selected Clip Waveform' },
  'audio.waveformHint': {
    ar: 'الموجة من قمم المصدر الحقيقية؛ المنطقة المظللة هي جزء المقطع المستخدم في التايملاين.',
    en: 'The waveform uses real source peaks; the shaded region is the part used in the timeline.',
  },
  'audio.waveformEmpty': {
    ar: 'حدّد مقطعاً صوتياً/فيديو في التايملاين لعرض موجته الحقيقية هنا.',
    en: 'Select an audio/video clip in the timeline to see its real waveform here.',
  },
  'audio.loadWaveform': { ar: 'تحميل الموجة', en: 'Load Waveform' },
  'audio.peak': { ar: 'القمة', en: 'Peak' },
  'audio.mixer': { ar: 'الخلاط', en: 'Mixer' },
  'audio.master': { ar: 'الرئيسي Master', en: 'Master' },
  'audio.gain': { ar: 'الكسب', en: 'Gain' },
  'audio.volume': { ar: 'مستوى الصوت', en: 'Volume' },
  'audio.pan': { ar: 'التوازن', en: 'Pan' },
  'audio.panLeft': { ar: 'يسار', en: 'Left' },
  'audio.panCenter': { ar: 'وسط', en: 'Center' },
  'audio.panRight': { ar: 'يمين', en: 'Right' },
  'audio.mute': { ar: 'كتم M', en: 'Mute M' },
  'audio.solo': { ar: 'انفراد S', en: 'Solo S' },
  'audio.soloHint': {
    ar: 'عند تفعيل Solo لأي مسار تُسمع المسارات المنفردة فقط.',
    en: 'When any track is soloed, only soloed tracks are heard.',
  },
  'audio.role': { ar: 'دور المسار للخفض', en: 'Track Role for Ducking' },
  'audio.roleNone': { ar: 'دور: عادي', en: 'Role: Normal' },
  'audio.roleVoice': { ar: 'دور: تعليق', en: 'Role: Voice' },
  'audio.roleMusic': { ar: 'دور: موسيقى', en: 'Role: Music' },
  'audio.eq': { ar: 'EQ بارامتري (4 نطاقات)', en: 'Parametric EQ (4 bands)' },
  'audio.eqHint': {
    ar: 'الأعمدة: تردد Hz · كسب dB · Q. ارفع الترددات المنخفضة بحذر لتجنب الطنين.',
    en: 'Columns: frequency Hz · gain dB · Q. Boost low frequencies carefully to avoid muddiness.',
  },
  'audio.eqReset': { ar: 'تصفير EQ', en: 'Reset EQ' },
  'audio.eqLowShelf': { ar: 'رف منخفض', en: 'Low Shelf' },
  'audio.eqPeak1': { ar: 'قمة 1', en: 'Peak 1' },
  'audio.eqPeak2': { ar: 'قمة 2', en: 'Peak 2' },
  'audio.eqHighShelf': { ar: 'رف مرتفع', en: 'High Shelf' },
  'audio.compressor': { ar: 'ضاغط Compressor', en: 'Compressor' },
  'audio.compressorHint': {
    ar: 'يخفّض القمم فوق العتبة بالنسبة المحددة لتثبيت مستوى الصوت.',
    en: 'Reduces peaks above the threshold by the set ratio to steady the level.',
  },
  'audio.threshold': { ar: 'العتبة', en: 'Threshold' },
  'audio.ratio': { ar: 'النسبة', en: 'Ratio' },
  'audio.attack': { ar: 'الهجوم ms', en: 'Attack ms' },
  'audio.release': { ar: 'التحرير ms', en: 'Release ms' },
  'audio.makeupGain': { ar: 'كسب تعويضي', en: 'Makeup Gain' },
  'audio.limiterCeiling': { ar: 'سقف المحدد', en: 'Limiter Ceiling' },
  'audio.clipFx': { ar: 'مؤثرات صوت المقطع — تنقية وصفير', en: 'Clip Audio FX — Cleanup & De-Esser' },
  'audio.clipFxHint': {
    ar: 'ابدأ بقيم صغيرة: التنقية القوية قد تجعل الصوت معدنياً، ومزيل الصفير يستهدف حروف السين الحادة.',
    en: 'Start small: heavy noise reduction can sound metallic, and the de-esser targets harsh sibilance.',
  },
  'audio.noiseReduction': { ar: 'تنقية الضوضاء Noise Reduction', en: 'Noise Reduction' },
  'audio.deEsser': { ar: 'إزالة الصفير De-Esser', en: 'De-Esser' },
  'audio.pitch': { ar: 'طبقة الصوت (نصف نغمة)', en: 'Pitch (semitones)' },
  'audio.echo': { ar: 'صدى', en: 'Echo' },
  'audio.hum': { ar: 'مرشح طنين', en: 'Hum Filter' },
  'audio.fxReset': { ar: 'تصفير مؤثرات الصوت', en: 'Reset Audio FX' },
  'audio.clipFxEmpty': {
    ar: 'حدّد مقطع وسائط لتطبيق تنقية الضوضاء وإزالة الصفير عليه.',
    en: 'Select a media clip to apply noise reduction and de-essing to it.',
  },
  'audio.loudness': { ar: 'جهارة BS.1770 والتطبيع', en: 'BS.1770 Loudness & Normalization' },
  'audio.loudnessTarget': { ar: 'هدف التصدير', en: 'Export Target' },
  'audio.loudnessNone': { ar: 'بدون تطبيع', en: 'No Normalization' },
  'audio.measureLoudness': { ar: 'قياس جهارة المزيج', en: 'Measure Mix Loudness' },
  'audio.ducking': { ar: 'خفض الموسيقى تحت التعليق', en: 'Duck Music Under Voice' },
  'audio.duckingHint': {
    ar: 'عيّن دور «تعليق» لمسار الصوت ودور «موسيقى» لمسار الموسيقى من شرائط الخلاط، وسيُخفض مستوى الموسيقى تلقائياً أثناء الكلام.',
    en: 'Set the voice track role to Voice and the music track role to Music in the mixer strips; music will dip automatically during speech.',
  },
  'audio.duckingEnable': { ar: 'تفعيل الخفض', en: 'Enable Ducking' },
  'audio.duckingAmount': { ar: 'مقدار الخفض', en: 'Duck Amount' },
  'audio.silence': { ar: 'كشف الصمت وإزالته', en: 'Silence Detection & Removal' },
  'audio.silenceThreshold': { ar: 'عتبة الصمت', en: 'Silence Threshold' },
  'audio.silenceMin': { ar: 'أدنى مدة صمت', en: 'Minimum Silence' },
  'audio.silencePadding': { ar: 'حشوة أمان', en: 'Safety Padding' },
  'audio.silenceDetect': { ar: 'كشف الصمت', en: 'Detect Silence' },
  'audio.silenceRemove': { ar: 'إزالة الصمتات (مموّج)', en: 'Remove Silences (ripple)' },
  'audio.spectrogram': { ar: 'المطياف Spectrogram', en: 'Spectrogram' },
  'audio.spectrogramHint': {
    ar: 'التردد عمودياً (لوغاريتمي) والزمن أفقياً؛ الألوان الأفتح طاقة أعلى.',
    en: 'Frequency is vertical (log), time horizontal; brighter colours mean more energy.',
  },
  'audio.spectrogramCompute': { ar: 'حساب المطياف', en: 'Compute Spectrogram' },
  'audio.record': { ar: 'تسجيل تعليق صوتي', en: 'Record Voice-Over' },
  'audio.recordStart': { ar: 'بدء التسجيل', en: 'Start Recording' },
  'audio.recordStop': { ar: 'إيقاف وحفظ', en: 'Stop & Save' },
  'audio.recording': { ar: 'جارٍ التسجيل…', en: 'Recording…' },
  'audio.recordHint': {
    ar: 'يُطلب إذن الميكروفون عند بدء التسجيل فقط، ويُحفظ التسجيل كأصل ويُضاف عند المؤشر.',
    en: 'Microphone permission is requested only when recording starts; the take is saved as an asset and added at the playhead.',
  },
  'audio.latency': { ar: 'إزاحة الكمون ms', en: 'Latency Offset ms' },

  // ---- command palette 5.5 ----
  'palette.recent': { ar: 'الأوامر الأخيرة', en: 'Recent Commands' },
  'palette.allCategories': { ar: 'كل الفئات', en: 'All Categories' },
  'palette.count': { ar: '{count} أمر', en: '{count} command(s)' },
  'palette.clear': { ar: 'مسح البحث', en: 'Clear Search' },
  'palette.categoryFilter': { ar: 'تصفية حسب الفئة', en: 'Filter by Category' },

  // ---- onboarding 5.5 (steps 7-8) ----
  'onboarding.progress': { ar: 'الخطوة {step} من {total}', en: 'Step {step} of {total}' },
  'onboarding.keyboardHint': {
    ar: 'الأسهم للتنقل بين الخطوات، وEscape لإغلاق الجولة.',
    en: 'Arrow keys move between steps; Escape closes the tour.',
  },
  'onboarding.step7.title': { ar: 'اللون والصوت', en: 'Color & Audio' },
  'onboarding.step7.body': {
    ar: 'مساحة اللون فيها عجلات ومنحنيات ومتصفح LUT ومقاييس حية، ومساحة الصوت فيها موجة وخلاط وEQ وتنقية ضوضاء وخفض موسيقى تحت التعليق.',
    en: 'The Color workspace has wheels, curves, an LUT browser and live scopes; the Audio workspace has a waveform, mixer, EQ, noise reduction and music ducking.',
  },
  'onboarding.step8.title': { ar: 'اختصارات وحركة مريحة', en: 'Shortcuts & Comfortable Motion' },
  'onboarding.step8.body': {
    ar: 'كل أداة لها اختصار وتلميح يشرحها عند التمرير. وإن فضّلت واجهة هادئة، قلّل حركة الواجهة من الإعدادات — لن تتأثر المعاينة ولا التصدير.',
    en: 'Every tool has a shortcut and a hover tooltip explaining it. If you prefer a calmer interface, reduce UI motion in Settings — preview and export are unaffected.',
  },

  // ---- UI motion preference ----
  'motion.title': { ar: 'حركة الواجهة', en: 'Interface Motion' },
  'motion.auto': { ar: 'تلقائي (حسب النظام)', en: 'Auto (follow system)' },
  'motion.reduce': { ar: 'تقليل الحركة', en: 'Reduce Motion' },
  'motion.full': { ar: 'حركة كاملة', en: 'Full Motion' },
  'motion.hint': {
    ar: 'حركات الواجهة خفيفة ولا تؤثر أبداً على المعاينة أو التصدير؛ تقليلها يجعل الانتقالات فورية.',
    en: 'Interface motion is light and never affects preview or export; reducing it makes transitions instant.',
  },

  // ---- empty states 5.5 ----
  'empty.color.title': { ar: 'لا درجة لون بعد', en: 'No Color Grade Yet' },
  'empty.color.body': {
    ar: 'حدّد مقطعاً لبدء التلوين بالعجلات والمنحنيات وLUT.',
    en: 'Select a clip to start grading with wheels, curves and LUTs.',
  },
  'empty.audio.title': { ar: 'لا مسارات صوتية', en: 'No Audio Tracks' },
  'empty.audio.body': {
    ar: 'أضف مسار صوت أو مقطع فيديو بصوت ليظهر الخلاط والموجة.',
    en: 'Add an audio track or a video clip with sound to see the mixer and waveform.',
  },
  'empty.motion.title': { ar: 'لا حركة بعد', en: 'No Motion Yet' },
  'empty.motion.body': {
    ar: 'حدّد مقطعاً وأضف إطاراً مفتاحياً لبدء التحريك.',
    en: 'Select a clip and add a keyframe to start animating.',
  },
  'empty.captions.title': { ar: 'لا كابشن بعد', en: 'No Captions Yet' },
  'empty.captions.body': {
    ar: 'أضف كابشن يدوياً أو فرّغ الصوت تلقائياً على الجهاز.',
    en: 'Add captions manually or transcribe audio on-device.',
  },
  'empty.search.title': { ar: 'لا نتائج مطابقة', en: 'No Matching Results' },
  'empty.search.body': {
    ar: 'جرّب كلمة أخرى بالعربية أو الإنجليزية، أو امسح التصفية.',
    en: 'Try another word in Arabic or English, or clear the filter.',
  },
  'empty.recent.title': { ar: 'لا عناصر أخيرة', en: 'Nothing Recent' },
  'empty.recent.body': {
    ar: 'العناصر التي تستخدمها ستظهر هنا للوصول السريع.',
    en: 'Items you use will appear here for quick access.',
  },

  // ---- friendly errors 5.5 ----
  'error.exportFailed': {
    ar: 'فشل التصدير — تحقق من مساحة القرص وصيغة الإخراج ثم حاول مجدداً.',
    en: 'Export failed — check disk space and the output format, then try again.',
  },
  'error.diskFull': {
    ar: 'القرص ممتلئ تقريباً — حرّر مساحة ثم حاول مجدداً.',
    en: 'The disk is almost full — free some space and try again.',
  },
  'error.memory': {
    ar: 'نفدت الذاكرة أثناء العملية — أغلق التطبيقات الأخرى أو قلّل جودة المعاينة.',
    en: 'Ran out of memory during the operation — close other apps or lower preview quality.',
  },
  'error.decode': {
    ar: 'تعذّر فك ترميز هذا الملف — قد يكون تالفاً أو بصيغة غير مدعومة.',
    en: 'Could not decode this file — it may be damaged or in an unsupported format.',
  },
  'error.saveFailed': {
    ar: 'تعذّر حفظ المشروع — تحقق من المجلد والصلاحيات ثم حاول مجدداً.',
    en: 'Could not save the project — check the folder and permissions, then try again.',
  },

  // ---- project settings + bulk edit 5.9 ----
  'projectSettings.title': { ar: 'إعدادات المشروع', en: 'Project Settings' },
  'projectSettings.subtitle': {
    ar: 'الإعدادات الأساسية للمشروع والتسلسل الحالي: الأبعاد ومعدل الإطارات والصوت. تُطبق فوراً على المعاينة وقابلة للتراجع بخطوة واحدة.',
    en: 'Basic settings for the project and current sequence: dimensions, frame rate and audio. Applied to the preview immediately, undoable in one step.',
  },
  'projectSettings.projectName': { ar: 'اسم المشروع', en: 'Project name' },
  'projectSettings.sequenceName': { ar: 'اسم التسلسل', en: 'Sequence name' },
  'projectSettings.preset': { ar: 'قالب الأبعاد', en: 'Dimension preset' },
  'projectSettings.custom': { ar: 'مخصص', en: 'Custom' },
  'projectSettings.width': { ar: 'العرض (بكسل)', en: 'Width (px)' },
  'projectSettings.height': { ar: 'الارتفاع (بكسل)', en: 'Height (px)' },
  'projectSettings.fps': { ar: 'معدل الإطارات (fps)', en: 'Frame rate (fps)' },
  'projectSettings.sampleRate': { ar: 'معدل الصوت (Hz)', en: 'Audio sample rate (Hz)' },
  'projectSettings.background': { ar: 'لون خلفية التسلسل', en: 'Sequence background colour' },
  'projectSettings.fpsNote': {
    ar: 'تغيير معدل الإطارات يعيد توقيت المقاطع والكي‌فريمات والعلامات بنفس النسبة للحفاظ على التوقيت الزمني (تقريب لأقرب إطار). الكابشن بالملي‌ثانية فلا يتغير توقيته.',
    en: 'Changing the frame rate retimes clips, keyframes and markers by the same ratio to preserve wall-clock timing (rounded to the nearest frame). Captions are millisecond-based, so their timing is unchanged.',
  },
  'projectSettings.apply': { ar: 'تطبيق الإعدادات', en: 'Apply settings' },
  'projectSettings.cancel': { ar: 'إلغاء', en: 'Cancel' },
  'projectSettings.applied': { ar: 'طُبقت إعدادات المشروع', en: 'Project settings applied' },
  'projectSettings.open': { ar: 'إعدادات المشروع…', en: 'Project settings…' },
  'bulk.title': { ar: 'التعديل الجماعي', en: 'Bulk Edit' },
  'bulk.subtitle': {
    ar: 'عدّل خاصية مشتركة لكل العناصر المحددة بضغطة واحدة وبتراجع واحد. تُطبق فقط على العناصر التي تنطبق عليها، وعناصر المسارات المقفلة تُستثنى.',
    en: 'Change a shared property for all selected elements in one click and one undo step. Applies only where relevant; clips on locked tracks are excluded.',
  },
  'bulk.mixed': { ar: 'قيم مختلفة', en: 'Mixed values' },
  'bulk.opacity': { ar: 'الشفافية 0–1', en: 'Opacity 0–1' },
  'bulk.scale': { ar: 'المقياس', en: 'Scale' },
  'bulk.gainDb': { ar: 'مستوى الصوت dB', en: 'Audio level dB' },
  'bulk.muted': { ar: 'كتم الصوت', en: 'Mute audio' },
  'bulk.speed': { ar: 'السرعة ×', en: 'Speed ×' },
  'bulk.enabled': { ar: 'تفعيل العناصر', en: 'Enable elements' },
  'bulk.brightness': { ar: 'السطوع -1..1', en: 'Brightness -1..1' },
  'bulk.contrast': { ar: 'التباين 0..2', en: 'Contrast 0..2' },
  'bulk.saturation': { ar: 'التشبع 0..2', en: 'Saturation 0..2' },
  'bulk.applyToAll': { ar: 'تطبيق على الكل', en: 'Apply to all' },
  'bulk.copyFromFirst': {
    ar: 'نسخ خصائص الأول إلى الباقين',
    en: 'Copy first element’s properties to the rest',
  },
  'bulk.keyframeNote': {
    ar: 'الخصائص ذات الكي‌فريم تبقى متحركة بالكي‌فريم؛ التعديل الجماعي يغيّر القيمة الثابتة فقط.',
    en: 'Keyframed properties stay animated by their keyframes; bulk edit changes the static value only.',
  },
};

/** All dictionary keys, in definition order. */
export const UI54_KEYS: readonly string[] = Object.keys(UI54_STRINGS);

/** Translate a key; falls back to Arabic, then to the key itself. */
export function t54(locale: Ui54Locale, key: string): string {
  const entry = UI54_STRINGS[key];
  if (!entry) return key;
  return entry[locale] ?? entry.ar;
}

/** Keys missing (or empty) in the given locale — must be empty. */
export function missingUi54Keys(locale: Ui54Locale): string[] {
  const missing: string[] = [];
  for (const key of UI54_KEYS) {
    const entry = UI54_STRINGS[key];
    if (!entry || !entry[locale] || !entry[locale].trim()) missing.push(key);
  }
  return missing;
}

/** Document direction for a locale. */
export function localeDir(locale: Ui54Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/** Parse a stored locale value; anything unknown becomes Arabic (default). */
export function parseUi54Locale(raw: unknown): Ui54Locale {
  return raw === 'en' ? 'en' : 'ar';
}

/** The opposite locale (used by the language toggle button). */
export function otherLocale(locale: Ui54Locale): Ui54Locale {
  return locale === 'ar' ? 'en' : 'ar';
}

const FRIENDLY_PATTERNS: readonly [RegExp, string][] = [
  [/not found|غير موجود|لا يوجد|missing/i, 'error.notFound'],
  [/offline|غير متصل|not online|not connected/i, 'error.offline'],
  [/unsupported|غير مدعوم|not supported/i, 'error.unsupported'],
  [/invalid|غير صالح|not valid|validation/i, 'error.invalid'],
  [/permission|denied|إذن|ممنوع|EACCES/i, 'error.permission'],
  [/locked|مقفل|مقفول|read-only/i, 'error.locked'],
  [/no .*selected|لا شيء محدد|حدّد مقطع|nothing selected|no clip/i, 'error.noSelection'],
  [/export|تصدير|render failed/i, 'error.exportFailed'],
  [/no space|disk full|ENOSPC|القرص ممتلئ/i, 'error.diskFull'],
  [/out of memory|OOM|الذاكرة/i, 'error.memory'],
  [/decode|codec|فك ترميز|corrupt/i, 'error.decode'],
  [/save failed|تعذّر الحفظ|could not save/i, 'error.saveFailed'],
];

/**
 * Map a raw (often English/engine) error message to a friendly bilingual
 * sentence. Returns the generic message when nothing matches; the raw
 * text is never shown bare to the user, but callers may still log it.
 */
export function friendlyError54(locale: Ui54Locale, message: string): string {
  for (const [pattern, key] of FRIENDLY_PATTERNS) {
    if (pattern.test(message)) return t54(locale, key);
  }
  const trimmed = message.trim();
  if (!trimmed) return t54(locale, 'error.generic');
  // Short, already-Arabic messages are readable as-is; prefix them so the
  // user knows the operation failed. Long/technical text gets the generic
  // sentence instead of a raw dump.
  if (/[\u0600-\u06FF]/.test(trimmed) && trimmed.length <= 120) {
    return t54(locale, 'error.prefix') + trimmed;
  }
  return t54(locale, 'error.generic');
}

/** Translate with {name} placeholders filled from `vars` (5.5). */
export function formatUi54(
  locale: Ui54Locale, key: string, vars: Record<string, string | number>,
): string {
  return t54(locale, key).replace(/\{(\w+)\}/g, (m, name: string) =>
    name in vars ? String(vars[name]) : m);
}

// ------------------------------------------------------------ UI motion 5.5
/** localStorage key for the UI-motion preference (not part of Preferences). */
export const UI55_MOTION_KEY = 'youspro.motion.v55';

/**
 * UI-motion preference. 'auto' follows the OS prefers-reduced-motion
 * setting; 'reduce' forces instant transitions; 'full' forces the light
 * premium transitions. This only ever affects chrome animation — preview
 * rendering and export are never touched.
 */
export type MotionPreference55 = 'auto' | 'reduce' | 'full';

export function parseMotionPreference55(raw: unknown): MotionPreference55 {
  return raw === 'reduce' || raw === 'full' ? raw : 'auto';
}

/** True when UI motion should be reduced for this preference + OS setting. */
export function resolveReducedMotion55(
  pref: MotionPreference55, systemPrefersReduced: boolean,
): boolean {
  if (pref === 'reduce') return true;
  if (pref === 'full') return false;
  return systemPrefersReduced;
}

/** Transition duration (ms) for a chrome animation under this preference. */
export function motionDuration55(
  pref: MotionPreference55, systemPrefersReduced: boolean, baseMs: number,
): number {
  return resolveReducedMotion55(pref, systemPrefersReduced) ? 0 : baseMs;
}

/** CSS class Lane A styles for reduced motion (documented for styles.css). */
export const REDUCED_MOTION_CLASS55 = 'ui55-reduced-motion';

/**
 * Read the effective reduced-motion state in the renderer. Safe in Node
 * (no window/localStorage/matchMedia → false). Never throws.
 */
export function currentReducedMotion55(): boolean {
  try {
    const pref = parseMotionPreference55(
      window.localStorage.getItem(UI55_MOTION_KEY));
    const system = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return resolveReducedMotion55(pref, system);
  } catch {
    return false;
  }
}
