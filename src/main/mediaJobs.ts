/**
 * Media jobs for YOUS-PRO Studio 5.0 (main process only).
 *
 * - Export: raw RGBA frames are streamed from the renderer into ffmpeg's
 *   stdin (pipe:0); audio clips come from files whose paths were resolved
 *   by the main-process asset registry, never from the renderer. Output is
 *   written to a hidden temp file next to the target, verified with
 *   ffprobe, then atomically renamed onto the target.
 * - Proxy: downscaled H.264 previews cached by content hash.
 *
 * ffmpeg/ffprobe are always spawned without a shell; every path travels as
 * a single argv element.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, promises as fs } from 'node:fs';
import path from 'node:path';
import {
  newId, type DuckingSettings, type MasterAudio, type TrackAudio,
} from '../core/model.js';
import {
  ffmpegCompressorFilter, ffmpegEqFilters, ffmpegLimiterFilter,
} from '../core/audio.js';
import { validateDucking, validateMasterAudio, validateTrackAudio } from '../core/validate.js';
import { ffmpegAudioFxChain, normalizeAudioFx, type AudioFxSettings } from '../core/timeAudio51.js';
import { parseFfprobeJson, runFfprobe } from './assetRegistry.js';
import { planProxy52, type ProxyPlan52 } from '../core/engine52.js';
import {
  AUDIO_ENCODER53, EtaEstimator53, FORMAT_AUDIO_CODECS53, FORMAT_VIDEO_CODECS53,
  SAMPLE_RATES53, VIDEO_ENCODER53, defaultAudioCodec53, defaultVideoCodec53,
  type AudioCodec53, type FrameRateMode53, type VideoCodec53,
} from '../core/engine53.js';
export type { AudioCodec53, FrameRateMode53, VideoCodec53 } from '../core/engine53.js';

// ------------------------------------------------------------------ types

export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'mov' | 'wav' | 'mp3';
export type QualityMode = 'crf' | 'bitrate';

export interface ExportAudioInput {
  assetId: string;
  /** Absolute path resolved by the main-process registry. */
  path: string;
  /** Timeline position of the clip start, seconds. */
  startSec: number;
  /** Timeline duration of the clip, seconds. */
  durationSec: number;
  /** Offset into the source file, seconds. */
  sourceInSec: number;
  speed: number;
  gainDb: number;
  pan: number;
  trackId: string;
  trackAudio: TrackAudio;
  audioFx?: AudioFxSettings;
  reverse?: boolean;
}

export interface ExportJobSettings {
  format: ExportFormat;
  width: number;
  height: number;
  fps: { num: number; den: number };
  frameCount: number;
  includeAudio: boolean;
  qualityMode: QualityMode;
  crf: number;
  videoBitrateKbps: number;
  audio: ExportAudioInput[];
  masterAudio: MasterAudio;
  ducking: DuckingSettings;
  /** 5.3 optional; defaults preserve exact 5.2 behavior. */
  videoCodec?: VideoCodec53;
  audioCodec?: AudioCodec53;
  audioBitrateKbps?: number;
  sampleRate?: number;
  frameRateMode?: FrameRateMode53;
  encoderPreset?: string;
  /** 6.0: hardware encoder resolved+probed in main only (e.g. h264_nvenc). */
  hwEncoder?: string;
}

export interface ExportSummary {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec?: string;
  hasAudio: boolean;
  sizeBytes: number;
}

export type ExportJobState = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

export interface ExportJobInfo {
  id: string;
  state: ExportJobState;
  /** 0..1 */
  progress: number;
  framesWritten: number;
  frameCount: number;
  error?: string;
  summary?: ExportSummary;
  targetName: string;
  /** 5.3: estimated seconds remaining while running (null until measurable). */
  etaSec?: number | null;
  /** 5.3: canceled/failed jobs can be re-queued with identical settings. */
  resumable?: boolean;
}

export interface ProxyAssetInput {
  assetId: string;
  /** Absolute path resolved by the main-process registry. */
  path: string;
  contentHash: string;
  kind: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
}

export type ProxyState = 'none' | 'queued' | 'running' | 'ready' | 'failed' | 'canceled';

export interface ProxyStatus {
  assetId: string;
  state: ProxyState;
  /** 0..1 */
  progress: number;
  error?: string;
}

// ------------------------------------------------------------- validation

const SETTINGS_KEYS = new Set([
  'format', 'width', 'height', 'fps', 'frameCount', 'includeAudio',
  'qualityMode', 'crf', 'videoBitrateKbps', 'audio', 'masterAudio', 'ducking',
  'videoCodec', 'audioCodec', 'audioBitrateKbps', 'sampleRate', 'frameRateMode', 'encoderPreset', 'hwEncoder',
]);
const AUDIO_KEYS = new Set([
  'assetId', 'path', 'startSec', 'durationSec', 'sourceInSec', 'speed', 'gainDb', 'pan', 'trackId', 'trackAudio', 'audioFx', 'reverse',
]);
const MAX_PIXELS = 3840 * 2160;
const MAX_DURATION_SEC = 7200;
const HASH_RE = /^[0-9a-f]{64}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function rejectUnknownKeys(obj: Record<string, unknown>, allowed: Set<string>, what: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) throw new Error(`${what}: مفتاح غير معروف «${key}»`);
  }
}

function reqFinite(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${what}: يجب أن يكون رقماً منتهياً`);
  return v;
}

function reqIntIn(v: unknown, min: number, max: number, what: string): number {
  const n = reqFinite(v, what);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${what}: يجب أن يكون عدداً صحيحاً بين ${min} و${max}`);
  }
  return n;
}

function reqRange(v: unknown, min: number, max: number, what: string): number {
  const n = reqFinite(v, what);
  if (n < min || n > max) throw new Error(`${what}: يجب أن يكون بين ${min} و${max}`);
  return n;
}

function reqPathString(v: unknown, what: string): string {
  if (typeof v !== 'string' || v.length === 0 || v.includes('\0')) {
    throw new Error(`${what}: مسار غير صالح`);
  }
  return v;
}

/**
 * Strict validation of export settings. Returns a normalized deep copy.
 * Audio paths are trusted only because main injects them from its asset
 * registry; they are still checked for shape (non-empty, no NUL).
 */
