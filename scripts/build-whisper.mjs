#!/usr/bin/env node
// Build whisper-cli (whisper.cpp, MIT) for the host platform into
// vendor/whisper/<platform>-<arch>/ so electron-builder can bundle it.
// Usage: node scripts/build-whisper.mjs [git-tag]
// Requires: git, cmake, a C++ compiler. Run on each target OS (or CI
// matrix) — cross-compiling whisper.cpp is not attempted here.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tag = process.argv[2] ?? 'v1.9.6'; // verified 2026-12-22
const work = path.join(root, 'vendor', 'whisper-src');
const platKey = `${process.platform}-${process.arch}`;
const outDir = path.join(root, 'vendor', 'whisper', platKey);
const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
function run(cmd, args, cwd) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', cwd, windowsHide: true });
}
if (!existsSync(path.join(work, '.git'))) {
  mkdirSync(path.dirname(work), { recursive: true });
  run('git', ['clone', '--depth', '1', '--branch', tag,
    'https://github.com/ggml-org/whisper.cpp.git', work]);
} else {
  run('git', ['fetch', '--depth', '1', 'origin', 'tag', tag], work);
  run('git', ['checkout', tag], work);
}
const buildDir = path.join(work, 'build');
const extra = process.platform === 'linux'
  ? ['-DGGML_NATIVE=OFF', '-DGGML_OPENMP=OFF', '-DWHISPER_BUILD_SERVER=OFF',
     '-DWHISPER_CURL=OFF', '-DWHISPER_SDL2=OFF',
     '-DCMAKE_EXE_LINKER_FLAGS=-static-libgcc -static-libstdc++']
  : process.platform === 'darwin'
    ? ['-DGGML_NATIVE=OFF', '-DGGML_METAL_USE_BF16=ON',
       '-DGGML_METAL_EMBED_LIBRARY=ON', '-DWHISPER_BUILD_SERVER=OFF',
       '-DCMAKE_OSX_ARCHITECTURES=arm64;x86_64']
    : ['-DGGML_NATIVE=OFF', '-DWHISPER_BUILD_SERVER=OFF'];
run('cmake', ['-S', work, '-B', buildDir, '-DCMAKE_BUILD_TYPE=Release',
  '-DBUILD_SHARED_LIBS=OFF', '-DWHISPER_BUILD_TESTS=OFF', ...extra], root);
run('cmake', ['--build', buildDir, '--config', 'Release',
  '--target', 'whisper-cli', '-j', '4'], root);
const candidates = [
  path.join(buildDir, 'bin', exe),
  path.join(buildDir, 'bin', 'Release', exe),
  path.join(buildDir, exe),
];
const built = candidates.find((c) => existsSync(c));
if (!built) throw new Error(`whisper-cli not found under ${buildDir}`);
mkdirSync(outDir, { recursive: true });
copyFileSync(built, path.join(outDir, exe));
const license = path.join(work, 'LICENSE');
if (existsSync(license)) copyFileSync(license, path.join(outDir, 'LICENSE-whisper.cpp.txt'));
console.log(`whisper: ${path.join(outDir, exe)} (${statSync(path.join(outDir, exe)).size} bytes, tag ${tag})`);
