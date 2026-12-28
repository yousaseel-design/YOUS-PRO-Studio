// Native engine tests. Usage: yous_engine_tests <case>
// Cases: color blur blend audio pool dispatch backend
// Exit code 0 = pass; failures print to stderr and exit 1.
#include "yous_engine.h"

#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "../src/simd/kernels.h"

namespace {

int failures = 0;
void check(bool cond, const std::string& what) {
  if (!cond) {
    std::fprintf(stderr, "FAIL: %s\n", what.c_str());
    ++failures;
  }
}

std::vector<std::uint8_t> make_frame(int w, int h, std::uint32_t seed) {
  std::vector<std::uint8_t> buf(static_cast<std::size_t>(w) * h * 4);
  std::uint32_t state = seed;
  for (auto& byte : buf) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    byte = static_cast<std::uint8_t>(state >> 24);
  }
  return buf;
}

// Independent scalar reference (written from the documented formula, not
// calling the library) to cross-check every kernel.
void reference_color(std::vector<std::uint8_t>& buf, float brightness,
                     float contrast, float saturation) {
  for (std::size_t i = 0; i + 3 < buf.size(); i += 4) {
    float r = buf[i] / 255.0f, g = buf[i + 1] / 255.0f, b = buf[i + 2] / 255.0f;
    r = (r - 0.5f) * contrast + 0.5f + brightness;
    g = (g - 0.5f) * contrast + 0.5f + brightness;
    b = (b - 0.5f) * contrast + 0.5f + brightness;
    const float gray = 0.2126f * r + 0.7152f * g + 0.0722f * b;
    r = gray + (r - gray) * saturation;
    g = gray + (g - gray) * saturation;
    b = gray + (b - gray) * saturation;
    auto c = [](float v) {
      v = v < 0 ? 0 : (v > 1 ? 1 : v);
      return static_cast<std::uint8_t>(v * 255.0f + 0.5f);
    };
    buf[i] = c(r);
    buf[i + 1] = c(g);
    buf[i + 2] = c(b);
  }
}

int max_diff(const std::vector<std::uint8_t>& a,
             const std::vector<std::uint8_t>& b) {
  int worst = 0;
  for (std::size_t i = 0; i < a.size(); ++i)
    worst = std::max(worst, std::abs(int(a[i]) - int(b[i])));
  return worst;
}

int test_color() {
  // Odd width exercises SIMD tails.
  const int w = 333, h = 77;
  const yous::ColorParams params{0.07f, 1.25f, 0.6f};
  auto reference = make_frame(w, h, 12345);
  const auto original = reference;
  reference_color(reference, params.brightness, params.contrast,
                  params.saturation);

  auto via_api = original;
  yous::ThreadPool pool(4);
  yous::FrameView view{via_api.data(), w, h, 0};
  yous::color_adjust(view, params, &pool);
  check(max_diff(via_api, reference) <= 1,
        "color_adjust (active SIMD) within 1 LSB of reference, diff=" +
            std::to_string(max_diff(via_api, reference)));

  auto via_scalar = original;
  yous::FrameView scalar_view{via_scalar.data(), w, h, 0};
  yous::color_adjust_scalar(scalar_view, params);
  check(max_diff(via_scalar, reference) <= 1,
        "color_adjust_scalar within 1 LSB of reference");

  // Alpha preserved by every path.
  bool alpha_ok = true;
  for (std::size_t i = 3; i < via_api.size(); i += 4)
    alpha_ok &= via_api[i] == original[i];
  check(alpha_ok, "color_adjust preserves alpha");

  // Direct kernels where the hardware supports them.
  const yous::CpuCaps caps = yous::detect_cpu();
  auto run_kernel = [&](const char* name, bool supported,
                        void (*kernel)(std::uint8_t*, int,
                                       const yous::ColorParams&)) {
    if (!supported) {
      std::printf("skip %s kernel (not supported here)\n", name);
      return;
    }
    auto buf = original;
    for (int y = 0; y < h; ++y)
      kernel(buf.data() + static_cast<std::size_t>(y) * w * 4, w, params);
    check(max_diff(buf, reference) <= 1,
          std::string(name) + " kernel within 1 LSB of reference, diff=" +
              std::to_string(max_diff(buf, reference)));
  };
  run_kernel("sse2", caps.sse2, yous::detail::color_kernel_sse2);
  run_kernel("avx2", caps.avx2, yous::detail::color_kernel_avx2);
  run_kernel("avx512", caps.avx512f && caps.avx512bw,
             yous::detail::color_kernel_avx512);
  run_kernel("neon", caps.neon, yous::detail::color_kernel_neon);

  // Identity params are a no-op (within rounding).
  auto identity = original;
  yous::FrameView id_view{identity.data(), w, h, 0};
  yous::color_adjust(id_view, {0.0f, 1.0f, 1.0f}, &pool);
  check(max_diff(identity, original) <= 1, "identity color is a no-op");
  return failures ? 1 : 0;
}

