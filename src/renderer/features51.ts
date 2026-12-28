/**
 * YOUS-PRO Studio 5.1 renderer features: content libraries (motion/VFX/
 * backgrounds, emoji, social, layouts), montage/slideshow, Openverse, user
 * fonts, and the 5.1 inspector sections. Every edit goes through the host's
 * undoable `run`; previews animate on hover/focus only (reduced-motion safe)
 * so the library stays light on weak hardware and phones.
 */
import {
  activeSequence, clipDurationFrames, clipEndFrame, clone, defaultTextStyle,
  findClip, gradeFromAdjustment, makeTrack, newId, sequenceDurationFrames,
  type Clip, type EditorState, type MediaAsset, type Project, type Sequence,
  type Track, type TransitionIn,
} from '../core/model.js';
import {
  BACKGROUND_CATALOG, EMOJI_CATALOG, MOTION_CATALOG, SOCIAL_SYMBOLS,
  SPLIT_LAYOUT_CATALOG, VFX_CATALOG, defaultBackgroundStyle51,
  defaultMotionStyle, defaultVfxStyle, planAutoMontage, planPhotoSlideshow,
  searchBackgrounds, searchEmoji, searchMotion, searchSocialSymbols,
  searchVfx, splitLayout,
  type MotionStyle, type SplitLayoutId, type VfxStyle,
} from '../core/content51.js';
import {
  ANIMATION_CATALOG, TRANSITION_CATALOG, evaluateAnimation,
  evaluateTransition, searchAnimations, searchTransitions, smartAnimation,
  smartTransition, transitionNeedsPrevious,
} from '../core/effects.js';
import {
  MOTION_PRESETS, TEXT_FILTER_PRESETS, defaultClipEffects,
  defaultSkewQuad, defaultTextFilters, generateMotionPreset,
  normalizeClipEffects, normalizeSkewQuad, normalizeTextFilters,
  type ClipEffects,
} from '../core/fx51.js';
import { defaultFreeMask } from '../core/mask.js';
import { makeDraggable59, type DropPayload59 } from './ui59-drop.js';
import {
  AUDIO_FX_PRESETS, SPEED_CURVE_PRESETS, defaultAudioFx,
  detectSpeechFromFrameDb, normalizeAudioFx, normalizeSpeedCurve,
  speechDuckEnvelope, type AudioFxSettings, type SpeedCurve,
} from '../core/timeAudio51.js';
import {
  closeAllTrackGaps51, createCompoundClip51, openCompoundClip51,
  inspectUserFont51, pasteClips51, planPasteClips51, removeUserTemplate51,
  selectAllClips51, validateUserFontRecord51,
  serializeClips51, stringifyClipboard51, parseClipboard51,
  upsertUserTemplate51, userTemplateRecord51,
} from '../core/tools51.js';
import {
  addElementClip, mutateProject51, setClipKeyframes, setClipTransition,
  updateClipProps, type ClipPatch,
} from '../core/timeline.js';
import { templateFromClips, type TemplateData } from '../core/templates.js';
import {
  applyBulkClipPatch59, bulkApplicable, type BulkResult,
} from '../core/bulkEdit59.js';
import type { OpenverseItem, YousDesktopApi } from '../shared/ipc.js';
import { motionRaster, proceduralBackgroundRaster, socialSymbolCanvas, vfxRaster } from './generated51.js';
import { registerUserFont } from './generated.js';
import { Inspector54 } from './ui54-inspector.js';
import { checkInput, el, numInput, panelButton, selectInput } from './panelContext.js';

export interface Features51Host {
  state(): EditorState;
  run(label: string, fn: (s: EditorState) => EditorState, coalesceKey?: string): boolean;
  status(message: string, isError?: boolean): void;
  render(light?: boolean): void;
  setSelection(ids: string[]): void;
  setActiveSequence(id: string): void;
  mergeAssets(assets: MediaAsset[]): void;
  yous: YousDesktopApi | undefined;
}

const reducedMotion = (): boolean =>
  typeof matchMedia !== 'undefined'
  && matchMedia('(prefers-reduced-motion: reduce)').matches;

function seqOf(host: Features51Host): Sequence {
  return activeSequence(host.state());
}
function fpsOf(host: Features51Host): number {
  const s = seqOf(host);
  return s.fps.num / s.fps.den;
}
function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Minimal scene layer for library preview rasters. */
function previewLayer(kind: string, extra: Record<string, unknown>, progress: number): never {
  return {
    kind, clipId: 'preview', trackId: 'preview', name: 'preview',
    startFrame: 0, endFrame: 60, sourceFrame: 0, sourceTimeSec: 0,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
    blendMode: 'normal', speed: 1, progress,
    box: { width: 640, height: 360 }, ...extra,
  } as never;
}

/** Standard accessible modal: focus trap-lite, Esc/backdrop close, focus return. */
export function openModal51(
  title: string, build: (body: HTMLElement, close: () => void) => void,
): void {
  const previous = document.activeElement as HTMLElement | null;
  const backdrop = el('div', 'modal51-backdrop');
  const dialog = el('div', 'modal51');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', title);
  const head = el('div', 'modal51-head');
  const closeBtn = panelButton('✕', 'إغلاق الحوار', () => close());
  closeBtn.setAttribute('aria-label', 'إغلاق الحوار');
  head.append(el('h3', undefined, title), closeBtn);
  const body = el('div', 'modal51-body');
  dialog.append(head, body);
  backdrop.append(dialog);
  document.body.append(backdrop);
  function close(): void {
    backdrop.remove();
    document.removeEventListener('keydown', onKey, true);
    previous?.focus?.();
  }
  function onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') { ev.preventDefault(); close(); }
    if (ev.key === 'Tab') {
      const focusables = [...dialog.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, [tabindex]')]
        .filter((n) => !n.hasAttribute('disabled'));
      if (focusables.length === 0) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault(); last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault(); first.focus();
      }
    }
  }
  document.addEventListener('keydown', onKey, true);
  backdrop.addEventListener('pointerdown', (ev) => {
    if (ev.target === backdrop) close();
  });
  build(body, close);
  (dialog.querySelector<HTMLElement>('input, select, textarea, button:not([aria-label="إغلاق الحوار"])')
    ?? closeBtn).focus();
}

/** Animated preview canvas that only runs while hovered/focused. */
function livePreview(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number, p: number) => void,
): HTMLCanvasElement {
  const canvas = el('canvas', 'lib51-preview');
  canvas.width = 320; canvas.height = 180;
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d')!;
  let raf = 0; let start = 0;
  const paint = (p: number) => draw(ctx, 320, 180, p);
  paint(0.65);
  const tick = (ts: number) => {
    if (!start) start = ts;
    paint(((ts - start) / 1600) % 1);
    raf = requestAnimationFrame(tick);
  };
  const begin = () => {
    if (reducedMotion() || raf) return;
    start = 0; raf = requestAnimationFrame(tick);
  };
  const end = () => { cancelAnimationFrame(raf); raf = 0; paint(0.65); };
  canvas.addEventListener('pointerenter', begin);
  canvas.addEventListener('pointerleave', end);
  canvas.closest('button')?.addEventListener('focus', begin);
  return canvas;
}

function libCard51(
  title: string, desc: string, onClick: () => void,
  preview?: HTMLCanvasElement, glyph?: string, drop?: DropPayload59,
): HTMLButtonElement {
  const card = panelButton('', `${title} — ${desc}`, onClick);
  if (drop) makeDraggable59(card, drop);
  card.className = 'lib-card lib51-card';
  if (preview) card.append(preview);
  if (glyph) card.append(el('span', 'lib51-glyph', glyph));
  card.append(el('b', undefined, title), el('small', undefined, desc));
  card.addEventListener('focus', () => preview?.dispatchEvent(new Event('pointerenter')));
  card.addEventListener('blur', () => preview?.dispatchEvent(new Event('pointerleave')));
  return card;
}

function sectionTitle(text: string): HTMLElement {
  return el('div', 'lib51-section', text);
}

export class Features51 {
  private clipboardText: string | null = null;
  private openverseResults: OpenverseItem[] = [];

  constructor(private host: Features51Host) {}

  // ------------------------------------------------------------ add helpers
  private addElement(label: string, input: Parameters<typeof addElementClip>[1]): void {
    this.host.run(label, (s) => addElementClip(s, input).state);
  }

  addMotion(kind: MotionStyle['kind']): void {
    const entry = MOTION_CATALOG.find((e) => e.kind === kind);
    const dur = Math.max(30, Math.round((entry?.defaultDurationFrames ?? 120)
      * fpsOf(this.host) / 30));
    this.addElement(`إضافة ${entry?.nameAr ?? 'عنصر موشن'}`, {
      kind: 'motion', name: entry?.nameAr ?? 'عنصر موشن',
      sourceIn: 0, sourceOut: dur, motion: clone(defaultMotionStyle(kind)),
      animation: smartAnimation('rise'),
    });
  }

  addVfx(kind: VfxStyle['kind']): void {
    const entry = VFX_CATALOG.find((e) => e.kind === kind);
    const dur = Math.max(30, Math.round((entry?.defaultDurationFrames ?? 150)
      * fpsOf(this.host) / 30));
    this.addElement(`إضافة مؤثر ${entry?.nameAr ?? kind}`, {
      kind: 'vfx', name: entry?.nameAr ?? kind,
      sourceIn: 0, sourceOut: dur, vfx: clone(defaultVfxStyle(kind)),
      blendMode: kind === 'glow' || kind === 'light-leak' ? 'screen' : 'normal',
    });
  }

