// Metal backend SCAFFOLD — no Metal shaders are implemented yet.
//
// Metal exists only on Apple platforms. Enabling -DYOUS_WITH_METAL=ON on
// a non-Apple platform fails at CMake configure time with a clear
// message; on macOS it requires Xcode/the Metal framework. Even when
// compiled on macOS, this translation unit currently only reports
// availability honestly: the backend is NOT available and
// make_metal_backend() returns nullptr. Real Metal compute kernels must
// be developed and tested on actual Apple hardware; nothing here claims
// otherwise. (This file is plain C++ so it compiles everywhere; a real
// implementation would add an Objective-C++ translation unit.)
#include "gpu_backends.h"

namespace yous::detail {

BackendInfo metal_backend_info() {
#if defined(YOUS_WITH_METAL) && defined(__APPLE__)
  return {BackendKind::Metal, "metal", false,
          "compiled on Apple platform, but no Metal kernels implemented "
          "yet (scaffold only); requires Apple GPU hardware to "
          "develop/test"};
#elif defined(__APPLE__)
  return {BackendKind::Metal, "metal", false,
          "not compiled: enable -DYOUS_WITH_METAL=ON with Xcode installed"};
#else
  return {BackendKind::Metal, "metal", false,
          "Metal is only available on Apple platforms (macOS/iOS)"};
#endif
}

std::unique_ptr<IBackend> make_metal_backend(std::string& error) {
  error = metal_backend_info().reason;
  return nullptr;
}

}  // namespace yous::detail
