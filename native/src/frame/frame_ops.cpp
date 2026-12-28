// Frame operations: color (SIMD-dispatched), separable box blur,
// sharpen, blend modes, vertical flip. Rows are parallelised through
// the work-stealing pool when one is supplied.
#include "yous_engine.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

#include "../simd/kernels.h"

namespace yous {
namespace {

using RowFn = std::function<void(int y_begin, int y_end)>;

void parallel_rows(int height, ThreadPool* pool, const RowFn& fn) {
  if (!pool || height < 8) {
    fn(0, height);
    return;
  }
  pool->parallel_for(static_cast<std::size_t>(height), 4,
                     [&](std::size_t b, std::size_t e) {
                       fn(static_cast<int>(b), static_cast<int>(e));
                     });
}

std::uint8_t clamp_u8(float v) {
  v = v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
  return static_cast<std::uint8_t>(v * 255.0f + 0.5f);
}

int clampi(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

}  // namespace

void color_adjust_scalar(FrameView frame, const ColorParams& params) {
  if (!frame.valid()) return;
  for (int y = 0; y < frame.height; ++y)
    detail::color_kernel_scalar(frame.data + frame.stride() * y, frame.width,
                                params);
}

void color_adjust(FrameView frame, const ColorParams& params,
                  ThreadPool* pool) {
  if (!frame.valid()) return;
  using Kernel = void (*)(std::uint8_t*, int, const ColorParams&);
  Kernel kernel = detail::color_kernel_scalar;
  switch (active_simd()) {
    case SimdLevel::SSE2: kernel = detail::color_kernel_sse2; break;
    case SimdLevel::AVX2: kernel = detail::color_kernel_avx2; break;
    case SimdLevel::AVX512: kernel = detail::color_kernel_avx512; break;
    case SimdLevel::NEON: kernel = detail::color_kernel_neon; break;
    case SimdLevel::Scalar: break;
  }
  parallel_rows(frame.height, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y)
      kernel(frame.data + frame.stride() * static_cast<std::size_t>(y),
             frame.width, params);
  });
}

void box_blur(const FrameView& src, FrameView dst, int radius,
              ThreadPool* pool) {
  if (!src.valid() || !dst.valid()) return;
  radius = clampi(radius, 1, 64);
  const int w = src.width, h = src.height;
  const int window = 2 * radius + 1;
  // Multiply by reciprocal instead of integer-dividing every byte
  // (int division costs ~20+ cycles/byte and dominated this op).
  // Exact for radius <= 19; beyond that a result can be 1 LSB low in
  // rare cases, which is immaterial for a blur.
  const float inv_window = 1.0f / static_cast<float>(window);
  const int half_window = window / 2;
  // Reused scratch: allocating a full frame per call would mmap/munmap
  // and page-fault megabytes every frame. thread_local keeps concurrent
  // callers on different threads independent.
  thread_local std::vector<std::uint8_t> tmp;
  const std::size_t need = static_cast<std::size_t>(w) * h * 4;
  if (tmp.size() < need) tmp.resize(need);
  FrameView tmp_view{tmp.data(), w, h, 0};

  // Horizontal pass: src -> tmp, sliding-window sums per channel.
  parallel_rows(h, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y) {
      const std::uint8_t* in = src.data + src.stride() * y;
      std::uint8_t* out = tmp_view.data + tmp_view.stride() * y;
      int sum[4] = {0, 0, 0, 0};
      for (int x = -radius; x <= radius; ++x) {
        const std::uint8_t* p = in + static_cast<std::size_t>(clampi(x, 0, w - 1)) * 4;
        for (int c = 0; c < 4; ++c) sum[c] += p[c];
      }
      for (int x = 0; x < w; ++x) {
        std::uint8_t* o = out + static_cast<std::size_t>(x) * 4;
        for (int c = 0; c < 4; ++c)
          o[c] = static_cast<std::uint8_t>(
              static_cast<float>(sum[c] + half_window) * inv_window);
        const std::uint8_t* sub =
            in + static_cast<std::size_t>(clampi(x - radius, 0, w - 1)) * 4;
        const std::uint8_t* add =
            in + static_cast<std::size_t>(clampi(x + radius + 1, 0, w - 1)) * 4;
        for (int c = 0; c < 4; ++c) sum[c] += add[c] - sub[c];
      }
    }
  });

  // Vertical pass: tmp -> dst.
  parallel_rows(h, pool, [&](int y0, int y1) {
    std::vector<int> col_sum(static_cast<std::size_t>(w) * 4, 0);
    for (int y = y0; y < y1; ++y) {
      // Rebuild column sums for this row (edge-clamped). Rows are
      // processed in chunks by possibly several workers, so each chunk
      // maintains its own running sums from its first row.
      if (y == y0) {
        std::fill(col_sum.begin(), col_sum.end(), 0);
        for (int dy = -radius; dy <= radius; ++dy) {
          const std::uint8_t* row =
              tmp_view.data +
              tmp_view.stride() * static_cast<std::size_t>(clampi(y + dy, 0, h - 1));
          for (int i = 0; i < w * 4; ++i) col_sum[i] += row[i];
        }
      }
      std::uint8_t* out = dst.data + dst.stride() * static_cast<std::size_t>(y);
      const int* __restrict__ cs = col_sum.data();
      std::uint8_t* __restrict__ o = out;
      for (int i = 0; i < w * 4; ++i)
        o[i] = static_cast<std::uint8_t>(
            static_cast<float>(cs[i] + half_window) * inv_window);
      if (y + 1 < y1) {
        const std::uint8_t* sub =
            tmp_view.data +
            tmp_view.stride() * static_cast<std::size_t>(clampi(y - radius, 0, h - 1));
        const std::uint8_t* add =
            tmp_view.data +
            tmp_view.stride() *
                static_cast<std::size_t>(clampi(y + radius + 1, 0, h - 1));
        int* __restrict__ cs = col_sum.data();
        const std::uint8_t* __restrict__ a = add;
        const std::uint8_t* __restrict__ b = sub;
        for (int i = 0; i < w * 4; ++i) cs[i] += a[i] - b[i];
      }
    }
  });
}

