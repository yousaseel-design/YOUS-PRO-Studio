// YOUS-PRO Studio 5.9: drag anything from the library to the timeline.
//
// Asil: «اريد اي عنصر في المكتبه سواء وسائط او كتابه او انتقالات او
// خطوط او تأثيرات اقدر اسحبها مباشره للتايم لاين». Media and shape
// cards already dragged; the Visual Browser cards were draggable but
// the timeline never accepted their payload. This module is the one
// payload every library surface now emits; main.ts owns the timeline
// drop indicator + placement, Features52 applies browser items.
//
// Drop semantics (main.ts):
//   - create items (media/text/template/shape/motion/vfx/background/
//     particles/emoji/social) land at the drop frame on the drop track
//     (preferred track; placement scans forward for a free slot).
//   - apply items (transition/animation/clip effect/cinematic grade)
//     apply to the clip under the drop point — or to the whole
//     multi-selection when that clip is part of it (bulk, one undo).
//   - font on a text clip applies the font to it (bulk if selected);
//     font on empty timeline creates a text clip in that font.
//   - layout builds the split layout starting at the drop frame.
//   - locked tracks refuse with a clear message; one undo step each.

export const DROP_MIME59 = 'application/x-youspro-drop59';

export type DropSource59 =
  | 'browser' | 'text-preset' | 'template' | 'background-preset'
  | 'font' | 'layout' | 'shape' | 'asset';

export interface DropPayload59 {
  v: 1;
  source: DropSource59;
  /** Browser item id, preset id, template id, font family, layout id… */
  ref: string;
}

export function encodeDrop59(payload: DropPayload59): string {
  return JSON.stringify(payload);
}

const SOURCES59: readonly string[] = [
  'browser', 'text-preset', 'template', 'background-preset',
  'font', 'layout', 'shape', 'asset',
];

export function parseDrop59(raw: string | null | undefined): DropPayload59 | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const p = parsed as Partial<DropPayload59>;
    if (p.v !== 1 || typeof p.ref !== 'string' || !p.ref
      || typeof p.source !== 'string' || !SOURCES59.includes(p.source)) {
      return null;
    }
    return { v: 1, source: p.source as DropSource59, ref: p.ref };
  } catch {
    return null;
  }
}

export type DropAction59 = 'create' | 'apply-clip' | 'font' | 'layout';

/** What dropping this payload does. Browser apply-items are the
 *  transition/animation/effect/cinematic families (id prefixes). */
export function classifyDrop59(payload: DropPayload59): DropAction59 {
  if (payload.source === 'font') return 'font';
  if (payload.source === 'layout') return 'layout';
  if (payload.source === 'browser') {
    const prefix = payload.ref.split(':')[0] ?? '';
    if (['tr51', 'tr52', 'anim51', 'fx51', 'cine52'].includes(prefix)) {
      return 'apply-clip';
    }
  }
  return 'create';
}

/** Make a library card draggable to the timeline with this payload. */
export function makeDraggable59(
  node: HTMLElement, payload: DropPayload59,
): void {
  node.draggable = true;
  node.dataset.drop59 = encodeDrop59(payload);
  if (node.title && !node.title.includes('اسحب')) {
    node.title = `${node.title} — أو اسحبه إلى التايملاين`;
  }
  node.addEventListener('dragstart', (ev) => {
    ev.dataTransfer?.setData(DROP_MIME59, encodeDrop59(payload));
    ev.dataTransfer?.setData('text/plain', payload.ref);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'copy';
  });
}
