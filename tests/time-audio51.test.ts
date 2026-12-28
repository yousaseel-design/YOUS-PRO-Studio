import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  AUDIO_FX_PRESETS, SPEED_CURVE_PRESETS, applyAudioFx, applyDeesser,
  applyDenoise, applyEcho, applyHumNotch, applyPitchShift,
  createSpeedRemap, defaultAudioFx, detectSpeechFromFrameDb,
  detectSpeechRegions, duckGainDbAt, effectiveSpeedAt, echoTailSec,
  ffmpegAudioFxChain, ffmpegAudioFxFilters, ffmpegVolumeExpression,
  isAudioFxActive, localProgressAtSource, meanSpeed, normalizeAudioFx,
  normalizeSpeedCurve, reverseSamples, sourceFrameAt, sourceProgressAt,
  speedAt, speedCurveDurationFrames, speechDuckEnvelope,
  validateSpeedCurve, type SpeedCurve,
} from '../src/core/timeAudio51.js';

const SR = 48_000;

/** Deterministic RNG so noise measurements are reproducible. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function sine(amp: number, freq: number, sec: number, channels = 1): Float32Array {
  const frames = Math.round(sec * SR);
  const out = new Float32Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const v = amp * Math.sin((2 * Math.PI * freq * i) / SR);
    for (let ch = 0; ch < channels; ch++) out[i * channels + ch] = v;
  }
  return out;
}

function mixInto(dst: Float32Array, src: Float32Array): Float32Array {
  for (let i = 0; i < Math.min(dst.length, src.length); i++) dst[i] = dst[i]! + src[i]!;
  return dst;
}

function rmsDb(samples: Float32Array, fromSec: number, toSec: number, channels = 1): number {
  const from = Math.round(fromSec * SR) * channels;
  const to = Math.min(samples.length, Math.round(toSec * SR) * channels);
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! ** 2;
  const mean = sum / Math.max(1, to - from);
  return mean > 0 ? 10 * Math.log10(mean) : -120;
}

/** Goertzel amplitude estimate of one frequency in a mono segment. */
function toneAmp(samples: Float32Array, freq: number, fromSec: number, toSec: number): number {
  const from = Math.round(fromSec * SR);
  const to = Math.min(samples.length, Math.round(toSec * SR));
  let re = 0;
  let im = 0;
  for (let i = from; i < to; i++) {
    const w = (2 * Math.PI * freq * i) / SR;
    re += samples[i]! * Math.cos(w);
    im -= samples[i]! * Math.sin(w);
  }
  return (2 / (to - from)) * Math.hypot(re, im);
}

function zeroCrossFreq(samples: Float32Array, fromSec: number, toSec: number): number {
  const from = Math.round(fromSec * SR);
  const to = Math.min(samples.length, Math.round(toSec * SR));
  let crossings = 0;
  for (let i = from + 1; i < to; i++) {
    if ((samples[i - 1]! < 0 && samples[i]! >= 0)) crossings++;
  }
  return crossings / (toSec - fromSec);
}

function near(actual: number, expected: number, tol: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= tol,
    `${what}: got ${actual}, expected ${expected} ±${tol}`);
}

// ------------------------------------------------------------------- speed

const ramp: SpeedCurve = { keyframes: [{ at: 0, speed: 0.5 }, { at: 1, speed: 2 }] };
const slowMiddle: SpeedCurve = {
  keyframes: [{ at: 0, speed: 1 }, { at: 0.5, speed: 0.35 }, { at: 1, speed: 1 }],
};

