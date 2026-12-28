// Program compositor: one scene evaluation -> pixels, for preview AND export.
// WebGL2 ping-pong framebuffers (blend modes + adjustment nodes read the
// accumulated frame below them); Canvas2D fallback with the same semantics
// when WebGL2 is unavailable. Shaders are static strings (CSP-safe, no eval).
import type { SceneEvaluation, SceneLayer } from '../core/scene.js';
import {
  applyChromaPixel, applyGradePixel, evaluateCurve, findLutPreset, isIdentityGrade,
  parseHexColor, type ColorGrade, type LutData,
} from '../core/color.js';

/** #rrggbb -> [r,g,b]; anything else is black (pre-5.9 default). */
function parseHexColor59(value: string | undefined): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(value ?? '');
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export interface RenderOptions {
  /** Clip whose grade is bypassed (before/after comparison). */
  bypassGradeClipId?: string | null;
  /** Clip shown as chroma alpha over a checkerboard. */
  alphaPreviewClipId?: string | null;
}
import { generatedSource, isGeneratedLayer } from './generated.js';
import { anyMaskAlphaAt, maskAlphaAt, type AnyClipMask } from '../core/mask.js';
import { applyClipEffects, applyLayerStyleRaster59, defaultClipEffects, isActiveLayerStyle59, isIdentityClipEffects, quadHomography, FxFrameCache, clipEffectsCacheKey } from '../core/fx51.js';
import type { ClipMask } from '../core/model.js';
import { rasterizeBlurBrush52 } from '../core/gaps52.js';
import { ByteLruCache52 } from '../core/engine52.js';
import { classifyRenderer53, type GpuKind53 } from '../core/engine53.js';

export type SourceProvider = (layer: SceneLayer) => TexImageSource | null;
export type CompositorMode = 'webgl2' | 'canvas2d';

