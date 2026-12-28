// YOUS-PRO Studio 5.9 renderer: «إعدادات المشروع» dialog + «التعديل
// الجماعي» inspector section.
//
// Project settings answer Asil's «اين وضعت اعدادات المشروع مثل ابعاد
// الفديو والاطارات»: one clear dialog (More menu / Ctrl+K command /
// inspector button when nothing is selected) editing project name,
// sequence name, dimensions (presets + custom), frame rate, audio
// sample rate and sequence background colour — applied immediately to
// the preview as one undo step (core/projectSettings.ts).
//
// Bulk edit answers «اقدر اضيف تعديل ونقل وكل شي ممكن بشكل جماعي»:
// with >1 element selected the inspector shows shared properties
// (with «قيم مختلفة» for mixed values), group move in time and across
// layers, bulk trim, split at playhead, copy/paste/duplicate/delete,
// align/distribute and copy-properties-from-first. Library items
// (effect/transition/animation/grade/cinematic) also apply to the
// whole applicable selection — see features51/features52/main wiring.
// Locked-track clips are excluded and counted in the status message.
import {
  activeSequence, type EditorState,
} from '../core/model.js';
import {
  DIMENSION_PRESETS, FPS_PRESETS, SAMPLE_RATE_PRESETS,
  applyProjectSettings, fpsEqual, validateProjectSettingsPatch,
  type ProjectSettingsPatch,
} from '../core/projectSettings.js';
import {
  applyBulkProperty, bulkSummary, copyPropsToSelection59,
  moveSelection59, splitSelection59, trimSelection59,
  type BulkProperty, type BulkResult,
} from '../core/bulkEdit59.js';
import { el, panelButton } from './panelContext.js';
import { t54, type Ui54Locale } from './ui54-i18n.js';

export interface ProjectBulkHost59 {
  state(): EditorState;
  locale(): Ui54Locale;
  run(label: string, fn: (s: EditorState) => EditorState): boolean;
  status(message: string, isError?: boolean): void;
  announce(message: string): void;
  render(): void;
  copySelection(): void;
  pasteSelection(): void;
  duplicateSelection(): void;
  deleteSelection(ripple: boolean): void;
  align(mode: string): void;
  distribute(axis: 'x' | 'y'): void;
}

const ar = (host: ProjectBulkHost59): boolean => host.locale() === 'ar';
const tx = (host: ProjectBulkHost59, arText: string, enText: string): string =>
  ar(host) ? arText : enText;

/** Status line after a bulk op: applied + what was skipped and why. */
function reportBulk(
  host: ProjectBulkHost59, label: string, result: BulkResult,
): void {
  const parts = [tx(host,
    `${label}: طُبق على ${result.applied} عنصراً`,
    `${label}: applied to ${result.applied} elements`)];
  if (result.skippedLocked > 0) {
    parts.push(tx(host,
      `استُثني ${result.skippedLocked} على مسارات مقفلة`,
      `${result.skippedLocked} on locked tracks excluded`));
  }
  if (result.skippedInapplicable > 0) {
    parts.push(tx(host,
      `لا ينطبق على ${result.skippedInapplicable}`,
      `not applicable to ${result.skippedInapplicable}`));
  }
  const message = parts.join(' · ');
  host.status(message);
  host.announce(message);
}

function runBulk(
  host: ProjectBulkHost59,
  label: string,
  op: (s: EditorState) => BulkResult,
): boolean {
  let result: BulkResult | null = null;
  const ok = host.run(label, (s) => {
    result = op(s);
    return result.state;
  });
  if (ok && result) reportBulk(host, label, result);
  if (ok) host.render();
  return ok;
}

// ------------------------------------------------------- project settings

