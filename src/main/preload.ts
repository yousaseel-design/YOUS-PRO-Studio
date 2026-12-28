import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  CacheClearTarget, CaptionExportRequest, ExportJobInfo, ExportRequest,
  MotionJobRequest, MotionProgress, OpenProjectResult, Preferences, ProxyStatus,
  TranscriptionProgress, YousDesktopApi,
} from '../shared/ipc.js';
import type { Project } from '../core/model.js';

// Sandboxed preloads may only require('electron'), so channel names are
// inlined here (must match src/shared/ipc.ts CHANNELS; a unit test guards this).
const CHANNELS = {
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
  appOpenExternal: 'app:open-external',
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
  lutImport: 'lut:import',
  audioWaveform: 'audio:waveform',
  audioSpectrogram: 'audio:spectrogram',
  audioSilence: 'audio:silence',
  audioLoudnessMix: 'audio:loudness-mix',
  recordPrepare: 'record:prepare',
  recordSave: 'record:save',
  motionTrack: 'motion:track',
  motionStabilize: 'motion:stabilize',
  motionCancel: 'motion:cancel',
  captionImport: 'caption:import',
  captionExport: 'caption:export',
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsImport: 'settings:import',
  settingsExport: 'settings:export',
  settingsCacheStats: 'settings:cache-stats',
  settingsCacheClear: 'settings:cache-clear',
  diagnosticsGet: 'diagnostics:get',
  diagnosticsExportLog: 'diagnostics:export-log',
  updateStatus: 'update:status',
  assetThumbnail: 'asset:thumbnail',
  fontImport: 'font:import',
  fontLoad: 'font:load',
  openverseSearch: 'openverse:search',
  openverseImport: 'openverse:import',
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
  engineInfo: 'engine:info',
  engineBench: 'engine:bench',
} as const;

/**
 * The only bridge into the renderer. Raw ipcRenderer is never exposed;
 * every method maps to one allowlisted channel with a fixed shape.
 */
