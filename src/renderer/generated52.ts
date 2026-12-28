/**
 * 5.2 generated rasters: procedural backgrounds, particles/light and the
 * editable Bézier vector shape. Painted from the pure geometry in
 * core/content52 + core/gaps52 so preview, snapshot and export share the
 * exact same raster (preview = export).
 */
import {
  backgroundGeometry52, generateParticles52,
} from '../core/content52.js';
import { sampleVectorPath52 } from '../core/gaps52.js';
import type { SceneLayer } from '../core/scene.js';

const reducedMotion = (): boolean =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function hexRgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, alpha))})`;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(w));
  canvas.height = Math.max(2, Math.round(h));
  return [canvas, canvas.getContext('2d')!];
}

export function background52Raster(
  layer: Extract<SceneLayer, { kind: 'background' }>, scale: number,
): HTMLCanvasElement | null {
  const style = layer.background.background52;
  if (!style) return null;
  const box = layer.box ?? { width: 1920, height: 1080 };
  const w = box.width * scale, h = box.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const ops = backgroundGeometry52(style, layer.progress ?? 0, { reducedMotion: reducedMotion() });
  for (const op of ops) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, op.opacity));
    switch (op.op) {
      case 'fill':
        ctx.fillStyle = op.color; ctx.fillRect(0, 0, w, h); break;
      case 'linear-gradient': {
        const rad = (op.angleDeg * Math.PI) / 180;
        const dx = Math.cos(rad) * w / 2, dy = Math.sin(rad) * h / 2;
        const grad = ctx.createLinearGradient(w / 2 - dx, h / 2 - dy, w / 2 + dx, h / 2 + dy);
        op.colors.forEach((c, i) => grad.addColorStop(op.colors.length === 1 ? 0 : i / (op.colors.length - 1), c));
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h); break;
      }
      case 'radial-gradient': {
        const grad = ctx.createRadialGradient(op.cx * w, op.cy * h, 0, op.cx * w, op.cy * h, op.r * Math.max(w, h));
        op.colors.forEach((c, i) => grad.addColorStop(op.colors.length === 1 ? 0 : i / (op.colors.length - 1), c));
        ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h); break;
      }
      case 'circle':
        ctx.beginPath(); ctx.arc(op.x * w, op.y * h, Math.max(0.5, op.r * h), 0, Math.PI * 2);
        if (op.stroke) { ctx.strokeStyle = op.color; ctx.lineWidth = Math.max(1, 2 * scale); ctx.stroke(); }
        else { ctx.fillStyle = op.color; ctx.fill(); }
        break;
      case 'rect':
        ctx.translate(op.x * w, op.y * h);
        ctx.rotate((op.rotationDeg * Math.PI) / 180);
        ctx.fillStyle = op.color;
        ctx.fillRect(-op.w * w / 2, -op.h * h / 2, op.w * w, op.h * h);
        break;
      case 'line':
        ctx.strokeStyle = op.color;
        ctx.lineWidth = Math.max(1, op.width * h);
        ctx.beginPath(); ctx.moveTo(op.x0 * w, op.y0 * h); ctx.lineTo(op.x1 * w, op.y1 * h); ctx.stroke();
        break;
      case 'polygon':
        ctx.beginPath();
        op.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * w, p.y * h) : ctx.lineTo(p.x * w, p.y * h));
        ctx.closePath(); ctx.fillStyle = op.color; ctx.fill();
        break;
    }
    ctx.restore();
  }
  return canvas;
}

export function particles52Raster(
  layer: Extract<SceneLayer, { kind: 'particles' }>, scale: number,
): HTMLCanvasElement {
  const box = layer.box ?? { width: 1920, height: 1080 };
  const w = box.width * scale, h = box.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const elements = generateParticles52(layer.particles52, layer.progress ?? 0,
    { reducedMotion: reducedMotion() });
  for (const elm of elements) {
    const x = elm.x * w, y = elm.y * h;
    const size = Math.max(1, elm.size * h);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, elm.opacity));
    ctx.translate(x, y);
    ctx.rotate(((elm.rotationDeg ?? 0) * Math.PI) / 180);
    if (elm.shape === 'blob') {
      const len = Math.max(size, (elm.length ?? 0) * w);
      if (len > size * 2.2) {
        // Aurora ribbon / wide glow: horizontal soft band.
        const grad = ctx.createLinearGradient(0, -size, 0, size);
        grad.addColorStop(0, hexRgba(elm.color, 0));
        grad.addColorStop(0.5, hexRgba(elm.color, 0.8));
        grad.addColorStop(1, hexRgba(elm.color, 0));
        ctx.fillStyle = grad;
        ctx.fillRect(-len / 2, -size, len, size * 2);
      } else {
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
        grad.addColorStop(0, hexRgba(elm.color, 0.9));
        grad.addColorStop(1, hexRgba(elm.color, 0));
        ctx.fillStyle = grad;
        ctx.beginPath(); ctx.arc(0, 0, size, 0, Math.PI * 2); ctx.fill();
      }
    } else if (elm.shape === 'streak') {
      ctx.strokeStyle = elm.color;
      ctx.lineWidth = Math.max(1, size * 0.35);
      ctx.lineCap = 'round';
      const len = Math.max(size * 2, (elm.length ?? 0.2) * w);
      ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke();
      // Cross sparkle for magic-sparkle style streaks.
      if (layer.particles52.kind === 'magic-sparkle') {
        ctx.beginPath(); ctx.moveTo(0, -len / 2); ctx.lineTo(0, len / 2); ctx.stroke();
      }
    } else if (elm.shape === 'rect') {
      // Petal/leaf: ellipse-ish quad.
      ctx.fillStyle = elm.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, size, size * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      if (layer.particles52.kind === 'bubbles') {
        ctx.strokeStyle = elm.color;
        ctx.lineWidth = Math.max(1, size * 0.12);
        ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = hexRgba('#ffffff', 0.7);
        ctx.beginPath(); ctx.arc(-size * 0.16, -size * 0.16, size * 0.1, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = elm.color;
        ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
  return canvas;
}

export function vector52Raster(
  layer: Extract<SceneLayer, { kind: 'vector' }>, scale: number,
): HTMLCanvasElement {
  const box = layer.box ?? { width: 640, height: 640 };
  const w = box.width * scale, h = box.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const shape = layer.vectorShape;
  const pts = sampleVectorPath52(shape, 24);
  if (pts.length < 2) return canvas;
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * w, p.y * h) : ctx.lineTo(p.x * w, p.y * h));
  if (shape.closed) ctx.closePath();
  if (shape.fill && shape.closed) {
    ctx.globalAlpha = Math.max(0, Math.min(1, shape.fill.opacity));
    ctx.fillStyle = shape.fill.color;
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (shape.stroke) {
    ctx.globalAlpha = Math.max(0, Math.min(1, shape.stroke.opacity));
    ctx.strokeStyle = shape.stroke.color;
    ctx.lineWidth = Math.max(1, shape.stroke.width * Math.min(w, h));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  return canvas;
}
