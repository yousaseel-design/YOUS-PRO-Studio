// Minimal JSON value + parser + string escaper for the serve protocol and
// CLI output. Deliberately small: no external dependency. Parses the full
// JSON grammar (objects, arrays, strings with escapes, numbers, literals)
// with a nesting-depth cap so hostile headers cannot blow the stack.
#pragma once

#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace yous::detail {

struct Json {
  enum class Type { Null, Bool, Number, String, Array, Object };
  Type type = Type::Null;
  bool boolean = false;
  double number = 0.0;
  std::string str;
  std::vector<Json> array;
  std::map<std::string, Json> object;

  const Json* find(const std::string& key) const {
    if (type != Type::Object) return nullptr;
    auto it = object.find(key);
    return it == object.end() ? nullptr : &it->second;
  }
  std::string get_string(const std::string& key,
                         const std::string& fallback = "") const {
    const Json* v = find(key);
    return (v && v->type == Type::String) ? v->str : fallback;
  }
  double get_number(const std::string& key, double fallback = 0.0) const {
    const Json* v = find(key);
    return (v && v->type == Type::Number) ? v->number : fallback;
  }
  bool has_number(const std::string& key) const {
    const Json* v = find(key);
    return v && v->type == Type::Number && std::isfinite(v->number);
  }
  bool get_bool(const std::string& key, bool fallback = false) const {
    const Json* v = find(key);
    return (v && v->type == Type::Bool) ? v->boolean : fallback;
  }
};

class JsonParser {
 public:
  explicit JsonParser(const std::string& text) : s_(text) {}
  bool parse(Json& out) {
    skip_ws();
    if (!parse_value(out, 0)) return false;
    skip_ws();
    return pos_ == s_.size();
  }

 private:
  const std::string& s_;
  std::size_t pos_ = 0;
  static constexpr int kMaxDepth = 32;

  void skip_ws() {
    while (pos_ < s_.size() &&
           (s_[pos_] == ' ' || s_[pos_] == '\t' || s_[pos_] == '\n' ||
            s_[pos_] == '\r'))
      ++pos_;
  }
  bool consume(char c) {
    if (pos_ < s_.size() && s_[pos_] == c) {
      ++pos_;
      return true;
    }
    return false;
  }
  bool parse_value(Json& out, int depth) {
    if (depth > kMaxDepth || pos_ >= s_.size()) return false;
    char c = s_[pos_];
    if (c == '{') return parse_object(out, depth);
    if (c == '[') return parse_array(out, depth);
    if (c == '"') {
      out.type = Json::Type::String;
      return parse_string(out.str);
    }
    if (c == 't') return parse_literal("true", Json::Type::Bool, true, out);
    if (c == 'f') return parse_literal("false", Json::Type::Bool, false, out);
    if (c == 'n') return parse_literal("null", Json::Type::Null, false, out);
    return parse_number(out);
  }
  bool parse_literal(const char* lit, Json::Type type, bool value, Json& out) {
    std::size_t len = std::string(lit).size();
    if (s_.compare(pos_, len, lit) != 0) return false;
    pos_ += len;
    out.type = type;
    out.boolean = value;
    return true;
  }
  bool parse_number(Json& out) {
    std::size_t start = pos_;
    if (pos_ < s_.size() && s_[pos_] == '-') ++pos_;
    bool any_digit = false;
    while (pos_ < s_.size() &&
           (std::isdigit(static_cast<unsigned char>(s_[pos_])) ||
            s_[pos_] == '.' || s_[pos_] == 'e' || s_[pos_] == 'E' ||
            s_[pos_] == '+' || s_[pos_] == '-')) {
      if (std::isdigit(static_cast<unsigned char>(s_[pos_]))) any_digit = true;
      ++pos_;
    }
    if (!any_digit || pos_ == start) return false;
    out.type = Json::Type::Number;
    out.number = std::strtod(s_.substr(start, pos_ - start).c_str(), nullptr);
    return std::isfinite(out.number);
  }
  bool parse_string(std::string& out) {
    if (!consume('"')) return false;
    out.clear();
    while (pos_ < s_.size()) {
      char c = s_[pos_++];
      if (c == '"') return true;
      if (c == '\\') {
        if (pos_ >= s_.size()) return false;
        char e = s_[pos_++];
        switch (e) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            if (pos_ + 4 > s_.size()) return false;
            unsigned code = 0;
            for (int i = 0; i < 4; ++i) {
              char h = s_[pos_++];
              code <<= 4;
              if (h >= '0' && h <= '9') code += unsigned(h - '0');
              else if (h >= 'a' && h <= 'f') code += unsigned(h - 'a' + 10);
              else if (h >= 'A' && h <= 'F') code += unsigned(h - 'A' + 10);
              else return false;
            }
            // Encode as UTF-8 (BMP only; surrogate pairs become U+FFFD-ish
            // halves, acceptable for protocol keys/values we consume).
            if (code < 0x80) {
              out += char(code);
            } else if (code < 0x800) {
              out += char(0xC0 | (code >> 6));
              out += char(0x80 | (code & 0x3F));
            } else {
              out += char(0xE0 | (code >> 12));
              out += char(0x80 | ((code >> 6) & 0x3F));
              out += char(0x80 | (code & 0x3F));
            }
            break;
          }
          default: return false;
        }
      } else {
        out += c;
      }
    }
    return false;
  }
  bool parse_object(Json& out, int depth) {
    consume('{');
    out.type = Json::Type::Object;
    skip_ws();
    if (consume('}')) return true;
    while (true) {
      skip_ws();
      std::string key;
      if (!parse_string(key)) return false;
      skip_ws();
      if (!consume(':')) return false;
      skip_ws();
      Json value;
      if (!parse_value(value, depth + 1)) return false;
      out.object[std::move(key)] = std::move(value);
      skip_ws();
      if (consume('}')) return true;
      if (!consume(',')) return false;
    }
  }
  bool parse_array(Json& out, int depth) {
    consume('[');
    out.type = Json::Type::Array;
    skip_ws();
    if (consume(']')) return true;
    while (true) {
      skip_ws();
      Json value;
      if (!parse_value(value, depth + 1)) return false;
      out.array.push_back(std::move(value));
      skip_ws();
      if (consume(']')) return true;
      if (!consume(',')) return false;
    }
  }
};

inline std::string json_escape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 2);
  for (char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (static_cast<unsigned char>(c) < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out += c;
        }
    }
  }
  return out;
}

}  // namespace yous::detail
