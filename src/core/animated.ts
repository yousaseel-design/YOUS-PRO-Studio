/**
 * Phase-5 animated property evaluation: keyframes, camera, tracking links
 * and stabilization, shared by preview and export through scene.ts.
 * Pure; never mutates the clip/sequence.
 */
import {
  clipDurationFrames, clone, defaultClipMask,
  type AudioProps, type BackgroundStyle, type Clip, type ClipMask, type ColorGrade,
  type Sequence, type ShapeStyle, type StabilizationAnalysis, type TextStyle,
  type TrackingAnalysis, type TrackingPointData, type Transform,
} from './model.js';
import { evaluatePositionTrack, evaluateTrack } from './keyframes.js';
import { normalizeClipEffects, type ClipEffects } from './fx51.js';

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function rgbToHex(rgb: readonly number[]): string {
  const part = (v: number) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${part(rgb[0] ?? 0)}${part(rgb[1] ?? 0)}${part(rgb[2] ?? 0)}`;
}

export interface AnimatedClipProps {
  transform: Transform;
  opacity: number;
  grade: ColorGrade;
  audio: AudioProps;
  /** Phase 6: evaluated mask (static + mask* keyframes), if the clip has
   *  a mask or any mask keyframe track. */
  mask?: ClipMask;
  /** Phase 6: fade factor 0..1 at this local frame (1 = no fade effect). */
  fadeFactor: number;
  textStyle?: TextStyle;
  shape?: ShapeStyle;
  background?: BackgroundStyle;
  effects?: ClipEffects;
  depth: number;
}

const smooth01 = (t: number): number => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

/**
 * Phase-6 fade factor at a clip-local frame: smoothstep ramp up over the
 * first `fadeInFrames` frames (0 at frame 0, 1 at fadeInFrames) and down
 * over the last `fadeOutFrames` frames (1 at duration-fadeOutFrames, 0 at
 * the last frame). Overlapping fades take the smaller factor. The same
 * factor multiplies visual opacity and audio gain (via fadeGainDb), in
 * preview and export alike.
 */
export function fadeFactorAt(
  clip: Pick<Clip, 'fadeInFrames' | 'fadeOutFrames' | 'sourceIn' | 'sourceOut' | 'speed' | 'frozen'>,
  localFrame: number,
): number {
  const duration = clipDurationFrames(clip);
  let factor = 1;
  const fadeIn = clip.fadeInFrames ?? 0;
  if (fadeIn > 0) factor = Math.min(factor, smooth01(localFrame / fadeIn));
  const fadeOut = clip.fadeOutFrames ?? 0;
  if (fadeOut > 0) {
    factor = Math.min(factor, smooth01((duration - 1 - localFrame) / fadeOut));
  }
  return clamp(factor, 0, 1);
}

/** Fade factor as a gain offset in dB, floored at -96 dB (IPC/export floor). */
export function fadeGainDb(factor: number): number {
  if (!(factor > 0)) return -96;
  return Math.max(-96, 20 * Math.log10(Math.min(1, factor)));
}

/** Evaluate a clip's keyframed properties at a clip-local frame. */
export function evaluateClipAnimated(clip: Clip, localFrame: number): AnimatedClipProps {
  const kf = clip.keyframes ?? {};
  const scalar = (
    prop: keyof typeof kf, fallback: number, angular = false,
  ): number => {
    const track = kf[prop];
    return track && track.length > 0
      ? evaluateTrack(track, localFrame, fallback, { angular })
      : fallback;
  };
  const position = kf.position && kf.position.length > 0
    ? evaluatePositionTrack(kf.position, localFrame, [clip.transform.x, clip.transform.y])
    : [clip.transform.x, clip.transform.y] as [number, number];
  const grade = clone(clip.grade);
  grade.exposure = scalar('exposure', grade.exposure);
  grade.brightness = scalar('brightness', grade.brightness);
  grade.contrast = scalar('contrast', grade.contrast);
  grade.saturation = scalar('saturation', grade.saturation);
  const out: AnimatedClipProps = {
    transform: {
      x: position[0], y: position[1],
      scale: scalar('scale', clip.transform.scale),
      scaleX: scalar('scaleX', clip.transform.scaleX ?? 1),
      scaleY: scalar('scaleY', clip.transform.scaleY ?? 1),
      rotation: scalar('rotation', clip.transform.rotation, true),
      anchorX: scalar('anchorX', clip.transform.anchorX ?? 0),
      anchorY: scalar('anchorY', clip.transform.anchorY ?? 0),
    },
    opacity: clamp(scalar('opacity', clip.opacity), 0, 1),
    grade,
    audio: {
      gainDb: scalar('audioGainDb', clip.audio.gainDb),
      pan: clamp(scalar('audioPan', clip.audio.pan), -1, 1),
    },
    fadeFactor: fadeFactorAt(clip, localFrame),
    depth: clamp(scalar('depth', clip.depth ?? 0), 0, 1),
  };
  if (clip.effects || ['fxBlur','fxSharpen','fxGlow','fxGrain','fxChromatic','fxPixelate'].some((k) => (kf[k as keyof typeof kf]?.length ?? 0) > 0)) {
    const fx = normalizeClipEffects(clip.effects ?? null);
    if (kf.fxBlur?.length) { fx.blur.enabled = true; fx.blur.radiusPx = clamp(scalar('fxBlur', fx.blur.radiusPx), 0, 64); }
    if (kf.fxSharpen?.length) { fx.sharpen.enabled = true; fx.sharpen.amount = clamp(scalar('fxSharpen', fx.sharpen.amount), 0, 2); }
    if (kf.fxGlow?.length) { fx.glow.enabled = true; fx.glow.intensity = clamp(scalar('fxGlow', fx.glow.intensity), 0, 1); }
    if (kf.fxGrain?.length) { fx.grain.enabled = true; fx.grain.amount = clamp(scalar('fxGrain', fx.grain.amount), 0, 1); }
    if (kf.fxChromatic?.length) { fx.chromatic.enabled = true; fx.chromatic.shiftPx = clamp(scalar('fxChromatic', fx.chromatic.shiftPx), 0, 32); }
    if (kf.fxPixelate?.length) { fx.pixelate.enabled = true; fx.pixelate.blockSizePx = clamp(scalar('fxPixelate', fx.pixelate.blockSizePx), 1, 128); }
    out.effects = fx;
  }
  const hasMaskKeyframes = (['maskX', 'maskY', 'maskW', 'maskH', 'maskFeather'] as const)
    .some((prop) => (kf[prop]?.length ?? 0) > 0);
  if (clip.mask || hasMaskKeyframes) {
    const base = clip.mask ?? defaultClipMask();
    out.mask = {
      type: base.type,
      x: clamp(scalar('maskX', base.x), -1, 2),
      y: clamp(scalar('maskY', base.y), -1, 2),
      w: clamp(scalar('maskW', base.w), 0.01, 2),
      h: clamp(scalar('maskH', base.h), 0.01, 2),
      feather: clamp(scalar('maskFeather', base.feather), 0, 0.5),
      invert: base.invert,
    };
  }
  if (clip.textStyle) {
    out.textStyle = { ...clip.textStyle };
    out.textStyle.fontSize = scalar('fontSize', clip.textStyle.fontSize);
    if (kf.fillColor && kf.fillColor.length > 0) {
      out.textStyle.color = rgbToHex(
        evaluateTrack(kf.fillColor, localFrame, hexToRgb(clip.textStyle.color)));
    }
  }
  if (clip.shape) {
    out.shape = { ...clip.shape };
    out.shape.width = scalar('shapeWidth', clip.shape.width);
    out.shape.height = scalar('shapeHeight', clip.shape.height);
  }
  if (clip.background) {
    out.background = { ...clip.background };
    if (kf.fillColor && kf.fillColor.length > 0) {
      out.background.color1 = rgbToHex(
        evaluateTrack(kf.fillColor, localFrame, hexToRgb(clip.background.color1)));
    }
  }
  return out;
}

/** Static (un-keyframed) value of an animatable property, for the UI. */
export function staticPropValue(clip: Clip, prop: string): number | number[] {
  switch (prop) {
    case 'position': return [clip.transform.x, clip.transform.y];
    case 'scale': return clip.transform.scale;
    case 'scaleX': return clip.transform.scaleX ?? 1;
    case 'scaleY': return clip.transform.scaleY ?? 1;
    case 'rotation': return clip.transform.rotation;
    case 'opacity': return clip.opacity;
    case 'anchorX': return clip.transform.anchorX ?? 0;
    case 'anchorY': return clip.transform.anchorY ?? 0;
    case 'fontSize': return clip.textStyle?.fontSize ?? 72;
    case 'shapeWidth': return clip.shape?.width ?? 200;
    case 'shapeHeight': return clip.shape?.height ?? 200;
    case 'fillColor':
      return hexToRgb(clip.textStyle?.color ?? clip.background?.color1 ?? '#ffffff');
    case 'exposure': return clip.grade.exposure;
    case 'brightness': return clip.grade.brightness;
    case 'contrast': return clip.grade.contrast;
    case 'saturation': return clip.grade.saturation;
    case 'audioGainDb': return clip.audio.gainDb;
    case 'audioPan': return clip.audio.pan;
    case 'maskX': return clip.mask?.x ?? defaultClipMask().x;
    case 'maskY': return clip.mask?.y ?? defaultClipMask().y;
    case 'maskW': return clip.mask?.w ?? defaultClipMask().w;
    case 'maskH': return clip.mask?.h ?? defaultClipMask().h;
    case 'maskFeather': return clip.mask?.feather ?? defaultClipMask().feather;
    case 'fxBlur': return clip.effects?.blur.radiusPx ?? 8;
    case 'fxSharpen': return clip.effects?.sharpen.amount ?? 0.6;
    case 'fxGlow': return clip.effects?.glow.intensity ?? 0.7;
    case 'fxGrain': return clip.effects?.grain.amount ?? 0.12;
    case 'fxChromatic': return clip.effects?.chromatic.shiftPx ?? 3;
    case 'fxPixelate': return clip.effects?.pixelate.blockSizePx ?? 8;
    case 'depth': return clip.depth ?? 0;
    default: return 0;
  }
}

/** Sequence camera transform at a sequence frame. */
export function cameraAt(seq: Sequence, frame: number): Transform {
  const cam = seq.camera;
  const position = cam.keyframes.position && cam.keyframes.position.length > 0
    ? evaluatePositionTrack(cam.keyframes.position, frame, [cam.x, cam.y])
    : [cam.x, cam.y] as [number, number];
  return {
    x: position[0], y: position[1],
    scale: cam.keyframes.scale && cam.keyframes.scale.length > 0
      ? evaluateTrack(cam.keyframes.scale, frame, cam.scale) : cam.scale,
    rotation: cam.keyframes.rotation && cam.keyframes.rotation.length > 0
      ? evaluateTrack(cam.keyframes.rotation, frame, cam.rotation, { angular: true })
      : cam.rotation,
    anchorX: 0, anchorY: 0,
  };
}

function bracket<T extends { frame: number }>(
  points: readonly T[], frame: number,
): { a: T; b: T; t: number } | null {
  if (points.length === 0) return null;
  if (frame <= points[0]!.frame) return { a: points[0]!, b: points[0]!, t: 0 };
  const last = points[points.length - 1]!;
  if (frame >= last.frame) return { a: last, b: last, t: 0 };
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.frame <= frame) lo = mid; else hi = mid;
  }
  const a = points[lo]!, b = points[hi]!;
  return { a, b, t: (frame - a.frame) / (b.frame - a.frame) };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Interpolated tracking point at a sequence frame (centers, sequence px). */
export function trackingPointAt(
  analysis: TrackingAnalysis, frame: number,
): TrackingPointData | null {
  const hit = bracket(analysis.points, frame);
  if (!hit) return null;
  const { a, b, t } = hit;
  return {
    frame,
    x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t),
    scale: lerp(a.scale, b.scale, t),
    rotation: lerp(a.rotation, b.rotation, t),
    confidence: lerp(a.confidence, b.confidence, t),
    lost: a.lost || b.lost,
  };
}

/** Interpolated stabilization correction at a sequence frame. */
export function stabilizationAt(
  analysis: StabilizationAnalysis, frame: number,
): { dx: number; dy: number; confidence: number; sceneCut: boolean } | null {
  const hit = bracket(analysis.points, frame);
  if (!hit) return null;
  const { a, b, t } = hit;
  return {
    dx: lerp(a.dx, b.dx, t), dy: lerp(a.dy, b.dy, t),
    confidence: lerp(a.confidence, b.confidence, t),
    sceneCut: a.sceneCut || b.sceneCut,
  };
}
