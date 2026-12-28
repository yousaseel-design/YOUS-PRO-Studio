import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  clone, defaultTextStyle, makeProject, makeSequence, makeTrack,
  type Clip, type Project, type Sequence,
} from '../src/core/model.js';
import { addClip } from '../src/core/timeline.js';
import { validateProject } from '../src/core/validate.js';
import { BUILTIN_TEMPLATES } from '../src/core/templates.js';
import {
  Tools51Error,
  assertSequenceGraphAcyclic51, buildOutputFfmpegArgs51, closeAllTrackGaps51,
  closeTrackGaps51, createCompoundClip51, defaultOutputSpec51,
  ensureOutputExtension51, filmstripCacheKey51, fontFamilyCss51,
  fontFamilyFromFileName51, inspectUserFont51, mergeUserTemplates51,
  moveTrack51, openCompoundClip51, outputExtension51, outputFormatForName51,
  outputMime51, parseClipboard51, pasteClips51, planCompoundClip51,
  planFilmstrip51, planPasteClips51, planThumbnailJobs51, planTrackReorder51,
  planVisibleThumbnails51, removeUserTemplate51, renameTrack51,
  reorderTrack51, selectAllClips51, selectClipsInPixelRect51,
  selectClipsInRect51, sequenceBreadcrumb51, serializeClips51,
  setTrackColor51, setTrackHeight51, stringifyClipboard51,
  timelineRectFromPoints51, updateTrack51, upsertUserTemplate51,
  userTemplateRecord51, validateOutputSpec51, validateUserFontRecord51,
  validateUserTemplates51, wouldCreateSequenceCycle51,
  type Sequence51, type ThumbnailRequest51,
} from '../src/core/tools51.js';
import { addMediaClip, clipOf, makeFixture } from './helpers.js';

function idGenFactory(start = 1000): () => string {
  let n = start;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}
function seqOf(project: Project): Sequence { return project.sequences[0]!; }
function allClips(seq: Sequence): Clip[] { return seq.tracks.flatMap((t) => t.clips); }

