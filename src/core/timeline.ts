import {
  activeSequence, clipDurationFrames, clipEndFrame, clone, defaultAudio, defaultColorAdjust, defaultTransform, gradeFromAdjustment,
  findClip, findTrack, fpsValue, makeTrack, newId, sequenceDurationFrames,
  type BackgroundStyle, type BlendMode, type Clip, type ClipAnimation, type ColorAdjust,
  type EditorState, type MediaAsset, type Sequence, type ShapeStyle, type TextStyle,
  type AnimatableProp, type CameraSettings, type CaptionCue, type CaptionStyle,
  type ClipKeyframes, type ColorGrade, type DuckingSettings, type MasterAudio,
  type SequenceCaptions, type StabilizationAnalysis, type StabilizationSettings,
  type ClipMask, type Track, type TrackAudio, type TrackKind, type TrackingAnalysis,
  type TrackingLink, type TransitionIn,
  type MotionStyle, type VfxStyle, type ClipEffects, type FreeMask,
  type SkewQuad, type SpeedCurve, type AudioFxSettings, type LayerStyle59,
  type BlurBrushMask52, type VectorShape52, type ParticleStyle52,
  type Transition52In, type CinematicPreset52,
} from './model.js';
import { transitionNeedsPrevious } from './effects.js';
import {
  offsetKeyframes, splitTrackAtFrame, type KeyframeTrack,
} from './keyframes.js';
import { validateProject } from './validate.js';

export class CommandError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'CommandError';
  }
}
function fail(code: string, msg: string): never { throw new CommandError(code, msg); }

export interface IdGen { (): string; }

function seqOf(state: EditorState): Sequence { return activeSequence(state); }

function assertTrackUnlocked(track: Track): void {
  if (track.locked) fail('TRACK_LOCKED',
    `المسار «${track.name}» مقفل — افتح قفله أولاً لتعديل محتواه`);
}

/**
 * Track-lock policy (5.9, mirroring 4.4.5 head buttons): the lock protects
 * track CONTENT — clips may not be added, removed, moved, trimmed, split
 * or have any property changed, and the track itself may not be deleted
 * or change kind. Head controls stay live on a locked track: unlocking,
 * mute, hide, rename, height, color and the track mixer (setTrackAudio).
 * Explicit commands assert early via assertTrackUnlocked; mutate() below
 * re-checks every locked track after the fact so generic paths such as
 * mutateProject51 (align/distribute/split-screen in the renderer) and
 * side effects (pruneAnalyses dropping links) cannot slip past.
 */
interface LockedTrackSnapshot {
  sequenceId: string; trackId: string; name: string; kind: TrackKind; clipsJson: string;
}
function snapshotLockedTracks(state: EditorState): LockedTrackSnapshot[] {
  const out: LockedTrackSnapshot[] = [];
  for (const seq of state.project.sequences) {
    for (const track of seq.tracks) {
      if (track.locked) {
        out.push({
          sequenceId: seq.id, trackId: track.id, name: track.name,
          kind: track.kind, clipsJson: JSON.stringify(track.clips),
        });
      }
    }
  }
  return out;
}
function assertLockedTracksUnchanged(
  before: readonly LockedTrackSnapshot[], draft: EditorState,
): void {
  for (const snap of before) {
    const seq = draft.project.sequences.find((s) => s.id === snap.sequenceId);
    const track = seq?.tracks.find((t) => t.id === snap.trackId);
    if (!track) {
      fail('TRACK_LOCKED',
        `المسار «${snap.name}» مقفل — لا يمكن حذفه قبل فتح قفله`);
    }
    if (track!.kind !== snap.kind
      || JSON.stringify(track!.clips) !== snap.clipsJson) {
      fail('TRACK_LOCKED',
        `المسار «${snap.name}» مقفل — لا يمكن تعديل مقاطعه أو حذفها أو قصّها قبل فتح قفله`);
    }
  }
}

function overlaps(track: Track, start: number, end: number, ignore: ReadonlySet<string> = new Set()): Clip | undefined {
  return track.clips.find((c) => !ignore.has(c.id) && start < clipEndFrame(c) && end > c.startFrame);
}

function assertNoOverlap(track: Track, clip: Clip, ignore: ReadonlySet<string> = new Set([clip.id])): void {
  const hit = overlaps(track, clip.startFrame, clipEndFrame(clip), ignore);
  if (hit) fail('OVERLAP', `يتداخل مع المقطع «${hit.name}» على المسار «${track.name}»`);
}

function sortTrack(track: Track): void { track.clips.sort((a, b) => a.startFrame - b.startFrame); }

function assetOf(state: EditorState, clip: Clip): MediaAsset | undefined {
  return clip.mediaId ? state.project.mediaPool.find((a) => a.id === clip.mediaId) : undefined;
}

/** Maximum source frame (exclusive) if known from probe/sequence; Infinity for images. */
export function sourceLimitFrames(state: EditorState, seq: Sequence, clip: Clip): number {
  if (clip.kind === 'sequence' && clip.sequenceId) {
    const inner = state.project.sequences.find((s) => s.id === clip.sequenceId);
    if (inner) return Math.max(1, sequenceDurationFrames(inner));
    return Infinity;
  }
  const asset = assetOf(state, clip);
  if (!asset || asset.kind === 'image') return Infinity;
  const dur = asset.probe.durationSec;
  if (dur === undefined || dur <= 0) return Infinity;
  return Math.max(1, Math.floor(dur * fpsValue(seq.fps)));
}

function assertSourceBounds(state: EditorState, seq: Sequence, clip: Clip): void {
  if (clip.sourceIn < 0) fail('SOURCE_BOUNDS', 'بداية المصدر قبل الصفر');
  if (clip.sourceOut <= clip.sourceIn) fail('SOURCE_BOUNDS', 'مدة المصدر يجب أن تكون موجبة');
  const limit = sourceLimitFrames(state, seq, clip);
  // A frozen clip only needs its single source frame to exist; sourceOut
  // merely encodes the timeline duration and may pass the media end.
  if (clip.frozen) {
    if (clip.sourceIn >= limit) fail('SOURCE_BOUNDS', 'إطار التجميد خارج مدة الوسيط');
    return;
  }
  if (clip.sourceOut > limit) fail('SOURCE_BOUNDS', 'نهاية المصدر تتجاوز مدة الوسيط');
}

/** Source-frame delta for a timeline delta (frozen clips map 1:1). */
function sourceDelta(clip: Clip, deltaFrames: number): number {
  return Math.round(deltaFrames * (clip.frozen ? 1 : clip.speed));
}

function getClip(state: EditorState, clipId: string): { seq: Sequence; track: Track; clip: Clip } {
  const seq = seqOf(state);
  const found = findClip(seq, clipId);
  if (!found) fail('NOT_FOUND', `المقطع غير موجود: ${clipId}`);
  return { seq, track: found!.track, clip: found!.clip };
}

