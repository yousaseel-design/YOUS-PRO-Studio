import type { Project } from '../core/model.js';
import { validateDucking, validateMasterAudio, validateProject, validateTrackAudio } from '../core/validate.js';
import {
  ALLOWED_CHANNELS, type CaptionExportRequest, type ExportAudioSegment,
  type ExportRequest, type LoudnessMixRequest, type MotionJobRequest,
} from '../shared/ipc.js';
import { validateCues, CAPTION_LIMITS } from '../core/captions.js';
import { normalizeAudioFx, type AudioFxSettings } from '../core/timeAudio51.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PAYLOAD_BYTES = 32 * 1024 * 1024;

export class IpcError extends Error {
  constructor(message: string) { super(message); this.name = 'IpcError'; }
}

export function assertAllowedChannel(channel: unknown): string {
  if (typeof channel !== 'string' || !ALLOWED_CHANNELS.has(channel)) {
    throw new IpcError(`IPC channel not allowed: ${String(channel)}`);
  }
  return channel;
}

/** Only the app's own top frame may use IPC. */
export function assertTrustedSender(frameUrl: string | undefined, isMainFrame: boolean): void {
  if (!isMainFrame) throw new IpcError('IPC rejected: not the main frame');
  if (!frameUrl || !frameUrl.startsWith('app://app/')) {
    throw new IpcError(`IPC rejected: untrusted sender ${String(frameUrl)}`);
  }
}

function assertPayloadSize(payload: unknown): void {
  let size = 0;
  try { size = JSON.stringify(payload)?.length ?? 0; } catch { throw new IpcError('IPC payload is not serializable'); }
  if (size > MAX_PAYLOAD_BYTES) throw new IpcError('IPC payload too large');
}

export function parseSavePayload(payload: unknown): { project: Project; saveAs: boolean } {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null) throw new IpcError('save payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'project' && k !== 'saveAs') throw new IpcError(`unknown save field: ${k}`);
  if (typeof o.saveAs !== 'boolean') throw new IpcError('saveAs must be boolean');
  const project = validateProject(o.project);
  // Renderer must never supply filesystem paths; main injects them from the registry.
  for (const asset of project.mediaPool) {
    if (asset.absPath !== undefined || asset.relPath !== undefined) {
      throw new IpcError('renderer-supplied asset paths are rejected');
    }
  }
  return { project, saveAs: o.saveAs };
}

export function parseProjectPayload(payload: unknown): Project {
  assertPayloadSize(payload);
  const project = validateProject(payload);
  for (const asset of project.mediaPool) {
    if (asset.absPath !== undefined || asset.relPath !== undefined) {
      throw new IpcError('renderer-supplied asset paths are rejected');
    }
  }
  return project;
}

export function parseAssetId(payload: unknown): string {
  if (typeof payload !== 'string' || !UUID_RE.test(payload)) throw new IpcError('expected asset UUID');
  return payload;
}

export function parseProjectId(payload: unknown): string {
  if (typeof payload !== 'string' || !UUID_RE.test(payload)) throw new IpcError('expected project UUID');
  return payload;
}

export function parseBoolean(payload: unknown): boolean {
  if (typeof payload !== 'boolean') throw new IpcError('expected boolean');
  return payload;
}

/** Dropped-file paths: only absolute paths to plausible media files, capped count.
 *  These originate in preload from real File objects (webUtils.getPathForFile),
 *  never from renderer-constructed strings via raw IPC (raw IPC is not exposed). */
export function parseDroppedPaths(payload: unknown): string[] {
  if (!Array.isArray(payload)) throw new IpcError('expected array of dropped paths');
  if (payload.length > 200) throw new IpcError('too many dropped files');
  const out: string[] = [];
  for (const item of payload) {
    if (typeof item !== 'string' || item.length === 0 || item.length > 8192 || item.includes('\0')) {
      throw new IpcError('invalid dropped path');
    }
    if (!item.startsWith('/') && !/^[a-zA-Z]:[\\/]/.test(item)) throw new IpcError('dropped path must be absolute');
    out.push(item);
  }
  return out;
}

