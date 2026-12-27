/**
 * YOUS-PRO Studio 5.3 — stabilization/performance/export core helpers.
 * Pure, dependency-free, unit-tested. Nothing here replaces 5.2 behavior;
 * these are additive: codec capability mapping, export ETA, spectrogram
 * analysis, GPU classification, dirty-frame detection, resume planning
 * and a levelled ring-buffer logger with secret redaction.
 */

// ---------------------------------------------------------- export codecs
export type VideoCodec53 = 'h264' | 'h265' | 'av1' | 'vp9';
export type AudioCodec53 = 'aac' | 'opus' | 'mp3' | 'wav';
export type FrameRateMode53 = 'cfr' | 'vfr';
export type ExportFormat53 = 'mp4' | 'webm' | 'gif' | 'mov' | 'wav' | 'mp3';

export const VIDEO_ENCODER53: Record<VideoCodec53, string> = {
  h264: 'libx264', h265: 'libx265', av1: 'libsvtav1', vp9: 'libvpx-vp9',
};
export const AUDIO_ENCODER53: Record<AudioCodec53, string> = {
  aac: 'aac', opus: 'libopus', mp3: 'libmp3lame', wav: 'pcm_s16le',
};
/** Container/codec compatibility (what players actually accept). */
export const FORMAT_VIDEO_CODECS53: Record<ExportFormat53, VideoCodec53[]> = {
  mp4: ['h264', 'h265', 'av1'],
  mov: ['h264', 'h265'],
  webm: ['vp9', 'av1'],
  gif: [], wav: [], mp3: [],
};
export const FORMAT_AUDIO_CODECS53: Record<ExportFormat53, AudioCodec53[]> = {
  mp4: ['aac', 'mp3'],
  mov: ['aac', 'mp3', 'wav'],
  webm: ['opus'],
  gif: [], wav: ['wav'], mp3: ['mp3'],
};
export function defaultVideoCodec53(format: ExportFormat53): VideoCodec53 {
  return format === 'webm' ? 'vp9' : 'h264';
}
export function defaultAudioCodec53(format: ExportFormat53): AudioCodec53 {
  if (format === 'webm') return 'opus';
  if (format === 'wav') return 'wav';
  if (format === 'mp3') return 'mp3';
  return 'aac';
}
/** Parse `ffmpeg -encoders` output into a set of encoder names. */
export function parseEncoderList53(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split('\n')) {
    const m = /^\s*[VAS.][A-Z.]{5}\s+(\S+)\s/.exec(line);
    if (m) out.add(m[1]!);
  }
  return out;
}
export interface CodecAvailability53 {
  video: Record<VideoCodec53, boolean>;
  audio: Record<AudioCodec53, boolean>;
}
export function codecAvailability53(encoders: ReadonlySet<string>): CodecAvailability53 {
  const video = {} as Record<VideoCodec53, boolean>;
  for (const c of Object.keys(VIDEO_ENCODER53) as VideoCodec53[]) {
    video[c] = encoders.has(VIDEO_ENCODER53[c])
      || (c === 'av1' && encoders.has('libaom-av1'));
  }
  const audio = {} as Record<AudioCodec53, boolean>;
  for (const c of Object.keys(AUDIO_ENCODER53) as AudioCodec53[]) {
    audio[c] = encoders.has(AUDIO_ENCODER53[c]);
  }
  return { video, audio };
}
/** AV1 encoder actually present (SVT preferred for speed, aom fallback). */
export function av1Encoder53(encoders: ReadonlySet<string>): string | null {
  if (encoders.has('libsvtav1')) return 'libsvtav1';
  if (encoders.has('libaom-av1')) return 'libaom-av1';
  return null;
}
export const SAMPLE_RATES53 = [22050, 32000, 44100, 48000, 96000] as const;
export const EXPORT_FPS_PRESETS53 = [24, 25, 30, 50, 60] as const;
export const EXPORT_RESOLUTIONS53 = [
  { id: '720p', width: 1280, height: 720 },
  { id: '1080p', width: 1920, height: 1080 },
  { id: '2k', width: 2560, height: 1440 },
  { id: '4k', width: 3840, height: 2160 },
] as const;