/** Track/clip kind compatibility (exported for bulk layer moves, 5.9). */
export function compatible(track: Track, clip: Clip, state: EditorState): boolean {
  if (clip.kind === 'motion' || clip.kind === 'vfx' || clip.kind === 'vector' || clip.kind === 'particles') return track.kind === 'video';
  if (track.kind === 'adjustment') return clip.kind === 'adjustment';
  if (track.kind === 'caption') return clip.kind === 'caption';
  if (clip.kind === 'adjustment' || clip.kind === 'caption') return false;
  if (clip.kind === 'sequence') return true;
  if (clip.kind === 'text' || clip.kind === 'shape' || clip.kind === 'background') {
    return track.kind === 'video';
  }
  const asset = assetOf(state, clip);
  if (!asset) return false;
  if (track.kind === 'video') return asset.kind === 'video' || asset.kind === 'image';
  return asset.kind === 'audio' || asset.kind === 'video';
}


/** Shift a clip's keyframe tracks by `delta` local frames, preserving the
 *  motion when the clip's local origin moves (trim/roll/slide/split). */
/** Shift clip-local keyframes (exported for bulk trim, 5.9). */
export function shiftClipKeyframes(clip: Clip, delta: number): void {
  if (!clip.keyframes || delta === 0) return;
  const out: ClipKeyframes = {};
  const entries = Object.entries(clip.keyframes) as [AnimatableProp, KeyframeTrack][];
  for (const [prop, track] of entries) {
    if (!track || track.length === 0) continue;
    let shifted: KeyframeTrack;
    if (delta < 0) {
      // Origin moved later: keep the part from -delta on, re-based.
      const [, right] = splitTrackAtFrame(track, -delta,
        { angular: prop === 'rotation' });
      shifted = offsetKeyframes(right, delta);
    } else {
      shifted = offsetKeyframes(track, delta);
    }
    if (shifted.length > 0) out[prop] = shifted;
  }
  if (Object.keys(out).length > 0) clip.keyframes = out;
  else delete clip.keyframes;
}

/** Drop analyses/links whose source clip or analysis no longer exists. */
function pruneAnalyses(seq: Sequence): void {
  const clipIds = new Set(seq.tracks.flatMap((t) => t.clips.map((c) => c.id)));
  seq.trackingAnalyses = seq.trackingAnalyses.filter((a) => clipIds.has(a.sourceClipId));
  seq.stabilizationAnalyses = seq.stabilizationAnalyses
    .filter((a) => clipIds.has(a.sourceClipId));
  const trackingIds = new Set(seq.trackingAnalyses.map((a) => a.id));
  const stabilizationIds = new Set(seq.stabilizationAnalyses.map((a) => a.id));
  for (const track of seq.tracks) for (const clip of track.clips) {
    if (clip.trackingLink && !trackingIds.has(clip.trackingLink.trackId)) {
      delete clip.trackingLink;
    }
    if (clip.stabilization && !stabilizationIds.has(clip.stabilization.analysisId)) {
      delete clip.stabilization;
    }
  }
}

/** Every mutating command runs on a clone and is fully re-validated before commit. */
export function mutateProject51(
  state: EditorState, fn: (draft: EditorState) => void,
): EditorState { return mutate(state, fn); }
function mutate(state: EditorState, fn: (draft: EditorState) => void): EditorState {
  // Snapshot BEFORE fn: unlocking and editing clips inside one mutation
  // is still an edit of a locked track and is rejected; unlock is its own
  // command (setTrackFlags). Zero locked tracks = zero snapshot cost.
  const lockedBefore = snapshotLockedTracks(state);
  const draft = clone(state);
  fn(draft);
  if (lockedBefore.length > 0) assertLockedTracksUnchanged(lockedBefore, draft);
  draft.project = validateProject(draft.project);
  draft.project.modifiedAt = new Date().toISOString();
  return draft;
}

export interface AddClipInput {
  trackId: string;
  kind: Clip['kind'];
  name: string;
  mediaId?: string;
  sequenceId?: string;
  startFrame: number;
  sourceIn?: number;
  sourceOut: number;
  speed?: number;
  text?: string;
  blendMode?: BlendMode;
  muted?: boolean;
  adjustment?: Partial<ColorAdjust>;
  grade?: ColorGrade;
  transform?: Partial<Clip['transform']>;
  opacity?: number;
  textStyle?: TextStyle;
  shape?: ShapeStyle;
  background?: BackgroundStyle;
  animation?: ClipAnimation;
  transitionIn?: TransitionIn;
  motion?: MotionStyle;
  vfx?: VfxStyle;
  effects?: ClipEffects;
  freeMask?: FreeMask;
  skewQuad?: SkewQuad;
  parentClipId?: string;
  depth?: number;
  speedCurve?: SpeedCurve;
  audioFx?: AudioFxSettings;
  keyframes?: ClipKeyframes;
  blurBrush?: BlurBrushMask52;
  vectorShape?: VectorShape52;
  particles52?: ParticleStyle52;
  transition52?: Transition52In;
  cinematic52?: CinematicPreset52;
  gradeOverride?: ColorGrade;
}

export function addClip(state: EditorState, input: AddClipInput, idGen: IdGen = newId): { state: EditorState; clipId: string } {
  const clipId = idGen();
  const next = mutate(state, (draft) => {
    const seq = seqOf(draft);
    const track = findTrack(seq, input.trackId) ?? fail('NOT_FOUND', 'المسار غير موجود');
    assertTrackUnlocked(track!);
    const clip: Clip = {
      id: clipId, kind: input.kind, name: input.name, trackId: input.trackId,
      startFrame: Math.max(0, Math.round(input.startFrame)),
      sourceIn: Math.max(0, Math.round(input.sourceIn ?? 0)),
      sourceOut: Math.round(input.sourceOut),
      speed: input.speed ?? 1,
      transform: { ...defaultTransform(), ...(input.transform ?? {}) },
      opacity: input.opacity ?? 1,
      blendMode: input.blendMode ?? 'normal',
      muted: input.muted ?? false,
      adjustment: { ...defaultColorAdjust(), ...(input.adjustment ?? {}) },
      grade: gradeFromAdjustment({ ...defaultColorAdjust(), ...(input.adjustment ?? {}) }),
      audio: defaultAudio(),
    };
    if (input.mediaId) clip.mediaId = input.mediaId;
    if (input.sequenceId) clip.sequenceId = input.sequenceId;
    if (input.text !== undefined) clip.text = input.text;
    if (input.textStyle) clip.textStyle = clone(input.textStyle);
    if (input.shape) clip.shape = clone(input.shape);
    if (input.background) clip.background = clone(input.background);
    if (input.animation) clip.animation = clone(input.animation);
    if (input.transitionIn) clip.transitionIn = clone(input.transitionIn);
    if (input.motion) clip.motion = clone(input.motion);
    if (input.vfx) clip.vfx = clone(input.vfx);
    if (input.effects) clip.effects = clone(input.effects);
    if (input.freeMask) clip.freeMask = clone(input.freeMask);
    if (input.skewQuad) clip.skewQuad = clone(input.skewQuad);
    if (input.parentClipId) clip.parentClipId = input.parentClipId;
    if (input.depth !== undefined) clip.depth = input.depth;
    if (input.speedCurve) clip.speedCurve = clone(input.speedCurve);
    if (input.audioFx) clip.audioFx = clone(input.audioFx);
    if (input.keyframes) clip.keyframes = clone(input.keyframes);
    if (input.blurBrush) clip.blurBrush = clone(input.blurBrush);
    if (input.vectorShape) clip.vectorShape = clone(input.vectorShape);
    if (input.particles52) clip.particles52 = clone(input.particles52);
    if (input.transition52) clip.transition52 = clone(input.transition52);
    if (input.cinematic52) clip.cinematic52 = clone(input.cinematic52);
    if (input.gradeOverride) {
      clip.grade = clone(input.gradeOverride);
      clip.adjustment = {
        brightness: clip.grade.brightness, contrast: clip.grade.contrast,
        saturation: Math.min(2, clip.grade.saturation),
      };
    }
    if (!compatible(track!, clip, draft)) fail('INCOMPATIBLE', `لا يمكن وضع هذا العنصر على مسار ${track!.kind}`);
    assertSourceBounds(draft, seq, clip);
    assertNoOverlap(track!, clip, new Set());
    track!.clips.push(clip);
    sortTrack(track!);
    draft.session.selection = [clipId];
    draft.session.playheadFrame = clip.startFrame;
  });
  return { state: next, clipId };
}

