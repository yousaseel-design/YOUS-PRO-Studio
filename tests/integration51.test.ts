import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFixture, addMediaClip, clipOf } from './helpers.js';
import { SCHEMA_VERSION, makeProject, defaultTextStyle } from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import { evaluateScene, collectAudioSegments } from '../src/core/scene.js';
import { addClip, updateClipProps, setTrackFlags } from '../src/core/timeline.js';
import { defaultMotionStyle, defaultVfxStyle } from '../src/core/content51.js';
import { defaultClipEffects } from '../src/core/fx51.js';
import { SPEED_CURVE_PRESETS, defaultAudioFx } from '../src/core/timeAudio51.js';
import { BUILTIN_TEMPLATES } from '../src/core/templates.js';
import { buildExportArgs } from '../src/main/mediaJobs.js';
import { parseSnapshot } from '../src/main/ipcValidation.js';

test('5.2 schema v8: v6 migrates, v9 rejected, hostile fields rejected', () => {
  assert.equal(SCHEMA_VERSION, 8);
  const v6 = JSON.parse(JSON.stringify(makeProject('قديم')));
  v6.schemaVersion = 6;
  const migrated = validateProject(v6);
  assert.equal(migrated.schemaVersion, 8);
  const v8 = JSON.parse(JSON.stringify(makeProject('جديد')));
  v8.schemaVersion = 9;
  assert.throws(() => validateProject(v8));
  const hostile = JSON.parse(JSON.stringify(makeProject('خبيث')));
  hostile.sequences[0].tracks[0].clips.push({
    id: 'x', kind: 'motion', name: 'm', trackId: hostile.sequences[0].tracks[0].id,
    startFrame: 0, sourceIn: 0, sourceOut: 30, speed: 1,
    motion: { kind: 'bar', title: '<script>', labels: 'nope' },
  });
  assert.throws(() => validateProject(hostile));
});

test('5.1 motion/vfx clips evaluate to scene layers with progress', () => {
  const fx = makeFixture();
  let { state, clipId: motionId } = addClip(fx.state, {
    trackId: fx.videoTrackId, kind: 'motion', name: 'رسم بياني',
    startFrame: 0, sourceIn: 0, sourceOut: 90,
    motion: defaultMotionStyle('bar'),
  });
  const added = addClip(state, {
    trackId: fx.videoTrack2Id, kind: 'vfx', name: 'جسيمات',
    startFrame: 0, sourceIn: 0, sourceOut: 90,
    vfx: defaultVfxStyle('particles'),
  });
  state = added.state;
  const seqId = state.project.sequences[0]!.id;
  const scene = evaluateScene(state.project, seqId, 45);
  const motion = scene.layers.find((l) => l.clipId === motionId);
  const vfx = scene.layers.find((l) => l.kind === 'vfx');
  assert.ok(motion && motion.kind === 'motion');
  assert.ok(vfx);
  assert.ok((motion.progress ?? 0) > 0.4 && (motion.progress ?? 0) < 0.6);
  validateProject(JSON.parse(JSON.stringify(state.project)));
});

test('5.1 parent link composes transform/opacity; self-parent rejected', () => {
  const fx = makeFixture();
  let { state, clipId: parentId } = addMediaClip(fx, fx.state, 0, 0, 90);
  state = updateClipProps(state, parentId, {
    transform: { x: 100, y: 50, scale: 1, rotation: 0 }, opacity: 0.5,
  });
  const child = addClip(state, {
    trackId: fx.videoTrack2Id, kind: 'text', name: 'ابن', text: 'مرحبا',
    startFrame: 0, sourceIn: 0, sourceOut: 90, parentClipId: parentId, textStyle: defaultTextStyle(),
  });
  state = child.state;
  const seqId = state.project.sequences[0]!.id;
  const scene = evaluateScene(state.project, seqId, 10);
  const layer = scene.layers.find((l) => l.clipId === child.clipId);
  assert.ok(layer);
  assert.ok(Math.abs(layer.transform.x - 100) < 1, `x=${layer.transform.x}`);
  assert.ok(layer.opacity <= 0.51, `opacity=${layer.opacity}`);
  const bad = JSON.parse(JSON.stringify(state.project));
  const clip = bad.sequences[0].tracks
    .flatMap((t: { clips: unknown[] }) => t.clips)
    .find((c: { id: string }) => c.id === child.clipId) as { parentClipId: string };
  clip.parentClipId = child.clipId;
  assert.throws(() => validateProject(bad));
});

