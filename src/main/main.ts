import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Project } from '../core/model.js';
import { validateProject } from '../core/validate.js';
import {
  CHANNELS, EVENT_CHANNELS, type ExportJobInfo, type ExportStartResult,
  type Ffmpeg52Status, type ImportResult,
  type OpenProjectResult, type ProxyStatus, type SaveProjectResult,
  type TranscriptionStatus,
} from '../shared/ipc.js';
import {
  AssetRegistry, inspectMediaFile, mimeForPath, parseRangeHeader, sanitizeAsset, MAX_IMPORT_FILES,
} from './assetRegistry.js';
import {
  assertAllowedChannel, assertTrustedSender, isAllowedExternalUrl, isAllowedNavigation,
  parseAssetId, parseBoolean,
  parseCaptionExportRequest, parseDroppedPaths, parseExportFrame, parseExportRequest,
  parseJobId, parseLoudnessMixRequest, parseMotionRequest,
  parseProjectId, parseProjectPayload, parseRecording, parseSavePayload, parseSilenceRequest,
  parseSnapshot, parseTranscriptionModelId, parseTranscriptionRunRequest,
  parseSpectrogramRequest, parseWaveformRequest,
  CONTENT_SECURITY_POLICY, SECURITY_PREFERENCES,
} from './ipcValidation.js';
import { parseCube } from '../core/color.js';
import { measureLoudness, parseLoudnormJson } from '../core/audio.js';
import { decodeAudioFile, detectFileSilence, waveformPeaks } from './audioAnalysis.js';
import { computeSpectrogram53 } from '../core/engine53.js';
import { buildMixRenderArgs, ExportQueue, ProxyManager, type ExportAudioInput, type ProxyAssetInput } from './mediaJobs.js';
import { atomicWriteFile, loadProjectFromFile, RecoveryStore, saveProjectToFile } from './projectStore.js';
import { runStabilizeJob, runTrackingJob } from './motionAnalysis.js';
import {
  CustomFfmpegStore, SettingsStore, clearDirContents, collectCacheStats, collectDiagnostics,
  parseCacheClearTarget, parseDiagnosticLines, parsePreferencesPayload,
  renderDiagnosticLog, updateStatus,
} from './settingsStore.js';
import { formatSrt, formatVtt, parseSrt, parseVtt, CAPTION_LIMITS } from '../core/captions.js';
import {
  probeCustomFfmpeg, resolveFfmpegRuntime, type FfmpegRuntimeStatus,
} from './ffmpegRuntime.js';
import {
  resolveWhisperEngine, TranscriptionService52,
  type WhisperEngineStatus,
} from './transcriptionMain52.js';
import { createHash } from 'node:crypto';
import { inspectUserFont51, validateUserFontRecord51 } from '../core/tools51.js';
import { APP_VERSION, newId } from '../core/model.js';
import {
  NativeEngine60, parseHwEncoders60, hwEncoderName60, HW_FAMILIES60,
} from './nativeEngine60.js';
import { decideRoute60, type DeviceCaps60 } from '../core/engine60.js';
import type { EngineInfo60 } from '../shared/ipc.js';

const SMOKE = process.argv.includes('--smoke-test') || process.env.YOUS_SMOKE === '1';
const GOLDEN_DIR = process.env.YOUS_GOLDEN_DIR || '';
const WEB_ROOT = path.join(__dirname, '..', 'web');
const registry = new AssetRegistry();
let recovery: RecoveryStore;
let proxyManager: ProxyManager;
let settingsStore: SettingsStore;
let exportQueue: ExportQueue;
/** Resolved once at startup: bundled ffmpeg first, PATH as declared fallback. */
let ffmpegStatus: FfmpegRuntimeStatus | null = null;
let customFfmpegStore: CustomFfmpegStore;
let customFfmpegPath: string | null = null;
let whisperStatus: WhisperEngineStatus | null = null;
let transcriptionService: TranscriptionService52 | null = null;
let transcriptionDownloadController: AbortController | null = null;
let transcriptionRunController: AbortController | null = null;

function ffmpeg52Status(): Ffmpeg52Status {
  return {
    source: ffmpegStatus?.source ?? 'missing',
    available: Boolean(ffmpegStatus?.ffmpegPath),
    version: ffmpegStatus?.version ?? null,
    customFileName: customFfmpegPath ? path.basename(customFfmpegPath) : null,
    customConfigured: customFfmpegPath !== null,
    messageAr: ffmpegStatus?.messageAr ?? 'FFmpeg غير مهيأ بعد.',
  };
}

async function refreshFfmpegRuntime(): Promise<void> {
  ffmpegStatus = await resolveFfmpegRuntime({
    resourcesPath: process.resourcesPath, appPath: app.getAppPath(),
    customPath: customFfmpegPath,
  });
  proxyManager?.setFfmpegPath(ffmpegStatus.ffmpegPath ?? undefined);
  exportQueue?.setFfmpegPaths(
    ffmpegStatus.ffmpegPath ?? undefined, ffmpegStatus.ffprobePath ?? undefined);
  await refreshTranscriptionService();
}

async function refreshTranscriptionService(): Promise<void> {
  whisperStatus = await resolveWhisperEngine({
    resourcesPath: process.resourcesPath, appPath: app.getAppPath(),
  });
  transcriptionService = new TranscriptionService52({
    userDataDir: app.getPath('userData'),
    enginePath: whisperStatus.enginePath,
    ffmpegPath: ffmpegStatus?.ffmpegPath ?? null,
  });
}

async function transcriptionStatus(): Promise<TranscriptionStatus> {
  if (!transcriptionService || !whisperStatus) await refreshTranscriptionService();
  const models = await transcriptionService!.listModelStatuses(true);
  return {
    engineAvailable: whisperStatus!.available,
    engineSource: whisperStatus!.source,
    engineMessageAr: whisperStatus!.messageAr,
    models,
  };
}
function ffmpegPath(): string {
  if (!ffmpegStatus?.ffmpegPath) throw new Error(ffmpegStatus?.messageAr ?? 'ffmpeg غير متاح بعد');
  return ffmpegStatus.ffmpegPath;
}
function ffprobePath(): string {
  if (!ffmpegStatus?.ffprobePath) throw new Error(ffmpegStatus?.messageAr ?? 'ffprobe غير متاح بعد');
  return ffmpegStatus.ffprobePath;
}
let mainWindow: BrowserWindow | null = null;
let currentProjectPath: string | null = null;
let rendererDirty = false;
let forceClose = false;
/** One-shot microphone permission window, armed only by record:prepare. */
let micAllowedUntil = 0;
/** Running phase-5 motion analyses, cancelable by job id. */
const motionControllers = new Map<string, AbortController>();
/** Pending caption sidecars keyed by export job id. */
const exportSidecars = new Map<string, { format: 'srt' | 'vtt'; content: string }>();
// 6.0 hybrid engine state (main-owned; renderer sends only enums/numbers).
let nativeEngine60: NativeEngine60 | null = null;
const exportEnhance60 = new Map<string, { op: 'sharpen' | 'denoise'; width: number; height: number; threads: number }>();
let hwEncodersCache60: string[] | null = null;
const hwProvenCache60 = new Map<string, boolean>();

function engine60(): NativeEngine60 {
  if (!nativeEngine60) {
    nativeEngine60 = new NativeEngine60({
      resourcesPath: process.resourcesPath, appPath: app.getAppPath(),
    });
  }
  return nativeEngine60;
}

function listHwEncoders60(): string[] {
  if (hwEncodersCache60) return hwEncodersCache60;
  const ffmpeg = ffmpegStatus?.ffmpegPath;
  if (!ffmpeg) { hwEncodersCache60 = []; return hwEncodersCache60; }
  try {
    const r = spawnSync(ffmpeg, ['-hide_banner', '-encoders'],
      { encoding: 'utf8', timeout: 15000, shell: false });
    hwEncodersCache60 = parseHwEncoders60(r.stdout ?? '');
  } catch { hwEncodersCache60 = []; }
  return hwEncodersCache60;
}

/** Real proof: encode 5 synthetic frames with the hw encoder. Listed in
 *  `ffmpeg -encoders` is NOT proof — no device means this fails here. */
function probeHwEncoder60(encoder: string): boolean {
  const cached = hwProvenCache60.get(encoder);
  if (cached !== undefined) return cached;
  const ffmpeg = ffmpegStatus?.ffmpegPath;
  let ok = false;
  if (ffmpeg) {
    const pre: string[] = encoder.endsWith('_vaapi')
      ? ['-vaapi_device', '/dev/dri/renderD128'] : [];
    const vf: string[] = encoder.endsWith('_vaapi')
      ? ['-vf', 'format=nv12,hwupload'] : [];
    try {
      const r = spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', ...pre,
        '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10:duration=0.5',
        ...vf, '-frames:v', '5', '-c:v', encoder, '-f', 'null', '-',
      ], { encoding: 'utf8', timeout: 30000, shell: false });
      ok = r.status === 0;
    } catch { ok = false; }
  }
  hwProvenCache60.set(encoder, ok);
  return ok;
}

async function engineInfo60(): Promise<EngineInfo60> {
  const info = await engine60().info();
  const hw = listHwEncoders60();
  return {
    nativeAvailable: info.available,
    nativeVersion: info.version,
    cpuThreads: info.cpuThreads,
    simd: info.simd,
    gpuDeviceNode: info.gpuDeviceNode,
    backends: info.backends,
    hwEncoders: hw,
    hwEncoderProven: hw.filter((e) => hwProvenCache60.get(e) === true),
    platform: process.platform, arch: process.arch,
    error: info.error,
  };
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

function sanitizeProjectForRenderer(project: Project): Project {
  return {
    ...project,
    mediaPool: project.mediaPool.map((a) => sanitizeAsset(a)),
  };
}

async function refreshAssetStates(project: Project): Promise<void> {
  for (const asset of project.mediaPool) {
    if (!asset.absPath) { asset.state = 'offline'; continue; }
    try {
      const stat = await fs.stat(asset.absPath);
      if (!stat.isFile()) asset.state = 'offline';
      else if (asset.state === 'offline') asset.state = 'online';
    } catch {
      asset.state = 'offline';
    }
  }
}

async function importPaths(paths: string[]): Promise<ImportResult> {
  const result: ImportResult = { canceled: false, assets: [], errors: [] };
  if (paths.length > MAX_IMPORT_FILES) {
    result.errors.push(`عدد الملفات يتجاوز الحد (${MAX_IMPORT_FILES})`);
    paths = paths.slice(0, MAX_IMPORT_FILES);
  }
  for (const p of paths) {
    try {
      const asset = await inspectMediaFile(p, { ffprobePath: ffprobePath() });
      result.assets.push(registry.register(asset));
    } catch (err) {
      result.errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  return result;
}

function guard(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent, channel: string): void {
  assertAllowedChannel(channel);
  const frame = event.senderFrame;
  assertTrustedSender(frame?.url, frame !== null && frame.parent === null);
}

let pendingExternalProject: string | null = null;

/** First .youspro argument in an argv list (packaged: argv[1..]). */
export function projectPathFromArgv(argv: string[]): string | null {
  for (const arg of argv.slice(1)) {
    if (typeof arg === 'string' && arg.toLowerCase().endsWith('.youspro')
      && !arg.includes('\0')) return path.resolve(arg);
  }
  return null;
}

async function openExternalProject(filePath: string): Promise<void> {
  const win = mainWindow;
  if (!win || win.isDestroyed()) { pendingExternalProject = filePath; return; }
  if (rendererDirty && !SMOKE) {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['فتح وترك التغييرات', 'إلغاء'],
      defaultId: 1, cancelId: 1,
      title: 'تغييرات غير محفوظة',
      message: 'يوجد تغييرات غير محفوظة. فتح المشروع الخارجي وتركها؟',
    });
    if (choice !== 0) return;
  }
  try {
    const { project } = await loadProjectFromFile(filePath);
    await refreshAssetStates(project);
    registry.clear();
    registry.registerAll(project.mediaPool);
    currentProjectPath = filePath;
    rendererDirty = false;
    const send = () => win.webContents.send(EVENT_CHANNELS.openExternalProject, {
      canceled: false,
      project: sanitizeProjectForRenderer(project),
      fileName: path.basename(filePath),
    } satisfies OpenProjectResult);
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send);
    else send();
  } catch (err) {
    if (!SMOKE) {
      dialog.showErrorBox('تعذر فتح المشروع',
        err instanceof Error ? err.message : String(err));
    } else console.error('external project open failed', err);
  }
}

