import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFixture, addMediaClip, clipOf } from './helpers.js';
import { SCHEMA_VERSION, makeProject } from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import { evaluateScene } from '../src/core/scene.js';
import { addClip, addElementClip, addTrack, updateClipProps } from '../src/core/timeline.js';
import { applyTemplate } from '../src/core/templates.js';
import {
  BACKGROUNDS_52, CINEMATIC_PRESETS_52, PARTICLES_52, TEMPLATES_52,
  TRANSITIONS_52, contentCounts52, defaultBackground52, defaultParticle52,
  defaultTransitionParams52, instantiateCinematic52, normalizeCinematic52,
  toTemplateData52,
} from '../src/core/content52.js';
import { defaultVectorShape52 } from '../src/core/gaps52.js';
import { CHANNELS, EVENT_CHANNELS, ALLOWED_CHANNELS } from '../src/shared/ipc.js';
import {
  parseTranscriptionModelId, parseTranscriptionRunRequest,
} from '../src/main/ipcValidation.js';
import { buildProxyArgs } from '../src/main/mediaJobs.js';
import { planProxy52 } from '../src/core/engine52.js';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

test('5.2 content counts: 120 templates / 20 transitions / 16+16+16', () => {
  assert.equal(TEMPLATES_52.length, 120);
  assert.equal(TRANSITIONS_52.length, 20);
  assert.equal(CINEMATIC_PRESETS_52.length, 16);
  assert.equal(BACKGROUNDS_52.length, 16);
  assert.equal(PARTICLES_52.length, 16);
  const counts = contentCounts52();
  assert.equal(counts.templates, 120);
});

test('5.2 schema v8 round-trip: brush/vector/particles/transition/cinematic/background', () => {
  const fx = makeFixture();
  let { state, clipId: mediaId } = addMediaClip(fx, fx.state, 0, 0, 90);
  const second = addMediaClip(fx, state, 90, 0, 90);
  state = second.state;
  state = updateClipProps(state, mediaId, {
    blurBrush: {
      type: 'blur-brush', blurRadiusPx: 32, invert: false,
      strokes: [{
        mode: 'blur', radius: 0.1, strength: 0.9, softness: 0.5,
        points: [{ x: 0.4, y: 0.4 }, { x: 0.6, y: 0.6 }],
      }],
    },
  });
  state = updateClipProps(state, second.clipId, {
    transition52: {
      id: 'ink-reveal', durationFrames: 18,
      params: defaultTransitionParams52('ink-reveal'),
    },
  });
  const vector = addElementClip(state, {
    kind: 'vector', name: 'متجهي', sourceIn: 0, sourceOut: 90,
    vectorShape: defaultVectorShape52(), atFrame: 0,
  });
  state = vector.state;
  const particles = addElementClip(state, {
    kind: 'particles', name: 'جسيمات', sourceIn: 0, sourceOut: 90,
    particles52: defaultParticle52('embers'), atFrame: 0,
  });
  state = particles.state;
  const bgStyle = defaultBackground52('bokeh-field');
  const bg = addElementClip(state, {
    kind: 'background', name: 'خلفية', sourceIn: 0, sourceOut: 90, atFrame: 0,
    background: {
      type: 'gradient', color1: bgStyle.colors[0]!, color2: bgStyle.colors[1]!,
      angle: 135, background52: bgStyle,
    },
  });
  state = bg.state;
  const cine = normalizeCinematic52(instantiateCinematic52(CINEMATIC_PRESETS_52[0]!.id));
  if (!state.project.sequences[0]!.tracks.some((t) => t.kind === 'adjustment')) {
    state = addTrack(state, 'adjustment').state;
  }
  const adjTrack = state.project.sequences[0]!.tracks.find((t) => t.kind === 'adjustment')!;
  const adj = addClip(state, {
    trackId: adjTrack.id, kind: 'adjustment', name: 'سينمائي',
    startFrame: 0, sourceIn: 0, sourceOut: 90,
    cinematic52: cine, gradeOverride: clone(cine.grade),
  });
  state = adj.state;
  assert.equal(state.project.schemaVersion, 8);
  const round = validateProject(clone(state.project));
  const seq = round.sequences[0]!;
  const clips = seq.tracks.flatMap((t) => t.clips);
  assert.ok(clips.find((c) => c.id === mediaId)?.blurBrush);
  assert.ok(clips.find((c) => c.id === second.clipId)?.transition52);
  assert.ok(clips.find((c) => c.kind === 'vector')?.vectorShape);
  assert.ok(clips.find((c) => c.kind === 'particles')?.particles52);
  assert.ok(clips.find((c) => c.kind === 'background')?.background?.background52);
  assert.ok(clips.find((c) => c.kind === 'adjustment')?.cinematic52);
});

