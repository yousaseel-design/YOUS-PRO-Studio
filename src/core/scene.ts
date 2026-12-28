/**
 * Pure scene evaluation for YOUS-PRO Studio 5.0 (phase 2).
 *
 * This module is the single source of truth shared by preview compositing
 * and export: given a project, a sequence and a frame it flattens the
 * (possibly nested) timeline into an ordered list of visual layers plus
 * audio layers, and it can collect the audio segments / asset warnings for
 * a frame range. It performs no I/O and never mutates the project.
 *
 * Conventions
 * - Sequence tracks are stored top-to-bottom. `layers` are returned
 *   bottom-to-top (reverse track order), i.e. in paint order.
 * - A clip is active on frames `startFrame <= frame < endFrame`
 *   (start inclusive, end exclusive).
 * - `sourceFrame = sourceIn + (frame - startFrame) * speed` and
 *   `sourceTimeSec = sourceFrame / fpsValue(sequence.fps)` of the sequence
 *   that directly contains the clip.
 * - Nested sequences are flattened recursively: the inner frame is
 *   converted by the fps ratio, transforms compose (inner offset rotated
 *   and scaled by the outer transform, scale/rotation accumulate),
 *   opacity multiplies, an inner `normal` blend inherits the outer blend,
 *   audio gain adds in dB and pan adds clamped to -1..1, and the effective
 *   `speed` is the product of outer and inner speeds.
 * - Layer `startFrame`/`endFrame` are expressed in the evaluated (top)
 *   sequence's frame coordinates; for nested clips they are mapped through
 *   the nesting (and may therefore be fractional).
 * - Hidden tracks are skipped visually only; muted tracks/clips are
 *   skipped for audio only.
 * - Offline/unsupported assets stay in the result as layers/segments and
 *   produce Arabic warnings so callers can surface them instead of
 *   silently dropping content.
 */
import {
  clipDurationFrames, clipEndFrame, fpsValue,
  type AssetKind, type AssetState, type BackgroundStyle, type BlendMode, type Clip,
  type ClipMask,
  type ColorAdjust, type ColorGrade, type DuckingSettings, type MasterAudio,
  type MediaAsset, type Project, type Rational, type Sequence,
  type ShapeStyle, type TextStyle, type Track, type TrackAudio, type Transform,
} from './model.js';
import { evaluateAnimation, evaluateTransition } from './effects.js';
import {
  cameraAt, evaluateClipAnimated, fadeFactorAt, fadeGainDb,
  stabilizationAt, trackingPointAt,
} from './animated.js';
import { cueAtTime, framesToMs } from './captions.js';
import { blendPixel51 } from './content51.js';
import {
  applyParallax, type ClipEffects, type LayerStyle59, type SkewQuad,
} from './fx51.js';
import type { FreeMask } from './mask.js';
import { effectiveSpeedAt, sourceFrameAt, type AudioFxSettings } from './timeAudio51.js';
import type { MotionStyle, VfxStyle } from './content51.js';
import {
  evaluateTransition52, letterboxGeometry52,
  type CinematicPreset52, type ParticleStyle52,
} from './content52.js';
import type { BlurBrushMask52, VectorShape52 } from './gaps52.js';

/** Maximum nested-sequence depth below the evaluated sequence. */
export const MAX_NEST_DEPTH = 8;

interface SceneLayerBase {
  clipId: string;
  trackId: string;
  name: string;
  /** In top-sequence frame coordinates (fractional for nested clips). */
  startFrame: number;
  endFrame: number;
  /** Source frame inside the containing sequence's frame units. */
  sourceFrame: number;
  sourceTimeSec: number;
  transform: Transform;
  opacity: number;
  blendMode: BlendMode;
  /** Effective speed: product of outer (nesting) and inner clip speeds. */
  speed: number;
  /** Reveal rect fractions of the frame (wipe transitions), if any. */
  clipRect?: { x0: number; y0: number; x1: number; y1: number };
  /** Word/line reveal for text animation presets. */
  reveal?: { mode: 'words' | 'lines'; progress: number };
  /** Element box in sequence pixels (text/shape/background layers). */
  box?: { width: number; height: number };
  /** Phase-4 color grade for this layer (media/adjustment). */
  grade?: ColorGrade;
  /** Phase-6 evaluated mask (fractions of this layer's rect), if any.
   *  For clips inside a nested sequence whose container clip carries a
   *  mask, the container mask is inherited by leaves without their own
   *  mask (fractions of each leaf rect — exact when the leaf fills the
   *  nested frame, an approximation otherwise). */
  mask?: ClipMask;
  freeMask?: FreeMask;
  effects?: ClipEffects;
  skewQuad?: SkewQuad;
  /** 5.9 blending options (stroke/overlays/outer glow). */
  layerStyle?: LayerStyle59;
  depth?: number;
  /** 5.1 animation/transition extras. */
  scaleXMul?: number;
  rotationExtraDeg?: number;
  blurPx?: number;
  skewXDeg?: number;
  letterSpacingEm?: number;
  glowStrength?: number;
  charReveal?: number | null;
  clipCircle?: { cx: number; cy: number; r: number };
  clipPolygon?: { x: number; y: number }[];
  clipRects?: { x0: number; y0: number; x1: number; y1: number }[];
  /** 5.2 painted blur brush + transition RGB shift (px at layer size). */
  blurBrush?: BlurBrushMask52;
  rgbShiftPx?: number;
  /** Clip-local progress 0..1 for motion/vfx/background animation. */
  progress?: number;
}

export interface MediaSceneLayer extends SceneLayerBase {
  kind: 'media';
  assetId: string;
  assetKind: AssetKind;
  assetState: AssetState;
  hasAudio: boolean;
}

export interface AdjustmentSceneLayer extends SceneLayerBase {
  kind: 'adjustment';
  adjustment: ColorAdjust;
  grade: ColorGrade;
  cinematic52?: CinematicPreset52;
}

export interface CaptionSceneLayer extends SceneLayerBase {
  kind: 'caption';
  text: string;
  /** Phase-5 cue style (absent for legacy caption clips). */
  captionStyle?: import('./model.js').CaptionStyle;
}

export interface TextSceneLayer extends SceneLayerBase {
  kind: 'text';
  text: string;
  textStyle: TextStyle;
}
export interface ShapeSceneLayer extends SceneLayerBase {
  kind: 'shape';
  shape: ShapeStyle;
}
export interface BackgroundSceneLayer extends SceneLayerBase {
  kind: 'background';
  background: BackgroundStyle;
}
export interface SolidSceneLayer extends SceneLayerBase {
  kind: 'solid';
  color: string;
}