// --------------------------------------------------------------- export ETA
/** Exponentially-smoothed throughput estimator for export progress. */
export class EtaEstimator53 {
  private ratePerSec: number | null = null;
  private lastFrames = 0;
  private lastMs: number | null = null;
  constructor(private readonly alpha = 0.25) {}
  /** Feed cumulative frames done at wall-clock ms; returns ETA seconds or null. */
  update(framesDone: number, totalFrames: number, nowMs: number): number | null {
    if (this.lastMs !== null && nowMs > this.lastMs && framesDone > this.lastFrames) {
      const inst = ((framesDone - this.lastFrames) / (nowMs - this.lastMs)) * 1000;
      this.ratePerSec = this.ratePerSec === null
        ? inst : this.alpha * inst + (1 - this.alpha) * this.ratePerSec;
    }
    this.lastFrames = Math.max(this.lastFrames, framesDone);
    this.lastMs = nowMs;
    if (this.ratePerSec === null || this.ratePerSec <= 0) return null;
    const remaining = Math.max(0, totalFrames - framesDone);
    return remaining / this.ratePerSec;
  }
  get framesPerSecond(): number | null { return this.ratePerSec; }
}

// -------------------------------------------------------------- spectrogram
/** In-place iterative radix-2 FFT. Length must be a power of two. */
export function fft53(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  if (n === 0 || (n & (n - 1)) !== 0) throw new Error('FFT size must be a power of two');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k]!, ui = im[i + k]!;
        const vr = re[i + k + len / 2]! * cwr - im[i + k + len / 2]! * cwi;
        const vi = re[i + k + len / 2]! * cwi + im[i + k + len / 2]! * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
}
export interface Spectrogram53 {
  /** columns × bins, dBFS clamped to [floorDb, 0]. */
  columns: Float32Array[];
  fftSize: number;
  hop: number;
  sampleRate: number;
  floorDb: number;
}
/** Hann-windowed STFT magnitude spectrogram in dBFS. */
export function computeSpectrogram53(
  samples: ArrayLike<number>, sampleRate: number,
  fftSize = 1024, hop = 512, floorDb = -90,
): Spectrogram53 {
  if ((fftSize & (fftSize - 1)) !== 0 || fftSize < 64) throw new Error('fftSize غير صالح');
  if (hop < 1) throw new Error('hop غير صالح');
  const columns: Float32Array[] = [];
  const bins = fftSize / 2;
  for (let start = 0; start + fftSize <= samples.length; start += hop) {
    const re = new Float64Array(fftSize);
    const im = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) {
      const hann = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (fftSize - 1));
      re[i] = (samples[start + i] ?? 0) * hann;
    }
    fft53(re, im);
    const col = new Float32Array(bins);
    for (let b = 0; b < bins; b++) {
      const mag = Math.hypot(re[b]!, im[b]!) / (fftSize / 4); // Hann coherent gain
      col[b] = Math.max(floorDb, Math.min(0, 20 * Math.log10(mag + 1e-12)));
    }
    columns.push(col);
  }
  return { columns, fftSize, hop, sampleRate, floorDb };
}
/** Frequency (Hz) of the strongest bin in one spectrogram column. */
export function spectrogramPeakHz53(spec: Spectrogram53, column: number): number {
  const col = spec.columns[column];
  if (!col) return 0;
  let best = 0;
  for (let b = 1; b < col.length; b++) if (col[b]! > col[best]!) best = b;
  return (best * spec.sampleRate) / spec.fftSize;
}

// ------------------------------------------------------------ GPU detection
export type GpuKind53 = 'hardware' | 'software' | 'unknown';
/** Classify a WebGL UNMASKED_RENDERER string honestly. */
export function classifyRenderer53(renderer: string | null | undefined): GpuKind53 {
  if (!renderer) return 'unknown';
  const r = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|angle \(google, vulkan.*swiftshader|microsoft basic render/.test(r)) {
    return 'software';
  }
  if (/nvidia|geforce|quadro|amd|radeon|intel|apple|adreno|mali|powervr|arm/.test(r)) {
    return 'hardware';
  }
  return 'unknown';
}

