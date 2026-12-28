/**
 * YOUS-PRO Studio 5.1 — tools & output logic (pure, no I/O).
 *
 * Ownership: this module only. The coordinator wires it into the UI/model/
 * export pipeline. Design rules (user acceptance criterion: professional
 * and smooth, not feature count):
 *  - Every compound operation (paste, compound clip, track patch, magnetic
 *    gap-close) is ONE pure transform of Project/Sequence, so the UI can
 *    commit it as a single undo step via EditorStore.execute.
 *  - Drag-and-drop gets cheap *plan* functions (planPasteClips51,
 *    planCompoundClip51, planTrackReorder51) that report placements and
 *    conflicts without mutating, so previews never throw mid-drag.
 *  - Selection is O(clips) with no deep clones; thumbnails are planned
 *    only for the visible viewport, batched, cache-aware (lazy loading).
 *  - Clipboard / template / font / output-spec inputs are strictly
 *    validated (unknown keys, forbidden keys, size/count bounds) because
 *    they can arrive from files or other applications.
 *
 * Model extensions the coordinator must add before persisting:
 *  - `Track.color?: string` (#rrggbb) — used by setTrackColor51; the v6
 *    validator currently rejects unknown track keys.
 *  - `Clip.parentClipId?: string` — clipboard relations are carried in
 *    paste placements until the model field exists.
 *  - `Project.userTemplates?: UserTemplateRecord51[]` and a user-font
 *    registry (metadata record here; font bytes belong in main-process
 *    storage, never base64 inside the project document).
 */
import {
  clipDurationFrames, clipEndFrame, clone, defaultAudio, defaultCamera,
  defaultColorAdjust, defaultTransform, fpsValue, gradeFromAdjustment,
  makeTrack, newId,
  type Clip, type Project, type Rational, type Sequence, type Track,
  type TrackKind,
} from './model.js';
import { validateProjectViaRegistry as validateProject } from './projectValidator.js';
import { validateTemplateData, type TemplateData } from './templates.js';

export type IdGen51 = () => string;

export class Tools51Error extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'Tools51Error';
  }
}
function fail(code: string, msg: string): never { throw new Tools51Error(code, msg); }

export const TOOLS51_LIMITS = {
  clipboardMaxClips: 256,
  clipboardMaxBytes: 2 * 1024 * 1024,
  clipboardMaxDepth: 24,
  maxNestDepth: 8, // matches scene.ts MAX_NEST_DEPTH
  trackHeightMin: 24,
  trackHeightMax: 400,
  trackNameMax: 256,
  thumbnailMaxJobs: 240,
  thumbnailBatchSize: 12,
  userTemplatesMax: 128,
  userTemplatesMaxBytes: 2 * 1024 * 1024,
  userFontMaxBytes: 16 * 1024 * 1024,
  outputMaxDurationSec: 7200,
  gifMaxDurationSec: 120,
  outputMaxPixels: 3840 * 2160,
} as const;

// ------------------------------------------------------------ validation kit

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const HASH_RE = /^[0-9a-f]{64}$/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function obj(v: unknown, path: string, allowed: readonly string[]): Record<string, unknown> {
  if (!isObj(v)) fail('VALIDATION', `${path}: يجب أن يكون كائناً`);
  for (const k of Object.keys(v)) {
    if (FORBIDDEN_KEYS.has(k)) fail('VALIDATION', `${path}.${k}: مفتاح ممنوع`);
    if (!allowed.includes(k)) fail('VALIDATION', `${path}.${k}: مفتاح غير معروف`);
  }
  return v;
}
function str(v: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof v !== 'string') fail('VALIDATION', `${path}: يجب أن يكون نصاً`);
  const s = v as string;
  if (!allowEmpty && s.trim().length === 0) fail('VALIDATION', `${path}: لا يجوز أن يكون فارغاً`);
  if (s.length > max) fail('VALIDATION', `${path}: أطول من ${max} حرفاً`);
  if (s.includes('\0')) fail('VALIDATION', `${path}: يحتوي NUL`);
  return s;
}
function intIn(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    fail('VALIDATION', `${path}: يجب أن يكون عدداً صحيحاً بين ${min} و${max}`);
  }
  return v as number;
}
function numIn(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    fail('VALIDATION', `${path}: يجب أن يكون رقماً بين ${min} و${max}`);
  }
  return v as number;
}
function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail('VALIDATION', `${path}: يجب أن يكون قيمة منطقية`);
  return v as boolean;
}
function oneOf<T extends string>(v: unknown, path: string, values: readonly T[]): T {
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) {
    fail('VALIDATION', `${path}: يجب أن يكون واحداً من ${values.join('|')}`);
  }
  return v as T;
}
function uuid(v: unknown, path: string): string {
  const s = str(v, path, 36);
  if (!UUID_RE.test(s)) fail('VALIDATION', `${path}: يجب أن يكون UUID`);
  return s;
}

/** Reject cycles, excessive depth, forbidden keys and non-finite numbers. */
function scanSafe(v: unknown, maxDepth: number, path = 'input'): void {
  const seen = new Set<unknown>();
  const walk = (x: unknown, depth: number, p: string): void => {
    if (depth > maxDepth) fail('TOO_DEEP', `${p}: عمق زائد`);
    if (typeof x === 'number' && !Number.isFinite(x)) fail('VALIDATION', `${p}: رقم غير منتهٍ`);
    if (typeof x === 'string' && x.includes('\0')) fail('VALIDATION', `${p}: يحتوي NUL`);
    if (x && typeof x === 'object') {
      if (seen.has(x)) fail('VALIDATION', `${p}: مرجع دائري`);
      seen.add(x);
      if (Array.isArray(x)) x.forEach((item, i) => walk(item, depth + 1, `${p}[${i}]`));
      else {
        for (const [k, value] of Object.entries(x as Record<string, unknown>)) {
          if (FORBIDDEN_KEYS.has(k)) fail('VALIDATION', `${p}.${k}: مفتاح ممنوع`);
          walk(value, depth + 1, `${p}.${k}`);
        }
      }
      seen.delete(x);
    }
  };
  walk(v, 0, path);
}

function jsonByteLength(v: unknown): number {
  const text = JSON.stringify(v);
  if (text === undefined) fail('VALIDATION', 'قيمة غير قابلة للتسلسل');
  // UTF-8 byte length without TextEncoder dependency assumptions.
  let bytes = 0;
  for (let i = 0; i < text!.length; i++) {
    const c = text!.charCodeAt(i);
    bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : (c & 0xfc00) === 0xd800 ? 2 : 3;
  }
  return bytes;
}

function freshId(idGen: IdGen51, taken: ReadonlySet<string>, what: string): string {
  for (let attempt = 0; attempt < 16; attempt++) {
    const id = idGen();
    if (typeof id === 'string' && UUID_RE.test(id) && !taken.has(id)) return id;
  }
  return fail('ID_GEN', `تعذّر توليد معرّف فريد لـ${what}`);
}

function requireSequence(project: Project, sequenceId: string): Sequence {
  const seq = project.sequences.find((s) => s.id === sequenceId);
  if (!seq) fail('NOT_FOUND', `التسلسل غير موجود: ${sequenceId}`);
  return seq!;
}

// ============================================================ 1. clipboard

export interface ClipboardEntry51 {
  clip: Clip;
  /** Index of the source track (top-to-bottom) at copy time. */
  trackIndex: number;
  trackKind: TrackKind;
  /** startFrame relative to the payload origin (earliest copied start). */
  relativeStartFrame: number;
  /** Optional parent clip id (relation preserved when parent is copied too). */
  parentClipId?: string;
}

export interface ClipboardPayload51 {
  format: 'youspro-clipboard';
  version: 1;
  /** Earliest copied startFrame in the source sequence. */
  originFrame: number;
  entries: ClipboardEntry51[];
}

export interface CopyOptions51 {
  /** parentClipId per clip id, when the model/UI tracks parenting. */
  parentByClipId?: Readonly<Record<string, string>>;
}

/**
 * Serialize selected clips of one sequence into a clipboard payload.
 * Tracking/stabilization links are dropped: their analyses are keyed to
 * absolute sequence frames and are not part of the payload (same rule as
 * duplicateClips). Media/sequence references travel as ids only — pasting
 * into a project that lacks them is rejected at paste time.
 */
export function serializeClips51(
  sequence: Sequence, clipIds: readonly string[], opts: CopyOptions51 = {},
): ClipboardPayload51 {
  if (clipIds.length === 0) fail('EMPTY', 'لا مقاطع محددة للنسخ');
  if (clipIds.length > TOOLS51_LIMITS.clipboardMaxClips) {
    fail('TOO_LARGE', `النسخ محدود بـ${TOOLS51_LIMITS.clipboardMaxClips} مقطعاً`);
  }
  const wanted = new Set(clipIds);
  if (wanted.size !== clipIds.length) fail('VALIDATION', 'معرّفات مقاطع مكررة في النسخ');
  const found: { clip: Clip; trackIndex: number; trackKind: TrackKind }[] = [];
  sequence.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) {
      if (wanted.has(clip.id)) found.push({ clip, trackIndex, trackKind: track.kind });
    }
  });
  if (found.length !== wanted.size) fail('NOT_FOUND', 'بعض المقاطع المحددة غير موجودة في التسلسل');
  const originFrame = Math.min(...found.map((f) => f.clip.startFrame));
  const entries: ClipboardEntry51[] = found
    .sort((a, b) => a.trackIndex - b.trackIndex || a.clip.startFrame - b.clip.startFrame)
    .map(({ clip, trackIndex, trackKind }) => {
      const copy = clone(clip);
      delete copy.trackingLink;
      delete copy.stabilization;
      const entry: ClipboardEntry51 = {
        clip: copy, trackIndex, trackKind,
        relativeStartFrame: clip.startFrame - originFrame,
      };
      const parent = opts.parentByClipId?.[clip.id]
        ?? (clip as Clip & { parentClipId?: unknown }).parentClipId;
      if (typeof parent === 'string' && parent.length > 0) entry.parentClipId = parent;
      return entry;
    });
  const payload: ClipboardPayload51 = {
    format: 'youspro-clipboard', version: 1, originFrame, entries,
  };
  // Round-trip through the strict parser so copy can never emit a payload
  // that paste would reject.
  return parseClipboard51(payload);
}

export function stringifyClipboard51(payload: ClipboardPayload51): string {
  const clean = parseClipboard51(payload);
  const text = JSON.stringify(clean);
  if (jsonByteLength(clean) > TOOLS51_LIMITS.clipboardMaxBytes) {
    fail('TOO_LARGE', 'حمولة الحافظة أكبر من الحد المسموح');
  }
  return text;
}

/**
 * Strictly validate an unknown clipboard payload (object or JSON text).
 * Clip shapes are judged by the project validator inside a synthetic
 * project, so every clip field/range rule of schema v6 applies; media and
 * sequence references are checked for shape only here (existence is a
 * paste-time, target-project concern).
 */
