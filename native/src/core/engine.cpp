// Core utilities.
#include "yous_engine.h"

namespace yous {

std::uint64_t checksum(const std::uint8_t* data, std::size_t size) {
  // FNV-1a 64-bit.
  std::uint64_t hash = 14695981039346656037ull;
  for (std::size_t i = 0; i < size; ++i) {
    hash ^= data[i];
    hash *= 1099511628211ull;
  }
  return hash;
}

}  // namespace yous
