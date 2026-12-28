/**
 * Generated layer sources (phase 3): embedded Arabic fonts, text raster,
 * user-supplied shape stickers, and solid/gradient backgrounds.
 * The same raster is used by WebGL2, Canvas2D, preview, snapshot and
 * export, so all paths agree pixel-for-pixel.
 */
import type { SceneLayer } from '../core/scene.js';
import { revealCount, wrapTextLines } from '../core/effects.js';
import { shapeById } from '../core/shapesCatalog.js';
import { motionRaster, proceduralBackgroundRaster, vfxRaster } from './generated51.js';
import { background52Raster, particles52Raster, vector52Raster } from './generated52.js';
import { ByteLruCache52 } from '../core/engine52.js';
import { textFilterDrawPlan } from '../core/fx51.js';

const assetUrl = (rel: string): string => new URL(`../assets/${rel}`, import.meta.url).href;

const FONT_FILES: { family: string; weight: number; file: string }[] = [
  { family: 'Cairo', weight: 400, file: 'fonts/cairo-arabic-400-normal.woff2' },
  { family: 'Cairo', weight: 400, file: 'fonts/cairo-latin-400-normal.woff2' },
  { family: 'Cairo', weight: 700, file: 'fonts/cairo-arabic-700-normal.woff2' },
  { family: 'Cairo', weight: 700, file: 'fonts/cairo-latin-700-normal.woff2' },
  { family: 'Tajawal', weight: 400, file: 'fonts/tajawal-arabic-400-normal.woff2' },
  { family: 'Tajawal', weight: 400, file: 'fonts/tajawal-latin-400-normal.woff2' },
  { family: 'Tajawal', weight: 700, file: 'fonts/tajawal-arabic-700-normal.woff2' },
  { family: 'Tajawal', weight: 700, file: 'fonts/tajawal-latin-700-normal.woff2' },
  { family: 'Amiri', weight: 400, file: 'fonts/amiri-arabic-400-normal.woff2' },
  { family: 'Amiri', weight: 400, file: 'fonts/amiri-latin-400-normal.woff2' },
  { family: 'Amiri', weight: 700, file: 'fonts/amiri-arabic-700-normal.woff2' },
  { family: 'Amiri', weight: 700, file: 'fonts/amiri-latin-700-normal.woff2' },
];

let fontsPromise: Promise<boolean> | null = null;
export let fontsLoaded = false;

/** Load embedded OFL fonts (Cairo/Tajawal/Amiri) via FontFace + app://. */
export function ensureFonts(): Promise<boolean> {
  if (!fontsPromise) {
    fontsPromise = (async () => {
      try {
        await Promise.all(FONT_FILES.map(async ({ family, weight, file }) => {
          const face = new FontFace(family, `url("${assetUrl(file)}") format("woff2")`, {
            weight: String(weight), style: 'normal',
          });
          await face.load();
          document.fonts.add(face);
        }));
        await document.fonts.ready;
        fontsLoaded = true;
        rasterCache.clear();
        return true;
      } catch {
        fontsLoaded = false;
        return false;
      }
    })();
  }
  return fontsPromise;
}

const userFontFamilies = new Set<string>();
/** Register a user-imported font (5.1) from bytes/data URL; clears rasters. */
export async function registerUserFont(family: string, source: string): Promise<boolean> {
  try {
    const face = new FontFace(family, `url("${source}")`);
    await face.load();
    document.fonts.add(face);
    userFontFamilies.add(family);
    rasterCache.clear();
    return true;
  } catch { return false; }
}
export function hasUserFont(family: string): boolean { return userFontFamilies.has(family); }

