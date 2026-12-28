// Phase-4 integration: schema v4 migration, grade/mixer commands + undo,
// solo semantics, silence removal, new IPC validation, export audio graph.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { clone, makeProject } from '../src/core/model.js';
import { defaultColorGrade } from '../src/core/color.js';
import {
  defaultDucking, defaultMasterAudio, defaultTrackAudio,
} from '../src/core/audio.js';
import { validateProject } from '../src/core/validate.js';
import {
  EditorStore, addClip, removeRangesFromTrack, setClipGrade, setDucking,
  setMasterAudio, setTrackAudio, updateClipProps,
} from '../src/core/timeline.js';
import { collectAudioSegments, evaluateScene } from '../src/core/scene.js';
import {
  parseLoudnessMixRequest, parseRecording, parseSilenceRequest, parseWaveformRequest,
} from '../src/main/ipcValidation.js';
import { buildAudioGraph, buildMixRenderArgs, type ExportAudioInput } from '../src/main/mediaJobs.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

const UUID = '123e4567-e89b-42d3-a456-426614174000';
const UUID2 = '123e4567-e89b-42d3-a456-426614174001';

test('schema v3 migrates to v8: grade from adjustment, mixer defaults, input untouched', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  const s = updateClipProps(a.state, a.clipId, {
    adjustment: { brightness: 0.2, contrast: 1.3, saturation: 0.7 },
  });
  const v3 = clone(s.project) as unknown as Record<string, unknown>;
  v3.schemaVersion = 3;
  const seqs = v3.sequences as Record<string, unknown>[];
  for (const seq of seqs) {
    delete seq.masterAudio;
    delete seq.ducking;
    for (const track of seq.tracks as Record<string, unknown>[]) {
      delete track.audioMix;
      for (const clip of track.clips as Record<string, unknown>[]) delete clip.grade;
    }
  }
  const migrated = validateProject(v3);
  assert.equal(migrated.schemaVersion, 8);
  const seq = migrated.sequences[0]!;
  assert.deepEqual(seq.masterAudio, defaultMasterAudio());
  assert.deepEqual(seq.ducking, defaultDucking());
  assert.deepEqual(seq.tracks[0]!.audioMix, defaultTrackAudio());
  const clip = seq.tracks.flatMap((t) => t.clips)[0]!;
  assert.equal(clip.grade.brightness, 0.2);
  assert.equal(clip.grade.contrast, 1.3);
  assert.equal(clip.grade.saturation, 0.7);
  assert.equal(clip.grade.exposure, 0);
  // Input untouched.
  assert.equal(v3.schemaVersion, 3);
  assert.equal(seqs[0]!.masterAudio, undefined);
  // v4 round-trip and strict rejection of bad grade/audio data.
  assert.equal(validateProject(clone(migrated)).schemaVersion, 8);
  const bad = clone(migrated) as unknown as Record<string, unknown>;
  const badSeq = (bad.sequences as Record<string, unknown>[])[0]!;
  (badSeq.masterAudio as Record<string, unknown>).limiterCeilingDb = 5;
  assert.throws(() => validateProject(bad));
  const bad2 = clone(migrated) as unknown as Record<string, unknown>;
  const clip2 = ((bad2.sequences as Record<string, unknown>[])[0]!.tracks as Record<string, unknown>[])
    .flatMap((t) => t.clips as Record<string, unknown>[])[0]!;
  (clip2.grade as Record<string, unknown>).exposure = 99;
  assert.throws(() => validateProject(bad2));
  const bad3 = clone(migrated) as unknown as Record<string, unknown>;
  const clip3 = ((bad3.sequences as Record<string, unknown>[])[0]!.tracks as Record<string, unknown>[])
    .flatMap((t) => t.clips as Record<string, unknown>[])[0]!;
  (clip3.grade as Record<string, unknown>).lut = {
    name: 'x', dimension: 3, size: 65, data: [], intensity: 1,
  };
  assert.throws(() => validateProject(bad3));
});