describe('tools51 clipboard', () => {
  test('copy/paste regenerates ids, offsets time, preserves parent relation', () => {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 0, 0, 90); state = a.state;
    const b = addClip(state, {
      trackId: fx.videoTrack2Id, kind: 'text', name: 'عنوان', text: 'مرحبا',
      textStyle: defaultTextStyle(), startFrame: 30, sourceIn: 0, sourceOut: 60,
    }); state = b.state;
    const seq = seqOf(state.project);
    const payload = serializeClips51(seq, [a.clipId, b.clipId], {
      parentByClipId: { [b.clipId]: a.clipId },
    });
    assert.equal(payload.originFrame, 0);
    const text = stringifyClipboard51(payload);
    const parsed = parseClipboard51(text);
    assert.equal(parsed.entries.length, 2);

    const before = clone(state.project);
    const result = pasteClips51(state.project, seq.id, text,
      { atFrame: 300 }, idGenFactory());
    assert.deepEqual(state.project, before, 'paste is pure');
    assert.equal(result.clipIds.length, 2);
    assert.ok(!result.clipIds.includes(a.clipId));
    assert.ok(!result.clipIds.includes(b.clipId));
    const pastedParent = clipOf({ project: result.project, session: state.session },
      result.idMap[a.clipId]!);
    const pastedChild = clipOf({ project: result.project, session: state.session },
      result.idMap[b.clipId]!);
    assert.equal(pastedParent.startFrame, 300);
    assert.equal(pastedChild.startFrame, 330);
    assert.equal(pastedChild.text, 'مرحبا');
    const childPlacement = result.placements.find(
      (p) => p.sourceClipId === b.clipId)!;
    assert.equal(childPlacement.parentClipId, result.idMap[a.clipId]);
    assert.equal(result.droppedParentRelations, 0);
    validateProject(result.project);
  });

  test('paste can retarget tracks and plan reports conflicts without throwing', () => {
    const fx = makeFixture();
    const a = addMediaClip(fx, fx.state, 0, 0, 60);
    const seq = seqOf(a.state.project);
    const payload = serializeClips51(seq, [a.clipId]);
    // V1 is index 3, V2 is index 2 in the default layout.
    const moved = pasteClips51(a.state.project, seq.id, payload,
      { atFrame: 120, targetTrackIndex: 2 }, idGenFactory());
    const pasted = allClips(seqOf(moved.project))
      .find((c) => c.id === moved.clipIds[0])!;
    assert.equal(pasted.trackId, fx.videoTrack2Id);
    assert.equal(pasted.startFrame, 120);

    const conflictPlan = planPasteClips51(a.state.project, seq.id, payload,
      { atFrame: 30 });
    assert.equal(conflictPlan.ok, false);
    assert.ok(conflictPlan.conflicts.some((c) => c.includes('يتداخل')));
    assert.throws(
      () => pasteClips51(a.state.project, seq.id, payload, { atFrame: 30 }),
      (err: unknown) => err instanceof Tools51Error && err.code === 'PASTE_CONFLICT',
    );
  });

  test('paste into a project missing the media is a conflict, not a crash', () => {
    const fx = makeFixture();
    const a = addMediaClip(fx, fx.state, 0, 0, 60);
    const payload = serializeClips51(seqOf(a.state.project), [a.clipId]);
    const other = makeProject('آخر');
    const plan = planPasteClips51(other, other.sequences[0]!.id, payload,
      { atFrame: 0 });
    assert.equal(plan.ok, false);
    assert.ok(plan.conflicts.some((c) => c.includes('غير موجود')));
  });

  test('external parent relation is dropped and counted', () => {
    const fx = makeFixture();
    const a = addMediaClip(fx, fx.state, 0, 0, 60);
    const seq = seqOf(a.state.project);
    const payload = serializeClips51(seq, [a.clipId], {
      parentByClipId: { [a.clipId]: '00000000-0000-4000-8000-000000000099' },
    });
    const result = pasteClips51(a.state.project, seq.id, payload,
      { atFrame: 120 }, idGenFactory());
    assert.equal(result.droppedParentRelations, 1);
    assert.equal(result.placements[0]!.parentClipId, undefined);
  });

  test('malicious / oversized clipboard payloads are rejected', () => {
    const fx = makeFixture();
    const a = addMediaClip(fx, fx.state, 0, 0, 60);
    const payload = serializeClips51(seqOf(a.state.project), [a.clipId]);
    const tamper = (fn: (p: Record<string, unknown>) => void): unknown => {
      const copy = clone(payload) as unknown as Record<string, unknown>;
      fn(copy);
      return copy;
    };
    assert.throws(() => parseClipboard51(tamper((p) => { p.version = 2; })));
    assert.throws(() => parseClipboard51(tamper((p) => { p.extra = 1; })));
    assert.throws(() => parseClipboard51(
      '{"format":"youspro-clipboard","version":1,"originFrame":0,"entries":[],"__proto__":{}}',
    ));
    assert.throws(() => parseClipboard51('x'.repeat(2 * 1024 * 1024 + 1)));
    assert.throws(() => parseClipboard51(tamper((p) => {
      (p.entries as Record<string, unknown>[])[0]!.relativeStartFrame = 5;
    })));
    assert.throws(() => parseClipboard51(tamper((p) => {
      const clip = (p.entries as { clip: Record<string, unknown> }[])[0]!.clip;
      clip.absPath = '/etc/passwd';
    })));
    assert.throws(() => parseClipboard51(tamper((p) => {
      const clip = (p.entries as { clip: Record<string, unknown> }[])[0]!.clip;
      clip.speed = 999;
    })));
    assert.throws(() => parseClipboard51(tamper((p) => {
      const entries = p.entries as unknown[];
      entries.push(clone(entries[0]));
    })), 'duplicate clip id');
    assert.throws(() => serializeClips51(seqOf(a.state.project), []));
    assert.throws(() => serializeClips51(seqOf(a.state.project),
      ['00000000-0000-4000-8000-000000000042']));
  });

  test('parent cycle inside payload is rejected', () => {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 0, 0, 60); state = a.state;
    const b = addMediaClip(fx, state, 60, 60, 120); state = b.state;
    assert.throws(() => serializeClips51(seqOf(state.project),
      [a.clipId, b.clipId], {
        parentByClipId: { [a.clipId]: b.clipId, [b.clipId]: a.clipId },
      }));
  });
});