export interface MotionSceneLayer extends SceneLayerBase { kind: 'motion'; motion: MotionStyle; }
export interface VfxSceneLayer extends SceneLayerBase { kind: 'vfx'; vfx: VfxStyle; }
export interface VectorSceneLayer extends SceneLayerBase { kind: 'vector'; vectorShape: VectorShape52; }
export interface ParticlesSceneLayer extends SceneLayerBase { kind: 'particles'; particles52: ParticleStyle52; }
export type SceneLayer = MediaSceneLayer | AdjustmentSceneLayer | CaptionSceneLayer
  | TextSceneLayer | ShapeSceneLayer | BackgroundSceneLayer | SolidSceneLayer
  | MotionSceneLayer | VfxSceneLayer | VectorSceneLayer | ParticlesSceneLayer;

export interface AudioSceneLayer {
  clipId: string;
  trackId: string;
  assetId: string;
  assetState: AssetState;
  /** In top-sequence frame coordinates (fractional for nested clips). */
  startFrame: number;
  endFrame: number;
  /** Full source range of the leaf clip, in media seconds. */
  sourceInSec: number;
  sourceOutSec: number;
  /** Effective speed: product of outer (nesting) and inner clip speeds. */
  speed: number;
  gainDb: number;
  pan: number;
  /** Phase-4 mixer channel of the containing track. */
  trackAudio: TrackAudio;
  audioFx?: AudioFxSettings;
  reverse?: boolean;
  /** Source time at the evaluated frame (speed-curve aware), media seconds. */
  sourceTimeSec?: number;
  /** Instantaneous effective speed at the evaluated frame. */
  effectiveSpeed?: number;
}

export interface SceneEvaluation {
  sequenceId: string;
  frame: number;
  width: number;
  height: number;
  fps: Rational;
  /** 5.9: sequence background colour painted behind all layers
   *  (preview + export share this evaluation). Absent = black. */
  backgroundColor?: string;
  /** Visual layers in paint order: bottom first, top last. */
  layers: SceneLayer[];
  audioLayers: AudioSceneLayer[];
  warnings: string[];
  /** Phase-4 master bus + ducking of the evaluated sequence. */
  masterAudio: MasterAudio;
  ducking: DuckingSettings;
}

/** One audio contribution clipped to a requested frame range. */
export interface AudioSegment {
  clipId: string;
  assetId: string;
  /** Seconds relative to the range start (top-sequence fps). */
  startSec: number;
  durationSec: number;
  /** Media source position at the (possibly clipped) segment start. */
  sourceInSec: number;
  /** Effective speed: product of outer (nesting) and inner clip speeds. */
  speed: number;
  gainDb: number;
  pan: number;
  /** Phase-4: containing track + its mixer channel (for export buses). */
  trackId: string;
  trackAudio: TrackAudio;
  audioFx?: AudioFxSettings;
  reverse?: boolean;
}

// ------------------------------------------------------------------ helpers

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Affine map from a (possibly nested) sequence's frames to top frames. */
interface FrameMap { origin: number; scale: number; }
const mapFrame = (m: FrameMap, frame: number): number => m.origin + m.scale * frame;

/**
 * Whether an asset carries audio. Audio assets always do; video assets do
 * when the probe saw an audio codec or audio channels.
 */
export function assetHasAudio(asset: MediaAsset): boolean {
  if (asset.kind === 'audio') return true;
  if (asset.kind === 'image') return false;
  return Boolean(asset.probe.audioCodec) || (asset.probe.channels ?? 0) > 0;
}

function assetWarning(asset: MediaAsset): string | null {
  if (asset.state === 'offline') return `الأصل «${asset.name}» غير متصل (offline) — أعد ربطه قبل التصدير`;
  if (asset.state === 'unsupported') return `الأصل «${asset.name}» بصيغة غير مدعومة (unsupported)`;
  return null;
}

