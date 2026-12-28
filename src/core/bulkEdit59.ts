// YOUS-PRO Studio 5.9: bulk editing («التعديل الجماعي»).
//
// Multi-selection already existed (marquee + Shift, group move/copy/
// compound/template/align), but changing a property of several elements
// at once did not. This module backs the bulk section in the inspector
// when more than one clip is selected: shared properties applied to all
// applicable clips in ONE undo step — opacity, scale, audio gain, mute,
// speed, enable/disable, colour grade (brightness/contrast/saturation),
// and "copy properties from the first selected clip to the rest".
//
// Rules (documented in the UI, pinned by tests/ui59-bulk.test.ts):
//   - A property applies only to clips it makes sense for (see
//     bulkApplicable): opacity/scale/grade need a visual clip, gain/
//     mute need a clip that carries audio, speed needs a media or
//     nested-sequence clip that is not frozen (element durations are
//     edited by trimming, not speed, in bulk). Inapplicable clips are
//     skipped and counted, never silently mangled.
//   - Locked tracks: clips on a locked track are EXCLUDED from the
//     bulk change (the lock protects track content, 5.9) and reported
//     in the result so the UI can say how many were skipped and why.
//     If every applicable clip is locked, nothing changes and the
//     command throws a clear Arabic message instead of a silent no-op.
//   - Mixed values: bulkSummary reports the common value or `mixed`
//     so the inspector can show «قيم مختلفة» instead of pretending.
//   - Keyframed properties: bulk writes the static value only; a clip
//     whose opacity/scale/gain is keyframed keeps its animation (the
//     keyframes still drive the preview). The UI notes this.
//   - Speed changes durations, so a bulk speed change that would make
//     clips overlap on a track is refused as a whole (atomic: either
//     every applicable clip changes or none does).
import {
  activeSequence, clipDurationFrames, clipEndFrame, clone, findClip, newId,
  type Clip, type ColorGrade, type EditorState, type Track,
} from './model.js';
import {
  CommandError, compatible, moveClips, mutateProject51, shiftClipKeyframes,
  sourceLimitFrames, splitClip, updateClipProps,
  type ClipPatch, type IdGen,
} from './timeline.js';

export type BulkProperty =
  | 'opacity' | 'scale' | 'gainDb' | 'muted' | 'speed' | 'enabled'
  | 'brightness' | 'contrast' | 'saturation';

export const BULK_PROPERTIES: readonly BulkProperty[] = [
  'opacity', 'scale', 'gainDb', 'muted', 'speed', 'enabled',
  'brightness', 'contrast', 'saturation',
];

/** Value ranges, mirroring the schema validator. */
export const BULK_RANGES: Record<string, { min: number; max: number }> = {
  opacity: { min: 0, max: 1 },
  scale: { min: 0.001, max: 100 },
  gainDb: { min: -96, max: 24 },
  speed: { min: 0.05, max: 20 },
  brightness: { min: -1, max: 1 },
  contrast: { min: 0, max: 2 },
  saturation: { min: 0, max: 2 },
};

export interface BulkClipRef {
  track: Track;
  clip: Clip;
}

function assetKind(state: EditorState, clip: Clip): string | undefined {
  return clip.mediaId
    ? state.project.mediaPool.find((a) => a.id === clip.mediaId)?.kind
    : undefined;
}

/** Does this clip carry audible audio in the scene? */
export function clipHasAudio59(state: EditorState, clip: Clip): boolean {
  if (clip.kind === 'sequence') return true;
  if (clip.kind !== 'media') return false;
  const kind = assetKind(state, clip);
  return kind === 'audio' || kind === 'video';
}

/** Does this clip paint picture (so opacity/scale/grade mean something)? */
export function clipIsVisual59(state: EditorState, ref: BulkClipRef): boolean {
  if (ref.track.kind === 'audio') return false;
  if (ref.clip.kind === 'media') return assetKind(state, ref.clip) !== 'audio';
  return true; // sequence/adjustment/caption/text/shape/background/motion/…
}

