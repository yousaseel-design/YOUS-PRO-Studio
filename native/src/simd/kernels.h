// Internal SIMD kernel declarations. Each kernel processes `pixels`
// consecutive RGBA pixels in place and handles its own scalar tail.
// Kernels for other architectures compile to stubs that must never be
// called (dispatch guarantees that); they exist so the library links
// everywhere.
#pragma once

#include "yous_engine.h"

namespace yous::detail {

void color_kernel_scalar(std::uint8_t* pixels, int count,
                         const ColorParams& params);
void color_kernel_sse2(std::uint8_t* pixels, int count,
                       const ColorParams& params);
void color_kernel_avx2(std::uint8_t* pixels, int count,
                       const ColorParams& params);
void color_kernel_avx512(std::uint8_t* pixels, int count,
                         const ColorParams& params);
void color_kernel_neon(std::uint8_t* pixels, int count,
                       const ColorParams& params);

// Shared scalar math for one pixel, used by tails and the reference path.
inline void color_pixel_scalar(std::uint8_t* p, const ColorParams& params) {
  const float inv = 1.0f / 255.0f;
  float r = p[0] * inv, g = p[1] * inv, b = p[2] * inv;
  r = (r - 0.5f) * params.contrast + 0.5f + params.brightness;
  g = (g - 0.5f) * params.contrast + 0.5f + params.brightness;
  b = (b - 0.5f) * params.contrast + 0.5f + params.brightness;
  const float gray = 0.2126f * r + 0.7152f * g + 0.0722f * b;
  r = gray + (r - gray) * params.saturation;
  g = gray + (g - gray) * params.saturation;
  b = gray + (b - gray) * params.saturation;
  auto clamp255 = [](float v) -> std::uint8_t {
    v = v < 0.0f ? 0.0f : (v > 1.0f ? 1.0f : v);
    return static_cast<std::uint8_t>(v * 255.0f + 0.5f);
  };
  p[0] = clamp255(r);
  p[1] = clamp255(g);
  p[2] = clamp255(b);
  // p[3] (alpha) untouched.
}

}  // namespace yous::detail