describe('tools51 compound sequence', () => {
  test('create compound: relative tracks/timing, one transform, open + breadcrumb', () => {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 60, 0, 90); state = a.state; // V1 60..150
    const b = addClip(state, {
      trackId: fx.videoTrack2Id, kind: 'text', name: 'عنوان', text: 'داخل',
      textStyle: defaultTextStyle(), startFrame: 90, sourceIn: 0, sourceOut: 60,
    }); state = b.state; // V2 90..150
    const keep = addMediaClip(fx, state, 300, 0, 60); state = keep.state;
    const seq = seqOf(state.project);
    const plan = planCompoundClip51(state.project, seq.id, [a.clipId, b.clipId]);
    assert.equal(plan.ok, true);
    assert.equal(plan.startFrame, 60);
    assert.equal(plan.endFrame, 150);
    assert.equal(plan.durationFrames, 90);

    const before = clone(state.project);
    const result = createCompoundClip51(state.project, seq.id,
      [a.clipId, b.clipId], { name: 'مشهد مركّب' }, idGenFactory());
    assert.deepEqual(state.project, before, 'compound creation is pure');
    const parent = result.project.sequences.find((s) => s.id === seq.id)!;
    const inner = result.project.sequences.find((s) => s.id === result.sequenceId)!;
    assert.equal(inner.name, 'مشهد مركّب');
    assert.equal(inner.tracks.length, 2);
    const innerClips = allClips(inner);
    assert.equal(innerClips.length, 2);
    assert.equal(Math.min(...innerClips.map((c) => c.startFrame)), 0);
    assert.equal(innerClips.find((c) => c.id === b.clipId)!.startFrame, 30);
    const compound = allClips(parent).find((c) => c.id === result.compoundClipId)!;
    assert.equal(compound.kind, 'sequence');
    assert.equal(compound.sequenceId, result.sequenceId);
    assert.equal(compound.startFrame, 60);
    assert.equal(compound.sourceOut, 90);
    assert.ok(allClips(parent).some((c) => c.id === keep.clipId));
    assert.ok(!allClips(parent).some((c) => c.id === a.clipId));
    validateProject(result.project);

    const opened = openCompoundClip51(result.project, result.compoundClipId);
    assert.equal(opened.sequenceId, result.sequenceId);
    assert.equal(opened.parentSequenceId, seq.id);
    assert.deepEqual(
      sequenceBreadcrumb51(result.project, seq.id, result.sequenceId),
      [seq.id, result.sequenceId],
    );
    assert.equal(wouldCreateSequenceCycle51(result.project, result.sequenceId, seq.id), true);
    assert.equal(wouldCreateSequenceCycle51(result.project, seq.id, result.sequenceId), false);
    assertSequenceGraphAcyclic51(result.project);
    assert.throws(() => openCompoundClip51(result.project, keep.clipId));
  });

  test('compound conflict when target track is busy across the span', () => {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 0, 0, 30); state = a.state;
    const mid = addMediaClip(fx, state, 30, 30, 60); state = mid.state;
    const c = addMediaClip(fx, state, 60, 60, 90); state = c.state;
    const seq = seqOf(state.project);
    const plan = planCompoundClip51(state.project, seq.id, [a.clipId, c.clipId],
      { targetTrackId: fx.videoTrackId });
    assert.equal(plan.ok, false);
    assert.throws(() => createCompoundClip51(state.project, seq.id,
      [a.clipId, c.clipId], { targetTrackId: fx.videoTrackId }));
    // Without an explicit target it lands on the free V2 track instead.
    const result = createCompoundClip51(state.project, seq.id,
      [a.clipId, c.clipId], {}, idGenFactory());
    const compound = allClips(seqOf(result.project))
      .find((x) => x.id === result.compoundClipId)!;
    assert.equal(compound.trackId, fx.videoTrack2Id);
    assert.ok(allClips(seqOf(result.project)).some((x) => x.id === mid.clipId));
  });

  test('caption cues move with a selected caption clip, split at span edges', () => {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 30, 0, 60); state = a.state; // 30..90 @30fps = 1..3s
    const cap = addClip(state, {
      trackId: fx.captionTrackId, kind: 'caption', name: 'كابشن',
      startFrame: 30, sourceIn: 0, sourceOut: 60,
    }); state = cap.state;
    const project = clone(state.project);
    seqOf(project).captions.cues = [
      { id: 'cue-1', startMs: 500, endMs: 4000, text: 'نص طويل' },
    ];
    const result = createCompoundClip51(project, seqOf(project).id,
      [a.clipId, cap.clipId], {}, idGenFactory());
    const inner = result.project.sequences.find((s) => s.id === result.sequenceId)!;
    assert.equal(inner.captions.cues.length, 1);
    assert.equal(inner.captions.cues[0]!.startMs, 0);
    assert.equal(inner.captions.cues[0]!.endMs, 2000);
    const parentCues = seqOf(result.project).captions.cues;
    assert.equal(parentCues.length, 2);
    assert.deepEqual(parentCues.map((c) => [c.startMs, c.endMs]),
      [[500, 1000], [3000, 4000]]);
    validateProject(result.project);
  });

  test('cycle in a tampered project is detected', () => {
    const fx = makeFixture();
    const a = addMediaClip(fx, fx.state, 0, 0, 60);
    const seq = seqOf(a.state.project);
    const result = createCompoundClip51(a.state.project, seq.id, [a.clipId],
      {}, idGenFactory());
    const tampered = clone(result.project);
    const inner = tampered.sequences.find((s) => s.id === result.sequenceId)!;
    const backRef = clone(allClips(seqOf(tampered))
      .find((c) => c.id === result.compoundClipId)!);
    backRef.id = '00000000-0000-4000-8000-000000000777';
    backRef.sequenceId = seq.id;
    backRef.trackId = inner.tracks[0]!.id;
    backRef.startFrame = 500;
    inner.tracks[0]!.clips.push(backRef);
    assert.throws(() => assertSequenceGraphAcyclic51(tampered),
      (err: unknown) => err instanceof Tools51Error && err.code === 'SEQUENCE_CYCLE');
  });
});

