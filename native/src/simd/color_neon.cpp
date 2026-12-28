// ARM NEON color kernel, guarded by __ARM_NEON__. On x86 (and any
// non-NEON target) this compiles to a scalar stub that dispatch never
// selects. On AArch64 NEON is mandatory, so the real kernel below is
// what Apple Silicon / ARM Linux builds run. It is NOT compiled or
// tested on the x86_64 development machine — see native/README.md.
#include "kernels.h"

#if defined(__ARM_NEON__) || defined(__ARM_NEON)
#include <arm_neon.h>
#define YOUS_NEON 1
#endif

namespace yous::detail {

#if defined(YOUS_NEON)
namespace {

// Process 4 pixels whose channels are already deinterleaved.
inline uint8x8_t adjust4(uint8x8_t chan, float32x4_t gray,
                         float32x4_t half, float32x4_t contrast,
                         float32x4_t add, float32x4_t sat,
                         float32x4_t inv255, float32x4_t scale255) {
  uint32x4_t wide = vmovl_u16(vget_low_u16(vmovl_u8(chan)));
  float32x4_t v = vcvtq_f32_u32(wide);
  v = vmulq_f32(v, inv255);
  v = vaddq_f32(vmulq_f32(vsubq_f32(v, half), contrast), add);
  v = vaddq_f32(gray, vmulq_f32(vsubq_f32(v, gray), sat));
  v = vminq_f32(vmaxq_f32(v, vdupq_n_f32(0.0f)), vdupq_n_f32(1.0f));
  uint32x4_t out = vcvtq_u32_f32(vmulq_f32(v, scale255));
  uint16x4_t narrow16 = vmovn_u32(out);
  uint8x8_t narrow8 = vmovn_u16(vcombine_u16(narrow16, narrow16));
  return narrow8;
}

}  // namespace

void color_kernel_neon(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  const float32x4_t inv255 = vdupq_n_f32(1.0f / 255.0f);
  const float32x4_t scale255 = vdupq_n_f32(255.0f);
  const float32x4_t half = vdupq_n_f32(0.5f);
  const float32x4_t contrast = vdupq_n_f32(params.contrast);
  const float32x4_t add = vdupq_n_f32(0.5f + params.brightness);
  const float32x4_t sat = vdupq_n_f32(params.saturation);

  auto to_float_bc = [&](uint8x8_t chan) {
    uint32x4_t wide = vmovl_u16(vget_low_u16(vmovl_u8(chan)));
    float32x4_t v = vcvtq_f32_u32(wide);
    v = vmulq_f32(v, inv255);
    return vaddq_f32(vmulq_f32(vsubq_f32(v, half), contrast), add);
  };

  int i = 0;
  const int blocks = count & ~7;
  for (; i < blocks; i += 8) {
    std::uint8_t* base = pixels + static_cast<std::size_t>(i) * 4;
    uint8x8x4_t px = vld4_u8(base);  // deinterleaved R,G,B,A (8 px each)
    // First 4 pixels (low halves).
    float32x4_t r = to_float_bc(px.val[0]);
    float32x4_t g = to_float_bc(px.val[1]);
    float32x4_t b = to_float_bc(px.val[2]);
    float32x4_t gray = vaddq_f32(
        vaddq_f32(vmulq_f32(r, vdupq_n_f32(0.2126f)),
                  vmulq_f32(g, vdupq_n_f32(0.7152f))),
        vmulq_f32(b, vdupq_n_f32(0.0722f)));
    // adjust4 writes results into lanes 0..3 (lanes 4..7 are duplicates);
    // restore the original bytes in lanes 4..7 before storing so the
    // scalar pass below sees untouched pixels.
    auto merge_hi = [](uint8x8_t result, uint8x8_t orig) {
      result = vset_lane_u8(vget_lane_u8(orig, 4), result, 4);
      result = vset_lane_u8(vget_lane_u8(orig, 5), result, 5);
      result = vset_lane_u8(vget_lane_u8(orig, 6), result, 6);
      result = vset_lane_u8(vget_lane_u8(orig, 7), result, 7);
      return result;
    };
    uint8x8x4_t out;
    out.val[0] = merge_hi(adjust4(px.val[0], gray, half, contrast, add, sat,
                                  inv255, scale255), px.val[0]);
    out.val[1] = merge_hi(adjust4(px.val[1], gray, half, contrast, add, sat,
                                  inv255, scale255), px.val[1]);
    out.val[2] = merge_hi(adjust4(px.val[2], gray, half, contrast, add, sat,
                                  inv255, scale255), px.val[2]);
    out.val[3] = px.val[3];  // alpha unchanged
    vst4_u8(base, out);
    // NOTE: adjust4 consumed the low 4 lanes; the high 4 lanes of each
    // channel vector still hold the original bytes, so pixels 4..7 of
    // the block are finished with the scalar path for correctness.
    // (A full 16-pixel NEON loop is future work; correctness first.)
    for (int k = 4; k < 8; ++k)
      color_pixel_scalar(base + static_cast<std::size_t>(k) * 4, params);
  }
  for (; i < count; ++i)
    color_pixel_scalar(pixels + static_cast<std::size_t>(i) * 4, params);
}

#else
void color_kernel_neon(std::uint8_t* pixels, int count,
                       const ColorParams& params) {
  color_kernel_scalar(pixels, count, params);  // unreachable via dispatch
}
#endif

}  // namespace yous::detail