test('speed curve: exact endpoints, monotonic, constant is identity', () => {
  for (const curve of [ramp, slowMiddle, ...SPEED_CURVE_PRESETS.map((p) => p.curve)]) {
    assert.equal(sourceProgressAt(curve, 0), curve.reverse ? 1 : 0);
    assert.equal(sourceProgressAt(curve, 1), curve.reverse ? 0 : 1);
    let prev = sourceProgressAt(curve, 0);
    for (let i = 1; i <= 100; i++) {
      const v = sourceProgressAt(curve, i / 100);
      if (curve.reverse) assert.ok(v < prev, `reverse monotonic at ${i}`);
      else assert.ok(v > prev, `monotonic at ${i}`);
      prev = v;
    }
  }
  const constant: SpeedCurve = { keyframes: [{ at: 0, speed: 1 }, { at: 1, speed: 1 }] };
  for (const p of [0, 0.25, 0.5, 0.9, 1]) near(sourceProgressAt(constant, p), p, 1e-12, 'identity');
  // Fixed duration: a slow middle means the edges run faster than the
  // mean, so MORE than 25% of the source is consumed by local 25%, and
  // exactly half by the midpoint (symmetric curve).
  assert.ok(sourceProgressAt(slowMiddle, 0.25) > 0.25);
  near(sourceProgressAt(slowMiddle, 0.5), 0.5, 1e-9, 'slow-middle symmetry');
  console.log(`[measure] slow-middle sourceProgress@0.25=${sourceProgressAt(slowMiddle, 0.25).toFixed(4)} @0.5=${sourceProgressAt(slowMiddle, 0.5).toFixed(4)}`);
});

test('speed curve: mean, instantaneous, fixed vs natural semantics', () => {
  near(meanSpeed(ramp), 1.25, 1e-9, 'smooth ramp mean');
  near(speedAt(ramp, 0), 0.5, 1e-12, 'speedAt start');
  near(speedAt(ramp, 0.5), 1.25, 1e-12, 'speedAt smooth midpoint');
  near(speedAt(ramp, 1), 2, 1e-12, 'speedAt end');
  // Fixed: duration unchanged by shape; effective speed normalized by mean.
  assert.equal(speedCurveDurationFrames(ramp, 300, 1, 'fixed'), 300);
  assert.equal(speedCurveDurationFrames(ramp, 300, 2, 'fixed'), 150);
  near(effectiveSpeedAt(ramp, 1, 1, 'fixed'), 2 / 1.25, 1e-9, 'fixed effective end');
  // Natural: mean stretches duration; effective speed is raw.
  assert.equal(speedCurveDurationFrames(ramp, 300, 1, 'natural'), 240);
  near(effectiveSpeedAt(ramp, 1, 1, 'natural'), 2, 1e-9, 'natural effective end');
  // Scaling every keyframe changes nothing in fixed mode.
  const scaled: SpeedCurve = { keyframes: [{ at: 0, speed: 1 }, { at: 1, speed: 4 }] };
  near(sourceProgressAt(scaled, 0.3), sourceProgressAt(ramp, 0.3), 1e-9, 'scale invariance');
  // Inverse round-trips, including reversed.
  for (const curve of [ramp, slowMiddle, { ...ramp, reverse: true }]) {
    for (const p of [0.1, 0.37, 0.8]) {
      near(localProgressAtSource(curve, sourceProgressAt(curve, p)), p, 1e-6, 'inverse');
    }
  }
});

