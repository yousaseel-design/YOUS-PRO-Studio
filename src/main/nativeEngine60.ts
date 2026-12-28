/**
 * 6.0 Hybrid Media Engine — main-process client for the native C++ core.
 *
 * The renderer never supplies a path: the binary is resolved here from
 * $YOUS_NATIVE_DIR (tests/dev), <resourcesPath>/native/<platform>-<arch>
 * (packaged), or <appPath>/native/build (development checkout). The engine
 * runs as one persistent child process speaking a length-framed protocol
 * (uint32 LE header length + JSON header + binary payload). Every request
 * is size-bounded and time-bounded; a crashed engine is restarted once and
 * then reported unavailable so callers fall back to the JS/Canvas2D path
 * explicitly instead of failing silently.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface NativeEngineInfo60 {
  available: boolean;
  version: string | null;
  binaryPath: string | null;
  cpuThreads: number;
  simd: string[];
  gpuDeviceNode: boolean;
  backends: string[];
  error: string | null;
}

export interface NativeBench60 {
  width: number; height: number; frames: number; threads: number;
  op: string; ms: number; fps: number; checksum: number; simd: string;
}

const MAX_HEADER = 64 * 1024;
const MAX_PAYLOAD = 256 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 30_000;

export function nativeBinaryCandidates60(opts: {
  resourcesPath?: string; appPath?: string;
  platform?: string; arch?: string; env?: NodeJS.ProcessEnv;
}): string[] {
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const exe = platform === 'win32' ? 'yous-engine.exe' : 'yous-engine';
  const key = `${platform}-${arch}`;
  const out: string[] = [];
  const envDir = (opts.env ?? process.env).YOUS_NATIVE_DIR;
  if (envDir) out.push(path.join(envDir, exe));
  if (opts.resourcesPath) {
    out.push(path.join(opts.resourcesPath, 'native', key, exe));
    out.push(path.join(opts.resourcesPath, 'native', exe));
  }
  if (opts.appPath) {
    out.push(path.join(opts.appPath, 'native', 'build', exe));
    out.push(path.join(opts.appPath, '..', 'native', 'build', exe));
    out.push(path.join(opts.appPath, 'native', 'bin', key, exe));
  }
  return out;
}

interface Pending {
  resolve: (v: { header: Record<string, unknown>; payload: Buffer }) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class NativeEngine60 {
  private child: ChildProcessWithoutNullStreams | null = null;
  private buffer = Buffer.alloc(0);
  private pending: Pending[] = [];
  private restarts = 0;
  private infoCache: NativeEngineInfo60 | null = null;
  readonly binaryPath: string | null;

  constructor(opts: { resourcesPath?: string; appPath?: string } = {}) {
    this.binaryPath = nativeBinaryCandidates60(opts).find((p) => existsSync(p)) ?? null;
  }

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) return this.child;
    if (!this.binaryPath) throw new Error('المحرك الأصلي غير موجود (native engine missing)');
    const child = spawn(this.binaryPath, ['serve'], {
      stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true,
    });
    this.child = child;
    this.buffer = Buffer.alloc(0);
    child.stdout.on('data', (chunk: Buffer) => this.onData(chunk));
    child.stderr.on('data', () => { /* engine diagnostics stay in main */ });
    child.on('exit', () => {
      if (this.child === child) this.child = null;
      const err = new Error('توقف المحرك الأصلي (native engine exited)');
      for (const p of this.pending.splice(0)) { clearTimeout(p.timer); p.reject(err); }
    });
    child.on('error', () => { /* surfaced via exit/pending rejection */ });
    return child;
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 4) return;
      const headerLen = this.buffer.readUInt32LE(0);
      if (headerLen > MAX_HEADER) { this.kill(); return; }
      if (this.buffer.length < 4 + headerLen) return;
      let header: Record<string, unknown>;
      try {
        header = JSON.parse(this.buffer.subarray(4, 4 + headerLen).toString('utf8'));
      } catch { this.kill(); return; }
      const payloadBytes = Number(header.payloadBytes ?? 0);
      if (!Number.isInteger(payloadBytes) || payloadBytes < 0 || payloadBytes > MAX_PAYLOAD) {
        this.kill(); return;
      }
      if (this.buffer.length < 4 + headerLen + payloadBytes) return;
      const payload = Buffer.from(
        this.buffer.subarray(4 + headerLen, 4 + headerLen + payloadBytes));
      this.buffer = this.buffer.subarray(4 + headerLen + payloadBytes);
      const pending = this.pending.shift();
      if (pending) { clearTimeout(pending.timer); pending.resolve({ header, payload }); }
    }
  }

  private kill(): void {
    try { this.child?.kill(); } catch { /* already gone */ }
    this.child = null;
  }

  async request(
    header: Record<string, unknown>, payload: Buffer = Buffer.alloc(0),
  ): Promise<{ header: Record<string, unknown>; payload: Buffer }> {
    if (payload.length > MAX_PAYLOAD) throw new Error('حمولة المحرك كبيرة جداً');
    const attempt = async (): Promise<{ header: Record<string, unknown>; payload: Buffer }> => {
      const child = this.ensureChild();
      const head = Buffer.from(JSON.stringify({ ...header, payloadBytes: payload.length }), 'utf8');
      const frame = Buffer.alloc(4 + head.length + payload.length);
      frame.writeUInt32LE(head.length, 0);
      head.copy(frame, 4);
      payload.copy(frame, 4 + head.length);
      const result = new Promise<{ header: Record<string, unknown>; payload: Buffer }>(
        (resolve, reject) => {
          const timer = setTimeout(() => {
            this.kill();
            reject(new Error('انتهت مهلة المحرك الأصلي (native engine timeout)'));
          }, REQUEST_TIMEOUT_MS);
          this.pending.push({ resolve, reject, timer });
        });
      child.stdin.write(frame);
      return result;
    };
    try {
      return await attempt();
    } catch (err) {
      if (this.restarts >= 1) throw err;
      this.restarts += 1;
      this.kill();
      return attempt();
    }
  }

  async info(): Promise<NativeEngineInfo60> {
    if (this.infoCache) return this.infoCache;
    if (!this.binaryPath) {
      this.infoCache = {
        available: false, version: null, binaryPath: null, cpuThreads: 0,
        simd: [], gpuDeviceNode: false, backends: [],
        error: 'لم يُبنَ المحرك الأصلي لهذه المنصة أو لم يُضمَّن في الحزمة',
      };
      return this.infoCache;
    }
    try {
      const { header } = await this.request({ cmd: 'info' });
      const cpu = (header.cpu ?? {}) as Record<string, unknown>;
      const simdFlags = ['sse2', 'avx2', 'avx512f', 'avx512bw', 'fma', 'neon']
        .filter((k) => cpu[k] === true);
      const backends = Array.isArray(header.backends)
        ? header.backends.map((b) => {
            const o = (b ?? {}) as Record<string, unknown>;
            return `${String(o.name ?? '?')}:${o.available === true ? 'available' : 'unavailable'}`;
          })
        : [];
      this.infoCache = {
        available: header.ok !== false,
        version: typeof header.version === 'string' ? header.version : null,
        binaryPath: this.binaryPath,
        cpuThreads: Number(header.logicalCores ?? cpu.threads ?? 0),
        simd: simdFlags.length ? simdFlags
          : (typeof header.simd === 'string' ? [header.simd] : []),
        gpuDeviceNode: header.hasDri === true,
        backends,
        error: null,
      };
    } catch (err) {
      this.infoCache = {
        available: false, version: null, binaryPath: this.binaryPath,
        cpuThreads: 0, simd: [], gpuDeviceNode: false, backends: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
    return this.infoCache;
  }

  /** Process one RGBA frame natively; returns the processed frame. */
  async processFrame(
    op: 'color' | 'blur' | 'denoise' | 'sharpen' | 'flip',
    width: number, height: number, rgba: Buffer,
    params: Record<string, number> = {}, threads = 0,
  ): Promise<{ rgba: Buffer; ms: number; checksum: number }> {
    if (rgba.length !== width * height * 4) throw new Error('حجم الإطار لا يطابق الأبعاد');
    const { header, payload } = await this.request(
      { cmd: 'processFrame', op, width, height, params, threads }, rgba);
    if (header.ok === false) throw new Error(String(header.error ?? 'native frame error'));
    if (payload.length !== rgba.length) throw new Error('رد المحرك بحجم غير متوقع');
    return { rgba: payload, ms: Number(header.ms ?? 0), checksum: Number(header.checksum ?? 0) };
  }

  async bench(width: number, height: number, frames: number, threads: number,
    op = 'color'): Promise<NativeBench60> {
    const { header } = await this.request({ cmd: 'bench', width, height, frames, threads, op });
    if (header.ok === false) throw new Error(String(header.error ?? 'native bench error'));
    return {
      width, height, frames, threads, op,
      ms: Number(header.ms ?? 0), fps: Number(header.fps ?? 0),
      checksum: Number(header.checksum ?? 0),
      simd: typeof header.simd === 'string' ? header.simd : '',
    };
  }

  dispose(): void {
    this.kill();
    for (const p of this.pending.splice(0)) {
      clearTimeout(p.timer);
      p.reject(new Error('أُغلق المحرك الأصلي'));
    }
  }
}

/** Parse `ffmpeg -encoders` output for hardware encoders actually listed. */
export function parseHwEncoders60(encodersText: string): string[] {
  const known = [
    'h264_nvenc', 'hevc_nvenc', 'av1_nvenc',
    'h264_qsv', 'hevc_qsv', 'av1_qsv',
    'h264_amf', 'hevc_amf', 'av1_amf',
    'h264_vaapi', 'hevc_vaapi', 'av1_vaapi',
    'h264_videotoolbox', 'hevc_videotoolbox',
  ];
  return known.filter((name) => new RegExp(`^\\s*V[^\\s]*\\s+${name}\\s`, 'm').test(encodersText));
}

/** Map a logical codec + hardware family to the FFmpeg encoder name. */
export function hwEncoderName60(codec: string, family: string): string | null {
  const map: Record<string, Record<string, string>> = {
    h264: {
      nvenc: 'h264_nvenc', qsv: 'h264_qsv', amf: 'h264_amf',
      vaapi: 'h264_vaapi', videotoolbox: 'h264_videotoolbox',
    },
    h265: {
      nvenc: 'hevc_nvenc', qsv: 'hevc_qsv', amf: 'hevc_amf',
      vaapi: 'hevc_vaapi', videotoolbox: 'hevc_videotoolbox',
    },
    av1: { nvenc: 'av1_nvenc', qsv: 'av1_qsv', amf: 'av1_amf', vaapi: 'av1_vaapi' },
  };
  return map[codec]?.[family] ?? null;
}

export const HW_FAMILIES60 = ['nvenc', 'qsv', 'amf', 'vaapi', 'videotoolbox'] as const;
