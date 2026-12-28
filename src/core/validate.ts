import {
  ANIMATABLE_PROPS, SCHEMA_VERSION, clipEndFrame, defaultCamera, defaultColorAdjust,
  defaultDucking, defaultMasterAudio, defaultSequenceCaptions, defaultTrackAudio,
  gradeFromAdjustment,
  type AnimatableProp, type BackgroundStyle, type CameraSettings, type CaptionStyle, type ClipMask,
  type Clip, type ClipAnimation, type ClipKeyframes, type ColorAdjust, type ColorGrade,
  type CompressorSettings, type DuckingSettings, type EqBand, type LutData, type MasterAudio,
  type MediaAsset, type Project, type Sequence, type SequenceCaptions, type SessionState,
  type ShapeStyle, type StabilizationAnalysis, type StabilizationSettings, type TextStyle,
  type Track, type TrackAudio, type TrackingAnalysis, type TrackingLink, type TransitionIn,
} from './model.js';
import { registerProjectValidator } from './projectValidator.js';
import { shapeById } from './shapesCatalog.js';
import { validateTrack as validateKeyframeTrack, type KeyframeTrack } from './keyframes.js';
import { validateCues, CAPTION_LIMITS } from './captions.js';
import { validateMotionStyle, validateVfxStyle, validateBackgroundStyle51 } from './content51.js';
import { normalizeClipEffects, validateClipEffects, normalizeSkewQuad, validateSkewQuad, normalizeTextFilters, validateTextFilters, normalizeLayerStyle59, validateLayerStyle59 } from './fx51.js';
import { validateFreeMask } from './mask.js';
import { validateSpeedCurve, normalizeAudioFx } from './timeAudio51.js';
import { validateUserTemplates51, validateUserFontRecord51 } from './tools51.js';
import {
  TRANSITIONS_52, validateBackground52, validateParticle52,
  validateTransitionParams52, type CinematicPreset52, type Transition52Id,
} from './content52.js';
import { validateBlurBrushMask52, validateVectorShape52 } from './gaps52.js';

export class ValidationError extends Error {
  readonly code = 'VALIDATION';
  constructor(message: string, readonly path: string) {
    super(`${path}: ${message}`);
    this.name = 'ValidationError';
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH_RE = /^[0-9a-f]{64}$/i;
const MAX_SEQUENCES = 256, MAX_TRACKS = 512, MAX_CLIPS = 20000, MAX_ASSETS = 20000, MAX_MARKERS = 10000;

function fail(path: string, msg: string): never { throw new ValidationError(msg, path); }
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function obj(v: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isObj(v)) fail(path, 'expected object');
  for (const k of Object.keys(v)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') fail(`${path}.${k}`, 'forbidden key');
    if (!allowed.includes(k)) fail(`${path}.${k}`, 'unknown key');
  }
  return v;
}
function arr(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v)) fail(path, 'expected array');
  if (v.length > max) fail(path, `too many items (>${max})`);
  return v;
}
function str(v: unknown, path: string, max = 512, allowEmpty = false): string {
  if (typeof v !== 'string') fail(path, 'expected string');
  if (!allowEmpty && v.length === 0) fail(path, 'must not be empty');
  if (v.length > max) fail(path, `string too long (>${max})`);
  if (v.includes('\0')) fail(path, 'NUL byte not allowed');
  return v;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'expected boolean');
  return v;
}
function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail(path, 'expected finite number');
  if (v < min || v > max) fail(path, `out of range ${min}..${max}`);
  return v;
}
function int(v: unknown, path: string, min: number, max: number): number {
  const n = num(v, path, min, max);
  if (!Number.isInteger(n)) fail(path, 'expected integer');
  return n;
}
function uuid(v: unknown, path: string): string {
  const s = str(v, path, 36);
  if (!UUID_RE.test(s)) fail(path, 'expected UUID');
  return s;
}
function oneOf<T extends string>(v: unknown, path: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) fail(path, `expected one of ${values.join('|')}`);
  return v as T;
}
function opt<T>(v: unknown, fn: () => T): T | undefined { return v === undefined ? undefined : fn(); }

function validateRational(v: unknown, path: string): { num: number; den: number } {
  const o = obj(v, path, ['num', 'den']);
  const n = int(o.num, `${path}.num`, 1, 1_000_000);
  const d = int(o.den, `${path}.den`, 1, 1_000_000);
  const value = n / d;
  if (value < 1 || value > 240) fail(path, 'fps out of range 1..240');
  return { num: n, den: d };
}

function validateProbe(v: unknown, path: string): MediaAsset['probe'] {
  const o = obj(v, path, ['container', 'videoCodec', 'audioCodec', 'width', 'height', 'fps', 'durationSec', 'channels', 'sampleRate', 'rotation']);
  const probe: MediaAsset['probe'] = {};
  if (o.container !== undefined) probe.container = str(o.container, `${path}.container`, 128);
  if (o.videoCodec !== undefined) probe.videoCodec = str(o.videoCodec, `${path}.videoCodec`, 128);
  if (o.audioCodec !== undefined) probe.audioCodec = str(o.audioCodec, `${path}.audioCodec`, 128);
  if (o.width !== undefined) probe.width = int(o.width, `${path}.width`, 1, 65536);
  if (o.height !== undefined) probe.height = int(o.height, `${path}.height`, 1, 65536);
  if (o.fps !== undefined) probe.fps = validateRational(o.fps, `${path}.fps`);
  if (o.durationSec !== undefined) probe.durationSec = num(o.durationSec, `${path}.durationSec`, 0, 86400 * 7);
  if (o.channels !== undefined) probe.channels = int(o.channels, `${path}.channels`, 1, 64);
  if (o.sampleRate !== undefined) probe.sampleRate = int(o.sampleRate, `${path}.sampleRate`, 1000, 768000);
  if (o.rotation !== undefined) probe.rotation = num(o.rotation, `${path}.rotation`, -360, 360);
  return probe;
}