/** Compose `inner` transform inside `outer` (rotation in degrees). */
export function composeTransform(outer: Transform, inner: Transform): Transform {
  const rad = (outer.rotation * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  return {
    x: outer.x + outer.scale * (cos * inner.x - sin * inner.y),
    y: outer.y + outer.scale * (sin * inner.x + cos * inner.y),
    scale: outer.scale * inner.scale,
    rotation: outer.rotation + inner.rotation,
    anchorX: (inner.anchorX ?? 0) * outer.scale,
    anchorY: (inner.anchorY ?? 0) * outer.scale,
    // Non-uniform stretch composes component-wise (exact when the
    // outer rotation is 0; documented approximation otherwise).
    ...((outer.scaleX !== undefined || inner.scaleX !== undefined)
      ? { scaleX: (outer.scaleX ?? 1) * (inner.scaleX ?? 1) } : {}),
    ...((outer.scaleY !== undefined || inner.scaleY !== undefined)
      ? { scaleY: (outer.scaleY ?? 1) * (inner.scaleY ?? 1) } : {}),
  };
}

interface NestContext {
  transform: Transform;
  opacity: number;
  blendMode: BlendMode;
  speed: number;
  gainDb: number;
  pan: number;
  depth: number;
  /** Sequence ids on the current nesting path (cycle protection). */
  stack: readonly string[];
  map: FrameMap;
  visualEnabled: boolean;
  audioEnabled: boolean;
  /** Mask inherited from a containing sequence clip (phase 6). */
  mask?: ClipMask;
}

function rootContext(sequenceId: string): NestContext {
  return {
    transform: { x: 0, y: 0, scale: 1, rotation: 0 },
    opacity: 1, blendMode: 'normal', speed: 1, gainDb: 0, pan: 0,
    depth: 0, stack: [sequenceId], map: { origin: 0, scale: 1 },
    visualEnabled: true, audioEnabled: true,
  };
}

/**
 * Context for entering `inner` through sequence clip `clip` on `track` of
 * sequence `seq`, or null (with a warning pushed) on cycle/depth overflow.
 */
function enterNested(
  clip: Clip, track: Track, seq: Sequence, inner: Sequence,
  ctx: NestContext, warnings: string[] | null,
  animated?: ReturnType<typeof evaluateClipAnimated>,
): NestContext | null {
  if (ctx.stack.includes(inner.id)) {
    warnings?.push(`دورة تسلسلات متداخلة عند «${inner.name}» — تم تخطي هذا الفرع`);
    return null;
  }
  if (ctx.depth + 1 > MAX_NEST_DEPTH) {
    warnings?.push(`تجاوز عمق التداخل الأقصى (${MAX_NEST_DEPTH}) عند «${inner.name}» — تم تخطي هذا الفرع`);
    return null;
  }
  const fpsRatio = fpsValue(seq.fps) / fpsValue(inner.fps); // inner frame -> seq frame factor
  return {
    transform: composeTransform(ctx.transform, animated?.transform ?? clip.transform),
    opacity: ctx.opacity * (animated?.opacity ?? clip.opacity),
    blendMode: clip.blendMode !== 'normal' ? clip.blendMode : ctx.blendMode,
    speed: ctx.speed * clip.speed,
    gainDb: ctx.gainDb + (animated?.audio.gainDb ?? clip.audio.gainDb)
      + fadeGainDb(animated?.fadeFactor ?? 1),
    pan: clamp(ctx.pan + (animated?.audio.pan ?? clip.audio.pan), -1, 1),
    depth: ctx.depth + 1,
    stack: [...ctx.stack, inner.id],
    // inner frame x -> seq frame: start + (x*fpsRatio - sourceIn)/speed
    map: {
      origin: ctx.map.origin + ctx.map.scale * (clip.startFrame - clip.sourceIn / clip.speed),
      scale: (ctx.map.scale * fpsRatio) / clip.speed,
    },
    visualEnabled: ctx.visualEnabled && track.kind === 'video' && !track.hidden,
    audioEnabled: ctx.audioEnabled && (track.kind === 'video' || track.kind === 'audio')
      && !track.muted && !clip.muted && !clip.frozen,
    mask: animated?.mask ?? clip.mask ?? ctx.mask,
  };
}

/** Inner-sequence frame corresponding to `frame` in the outer sequence. */
function innerFrameAt(clip: Clip, seq: Sequence, inner: Sequence, frame: number): number {
  const sourceFrame = clip.frozen
    ? clip.sourceIn
    : clip.speedCurve
      ? sourceFrameAt(clip.speedCurve, frame - clip.startFrame,
          clipDurationFrames(clip), clip.sourceIn, clip.sourceOut)
      : clip.sourceIn + (frame - clip.startFrame) * clip.speed;
  return (sourceFrame * fpsValue(inner.fps)) / fpsValue(seq.fps);
}

function requireSequence(project: Project, sequenceId: string): Sequence {
  const seq = project.sequences.find((s) => s.id === sequenceId);
  if (!seq) throw new Error(`التسلسل غير موجود: ${sequenceId}`);
  return seq;
}

// ------------------------------------------------------------ evaluateScene

function findClipIn(seq: Sequence, clipId: string): { track: Track; clip: Clip } | undefined {
  for (const track of seq.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip) return { track, clip };
  }
  return undefined;
}

