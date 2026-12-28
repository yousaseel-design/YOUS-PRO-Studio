// Managed decoder pool for preview/export: one media element per active
// clip instance (same asset at two timeline positions needs two decoders),
// LRU eviction with a hard entry cap, per-asset error isolation, and
// gain/pan through WebAudio when available.
import type { AudioSceneLayer, SceneLayer } from '../core/scene.js';
import type {
  CompressorSettings, DuckingSettings, EqBand, MasterAudio, TrackAudio,
} from '../core/model.js';

export interface MeterReading { peakDb: number; rmsDb: number; }
interface TrackBus {
  input: GainNode; eq: BiquadFilterNode[]; comp: DynamicsCompressorNode;
  makeup: GainNode; gain: GainNode; pan: StereoPannerNode;
  analyser: AnalyserNode; duck: GainNode; role: TrackAudio['role'];
}
interface MasterBus {
  input: GainNode; eq: BiquadFilterNode[]; comp: DynamicsCompressorNode;
  makeup: GainNode; gain: GainNode; limiter: DynamicsCompressorNode;
  analyser: AnalyserNode;
}

export interface PoolEntry {
  key: string;
  assetId: string;
  kind: 'video' | 'audio' | 'image';
  el: HTMLVideoElement | HTMLAudioElement | HTMLImageElement;
  ready: boolean;
  error: string | null;
  lastUsed: number;
  gainNode: GainNode | null;
  panNode: StereoPannerNode | null;
  trackId: string | null;
  fxKey: string;
  fxNodes: AudioNode[];
}

const MAX_ENTRIES = 12;

export class MediaPool {
  private entries = new Map<string, PoolEntry>();
  private audioCtx: AudioContext | null = null;
  private audioFailed = false;
  private trackBuses = new Map<string, TrackBus>();
  private masterBus: MasterBus | null = null;
  private ducking: DuckingSettings | null = null;
  onError: ((assetId: string, message: string) => void) | null = null;

  constructor(private useProxy: () => boolean, private proxyReady: (assetId: string) => boolean) {}

  private urlFor(assetId: string): string {
    return this.useProxy() && this.proxyReady(assetId)
      ? `app://media/${assetId}?proxy=1`
      : `app://media/${assetId}`;
  }

  private keyFor(clipId: string, assetId: string): string {
    return `${clipId}:${assetId}:${this.useProxy() && this.proxyReady(assetId) ? 'proxy' : 'orig'}`;
  }

  /** Get or create the decoder for a visual layer. Null when not usable yet. */
  sourceFor(layer: SceneLayer): TexImageSource | null {
    if (layer.kind !== 'media' || layer.assetState !== 'online') return null;
    const entry = this.ensure(layer.clipId, layer.assetId, layer.assetKind);
    if (!entry || entry.error) return null;
    if (entry.kind === 'image') {
      const img = entry.el as HTMLImageElement;
      return img.complete && img.naturalWidth > 0 ? img : null;
    }
    const video = entry.el as HTMLVideoElement;
    return video.readyState >= 2 && video.videoWidth > 0 ? video : null;
  }

  ensure(clipId: string, assetId: string, kind: 'video' | 'audio' | 'image'): PoolEntry | null {
    const key = kind === 'image' ? `image:${assetId}` : this.keyFor(clipId, assetId);
    let entry = this.entries.get(key);
    if (entry) {
      entry.lastUsed = performance.now();
      return entry;
    }
    this.evictIfNeeded();
    let el: PoolEntry['el'];
    if (kind === 'image') {
      const img = document.createElement('img');
      img.crossOrigin = 'anonymous';
      img.src = `app://media/${assetId}`;
      el = img;
    } else if (kind === 'audio') {
      const audio = document.createElement('audio');
      audio.crossOrigin = 'anonymous';
      audio.preload = 'auto';
      audio.src = `app://media/${assetId}`;
      el = audio;
    } else {
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.preload = 'auto';
      video.playsInline = true;
      video.src = this.urlFor(assetId);
      el = video;
    }
    entry = {
      key, assetId, kind, el, ready: false, error: null,
      lastUsed: performance.now(), gainNode: null, panNode: null, trackId: null, fxKey: '', fxNodes: [],
    };
    const created = entry;
    el.addEventListener('error', () => {
      created.error = 'تعذّر فك ترميز الوسيط في المعاينة';
      this.onError?.(assetId, created.error);
    }, { once: true });
    if (el instanceof HTMLMediaElement) {
      el.addEventListener('loadeddata', () => { created.ready = true; }, { once: true });
    } else {
      el.addEventListener('load', () => { created.ready = true; }, { once: true });
    }
    this.entries.set(key, entry);
    return entry;
  }