/** Add a media asset at the playhead on the first compatible unlocked track,
 *  searching forward for a free slot. Returns the created clip id. */
export function addAssetToTimeline(state: EditorState, assetId: string, atFrame?: number, idGen: IdGen = newId): { state: EditorState; clipId: string } {
  const asset = state.project.mediaPool.find((a) => a.id === assetId) ?? fail('NOT_FOUND', 'الوسيط غير موجود في المكتبة');
  if (asset!.state === 'unsupported') fail('UNSUPPORTED', `صيغة غير مدعومة: ${asset!.name}`);
  const seq = seqOf(state);
  const fps = fpsValue(seq.fps);
  const duration = asset!.kind === 'image'
    ? Math.round(5 * fps)
    : Math.max(1, Math.floor((asset!.probe.durationSec ?? 5) * fps));
  const wantKind: TrackKind = asset!.kind === 'audio' ? 'audio' : 'video';
  const startAt = Math.max(0, Math.round(atFrame ?? state.session.playheadFrame));
  for (const track of seq.tracks) {
    if (track.kind !== wantKind || track.locked) continue;
    // Find first free slot at/after startAt on this track.
    let start = startAt;
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (const c of sorted) {
      if (start + duration <= c.startFrame) break;
      if (start < clipEndFrame(c)) start = clipEndFrame(c);
    }
    return addClip(state, {
      trackId: track.id, kind: 'media', name: asset!.name, mediaId: asset!.id,
      startFrame: start, sourceIn: 0, sourceOut: duration,
    }, idGen);
  }
  if (seq.tracks.some((t) => t.kind === wantKind)) {
    return fail('TRACK_LOCKED',
      `كل مسارات ${wantKind === 'audio' ? 'الصوت' : 'الفيديو'} مقفلة — افتح قفل مسار أولاً`);
  }
  return fail('NO_TRACK', `لا يوجد مسار ${wantKind}`);
}

export function removeClips(state: EditorState, clipIds: readonly string[], ripple = false): EditorState {
  if (clipIds.length === 0) fail('EMPTY', 'لا شيء محدد للحذف');
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const removedByTrack = new Map<string, { start: number; duration: number }[]>();
    for (const id of clipIds) {
      const found = findClip(seq, id) ?? fail('NOT_FOUND', `المقطع غير موجود: ${id}`);
      assertTrackUnlocked(found!.track);
      const list = removedByTrack.get(found!.track.id) ?? [];
      list.push({ start: found!.clip.startFrame, duration: clipDurationFrames(found!.clip) });
      removedByTrack.set(found!.track.id, list);
      found!.track.clips = found!.track.clips.filter((c) => c.id !== id);
    }
    if (ripple) {
      for (const [trackId, removed] of removedByTrack) {
        const track = findTrack(seq, trackId)!;
        for (const clip of track.clips) {
          const shift = removed.filter((r) => r.start < clip.startFrame).reduce((s, r) => s + r.duration, 0);
          clip.startFrame -= shift;
        }
        sortTrack(track);
      }
    }
    pruneAnalyses(seq);
    draft.session.selection = draft.session.selection.filter((id) => !clipIds.includes(id));
  });
}

export function duplicateClips(state: EditorState, clipIds: readonly string[], idGen: IdGen = newId): { state: EditorState; clipIds: string[] } {
  if (clipIds.length === 0) fail('EMPTY', 'لا شيء محدد للتكرار');
  const newIds: string[] = [];
  const next = mutate(state, (draft) => {
    const seq = seqOf(draft);
    for (const id of clipIds) {
      const found = findClip(seq, id) ?? fail('NOT_FOUND', `المقطع غير موجود: ${id}`);
      assertTrackUnlocked(found!.track);
      const copy = clone(found!.clip);
      copy.id = idGen();
      copy.name = `${found!.clip.name} نسخة`;
      const duration = clipDurationFrames(copy);
      let start = clipEndFrame(found!.clip);
      const sorted = [...found!.track.clips].sort((a, b) => a.startFrame - b.startFrame);
      for (const c of sorted) {
        if (start + duration <= c.startFrame) break;
        if (start < clipEndFrame(c)) start = clipEndFrame(c);
      }
      copy.startFrame = start;
      // Tracking/stabilization analyses are keyed to absolute sequence
      // frames, so a duplicate at a new position must not inherit them.
      delete copy.trackingLink;
      delete copy.stabilization;
      found!.track.clips.push(copy);
      sortTrack(found!.track);
      newIds.push(copy.id);
    }
    draft.session.selection = [...newIds];
  });
  return { state: next, clipIds: newIds };
}

export function moveClips(state: EditorState, clipIds: readonly string[], deltaFrames: number, targetTrackId?: string): EditorState {
  if (clipIds.length === 0) fail('EMPTY', 'لا شيء محدد للنقل');
  const delta = Math.round(deltaFrames);
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const moving: { from: Track; clip: Clip }[] = [];
    for (const id of clipIds) {
      const found = findClip(seq, id) ?? fail('NOT_FOUND', `المقطع غير موجود: ${id}`);
      assertTrackUnlocked(found!.track);
      moving.push({ from: found!.track, clip: found!.clip });
    }
    if (targetTrackId && moving.length > 1) fail('INVALID', 'النقل بين المسارات لمقطع واحد في هذه المرحلة');
    const ignore = new Set(clipIds);
    for (const { from, clip } of moving) {
      const dest = targetTrackId ? (findTrack(seq, targetTrackId) ?? fail('NOT_FOUND', 'مسار الهدف غير موجود')) : from;
      assertTrackUnlocked(dest!);
      if (!compatible(dest!, clip, draft)) fail('INCOMPATIBLE', `لا يمكن نقل المقطع إلى مسار ${dest!.kind}`);
      const newStart = clip.startFrame + delta;
      if (newStart < 0) fail('BOUNDS', 'لا يمكن النقل قبل بداية التسلسل');
      const probe: Clip = { ...clip, startFrame: newStart, trackId: dest!.id };
      assertNoOverlap(dest!, probe, ignore);
    }
    for (const { from, clip } of moving) {
      const dest = targetTrackId ? findTrack(seq, targetTrackId)! : from;
      if (dest !== from) {
        from.clips = from.clips.filter((c) => c.id !== clip.id);
        clip.trackId = dest.id;
        dest.clips.push(clip);
      }
      clip.startFrame += delta;
      sortTrack(dest);
    }
  });
}

