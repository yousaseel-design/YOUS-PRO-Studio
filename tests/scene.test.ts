import assert from 'node:assert/strict';
import { defaultColorGrade } from '../src/core/color.js';
import { test } from 'node:test';
import {
  clone, defaultAudio, defaultColorAdjust, defaultTransform, makeProject, makeSequence, newId,
  type Clip, type Project, type Sequence, type TrackKind,
} from '../src/core/model.js';
import { validateProject, ValidationError } from '../src/core/validate.js';
import { addClip, setTrackFlags, updateClipProps } from '../src/core/timeline.js';
import {
  applyColorAdjustPixel, blendPixel, collectAudioSegments, collectRangeWarnings, evaluateScene,
} from '../src/core/scene.js';
import { addMediaClip, makeAsset, makeFixture } from './helpers.js';

const approx = (actual: number, expected: number, msg?: string): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${msg ?? ''} expected ${expected}, got ${actual}`);
};
const approxRgb = (actual: readonly number[], expected: readonly number[]): void => {
  assert.equal(actual.length, 3);
  expected.forEach((e, i) => approx(actual[i]!, e, `channel ${i}`));
};

function trackOf(seq: Sequence, kind: TrackKind, index = 0) {
  return seq.tracks.filter((t) => t.kind === kind)[index]!;
}

function directClip(over: Partial<Clip> & { trackId: string }): Clip {
  return {
    id: newId(), kind: 'media', name: 'مقطع', startFrame: 0, sourceIn: 0, sourceOut: 90,
    speed: 1, transform: defaultTransform(), opacity: 1, blendMode: 'normal', muted: false,
    adjustment: defaultColorAdjust(), audio: defaultAudio(), grade: defaultColorGrade(), ...over,
  };
}

test('scene: layer order bottom-to-top, adjustment and caption in place', () => {
  const fx = makeFixture();
  fx.asset.probe.audioCodec = 'aac';
  fx.asset.probe.channels = 2;
  let s = addClip(fx.state, {
    trackId: fx.videoTrackId, kind: 'media', name: 'V1-clip', mediaId: fx.asset.id,
    startFrame: 0, sourceOut: 90,
  }).state;
  s = addClip(s, {
    trackId: fx.videoTrack2Id, kind: 'media', name: 'V2-clip', mediaId: fx.asset.id,
    startFrame: 0, sourceOut: 90,
  }).state;
  const adj = addClip(s, {
    trackId: fx.adjustmentTrackId, kind: 'adjustment', name: 'لون', startFrame: 0, sourceOut: 90,
  });
  s = updateClipProps(adj.state, adj.clipId, { adjustment: { brightness: 0.3, saturation: 0.5 } });
  s = addClip(s, {
    trackId: fx.captionTrackId, kind: 'caption', name: 'كابشن', startFrame: 0, sourceOut: 90, text: 'مرحباً',
  }).state;

  const scene = evaluateScene(s.project, s.project.activeSequenceId, 10);
  assert.equal(scene.width, 1920);
  assert.deepEqual(scene.fps, { num: 30, den: 1 });
  assert.deepEqual(scene.layers.map((l) => l.kind), ['media', 'media', 'adjustment', 'caption']);
  assert.deepEqual(scene.layers.map((l) => l.name), ['V1-clip', 'V2-clip', 'لون', 'كابشن']);
  const adjLayer = scene.layers[2]!;
  assert.equal(adjLayer.kind, 'adjustment');
  if (adjLayer.kind === 'adjustment') {
    assert.deepEqual(adjLayer.adjustment, { brightness: 0.3, contrast: 1, saturation: 0.5 });
  }
  const capLayer = scene.layers[3]!;
  if (capLayer.kind === 'caption') assert.equal(capLayer.text, 'مرحباً');
  const mediaLayer = scene.layers[0]!;
  if (mediaLayer.kind === 'media') {
    assert.equal(mediaLayer.assetId, fx.asset.id);
    assert.equal(mediaLayer.hasAudio, true);
    assert.equal(mediaLayer.assetState, 'online');
  }
  // Audio comes from both video-track media clips.
  assert.equal(scene.audioLayers.length, 2);
  assert.deepEqual(scene.warnings, []);
});

test('scene: hidden skips visual only, muted track/clip skips audio only', () => {
  const fx = makeFixture();
  fx.asset.probe.audioCodec = 'aac';
  let s = addMediaClip(fx, fx.state, 0, 0, 90).state; // V1
  const v2 = addClip(s, {
    trackId: fx.videoTrack2Id, kind: 'media', name: 'V2', mediaId: fx.asset.id,
    startFrame: 0, sourceOut: 90,
  });
  s = v2.state;
  const seqId = s.project.activeSequenceId;

  const hidden = setTrackFlags(s, fx.videoTrack2Id, { hidden: true });
  let scene = evaluateScene(hidden.project, seqId, 10);
  assert.equal(scene.layers.length, 1); // V2 visual gone
  assert.equal(scene.audioLayers.length, 2); // but its audio remains

  const trackMuted = setTrackFlags(s, fx.videoTrackId, { muted: true });
  scene = evaluateScene(trackMuted.project, seqId, 10);
  assert.equal(scene.layers.length, 2);
  assert.equal(scene.audioLayers.length, 1);
  assert.equal(scene.audioLayers[0]!.clipId, v2.clipId);

  const clipMuted = updateClipProps(s, v2.clipId, { muted: true });
  scene = evaluateScene(clipMuted.project, seqId, 10);
  assert.equal(scene.layers.length, 2); // visual remains
  assert.equal(scene.audioLayers.length, 1);
});

test('scene: blend/opacity/transform/speed/source and frame boundaries', () => {
  const fx = makeFixture();
  fx.asset.probe.channels = 2;
  const a = addMediaClip(fx, fx.state, 10, 100, 160, fx.videoTrackId, 2); // 30 timeline frames: 10..40
  const s = updateClipProps(a.state, a.clipId, {
    opacity: 0.5, blendMode: 'screen', transform: { x: 12, y: -4, scale: 1.5, rotation: 30, anchorX: 0, anchorY: 0 },
    audio: { gainDb: -6, pan: 0.25 },
  });
  const seqId = s.project.activeSequenceId;
  assert.equal(evaluateScene(s.project, seqId, 9).layers.length, 0); // before start
  assert.equal(evaluateScene(s.project, seqId, 10).layers.length, 1); // start inclusive
  assert.equal(evaluateScene(s.project, seqId, 39).layers.length, 1);
  assert.equal(evaluateScene(s.project, seqId, 40).layers.length, 0); // end exclusive

  const scene = evaluateScene(s.project, seqId, 15);
  const layer = scene.layers[0]!;
  assert.equal(layer.blendMode, 'screen');
  assert.equal(layer.opacity, 0.5);
  assert.deepEqual(layer.transform, { x: 12, y: -4, scale: 1.5, rotation: 30, anchorX: 0, anchorY: 0 });
  assert.equal(layer.speed, 2);
  assert.equal(layer.startFrame, 10);
  assert.equal(layer.endFrame, 40);
  assert.equal(layer.sourceFrame, 110); // 100 + (15-10)*2
  approx(layer.sourceTimeSec, 110 / 30);
  assert.equal(scene.audioLayers.length, 1);
  approx(scene.audioLayers[0]!.sourceInSec, 100 / 30);
  approx(scene.audioLayers[0]!.sourceOutSec, 160 / 30);
  assert.equal(scene.audioLayers[0]!.speed, 2);
  assert.equal(scene.audioLayers[0]!.gainDb, -6);
  assert.equal(scene.audioLayers[0]!.pan, 0.25);
});

test('scene: offline/unsupported assets remain layers with Arabic warnings', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  for (const state of ['offline', 'unsupported'] as const) {
    const project = clone(a.state.project);
    project.mediaPool.find((x) => x.id === fx.asset.id)!.state = state;
    const scene = evaluateScene(project, project.activeSequenceId, 5);
    assert.equal(scene.layers.length, 1);
    assert.equal(scene.warnings.length, 1);
    assert.match(scene.warnings[0]!, new RegExp(state));
    assert.match(scene.warnings[0]!, /clip\.mp4/);
  }
});

function nestedProject(): { project: Project; innerClipId: string } {
  const project = makeProject('متداخل');
  const asset = makeAsset({ probe: { durationSec: 60, width: 640, height: 360, audioCodec: 'aac', channels: 2 } });
  project.mediaPool.push(asset);
  const outer = project.sequences[0]!;
  const inner = makeSequence('داخلي');
  inner.fps = { num: 60, den: 1 };
  project.sequences.push(inner);
  const innerTrack = trackOf(inner, 'video', 1); // V1
  const innerClip = directClip({
    trackId: innerTrack.id, name: 'inner-media', mediaId: asset.id,
    startFrame: 100, sourceIn: 200, sourceOut: 260, speed: 0.25,
    transform: { x: 5, y: 0, scale: 3, rotation: 15 }, opacity: 0.4,
    audio: { gainDb: -6, pan: 0.9 },
  });
  innerTrack.clips.push(innerClip);
  const outerTrack = trackOf(outer, 'video', 1);
  outerTrack.clips.push(directClip({
    trackId: outerTrack.id, kind: 'sequence', name: 'nested', sequenceId: inner.id,
    startFrame: 30, sourceIn: 60, sourceOut: 180, speed: 2,
    transform: { x: 10, y: 0, scale: 2, rotation: 90 }, opacity: 0.5,
    blendMode: 'multiply', audio: { gainDb: -3, pan: 0.2 },
  }));
  return { project, innerClipId: innerClip.id };
}

test('scene: nested sequence flattening composes time/transform/opacity/blend/audio/speed', () => {
  const { project } = nestedProject();
  // Outer frame 40 -> source 60+(40-30)*2=80 -> inner frame 80*60/30=160.
  const scene = evaluateScene(project, project.activeSequenceId, 40);
  assert.equal(scene.layers.length, 1);
  const layer = scene.layers[0]!;
  assert.equal(layer.name, 'inner-media');
  assert.equal(layer.sourceFrame, 215); // 200 + (160-100)*0.25
  approx(layer.sourceTimeSec, 215 / 60);
  assert.equal(layer.speed, 0.5); // outer 2 * inner 0.25
  approx(layer.startFrame, 25); // inner 100 -> outer 30+(50-60)/2
  approx(layer.endFrame, 85); // inner end 340 -> outer 30+(170-60)/2
  approx(layer.opacity, 0.2); // 0.5 * 0.4
  assert.equal(layer.blendMode, 'multiply'); // inner normal inherits outer
  approx(layer.transform.x, 10); // offset rotated 90deg by outer
  approx(layer.transform.y, 10);
  approx(layer.transform.scale, 6);
  approx(layer.transform.rotation, 105);
  assert.equal(scene.audioLayers.length, 1);
  assert.equal(scene.audioLayers[0]!.gainDb, -9); // -3 + -6
  assert.equal(scene.audioLayers[0]!.pan, 1); // 0.2+0.9 clamped
  assert.equal(scene.audioLayers[0]!.speed, 0.5);
  approx(scene.audioLayers[0]!.sourceInSec, 200 / 60);
  approx(scene.audioLayers[0]!.sourceOutSec, 260 / 60);

  // A non-normal inner blend wins over the outer blend.
  const overridden = clone(project);
  const innerSeq = overridden.sequences[1]!;
  trackOf(innerSeq, 'video', 1).clips[0]!.blendMode = 'screen';
  assert.equal(evaluateScene(overridden, overridden.activeSequenceId, 40).layers[0]!.blendMode, 'screen');
});

test('scene: nested cycle and depth overflow warn instead of hanging', () => {
  // Cycle A -> B -> A, with a media clip in B that must still appear.
  const project = makeProject('دورة');
  const asset = makeAsset();
  project.mediaPool.push(asset);
  const seqB = makeSequence('B');
  project.sequences.push(seqB);
  const aTrack = trackOf(project.sequences[0]!, 'video', 1);
  aTrack.clips.push(directClip({
    trackId: aTrack.id, kind: 'sequence', name: 'to-b', sequenceId: seqB.id, sourceOut: 90,
  }));
  const bTrack = trackOf(seqB, 'video', 1);
  bTrack.clips.push(directClip({ trackId: bTrack.id, name: 'b-media', mediaId: asset.id }));
  const bTrack2 = trackOf(seqB, 'video', 0);
  bTrack2.clips.push(directClip({
    trackId: bTrack2.id, kind: 'sequence', name: 'to-a', sequenceId: project.sequences[0]!.id, sourceOut: 90,
  }));
  const cyc = evaluateScene(project, project.activeSequenceId, 5);
  assert.deepEqual(cyc.layers.map((l) => l.name), ['b-media']);
  assert.ok(cyc.warnings.some((w) => w.includes('دورة')), cyc.warnings.join(';'));

  // Depth: chain of 11 nested sequences, media only in the last.
  const deep = makeProject('عميق');
  deep.mediaPool.push(asset);
  let parent = deep.sequences[0]!;
  for (let i = 0; i < 11; i++) {
    const child = makeSequence(`مستوى ${i + 1}`);
    deep.sequences.push(child);
    const t = trackOf(parent, 'video', 1);
    t.clips.push(directClip({
      trackId: t.id, kind: 'sequence', name: `nest-${i}`, sequenceId: child.id, sourceOut: 90,
    }));
    parent = child;
  }
  const lastTrack = trackOf(parent, 'video', 1);
  lastTrack.clips.push(directClip({ trackId: lastTrack.id, name: 'deep-media', mediaId: asset.id }));
  const deepScene = evaluateScene(deep, deep.activeSequenceId, 5);
  assert.equal(deepScene.layers.length, 0);
  assert.ok(deepScene.warnings.some((w) => w.includes('عمق التداخل')), deepScene.warnings.join(';'));
});

test('validate: schema v1 migrates with defaults, input untouched, other versions rejected', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  const v1 = clone(a.state.project) as unknown as Record<string, unknown>;
  v1.schemaVersion = 1;
  const seqs = v1.sequences as { tracks: { clips: Record<string, unknown>[] }[] }[];
  for (const seq of seqs) for (const t of seq.tracks) for (const c of t.clips) {
    delete c.blendMode; delete c.muted; delete c.adjustment;
  }
  const migrated = validateProject(v1);
  assert.equal(migrated.schemaVersion, 8);
  const clip = migrated.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!;
  assert.equal(clip.blendMode, 'normal');
  assert.equal(clip.muted, false);
  assert.deepEqual(clip.adjustment, { brightness: 0, contrast: 1, saturation: 1 });
  // Input was not mutated by migration.
  assert.equal(v1.schemaVersion, 1);
  assert.equal(seqs[0]!.tracks.flatMap((t) => t.clips)[0]!.blendMode, undefined);

  for (const version of [0, 9, 99]) {
    const bad = clone(a.state.project) as unknown as Record<string, unknown>;
    bad.schemaVersion = version;
    assert.throws(() => validateProject(bad), ValidationError, `version ${version}`);
  }
  // Strict schema-2 fields.
  const mutations: [string, (c: Record<string, unknown>) => void][] = [
    ['missing blendMode', (c) => { delete c.blendMode; }],
    ['bad blendMode', (c) => { c.blendMode = 'vivid'; }],
    ['muted not boolean', (c) => { c.muted = 'yes'; }],
    ['brightness out of range', (c) => { (c.adjustment as Record<string, unknown>).brightness = 1.5; }],
    ['contrast out of range', (c) => { (c.adjustment as Record<string, unknown>).contrast = -0.1; }],
    ['saturation out of range', (c) => { (c.adjustment as Record<string, unknown>).saturation = 2.1; }],
    ['adjustment unknown key', (c) => { (c.adjustment as Record<string, unknown>).hue = 10; }],
  ];
  for (const [name, mutate] of mutations) {
    const p = clone(a.state.project) as unknown as {
      sequences: { tracks: { clips: Record<string, unknown>[] }[] }[];
    };
    mutate(p.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!);
    assert.throws(() => validateProject(p), ValidationError, name);
  }
});

test('collectAudioSegments: clipping, speed-aware source, muted excluded, nested timing', () => {
  const fx = makeFixture();
  // Audio clip 30..90 (source 90..210 at speed 2), plus a muted second clip.
  let s = addClip(fx.state, {
    trackId: fx.audioTrackId, kind: 'media', name: 'voice', mediaId: fx.audioAsset.id,
    startFrame: 30, sourceIn: 90, sourceOut: 210, speed: 2,
  }).state;
  const muted = addClip(s, {
    trackId: fx.audioTrackId, kind: 'media', name: 'muted', mediaId: fx.audioAsset.id,
    startFrame: 90, sourceIn: 0, sourceOut: 30, muted: true,
  });
  s = muted.state;
  const seqId = s.project.activeSequenceId;

  let segments = collectAudioSegments(s.project, seqId, 45, 75);
  assert.equal(segments.length, 1);
  approx(segments[0]!.startSec, 0);
  approx(segments[0]!.durationSec, 1);
  approx(segments[0]!.sourceInSec, 4); // (90 + (45-30)*2) / 30
  assert.equal(segments[0]!.speed, 2);

  segments = collectAudioSegments(s.project, seqId, 0, 60);
  assert.equal(segments.length, 1);
  approx(segments[0]!.startSec, 1);
  approx(segments[0]!.durationSec, 1);
  approx(segments[0]!.sourceInSec, 3);
  // Muted clip range and empty range produce nothing.
  assert.equal(collectAudioSegments(s.project, seqId, 90, 120).length, 0);
  assert.equal(collectAudioSegments(s.project, seqId, 60, 60).length, 0);

  // Nested: inner audio clip at inner 60..150, outer sequence clip at 30.
  const project = makeProject('صوت متداخل');
  const asset = makeAsset({ name: 'a.wav', kind: 'audio', probe: { durationSec: 60, channels: 2 } });
  project.mediaPool.push(asset);
  const inner = makeSequence('داخلي');
  project.sequences.push(inner);
  const innerAudio = trackOf(inner, 'audio', 0);
  innerAudio.clips.push(directClip({
    trackId: innerAudio.id, name: 'inner-audio', mediaId: asset.id,
    startFrame: 60, sourceIn: 30, sourceOut: 120, audio: { gainDb: -2, pan: 0.1 },
  }));
  const outerTrack = trackOf(project.sequences[0]!, 'video', 1);
  outerTrack.clips.push(directClip({
    trackId: outerTrack.id, kind: 'sequence', name: 'nested', sequenceId: inner.id,
    startFrame: 30, sourceIn: 0, sourceOut: 300, audio: { gainDb: -4, pan: 0.2 },
  }));
  const nestedSegments = collectAudioSegments(project, project.activeSequenceId, 75, 105);
  assert.equal(nestedSegments.length, 1);
  approx(nestedSegments[0]!.startSec, 0.5); // inner 60 maps to outer 90
  approx(nestedSegments[0]!.durationSec, 0.5);
  approx(nestedSegments[0]!.sourceInSec, 1);
  assert.equal(nestedSegments[0]!.gainDb, -6);
  approx(nestedSegments[0]!.pan, 0.3);
});

test('collectRangeWarnings: unique, range-scoped, offline/unsupported only', () => {
  const project = makeProject('تحذيرات');
  const offline = makeAsset({ name: 'off.mp4', state: 'offline' });
  const unsupported = makeAsset({ name: 'bad.xyz', state: 'unsupported' });
  const online = makeAsset({ name: 'ok.mp4', state: 'online' });
  project.mediaPool.push(offline, unsupported, online);
  const seq = project.sequences[0]!;
  const v1 = trackOf(seq, 'video', 1);
  v1.clips.push(
    directClip({ trackId: v1.id, name: 'off-1', mediaId: offline.id, startFrame: 0, sourceOut: 30 }),
    directClip({ trackId: v1.id, name: 'off-2', mediaId: offline.id, startFrame: 30, sourceOut: 30 }),
    directClip({ trackId: v1.id, name: 'ok', mediaId: online.id, startFrame: 60, sourceOut: 30 }),
  );
  const v2 = trackOf(seq, 'video', 0);
  v2.clips.push(directClip({
    trackId: v2.id, name: 'bad', mediaId: unsupported.id, startFrame: 300, sourceOut: 30,
  }));

  // Both offline clips in range -> one unique warning; unsupported outside.
  let warnings = collectRangeWarnings(project, project.activeSequenceId, 0, 90);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!, /off\.mp4/);
  warnings = collectRangeWarnings(project, project.activeSequenceId, 0, 400);
  assert.equal(warnings.length, 2);
  assert.equal(collectRangeWarnings(project, project.activeSequenceId, 60, 90).length, 0);
});

test('pixel math: color adjustment and blend modes', () => {
  const neutral = { brightness: 0, contrast: 1, saturation: 1 };
  approxRgb(applyColorAdjustPixel([10, 100, 200], neutral, 1), [10, 100, 200]);
  approxRgb(
    applyColorAdjustPixel([100, 100, 100], { brightness: 0.1, contrast: 1, saturation: 1 }, 1),
    [125.5, 125.5, 125.5],
  );
  approxRgb(
    applyColorAdjustPixel([100, 200, 127.5], { brightness: 0, contrast: 2, saturation: 1 }, 1),
    [72.5, 255, 127.5], // 200 -> 272.5 clamped
  );
  const luma = 0.2126 * 255; // pure red desaturated
  approxRgb(
    applyColorAdjustPixel([255, 0, 0], { brightness: 0, contrast: 1, saturation: 0 }, 1),
    [luma, luma, luma],
  );
  // Opacity mixes adjusted with original.
  approxRgb(
    applyColorAdjustPixel([100, 100, 100], { brightness: 0.2, contrast: 1, saturation: 1 }, 0.5),
    [125.5, 125.5, 125.5],
  );
  approxRgb(applyColorAdjustPixel([100, 100, 100], { brightness: 1, contrast: 1, saturation: 1 }, 0),
    [100, 100, 100]);

  approxRgb(blendPixel([128, 128, 128], [128, 128, 128], 'multiply', 1), [64.25098039215686, 64.25098039215686, 64.25098039215686]);
  approxRgb(blendPixel([128, 128, 128], [128, 128, 128], 'screen', 1), [191.74901960784316, 191.74901960784316, 191.74901960784316]);
  approxRgb(blendPixel([64, 192, 0], [192, 64, 255], 'overlay', 1),
    [2 * 64 * 192 / 255, 255 - 2 * 63 * 191 / 255, 0]);
  approxRgb(blendPixel([100, 100, 100], [200, 0, 50], 'normal', 0.5), [150, 50, 75]);
  approxRgb(blendPixel([100, 100, 100], [200, 0, 50], 'multiply', 0), [100, 100, 100]);
});
