// YOUS-PRO Studio 5.9: instant properties + click-to-seek decisions.
//
// Pure decision logic for the two behaviours Asil asked for:
//   A) Clicking any element (media / audio / text / motion / shape /
//      template clip) in the timeline or the preview shows its inspector
//      properties immediately, even if the panel was collapsed, Simple
//      mode is on, or a docked drawer (color/audio/motion/captions/
//      export/settings) is covering it.
//   B) Clicking anywhere in the timeline moves the playhead there, with
//      scrub-dragging where that does not fight clip editing.
//
// Conflict resolutions (pinned by tests/ui59-inspector.test.ts):
//   - Ruler: press seeks + drag scrubs (existing behaviour, kept).
//   - Empty track area / below the tracks: press seeks immediately and
//     drag scrubs; the existing marquee selection runs alongside the
//     scrub, so a plain click still clears the selection on release
//     (and does NOT open the inspector), while a marquee that actually
//     selects clips reveals their properties on release.
//   - Clip body (select/slip/slide tools): press selects, reveals the
//     inspector and moves the playhead to the press point; dragging
//     after that is the existing clip drag (move/slip/slide), never a
//     scrub — the playhead stays at the press point. No new movement
//     threshold is needed: the drag transaction starts at delta 0 and
//     a press without movement commits as a no-op (no undo entry).
//   - Trim edges and the trim/ripple/roll tools: press selects and
//     reveals the inspector but does NOT move the playhead — the press
//     is a trim grab, and jumping the playhead would lose the frame
//     the user is trimming against.
//   - Blade tool: press splits and does not reveal; the core split
//     command itself parks the playhead on the cut point (existing
//     behaviour), which is the press point anyway.
//   - Shift+click on a clip toggles it: adding reveals the inspector
//     and seeks; removing (Shift-toggle off) neither reveals nor seeks.
//   - Hovering never reveals or seeks; deselecting never reveals.

export type TimelineTool59 =
  | 'select' | 'trim' | 'ripple' | 'roll' | 'slip' | 'slide' | 'blade';

export type TimelineHit59 =
  | 'ruler' | 'clip' | 'clip-edge' | 'empty' | 'below-tracks';

export interface TimelinePress59 {
  /** Move the playhead to the press point right away. */
  seek: boolean;
  /** Dragging after the press scrubs the playhead. */
  scrub: boolean;
  /** Show/update the inspector for the pressed element. */
  revealInspector: boolean;
  /** Blade split at the press point. */
  split: boolean;
  /** Marquee selection drag (existing empty-area behaviour). */
  marquee: boolean;
  /** Clip drag transaction (move/trim/slip/slide, per tool + edge). */
  dragClip: boolean;
  selection: 'replace-or-keep' | 'toggle' | 'none';
}

const NONE59: TimelinePress59 = {
  seek: false, scrub: false, revealInspector: false, split: false,
  marquee: false, dragClip: false, selection: 'none',
};

export function timelinePress59(
  tool: TimelineTool59,
  hit: TimelineHit59,
  shiftKey: boolean,
  alreadySelected: boolean,
): TimelinePress59 {
  if (hit === 'ruler') {
    // The ruler always scrubs, whatever the tool (existing behaviour).
    return { ...NONE59, seek: true, scrub: true };
  }
  if (hit === 'empty' || hit === 'below-tracks') {
    // Seek + scrub, with the marquee running alongside; selection is
    // settled on release (click clears, marquee selects + reveals).
    return { ...NONE59, seek: true, scrub: true, marquee: true };
  }
  // A clip (body or trim edge).
  if (tool === 'blade') return { ...NONE59, split: true };
  if (shiftKey) {
    return alreadySelected
      ? { ...NONE59, selection: 'toggle' }
      : {
          ...NONE59, seek: true, revealInspector: true,
          selection: 'toggle',
        };
  }
  const trimGrab = hit === 'clip-edge'
    || tool === 'trim' || tool === 'ripple' || tool === 'roll';
  return {
    ...NONE59,
    seek: !trimGrab,
    revealInspector: true,
    dragClip: true,
    selection: 'replace-or-keep',
  };
}

// ---------------------------------------------------------- preview hit
/** Structural slice of a scene layer, enough for preview hit-testing. */
export interface PreviewLayer59 {
  clipId: string;
  kind: string;
  opacity: number;
  transform: {
    x: number; y: number; scale: number; rotation: number;
    anchorX?: number; anchorY?: number; scaleX?: number; scaleY?: number;
  };
  scaleXMul?: number;
  box?: { width: number; height: number };
  captionPosition?: 'bottom' | 'center' | 'top';
}

/**
 * Topmost selectable clip under a preview point (sequence pixels), or
 * null. Layers arrive in paint order (bottom first). Skipped: invisible
 * layers, adjustment layers (they cover the whole frame and would block
 * every element below; they stay selectable in the timeline), synthetic
 * transition/cinematic layers (`clipId` with a `:suffix`), and clips the
 * caller says are not in the active sequence (nested-sequence leaves).
 * Captions have no scene box, so they get a band at their styled
 * position. Rotation is honoured by inverse-rotating the point.
 */
export function previewHitClip59(
  layers: readonly PreviewLayer59[],
  point: { x: number; y: number },
  seqWidth: number,
  seqHeight: number,
  selectable: (clipId: string) => boolean,
): string | null {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]!;
    if (layer.opacity <= 0.01) continue;
    if (layer.kind === 'adjustment') continue;
    if (layer.clipId.includes(':')) continue;
    if (!selectable(layer.clipId)) continue;
    let box = layer.box ?? { width: seqWidth, height: seqHeight };
    let cy = seqHeight / 2 + layer.transform.y;
    if (layer.kind === 'caption' && !layer.box) {
      box = { width: seqWidth * 0.9, height: seqHeight * 0.18 };
      const pos = layer.captionPosition ?? 'bottom';
      cy = pos === 'top' ? seqHeight * 0.12
        : pos === 'center' ? seqHeight / 2
          : seqHeight * 0.88;
    }
    const cx = seqWidth / 2 + layer.transform.x;
    const scale = layer.transform.scale || 1;
    const halfW = (box.width * scale * (layer.transform.scaleX ?? 1)
      * (layer.scaleXMul ?? 1)) / 2;
    const halfH = (box.height * scale * (layer.transform.scaleY ?? 1)) / 2;
    let dx = point.x - cx;
    let dy = point.y - cy;
    const rot = (layer.transform.rotation || 0) * Math.PI / 180;
    if (rot !== 0) {
      const cos = Math.cos(-rot);
      const sin = Math.sin(-rot);
      const rx = dx * cos - dy * sin;
      const ry = dx * sin + dy * cos;
      dx = rx; dy = ry;
    }
    if (Math.abs(dx) <= halfW && Math.abs(dy) <= halfH) return layer.clipId;
  }
  return null;
}