export function evaluateScene(project: Project, sequenceId: string, frame: number): SceneEvaluation {
  const seq = requireSequence(project, sequenceId);
  const at = Math.floor(frame);
  const layers: SceneLayer[] = [];
  const audioLayers: AudioSceneLayer[] = [];
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warn = (msg: string): void => {
    if (!warned.has(msg)) { warned.add(msg); warnings.push(msg); }
  };
  const assets = new Map(project.mediaPool.map((a) => [a.id, a]));
  const sequences = new Map(project.sequences.map((s) => [s.id, s]));

  interface Mods {
    opacityMul: number;
    offsetXFrac: number;
    offsetYFrac: number;
    scaleMul: number;
    clipRect?: { x0: number; y0: number; x1: number; y1: number };
    allowTransition: boolean;
    scaleXMul?: number; rotationDeg?: number; blurPx?: number; skewXDeg?: number;
    clipCircle?: { cx: number; cy: number; r: number };
    clipPolygon?: { x: number; y: number }[];
    clipRects?: { x0: number; y0: number; x1: number; y1: number }[];
    rgbShiftPx?: number;
  }
  const NO_MODS: Mods = { opacityMul: 1, offsetXFrac: 0, offsetYFrac: 0, scaleMul: 1, allowTransition: true };

  const visit = (current: Sequence, frameInSeq: number, ctx: NestContext): void => {
    const anySolo = current.tracks.some((t) => t.audioMix.solo);
    const processClip = (track: Track, clip: Clip, atFrame: number, mods: Mods): void => {
      if (clip.enabled === false) return; // phase 6: no picture, no sound
      const end = clipEndFrame(clip);
      const localFrame = atFrame - clip.startFrame;
      // Transition at the head of this clip: paint the outgoing previous
      // clip (held on its last frame) under the incoming one.
      let effective = mods;
      const trans52 = clip.transition52;
      if (mods.allowTransition && trans52
        && localFrame >= 0 && localFrame < trans52.durationFrames) {
        const st = evaluateTransition52(
          trans52.id, (localFrame + 0.5) / trans52.durationFrames, trans52.params,
        );
        const prev = track.clips.find(
          (c) => c.id !== clip.id && clipEndFrame(c) === clip.startFrame,
        );
        if (prev && st.outOpacity > 0) {
          processClip(track, prev, clipEndFrame(prev) - 1, {
            opacityMul: mods.opacityMul * st.outOpacity,
            offsetXFrac: mods.offsetXFrac + st.outOffsetX,
            offsetYFrac: mods.offsetYFrac + st.outOffsetY,
            scaleMul: mods.scaleMul * st.outScale,
            rotationDeg: (mods.rotationDeg ?? 0) + st.outRotationDeg,
            blurPx: (mods.blurPx ?? 0) + st.outBlurPx + st.distortion * 4,
            rgbShiftPx: (mods.rgbShiftPx ?? 0) + st.rgbShiftPx,
            allowTransition: false,
          });
        }
        if (st.underlayColor && st.underlayOpacity > 0) {
          layers.push({
            clipId: `${clip.id}:underlay52`, trackId: track.id, name: 'انتقال 5.2',
            startFrame: mapFrame(ctx.map, clip.startFrame), endFrame: mapFrame(ctx.map, end),
            sourceFrame: clip.sourceIn, sourceTimeSec: clip.sourceIn / fpsValue(current.fps),
            transform: composeTransform(ctx.transform, { x: 0, y: 0, scale: 1, rotation: 0 }),
            opacity: st.underlayOpacity, blendMode: 'normal', speed: ctx.speed,
            box: { width: current.width, height: current.height },
            kind: 'solid', color: st.underlayColor,
          });
        }
        // Mask geometry -> compositor clips. Feather is approximated by the
        // hard clip edge in both renderers (declared in docs); coverage,
        // offsets, blur, RGB shift and distortion-as-blur are exact inputs.
        let clipRects52: { x0: number; y0: number; x1: number; y1: number }[] | undefined;
        if (st.mask.kind === 'rects' && st.mask.rects.length) clipRects52 = st.mask.rects;
        if (st.mask.kind === 'cells' && st.mask.cols > 0 && st.mask.rows > 0) {
          clipRects52 = st.mask.cells.map((cell) => {
            const cx = cell % st.mask.cols; const cy = Math.floor(cell / st.mask.cols);
            return {
              x0: cx / st.mask.cols, y0: cy / st.mask.rows,
              x1: (cx + 1) / st.mask.cols, y1: (cy + 1) / st.mask.rows,
            };
          });
        }
        effective = {
          opacityMul: mods.opacityMul * st.inOpacity,
          offsetXFrac: mods.offsetXFrac + st.inOffsetX,
          offsetYFrac: mods.offsetYFrac + st.inOffsetY,
          scaleMul: mods.scaleMul * st.inScale,
          rotationDeg: (mods.rotationDeg ?? 0) + st.inRotationDeg,
          blurPx: (mods.blurPx ?? 0) + st.inBlurPx + st.distortion * 6,
          rgbShiftPx: (mods.rgbShiftPx ?? 0) + st.rgbShiftPx,
          clipCircle: st.mask.kind === 'circle' && st.mask.circle
            ? st.mask.circle : undefined,
          clipPolygon: st.mask.kind === 'polygon' && st.mask.polygon.length > 2
            ? st.mask.polygon : undefined,
          clipRects: clipRects52,
          allowTransition: false,
        };
      } else if (mods.allowTransition && clip.transitionIn
        && localFrame >= 0 && localFrame < clip.transitionIn.durationFrames) {
        const ts = evaluateTransition(
          clip.transitionIn, (localFrame + 0.5) / clip.transitionIn.durationFrames,
        );
        const prev = track.clips.find(
          (c) => c.id !== clip.id && clipEndFrame(c) === clip.startFrame,
        );
        if (prev && ts.outOpacity > 0) {
          processClip(track, prev, clipEndFrame(prev) - 1, {
            opacityMul: mods.opacityMul * ts.outOpacity,
            offsetXFrac: mods.offsetXFrac + ts.outOffsetX,
            offsetYFrac: mods.offsetYFrac + ts.outOffsetY,
            scaleMul: mods.scaleMul * ts.outScaleMul,
            scaleXMul: (mods.scaleXMul ?? 1) * ts.outScaleXMul,
            rotationDeg: (mods.rotationDeg ?? 0) + ts.outRotationDeg,
            blurPx: (mods.blurPx ?? 0) + ts.outBlurPx,
            skewXDeg: (mods.skewXDeg ?? 0) + ts.outSkewXDeg,
            allowTransition: false,
          });
        }
        if (ts.underlayColor) {
          layers.push({
            clipId: `${clip.id}:underlay`, trackId: track.id, name: 'انتقال',
            startFrame: mapFrame(ctx.map, clip.startFrame), endFrame: mapFrame(ctx.map, end),
            sourceFrame: clip.sourceIn, sourceTimeSec: clip.sourceIn / fpsValue(current.fps),
            transform: composeTransform(ctx.transform, { x: 0, y: 0, scale: 1, rotation: 0 }),
            opacity: ts.underlayOpacity, blendMode: 'normal', speed: ctx.speed,
            box: { width: current.width, height: current.height },
            kind: 'solid', color: ts.underlayColor,
          });
        }
        effective = {
          opacityMul: mods.opacityMul * ts.inOpacity,
          offsetXFrac: mods.offsetXFrac + ts.inOffsetX,
          offsetYFrac: mods.offsetYFrac + ts.inOffsetY,
          scaleMul: mods.scaleMul * ts.inScaleMul,
          scaleXMul: (mods.scaleXMul ?? 1) * ts.inScaleXMul,
          rotationDeg: (mods.rotationDeg ?? 0) + ts.inRotationDeg,
          blurPx: (mods.blurPx ?? 0) + ts.inBlurPx,
          skewXDeg: (mods.skewXDeg ?? 0) + ts.inSkewXDeg,
          clipRect: ts.inClipRect ?? undefined,
          clipCircle: ts.inClipCircle ?? undefined,
          clipPolygon: ts.inClipPolygon ?? undefined,
          clipRects: ts.inClipRects ?? undefined,
          allowTransition: false,
        };
      }
      const anim = evaluateAnimation(clip.animation, localFrame, clipDurationFrames(clip));
      const animated = evaluateClipAnimated(clip, localFrame);
      // Phase 5: tracking link overrides position (and optionally
      // scale/rotation) from the stored analysis, in sequence px.
      if (clip.trackingLink) {
        const analysis = current.trackingAnalyses.find(
          (a) => a.id === clip.trackingLink!.trackId);
        const point = analysis ? trackingPointAt(analysis, atFrame) : null;
        if (point) {
          animated.transform.x = point.x - current.width / 2 + clip.trackingLink.offsetX;
          animated.transform.y = point.y - current.height / 2 + clip.trackingLink.offsetY;
          if (clip.trackingLink.useScale) {
            animated.transform.scale = clip.trackingLink.baseScale * point.scale;
          }
          if (clip.trackingLink.useRotation) {
            animated.transform.rotation = clip.trackingLink.baseRotation + point.rotation;
          }
        }
      }
      // Phase 5: stabilization correction + compensating crop zoom.
      if (clip.stabilization?.enabled) {
        const analysis = current.stabilizationAnalyses.find(
          (a) => a.id === clip.stabilization!.analysisId);
        const correction = analysis ? stabilizationAt(analysis, atFrame) : null;
        if (correction) {
          animated.transform.x += correction.dx * clip.stabilization.strength;
          animated.transform.y += correction.dy * clip.stabilization.strength;
          animated.transform.scale *= clip.stabilization.cropZoom;
        }
      }
      // 5.1 parent link: compose ancestor transforms (cycle-safe).
      if (clip.parentClipId) {
        const seen = new Set<string>([clip.id]);
        let parentId: string | undefined = clip.parentClipId;
        let acc = { x: 0, y: 0, scale: 1, rotation: 0 };
        let guard = 0;
        while (parentId && !seen.has(parentId) && guard++ < 32) {
          seen.add(parentId);
          const found = findClipIn(current, parentId);
          if (!found) break;
          const pa = evaluateClipAnimated(found.clip, atFrame - found.clip.startFrame);
          acc = composeTransform(pa.transform, acc);
          animated.opacity *= pa.opacity;
          parentId = found.clip.parentClipId;
        }
        const composed = composeTransform(acc, animated.transform);
        animated.transform.x = composed.x; animated.transform.y = composed.y;
        animated.transform.scale = composed.scale; animated.transform.rotation = composed.rotation;
      }
      // 5.1 camera parallax by depth (root sequence only approximation).
      if (animated.depth > 0) {
        const cam = cameraAt(current, atFrame);
        const shifted = applyParallax(animated.transform, cam, animated.depth);
        animated.transform.x = shifted.x; animated.transform.y = shifted.y;
      }
      const sourceFrame = clip.frozen ? clip.sourceIn
        : clip.speedCurve
          ? sourceFrameAt(clip.speedCurve, localFrame, clipDurationFrames(clip), clip.sourceIn, clip.sourceOut)
          : clip.sourceIn + localFrame * clip.speed;
      const transform = composeTransform(ctx.transform, {
        x: animated.transform.x + (effective.offsetXFrac + anim.offsetX) * current.width,
        y: animated.transform.y + (effective.offsetYFrac + anim.offsetY) * current.height,
        scale: animated.transform.scale * effective.scaleMul * anim.scaleMul,
        rotation: animated.transform.rotation + (effective.rotationDeg ?? 0) + anim.rotationDeg,
        anchorX: animated.transform.anchorX ?? 0,
        anchorY: animated.transform.anchorY ?? 0,
        ...((animated.transform.scaleX ?? 1) !== 1
          ? { scaleX: animated.transform.scaleX } : {}),
        ...((animated.transform.scaleY ?? 1) !== 1
          ? { scaleY: animated.transform.scaleY } : {}),
      });
      const base: SceneLayerBase = {
        clipId: clip.id, trackId: track.id, name: clip.name,
        startFrame: mapFrame(ctx.map, clip.startFrame),
        endFrame: mapFrame(ctx.map, end),
        sourceFrame,
        sourceTimeSec: sourceFrame / fpsValue(current.fps),
        transform,
        opacity: ctx.opacity * animated.opacity * effective.opacityMul * anim.opacityMul
          * animated.fadeFactor,
        blendMode: clip.blendMode !== 'normal' ? clip.blendMode : ctx.blendMode,
        speed: ctx.speed * clip.speed,
        ...(effective.clipRect ? { clipRect: effective.clipRect } : {}),
        ...(anim.reveal ? { reveal: anim.reveal } : {}),
        grade: animated.grade,
        ...((animated.mask ?? ctx.mask) ? { mask: animated.mask ?? ctx.mask } : {}),
        ...(clip.freeMask ? { freeMask: clip.freeMask } : {}),
        ...(animated.effects ? { effects: animated.effects } : {}),
        ...(clip.skewQuad ? { skewQuad: clip.skewQuad } : {}),
        ...(clip.layerStyle ? { layerStyle: clip.layerStyle } : {}),
        depth: animated.depth,
        scaleXMul: (effective.scaleXMul ?? 1) * anim.scaleXMul,
        blurPx: (effective.blurPx ?? 0) + anim.blurPx,
        skewXDeg: (effective.skewXDeg ?? 0) + anim.skewXDeg,
        letterSpacingEm: anim.letterSpacingEm,
        glowStrength: anim.glowStrength,
        charReveal: anim.charReveal,
        ...(effective.clipCircle ? { clipCircle: effective.clipCircle } : {}),
        ...(effective.clipPolygon ? { clipPolygon: effective.clipPolygon } : {}),
        ...(effective.clipRects ? { clipRects: effective.clipRects } : {}),
        progress: clipDurationFrames(clip) > 1
          ? clamp(localFrame / (clipDurationFrames(clip) - 1), 0, 1) : 1,
        ...(clip.blurBrush && clip.blurBrush.strokes.length ? { blurBrush: clip.blurBrush } : {}),
        ...(effective.rgbShiftPx ? { rgbShiftPx: effective.rgbShiftPx } : {}),
      };
      const visual = ctx.visualEnabled && !track.hidden;
      if (clip.kind === 'adjustment') {
        if (visual) {
          layers.push({
            ...base, kind: 'adjustment', adjustment: { ...clip.adjustment },
            grade: animated.grade,
            ...(clip.cinematic52 ? { cinematic52: clip.cinematic52 } : {}),
          });
          const cine = clip.cinematic52;
          if (cine) {
            const solid = (suffix: string, color: string, opacity: number,
              box: { width: number; height: number }, ty: number): void => {
              if (opacity <= 0) return;
              layers.push({
                ...base, clipId: `${clip.id}:${suffix}`, name: cine.nameAr,
                transform: { x: 0, y: ty, scale: 1, rotation: 0, anchorX: 0, anchorY: 0 },
                opacity: clamp(opacity, 0, 1) * ctx.opacity, blendMode: 'normal',
                box, kind: 'solid', color,
                blurBrush: undefined, rgbShiftPx: undefined,
                mask: undefined, freeMask: undefined, effects: undefined,
                clipRect: undefined, clipCircle: undefined,
                clipPolygon: undefined, clipRects: undefined,
              });
            };
            const geo = letterboxGeometry52(cine.letterbox, current.width, current.height);
            if (geo.barHeight > 0.5) {
              const barBox = { width: current.width, height: geo.barHeight };
              solid('letterbox-top', cine.letterbox.color, cine.letterbox.opacity,
                barBox, -current.height / 2 + geo.barHeight / 2);
              solid('letterbox-bottom', cine.letterbox.color, cine.letterbox.opacity,
                barBox, current.height / 2 - geo.barHeight / 2);
            }
            const dur = clipDurationFrames(clip);
            let fade = 0;
            if (cine.fadeInFrames > 0 && localFrame < cine.fadeInFrames) {
              fade = Math.max(fade, 1 - (localFrame + 0.5) / cine.fadeInFrames);
            }
            if (cine.fadeOutFrames > 0 && localFrame >= dur - cine.fadeOutFrames) {
              fade = Math.max(fade, (localFrame - (dur - cine.fadeOutFrames) + 0.5) / cine.fadeOutFrames);
            }
            solid('cine-fade', cine.fadeColor, fade,
              { width: current.width, height: current.height }, 0);
          }
        }
        return;
      }
      if (clip.kind === 'caption') {
        if (visual) layers.push({ ...base, kind: 'caption', text: clip.text ?? '' });
        return;
      }
      if (clip.kind === 'text' && clip.textStyle) {
        if (visual) {
          const style = animated.textStyle ?? clip.textStyle;
          layers.push({
            ...base, kind: 'text', text: clip.text ?? '',
            textStyle: { ...style },
            box: { width: style.boxWidth, height: style.boxHeight },
          });
        }
        return;
      }
      if (clip.kind === 'shape' && clip.shape) {
        if (visual) {
          const shape = animated.shape ?? clip.shape;
          layers.push({
            ...base, kind: 'shape', shape: { ...shape },
            box: { width: shape.width, height: shape.height },
          });
        }
        return;
      }
      if (clip.kind === 'background' && clip.background) {
        if (visual) {
          layers.push({
            ...base, kind: 'background', background: { ...(animated.background ?? clip.background) },
            box: { width: current.width, height: current.height },
          });
        }
        return;
      }
      if (clip.kind === 'motion' && clip.motion) {
        if (visual) layers.push({ ...base, kind: 'motion', motion: { ...clip.motion },
          box: { width: clip.motion.width, height: clip.motion.height } });
        return;
      }
      if (clip.kind === 'vfx' && clip.vfx) {
        if (visual) layers.push({ ...base, kind: 'vfx', vfx: { ...clip.vfx },
          box: { width: current.width, height: current.height } });
        return;
      }
      if (clip.kind === 'vector' && clip.vectorShape) {
        if (visual) layers.push({ ...base, kind: 'vector', vectorShape: clip.vectorShape,
          box: { width: 640, height: 640 } });
        return;
      }
      if (clip.kind === 'particles' && clip.particles52) {
        if (visual) layers.push({ ...base, kind: 'particles', particles52: clip.particles52,
          box: { width: current.width, height: current.height } });
        return;
      }
      if (clip.kind === 'sequence') {
        const inner = clip.sequenceId ? sequences.get(clip.sequenceId) : undefined;
        if (!inner) { warn(`المقطع «${clip.name}» يشير إلى تسلسل مفقود — تم تخطيه`); return; }
        const childWarnings: string[] = [];
        const child = enterNested(clip, track, current, inner, ctx, childWarnings, animated);
        childWarnings.forEach(warn);
        if (!child || (!child.visualEnabled && !child.audioEnabled)) return;
        // Nested content inherits this clip's animation/transition mods via
        // the context opacity/transform composition below.
        const childCtx: NestContext = {
          ...child,
          opacity: child.opacity * effective.opacityMul * anim.opacityMul * animated.fadeFactor,
          transform: composeTransform(
            {
              x: (effective.offsetXFrac + anim.offsetX) * current.width,
              y: (effective.offsetYFrac + anim.offsetY) * current.height,
              scale: effective.scaleMul * anim.scaleMul, rotation: 0,
            },
            child.transform,
          ),
        };
        visit(inner, innerFrameAt(clip, current, inner, atFrame), childCtx);
        return;
      }
      // media clip
      const asset = clip.mediaId ? assets.get(clip.mediaId) : undefined;
      if (!asset) { warn(`المقطع «${clip.name}» يشير إلى أصل مفقود — تم تخطيه`); return; }
      const hasAudio = assetHasAudio(asset);
      const contributesVisual = visual && track.kind === 'video';
      const contributesAudio = mods.allowTransition && ctx.audioEnabled
        && (track.kind === 'video' || track.kind === 'audio')
        && !track.muted && !clip.muted && !clip.frozen && hasAudio
        && (!anySolo || track.audioMix.solo);
      if (contributesVisual) {
        layers.push({
          ...base, kind: 'media', assetId: asset.id, assetKind: asset.kind,
          assetState: asset.state, hasAudio,
        });
      }
      if (contributesAudio) {
        audioLayers.push({
          clipId: clip.id, trackId: track.id, assetId: asset.id, assetState: asset.state,
          startFrame: base.startFrame, endFrame: base.endFrame,
          sourceInSec: clip.sourceIn / fpsValue(current.fps),
          sourceOutSec: clip.sourceOut / fpsValue(current.fps),
          speed: base.speed,
          sourceTimeSec: sourceFrame / fpsValue(current.fps),
          effectiveSpeed: clip.speedCurve
            ? Math.abs(ctx.speed * effectiveSpeedAt(clip.speedCurve,
                clamp(localFrame / Math.max(1, clipDurationFrames(clip)), 0, 1),
                clip.speed, 'fixed'))
            : base.speed,
          gainDb: Math.max(-96,
            ctx.gainDb + animated.audio.gainDb + fadeGainDb(animated.fadeFactor)),
          pan: clamp(ctx.pan + animated.audio.pan, -1, 1),
          trackAudio: track.audioMix,
          ...(clip.audioFx ? { audioFx: clip.audioFx } : {}),
          reverse: Boolean(clip.speedCurve?.reverse || clip.audioFx?.reverse),
        });
      }
      if (contributesVisual || contributesAudio) {
        const w = assetWarning(asset);
        if (w) warn(w);
      }
    };

    // Tracks are top-to-bottom; paint order is the reverse.
    for (let ti = current.tracks.length - 1; ti >= 0; ti--) {
      const track = current.tracks[ti]!;
      for (const clip of track.clips) {
        const end = clipEndFrame(clip);
        if (!(clip.startFrame <= frameInSeq && frameInSeq < end)) continue;
        processClip(track, clip, frameInSeq, NO_MODS);
      }
    }
  };

  const root = rootContext(seq.id);
  root.transform = cameraAt(seq, at);
  visit(seq, at, root);
  // Phase-5 caption cues burn in above everything, unaffected by camera.
  if (seq.captions.style.burnIn && seq.captions.cues.length > 0) {
    const cue = cueAtTime(seq.captions.cues, framesToMs(Math.max(0, at), seq.fps));
    if (cue) {
      layers.push({
        clipId: `caption-cue:${cue.id}`, trackId: 'captions', name: 'كابشن',
        startFrame: at, endFrame: at + 1, sourceFrame: at,
        sourceTimeSec: at / fpsValue(seq.fps),
        transform: { x: 0, y: 0, scale: 1, rotation: 0, anchorX: 0, anchorY: 0 },
        opacity: 1, blendMode: 'normal', speed: 1,
        kind: 'caption', text: cue.text, captionStyle: { ...seq.captions.style },
      });
    }
  }
  return {
    sequenceId: seq.id, frame: at, width: seq.width, height: seq.height,
    fps: { ...seq.fps }, backgroundColor: seq.backgroundColor ?? '#000000',
    layers, audioLayers, warnings,
    masterAudio: seq.masterAudio, ducking: seq.ducking,
  };
}

