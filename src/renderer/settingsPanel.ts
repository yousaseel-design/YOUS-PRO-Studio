// Phase 6 renderer: settings drawer — autosave interval, UI scale, reduce
// motion, workspace management, panel visibility, shortcut remapping with
// conflict detection, proxy/analysis cache management, diagnostics
// (ffmpeg state/version/source, honest update state, redacted log export),
// and settings import/export. Every control is wired to a real effect via
// the host (preferences update or main-process IPC); nothing is decorative.
import {
  PANEL_IDS, WORKSPACE_PRESETS, applyUserWorkspace,
  deleteUserWorkspace, resetWorkspaceLayout, saveUserWorkspace,
  withPanelVisibility,
  type PanelId, type Preferences,
} from '../core/preferences.js';
import {
  COMMAND_DEFINITIONS, assignShortcut, bindingFromEvent, effectiveBinding,
  formatBinding,
} from '../core/commands.js';
import type {
  CacheStats, DiagnosticsInfo, YousDesktopApi,
} from '../shared/ipc.js';
import { el, panelButton } from './panelContext.js';
import { PANEL_NAMES_AR } from './workspace.js';

export interface SettingsHost {
  getPreferences(): Preferences;
  updatePreferences(prefs: Preferences, announce?: string): void;
  executeCommand(id: string): void;
  status(message: string, isError?: boolean): void;
  yous: YousDesktopApi | undefined;
  /** Recent status lines for the redacted diagnostic log. */
  logLines(): string[];
  /** Clear the in-memory waveform cache; returns entries removed. */
  clearWaveformCache(): number;
  /** 5.2 extra sections (custom FFmpeg + transcription). */
  extraSections?: () => HTMLElement[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ج.ب`;
}

const SOURCE_AR: Record<DiagnosticsInfo['ffmpeg']['source'], string> = {
  custom: 'مخصص اختاره المستخدم',
  bundled: 'مضمّن مع التطبيق',
  path: 'من PATH النظام',
  missing: 'غير موجود',
};

export class SettingsPanel {
  private capturingCommandId: string | null = null;
  private captureListener: ((ev: KeyboardEvent) => void) | null = null;
  private renderToken = 0;

  constructor(
    private readonly body: HTMLElement,
    private readonly host: SettingsHost,
  ) {}

  /** True while waiting for a key press to assign as a shortcut. */
  get capturing(): boolean {
    return this.capturingCommandId !== null;
  }

  render(focusSection?: 'shortcuts'): void {
    const token = ++this.renderToken;
    const prefs = this.host.getPreferences();
    this.body.replaceChildren();
    const grid = el('div', 'settings-grid');
    grid.append(
      this.generalSection(prefs),
      this.engineSection(prefs, token),
      this.workspaceSection(prefs),
      this.cacheSection(token),
      this.diagnosticsSection(token),
      ...(this.host.extraSections?.() ?? []),
    );
    const shortcuts = this.shortcutsSection(prefs);
    shortcuts.id = 'settings-shortcuts';
    this.body.append(grid, shortcuts);
    if (focusSection === 'shortcuts') {
      shortcuts.scrollIntoView({ block: 'start' });
      shortcuts.querySelector<HTMLElement>('h3')?.focus?.();
    }
  }

  private section(title: string): { section: HTMLElement } {
    const section = el('section', 'settings-section');
    section.setAttribute('aria-label', title);
    const heading = el('h3', undefined, title);
    heading.tabIndex = -1;
    section.append(heading);
    return { section };
  }

  private update(prefs: Preferences, announce?: string, rerender = true): void {
    this.host.updatePreferences(prefs, announce);
    if (rerender) this.render();
  }

  // ------------------------------------------------- 6.0 hybrid engine
  private engineSection(prefs: Preferences, token: number): HTMLElement {
    const { section } = this.section('محرك المعالجة الهجين 6.0');
    const eng = prefs.engine60;
    const field = (labelText: string, control: HTMLElement, hint?: string) => {
      const wrap = el('div', 'field');
      const label = el('label', undefined, labelText);
      if (control.id) label.htmlFor = control.id;
      wrap.append(label, control);
      if (hint) wrap.append(el('p', 'hint', hint));
      return wrap;
    };
    const apply = (patch: Partial<Preferences['engine60']>) => {
      const next: Preferences = {
        ...this.host.getPreferences(),
        engine60: { ...this.host.getPreferences().engine60, ...patch },
      };
      this.update(next, 'حُدّثت إعدادات المحرك');
    };
    const mode = el('select'); mode.id = 'settings-engine-mode';
    for (const [value, label] of [
      ['auto', 'تلقائي (Auto)'], ['cpu-only', 'المعالج فقط (CPU Only)'],
      ['gpu-preferred', 'تفضيل GPU'], ['gpu-only', 'GPU فقط (يفشل صراحة بلا عتاد)'],
    ] as const) {
      const opt = el('option', undefined, label); opt.value = value;
      if (eng.mode === value) opt.selected = true;
      mode.append(opt);
    }
    mode.addEventListener('change', () =>
      apply({ mode: mode.value as Preferences['engine60']['mode'] }));
    section.append(field('وضع المعالجة', mode,
      'يوجّه المعاينة (WebGL2/Canvas2D) وترميز التصدير (مشفّر عتادي مثبت بالفحص أو برمجي). وضع CPU Only للمعاينة يسري بعد إعادة فتح البرنامج.'));
    const threads = el('select'); threads.id = 'settings-engine-threads';
    for (const [value, label] of [
      [0, 'تلقائي (كل الأنوية)'], [1, 'خيط واحد'], [2, 'خيطان'],
      [4, '4 خيوط'], [8, '8 خيوط'], [16, '16 خيطاً'],
    ] as const) {
      const opt = el('option', undefined, label); opt.value = String(value);
      if (eng.threads === value) opt.selected = true;
      threads.append(opt);
    }
    threads.addEventListener('change', () => apply({ threads: Number(threads.value) }));
    section.append(field('خيوط المحرك الأصلي', threads));
    const enhance = el('select'); enhance.id = 'settings-engine-enhance';
    for (const [value, label] of [
      ['none', 'بلا تحسين'], ['sharpen', 'حدة (Sharpen) بالمحرك الأصلي'],
      ['denoise', 'تنعيم ضوضاء بالمحرك الأصلي'],
    ] as const) {
      const opt = el('option', undefined, label); opt.value = value;
      if (eng.nativeEnhance === value) opt.selected = true;
      enhance.append(opt);
    }
    enhance.addEventListener('change', () =>
      apply({ nativeEnhance: enhance.value as Preferences['engine60']['nativeEnhance'] }));
    section.append(field('تحسين إطارات التصدير', enhance,
      'يعالج كل إطار تصدير في نواة C++ قبل الترميز؛ بلا محرك أصلي يفشل التصدير صراحة بدل التجاهل.'));
    const info = el('p', 'hint', 'جارٍ فحص المحرك والعتاد…');
    info.id = 'settings-engine-info';
    section.append(info);
    const benchOut = el('p', 'hint', '');
    benchOut.id = 'settings-engine-bench-out';
    const benchBtn = panelButton('قياس أداء المحرك (1080p)',
      'تشغيل Benchmark حقيقي في نواة C++: 60 إطاراً', () => {
        const yous = this.host.yous;
        if (!yous?.engineBench) {
          benchOut.textContent = 'المحرك الأصلي غير متاح في هذه النسخة (HTML بلا نواة C++).';
          return;
        }
        benchOut.textContent = 'جارٍ القياس…';
        void (async () => {
          try {
            const one = await yous.engineBench(1920, 1080, 60, 1);
            const many = await yous.engineBench(1920, 1080, 60, eng.threads);
            benchOut.textContent =
              `1080p لون: خيط واحد ${one.fps.toFixed(1)} إطار/ث (${one.ms.toFixed(0)}ms) · ` +
              `متعدد ${many.fps.toFixed(1)} إطار/ث (${many.ms.toFixed(0)}ms) · SIMD: ${many.simd || 'scalar'}`;
          } catch (err) {
            benchOut.textContent = `تعذر القياس: ${err instanceof Error ? err.message : String(err)}`;
          }
        })();
      });
    section.append(benchBtn, benchOut);
    const yous = this.host.yous;
    if (yous?.engineInfo) {
      void yous.engineInfo().then((r) => {
        if (token !== this.renderToken) return;
        info.textContent = r.nativeAvailable
          ? `المحرك الأصلي ${r.nativeVersion ?? ''} · ${r.cpuThreads} خيط · SIMD: ${r.simd.join(', ') || 'scalar'} · ` +
            `مشفّرات عتادية مدرجة: ${r.hwEncoders.join(', ') || 'لا شيء'} · مثبتة بالفحص: ${r.hwEncoderProven.join(', ') || 'لا شيء بعد'} · ${r.platform}/${r.arch}`
          : `المحرك الأصلي غير متاح: ${r.error ?? 'غير معروف'} · مشفّرات مدرجة: ${r.hwEncoders.join(', ') || 'لا شيء'}`;
      }).catch(() => { info.textContent = 'تعذر فحص المحرك.'; });
    } else {
      info.textContent = 'نسخة HTML: لا نواة C++ ولا ترميز عتادي؛ المعاينة WebGL2/Canvas2D فقط.';
    }
    return section;
  }

  // ------------------------------------------------------------- general
  private generalSection(prefs: Preferences): HTMLElement {
    const { section } = this.section('عام');
    const autosaveField = el('div', 'field');
    const autosaveLabel = el('label', undefined, 'حفظ تلقائي (لقطة استرداد)');
    autosaveLabel.htmlFor = 'settings-autosave';
    const autosave = el('select');
    autosave.id = 'settings-autosave';
    const options: [number, string][] = [
      [0, 'معطّل'], [10, 'كل 10 ثوانٍ'], [30, 'كل 30 ثانية'],
      [60, 'كل دقيقة'], [120, 'كل دقيقتين'], [300, 'كل 5 دقائق'],
    ];
    for (const [value, text] of options) {
      const opt = el('option', undefined, text);
      opt.value = String(value);
      autosave.append(opt);
    }
    if (!options.some(([v]) => v === prefs.autosaveIntervalSec)) {
      const opt = el('option', undefined, `كل ${prefs.autosaveIntervalSec} ثانية`);
      opt.value = String(prefs.autosaveIntervalSec);
      autosave.append(opt);
    }
    autosave.value = String(prefs.autosaveIntervalSec);
    autosave.addEventListener('change', () => {
      const next = { ...this.host.getPreferences(), autosaveIntervalSec: Number(autosave.value) };
      this.update(next, autosave.value === '0'
        ? 'عُطّل الحفظ التلقائي'
        : `الحفظ التلقائي كل ${autosave.value} ثانية`, false);
    });
    autosaveField.append(autosaveLabel, autosave);
    section.append(autosaveField);
    section.append(el('p', 'hint',
      'تُكتب لقطة استرداد للمشروع غير المحفوظ بهذه الفترة، وتُعرض عند بدء التشغيل التالي.'));

    const scaleField = el('div', 'field');
    const scaleLabel = el('label', undefined,
      `مقياس الواجهة: ${Math.round(prefs.uiScale * 100)}٪`);
    scaleLabel.htmlFor = 'settings-ui-scale';
    const scale = el('input');
    scale.id = 'settings-ui-scale';
    scale.type = 'range';
    scale.min = '80';
    scale.max = '150';
    scale.step = '5';
    scale.value = String(Math.round(prefs.uiScale * 100));
    scale.setAttribute('aria-label', 'مقياس واجهة المستخدم');
    scale.addEventListener('input', () => {
      scaleLabel.textContent = `مقياس الواجهة: ${scale.value}٪`;
      // Live-apply without re-rendering the panel under the user's pointer.
      this.host.updatePreferences({
        ...this.host.getPreferences(), uiScale: Number(scale.value) / 100,
      });
    });
    scale.addEventListener('change', () => this.render());
    scaleField.append(scaleLabel, scale);
    section.append(scaleField);

    const motionLabel = el('label', 'check-label');
    const motion = el('input');
    motion.type = 'checkbox';
    motion.checked = prefs.reduceMotion;
    motion.addEventListener('change', () => {
      this.update(
        { ...this.host.getPreferences(), reduceMotion: motion.checked },
        motion.checked ? 'تقليل الحركة مفعّل' : 'تقليل الحركة معطّل',
        false,
      );
    });
    motionLabel.append(motion, document.createTextNode('تقليل حركة الواجهة'));
    section.append(motionLabel);
    section.append(el('p', 'hint',
      'يُحترم أيضاً إعداد نظام التشغيل prefers-reduced-motion تلقائياً.'));

    // 5.3: diagnostic log level.
    const logField = el('div', 'field');
    const logLabel = el('label', undefined, 'مستوى سجل التشخيص');
    logLabel.htmlFor = 'settings-log-level';
    const logSelect = el('select');
    logSelect.id = 'settings-log-level';
    for (const [value, text] of [
      ['debug', 'تصحيح (الأكثر تفصيلاً)'], ['info', 'معلومات'],
      ['warn', 'تحذيرات فقط'], ['error', 'أخطاء فقط'],
    ] as const) {
      const opt = el('option', undefined, text);
      opt.value = value;
      logSelect.append(opt);
    }
    logSelect.value = prefs.logLevel ?? 'info';
    logSelect.addEventListener('change', () => {
      this.update(
        { ...this.host.getPreferences(), logLevel: logSelect.value as Preferences['logLevel'] },
        `مستوى السجل: ${logSelect.value}`, false,
      );
    });
    logField.append(logLabel, logSelect);
    section.append(logField);

    const actions = el('div', 'panel-actions');
    const importBtn = panelButton('استيراد إعدادات JSON', 'استيراد ملف إعدادات عبر حوار النظام', () => {
      void this.importSettings();
    });
    const exportBtn = panelButton('تصدير إعدادات JSON', 'تصدير الإعدادات الحالية إلى ملف JSON', () => {
      void this.exportSettings();
    });
    if (!this.host.yous) {
      importBtn.disabled = true;
      exportBtn.disabled = true;
      importBtn.title = exportBtn.title = 'يحتاج تطبيق Electron';
    }
    actions.append(importBtn, exportBtn);
    section.append(actions);
    if (!this.host.yous) {
      section.append(el('p', 'hint',
        'وضع المتصفح: تُحفظ الإعدادات محلياً في المتصفح؛ الاستيراد/التصدير والتشخيصات تحتاج Electron.'));
    }
    return section;
  }

  private async importSettings(): Promise<void> {
    if (!this.host.yous) return;
    try {
      const result = await this.host.yous.importSettings();
      if (result.canceled || !result.preferences) return;
      this.update(result.preferences, `استُوردت الإعدادات من ${result.fileName ?? 'ملف'}`);
    } catch (e) {
      this.host.status(
        `فشل استيراد الإعدادات: ${e instanceof Error ? e.message : String(e)}`, true,
      );
    }
  }

  private async exportSettings(): Promise<void> {
    if (!this.host.yous) return;
    try {
      const result = await this.host.yous.exportSettings(this.host.getPreferences());
      if (!result.canceled) {
        this.host.status(`صُدّرت الإعدادات إلى ${result.fileName ?? 'ملف JSON'}`);
      }
    } catch (e) {
      this.host.status(
        `فشل تصدير الإعدادات: ${e instanceof Error ? e.message : String(e)}`, true,
      );
    }
  }

  // ------------------------------------------------------------- workspace
  private workspaceSection(prefs: Preferences): HTMLElement {
    const { section } = this.section('مساحات العمل واللوحات');
    const activeName = prefs.activeWorkspace === 'custom'
      ? 'تخطيط مخصص'
      : prefs.activeWorkspace.startsWith('user:')
        ? `«${prefs.activeWorkspace.slice(5)}»`
        : WORKSPACE_PRESETS.find((p) => p.id === prefs.activeWorkspace)?.nameAr
          ?? prefs.activeWorkspace;
    section.append(el('p', 'hint', `المساحة الحالية: ${activeName}`));

    const presetRow = el('div', 'panel-actions');
    presetRow.setAttribute('role', 'group');
    presetRow.setAttribute('aria-label', 'مساحات جاهزة');
    for (const preset of WORKSPACE_PRESETS) {
      const btn = panelButton(preset.nameAr, `مساحة ${preset.nameAr}`, () => {
        this.host.executeCommand(`workspace.${preset.id}`);
        this.render();
      });
      const active = prefs.activeWorkspace === preset.id;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
      presetRow.append(btn);
    }
    presetRow.append(panelButton('إعادة ضبط الافتراضي', 'العودة لتخطيط مساحة المونتاج الافتراضي', () => {
      this.update(resetWorkspaceLayout(this.host.getPreferences()), 'أُعيد ضبط التخطيط الافتراضي');
    }));
    section.append(presetRow);

    const saveRow = el('div', 'settings-inline');
    const nameInput = el('input');
    nameInput.type = 'text';
    nameInput.placeholder = 'اسم مساحتي…';
    nameInput.maxLength = 40;
    nameInput.setAttribute('aria-label', 'اسم مساحة العمل الجديدة');
    saveRow.append(nameInput, panelButton('حفظ التخطيط الحالي', 'حفظ ترتيب وأحجام اللوحات الحالية كمساحة مستخدم', () => {
      try {
        this.update(
          saveUserWorkspace(this.host.getPreferences(), nameInput.value),
          `حُفظت مساحة «${nameInput.value.trim()}»`,
        );
      } catch (e) {
        this.host.status(e instanceof Error ? e.message : String(e), true);
      }
    }));
    section.append(saveRow);

    if (prefs.userWorkspaces.length === 0) {
      section.append(el('p', 'hint', 'لا مساحات مستخدم محفوظة بعد.'));
    }
    for (const ws of prefs.userWorkspaces) {
      const row = el('div', 'settings-inline');
      row.append(el('span', 'settings-grow', ws.name));
      row.append(panelButton('تطبيق', `تطبيق مساحة «${ws.name}»`, () => {
        try {
          this.update(
            applyUserWorkspace(this.host.getPreferences(), ws.name),
            `مساحة «${ws.name}»`,
          );
        } catch (e) {
          this.host.status(e instanceof Error ? e.message : String(e), true);
        }
      }));
      row.append(panelButton('حذف', `حذف مساحة «${ws.name}»`, () => {
        try {
          this.update(
            deleteUserWorkspace(this.host.getPreferences(), ws.name),
            `حُذفت مساحة «${ws.name}»`,
          );
        } catch (e) {
          this.host.status(e instanceof Error ? e.message : String(e), true);
        }
      }));
      section.append(row);
    }

    const panelsHeading = el('h4', undefined, 'إظهار اللوحات');
    section.append(panelsHeading);
    const checks = el('div', 'settings-checks');
    for (const panel of PANEL_IDS) {
      const label = el('label', 'check-label');
      const check = el('input');
      check.type = 'checkbox';
      check.checked = prefs.layout.panels[panel];
      check.addEventListener('change', () => {
        try {
          this.update(withPanelVisibility(
            this.host.getPreferences(), panel as PanelId, check.checked,
          ), undefined, false);
        } catch (e) {
          this.host.status(e instanceof Error ? e.message : String(e), true);
          this.render();
        }
      });
      label.append(check, document.createTextNode(PANEL_NAMES_AR[panel]));
      checks.append(label);
    }
    section.append(checks);
    section.append(el('p', 'hint',
      'اسحب الفواصل بين اللوحات أو ركّز عليها واستخدم الأسهم لتغيير الأحجام.'));
    return section;
  }

  // ------------------------------------------------------------- cache
  private cacheSection(token: number): HTMLElement {
    const { section } = this.section('ذاكرة التخزين المؤقت');
    const statsLine = el('p', 'hint', this.host.yous
      ? 'جارٍ حساب حجم الكاش…'
      : 'إدارة الكاش تحتاج تطبيق Electron.');
    statsLine.setAttribute('role', 'status');
    section.append(statsLine);
    const actions = el('div', 'panel-actions');
    const clearProxy = panelButton('مسح النسخ الخفيفة المخزنة (بروكسي)', 'حذف النسخ الخفيفة المخزنة (المهام الجارية محمية)', () => {
      void this.clearCache('proxy', token);
    });
    const clearAnalysis = panelButton('مسح كاش التحليل', 'حذف ملفات تحليل الحركة/الصوت المؤقتة', () => {
      void this.clearCache('analysis', token);
    });
    const clearWave = panelButton('مسح موجات الذاكرة', 'إفراغ أشكال الموجات المحسوبة في ذاكرة الواجهة', () => {
      const removed = this.host.clearWaveformCache();
      this.host.status(`مُسحت ${removed} موجة من الذاكرة`);
    });
    if (!this.host.yous) {
      clearProxy.disabled = true;
      clearAnalysis.disabled = true;
      clearProxy.title = clearAnalysis.title = 'يحتاج تطبيق Electron';
    }
    actions.append(clearProxy, clearAnalysis, clearWave);
    section.append(actions);
    if (this.host.yous) {
      void this.host.yous.cacheStats().then((stats) => {
        if (token !== this.renderToken) return;
        statsLine.textContent = this.cacheText(stats);
      }).catch((e: unknown) => {
        if (token !== this.renderToken) return;
        statsLine.textContent = `تعذر قراءة حجم الكاش: ${e instanceof Error ? e.message : String(e)}`;
      });
    }
    return section;
  }

  private cacheText(stats: CacheStats): string {
    return `البروكسي: ${stats.proxy.files} ملف (${formatBytes(stats.proxy.bytes)})`
      + ` · التحليل: ${stats.analysis.files} ملف (${formatBytes(stats.analysis.bytes)})`;
  }

  private async clearCache(target: 'proxy' | 'analysis', token: number): Promise<void> {
    if (!this.host.yous) return;
    try {
      const result = await this.host.yous.clearCache(target);
      this.host.status(
        `مُسح كاش ${target === 'proxy' ? 'البروكسي' : 'التحليل'} (${result.removedFiles} ملف) — ${this.cacheText(result.stats)}`,
      );
      if (token === this.renderToken) this.render();
    } catch (e) {
      this.host.status(
        `فشل مسح الكاش: ${e instanceof Error ? e.message : String(e)}`, true,
      );
    }
  }

  // ------------------------------------------------------------- diagnostics
  private diagnosticsSection(token: number): HTMLElement {
    const { section } = this.section('التشخيصات والتحديث');
    const body = el('div', 'diagnostics-body');
    body.setAttribute('role', 'status');
    body.append(el('p', 'hint', this.host.yous
      ? 'جارٍ فحص ffmpeg والإصدارات…'
      : 'التشخيصات تحتاج تطبيق Electron.'));
    section.append(body);
    const actions = el('div', 'panel-actions');
    const refresh = panelButton('تحديث الفحص', 'إعادة فحص ffmpeg وحجم الكاش', () => this.render());
    const exportLog = panelButton('تصدير سجل تشخيص منقّح', 'ملف نصي بلا مسارات خاصة أو أسرار', () => {
      void this.exportLog();
    });
    if (!this.host.yous) {
      refresh.disabled = true;
      exportLog.disabled = true;
      refresh.title = exportLog.title = 'يحتاج تطبيق Electron';
    }
    actions.append(refresh, exportLog);
    section.append(actions);
    if (this.host.yous) {
      void this.host.yous.getDiagnostics().then((info) => {
        if (token !== this.renderToken) return;
        body.replaceChildren();
        const rows: [string, string][] = [
          ['إصدار التطبيق', info.appVersion],
          ['النظام', `${info.platform} / ${info.arch}`],
          ['Electron / Chrome / Node',
            `${info.electronVersion} / ${info.chromeVersion} / ${info.nodeVersion}`],
          ['ffmpeg', info.ffmpeg.available
            ? `${info.ffmpeg.version ?? 'إصدار غير معروف'} — ${SOURCE_AR[info.ffmpeg.source]}`
            : `غير متاح — ${SOURCE_AR[info.ffmpeg.source]}`],
          ['ffprobe', info.ffprobe.available
            ? `${info.ffprobe.version ?? 'إصدار غير معروف'} — ${SOURCE_AR[info.ffprobe.source]}`
            : `غير متاح — ${SOURCE_AR[info.ffprobe.source]}`],
          ['الكاش', this.cacheText(info.cache)],
          ['التحديث', info.update.messageAr],
        ];
        for (const [key, value] of rows) {
          const row = el('div', 'kv');
          row.append(el('span', undefined, key), el('b', undefined, value));
          body.append(row);
        }
      }).catch((e: unknown) => {
        if (token !== this.renderToken) return;
        body.replaceChildren(el('p', 'hint',
          `تعذر جلب التشخيصات: ${e instanceof Error ? e.message : String(e)}`));
      });
    }
    return section;
  }

  private async exportLog(): Promise<void> {
    if (!this.host.yous) return;
    try {
      const result = await this.host.yous.exportDiagnosticLog(this.host.logLines());
      if (!result.canceled) {
        this.host.status(`صُدّر سجل التشخيص المنقّح إلى ${result.fileName ?? 'ملف'}`);
      }
    } catch (e) {
      this.host.status(
        `فشل تصدير سجل التشخيص: ${e instanceof Error ? e.message : String(e)}`, true,
      );
    }
  }

  // ------------------------------------------------------------- shortcuts
  private shortcutsSection(prefs: Preferences): HTMLElement {
    const { section } = this.section('الاختصارات');
    section.append(el('p', 'hint',
      'انقر «تعيين» ثم اضغط المفاتيح المطلوبة. التعارضات تُرفض مع ذكر الأمر المتعارض، وEscape يلغي التعيين.'));
    const resetAll = panelButton('استعادة كل الافتراضيات', 'حذف كل تعيينات الاختصارات المخصصة', () => {
      this.update(
        { ...this.host.getPreferences(), shortcuts: {} },
        'استُعيدت الاختصارات الافتراضية',
      );
    });
    const actions = el('div', 'panel-actions');
    actions.append(resetAll);
    section.append(actions);

    const list = el('div', 'shortcut-list');
    let lastCategory = '';
    for (const def of COMMAND_DEFINITIONS) {
      if (def.categoryAr !== lastCategory) {
        lastCategory = def.categoryAr;
        list.append(el('h4', 'shortcut-category', lastCategory));
      }
      const row = el('div', 'shortcut-row');
      const effective = effectiveBinding(def, prefs.shortcuts);
      const overridden = def.id in prefs.shortcuts;
      row.append(el('span', 'settings-grow',
        `${def.titleAr}${overridden ? ' (مخصص)' : ''}`));
      const bindingLabel = el('kbd', 'shortcut-binding', formatBinding(effective));
      bindingLabel.dir = 'ltr';
      bindingLabel.setAttribute('aria-label',
        `الاختصار الحالي: ${formatBinding(effective)}`);
      row.append(bindingLabel);
      const capturing = this.capturingCommandId === def.id;
      const assignBtn = panelButton(
        capturing ? 'اضغط المفاتيح…' : 'تعيين',
        `تعيين اختصار جديد لـ«${def.titleAr}»`,
        () => this.startCapture(def.id),
      );
      assignBtn.setAttribute('aria-pressed', String(capturing));
      row.append(assignBtn);
      const clearBtn = panelButton('إلغاء', `إلغاء اختصار «${def.titleAr}»`, () => {
        this.applyShortcut(def.id, null);
      });
      clearBtn.disabled = effective === null;
      row.append(clearBtn);
      if (overridden) {
        row.append(panelButton('افتراضي', `استعادة افتراضي «${def.titleAr}»`, () => {
          const next = { ...this.host.getPreferences() };
          const shortcuts = { ...next.shortcuts };
          delete shortcuts[def.id];
          this.update({ ...next, shortcuts }, `استُعيد افتراضي «${def.titleAr}»`);
        }));
      }
      list.append(row);
    }
    section.append(list);
    return section;
  }

  private startCapture(commandId: string): void {
    this.stopCapture();
    this.capturingCommandId = commandId;
    this.captureListener = (ev: KeyboardEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        this.stopCapture();
        this.host.status('أُلغي تعيين الاختصار');
        this.render('shortcuts');
        return;
      }
      // Ignore modifier-only presses; wait for the actual key.
      if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight',
        'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight'].includes(ev.code)) {
        return;
      }
      const binding = bindingFromEvent(ev);
      this.stopCapture();
      this.applyShortcut(commandId, binding);
    };
    window.addEventListener('keydown', this.captureListener, true);
    this.render('shortcuts');
    this.host.status('اضغط تركيبة المفاتيح المطلوبة (Escape للإلغاء)');
  }

  private stopCapture(): void {
    if (this.captureListener) {
      window.removeEventListener('keydown', this.captureListener, true);
      this.captureListener = null;
    }
    this.capturingCommandId = null;
  }

  private applyShortcut(
    commandId: string,
    binding: ReturnType<typeof bindingFromEvent> | null,
  ): void {
    const prefs = this.host.getPreferences();
    try {
      const shortcuts = assignShortcut(
        COMMAND_DEFINITIONS, prefs.shortcuts, commandId, binding,
      );
      const def = COMMAND_DEFINITIONS.find((d) => d.id === commandId);
      this.update(
        { ...prefs, shortcuts },
        binding
          ? `اختصار «${def?.titleAr}» أصبح ${formatBinding(binding)}`
          : `أُلغي اختصار «${def?.titleAr}»`,
      );
    } catch (e) {
      this.host.status(e instanceof Error ? e.message : String(e), true);
      this.render('shortcuts');
    }
  }
}
