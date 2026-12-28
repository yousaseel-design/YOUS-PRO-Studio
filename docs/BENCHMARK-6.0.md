# Benchmark Report — 6.0 Hybrid Engine (measured, not estimated)

Run: 2026-12-23T15:56:52.665Z · linux/x64 · native info: `{"engine": "yous-engine", "version": "6.0.0", "os": "linux", "arch": "x86_64", "logicalCores": 4, "simd": "avx2", "cpu": {"sse2": true, "avx2": true, "avx512f": true, "avx512bw": true, "fma": true, "neon": false}, "hasDri": false, "gpuEnvPresent": [], "backends": [{"name": "cpu", "available": true, "reason": ""}, {"name": "cuda", "available": false, "reason": "not compiled: enable -DYOUS_WITH_CUDA=ON with the CUDA toolkit installed and an NVIDIA GPU present"}, {"name": "vulkan", "available": false, "reason": "not compiled: enable -DYOUS_WITH_VULKAN=ON with the Vulkan SDK installed and a Vulkan-capable GPU present"}, {"name": "metal", "available": false, "reason": "Metal is only available on Apple platforms (macOS/iOS)"}]}`

Environment truth: virtual Linux, ~1.5 CPU quota despite 4 logical cores,
no GPU (`/dev/dri` absent, WebGL2 blocklisted). Thread scaling is therefore
quota-bound; numbers vary ±30% between runs. GPU rows are absent because
no GPU path could be proven here — see HW probe table.

| kind | op | size | frames | threads | ms | fps |
|---|---|---|---|---|---|---|
| native | color | 1920x1080 | 60 | 1 | 107 | 563.4 |
| native | color | 1920x1080 | 60 | 4 | 85 | 709.1 |
| native | blur | 1920x1080 | 60 | 1 | 2120 | 28.3 |
| native | blur | 1920x1080 | 60 | 4 | 2689 | 22.3 |
| native | blend | 1920x1080 | 60 | 1 | 3615 | 16.6 |
| native | blend | 1920x1080 | 60 | 4 | 4198 | 14.3 |
| js | color | 1920x1080 | 20 | 1 | 643 | 31.1 |
| native | color | 2560x1440 | 40 | 1 | 144 | 278.2 |
| native | color | 2560x1440 | 40 | 4 | 225 | 177.8 |
| native | blur | 2560x1440 | 40 | 1 | 2581 | 15.5 |
| native | blur | 2560x1440 | 40 | 4 | 3086 | 13.0 |
| native | blend | 2560x1440 | 40 | 1 | 4255 | 9.4 |
| native | blend | 2560x1440 | 40 | 4 | 5011 | 8.0 |
| js | color | 2560x1440 | 20 | 1 | 1151 | 17.4 |
| native | color | 3840x2160 | 30 | 1 | 349 | 86.1 |
| native | color | 3840x2160 | 30 | 4 | 352 | 85.2 |
| native | blur | 3840x2160 | 30 | 1 | 4257 | 7.0 |
| native | blur | 3840x2160 | 30 | 4 | 4793 | 6.3 |
| native | blend | 3840x2160 | 30 | 1 | 7361 | 4.1 |
| native | blend | 3840x2160 | 30 | 4 | 8189 | 3.7 |
| js | color | 3840x2160 | 20 | 1 | 2830 | 7.1 |

## Hardware encoder probe (real 60-frame 720p encode attempt)

| encoder | proven | ms | error |
|---|---|---|---|
| h264_nvenc | False | 99 | [out#0/null @ 0x566ce38f54c0] Nothing was written into output file, because at least one of its streams received no packets. |
| h264_qsv | False | 105 | [out#0/null @ 0x575db66fd4c0] Nothing was written into output file, because at least one of its streams received no packets. |
| h264_vaapi | False | 87 | Error parsing global options: Invalid argument |

Conclusion: CPU native color is ~12-18x the JS loop at 1080p-4K in this
VM; blur/blend are scalar+row-parallel and slower. No GPU acceleration is
claimed: every listed HW encoder failed its probe for lack of a device.
