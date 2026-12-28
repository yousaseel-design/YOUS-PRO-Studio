import assert from 'node:assert/strict';
import { defaultColorGrade } from '../src/core/color.js';
import { test } from 'node:test';
import { clipDurationFrames, clipEndFrame, clone, makeProject } from '../src/core/model.js';
import { validateProject, ValidationError } from '../src/core/validate.js';
import {
  addAssetToTimeline, addClip, addMarker, addTrack, bladeAt, buildEdgeIndex, CommandError,
  duplicateClips, EditorStore, moveClips, pxToFrame, frameToPx, removeClips, removeTrack,
  setTrackFlags, slideClip, slipClip, snapFrame, splitClip, trimClip, updateClipProps, zoomAround,
} from '../src/core/timeline.js';
import { addMediaClip, clipOf, makeAsset, makeFixture } from './helpers.js';

test('schema: valid project round-trips through validation', () => {
  const p = makeProject('مشروع');
  const v = validateProject(clone(p));
  assert.equal(v.id, p.id);
  assert.equal(v.schemaVersion, 8);
});

test('schema: rejects unknown keys, bad uuid, non-finite, bad fps, wrong version', () => {
  const base = makeProject();
  const cases: [string, (p: Record<string, unknown>) => void][] = [
    ['unknown key', (p) => { p.evil = 1; }],
    ['proto key', (p) => { Object.defineProperty(p, '__proto__', { value: {}, enumerable: true }); }],
    ['bad uuid', (p) => { p.id = 'not-a-uuid'; }],
    ['wrong version', (p) => { p.schemaVersion = 99; }],
    ['fps zero den', (p) => { (p.sequences as Record<string, unknown>[])[0]!.fps = { num: 30, den: 0 }; }],
    ['fps float frames', (p) => { (p.sequences as Record<string, unknown>[])[0]!.fps = { num: 29.97, den: 1 }; }],
    ['missing sequence ref', (p) => { p.activeSequenceId = '123e4567-e89b-42d3-a456-426614174000'; }],
    ['no sequences', (p) => { p.sequences = []; }],
  ];
  for (const [name, mutateFn] of cases) {
    const p = clone(base) as unknown as Record<string, unknown>;
    mutateFn(p);
    assert.throws(() => validateProject(p), ValidationError, name);
  }
  const nan = clone(base);
  nan.sequences[0]!.width = Number.NaN;
  assert.throws(() => validateProject(nan), ValidationError);
  const inf = clone(base);
  inf.sequences[0]!.tracks[0]!.height = Number.POSITIVE_INFINITY;
  assert.throws(() => validateProject(inf), ValidationError);
});

test('schema: rejects overlapping clips, broken media ref, duplicate ids, nested cycle', () => {
  const fx = makeFixture();
  let s = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const overlap = clone(s.project);
  const track = overlap.sequences[0]!.tracks.find((t) => t.id === fx.videoTrackId)!;
  const dup = clone(track.clips[0]!);
  dup.id = '123e4567-e89b-42d3-a456-426614174001';
  dup.startFrame = 10;
  track.clips.push(dup);
  assert.throws(() => validateProject(overlap), /overlap/);

  const broken = clone(s.project);
  broken.sequences[0]!.tracks.find((t) => t.id === fx.videoTrackId)!.clips[0]!.mediaId =
    '123e4567-e89b-42d3-a456-426614174002';
  assert.throws(() => validateProject(broken), /missing media/);

  // Nested cycle: seq A contains seq B, B contains A.
  const cyc = makeProject();
  const seqB = clone(cyc.sequences[0]!);
  seqB.id = '123e4567-e89b-42d3-a456-426614174003';
  seqB.name = 'B';
  for (const t of seqB.tracks) t.id = crypto.randomUUID();
  cyc.sequences.push(seqB);
  const mkNested = (seqIdx: number, target: string, clipId: string) => {
    const track = cyc.sequences[seqIdx]!.tracks.find((t) => t.kind === 'video')!;
    track.clips.push({
      id: clipId, kind: 'sequence', name: 'nested', trackId: track.id, sequenceId: target,
      startFrame: 0, sourceIn: 0, sourceOut: 30, speed: 1,
      transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
      blendMode: 'normal', muted: false, adjustment: { brightness: 0, contrast: 1, saturation: 1 },
      audio: { gainDb: 0, pan: 0 }, grade: defaultColorGrade(),
    });
  };
  mkNested(0, seqB.id, '123e4567-e89b-42d3-a456-426614174004');
  mkNested(1, cyc.sequences[0]!.id, '123e4567-e89b-42d3-a456-426614174005');
  assert.throws(() => validateProject(cyc), /cycle/);
  void s;
});

