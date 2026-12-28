import type {
  CaptionCue, DuckingSettings, LutData, MasterAudio, MediaAsset, Project,
  Rational, TrackAudio,
} from '../core/model.js';
export type { CaptionCue };
export type { DuckingSettings, LutData, MasterAudio, TrackAudio };
import type { Preferences } from '../core/preferences.js';
export type { Preferences };

export const CHANNELS = {
  projectOpen: 'project:open',
  projectSave: 'project:save',
  assetImport: 'asset:import',
  assetImportDropped: 'asset:import-dropped',
  assetRelink: 'asset:relink',
  assetRefresh: 'asset:refresh',
  recoveryList: 'recovery:list',
  recoveryWrite: 'recovery:write',
  recoveryLoad: 'recovery:load',
  recoveryDiscard: 'recovery:discard',
  appSetDirty: 'app:set-dirty',
  appConfirmClose: 'app:confirm-close',
  appOpenExternal: 'app:open-external', // 5.9 developer links (allowlisted in main)
  // Phase 2: proxy, export, snapshot.
  proxyEnsure: 'proxy:ensure',
  proxyCancel: 'proxy:cancel',
  proxyClearCache: 'proxy:clear-cache',
  proxyList: 'proxy:list',
  exportStart: 'export:start',
  exportFrame: 'export:frame',
  exportFinish: 'export:finish',
  exportCancel: 'export:cancel',
  exportList: 'export:list',
  snapshotSave: 'snapshot:save',
  // Phase 4: color LUT import, audio analysis, loudness, recording.
  lutImport: 'lut:import',
  audioWaveform: 'audio:waveform',
  audioSpectrogram: 'audio:spectrogram', // 5.3
  audioSilence: 'audio:silence',
  audioLoudnessMix: 'audio:loudness-mix',
  recordPrepare: 'record:prepare',
  recordSave: 'record:save',
  // Phase 5: motion tracking, stabilization, captions.
  motionTrack: 'motion:track',
  motionStabilize: 'motion:stabilize',
  motionCancel: 'motion:cancel',
  captionImport: 'caption:import',
  captionExport: 'caption:export',
  // Phase 6: settings/workspaces, cache management, diagnostics, update state.
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsImport: 'settings:import',
  settingsExport: 'settings:export',
  settingsCacheStats: 'settings:cache-stats',
  settingsCacheClear: 'settings:cache-clear',
  diagnosticsGet: 'diagnostics:get',
  diagnosticsExportLog: 'diagnostics:export-log',
  updateStatus: 'update:status',
  // 5.1: thumbnails, user fonts, free images.
  assetThumbnail: 'asset:thumbnail',
  fontImport: 'font:import',
  fontLoad: 'font:load',
  openverseSearch: 'openverse:search',
  openverseImport: 'openverse:import',
  // 5.2: custom FFmpeg path + local transcription (engine may be absent).
  ffmpeg52Status: 'ffmpeg:custom-status',
  ffmpeg52Pick: 'ffmpeg:custom-pick',
  ffmpeg52Clear: 'ffmpeg:custom-clear',
  transcriptionStatus: 'transcription:status',
  transcriptionDownload: 'transcription:download',
  transcriptionDownloadCancel: 'transcription:download-cancel',
  transcriptionImport: 'transcription:import',
  transcriptionDelete: 'transcription:delete',
  transcriptionRun: 'transcription:run',
  transcriptionCancel: 'transcription:cancel',
  // 6.0 hybrid engine: device info + benchmark (no paths cross either way).
  engineInfo: 'engine:info',
  engineBench: 'engine:bench',
} as const;

/** Main -> renderer event channels (not invokable). */
export const EVENT_CHANNELS = {
  requestSaveAndClose: 'app:request-save-and-close',
  proxyUpdate: 'proxy:update',
  exportUpdate: 'export:update',
  exportReady: 'export:ready',
  motionUpdate: 'motion:update',
  openExternalProject: 'project:open-external',
  transcriptionProgress: 'transcription:progress',
} as const;

export const ALLOWED_CHANNELS: ReadonlySet<string> = new Set(Object.values(CHANNELS));

export interface OpenProjectResult {
  canceled: boolean;
  project?: Project;
  fileName?: string;
}
export interface SaveProjectResult {
  canceled: boolean;
  fileName?: string;
}
export interface ImportResult {
  canceled: boolean;
  assets: MediaAsset[];
  errors: string[];
}
export interface RecoveryInfo {
  projectId: string;
  projectName: string;
  savedAt: string;
  sizeBytes: number;
}
export interface RecoveryLoadResult {
  project: Project;
  savedAt: string;
}

// ------------------------------------------------------------- proxy
export type ProxyState = 'none' | 'queued' | 'running' | 'ready' | 'failed' | 'canceled';
export interface ProxyStatus {
  assetId: string;
  state: ProxyState;
  progress: number; // 0..1
  error?: string;
}

