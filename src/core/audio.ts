/**
 * Pure audio settings, EQ math, ffmpeg filter builders and BS.1770
 * loudness analysis for YOUS-PRO Studio 5.0 (phase 4).
 *
 * No I/O, no DOM, no Electron: shared by the renderer (mixer UI / EQ curve),
 * the main process (export filter graph, file analysis) and unit tests.
 * File decoding lives in src/main/audioAnalysis.ts.
 *
 * Conventions
 * - All gains are dB, frequencies Hz, times ms unless named *Sec.
 * - Builders clamp out-of-range values to the ranges the project validator
 *   accepts (see validate.ts) and to what the ffmpeg filters accept, so a
 *   filter string built here is always parseable by ffmpeg. Non-finite
 *   numbers throw instead of silently producing a broken filter graph.
 * - Loudness values are floored at {@link LOUDNESS_FLOOR_LUFS} (-70 LUFS,
 *   the BS.1770 absolute gate) so silence is JSON-safe: digital silence
 *   reports integrated/momentary/short-term = -70 LUFS, never -Infinity.
 *   Sample/true peaks are floored at -120 dBFS for the same reason.
 */

// ------------------------------------------------------------------- types

export interface EqBand {
  type: 'lowshelf' | 'peaking' | 'highshelf';
  freq: number;
  gainDb: number;
  q: number;
}

export interface CompressorSettings {
  enabled: boolean;
  thresholdDb: number;
  ratio: number;
  attackMs: number;
  releaseMs: number;
  makeupDb: number;
}

export type TrackRole = 'none' | 'voice' | 'music';

export interface TrackAudio {
  gainDb: number;
  pan: number;
  solo: boolean;
  role: TrackRole;
  eq: EqBand[];
  compressor: CompressorSettings;
}

export interface MasterAudio {
  gainDb: number;
  eq: EqBand[];
  compressor: CompressorSettings;
  limiterCeilingDb: number;
  loudnessTargetLufs: number | null;
}

export interface DuckingSettings {
  enabled: boolean;
  amountDb: number;
  thresholdDb: number;
  attackMs: number;
  releaseMs: number;
}

export interface LoudnessResult {
  /** BS.1770 gated integrated loudness, LUFS (floored at -70). */
  integratedLufs: number;
  /** Max 400 ms momentary loudness, LUFS (floored at -70). */
  momentaryMaxLufs: number;
  /** Max 3 s short-term loudness, LUFS (floored at -70). */
  shortTermMaxLufs: number;
  /** Inter-sample (true) peak via 4x oversampling, dBTP (floored at -120). */
  truePeakDb: number;
  /** Plain sample peak, dBFS (floored at -120). */
  samplePeakDb: number;
}

/** Absolute gate / reporting floor for loudness, LUFS. */
export const LOUDNESS_FLOOR_LUFS = -70;
/** Reporting floor for peak/RMS dB values (digital silence). */
export const PEAK_FLOOR_DB = -120;

// ---------------------------------------------------------------- defaults

/** Fresh 4-band EQ (low shelf, two peaking, high shelf), all gains 0 dB. */
export function defaultEq(): EqBand[] {
  return [
    { type: 'lowshelf', freq: 100, gainDb: 0, q: 0.707 },
    { type: 'peaking', freq: 500, gainDb: 0, q: 1 },
    { type: 'peaking', freq: 3000, gainDb: 0, q: 1 },
    { type: 'highshelf', freq: 8000, gainDb: 0, q: 0.707 },
  ];
}

export function defaultCompressor(): CompressorSettings {
  return {
    enabled: false, thresholdDb: -18, ratio: 3,
    attackMs: 10, releaseMs: 200, makeupDb: 0,
  };
}

export function defaultTrackAudio(): TrackAudio {
  return {
    gainDb: 0, pan: 0, solo: false, role: 'none',
    eq: defaultEq(), compressor: defaultCompressor(),
  };
}

export function defaultMasterAudio(): MasterAudio {
  return {
    gainDb: 0, eq: defaultEq(), compressor: defaultCompressor(),
    limiterCeilingDb: -1, loudnessTargetLufs: null,
  };
}

