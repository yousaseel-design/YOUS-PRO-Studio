/**
 * 5.1 generated rasters: motion graphics, procedural VFX/backgrounds and
 * social symbols. Painted from the pure geometry in core/content51 so
 * preview, snapshot and export agree. Rasters are cached by the caller
 * through generated.ts cachedRaster where practical; animated kinds key
 * on quantized progress so scrubbing reuses frames.
 */
import {
  backgroundGeometry, generateVfxElements, motionGeometry, socialSymbolGeometry,
  type MotionStyle, type SocialSymbolId, type VfxStyle,
} from '../core/content51.js';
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

export function motionRaster(
  layer: Extract<SceneLayer, { kind: 'motion' }>, scale: number,
): HTMLCanvasElement {
  const st: MotionStyle = layer.motion;
  const progress = layer.progress ?? 1;
  const w = st.width * scale, h = st.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const X = (f: number) => f * w, Y = (f: number) => f * h;
  if (st.backgroundOpacity > 0) {
    ctx.fillStyle = hexRgba(st.backgroundColor, st.backgroundOpacity);
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, Math.min(st.cornerRadius * scale, w / 2, h / 2));
    ctx.fill();
  }
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const titlePx = Math.max(14, st.fontSize * 0.62) * scale;
  ctx.fillStyle = st.textColor;
  ctx.font = `700 ${titlePx}px Cairo, Tahoma, sans-serif`;
  if (st.title) ctx.fillText(st.title, w / 2, Y(0.09));
  if (st.subtitle) {
    ctx.globalAlpha = 0.75;
    ctx.font = `400 ${titlePx * 0.62}px Cairo, Tahoma, sans-serif`;
    ctx.fillText(st.subtitle, w / 2, Y(0.17));
    ctx.globalAlpha = 1;
  }
  const geo = motionGeometry(st, progress, { reducedMotion: reducedMotion() });
  const labelPx = Math.max(11, st.fontSize * 0.42) * scale;
  ctx.font = `400 ${labelPx}px Cairo, Tahoma, sans-serif`;
  switch (geo.kind) {
    case 'bar': {
      for (const bar of geo.bars) {
        ctx.fillStyle = bar.color;
        const r = Math.min(10 * scale, X(bar.rect.w) / 2);
        ctx.beginPath();
        ctx.roundRect(X(bar.rect.x), Y(bar.rect.y), X(bar.rect.w), Math.max(2, Y(bar.rect.h)), r);
        ctx.fill();
        ctx.fillStyle = st.textColor;
        ctx.fillText(bar.displayValue, X(bar.rect.x + bar.rect.w / 2), Y(bar.rect.y) - labelPx * 0.8);
        ctx.globalAlpha = 0.8;
        ctx.fillText(bar.label, X(bar.rect.x + bar.rect.w / 2), Y(0.9));
        ctx.globalAlpha = 1;
      }
      break;
    }
    case 'line': {
      if (geo.areaPolygon.length > 2) {
        ctx.beginPath();
        geo.areaPolygon.forEach((p, i) => i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y)));
        ctx.closePath();
        ctx.fillStyle = hexRgba(geo.color, 0.22);
        ctx.fill();
      }
      ctx.beginPath();
      geo.points.forEach((p, i) => i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y)));
      ctx.strokeStyle = geo.color;
      ctx.lineWidth = Math.max(2, 4 * scale);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.stroke();
      for (const p of geo.points) {
        if (!p.label) continue;
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 5 * scale, 0, Math.PI * 2);
        ctx.fillStyle = geo.color; ctx.fill();
        ctx.fillStyle = st.textColor;
        ctx.fillText(p.displayValue, X(p.x), Y(p.y) - labelPx);
        ctx.globalAlpha = 0.8; ctx.fillText(p.label, X(p.x), Y(0.9)); ctx.globalAlpha = 1;
      }
      break;
    }
    case 'pie': {
      const cx = X(0.36), cy = Y(0.58), r = Math.min(w, h) * 0.3;
      for (const slice of geo.slices) {
        if (slice.endAngle <= slice.startAngle) continue;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r, slice.startAngle, slice.endAngle);
        ctx.closePath();
        ctx.fillStyle = slice.color;
        ctx.fill();
      }
      ctx.beginPath(); ctx.arc(cx, cy, r * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = hexRgba(st.backgroundColor, Math.max(st.backgroundOpacity, 0.92));
      ctx.fill();
      ctx.textAlign = 'right';
      geo.slices.forEach((slice, i) => {
        const ly = Y(0.38 + i * 0.13);
        ctx.fillStyle = slice.color;
        ctx.beginPath(); ctx.roundRect(X(0.92), ly - 7 * scale, 14 * scale, 14 * scale, 4 * scale); ctx.fill();
        ctx.fillStyle = st.textColor;
        ctx.fillText(`${slice.label} ${slice.displayValue}`, X(0.9), ly);
      });
      break;
    }
    case 'counter':
    case 'stat': {
      ctx.fillStyle = st.colors[0] ?? '#2563eb';
      ctx.font = `700 ${Math.max(40, st.fontSize * 1.7) * scale}px Cairo, Tahoma, sans-serif`;
      ctx.fillText(geo.displayValue, w / 2, Y(0.55));
      ctx.fillStyle = st.textColor;
      ctx.globalAlpha = 0.85;
      ctx.font = `400 ${labelPx * 1.15}px Cairo, Tahoma, sans-serif`;
      ctx.fillText(geo.label, w / 2, Y(0.78));
      ctx.globalAlpha = 1;
      break;
    }
    case 'progress': {
      ctx.fillStyle = hexRgba(st.textColor, 0.18);
      ctx.beginPath();
      ctx.roundRect(X(geo.trackRect.x), Y(geo.trackRect.y), X(geo.trackRect.w), Y(geo.trackRect.h), Y(geo.trackRect.h) / 2);
      ctx.fill();
      ctx.fillStyle = geo.color;
      ctx.beginPath();
      ctx.roundRect(X(geo.fillRect.x), Y(geo.fillRect.y), Math.max(2, X(geo.fillRect.w)), Y(geo.fillRect.h), Y(geo.fillRect.h) / 2);
      ctx.fill();
      ctx.fillStyle = st.textColor;
      ctx.font = `700 ${Math.max(28, st.fontSize) * scale}px Cairo, Tahoma, sans-serif`;
      ctx.fillText(geo.displayValue, w / 2, Y(0.38));
      ctx.globalAlpha = 0.85;
      ctx.font = `400 ${labelPx * 1.1}px Cairo, Tahoma, sans-serif`;
      ctx.fillText(geo.label, w / 2, Y(0.76));
      ctx.globalAlpha = 1;
      break;
    }
    case 'route': {
      ctx.strokeStyle = hexRgba(st.textColor, 0.25);
      ctx.lineWidth = Math.max(2, 3 * scale);
      ctx.setLineDash([8 * scale, 8 * scale]);
      ctx.beginPath();
      geo.points.forEach((p, i) => i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y)));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = geo.color;
      ctx.lineWidth = Math.max(3, 5 * scale);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.beginPath();
      geo.drawnPoints.forEach((p, i) => i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y)));
      ctx.stroke();
      for (const p of geo.points) {
        ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 7 * scale, 0, Math.PI * 2);
        ctx.fillStyle = geo.color; ctx.fill();
        ctx.fillStyle = st.textColor;
        ctx.fillText(p.label, X(p.x), Y(p.y) - labelPx * 1.1);
      }
      ctx.beginPath(); ctx.arc(X(geo.marker.x), Y(geo.marker.y), 11 * scale, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff'; ctx.fill();
      ctx.strokeStyle = geo.color; ctx.lineWidth = 4 * scale; ctx.stroke();
      break;
    }
  }
  return canvas;
}