export const SECURITY_PREFERENCES = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
} as const;

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self' app:",
  "script-src 'self' app:",
  "style-src 'self' app:",
  "img-src 'self' app: data: blob:",
  "media-src 'self' app: blob:",
  "font-src 'self' app:",
  "connect-src 'self' app:",
  "worker-src 'self' app: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Navigation/window-open allowlist: the app itself only in Phase 1. */
export function isAllowedNavigation(url: string): boolean {
  return url.startsWith('app://app/');
}
/** 5.9: only the developer's own social links may leave the app,
 * over HTTPS, with no embedded credentials. Everything else is denied. */
const EXTERNAL_HOSTS59: ReadonlySet<string> = new Set([
  't.me', 'www.instagram.com', 'wa.me', 'www.youtube.com',
  'www.tiktok.com', 'x.com', 'fb.com',
]);
export function isAllowedExternalUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length > 512) return false;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  return parsed.protocol === 'https:'
    && !parsed.username && !parsed.password
    && EXTERNAL_HOSTS59.has(parsed.hostname.toLowerCase());
}

// ------------------------------------------------------------- Phase 2 payloads

export function parseJobId(payload: unknown): string {
  if (typeof payload !== 'string' || !UUID_RE.test(payload)) throw new IpcError('expected job UUID');
  return payload;
}

function finite(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new IpcError(`${name} out of range ${min}..${max}`);
  }
  return v;
}

function enumField(v: unknown, allowed: string[], name: string): string {
  if (typeof v !== 'string' || !allowed.includes(v)) throw new IpcError(`${name} unsupported`);
  return v;
}
function enumNumField(v: unknown, allowed: number[], name: string): number {
  if (typeof v !== 'number' || !allowed.includes(v)) throw new IpcError(`${name} unsupported`);
  return v;
}

/**
 * Validate an export request from the renderer. Destinations and asset paths
 * are never accepted here: main resolves the target via a save dialog and
 * asset paths via its registry. Dimension/quality bounds mirror mediaJobs.
 */