export function openProjectSettings59(host: ProjectBulkHost59): void {
  document.querySelector('.project-settings59-overlay')?.remove();
  const locale = host.locale();
  const t = (key: string): string => t54(locale, key);
  const state = host.state();
  const seq = activeSequence(state);

  const overlay = el('div', 'ui54-shortcuts-overlay project-settings59-overlay');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', t('projectSettings.title'));
  const dialog = el('div', 'ui54-shortcuts-dialog project-settings59');
  dialog.append(
    el('h2', undefined, t('projectSettings.title')),
    el('p', 'hint', t('projectSettings.subtitle')),
  );

  const grid = el('div', 'field-grid');
  const textField = (
    id: string, label: string, value: string,
  ): HTMLInputElement => {
    const wrap = el('div', 'field wide');
    const input = el('input');
    input.id = id;
    input.type = 'text';
    input.value = value;
    input.setAttribute('aria-label', label);
    const lab = el('label', undefined, label);
    lab.htmlFor = id;
    wrap.append(lab, input);
    grid.append(wrap);
    return input;
  };
  const projectName = textField(
    'ps59-project-name', t('projectSettings.projectName'), state.project.name);
  const sequenceName = textField(
    'ps59-sequence-name', t('projectSettings.sequenceName'), seq.name);

  // Dimension preset + custom width/height.
  const presetWrap = el('div', 'field wide');
  const presetLabel = el('label', undefined, t('projectSettings.preset'));
  presetLabel.htmlFor = 'ps59-preset';
  const preset = el('select');
  preset.id = 'ps59-preset';
  preset.setAttribute('aria-label', t('projectSettings.preset'));
  for (const p of DIMENSION_PRESETS) {
    const opt = el('option', undefined, ar(host) ? p.labelAr : p.labelEn);
    opt.value = p.id;
    preset.append(opt);
  }
  const customOpt = el('option', undefined, t('projectSettings.custom'));
  customOpt.value = 'custom';
  preset.append(customOpt);
  const matching = DIMENSION_PRESETS.find(
    (p) => p.width === seq.width && p.height === seq.height);
  preset.value = matching?.id ?? 'custom';
  presetWrap.append(presetLabel, preset);
  grid.append(presetWrap);

  const numField = (
    id: string, label: string, value: number,
  ): HTMLInputElement => {
    const wrap = el('div', 'field');
    const input = el('input');
    input.id = id;
    input.type = 'number';
    input.step = '2';
    input.min = '16';
    input.max = '7680';
    input.value = String(value);
    input.setAttribute('aria-label', label);
    const lab = el('label', undefined, label);
    lab.htmlFor = id;
    wrap.append(lab, input);
    grid.append(wrap);
    return input;
  };
  const width = numField('ps59-width', t('projectSettings.width'), seq.width);
  const height = numField('ps59-height', t('projectSettings.height'), seq.height);
  preset.addEventListener('change', () => {
    const found = DIMENSION_PRESETS.find((p) => p.id === preset.value);
    if (found) {
      width.value = String(found.width);
      height.value = String(found.height);
    }
  });
  const syncPreset = (): void => {
    const found = DIMENSION_PRESETS.find(
      (p) => p.width === Number(width.value) && p.height === Number(height.value));
    preset.value = found?.id ?? 'custom';
  };
  width.addEventListener('input', syncPreset);
  height.addEventListener('input', syncPreset);

  // Frame rate (current non-preset rate stays selectable).
  const fpsWrap = el('div', 'field');
  const fpsLabel = el('label', undefined, t('projectSettings.fps'));
  fpsLabel.htmlFor = 'ps59-fps';
  const fpsSelect = el('select');
  fpsSelect.id = 'ps59-fps';
  fpsSelect.setAttribute('aria-label', t('projectSettings.fps'));
  for (const p of FPS_PRESETS) {
    const opt = el('option', undefined, p.label);
    opt.value = `${p.fps.num}/${p.fps.den}`;
    fpsSelect.append(opt);
  }
  if (!FPS_PRESETS.some((p) => fpsEqual(p.fps, seq.fps))) {
    const opt = el('option', undefined,
      `${seq.fps.num}/${seq.fps.den} (${tx(host, 'الحالي', 'current')})`);
    opt.value = `${seq.fps.num}/${seq.fps.den}`;
    fpsSelect.append(opt);
  }
  fpsSelect.value = `${seq.fps.num}/${seq.fps.den}`;
  fpsWrap.append(fpsLabel, fpsSelect);
  grid.append(fpsWrap);

  // Audio sample rate.
  const srWrap = el('div', 'field');
  const srLabel = el('label', undefined, t('projectSettings.sampleRate'));
  srLabel.htmlFor = 'ps59-sample-rate';
  const srSelect = el('select');
  srSelect.id = 'ps59-sample-rate';
  srSelect.setAttribute('aria-label', t('projectSettings.sampleRate'));
  for (const rate of SAMPLE_RATE_PRESETS) {
    const opt = el('option', undefined, String(rate));
    opt.value = String(rate);
    srSelect.append(opt);
  }
  if (!SAMPLE_RATE_PRESETS.includes(seq.sampleRate)) {
    const opt = el('option', undefined,
      `${seq.sampleRate} (${tx(host, 'الحالي', 'current')})`);
    opt.value = String(seq.sampleRate);
    srSelect.append(opt);
  }
  srSelect.value = String(seq.sampleRate);
  srWrap.append(srLabel, srSelect);
  grid.append(srWrap);

  // Sequence background colour (real effect: preview + export).
  const bgWrap = el('div', 'field');
  const bgLabel = el('label', undefined, t('projectSettings.background'));
  bgLabel.htmlFor = 'ps59-bg';
  const bg = el('input');
  bg.id = 'ps59-bg';
  bg.type = 'color';
  bg.value = seq.backgroundColor ?? '#000000';
  bg.setAttribute('aria-label', t('projectSettings.background'));
  bgWrap.append(bgLabel, bg);
  grid.append(bgWrap);

  dialog.append(grid);
  dialog.append(el('p', 'hint', t('projectSettings.fpsNote')));
  const error = el('p', 'ps59-error');
  error.id = 'ps59-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  dialog.append(error);

  const actions = el('div', 'panel-actions');
  const apply = panelButton(t('projectSettings.apply'),
    t('projectSettings.apply'), () => {
      const [num, den] = fpsSelect.value.split('/').map(Number);
      const patch: ProjectSettingsPatch = {
        projectName: projectName.value,
        sequenceName: sequenceName.value,
        width: Number(width.value),
        height: Number(height.value),
        fps: { num: num!, den: den! },
        sampleRate: Number(srSelect.value),
        backgroundColor: bg.value,
      };
      const errors = validateProjectSettingsPatch(
        patch, activeSequence(host.state()));
      if (errors.length > 0) {
        error.textContent = errors.join(' · ');
        error.hidden = false;
        return;
      }
      let failure: string | null = null;
      let retimed = false;
      const ok = host.run(t('projectSettings.title'), (s) => {
        try {
          const result = applyProjectSettings(s, patch);
          retimed = result.retimed;
          return result.state;
        } catch (e) {
          failure = e instanceof Error ? e.message : String(e);
          throw e;
        }
      });
      if (!ok) {
        error.textContent = failure ?? '';
        error.hidden = !failure;
        return;
      }
      overlay.remove();
      const message = retimed
        ? tx(host,
          'طُبقت إعدادات المشروع وأُعيد توقيت المقاطع لمعدل الإطارات الجديد',
          'Project settings applied; clips retimed to the new frame rate')
        : t('projectSettings.applied');
      host.status(message);
      host.announce(message);
      host.render();
    });
  apply.id = 'ps59-apply';
  apply.classList.add('ui54-primary');
  const cancel = panelButton(t('projectSettings.cancel'),
    t('projectSettings.cancel'), () => overlay.remove());
  cancel.id = 'ps59-cancel';
  actions.append(apply, cancel);
  dialog.append(actions);
  overlay.append(dialog);
  overlay.addEventListener('pointerdown', (ev) => {
    if (ev.target === overlay) overlay.remove();
  });
  overlay.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      overlay.remove();
    }
  });
  document.body.append(overlay);
  projectName.focus();
  projectName.select();
}

