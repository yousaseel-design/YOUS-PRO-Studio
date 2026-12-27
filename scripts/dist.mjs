// Packaging entry point: node scripts/dist.mjs <linux|win|mac|dir> [-- <electron-builder args>]
//
// Wraps electron-builder so that signing / notarization / auto-update are
// driven purely by environment variables — nothing is invented or defaulted:
//
//   CSC_LINK + CSC_KEY_PASSWORD          Windows (and macOS) code signing.
//                                        CSC_LINK is a path or https URL to
//                                        the .pfx/.p12, or base64 content.
//   APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
//                                        macOS notarization (enables
//                                        -c.mac.notarize=true).
//   YOUS_UPDATE_URL                      https base URL of a static update
//                                        server (generic provider). When
//                                        unset, NO publish config is injected
//                                        and the package carries no update
//                                        metadata — there is no default
//                                        update server.
//   YOUS_REQUIRE_FFMPEG=1                Fail if vendor/ffmpeg/ binaries are
//                                        missing (release builds).
//   YOUS_REQUIRE_NATIVE=1                Fail if the target yous-engine binary
//                                        is missing (release builds).
//   YOUS_REQUIRE_WHISPER=1               Fail if the target whisper-cli binary
//                                        is missing (release builds).
//
// Without signing credentials the artifact name keeps the "-unsigned"
// suffix from package.json and a banner says so. With credentials the
// suffix is dropped via artifactName overrides.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [target, ...rest] = process.argv.slice(2);
const passthrough = rest[0] === '--' ? rest.slice(1) : rest;
const TARGETS = { linux: ['--linux'], win: ['--win'], mac: ['--mac', 'zip'], dir: ['--dir'] };
if (!TARGETS[target]) {
  console.error('usage: node scripts/dist.mjs <linux|win|mac|dir> [-- <electron-builder args>]');
  process.exit(2);
}

const env = { ...process.env, YOUS_PACK_TARGET: target };
const prep = spawnSync(process.execPath, [join(root, 'scripts', 'prepare-packaging.mjs')],
  { stdio: 'inherit', env });
if (prep.status !== 0) process.exit(prep.status ?? 1);

const args = [...TARGETS[target]];
// Never let electron-builder try to publish on its own; publishing is an
// explicit, separate step by whoever owns the update server.
args.push('--publish', 'never');

const signing = Boolean(env.CSC_LINK);
const notarizing = Boolean(env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID);
if (signing) {
  const name = 'YOUS-PRO-Studio-${version}-${os}-${arch}.${ext}';
  args.push(`-c.artifactName=${name}`, `-c.nsis.artifactName=${name}`, `-c.dmg.artifactName=${name}`);
  console.log('dist: signing credentials present (CSC_LINK) — building SIGNED package.');
} else {
  // Make sure a stray CSC_* in the environment cannot half-sign anything.
  delete env.CSC_LINK;
  delete env.CSC_KEY_PASSWORD;
  console.log('dist: ============================================================');
  console.log('dist: UNSIGNED package — no CSC_LINK signing credentials provided.');
  console.log('dist: Artifact names carry the "-unsigned" suffix. See');
  console.log('dist: docs/BUILD-SIGN-UPDATE.md for signing/notarization setup.');
  console.log('dist: ============================================================');
}
if (target === 'mac' && process.platform !== 'darwin') {
  // electron-builder dmg needs macOS tools (sips/hdiutil); on Linux only zip.
  console.log('dist: Linux host — macOS package is zip only (dmg requires macOS).');
}
if (target === 'mac' && notarizing) {
  args.push('-c.mac.notarize=true');
  console.log('dist: Apple notarization credentials present — notarize enabled.');
} else if (target === 'mac') {
  console.log('dist: macOS notarization NOT configured (APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID unset).');
}

if (env.YOUS_UPDATE_URL) {
  let url;
  try { url = new URL(env.YOUS_UPDATE_URL); } catch { url = null; }
  if (!url || url.protocol !== 'https:') {
    console.error(`dist: YOUS_UPDATE_URL must be a valid https URL, got: ${env.YOUS_UPDATE_URL}`);
    process.exit(2);
  }
  args.push('-c.publish.provider=generic', `-c.publish.url=${env.YOUS_UPDATE_URL}`);
  console.log(`dist: auto-update generic provider -> ${env.YOUS_UPDATE_URL} (metadata generated, nothing uploaded)`);
} else {
  console.log('dist: no YOUS_UPDATE_URL — package carries no auto-update metadata (no default server).');
}

args.push(...passthrough);
const cli = join(root, 'node_modules', 'electron-builder', 'cli.js');
if (!existsSync(cli)) {
  console.error('dist: electron-builder not installed — run npm install first.');
  process.exit(1);
}
console.log(`dist: electron-builder ${args.join(' ')}`);
const r = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit', env, cwd: root });
process.exit(r.status ?? 1);