function validateAsset(v: unknown, path: string): MediaAsset {
  const o = obj(v, path, ['id', 'name', 'kind', 'state', 'size', 'mtimeMs', 'contentHash', 'probe', 'absPath', 'relPath']);
  const hash = str(o.contentHash, `${path}.contentHash`, 64, true);
  if (hash !== '' && !HASH_RE.test(hash)) fail(`${path}.contentHash`, 'expected SHA-256 hex or empty');
  const asset: MediaAsset = {
    id: uuid(o.id, `${path}.id`),
    name: str(o.name, `${path}.name`, 512),
    kind: oneOf(o.kind, `${path}.kind`, ['video', 'audio', 'image'] as const),
    state: oneOf(o.state, `${path}.state`, ['online', 'offline', 'unsupported'] as const),
    size: int(o.size, `${path}.size`, 0, Number.MAX_SAFE_INTEGER),
    mtimeMs: num(o.mtimeMs, `${path}.mtimeMs`, 0, 253402300799999),
    contentHash: hash.toLowerCase(),
    probe: validateProbe(o.probe, `${path}.probe`),
  };
  if (o.absPath !== undefined) asset.absPath = str(o.absPath, `${path}.absPath`, 8192);
  if (o.relPath !== undefined) asset.relPath = str(o.relPath, `${path}.relPath`, 8192);
  return asset;
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;
function color(v: unknown, path: string): string {
  const s = str(v, path, 7);
  if (!COLOR_RE.test(s)) fail(path, 'expected #rrggbb color');
  return s.toLowerCase();
}
function validateFontFamily(v: unknown, path: string): string {
  const f = str(v, path, 128);
  if (/[<>"'\\;{}()]/.test(f)) fail(path, 'unsafe font family name');
  return f;
}
function validateTextStyle(v: unknown, path: string): TextStyle {
  const o = obj(v, path, ['fontFamily', 'fontSize', 'fontWeight', 'color', 'direction', 'align',
    'lineHeight', 'boxWidth', 'boxHeight', 'strokeColor', 'strokeWidth', 'shadowColor',
    'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'backgroundColor', 'backgroundOpacity',
    'padding', 'cornerRadius', 'filters']);
  const weight = int(o.fontWeight, `${path}.fontWeight`, 400, 700);
  if (weight !== 400 && weight !== 700) fail(`${path}.fontWeight`, 'expected 400 or 700');
  return {
    fontFamily: validateFontFamily(o.fontFamily, `${path}.fontFamily`),
    fontSize: num(o.fontSize, `${path}.fontSize`, 8, 800),
    fontWeight: weight as 400 | 700,
    color: color(o.color, `${path}.color`),
    direction: oneOf(o.direction, `${path}.direction`, ['rtl', 'ltr'] as const),
    align: oneOf(o.align, `${path}.align`, ['start', 'center', 'end'] as const),
    lineHeight: num(o.lineHeight, `${path}.lineHeight`, 0.8, 3),
    boxWidth: num(o.boxWidth, `${path}.boxWidth`, 40, 16384),
    boxHeight: num(o.boxHeight, `${path}.boxHeight`, 20, 16384),
    strokeColor: color(o.strokeColor, `${path}.strokeColor`),
    strokeWidth: num(o.strokeWidth, `${path}.strokeWidth`, 0, 60),
    shadowColor: color(o.shadowColor, `${path}.shadowColor`),
    shadowBlur: num(o.shadowBlur, `${path}.shadowBlur`, 0, 200),
    shadowOffsetX: num(o.shadowOffsetX, `${path}.shadowOffsetX`, -200, 200),
    shadowOffsetY: num(o.shadowOffsetY, `${path}.shadowOffsetY`, -200, 200),
    backgroundColor: color(o.backgroundColor, `${path}.backgroundColor`),
    backgroundOpacity: num(o.backgroundOpacity, `${path}.backgroundOpacity`, 0, 1),
    padding: num(o.padding, `${path}.padding`, 0, 400),
    cornerRadius: num(o.cornerRadius, `${path}.cornerRadius`, 0, 400),
    ...(o.filters !== undefined ? { filters: validateTextFilters51(o.filters, `${path}.filters`) } : {}),
  };
}
function validateTextFilters51(v: unknown, path: string): NonNullable<TextStyle['filters']> {
  const errs = validateTextFilters(v);
  if (errs.length) fail(path, errs[0]!);
  return normalizeTextFilters(v as never);
}
function validateShapeStyle(v: unknown, path: string): ShapeStyle {
  const o = obj(v, path, ['catalogId', 'width', 'height', 'flipX', 'flipY']);
  const catalogId = str(o.catalogId, `${path}.catalogId`, 128);
  if (!shapeById(catalogId)) fail(`${path}.catalogId`, 'unknown shape catalog id');
  return {
    catalogId,
    width: num(o.width, `${path}.width`, 8, 16384),
    height: num(o.height, `${path}.height`, 8, 16384),
    flipX: bool(o.flipX, `${path}.flipX`),
    flipY: bool(o.flipY, `${path}.flipY`),
  };
}
function validateBackgroundStyle(v: unknown, path: string): BackgroundStyle {
  const o = obj(v, path, ['type', 'color1', 'color2', 'angle', 'procedural', 'background52']);
  let background52: BackgroundStyle['background52'];
  if (o.background52 !== undefined) {
    const b = obj(o.background52, `${path}.background52`,
      ['kind', 'colors', 'scale', 'opacity', 'seed', 'animate']);
    try { background52 = validateBackground52(b); }
    catch (e) { fail(`${path}.background52`, e instanceof Error ? e.message : 'invalid'); }
  }
  return {
    type: oneOf(o.type, `${path}.type`, ['solid', 'gradient'] as const),
    color1: color(o.color1, `${path}.color1`),
    color2: color(o.color2, `${path}.color2`),
    angle: num(o.angle, `${path}.angle`, -360, 360),
    ...(o.procedural !== undefined ? { procedural: validateBackgroundStyle51(o.procedural) } : {}),
    ...(background52 ? { background52 } : {}),
  };
}

const TRANSITION52_IDS = TRANSITIONS_52.map((t) => t.id) as Transition52Id[];
function validateTransition52(v: unknown, path: string): NonNullable<Clip['transition52']> {
  const o = obj(v, path, ['id', 'durationFrames', 'params']);
  const id = oneOf(o.id, `${path}.id`, TRANSITION52_IDS);
  const po = obj(o.params, `${path}.params`,
    ['softness', 'intensity', 'direction', 'seed', 'color']);
  let params: NonNullable<Clip['transition52']>['params'];
  try {
    params = validateTransitionParams52(id, {
      softness: num(po.softness, `${path}.params.softness`, 0, 1),
      intensity: num(po.intensity, `${path}.params.intensity`, 0, 1),
      direction: oneOf(po.direction, `${path}.params.direction`,
        ['left', 'right', 'up', 'down'] as const),
      seed: int(po.seed, `${path}.params.seed`, 0, 999999),
      color: color(po.color, `${path}.params.color`),
    });
  } catch (e) {
    if (e instanceof ValidationError) throw e;
    fail(`${path}.params`, e instanceof Error ? e.message : 'invalid');
  }
  return {
    id,
    durationFrames: int(o.durationFrames, `${path}.durationFrames`, 1, 100000),
    params: params!,
  };
}

function validateCinematic52(v: unknown, path: string): CinematicPreset52 {
  const o = obj(v, path, ['id', 'nameAr', 'category', 'description', 'keywords',
    'grade', 'effects', 'letterbox', 'fadeInFrames', 'fadeOutFrames', 'fadeColor', 'swatches']);
  const lb = obj(o.letterbox, `${path}.letterbox`, ['enabled', 'aspect', 'color', 'opacity']);
  const fxErrs = validateClipEffects(o.effects);
  if (fxErrs.length) fail(`${path}.effects`, fxErrs[0]!);
  const keywords = arr(o.keywords, `${path}.keywords`, 32)
    .map((k, i) => str(k, `${path}.keywords[${i}]`, 128, true));
  const swatches = arr(o.swatches, `${path}.swatches`, 8)
    .map((k, i) => color(k, `${path}.swatches[${i}]`));
  return {
    id: str(o.id, `${path}.id`, 128),
    nameAr: str(o.nameAr, `${path}.nameAr`, 256),
    category: str(o.category, `${path}.category`, 128, true),
    description: str(o.description, `${path}.description`, 1024, true),
    keywords, swatches,
    grade: validateGrade(o.grade, `${path}.grade`),
    effects: normalizeClipEffects(o.effects as never),
    letterbox: {
      enabled: bool(lb.enabled, `${path}.letterbox.enabled`),
      aspect: num(lb.aspect, `${path}.letterbox.aspect`, 0.25, 8),
      color: color(lb.color, `${path}.letterbox.color`),
      opacity: num(lb.opacity, `${path}.letterbox.opacity`, 0, 1),
    },
    fadeInFrames: int(o.fadeInFrames, `${path}.fadeInFrames`, 0, 100000),
    fadeOutFrames: int(o.fadeOutFrames, `${path}.fadeOutFrames`, 0, 100000),
    fadeColor: color(o.fadeColor, `${path}.fadeColor`),
  };
}
function validateAnimationSide(v: unknown, path: string): ClipAnimation['in'] {
  const o = obj(v, path, ['preset', 'durationFrames', 'easing']);
  return {
    preset: oneOf(o.preset, `${path}.preset`,
      ['none', 'fade', 'slide', 'rise', 'scale', 'words', 'lines', 'drop', 'bounce', 'pop', 'spin', 'blur-in', 'typewriter', 'wave', 'swing', 'zoom-out', 'slide-left', 'slide-right', 'flip', 'elastic', 'shake', 'glow', 'tracking'] as const),
    durationFrames: int(o.durationFrames, `${path}.durationFrames`, 1, 100000),
    easing: oneOf(o.easing, `${path}.easing`,
      ['linear', 'ease-in', 'ease-out', 'ease-in-out'] as const),
  };
}
function validateAnimation(v: unknown, path: string): ClipAnimation {
  const o = obj(v, path, ['in', 'out']);
  return { in: validateAnimationSide(o.in, `${path}.in`), out: validateAnimationSide(o.out, `${path}.out`) };
}
function validateTransition(v: unknown, path: string): TransitionIn {
  const o = obj(v, path, ['type', 'durationFrames', 'direction']);
  return {
    type: oneOf(o.type, `${path}.type`,
      ['cross-dissolve', 'fade-black', 'fade-white', 'wipe', 'slide', 'zoom', 'iris-circle', 'iris-diamond', 'barn-door', 'cover', 'uncover', 'whip-pan', 'spin-zoom', 'blur-dissolve', 'glitch-cut', 'flash', 'page-turn', 'cube-rotate', 'diagonal-wipe', 'blinds', 'mosaic-dissolve', 'zoom-blur', 'dip-color', 'split-reveal'] as const),
    durationFrames: int(o.durationFrames, `${path}.durationFrames`, 1, 100000),
    direction: oneOf(o.direction, `${path}.direction`, ['left', 'right', 'up', 'down'] as const),
  };
}


// ------------------------------------------------------------ phase 4
function validateTriplet(v: unknown, path: string, min: number, max: number): { r: number; g: number; b: number } {
  const o = obj(v, path, ['r', 'g', 'b']);
  return { r: num(o.r, `${path}.r`, min, max), g: num(o.g, `${path}.g`, min, max), b: num(o.b, `${path}.b`, min, max) };
}
function validateCurve(v: unknown, path: string): { x: number; y: number }[] {
  const pts = arr(v, path, 32).map((pt, i) => {
    const o = obj(pt, `${path}[${i}]`, ['x', 'y']);
    return { x: num(o.x, `${path}[${i}].x`, 0, 1), y: num(o.y, `${path}[${i}].y`, 0, 1) };
  });
  if (pts.length < 2) fail(path, 'curve needs at least 2 points');
  for (let i = 1; i < pts.length; i++) {
    if (pts[i]!.x <= pts[i - 1]!.x) fail(path, 'curve x must strictly increase');
  }
  return pts;
}
const MAX_LUT_DATA = 64 * 64 * 64 * 3;
function validateLut(v: unknown, path: string): LutData {
  const o = obj(v, path, ['name', 'dimension', 'size', 'data', 'intensity']);
  const dimension = int(o.dimension, `${path}.dimension`, 1, 3);
  if (dimension !== 1 && dimension !== 3) fail(`${path}.dimension`, 'expected 1 or 3');
  const size = int(o.size, `${path}.size`, 2, dimension === 3 ? 64 : 256);
  const expected = dimension === 3 ? size * size * size * 3 : size * 3;
  if (expected > MAX_LUT_DATA) fail(path, 'LUT too large');
  const data = arr(o.data, `${path}.data`, MAX_LUT_DATA).map((x, i) => num(x, `${path}.data[${i}]`, -1, 2));
  if (data.length !== expected) fail(`${path}.data`, `expected ${expected} values, got ${data.length}`);
  return {
    name: str(o.name, `${path}.name`, 256), dimension: dimension as 1 | 3, size, data,
    intensity: num(o.intensity, `${path}.intensity`, 0, 1),
  };
}
export function validateGrade(v: unknown, path: string): ColorGrade {
  const o = obj(v, path, ['enabled', 'exposure', 'brightness', 'contrast', 'saturation',
    'vibrance', 'temperature', 'tint', 'hue', 'lift', 'gamma', 'gain', 'curves',
    'vignette', 'lut', 'lutPreset', 'lutIntensity', 'chroma']);
  const curves = obj(o.curves, `${path}.curves`, ['master', 'red', 'green', 'blue']);
  const vig = obj(o.vignette, `${path}.vignette`, ['amount', 'midpoint', 'feather']);
  const chr = obj(o.chroma, `${path}.chroma`, ['enabled', 'keyColor', 'similarity', 'smoothness', 'spill']);
  const grade: ColorGrade = {
    enabled: bool(o.enabled, `${path}.enabled`),
    exposure: num(o.exposure, `${path}.exposure`, -4, 4),
    brightness: num(o.brightness, `${path}.brightness`, -1, 1),
    contrast: num(o.contrast, `${path}.contrast`, 0, 2),
    saturation: num(o.saturation, `${path}.saturation`, 0, 3),
    vibrance: num(o.vibrance, `${path}.vibrance`, -1, 1),
    temperature: num(o.temperature, `${path}.temperature`, -1, 1),
    tint: num(o.tint, `${path}.tint`, -1, 1),
    hue: num(o.hue, `${path}.hue`, -180, 180),
    lift: validateTriplet(o.lift, `${path}.lift`, -0.5, 0.5),
    gamma: validateTriplet(o.gamma, `${path}.gamma`, 0.2, 3),
    gain: validateTriplet(o.gain, `${path}.gain`, 0, 3),
    curves: {
      master: validateCurve(curves.master, `${path}.curves.master`),
      red: validateCurve(curves.red, `${path}.curves.red`),
      green: validateCurve(curves.green, `${path}.curves.green`),
      blue: validateCurve(curves.blue, `${path}.curves.blue`),
    },
    vignette: {
      amount: num(vig.amount, `${path}.vignette.amount`, -1, 1),
      midpoint: num(vig.midpoint, `${path}.vignette.midpoint`, 0, 1),
      feather: num(vig.feather, `${path}.vignette.feather`, 0.01, 1),
    },
    chroma: {
      enabled: bool(chr.enabled, `${path}.chroma.enabled`),
      keyColor: color(chr.keyColor, `${path}.chroma.keyColor`),
      similarity: num(chr.similarity, `${path}.chroma.similarity`, 0, 1),
      smoothness: num(chr.smoothness, `${path}.chroma.smoothness`, 0, 1),
      spill: num(chr.spill, `${path}.chroma.spill`, 0, 1),
    },
  };
  if (o.lut !== undefined) grade.lut = validateLut(o.lut, `${path}.lut`);
  if (o.lutPreset !== undefined) grade.lutPreset = str(o.lutPreset, `${path}.lutPreset`, 64);
  if (o.lutIntensity !== undefined) grade.lutIntensity = num(o.lutIntensity, `${path}.lutIntensity`, 0, 1);
  return grade;
}
function validateEq(v: unknown, path: string): EqBand[] {
  return arr(v, path, 8).map((b, i) => {
    const o = obj(b, `${path}[${i}]`, ['type', 'freq', 'gainDb', 'q']);
    return {
      type: oneOf(o.type, `${path}[${i}].type`, ['lowshelf', 'peaking', 'highshelf'] as const),
      freq: num(o.freq, `${path}[${i}].freq`, 20, 20000),
      gainDb: num(o.gainDb, `${path}[${i}].gainDb`, -24, 24),
      q: num(o.q, `${path}[${i}].q`, 0.1, 18),
    };
  });
}
function validateCompressor(v: unknown, path: string): CompressorSettings {
  const o = obj(v, path, ['enabled', 'thresholdDb', 'ratio', 'attackMs', 'releaseMs', 'makeupDb']);
  return {
    enabled: bool(o.enabled, `${path}.enabled`),
    thresholdDb: num(o.thresholdDb, `${path}.thresholdDb`, -60, 0),
    ratio: num(o.ratio, `${path}.ratio`, 1, 20),
    attackMs: num(o.attackMs, `${path}.attackMs`, 0.1, 1000),
    releaseMs: num(o.releaseMs, `${path}.releaseMs`, 10, 5000),
    makeupDb: num(o.makeupDb, `${path}.makeupDb`, 0, 24),
  };
}
export function validateTrackAudio(v: unknown, path: string): TrackAudio {
  const o = obj(v, path, ['gainDb', 'pan', 'solo', 'role', 'eq', 'compressor']);
  return {
    gainDb: num(o.gainDb, `${path}.gainDb`, -60, 12),
    pan: num(o.pan, `${path}.pan`, -1, 1),
    solo: bool(o.solo, `${path}.solo`),
    role: oneOf(o.role, `${path}.role`, ['none', 'voice', 'music'] as const),
    eq: validateEq(o.eq, `${path}.eq`),
    compressor: validateCompressor(o.compressor, `${path}.compressor`),
  };
}
export function validateMasterAudio(v: unknown, path: string): MasterAudio {
  const o = obj(v, path, ['gainDb', 'eq', 'compressor', 'limiterCeilingDb', 'loudnessTargetLufs']);
  return {
    gainDb: num(o.gainDb, `${path}.gainDb`, -60, 12),
    eq: validateEq(o.eq, `${path}.eq`),
    compressor: validateCompressor(o.compressor, `${path}.compressor`),
    limiterCeilingDb: num(o.limiterCeilingDb, `${path}.limiterCeilingDb`, -12, 0),
    loudnessTargetLufs: o.loudnessTargetLufs === null
      ? null : num(o.loudnessTargetLufs, `${path}.loudnessTargetLufs`, -40, -5),
  };
}
export function validateDucking(v: unknown, path: string): DuckingSettings {
  const o = obj(v, path, ['enabled', 'amountDb', 'thresholdDb', 'attackMs', 'releaseMs']);
  return {
    enabled: bool(o.enabled, `${path}.enabled`),
    amountDb: num(o.amountDb, `${path}.amountDb`, 0, 30),
    thresholdDb: num(o.thresholdDb, `${path}.thresholdDb`, -70, 0),
    attackMs: num(o.attackMs, `${path}.attackMs`, 1, 2000),
    releaseMs: num(o.releaseMs, `${path}.releaseMs`, 10, 5000),
  };
}


// ------------------------------------------------------------- phase 5
const MAX_KEYFRAMES_PER_PROP = 10000;
const MAX_ANALYSES = 512;
const MAX_ANALYSIS_POINTS = 200000;

function validateKeyframeTrackStrict(
  v: unknown, path: string, shape: 'scalar' | 'point' | 'color',
): KeyframeTrack {
  const list = arr(v, path, MAX_KEYFRAMES_PER_PROP);
  const result = validateKeyframeTrack(list as KeyframeTrack, {
    maxFrame: 100_000_000, maxKeyframes: MAX_KEYFRAMES_PER_PROP,
  });
  if (!result.valid) fail(path, result.errors[0] ?? 'invalid keyframe track');
  for (const [i, kf] of (list as Record<string, unknown>[]).entries()) {
    const o = obj(kf, `${path}[${i}]`, ['frame', 'value', 'easing', 'bezier', 'spatial']);
    if (shape === 'scalar' && typeof o.value !== 'number') {
      fail(`${path}[${i}].value`, 'scalar property requires a numeric keyframe value');
    }
    if (shape === 'point' && (!Array.isArray(o.value) || o.value.length !== 2)) {
      fail(`${path}[${i}].value`, 'position keyframe value must be [x, y]');
    }
    if (shape === 'color' && (!Array.isArray(o.value) || o.value.length !== 3
      || o.value.some((c) => typeof c !== 'number' || c < 0 || c > 255))) {
      fail(`${path}[${i}].value`, 'color keyframe value must be [r, g, b] in 0..255');
    }
    if (o.spatial !== undefined && shape !== 'point') {
      fail(`${path}[${i}].spatial`, 'spatial handles only on position tracks');
    }
  }
  return JSON.parse(JSON.stringify(list)) as KeyframeTrack;
}

const MASK_KEYFRAME_RANGES: Partial<Record<AnimatableProp, [number, number]>> = {
  maskX: [-1, 2], maskY: [-1, 2], maskW: [0.01, 2], maskH: [0.01, 2],
  maskFeather: [0, 0.5], fxBlur: [0, 64], fxSharpen: [0, 2], fxGlow: [0, 1],
  fxGrain: [0, 1], fxChromatic: [0, 32], fxPixelate: [1, 128], depth: [0, 1],
};

function validateClipKeyframes(v: unknown, path: string): ClipKeyframes {
  const o = obj(v, path, ANIMATABLE_PROPS);
  const out: ClipKeyframes = {};
  for (const prop of ANIMATABLE_PROPS) {
    if (o[prop] === undefined) continue;
    const shape = prop === 'position' ? 'point' : prop === 'fillColor' ? 'color' : 'scalar';
    const track = validateKeyframeTrackStrict(o[prop], `${path}.${prop}`, shape);
    const range = MASK_KEYFRAME_RANGES[prop];
    if (range) {
      for (const [i, kf] of track.entries()) {
        const value = kf.value as number;
        if (value < range[0] || value > range[1]) {
          fail(`${path}.${prop}[${i}].value`, `out of range ${range[0]}..${range[1]}`);
        }
      }
    }
    if (track.length > 0) out[prop] = track;
  }
  return out;
}

function validateTrackingLink(v: unknown, path: string): TrackingLink {
  const o = obj(v, path, ['trackId', 'offsetX', 'offsetY', 'useScale', 'useRotation', 'baseScale', 'baseRotation']);
  return {
    trackId: uuid(o.trackId, `${path}.trackId`),
    offsetX: num(o.offsetX, `${path}.offsetX`, -100000, 100000),
    offsetY: num(o.offsetY, `${path}.offsetY`, -100000, 100000),
    useScale: bool(o.useScale, `${path}.useScale`),
    useRotation: bool(o.useRotation, `${path}.useRotation`),
    baseScale: num(o.baseScale, `${path}.baseScale`, 0.001, 100),
    baseRotation: num(o.baseRotation, `${path}.baseRotation`, -3600, 3600),
  };
}

function validateStabilizationSettings(v: unknown, path: string): StabilizationSettings {
  const o = obj(v, path, ['analysisId', 'enabled', 'strength', 'smoothing', 'cropZoom']);
  return {
    analysisId: uuid(o.analysisId, `${path}.analysisId`),
    enabled: bool(o.enabled, `${path}.enabled`),
    strength: num(o.strength, `${path}.strength`, 0, 1),
    smoothing: int(o.smoothing, `${path}.smoothing`, 1, 601),
    cropZoom: num(o.cropZoom, `${path}.cropZoom`, 1, 3),
  };
}

function validateCamera(v: unknown, path: string): CameraSettings {
  const o = obj(v, path, ['x', 'y', 'scale', 'rotation', 'keyframes']);
  const kf = obj(o.keyframes, `${path}.keyframes`, ['position', 'scale', 'rotation']);
  const keyframes: CameraSettings['keyframes'] = {};
  if (kf.position !== undefined) {
    keyframes.position = validateKeyframeTrackStrict(kf.position, `${path}.keyframes.position`, 'point');
  }
  if (kf.scale !== undefined) {
    keyframes.scale = validateKeyframeTrackStrict(kf.scale, `${path}.keyframes.scale`, 'scalar');
  }
  if (kf.rotation !== undefined) {
    keyframes.rotation = validateKeyframeTrackStrict(kf.rotation, `${path}.keyframes.rotation`, 'scalar');
  }
  return {
    x: num(o.x, `${path}.x`, -100000, 100000),
    y: num(o.y, `${path}.y`, -100000, 100000),
    scale: num(o.scale, `${path}.scale`, 0.01, 100),
    rotation: num(o.rotation, `${path}.rotation`, -3600, 3600),
    keyframes,
  };
}

function validateTrackingAnalyses(v: unknown, path: string): TrackingAnalysis[] {
  return arr(v, path, MAX_ANALYSES).map((item, i) => {
    const p = `${path}[${i}]`;
    const o = obj(item, p, ['id', 'name', 'sourceClipId', 'box', 'points', 'createdAt']);
    const box = obj(o.box, `${p}.box`, ['x', 'y', 'w', 'h']);
    const points = arr(o.points, `${p}.points`, MAX_ANALYSIS_POINTS).map((pt, j) => {
      const pp = `${p}.points[${j}]`;
      const po = obj(pt, pp, ['frame', 'x', 'y', 'scale', 'rotation', 'confidence', 'lost']);
      return {
        frame: int(po.frame, `${pp}.frame`, 0, 100_000_000),
        x: num(po.x, `${pp}.x`, -100000, 100000),
        y: num(po.y, `${pp}.y`, -100000, 100000),
        scale: num(po.scale, `${pp}.scale`, 0.001, 100),
        rotation: num(po.rotation, `${pp}.rotation`, -3600, 3600),
        confidence: num(po.confidence, `${pp}.confidence`, 0, 1),
        lost: bool(po.lost, `${pp}.lost`),
      };
    });
    for (let j = 1; j < points.length; j++) {
      if (points[j]!.frame <= points[j - 1]!.frame) fail(`${p}.points`, 'frames must strictly increase');
    }
    const createdAt = str(o.createdAt, `${p}.createdAt`, 64);
    if (Number.isNaN(Date.parse(createdAt))) fail(`${p}.createdAt`, 'invalid date');
    return {
      id: uuid(o.id, `${p}.id`), name: str(o.name, `${p}.name`, 256),
      sourceClipId: uuid(o.sourceClipId, `${p}.sourceClipId`),
      box: {
        x: num(box.x, `${p}.box.x`, -100000, 100000),
        y: num(box.y, `${p}.box.y`, -100000, 100000),
        w: num(box.w, `${p}.box.w`, 1, 100000),
        h: num(box.h, `${p}.box.h`, 1, 100000),
      },
      points, createdAt,
    };
  });
}

function validateStabilizationAnalyses(v: unknown, path: string): StabilizationAnalysis[] {
  return arr(v, path, MAX_ANALYSES).map((item, i) => {
    const p = `${path}[${i}]`;
    const o = obj(item, p, ['id', 'sourceClipId', 'points', 'jitterBefore', 'jitterAfter', 'createdAt']);
    const points = arr(o.points, `${p}.points`, MAX_ANALYSIS_POINTS).map((pt, j) => {
      const pp = `${p}.points[${j}]`;
      const po = obj(pt, pp, ['frame', 'dx', 'dy', 'confidence', 'sceneCut']);
      return {
        frame: int(po.frame, `${pp}.frame`, 0, 100_000_000),
        dx: num(po.dx, `${pp}.dx`, -100000, 100000),
        dy: num(po.dy, `${pp}.dy`, -100000, 100000),
        confidence: num(po.confidence, `${pp}.confidence`, 0, 1),
        sceneCut: bool(po.sceneCut, `${pp}.sceneCut`),
      };
    });
    for (let j = 1; j < points.length; j++) {
      if (points[j]!.frame <= points[j - 1]!.frame) fail(`${p}.points`, 'frames must strictly increase');
    }
    const createdAt = str(o.createdAt, `${p}.createdAt`, 64);
    if (Number.isNaN(Date.parse(createdAt))) fail(`${p}.createdAt`, 'invalid date');
    return {
      id: uuid(o.id, `${p}.id`),
      sourceClipId: uuid(o.sourceClipId, `${p}.sourceClipId`),
      points,
      jitterBefore: num(o.jitterBefore, `${p}.jitterBefore`, 0, 1e9),
      jitterAfter: num(o.jitterAfter, `${p}.jitterAfter`, 0, 1e9),
      createdAt,
    };
  });
}

function validateCaptionStyle(v: unknown, path: string): CaptionStyle {
  const o = obj(v, path, ['fontFamily', 'fontSize', 'color', 'backgroundColor', 'backgroundOpacity', 'position', 'burnIn']);
  return {
    fontFamily: validateFontFamily(o.fontFamily, `${path}.fontFamily`),
    fontSize: num(o.fontSize, `${path}.fontSize`, 8, 400),
    color: color(o.color, `${path}.color`),
    backgroundColor: color(o.backgroundColor, `${path}.backgroundColor`),
    backgroundOpacity: num(o.backgroundOpacity, `${path}.backgroundOpacity`, 0, 1),
    position: oneOf(o.position, `${path}.position`, ['bottom', 'center', 'top'] as const),
    burnIn: bool(o.burnIn, `${path}.burnIn`),
  };
}

function validateSequenceCaptions(v: unknown, path: string): SequenceCaptions {
  const o = obj(v, path, ['cues', 'style']);
  const rawCues = arr(o.cues, `${path}.cues`, CAPTION_LIMITS.maxCues);
  const cues = rawCues.map((cue, i) => {
    const co = obj(cue, `${path}.cues[${i}]`, ['id', 'startMs', 'endMs', 'text']);
    return {
      id: str(co.id, `${path}.cues[${i}].id`, CAPTION_LIMITS.maxIdLength),
      startMs: int(co.startMs, `${path}.cues[${i}].startMs`, 0, CAPTION_LIMITS.maxTimeMs),
      endMs: int(co.endMs, `${path}.cues[${i}].endMs`, 1, CAPTION_LIMITS.maxTimeMs),
      text: str(co.text, `${path}.cues[${i}].text`, CAPTION_LIMITS.maxTextLength),
    };
  });
  const report = validateCues(cues, { overlap: 'allow' });
  if (!report.valid) {
    fail(`${path}.cues`, report.issues.find((x) => x.severity === 'error')?.message ?? 'invalid cues');
  }
  return { cues, style: validateCaptionStyle(o.style, `${path}.style`) };
}

function validateClipMask(v: unknown, path: string): ClipMask {
  const o = obj(v, path, ['type', 'x', 'y', 'w', 'h', 'feather', 'invert']);
  return {
    type: oneOf(o.type, `${path}.type`, ['rect', 'ellipse'] as const),
    x: num(o.x, `${path}.x`, -1, 2),
    y: num(o.y, `${path}.y`, -1, 2),
    w: num(o.w, `${path}.w`, 0.01, 2),
    h: num(o.h, `${path}.h`, 0.01, 2),
    feather: num(o.feather, `${path}.feather`, 0, 0.5),
    invert: bool(o.invert, `${path}.invert`),
  };
}

function validateClip(v: unknown, path: string, trackId: string): Clip {
  const o = obj(v, path, ['id', 'kind', 'name', 'trackId', 'mediaId', 'sequenceId', 'startFrame', 'sourceIn', 'sourceOut', 'speed', 'transform', 'opacity', 'blendMode', 'muted', 'adjustment', 'grade', 'audio', 'text', 'textStyle', 'shape', 'background', 'animation', 'transitionIn', 'keyframes', 'trackingLink', 'stabilization', 'enabled', 'mask', 'fadeInFrames', 'fadeOutFrames', 'frozen', 'motion', 'vfx', 'effects', 'freeMask', 'skewQuad', 'parentClipId', 'depth', 'speedCurve', 'audioFx', 'blurBrush', 'vectorShape', 'particles52', 'transition52', 'cinematic52', 'layerStyle']);
  const kind = oneOf(o.kind, `${path}.kind`, ['media', 'sequence', 'adjustment', 'caption', 'text', 'shape', 'background', 'motion', 'vfx', 'vector', 'particles'] as const);
  const clipTrackId = uuid(o.trackId, `${path}.trackId`);
  if (clipTrackId !== trackId) fail(`${path}.trackId`, 'does not match containing track');
  const mediaId = opt(o.mediaId, () => uuid(o.mediaId, `${path}.mediaId`));
  const sequenceId = opt(o.sequenceId, () => uuid(o.sequenceId, `${path}.sequenceId`));
  if (kind === 'media' && (!mediaId || sequenceId)) fail(path, 'media clip requires mediaId only');
  if (kind === 'sequence' && (!sequenceId || mediaId)) fail(path, 'sequence clip requires sequenceId only');
  if (kind !== 'media' && kind !== 'sequence' && (mediaId || sequenceId)) {
    fail(path, `${kind} clip must not reference media/sequence`);
  }
  if (kind === 'text' && o.textStyle === undefined) fail(path, 'text clip requires textStyle');
  if (kind === 'shape' && o.shape === undefined) fail(path, 'shape clip requires shape');
  if (kind === 'background' && o.background === undefined) fail(path, 'background clip requires background');
  if (kind !== 'text' && o.textStyle !== undefined) fail(path, 'textStyle only allowed on text clips');
  if (kind !== 'shape' && o.shape !== undefined) fail(path, 'shape only allowed on shape clips');
  if (kind !== 'background' && o.background !== undefined) fail(path, 'background only allowed on background clips');
  if (kind === 'motion' && o.motion === undefined) fail(path, 'motion clip requires motion');
  if (kind === 'vfx' && o.vfx === undefined) fail(path, 'vfx clip requires vfx');
  if (kind !== 'motion' && o.motion !== undefined) fail(path, 'motion only allowed on motion clips');
  if (kind !== 'vfx' && o.vfx !== undefined) fail(path, 'vfx only allowed on vfx clips');
  if (kind === 'vector' && o.vectorShape === undefined) fail(path, 'vector clip requires vectorShape');
  if (kind !== 'vector' && o.vectorShape !== undefined) fail(path, 'vectorShape only allowed on vector clips');
  if (kind === 'particles' && o.particles52 === undefined) fail(path, 'particles clip requires particles52');
  if (kind !== 'particles' && o.particles52 !== undefined) fail(path, 'particles52 only allowed on particles clips');
  if (kind !== 'adjustment' && o.cinematic52 !== undefined) fail(path, 'cinematic52 only allowed on adjustment clips');
  const sourceIn = int(o.sourceIn, `${path}.sourceIn`, 0, 100_000_000);
  const sourceOut = int(o.sourceOut, `${path}.sourceOut`, 1, 100_000_001);
  if (sourceOut <= sourceIn) fail(path, 'sourceOut must be > sourceIn');
  const t = obj(o.transform, `${path}.transform`, ['x', 'y', 'scale', 'rotation', 'anchorX', 'anchorY', 'scaleX', 'scaleY']);
  const adj = obj(o.adjustment, `${path}.adjustment`, ['brightness', 'contrast', 'saturation']);
  const adjustment: ColorAdjust = {
    brightness: num(adj.brightness, `${path}.adjustment.brightness`, -1, 1),
    contrast: num(adj.contrast, `${path}.adjustment.contrast`, 0, 2),
    saturation: num(adj.saturation, `${path}.adjustment.saturation`, 0, 2),
  };
  const a = obj(o.audio, `${path}.audio`, ['gainDb', 'pan']);
  const clip: Clip = {
    id: uuid(o.id, `${path}.id`), kind,
    name: str(o.name, `${path}.name`, 512),
    trackId: clipTrackId,
    startFrame: int(o.startFrame, `${path}.startFrame`, 0, 100_000_000),
    sourceIn, sourceOut,
    speed: num(o.speed, `${path}.speed`, 0.05, 20),
    transform: {
      x: num(t.x, `${path}.transform.x`, -100000, 100000),
      y: num(t.y, `${path}.transform.y`, -100000, 100000),
      scale: num(t.scale, `${path}.transform.scale`, 0.001, 100),
      rotation: num(t.rotation, `${path}.transform.rotation`, -3600, 3600),
      anchorX: t.anchorX === undefined ? 0
        : num(t.anchorX, `${path}.transform.anchorX`, -100000, 100000),
      anchorY: t.anchorY === undefined ? 0
        : num(t.anchorY, `${path}.transform.anchorY`, -100000, 100000),
      ...(t.scaleX !== undefined
        ? { scaleX: num(t.scaleX, `${path}.transform.scaleX`, 0.001, 100) } : {}),
      ...(t.scaleY !== undefined
        ? { scaleY: num(t.scaleY, `${path}.transform.scaleY`, 0.001, 100) } : {}),
    },
    opacity: num(o.opacity, `${path}.opacity`, 0, 1),
    blendMode: oneOf(o.blendMode, `${path}.blendMode`, ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'soft-light', 'hard-light', 'difference', 'exclusion', 'color-dodge', 'color-burn'] as const),
    muted: bool(o.muted, `${path}.muted`),
    adjustment,
    grade: validateGrade(o.grade, `${path}.grade`),
    audio: {
      gainDb: num(a.gainDb, `${path}.audio.gainDb`, -96, 24),
      pan: num(a.pan, `${path}.audio.pan`, -1, 1),
    },
  };
  if (mediaId) clip.mediaId = mediaId;
  if (sequenceId) clip.sequenceId = sequenceId;
  if (o.text !== undefined) clip.text = str(o.text, `${path}.text`, 10000, true);
  if (kind === 'text' && clip.text === undefined) clip.text = '';
  if (o.textStyle !== undefined) clip.textStyle = validateTextStyle(o.textStyle, `${path}.textStyle`);
  if (o.shape !== undefined) clip.shape = validateShapeStyle(o.shape, `${path}.shape`);
  if (o.background !== undefined) clip.background = validateBackgroundStyle(o.background, `${path}.background`);
  if (o.animation !== undefined) clip.animation = validateAnimation(o.animation, `${path}.animation`);
  if (o.transitionIn !== undefined) clip.transitionIn = validateTransition(o.transitionIn, `${path}.transitionIn`);
  if (o.keyframes !== undefined) {
    const keyframes = validateClipKeyframes(o.keyframes, `${path}.keyframes`);
    if (Object.keys(keyframes).length > 0) clip.keyframes = keyframes;
  }
  if (o.trackingLink !== undefined) clip.trackingLink = validateTrackingLink(o.trackingLink, `${path}.trackingLink`);
  if (o.stabilization !== undefined) {
    clip.stabilization = validateStabilizationSettings(o.stabilization, `${path}.stabilization`);
  }
  if (o.enabled !== undefined) clip.enabled = bool(o.enabled, `${path}.enabled`);
  if (o.mask !== undefined) clip.mask = validateClipMask(o.mask, `${path}.mask`);
  if (o.fadeInFrames !== undefined) {
    clip.fadeInFrames = int(o.fadeInFrames, `${path}.fadeInFrames`, 0, 100000);
  }
  if (o.fadeOutFrames !== undefined) {
    clip.fadeOutFrames = int(o.fadeOutFrames, `${path}.fadeOutFrames`, 0, 100000);
  }
  if (o.frozen !== undefined) clip.frozen = bool(o.frozen, `${path}.frozen`);
  if (o.motion !== undefined) clip.motion = validateMotionStyle(o.motion);
  if (o.vfx !== undefined) clip.vfx = validateVfxStyle(o.vfx);
  if (o.effects !== undefined) {
    const errs = validateClipEffects(o.effects);
    if (errs.length) fail(`${path}.effects`, errs[0]!);
    clip.effects = normalizeClipEffects(o.effects as never);
  }
  if (o.freeMask !== undefined) {
    const errs = validateFreeMask(o.freeMask);
    if (errs.length) fail(`${path}.freeMask`, errs[0]!);
    clip.freeMask = JSON.parse(JSON.stringify(o.freeMask)) as Clip['freeMask'];
  }
  if (o.skewQuad !== undefined) {
    const errs = validateSkewQuad(o.skewQuad);
    if (errs.length) fail(`${path}.skewQuad`, errs[0]!);
    clip.skewQuad = normalizeSkewQuad(o.skewQuad as never);
  }
  if (o.layerStyle !== undefined) {
    const errs = validateLayerStyle59(o.layerStyle);
    if (errs.length) fail(`${path}.layerStyle`, errs[0]!);
    clip.layerStyle = normalizeLayerStyle59(o.layerStyle as never);
  }
  if (o.parentClipId !== undefined) clip.parentClipId = uuid(o.parentClipId, `${path}.parentClipId`);
  if (o.depth !== undefined) clip.depth = num(o.depth, `${path}.depth`, 0, 1);
  if (o.speedCurve !== undefined) {
    const errs = validateSpeedCurve(o.speedCurve);
    if (errs.length) fail(`${path}.speedCurve`, errs[0]!);
    clip.speedCurve = JSON.parse(JSON.stringify(o.speedCurve)) as Clip['speedCurve'];
  }
  if (o.audioFx !== undefined) {
    if (!isObj(o.audioFx)) fail(`${path}.audioFx`, 'expected object');
    clip.audioFx = normalizeAudioFx(o.audioFx as never);
  }
  if (o.blurBrush !== undefined) {
    obj(o.blurBrush, `${path}.blurBrush`, ['type', 'strokes', 'blurRadiusPx', 'invert']);
    const errs = validateBlurBrushMask52(o.blurBrush);
    if (errs.length) fail(`${path}.blurBrush`, errs[0]!);
    clip.blurBrush = JSON.parse(JSON.stringify(o.blurBrush)) as Clip['blurBrush'];
  }
  if (o.vectorShape !== undefined) {
    obj(o.vectorShape, `${path}.vectorShape`, ['type', 'points', 'closed', 'fill', 'stroke']);
    const errs = validateVectorShape52(o.vectorShape);
    if (errs.length) fail(`${path}.vectorShape`, errs[0]!);
    clip.vectorShape = JSON.parse(JSON.stringify(o.vectorShape)) as Clip['vectorShape'];
  }
  if (o.particles52 !== undefined) {
    const po = obj(o.particles52, `${path}.particles52`,
      ['kind', 'count', 'seed', 'color', 'secondaryColor', 'intensity', 'size', 'speed', 'opacity']);
    try { clip.particles52 = validateParticle52(po); }
    catch (e) { fail(`${path}.particles52`, e instanceof Error ? e.message : 'invalid'); }
  }
  if (o.transition52 !== undefined) {
    clip.transition52 = validateTransition52(o.transition52, `${path}.transition52`);
  }
  if (o.cinematic52 !== undefined) {
    clip.cinematic52 = validateCinematic52(o.cinematic52, `${path}.cinematic52`);
  }
  return clip;
}

function validateTrack(v: unknown, path: string): Track {
  const o = obj(v, path, ['id', 'kind', 'name', 'locked', 'muted', 'hidden', 'height', 'color', 'audioMix', 'clips']);
  const id = uuid(o.id, `${path}.id`);
  const clips = arr(o.clips, `${path}.clips`, MAX_CLIPS).map((c, i) => validateClip(c, `${path}.clips[${i}]`, id));
  const sorted = [...clips].sort((x, y) => x.startFrame - y.startFrame);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.startFrame < clipEndFrame(sorted[i - 1]!)) {
      fail(path, `clips overlap on track (${sorted[i - 1]!.id} / ${sorted[i]!.id})`);
    }
  }
  return {
    id,
    kind: oneOf(o.kind, `${path}.kind`, ['video', 'audio', 'adjustment', 'caption'] as const),
    name: str(o.name, `${path}.name`, 256),
    locked: bool(o.locked, `${path}.locked`),
    muted: bool(o.muted, `${path}.muted`),
    hidden: bool(o.hidden, `${path}.hidden`),
    height: int(o.height, `${path}.height`, 24, 400),
    ...(o.color !== undefined ? { color: color(o.color, `${path}.color`) } : {}),
    audioMix: validateTrackAudio(o.audioMix, `${path}.audioMix`),
    clips: sorted,
  };
}