/** Whether a bulk property applies to this clip at all. */
export function bulkApplicable(
  state: EditorState, ref: BulkClipRef, prop: BulkProperty,
): boolean {
  switch (prop) {
    case 'opacity':
    case 'scale':
      return clipIsVisual59(state, ref) && ref.clip.kind !== 'adjustment';
    case 'brightness':
    case 'contrast':
    case 'saturation':
      // Grade lives on media/sequence/adjustment clips in the scene.
      return ref.clip.kind === 'media' || ref.clip.kind === 'sequence'
        || ref.clip.kind === 'adjustment';
    case 'gainDb':
    case 'muted':
      return clipHasAudio59(state, ref.clip);
    case 'speed':
      return (ref.clip.kind === 'media' || ref.clip.kind === 'sequence')
        && !ref.clip.frozen;
    case 'enabled':
      return true;
  }
}

export function bulkValue(clip: Clip, prop: BulkProperty): number | boolean {
  switch (prop) {
    case 'opacity': return clip.opacity;
    case 'scale': return clip.transform.scale;
    case 'gainDb': return clip.audio.gainDb;
    case 'muted': return clip.muted;
    case 'speed': return clip.speed;
    case 'enabled': return clip.enabled ?? true;
    case 'brightness': return clip.grade.brightness;
    case 'contrast': return clip.grade.contrast;
    case 'saturation': return clip.grade.saturation;
  }
}

export interface BulkSummary {
  prop: BulkProperty;
  /** Clips the property applies to (locked included). */
  applicable: number;
  /** Applicable clips on locked tracks (excluded from changes). */
  locked: number;
  /** Common value, or null when values differ / none applicable. */
  value: number | boolean | null;
  mixed: boolean;
}

/** Resolve selection ids to clips in the active sequence (order kept). */
export function bulkRefs(state: EditorState, ids: readonly string[]): BulkClipRef[] {
  const seq = activeSequence(state);
  const refs: BulkClipRef[] = [];
  for (const id of ids) {
    const found = findClip(seq, id);
    if (found) refs.push(found);
  }
  return refs;
}

export function bulkSummary(
  state: EditorState, ids: readonly string[], prop: BulkProperty,
): BulkSummary {
  const refs = bulkRefs(state, ids)
    .filter((ref) => bulkApplicable(state, ref, prop));
  const locked = refs.filter((ref) => ref.track.locked).length;
  let value: number | boolean | null = null;
  let mixed = false;
  for (const ref of refs) {
    const v = bulkValue(ref.clip, prop);
    if (value === null && !mixed) value = v;
    else if (typeof v === 'number' && typeof value === 'number') {
      if (Math.abs(v - value) > 1e-9) mixed = true;
    } else if (v !== value) mixed = true;
  }
  if (mixed) value = null;
  return { prop, applicable: refs.length, locked, value, mixed };
}

export interface BulkResult {
  state: EditorState;
  /** Clips actually changed. */
  applied: number;
  /** Applicable clips skipped because their track is locked. */
  skippedLocked: number;
  /** Selected clips the property does not apply to. */
  skippedInapplicable: number;
}

function writeBulkValue(clip: Clip, prop: BulkProperty, value: number | boolean): void {
  switch (prop) {
    case 'opacity': clip.opacity = value as number; break;
    case 'scale': clip.transform.scale = value as number; break;
    case 'gainDb': clip.audio.gainDb = value as number; break;
    case 'muted': clip.muted = value as boolean; break;
    case 'speed': clip.speed = value as number; break;
    case 'enabled': clip.enabled = value as boolean; break;
    case 'brightness':
    case 'contrast':
    case 'saturation':
      clip.grade[prop] = value as number;
      clip.adjustment[prop] = value as number;
      break;
  }
}

/**
 * Apply one property value to every applicable, unlocked selected clip
 * as a single undoable command. Throws CommandError with a clear
 * Arabic message when the value is out of range, nothing is applicable,
 * everything applicable is locked, or a speed change would overlap.
 */
