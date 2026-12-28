# YOUS-PRO Studio 6.0.1 — Work log

This package is an in-progress source update based on the supplied 6.0.0 source.

## Implemented in this pass
- Added a native edge-aware spatial denoise operation to the C++ frame engine.
- Added `denoise` handling to the framed native-engine protocol.
- Corrected Electron export routing so the `denoise` setting invokes `denoise` rather than `blur`.
- Added a dedicated native denoise test covering noise reduction, alpha preservation and zero-strength identity.
- Updated the native CMake project version to 6.0.1.

## Verification performed
- Linux CMake Release build completed successfully.
- CTest: 9/9 passed, including the new `engine_denoise` test and native protocol test.

## Important limitations — not yet complete
- CUDA, Vulkan and Metal backends remain scaffolds; no real GPU compute kernels have been implemented or verified in this pass.
- Windows and macOS builds/runs have not been performed.
- Full Electron/renderer integration and end-to-end export with denoise have not yet been verified.
- This is not a final Hybrid CPU+GPU release. Do not describe it as GPU-accelerated.

## Phase 1 closure pass (2026-12-28)

- Completed the TypeScript denoise type chain in the export job map and
  `NativeEngine60.processFrame`.
- Fixed native bench so `denoise` runs denoise instead of blend, and
  corrected the bench usage/error operation lists.
- Added denoise coverage to the native protocol test and the TypeScript
  native-client integration test, plus IPC parsing coverage.
- Unified the release identity at 6.0.1 across package metadata, the
  renderer, project-file metadata, the native engine version string and
  the basic user/build documentation. Historical release reports were
  left unchanged.
- Packaging preparation now receives the selected target from
  `scripts/dist.mjs` and checks the target native-engine and Whisper
  executables. `YOUS_REQUIRE_NATIVE=1` and `YOUS_REQUIRE_WHISPER=1`
  make those checks fail a release build when binaries are missing.
- See `RELEASE-6.0.1-PHASE1-REPORT.md` for the verification actually run
  in this pass and the remaining Windows/GPU limitations.

## Phase 2 Windows build path (2026-12-28)

- Added `scripts/build-windows.ps1`, a fail-fast Windows x64 release path:
  locked npm install, visible npm audit report, typecheck, tests, native
  Release build, CTest Release, native protocol test, native binary copy,
  whisper-cli build, pinned FFmpeg fetch, required-binary NSIS packaging,
  and post-package verification.
- Added `.github/workflows/windows-build.yml` for manual or `v*` tag builds
  on `windows-2022` with Node 20 and Python 3.12. It runs the same
  PowerShell path and uploads the installer plus `SHA256SUMS.txt`.
  Signing remains optional through `CSC_LINK` / `CSC_KEY_PASSWORD` secrets.
- Added `scripts/verify-windows-package.mjs` to verify installer presence,
  SHA-256 sums, `win-unpacked` resources, target-only binaries, SBOM
  version, licenses, 137 shapes, and, on Windows, execution of the bundled
  engine/FFmpeg/FFprobe/Whisper binaries including a denoise bench.
- Changed electron-builder resources so FFmpeg, the native engine, and
  Whisper are copied per target platform only; a Windows package no longer
  receives Linux/macOS engine or Whisper directories through global
  `extraResources`.
- Fixed `build:native` / `test:native` to select Release explicitly on
  multi-config CMake generators such as Visual Studio.
- This environment still has not built or run the Windows installer; see
  `RELEASE-6.0.1-PHASE2-REPORT.md` for the verification actually performed
  and the remaining Windows/CI acceptance steps.