export type TrimMode = 'trim' | 'ripple' | 'roll';

/** deltaFrames > 0 moves the edge right. Source deltas scale by clip speed. */
export function trimClip(state: EditorState, clipId: string, edge: 'start' | 'end', deltaFrames: number, mode: TrimMode = 'trim'): EditorState {
  const delta = Math.round(deltaFrames);
  if (delta === 0) return state;
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    const { track, clip } = found!;
    assertTrackUnlocked(track);
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    const idx = sorted.findIndex((c) => c.id === clipId);
    const prev = sorted[idx - 1], nextClip = sorted[idx + 1];
    const srcDelta = sourceDelta(clip, delta);
    const oldDuration = clipDurationFrames(clip);

    if (mode === 'roll') {
      const other = edge === 'end' ? nextClip : prev;
      if (!other) fail('NO_NEIGHBOR', 'القص المتدحرج يحتاج مقطعاً مجاوراً');
      const left = edge === 'end' ? clip : other!;
      const right = edge === 'end' ? other! : clip;
      if (clipEndFrame(left) !== right.startFrame) fail('NO_NEIGHBOR', 'المقطعان غير متلاصقين');
      left.sourceOut += sourceDelta(left, delta);
      // A frozen right clip keeps its frozen frame; only its start moves
      // and its duration encoding shrinks/grows from the left edge.
      if (right.frozen) right.sourceOut -= delta;
      else right.sourceIn += sourceDelta(right, delta);
      right.startFrame += delta;
      shiftClipKeyframes(right, -delta);
      assertSourceBounds(draft, seq, left);
      assertSourceBounds(draft, seq, right);
      if (clipDurationFrames(left) < 1 || clipDurationFrames(right) < 1) fail('BOUNDS', 'المدة الناتجة أصغر من إطار');
      sortTrack(track);
      return;
    }

    if (edge === 'start') {
      // Frozen: keep the frozen frame, shrink the duration encoding.
      if (clip.frozen) clip.sourceOut -= delta;
      else clip.sourceIn += srcDelta;
      shiftClipKeyframes(clip, -delta);
      if (mode === 'trim') clip.startFrame += delta;
      // ripple: start stays anchored, following clips shift by duration change.
    } else {
      clip.sourceOut += srcDelta;
    }
    assertSourceBounds(draft, seq, clip);
    if (clip.startFrame < 0) fail('BOUNDS', 'لا يمكن القص قبل بداية التسلسل');
    const newDuration = clipDurationFrames(clip);
    if (newDuration < 1) fail('BOUNDS', 'المدة الناتجة أصغر من إطار');
    if (mode === 'ripple') {
      const shift = newDuration - oldDuration;
      for (const c of track.clips) {
        if (c.id !== clip.id && c.startFrame > clip.startFrame) c.startFrame += shift;
      }
      // Following clips must not be pushed before the trimmed clip's end or below 0.
      for (const c of track.clips) if (c.startFrame < 0) fail('BOUNDS', 'القص المموّج يدفع مقطعاً قبل الصفر');
    } else {
      assertNoOverlap(track, clip);
    }
    sortTrack(track);
    // Final overlap check for ripple path (validateProject also enforces it).
    const s2 = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (let i = 1; i < s2.length; i++) {
      if (s2[i]!.startFrame < clipEndFrame(s2[i - 1]!)) fail('OVERLAP', 'القص يسبب تداخلاً');
    }
  });
}

export function slipClip(state: EditorState, clipId: string, deltaFrames: number): EditorState {
  const delta = Math.round(deltaFrames);
  if (delta === 0) return state;
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    assertTrackUnlocked(found!.track);
    const clip = found!.clip;
    const srcDelta = sourceDelta(clip, delta);
    clip.sourceIn += srcDelta;
    clip.sourceOut += srcDelta;
    assertSourceBounds(draft, seq, clip);
  });
}

export function slideClip(state: EditorState, clipId: string, deltaFrames: number): EditorState {
  const delta = Math.round(deltaFrames);
  if (delta === 0) return state;
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    const { track, clip } = found!;
    assertTrackUnlocked(track);
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    const idx = sorted.findIndex((c) => c.id === clipId);
    const prev = sorted[idx - 1], nextClip = sorted[idx + 1];
    const prevAdjacent = prev && clipEndFrame(prev) === clip.startFrame ? prev : undefined;
    const nextAdjacent = nextClip && clipEndFrame(clip) === nextClip.startFrame ? nextClip : undefined;
    if (!prevAdjacent && !nextAdjacent) {
      // No contiguous neighbours: slide degenerates to a plain move.
      clip.startFrame += delta;
      if (clip.startFrame < 0) fail('BOUNDS', 'لا يمكن التحريك قبل بداية التسلسل');
      assertNoOverlap(track, clip);
      sortTrack(track);
      return;
    }
    if (prevAdjacent) {
      prevAdjacent.sourceOut += sourceDelta(prevAdjacent, delta);
      assertSourceBounds(draft, seq, prevAdjacent);
      if (clipDurationFrames(prevAdjacent) < 1) fail('BOUNDS', 'المقطع السابق يصبح أقصر من إطار');
    } else if (clip.startFrame + delta < 0) fail('BOUNDS', 'لا يمكن التحريك قبل بداية التسلسل');
    if (nextAdjacent) {
      if (nextAdjacent.frozen) nextAdjacent.sourceOut -= delta;
      else nextAdjacent.sourceIn += sourceDelta(nextAdjacent, delta);
      nextAdjacent.startFrame += delta;
      shiftClipKeyframes(nextAdjacent, -delta);
      assertSourceBounds(draft, seq, nextAdjacent);
      if (clipDurationFrames(nextAdjacent) < 1) fail('BOUNDS', 'المقطع التالي يصبح أقصر من إطار');
    }
    clip.startFrame += delta;
    sortTrack(track);
    const s2 = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (let i = 1; i < s2.length; i++) {
      if (s2[i]!.startFrame < clipEndFrame(s2[i - 1]!)) fail('OVERLAP', 'التحريك يسبب تداخلاً');
    }
  });
}