export function applyBulkProperty(
  state: EditorState,
  ids: readonly string[],
  prop: BulkProperty,
  value: number | boolean,
): BulkResult {
  const range = BULK_RANGES[prop];
  if (range) {
    if (typeof value !== 'number' || !Number.isFinite(value)
      || value < range.min || value > range.max) {
      throw new CommandError('BULK_EDIT',
        `القيمة خارج النطاق المسموح (${range.min}–${range.max})`);
    }
  }
  const refs = bulkRefs(state, ids);
  const applicable = refs.filter((ref) => bulkApplicable(state, ref, prop));
  const targets = applicable.filter((ref) => !ref.track.locked);
  const skippedLocked = applicable.length - targets.length;
  const skippedInapplicable = refs.length - applicable.length;
  if (applicable.length === 0) {
    throw new CommandError('BULK_EDIT',
      'هذه الخاصية لا تنطبق على أي عنصر من المحدد');
  }
  if (targets.length === 0) {
    throw new CommandError('TRACK_LOCKED',
      'كل العناصر المنطبقة على مسارات مقفلة — افتح قفل المسار أولاً للتعديل الجماعي');
  }
  const targetIds = new Set(targets.map((ref) => ref.clip.id));
  const next = mutateProject51(state, (draft) => {
    const seq = activeSequence(draft);
    for (const track of seq.tracks) {
      for (const clip of track.clips) {
        if (targetIds.has(clip.id)) writeBulkValue(clip, prop, value);
      }
    }
    if (prop === 'speed') {
      // Atomic overlap guard: durations changed, neighbours must not
      // collide. The validator would reject overlaps anyway; this
      // gives the user a clear reason instead of a schema error.
      for (const track of seq.tracks) {
        const sorted = [...track.clips]
          .sort((a, b) => a.startFrame - b.startFrame);
        for (let i = 1; i < sorted.length; i++) {
          if (sorted[i]!.startFrame < clipEndFrame(sorted[i - 1]!)) {
            throw new CommandError('OVERLAP',
              `تغيير السرعة جماعياً سيجعل «${sorted[i]!.name}» يتداخل مع `
              + `«${sorted[i - 1]!.name}» على المسار «${track.name}» — `
              + 'لم يُطبق أي تغيير');
          }
        }
      }
    }
  });
  return {
    state: next,
    applied: targets.length,
    skippedLocked,
    skippedInapplicable,
  };
}

// ------------------------------------------------- copy from first clip

/** Properties copied by «نسخ خصائص الأول إلى الباقين» (shared, safe set:
 *  appearance + audio + grade + blend; never timing, name, text or
 *  kind-specific style, so it is safe across element types). */
export interface CopiedClipProps59 {
  opacity: number;
  scale: number;
  rotation: number;
  blendMode: Clip['blendMode'];
  gainDb: number;
  pan: number;
  muted: boolean;
  grade: ColorGrade;
  /** 5.9 blending options copied with the shared set. */
  layerStyle?: Clip['layerStyle'];
}

export function copiedPropsOf(clip: Clip): CopiedClipProps59 {
  return {
    opacity: clip.opacity,
    scale: clip.transform.scale,
    rotation: clip.transform.rotation,
    blendMode: clip.blendMode,
    gainDb: clip.audio.gainDb,
    pan: clip.audio.pan,
    muted: clip.muted,
    grade: clone(clip.grade),
    layerStyle: clip.layerStyle ? clone(clip.layerStyle) : undefined,
  };
}

/**
 * Copy the shared property set from the first selected clip to the
 * rest (applicability + locked rules as above), one undo step.
 */
