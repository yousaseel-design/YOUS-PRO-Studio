# YOUS-PRO Studio 6.0.1 — Native Engine Core (`native/`)

A real C++17 engine core for YOUS-PRO Studio: runtime SIMD dispatch,
a work-stealing thread pool, RGBA frame operations, float32 audio
operations, device detection, a backend abstraction, and a
`yous-engine` executable with a CLI and a binary serve protocol
(intended to be spawned by the Electron main process).

## Layout

```
native/
  CMakeLists.txt
  include/yous_engine.h        public API
  src/
    core/    engine.cpp, json_min.h (dependency-free JSON for the protocol)
    cpu/     thread_pool.cpp   work-stealing pool (deque per worker)
    simd/    dispatch.cpp      CPUID + XCR0 detection, level selection
             color_scalar.cpp  reference kernel / correctness oracle
             color_sse2.cpp    SSE2 kernel (4 px/iter)
             color_avx2.cpp    AVX2 kernel (8 px/iter, planar channels)
             color_avx512.cpp  AVX-512F+BW kernel (16 px/iter, opt-in)
             color_neon.cpp    ARM NEON kernel, guarded by __ARM_NEON__
    frame/   frame_ops.cpp     color, box blur, denoise, sharpen, blend, flip
    audio/   audio_ops.cpp     gain / pan / peak limiter (float32)
    device/  device.cpp        cores, SIMD, /dev/dri, GPU env presence
    gpu/     backend.cpp       IBackend + fully implemented CPU backend
             cuda_backend.cpp / vulkan_backend.cpp / metal_backend.cpp
                               scaffolds, see "GPU status" below
    main.cpp                   yous-engine CLI + serve protocol
  tests/   test_engine.cpp (ctest cases), test_protocol.py
```

## Building

### Linux

```sh
cmake -S native -B native/build
cmake --build native/build -j4
ctest --test-dir native/build --output-on-failure
./native/build/yous-engine info
```

Requires a C++17 compiler (GCC 13 / Clang) and CMake ≥ 3.20. No other
dependencies.

### Windows (MSVC)

From a "Developer Command Prompt" (or any shell with CMake + VS 2022):

```bat
cmake -S native -B native\build -G "Visual Studio 17 2022" -A x64
cmake --build native\build --config Release -j
ctest --test-dir native\build -C Release --output-on-failure
native\build\Release\yous-engine.exe info
```

Per-file ISA flags are set automatically (`/arch:AVX2`, `/arch:AVX512`
for the respective kernel files only; SSE2 is the x64 baseline). The
serve protocol switches stdin/stdout to binary mode on Windows.
**Not yet built/tested on Windows** — this is the documented route, not
a verified result.

### macOS

```sh
cmake -S native -B native/build
cmake --build native/build -j
ctest --test-dir native/build --output-on-failure
```

On Apple Silicon the NEON kernel is selected automatically
(`__ARM_NEON__` is defined by the compiler; NEON is baseline on
AArch64). On Intel Macs the x86 dispatch applies.
**Not yet built/tested on macOS** (no Apple hardware in the current
dev environment); the NEON kernel in particular has never been
compiled or run — treat it as unreviewed until it passes `ctest` on
ARM hardware.

## SIMD dispatch

Detection uses CPUID feature bits **and** OS register-state checks
(XCR0 YMM/ZMM bits), so AVX/AVX-512 code never runs where the OS has
not enabled the register state. Only the kernel translation units are
compiled with ISA flags; the rest of the binary is portable.

Default ceiling on x86 is **AVX2** even when AVX-512 is present:
for byte-oriented frame work AVX-512 measured no faster than AVX2 on
the dev machine (memory-bound), and it can trigger frequency
throttling on some parts. Opt in explicitly:

```sh
YOUS_SIMD=avx512 ./native/build/yous-engine bench --op color
YOUS_SIMD=scalar|sse2|avx2|neon    # other overrides; capped by hardware
```

An unsupported/unknown override falls back to
the default instead of failing.

Currently the **color** operation has SIMD kernels. Blur, sharpen,
blend and flip are scalar (integer-optimised where it matters) and
parallelised across rows by the thread pool.

## CLI

```sh
yous-engine info
# {"engine":"yous-engine","version":"6.0.1","os":"linux","arch":"x86_64",
#  "logicalCores":4,"simd":"avx2","cpu":{...},"hasDri":false,
#  "gpuEnvPresent":[],"backends":[...]}

yous-engine bench --width 1920 --height 1080 --frames 120 --threads 4 --op color
# {"ms":283.761,"msPerFrame":2.365,"fps":422.89,"checksum":"0x...",
#  "threads":4,"simd":"avx2","width":1920,"height":1080,"frames":120,"op":"color"}
```

`ms` is total wall time for `--frames` frames after one warmup frame;
`--threads 0` means "all logical cores". Bench ops: `color`
(brightness .05 / contrast 1.1 / saturation 1.2), `blur` (radius 4),
`blend` (overlay, opacity .65) on deterministic pseudo-random frames,
so checksums are reproducible across runs and thread counts.

## Serve protocol

`yous-engine serve [--threads T]` speaks a binary protocol on
stdin/stdout. Every message, in both directions:

```
uint32 LE headerLength | header JSON (UTF-8) | payload (payloadBytes)
```

The header always carries `payloadBytes` (0 when there is no payload).
Commands are selected by the header's `cmd` field:

| cmd | header fields | payload in | reply |
|---|---|---|---|
| `info` | — | — | capability JSON (same as CLI `info`, plus `ok`) |
| `processFrame` | `op,width,height,params` | RGBA frame(s) | `{ok,ms,checksum,payloadBytes}` + processed RGBA |
| `processAudio` | `frames,channels,gainDb,pan,ceilingDb,limiter?` | interleaved float32 | `{ok,ms,checksum,payloadBytes}` + processed float32 |
| `bench` | `width,height,frames,threads,op` | — | bench JSON + `ok` |
| `shutdown` | — | — | `{ok:true}`, then exit 0 |

`processFrame` ops: `color` (`params.brightness/contrast/saturation`),
`blur` (`params.radius`), `sharpen` (`params.amount`), `flip`,
`blend` (`params.mode` = multiply/screen/overlay, `params.opacity`;
payload = base frame followed by top frame, reply = one frame).
Checksums are FNV-1a 64-bit, hex strings (JSON numbers can't hold
u64 exactly).

Safety limits: header ≤ 1 MiB, payload ≤ 512 MiB, frames ≤ 64 MP and
≤ 32768 px per side, audio ≤ 50M frames / 8 channels, and
`payloadBytes` must exactly match the declared dimensions. Violations
reply `{"ok":false,"error":"...","payloadBytes":0}` and the server
keeps running — except when the stream cannot be resynchronised
(oversized or unparseable header, oversized payload), where it replies
with an error and exits gracefully. Clean EOF on stdin exits 0.

## Measured performance (dev VM, 2026-12-23)

Environment: Linux x86_64 VM, Intel Xeon Platinum 8321HC @ 1.40 GHz,
4 vCPUs visible but the VM is CPU-quota-limited to ~1.5 cores, so
4-thread runs **cannot** scale here and sometimes lose to 1 thread —
that is an environment limit, not a pool property (the pool's
correctness under stealing is covered by tests). Expect substantially
better absolute numbers and real thread scaling on a desktop CPU.
Run-to-run variance on this shared VM is large (±30%+); treat these
as order-of-magnitude, reproducible-checksum measurements.

| op | size | frames | threads | ms/frame | fps |
|---|---|---|---|---|---|
| color (AVX2) | 1920×1080 | 120 | 1 | 2.65 | 377 |
| color (AVX2) | 1920×1080 | 120 | 4 | 2.37 | 423 |
| blur r=4 | 1920×1080 | 120 | 1 | 34.35 | 29 |
| blur r=4 | 1920×1080 | 120 | 4 | 42.78 | 23 |
| blend overlay | 1920×1080 | 120 | 1 | 59.39 | 17 |
| blend overlay | 1920×1080 | 120 | 4 | 68.29 | 15 |
| color (AVX2) | 3840×2160 | 60 | 1 | 9.91 | 101 |
| color (AVX2) | 3840×2160 | 60 | 4 | 13.25 | 75 |
| blur r=4 | 3840×2160 | 60 | 1 | 135.31 | 7.4 |
| blur r=4 | 3840×2160 | 60 | 4 | 185.21 | 5.4 |
| blend overlay | 3840×2160 | 60 | 1 | 279.96 | 3.6 |
| blend overlay | 3840×2160 | 60 | 4 | 285.12 | 3.5 |

Reference points: scalar color at 1080p measured 57.3 ms/frame
(17 fps) vs 2.65 ms AVX2 — a ~21× SIMD speedup. AVX-512 opt-in
measured 2.68 ms/frame, i.e. no gain over AVX2 here.

## GPU status — explicit limits

**No GPU backend is implemented.** What exists is a real backend
abstraction (`yous::IBackend`, `list_backends()`, `make_backend()`)
with a fully working CPU backend, plus three scaffold translation
units guarded by CMake options:

```sh
cmake -S native -B native/build -DYOUS_WITH_CUDA=ON    # needs CUDA toolkit + NVIDIA GPU
cmake -S native -B native/build -DYOUS_WITH_VULKAN=ON  # needs Vulkan SDK + Vulkan GPU/driver
cmake -S native -B native/build -DYOUS_WITH_METAL=ON   # Apple platforms + Xcode only
```

If the toolkit/SDK/platform is missing, CMake configure fails with a
clear message (verified on this machine for all three). Even with the
toolkit present, the scaffolds currently only report themselves
unavailable with a reason — there are no CUDA/Vulkan/Metal kernels,
and nothing in `info` output claims otherwise. Real GPU kernels must
be developed and tested on actual GPU hardware (this dev VM has no
GPU and no `/dev/dri`).

## Other honest limits

- Windows and macOS builds are documented above but **not yet
  compiled or tested**; only Linux x86_64 (g++ 13, CMake 3.28) is
  verified, including the full ctest suite (8/8).
- The NEON kernel is compile-guarded and untested on ARM.
- Only `color` has SIMD kernels; blur/sharpen/blend/flip are scalar +
  row-parallel. Blend/blur integer approximations are within 1 LSB
  of the float reference (blur reciprocal division is exact for
  radius ≤ 19).
- The audio limiter assumes a nominal 48 kHz stream for its
  attack/release coefficients; the ceiling itself is guaranteed by a
  final clamp at any sample rate.
- No Electron integration yet: spawning `yous-engine serve` from the
  main process and wiring IPC is the next step, not part of this core.