test('speed curve: hold steps, sourceFrameAt, validation and clamping', () => {
  const hold: SpeedCurve = {
    keyframes: [
      { at: 0, speed: 0.5, easing: 'hold' },
      { at: 0.5, speed: 2, easing: 'hold' },
      { at: 1, speed: 2 },
    ],
  };
  near(speedAt(hold, 0.49), 0.5, 1e-12, 'hold before step');
  near(speedAt(hold, 0.5), 2, 1e-12, 'hold at step');
  near(sourceProgressAt(hold, 0.5), 0.25 / 1.25, 1e-9, 'hold integral');
  assert.equal(sourceFrameAt(ramp, 0, 100, 50, 350), 50);
  assert.equal(sourceFrameAt(ramp, 100, 100, 50, 350), 350);
  assert.equal(sourceFrameAt({ ...ramp, reverse: true }, 0, 100, 50, 350), 350);
  assert.equal(sourceFrameAt({ ...ramp, reverse: true }, 100, 100, 50, 350), 50);

  assert.deepEqual(validateSpeedCurve(ramp), []);
  assert.ok(validateSpeedCurve({ keyframes: [{ at: 2, speed: 0 }] }).length >= 2);
  assert.ok(validateSpeedCurve({ keyframes: [{ at: 0.5, speed: 1 }, { at: 0.5, speed: 1 }] }).length >= 1);
  const normalized = normalizeSpeedCurve({
    keyframes: [{ at: 1.4, speed: 99 }, { at: -1, speed: 0.001 }, { at: 1, speed: 2 }],
  });
  assert.equal(normalized.keyframes[0]!.speed, 0.1);
  assert.equal(normalized.keyframes[normalized.keyframes.length - 1]!.speed, 2);
  assert.throws(() => normalizeSpeedCurve({ keyframes: [{ at: 0, speed: Number.NaN }] }));
  const remap = createSpeedRemap(slowMiddle);
  near(remap.sourceProgressAt(0.5), 0.5, 1e-9, 'remap symmetry');
  near(remap.meanSpeed, meanSpeed(slowMiddle), 1e-12, 'remap mean');
  for (const preset of SPEED_CURVE_PRESETS) {
    assert.deepEqual(validateSpeedCurve(preset.curve), [], preset.id);
  }
});

// ------------------------------------------------------------------ audio fx

test('audio fx settings: defaults off, clamping, presets sane', () => {
  assert.equal(isAudioFxActive(defaultAudioFx()), false);
  assert.equal(ffmpegAudioFxChain(defaultAudioFx()), '');
  const clamped = normalizeAudioFx({
    pitchSemitones: 99, echoMix: 5, echoDelayMs: 1, denoise: 2, humHz: 500,
  });
  assert.equal(clamped.pitchSemitones, 12);
  assert.equal(clamped.echoMix, 0.55);
  assert.equal(clamped.echoDelayMs, 40);
  assert.equal(clamped.denoise, 1);
  assert.equal(clamped.humHz, 70);
  assert.throws(() => normalizeAudioFx({ denoise: Number.POSITIVE_INFINITY }));
  for (const preset of AUDIO_FX_PRESETS) {
    assert.equal(isAudioFxActive(preset.fx), true, preset.id);
    assert.ok(Math.abs(preset.fx.pitchSemitones) <= 4, `${preset.id} gentle pitch`);
    assert.ok(preset.fx.echoMix <= 0.3, `${preset.id} gentle echo`);
  }
  near(echoTailSec({ echoMix: 0.22, echoDelayMs: 260 }), 0.78, 1e-9, 'echo tail');
});

test('hum notch: 50 Hz hum drops hard, voice tone survives', () => {
  const input = mixInto(sine(0.4, 50, 1), sine(0.3, 220, 1));
  const out = applyHumNotch(input, SR, 1, 50, 1);
  const humBefore = toneAmp(input, 50, 0.5, 1);
  const humAfter = toneAmp(out, 50, 0.5, 1);
  const voiceBefore = toneAmp(input, 220, 0.5, 1);
  const voiceAfter = toneAmp(out, 220, 0.5, 1);
  const humDropDb = 20 * Math.log10(humBefore / Math.max(1e-9, humAfter));
  const voiceChangeDb = Math.abs(20 * Math.log10(voiceAfter / voiceBefore));
  console.log(`[measure] hum50 drop=${humDropDb.toFixed(1)}dB voice220 change=${voiceChangeDb.toFixed(2)}dB`);
  assert.ok(humDropDb > 25, `hum drop ${humDropDb}dB`);
  assert.ok(voiceChangeDb < 1.5, `voice change ${voiceChangeDb}dB`);
  // 60 Hz mains works too; wrong-frequency setting is shallower (honest limit).
  const input60 = sine(0.4, 60, 1);
  const out60 = applyHumNotch(input60, SR, 1, 60, 1);
  assert.ok(toneAmp(out60, 60, 0.5, 1) < toneAmp(input60, 60, 0.5, 1) * 0.05);
});