function validateSequence(v: unknown, path: string): Sequence {
  const o = obj(v, path, ['id', 'name', 'width', 'height', 'fps', 'sampleRate', 'backgroundColor', 'tracks', 'markers', 'masterAudio', 'ducking', 'camera', 'trackingAnalyses', 'stabilizationAnalyses', 'captions']);
  const markers = arr(o.markers, `${path}.markers`, MAX_MARKERS).map((m, i) => {
    const mo = obj(m, `${path}.markers[${i}]`, ['id', 'frame', 'label', 'chapter']);
    const marker: Sequence['markers'][number] = {
      id: uuid(mo.id, `${path}.markers[${i}].id`),
      frame: int(mo.frame, `${path}.markers[${i}].frame`, 0, 100_000_000),
      label: str(mo.label, `${path}.markers[${i}].label`, 256, true),
    };
    if (mo.chapter !== undefined) {
      marker.chapter = bool(mo.chapter, `${path}.markers[${i}].chapter`);
    }
    return marker;
  });
  return {
    id: uuid(o.id, `${path}.id`),
    name: str(o.name, `${path}.name`, 256),
    width: int(o.width, `${path}.width`, 16, 16384),
    height: int(o.height, `${path}.height`, 16, 16384),
    fps: validateRational(o.fps, `${path}.fps`),
    sampleRate: int(o.sampleRate, `${path}.sampleRate`, 8000, 192000),
    ...(o.backgroundColor !== undefined
      ? { backgroundColor: color(o.backgroundColor, `${path}.backgroundColor`) }
      : {}),
    tracks: arr(o.tracks, `${path}.tracks`, MAX_TRACKS).map((t, i) => validateTrack(t, `${path}.tracks[${i}]`)),
    markers,
    masterAudio: validateMasterAudio(o.masterAudio, `${path}.masterAudio`),
    ducking: validateDucking(o.ducking, `${path}.ducking`),
    camera: validateCamera(o.camera, `${path}.camera`),
    trackingAnalyses: validateTrackingAnalyses(o.trackingAnalyses, `${path}.trackingAnalyses`),
    stabilizationAnalyses: validateStabilizationAnalyses(
      o.stabilizationAnalyses, `${path}.stabilizationAnalyses`),
    captions: validateSequenceCaptions(o.captions, `${path}.captions`),
  };
}