export function splitClip(state: EditorState, clipId: string, atFrame: number, idGen: IdGen = newId): { state: EditorState; rightClipId: string } {
  const rightId = idGen();
  const next = mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    const { track, clip } = found!;
    assertTrackUnlocked(track);
    const at = Math.round(atFrame);
    if (at <= clip.startFrame || at >= clipEndFrame(clip)) fail('BOUNDS', 'نقطة التقسيم خارج المقطع');
    const cutSource = clip.sourceIn + sourceDelta(clip, at - clip.startFrame);
    if (cutSource <= clip.sourceIn || cutSource >= clip.sourceOut) fail('BOUNDS', 'نقطة التقسيم قريبة جداً من الحافة');
    const right = clone(clip);
    right.id = rightId;
    delete right.transitionIn;
    if (right.animation) right.animation = { ...right.animation, in: { ...right.animation.in, preset: 'none' } };
    if (clip.animation) clip.animation = { ...clip.animation, out: { ...clip.animation.out, preset: 'none' } };
    right.startFrame = at;
    if (clip.frozen) {
      // Both halves stay frozen on the same source frame; sourceOut only
      // encodes each half's duration.
      right.sourceIn = clip.sourceIn;
      right.sourceOut = clip.sourceIn + (clipEndFrame(clip) - at);
      clip.sourceOut = cutSource;
    } else {
      right.sourceIn = cutSource;
      clip.sourceOut = cutSource;
    }
    // Split keyframe tracks at the cut so both halves reproduce the
    // original motion exactly (de Casteljau subdivision in keyframes.ts).
    if (clip.keyframes) {
      const cutLocal = at - clip.startFrame;
      const leftKf: ClipKeyframes = {};
      const rightKf: ClipKeyframes = {};
      const entries = Object.entries(clip.keyframes) as [AnimatableProp, KeyframeTrack][];
      for (const [prop, track] of entries) {
        if (!track || track.length === 0) continue;
        const [left, rightPart] = splitTrackAtFrame(track, cutLocal,
          { angular: prop === 'rotation' });
        if (left.length > 0) leftKf[prop] = left;
        const shifted = offsetKeyframes(rightPart, -cutLocal);
        if (shifted.length > 0) rightKf[prop] = shifted;
      }
      if (Object.keys(leftKf).length > 0) clip.keyframes = leftKf;
      else delete clip.keyframes;
      if (Object.keys(rightKf).length > 0) right.keyframes = rightKf;
      else delete right.keyframes;
    }
    track.clips.push(right);
    sortTrack(track);
    draft.session.selection = [rightId];
    draft.session.playheadFrame = at;
  });
  return { state: next, rightClipId: rightId };
}

/** Blade: split every unlocked clip crossing the frame (or only selected ones). */
export function bladeAt(state: EditorState, atFrame: number, onlySelected = false, idGen: IdGen = newId): EditorState {
  const seq = seqOf(state);
  const targets: string[] = [];
  for (const track of seq.tracks) {
    if (track.locked) continue;
    for (const clip of track.clips) {
      if (onlySelected && !state.session.selection.includes(clip.id)) continue;
      if (atFrame > clip.startFrame && atFrame < clipEndFrame(clip)) targets.push(clip.id);
    }
  }
  if (targets.length === 0) fail('BOUNDS', 'لا مقطع يعبر المؤشر للتقسيم');
  let current = state;
  for (const id of targets) current = splitClip(current, id, atFrame, idGen).state;
  return current;
}

export interface ClipPatch {
  name?: string;
  startFrame?: number;
  sourceIn?: number;
  sourceOut?: number;
  speed?: number;
  opacity?: number;
  text?: string;
  blendMode?: BlendMode;
  muted?: boolean;
  adjustment?: Partial<ColorAdjust>;
  grade?: ColorGrade;
  transform?: Partial<Clip['transform']>;
  audio?: Partial<Clip['audio']>;
  textStyle?: Partial<TextStyle>;
  shape?: Partial<ShapeStyle>;
  background?: Partial<BackgroundStyle>;
  animation?: ClipAnimation;
  transitionIn?: TransitionIn | null;
  /** Phase 6 (null clears mask/fades back to absent). */
  enabled?: boolean;
  mask?: ClipMask | null;
  fadeInFrames?: number | null;
  fadeOutFrames?: number | null;
  frozen?: boolean;
  motion?: MotionStyle | null;
  vfx?: VfxStyle | null;
  effects?: ClipEffects | null;
  freeMask?: FreeMask | null;
  skewQuad?: SkewQuad | null;
  layerStyle?: LayerStyle59 | null;
  parentClipId?: string | null;
  depth?: number | null;
  speedCurve?: SpeedCurve | null;
  audioFx?: AudioFxSettings | null;
  blurBrush?: BlurBrushMask52 | null;
  vectorShape?: VectorShape52 | null;
  particles52?: ParticleStyle52 | null;
  transition52?: Transition52In | null;
  cinematic52?: CinematicPreset52 | null;
}

export function updateClipProps(state: EditorState, clipId: string, patch: ClipPatch): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    const { track, clip } = found!;
    assertTrackUnlocked(track);
    if (patch.name !== undefined) clip.name = patch.name;
    if (patch.startFrame !== undefined) clip.startFrame = Math.round(patch.startFrame);
    if (patch.sourceIn !== undefined) clip.sourceIn = Math.round(patch.sourceIn);
    if (patch.sourceOut !== undefined) clip.sourceOut = Math.round(patch.sourceOut);
    if (patch.speed !== undefined) clip.speed = patch.speed;
    if (patch.opacity !== undefined) clip.opacity = patch.opacity;
    if (patch.text !== undefined) clip.text = patch.text;
    if (patch.blendMode !== undefined) clip.blendMode = patch.blendMode;
    if (patch.muted !== undefined) clip.muted = patch.muted;
    if (patch.adjustment) {
      Object.assign(clip.adjustment, patch.adjustment);
      clip.grade.brightness = clip.adjustment.brightness;
      clip.grade.contrast = clip.adjustment.contrast;
      clip.grade.saturation = clip.adjustment.saturation;
    }
    if (patch.grade) {
      clip.grade = clone(patch.grade);
      clip.adjustment = {
        brightness: clip.grade.brightness, contrast: clip.grade.contrast,
        saturation: clip.grade.saturation,
      };
    }
    if (patch.transform) Object.assign(clip.transform, patch.transform);
    if (patch.audio) Object.assign(clip.audio, patch.audio);
    if (patch.textStyle) {
      if (!clip.textStyle) fail('INCOMPATIBLE', 'المقطع ليس نصاً');
      Object.assign(clip.textStyle!, patch.textStyle);
    }
    if (patch.shape) {
      if (!clip.shape) fail('INCOMPATIBLE', 'المقطع ليس شكلاً');
      Object.assign(clip.shape!, patch.shape);
    }
    if (patch.background) {
      if (!clip.background) fail('INCOMPATIBLE', 'المقطع ليس خلفية');
      Object.assign(clip.background!, patch.background);
    }
    if (patch.animation) clip.animation = clone(patch.animation);
    if (patch.transitionIn !== undefined) {
      if (patch.transitionIn === null) delete clip.transitionIn;
      else clip.transitionIn = clone(patch.transitionIn);
    }
    if (patch.enabled !== undefined) clip.enabled = patch.enabled;
    if (patch.mask !== undefined) {
      if (patch.mask === null) delete clip.mask;
      else clip.mask = clone(patch.mask);
    }
    if (patch.fadeInFrames !== undefined) {
      if (patch.fadeInFrames === null) delete clip.fadeInFrames;
      else clip.fadeInFrames = Math.round(patch.fadeInFrames);
    }
    if (patch.fadeOutFrames !== undefined) {
      if (patch.fadeOutFrames === null) delete clip.fadeOutFrames;
      else clip.fadeOutFrames = Math.round(patch.fadeOutFrames);
    }
    const setOrClear = <K extends 'motion'|'vfx'|'effects'|'freeMask'|'skewQuad'|'speedCurve'|'audioFx'|'blurBrush'|'vectorShape'|'particles52'|'transition52'|'cinematic52'|'layerStyle'>(
      key: K, value: Clip[K] | null | undefined,
    ): void => {
      if (value === undefined) return;
      if (value === null) delete clip[key];
      else clip[key] = clone(value);
    };
    setOrClear('motion', patch.motion);
    setOrClear('vfx', patch.vfx);
    setOrClear('effects', patch.effects);
    setOrClear('freeMask', patch.freeMask);
    setOrClear('skewQuad', patch.skewQuad);
    setOrClear('speedCurve', patch.speedCurve);
    setOrClear('audioFx', patch.audioFx);
    setOrClear('blurBrush', patch.blurBrush);
    setOrClear('vectorShape', patch.vectorShape);
    setOrClear('particles52', patch.particles52);
    setOrClear('transition52', patch.transition52);
    setOrClear('cinematic52', patch.cinematic52);
    setOrClear('layerStyle', patch.layerStyle);
    if (patch.parentClipId !== undefined) {
      if (patch.parentClipId === null) delete clip.parentClipId;
      else clip.parentClipId = patch.parentClipId;
    }
    if (patch.depth !== undefined) {
      if (patch.depth === null) delete clip.depth;
      else clip.depth = patch.depth;
    }
    if (patch.frozen !== undefined && patch.frozen !== (clip.frozen ?? false)) {
      applyFrozen(draft, seq, clip, patch.frozen);
    }
    if (clip.startFrame < 0) fail('BOUNDS', 'بداية المقطع قبل الصفر');
    assertSourceBounds(draft, seq, clip);
    assertNoOverlap(track, clip);
    sortTrack(track);
  });
}

