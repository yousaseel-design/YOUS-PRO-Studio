# Cross-Platform Report — 6.0.0

| Platform | Built | Structurally checked | Actually run | Native engine binary |
|---|---|---|---|---|
| Linux x64 | Yes (AppImage + tar.gz) | Yes | **Yes** — Electron smoke under Xvfb, ok:true, 0 console errors; ctest 8/8; bench measured | Built here, bundled |
| Windows x64 | Cross-built zip from Linux | PE/structure only | **No** — no Windows in build environment | Not built here; placeholder README, app reports unavailable + explicit fallback |
| macOS x64/arm64 | Cross-built zips from Linux | Structure only | **No** — no macOS in build environment; no DMG/notarization from Linux | Not built here; placeholder README |

Unsigned packages (no signing certificate / Apple account provided).
SmartScreen/Gatekeeper warnings expected. GPU paths (NVENC/QSV/AMF/
VA-API/VideoToolbox, CUDA/Vulkan/Metal) are implemented as routing +
probe + guarded scaffolds but were **not executed on any GPU** in this
environment; on a machine with a real GPU the probe encode decides.
