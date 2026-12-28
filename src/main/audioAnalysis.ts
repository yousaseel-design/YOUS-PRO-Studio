/**
 * Audio file analysis for YOUS-PRO Studio 5.0 (main process, no Electron).
 *
 * Decodes a media file's first audio stream to interleaved float32 PCM by
 * spawning ffmpeg (argv array, never a shell) and piping raw f32le back,
 * then runs the pure measurements from src/core/audio.ts on it: BS.1770
 * loudness, waveform peaks and silence detection.
 *
 * Safety bounds: decoded duration is capped (default 600 s), the PCM byte
 * count is capped to match, and ffmpeg is killed on overflow or timeout,
 * so a hostile or corrupt file cannot exhaust memory or hang the app.
 */
import { spawn } from 'node:child_process';
import {
  detectSilence, measureLoudness, type LoudnessResult,
} from '../core/audio.js';

export interface DecodedAudio {
  /** Interleaved float32 PCM, `channels` samples per frame. */
  samples: Float32Array;
  sampleRate: number;
  channels: number;
  durationSec: number;
}

export interface DecodeAudioOptions {
  /** Start offset into the file, seconds (default 0). */
  startSec?: number;
  /** Seconds to decode from startSec (default: to end of file, capped). */
  durationSec?: number;
  /** Decode sample rate (default 48000). */
  sampleRate?: number;
  /** Decode channel count, 1 or 2 (default 2). */
  channels?: number;
  /**
   * Hard cap on decoded seconds (default 600). A larger durationSec is
   * truncated to this cap rather than rejected.
   */
  maxDurationSec?: number;
  /** Kill ffmpeg after this long (default 180000 ms). */
  timeoutMs?: number;
  /** ffmpeg executable (default "ffmpeg" from PATH). */
  ffmpegPath?: string;
}

const DEFAULT_MAX_DURATION_SEC = 600;
const MAX_BUCKETS = 100_000;
const STDERR_TAIL = 8192;

function reqPath(filePath: string): string {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0')) {
    throw new Error('مسار ملف الصوت غير صالح');
  }
  return filePath;
}

function fmt(n: number): string {
  return String(Number(n.toFixed(6)));
}

interface ResolvedOptions {
  startSec: number;
  capSec: number;
  sampleRate: number;
  channels: number;
  timeoutMs: number;
  ffmpegPath: string;
}

function resolveOptions(opts: DecodeAudioOptions): ResolvedOptions {
  const startSec = opts.startSec ?? 0;
  if (!Number.isFinite(startSec) || startSec < 0 || startSec > 86_400) {
    throw new Error('startSec يجب أن يكون بين 0 و86400');
  }
  const maxDurationSec = opts.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC;
  if (!Number.isFinite(maxDurationSec) || maxDurationSec <= 0 || maxDurationSec > 3600) {
    throw new Error('maxDurationSec يجب أن يكون بين 0 و3600');
  }
  let capSec = maxDurationSec;
  if (opts.durationSec !== undefined) {
    if (!Number.isFinite(opts.durationSec) || opts.durationSec <= 0) {
      throw new Error('durationSec يجب أن يكون أكبر من صفر');
    }
    capSec = Math.min(opts.durationSec, maxDurationSec);
  }
  const sampleRate = opts.sampleRate ?? 48_000;
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 96_000) {
    throw new Error('sampleRate يجب أن يكون عدداً صحيحاً بين 8000 و96000');
  }
  const channels = opts.channels ?? 2;
  if (channels !== 1 && channels !== 2) {
    throw new Error('channels يجب أن يكون 1 أو 2');
  }
  const timeoutMs = opts.timeoutMs ?? 180_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 3_600_000) {
    throw new Error('timeoutMs يجب أن يكون بين 100 و3600000');
  }
  const ffmpegPath = opts.ffmpegPath ?? 'ffmpeg';
  if (typeof ffmpegPath !== 'string' || ffmpegPath.length === 0 || ffmpegPath.includes('\0')) {
    throw new Error('مسار ffmpeg غير صالح');
  }
  return { startSec, capSec, sampleRate, channels, timeoutMs, ffmpegPath };
}

/**
 * Decode the first audio stream of `filePath` to float32 PCM.
 * Rejects with a clear Arabic error when the file is missing, has no
 * audio stream, ffmpeg fails, the PCM exceeds the byte cap, or decoding
 * times out (ffmpeg is killed in the last two cases).
 */
