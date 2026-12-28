import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeSequence, clone, defaultTrackAudio, newId, type EditorState,
} from '../src/core/model.js';
import { collectAudioSegments, evaluateScene } from '../src/core/scene.js';
import {
  addAssetToTimeline, addClip, addElementClip, bladeAt, CommandError,
  duplicateClips, moveClips, mutateProject51, removeClips, removeRangesFromTrack,
  removeTrack, setClipEnabled, setClipKeyframes, setClipTransition, setTrackAudio,
  setTrackFlags, slideClip, slipClip, splitClip, trimClip, updateClipProps,
} from '../src/core/timeline.js';
import {
  closeTrackGaps51, createCompoundClip51, moveTrack51, pasteClips51,
  reorderTrack51, serializeClips51, Tools51Error, updateTrack51,
} from '../src/core/tools51.js';
import { addMediaClip, clipOf, makeFixture, type Fixture } from './helpers.js';

/** Assert fn throws a TRACK_LOCKED error (either error class) with Arabic text. */
function assertLocked(fn: () => unknown, label: string): void {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof CommandError || err instanceof Tools51Error,
      `${label}: expected CommandError/Tools51Error, got ${String(err)}`);
    assert.equal((err as CommandError).code, 'TRACK_LOCKED', label);
    assert.match((err as Error).message, /مقفل/, label);
    return true;
  }, label);
}

interface LockedFixture { fx: Fixture; state: EditorState; clipId: string; otherClipId: string; }

/** Clip [0,90) on the lower video track (locked), clip [0,90) on the upper. */
function lockedFixture(): LockedFixture {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  const b = addMediaClip(fx, a.state, 0, 0, 90, fx.videoTrack2Id);
  const state = setTrackFlags(b.state, fx.videoTrackId, { locked: true });
  return { fx, state, clipId: a.clipId, otherClipId: b.clipId };
}

test('lock59: delete/trim/move/split/props on a locked track are rejected', () => {
  const { fx, state, clipId, otherClipId } = lockedFixture();
  const before = clone(state.project);
  assertLocked(() => removeClips(state, [clipId]), 'remove');
  assertLocked(() => removeClips(state, [clipId], true), 'ripple remove');
  assertLocked(() => trimClip(state, clipId, 'end', -10), 'trim end');
  assertLocked(() => trimClip(state, clipId, 'start', 10), 'trim start');
  assertLocked(() => trimClip(state, clipId, 'end', -10, 'ripple'), 'ripple trim');
  assertLocked(() => trimClip(state, clipId, 'end', -10, 'roll'), 'roll trim');
  assertLocked(() => slipClip(state, clipId, 5), 'slip');
  assertLocked(() => slideClip(state, clipId, 5), 'slide');
  assertLocked(() => moveClips(state, [clipId], 10), 'move within locked');
  assertLocked(() => moveClips(state, [clipId], 200, fx.videoTrack2Id), 'move out of locked');
  assertLocked(() => moveClips(state, [otherClipId], 200, fx.videoTrackId), 'move into locked');
  assertLocked(() => splitClip(state, clipId, 45), 'split');
  assertLocked(() => duplicateClips(state, [clipId]), 'duplicate');
  assertLocked(() => updateClipProps(state, clipId, { opacity: 0.5 }), 'opacity');
  assertLocked(() => updateClipProps(state, clipId, { startFrame: 200 }), 'startFrame patch');
  assertLocked(() => updateClipProps(state, clipId, { name: 'جديد' }), 'rename clip');
  assertLocked(() => updateClipProps(state, clipId, { muted: true }), 'mute clip');
  assertLocked(() => setClipEnabled(state, clipId, false), 'disable clip');
  assertLocked(() => setClipKeyframes(state, clipId, null), 'keyframes');
  assertLocked(() => setClipTransition(state, clipId, null), 'transition');
  assertLocked(() => addClip(state, {
    trackId: fx.videoTrackId, kind: 'media', name: 'x', mediaId: fx.asset.id,
    startFrame: 200, sourceOut: 30,
  }), 'add onto locked');
  assertLocked(() => removeRangesFromTrack(state, fx.videoTrackId,
    [{ startFrame: 10, endFrame: 20 }]), 'silence removal');
  assert.deepEqual(state.project, before, 'rejected commands leave state untouched');
});

