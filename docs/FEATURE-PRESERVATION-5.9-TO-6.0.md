# Feature Preservation Matrix — 5.9.0 → 6.0.0

Rule: no 5.9 feature deleted, disabled or weakened. Evidence = full test
suite 642/642 (574 from 5.9 + 68 new engine tests) + Electron smoke
(ok:true, 0 console errors, 137 shape cells) + ctest 8/8, all run in the
build environment on 2026-12-23.

| 5.9 area | 6.0 state |
|---|---|
| Timeline: slim tracks, divider control, click-to-seek/scrub, two-row tools | Preserved (smoke + tests) |
| Track lock/mute/hide enforced in core | Preserved |
| Properties panel (grouped), instant properties, 8-point transform + Warp | Preserved |
| Double-click inline text editing | Preserved |
| Blending options (12 modes + stroke/overlays/glow) | Preserved |
| Two-level library, drag everything to timeline, free text, local fonts | Preserved (137 shapes verified) |
| Developer info window from 4.4.5 | Preserved |
| Project settings (dims/fps/sample rate/background) | Preserved |
| Bulk edit (properties/add/move/copy/split/trim/align) | Preserved |
| Media library, 473-item catalog, virtualization, proxies (light preview copies) | Preserved |
| Color/LUT/scopes/chroma, audio mixer/EQ/loudness/ducking | Preserved |
| Keyframes, tracking, stabilization, captions, Whisper transcription | Preserved |
| Templates/transitions/effects/motion/shapes/emoji/social | Preserved |
| Export MP4/MOV/WebM/GIF/WAV/MP3, queue, atomic output, ffprobe verify | Preserved + hybrid routing |
| Project save/restore, recovery, preferences (engine60 migrates from 5.9 files) | Preserved + tested migration |
| Arabic/English UI, RTL, translation guard | Preserved (new strings translated) |
| Electron security: isolation, sandbox, CSP, allowlisted validated IPC | Preserved; 2 new validated channels |

## Added in 6.0 (nothing replaced)
Native C++ core, hybrid scheduler + modes, render graph/dirty tracking,
byte-bounded frame cache, perf monitor, device detection, HW-encoder
probe + routing, native export-frame enhance, engine settings section
with real benchmark button.

## Explicit limits
No GPU in build environment (no `/dev/dri`, WebGL2 blocklisted): CUDA/
Vulkan/Metal scaffolds not compiled or executed; HW encoders listed by
FFmpeg failed the real probe here. Windows/macOS packages cross-built,
not run; native binaries for them not built here. HTML trial has no
native core (honest stubs).