const VERT = `#version 300 es
layout(location=0) in vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D uDst;
uniform sampler2D uSrc;
uniform sampler2D uCurve;
uniform sampler2D uLut1d;
uniform sampler3D uLut3d;
uniform vec2 uSize;
uniform float uOpacity;
uniform int uBlend;   // 0 normal 1 multiply 2 screen 3 overlay
uniform int uKind;    // 0 layer 1 adjustment 2 copy
uniform vec2 uCenter;
uniform vec2 uHalf;
uniform vec2 uRot;
uniform vec4 uClip;
uniform vec2 uFlip;
// Phase-4 grade (mirrors src/core/color.ts applyGradePixel exactly)
uniform int uGradeOn;
uniform vec4 uGradeA; // exposure, brightness, contrast, saturation
uniform vec4 uGradeB; // vibrance, temperature, tint, hueDegrees
uniform vec3 uLift;
uniform vec3 uGamma;
uniform vec3 uGain;
uniform vec3 uVignette; // amount, midpoint, feather
uniform int uLutMode;   // 0 none, 1 = 1D, 2 = 3D tetrahedral
uniform float uLutSize;
uniform float uLutIntensity;
uniform int uChromaOn;
uniform vec3 uKeyColor;
uniform vec3 uChroma;   // similarity, smoothness, spill
uniform int uKeyDom;    // dominant channel 0/1/2, -1 none
uniform int uAlphaPreview;
// Phase-6 mask (mirrors src/core/mask.ts maskAlphaAt exactly)
uniform int uMaskOn;
uniform int uMaskType;  // 0 rect, 1 ellipse
uniform vec4 uMaskRect; // x, y, w, h in layer-rect fractions
uniform float uMaskFeather;
uniform int uMaskInvert;
uniform vec2 uMaskSize; // layer rect size in canvas px
// 5.1 extras
uniform float uScaleX;
uniform float uSkewTan;
uniform float uBlurPx;
uniform vec3 uClipCircle; // cx, cy, r (r<0 off)
uniform vec4 uFxA; // pixelate blocks, chromatic px, grain amount, sharpen
uniform vec4 uFxB; // glow intensity, glow threshold, frame seed, effects on
uniform mat3 uQuadInv;
uniform int uQuadOn;
uniform int uFreeCount;
uniform vec2 uFreePts[32];
uniform float uFreeFeather;
uniform int uFreeInvert;
uniform sampler2D uBrush;
uniform int uBrushOn;
uniform float uBrushBlurPx;
out vec4 outColor;

float maskAlpha(vec2 uv) {
  if (uMaskOn == 0) return 1.0;
  vec2 p = uv * uMaskSize;
  vec2 mn = uMaskRect.xy * uMaskSize;
  vec2 sz = uMaskRect.zw * uMaskSize;
  float dist;
  if (uMaskType == 1) {
    vec2 r = max(sz * 0.5, vec2(0.001));
    vec2 q = (p - (mn + sz * 0.5)) / r;
    dist = (length(q) - 1.0) * min(r.x, r.y);
  } else {
    vec2 d = max(mn - p, p - (mn + sz));
    dist = length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0);
  }
  float featherPx = uMaskFeather * min(uMaskSize.x, uMaskSize.y);
  float a = featherPx <= 0.001
    ? (dist <= 0.0 ? 1.0 : 0.0)
    : 1.0 - smoothstep(-featherPx, featherPx, dist);
  return uMaskInvert == 1 ? 1.0 - a : a;
}

vec3 blendRgb(vec3 dst, vec3 src) {
  if (uBlend == 1) return dst * src;
  if (uBlend == 2) return 1.0 - (1.0 - dst) * (1.0 - src);
  if (uBlend == 3) {
    vec3 lo = 2.0 * dst * src;
    vec3 hi = 1.0 - 2.0 * (1.0 - dst) * (1.0 - src);
    return mix(lo, hi, step(0.5, dst));
  }
  if (uBlend == 4) return min(dst, src);
  if (uBlend == 5) return max(dst, src);
  if (uBlend == 6) { // soft-light (Pegtop)
    return (1.0 - 2.0 * src) * dst * dst + 2.0 * src * dst;
  }
  if (uBlend == 7) { // hard-light
    vec3 lo = 2.0 * dst * src;
    vec3 hi = 1.0 - 2.0 * (1.0 - dst) * (1.0 - src);
    return mix(lo, hi, step(0.5, src));
  }
  if (uBlend == 8) return abs(dst - src);
  if (uBlend == 9) return dst + src - 2.0 * dst * src;
  if (uBlend == 10) return clamp(dst / max(1.0 - src, 0.001), 0.0, 1.0);
  if (uBlend == 11) return 1.0 - clamp((1.0 - dst) / max(src, 0.001), 0.0, 1.0);
  return src;
}
float freeMaskAlpha(vec2 uv) {
  if (uFreeCount < 3) return 1.0;
  bool inside = false;
  float minDist = 1e9;
  for (int i = 0; i < 32; i++) {
    if (i >= uFreeCount) break;
    vec2 a = uFreePts[i];
    vec2 b = uFreePts[i + 1 >= uFreeCount ? 0 : i + 1];
    if ((a.y > uv.y) != (b.y > uv.y)) {
      float xInt = a.x + (uv.y - a.y) / (b.y - a.y) * (b.x - a.x);
      if (uv.x < xInt) inside = !inside;
    }
    vec2 pa = uv - a; vec2 ba = b - a;
    float t = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
    minDist = min(minDist, length(pa - ba * t));
  }
  float feather = max(uFreeFeather, 0.0);
  float a = feather <= 0.0001 ? (inside ? 1.0 : 0.0)
    : clamp(0.5 + (inside ? minDist : -minDist) / (2.0 * feather), 0.0, 1.0);
  a = a * a * (3.0 - 2.0 * a);
  return uFreeInvert == 1 ? 1.0 - a : a;
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 saturateRgb(vec3 c, float amount) {
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return mix(vec3(luma), c, amount);
}
vec3 lutFetch(vec3 idx) {
  return texelFetch(uLut3d, ivec3(idx), 0).rgb;
}
vec3 sampleLut3d(vec3 c) {
  float n = uLutSize;
  vec3 p = clamp(c, 0.0, 1.0) * (n - 1.0);
  vec3 base = floor(p);
  vec3 f = p - base;
  vec3 c000 = lutFetch(base);
  vec3 c111 = lutFetch(min(base + 1.0, vec3(n - 1.0)));
  // Tetrahedral interpolation (same decomposition as CPU sampleLut).
  if (f.x >= f.y && f.y >= f.z) {
    vec3 c100 = lutFetch(min(base + vec3(1,0,0), vec3(n - 1.0)));
    vec3 c110 = lutFetch(min(base + vec3(1,1,0), vec3(n - 1.0)));
    return c000 + f.x * (c100 - c000) + f.y * (c110 - c100) + f.z * (c111 - c110);
  } else if (f.x >= f.z && f.z >= f.y) {
    vec3 c100 = lutFetch(min(base + vec3(1,0,0), vec3(n - 1.0)));
    vec3 c101 = lutFetch(min(base + vec3(1,0,1), vec3(n - 1.0)));
    return c000 + f.x * (c100 - c000) + f.z * (c101 - c100) + f.y * (c111 - c101);
  } else if (f.z >= f.x && f.x >= f.y) {
    vec3 c001 = lutFetch(min(base + vec3(0,0,1), vec3(n - 1.0)));
    vec3 c101 = lutFetch(min(base + vec3(1,0,1), vec3(n - 1.0)));
    return c000 + f.z * (c001 - c000) + f.x * (c101 - c001) + f.y * (c111 - c101);
  } else if (f.y >= f.x && f.x >= f.z) {
    vec3 c010 = lutFetch(min(base + vec3(0,1,0), vec3(n - 1.0)));
    vec3 c110 = lutFetch(min(base + vec3(1,1,0), vec3(n - 1.0)));
    return c000 + f.y * (c010 - c000) + f.x * (c110 - c010) + f.z * (c111 - c110);
  } else if (f.y >= f.z && f.z >= f.x) {
    vec3 c010 = lutFetch(min(base + vec3(0,1,0), vec3(n - 1.0)));
    vec3 c011 = lutFetch(min(base + vec3(0,1,1), vec3(n - 1.0)));
    return c000 + f.y * (c010 - c000) + f.z * (c011 - c010) + f.x * (c111 - c011);
  } else {
    vec3 c001 = lutFetch(min(base + vec3(0,0,1), vec3(n - 1.0)));
    vec3 c011 = lutFetch(min(base + vec3(0,1,1), vec3(n - 1.0)));
    return c000 + f.z * (c001 - c000) + f.y * (c011 - c001) + f.x * (c111 - c011);
  }
}
vec3 applyGrade(vec3 c, vec2 uv) {
  if (uGradeOn == 0) return c;
  vec3 orig = c;
  float exposureGain = pow(2.0, clamp(uGradeA.x, -16.0, 16.0));
  c = ((c * exposureGain + uGradeA.y) - 0.5) * uGradeA.z + 0.5;
  float temp = clamp(uGradeB.y, -1.0, 1.0);
  float tint = clamp(uGradeB.z, -1.0, 1.0);
  c.r *= (1.0 + 0.3 * temp) * (1.0 + 0.1 * tint);
  c.g *= (1.0 + 0.05 * temp) * (1.0 - 0.25 * tint);
  c.b *= (1.0 - 0.3 * temp) * (1.0 + 0.1 * tint);
  c = pow(max(c * uGain + uLift, vec3(0.0)), 1.0 / max(uGamma, vec3(0.01)));
  float hueDeg = uGradeB.w;
  if (abs(mod(hueDeg, 360.0)) > 0.000000001) {
    float rad = hueDeg * 3.141592653589793 / 180.0;
    float cs = cos(rad);
    float sn = sin(rad);
    vec3 h;
    h.r = (0.213 + cs * 0.787 - sn * 0.213) * c.r
        + (0.715 - cs * 0.715 - sn * 0.715) * c.g
        + (0.072 - cs * 0.072 + sn * 0.928) * c.b;
    h.g = (0.213 - cs * 0.213 + sn * 0.143) * c.r
        + (0.715 + cs * 0.285 + sn * 0.14) * c.g
        + (0.072 - cs * 0.072 - sn * 0.283) * c.b;
    h.b = (0.213 - cs * 0.213 - sn * 0.787) * c.r
        + (0.715 - cs * 0.715 + sn * 0.715) * c.g
        + (0.072 + cs * 0.928 + sn * 0.072) * c.b;
    c = h;
  }
  if (abs(uGradeA.w - 1.0) > 0.000000001) c = saturateRgb(c, uGradeA.w);
  float vibrance = clamp(uGradeB.x, -1.0, 1.0);
  if (abs(vibrance) > 0.000000001) {
    float current = clamp(max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b)), 0.0, 1.0);
    c = saturateRgb(c, 1.0 + vibrance * (1.0 - current));
  }
  // Curves: per-channel then master, via 256-entry texture (R,G,B,A=master).
  vec3 cc = clamp(c, 0.0, 1.0);
  c.r = texture(uCurve, vec2(cc.r, 0.5)).r;
  c.g = texture(uCurve, vec2(cc.g, 0.5)).g;
  c.b = texture(uCurve, vec2(cc.b, 0.5)).b;
  cc = clamp(c, 0.0, 1.0);
  c.r = texture(uCurve, vec2(cc.r, 0.5)).a;
  c.g = texture(uCurve, vec2(cc.g, 0.5)).a;
  c.b = texture(uCurve, vec2(cc.b, 0.5)).a;
  if (uLutMode == 2 && uLutIntensity > 0.0) {
    c = mix(c, sampleLut3d(c), clamp(uLutIntensity, 0.0, 1.0));
  } else if (uLutMode == 1 && uLutIntensity > 0.0) {
    vec3 cc2 = clamp(c, 0.0, 1.0);
    vec3 lutRgb = vec3(
      texture(uLut1d, vec2(cc2.r, 0.5)).r,
      texture(uLut1d, vec2(cc2.g, 0.5)).g,
      texture(uLut1d, vec2(cc2.b, 0.5)).b);
    c = mix(c, lutRgb, clamp(uLutIntensity, 0.0, 1.0));
  }
  float amount = clamp(uVignette.x, -1.0, 1.0);
  if (abs(amount) > 0.000000001) {
    float dist = length(uv - 0.5) / 0.7071067811865476;
    float t = smoothstep(clamp(uVignette.y, 0.0, 1.0),
      clamp(uVignette.y, 0.0, 1.0) + max(uVignette.z, 0.0001), dist);
    c *= 1.0 - amount * t;
  }
  return clamp(c, 0.0, 1.0);
}
vec2 chromaCbCr(vec3 c) {
  float y = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  return vec2((c.b - y) * 0.564 + 0.5, (c.r - y) * 0.713 + 0.5);
}
// Returns despilled rgb in xyz, key alpha in w.
vec4 applyChroma(vec3 c) {
  if (uChromaOn == 0) return vec4(c, 1.0);
  float distance = length(chromaCbCr(c) - chromaCbCr(uKeyColor));
  float similarity = clamp(uChroma.x, 0.0, 1.0);
  float smoothness = max(uChroma.y, 0.0);
  float alpha = smoothness <= 0.000000001
    ? (distance <= similarity ? 0.0 : 1.0)
    : smoothstep(similarity, similarity + smoothness, distance);
  float spill = clamp(uChroma.z, 0.0, 1.0);
  if (spill > 0.0 && alpha < 1.0 && uKeyDom >= 0) {
    float domVal = uKeyDom == 0 ? c.r : (uKeyDom == 1 ? c.g : c.b);
    float otherMax = uKeyDom == 0 ? max(c.g, c.b) : (uKeyDom == 1 ? max(c.r, c.b) : max(c.r, c.g));
    float excess = max(0.0, domVal - otherMax);
    float reduced = clamp(domVal - excess * spill * (1.0 - alpha), 0.0, 1.0);
    if (uKeyDom == 0) c.r = reduced;
    else if (uKeyDom == 1) c.g = reduced;
    else c.b = reduced;
  }
  return vec4(c, alpha);
}
void main() {
  vec2 dstUv = gl_FragCoord.xy / uSize;
  vec3 dst = texture(uDst, dstUv).rgb;
  if (uKind == 2) { outColor = vec4(dst, 1.0); return; }
  if (uKind == 1) {
    vec2 frameUv = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uSize;
    vec3 adj = applyGrade(dst, frameUv);
    if (uFxB.w > 0.5) {
      vec2 texel = 1.0 / max(uSize, vec2(1.0));
      if (uFxA.y > 0.01) {
        adj.r = texture(uDst, dstUv + vec2(uFxA.y * texel.x, 0.0)).r;
        adj.b = texture(uDst, dstUv - vec2(uFxA.y * texel.x, 0.0)).b;
        adj = applyGrade(adj, frameUv);
      }
      if (uFxB.x > 0.01) {
        float lum = dot(adj, vec3(0.2126, 0.7152, 0.0722));
        adj = clamp(adj + adj * smoothstep(uFxB.y, 1.0, lum) * uFxB.x * 0.8, 0.0, 1.0);
      }
      if (uFxA.z > 0.001) {
        float n = hash12(floor(frameUv * uSize) + uFxB.z) - 0.5;
        adj = clamp(adj + n * uFxA.z * 0.6, 0.0, 1.0);
      }
    }
    outColor = vec4(mix(dst, adj, uOpacity * maskAlpha(frameUv)), 1.0);
    return;
  }
  vec2 pTop = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 frameUv = pTop / uSize;
  if (frameUv.x < uClip.x || frameUv.x > uClip.z || frameUv.y < uClip.y || frameUv.y > uClip.w) {
    outColor = vec4(dst, 1.0);
    return;
  }
  if (uClipCircle.z >= 0.0) {
    vec2 cc = frameUv - uClipCircle.xy;
    cc.x *= uSize.x / uSize.y;
    if (length(cc) > uClipCircle.z) { outColor = vec4(dst, 1.0); return; }
  }
  vec2 d = pTop - uCenter;
  vec2 local = vec2(uRot.x * d.x + uRot.y * d.y, -uRot.y * d.x + uRot.x * d.y);
  local.x -= uSkewTan * local.y;
  vec2 uv = local / (2.0 * uHalf) + 0.5;
  if (uQuadOn == 1) {
    vec3 q = uQuadInv * vec3(uv, 1.0);
    if (abs(q.z) < 1e-9) { outColor = vec4(dst, 1.0); return; }
    uv = q.xy / q.z;
  }
  float mAlpha = maskAlpha(uv) * freeMaskAlpha(uv);
  if (uFlip.x < 0.0) uv.x = 1.0 - uv.x;
  if (uFlip.y < 0.0) uv.y = 1.0 - uv.y;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(dst, 1.0);
    return;
  }
  vec2 sampleUv = uv;
  if (uFxB.w > 0.5 && uFxA.x > 1.0) {
    vec2 blocks = vec2(max(1.0, uMaskSize.x / uFxA.x), max(1.0, uMaskSize.y / uFxA.x));
    sampleUv = (floor(uv * blocks) + 0.5) / blocks;
  }
  vec4 src = texture(uSrc, sampleUv);
  if (uBlurPx > 0.05) {
    vec2 texel = uBlurPx / max(uMaskSize, vec2(1.0));
    vec4 acc = src * 0.25;
    acc += texture(uSrc, sampleUv + vec2(texel.x, 0.0)) * 0.125;
    acc += texture(uSrc, sampleUv - vec2(texel.x, 0.0)) * 0.125;
    acc += texture(uSrc, sampleUv + vec2(0.0, texel.y)) * 0.125;
    acc += texture(uSrc, sampleUv - vec2(0.0, texel.y)) * 0.125;
    acc += texture(uSrc, sampleUv + texel) * 0.0625;
    acc += texture(uSrc, sampleUv - texel) * 0.0625;
    acc += texture(uSrc, sampleUv + vec2(texel.x, -texel.y)) * 0.0625;
    acc += texture(uSrc, sampleUv + vec2(-texel.x, texel.y)) * 0.0625;
    src = acc;
  }
  if (uBrushOn == 1) {
    float brushAlpha = texture(uBrush, uv).r;
    if (brushAlpha > 0.001) {
      vec2 btexel = uBrushBlurPx / max(uMaskSize, vec2(1.0));
      vec4 blurred = texture(uSrc, sampleUv) * 0.2;
      blurred += texture(uSrc, sampleUv + vec2(btexel.x, 0.0)) * 0.1;
      blurred += texture(uSrc, sampleUv - vec2(btexel.x, 0.0)) * 0.1;
      blurred += texture(uSrc, sampleUv + vec2(0.0, btexel.y)) * 0.1;
      blurred += texture(uSrc, sampleUv - vec2(0.0, btexel.y)) * 0.1;
      blurred += texture(uSrc, sampleUv + btexel) * 0.1;
      blurred += texture(uSrc, sampleUv - btexel) * 0.1;
      blurred += texture(uSrc, sampleUv + vec2(btexel.x, -btexel.y)) * 0.1;
      blurred += texture(uSrc, sampleUv + vec2(-btexel.x, btexel.y)) * 0.1;
      src = mix(src, blurred, brushAlpha);
    }
  }
  if (uFxB.w > 0.5) {
    vec2 texel = 1.0 / max(uMaskSize, vec2(1.0));
    if (uFxA.y > 0.01) {
      src.r = texture(uSrc, sampleUv + vec2(uFxA.y * texel.x, 0.0)).r;
      src.b = texture(uSrc, sampleUv - vec2(uFxA.y * texel.x, 0.0)).b;
    }
    if (uFxA.w > 0.01) {
      vec3 blur3 = (texture(uSrc, sampleUv + vec2(texel.x, 0.0)).rgb
        + texture(uSrc, sampleUv - vec2(texel.x, 0.0)).rgb
        + texture(uSrc, sampleUv + vec2(0.0, texel.y)).rgb
        + texture(uSrc, sampleUv - vec2(0.0, texel.y)).rgb) * 0.25;
      src.rgb = clamp(src.rgb + (src.rgb - blur3) * uFxA.w, 0.0, 1.0);
    }
    if (uFxB.x > 0.01) {
      float lum = dot(src.rgb, vec3(0.2126, 0.7152, 0.0722));
      float bright = smoothstep(uFxB.y, 1.0, lum);
      src.rgb = clamp(src.rgb + src.rgb * bright * uFxB.x * 0.8, 0.0, 1.0);
    }
    if (uFxA.z > 0.001) {
      float n = hash12(floor(uv * uMaskSize) + uFxB.z) - 0.5;
      src.rgb = clamp(src.rgb + n * uFxA.z * 0.6, 0.0, 1.0);
    }
  }
  vec4 keyed = applyChroma(src.rgb);
  vec3 graded = applyGrade(keyed.rgb, uv);
  float alpha = src.a * keyed.a * uOpacity * mAlpha;
  if (uAlphaPreview == 1) {
    float checker = mod(floor(pTop.x / 12.0) + floor(pTop.y / 12.0), 2.0);
    vec3 board = mix(vec3(0.85), vec3(0.45), checker);
    outColor = vec4(mix(board, graded, alpha), 1.0);
    return;
  }
  outColor = vec4(mix(dst, blendRgb(dst, graded), alpha), 1.0);
}`;

