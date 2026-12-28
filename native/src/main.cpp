// yous-engine executable.
//
// Modes:
//   yous-engine info
//       Print device/capability JSON to stdout.
//   yous-engine bench --width W --height H --frames N --threads T
//                     --op color|blur|blend
//       Print benchmark JSON {ms, fps, checksum, threads, simd, ...}.
//       `ms` is the total wall time for N frames (after one warmup frame).
//   yous-engine serve [--threads T]
//       Binary protocol on stdin/stdout. Every message is:
//         uint32 LE headerLength | header JSON (UTF-8) | payload bytes
//       The header carries payloadBytes for the binary payload that
//       follows it. Commands (header field "cmd"):
//         info         -> capability JSON, no payload
//         processFrame {op,width,height,params,payloadBytes}
//                      op: color|blur|sharpen|flip|blend (blend payload =
//                      base frame followed by top frame; reply payload =
//                      one processed RGBA frame)
//         processAudio {frames,channels,gainDb,pan,ceilingDb,payloadBytes}
//                      payload/reply = interleaved float32
//         bench        {width,height,frames,threads,op}
//         shutdown     -> ok reply, then the process exits 0
//       Errors reply {"ok":false,"error":"...","payloadBytes":0} and the
//       server keeps running, except when the stream cannot be
//       resynchronised (oversized/unparseable header, oversized payload),
//       in which case it replies with an error and exits gracefully.
#include "yous_engine.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

#include "core/json_min.h"

#if defined(_WIN32)
#include <fcntl.h>
#include <io.h>
#endif