export function parseClipboard51(input: unknown): ClipboardPayload51 {
  let raw: unknown = input;
  if (typeof input === 'string') {
    if (input.length > TOOLS51_LIMITS.clipboardMaxBytes) {
      fail('TOO_LARGE', 'نص الحافظة أكبر من الحد المسموح');
    }
    try { raw = JSON.parse(input); } catch { fail('VALIDATION', 'نص الحافظة ليس JSON صالحاً'); }
  }
  scanSafe(raw, TOOLS51_LIMITS.clipboardMaxDepth, 'clipboard');
  if (jsonByteLength(raw) > TOOLS51_LIMITS.clipboardMaxBytes) {
    fail('TOO_LARGE', 'حمولة الحافظة أكبر من الحد المسموح');
  }
  const o = obj(raw, 'clipboard', ['format', 'version', 'originFrame', 'entries']);
  if (o.format !== 'youspro-clipboard') fail('VALIDATION', 'صيغة حافظة غير معروفة');
  if (o.version !== 1) fail('VALIDATION', `إصدار حافظة غير مدعوم: ${String(o.version)}`);
  const originFrame = intIn(o.originFrame, 'clipboard.originFrame', 0, 100_000_000);
  if (!Array.isArray(o.entries) || o.entries.length === 0
    || o.entries.length > TOOLS51_LIMITS.clipboardMaxClips) {
    fail('VALIDATION', `مقاطع الحافظة يجب أن تكون 1..${TOOLS51_LIMITS.clipboardMaxClips}`);
  }
  const clipIds = new Set<string>();
  const entries: ClipboardEntry51[] = (o.entries as unknown[]).map((rawEntry, i) => {
    const p = `clipboard.entries[${i}]`;
    const e = obj(rawEntry, p, ['clip', 'trackIndex', 'trackKind', 'relativeStartFrame', 'parentClipId']);
    const trackIndex = intIn(e.trackIndex, `${p}.trackIndex`, 0, 511);
    const trackKind = oneOf(e.trackKind, `${p}.trackKind`,
      ['video', 'audio', 'adjustment', 'caption'] as const);
    const relativeStartFrame = intIn(e.relativeStartFrame, `${p}.relativeStartFrame`, 0, 100_000_000);
    if (!isObj(e.clip)) fail('VALIDATION', `${p}.clip: يجب أن يكون كائناً`);
    const clipRaw = e.clip as Record<string, unknown>;
    // Relations/analyses do not travel inside the clip object itself.
    if ('parentClipId' in clipRaw || 'absPath' in clipRaw || 'relPath' in clipRaw) {
      fail('VALIDATION', `${p}.clip: حقل ممنوع في مقطع الحافظة`);
    }
    const entry: ClipboardEntry51 = {
      clip: validateClipboardClip(clipRaw, trackKind, p),
      trackIndex, trackKind, relativeStartFrame,
    };
    if (clipIds.has(entry.clip.id)) fail('VALIDATION', `${p}: معرّف مقطع مكرر في الحافظة`);
    clipIds.add(entry.clip.id);
    if (entry.clip.startFrame !== originFrame + relativeStartFrame) {
      fail('VALIDATION', `${p}: بداية المقطع لا تطابق الإزاحة النسبية`);
    }
    if (e.parentClipId !== undefined) entry.parentClipId = uuid(e.parentClipId, `${p}.parentClipId`);
    return entry;
  });
  // Parent relations must be acyclic (external parents are allowed here and
  // dropped at paste; cycles among copied clips are not).
  const parentOf = new Map(entries
    .filter((e) => e.parentClipId && clipIds.has(e.parentClipId))
    .map((e) => [e.clip.id, e.parentClipId!]));
  for (const id of parentOf.keys()) {
    const chain = new Set<string>();
    let cur: string | undefined = id;
    while (cur && parentOf.has(cur)) {
      if (chain.has(cur)) fail('VALIDATION', 'دورة في علاقات أب/ابن داخل الحافظة');
      chain.add(cur);
      cur = parentOf.get(cur);
    }
  }
  return { format: 'youspro-clipboard', version: 1, originFrame, entries };
}

/** Judge one clip with the schema-v6 validator via a synthetic project. */
function validateClipboardClip(
  clipRaw: Record<string, unknown>, trackKind: TrackKind, path: string,
): Clip {
  const trackId = typeof clipRaw.trackId === 'string' && UUID_RE.test(clipRaw.trackId)
    ? clipRaw.trackId : fail('VALIDATION', `${path}.clip.trackId: يجب أن يكون UUID`);
  const project = syntheticProjectForClip(clipRaw, trackKind, trackId as string);
  let validated: Project;
  try {
    validated = validateProject(project);
  } catch (err) {
    fail('VALIDATION', `${path}.clip: ${err instanceof Error ? err.message : String(err)}`);
  }
  const clip = validated!.sequences[0]!.tracks[0]!.clips[0]!;
  if (clip.trackingLink || clip.stabilization) {
    fail('VALIDATION', `${path}.clip: روابط التتبع/التثبيت لا تُنسخ في الحافظة`);
  }
  return clip;
}

const SYNTHETIC_SEQ_ID = '00000000-0000-4000-8000-000000000001';
function syntheticProjectForClip(
  clipRaw: Record<string, unknown>, trackKind: TrackKind, trackId: string,
): unknown {
  const mediaPool: unknown[] = [];
  const sequences: unknown[] = [];
  if (typeof clipRaw.mediaId === 'string') {
    mediaPool.push({
      id: clipRaw.mediaId, name: 'clipboard-media',
      kind: trackKind === 'audio' ? 'audio' : 'video',
      state: 'online', size: 0, mtimeMs: 0, contentHash: '', probe: {},
    });
  }
  if (typeof clipRaw.sequenceId === 'string' && clipRaw.sequenceId !== SYNTHETIC_SEQ_ID) {
    sequences.push(syntheticSequence(clipRaw.sequenceId, []));
  }
  const track = {
    id: trackId, kind: trackKind, name: 'clipboard', locked: false, muted: false,
    hidden: false, height: 64,
    audioMix: {
      gainDb: 0, pan: 0, solo: false, role: 'none', eq: [],
      compressor: { enabled: false, thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 200, makeupDb: 0 },
    },
    clips: [clipRaw],
  };
  const main = syntheticSequence(SYNTHETIC_SEQ_ID, [track]);
  return {
    schemaVersion: 6, id: '00000000-0000-4000-8000-000000000002',
    name: 'clipboard', createdAt: '2026-01-01T00:00:00.000Z',
    modifiedAt: '2026-01-01T00:00:00.000Z',
    activeSequenceId: SYNTHETIC_SEQ_ID,
    sequences: [main, ...sequences], mediaPool,
  };
}
function syntheticSequence(id: string, tracks: unknown[]): unknown {
  return {
    id, name: 'clipboard', width: 1920, height: 1080, fps: { num: 30, den: 1 },
    sampleRate: 48000, tracks, markers: [],
    masterAudio: {
      gainDb: 0, eq: [], limiterCeilingDb: -1, loudnessTargetLufs: null,
      compressor: { enabled: false, thresholdDb: -18, ratio: 3, attackMs: 10, releaseMs: 200, makeupDb: 0 },
    },
    ducking: { enabled: false, amountDb: 6, thresholdDb: -24, attackMs: 50, releaseMs: 400 },
    camera: { x: 0, y: 0, scale: 1, rotation: 0, keyframes: {} },
    trackingAnalyses: [], stabilizationAnalyses: [],
    captions: {
      cues: [],
      style: {
        fontFamily: 'Cairo', fontSize: 44, color: '#ffffff', backgroundColor: '#000000',
        backgroundOpacity: 0.72, position: 'bottom', burnIn: true,
      },
    },
  };
}

export interface PasteOptions51 {
  /** Timeline frame where the payload origin lands (default: originFrame). */
  atFrame?: number;
  /**
   * Track index (top-to-bottom) that the topmost copied track maps to;
   * relative track offsets are preserved. Default: same indices as copied.
   */
  targetTrackIndex?: number;
}

export interface PastePlacement51 {
  sourceClipId: string;
  trackId: string;
  trackIndex: number;
  startFrame: number;
  endFrame: number;
  /** Mapped parent (new id) when the parent was copied too. */
  parentClipId?: string;
}

export interface PastePlan51 {
  ok: boolean;
  atFrame: number;
  placements: PastePlacement51[];
  /** Human-readable conflicts (locked/missing track, overlap, missing media). */
  conflicts: string[];
}

/**
 * Cheap drag-preview / pre-flight for paste: resolves target tracks and
 * conflicts without mutating or deep-cloning the project.
 */
export function planPasteClips51(
  project: Project, sequenceId: string,
  payloadInput: ClipboardPayload51 | string | unknown, opts: PasteOptions51 = {},
): PastePlan51 {
  const payload = parseClipboard51(payloadInput);
  const seq = requireSequence(project, sequenceId);
  const atFrame = opts.atFrame === undefined
    ? payload.originFrame : intIn(opts.atFrame, 'atFrame', 0, 100_000_000);
  const minTrack = Math.min(...payload.entries.map((e) => e.trackIndex));
  const anchor = opts.targetTrackIndex === undefined
    ? minTrack : intIn(opts.targetTrackIndex, 'targetTrackIndex', 0, 511);
  const mediaIds = new Set(project.mediaPool.map((a) => a.id));
  const sequenceIds = new Set(project.sequences.map((s) => s.id));
  const conflicts: string[] = [];
  const placements: PastePlacement51[] = payload.entries.map((entry) => {
    const trackIndex = anchor + (entry.trackIndex - minTrack);
    const track = seq.tracks[trackIndex];
    const startFrame = atFrame + entry.relativeStartFrame;
    const endFrame = startFrame + clipDurationFrames(entry.clip);
    if (!track) {
      conflicts.push(`لا يوجد مسار عند الموضع ${trackIndex + 1} للمقطع «${entry.clip.name}»`);
    } else {
      if (track.kind !== entry.trackKind) {
        conflicts.push(`المقطع «${entry.clip.name}» يحتاج مسار ${entry.trackKind} والهدف ${track.kind}`);
      }
      if (track.locked) conflicts.push(`المسار «${track.name}» مقفل`);
      const hit = track.clips.find((c) => startFrame < clipEndFrame(c) && endFrame > c.startFrame);
      if (hit) conflicts.push(`المقطع «${entry.clip.name}» يتداخل مع «${hit.name}» على «${track.name}»`);
    }
    if (entry.clip.mediaId && !mediaIds.has(entry.clip.mediaId)) {
      conflicts.push(`الوسيط المرجعي للمقطع «${entry.clip.name}» غير موجود في هذا المشروع`);
    }
    if (entry.clip.sequenceId) {
      if (!sequenceIds.has(entry.clip.sequenceId)) {
        conflicts.push(`التسلسل المرجعي للمقطع «${entry.clip.name}» غير موجود في هذا المشروع`);
      } else if (entry.clip.sequenceId === sequenceId
        || wouldCreateSequenceCycle51(project, sequenceId, entry.clip.sequenceId)) {
        conflicts.push(`لصق «${entry.clip.name}» يخلق دورة تسلسلات متداخلة`);
      }
    }
    const placement: PastePlacement51 = {
      sourceClipId: entry.clip.id,
      trackId: track?.id ?? '',
      trackIndex, startFrame, endFrame,
    };
    return placement;
  });
  // Overlaps among the pasted clips themselves (same target track).
  const byTrack = new Map<number, PastePlacement51[]>();
  for (const p of placements) {
    const list = byTrack.get(p.trackIndex) ?? [];
    list.push(p); byTrack.set(p.trackIndex, list);
  }
  for (const list of byTrack.values()) {
    const sorted = [...list].sort((a, b) => a.startFrame - b.startFrame);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.startFrame < sorted[i - 1]!.endFrame) {
        conflicts.push('مقاطع ملصقة متداخلة فيما بينها على نفس المسار');
        break;
      }
    }
  }
  return { ok: conflicts.length === 0, atFrame, placements, conflicts };
}

export interface PasteResult51 {
  project: Project;
  clipIds: string[];
  /** source clip id -> new clip id */
  idMap: Record<string, string>;
  placements: PastePlacement51[];
  /** Parent relations dropped because the parent was not copied. */
  droppedParentRelations: number;
}

/**
 * Paste as ONE pure project transform (single undo step in the UI).
 * Clip ids are regenerated; internal parent/child relations are remapped
 * and returned in placements (apply to Clip.parentClipId once the model
 * field lands); external parents are dropped and counted, never guessed.
 */
export function pasteClips51(
  project: Project, sequenceId: string,
  payloadInput: ClipboardPayload51 | string | unknown,
  opts: PasteOptions51 = {}, idGen: IdGen51 = newId,
): PasteResult51 {
  const payload = parseClipboard51(payloadInput);
  const plan = planPasteClips51(project, sequenceId, payload, opts);
  // Lock violations get their own code (5.9 policy), not a generic conflict.
  const lockedTarget = plan.placements
    .map((p) => requireSequence(project, sequenceId).tracks[p.trackIndex])
    .find((t) => t?.locked);
  if (lockedTarget) {
    fail('TRACK_LOCKED',
      `المسار «${lockedTarget!.name}» مقفل — افتح قفله أولاً للصق عليه`);
  }
  if (!plan.ok) fail('PASTE_CONFLICT', plan.conflicts.join('؛ '));
  // Structural-sharing draft: only target tracks are copied; the single
  // validateProject at the end is the integrity gate (and deep-copies).
  const sourceSeq = requireSequence(project, sequenceId);
  const targetIndices = new Set(plan.placements.map((p) => p.trackIndex));
  const seq: Sequence = {
    ...sourceSeq,
    tracks: sourceSeq.tracks.map((t, i) => (targetIndices.has(i)
      ? { ...t, clips: [...t.clips] } : t)),
  };
  const draft: Project = {
    ...project,
    sequences: project.sequences.map((s) => (s.id === sequenceId ? seq : s)),
  };
  const taken = new Set<string>();
  for (const s of project.sequences) {
    taken.add(s.id);
    for (const t of s.tracks) { taken.add(t.id); for (const c of t.clips) taken.add(c.id); }
  }
  const idMap: Record<string, string> = {};
  for (const entry of payload.entries) {
    const id = freshId(idGen, taken, 'مقطع ملصق');
    taken.add(id);
    idMap[entry.clip.id] = id;
  }
  let droppedParentRelations = 0;
  const placements: PastePlacement51[] = [];
  payload.entries.forEach((entry, i) => {
    const placement = plan.placements[i]!;
    const track = seq.tracks[placement.trackIndex]!;
    const clip = clone(entry.clip);
    clip.id = idMap[entry.clip.id]!;
    clip.trackId = track.id;
    clip.startFrame = placement.startFrame;
    track.clips.push(clip);
    track.clips.sort((a, b) => a.startFrame - b.startFrame);
    const out: PastePlacement51 = { ...placement, trackId: track.id };
    if (entry.parentClipId) {
      const mapped = idMap[entry.parentClipId];
      if (mapped) out.parentClipId = mapped;
      else droppedParentRelations += 1;
    }
    placements.push(out);
  });
  const validated = validateProject(draft);
  validated.modifiedAt = new Date().toISOString();
  return {
    project: validated,
    clipIds: payload.entries.map((e) => idMap[e.clip.id]!),
    idMap, placements, droppedParentRelations,
  };
}

