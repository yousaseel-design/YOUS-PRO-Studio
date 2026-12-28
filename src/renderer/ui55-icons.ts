// YOUS-PRO Studio 5.5 — Lane A: original SVG identity.
// One hand-drawn icon set (24x24 grid, 1.8 stroke, round caps) plus the
// YOUS-PRO logo mark. Every path below is authored for this app; no emoji,
// no icon font, no external asset. Pure string builders are DOM-free so
// node tests can verify the set; DOM helpers only wrap those strings.
// Safety: iconSvg/logoSvg interpolate ONLY the static paths in this file
// (and a numeric size), never user content, so innerHTML use is safe.

export const ICON_PATHS55 = {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  paste: '<rect x="6" y="5" width="12" height="16" rx="2"/><path d="M9 5V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folderOpen: '<path d="M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18"/>',
  save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/>',
  import: '<path d="M12 3v10m0 0 4-4m-4 4-4-4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  export: '<path d="M12 13V3m0 0 4 4m-4-4L8 7"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-1 2-2s-.6-1.6-.6-2.4c0-1 .8-1.6 2-1.6H18a3.5 3.5 0 0 0 3.5-3.5C21.5 7 17.2 3 12 3z"/><circle cx="7.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="11" cy="7" r="1.1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.1" fill="currentColor" stroke="none"/>',
  sliders: '<path d="M5 7h9M18 7h1M5 17h3M12 17h7"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/><path d="M5 12h14"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M8 4v16M16 4v16M3 9h5M3 15h5M16 9h5M16 15h5"/>',
  captions: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.5 10.2a2.6 2.6 0 1 0 0 3.6M17.5 10.2a2.6 2.6 0 1 0 0 3.6"/>',
  command: '<path d="M8 8V6.5A2.5 2.5 0 1 0 5.5 9H8v6H5.5A2.5 2.5 0 1 0 8 17.5V16h8v1.5a2.5 2.5 0 1 0 2.5-2.5H16V9h2.5A2.5 2.5 0 1 0 16 6.5V8z"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19"/>',
  home: '<path d="M4 11 12 4l8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  undo: '<path d="M8.5 6 4.5 10l4 4"/><path d="M4.5 10H14a5.5 5.5 0 0 1 0 11h-3"/>',
  redo: '<path d="m15.5 6 4 4-4 4"/><path d="M19.5 10H10a5.5 5.5 0 0 0 0 11h3"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.6"/><rect x="13" y="4" width="7" height="7" rx="1.6"/><rect x="4" y="13" width="7" height="7" rx="1.6"/><rect x="13" y="13" width="7" height="7" rx="1.6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.8" cy="6" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="4.8" cy="18" r="1.1" fill="currentColor" stroke="none"/>',
  camera: '<path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.4"/>',
  skipBack: '<path d="M6 5v14"/><path d="M19 6.5v11L9.5 12z" fill="currentColor" stroke="none"/>',
  skipForward: '<path d="M18 5v14"/><path d="M5 6.5v11L14.5 12z" fill="currentColor" stroke="none"/>',
  prevFrame: '<path d="M17 6.5v11L8 12z" fill="currentColor" stroke="none"/><path d="M6 5v14"/>',
  nextFrame: '<path d="M7 6.5v11L16 12z" fill="currentColor" stroke="none"/><path d="M18 5v14"/>',
  play: '<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5.5v13M16 5.5v13" stroke-width="3"/>',
  loop: '<path d="M17 3.5 20.5 7 17 10.5"/><path d="M20.5 7H8a4.5 4.5 0 0 0-4.5 4.5v.5"/><path d="m7 20.5-3.5-3.5L7 13.5"/><path d="M3.5 17H16a4.5 4.5 0 0 0 4.5-4.5V12"/>',
  magnet: '<path d="M6 4v7a6 6 0 0 0 12 0V4"/><path d="M6 4h4v5H6zM14 4h4v5h-4z"/>',
  scissors: '<circle cx="6" cy="7" r="2.6"/><circle cx="6" cy="17" r="2.6"/><path d="M8.2 8.8 20 19M8.2 15.2 20 5"/>',
  marker: '<path d="M12 3.5 18.5 12 12 20.5 5.5 12z"/>',
  chapter: '<path d="M6 21V4"/><path d="M6 4.5h11l-2.8 3.8L17 12H6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.3-4.3"/>',
  trash: '<path d="M4.5 6.5h15M9.5 6V4h5v2M6.5 6.5l1 13h9l1-13M10 10.5v5.5M14 10.5v5.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><circle cx="12" cy="15.2" r="1.3" fill="currentColor" stroke="none"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 7.8-1.2"/><circle cx="12" cy="15.2" r="1.3" fill="currentColor" stroke="none"/>',
  mute: '<path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z"/><path d="m16.5 9.5 5 5m0-5-5 5"/>',
  volume: '<path d="M4 9.5v5h3.5L13 19V5L7.5 9.5z"/><path d="M16.5 9a4.2 4.2 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.9 6.2A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a17.6 17.6 0 0 1-3.2 3.7M6 8.2A16.9 16.9 0 0 0 2.5 12S6 18 12 18c1.5 0 2.8-.3 4-.9"/>',
  chevronUp: '<path d="m5 15 7-7 7 7"/>',
  chevronDown: '<path d="m5 9 7 7 7-7"/>',
  chevronLeft: '<path d="m15 5-7 7 7 7"/>',
  chevronRight: '<path d="m9 5 7 7-7 7"/>',
  keyframe: '<path d="M12 4.5 19.5 12 12 19.5 4.5 12z"/>',
  keyframeOff: '<path d="M12 4.5 19.5 12 12 19.5 4.5 12z" stroke-dasharray="3 2.6"/>',
  globe: '<circle cx="12" cy="12" r="8.8"/><path d="M3.2 12h17.6M12 3.2c2.6 2.5 3.9 5.4 3.9 8.8s-1.3 6.3-3.9 8.8c-2.6-2.5-3.9-5.4-3.9-8.8s1.3-6.3 3.9-8.8z"/>',
  keyboard: '<rect x="2.5" y="6.5" width="19" height="11" rx="2.2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9.5 14h5"/>',
  sparkles: '<path d="M12 3.5 13.8 9 19.5 10.8 13.8 12.6 12 18.5 10.2 12.6 4.5 10.8 10.2 9z"/><path d="M19 15.5l.8 2.2 2.2.8-2.2.8L19 21.5l-.8-2.2-2.2-.8 2.2-.8z"/>',
  warning: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.2" r="1" fill="currentColor" stroke="none"/>',
  fullscreen: '<path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/>',
  fullscreenExit: '<path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4"/>',
  activity: '<path d="M3 12h4l2.5-6 4 12 2.5-6h5"/>',
  layout: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path d="M3.5 9.5h17M9.5 9.5v10"/>',
  history: '<path d="M4.5 5.5A8.5 8.5 0 1 1 3.5 13"/><path d="M3.5 8v5h5"/><path d="M12 8v4.5l3 2"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  music: '<path d="M9 18.5V6l10-2v12"/><circle cx="6.5" cy="18.5" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/>',
  type: '<path d="M5 6V4.5h14V6M12 4.5V20M9.5 20h5"/>',
  shapes: '<circle cx="8" cy="8.5" r="4.2"/><rect x="13" y="12.5" width="7.5" height="7.5" rx="1.4"/>',
  layers: '<path d="m12 4 9 4.5-9 4.5-9-4.5z"/><path d="m3.5 12.5 8.5 4.2 8.5-4.2M3.5 16.5 12 20.7l8.5-4.2"/>',
  wand: '<path d="m5 19 9.5-9.5"/><path d="M15 4.5l.7 1.8 1.8.7-1.8.7L15 9.5l-.7-1.8-1.8-.7 1.8-.7zM19.5 10l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5zM10 2.8l.5 1.3 1.3.5-1.3.5L10 6.4l-.5-1.3-1.3-.5 1.3-.5z"/>',
  gauge: '<path d="M4.5 19a9 9 0 1 1 15 0"/><path d="m12 14.5 4.2-4.7"/><circle cx="12" cy="14.5" r="1.4"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12.5" rx="2"/><path d="M9 20.5h6M12 17v3.5"/>',
  timeline: '<path d="M3.5 7.5h17M3.5 12h11M3.5 16.5h14"/><rect x="6" y="5.8" width="5" height="3.4" rx="1"/><rect x="13" y="14.8" width="5" height="3.4" rx="1"/>',
} as const;