namespace {

using yous::detail::Json;
using yous::detail::JsonParser;
using yous::detail::json_escape;

constexpr std::size_t kMaxHeaderBytes = 1u << 20;          // 1 MiB
constexpr std::size_t kMaxPayloadBytes = 512u << 20;       // 512 MiB
constexpr long long kMaxPixels = 64ll * 1024 * 1024;       // 64 MP
constexpr long long kMaxDimension = 32768;
constexpr long long kMaxAudioFrames = 50ll * 1000 * 1000;  // 50M frames

std::string checksum_hex(std::uint64_t value) {
  char buf[32];
  std::snprintf(buf, sizeof(buf), "0x%016llx",
                static_cast<unsigned long long>(value));
  return buf;
}

bool json_int(const Json& obj, const char* key, long long& out) {
  const Json* v = obj.find(key);
  if (!v || v->type != Json::Type::Number || !std::isfinite(v->number))
    return false;
  if (std::floor(v->number) != v->number) return false;
  if (v->number < -9.0e15 || v->number > 9.0e15) return false;
  out = static_cast<long long>(v->number);
  return true;
}

float clampf(float v, float lo, float hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

// -------------------------------------------------------------- Benchmark --
struct BenchResult {
  double ms = 0.0;
  double fps = 0.0;
  std::uint64_t checksum = 0;
  int threads = 1;
  std::string simd;
  int width = 0, height = 0, frames = 0;
  std::string op;
};

void fill_deterministic(std::vector<std::uint8_t>& buf, std::uint32_t seed) {
  std::uint32_t state = seed ? seed : 1;
  for (std::size_t i = 0; i < buf.size(); ++i) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    buf[i] = static_cast<std::uint8_t>(state >> 24);
  }
  // Opaque alpha everywhere.
  for (std::size_t i = 3; i < buf.size(); i += 4) buf[i] = 255;
}

bool run_bench(int width, int height, int frames, int threads,
               const std::string& op, BenchResult& result,
               std::string& error) {
  if (width <= 0 || height <= 0 || width > kMaxDimension ||
      height > kMaxDimension ||
      static_cast<long long>(width) * height > kMaxPixels) {
    error = "invalid dimensions (limit: 64MP, max 32768 per side)";
    return false;
  }
  if (frames <= 0 || frames > 100000) {
    error = "invalid frames (1..100000)";
    return false;
  }
  if (op != "color" && op != "blur" && op != "blend" && op != "denoise") {
    error = "unknown bench op (color|blur|blend|denoise)";
    return false;
  }
  const unsigned cores = yous::detect_cpu().logical_cores;
  const int used_threads =
      threads <= 0 ? static_cast<int>(cores) : std::min(threads, 256);

  const std::size_t bytes =
      static_cast<std::size_t>(width) * height * 4;
  std::vector<std::uint8_t> frame_a(bytes), frame_b(bytes), frame_out(bytes);
  fill_deterministic(frame_a, 0x9E3779B9u);
  fill_deterministic(frame_b, 0x85EBCA6Bu);

  yous::ThreadPool pool(static_cast<std::size_t>(used_threads));
  yous::FrameView view_a{frame_a.data(), width, height, 0};
  yous::FrameView view_b{frame_b.data(), width, height, 0};
  yous::FrameView view_out{frame_out.data(), width, height, 0};

  auto run_once = [&] {
    if (op == "color") {
      yous::color_adjust(view_a, {0.05f, 1.1f, 1.2f}, &pool);
    } else if (op == "blur") {
      yous::box_blur(view_a, view_out, 4, &pool);
      std::swap(frame_a, frame_out);
      view_a.data = frame_a.data();
      view_out.data = frame_out.data();
    } else if (op == "denoise") {
      yous::denoise(view_a, view_out, 0.65f, &pool);
    } else {  // blend
      yous::blend(view_a, view_b, view_out, yous::BlendMode::Overlay, 0.65f,
                  &pool);
    }
  };

  run_once();  // warmup, not timed
  const auto start = std::chrono::steady_clock::now();
  for (int i = 0; i < frames; ++i) run_once();
  const auto end = std::chrono::steady_clock::now();

  result.ms =
      std::chrono::duration<double, std::milli>(end - start).count();
  result.fps = result.ms > 0 ? frames * 1000.0 / result.ms : 0.0;
  const std::vector<std::uint8_t>& final_buf =
      (op == "blend" || op == "denoise") ? frame_out : frame_a;
  result.checksum = yous::checksum(final_buf.data(), final_buf.size());
  result.threads = used_threads;
  result.simd = yous::simd_name(yous::active_simd());
  result.width = width;
  result.height = height;
  result.frames = frames;
  result.op = op;
  return true;
}

std::string bench_json(const BenchResult& r, bool with_ok) {
  char buf[512];
  std::snprintf(
      buf, sizeof(buf),
      "%s{\"ms\":%.3f,\"msPerFrame\":%.3f,\"fps\":%.2f,\"checksum\":\"%s\","
      "\"threads\":%d,\"simd\":\"%s\",\"width\":%d,\"height\":%d,"
      "\"frames\":%d,\"op\":\"%s\"%s}",
      with_ok ? "" : "", r.ms, r.frames ? r.ms / r.frames : 0.0, r.fps,
      checksum_hex(r.checksum).c_str(), r.threads, r.simd.c_str(), r.width,
      r.height, r.frames, r.op.c_str(),
      with_ok ? ",\"ok\":true,\"payloadBytes\":0" : "");
  return buf;
}

// ------------------------------------------------------------------ Serve --
bool read_exact(std::uint8_t* dst, std::size_t size) {
  std::size_t got = 0;
  while (got < size) {
    const std::size_t n = std::fread(dst + got, 1, size - got, stdin);
    if (n == 0) return false;
    got += n;
  }
  return true;
}

bool write_message(const std::string& header, const std::uint8_t* payload,
                   std::size_t payload_size) {
  const std::uint32_t len = static_cast<std::uint32_t>(header.size());
  const std::uint8_t len_bytes[4] = {
      static_cast<std::uint8_t>(len), static_cast<std::uint8_t>(len >> 8),
      static_cast<std::uint8_t>(len >> 16),
      static_cast<std::uint8_t>(len >> 24)};
  if (std::fwrite(len_bytes, 1, 4, stdout) != 4) return false;
  if (std::fwrite(header.data(), 1, header.size(), stdout) != header.size())
    return false;
  if (payload_size &&
      std::fwrite(payload, 1, payload_size, stdout) != payload_size)
    return false;
  std::fflush(stdout);
  return true;
}

bool write_error(const std::string& error) {
  return write_message("{\"ok\":false,\"error\":\"" + json_escape(error) +
                           "\",\"payloadBytes\":0}",
                       nullptr, 0);
}

struct ServeContext {
  yous::ThreadPool pool;
  explicit ServeContext(std::size_t threads) : pool(threads) {}
};

// Returns false when the server should exit (shutdown / broken pipe).
bool handle_message(const Json& header, const std::vector<std::uint8_t>& payload,
                    ServeContext& ctx) {
  std::string cmd = header.get_string("cmd");
  if (cmd.empty()) cmd = header.get_string("command");
  if (cmd.empty() && header.find("op")) cmd = "processFrame";

  if (cmd == "info") {
    const std::string info = yous::device_info_json(yous::detect_device());
    // Merge ok/payloadBytes into the info object.
    return write_message("{\"ok\":true,\"payloadBytes\":0," +
                             info.substr(1),
                         nullptr, 0);
  }
  if (cmd == "shutdown") {
    write_message("{\"ok\":true,\"payloadBytes\":0}", nullptr, 0);
    return false;
  }
  if (cmd == "bench") {
    long long w = 0, h = 0, frames = 0, threads = 0;
    if (!json_int(header, "width", w) || !json_int(header, "height", h) ||
        !json_int(header, "frames", frames)) {
      return write_error("bench requires integer width, height, frames");
    }
    json_int(header, "threads", threads);  // optional, 0 = auto
    BenchResult result;
    std::string error;
    if (!run_bench(static_cast<int>(w), static_cast<int>(h),
                   static_cast<int>(frames), static_cast<int>(threads),
                   header.get_string("op", "color"), result, error))
      return write_error(error);
    return write_message(bench_json(result, true), nullptr, 0);
  }
  if (cmd == "processFrame") {
    const std::string op = header.get_string("op");
    long long w = 0, h = 0;
    if (!json_int(header, "width", w) || !json_int(header, "height", h))
      return write_error("processFrame requires integer width and height");
    if (w <= 0 || h <= 0 || w > kMaxDimension || h > kMaxDimension)
      return write_error("invalid dimensions");
    if (w * h > kMaxPixels)
      return write_error("frame too large (limit 64MP)");
    const std::size_t frame_bytes =
        static_cast<std::size_t>(w) * static_cast<std::size_t>(h) * 4;
    const std::size_t expected = (op == "blend") ? frame_bytes * 2
                                                 : frame_bytes;
    if (payload.size() != expected)
      return write_error("payloadBytes does not match width*height*4" +
                         std::string(op == "blend" ? "*2 for blend" : ""));

    const Json* params = header.find("params");
    const Json& p = (params && params->type == Json::Type::Object) ? *params
                                                                   : header;
    std::vector<std::uint8_t> work(payload.begin(),
                                   payload.begin() + frame_bytes);
    std::vector<std::uint8_t> out(frame_bytes);
    yous::FrameView view{work.data(), static_cast<int>(w),
                         static_cast<int>(h), 0};
    yous::FrameView out_view{out.data(), static_cast<int>(w),
                             static_cast<int>(h), 0};

    const auto start = std::chrono::steady_clock::now();
    const std::uint8_t* result_data = nullptr;
    if (op == "color") {
      yous::ColorParams cp;
      cp.brightness = clampf(
          static_cast<float>(p.get_number("brightness", 0.0)), -1.0f, 1.0f);
      cp.contrast = clampf(
          static_cast<float>(p.get_number("contrast", 1.0)), 0.0f, 4.0f);
      cp.saturation = clampf(
          static_cast<float>(p.get_number("saturation", 1.0)), 0.0f, 4.0f);
      yous::color_adjust(view, cp, &ctx.pool);
      result_data = work.data();
    } else if (op == "blur") {
      const int radius =
          static_cast<int>(p.get_number("radius", 4.0));
      yous::box_blur(view, out_view, radius, &ctx.pool);
      result_data = out.data();
    } else if (op == "denoise") {
      const float strength = clampf(static_cast<float>(p.get_number("strength", 0.5)), 0.0f, 1.0f);
      yous::denoise(view, out_view, strength, &ctx.pool);
      result_data = out.data();
    } else if (op == "sharpen") {
      const float amount = clampf(
          static_cast<float>(p.get_number("amount", 0.5)), 0.0f, 4.0f);
      yous::sharpen(view, out_view, amount, &ctx.pool);
      result_data = out.data();
    } else if (op == "flip") {
      yous::flip_vertical(view, out_view, &ctx.pool);
      result_data = out.data();
    } else if (op == "blend") {
      yous::BlendMode mode;
      if (!yous::blend_mode_from_name(p.get_string("mode", "multiply"), mode))
        return write_error("unknown blend mode (multiply|screen|overlay)");
      const float opacity = clampf(
          static_cast<float>(p.get_number("opacity", 1.0)), 0.0f, 1.0f);
      // payload is const; copy the top frame out of it.
      std::vector<std::uint8_t> top(payload.begin() + frame_bytes,
                                    payload.end());
      yous::FrameView top_view{top.data(), static_cast<int>(w),
                               static_cast<int>(h), 0};
      yous::blend(view, top_view, out_view, mode, opacity, &ctx.pool);
      result_data = out.data();
    } else {
      return write_error("unknown frame op (color|blur|denoise|sharpen|flip|blend)");
    }
    const double ms = std::chrono::duration<double, std::milli>(
                          std::chrono::steady_clock::now() - start)
                          .count();
    char hdr[320];
    std::snprintf(hdr, sizeof(hdr),
                  "{\"ok\":true,\"op\":\"%s\",\"width\":%lld,\"height\":%lld,"
                  "\"ms\":%.3f,\"checksum\":\"%s\",\"payloadBytes\":%zu}",
                  json_escape(op).c_str(), w, h, ms,
                  checksum_hex(yous::checksum(result_data, frame_bytes))
                      .c_str(),
                  frame_bytes);
    return write_message(hdr, result_data, frame_bytes);
  }
  if (cmd == "processAudio") {
    long long frames = 0, channels = 0;
    if (!json_int(header, "frames", frames) ||
        !json_int(header, "channels", channels))
      return write_error("processAudio requires integer frames and channels");
    if (frames < 0 || frames > kMaxAudioFrames)
      return write_error("invalid audio frames (limit 50M)");
    if (channels < 1 || channels > 8)
      return write_error("invalid channels (1..8)");
    const std::size_t expected = static_cast<std::size_t>(frames) *
                                 static_cast<std::size_t>(channels) *
                                 sizeof(float);
    if (payload.size() != expected)
      return write_error("payloadBytes does not match frames*channels*4");

    std::vector<float> samples(static_cast<std::size_t>(frames) * channels);
    if (expected) std::memcpy(samples.data(), payload.data(), expected);
    yous::AudioParams ap;
    ap.gain_db = clampf(
        static_cast<float>(header.get_number("gainDb", 0.0)), -60.0f, 60.0f);
    ap.pan = clampf(static_cast<float>(header.get_number("pan", 0.0)), -1.0f,
                    1.0f);
    ap.ceiling_db = clampf(
        static_cast<float>(header.get_number("ceilingDb", -1.0)), -60.0f,
        0.0f);
    ap.limiter = header.get_bool("limiter", true);

    const auto start = std::chrono::steady_clock::now();
    yous::process_audio(samples.data(), static_cast<std::size_t>(frames),
                        static_cast<int>(channels), ap);
    const double ms = std::chrono::duration<double, std::milli>(
                          std::chrono::steady_clock::now() - start)
                          .count();
    char hdr[320];
    std::snprintf(hdr, sizeof(hdr),
                  "{\"ok\":true,\"frames\":%lld,\"channels\":%lld,"
                  "\"ms\":%.3f,\"checksum\":\"%s\",\"payloadBytes\":%zu}",
                  frames, channels, ms,
                  checksum_hex(yous::checksum(
                                   reinterpret_cast<const std::uint8_t*>(
                                       samples.data()),
                                   expected))
                      .c_str(),
                  expected);
    return write_message(
        hdr, reinterpret_cast<const std::uint8_t*>(samples.data()), expected);
  }
  return write_error("unknown cmd (info|processFrame|processAudio|bench|"
                     "shutdown)");
}

int serve(std::size_t threads) {
#if defined(_WIN32)
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  ServeContext ctx(threads ? threads : yous::detect_cpu().logical_cores);
  while (true) {
    std::uint8_t len_bytes[4];
    const std::size_t first = std::fread(len_bytes, 1, 4, stdin);
    if (first == 0) return 0;             // clean EOF
    if (first != 4) return 0;             // truncated stream, exit quietly
    const std::uint32_t header_len = std::uint32_t(len_bytes[0]) |
                                     (std::uint32_t(len_bytes[1]) << 8) |
                                     (std::uint32_t(len_bytes[2]) << 16) |
                                     (std::uint32_t(len_bytes[3]) << 24);
    if (header_len == 0 || header_len > kMaxHeaderBytes) {
      write_error("header length out of range (1..1MiB); stream cannot be "
                  "resynchronised, shutting down");
      return 0;
    }
    std::string header_text(header_len, '\0');
    if (!read_exact(reinterpret_cast<std::uint8_t*>(header_text.data()),
                    header_len))
      return 0;
    Json header;
    JsonParser parser(header_text);
    if (!parser.parse(header) || header.type != Json::Type::Object) {
      write_error("invalid JSON header; stream cannot be resynchronised, "
                  "shutting down");
      return 0;
    }
    long long payload_bytes = 0;
    if (header.find("payloadBytes") &&
        !json_int(header, "payloadBytes", payload_bytes)) {
      write_error("payloadBytes must be an integer; shutting down");
      return 0;
    }
    if (payload_bytes < 0 ||
        static_cast<unsigned long long>(payload_bytes) > kMaxPayloadBytes) {
      write_error("payloadBytes out of range (0..512MiB); shutting down");
      return 0;
    }
    std::vector<std::uint8_t> payload(static_cast<std::size_t>(payload_bytes));
    if (payload_bytes > 0 && !read_exact(payload.data(), payload.size()))
      return 0;
    if (!handle_message(header, payload, ctx)) return 0;
  }
}

// -------------------------------------------------------------------- CLI --
void print_usage() {
  std::fprintf(stderr,
               "usage:\n"
               "  yous-engine info\n"
               "  yous-engine bench --width W --height H --frames N "
               "--threads T --op color|blur|blend|denoise\n"
               "  yous-engine serve [--threads T]\n");
}

bool parse_int_arg(const char* text, int& out) {
  char* end = nullptr;
  const long value = std::strtol(text, &end, 10);
  if (!end || *end != '\0') return false;
  out = static_cast<int>(value);
  return true;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    print_usage();
    return 2;
  }
  const std::string mode = argv[1];
  if (mode == "info") {
    std::printf("%s\n",
                yous::device_info_json(yous::detect_device()).c_str());
    return 0;
  }
  if (mode == "bench") {
    int width = 1920, height = 1080, frames = 60, threads = 0;
    std::string op = "color";
    for (int i = 2; i + 1 < argc; i += 2) {
      const std::string flag = argv[i];
      const char* value = argv[i + 1];
      if (flag == "--width") { if (!parse_int_arg(value, width)) break; }
      else if (flag == "--height") { if (!parse_int_arg(value, height)) break; }
      else if (flag == "--frames") { if (!parse_int_arg(value, frames)) break; }
      else if (flag == "--threads") { if (!parse_int_arg(value, threads)) break; }
      else if (flag == "--op") { op = value; }
      else {
        std::fprintf(stderr, "unknown flag: %s\n", flag.c_str());
        print_usage();
        return 2;
      }
    }
    BenchResult result;
    std::string error;
    if (!run_bench(width, height, frames, threads, op, result, error)) {
      std::printf("{\"ok\":false,\"error\":\"%s\"}\n",
                  json_escape(error).c_str());
      return 1;
    }
    std::printf("%s\n", bench_json(result, false).c_str());
    return 0;
  }
  if (mode == "serve") {
    int threads = 0;
    for (int i = 2; i + 1 < argc; i += 2) {
      if (std::string(argv[i]) == "--threads")
        parse_int_arg(argv[i + 1], threads);
    }
    return serve(threads > 0 ? static_cast<std::size_t>(threads) : 0);
  }
  if (mode == "--help" || mode == "-h" || mode == "help") {
    print_usage();
    return 0;
  }
  print_usage();
  return 2;
}
