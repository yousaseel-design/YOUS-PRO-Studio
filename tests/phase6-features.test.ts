// Phase-6 feature core: schema v6 (enabled/mask/fades/frozen/chapter),
// scene evaluation shared by preview+export, mask alpha math, chapter
// formatting, and pure timeline commands with undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, clipDurationFrames, clone, defaultAudio, defaultColorAdjust,
  defaultTransform, gradeFromAdjustment, makeProject, makeSequence, newId,
  type Clip, type Marker, type Project,
} from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import {
  collectAudioSegments, collectRangeWarnings, evaluateScene,
} from '../src/core/scene.js';
import { fadeFactorAt, fadeGainDb } from '../src/core/animated.js';
import { maskAlphaAt } from '../src/core/mask.js';
import { formatChapters, formatChaptersFfmetadata } from '../src/core/chapters.js';
import {
  EditorStore, addMarker, setClipEnabled, setClipFades, setClipFrozen,
  setClipMask, splitClip, toggleMarkerChapter, trimClip,
} from '../src/core/timeline.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

function projectWithClip(patch: Partial<Clip>): { project: Project; clipId: string } {
  const fx = makeFixture();
  const added = addMediaClip(fx, fx.state, 0, 30, 330); // 300 frames @ speed 1
  const clip = clipOf(added.state, added.clipId);
  Object.assign(clip, patch);
  // Give the video asset an audio stream so audio layers/segments exist.
  added.state.project.mediaPool[0]!.probe.audioCodec = 'aac';
  added.state.project.mediaPool[0]!.probe.channels = 2;
  return { project: added.state.project, clipId: added.clipId };
}

const seqId = (p: Project) => p.sequences[0]!.id;

// ------------------------------------------------------------- schema v6

test('schema v8: factory stamps 8, v5 migrates, v9 rejected', () => {
  assert.equal(SCHEMA_VERSION, 8);
  const p = makeProject('x');
  assert.equal(p.schemaVersion, 8);
  const v5 = clone(p) as unknown as Record<string, unknown>;
  v5.schemaVersion = 5;
  const migrated = validateProject(v5);
  assert.equal(migrated.schemaVersion, 8);
  assert.equal(v5.schemaVersion, 5); // input untouched
  const v7 = clone(p) as unknown as Record<string, unknown>;
  v7.schemaVersion = 9;
  assert.throws(() => validateProject(v7), /unsupported schema version 9/);
});

test('schema v6: new fields round-trip; hostile/out-of-range rejected', () => {
  const { project } = projectWithClip({
    enabled: false,
    mask: { type: 'ellipse', x: 0.1, y: 0.2, w: 0.5, h: 0.6, feather: 0.25, invert: true },
    fadeInFrames: 30, fadeOutFrames: 45, frozen: true,
  });
  project.sequences[0]!.markers.push(
    { id: newId(), frame: 0, label: 'بداية', chapter: true });
  const round = validateProject(clone(project));
  const clip = round.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!;
  assert.equal(clip.enabled, false);
  assert.equal(clip.mask?.type, 'ellipse');
  assert.equal(clip.fadeInFrames, 30);
  assert.equal(clip.frozen, true);
  assert.equal(round.sequences[0]!.markers[0]!.chapter, true);

  const hostile: [string, (c: Record<string, unknown>) => void][] = [
    ['enabled not bool', (c) => { c.enabled = 'yes'; }],
    ['frozen not bool', (c) => { c.frozen = 1; }],
    ['mask bad type', (c) => { (c.mask as Record<string, unknown>).type = 'star'; }],
    ['mask x out of range', (c) => { (c.mask as Record<string, unknown>).x = 3; }],
    ['mask w too small', (c) => { (c.mask as Record<string, unknown>).w = 0; }],
    ['mask feather too big', (c) => { (c.mask as Record<string, unknown>).feather = 0.9; }],
    ['mask unknown key', (c) => { (c.mask as Record<string, unknown>).evil = 1; }],
    ['mask proto key', (c) => {
      Object.defineProperty(c.mask as Record<string, unknown>, '__proto__',
        { value: {}, enumerable: true });
    }],
    ['fade negative', (c) => { c.fadeInFrames = -1; }],
    ['fade fractional', (c) => { c.fadeOutFrames = 1.5; }],
    ['fade NaN', (c) => { c.fadeInFrames = Number.NaN; }],
    ['mask keyframe out of range', (c) => {
      c.keyframes = { maskW: [{ frame: 0, value: 5, easing: 'linear' }] };
    }],
    ['mask keyframe feather out of range', (c) => {
      c.keyframes = { maskFeather: [{ frame: 0, value: 0.6, easing: 'linear' }] };
    }],
  ];
  for (const [name, mutate] of hostile) {
    const bad = JSON.parse(JSON.stringify(project)) as Project;
    const raw = bad.sequences[0]!.tracks.flatMap((t) => t.clips)[0]! as unknown as
      Record<string, unknown>;
    mutate(raw);
    assert.throws(() => validateProject(bad), Error, name);
  }
  const badMarker = JSON.parse(JSON.stringify(project)) as Project;
  (badMarker.sequences[0]!.markers[0]! as unknown as Record<string, unknown>).chapter = 'x';
  assert.throws(() => validateProject(badMarker));
});