// ------------------------------------------------------- range collection

interface RangeHit {
  clip: Clip;
  track: Track;
  seq: Sequence;
  asset: MediaAsset;
  /** Overlap with the requested range, in `seq` frame coordinates. */
  overlapStart: number;
  overlapEnd: number;
  map: FrameMap;
  /** Effective speed including the leaf clip. */
  speed: number;
  gainDb: number;
  pan: number;
  visual: boolean;
  audio: boolean;
}

/**
 * Split [from, to) at fade-step boundaries of `clip` (at most ~16 steps per
 * fade) so per-segment gain can follow the fade curve. Ranges outside the
 * fade regions stay whole.
 */
function fadeSubranges(
  clip: Clip, from: number, to: number,
): [number, number][] {
  const points = new Set<number>([from, to]);
  const duration = clipDurationFrames(clip);
  const addRegion = (regionStart: number, regionEnd: number): void => {
    const lo = Math.max(from, regionStart);
    const hi = Math.min(to, regionEnd);
    if (!(hi > lo)) return;
    const steps = Math.max(1, Math.min(16, Math.ceil(hi - lo)));
    for (let i = 0; i <= steps; i++) points.add(lo + ((hi - lo) * i) / steps);
  };
  if ((clip.fadeInFrames ?? 0) > 0) {
    addRegion(clip.startFrame, clip.startFrame + clip.fadeInFrames!);
  }
  if ((clip.fadeOutFrames ?? 0) > 0) {
    addRegion(clip.startFrame + duration - clip.fadeOutFrames!,
      clip.startFrame + duration);
  }
  const sorted = [...points].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < sorted.length; i++) out.push([sorted[i]!, sorted[i + 1]!]);
  return out;
}

