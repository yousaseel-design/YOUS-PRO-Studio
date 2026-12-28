/**
 * Phase-6 bundled-ffmpeg runtime resolution and diagnostics (main process).
 *
 * Resolution order (never from renderer-supplied paths):
 *   1. $YOUS_FFMPEG_DIR            (explicit override, for tests/dev)
 *   2. <resourcesPath>/ffmpeg      (packaged app, electron-builder extraResources)
 *   3. <appPath>/vendor/ffmpeg/<platform>-<arch> and
 *      <appPath>/../vendor/ffmpeg/<platform>-<arch>   (development checkout)
 *   4. `ffmpeg` / `ffprobe` on PATH (declared fallback, reported as such)
 *
 * A candidate is accepted only after probing it (spawn, no shell, timeout):
 * `-version` must parse and `-encoders` / `-filters` must contain everything
 * the export/proxy/audio/motion pipelines actually use. A bundled copy that
 * exists but is broken or lacks capabilities does not silently win: the
 * resolver records a diagnostic and falls through to PATH, and if nothing
 * works it reports `missing` with a clear Arabic message instead of letting
 * jobs fail later with spawn errors.
 *
 * The pinned bundled builds are GPL-3.0-or-later (libx264); see
 * scripts/ffmpeg-manifest.json and third-party/ffmpeg/README.md.
 */
import { spawn } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import {
  chooseFfmpegSource52, siblingFfmpegToolPath52, validateCustomFfmpegPath52,
} from '../core/gaps52.js';

/** Encoders the app's export/proxy pipelines hard-require. */
export const REQUIRED_ENCODERS = ['libx264', 'libvpx-vp9', 'libopus', 'aac'] as const;

/** Filters used by mediaJobs/audioAnalysis/motionAnalysis graphs. */
export const REQUIRED_FILTERS = [
  'loudnorm', 'sidechaincompress', 'acompressor', 'alimiter',
  'bass', 'treble', 'equalizer',
  'amix', 'anull', 'apad', 'aresample', 'asplit', 'atempo', 'atrim',
  'adelay', 'pan', 'volume', 'scale', 'fps', 'format',
] as const;

export type FfmpegSource = 'custom' | 'bundled' | 'path' | 'missing';

export interface FfmpegCapabilities {
  encoders: Record<string, boolean>;
  filters: Record<string, boolean>;
  /** Required names that were not found (encoders first, then filters). */
  missing: string[];
  ok: boolean;
}

export interface FfmpegRuntimeStatus {
  source: FfmpegSource;
  /** Absolute path when bundled, bare name when from PATH, null when missing. */
  ffmpegPath: string | null;
  ffprobePath: string | null;
  /** Parsed `ffmpeg version …` token, e.g. n8.1.3-1018-g945159fc5b-20261130. */
  version: string | null;
  ffprobeVersion: string | null;
  /** 'GPL-3.0-or-later' when the configuration line proves it, else 'unknown'. */
  license: 'GPL-3.0-or-later' | 'GPL-2.0-or-later' | 'unknown';
  capabilities: FfmpegCapabilities;
  /** Human-readable Arabic summary for the diagnostics UI. */
  messageAr: string;
  /** Why each rejected candidate was rejected (for logs/diagnostics). */
  diagnostics: string[];
}

export interface CommandResult { code: number | null; stdout: string; stderr: string }
export type CommandRunner = (file: string, args: string[], timeoutMs: number) => Promise<CommandResult>;

export interface ResolveFfmpegOptions {
  /** Electron process.resourcesPath (packaged app). */
  resourcesPath?: string;
  /** Electron app.getAppPath() or the project root in development. */
  appPath?: string;
  /** Environment to read YOUS_FFMPEG_DIR from (default process.env). */
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Probe timeout per command (default 10000 ms). */
  timeoutMs?: number;
  /** Injectable for tests. */
  runner?: CommandRunner;
  /** Injectable existence/executability check for tests. */
  isExecutableFile?: (filePath: string) => Promise<boolean>;
  /** 5.2 user-chosen ffmpeg file (main dialog + stored in userData only). */
  customPath?: string | null;
}

export interface CustomFfmpegProbe {
  ok: boolean;
  ffmpegPath: string | null;
  ffprobePath: string | null;
  version: string | null;
  missing: string[];
  messageAr: string;
}

// ---------------------------------------------------------------- pure parse

export interface ParsedVersion {
  version: string;
  configuration: string;
  license: FfmpegRuntimeStatus['license'];
}

