#!/usr/bin/env node
/**
 * Fetch the pinned bundled ffmpeg/ffprobe build for one platform.
 *
 * Pins live in scripts/ffmpeg-manifest.json (URL + SHA-256 per archive).
 * The archive hash is verified BEFORE any extraction; a mismatch aborts.
 * Only whitelisted members (ffmpeg, ffprobe, LICENSE) are extracted, entry
 * names are validated against path traversal, and nothing from the archive
 * is ever executed by this script.
 *
 * Usage:
 *   node scripts/fetch-ffmpeg.mjs [--platform linux-x64|windows-x64|macos-arm64|macos-x64]
 *                                 [--out DIR] [--dry-run]
 * Default platform: the host. Default out: ../vendor/ffmpeg/<platform>
 * (inside the v5 source package, where ffmpegRuntime.ts looks in dev).
 *
 * All pinned builds are GPL-3.0-or-later; see third-party/ffmpeg/README.md.
 * windows-x64 and macos-* pins come from the publishers' checksum files and
 * were not executed in the phase-6 (Linux) environment.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { platform: null, out: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--platform') opts.platform = argv[++i];
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else throw new Error(`وسيط غير معروف: ${a}`);
  }
  return opts;
}

function hostPlatform() {
  const osName = process.platform === 'win32' ? 'windows'
    : process.platform === 'darwin' ? 'macos' : 'linux';
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return `${osName}-${arch}`;
}

function sha256Matches(actual, expected) {
  const a = String(actual).trim().toLowerCase();
  const e = String(expected).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(a) || !/^[0-9a-f]{64}$/.test(e)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= a.charCodeAt(i) ^ e.charCodeAt(i);
  return diff === 0;
}

function download(url, destFile, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'user-agent': 'yous-pro-studio fetch-ffmpeg' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) { reject(new Error(`تجاوز حد إعادة التوجيه: ${url}`)); return; }
        resolve(download(new URL(res.headers.location, url).href, destFile, redirectsLeft - 1));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`فشل التنزيل HTTP ${res.statusCode}: ${url}`));
        return;
      }
      const out = fs.createWriteStream(destFile);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve()));
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(120_000, () => req.destroy(new Error(`انتهت مهلة التنزيل: ${url}`)));
  });
}

function assertSafeEntryName(name) {
  if (!name || name.includes('\0') || path.isAbsolute(name) || /^[a-zA-Z]:/.test(name)) {
    throw new Error(`اسم عضو أرشيف غير آمن: ${name}`);
  }
  const parts = name.split(/[\\/]+/);
  if (parts.some((p) => p === '..')) throw new Error(`اسم عضو أرشيف غير آمن: ${name}`);
}

/** Extract whitelisted members of a .tar.xz via the system tar (no exec of contents). */
function extractTarXz(archiveFile, members, tmpDir) {
  const list = spawnSync('tar', ['-tf', archiveFile], { encoding: 'utf8' });
  if (list.status !== 0) throw new Error(`تعذّر سرد أعضاء الأرشيف: ${list.stderr?.slice(0, 300)}`);
  const entries = list.stdout.split(/\r?\n/).filter(Boolean);
  entries.forEach(assertSafeEntryName);
  const wanted = Object.values(members);
  for (const member of wanted) {
    if (!entries.includes(member)) throw new Error(`العضو المطلوب غير موجود في الأرشيف: ${member}`);
  }
  const extract = spawnSync(
    'tar', ['-xf', archiveFile, '-C', tmpDir, '--no-same-owner', '--', ...wanted],
    { encoding: 'utf8' });
  if (extract.status !== 0) throw new Error(`فشل فك الأرشيف: ${extract.stderr?.slice(0, 300)}`);
}