describe('tools51 tracks / selection / magnetic', () => {
  function fixtureWithClips() {
    const fx = makeFixture();
    let state = fx.state;
    const a = addMediaClip(fx, state, 0, 0, 60); state = a.state;
    const b = addMediaClip(fx, state, 120, 60, 120); state = b.state;
    const c = addClip(state, {
      trackId: fx.videoTrack2Id, kind: 'text', name: 'عنوان', text: 'x',
      textStyle: defaultTextStyle(), startFrame: 30, sourceIn: 0, sourceOut: 60,
    }); state = c.state;
    return { fx, state, ids: [a.clipId, b.clipId, c.clipId] };
  }

  test('rename/color/height validated, one patch transform', () => {
    const { fx, state } = fixtureWithClips();
    const seq = seqOf(state.project) as Sequence51;
    const next = updateTrack51(seq, fx.videoTrackId,
      { name: '  رئيسي  ', color: '#FF8800', height: 96 });
    const track = next.tracks.find((t) => t.id === fx.videoTrackId)!;
    assert.equal(track.name, 'رئيسي');
    assert.equal(track.color, '#ff8800');
    assert.equal(track.height, 96);
    assert.equal(seq.tracks.find((t) => t.id === fx.videoTrackId)!.name, 'V1');
    const cleared = setTrackColor51(next, fx.videoTrackId, null);
    assert.equal(cleared.tracks.find((t) => t.id === fx.videoTrackId)!.color, undefined);
    assert.equal(renameTrack51(seq, fx.videoTrackId, 'جديد')
      .tracks.find((t) => t.id === fx.videoTrackId)!.name, 'جديد');
    assert.equal(setTrackHeight51(seq, fx.videoTrackId, 24)
      .tracks.find((t) => t.id === fx.videoTrackId)!.height, 24);
    assert.throws(() => renameTrack51(seq, fx.videoTrackId, '   '));
    assert.throws(() => setTrackColor51(seq, fx.videoTrackId, 'red'));
    assert.throws(() => setTrackColor51(seq, fx.videoTrackId, '#fff'));
    assert.throws(() => setTrackHeight51(seq, fx.videoTrackId, 10));
    assert.throws(() => setTrackHeight51(seq, fx.videoTrackId, 64.5));
    assert.throws(() => renameTrack51(seq, 'missing', 'x'));
  });

  test('reorder stays inside the kind zone; plan clamps drag targets', () => {
    const { fx, state } = fixtureWithClips();
    const seq = seqOf(state.project) as Sequence51;
    // Layout: caption, adjustment, V2, V1, A1, A2.
    const plan = planTrackReorder51(seq, fx.videoTrackId, 0);
    assert.equal(plan.allowed, false);
    assert.equal(plan.toIndex, 2);
    assert.throws(() => reorderTrack51(seq, fx.videoTrackId, 0));
    const swapped = reorderTrack51(seq, fx.videoTrackId, 2);
    assert.equal(swapped.tracks[2]!.id, fx.videoTrackId);
    assert.equal(swapped.tracks[3]!.id, fx.videoTrack2Id);
    const movedUp = moveTrack51(seq, fx.videoTrackId, 'up');
    assert.equal(movedUp.tracks[2]!.id, fx.videoTrackId);
    const edge = moveTrack51(seq, fx.videoTrack2Id, 'up');
    assert.equal(edge, seq, 'edge move is a no-op returning the same sequence');
  });

  test('select all / rubber-band rect / pixel rect', () => {
    const { fx, state, ids } = fixtureWithClips();
    const seq = seqOf(state.project);
    assert.deepEqual(new Set(selectAllClips51(seq)), new Set(ids));
    assert.deepEqual(selectAllClips51(seq, { kinds: ['text'] }), [ids[2]]);
    const rect = timelineRectFromPoints51(
      { frame: 130, trackIndex: 3 }, { frame: 10, trackIndex: 2 });
    assert.deepEqual(rect, {
      startFrame: 10, endFrame: 130, topTrackIndex: 2, bottomTrackIndex: 3,
    });
    assert.deepEqual(new Set(selectClipsInRect51(seq, rect)), new Set(ids));
    assert.deepEqual(
      selectClipsInRect51(seq, rect, { mode: 'contain' }), [ids[2]]);
    // Locked tracks excluded on request.
    const locked = clone(seq);
    locked.tracks.find((t) => t.id === fx.videoTrackId)!.locked = true;
    assert.deepEqual(selectAllClips51(locked, { includeLocked: false }), [ids[2]]);
    // Pixel drag: 2px/frame, rows caption64+adj64+V2 64+V1 64.
    const pixelIds = selectClipsInPixelRect51(seq,
      { x1: 0, y1: 130, x2: 260, y2: 250 },
      { viewStartFrame: 0, pxPerFrame: 2 });
    assert.deepEqual(new Set(pixelIds), new Set(ids));
    assert.deepEqual(selectClipsInPixelRect51(seq,
      { x1: 0, y1: 5000, x2: 100, y2: 5100 },
      { viewStartFrame: 0, pxPerFrame: 2 }), []);
  });

  test('magnetic gap closing preserves order/durations and first start', () => {
    const { fx, state, ids } = fixtureWithClips();
    const seq = seqOf(state.project) as Sequence51;
    const result = closeTrackGaps51(seq, fx.videoTrackId);
    assert.equal(result.totalGapClosedFrames, 60);
    assert.deepEqual(result.moved, [{ clipId: ids[1], fromFrame: 120, toFrame: 60 }]);
    const track = result.sequence.tracks.find((t) => t.id === fx.videoTrackId)!;
    assert.deepEqual(track.clips.map((c) => c.startFrame), [0, 60]);
    const anchored = closeTrackGaps51(seq, fx.videoTrackId, { anchorFrame: 0 });
    assert.equal(anchored.moved.length, 1);
    const all = closeAllTrackGaps51(seq);
    assert.equal(all.totalGapClosedFrames, 60);
    const locked = clone(seq) as Sequence51;
    locked.tracks.find((t) => t.id === fx.videoTrackId)!.locked = true;
    assert.throws(() => closeTrackGaps51(locked, fx.videoTrackId));
    // Original untouched.
    assert.equal(seq.tracks.find((t) => t.id === fx.videoTrackId)!
      .clips[1]!.startFrame, 120);
  });
});