// 5.2: byte-bounded LRU (engine52) — 96 MiB of rasters, 128 entries max,
// whichever binds first; a single oversize raster is used but not retained.
const rasterCache = new ByteLruCache52<HTMLCanvasElement>(96 * 1024 * 1024, 128);
export function rasterCacheStats52(): ReturnType<ByteLruCache52<HTMLCanvasElement>['stats']> {
  return rasterCache.stats();
}
function cachedRaster(key: string, make: () => HTMLCanvasElement): HTMLCanvasElement {
  const hit = rasterCache.get(key);
  if (hit) return hit;
  const canvas = make();
  rasterCache.set(key, canvas, canvas.width * canvas.height * 4);
  return canvas;
}

function hexToRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/** Rasterize a text layer at `scale` (canvas px per sequence px). */
export function textRaster(layer: Extract<SceneLayer, { kind: 'text' }>, scale: number): HTMLCanvasElement {
  const st = layer.textStyle;
  const revealKey = layer.reveal ? `${layer.reveal.mode}:${layer.reveal.progress.toFixed(3)}` : '';
  const key = `text:${scale.toFixed(3)}:${fontsLoaded}:${JSON.stringify(st)}:${revealKey}:${layer.charReveal ?? ''}:${layer.letterSpacingEm ?? 0}:${layer.glowStrength ?? 0}:${layer.text}`;
  return cachedRaster(key, () => {
    const w = Math.max(2, Math.round(st.boxWidth * scale));
    const h = Math.max(2, Math.round(st.boxHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    const pad = st.padding * scale;
    if (st.backgroundOpacity > 0) {
      ctx.fillStyle = hexToRgba(st.backgroundColor, st.backgroundOpacity);
      ctx.beginPath();
      ctx.roundRect(0, 0, w, h, Math.min(st.cornerRadius * scale, w / 2, h / 2));
      ctx.fill();
    }
    const fontPx = st.fontSize * scale;
    ctx.font = `${st.fontWeight} ${fontPx}px "${st.fontFamily}", "Segoe UI", Tahoma, sans-serif`;
    ctx.direction = st.direction;
    const maxTextWidth = Math.max(10, w - pad * 2);
    let text = layer.text;
    if (layer.charReveal !== null && layer.charReveal !== undefined && layer.charReveal < 1) {
      const chars = [...text];
      text = chars.slice(0, Math.ceil(chars.length * Math.max(0, layer.charReveal))).join('');
    }
    let lines = wrapTextLines(text, maxTextWidth, (s) => ctx.measureText(s).width);
    if (layer.reveal?.mode === 'lines') {
      lines = lines.slice(0, revealCount(lines.length, layer.reveal.progress));
    } else if (layer.reveal?.mode === 'words') {
      const totalWords = lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
      let remaining = revealCount(totalWords, layer.reveal.progress);
      lines = lines.map((line) => {
        if (remaining <= 0) return '';
        const words = line.split(/(\s+)/);
        let out = '';
        for (const part of words) {
          if (/^\s+$/.test(part)) { out += part; continue; }
          if (remaining <= 0) break;
          out += part;
          remaining--;
        }
        return out.trim();
      });
    }
    const lineH = fontPx * st.lineHeight;
    const blockH = lines.length * lineH;
    let y = (h - blockH) / 2 + lineH / 2;
    ctx.textBaseline = 'middle';
    const alignX = (lineWidth: number): number => {
      const startX = st.direction === 'rtl' ? w - pad - lineWidth : pad;
      const endX = st.direction === 'rtl' ? pad : w - pad - lineWidth;
      if (st.align === 'center') return (w - lineWidth) / 2;
      return st.align === 'start' ? startX : endX;
    };
    for (const line of lines) {
      if (line) {
        const lw = ctx.measureText(line).width;
        const x = alignX(lw);
        ctx.textAlign = 'left';
        const filters = st.filters;
        const plan = filters ? textFilterDrawPlan(filters, scale) : [];
        const glowOp = plan.find((o) => o.op === 'glow');
        const shadowOp = plan.find((o) => o.op === 'shadow');
        const outlineOp = plan.find((o) => o.op === 'outline');
        const fillOp = plan.find((o) => o.op === 'fill');
        const gradientOp = fillOp && fillOp.op === 'fill' ? fillOp.gradient : null;
        const extraGlow = (layer.glowStrength ?? 0) * 28 * scale;
        if (glowOp && glowOp.op === 'glow') {
          ctx.shadowColor = glowOp.color; ctx.shadowBlur = glowOp.blurPx + extraGlow;
          ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
        } else if (extraGlow > 0) {
          ctx.shadowColor = st.color; ctx.shadowBlur = extraGlow;
          ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
        } else if (shadowOp && shadowOp.op === 'shadow') {
          ctx.shadowColor = shadowOp.color; ctx.shadowBlur = shadowOp.blurPx;
          ctx.shadowOffsetX = shadowOp.offsetX; ctx.shadowOffsetY = shadowOp.offsetY;
        } else if (st.shadowBlur > 0) {
          ctx.shadowColor = st.shadowColor;
          ctx.shadowBlur = st.shadowBlur * scale;
          ctx.shadowOffsetX = st.shadowOffsetX * scale;
          ctx.shadowOffsetY = st.shadowOffsetY * scale;
        } else {
          ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
        }
        try { (ctx as unknown as { letterSpacing: string }).letterSpacing = `${(layer.letterSpacingEm ?? 0) * fontPx}px`; } catch { /* older canvas */ }
        if (outlineOp && outlineOp.op === 'outline') {
          ctx.strokeStyle = outlineOp.color; ctx.lineWidth = outlineOp.widthPx;
          ctx.lineJoin = 'round'; ctx.strokeText(line, x, y);
        } else if (st.strokeWidth > 0) {
          ctx.strokeStyle = st.strokeColor;
          ctx.lineWidth = st.strokeWidth * scale;
          ctx.lineJoin = 'round';
          ctx.strokeText(line, x, y);
        }
        if (gradientOp) {
          const grad = ctx.createLinearGradient(0, y - fontPx / 2, 0, y + fontPx / 2);
          grad.addColorStop(0, gradientOp.color1); grad.addColorStop(1, gradientOp.color2);
          ctx.fillStyle = grad;
        } else ctx.fillStyle = st.color;
        ctx.fillText(line, x, y);
        try { (ctx as unknown as { letterSpacing: string }).letterSpacing = '0px'; } catch { /* ignore */ }
      }
      y += lineH;
    }
    return canvas;
  });
}

const shapeImages = new Map<string, HTMLImageElement>();
const shapeReady = new Set<string>();
let onShapeReady: (() => void) | null = null;
export function setShapeReadyCallback(cb: () => void): void { onShapeReady = cb; }

/** Image for a catalog shape (user-supplied sticker), loading on demand. */
export function shapeImage(catalogId: string): HTMLImageElement | null {
  const entry = shapeById(catalogId);
  if (!entry) return null;
  let img = shapeImages.get(catalogId);
  if (!img) {
    img = new Image();
    img.decoding = 'async';
    img.addEventListener('load', () => {
      shapeReady.add(catalogId);
      onShapeReady?.();
    });
    img.src = assetUrl(entry.file);
    shapeImages.set(catalogId, img);
  }
  return shapeReady.has(catalogId) || (img.complete && img.naturalWidth > 0) ? img : null;
}

/** Wait until a shape image is decoded (export path). */
export async function ensureShapeImage(catalogId: string): Promise<HTMLImageElement | null> {
  const entry = shapeById(catalogId);
  if (!entry) return null;
  let img = shapeImages.get(catalogId);
  if (!img) {
    shapeImage(catalogId);
    img = shapeImages.get(catalogId)!;
  }
  try {
    await img.decode();
    shapeReady.add(catalogId);
    return img;
  } catch {
    return null;
  }
}

export function shapeThumbnailUrl(catalogId: string): string {
  const entry = shapeById(catalogId);
  return entry ? assetUrl(entry.file) : '';
}

export function backgroundRaster(
  layer: Extract<SceneLayer, { kind: 'background' | 'solid' }>, scale: number,
): HTMLCanvasElement {
  const box = layer.box ?? { width: 640, height: 360 };
  const key = layer.kind === 'solid'
    ? `solid:${layer.color}`
    : `bg:${scale.toFixed(3)}:${JSON.stringify(layer.background)}:${box.width}x${box.height}:${Math.round((layer.progress ?? 0) * 60)}`;
  return cachedRaster(key, () => {
    const w = Math.max(2, Math.round(box.width * scale));
    const h = Math.max(2, Math.round(box.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    if (layer.kind === 'background' && layer.background.background52) {
      const proc52 = background52Raster(layer, scale);
      if (proc52) { ctx.drawImage(proc52, 0, 0); return canvas; }
    }
    if (layer.kind === 'background' && layer.background.procedural) {
      const proc = proceduralBackgroundRaster(layer, scale);
      if (proc) { ctx.drawImage(proc, 0, 0); return canvas; }
    }
    if (layer.kind === 'solid' || layer.background.type === 'solid') {
      ctx.fillStyle = layer.kind === 'solid' ? layer.color : layer.background.color1;
      ctx.fillRect(0, 0, w, h);
    } else {
      const rad = (layer.background.angle * Math.PI) / 180;
      const dx = Math.cos(rad) * w / 2;
      const dy = Math.sin(rad) * h / 2;
      const grad = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
      grad.addColorStop(0, layer.background.color1);
      grad.addColorStop(1, layer.background.color2);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
    return canvas;
  });
}

/**
 * Generated source for a layer, or null when the layer needs the media
 * pool / its shape image is still loading. `scale` = canvas/sequence px.
 */
export function generatedSource(layer: SceneLayer, scale: number): TexImageSource | null {
  switch (layer.kind) {
    case 'text': return textRaster(layer, scale);
    case 'shape': {
      const img = shapeImage(layer.shape.catalogId);
      if (!img) return null;
      // Downscale the 1000x1000 sticker to display size once (cached), so
      // WebGL texture uploads stay small; original file is untouched.
      const w = Math.max(2, Math.round(layer.shape.width * scale));
      const h = Math.max(2, Math.round(layer.shape.height * scale));
      return cachedRaster(`shape:${layer.shape.catalogId}:${w}x${h}`, () => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        return canvas;
      });
    }
    case 'background':
    case 'solid': return backgroundRaster(layer, scale);
    case 'motion': return cachedRaster(
      `motion:${scale.toFixed(3)}:${Math.round((layer.progress ?? 1) * 120)}:${JSON.stringify(layer.motion)}`,
      () => motionRaster(layer, scale));
    case 'vfx': return cachedRaster(
      `vfx:${scale.toFixed(3)}:${Math.round((layer.progress ?? 0) * 240)}:${layer.box?.width}x${layer.box?.height}:${JSON.stringify(layer.vfx)}`,
      () => vfxRaster(layer, scale));
    case 'vector': return cachedRaster(
      `vector:${scale.toFixed(3)}:${JSON.stringify(layer.vectorShape)}`,
      () => vector52Raster(layer, scale));
    case 'particles': return cachedRaster(
      `particles:${scale.toFixed(3)}:${Math.round((layer.progress ?? 0) * 240)}:${layer.box?.width}x${layer.box?.height}:${JSON.stringify(layer.particles52)}`,
      () => particles52Raster(layer, scale));
    default: return null;
  }
}

export function isGeneratedLayer(layer: SceneLayer): boolean {
  return layer.kind === 'text' || layer.kind === 'shape'
    || layer.kind === 'background' || layer.kind === 'solid'
    || layer.kind === 'motion' || layer.kind === 'vfx'
    || layer.kind === 'vector' || layer.kind === 'particles';
}
