/**
 * Phase-5 captions workspace: cue list editing (add/delete/split/merge/
 * shift), burn-in style, SRT/VTT import/export through main dialogs.
 * Transcription is honestly absent: no local engine/model is bundled or
 * verified in this build, and no cloud service is contacted.
 */
import { clone, newId, type CaptionCue, type CaptionStyle } from '../core/model.js';
import {
  framesToMs, mergeCues, msToFrames, shiftCues, sortCues, splitCue,
} from '../core/captions.js';
import { setCaptionCues, setCaptionStyle } from '../core/timeline.js';
import {
  checkInput, el, numInput, panelButton, selectInput, type PanelHost,
} from './panelContext.js';

const fmtSec = (ms: number): string => (ms / 1000).toFixed(3);

export class CaptionsPanel {
  private selectedCueId: string | null = null;
  private shiftSec = 0.5;

  constructor(private root: HTMLElement, private host: PanelHost) {}

  private cues(): CaptionCue[] {
    return this.host.getSequence().captions.cues;
  }

  private applyCues(label: string, cues: CaptionCue[], coalesce?: string): boolean {
    try {
      const sorted = sortCues(cues);
      return this.host.run(label, (s) => setCaptionCues(s, sorted), coalesce);
    } catch (e) {
      this.host.status(e instanceof Error ? e.message : String(e), true);
      this.render();
      return false;
    }
  }