const api: YousDesktopApi = Object.freeze({
  openProject: () => ipcRenderer.invoke(CHANNELS.projectOpen),
  saveProject: (project: Project, saveAs: boolean) => ipcRenderer.invoke(CHANNELS.projectSave, { project, saveAs }),
  importAssets: () => ipcRenderer.invoke(CHANNELS.assetImport),
  importDroppedFiles: (files: File[]) => {
    // Paths are derived here, inside preload, from real File objects.
    // The renderer cannot fabricate a path string for this channel.
    const paths = files.map((f) => webUtils.getPathForFile(f)).filter((p) => p.length > 0);
    return ipcRenderer.invoke(CHANNELS.assetImportDropped, paths);
  },
  relinkAsset: (assetId: string) => ipcRenderer.invoke(CHANNELS.assetRelink, assetId),
  refreshAsset: (assetId: string) => ipcRenderer.invoke(CHANNELS.assetRefresh, assetId),
  listRecovery: () => ipcRenderer.invoke(CHANNELS.recoveryList),
  writeRecovery: (project: Project) => ipcRenderer.invoke(CHANNELS.recoveryWrite, project),
  loadRecovery: (projectId: string) => ipcRenderer.invoke(CHANNELS.recoveryLoad, projectId),
  discardRecovery: (projectId: string) => ipcRenderer.invoke(CHANNELS.recoveryDiscard, projectId),
  setDirty: (dirty: boolean) => { ipcRenderer.send(CHANNELS.appSetDirty, dirty); },
  confirmClose: () => { ipcRenderer.send(CHANNELS.appConfirmClose); },
  openExternal: (url: string) => ipcRenderer.invoke(CHANNELS.appOpenExternal, url),
  onOpenExternalProject: (handler: (result: OpenProjectResult) => void) => {
    const listener = (_e: unknown, result: OpenProjectResult) => handler(result);
    ipcRenderer.on('project:open-external', listener);
    return () => { ipcRenderer.removeListener('project:open-external', listener); };
  },
  onRequestSaveAndClose: (handler: () => void) => {
    const listener = () => handler();
    ipcRenderer.on('app:request-save-and-close', listener);
    return () => { ipcRenderer.removeListener('app:request-save-and-close', listener); };
  },
  // Phase 2: proxy / export / snapshot. Asset ids and job ids only.
  ensureProxy: (assetId: string) => ipcRenderer.invoke(CHANNELS.proxyEnsure, assetId),
  cancelProxy: (assetId: string) => ipcRenderer.invoke(CHANNELS.proxyCancel, assetId),
  clearProxyCache: () => ipcRenderer.invoke(CHANNELS.proxyClearCache),
  listProxies: () => ipcRenderer.invoke(CHANNELS.proxyList),
  onProxyUpdate: (handler: (status: ProxyStatus) => void) => {
    const listener = (_e: unknown, status: ProxyStatus) => handler(status);
    ipcRenderer.on('proxy:update', listener);
    return () => { ipcRenderer.removeListener('proxy:update', listener); };
  },
  startExport: (request: ExportRequest) => ipcRenderer.invoke(CHANNELS.exportStart, request),
  exportFrame: (jobId: string, index: number, rgba: Uint8Array) =>
    ipcRenderer.invoke(CHANNELS.exportFrame, { jobId, index, data: rgba }),
  finishExport: (jobId: string) => ipcRenderer.invoke(CHANNELS.exportFinish, jobId),
  cancelExport: (jobId: string) => ipcRenderer.invoke(CHANNELS.exportCancel, jobId),
  listExports: () => ipcRenderer.invoke(CHANNELS.exportList),
  onExportUpdate: (handler: (info: ExportJobInfo) => void) => {
    const listener = (_e: unknown, info: ExportJobInfo) => handler(info);
    ipcRenderer.on('export:update', listener);
    return () => { ipcRenderer.removeListener('export:update', listener); };
  },
  onExportReady: (handler: (jobId: string) => void) => {
    const listener = (_e: unknown, jobId: string) => handler(jobId);
    ipcRenderer.on('export:ready', listener);
    return () => { ipcRenderer.removeListener('export:ready', listener); };
  },
  saveSnapshot: (data: Uint8Array, format: 'png' | 'jpg' | 'webp' = 'png') =>
    ipcRenderer.invoke(CHANNELS.snapshotSave, { data, format }),
  assetThumbnail: (assetId: string, atSec: number, width: number) =>
    ipcRenderer.invoke(CHANNELS.assetThumbnail, { assetId, atSec, width }),
  importFont: () => ipcRenderer.invoke(CHANNELS.fontImport),
  loadFont: (record: unknown) => ipcRenderer.invoke(CHANNELS.fontLoad, record),
  searchOpenverse: (query: string) => ipcRenderer.invoke(CHANNELS.openverseSearch, query),
  importOpenverse: (item: unknown) => ipcRenderer.invoke(CHANNELS.openverseImport, item),
  importLut: () => ipcRenderer.invoke(CHANNELS.lutImport),
  audioWaveform: (assetId: string, buckets: number) =>
    ipcRenderer.invoke(CHANNELS.audioWaveform, { assetId, buckets }),
  audioSpectrogram: (assetId: string) =>
    ipcRenderer.invoke(CHANNELS.audioSpectrogram, { assetId }),
  audioSilence: (assetId: string, thresholdDb: number, minDurationSec: number) =>
    ipcRenderer.invoke(CHANNELS.audioSilence, { assetId, thresholdDb, minDurationSec }),
  measureLoudnessMix: (request: unknown) => ipcRenderer.invoke(CHANNELS.audioLoudnessMix, request),
  prepareRecording: () => ipcRenderer.invoke(CHANNELS.recordPrepare),
  saveRecording: (wav: Uint8Array, name: string) =>
    ipcRenderer.invoke(CHANNELS.recordSave, { wav, name }),
  trackMotion: (request: MotionJobRequest) =>
    ipcRenderer.invoke(CHANNELS.motionTrack, request),
  stabilizeMotion: (request: MotionJobRequest) =>
    ipcRenderer.invoke(CHANNELS.motionStabilize, request),
  cancelMotion: (jobId: string) => ipcRenderer.invoke(CHANNELS.motionCancel, jobId),
  onMotionUpdate: (handler: (info: MotionProgress) => void) => {
    const listener = (_e: unknown, info: MotionProgress) => handler(info);
    ipcRenderer.on('motion:update', listener);
    return () => { ipcRenderer.removeListener('motion:update', listener); };
  },
  importCaptions: () => ipcRenderer.invoke(CHANNELS.captionImport),
  exportCaptions: (request: CaptionExportRequest) =>
    ipcRenderer.invoke(CHANNELS.captionExport, request),
  // Phase 6: settings/cache/diagnostics. Payloads are validated in main;
  // file destinations are always chosen in main dialogs, never here.
  getSettings: () => ipcRenderer.invoke(CHANNELS.settingsGet),
  setSettings: (preferences: Preferences) =>
    ipcRenderer.invoke(CHANNELS.settingsSet, preferences),
  importSettings: () => ipcRenderer.invoke(CHANNELS.settingsImport),
  exportSettings: (preferences: Preferences) =>
    ipcRenderer.invoke(CHANNELS.settingsExport, preferences),
  cacheStats: () => ipcRenderer.invoke(CHANNELS.settingsCacheStats),
  clearCache: (target: CacheClearTarget) =>
    ipcRenderer.invoke(CHANNELS.settingsCacheClear, target),
  getDiagnostics: () => ipcRenderer.invoke(CHANNELS.diagnosticsGet),
  exportDiagnosticLog: (lines: string[]) =>
    ipcRenderer.invoke(CHANNELS.diagnosticsExportLog, lines),
  updateStatus: () => ipcRenderer.invoke(CHANNELS.updateStatus),
  engineInfo: () => ipcRenderer.invoke(CHANNELS.engineInfo),
  engineBench: (width: number, height: number, frames: number, threads: number) =>
    ipcRenderer.invoke(CHANNELS.engineBench, { width, height, frames, threads }),
  ffmpeg52Status: () => ipcRenderer.invoke(CHANNELS.ffmpeg52Status),
  ffmpeg52Pick: () => ipcRenderer.invoke(CHANNELS.ffmpeg52Pick),
  ffmpeg52Clear: () => ipcRenderer.invoke(CHANNELS.ffmpeg52Clear),
  transcriptionStatus: () => ipcRenderer.invoke(CHANNELS.transcriptionStatus),
  transcriptionDownload: (modelId: 'tiny' | 'base') =>
    ipcRenderer.invoke(CHANNELS.transcriptionDownload, modelId),
  transcriptionDownloadCancel: () =>
    ipcRenderer.invoke(CHANNELS.transcriptionDownloadCancel),
  transcriptionImport: (modelId: 'tiny' | 'base') =>
    ipcRenderer.invoke(CHANNELS.transcriptionImport, modelId),
  transcriptionDelete: (modelId: 'tiny' | 'base') =>
    ipcRenderer.invoke(CHANNELS.transcriptionDelete, modelId),
  transcriptionRun: (request: unknown) =>
    ipcRenderer.invoke(CHANNELS.transcriptionRun, request),
  transcriptionCancel: () => ipcRenderer.invoke(CHANNELS.transcriptionCancel),
  onTranscriptionProgress: (handler: (info: TranscriptionProgress) => void) => {
    const listener = (_e: unknown, info: TranscriptionProgress) => handler(info);
    ipcRenderer.on('transcription:progress', listener);
    return () => { ipcRenderer.removeListener('transcription:progress', listener); };
  },
  platform: process.platform,
});

contextBridge.exposeInMainWorld('yous', api);