export function copyPropsToSelection59(
  state: EditorState, ids: readonly string[],
): BulkResult {
  const refs = bulkRefs(state, ids);
  if (refs.length < 2) {
    throw new CommandError('BULK_EDIT',
      'حدّد عنصرين على الأقل لنسخ خصائص الأول إلى الباقين');
  }
  const source = copiedPropsOf(refs[0]!.clip);
  const rest = refs.slice(1);
  const targets = rest.filter((ref) => !ref.track.locked);
  const skippedLocked = rest.length - targets.length;
  if (targets.length === 0) {
    throw new CommandError('TRACK_LOCKED',
      'كل العناصر الباقية على مسارات مقفلة — افتح قفل المسار أولاً');
  }
  const targetIds = new Set(targets.map((ref) => ref.clip.id));
  const next = mutateProject51(state, (draft) => {
    const seq = activeSequence(draft);
    for (const track of seq.tracks) {
      for (const clip of track.clips) {
        if (!targetIds.has(clip.id)) continue;
        const ref = { track, clip };
        if (bulkApplicable(state, ref, 'opacity')) {
          clip.opacity = source.opacity;
          clip.transform.scale = source.scale;
          clip.transform.rotation = source.rotation;
          clip.blendMode = source.blendMode;
          if (source.layerStyle) clip.layerStyle = clone(source.layerStyle);
          else delete clip.layerStyle;
        }
        if (bulkApplicable(state, ref, 'gainDb')) {
          clip.audio.gainDb = source.gainDb;
          clip.audio.pan = source.pan;
          clip.muted = source.muted;
        }
        if (bulkApplicable(state, ref, 'brightness')) {
          clip.grade = clone(source.grade);
          clip.adjustment = {
            brightness: source.grade.brightness,
            contrast: source.grade.contrast,
            saturation: source.grade.saturation,
          };
        }
      }
    }
  });
  return {
    state: next,
    applied: targets.length,
    skippedLocked,
    skippedInapplicable: 0,
  };
}

// ------------------------------------------- bulk operations (5.9 ext)
// Asil: «اقدر اضيف تعديل ونقل وكل شي ممكن بشكل جماعي». Beyond shared
// properties: library items (effect/transition/animation/grade) apply
// to every applicable selected clip, group move in time and across
// layers, bulk trim, and bulk split at the playhead. Copy/paste/
// duplicate/delete/ripple-delete/align/distribute were already bulk
// (verified) and are surfaced in the same inspector section. Every
// operation is one undo step; locked-track clips are excluded and
// reported, except layer-move/trim/speed overlap conflicts which
// refuse the whole operation atomically rather than half-applying.

/**
 * Apply a per-clip patch (library effect/transition/animation/grade…)
 * to every applicable, unlocked selected clip, one undo step.
 * `makePatch` returning null marks a clip inapplicable.
 */
export function applyBulkClipPatch59(
  state: EditorState,
  ids: readonly string[],
  makePatch: (clip: Clip, track: Track) => ClipPatch | null,
): BulkResult {
  const refs = bulkRefs(state, ids);
  const planned: { id: string; patch: ClipPatch; locked: boolean }[] = [];
  let skippedInapplicable = 0;
  for (const ref of refs) {
    const patch = makePatch(ref.clip, ref.track);
    if (!patch) { skippedInapplicable++; continue; }
    planned.push({ id: ref.clip.id, patch, locked: ref.track.locked });
  }
  const targets = planned.filter((p) => !p.locked);
  const skippedLocked = planned.length - targets.length;
  if (planned.length === 0) {
    throw new CommandError('BULK_EDIT',
      'هذا العنصر لا ينطبق على أي عنصر من المحدد');
  }
  if (targets.length === 0) {
    throw new CommandError('TRACK_LOCKED',
      'كل العناصر المنطبقة على مسارات مقفلة — افتح قفل المسار أولاً');
  }
  let next = state;
  for (const target of targets) {
    next = updateClipProps(next, target.id, target.patch);
  }
  return {
    state: next, applied: targets.length, skippedLocked, skippedInapplicable,
  };
}

/**
 * Move the selection in time (deltaFrames) and/or across layers
 * (deltaTracks: -1 = one track up, +1 = one down; track order is
 * top-to-bottom). Locked clips are excluded; a layer move that is
 * impossible for any moving clip (no such track, locked destination,
 * incompatible kind, overlap) refuses the whole move atomically.
 */
