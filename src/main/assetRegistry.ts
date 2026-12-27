import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { newId, type AssetKind, type MediaAsset, type MediaProbe } from '../core/model.js';

export const MAX_ASSET_BYTES = 16 * 1024 * 1024 * 1024;
export const MAX_IMPORT_FILES = 200;

const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi', '.mpg', '.mpeg', '.ts', '.mts', '.wmv']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.opus', '.flac', '.aiff', '.aif', '.wma']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.avif']);

export function kindForExtension(filePath: string): AssetKind | null {
  const ext = path.extname(filePath).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (AUDIO_EXT.has(ext)) return 'audio';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

export function mimeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
    '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.aac': 'audio/aac', '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.flac': 'audio/flac', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.avif': 'image/avif',
  };
  return map[ext] ?? 'application/octet-stream';
}

export async function hashFileStreaming(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk as Buffer));
    stream.on('end', resolve);
    stream.on('error', reject);
  });
  return hash.digest('hex');
}

function parseRational(v: unknown): { num: number; den: number } | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^(\d+)\/(\d+)$/.exec(v);
  if (!m) return undefined;
  const num = Number(m[1]), den = Number(m[2]);
  if (!num || !den) return undefined;
  return { num, den };
}

/** Parse ffprobe JSON output into our probe shape. Pure; unit-tested. */
export function parseFfprobeJson(raw: unknown): { probe: MediaProbe; hasVideo: boolean; hasAudio: boolean } {
  const root = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const streams = Array.isArray(root.streams) ? root.streams as Record<string, unknown>[] : [];
  const format = (typeof root.format === 'object' && root.format !== null ? root.format : {}) as Record<string, unknown>;
  const video = streams.find((s) => s.codec_type === 'video' && s.disposition && typeof s.disposition === 'object'
    ? (s.disposition as Record<string, unknown>).attached_pic !== 1
    : s.codec_type === 'video');
  const audio = streams.find((s) => s.codec_type === 'audio');
  const probe: MediaProbe = {};
  if (typeof format.format_name === 'string') probe.container = format.format_name.split(',')[0];
  const duration = Number(format.duration ?? video?.duration ?? audio?.duration);
  if (Number.isFinite(duration) && duration > 0) probe.durationSec = duration;
  if (video) {
    if (typeof video.codec_name === 'string') probe.videoCodec = video.codec_name;
    if (typeof video.width === 'number') probe.width = video.width;
    if (typeof video.height === 'number') probe.height = video.height;
    probe.fps = parseRational(video.avg_frame_rate) ?? parseRational(video.r_frame_rate);
    if (!probe.fps) delete probe.fps;
    const sideData = Array.isArray(video.side_data_list) ? video.side_data_list as Record<string, unknown>[] : [];
    const rotationEntry = sideData.find((s) => typeof s.rotation === 'number');
    if (rotationEntry) probe.rotation = rotationEntry.rotation as number;
    const tags = (typeof video.tags === 'object' && video.tags !== null ? video.tags : {}) as Record<string, unknown>;
    if (probe.rotation === undefined && typeof tags.rotate === 'string') {
      const r = Number(tags.rotate);
      if (Number.isFinite(r)) probe.rotation = r;
    }
  }
  if (audio) {
    if (typeof audio.codec_name === 'string') probe.audioCodec = audio.codec_name;
    if (typeof audio.channels === 'number') probe.channels = audio.channels;
    const sr = Number(audio.sample_rate);
    if (Number.isFinite(sr) && sr > 0) probe.sampleRate = sr;
  }
  return { probe, hasVideo: Boolean(video), hasAudio: Boolean(audio) };
}

export function runFfprobe(filePath: string, ffprobePath = 'ffprobe', timeoutMs = 30000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffprobePath, [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', filePath,
    ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('ffprobe timed out')); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; if (out.length > 8 * 1024 * 1024) child.kill('SIGKILL'); });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) { reject(new Error(`ffprobe failed (${code}): ${err.slice(0, 300)}`)); return; }
      try { resolve(JSON.parse(out)); } catch { reject(new Error('ffprobe returned invalid JSON')); }
    });
  });
}

export interface ImportFileOptions { ffprobePath?: string; probe?: boolean; }

export async function inspectMediaFile(filePath: string, options: ImportFileOptions = {}): Promise<MediaAsset> {
  const absolute = path.resolve(filePath);
  const extKind = kindForExtension(absolute);
  if (!extKind) throw new Error(`امتداد غير مدعوم: ${path.basename(absolute)}`);
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error(`ليس ملفاً: ${path.basename(absolute)}`);
  if (stat.size > MAX_ASSET_BYTES) throw new Error(`الملف أكبر من الحد المسموح: ${path.basename(absolute)}`);
  const contentHash = await hashFileStreaming(absolute);
  let probe: MediaProbe = {};
  let state: MediaAsset['state'] = 'online';
  let kind: AssetKind = extKind;
  if (options.probe !== false) {
    try {
      const parsed = parseFfprobeJson(await runFfprobe(absolute, options.ffprobePath));
      probe = parsed.probe;
      // ffprobe's image2 demuxer guesses a codec from the extension, so a
      // text file named .png probes as a 0x0 "image" and a still PNG named
      // .mp4 probes as "video" with no duration. Require real dimensions
      // (and, for video, a positive duration and a non-still codec) before
      // calling anything online.
      const STILL_CODECS = new Set(['png', 'bmp', 'ppm', 'pgm', 'pam', 'tiff', 'jpeg2000']);
      const dimsOk = (probe.width ?? 0) > 0 && (probe.height ?? 0) > 0;
      const validImage = parsed.hasVideo && dimsOk;
      const validVideo = parsed.hasVideo && dimsOk
        && (probe.durationSec ?? 0) > 0
        && !STILL_CODECS.has(probe.videoCodec ?? '');
      if (extKind === 'image') {
        if (!validImage) state = 'unsupported';
      } else if (extKind === 'video') {
        if (!validVideo && !parsed.hasAudio) state = 'unsupported';
        else if (!validVideo) state = 'unsupported';
      } else if (!parsed.hasAudio) {
        state = 'unsupported';
      }
      // Trust content over extension for kind when streams are clear.
      if (validVideo && extKind !== 'image') kind = 'video';
      else if (!validVideo && parsed.hasAudio && extKind !== 'image') kind = 'audio';
    } catch {
      // ffprobe missing/failing: keep the asset but mark unsupported rather
      // than pretending it will play or preview.
      state = 'unsupported';
    }
  }
  return {
    id: newId(),
    name: path.basename(absolute),
    kind, state,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
    contentHash,
    probe,
    absPath: absolute,
  };
}

