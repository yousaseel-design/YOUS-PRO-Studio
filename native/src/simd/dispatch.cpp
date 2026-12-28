// Runtime CPUID dispatch. Detection checks both CPU feature bits and OS
// register-state support (XCR0) — executing AVX/AVX-512 instructions when
// the OS has not enabled YMM/ZMM state would fault.
#include "yous_engine.h"

#include <cstdlib>
#include <cstring>
#include <thread>

#if defined(__x86_64__) || defined(__i386__) || defined(_M_X64) || \
    defined(_M_IX86)
#define YOUS_X86 1
#if defined(_MSC_VER)
#include <intrin.h>
#else
#include <cpuid.h>
#endif
#endif

namespace yous {

const char* simd_name(SimdLevel level) {
  switch (level) {
    case SimdLevel::Scalar: return "scalar";
    case SimdLevel::SSE2: return "sse2";
    case SimdLevel::AVX2: return "avx2";
    case SimdLevel::AVX512: return "avx512";
    case SimdLevel::NEON: return "neon";
  }
  return "scalar";
}

#if defined(YOUS_X86)
namespace {
struct CpuidRegs { unsigned eax, ebx, ecx, edx; };

CpuidRegs cpuid(unsigned leaf, unsigned subleaf) {
  CpuidRegs r{0, 0, 0, 0};
#if defined(_MSC_VER)
  int regs[4] = {0, 0, 0, 0};
  __cpuidex(regs, static_cast<int>(leaf), static_cast<int>(subleaf));
  r.eax = unsigned(regs[0]); r.ebx = unsigned(regs[1]);
  r.ecx = unsigned(regs[2]); r.edx = unsigned(regs[3]);
#else
  __cpuid_count(leaf, subleaf, r.eax, r.ebx, r.ecx, r.edx);
#endif
  return r;
}

unsigned long long read_xcr0() {
#if defined(_MSC_VER)
  return _xgetbv(0);
#else
  unsigned eax = 0, edx = 0;
  __asm__ volatile("xgetbv" : "=a"(eax), "=d"(edx) : "c"(0));
  return (static_cast<unsigned long long>(edx) << 32) | eax;
#endif
}
}  // namespace
#endif  // YOUS_X86

CpuCaps detect_cpu() {
  CpuCaps caps;
  const unsigned hc = std::thread::hardware_concurrency();
  caps.logical_cores = hc ? hc : 1;
#if defined(YOUS_X86)
  const CpuidRegs leaf1 = cpuid(1, 0);
  caps.sse2 = (leaf1.edx & (1u << 26)) != 0;
  const bool osxsave = (leaf1.ecx & (1u << 27)) != 0;
  const bool avx_bit = (leaf1.ecx & (1u << 28)) != 0;
  caps.fma = (leaf1.ecx & (1u << 12)) != 0;
  unsigned long long xcr0 = 0;
  if (osxsave) xcr0 = read_xcr0();
  const bool ymm_state = (xcr0 & 0x6) == 0x6;        // XMM + YMM
  const bool zmm_state = (xcr0 & 0xE6) == 0xE6;      // + opmask/ZMM hi
  const CpuidRegs leaf7 = cpuid(7, 0);
  caps.avx2 = avx_bit && ymm_state && (leaf7.ebx & (1u << 5)) != 0;
  caps.avx512f = avx_bit && zmm_state && (leaf7.ebx & (1u << 16)) != 0;
  caps.avx512bw = caps.avx512f && (leaf7.ebx & (1u << 30)) != 0;
#elif defined(__ARM_NEON__) || defined(__ARM_NEON)
  caps.neon = true;
#endif
  return caps;
}

SimdLevel select_simd(const CpuCaps& caps, const char* override_name) {
  if (override_name && override_name[0]) {
    if (std::strcmp(override_name, "scalar") == 0) return SimdLevel::Scalar;
    if (std::strcmp(override_name, "sse2") == 0 && caps.sse2)
      return SimdLevel::SSE2;
    if (std::strcmp(override_name, "avx2") == 0 && caps.avx2)
      return SimdLevel::AVX2;
    if (std::strcmp(override_name, "avx512") == 0 && caps.avx512f &&
        caps.avx512bw)
      return SimdLevel::AVX512;
    if (std::strcmp(override_name, "neon") == 0 && caps.neon)
      return SimdLevel::NEON;
    // Unknown/unsupported override: fall through to the default rather
    // than failing — the engine must still run.
  }
  if (caps.neon) return SimdLevel::NEON;
  if (caps.avx2) return SimdLevel::AVX2;  // default ceiling, see header
  if (caps.sse2) return SimdLevel::SSE2;
  return SimdLevel::Scalar;
}

SimdLevel active_simd() {
  static const SimdLevel level = [] {
    const char* env = std::getenv("YOUS_SIMD");
    return select_simd(detect_cpu(), env);
  }();
  return level;
}

}  // namespace yous