/** Parse `ffmpeg -version` / `ffprobe -version` output. Pure. */
export function parseFfmpegVersion(text: string): ParsedVersion | null {
  if (typeof text !== 'string') return null;
  const m = /^(?:ffmpeg|ffprobe) version (\S+)/m.exec(text);
  if (!m) return null;
  const cfg = /^configuration: (.*)$/m.exec(text)?.[1] ?? '';
  let license: FfmpegRuntimeStatus['license'] = 'unknown';
  if (cfg.includes('--enable-gpl')) {
    license = cfg.includes('--enable-version3') ? 'GPL-3.0-or-later' : 'GPL-2.0-or-later';
  }
  return { version: m[1]!, configuration: cfg, license };
}

/** Parse `ffmpeg -encoders` output into the set of encoder names. Pure. */
export function parseEncoders(text: string): Set<string> {
  const names = new Set<string>();
  if (typeof text !== 'string') return names;
  for (const line of text.split(/\r?\n/)) {
    // " V....D libx264              libx264 H.264 …"
    const m = /^\s*[VAS][.A-Z]{5}\s+(\S+)\s/.exec(line);
    if (m) names.add(m[1]!);
  }
  return names;
}

/** Parse `ffmpeg -filters` output into the set of filter names. Pure. */
export function parseFilters(text: string): Set<string> {
  const names = new Set<string>();
  if (typeof text !== 'string') return names;
  for (const line of text.split(/\r?\n/)) {
    // " .. loudnorm          A->A       EBU R128 …" / " TS bass              A->A …"
    const m = /^\s*[.A-Z]{2,3}\s+(\S+)\s+\S+->\S+\s/.exec(line);
    if (m) names.add(m[1]!);
  }
  return names;
}

export function evaluateCapabilities(encodersText: string, filtersText: string): FfmpegCapabilities {
  const enc = parseEncoders(encodersText);
  const fil = parseFilters(filtersText);
  const encoders: Record<string, boolean> = {};
  const filters: Record<string, boolean> = {};
  const missing: string[] = [];
  for (const name of REQUIRED_ENCODERS) {
    encoders[name] = enc.has(name);
    if (!encoders[name]) missing.push(name);
  }
  for (const name of REQUIRED_FILTERS) {
    filters[name] = fil.has(name);
    if (!filters[name]) missing.push(name);
  }
  return { encoders, filters, missing, ok: missing.length === 0 };
}

/**
 * Constant-shape SHA-256 comparison for pinned-archive verification. Pure.
 * Returns false for anything that is not two 64-char hex digests.
 */
export function sha256Matches(actualHex: unknown, expectedHex: unknown): boolean {
  if (typeof actualHex !== 'string' || typeof expectedHex !== 'string') return false;
  const a = actualHex.trim().toLowerCase();
  const e = expectedHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(e)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ e.charCodeAt(i);
  return diff === 0;
}

/** Parse a `sha256sum`-format checksums file into name -> digest. Pure. */
export function parseChecksumsFile(text: string): Map<string, string> {
  const map = new Map<string, string>();
  if (typeof text !== 'string') return map;
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m) map.set(m[2]!, m[1]!.toLowerCase());
  }
  return map;
}

// ------------------------------------------------------------ candidate dirs

export function platformKey(platform: NodeJS.Platform, arch: string): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : 'linux';
  const cpu = arch === 'arm64' ? 'arm64' : 'x64';
  return `${os}-${cpu}`;
}

function exeName(base: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? `${base}.exe` : base;
}

/** Ordered bundled-candidate directories. Pure given its options. */
export function bundledCandidateDirs(opts: ResolveFfmpegOptions = {}): string[] {
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const env = opts.env ?? process.env;
  const dirs: string[] = [];
  const push = (d: string | undefined) => {
    if (d && !dirs.includes(d)) dirs.push(d);
  };
  const override = env.YOUS_FFMPEG_DIR;
  if (override && !override.includes('\0')) push(path.resolve(override));
  if (opts.resourcesPath) {
    push(path.join(opts.resourcesPath, 'ffmpeg'));
    push(path.join(opts.resourcesPath, 'ffmpeg', platformKey(platform, arch)));
  }
  if (opts.appPath) {
    const key = platformKey(platform, arch);
    push(path.join(opts.appPath, 'vendor', 'ffmpeg', key));
    push(path.join(opts.appPath, '..', 'vendor', 'ffmpeg', key));
  }
  return dirs;
}

// ------------------------------------------------------------------- probing

const MAX_PROBE_OUTPUT = 4 * 1024 * 1024;