int test_blur() {
  yous::ThreadPool pool(4);
  // Uniform frame stays uniform.
  const int w = 64, h = 48;
  std::vector<std::uint8_t> uniform(static_cast<std::size_t>(w) * h * 4);
  for (std::size_t i = 0; i < uniform.size(); i += 4) {
    uniform[i] = 100; uniform[i + 1] = 150;
    uniform[i + 2] = 200; uniform[i + 3] = 255;
  }
  std::vector<std::uint8_t> out(uniform.size());
  yous::FrameView src{uniform.data(), w, h, 0};
  yous::FrameView dst{out.data(), w, h, 0};
  yous::box_blur(src, dst, 4, &pool);
  check(out == uniform, "box_blur keeps a uniform frame uniform");

  // Impulse spreads and total energy is roughly conserved away from edges.
  std::vector<std::uint8_t> impulse(static_cast<std::size_t>(w) * h * 4, 0);
  const std::size_t center = (static_cast<std::size_t>(h / 2) * w + w / 2) * 4;
  impulse[center] = 255;
  impulse[center + 3] = 255;
  yous::FrameView isrc{impulse.data(), w, h, 0};
  yous::box_blur(isrc, dst, 2, &pool);
  check(out[center] > 0 && out[center] < 255,
        "box_blur spreads an impulse (center reduced but nonzero)");
  long long sum = 0;
  for (std::size_t i = 0; i < out.size(); i += 4) sum += out[i];
  check(sum > 200 && sum < 310,
        "box_blur roughly conserves energy, sum=" + std::to_string(sum));

  // Sharpen on uniform frame is identity; flip is its own inverse.
  yous::sharpen(src, dst, 0.8f, &pool);
  check(out == uniform, "sharpen keeps a uniform frame uniform");
  auto frame = make_frame(37, 21, 999);
  const auto orig = frame;
  yous::FrameView fv{frame.data(), 37, 21, 0};
  yous::flip_vertical(fv, fv, &pool);
  check(frame != orig, "flip_vertical changes the frame");
  yous::flip_vertical(fv, fv, &pool);
  check(frame == orig, "flip_vertical twice restores the frame");
  return failures ? 1 : 0;
}

int test_blend() {
  // 1x1 known values: base (128,64,255), top (128,128,128), opacity 1.
  std::uint8_t base_px[4] = {128, 64, 255, 255};
  std::uint8_t top_px[4] = {128, 128, 128, 255};
  std::uint8_t out_px[4] = {0, 0, 0, 0};
  yous::FrameView base{base_px, 1, 1, 0}, top{top_px, 1, 1, 0},
      out{out_px, 1, 1, 0};

  yous::blend(base, top, out, yous::BlendMode::Multiply, 1.0f);
  check(std::abs(int(out_px[0]) - 64) <= 1, "multiply R: 0.5*0.5=0.25");
  check(std::abs(int(out_px[2]) - 128) <= 1, "multiply B: 1*0.5=0.5");

  yous::blend(base, top, out, yous::BlendMode::Screen, 1.0f);
  check(std::abs(int(out_px[0]) - 191) <= 1, "screen R: 1-0.5*0.5=0.75");
  check(out_px[2] == 255, "screen B stays 255");

  yous::blend(base, top, out, yous::BlendMode::Overlay, 1.0f);
  check(std::abs(int(out_px[0]) - 128) <= 2, "overlay R at 0.5 base");
  check(std::abs(int(out_px[1]) - 64) <= 2, "overlay G: 2*0.25*0.5=0.25");

  yous::blend(base, top, out, yous::BlendMode::Multiply, 0.0f);
  check(out_px[0] == 128 && out_px[1] == 64 && out_px[2] == 255,
        "blend opacity 0 returns base");

  yous::BlendMode mode;
  check(yous::blend_mode_from_name("overlay", mode) &&
            mode == yous::BlendMode::Overlay,
        "blend_mode_from_name overlay");
  check(!yous::blend_mode_from_name("bogus", mode),
        "blend_mode_from_name rejects bogus");
  return failures ? 1 : 0;
}