/**
 * Freeze/unfreeze in place, preserving the current timeline duration:
 * freezing sets sourceOut = sourceIn + duration (duration then reads
 * straight from the source range); unfreezing sets
 * sourceOut = sourceIn + round(duration * speed), clamped to the known
 * source limit (which can only shorten the clip, never overlap).
 */
function applyFrozen(state: EditorState, seq: Sequence, clip: Clip, frozen: boolean): void {
  const duration = clipDurationFrames(clip);
  if (frozen) {
    clip.frozen = true;
    clip.sourceOut = clip.sourceIn + duration;
  } else {
    delete clip.frozen;
    clip.sourceOut = clip.sourceIn + Math.max(1, Math.round(duration * clip.speed));
    const limit = sourceLimitFrames(state, seq, clip);
    if (clip.sourceOut > limit) clip.sourceOut = Math.max(clip.sourceIn + 1, limit);
  }
}

// ------------------------------------------------------------ phase 6 feature commands

export function setClipEnabled(state: EditorState, clipId: string, enabled: boolean): EditorState {
  return updateClipProps(state, clipId, { enabled });
}

export function setClipMask(state: EditorState, clipId: string, mask: ClipMask | null): EditorState {
  return updateClipProps(state, clipId, { mask });
}

export function setClipFades(
  state: EditorState, clipId: string, fadeInFrames: number, fadeOutFrames: number,
): EditorState {
  if (!Number.isInteger(fadeInFrames) || fadeInFrames < 0
    || !Number.isInteger(fadeOutFrames) || fadeOutFrames < 0) {
    fail('BOUNDS', 'مدد التلاشي يجب أن تكون أعداداً صحيحة غير سالبة');
  }
  return updateClipProps(state, clipId, { fadeInFrames, fadeOutFrames });
}

export function setClipFrozen(state: EditorState, clipId: string, frozen: boolean): EditorState {
  return updateClipProps(state, clipId, { frozen });
}

export function setMarkerChapter(state: EditorState, markerId: string, chapter: boolean): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const marker = seq.markers.find((m) => m.id === markerId)
      ?? fail('NOT_FOUND', `العلامة غير موجودة: ${markerId}`);
    if (chapter) marker!.chapter = true;
    else delete marker!.chapter;
  });
}

export function toggleMarkerChapter(state: EditorState, markerId: string): EditorState {
  const marker = seqOf(state).markers.find((m) => m.id === markerId)
    ?? fail('NOT_FOUND', `العلامة غير موجودة: ${markerId}`);
  return setMarkerChapter(state, markerId, marker!.chapter !== true);
}

/** Add a text/shape/background element at/after a frame on a free video
 *  track (topmost first for overlays, bottommost for backgrounds). */
export function addElementClip(
  state: EditorState,
  input: Omit<AddClipInput, 'trackId' | 'startFrame'> & {
    atFrame?: number;
    /** 5.9 library drop: try this video track first (if unlocked). */
    preferredTrackId?: string;
  },
  idGen: IdGen = newId,
): { state: EditorState; clipId: string } {
  const seq = seqOf(state);
  const duration = Math.max(1, Math.round(input.sourceOut - (input.sourceIn ?? 0)));
  const videoTracks = seq.tracks.filter((t) => t.kind === 'video' && !t.locked);
  if (videoTracks.length === 0) {
    if (seq.tracks.some((t) => t.kind === 'video')) {
      fail('TRACK_LOCKED', 'كل مسارات الفيديو مقفلة — افتح قفل مسار أولاً');
    }
    fail('NO_TRACK', 'لا يوجد مسار فيديو');
  }
  const baseOrdered = input.kind === 'background' ? [...videoTracks].reverse() : videoTracks;
  const preferred = input.preferredTrackId
    ? baseOrdered.find((t) => t.id === input.preferredTrackId) : undefined;
  const ordered = preferred
    ? [preferred, ...baseOrdered.filter((t) => t.id !== preferred.id)]
    : baseOrdered;
  let start = Math.max(0, Math.round(input.atFrame ?? state.session.playheadFrame));
  for (let guard = 0; guard < 10000; guard++) {
    for (const track of ordered) {
      if (!overlaps(track, start, start + duration)) {
        return addClip(state, { ...input, trackId: track.id, startFrame: start }, idGen);
      }
    }
    let next = Infinity;
    for (const track of ordered) {
      for (const c of track.clips) {
        if (start < clipEndFrame(c) && start + duration > c.startFrame) {
          next = Math.min(next, clipEndFrame(c));
        }
      }
    }
    if (!Number.isFinite(next) || next <= start) start += duration;
    else start = next;
  }
  return fail('OVERLAP', 'تعذّر إيجاد موضع حر للعنصر');
}

/** Apply/remove a transition at the head of a clip. Dissolve/wipe/slide/
 *  zoom need an adjacent previous clip on the same track. */
export function setClipTransition(
  state: EditorState, clipId: string, transition: TransitionIn | null,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const found = findClip(seq, clipId) ?? fail('NOT_FOUND', 'المقطع غير موجود');
    const { track, clip } = found!;
    assertTrackUnlocked(track);
    if (transition === null) { delete clip.transitionIn; return; }
    if (transition.durationFrames > clipDurationFrames(clip)) {
      fail('BOUNDS', 'مدة الانتقال أطول من المقطع');
    }
    if (transitionNeedsPrevious(transition)) {
      const prev = track.clips.find((c) => c.id !== clip.id && clipEndFrame(c) === clip.startFrame);
      if (!prev) {
        fail('NO_PREVIOUS', 'هذا الانتقال يحتاج مقطعاً ملاصقاً قبله على نفس المسار');
      }
    }
    clip.transitionIn = clone(transition);
  });
}