function registerIpc(): void {
  // 5.9 developer links: allowlisted HTTPS hosts only (ipcValidation).
  ipcMain.handle(CHANNELS.appOpenExternal, async (event, payload: unknown): Promise<boolean> => {
    guard(event, CHANNELS.appOpenExternal);
    if (typeof payload !== 'string' || !isAllowedExternalUrl(payload)) return false;
    await shell.openExternal(payload);
    return true;
  });

  ipcMain.handle(CHANNELS.engineInfo, async (event): Promise<EngineInfo60> => {
    guard(event, CHANNELS.engineInfo);
    return engineInfo60();
  });

  ipcMain.handle(CHANNELS.engineBench, async (event, payload: unknown) => {
    guard(event, CHANNELS.engineBench);
    const o = (payload ?? {}) as Record<string, unknown>;
    const num = (v: unknown, lo: number, hi: number, name: string): number => {
      const n = Number(v);
      if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} خارج النطاق`);
      return n;
    };
    const width = num(o.width, 16, 3840, 'width');
    const height = num(o.height, 16, 2160, 'height');
    const frames = num(o.frames, 1, 240, 'frames');
    const threads = num(o.threads, 0, 64, 'threads');
    const info = await engine60().info();
    if (!info.available) throw new Error(info.error ?? 'المحرك الأصلي غير متاح');
    return engine60().bench(width, height, frames, threads, 'color');
  });

  ipcMain.handle(CHANNELS.projectOpen, async (event): Promise<OpenProjectResult> => {
    guard(event, CHANNELS.projectOpen);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'فتح مشروع YOUS-PRO',
      properties: ['openFile'],
      filters: [{ name: 'YOUS-PRO Project', extensions: ['youspro'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    const filePath = picked.filePaths[0]!;
    const { project } = await loadProjectFromFile(filePath);
    await refreshAssetStates(project);
    registry.clear();
    registry.registerAll(project.mediaPool);
    currentProjectPath = filePath;
    rendererDirty = false;
    return { canceled: false, project: sanitizeProjectForRenderer(project), fileName: path.basename(filePath) };
  });

  ipcMain.handle(CHANNELS.projectSave, async (event, payload: unknown): Promise<SaveProjectResult> => {
    guard(event, CHANNELS.projectSave);
    const { project, saveAs } = parseSavePayload(payload);
    let target = saveAs ? null : currentProjectPath;
    if (!target) {
      const picked = await dialog.showSaveDialog(mainWindow!, {
        title: 'حفظ مشروع YOUS-PRO',
        defaultPath: `${project.name.replace(/[\\/:*?"<>|]/g, '_')}.youspro`,
        filters: [{ name: 'YOUS-PRO Project', extensions: ['youspro'] }],
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      target = picked.filePath.endsWith('.youspro') ? picked.filePath : `${picked.filePath}.youspro`;
    }
    const withPaths = registry.attachPaths(validateProject(project));
    await saveProjectToFile(target, withPaths);
    currentProjectPath = target;
    rendererDirty = false;
    return { canceled: false, fileName: path.basename(target) };
  });

  ipcMain.handle(CHANNELS.assetImport, async (event): Promise<ImportResult> => {
    guard(event, CHANNELS.assetImport);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد وسائط',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'وسائط', extensions: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'mpg', 'mpeg', 'ts', 'mts', 'wmv', 'mp3', 'wav', 'aac', 'm4a', 'ogg', 'opus', 'flac', 'aiff', 'aif', 'wma', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'avif'] },
      ],
    });
    if (picked.canceled) return { canceled: true, assets: [], errors: [] };
    return importPaths(picked.filePaths);
  });

  ipcMain.handle(CHANNELS.assetImportDropped, async (event, payload: unknown): Promise<ImportResult> => {
    guard(event, CHANNELS.assetImportDropped);
    return importPaths(parseDroppedPaths(payload));
  });

  ipcMain.handle(CHANNELS.assetRelink, async (event, payload: unknown) => {
    guard(event, CHANNELS.assetRelink);
    const assetId = parseAssetId(payload);
    if (!registry.has(assetId)) throw new Error('unknown asset id');
    // Auto-search next to the project file first, by content hash.
    if (currentProjectPath) {
      const candidate = await registry.findRelinkCandidate(assetId, path.dirname(currentProjectPath));
      if (candidate) return registry.relink(assetId, candidate);
    }
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'إعادة ربط الوسيط (يُتحقق بالبصمة)',
      properties: ['openFile'],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    return registry.relink(assetId, picked.filePaths[0]!);
  });

  ipcMain.handle(CHANNELS.assetRefresh, async (event, payload: unknown) => {
    guard(event, CHANNELS.assetRefresh);
    return registry.refresh(parseAssetId(payload));
  });

  ipcMain.handle(CHANNELS.recoveryList, async (event) => {
    guard(event, CHANNELS.recoveryList);
    const infos = await recovery.list();
    return infos.map(({ projectId, projectName, savedAt, sizeBytes }) => ({ projectId, projectName, savedAt, sizeBytes }));
  });

  ipcMain.handle(CHANNELS.recoveryWrite, async (event, payload: unknown) => {
    guard(event, CHANNELS.recoveryWrite);
    const project = parseProjectPayload(payload);
    const withPaths = registry.attachPaths(validateProject(project));
    await recovery.write(withPaths);
    return true;
  });

  ipcMain.handle(CHANNELS.recoveryLoad, async (event, payload: unknown) => {
    guard(event, CHANNELS.recoveryLoad);
    const loaded = await recovery.load(parseProjectId(payload));
    if (!loaded) return null;
    await refreshAssetStates(loaded.project);
    registry.clear();
    registry.registerAll(loaded.project.mediaPool);
    currentProjectPath = null;
    rendererDirty = true; // recovered work is unsaved by definition
    return { project: sanitizeProjectForRenderer(loaded.project), savedAt: loaded.savedAt };
  });

  ipcMain.handle(CHANNELS.recoveryDiscard, async (event, payload: unknown) => {
    guard(event, CHANNELS.recoveryDiscard);
    return recovery.discard(parseProjectId(payload));
  });


  // ---------------------------------------------------------- Phase 2: proxy
  const proxyInputFor = (assetId: string): ProxyAssetInput => {
    const asset = registry.get(assetId);
    const filePath = registry.pathFor(assetId);
    if (!asset || !filePath) throw new Error('unknown asset id');
    if (asset.kind !== 'video') throw new Error('الوكيل للفيديو فقط');
    if (asset.state !== 'online') throw new Error('الوسيط غير متصل؛ أعد ربطه قبل إنشاء الوكيل');
    return {
      assetId, path: filePath, contentHash: asset.contentHash,
      kind: asset.kind, durationSec: asset.probe.durationSec,
      width: asset.probe.width, height: asset.probe.height,
      fps: asset.probe.fps ? asset.probe.fps.num / asset.probe.fps.den : undefined,
    };
  };

  ipcMain.handle(CHANNELS.proxyEnsure, async (event, payload: unknown): Promise<ProxyStatus> => {
    guard(event, CHANNELS.proxyEnsure);
    const input = proxyInputFor(parseAssetId(payload));
    // Generation runs in the background; progress arrives via proxy:update.
    void proxyManager.ensure(input).catch(() => undefined);
    return proxyManager.statusFor(input);
  });

  ipcMain.handle(CHANNELS.proxyCancel, async (event, payload: unknown) => {
    guard(event, CHANNELS.proxyCancel);
    return proxyManager.cancel(parseAssetId(payload));
  });

  ipcMain.handle(CHANNELS.proxyClearCache, async (event) => {
    guard(event, CHANNELS.proxyClearCache);
    return proxyManager.clearCache();
  });

  ipcMain.handle(CHANNELS.proxyList, async (event) => {
    guard(event, CHANNELS.proxyList);
    // Refresh from the registry so cached proxies show as ready after restart.
    for (const asset of registry.all()) {
      if (asset.kind === 'video') {
        proxyManager.statusFor({
          assetId: asset.id, path: registry.pathFor(asset.id) ?? '',
          contentHash: asset.contentHash, kind: asset.kind,
        });
      }
    }
    return proxyManager.list();
  });

  // ---------------------------------------------------------- Phase 2: export
  ipcMain.handle(CHANNELS.exportStart, async (event, payload: unknown): Promise<ExportStartResult> => {
    guard(event, CHANNELS.exportStart);
    const request = parseExportRequest(payload);
    // Resolve audio asset ids to paths in main only; offline audio is an
    // explicit error, never a silent drop.
    const audio: ExportAudioInput[] = request.audio.map((seg) => {
      const asset = registry.get(seg.assetId);
      const filePath = registry.pathFor(seg.assetId);
      if (!asset || !filePath) throw new Error(`unknown audio asset id: ${seg.assetId}`);
      if (asset.state !== 'online') {
        throw new Error(`أصل الصوت «${asset.name}» غير متصل؛ أعد ربطه قبل التصدير`);
      }
      return { ...seg, path: filePath };
    });
    let target: string;
    if (GOLDEN_DIR) {
      // Headless golden test only: destination fixed by main-process env,
      // never by the renderer.
      const safeName = request.suggestedName.replace(/[^a-zA-Z0-9-_]/g, '');
      target = path.join(GOLDEN_DIR, safeName.startsWith('golden56-1080')
        ? `golden56-1080.${request.format}`
        : safeName.startsWith('golden56-4k')
          ? `golden56-4k.${request.format}` : `export.${request.format}`);
    } else {
      const picked = await dialog.showSaveDialog(mainWindow!, {
        title: 'وجهة التصدير',
        defaultPath: `${request.suggestedName}.${request.format}`,
        filters: [{ name: request.format.toUpperCase(), extensions: [request.format] }],
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      target = picked.filePath.endsWith(`.${request.format}`)
        ? picked.filePath
        : `${picked.filePath}.${request.format}`;
    }
    // 6.0 hybrid routing: decide from real caps; hw encode only after a
    // proven probe encode. gpu-only with no proven encoder fails loudly.
    const engineMode = request.engineMode ?? 'auto';
    const codec = request.videoCodec ?? 'h264';
    let hwEncoder: string | undefined;
    if (engineMode !== 'cpu-only' && ['h264', 'h265', 'av1'].includes(codec)) {
      const listed = listHwEncoders60();
      for (const family of HW_FAMILIES60) {
        const name = hwEncoderName60(codec, family);
        if (name && listed.includes(name) && probeHwEncoder60(name)) {
          hwEncoder = name; break;
        }
      }
    }
    const nativeInfo = await engine60().info();
    const caps: DeviceCaps60 = {
      cpuThreads: nativeInfo.cpuThreads || 4,
      simd: nativeInfo.simd,
      gpuAvailable: Boolean(hwEncoder),
      gpuKind: hwEncoder ? 'hardware' : 'none',
      hwEncoders: hwEncoder ? [hwEncoder] : [],
      nativeAvailable: nativeInfo.available,
    };
    const decision = decideRoute60(engineMode, caps, 'export-encode',
      request.width * request.height * 4 * Math.min(request.frameCount, 600));
    if (decision.route === 'unavailable') {
      throw new Error(`وضع GPU Only: لا مشفّر عتادي مثبت على هذا الجهاز (${decision.reasonAr})`);
    }
    if (decision.route !== 'gpu-hwencode') hwEncoder = undefined;
    if (request.nativeEnhance && request.nativeEnhance !== 'none' && !nativeInfo.available) {
      throw new Error('تحسين المحرك الأصلي مطلوب لكن المحرك غير متاح على هذه المنصة');
    }
    const job = exportQueue.enqueue({
      ...(hwEncoder ? { hwEncoder } : {}),
      format: request.format, width: request.width, height: request.height,
      fps: request.fps, frameCount: request.frameCount,
      includeAudio: request.includeAudio, qualityMode: request.qualityMode,
      crf: request.crf, videoBitrateKbps: request.videoBitrateKbps, audio,
      masterAudio: request.masterAudio, ducking: request.ducking,
      videoCodec: request.videoCodec, audioCodec: request.audioCodec,
      audioBitrateKbps: request.audioBitrateKbps, sampleRate: request.sampleRate,
      frameRateMode: request.frameRateMode, encoderPreset: request.encoderPreset,
    }, target);
    if (request.captionSidecar) exportSidecars.set(job.info().id, request.captionSidecar);
    if (request.nativeEnhance && request.nativeEnhance !== 'none') {
      exportEnhance60.set(job.info().id, {
        op: request.nativeEnhance === 'sharpen' ? 'sharpen' : 'denoise',
        width: request.width, height: request.height,
        threads: request.engineThreads ?? 0,
      });
    }
    return { canceled: false, job: job.info() };
  });

  ipcMain.handle(CHANNELS.exportFrame, async (event, payload: unknown) => {
    guard(event, CHANNELS.exportFrame);
    const { jobId, index, data } = parseExportFrame(payload);
    const job = exportQueue.get(jobId);
    if (!job) throw new Error('unknown export job');
    const enhance = exportEnhance60.get(jobId);
    if (enhance) {
      const out = await engine60().processFrame(
        enhance.op, enhance.width, enhance.height,
        Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        enhance.op === 'sharpen' ? { amount: 0.6 } : { strength: 0.65 },
        enhance.threads);
      await job.writeFrame(index, new Uint8Array(out.rgba));
    } else {
      await job.writeFrame(index, data);
    }
  });

  ipcMain.handle(CHANNELS.exportFinish, async (event, payload: unknown): Promise<ExportJobInfo> => {
    guard(event, CHANNELS.exportFinish);
    const jobId = parseJobId(payload);
    const job = exportQueue.get(jobId);
    if (!job) throw new Error('unknown export job');
    const info = await job.finish();
    const sidecar = exportSidecars.get(jobId);
    if (sidecar && info.state === 'done') {
      const sidecarPath = job.targetPath.replace(/\.[^.]+$/, `.${sidecar.format}`);
      await atomicWriteFile(sidecarPath, Buffer.from(sidecar.content, 'utf8'), 0);
      exportSidecars.delete(jobId);
    } else if (info.state !== 'running' && info.state !== 'queued') {
      exportSidecars.delete(jobId);
    }
    return info;
  });

  ipcMain.handle(CHANNELS.exportCancel, async (event, payload: unknown) => {
    guard(event, CHANNELS.exportCancel);
    const jobId = parseJobId(payload);
    exportSidecars.delete(jobId);
    return exportQueue.cancel(jobId);
  });

  ipcMain.handle(CHANNELS.exportList, async (event) => {
    guard(event, CHANNELS.exportList);
    return exportQueue.list();
  });

  ipcMain.handle(CHANNELS.snapshotSave, async (event, payload: unknown) => {
    guard(event, CHANNELS.snapshotSave);
    const { data: png, format: snapFormat } = parseSnapshot(payload);
    let target: string;
    if (GOLDEN_DIR) {
      target = path.join(GOLDEN_DIR, `snapshot.${snapFormat}`);
    } else {
      const picked = await dialog.showSaveDialog(mainWindow!, {
        title: 'حفظ لقطة الإطار',
        defaultPath: `لقطة-إطار.${snapFormat}`,
        filters: [{ name: snapFormat.toUpperCase(), extensions: [snapFormat] }],
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      target = picked.filePath.endsWith(`.${snapFormat}`) ? picked.filePath : `${picked.filePath}.${snapFormat}`;
    }
    await atomicWriteFile(target, Buffer.from(png), 0);
    return { canceled: false, fileName: path.basename(target) };
  });



  // ---------------------------------------------------------- 5.1: thumb/font/openverse
  const thumbCache = new Map<string, string>();
  ipcMain.handle(CHANNELS.assetThumbnail, async (event, payload: unknown) => {
    guard(event, CHANNELS.assetThumbnail);
    const o = payload as { assetId?: unknown; atSec?: unknown; width?: unknown };
    const assetId = parseAssetId(o?.assetId);
    const asset = registry.get(assetId);
    const filePath = registry.pathFor(assetId);
    if (!asset || !filePath || asset.state !== 'online') return null;
    const atSec = typeof o.atSec === 'number' && Number.isFinite(o.atSec)
      ? Math.min(86400, Math.max(0, o.atSec)) : 0;
    const width = typeof o.width === 'number' && Number.isFinite(o.width)
      ? Math.min(640, Math.max(48, Math.round(o.width))) : 320;
    const key = `${asset.contentHash ?? assetId}:${atSec.toFixed(2)}:${width}`;
    const hit = thumbCache.get(key);
    if (hit) return { dataUrl: hit };
    try {
      const bytes = await new Promise<Buffer>((resolve, reject) => {
        const child = spawn(ffmpegPath(), [
          '-hide_banner', '-nostats', '-ss', String(atSec), '-i', filePath,
          '-frames:v', '1', '-vf', `scale=${width}:-2`, '-f', 'image2pipe',
          '-vcodec', 'mjpeg', '-q:v', '5', 'pipe:1',
        ], { stdio: ['ignore', 'pipe', 'pipe'] });
        const chunks: Buffer[] = []; let size = 0;
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('thumbnail timeout')); }, 15000);
        child.stdout.on('data', (c: Buffer) => { size += c.length; if (size <= 4*1024*1024) chunks.push(c); });
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('close', (code) => {
          clearTimeout(timer);
          const buf = Buffer.concat(chunks);
          if (code === 0 && buf.length > 100) resolve(buf);
          else reject(new Error('thumbnail failed'));
        });
      });
      const dataUrl = `data:image/jpeg;base64,${bytes.toString('base64')}`;
      if (thumbCache.size > 300) thumbCache.clear();
      thumbCache.set(key, dataUrl);
      return { dataUrl };
    } catch { return null; }
  });

  const fontsDir = () => path.join(app.getPath('userData'), 'fonts51');
  ipcMain.handle(CHANNELS.fontImport, async (event) => {
    guard(event, CHANNELS.fontImport);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد خط محلي',
      properties: ['openFile'],
      filters: [{ name: 'خطوط', extensions: ['ttf', 'otf', 'woff', 'woff2'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    try {
      const filePath = picked.filePaths[0]!;
      const bytes = await fs.readFile(filePath);
      const info = inspectUserFont51(new Uint8Array(bytes), path.basename(filePath));
      const hash = createHash('sha256').update(bytes).digest('hex');
      await fs.mkdir(fontsDir(), { recursive: true });
      const stored = path.join(fontsDir(), `${hash}.${info.format}`);
      await atomicWriteFile(stored, bytes, 0);
      const record = validateUserFontRecord51({
        id: newId(), familyName: info.familyName, fileName: path.basename(filePath),
        format: info.format, mime: info.mime, sizeBytes: bytes.length,
        contentHash: hash, addedAt: new Date().toISOString(),
      });
      return { canceled: false, record,
        dataUrl: `data:${info.mime};base64,${bytes.toString('base64')}` };
    } catch (err) {
      return { canceled: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(CHANNELS.fontLoad, async (event, payload: unknown) => {
    guard(event, CHANNELS.fontLoad);
    try {
      const record = validateUserFontRecord51(payload);
      if (!record.contentHash || !/^[0-9a-f]{64}$/.test(record.contentHash)) return null;
      const stored = path.join(fontsDir(), `${record.contentHash}.${record.format}`);
      const bytes = await fs.readFile(stored);
      const hash = createHash('sha256').update(bytes).digest('hex');
      if (hash !== record.contentHash) return null;
      return { dataUrl: `data:${record.mime};base64,${bytes.toString('base64')}` };
    } catch { return null; }
  });

  const openverseItem = (r: Record<string, unknown>) => ({
    id: String(r.id ?? ''), title: String(r.title ?? 'بدون عنوان').slice(0, 200),
    creator: String(r.creator ?? 'غير معروف').slice(0, 120),
    license: String(r.license ?? '').toUpperCase().slice(0, 40),
    licenseUrl: String(r.license_url ?? '').slice(0, 500),
    sourceUrl: String(r.foreign_landing_url ?? '').slice(0, 500),
    imageUrl: String(r.url ?? ''), thumbnailUrl: String(r.thumbnail ?? ''),
    width: Number(r.width) || 0, height: Number(r.height) || 0,
  });
  ipcMain.handle(CHANNELS.openverseSearch, async (event, payload: unknown) => {
    guard(event, CHANNELS.openverseSearch);
    const query = typeof payload === 'string' ? payload.trim().slice(0, 120) : '';
    if (!query) return { results: [], error: 'اكتب كلمة بحث' };
    try {
      const url = 'https://api.openverse.org/v1/images/?q=' + encodeURIComponent(query)
        + '&license_type=all&filter_dead=false&page_size=24';
      const res = await fetch(url, {
        headers: { 'User-Agent': 'YOUS-PRO-Studio/5.1' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) return { results: [], error: `Openverse ردّ بحالة ${res.status}` };
      const json = await res.json() as { results?: Record<string, unknown>[] };
      const results = (json.results ?? []).map(openverseItem)
        .filter((i) => i.id && /^https:\/\//.test(i.imageUrl) && i.license);
      // Thumbnails fetched in main as capped data URLs: renderer CSP
      // stays strict (no external img-src).
      await Promise.all(results.map(async (item) => {
        if (!/^https:\/\//.test(item.thumbnailUrl)) { item.thumbnailUrl = ''; return; }
        try {
          const thumb = await fetch(item.thumbnailUrl, {
            headers: { 'User-Agent': 'YOUS-PRO-Studio/5.1' },
            signal: AbortSignal.timeout(8000),
          });
          const buf = Buffer.from(await thumb.arrayBuffer());
          const type = thumb.headers.get('content-type') ?? 'image/jpeg';
          item.thumbnailUrl = thumb.ok && buf.length > 0 && buf.length <= 512 * 1024
            && /^image\//.test(type)
            ? `data:${type.split(';')[0]};base64,${buf.toString('base64')}` : '';
        } catch { item.thumbnailUrl = ''; }
      }));
      return { results };
    } catch (err) {
      return { results: [], error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle(CHANNELS.openverseImport, async (event, payload: unknown): Promise<ImportResult> => {
    guard(event, CHANNELS.openverseImport);
    const item = openverseItem((payload ?? {}) as Record<string, unknown>);
    // Re-derive trusted fields from the API by id; never trust renderer URLs.
    if (!/^[0-9a-f-]{36}$/i.test(item.id)) {
      return { canceled: false, assets: [], errors: ['معرّف صورة غير صالح'] };
    }
    try {
      const metaRes = await fetch(`https://api.openverse.org/v1/images/${item.id}/`, {
        headers: { 'User-Agent': 'YOUS-PRO-Studio/5.1' },
        signal: AbortSignal.timeout(15000),
      });
      if (!metaRes.ok) throw new Error(`Openverse ردّ بحالة ${metaRes.status}`);
      const trusted = openverseItem(await metaRes.json() as Record<string, unknown>);
      const imgUrl = new URL(trusted.imageUrl);
      if (imgUrl.protocol !== 'https:') throw new Error('رابط الصورة ليس HTTPS');
      const res = await fetch(imgUrl, {
        headers: { 'User-Agent': 'YOUS-PRO-Studio/5.1' },
        signal: AbortSignal.timeout(30000), redirect: 'follow',
      });
      if (!res.ok) throw new Error(`تنزيل الصورة فشل بحالة ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0 || buf.length > 32 * 1024 * 1024) {
        throw new Error('حجم الصورة خارج الحدود المسموحة');
      }
      const ext = (path.extname(imgUrl.pathname).toLowerCase().match(/^\.(png|jpe?g|webp|gif)$/)?.[1]) ?? 'jpg';
      const dir = path.join(app.getPath('userData'), 'openverse');
      await fs.mkdir(dir, { recursive: true });
      const safeTitle = trusted.title.replace(/[^\p{L}\p{N} _-]+/gu, '_').slice(0, 60) || 'openverse';
      const filePath = path.join(dir, `${safeTitle}-${trusted.id.slice(0, 8)}.${ext}`);
      await atomicWriteFile(filePath, buf, 0);
      const asset = await inspectMediaFile(filePath, { ffprobePath: ffprobePath() });
      asset.name = `${trusted.title} — ${trusted.creator} (${trusted.license})`;
      return { canceled: false, assets: [registry.register(asset)], errors: [] };
    } catch (err) {
      return { canceled: false, assets: [],
        errors: [err instanceof Error ? err.message : String(err)] };
    }
  });

  // ---------------------------------------------------------- Phase 4: color/audio
  const assetPathOrThrow = (assetId: string): string => {
    const asset = registry.get(assetId);
    const filePath = registry.pathFor(assetId);
    if (!asset || !filePath) throw new Error('unknown asset id');
    if (asset.state !== 'online') throw new Error(`الوسيط «${asset.name}» غير متصل؛ أعد ربطه أولاً`);
    return filePath;
  };

  ipcMain.handle(CHANNELS.lutImport, async (event) => {
    guard(event, CHANNELS.lutImport);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد LUT (.cube)',
      properties: ['openFile'],
      filters: [{ name: 'Cube LUT', extensions: ['cube'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    const filePath = picked.filePaths[0]!;
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error('ملف LUT أكبر من حد 8MB');
    const text = await fs.readFile(filePath, 'utf8');
    const lut = parseCube(text, path.basename(filePath).replace(/\.cube$/i, ''));
    return { canceled: false, lut, fileName: path.basename(filePath) };
  });

  ipcMain.handle(CHANNELS.audioWaveform, async (event, payload: unknown) => {
    guard(event, CHANNELS.audioWaveform);
    const { assetId, buckets } = parseWaveformRequest(payload);
    const filePath = assetPathOrThrow(assetId);
    const peaks = await waveformPeaks(filePath, buckets, { ffmpegPath: ffmpegPath() });
    const asset = registry.get(assetId)!;
    return { peaks, durationSec: asset.probe.durationSec ?? 0 };
  });

  ipcMain.handle(CHANNELS.audioSpectrogram, async (event, payload: unknown) => {
    guard(event, CHANNELS.audioSpectrogram);
    const { assetId } = parseSpectrogramRequest(payload);
    const filePath = assetPathOrThrow(assetId);
    // Decode at most 120s mono 16kHz — bounded memory, real samples.
    const decoded = await decodeAudioFile(filePath, {
      ffmpegPath: ffmpegPath(), sampleRate: 16000, channels: 1, maxDurationSec: 120,
    });
    const spec = computeSpectrogram53(decoded.samples, decoded.sampleRate, 1024, 512);
    // Downsample to at most 160 columns × 64 log-ish bins for the bridge.
    const maxCols = 160, maxBins = 64;
    const colStep = Math.max(1, Math.floor(spec.columns.length / maxCols));
    const columns: number[][] = [];
    for (let c = 0; c < spec.columns.length; c += colStep) {
      const col = spec.columns[c]!;
      const bins: number[] = [];
      for (let b = 0; b < maxBins; b++) {
        const lo = Math.floor((b / maxBins) ** 2 * col.length);
        const hi = Math.max(lo + 1, Math.floor(((b + 1) / maxBins) ** 2 * col.length));
        let peak = spec.floorDb;
        for (let i = lo; i < Math.min(hi, col.length); i++) peak = Math.max(peak, col[i]!);
        bins.push(Math.round(peak * 10) / 10);
      }
      columns.push(bins);
    }
    return {
      columns, bins: maxBins, sampleRate: decoded.sampleRate, fftSize: spec.fftSize,
      durationSec: decoded.samples.length / decoded.sampleRate, floorDb: spec.floorDb,
    };
  });

  ipcMain.handle(CHANNELS.audioSilence, async (event, payload: unknown) => {
    guard(event, CHANNELS.audioSilence);
    const { assetId, thresholdDb, minDurationSec } = parseSilenceRequest(payload);
    return detectFileSilence(assetPathOrThrow(assetId), thresholdDb, minDurationSec, { ffmpegPath: ffmpegPath() });
  });

  ipcMain.handle(CHANNELS.audioLoudnessMix, async (event, payload: unknown) => {
    guard(event, CHANNELS.audioLoudnessMix);
    const request = parseLoudnessMixRequest(payload);
    const clips: ExportAudioInput[] = request.audio.map((seg) => ({
      ...seg, path: assetPathOrThrow(seg.assetId),
    }));
    const tmpDir = path.join(app.getPath('userData'), 'loudness');
    await fs.mkdir(tmpDir, { recursive: true });
    const mixPath = path.join(tmpDir, `mix-${Date.now()}.wav`);
    try {
      const args = buildMixRenderArgs(clips, request.masterAudio, request.ducking, request.durationSec, mixPath);
      await new Promise<void>((resolve, reject) => {
        const child = spawn(ffmpegPath(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let tail = '';
        child.stderr.on('data', (d: Buffer) => { tail = (tail + d.toString()).slice(-4096); });
        const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('انتهت مهلة قياس الجهارة')); }, 120000);
        child.on('error', (e) => { clearTimeout(timer); reject(e); });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`فشل رندر المزيج للقياس: ${tail.split('\n').filter(Boolean).pop() ?? code}`));
        });
      });
      const decoded = await decodeAudioFile(mixPath, { sampleRate: 48000, channels: 2, ffmpegPath: ffmpegPath() });
      const measured = measureLoudness(decoded.samples, decoded.sampleRate, decoded.channels);
      // Cross-check with ffmpeg loudnorm on the same rendered mix.
      let loudnormIntegrated: number | null = null;
      const ln = spawnSync(ffmpegPath(), [
        '-hide_banner', '-i', mixPath,
        '-af', 'loudnorm=print_format=json', '-f', 'null', '-',
      ], { encoding: 'utf8', timeout: 120000 });
      const parsed = parseLoudnormJson(`${ln.stderr ?? ''}`);
      if (parsed) loudnormIntegrated = parsed.inputI;
      return {
        integratedLufs: measured.integratedLufs,
        momentaryMaxLufs: measured.momentaryMaxLufs,
        shortTermMaxLufs: measured.shortTermMaxLufs,
        truePeakDb: measured.truePeakDb,
        loudnormIntegratedLufs: loudnormIntegrated,
      };
    } finally {
      await fs.rm(mixPath, { force: true }).catch(() => undefined);
    }
  });

  ipcMain.handle(CHANNELS.recordPrepare, async (event) => {
    guard(event, CHANNELS.recordPrepare);
    micAllowedUntil = Date.now() + 30000;
    return true;
  });

  ipcMain.handle(CHANNELS.recordSave, async (event, payload: unknown) => {
    guard(event, CHANNELS.recordSave);
    const { wav, name } = parseRecording(payload);
    const dir = path.join(app.getPath('userData'), 'recordings');
    await fs.mkdir(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filePath = path.join(dir, `${name}-${stamp}.wav`);
    await atomicWriteFile(filePath, Buffer.from(wav), 0);
    const asset = registry.register(await inspectMediaFile(filePath, { ffprobePath: ffprobePath() }));
    return { asset };
  });


  // ---------------------------------------------------------- Phase 5: motion/captions
  const runMotion = async (
    event: Electron.IpcMainInvokeEvent, payload: unknown, kind: 'track' | 'stabilize',
  ) => {
    const request = parseMotionRequest(payload, kind === 'track');
    const asset = registry.get(request.assetId);
    const filePath = assetPathOrThrow(request.assetId);
    if (!asset || asset.kind !== 'video') throw new Error('تحليل الحركة يحتاج مقطع فيديو');
    const srcW = asset.probe.width ?? 0;
    const srcH = asset.probe.height ?? 0;
    if (srcW < 16 || srcH < 16) throw new Error('أبعاد الفيديو غير معروفة للتحليل');
    if (motionControllers.has(request.jobId)) throw new Error('مهمة حركة بنفس المعرّف تعمل');
    const controller = new AbortController();
    motionControllers.set(request.jobId, controller);
    const control = {
      ffmpegPath: ffmpegPath(),
      signal: controller.signal,
      onProgress: (progress: number, stage: string) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send(EVENT_CHANNELS.motionUpdate,
            { jobId: request.jobId, progress, stage });
        }
      },
    };
    try {
      return kind === 'track'
        ? await runTrackingJob(filePath, srcW, srcH, request, control)
        : await runStabilizeJob(filePath, srcW, srcH, request, control);
    } finally {
      motionControllers.delete(request.jobId);
    }
  };

  ipcMain.handle(CHANNELS.motionTrack, async (event, payload: unknown) => {
    guard(event, CHANNELS.motionTrack);
    return runMotion(event, payload, 'track');
  });

  ipcMain.handle(CHANNELS.motionStabilize, async (event, payload: unknown) => {
    guard(event, CHANNELS.motionStabilize);
    return runMotion(event, payload, 'stabilize');
  });

  ipcMain.handle(CHANNELS.motionCancel, async (event, payload: unknown) => {
    guard(event, CHANNELS.motionCancel);
    const controller = motionControllers.get(parseJobId(payload));
    if (!controller) return false;
    controller.abort();
    return true;
  });

  ipcMain.handle(CHANNELS.captionImport, async (event) => {
    guard(event, CHANNELS.captionImport);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد كابشن (SRT/VTT)',
      properties: ['openFile'],
      filters: [{ name: 'Subtitles', extensions: ['srt', 'vtt'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    const filePath = picked.filePaths[0]!;
    const stat = await fs.stat(filePath);
    if (!stat.isFile() || stat.size > CAPTION_LIMITS.maxInputLength) {
      throw new Error('ملف الكابشن أكبر من الحد المسموح');
    }
    const text = await fs.readFile(filePath, 'utf8');
    const ext = path.extname(filePath).toLowerCase();
    const format = ext === '.vtt' ? 'vtt' as const : 'srt' as const;
    const cues = format === 'vtt' ? parseVtt(text) : parseSrt(text);
    return { canceled: false, cues, format, fileName: path.basename(filePath) };
  });

  ipcMain.handle(CHANNELS.captionExport, async (event, payload: unknown) => {
    guard(event, CHANNELS.captionExport);
    const request = parseCaptionExportRequest(payload);
    const content = request.format === 'vtt'
      ? formatVtt(request.cues) : formatSrt(request.cues);
    let target: string;
    if (GOLDEN_DIR) {
      target = path.join(GOLDEN_DIR, `captions.${request.format}`);
    } else {
      const picked = await dialog.showSaveDialog(mainWindow!, {
        title: 'تصدير كابشن',
        defaultPath: `${request.suggestedName}.${request.format}`,
        filters: [{ name: request.format.toUpperCase(), extensions: [request.format] }],
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      target = picked.filePath.endsWith(`.${request.format}`)
        ? picked.filePath : `${picked.filePath}.${request.format}`;
    }
    await atomicWriteFile(target, Buffer.from(content, 'utf8'), 0);
    return { canceled: false, fileName: path.basename(target) };
  });

  // ------------------------------------------------- Phase 6: settings etc.
  // Preferences live in userData/preferences.json (settingsStore). Every
  // payload is strictly validated; destinations come from main dialogs.
  const proxyCacheDir = () => path.join(app.getPath('userData'), 'proxies');
  // Analysis cache: motion/audio analysis artifacts + loudness temp mixes.
  const analysisCacheDirs = () => [
    path.join(app.getPath('userData'), 'analysis'),
    path.join(app.getPath('userData'), 'loudness'),
  ];
  const diagnosticsContext = () => ({
    appVersion: app.getVersion(),
    proxyDir: proxyCacheDir(),
    analysisDir: analysisCacheDirs(),
    tools: ffmpegStatus ? {
      ffmpeg: {
        available: ffmpegStatus.source !== 'missing',
        version: ffmpegStatus.version, source: ffmpegStatus.source,
      },
      ffprobe: {
        available: ffmpegStatus.source !== 'missing',
        version: ffmpegStatus.ffprobeVersion, source: ffmpegStatus.source,
      },
    } : undefined,
  });

  ipcMain.handle(CHANNELS.settingsGet, async (event) => {
    guard(event, CHANNELS.settingsGet);
    return settingsStore.load();
  });

  ipcMain.handle(CHANNELS.settingsSet, async (event, payload: unknown) => {
    guard(event, CHANNELS.settingsSet);
    return settingsStore.save(parsePreferencesPayload(payload));
  });

  ipcMain.handle(CHANNELS.settingsImport, async (event) => {
    guard(event, CHANNELS.settingsImport);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد إعدادات YOUS-PRO (JSON)',
      properties: ['openFile'],
      filters: [{ name: 'YOUS-PRO Settings', extensions: ['json'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { canceled: true };
    const preferences = await settingsStore.importFromFile(picked.filePaths[0]!);
    return {
      canceled: false, preferences,
      fileName: path.basename(picked.filePaths[0]!),
    };
  });

  ipcMain.handle(CHANNELS.settingsExport, async (event, payload: unknown) => {
    guard(event, CHANNELS.settingsExport);
    const preferences = parsePreferencesPayload(payload);
    const picked = await dialog.showSaveDialog(mainWindow!, {
      title: 'تصدير إعدادات YOUS-PRO (JSON)',
      defaultPath: 'yous-pro-settings.json',
      filters: [{ name: 'YOUS-PRO Settings', extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePath) return { canceled: true };
    const target = picked.filePath.endsWith('.json')
      ? picked.filePath : `${picked.filePath}.json`;
    await settingsStore.exportToFile(target, preferences);
    return { canceled: false, fileName: path.basename(target) };
  });

  ipcMain.handle(CHANNELS.settingsCacheStats, async (event) => {
    guard(event, CHANNELS.settingsCacheStats);
    return collectCacheStats(proxyCacheDir(), analysisCacheDirs());
  });

  ipcMain.handle(CHANNELS.settingsCacheClear, async (event, payload: unknown) => {
    guard(event, CHANNELS.settingsCacheClear);
    const target = parseCacheClearTarget(payload);
    let removedFiles = 0;
    if (target === 'proxy' || target === 'all') {
      // ProxyManager protects queued/running jobs from deletion.
      removedFiles += await proxyManager.clearCache();
    }
    if (target === 'analysis' || target === 'all') {
      for (const dir of analysisCacheDirs()) {
        removedFiles += await clearDirContents(dir);
      }
    }
    return {
      removedFiles,
      stats: await collectCacheStats(proxyCacheDir(), analysisCacheDirs()),
    };
  });

  ipcMain.handle(CHANNELS.diagnosticsGet, async (event) => {
    guard(event, CHANNELS.diagnosticsGet);
    return collectDiagnostics(diagnosticsContext());
  });

  ipcMain.handle(CHANNELS.diagnosticsExportLog, async (event, payload: unknown) => {
    guard(event, CHANNELS.diagnosticsExportLog);
    const lines = parseDiagnosticLines(payload);
    const info = await collectDiagnostics(diagnosticsContext());
    const text = renderDiagnosticLog(info, lines);
    let target: string;
    if (GOLDEN_DIR) {
      target = path.join(GOLDEN_DIR, 'diagnostics.log');
    } else {
      const picked = await dialog.showSaveDialog(mainWindow!, {
        title: 'تصدير سجل تشخيص منقّح',
        defaultPath: 'yous-pro-diagnostics.log',
        filters: [{ name: 'Diagnostic Log', extensions: ['log', 'txt'] }],
      });
      if (picked.canceled || !picked.filePath) return { canceled: true };
      target = /\.(log|txt)$/.test(picked.filePath)
        ? picked.filePath : `${picked.filePath}.log`;
    }
    await atomicWriteFile(target, Buffer.from(text, 'utf8'), 0);
    return { canceled: false, fileName: path.basename(target) };
  });

  // ---------------------------------------------------------- 5.2 ffmpeg/transcription
  ipcMain.handle(CHANNELS.ffmpeg52Status, async (event) => {
    guard(event, CHANNELS.ffmpeg52Status);
    return ffmpeg52Status();
  });

  ipcMain.handle(CHANNELS.ffmpeg52Pick, async (event) => {
    guard(event, CHANNELS.ffmpeg52Pick);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'اختيار ملف FFmpeg المخصص',
      properties: ['openFile'],
      filters: process.platform === 'win32'
        ? [{ name: 'FFmpeg', extensions: ['exe'] }]
        : [{ name: 'FFmpeg', extensions: ['*'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true, status: ffmpeg52Status() };
    }
    const candidate = picked.filePaths[0]!;
    const probe = await probeCustomFfmpeg(candidate);
    if (!probe.ok || !probe.ffmpegPath) throw new Error(probe.messageAr);
    customFfmpegPath = probe.ffmpegPath;
    await customFfmpegStore.save(customFfmpegPath);
    await refreshFfmpegRuntime();
    return { canceled: false, status: ffmpeg52Status() };
  });

  ipcMain.handle(CHANNELS.ffmpeg52Clear, async (event) => {
    guard(event, CHANNELS.ffmpeg52Clear);
    customFfmpegPath = null;
    await customFfmpegStore.clear();
    await refreshFfmpegRuntime();
    return ffmpeg52Status();
  });

  ipcMain.handle(CHANNELS.transcriptionStatus, async (event) => {
    guard(event, CHANNELS.transcriptionStatus);
    return transcriptionStatus();
  });

  ipcMain.handle(CHANNELS.transcriptionDownload, async (event, payload: unknown) => {
    guard(event, CHANNELS.transcriptionDownload);
    const modelId = parseTranscriptionModelId(payload);
    if (!transcriptionService) await refreshTranscriptionService();
    if (transcriptionDownloadController) throw new Error('تنزيل نموذج آخر جارٍ بالفعل');
    const controller = new AbortController();
    transcriptionDownloadController = controller;
    try {
      await transcriptionService!.downloadModel(modelId, {
        signal: controller.signal,
        onProgress: (progress) => mainWindow?.webContents.send(
          EVENT_CHANNELS.transcriptionProgress, {
            kind: 'download', modelId,
            receivedBytes: progress.receivedBytes,
            totalBytes: progress.totalBytes,
            messageAr: 'جارٍ تنزيل نموذج التفريغ…',
          }),
      });
    } finally {
      if (transcriptionDownloadController === controller) {
        transcriptionDownloadController = null;
      }
    }
    return transcriptionStatus();
  });

  ipcMain.handle(CHANNELS.transcriptionDownloadCancel, async (event) => {
    guard(event, CHANNELS.transcriptionDownloadCancel);
    if (!transcriptionDownloadController) return false;
    transcriptionDownloadController.abort();
    return true;
  });

  ipcMain.handle(CHANNELS.transcriptionImport, async (event, payload: unknown) => {
    guard(event, CHANNELS.transcriptionImport);
    const modelId = parseTranscriptionModelId(payload);
    const picked = await dialog.showOpenDialog(mainWindow!, {
      title: 'استيراد نموذج تفريغ ggml',
      properties: ['openFile'],
      filters: [{ name: 'Whisper ggml model', extensions: ['bin'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true, status: await transcriptionStatus() };
    }
    if (!transcriptionService) await refreshTranscriptionService();
    await transcriptionService!.importModel(modelId, picked.filePaths[0]!);
    return { canceled: false, status: await transcriptionStatus() };
  });

  ipcMain.handle(CHANNELS.transcriptionDelete, async (event, payload: unknown) => {
    guard(event, CHANNELS.transcriptionDelete);
    const modelId = parseTranscriptionModelId(payload);
    if (!transcriptionService) await refreshTranscriptionService();
    await transcriptionService!.deleteModel(modelId);
    return transcriptionStatus();
  });

  ipcMain.handle(CHANNELS.transcriptionRun, async (event, payload: unknown) => {
    guard(event, CHANNELS.transcriptionRun);
    const request = parseTranscriptionRunRequest(payload);
    if (!whisperStatus?.available || !transcriptionService) {
      throw new Error(whisperStatus?.messageAr
        ?? 'محرك التفريغ المحلي غير مضمّن في هذه النسخة بعد');
    }
    const asset = registry.get(request.assetId);
    const filePath = registry.pathFor(request.assetId);
    if (!asset || !filePath) throw new Error('unknown asset id');
    if (asset.state !== 'online') {
      throw new Error(`الوسيط «${asset.name}» غير متصل؛ أعد ربطه أولاً`);
    }
    if (transcriptionRunController) throw new Error('تفريغ آخر جارٍ بالفعل');
    const controller = new AbortController();
    transcriptionRunController = controller;
    const started = Date.now();
    try {
      mainWindow?.webContents.send(EVENT_CHANNELS.transcriptionProgress, {
        kind: 'run', modelId: request.modelId,
        messageAr: 'جارٍ التفريغ المحلي…',
      });
      const result = await transcriptionService.transcribe({
        inputPath: filePath,
        modelId: request.modelId,
        options: { language: request.language, offsetMs: request.offsetMs },
        signal: controller.signal,
      });
      return {
        cues: result.cues, language: result.language,
        durationMs: Date.now() - started,
      };
    } finally {
      if (transcriptionRunController === controller) transcriptionRunController = null;
    }
  });

  ipcMain.handle(CHANNELS.transcriptionCancel, async (event) => {
    guard(event, CHANNELS.transcriptionCancel);
    if (!transcriptionRunController) return false;
    transcriptionRunController.abort();
    return true;
  });

  ipcMain.handle(CHANNELS.updateStatus, async (event) => {
    guard(event, CHANNELS.updateStatus);
    return updateStatus();
  });

  ipcMain.on(CHANNELS.appSetDirty, (event, payload: unknown) => {
    try {
      guard(event, CHANNELS.appSetDirty);
      rendererDirty = parseBoolean(payload);
    } catch { /* untrusted dirty flags are ignored */ }
  });

  ipcMain.on(CHANNELS.appConfirmClose, (event) => {
    try { guard(event, CHANNELS.appConfirmClose); } catch { return; }
    forceClose = true;
    mainWindow?.close();
  });
}

function serveAppFile(url: URL): Promise<Response> {
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (rel === '' || rel === 'renderer' || rel === 'renderer/') rel = 'renderer/index.html';
  const resolved = path.resolve(WEB_ROOT, rel);
  if (!resolved.startsWith(path.resolve(WEB_ROOT) + path.sep)) {
    return Promise.resolve(new Response('forbidden', { status: 403 }));
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = ext === '.html' ? 'text/html; charset=utf-8'
    : ext === '.js' ? 'text/javascript; charset=utf-8'
    : ext === '.css' ? 'text/css; charset=utf-8'
    : ext === '.png' ? 'image/png'
    : ext === '.woff2' ? 'font/woff2'
    : ext === '.txt' ? 'text/plain; charset=utf-8'
    : null;
  if (!mime) return Promise.resolve(new Response('forbidden type', { status: 403 }));
  return fs.readFile(resolved).then(
    (data) => new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'content-type': mime,
        'content-security-policy': CONTENT_SECURITY_POLICY,
        'x-content-type-options': 'nosniff',
      },
    }),
    () => new Response('not found', { status: 404 }),
  );
}

async function serveMedia(request: Request, url: URL): Promise<Response> {
  const assetId = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) return new Response('bad asset id', { status: 400 });
  let filePath = registry.pathFor(assetId);
  if (url.searchParams.get('proxy') === '1') {
    const asset = registry.get(assetId);
    const proxyPath = asset && proxyManager
      ? proxyManager.pathFor({
          assetId, path: filePath ?? '', contentHash: asset.contentHash, kind: asset.kind,
        })
      : null;
    if (!proxyPath) return new Response('proxy not ready', { status: 404 });
    filePath = proxyPath;
  }
  if (!filePath) return new Response('unknown asset', { status: 404 });
  let size: number;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) return new Response('not a file', { status: 404 });
    size = stat.size;
  } catch {
    return new Response('asset offline', { status: 404 });
  }
  const mime = mimeForPath(filePath);
  const range = parseRangeHeader(request.headers.get('range'), size);
  if (request.headers.get('range') && !range) {
    return new Response('range not satisfiable', { status: 416, headers: { 'content-range': `bytes */${size}` } });
  }
  if (range) {
    const stream = createReadStream(filePath, { start: range.start, end: range.end });
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        'content-type': mime,
        'content-length': String(range.end - range.start + 1),
        'content-range': `bytes ${range.start}-${range.end}/${size}`,
        'accept-ranges': 'bytes',
        'access-control-allow-origin': '*',
      },
    });
  }
  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'content-type': mime, 'content-length': String(size), 'accept-ranges': 'bytes',
      'access-control-allow-origin': '*',
    },
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: !SMOKE,
    backgroundColor: '#14161a',
    title: `YOUS-PRO Studio ${APP_VERSION}`,
    webPreferences: {
      ...SECURITY_PREFERENCES,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) event.preventDefault();
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.on('close', (event) => {
    if (forceClose || !rendererDirty || SMOKE) return;
    event.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['حفظ وإغلاق', 'إغلاق دون حفظ', 'إلغاء'],
      defaultId: 0,
      cancelId: 2,
      title: 'تغييرات غير محفوظة',
      message: 'يوجد تغييرات غير محفوظة في المشروع.',
    });
    if (choice === 1) {
      forceClose = true;
      win.close();
    } else if (choice === 0) {
      win.webContents.send('app:request-save-and-close');
    }
  });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  void win.loadURL(SMOKE ? 'app://app/renderer/index.html?smoke=1' : 'app://app/renderer/index.html');
  return win;
}

async function runSmoke(win: BrowserWindow): Promise<void> {
  const consoleErrors: string[] = [];
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) consoleErrors.push(message);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('smoke load timeout')), 30000);
      win.webContents.once('did-finish-load', () => { clearTimeout(timer); resolve(); });
      win.webContents.once('did-fail-load', (_e, code, desc) => {
        clearTimeout(timer);
        reject(new Error(`did-fail-load ${code} ${desc}`));
      });
    });
    // Give the renderer a tick to build its UI.
    await new Promise((r) => setTimeout(r, 500));
    const report = await win.webContents.executeJavaScript(`(async () => {
      const recovery = window.yous ? await window.yous.listRecovery() : null;
      const click = (id) => { const b = document.getElementById(id); if (b) b.click(); return Boolean(b); };
      const interactions = {};
      interactions.addAdjustment = click('btn-add-adjustment');
      interactions.inspectorInputsAfterAdd = document.querySelectorAll('#inspector-body input, #inspector-body select').length;
      interactions.undoLabelAfterAdd = document.getElementById('btn-undo')?.textContent ?? '';
      interactions.undo = click('btn-undo');
      interactions.redoLabelAfterUndo = document.getElementById('btn-redo')?.textContent ?? '';
      interactions.redo = click('btn-redo');
      interactions.addCaption = click('btn-add-caption');
      interactions.nextFrame = click('btn-next-frame');
      interactions.timecodeAfterNext = document.getElementById('timecode')?.textContent ?? '';
      interactions.status = document.getElementById('status')?.textContent ?? '';
      // Phase 2 UI: export drawer, preview tools, loop, safe area, quality.
      interactions.exportOpen = click('btn-export-open');
      interactions.exportPanelVisible = !document.getElementById('export-panel')?.hidden;
      interactions.exportControls = document.querySelectorAll('#export-controls select, #export-controls input, #export-controls button').length;
      interactions.exportClose = click('btn-export-close');
      interactions.exportPanelHiddenAfterClose = document.getElementById('export-panel')?.hidden === true;
      interactions.loopToggle = click('btn-loop');
      interactions.loopActive = document.getElementById('btn-loop')?.classList.contains('active') === true;
      interactions.safeAreaToggle = click('btn-safe-area');
      interactions.safeAreaVisible = document.getElementById('safe-area-canvas')?.hidden === false;
      const quality = document.getElementById('preview-quality');
      if (quality) { quality.value = '0.25'; quality.dispatchEvent(new Event('change')); }
      interactions.qualityValue = quality?.value ?? '';
      interactions.backendLabel = document.getElementById('preview-backend')?.textContent ?? '';
      interactions.programCanvas = Boolean(document.getElementById('program-canvas'));
      interactions.snapshotButton = Boolean(document.getElementById('btn-snapshot'));
      interactions.proxyToggle = Boolean(document.getElementById('chk-use-proxy'));
      // Phase 3 library: shapes catalog, text, templates, transitions.
      const clickTab = (name) => {
        const b = document.querySelector('.lib-tab[data-lib="' + name + '"]');
        if (b) b.click();
        return Boolean(b);
      };
      interactions.shapesTab = clickTab('shapes');
      interactions.shapeCells = document.querySelectorAll('.shape-cell').length;
      const firstShape = document.querySelector('.shape-cell');
      if (firstShape) firstShape.click();
      interactions.shapeAddedUndo = document.getElementById('btn-undo')?.textContent ?? '';
      interactions.textTab = clickTab('text');
      interactions.textCards = document.querySelectorAll('#library-list .lib-card').length;
      const firstText = document.querySelector('#library-list .lib-card');
      if (firstText) firstText.click();
      interactions.templatesTab = clickTab('templates');
      interactions.templateCards = document.querySelectorAll('#library-list .lib-card').length;
      const firstTemplate = document.querySelector('#library-list .lib-card');
      if (firstTemplate) firstTemplate.click();
      interactions.transitionsTab = clickTab('transitions51');
      interactions.transitionCards = document.querySelectorAll('#library-list .lib-card').length;
      interactions.mediaTab = clickTab('media');
      // Phase 4 panels: open color, edit a grade slider, undo; open audio.
      interactions.addAdjustment2 = click('btn-add-adjustment');
      interactions.colorOpen = click('btn-color-open');
      interactions.colorPanelVisible = !document.getElementById('color-panel')?.hidden;
      interactions.colorControls = document.querySelectorAll('#color-panel-body input, #color-panel-body button, #color-panel-body select').length;
      interactions.scopeCanvas = Boolean(document.querySelector('#color-panel-body .scope-canvas'));
      interactions.wheels = document.querySelectorAll('#color-panel-body .wheel').length;
      const gradeSlider = document.querySelector('#color-panel-body input[type="range"]');
      if (gradeSlider) {
        gradeSlider.value = '1';
        gradeSlider.dispatchEvent(new Event('input'));
      }
      interactions.gradeUndoLabel = document.getElementById('btn-undo')?.textContent ?? '';
      interactions.gradeUndo = click('btn-undo');
      interactions.colorClose = click('btn-color-close');
      interactions.audioOpen = click('btn-audio-open');
      interactions.audioPanelVisible = !document.getElementById('audio-panel')?.hidden;
      interactions.mixerCols = document.querySelectorAll('#audio-panel-body .mixer-col').length;
      interactions.audioControls = document.querySelectorAll('#audio-panel-body input, #audio-panel-body button, #audio-panel-body select').length;
      interactions.eqCanvases = document.querySelectorAll('#audio-panel-body .eq-canvas').length;
      interactions.audioClose = click('btn-audio-close');
      // Phase 5 panels: motion (add keyframe + undo), captions (add cue).
      interactions.motionOpen = click('btn-motion-open');
      interactions.motionPanelVisible = !document.getElementById('motion-panel')?.hidden;
      interactions.motionControls = document.querySelectorAll('#motion-panel-body input, #motion-panel-body button, #motion-panel-body select, #motion-panel-body canvas').length;
      const kfButton = [...document.querySelectorAll('#motion-panel-body button')]
        .find((b) => b.textContent.includes('إضافة عند المؤشر'));
      if (kfButton) kfButton.click();
      interactions.keyframeUndoLabel = document.getElementById('btn-undo')?.textContent ?? '';
      interactions.keyframeUndo = click('btn-undo');
      interactions.motionClose = click('btn-motion-close');
      interactions.captionsOpen = click('btn-captions-open');
      interactions.captionsPanelVisible = !document.getElementById('captions-panel')?.hidden;
      const cueButton = [...document.querySelectorAll('#captions-panel-body button')]
        .find((b) => b.textContent.includes('cue عند المؤشر'));
      if (cueButton) cueButton.click();
      interactions.cueRows = document.querySelectorAll('#captions-panel-body .cue-row').length;
      interactions.captionsClose = click('btn-captions-close');
      // Phase 6: workspaces, command palette, settings, accessibility scan.
      const wsButtons = [...document.querySelectorAll('#workspace-bar button')];
      interactions.workspaceButtons = wsButtons.length;
      const colorWs = wsButtons.find((b) => b.textContent.trim() === 'لون');
      if (colorWs) colorWs.click();
      interactions.colorWorkspaceActive = [...document.querySelectorAll('#workspace-bar button')]
        .some((b) => b.textContent.trim() === 'لون' && b.getAttribute('aria-pressed') === 'true');
      const editWs = [...document.querySelectorAll('#workspace-bar button')]
        .find((b) => b.textContent.trim() === 'مونتاج');
      if (editWs) editWs.click();
      interactions.paletteOpen = click('btn-palette-open');
      const paletteInput = document.getElementById('palette-input');
      interactions.paletteVisible = Boolean(paletteInput && paletteInput.offsetParent !== null);
      if (paletteInput) {
        paletteInput.value = 'حفظ';
        paletteInput.dispatchEvent(new Event('input', { bubbles: true }));
      }
      interactions.paletteResults = document.querySelectorAll('#palette-list [role="option"]').length;
      if (paletteInput) {
        paletteInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      interactions.settingsOpen = click('btn-settings-open');
      interactions.settingsVisible = !document.getElementById('settings-panel')?.hidden;
      interactions.settingsControls = document.querySelectorAll(
        '#settings-panel-body input, #settings-panel-body button, #settings-panel-body select').length;
      interactions.settingsClose = click('btn-settings-close');
      interactions.unnamedInteractive = [...document.querySelectorAll('button, input, select, [role="slider"]')]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => !(el.getAttribute('aria-label') || el.textContent.trim()
          || el.getAttribute('title') || el.closest('label')?.textContent.trim()
          || el.id && document.querySelector('label[for="' + el.id + '"]')))
        .length;
      interactions.unnamedList = [...document.querySelectorAll('button, input, select, [role="slider"]')]
        .filter((el) => el.offsetParent !== null)
        .filter((el) => !(el.getAttribute('aria-label') || el.textContent.trim()
          || el.getAttribute('title') || el.closest('label')?.textContent.trim()
          || el.id && document.querySelector('label[for="' + el.id + '"]')))
        .map((el) => el.tagName + '#' + el.id + '.' + el.className + '[' + (el.getAttribute('type') || '') + ']');
      interactions.liveRegion = Boolean(document.querySelector('[aria-live]'));
      interactions.guidesToggle = click('btn-guides');
      interactions.guidesActive = document.getElementById('btn-guides')?.getAttribute('aria-pressed') === 'true';
      interactions.guidesOff = click('btn-guides');
      interactions.chapterMarker = click('btn-chapter-marker');
      interactions.chaptersOpen = click('btn-chapters');
      interactions.chaptersDialog = Boolean(document.querySelector('.chapters-dialog, [role="dialog"]'));
      const proxies = window.yous ? await window.yous.listProxies() : null;
      const exportsList = window.yous ? await window.yous.listExports() : null;
      interactions.proxiesIsArray = Array.isArray(proxies);
      interactions.exportsIsArray = Array.isArray(exportsList);
      return {
        interactions,
        title: document.title,
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
        buttons: document.querySelectorAll('button').length,
        canvases: document.querySelectorAll('canvas').length,
        hasYousApi: typeof window.yous === 'object',
        yousKeys: window.yous ? Object.keys(window.yous).sort() : [],
        nodeLeak: typeof window.require !== 'undefined' || typeof window.process !== 'undefined',
        recoveryIsArray: Array.isArray(recovery),
        bodyTextSample: document.body.innerText.slice(0, 200),
      };
    })()`) as Record<string, unknown>;
    const interactions = report.interactions as Record<string, unknown>;
    const ok = report.hasYousApi === true && report.nodeLeak === false
      && (report.buttons as number) > 5 && (report.canvases as number) >= 1
      && report.recoveryIsArray === true
      && interactions.addAdjustment === true
      && (interactions.inspectorInputsAfterAdd as number) > 3
      && String(interactions.undoLabelAfterAdd).includes('تراجع:')
      && String(interactions.redoLabelAfterUndo).includes('إعادة:')
      && interactions.exportPanelVisible === true
      && (interactions.exportControls as number) >= 6
      && interactions.exportPanelHiddenAfterClose === true
      && interactions.loopActive === true
      && interactions.safeAreaVisible === true
      && interactions.programCanvas === true
      && interactions.snapshotButton === true
      && interactions.proxyToggle === true
      && interactions.shapeCells === 137
      && String(interactions.shapeAddedUndo).includes('تراجع:')
      && (interactions.textCards as number) >= 4
      && (interactions.templateCards as number) >= 8
      && (interactions.transitionCards as number) >= 6
      && interactions.colorPanelVisible === true
      && (interactions.colorControls as number) > 20
      && interactions.scopeCanvas === true
      && interactions.wheels === 3
      && String(interactions.gradeUndoLabel).includes('تراجع:')
      && interactions.audioPanelVisible === true
      && (interactions.mixerCols as number) >= 3
      && (interactions.audioControls as number) > 30
      && (interactions.eqCanvases as number) >= 3
      && interactions.motionPanelVisible === true
      && (interactions.motionControls as number) > 10
      && String(interactions.keyframeUndoLabel).includes('كي فريم')
      && interactions.captionsPanelVisible === true
      && (interactions.cueRows as number) >= 1
      && (interactions.workspaceButtons as number) >= 8
      && interactions.colorWorkspaceActive === true
      && interactions.paletteVisible === true
      && (interactions.paletteResults as number) >= 1
      && interactions.settingsVisible === true
      && (interactions.settingsControls as number) > 10
      && interactions.liveRegion === true
      && interactions.unnamedInteractive === 0
      && interactions.guidesActive === true
      && interactions.proxiesIsArray === true
      && interactions.exportsIsArray === true
      && String(interactions.backendLabel).length > 0
      && consoleErrors.length === 0;
    report.consoleErrors = consoleErrors;
    console.log(`YOUS_SMOKE ${JSON.stringify({ ok, ...report })}`);
    if (process.env.YOUS_59_DIR) {
      const dir59 = process.env.YOUS_59_DIR;
      await fs.mkdir(dir59, { recursive: true });
      const report59 = await win.webContents.executeJavaScript(
        'window.__yousTest.run59()') as Record<string, unknown>;
      await win.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      win.webContents.invalidate();
      win.hide();
      await new Promise((r) => setTimeout(r, 150));
      win.show();
      win.focus();
      await win.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      await new Promise((r) => setTimeout(r, 500));
      const shot = await win.webContents.capturePage();
      await fs.writeFile(path.join(dir59, 'blending-options.png'), shot.toPNG());
      await fs.writeFile(path.join(dir59, 'transform-handles.png'), shot.toPNG());
      console.log(`YOUS_59 ${JSON.stringify(report59)}`);
      app.exit(ok && report59.ok === true ? 0 : 1);
      return;
    }
    if (GOLDEN_DIR) {
      const golden = await runGolden(win);
      console.log(`YOUS_GOLDEN ${JSON.stringify(golden)}`);
      const golden3 = await runGoldenPhase3(win);
      console.log(`YOUS_GOLDEN3 ${JSON.stringify(golden3)}`);
      const golden4 = await runGoldenPhase4(win);
      console.log(`YOUS_GOLDEN4 ${JSON.stringify(golden4)}`);
      const golden5 = await runGoldenPhase5(win);
      console.log(`YOUS_GOLDEN5 ${JSON.stringify(golden5)}`);
      const golden6 = await runGoldenPhase6(win);
      console.log(`YOUS_GOLDEN6 ${JSON.stringify(golden6)}`);
      const golden51 = await runGolden51(win);
      console.log(`YOUS_GOLDEN51 ${JSON.stringify(golden51)}`);
      const golden52 = await runGolden52(win);
      console.log(`YOUS_GOLDEN52 ${JSON.stringify(golden52)}`);
      const golden56 = await runGolden56(win);
      console.log(`YOUS_GOLDEN56 ${JSON.stringify(golden56)}`);
      console.log(`YOUS_FFMPEG ${JSON.stringify({
        source: ffmpegStatus?.source, version: ffmpegStatus?.version,
        license: ffmpegStatus?.license, capabilitiesOk: ffmpegStatus?.capabilities.ok,
      })}`);
      app.exit(ok && golden.ok === true && golden3.ok === true
        && golden4.ok === true && golden5.ok === true && golden6.ok === true
        && golden51.ok === true && golden52.ok === true && golden56.ok === true ? 0 : 1);
      return;
    }
    app.exit(ok ? 0 : 1);
  } catch (err) {
    console.log(`YOUS_SMOKE ${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })}`);
    app.exit(1);
  }
}


/**
 * Golden-frame test (smoke only, YOUS_GOLDEN_DIR set by the test harness):
 * generate known-color fixtures with ffmpeg, register them in main, let the
 * renderer build a layered scene, draw the program frame, read its pixels,
 * export through the real streaming path, then verify the file here with
 * ffmpeg/ffprobe and compare the exported center pixel to the preview one.
 */
async function runGolden(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const redPath = path.join(GOLDEN_DIR, 'red.png');
    const bluePath = path.join(GOLDEN_DIR, 'blue.png');
    const tonePath = path.join(GOLDEN_DIR, 'tone.wav');
    const gen = (args: string[]) => {
      const r = spawnSync(ffmpegPath(), args, { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg fixture failed: ${r.stderr?.slice(0, 300)}`);
    };
    gen(['-y', '-f', 'lavfi', '-i', 'color=c=red:size=64x64', '-frames:v', '1', redPath]);
    gen(['-y', '-f', 'lavfi', '-i', 'color=c=blue:size=64x64', '-frames:v', '1', bluePath]);
    gen(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'pcm_s16le', tonePath]);
    const assets = [];
    for (const file of [redPath, bluePath, tonePath]) {
      const asset = await inspectMediaFile(file, { ffprobePath: ffprobePath() });
      assets.push(registry.register(asset));
    }
    const result = await win.webContents.executeJavaScript(
      `window.__yousTest.runGolden(${JSON.stringify(assets)})`,
    ) as Record<string, unknown>;
    // Extract the exported center pixel with ffmpeg (raw RGB24, frame 5).
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const extract = spawnSync(ffmpegPath(), [
      '-v', 'error', '-ss', '0.5', '-i', exportPath,
      '-vf', 'crop=2:2:31:31', '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
    const exportedPixel = extract.status === 0 && extract.stdout.length >= 3
      ? [extract.stdout[0], extract.stdout[1], extract.stdout[2]]
      : null;
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const previewPixel = result.previewPixel as number[] | null;
    const tolerance = 16;
    const pixelMatch = Boolean(previewPixel && exportedPixel
      && previewPixel.every((v, i) => Math.abs(v - exportedPixel[i]!) <= tolerance));
    const expectedPixel = result.expectedPixel as number[] | null;
    const expectedMatch = Boolean(previewPixel && expectedPixel
      && previewPixel.every((v, i) => Math.abs(v - expectedPixel[i]!) <= tolerance));
    const ok = result.ok === true && pixelMatch && expectedMatch
      && streams.some((st) => st.codec_type === 'video')
      && streams.some((st) => st.codec_type === 'audio');
    return {
      ...result, ok, exportedPixel, pixelMatch, expectedMatch, tolerance,
      streams: streams.map((st) => ({
        type: st.codec_type, codec: st.codec_name,
        width: st.width, height: st.height,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
}
app.on('second-instance', (_event, argv) => {
  const filePath = projectPathFromArgv(argv);
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
  if (filePath) void openExternalProject(filePath);
});
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  if (filePath.toLowerCase().endsWith('.youspro')) {
    void openExternalProject(path.resolve(filePath));
  }
});

app.whenReady().then(async () => {
  customFfmpegStore = new CustomFfmpegStore(app.getPath('userData'));
  customFfmpegPath = await customFfmpegStore.load();
  ffmpegStatus = await resolveFfmpegRuntime({
    resourcesPath: process.resourcesPath, appPath: app.getAppPath(),
    customPath: customFfmpegPath,
  });
  recovery = new RecoveryStore(path.join(app.getPath('userData'), 'recovery'));
  settingsStore = new SettingsStore(app.getPath('userData'));
  await refreshTranscriptionService();
  proxyManager = new ProxyManager(path.join(app.getPath('userData'), 'proxies'), {
    ffmpegPath: ffmpegStatus.ffmpegPath ?? undefined,
    onUpdate: (status) => mainWindow?.webContents.send(EVENT_CHANNELS.proxyUpdate, status),
  });
  exportQueue = new ExportQueue({
    ffmpegPath: ffmpegStatus.ffmpegPath ?? undefined,
    ffprobePath: ffmpegStatus.ffprobePath ?? undefined,
    maxConcurrent: 1,
    onUpdate: (info) => mainWindow?.webContents.send(EVENT_CHANNELS.exportUpdate, info),
    onReady: (job) => mainWindow?.webContents.send(EVENT_CHANNELS.exportReady, job.id),
  });
  // Microphone is granted only inside the one-shot window armed by an
  // explicit record click (record:prepare); everything else is denied.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(permission === 'media' && Date.now() < micAllowedUntil);
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    permission === 'media' && Date.now() < micAllowedUntil);
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    if (url.hostname === 'media') return serveMedia(request, url);
    if (url.hostname === 'app') return serveAppFile(url);
    return new Response('forbidden host', { status: 403 });
  });
  registerIpc();
  Menu.setApplicationMenu(null);
  mainWindow = createWindow();
  const initialProject = pendingExternalProject ?? projectPathFromArgv(process.argv);
  pendingExternalProject = null;
  if (initialProject) void openExternalProject(initialProject);
  if (SMOKE) void runSmoke(mainWindow);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });
}).catch((err) => {
  console.error('fatal startup error', err);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});


/** Phase 3 golden: Arabic text + supplied shape + cross-dissolve, exported
 *  through the real path; corner pixel (mid-transition) compared. */
async function runGoldenPhase3(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    const result = await win.webContents.executeJavaScript(
      'window.__yousTest.runGoldenPhase3()',
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const extract = spawnSync(ffmpegPath(), [
      '-v', 'error', '-ss', '1.5', '-i', exportPath,
      '-vf', 'crop=2:2:8:8', '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
    const exportedPixel = extract.status === 0 && extract.stdout.length >= 3
      ? [extract.stdout[0], extract.stdout[1], extract.stdout[2]]
      : null;
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const previewPixel = result.previewPixel as number[] | null;
    const tolerance = 24;
    const pixelMatch = Boolean(previewPixel && exportedPixel
      && previewPixel.every((v, i) => Math.abs(v - exportedPixel[i]!) <= tolerance));
    const ok = result.ok === true && pixelMatch
      && streams.some((st) => st.codec_type === 'video' && st.width === 320 && st.height === 180);
    return {
      ...result, ok, exportedPixel, pixelMatch, tolerance,
      streams: streams.map((st) => ({
        type: st.codec_type, codec: st.codec_name, width: st.width, height: st.height,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Phase 4 golden: grade + warm LUT + chroma key over blue, ducked voice/
 *  music audio with -16 LUFS loudnorm target; preview vs exported pixels,
 *  exported loudness via ffmpeg loudnorm, ducking measured in renderer. */
async function runGoldenPhase4(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const bgPath = path.join(GOLDEN_DIR, 'bg-blue.png');
    const fgPath = path.join(GOLDEN_DIR, 'fg-green.png');
    const voicePath = path.join(GOLDEN_DIR, 'voice.wav');
    const musicPath = path.join(GOLDEN_DIR, 'music.wav');
    const gen = (args: string[]) => {
      const r = spawnSync(ffmpegPath(), args, { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg fixture failed: ${r.stderr?.slice(0, 300)}`);
    };
    gen(['-y', '-f', 'lavfi', '-i', 'color=c=blue:size=160x120', '-frames:v', '1', bgPath]);
    gen(['-y', '-f', 'lavfi', '-i', 'color=c=0x00ff00:size=160x120',
      '-vf', 'drawbox=x=50:y=30:w=60:h=60:color=0xcc6633:t=fill', '-frames:v', '1', fgPath]);
    // Voice: 1s silence then 1s 880Hz tone. Music: constant 220Hz tone.
    gen(['-y', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=1',
      '-af', 'volume=-14dB,adelay=1000|1000,apad', '-t', '2', '-c:a', 'pcm_s16le', voicePath]);
    gen(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=2',
      '-c:a', 'pcm_s16le', musicPath]);
    const assets = [];
    for (const file of [bgPath, fgPath, voicePath, musicPath]) {
      assets.push(registry.register(await inspectMediaFile(file, { ffprobePath: ffprobePath() })));
    }
    const result = await win.webContents.executeJavaScript(
      `window.__yousTest.runGoldenPhase4(${JSON.stringify(assets)})`,
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const extractPixel = (x: number, y: number): number[] | null => {
      const extract = spawnSync(ffmpegPath(), [
        '-v', 'error', '-ss', '1.5', '-i', exportPath,
        '-vf', `crop=2:2:${x}:${y}`, '-frames:v', '1',
        '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
      ]);
      return extract.status === 0 && extract.stdout.length >= 3
        ? [extract.stdout[0]!, extract.stdout[1]!, extract.stdout[2]!]
        : null;
    };
    const exportedCenter = extractPixel(79, 59);
    const exportedCorner = extractPixel(5, 5);
    const previewCenter = result.previewPixel as number[] | null;
    const previewCorner = result.cornerPixel as number[] | null;
    const tolerance = 20;
    const close = (a: number[] | null, b: number[] | null) => Boolean(a && b
      && a.every((v, i) => Math.abs(v - b[i]!) <= tolerance));
    const centerMatch = close(previewCenter, exportedCenter);
    const cornerMatch = close(previewCorner, exportedCorner);
    // Corner must be blue-dominant (green keyed out), center red-dominant.
    const cornerBlue = Boolean(previewCorner
      && previewCorner[2]! > 150 && previewCorner[1]! < 90);
    const centerRed = Boolean(previewCenter
      && previewCenter[0]! > 120 && previewCenter[0]! > previewCenter[1]! + 40);
    // Exported loudness vs the -16 LUFS target, via ffmpeg loudnorm.
    const ln = spawnSync(ffmpegPath(), [
      '-hide_banner', '-i', exportPath,
      '-af', 'loudnorm=print_format=json', '-f', 'null', '-',
    ], { encoding: 'utf8', timeout: 120000 });
    const parsed = parseLoudnormJson(`${ln.stderr ?? ''}`);
    const exportedLufs = parsed ? parsed.inputI : null;
    const loudnessOk = exportedLufs !== null && Math.abs(exportedLufs - (-16)) <= 1.5;
    const ducked = result.duckedIntegrated as number;
    const unducked = result.unduckedIntegrated as number;
    const duckingOk = Number.isFinite(ducked) && Number.isFinite(unducked)
      && ducked < unducked - 0.3;
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const ok = result.ok === true && centerMatch && cornerMatch && cornerBlue && centerRed
      && loudnessOk && duckingOk
      && streams.some((st) => st.codec_type === 'video' && st.width === 160 && st.height === 120)
      && streams.some((st) => st.codec_type === 'audio');
    return {
      ...result, ok, exportedCenter, exportedCorner, centerMatch, cornerMatch,
      cornerBlue, centerRed, tolerance, exportedLufs, loudnessOk, duckingOk,
      streams: streams.map((st) => ({ type: st.codec_type, codec: st.codec_name })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Phase 6 final golden: text + user shape + grade + keyframes + caption. */
async function runGoldenPhase6(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const result = await win.webContents.executeJavaScript(
      'window.__yousTest.runGoldenPhase6()',
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const extract = spawnSync(ffmpegPath(), [
      '-v', 'error', '-ss', '1.0', '-i', exportPath,
      '-vf', 'crop=2:2:8:8', '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
    const exportedPixel = extract.status === 0 && extract.stdout.length >= 3
      ? [extract.stdout[0]!, extract.stdout[1]!, extract.stdout[2]!]
      : null;
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const previewPixel = result.previewPixel as number[] | null;
    const tolerance = 24;
    const pixelMatch = Boolean(previewPixel && exportedPixel
      && previewPixel.every((v, i) => Math.abs(v - exportedPixel[i]!) <= tolerance));
    const sidecar = await fs.readFile(path.join(GOLDEN_DIR, 'export.srt'), 'utf8')
      .catch(() => '');
    const ok = result.ok === true && pixelMatch
      && sidecar.includes('كابشن الإصدار النهائي')
      && streams.some((st) => st.codec_type === 'video' && st.width === 320 && st.height === 180);
    return {
      ...result, ok, exportedPixel, pixelMatch, tolerance,
      sidecarHasCaption: sidecar.includes('كابشن الإصدار النهائي'),
      streams: streams.map((st) => ({
        type: st.codec_type, codec: st.codec_name, width: st.width, height: st.height,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function runGolden51(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const result = await win.webContents.executeJavaScript(
      'window.__yousTest.runGolden51()',
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const ok = result.ok === true
      && streams.some((st) => st.codec_type === 'video' && st.width === 320 && st.height === 180);
    return {
      ...result, ok,
      streams: streams.map((st) => ({
        type: st.codec_type, codec: st.codec_name, width: st.width, height: st.height,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}


async function runGolden52(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const result = await win.webContents.executeJavaScript(
      'window.__yousTest.runGolden52()',
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0 ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    // Preview (640x360 internal) vs export (640x360) center pixel at t=3.6s
    // (frame 36 @10fps, inside transition52). H.264 tolerance declared.
    const extract = spawnSync(ffmpegPath(), [
      '-v', 'error', '-ss', '3.6', '-i', exportPath,
      '-vf', 'crop=2:2:319:179', '-frames:v', '1',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ]);
    const exportedPixel = extract.status === 0 && extract.stdout.length >= 3
      ? [extract.stdout[0]!, extract.stdout[1]!, extract.stdout[2]!]
      : null;
    const previewPixel = result.previewPixel as number[] | null;
    const tolerance = 40;
    const pixelMatch = Boolean(previewPixel && exportedPixel
      && previewPixel.every((v, i) => Math.abs(v - exportedPixel[i]!) <= tolerance));
    const ok = result.ok === true && pixelMatch
      && streams.some((st) => st.codec_type === 'video' && st.width === 640 && st.height === 360);
    return {
      ...result, ok, exportedPixel, pixelMatch, tolerance,
      streams: streams.map((st) => ({
        type: st.codec_type, codec: st.codec_name, width: st.width, height: st.height,
      })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 5.6 product test: real multi-resolution media + three audio tracks,
 *  Arabic/English text, transition, effects, keyframes, grade; exports at
 *  1080p and 4K through the real path; project file save/restore and
 *  audio/video sync measured from a flash + beep at t=1.0s. */
async function runGolden56(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const gen = (args: string[]) => {
      const r = spawnSync(ffmpegPath(), args, { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg fixture failed: ${r.stderr?.slice(0, 300)}`);
    };
    const video = (name: string, size: string, color: string, flash: boolean) => {
      const out = path.join(GOLDEN_DIR, name);
      const vf = flash
        ? `drawbox=x='mod(t*300,1100)':y=300:w=180:h=120:color=yellow:t=fill,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,1,1.2)'`
        : `drawbox=x='mod(t*200,900)':y=200:w=160:h=100:color=white@0.7:t=fill`;
      gen(['-y', '-f', 'lavfi', '-i', `color=c=${color}:size=${size}:rate=30:duration=2`,
        '-vf', vf, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '16', out]);
      return out;
    };
    const files = [
      video('vid720.mp4', '1280x720', 'navy', true),
      video('vid360.mp4', '640x360', 'teal', false),
      video('vid1080.mp4', '1920x1080', 'purple', false),
    ];
    const voicePath = path.join(GOLDEN_DIR, 'voice56.wav');
    gen(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=2',
      '-filter_complex',
      "[0]volume=0.08[quiet];[1]volume='if(between(t,1,1.2),0.9,0)':eval=frame[beep];[quiet][beep]amix=inputs=2",
      '-c:a', 'pcm_s16le', voicePath]);
    const musicPath = path.join(GOLDEN_DIR, 'music56.wav');
    gen(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=554:sample_rate=48000:duration=2',
      '-filter_complex', '[0][1]amix=inputs=2', '-c:a', 'pcm_s16le', musicPath]);
    const bedPath = path.join(GOLDEN_DIR, 'bed56.wav');
    gen(['-y', '-f', 'lavfi', '-i', 'anoisesrc=color=pink:sample_rate=48000:duration=2:amplitude=0.05',
      '-c:a', 'pcm_s16le', bedPath]);
    files.push(voicePath, musicPath, bedPath);
    const assets = [];
    for (const file of files) {
      const asset = await inspectMediaFile(file, { ffprobePath: ffprobePath() });
      assets.push(registry.register(asset));
    }
    const result = await win.webContents.executeJavaScript(
      `window.__yousTest.runGolden56(${JSON.stringify(assets)})`,
    ) as Record<string, unknown>;
    const probeOf = (file: string) => {
      const raw = spawnSync(ffprobePath(), [
        '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '--', file,
      ], { encoding: 'utf8' });
      if (raw.status !== 0) return null;
      const probe = JSON.parse(raw.stdout) as Record<string, unknown>;
      const streams = (probe.streams ?? []) as Record<string, unknown>[];
      const format = (probe.format ?? {}) as Record<string, unknown>;
      return {
        durationSec: Number(format.duration ?? 0),
        sizeBytes: Number(format.size ?? 0),
        streams: streams.map((st) => ({
          type: st.codec_type, codec: st.codec_name, width: st.width, height: st.height,
        })),
      };
    };
    const p1080 = probeOf(path.join(GOLDEN_DIR, 'golden56-1080.mp4'));
    const p4k = probeOf(path.join(GOLDEN_DIR, 'golden56-4k.mp4'));
    // Project file save/restore through the real store.
    let saveRestore: Record<string, unknown> = { ok: false };
    if (typeof result.projectJson === 'string') {
      const projectPath = path.join(GOLDEN_DIR, 'golden56.youspro');
      await saveProjectToFile(projectPath, JSON.parse(result.projectJson));
      const loaded = await loadProjectFromFile(projectPath);
      const clips = loaded.project.sequences[0]!.tracks
        .reduce((n, t) => n + t.clips.length, 0);
      saveRestore = {
        ok: clips === result.clipsBefore, clips,
        tracks: loaded.project.sequences[0]!.tracks.length,
        media: loaded.project.mediaPool.length,
      };
    }
    // Sync: brightest frame (flash at 1.0s) vs loudest 10ms audio window.
    let sync: Record<string, unknown> = { ok: false };
    const export1080Path = path.join(GOLDEN_DIR, 'golden56-1080.mp4');
    const frames = spawnSync(ffmpegPath(), [
      '-v', 'error', '-i', export1080Path, '-vf', 'fps=10,scale=64:36',
      '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1',
    ]);
    const audioRaw = spawnSync(ffmpegPath(), [
      '-v', 'error', '-i', export1080Path, '-vn', '-ac', '1', '-ar', '48000',
      '-f', 's16le', 'pipe:1',
    ]);
    if (frames.status === 0 && audioRaw.status === 0) {
      const frameSize = 64 * 36;
      const means: number[] = [];
      for (let off = 0; off + frameSize <= frames.stdout.length; off += frameSize) {
        let sum = 0;
        for (let i = 0; i < frameSize; i += 16) sum += frames.stdout[off + i]!;
        means.push(sum / (frameSize / 16));
      }
      const flashFrame = means.indexOf(Math.max(...means));
      const winSamples = 480; // 10ms at 48kHz
      let bestRms = -1; let bestWin = 0;
      const totalSamples = Math.floor(audioRaw.stdout.length / 2);
      for (let start = 0; start + winSamples <= totalSamples; start += winSamples) {
        let sum = 0;
        for (let i = 0; i < winSamples; i++) {
          const v = audioRaw.stdout.readInt16LE((start + i) * 2) / 32768;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / winSamples);
        if (rms > bestRms) { bestRms = rms; bestWin = start; }
      }
      const flashSec = flashFrame / 10;
      const beepSec = bestWin / 48000;
      const offsetMs = Math.round((beepSec - flashSec) * 1000);
      sync = {
        ok: Math.abs(offsetMs) <= 120, flashFrame, flashSec,
        beepSec: Math.round(beepSec * 1000) / 1000, offsetMs,
        frameMeans: means.map((m) => Math.round(m)),
      };
    }
    const { projectJson: _omit, ...rest } = result;
    const ok = result.ok === true && saveRestore.ok === true && sync.ok === true
      && p1080?.streams.some((st) => st.type === 'video' && st.width === 1920 && st.height === 1080) === true
      && p1080?.streams.some((st) => st.type === 'audio') === true
      && p4k?.streams.some((st) => st.type === 'video' && st.width === 3840 && st.height === 2160) === true
      && p4k?.streams.some((st) => st.type === 'audio') === true;
    return { ...rest, ok, probe1080: p1080, probe4k: p4k, saveRestore, sync };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** Phase 5 golden: generated moving-target + shaky videos with known paths;
 *  real tracking/stabilization jobs in main, keyframed text, tracking-bound
 *  heart, Arabic caption burn-in + SRT sidecar, preview vs exported frame. */
async function runGoldenPhase5(win: BrowserWindow): Promise<Record<string, unknown>> {
  try {
    await fs.mkdir(GOLDEN_DIR, { recursive: true });
    const W = 320, H = 180, FRAMES = 60;
    const texture = (x: number, y: number): number => {
      const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      return Math.floor((v - Math.floor(v)) * 255);
    };
    const writeFrames = async (
      dirName: string, draw: (i: number, px: Uint8Array) => void,
    ): Promise<string> => {
      const dir = path.join(GOLDEN_DIR, dirName);
      await fs.mkdir(dir, { recursive: true });
      for (let i = 0; i < FRAMES; i++) {
        const px = new Uint8Array(W * H * 3);
        draw(i, px);
        const header = Buffer.from(`P6\n${W} ${H}\n255\n`, 'ascii');
        await fs.writeFile(
          path.join(dir, `f${String(i).padStart(3, '0')}.ppm`),
          Buffer.concat([header, Buffer.from(px)]));
      }
      return dir;
    };
    const encode = (dir: string, out: string): void => {
      const r = spawnSync(ffmpegPath(), [
        '-y', '-framerate', '30', '-i', path.join(dir, 'f%03d.ppm'),
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '8', out,
      ], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`ffmpeg fixture failed: ${r.stderr?.slice(0, 300)}`);
    };
    // Moving textured target on a dark blue field; partial occlusion 40-44.
    const movingDir = await writeFrames('moving-frames', (i, px) => {
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 3;
        px[o] = 16; px[o + 1] = 24; px[o + 2] = 64;
      }
      const bx = 30 + 3 * i;
      const by = 70 + Math.round(10 * Math.sin(i / 6));
      for (let y = 0; y < 36; y++) for (let x = 0; x < 36; x++) {
        const o = ((by + y) * W + bx + x) * 3;
        const v = 120 + Math.floor(texture(x, y) * 0.53);
        px[o] = v; px[o + 1] = v; px[o + 2] = v;
      }
      if (i >= 40 && i <= 44) {
        for (let y = 0; y < 36; y++) for (let x = 18; x < 36; x++) {
          const o = ((by + y) * W + bx + x) * 3;
          px[o] = 90; px[o + 1] = 90; px[o + 2] = 90;
        }
      }
    });
    // Shaky full-frame texture: known jitter offsets around a slow pan.
    const shakyDir = await writeFrames('shaky-frames', (i, px) => {
      const jx = Math.round(6 * Math.sin(i * 1.7) + 3 * Math.sin(i * 4.3));
      const jy = Math.round(5 * Math.cos(i * 2.3) + 2 * Math.sin(i * 5.1));
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 3;
        const v = texture(x + 40 + jx + Math.floor(i / 3), y + 40 + jy);
        px[o] = v; px[o + 1] = Math.floor(v * 0.8); px[o + 2] = 255 - v;
      }
    });
    const movingPath = path.join(GOLDEN_DIR, 'moving.mp4');
    const shakyPath = path.join(GOLDEN_DIR, 'shaky.mp4');
    encode(movingDir, movingPath);
    encode(shakyDir, shakyPath);
    const assets = [];
    for (const file of [movingPath, shakyPath]) {
      assets.push(registry.register(await inspectMediaFile(file, { ffprobePath: ffprobePath() })));
    }
    const result = await win.webContents.executeJavaScript(
      `window.__yousTest.runGoldenPhase5(${JSON.stringify(assets)})`,
    ) as Record<string, unknown>;
    const exportPath = path.join(GOLDEN_DIR, 'export.mp4');
    const frame = spawnSync(ffmpegPath(), [
      '-v', 'error', '-ss', '1.0', '-i', exportPath,
      '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
      '-y',
    ], { maxBuffer: 4 * 1024 * 1024 });
    let exportedCentroid: number[] | null = null;
    if (frame.status === 0 && frame.stdout.length >= W * H * 3) {
      let cx = 0, cy = 0, count = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 3;
        if (frame.stdout[o + 2]! > 180 && frame.stdout[o]! > 80
          && frame.stdout[o]! < 200 && frame.stdout[o + 1]! < 150) {
          cx += x; cy += y; count++;
        }
      }
      if (count > 0) exportedCentroid = [cx / count, cy / count];
    }
    const previewCentroid = result.previewCentroid as number[] | null;
    const expectedCenter = result.expectedCenter as number[];
    const centroidDist = (a: number[] | null): number => a
      ? Math.hypot(a[0]! - expectedCenter[0]!, a[1]! - expectedCenter[1]!)
      : Infinity;
    const sidecarPath = path.join(GOLDEN_DIR, 'export.srt');
    const sidecar = await fs.readFile(sidecarPath, 'utf8').catch(() => '');
    const probeRaw = spawnSync(ffprobePath(), [
      '-v', 'error', '-print_format', 'json', '-show_streams', '--', exportPath,
    ], { encoding: 'utf8' });
    const probe = probeRaw.status === 0
      ? JSON.parse(probeRaw.stdout) as Record<string, unknown> : null;
    const streams = (probe?.streams ?? []) as Record<string, unknown>[];
    const jitterBefore = result.jitterBefore as number;
    const jitterAfter = result.jitterAfter as number;
    const ok = result.ok === true
      && (result.trackingRmsPx as number) < 1
      && (result.trackingLost as number) >= 1
      && centroidDist(previewCentroid) < 14
      && centroidDist(exportedCentroid) < 14
      && jitterAfter < jitterBefore * 0.5
      && sidecar.includes('كابشن عربي ذهبي')
      && streams.some((st) => st.codec_type === 'video' && st.width === 320 && st.height === 180);
    return {
      ...result, ok, exportedCentroid,
      previewCentroidDist: Math.round(centroidDist(previewCentroid) * 100) / 100,
      exportedCentroidDist: Math.round(centroidDist(exportedCentroid) * 100) / 100,
      sidecarOk: sidecar.includes('كابشن عربي ذهبي'),
      jitterReductionPct: jitterBefore > 0
        ? Math.round((1 - jitterAfter / jitterBefore) * 1000) / 10 : 0,
      streams: streams.map((st) => ({ type: st.codec_type, codec: st.codec_name })),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
