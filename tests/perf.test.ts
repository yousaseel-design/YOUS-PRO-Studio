import assert from 'node:assert/strict';
import { defaultColorGrade } from '../src/core/color.js';
import { test } from 'node:test';
import { makeEditorState, makeProject, newId, type Clip } from '../src/core/model.js';
import { validateProject } from '../src/core/validate.js';
import { buildEdgeIndex, moveClips, snapFrame, splitClip } from '../src/core/timeline.js';
import { deserializeProject, serializeProject } from '../src/main/projectStore.js';
import { makeAsset } from './helpers.js';

test('performance: 500-clip project validate/serialize/snap/move/split timings', () => {
  const project = makeProject('أداء');
  const asset = makeAsset({ probe: { durationSec: 3600 } });
  project.mediaPool.push(asset);
  const seq = project.sequences[0]!;
  const videoTracks = seq.tracks.filter((t) => t.kind === 'video');
  let n = 0;
  for (const track of videoTracks) {
    for (let i = 0; i < 250; i++) {
      const clip: Clip = {
        id: newId(), kind: 'media', name: `clip-${n++}`, trackId: track.id, mediaId: asset.id,
        startFrame: i * 100, sourceIn: i * 90, sourceOut: i * 90 + 90, speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
        blendMode: 'normal', muted: false, adjustment: { brightness: 0, contrast: 1, saturation: 1 },
        audio: { gainDb: 0, pan: 0 }, grade: defaultColorGrade(),
      };
      track.clips.push(clip);
    }
  }
  assert.equal(n, 500);
  const state = makeEditorState(project);

  const measure = (label: string, fn: () => void): number => {
    const start = performance.now();
    fn();
    const ms = performance.now() - start;
    console.log(`PERF ${label}: ${ms.toFixed(2)}ms`);
    return ms;
  };

  const validateMs = measure('validate 500 clips', () => { validateProject(project); });
  let serialized: Buffer = Buffer.alloc(0);
  const serializeMs = measure('serialize .youspro', () => { serialized = serializeProject(project); });
  const deserializeMs = measure('deserialize .youspro', () => { deserializeProject(serialized); });
  let index = buildEdgeIndex(state);
  const snapIndexMs = measure('build snap index', () => { index = buildEdgeIndex(state); });
  const snapMs = measure('10000 snap lookups', () => {
    for (let i = 0; i < 10000; i++) snapFrame(i * 3, index, 5);
  });
  const firstClip = videoTracks[0]!.clips[0]!;
  const moveMs = measure('move clip (clone+validate)', () => { moveClips(state, [firstClip.id], 5); });
  const splitMs = measure('split clip (clone+validate)', () => { splitClip(state, firstClip.id, 45); });

  // Generous ceilings: these guard against accidental quadratic blowups,
  // they are not a claim of a specific machine's speed.
  assert.ok(validateMs < 2000, `validate ${validateMs}ms`);
  assert.ok(serializeMs < 2000, `serialize ${serializeMs}ms`);
  assert.ok(deserializeMs < 2000, `deserialize ${deserializeMs}ms`);
  assert.ok(snapIndexMs < 1000, `snap index ${snapIndexMs}ms`);
  assert.ok(snapMs < 1000, `snap lookups ${snapMs}ms`);
  assert.ok(moveMs < 2000, `move ${moveMs}ms`);
  assert.ok(splitMs < 2000, `split ${splitMs}ms`);
  console.log(`PERF serialized size: ${serialized.length} bytes`);
});