// ------------------------------------------------------------- export
export type ExportFormat = 'mp4' | 'webm' | 'gif' | 'mov' | 'wav' | 'mp3';
export type ExportQualityMode = 'crf' | 'bitrate';
export type ExportJobState = 'queued' | 'running' | 'done' | 'failed' | 'canceled';

/** Audio segment as sent by the renderer: asset ids only, never paths. */
export interface ExportAudioSegment {
  assetId: string;
  startSec: number;
  durationSec: number;
  sourceInSec: number;
  speed: number;
  gainDb: number;
  pan: number;
  /** Phase-4 mixer bus identity + channel settings. */
  trackId: string;
  trackAudio: TrackAudio;
  audioFx?: import('../core/timeAudio51.js').AudioFxSettings;
  reverse?: boolean;
}

export interface ExportRequest {
  format: ExportFormat;
  width: number;
  height: number;
  fps: Rational;
  frameCount: number;
  includeAudio: boolean;
  qualityMode: ExportQualityMode;
  crf: number;
  videoBitrateKbps: number;
  audio: ExportAudioSegment[];
  masterAudio: MasterAudio;
  ducking: DuckingSettings;
  /** Suggested file name only; the destination is chosen in a main dialog. */
  suggestedName: string;
  /** Phase-5 optional sidecar subtitle written beside the export target. */
  captionSidecar?: { format: 'srt' | 'vtt'; content: string };
  /** 5.3 optional codec/quality extensions; defaults = 5.2 behavior. */
  videoCodec?: 'h264' | 'h265' | 'av1' | 'vp9';
  audioCodec?: 'aac' | 'opus' | 'mp3' | 'wav';
  audioBitrateKbps?: number;
  sampleRate?: number;
  frameRateMode?: 'cfr' | 'vfr';
  encoderPreset?: string;
  /** 6.0 hybrid engine routing; defaults = auto/none (5.9 behavior). */
  engineMode?: 'auto' | 'cpu-only' | 'gpu-preferred' | 'gpu-only';
  nativeEnhance?: 'none' | 'sharpen' | 'denoise';
  engineThreads?: number;
}

export interface EngineInfo60 {
  nativeAvailable: boolean;
  nativeVersion: string | null;
  cpuThreads: number;
  simd: string[];
  gpuDeviceNode: boolean;
  backends: string[];
  hwEncoders: string[];
  hwEncoderProven: string[];
  platform: string;
  arch: string;
  error: string | null;
}
export interface EngineBenchResult60 {
  width: number; height: number; frames: number; threads: number;
  op: string; ms: number; fps: number; simd: string;
}
export interface ExportSummary {
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec?: string;
  hasAudio: boolean;
  sizeBytes: number;
}

export interface ExportJobInfo {
  id: string;
  state: ExportJobState;
  progress: number; // 0..1
  framesWritten: number;
  frameCount: number;
  error?: string;
  summary?: ExportSummary;
  targetName: string;
  etaSec?: number | null;
  resumable?: boolean;
}

export interface ExportStartResult {
  canceled: boolean;
  job?: ExportJobInfo;
}

// ------------------------------------------------------------- phase 4
export interface LutImportResult { canceled: boolean; lut?: LutData; fileName?: string; }
export interface WaveformResult { peaks: { min: number; max: number }[]; durationSec: number; }
/** 5.3 spectrogram: columns × bins of dBFS values, computed in main. */
export interface SpectrogramResult {
  columns: number[][]; bins: number; sampleRate: number; fftSize: number;
  durationSec: number; floorDb: number;
}
export interface SilenceRegion { startSec: number; endSec: number; }
export interface LoudnessMixRequest {
  durationSec: number;
  audio: ExportAudioSegment[];
  masterAudio: MasterAudio;
  ducking: DuckingSettings;
}
export interface LoudnessMixResult {
  integratedLufs: number;
  momentaryMaxLufs: number;
  shortTermMaxLufs: number;
  truePeakDb: number;
  /** ffmpeg loudnorm integrated reading for cross-check, when available. */
  loudnormIntegratedLufs: number | null;
}
export interface RecordSaveResult { asset: MediaAsset; }