// ------------------------------------------------------------- enabled

test('enabled=false hides layer and audio in scene and export segments', () => {
  const { project, clipId } = projectWithClip({ enabled: false });
  const scene = evaluateScene(project, seqId(project), 10);
  assert.equal(scene.layers.filter((l) => l.clipId === clipId).length, 0);
  assert.equal(scene.audioLayers.length, 0);
  assert.equal(collectAudioSegments(project, seqId(project), 0, 300).length, 0);
  // Absent enabled = enabled.
  const on = projectWithClip({});
  assert.equal(evaluateScene(on.project, seqId(on.project), 10).layers.length, 1);
  assert.equal(evaluateScene(on.project, seqId(on.project), 10).audioLayers.length, 1);
});

// ------------------------------------------------------------- mask

test('mask reaches the scene layer; mask keyframes animate it', () => {
  const { project } = projectWithClip({
    mask: { type: 'rect', x: 0, y: 0, w: 0.5, h: 1, feather: 0, invert: false },
    keyframes: {
      maskX: [
        { frame: 0, value: 0, easing: 'linear' },
        { frame: 100, value: 0.5, easing: 'linear' },
      ],
      maskFeather: [{ frame: 0, value: 0.2, easing: 'linear' }],
    },
  });
  const at0 = evaluateScene(project, seqId(project), 0).layers[0]!;
  assert.equal(at0.mask?.x, 0);
  assert.equal(at0.mask?.feather, 0.2);
  const at50 = evaluateScene(project, seqId(project), 50).layers[0]!;
  assert.ok(Math.abs(at50.mask!.x - 0.25) < 1e-9);
  const at100 = evaluateScene(project, seqId(project), 100).layers[0]!;
  assert.equal(at100.mask?.x, 0.5);
});

test('maskAlphaAt: rect/ellipse/feather/invert pixel math', () => {
  const rect = { type: 'rect' as const, x: 0.25, y: 0.25, w: 0.5, h: 0.5, feather: 0, invert: false };
  assert.equal(maskAlphaAt(rect, 0.5, 0.5, 200, 100), 1); // center inside
  assert.equal(maskAlphaAt(rect, 0.1, 0.5, 200, 100), 0); // left of shape
  assert.equal(maskAlphaAt(rect, 0.5, 0.9, 200, 100), 0); // below shape
  assert.equal(maskAlphaAt({ ...rect, invert: true }, 0.5, 0.5, 200, 100), 0);
  assert.equal(maskAlphaAt({ ...rect, invert: true }, 0.1, 0.5, 200, 100), 1);

  const ellipse = { ...rect, type: 'ellipse' as const };
  assert.equal(maskAlphaAt(ellipse, 0.5, 0.5, 200, 100), 1);
  // Corner of the bounding box is inside the rect but outside the ellipse.
  assert.equal(maskAlphaAt(ellipse, 0.26, 0.26, 200, 100), 0);
  assert.equal(maskAlphaAt(rect, 0.26, 0.26, 200, 100), 1);

  // Feather: 0.5 of min dimension (100px) = 50px ramp, 0.5 on the edge,
  // monotonic across the edge, partial values inside the ramp.
  const feathered = { ...rect, y: 0, h: 1, feather: 0.5 };
  const edge = maskAlphaAt(feathered, 0.25, 0.5, 200, 100);
  assert.ok(Math.abs(edge - 0.5) < 1e-9);
  const inside = maskAlphaAt(feathered, 0.4, 0.5, 200, 100);
  const outside = maskAlphaAt(feathered, 0.1, 0.5, 200, 100);
  assert.ok(inside > 0.5 && inside < 1);
  assert.ok(outside > 0 && outside < 0.5);
  assert.equal(maskAlphaAt(feathered, 0.5, 0.5, 200, 100), 1);
});

