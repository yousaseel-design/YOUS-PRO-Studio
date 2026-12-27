// 5.9 bulk edit: shared properties, mixed values, locked exclusion,
// library patch, group move (time/layers), bulk trim, bulk split.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeSequence, clipDurationFrames, defaultTextStyle, type EditorState,
} from '../src/core/model.js';
import {
  EditorStore, addClip, addElementClip, setTrackFlags, updateClipProps,
} from '../src/core/timeline.js';
import {
  applyBulkClipPatch59, applyBulkProperty, bulkSummary,
  copyPropsToSelection59, moveSelection59, splitSelection59,
  trimSelection59,
} from '../src/core/bulkEdit59.js';
import { addMediaClip, clipOf, makeFixture, type Fixture } from './helpers.js';

interface Three { fx: Fixture; state: EditorState; ids: string[] }

/** Three media clips on two video tracks + one audio clip. */
function threeClips(): Three {
  const fx = makeFixture();
  let state = fx.state;
  const a = addMediaClip(fx, state, 0, 0, 90); state = a.state;
  const b = addMediaClip(fx, state, 90, 0, 90); state = b.state;
  const c = addMediaClip(fx, state, 0, 0, 90, fx.videoTrack2Id); state = c.state;
  return { fx, state, ids: [a.clipId, b.clipId, c.clipId] };
}

test('bulk59: opacity+gain applied to all, one undo step', () => {
  const { state, ids } = threeClips();
  const store = new EditorStore(state);
  store.execute('تعديل جماعي: الشفافية', (s) =>
    applyBulkProperty(s, ids, 'opacity', 0.5).state);
  for (const id of ids) assert.equal(clipOf(store.state, id).opacity, 0.5);
  const gain = applyBulkProperty(store.state, ids, 'gainDb', -6);
  assert.equal(gain.applied, 3);
  for (const id of ids) assert.equal(clipOf(gain.state, id).audio.gainDb, -6);
  assert.equal(store.undo(), true);
  for (const id of ids) assert.equal(clipOf(store.state, id).opacity, 1);
  assert.equal(store.canUndo, false);
});

test('bulk59: mixed values reported, common value when equal', () => {
  const { state, ids } = threeClips();
  const changed = updateClipProps(state, ids[0]!, { opacity: 0.25 });
  const mixed = bulkSummary(changed, ids, 'opacity');
  assert.equal(mixed.mixed, true);
  assert.equal(mixed.value, null);
  assert.equal(mixed.applicable, 3);
  const equal = bulkSummary(state, ids, 'opacity');
  assert.equal(equal.mixed, false);
  assert.equal(equal.value, 1);
});

test('bulk59: applicability — text has no gain, audio has no opacity', () => {
  const fx = makeFixture();
  let state = fx.state;
  const media = addMediaClip(fx, state, 0, 0, 90); state = media.state;
  const text = addElementClip(state, {
    kind: 'text', name: 'نص', text: 'مرحبا', sourceIn: 0, sourceOut: 90,
    textStyle: defaultTextStyle(),
  });
  state = text.state;
  const ids = [media.clipId, text.clipId];
  const gain = applyBulkProperty(state, ids, 'gainDb', -3);
  assert.equal(gain.applied, 1);
  assert.equal(gain.skippedInapplicable, 1);
  const opacity = applyBulkProperty(state, ids, 'opacity', 0.7);
  assert.equal(opacity.applied, 2);
  assert.throws(() => applyBulkProperty(state, [text.clipId], 'gainDb', 0),
    /لا تنطبق/);
  assert.throws(() => applyBulkProperty(state, ids, 'opacity', 2),
    /خارج النطاق/);
});

test('bulk59: locked-track clips excluded and counted; all locked refuses', () => {
  const { fx, state, ids } = threeClips();
  const locked = setTrackFlags(state, fx.videoTrackId, { locked: true });
  const result = applyBulkProperty(locked, ids, 'opacity', 0.4);
  assert.equal(result.applied, 1); // only the upper-track clip
  assert.equal(result.skippedLocked, 2);
  assert.equal(clipOf(result.state, ids[2]!).opacity, 0.4);
  assert.equal(clipOf(result.state, ids[0]!).opacity, 1);
  const allLocked = setTrackFlags(locked, fx.videoTrack2Id, { locked: true });
  assert.throws(() => applyBulkProperty(allLocked, ids, 'opacity', 0.4),
    /مقفلة/);
});

test('bulk59: speed bulk is atomic on overlap', () => {
  const { state, ids } = threeClips();
  // Slowing the first two adjacent clips would overlap each other.
  assert.throws(() => applyBulkProperty(state, ids, 'speed', 0.5),
    /يتداخل/);
  const faster = applyBulkProperty(state, ids, 'speed', 2);
  assert.equal(faster.applied, 3);
  assert.equal(clipDurationFrames(clipOf(faster.state, ids[0]!)), 45);
});