const BLEND_INDEX: Record<string, number> = { normal: 0, multiply: 1, screen: 2, overlay: 3, darken: 4, lighten: 5, 'soft-light': 6, 'hard-light': 7, difference: 8, exclusion: 9, 'color-dodge': 10, 'color-burn': 11 };
const BLEND_2D: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay',
  darken: 'darken', lighten: 'lighten', 'soft-light': 'soft-light', 'hard-light': 'hard-light',
  difference: 'difference', exclusion: 'exclusion', 'color-dodge': 'color-dodge', 'color-burn': 'color-burn',
};

function sourceDims(src: TexImageSource): { w: number; h: number } {
  const anySrc = src as unknown as Record<string, number | undefined>;
  const w = anySrc.videoWidth ?? anySrc.naturalWidth ?? anySrc.width ?? 0;
  const h = anySrc.videoHeight ?? anySrc.naturalHeight ?? anySrc.height ?? 0;
  return { w, h };
}

/** Contain-fit rect (center + half extents) of a layer in canvas pixels. */
function layerRect(
  scene: SceneEvaluation, layer: SceneLayer, canvasW: number, canvasH: number,
  srcW: number, srcH: number,
): { cx: number; cy: number; halfW: number; halfH: number; rotation: number } {
  const scaleX = canvasW / scene.width;
  const scaleY = canvasH / scene.height;
  // Anchor point (phase 5): the layer rotates/scales about the anchor,
  // which sits at transform x/y; the rect center shifts opposite, rotated.
  const rad = (layer.transform.rotation * Math.PI) / 180;
  const ax = (layer.transform.anchorX ?? 0) * layer.transform.scale;
  const ay = (layer.transform.anchorY ?? 0) * layer.transform.scale;
  const anchorShiftX = -(Math.cos(rad) * ax - Math.sin(rad) * ay) * scaleX;
  const anchorShiftY = -(Math.sin(rad) * ax + Math.cos(rad) * ay) * scaleY;
  if (layer.box) {
    return {
      cx: canvasW / 2 + layer.transform.x * scaleX + anchorShiftX,
      cy: canvasH / 2 + layer.transform.y * scaleY + anchorShiftY,
      halfW: (layer.box.width * scaleX * layer.transform.scale
        * (layer.transform.scaleX ?? 1) * (layer.scaleXMul ?? 1)) / 2,
      halfH: (layer.box.height * scaleY * layer.transform.scale
        * (layer.transform.scaleY ?? 1)) / 2,
      rotation: layer.transform.rotation,
    };
  }
  const fit = Math.min(canvasW / Math.max(1, srcW), canvasH / Math.max(1, srcH));
  return {
    cx: canvasW / 2 + layer.transform.x * scaleX + anchorShiftX,
    cy: canvasH / 2 + layer.transform.y * scaleY + anchorShiftY,
    halfW: (srcW * fit * layer.transform.scale
      * (layer.transform.scaleX ?? 1) * (layer.scaleXMul ?? 1)) / 2,
    halfH: (srcH * fit * layer.transform.scale
      * (layer.transform.scaleY ?? 1)) / 2,
    rotation: layer.transform.rotation,
  };
}