test('grade/mixer/master/ducking commands are undoable and adjustment stays in sync', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  const store = new EditorStore(a.state);
  const grade = defaultColorGrade();
  grade.exposure = 1;
  grade.brightness = 0.1;
  grade.lutPreset = 'warm';
  grade.chroma.enabled = true;
  store.execute('درجة', (s) => setClipGrade(s, a.clipId, grade));
  let clip = clipOf(store.state, a.clipId);
  assert.equal(clip.grade.exposure, 1);
  assert.equal(clip.adjustment.brightness, 0.1);
  store.execute('خلاط', (s) => setTrackAudio(s, fx.videoTrackId, {
    ...defaultTrackAudio(), gainDb: -6, solo: true, role: 'music',
  }));
  store.execute('رئيسي', (s) => setMasterAudio(s, {
    ...defaultMasterAudio(), gainDb: -3, loudnessTargetLufs: -14,
  }));
  store.execute('خفض', (s) => setDucking(s, { ...defaultDucking(), enabled: true, amountDb: 10 }));
  const seq = store.state.project.sequences[0]!;
  assert.equal(seq.masterAudio.loudnessTargetLufs, -14);
  assert.equal(seq.ducking.amountDb, 10);
  assert.equal(seq.tracks.find((t) => t.id === fx.videoTrackId)!.audioMix.role, 'music');
  // Undo all four commands.
  for (let i = 0; i < 4; i++) assert.ok(store.undo());
  clip = clipOf(store.state, a.clipId);
  assert.equal(clip.grade.exposure, 0);
  assert.equal(store.state.project.sequences[0]!.ducking.enabled, false);
  // Invalid grade is rejected by command validation.
  const bad = defaultColorGrade();
  bad.contrast = 99;
  assert.throws(() => setClipGrade(store.state, a.clipId, bad));
});

test('solo: only solo tracks sound in scene and export segments', () => {
  const fx = makeFixture();
  fx.asset.probe.audioCodec = 'aac';
  fx.asset.probe.channels = 2;
  let s = addClip(fx.state, {
    trackId: fx.videoTrackId, kind: 'media', name: 'V', mediaId: fx.asset.id,
    startFrame: 0, sourceOut: 90,
  }).state;
  s = addClip(s, {
    trackId: fx.audioTrackId, kind: 'media', name: 'A', mediaId: fx.audioAsset.id,
    startFrame: 0, sourceOut: 90,
  }).state;
  const seqId = s.project.sequences[0]!.id;
  assert.equal(evaluateScene(s.project, seqId, 10).audioLayers.length, 2);
  s = setTrackAudio(s, fx.audioTrackId, { ...defaultTrackAudio(), solo: true, role: 'voice' });
  const scene = evaluateScene(s.project, seqId, 10);
  assert.equal(scene.audioLayers.length, 1);
  assert.equal(scene.audioLayers[0]!.trackId, fx.audioTrackId);
  assert.equal(scene.audioLayers[0]!.trackAudio.role, 'voice');
  const segments = collectAudioSegments(s.project, seqId, 0, 90);
  assert.equal(segments.length, 1);
  assert.equal(segments[0]!.trackId, fx.audioTrackId);
});

test('removeRangesFromTrack ripples one track and preserves source continuity', () => {
  const fx = makeFixture();
  const a = addClip(fx.state, {
    trackId: fx.audioTrackId, kind: 'media', name: 'A', mediaId: fx.audioAsset.id,
    startFrame: 0, sourceIn: 0, sourceOut: 300,
  });
  const b = addClip(a.state, {
    trackId: fx.audioTrackId, kind: 'media', name: 'B', mediaId: fx.audioAsset.id,
    startFrame: 300, sourceIn: 0, sourceOut: 60,
  });
  const store = new EditorStore(b.state);
  store.execute('إزالة صمت', (s) => removeRangesFromTrack(s, fx.audioTrackId, [
    { startFrame: 60, endFrame: 120 },
    { startFrame: 180, endFrame: 210 },
  ]));
  const track = store.state.project.sequences[0]!.tracks.find((t) => t.id === fx.audioTrackId)!;
  const clips = [...track.clips].sort((x, y) => x.startFrame - y.startFrame);
  // A split into [0,60) [60,180->src120..180) [150,210->src210..300), B shifted by -90.
  assert.deepEqual(clips.map((c) => [c.startFrame, c.sourceIn, c.sourceOut]), [
    [0, 0, 60],
    [60, 120, 180],
    [120, 210, 300],
    [210, 0, 60],
  ]);
  assert.ok(store.undo());
  const restored = store.state.project.sequences[0]!.tracks
    .find((t) => t.id === fx.audioTrackId)!.clips;
  assert.equal(restored.length, 2);
});