export async function decodeAudioFile(
  filePath: string, opts: DecodeAudioOptions = {},
): Promise<DecodedAudio> {
  reqPath(filePath);
  const o = resolveOptions(opts);
  const maxBytes = Math.ceil(o.capSec * o.sampleRate) * o.channels * 4
    + o.sampleRate * o.channels * 4; // one second of slack for rounding

  const args: string[] = ['-hide_banner', '-nostdin', '-loglevel', 'error'];
  if (o.startSec > 0) args.push('-ss', fmt(o.startSec));
  args.push(
    '-i', filePath,
    '-map', '0:a:0', '-vn',
    '-t', fmt(o.capSec),
    '-ac', String(o.channels), '-ar', String(o.sampleRate),
    '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1',
  );

  const pcm = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(o.ffmpegPath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let stderrTail = '';
    let settled = false;

    const timer = setTimeout(() => {
      fail(new Error(`انتهت مهلة فك ترميز الصوت (${o.timeoutMs} مللي ثانية)`));
    }, o.timeoutMs);

    function cleanup(): void {
      clearTimeout(timer);
    }
    function fail(err: Error): void {
      if (settled) return;
      settled = true;
      cleanup();
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      child.stdout?.destroy();
      child.stderr?.destroy();
      reject(err);
    }
    function succeed(buf: Buffer): void {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(buf);
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        fail(new Error(
          `تجاوز الصوت المفكوك حد الحجم (${maxBytes} بايت لحد ${fmt(o.capSec)} ثانية)`,
        ));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL);
    });
    child.on('error', (err) => {
      fail(new Error(`تعذر تشغيل ffmpeg (${o.ffmpegPath}): ${err.message}`));
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      if (code !== 0) {
        const lines = stderrTail.split('\n').map((l) => l.trim()).filter(Boolean);
        const detail = (lines[lines.length - 1] ?? '').slice(0, 300);
        fail(new Error(
          `فشل فك ترميز الصوت (${signal ?? code ?? 'spawn error'})${detail ? `: ${detail}` : ''}`,
        ));
        return;
      }
      succeed(Buffer.concat(chunks, totalBytes));
    });
  });

  const frameBytes = o.channels * 4;
  const frames = Math.floor(pcm.length / frameBytes);
  if (frames === 0) {
    throw new Error('الملف لا يحتوي عينات صوت قابلة للفك');
  }
  // Copy into a fresh, 4-byte-aligned buffer before viewing as Float32Array
  // (Buffer.concat results may sit at an unaligned pool offset).
  const aligned = new ArrayBuffer(frames * frameBytes);
  new Uint8Array(aligned).set(pcm.subarray(0, frames * frameBytes));
  return {
    samples: new Float32Array(aligned),
    sampleRate: o.sampleRate,
    channels: o.channels,
    durationSec: frames / o.sampleRate,
  };
}

/** BS.1770 loudness of a file (decoded with the given options). */
export async function measureFileLoudness(
  filePath: string, opts: DecodeAudioOptions = {},
): Promise<LoudnessResult> {
  const decoded = await decodeAudioFile(filePath, opts);
  return measureLoudness(decoded.samples, decoded.sampleRate, decoded.channels);
}

/**
 * Real min/max waveform peaks from the decoded PCM: `buckets` equal-width
 * buckets across the decoded range, min/max over all channels in each.
 * Buckets are capped at 100000; buckets past the end of very short audio
 * (more buckets than frames) report {min: 0, max: 0}.
 */
export async function waveformPeaks(
  filePath: string, buckets: number, opts: DecodeAudioOptions = {},
): Promise<{ min: number; max: number }[]> {
  if (!Number.isInteger(buckets) || buckets < 1 || buckets > MAX_BUCKETS) {
    throw new Error(`عدد حاويات الموجة يجب أن يكون عدداً صحيحاً بين 1 و${MAX_BUCKETS}`);
  }
  const decoded = await decodeAudioFile(filePath, opts);
  const { samples, channels } = decoded;
  const frames = Math.floor(samples.length / channels);
  const out: { min: number; max: number }[] = [];
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * frames) / buckets);
    const end = Math.floor(((b + 1) * frames) / buckets);
    let min = 0;
    let max = 0;
    if (end > start) {
      min = Number.POSITIVE_INFINITY;
      max = Number.NEGATIVE_INFINITY;
      for (let i = start; i < end; i++) {
        for (let ch = 0; ch < channels; ch++) {
          const v = samples[i * channels + ch]!;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
    }
    out.push({ min, max });
  }
  return out;
}

/**
 * Silent intervals in a file (see core detectSilence for the 5 ms block
 * rule). Returned times are absolute in the file: opts.startSec is added
 * back, so intervals line up with the source timeline.
 */
export async function detectFileSilence(
  filePath: string, thresholdDb: number, minDurationSec: number,
  opts: DecodeAudioOptions = {},
): Promise<{ startSec: number; endSec: number }[]> {
  const decoded = await decodeAudioFile(filePath, opts);
  const offset = opts.startSec ?? 0;
  return detectSilence(
    decoded.samples, decoded.sampleRate, decoded.channels,
    thresholdDb, minDurationSec,
  ).map((iv) => ({ startSec: iv.startSec + offset, endSec: iv.endSec + offset }));
}
