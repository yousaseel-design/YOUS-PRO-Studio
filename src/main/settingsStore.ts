// Phase 6 (main): preferences persistence in userData, cache accounting,
// ffmpeg/ffprobe diagnostics probe, and redacted diagnostic-log export.
//
// INTEGRATION POINT (ffmpegRuntime): `probeToolVersion` below resolves the
// tools from PATH with a no-shell spawn + timeout. At integration, main.ts
// should instead call `resolveFfmpegRuntime()` from ./ffmpegRuntime.js and
// pass `tools: { ffmpeg: { available: st.source !== 'missing',
// version: st.version, source: st.source }, ffprobe: { available:
// st.source !== 'missing', version: st.ffprobeVersion, source: st.source } }`
// into `collectDiagnostics` — the IPC shapes in shared/ipc.ts
// (ToolDiagnostics.source: 'bundled' | 'path' | 'missing') already match
// FfmpegRuntimeStatus, so the renderer needs no change. Never forward
// st.ffmpegPath/ffprobePath or st.diagnostics to the renderer/log unredacted.
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  buildDiagnosticReport, defaultPreferences, parsePreferencesJson,
  serializePreferences, validatePreferences, PREF_LIMITS,
  type Preferences,
} from '../core/preferences.js';
import { COMMAND_IDS, DEFAULT_BINDINGS } from '../core/commands.js';
import type {
  CacheBucketStats, CacheClearTarget, CacheStats, DiagnosticsInfo,
  SettingsLoadResult, ToolDiagnostics, UpdateStatus,
} from '../shared/ipc.js';
import { atomicWriteFile } from './projectStore.js';

const VALIDATE_OPTS = {
  knownCommandIds: COMMAND_IDS,
  defaultBindings: DEFAULT_BINDINGS,
} as const;

/** Strictly validate a preferences payload coming over IPC. */
export function parsePreferencesPayload(payload: unknown): Preferences {
  return validatePreferences(payload, VALIDATE_OPTS);
}

export function parseCacheClearTarget(payload: unknown): CacheClearTarget {
  if (payload === 'proxy' || payload === 'analysis' || payload === 'all') {
    return payload;
  }
  throw new Error('هدف مسح الكاش غير صالح');
}

/** Bound the renderer-supplied status lines for the diagnostic log. */
export function parseDiagnosticLines(payload: unknown): string[] {
  if (!Array.isArray(payload) || payload.length > 200) {
    throw new Error('سجل التشخيص يتجاوز الحد المسموح');
  }
  return payload.map((line) => {
    if (typeof line !== 'string') throw new Error('سطر تشخيص غير صالح');
    return line.slice(0, 500);
  });
}

export class SettingsStore {
  private readonly filePath: string;

  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'preferences.json');
  }

  get path(): string {
    return this.filePath;
  }

  /**
   * Load stored preferences. A missing file is first run (defaults). A
   * corrupt/hostile file is preserved as preferences.json.corrupt-<ts> for
   * inspection and defaults are used — the app never crashes on settings.
   */
  async load(): Promise<SettingsLoadResult> {
    let text: string;
    try {
      const stat = await fs.stat(this.filePath);
      if (!stat.isFile() || stat.size > PREF_LIMITS.maxJsonLength) {
        throw new Error('settings file too large');
      }
      text = await fs.readFile(this.filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { preferences: defaultPreferences(), recoveredFromCorrupt: false };
      }
      await this.quarantine();
      return { preferences: defaultPreferences(), recoveredFromCorrupt: true };
    }
    try {
      return {
        preferences: parsePreferencesJson(text, VALIDATE_OPTS),
        recoveredFromCorrupt: false,
      };
    } catch {
      await this.quarantine();
      return { preferences: defaultPreferences(), recoveredFromCorrupt: true };
    }
  }

  private async quarantine(): Promise<void> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await fs.rename(this.filePath, `${this.filePath}.corrupt-${stamp}`)
      .catch(() => undefined);
  }

  async save(preferences: Preferences): Promise<Preferences> {
    const valid = parsePreferencesPayload(preferences);
    await atomicWriteFile(
      this.filePath, Buffer.from(serializePreferences(valid), 'utf8'), 1,
    );
    return valid;
  }

  /** Import from a user-picked file (path chosen in a main dialog only). */
  async importFromFile(filePath: string): Promise<Preferences> {
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > PREF_LIMITS.maxJsonLength) {
      throw new Error('ملف الإعدادات أكبر من الحد المسموح');
    }
    const text = await fs.readFile(filePath, 'utf8');
    const preferences = parsePreferencesJson(text, VALIDATE_OPTS);
    return this.save(preferences);
  }

  async exportToFile(filePath: string, preferences: Preferences): Promise<void> {
    const valid = parsePreferencesPayload(preferences);
    await atomicWriteFile(
      filePath, Buffer.from(serializePreferences(valid), 'utf8'), 0,
    );
  }
}

