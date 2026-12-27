/**
 * Phase-5 motion analysis in the main process: sequential frame extraction
 * with ffmpeg (no shell, timeout, kill on cancel), then ZNCC template
 * tracking / shift-based stabilization from core/motion.ts.
 *
 * Bounds: at most 1800 frames at at most 320 px wide grayscale, enforced
 * again here regardless of IPC validation. Tracking compute is synchronous
 * once frames are extracted (bounded by those limits); cancellation kills
 * extraction immediately and is honored before/after compute, while the
 * stabilization loop yields and checks the signal as it goes.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import {
  detectSceneCut, estimateShift, jitterMetric, smoothTrack,
  stabilizationCorrections, trackTemplate, type GrayFrame,
} from '../core/motion.js';
import { estimateTemplateRotation } from '../core/fx51.js';
import type {
  MotionJobRequest, StabilizeJobResult, TrackingJobResult,
} from '../shared/ipc.js';

export const MAX_ANALYSIS_FRAMES = 1800;
export const MAX_ANALYSIS_WIDTH = 320;
const EXTRACTION_TIMEOUT_MS = 180_000;

export interface MotionControl {
  signal: AbortSignal;
  onProgress: (progress: number, stage: string) => void;
  /** Resolved ffmpeg executable (bundled or PATH); default "ffmpeg". */
  ffmpegPath?: string;
}

function analysisDims(srcW: number, srcH: number): { width: number; height: number } {
  const width = Math.max(16, Math.min(MAX_ANALYSIS_WIDTH, srcW));
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  return { width: even(width), height: even((srcH * width) / Math.max(1, srcW)) };
}

async function extractGrayFrames(
  filePath: string, request: MotionJobRequest, srcW: number, srcH: number,
  control: MotionControl,
): Promise<{ frames: GrayFrame[]; width: number; height: number }> {
  const ffmpegPath = control.ffmpegPath ?? 'ffmpeg';
  if (typeof ffmpegPath !== 'string' || ffmpegPath.length === 0 || ffmpegPath.includes('\0')) {
    throw new Error('مسار ffmpeg غير صالح');
  }
  const { width, height } = analysisDims(srcW, srcH);
  const fps = request.fps.num / request.fps.den;
  const expected = Math.min(
    MAX_ANALYSIS_FRAMES, Math.max(1, Math.round(request.durationSec * fps)));
  const args = [
    '-v', 'error',
    '-ss', String(request.startSec),
    '-i', filePath,
    '-t', String(request.durationSec),
    '-vf', `fps=${request.fps.num}/${request.fps.den},scale=${width}:${height},format=gray`,
    '-frames:v', String(MAX_ANALYSIS_FRAMES),
    '-f', 'rawvideo', '-',
  ];
  const frames: GrayFrame[] = [];
  const frameBytes = width * height;
  await new Promise<void>((resolve, reject) => {
    const child: ChildProcess = spawn(ffmpegPath, args, { shell: false });
    let buffer: Buffer = Buffer.alloc(0);
    let stderr = '';
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      control.signal.removeEventListener('abort', onAbort);
      if (error) reject(error); else resolve();
    };
    const onAbort = () => {
      child.kill('SIGKILL');
      finish(new Error('أُلغي تحليل الحركة'));
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(new Error('انتهت مهلة استخراج إطارات التحليل'));
    }, EXTRACTION_TIMEOUT_MS);
    if (control.signal.aborted) { onAbort(); return; }
    control.signal.addEventListener('abort', onAbort, { once: true });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 8192) stderr += chunk.toString('utf8');
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]);
      while (buffer.length >= frameBytes && frames.length < MAX_ANALYSIS_FRAMES) {
        const data = new Uint8ClampedArray(frameBytes);
        data.set(buffer.subarray(0, frameBytes));
        frames.push({ width, height, data });
        buffer = buffer.subarray(frameBytes);
        if (frames.length % 10 === 0) {
          control.onProgress(
            Math.min(0.7, (frames.length / expected) * 0.7), 'استخراج الإطارات');
        }
      }
      if (frames.length >= MAX_ANALYSIS_FRAMES) child.kill('SIGKILL');
    });
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      if (frames.length >= 2) { finish(); return; }
      finish(new Error(
        `تعذّر استخراج إطارات للتحليل (ffmpeg ${code ?? '?'}): ${stderr.slice(0, 300)}`));
    });
  });
  if (frames.length < 2) throw new Error('إطارات غير كافية لتحليل الحركة');
  return { frames, width, height };
}

function cropGray(
  frame: GrayFrame, box: { x: number; y: number; w: number; h: number },
): GrayFrame | null {
  const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
  const w = Math.min(frame.width - x0, Math.round(box.w));
  const h = Math.min(frame.height - y0, Math.round(box.h));
  if (w < 8 || h < 8) return null;
  const data = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    data.set(frame.data.subarray((y0 + y) * frame.width + x0,
      (y0 + y) * frame.width + x0 + w), y * w);
  }
  return { width: w, height: h, data };
}