export function parseExportRequest(payload: unknown): ExportRequest {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null) throw new IpcError('export request must be an object');
  const o = payload as Record<string, unknown>;
  const allowed = ['format', 'width', 'height', 'fps', 'frameCount', 'includeAudio',
    'qualityMode', 'crf', 'videoBitrateKbps', 'audio', 'masterAudio', 'ducking', 'suggestedName', 'captionSidecar',
    'videoCodec', 'audioCodec', 'audioBitrateKbps', 'sampleRate', 'frameRateMode', 'encoderPreset',
    'engineMode', 'nativeEnhance', 'engineThreads'];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new IpcError(`unknown export field: ${k}`);
  if (!['mp4','webm','gif','mov','wav','mp3'].includes(o.format as string)) throw new IpcError('export format unsupported');
  const width = finite(o.width, 'width', 16, 7680);
  const height = finite(o.height, 'height', 16, 7680);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width % 2 !== 0 || height % 2 !== 0) {
    throw new IpcError('export dimensions must be even integers');
  }
  if (width * height > 3840 * 2160) throw new IpcError('export dimensions exceed 4K pixel budget');
  if (typeof o.fps !== 'object' || o.fps === null) throw new IpcError('fps must be a rational');
  const fpsObj = o.fps as Record<string, unknown>;
  for (const k of Object.keys(fpsObj)) if (k !== 'num' && k !== 'den') throw new IpcError(`unknown fps field: ${k}`);
  const fpsNum = finite(fpsObj.num, 'fps.num', 1, 1_000_000);
  const fpsDen = finite(fpsObj.den, 'fps.den', 1, 1_000_000);
  if (!Number.isInteger(fpsNum) || !Number.isInteger(fpsDen)) throw new IpcError('fps must be integers');
  const fpsValue = fpsNum / fpsDen;
  if (fpsValue < 1 || fpsValue > 120) throw new IpcError('fps out of range 1..120');
  const frameCount = finite(o.frameCount, 'frameCount', 1, 864000);
  if (!Number.isInteger(frameCount)) throw new IpcError('frameCount must be an integer');
  if (frameCount / fpsValue > 7200) throw new IpcError('export duration exceeds 2 hours');
  if (typeof o.includeAudio !== 'boolean') throw new IpcError('includeAudio must be boolean');
  if (o.qualityMode !== 'crf' && o.qualityMode !== 'bitrate') throw new IpcError('qualityMode must be crf|bitrate');
  const crf = finite(o.crf, 'crf', 0, (o.format === 'webm' || o.videoCodec === 'av1' || o.videoCodec === 'vp9') ? 63 : 51);
  if (!Number.isInteger(crf)) throw new IpcError('crf must be an integer');
  const videoBitrateKbps = finite(o.videoBitrateKbps, 'videoBitrateKbps', 100, 100000);
  if (!Array.isArray(o.audio) || o.audio.length > 1000) throw new IpcError('audio segments must be an array of at most 1000');
  const durationSec = frameCount / fpsValue;
  const audio = o.audio.map((item, i) => {
    if (typeof item !== 'object' || item === null) throw new IpcError(`audio[${i}] must be an object`);
    const a = item as Record<string, unknown>;
    const segAllowed = ['assetId', 'startSec', 'durationSec', 'sourceInSec', 'speed', 'gainDb', 'pan', 'trackId', 'trackAudio', 'audioFx', 'reverse'];
    for (const k of Object.keys(a)) if (!segAllowed.includes(k)) throw new IpcError(`unknown audio[${i}] field: ${k}`);
    const seg = {
      assetId: parseAssetId(a.assetId),
      startSec: finite(a.startSec, `audio[${i}].startSec`, 0, 7200),
      durationSec: finite(a.durationSec, `audio[${i}].durationSec`, 0.001, 7200),
      sourceInSec: finite(a.sourceInSec, `audio[${i}].sourceInSec`, 0, 604800),
      speed: finite(a.speed, `audio[${i}].speed`, 0.05, 20),
      gainDb: finite(a.gainDb, `audio[${i}].gainDb`, -96, 24),
      pan: finite(a.pan, `audio[${i}].pan`, -1, 1),
      trackId: parseAssetId(a.trackId),
      trackAudio: validateTrackAudio(a.trackAudio, `audio[${i}].trackAudio`),
      ...(a.audioFx !== undefined
        ? { audioFx: normalizeAudioFx(a.audioFx as AudioFxSettings) } : {}),
      ...(a.reverse !== undefined ? { reverse: a.reverse === true } : {}),
    };
    if (seg.startSec + seg.durationSec > durationSec + 1) {
      throw new IpcError(`audio[${i}] extends beyond export duration`);
    }
    return seg;
  });
  let suggestedName = 'تصدير';
  if (o.suggestedName !== undefined) {
    if (typeof o.suggestedName !== 'string' || o.suggestedName.length > 200 || o.suggestedName.includes('\0')) {
      throw new IpcError('invalid suggestedName');
    }
    // Keep only a bare file name: strip any directory components.
    suggestedName = o.suggestedName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'تصدير';
  }
  let captionSidecar: ExportRequest['captionSidecar'];
  if (o.captionSidecar !== undefined) {
    if (typeof o.captionSidecar !== 'object' || o.captionSidecar === null) {
      throw new IpcError('captionSidecar must be an object');
    }
    const sc = o.captionSidecar as Record<string, unknown>;
    for (const k of Object.keys(sc)) {
      if (k !== 'format' && k !== 'content') throw new IpcError(`unknown captionSidecar field: ${k}`);
    }
    if (sc.format !== 'srt' && sc.format !== 'vtt') throw new IpcError('sidecar format must be srt|vtt');
    if (typeof sc.content !== 'string' || sc.content.length === 0
      || sc.content.length > CAPTION_LIMITS.maxInputLength || sc.content.includes('\0')) {
      throw new IpcError('sidecar content invalid or too large');
    }
    captionSidecar = { format: sc.format, content: sc.content };
  }
  return {
    format: o.format as ExportRequest['format'], width, height,
    fps: { num: fpsNum, den: fpsDen }, frameCount,
    includeAudio: o.includeAudio, qualityMode: o.qualityMode,
    crf, videoBitrateKbps, audio,
    masterAudio: validateMasterAudio(o.masterAudio, 'export.masterAudio'),
    ducking: validateDucking(o.ducking, 'export.ducking'),
    suggestedName,
    ...(captionSidecar ? { captionSidecar } : {}),
    ...(o.videoCodec !== undefined ? { videoCodec: enumField(o.videoCodec, ['h264','h265','av1','vp9'], 'videoCodec') as ExportRequest['videoCodec'] } : {}),
    ...(o.audioCodec !== undefined ? { audioCodec: enumField(o.audioCodec, ['aac','opus','mp3','wav'], 'audioCodec') as ExportRequest['audioCodec'] } : {}),
    ...(o.audioBitrateKbps !== undefined ? { audioBitrateKbps: finite(o.audioBitrateKbps, 'audioBitrateKbps', 32, 512) } : {}),
    ...(o.sampleRate !== undefined ? { sampleRate: enumNumField(o.sampleRate, [22050,32000,44100,48000,96000], 'sampleRate') } : {}),
    ...(o.frameRateMode !== undefined ? { frameRateMode: enumField(o.frameRateMode, ['cfr','vfr'], 'frameRateMode') as ExportRequest['frameRateMode'] } : {}),
    ...(o.encoderPreset !== undefined ? { encoderPreset: enumField(o.encoderPreset, ['ultrafast','superfast','veryfast','faster','fast','medium','slow','slower'], 'encoderPreset') } : {}),
    ...(o.engineMode !== undefined ? { engineMode: enumField(o.engineMode, ['auto','cpu-only','gpu-preferred','gpu-only'], 'engineMode') as ExportRequest['engineMode'] } : {}),
    ...(o.nativeEnhance !== undefined ? { nativeEnhance: enumField(o.nativeEnhance, ['none','sharpen','denoise'], 'nativeEnhance') as ExportRequest['nativeEnhance'] } : {}),
    ...(o.engineThreads !== undefined ? { engineThreads: Math.round(finite(o.engineThreads, 'engineThreads', 0, 64)) } : {}),
  };
}

