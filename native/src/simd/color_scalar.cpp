// Scalar reference kernel — correctness oracle for the SIMD paths.
#include "kernels.h"

namespace yous::detail {

void color_kernel_scalar(std::uint8_t* pixels, int count,
                         const ColorParams& params) {
  for (int i = 0; i < count; ++i)
    color_pixel_scalar(pixels + static_cast<std::size_t>(i) * 4, params);
}

}  // namespace yous::detail