/**
 * Walk every media clip overlapping [rangeStart, rangeEnd) of the top
 * sequence, flattening nested sequences. Timing is computed in frame
 * coordinates of each containing sequence and mapped back to top-sequence
 * frames through the affine nesting map; callers convert to seconds with
 * the top sequence's fps. Nested intervals are converted by the fps ratio
 * and the sequence clip's speed/source offset, so a nested segment's
 * position/duration in top time is exact up to the frame rounding already
 * present in clip durations (clipEndFrame). Cycle/depth overflow branches
 * are skipped silently here (evaluateScene reports them as warnings).
 */
function collectRangeHits(
  project: Project, sequenceId: string, rangeStart: number, rangeEnd: number,
): { top: Sequence; hits: RangeHit[] } {
  const top = requireSequence(project, sequenceId);
  const hits: RangeHit[] = [];
  if (!(rangeEnd > rangeStart)) return { top, hits };
  const assets = new Map(project.mediaPool.map((a) => [a.id, a]));
  const sequences = new Map(project.sequences.map((s) => [s.id, s]));

  const visit = (current: Sequence, from: number, to: number, ctx: NestContext): void => {
    const anySolo = current.tracks.some((t) => t.audioMix.solo);
    for (let ti = current.tracks.length - 1; ti >= 0; ti--) {
      const track = current.tracks[ti]!;
      for (const clip of track.clips) {
        if (clip.enabled === false) continue; // phase 6
        const end = clipEndFrame(clip);
        const overlapStart = Math.max(clip.startFrame, from);
        const overlapEnd = Math.min(end, to);
        if (!(overlapEnd > overlapStart)) continue;
      if (clip.kind === 'sequence') {
          const inner = clip.sequenceId ? sequences.get(clip.sequenceId) : undefined;
          if (!inner) continue;
          // Subdivide at container fade steps so the exported gain follows
          // the fade (midpoint value per subrange, as with keyframes).
          for (const [subStart, subEnd] of fadeSubranges(clip, overlapStart, overlapEnd)) {
            const child = enterNested(clip, track, current, inner, ctx, null,
              evaluateClipAnimated(clip, (subStart + subEnd) / 2 - clip.startFrame));
            if (!child || (!child.visualEnabled && !child.audioEnabled)) continue;
            if (clip.frozen) {
              // Frozen container: inner content sits on one frame; give the
              // walk an epsilon window so active leaves are still found
              // (audio is already disabled by enterNested).
              const at = innerFrameAt(clip, current, inner, subStart);
              visit(inner, at, at + 0.001, child);
            } else {
              visit(
                inner,
                innerFrameAt(clip, current, inner, subStart),
                innerFrameAt(clip, current, inner, subEnd),
                child,
              );
            }
          }
          continue;
        }
        if (clip.kind !== 'media') continue;
        const asset = clip.mediaId ? assets.get(clip.mediaId) : undefined;
        if (!asset) continue;
        const visual = ctx.visualEnabled && track.kind === 'video' && !track.hidden;
        const audio = ctx.audioEnabled && (track.kind === 'video' || track.kind === 'audio')
          && !track.muted && !clip.muted && !clip.frozen && assetHasAudio(asset)
          && (!anySolo || track.audioMix.solo);
        if (!visual && !audio) continue;
        hits.push({
          clip, track, seq: current, asset, overlapStart, overlapEnd,
          map: ctx.map,
          speed: ctx.speed * clip.speed,
          gainDb: ctx.gainDb,
          pan: ctx.pan,
          visual, audio,
        });
      }
    }
  };

  visit(top, rangeStart, rangeEnd, rootContext(top.id));
  return { top, hits };
}