// ------------------------------------------------------------- cache
const MAX_CACHE_ENTRIES = 10000;

/** Bounded, symlink-safe directory accounting (files only, no following). */
export async function dirStats(dir: string): Promise<CacheBucketStats> {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length > 0 && files < MAX_CACHE_ENTRIES) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue; // missing cache dir = empty cache
    }
    for (const entry of entries) {
      if (files >= MAX_CACHE_ENTRIES) break;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        const stat = await fs.stat(full).catch(() => null);
        if (stat) { bytes += stat.size; files += 1; }
      }
      // Symlinks and special files are ignored, never followed.
    }
  }
  return { bytes, files };
}

/**
 * Delete regular files inside a cache directory (bounded, no symlink
 * following, subdirectories removed only when emptied). Returns files removed.
 * Used for the analysis cache; the proxy cache goes through
 * ProxyManager.clearCache so running jobs stay protected.
 */
export async function clearDirContents(dir: string): Promise<number> {
  const root = path.resolve(dir);
  let removed = 0;
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (removed >= MAX_CACHE_ENTRIES) return;
      const full = path.join(current, entry.name);
      if (!full.startsWith(root + path.sep)) continue;
      if (entry.isDirectory()) {
        await walk(full);
        await fs.rmdir(full).catch(() => undefined);
      } else if (entry.isFile()) {
        await fs.unlink(full).then(() => { removed += 1; }).catch(() => undefined);
      }
    }
  };
  await walk(root);
  return removed;
}

export async function collectCacheStats(
  proxyDir: string, analysisDirs: string | readonly string[],
): Promise<CacheStats> {
  const dirs = typeof analysisDirs === 'string' ? [analysisDirs] : analysisDirs;
  const [proxy, ...buckets] = await Promise.all([
    dirStats(proxyDir), ...dirs.map((d) => dirStats(d)),
  ]);
  const analysis = buckets.reduce(
    (sum, b) => ({ bytes: sum.bytes + b.bytes, files: sum.files + b.files }),
    { bytes: 0, files: 0 },
  );
  return { proxy, analysis };
}

// ------------------------------------------------------------- diagnostics
/**
 * Probe a tool's version with a no-shell spawn and a hard timeout.
 * `command` is a fixed internal name ('ffmpeg' | 'ffprobe'), never renderer
 * input. Replace with the ffmpegRuntime resolver at integration time.
 */
export function probeToolVersion(
  command: 'ffmpeg' | 'ffprobe', timeoutMs = 5000,
): Promise<ToolDiagnostics> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: ToolDiagnostics) => {
      if (!settled) { settled = true; resolve(result); }
    };
    let child;
    try {
      child = spawn(command, ['-version'], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      done({ available: false, version: null, source: 'missing' });
      return;
    }
    let out = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done({ available: false, version: null, source: 'missing' });
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => { out = (out + d.toString()).slice(0, 4096); });
    child.stderr.on('data', (d: Buffer) => { out = (out + d.toString()).slice(0, 4096); });
    child.on('error', () => {
      clearTimeout(timer);
      done({ available: false, version: null, source: 'missing' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        done({ available: false, version: null, source: 'missing' });
        return;
      }
      const firstLine = out.split('\n').find((l) => l.trim().length > 0)?.trim() ?? '';
      const match = /version\s+([^\s]+)/i.exec(firstLine);
      done({
        available: true,
        version: match ? match[1]! : (firstLine.slice(0, 80) || null),
        source: 'path',
      });
    });
  });
}