export function addTrack(state: EditorState, kind: TrackKind, idGen: IdGen = newId): { state: EditorState; trackId: string } {
  const trackId = idGen();
  const next = mutate(state, (draft) => {
    const seq = seqOf(draft);
    const count = seq.tracks.filter((t) => t.kind === kind).length + 1;
    const names: Record<TrackKind, string> = { video: `V${count}`, audio: `A${count}`, adjustment: 'تعديل', caption: 'ترجمة' };
    const track = makeTrack(kind, names[kind], trackId);
    // Track array is top-to-bottom: visual kinds (video/adjustment/caption)
    // stack on top, audio goes below everything.
    if (kind === 'audio') seq.tracks.push(track);
    else seq.tracks.unshift(track);
  });
  return { state: next, trackId };
}

export function removeTrack(state: EditorState, trackId: string): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const track = findTrack(seq, trackId) ?? fail('NOT_FOUND', 'المسار غير موجود');
    assertTrackUnlocked(track!);
    if (track!.clips.length > 0) fail('NOT_EMPTY', 'لا يمكن حذف مسار فيه مقاطع');
    seq.tracks = seq.tracks.filter((t) => t.id !== trackId);
  });
}

/**
 * Head controls: deliberately NOT lock-gated. Unlocking, mute, hide,
 * rename, height and color work on a locked track (4.4.5 behaviour);
 * only clip content is protected. See the lock policy above.
 */
export function setTrackFlags(state: EditorState, trackId: string, flags: Partial<Pick<Track, 'locked' | 'muted' | 'hidden' | 'name' | 'height' | 'color'>>): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const track = findTrack(seq, trackId) ?? fail('NOT_FOUND', 'المسار غير موجود');
    Object.assign(track!, flags);
  });
}

export function addMarker(
  state: EditorState, frame: number, label = '', idGen: IdGen = newId, chapter = false,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    seq.markers.push({
      id: idGen(), frame: Math.max(0, Math.round(frame)), label,
      ...(chapter ? { chapter: true } : {}),
    });
    seq.markers.sort((a, b) => a.frame - b.frame);
  });
}


// ------------------------------------------------------------ phase 4 audio/color commands

export function setClipGrade(state: EditorState, clipId: string, grade: ColorGrade): EditorState {
  return updateClipProps(state, clipId, { grade });
}

/** Track mixer is a head control like mute: allowed on a locked track. */
export function setTrackAudio(state: EditorState, trackId: string, audioMix: TrackAudio): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const track = findTrack(seq, trackId) ?? fail('NOT_FOUND', 'المسار غير موجود');
    track!.audioMix = clone(audioMix);
  });
}

export function setMasterAudio(state: EditorState, masterAudio: MasterAudio): EditorState {
  return mutate(state, (draft) => { seqOf(draft).masterAudio = clone(masterAudio); });
}

export function setDucking(state: EditorState, ducking: DuckingSettings): EditorState {
  return mutate(state, (draft) => { seqOf(draft).ducking = clone(ducking); });
}


// ------------------------------------------------------------ phase 5 motion/captions commands

export function setClipKeyframes(
  state: EditorState, clipId: string, keyframes: ClipKeyframes | null,
): EditorState {
  return mutate(state, (draft) => {
    const { track, clip } = getClip(draft, clipId);
    assertTrackUnlocked(track);
    if (keyframes === null || Object.keys(keyframes).length === 0) {
      delete clip.keyframes;
    } else {
      clip.keyframes = clone(keyframes);
    }
  });
}

export function setCamera(state: EditorState, camera: CameraSettings): EditorState {
  return mutate(state, (draft) => { seqOf(draft).camera = clone(camera); });
}

export function addTrackingAnalysis(
  state: EditorState, analysis: TrackingAnalysis,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    seq.trackingAnalyses = [
      ...seq.trackingAnalyses.filter((a) => a.id !== analysis.id),
      clone(analysis),
    ];
  });
}

export function removeTrackingAnalysis(state: EditorState, analysisId: string): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    seq.trackingAnalyses = seq.trackingAnalyses.filter((a) => a.id !== analysisId);
    pruneAnalyses(seq);
  });
}

export function setClipTrackingLink(
  state: EditorState, clipId: string, link: TrackingLink | null,
): EditorState {
  return mutate(state, (draft) => {
    const { track, clip } = getClip(draft, clipId);
    assertTrackUnlocked(track);
    if (link === null) delete clip.trackingLink;
    else clip.trackingLink = clone(link);
  });
}

export function addStabilizationAnalysis(
  state: EditorState, analysis: StabilizationAnalysis,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    seq.stabilizationAnalyses = [
      ...seq.stabilizationAnalyses.filter((a) => a.id !== analysis.id),
      clone(analysis),
    ];
  });
}

export function removeStabilizationAnalysis(
  state: EditorState, analysisId: string,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    seq.stabilizationAnalyses = seq.stabilizationAnalyses
      .filter((a) => a.id !== analysisId);
    pruneAnalyses(seq);
  });
}

export function setClipStabilization(
  state: EditorState, clipId: string, settings: StabilizationSettings | null,
): EditorState {
  return mutate(state, (draft) => {
    const { track, clip } = getClip(draft, clipId);
    assertTrackUnlocked(track);
    if (settings === null) delete clip.stabilization;
    else clip.stabilization = clone(settings);
  });
}

export function setCaptionCues(state: EditorState, cues: CaptionCue[]): EditorState {
  return mutate(state, (draft) => {
    seqOf(draft).captions = { ...seqOf(draft).captions, cues: clone(cues) };
  });
}

export function setCaptionStyle(state: EditorState, style: CaptionStyle): EditorState {
  return mutate(state, (draft) => {
    seqOf(draft).captions = { ...seqOf(draft).captions, style: clone(style) };
  });
}

export function setSequenceCaptions(
  state: EditorState, captions: SequenceCaptions,
): EditorState {
  return mutate(state, (draft) => { seqOf(draft).captions = clone(captions); });
}

/**
 * Ripple-remove frame ranges from one track (silence removal): clips are
 * cut around the ranges and everything after shifts left by the removed
 * duration. One undoable command; source positions stay continuous.
 */