export function vfxRaster(
  layer: Extract<SceneLayer, { kind: 'vfx' }>, scale: number,
): HTMLCanvasElement {
  const box = layer.box ?? { width: 1920, height: 1080 };
  const w = box.width * scale, h = box.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const st: VfxStyle = layer.vfx;
  const elements = generateVfxElements(st, layer.progress ?? 0, { reducedMotion: reducedMotion() });
  for (const el of elements) {
    const x = el.x * w, y = el.y * h;
    const size = Math.max(1, el.size * h);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, el.opacity));
    ctx.translate(x, y);
    ctx.rotate(((el.rotationDeg ?? 0) * Math.PI) / 180);
    if (el.shape === 'blob') {
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, size);
      grad.addColorStop(0, hexRgba(el.color, 0.85));
      grad.addColorStop(1, hexRgba(el.color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(0, 0, size, 0, Math.PI * 2); ctx.fill();
    } else if (el.shape === 'streak') {
      ctx.strokeStyle = el.color;
      ctx.lineWidth = Math.max(1, size * 0.35);
      ctx.lineCap = 'round';
      const len = Math.max(size * 2, (el.length ?? 0.2) * w);
      ctx.beginPath(); ctx.moveTo(-len / 2, 0); ctx.lineTo(len / 2, 0); ctx.stroke();
    } else if (el.shape === 'rect') {
      ctx.fillStyle = el.color;
      ctx.fillRect(-size / 2, -size / 4, size, size / 2);
    } else {
      ctx.fillStyle = el.color;
      ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  return canvas;
}

export function proceduralBackgroundRaster(
  layer: Extract<SceneLayer, { kind: 'background' }>, scale: number,
): HTMLCanvasElement | null {
  const proc = layer.background.procedural;
  if (!proc) return null;
  const box = layer.box ?? { width: 1920, height: 1080 };
  const w = box.width * scale, h = box.height * scale;
  const [canvas, ctx] = makeCanvas(w, h);
  const ops = backgroundGeometry(proc, layer.progress ?? 0, { reducedMotion: reducedMotion() });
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
        ctx.beginPath(); ctx.arc(op.x * w, op.y * h, op.r * h, 0, Math.PI * 2);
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

/** Small live preview canvas for library cards (motion/vfx/background/social). */
export function socialSymbolCanvas(id: SocialSymbolId, color: string, size = 96): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  for (const op of socialSymbolGeometry(id)) {
    ctx.beginPath();
    if (op.op === 'polygon') {
      op.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * size, p.y * size) : ctx.lineTo(p.x * size, p.y * size));
      ctx.closePath(); ctx.fill();
    } else if (op.op === 'circle') {
      ctx.arc(op.x * size, op.y * size, op.r * size, 0, Math.PI * 2); ctx.fill();
    } else if (op.op === 'rect') {
      ctx.roundRect(op.x * size, op.y * size, op.w * size, op.h * size, op.radius * size); ctx.fill();
    } else {
      op.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x * size, p.y * size) : ctx.lineTo(p.x * size, p.y * size));
      if (op.closed) ctx.closePath();
      ctx.lineWidth = Math.max(2, op.width * size);
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
  return canvas;
}