  addProceduralBackground(kind: Parameters<typeof defaultBackgroundStyle51>[0]): void {
    const entry = BACKGROUND_CATALOG.find((e) => e.kind === kind);
    const style = defaultBackgroundStyle51(kind);
    this.addElement(`إضافة خلفية ${entry?.nameAr ?? kind}`, {
      kind: 'background', name: `خلفية ${entry?.nameAr ?? kind}`,
      sourceIn: 0, sourceOut: Math.round(5 * fpsOf(this.host)),
      background: {
        type: 'gradient', color1: style.colors[0]!, color2: style.colors[1]!,
        angle: style.angleDeg, procedural: style,
      },
    });
  }

  addEmoji(glyph: string, name: string): void {
    this.addElement(`إضافة ${name}`, {
      kind: 'text', name, text: glyph, sourceIn: 0,
      sourceOut: Math.round(4 * fpsOf(this.host)),
      textStyle: {
        ...defaultTextStyle(), fontSize: 220, boxWidth: 420, boxHeight: 320,
        backgroundOpacity: 0, strokeWidth: 0, shadowBlur: 0,
      },
      animation: smartAnimation('pop'),
    });
  }

  addSocial(id: (typeof SOCIAL_SYMBOLS)[number]['id']): void {
    const entry = SOCIAL_SYMBOLS.find((e) => e.id === id)!;
    const label = entry.ctaAr ? `${entry.glyph} ${entry.ctaAr}` : entry.glyph;
    this.addElement(`إضافة ${entry.nameAr}`, {
      kind: 'text', name: entry.nameAr, text: label, sourceIn: 0,
      sourceOut: Math.round(4 * fpsOf(this.host)),
      textStyle: {
        ...defaultTextStyle(), fontSize: 64, boxWidth: 720, boxHeight: 150,
        color: '#ffffff', backgroundColor: entry.defaultColor,
        backgroundOpacity: 0.95, cornerRadius: 75, padding: 24,
      },
      transform: { x: 0, y: 380, scale: 1, rotation: 0 },
      animation: smartAnimation('pop'),
    });
  }

  /** 5.9: library item on a multi-selection applies to every
   *  applicable unlocked clip at once (one undo step). */
  private bulkLibrary59(
    label: string,
    makePatch: (clip: Clip, track: Track) => ClipPatch | null,
  ): boolean | null {
    const ids = this.host.state().session.selection;
    if (ids.length <= 1) return null;
    let result: BulkResult | null = null;
    const ok = this.host.run(label, (s) => {
      result = applyBulkClipPatch59(s, ids, makePatch);
      return result.state;
    });
    if (ok && result) {
      const r = result as BulkResult;
      this.host.status(`${label}: طُبق جماعياً على ${r.applied} عنصراً`
        + (r.skippedLocked ? ` · استُثني ${r.skippedLocked} على مسارات مقفلة` : '')
        + (r.skippedInapplicable ? ` · لا ينطبق على ${r.skippedInapplicable}` : ''));
    }
    return ok;
  }

  applyTextAnimation(preset: (typeof ANIMATION_CATALOG)[number]['preset']): void {
    const bulk = this.bulkLibrary59('تطبيق حركة عنصر جماعياً', (clip, track) =>
      bulkApplicable(this.host.state(), { track, clip }, 'opacity')
        ? { animation: smartAnimation(preset) } : null);
    if (bulk !== null) return;
    const state = this.host.state();
    const id = state.session.selection[0];
    const found = id ? findClip(seqOf(this.host), id) : undefined;
    if (!found) {
      this.host.status('حدّد مقطعاً أولاً لتطبيق حركة النص/العنصر', true);
      return;
    }
    this.host.run('تطبيق حركة عنصر', (s) =>
      updateClipProps(s, found.clip.id, { animation: smartAnimation(preset) }));
  }

  applyTransition(type: TransitionIn['type']): void {
    const bulkTr = smartTransition(type);
    bulkTr.durationFrames = Math.max(1,
      Math.round(bulkTr.durationFrames * fpsOf(this.host) / 30));
    const bulk = this.bulkLibrary59('تطبيق انتقال جماعياً', (clip, track) => {
      if (!bulkApplicable(this.host.state(), { track, clip }, 'opacity')) return null;
      if (bulkTr.durationFrames > clipDurationFrames(clip)) return null;
      if (transitionNeedsPrevious(bulkTr) && !track.clips.some(
        (c) => c.id !== clip.id && clipEndFrame(c) === clip.startFrame)) return null;
      return { transitionIn: clone(bulkTr) };
    });
    if (bulk !== null) return;
    const state = this.host.state();
    const id = state.session.selection[0];
    const found = id ? findClip(seqOf(this.host), id) : undefined;
    if (!found) {
      this.host.status('حدّد المقطع الذي يبدأ عنده الانتقال أولاً', true);
      return;
    }
    const tr = smartTransition(type);
    tr.durationFrames = Math.max(1, Math.round(tr.durationFrames * fpsOf(this.host) / 30));
    this.host.run('تطبيق انتقال', (s) => setClipTransition(s, found.clip.id, tr));
  }

  // ------------------------------------------------------------ layouts
  applySplitLayout(layoutId: SplitLayoutId, atFrame?: number): void {
    const host = this.host;
    const state = host.state();
    const s = seqOf(host);
    const cells = splitLayout(layoutId);
    const visual = state.project.mediaPool
      .filter((a) => (a.kind === 'video' || a.kind === 'image') && a.state === 'online');
    if (visual.length === 0) {
      host.status('استورد وسائط بصرية أولاً لتطبيق تقسيم الشاشة', true);
      return;
    }
    const start = Math.max(0, Math.round(atFrame ?? state.session.playheadFrame));
    const duration = Math.round(5 * fpsOf(host));
    const label = SPLIT_LAYOUT_CATALOG.find((e) => e.id === layoutId)?.nameAr ?? layoutId;
    const ok = host.run(`تقسيم شاشة: ${label}`, (st) => mutateProject51(st, (draft) => {
      const seq = activeSequence(draft);
      // Ensure enough video tracks (new ones stack on top).
      let videoTracks = seq.tracks.filter((t) => t.kind === 'video' && !t.locked);
      while (videoTracks.length < cells.length) {
        const track = makeTrack('video', `V${seq.tracks.length + 1}`, newId());
        seq.tracks.unshift(track);
        videoTracks = seq.tracks.filter((t) => t.kind === 'video' && !t.locked);
      }
      // Find a start where every used track is free (scan forward).
      let at = start;
      const free = (track: Track, from: number) => !track.clips.some(
        (c) => from < clipEndFrame(c) && from + duration > c.startFrame);
      for (let guard = 0; guard < 10000; guard++) {
        if (videoTracks.slice(0, cells.length).every((t) => free(t, at))) break;
        at += duration;
      }
      const ids: string[] = [];
      cells.forEach((cell, i) => {
        const asset = visual[i % visual.length]!;
        const track = videoTracks[cells.length - 1 - i]!;
        const scale = Math.max(cell.w, cell.h) * 1.02;
        const clip: Clip = {
          id: newId(), kind: 'media', name: `${asset.name} · خلية ${i + 1}`,
          trackId: track.id, mediaId: asset.id, startFrame: at,
          sourceIn: 0, sourceOut: duration, speed: 1,
          transform: {
            x: (cell.x + cell.w / 2 - 0.5) * seq.width,
            y: (cell.y + cell.h / 2 - 0.5) * seq.height,
            scale, rotation: 0,
          },
          opacity: 1, blendMode: 'normal', muted: i !== 0,
          adjustment: { brightness: 0, contrast: 1, saturation: 1 },
          grade: gradeFromAdjustment({ brightness: 0, contrast: 1, saturation: 1 }),
          audio: { gainDb: 0, pan: 0 },
          mask: {
            type: 'rect',
            x: 0.5 - (cell.w / scale) / 2, y: 0.5 - (cell.h / scale) / 2,
            w: Math.min(1, cell.w / scale), h: Math.min(1, cell.h / scale),
            feather: 0, invert: false,
          },
        } as Clip;
        track.clips.push(clip);
        track.clips.sort((a, b) => a.startFrame - b.startFrame);
        ids.push(clip.id);
      });
      draft.session.selection = ids;
      draft.session.playheadFrame = at;
    }));
    if (ok) host.status(`طُبّق تخطيط «${label}» بعملية واحدة قابلة للتراجع`);
  }