function compileProgram(gl: WebGL2RenderingContext): WebGLProgram | null {
  const make = (type: number, text: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, text);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = make(gl.VERTEX_SHADER, VERT);
  const fs = make(gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  return prog;
}

function webgl2Usable(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return false;
    return compileProgram(gl) !== null;
  } catch {
    return false;
  }
}

/** Fixed texture unit of every sampler in the compositor shader. */
export const SAMPLER_UNITS = [
  ['uDst', 0], ['uSrc', 1], ['uCurve', 2], ['uLut1d', 3], ['uLut3d', 4], ['uBrush', 5],
] as const;

export class Compositor {
  readonly mode: CompositorMode;
  private gl: WebGL2RenderingContext | null = null;
  private readScratch58: Uint8Array | null = null;
  private ctx2d: CanvasRenderingContext2D | null = null;
  private program: WebGLProgram | null = null;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private accTex: (WebGLTexture | null)[] = [null, null];
  private accFbo: (WebGLFramebuffer | null)[] = [null, null];
  private srcTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private curveKey = '';
  private lutTex2d: WebGLTexture | null = null;
  private lutTex3d: WebGLTexture | null = null;
  private lutKey = '';
  private brushTex: WebGLTexture | null = null;
  private brushCache = new ByteLruCache52<Uint8Array>(16 * 1024 * 1024, 32);
  private gradeCanvas: HTMLCanvasElement | null = null;
  private maskCanvas: HTMLCanvasElement | null = null;
  private brushCanvas: HTMLCanvasElement | null = null;
  private fxCanvas: HTMLCanvasElement | null = null;
  private styleCanvas59: HTMLCanvasElement | null = null;
  private styleCache59 = new Map<string, {
    data: Uint8ClampedArray; width: number; height: number; pad: number;
  }>();
  private fxCache = new FxFrameCache(24);
  private cur = 0;
  private captionCanvas: HTMLCanvasElement | null = null;
  private captionKey = '';
  width = 0;
  height = 0;
  private disposed53 = false;

