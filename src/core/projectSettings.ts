// YOUS-PRO Studio 5.9: editable project / sequence settings.
//
// Asil asked where the basic project settings live (video dimensions,
// frame rate, …). Before 5.9 they were read-only in the inspector and
// export settings were separate. This module is the single command
// behind the new «إعدادات المشروع» dialog: project name, sequence name,
// dimensions (presets + custom), frame rate, audio sample rate and the
// sequence background colour. It runs through mutateProject51, so the
// whole change is one undo step, fully re-validated, and locked tracks
// keep their 5.9 protection.
//
// Frame-rate change decision (documented, tested): RETIME, do not just
// relabel. Every frame-based position in the active sequence is scaled
// by newFps/oldFps so wall-clock timing is preserved:
//   - clip startFrame and timeline duration (via the source range),
//   - sourceIn/sourceOut for media/element clips (their source frames
//     are expressed in sequence-fps units: sourceTime = frame / fps),
//   - animation / transition / fade lengths, clip keyframe frames,
//     camera keyframes, markers, tracking/stabilization point frames,
//     stabilization smoothing window, playhead and in/out points.
//   - Caption cues are millisecond-based already, so they need no
//     scaling — their timing is preserved exactly.
//   - A nested-sequence clip inside the retimed sequence keeps its
//     source range (inner-sequence frames) and its speed is divided by
//     the ratio, so it covers the same inner span in the new duration.
//   - Container clips in OTHER sequences that reference the retimed
//     sequence get source range × ratio and speed × ratio, preserving
//     both their outer duration and the inner span they show.
// Rounding: Math.round (half up) per value, durations clamped to >= 1
// frame. Two consequences are accepted and documented in the dialog:
// a position/duration can move by at most half a new frame, and when
// rounding would make two clips on a track overlap, the later clip is
// shifted right by the minimum needed (order and durations preserved,
// never an overlap, never a deletion). Keyframes that collide after
// scaling keep the later keyframe's value at that frame.
// Locked tracks: retiming rewrites clip timing, which is exactly what
// the 5.9 lock protects, so an fps change is refused with a clear
// message while any affected track (in this sequence, or holding a
// container clip elsewhere) is locked and non-empty. Name/dimension/
// sample-rate/background changes do not touch clips and stay allowed.
import {
  activeSequence, clipDurationFrames, clipEndFrame, fpsValue,
  type Clip, type EditorState, type KeyframeTrack, type Rational,
  type Sequence, type Track,
} from './model.js';
import { CommandError, mutateProject51 } from './timeline.js';

export interface DimensionPreset {
  id: string;
  labelAr: string;
  labelEn: string;
  width: number;
  height: number;
}

/** Ready-made frame sizes offered in the dialog (custom stays possible). */
export const DIMENSION_PRESETS: readonly DimensionPreset[] = [
  { id: 'fhd', labelAr: '1920×1080 أفقي (Full HD)', labelEn: '1920×1080 landscape (Full HD)', width: 1920, height: 1080 },
  { id: 'hd', labelAr: '1280×720 أفقي (HD)', labelEn: '1280×720 landscape (HD)', width: 1280, height: 720 },
  { id: 'uhd', labelAr: '3840×2160 أفقي (4K)', labelEn: '3840×2160 landscape (4K)', width: 3840, height: 2160 },
  { id: 'vertical', labelAr: '1080×1920 عمودي (ريلز/شورتس)', labelEn: '1080×1920 vertical (Reels/Shorts)', width: 1080, height: 1920 },
  { id: 'square', labelAr: '1080×1080 مربع', labelEn: '1080×1080 square', width: 1080, height: 1080 },
];

export interface FpsPreset {
  id: string;
  label: string;
  fps: Rational;
}

/** Frame rates offered in the dialog; 29.97 is the exact NTSC rational. */
export const FPS_PRESETS: readonly FpsPreset[] = [
  { id: '24', label: '24', fps: { num: 24, den: 1 } },
  { id: '25', label: '25', fps: { num: 25, den: 1 } },
  { id: '29.97', label: '29.97', fps: { num: 30000, den: 1001 } },
  { id: '30', label: '30', fps: { num: 30, den: 1 } },
  { id: '50', label: '50', fps: { num: 50, den: 1 } },
  { id: '60', label: '60', fps: { num: 60, den: 1 } },
];

/** Sample rates the export path already supports (44100/48000/96000). */
export const SAMPLE_RATE_PRESETS: readonly number[] = [44100, 48000, 96000];

