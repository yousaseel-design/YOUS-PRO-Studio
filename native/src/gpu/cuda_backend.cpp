// CUDA backend SCAFFOLD — no CUDA kernels are implemented yet.
//
// Enabling -DYOUS_WITH_CUDA=ON requires the CUDA toolkit (CMake fails
// with a clear message when it is missing) and, at runtime, an NVIDIA
// GPU with a working driver. Even when compiled with the toolkit, this
// translation unit currently only reports availability honestly: the
// backend is NOT available and make_cuda_backend() returns nullptr.
// Implementing real kernels is future work that must be developed and
// tested on actual NVIDIA hardware; nothing here claims otherwise.
#include "gpu_backends.h"

namespace yous::detail {

BackendInfo cuda_backend_info() {
#if defined(YOUS_WITH_CUDA)
  return {BackendKind::CUDA, "cuda", false,
          "compiled with CUDA toolkit, but no CUDA kernels implemented yet "
          "(scaffold only); requires NVIDIA GPU + driver to develop/test"};
#else
  return {BackendKind::CUDA, "cuda", false,
          "not compiled: enable -DYOUS_WITH_CUDA=ON with the CUDA toolkit "
          "installed and an NVIDIA GPU present"};
#endif
}

std::unique_ptr<IBackend> make_cuda_backend(std::string& error) {
  error = cuda_backend_info().reason;
  return nullptr;
}

}  // namespace yous::detail
