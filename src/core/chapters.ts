/**
 * Phase-6 chapter export (pure): chapter markers -> human-readable chapter
 * list ("HH:MM:SS title", YouTube-style) and FFmpeg ffmetadata chapters.
 */
import { fpsValue, type Marker, type Rational } from './model.js';

export interface Chapter {
  frame: number;
  /** Seconds from sequence start (frame / fps). */
  startSec: number;
  title: string;
}

function fpsNumber(fps: Rational | number): number {
  const v = typeof fps === 'number' ? fps : fpsValue(fps);
  if (!Number.isFinite(v) || v <= 0) throw new Error('fps must be positive');
  return v;
}

/** Chapter markers only, sorted by frame; empty labels get «فصل N». */
export function chapterList(markers: readonly Marker[], fps: Rational | number): Chapter[] {
  const f = fpsNumber(fps);
  return markers
    .filter((m) => m.chapter === true)
    .sort((a, b) => a.frame - b.frame)
    .map((m, i) => ({
      frame: m.frame,
      startSec: Math.max(0, m.frame) / f,
      title: m.label.replace(/[\r\n]+/g, ' ').trim() || `فصل ${i + 1}`,
    }));
}

function hms(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(h)}:${p(m)}:${p(s)}`;
}

/**
 * Plain chapter list, one "HH:MM:SS title" per line (trailing newline).
 * Returns '' when the sequence has no chapter markers.
 */
export function formatChapters(markers: readonly Marker[], fps: Rational | number): string {
  const chapters = chapterList(markers, fps);
  if (chapters.length === 0) return '';
  return chapters.map((c) => `${hms(c.startSec)} ${c.title}`).join('\n') + '\n';
}

function escapeFfmetadata(value: string): string {
  return value.replace(/([=;#\\])/g, '\\$1').replace(/[\r\n]+/g, ' ');
}

/**
 * FFmpeg ffmetadata with one [CHAPTER] block per chapter marker
 * (TIMEBASE=1/1000). Each chapter ends where the next begins; the last ends
 * at `durationFrames` when given, otherwise one second after its start.
 * Returns '' when there are no chapter markers.
 */
export function formatChaptersFfmetadata(
  markers: readonly Marker[], fps: Rational | number, durationFrames?: number,
): string {
  const chapters = chapterList(markers, fps);
  if (chapters.length === 0) return '';
  const f = fpsNumber(fps);
  const lines = [';FFMETADATA1'];
  chapters.forEach((c, i) => {
    const startMs = Math.round(c.startSec * 1000);
    const next = chapters[i + 1];
    let endMs: number;
    if (next) endMs = Math.round(next.startSec * 1000);
    else if (durationFrames !== undefined && durationFrames > c.frame) {
      endMs = Math.round((durationFrames / f) * 1000);
    } else endMs = startMs + 1000;
    if (endMs <= startMs) endMs = startMs + 1;
    lines.push(
      '[CHAPTER]',
      'TIMEBASE=1/1000',
      `START=${startMs}`,
      `END=${endMs}`,
      `title=${escapeFfmetadata(c.title)}`,
    );
  });
  return lines.join('\n') + '\n';
}