// ------------------------------------------------------------ bulk edit

interface BulkFieldSpec {
  prop: BulkProperty;
  labelKey: string;
  undoAr: string;
  step: string;
  min: string;
  max: string;
}

const BULK_FIELDS: BulkFieldSpec[] = [
  { prop: 'opacity', labelKey: 'bulk.opacity', undoAr: 'تعديل جماعي: الشفافية', step: '0.05', min: '0', max: '1' },
  { prop: 'scale', labelKey: 'bulk.scale', undoAr: 'تعديل جماعي: المقياس', step: '0.05', min: '0.01', max: '10' },
  { prop: 'gainDb', labelKey: 'bulk.gainDb', undoAr: 'تعديل جماعي: مستوى الصوت', step: '0.5', min: '-96', max: '24' },
  { prop: 'speed', labelKey: 'bulk.speed', undoAr: 'تعديل جماعي: السرعة', step: '0.05', min: '0.05', max: '20' },
  { prop: 'brightness', labelKey: 'bulk.brightness', undoAr: 'تعديل جماعي: السطوع', step: '0.05', min: '-1', max: '1' },
  { prop: 'contrast', labelKey: 'bulk.contrast', undoAr: 'تعديل جماعي: التباين', step: '0.05', min: '0', max: '2' },
  { prop: 'saturation', labelKey: 'bulk.saturation', undoAr: 'تعديل جماعي: التشبع', step: '0.05', min: '0', max: '2' },
];