export type IconName55 = keyof typeof ICON_PATHS55;
export const ICON_NAMES55 = Object.keys(ICON_PATHS55) as IconName55[];

export function isIconName55(value: unknown): value is IconName55 {
  return typeof value === 'string' && value in ICON_PATHS55;
}

/** Inline SVG string for one icon (static paths only — safe for innerHTML). */
export function iconSvg55(name: IconName55, size = 16): string {
  const px = Math.max(8, Math.min(96, Math.round(size)));
  return `<svg xmlns="http://www.w3.org/2000/svg" class="icon55" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON_PATHS55[name]}</svg>`;
}

/**
 * The YOUS-PRO mark: a deep-gradient rounded tile, a bold Y whose stem
 * becomes the play head, and film perforations down the inline-start edge.
 * `uid` keeps gradient ids unique when the logo appears twice on a page.
 */
export function logoSvg55(size = 34, uid = 'a'): string {
  const px = Math.max(16, Math.min(240, Math.round(size)));
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '') || 'a';
  return `<svg xmlns="http://www.w3.org/2000/svg" class="logo55" width="${px}" height="${px}" viewBox="0 0 48 48" role="img" aria-label="YOUS-PRO Studio" focusable="false">`
    + `<defs><linearGradient id="ypg-${safeUid}" x1="0" y1="0" x2="1" y2="1">`
    + '<stop offset="0" stop-color="#7c5cff"/><stop offset=".55" stop-color="#3d7bff"/>'
    + '<stop offset="1" stop-color="#00c2a8"/></linearGradient></defs>'
    + `<rect x="1.5" y="1.5" width="45" height="45" rx="12" fill="url(#ypg-${safeUid})"/>`
    + '<rect x="1.5" y="1.5" width="45" height="45" rx="12" fill="none" stroke="rgba(255,255,255,.35)"/>'
    + '<g fill="rgba(255,255,255,.85)"><rect x="5.6" y="9" width="3" height="4.4" rx="1.2"/>'
    + '<rect x="5.6" y="16.4" width="3" height="4.4" rx="1.2"/>'
    + '<rect x="5.6" y="23.8" width="3" height="4.4" rx="1.2"/>'
    + '<rect x="5.6" y="31.2" width="3" height="4.4" rx="1.2"/></g>'
    + '<path d="M16 11.5 26.5 22 37 11.5h-6.4l-4.1 4.6-4.1-4.6z" fill="#fff"/>'
    + '<path d="M22.6 19.4v17.1l14.6-8.55z" fill="#fff"/>'
    + '</svg>';
}