test('echo: impulse repeats at delay with geometric decay and a tail', () => {
  const input = new Float32Array(SR);
  input[0] = 1;
  const out = applyEcho(input, SR, 1, 0.4, 100);
  const delay = Math.round(0.1 * SR);
  const comp = 1 / Math.sqrt(1 + 0.16 + 0.0256 + 0.004096);
  near(out[0]!, comp, 1e-6, 'dry tap');
  near(out[delay]!, comp * 0.4, 1e-6, 'first repeat');
  near(out[delay * 2]!, comp * 0.16, 1e-6, 'second repeat');
  near(out[delay * 3]!, comp * 0.064, 1e-6, 'third repeat');
  assert.equal(out[delay - 1], 0);
  console.log(`[measure] echo taps=${[0, 1, 2, 3].map((t) => out[delay * t]!.toFixed(4)).join('/')}`);
});

test('de-esser: sibilance band drops far more than low speech', () => {
  const hiss = sine(0.6, 8000, 0.5);
  const voice = sine(0.6, 300, 0.5);
  const hissOut = applyDeesser(hiss, SR, 1, 0.8);
  const voiceOut = applyDeesser(voice, SR, 1, 0.8);
  const hissDrop = rmsDb(hiss, 0.2, 0.5) - rmsDb(hissOut, 0.2, 0.5);
  const voiceDrop = rmsDb(voice, 0.2, 0.5) - rmsDb(voiceOut, 0.2, 0.5);
  console.log(`[measure] deess 8kHz drop=${hissDrop.toFixed(1)}dB 300Hz drop=${voiceDrop.toFixed(2)}dB`);
  assert.ok(hissDrop > 6, `hiss drop ${hissDrop}`);
  assert.ok(voiceDrop < 1, `voice drop ${voiceDrop}`);
  assert.ok(hissDrop > voiceDrop + 5);
});

test('denoise: stationary noise drops in pauses, tone burst survives', () => {
  const rand = rng(42);
  const sec = 1.4;
  const input = new Float32Array(Math.round(sec * SR));
  for (let i = 0; i < input.length; i++) input[i] = (rand() * 2 - 1) * 0.08;
  // Tone burst 0.5..0.9 s over the noise; pauses before/after teach the gate.
  for (let i = Math.round(0.5 * SR); i < Math.round(0.9 * SR); i++) {
    input[i] = input[i]! + 0.4 * Math.sin((2 * Math.PI * 1000 * i) / SR);
  }
  const out = applyDenoise(input, SR, 1, 0.75);
  const noiseDrop = rmsDb(input, 1.05, 1.35) - rmsDb(out, 1.05, 1.35);
  const toneBefore = toneAmp(input, 1000, 0.6, 0.85);
  const toneAfter = toneAmp(out, 1000, 0.6, 0.85);
  const toneChangeDb = Math.abs(20 * Math.log10(toneAfter / toneBefore));
  console.log(`[measure] denoise noise drop=${noiseDrop.toFixed(1)}dB tone1k change=${toneChangeDb.toFixed(2)}dB`);
  assert.ok(noiseDrop > 6, `noise drop ${noiseDrop}`);
  assert.ok(toneChangeDb < 2.5, `tone change ${toneChangeDb}`);
});

test('pitch: octave up/down with duration preserved; tape mode scales', () => {
  const input = sine(0.5, 440, 0.5);
  const up = applyPitchShift(input, SR, 1, 12, true);
  assert.equal(up.length, input.length);
  const upFreq = zeroCrossFreq(up, 0.1, 0.4);
  const down = applyPitchShift(input, SR, 1, -12, true);
  const downFreq = zeroCrossFreq(down, 0.1, 0.4);
  console.log(`[measure] pitch 440 +12st=${upFreq.toFixed(0)}Hz -12st=${downFreq.toFixed(0)}Hz rmsUp=${rmsDb(up, 0.1, 0.4).toFixed(1)}dB`);
  near(upFreq, 880, 60, 'octave up');
  near(downFreq, 220, 30, 'octave down');
  assert.ok(rmsDb(up, 0.1, 0.4) > -15, 'pitch up keeps level');
  const tape = applyPitchShift(input, SR, 1, 12, false);
  near(tape.length, input.length / 2, 2, 'tape duration');
});

