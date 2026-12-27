// Vulkan backend SCAFFOLD — no Vulkan compute pipelines are implemented
// yet.
//
// Enabling -DYOUS_WITH_VULKAN=ON requires the Vulkan SDK/headers (CMake
// fails with a clear message when they are missing) and, at runtime, a
// Vulkan-capable GPU/driver (on Linux typically /dev/dri device nodes).
// Even when compiled with the SDK, this translation unit currently only
// reports availability honestly: the backend is NOT available and
// make_vulkan_backend() returns nullptr. Real compute shaders must be
// developed and tested on actual GPU hardware; nothing here claims
// otherwise.
#include "gpu_backends.h"

namespace yous::detail {

BackendInfo vulkan_backend_info() {
#if defined(YOUS_WITH_VULKAN)
  return {BackendKind::Vulkan, "vulkan", false,
          "compiled with Vulkan SDK, but no Vulkan compute pipelines "
          "implemented yet (scaffold only); requires a Vulkan GPU/driver "
          "to develop/test"};
#else
  return {BackendKind::Vulkan, "vulkan", false,
          "not compiled: enable -DYOUS_WITH_VULKAN=ON with the Vulkan SDK "
          "installed and a Vulkan-capable GPU present"};
#endif
}

std::unique_ptr<IBackend> make_vulkan_backend(std::string& error) {
  error = vulkan_backend_info().reason;
  return nullptr;
}

}  // namespace yous::detail