// ===================================================== 2. compound sequence

/** Sequence reference graph edges: sequence id -> referenced sequence ids. */
function sequenceRefs(project: Project): Map<string, string[]> {
  return new Map(project.sequences.map((s) => [
    s.id,
    s.tracks.flatMap((t) => t.clips.filter((c) => c.sequenceId).map((c) => c.sequenceId!)),
  ]));
}

/** True if making `parentId` contain a clip of `childId` would close a cycle. */
export function wouldCreateSequenceCycle51(
  project: Project, parentId: string, childId: string,
): boolean {
  if (parentId === childId) return true;
  const refs = sequenceRefs(project);
  const seen = new Set<string>();
  const stack = [childId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === parentId) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const next of refs.get(cur) ?? []) stack.push(next);
  }
  return false;
}

/** Throw on any nested-sequence cycle or depth beyond the scene limit. */
export function assertSequenceGraphAcyclic51(project: Project): void {
  const refs = sequenceRefs(project);
  const state = new Map<string, 'visiting' | 'done'>();
  const depthOf = new Map<string, number>();
  const visit = (id: string, depth: number): number => {
    if (depth > TOOLS51_LIMITS.maxNestDepth) {
      fail('NEST_DEPTH', `عمق التداخل يتجاوز ${TOOLS51_LIMITS.maxNestDepth} عند التسلسل ${id}`);
    }
    if (state.get(id) === 'visiting') fail('SEQUENCE_CYCLE', `دورة تسلسلات متداخلة عند ${id}`);
    if (state.get(id) === 'done') return depthOf.get(id) ?? 0;
    state.set(id, 'visiting');
    let max = 0;
    for (const child of refs.get(id) ?? []) max = Math.max(max, 1 + visit(child, depth + 1));
    state.set(id, 'done');
    depthOf.set(id, max);
    return max;
  };
  for (const seq of project.sequences) visit(seq.id, 0);
}

export interface CompoundOptions51 {
  name?: string;
  /** Track that receives the compound clip (default: first free candidate). */
  targetTrackId?: string;
}

export interface CompoundPlan51 {
  ok: boolean;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  sourceTrackIds: string[];
  /** Track chosen for the compound clip, or null when none fits. */
  targetTrackId: string | null;
  conflicts: string[];
}

interface PickedClip { clip: Clip; track: Track; trackIndex: number; }

function pickClips(seq: Sequence, clipIds: readonly string[]): PickedClip[] {
  if (clipIds.length === 0) fail('EMPTY', 'لا مقاطع محددة لإنشاء مقطع مركّب');
  if (clipIds.length > 4096) fail('TOO_LARGE', 'مقاطع مركّبة أكثر من اللازم');
  const wanted = new Set(clipIds);
  if (wanted.size !== clipIds.length) fail('VALIDATION', 'معرّفات مقاطع مكررة');
  const picked: PickedClip[] = [];
  seq.tracks.forEach((track, trackIndex) => {
    for (const clip of track.clips) {
      if (wanted.has(clip.id)) picked.push({ clip, track, trackIndex });
    }
  });
  if (picked.length !== wanted.size) fail('NOT_FOUND', 'بعض المقاطع المحددة غير موجودة في التسلسل');
  return picked;
}

/**
 * Pre-flight for "make compound clip": span, source tracks and the track
 * the compound clip would land on. The compound clip needs a track that is
 * free across the whole span once the selected clips leave it; candidates
 * are the selected clips' own tracks first (top-to-bottom), then any other
 * unlocked video/audio track. Adjustment/caption tracks cannot host a
 * sequence clip in schema v6.
 */
export function planCompoundClip51(
  project: Project, sequenceId: string,
  clipIds: readonly string[], opts: CompoundOptions51 = {},
): CompoundPlan51 {
  const seq = requireSequence(project, sequenceId);
  const picked = pickClips(seq, clipIds);
  const startFrame = Math.min(...picked.map((p) => p.clip.startFrame));
  const endFrame = Math.max(...picked.map((p) => clipEndFrame(p.clip)));
  const selected = new Set(clipIds);
  const conflicts: string[] = [];
  for (const { track } of picked) {
    if (track.locked) conflicts.push(`المسار «${track.name}» مقفل`);
  }
  const freeAcrossSpan = (track: Track): boolean => !track.clips.some(
    (c) => !selected.has(c.id) && startFrame < clipEndFrame(c) && endFrame > c.startFrame,
  );
  let targetTrackId: string | null = null;
  if (opts.targetTrackId !== undefined) {
    const target = seq.tracks.find((t) => t.id === opts.targetTrackId);
    if (!target) conflicts.push('مسار هدف المقطع المركّب غير موجود');
    else if (target!.kind === 'adjustment' || target!.kind === 'caption') {
      conflicts.push('المقطع المركّب لا يوضع على مسار تعديل/ترجمة');
    } else if (target!.locked) conflicts.push(`المسار «${target!.name}» مقفل`);
    else if (!freeAcrossSpan(target!)) {
      conflicts.push(`المسار «${target!.name}» مشغول داخل مدى المقطع المركّب`);
    } else targetTrackId = target!.id;
  } else {
    const ownTrackIds = [...new Set(picked.map((p) => p.track.id))];
    const candidates = [
      ...ownTrackIds.map((id) => seq.tracks.find((t) => t.id === id)!),
      ...seq.tracks.filter((t) => !ownTrackIds.includes(t.id)),
    ].filter((t) => (t.kind === 'video' || t.kind === 'audio') && !t.locked);
    targetTrackId = candidates.find(freeAcrossSpan)?.id ?? null;
    if (!targetTrackId) {
      conflicts.push('لا مسار حراً عبر مدى المقطع المركّب — أضف مسار فيديو أو حرّك المقاطع المتداخلة');
    }
  }
  return {
    ok: conflicts.length === 0,
    startFrame, endFrame, durationFrames: endFrame - startFrame,
    sourceTrackIds: [...new Set(picked.map((p) => p.track.id))],
    targetTrackId, conflicts,
  };
}

export interface CompoundResult51 {
  project: Project;
  /** New inner sequence id (open it to edit). */
  sequenceId: string;
  compoundClipId: string;
  movedClipIds: string[];
  startFrame: number;
  endFrame: number;
}

/**
 * Create a nested sequence from the selected clips as ONE pure transform
 * (single undo step). Clips keep their relative tracks and timing; the new
 * sequence mirrors the source tracks that held them (kind/name/height/
 * mixer, plus color when the model carries it), dimensions, fps, master
 * audio and ducking. Tracking/stabilization analyses of moved clips move
 * with them (points re-based); caption cues overlapping the span move
 * (split at the span edges) when a caption clip is part of the selection.
 * Markers stay in the parent sequence.
 */
export function createCompoundClip51(
  project: Project, sequenceId: string,
  clipIds: readonly string[], opts: CompoundOptions51 = {}, idGen: IdGen51 = newId,
): CompoundResult51 {
  const plan = planCompoundClip51(project, sequenceId, clipIds, opts);
  // Lock violations get their own code (5.9 policy): a selected clip on a
  // locked track, or an explicitly chosen locked target track.
  const seqForLock = requireSequence(project, sequenceId);
  const lockedSource = pickClips(seqForLock, clipIds).find((p) => p.track.locked)?.track
    ?? (opts.targetTrackId
      ? seqForLock.tracks.find((t) => t.id === opts.targetTrackId && t.locked)
      : undefined);
  if (lockedSource) {
    fail('TRACK_LOCKED',
      `المسار «${lockedSource.name}» مقفل — افتح قفله أولاً لإنشاء مقطع مركّب`);
  }
  if (!plan.ok || !plan.targetTrackId) fail('COMPOUND_CONFLICT', plan.conflicts.join('؛ '));
  assertSequenceGraphAcyclic51(project);
  // Structural-sharing draft (see pasteClips51): copy track shells and
  // clip arrays of the parent sequence only; one final validation.
  const sourceSeq = requireSequence(project, sequenceId);
  const seq: Sequence = {
    ...sourceSeq,
    tracks: sourceSeq.tracks.map((t) => ({ ...t, clips: [...t.clips] })),
    trackingAnalyses: [...sourceSeq.trackingAnalyses],
    stabilizationAnalyses: [...sourceSeq.stabilizationAnalyses],
    captions: clone(sourceSeq.captions),
  };
  const draft: Project = {
    ...project,
    sequences: project.sequences.map((s) => (s.id === sequenceId ? seq : s)),
  };
  const picked = pickClips(seq, clipIds);
  const selected = new Set(clipIds);
  const taken = new Set<string>();
  for (const s of project.sequences) {
    taken.add(s.id);
    for (const t of s.tracks) { taken.add(t.id); for (const c of t.clips) taken.add(c.id); }
    for (const a of [...s.trackingAnalyses, ...s.stabilizationAnalyses]) taken.add(a.id);
  }
  const innerId = freshId(idGen, taken, 'تسلسل مركّب'); taken.add(innerId);
  const compoundClipId = freshId(idGen, taken, 'مقطع مركّب'); taken.add(compoundClipId);
  const name = opts.name === undefined
    ? `مركّب ${draft.sequences.length}` : str(opts.name, 'name', 256).trim();

  // Mirror source tracks (only those holding selected clips), top-to-bottom.
  const sourceTracks = seq.tracks.filter((t) => plan.sourceTrackIds.includes(t.id));
  const innerTracks: Track[] = sourceTracks.map((source) => {
    const track = makeTrack(source.kind, source.name, freshId(idGen, taken, 'مسار مركّب'));
    taken.add(track.id);
    track.height = source.height;
    track.muted = source.muted;
    track.hidden = source.hidden;
    track.audioMix = clone(source.audioMix);
    const color = (source as Track & { color?: unknown }).color;
    if (typeof color === 'string') (track as Track & { color?: string }).color = color;
    track.clips = source.clips
      .filter((c) => selected.has(c.id))
      .map((c) => {
        const moved = clone(c);
        moved.trackId = track.id;
        moved.startFrame = c.startFrame - plan.startFrame;
        return moved;
      })
      .sort((a, b) => a.startFrame - b.startFrame);
    return track;
  });

  // Analyses: move those owned by moved clips; copy (new id) any analysis a
  // moved clip links to but whose source clip stays behind.
  const shiftPoints = <T extends { frame: number }>(points: T[]): T[] => points
    .filter((pt) => pt.frame >= plan.startFrame)
    .map((pt) => ({ ...pt, frame: pt.frame - plan.startFrame }));
  const innerTracking = seq.trackingAnalyses
    .filter((a) => selected.has(a.sourceClipId))
    .map((a) => ({ ...clone(a), points: shiftPoints(clone(a).points) }));
  const innerStabilization = seq.stabilizationAnalyses
    .filter((a) => selected.has(a.sourceClipId))
    .map((a) => ({ ...clone(a), points: shiftPoints(clone(a).points) }));
  seq.trackingAnalyses = seq.trackingAnalyses.filter((a) => !selected.has(a.sourceClipId));
  seq.stabilizationAnalyses = seq.stabilizationAnalyses
    .filter((a) => !selected.has(a.sourceClipId));
  for (const track of innerTracks) {
    for (const clip of track.clips) {
      if (clip.trackingLink
        && !innerTracking.some((a) => a.id === clip.trackingLink!.trackId)) {
        const source = project.sequences.find((s) => s.id === sequenceId)!
          .trackingAnalyses.find((a) => a.id === clip.trackingLink!.trackId);
        if (source) {
          const copy = {
            ...clone(source), id: freshId(idGen, taken, 'تحليل تتبع'),
            points: shiftPoints(clone(source).points),
          };
          taken.add(copy.id);
          innerTracking.push(copy);
          clip.trackingLink = { ...clip.trackingLink, trackId: copy.id };
        } else delete clip.trackingLink;
      }
      if (clip.stabilization
        && !innerStabilization.some((a) => a.id === clip.stabilization!.analysisId)) {
        const source = project.sequences.find((s) => s.id === sequenceId)!
          .stabilizationAnalyses.find((a) => a.id === clip.stabilization!.analysisId);
        if (source) {
          const copy = {
            ...clone(source), id: freshId(idGen, taken, 'تحليل تثبيت'),
            points: shiftPoints(clone(source).points),
          };
          taken.add(copy.id);
          innerStabilization.push(copy);
          clip.stabilization = { ...clip.stabilization, analysisId: copy.id };
        } else delete clip.stabilization;
      }
    }
  }

  // Caption cues follow a selected caption clip; otherwise they remain a
  // parent-sequence overlay above the compound clip.
  const innerCaptions = clone(seq.captions);
  innerCaptions.cues = [];
  if (picked.some((p) => p.clip.kind === 'caption')) {
    const fps = fpsValue(seq.fps);
    const spanStartMs = Math.round((plan.startFrame / fps) * 1000);
    const spanEndMs = Math.round((plan.endFrame / fps) * 1000);
    const remaining: typeof seq.captions.cues = [];
    for (const cue of seq.captions.cues) {
      const insideStart = Math.max(cue.startMs, spanStartMs);
      const insideEnd = Math.min(cue.endMs, spanEndMs);
      if (insideEnd > insideStart) {
        innerCaptions.cues.push({
          ...cue, id: freshId(idGen, taken, 'كابشن مركّب'),
          startMs: insideStart - spanStartMs, endMs: insideEnd - spanStartMs,
        });
        taken.add(innerCaptions.cues[innerCaptions.cues.length - 1]!.id);
      }
      if (cue.startMs < spanStartMs) {
        remaining.push({ ...cue, endMs: Math.min(cue.endMs, spanStartMs) });
      }
      if (cue.endMs > spanEndMs) {
        const tail = { ...cue, startMs: Math.max(cue.startMs, spanEndMs) };
        if (cue.startMs < spanStartMs) {
          tail.id = freshId(idGen, taken, 'كابشن');
          taken.add(tail.id);
        }
        remaining.push(tail);
      }
    }
    seq.captions = { ...seq.captions, cues: remaining.filter((c) => c.endMs > c.startMs) };
  }

  const inner: Sequence = {
    id: innerId, name,
    width: seq.width, height: seq.height, fps: clone(seq.fps),
    sampleRate: seq.sampleRate,
    ...(seq.backgroundColor ? { backgroundColor: seq.backgroundColor } : {}),
    tracks: innerTracks, markers: [],
    masterAudio: clone(seq.masterAudio), ducking: clone(seq.ducking),
    camera: defaultCamera(),
    trackingAnalyses: innerTracking, stabilizationAnalyses: innerStabilization,
    captions: innerCaptions,
  };

  // Remove moved clips from the parent and drop the compound clip in.
  for (const track of seq.tracks) {
    track.clips = track.clips.filter((c) => !selected.has(c.id));
  }
  const target = seq.tracks.find((t) => t.id === plan.targetTrackId)!;
  const compound: Clip = {
    id: compoundClipId, kind: 'sequence', name, trackId: target.id,
    sequenceId: innerId,
    startFrame: plan.startFrame, sourceIn: 0, sourceOut: plan.durationFrames,
    speed: 1, transform: defaultTransform(), opacity: 1, blendMode: 'normal',
    muted: false, adjustment: defaultColorAdjust(),
    grade: gradeFromAdjustment(defaultColorAdjust()), audio: defaultAudio(),
  };
  target.clips.push(compound);
  target.clips.sort((a, b) => a.startFrame - b.startFrame);
  draft.sequences.push(inner);
  const validated = validateProject(draft);
  assertSequenceGraphAcyclic51(validated);
  validated.modifiedAt = new Date().toISOString();
  return {
    project: validated, sequenceId: innerId, compoundClipId,
    movedClipIds: [...clipIds],
    startFrame: plan.startFrame, endFrame: plan.endFrame,
  };
}