test('5.2 migration v1..v7 -> v8 and v9 rejected', () => {
  for (let v = 1; v <= 7; v++) {
    const p = clone(makeProject('قديم')) as unknown as Record<string, unknown>;
    p.schemaVersion = v;
    assert.equal(validateProject(p).schemaVersion, SCHEMA_VERSION, `v${v}`);
    assert.equal(p.schemaVersion, v, 'input untouched');
  }
  const bad = clone(makeProject('جديد')) as unknown as Record<string, unknown>;
  bad.schemaVersion = 9;
  assert.throws(() => validateProject(bad), /unsupported schema version 9/);
});

test('5.2 hostile 5.2 fields rejected', () => {
  const fx = makeFixture();
  const { state, clipId } = addMediaClip(fx, fx.state, 0, 0, 90);
  const hostile = (patch: Record<string, unknown>) => {
    const p = clone(state.project) as unknown as {
      sequences: { tracks: { clips: Record<string, unknown>[] }[] }[];
    };
    const clip = p.sequences[0]!.tracks.flatMap((t) => t.clips)
      .find((c) => c.id === clipId)!;
    Object.assign(clip, patch);
    assert.throws(() => validateProject(p));
  };
  hostile({ transition52: { id: 'nope', durationFrames: 10, params: defaultTransitionParams52('ink-reveal') } });
  hostile({ vectorShape: defaultVectorShape52() }); // media clip must not carry it
  hostile({ particles52: defaultParticle52('embers') });
  hostile({ cinematic52: normalizeCinematic52(instantiateCinematic52(CINEMATIC_PRESETS_52[0]!.id)) });
  hostile({ blurBrush: { type: 'blur-brush', blurRadiusPx: 99999, invert: false, strokes: [] } });
  hostile({ unknown52: true });
});

test('5.2 scene: transition52 mask, cinematic letterbox, vector/particles/background layers', () => {
  const fx = makeFixture();
  let { state } = addMediaClip(fx, fx.state, 0, 0, 90);
  const second = addMediaClip(fx, state, 90, 0, 90);
  state = updateClipProps(second.state, second.clipId, {
    transition52: {
      id: 'heart-iris', durationFrames: 30,
      params: defaultTransitionParams52('heart-iris'),
    },
  });
  const vector = addElementClip(state, {
    kind: 'vector', name: 'متجهي', sourceIn: 0, sourceOut: 180, atFrame: 0,
    vectorShape: defaultVectorShape52(),
  });
  state = vector.state;
  const particles = addElementClip(state, {
    kind: 'particles', name: 'جسيمات', sourceIn: 0, sourceOut: 180, atFrame: 0,
    particles52: defaultParticle52('magic-sparkle'),
  });
  state = particles.state;
  const cine = normalizeCinematic52(instantiateCinematic52(
    CINEMATIC_PRESETS_52.find((c) => c.letterbox.enabled)?.id
      ?? CINEMATIC_PRESETS_52[0]!.id));
  cine.letterbox.enabled = true;
  if (!state.project.sequences[0]!.tracks.some((t) => t.kind === 'adjustment')) {
    state = addTrack(state, 'adjustment').state;
  }
  const adjTrack = state.project.sequences[0]!.tracks.find((t) => t.kind === 'adjustment')!;
  const adj = addClip(state, {
    trackId: adjTrack.id, kind: 'adjustment', name: 'سينمائي',
    startFrame: 0, sourceIn: 0, sourceOut: 180,
    cinematic52: cine, gradeOverride: clone(cine.grade),
  });
  state = adj.state;
  const seqId = state.project.sequences[0]!.id;
  const scene = evaluateScene(state.project, seqId, 100); // inside transition
  assert.ok(scene.layers.some((l) => l.kind === 'vector'));
  const particlesClip = state.project.sequences[0]!.tracks
    .flatMap((t) => t.clips).find((c) => c.id === particles.clipId)!;
  const particleScene = evaluateScene(
    state.project, seqId, particlesClip.startFrame + 5);
  assert.ok(particleScene.layers.some((l) => l.kind === 'particles'));
  assert.ok(scene.layers.some((l) => l.kind === 'adjustment'));
  const solids = scene.layers.filter((l) => l.kind === 'solid');
  assert.ok(solids.length >= 2, 'letterbox bars as solid layers');
  const incoming = scene.layers.find((l) => l.clipId === second.clipId);
  assert.ok(incoming, 'incoming clip layer present during transition52');
});

