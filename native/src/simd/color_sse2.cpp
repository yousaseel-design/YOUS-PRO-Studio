// SSE2 color kernel: one __m128 holds one pixel's RGBA channels as
// float lanes (alpha lane is carried through with identity math), four
// pixels per iteration. Compiled without AVX flags; dispatch only calls
// this when CPUID reports SSE2.
#include "kernels.h"

#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || \
    defined(_M_IX86)
#define YOUS_X86 1
#include <emmintrin.h>
#endif

namespace yous::detail {

#if defined(YOUS_X86)
namespace {

// Load one pixel (4 bytes) as epi32 lanes [R,G,B,A].
inline __m128i load_pixel_epi32(const std::uint8_t* p) {
  const __m128i bytes = _mm_loadl_epi64(reinterpret_cast<const __m128i*>(p));
  const __m128i zero = _mm_setzero_si128();
  const __m128i u16 = _mm_unpacklo_epi8(bytes, zero);   // R G B A as u16
  return _mm_unpacklo_epi16(u16, zero);                 // R G B A as u32
}

inline void store_pixel(const __m128i rgba_epi32, std::uint8_t* p) {
  // epi32 -> epi16 (saturating, values already clamped 0..255) -> bytes.
  const __m128i u16 = _mm_packs_epi32(rgba_epi32, rgba_epi32);
  const __m128i u8 = _mm_packus_epi16(u16, u16);
  std::uint32_t packed;
  _mm_store_ss(reinterpret_cast<float*>(&packed),
               _mm_castsi128_ps(u8));
  // packed now holds R|G<<8|B<<16|A<<24 (little-endian byte order).
  p[0] = std::uint8_t(packed);
  p[1] = std::uint8_t(packed >> 8);
  p[2] = std::uint8_t(packed >> 16);
  p[3] = std::uint8_t(packed >> 24);
}

inline __m128 process_pixel(__m128 v, const __m128 sub, const __m128 mul_c,
                            const __m128 add, const __m128 gray_coeff,
                            const __m128 sat, const __m128 inv255,
                            const __m128 scale255, const __m128 zero,
                            const __m128 one) {
  v = _mm_mul_ps(v, inv255);
  v = _mm_add_ps(_mm_mul_ps(_mm_sub_ps(v, sub), mul_c), add);
  // gray = dot(rgb, coeff); alpha lane of coeff is 0.
  const __m128 prod = _mm_mul_ps(v, gray_coeff);
  __m128 gray = _mm_add_ps(prod, _mm_shuffle_ps(prod, prod, _MM_SHUFFLE(1, 0, 3, 2)));
  gray = _mm_add_ps(gray, _mm_shuffle_ps(gray, gray, _MM_SHUFFLE(2, 3, 0, 1)));
  // For the alpha lane: gray_alpha becomes alpha itself so that
  // gray + (a - gray) * 1 == a. Achieve by blending a into gray's lane 3.
  const __m128 alpha_mask = _mm_castsi128_ps(
      _mm_set_epi32(-1, 0, 0, 0));
  gray = _mm_or_ps(_mm_andnot_ps(alpha_mask, gray),
                   _mm_and_ps(alpha_mask, v));
  v = _mm_add_ps(gray, _mm_mul_ps(_mm_sub_ps(v, gray), sat));
  v = _mm_min_ps(_mm_max_ps(v, zero), one);
  return _mm_mul_ps(v, scale255);
}

}  // namespace

void color_kernel_sse2(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  const __m128 inv255 = _mm_set1_ps(1.0f / 255.0f);
  const __m128 scale255 = _mm_set1_ps(255.0f);
  const __m128 zero = _mm_setzero_ps();
  const __m128 one = _mm_set1_ps(1.0f);
  // Alpha lane: subtract 0, multiply 1, add 0 (identity).
  const __m128 sub = _mm_set_ps(0.0f, 0.5f, 0.5f, 0.5f);
  const __m128 mul_c = _mm_set_ps(1.0f, params.contrast, params.contrast,
                                  params.contrast);
  const float add_rgb = 0.5f + params.brightness;
  const __m128 add = _mm_set_ps(0.0f, add_rgb, add_rgb, add_rgb);
  const __m128 gray_coeff = _mm_set_ps(0.0f, 0.0722f, 0.7152f, 0.2126f);
  const __m128 sat = _mm_set_ps(1.0f, params.saturation, params.saturation,
                                params.saturation);

  int i = 0;
  const int blocks = count & ~3;
  for (; i < blocks; i += 4) {
    std::uint8_t* base = pixels + static_cast<std::size_t>(i) * 4;
    __m128 v0 = _mm_cvtepi32_ps(load_pixel_epi32(base));
    __m128 v1 = _mm_cvtepi32_ps(load_pixel_epi32(base + 4));
    __m128 v2 = _mm_cvtepi32_ps(load_pixel_epi32(base + 8));
    __m128 v3 = _mm_cvtepi32_ps(load_pixel_epi32(base + 12));
    v0 = process_pixel(v0, sub, mul_c, add, gray_coeff, sat, inv255,
                       scale255, zero, one);
    v1 = process_pixel(v1, sub, mul_c, add, gray_coeff, sat, inv255,
                       scale255, zero, one);
    v2 = process_pixel(v2, sub, mul_c, add, gray_coeff, sat, inv255,
                       scale255, zero, one);
    v3 = process_pixel(v3, sub, mul_c, add, gray_coeff, sat, inv255,
                       scale255, zero, one);
    store_pixel(_mm_cvtps_epi32(v0), base);
    store_pixel(_mm_cvtps_epi32(v1), base + 4);
    store_pixel(_mm_cvtps_epi32(v2), base + 8);
    store_pixel(_mm_cvtps_epi32(v3), base + 12);
  }
  for (; i < count; ++i)
    color_pixel_scalar(pixels + static_cast<std::size_t>(i) * 4, params);
}

#else
void color_kernel_sse2(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  color_kernel_scalar(pixels, count, params);  // unreachable via dispatch
}
#endif

}  // namespace yous::detail