test('reverse and full chain stay finite and length-stable', () => {
  const input = Float32Array.from([1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...reverseSamples(input, 2)], [5, 6, 3, 4, 1, 2]);
  const stereo = sine(0.3, 220, 0.5, 2);
  const clean = AUDIO_FX_PRESETS.find((p) => p.id === 'clean-voice')!.fx;
  const out = applyAudioFx(stereo, SR, 2, { ...clean, echoMix: 0.22, pitchSemitones: 2 });
  assert.equal(out.length, stereo.length);
  assert.ok(out.every((v) => Number.isFinite(v) && Math.abs(v) < 2));
});

test('performance: one second of stereo through the full chain', () => {
  const rand = rng(7);
  const input = sine(0.3, 220, 1, 2);
  for (let i = 0; i < input.length; i++) input[i] = input[i]! + (rand() * 2 - 1) * 0.03;
  const fx = {
    ...AUDIO_FX_PRESETS.find((p) => p.id === 'clean-voice')!.fx,
    echoMix: 0.22, pitchSemitones: 2,
  };
  const t0 = performance.now();
  const out = applyAudioFx(input, SR, 2, fx);
  const elapsed = performance.now() - t0;
  console.log(`[measure] full-chain DSP 1s stereo=${elapsed.toFixed(1)}ms`);
  assert.equal(out.length, input.length);
  assert.ok(elapsed < 1500, `DSP too slow: ${elapsed}ms for 1s`);
});

// --------------------------------------------------------------------- VAD

test('VAD finds known speech regions in PCM and frame levels', () => {
  const rand = rng(99);
  const input = new Float32Array(4 * SR);
  for (let i = 0; i < input.length; i++) input[i] = (rand() * 2 - 1) * 0.004;
  const burst = (from: number, to: number): void => {
    for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) {
      const am = 0.7 + 0.3 * Math.sin((2 * Math.PI * 5 * i) / SR);
      input[i] = input[i]! + 0.35 * am * Math.sin((2 * Math.PI * 180 * i) / SR);
    }
  };
  burst(0.5, 1.5);
  burst(2.5, 3.2);
  const regions = detectSpeechRegions(input, SR, 1);
  console.log(`[measure] VAD regions=${regions.map((r) => `${r.startSec.toFixed(2)}-${r.endSec.toFixed(2)}`).join(' ')}`);
  assert.equal(regions.length, 2);
  near(regions[0]!.startSec, 0.5, 0.25, 'region1 start');
  near(regions[0]!.endSec, 1.5, 0.3, 'region1 end');
  near(regions[1]!.startSec, 2.5, 0.25, 'region2 start');
  near(regions[1]!.endSec, 3.2, 0.3, 'region2 end');
  assert.ok(regions[0]!.peakDb > -20);

  assert.deepEqual(detectSpeechRegions(new Float32Array(SR), SR, 1), []);
  const loud = detectSpeechFromFrameDb(new Array(100).fill(-12), 0.02);
  assert.equal(loud.length, 1);
  near(loud[0]!.endSec, 2, 0.01, 'continuous speech end');
});