int test_audio() {
  // Limiter: hot signal + gain must never exceed the ceiling.
  const std::size_t frames = 48000;
  std::vector<float> buf(frames * 2);
  for (std::size_t i = 0; i < frames; ++i) {
    buf[i * 2] = 0.9f * std::sin(float(i) * 0.05f);
    buf[i * 2 + 1] = -0.9f * std::sin(float(i) * 0.03f);
  }
  yous::AudioParams params;
  params.gain_db = 12.0f;
  params.ceiling_db = -3.0f;
  yous::process_audio(buf.data(), frames, 2, params);
  const float ceiling = std::pow(10.0f, -3.0f / 20.0f);
  float peak = 0.0f;
  for (float v : buf) peak = std::max(peak, std::fabs(v));
  check(peak <= ceiling + 1e-6f,
        "limiter never exceeds ceiling, peak=" + std::to_string(peak));
  check(peak > ceiling * 0.9f, "limiter actually engages (peak near ceiling)");

  // Gain without limiter: +6.0206 dB doubles amplitude.
  std::vector<float> quiet = {0.25f, -0.25f, 0.1f, -0.1f};
  yous::AudioParams gain_only;
  gain_only.gain_db = 6.0206f;
  gain_only.limiter = false;
  yous::process_audio(quiet.data(), 2, 2, gain_only);
  check(std::fabs(quiet[0] - 0.5f) < 0.001f, "gain +6.02dB doubles");

  // Hard pan right silences the left channel.
  std::vector<float> stereo = {0.5f, 0.5f, 0.5f, 0.5f};
  yous::AudioParams pan;
  pan.pan = 1.0f;
  pan.limiter = false;
  yous::process_audio(stereo.data(), 2, 2, pan);
  check(stereo[0] == 0.0f && stereo[1] == 0.5f, "pan right silences left");

  // NaN input does not propagate.
  std::vector<float> nan_buf = {std::nanf(""), 0.5f};
  yous::process_audio(nan_buf.data(), 1, 2, yous::AudioParams{});
  check(nan_buf[0] == 0.0f && std::isfinite(nan_buf[1]),
        "NaN sample sanitised");
  return failures ? 1 : 0;
}

int test_pool() {
  yous::ThreadPool pool(4);
  check(pool.workers() == 4, "pool has 4 workers");

  // Every submitted task runs exactly once (work stealing included:
  // tasks have uneven cost so stealing must rebalance).
  constexpr int kTasks = 20000;
  std::atomic<long long> counter{0};
  std::vector<std::atomic<int>> seen(kTasks);
  for (auto& s : seen) s.store(0);
  for (int i = 0; i < kTasks; ++i) {
    pool.submit([&, i] {
      if (i % 97 == 0) {  // occasional expensive task
        volatile long long acc = 0;
        for (int k = 0; k < 50000; ++k) acc += k;
        (void)acc;
      }
      seen[i].fetch_add(1);
      counter.fetch_add(1);
    });
  }
  pool.wait_idle();
  check(counter.load() == kTasks, "all pool tasks ran");
  bool exactly_once = true;
  for (auto& s : seen) exactly_once &= s.load() == 1;
  check(exactly_once, "each pool task ran exactly once");

  // parallel_for covers the whole range exactly once.
  constexpr std::size_t kCount = 100000;
  std::vector<std::atomic<int>> hits(kCount);
  for (auto& h : hits) h.store(0);
  pool.parallel_for(kCount, 64, [&](std::size_t b, std::size_t e) {
    for (std::size_t i = b; i < e; ++i) hits[i].fetch_add(1);
  });
  bool covered = true;
  for (auto& h : hits) covered &= h.load() == 1;
  check(covered, "parallel_for covers [0,count) exactly once");

  // Single-worker pool still works.
  yous::ThreadPool single(1);
  std::atomic<int> n{0};
  for (int i = 0; i < 100; ++i) single.submit([&] { n.fetch_add(1); });
  single.wait_idle();
  check(n.load() == 100, "single-worker pool runs all tasks");
  return failures ? 1 : 0;
}

