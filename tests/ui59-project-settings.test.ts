// 5.9 project settings: editable dimensions/fps/sampleRate/background,
// safe fps retiming, validation, locked-track refusal, one undo step.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeSequence, clipDurationFrames, clone, defaultTextStyle, newId, sequenceDurationFrames,
} from '../src/core/model.js';
import { evaluateScene } from '../src/core/scene.js';
import {
  EditorStore, addElementClip, addMarker, setCaptionCues,
  setClipKeyframes, setTrackFlags, updateClipProps,
} from '../src/core/timeline.js';
import {
  DIMENSION_PRESETS, FPS_PRESETS, applyProjectSettings,
  validateProjectSettingsPatch,
} from '../src/core/projectSettings.js';
import { validateProject } from '../src/core/validate.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

test('settings59: presets include vertical/square/4K and 29.97 rational', () => {
  assert.ok(DIMENSION_PRESETS.some((p) => p.width === 1080 && p.height === 1920));
  assert.ok(DIMENSION_PRESETS.some((p) => p.width === 1080 && p.height === 1080));
  assert.ok(DIMENSION_PRESETS.some((p) => p.width === 3840 && p.height === 2160));
  const ntsc = FPS_PRESETS.find((p) => p.label === '29.97');
  assert.deepEqual(ntsc?.fps, { num: 30000, den: 1001 });
});

test('settings59: dimensions/names/sampleRate/background apply and validate', () => {
  const fx = makeFixture();
  const { state, retimed } = applyProjectSettings(fx.state, {
    projectName: '  مشروع عمودي  ',
    sequenceName: 'ريلز',
    width: 1080, height: 1920,
    sampleRate: 44100,
    backgroundColor: '#112233',
  });
  assert.equal(retimed, false);
  assert.equal(state.project.name, 'مشروع عمودي');
  const seq = activeSequence(state);
  assert.equal(seq.name, 'ريلز');
  assert.equal(seq.width, 1080);
  assert.equal(seq.height, 1920);
  assert.equal(seq.sampleRate, 44100);
  assert.equal(seq.backgroundColor, '#112233');
  // Background reaches the shared scene evaluation (preview + export).
  const scene = evaluateScene(state.project, seq.id, 0);
  assert.equal(scene.backgroundColor, '#112233');
  assert.equal(scene.width, 1080);
  assert.equal(scene.height, 1920);
  // Round-trips through strict validation.
  assert.equal(validateProject(clone(state.project)).sequences[0]!.backgroundColor,
    '#112233');
});

test('settings59: old project without backgroundColor still validates', () => {
  const fx = makeFixture();
  const project = clone(fx.state.project);
  delete project.sequences[0]!.backgroundColor;
  const validated = validateProject(project);
  assert.equal(validated.sequences[0]!.backgroundColor, undefined);
  const scene = evaluateScene(validated, validated.sequences[0]!.id, 0);
  assert.equal(scene.backgroundColor, '#000000');
});

test('settings59: invalid values are refused with Arabic errors', () => {
  const fx = makeFixture();
  const seq = activeSequence(fx.state);
  const bad: Parameters<typeof validateProjectSettingsPatch>[0][] = [
    { width: 1919, height: 1080 },          // odd
    { width: 8, height: 1080 },             // too small
    { width: 8000, height: 1080 },          // too large
    { width: 7680, height: 7680 },          // too many pixels
    { width: 1920.5, height: 1080 },        // non-integer
    { fps: { num: 17, den: 1 } },           // not a preset
    { sampleRate: 22050 },                  // not supported
    { backgroundColor: 'red' },
    { projectName: '   ' },
    { sequenceName: '' },
  ];
  for (const patch of bad) {
    assert.ok(validateProjectSettingsPatch(patch, seq).length > 0,
      JSON.stringify(patch));
    assert.throws(() => applyProjectSettings(fx.state, patch),
      /[\u0600-\u06ff]/, JSON.stringify(patch));
  }
  // Unchanged legacy values stay valid (odd dims, non-preset fps).
  const legacy = { width: 1919, height: 1079, fps: { num: 17, den: 1 }, sampleRate: 22050 };
  assert.deepEqual(validateProjectSettingsPatch(
    { width: 1919, height: 1079, fps: { num: 17, den: 1 }, sampleRate: 22050 },
    legacy), []);
});

