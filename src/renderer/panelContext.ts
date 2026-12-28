import type {
  Clip, EditorState, MediaAsset, Sequence, Track,
} from '../core/model.js';
import type { YousDesktopApi } from '../shared/ipc.js';

export interface PanelHost {
  getSequence(): Sequence;
  getClip(): { track: Track; clip: Clip } | undefined;
  playhead(): number;
  setPlayhead(frame: number): void;
  run(label: string, fn: (s: EditorState) => EditorState, coalesceKey?: string): boolean;
  status(message: string, isError?: boolean): void;
  assetOfClip(clip: Clip): MediaAsset | undefined;
  fps(): number;
  yous: YousDesktopApi | undefined;
  /** Drag-select a normalized box on the program preview. */
  startBoxPick(onBox: (box: { x: number; y: number; w: number; h: number }) => void): void;
  refresh(): void;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, className?: string, text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function panelButton(
  text: string, title: string, onClick: () => void,
): HTMLButtonElement {
  const b = el('button', undefined, text);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

export function numInput(
  label: string, value: number, step: string,
  onValue: (v: number) => void, title?: string,
): HTMLElement {
  const wrap = el('div', 'field');
  const input = el('input');
  input.type = 'number';
  input.step = step;
  input.value = String(Math.round(value * 1000) / 1000);
  if (title) input.title = title;
  input.addEventListener('change', () => {
    const v = Number(input.value);
    if (Number.isFinite(v)) onValue(v);
  });
  input.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), input);
  return wrap;
}

export function selectInput(
  label: string, value: string, options: [string, string][],
  onValue: (v: string) => void,
): HTMLElement {
  const wrap = el('div', 'field');
  const select = el('select');
  for (const [v, text] of options) {
    const opt = el('option', undefined, text);
    opt.value = v;
    select.append(opt);
  }
  select.value = value;
  select.addEventListener('change', () => onValue(select.value));
  select.setAttribute('aria-label', label);
  wrap.append(el('label', undefined, label), select);
  return wrap;
}

export function checkInput(
  label: string, value: boolean, onValue: (v: boolean) => void,
): HTMLElement {
  const wrap = el('div', 'field');
  const lab = el('label', 'check-label');
  const check = el('input');
  check.type = 'checkbox';
  check.checked = value;
  check.addEventListener('change', () => onValue(check.checked));
  lab.append(check, document.createTextNode(label));
  wrap.append(lab);
  return wrap;
}