test('5.1 speed curve + reverse: visual source and audio segment interval', () => {
  const fx = makeFixture();
  let { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  state = updateClipProps(state, clipId, {
    speedCurve: JSON.parse(JSON.stringify(SPEED_CURVE_PRESETS.find((x) => x.id === 'reverse')!.curve)),
    audioFx: { ...defaultAudioFx(), reverse: true },
  });
  const seqId = state.project.sequences[0]!.id;
  const early = evaluateScene(state.project, seqId, 2);
  const late = evaluateScene(state.project, seqId, 87);
  const srcEarly = early.layers.find((l) => l.clipId === clipId)!.sourceFrame;
  const srcLate = late.layers.find((l) => l.clipId === clipId)!.sourceFrame;
  assert.ok(srcEarly > 80, `early source ${srcEarly} near end`);
  assert.ok(srcLate < 10, `late source ${srcLate} near start`);
  state.project.mediaPool[0]!.probe = {
    ...state.project.mediaPool[0]!.probe, channels: 2, sampleRate: 48000,
  };
  const segs = collectAudioSegments(state.project, seqId, 0, 90);
  assert.ok(segs.length >= 1);
  for (const seg of segs) {
    assert.equal(seg.reverse, true);
    // Trim interval must stay inside the 0..3s source range.
    assert.ok(seg.sourceInSec >= 0, `sourceInSec ${seg.sourceInSec}`);
    assert.ok(seg.sourceInSec + seg.durationSec * seg.speed <= 3.05,
      `interval end ${seg.sourceInSec + seg.durationSec * seg.speed}`);
  }
  // No double reverse in export graph: exactly one areverse per segment.
  const args = buildExportArgs({
    format: 'mp4', width: 320, height: 180, fps: { num: 30, den: 1 },
    frameCount: 90, crf: 20, includeAudio: true, qualityMode: 'crf',
    videoBitrateKbps: 8000,
    audio: segs.map(({ clipId: _c, ...s }) => ({ ...s, path: '/tmp/a.mp4' })),
    masterAudio: state.project.sequences[0]!.masterAudio,
    ducking: state.project.sequences[0]!.ducking,
  }, '/tmp/out.mp4');
  const graph = args.join(' ');
  assert.equal((graph.match(/areverse/g) ?? []).length, segs.length);
});

test('5.1 effects + track color + user templates/fonts validate', () => {
  const fx = makeFixture();
  let { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 60);
  state = updateClipProps(state, clipId, {
    effects: { ...defaultClipEffects(), blur: { enabled: true, radiusPx: 12 } },
    depth: 0.6,
  });
  state = setTrackFlags(state, fx.videoTrackId, { color: '#ff8800', name: 'رئيسي' });
  const project = JSON.parse(JSON.stringify(state.project));
  project.userTemplates = [{
    format: 'youspro-template', version: 1, id: 'tpl-1', name: 'قالبى',
    category: 'مستخدم', description: '', durationFrames: 90,
    elements: JSON.parse(JSON.stringify(BUILTIN_TEMPLATES[0]!.elements)),
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    source: 'user',
  }];
  const validated = validateProject(project);
  assert.equal(clipOf(state, clipId).depth, 0.6);
  assert.ok(validated.sequences[0]!.tracks.some((t) => t.color === '#ff8800'));
});

test('5.1 export formats build sane ffmpeg args; snapshot formats parse', () => {
  const fx = makeFixture();
  const seq = fx.state.project.sequences[0]!;
  for (const format of ['gif', 'mov', 'wav', 'mp3'] as const) {
    const args = buildExportArgs({
      format, width: 1920, height: 1080, fps: { num: 30, den: 1 },
      frameCount: 90, crf: 20, includeAudio: format !== 'gif',
      qualityMode: 'crf', videoBitrateKbps: 8000,
      audio: [], masterAudio: seq.masterAudio, ducking: seq.ducking,
    }, `/tmp/out.${format}`);
    const joined = args.join(' ');
    if (format === 'gif') assert.match(joined, /palettegen/);
    if (format === 'wav') assert.match(joined, /pcm_s16le/);
    if (format === 'mp3') assert.match(joined, /libmp3lame/);
    if (format === 'mov') assert.match(joined, /libx264/);
  }
  const jpg = parseSnapshot({ data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]), format: 'jpg' });
  assert.equal(jpg.format, 'jpg');
  assert.throws(() => parseSnapshot({ data: new Uint8Array([1, 2, 3]), format: 'jpg' }));
});