export const MAX_FRAME_BYTES = 3840 * 2160 * 4;

export function parseExportFrame(payload: unknown): { jobId: string; index: number; data: Uint8Array } {
  if (typeof payload !== 'object' || payload === null) throw new IpcError('frame payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'jobId' && k !== 'index' && k !== 'data') {
    throw new IpcError(`unknown frame field: ${k}`);
  }
  const jobId = parseJobId(o.jobId);
  const index = finite(o.index, 'frame index', 0, 864000);
  if (!Number.isInteger(index)) throw new IpcError('frame index must be an integer');
  if (!(o.data instanceof Uint8Array)) throw new IpcError('frame data must be Uint8Array');
  if (o.data.byteLength === 0 || o.data.byteLength > MAX_FRAME_BYTES) {
    throw new IpcError('frame data size out of bounds');
  }
  return { jobId, index, data: o.data };
}

export const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type SnapshotFormat = 'png' | 'jpg' | 'webp';
export function parseSnapshot(payload: unknown): { data: Uint8Array; format: SnapshotFormat } {
  // Accept legacy bare PNG bytes or {data, format}.
  let data: unknown = payload; let format: SnapshotFormat = 'png';
  if (typeof payload === 'object' && payload !== null && !(payload instanceof Uint8Array)) {
    const o = payload as Record<string, unknown>;
    for (const k of Object.keys(o)) if (k !== 'data' && k !== 'format') {
      throw new IpcError(`unknown snapshot field: ${k}`);
    }
    data = o.data;
    if (o.format !== 'png' && o.format !== 'jpg' && o.format !== 'webp') {
      throw new IpcError('snapshot format must be png|jpg|webp');
    }
    format = o.format;
  }
  if (!(data instanceof Uint8Array)) throw new IpcError('snapshot must be Uint8Array');
  if (data.byteLength < 8 || data.byteLength > MAX_SNAPSHOT_BYTES) {
    throw new IpcError('snapshot size out of bounds');
  }
  const ok = format === 'png'
    ? PNG_SIGNATURE.every((b, i) => data[i] === b)
    : format === 'jpg'
      ? data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
      : String.fromCharCode(...data.slice(0, 4)) === 'RIFF'
        && String.fromCharCode(...data.slice(8, 12)) === 'WEBP';
  if (!ok) throw new IpcError(`snapshot is not a ${format.toUpperCase()}`);
  return { data, format };
}
export function parseSnapshotPng(payload: unknown): Uint8Array {
  return parseSnapshot(payload).data;
}