export interface OpenCompoundResult51 {
  /** Sequence to open in the editor. */
  sequenceId: string;
  parentSequenceId: string;
  clipId: string;
  name: string;
}

/** Resolve a compound clip to the sequence the UI should open for editing. */
export function openCompoundClip51(project: Project, clipId: string): OpenCompoundResult51 {
  for (const seq of project.sequences) {
    for (const track of seq.tracks) {
      const clip = track.clips.find((c) => c.id === clipId);
      if (!clip) continue;
      if (clip.kind !== 'sequence' || !clip.sequenceId) {
        fail('NOT_COMPOUND', `المقطع «${clip.name}» ليس مقطعاً مركّباً`);
      }
      const inner = project.sequences.find((s) => s.id === clip.sequenceId);
      if (!inner) fail('NOT_FOUND', 'التسلسل الداخلي للمقطع المركّب مفقود');
      if (wouldCreateSequenceCycle51(project, seq.id, inner!.id)) {
        fail('SEQUENCE_CYCLE', 'دورة تسلسلات متداخلة تمنع فتح المقطع المركّب');
      }
      return {
        sequenceId: inner!.id, parentSequenceId: seq.id,
        clipId: clip.id, name: inner!.name,
      };
    }
  }
  return fail('NOT_FOUND', `المقطع غير موجود: ${clipId}`);
}

/** Breadcrumb path root -> ... -> target sequence id, or null if unreachable. */
export function sequenceBreadcrumb51(
  project: Project, rootSequenceId: string, targetSequenceId: string,
): string[] | null {
  const refs = sequenceRefs(project);
  if (!refs.has(rootSequenceId) || !refs.has(targetSequenceId)) return null;
  const queue: string[][] = [[rootSequenceId]];
  const seen = new Set([rootSequenceId]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (path[path.length - 1] === targetSequenceId) return path;
    for (const next of refs.get(path[path.length - 1]!) ?? []) {
      if (!seen.has(next)) { seen.add(next); queue.push([...path, next]); }
    }
  }
  return null;
}

// ============================================== 3. tracks / selection / magnetic

/** Track with the 5.1 optional color (coordinator adds it to the model). */
export type Track51 = Track & { color?: string };
export type Sequence51 = Omit<Sequence, 'tracks'> & { tracks: Track51[] };

/**
 * Track transforms use structural sharing: only the touched track (and,
 * for gap-closing, its clips' shells) is copied, so they stay fast on
 * sequences with thousands of clips. Treat returned sequences as
 * immutable, like every other editor state.
 */
function replaceTrack(
  sequence: Sequence51, index: number, track: Track51,
): Sequence51 {
  return {
    ...sequence,
    tracks: sequence.tracks.map((t, i) => (i === index ? track : t)),
  };
}
function requireTrack(seq: Sequence51, trackId: string): { track: Track51; index: number } {
  const index = seq.tracks.findIndex((t) => t.id === trackId);
  if (index < 0) fail('NOT_FOUND', `المسار غير موجود: ${trackId}`);
  return { track: seq.tracks[index]!, index };
}

export interface TrackPatch51 {
  name?: string;
  /** #rrggbb, or null to clear. */
  color?: string | null;
  height?: number;
}

/**
 * One pure transform for rename/color/height (single undo step).
 * Head controls: allowed on a locked track (5.9 lock policy in timeline.ts).
 */
export function updateTrack51(
  sequence: Sequence51, trackId: string, patch: TrackPatch51,
): Sequence51 {
  const { track: source, index } = requireTrack(sequence, trackId);
  const track: Track51 = { ...source };
  if (patch.name !== undefined) {
    const name = str(patch.name, 'track.name', TOOLS51_LIMITS.trackNameMax).trim();
    if (name.length === 0) fail('VALIDATION', 'اسم المسار لا يجوز أن يكون فارغاً');
    track.name = name;
  }
  if (patch.color !== undefined) {
    if (patch.color === null) delete track.color;
    else {
      const color = str(patch.color, 'track.color', 7);
      if (!COLOR_RE.test(color)) fail('VALIDATION', 'لون المسار يجب أن يكون #rrggbb');
      track.color = color.toLowerCase();
    }
  }
  if (patch.height !== undefined) {
    track.height = intIn(patch.height, 'track.height',
      TOOLS51_LIMITS.trackHeightMin, TOOLS51_LIMITS.trackHeightMax);
  }
  return replaceTrack(sequence, index, track);
}
export function renameTrack51(sequence: Sequence51, trackId: string, name: string): Sequence51 {
  return updateTrack51(sequence, trackId, { name });
}
export function setTrackColor51(
  sequence: Sequence51, trackId: string, color: string | null,
): Sequence51 {
  return updateTrack51(sequence, trackId, { color });
}
export function setTrackHeight51(sequence: Sequence51, trackId: string, height: number): Sequence51 {
  return updateTrack51(sequence, trackId, { height });
}

export interface TrackReorderPlan51 {
  fromIndex: number;
  /** Index the track would land on (clamped to its kind block). */
  toIndex: number;
  /** True when the requested index is reachable without crossing kind zones. */
  allowed: boolean;
  minIndex: number;
  maxIndex: number;
}

/**
 * Tracks reorder only inside their kind block (caption/adjustment/video/
 * audio zones keep compositing semantics). The plan clamps a drag target
 * into the block so the UI can preview smoothly; reorderTrack51 is strict.
 */
export function planTrackReorder51(
  sequence: Sequence51, trackId: string, toIndex: number,
): TrackReorderPlan51 {
  const { track, index } = requireTrack(sequence, trackId);
  if (!Number.isInteger(toIndex)) fail('VALIDATION', 'موضع المسار يجب أن يكون عدداً صحيحاً');
  let minIndex = index, maxIndex = index;
  while (minIndex > 0 && sequence.tracks[minIndex - 1]!.kind === track.kind) minIndex -= 1;
  while (maxIndex < sequence.tracks.length - 1
    && sequence.tracks[maxIndex + 1]!.kind === track.kind) maxIndex += 1;
  const clamped = Math.min(maxIndex, Math.max(minIndex, toIndex));
  return {
    fromIndex: index, toIndex: clamped,
    allowed: clamped === toIndex, minIndex, maxIndex,
  };
}

export function reorderTrack51(
  sequence: Sequence51, trackId: string, toIndex: number,
): Sequence51 {
  const plan = planTrackReorder51(sequence, trackId, toIndex);
  if (!plan.allowed) {
    fail('TRACK_ZONE', 'المسار يعاد ترتيبه داخل منطقة نوعه فقط');
  }
  // Reordering changes compositing order: a locked track may neither move
  // nor be jumped over (5.9 lock policy). A no-op reorder stays a no-op.
  if (plan.toIndex !== plan.fromIndex) {
    const lo = Math.min(plan.fromIndex, plan.toIndex);
    const hi = Math.max(plan.fromIndex, plan.toIndex);
    const locked = sequence.tracks.slice(lo, hi + 1).find((t) => t.locked);
    if (locked) {
      fail('TRACK_LOCKED',
        `المسار «${locked.name}» مقفل — افتح قفله أولاً لتغيير ترتيبه`);
    }
  }
  const tracks = [...sequence.tracks];
  const [track] = tracks.splice(plan.fromIndex, 1);
  tracks.splice(plan.toIndex, 0, track!);
  return { ...sequence, tracks };
}

/** Swap with the adjacent same-kind track; no-op (same sequence) at the edge. */
export function moveTrack51(
  sequence: Sequence51, trackId: string, direction: 'up' | 'down',
): Sequence51 {
  const { index } = requireTrack(sequence, trackId);
  const target = direction === 'up' ? index - 1 : index + 1;
  const plan = planTrackReorder51(sequence, trackId, target);
  if (!plan.allowed || plan.toIndex === index) return sequence;
  return reorderTrack51(sequence, trackId, target);
}

export interface SelectOptions51 {
  includeLocked?: boolean;
  kinds?: readonly Clip['kind'][];
}

function selectable(track: Track, clip: Clip, opts: SelectOptions51): boolean {
  if (track.locked && opts.includeLocked === false) return false;
  if (opts.kinds && !opts.kinds.includes(clip.kind)) return false;
  return true;
}

