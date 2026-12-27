# YOUS-PRO Studio 6.0.0 — Hybrid Media Engine — Release Report

Base: 5.9.0 only. Backup before edits: `backup-5.9/` (SHA-256
`cfeb78ca2a1668edec2951df7e5ab02cfea6a4c93c7609642563c8fafd7556bc`).
Original 4.4.5 untouched (293 files, backup hash `48fc9285…a76b`).
Shapes: اصيل's 137 PNGs only.

## Delivered
- Full source (incl. `native/` C++ core + Electron integration + build files)
- Single-file HTML trial (no native core; honest stubs)
- Linux AppImage + tar.gz (native engine bundled), Windows x64 zip,
  macOS x64 + arm64 zips — all unsigned, cross-built where noted
- `docs/FEATURE-PRESERVATION-5.9-TO-6.0.md`, `docs/ENGINE-6.0-ARCHITECTURE.md`,
  `docs/BENCHMARK-6.0.md` (+ `bench-engine60.json`), `docs/CROSS-PLATFORM-6.0.md`

## What is real here
- C++17 core built from scratch, ctest **8/8**: work-stealing pool,
  CPUID/XCR0 SIMD dispatch (AVX2 selected; AVX-512 opt-in, no gain here),
  color/blur/sharpen/blend/flip, audio gain/pan/limiter, device detection,
  framed serve protocol with hostile-input bounds.
- Hybrid scheduler/render graph/frame cache/perf monitor in TypeScript,
  63 unit tests; integration tests 5 (preferences migration, HW args,
  IPC validation, native client against the real binary).
- Full suite **642/642** (574 preserved from 5.9 + 68 new), Electron
  smoke under Xvfb ok:true, 0 console errors, 137 shape cells.
- Export routing: HW encoder only after a proven probe encode; GPU Only
  fails explicitly without one; native sharpen/denoise per export frame.
- Measured bench (VM, ~1.5 CPU quota): native color 1080p 563–709 fps vs
  JS 31 fps; 4K color 86 fps vs JS 7 fps. Blur/blend scalar+parallel are
  slower (1080p blur ~28 fps). Full table in `docs/BENCHMARK-6.0.md`.

## Explicit limits (not claimed)
- **No GPU acceleration proven**: build VM has no GPU (`/dev/dri` absent,
  WebGL2 blocklisted). NVENC/QSV/VA-API encoders are listed by FFmpeg but
  every probe encode failed for lack of a device. CUDA/Vulkan/Metal are
  guarded scaffolds, not compiled or executed.
- Windows/macOS packages cross-built + structurally checked only, never
  run on those systems; native binaries for them not built here (app
  reports unavailable, explicit fallback; build via `native/README.md`).
- Unsigned, no NSIS/DMG from Linux, no update server, no signing.
- HTML trial: no native core/FFmpeg/MP4/Whisper; not tested on اصيل's phone.
- SIMD kernels for color only; NEON never compiled here.
