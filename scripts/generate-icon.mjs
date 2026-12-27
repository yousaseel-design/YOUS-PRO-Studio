// Generates the YOUS-PRO Studio application icon programmatically — no
// external assets, no image libraries. Pure Node: signed-distance-field
// rendering at 1024x1024, box-filter downsampling, a hand-rolled PNG
// encoder (zlib + CRC32), and PNG-in-ICO / PNG-in-ICNS assembly.
//
// Outputs (build/):
//   icon.png          1024x1024 master (electron-builder source)
//   icon.ico          Windows icon (16..256 PNG entries)
//   icon.icns         macOS icon (ic07..ic14 PNG entries)
//   icons/<n>x<n>.png Linux icon set (16..1024)
// electron-builder can also derive .ico/.icns from icon.png itself; the
// pre-generated files keep builds reproducible and offline-friendly.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = join(root, 'build');
const SIZE = 1024;

// ---------- PNG encoder ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
/** rgba: Uint8Array w*h*4. Returns a PNG Buffer (8-bit RGBA). */
export function encodePng(rgba, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  // Rows with Sub filter (1) for better deflate on gradients.
  const stride = w * 4;
  const raw = Buffer.alloc(h * (stride + 1));
  for (let y = 0; y < h; y++) {
    const ro = y * (stride + 1);
    raw[ro] = 1;
    for (let x = 0; x < stride; x++) {
      const cur = rgba[y * stride + x];
      const left = x >= 4 ? rgba[y * stride + x - 4] : 0;
      raw[ro + 1 + x] = (cur - left) & 0xff;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- SDF helpers ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const cover = (d) => clamp01(0.5 - d); // d in pixels, AA over 1px
function sdRoundBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - (hx - r);
  const qy = Math.abs(py - cy) - (hy - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax, pay = py - ay, bax = bx - ax, bay = by - ay;
  const t = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * t, pay - bay * t);
}
// Signed distance to a triangle (negative inside), after Inigo Quilez.
function sdTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay, e1x = cx - bx, e1y = cy - by, e2x = ax - cx, e2y = ay - cy;
  const v0x = px - ax, v0y = py - ay, v1x = px - bx, v1y = py - by, v2x = px - cx, v2y = py - cy;
  const pq = (vx, vy, ex, ey) => {
    const t = clamp01((vx * ex + vy * ey) / (ex * ex + ey * ey));
    const dx = vx - ex * t, dy = vy - ey * t;
    return dx * dx + dy * dy;
  };
  const s = Math.sign(e0x * e2y - e0y * e2x) || 1;
  const d = Math.min(
    pq(v0x, v0y, e0x, e0y), pq(v1x, v1y, e1x, e1y), pq(v2x, v2y, e2x, e2y),
  );
  const inside = Math.min(
    s * (v0x * e0y - v0y * e0x), s * (v1x * e1y - v1y * e1x), s * (v2x * e2y - v2y * e2x),
  );
  return -Math.sqrt(d) * Math.sign(inside || 1);
}
const lerp = (a, b, t) => a + (b - a) * t;
function mix3(c1, c2, t) { return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)]; }

// ---------- Render master 1024x1024 ----------
// Mark: rounded-square "film frame" with diagonal violet->cyan gradient,
// film perforations down both sides, and a white play triangle.
function renderMaster() {
  const S = SIZE;
  const rgba = new Uint8Array(S * S * 4);
  const margin = 56;                 // breathing room (macOS-style mask)
  const half = S / 2 - margin;
  const radius = 196;
  const cTop = [0x4c, 0x1d, 0x95];   // deep violet
  const cMid = [0x7c, 0x3a, 0xed];   // violet
  const cBot = [0x06, 0xb6, 0xd4];   // cyan
  // Play triangle vertices (optically centred: shifted right a touch).
  const tri = [408, 322, 408, 702, 726, 512];
  const triRound = 34;
  // Film perforations: two columns of rounded slots.
  const perfX = [margin + 52, S - margin - 52];
  const perfYs = [232, 372, 512, 652, 792];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const px = x + 0.5, py = y + 0.5;
      const dBox = sdRoundBox(px, py, S / 2, S / 2, half, half, radius);
      const aBox = cover(dBox);
      if (aBox <= 0) continue;
      // Diagonal gradient + soft centre glow.
      const t = clamp01((px + py) / (2 * S));
      let col = t < 0.55 ? mix3(cTop, cMid, t / 0.55) : mix3(cMid, cBot, (t - 0.55) / 0.45);
      const glow = Math.max(0, 1 - Math.hypot(px - S / 2, py - S / 2) / (S * 0.62));
      col = mix3(col, [0xff, 0xff, 0xff], glow * glow * 0.14);
      // Inner frame stroke.
      const dStroke = Math.abs(sdRoundBox(px, py, S / 2, S / 2, half - 26, half - 26, radius - 26)) - 3;
      col = mix3(col, [0xff, 0xff, 0xff], cover(dStroke) * 0.22);
      // Perforations (translucent white slots).
      let perf = 0;
      for (const cx of perfX) {
        for (const cy of perfYs) {
          perf = Math.max(perf, cover(sdRoundBox(px, py, cx, cy, 17, 30, 9)));
        }
      }
      col = mix3(col, [0xff, 0xff, 0xff], perf * 0.28);
      // Play triangle with a soft drop shadow.
      const dShadow = sdTriangle(px, py - 14, ...tri) - triRound;
      col = mix3(col, [0x1e, 0x1b, 0x4b], cover(dShadow + 10) * 0.35);
      const dTri = sdTriangle(px, py, ...tri) - triRound;
      col = mix3(col, [0xff, 0xff, 0xff], cover(dTri));
      const o = (y * S + x) * 4;
      rgba[o] = Math.round(col[0]);
      rgba[o + 1] = Math.round(col[1]);
      rgba[o + 2] = Math.round(col[2]);
      rgba[o + 3] = Math.round(aBox * 255);
    }
  }
  return rgba;
}