  // ------------------------------------------------------------ montage
  openMontageModal(slideshowOnly: boolean): void {
    const host = this.host;
    const assets = host.state().project.mediaPool
      .filter((a) => a.state === 'online'
        && (slideshowOnly ? a.kind === 'image' : a.kind !== 'audio'));
    if (assets.length === 0) {
      host.status(slideshowOnly
        ? 'استورد صوراً أولاً لعرض الصور التسلسلي'
        : 'استورد وسائط بصرية أولاً للمونتاج التلقائي', true);
      return;
    }
    openModal51(slideshowOnly ? 'عرض صور تسلسلي Ken Burns' : 'مونتاج تلقائي', (body, close) => {
      let secondsPerClip = slideshowOnly ? 3.5 : 3;
      let bpm = 0;
      let title = slideshowOnly ? '' : 'عنوان المونتاج';
      let transitionType: TransitionIn['type'] | 'none' = 'cross-dissolve';
      const grid = el('div', 'field-grid');
      grid.append(
        numInput('مدة كل مقطع (ثانية)', secondsPerClip, '0.5', (v) => { secondsPerClip = v; }),
        numInput('إيقاع BPM (0 = بلا شبكة إيقاع)', bpm, '1', (v) => { bpm = v; }),
      );
      const titleWrap = el('div', 'field');
      const titleInput = el('input');
      titleInput.type = 'text'; titleInput.value = title;
      titleInput.setAttribute('aria-label', 'عنوان يظهر على أول مقطع');
      titleInput.addEventListener('input', () => { title = titleInput.value; });
      titleWrap.append(el('label', undefined, 'عنوان أول مقطع (اختياري)'), titleInput);
      const transWrap = selectInput('الانتقال بين المقاطع', transitionType,
        [['none', 'بدون انتقال'],
          ...TRANSITION_CATALOG.map((t): [string, string] => [t.type, t.nameAr])],
        (v) => { transitionType = v as TransitionIn['type'] | 'none'; });
      const note = el('p', 'feature-note',
        `${assets.length} وسيطاً متاحاً. يُبنى التسلسل بعد نهاية المحتوى الحالي ` +
        'كعملية واحدة: تراجع واحد يلغي الكل. الصور تحصل على حركة Ken Burns متناوبة.');
      const actions = el('div', 'panel-actions');
      const apply = panelButton('بناء الآن', 'بناء المونتاج كعملية واحدة', () => {
        close();
        this.buildMontage(assets, secondsPerClip, bpm, title.trim(),
          transitionType === 'none' ? null : transitionType, slideshowOnly);
      });
      apply.className = 'primary51';
      actions.append(apply, panelButton('إلغاء', 'إغلاق دون بناء', close));
      body.append(grid, titleWrap, transWrap, note, actions);
    });
  }

