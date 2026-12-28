// Phase-4 audio workspace: mixer strips per track + master (gain/pan/
// mute/solo/role, live peak/RMS meters), 4-band parametric EQ with response
// curve, compressor/limiter, BS.1770 loudness measurement + normalization
// target, ducking, silence detection/removal and voice-over recording.
// Every control writes through core commands via the host (undoable).
//
// 5.5 Premium (same audio processing, clearer surface): waveform with dB
// gridlines + used-region shading + peak readout, spectrogram axis labels,
// mixer track-colour stripes + pan L/C/R labels + peak-hold meters, EQ
// frequency labels + reset, section hints, double-click slider reset,
// Arabic/English labels via ui54-i18n (host.locale / setLocale).
import {
  eqResponseDb, type CompressorSettings, type DuckingSettings, type EqBand,
  type MasterAudio, type TrackAudio, type TrackRole,
} from '../core/audio.js';
import {
  defaultAudioFx, normalizeAudioFx, type AudioFxSettings,
} from '../core/timeAudio51.js';
import type { Clip, MediaAsset, Sequence, Track } from '../core/model.js';
import type { LoudnessMixResult, SilenceRegion, SpectrogramResult } from '../shared/ipc.js';
import type { MeterReading } from './mediaPool.js';
import {
  currentReducedMotion55, t54, REDUCED_MOTION_CLASS55, type Ui54Locale,
} from './ui54-i18n.js';
import { trackColor55 } from './ui54-timeline.js';

/** Pan position as an i18n key: left / center / right (5.5). */
export function panLabelKey55(pan: number): string {
  if (pan < -0.05) return 'audio.panLeft';
  if (pan > 0.05) return 'audio.panRight';
  return 'audio.panCenter';
}

/** Meter bar percentage for a peak level (floor -60 dB, ceiling 0 dB). */
export function meterPercent55(peakDb: number): number {
  return Math.min(100, Math.max(0, ((peakDb + 60) / 60) * 100));
}

/** Peak level in dBFS from waveform peaks; -Infinity-safe (-90 floor). */
export function peakDb55(
  peaks: readonly { min: number; max: number }[],
): number {
  let amp = 0;
  for (const peak of peaks) {
    amp = Math.max(amp, Math.abs(peak.max), Math.abs(peak.min));
  }
  if (amp <= 0) return -90;
  return Math.max(-90, 20 * Math.log10(amp));
}

/**
 * Fraction of the source waveform the clip actually uses (5.5 shading):
 * [start, end] in 0..1 of the source duration, clamped and ordered.
 */
export function waveformRegion55(
  sourceInSec: number, sourceOutSec: number, sourceDurationSec: number,
): { start: number; end: number } {
  if (sourceDurationSec <= 0) return { start: 0, end: 1 };
  const start = Math.min(1, Math.max(0, sourceInSec / sourceDurationSec));
  const end = Math.min(1, Math.max(start, sourceOutSec / sourceDurationSec));
  return { start, end };
}

export interface AudioPanelHost {
  getSequence(): Sequence;
  getSelectedClip(): { track: Track; clip: Clip } | undefined;
  applyTrackAudio(label: string, trackId: string, audio: TrackAudio, coalesceKey?: string): boolean;
  applyMaster(label: string, master: MasterAudio, coalesceKey?: string): boolean;
  applyDucking(label: string, ducking: DuckingSettings, coalesceKey?: string): boolean;
  setTrackMuted(trackId: string, muted: boolean): void;
  meters(): { tracks: Map<string, MeterReading>; master: MeterReading };
  status(message: string, isError?: boolean): void;
  measureLoudness(): Promise<LoudnessMixResult>;
  detectSilence(assetId: string, thresholdDb: number, minDurationSec: number): Promise<SilenceRegion[]>;
  spectrogram(assetId: string): Promise<SpectrogramResult>;
  removeSilence(clip: Clip, trackId: string, regions: SilenceRegion[], paddingSec: number): boolean;
  prepareRecording(): Promise<boolean>;
  saveRecording(wav: Uint8Array, name: string): Promise<MediaAsset>;
  addRecordingToTimeline(asset: MediaAsset, latencyMs: number): void;
  fps(): number;
  /** 5.4 waveform: real peaks of the selected clip's source, served from
   *  main's waveform cache (wired by main.ts). Without it the panel
   *  shows an honest hint instead of a fake waveform. */
  getWaveformPeaks?: (assetId: string) => { peaks: { min: number; max: number }[]; durationSec: number } | null;
  requestWaveform?: (assetId: string) => Promise<{ peaks: { min: number; max: number }[]; durationSec: number }>;
  /** 5.4 clip audio FX (denoise/de-esser/…) — undoable via host.run. */
  applyClipAudioFx?: (label: string, clipId: string, fx: AudioFxSettings) => boolean;
  /** 5.5 UI locale; defaults to Arabic when the host does not provide one. */
  locale?: () => Ui54Locale;
}

/**
 * Draw real waveform peaks (min/max per bucket) on a canvas. 5.5 adds a
 * vertical gradient, -6/-12/-24 dB gridlines and optional used-region
 * shading (fractions of the source) — data is unchanged.
 */
