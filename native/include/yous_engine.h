// YOUS-PRO Studio 6.0 — native engine core (C++17).
//
// Public API of the native core: CPU/SIMD capability detection, a
// work-stealing thread pool, RGBA frame operations, float32 audio
// operations, device detection and a backend abstraction (CPU backend
// implemented; CUDA/Vulkan/Metal are compile-time-guarded scaffolds that
// honestly report themselves unavailable — see native/README.md).
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace yous {

// ---------------------------------------------------------------- SIMD ----
enum class SimdLevel { Scalar, SSE2, AVX2, AVX512, NEON };

const char* simd_name(SimdLevel level);

struct CpuCaps {
  bool sse2 = false;
  bool avx2 = false;       // includes OS YMM-state check
  bool avx512f = false;    // includes OS ZMM-state check
  bool avx512bw = false;
  bool fma = false;
  bool neon = false;       // ARM NEON (compile-time on AArch64)
  unsigned logical_cores = 1;
};

CpuCaps detect_cpu();

// Pure selection logic (testable): `override_name` may be nullptr or one of
// "scalar", "sse2", "avx2", "avx512", "neon". The result never exceeds what
// `caps` supports. Without an override the default ceiling is AVX2 on x86
// (AVX-512 is opt-in via override: wider vectors are not always faster for
// byte-oriented frame work and can trigger frequency throttling on some
// parts). On ARM the default is NEON when present.
SimdLevel select_simd(const CpuCaps& caps, const char* override_name);

// Active level for this process: select_simd(detect_cpu(), getenv("YOUS_SIMD")).
SimdLevel active_simd();

// ----------------------------------------------------------- Thread pool --
// Work-stealing pool: every worker owns a deque; the owner pops from the
// back (LIFO, cache-friendly), idle workers steal from the front of other
// workers' deques (oldest/largest chunk first).
class ThreadPool {
 public:
  explicit ThreadPool(std::size_t workers);
  ~ThreadPool();
  ThreadPool(const ThreadPool&) = delete;
  ThreadPool& operator=(const ThreadPool&) = delete;

  std::size_t workers() const;
  void submit(std::function<void()> task);
  void wait_idle();

  // Runs fn(begin, end) over [0, count) split into chunks across workers.
  // Blocks until all chunks finished. Runs inline when count is tiny.
  void parallel_for(std::size_t count, std::size_t min_chunk,
                    const std::function<void(std::size_t, std::size_t)>& fn);

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

// ---------------------------------------------------------------- Frames --
// RGBA8, row-major. stride_bytes == 0 means tightly packed (width * 4).
struct FrameView {
  std::uint8_t* data = nullptr;
  int width = 0;
  int height = 0;
  std::size_t stride_bytes = 0;
  std::size_t stride() const {
    return stride_bytes ? stride_bytes
                        : static_cast<std::size_t>(width) * 4u;
  }
  bool valid() const { return data && width > 0 && height > 0; }
};

struct ColorParams {
  float brightness = 0.0f;  // additive, -1..1 (0 = identity)
  float contrast = 1.0f;    // multiplicative around 0.5 (1 = identity)
  float saturation = 1.0f;  // 0 = grayscale, 1 = identity
};

// In-place color adjustment. Alpha is preserved. Dispatches to the active
// SIMD kernel; rows are split across `pool` when given.
void color_adjust(FrameView frame, const ColorParams& params,
                  ThreadPool* pool = nullptr);
// Reference scalar implementation (also the correctness oracle for tests).
void color_adjust_scalar(FrameView frame, const ColorParams& params);

// Separable box blur, edge-clamped, all four channels. src and dst must
// not overlap. radius is clamped to [1, 64].
void box_blur(const FrameView& src, FrameView dst, int radius,
              ThreadPool* pool = nullptr);

// 3x3 sharpen: center 1+4*amount, orthogonal neighbours -amount.
// Alpha is copied from src. src and dst must not overlap.
void sharpen(const FrameView& src, FrameView dst, float amount,
             ThreadPool* pool = nullptr);

// Edge-aware spatial denoise. strength is clamped to [0, 1].
void denoise(const FrameView& src, FrameView dst, float strength,
             ThreadPool* pool = nullptr);

enum class BlendMode { Multiply, Screen, Overlay };
bool blend_mode_from_name(const std::string& name, BlendMode& out);
const char* blend_mode_name(BlendMode mode);

// dst = mix(base, blend(base, top), opacity) per RGB channel.
// Alpha: out = topA*opacity + baseA*(1 - topA*opacity).
void blend(const FrameView& base, const FrameView& top, FrameView dst,
           BlendMode mode, float opacity, ThreadPool* pool = nullptr);

// Vertical flip. src.data == dst.data is allowed (in-place row swap).
void flip_vertical(const FrameView& src, FrameView dst,
                   ThreadPool* pool = nullptr);

// FNV-1a 64-bit checksum (stable across runs/platforms).
std::uint64_t checksum(const std::uint8_t* data, std::size_t size);

// ----------------------------------------------------------------- Audio --
struct AudioParams {
  float gain_db = 0.0f;
  float pan = 0.0f;         // -1 (left) .. 1 (right), stereo only
  float ceiling_db = -1.0f; // limiter ceiling, <= 0 dBFS
  bool limiter = true;
};

// In-place gain + pan + peak limiter on interleaved float32.
// Pan uses a linear law that never boosts (center = unity on both sides).
// The limiter uses a smoothed gain-reduction envelope plus a final clamp,
// so |sample| <= 10^(ceiling_db/20) is guaranteed on output.
void process_audio(float* interleaved, std::size_t frames, int channels,
                   const AudioParams& params);

// ---------------------------------------------------------------- Device --
struct DeviceInfo {
  std::string os;    // "linux" / "windows" / "macos" / "unknown"
  std::string arch;  // "x86_64" / "arm64" / "unknown"
  CpuCaps cpu;
  SimdLevel simd = SimdLevel::Scalar;
  bool has_dri = false;          // /dev/dri exists (Linux GPU device nodes)
  std::vector<std::string> gpu_env_present;  // names only, never values
};

DeviceInfo detect_device();
std::string device_info_json(const DeviceInfo& info);

// --------------------------------------------------------------- Backends --
enum class BackendKind { CPU, CUDA, Vulkan, Metal };

struct BackendInfo {
  BackendKind kind = BackendKind::CPU;
  std::string name;
  bool available = false;
  std::string reason;  // why unavailable (empty when available)
};

class IBackend {
 public:
  virtual ~IBackend() = default;
  virtual BackendInfo info() const = 0;
  virtual bool color_adjust(FrameView frame, const ColorParams& params,
                            std::string& error) = 0;
};

std::vector<BackendInfo> list_backends();
// Returns nullptr and fills `error` when the backend is unavailable.
std::unique_ptr<IBackend> make_backend(BackendKind kind, std::size_t threads,
                                       std::string& error);

}  // namespace yous