// ------------------------------------------------------------- Phase 4 payloads

export function parseWaveformRequest(payload: unknown): { assetId: string; buckets: number } {
  if (typeof payload !== 'object' || payload === null) throw new IpcError('waveform payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'assetId' && k !== 'buckets') throw new IpcError(`unknown waveform field: ${k}`);
  const buckets = finite(o.buckets, 'buckets', 16, 4096);
  if (!Number.isInteger(buckets)) throw new IpcError('buckets must be an integer');
  return { assetId: parseAssetId(o.assetId), buckets };
}

export function parseSpectrogramRequest(payload: unknown): { assetId: string } {
  if (typeof payload !== 'object' || payload === null) throw new IpcError('spectrogram payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'assetId') throw new IpcError(`unknown spectrogram field: ${k}`);
  return { assetId: parseAssetId(o.assetId) };
}

export function parseSilenceRequest(payload: unknown): { assetId: string; thresholdDb: number; minDurationSec: number } {
  if (typeof payload !== 'object' || payload === null) throw new IpcError('silence payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (k !== 'assetId' && k !== 'thresholdDb' && k !== 'minDurationSec') throw new IpcError(`unknown silence field: ${k}`);
  }
  return {
    assetId: parseAssetId(o.assetId),
    thresholdDb: finite(o.thresholdDb, 'thresholdDb', -90, -5),
    minDurationSec: finite(o.minDurationSec, 'minDurationSec', 0.05, 30),
  };
}

function parseAudioSegments(raw: unknown, durationSec: number): ExportAudioSegment[] {
  if (!Array.isArray(raw) || raw.length > 200) throw new IpcError('audio segments must be an array of at most 200');
  return raw.map((item, i) => {
    if (typeof item !== 'object' || item === null) throw new IpcError(`audio[${i}] must be an object`);
    const a = item as Record<string, unknown>;
    const segAllowed = ['assetId', 'startSec', 'durationSec', 'sourceInSec', 'speed', 'gainDb', 'pan', 'trackId', 'trackAudio', 'audioFx', 'reverse'];
    for (const k of Object.keys(a)) if (!segAllowed.includes(k)) throw new IpcError(`unknown audio[${i}] field: ${k}`);
    const seg: ExportAudioSegment = {
      assetId: parseAssetId(a.assetId),
      startSec: finite(a.startSec, `audio[${i}].startSec`, 0, 7200),
      durationSec: finite(a.durationSec, `audio[${i}].durationSec`, 0.001, 7200),
      sourceInSec: finite(a.sourceInSec, `audio[${i}].sourceInSec`, 0, 604800),
      speed: finite(a.speed, `audio[${i}].speed`, 0.05, 20),
      gainDb: finite(a.gainDb, `audio[${i}].gainDb`, -96, 24),
      pan: finite(a.pan, `audio[${i}].pan`, -1, 1),
      trackId: parseAssetId(a.trackId),
      trackAudio: validateTrackAudio(a.trackAudio, `audio[${i}].trackAudio`),
      ...(a.audioFx !== undefined
        ? { audioFx: normalizeAudioFx(a.audioFx as AudioFxSettings) } : {}),
      ...(a.reverse !== undefined ? { reverse: a.reverse === true } : {}),
    };
    if (seg.startSec + seg.durationSec > durationSec + 1) throw new IpcError(`audio[${i}] extends beyond duration`);
    return seg;
  });
}

export function parseLoudnessMixRequest(payload: unknown): LoudnessMixRequest {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null) throw new IpcError('loudness payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!['durationSec', 'audio', 'masterAudio', 'ducking'].includes(k)) throw new IpcError(`unknown loudness field: ${k}`);
  }
  const durationSec = finite(o.durationSec, 'durationSec', 0.1, 7200);
  return {
    durationSec,
    audio: parseAudioSegments(o.audio, durationSec),
    masterAudio: validateMasterAudio(o.masterAudio, 'loudness.masterAudio'),
    ducking: validateDucking(o.ducking, 'loudness.ducking'),
  };
}

export const MAX_RECORDING_BYTES = 200 * 1024 * 1024;
export function parseRecording(payload: unknown): { wav: Uint8Array; name: string } {
  if (typeof payload !== 'object' || payload === null) throw new IpcError('recording payload must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) if (k !== 'wav' && k !== 'name') throw new IpcError(`unknown recording field: ${k}`);
  if (!(o.wav instanceof Uint8Array)) throw new IpcError('recording must be Uint8Array');
  if (o.wav.byteLength < 44 || o.wav.byteLength > MAX_RECORDING_BYTES) throw new IpcError('recording size out of bounds');
  const head = String.fromCharCode(...o.wav.subarray(0, 4));
  const wave = String.fromCharCode(...o.wav.subarray(8, 12));
  if (head !== 'RIFF' || wave !== 'WAVE') throw new IpcError('recording is not a WAV file');
  let name = 'تعليق صوتي';
  if (o.name !== undefined) {
    if (typeof o.name !== 'string' || o.name.length > 200 || o.name.includes('\0')) throw new IpcError('invalid recording name');
    name = o.name.replace(/[\\/:*?"<>|]/g, '_').trim() || name;
  }
  return { wav: o.wav, name };
}


// ------------------------------------------------------------- phase 5
export const MAX_MOTION_FRAMES = 1800;
export const MAX_MOTION_DURATION_SEC = 120;

export function parseMotionRequest(payload: unknown, requireBox: boolean): MotionJobRequest {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null) throw new IpcError('motion request must be an object');
  const o = payload as Record<string, unknown>;
  const allowed = ['jobId', 'assetId', 'startSec', 'durationSec', 'fps', 'direction', 'box', 'smoothingWindow'];
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new IpcError(`unknown motion field: ${k}`);
  if (typeof o.fps !== 'object' || o.fps === null) throw new IpcError('fps must be a rational');
  const fpsObj = o.fps as Record<string, unknown>;
  for (const k of Object.keys(fpsObj)) if (k !== 'num' && k !== 'den') throw new IpcError(`unknown fps field: ${k}`);
  const fpsNum = finite(fpsObj.num, 'fps.num', 1, 1_000_000);
  const fpsDen = finite(fpsObj.den, 'fps.den', 1, 1_000_000);
  if (!Number.isInteger(fpsNum) || !Number.isInteger(fpsDen)) throw new IpcError('fps must be integers');
  const fpsValue = fpsNum / fpsDen;
  if (fpsValue < 1 || fpsValue > 120) throw new IpcError('fps out of range 1..120');
  const durationSec = finite(o.durationSec, 'durationSec', 0.01, MAX_MOTION_DURATION_SEC);
  if (durationSec * fpsValue > MAX_MOTION_FRAMES) {
    throw new IpcError(`motion analysis exceeds ${MAX_MOTION_FRAMES} frames`);
  }
  if (o.direction !== 'forward' && o.direction !== 'backward') {
    throw new IpcError('direction must be forward|backward');
  }
  const smoothingWindow = finite(o.smoothingWindow, 'smoothingWindow', 1, 601);
  if (!Number.isInteger(smoothingWindow)) throw new IpcError('smoothingWindow must be an integer');
  let box: MotionJobRequest['box'];
  if (o.box !== undefined) {
    if (typeof o.box !== 'object' || o.box === null) throw new IpcError('box must be an object');
    const b = o.box as Record<string, unknown>;
    for (const k of Object.keys(b)) {
      if (!['x', 'y', 'w', 'h'].includes(k)) throw new IpcError(`unknown box field: ${k}`);
    }
    box = {
      x: finite(b.x, 'box.x', 0, 1), y: finite(b.y, 'box.y', 0, 1),
      w: finite(b.w, 'box.w', 0.005, 1), h: finite(b.h, 'box.h', 0.005, 1),
    };
    if (box.x + box.w > 1 || box.y + box.h > 1) throw new IpcError('box extends outside frame');
  } else if (requireBox) {
    throw new IpcError('tracking requires a target box');
  }
  return {
    jobId: parseJobId(o.jobId),
    assetId: parseAssetId(o.assetId),
    startSec: finite(o.startSec, 'startSec', 0, 604800),
    durationSec,
    fps: { num: fpsNum, den: fpsDen },
    direction: o.direction,
    ...(box ? { box } : {}),
    smoothingWindow,
  };
}

export function parseCaptionExportRequest(payload: unknown): CaptionExportRequest {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null) throw new IpcError('caption export must be an object');
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!['format', 'cues', 'suggestedName'].includes(k)) {
      throw new IpcError(`unknown caption export field: ${k}`);
    }
  }
  if (o.format !== 'srt' && o.format !== 'vtt') throw new IpcError('format must be srt|vtt');
  if (!Array.isArray(o.cues) || o.cues.length === 0 || o.cues.length > CAPTION_LIMITS.maxCues) {
    throw new IpcError('cues must be a non-empty bounded array');
  }
  const cues = o.cues.map((cue, i) => {
    if (typeof cue !== 'object' || cue === null) throw new IpcError(`cues[${i}] must be an object`);
    const c = cue as Record<string, unknown>;
    for (const k of Object.keys(c)) {
      if (!['id', 'startMs', 'endMs', 'text'].includes(k)) {
        throw new IpcError(`unknown cues[${i}] field: ${k}`);
      }
    }
    if (typeof c.id !== 'string' || typeof c.text !== 'string') {
      throw new IpcError(`cues[${i}] id/text must be strings`);
    }
    return {
      id: c.id,
      startMs: finite(c.startMs, `cues[${i}].startMs`, 0, CAPTION_LIMITS.maxTimeMs),
      endMs: finite(c.endMs, `cues[${i}].endMs`, 1, CAPTION_LIMITS.maxTimeMs),
      text: c.text,
    };
  });
  const report = validateCues(cues, { overlap: 'allow' });
  if (!report.valid) {
    throw new IpcError(report.issues.find((x) => x.severity === 'error')?.message ?? 'invalid cues');
  }
  let suggestedName = 'كابشن';
  if (o.suggestedName !== undefined) {
    if (typeof o.suggestedName !== 'string' || o.suggestedName.length > 200
      || o.suggestedName.includes('\0')) throw new IpcError('invalid suggestedName');
    suggestedName = o.suggestedName.replace(/[\\/:*?"<>|]/g, '_').trim() || 'كابشن';
  }
  return { format: o.format, cues, suggestedName };
}

// ------------------------------------------------------------- 5.2
export function parseTranscriptionModelId(payload: unknown): 'tiny' | 'base' {
  if (payload === 'tiny' || payload === 'base') return payload;
  throw new IpcError('expected transcription model id tiny|base');
}

export function parseTranscriptionRunRequest(payload: unknown): {
  assetId: string; modelId: 'tiny' | 'base'; language: string; offsetMs: number;
} {
  assertPayloadSize(payload);
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new IpcError('transcription request must be an object');
  }
  const o = payload as Record<string, unknown>;
  for (const k of Object.keys(o)) {
    if (!['assetId', 'modelId', 'language', 'offsetMs'].includes(k)) {
      throw new IpcError(`unknown transcription field: ${k}`);
    }
  }
  const assetId = parseAssetId(o.assetId);
  const modelId = parseTranscriptionModelId(o.modelId);
  const languages = ['auto', 'ar', 'en', 'fr', 'de', 'es', 'tr', 'fa', 'ur', 'he', 'ru', 'zh', 'ja', 'ko', 'hi', 'it', 'pt', 'nl', 'id', 'ms'];
  if (typeof o.language !== 'string' || !languages.includes(o.language)) {
    throw new IpcError('unsupported transcription language');
  }
  if (typeof o.offsetMs !== 'number' || !Number.isInteger(o.offsetMs)
    || o.offsetMs < 0 || o.offsetMs > 7 * 24 * 3600 * 1000) {
    throw new IpcError('transcription offsetMs out of range');
  }
  return { assetId, modelId, language: o.language, offsetMs: o.offsetMs };
}