int test_dispatch() {
  const yous::CpuCaps caps = yous::detect_cpu();
  std::printf("caps: sse2=%d avx2=%d avx512f=%d avx512bw=%d neon=%d "
              "cores=%u active=%s\n",
              caps.sse2, caps.avx2, caps.avx512f, caps.avx512bw, caps.neon,
              caps.logical_cores, yous::simd_name(yous::active_simd()));
  check(caps.logical_cores >= 1, "at least one logical core");

  // Selection logic against synthetic caps.
  yous::CpuCaps fake;
  check(yous::select_simd(fake, nullptr) == yous::SimdLevel::Scalar,
        "no features -> scalar");
  fake.sse2 = true;
  check(yous::select_simd(fake, nullptr) == yous::SimdLevel::SSE2,
        "sse2 only -> sse2");
  fake.avx2 = true;
  check(yous::select_simd(fake, nullptr) == yous::SimdLevel::AVX2,
        "avx2 -> avx2 default");
  fake.avx512f = fake.avx512bw = true;
  check(yous::select_simd(fake, nullptr) == yous::SimdLevel::AVX2,
        "avx512 present but default ceiling stays avx2");
  check(yous::select_simd(fake, "avx512") == yous::SimdLevel::AVX512,
        "explicit avx512 opt-in");
  check(yous::select_simd(fake, "scalar") == yous::SimdLevel::Scalar,
        "explicit scalar override");
  check(yous::select_simd(fake, "bogus") == yous::SimdLevel::AVX2,
        "bogus override falls back to default");
  yous::CpuCaps no512;
  no512.avx2 = true;
  check(yous::select_simd(no512, "avx512") == yous::SimdLevel::AVX2,
        "unsupported override never exceeds hardware");

  // On this machine class (x86_64 with AVX2) dispatch must pick AVX2.
#if defined(__x86_64__) || defined(_M_X64)
  if (caps.avx2) {
    check(yous::select_simd(caps, nullptr) == yous::SimdLevel::AVX2,
          "dispatch selects AVX2 on this AVX2 machine");
  }
#endif
  return failures ? 1 : 0;
}


int test_denoise() {
  const int w = 33, h = 19;
  std::vector<std::uint8_t> src(static_cast<std::size_t>(w) * h * 4, 0);
  // Flat gray field with deterministic single-pixel noise.
  for (int y = 0; y < h; ++y) for (int x = 0; x < w; ++x) {
    auto* q = src.data() + (static_cast<std::size_t>(y) * w + x) * 4;
    const std::uint8_t v = ((x + y) % 7 == 0) ? 255 : 128;
    q[0] = q[1] = q[2] = v; q[3] = 173;
  }
  std::vector<std::uint8_t> dst(src.size());
  yous::FrameView a{src.data(), w, h, 0}, b{dst.data(), w, h, 0};
  yous::ThreadPool pool(3);
  yous::denoise(a, b, 0.8f, &pool);
  bool changed = false, alpha_ok = true;
  for (std::size_t i = 0; i < dst.size(); i += 4) {
    changed |= dst[i] != src[i];
    alpha_ok &= dst[i + 3] == src[i + 3];
  }
  check(changed, "denoise reduces local pixel noise");
  check(alpha_ok, "denoise preserves alpha");
  std::vector<std::uint8_t> identity(src.size());
  yous::FrameView c{identity.data(), w, h, 0};
  yous::denoise(a, c, 0.0f, nullptr);
  check(identity == src, "zero-strength denoise is identity");
  return failures ? 1 : 0;
}

int test_backend() {
  const auto backends = yous::list_backends();
  check(backends.size() == 4, "four backends listed");
  check(backends[0].available && backends[0].name == "cpu",
        "cpu backend available");
  for (std::size_t i = 1; i < backends.size(); ++i) {
    // GPU scaffolds must honestly report unavailable with a reason in
    // this build (no GPU toolchains/hardware here).
    check(!backends[i].available && !backends[i].reason.empty(),
          backends[i].name + " scaffold honestly unavailable with reason");
  }
  std::string error;
  auto cpu = yous::make_backend(yous::BackendKind::CPU, 2, error);
  check(cpu != nullptr, "make_backend(cpu) succeeds");
  if (cpu) {
    auto frame = make_frame(64, 64, 777);
    yous::FrameView view{frame.data(), 64, 64, 0};
    check(cpu->color_adjust(view, {0.1f, 1.0f, 1.0f}, error),
          "cpu backend color_adjust works");
  }
  auto cuda = yous::make_backend(yous::BackendKind::CUDA, 2, error);
  check(cuda == nullptr && !error.empty(),
        "make_backend(cuda) fails honestly with reason");
  return failures ? 1 : 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: %s <color|blur|blend|audio|pool|dispatch|"
                         "backend>\n", argv[0]);
    return 2;
  }
  const std::string which = argv[1];
  int rc = 2;
  if (which == "color") rc = test_color();
  else if (which == "blur") rc = test_blur();
  else if (which == "blend") rc = test_blend();
  else if (which == "audio") rc = test_audio();
  else if (which == "pool") rc = test_pool();
  else if (which == "dispatch") rc = test_dispatch();
  else if (which == "denoise") rc = test_denoise();
  else if (which == "backend") rc = test_backend();
  else std::fprintf(stderr, "unknown case: %s\n", which.c_str());
  if (rc == 0) std::printf("PASS %s\n", which.c_str());
  return rc;
}