export function validateExportSettings(s: unknown): ExportJobSettings {
  if (!isRecord(s)) throw new Error('إعدادات التصدير: يجب أن تكون كائناً');
  rejectUnknownKeys(s, SETTINGS_KEYS, 'إعدادات التصدير');

  if (!['mp4', 'webm', 'gif', 'mov', 'wav', 'mp3'].includes(s.format as string)) {
    throw new Error('صيغة التصدير غير مدعومة');
  }
  const format = s.format as ExportFormat;

  const width = reqIntIn(s.width, 16, 7680, 'العرض');
  const height = reqIntIn(s.height, 16, 7680, 'الارتفاع');
  if (width % 2 !== 0 || height % 2 !== 0) throw new Error('أبعاد التصدير يجب أن تكون زوجية');
  if (width * height > MAX_PIXELS) throw new Error('أبعاد التصدير تتجاوز حد 3840×2160 بكسل');

  if (!isRecord(s.fps)) throw new Error('fps: يجب أن يكون كائناً {num, den}');
  rejectUnknownKeys(s.fps, new Set(['num', 'den']), 'fps');
  const num = reqIntIn(s.fps.num, 1, 1_000_000, 'fps.num');
  const den = reqIntIn(s.fps.den, 1, 1_000_000, 'fps.den');
  const fpsValue = num / den;
  if (fpsValue < 1 || fpsValue > 120) throw new Error('معدل الإطارات يجب أن يكون بين 1 و120');

  const frameCount = reqIntIn(s.frameCount, 1, 864_000, 'عدد الإطارات');
  const durationSec = (frameCount * den) / num;
  if (durationSec > MAX_DURATION_SEC) throw new Error('مدة التصدير تتجاوز ساعتين');

  if (typeof s.includeAudio !== 'boolean') throw new Error('includeAudio: يجب أن يكون قيمة منطقية');
  if (s.qualityMode !== 'crf' && s.qualityMode !== 'bitrate') {
    throw new Error('وضع الجودة يجب أن يكون crf أو bitrate');
  }
  const crf = reqRange(s.crf, 0, (format === 'webm' || s.videoCodec === 'av1' || s.videoCodec === 'vp9') ? 63 : 51, 'crf');
  const videoBitrateKbps = reqRange(s.videoBitrateKbps, 100, 100_000, 'معدل بت الفيديو');

  if (!Array.isArray(s.audio)) throw new Error('audio: يجب أن تكون مصفوفة');
  if (s.audio.length > 200) throw new Error('عدد مقاطع الصوت يتجاوز 200');
  const audio: ExportAudioInput[] = s.audio.map((raw, i) => {
    const what = `مقطع الصوت ${i + 1}`;
    if (!isRecord(raw)) throw new Error(`${what}: يجب أن يكون كائناً`);
    rejectUnknownKeys(raw, AUDIO_KEYS, what);
    if (typeof raw.assetId !== 'string' || raw.assetId.length === 0 || raw.assetId.includes('\0')) {
      throw new Error(`${what}: assetId غير صالح`);
    }
    const startSec = reqRange(raw.startSec, 0, MAX_DURATION_SEC, `${what} startSec`);
    const clipDuration = reqFinite(raw.durationSec, `${what} durationSec`);
    if (clipDuration <= 0) throw new Error(`${what}: durationSec يجب أن يكون أكبر من صفر`);
    if (startSec + clipDuration > durationSec + 1) {
      throw new Error(`${what}: نهاية المقطع تتجاوز مدة التصدير`);
    }
    return {
      assetId: raw.assetId,
      path: reqPathString(raw.path, `${what} path`),
      startSec,
      durationSec: clipDuration,
      sourceInSec: reqRange(raw.sourceInSec, 0, MAX_DURATION_SEC * 20, `${what} sourceInSec`),
      speed: reqRange(raw.speed, 0.05, 20, `${what} speed`),
      gainDb: reqRange(raw.gainDb, -96, 24, `${what} gainDb`),
      pan: reqRange(raw.pan, -1, 1, `${what} pan`),
      trackId: typeof raw.trackId === 'string' && raw.trackId.length > 0 && !raw.trackId.includes('\0')
        ? raw.trackId : (() => { throw new Error(`${what}: trackId غير صالح`); })(),
      trackAudio: validateTrackAudio(raw.trackAudio, `${what} trackAudio`),
      ...(raw.audioFx !== undefined ? { audioFx: normalizeAudioFx(raw.audioFx as AudioFxSettings) } : {}),
      ...(raw.reverse !== undefined ? { reverse: raw.reverse === true } : {}),
    };
  });

  const videoCodec = (s.videoCodec ?? defaultVideoCodec53(format)) as VideoCodec53;
  if (!['h264', 'h265', 'av1', 'vp9'].includes(videoCodec)) throw new Error('ترميز فيديو غير مدعوم');
  if (FORMAT_VIDEO_CODECS53[format].length > 0 && !FORMAT_VIDEO_CODECS53[format].includes(videoCodec)) {
    throw new Error(`ترميز ${videoCodec} غير متوافق مع حاوية ${format}`);
  }
  const audioCodec = (s.audioCodec ?? defaultAudioCodec53(format)) as AudioCodec53;
  if (!['aac', 'opus', 'mp3', 'wav'].includes(audioCodec)) throw new Error('ترميز صوت غير مدعوم');
  if (FORMAT_AUDIO_CODECS53[format].length > 0 && !FORMAT_AUDIO_CODECS53[format].includes(audioCodec)) {
    throw new Error(`ترميز صوت ${audioCodec} غير متوافق مع حاوية ${format}`);
  }
  const audioBitrateKbps = s.audioBitrateKbps === undefined
    ? (audioCodec === 'opus' ? 160 : 192) // 5.2 defaults preserved
    : reqRange(s.audioBitrateKbps, 32, 512, 'معدل بت الصوت');
  const sampleRate = s.sampleRate === undefined ? 48000 : reqFinite(s.sampleRate, 'معدل العينة');
  if (!(SAMPLE_RATES53 as readonly number[]).includes(sampleRate)) {
    throw new Error(`معدل العينة يجب أن يكون أحد: ${SAMPLE_RATES53.join(', ')}`);
  }
  const frameRateMode = (s.frameRateMode ?? 'cfr') as FrameRateMode53;
  if (frameRateMode !== 'cfr' && frameRateMode !== 'vfr') throw new Error('وضع معدل الإطارات يجب أن يكون cfr أو vfr');
  const encoderPreset = s.encoderPreset === undefined ? undefined : String(s.encoderPreset);
  if (encoderPreset !== undefined
    && !['ultrafast','superfast','veryfast','faster','fast','medium','slow','slower'].includes(encoderPreset)) {
    throw new Error('preset ترميز غير مدعوم');
  }
  const hwEncoder = s.hwEncoder === undefined ? undefined : String(s.hwEncoder);
  if (hwEncoder !== undefined
    && !/^(h264|hevc|av1)_(nvenc|qsv|amf|vaapi|videotoolbox)$/.test(hwEncoder)) {
    throw new Error('مشفّر عتادي غير مدعوم');
  }
  return {
    format, width, height, fps: { num, den }, frameCount,
    includeAudio: s.includeAudio, qualityMode: s.qualityMode,
    crf, videoBitrateKbps, audio,
    masterAudio: validateMasterAudio(s.masterAudio, 'masterAudio'),
    ducking: validateDucking(s.ducking, 'ducking'),
    videoCodec, audioCodec, audioBitrateKbps, sampleRate, frameRateMode,
    ...(encoderPreset ? { encoderPreset } : {}),
    ...(hwEncoder ? { hwEncoder } : {}),
  };
}

// ------------------------------------------------------------ ffmpeg args

/** Compact number formatting for filter graphs (max 6 decimals). */
function fmt(n: number): string {
  return String(Number(n.toFixed(6)));
}

/** Decompose a playback speed into atempo stages, each within 0.5..2. */
function atempoChain(speed: number): string {
  const stages: number[] = [];
  let remaining = speed;
  while (remaining > 2) { stages.push(2); remaining /= 2; }
  while (remaining < 0.5) { stages.push(0.5); remaining /= 0.5; }
  stages.push(remaining);
  return stages.map((f) => `atempo=${fmt(f)}`).join(',');
}