export function moveSelection59(
  state: EditorState,
  ids: readonly string[],
  deltaFrames: number,
  deltaTracks = 0,
): BulkResult {
  const refs = bulkRefs(state, ids);
  const targets = refs.filter((ref) => !ref.track.locked);
  const skippedLocked = refs.length - targets.length;
  if (targets.length === 0) {
    throw new CommandError('TRACK_LOCKED',
      'كل العناصر المحددة على مسارات مقفلة — افتح قفل المسار أولاً للنقل الجماعي');
  }
  const targetIds = targets.map((ref) => ref.clip.id);
  if (deltaTracks === 0) {
    return {
      state: moveClips(state, targetIds, deltaFrames),
      applied: targets.length, skippedLocked, skippedInapplicable: 0,
    };
  }
  const seq = activeSequence(state);
  const destOf = new Map<string, Track>();
  for (const ref of targets) {
    const index = seq.tracks.indexOf(ref.track);
    const dest = seq.tracks[index + deltaTracks];
    if (!dest) {
      throw new CommandError('BOUNDS',
        `لا مسار ${deltaTracks < 0 ? 'فوق' : 'تحت'} «${ref.track.name}» لنقل «${ref.clip.name}» — لم يُنقل شيء`);
    }
    if (dest.locked) {
      throw new CommandError('TRACK_LOCKED',
        `المسار الهدف «${dest.name}» مقفل — لم يُنقل شيء`);
    }
    if (!compatible(dest, ref.clip, state)) {
      throw new CommandError('INCOMPATIBLE',
        `لا يمكن نقل «${ref.clip.name}» إلى مسار ${dest.kind} «${dest.name}» — لم يُنقل شيء`);
    }
    destOf.set(ref.clip.id, dest);
  }
  const next = mutateProject51(state, (draft) => {
    const dseq = activeSequence(draft);
    const moving: { clip: Clip; dest: Track }[] = [];
    for (const id of targetIds) {
      const found = findClip(dseq, id)!;
      const dest = dseq.tracks.find((t) => t.id === destOf.get(id)!.id)!;
      found.track.clips = found.track.clips.filter((c) => c.id !== id);
      found.clip.trackId = dest.id;
      found.clip.startFrame += Math.round(deltaFrames);
      if (found.clip.startFrame < 0) {
        throw new CommandError('BOUNDS', 'لا يمكن النقل قبل بداية التسلسل');
      }
      moving.push({ clip: found.clip, dest });
    }
    for (const { clip, dest } of moving) dest.clips.push(clip);
    for (const track of dseq.tracks) {
      track.clips.sort((a, b) => a.startFrame - b.startFrame);
      for (let i = 1; i < track.clips.length; i++) {
        if (track.clips[i]!.startFrame < clipEndFrame(track.clips[i - 1]!)) {
          throw new CommandError('OVERLAP',
            `النقل الجماعي سيجعل «${track.clips[i]!.name}» يتداخل على المسار `
            + `«${track.name}» — لم يُنقل شيء`);
        }
      }
    }
  });
  return {
    state: next, applied: targets.length, skippedLocked, skippedInapplicable: 0,
  };
}

/**
 * Bulk trim: move the same edge of every unlocked selected clip by
 * deltaFrames (start edge also moves the clip start, like single
 * trim). Atomic: source bounds, minimum duration and overlaps are
 * checked after all clips change; any violation refuses everything.
 * Ripple/roll/slip/slide stay single-clip (documented in the UI):
 * their neighbour semantics are ambiguous for a mixed selection.
 */
