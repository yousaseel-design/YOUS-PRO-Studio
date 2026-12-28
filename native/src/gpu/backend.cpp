// Backend abstraction: the CPU backend is fully implemented on top of
// the SIMD frame ops + work-stealing pool. GPU backends are scaffolds
// (see cuda_backend.cpp / vulkan_backend.cpp / metal_backend.cpp) that
// report themselves unavailable with an explicit reason — they are NOT
// claimed to execute anything.
#include "yous_engine.h"

#include "gpu_backends.h"

namespace yous {
namespace {

class CpuBackend final : public IBackend {
 public:
  explicit CpuBackend(std::size_t threads)
      : pool_(threads ? threads : detect_cpu().logical_cores) {}
  BackendInfo info() const override {
    return {BackendKind::CPU, "cpu", true, ""};
  }
  bool color_adjust(FrameView frame, const ColorParams& params,
                    std::string& error) override {
    if (!frame.valid()) {
      error = "invalid frame";
      return false;
    }
    yous::color_adjust(frame, params, &pool_);
    return true;
  }

 private:
  ThreadPool pool_;
};

}  // namespace

std::vector<BackendInfo> list_backends() {
  return {
      {BackendKind::CPU, "cpu", true, ""},
      detail::cuda_backend_info(),
      detail::vulkan_backend_info(),
      detail::metal_backend_info(),
  };
}

std::unique_ptr<IBackend> make_backend(BackendKind kind, std::size_t threads,
                                       std::string& error) {
  switch (kind) {
    case BackendKind::CPU:
      return std::make_unique<CpuBackend>(threads);
    case BackendKind::CUDA:
      return detail::make_cuda_backend(error);
    case BackendKind::Vulkan:
      return detail::make_vulkan_backend(error);
    case BackendKind::Metal:
      return detail::make_metal_backend(error);
  }
  error = "unknown backend";
  return nullptr;
}

}  // namespace yous