// --------------------------------------------------------- dirty-frame skip
/**
 * Cheap scene fingerprint: if the fingerprint and playhead frame are
 * unchanged since the last drawn preview, the redraw can be skipped.
 * The fingerprint must cover document revision + frame + quality scale.
 */
export class DirtyFrameGate53 {
  private lastKey: string | null = null;
  private skippedCount = 0;
  private drawnCount = 0;
  /** Returns true when a redraw is needed. */
  shouldDraw(key: string): boolean {
    if (key === this.lastKey) { this.skippedCount += 1; return false; }
    this.lastKey = key;
    this.drawnCount += 1;
    return true;
  }
  invalidate(): void { this.lastKey = null; }
  get stats(): { drawn: number; skipped: number } {
    return { drawn: this.drawnCount, skipped: this.skippedCount };
  }
}

// ------------------------------------------------------------- resume plan
export interface ResumeChunk53 { index: number; startFrame: number; endFrame: number; done: boolean; }
export interface ResumePlan53 {
  totalFrames: number;
  doneFrames: number;
  remaining: ResumeChunk53[];
  /** True when every chunk is done and only mux/concat remains. */
  complete: boolean;
}
/**
 * Plan resuming a chunked export from a manifest of finished chunks.
 * Overlapping/duplicate done chunks are merged; gaps become remaining work.
 */
export function planResume53(
  totalFrames: number, chunkFrames: number, doneChunks: readonly number[],
): ResumePlan53 {
  if (!Number.isInteger(totalFrames) || totalFrames < 0) throw new Error('totalFrames غير صالح');
  if (!Number.isInteger(chunkFrames) || chunkFrames < 1) throw new Error('chunkFrames غير صالح');
  const done = new Set(doneChunks.filter((i) => Number.isInteger(i) && i >= 0));
  const remaining: ResumeChunk53[] = [];
  let doneFrames = 0;
  let index = 0;
  for (let start = 0; start < totalFrames; start += chunkFrames, index++) {
    const end = Math.min(totalFrames, start + chunkFrames);
    if (done.has(index)) doneFrames += end - start;
    else remaining.push({ index, startFrame: start, endFrame: end, done: false });
  }
  return { totalFrames, doneFrames, remaining, complete: remaining.length === 0 };
}

// ------------------------------------------------------------------ logger
export type LogLevel53 = 'debug' | 'info' | 'warn' | 'error';
const LEVEL_ORDER: Record<LogLevel53, number> = { debug: 0, info: 1, warn: 2, error: 3 };
export interface LogEntry53 { atMs: number; level: LogLevel53; scope: string; message: string; }
const SECRET_RE = /(password|passwd|token|secret|api[_-]?key|authorization)\s*[:=]\s*\S+/gi;
export function redactLog53(message: string): string {
  return message.replace(SECRET_RE, '$1=[redacted]');
}
/** Levelled ring-buffer logger; bounded memory, redacts obvious secrets. */
export class Logger53 {
  private entries: LogEntry53[] = [];
  constructor(
    private level: LogLevel53 = 'info',
    private readonly capacity = 500,
    private readonly now: () => number = Date.now,
  ) {}
  setLevel(level: LogLevel53): void { this.level = level; }
  get currentLevel(): LogLevel53 { return this.level; }
  log(level: LogLevel53, scope: string, message: string): boolean {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.level]) return false;
    this.entries.push({ atMs: this.now(), level, scope, message: redactLog53(message) });
    if (this.entries.length > this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity);
    }
    return true;
  }
  debug(scope: string, m: string): boolean { return this.log('debug', scope, m); }
  info(scope: string, m: string): boolean { return this.log('info', scope, m); }
  warn(scope: string, m: string): boolean { return this.log('warn', scope, m); }
  error(scope: string, m: string): boolean { return this.log('error', scope, m); }
  list(): LogEntry53[] { return [...this.entries]; }
  clear(): void { this.entries = []; }
}