test('settings59: fps 30->60 retimes clips/keyframes/markers/session, captions keep ms', () => {
  const fx = makeFixture();
  let state = addMediaClip(fx, fx.state, 30, 60, 150).state; // start 30, dur 90
  const clipId = activeSequence(state).tracks
    .flatMap((t) => t.clips)[0]!.id;
  state = updateClipProps(state, clipId, {
    fadeInFrames: 10,
    animation: {
      in: { preset: 'fade', durationFrames: 15, easing: 'ease-out' },
      out: { preset: 'fade', durationFrames: 12, easing: 'ease-in' },
    },
  });
  state = setClipKeyframes(state, clipId, {
    opacity: [
      { frame: 0, value: 0, easing: 'linear' },
      { frame: 45, value: 1, easing: 'linear' },
    ],
  });
  state = addMarker(state, 60, 'علامة');
  state = setCaptionCues(state, [
    { id: newId(), startMs: 1000, endMs: 2000, text: 'مرحبا' },
  ]);
  state = {
    ...state,
    session: { ...state.session, playheadFrame: 45, inFrame: 30, outFrame: 120 },
  };
  const beforeDurSec = sequenceDurationFrames(activeSequence(state)) / 30;
  const { state: next, retimed, ratio } = applyProjectSettings(state, {
    fps: { num: 60, den: 1 },
  });
  assert.equal(retimed, true);
  assert.equal(ratio, 2);
  const seq = activeSequence(next);
  assert.deepEqual(seq.fps, { num: 60, den: 1 });
  const clip = clipOf(next, clipId);
  assert.equal(clip.startFrame, 60);
  assert.equal(clipDurationFrames(clip), 180);
  assert.equal(clip.sourceIn, 120);
  assert.equal(clip.sourceOut, 300);
  assert.equal(clip.fadeInFrames, 20);
  assert.equal(clip.animation?.in.durationFrames, 30);
  assert.deepEqual(clip.keyframes?.opacity?.map((k) => k.frame), [0, 90]);
  assert.equal(seq.markers[0]!.frame, 120);
  assert.equal(next.session.playheadFrame, 90);
  assert.equal(next.session.inFrame, 60);
  assert.equal(next.session.outFrame, 240);
  // Wall-clock duration preserved; caption cue ms untouched.
  assert.equal(sequenceDurationFrames(seq) / 60, beforeDurSec);
  assert.equal(seq.captions.cues[0]!.startMs, 1000);
  assert.equal(seq.captions.cues[0]!.endMs, 2000);
});

test('settings59: fps 30->24 rounding keeps order, no overlaps, duration ~same seconds', () => {
  const fx = makeFixture();
  let state = fx.state;
  // Three adjacent 1-frame-ish clips exercise rounding collisions.
  state = addMediaClip(fx, state, 0, 0, 10).state;
  state = addMediaClip(fx, state, 10, 10, 11).state;
  state = addMediaClip(fx, state, 11, 11, 41).state;
  const { state: next } = applyProjectSettings(state, {
    fps: { num: 24, den: 1 },
  });
  const seq = activeSequence(next);
  const clips = seq.tracks.flatMap((t) => t.clips)
    .sort((a, b) => a.startFrame - b.startFrame);
  assert.equal(clips.length, 3);
  for (let i = 1; i < clips.length; i++) {
    assert.ok(clips[i]!.startFrame
      >= clips[i - 1]!.startFrame + clipDurationFrames(clips[i - 1]!),
    'no overlap after retime');
  }
  const seconds = sequenceDurationFrames(seq) / 24;
  assert.ok(Math.abs(seconds - 41 / 30) <= 2 / 24, `duration ${seconds}s`);
  validateProject(clone(next.project));
});

test('settings59: fps change refused while a non-empty track is locked', () => {
  const fx = makeFixture();
  let state = addMediaClip(fx, fx.state, 0, 0, 90).state;
  state = setTrackFlags(state, fx.videoTrackId, { locked: true });
  assert.throws(
    () => applyProjectSettings(state, { fps: { num: 60, den: 1 } }),
    /مقفلة/);
  // Non-timing settings still work with the lock on.
  const { state: next } = applyProjectSettings(state, {
    width: 1080, height: 1920, backgroundColor: '#000000',
  });
  assert.equal(activeSequence(next).width, 1080);
});

test('settings59: whole change is one undo step', () => {
  const fx = makeFixture();
  const withClip = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const store = new EditorStore(withClip);
  store.execute('إعدادات المشروع', (s) => applyProjectSettings(s, {
    width: 1080, height: 1920, fps: { num: 60, den: 1 },
    sampleRate: 96000, backgroundColor: '#123456',
  }).state);
  assert.equal(activeSequence(store.state).width, 1080);
  assert.equal(store.undo(), true);
  const seq = activeSequence(store.state);
  assert.equal(seq.width, 1920);
  assert.deepEqual(seq.fps, { num: 30, den: 1 });
  assert.equal(seq.sampleRate, 48000);
  assert.equal(store.canUndo, false);
});

test('settings59: element clips retime by source range too', () => {
  const fx = makeFixture();
  const added = addElementClip(fx.state, {
    kind: 'text', name: 'عنوان', text: 'مرحبا',
    sourceIn: 0, sourceOut: 90, textStyle: defaultTextStyle(),
  });
  // 15 is not a preset: refused; 60 doubles the element duration.
  assert.throws(() => applyProjectSettings(added.state, {
    fps: { num: 15, den: 1 },
  }), /معدل إطارات/);
  const doubled = applyProjectSettings(added.state, {
    fps: { num: 60, den: 1 },
  }).state;
  assert.equal(clipDurationFrames(clipOf(doubled, added.clipId)), 180);
});