test('lock59: generic mutateProject51 cannot bypass the lock', () => {
  const { fx, state, clipId } = lockedFixture();
  // Align/distribute-style direct edit of a locked clip.
  assertLocked(() => mutateProject51(state, (draft) => {
    const clip = activeSequence(draft).tracks
      .find((t) => t.id === fx.videoTrackId)!.clips[0]!;
    clip.transform.x = 120;
  }), 'direct transform edit');
  // Deleting the locked track wholesale.
  assertLocked(() => mutateProject51(state, (draft) => {
    const seq = activeSequence(draft);
    seq.tracks = seq.tracks.filter((t) => t.id !== fx.videoTrackId);
  }), 'delete locked track via mutate');
  // Unlock + edit inside ONE mutation is still editing a locked track.
  assertLocked(() => mutateProject51(state, (draft) => {
    const track = activeSequence(draft).tracks.find((t) => t.id === fx.videoTrackId)!;
    track.locked = false;
    track.clips[0]!.startFrame = 300;
  }), 'unlock+edit in one mutation');
  // Head-only change through the generic path is fine.
  const resized = mutateProject51(state, (draft) => {
    activeSequence(draft).tracks.find((t) => t.id === fx.videoTrackId)!.height = 44;
  });
  assert.equal(activeSequence(resized).tracks
    .find((t) => t.id === fx.videoTrackId)!.height, 44);
  assert.equal(clipOf(state, clipId).startFrame, 0);
});

test('lock59: head controls work on a locked track; unlock restores editing', () => {
  const { fx, state, clipId } = lockedFixture();
  let s = setTrackFlags(state, fx.videoTrackId, { muted: true });
  s = setTrackFlags(s, fx.videoTrackId, { hidden: true, name: 'رئيسي', height: 48 });
  s = setTrackFlags(s, fx.videoTrackId, { color: '#ff0000' });
  s = setTrackAudio(s, fx.videoTrackId, { ...defaultTrackAudio(), gainDb: -6 });
  const track = activeSequence(s).tracks.find((t) => t.id === fx.videoTrackId)!;
  assert.equal(track.locked, true);
  assert.equal(track.muted, true);
  assert.equal(track.hidden, true);
  assert.equal(track.name, 'رئيسي');
  assert.equal(track.height, 48);
  assert.equal(track.audioMix.gainDb, -6);
  // tools51 head patch agrees.
  const patched = updateTrack51(activeSequence(s), fx.videoTrackId, { name: 'V-main' });
  assert.equal(patched.tracks.find((t) => t.id === fx.videoTrackId)!.name, 'V-main');
  // Content still protected until unlock, then everything works again.
  assertLocked(() => removeClips(s, [clipId]), 'still locked after head changes');
  const unlocked = setTrackFlags(s, fx.videoTrackId, { locked: false });
  const moved = moveClips(unlocked, [clipId], 10);
  assert.equal(clipOf(moved, clipId).startFrame, 10);
  const split = splitClip(unlocked, clipId, 45);
  assert.ok(split.rightClipId);
});

test('lock59: empty locked track cannot be removed; blade skips locked clips', () => {
  const { fx, state, clipId, otherClipId } = lockedFixture();
  const emptyLocked = setTrackFlags(state, fx.audioTrackId, { locked: true });
  assertLocked(() => removeTrack(emptyLocked, fx.audioTrackId), 'remove empty locked track');
  // Blade splits the unlocked clip crossing the frame, leaves locked intact.
  const bladed = bladeAt(state, 45);
  const seq = activeSequence(bladed);
  assert.equal(seq.tracks.find((t) => t.id === fx.videoTrackId)!.clips.length, 1);
  assert.equal(seq.tracks.find((t) => t.id === fx.videoTrack2Id)!.clips.length, 2);
  assert.equal(clipOf(bladed, clipId).sourceOut, 90);
  assert.ok(otherClipId);
  // Blade with only the locked clip selected: nothing to split.
  const selected = clone(state);
  selected.session.selection = [clipId];
  assert.throws(() => bladeAt(selected, 45, true), /لا مقطع/);
});

