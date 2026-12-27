// Internal declarations for the GPU backend scaffolds. Each scaffold
// lives in its own translation unit guarded by a CMake option
// (YOUS_WITH_CUDA / YOUS_WITH_VULKAN / YOUS_WITH_METAL).
#pragma once

#include "yous_engine.h"

namespace yous::detail {

BackendInfo cuda_backend_info();
BackendInfo vulkan_backend_info();
BackendInfo metal_backend_info();
std::unique_ptr<IBackend> make_cuda_backend(std::string& error);
std::unique_ptr<IBackend> make_vulkan_backend(std::string& error);
std::unique_ptr<IBackend> make_metal_backend(std::string& error);

}  // namespace yous::detail