/**
 * Audio segments overlapping [rangeStart, rangeEnd) top-sequence frames,
 * clipped to the range. `startSec`/`durationSec` use the top sequence's
 * fps; `sourceInSec` is adjusted for a clipped start (and clip speed):
 * source frame at the clipped start divided by the containing sequence's
 * fps. Offline/unsupported assets are included (see collectRangeWarnings);
 * muted tracks/clips and audio-less assets are excluded.
 */
export function collectAudioSegments(
  project: Project, sequenceId: string, rangeStart: number, rangeEnd: number,
): AudioSegment[] {
  const { top, hits } = collectRangeHits(project, sequenceId, rangeStart, rangeEnd);
  const topFps = fpsValue(top.fps);
  const segments: AudioSegment[] = [];
  for (const hit of hits) {
    if (!hit.audio) continue;
    const topStart = clamp(mapFrame(hit.map, hit.overlapStart), rangeStart, rangeEnd);
    const topEnd = clamp(mapFrame(hit.map, hit.overlapEnd), rangeStart, rangeEnd);
    if (!(topEnd > topStart)) continue;
    // Subdivide at audio gain/pan keyframe boundaries; each subsegment
    // carries the animated value at its midpoint (documented approximation
    // of a continuous ramp in the export mix).
    const boundaries = new Set<number>([hit.overlapStart, hit.overlapEnd]);
    const wholeReverse = Boolean(hit.clip.audioFx?.reverse && !hit.clip.speedCurve?.reverse);
    for (const [subStart, subEnd] of wholeReverse
      ? [] : fadeSubranges(hit.clip, hit.overlapStart, hit.overlapEnd)) {
      boundaries.add(subStart); boundaries.add(subEnd);
    }
    for (const kf of hit.clip.speedCurve?.keyframes ?? []) {
      const at = hit.clip.startFrame + kf.at * clipDurationFrames(hit.clip);
      if (at > hit.overlapStart && at < hit.overlapEnd) boundaries.add(at);
    }
    for (const prop of wholeReverse ? [] : ['audioGainDb', 'audioPan'] as const) {
      for (const kf of hit.clip.keyframes?.[prop] ?? []) {
        const at = hit.clip.startFrame + kf.frame;
        if (at > hit.overlapStart && at < hit.overlapEnd) boundaries.add(at);
      }
    }
    const sorted = [...boundaries].sort((a, b) => a - b);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const subStart = sorted[i]!, subEnd = sorted[i + 1]!;
      const subTopStart = clamp(mapFrame(hit.map, subStart), rangeStart, rangeEnd);
      const subTopEnd = clamp(mapFrame(hit.map, subEnd), rangeStart, rangeEnd);
      if (!(subTopEnd > subTopStart)) continue;
      const midLocal = (subStart + subEnd) / 2 - hit.clip.startFrame;
      const animatedAudio = evaluateClipAnimated(hit.clip, midLocal).audio;
      const reverse51 = Boolean(hit.clip.speedCurve?.reverse || hit.clip.audioFx?.reverse);
      const frameAtSub = (f: number) => hit.clip.speedCurve
        ? sourceFrameAt(hit.clip.speedCurve, f - hit.clip.startFrame,
            clipDurationFrames(hit.clip), hit.clip.sourceIn, hit.clip.sourceOut)
        : hit.clip.sourceIn + (f - hit.clip.startFrame) * hit.clip.speed;
      // areverse flips the trimmed forward interval, so a reversed
      // subsegment must trim [sourceAt(subEnd), sourceAt(subStart)].
      const sourceFrame = reverse51 && hit.clip.speedCurve
        ? frameAtSub(subEnd)
        : frameAtSub(subStart);
      const segSpeed = hit.clip.speedCurve
        ? Math.abs(hit.speed / hit.clip.speed * effectiveSpeedAt(hit.clip.speedCurve,
            midLocal / Math.max(1, clipDurationFrames(hit.clip)), hit.clip.speed, 'fixed'))
        : hit.speed;
      segments.push({
        clipId: hit.clip.id,
        assetId: hit.asset.id,
        startSec: (subTopStart - rangeStart) / topFps,
        durationSec: (subTopEnd - subTopStart) / topFps,
        sourceInSec: sourceFrame / fpsValue(hit.seq.fps),
        speed: segSpeed,
        gainDb: Math.max(-96, hit.gainDb + animatedAudio.gainDb
          + fadeGainDb(fadeFactorAt(hit.clip, midLocal))),
        pan: clamp(hit.pan + animatedAudio.pan, -1, 1),
        trackId: hit.track.id,
        trackAudio: hit.track.audioMix,
        ...(hit.clip.audioFx ? { audioFx: hit.clip.audioFx } : {}),
        reverse: reverse51,
      });
    }
  }
  segments.sort((a, b) => a.startSec - b.startSec || a.clipId.localeCompare(b.clipId));
  return segments;
}