export async function runTrackingJob(
  filePath: string, srcW: number, srcH: number,
  request: MotionJobRequest, control: MotionControl,
): Promise<TrackingJobResult> {
  const started = performance.now();
  if (!request.box) throw new Error('التتبع يحتاج صندوق هدف');
  const { frames, width, height } = await extractGrayFrames(
    filePath, request, srcW, srcH, control);
  if (control.signal.aborted) throw new Error('أُلغي تحليل الحركة');
  control.onProgress(0.75, 'مطابقة القالب ZNCC');
  const backward = request.direction === 'backward';
  const ordered = backward ? [...frames].reverse() : frames;
  const box = {
    x: request.box.x * width, y: request.box.y * height,
    w: Math.max(4, request.box.w * width), h: Math.max(4, request.box.h * height),
  };
  const raw = trackTemplate(ordered, box, {
    searchRadius: Math.max(12, Math.round(width * 0.056)),
    confidenceThreshold: 0.6,
  });
  const smoothed = request.smoothingWindow > 1
    ? smoothTrack(raw, request.smoothingWindow) : raw;
  const total = frames.length;
  // 5.1: rotation per point vs the first-frame template (ZNCC angle search).
  const template = cropGray(ordered[0]!, box);
  let lastRotation = 0;
  const points = smoothed.map((point) => {
    let rotation = lastRotation;
    if (!point.lost && template) {
      const cx = point.x + (box.w * point.scale) / 2;
      const cy = point.y + (box.h * point.scale) / 2;
      const est = estimateTemplateRotation(
        template, ordered[point.frame] ?? ordered[0]!, { x: cx, y: cy });
      if (!est.flat && est.confidence > 0.5) rotation = est.angleDeg;
      lastRotation = rotation;
    }
    return {
      frameOffset: backward ? total - 1 - point.frame : point.frame,
      // Center, normalized to frame size.
      x: (point.x + (box.w * point.scale) / 2) / width,
      y: (point.y + (box.h * point.scale) / 2) / height,
      scale: point.scale,
      rotation: backward ? -rotation : rotation,
      confidence: point.confidence,
      lost: point.lost,
    };
  }).sort((a, b) => a.frameOffset - b.frameOffset);
  control.onProgress(1, 'اكتمل التتبع');
  return {
    points, analysisWidth: width, analysisHeight: height,
    framesAnalyzed: total,
    elapsedMs: Math.round(performance.now() - started),
  };
}

export async function runStabilizeJob(
  filePath: string, srcW: number, srcH: number,
  request: MotionJobRequest, control: MotionControl,
): Promise<StabilizeJobResult> {
  const started = performance.now();
  const { frames, width, height } = await extractGrayFrames(
    filePath, request, srcW, srcH, control);
  const shifts: { dx: number; dy: number; confidence: number; sceneCut: boolean }[] = [];
  for (let i = 1; i < frames.length; i++) {
    if (control.signal.aborted) throw new Error('أُلغي تحليل الحركة');
    const cut = detectSceneCut(frames[i - 1]!, frames[i]!);
    if (cut) {
      shifts.push({ dx: 0, dy: 0, confidence: 0, sceneCut: true });
    } else {
      const shift = estimateShift(frames[i - 1]!, frames[i]!, {
        maxShift: Math.max(10, Math.round(width * 0.044)),
      });
      shifts.push({ ...shift, sceneCut: false });
    }
    if (i % 10 === 0) {
      control.onProgress(0.7 + (i / frames.length) * 0.3, 'قياس الإزاحة بين الإطارات');
      await new Promise((r) => setImmediate(r));
    }
  }
  // Stabilize each shot separately; a scene cut resets the camera path.
  const corrections: { x: number; y: number }[] = new Array(frames.length)
    .fill(null).map(() => ({ x: 0, y: 0 }));
  let jitterBeforeSq = 0, jitterAfterSq = 0, jitterWeight = 0;
  let segmentStart = 0;
  const flushSegment = (segmentEnd: number): void => {
    // Frames [segmentStart, segmentEnd), shifts between them.
    const segmentShifts = shifts.slice(segmentStart, Math.max(segmentStart, segmentEnd - 1));
    if (segmentShifts.length === 0) return;
    const result = stabilizationCorrections(segmentShifts, {
      strength: 1, window: Math.max(1, request.smoothingWindow),
    });
    result.corrections.forEach((correction, i) => {
      corrections[segmentStart + i] = correction;
    });
    const weight = Math.max(1, segmentShifts.length - 1);
    jitterBeforeSq += result.jitterBefore ** 2 * weight;
    jitterAfterSq += result.jitterAfter ** 2 * weight;
    jitterWeight += weight;
  };
  for (let i = 0; i < shifts.length; i++) {
    if (shifts[i]!.sceneCut) {
      flushSegment(i + 1);
      segmentStart = i + 1;
    }
  }
  flushSegment(frames.length);
  const points = corrections.map((correction, i) => ({
    frameOffset: i,
    dx: correction.x / width,
    dy: correction.y / height,
    confidence: i === 0 ? 1 : shifts[i - 1]!.confidence,
    sceneCut: i > 0 && shifts[i - 1]!.sceneCut,
  }));
  control.onProgress(1, 'اكتمل التثبيت');
  return {
    points,
    jitterBefore: jitterWeight > 0 ? Math.sqrt(jitterBeforeSq / jitterWeight) : 0,
    jitterAfter: jitterWeight > 0 ? Math.sqrt(jitterAfterSq / jitterWeight) : 0,
    analysisWidth: width, analysisHeight: height,
    framesAnalyzed: frames.length,
    elapsedMs: Math.round(performance.now() - started),
  };
}

export { jitterMetric };