// ------------------------------------------------------------- phase 5
export interface MotionJobRequest {
  jobId: string;
  assetId: string;
  /** Source-media start/duration in seconds; fps = sequence fps. */
  startSec: number;
  durationSec: number;
  fps: Rational;
  direction: 'forward' | 'backward';
  /** Normalized target box (0..1 of frame) at the start frame; tracking only. */
  box?: { x: number; y: number; w: number; h: number };
  smoothingWindow: number;
}
export interface MotionProgress {
  jobId: string; progress: number; stage: string;
}
export interface TrackingJobResult {
  /** Centers normalized to frame size; frameOffset from clip start frame. */
  points: {
    frameOffset: number; x: number; y: number; scale: number;
    rotation: number;
    confidence: number; lost: boolean;
  }[];
  analysisWidth: number; analysisHeight: number;
  framesAnalyzed: number; elapsedMs: number;
}
export interface StabilizeJobResult {
  /** Corrections as fractions of frame width/height. */
  points: {
    frameOffset: number; dx: number; dy: number;
    confidence: number; sceneCut: boolean;
  }[];
  jitterBefore: number; jitterAfter: number;
  analysisWidth: number; analysisHeight: number;
  framesAnalyzed: number; elapsedMs: number;
}
export interface CaptionImportResult {
  canceled: boolean; cues?: CaptionCue[];
  format?: 'srt' | 'vtt'; fileName?: string;
}
export interface CaptionExportRequest {
  format: 'srt' | 'vtt'; cues: CaptionCue[]; suggestedName: string;
}

// ------------------------------------------------------------- phase 6
export interface SettingsLoadResult {
  preferences: Preferences;
  /** True when a stored file existed but was corrupt; defaults were used. */
  recoveredFromCorrupt: boolean;
}
export interface SettingsImportResult {
  canceled: boolean;
  preferences?: Preferences;
  fileName?: string;
}
export interface CacheBucketStats { bytes: number; files: number; }
export interface CacheStats {
  proxy: CacheBucketStats;
  analysis: CacheBucketStats;
}
export type CacheClearTarget = 'proxy' | 'analysis' | 'all';
export interface CacheClearResult {
  removedFiles: number;
  stats: CacheStats;
}
export interface ToolDiagnostics {
  available: boolean;
  version: string | null;
  /** 'bundled' once ffmpegRuntime lands; 'path' for the system lookup. */
  source: 'custom' | 'bundled' | 'path' | 'missing';
}
export interface UpdateStatus {
  /** Honest state: no update feed is configured in this build. */
  state: 'not-configured';
  messageAr: string;
}
export interface DiagnosticsInfo {
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  ffmpeg: ToolDiagnostics;
  ffprobe: ToolDiagnostics;
  update: UpdateStatus;
  cache: CacheStats;
}

export interface OpenverseItem {
  id: string; title: string; creator: string; license: string;
  licenseUrl: string; sourceUrl: string; imageUrl: string;
  thumbnailUrl: string; width: number; height: number;
}

// ------------------------------------------------------------- 5.2
export interface Ffmpeg52Status {
  /** Effective source after priority: custom > bundled > path > missing. */
  source: 'custom' | 'bundled' | 'path' | 'missing';
  available: boolean;
  version: string | null;
  /** Basename only — full paths never cross to the renderer. */
  customFileName: string | null;
  customConfigured: boolean;
  messageAr: string;
}
export interface TranscriptionModelInfo {
  id: 'tiny' | 'base';
  labelAr: string;
  state: 'not-installed' | 'installed' | 'size-mismatch' | 'hash-mismatch' | 'unverified';
  expectedSizeBytes: number;
  actualSizeBytes: number | null;
  hashVerified: boolean;
}
export interface TranscriptionStatus {
  engineAvailable: boolean;
  engineSource: string;
  engineMessageAr: string;
  models: TranscriptionModelInfo[];
}
export interface TranscriptionProgress {
  kind: 'download' | 'run';
  modelId: string;
  receivedBytes?: number;
  totalBytes?: number;
  messageAr: string;
}
export interface TranscriptionRunRequest {
  assetId: string;
  modelId: 'tiny' | 'base';
  language: string;
  offsetMs: number;
}
export interface TranscriptionRunResult {
  cues: CaptionCue[];
  language: string;
  durationMs: number;
}

