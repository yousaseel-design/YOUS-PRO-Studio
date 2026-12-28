# YOUS-PRO Studio 6.0 — Hybrid Media Engine Architecture

Base: 5.9.0 source only (backup in `backup-5.9/`, SHA-256
`cfeb78ca…7556bc`). Nothing from 5.9 was removed; the engine is layered
under the existing Timeline / Properties / Library / export paths.

## Components

| Component | Where | Status in this build |
|---|---|---|
| C++ core (`yous-engine`) | `native/` (CMake, C++17) | Built + tested on Linux x64 |
| CPU engine: work-stealing thread pool | `native/src/cpu/thread_pool.cpp` | Real; 20k-task exact-once test |
| SIMD dispatch (CPUID + XCR0) | `native/src/simd/` scalar/SSE2/AVX2/AVX-512, NEON guarded | AVX2 selected here; NEON not compiled here |
| Frame ops | color / box blur / sharpen / blend / flip, row-parallel | Real, ≤1 LSB vs scalar reference |
| Audio ops | gain/pan/limiter float32 | Real, ceiling guaranteed |
| Device detection | cores, SIMD flags, `/dev/dri`, GPU env names | Real |
| GPU backends CUDA/Vulkan/Metal | `native/src/gpu/` scaffolds behind CMake options | **Not compiled, not executed** — report `available:false` with reason; enabling without the toolkit fails at CMake |
| Hybrid scheduler | `src/core/engine60.ts` `decideRoute60` | Real decision logic, 63 unit tests |
| Render graph + dirty nodes | `src/core/engine60.ts` | Real, hash-stable |
| Frame cache (byte LRU) | `src/core/engine60.ts` `FrameCache60` | Real |
| Perf monitor / bench summary | `src/core/engine60.ts` | Real |
| Electron integration | `src/main/nativeEngine60.ts`, IPC `engine:info`/`engine:bench` | Real; renderer sends only enums/numbers |
| HW encode (NVENC/QSV/AMF/VA-API/VideoToolbox) | `src/main/mediaJobs.ts` args + main-process probe | Args real; **probe failed here (no GPU device)** so exports used software encode and said so |
| Preview GPU | existing WebGL2 compositor; Canvas2D = CPU path | WebGL2 blocklisted in build VM; Canvas2D measured |
| Export frame enhance | native sharpen/denoise per frame before encode | Real when binary present; explicit failure when absent |

## Routing rules (Auto / CPU Only / GPU Preferred / GPU Only)

- `cpu-only` never selects GPU. `gpu-only` with no proven GPU path returns
  `unavailable` and the export fails loudly — no silent fallback.
- `gpu-preferred` falls back to CPU with the reason stated.
- `auto` uses per-task byte thresholds (transfer-cost model documented in
  code as an estimate, labelled "estimate, not measurement" in the UI
  strings) and CPU strength.
- A hardware encoder listed by `ffmpeg -encoders` is **not** proof: main
  probes it with a real 5-frame encode before any job may use it.

## Protocol & security

Main spawns one persistent `yous-engine serve` child (no shell), framed
binary protocol (uint32 LE header + JSON + payload), size/time bounds,
one restart then explicit unavailability. Binary resolution is main-only:
`$YOUS_NATIVE_DIR`, `<resources>/native/<platform>-<arch>`, dev
`native/build`. Electron isolation/sandbox/CSP/allowlisted IPC unchanged;
new channels validate every field.

## Platform truth

- Linux x64: built, unit-tested (ctest 8/8), Electron smoke run, packaged.
- Windows/macOS: packages cross-built and structurally checked only;
  **not run** on those systems; native binary not built for them here
  (placeholder README in the package, app reports engine unavailable and
  falls back explicitly). Build instructions in `native/README.md`.
- No GPU exists in the build environment (`/dev/dri` absent, WebGL2
  blocklisted): no GPU acceleration is claimed for this build.
