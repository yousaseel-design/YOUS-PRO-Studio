import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  defaultCompressor, defaultDucking, defaultEq, defaultMasterAudio,
  defaultTrackAudio, detectSilence, duckEnvelopeDb, eqResponseDb,
  ffmpegCompressorFilter, ffmpegEqFilters, ffmpegLimiterFilter,
  measureLoudness, parseLoudnormJson, rmsWindows,
} from '../src/core/audio.js';
import {
  decodeAudioFile, detectFileSilence, measureFileLoudness, waveformPeaks,
} from '../src/main/audioAnalysis.js';

const SR = 48_000;

function ffmpegAvailable(): boolean {
  try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; }
}

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-phase4-audio-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

/** Interleaved sine, same signal on every channel. */
function sine(
  amp: number, freq: number, sec: number, channels = 2, phase = 0,
): Float32Array {
  const frames = Math.round(sec * SR);
  const out = new Float32Array(frames * channels);
  for (let i = 0; i < frames; i++) {
    const v = amp * Math.sin((2 * Math.PI * freq * i) / SR + phase);
    for (let ch = 0; ch < channels; ch++) out[i * channels + ch] = v;
  }
  return out;
}

function near(actual: number, expected: number, tol: number, what: string): void {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${what}: got ${actual}, expected ${expected} ±${tol}`,
  );
}

test('defaults match the phase-4 interface and are fresh objects', () => {
  assert.deepEqual(defaultEq(), [
    { type: 'lowshelf', freq: 100, gainDb: 0, q: 0.707 },
    { type: 'peaking', freq: 500, gainDb: 0, q: 1 },
    { type: 'peaking', freq: 3000, gainDb: 0, q: 1 },
    { type: 'highshelf', freq: 8000, gainDb: 0, q: 0.707 },
  ]);
  assert.deepEqual(defaultCompressor(), {
    enabled: false, thresholdDb: -18, ratio: 3,
    attackMs: 10, releaseMs: 200, makeupDb: 0,
  });
  const track = defaultTrackAudio();
  assert.equal(track.gainDb, 0);
  assert.equal(track.pan, 0);
  assert.equal(track.solo, false);
  assert.equal(track.role, 'none');
  assert.deepEqual(track.eq, defaultEq());
  assert.deepEqual(track.compressor, defaultCompressor());

  const master = defaultMasterAudio();
  assert.equal(master.gainDb, 0);
  assert.equal(master.limiterCeilingDb, -1);
  assert.equal(master.loudnessTargetLufs, null);
  assert.deepEqual(master.eq, defaultEq());

  assert.deepEqual(defaultDucking(), {
    enabled: false, amountDb: 8, thresholdDb: -30, attackMs: 50, releaseMs: 300,
  });

  // Mutating one default must not leak into the next call.
  track.eq[0]!.gainDb = 9;
  track.compressor.ratio = 20;
  assert.equal(defaultTrackAudio().eq[0]!.gainDb, 0);
  assert.equal(defaultTrackAudio().compressor.ratio, 3);
});

test('eqResponseDb: flat is 0, peaking hits its gain at center, shelves half at corner', () => {
  for (const f of [20, 100, 1000, 8000, 19_000]) {
    assert.equal(eqResponseDb(defaultEq(), f), 0);
  }
  const peak = [{ type: 'peaking' as const, freq: 1000, gainDb: 6, q: 1 }];
  near(eqResponseDb(peak, 1000), 6, 0.01, 'peaking at center');
  assert.ok(Math.abs(eqResponseDb(peak, 100)) < 0.2, 'peaking far below');
  assert.ok(Math.abs(eqResponseDb(peak, 10_000)) < 0.2, 'peaking far above');

  const low = [{ type: 'lowshelf' as const, freq: 100, gainDb: 6, q: 0.707 }];
  near(eqResponseDb(low, 20), 6, 0.05, 'lowshelf near DC = full gain');
  near(eqResponseDb(low, 100), 3, 0.05, 'lowshelf at corner = half gain (dB)');
  assert.ok(Math.abs(eqResponseDb(low, 10_000)) < 0.01, 'lowshelf far above');

  const high = [{ type: 'highshelf' as const, freq: 8000, gainDb: -6, q: 0.707 }];
  assert.ok(Math.abs(eqResponseDb(high, 100)) < 0.01, 'highshelf far below');
  near(eqResponseDb(high, 8000), -3, 0.05, 'highshelf at corner = half gain (dB)');
  near(eqResponseDb(high, 19_000), -6, 0.05, 'highshelf near Nyquist = full gain');

  // Bands sum in dB.
  near(eqResponseDb([...peak, ...peak], 1000), 12, 0.02, 'two peaking bands sum');
  assert.throws(() => eqResponseDb(peak, Number.NaN));
  assert.throws(() => eqResponseDb([{ type: 'peaking', freq: 1000, gainDb: Number.NaN, q: 1 }], 1000));
});

test('ffmpeg filter builders: exact strings, zero-gain skip, clamps, disabled compressor', () => {
  assert.deepEqual(ffmpegEqFilters(defaultEq()), []); // flat EQ needs no filter
  assert.deepEqual(
    ffmpegEqFilters([
      { type: 'lowshelf', freq: 100, gainDb: 3, q: 0.707 },
      { type: 'peaking', freq: 500, gainDb: 0, q: 1 },
      { type: 'peaking', freq: 3000, gainDb: -2.5, q: 1.4 },
      { type: 'highshelf', freq: 8000, gainDb: 4, q: 0.707 },
    ]),
    [
      'bass=frequency=100:width_type=q:width=0.707:gain=3',
      'equalizer=frequency=3000:width_type=q:width=1.4:gain=-2.5',
      'treble=frequency=8000:width_type=q:width=0.707:gain=4',
    ],
  );
  // Out-of-range values clamp to the project ranges instead of breaking ffmpeg.
  assert.deepEqual(
    ffmpegEqFilters([{ type: 'peaking', freq: 99_999, gainDb: 60, q: 100 }]),
    ['equalizer=frequency=20000:width_type=q:width=18:gain=24'],
  );
  assert.throws(() => ffmpegEqFilters([{ type: 'peaking', freq: Number.NaN, gainDb: 3, q: 1 }]));

  assert.equal(ffmpegCompressorFilter(defaultCompressor()), null);
  const comp = ffmpegCompressorFilter({
    ...defaultCompressor(), enabled: true, makeupDb: 3,
  })!;
  // threshold -18 dB -> 0.125893 linear, makeup +3 dB -> 1.412538 linear.
  assert.equal(
    comp,
    'acompressor=threshold=0.125893:ratio=3:attack=10:release=200'
    + ':makeup=1.412538:knee=2.82843:link=maximum:detection=rms:mix=1',
  );

  assert.equal(ffmpegLimiterFilter(-1), 'alimiter=limit=0.891251:level=false:latency=true');
  assert.equal(ffmpegLimiterFilter(6), 'alimiter=limit=1:level=false:latency=true'); // clamped to 0 dB
  assert.throws(() => ffmpegLimiterFilter(Number.POSITIVE_INFINITY));
});

test('loudness of a known sine matches theory (stereo/mono, level scaling)', () => {
  // Theory: stereo 1 kHz sine, amplitude 0.5. Mean square per channel is
  // 0.125, summed over 2 channels = 0.25 -> -6.02 dB; BS.1770 adds the
  // -0.691 offset and K-weighting at 1 kHz is about +0.70 dB, so the
  // expected integrated loudness is about -6.01 LUFS. Tolerance 0.15 LU
  // covers filter start-up transients; ffmpeg loudnorm/ebur128 measure
  // the same signal at -6.05 / -6.0 LUFS (see the integration test).
  const stereo = measureLoudness(sine(0.5, 1000, 3), SR, 2);
  near(stereo.integratedLufs, -6.01, 0.15, 'stereo integrated');
  near(stereo.momentaryMaxLufs, -6.01, 0.15, 'stereo momentary max');
  near(stereo.shortTermMaxLufs, -6.01, 0.15, 'stereo short-term max');
  near(stereo.samplePeakDb, -6.02, 0.05, 'stereo sample peak');
  near(stereo.truePeakDb, -6.02, 0.05, 'stereo true peak');

  // Mono carries one channel of energy: exactly 10*log10(2) = 3.01 LU less.
  const mono = measureLoudness(sine(0.5, 1000, 3, 1), SR, 1);
  near(mono.integratedLufs, stereo.integratedLufs - 3.01, 0.05, 'mono vs stereo');
  near(mono.truePeakDb, -6.02, 0.05, 'mono true peak');

  // Halving the amplitude drops loudness by 6.02 LU.
  const quieter = measureLoudness(sine(0.25, 1000, 3), SR, 2);
  near(quieter.integratedLufs, stereo.integratedLufs - 6.02, 0.05, 'level scaling');

  // Shorter than the 400 ms / 3 s windows: measured as one whole window.
  const short = measureLoudness(sine(0.5, 1000, 0.2), SR, 2);
  near(short.integratedLufs, -6.01, 0.2, 'short clip integrated');
  near(short.shortTermMaxLufs, short.integratedLufs, 0.01, 'short clip short-term');

  // Relative gating: 2 s loud + 2 s at -40 dB relative. The quiet half is
  // below the -10 LU relative gate, so integrated stays near the loud
  // part (-6.01) instead of the ungated average (about -9.0).
  const gated = new Float32Array(SR * 4 * 2);
  gated.set(sine(0.5, 1000, 2), 0);
  gated.set(sine(0.005, 1000, 2), SR * 2 * 2);
  const g = measureLoudness(gated, SR, 2);
  assert.ok(g.integratedLufs > -6.6 && g.integratedLufs < -6.1,
    `gated integrated ${g.integratedLufs} should exclude the quiet half`);
  near(g.momentaryMaxLufs, -6.01, 0.15, 'gated momentary max');
});

test('silence and empty input report documented floors, never Infinity/NaN', () => {
  for (const samples of [new Float32Array(SR * 2 * 2), new Float32Array(0)]) {
    const r = measureLoudness(samples, SR, 2);
    assert.equal(r.integratedLufs, -70);
    assert.equal(r.momentaryMaxLufs, -70);
    assert.equal(r.shortTermMaxLufs, -70);
    assert.equal(r.truePeakDb, -120);
    assert.equal(r.samplePeakDb, -120);
    assert.ok(Object.values(r).every(Number.isFinite));
    assert.ok(!JSON.stringify(r).includes('null'));
  }
  assert.throws(() => measureLoudness(new Float32Array([Number.NaN, 0]), SR, 2));
  assert.throws(() => measureLoudness(sine(0.5, 1000, 0.1), SR, 0));
});

test('true peak recovers inter-sample peaks a sample peak misses', () => {
  // 12 kHz at 48 kHz sample rate, phase 45 degrees: every sample sits at
  // 0.9/sqrt(2), so the sample peak is -3.93 dBFS while the real waveform
  // peak is 0.9 = -0.92 dBTP, exactly between samples. 4x oversampling
  // must recover it.
  const r = measureLoudness(sine(0.9, 12_000, 1, 1, Math.PI / 4), SR, 1);
  near(r.samplePeakDb, -3.93, 0.05, 'sample peak misses the crest');
  near(r.truePeakDb, -0.92, 0.1, 'true peak recovers the crest');
  assert.ok(r.truePeakDb > r.samplePeakDb + 2.5);
});

test('rmsWindows and detectSilence on generated tone/silence/tone', () => {
  // Mono: 1 s tone (amp 0.5), 1 s silence, 1 s tone.
  const mix = new Float32Array(SR * 3);
  mix.set(sine(0.5, 1000, 1, 1), 0);
  mix.set(sine(0.5, 1000, 1, 1), SR * 2);

  const windows = rmsWindows(mix, SR, 1, 500);
  assert.equal(windows.length, 6);
  near(windows[0]!.rmsDb, -9.03, 0.05, 'tone RMS (amp 0.5 sine)');
  near(windows[0]!.peakDb, -6.02, 0.05, 'tone peak');
  assert.equal(windows[2]!.rmsDb, -120);
  assert.equal(windows[2]!.peakDb, -120);
  assert.equal(windows[2]!.startSec, 1);

  const silence = detectSilence(mix, SR, 1, -40, 0.3);
  assert.equal(silence.length, 1);
  near(silence[0]!.startSec, 1, 0.01, 'silence start');
  near(silence[0]!.endSec, 2, 0.01, 'silence end');

  // A minimum duration longer than the gap filters it out.
  assert.deepEqual(detectSilence(mix, SR, 1, -40, 1.5), []);
  // A threshold above the tone level makes everything "silent".
  const all = detectSilence(mix, SR, 1, 0, 0.3);
  assert.equal(all.length, 1);
  near(all[0]!.startSec, 0, 0.01, 'all-silent start');
  near(all[0]!.endSec, 3, 0.01, 'all-silent end');
});

test('duckEnvelopeDb dips under voice, recovers in silence, flat when disabled', () => {
  const mix = new Float32Array(SR * 3);
  mix.set(sine(0.5, 1000, 1, 1), 0);
  mix.set(sine(0.5, 1000, 1, 1), SR * 2);
  const voice = rmsWindows(mix, SR, 1, 100);
  const duck = { enabled: true, amountDb: 8, thresholdDb: -30, attackMs: 50, releaseMs: 300 };
  const env = duckEnvelopeDb(voice, duck, 3);
  assert.equal(env.length, 31); // 0..3 s at 0.1 s hop, inclusive
  const at = (t: number) => env.find((p) => Math.abs(p.timeSec - t) < 1e-9)!.gainDb;
  near(at(0.5), -8, 0.01, 'fully ducked during speech');
  assert.ok(at(1.5) > -2, `recovering in silence, got ${at(1.5)}`);
  assert.ok(at(1.9) > -0.5, `recovered before next speech, got ${at(1.9)}`);
  assert.ok(at(2.0) < -6, `attacking again at speech onset, got ${at(2.0)}`);
  near(at(2.5), -8, 0.05, 'fully ducked again');

  // Disabled: same points, all zero gain (documented contract).
  const flat = duckEnvelopeDb(voice, defaultDucking(), 3);
  assert.equal(flat.length, env.length);
  assert.ok(flat.every((p) => p.gainDb === 0));

  // Voice below threshold never ducks.
  const quiet = duckEnvelopeDb(
    [{ startSec: 0, rmsDb: -50 }, { startSec: 1, rmsDb: -45 }], duck, 2,
  );
  assert.ok(quiet.every((p) => p.gainDb === 0));
});

test('parseLoudnormJson extracts the measurement block from ffmpeg stderr', () => {
  const stderr = [
    '[Parsed_loudnorm_0 @ 0x123] ',
    '{',
    '\t"input_i" : "-6.05",',
    '\t"input_tp" : "-6.02",',
    '\t"input_lra" : "0.00",',
    '\t"input_thresh" : "-16.05",',
    '\t"output_i" : "-23.95",',
    '\t"normalization_type" : "dynamic"',
    '}',
  ].join('\n');
  assert.deepEqual(parseLoudnormJson(stderr), {
    inputI: -6.05, inputTp: -6.02, inputLra: 0, inputThresh: -16.05,
  });
  assert.equal(parseLoudnormJson('no json here'), null);
  assert.equal(parseLoudnormJson('{"input_i":"-6.05"}'), null); // missing keys
  // ffmpeg reports -inf for silence: no measurable loudness -> null.
  assert.equal(
    parseLoudnormJson('{"input_i":"-inf","input_tp":"-inf","input_lra":"0.00","input_thresh":"-70.00"}'),
    null,
  );
});

test('real WAV: decode, loudness vs ffmpeg loudnorm within 0.5 LU, peaks, silence, caps',
  { timeout: 60_000 }, async (t) => {
    if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
    const dir = await tempDir(t);
    // NOTE: ffmpeg's `sine` source is amplitude 0.125; aevalsrc gives the
    // exact 0.5 amplitude the theory in the loudness test assumes.
    const tone = path.join(dir, 'tone.wav');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'aevalsrc=0.5*sin(2*PI*1000*t):s=48000:d=3:c=stereo',
      '-c:a', 'pcm_s16le', tone,
    ]);

    const decoded = await decodeAudioFile(tone);
    assert.equal(decoded.sampleRate, 48_000);
    assert.equal(decoded.channels, 2);
    near(decoded.durationSec, 3, 0.01, 'decoded duration');
    assert.equal(decoded.samples.length, 3 * 48_000 * 2);

    // Our BS.1770 measurement vs ffmpeg loudnorm's own measurement pass.
    const ours = await measureFileLoudness(tone);
    const loudnormRun = spawnSync('ffmpeg', [
      '-hide_banner', '-nostdin', '-i', tone,
      '-af', 'loudnorm=print_format=json', '-f', 'null', '-',
    ], { encoding: 'utf8' });
    assert.equal(loudnormRun.status, 0, loudnormRun.stderr);
    const reference = parseLoudnormJson(loudnormRun.stderr);
    assert.ok(reference, 'loudnorm JSON should parse');
    t.diagnostic(
      `integrated: ours ${ours.integratedLufs.toFixed(3)} LUFS vs loudnorm `
      + `${reference!.inputI} LUFS (diff ${Math.abs(ours.integratedLufs - reference!.inputI).toFixed(3)} LU); `
      + `true peak: ours ${ours.truePeakDb.toFixed(3)} dBTP vs loudnorm ${reference!.inputTp} dBTP`,
    );
    assert.ok(Math.abs(ours.integratedLufs - reference!.inputI) <= 0.5,
      `integrated diff ${ours.integratedLufs} vs ${reference!.inputI}`);
    assert.ok(Math.abs(ours.truePeakDb - reference!.inputTp) <= 0.5,
      `true peak diff ${ours.truePeakDb} vs ${reference!.inputTp}`);

    // Waveform peaks are real PCM extrema.
    const peaks = await waveformPeaks(tone, 30);
    assert.equal(peaks.length, 30);
    for (const p of peaks) {
      near(p.max, 0.5, 0.01, 'bucket max');
      near(p.min, -0.5, 0.01, 'bucket min');
    }
    await assert.rejects(() => waveformPeaks(tone, 100_001)); // bucket cap
    await assert.rejects(() => waveformPeaks(tone, 0));

    // Duration cap and start offset.
    near((await decodeAudioFile(tone, { maxDurationSec: 1 })).durationSec, 1, 0.01, 'capped decode');
    near(
      (await decodeAudioFile(tone, { startSec: 1, durationSec: 0.5 })).durationSec,
      0.5, 0.01, 'offset decode',
    );
    // Mono decode on request.
    assert.equal((await decodeAudioFile(tone, { channels: 1 })).channels, 1);

    // Missing file rejects with a clear error, not a hang.
    await assert.rejects(() => decodeAudioFile(path.join(dir, 'nope.wav')));

    // Silence detection on a real file: tone 0-1 s, silence 1-2 s, tone 2-3 s.
    const gap = path.join(dir, 'gap.wav');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i',
      'aevalsrc=if(between(t\\,1\\,2)\\,0\\,0.5*sin(2*PI*1000*t)):s=48000:d=3:c=stereo',
      '-c:a', 'pcm_s16le', gap,
    ]);
    const intervals = await detectFileSilence(gap, -40, 0.3);
    assert.equal(intervals.length, 1);
    near(intervals[0]!.startSec, 1, 0.05, 'file silence start');
    near(intervals[0]!.endSec, 2, 0.05, 'file silence end');
    // Times stay absolute when decoding from an offset.
    const offsetIntervals = await detectFileSilence(gap, -40, 0.3, { startSec: 0.5 });
    assert.equal(offsetIntervals.length, 1);
    near(offsetIntervals[0]!.startSec, 1, 0.05, 'offset file silence start');
  });

test('built ffmpeg chain (EQ + compressor + limiter) runs and respects the ceiling',
  { timeout: 60_000 }, async (t) => {
    if (!ffmpegAvailable()) { t.skip('ffmpeg unavailable'); return; }
    const dir = await tempDir(t);
    const hot = path.join(dir, 'hot.wav');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'aevalsrc=0.9*sin(2*PI*1000*t):s=48000:d=1:c=stereo',
      '-c:a', 'pcm_s16le', hot,
    ]);
    const chain = [
      ...ffmpegEqFilters([
        { type: 'lowshelf', freq: 100, gainDb: 6, q: 0.707 },
        { type: 'peaking', freq: 1000, gainDb: 6, q: 1 },
        { type: 'highshelf', freq: 8000, gainDb: -3, q: 0.707 },
      ]),
      ffmpegCompressorFilter({
        enabled: true, thresholdDb: -18, ratio: 4,
        attackMs: 5, releaseMs: 100, makeupDb: 6,
      })!,
      ffmpegLimiterFilter(-6),
    ].join(',');
    const limited = path.join(dir, 'limited.wav');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', hot, '-af', chain, '-c:a', 'pcm_f32le', limited,
    ]);
    const result = await measureFileLoudness(limited);
    t.diagnostic(`limited peak ${result.samplePeakDb.toFixed(3)} dBFS (ceiling -6)`);
    assert.ok(result.samplePeakDb <= -5.9,
      `limiter ceiling violated: peak ${result.samplePeakDb} dBFS`);
    assert.ok(result.samplePeakDb > -7.5,
      `limiter over-attenuated (auto-level?): peak ${result.samplePeakDb} dBFS`);
  });