export function drawWaveformPeaks(
  ctx: CanvasRenderingContext2D,
  peaks: readonly { min: number; max: number }[],
  w: number, h: number, playheadSec?: number, durationSec?: number,
  region?: { start: number; end: number },
): void {
  ctx.fillStyle = '#101218';
  ctx.fillRect(0, 0, w, h);
  if (region) {
    ctx.fillStyle = 'rgba(79,140,255,0.13)';
    ctx.fillRect(region.start * w, 0, Math.max(1, (region.end - region.start) * w), h);
    ctx.fillStyle = 'rgba(255,179,64,0.9)';
    ctx.fillRect(region.start * w, 0, 1.5, h);
    ctx.fillRect(region.end * w - 1.5, 0, 1.5, h);
  }
  // dB gridlines: amplitude 0.5=-6dB, 0.25=-12dB, 0.063=-24dB.
  ctx.font = '10px Consolas, monospace';
  ctx.textAlign = 'left';
  for (const [amp, label] of [[0.5, '-6'], [0.25, '-12'], [0.063, '-24']] as const) {
    const yTop = h / 2 - amp * (h / 2 - 2);
    const yBot = h / 2 + amp * (h / 2 - 2);
    ctx.strokeStyle = 'rgba(138,144,166,0.22)';
    ctx.beginPath(); ctx.moveTo(0, yTop); ctx.lineTo(w, yTop); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, yBot); ctx.lineTo(w, yBot); ctx.stroke();
    ctx.fillStyle = '#8a90a6';
    ctx.fillText(label, 4, yTop - 2);
  }
  ctx.strokeStyle = '#2a2f42';
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  if (peaks.length === 0) return;
  const bw = w / peaks.length;
  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, '#7db4ff');
  gradient.addColorStop(0.5, '#3b82f6');
  gradient.addColorStop(1, '#7db4ff');
  ctx.fillStyle = gradient;
  for (let i = 0; i < peaks.length; i++) {
    const peak = peaks[i]!;
    const top = h / 2 - Math.max(0, peak.max) * (h / 2 - 2);
    const bottom = h / 2 - Math.min(0, peak.min) * (h / 2 - 2);
    ctx.fillRect(i * bw, top, Math.max(1, bw - 0.5), Math.max(1, bottom - top));
  }
  if (playheadSec !== undefined && durationSec && durationSec > 0) {
    const x = (playheadSec / durationSec) * w;
    ctx.fillStyle = '#ffd34d';
    ctx.fillRect(x - 1, 0, 2, h);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function clone<T>(v: T): T { return JSON.parse(JSON.stringify(v)) as T; }

const EQ_LABEL_KEYS = ['audio.eqLowShelf', 'audio.eqPeak1', 'audio.eqPeak2', 'audio.eqHighShelf'];

export class AudioPanel {
  private meterEls = new Map<string, { bar: HTMLElement; label: HTMLElement }>();
  private loudnessText = 'لم يُقَس بعد — اضغط «قياس جهارة المزيج».';
  private silenceRegions: SilenceRegion[] = [];
  private silenceClipId: string | null = null;
  private silenceThresholdDb = -40;
  private silenceMinSec = 0.5;
  private silencePaddingSec = 0.1;
  private latencyMs = 0;
  private recording: {
    stream: MediaStream; ctx: AudioContext; processor: ScriptProcessorNode;
    chunks: Float32Array[]; sampleRate: number;
  } | null = null;
  private recordStartedAt = 0;
  private recordTimer = 0;

  private locale: Ui54Locale;
  private peakHold = new Map<string, { db: number; at: number }>();

  constructor(private root: HTMLElement, private host: AudioPanelHost) {
    this.locale = host.locale?.() ?? 'ar';
  }

  /** 5.5: switch panel language live; project/audio state is untouched. */
  setLocale(locale: Ui54Locale): void {
    this.locale = locale;
    this.render(true);
  }

  private t(key: string): string {
    return t54(this.locale, key);
  }

  private sectionHead(titleKey: string, hintKey?: string): HTMLElement {
    const head = el('div', 'ui55-section-head');
    head.append(el('h3', undefined, this.t(titleKey)));
    if (hintKey) head.append(el('p', 'hint ui55-section-hint', this.t(hintKey)));
    return head;
  }

  private slider(
    label: string, value: number, min: number, max: number, step: number,
    format: (v: number) => string, onValue: (v: number) => void,
    opts: { hint?: string; defaultValue?: number } = {},
  ): HTMLElement {
    const row = el('div', 'slider-row ui55-slider-row');
    const input = el('input', 'ui55-slider');
    input.type = 'range';
    input.min = String(min); input.max = String(max); input.step = String(step);
    input.value = String(value);
    input.setAttribute('aria-label', label);
    const resetHint = opts.defaultValue !== undefined
      ? this.t('common.doubleClickReset') : '';
    input.title = [opts.hint, resetHint].filter(Boolean).join(' — ');
    const val = el('span', 'val ui55-val', format(value));
    val.dir = 'ltr';
    input.addEventListener('input', () => {
      const v = Number(input.value);
      val.textContent = format(v);
      onValue(v);
    });
    input.addEventListener('change', () => this.render(true));
    if (opts.defaultValue !== undefined) {
      const def = opts.defaultValue;
      const reset = () => {
        input.value = String(def);
        val.textContent = format(def);
        onValue(def);
        this.render(true);
      };
      input.addEventListener('dblclick', reset);
      val.title = resetHint;
      val.addEventListener('dblclick', reset);
    }
    const labelEl = el('span', 'ui55-slider-label', label);
    if (opts.hint) labelEl.title = opts.hint;
    row.append(labelEl, input, val);
    return row;
  }

  private meter(key: string): HTMLElement {
    const wrap = el('div');
    const meter = el('div', 'meter ui55-meter');
    const bar = el('div');
    meter.append(bar);
    const label = el('div', 'meter-label', 'peak -90.0 dB · rms -90.0 dB');
    wrap.append(meter, label);
    this.meterEls.set(key, { bar, label });
    return wrap;
  }

  /** Update meter bars without rebuilding the panel (called on a timer). */
  refreshMeters(): void {
    if (this.meterEls.size === 0) return;
    const { tracks, master } = this.host.meters();
    const now = performance.now();
    const set = (key: string, reading: MeterReading | undefined) => {
      const els = this.meterEls.get(key);
      if (!els || !reading) return;
      els.bar.style.width = `${meterPercent55(reading.peakDb)}%`;
      // 5.5 peak-hold (1.2s) + near-clip warning class above -1 dB.
      const hold = this.peakHold.get(key);
      if (!hold || reading.peakDb >= hold.db || now - hold.at > 1200) {
        this.peakHold.set(key, { db: reading.peakDb, at: now });
      }
      const held = this.peakHold.get(key)!.db;
      els.bar.classList.toggle('ui55-meter-hot', reading.peakDb > -1);
      els.label.textContent =
        `peak ${reading.peakDb.toFixed(1)} dB · hold ${held.toFixed(1)} dB`
        + ` · rms ${reading.rmsDb.toFixed(1)} dB`;
    };
    for (const [id, reading] of tracks) set(id, reading);
    set('__master', master);
  }

  private eqEditor(
    eq: EqBand[], apply: (label: string, mutate: (bands: EqBand[]) => void, coalesce?: string) => void,
    coalescePrefix: string,
  ): HTMLElement {
    const wrap = el('div');
    const canvas = el('canvas', 'eq-canvas ui55-eq-canvas');
    canvas.width = 260; canvas.height = 110;
    const draw = (bands: EqBand[]) => {
      const ctx = canvas.getContext('2d')!;
      const { width: w, height: h } = canvas;
      ctx.fillStyle = '#101218'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#2a2f42';
      ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
      // 5.5 frequency axis labels (log scale 20Hz..20kHz).
      ctx.fillStyle = '#8a90a6';
      ctx.font = '10px Consolas, monospace';
      ctx.textAlign = 'center';
      for (const [freq, label] of [[20, '20'], [100, '100'], [1000, '1k'],
        [10000, '10k'], [20000, '20k']] as const) {
        const x = (Math.log10(freq / 20) / 3) * w;
        ctx.fillText(label, Math.min(w - 14, Math.max(14, x)), h - 3);
        ctx.strokeStyle = 'rgba(138,144,166,0.18)';
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h - 12); ctx.stroke();
      }
      ctx.strokeStyle = '#5a8cff'; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let px = 0; px <= w; px += 2) {
        const freq = 20 * Math.pow(1000, px / w);
        const db = eqResponseDb(bands, freq);
        const y = h / 2 - (db / 24) * (h / 2 - 4);
        if (px === 0) ctx.moveTo(px, y); else ctx.lineTo(px, y);
      }
      ctx.stroke(); ctx.lineWidth = 1;
    };
    draw(eq);
    const eqHead = el('div', 'ui55-eq-head');
    eqHead.append(el('h3', undefined, this.t('audio.eq')));
    const eqReset = el('button', 'ui55-eq-reset', this.t('audio.eqReset'));
    eqReset.type = 'button';
    eqReset.title = this.t('audio.eqHint');
    eqReset.addEventListener('click', () => {
      apply('تصفير EQ', (bands) => bands.forEach((b) => { b.gainDb = 0; }));
      this.render(true);
    });
    eqHead.append(eqReset);
    wrap.append(eqHead, canvas);
    eq.forEach((band, i) => {
      const row = el('div', 'eq-band');
      row.append(el('span', undefined, this.t(EQ_LABEL_KEYS[i] ?? 'audio.eqPeak1')));
      const mk = (value: number, title: string, min: number, max: number, step: number,
        set: (b: EqBand, v: number) => void) => {
        const input = el('input');
        input.type = 'number';
        input.value = String(value);
        input.min = String(min); input.max = String(max); input.step = String(step);
        input.title = title;
        input.setAttribute('aria-label', `${this.t(EQ_LABEL_KEYS[i] ?? 'audio.eqPeak1')} ${title}`);
        input.addEventListener('input', () => {
          const v = Number(input.value);
          if (!Number.isFinite(v) || v < min || v > max) return;
          apply(`EQ ${i + 1}`, (bands) => set(bands[i]!, v), `${coalescePrefix}:eq${i}`);
          const current = this.currentEq(coalescePrefix);
          if (current) draw(current);
        });
        input.addEventListener('change', () => this.render(true));
        return input;
      };
      row.append(
        mk(band.freq, 'التردد Hz', 20, 20000, 10, (b, v) => { b.freq = v; }),
        mk(band.gainDb, 'الكسب dB', -24, 24, 0.5, (b, v) => { b.gainDb = v; }),
        mk(band.q, 'Q', 0.1, 18, 0.1, (b, v) => { b.q = v; }),
      );
      wrap.append(row);
    });
    wrap.append(el('p', 'hint ui55-section-hint', this.t('audio.eqHint')));
    return wrap;
  }

  private currentEq(coalescePrefix: string): EqBand[] | null {
    const seq = this.host.getSequence();
    if (coalescePrefix === 'master') return seq.masterAudio.eq;
    const track = seq.tracks.find((t) => `track:${t.id}` === coalescePrefix);
    return track?.audioMix.eq ?? null;
  }

  private compressorEditor(
    comp: CompressorSettings,
    apply: (label: string, mutate: (c: CompressorSettings) => void, coalesce?: string) => void,
    coalescePrefix: string,
  ): HTMLElement {
    const wrap = el('div');
    const label = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = comp.enabled;
    check.addEventListener('change', () => {
      apply('الضاغط', (c) => { c.enabled = check.checked; });
      this.render(true);
    });
    label.append(check, document.createTextNode(this.t('audio.compressor')));
    wrap.append(label, el('p', 'hint ui55-section-hint', this.t('audio.compressorHint')));
    const db = (v: number) => `${v.toFixed(1)} dB`;
    wrap.append(
      this.slider(this.t('audio.threshold'), comp.thresholdDb, -60, 0, 0.5, db,
        (v) => apply('عتبة الضاغط', (c) => { c.thresholdDb = v; }, `${coalescePrefix}:comp-th`)),
      this.slider(this.t('audio.ratio'), comp.ratio, 1, 20, 0.1, (v) => `${v.toFixed(1)}:1`,
        (v) => apply('نسبة الضاغط', (c) => { c.ratio = v; }, `${coalescePrefix}:comp-ratio`)),
      this.slider(this.t('audio.attack'), comp.attackMs, 0.1, 1000, 1, (v) => `${Math.round(v)}`,
        (v) => apply('هجوم الضاغط', (c) => { c.attackMs = v; }, `${coalescePrefix}:comp-atk`)),
      this.slider(this.t('audio.release'), comp.releaseMs, 10, 2000, 10, (v) => `${Math.round(v)}`,
        (v) => apply('تحرير الضاغط', (c) => { c.releaseMs = v; }, `${coalescePrefix}:comp-rel`)),
      this.slider(this.t('audio.makeupGain'), comp.makeupDb, 0, 24, 0.5, db,
        (v) => apply('كسب الضاغط التعويضي', (c) => { c.makeupDb = v; }, `${coalescePrefix}:comp-makeup`)),
    );
    return wrap;
  }

  render(force = false): void {
    if (!force && this.root.contains(document.activeElement)) return;
    this.meterEls.clear();
    const seq = this.host.getSequence();
    this.root.replaceChildren();
    this.root.classList.add('ui54-audio', 'ui55-audio');
    this.root.classList.toggle(REDUCED_MOTION_CLASS55, currentReducedMotion55());
    this.root.append(this.waveformSection());
    const mixer = el('div', 'mixer ui54-mixer ui55-mixer');
    this.root.append(mixer);
    const db = (v: number) => `${v.toFixed(1)} dB`;

    for (const track of seq.tracks.filter((t) => t.kind === 'audio' || t.kind === 'video')) {
      const col = el('div', 'mixer-col ui55-mixer-col');
      col.style.borderTop = `3px solid ${trackColor55(track.kind)}`;
      const kindLabel = track.kind === 'audio'
        ? this.t('common.audio') : this.t('common.video');
      col.append(el('h3', undefined, `${track.name} (${kindLabel})`), this.meter(track.id));
      const apply = (label: string, mutate: (a: TrackAudio) => void, coalesce?: string) => {
        const current = this.host.getSequence().tracks.find((t) => t.id === track.id);
        if (!current) return;
        const audio = clone(current.audioMix);
        mutate(audio);
        this.host.applyTrackAudio(label, track.id, audio, coalesce);
      };
      const toggles = el('div', 'panel-actions');
      const muteBtn = el('button', track.muted ? 'active' : undefined, this.t('audio.mute'));
      muteBtn.setAttribute('aria-pressed', String(track.muted));
      muteBtn.title = this.t('timeline.trackMute');
      muteBtn.type = 'button';
      muteBtn.addEventListener('click', () => {
        this.host.setTrackMuted(track.id, !track.muted);
        this.render(true);
      });
      const soloBtn = el('button', track.audioMix.solo ? 'active' : undefined, this.t('audio.solo'));
      soloBtn.setAttribute('aria-pressed', String(track.audioMix.solo));
      soloBtn.type = 'button';
      soloBtn.title = this.t('audio.soloHint');
      soloBtn.addEventListener('click', () => {
        apply('Solo المسار', (a) => { a.solo = !a.solo; });
        this.render(true);
      });
      const roleSelect = el('select');
      roleSelect.setAttribute('aria-label', this.t('audio.role'));
      const roles: [TrackRole, string][] = [
        ['none', this.t('audio.roleNone')], ['voice', this.t('audio.roleVoice')],
        ['music', this.t('audio.roleMusic')],
      ];
      for (const [value, text] of roles) {
        const opt = el('option', undefined, text);
        opt.value = value;
        roleSelect.append(opt);
      }
      roleSelect.value = track.audioMix.role;
      roleSelect.addEventListener('change', () => {
        apply('دور المسار', (a) => { a.role = roleSelect.value as TrackRole; });
        this.render(true);
      });
      toggles.append(muteBtn, soloBtn, roleSelect);
      col.append(toggles);
      col.append(
        this.slider(this.t('audio.gain'), track.audioMix.gainDb, -48, 12, 0.5, db,
          (v) => apply('كسب المسار', (a) => { a.gainDb = v; }, `track:${track.id}:gain`),
          { defaultValue: 0 }),
        this.slider(this.t('audio.pan'), track.audioMix.pan, -1, 1, 0.05,
          (v) => `${this.t(panLabelKey55(v))} ${Math.abs(Math.round(v * 100))}`,
          (v) => apply('توازن المسار', (a) => { a.pan = v; }, `track:${track.id}:pan`),
          { defaultValue: 0 }),
      );
      col.append(this.eqEditor(track.audioMix.eq,
        (label, mutate, coalesce) => apply(label, (a) => mutate(a.eq), coalesce),
        `track:${track.id}`));
      col.append(this.compressorEditor(track.audioMix.compressor,
        (label, mutate, coalesce) => apply(label, (a) => mutate(a.compressor), coalesce),
        `track:${track.id}`));
      mixer.append(col);
    }

    // Master strip.
    const masterCol = el('div', 'mixer-col master ui55-mixer-col ui55-master-col');
    masterCol.append(el('h3', undefined, this.t('audio.master')), this.meter('__master'));
    const applyMaster = (label: string, mutate: (m: MasterAudio) => void, coalesce?: string) => {
      const master = clone(this.host.getSequence().masterAudio);
      mutate(master);
      this.host.applyMaster(label, master, coalesce);
    };
    masterCol.append(
      this.slider(this.t('audio.gain'), seq.masterAudio.gainDb, -48, 12, 0.5, db,
        (v) => applyMaster('كسب الرئيسي', (m) => { m.gainDb = v; }, 'master:gain'),
        { defaultValue: 0 }),
      this.slider(this.t('audio.limiterCeiling'), seq.masterAudio.limiterCeilingDb, -24, 0, 0.1, db,
        (v) => applyMaster('سقف المحدد', (m) => { m.limiterCeilingDb = v; }, 'master:limiter')),
    );
    masterCol.append(this.eqEditor(seq.masterAudio.eq,
      (label, mutate, coalesce) => applyMaster(label, (m) => mutate(m.eq), coalesce),
      'master'));
    masterCol.append(this.compressorEditor(seq.masterAudio.compressor,
      (label, mutate, coalesce) => applyMaster(label, (m) => mutate(m.compressor), coalesce),
      'master'));
    mixer.append(masterCol);

    // Tools row: loudness, ducking, silence, recording.
    const tools = el('div', 'audio-tools');
    this.root.append(tools);
    tools.append(
      this.loudnessColumn(seq, applyMaster),
      this.duckingColumn(seq),
      this.clipAudioFxColumn(),
      this.silenceColumn(),
      this.spectrogramColumn(),
      this.recordColumn(),
    );
    this.refreshMeters();
  }

  /** 5.4: large waveform of the selected clip's real source peaks. */
  private waveformSection(): HTMLElement {
    const sec = el('div', 'ui54-waveform ui55-waveform');
    sec.append(this.sectionHead('audio.waveform', 'audio.waveformHint'));
    const found = this.host.getSelectedClip();
    const clip = found?.clip;
    const canvas = el('canvas', 'ui54-waveform-canvas ui55-waveform-canvas');
    canvas.width = 640; canvas.height = 140;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', this.t('audio.waveform'));
    sec.append(canvas);
    const draw = (peaks: { peaks: { min: number; max: number }[]; durationSec: number } | null) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      if (!peaks || peaks.peaks.length === 0) {
        ctx.fillStyle = '#101218'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#8a90a6'; ctx.font = '14px Cairo, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('لا موجة متاحة بعد', canvas.width / 2, canvas.height / 2);
        return;
      }
      const fps = Math.max(1, this.host.fps());
      const region = clip
        ? waveformRegion55(clip.sourceIn / fps, clip.sourceOut / fps,
            peaks.durationSec)
        : undefined;
      drawWaveformPeaks(ctx, peaks.peaks, canvas.width, canvas.height,
        undefined, peaks.durationSec, region);
      const readout = sec.querySelector<HTMLElement>('.ui55-waveform-peak');
      if (readout) {
        readout.textContent =
          `${this.t('audio.peak')}: ${peakDb55(peaks.peaks).toFixed(1)} dBFS`
          + ` · ${peaks.durationSec.toFixed(1)}s`;
      }
    };
    if (!clip?.mediaId) {
      const empty = el('div', 'ui55-empty');
      empty.append(el('p', 'hint', this.t('audio.waveformEmpty')));
      sec.append(empty);
      draw(null);
      return sec;
    }
    sec.append(el('p', 'hint ui55-clip-name', clip.name));
    const peakReadout = el('p', 'hint ui55-waveform-peak', '');
    peakReadout.dir = 'ltr';
    sec.append(peakReadout);
    const cached = this.host.getWaveformPeaks?.(clip.mediaId) ?? null;
    if (cached) { draw(cached); return sec; }
    draw(null);
    if (this.host.requestWaveform) {
      const btn = el('button', undefined, this.t('audio.loadWaveform'));
      btn.type = 'button';
      btn.addEventListener('click', () => {
        btn.disabled = true;
        const label = btn.textContent;
        btn.textContent = 'جارٍ تحميل الموجة…';
        void this.host.requestWaveform!(clip.mediaId!).then((r) => {
          draw(r);
          this.host.status('حُمّلت موجة المقطع');
        }).catch((e: unknown) => {
          this.host.status(e instanceof Error ? e.message : String(e), true);
        }).finally(() => { btn.disabled = false; btn.textContent = label; });
      });
      sec.append(btn);
    } else {
      sec.append(el('p', 'hint',
        'تحميل الموجة غير موصول بعد (main.ts: getWaveformPeaks من كاش الموجات) — لا تُعرض موجة وهمية.'));
    }
    return sec;
  }

  /** 5.4: clip audio FX — Noise Reduction, De-Esser, hum, pitch, echo. */
  private clipAudioFxColumn(): HTMLElement {
    const col = el('div', 'grade-col ui54-section ui55-section');
    col.append(this.sectionHead('audio.clipFx', 'audio.clipFxHint'));
    const found = this.host.getSelectedClip();
    const clip = found?.clip;
    if (!clip || (clip.kind !== 'media' && clip.kind !== 'sequence')) {
      const empty = el('div', 'ui55-empty');
      empty.append(el('p', 'hint', this.t('audio.clipFxEmpty')));
      col.append(empty);
      return col;
    }
    const fx: AudioFxSettings = normalizeAudioFx(clip.audioFx ?? defaultAudioFx());
    if (!this.host.applyClipAudioFx) {
      col.append(el('p', 'hint',
        'مؤثرات صوت المقطع غير موصولة بعد (main.ts: applyClipAudioFx عبر run/updateClipProps) — الأزرار معطّلة بدل أن تكون شكلية.'));
      const disabled = el('div', 'panel-actions');
      const b = el('button', undefined, 'تنقية ضوضاء');
      b.type = 'button'; b.disabled = true;
      disabled.append(b);
      col.append(disabled);
      return col;
    }
    const setFx = (label: string, next: AudioFxSettings) => {
      this.host.applyClipAudioFx!(label, clip.id, normalizeAudioFx(next));
    };
    col.append(el('p', 'hint ui55-clip-name', clip.name));
    col.append(
      this.slider(this.t('audio.noiseReduction'), fx.denoise, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`,
        (v) => setFx('تنقية ضوضاء المقطع', { ...fx, denoise: v }), { defaultValue: 0 }),
      this.slider(this.t('audio.deEsser'), fx.deess, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`,
        (v) => setFx('إزالة صفير المقطع', { ...fx, deess: v }), { defaultValue: 0 }),
      this.slider(this.t('audio.pitch'), fx.pitchSemitones, -12, 12, 0.5, (v) => `${v.toFixed(1)}`,
        (v) => setFx('طبقة صوت المقطع', { ...fx, pitchSemitones: v }), { defaultValue: 0 }),
      this.slider(this.t('audio.echo'), fx.echoMix, 0, 0.55, 0.01, (v) => `${Math.round(v * 100)}%`,
        (v) => setFx('صدى المقطع', { ...fx, echoMix: v }), { defaultValue: 0 }),
      this.slider(this.t('audio.hum'), fx.humAmount, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`,
        (v) => setFx('مرشح طنين المقطع', { ...fx, humAmount: v }), { defaultValue: 0 }),
    );
    const actions = el('div', 'panel-actions');
    const reset = el('button', undefined, this.t('audio.fxReset'));
    reset.type = 'button';
    reset.addEventListener('click', () => {
      setFx('تصفير مؤثرات صوت المقطع', defaultAudioFx());
      this.render(true);
    });
    actions.append(reset);
    col.append(actions);
    return col;
  }

  private loudnessColumn(
    seq: Sequence,
    applyMaster: (label: string, mutate: (m: MasterAudio) => void, coalesce?: string) => void,
  ): HTMLElement {
    const col = el('div', 'grade-col');
    col.append(this.sectionHead('audio.loudness'));
    const targetRow = el('div', 'field');
    const select = el('select');
    select.setAttribute('aria-label', 'هدف تطبيع الجهارة عند التصدير');
    const options: [string, string][] = [
      ['', this.t('audio.loudnessNone')], ['-14', '-14 LUFS (منصات)'],
      ['-16', '-16 LUFS (بودكاست)'], ['-23', '-23 LUFS (بث EBU R128)'],
    ];
    for (const [value, text] of options) {
      const opt = el('option', undefined, text);
      opt.value = value;
      select.append(opt);
    }
    select.value = seq.masterAudio.loudnessTargetLufs === null
      ? '' : String(seq.masterAudio.loudnessTargetLufs);
    select.addEventListener('change', () => {
      applyMaster('هدف تطبيع الجهارة', (m) => {
        m.loudnessTargetLufs = select.value === '' ? null : Number(select.value);
      });
      this.render(true);
    });
  targetRow.append(el('label', undefined, this.t('audio.loudnessTarget')), select);
    col.append(targetRow);
    const measureBtn = el('button', undefined, this.t('audio.measureLoudness'));
    measureBtn.type = 'button';
    measureBtn.title = 'يرندر المزيج الحالي في العملية الرئيسية ويقيسه BS.1770 مع تحقق loudnorm';
    const readout = el('div', 'loudness-readout', this.loudnessText);
    measureBtn.addEventListener('click', () => {
      measureBtn.disabled = true;
      readout.textContent = 'جارٍ رندر المزيج وقياسه…';
      void this.host.measureLoudness().then((r) => {
        const target = this.host.getSequence().masterAudio.loudnessTargetLufs;
        this.loudnessText =
          `Integrated  ${r.integratedLufs.toFixed(2)} LUFS\n`
          + `Short-term  ${r.shortTermMaxLufs.toFixed(2)} LUFS (max)\n`
          + `Momentary   ${r.momentaryMaxLufs.toFixed(2)} LUFS (max)\n`
          + `True Peak   ${r.truePeakDb.toFixed(2)} dBTP\n`
          + (r.loudnormIntegratedLufs !== null
            ? `ffmpeg loudnorm ${r.loudnormIntegratedLufs.toFixed(2)} LUFS (تحقق)\n` : '')
          + (target !== null
            ? `الهدف عند التصدير ${target} LUFS (يُطبق loudnorm مع سقف المحدد)` : 'لا هدف تطبيع مضبوط');
        readout.textContent = this.loudnessText;
        this.host.status('اكتمل قياس الجهارة');
      }).catch((e: unknown) => {
        readout.textContent = this.loudnessText;
        this.host.status(e instanceof Error ? e.message : String(e), true);
      }).finally(() => { measureBtn.disabled = false; });
    });
    const actions = el('div', 'panel-actions');
    actions.append(measureBtn);
    col.append(actions, readout);
    return col;
  }

  private duckingColumn(seq: Sequence): HTMLElement {
    const col = el('div', 'grade-col');
    col.append(this.sectionHead('audio.ducking', 'audio.duckingHint'));
    const apply = (label: string, mutate: (d: DuckingSettings) => void, coalesce?: string) => {
      const ducking = clone(this.host.getSequence().ducking);
      mutate(ducking);
      this.host.applyDucking(label, ducking, coalesce);
    };
    const label = el('label', 'check-label');
    const check = el('input');
    check.type = 'checkbox';
    check.checked = seq.ducking.enabled;
    check.addEventListener('change', () => {
      apply('خفض الموسيقى', (d) => { d.enabled = check.checked; });
      this.render(true);
    });
    label.append(check, document.createTextNode(this.t('audio.duckingEnable')));
    col.append(label);
    col.append(
      this.slider(this.t('audio.threshold'), seq.ducking.thresholdDb, -60, 0, 1, (v) => `${v.toFixed(0)} dB`,
        (v) => apply('عتبة الخفض', (d) => { d.thresholdDb = v; }, 'duck:th')),
      this.slider(this.t('audio.duckingAmount'), seq.ducking.amountDb, 0, 24, 0.5, (v) => `${v.toFixed(1)} dB`,
        (v) => apply('مقدار الخفض', (d) => { d.amountDb = v; }, 'duck:amount')),
      this.slider(this.t('audio.attack'), seq.ducking.attackMs, 1, 1000, 5, (v) => `${Math.round(v)}`,
        (v) => apply('هجوم الخفض', (d) => { d.attackMs = v; }, 'duck:atk')),
      this.slider(this.t('audio.release'), seq.ducking.releaseMs, 10, 3000, 10, (v) => `${Math.round(v)}`,
        (v) => apply('تحرير الخفض', (d) => { d.releaseMs = v; }, 'duck:rel')),
    );
    // 5.5 visual: how deep the music dips, as a proportion bar.
    const dip = el('div', 'ui55-ducking-bar');
    dip.setAttribute('role', 'img');
    dip.setAttribute('aria-label',
      `${this.t('audio.duckingAmount')}: ${seq.ducking.amountDb.toFixed(1)} dB`);
    dip.style.height = '8px';
    dip.style.borderRadius = '4px';
    dip.style.background = 'var(--panel-3, #2a2e3d)';
    dip.style.overflow = 'hidden';
    const dipFill = el('div', 'ui55-ducking-fill');
    dipFill.style.height = '100%';
    dipFill.style.width = `${Math.min(100, (seq.ducking.amountDb / 24) * 100)}%`;
    dipFill.style.background = seq.ducking.enabled
      ? 'var(--accent-2, #ffb340)' : 'var(--muted, #9aa1b5)';
    dip.append(dipFill);
    col.append(dip);
    return col;
  }

  private silenceColumn(): HTMLElement {
    const col = el('div', 'grade-col');
    col.append(this.sectionHead('audio.silence'));
    const found = this.host.getSelectedClip();
    const clip = found?.clip;
    col.append(el('p', 'hint', clip?.mediaId
      ? `المقطع المحدد: ${clip.name}`
      : 'حدّد مقطعاً صوتياً/فيديو في التايملاين أولاً.'));
    col.append(
      this.slider(this.t('audio.silenceThreshold'), this.silenceThresholdDb, -80, -10, 1, (v) => `${v.toFixed(0)} dB`,
        (v) => { this.silenceThresholdDb = v; }),
      this.slider(this.t('audio.silenceMin'), this.silenceMinSec, 0.1, 5, 0.1, (v) => `${v.toFixed(1)}s`,
        (v) => { this.silenceMinSec = v; }),
      this.slider(this.t('audio.silencePadding'), this.silencePaddingSec, 0, 1, 0.05, (v) => `${v.toFixed(2)}s`,
        (v) => { this.silencePaddingSec = v; }),
    );
    const actions = el('div', 'panel-actions');
    const detectBtn = el('button', undefined, this.t('audio.silenceDetect'));
    detectBtn.type = 'button';
    detectBtn.disabled = !clip?.mediaId;
    const list = el('div', 'loudness-readout',
      this.silenceRegions.length && this.silenceClipId === clip?.id
        ? this.silenceRegions.map((r) =>
          `${r.startSec.toFixed(2)}s → ${r.endSec.toFixed(2)}s`).join('\n')
        : 'لا مناطق مكشوفة بعد.');
    detectBtn.addEventListener('click', () => {
      if (!clip?.mediaId) return;
      detectBtn.disabled = true;
      void this.host.detectSilence(clip.mediaId, this.silenceThresholdDb, this.silenceMinSec)
        .then((regions) => {
          this.silenceRegions = regions;
          this.silenceClipId = clip.id;
          this.host.status(`وُجدت ${regions.length} منطقة صمت في مصدر المقطع`);
          this.render(true);
        })
        .catch((e: unknown) => {
          this.host.status(e instanceof Error ? e.message : String(e), true);
        })
        .finally(() => { detectBtn.disabled = false; });
    });
    const removeBtn = el('button', undefined, this.t('audio.silenceRemove'));
    removeBtn.type = 'button';
    removeBtn.disabled = !(clip && this.silenceClipId === clip.id && this.silenceRegions.length);
    removeBtn.title = 'يقطع مناطق الصمت داخل المقطع ويزيح ما بعده على نفس المسار؛ قابل للتراجع';
    removeBtn.addEventListener('click', () => {
      if (!found || !clip) return;
      if (this.host.removeSilence(clip, found.track.id, this.silenceRegions, this.silencePaddingSec)) {
        this.silenceRegions = [];
        this.silenceClipId = null;
        this.render(true);
      }
    });
    actions.append(detectBtn, removeBtn);
    col.append(actions, list);
    return col;
  }

  /** 5.3: spectrogram of the selected clip's source (real STFT in main). */
  private spectrogramColumn(): HTMLElement {
    const col = el('div', 'grade-col');
    col.append(this.sectionHead('audio.spectrogram', 'audio.spectrogramHint'));
    const found = this.host.getSelectedClip();
    const clip = found?.clip;
    col.append(el('p', 'hint', clip?.mediaId
      ? `مصدر المقطع: ${clip.name} — التردد عمودياً (لوغاريتمي) والزمن أفقياً`
      : 'حدّد مقطعاً صوتياً/فيديو لعرض مطياف مصدره.'));
    const canvas = el('canvas', 'eq-canvas ui55-spectrogram-canvas');
    canvas.width = 300; canvas.height = 150;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', this.t('audio.spectrogram'));
    const btn = el('button', undefined, this.t('audio.spectrogramCompute'));
    btn.type = 'button';
    btn.disabled = !clip?.mediaId;
    btn.title = clip?.mediaId
      ? 'حساب مطياف مصدر المقطع المحدد'
      : 'حدّد مقطعاً له مصدر وسائط أولاً';
    btn.addEventListener('click', () => {
      if (!clip?.mediaId) return;
      btn.disabled = true;
      const label = btn.textContent;
      btn.textContent = 'جارٍ حساب المطياف…';
      void this.host.spectrogram(clip.mediaId).then((spec) => {
        const ctx = canvas.getContext('2d')!;
        const { width: w, height: h } = canvas;
        ctx.fillStyle = '#0b1020'; ctx.fillRect(0, 0, w, h);
        const cols = spec.columns.length;
        if (cols === 0) { this.host.status('لا عيّنات كافية للمطياف', true); return; }
        const cw = w / cols, ch = h / spec.bins;
        for (let c = 0; c < cols; c++) {
          for (let b = 0; b < spec.bins; b++) {
            const db = spec.columns[c]![b]!;
            const t = Math.max(0, Math.min(1, (db - spec.floorDb) / -spec.floorDb));
            if (t <= 0.02) continue;
            ctx.fillStyle = `hsl(${260 - t * 260} 90% ${10 + t * 55}%)`;
            ctx.fillRect(c * cw, h - (b + 1) * ch, Math.ceil(cw), Math.ceil(ch));
          }
        }
        // 5.5 axis labels: frequency (log, vertical) + duration.
        ctx.fillStyle = 'rgba(232,234,242,0.85)';
        ctx.font = '10px Consolas, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.round(spec.sampleRate / 2 / 1000)}kHz`, 4, 12);
        ctx.fillText('20Hz', 4, h - 4);
        ctx.textAlign = 'right';
        ctx.fillText(`${spec.durationSec.toFixed(1)}s`, w - 4, h - 4);
        this.host.status(`مطياف ${spec.durationSec.toFixed(1)}ث · FFT ${spec.fftSize} · ${spec.sampleRate}Hz`);
      }).catch((e: unknown) => {
        this.host.status(e instanceof Error ? e.message : String(e), true);
      }).finally(() => { btn.disabled = false; btn.textContent = label; });
    });
    const actions = el('div', 'panel-actions');
    actions.append(btn);
    col.append(actions, canvas);
    return col;
  }

  private recordColumn(): HTMLElement {
    const col = el('div', 'grade-col');
    col.append(this.sectionHead('audio.record', 'audio.recordHint'));
    col.append(this.slider(this.t('audio.latency'), this.latencyMs, -500, 500, 10,
      (v) => `${Math.round(v)}`, (v) => { this.latencyMs = v; },
      { defaultValue: 0 }));
    const actions = el('div', 'panel-actions');
    const btn = el('button', this.recording ? 'active ui55-record-btn' : 'ui55-record-btn');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(Boolean(this.recording)));
    const dotEl = el('span', 'ui55-record-dot');
    dotEl.style.display = 'inline-block';
    dotEl.style.width = '10px'; dotEl.style.height = '10px';
    dotEl.style.borderRadius = this.recording ? '2px' : '50%';
    dotEl.style.background = '#ff4757';
    dotEl.style.marginInlineEnd = '6px';
    btn.append(dotEl, document.createTextNode(
      this.recording ? this.t('audio.recordStop') : this.t('audio.recordStart')));
    const state = el('span', 'muted', this.recording ? this.t('audio.recording') : '');
    btn.addEventListener('click', () => {
      if (this.recording) void this.stopRecording();
      else void this.startRecording();
    });
    actions.append(btn, state);
    col.append(actions);
    return col;
  }

  private async startRecording(): Promise<void> {
    try {
      await this.host.prepareRecording();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      // ScriptProcessor is deprecated but dependency-free and works offline;
      // samples are captured raw and encoded to WAV below.
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (e) => {
        chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(ctx.destination);
      this.recording = { stream, ctx, processor, chunks, sampleRate: ctx.sampleRate };
      this.recordStartedAt = Date.now();
      this.host.status('جارٍ تسجيل التعليق… اضغط إيقاف للحفظ والإضافة');
      this.recordTimer = window.setInterval(() => {
        const sec = ((Date.now() - this.recordStartedAt) / 1000).toFixed(1);
        this.host.status(`جارٍ تسجيل التعليق… ${sec}s`);
      }, 500);
      this.render(true);
    } catch (e) {
      this.host.status(`تعذّر بدء التسجيل: ${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  private async stopRecording(): Promise<void> {
    const rec = this.recording;
    if (!rec) return;
    this.recording = null;
    window.clearInterval(this.recordTimer);
    rec.processor.disconnect();
    rec.stream.getTracks().forEach((t) => t.stop());
    await rec.ctx.close().catch(() => undefined);
    const total = rec.chunks.reduce((n, c) => n + c.length, 0);
    if (total < rec.sampleRate * 0.1) {
      this.host.status('التسجيل قصير جداً ولم يُحفظ', true);
      this.render(true);
      return;
    }
    const samples = new Float32Array(total);
    let offset = 0;
    for (const chunk of rec.chunks) { samples.set(chunk, offset); offset += chunk.length; }
    try {
      const asset = await this.host.saveRecording(encodeWavMono(samples, rec.sampleRate), 'تعليق');
      this.host.addRecordingToTimeline(asset, this.latencyMs);
      this.host.status(`حُفظ التعليق «${asset.name}» وأُضيف عند المؤشر`);
    } catch (e) {
      this.host.status(`فشل حفظ التسجيل: ${e instanceof Error ? e.message : String(e)}`, true);
    }
    this.render(true);
  }
}

/** Encode mono float samples as 16-bit PCM WAV. */
export function encodeWavMono(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return bytes;
}