// ------------------------------------------------------------- fades

test('fade factor points and scene opacity/audio gain', () => {
  const clip = {
    fadeInFrames: 100, fadeOutFrames: 100,
    sourceIn: 0, sourceOut: 300, speed: 1,
  };
  assert.equal(fadeFactorAt(clip, 0), 0);
  assert.ok(Math.abs(fadeFactorAt(clip, 50) - 0.5) < 1e-9); // smoothstep mid
  assert.equal(fadeFactorAt(clip, 100), 1);
  assert.equal(fadeFactorAt(clip, 150), 1);
  assert.ok(Math.abs(fadeFactorAt(clip, 249) - 0.5) < 1e-9);
  assert.equal(fadeFactorAt(clip, 299), 0);
  assert.equal(fadeGainDb(1), 0);
  assert.equal(fadeGainDb(0), -96);
  assert.ok(Math.abs(fadeGainDb(0.5) - -6.0206) < 0.001);

  const { project } = projectWithClip({ fadeInFrames: 100, fadeOutFrames: 100 });
  const mid = evaluateScene(project, seqId(project), 50);
  assert.ok(Math.abs(mid.layers[0]!.opacity - 0.5) < 1e-9);
  assert.ok(Math.abs(mid.audioLayers[0]!.gainDb - fadeGainDb(0.5)) < 1e-9);
  const full = evaluateScene(project, seqId(project), 150);
  assert.equal(full.layers[0]!.opacity, 1);
  assert.equal(full.audioLayers[0]!.gainDb, 0);
  const start = evaluateScene(project, seqId(project), 0);
  assert.equal(start.layers[0]!.opacity, 0);
  assert.equal(start.audioLayers[0]!.gainDb, -96);

  // Export segments follow the fade: early segments quieter than middle.
  const segments = collectAudioSegments(project, seqId(project), 0, 300);
  assert.ok(segments.length > 3);
  const first = segments[0]!;
  const middle = segments.find((s) => s.startSec <= 5 && s.startSec + s.durationSec > 5)!;
  assert.ok(first.gainDb < middle.gainDb - 10);
  assert.equal(middle.gainDb, 0);
});

// ------------------------------------------------------------- frozen

test('frozen: constant sourceFrame, silent audio, duration ignores speed', () => {
  const { project, clipId } = projectWithClip({
    frozen: true, speed: 2, sourceIn: 30, sourceOut: 150,
  });
  const clip = project.sequences[0]!.tracks.flatMap((t) => t.clips)[0]!;
  assert.equal(clipDurationFrames(clip), 120); // not 60 despite speed 2
  for (const frame of [0, 10, 119]) {
    const scene = evaluateScene(project, seqId(project), frame);
    const layer = scene.layers.find((l) => l.clipId === clipId)!;
    assert.equal(layer.sourceFrame, 30);
    assert.equal(scene.audioLayers.length, 0);
  }
  assert.equal(collectAudioSegments(project, seqId(project), 0, 120).length, 0);
  // Still a visual contributor for offline warnings.
  project.mediaPool[0]!.state = 'offline';
  assert.ok(collectRangeWarnings(project, seqId(project), 0, 120).length > 0);
});

// ------------------------------------------------------------- chapters