test('phase-4 IPC validation: waveform/silence/loudness/recording bounds', () => {
  assert.deepEqual(parseWaveformRequest({ assetId: UUID, buckets: 512 }),
    { assetId: UUID, buckets: 512 });
  assert.throws(() => parseWaveformRequest({ assetId: UUID, buckets: 8 }));
  assert.throws(() => parseWaveformRequest({ assetId: '/etc/passwd', buckets: 512 }));
  assert.throws(() => parseWaveformRequest({ assetId: UUID, buckets: 512, path: '/x' }));
  assert.equal(parseSilenceRequest({ assetId: UUID, thresholdDb: -40, minDurationSec: 0.5 }).thresholdDb, -40);
  assert.throws(() => parseSilenceRequest({ assetId: UUID, thresholdDb: 0, minDurationSec: 0.5 }));
  assert.throws(() => parseSilenceRequest({ assetId: UUID, thresholdDb: -40, minDurationSec: 100 }));
  const loud = parseLoudnessMixRequest({
    durationSec: 10,
    audio: [{
      assetId: UUID, startSec: 0, durationSec: 5, sourceInSec: 0, speed: 1,
      gainDb: 0, pan: 0, trackId: UUID2, trackAudio: defaultTrackAudio(),
    }],
    masterAudio: defaultMasterAudio(),
    ducking: defaultDucking(),
  });
  assert.equal(loud.audio.length, 1);
  assert.throws(() => parseLoudnessMixRequest({
    durationSec: 10, audio: [], masterAudio: { gainDb: 99 }, ducking: defaultDucking(),
  }));
  assert.throws(() => parseLoudnessMixRequest({
    durationSec: -1, audio: [], masterAudio: defaultMasterAudio(), ducking: defaultDucking(),
  }));
  const wav = new Uint8Array(44);
  wav.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  wav.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  assert.equal(parseRecording({ wav, name: '../../تعليق' }).name.includes('/'), false);
  assert.throws(() => parseRecording({ wav: new Uint8Array(44), name: 'x' }));
  assert.throws(() => parseRecording({ wav: 'data:audio/wav;base64,AAAA', name: 'x' }));
});

test('export audio graph: track buses, EQ/comp, sidechain ducking, loudnorm, limiter', () => {
  const voice: ExportAudioInput = {
    assetId: UUID, path: '/tmp/voice.wav', startSec: 0, durationSec: 4,
    sourceInSec: 0, speed: 1, gainDb: 0, pan: 0, trackId: UUID,
    trackAudio: {
      ...defaultTrackAudio(), role: 'voice',
      eq: defaultTrackAudio().eq.map((b, i) => (i === 1 ? { ...b, gainDb: 4 } : b)),
      compressor: { ...defaultTrackAudio().compressor, enabled: true },
    },
  };
  const music: ExportAudioInput = {
    ...voice, assetId: UUID2, path: '/tmp/music.wav', trackId: UUID2,
    trackAudio: { ...defaultTrackAudio(), role: 'music', gainDb: -6 },
  };
  const master = { ...defaultMasterAudio(), loudnessTargetLufs: -14, limiterCeilingDb: -1.5 };
  const ducking = { ...defaultDucking(), enabled: true, amountDb: 9, thresholdDb: -28 };
  const graph = buildAudioGraph([voice, music], master, ducking, 4, 1);
  assert.ok(graph.includes('equalizer='), graph);
  assert.ok(graph.includes('acompressor='), graph);
  assert.ok(graph.includes('sidechaincompress='), graph);
  assert.ok(graph.includes('loudnorm=I=-14:TP=-1.5'), graph);
  assert.ok(graph.includes('alimiter='), graph);
  assert.ok(graph.includes('[aout]'), graph);
  const mixArgs = buildMixRenderArgs([voice], defaultMasterAudio(), defaultDucking(), 4, '/tmp/mix.wav');
  assert.ok(mixArgs.includes('-filter_complex'));
  assert.equal(mixArgs[mixArgs.length - 1], '/tmp/mix.wav');
  // No ducking buses when disabled.
  const plain = buildAudioGraph([voice, music], defaultMasterAudio(), defaultDucking(), 4, 1);
  assert.ok(!plain.includes('sidechaincompress'));
  assert.ok(!plain.includes('loudnorm'));
});

test('project factory is schema v8 with mixer defaults', () => {
  const project = makeProject('مرحلة4');
  assert.equal(project.schemaVersion, 8);
  assert.equal(validateProject(clone(project)).schemaVersion, 8);
});

test('every static button in index.html has a handler wired in main.ts', () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8');
  const main = readFileSync(join(process.cwd(), 'src/renderer/main.ts'), 'utf8');
  const ids = [...html.matchAll(/id="(btn-[^"]+)"/g)].map((m) => m[1]!);
  assert.ok(ids.length >= 40, `buttons=${ids.length}`);
  for (const id of ids) {
    assert.ok(main.includes(`'${id}'`), `no handler reference for #${id}`);
  }
  // Phase-4 panels exist in the static shell.
  for (const id of ['color-panel', 'color-panel-body', 'audio-panel', 'audio-panel-body']) {
    assert.ok(html.includes(`id="${id}"`), id);
  }
});