  /** 5.3: honest GPU report — renderer string + hardware/software class. */
  gpuInfo(): { mode: CompositorMode; renderer: string | null; kind: GpuKind53 } {
    if (!this.gl) return { mode: this.mode, renderer: null, kind: 'unknown' };
    let renderer: string | null = null;
    try {
      const ext = this.gl.getExtension('WEBGL_debug_renderer_info');
      renderer = ext
        ? String(this.gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
        : String(this.gl.getParameter(this.gl.RENDERER) ?? '');
    } catch { renderer = null; }
    return { mode: this.mode, renderer: renderer || null, kind: classifyRenderer53(renderer) };
  }

  /** 5.3: release every GL resource (prevents VRAM leaks across exports). */
  dispose(): void {
    if (this.disposed53) return;
    this.disposed53 = true;
    const gl = this.gl;
    if (gl) {
      for (const t of [...this.accTex, this.srcTex, this.curveTex, this.lutTex2d, this.lutTex3d, this.brushTex]) {
        if (t) gl.deleteTexture(t);
      }
      for (const f of this.accFbo) if (f) gl.deleteFramebuffer(f);
      if (this.program) gl.deleteProgram(this.program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      this.gl = null;
    }
    this.brushCache.clear();
    this.fxCache.clear();
    this.readScratch58 = null;
  }

  constructor(private canvas: HTMLCanvasElement, opts: { forceCanvas2d?: boolean } = {}) {
    if (!opts.forceCanvas2d && webgl2Usable()) {
      this.gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    }
    if (this.gl) {
      this.mode = 'webgl2';
      this.initGl();
    } else {
      this.mode = 'canvas2d';
      this.ctx2d = canvas.getContext('2d', { willReadFrequently: true });
      if (!this.ctx2d) throw new Error('no canvas context available');
    }
  }

  private initGl(): void {
    const gl = this.gl!;
    this.program = compileProgram(gl);
    if (!this.program) throw new Error('WebGL2 program failed to compile');
    for (const name of ['uDst', 'uSrc', 'uCurve', 'uLut1d', 'uLut3d', 'uSize', 'uOpacity', 'uBlend', 'uKind', 'uCenter', 'uHalf', 'uRot', 'uClip', 'uFlip', 'uGradeOn', 'uGradeA', 'uGradeB', 'uLift', 'uGamma', 'uGain', 'uVignette', 'uLutMode', 'uLutSize', 'uLutIntensity', 'uChromaOn', 'uKeyColor', 'uChroma', 'uKeyDom', 'uAlphaPreview', 'uMaskOn', 'uMaskType', 'uMaskRect', 'uMaskFeather', 'uMaskInvert', 'uMaskSize',
      'uScaleX', 'uSkewTan', 'uBlurPx', 'uClipCircle', 'uFxA', 'uFxB',
      'uQuadInv', 'uQuadOn', 'uFreeCount', 'uFreePts[0]', 'uFreeFeather', 'uFreeInvert',
      'uBrush', 'uBrushOn', 'uBrushBlurPx']) {
      this.uniforms.set(name, gl.getUniformLocation(this.program, name));
    }
    // 5.7 fix: unset samplers default to unit 0, so sampler3D collided
    // with the 2D accumulator and draws raised INVALID_OPERATION.
    gl.useProgram(this.program);
    for (const [name, unit] of SAMPLER_UNITS) gl.uniform1i(this.uniforms.get(name) ?? null, unit);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    this.srcTex = gl.createTexture();
    this.brushTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.brushTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]));
    this.curveTex = gl.createTexture();
    this.lutTex2d = gl.createTexture();
    this.lutTex3d = gl.createTexture();
    // Dummy complete textures on the grade sampler units (2=curve, 3=LUT 1D,
    // 4=LUT 3D): an incomplete sampler texture invalidates the whole draw.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const identity = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      identity[i * 4] = i; identity[i * 4 + 1] = i;
      identity[i * 4 + 2] = i; identity[i * 4 + 3] = i;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, identity);
    this.curveKey = 'identity';
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex2d);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 2, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]));
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex3d);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array(32).fill(255));
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Upload grade uniforms + curve/LUT textures for one layer. */
  private setGradeUniforms(grade: ColorGrade | undefined, active: boolean): void {
    const gl = this.gl!;
    const u = (n: string) => this.uniforms.get(n) ?? null;
    gl.uniform1i(u('uCurve'), 2);
    gl.uniform1i(u('uLut1d'), 3);
    gl.uniform1i(u('uLut3d'), 4);
    const on = active && grade !== undefined && grade.enabled && !isIdentityGrade(grade);
    gl.uniform1i(u('uGradeOn'), on ? 1 : 0);
    gl.uniform1i(u('uChromaOn'), active && grade?.enabled && grade.chroma.enabled ? 1 : 0);
    if (!grade || !active) { gl.uniform1i(u('uLutMode'), 0); return; }
    gl.uniform4f(u('uGradeA'), grade.exposure, grade.brightness, grade.contrast, grade.saturation);
    gl.uniform4f(u('uGradeB'), grade.vibrance, grade.temperature, grade.tint, grade.hue);
    gl.uniform3f(u('uLift'), grade.lift.r, grade.lift.g, grade.lift.b);
    gl.uniform3f(u('uGamma'), grade.gamma.r, grade.gamma.g, grade.gamma.b);
    gl.uniform3f(u('uGain'), grade.gain.r, grade.gain.g, grade.gain.b);
    gl.uniform3f(u('uVignette'), grade.vignette.amount, grade.vignette.midpoint, grade.vignette.feather);
    // Curve texture 256x1 RGBA: R/G/B per-channel, A master.
    const curveKey = JSON.stringify(grade.curves);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    if (curveKey !== this.curveKey) {
      this.curveKey = curveKey;
      const data = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        const x = i / 255;
        data[i * 4] = Math.round(evaluateCurve(grade.curves.red, x) * 255);
        data[i * 4 + 1] = Math.round(evaluateCurve(grade.curves.green, x) * 255);
        data[i * 4 + 2] = Math.round(evaluateCurve(grade.curves.blue, x) * 255);
        data[i * 4 + 3] = Math.round(evaluateCurve(grade.curves.master, x) * 255);
      }
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    }
    // LUT texture (explicit lut wins over preset, same as CPU reference).
    const lut: LutData | undefined = grade.lut
      ?? (grade.lutPreset ? findLutPreset(grade.lutPreset) : undefined);
    if (!lut || (grade.lut ? lut.intensity : (grade.lutIntensity ?? lut.intensity)) <= 0) {
      gl.uniform1i(u('uLutMode'), 0);
    } else {
      gl.uniform1i(u('uLutMode'), lut.dimension);
      gl.uniform1f(u('uLutSize'), lut.size);
      gl.uniform1f(u('uLutIntensity'), grade.lut ? lut.intensity : (grade.lutIntensity ?? lut.intensity));
      let hash = lut.data.length;
      for (let i = 0; i < lut.data.length; i += 997) hash = (hash * 31 + Math.round(lut.data[i]! * 1e6)) | 0;
      const key = `${lut.dimension}:${lut.size}:${lut.name}:${hash}`;
      gl.activeTexture(lut.dimension === 3 ? gl.TEXTURE4 : gl.TEXTURE3);
      if (key !== this.lutKey) {
        this.lutKey = key;
        const bytes = new Uint8Array(lut.data.length / 3 * 4);
        for (let i = 0, j = 0; i < lut.data.length; i += 3, j += 4) {
          bytes[j] = Math.round(Math.min(1, Math.max(0, lut.data[i]!)) * 255);
          bytes[j + 1] = Math.round(Math.min(1, Math.max(0, lut.data[i + 1]!)) * 255);
          bytes[j + 2] = Math.round(Math.min(1, Math.max(0, lut.data[i + 2]!)) * 255);
          bytes[j + 3] = 255;
        }
        if (lut.dimension === 3) {
          gl.bindTexture(gl.TEXTURE_3D, this.lutTex3d);
          gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
          // .cube order is red-fastest = x-fastest in texImage3D (w=r,h=g,d=b).
          gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, lut.size, lut.size, lut.size,
            0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        } else {
          gl.bindTexture(gl.TEXTURE_2D, this.lutTex2d);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, lut.size, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        }
      } else {
        gl.bindTexture(lut.dimension === 3 ? gl.TEXTURE_3D : gl.TEXTURE_2D,
          lut.dimension === 3 ? this.lutTex3d : this.lutTex2d);
      }
    }
    // Chroma key.
    const key = parseHexColor(grade.chroma.keyColor) ?? [0, 255, 0];
    gl.uniform3f(u('uKeyColor'), key[0] / 255, key[1] / 255, key[2] / 255);
    gl.uniform3f(u('uChroma'), grade.chroma.similarity, grade.chroma.smoothness, grade.chroma.spill);
    const keyMax = Math.max(key[0], key[1], key[2]);
    const keyMin = Math.min(key[0], key[1], key[2]);
    gl.uniform1i(u('uKeyDom'), keyMax - keyMin >= 32 ? key.indexOf(keyMax) : -1);
  }

  /** Upload phase-6 mask uniforms; sizePx = layer rect size in canvas px. */
  private setMaskUniforms(mask: ClipMask | undefined, sizePx: { w: number; h: number }): void {
    const gl = this.gl!;
    const u = (n: string) => this.uniforms.get(n) ?? null;
    gl.uniform1i(u('uMaskOn'), mask ? 1 : 0);
    if (!mask) return;
    gl.uniform1i(u('uMaskType'), mask.type === 'ellipse' ? 1 : 0);
    gl.uniform4f(u('uMaskRect'), mask.x, mask.y, mask.w, mask.h);
    gl.uniform1f(u('uMaskFeather'), mask.feather);
    gl.uniform1i(u('uMaskInvert'), mask.invert ? 1 : 0);
    gl.uniform2f(u('uMaskSize'), Math.max(1, sizePx.w), Math.max(1, sizePx.h));
  }

  private setExtrasUniforms(layer: SceneLayer, sizePx: { w: number; h: number }): void {
    const gl = this.gl!;
    const u = (n: string) => this.uniforms.get(n) ?? null;
    gl.uniform1f(u('uScaleX'), layer.scaleXMul ?? 1);
    gl.uniform1f(u('uSkewTan'), Math.tan(((layer.skewXDeg ?? 0) * Math.PI) / 180));
    const fx = layer.effects;
    const blur = (layer.blurPx ?? 0) + (fx?.blur.enabled ? fx.blur.radiusPx : 0);
    gl.uniform1f(u('uBlurPx'), blur);
    const cc = layer.clipCircle;
    gl.uniform3f(u('uClipCircle'), cc?.cx ?? 0, cc?.cy ?? 0, cc ? cc.r : -1);
    const rgbShift = layer.rgbShiftPx ?? 0;
    const on = (fx && !isIdentityClipEffects(fx)) || rgbShift > 0.01 ? 1 : 0;
    gl.uniform4f(u('uFxA'),
      fx?.pixelate.enabled ? fx.pixelate.blockSizePx : 0,
      (fx?.chromatic.enabled ? fx.chromatic.shiftPx : 0) + rgbShift,
      fx?.grain.enabled ? fx.grain.amount : 0,
      fx?.sharpen.enabled ? fx.sharpen.amount : 0);
    gl.uniform4f(u('uFxB'),
      fx?.glow.enabled ? fx.glow.intensity : 0,
      fx?.glow.threshold ?? 0.6,
      Math.round((layer.progress ?? 0) * 10000) % 997,
      on);
    // Quad homography inverse (uv -> source uv).
    let quadOn = 0;
    if (layer.skewQuad) {
      const m = quadHomography(layer.skewQuad);
      if (m) {
        const [a, b, c, d, e, f, g, h, i] = m as unknown as number[];
        const det = a! * (e! * i! - f! * h!) - b! * (d! * i! - f! * g!) + c! * (d! * h! - e! * g!);
        if (Math.abs(det) > 1e-12) {
          const inv = [
            (e! * i! - f! * h!) / det, (c! * h! - b! * i!) / det, (b! * f! - c! * e!) / det,
            (f! * g! - d! * i!) / det, (a! * i! - c! * g!) / det, (c! * d! - a! * f!) / det,
            (d! * h! - e! * g!) / det, (b! * g! - a! * h!) / det, (a! * e! - b! * d!) / det,
          ];
          // GLSL mat3 is column-major.
          gl.uniformMatrix3fv(u('uQuadInv'), false, new Float32Array([
            inv[0]!, inv[3]!, inv[6]!, inv[1]!, inv[4]!, inv[7]!, inv[2]!, inv[5]!, inv[8]!,
          ]));
          quadOn = 1;
        }
      }
    }
    gl.uniform1i(u('uQuadOn'), quadOn);
    const free = layer.freeMask;
    const pts = free ? free.points.slice(0, 32) : [];
    gl.uniform1i(u('uFreeCount'), pts.length);
    if (pts.length) {
      const flat = new Float32Array(64);
      pts.forEach((pt, i) => { flat[i * 2] = pt.x; flat[i * 2 + 1] = pt.y; });
      gl.uniform2fv(u('uFreePts[0]'), flat);
    }
    gl.uniform1f(u('uFreeFeather'), free?.feather ?? 0);
    gl.uniform1i(u('uFreeInvert'), free?.invert ? 1 : 0);
    // 5.2 blur brush: alpha raster texture (unit 5), cached by stroke JSON.
    const brush = layer.blurBrush;
    gl.uniform1i(u('uBrush'), 5);
    if (brush && brush.strokes.length && brush.blurRadiusPx > 0) {
      const gw = Math.max(8, Math.min(512, Math.round(sizePx.w / 2)));
      const gh = Math.max(8, Math.min(512, Math.round(sizePx.h / 2)));
      const key = `${gw}x${gh}:${JSON.stringify(brush)}`;
      let bytes = this.brushCache.get(key);
      if (!bytes) {
        const grid = rasterizeBlurBrush52(brush, gw, gh);
        bytes = new Uint8Array(gw * gh * 4);
        for (let i = 0; i < grid.length; i++) {
          const v = Math.round(Math.max(0, Math.min(1, grid[i]!)) * 255);
          bytes[i * 4] = v; bytes[i * 4 + 3] = 255;
        }
        this.brushCache.set(key, bytes, bytes.length);
      }
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, this.brushTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gw, gh, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, bytes);
      gl.uniform1i(u('uBrushOn'), 1);
      // blurRadiusPx is at 1080p reference; scale to this layer's height.
      gl.uniform1f(u('uBrushBlurPx'),
        brush.blurRadiusPx * Math.max(0.05, sizePx.h / 1080));
    } else {
      gl.uniform1i(u('uBrushOn'), 0);
      gl.uniform1f(u('uBrushBlurPx'), 0);
    }
  }

  resize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (w === this.width && h === this.height && this.canvas.width === w) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.captionKey = '';
    if (this.gl) {
      const gl = this.gl;
      for (let i = 0; i < 2; i++) {
        if (this.accTex[i]) gl.deleteTexture(this.accTex[i]!);
        if (this.accFbo[i]) gl.deleteFramebuffer(this.accFbo[i]!);
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        this.accTex[i] = tex;
        this.accFbo[i] = fbo;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  }

  private captionSource(layer: SceneLayer): HTMLCanvasElement {
    const text = layer.kind === 'caption' ? layer.text : '';
    const style = layer.kind === 'caption' ? layer.captionStyle : undefined;
    const key = `${this.width}x${this.height}:${text}:${JSON.stringify(style ?? null)}`;
    if (!this.captionCanvas) this.captionCanvas = document.createElement('canvas');
    if (this.captionKey !== key) {
      this.captionKey = key;
      const c = this.captionCanvas;
      c.width = this.width;
      c.height = this.height;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, c.width, c.height);
      if (text.trim()) {
        const lines = text.split('\n');
        const fontSize = style
          ? Math.max(10, Math.round(style.fontSize * (this.height / 1080) * 2))
          : Math.max(14, Math.round(this.height * 0.045));
        const family = style?.fontFamily ?? 'Cairo';
        ctx.font = `700 ${fontSize}px ${family}, "Segoe UI", Tahoma, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const textWidth = Math.max(...lines.map((l) => ctx.measureText(l).width));
        const tw = Math.min(c.width * 0.94, textWidth + fontSize * 1.2);
        const lineH = fontSize * 1.35;
        const th = lineH * lines.length + fontSize * 0.5;
        const x = (c.width - tw) / 2;
        const position = style?.position ?? 'bottom';
        const y = position === 'top' ? this.height * 0.05
          : position === 'center' ? (c.height - th) / 2
          : c.height - th - this.height * 0.06;
        const bg = style?.backgroundColor ?? '#000000';
        const alpha = style?.backgroundOpacity ?? 0.72;
        const n = Number.parseInt(bg.slice(1), 16);
        ctx.fillStyle = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
        ctx.beginPath();
        ctx.roundRect(x, y, tw, th, 8);
        ctx.fill();
        ctx.fillStyle = style?.color ?? '#ffffff';
        lines.forEach((line, i) => {
          ctx.fillText(line, c.width / 2, y + fontSize * 0.25 + lineH * (i + 0.5), c.width * 0.92);
        });
      }
    }
    return this.captionCanvas;
  }

  render(scene: SceneEvaluation, source: SourceProvider, opts: RenderOptions = {}): { drawMs: number; missing: number } {
    const t0 = performance.now();
    let missing = 0;
    if (this.gl) missing = this.renderGl(scene, source, opts);
    else missing = this.render2d(scene, source, opts);
    return { drawMs: performance.now() - t0, missing };
  }

  private renderGl(scene: SceneEvaluation, source: SourceProvider, opts: RenderOptions): number {
    const gl = this.gl!;
    const { width: w, height: h } = this;
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);
    const u = (n: string) => this.uniforms.get(n) ?? null;
    gl.uniform2f(u('uSize'), w, h);
    gl.uniform1i(u('uDst'), 0);
    gl.uniform1i(u('uSrc'), 1);
    this.cur = 0;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo[0]!);
    // 5.9: sequence background colour (project settings) behind layers.
    const bg = parseHexColor59(scene.backgroundColor);
    gl.clearColor(bg[0] / 255, bg[1] / 255, bg[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let missing = 0;

    for (const layer of scene.layers) {
      const next = 1 - this.cur;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo[next]!);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.accTex[this.cur]!);
      if (layer.kind === 'adjustment') {
        gl.uniform1i(u('uKind'), 1);
        gl.uniform1f(u('uOpacity'), layer.opacity);
        gl.uniform1i(u('uAlphaPreview'), 0);
        this.setMaskUniforms(layer.mask, { w, h });
        this.setExtrasUniforms(layer, { w, h });
        this.setGradeUniforms(layer.grade, opts.bypassGradeClipId !== layer.clipId);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.accTex[this.cur]!);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.cur = next;
        continue;
      }
      const src = layer.kind === 'caption' ? this.captionSource(layer)
        : isGeneratedLayer(layer) ? generatedSource(layer, w / scene.width)
        : source(layer);
      if (!src) { missing++; continue; }
      const dims = sourceDims(src);
      if (dims.w === 0 || dims.h === 0) { missing++; continue; }
      const rect = layer.kind === 'caption'
        ? { cx: w / 2, cy: h / 2, halfW: w / 2, halfH: h / 2, rotation: 0 }
        : layerRect(scene, layer, w, h, dims.w, dims.h);
      let uploadSrc: TexImageSource = src;
      if (layer.kind !== 'caption' && isActiveLayerStyle59(layer.layerStyle)) {
        const styled = this.styledSource59(
          src, dims.w, dims.h, layer, rect, h / scene.height);
        uploadSrc = styled.canvas;
        rect.halfW *= styled.growX;
        rect.halfH *= styled.growY;
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, uploadSrc);
      } catch {
        missing++;
        continue;
      }
      const rad = (rect.rotation * Math.PI) / 180;
      gl.uniform1i(u('uKind'), 0);
      gl.uniform1f(u('uOpacity'), layer.opacity);
      gl.uniform1i(u('uBlend'), BLEND_INDEX[layer.blendMode] ?? 0);
      gl.uniform2f(u('uCenter'), rect.cx, rect.cy);
      gl.uniform2f(u('uHalf'), Math.max(0.5, rect.halfW), Math.max(0.5, rect.halfH));
      gl.uniform2f(u('uRot'), Math.cos(rad), Math.sin(rad));
      const cr = layer.clipRect;
      gl.uniform4f(u('uClip'), cr?.x0 ?? 0, cr?.y0 ?? 0, cr?.x1 ?? 1, cr?.y1 ?? 1);
      gl.uniform2f(u('uFlip'),
        layer.kind === 'shape' && layer.shape.flipX ? -1 : 1,
        layer.kind === 'shape' && layer.shape.flipY ? -1 : 1);
      this.setMaskUniforms(layer.mask, { w: rect.halfW * 2, h: rect.halfH * 2 });
      this.setExtrasUniforms(layer, { w: rect.halfW * 2, h: rect.halfH * 2 });
      const gradeActive = layer.kind === 'media' && opts.bypassGradeClipId !== layer.clipId;
      this.setGradeUniforms(layer.grade, gradeActive);
      gl.uniform1i(u('uAlphaPreview'),
        opts.alphaPreviewClipId === layer.clipId && layer.kind === 'media' ? 1 : 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.accTex[this.cur]!);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.cur = next;
    }

    // Final blit to the visible canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.accTex[this.cur]!);
    gl.uniform1i(u('uKind'), 2);
    gl.uniform1i(u('uMaskOn'), 0);
    gl.uniform1i(u('uGradeOn'), 0);
    gl.uniform1i(u('uChromaOn'), 0);
    gl.uniform1i(u('uAlphaPreview'), 0);
    gl.uniform1i(u('uFreeCount'), 0);
    gl.uniform1i(u('uQuadOn'), 0);
    gl.uniform3f(u('uClipCircle'), 0, 0, -1);
    gl.uniform4f(u('uFxB'), 0, 0.6, 0, 0);
    gl.uniform1f(u('uBlurPx'), 0);
    gl.uniform1i(u('uBrushOn'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return missing;
  }

  private render2d(scene: SceneEvaluation, source: SourceProvider, opts: RenderOptions): number {
    const ctx = this.ctx2d!;
    const { width: w, height: h } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = scene.backgroundColor ?? '#000000';
    ctx.fillRect(0, 0, w, h);
    let missing = 0;
    for (const layer of scene.layers) {
      if (layer.kind === 'adjustment') {
        if (opts.bypassGradeClipId !== layer.clipId && layer.grade.enabled
          && !isIdentityGrade(layer.grade)) {
          const img = ctx.getImageData(0, 0, w, h);
          const d = img.data;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const i = (y * w + x) * 4;
              const maskMul = layer.mask
                ? maskAlphaAt(layer.mask, (x + 0.5) / w, (y + 0.5) / h, w, h)
                : 1;
              const out = applyGradePixel(
                [d[i]!, d[i + 1]!, d[i + 2]!], layer.grade,
                layer.opacity * maskMul,
                { x: (x + 0.5) / w, y: (y + 0.5) / h });
              d[i] = Math.round(out[0]); d[i + 1] = Math.round(out[1]); d[i + 2] = Math.round(out[2]);
            }
          }
          ctx.putImageData(img, 0, 0);
        }
        if (layer.effects && !isIdentityClipEffects(layer.effects)) {
          const img = ctx.getImageData(0, 0, w, h);
          const out = applyClipEffects(img.data, w, h, layer.effects,
            Math.round((layer.progress ?? 0) * 10000));
          img.data.set(out);
          ctx.putImageData(img, 0, 0);
        }
        continue;
      }
      const src = layer.kind === 'caption' ? this.captionSource(layer)
        : isGeneratedLayer(layer) ? generatedSource(layer, w / scene.width)
        : source(layer);
      if (!src) { missing++; continue; }
      const dims = sourceDims(src);
      if (dims.w === 0 || dims.h === 0) { missing++; continue; }
      let drawSrc: TexImageSource = src;
      if (layer.blurBrush && layer.blurBrush.strokes.length) {
        drawSrc = this.brushSource2d(src, dims.w, dims.h, layer);
      } else if (layer.effects && !isIdentityClipEffects(layer.effects)) {
        drawSrc = this.effectsSource2d(src, dims.w, dims.h, layer);
      } else if ((layer.blurPx ?? 0) > 0.05 || (layer.rgbShiftPx ?? 0) > 0.01) {
        drawSrc = this.effectsSource2d(src, dims.w, dims.h, layer);
      }
      if (layer.kind === 'media' && layer.grade && layer.grade.enabled
        && opts.bypassGradeClipId !== layer.clipId && !isIdentityGrade(layer.grade)) {
        drawSrc = this.gradeSource2d(src, dims.w, dims.h, layer.grade,
          opts.alphaPreviewClipId === layer.clipId);
      }
      const rect = layer.kind === 'caption'
        ? { cx: w / 2, cy: h / 2, halfW: w / 2, halfH: h / 2, rotation: 0 }
        : layerRect(scene, layer, w, h, dims.w, dims.h);
      if (layer.kind !== 'caption' && isActiveLayerStyle59(layer.layerStyle)) {
        const styled = this.styledSource59(
          drawSrc, dims.w, dims.h, layer, rect, h / scene.height);
        drawSrc = styled.canvas;
        rect.halfW *= styled.growX;
        rect.halfH *= styled.growY;
      }
      const drawLayer = (target: CanvasRenderingContext2D, alpha: number,
        blend: GlobalCompositeOperation): void => {
        target.save();
        target.globalAlpha = alpha;
        target.globalCompositeOperation = blend;
        if (layer.kind === 'caption') {
          target.drawImage(drawSrc as CanvasImageSource, 0, 0, w, h);
        } else {
          target.translate(rect.cx, rect.cy);
          target.rotate((rect.rotation * Math.PI) / 180);
          if (layer.skewXDeg) target.transform(1, 0, Math.tan((layer.skewXDeg * Math.PI) / 180), 1, 0, 0);
          if (layer.skewQuad) {
            const q = layer.skewQuad;
            target.transform(1, Math.tan((q.skewYDeg ?? 0) * Math.PI / 180),
              Math.tan((q.skewXDeg ?? 0) * Math.PI / 180), 1, 0, 0);
          }
          if (layer.kind === 'shape') {
            target.scale(layer.shape.flipX ? -1 : 1, layer.shape.flipY ? -1 : 1);
          }
          target.drawImage(drawSrc as CanvasImageSource,
            -rect.halfW, -rect.halfH, rect.halfW * 2, rect.halfH * 2);
        }
        target.restore();
      };
      ctx.save();
      if (layer.clipCircle) {
        ctx.beginPath();
        ctx.arc(layer.clipCircle.cx * w, layer.clipCircle.cy * h,
          layer.clipCircle.r * w, 0, Math.PI * 2);
        ctx.clip();
      }
      if (layer.clipPolygon && layer.clipPolygon.length > 2) {
        ctx.beginPath();
        layer.clipPolygon.forEach((pt, i) => i === 0
          ? ctx.moveTo(pt.x * w, pt.y * h) : ctx.lineTo(pt.x * w, pt.y * h));
        ctx.closePath(); ctx.clip();
      }
      if (layer.clipRects && layer.clipRects.length) {
        ctx.beginPath();
        for (const r of layer.clipRects) {
          ctx.rect(r.x0 * w, r.y0 * h, (r.x1 - r.x0) * w, (r.y1 - r.y0) * h);
        }
        ctx.clip();
      }
      if (layer.clipRect) {
        ctx.beginPath();
        ctx.rect(layer.clipRect.x0 * w, layer.clipRect.y0 * h,
          (layer.clipRect.x1 - layer.clipRect.x0) * w,
          (layer.clipRect.y1 - layer.clipRect.y0) * h);
        ctx.clip();
      }
      if (!layer.mask && !layer.freeMask) {
        drawLayer(ctx, layer.opacity, BLEND_2D[layer.blendMode] ?? 'source-over');
      } else {
        // Masked layer: render offscreen, multiply alpha per pixel with
        // the same maskAlphaAt math as the WebGL2 shader, then composite
        // with the layer's opacity/blend/clipRect.
        if (!this.maskCanvas) this.maskCanvas = document.createElement('canvas');
        const off = this.maskCanvas;
        off.width = w; off.height = h;
        const octx = off.getContext('2d', { willReadFrequently: true })!;
        octx.clearRect(0, 0, w, h);
        drawLayer(octx, 1, 'source-over');
        this.applyMaskAlpha2d(octx, (layer.freeMask ?? layer.mask)!, rect, w, h);
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = BLEND_2D[layer.blendMode] ?? 'source-over';
        ctx.drawImage(off, 0, 0);
      }
      ctx.restore();
    }
    ctx.restore();
    return missing;
  }

  /** Multiply offscreen alpha by the mask, per pixel over the layer bbox. */
  private applyMaskAlpha2d(
    octx: CanvasRenderingContext2D, mask: AnyClipMask,
    rect: { cx: number; cy: number; halfW: number; halfH: number; rotation: number },
    w: number, h: number,
  ): void {
    const rad = (rect.rotation * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => {
      const lx = sx! * rect.halfW, ly = sy! * rect.halfH;
      return [rect.cx + cos * lx - sin * ly, rect.cy + sin * lx + cos * ly] as const;
    });
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0]))));
    const x1 = Math.min(w, Math.ceil(Math.max(...corners.map((c) => c[0]))));
    const y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1]))));
    const y1 = Math.min(h, Math.ceil(Math.max(...corners.map((c) => c[1]))));
    if (x1 <= x0 || y1 <= y0) return;
    const img = octx.getImageData(x0, y0, x1 - x0, y1 - y0);
    const d = img.data;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const dx = x + 0.5 - rect.cx;
        const dy = y + 0.5 - rect.cy;
        const localX = cos * dx + sin * dy;
        const localY = -sin * dx + cos * dy;
        const u = localX / (2 * rect.halfW) + 0.5;
        const v = localY / (2 * rect.halfH) + 0.5;
        const i = ((y - y0) * (x1 - x0) + (x - x0)) * 4;
        if (u < 0 || u > 1 || v < 0 || v > 1) { d[i + 3] = 0; continue; }
        d[i + 3] = Math.round(d[i + 3]!
          * anyMaskAlphaAt(mask, u, v, rect.halfW * 2, rect.halfH * 2));
      }
    }
    octx.putImageData(img, x0, y0);
    // Anything the source painted outside the layer bbox (e.g. shadows)
    // is outside the mask's layer rect and must not leak through.
    octx.save();
    octx.globalCompositeOperation = 'destination-out';
    octx.beginPath();
    octx.rect(0, 0, w, h);
    octx.rect(x0, y0, x1 - x0, y1 - y0);
    octx.fill('evenodd');
    octx.restore();
  }

  /** 5.9 blending options: one CPU raster (stroke/overlays/glow from
   *  alpha) feeds Canvas2D directly and WebGL2 as a texture, so both
   *  paths and export share semantics. Downscaled to <=1600px like
   *  grade/effects (declared approximation). Returns the padded
   *  canvas; caller expands the layer rect by pad fractions. */
  private styledSource59(
    src: TexImageSource, srcW: number, srcH: number, layer: SceneLayer,
    rect: { halfW: number; halfH: number }, displayScale: number,
  ): { canvas: HTMLCanvasElement; growX: number; growY: number } {
    const scale = Math.min(1, 1600 / Math.max(srcW, srcH));
    const w = Math.max(2, Math.round(srcW * scale));
    const h = Math.max(2, Math.round(srcH * scale));
    const key = `${layer.clipId}:${Math.round(layer.sourceFrame * 100)}`
      + `:${w}x${h}:${JSON.stringify(layer.layerStyle)}`;
    let raster = this.styleCache59.get(key);
    if (!raster) {
      const scratch = document.createElement('canvas');
      scratch.width = w; scratch.height = h;
      const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
      sctx.clearRect(0, 0, w, h);
      sctx.drawImage(src as CanvasImageSource, 0, 0, w, h);
      const img = sctx.getImageData(0, 0, w, h);
      // Raster px per sequence px: displayed width is rect.halfW*2
      // canvas px = that / displayScale sequence px.
      const seqWidth = Math.max(1, (rect.halfW * 2) / Math.max(0.01, displayScale));
      raster = applyLayerStyleRaster59(
        img.data, w, h, layer.layerStyle!, w / seqWidth);
      if (this.styleCache59.size > 24) this.styleCache59.clear();
      this.styleCache59.set(key, raster);
    }
    if (!this.styleCanvas59) this.styleCanvas59 = document.createElement('canvas');
    const c = this.styleCanvas59;
    c.width = raster.width; c.height = raster.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.putImageData(new ImageData(
      new Uint8ClampedArray(raster.data), raster.width, raster.height), 0, 0);
    return {
      canvas: c,
      growX: raster.width / w,
      growY: raster.height / h,
    };
  }

  /** 5.1 clip effects on a downscaled copy (preview smoothness budget). */
  private effectsSource2d(
    src: TexImageSource, srcW: number, srcH: number, layer: SceneLayer,
  ): HTMLCanvasElement {
    const scale = Math.min(1, 960 / Math.max(srcW, srcH));
    const w = Math.max(1, Math.round(srcW * scale));
    const h = Math.max(1, Math.round(srcH * scale));
    const frame = Math.round((layer.progress ?? 0) * 10000);
    const key = layer.effects
      ? clipEffectsCacheKey(layer.effects, w, h, frame) + `:${layer.clipId}:${layer.sourceFrame}`
      : `blur:${layer.blurPx}:${w}x${h}:${layer.clipId}:${layer.sourceFrame}`;
    const cached = this.fxCache.get(key);
    if (!this.fxCanvas) this.fxCanvas = document.createElement('canvas');
    const c = this.fxCanvas;
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    if (cached) {
      const img = new ImageData(new Uint8ClampedArray(cached), w, h);
      ctx.putImageData(img, 0, 0);
      return c;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(src as CanvasImageSource, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    const fx = layer.effects ?? (() => {
      const d = defaultClipEffects();
      if ((layer.blurPx ?? 0) > 0.05) d.blur = { enabled: true, radiusPx: layer.blurPx ?? 0 };
      if ((layer.rgbShiftPx ?? 0) > 0.01) {
        d.chromatic = { ...d.chromatic, enabled: true, shiftPx: layer.rgbShiftPx ?? 0 };
      }
      return d;
    })();
    const scaledFx = JSON.parse(JSON.stringify(fx)) as typeof fx;
    if (scaledFx.blur.enabled) scaledFx.blur.radiusPx *= scale;
    if (scaledFx.chromatic.enabled) scaledFx.chromatic.shiftPx *= scale;
    if (scaledFx.pixelate.enabled) scaledFx.pixelate.blockSizePx = Math.max(1, scaledFx.pixelate.blockSizePx * scale);
    const out = applyClipEffects(img.data, w, h, scaledFx, frame);
    this.fxCache.set(key, new Uint8ClampedArray(out));
    img.data.set(out);
    ctx.putImageData(img, 0, 0);
    return c;
  }

  /**
   * Canvas2D blur brush: sharp source + blurred copy masked by the CPU
   * rasterized brush alpha (same rasterizeBlurBrush52 as WebGL2 texture).
   * Downscaled to <=1280 like grade/effects (declared approximation).
   */
  private brushSource2d(
    src: TexImageSource, srcW: number, srcH: number, layer: SceneLayer,
  ): HTMLCanvasElement {
    const brush = layer.blurBrush!;
    const scale = Math.min(1, 1280 / Math.max(srcW, srcH));
    const w = Math.max(2, Math.round(srcW * scale));
    const h = Math.max(2, Math.round(srcH * scale));
    if (!this.brushCanvas) this.brushCanvas = document.createElement('canvas');
    const out = this.brushCanvas;
    out.width = w; out.height = h;
    const ctx = out.getContext('2d', { willReadFrequently: true })!;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(src as CanvasImageSource, 0, 0, w, h);
    if (brush.blurRadiusPx <= 0) return out;
    // Blurred copy via clip-effects blur (CPU reference).
    const blurred = document.createElement('canvas');
    blurred.width = w; blurred.height = h;
    const bctx = blurred.getContext('2d', { willReadFrequently: true })!;
    bctx.drawImage(src as CanvasImageSource, 0, 0, w, h);
    const img = bctx.getImageData(0, 0, w, h);
    const fx = defaultClipEffects();
    fx.blur = {
      enabled: true,
      radiusPx: Math.max(0.5, brush.blurRadiusPx * (h / 1080)),
    };
    img.data.set(applyClipEffects(img.data, w, h, fx, 0));
    bctx.putImageData(img, 0, 0);
    // Mask blurred copy by brush alpha.
    const gw = Math.max(8, Math.min(512, Math.round(w / 2)));
    const gh = Math.max(8, Math.min(512, Math.round(h / 2)));
    const grid = rasterizeBlurBrush52(brush, gw, gh);
    const alphaCanvas = document.createElement('canvas');
    alphaCanvas.width = gw; alphaCanvas.height = gh;
    const actx = alphaCanvas.getContext('2d')!;
    const aimg = actx.createImageData(gw, gh);
    for (let i = 0; i < grid.length; i++) {
      aimg.data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, grid[i]!)) * 255);
    }
    actx.putImageData(aimg, 0, 0);
    bctx.globalCompositeOperation = 'destination-in';
    bctx.imageSmoothingEnabled = true;
    bctx.drawImage(alphaCanvas, 0, 0, w, h);
    ctx.drawImage(blurred, 0, 0);
    return out;
  }

  /** Canvas2D fallback: chroma + grade per pixel via the CPU reference. */
  private gradeSource2d(
    src: TexImageSource, srcW: number, srcH: number, grade: ColorGrade, alphaPreview: boolean,
  ): HTMLCanvasElement {
    if (!this.gradeCanvas) this.gradeCanvas = document.createElement('canvas');
    const c = this.gradeCanvas;
    const scale = Math.min(1, 1280 / Math.max(srcW, srcH));
    c.width = Math.max(1, Math.round(srcW * scale));
    c.height = Math.max(1, Math.round(srcH * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(src as CanvasImageSource, 0, 0, c.width, c.height);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const d = img.data;
    for (let y = 0; y < c.height; y++) {
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        const keyed = applyChromaPixel([d[i]!, d[i + 1]!, d[i + 2]!], grade.chroma);
        const out = applyGradePixel([keyed[0], keyed[1], keyed[2]], grade, 1,
          { x: (x + 0.5) / c.width, y: (y + 0.5) / c.height });
        if (alphaPreview) {
          const checker = ((x >> 3) + (y >> 3)) % 2 === 0 ? 217 : 115;
          const a = keyed[3] * (d[i + 3]! / 255);
          d[i] = Math.round(checker + (out[0] - checker) * a);
          d[i + 1] = Math.round(checker + (out[1] - checker) * a);
          d[i + 2] = Math.round(checker + (out[2] - checker) * a);
          d[i + 3] = 255;
        } else {
          d[i] = Math.round(out[0]); d[i + 1] = Math.round(out[1]); d[i + 2] = Math.round(out[2]);
          d[i + 3] = Math.round(d[i + 3]! * keyed[3]);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  /** RGBA pixels, top-down rows. */
  readPixels(): Uint8ClampedArray {
    const { width: w, height: h } = this;
    if (this.gl) {
      const gl = this.gl;
      const raw = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo[this.cur]!);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const out = new Uint8ClampedArray(w * h * 4);
      const row = w * 4;
      for (let y = 0; y < h; y++) {
        out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      }
      return out;
    }
    return this.ctx2d!.getImageData(0, 0, w, h).data;
  }

  /**
   * 5.8 export path: read into a caller-owned buffer reused across
   * frames, avoiding two full-frame allocations and a copy per frame
   * (33 MB at 4K). The caller must finish with the buffer (e.g. await
   * the IPC send) before the next call.
   */
  readPixelsInto58(out: Uint8ClampedArray): Uint8ClampedArray {
    const { width: w, height: h } = this;
    if (this.gl) {
      const gl = this.gl;
      if (!this.readScratch58 || this.readScratch58.length !== w * h * 4) {
        this.readScratch58 = new Uint8Array(w * h * 4);
      }
      const raw = this.readScratch58;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo[this.cur]!);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const row = w * 4;
      for (let y = 0; y < h; y++) {
        out.set(raw.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      }
      return out;
    }
    out.set(this.ctx2d!.getImageData(0, 0, w, h).data);
    return out;
  }

  async toPngBytes(): Promise<Uint8Array> { return this.toImageBytes('image/png'); }
  async toImageBytes(mime: 'image/png' | 'image/jpeg' | 'image/webp', quality = 0.9): Promise<Uint8Array> {
    const blob = await new Promise<Blob | null>((resolve) => this.canvas.toBlob(resolve, mime, quality));
    if (!blob) throw new Error(`تعذّر إنشاء ${mime} من المعاينة`);
    return new Uint8Array(await blob.arrayBuffer());
  }
}