test('bulk59: copy properties from first to rest', () => {
  const { state, ids } = threeClips();
  let changed = updateClipProps(state, ids[0]!, {
    opacity: 0.3, transform: { scale: 1.5, rotation: 10 },
    audio: { gainDb: -9 }, muted: true,
  });
  changed = updateClipProps(changed, ids[0]!, {
    grade: { ...clipOf(changed, ids[0]!).grade, brightness: 0.2 },
  });
  const result = copyPropsToSelection59(changed, ids);
  assert.equal(result.applied, 2);
  for (const id of ids.slice(1)) {
    const clip = clipOf(result.state, id);
    assert.equal(clip.opacity, 0.3);
    assert.equal(clip.transform.scale, 1.5);
    assert.equal(clip.transform.rotation, 10);
    assert.equal(clip.audio.gainDb, -9);
    assert.equal(clip.muted, true);
    assert.equal(clip.grade.brightness, 0.2);
  }
});

test('bulk59: library patch (effect/transition style) applies to all applicable', () => {
  const { state, ids } = threeClips();
  const result = applyBulkClipPatch59(state, ids, () => ({
    transitionIn: { type: 'cross-dissolve', durationFrames: 12, direction: 'right' },
  }));
  assert.equal(result.applied, 3);
  for (const id of ids) {
    assert.equal(clipOf(result.state, id).transitionIn?.durationFrames, 12);
  }
});

test('bulk59: group move in time and across layers', () => {
  const { fx, state, ids } = threeClips();
  const moved = moveSelection59(state, ids, 30, 0);
  assert.equal(moved.applied, 3);
  assert.equal(clipOf(moved.state, ids[0]!).startFrame, 30);
  assert.equal(clipOf(moved.state, ids[1]!).startFrame, 120);
  // Layer up: lower-track clips go to upper track (but upper clip would
  // leave the track stack / collide) — use only lower two, shifted in
  // time first so they do not overlap the upper clip.
  const shifted = moveSelection59(state, [ids[0]!, ids[1]!], 200, 0).state;
  const up = moveSelection59(shifted, [ids[0]!, ids[1]!], 0, -1);
  const seq = activeSequence(up.state);
  const upper = seq.tracks.find((t) => t.id === fx.videoTrack2Id)!;
  assert.ok(upper.clips.some((c) => c.id === ids[0]));
  assert.ok(upper.clips.some((c) => c.id === ids[1]));
  // Moving the topmost clip up refuses atomically.
  assert.throws(() => moveSelection59(state, [ids[2]!], 0, -1), /لا يمكن نقل|لا مسار/);
  // Locked excluded from time move.
  const locked = setTrackFlags(state, fx.videoTrackId, { locked: true });
  const partial = moveSelection59(locked, ids, 10, 0);
  assert.equal(partial.applied, 1);
  assert.equal(partial.skippedLocked, 2);
});

test('bulk59: bulk trim end/start, atomic on overlap', () => {
  const { state, ids } = threeClips();
  const trimmed = trimSelection59(state, ids, 'end', -30);
  assert.equal(trimmed.applied, 3);
  for (const id of ids) {
    assert.equal(clipDurationFrames(clipOf(trimmed.state, id)), 60);
  }
  const startTrim = trimSelection59(state, [ids[2]!], 'start', 15);
  assert.equal(clipOf(startTrim.state, ids[2]!).startFrame, 15);
  assert.equal(clipDurationFrames(clipOf(startTrim.state, ids[2]!)), 75);
  // Extending the first clip's end into the second refuses everything.
  assert.throws(() => trimSelection59(state, ids, 'end', 30), /يتداخل/);
});

test('bulk59: bulk split at playhead selects all pieces', () => {
  const { state, ids } = threeClips();
  const result = splitSelection59(state, ids, 45);
  // Clips a [0,90) and c [0,90) cross 45; b [90,180) does not.
  assert.equal(result.applied, 2);
  assert.equal(result.skippedInapplicable, 1);
  assert.equal(result.state.session.selection.length, 4);
  const seq = activeSequence(result.state);
  assert.equal(seq.tracks.flatMap((t) => t.clips).length, 5);
  assert.throws(() => splitSelection59(state, ids, 500), /يعبر المؤشر/);
});

test('bulk59: grade fields + enabled/muted toggles', () => {
  const { state, ids } = threeClips();
  let next = applyBulkProperty(state, ids, 'brightness', 0.15).state;
  next = applyBulkProperty(next, ids, 'enabled', false).state;
  next = applyBulkProperty(next, ids, 'muted', true).state;
  for (const id of ids) {
    const clip = clipOf(next, id);
    assert.equal(clip.grade.brightness, 0.15);
    assert.equal(clip.adjustment.brightness, 0.15);
    assert.equal(clip.enabled, false);
    assert.equal(clip.muted, true);
  }
  const summary = bulkSummary(next, ids, 'enabled');
  assert.equal(summary.value, false);
  assert.equal(summary.mixed, false);
});

test('bulk59: addClip sanity for audio-track clip opacity inapplicable', () => {
  const fx = makeFixture();
  const audio = addClip(fx.state, {
    trackId: fx.audioTrackId, kind: 'media', name: 'صوت',
    mediaId: fx.audioAsset.id, startFrame: 0, sourceIn: 0, sourceOut: 90,
  });
  const summary = bulkSummary(audio.state, [audio.clipId], 'opacity');
  assert.equal(summary.applicable, 0);
  const gain = bulkSummary(audio.state, [audio.clipId], 'gainDb');
  assert.equal(gain.applicable, 1);
});