test('add/move/duplicate/remove clips with overlap and lock enforcement', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  assert.equal(clipDurationFrames(clipOf(a.state, a.clipId)), 90);
  assert.throws(() => addMediaClip(fx, a.state, 45, 0, 90), CommandError); // overlap
  const b = addMediaClip(fx, a.state, 90, 90, 180);
  // Move b right then back; move into a must fail.
  const moved = moveClips(b.state, [b.clipId], 60);
  assert.equal(clipOf(moved, b.clipId).startFrame, 150);
  assert.throws(() => moveClips(moved, [b.clipId], -120), CommandError);
  assert.throws(() => moveClips(moved, [a.clipId], -10), CommandError); // before zero
  // Move between video tracks.
  const movedTrack = moveClips(moved, [b.clipId], 0, fx.videoTrack2Id);
  assert.equal(clipOf(movedTrack, b.clipId).trackId, fx.videoTrack2Id);
  // Incompatible: video clip to audio track is allowed (has audio), image to audio is not.
  const img = makeAsset({ name: 'pic.png', kind: 'image', probe: { width: 100, height: 100 } });
  const withImg = clone(movedTrack);
  withImg.project.mediaPool.push(img);
  assert.throws(
    () => addClip(withImg, { trackId: fx.audioTrackId, kind: 'media', name: 'pic', mediaId: img.id, startFrame: 0, sourceOut: 30 }),
    CommandError,
  );
  // Duplicate lands after original / in free slot.
  const dup = duplicateClips(movedTrack, [a.clipId]);
  assert.equal(clipOf(dup.state, dup.clipIds[0]!).startFrame, 90);
  // Remove + ripple remove shifts following clips.
  const c = addMediaClip(fx, b.state, 180, 180, 270);
  const rippled = removeClips(c.state, [a.clipId], true);
  assert.equal(clipOf(rippled, b.clipId).startFrame, 0);
  assert.equal(clipOf(rippled, c.clipId).startFrame, 90);
  const plain = removeClips(c.state, [a.clipId]);
  assert.equal(clipOf(plain, b.clipId).startFrame, 90);
  // Locked track rejects add/move/remove/trim at command layer.
  const locked = setTrackFlags(c.state, fx.videoTrackId, { locked: true });
  assert.throws(() => addMediaClip(fx, locked, 300, 0, 30), /مقفل/);
  assert.throws(() => moveClips(locked, [b.clipId], 10), /مقفل/);
  assert.throws(() => removeClips(locked, [b.clipId]), /مقفل/);
  assert.throws(() => trimClip(locked, b.clipId, 'end', -10), /مقفل/);
  assert.throws(() => updateClipProps(locked, b.clipId, { opacity: 0.5 }), /مقفل/);
});