describe('tools51 thumbnails', () => {
  test('filmstrip plan follows width, speed and freeze', () => {
    const clip = {
      id: '00000000-0000-4000-8000-000000000010',
      mediaId: '00000000-0000-4000-8000-000000000011',
      sourceIn: 100, sourceOut: 400, speed: 2,
    };
    const plan = planFilmstrip51({
      clip, fps: { num: 30, den: 1 }, clipWidthPx: 480,
      contentHash: 'b'.repeat(64),
    });
    assert.equal(plan.count, 5); // 480/96
    assert.equal(plan.samples[0]!.sourceFrame, 130); // 100 + 15*2
    assert.ok(plan.samples.every((s) => s.cacheKey.startsWith('thumb:v1:h:')));
    const frozen = planFilmstrip51({
      clip: { ...clip, frozen: true }, fps: { num: 30, den: 1 }, clipWidthPx: 480,
    });
    assert.ok(frozen.samples.every((s) => s.sourceFrame === 100));
    const narrow = planFilmstrip51({
      clip, fps: { num: 30, den: 1 }, clipWidthPx: 40,
    });
    assert.equal(narrow.count, 1);
    assert.throws(() => planFilmstrip51({
      clip, fps: { num: 30, den: 1 }, clipWidthPx: 0,
    }));
    assert.equal(
      filmstripCacheKey51({ mediaId: clip.mediaId, sourceFrame: 7, widthPx: 96, heightPx: 54 }),
      filmstripCacheKey51({ mediaId: clip.mediaId, sourceFrame: 7, widthPx: 96, heightPx: 54 }),
    );
    assert.throws(() => filmstripCacheKey51({ sourceFrame: 0, widthPx: 96, heightPx: 54 }));
  });

  test('visible-only planning + lazy batches skip cache and dedupe', () => {
    const fx = makeFixture();
    let state = fx.state;
    const near = addMediaClip(fx, state, 0, 0, 300); state = near.state;
    const far = addMediaClip(fx, state, 3000, 0, 300); state = far.state;
    const seq = seqOf(state.project);
    const requests = planVisibleThumbnails51(seq, {
      viewStartFrame: 0, viewEndFrame: 300, pxPerFrame: 2, overscanPx: 0,
    }, new Map([[fx.asset.id, 'a'.repeat(64)]]));
    assert.ok(requests.length > 0);
    assert.ok(requests.every((r) => r.clipId === near.clipId));
    assert.ok(requests.every((r) => r.cacheKey.includes('h:')));

    const mk = (key: string, x: number): ThumbnailRequest51 => ({
      cacheKey: key, clipId: near.clipId, sourceFrame: 0, sourceTimeSec: 0,
      xPx: x, widthPx: 96, heightPx: 54,
    });
    const plan = planThumbnailJobs51(
      [mk('k1', 900), mk('k2', 100), mk('k2', 100), mk('k3', 300)],
      { cachedKeys: new Set(['k3']), viewportCenterXPx: 200, batchSize: 1 },
    );
    assert.equal(plan.skippedCached, 1);
    assert.equal(plan.totalQueued, 2);
    assert.equal(plan.batches[0]![0]!.cacheKey, 'k2', 'nearest to center first');
    assert.equal(plan.batches.length, 2);
  });
});

