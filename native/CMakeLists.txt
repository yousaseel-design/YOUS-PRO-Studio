# YOUS-PRO Studio 6.0.1 — native engine core.
#
#   cmake -S native -B native/build
#   cmake --build native/build -j4
#   ctest --test-dir native/build --output-on-failure
#
# GPU options (all OFF by default; backends are scaffolds that report
# themselves unavailable — see README.md):
#   -DYOUS_WITH_CUDA=ON    requires CUDA toolkit + NVIDIA GPU
#   -DYOUS_WITH_VULKAN=ON  requires Vulkan SDK + Vulkan GPU/driver
#   -DYOUS_WITH_METAL=ON   requires macOS + Xcode (Apple platforms only)
cmake_minimum_required(VERSION 3.20)
project(yous_engine VERSION 6.0.1 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

option(YOUS_WITH_CUDA "Build CUDA backend scaffold (needs CUDA toolkit)" OFF)
option(YOUS_WITH_VULKAN "Build Vulkan backend scaffold (needs Vulkan SDK)" OFF)
option(YOUS_WITH_METAL "Build Metal backend scaffold (Apple only)" OFF)
option(YOUS_BUILD_TESTS "Build native tests" ON)

find_package(Threads REQUIRED)

add_library(yous_engine_core STATIC
  src/core/engine.cpp
  src/cpu/thread_pool.cpp
  src/simd/dispatch.cpp
  src/simd/color_scalar.cpp
  src/simd/color_sse2.cpp
  src/simd/color_avx2.cpp
  src/simd/color_avx512.cpp
  src/simd/color_neon.cpp
  src/frame/frame_ops.cpp
  src/audio/audio_ops.cpp
  src/device/device.cpp
  src/gpu/backend.cpp
  src/gpu/cuda_backend.cpp
  src/gpu/vulkan_backend.cpp
  src/gpu/metal_backend.cpp
)
target_include_directories(yous_engine_core PUBLIC include PRIVATE src)
target_link_libraries(yous_engine_core PUBLIC Threads::Threads)

if(MSVC)
  target_compile_options(yous_engine_core PRIVATE /W4 /permissive-)
else()
  target_compile_options(yous_engine_core PRIVATE -Wall -Wextra)
endif()

# Per-file SIMD flags: only the kernel translation units get ISA flags,
# so the rest of the binary stays portable and dispatch decides at
# runtime. (On ARM, NEON is baseline on AArch64 — no flags needed; the
# kernel is guarded by __ARM_NEON__.)
if(CMAKE_SYSTEM_PROCESSOR MATCHES "x86_64|AMD64|i[3-6]86")
  if(MSVC)
    set_source_files_properties(src/simd/color_avx2.cpp
      PROPERTIES COMPILE_OPTIONS "/arch:AVX2")
    set_source_files_properties(src/simd/color_avx512.cpp
      PROPERTIES COMPILE_OPTIONS "/arch:AVX512")
    # SSE2 is the x64 baseline under MSVC; no flag needed.
  else()
    set_source_files_properties(src/simd/color_sse2.cpp
      PROPERTIES COMPILE_OPTIONS "-msse2")
    set_source_files_properties(src/simd/color_avx2.cpp
      PROPERTIES COMPILE_OPTIONS "-mavx2;-mfma")
    set_source_files_properties(src/simd/color_avx512.cpp
      PROPERTIES COMPILE_OPTIONS "-mavx512f;-mavx512bw")
  endif()
endif()

# --- GPU scaffold options: fail loudly and clearly when the required
# --- toolchain/platform is missing instead of silently pretending.
if(YOUS_WITH_CUDA)
  find_package(CUDAToolkit QUIET)
  if(NOT CUDAToolkit_FOUND)
    message(FATAL_ERROR
      "YOUS_WITH_CUDA=ON but the CUDA toolkit was not found. Install the "
      "CUDA toolkit (and use a machine with an NVIDIA GPU) or configure "
      "with -DYOUS_WITH_CUDA=OFF.")
  endif()
  target_compile_definitions(yous_engine_core PRIVATE YOUS_WITH_CUDA=1)
endif()

if(YOUS_WITH_VULKAN)
  find_package(Vulkan QUIET)
  if(NOT Vulkan_FOUND)
    message(FATAL_ERROR
      "YOUS_WITH_VULKAN=ON but the Vulkan SDK/headers were not found. "
      "Install the Vulkan SDK (and use a machine with a Vulkan-capable "
      "GPU/driver) or configure with -DYOUS_WITH_VULKAN=OFF.")
  endif()
  target_compile_definitions(yous_engine_core PRIVATE YOUS_WITH_VULKAN=1)
endif()

if(YOUS_WITH_METAL)
  if(NOT APPLE)
    message(FATAL_ERROR
      "YOUS_WITH_METAL=ON but Metal is only available on Apple platforms "
      "(macOS/iOS with Xcode). Configure with -DYOUS_WITH_METAL=OFF here.")
  endif()
  target_compile_definitions(yous_engine_core PRIVATE YOUS_WITH_METAL=1)
endif()

add_executable(yous-engine src/main.cpp)
target_include_directories(yous-engine PRIVATE src)
target_link_libraries(yous-engine PRIVATE yous_engine_core)
if(MSVC)
  target_compile_options(yous-engine PRIVATE /W4 /permissive-)
else()
  target_compile_options(yous-engine PRIVATE -Wall -Wextra)
endif()

if(YOUS_BUILD_TESTS)
  enable_testing()
  add_executable(yous_engine_tests tests/test_engine.cpp)
  target_include_directories(yous_engine_tests PRIVATE src)
  target_link_libraries(yous_engine_tests PRIVATE yous_engine_core)
  if(NOT MSVC)
    target_compile_options(yous_engine_tests PRIVATE -Wall -Wextra)
  endif()
  foreach(case color blur denoise blend audio pool dispatch backend)
    add_test(NAME engine_${case} COMMAND yous_engine_tests ${case})
  endforeach()

  find_package(Python3 COMPONENTS Interpreter QUIET)
  if(Python3_FOUND)
    add_test(NAME engine_protocol
      COMMAND Python3::Interpreter
              ${CMAKE_CURRENT_SOURCE_DIR}/tests/test_protocol.py
              $<TARGET_FILE:yous-engine>)
  endif()
endif()

install(TARGETS yous-engine RUNTIME DESTINATION bin)
install(FILES include/yous_engine.h DESTINATION include)