/** All clip ids in track order, then start frame. O(clips), no clones. */
export function selectAllClips51(
  sequence: Sequence, opts: SelectOptions51 = {},
): string[] {
  const ids: string[] = [];
  for (const track of sequence.tracks) {
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (const clip of sorted) if (selectable(track, clip, opts)) ids.push(clip.id);
  }
  return ids;
}

export interface TimelineRect51 {
  startFrame: number;
  endFrame: number;
  topTrackIndex: number;
  bottomTrackIndex: number;
}

/** Normalize a drag between two timeline points (any direction) into a rect. */
export function timelineRectFromPoints51(
  a: { frame: number; trackIndex: number },
  b: { frame: number; trackIndex: number },
): TimelineRect51 {
  for (const p of [a, b]) {
    if (!Number.isFinite(p.frame) || !Number.isInteger(p.trackIndex)) {
      fail('VALIDATION', 'نقطة تحديد غير صالحة');
    }
  }
  return {
    startFrame: Math.max(0, Math.floor(Math.min(a.frame, b.frame))),
    endFrame: Math.max(0, Math.ceil(Math.max(a.frame, b.frame))),
    topTrackIndex: Math.min(a.trackIndex, b.trackIndex),
    bottomTrackIndex: Math.max(a.trackIndex, b.trackIndex),
  };
}

/**
 * Rubber-band selection: clips intersecting the rect (or fully contained
 * with mode 'contain'). Track indices are clamped to the sequence.
 */
export function selectClipsInRect51(
  sequence: Sequence, rect: TimelineRect51,
  opts: SelectOptions51 & { mode?: 'intersect' | 'contain' } = {},
): string[] {
  const start = Math.max(0, Math.floor(rect.startFrame));
  const end = Math.max(start, Math.ceil(rect.endFrame));
  const top = Math.max(0, Math.min(rect.topTrackIndex, rect.bottomTrackIndex));
  const bottom = Math.min(sequence.tracks.length - 1,
    Math.max(rect.topTrackIndex, rect.bottomTrackIndex));
  const ids: string[] = [];
  for (let ti = top; ti <= bottom; ti++) {
    const track = sequence.tracks[ti]!;
    const sorted = [...track.clips].sort((a, b) => a.startFrame - b.startFrame);
    for (const clip of sorted) {
      if (!selectable(track, clip, opts)) continue;
      const clipEnd = clipEndFrame(clip);
      const hit = opts.mode === 'contain'
        ? clip.startFrame >= start && clipEnd <= end
        : clip.startFrame < end && clipEnd > start;
      if (hit) ids.push(clip.id);
    }
  }
  return ids;
}

export interface TrackRow51 { trackId: string; index: number; topPx: number; heightPx: number; }

/** Vertical geometry of track rows for hit-testing / rubber-band drags. */
export function trackRows51(sequence: Sequence, topPx = 0): TrackRow51[] {
  let y = topPx;
  return sequence.tracks.map((track, index) => {
    const row = { trackId: track.id, index, topPx: y, heightPx: track.height };
    y += track.height;
    return row;
  });
}

export interface PixelRect51 { x1: number; y1: number; x2: number; y2: number; }

/** Rubber-band selection directly from pixel drag coordinates. */
export function selectClipsInPixelRect51(
  sequence: Sequence, rect: PixelRect51,
  view: { viewStartFrame: number; pxPerFrame: number; tracksTopPx?: number },
  opts: SelectOptions51 & { mode?: 'intersect' | 'contain' } = {},
): string[] {
  if (!Number.isFinite(view.pxPerFrame) || view.pxPerFrame <= 0) {
    fail('VALIDATION', 'pxPerFrame يجب أن يكون موجباً');
  }
  const rows = trackRows51(sequence, view.tracksTopPx ?? 0);
  const yTop = Math.min(rect.y1, rect.y2), yBottom = Math.max(rect.y1, rect.y2);
  const hitRows = rows.filter((r) => r.topPx < yBottom && r.topPx + r.heightPx > yTop);
  if (hitRows.length === 0) return [];
  const frameA = view.viewStartFrame + Math.min(rect.x1, rect.x2) / view.pxPerFrame;
  const frameB = view.viewStartFrame + Math.max(rect.x1, rect.x2) / view.pxPerFrame;
  return selectClipsInRect51(sequence, {
    startFrame: frameA, endFrame: frameB,
    topTrackIndex: hitRows[0]!.index,
    bottomTrackIndex: hitRows[hitRows.length - 1]!.index,
  }, opts);
}

export interface GapCloseResult51 {
  sequence: Sequence51;
  moved: { clipId: string; fromFrame: number; toFrame: number }[];
  totalGapClosedFrames: number;
}

/**
 * Magnetic track: pack clips left in their existing order, preserving
 * durations. By default the first clip keeps its start (gaps after it
 * close); pass anchorFrame to pack from a specific frame instead. Locked
 * tracks are rejected. One pure transform = one undo step.
 */
export function closeTrackGaps51(
  sequence: Sequence51, trackId: string, opts: { anchorFrame?: number } = {},
): GapCloseResult51 {
  const { track: source, index } = requireTrack(sequence, trackId);
  if (source.locked) fail('TRACK_LOCKED', `المسار «${source.name}» مقفل`);
  const sorted = source.clips.map((c) => ({ ...c }))
    .sort((a, b) => a.startFrame - b.startFrame);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.startFrame < clipEndFrame(sorted[i - 1]!)) {
      fail('OVERLAP', `مقاطع متداخلة على المسار «${source.name}»`);
    }
  }
  let cursor = opts.anchorFrame === undefined
    ? (sorted[0]?.startFrame ?? 0)
    : intIn(opts.anchorFrame, 'anchorFrame', 0, 100_000_000);
  const moved: GapCloseResult51['moved'] = [];
  let totalGapClosedFrames = 0;
  for (const clip of sorted) {
    if (clip.startFrame !== cursor) {
      moved.push({ clipId: clip.id, fromFrame: clip.startFrame, toFrame: cursor });
      totalGapClosedFrames += clip.startFrame - cursor;
      clip.startFrame = cursor;
    }
    cursor += clipDurationFrames(clip);
  }
  return {
    sequence: replaceTrack(sequence, index, { ...source, clips: sorted }),
    moved, totalGapClosedFrames,
  };
}

/** Magnetic-pack every unlocked track (optionally only some kinds). */
export function closeAllTrackGaps51(
  sequence: Sequence51, opts: { kinds?: readonly TrackKind[] } = {},
): GapCloseResult51 {
  let current = sequence;
  const moved: GapCloseResult51['moved'] = [];
  let totalGapClosedFrames = 0;
  for (const track of sequence.tracks) {
    if (track.locked) continue;
    if (opts.kinds && !opts.kinds.includes(track.kind)) continue;
    const result = closeTrackGaps51(current, track.id);
    current = result.sequence;
    moved.push(...result.moved);
    totalGapClosedFrames += result.totalGapClosedFrames;
  }
  return { sequence: current, moved, totalGapClosedFrames };
}

// ============================================================ 4. thumbnails

export interface FilmstripSample51 {
  index: number;
  /** Offset from clip start, timeline frames. */
  timelineOffsetFrames: number;
  sourceFrame: number;
  sourceTimeSec: number;
  /** Position inside the clip box, px (for rendering). */
  xPx: number;
  widthPx: number;
  cacheKey: string;
}

export interface FilmstripPlan51 {
  count: number;
  thumbWidthPx: number;
  thumbHeightPx: number;
  samples: FilmstripSample51[];
}

export interface FilmstripInput51 {
  clip: Pick<Clip, 'id' | 'sourceIn' | 'sourceOut' | 'speed' | 'frozen'> & {
    mediaId?: string;
  };
  fps: Rational;
  clipWidthPx: number;
  /** Content hash of the asset when known (stable cache identity). */
  contentHash?: string;
  targetThumbWidthPx?: number;
  thumbHeightPx?: number;
  maxThumbs?: number;
}

/** Deterministic cache key; identity is content hash, else media/clip id. */
export function filmstripCacheKey51(input: {
  contentHash?: string; mediaId?: string; clipId?: string;
  sourceFrame: number; widthPx: number; heightPx: number;
}): string {
  const identity = input.contentHash && HASH_RE.test(input.contentHash)
    ? `h:${input.contentHash.toLowerCase()}`
    : input.mediaId && UUID_RE.test(input.mediaId)
      ? `m:${input.mediaId}`
      : input.clipId && UUID_RE.test(input.clipId)
        ? `c:${input.clipId}`
        : fail('VALIDATION', 'مفتاح مصغّرة يحتاج بصمة محتوى أو معرّف وسيط/مقطع صالحاً');
  const frame = intIn(input.sourceFrame, 'sourceFrame', 0, 100_000_000);
  const w = intIn(Math.round(input.widthPx), 'widthPx', 8, 1024);
  const h = intIn(Math.round(input.heightPx), 'heightPx', 8, 1024);
  return `thumb:v1:${identity}:f${frame}:${w}x${h}`;
}

/**
 * Plan filmstrip samples for one clip box. Count follows the on-screen
 * width (one thumb per ~targetThumbWidthPx, capped), samples sit at cell
 * centers, and source frames account for speed/freeze. Pure planning —
 * the caller fetches/renders samples lazily via planThumbnailJobs51.
 */
export function planFilmstrip51(input: FilmstripInput51): FilmstripPlan51 {
  const { clip } = input;
  if (!Number.isFinite(input.clipWidthPx) || input.clipWidthPx <= 0) {
    fail('VALIDATION', 'عرض المقطع بالبكسل يجب أن يكون موجباً');
  }
  const fps = fpsValue(input.fps);
  if (!Number.isFinite(fps) || fps <= 0) fail('VALIDATION', 'fps غير صالح');
  const target = numIn(input.targetThumbWidthPx ?? 96, 'targetThumbWidthPx', 24, 512);
  const height = intIn(Math.round(input.thumbHeightPx ?? 54), 'thumbHeightPx', 8, 512);
  const maxThumbs = intIn(input.maxThumbs ?? 64, 'maxThumbs', 1, 512);
  const duration = clipDurationFrames(clip as Clip);
  const count = Math.max(1, Math.min(
    maxThumbs, duration, Math.floor(input.clipWidthPx / target) || 1,
  ));
  const thumbWidthPx = input.clipWidthPx / count;
  const samples: FilmstripSample51[] = [];
  for (let i = 0; i < count; i++) {
    const offset = ((i + 0.5) / count) * duration;
    const rawSource = clip.frozen
      ? clip.sourceIn
      : clip.sourceIn + offset * clip.speed;
    const sourceFrame = Math.max(clip.sourceIn,
      Math.min(clip.sourceOut - 1, Math.round(rawSource)));
    samples.push({
      index: i,
      timelineOffsetFrames: Math.min(duration - 1, Math.round(offset)),
      sourceFrame,
      sourceTimeSec: sourceFrame / fps,
      xPx: i * thumbWidthPx,
      widthPx: thumbWidthPx,
      cacheKey: filmstripCacheKey51({
        contentHash: input.contentHash,
        mediaId: clip.mediaId, clipId: clip.id,
        sourceFrame, widthPx: Math.round(thumbWidthPx), heightPx: height,
      }),
    });
  }
  return { count, thumbWidthPx, thumbHeightPx: height, samples };
}

export interface ThumbnailRequest51 {
  cacheKey: string;
  clipId: string;
  mediaId?: string;
  sourceFrame: number;
  sourceTimeSec: number;
  /** Absolute timeline x, px (viewport coordinates). */
  xPx: number;
  widthPx: number;
  heightPx: number;
}

/**
 * Plan thumbnail requests ONLY for media clips intersecting the viewport
 * (plus overscan), so a huge timeline never queues off-screen work.
 * `hashByMediaId` supplies stable cache identity when available.
 */