/**
 * Unique Arabic warnings for offline/unsupported assets that actually
 * contribute (visually or audibly) inside [rangeStart, rangeEnd).
 */
export function collectRangeWarnings(
  project: Project, sequenceId: string, rangeStart: number, rangeEnd: number,
): string[] {
  const { hits } = collectRangeHits(project, sequenceId, rangeStart, rangeEnd);
  const warnings: string[] = [];
  const seenAssets = new Set<string>();
  for (const hit of hits) {
    if (seenAssets.has(hit.asset.id)) continue;
    const w = assetWarning(hit.asset);
    if (w) { seenAssets.add(hit.asset.id); warnings.push(w); }
  }
  return warnings;
}

// ------------------------------------------------------------ pixel math

export type RgbPixel = [number, number, number];

/**
 * Apply a color adjustment to one 0..255 RGB pixel: brightness adds
 * `brightness * 255`, contrast scales around 127.5, saturation scales
 * around Rec.709 luma (0.2126, 0.7152, 0.0722), then the result is mixed
 * with the original by `opacity` and clamped to 0..255. Values are not
 * rounded; callers round when writing bytes.
 */
export function applyColorAdjustPixel(pixel: RgbPixel, adjustment: ColorAdjust, opacity: number): RgbPixel {
  const [r, g, b] = pixel;
  const bright = adjustment.brightness * 255;
  const contrasted = [r, g, b].map((c) => (c + bright - 127.5) * adjustment.contrast + 127.5);
  const luma = 0.2126 * contrasted[0]! + 0.7152 * contrasted[1]! + 0.0722 * contrasted[2]!;
  const t = clamp(opacity, 0, 1);
  const out = contrasted.map((c, i) => {
    const saturated = luma + (c - luma) * adjustment.saturation;
    return clamp(pixel[i]! + (saturated - pixel[i]!) * t, 0, 255);
  });
  return [out[0]!, out[1]!, out[2]!];
}

/**
 * Blend `src` over `dst` (0..255 RGB) with the given mode per channel
 * (multiply/screen/overlay on normalized values, overlay keyed on dst),
 * then mix with `dst` by `opacity` and clamp to 0..255. Not rounded.
 */
export function blendPixel(dst: RgbPixel, src: RgbPixel, mode: BlendMode, opacity: number): RgbPixel {
  const out = blendPixel51(
    { r: dst[0], g: dst[1], b: dst[2] }, { r: src[0], g: src[1], b: src[2] }, mode, opacity);
  return [out.r, out.g, out.b];
}