test('trim normal/ripple/roll preserve invariants and source bounds', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 100, 190); // 90f
  const b = addMediaClip(fx, a.state, 90, 200, 290);
  const c = addMediaClip(fx, b.state, 180, 300, 390);

  // Normal trim start: start moves, sourceIn moves, duration shrinks.
  let s = trimClip(c.state, b.clipId, 'start', 30);
  assert.equal(clipOf(s, b.clipId).startFrame, 120);
  assert.equal(clipOf(s, b.clipId).sourceIn, 230);
  assert.equal(clipDurationFrames(clipOf(s, b.clipId)), 60);
  // Normal trim end into neighbour fails.
  assert.throws(() => trimClip(c.state, a.clipId, 'end', 10), CommandError);
  // Source bounds: cannot trim start before source 0.
  const d = addMediaClip(fx, fx.state, 0, 10, 100);
  assert.throws(() => trimClip(d.state, d.clipId, 'start', -20), CommandError);
  // Cannot extend end beyond media duration (1800 source frames).
  const e = addMediaClip(fx, fx.state, 0, 1700, 1790);
  assert.throws(() => trimClip(e.state, e.clipId, 'end', 30), CommandError);

  // Ripple trim end of a by -30: b and c shift left 30, a start anchored.
  s = trimClip(c.state, a.clipId, 'end', -30, 'ripple');
  assert.equal(clipDurationFrames(clipOf(s, a.clipId)), 60);
  assert.equal(clipOf(s, b.clipId).startFrame, 60);
  assert.equal(clipOf(s, c.clipId).startFrame, 150);
  // Ripple trim start of b by +30: b start anchored at 90, content trimmed, c shifts left.
  s = trimClip(c.state, b.clipId, 'start', 30, 'ripple');
  assert.equal(clipOf(s, b.clipId).startFrame, 90);
  assert.equal(clipOf(s, b.clipId).sourceIn, 230);
  assert.equal(clipDurationFrames(clipOf(s, b.clipId)), 60);
  assert.equal(clipOf(s, c.clipId).startFrame, 150);

  // Roll boundary a|b by +20: a grows, b shrinks from head, total unchanged.
  s = trimClip(c.state, a.clipId, 'end', 20, 'roll');
  assert.equal(clipDurationFrames(clipOf(s, a.clipId)), 110);
  assert.equal(clipOf(s, b.clipId).startFrame, 110);
  assert.equal(clipOf(s, b.clipId).sourceIn, 220);
  assert.equal(clipDurationFrames(clipOf(s, b.clipId)), 70);
  assert.equal(clipEndFrame(clipOf(s, b.clipId)), 180);
  // Roll without adjacent neighbour fails.
  const gap = moveClips(c.state, [c.clipId], 100);
  assert.throws(() => trimClip(gap, b.clipId, 'end', 10, 'roll'), CommandError);
});

test('slip and slide', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 100, 190);
  const b = addMediaClip(fx, a.state, 90, 200, 290);
  const c = addMediaClip(fx, b.state, 180, 300, 390);
  // Slip b by +15: timeline unchanged, source window shifts.
  let s = slipClip(c.state, b.clipId, 15);
  assert.equal(clipOf(s, b.clipId).startFrame, 90);
  assert.equal(clipOf(s, b.clipId).sourceIn, 215);
  assert.equal(clipOf(s, b.clipId).sourceOut, 305);
  assert.throws(() => slipClip(c.state, b.clipId, -250), CommandError);
  // Slide b by +20: a grows by 20, c head trims 20, b duration/source unchanged.
  s = slideClip(c.state, b.clipId, 20);
  assert.equal(clipOf(s, b.clipId).startFrame, 110);
  assert.equal(clipOf(s, b.clipId).sourceIn, 200);
  assert.equal(clipDurationFrames(clipOf(s, a.clipId)), 110);
  assert.equal(clipOf(s, c.clipId).startFrame, 200);
  assert.equal(clipOf(s, c.clipId).sourceIn, 320);
  assert.equal(clipDurationFrames(clipOf(s, c.clipId)), 70);
});

test('split and blade preserve source continuity, speed-aware', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 100, 280, fx.videoTrackId, 2); // 90 timeline frames
  const split = splitClip(a.state, a.clipId, 30);
  const left = clipOf(split.state, a.clipId);
  const right = clipOf(split.state, split.rightClipId);
  assert.equal(left.sourceOut, 160); // 100 + 30*2
  assert.equal(right.sourceIn, 160);
  assert.equal(right.startFrame, 30);
  assert.equal(clipEndFrame(right), 90);
  assert.throws(() => splitClip(a.state, a.clipId, 0), CommandError);
  assert.throws(() => splitClip(a.state, a.clipId, 90), CommandError);
  // Blade across tracks.
  const aud = addClip(a.state, {
    trackId: fx.audioTrackId, kind: 'media', name: 'voice', mediaId: fx.audioAsset.id,
    startFrame: 0, sourceIn: 0, sourceOut: 120,
  });
  const bladed = bladeAt(aud.state, 45);
  const seq = bladed.project.sequences[0]!;
  const total = seq.tracks.reduce((n, t) => n + t.clips.length, 0);
  assert.equal(total, 4);
});