test('chapters: plain list and ffmetadata from chapter markers only', () => {
  const fps = { num: 30, den: 1 };
  const markers: Marker[] = [
    { id: newId(), frame: 1800, label: 'الجزء الثاني', chapter: true },
    { id: newId(), frame: 0, label: 'المقدمة', chapter: true },
    { id: newId(), frame: 900, label: 'علامة عادية' },
    { id: newId(), frame: 3600, label: '', chapter: true },
  ];
  assert.equal(
    formatChapters(markers, fps),
    '00:00:00 المقدمة\n00:01:00 الجزء الثاني\n00:02:00 فصل 3\n',
  );
  assert.equal(formatChapters([], fps), '');
  const meta = formatChaptersFfmetadata(markers, fps, 5400);
  assert.ok(meta.startsWith(';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=60000\n'));
  assert.ok(meta.includes('START=60000\nEND=120000\ntitle=الجزء الثاني'));
  assert.ok(meta.includes('START=120000\nEND=180000\ntitle=فصل 3'));
  // ffmetadata escaping
  const esc = formatChaptersFfmetadata(
    [{ id: newId(), frame: 0, label: 'a=b;c#d\\e', chapter: true }], fps);
  assert.ok(esc.includes('title=a\\=b\\;c\\#d\\\\e'));
});

// ------------------------------------------------------------- commands

test('commands: enabled/mask/fades/frozen/chapter with undo', () => {
  const fx = makeFixture();
  const added = addMediaClip(fx, fx.state, 0, 30, 330, fx.videoTrackId, 2);
  const store = new EditorStore(added.state);
  const id = added.clipId;
  assert.equal(clipDurationFrames(clipOf(store.state, id)), 150); // 300/2

  store.execute('تعطيل', (st) => setClipEnabled(st, id, false));
  assert.equal(clipOf(store.state, id).enabled, false);
  store.undo();
  assert.equal(clipOf(store.state, id).enabled, undefined);
  store.redo();
  assert.equal(clipOf(store.state, id).enabled, false);
  store.execute('تفعيل', (st) => setClipEnabled(st, id, true));

  const mask = { type: 'rect' as const, x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.1, invert: false };
  store.execute('قناع', (st) => setClipMask(st, id, mask));
  assert.deepEqual(clipOf(store.state, id).mask, mask);
  store.execute('إزالة قناع', (st) => setClipMask(st, id, null));
  assert.equal(clipOf(store.state, id).mask, undefined);
  store.undo();
  assert.deepEqual(clipOf(store.state, id).mask, mask);

  store.execute('تلاشي', (st) => setClipFades(st, id, 15, 20));
  assert.equal(clipOf(store.state, id).fadeInFrames, 15);
  assert.equal(clipOf(store.state, id).fadeOutFrames, 20);
  assert.throws(() => setClipFades(store.state, id, -1, 0));

  // Freeze preserves the 150-frame duration at speed 2.
  store.execute('تجميد', (st) => setClipFrozen(st, id, true));
  let clip = clipOf(store.state, id);
  assert.equal(clip.frozen, true);
  assert.equal(clip.sourceOut, clip.sourceIn + 150);
  assert.equal(clipDurationFrames(clip), 150);
  // Unfreeze restores the speed-scaled source span, same duration.
  store.execute('إلغاء تجميد', (st) => setClipFrozen(st, id, false));
  clip = clipOf(store.state, id);
  assert.equal(clip.frozen, undefined);
  assert.equal(clip.sourceOut, clip.sourceIn + 300);
  assert.equal(clipDurationFrames(clip), 150);
  store.undo();
  assert.equal(clipOf(store.state, id).frozen, true);

  // Marker chapter toggle.
  store.execute('علامة', (st) => addMarker(st, 60, 'فصل أول'));
  const markerId = store.state.project.sequences[0]!.markers[0]!.id;
  store.execute('فصل', (st) => toggleMarkerChapter(st, markerId));
  assert.equal(store.state.project.sequences[0]!.markers[0]!.chapter, true);
  store.execute('ليس فصلاً', (st) => toggleMarkerChapter(st, markerId));
  assert.equal(store.state.project.sequences[0]!.markers[0]!.chapter, undefined);
  store.undo();
  assert.equal(store.state.project.sequences[0]!.markers[0]!.chapter, true);
});