export function bulkSection59(host: ProjectBulkHost59): HTMLElement {
  const locale = host.locale();
  const t = (key: string): string => t54(locale, key);
  const state = host.state();
  const ids = state.session.selection;
  const section = el('section', 'feature-section bulk59');
  section.setAttribute('aria-label', t('bulk.title'));
  section.append(el('h3', undefined, t('bulk.title')));
  section.append(el('p', 'hint', t('bulk.subtitle')));

  // Shared numeric properties with mixed-value display.
  const grid = el('div', 'field-grid');
  for (const spec of BULK_FIELDS) {
    const summary = bulkSummary(state, ids, spec.prop);
    if (summary.applicable === 0) continue;
    const wrap = el('div', 'field bulk59-field');
    const label = `${t(spec.labelKey)} (${summary.applicable})`;
    const lab = el('label', undefined, label);
    const input = el('input');
    input.type = 'number';
    input.step = spec.step;
    input.min = spec.min;
    input.max = spec.max;
    input.dataset.bulkProp = spec.prop;
    input.setAttribute('aria-label', label);
    if (summary.mixed) {
      input.value = '';
      input.placeholder = t('bulk.mixed');
    } else if (typeof summary.value === 'number') {
      input.value = String(Math.round(summary.value * 1000) / 1000);
    }
    const applyBtn = panelButton(t('bulk.applyToAll'),
      `${t('bulk.applyToAll')}: ${t(spec.labelKey)}`, () => {
        const value = Number(input.value);
        if (input.value.trim() === '' || !Number.isFinite(value)) {
          host.status(tx(host, 'أدخل قيمة أولاً', 'Enter a value first'), true);
          return;
        }
        runBulk(host, spec.undoAr, (s) =>
          applyBulkProperty(s, ids, spec.prop, value));
      });
    applyBtn.dataset.bulkApply = spec.prop;
    wrap.append(lab, input, applyBtn);
    grid.append(wrap);
  }
  section.append(grid);

  // Shared toggles (mute / enable), indeterminate when mixed.
  const toggles = el('div', 'panel-actions');
  const toggle = (
    prop: 'muted' | 'enabled', labelKey: string, undoAr: string,
  ): void => {
    const summary = bulkSummary(state, ids, prop);
    if (summary.applicable === 0) return;
    const lab = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.dataset.bulkProp = prop;
    check.checked = summary.value === true;
    check.indeterminate = summary.mixed;
    check.setAttribute('aria-label',
      `${t(labelKey)}${summary.mixed ? ` (${t('bulk.mixed')})` : ''}`);
    check.addEventListener('change', () => {
      runBulk(host, undoAr, (s) =>
        applyBulkProperty(s, ids, prop, check.checked));
    });
    lab.append(check, document.createTextNode(
      `${t(labelKey)} (${summary.applicable})`
      + (summary.mixed ? ` — ${t('bulk.mixed')}` : '')));
    toggles.append(lab);
  };
  toggle('muted', 'bulk.muted', 'تعديل جماعي: كتم الصوت');
  toggle('enabled', 'bulk.enabled', 'تعديل جماعي: التفعيل');
  section.append(toggles);

  const copyBtn = panelButton(t('bulk.copyFromFirst'), t('bulk.copyFromFirst'),
    () => runBulk(host, 'نسخ خصائص عنصر إلى الباقين', (s) =>
      copyPropsToSelection59(s, ids)));
  copyBtn.id = 'btn-bulk-copy-props59';
  const copyRow = el('div', 'panel-actions');
  copyRow.append(copyBtn);
  section.append(copyRow);
  section.append(el('p', 'hint', t('bulk.keyframeNote')));

  // Group move: time + layers (Alt+arrows do the same).
  section.append(el('h3', undefined, tx(host, 'نقل جماعي', 'Group move')));
  const moveRow = el('div', 'panel-actions bulk59-move');
  const moveBtn = (
    text: string, title: string, deltaFrames: number, deltaTracks: number,
    id?: string,
  ): HTMLButtonElement => {
    const b = panelButton(text, title, () => runBulk(host,
      deltaTracks !== 0 ? 'نقل جماعي بين الطبقات' : 'نقل جماعي', (s) =>
        moveSelection59(s, ids, deltaFrames, deltaTracks)));
    if (id) b.id = id;
    return b;
  };
  moveRow.append(
    moveBtn('-10', tx(host, 'نقل المحدد 10 إطارات للخلف', 'Move selection 10 frames back'), -10, 0),
    moveBtn('-1', tx(host, 'نقل المحدد إطاراً للخلف (Alt+←)', 'Move selection 1 frame back (Alt+←)'), -1, 0, 'btn-bulk-move-back59'),
    moveBtn('+1', tx(host, 'نقل المحدد إطاراً للأمام (Alt+→)', 'Move selection 1 frame forward (Alt+→)'), 1, 0, 'btn-bulk-move-fwd59'),
    moveBtn('+10', tx(host, 'نقل المحدد 10 إطارات للأمام', 'Move selection 10 frames forward'), 10, 0),
    moveBtn(tx(host, 'طبقة لأعلى', 'Layer up'),
      tx(host, 'نقل المحدد إلى الطبقة فوقه (Alt+↑)', 'Move selection one layer up (Alt+↑)'),
      0, -1, 'btn-bulk-layer-up59'),
    moveBtn(tx(host, 'طبقة لأسفل', 'Layer down'),
      tx(host, 'نقل المحدد إلى الطبقة تحته (Alt+↓)', 'Move selection one layer down (Alt+↓)'),
      0, 1, 'btn-bulk-layer-down59'),
  );
  section.append(moveRow);

  // Bulk trim (same edge for all; ripple/roll/slip stay single-clip).
  section.append(el('h3', undefined, tx(host, 'قص جماعي', 'Bulk trim')));
  const trimRow = el('div', 'panel-actions bulk59-trim');
  const trimBtn = (
    text: string, edge: 'start' | 'end', delta: number, id?: string,
  ): HTMLButtonElement => {
    const b = panelButton(text,
      tx(host,
        `قص جماعي: ${edge === 'start' ? 'حافة البداية' : 'حافة النهاية'} ${delta > 0 ? '+' : ''}${delta} إطار لكل المحدد`,
        `Bulk trim ${edge} edge ${delta > 0 ? '+' : ''}${delta} frames for all selected`),
      () => runBulk(host, 'قص جماعي', (s) =>
        trimSelection59(s, ids, edge, delta)));
    if (id) b.id = id;
    return b;
  };
  trimRow.append(
    trimBtn(tx(host, 'بداية -10', 'Start -10'), 'start', -10),
    trimBtn(tx(host, 'بداية -1', 'Start -1'), 'start', -1),
    trimBtn(tx(host, 'بداية +1', 'Start +1'), 'start', 1),
    trimBtn(tx(host, 'بداية +10', 'Start +10'), 'start', 10),
    trimBtn(tx(host, 'نهاية -10', 'End -10'), 'end', -10),
    trimBtn(tx(host, 'نهاية -1', 'End -1'), 'end', -1, 'btn-bulk-trim-end59'),
    trimBtn(tx(host, 'نهاية +1', 'End +1'), 'end', 1),
    trimBtn(tx(host, 'نهاية +10', 'End +10'), 'end', 10),
  );
  section.append(trimRow);
  section.append(el('p', 'hint', tx(host,
    'القص المموّج/المتدحرج والانزلاق تبقى لمقطع واحد: معناها مع الجيران غامض عند تحديد مختلط.',
    'Ripple/roll/slip/slide stay single-clip: their neighbour semantics are ambiguous for a mixed selection.')));

  // Whole-selection operations (already bulk in the core; surfaced here).
  section.append(el('h3', undefined, tx(host, 'عمليات على المحدد', 'Selection operations')));
  const ops = el('div', 'panel-actions bulk59-ops');
  const splitBtn = panelButton(
    tx(host, 'تقسيم عند المؤشر', 'Split at playhead'),
    tx(host, 'تقسيم كل مقطع محدد يعبر المؤشر، بتراجع واحد',
      'Split every selected clip crossing the playhead, one undo step'),
    () => runBulk(host, 'تقسيم جماعي عند المؤشر', (s) =>
      splitSelection59(s, ids, s.session.playheadFrame)));
  splitBtn.id = 'btn-bulk-split59';
  ops.append(
    splitBtn,
    panelButton(tx(host, 'نسخ', 'Copy'), 'Ctrl+C', () => host.copySelection()),
    panelButton(tx(host, 'لصق عند المؤشر', 'Paste at playhead'), 'Ctrl+V',
      () => host.pasteSelection()),
    panelButton(tx(host, 'تكرار', 'Duplicate'), 'Ctrl+D',
      () => host.duplicateSelection()),
    panelButton(tx(host, 'حذف', 'Delete'), 'Delete',
      () => host.deleteSelection(false)),
    panelButton(tx(host, 'حذف مموّج', 'Ripple delete'), 'Shift+Delete',
      () => host.deleteSelection(true)),
  );
  section.append(ops);

  // Align / distribute (existing 5.2 engine, surfaced for multi-select).
  section.append(el('h3', undefined, tx(host, 'محاذاة وتوزيع', 'Align & distribute')));
  const alignRow = el('div', 'panel-actions bulk59-align');
  const alignBtn = (text: string, mode: string): HTMLButtonElement =>
    panelButton(text, tx(host, `محاذاة العناصر المحددة: ${text}`,
      `Align selected elements: ${text}`), () => host.align(mode));
  alignRow.append(
    alignBtn(tx(host, 'يسار', 'Left'), 'left'),
    alignBtn(tx(host, 'وسط أفقي', 'Center H'), 'center-x'),
    alignBtn(tx(host, 'يمين', 'Right'), 'right'),
    alignBtn(tx(host, 'أعلى', 'Top'), 'top'),
    alignBtn(tx(host, 'وسط عمودي', 'Middle V'), 'middle-y'),
    alignBtn(tx(host, 'أسفل', 'Bottom'), 'bottom'),
  );
  if (ids.length >= 3) {
    alignRow.append(
      panelButton(tx(host, 'توزيع أفقي', 'Distribute H'),
        tx(host, 'توزيع العناصر المحددة أفقياً', 'Distribute selected horizontally'),
        () => host.distribute('x')),
      panelButton(tx(host, 'توزيع عمودي', 'Distribute V'),
        tx(host, 'توزيع العناصر المحددة عمودياً', 'Distribute selected vertically'),
        () => host.distribute('y')),
    );
  }
  section.append(alignRow);
  section.append(el('p', 'hint', tx(host,
    'من المكتبة: تطبيق تأثير أو انتقال أو حركة أو تدرج لوني أثناء تحديد متعدد يطبّقه على كل العناصر المنطبقة دفعة واحدة.',
    'From the library: applying an effect, transition, animation or grade with a multi-selection applies it to every applicable element at once.')));
  return section;
}