test('speed, inspector patch, adjustment and caption clips', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 0, 0, 180, fx.videoTrackId, 2);
  assert.equal(clipDurationFrames(clipOf(a.state, a.clipId)), 90);
  // addClip puts schema-2 defaults.
  assert.equal(clipOf(a.state, a.clipId).blendMode, 'normal');
  assert.equal(clipOf(a.state, a.clipId).muted, false);
  assert.deepEqual(clipOf(a.state, a.clipId).adjustment, { brightness: 0, contrast: 1, saturation: 1 });
  let s = updateClipProps(a.state, a.clipId, {
    opacity: 0.5, speed: 1, transform: { x: 10, scale: 1.5 }, audio: { gainDb: -6, pan: 0.5 },
    blendMode: 'multiply', muted: true, adjustment: { brightness: 0.2 },
  });
  assert.equal(clipOf(s, a.clipId).blendMode, 'multiply');
  assert.equal(clipOf(s, a.clipId).muted, true);
  // Partial adjustment patch keeps the other channels.
  assert.deepEqual(clipOf(s, a.clipId).adjustment, { brightness: 0.2, contrast: 1, saturation: 1 });
  assert.throws(() => updateClipProps(s, a.clipId, { adjustment: { contrast: 3 } }), ValidationError);
  assert.throws(() => updateClipProps(s, a.clipId, { adjustment: { brightness: -2 } }), ValidationError);
  assert.equal(clipDurationFrames(clipOf(s, a.clipId)), 180);
  assert.equal(clipOf(s, a.clipId).transform.x, 10);
  assert.throws(() => updateClipProps(s, a.clipId, { opacity: 2 }), ValidationError);
  assert.throws(() => updateClipProps(s, a.clipId, { speed: Number.NaN }), ValidationError);
  const adj = addClip(s, { trackId: fx.adjustmentTrackId, kind: 'adjustment', name: 'تعديل لوني', startFrame: 0, sourceOut: 90 });
  s = adj.state;
  const cap = addClip(s, { trackId: fx.captionTrackId, kind: 'caption', name: 'كابشن', startFrame: 0, sourceOut: 60, text: 'مرحباً بالعالم' });
  assert.equal(clipOf(cap.state, cap.clipId).text, 'مرحباً بالعالم');
  assert.throws(
    () => addClip(cap.state, { trackId: fx.videoTrackId, kind: 'caption', name: 'x', startFrame: 300, sourceOut: 330 }),
    CommandError,
  );
});

test('addAssetToTimeline places at playhead / free slot, rejects unsupported', () => {
  const fx = makeFixture();
  const first = addAssetToTimeline(fx.state, fx.asset.id);
  assert.equal(clipOf(first.state, first.clipId).startFrame, 0);
  assert.equal(clipDurationFrames(clipOf(first.state, first.clipId)), 1800);
  const second = addAssetToTimeline(first.state, fx.audioAsset.id);
  assert.equal(clipOf(second.state, second.clipId).trackId, fx.audioTrackId);
  const bad = makeAsset({ name: 'x.xyz', state: 'unsupported' });
  const st = clone(fx.state);
  st.project.mediaPool.push(bad);
  assert.throws(() => addAssetToTimeline(st, bad.id), CommandError);
});

test('tracks: add/remove/flags/markers', () => {
  const fx = makeFixture();
  // Default stack is top-to-bottom: caption, adjustment, V2, V1, A1, A2.
  assert.deepEqual(
    fx.state.project.sequences[0]!.tracks.map((t) => `${t.kind}:${t.name}`),
    ['caption:ترجمة', 'adjustment:تعديل', 'video:V2', 'video:V1', 'audio:A1', 'audio:A2'],
  );
  const added = addTrack(fx.state, 'video');
  const seq = added.state.project.sequences[0]!;
  assert.equal(seq.tracks[0]!.id, added.trackId); // video stacks on top
  // adjustment/caption also stack on top; audio goes to the very bottom.
  for (const kind of ['adjustment', 'caption'] as const) {
    const r = addTrack(fx.state, kind);
    assert.equal(r.state.project.sequences[0]!.tracks[0]!.id, r.trackId, kind);
  }
  const addedAudio = addTrack(fx.state, 'audio');
  const audioTracks = addedAudio.state.project.sequences[0]!.tracks;
  assert.equal(audioTracks[audioTracks.length - 1]!.id, addedAudio.trackId);
  const removed = removeTrack(added.state, added.trackId);
  assert.equal(removed.project.sequences[0]!.tracks.length, fx.state.project.sequences[0]!.tracks.length);
  const a = addMediaClip(fx, fx.state, 0, 0, 90);
  assert.throws(() => removeTrack(a.state, fx.videoTrackId), CommandError); // not empty
  const flagged = setTrackFlags(a.state, fx.videoTrackId, { muted: true, hidden: true, name: 'رئيسي' });
  const track = flagged.project.sequences[0]!.tracks.find((t) => t.id === fx.videoTrackId)!;
  assert.equal(track.muted, true);
  assert.equal(track.name, 'رئيسي');
  const marked = addMarker(flagged, 45, 'بداية');
  assert.equal(marked.project.sequences[0]!.markers[0]!.frame, 45);
});