test('5.2 template apply produces editable clips', () => {
  const fx = makeFixture();
  const template = TEMPLATES_52[0]!;
  const applied = applyTemplate(fx.state, toTemplateData52(template), 0);
  assert.ok(applied.clipIds.length >= 2);
  const clip = clipOf(applied.state, applied.clipIds[0]!);
  assert.ok(clip);
  validateProject(clone(applied.state.project));
});

test('5.2 IPC: new channels allowlisted; transcription parsers strict', () => {
  for (const ch of [
    CHANNELS.ffmpeg52Status, CHANNELS.ffmpeg52Pick, CHANNELS.ffmpeg52Clear,
    CHANNELS.transcriptionStatus, CHANNELS.transcriptionDownload,
    CHANNELS.transcriptionDownloadCancel, CHANNELS.transcriptionImport,
    CHANNELS.transcriptionDelete, CHANNELS.transcriptionRun,
    CHANNELS.transcriptionCancel,
  ]) assert.ok(ALLOWED_CHANNELS.has(ch), ch);
  assert.ok(EVENT_CHANNELS.transcriptionProgress);
  assert.equal(parseTranscriptionModelId('base'), 'base');
  assert.throws(() => parseTranscriptionModelId('../../etc'));
  const req = parseTranscriptionRunRequest({
    assetId: '123e4567-e89b-12d3-a456-426614174000',
    modelId: 'tiny', language: 'ar', offsetMs: 1500,
  });
  assert.equal(req.language, 'ar');
  assert.throws(() => parseTranscriptionRunRequest({
    assetId: '/etc/passwd', modelId: 'tiny', language: 'ar', offsetMs: 0,
  }));
  assert.throws(() => parseTranscriptionRunRequest({
    assetId: '123e4567-e89b-12d3-a456-426614174000',
    modelId: 'tiny', language: 'ar; rm -rf', offsetMs: 0,
  }));
  assert.throws(() => parseTranscriptionRunRequest({
    assetId: '123e4567-e89b-12d3-a456-426614174000',
    modelId: 'tiny', language: 'ar', offsetMs: -5,
  }));
});

test('5.2 proxy plan wiring: 4K source plans to bounded proxy dims in args', () => {
  const plan = planProxy52(3840, 2160, { maxLongEdge: 960, maxHeight: 540, fps: 30 });
  assert.ok(plan.width <= 960 && plan.height <= 540);
  const args = buildProxyArgs('/tmp/in.mp4', '/tmp/out.mp4', plan);
  assert.ok(args.some((a) => a.includes(`scale=w=${plan.width}:h=${plan.height}`)));
  const fallback = buildProxyArgs('/tmp/in.mp4', '/tmp/out.mp4');
  assert.ok(fallback.some((a) => a.includes('min(960,iw)')));
});