test('frozen trim/split keep the frozen frame and 1:1 duration', () => {
  const fx = makeFixture();
  const added = addMediaClip(fx, fx.state, 0, 30, 330);
  let state = setClipFrozen(added.state, added.clipId, true);
  // Trim end +30 timeline frames -> duration 330 (speed 1 here).
  state = trimClip(state, added.clipId, 'end', 30);
  let clip = clipOf(state, added.clipId);
  assert.equal(clipDurationFrames(clip), 330);
  assert.equal(clip.sourceIn, 30);
  // Trim start +30 -> start moves, frozen frame unchanged, duration 300.
  state = trimClip(state, added.clipId, 'start', 30);
  clip = clipOf(state, added.clipId);
  assert.equal(clip.startFrame, 30);
  assert.equal(clip.sourceIn, 30);
  assert.equal(clipDurationFrames(clip), 300);
  // Split: both halves frozen on the same frame.
  const split = splitClip(state, added.clipId, 130);
  const left = clipOf(split.state, added.clipId);
  const right = clipOf(split.state, split.rightClipId);
  assert.equal(left.sourceIn, 30);
  assert.equal(right.sourceIn, 30);
  assert.equal(clipDurationFrames(left), 100);
  assert.equal(clipDurationFrames(right), 200);
});

test('nested container: enabled/frozen/fade/mask propagate to leaves', () => {
  const fx = makeFixture();
  const project = fx.state.project;
  project.mediaPool[0]!.probe.audioCodec = 'aac';
  project.mediaPool[0]!.probe.channels = 2;
  const inner = makeSequence('داخلي');
  project.sequences.push(inner);
  const innerTrack = inner.tracks.filter((t) => t.kind === 'video')[1]!;
  const baseClip = (over: Partial<Clip>): Clip => ({
    id: newId(), kind: 'media', name: 'x', trackId: innerTrack.id,
    startFrame: 0, sourceIn: 0, sourceOut: 300, speed: 1,
    transform: defaultTransform(), opacity: 1, blendMode: 'normal',
    muted: false, adjustment: defaultColorAdjust(),
    grade: gradeFromAdjustment(defaultColorAdjust()), audio: defaultAudio(),
    ...over,
  });
  innerTrack.clips.push(baseClip({ mediaId: fx.asset.id }));
  const outer = project.sequences[0]!;
  const outerTrack = outer.tracks.filter((t) => t.kind === 'video')[1]!;
  const container = baseClip({
    kind: 'sequence', trackId: outerTrack.id, sequenceId: inner.id,
    sourceIn: 60, sourceOut: 360,
    mask: { type: 'rect', x: 0, y: 0, w: 0.5, h: 1, feather: 0, invert: false },
  });
  outerTrack.clips.push(container);

  // Mask inherited by the leaf; inner frame advances normally.
  let scene = evaluateScene(project, outer.id, 10);
  assert.equal(scene.layers.length, 1);
  assert.equal(scene.layers[0]!.mask?.w, 0.5);
  assert.equal(scene.layers[0]!.sourceFrame, 70);
  assert.equal(scene.audioLayers.length, 1);

  // Frozen container: inner frame pinned at sourceIn, audio silent.
  container.frozen = true;
  scene = evaluateScene(project, outer.id, 10);
  assert.equal(scene.layers[0]!.sourceFrame, 60);
  assert.equal(scene.audioLayers.length, 0);
  assert.equal(collectAudioSegments(project, outer.id, 0, 300).length, 0);
  container.frozen = false;

  // Container fade multiplies leaf opacity and audio gain.
  container.fadeInFrames = 20;
  scene = evaluateScene(project, outer.id, 10);
  assert.ok(Math.abs(scene.layers[0]!.opacity - 0.5) < 1e-9);
  assert.ok(Math.abs(scene.audioLayers[0]!.gainDb - fadeGainDb(0.5)) < 1e-9);
  delete container.fadeInFrames;

  // Disabled container hides everything.
  container.enabled = false;
  scene = evaluateScene(project, outer.id, 10);
  assert.equal(scene.layers.length, 0);
  assert.equal(scene.audioLayers.length, 0);
  assert.equal(collectAudioSegments(project, outer.id, 0, 300).length, 0);
});