void sharpen(const FrameView& src, FrameView dst, float amount,
             ThreadPool* pool) {
  if (!src.valid() || !dst.valid()) return;
  const int w = src.width, h = src.height;
  const float center = 1.0f + 4.0f * amount;
  parallel_rows(h, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y) {
      const int yu = clampi(y - 1, 0, h - 1);
      const int yd = clampi(y + 1, 0, h - 1);
      const std::uint8_t* row = src.data + src.stride() * y;
      const std::uint8_t* row_u = src.data + src.stride() * yu;
      const std::uint8_t* row_d = src.data + src.stride() * yd;
      std::uint8_t* out = dst.data + dst.stride() * static_cast<std::size_t>(y);
      for (int x = 0; x < w; ++x) {
        const int xl = clampi(x - 1, 0, w - 1);
        const int xr = clampi(x + 1, 0, w - 1);
        const std::uint8_t* c = row + static_cast<std::size_t>(x) * 4;
        const std::uint8_t* l = row + static_cast<std::size_t>(xl) * 4;
        const std::uint8_t* r = row + static_cast<std::size_t>(xr) * 4;
        const std::uint8_t* u = row_u + static_cast<std::size_t>(x) * 4;
        const std::uint8_t* d = row_d + static_cast<std::size_t>(x) * 4;
        std::uint8_t* o = out + static_cast<std::size_t>(x) * 4;
        for (int ch = 0; ch < 3; ++ch) {
          const float v =
              (center * c[ch] - amount * (l[ch] + r[ch] + u[ch] + d[ch])) /
              255.0f;
          o[ch] = clamp_u8(v);
        }
        o[3] = c[3];
      }
    }
  });
}


void denoise(const FrameView& src, FrameView dst, float strength,
             ThreadPool* pool) {
  if (!src.valid() || !dst.valid()) return;
  strength = std::max(0.0f, std::min(1.0f, strength));
  if (strength <= 0.001f) {
    for (int y = 0; y < src.height; ++y)
      std::memcpy(dst.data + dst.stride() * y,
                  src.data + src.stride() * y,
                  static_cast<std::size_t>(src.width) * 4);
    return;
  }
  const int w = src.width, h = src.height;
  // 3x3 edge-aware weighted mean: spatial neighbours are down-weighted
  // when their luminance differs, preserving edges better than Gaussian blur.
  parallel_rows(h, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y) {
      std::uint8_t* out = dst.data + dst.stride() * y;
      for (int x = 0; x < w; ++x) {
        const auto* center = src.data + src.stride() * y + x * 4;
        const float lum0 = 0.2126f * center[0] + 0.7152f * center[1] + 0.0722f * center[2];
        float sums[3] = {0, 0, 0};
        float weights = 0.0f;
        for (int dy = -1; dy <= 1; ++dy) {
          const int yy = clampi(y + dy, 0, h - 1);
          const auto* row = src.data + src.stride() * yy;
          for (int dx = -1; dx <= 1; ++dx) {
            const int xx = clampi(x + dx, 0, w - 1);
            const auto* q = row + xx * 4;
            const float lum = 0.2126f * q[0] + 0.7152f * q[1] + 0.0722f * q[2];
            const float spatial = (dx == 0 && dy == 0) ? 1.0f : ((dx == 0 || dy == 0) ? 0.65f : 0.4f);
            const float diff = std::fabs(lum - lum0);
            const float range = 1.0f / (1.0f + diff * (0.025f + 0.20f * strength));
            const float wt = spatial * range * strength;
            for (int c = 0; c < 3; ++c) sums[c] += q[c] * wt;
            weights += wt;
          }
        }
        auto* o = out + x * 4;
        for (int c = 0; c < 3; ++c) {
          const float filtered = sums[c] / std::max(weights, 0.0001f);
          o[c] = static_cast<std::uint8_t>(std::max(0.0f, std::min(255.0f,
              center[c] * (1.0f - strength) + filtered * strength + 0.5f)));
        }
        o[3] = center[3];
      }
    }
  });
}