function deepCloneUnknown(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(deepCloneUnknown);
  if (isObj(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, value] of Object.entries(v)) {
      // defineProperty so a literal '__proto__' key stays an own key that the
      // strict validator below rejects, instead of mutating the prototype.
      Object.defineProperty(out, k, { value: deepCloneUnknown(value), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return v;
}

/**
 * Explicit schema 1..7 -> 8 migration: deep-clone the input (never mutate
 * it), inject clip defaults (blendMode 'normal', muted false, neutral
 * adjustment, phase-4 grade derived from the legacy adjustment), track
 * mixer defaults and sequence master/ducking defaults, stamp the current
 * schemaVersion, and let the strict validator judge the result. Phase-6
 * fields (enabled/mask/fades/frozen/chapter) are optional, so v5 documents
 * pass through unchanged apart from the version stamp. Malformed
 * shapes are left untouched here so the validator reports them precisely.
 */
function migrateToCurrent(v: unknown): unknown {
  const copy = deepCloneUnknown(v);
  if (!isObj(copy)) return copy;
  copy.schemaVersion = SCHEMA_VERSION;
  if (Array.isArray(copy.sequences)) {
    for (const seq of copy.sequences) {
      if (!isObj(seq)) continue;
      if (seq.masterAudio === undefined) seq.masterAudio = defaultMasterAudio();
      if (seq.ducking === undefined) seq.ducking = defaultDucking();
      if (seq.camera === undefined) seq.camera = defaultCamera();
      if (seq.trackingAnalyses === undefined) seq.trackingAnalyses = [];
      if (seq.stabilizationAnalyses === undefined) seq.stabilizationAnalyses = [];
      if (seq.captions === undefined) seq.captions = defaultSequenceCaptions();
      if (!Array.isArray(seq.tracks)) continue;
      for (const track of seq.tracks) {
        if (!isObj(track)) continue;
        if (track.audioMix === undefined) track.audioMix = defaultTrackAudio();
        if (!Array.isArray(track.clips)) continue;
        for (const clip of track.clips) {
          if (!isObj(clip)) continue;
          if (clip.blendMode === undefined) clip.blendMode = 'normal';
          if (clip.muted === undefined) clip.muted = false;
          if (clip.adjustment === undefined) clip.adjustment = defaultColorAdjust();
          if (clip.grade === undefined) {
            const adj = isObj(clip.adjustment) ? clip.adjustment : {};
            clip.grade = gradeFromAdjustment({
              brightness: typeof adj.brightness === 'number' ? adj.brightness : 0,
              contrast: typeof adj.contrast === 'number' ? adj.contrast : 1,
              saturation: typeof adj.saturation === 'number' ? adj.saturation : 1,
            });
          }
        }
      }
    }
  }
  return copy;
}

/**
 * Strictly validate an unknown value as a Project. Returns a clean deep copy.
 * Schema-version-1..7 projects are migrated explicitly (see migrateToCurrent);
 * any other version besides the current one is rejected.
 */
export function validateProject(v: unknown): Project {
  const head = obj(v, 'project', ['schemaVersion', 'id', 'name', 'createdAt', 'modifiedAt', 'activeSequenceId', 'sequences', 'mediaPool', 'userTemplates', 'userFonts']);
  const version = int(head.schemaVersion, 'project.schemaVersion', 1, 1000);
  if (version >= 1 && version < SCHEMA_VERSION) {
    return validateProjectCurrent(migrateToCurrent(v));
  }
  if (version !== SCHEMA_VERSION) {
    fail('project.schemaVersion', `unsupported schema version ${version} (expected ${SCHEMA_VERSION}, migratable: 1, 2, 3, 4, 5, 6, 7)`);
  }
  return validateProjectCurrent(v);
}

function validateProjectCurrent(v: unknown): Project {
  const o = obj(v, 'project', ['schemaVersion', 'id', 'name', 'createdAt', 'modifiedAt', 'activeSequenceId', 'sequences', 'mediaPool', 'userTemplates', 'userFonts']);
  const schemaVersion = int(o.schemaVersion, 'project.schemaVersion', 1, 1000);
  if (schemaVersion !== SCHEMA_VERSION) fail('project.schemaVersion', `unsupported schema version ${schemaVersion} (expected ${SCHEMA_VERSION})`);
  const sequences = arr(o.sequences, 'project.sequences', MAX_SEQUENCES).map((s, i) => validateSequence(s, `project.sequences[${i}]`));
  if (sequences.length === 0) fail('project.sequences', 'at least one sequence required');
  const mediaPool = arr(o.mediaPool, 'project.mediaPool', MAX_ASSETS).map((a, i) => validateAsset(a, `project.mediaPool[${i}]`));
  const createdAt = str(o.createdAt, 'project.createdAt', 64);
  const modifiedAt = str(o.modifiedAt, 'project.modifiedAt', 64);
  if (Number.isNaN(Date.parse(createdAt))) fail('project.createdAt', 'invalid date');
  if (Number.isNaN(Date.parse(modifiedAt))) fail('project.modifiedAt', 'invalid date');
  const project: Project = {
    schemaVersion,
    id: uuid(o.id, 'project.id'),
    name: str(o.name, 'project.name', 512),
    createdAt, modifiedAt,
    activeSequenceId: uuid(o.activeSequenceId, 'project.activeSequenceId'),
    sequences, mediaPool,
    ...(o.userTemplates !== undefined ? { userTemplates: validateUserTemplates51(o.userTemplates) } : {}),
    ...(o.userFonts !== undefined
      ? { userFonts: arr(o.userFonts, 'project.userFonts', 128).map((f) => validateUserFontRecord51(f)) }
      : {}),
  };

  // Uniqueness + reference integrity.
  const seqIds = new Set<string>(), trackIds = new Set<string>(), clipIds = new Set<string>(), assetIds = new Set<string>();
  for (const a of mediaPool) { if (assetIds.has(a.id)) fail('project.mediaPool', `duplicate asset id ${a.id}`); assetIds.add(a.id); }
  for (const s of sequences) {
    if (seqIds.has(s.id)) fail('project.sequences', `duplicate sequence id ${s.id}`);
    seqIds.add(s.id);
  }
  if (!seqIds.has(project.activeSequenceId)) fail('project.activeSequenceId', 'references missing sequence');
  for (const s of sequences) {
    for (const t of s.tracks) {
      if (trackIds.has(t.id)) fail('project', `duplicate track id ${t.id}`);
      trackIds.add(t.id);
      for (const c of t.clips) {
        if (clipIds.has(c.id)) fail('project', `duplicate clip id ${c.id}`);
        clipIds.add(c.id);
        if (c.mediaId && !assetIds.has(c.mediaId)) fail('project', `clip ${c.id} references missing media ${c.mediaId}`);
        if (c.sequenceId && !seqIds.has(c.sequenceId)) fail('project', `clip ${c.id} references missing sequence ${c.sequenceId}`);
        if (c.sequenceId === s.id) fail('project', `sequence ${s.id} contains itself`);
        // Track/clip kind compatibility.
        if (t.kind === 'adjustment' && c.kind !== 'adjustment') fail('project', `clip ${c.id} kind ${c.kind} not allowed on adjustment track`);
        if (t.kind === 'caption' && c.kind !== 'caption') fail('project', `clip ${c.id} kind ${c.kind} not allowed on caption track`);
        if ((t.kind === 'video' || t.kind === 'audio') && (c.kind === 'adjustment' || c.kind === 'caption')) {
          fail('project', `clip ${c.id} kind ${c.kind} not allowed on ${t.kind} track`);
        }
        if (t.kind !== 'video' && (c.kind === 'text' || c.kind === 'shape' || c.kind === 'background' || c.kind === 'motion' || c.kind === 'vfx' || c.kind === 'vector' || c.kind === 'particles')) {
          fail('project', `clip ${c.id} kind ${c.kind} only allowed on video tracks`);
        }
        if (c.mediaId) {
          const asset = mediaPool.find((a) => a.id === c.mediaId)!;
          if (t.kind === 'audio' && asset.kind !== 'audio' && asset.kind !== 'video') fail('project', `image asset on audio track (${c.id})`);
          if (t.kind === 'video' && asset.kind === 'audio') fail('project', `audio asset on video track (${c.id})`);
        }
      }
    }
  }
  for (const s of sequences) {
    const analysisIds = new Set<string>();
    for (const a of [...s.trackingAnalyses, ...s.stabilizationAnalyses]) {
      if (analysisIds.has(a.id)) fail('project', `duplicate analysis id ${a.id}`);
      analysisIds.add(a.id);
      if (!clipIds.has(a.sourceClipId)) {
        fail('project', `analysis ${a.id} references missing clip ${a.sourceClipId}`);
      }
    }
    const trackingIds = new Set(s.trackingAnalyses.map((a) => a.id));
    const stabilizationIds = new Set(s.stabilizationAnalyses.map((a) => a.id));
    for (const t of s.tracks) for (const c of t.clips) {
      if (c.trackingLink && !trackingIds.has(c.trackingLink.trackId)) {
        fail('project', `clip ${c.id} references missing tracking analysis`);
      }
      if (c.stabilization && !stabilizationIds.has(c.stabilization.analysisId)) {
        fail('project', `clip ${c.id} references missing stabilization analysis`);
      }
    }
  }
  for (const s of sequences) for (const t of s.tracks) for (const c of t.clips) {
    if (c.parentClipId) {
      if (c.parentClipId === c.id) fail('project', `clip ${c.id} is its own parent`);
      const parentHere = s.tracks.some((tt) => tt.clips.some((cc) => cc.id === c.parentClipId));
      if (!parentHere) fail('project', `clip ${c.id} references missing parent ${c.parentClipId}`);
    }
  }
  // Nested-sequence cycle detection (DFS over sequence references).
  const refs = new Map<string, string[]>();
  for (const s of sequences) {
    refs.set(s.id, s.tracks.flatMap((t) => t.clips.filter((c) => c.sequenceId).map((c) => c.sequenceId!)));
  }
  const visiting = new Set<string>(), done = new Set<string>();
  const visit = (id: string): void => {
    if (done.has(id)) return;
    if (visiting.has(id)) fail('project', `nested sequence cycle at ${id}`);
    visiting.add(id);
    for (const r of refs.get(id) ?? []) visit(r);
    visiting.delete(id); done.add(id);
  };
  for (const s of sequences) visit(s.id);
  return project;
}

export function validateSession(v: unknown, project: Project): SessionState {
  const o = obj(v, 'session', ['activeSequenceId', 'selection', 'playheadFrame', 'inFrame', 'outFrame']);
  const activeSequenceId = uuid(o.activeSequenceId, 'session.activeSequenceId');
  if (!project.sequences.some((s) => s.id === activeSequenceId)) fail('session.activeSequenceId', 'missing sequence');
  const selection = arr(o.selection, 'session.selection', MAX_CLIPS).map((x, i) => uuid(x, `session.selection[${i}]`));
  const inFrame = o.inFrame === null || o.inFrame === undefined ? null : int(o.inFrame, 'session.inFrame', 0, 100_000_000);
  const outFrame = o.outFrame === null || o.outFrame === undefined ? null : int(o.outFrame, 'session.outFrame', 0, 100_000_000);
  if (inFrame !== null && outFrame !== null && outFrame <= inFrame) fail('session', 'outFrame must be > inFrame');
  return {
    activeSequenceId, selection: [...new Set(selection)],
    playheadFrame: int(o.playheadFrame, 'session.playheadFrame', 0, 100_000_000),
    inFrame, outFrame,
  };
}

registerProjectValidator(validateProject);