export function defaultDucking(): DuckingSettings {
  return {
    enabled: false, amountDb: 8, thresholdDb: -30,
    attackMs: 50, releaseMs: 300,
  };
}

// ----------------------------------------------------------------- helpers

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function reqFinite(v: number, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new Error(`${what}: يجب أن يكون رقماً منتهياً`);
  }
  return v;
}

/**
 * Compact, safe number formatting for ffmpeg filter graphs: plain decimal,
 * at most 6 fractional digits, never exponent notation or "-0". Callers
 * clamp first, so the magnitude is always modest.
 */
function fmt(n: number): string {
  const s = String(Number(n.toFixed(6)));
  return s === '-0' ? '0' : s;
}

function dbToLinear(db: number): number {
  return 10 ** (db / 20);
}

function linearToDb(lin: number, floorDb: number): number {
  if (!(lin > 0)) return floorDb;
  return Math.max(floorDb, 20 * Math.log10(lin));
}

/** Validate the interleaved-PCM shape shared by the analysis functions. */
function checkPcm(
  samples: Float32Array, sampleRate: number, channels: number,
): number {
  if (!(samples instanceof Float32Array)) {
    throw new Error('العينات: يجب أن تكون Float32Array');
  }
  reqFinite(sampleRate, 'معدل العينة');
  if (sampleRate < 1000 || sampleRate > 384_000) {
    throw new Error('معدل العينة: يجب أن يكون بين 1000 و384000');
  }
  if (!Number.isInteger(channels) || channels < 1 || channels > 8) {
    throw new Error('عدد القنوات: يجب أن يكون عدداً صحيحاً بين 1 و8');
  }
  // A trailing partial frame (should not happen from a decoder) is ignored.
  return Math.floor(samples.length / channels);
}

// ---------------------------------------------------------------------- EQ

interface Biquad { b0: number; b1: number; b2: number; a1: number; a2: number }

/**
 * RBJ Audio EQ Cookbook coefficients for one band, normalized so a0 = 1.
 * Shelf bands use alpha = sin(w0)/(2Q) (the same Q convention ffmpeg's
 * bass/treble filters expose with width_type=q), so the response drawn
 * from eqResponseDb matches the exported filter closely. At the corner
 * frequency a shelf reaches half its gain in dB; DC (low shelf) and
 * Nyquist (high shelf) reach the full gain.
 */