describe('tools51 output', () => {
  const source = {
    width: 1920, height: 1080, fps: { num: 30, den: 1 },
    durationSec: 10, hasAudio: true,
  };

  test('smart defaults per format', () => {
    const gif = defaultOutputSpec51('gif', source);
    assert.equal(gif.format, 'gif');
    if (gif.format === 'gif') {
      assert.equal(gif.width, 960);
      assert.equal(gif.height, 540);
      assert.equal(gif.frameCount, 150); // 10s @15fps
      assert.equal(gif.dither, 'sierra2_4a');
    }
    const mov = defaultOutputSpec51('mov', source);
    if (mov.format === 'mov') {
      assert.equal(mov.crf, 18);
      assert.equal(mov.includeAudio, true);
      assert.equal(mov.frameCount, 300);
    }
    const mp3 = defaultOutputSpec51('mp3', source);
    if (mp3.format === 'mp3') assert.equal(mp3.bitrateKbps, 192);
    const jpg = defaultOutputSpec51('jpg', source);
    if (jpg.format === 'jpg') assert.equal(jpg.quality, 90);
  });

  test('spec validation rejects corrupt specs', () => {
    assert.throws(() => validateOutputSpec51({ format: 'avi' }));
    assert.throws(() => validateOutputSpec51({
      format: 'mov', width: 1919, height: 1080, fps: { num: 30, den: 1 },
      frameCount: 30, crf: 18, includeAudio: true, audioBitrateKbps: 192,
    }), 'odd MOV width');
    assert.throws(() => validateOutputSpec51({
      format: 'gif', width: 480, height: 270, fps: { num: 15, den: 1 },
      frameCount: 15 * 121, loop: 0, maxColors: 256, dither: 'none',
    }), 'GIF too long');
    assert.throws(() => validateOutputSpec51({
      format: 'gif', width: 480, height: 270, fps: { num: 15, den: 1 },
      frameCount: 30, loop: 0, maxColors: 999, dither: 'none',
    }));
    assert.throws(() => validateOutputSpec51({
      format: 'mp3', bitrateKbps: 999, sampleRate: 48000, channels: 2,
    }));
    assert.throws(() => validateOutputSpec51({
      format: 'jpg', width: 100, height: 100, quality: 90, evil: true,
    }));
  });

  test('ffmpeg argv builders per format', () => {
    const gifArgs = buildOutputFfmpegArgs51(defaultOutputSpec51('gif', source),
      { outputPath: '/tmp/out.gif' });
    const gifGraph = gifArgs[gifArgs.indexOf('-filter_complex') + 1]!;
    assert.ok(gifGraph.includes('palettegen=max_colors=256'));
    assert.ok(gifGraph.includes('paletteuse=dither=sierra2_4a'));
    assert.ok(gifArgs.includes('pipe:0'));
    assert.equal(gifArgs[gifArgs.length - 1], '/tmp/out.gif');

    const wavArgs = buildOutputFfmpegArgs51(defaultOutputSpec51('wav', source),
      { outputPath: '/tmp/out.wav', inputPath: '/tmp/mix.wav' });
    assert.ok(wavArgs.includes('pcm_s16le'));

    const mp3Args = buildOutputFfmpegArgs51(defaultOutputSpec51('mp3', source),
      { outputPath: '/tmp/out.mp3', inputPath: '/tmp/mix.wav' });
    assert.ok(mp3Args.includes('libmp3lame'));
    assert.ok(mp3Args.includes('192k'));

    const movArgs = buildOutputFfmpegArgs51(defaultOutputSpec51('mov', source), {
      outputPath: '/tmp/out.mov',
      audioInputPaths: ['/tmp/voice.wav'],
      audioFilterGraph: '[1:a]anull[aout]',
    });
    assert.ok(movArgs.includes('libx264'));
    assert.ok(movArgs.includes('aac'));
    assert.ok(movArgs.includes('[aout]'));
    assert.ok(movArgs.includes('+faststart'));

    const jpgArgs = buildOutputFfmpegArgs51(defaultOutputSpec51('jpg', source),
      { outputPath: '/tmp/out.jpg', inputPath: '/tmp/in.mp4', seekSec: 1.5 });
    assert.ok(jpgArgs.includes('mjpeg'));
    assert.ok(jpgArgs.includes('-ss'));
    const webpArgs = buildOutputFfmpegArgs51(defaultOutputSpec51('webp', source),
      { outputPath: '/tmp/out.webp' });
    assert.ok(webpArgs.includes('libwebp'));
    assert.ok(webpArgs.includes('85'));

    assert.throws(() => buildOutputFfmpegArgs51(
      defaultOutputSpec51('wav', source), { outputPath: '/tmp/x.wav' }));
    assert.throws(() => buildOutputFfmpegArgs51(
      defaultOutputSpec51('gif', source), { outputPath: '-evil.gif' }));
    assert.throws(() => buildOutputFfmpegArgs51(
      defaultOutputSpec51('mov', source),
      { outputPath: '/tmp/x.mov', audioFilterGraph: '[1:a]anull' }));
  });

  test('extension / mime helpers', () => {
    assert.equal(outputExtension51('jpg'), '.jpg');
    assert.equal(outputMime51('mov'), 'video/quicktime');
    assert.equal(outputMime51('mp3'), 'audio/mpeg');
    assert.equal(outputFormatForName51('clip.GIF'), 'gif');
    assert.equal(outputFormatForName51('photo.jpeg'), 'jpg');
    assert.equal(outputFormatForName51('movie.mp4'), null);
    assert.equal(ensureOutputExtension51('my.video.mp4', 'gif'), 'my.video.gif');
    assert.equal(ensureOutputExtension51('noext', 'wav'), 'noext.wav');
  });
});