/** Honest update state: this build has no update feed configured. */
export function updateStatus(): UpdateStatus {
  return {
    state: 'not-configured',
    messageAr: 'التحديث التلقائي غير مهيأ في هذه النسخة — لا يوجد مصدر تحديثات مضبوط.',
  };
}

export interface DiagnosticsContext {
  appVersion: string;
  proxyDir: string;
  analysisDir: string | readonly string[];
  /** Integration seam: ffmpegRuntime will supply bundled tool diagnostics. */
  tools?: { ffmpeg: ToolDiagnostics; ffprobe: ToolDiagnostics };
}

export async function collectDiagnostics(
  ctx: DiagnosticsContext,
): Promise<DiagnosticsInfo> {
  const [ffmpeg, ffprobe, cache] = await Promise.all([
    ctx.tools ? Promise.resolve(ctx.tools.ffmpeg) : probeToolVersion('ffmpeg'),
    ctx.tools ? Promise.resolve(ctx.tools.ffprobe) : probeToolVersion('ffprobe'),
    collectCacheStats(ctx.proxyDir, ctx.analysisDir),
  ]);
  return {
    appVersion: ctx.appVersion,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? 'غير معروف',
    chromeVersion: process.versions.chrome ?? 'غير معروف',
    nodeVersion: process.versions.node,
    ffmpeg,
    ffprobe,
    update: updateStatus(),
    cache,
  };
}

/** Render the redacted diagnostic log text for export. */
export function renderDiagnosticLog(
  info: DiagnosticsInfo, logLines: readonly string[],
): string {
  const sourceAr = (t: ToolDiagnostics) => (t.source === 'custom'
    ? 'مخصص اختاره المستخدم'
    : t.source === 'bundled'
      ? 'مضمّن مع التطبيق'
      : t.source === 'path' ? 'من PATH النظام' : 'غير موجود');
  return buildDiagnosticReport({
    generatedAt: new Date().toISOString(),
    appVersion: info.appVersion,
    platform: info.platform,
    arch: info.arch,
    electronVersion: info.electronVersion,
    chromeVersion: info.chromeVersion,
    nodeVersion: info.nodeVersion,
    ffmpeg: { ...info.ffmpeg, source: sourceAr(info.ffmpeg) },
    ffprobe: { ...info.ffprobe, source: sourceAr(info.ffprobe) },
    updateState: info.update.messageAr,
    cache: {
      proxyBytes: info.cache.proxy.bytes,
      proxyFiles: info.cache.proxy.files,
      analysisBytes: info.cache.analysis.bytes,
      analysisFiles: info.cache.analysis.files,
    },
    logLines,
  });
}

// ------------------------------------------------------------- 5.2 custom ffmpeg
/**
 * The custom FFmpeg path is main-only state: stored in userData, never in
 * exportable preferences and never sent to the renderer (basename only).
 */
export class CustomFfmpegStore {
  private readonly filePath: string;
  constructor(userDataDir: string) {
    this.filePath = path.join(userDataDir, 'ffmpeg-custom.json');
  }
  async load(): Promise<string | null> {
    try {
      const stat = await fs.stat(this.filePath);
      if (!stat.isFile() || stat.size > 4096) return null;
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null) return null;
      const value = (parsed as Record<string, unknown>).ffmpegPath;
      return typeof value === 'string' && value.length > 0 && value.length <= 1024
        && !value.includes('\0') ? value : null;
    } catch {
      return null;
    }
  }
  async save(ffmpegPath: string): Promise<void> {
    await atomicWriteFile(
      this.filePath,
      Buffer.from(`${JSON.stringify({ ffmpegPath }, null, 2)}\n`, 'utf8'), 1,
    );
  }
  async clear(): Promise<void> {
    await fs.unlink(this.filePath).catch(() => undefined);
  }
}