/** Minimal zip reader: stored + deflate entries only, whitelist by exact name. */
function extractZip(archiveFile, members, tmpDir) {
  const buf = fs.readFileSync(archiveFile);
  // Locate End Of Central Directory.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65536); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('أرشيف zip غير صالح (لا EOCD)');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const wanted = new Set(Object.values(members));
  const found = new Set();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('أرشيف zip غير صالح (دليل مركزي)');
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
    assertSafeEntryName(name);
    if (wanted.has(name)) {
      if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('أرشيف zip غير صالح (ترويسة محلية)');
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      let data;
      if (method === 0) data = Buffer.from(compressed);
      else if (method === 8) data = zlib.inflateRawSync(compressed);
      else throw new Error(`طريقة ضغط zip غير مدعومة (${method}): ${name}`);
      const dest = path.join(tmpDir, name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
      found.add(name);
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  for (const member of wanted) {
    if (!found.has(member)) throw new Error(`العضو المطلوب غير موجود في الأرشيف: ${member}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(
    fs.readFileSync(path.join(scriptDir, 'ffmpeg-manifest.json'), 'utf8'));
  const platform = opts.platform ?? hostPlatform();
  const entry = manifest.platforms[platform];
  if (!entry) {
    throw new Error(
      `منصة غير مثبّتة: ${platform} (المتاح: ${Object.keys(manifest.platforms).join(', ')})`);
  }
  const outDir = opts.out
    ? path.resolve(opts.out)
    : path.resolve(scriptDir, '..', 'vendor', 'ffmpeg', platform);

  console.log(`المنصة: ${platform} · ${entry.ffmpegVersion} · ${entry.license}`);
  console.log(`المصدر: ${entry.provider}`);
  if (!entry.testedHere) {
    console.log('تنبيه: هذا البناء لم يُختبر في بيئة المرحلة السادسة (Linux)؛ البصمة من الناشر.');
  }
  console.log(`الوجهة: ${outDir}`);
  for (const archive of entry.archives) {
    console.log(`  ${archive.url}\n    sha256: ${archive.sha256}`);
  }
  if (opts.dryRun) { console.log('dry-run: لم يُنزَّل شيء.'); return; }

  fs.mkdirSync(outDir, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yous-ffmpeg-'));
  try {
    for (const archive of entry.archives) {
      const archiveFile = path.join(tmpDir, path.basename(new URL(archive.url).pathname));
      console.log(`تنزيل ${archiveFile} …`);
      await download(archive.url, archiveFile);
      const actual = createHash('sha256').update(fs.readFileSync(archiveFile)).digest('hex');
      if (!sha256Matches(actual, archive.sha256)) {
        throw new Error(
          `بصمة SHA-256 غير مطابقة لـ${archive.url}\n  متوقع: ${archive.sha256}\n  فعلي:  ${actual}\n` +
          'رُفض الأرشيف ولم يُفكّ.');
      }
      console.log(`  البصمة مطابقة: ${actual}`);
      if (archive.format === 'tar.xz') extractTarXz(archiveFile, archive.members, tmpDir);
      else if (archive.format === 'zip') extractZip(archiveFile, archive.members, tmpDir);
      else throw new Error(`صيغة أرشيف غير مدعومة: ${archive.format}`);
      for (const [role, member] of Object.entries(archive.members)) {
        const src = path.join(tmpDir, member);
        const destName = role === 'license'
          ? 'LICENSE.txt'
          : role + (platform.startsWith('windows') ? '.exe' : '');
        const dest = path.join(outDir, destName);
        // macOS archives ship binaries only; add the GPL-3.0 text so every
        // platform directory carries a license file (5.3 packaging probe).
        if (platform.startsWith('macos') && !fs.existsSync(path.join(outDir, 'LICENSE.txt'))) {
          fs.copyFileSync(path.join(scriptDir, '..', 'third-party', 'ffmpeg', 'LICENSE-GPL-3.0.txt'),
            path.join(outDir, 'LICENSE.txt'));
        }
        fs.copyFileSync(src, dest);
        if (role !== 'license' && !platform.startsWith('windows')) fs.chmodSync(dest, 0o755);
        console.log(`  ${role} -> ${dest}`);
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('اكتمل. تحقق يدوياً: ffmpeg -version داخل مجلد الوجهة.');
}

main().catch((err) => {
  console.error(`خطأ: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