describe('tools51 user templates', () => {
  let recordSeq = 0;
  const record = (name: string, updatedAt = '2026-12-22T00:00:00.000Z') =>
    userTemplateRecord51(
      { ...clone(BUILTIN_TEMPLATES[0]!), id: `user-tpl-${++recordSeq}`, name },
      updatedAt,
    );

  test('merge replace-by-name keeps id/createdAt; other modes behave', () => {
    const existing = [record('قالب أ')];
    const incoming = [{ ...record('قالب أ', '2026-12-23T00:00:00.000Z'), id: 'user-other' },
      record('قالب ب')];
    const merged = mergeUserTemplates51(existing, incoming);
    assert.deepEqual(merged.replaced, ['قالب أ']);
    assert.deepEqual(merged.added, ['قالب ب']);
    assert.equal(merged.templates.length, 2);
    assert.equal(merged.templates[0]!.id, existing[0]!.id);
    assert.equal(merged.templates[0]!.createdAt, existing[0]!.createdAt);
    assert.equal(merged.templates[0]!.updatedAt, '2026-12-23T00:00:00.000Z');

    const kept = mergeUserTemplates51(existing, incoming, 'keep-existing');
    assert.deepEqual(kept.skipped, ['قالب أ']);
    const renamed = mergeUserTemplates51(existing, incoming, 'rename-incoming');
    assert.deepEqual(renamed.renamed, [{ from: 'قالب أ', to: 'قالب أ (2)' }]);
    assert.equal(renamed.templates.length, 3);

    const upserted = upsertUserTemplate51(existing, record('جديد'));
    assert.equal(upserted.templates.length, 2);
    assert.equal(removeUserTemplate51(upserted.templates, existing[0]!.id).length, 1);
    assert.throws(() => removeUserTemplate51(existing, 'missing'));
  });

  test('corrupt template lists are rejected', () => {
    const good = record('سليم');
    assert.throws(() => validateUserTemplates51([good, good]), 'duplicate name/id');
    assert.throws(() => validateUserTemplates51([{ ...good, source: 'builtin' }]));
    assert.throws(() => validateUserTemplates51([{ ...good, path: '/etc/passwd' }]));
    assert.throws(() => validateUserTemplates51([{ ...good, createdAt: 'nope' }]));
    assert.throws(() => validateUserTemplates51('nope'));
    assert.equal(validateUserTemplates51([good]).length, 1);
  });
});