/** API exposed to the renderer through contextBridge. No raw ipcRenderer. */
export interface YousDesktopApi {
  openProject(): Promise<OpenProjectResult>;
  saveProject(project: Project, saveAs: boolean): Promise<SaveProjectResult>;
  importAssets(): Promise<ImportResult>;
  /** Paths are derived inside preload from real File objects via webUtils. */
  importDroppedFiles(files: File[]): Promise<ImportResult>;
  relinkAsset(assetId: string): Promise<MediaAsset | null>;
  refreshAsset(assetId: string): Promise<MediaAsset | null>;
  listRecovery(): Promise<RecoveryInfo[]>;
  writeRecovery(project: Project): Promise<boolean>;
  loadRecovery(projectId: string): Promise<RecoveryLoadResult | null>;
  discardRecovery(projectId: string): Promise<boolean>;
  setDirty(dirty: boolean): void;
  confirmClose(): void;
  onRequestSaveAndClose(handler: () => void): () => void;
  onOpenExternalProject(handler: (result: OpenProjectResult) => void): () => void;
  // Phase 2
  ensureProxy(assetId: string): Promise<ProxyStatus>;
  cancelProxy(assetId: string): Promise<boolean>;
  clearProxyCache(): Promise<number>;
  listProxies(): Promise<ProxyStatus[]>;
  onProxyUpdate(handler: (status: ProxyStatus) => void): () => void;
  startExport(request: ExportRequest): Promise<ExportStartResult>;
  exportFrame(jobId: string, index: number, rgba: Uint8Array): Promise<void>;
  finishExport(jobId: string): Promise<ExportJobInfo>;
  cancelExport(jobId: string): Promise<boolean>;
  listExports(): Promise<ExportJobInfo[]>;
  onExportUpdate(handler: (info: ExportJobInfo) => void): () => void;
  onExportReady(handler: (jobId: string) => void): () => void;
  saveSnapshot(data: Uint8Array, format?: 'png' | 'jpg' | 'webp'): Promise<{ canceled: boolean; fileName?: string }>;
  assetThumbnail(assetId: string, atSec: number, width: number): Promise<{ dataUrl: string } | null>;
  importFont(): Promise<{ canceled: boolean; record?: import('../core/tools51.js').UserFontRecord51; dataUrl?: string; error?: string }>;
  loadFont(record: import('../core/tools51.js').UserFontRecord51): Promise<{ dataUrl: string } | null>;
  searchOpenverse(query: string): Promise<{ results: OpenverseItem[]; error?: string }>;
  importOpenverse(item: OpenverseItem): Promise<ImportResult>;
  importLut(): Promise<LutImportResult>;
  audioWaveform(assetId: string, buckets: number): Promise<WaveformResult>;
  audioSpectrogram(assetId: string): Promise<SpectrogramResult>;
  audioSilence(assetId: string, thresholdDb: number, minDurationSec: number): Promise<SilenceRegion[]>;
  measureLoudnessMix(request: LoudnessMixRequest): Promise<LoudnessMixResult>;
  /** Arms the one-shot microphone permission for an explicit record click. */
  prepareRecording(): Promise<boolean>;
  saveRecording(wav: Uint8Array, name: string): Promise<RecordSaveResult>;
  trackMotion(request: MotionJobRequest): Promise<TrackingJobResult>;
  stabilizeMotion(request: MotionJobRequest): Promise<StabilizeJobResult>;
  cancelMotion(jobId: string): Promise<boolean>;
  onMotionUpdate(handler: (info: MotionProgress) => void): () => void;
  importCaptions(): Promise<CaptionImportResult>;
  exportCaptions(request: CaptionExportRequest): Promise<{ canceled: boolean; fileName?: string }>;
  // Phase 6: settings are validated in main; no paths cross the bridge.
  getSettings(): Promise<SettingsLoadResult>;
  setSettings(preferences: Preferences): Promise<Preferences>;
  importSettings(): Promise<SettingsImportResult>;
  exportSettings(preferences: Preferences): Promise<{ canceled: boolean; fileName?: string }>;
  cacheStats(): Promise<CacheStats>;
  clearCache(target: CacheClearTarget): Promise<CacheClearResult>;
  getDiagnostics(): Promise<DiagnosticsInfo>;
  exportDiagnosticLog(lines: string[]): Promise<{ canceled: boolean; fileName?: string }>;
  updateStatus(): Promise<UpdateStatus>;
  engineInfo(): Promise<EngineInfo60>;
  engineBench(width: number, height: number, frames: number, threads: number): Promise<EngineBenchResult60>;
  // 5.2: no paths cross the bridge in either direction.
  ffmpeg52Status(): Promise<Ffmpeg52Status>;
  ffmpeg52Pick(): Promise<{ canceled: boolean; status: Ffmpeg52Status }>;
  ffmpeg52Clear(): Promise<Ffmpeg52Status>;
  transcriptionStatus(): Promise<TranscriptionStatus>;
  transcriptionDownload(modelId: 'tiny' | 'base'): Promise<TranscriptionStatus>;
  transcriptionDownloadCancel(): Promise<boolean>;
  transcriptionImport(modelId: 'tiny' | 'base'): Promise<{ canceled: boolean; status: TranscriptionStatus }>;
  transcriptionDelete(modelId: 'tiny' | 'base'): Promise<TranscriptionStatus>;
  transcriptionRun(request: TranscriptionRunRequest): Promise<TranscriptionRunResult>;
  transcriptionCancel(): Promise<boolean>;
  onTranscriptionProgress(handler: (info: TranscriptionProgress) => void): () => void;
  /** Open an allowlisted developer link in the system browser. */
  openExternal(url: string): Promise<boolean>;
  platform: string;
}

declare global {
  interface Window { yous?: YousDesktopApi; }
}