/** Custom-dimension bounds: even (codec-friendly), 16..7680 per side,
 *  at most an 8K frame of pixels so preview/export stay feasible. */
export const DIMENSION_LIMITS = {
  min: 16, max: 7680, maxPixels: 7680 * 4320,
} as const;

export interface ProjectSettingsPatch {
  projectName?: string;
  sequenceName?: string;
  width?: number;
  height?: number;
  fps?: Rational;
  sampleRate?: number;
  backgroundColor?: string;
}

function fail(msg: string): never {
  throw new CommandError('PROJECT_SETTINGS', msg);
}

export function fpsEqual(a: Rational, b: Rational): boolean {
  return a.num * b.den === b.num * a.den;
}

/**
 * Validate a settings patch against the current sequence. Dimension
 * rules (even, bounds) apply only when the size actually changes, so a
 * legacy project with odd dimensions can still rename/recolour; a
 * non-preset current fps/sampleRate likewise stays valid until changed.
 * Returns Arabic error strings (empty = valid) for the dialog to show.
 */
export function validateProjectSettingsPatch(
  patch: ProjectSettingsPatch,
  current: Pick<Sequence, 'width' | 'height' | 'fps' | 'sampleRate'>,
): string[] {
  const errors: string[] = [];
  if (patch.projectName !== undefined) {
    const name = patch.projectName.trim();
    if (!name) errors.push('اسم المشروع لا يمكن أن يكون فارغاً');
    else if (name.length > 512) errors.push('اسم المشروع أطول من 512 حرفاً');
  }
  if (patch.sequenceName !== undefined) {
    const name = patch.sequenceName.trim();
    if (!name) errors.push('اسم التسلسل لا يمكن أن يكون فارغاً');
    else if (name.length > 256) errors.push('اسم التسلسل أطول من 256 حرفاً');
  }
  const width = patch.width ?? current.width;
  const height = patch.height ?? current.height;
  if (width !== current.width || height !== current.height) {
    for (const [label, value] of [['العرض', width], ['الارتفاع', height]] as const) {
      if (!Number.isInteger(value)) {
        errors.push(`${label} يجب أن يكون عدداً صحيحاً من البكسلات`);
      } else if (value < DIMENSION_LIMITS.min || value > DIMENSION_LIMITS.max) {
        errors.push(
          `${label} يجب أن يكون بين ${DIMENSION_LIMITS.min} و${DIMENSION_LIMITS.max} بكسل`);
      } else if (value % 2 !== 0) {
        errors.push(`${label} يجب أن يكون زوجياً (متطلب ترميز الفيديو)`);
      }
    }
    if (Number.isInteger(width) && Number.isInteger(height)
      && width * height > DIMENSION_LIMITS.maxPixels) {
      errors.push('الأبعاد تتجاوز حد 7680×4320 بكسل');
    }
  }
  if (patch.fps !== undefined && !fpsEqual(patch.fps, current.fps)) {
    const { num, den } = patch.fps;
    if (!Number.isInteger(num) || !Number.isInteger(den) || num <= 0 || den <= 0) {
      errors.push('معدل الإطارات غير صالح');
    } else if (!FPS_PRESETS.some((p) => fpsEqual(p.fps, patch.fps!))) {
      errors.push('اختر معدل إطارات من القائمة (24/25/29.97/30/50/60)');
    }
  }
  if (patch.sampleRate !== undefined && patch.sampleRate !== current.sampleRate
    && !SAMPLE_RATE_PRESETS.includes(patch.sampleRate)) {
    errors.push('اختر معدل صوت من القائمة (44100/48000/96000)');
  }
  if (patch.backgroundColor !== undefined
    && !/^#[0-9a-f]{6}$/i.test(patch.backgroundColor)) {
    errors.push('لون الخلفية يجب أن يكون بصيغة #rrggbb');
  }
  return errors;
}

// ------------------------------------------------------------ fps retime

const scaleFrame = (frame: number, ratio: number): number =>
  Math.round(frame * ratio);
const scaleDuration = (frames: number, ratio: number): number =>
  Math.max(1, Math.round(frames * ratio));

function retimeKeyframeTrack(track: KeyframeTrack, ratio: number): KeyframeTrack {
  const out: KeyframeTrack = [];
  for (const kf of track) {
    const frame = scaleFrame(kf.frame, ratio);
    const last = out[out.length - 1];
    // Colliding keyframes after scaling: the later value wins.
    if (last && last.frame === frame) out[out.length - 1] = { ...kf, frame };
    else out.push({ ...kf, frame });
  }
  return out;
}