describe('tools51 user fonts', () => {
  function utf16be(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
      const code = ch.charCodeAt(0);
      out.push(code >> 8, code & 0xff);
    }
    return out;
  }
  function ttfWithNameTable(): Uint8Array {
    const family = utf16be('Fallback Family');
    const preferred = utf16be('Preferred Family');
    const nameTableLength = 6 + 2 * 12 + family.length + preferred.length;
    const nameOffset = 12 + 16;
    const bytes = new Uint8Array(nameOffset + nameTableLength);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, 0x00010000);
    view.setUint16(4, 1); // numTables
    bytes.set([0x6e, 0x61, 0x6d, 0x65], 12); // 'name'
    view.setUint32(20, nameOffset);
    view.setUint32(24, nameTableLength);
    view.setUint16(nameOffset, 0); // format
    view.setUint16(nameOffset + 2, 2); // count
    view.setUint16(nameOffset + 4, 30); // stringOffset
    const record = (i: number, nameId: number, len: number, off: number) => {
      const base = nameOffset + 6 + i * 12;
      view.setUint16(base, 3); // platform Windows
      view.setUint16(base + 2, 1);
      view.setUint16(base + 4, 0x0409);
      view.setUint16(base + 6, nameId);
      view.setUint16(base + 8, len);
      view.setUint16(base + 10, off);
    };
    record(0, 1, family.length, 0);
    record(1, 16, preferred.length, family.length);
    bytes.set(family, nameOffset + 30);
    bytes.set(preferred, nameOffset + 30 + family.length);
    return bytes;
  }

  test('TTF family read from name table (preferred family wins)', () => {
    const info = inspectUserFont51(ttfWithNameTable(), 'whatever-Bold.ttf');
    assert.equal(info.format, 'ttf');
    assert.equal(info.mime, 'font/ttf');
    assert.equal(info.familyName, 'Preferred Family');
    assert.equal(info.familyNameSource, 'name-table');
  });

  test('WOFF2/WOFF/OTF magic + filename fallback (documented)', () => {
    const woff2 = new Uint8Array(44);
    woff2.set([0x77, 0x4f, 0x46, 0x32]); // wOF2
    new DataView(woff2.buffer).setUint32(8, 44);
    new DataView(woff2.buffer).setUint16(12, 5);
    const info2 = inspectUserFont51(woff2, 'Cairo-SemiBold.woff2');
    assert.equal(info2.format, 'woff2');
    assert.equal(info2.familyName, 'Cairo');
    assert.equal(info2.familyNameSource, 'filename');

    const woff = new Uint8Array(64);
    woff.set([0x77, 0x4f, 0x46, 0x46]); // wOFF
    new DataView(woff.buffer).setUint32(8, 64);
    new DataView(woff.buffer).setUint16(12, 1);
    assert.equal(inspectUserFont51(woff, 'MyArabicFont-Bold.woff').familyName,
      'My Arabic Font');

    const otf = new Uint8Array(32);
    otf.set([0x4f, 0x54, 0x54, 0x4f]); // OTTO
    const view = new DataView(otf.buffer);
    view.setUint16(4, 1);
    otf.set([0x43, 0x46, 0x46, 0x20], 12); // 'CFF '
    view.setUint32(20, 28);
    view.setUint32(24, 4);
    const infoOtf = inspectUserFont51(otf, 'Amiri-Regular.otf');
    assert.equal(infoOtf.format, 'otf');
    assert.equal(infoOtf.familyName, 'Amiri');
  });

  test('corrupt / oversized / collection fonts are rejected', () => {
    const ttc = new Uint8Array(16);
    ttc.set([0x74, 0x74, 0x63, 0x66]); // ttcf
    assert.throws(() => inspectUserFont51(ttc, 'x.ttc'));
    assert.throws(() => inspectUserFont51(new Uint8Array(32), 'x.ttf'));
    assert.throws(() => inspectUserFont51(new Uint8Array(4), 'x.ttf'));
    const truncated = ttfWithNameTable().slice(0, 20);
    assert.throws(() => inspectUserFont51(truncated, 'x.ttf'));
    const big = new Uint8Array(2048);
    big.set([0x77, 0x4f, 0x46, 0x32]);
    assert.throws(() => inspectUserFont51(big, 'x.woff2', { maxBytes: 1024 }));
    const badLength = new Uint8Array(44);
    badLength.set([0x77, 0x4f, 0x46, 0x32]);
    new DataView(badLength.buffer).setUint32(8, 999);
    new DataView(badLength.buffer).setUint16(12, 1);
    assert.throws(() => inspectUserFont51(badLength, 'x.woff2'));
  });

  test('filename derivation, record validation, CSS quoting', () => {
    assert.equal(fontFamilyFromFileName51('/home/u/fonts/Tajawal-ExtraBold.ttf'), 'Tajawal');
    assert.equal(fontFamilyFromFileName51('NotoNaskhArabic-Regular.woff2'), 'Noto Naskh Arabic');
    assert.equal(fontFamilyFromFileName51('خطي-الجديد.ttf'), 'خطي الجديد');
    assert.equal(fontFamilyFromFileName51('.ttf'), 'خط مستخدم');
    const record = validateUserFontRecord51({
      id: '00000000-0000-4000-8000-000000000020', familyName: 'Cairo',
      fileName: 'Cairo.ttf', format: 'ttf', mime: 'font/ttf', sizeBytes: 12345,
      contentHash: 'C'.repeat(64), addedAt: '2026-12-22T00:00:00.000Z',
    });
    assert.equal(record.contentHash, 'c'.repeat(64));
    assert.throws(() => validateUserFontRecord51({ ...record, mime: 'font/woff2' }));
    assert.throws(() => validateUserFontRecord51({ ...record, fileName: '../Cairo.ttf' }));
    assert.equal(fontFamilyCss51('My "Font"'), '"My Font"');
  });
});

describe('tools51 large-project smoothness', () => {
  test('selection + visible thumbnails stay fast on 10k clips', () => {
    const seq = makeSequence('كبير');
    const template = {
      id: '', kind: 'media', name: 'c', trackId: '',
      mediaId: '00000000-0000-4000-8000-000000000030',
      startFrame: 0, sourceIn: 0, sourceOut: 30, speed: 1,
    } as unknown as Clip;
    seq.tracks = [];
    let n = 0;
    for (let t = 0; t < 100; t++) {
      const track = makeTrack('video', `V${t}`,
        `00000000-0000-4000-8000-${String(5000 + t).padStart(12, '0')}`);
      for (let i = 0; i < 100; i++) {
        n += 1;
        track.clips.push({
          ...template,
          id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
          trackId: track.id, startFrame: i * 60,
        });
      }
      seq.tracks.push(track);
    }
    const started = Date.now();
    const all = selectAllClips51(seq);
    const rect = selectClipsInRect51(seq, {
      startFrame: 0, endFrame: 600, topTrackIndex: 0, bottomTrackIndex: 99,
    });
    const thumbs = planVisibleThumbnails51(seq, {
      viewStartFrame: 0, viewEndFrame: 600, pxPerFrame: 1, overscanPx: 0,
    });
    const elapsed = Date.now() - started;
    assert.equal(all.length, 10_000);
    assert.equal(rect.length, 1000);
    assert.ok(thumbs.length <= 240, 'thumbnail jobs capped for lazy loading');
    assert.ok(elapsed < 2000, `selection+thumbnails took ${elapsed}ms`);
  });
});