test('speech duck envelope dips before speech and recovers after', () => {
  const points = speechDuckEnvelope(
    [{ startSec: 1, endSec: 2, peakDb: -10, meanDb: -16 }], 3,
    { amountDb: 9, attackMs: 120, releaseMs: 450, lookaheadMs: 120 },
  );
  assert.ok(duckGainDbAt(points, 0.5) > -0.1);
  const atStart = duckGainDbAt(points, 1);
  const mid = duckGainDbAt(points, 1.5);
  const after = duckGainDbAt(points, 2.9);
  console.log(`[measure] duck gain @1.0=${atStart.toFixed(2)}dB @1.5=${mid.toFixed(2)}dB @2.9=${after.toFixed(2)}dB`);
  assert.ok(atStart < -6, `dip ready at speech start: ${atStart}`);
  near(mid, -9, 0.2, 'full dip');
  assert.ok(after > -0.5, `recovered: ${after}`);
  const expr = ffmpegVolumeExpression(points);
  assert.ok(expr !== null && expr.startsWith("volume='if(lt(t,"));
  assert.equal(ffmpegVolumeExpression(speechDuckEnvelope([], 2)), null);
});

// ------------------------------------------------------------------ ffmpeg

test('ffmpeg builders: exact shapes, clamping, inactive omitted', () => {
  const chain = ffmpegAudioFxFilters({
    reverse: true, humAmount: 0.6, humHz: 50, denoise: 0.45, deess: 0.35,
    pitchSemitones: -3, echoMix: 0.22, echoDelayMs: 260,
  });
  assert.equal(chain[0], 'areverse');
  assert.ok(chain.some((f) => f.startsWith('bandreject=frequency=50:')));
  assert.ok(chain.some((f) => f.startsWith('afftdn=nr=10.8:')));
  assert.ok(chain.some((f) => f.startsWith('deesser=i=0.35:')));
  assert.ok(chain.some((f) => f.startsWith('asetrate=')));
  assert.ok(chain.some((f) => f.startsWith('aecho=1:')));
  console.log(`[measure] ffmpeg chain=${chain.join(',')}`);
  assert.deepEqual(ffmpegAudioFxFilters({}), []);
  assert.throws(() => ffmpegAudioFxFilters({ echoMix: Number.NaN }));
  // Numbers only: no shell/filtergraph injection characters beyond syntax.
  assert.ok(!/[;[\]'"\\]/.test(ffmpegAudioFxChain({ echoMix: 0.5, denoise: 1, pitchSemitones: 12 })));
});

test('ffmpeg actually parses and runs every preset chain', (t) => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
  } catch {
    t.skip('ffmpeg not available');
    return;
  }
  for (const preset of AUDIO_FX_PRESETS) {
    const chain = ffmpegAudioFxChain(preset.fx);
    const res = spawnSync('ffmpeg', [
      '-hide_banner', '-nostats', '-f', 'lavfi',
      '-i', 'sine=frequency=440:sample_rate=48000:duration=0.3',
      '-af', chain, '-f', 'null', '-',
    ], { encoding: 'utf8' });
    assert.equal(res.status, 0, `${preset.id}: ${res.stderr.slice(-400)}`);
  }
  // Pitch chain preserves duration in ffmpeg too (sample count check).
  const chain = ffmpegAudioFxChain({ pitchSemitones: 7 });
  const res = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-f', 'lavfi',
    '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-af', chain, '-f', 'f32le', '-',
  ], { maxBuffer: 4 * 1024 * 1024 });
  assert.equal(res.status, 0);
  const frames = (res.stdout as Buffer).length / 4;
  console.log(`[measure] ffmpeg pitch +7st frames=${frames} (input 48000)`);
  near(frames, SR, SR * 0.08, 'ffmpeg pitch duration');
  // Duck volume expression runs.
  const points = speechDuckEnvelope(
    [{ startSec: 0.1, endSec: 0.25, peakDb: -10, meanDb: -16 }], 0.4,
  );
  const expr = ffmpegVolumeExpression(points)!;
  const res2 = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-f', 'lavfi',
    '-i', 'sine=frequency=440:sample_rate=48000:duration=0.4',
    '-af', expr, '-f', 'null', '-',
  ], { encoding: 'utf8' });
  assert.equal(res2.status, 0, res2.stderr.slice(-400));
});
