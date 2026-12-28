#!/usr/bin/env node
// 5.3 before/after performance measurements (same script both runs).
// Usage: npm run build && node scripts/perf53.mjs [label]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const model = await import(path.join(root, 'dist/core/model.js'));
const validate = await import(path.join(root, 'dist/core/validate.js'));
const scene = await import(path.join(root, 'dist/core/scene.js'));
const timeline = await import(path.join(root, 'dist/core/timeline.js'));
const color = await import(path.join(root, 'dist/core/color.js'));
const store = await import(path.join(root, 'dist/main/projectStore.js'));
const label = process.argv[2] ?? 'run';
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
function measure(fn, runs = 5) {
  fn(); // warmup
  const xs = [];
  for (let i = 0; i < runs; i++) { const t = performance.now(); fn(); xs.push(performance.now() - t); }
  return Math.round(median(xs) * 1000) / 1000;
}
function makeProject(clipsPerTrack, tracksWanted, durFrames = 90) {
  const project = model.makeProject('perf53');
  const asset = {
    id: model.newId(), name: 'a.mp4', kind: 'video', state: 'online',
    contentHash: 'a'.repeat(64), size: 1000, mtimeMs: 1700000000000,
    probe: { durationSec: 7200, width: 1920, height: 1080, fps: { num: 30, den: 1 } },
  };
  project.mediaPool.push(asset);
  const seq = project.sequences[0];
  const vtracks = seq.tracks.filter((t) => t.kind === 'video');
  while (vtracks.length < tracksWanted) {
    const t = model.makeTrack('video', `V${vtracks.length + 1}`);
    seq.tracks.push(t); vtracks.push(t);
  }
  let n = 0;
  for (const track of vtracks.slice(0, tracksWanted)) {
    for (let i = 0; i < clipsPerTrack; i++) {
      track.clips.push({
        id: model.newId(), kind: 'media', name: `c${n++}`, trackId: track.id, mediaId: asset.id,
        startFrame: i * 100, sourceIn: i * 90, sourceOut: i * 90 + durFrames, speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 0.9, blendMode: 'normal',
        muted: false, adjustment: { brightness: 0, contrast: 1, saturation: 1 },
        audio: { gainDb: 0, pan: 0 }, grade: color.defaultColorGrade(),
      });
    }
  }
  return { project, seq, clips: n };
}
const out = { label, node: process.version, platform: `${process.platform}/${process.arch}` };
// 24-layer scene evaluation (1080p project geometry)
{
  const { project, seq } = makeProject(1, 24);
  seq.width = 1920; seq.height = 1080;
  out.scene24LayersMs = measure(() => { for (let f = 0; f < 100; f++) scene.evaluateScene(project, seq.id, f % 90); }) / 100;
}
// 1200-clip project
{
  const { project, seq, clips } = makeProject(300, 4);
  out.clips = clips;
  out.validate1200Ms = measure(() => validate.validateProject(project));
  let buf;
  out.serialize1200Ms = measure(() => { buf = store.serializeProject(project); });
  out.serializedBytes = buf.length;
  out.deserialize1200Ms = measure(() => store.deserializeProject(buf));
  out.eval1200MidMs = measure(() => { for (let f = 0; f < 100; f++) scene.evaluateScene(project, seq.id, 15000 + f); }) / 100;
  const state = model.makeEditorState(project);
  const idx = timeline.buildEdgeIndex(state);
  out.snap10kMs = measure(() => { for (let i = 0; i < 10000; i++) timeline.snapFrame(i * 3, idx, 5); });
  const first = seq.tracks.find((t) => t.kind === 'video').clips[0];
  out.moveClip1200Ms = measure(() => timeline.moveClips(state, [first.id], 5), 3);
}
// 2-hour project (240 clips x 30s)
{
  const { project, seq } = makeProject(60, 4, 900);
  for (const t of seq.tracks) for (const c of t.clips) { c.startFrame = Math.round(c.startFrame * 9); }
  out.eval2hMs = measure(() => { for (let f = 0; f < 100; f++) scene.evaluateScene(project, seq.id, 100000 + f); }) / 100;
}
// memory: repeated evaluate/serialize cycles, RSS delta (leak smoke)
{
  const { project, seq } = makeProject(300, 4);
  globalThis.gc?.();
  const before = process.memoryUsage();
  for (let cycle = 0; cycle < 30; cycle++) {
    for (let f = 0; f < 200; f++) scene.evaluateScene(project, seq.id, (f * 37) % 29000);
    store.serializeProject(project);
  }
  globalThis.gc?.();
  const after = process.memoryUsage();
  out.memCyclesRssDeltaMiB = Math.round(((after.rss - before.rss) / 1048576) * 10) / 10;
  out.memCyclesHeapDeltaMiB = Math.round(((after.heapUsed - before.heapUsed) / 1048576) * 10) / 10;
  out.rssMiB = Math.round(after.rss / 1048576);
}
console.log(JSON.stringify(out, null, 2));