/** Strip filesystem paths before an asset crosses to the renderer. */
export function sanitizeAsset(asset: MediaAsset): MediaAsset {
  const { absPath: _a, relPath: _r, ...rest } = asset;
  return { ...rest, probe: { ...asset.probe } };
}

/**
 * Main-process-owned registry: assetId -> absolute path.
 * The renderer only ever sees ids; main translates to paths.
 */
export class AssetRegistry {
  private paths = new Map<string, string>();
  private assets = new Map<string, MediaAsset>();

  register(asset: MediaAsset): MediaAsset {
    if (asset.absPath) this.paths.set(asset.id, asset.absPath);
    this.assets.set(asset.id, asset);
    return sanitizeAsset(asset);
  }
  registerAll(assets: MediaAsset[]): MediaAsset[] { return assets.map((a) => this.register(a)); }
  pathFor(assetId: string): string | undefined { return this.paths.get(assetId); }
  get(assetId: string): MediaAsset | undefined { return this.assets.get(assetId); }
  has(assetId: string): boolean { return this.assets.has(assetId); }
  all(): MediaAsset[] { return [...this.assets.values()]; }
  clear(): void { this.paths.clear(); this.assets.clear(); }

  /** Inject registered paths into a project about to be saved. Unknown ids are rejected. */
  attachPaths<T extends { mediaPool: MediaAsset[] }>(project: T): T {
    for (const asset of project.mediaPool) {
      const known = this.assets.get(asset.id);
      const p = this.paths.get(asset.id);
      if (!known || !p) throw new Error(`unknown asset id in save request: ${asset.id}`);
      // Identity fields come from the registry, not from the renderer.
      asset.absPath = p;
      asset.contentHash = known.contentHash;
      asset.size = known.size;
      asset.mtimeMs = known.mtimeMs;
    }
    return project;
  }

  async refresh(assetId: string, options: ImportFileOptions = {}): Promise<MediaAsset | null> {
    const known = this.assets.get(assetId);
    const p = this.paths.get(assetId);
    if (!known || !p) return null;
    try {
      const fresh = await inspectMediaFile(p, options);
      fresh.id = assetId;
      this.assets.set(assetId, fresh);
      return sanitizeAsset(fresh);
    } catch {
      const offline: MediaAsset = { ...known, state: 'offline' };
      this.assets.set(assetId, offline);
      return sanitizeAsset(offline);
    }
  }

  /**
   * Relink by content hash: the candidate file must hash to the asset's
   * recorded SHA-256. A same-named different file is rejected.
   */
  async relink(assetId: string, candidatePath: string, options: ImportFileOptions = {}): Promise<MediaAsset> {
    const known = this.assets.get(assetId);
    if (!known) throw new Error('unknown asset id');
    const absolute = path.resolve(candidatePath);
    const hash = await hashFileStreaming(absolute);
    if (known.contentHash && hash !== known.contentHash) {
      throw new Error('الملف المختار لا يطابق بصمة الوسيط الأصلي (SHA-256)؛ رُفض الربط بالاسم وحده');
    }
    const fresh = await inspectMediaFile(absolute, options);
    fresh.id = assetId;
    this.paths.set(assetId, absolute);
    this.assets.set(assetId, fresh);
    return sanitizeAsset(fresh);
  }

  /** Search a directory (non-recursive + one level) for a hash match. */
  async findRelinkCandidate(assetId: string, directory: string): Promise<string | null> {
    const known = this.assets.get(assetId);
    if (!known?.contentHash) return null;
    const candidates: string[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      let entries;
      try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isFile() && kindForExtension(full)) candidates.push(full);
        else if (entry.isDirectory() && depth < 1 && !entry.name.startsWith('.')) await walk(full, depth + 1);
        if (candidates.length > 2000) return;
      }
    };
    await walk(directory, 0);
    for (const candidate of candidates) {
      try {
        const stat = await fs.stat(candidate);
        if (stat.size !== known.size) continue;
        if ((await hashFileStreaming(candidate)) === known.contentHash) return candidate;
      } catch { /* unreadable candidate: skip */ }
    }
    return null;
  }
}

/** Parse an HTTP Range header against a file size. Pure; unit-tested. */
export function parseRangeHeader(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, startStr, endStr] = m;
  if (startStr === '' && endStr === '') return null;
  let start: number, end: number;
  if (startStr === '') {
    const suffix = Number(endStr);
    if (!suffix) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(startStr);
    end = endStr === '' ? size - 1 : Math.min(Number(endStr), size - 1);
  }
  if (start > end || start >= size) return null;
  return { start, end };
}
