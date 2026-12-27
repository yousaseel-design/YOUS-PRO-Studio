// Audio operations on interleaved float32: gain, stereo pan, peak limiter.
#include "yous_engine.h"

#include <algorithm>
#include <cmath>

namespace yous {

void process_audio(float* interleaved, std::size_t frames, int channels,
                   const AudioParams& params) {
  if (!interleaved || frames == 0 || channels <= 0) return;

  const float gain = std::pow(10.0f, params.gain_db / 20.0f);
  const float pan = std::max(-1.0f, std::min(1.0f, params.pan));
  // Linear pan law, never boosts: panning right attenuates the left.
  const float pan_l = pan > 0.0f ? 1.0f - pan : 1.0f;
  const float pan_r = pan < 0.0f ? 1.0f + pan : 1.0f;

  const float ceiling_db = std::min(params.ceiling_db, 0.0f);
  const float ceiling = std::pow(10.0f, ceiling_db / 20.0f);

  // Limiter envelope: fast attack, slower release. Coefficients assume a
  // nominal 48 kHz stream (attack ~0.1 ms, release ~50 ms); the final
  // clamp guarantees the ceiling regardless of sample rate.
  const float attack = 0.2f;
  const float release = 0.0005f;
  float gain_reduction = 1.0f;

  for (std::size_t i = 0; i < frames; ++i) {
    float* frame = interleaved + i * static_cast<std::size_t>(channels);
    float peak = 0.0f;
    for (int c = 0; c < channels; ++c) {
      float v = frame[c] * gain;
      if (channels == 2) v *= (c == 0 ? pan_l : pan_r);
      if (!std::isfinite(v)) v = 0.0f;  // never propagate NaN/Inf
      frame[c] = v;
      peak = std::max(peak, std::fabs(v));
    }
    if (!params.limiter) continue;

    const float target = peak > ceiling ? ceiling / peak : 1.0f;
    if (target < gain_reduction) {
      gain_reduction += (target - gain_reduction) * attack;
      // Attack smoothing alone could let a transient overshoot; the
      // per-frame clamp below is the hard guarantee.
      if (gain_reduction > target && peak * gain_reduction > ceiling)
        gain_reduction = target;
    } else {
      gain_reduction += (target - gain_reduction) * release;
    }
    for (int c = 0; c < channels; ++c) {
      float v = frame[c] * gain_reduction;
      frame[c] = std::max(-ceiling, std::min(ceiling, v));
    }
  }
}

}  // namespace yous
