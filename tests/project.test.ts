import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { APP_VERSION, makeProject } from '../src/core/model.js';
import {
  atomicWriteFile, deserializeProject, loadProjectFromFile, RecoveryStore,
  saveProjectToFile, serializeProject,
} from '../src/main/projectStore.js';
import { createZip, crc32, readZip } from '../src/main/zip.js';
import { addMediaClip, makeFixture } from './helpers.js';

async function tempDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yous-test-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

test('zip roundtrip with store and deflate entries', () => {
  const big = Buffer.alloc(100000, 65);
  const zip = createZip([
    { name: 'a.txt', data: Buffer.from('hello') },
    { name: 'dir/b.bin', data: big },
  ]);
  const out = readZip(zip);
  assert.equal(out.get('a.txt')!.toString(), 'hello');
  assert.equal(out.get('dir/b.bin')!.length, 100000);
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
});

test('zip reader rejects traversal, absolute paths, duplicates, corruption, bombs', () => {
  // Hand-craft entries the writer would refuse by patching names of equal length.
  const good = createZip([{ name: 'aa/bb.txt', data: Buffer.from('x') }]);
  const traversal = Buffer.from(good);
  const idx = traversal.indexOf('aa/bb.txt');
  traversal.write('../bb.txt', idx);
  const idx2 = traversal.indexOf('aa/bb.txt', idx + 1);
  if (idx2 >= 0) traversal.write('../bb.txt', idx2);
  assert.throws(() => readZip(traversal), /traversal/);

  const corrupt = createZip([{ name: 'a.txt', data: Buffer.from('hello world hello world hello') }]);
  const payloadIdx = 30 + 'a.txt'.length; // local header + name
  corrupt[payloadIdx] = corrupt[payloadIdx]! ^ 0xff;
  assert.throws(() => readZip(corrupt));

  assert.throws(() => readZip(Buffer.from('not a zip at all, just text padding......')));
  assert.throws(() => createZip([{ name: '../evil', data: Buffer.from('x') }]), /traversal/);
  assert.throws(() => createZip([{ name: '/abs', data: Buffer.from('x') }]), /absolute/);

  // Zip bomb: highly compressible 10MB of zeros exceeds ratio limit at read time
  // when limits are tight; with default limits entry size cap applies first at 64MB.
  const bomb = createZip([{ name: 'bomb.bin', data: Buffer.alloc(10 * 1024 * 1024, 0) }]);
  assert.throws(
    () => readZip(bomb, { maxEntries: 512, maxEntryBytes: 64 * 1024 * 1024, maxTotalBytes: 128 * 1024 * 1024, maxRatio: 50 }),
    /ratio|bomb/,
  );
  assert.throws(
    () => readZip(bomb, { maxEntries: 512, maxEntryBytes: 1024, maxTotalBytes: 2048, maxRatio: 10000 }),
    /too large/,
  );
});

test('.youspro serialize/deserialize roundtrip preserves clips and assets', () => {
  const fx = makeFixture();
  const withClip = addMediaClip(fx, fx.state, 0, 0, 90).state;
  const project = withClip.project;
  project.mediaPool[0]!.absPath = '/media/clip.mp4';
  const buffer = serializeProject(project);
  const { project: loaded, meta } = deserializeProject(buffer);
  assert.equal(meta.format, 'youspro');
  assert.equal(meta.appVersion, APP_VERSION);
  assert.equal(loaded.id, project.id);
  assert.equal(loaded.mediaPool[0]!.absPath, '/media/clip.mp4');
  const track = loaded.sequences[0]!.tracks.find((t) => t.id === fx.videoTrackId)!;
  assert.equal(track.clips.length, 1);
  // Foreign/corrupt containers rejected.
  assert.throws(() => deserializeProject(createZip([{ name: 'x.txt', data: Buffer.from('hi') }])));
  const badMeta = createZip([
    { name: 'meta.json', data: Buffer.from(JSON.stringify({ format: 'other', formatVersion: 1, projectId: project.id })) },
    { name: 'project.json', data: Buffer.from(JSON.stringify(project)) },
  ]);
  assert.throws(() => deserializeProject(badMeta), /format/);
});

test('atomic save: file written, .bak rotation keeps previous versions, no tmp left', async (t) => {
  const dir = await tempDir(t);
  const target = path.join(dir, 'proj.youspro');
  const project = makeProject('نسخة 1');
  await saveProjectToFile(target, project);
  project.name = 'نسخة 2';
  await saveProjectToFile(target, project);
  project.name = 'نسخة 3';
  await saveProjectToFile(target, project);
  const { project: loaded } = await loadProjectFromFile(target);
  assert.equal(loaded.name, 'نسخة 3');
  const bak1 = await loadProjectFromFile(`${target}.bak1`);
  assert.equal(bak1.project.name, 'نسخة 2');
  const bak2 = await loadProjectFromFile(`${target}.bak2`);
  assert.equal(bak2.project.name, 'نسخة 1');
  const files = await fs.readdir(dir);
  assert.ok(!files.some((f) => f.endsWith('.tmp')), `tmp files left: ${files.join(',')}`);
});

test('atomic write replaces content fully (no truncation residue)', async (t) => {
  const dir = await tempDir(t);
  const target = path.join(dir, 'f.bin');
  await atomicWriteFile(target, Buffer.alloc(10000, 65), 0);
  await atomicWriteFile(target, Buffer.from('short'), 0);
  assert.equal((await fs.readFile(target)).toString(), 'short');
});

test('recovery store: write/list/load/discard with real snapshot files', async (t) => {
  const dir = await tempDir(t);
  const store = new RecoveryStore(path.join(dir, 'recovery'));
  const project = makeProject('مشروع الاسترداد');
  assert.deepEqual(await store.list(), []);
  await store.write(project);
  project.name = 'مشروع الاسترداد 2';
  await store.write(project);
  const infos = await store.list();
  assert.equal(infos.length, 1);
  assert.equal(infos[0]!.projectName, 'مشروع الاسترداد 2');
  assert.ok(infos[0]!.sizeBytes > 0);
  const loaded = await store.load(project.id);
  assert.equal(loaded!.project.name, 'مشروع الاسترداد 2');
  assert.equal(await store.discard(project.id), true);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.load(project.id), null);
  await assert.rejects(() => store.discard('../../etc'), /invalid project id/);
});