  render(): void {
    const root = this.root;
    if (root.contains(document.activeElement)
      && document.activeElement?.tagName === 'INPUT') return;
    root.replaceChildren();
    const seq = this.host.getSequence();
    const cues = seq.captions.cues;
    const style = seq.captions.style;
    const playheadMs = framesToMs(Math.max(0, this.host.playhead()), seq.fps);

    const head = el('div', 'motion-section');
    head.append(el('h3', undefined, `الكابشن (${cues.length} cue)`));
    const actions = el('div', 'panel-actions');
    actions.append(
      panelButton('+ cue عند المؤشر', 'إضافة كابشن مدته ثانيتان عند المؤشر', () => {
        const cue: CaptionCue = {
          id: newId(), startMs: playheadMs, endMs: playheadMs + 2000,
          text: 'نص الكابشن',
        };
        this.selectedCueId = cue.id;
        this.applyCues('إضافة كابشن', [...cues, cue]);
      }),
      panelButton('استيراد SRT/VTT', 'استيراد ملف ترجمة بتحقق صارم', () => {
        void this.importCaptions();
      }),
      panelButton('تصدير SRT', 'تصدير الكابشن ملف SRT', () => void this.exportCaptions('srt')),
      panelButton('تصدير VTT', 'تصدير الكابشن ملف WebVTT', () => void this.exportCaptions('vtt')),
    );
    head.append(actions);
    const shiftRow = el('div', 'panel-actions');
    shiftRow.append(
      numInput('إزاحة الكل (ثوانٍ)', this.shiftSec, '0.1',
        (v) => { this.shiftSec = v; }),
      panelButton('تطبيق الإزاحة', 'إزاحة كل الكيوهات بالمقدار (سالب للخلف)', () => {
        try {
          this.applyCues('إزاحة الكابشن',
            shiftCues(cues, Math.round(this.shiftSec * 1000), { clampToRange: true }));
        } catch (e) {
          this.host.status(e instanceof Error ? e.message : String(e), true);
        }
      }),
    );
    head.append(shiftRow);
    head.append(el('div', 'hint',
      'التفريغ الصوتي التلقائي غير مدمج في هذا البناء: لا محرك/نموذج محلي مرخّص ومختبَر متاح هنا، ' +
      'ولا يُرسل الصوت لأي خدمة سحابية. الكابشن اليدوي واستيراد SRT/VTT يعملان بالكامل.'));
    root.append(head);

    // Cue list
    const list = el('div', 'cue-list');
    if (cues.length === 0) {
      list.append(el('div', 'empty-note',
        'لا كيوهات بعد — أضف cue عند المؤشر أو استورد SRT/VTT.'));
    }
    for (const cue of cues) {
      const active = playheadMs >= cue.startMs && playheadMs < cue.endMs;
      const row = el('div', `cue-row${active ? ' active' : ''}`
        + `${cue.id === this.selectedCueId ? ' selected' : ''}`);
      const seek = panelButton('▶', 'نقل المؤشر لبداية الكيو', () => {
        this.selectedCueId = cue.id;
        this.host.setPlayhead(msToFrames(cue.startMs, seq.fps));
        this.host.refresh();
      });
      const start = el('input');
      start.type = 'number'; start.step = '0.1'; start.value = fmtSec(cue.startMs);
      start.title = 'البداية بالثواني';
      start.addEventListener('change', () => {
        const ms = Math.round(Number(start.value) * 1000);
        if (Number.isFinite(ms)) {
          this.applyCues('توقيت الكابشن',
            cues.map((c) => c.id === cue.id ? { ...c, startMs: ms } : c),
            `cue:${cue.id}:start`);
        }
      });
      const end = el('input');
      end.type = 'number'; end.step = '0.1'; end.value = fmtSec(cue.endMs);
      end.title = 'النهاية بالثواني';
      end.addEventListener('change', () => {
        const ms = Math.round(Number(end.value) * 1000);
        if (Number.isFinite(ms)) {
          this.applyCues('توقيت الكابشن',
            cues.map((c) => c.id === cue.id ? { ...c, endMs: ms } : c),
            `cue:${cue.id}:end`);
        }
      });
      const text = el('input');
      text.type = 'text'; text.value = cue.text.replace(/\n/g, ' ⏎ ');
      text.dir = 'auto';
      text.title = 'نص الكيو (⏎ لسطر جديد)';
      text.addEventListener('change', () => {
        const value = text.value.replace(/\s*⏎\s*/g, '\n').trim();
        if (value) {
          this.applyCues('نص الكابشن',
            cues.map((c) => c.id === cue.id ? { ...c, text: value } : c),
            `cue:${cue.id}:text`);
        }
      });
      text.addEventListener('focus', () => { this.selectedCueId = cue.id; });
      row.append(seek, start, end, text);
      row.append(
        panelButton('تقسيم', 'تقسيم الكيو عند المؤشر أو منتصفه', () => {
          const at = playheadMs > cue.startMs && playheadMs < cue.endMs
            ? playheadMs : Math.round((cue.startMs + cue.endMs) / 2);
          try {
            const [a, b] = splitCue(cue, at, { firstId: cue.id, secondId: newId() });
            this.applyCues('تقسيم كابشن',
              cues.flatMap((c) => c.id === cue.id ? [a, b] : [c]));
          } catch (e) {
            this.host.status(e instanceof Error ? e.message : String(e), true);
          }
        }),
        panelButton('دمج بالتالي', 'دمج الكيو مع الذي يليه', () => {
          const index = cues.findIndex((c) => c.id === cue.id);
          const next = cues[index + 1];
          if (!next) { this.host.status('لا كيو تالٍ للدمج', true); return; }
          try {
            const merged = mergeCues([cue, next], { id: cue.id, separator: '\n' });
            this.applyCues('دمج كابشن',
              cues.filter((c) => c.id !== cue.id && c.id !== next.id).concat(merged));
          } catch (e) {
            this.host.status(e instanceof Error ? e.message : String(e), true);
          }
        }),
        panelButton('حذف', 'حذف الكيو', () => {
          this.applyCues('حذف كابشن', cues.filter((c) => c.id !== cue.id));
        }),
      );
      list.append(row);
    }
    root.append(list);

    // Style
    const styleSection = el('div', 'motion-section');
    styleSection.append(el('h3', undefined, 'نمط الحرق في الفيديو'));
    const applyStyle = (patch: Partial<CaptionStyle>, coalesce?: string) =>
      this.host.run('نمط الكابشن',
        (s) => setCaptionStyle(s, { ...clone(style), ...patch }), coalesce);
    const grid = el('div', 'field-grid');
    const colorWrap = (label: string, value: string,
      onValue: (v: string) => void): HTMLElement => {
      const wrap = el('div', 'field');
      const input = el('input');
      input.type = 'color';
      input.value = value;
      input.addEventListener('input', () => onValue(input.value));
      input.addEventListener('change', () => this.host.refresh());
      input.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), input);
      return wrap;
    };
    grid.append(
      selectInput('الخط المضمّن', style.fontFamily,
        [['Cairo', 'Cairo'], ['Tajawal', 'Tajawal'], ['Amiri', 'Amiri']],
        (v) => applyStyle({ fontFamily: v as CaptionStyle['fontFamily'] })),
      numInput('حجم الخط', style.fontSize, '2',
        (v) => applyStyle({ fontSize: v }, 'capstyle:size')),
      colorWrap('لون النص', style.color,
        (v) => applyStyle({ color: v }, 'capstyle:color')),
      colorWrap('لون الخلفية', style.backgroundColor,
        (v) => applyStyle({ backgroundColor: v }, 'capstyle:bg')),
      numInput('شفافية الخلفية 0–1', style.backgroundOpacity, '0.05',
        (v) => applyStyle(
          { backgroundOpacity: Math.min(1, Math.max(0, v)) }, 'capstyle:alpha')),
      selectInput('الموضع', style.position,
        [['bottom', 'أسفل'], ['center', 'منتصف'], ['top', 'أعلى']],
        (v) => applyStyle({ position: v as CaptionStyle['position'] })),
      checkInput('حرق في المعاينة والتصدير', style.burnIn,
        (v) => applyStyle({ burnIn: v })),
    );
    styleSection.append(grid, el('div', 'hint',
      'الملف الجانبي SRT/VTT اختياري من لوحة التصدير، ويُكتب بجانب ملف الفيديو.'));
    root.append(styleSection);
  }

  private async importCaptions(): Promise<void> {
    const yous = this.host.yous;
    if (!yous) { this.host.status('استيراد الكابشن يحتاج تطبيق Electron', true); return; }
    try {
      const result = await yous.importCaptions();
      if (result.canceled || !result.cues) {
        this.host.status('أُلغي استيراد الكابشن');
        return;
      }
      if (this.applyCues(`استيراد كابشن ${result.fileName ?? ''}`, result.cues)) {
        this.host.status(
          `استُورد ${result.cues.length} cue من ${result.fileName ?? ''} (${result.format?.toUpperCase()})`);
      }
    } catch (e) {
      this.host.status(`رُفض ملف الكابشن: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  private async exportCaptions(format: 'srt' | 'vtt'): Promise<void> {
    const yous = this.host.yous;
    if (!yous) { this.host.status('تصدير الكابشن يحتاج تطبيق Electron', true); return; }
    const cues = this.cues();
    if (cues.length === 0) { this.host.status('لا كيوهات لتصديرها', true); return; }
    try {
      const result = await yous.exportCaptions({
        format, cues: clone(cues),
        suggestedName: `${this.host.getSequence().name}-كابشن`,
      });
      this.host.status(result.canceled
        ? 'أُلغي تصدير الكابشن'
        : `صُدّر الكابشن ${result.fileName ?? ''}`);
    } catch (e) {
      this.host.status(`فشل تصدير الكابشن: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }
}