export const defaultRunner: CommandRunner = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    let child;
    try {
      child = spawn(file, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: null, stdout: '', stderr: err instanceof Error ? err.message : String(err) });
      return;
    }
    let stdout = '', stderr = '', settled = false;
    const finish = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(null); }, timeoutMs);
    child.stdout?.on('data', (d: Buffer) => {
      if (stdout.length < MAX_PROBE_OUTPUT) stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      if (stderr.length < 8192) stderr += d.toString('utf8');
    });
    child.on('error', (err) => { stderr += err.message; finish(null); });
    child.on('close', (code) => finish(code));
  });

async function defaultIsExecutableFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return false;
    await fs.access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

interface ProbeOutcome {
  version: string | null;
  ffprobeVersion: string | null;
  license: FfmpegRuntimeStatus['license'];
  capabilities: FfmpegCapabilities;
  problem: string | null;
}

async function probePair(
  ffmpegPath: string, ffprobePath: string, runner: CommandRunner, timeoutMs: number,
): Promise<ProbeOutcome> {
  const empty = evaluateCapabilities('', '');
  const [ver, probeVer, enc, fil] = await Promise.all([
    runner(ffmpegPath, ['-hide_banner', '-version'], timeoutMs),
    runner(ffprobePath, ['-hide_banner', '-version'], timeoutMs),
    runner(ffmpegPath, ['-hide_banner', '-encoders'], timeoutMs),
    runner(ffmpegPath, ['-hide_banner', '-filters'], timeoutMs),
  ]);
  const parsed = parseFfmpegVersion(ver.stdout);
  if (ver.code !== 0 || !parsed) {
    return {
      version: null, ffprobeVersion: null, license: 'unknown', capabilities: empty,
      problem: `تعذّر تشغيل ffmpeg (${ffmpegPath})${ver.stderr ? `: ${ver.stderr.slice(0, 200)}` : ''}`,
    };
  }
  const parsedProbe = parseFfmpegVersion(probeVer.stdout);
  if (probeVer.code !== 0 || !parsedProbe) {
    return {
      version: parsed.version, ffprobeVersion: null, license: parsed.license, capabilities: empty,
      problem: `تعذّر تشغيل ffprobe (${ffprobePath})`,
    };
  }
  const capabilities = evaluateCapabilities(enc.stdout, fil.stdout);
  return {
    version: parsed.version,
    ffprobeVersion: parsedProbe.version,
    license: parsed.license,
    capabilities,
    problem: capabilities.ok
      ? null
      : `قدرات ناقصة في ${ffmpegPath}: ${capabilities.missing.join(', ')}`,
  };
}

const MISSING_MESSAGE_AR =
  'لم يُعثر على ffmpeg/ffprobe صالحين: النسخة المضمّنة غير موجودة أو ناقصة القدرات، ' +
  'ولا توجد نسخة كافية على PATH. التصدير والبروكسي وتحليل الصوت والحركة لن تعمل حتى يُثبَّت ffmpeg ' +
  'يحمل libx264 وlibvpx-vp9 وlibopus أو تُستعاد النسخة المضمّنة.';

/**
 * 5.2: validate + actually probe a user-chosen ffmpeg file. The sibling
 * ffprobe next to it is required. Never throws; Arabic reason on failure.
 */
