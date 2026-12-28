// Device detection: CPU cores/SIMD, /dev/dri presence (Linux), and the
// presence (never the values) of GPU-related environment variables.
#include "yous_engine.h"

#include <cstdlib>
#include <filesystem>
#include <sstream>

#include "../core/json_min.h"

namespace yous {

DeviceInfo detect_device() {
  DeviceInfo info;
#if defined(_WIN32)
  info.os = "windows";
#elif defined(__APPLE__)
  info.os = "macos";
#elif defined(__linux__)
  info.os = "linux";
#else
  info.os = "unknown";
#endif
#if defined(__x86_64__) || defined(_M_X64)
  info.arch = "x86_64";
#elif defined(__aarch64__) || defined(_M_ARM64)
  info.arch = "arm64";
#else
  info.arch = "unknown";
#endif
  info.cpu = detect_cpu();
  info.simd = active_simd();
#if defined(__linux__)
  std::error_code ec;
  info.has_dri = std::filesystem::exists("/dev/dri", ec);
#endif
  static const char* kEnvNames[] = {
      "CUDA_VISIBLE_DEVICES", "VK_ICD_FILENAMES", "VK_LAYER_PATH",
      "DISPLAY", "WAYLAND_DISPLAY", "YOUS_SIMD",
  };
  for (const char* name : kEnvNames)
    if (std::getenv(name)) info.gpu_env_present.emplace_back(name);
  return info;
}

std::string device_info_json(const DeviceInfo& info) {
  std::ostringstream out;
  out << "{\"engine\":\"yous-engine\",\"version\":\"6.0.1\""
      << ",\"os\":\"" << detail::json_escape(info.os) << "\""
      << ",\"arch\":\"" << detail::json_escape(info.arch) << "\""
      << ",\"logicalCores\":" << info.cpu.logical_cores
      << ",\"simd\":\"" << simd_name(info.simd) << "\""
      << ",\"cpu\":{\"sse2\":" << (info.cpu.sse2 ? "true" : "false")
      << ",\"avx2\":" << (info.cpu.avx2 ? "true" : "false")
      << ",\"avx512f\":" << (info.cpu.avx512f ? "true" : "false")
      << ",\"avx512bw\":" << (info.cpu.avx512bw ? "true" : "false")
      << ",\"fma\":" << (info.cpu.fma ? "true" : "false")
      << ",\"neon\":" << (info.cpu.neon ? "true" : "false") << "}"
      << ",\"hasDri\":" << (info.has_dri ? "true" : "false")
      << ",\"gpuEnvPresent\":[";
  for (std::size_t i = 0; i < info.gpu_env_present.size(); ++i) {
    if (i) out << ",";
    out << "\"" << detail::json_escape(info.gpu_env_present[i]) << "\"";
  }
  out << "],\"backends\":[";
  const auto backends = list_backends();
  for (std::size_t i = 0; i < backends.size(); ++i) {
    if (i) out << ",";
    out << "{\"name\":\"" << detail::json_escape(backends[i].name)
        << "\",\"available\":" << (backends[i].available ? "true" : "false")
        << ",\"reason\":\"" << detail::json_escape(backends[i].reason)
        << "\"}";
  }
  out << "]}";
  return out.str();
}

}  // namespace yous