bool blend_mode_from_name(const std::string& name, BlendMode& out) {
  if (name == "multiply") { out = BlendMode::Multiply; return true; }
  if (name == "screen") { out = BlendMode::Screen; return true; }
  if (name == "overlay") { out = BlendMode::Overlay; return true; }
  return false;
}

const char* blend_mode_name(BlendMode mode) {
  switch (mode) {
    case BlendMode::Multiply: return "multiply";
    case BlendMode::Screen: return "screen";
    case BlendMode::Overlay: return "overlay";
  }
  return "multiply";
}

namespace {

// Integer blend kernel: /255 is approximated by (x*257+32768)>>16,
// which is within 1 LSB of the exact float result for all inputs
// (verified exhaustively) and avoids float conversions per channel.
inline int div255_approx(int x) { return (x * 257 + 32768) >> 16; }

template <BlendMode Mode>
void blend_rows(const FrameView& base, const FrameView& top, FrameView dst,
                int w, float opacity, ThreadPool* pool) {
  const int h = std::min({base.height, top.height, dst.height});
  const int opacity_q = static_cast<int>(opacity * 256.0f + 0.5f);
  parallel_rows(h, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y) {
      const std::uint8_t* bp = base.data + base.stride() * y;
      const std::uint8_t* tp = top.data + top.stride() * y;
      std::uint8_t* op = dst.data + dst.stride() * static_cast<std::size_t>(y);
      for (int x = 0; x < w; ++x) {
        const std::uint8_t* b = bp + static_cast<std::size_t>(x) * 4;
        const std::uint8_t* t = tp + static_cast<std::size_t>(x) * 4;
        std::uint8_t* o = op + static_cast<std::size_t>(x) * 4;
        for (int c = 0; c < 3; ++c) {
          const int bv = b[c];
          const int tv = t[c];
          int blended = 0;
          if (Mode == BlendMode::Multiply) {
            blended = div255_approx(bv * tv);
          } else if (Mode == BlendMode::Screen) {
            blended = 255 - div255_approx((255 - bv) * (255 - tv));
          } else {  // Overlay
            blended = bv < 128
                          ? std::min(255, div255_approx(2 * bv * tv))
                          : 255 - div255_approx(2 * (255 - bv) * (255 - tv));
          }
          const int scaled = (blended - bv) * opacity_q;
          const int adj = scaled >= 0 ? (scaled + 128) >> 8
                                      : -((-scaled + 128) >> 8);
          o[c] = static_cast<std::uint8_t>(bv + adj);
        }
        const int k = (t[3] * opacity_q) >> 8;  // top alpha * opacity
        o[3] = static_cast<std::uint8_t>(k + div255_approx(b[3] * (255 - k)));
      }
    }
  });
}

}  // namespace

void blend(const FrameView& base, const FrameView& top, FrameView dst,
           BlendMode mode, float opacity, ThreadPool* pool) {
  if (!base.valid() || !top.valid() || !dst.valid()) return;
  const int w = std::min({base.width, top.width, dst.width});
  opacity = opacity < 0.0f ? 0.0f : (opacity > 1.0f ? 1.0f : opacity);
  switch (mode) {
    case BlendMode::Multiply:
      blend_rows<BlendMode::Multiply>(base, top, dst, w, opacity, pool);
      break;
    case BlendMode::Screen:
      blend_rows<BlendMode::Screen>(base, top, dst, w, opacity, pool);
      break;
    case BlendMode::Overlay:
      blend_rows<BlendMode::Overlay>(base, top, dst, w, opacity, pool);
      break;
  }
}

void flip_vertical(const FrameView& src, FrameView dst, ThreadPool* pool) {
  if (!src.valid() || !dst.valid()) return;
  const int h = std::min(src.height, dst.height);
  const std::size_t row_bytes =
      static_cast<std::size_t>(std::min(src.width, dst.width)) * 4;
  if (src.data == dst.data) {
    // In-place: swap row pairs; parallelise over pairs with a scratch row
    // per chunk.
    parallel_rows(h / 2, pool, [&](int y0, int y1) {
      std::vector<std::uint8_t> scratch(row_bytes);
      for (int y = y0; y < y1; ++y) {
        std::uint8_t* a = dst.data + dst.stride() * static_cast<std::size_t>(y);
        std::uint8_t* b =
            dst.data + dst.stride() * static_cast<std::size_t>(h - 1 - y);
        std::memcpy(scratch.data(), a, row_bytes);
        std::memcpy(a, b, row_bytes);
        std::memcpy(b, scratch.data(), row_bytes);
      }
    });
    return;
  }
  parallel_rows(h, pool, [&](int y0, int y1) {
    for (int y = y0; y < y1; ++y) {
      const std::uint8_t* in =
          src.data + src.stride() * static_cast<std::size_t>(h - 1 - y);
      std::uint8_t* out = dst.data + dst.stride() * static_cast<std::size_t>(y);
      std::memcpy(out, in, row_bytes);
    }
  });
}

}  // namespace yous
