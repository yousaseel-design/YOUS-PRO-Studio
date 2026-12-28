#!/usr/bin/env node
/**
 * Phase-6 acceptance samples + measurements (standalone, read-only w.r.t. src).
 *
 * Generates media samples with the system ffmpeg into a temp directory,
 * inspects them through the *built* application modules in dist/
 * (assetRegistry.inspectMediaFile = the real import path in main,
 * captions/color/validate/projectStore/mediaJobs), measures large-project
 * and CPU-compositing performance, and prints one JSON document.
 *
 * Usage:  node scripts/acceptance-samples.mjs [--keep]
 * Requires: a prior `npm run build` (dist/) and ffmpeg/ffprobe on PATH.
 * Nothing is written outside the temp directory (removed unless --keep).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, copyFileSync, truncateSync, statSync } from 'node:fs';
import { tmpdir, cpus, totalmem } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const keep = process.argv.includes('--keep');
const dir = mkdtempSync(path.join(tmpdir(), 'yous-acceptance-'));

const model = await import(path.join(root, 'dist/core/model.js'));
const validate = await import(path.join(root, 'dist/core/validate.js'));
const scene = await import(path.join(root, 'dist/core/scene.js'));
const timeline = await import(path.join(root, 'dist/core/timeline.js'));
const captions = await import(path.join(root, 'dist/core/captions.js'));
const color = await import(path.join(root, 'dist/core/color.js'));
const audio = await import(path.join(root, 'dist/core/audio.js'));
const registry = await import(path.join(root, 'dist/main/assetRegistry.js'));
const store = await import(path.join(root, 'dist/main/projectStore.js'));
const zip = await import(path.join(root, 'dist/main/zip.js'));
const jobs = await import(path.join(root, 'dist/main/mediaJobs.js'));
const ipcVal = await import(path.join(root, 'dist/main/ipcValidation.js'));

const out = {
  environment: {
    node: process.version,
    platform: `${process.platform}/${process.arch}`,
    cpusVisible: cpus().length,
    cpuModel: cpus()[0]?.model ?? 'unknown',
    totalMemMiB: Math.round(totalmem() / 1048576),
    ffmpeg: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
    tempDir: keep ? dir : '(removed after run)',
  },
  imports: [],
  documents: [],
  performance: {},
};

function ff(args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'pipe' });
}
const P = (name) => path.join(dir, name);

// ---------------------------------------------------------------- samples
const V = ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1'];
const A = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1'];
ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('video-h264.mp4')]);
ff([...V, ...A, '-c:v', 'libvpx-vp9', '-b:v', '400k', '-c:a', 'libopus', '-shortest', P('video-vp9.webm')]);
ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('video-h264.mov')]);
ff([...V, ...A, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', P('video-h264.mkv')]);
ff([...A, '-c:a', 'pcm_s16le', P('audio.wav')]);
ff([...A, '-c:a', 'libmp3lame', '-b:a', '128k', P('audio.mp3')]);
ff([...A, '-c:a', 'aac', '-b:a', '128k', P('audio.m4a')]);
ff([...A, '-c:a', 'aac', '-b:a', '128k', '-f', 'adts', P('audio.aac')]);
ff([...A, '-c:a', 'libopus', '-b:a', '96k', P('audio.ogg')]);
ff([...A, '-c:a', 'libopus', '-b:a', '96k', P('audio.opus')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=0.04', '-frames:v', '1', P('image.png')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=0.04', '-frames:v', '1', '-q:v', '3', P('image.jpg')]);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:duration=0.04', '-frames:v', '1', '-c:v', 'libwebp', P('image.webp')]);

// Corrupt / disguised samples.
writeFileSync(P('fake.mp4'), 'this is plain text, not a video\n'.repeat(20));
copyFileSync(P('video-h264.mp4'), P('truncated.mp4'));
truncateSync(P('truncated.mp4'), 200);
copyFileSync(P('image.png'), P('png-disguised.mp4'));
copyFileSync(P('audio.mp3'), P('mp3-disguised.mp4'));
copyFileSync(P('audio.wav'), P('wav-disguised.mp3'));
writeFileSync(P('fake.png'), 'not a png at all\n'.repeat(20));
writeFileSync(P('empty.mp4'), '');

const mediaFiles = [
  'video-h264.mp4', 'video-vp9.webm', 'video-h264.mov', 'video-h264.mkv',
  'audio.wav', 'audio.mp3', 'audio.m4a', 'audio.aac', 'audio.ogg', 'audio.opus',
  'image.png', 'image.jpg', 'image.webp',
  'fake.mp4', 'truncated.mp4', 'png-disguised.mp4', 'mp3-disguised.mp4',
  'wav-disguised.mp3', 'fake.png', 'empty.mp4',
];
for (const name of mediaFiles) {
  try {
    const asset = await registry.inspectMediaFile(P(name));
    out.imports.push({
      file: name, bytes: statSync(P(name)).size,
      verdict: asset.state, kind: asset.kind,
      container: asset.probe.container ?? null,
      videoCodec: asset.probe.videoCodec ?? null,
      audioCodec: asset.probe.audioCodec ?? null,
      width: asset.probe.width ?? null, height: asset.probe.height ?? null,
      fps: asset.probe.fps ? `${asset.probe.fps.num}/${asset.probe.fps.den}` : null,
      durationSec: asset.probe.durationSec ?? null,
      channels: asset.probe.channels ?? null,
    });
  } catch (err) {
    out.imports.push({ file: name, verdict: 'rejected', error: String(err?.message ?? err) });
  }
}
// Unsupported extension is rejected before probing.
writeFileSync(P('notes.txt'), 'hello');
try {
  await registry.inspectMediaFile(P('notes.txt'));
  out.imports.push({ file: 'notes.txt', verdict: 'ACCEPTED (unexpected)' });
} catch (err) {
  out.imports.push({ file: 'notes.txt', verdict: 'rejected', error: String(err?.message ?? err) });
}

// ------------------------------------------------------------- documents
function doc(name, fn) {
  try {
    const detail = fn();
    out.documents.push({ name, verdict: 'accepted', detail: detail ?? null });
  } catch (err) {
    out.documents.push({ name, verdict: 'rejected', error: String(err?.message ?? err).slice(0, 220) });
  }
}

const srt = '1\n00:00:00,000 --> 00:00:01,500\nمرحباً بالعالم\n\n2\n00:00:02,000 --> 00:00:03,250\nسطر ثانٍ\n';
const vtt = 'WEBVTT\n\nNOTE comment block\n\n00:00.000 --> 00:01.500 align:center\nمرحباً بالعالم\n\n00:02.000 --> 00:03.250\nسطر ثانٍ\n';
doc('SRT (Arabic, 2 cues)', () => `${captions.parseSrt(srt).length} cues`);
doc('WebVTT (NOTE + cue settings, Arabic)', () => `${captions.parseVtt(vtt).length} cues`);
doc('SRT round-trip', () => `${captions.parseSrt(captions.formatSrt(captions.parseSrt(srt))).length} cues`);
doc('VTT round-trip', () => `${captions.parseVtt(captions.formatVtt(captions.parseVtt(vtt))).length} cues`);
doc('SRT reversed timing', () => { captions.parseSrt('1\n00:00:02,000 --> 00:00:01,000\nx\n'); });
doc('SRT script tag', () => { captions.parseSrt('1\n00:00:00,000 --> 00:00:01,000\n<script>alert(1)</script>\n'); });
doc('VTT without header', () => { captions.parseVtt('00:00.000 --> 00:01.000\nx\n'); });

const cube3d = ['TITLE "identity"', 'LUT_3D_SIZE 2',
  '0 0 0', '1 0 0', '0 1 0', '1 1 0', '0 0 1', '1 0 1', '0 1 1', '1 1 1', ''].join('\n');
const cube1d = ['LUT_1D_SIZE 4', '0 0 0', '0.33 0.33 0.33', '0.66 0.66 0.66', '1 1 1', ''].join('\n');
doc('LUT .cube 3D size 2', () => { const l = color.parseCube(cube3d, 'id.cube'); return `dim=${l.dimension} size=${l.size} values=${l.data.length}`; });
doc('LUT .cube 1D size 4', () => { const l = color.parseCube(cube1d, 'id1.cube'); return `dim=${l.dimension} size=${l.size}`; });
doc('LUT .cube wrong row count', () => { color.parseCube('LUT_3D_SIZE 2\n0 0 0\n', 'bad.cube'); });
doc('LUT .cube NaN value', () => { color.parseCube(cube3d.replace('1 1 1', 'NaN 1 1'), 'bad.cube'); });
doc('LUT .cube unknown keyword', () => { color.parseCube('EVIL_KEYWORD 1\n' + cube3d, 'bad.cube'); });

// Project schema v1..v5: build a v5 project, strip newer fields per version.
function baseProject() {
  const project = model.makeProject('قبول');
  const asset = {
    id: model.newId(), name: 'clip.mp4', kind: 'video', state: 'online',
    size: 1024, mtimeMs: 1700000000000, contentHash: 'a'.repeat(64),
    probe: { durationSec: 60, width: 1920, height: 1080, fps: { num: 30, den: 1 } },
  };
  project.mediaPool.push(asset);
  const seq = project.sequences[0];
  const track = seq.tracks.find((t) => t.kind === 'video');
  track.clips.push({
    id: model.newId(), kind: 'media', name: 'clip.mp4', trackId: track.id, mediaId: asset.id,
    startFrame: 0, sourceIn: 0, sourceOut: 90, speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
    blendMode: 'normal', muted: false,
    adjustment: { brightness: 0, contrast: 1, saturation: 1 },
    grade: color.defaultColorGrade(), audio: { gainDb: 0, pan: 0 },
  });
  return project;
}
function stripped(version) {
  const p = JSON.parse(JSON.stringify(baseProject()));
  p.schemaVersion = version;
  for (const seq of p.sequences) {
    if (version <= 4) { delete seq.camera; delete seq.trackingAnalyses; delete seq.stabilizationAnalyses; delete seq.captions; }
    if (version <= 3) { delete seq.masterAudio; delete seq.ducking; }
    for (const track of seq.tracks) {
      if (version <= 3) delete track.audioMix;
      for (const clip of track.clips) {
        if (version <= 3) delete clip.grade;
        if (version <= 1) { delete clip.blendMode; delete clip.muted; delete clip.adjustment; }
      }
    }
  }
  return p;
}
for (const v of [1, 2, 3, 4, 5]) {
  doc(`project schema v${v} -> validate/migrate`, () => `schemaVersion=${validate.validateProject(stripped(v)).schemaVersion}`);
}
doc('project schema v6 (future)', () => { validate.validateProject(stripped(6)); });
doc('project schema v0', () => { validate.validateProject(stripped(0)); });
doc('.youspro serialize/deserialize round-trip', () => {
  const buf = store.serializeProject(baseProject());
  const back = store.deserializeProject(buf);
  return `${buf.length} bytes, schema=${back.project.schemaVersion}, format=${back.meta.format} v${back.meta.formatVersion}`;
});
doc('project JSON with __proto__ key', () => {
  const evil = JSON.parse('{"__proto__":{"polluted":true}}');
  Object.assign(evil, stripped(5));
  validate.validateProject(evil);
  if (({}).polluted) throw new Error('PROTOTYPE POLLUTED');
});
doc('project with unknown top-level key', () => {
  const p = stripped(5); p.evil = 'x'; validate.validateProject(p);
});
doc('project with renderer-supplied absPath via IPC payload', () => {
  const p = baseProject(); p.mediaPool[0].absPath = '/etc/passwd';
  ipcVal.parseSavePayload({ project: p, saveAs: false });
});
doc('project with broken media reference', () => {
  const p = stripped(5);
  p.sequences[0].tracks.find((t) => t.clips.length).clips[0].mediaId = model.newId();
  validate.validateProject(p);
});
doc('project with overlapping clips on one track', () => {
  const p = stripped(5);
  const track = p.sequences[0].tracks.find((t) => t.clips.length);
  const dup = JSON.parse(JSON.stringify(track.clips[0])); dup.id = model.newId(); dup.startFrame = 10;
  track.clips.push(dup);
  validate.validateProject(p);
});
doc('.youspro zip with ../ traversal entry', () => {
  const buf = zip.createZip([
    { name: '../evil.txt', data: Buffer.from('x') },
    { name: 'meta.json', data: Buffer.from('{}') },
    { name: 'project.json', data: Buffer.from('{}') },
  ]);
  store.deserializeProject(buf);
});
doc('.youspro truncated file', () => {
  const buf = store.serializeProject(baseProject());
  store.deserializeProject(buf.subarray(0, Math.floor(buf.length / 2)));
});
{
  const templates = await import(path.join(root, 'dist/core/templates.js'));
  doc('template JSON with unknown key', () => {
    templates.validateTemplateData({ id: 'x', name: 'x', category: 'x', durationFrames: 30, elements: [], evil: '<script>' });
  });
}

// ------------------------------------------------------------ performance
function bigProject(clipCount) {
  const project = model.makeProject(`أداء ${clipCount}`);
  const asset = {
    id: model.newId(), name: 'clip.mp4', kind: 'video', state: 'online',
    size: 1024, mtimeMs: 1700000000000, contentHash: 'a'.repeat(64),
    probe: { durationSec: 36000, width: 1920, height: 1080, fps: { num: 30, den: 1 }, channels: 2, sampleRate: 48000 },
  };
  project.mediaPool.push(asset);
  const seq = project.sequences[0];
  const tracks = seq.tracks.filter((t) => t.kind === 'video' || t.kind === 'audio');
  const per = Math.ceil(clipCount / tracks.length);
  let n = 0;
  for (const track of tracks) {
    for (let i = 0; i < per && n < clipCount; i++, n++) {
      track.clips.push({
        id: model.newId(), kind: 'media', name: `clip-${n}`, trackId: track.id, mediaId: asset.id,
        startFrame: i * 100, sourceIn: i * 90, sourceOut: i * 90 + 90, speed: 1,
        transform: { x: 0, y: 0, scale: 1, rotation: 0 }, opacity: 1,
        blendMode: 'normal', muted: false,
        adjustment: { brightness: 0, contrast: 1, saturation: 1 },
        grade: color.defaultColorGrade(), audio: { gainDb: 0, pan: 0 },
      });
    }
  }
  return project;
}
function measure(label, fn, reps = 1) {
  // One warm-up, then best-of-reps (least noise) and median.
  fn();
  const times = [];
  for (let i = 0; i < reps; i++) {
    const t0 = performance.now(); fn(); times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { label, bestMs: +times[0].toFixed(2), medianMs: +times[Math.floor(times.length / 2)].toFixed(2), reps };
}

for (const count of [300, 1000]) {
  const project = bigProject(count);
  const state = model.makeEditorState(project);
  const seqId = project.sequences[0].id;
  const v4 = JSON.parse(JSON.stringify(project));
  v4.schemaVersion = 4;
  for (const s of v4.sequences) { delete s.camera; delete s.trackingAnalyses; delete s.stabilizationAnalyses; delete s.captions; }
  let serialized = Buffer.alloc(0);
  const rows = [
    measure('validateProject', () => validate.validateProject(project), 5),
    measure('migrate v4->v5 + validate', () => validate.validateProject(v4), 5),
    measure('evaluateScene x100 frames', () => {
      for (let f = 0; f < 100; f++) scene.evaluateScene(project, seqId, f * 37);
    }, 5),
    measure('serialize .youspro', () => { serialized = store.serializeProject(project); }, 5),
    measure('deserialize .youspro', () => store.deserializeProject(serialized), 5),
  ];
  const index = timeline.buildEdgeIndex(state);
  rows.push(measure('buildEdgeIndex', () => timeline.buildEdgeIndex(state), 5));
  rows.push(measure('10000 snapFrame', () => {
    for (let i = 0; i < 10000; i++) timeline.snapFrame(i * 3, index, 5);
  }, 5));
  const firstClip = project.sequences[0].tracks.find((t) => t.clips.length).clips[0];
  rows.push(measure('moveClips (clone+validate)', () => timeline.moveClips(state, [firstClip.id], 5), 5));
  rows.push(measure('splitClip (clone+validate)', () => timeline.splitClip(state, firstClip.id, 45), 5));
  out.performance[`project${count}Clips`] = {
    serializedBytes: serialized.length,
    jsonBytes: Buffer.byteLength(JSON.stringify(project)),
    rows,
  };
}

// CPU reference compositing: grade + overlay blend per pixel, two layers.
// This is the core CPU pixel pipeline (applyGradePixel + blendPixel), not
// the WebGL2 shader path and not Canvas2D; see docs/PERFORMANCE.md.
function cpuCompose(width, height, frames) {
  const grade = color.defaultColorGrade();
  grade.exposure = 0.3; grade.saturation = 1.2; grade.temperature = 0.2;
  grade.vignette = { amount: 0.4, midpoint: 0.5, softness: 0.5 };
  const dst = new Uint8ClampedArray(width * height * 3);
  for (let i = 0; i < dst.length; i++) dst[i] = (i * 37) % 256;
  let checksum = 0;
  const t0 = performance.now();
  for (let f = 0; f < frames; f++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 3;
        const graded = color.applyGradePixel([dst[o], dst[o + 1], dst[o + 2]], grade, 1,
          { x: x / width, y: y / height });
        const blended = scene.blendPixel(graded, [200, 80, 40], 'overlay', 0.5);
        dst[o] = blended[0]; dst[o + 1] = blended[1]; dst[o + 2] = blended[2];
      }
    }
    checksum += dst[(f * 997) % dst.length];
  }
  const ms = performance.now() - t0;
  return { width, height, frames, totalMs: +ms.toFixed(1), msPerFrame: +(ms / frames).toFixed(2), checksum };
}
out.performance.cpuCompose640x360 = cpuCompose(640, 360, 10);
out.performance.cpuCompose1280x720 = cpuCompose(1280, 720, 5);

// Short real export through the app's ExportJob (streaming RGBA -> ffmpeg).
{
  const settings = {
    format: 'mp4', width: 320, height: 180, fps: { num: 30, den: 1 }, frameCount: 60,
    includeAudio: true, qualityMode: 'crf', crf: 20, videoBitrateKbps: 4000,
    audio: [{
      assetId: model.newId(), path: P('audio.wav'), startSec: 0, durationSec: 2,
      sourceInSec: 0, speed: 1, gainDb: 0, pan: 0,
      trackId: model.newId(), trackAudio: audio.defaultTrackAudio(),
    }],
    masterAudio: audio.defaultMasterAudio(), ducking: audio.defaultDucking(),
  };
  const job = new jobs.ExportJob(settings, P('export-acceptance.mp4'));
  const frame = new Uint8Array(320 * 180 * 4);
  const t0 = performance.now();
  job.start();
  for (let i = 0; i < 60; i++) {
    for (let px = 0; px < 320 * 180; px++) {
      frame[px * 4] = (px + i * 4) % 256; frame[px * 4 + 1] = 90; frame[px * 4 + 2] = 160; frame[px * 4 + 3] = 255;
    }
    await job.writeFrame(i, frame);
  }
  const info = await job.finish();
  out.performance.shortExport = {
    spec: '320x180@30, 60 frames (2s), H.264/AAC, CRF20, synthetic RGBA + wav segment',
    state: info.state, error: info.error ?? null,
    wallMs: +(performance.now() - t0).toFixed(1),
    summary: info.summary ?? null,
  };
}

const mem = process.memoryUsage();
out.performance.memoryMiB = {
  rss: +(mem.rss / 1048576).toFixed(1),
  heapUsed: +(mem.heapUsed / 1048576).toFixed(1),
  heapTotal: +(mem.heapTotal / 1048576).toFixed(1),
  external: +(mem.external / 1048576).toFixed(1),
};

console.log(JSON.stringify(out, null, 2));
if (!keep) rmSync(dir, { recursive: true, force: true });