test('lock59: add-asset/element with every video track locked reports TRACK_LOCKED', () => {
  const { fx, state } = lockedFixture();
  const allLocked = setTrackFlags(state, fx.videoTrack2Id, { locked: true });
  assertLocked(() => addAssetToTimeline(allLocked, fx.asset.id, 300), 'add asset, all locked');
  assertLocked(() => addElementClip(allLocked, {
    kind: 'text', name: 'عنوان', text: 'مرحبا', sourceOut: 60, atFrame: 300,
  }), 'add element, all locked');
  // With one unlocked track the asset lands there, never on the locked one.
  const added = addAssetToTimeline(state, fx.asset.id, 300);
  assert.equal(clipOf(added.state, added.clipId).trackId, fx.videoTrack2Id);
});

test('lock59: paste/compound/reorder/gap-close respect the lock with TRACK_LOCKED', () => {
  const { fx, state, clipId, otherClipId } = lockedFixture();
  const seq = activeSequence(state);
  // Copying FROM a locked track is read-only and allowed…
  const payload = serializeClips51(seq, [clipId]);
  // …but pasting onto the locked track (same index) is rejected.
  assertLocked(() => pasteClips51(state.project, seq.id, payload, { atFrame: 300 }),
    'paste onto locked');
  assertLocked(() => createCompoundClip51(state.project, seq.id, [clipId]),
    'compound from locked');
  assertLocked(() => createCompoundClip51(state.project, seq.id, [otherClipId],
    { targetTrackId: fx.videoTrackId }), 'compound onto locked target');
  assertLocked(() => closeTrackGaps51(seq, fx.videoTrackId), 'gap close locked');
  // Reorder: locked track cannot move, nor be jumped over by its neighbour.
  assertLocked(() => moveTrack51(seq, fx.videoTrackId, 'up'), 'move locked track up');
  assertLocked(() => moveTrack51(seq, fx.videoTrack2Id, 'down'), 'jump over locked track');
  const idx = seq.tracks.findIndex((t) => t.id === fx.videoTrackId);
  assertLocked(() => reorderTrack51(seq, fx.videoTrackId, idx - 1), 'reorder locked');
  // No-op reorder of the locked track stays a no-op.
  assert.equal(reorderTrack51(seq, fx.videoTrackId, idx).tracks[idx]!.id, fx.videoTrackId);
});

test('lock59: muted/hidden tracks are honoured in preview scene and export audio', () => {
  const fx = makeFixture();
  fx.asset.probe.audioCodec = 'aac';
  fx.asset.probe.channels = 2;
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  const seqId = a.state.project.activeSequenceId;
  const base = evaluateScene(a.state.project, seqId, 10);
  assert.equal(base.layers.length, 1);
  assert.equal(base.audioLayers.length, 1);
  assert.equal(collectAudioSegments(a.state.project, seqId, 0, 90).length, 1);

  // Hidden: no visual layer, audio still plays (visual-only flag).
  const hidden = setTrackFlags(a.state, fx.videoTrackId, { hidden: true });
  const hiddenScene = evaluateScene(hidden.project, seqId, 10);
  assert.equal(hiddenScene.layers.length, 0, 'hidden track not painted');
  assert.equal(hiddenScene.audioLayers.length, 1, 'hidden track audio still audible');
  assert.equal(collectAudioSegments(hidden.project, seqId, 0, 90).length, 1);

  // Muted: visual stays, audio gone from preview AND export segments.
  const muted = setTrackFlags(a.state, fx.videoTrackId, { muted: true });
  const mutedScene = evaluateScene(muted.project, seqId, 10);
  assert.equal(mutedScene.layers.length, 1, 'muted track still painted');
  assert.equal(mutedScene.audioLayers.length, 0, 'muted track silent in preview');
  assert.equal(collectAudioSegments(muted.project, seqId, 0, 90).length, 0,
    'muted track excluded from export audio');

  // Hidden adjustment track applies nothing.
  const adj = addClip(a.state, {
    trackId: fx.adjustmentTrackId, kind: 'adjustment', name: 'لون',
    startFrame: 0, sourceOut: 90,
  });
  const adjHidden = setTrackFlags(adj.state, fx.adjustmentTrackId, { hidden: true });
  assert.equal(evaluateScene(adjHidden.project, seqId, 10).layers
    .filter((l) => l.kind === 'adjustment').length, 0);
  assert.equal(evaluateScene(adj.state.project, seqId, 10).layers
    .filter((l) => l.kind === 'adjustment').length, 1);
  assert.ok(newId());
});