test('undo/redo, coalescing, drag transaction = one history entry, dirty tracking', () => {
  const fx = makeFixture();
  const store = new EditorStore(fx.state);
  assert.equal(store.dirty, false);
  let clipId = '';
  store.execute('إضافة مقطع', (s) => {
    const r = addMediaClip(fx, s, 0, 0, 90);
    clipId = r.clipId;
    return r.state;
  });
  assert.equal(store.dirty, true);
  store.markSaved();
  assert.equal(store.dirty, false);
  store.execute('نقل', (s) => moveClips(s, [clipId], 30));
  assert.equal(clipOf(store.state, clipId).startFrame, 30);
  assert.equal(store.undo(), true);
  assert.equal(clipOf(store.state, clipId).startFrame, 0);
  // Selection restored from history snapshot.
  assert.deepEqual(store.state.session.selection, [clipId]);
  assert.equal(store.redo(), true);
  assert.equal(clipOf(store.state, clipId).startFrame, 30);
  // Failed command leaves state and history untouched.
  const before = store.state;
  assert.throws(() => store.execute('فاشل', (s) => moveClips(s, [clipId], -1000)), CommandError);
  assert.equal(store.state, before);
  // Coalesced inspector edits = one undo step.
  store.execute('شفافية', (s) => updateClipProps(s, clipId, { opacity: 0.9 }), 'opacity');
  store.execute('شفافية', (s) => updateClipProps(s, clipId, { opacity: 0.8 }), 'opacity');
  store.execute('شفافية', (s) => updateClipProps(s, clipId, { opacity: 0.7 }), 'opacity');
  assert.equal(store.undo(), true);
  assert.equal(clipOf(store.state, clipId).opacity, 1);
  // Drag transaction: many updates, one undo.
  store.beginTransaction('سحب');
  for (const delta of [10, 25, 40, 55]) {
    store.updateTransaction((s) => moveClips(s, [clipId], delta));
  }
  store.commitTransaction();
  assert.equal(clipOf(store.state, clipId).startFrame, 85);
  assert.equal(store.undo(), true);
  assert.equal(clipOf(store.state, clipId).startFrame, 30);
  // Cancel transaction restores.
  store.beginTransaction('سحب');
  store.updateTransaction((s) => moveClips(s, [clipId], 100));
  store.cancelTransaction();
  assert.equal(clipOf(store.state, clipId).startFrame, 30);
});

test('snap index and zoom math', () => {
  const fx = makeFixture();
  const a = addMediaClip(fx, fx.state, 100, 0, 90);
  const state = clone(a.state);
  state.session.playheadFrame = 500;
  state.session.inFrame = 50;
  state.session.outFrame = 400;
  const index = buildEdgeIndex(state);
  assert.deepEqual(index.edges, [0, 50, 100, 190, 400, 500]);
  assert.equal(snapFrame(103, index, 5).frame, 100);
  assert.equal(snapFrame(103, index, 2).snappedTo, null);
  assert.equal(snapFrame(497, index, 5).frame, 500);
  const excluded = buildEdgeIndex(state, new Set([a.clipId]));
  assert.deepEqual(excluded.edges, [0, 50, 400, 500]);
  // Zoom around anchor keeps anchored frame stationary.
  const ppf = 2, viewStart = 100, anchorPx = 300;
  const anchorFrame = pxToFrame(anchorPx, viewStart, ppf);
  const zoomed = zoomAround(viewStart, ppf, 2, anchorPx);
  assert.equal(zoomed.ppf, 4);
  assert.ok(Math.abs(pxToFrame(anchorPx, zoomed.viewStartFrame, zoomed.ppf) - anchorFrame) < 1e-9);
  assert.equal(frameToPx(anchorFrame, zoomed.viewStartFrame, zoomed.ppf), anchorPx);
  assert.equal(zoomAround(0, 40, 10, 0).ppf, 40); // clamped
});