function eqBiquad(band: EqBand, sampleRate: number): Biquad {
  const freq = clamp(reqFinite(band.freq, 'تردد نطاق EQ'), 10, sampleRate * 0.495);
  const gainDb = clamp(reqFinite(band.gainDb, 'كسب نطاق EQ'), -24, 24);
  const q = clamp(reqFinite(band.q, 'Q نطاق EQ'), 0.1, 18);
  const a = 10 ** (gainDb / 40); // sqrt of linear gain
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0: number; let b1: number; let b2: number;
  let a0: number; let a1: number; let a2: number;
  switch (band.type) {
    case 'peaking':
      b0 = 1 + alpha * a;
      b1 = -2 * cos;
      b2 = 1 - alpha * a;
      a0 = 1 + alpha / a;
      a1 = -2 * cos;
      a2 = 1 - alpha / a;
      break;
    case 'lowshelf': {
      const t = 2 * Math.sqrt(a) * alpha;
      b0 = a * ((a + 1) - (a - 1) * cos + t);
      b1 = 2 * a * ((a - 1) - (a + 1) * cos);
      b2 = a * ((a + 1) - (a - 1) * cos - t);
      a0 = (a + 1) + (a - 1) * cos + t;
      a1 = -2 * ((a - 1) + (a + 1) * cos);
      a2 = (a + 1) + (a - 1) * cos - t;
      break;
    }
    case 'highshelf': {
      const t = 2 * Math.sqrt(a) * alpha;
      b0 = a * ((a + 1) + (a - 1) * cos + t);
      b1 = -2 * a * ((a - 1) + (a + 1) * cos);
      b2 = a * ((a + 1) + (a - 1) * cos - t);
      a0 = (a + 1) - (a - 1) * cos + t;
      a1 = 2 * ((a - 1) - (a + 1) * cos);
      a2 = (a + 1) - (a - 1) * cos - t;
      break;
    }
    default:
      throw new Error(`نوع نطاق EQ غير معروف: ${String(band.type)}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/**
 * Combined magnitude response of the bands at `freq`, in dB (sum of the
 * per-band RBJ biquad magnitudes). A peaking band contributes exactly its
 * gainDb at its center frequency; zero-gain bands contribute exactly 0.
 */
export function eqResponseDb(
  bands: EqBand[], freq: number, sampleRate = 48_000,
): number {
  reqFinite(freq, 'تردد الاستجابة');
  reqFinite(sampleRate, 'معدل العينة');
  if (freq <= 0 || sampleRate <= 0) {
    throw new Error('تردد الاستجابة ومعدل العينة يجب أن يكونا أكبر من صفر');
  }
  const f = Math.min(freq, sampleRate * 0.499);
  const w = (2 * Math.PI * f) / sampleRate;
  const cosW = Math.cos(w); const sinW = Math.sin(w);
  const cos2W = Math.cos(2 * w); const sin2W = Math.sin(2 * w);
  let totalDb = 0;
  for (const band of bands) {
    if (Math.abs(band.gainDb) < 1e-9) {
      reqFinite(band.freq, 'تردد نطاق EQ');
      reqFinite(band.q, 'Q نطاق EQ');
      continue;
    }
    const c = eqBiquad(band, sampleRate);
    // |H(e^jw)|^2 with H = (b0 + b1 z^-1 + b2 z^-2) / (1 + a1 z^-1 + a2 z^-2)
    const numRe = c.b0 + c.b1 * cosW + c.b2 * cos2W;
    const numIm = -(c.b1 * sinW + c.b2 * sin2W);
    const denRe = 1 + c.a1 * cosW + c.a2 * cos2W;
    const denIm = -(c.a1 * sinW + c.a2 * sin2W);
    const mag2 = (numRe * numRe + numIm * numIm)
      / Math.max(1e-30, denRe * denRe + denIm * denIm);
    totalDb += 10 * Math.log10(Math.max(1e-30, mag2));
  }
  return totalDb;
}

/**
 * ffmpeg filters for the bands, in order: lowshelf -> `bass`,
 * peaking -> `equalizer`, highshelf -> `treble`, all with width_type=q so
 * `width` is the band Q. Bands with |gainDb| < 0.01 dB are skipped (a
 * flat EQ yields an empty array, i.e. no filter needed). Values are
 * clamped to the project ranges (freq 20..20000, gain -24..24, q 0.1..18)
 * and formatted as plain numbers only.
 */
export function ffmpegEqFilters(bands: EqBand[]): string[] {
  const out: string[] = [];
  for (const band of bands) {
    const gainDb = clamp(reqFinite(band.gainDb, 'كسب نطاق EQ'), -24, 24);
    const freq = clamp(reqFinite(band.freq, 'تردد نطاق EQ'), 20, 20_000);
    const q = clamp(reqFinite(band.q, 'Q نطاق EQ'), 0.1, 18);
    if (Math.abs(gainDb) < 0.01) continue;
    const name = band.type === 'lowshelf' ? 'bass'
      : band.type === 'highshelf' ? 'treble'
        : band.type === 'peaking' ? 'equalizer'
          : null;
    if (name === null) throw new Error(`نوع نطاق EQ غير معروف: ${String(band.type)}`);
    out.push(
      `${name}=frequency=${fmt(freq)}:width_type=q:width=${fmt(q)}:gain=${fmt(gainDb)}`,
    );
  }
  return out;
}

// ------------------------------------------------------- compressor/limiter

/**
 * ffmpeg `acompressor` filter, or null when disabled. Threshold and makeup
 * are converted from dB to the linear values the filter expects; ranges
 * are clamped to the filter's own limits (threshold -60..0 dB, ratio
 * 1..20, attack 0.1..2000 ms, release 10..9000 ms, makeup 0..24 dB —
 * negative makeup is clamped to 0 because acompressor cannot attenuate).
 * Channels are linked by maximum so the stereo image does not wander.
 */
export function ffmpegCompressorFilter(c: CompressorSettings): string | null {
  if (!c.enabled) return null;
  const threshold = dbToLinear(clamp(reqFinite(c.thresholdDb, 'عتبة الضاغط'), -60, 0));
  const ratio = clamp(reqFinite(c.ratio, 'نسبة الضاغط'), 1, 20);
  const attack = clamp(reqFinite(c.attackMs, 'هجوم الضاغط'), 0.1, 2000);
  const release = clamp(reqFinite(c.releaseMs, 'تحرر الضاغط'), 10, 9000);
  const makeup = dbToLinear(clamp(reqFinite(c.makeupDb, 'كسب تعويض الضاغط'), 0, 24));
  return 'acompressor='
    + `threshold=${fmt(threshold)}:ratio=${fmt(ratio)}`
    + `:attack=${fmt(attack)}:release=${fmt(release)}`
    + `:makeup=${fmt(makeup)}:knee=2.82843:link=maximum:detection=rms:mix=1`;
}

/**
 * ffmpeg `alimiter` filter for a ceiling in dBFS (clamped to -24..0, the
 * filter's limit range). `level=false` disables alimiter's auto-level,
 * which would otherwise renormalize the output back up to the ceiling;
 * `latency=true` compensates the lookahead delay so audio stays in sync.
 */
export function ffmpegLimiterFilter(ceilingDb: number): string {
  const limit = dbToLinear(clamp(reqFinite(ceilingDb, 'سقف المحدد'), -24, 0));
  return `alimiter=limit=${fmt(limit)}:level=false:latency=true`;
}

// ------------------------------------------------------------- K-weighting

/**
 * BS.1770 K-weighting filter coefficients for an arbitrary sample rate
 * (De Man's design): stage 1 is the pre-filter shelf
 * (f0 = 1681.97 Hz, G = +4 dB, Q = 0.7072), stage 2 the RLB high-pass
 * (f0 = 38.14 Hz, Q = 0.5003). At 48 kHz these reproduce the published
 * ITU-R BS.1770 coefficients exactly.
 */
function kWeightingCoeffs(sampleRate: number): { pre: Biquad; rlb: Biquad } {
  const shelf = (f0: number, gainDb: number, q: number): Biquad => {
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const vh = 10 ** (gainDb / 20);
    const vb = vh ** 0.4996667741545416;
    const a0 = 1 + k / q + k * k;
    return {
      b0: (vh + (vb * k) / q + k * k) / a0,
      b1: (2 * (k * k - vh)) / a0,
      b2: (vh - (vb * k) / q + k * k) / a0,
      a1: (2 * (k * k - 1)) / a0,
      a2: (1 - k / q + k * k) / a0,
    };
  };
  const highPass = (f0: number, q: number): Biquad => {
    const k = Math.tan((Math.PI * f0) / sampleRate);
    const a0 = 1 + k / q + k * k;
    // BS.1770 defines the RLB numerator as [1, -2, 1] (not divided by a0).
    return {
      b0: 1, b1: -2, b2: 1,
      a1: (2 * (k * k - 1)) / a0,
      a2: (1 - k / q + k * k) / a0,
    };
  };
  return {
    pre: shelf(1681.974450955533, 3.999843853973347, 0.7071752369554196),
    rlb: highPass(38.13547087602444, 0.5003270373238773),
  };
}

/**
 * BS.1770 channel weights. Assumes the layout L, R, C, LFE, Ls, Rs, ...
 * (LFE excluded, surrounds +1.5 dB). Mono and stereo — the layouts this
 * app decodes to — are exact.
 */
const CHANNEL_WEIGHTS = [1, 1, 1, 0, 1.41, 1.41, 1.41, 1.41];

// -------------------------------------------------------------- true peak

/**
 * 4x-oversampling interpolation kernels: for each fractional phase
 * (1/4, 1/2, 3/4 between samples i and i+1) a 16-tap windowed sinc
 * (Blackman window, taps at offsets -7..+8 from i), normalized to unity
 * DC gain. This is the standard BS.1770 Annex 2 approach.
 */
const TP_TAPS = 16;
const TP_OFFSET = -7; // first tap offset relative to sample i
const tpKernels: Float64Array[] = [0.25, 0.5, 0.75].map((phase) => {
  const coeffs = new Float64Array(TP_TAPS);
  let sum = 0;
  for (let t = 0; t < TP_TAPS; t++) {
    const k = TP_OFFSET + t;
    const d = phase - k;
    const sinc = Math.sin(Math.PI * d) / (Math.PI * d);
    const u = (k - phase) / (TP_TAPS / 2);
    const window = 0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u);
    coeffs[t] = sinc * window;
    sum += coeffs[t]!;
  }
  for (let t = 0; t < TP_TAPS; t++) coeffs[t] = coeffs[t]! / sum;
  return coeffs;
});

/**
 * True peak (linear) of interleaved PCM via 4x oversampling. Intervals
 * whose neighboring samples are all below half the best peak so far are
 * skipped: an inter-sample peak there cannot overtake the current maximum
 * for program material, and this keeps long files fast. Intervals without
 * full kernel support (first/last 8 frames) contribute their sample peak.
 */
function truePeakLinear(
  samples: Float32Array, channels: number, frames: number, samplePeak: number,
): number {
  let peak = samplePeak;
  if (frames < TP_TAPS + 1 || peak === 0) return peak;
  for (let ch = 0; ch < channels; ch++) {
    for (let i = -TP_OFFSET; i + TP_OFFSET + TP_TAPS - 1 < frames; i++) {
      const base = i * channels + ch;
      const near = Math.max(
        Math.abs(samples[base - channels]!),
        Math.abs(samples[base]!),
        Math.abs(samples[base + channels]!),
        Math.abs(samples[base + 2 * channels]!),
      );
      if (near <= 0.5 * peak) continue;
      for (const kernel of tpKernels) {
        let acc = 0;
        let idx = base + TP_OFFSET * channels;
        for (let t = 0; t < TP_TAPS; t++) {
          acc += samples[idx]! * kernel[t]!;
          idx += channels;
        }
        const mag = Math.abs(acc);
        if (mag > peak) peak = mag;
      }
    }
  }
  return peak;
}

// ---------------------------------------------------------------- loudness

const LOUDNESS_OFFSET = -0.691; // BS.1770 calibration offset

function energyToLufs(meanSquare: number): number {
  if (!(meanSquare > 0)) return LOUDNESS_FLOOR_LUFS;
  return Math.max(
    LOUDNESS_FLOOR_LUFS,
    LOUDNESS_OFFSET + 10 * Math.log10(meanSquare),
  );
}

/**
 * BS.1770 loudness of interleaved PCM.
 *
 * - K-weighting (pre-filter + RLB) with coefficients computed for
 *   `sampleRate`, per channel, summed with BS.1770 channel weights.
 * - Integrated: 400 ms gating blocks at 100 ms hop, absolute gate
 *   -70 LUFS then relative gate -10 LU below the absolute-gated level.
 * - Momentary max: loudest 400 ms block; short-term max: loudest 3 s
 *   window at 100 ms hop. Audio shorter than a window is measured as a
 *   single whole-duration window.
 * - True peak: 4x oversampling (see truePeakLinear).
 * - Silence / empty input: loudness fields = -70 (floor), peaks = -120.
 *   No field is ever NaN or Infinity for finite input; non-finite
 *   samples throw.
 */
export function measureLoudness(
  samples: Float32Array, sampleRate: number, channels: number,
): LoudnessResult {
  const frames = checkPcm(samples, sampleRate, channels);
  if (frames === 0) {
    return {
      integratedLufs: LOUDNESS_FLOOR_LUFS,
      momentaryMaxLufs: LOUDNESS_FLOOR_LUFS,
      shortTermMaxLufs: LOUDNESS_FLOOR_LUFS,
      truePeakDb: PEAK_FLOOR_DB,
      samplePeakDb: PEAK_FLOOR_DB,
    };
  }

  // Accumulate K-weighted energy in 100 ms hop segments; 400 ms blocks and
  // 3 s windows are sums of 4 / 30 consecutive segments. This keeps memory
  // O(duration / 100 ms) instead of O(frames).
  const hopFrames = Math.max(1, Math.round(sampleRate * 0.1));
  const segmentCount = Math.ceil(frames / hopFrames);
  const segEnergy = new Float64Array(segmentCount); // sum of weighted squares
  const segFrames = new Float64Array(segmentCount);

  const { pre, rlb } = kWeightingCoeffs(sampleRate);
  // Per-channel biquad state (x1,x2,y1,y2 for each stage).
  const state = new Float64Array(channels * 8);
  let samplePeak = 0;

  for (let i = 0; i < frames; i++) {
    const seg = Math.floor(i / hopFrames);
    let weighted = 0;
    for (let ch = 0; ch < channels; ch++) {
      const x = samples[i * channels + ch]!;
      if (!Number.isFinite(x)) throw new Error('العينات تحتوي قيمة غير منتهية');
      const mag = Math.abs(x);
      if (mag > samplePeak) samplePeak = mag;
      const s = ch * 8;
      const y1 = pre.b0 * x + pre.b1 * state[s]! + pre.b2 * state[s + 1]!
        - pre.a1 * state[s + 2]! - pre.a2 * state[s + 3]!;
      state[s + 1] = state[s]!; state[s] = x;
      state[s + 3] = state[s + 2]!; state[s + 2] = y1;
      const y2 = rlb.b0 * y1 + rlb.b1 * state[s + 4]! + rlb.b2 * state[s + 5]!
        - rlb.a1 * state[s + 6]! - rlb.a2 * state[s + 7]!;
      state[s + 5] = state[s + 4]!; state[s + 4] = y1;
      state[s + 7] = state[s + 6]!; state[s + 6] = y2;
      weighted += CHANNEL_WEIGHTS[ch]! * y2 * y2;
    }
    segEnergy[seg] = segEnergy[seg]! + weighted;
    segFrames[seg] = segFrames[seg]! + 1;
  }

  // Mean-square energy of every window of `widthSegs` segments (100 ms hop).
  // Shorter than one window -> a single whole-duration window.
  const windowEnergies = (widthSegs: number): number[] => {
    if (segmentCount <= widthSegs) {
      let e = 0; let n = 0;
      for (let s = 0; s < segmentCount; s++) { e += segEnergy[s]!; n += segFrames[s]!; }
      return [n > 0 ? e / n : 0];
    }
    const out: number[] = [];
    let e = 0; let n = 0;
    for (let s = 0; s < segmentCount; s++) {
      e += segEnergy[s]!; n += segFrames[s]!;
      if (s >= widthSegs) { e -= segEnergy[s - widthSegs]!; n -= segFrames[s - widthSegs]!; }
      if (s >= widthSegs - 1) out.push(n > 0 ? e / n : 0);
    }
    return out;
  };

  const blocks = windowEnergies(4); // 400 ms gating / momentary blocks
  const shortTerm = windowEnergies(30); // 3 s windows

  // Gated integrated loudness (BS.1770-4): absolute gate, then relative.
  const absGateEnergy = 10 ** ((LOUDNESS_FLOOR_LUFS - LOUDNESS_OFFSET) / 10);
  const absGated = blocks.filter((e) => e > absGateEnergy);
  let integrated = LOUDNESS_FLOOR_LUFS;
  if (absGated.length > 0) {
    const meanAbs = absGated.reduce((a, b) => a + b, 0) / absGated.length;
    const relGateEnergy = meanAbs / 10; // -10 LU relative gate
    const relGated = absGated.filter((e) => e > relGateEnergy);
    const mean = relGated.reduce((a, b) => a + b, 0) / relGated.length;
    integrated = energyToLufs(mean);
  }

  const truePeak = truePeakLinear(samples, channels, frames, samplePeak);
  return {
    integratedLufs: integrated,
    momentaryMaxLufs: energyToLufs(Math.max(...blocks)),
    shortTermMaxLufs: energyToLufs(Math.max(...shortTerm)),
    truePeakDb: linearToDb(truePeak, PEAK_FLOOR_DB),
    samplePeakDb: linearToDb(samplePeak, PEAK_FLOOR_DB),
  };
}

// ------------------------------------------------------- RMS / silence etc.

/**
 * Non-overlapping RMS windows (default 100 ms; the last window may be
 * partial). RMS is over all channels together; peak is the max absolute
 * sample in the window. Silence reports the -120 dB floor.
 */
export function rmsWindows(
  samples: Float32Array, sampleRate: number, channels: number,
  windowMs = 100,
): { startSec: number; rmsDb: number; peakDb: number }[] {
  const frames = checkPcm(samples, sampleRate, channels);
  reqFinite(windowMs, 'نافذة RMS');
  if (windowMs <= 0 || windowMs > 60_000) {
    throw new Error('نافذة RMS: يجب أن تكون بين 0 و60000 مللي ثانية');
  }
  const winFrames = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const out: { startSec: number; rmsDb: number; peakDb: number }[] = [];
  for (let start = 0; start < frames; start += winFrames) {
    const end = Math.min(frames, start + winFrames);
    let sumSq = 0;
    let peak = 0;
    for (let i = start; i < end; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const x = samples[i * channels + ch]!;
        if (!Number.isFinite(x)) throw new Error('العينات تحتوي قيمة غير منتهية');
        sumSq += x * x;
        const mag = Math.abs(x);
        if (mag > peak) peak = mag;
      }
    }
    const count = (end - start) * channels;
    out.push({
      startSec: start / sampleRate,
      rmsDb: sumSq > 0
        ? Math.max(PEAK_FLOOR_DB, 10 * Math.log10(sumSq / count))
        : PEAK_FLOOR_DB,
      peakDb: linearToDb(peak, PEAK_FLOOR_DB),
    });
  }
  return out;
}

/**
 * Silent intervals where the peak level stays below `thresholdDb` for at
 * least `minDurationSec`. Evaluated in 5 ms blocks (a block is silent when
 * every channel's peak in it is below the threshold), so boundaries are
 * accurate to 5 ms and brief zero crossings inside loud material do not
 * split intervals. Intervals are [startSec, endSec), end capped at the
 * audio duration.
 */
export function detectSilence(
  samples: Float32Array, sampleRate: number, channels: number,
  thresholdDb: number, minDurationSec: number,
): { startSec: number; endSec: number }[] {
  const frames = checkPcm(samples, sampleRate, channels);
  reqFinite(thresholdDb, 'عتبة الصمت');
  reqFinite(minDurationSec, 'الحد الأدنى لمدة الصمت');
  if (minDurationSec < 0) throw new Error('الحد الأدنى لمدة الصمت لا يمكن أن يكون سالباً');
  const threshold = dbToLinear(clamp(thresholdDb, -120, 24));
  const blockFrames = Math.max(1, Math.round(sampleRate * 0.005));
  const durationSec = frames / sampleRate;
  const out: { startSec: number; endSec: number }[] = [];
  let runStartBlock = -1;
  const blockCount = Math.ceil(frames / blockFrames);
  const flush = (endBlock: number): void => {
    if (runStartBlock < 0) return;
    const startSec = (runStartBlock * blockFrames) / sampleRate;
    const endSec = Math.min(durationSec, (endBlock * blockFrames) / sampleRate);
    if (endSec - startSec >= minDurationSec) out.push({ startSec, endSec });
    runStartBlock = -1;
  };
  for (let b = 0; b < blockCount; b++) {
    const start = b * blockFrames;
    const end = Math.min(frames, start + blockFrames);
    let peak = 0;
    for (let i = start; i < end && peak < threshold; i++) {
      for (let ch = 0; ch < channels; ch++) {
        const mag = Math.abs(samples[i * channels + ch]!);
        if (mag > peak) peak = mag;
      }
    }
    if (peak < threshold) {
      if (runStartBlock < 0) runStartBlock = b;
    } else {
      flush(b);
    }
  }
  flush(blockCount);
  return out;
}

/**
 * Ducking gain envelope for a music track under voice.
 *
 * Points are emitted every `hopSec` (default 0.1 s) from 0 to
 * `durationSec` inclusive. The target gain is `-amountDb` while the voice
 * window covering that time has rmsDb >= thresholdDb, else 0 dB; each
 * voice window covers from its startSec until the next window's startSec
 * (the last until durationSec). The gain moves toward the target with a
 * one-pole smoother: attackMs while ducking down, releaseMs while
 * recovering. There is no lookahead — shift the envelope earlier at the
 * call site if the dip must precede the voice.
 *
 * When ducking is disabled the same points are returned with gainDb = 0
 * (never an empty array), so callers can always build a volume expression.
 */
export function duckEnvelopeDb(
  voiceWindows: { startSec: number; rmsDb: number }[],
  duck: DuckingSettings,
  durationSec: number,
  hopSec = 0.1,
): { timeSec: number; gainDb: number }[] {
  reqFinite(durationSec, 'مدة غلاف الخفض');
  reqFinite(hopSec, 'خطوة غلاف الخفض');
  if (durationSec < 0) throw new Error('مدة غلاف الخفض لا يمكن أن تكون سالبة');
  if (hopSec <= 0 || hopSec > 10) throw new Error('خطوة غلاف الخفض يجب أن تكون بين 0 و10 ثوانٍ');
  const amount = clamp(reqFinite(duck.amountDb, 'مقدار الخفض'), 0, 30);
  const threshold = reqFinite(duck.thresholdDb, 'عتبة الخفض');
  const attackMs = clamp(reqFinite(duck.attackMs, 'هجوم الخفض'), 1, 5000);
  const releaseMs = clamp(reqFinite(duck.releaseMs, 'تحرر الخفض'), 1, 10_000);

  const windows = [...voiceWindows]
    .filter((w) => Number.isFinite(w.startSec) && Number.isFinite(w.rmsDb))
    .sort((a, b) => a.startSec - b.startSec);

  const points: { timeSec: number; gainDb: number }[] = [];
  const steps = Math.floor(durationSec / hopSec + 1e-9);
  let gain = 0;
  let winIdx = -1;
  for (let s = 0; s <= steps; s++) {
    const t = s * hopSec;
    if (duck.enabled) {
      while (winIdx + 1 < windows.length && windows[winIdx + 1]!.startSec <= t) {
        winIdx += 1;
      }
      const voice = winIdx >= 0 ? windows[winIdx]! : null;
      const target = voice !== null && voice.rmsDb >= threshold ? -amount : 0;
      if (s > 0) {
        const tauMs = target < gain ? attackMs : releaseMs;
        const coeff = 1 - Math.exp(-(hopSec * 1000) / tauMs);
        gain += (target - gain) * coeff;
        if (Math.abs(gain) < 1e-4) gain = 0;
      } else {
        // Start already ducked if the voice is loud at t=0 (no fade-in dip).
        gain = target;
      }
    }
    points.push({ timeSec: t, gainDb: gain });
  }
  // Always end exactly at durationSec when it is not on the hop grid.
  if (durationSec - steps * hopSec > 1e-9) {
    points.push({ timeSec: durationSec, gainDb: gain });
  }
  return points;
}

// ------------------------------------------------------------ loudnorm JSON

/**
 * Parse the JSON block ffmpeg's `loudnorm=print_format=json` prints to
 * stderr (values are strings there). Searches the text for a JSON object
 * carrying input_i / input_tp / input_lra / input_thresh. Returns null
 * when no such object exists or a value is not a finite number (ffmpeg
 * reports "-inf" for silence, which callers should treat as "no
 * measurable loudness", hence null rather than a fake floor).
 */
export function parseLoudnormJson(
  text: string,
): { inputI: number; inputTp: number; inputLra: number; inputThresh: number } | null {
  if (typeof text !== 'string') return null;
  // Candidate objects: every {...} span without nested braces (loudnorm's
  // block is flat). Try the last match first — it is the final measurement
  // when ffmpeg prints more than one.
  const candidates = text.match(/\{[^{}]*\}/g);
  if (!candidates) return null;
  for (let i = candidates.length - 1; i >= 0; i--) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidates[i]!);
    } catch {
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null) continue;
    const o = parsed as Record<string, unknown>;
    if (!('input_i' in o) || !('input_tp' in o)
      || !('input_lra' in o) || !('input_thresh' in o)) continue;
    const num = (v: unknown): number => (
      typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : Number.NaN
    );
    const result = {
      inputI: num(o.input_i),
      inputTp: num(o.input_tp),
      inputLra: num(o.input_lra),
      inputThresh: num(o.input_thresh),
    };
    if (!Number.isFinite(result.inputI) || !Number.isFinite(result.inputTp)
      || !Number.isFinite(result.inputLra) || !Number.isFinite(result.inputThresh)) {
      return null;
    }
    return result;
  }
  return null;
}
