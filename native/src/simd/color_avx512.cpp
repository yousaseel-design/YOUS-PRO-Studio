// AVX-512 color kernel: 16 pixels per iteration, same planar-channel
// strategy as the AVX2 kernel using VPSHUFB on 512-bit registers
// (requires AVX512F + AVX512BW). Compiled with AVX-512 flags only for
// this file; dispatch calls it solely on explicit opt-in
// (YOUS_SIMD=avx512) after CPUID + XCR0 checks pass.
#include "kernels.h"

#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || \
    defined(_M_IX86)
#define YOUS_X86 1
#include <immintrin.h>
#endif

namespace yous::detail {

#if defined(YOUS_X86) && defined(__AVX512BW__)
namespace {

inline __m512i channel_mask(int offset) {
  alignas(64) std::int8_t m[64];
  for (int px = 0; px < 16; ++px)
    for (int byte = 0; byte < 4; ++byte)
      m[px * 4 + byte] =
          (byte == 0) ? std::int8_t(px * 4 + offset) : std::int8_t(0x80);
  return _mm512_load_si512(m);
}

}  // namespace

void color_kernel_avx512(std::uint8_t* pixels, int count,
                         const ColorParams& params) {
  const __m512i mask_r = channel_mask(0);
  const __m512i mask_g = channel_mask(1);
  const __m512i mask_b = channel_mask(2);
  const __m512i mask_a = channel_mask(3);
  const __m512 inv255 = _mm512_set1_ps(1.0f / 255.0f);
  const __m512 scale255 = _mm512_set1_ps(255.0f);
  const __m512 zero = _mm512_setzero_ps();
  const __m512 one = _mm512_set1_ps(1.0f);
  const __m512 half = _mm512_set1_ps(0.5f);
  const __m512 contrast = _mm512_set1_ps(params.contrast);
  const __m512 add = _mm512_set1_ps(0.5f + params.brightness);
  const __m512 sat = _mm512_set1_ps(params.saturation);
  const __m512 wr = _mm512_set1_ps(0.2126f);
  const __m512 wg = _mm512_set1_ps(0.7152f);
  const __m512 wb = _mm512_set1_ps(0.0722f);

  auto bc = [&](__m512 v) {
    v = _mm512_mul_ps(v, inv255);
    return _mm512_add_ps(_mm512_mul_ps(_mm512_sub_ps(v, half), contrast),
                         add);
  };

  int i = 0;
  const int blocks = count & ~15;
  for (; i < blocks; i += 16) {
    std::uint8_t* base = pixels + static_cast<std::size_t>(i) * 4;
    const __m512i packed = _mm512_loadu_si512(base);
    __m512 r = bc(_mm512_cvtepi32_ps(_mm512_shuffle_epi8(packed, mask_r)));
    __m512 g = bc(_mm512_cvtepi32_ps(_mm512_shuffle_epi8(packed, mask_g)));
    __m512 b = bc(_mm512_cvtepi32_ps(_mm512_shuffle_epi8(packed, mask_b)));
    const __m512i alpha = _mm512_shuffle_epi8(packed, mask_a);

    const __m512 gray = _mm512_add_ps(
        _mm512_add_ps(_mm512_mul_ps(r, wr), _mm512_mul_ps(g, wg)),
        _mm512_mul_ps(b, wb));
    auto finish = [&](__m512 v) {
      v = _mm512_add_ps(gray, _mm512_mul_ps(_mm512_sub_ps(v, gray), sat));
      v = _mm512_min_ps(_mm512_max_ps(v, zero), one);
      return _mm512_cvtps_epi32(_mm512_mul_ps(v, scale255));
    };
    const __m512i out = _mm512_or_si512(
        _mm512_or_si512(finish(r), _mm512_slli_epi32(finish(g), 8)),
        _mm512_or_si512(_mm512_slli_epi32(finish(b), 16),
                        _mm512_slli_epi32(alpha, 24)));
    _mm512_storeu_si512(base, out);
  }
  for (; i < count; ++i)
    color_pixel_scalar(pixels + static_cast<std::size_t>(i) * 4, params);
}

#else
void color_kernel_avx512(std::uint8_t* pixels, int count,
                         const ColorParams& params) {
  color_kernel_scalar(pixels, count, params);  // unreachable via dispatch
}
#endif

}  // namespace yous::detail