function retimeClip(clip: Clip, ratio: number): void {
  const oldDuration = clipDurationFrames(clip);
  const newDuration = scaleDuration(oldDuration, ratio);
  clip.startFrame = scaleFrame(clip.startFrame, ratio);
  if (clip.kind === 'sequence') {
    // Source range is in the inner sequence's frames (unchanged fps):
    // keep the span, divide speed so the same inner span fills the
    // scaled timeline duration.
    const speed = clip.speed / ratio;
    if (speed < 0.05 || speed > 20) {
      fail(`لا يمكن تحويل معدل الإطارات: سرعة المقطع المركّب «${clip.name}» `
        + 'ستخرج عن النطاق المسموح (0.05–20)');
    }
    clip.speed = speed;
    // Rounding: nudge the span so the duration lands on newDuration.
    const span = clip.sourceOut - clip.sourceIn;
    const wantSpan = Math.max(1, Math.round(newDuration * clip.speed));
    if (Math.abs(wantSpan - span) <= 1) clip.sourceOut = clip.sourceIn + wantSpan;
  } else {
    // Media/element source frames are sequence-fps units: scale both
    // ends (preserves source in/out times), then fix the span by at
    // most a frame or two so the timeline duration is the scaled one.
    clip.sourceIn = scaleFrame(clip.sourceIn, ratio);
    clip.sourceOut = Math.max(clip.sourceIn + 1, scaleFrame(clip.sourceOut, ratio));
    if (clipDurationFrames(clip) !== newDuration) {
      const wantSpan = clip.frozen
        ? newDuration
        : Math.max(1, Math.round(newDuration * clip.speed));
      clip.sourceOut = clip.sourceIn + wantSpan;
    }
  }
  if (clip.animation) {
    clip.animation.in.durationFrames =
      scaleDuration(clip.animation.in.durationFrames, ratio);
    clip.animation.out.durationFrames =
      scaleDuration(clip.animation.out.durationFrames, ratio);
  }
  if (clip.transitionIn) {
    clip.transitionIn.durationFrames =
      scaleDuration(clip.transitionIn.durationFrames, ratio);
  }
  if (clip.transition52) {
    clip.transition52.durationFrames =
      scaleDuration(clip.transition52.durationFrames, ratio);
  }
  if (clip.fadeInFrames !== undefined) {
    clip.fadeInFrames = clip.fadeInFrames === 0
      ? 0 : scaleDuration(clip.fadeInFrames, ratio);
  }
  if (clip.fadeOutFrames !== undefined) {
    clip.fadeOutFrames = clip.fadeOutFrames === 0
      ? 0 : scaleDuration(clip.fadeOutFrames, ratio);
  }
  if (clip.keyframes) {
    for (const prop of Object.keys(clip.keyframes) as (keyof typeof clip.keyframes)[]) {
      const track = clip.keyframes[prop];
      if (track && track.length > 0) {
        clip.keyframes[prop] = retimeKeyframeTrack(track, ratio);
      }
    }
  }
  if (clip.stabilization) {
    const smoothing = Math.max(1, Math.round(clip.stabilization.smoothing * ratio));
    clip.stabilization.smoothing = Math.min(601,
      smoothing % 2 === 0 ? smoothing + 1 : smoothing);
  }
}

/** After scaling, rounding can overlap neighbours by a frame: shift the
 *  later clip right by the minimum needed (documented above). */
function resolveOverlaps(track: Track): void {
  track.clips.sort((a, b) => a.startFrame - b.startFrame);
  for (let i = 1; i < track.clips.length; i++) {
    const prevEnd = clipEndFrame(track.clips[i - 1]!);
    if (track.clips[i]!.startFrame < prevEnd) {
      track.clips[i]!.startFrame = prevEnd;
    }
  }
}

function retimeSequence(seq: Sequence, ratio: number): void {
  for (const track of seq.tracks) {
    for (const clip of track.clips) retimeClip(clip, ratio);
    resolveOverlaps(track);
  }
  for (const marker of seq.markers) {
    marker.frame = scaleFrame(marker.frame, ratio);
  }
  seq.markers.sort((a, b) => a.frame - b.frame);
  for (const prop of Object.keys(seq.camera.keyframes) as
    (keyof typeof seq.camera.keyframes)[]) {
    const track = seq.camera.keyframes[prop];
    if (track && track.length > 0) {
      seq.camera.keyframes[prop] = retimeKeyframeTrack(track, ratio);
    }
  }
  for (const analysis of seq.trackingAnalyses) {
    for (const point of analysis.points) {
      point.frame = scaleFrame(point.frame, ratio);
    }
  }
  for (const analysis of seq.stabilizationAnalyses) {
    for (const point of analysis.points) {
      point.frame = scaleFrame(point.frame, ratio);
    }
  }
  // Caption cues are millisecond-based: timing already preserved.
}