  private evictIfNeeded(): void {
    while (this.entries.size >= MAX_ENTRIES) {
      let oldest: PoolEntry | null = null;
      for (const entry of this.entries.values()) {
        if (!oldest || entry.lastUsed < oldest.lastUsed) oldest = entry;
      }
      if (!oldest) break;
      this.disposeEntry(oldest);
      this.entries.delete(oldest.key);
    }
  }

  private disposeEntry(entry: PoolEntry): void {
    if (entry.el instanceof HTMLMediaElement) {
      entry.el.pause();
      entry.el.removeAttribute('src');
      entry.el.load();
    }
    try { entry.gainNode?.disconnect(); } catch { /* already gone */ }
    try { entry.panNode?.disconnect(); } catch { /* already gone */ }
  }

  clear(): void {
    for (const entry of this.entries.values()) this.disposeEntry(entry);
    this.entries.clear();
  }

  get size(): number { return this.entries.size; }

  private makeEq(ctx: AudioContext): BiquadFilterNode[] {
    return (['lowshelf', 'peaking', 'peaking', 'highshelf'] as BiquadFilterType[])
      .map((type) => { const f = ctx.createBiquadFilter(); f.type = type; f.gain.value = 0; return f; });
  }
  private applyEq(nodes: BiquadFilterNode[], eq: EqBand[]): void {
    nodes.forEach((node, i) => {
      const band = eq[i];
      if (!band) { node.gain.value = 0; return; }
      node.frequency.value = Math.min(20000, Math.max(20, band.freq));
      node.gain.value = band.gainDb;
      node.Q.value = Math.min(18, Math.max(0.1, band.q));
    });
  }
  private applyComp(node: DynamicsCompressorNode, makeup: GainNode, c: CompressorSettings): void {
    node.threshold.value = c.enabled ? c.thresholdDb : 0;
    node.ratio.value = c.enabled ? c.ratio : 1;
    node.attack.value = c.attackMs / 1000;
    node.release.value = c.releaseMs / 1000;
    node.knee.value = 6;
    makeup.gain.value = c.enabled ? Math.pow(10, c.makeupDb / 20) : 1;
  }
  private ensureMaster(master: MasterAudio): MasterBus | null {
    if (!this.audioCtx) return null;
    const ctx = this.audioCtx;
    if (!this.masterBus) {
      const input = ctx.createGain();
      const eq = this.makeEq(ctx);
      const comp = ctx.createDynamicsCompressor();
      const makeup = ctx.createGain();
      const gain = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.ratio.value = 20; limiter.knee.value = 0;
      limiter.attack.value = 0.001; limiter.release.value = 0.1;
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      input.connect(eq[0]!); eq[0]!.connect(eq[1]!); eq[1]!.connect(eq[2]!); eq[2]!.connect(eq[3]!);
      eq[3]!.connect(comp); comp.connect(makeup); makeup.connect(gain);
      gain.connect(limiter); limiter.connect(analyser); analyser.connect(ctx.destination);
      this.masterBus = { input, eq, comp, makeup, gain, limiter, analyser };
    }
    const m = this.masterBus;
    this.applyEq(m.eq, master.eq);
    this.applyComp(m.comp, m.makeup, master.compressor);
    m.gain.gain.value = Math.pow(10, master.gainDb / 20);
    m.limiter.threshold.value = master.limiterCeilingDb;
    return m;
  }
  private ensureTrackBus(trackId: string, ta: TrackAudio, master: MasterAudio): TrackBus | null {
    const masterBus = this.ensureMaster(master);
    if (!masterBus || !this.audioCtx) return null;
    const ctx = this.audioCtx;
    let bus = this.trackBuses.get(trackId);
    if (!bus) {
      const input = ctx.createGain();
      const eq = this.makeEq(ctx);
      const comp = ctx.createDynamicsCompressor();
      const makeup = ctx.createGain();
      const gain = ctx.createGain();
      const pan = ctx.createStereoPanner();
      const analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      const duck = ctx.createGain();
      input.connect(eq[0]!); eq[0]!.connect(eq[1]!); eq[1]!.connect(eq[2]!); eq[2]!.connect(eq[3]!);
      eq[3]!.connect(comp); comp.connect(makeup); makeup.connect(gain);
      gain.connect(pan); pan.connect(analyser); analyser.connect(duck);
      duck.connect(masterBus.input);
      bus = { input, eq, comp, makeup, gain, pan, analyser, duck, role: ta.role };
      this.trackBuses.set(trackId, bus);
    }
    bus.role = ta.role;
    this.applyEq(bus.eq, ta.eq);
    this.applyComp(bus.comp, bus.makeup, ta.compressor);
    bus.gain.gain.value = Math.pow(10, ta.gainDb / 20);
    bus.pan.pan.value = Math.min(1, Math.max(-1, ta.pan));
    return bus;
  }
  /** Live peak/RMS meters per track bus plus master (dBFS, -inf floored). */
  meters(): { tracks: Map<string, MeterReading>; master: MeterReading } {
    const read = (analyser: AnalyserNode | undefined): MeterReading => {
      if (!analyser) return { peakDb: -90, rmsDb: -90 };
      const buf = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buf);
      let peak = 0, sum = 0;
      for (const v of buf) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
      const rms = Math.sqrt(sum / buf.length);
      const db = (v: number) => v <= 0 ? -90 : Math.max(-90, 20 * Math.log10(v));
      return { peakDb: db(peak), rmsDb: db(rms) };
    };
    const tracks = new Map<string, MeterReading>();
    for (const [id, bus] of this.trackBuses) tracks.set(id, read(bus.analyser));
    return { tracks, master: read(this.masterBus?.analyser) };
  }
  private updateDucking(): void {
    if (!this.audioCtx) return;
    const d = this.ducking;
    let voiceDb = -90;
    for (const bus of this.trackBuses.values()) {
      if (bus.role !== 'voice') continue;
      const buf = new Float32Array(bus.analyser.fftSize);
      bus.analyser.getFloatTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v));
      if (peak > 0) voiceDb = Math.max(voiceDb, 20 * Math.log10(peak));
    }
    const active = Boolean(d?.enabled) && voiceDb > (d?.thresholdDb ?? -90);
    for (const bus of this.trackBuses.values()) {
      if (bus.role !== 'music') continue;
      const target = active && d ? Math.pow(10, -d.amountDb / 20) : 1;
      const tc = active && d ? d.attackMs / 1000 / 3 : (d ? d.releaseMs / 1000 / 3 : 0.05);
      bus.duck.gain.setTargetAtTime(target, this.audioCtx.currentTime, Math.max(0.005, tc));
    }
  }

  private ensureAudioGraph(entry: PoolEntry, layer: AudioSceneLayer, master: MasterAudio): boolean {
    if (this.audioFailed || !(entry.el instanceof HTMLMediaElement)) return false;
    try {
      if (!this.audioCtx) this.audioCtx = new AudioContext();
      const bus = this.ensureTrackBus(layer.trackId, layer.trackAudio, master);
      if (!bus) return false;
      if (!entry.gainNode || !entry.panNode) {
        const source = this.audioCtx.createMediaElementSource(entry.el);
        entry.gainNode = this.audioCtx.createGain();
        entry.panNode = this.audioCtx.createStereoPanner();
        source.connect(entry.gainNode);
        entry.gainNode.connect(entry.panNode);
        entry.trackId = null;
      }
      if (entry.trackId !== layer.trackId) {
        try { entry.panNode.disconnect(); } catch { /* not connected yet */ }
        entry.panNode.connect(bus.input);
        entry.trackId = layer.trackId;
      }
      this.applyPreviewFx(entry, layer);
      if (this.audioCtx.state === 'suspended') void this.audioCtx.resume().catch(() => undefined);
      return true;
    } catch {
      this.audioFailed = true;
      return false;
    }
  }

  /**
   * 5.1 preview approximation of clip audio FX with WebAudio nodes:
   * hum notches, de-esser high-shelf cut, feed-forward echo taps.
   * Pitch shift, spectral denoise and reverse are exact in export;
   * preview documents them as limits instead of faking them.
   */
  private applyPreviewFx(entry: PoolEntry, layer: AudioSceneLayer): void {
    if (!this.audioCtx || !entry.gainNode || !entry.panNode) return;
    const fx = layer.audioFx;
    const key = fx ? JSON.stringify(fx) : '';
    if (key === entry.fxKey) return;
    entry.fxKey = key;
    for (const n of entry.fxNodes) { try { n.disconnect(); } catch { /* gone */ } }
    entry.fxNodes = [];
    try { entry.gainNode.disconnect(); } catch { /* not connected */ }
    if (!fx) { entry.gainNode.connect(entry.panNode); return; }
    const ctx = this.audioCtx;
    let head: AudioNode = entry.gainNode;
    const add = (node: AudioNode) => { head.connect(node); head = node; entry.fxNodes.push(node); };
    if (fx.humAmount > 0) {
      for (const mult of [1, 2, 3]) {
        const notch = ctx.createBiquadFilter();
        notch.type = 'notch';
        notch.frequency.value = fx.humHz * mult;
        notch.Q.value = 12;
        add(notch);
      }
    }
    if (fx.deess > 0) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = 6000;
      shelf.gain.value = -12 * fx.deess;
      add(shelf);
    }
    if (fx.echoMix > 0) {
      const dry = ctx.createGain(); dry.gain.value = 1 - fx.echoMix * 0.5;
      const wet = ctx.createGain(); wet.gain.value = fx.echoMix;
      const delay = ctx.createDelay(2);
      delay.delayTime.value = fx.echoDelayMs / 1000;
      const merge = ctx.createGain();
      head.connect(dry); dry.connect(merge);
      head.connect(delay); delay.connect(wet); wet.connect(merge);
      entry.fxNodes.push(dry, wet, delay, merge);
      head = merge;
    }
    head.connect(entry.panNode);
  }

  /**
   * Sync decoders to the playhead: active audio layers play with gain/pan,
   * visual layers seek to their source time, everything else pauses.
   * Drift beyond tolerance is corrected with a seek.
   */
  sync(
    visualLayers: SceneLayer[],
    audioLayers: AudioSceneLayer[],
    frame: number,
    fps: number,
    playing: boolean,
    master?: MasterAudio,
    ducking?: DuckingSettings,
  ): void {
    this.ducking = ducking ?? null;
    if (master && this.audioCtx) this.ensureMaster(master);
    const activeKeys = new Set<string>();
    const seekTo = (entry: PoolEntry, targetSec: number, tolerance: number) => {
      const media = entry.el as HTMLMediaElement;
      if (media.readyState >= 1 && Math.abs(media.currentTime - targetSec) > tolerance) {
        try { media.currentTime = targetSec; } catch { /* metadata pending */ }
      }
    };

    for (const layer of visualLayers) {
      if (layer.kind !== 'media' || layer.assetKind === 'image') continue;
      const entry = this.ensure(layer.clipId, layer.assetId, 'video');
      if (!entry || entry.error) continue;
      activeKeys.add(entry.key);
      const media = entry.el as HTMLVideoElement;
      const hasAudioLayer = audioLayers.some((a) => a.clipId === layer.clipId);
      media.playbackRate = Math.min(4, Math.max(0.25, layer.speed));
      if (!hasAudioLayer) media.muted = true;
      const reversed = audioLayers.some((a) => a.clipId === layer.clipId && a.reverse);
      if (reversed && playing) {
        if (!media.paused) media.pause();
        seekTo(entry, layer.sourceTimeSec, 0.5 / fps);
      } else {
        seekTo(entry, layer.sourceTimeSec, playing ? 0.3 : 0.5 / fps);
        if (playing && media.paused) void media.play().catch(() => undefined);
        if (!playing && !media.paused) media.pause();
      }
    }

    for (const layer of audioLayers) {
      const kind = this.entries.get(this.keyFor(layer.clipId, layer.assetId))?.kind ?? 'audio';
      const entry = this.ensure(layer.clipId, layer.assetId, kind === 'video' ? 'video' : 'audio');
      if (!entry || entry.error) continue;
      activeKeys.add(entry.key);
      const media = entry.el as HTMLMediaElement;
      const targetSec = layer.sourceTimeSec
        ?? layer.sourceInSec + ((frame - layer.startFrame) / fps) * layer.speed;
      const effSpeed = layer.effectiveSpeed ?? layer.speed;
      media.playbackRate = Math.min(4, Math.max(0.25, effSpeed));
      const gain = Math.pow(10, layer.gainDb / 20);
      if (master && this.ensureAudioGraph(entry, layer, master) && entry.gainNode && entry.panNode) {
        media.muted = false;
        media.volume = 1;
        entry.gainNode.gain.value = Math.min(4, gain);
        entry.panNode.pan.value = Math.min(1, Math.max(-1, layer.pan));
      } else {
        media.muted = false;
        media.volume = Math.min(1, gain);
      }
      if (layer.reverse) {
        // Media elements cannot play backwards: step-seek per frame so the
        // picture is exact; reversed audio itself is exact in export and
        // silent in preview (documented limit).
        if (!media.paused) media.pause();
        seekTo(entry, targetSec, 0.5 / fps);
      } else {
        seekTo(entry, targetSec, playing ? 0.3 : 0.5 / fps);
        if (playing && media.paused) void media.play().catch(() => undefined);
        if (!playing && !media.paused) media.pause();
      }
    }

    this.updateDucking();
    // Pause decoders that are no longer active (error isolation: others keep going).
    for (const entry of this.entries.values()) {
      if (activeKeys.has(entry.key)) continue;
      if (entry.el instanceof HTMLMediaElement && !entry.el.paused) entry.el.pause();
    }
  }

  pauseAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.el instanceof HTMLMediaElement) entry.el.pause();
    }
  }

  /** Export: seek a layer's decoder to its source time and wait for the frame. */
  async prepareForExport(layer: SceneLayer): Promise<TexImageSource | null> {
    if (layer.kind !== 'media' || layer.assetState !== 'online') return null;
    const entry = this.ensure(layer.clipId, layer.assetId, layer.assetKind);
    if (!entry || entry.error) return null;
    if (entry.kind === 'image') {
      const img = entry.el as HTMLImageElement;
      if (!img.complete || img.naturalWidth === 0) {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 5000);
        });
      }
      return img.naturalWidth > 0 ? img : null;
    }
    const video = entry.el as HTMLVideoElement;
    video.muted = true;
    if (video.readyState < 1) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('loadedmetadata', done, { once: true });
        video.addEventListener('error', done, { once: true });
        setTimeout(done, 8000);
      });
    }
    if (entry.error || video.videoWidth === 0) return null;
    const target = layer.sourceTimeSec;
    if (Math.abs(video.currentTime - target) > 0.001) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.addEventListener('seeked', done, { once: true });
        setTimeout(done, 8000);
        try { video.currentTime = target; } catch { resolve(); }
      });
    }
    return video.readyState >= 2 ? video : null;
  }
}

