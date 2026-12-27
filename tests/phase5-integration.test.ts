// Phase-5 integration: schema v6 migration, keyframes/camera in scene,
// split-preserves-motion, tracking link, stabilization, caption burn-in,
// audio keyframe segments, and IPC validation for the new channels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  clone, defaultCaptionStyle, defaultTextStyle, newId,
} from '../src/core/model.js';
import { validateProject, ValidationError } from '../src/core/validate.js';
import {
  EditorStore, addElementClip, addTrackingAnalysis, setCamera,
  setCaptionCues, setClipKeyframes, setClipStabilization, setClipTrackingLink,
  splitClip, addStabilizationAnalysis,
} from '../src/core/timeline.js';
import { collectAudioSegments, evaluateScene } from '../src/core/scene.js';
import { evaluateClipAnimated } from '../src/core/animated.js';
import {
  parseCaptionExportRequest, parseExportRequest, parseMotionRequest,
} from '../src/main/ipcValidation.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

test('schema v4 migrates to v8 with camera/captions/analyses defaults', () => {
  const fx = makeFixture();
  const { state } = addMediaClip(fx, fx.state, 0, 0, 90);
  const v4 = clone(state.project) as unknown as Record<string, unknown>;
  v4.schemaVersion = 4;
  const seq = (v4.sequences as Record<string, unknown>[])[0]!;
  delete seq.camera; delete seq.trackingAnalyses;
  delete seq.stabilizationAnalyses; delete seq.captions;
  const migrated = validateProject(v4);
  assert.equal(migrated.schemaVersion, 8);
  const mseq = migrated.sequences[0]!;
  assert.deepEqual(mseq.camera, { x: 0, y: 0, scale: 1, rotation: 0, keyframes: {} });
  assert.deepEqual(mseq.captions.cues, []);
  assert.equal(mseq.captions.style.burnIn, true);
  assert.deepEqual(mseq.trackingAnalyses, []);
  // Input untouched.
  assert.equal(v4.schemaVersion, 4);
  assert.equal(seq.camera, undefined);
});