export function planVisibleThumbnails51(
  sequence: Sequence,
  view: {
    viewStartFrame: number; viewEndFrame: number; pxPerFrame: number;
    overscanPx?: number; thumbHeightPx?: number; targetThumbWidthPx?: number;
    maxJobs?: number;
  },
  hashByMediaId: ReadonlyMap<string, string> = new Map(),
): ThumbnailRequest51[] {
  if (!Number.isFinite(view.pxPerFrame) || view.pxPerFrame <= 0) {
    fail('VALIDATION', 'pxPerFrame يجب أن يكون موجباً');
  }
  const overscanFrames = (view.overscanPx ?? 240) / view.pxPerFrame;
  const from = view.viewStartFrame - overscanFrames;
  const to = view.viewEndFrame + overscanFrames;
  const maxJobs = intIn(view.maxJobs ?? TOOLS51_LIMITS.thumbnailMaxJobs,
    'maxJobs', 1, 4096);
  const requests: ThumbnailRequest51[] = [];
  for (const track of sequence.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'media' || !clip.mediaId) continue;
      const end = clipEndFrame(clip);
      if (end <= from || clip.startFrame >= to) continue;
      const clipWidthPx = (end - clip.startFrame) * view.pxPerFrame;
      const plan = planFilmstrip51({
        clip, fps: sequence.fps, clipWidthPx,
        contentHash: hashByMediaId.get(clip.mediaId),
        targetThumbWidthPx: view.targetThumbWidthPx,
        thumbHeightPx: view.thumbHeightPx ?? Math.max(24, track.height - 12),
      });
      const clipXPx = (clip.startFrame - view.viewStartFrame) * view.pxPerFrame;
      const viewWidthPx = (view.viewEndFrame - view.viewStartFrame) * view.pxPerFrame;
      for (const sample of plan.samples) {
        const xPx = clipXPx + sample.xPx;
        if (xPx + sample.widthPx < -(view.overscanPx ?? 240)
          || xPx > viewWidthPx + (view.overscanPx ?? 240)) continue;
        requests.push({
          cacheKey: sample.cacheKey, clipId: clip.id, mediaId: clip.mediaId,
          sourceFrame: sample.sourceFrame, sourceTimeSec: sample.sourceTimeSec,
          xPx, widthPx: sample.widthPx, heightPx: plan.thumbHeightPx,
        });
        if (requests.length >= maxJobs) return requests;
      }
    }
  }
  return requests;
}

export interface ThumbnailJobPlan51 {
  /** Batches to run sequentially; inside a batch, run with bounded concurrency. */
  batches: ThumbnailRequest51[][];
  skippedCached: number;
  totalQueued: number;
}

/**
 * Lazy-loading plan: drop cached keys, order by distance from the viewport
 * center (visible first), dedupe identical cache keys, and split into
 * small batches so the UI can yield between them and cancel stale work
 * when the user scrolls (re-plan with the new viewport).
 */
export function planThumbnailJobs51(
  requests: readonly ThumbnailRequest51[],
  opts: {
    cachedKeys?: ReadonlySet<string>;
    viewportCenterXPx?: number;
    batchSize?: number;
    maxJobs?: number;
  } = {},
): ThumbnailJobPlan51 {
  const batchSize = intIn(opts.batchSize ?? TOOLS51_LIMITS.thumbnailBatchSize,
    'batchSize', 1, 128);
  const maxJobs = intIn(opts.maxJobs ?? TOOLS51_LIMITS.thumbnailMaxJobs,
    'maxJobs', 1, 4096);
  const center = opts.viewportCenterXPx ?? 0;
  const seen = new Set<string>();
  let skippedCached = 0;
  const queued: ThumbnailRequest51[] = [];
  for (const req of requests) {
    if (seen.has(req.cacheKey)) continue;
    seen.add(req.cacheKey);
    if (opts.cachedKeys?.has(req.cacheKey)) { skippedCached += 1; continue; }
    queued.push(req);
  }
  queued.sort((a, b) => Math.abs(a.xPx + a.widthPx / 2 - center)
    - Math.abs(b.xPx + b.widthPx / 2 - center));
  const limited = queued.slice(0, maxJobs);
  const batches: ThumbnailRequest51[][] = [];
  for (let i = 0; i < limited.length; i += batchSize) {
    batches.push(limited.slice(i, i + batchSize));
  }
  return { batches, skippedCached, totalQueued: limited.length };
}

// ================================================================ 5. output

export type OutputFormat51 = 'gif' | 'wav' | 'mp3' | 'mov' | 'jpg' | 'webp';
export const OUTPUT_FORMATS51: readonly OutputFormat51[] =
  ['gif', 'wav', 'mp3', 'mov', 'jpg', 'webp'];

export type GifDither51 = 'none' | 'bayer' | 'floyd_steinberg' | 'sierra2_4a';

export type OutputSpec51 =
  | {
      format: 'gif'; width: number; height: number; fps: Rational;
      frameCount: number; loop: number; maxColors: number; dither: GifDither51;
    }
  | {
      format: 'wav'; sampleRate: number; channels: 1 | 2;
      durationSec?: number;
    }
  | {
      format: 'mp3'; bitrateKbps: number; sampleRate: number;
      channels: 1 | 2; durationSec?: number;
    }
  | {
      format: 'mov'; width: number; height: number; fps: Rational;
      frameCount: number; crf: number; includeAudio: boolean;
      audioBitrateKbps: number;
    }
  | {
      format: 'jpg' | 'webp'; width: number; height: number;
      quality: number; // 1..100
    };

const OUTPUT_META: Record<OutputFormat51, { ext: string; mime: string }> = {
  gif: { ext: '.gif', mime: 'image/gif' },
  wav: { ext: '.wav', mime: 'audio/wav' },
  mp3: { ext: '.mp3', mime: 'audio/mpeg' },
  mov: { ext: '.mov', mime: 'video/quicktime' },
  jpg: { ext: '.jpg', mime: 'image/jpeg' },
  webp: { ext: '.webp', mime: 'image/webp' },
};

export function outputExtension51(format: OutputFormat51): string {
  return OUTPUT_META[oneOf(format, 'format', OUTPUT_FORMATS51)].ext;
}
export function outputMime51(format: OutputFormat51): string {
  return OUTPUT_META[oneOf(format, 'format', OUTPUT_FORMATS51)].mime;
}
export function outputFormatForName51(fileName: string): OutputFormat51 | null {
  if (typeof fileName !== 'string') return null;
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  if (!match) return null;
  const ext = match[1]!.toLowerCase();
  if (ext === 'jpeg') return 'jpg';
  return (OUTPUT_FORMATS51 as readonly string[]).includes(ext)
    ? ext as OutputFormat51 : null;
}
/** Replace/append the correct extension, preserving the base name. */
export function ensureOutputExtension51(fileName: string, format: OutputFormat51): string {
  const name = str(fileName, 'fileName', 512).trim();
  const base = name.replace(/\.[a-z0-9]+$/i, '') || 'output';
  return `${base}${outputExtension51(format)}`;
}

function validateFps(v: unknown, path: string, maxFps: number): Rational {
  const o = obj(v, path, ['num', 'den']);
  const num = intIn(o.num, `${path}.num`, 1, 1_000_000);
  const den = intIn(o.den, `${path}.den`, 1, 1_000_000);
  const value = num / den;
  if (value < 1 || value > maxFps) fail('VALIDATION', `${path}: معدل الإطارات بين 1 و${maxFps}`);
  return { num, den };
}
function validateDims(
  o: Record<string, unknown>, path: string, even: boolean,
): { width: number; height: number } {
  const width = intIn(o.width, `${path}.width`, 16, 7680);
  const height = intIn(o.height, `${path}.height`, 16, 7680);
  if (even && (width % 2 !== 0 || height % 2 !== 0)) {
    fail('VALIDATION', `${path}: الأبعاد يجب أن تكون زوجية لهذه الصيغة`);
  }
  if (width * height > TOOLS51_LIMITS.outputMaxPixels) {
    fail('VALIDATION', `${path}: الأبعاد تتجاوز حد 3840×2160 بكسل`);
  }
  return { width, height };
}

/** Strict validation of an output spec; returns a normalized copy. */
export function validateOutputSpec51(input: unknown): OutputSpec51 {
  scanSafe(input, 8, 'output');
  if (!isObj(input)) fail('VALIDATION', 'output: يجب أن يكون كائناً');
  const format = oneOf((input as Record<string, unknown>).format, 'output.format',
    OUTPUT_FORMATS51);
  switch (format) {
    case 'gif': {
      const o = obj(input, 'output', ['format', 'width', 'height', 'fps', 'frameCount', 'loop', 'maxColors', 'dither']);
      const fps = validateFps(o.fps, 'output.fps', 50);
      const frameCount = intIn(o.frameCount, 'output.frameCount', 1, 100_000);
      if (frameCount / fpsValue(fps) > TOOLS51_LIMITS.gifMaxDurationSec) {
        fail('VALIDATION', `مدة GIF تتجاوز ${TOOLS51_LIMITS.gifMaxDurationSec} ثانية`);
      }
      return {
        format, ...validateDims(o, 'output', false), fps, frameCount,
        loop: intIn(o.loop, 'output.loop', 0, 1000),
        maxColors: intIn(o.maxColors, 'output.maxColors', 2, 256),
        dither: oneOf(o.dither, 'output.dither',
          ['none', 'bayer', 'floyd_steinberg', 'sierra2_4a'] as const),
      };
    }
    case 'wav': {
      const o = obj(input, 'output', ['format', 'sampleRate', 'channels', 'durationSec']);
      const spec: OutputSpec51 = {
        format,
        sampleRate: intIn(o.sampleRate, 'output.sampleRate', 8000, 192000),
        channels: intIn(o.channels, 'output.channels', 1, 2) as 1 | 2,
      };
      if (o.durationSec !== undefined) {
        (spec as { durationSec?: number }).durationSec = numIn(
          o.durationSec, 'output.durationSec', 0.01, TOOLS51_LIMITS.outputMaxDurationSec);
      }
      return spec;
    }
    case 'mp3': {
      const o = obj(input, 'output', ['format', 'bitrateKbps', 'sampleRate', 'channels', 'durationSec']);
      const spec: OutputSpec51 = {
        format,
        bitrateKbps: intIn(o.bitrateKbps, 'output.bitrateKbps', 32, 320),
        sampleRate: intIn(o.sampleRate, 'output.sampleRate', 8000, 48000),
        channels: intIn(o.channels, 'output.channels', 1, 2) as 1 | 2,
      };
      if (o.durationSec !== undefined) {
        (spec as { durationSec?: number }).durationSec = numIn(
          o.durationSec, 'output.durationSec', 0.01, TOOLS51_LIMITS.outputMaxDurationSec);
      }
      return spec;
    }
    case 'mov': {
      const o = obj(input, 'output', ['format', 'width', 'height', 'fps', 'frameCount', 'crf', 'includeAudio', 'audioBitrateKbps']);
      const fps = validateFps(o.fps, 'output.fps', 120);
      const frameCount = intIn(o.frameCount, 'output.frameCount', 1, 864_000);
      if (frameCount / fpsValue(fps) > TOOLS51_LIMITS.outputMaxDurationSec) {
        fail('VALIDATION', 'مدة التصدير تتجاوز ساعتين');
      }
      return {
        format, ...validateDims(o, 'output', true), fps, frameCount,
        crf: numIn(o.crf, 'output.crf', 0, 51),
        includeAudio: bool(o.includeAudio, 'output.includeAudio'),
        audioBitrateKbps: intIn(o.audioBitrateKbps, 'output.audioBitrateKbps', 32, 512),
      };
    }
    case 'jpg':
    case 'webp': {
      const o = obj(input, 'output', ['format', 'width', 'height', 'quality']);
      return {
        format, ...validateDims(o, 'output', false),
        quality: intIn(o.quality, 'output.quality', 1, 100),
      };
    }
  }
}

export interface OutputSource51 {
  width: number; height: number; fps: Rational;
  durationSec: number; hasAudio: boolean;
}

const evenDown = (n: number): number => Math.max(16, Math.floor(n / 2) * 2);

/**
 * Smart defaults per format from the sequence: GIF is capped to 960px /
 * 15fps (shareable size), MOV keeps sequence geometry at crf 18, audio is
 * 48kHz stereo (MP3 192kbps), snapshots are full-size JPG q90 / WebP q85.
 */
export function defaultOutputSpec51(
  format: OutputFormat51, source: OutputSource51,
): OutputSpec51 {
  const srcFps = fpsValue(source.fps);
  if (!Number.isFinite(srcFps) || srcFps <= 0) fail('VALIDATION', 'fps المصدر غير صالح');
  const durationSec = numIn(source.durationSec, 'source.durationSec', 0,
    TOOLS51_LIMITS.outputMaxDurationSec);
  const frameCount = Math.max(1, Math.round(durationSec * srcFps));
  switch (format) {
    case 'gif': {
      const scale = Math.min(1, 960 / Math.max(1, source.width));
      const gifFps = Math.min(15, srcFps);
      return validateOutputSpec51({
        format,
        width: evenDown(source.width * scale),
        height: evenDown(source.height * scale),
        fps: { num: Math.round(gifFps * 1000), den: 1000 },
        frameCount: Math.max(1, Math.round(
          Math.min(durationSec, TOOLS51_LIMITS.gifMaxDurationSec) * gifFps)),
        loop: 0, maxColors: 256, dither: 'sierra2_4a',
      });
    }
    case 'wav':
      return validateOutputSpec51({
        format, sampleRate: 48000, channels: 2,
        ...(durationSec > 0 ? { durationSec } : {}),
      });
    case 'mp3':
      return validateOutputSpec51({
        format, bitrateKbps: 192, sampleRate: 48000, channels: 2,
        ...(durationSec > 0 ? { durationSec } : {}),
      });
    case 'mov':
      return validateOutputSpec51({
        format, width: evenDown(source.width), height: evenDown(source.height),
        fps: source.fps, frameCount, crf: 18,
        includeAudio: source.hasAudio, audioBitrateKbps: 192,
      });
    case 'jpg':
      return validateOutputSpec51({
        format, width: Math.max(16, Math.round(source.width)),
        height: Math.max(16, Math.round(source.height)), quality: 90,
      });
    case 'webp':
      return validateOutputSpec51({
        format, width: Math.max(16, Math.round(source.width)),
        height: Math.max(16, Math.round(source.height)), quality: 85,
      });
  }
}