/** Parse a static SVG string into a live node (no innerHTML sink). */
export function svgElement55(svg: string): Element {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  return document.importNode(doc.documentElement, true);
}

/** DOM wrapper span holding one icon. */
export function iconElement55(name: IconName55, size = 16): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'icon55-wrap';
  span.setAttribute('aria-hidden', 'true');
  span.append(svgElement55(iconSvg55(name, size)));
  return span;
}

/**
 * Replace a button's content with [icon][label]. The label is set via
 * textContent, so dynamic labels (undo names, locales) stay safe.
 */
export function setIconLabel55(
  button: HTMLButtonElement, name: IconName55, label?: string, size = 16,
): void {
  button.replaceChildren(iconElement55(name, size));
  if (label) {
    const text = document.createElement('span');
    text.className = 'btn-label55';
    text.textContent = label;
    button.append(text);
  }
  button.classList.add('btn55');
  button.dataset.icon = name;
}

/**
 * Decorate every `[data-icon]` element under root: keep its current text
 * as the label (unless data-icon-only), prepend the matching SVG icon.
 * Idempotent — already-decorated elements are skipped.
 */
export function decorateIcons55(root: ParentNode = document): number {
  let count = 0;
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((node) => {
    if (node.querySelector(':scope > .icon55-wrap')) return;
    const name = node.dataset.icon;
    if (!isIconName55(name)) return;
    const label = node.dataset.iconOnly !== undefined
      ? '' : (node.textContent ?? '').trim();
    node.replaceChildren(iconElement55(name));
    if (label) {
      const text = document.createElement('span');
      text.className = 'btn-label55';
      text.textContent = label;
      node.append(text);
    }
    node.classList.add('btn55');
    count++;
  });
  return count;
}