// Premultiplied area-average downsample to any target size.
function downsample(rgba, w, ow) {
  const out = new Uint8Array(ow * ow * 4);
  const scale = w / ow;
  for (let y = 0; y < ow; y++) {
    for (let x = 0; x < ow; x++) {
      const x0 = x * scale, x1 = x0 + scale, y0 = y * scale, y1 = y0 + scale;
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) {
        const wy = Math.min(y1, sy + 1) - Math.max(y0, sy);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
          const wx = Math.min(x1, sx + 1) - Math.max(x0, sx);
          const weight = wx * wy;
          const o = (sy * w + sx) * 4;
          const alpha = rgba[o + 3] / 255;
          r += rgba[o] * alpha * weight;
          g += rgba[o + 1] * alpha * weight;
          b += rgba[o + 2] * alpha * weight;
          a += rgba[o + 3] * weight;
          area += weight;
        }
      }
      const oo = (y * ow + x) * 4;
      const aAvg = a / area;
      if (aAvg > 0) {
        out[oo] = Math.min(255, Math.round(r / area / (aAvg / 255)));
        out[oo + 1] = Math.min(255, Math.round(g / area / (aAvg / 255)));
        out[oo + 2] = Math.min(255, Math.round(b / area / (aAvg / 255)));
      }
      out[oo + 3] = Math.round(aAvg);
    }
  }
  return out;
}

// ---------- ICO / ICNS assembly (PNG payloads) ----------
function buildIco(entries) { // entries: [{size, png}]
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(entries.length, 4);
  const dirs = [];
  let offset = 6 + entries.length * 16;
  for (const e of entries) {
    const d = Buffer.alloc(16);
    d[0] = e.size >= 256 ? 0 : e.size;
    d[1] = e.size >= 256 ? 0 : e.size;
    d[2] = 0; d[3] = 0;
    d.writeUInt16LE(1, 4);  // planes
    d.writeUInt16LE(32, 6); // bpp
    d.writeUInt32LE(e.png.length, 8);
    d.writeUInt32LE(offset, 12);
    offset += e.png.length;
    dirs.push(d);
  }
  return Buffer.concat([header, ...dirs, ...entries.map((e) => e.png)]);
}
function buildIcns(entries) { // entries: [{type, png}]
  const parts = entries.map((e) => {
    const head = Buffer.alloc(8);
    head.write(e.type, 0, 'ascii');
    head.writeUInt32BE(e.png.length + 8, 4);
    return Buffer.concat([head, e.png]);
  });
  const total = 8 + parts.reduce((s, p) => s + p.length, 0);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(total, 4);
  return Buffer.concat([header, ...parts]);
}

// ---------- Main ----------
const master = renderMaster();
const pngBySize = new Map();
for (const size of [1024, 512, 256, 128, 64, 48, 32, 24, 16]) {
  const px = size === SIZE ? master : downsample(master, SIZE, size);
  pngBySize.set(size, encodePng(px, size, size));
}
mkdirSync(join(buildDir, 'icons'), { recursive: true });
writeFileSync(join(buildDir, 'icon.png'), pngBySize.get(1024));
for (const [size, png] of pngBySize) {
  writeFileSync(join(buildDir, 'icons', `${size}x${size}.png`), png);
}
writeFileSync(join(buildDir, 'icon.ico'), buildIco(
  [16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, png: pngBySize.get(size) })),
));
writeFileSync(join(buildDir, 'icon.icns'), buildIcns([
  { type: 'ic11', png: pngBySize.get(32) },   // 16@2x
  { type: 'ic12', png: pngBySize.get(64) },   // 32@2x
  { type: 'ic07', png: pngBySize.get(128) },
  { type: 'ic13', png: pngBySize.get(256) },  // 128@2x
  { type: 'ic08', png: pngBySize.get(256) },
  { type: 'ic14', png: pngBySize.get(512) },  // 256@2x
  { type: 'ic09', png: pngBySize.get(512) },
  { type: 'ic10', png: pngBySize.get(1024) }, // 512@2x
]));
console.log('icon: build/icon.png (1024x1024), build/icon.ico, build/icon.icns, build/icons/*.png');