export interface OutputFfmpegOptions51 {
  outputPath: string;
  /**
   * Single input file. For gif/mov/jpg/webp, omit to stream raw RGBA
   * frames on stdin (pipe:0) exactly like the existing MP4/WebM export.
   * For wav/mp3 it is the rendered mix file (or use audio graph inputs).
   */
  inputPath?: string;
  /** Seek into inputPath (snapshot from a file). */
  seekSec?: number;
  /**
   * Audio inputs + a filter graph ending in [aout], e.g. from
   * mediaJobs.buildAudioGraph (firstInput = 1 for mov with video input 0,
   * 0 for audio-only). The graph is coordinator-generated, never user text.
   */
  audioInputPaths?: readonly string[];
  audioFilterGraph?: string;
}

function reqArgvPath(v: unknown, what: string): string {
  const s = str(v, what, 8192);
  if (s.startsWith('-')) fail('VALIDATION', `${what}: مسار يبدأ بشرطة ممنوع`);
  return s;
}
function fmtNum(n: number): string { return String(Number(n.toFixed(6))); }

/**
 * Build a safe ffmpeg argv (spawn without shell; every path is one argv
 * element). GIF uses a two-pass palette in one graph (palettegen +
 * paletteuse); WAV is pcm_s16le; MP3 is libmp3lame CBR; MOV is
 * H.264/AAC with faststart; JPG/WebP are single-frame encodes.
 */
export function buildOutputFfmpegArgs51(
  specInput: OutputSpec51, opts: OutputFfmpegOptions51,
): string[] {
  const spec = validateOutputSpec51(specInput);
  const outputPath = reqArgvPath(opts.outputPath, 'outputPath');
  const inputPath = opts.inputPath === undefined
    ? undefined : reqArgvPath(opts.inputPath, 'inputPath');
  const audioInputs = (opts.audioInputPaths ?? []).map(
    (p, i) => reqArgvPath(p, `audioInputPaths[${i}]`));
  if (audioInputs.length > 200) fail('VALIDATION', 'مداخل صوت أكثر من 200');
  const graph = opts.audioFilterGraph;
  if (graph !== undefined) {
    if (typeof graph !== 'string' || graph.length === 0 || graph.length > 1_000_000
      || graph.includes('\0') || !graph.includes('[aout]')) {
      fail('VALIDATION', 'رسم الصوت يجب أن ينتهي بـ[aout] وبلا NUL');
    }
  }
  if (graph !== undefined && audioInputs.length === 0) {
    fail('VALIDATION', 'رسم الصوت يحتاج مداخل صوت');
  }
  const seek = opts.seekSec === undefined
    ? undefined : numIn(opts.seekSec, 'seekSec', 0, TOOLS51_LIMITS.outputMaxDurationSec);

  const args: string[] = ['-hide_banner', '-nostats', '-progress', 'pipe:1', '-y'];
  const rawVideoInput = (width: number, height: number, fps: Rational): void => {
    args.push('-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`,
      '-r', `${fps.num}/${fps.den}`, '-i', 'pipe:0');
  };

  switch (spec.format) {
    case 'gif': {
      if (inputPath) args.push('-i', inputPath);
      else rawVideoInput(spec.width, spec.height, spec.fps);
      const fps = fmtNum(fpsValue(spec.fps));
      args.push(
        '-filter_complex',
        `[0:v]fps=${fps},scale=${spec.width}:${spec.height}:flags=lanczos,split[a][b];`
        + `[a]palettegen=max_colors=${spec.maxColors}:stats_mode=diff[p];`
        + `[b][p]paletteuse=dither=${spec.dither}`,
        '-frames:v', String(spec.frameCount),
        '-loop', String(spec.loop), '-an', outputPath,
      );
      return args;
    }
    case 'mov': {
      if (inputPath) args.push('-i', inputPath);
      else rawVideoInput(spec.width, spec.height, spec.fps);
      if (spec.includeAudio) {
        if (graph !== undefined) {
          for (const p of audioInputs) args.push('-i', p);
          args.push('-filter_complex', graph);
        } else {
          // Silence bed; the coordinator passes the real mix graph for audio.
          args.push('-f', 'lavfi', '-i',
            'anullsrc=channel_layout=stereo:sample_rate=48000');
        }
      }
      args.push('-map', '0:v:0');
      if (spec.includeAudio) args.push('-map', graph !== undefined ? '[aout]' : '1:a:0');
      else args.push('-an');
      args.push('-frames:v', String(spec.frameCount),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'veryfast',
        '-crf', fmtNum(spec.crf));
      if (spec.includeAudio) {
        args.push('-c:a', 'aac', '-b:a', `${spec.audioBitrateKbps}k`,
          '-ar', '48000', '-ac', '2');
      }
      args.push('-movflags', '+faststart', outputPath);
      return args;
    }
    case 'wav':
    case 'mp3': {
      if (graph !== undefined) {
        for (const p of audioInputs) args.push('-i', p);
        args.push('-filter_complex', graph, '-map', '[aout]');
      } else if (inputPath) {
        args.push('-i', inputPath, '-map', '0:a:0');
      } else {
        fail('VALIDATION', 'إخراج الصوت يحتاج ملف مزيج أو رسم صوت بمداخله');
      }
      args.push('-vn');
      if (spec.durationSec !== undefined) args.push('-t', fmtNum(spec.durationSec));
      if (spec.format === 'wav') {
        args.push('-c:a', 'pcm_s16le', '-ar', String(spec.sampleRate),
          '-ac', String(spec.channels));
      } else {
        args.push('-c:a', 'libmp3lame', '-b:a', `${spec.bitrateKbps}k`,
          '-ar', String(spec.sampleRate), '-ac', String(spec.channels));
      }
      args.push(outputPath);
      return args;
    }
    case 'jpg':
    case 'webp': {
      if (inputPath) {
        if (seek !== undefined) args.push('-ss', fmtNum(seek));
        args.push('-i', inputPath);
      } else {
        rawVideoInput(spec.width, spec.height, { num: 1, den: 1 });
      }
      args.push('-frames:v', '1',
        '-vf', `scale=${spec.width}:${spec.height}:flags=lanczos`);
      if (spec.format === 'jpg') {
        // ffmpeg mjpeg qscale: 2 (best) .. 31 (worst).
        const q = Math.round(31 - (spec.quality / 100) * 29);
        args.push('-c:v', 'mjpeg', '-q:v', String(Math.min(31, Math.max(2, q))));
      } else {
        args.push('-c:v', 'libwebp', '-lossless', '0',
          '-quality', String(spec.quality));
      }
      args.push(outputPath);
      return args;
    }
  }
}

// ============================================ 6. user templates / user fonts

/**
 * A user template stored INSIDE the project document (coordinator adds
 * `Project.userTemplates?: UserTemplateRecord51[]`), replacing the 5.0
 * localStorage-only storage so templates travel with the project file.
 */
export interface UserTemplateRecord51 extends TemplateData {
  source: 'user';
  createdAt: string;
  updatedAt: string;
}

const TEMPLATE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function isoDate(v: unknown, path: string): string {
  const s = str(v, path, 64);
  if (Number.isNaN(Date.parse(s))) fail('VALIDATION', `${path}: تاريخ غير صالح`);
  return s;
}

export function validateUserTemplateRecord51(input: unknown): UserTemplateRecord51 {
  scanSafe(input, 16, 'userTemplate');
  const o = obj(input, 'userTemplate', [
    'format', 'version', 'id', 'name', 'category', 'description',
    'durationFrames', 'elements', 'source', 'createdAt', 'updatedAt',
  ]);
  if (o.source !== 'user') fail('VALIDATION', 'userTemplate.source يجب أن يكون user');
  const createdAt = isoDate(o.createdAt, 'userTemplate.createdAt');
  const updatedAt = isoDate(o.updatedAt, 'userTemplate.updatedAt');
  if (Date.parse(updatedAt) < Date.parse(createdAt)) {
    fail('VALIDATION', 'userTemplate.updatedAt قبل createdAt');
  }
  const { source: _s, createdAt: _c, updatedAt: _u, ...templatePart } = o;
  let template: TemplateData;
  try {
    template = validateTemplateData(templatePart);
  } catch (err) {
    fail('VALIDATION', err instanceof Error ? err.message : String(err));
  }
  if (!TEMPLATE_ID_RE.test(template!.id)) {
    fail('VALIDATION', 'معرّف القالب يحتوي أحرفاً غير آمنة');
  }
  const name = template!.name.trim();
  if (name.length === 0) fail('VALIDATION', 'اسم القالب فارغ');
  return { ...template!, name, source: 'user', createdAt, updatedAt };
}

/** Validate a whole in-project template list (count/size/uniqueness caps). */
export function validateUserTemplates51(input: unknown): UserTemplateRecord51[] {
  if (!Array.isArray(input)) fail('VALIDATION', 'قوالب المستخدم يجب أن تكون مصفوفة');
  if (input.length > TOOLS51_LIMITS.userTemplatesMax) {
    fail('TOO_LARGE', `قوالب المستخدم محدودة بـ${TOOLS51_LIMITS.userTemplatesMax}`);
  }
  if (jsonByteLength(input) > TOOLS51_LIMITS.userTemplatesMaxBytes) {
    fail('TOO_LARGE', 'حجم قوالب المستخدم يتجاوز الحد المسموح داخل المشروع');
  }
  const records = input.map((r) => validateUserTemplateRecord51(r));
  const names = new Set<string>(), ids = new Set<string>();
  for (const record of records) {
    const key = record.name.toLocaleLowerCase();
    if (names.has(key)) fail('VALIDATION', `اسم قالب مكرر: «${record.name}»`);
    if (ids.has(record.id)) fail('VALIDATION', `معرّف قالب مكرر: ${record.id}`);
    names.add(key); ids.add(record.id);
  }
  return records;
}

/** Wrap template data (e.g. from templateFromClips) as a project record. */
export function userTemplateRecord51(
  template: TemplateData, nowIso: string = new Date().toISOString(),
): UserTemplateRecord51 {
  return validateUserTemplateRecord51({
    ...clone(template), source: 'user', createdAt: nowIso, updatedAt: nowIso,
  });
}

export interface TemplateMergeResult51 {
  templates: UserTemplateRecord51[];
  added: string[];
  replaced: string[];
  skipped: string[];
  renamed: { from: string; to: string }[];
}

/**
 * Merge incoming templates into the project list by (case-insensitive)
 * name. Default mode replaces same-named records in place — keeping the
 * existing id/createdAt so references stay stable — which is the least
 * surprising behavior for "save template with an existing name" and for
 * importing a template pack. Pure: inputs are validated and not mutated.
 */