export async function probeCustomFfmpeg(
  customPath: string,
  opts: ResolveFfmpegOptions = {},
): Promise<CustomFfmpegProbe> {
  const platform = opts.platform ?? process.platform;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const runner = opts.runner ?? defaultRunner;
  const isExecutable = opts.isExecutableFile ?? defaultIsExecutableFile;
  const validation = validateCustomFfmpegPath52(customPath, {
    platform: platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux',
    kind: 'file',
  });
  if (!validation.ok || !validation.normalized) {
    return {
      ok: false, ffmpegPath: null, ffprobePath: null, version: null, missing: [],
      messageAr: `مسار FFmpeg المخصص مرفوض: ${validation.reasonAr ?? 'مسار غير صالح'}`,
    };
  }
  const ffmpegPath = validation.normalized;
  const ffprobePath = siblingFfmpegToolPath52(ffmpegPath,
    platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux');
  if (!ffprobePath) {
    return {
      ok: false, ffmpegPath, ffprobePath: null, version: null, missing: [],
      messageAr: 'تعذّر اشتقاق مسار ffprobe المجاور لملف FFmpeg المخصص.',
    };
  }
  if (!(await isExecutable(ffmpegPath))) {
    return {
      ok: false, ffmpegPath, ffprobePath, version: null, missing: [],
      messageAr: 'ملف FFmpeg المخصص غير موجود أو غير قابل للتنفيذ.',
    };
  }
  if (!(await isExecutable(ffprobePath))) {
    return {
      ok: false, ffmpegPath, ffprobePath, version: null, missing: [],
      messageAr: 'لم يُعثر على ffprobe بجانب FFmpeg المخصص — يجب أن يكونا في نفس المجلد.',
    };
  }
  const probe = await probePair(ffmpegPath, ffprobePath, runner, timeoutMs);
  if (probe.problem) {
    return {
      ok: false, ffmpegPath, ffprobePath, version: probe.version,
      missing: probe.capabilities.missing,
      messageAr: `فشل فحص FFmpeg المخصص: ${probe.problem}`,
    };
  }
  return {
    ok: true, ffmpegPath, ffprobePath, version: probe.version, missing: [],
    messageAr: `FFmpeg مخصص يعمل (${probe.version ?? 'إصدار غير معروف'}) بكل القدرات المطلوبة.`,
  };
}

/**
 * Resolve a working ffmpeg/ffprobe pair: custom (5.2, probed) first, then
 * bundled, PATH as a declared
 * fallback. Never throws for a missing/broken ffmpeg; inspect `source`.
 */
export async function resolveFfmpegRuntime(
  opts: ResolveFfmpegOptions = {},
): Promise<FfmpegRuntimeStatus> {
  const platform = opts.platform ?? process.platform;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const runner = opts.runner ?? defaultRunner;
  const isExecutable = opts.isExecutableFile ?? defaultIsExecutableFile;
  const diagnostics: string[] = [];

  if (opts.customPath) {
    const custom = await probeCustomFfmpeg(opts.customPath, opts);
    const choice = chooseFfmpegSource52({
      customPath: opts.customPath,
      customProbeOk: custom.ok,
      bundled: { path: null, probeOk: false },
      path: { path: null, probeOk: false },
      platform: platform === 'win32' ? 'win32' : platform === 'darwin' ? 'darwin' : 'linux',
    });
    diagnostics.push(...choice.diagnosticsAr);
    if (choice.source === 'custom' && custom.ok && custom.ffmpegPath && custom.ffprobePath) {
      const probe = await probePair(custom.ffmpegPath, custom.ffprobePath, runner, timeoutMs);
      return {
        source: 'custom',
        ffmpegPath: custom.ffmpegPath, ffprobePath: custom.ffprobePath,
        version: probe.version, ffprobeVersion: probe.ffprobeVersion,
        license: probe.license, capabilities: probe.capabilities,
        messageAr: custom.messageAr, diagnostics,
      };
    }
    diagnostics.push(custom.messageAr);
  }

  for (const dir of bundledCandidateDirs(opts)) {
    const ffmpegPath = path.join(dir, exeName('ffmpeg', platform));
    const ffprobePath = path.join(dir, exeName('ffprobe', platform));
    if (!(await isExecutable(ffmpegPath)) || !(await isExecutable(ffprobePath))) {
      diagnostics.push(`لا ثنائيات مضمّنة في ${dir}`);
      continue;
    }
    const probe = await probePair(ffmpegPath, ffprobePath, runner, timeoutMs);
    if (probe.problem) {
      diagnostics.push(probe.problem);
      continue;
    }
    return {
      source: 'bundled',
      ffmpegPath, ffprobePath,
      version: probe.version,
      ffprobeVersion: probe.ffprobeVersion,
      license: probe.license,
      capabilities: probe.capabilities,
      messageAr: `ffmpeg مضمّن يعمل (${probe.version ?? 'إصدار غير معروف'}) بكل القدرات المطلوبة.`,
      diagnostics,
    };
  }

  const ffmpegPath = exeName('ffmpeg', platform);
  const ffprobePath = exeName('ffprobe', platform);
  const probe = await probePair(ffmpegPath, ffprobePath, runner, timeoutMs);
  if (!probe.problem) {
    return {
      source: 'path',
      ffmpegPath, ffprobePath,
      version: probe.version,
      ffprobeVersion: probe.ffprobeVersion,
      license: probe.license,
      capabilities: probe.capabilities,
      messageAr:
        `النسخة المضمّنة غير متاحة؛ يُستخدم ffmpeg من PATH (${probe.version ?? 'إصدار غير معروف'}) ` +
        'كاحتياط معلن بكل القدرات المطلوبة.',
      diagnostics,
    };
  }
  diagnostics.push(probe.problem);
  return {
    source: 'missing',
    ffmpegPath: null,
    ffprobePath: null,
    version: probe.version,
    ffprobeVersion: probe.ffprobeVersion,
    license: probe.license,
    capabilities: probe.capabilities,
    messageAr: MISSING_MESSAGE_AR,
    diagnostics,
  };
}