export function removeRangesFromTrack(
  state: EditorState, trackId: string,
  ranges: readonly { startFrame: number; endFrame: number }[],
  idGen: IdGen = newId,
): EditorState {
  return mutate(state, (draft) => {
    const seq = seqOf(draft);
    const track = findTrack(seq, trackId) ?? fail('NOT_FOUND', 'المسار غير موجود');
    assertTrackUnlocked(track!);
    const sorted = [...ranges]
      .map((r) => ({ startFrame: Math.max(0, Math.round(r.startFrame)), endFrame: Math.round(r.endFrame) }))
      .filter((r) => r.endFrame > r.startFrame)
      .sort((a, b) => a.startFrame - b.startFrame);
    if (sorted.length === 0) fail('BOUNDS', 'لا نطاقات صمت للإزالة');
    const merged: { startFrame: number; endFrame: number }[] = [];
    for (const r of sorted) {
      const last = merged[merged.length - 1];
      if (last && r.startFrame <= last.endFrame) last.endFrame = Math.max(last.endFrame, r.endFrame);
      else merged.push({ ...r });
    }
    const removedBefore = (t: number): number => merged.reduce(
      (sum, r) => sum + Math.max(0, Math.min(t, r.endFrame) - r.startFrame), 0,
    );
    const out: Clip[] = [];
    for (const clip of track!.clips) {
      const start = clip.startFrame, end = clipEndFrame(clip);
      // Surviving sub-intervals of [start,end) outside removed ranges.
      let cursor = start;
      const pieces: { from: number; to: number }[] = [];
      for (const r of merged) {
        if (r.endFrame <= cursor) continue;
        if (r.startFrame >= end) break;
        if (r.startFrame > cursor) pieces.push({ from: cursor, to: Math.min(r.startFrame, end) });
        cursor = Math.max(cursor, r.endFrame);
        if (cursor >= end) break;
      }
      if (cursor < end) pieces.push({ from: cursor, to: end });
      pieces.forEach((piece, i) => {
        const pieceClip = clone(clip);
        if (i > 0) pieceClip.id = idGen();
        const offsetFrames = piece.from - start;
        pieceClip.startFrame = piece.from - removedBefore(piece.from);
        if (clip.frozen) {
          pieceClip.sourceIn = clip.sourceIn;
          pieceClip.sourceOut = clip.sourceIn + (piece.to - piece.from);
        } else {
          pieceClip.sourceIn = clip.sourceIn + Math.round(offsetFrames * clip.speed);
          pieceClip.sourceOut = clip.sourceIn
            + Math.round((offsetFrames + (piece.to - piece.from)) * clip.speed);
        }
        if (pieceClip.sourceOut <= pieceClip.sourceIn) pieceClip.sourceOut = pieceClip.sourceIn + 1;
        delete pieceClip.transitionIn;
        out.push(pieceClip);
      });
    }
    track!.clips = out;
    sortTrack(track!);
    draft.session.selection = draft.session.selection.filter(
      (id) => out.some((c) => c.id === id),
    );
  });
}

// ---------------------------------------------------------------- snap/zoom

export interface EdgeIndex { edges: number[]; }

export function buildEdgeIndex(state: EditorState, excludeClipIds: ReadonlySet<string> = new Set()): EdgeIndex {
  const seq = seqOf(state);
  const edges = new Set<number>([0, state.session.playheadFrame]);
  if (state.session.inFrame !== null) edges.add(state.session.inFrame);
  if (state.session.outFrame !== null) edges.add(state.session.outFrame);
  for (const m of seq.markers) edges.add(m.frame);
  for (const track of seq.tracks) {
    for (const clip of track.clips) {
      if (excludeClipIds.has(clip.id)) continue;
      edges.add(clip.startFrame);
      edges.add(clipEndFrame(clip));
    }
  }
  return { edges: [...edges].sort((a, b) => a - b) };
}

export function snapFrame(frame: number, index: EdgeIndex, thresholdFrames: number): { frame: number; snappedTo: number | null } {
  const edges = index.edges;
  if (edges.length === 0 || thresholdFrames <= 0) return { frame, snappedTo: null };
  let lo = 0, hi = edges.length - 1, best: number | null = null, bestDist = Infinity;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const e = edges[mid]!;
    const dist = Math.abs(e - frame);
    if (dist < bestDist) { bestDist = dist; best = e; }
    if (e < frame) lo = mid + 1; else hi = mid - 1;
  }
  if (best !== null && bestDist <= thresholdFrames) return { frame: best, snappedTo: best };
  return { frame, snappedTo: null };
}

export const MIN_PPF = 0.02, MAX_PPF = 40;
export function clampPpf(ppf: number): number { return Math.min(MAX_PPF, Math.max(MIN_PPF, ppf)); }
export function frameToPx(frame: number, viewStartFrame: number, ppf: number): number {
  return (frame - viewStartFrame) * ppf;
}
export function pxToFrame(px: number, viewStartFrame: number, ppf: number): number {
  return viewStartFrame + px / ppf;
}
/** Zoom keeping the frame under anchorPx stationary. */
export function zoomAround(viewStartFrame: number, ppf: number, factor: number, anchorPx: number): { viewStartFrame: number; ppf: number } {
  const nextPpf = clampPpf(ppf * factor);
  const anchorFrame = pxToFrame(anchorPx, viewStartFrame, ppf);
  const nextStart = anchorFrame - anchorPx / nextPpf;
  return { viewStartFrame: Math.max(0, nextStart), ppf: nextPpf };
}

// ---------------------------------------------------------------- store/history

interface HistoryEntry { label: string; before: EditorState; coalesceKey?: string; at: number; }

export class EditorStore {
  state: EditorState;
  private undoStack: HistoryEntry[] = [];
  private redoStack: { label: string; state: EditorState }[] = [];
  private transactionBefore: EditorState | null = null;
  private transactionLabel = '';
  revision = 0;
  private savedRevision = 0;
  readonly historyLimit = 200;

  constructor(initial: EditorState) { this.state = initial; }

  get dirty(): boolean { return this.revision !== this.savedRevision; }
  markSaved(): void { this.savedRevision = this.revision; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get undoLabel(): string | null { return this.undoStack[this.undoStack.length - 1]?.label ?? null; }
  get redoLabel(): string | null { return this.redoStack[this.redoStack.length - 1]?.label ?? null; }

  /** Run a command function. Throws (leaving state untouched) on CommandError. */
  execute(label: string, fn: (state: EditorState) => EditorState, coalesceKey?: string): void {
    const before = this.state;
    const next = fn(before);
    if (next === before) return;
    const now = Date.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (!(coalesceKey && top?.coalesceKey === coalesceKey && now - top.at < 1000)) {
      this.undoStack.push({ label, before, coalesceKey, at: now });
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
    } else {
      top.at = now;
    }
    this.redoStack = [];
    this.state = next;
    this.revision++;
  }

  /** Session-only change (playhead scrub): no history entry, no dirty flag. */
  setSession(patch: Partial<EditorState['session']>): void {
    this.state = { project: this.state.project, session: { ...this.state.session, ...patch } };
  }

  beginTransaction(label: string): void {
    if (this.transactionBefore) throw new Error('transaction already open');
    this.transactionBefore = this.state;
    this.transactionLabel = label;
  }
  /** Preview a drag: recompute from the transaction start each move. */
  updateTransaction(fn: (state: EditorState) => EditorState): void {
    if (!this.transactionBefore) throw new Error('no open transaction');
    this.state = fn(this.transactionBefore);
  }
  commitTransaction(): void {
    if (!this.transactionBefore) return;
    if (this.state !== this.transactionBefore) {
      this.undoStack.push({ label: this.transactionLabel, before: this.transactionBefore, at: Date.now() });
      if (this.undoStack.length > this.historyLimit) this.undoStack.shift();
      this.redoStack = [];
      this.revision++;
    }
    this.transactionBefore = null;
  }
  cancelTransaction(): void {
    if (this.transactionBefore) this.state = this.transactionBefore;
    this.transactionBefore = null;
  }
  get inTransaction(): boolean { return this.transactionBefore !== null; }

  undo(): boolean {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    this.redoStack.push({ label: entry.label, state: this.state });
    this.state = entry.before;
    this.revision++;
    return true;
  }
  redo(): boolean {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    this.undoStack.push({ label: entry.label, before: this.state, at: Date.now() });
    this.state = entry.state;
    this.revision++;
    return true;
  }

  load(state: EditorState): void {
    this.state = state;
    this.undoStack = [];
    this.redoStack = [];
    this.transactionBefore = null;
    this.revision = 0;
    this.savedRevision = 0;
  }
}