  private buildMontage(
    assets: MediaAsset[], secondsPerClip: number, bpm: number, title: string,
    transitionType: TransitionIn['type'] | null, slideshowOnly: boolean,
  ): void {
    const host = this.host;
    const fps = fpsOf(host);
    const slot = Math.max(15, Math.round(secondsPerClip * fps));
    const transition: TransitionIn | null = transitionType
      ? { type: transitionType, durationFrames: Math.round(0.5 * fps), direction: 'right' }
      : null;
    try {
      const plan = slideshowOnly
        ? planPhotoSlideshow(assets.map((a) => a.id), slot, transition)
        : planAutoMontage(assets.map((a) => ({
          id: a.id, kind: a.kind, label: a.name,
          durationFrames: a.kind === 'image'
            ? slot * 4
            : Math.max(1, Math.floor((a.probe.durationSec ?? 5) * fps)),
        })), {
          clipDurationFrames: slot,
          ...(bpm > 0 ? { bpm, fps } : {}),
          transition,
          ...(title ? { titleText: title } : {}),
        });
      const ok = host.run(slideshowOnly ? 'عرض صور تسلسلي' : 'مونتاج تلقائي',
        (st) => mutateProject51(st, (draft) => {
          const seq = activeSequence(draft);
          const at = sequenceDurationFrames(seq);
          let track = seq.tracks.find((t) => t.kind === 'video' && !t.locked
            && !t.clips.some((c) => clipEndFrame(c) > at));
          if (!track) {
            track = makeTrack('video', `V${seq.tracks.length + 1}`, newId());
            seq.tracks.unshift(track);
          }
          const ids: string[] = [];
          for (const planned of plan.clips) {
            const asset = draft.project.mediaPool.find((a) => a.id === planned.mediaId)!;
            const clip = baseClip51({
              kind: 'media', name: asset.name, trackId: track.id,
              mediaId: asset.id, startFrame: at + planned.startFrame,
              sourceIn: planned.sourceIn, sourceOut: planned.sourceOut,
            });
            if (planned.transitionIn && planned.startFrame > 0) {
              clip.transitionIn = clone(planned.transitionIn);
            }
            if (planned.kenBurns) {
              const kb = planned.kenBurns;
              const dur = Math.max(2, planned.durationFrames);
              clip.keyframes = {
                scale: [
                  { frame: 0, value: kb.from.scale, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
                  { frame: dur - 1, value: kb.to.scale, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
                ],
                position: [
                  { frame: 0, value: [kb.from.x * seq.width, kb.from.y * seq.height], easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
                  { frame: dur - 1, value: [kb.to.x * seq.width, kb.to.y * seq.height], easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
                ],
              };
            }
            track.clips.push(clip);
            ids.push(clip.id);
            if (planned.textOverlay) {
              let textTrack = seq.tracks.find((t) => t.kind === 'video' && !t.locked
                && t.id !== track!.id);
              if (!textTrack) {
                textTrack = makeTrack('video', `V${seq.tracks.length + 1}`, newId());
                seq.tracks.unshift(textTrack);
              }
              const textClip = baseClip51({
                kind: 'text', name: 'عنوان المونتاج', trackId: textTrack.id,
                startFrame: at + planned.startFrame,
                sourceIn: 0, sourceOut: planned.durationFrames,
                text: planned.textOverlay,
                textStyle: {
                  ...defaultTextStyle(), fontSize: 92, boxWidth: 1300,
                  boxHeight: 200, backgroundOpacity: 0,
                },
              });
              textClip.animation = smartAnimation('rise');
              textTrack.clips.push(textClip);
              ids.push(textClip.id);
            }
          }
          track.clips.sort((a, b) => a.startFrame - b.startFrame);
          draft.session.selection = ids;
          draft.session.playheadFrame = at;
        }));
      if (ok) {
        host.status(`بُني ${plan.clips.length} مقطعاً (${Math.round(plan.totalDurationFrames / fps)} ثانية) — تراجع واحد يلغي الكل`);
      }
    } catch (e) {
      host.status(errText(e), true);
    }
  }

  // ------------------------------------------------------------ tools
  copySelection(): void {
    const state = this.host.state();
    try {
      const payload = serializeClips51(seqOf(this.host), state.session.selection);
      this.clipboardText = stringifyClipboard51(payload);
      void navigator.clipboard?.writeText(this.clipboardText).catch(() => undefined);
      this.host.status(`نُسخ ${payload.entries.length} مقطعاً (Ctrl+V للصق عند المؤشر)`);
    } catch (e) { this.host.status(errText(e), true); }
  }

  async pasteAtPlayhead(): Promise<void> {
    let text = this.clipboardText;
    if (!text && navigator.clipboard?.readText) {
      try { text = await navigator.clipboard.readText(); } catch { /* denied */ }
    }
    if (!text) { this.host.status('الحافظة فارغة — انسخ مقاطع أولاً (Ctrl+C)', true); return; }
    const host = this.host;
    try {
      const payload = parseClipboard51(text);
      const state = host.state();
      const plan = planPasteClips51(state.project, seqOf(host).id, payload,
        { atFrame: state.session.playheadFrame });
      if (!plan.ok) {
        host.status(`تعذّر اللصق هنا: ${plan.conflicts.join('؛ ')}`, true);
        return;
      }
      host.run('لصق مقاطع', (s) => {
        const result = pasteClips51(s.project, activeSequence(s).id, payload,
          { atFrame: s.session.playheadFrame });
        return {
          project: result.project,
          session: { ...s.session, selection: result.clipIds },
        };
      });
    } catch (e) { host.status(errText(e), true); }
  }

  selectAll(): void {
    const ids = selectAllClips51(seqOf(this.host));
    this.host.setSelection(ids);
    this.host.status(`حُدّد ${ids.length} مقطعاً`);
    this.host.render(true);
  }

  closeGaps(): void {
    this.host.run('إغلاق فجوات المسارات (مغناطيسي)', (s) =>
      mutateProject51(s, (draft) => {
        const seq = activeSequence(draft);
        const result = closeAllTrackGaps51(seq);
        const idx = draft.project.sequences.findIndex((x) => x.id === seq.id);
        draft.project.sequences[idx] = result.sequence;
      }));
  }

  makeCompound(): void {
    const host = this.host;
    const ids = host.state().session.selection;
    if (ids.length === 0) { host.status('حدّد مقاطع أولاً لإنشاء مقطع مركّب', true); return; }
    host.run('إنشاء مقطع مركّب', (s) => {
      const result = createCompoundClip51(s.project, activeSequence(s).id, ids,
        { name: 'مقطع مركّب' });
      return {
        project: result.project,
        session: { ...s.session, selection: [result.compoundClipId] },
      };
    });
  }

  openCompound(): void {
    const host = this.host;
    const id = host.state().session.selection[0];
    if (!id) { host.status('حدّد مقطعاً مركّباً أولاً', true); return; }
    try {
      const opened = openCompoundClip51(host.state().project, id);
      host.setActiveSequence(opened.sequenceId);
      host.status(`فُتح «${opened.name}» للتحرير — زر «رجوع للتسلسل الأب» في شريط التايملاين`);
    } catch (e) { host.status(errText(e), true); }
  }

  crossfadeSelected(): void {
    const host = this.host;
    const s = seqOf(host);
    const id = host.state().session.selection[0];
    const found = id ? findClip(s, id) : undefined;
    if (!found) { host.status('حدّد المقطع الثاني في التلاشي المتقاطع', true); return; }
    const prev = found.track.clips.find(
      (c) => c.id !== found.clip.id && clipEndFrame(c) === found.clip.startFrame);
    if (!prev) {
      host.status('لا مقطع ملاصق قبل المحدد على نفس المسار', true);
      return;
    }
    const frames = Math.max(1, Math.round(0.5 * fpsOf(host)));
    host.run('تلاشٍ متقاطع صوت/صورة', (st) => {
      let next = updateClipProps(st, prev.id, { fadeOutFrames: frames });
      next = updateClipProps(next, found.clip.id, {
        fadeInFrames: frames,
        transitionIn: { type: 'cross-dissolve', durationFrames: frames, direction: 'right' },
      });
      return next;
    });
  }

  // ------------------------------------------------------------ templates/fonts
  saveSelectionAsProjectTemplate(): void {
    const host = this.host;
    const ids = host.state().session.selection;
    if (ids.length === 0) { host.status('حدّد عناصر أولاً لحفظها قالباً', true); return; }
    try {
      const existing = host.state().project.userTemplates ?? [];
      const template = templateFromClips(host.state(), ids,
        `قالب ${existing.length + 1}`);
      const record = userTemplateRecord51(template);
      host.run('حفظ قالب داخل المشروع', (s) => mutateProject51(s, (draft) => {
        draft.project.userTemplates = upsertUserTemplate51(
          draft.project.userTemplates ?? [], record).templates;
      }));
    } catch (e) { host.status(errText(e), true); }
  }

  deleteProjectTemplate(templateId: string): void {
    this.host.run('حذف قالب مستخدم', (s) => mutateProject51(s, (draft) => {
      draft.project.userTemplates = removeUserTemplate51(
        draft.project.userTemplates ?? [], templateId);
    }));
  }

  async importFont(): Promise<void> {
    const host = this.host;
    if (!host.yous) {
      // Browser/trial: same validation as main (inspectUserFont51),
      // bytes kept in localStorage keyed by content hash so the font
      // survives reopening on this device when storage allows.
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.ttf,.otf,.woff,.woff2';
      await new Promise<void>((resolve) => {
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (file) void this.importFontFile59(file).then(resolve, resolve);
          else resolve();
        });
        input.addEventListener('cancel', () => resolve());
        input.click();
      });
      return;
    }
    try {
      const result = await host.yous.importFont();
      if (result.canceled) return;
      if (result.error || !result.record || !result.dataUrl) {
        host.status(result.error ?? 'فشل استيراد الخط', true);
        return;
      }
      const record = result.record;
      await registerUserFont(record.familyName, result.dataUrl);
      host.run(`إضافة خط «${record.familyName}»`, (s) => mutateProject51(s, (draft) => {
        const fonts = draft.project.userFonts ?? [];
        if (!fonts.some((f) => f.contentHash === record.contentHash)) {
          draft.project.userFonts = [...fonts, record];
        }
      }));
      host.status(`أُضيف خط «${record.familyName}» — اختره من قائمة خط النص`);
    } catch (e) { host.status(errText(e), true); }
  }

  private async importFontFile59(file: File): Promise<void> {
    const host = this.host;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = inspectUserFont51(bytes, file.name);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, '0')).join('');
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const dataUrl = `data:${info.mime};base64,${btoa(binary)}`;
      const record = validateUserFontRecord51({
        id: crypto.randomUUID(), familyName: info.familyName,
        fileName: file.name, format: info.format, mime: info.mime,
        sizeBytes: bytes.length, contentHash: hash,
        addedAt: new Date().toISOString(),
      });
      try {
        localStorage.setItem(`youspro59-font-${hash}`, dataUrl);
      } catch { /* storage full: font works this session */ }
      await registerUserFont(record.familyName, dataUrl);
      host.run(`إضافة خط «${record.familyName}»`, (s) => mutateProject51(s, (draft) => {
        const fonts = draft.project.userFonts ?? [];
        if (!fonts.some((f) => f.contentHash === record.contentHash)) {
          draft.project.userFonts = [...fonts, record];
        }
      }));
      host.status(`أُضيف خط «${record.familyName}» — اختره من قائمة خط النص`);
      host.render();
    } catch (e) { host.status(errText(e), true); }
  }

  /** Load stored user fonts for a freshly opened project; warn on missing. */
  async loadProjectFonts(project: Project): Promise<void> {
    const fonts = project.userFonts ?? [];
    if (fonts.length === 0) return;
    if (!this.host.yous) {
      const missing59: string[] = [];
      for (const record of fonts) {
        const dataUrl = record.contentHash
          ? localStorage.getItem(`youspro59-font-${record.contentHash}`) : null;
        if (dataUrl) await registerUserFont(record.familyName, dataUrl);
        else missing59.push(record.familyName);
      }
      if (missing59.length) {
        this.host.status(`خطوط مفقودة على هذا الجهاز: ${missing59.join('، ')} — سيظهر بديل حتى تستوردها`, true);
      }
      return;
    }
    const missing: string[] = [];
    for (const record of fonts) {
      try {
        const loaded = await this.host.yous.loadFont(record);
        if (loaded?.dataUrl) await registerUserFont(record.familyName, loaded.dataUrl);
        else missing.push(record.familyName);
      } catch { missing.push(record.familyName); }
    }
    if (missing.length) {
      this.host.status(`خطوط مفقودة على هذا الجهاز: ${missing.join('، ')} — سيظهر بديل حتى تستوردها`, true);
    }
  }

  // ------------------------------------------------------------ Openverse
  openOpenverseModal(): void {
    const host = this.host;
    if (!host.yous) {
      host.status('بحث الصور المجانية يحتاج تطبيق Electron (تنزيل آمن عبر العملية الرئيسية)', true);
      return;
    }
    openModal51('صور مجانية — Openverse', (body, close) => {
      const row = el('div', 'openverse51-search');
      const input = el('input');
      input.type = 'search';
      input.placeholder = 'ابحث بالإنجليزية عادةً: mountains, coffee…';
      input.setAttribute('aria-label', 'بحث Openverse');
      const results = el('div', 'openverse51-grid');
      const note = el('p', 'feature-note',
        'الترخيص والمصوّر يظهران على كل صورة قبل الاستيراد، ويُحفظان في اسم الوسيط.');
      const search = async () => {
        const q = input.value.trim();
        if (!q) return;
        results.replaceChildren(el('div', 'empty-note', 'جارٍ البحث…'));
        try {
          const res = await host.yous!.searchOpenverse(q);
          this.openverseResults = res.results;
          results.replaceChildren();
          if (res.error) results.append(el('div', 'empty-note', res.error));
          for (const item of res.results) {
            const card = el('div', 'openverse51-card');
            const img = el('img');
            img.src = item.thumbnailUrl || item.imageUrl;
            img.alt = item.title;
            img.loading = 'lazy';
            const meta = el('small', undefined,
              `${item.title}\n${item.creator} · رخصة ${item.license}`);
            const add = panelButton('استيراد', `استيراد «${item.title}» برخصة ${item.license}`,
              () => {
                add.disabled = true;
                void host.yous!.importOpenverse(item).then((r) => {
                  if (r.assets.length) {
                    host.mergeAssets(r.assets);
                    host.status(`استُوردت «${item.title}» (${item.license} — ${item.creator})`);
                    close();
                  } else {
                    host.status(r.errors.join(' · ') || 'فشل الاستيراد', true);
                    add.disabled = false;
                  }
                }).catch((e) => {
                  host.status(errText(e), true);
                  add.disabled = false;
                });
              });
            card.append(img, meta, add);
            results.append(card);
          }
          if (!res.results.length && !res.error) {
            results.append(el('div', 'empty-note', 'لا نتائج — جرّب كلمة أخرى.'));
          }
        } catch (e) {
          results.replaceChildren(el('div', 'empty-note', errText(e)));
        }
      };
      const btn = panelButton('بحث', 'بحث في Openverse', () => void search());
      btn.className = 'primary51';
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') void search();
      });
      row.append(input, btn);
      body.append(row, note, results);
    });
  }

  // ------------------------------------------------------------ library tabs
  /** Render a 5.1 library tab into the list. Returns true when handled. */
  renderLibraryTab(tab: string, list: HTMLElement, query: string): boolean {
    const host = this.host;
    if (tab === 'elements') {
      list.append(sectionTitle('عناصر موشن بياناتية — انقر للإضافة وحرّر البيانات من الخصائص'));
      for (const entry of searchMotion(query)) {
        const preview = livePreview((ctx, w, h, p) => {
          ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
          const raster = motionRaster(previewLayer('motion', { motion: entry.style }, p), Math.min(w / entry.style.width, h / entry.style.height));
          ctx.drawImage(raster, 0, 0, w, h);
        });
        list.append(libCard51(entry.nameAr, entry.description,
          () => this.addMotion(entry.kind), preview, undefined,
          { v: 1, source: 'browser', ref: `motion51:${entry.kind}` }));
      }
      list.append(sectionTitle('مؤثرات VFX إجرائية'));
      for (const entry of searchVfx(query)) {
        const preview = livePreview((ctx, w, h, p) => {
          const grad = ctx.createLinearGradient(0, 0, w, h);
          grad.addColorStop(0, '#1e293b'); grad.addColorStop(1, '#0f172a');
          ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(vfxRaster(previewLayer('vfx', { vfx: entry.style }, p), 0.5), 0, 0, w, h);
        });
        list.append(libCard51(entry.nameAr, `${entry.category} · ${entry.description}`,
          () => this.addVfx(entry.kind), preview, undefined,
          { v: 1, source: 'browser', ref: `vfx51:${entry.kind}` }));
      }
      list.append(sectionTitle('خلفيات إجرائية'));
      const bgGrid = el('div', 'lib51-grid');
      for (const entry of searchBackgrounds(query)) {
        const preview = livePreview((ctx, w, h, p) => {
          const bg = proceduralBackgroundRaster(previewLayer('background', {
            background: { type: 'gradient', color1: entry.style.colors[0], color2: entry.style.colors[1], angle: entry.style.angleDeg, procedural: entry.style },
          }, p), 0.5);
          if (bg) ctx.drawImage(bg, 0, 0, w, h);
        });
        bgGrid.append(libCard51(entry.nameAr, entry.description,
          () => this.addProceduralBackground(entry.kind), preview, undefined,
          { v: 1, source: 'browser', ref: `bg51:${entry.kind}` }));
      }
      list.append(bgGrid);
      list.append(sectionTitle('إيموجي (رموز نصية من خط النظام)'));
      const emojiGrid = el('div', 'lib51-emoji-grid');
      for (const entry of searchEmoji(query)) {
        const b = panelButton(entry.glyph, `${entry.nameAr} — إضافة عند المؤشر`,
          () => this.addEmoji(entry.glyph, entry.nameAr));
        b.className = 'lib51-emoji';
        b.setAttribute('aria-label', `إضافة ${entry.nameAr}`);
        makeDraggable59(b, { v: 1, source: 'browser', ref: `emoji:${entry.id}` });
        emojiGrid.append(b);
      }
      list.append(emojiGrid);
      list.append(sectionTitle('رموز اجتماعية عامة (بلا شعارات محمية)'));
      const socialGrid = el('div', 'lib51-grid');
      for (const entry of searchSocialSymbols(query)) {
        const preview = livePreview((ctx, w, h) => {
          ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
          const icon = socialSymbolCanvas(entry.id, entry.defaultColor, 96);
          ctx.drawImage(icon, w / 2 - 48, h / 2 - 48);
        });
        socialGrid.append(libCard51(entry.nameAr, entry.ctaAr || entry.category,
          () => this.addSocial(entry.id), preview, undefined,
          { v: 1, source: 'browser', ref: `social:${entry.id}` }));
      }
      list.append(socialGrid);
      const tools = el('div', 'lib-actions');
      tools.append(
        panelButton('استيراد خط محلي', 'خط TTF/OTF/WOFF بتحقق وحفظ آمن',
          () => void this.importFont()),
        panelButton('صور مجانية Openverse', 'بحث بترخيص ظاهر وتنزيل عبر Electron',
          () => this.openOpenverseModal()),
      );
      list.append(sectionTitle('خطوط وصور'), tools);
      return true;
    }
    if (tab === 'layouts') {
      list.append(sectionTitle('تقسيم شاشة وفسيفساء — يستخدم أول وسائط بصرية في المكتبة'));
      for (const entry of SPLIT_LAYOUT_CATALOG) {
        if (query && !`${entry.nameAr} ${entry.description} ${entry.keywords.join(' ')}`
          .toLowerCase().includes(query)) continue;
        const preview = livePreview((ctx, w, h) => {
          ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, w, h);
          const colors = ['#2563eb', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6',
            '#06b6d4', '#ec4899', '#84cc16', '#f97316'];
          splitLayout(entry.id).forEach((cell, i) => {
            ctx.fillStyle = colors[i % colors.length]!;
            ctx.beginPath();
            ctx.roundRect(cell.x * w, cell.y * h, cell.w * w, cell.h * h, 6);
            ctx.fill();
          });
        });
        list.append(libCard51(entry.nameAr, `${entry.cellCount} خلايا · ${entry.description}`,
          () => this.applySplitLayout(entry.id), preview, undefined,
          { v: 1, source: 'layout', ref: entry.id }));
      }
      list.append(sectionTitle('بناء تلقائي — عملية واحدة قابلة للتراجع'));
      list.append(
        libCard51('مونتاج تلقائي', 'من وسائط المكتبة على مدة ثابتة أو إيقاع BPM مع انتقالات وعنوان',
          () => this.openMontageModal(false)),
        libCard51('عرض صور Ken Burns', 'صور متسلسلة بحركة زوم/انزلاق متناوبة وتلاشٍ ناعم',
          () => this.openMontageModal(true)),
      );
      return true;
    }
    if (tab === 'animations') {
      list.append(sectionTitle('حركات دخول/خروج — حدّد مقطعاً ثم انقر (معاينة عند التمرير)'));
      for (const entry of searchAnimations(query)) {
        const preview = livePreview((ctx, w, h, p) => {
          ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
          const st = evaluateAnimation(
            { in: { preset: entry.preset, durationFrames: 45, easing: entry.defaultEasing },
              out: { preset: 'none', durationFrames: 1, easing: 'linear' } },
            Math.round(p * 44), 90, { reducedMotion: reducedMotion() });
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, st.opacityMul));
          ctx.translate(w / 2 + st.offsetX * w, h / 2 + st.offsetY * h);
          ctx.rotate((st.rotationDeg * Math.PI) / 180);
          ctx.scale(st.scaleMul * st.scaleXMul, st.scaleMul);
          ctx.fillStyle = '#fff';
          ctx.font = '700 34px Cairo, sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const text = st.charReveal !== null && st.charReveal < 1
            ? entry.preview.text.slice(0, Math.max(1,
              Math.ceil(entry.preview.text.length * (st.charReveal ?? 1))))
            : entry.preview.text;
          ctx.fillText(text, 0, 0);
          ctx.restore();
        });
        list.append(libCard51(entry.nameAr, `${entry.category} · ${entry.description}`,
          () => this.applyTextAnimation(entry.preset), preview, undefined,
          { v: 1, source: 'browser', ref: `anim51:${entry.preset}` }));
      }
      return true;
    }
    if (tab === 'transitions51') {
      list.append(sectionTitle('انتقالات — حدّد المقطع الثاني ثم انقر (معاينة حية عند التمرير)'));
      for (const entry of searchTransitions(query)) {
        const preview = livePreview((ctx, w, h, p) => {
          const st = evaluateTransition(
            { type: entry.type, durationFrames: 45, direction: entry.defaultDirection },
            p, { reducedMotion: reducedMotion() });
          ctx.fillStyle = entry.preview.colorA; ctx.fillRect(0, 0, w, h);
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, st.inOpacity));
          if (st.inClipRect) {
            const r = st.inClipRect;
            ctx.beginPath();
            ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
            ctx.clip();
          }
          if (st.inClipCircle) {
            ctx.beginPath();
            ctx.arc(st.inClipCircle.cx * w, st.inClipCircle.cy * h,
              st.inClipCircle.r * w, 0, Math.PI * 2);
            ctx.clip();
          }
          if (st.inClipPolygon?.length) {
            ctx.beginPath();
            st.inClipPolygon.forEach((pt, i) => i === 0
              ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h));
            ctx.closePath(); ctx.clip();
          }
          if (st.inClipRects?.length) {
            ctx.beginPath();
            for (const r of st.inClipRects) {
              ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
            }
            ctx.clip();
          }
          ctx.translate(w / 2 + st.inOffsetX * w, h / 2 + st.inOffsetY * h);
          ctx.rotate((st.inRotationDeg * Math.PI) / 180);
          ctx.scale(st.inScaleMul * st.inScaleXMul, st.inScaleMul);
          ctx.fillStyle = entry.preview.colorB;
          ctx.fillRect(-w / 2, -h / 2, w, h);
          ctx.restore();
          if (st.underlayOpacity > 0) {
            ctx.fillStyle = st.underlayColor ?? '#000';
            ctx.globalAlpha = st.underlayOpacity;
            ctx.fillRect(0, 0, w, h);
            ctx.globalAlpha = 1;
          }
        });
        list.append(libCard51(entry.nameAr, `${entry.category} · ${entry.description}`,
          () => this.applyTransition(entry.type), preview, undefined,
          { v: 1, source: 'browser', ref: `tr51:${entry.type}` }));
      }
      void host;
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------ inspector
  private patch(clip: Clip, label: string, p: ClipPatch, coalesce?: string): boolean {
    return this.host.run(label, (s) => updateClipProps(s, clip.id, p),
      coalesce ?? `clip51:${clip.id}:${label}`);
  }

  private slider(
    label: string, value: number, min: number, max: number, step: number,
    onValue: (v: number) => void, format: (v: number) => string = (v) => String(Math.round(v * 100) / 100),
  ): HTMLElement {
    const row = el('div', 'mask-slider-row');
    const input = el('input');
    input.type = 'range'; input.min = String(min); input.max = String(max);
    input.step = String(step); input.value = String(value);
    input.setAttribute('aria-label', label);
    const readout = el('span', 'mask-value', format(value));
    input.addEventListener('input', () => {
      const v = Number(input.value);
      readout.textContent = format(v);
      onValue(v);
    });
    input.addEventListener('change', () => window.setTimeout(() => this.host.render(), 0));
    row.append(el('label', undefined, label), input, readout);
    return row;
  }

  private textField(
    label: string, value: string, onValue: (v: string) => void, wide = false,
  ): HTMLElement {
    const wrap = el('div', `field${wide ? ' wide' : ''}`);
    const input = el('input');
    input.type = 'text'; input.value = value;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => onValue(input.value));
    input.addEventListener('change', () => window.setTimeout(() => this.host.render(), 0));
    wrap.append(el('label', undefined, label), input);
    return wrap;
  }

  private colorField51(
    label: string, value: string, onValue: (v: string) => void,
  ): HTMLElement {
    const wrap = el('div', 'field');
    const input = el('input');
    input.type = 'color'; input.value = value;
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => onValue(input.value));
    input.addEventListener('change', () => window.setTimeout(() => this.host.render(), 0));
    wrap.append(el('label', undefined, label), input);
    return wrap;
  }

  /** All 5.1 inspector sections for one selected clip. */
  inspectorSection(clip: Clip): HTMLElement {
    const host = this.host;
    const root = el('section', 'feature-section feature51');
    root.setAttribute('aria-label', 'أدوات 5.1');
    root.append(el('h3', undefined, 'أدوات 5.1 — مؤثرات وسرعة وصوت وربط'));

    // Quick actions row.
    const actions = el('div', 'panel-actions');
    actions.append(
      panelButton('نسخ', 'نسخ المحدد (Ctrl+C)', () => this.copySelection()),
      panelButton('لصق عند المؤشر', 'لصق الحافظة عند المؤشر (Ctrl+V)',
        () => void this.pasteAtPlayhead()),
      panelButton('مقطع مركّب', 'تجميع المحدد في تسلسل متداخل', () => this.makeCompound()),
      panelButton('تلاشٍ متقاطع', 'تلاشٍ صوت/صورة مع الجار السابق',
        () => this.crossfadeSelected()),
    );
    if (clip.kind === 'sequence') {
      actions.append(panelButton('فتح المركّب', 'تحرير التسلسل الداخلي',
        () => this.openCompound()));
    }
    root.append(actions);

    // Motion element data editor.
    if (clip.kind === 'motion' && clip.motion) {
      const m = clip.motion;
      const set = (patch: Partial<MotionStyle>, label = 'بيانات عنصر الموشن') =>
        this.patch(clip, label, { motion: { ...m, ...patch } });
      const grid = el('div', 'field-grid');
      grid.append(
        this.textField('العنوان', m.title, (v) => set({ title: v }), true),
        this.textField('العنوان الفرعي', m.subtitle, (v) => set({ subtitle: v }), true),
        this.textField('التسميات (بفواصل)', m.labels.join('، '),
          (v) => set({ labels: v.split(/[،,]/).map((x) => x.trim()).filter(Boolean) }), true),
        this.textField('القيم (بفواصل)', m.values.join(', '), (v) => {
          const values = v.split(/[،,]/).map((x) => Number(x.trim()))
            .filter((x) => Number.isFinite(x));
          if (values.length) set({ values });
        }, true),
        this.textField('الوحدة', m.unit, (v) => set({ unit: v })),
        numInput('منازل عشرية', m.decimals, '1', (v) => set({ decimals: Math.round(v) })),
        numInput('العرض', m.width, '10', (v) => set({ width: v })),
        numInput('الارتفاع', m.height, '10', (v) => set({ height: v })),
        this.colorField51('لون الخلفية', m.backgroundColor,
          (v) => set({ backgroundColor: v })),
        this.colorField51('لون النص', m.textColor, (v) => set({ textColor: v })),
        checkInput('حركة دخول البيانات', m.animate, (v) => set({ animate: v })),
      );
      root.append(el('h4', undefined, 'بيانات عنصر الموشن'), grid);
      if (m.kind === 'route') {
        const routeWrap = el('div', 'field wide');
        const area = el('textarea');
        area.rows = 4;
        area.value = m.routePoints.map((p) => `${p.label}, ${p.x}, ${p.y}`).join('\n');
        area.setAttribute('aria-label', 'نقاط المسار: الاسم، س، ص في كل سطر');
        area.addEventListener('change', () => {
          const points = area.value.split('\n').map((line) => {
            const [label, x, y] = line.split(',').map((t) => t.trim());
            return { label: label ?? '', x: Number(x), y: Number(y) };
          }).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
          if (points.length >= 2) set({ routePoints: points }, 'نقاط مسار الخريطة');
          else host.status('المسار يحتاج نقطتين على الأقل بصيغة: الاسم، س، ص', true);
        });
        routeWrap.append(el('label', undefined, 'نقاط المسار (الاسم، س 0–1، ص 0–1)'), area);
        root.append(routeWrap);
      }
    }

    // VFX parameters.
    if (clip.kind === 'vfx' && clip.vfx) {
      const v = clip.vfx;
      const set = (patch: Partial<VfxStyle>) =>
        this.patch(clip, 'معاملات المؤثر البصري', { vfx: { ...v, ...patch } });
      root.append(el('h4', undefined, 'معاملات المؤثر البصري'));
      root.append(
        this.slider('الشدة', v.intensity, 0, 1, 0.01, (x) => set({ intensity: x })),
        this.slider('العدد', v.count, 0, 1200, 1, (x) => set({ count: Math.round(x) }),
          (x) => String(Math.round(x))),
        this.slider('الحجم', v.size, 0.001, 0.5, 0.001, (x) => set({ size: x })),
        this.slider('السرعة', v.speed, 0, 4, 0.05, (x) => set({ speed: x })),
        this.slider('الشفافية', v.opacity, 0, 1, 0.01, (x) => set({ opacity: x })),
        this.slider('الاتجاه °', v.angleDeg, -180, 180, 1, (x) => set({ angleDeg: x }),
          (x) => `${Math.round(x)}°`),
      );
      const grid = el('div', 'field-grid');
      grid.append(
        this.colorField51('اللون الأساسي', v.color, (x) => set({ color: x })),
        this.colorField51('اللون الثاني', v.secondaryColor,
          (x) => set({ secondaryColor: x })),
        numInput('البذرة', v.seed, '1', (x) => set({ seed: Math.round(x) })),
      );
      root.append(grid);
    }

    // Clip effects (visual clips).
    if (clip.kind !== 'caption') {
      const fx = normalizeClipEffects(clip.effects ?? defaultClipEffects());
      const setFx = (next: ClipEffects) =>
        this.patch(clip, 'مؤثرات المقطع', { effects: next });
      const details = el('details', 'advanced51');
      details.open = Boolean(clip.effects);
      details.append(el('summary', undefined, 'مؤثرات المقطع: تمويه/حدة/توهج/حبيبات/لوني/بكسلة'));
      const rows: [string, boolean, number, number, number, (on: boolean, v: number) => ClipEffects][] = [
        ['تمويه', fx.blur.enabled, fx.blur.radiusPx, 0, 48,
          (on, v) => ({ ...fx, blur: { enabled: on, radiusPx: v } })],
        ['حدة', fx.sharpen.enabled, fx.sharpen.amount, 0, 2,
          (on, v) => ({ ...fx, sharpen: { enabled: on, amount: v } })],
        ['توهج', fx.glow.enabled, fx.glow.intensity, 0, 2,
          (on, v) => ({ ...fx, glow: { ...fx.glow, enabled: on, intensity: v } })],
        ['حبيبات', fx.grain.enabled, fx.grain.amount, 0, 1,
          (on, v) => ({ ...fx, grain: { ...fx.grain, enabled: on, amount: v } })],
        ['انحراف لوني', fx.chromatic.enabled, fx.chromatic.shiftPx, 0, 24,
          (on, v) => ({ ...fx, chromatic: { ...fx.chromatic, enabled: on, shiftPx: v } })],
        ['بكسلة', fx.pixelate.enabled, fx.pixelate.blockSizePx, 1, 64,
          (on, v) => ({ ...fx, pixelate: { enabled: on, blockSizePx: Math.max(1, Math.round(v)) } })],
      ];
      for (const [label, on, value, min, max, make] of rows) {
        const wrap = el('div', 'fx51-row');
        const check = el('input');
        check.type = 'checkbox'; check.checked = on;
        check.setAttribute('aria-label', `تفعيل ${label}`);
        check.addEventListener('change', () => {
          setFx(make(check.checked, value));
          window.setTimeout(() => host.render(), 0);
        });
        wrap.append(check, this.slider(label, value, min, max,
          max > 10 ? 0.5 : 0.01, (v) => setFx(make(true, v))));
        details.append(wrap);
      }
      details.append(el('p', 'feature-note',
        'كي فريم المؤثرات من مساحة الحركة (fxBlur…fxPixelate). المعاينة مخفّضة الدقة عند الحاجة للسلاسة؛ التصدير كامل.'));
      root.append(details);
    }

    // Free mask + skew/quad + parent/depth.
    if (clip.kind !== 'caption') {
      const details = el('details', 'advanced51');
      details.append(el('summary', undefined, 'قناع حر ومنظور وربط طبقات وعمق'));
      const free = clip.freeMask;
      const maskActions = el('div', 'panel-actions');
      maskActions.append(
        panelButton(free ? 'إزالة القناع الحر' : 'قناع مسار حر',
          'مسار نقاط قابل للتحرير مع تنعيم حواف', () => {
            this.patch(clip, free ? 'إزالة القناع الحر' : 'قناع مسار حر',
              { freeMask: free ? null : defaultFreeMask() });
            window.setTimeout(() => host.render(), 0);
          }),
      );
      if (free) {
        maskActions.append(
          panelButton('نقطة +', 'إضافة نقطة في منتصف أطول ضلع', () => {
            const pts = free.points;
            let best = 0; let bestLen = -1;
            pts.forEach((p, i) => {
              const q = pts[(i + 1) % pts.length]!;
              const len = Math.hypot(q.x - p.x, q.y - p.y);
              if (len > bestLen) { bestLen = len; best = i; }
            });
            const a = pts[best]!; const b = pts[(best + 1) % pts.length]!;
            const next = [...pts];
            next.splice(best + 1, 0, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            this.patch(clip, 'إضافة نقطة قناع', { freeMask: { ...free, points: next } });
            window.setTimeout(() => host.render(), 0);
          }),
          panelButton('نقطة −', 'حذف آخر نقطة (يبقى 3 على الأقل)', () => {
            if (free.points.length <= 3) {
              host.status('القناع الحر يحتاج 3 نقاط على الأقل', true);
              return;
            }
            this.patch(clip, 'حذف نقطة قناع',
              { freeMask: { ...free, points: free.points.slice(0, -1) } });
            window.setTimeout(() => host.render(), 0);
          }),
        );
      }
      details.append(maskActions);
      if (free) {
        details.append(
          this.slider('تنعيم حواف القناع', free.feather, 0, 0.5, 0.005,
            (v) => this.patch(clip, 'تنعيم القناع الحر',
              { freeMask: { ...free, feather: v } })),
          checkInput('عكس القناع الحر', free.invert, (v) => {
            this.patch(clip, 'عكس القناع الحر', { freeMask: { ...free, invert: v } });
            window.setTimeout(() => host.render(), 0);
          }),
        );
        free.points.forEach((point, i) => {
          const grid = el('div', 'field-grid');
          grid.append(
            numInput(`نقطة ${i + 1} س`, point.x, '0.01', (v) => {
              const points = free.points.map((p, j) => j === i ? { ...p, x: v } : p);
              this.patch(clip, 'تحريك نقطة قناع', { freeMask: { ...free, points } });
            }),
            numInput(`نقطة ${i + 1} ص`, point.y, '0.01', (v) => {
              const points = free.points.map((p, j) => j === i ? { ...p, y: v } : p);
              this.patch(clip, 'تحريك نقطة قناع', { freeMask: { ...free, points } });
            }),
          );
          details.append(grid);
        });
      }
      const quad = normalizeSkewQuad(clip.skewQuad ?? defaultSkewQuad());
      const setQuad = (next: typeof quad) =>
        this.patch(clip, 'ميل/منظور', { skewQuad: next });
      details.append(
        this.slider('ميل أفقي °', quad.skewXDeg, -45, 45, 0.5,
          (v) => setQuad({ ...quad, skewXDeg: v }), (v) => `${Math.round(v)}°`),
        this.slider('ميل عمودي °', quad.skewYDeg, -45, 45, 0.5,
          (v) => setQuad({ ...quad, skewYDeg: v }), (v) => `${Math.round(v)}°`),
      );
      const cornerNames = ['علوي أيسر', 'علوي أيمن', 'سفلي أيمن', 'سفلي أيسر'];
      quad.corners.forEach((corner, i) => {
        const grid = el('div', 'field-grid');
        const setCorner = (axis: 'x' | 'y', v: number) => {
          const corners = quad.corners.map((c, j) =>
            j === i ? { ...c, [axis]: v } : c) as typeof quad.corners;
          setQuad({ ...quad, corners });
        };
        grid.append(
          numInput(`زاوية ${cornerNames[i]} س`, corner.x, '0.01',
            (v) => setCorner('x', v)),
          numInput(`زاوية ${cornerNames[i]} ص`, corner.y, '0.01',
            (v) => setCorner('y', v)),
        );
        details.append(grid);
      });
      const s = seqOf(host);
      const parents: [string, string][] = [['', 'بلا أب'],
        ...s.tracks.flatMap((t) => t.clips)
          .filter((c) => c.id !== clip.id)
          .map((c): [string, string] => [c.id, c.name])];
      const grid = el('div', 'field-grid');
      grid.append(selectInput('الطبقة الأب', clip.parentClipId ?? '', parents, (v) => {
        this.patch(clip, 'ربط طبقة أب', { parentClipId: v || null });
        window.setTimeout(() => host.render(), 0);
      }));
      details.append(grid);
      details.append(this.slider('عمق البارالاكس', clip.depth ?? 0, 0, 1, 0.01,
        (v) => this.patch(clip, 'عمق البارالاكس', { depth: v })));
      root.append(details);
    }

    // Text filters.
    if (clip.kind === 'text' && clip.textStyle) {
      const filters = normalizeTextFilters(clip.textStyle.filters ?? defaultTextFilters());
      const setFilters = (next: typeof filters) =>
        this.patch(clip, 'فلاتر النص', {
          textStyle: { ...clip.textStyle!, filters: next },
        });
      const details = el('details', 'advanced51');
      details.append(el('summary', undefined, 'فلاتر النص: ظل/توهج/حد/تدرج'));
      const presetRow = el('div', 'panel-actions');
      const presetNames: Record<string, string> = {
        'soft-shadow': 'ظل ناعم', neon: 'نيون', 'bold-outline': 'حد عريض',
        'gold-gradient': 'ذهبي', 'sunset-gradient': 'غروب',
      };
      for (const [id, preset] of Object.entries(TEXT_FILTER_PRESETS)) {
        presetRow.append(panelButton(presetNames[id] ?? id, 'تطبيق فلتر نص جاهز', () => {
          setFilters(clone(preset));
          window.setTimeout(() => host.render(), 0);
        }));
      }
      details.append(presetRow);
      const toggles: [string, boolean, (on: boolean) => typeof filters][] = [
        ['ظل', filters.shadow.enabled,
          (on) => ({ ...filters, shadow: { ...filters.shadow, enabled: on } })],
        ['توهج', filters.glow.enabled,
          (on) => ({ ...filters, glow: { ...filters.glow, enabled: on } })],
        ['حد', filters.outline.enabled,
          (on) => ({ ...filters, outline: { ...filters.outline, enabled: on } })],
        ['تدرج لوني', filters.gradient.enabled,
          (on) => ({ ...filters, gradient: { ...filters.gradient, enabled: on } })],
      ];
      for (const [label, on, make] of toggles) {
        details.append(checkInput(label, on, (v) => {
          setFilters(make(v));
          window.setTimeout(() => host.render(), 0);
        }));
      }
      const grid = el('div', 'field-grid');
      grid.append(
        this.colorField51('لون التوهج', filters.glow.color,
          (v) => setFilters({ ...filters, glow: { ...filters.glow, color: v, enabled: true } })),
        this.colorField51('لون الحد', filters.outline.color,
          (v) => setFilters({ ...filters, outline: { ...filters.outline, color: v, enabled: true } })),
        this.colorField51('تدرج 1', filters.gradient.color1,
          (v) => setFilters({ ...filters, gradient: { ...filters.gradient, color1: v, enabled: true } })),
        this.colorField51('تدرج 2', filters.gradient.color2,
          (v) => setFilters({ ...filters, gradient: { ...filters.gradient, color2: v, enabled: true } })),
      );
      details.append(grid);
      root.append(details);
    }

    // Speed curve + reverse (media/sequence).
    if (clip.kind === 'media' || clip.kind === 'sequence') {
      const details = el('details', 'advanced51');
      details.open = Boolean(clip.speedCurve);
      details.append(el('summary', undefined, 'منحنى السرعة والعكس'));
      const presetRow = el('div', 'panel-actions');
      for (const preset of SPEED_CURVE_PRESETS) {
        presetRow.append(panelButton(preset.labelAr, 'تطبيق منحنى سرعة جاهز قابل للتحرير', () => {
          this.patch(clip, `منحنى سرعة: ${preset.labelAr}`,
            { speedCurve: clone(preset.curve) });
          window.setTimeout(() => host.render(), 0);
        }));
      }
      presetRow.append(panelButton('إلغاء المنحنى', 'عودة للسرعة الثابتة', () => {
        this.patch(clip, 'إلغاء منحنى السرعة', { speedCurve: null });
        window.setTimeout(() => host.render(), 0);
      }));
      details.append(presetRow);
      const curve: SpeedCurve = normalizeSpeedCurve(clip.speedCurve
        ?? { keyframes: [{ at: 0, speed: 1 }, { at: 1, speed: 1 }] });
      const setCurve = (next: SpeedCurve) =>
        this.patch(clip, 'منحنى السرعة', { speedCurve: normalizeSpeedCurve(next) });
      curve.keyframes.forEach((kf, i) => {
        const grid = el('div', 'field-grid');
        grid.append(
          numInput(`نقطة ${i + 1}: الموضع 0–1`, kf.at, '0.05', (v) => {
            const keyframes = curve.keyframes.map((k, j) =>
              j === i ? { ...k, at: Math.min(1, Math.max(0, v)) } : k);
            setCurve({ ...curve, keyframes });
          }),
          numInput(`نقطة ${i + 1}: السرعة ×`, kf.speed, '0.1', (v) => {
            const keyframes = curve.keyframes.map((k, j) =>
              j === i ? { ...k, speed: v } : k);
            setCurve({ ...curve, keyframes });
          }),
        );
        details.append(grid);
      });
      const curveActions = el('div', 'panel-actions');
      curveActions.append(
        panelButton('نقطة سرعة +', 'إضافة نقطة في المنتصف', () => {
          setCurve({ ...curve, keyframes: [...curve.keyframes, { at: 0.5, speed: 1 }] });
          window.setTimeout(() => host.render(), 0);
        }),
        panelButton('نقطة سرعة −', 'حذف آخر نقطة داخلية', () => {
          if (curve.keyframes.length <= 2) {
            host.status('منحنى السرعة يحتاج نقطتين على الأقل', true);
            return;
          }
          setCurve({ ...curve, keyframes: curve.keyframes.slice(0, -1) });
          window.setTimeout(() => host.render(), 0);
        }),
      );
      details.append(curveActions,
        checkInput('عكس اتجاه التشغيل', curve.reverse ?? false, (v) => {
          setCurve({ ...curve, reverse: v });
          window.setTimeout(() => host.render(), 0);
        }),
        el('p', 'feature-note',
          'المدة على التايملاين ثابتة؛ شكل المنحنى يوزّع السرعة داخل المقطع في المعاينة والتصدير.'));
      root.append(details);
    }

    // Audio FX.
    if (clip.kind === 'media' || clip.kind === 'sequence') {
      const fx: AudioFxSettings = normalizeAudioFx(clip.audioFx ?? defaultAudioFx());
      const setFx = (next: AudioFxSettings) =>
        this.patch(clip, 'مؤثرات صوت المقطع', { audioFx: normalizeAudioFx(next) });
      const details = el('details', 'advanced51');
      details.open = Boolean(clip.audioFx);
      details.append(el('summary', undefined, 'صوت المقطع: طبقة/صدى/تنقية/صفير/طنين/عكس'));
      const presetRow = el('div', 'panel-actions');
      for (const preset of AUDIO_FX_PRESETS) {
        presetRow.append(panelButton(preset.labelAr, 'إعداد صوت جاهز مضبوط', () => {
          setFx(clone(preset.fx));
          window.setTimeout(() => host.render(), 0);
        }));
      }
      presetRow.append(panelButton('تصفير الصوت', 'إلغاء مؤثرات صوت المقطع', () => {
        this.patch(clip, 'تصفير مؤثرات الصوت', { audioFx: null });
        window.setTimeout(() => host.render(), 0);
      }));
      details.append(presetRow);
      details.append(
        this.slider('طبقة الصوت (نصف نغمة)', fx.pitchSemitones, -12, 12, 0.5,
          (v) => setFx({ ...fx, pitchSemitones: v })),
        this.slider('صدى', fx.echoMix, 0, 0.55, 0.01,
          (v) => setFx({ ...fx, echoMix: v })),
        this.slider('تأخير الصدى ms', fx.echoDelayMs, 40, 1000, 10,
          (v) => setFx({ ...fx, echoDelayMs: v }), (v) => `${Math.round(v)}ms`),
        this.slider('تنقية ضوضاء', fx.denoise, 0, 1, 0.01,
          (v) => setFx({ ...fx, denoise: v })),
        this.slider('إزالة صفير', fx.deess, 0, 1, 0.01,
          (v) => setFx({ ...fx, deess: v })),
        this.slider('مرشح طنين', fx.humAmount, 0, 1, 0.01,
          (v) => setFx({ ...fx, humAmount: v })),
      );
      const grid = el('div', 'field-grid');
      grid.append(
        selectInput('تردد الطنين', String(fx.humHz),
          [['50', '50 Hz'], ['60', '60 Hz']],
          (v) => setFx({ ...fx, humHz: Number(v) })),
        checkInput('عكس الصوت', fx.reverse, (v) => {
          setFx({ ...fx, reverse: v });
          window.setTimeout(() => host.render(), 0);
        }),
      );
      details.append(grid);
      const vadRow = el('div', 'panel-actions');
      vadRow.append(panelButton('كشف الكلام VAD وخفض ذكي',
        'تحليل صوت هذا المقطع وبناء خفض كسب على مقاطع الموسيقى المتزامنة',
        () => void this.vadDuck(clip)));
      details.append(vadRow);
      root.append(details);
    }

    // Motion/camera presets.
    if (clip.kind !== 'caption' && clip.kind !== 'adjustment') {
      const details = el('details', 'advanced51');
      details.append(el('summary', undefined, 'قوالب حركة وكاميرا جاهزة (قابلة للتحرير)'));
      const row = el('div', 'panel-actions');
      for (const preset of MOTION_PRESETS) {
        row.append(panelButton(preset.labelAr, preset.descriptionAr, () => {
          const s = seqOf(host);
          const tracks = generateMotionPreset(preset.id, {
            durationFrames: clipDurationFrames(clip),
            width: s.width, height: s.height,
          });
          const baseX = clip.transform.x; const baseY = clip.transform.y;
          const position = tracks.position.map((kf) => ({
            ...kf,
            value: Array.isArray(kf.value)
              ? [baseX + (kf.value[0] ?? 0), baseY + (kf.value[1] ?? 0)]
              : kf.value,
          }));
          host.run(`قالب حركة: ${preset.labelAr}`, (st) =>
            setClipKeyframes(st, clip.id, {
              ...(clip.keyframes ?? {}),
              position, scale: tracks.scale, rotation: tracks.rotation,
            }));
        }));
      }
      details.append(row);
      root.append(details);
    }

    // 5.4 unified inspector (Transform/Opacity/Crop/Effects/Color/Audio/
    // Speed/Keyframes) — every control bound to this clip via host.run.
    const insp54Root = el('div', 'inspector54-slot');
    root.append(insp54Root);
    new Inspector54(insp54Root, {
      getClip: () => {
        const found = findClip(seqOf(host), clip.id);
        return found ? { track: found.track, clip: found.clip } : undefined;
      },
      run: (label, fn, coalesce) => host.run(label, fn, coalesce),
      status: (msg, isError) => host.status(msg, isError),
      playheadLocalFrame: () => Math.max(0,
        host.state().session.playheadFrame - clip.startFrame),
      fps: () => fpsOf(host),
      render: () => host.render(true),
    }).render();
    return root;
  }

  /** VAD: analyze selected clip speech; duck overlapping other audio clips. */
  private async vadDuck(clip: Clip): Promise<void> {
    const host = this.host;
    if (!host.yous || !clip.mediaId) {
      host.status('كشف الكلام يحتاج مقطع وسائط في تطبيق Electron', true);
      return;
    }
    try {
      host.status('جارٍ تحليل الكلام…');
      const wave = await host.yous.audioWaveform(clip.mediaId, 2048);
      const frameDb = wave.peaks.map((p) => {
        const peak = Math.max(Math.abs(p.min), Math.abs(p.max), 1e-6);
        return 20 * Math.log10(peak);
      });
      const hopSec = wave.durationSec / Math.max(1, frameDb.length);
      const regions = detectSpeechFromFrameDb(frameDb, hopSec);
      if (regions.length === 0) {
        host.status('لم يُكتشف كلام واضح في هذا المقطع', true);
        return;
      }
      const s = seqOf(host);
      const fps = fpsOf(host);
      const envelope = speechDuckEnvelope(regions, wave.durationSec, { amountDb: 9 });
      // Map envelope (source seconds) to timeline frames of overlapping clips.
      const targets = s.tracks.flatMap((t) => t.clips).filter((c) =>
        c.id !== clip.id && c.mediaId
        && c.startFrame < clipEndFrame(clip) && clipEndFrame(c) > clip.startFrame);
      if (targets.length === 0) {
        host.status(`كُشف ${regions.length} منطقة كلام — لا مقطع صوت متزامن لخفضه`);
        return;
      }
      const ok = host.run('خفض ذكي بكشف الكلام', (st) => {
        let next = st;
        for (const target of targets) {
          const keyframes = envelope.map((point) => {
            const timelineFrame = clip.startFrame
              + Math.round((point.timeSec * fps - clip.sourceIn) / clip.speed);
            return {
              frame: Math.min(clipDurationFrames(target) - 1,
                Math.max(0, timelineFrame - target.startFrame)),
              value: target.audio.gainDb + point.gainDb,
              easing: 'linear' as const,
            };
          }).filter((kf, i, arr) => i === 0 || kf.frame > arr[i - 1]!.frame);
          next = setClipKeyframes(next, target.id, {
            ...(target.keyframes ?? {}), audioGainDb: keyframes,
          });
        }
        return next;
      });
      if (ok) {
        host.status(`كُشف ${regions.length} منطقة كلام وخُفض ${targets.length} مقطعاً متزامناً بكي فريم قابلة للتحرير`);
      }
    } catch (e) {
      host.status(`فشل كشف الكلام: ${errText(e)}`, true);
    }
  }
}

function baseClip51(partial: Partial<Clip> & Pick<Clip,
  'kind' | 'name' | 'trackId' | 'startFrame' | 'sourceIn' | 'sourceOut'>): Clip {
  return {
    id: newId(), speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    opacity: 1, blendMode: 'normal', muted: false,
    adjustment: { brightness: 0, contrast: 1, saturation: 1 },
    grade: gradeFromAdjustment({ brightness: 0, contrast: 1, saturation: 1 }),
    audio: { gainDb: 0, pan: 0 },
    ...partial,
  } as Clip;
}