export function buildExportArgs(settings: ExportJobSettings, tempPath: string): string[] {
  const s = validateExportSettings(settings);
  reqPathString(tempPath, 'مسار الملف المؤقت');
  const durationSec = (s.frameCount * s.fps.den) / s.fps.num;
  const clips = s.includeAudio ? s.audio : [];

  const audioOnly = s.format === 'wav' || s.format === 'mp3';
  const args: string[] = ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-y'];
  if (s.hwEncoder?.endsWith('_vaapi')) {
    args.push('-vaapi_device', '/dev/dri/renderD128');
  }
  if (!audioOnly) {
    // Input 0: raw RGBA frames from the renderer over stdin.
    args.push(
      '-f', 'rawvideo', '-pix_fmt', 'rgba',
      '-s', `${s.width}x${s.height}`,
      '-r', `${s.fps.num}/${s.fps.den}`,
      '-i', 'pipe:0',
    );
  }
  for (const clip of clips) args.push('-i', clip.path);
  if ((s.includeAudio || audioOnly) && clips.length === 0) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  }

  const gif = s.format === 'gif';
  if (gif) {
    const fpsOut = Math.min(20, Math.max(1, Math.round(s.fps.num / s.fps.den)));
    const wOut = Math.min(960, s.width);
    args.push('-filter_complex',
      `[0:v]fps=${fpsOut},scale=${wOut}:-1:flags=lanczos,split[a][b];` +
      `[a]palettegen=max_colors=256:stats_mode=diff[p];` +
      `[b][p]paletteuse=dither=bayer:bayer_scale=3[out]`);
    args.push('-map', '[out]', '-an', '-frames:v', String(s.frameCount), '-loop', '0', tempPath);
    return args;
  }
  if (s.includeAudio || audioOnly) {
    args.push('-filter_complex', buildAudioGraph(clips, s.masterAudio, s.ducking, durationSec, audioOnly ? 0 : 1));
  }
  const audioArgs53 = (): string[] => {
    const codec = s.audioCodec ?? defaultAudioCodec53(s.format);
    const out = ['-c:a', AUDIO_ENCODER53[codec]];
    if (codec !== 'wav') out.push('-b:a', `${Math.round(s.audioBitrateKbps ?? 192)}k`);
    out.push('-ar', String(s.sampleRate ?? 48000), '-ac', '2');
    return out;
  };
  if (audioOnly) {
    args.push('-map', '[aout]', '-vn', ...audioArgs53());
    args.push('-t', fmt(durationSec), tempPath);
    return args;
  }
  args.push('-map', '0:v:0');
  if (s.includeAudio) args.push('-map', '[aout]');
  else args.push('-an');
  args.push('-frames:v', String(s.frameCount));
  // Frames arrive CFR by construction; vfr lets the muxer keep encoder
  // timestamps instead of forcing a constant rate grid.
  args.push('-fps_mode', s.frameRateMode === 'vfr' ? 'vfr' : 'cfr');

  const vcodec = s.videoCodec ?? defaultVideoCodec53(s.format);
  const preset = s.encoderPreset ?? 'veryfast';
  if (s.hwEncoder) {
    // 6.0 hardware encode (probed in main before the job starts; a failed
    // probe never reaches here, so no silent software substitution).
    if (s.hwEncoder.endsWith('_vaapi')) {
      args.push('-vf', 'format=nv12,hwupload');
    }
    args.push('-c:v', s.hwEncoder);
    if (s.hwEncoder.endsWith('_nvenc')) {
      const nvPreset = { ultrafast: 'p1', superfast: 'p2', veryfast: 'p3', faster: 'p4', fast: 'p5', medium: 'p6', slow: 'p7', slower: 'p7' }[preset] ?? 'p4';
      args.push('-preset', nvPreset, '-pix_fmt', 'yuv420p');
      if (s.qualityMode === 'crf') args.push('-rc', 'vbr', '-cq', fmt(s.crf));
      else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    } else if (s.hwEncoder.endsWith('_qsv')) {
      args.push('-preset', preset, '-pix_fmt', 'nv12');
      if (s.qualityMode === 'crf') args.push('-global_quality', fmt(s.crf));
      else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    } else if (s.hwEncoder.endsWith('_amf')) {
      args.push('-quality', 'balanced', '-pix_fmt', 'yuv420p');
      if (s.qualityMode === 'crf') args.push('-rc', 'cqp', '-qp_i', fmt(s.crf), '-qp_p', fmt(s.crf));
      else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    } else if (s.hwEncoder.endsWith('_videotoolbox')) {
      args.push('-pix_fmt', 'yuv420p');
      if (s.qualityMode === 'crf') args.push('-q:v', fmt(Math.max(1, 100 - s.crf * 2)));
      else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    } else { // vaapi
      if (s.qualityMode === 'crf') args.push('-qp', fmt(s.crf));
      else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    }
    if (vcodec === 'h265') args.push('-tag:v', 'hvc1');
  } else if (vcodec === 'h264' || vcodec === 'h265') {
    args.push('-c:v', VIDEO_ENCODER53[vcodec], '-pix_fmt', 'yuv420p', '-preset', preset);
    if (s.qualityMode === 'crf') args.push('-crf', fmt(s.crf));
    else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    if (vcodec === 'h265') args.push('-tag:v', 'hvc1'); // Apple/QuickTime compat
  } else if (vcodec === 'av1') {
    // SVT-AV1 preset scale is numeric 0(slowest)..13(fastest).
    const svtPreset = { ultrafast: 12, superfast: 11, veryfast: 10, faster: 9, fast: 8, medium: 6, slow: 4, slower: 2 }[preset] ?? 10;
    args.push('-c:v', 'libsvtav1', '-pix_fmt', 'yuv420p', '-preset', String(svtPreset));
    if (s.qualityMode === 'crf') args.push('-crf', fmt(s.crf));
    else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
  } else {
    args.push('-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-row-mt', '1');
    if (s.qualityMode === 'crf') args.push('-crf', fmt(s.crf), '-b:v', '0');
    else args.push('-b:v', `${Math.round(s.videoBitrateKbps)}k`);
    args.push('-deadline', 'good', '-cpu-used', '4');
  }
  if (s.includeAudio) args.push(...audioArgs53());
  if (s.format === 'mp4' || s.format === 'mov') args.push('-movflags', '+faststart');
  args.push(tempPath);
  return args;
}


/**
 * Phase-4 audio graph: clip chains -> per-track buses (EQ/compressor/
 * gain/pan) -> voice/music/other buses with sidechain ducking -> master
 * (EQ/compressor/gain/loudnorm target/limiter). Input indices start at
 * `firstInput` (1 for export where 0 is raw video, 0 for audio-only).
 * Ducking uses ffmpeg sidechaincompress keyed by the voice bus; the
 * ratio is mapped from the requested amount (documented approximation:
 * preview uses an analyzed gain envelope with the same amount/threshold).
 */