export function trimSelection59(
  state: EditorState,
  ids: readonly string[],
  edge: 'start' | 'end',
  deltaFrames: number,
): BulkResult {
  const delta = Math.round(deltaFrames);
  if (delta === 0) {
    throw new CommandError('BULK_EDIT', 'مقدار القص صفر');
  }
  const refs = bulkRefs(state, ids);
  const targets = refs.filter((ref) => !ref.track.locked);
  const skippedLocked = refs.length - targets.length;
  if (targets.length === 0) {
    throw new CommandError('TRACK_LOCKED',
      'كل العناصر المحددة على مسارات مقفلة — افتح قفل المسار أولاً للقص الجماعي');
  }
  const targetIds = new Set(targets.map((ref) => ref.clip.id));
  const next = mutateProject51(state, (draft) => {
    const seq = activeSequence(draft);
    for (const track of seq.tracks) {
      for (const clip of track.clips) {
        if (!targetIds.has(clip.id)) continue;
        const srcDelta = Math.round(delta * (clip.frozen ? 1 : clip.speed));
        if (edge === 'start') {
          if (clip.frozen) clip.sourceOut -= delta;
          else clip.sourceIn += srcDelta;
          clip.startFrame += delta;
          shiftClipKeyframes(clip, -delta);
        } else {
          clip.sourceOut += srcDelta;
        }
        if (clip.startFrame < 0 || clip.sourceIn < 0
          || clip.sourceOut <= clip.sourceIn
          || clipDurationFrames(clip) < 1) {
          throw new CommandError('BOUNDS',
            `القص الجماعي يجعل مدة «${clip.name}» غير صالحة — لم يُطبق أي تغيير`);
        }
        const limit = sourceLimitFrames(draft, seq, clip);
        if (!clip.frozen && clip.sourceOut > limit) {
          throw new CommandError('SOURCE_BOUNDS',
            `القص الجماعي يتجاوز نهاية مصدر «${clip.name}» — لم يُطبق أي تغيير`);
        }
        if (clip.frozen && clip.sourceIn >= limit) {
          throw new CommandError('SOURCE_BOUNDS',
            `إطار تجميد «${clip.name}» خارج مدة الوسيط — لم يُطبق أي تغيير`);
        }
      }
    }
    for (const track of seq.tracks) {
      track.clips.sort((a, b) => a.startFrame - b.startFrame);
      for (let i = 1; i < track.clips.length; i++) {
        if (track.clips[i]!.startFrame < clipEndFrame(track.clips[i - 1]!)) {
          throw new CommandError('OVERLAP',
            `القص الجماعي سيجعل «${track.clips[i]!.name}» يتداخل على المسار `
            + `«${track.name}» — لم يُطبق أي تغيير`);
        }
      }
    }
  });
  return {
    state: next, applied: targets.length, skippedLocked, skippedInapplicable: 0,
  };
}

/**
 * Split every selected clip crossing the playhead, one undo step.
 * Selection afterwards covers all resulting pieces. Locked clips and
 * clips not crossing the frame are skipped and counted.
 */
export function splitSelection59(
  state: EditorState,
  ids: readonly string[],
  atFrame: number,
  idGen: IdGen = newId,
): BulkResult {
  const refs = bulkRefs(state, ids);
  const crossing = refs.filter((ref) =>
    atFrame > ref.clip.startFrame && atFrame < clipEndFrame(ref.clip));
  const targets = crossing.filter((ref) => !ref.track.locked);
  const skippedLocked = crossing.length - targets.length;
  const skippedInapplicable = refs.length - crossing.length;
  if (targets.length === 0) {
    throw new CommandError('BOUNDS', skippedLocked > 0
      ? 'المقاطع العابرة للمؤشر على مسارات مقفلة — افتح قفلها أولاً للتقسيم'
      : 'لا مقطع محدد يعبر المؤشر للتقسيم الجماعي');
  }
  let next = state;
  const pieces: string[] = [];
  for (const ref of targets) {
    const result = splitClip(next, ref.clip.id, atFrame, idGen);
    next = result.state;
    pieces.push(ref.clip.id, result.rightClipId);
  }
  next = {
    ...next,
    session: { ...next.session, selection: pieces, playheadFrame: atFrame },
  };
  return {
    state: next, applied: targets.length, skippedLocked, skippedInapplicable,
  };
}
