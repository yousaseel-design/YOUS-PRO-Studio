// AVX2 color kernel: 8 pixels per iteration. Channels are deinterleaved
// with VPSHUFB (each channel byte lands in the low byte of a 32-bit lane),
// processed as planar float vectors, then re-interleaved by shifting the
// channel vectors into byte position and OR-ing them together.
// This file is compiled with AVX2+FMA flags (see CMakeLists.txt) and is
// only called when CPUID + XCR0 confirm AVX2 support.
#include "kernels.h"

#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || \
    defined(_M_IX86)
#define YOUS_X86 1
#include <immintrin.h>
#endif

namespace yous::detail {

#if defined(YOUS_X86)
namespace {

// Shuffle mask extracting channel `offset` (0=R,1=G,2=B,3=A) of the 4
// pixels in each 128-bit lane into dword low bytes. 0x80 zeroes a byte.
inline __m256i channel_mask(int offset) {
  alignas(32) std::int8_t m[32];
  for (int lane = 0; lane < 2; ++lane)
    for (int px = 0; px < 4; ++px)
      for (int byte = 0; byte < 4; ++byte)
        m[lane * 16 + px * 4 + byte] =
            (byte == 0) ? std::int8_t(px * 4 + offset) : std::int8_t(0x80);
  return _mm256_load_si256(reinterpret_cast<const __m256i*>(m));
}

inline __m256 adjust_channel(__m256 v, __m256 sub, __m256 mul_c, __m256 add,
                             __m256 inv255) {
  v = _mm256_mul_ps(v, inv255);
  return _mm256_add_ps(_mm256_mul_ps(_mm256_sub_ps(v, sub), mul_c), add);
}

}  // namespace

void color_kernel_avx2(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  const __m256i mask_r = channel_mask(0);
  const __m256i mask_g = channel_mask(1);
  const __m256i mask_b = channel_mask(2);
  const __m256i mask_a = channel_mask(3);
  const __m256 inv255 = _mm256_set1_ps(1.0f / 255.0f);
  const __m256 scale255 = _mm256_set1_ps(255.0f);
  const __m256 zero = _mm256_setzero_ps();
  const __m256 one = _mm256_set1_ps(1.0f);
  const __m256 half = _mm256_set1_ps(0.5f);
  const __m256 contrast = _mm256_set1_ps(params.contrast);
  const __m256 add = _mm256_set1_ps(0.5f + params.brightness);
  const __m256 sat = _mm256_set1_ps(params.saturation);
  const __m256 wr = _mm256_set1_ps(0.2126f);
  const __m256 wg = _mm256_set1_ps(0.7152f);
  const __m256 wb = _mm256_set1_ps(0.0722f);

  int i = 0;
  const int blocks = count & ~7;
  for (; i < blocks; i += 8) {
    std::uint8_t* base = pixels + static_cast<std::size_t>(i) * 4;
    const __m256i packed =
        _mm256_loadu_si256(reinterpret_cast<const __m256i*>(base));
    __m256 r = _mm256_cvtepi32_ps(_mm256_shuffle_epi8(packed, mask_r));
    __m256 g = _mm256_cvtepi32_ps(_mm256_shuffle_epi8(packed, mask_g));
    __m256 b = _mm256_cvtepi32_ps(_mm256_shuffle_epi8(packed, mask_b));
    const __m256i alpha = _mm256_shuffle_epi8(packed, mask_a);

    r = adjust_channel(r, half, contrast, add, inv255);
    g = adjust_channel(g, half, contrast, add, inv255);
    b = adjust_channel(b, half, contrast, add, inv255);

    const __m256 gray = _mm256_add_ps(
        _mm256_add_ps(_mm256_mul_ps(r, wr), _mm256_mul_ps(g, wg)),
        _mm256_mul_ps(b, wb));
    auto finish = [&](__m256 v) {
      v = _mm256_add_ps(gray, _mm256_mul_ps(_mm256_sub_ps(v, gray), sat));
      v = _mm256_min_ps(_mm256_max_ps(v, zero), one);
      return _mm256_cvtps_epi32(_mm256_mul_ps(v, scale255));
    };
    const __m256i ri = finish(r);
    const __m256i gi = _mm256_slli_epi32(finish(g), 8);
    const __m256i bi = _mm256_slli_epi32(finish(b), 16);
    const __m256i ai = _mm256_slli_epi32(alpha, 24);
    const __m256i out = _mm256_or_si256(
        _mm256_or_si256(ri, gi), _mm256_or_si256(bi, ai));
    _mm256_storeu_si256(reinterpret_cast<__m256i*>(base), out);
  }
  for (; i < count; ++i)
    color_pixel_scalar(pixels + static_cast<std::size_t>(i) * 4, params);
  _mm256_zeroupper();
}

#else
void color_kernel_avx2(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  color_kernel_scalar(pixels, count, params);  // unreachable via dispatch
}
#endif

}  // namespace yous::detail