export function buildAudioGraph(
  clips: ExportAudioInput[], master: MasterAudio, ducking: DuckingSettings,
  durationSec: number, firstInput: number,
): string {
  const chains: string[] = [];
  if (clips.length === 0) {
    chains.push(`[${firstInput}:a]apad,atrim=0:${fmt(durationSec)},asetpts=PTS-STARTPTS[aout]`);
    return chains.join(';');
  }
  clips.forEach((clip, i) => {
    const sourceEnd = clip.sourceInSec + clip.durationSec * clip.speed;
    const angle = ((clip.pan + 1) * Math.PI) / 4;
    const delayMs = Math.round(clip.startSec * 1000);
    const fxChain = clip.audioFx
      ? ffmpegAudioFxChain({ ...clip.audioFx, reverse: false }, 48000) : '';
    chains.push(
      `[${firstInput + i}:a]atrim=start=${fmt(clip.sourceInSec)}:end=${fmt(sourceEnd)},` +
      `asetpts=PTS-STARTPTS${clip.reverse ? ',areverse' : ''},${atempoChain(clip.speed)},aresample=48000` +
      `${fxChain ? ',' + fxChain : ''},` +
      `aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `volume=${fmt(clip.gainDb)}dB,` +
      `pan=stereo|c0=${fmt(Math.cos(angle))}*c0|c1=${fmt(Math.sin(angle))}*c1,` +
      `adelay=${delayMs}|${delayMs}[seg${i}]`,
    );
  });
  // Group segments into track buses.
  const trackIds = [...new Set(clips.map((c) => c.trackId))];
  const busLabel = new Map<string, string>();
  trackIds.forEach((trackId, ti) => {
    const members = clips.map((c, i) => ({ c, i })).filter(({ c }) => c.trackId === trackId);
    const ta = members[0]!.c.trackAudio;
    const labels = members.map(({ i }) => `[seg${i}]`).join('');
    const mix = members.length > 1
      ? `${labels}amix=inputs=${members.length}:duration=longest:normalize=0`
      : `${labels}anull`;
    const angle = ((ta.pan + 1) * Math.PI) / 4;
    const filters = [
      ...ffmpegEqFilters(ta.eq),
      ...(ffmpegCompressorFilter(ta.compressor) ? [ffmpegCompressorFilter(ta.compressor)!] : []),
      `volume=${fmt(ta.gainDb)}dB`,
      `pan=stereo|c0=${fmt(Math.cos(angle))}*c0|c1=${fmt(Math.sin(angle))}*c1`,
    ];
    const label = `bus${ti}`;
    chains.push(`${mix},${filters.join(',')}[${label}]`);
    busLabel.set(trackId, label);
  });
  const roleOf = (trackId: string) => clips.find((c) => c.trackId === trackId)!.trackAudio.role;
  const group = (role: string): string[] => trackIds.filter((t) => roleOf(t) === role).map((t) => busLabel.get(t)!);
  const voice = group('voice'), music = group('music');
  const other = trackIds.filter((t) => roleOf(t) === 'none').map((t) => busLabel.get(t)!);
  const mixGroup = (labels: string[], out: string): void => {
    if (labels.length === 0) return;
    if (labels.length === 1) chains.push(`[${labels[0]}]anull[${out}]`);
    else chains.push(`${labels.map((l) => `[${l}]`).join('')}amix=inputs=${labels.length}:duration=longest:normalize=0[${out}]`);
  };
  const finalLabels: string[] = [];
  if (ducking.enabled && voice.length > 0 && music.length > 0) {
    mixGroup(voice, 'voicebus');
    mixGroup(music, 'musicbus');
    chains.push('[voicebus]asplit=2[voiceout][voicekey]');
    const threshold = Math.pow(10, ducking.thresholdDb / 20);
    const ratio = Math.min(20, 1 + ducking.amountDb / 2);
    chains.push(
      `[musicbus][voicekey]sidechaincompress=threshold=${fmt(threshold)}:ratio=${fmt(ratio)}` +
      `:attack=${fmt(ducking.attackMs)}:release=${fmt(ducking.releaseMs)}:makeup=1[ducked]`,
    );
    finalLabels.push('voiceout', 'ducked');
  } else {
    finalLabels.push(...trackIds.map((t) => busLabel.get(t)!));
  }
  if (ducking.enabled && voice.length > 0 && music.length > 0) finalLabels.push(...other);
  const masterFilters = [
    ...ffmpegEqFilters(master.eq),
    ...(ffmpegCompressorFilter(master.compressor) ? [ffmpegCompressorFilter(master.compressor)!] : []),
    `volume=${fmt(master.gainDb)}dB`,
    ...(master.loudnessTargetLufs !== null
      ? [`loudnorm=I=${fmt(master.loudnessTargetLufs)}:TP=${fmt(master.limiterCeilingDb)}:LRA=11`]
      : []),
    ffmpegLimiterFilter(master.limiterCeilingDb),
    'aresample=48000',
    `apad,atrim=0:${fmt(durationSec)},asetpts=PTS-STARTPTS`,
  ];
  const finalMix = finalLabels.length > 1
    ? `${finalLabels.map((l) => `[${l}]`).join('')}amix=inputs=${finalLabels.length}:duration=longest:normalize=0,`
    : `[${finalLabels[0]}]`;
  chains.push(`${finalMix}${masterFilters.join(',')}[aout]`);
  return chains.join(';');
}

/** Args to render only the mix (for loudness measurement) to a WAV file. */
export function buildMixRenderArgs(
  clips: ExportAudioInput[], master: MasterAudio, ducking: DuckingSettings,
  durationSec: number, outPath: string,
): string[] {
  reqPathString(outPath, 'مسار ملف المزيج');
  const args: string[] = ['-hide_banner', '-nostats', '-y'];
  if (clips.length === 0) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
  } else {
    for (const clip of clips) args.push('-i', clip.path);
  }
  args.push('-filter_complex', buildAudioGraph(clips, master, ducking, durationSec, 0));
  args.push('-map', '[aout]', '-c:a', 'pcm_f32le', '-ar', '48000', '-ac', '2', outPath);
  return args;
}

export function buildProxyArgs(
  inputPath: string, tempPath: string, plan?: ProxyPlan52,
): string[] {
  reqPathString(inputPath, 'مسار الإدخال');
  reqPathString(tempPath, 'مسار الملف المؤقت');
  const vf = plan
    ? `scale=w=${plan.width}:h=${plan.height}:flags=bicubic,`
      + "fps=fps='min(30,source_fps)'"
    : "scale=w='min(960,iw)':h='min(540,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,"
      + "fps=fps='min(30,source_fps)'";
  return [
    '-hide_banner', '-nostats', '-progress', 'pipe:1', '-y',
    '-i', inputPath,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', vf,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
    '-movflags', '+faststart',
    tempPath,
  ];
}

// ------------------------------------------------------------ ffprobe check

export async function verifyExportFile(filePath: string, ffprobePath?: string): Promise<ExportSummary> {
  reqPathString(filePath, 'مسار الملف');
  const stat = await fs.stat(filePath);
  if (!stat.isFile() || stat.size === 0) throw new Error('ملف التصدير فارغ أو غير موجود');
  const { probe, hasVideo, hasAudio } = parseFfprobeJson(await runFfprobe(filePath, ffprobePath));
  if (!hasVideo && !hasAudio) {
    throw new Error('ملف التصدير لا يحتوي مساراً صالحاً');
  }
  const summary: ExportSummary = {
    durationSec: probe.durationSec ?? 0,
    width: probe.width ?? 0,
    height: probe.height ?? 0,
    fps: probe.fps ? probe.fps.num / probe.fps.den : 0,
    videoCodec: probe.videoCodec ?? '',
    hasAudio,
    sizeBytes: stat.size,
  };
  if (hasAudio && probe.audioCodec) summary.audioCodec = probe.audioCodec;
  return summary;
}

// ------------------------------------------------------------ child helpers

const STDERR_TAIL = 8192;
const KILL_GRACE_MS = 3000;

interface ChildHandle {
  child: ChildProcess;
  /** Resolves with the exit code (null if killed by signal / spawn error). */
  closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  stderrTail: () => string;
}

function spawnFfmpeg(
  ffmpegPath: string,
  args: string[],
  onProgress: (key: string, value: string) => void,
  stdinPipe: boolean,
): ChildHandle {
  const child = spawn(ffmpegPath, args, {
    windowsHide: true,
    stdio: [stdinPipe ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
  let tail = '';
  child.stderr?.on('data', (d: Buffer) => {
    tail = (tail + d.toString('utf8')).slice(-STDERR_TAIL);
  });
  let lineBuf = '';
  child.stdout?.on('data', (d: Buffer) => {
    lineBuf += d.toString('utf8');
    let idx: number;
    while ((idx = lineBuf.indexOf('\n')) >= 0) {
      const line = lineBuf.slice(0, idx).trim();
      lineBuf = lineBuf.slice(idx + 1);
      const eq = line.indexOf('=');
      if (eq > 0) onProgress(line.slice(0, eq), line.slice(eq + 1));
    }
  });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    let settled = false;
    child.on('error', () => {
      if (!settled) { settled = true; resolve({ code: null, signal: null }); }
    });
    child.on('close', (code, signal) => {
      if (!settled) { settled = true; resolve({ code, signal }); }
    });
  });
  return { child, closed, stderrTail: () => tail };
}

function lastErrorLine(tail: string): string {
  const lines = tail.split('\n').map((l) => l.trim()).filter(Boolean);
  return (lines[lines.length - 1] ?? '').slice(0, 300);
}

async function killChild(handle: ChildHandle): Promise<void> {
  const { child } = handle;
  if (child.exitCode !== null || child.signalCode !== null) { await handle.closed; return; }
  child.kill('SIGTERM');
  const exited = await Promise.race([
    handle.closed.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), KILL_GRACE_MS)),
  ]);
  if (!exited) {
    child.kill('SIGKILL');
    await Promise.race([
      handle.closed,
      new Promise((r) => setTimeout(r, KILL_GRACE_MS)),
    ]);
  }
}

async function fsyncFileAndDir(filePath: string): Promise<void> {
  try {
    const handle = await fs.open(filePath, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
  } catch { /* best effort */ }
  try {
    const dir = await fs.open(path.dirname(filePath), 'r');
    try { await dir.sync(); } finally { await dir.close(); }
  } catch { /* directory fsync unsupported on some platforms */ }
}

// --------------------------------------------------------------- ExportJob

export interface ExportJobOptions {
  ffmpegPath?: string;
  ffprobePath?: string;
  onUpdate?: (info: ExportJobInfo) => void;
}

export class ExportJob {
  readonly id = newId();
  readonly settings: ExportJobSettings;
  readonly targetPath: string;
  /** Hidden temp file beside the target; renamed onto it on success. */
  readonly tempPath: string;

  private _state: ExportJobState = 'queued';
  private readonly ffmpegPath: string;
  private readonly ffprobePath?: string;
  private readonly onUpdate?: (info: ExportJobInfo) => void;

  private handle: ChildHandle | null = null;
  private framesWritten = 0;
  private framesEncoded = 0;
  private nextIndex = 0;
  private writeChain: Promise<void> = Promise.resolve();
  private error: string | undefined;
  private summary: ExportSummary | undefined;
  private cancelRequested = false;
  private readonly eta = new EtaEstimator53();
  private etaSec: number | null = null;
  private finishPromise: Promise<ExportJobInfo> | null = null;
  private cancelPromise: Promise<void> | null = null;
  private readonly waitPromise: Promise<ExportJobInfo>;
  private resolveWait!: (info: ExportJobInfo) => void;

  constructor(settings: ExportJobSettings, targetPath: string, opts: ExportJobOptions = {}) {
    this.settings = validateExportSettings(settings);
    reqPathString(targetPath, 'مسار الهدف');
    this.targetPath = path.resolve(targetPath);
    const dir = path.dirname(this.targetPath);
    const base = path.basename(this.targetPath, path.extname(this.targetPath));
    this.tempPath = path.join(dir, `.${base}.yous-tmp-${this.id}.${this.settings.format}`);
    this.ffmpegPath = opts.ffmpegPath ?? 'ffmpeg';
    this.ffprobePath = opts.ffprobePath;
    this.onUpdate = opts.onUpdate;
    this.waitPromise = new Promise((resolve) => { this.resolveWait = resolve; });
  }

  get state(): ExportJobState { return this._state; }

  info(): ExportJobInfo {
    const progress = this._state === 'done'
      ? 1
      : Math.min(1, Math.max(this.framesWritten, this.framesEncoded) / this.settings.frameCount);
    const info: ExportJobInfo = {
      id: this.id,
      state: this._state,
      progress,
      framesWritten: this.framesWritten,
      frameCount: this.settings.frameCount,
      targetName: path.basename(this.targetPath),
    };
    info.etaSec = this._state === 'running' ? this.etaSec : null;
    info.resumable = this._state === 'canceled' || this._state === 'failed';
    if (this.error !== undefined) info.error = this.error;
    if (this.summary !== undefined) info.summary = { ...this.summary };
    return info;
  }

  private setState(state: ExportJobState, error?: string): void {
    this._state = state;
    if (error !== undefined) this.error = error;
    const info = this.info();
    try { this.onUpdate?.(info); } catch { /* listener errors must not break the job */ }
    if (state === 'done' || state === 'failed' || state === 'canceled') {
      this.resolveWait(info);
    }
  }

  private get terminal(): boolean {
    return this._state === 'done' || this._state === 'failed' || this._state === 'canceled';
  }

  start(): void {
    if (this._state === 'running') return;
    if (this.terminal) throw new Error('لا يمكن بدء مهمة تصدير منتهية');
    try {
      // Ensure the target directory exists before ffmpeg tries to write.
      mkdirSync(path.dirname(this.targetPath), { recursive: true });
      this.handle = spawnFfmpeg(
        this.ffmpegPath,
        buildExportArgs(this.settings, this.tempPath),
        (key, value) => {
          if (key === 'frame') {
            const n = Number(value);
            if (Number.isFinite(n) && n > this.framesEncoded) {
              this.framesEncoded = n;
              try { this.onUpdate?.(this.info()); } catch { /* ignore */ }
            }
          }
        },
        true,
      );
    } catch (err) {
      this.setState('failed', err instanceof Error ? err.message : String(err));
      return;
    }
    this.setState('running');
    const handle = this.handle;
    // Prevent unhandled EPIPE when ffmpeg dies while we are writing.
    handle.child.stdin?.on('error', () => { /* surfaced via writeFrame/close */ });
    void handle.closed.then(({ code, signal }) => {
      // Early nonzero exit (bad audio file, encoder error, ...): fail now
      // unless finish()/cancel() is already driving the shutdown.
      if (this._state === 'running' && !this.cancelRequested && !this.finishPromise && code !== 0) {
        const detail = lastErrorLine(handle.stderrTail());
        void this.failJob(
          `فشل ffmpeg (${signal ?? code ?? 'spawn error'})${detail ? `: ${detail}` : ''}`,
        );
      }
    });
  }

  /**
   * Write one RGBA frame. Frames must arrive in strict index order and be
   * exactly width*height*4 bytes. Awaits pipe drain (backpressure); frames
   * are never accumulated in memory.
   */
  async writeFrame(index: number, data: Uint8Array): Promise<void> {
    if (this._state !== 'running' || !this.handle) {
      throw new Error(`لا يمكن كتابة إطار: حالة المهمة ${this._state}`);
    }
    const expectedBytes = this.settings.width * this.settings.height * 4;
    if (data.byteLength !== expectedBytes) {
      throw new Error(`حجم الإطار ${data.byteLength} لا يساوي ${expectedBytes} بايت`);
    }
    if (index !== this.nextIndex) {
      throw new Error(`تسلسل إطارات خاطئ: متوقع ${this.nextIndex} ووصل ${index}`);
    }
    if (index >= this.settings.frameCount) throw new Error('تجاوز عدد إطارات التصدير');
    this.nextIndex += 1;
    const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const task = this.writeChain.then(() => this.writeChunk(buf));
    // Keep the chain alive for ordering even if this write fails.
    this.writeChain = task.catch(() => undefined);
    await task;
    this.framesWritten += 1;
    this.etaSec = this.eta.update(this.framesWritten, this.settings.frameCount, Date.now());
  }

  private writeChunk(buf: Buffer): Promise<void> {
    const stdin = this.handle?.child.stdin;
    if (!stdin || stdin.destroyed || stdin.writableEnded) {
      return Promise.reject(new Error('أنبوب إدخال ffmpeg مغلق'));
    }
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = (): void => {
        stdin.off('drain', onDrain);
        stdin.off('error', onError);
        stdin.off('close', onClose);
      };
      const done = (err?: Error): void => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err); else resolve();
      };
      const onDrain = (): void => done();
      const onError = (err: Error): void => done(err);
      const onClose = (): void => done(new Error('أُغلق أنبوب إدخال ffmpeg أثناء الكتابة'));
      const flushed = stdin.write(buf, (err) => {
        if (err) done(err);
        else if (flushed) done();
        // else: wait for 'drain' (backpressure)
      });
      if (!flushed) stdin.once('drain', onDrain);
      stdin.once('error', onError);
      stdin.once('close', onClose);
    });
  }

  /** Close stdin, wait for ffmpeg, verify, atomically rename onto target. */
  finish(): Promise<ExportJobInfo> {
    if (this.terminal) return Promise.resolve(this.info());
    if (this.cancelPromise) return this.waitPromise;
    if (!this.finishPromise) this.finishPromise = this.doFinish();
    return this.finishPromise;
  }

  private async doFinish(): Promise<ExportJobInfo> {
    if (this._state === 'queued') {
      await this.failJob('استُدعي finish قبل بدء مهمة التصدير');
      return this.info();
    }
    try {
      await this.writeChain;
      if (this.cancelRequested) return this.completeCancel();
      const expectedFrames = (this.settings.format === 'wav' || this.settings.format === 'mp3')
        ? 0 : this.settings.frameCount;
      if (this.framesWritten !== expectedFrames) {
        throw new Error(
          `إطارات ناقصة: كُتب ${this.framesWritten} من ${expectedFrames}`,
        );
      }
      const handle = this.handle!;
      handle.child.stdin?.end();
      const { code, signal } = await handle.closed;
      if (this.cancelRequested) return this.completeCancel();
      if (code !== 0) {
        const detail = lastErrorLine(handle.stderrTail());
        throw new Error(`فشل ffmpeg (${signal ?? code ?? 'spawn error'})${detail ? `: ${detail}` : ''}`);
      }
      const summary = await verifyExportFile(this.tempPath, this.ffprobePath);
      if (this.cancelRequested) return this.completeCancel();
      const audioOnly = this.settings.format === 'wav' || this.settings.format === 'mp3';
      const gif = this.settings.format === 'gif';
      if (!audioOnly && !gif
        && (summary.width !== this.settings.width || summary.height !== this.settings.height)) {
        throw new Error('أبعاد الملف الناتج لا تطابق إعدادات التصدير');
      }
      if (gif && (summary.width > 960 || summary.width === 0)) {
        throw new Error('أبعاد GIF الناتج خارج الحدود المعلنة');
      }
      const expectAudio = audioOnly ? true : gif ? false : this.settings.includeAudio;
      if (summary.hasAudio !== expectAudio) {
        throw new Error('مسار الصوت في الملف الناتج لا يطابق إعدادات التصدير');
      }
      await fsyncFileAndDir(this.tempPath);
      await fs.rename(this.tempPath, this.targetPath);
      await fsyncFileAndDir(this.targetPath);
      this.summary = summary;
      this.setState('done');
    } catch (err) {
      if (this.cancelRequested) return this.completeCancel();
      await this.failJob(err instanceof Error ? err.message : String(err));
    }
    return this.info();
  }

  private async failJob(message: string): Promise<void> {
    if (this.terminal) return;
    if (this.handle) {
      this.handle.child.stdin?.destroy();
      await killChild(this.handle);
    }
    await fs.unlink(this.tempPath).catch(() => undefined);
    if (!this.terminal) this.setState('failed', message);
  }

  private async completeCancel(): Promise<ExportJobInfo> {
    if (this.handle) {
      this.handle.child.stdin?.destroy();
      await killChild(this.handle);
    }
    await fs.unlink(this.tempPath).catch(() => undefined);
    if (!this.terminal) this.setState('canceled');
    return this.info();
  }

  async cancel(): Promise<void> {
    if (this.terminal) return;
    if (this._state === 'queued') {
      this.cancelRequested = true;
      this.setState('canceled');
      return;
    }
    this.cancelRequested = true;
    if (this.finishPromise) {
      // Unblock finish(): it observes cancelRequested at its checkpoints.
      this.handle?.child.stdin?.destroy();
      this.handle?.child.kill('SIGTERM');
      await this.finishPromise;
      return;
    }
    if (!this.cancelPromise) {
      this.cancelPromise = this.completeCancel().then(() => undefined);
    }
    await this.cancelPromise;
  }

  wait(): Promise<ExportJobInfo> {
    return this.waitPromise;
  }
}

// ------------------------------------------------------------- ExportQueue

export interface ExportQueueOptions {
  maxConcurrent?: number;
  onUpdate?: (info: ExportJobInfo) => void;
  /** Called right after a job starts; the owner then feeds it frames. */
  onReady?: (job: ExportJob) => void;
  ffmpegPath?: string;
  ffprobePath?: string;
}

export class ExportQueue {
  private readonly maxConcurrent: number;
  private readonly opts: ExportQueueOptions;
  private readonly jobs = new Map<string, ExportJob>();
  private readonly pending: ExportJob[] = [];
  private running = 0;

  constructor(opts: ExportQueueOptions = {}) {
    this.opts = opts;
    this.maxConcurrent = reqIntIn(opts.maxConcurrent ?? 1, 1, 16, 'maxConcurrent');
  }

  enqueue(settings: ExportJobSettings, targetPath: string): ExportJob {
    const job = new ExportJob(settings, targetPath, {
      ffmpegPath: this.opts.ffmpegPath,
      ffprobePath: this.opts.ffprobePath,
      onUpdate: this.opts.onUpdate,
    });
    this.jobs.set(job.id, job);
    this.pending.push(job);
    this.pump();
    return job;
  }

  /** 5.2: custom FFmpeg chosen/cleared in settings applies to new jobs. */
  setFfmpegPaths(ffmpegPath?: string, ffprobePath?: string): void {
    this.opts.ffmpegPath = ffmpegPath;
    this.opts.ffprobePath = ffprobePath;
  }

  get(id: string): ExportJob | undefined {
    return this.jobs.get(id);
  }

  list(): ExportJobInfo[] {
    return [...this.jobs.values()].map((j) => j.info());
  }

  async cancel(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.state === 'done' || job.state === 'failed' || job.state === 'canceled') {
      return false;
    }
    const idx = this.pending.indexOf(job);
    if (idx >= 0) this.pending.splice(idx, 1);
    await job.cancel();
    return true;
  }

  private pump(): void {
    while (this.running < this.maxConcurrent && this.pending.length > 0) {
      const job = this.pending.shift()!;
      if (job.state !== 'queued') continue;
      this.running += 1;
      job.start();
      try { this.opts.onReady?.(job); } catch { void job.cancel(); }
      void job.wait().then(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }
}

// ------------------------------------------------------------ ProxyManager

export interface ProxyManagerOptions {
  maxConcurrent?: number;
  maxCacheBytes?: number;
  ffmpegPath?: string;
  onUpdate?: (status: ProxyStatus) => void;
}

interface ProxyEntry {
  asset: ProxyAssetInput;
  handle: ChildHandle | null;
  tempPath: string;
  cancelRequested: boolean;
  started: boolean;
  promise: Promise<ProxyStatus>;
  resolve: (status: ProxyStatus) => void;
}

const DEFAULT_MAX_CACHE_BYTES = 2 * 1024 * 1024 * 1024;

export class ProxyManager {
  readonly cacheDir: string;
  private readonly maxConcurrent: number;
  private readonly maxCacheBytes: number;
  private ffmpegPath: string;
  private readonly onUpdate?: (status: ProxyStatus) => void;
  private readonly statuses = new Map<string, { status: ProxyStatus; hash: string }>();
  private readonly entries = new Map<string, ProxyEntry>();
  private readonly pending: ProxyEntry[] = [];
  private running = 0;

  constructor(cacheDir: string, opts: ProxyManagerOptions = {}) {
    reqPathString(cacheDir, 'مجلد كاش البروكسي');
    this.cacheDir = path.resolve(cacheDir);
    this.maxConcurrent = reqIntIn(opts.maxConcurrent ?? 2, 1, 16, 'maxConcurrent');
    const maxCache = opts.maxCacheBytes ?? DEFAULT_MAX_CACHE_BYTES;
    if (!Number.isFinite(maxCache) || maxCache <= 0) throw new Error('maxCacheBytes غير صالح');
    this.maxCacheBytes = maxCache;
    this.ffmpegPath = opts.ffmpegPath ?? 'ffmpeg';
    this.onUpdate = opts.onUpdate;
  }

  setFfmpegPath(ffmpegPath?: string): void {
    this.ffmpegPath = ffmpegPath ?? 'ffmpeg';
  }

  private cachePathForHash(hash: string): string {
    return path.join(this.cacheDir, `${hash}.mp4`);
  }

  private static isValidAsset(asset: ProxyAssetInput): boolean {
    return Boolean(asset)
      && typeof asset.assetId === 'string' && asset.assetId.length > 0
      && asset.kind === 'video'
      && typeof asset.contentHash === 'string' && HASH_RE.test(asset.contentHash);
  }

  private setStatus(assetId: string, hash: string, status: ProxyStatus): void {
    this.statuses.set(assetId, { status: { ...status }, hash });
    try { this.onUpdate?.({ ...status }); } catch { /* ignore listener errors */ }
  }

  statusFor(asset: ProxyAssetInput): ProxyStatus {
    if (!ProxyManager.isValidAsset(asset)) {
      return { assetId: asset?.assetId ?? '', state: 'none', progress: 0 };
    }
    const known = this.statuses.get(asset.assetId);
    if (known && known.hash === asset.contentHash && known.status.state !== 'none') {
      // A recorded ready state is only trusted while the file still exists.
      if (known.status.state !== 'ready' || existsSync(this.cachePathForHash(asset.contentHash))) {
        return { ...known.status };
      }
    }
    if (existsSync(this.cachePathForHash(asset.contentHash))) {
      const status: ProxyStatus = { assetId: asset.assetId, state: 'ready', progress: 1 };
      this.statuses.set(asset.assetId, { status, hash: asset.contentHash });
      return { ...status };
    }
    return { assetId: asset.assetId, state: 'none', progress: 0 };
  }

  pathFor(asset: ProxyAssetInput): string | null {
    if (!ProxyManager.isValidAsset(asset)) return null;
    const p = this.cachePathForHash(asset.contentHash);
    return existsSync(p) ? p : null;
  }

  /**
   * Ensure a proxy exists. Resolves with the final status (ready / failed /
   * canceled); rejects only on invalid input (non-video, bad hash/path).
   */
  async ensure(asset: ProxyAssetInput): Promise<ProxyStatus> {
    if (!asset || typeof asset.assetId !== 'string' || asset.assetId.length === 0) {
      throw new Error('assetId غير صالح');
    }
    if (asset.kind !== 'video') throw new Error('البروكسي للفيديو فقط');
    if (typeof asset.contentHash !== 'string' || !HASH_RE.test(asset.contentHash)) {
      throw new Error('بصمة المحتوى غير صالحة');
    }
    reqPathString(asset.path, 'مسار الأصل');

    const existing = this.entries.get(asset.assetId);
    if (existing) return existing.promise;

    if (existsSync(this.cachePathForHash(asset.contentHash))) {
      const status: ProxyStatus = { assetId: asset.assetId, state: 'ready', progress: 1 };
      this.setStatus(asset.assetId, asset.contentHash, status);
      return status;
    }

    let resolve!: (status: ProxyStatus) => void;
    const promise = new Promise<ProxyStatus>((r) => { resolve = r; });
    const entry: ProxyEntry = {
      asset: { ...asset },
      handle: null,
      tempPath: path.join(this.cacheDir, `.${asset.contentHash}.${process.pid}.${newId()}.tmp.mp4`),
      cancelRequested: false,
      started: false,
      promise,
      resolve,
    };
    this.entries.set(asset.assetId, entry);
    this.setStatus(asset.assetId, asset.contentHash, {
      assetId: asset.assetId, state: 'queued', progress: 0,
    });
    this.pending.push(entry);
    this.pump();
    return promise;
  }

  async cancel(assetId: string): Promise<boolean> {
    const entry = this.entries.get(assetId);
    if (!entry) return false;
    entry.cancelRequested = true;
    if (!entry.started) {
      const idx = this.pending.indexOf(entry);
      if (idx >= 0) this.pending.splice(idx, 1);
      this.finishEntry(entry, { assetId, state: 'canceled', progress: 0 });
      return true;
    }
    if (entry.handle) await killChild(entry.handle);
    await entry.promise;
    return true;
  }

  /** Delete cached proxies that are not queued/running. Returns files removed. */
  async clearCache(): Promise<number> {
    let names: string[];
    try {
      names = await fs.readdir(this.cacheDir);
    } catch {
      return 0;
    }
    const protectedHashes = new Set([...this.entries.values()].map((e) => e.asset.contentHash));
    const protectedTemps = new Set([...this.entries.values()].map((e) => path.basename(e.tempPath)));
    let removed = 0;
    const removedHashes = new Set<string>();
    for (const name of names) {
      const cacheMatch = /^([0-9a-f]{64})\.mp4$/.exec(name);
      const isTemp = name.endsWith('.tmp.mp4');
      if (cacheMatch && !protectedHashes.has(cacheMatch[1]!)) {
        await fs.unlink(path.join(this.cacheDir, name)).catch(() => undefined);
        removed += 1;
        removedHashes.add(cacheMatch[1]!);
      } else if (isTemp && !protectedTemps.has(name)) {
        await fs.unlink(path.join(this.cacheDir, name)).catch(() => undefined);
        removed += 1;
      }
    }
    for (const [assetId, rec] of this.statuses) {
      if (removedHashes.has(rec.hash) && rec.status.state === 'ready') {
        this.statuses.set(assetId, {
          status: { assetId, state: 'none', progress: 0 },
          hash: rec.hash,
        });
      }
    }
    return removed;
  }

  list(): ProxyStatus[] {
    return [...this.statuses.values()].map((r) => ({ ...r.status }));
  }

  private pump(): void {
    while (this.running < this.maxConcurrent && this.pending.length > 0) {
      const entry = this.pending.shift()!;
      if (entry.cancelRequested) continue;
      this.running += 1;
      entry.started = true;
      void this.runEntry(entry).finally(() => {
        this.running -= 1;
        this.pump();
      });
    }
  }

  private finishEntry(entry: ProxyEntry, status: ProxyStatus): void {
    this.entries.delete(entry.asset.assetId);
    this.setStatus(entry.asset.assetId, entry.asset.contentHash, status);
    entry.resolve({ ...status });
  }

  private async runEntry(entry: ProxyEntry): Promise<void> {
    const { asset } = entry;
    const finalPath = this.cachePathForHash(asset.contentHash);
    try {
      await fs.mkdir(this.cacheDir, { recursive: true });
      if (entry.cancelRequested) {
        this.finishEntry(entry, { assetId: asset.assetId, state: 'canceled', progress: 0 });
        return;
      }
      // Another asset with the same content may have produced it meanwhile.
      if (existsSync(finalPath)) {
        this.finishEntry(entry, { assetId: asset.assetId, state: 'ready', progress: 1 });
        return;
      }
      this.setStatus(asset.assetId, asset.contentHash, {
        assetId: asset.assetId, state: 'running', progress: 0,
      });
      const durationSec = asset.durationSec && asset.durationSec > 0 ? asset.durationSec : 0;
      const plan = asset.width && asset.height && asset.width >= 2 && asset.height >= 2
        ? planProxy52(asset.width, asset.height, {
          maxLongEdge: 960, maxHeight: 540, fps: asset.fps ?? 30,
        })
        : undefined;
      entry.handle = spawnFfmpeg(this.ffmpegPath, buildProxyArgs(asset.path, entry.tempPath, plan), (key, value) => {
        if ((key === 'out_time_us' || key === 'out_time_ms') && durationSec > 0) {
          const micros = Number(value);
          if (Number.isFinite(micros) && micros >= 0) {
            const progress = Math.min(0.99, micros / (durationSec * 1_000_000));
            const rec = this.statuses.get(asset.assetId);
            if (rec && progress > rec.status.progress) {
              this.setStatus(asset.assetId, asset.contentHash, {
                assetId: asset.assetId, state: 'running', progress,
              });
            }
          }
        }
      }, false);
      const { code, signal } = await entry.handle.closed;
      if (entry.cancelRequested) {
        await fs.unlink(entry.tempPath).catch(() => undefined);
        this.finishEntry(entry, { assetId: asset.assetId, state: 'canceled', progress: 0 });
        return;
      }
      if (code !== 0) {
        const detail = lastErrorLine(entry.handle.stderrTail());
        await fs.unlink(entry.tempPath).catch(() => undefined);
        this.finishEntry(entry, {
          assetId: asset.assetId, state: 'failed', progress: 0,
          error: `فشل توليد البروكسي (${signal ?? code ?? 'spawn error'})${detail ? `: ${detail}` : ''}`,
        });
        return;
      }
      const stat = await fs.stat(entry.tempPath).catch(() => null);
      if (!stat || stat.size === 0) throw new Error('ملف البروكسي الناتج فارغ');
      await fs.rename(entry.tempPath, finalPath);
      // Prune before resolving ensure() so callers observe a settled cache.
      await this.pruneCache(asset.contentHash).catch(() => undefined);
      this.finishEntry(entry, { assetId: asset.assetId, state: 'ready', progress: 1 });
    } catch (err) {
      await fs.unlink(entry.tempPath).catch(() => undefined);
      if (entry.cancelRequested) {
        this.finishEntry(entry, { assetId: asset.assetId, state: 'canceled', progress: 0 });
      } else {
        this.finishEntry(entry, {
          assetId: asset.assetId, state: 'failed', progress: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  /** Evict oldest cached proxies until total size fits the budget. */
  private async pruneCache(keepHash: string): Promise<void> {
    let names: string[];
    try {
      names = await fs.readdir(this.cacheDir);
    } catch {
      return;
    }
    const protectedHashes = new Set([
      keepHash,
      ...[...this.entries.values()].map((e) => e.asset.contentHash),
    ]);
    const files: { name: string; hash: string; size: number; mtimeMs: number }[] = [];
    let total = 0;
    for (const name of names) {
      const m = /^([0-9a-f]{64})\.mp4$/.exec(name);
      if (!m) continue;
      try {
        const stat = await fs.stat(path.join(this.cacheDir, name));
        files.push({ name, hash: m[1]!, size: stat.size, mtimeMs: stat.mtimeMs });
        total += stat.size;
      } catch { /* vanished meanwhile */ }
    }
    if (total <= this.maxCacheBytes) return;
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const file of files) {
      if (total <= this.maxCacheBytes) break;
      if (protectedHashes.has(file.hash)) continue;
      await fs.unlink(path.join(this.cacheDir, file.name)).catch(() => undefined);
      total -= file.size;
      for (const [assetId, rec] of this.statuses) {
        if (rec.hash === file.hash && rec.status.state === 'ready') {
          this.statuses.set(assetId, {
            status: { assetId, state: 'none', progress: 0 },
            hash: rec.hash,
          });
        }
      }
    }
  }
}