/** Locked, non-empty tracks an fps change would have to rewrite. */
function lockedRetimingBlockers(state: EditorState, seqId: string): string[] {
  const names: string[] = [];
  for (const seq of state.project.sequences) {
    for (const track of seq.tracks) {
      if (!track.locked || track.clips.length === 0) continue;
      const affected = seq.id === seqId
        || track.clips.some((c) => c.kind === 'sequence' && c.sequenceId === seqId);
      if (affected) names.push(track.name);
    }
  }
  return names;
}

export interface ProjectSettingsResult {
  state: EditorState;
  /** True when the frame rate changed and timings were retimed. */
  retimed: boolean;
  /** newFps/oldFps when retimed, else 1. */
  ratio: number;
}

/**
 * Apply project/sequence settings as ONE undoable, validated command.
 * Throws CommandError (Arabic message) on invalid values or when an
 * fps change is blocked by locked tracks; state is untouched then.
 */
export function applyProjectSettings(
  state: EditorState, patch: ProjectSettingsPatch,
): ProjectSettingsResult {
  const seq = activeSequence(state);
  const errors = validateProjectSettingsPatch(patch, seq);
  if (errors.length > 0) fail(errors[0]!);
  const fpsChanged = patch.fps !== undefined && !fpsEqual(patch.fps, seq.fps);
  const ratio = fpsChanged ? fpsValue(patch.fps!) / fpsValue(seq.fps) : 1;
  if (fpsChanged) {
    const blockers = lockedRetimingBlockers(state, seq.id);
    if (blockers.length > 0) {
      fail('لا يمكن تغيير معدل الإطارات والمسارات التالية مقفلة: '
        + `${blockers.map((n) => `«${n}»`).join('، ')} — افتح قفلها أولاً `
        + '(التحويل يعيد توقيت المقاطع، والقفل يحمي محتوى المسار)');
    }
  }
  const next = mutateProject51(state, (draft) => {
    if (patch.projectName !== undefined) {
      draft.project.name = patch.projectName.trim();
    }
    const target = draft.project.sequences.find((s) => s.id === seq.id)!;
    if (patch.sequenceName !== undefined) {
      target.name = patch.sequenceName.trim();
    }
    if (patch.width !== undefined) target.width = patch.width;
    if (patch.height !== undefined) target.height = patch.height;
    if (patch.sampleRate !== undefined) target.sampleRate = patch.sampleRate;
    if (patch.backgroundColor !== undefined) {
      target.backgroundColor = patch.backgroundColor.toLowerCase();
    }
    if (fpsChanged) {
      // Containers elsewhere first (they read the old inner timing),
      // then the sequence itself.
      for (const other of draft.project.sequences) {
        if (other.id === target.id) continue;
        for (const track of other.tracks) {
          for (const clip of track.clips) {
            if (clip.kind !== 'sequence' || clip.sequenceId !== target.id) continue;
            const speed = clip.speed * ratio;
            if (speed < 0.05 || speed > 20) {
              fail(`لا يمكن تحويل معدل الإطارات: سرعة المقطع المركّب «${clip.name}» `
                + 'ستخرج عن النطاق المسموح (0.05–20)');
            }
            clip.sourceIn = scaleFrame(clip.sourceIn, ratio);
            clip.sourceOut = Math.max(
              clip.sourceIn + 1, scaleFrame(clip.sourceOut, ratio));
            clip.speed = speed;
          }
        }
      }
      retimeSequence(target, ratio);
      target.fps = { ...patch.fps! };
    }
  });
  if (!fpsChanged) return { state: next, retimed: false, ratio: 1 };
  // Session positions live in the same frame units: scale them too.
  const session = { ...next.session };
  session.playheadFrame = scaleFrame(session.playheadFrame, ratio);
  if (session.inFrame !== null) session.inFrame = scaleFrame(session.inFrame, ratio);
  if (session.outFrame !== null) {
    session.outFrame = Math.max(
      (session.inFrame ?? 0) + 1, scaleFrame(session.outFrame, ratio));
  }
  return { state: { ...next, session }, retimed: true, ratio };
}