export function mergeUserTemplates51(
  existingInput: readonly UserTemplateRecord51[],
  incomingInput: readonly UserTemplateRecord51[],
  mode: 'replace-by-name' | 'keep-existing' | 'rename-incoming' = 'replace-by-name',
): TemplateMergeResult51 {
  const templates = validateUserTemplates51(clone(existingInput));
  const incoming = validateUserTemplates51(clone(incomingInput));
  const result: TemplateMergeResult51 = {
    templates, added: [], replaced: [], skipped: [], renamed: [],
  };
  const byName = new Map(templates.map((t) => [t.name.toLocaleLowerCase(), t]));
  const usedIds = new Set(templates.map((t) => t.id));
  for (const record of incoming) {
    const key = record.name.toLocaleLowerCase();
    const clash = byName.get(key);
    if (clash && mode === 'keep-existing') {
      result.skipped.push(record.name);
      continue;
    }
    if (clash && mode === 'replace-by-name') {
      const index = templates.indexOf(clash);
      templates[index] = {
        ...record, id: clash.id, name: clash.name, createdAt: clash.createdAt,
      };
      byName.set(key, templates[index]!);
      result.replaced.push(clash.name);
      continue;
    }
    let toAdd = record;
    if (clash && mode === 'rename-incoming') {
      let n = 2;
      let candidate = `${record.name} (${n})`;
      while (byName.has(candidate.toLocaleLowerCase())) {
        n += 1;
        candidate = `${record.name} (${n})`;
      }
      toAdd = { ...record, name: candidate.slice(0, 256) };
      result.renamed.push({ from: record.name, to: toAdd.name });
    }
    if (usedIds.has(toAdd.id)) {
      // Same id under a different name: keep both, mint a suffixed id.
      let n = 2;
      let candidate = `${toAdd.id}-${n}`;
      while (usedIds.has(candidate)) { n += 1; candidate = `${toAdd.id}-${n}`; }
      toAdd = { ...toAdd, id: candidate.slice(0, 128) };
    }
    templates.push(toAdd);
    byName.set(toAdd.name.toLocaleLowerCase(), toAdd);
    usedIds.add(toAdd.id);
    result.added.push(toAdd.name);
  }
  result.templates = validateUserTemplates51(templates);
  return result;
}

/** Insert or replace-by-name a single record (save-template action). */
export function upsertUserTemplate51(
  existing: readonly UserTemplateRecord51[], record: UserTemplateRecord51,
): TemplateMergeResult51 {
  return mergeUserTemplates51(existing, [record], 'replace-by-name');
}

export function removeUserTemplate51(
  existing: readonly UserTemplateRecord51[], templateId: string,
): UserTemplateRecord51[] {
  const templates = validateUserTemplates51(clone(existing));
  const next = templates.filter((t) => t.id !== templateId);
  if (next.length === templates.length) fail('NOT_FOUND', `القالب غير موجود: ${templateId}`);
  return next;
}

// ---------------------------------------------------------------- user font

export type UserFontFormat51 = 'woff2' | 'woff' | 'ttf' | 'otf';

export interface UserFontInfo51 {
  format: UserFontFormat51;
  mime: string;
  sizeBytes: number;
  familyName: string;
  /** 'name-table' when read from the font itself, else filename-derived. */
  familyNameSource: 'name-table' | 'filename';
  /** Base file name only (no directories). */
  fileName: string;
}

export interface UserFontRecord51 {
  id: string;
  familyName: string;
  fileName: string;
  format: UserFontFormat51;
  mime: string;
  sizeBytes: number;
  /** SHA-256 hex of the font bytes, when main computed it. */
  contentHash?: string;
  addedAt: string;
}

const FONT_MIME: Record<UserFontFormat51, string> = {
  woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf',
};

function sanitizeFamilyName(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[/\\<>:"|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 128);
}

const FONT_STYLE_TOKENS = new Set([
  'regular', 'bold', 'italic', 'oblique', 'semibold', 'demibold', 'medium',
  'light', 'extralight', 'ultralight', 'thin', 'black', 'heavy', 'extrabold',
  'condensed', 'expanded', 'variable', 'vf', 'ttf', 'otf', 'woff',
  'woff2', 'book', 'roman', 'normal',
  // Camel-case halves of compound weights (SemiBold -> Semi + Bold).
  'semi', 'extra', 'ultra', 'demi',
]);

/**
 * Derive a safe family name from a file name: strip directories/extension,
 * split separators and camelCase, drop weight/style suffix tokens.
 * e.g. "Cairo-SemiBold.ttf" -> "Cairo", "MyArabicFont-Bold.woff2" ->
 * "My Arabic Font". Used when the name table cannot be read (see below).
 */
export function fontFamilyFromFileName51(fileName: string): string {
  const base = String(fileName).split(/[\\/]/).pop() ?? '';
  const stem = base.replace(/\.(woff2|woff|ttf|otf|ttc)$/i, '');
  const spaced = stem
    .replace(/[_+.-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2');
  const tokens = spaced.split(/\s+/).filter(Boolean);
  while (tokens.length > 1
    && FONT_STYLE_TOKENS.has(tokens[tokens.length - 1]!.toLowerCase())) {
    tokens.pop();
  }
  const family = sanitizeFamilyName(tokens.join(' '));
  return family.length > 0 ? family : 'خط مستخدم';
}

function u16be(b: Uint8Array, off: number): number {
  return ((b[off] ?? 0) << 8) | (b[off + 1] ?? 0);
}
function u32be(b: Uint8Array, off: number): number {
  return (((b[off] ?? 0) << 24) | ((b[off + 1] ?? 0) << 16)
    | ((b[off + 2] ?? 0) << 8) | (b[off + 3] ?? 0)) >>> 0;
}
function tagAt(b: Uint8Array, off: number): string {
  return String.fromCharCode(b[off] ?? 0, b[off + 1] ?? 0, b[off + 2] ?? 0, b[off + 3] ?? 0);
}

/**
 * Read the family name from an uncompressed sfnt 'name' table (TTF/OTF).
 * Prefers nameID 16 (preferred family) over 1, Windows/Unicode records
 * (UTF-16BE) over Macintosh (Latin-1 approximation). Returns null when the
 * table is absent or malformed — the caller falls back to the file name.
 * WOFF/WOFF2 name tables are compressed (zlib/brotli); this pure module
 * deliberately does not decompress, so those formats use the documented
 * filename fallback until main-process font parsing lands.
 */
function familyFromNameTable(
  bytes: Uint8Array, tableOffset: number, tableLength: number,
): string | null {
  if (tableOffset + 6 > bytes.length || tableLength < 6) return null;
  const count = u16be(bytes, tableOffset + 2);
  const stringOffset = u16be(bytes, tableOffset + 4);
  if (count === 0 || count > 512) return null;
  if (tableOffset + 6 + count * 12 > bytes.length) return null;
  let best: { score: number; value: string } | null = null;
  for (let i = 0; i < count; i++) {
    const rec = tableOffset + 6 + i * 12;
    const platform = u16be(bytes, rec);
    const nameId = u16be(bytes, rec + 6);
    if (nameId !== 16 && nameId !== 1) continue;
    const length = u16be(bytes, rec + 8);
    const offset = u16be(bytes, rec + 10);
    const start = tableOffset + stringOffset + offset;
    if (length === 0 || length > 1024 || start + length > bytes.length
      || start + length > tableOffset + tableLength) continue;
    let value = '';
    if (platform === 3 || platform === 0) {
      for (let j = 0; j + 1 < length; j += 2) {
        value += String.fromCharCode(u16be(bytes, start + j));
      }
    } else if (platform === 1) {
      for (let j = 0; j < length; j++) value += String.fromCharCode(bytes[start + j] ?? 0);
    } else continue;
    value = sanitizeFamilyName(value);
    if (!value) continue;
    const score = (nameId === 16 ? 4 : 0) + (platform === 3 ? 2 : platform === 0 ? 1 : 0);
    if (!best || score > best.score) best = { score, value };
  }
  return best?.value ?? null;
}

/**
 * Inspect user font bytes by magic number + structural bounds. Rejects
 * collections (.ttc), truncated headers/directories and oversized files.
 * The file name extension is never trusted for the format decision.
 */
export function inspectUserFont51(
  bytes: Uint8Array, fileName: string,
  opts: { maxBytes?: number } = {},
): UserFontInfo51 {
  if (!(bytes instanceof Uint8Array)) fail('VALIDATION', 'بيانات الخط يجب أن تكون بايتات');
  const maxBytes = intIn(opts.maxBytes ?? TOOLS51_LIMITS.userFontMaxBytes,
    'maxBytes', 1024, 64 * 1024 * 1024);
  if (bytes.length > maxBytes) {
    fail('TOO_LARGE', `ملف الخط أكبر من ${Math.round(maxBytes / 1024 / 1024)}MB`);
  }
  if (bytes.length < 12) fail('VALIDATION', 'ملف الخط قصير أكثر من اللازم');
  const baseName = sanitizeFamilyName(
    (String(fileName).split(/[\\/]/).pop() ?? 'font').slice(0, 256)) || 'font';
  const magic = tagAt(bytes, 0);
  let format: UserFontFormat51;
  let family: string | null = null;

  if (magic === 'ttcf') {
    fail('UNSUPPORTED_FONT', 'مجموعات الخطوط (.ttc) غير مدعومة — اختر ملف خط مفرداً');
  } else if (magic === 'wOF2' || magic === 'wOFF') {
    format = magic === 'wOF2' ? 'woff2' : 'woff';
    if (bytes.length < 44) fail('VALIDATION', 'ترويسة WOFF مقتطعة');
    const declaredLength = u32be(bytes, 8);
    const numTables = u16be(bytes, 12);
    if (declaredLength !== bytes.length) {
      fail('VALIDATION', 'طول ملف WOFF المعلن لا يطابق حجمه الفعلي');
    }
    if (numTables === 0 || numTables > 256) fail('VALIDATION', 'عدد جداول الخط غير صالح');
    const entrySize = format === 'woff' ? 20 : 0; // WOFF2 directory is variable
    if (format === 'woff' && 44 + numTables * entrySize > bytes.length) {
      fail('VALIDATION', 'دليل جداول WOFF مقتطع');
    }
    // Name table is compressed in WOFF/WOFF2: filename fallback (documented).
  } else if (magic === 'OTTO' || magic === '\x00\x01\x00\x00'
    || magic === 'true' || magic === 'typ1') {
    format = magic === 'OTTO' ? 'otf' : 'ttf';
    const numTables = u16be(bytes, 4);
    if (numTables === 0 || numTables > 256) fail('VALIDATION', 'عدد جداول الخط غير صالح');
    if (12 + numTables * 16 > bytes.length) fail('VALIDATION', 'دليل جداول الخط مقتطع');
    for (let i = 0; i < numTables; i++) {
      const rec = 12 + i * 16;
      const offset = u32be(bytes, rec + 8);
      const length = u32be(bytes, rec + 12);
      if (offset > bytes.length || length > bytes.length - offset) {
        fail('VALIDATION', `جدول خط خارج حدود الملف: ${tagAt(bytes, rec)}`);
      }
      if (tagAt(bytes, rec) === 'name') {
        family = familyFromNameTable(bytes, offset, length);
      }
    }
  } else {
    fail('UNSUPPORTED_FONT', 'صيغة خط غير معروفة — المدعوم woff2/woff/ttf/otf فقط');
  }

  return {
    format: format!, mime: FONT_MIME[format!], sizeBytes: bytes.length,
    familyName: family ?? fontFamilyFromFileName51(baseName),
    familyNameSource: family ? 'name-table' : 'filename',
    fileName: baseName,
  };
}

export function validateUserFontRecord51(input: unknown): UserFontRecord51 {
  scanSafe(input, 6, 'userFont');
  const o = obj(input, 'userFont', [
    'id', 'familyName', 'fileName', 'format', 'mime', 'sizeBytes',
    'contentHash', 'addedAt',
  ]);
  const format = oneOf(o.format, 'userFont.format',
    ['woff2', 'woff', 'ttf', 'otf'] as const);
  const mime = str(o.mime, 'userFont.mime', 64);
  if (mime !== FONT_MIME[format]) fail('VALIDATION', 'userFont.mime لا يطابق الصيغة');
  const familyName = sanitizeFamilyName(str(o.familyName, 'userFont.familyName', 128));
  if (!familyName) fail('VALIDATION', 'اسم عائلة الخط فارغ');
  const fileName = str(o.fileName, 'userFont.fileName', 256);
  if (/[\\/]/.test(fileName)) fail('VALIDATION', 'اسم ملف الخط يجب أن يكون بلا مجلدات');
  const record: UserFontRecord51 = {
    id: uuid(o.id, 'userFont.id'),
    familyName, fileName, format, mime,
    sizeBytes: intIn(o.sizeBytes, 'userFont.sizeBytes', 12,
      TOOLS51_LIMITS.userFontMaxBytes),
    addedAt: isoDate(o.addedAt, 'userFont.addedAt'),
  };
  if (o.contentHash !== undefined) {
    const hash = str(o.contentHash, 'userFont.contentHash', 64);
    if (!HASH_RE.test(hash)) fail('VALIDATION', 'بصمة الخط يجب أن تكون SHA-256 hex');
    record.contentHash = hash.toLowerCase();
  }
  return record;
}

/** Safely quoted CSS font-family value for @font-face / canvas use. */
export function fontFamilyCss51(familyName: string): string {
  const clean = sanitizeFamilyName(String(familyName));
  if (!clean) fail('VALIDATION', 'اسم عائلة الخط فارغ');
  return `"${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}