test('hostile v6 data rejected: bad keyframes, cues, dangling analysis refs', () => {
  const fx = makeFixture();
  const { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  const base = () => clone(state.project) as unknown as Record<string, unknown>;
  const seqOf = (p: Record<string, unknown>) =>
    (p.sequences as Record<string, unknown>[])[0]!;
  const clipRaw = (p: Record<string, unknown>) => {
    for (const t of seqOf(p).tracks as { clips: Record<string, unknown>[] }[]) {
      const found = t.clips.find((c) => c.id === clipId);
      if (found) return found;
    }
    throw new Error('clip missing');
  };
  const badKf = base();
  clipRaw(badKf).keyframes = {
    position: [{ frame: -1, value: [0, 0], easing: 'linear' }],
  };
  assert.throws(() => validateProject(badKf), ValidationError);
  const nanKf = base();
  clipRaw(nanKf).keyframes = {
    opacity: [{ frame: 0, value: Number.NaN, easing: 'linear' }],
  };
  assert.throws(() => validateProject(nanKf), ValidationError);
  const wrongShape = base();
  clipRaw(wrongShape).keyframes = {
    opacity: [{ frame: 0, value: [1, 2], easing: 'linear' }],
  };
  assert.throws(() => validateProject(wrongShape), ValidationError);
  const badCue = base();
  (seqOf(badCue).captions as Record<string, unknown>).cues = [
    { id: 'x', startMs: 2000, endMs: 1000, text: 'معكوس' },
  ];
  assert.throws(() => validateProject(badCue), ValidationError);
  const dangling = base();
  clipRaw(dangling).trackingLink = {
    trackId: newId(), offsetX: 0, offsetY: 0,
    useScale: false, useRotation: false, baseScale: 1, baseRotation: 0,
  };
  assert.throws(() => validateProject(dangling), ValidationError);
  const hugePoints = base();
  seqOf(hugePoints).trackingAnalyses = [{
    id: newId(), name: 'x', sourceClipId: clipId,
    box: { x: 0, y: 0, w: 10, h: 10 },
    points: Array.from({ length: 200001 }, (_, i) => ({
      frame: i, x: 0, y: 0, scale: 1, rotation: 0, confidence: 1, lost: false,
    })),
    createdAt: new Date().toISOString(),
  }];
  assert.throws(() => validateProject(hugePoints), ValidationError);
});

test('keyframes + camera evaluate in scene (position/scale/opacity/rotation)', () => {
  const fx = makeFixture();
  let { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 100);
  state = setClipKeyframes(state, clipId, {
    position: [
      { frame: 0, value: [-100, 0], easing: 'linear' },
      { frame: 100, value: [100, 50], easing: 'linear' },
    ],
    scale: [
      { frame: 0, value: 1, easing: 'linear' },
      { frame: 100, value: 2, easing: 'linear' },
    ],
    opacity: [
      { frame: 0, value: 0, easing: 'linear' },
      { frame: 100, value: 1, easing: 'linear' },
    ],
    rotation: [
      { frame: 0, value: 350, easing: 'linear' },
      { frame: 100, value: 10, easing: 'linear' },
    ],
    anchorX: [{ frame: 0, value: 40, easing: 'hold' }],
  });
  state = setCamera(state, {
    x: 0, y: 0, scale: 1, rotation: 0,
    keyframes: {
      scale: [
        { frame: 0, value: 1, easing: 'linear' },
        { frame: 100, value: 1.5, easing: 'linear' },
      ],
    },
  });
  const scene = evaluateScene(state.project, state.project.activeSequenceId, 50);
  const layer = scene.layers.find((l) => l.clipId === clipId)!;
  assert.ok(Math.abs(layer.transform.x - 0) < 1e-9, `x=${layer.transform.x}`);
  assert.ok(Math.abs(layer.transform.y - 31.25) < 1e-9); // 25 * camera 1.25
  // Clip scale 1.5 * camera scale 1.25.
  assert.ok(Math.abs(layer.transform.scale - 1.875) < 1e-9,
    `scale=${layer.transform.scale}`);
  assert.ok(Math.abs(layer.opacity - 0.5) < 1e-9);
  // Shortest-path rotation 350 -> 10 passes through 0 at midpoint.
  assert.ok(Math.abs(layer.transform.rotation) < 1e-6,
    `rotation=${layer.transform.rotation}`);
  assert.equal(layer.transform.anchorX, 50); // 40 * camera scale 1.25
});

test('split preserves keyframed motion numerically', () => {
  const fx = makeFixture();
  let { state, clipId } = addMediaClip(fx, fx.state, 10, 0, 100);
  state = setClipKeyframes(state, clipId, {
    position: [
      { frame: 0, value: [-200, 100], easing: 'bezier', bezier: [0.2, 0.9, 0.4, 1.1],
        spatial: { in: [0, 0], out: [80, -60] } },
      { frame: 90, value: [200, -100], easing: 'linear',
        spatial: { in: [-70, 50], out: [0, 0] } },
    ],
    opacity: [
      { frame: 0, value: 0.2, easing: 'bezier', bezier: [0.42, 0, 0.58, 1] },
      { frame: 90, value: 0.9, easing: 'linear' },
    ],
  });
  const before = clipOf(state, clipId);
  const samples = [0, 15, 30, 44, 45, 46, 60, 89].map((f) => ({
    f, props: evaluateClipAnimated(before, f),
  }));
  const split = splitClip(state, clipId, 55); // local frame 45
  const left = clipOf(split.state, clipId);
  const right = clipOf(split.state, split.rightClipId);
  let maxError = 0;
  for (const { f, props } of samples) {
    const after = f < 45
      ? evaluateClipAnimated(left, f)
      : evaluateClipAnimated(right, f - 45);
    maxError = Math.max(maxError,
      Math.abs(after.transform.x - props.transform.x),
      Math.abs(after.transform.y - props.transform.y),
      Math.abs(after.opacity - props.opacity));
  }
  assert.ok(maxError < 1e-6, `split motion max error ${maxError}`);
});

test('tracking link binds element; stabilization shifts media clip', () => {
  const fx = makeFixture();
  let { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 100);
  const analysisId = newId();
  state = addTrackingAnalysis(state, {
    id: analysisId, name: 'هدف', sourceClipId: clipId,
    box: { x: 900, y: 500, w: 100, h: 80 },
    points: [
      { frame: 0, x: 960, y: 540, scale: 1, rotation: 0, confidence: 1, lost: false },
      { frame: 50, x: 1160, y: 440, scale: 1.2, rotation: 0, confidence: 0.9, lost: false },
    ],
    createdAt: new Date().toISOString(),
  });
  const text = addElementClip(state, {
    kind: 'text', name: 'تسمية', sourceIn: 0, sourceOut: 100, atFrame: 0,
    text: 'هدف', textStyle: defaultTextStyle(),
  });
  state = setClipTrackingLink(text.state, text.clipId, {
    trackId: analysisId, offsetX: 0, offsetY: -80,
    useScale: true, useRotation: false, baseScale: 1, baseRotation: 0,
  });
  const stabId = newId();
  state = addStabilizationAnalysis(state, {
    id: stabId, sourceClipId: clipId,
    points: [
      { frame: 0, dx: 0, dy: 0, confidence: 1, sceneCut: false },
      { frame: 50, dx: 12, dy: -6, confidence: 1, sceneCut: false },
    ],
    jitterBefore: 3.6, jitterAfter: 0.2,
    createdAt: new Date().toISOString(),
  });
  state = setClipStabilization(state, clipId, {
    analysisId: stabId, enabled: true, strength: 1, smoothing: 15, cropZoom: 1.1,
  });
  const scene = evaluateScene(state.project, state.project.activeSequenceId, 50);
  const label = scene.layers.find((l) => l.clipId === text.clipId)!;
  // Center (1160,440) in 1920x1080 -> offset (200,-100), plus link offsetY -80.
  assert.ok(Math.abs(label.transform.x - 200) < 1e-9, `x=${label.transform.x}`);
  assert.ok(Math.abs(label.transform.y - (-180)) < 1e-9, `y=${label.transform.y}`);
  assert.ok(Math.abs(label.transform.scale - 1.2) < 1e-9);
  const media = scene.layers.find((l) => l.clipId === clipId)!;
  assert.ok(Math.abs(media.transform.x - 12) < 1e-9);
  assert.ok(Math.abs(media.transform.y - (-6)) < 1e-9);
  assert.ok(Math.abs(media.transform.scale - 1.1) < 1e-9);
});

test('caption cues burn in with style; disabled burn-in adds no layer', () => {
  const fx = makeFixture();
  let { state } = addMediaClip(fx, fx.state, 0, 0, 100);
  state = setCaptionCues(state, [
    { id: 'cue-1', startMs: 1000, endMs: 3000, text: 'مرحباً بالعالم' },
  ]);
  // 30fps: frame 45 = 1500ms, inside the cue.
  const scene = evaluateScene(state.project, state.project.activeSequenceId, 45);
  const caption = scene.layers.find((l) => l.kind === 'caption');
  assert.ok(caption && caption.kind === 'caption');
  assert.equal(caption.text, 'مرحباً بالعالم');
  assert.equal(caption.captionStyle?.fontFamily, 'Cairo');
  assert.equal(caption, scene.layers[scene.layers.length - 1]);
  const off = clone(state);
  off.project.sequences[0]!.captions.style = {
    ...defaultCaptionStyle(), burnIn: false,
  };
  const sceneOff = evaluateScene(off.project, off.project.activeSequenceId, 45);
  assert.equal(sceneOff.layers.some((l) => l.kind === 'caption'), false);
});

test('audio gain keyframes subdivide export segments', () => {
  const fx = makeFixture();
  fx.asset.probe.audioCodec = 'aac';
  let { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  state = setClipKeyframes(state, clipId, {
    audioGainDb: [
      { frame: 0, value: -20, easing: 'linear' },
      { frame: 30, value: 0, easing: 'linear' },
      { frame: 60, value: 0, easing: 'hold' },
    ],
  });
  const segments = collectAudioSegments(
    state.project, state.project.activeSequenceId, 0, 90);
  assert.equal(segments.length, 3);
  // Midpoint gains: -10, 0, 0.
  assert.ok(Math.abs(segments[0]!.gainDb - (-10)) < 1e-9);
  assert.ok(Math.abs(segments[1]!.gainDb - 0) < 1e-9);
  assert.ok(Math.abs(segments[2]!.gainDb - 0) < 1e-9);
});

test('keyframe command is undoable through EditorStore', () => {
  const fx = makeFixture();
  const { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  const store = new EditorStore(state);
  store.execute('كي فريم', (s) => setClipKeyframes(s, clipId, {
    opacity: [{ frame: 0, value: 0, easing: 'linear' }],
  }));
  assert.equal(clipOf(store.state, clipId).keyframes?.opacity?.length, 1);
  assert.equal(store.undo(), true);
  assert.equal(clipOf(store.state, clipId).keyframes, undefined);
  assert.equal(store.redo(), true);
  assert.equal(clipOf(store.state, clipId).keyframes?.opacity?.length, 1);
});

test('IPC validation: motion/caption/sidecar bounds and hostile input', () => {
  const good = {
    jobId: newId(), assetId: newId(), startSec: 1, durationSec: 4,
    fps: { num: 30, den: 1 }, direction: 'forward',
    box: { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }, smoothingWindow: 5,
  };
  assert.equal(parseMotionRequest(good, true).durationSec, 4);
  assert.throws(() => parseMotionRequest({ ...good, box: undefined }, true));
  assert.throws(() => parseMotionRequest(
    { ...good, box: { x: 0.9, y: 0, w: 0.2, h: 0.2 } }, true));
  assert.throws(() => parseMotionRequest({ ...good, durationSec: 1000 }, true));
  assert.throws(() => parseMotionRequest({ ...good, path: '/etc/passwd' }, true));
  assert.throws(() => parseMotionRequest({ ...good, assetId: '../../etc' }, true));
  const captionReq = {
    format: 'srt',
    cues: [{ id: 'a', startMs: 0, endMs: 1000, text: 'مرحبا' }],
    suggestedName: 'x',
  };
  assert.equal(parseCaptionExportRequest(captionReq).cues.length, 1);
  assert.throws(() => parseCaptionExportRequest({
    ...captionReq,
    cues: [{ id: 'a', startMs: 0, endMs: 1000, text: '<script>alert(1)</script>' }],
  }));
  const exportReq = {
    format: 'mp4', width: 320, height: 180, fps: { num: 30, den: 1 },
    frameCount: 90, includeAudio: false, qualityMode: 'crf', crf: 18,
    videoBitrateKbps: 8000, audio: [],
    masterAudio: undefined, ducking: undefined, suggestedName: 'x',
  };
  // masterAudio/ducking are required by the strict validators.
  assert.throws(() => parseExportRequest(exportReq));
});

test('motion/captions static buttons are wired in renderer', () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/index.html'), 'utf8');
  const main = readFileSync(join(process.cwd(), 'src/renderer/main.ts'), 'utf8');
  for (const id of ['btn-motion-open', 'btn-motion-close',
    'btn-captions-open', 'btn-captions-close']) {
    assert.ok(html.includes(`id="${id}"`), id);
    assert.ok(main.includes(`on('${id}'`), `${id} handler`);
  }
});
