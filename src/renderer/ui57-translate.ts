// English mode for the parts of the UI whose strings are written in Arabic in
// the source: a display-layer translator. It changes only what is shown
// (text nodes and label attributes), never project data or user content, and
// restores the original Arabic when the language is switched back.

export type Dictionary57 = Readonly<Record<string, string>>;

const AR = /[\u0600-\u06ff]/;
const SEPARATORS = /(\s*[\u00b7|\n]\s*|\s+\u2014\s+|:\s+|\s*[()]\s*|\s+\+\s+|\s+\/\s+)/;
const NUMBER = /\d+(?:\.\d+)?/g;
const QUOTED = /\u00ab([^\u00bb]*)\u00bb/g;

function lookup(part: string, dict: Dictionary57): string | null {
  const text = part.trim();
  if (!text) return part;
  const lead = part.slice(0, part.indexOf(text));
  const tail = part.slice(lead.length + text.length);
  const exact = dict[text];
  if (exact !== undefined) return lead + exact + tail;
  // Quoted names stay as they are unless they are known interface words.
  const quoted: string[] = [];
  let key = text.replace(QUOTED, (_m, inner: string) => {
    quoted.push(dict[inner.trim()] ?? inner);
    return '\u00ab*\u00bb';
  });
  const numbers: string[] = [];
  key = key.replace(NUMBER, (n) => { numbers.push(n); return '#'; });
  const found = dict[key];
  if (found === undefined) return AR.test(key) ? null : part;
  let ni = 0;
  let qi = 0;
  const out = found
    .replace(/#/g, (m) => numbers[ni++] ?? m)
    .replace(/\u00ab\*\u00bb|\u201c\*\u201d/g, () => `\u201c${quoted[qi++] ?? ''}\u201d`);
  return lead + out + tail;
}

/** English for a UI string, or null when any Arabic part is unknown. */
export function translate57(source: string, dict: Dictionary57): string | null {
  if (!AR.test(source)) return null;
  const whole = lookup(source, dict);
  if (whole !== null) return whole;
  const parts = source.split(SEPARATORS);
  for (let i = 0; i < parts.length; i += 2) {
    const next = lookup(parts[i]!, dict);
    if (next === null) return null;
    parts[i] = next;
  }
  return parts.join('').replace(/\u060c/g, ',');
}

const ATTRS = ['title', 'aria-label', 'placeholder', 'label'];
/** User content (names, typed text) is never translated. */
const SKIP = 'script,style,textarea,.asset-name,.ui55-clip-name,#ui54-lang-btn,[data-user57]';

interface Pair { ar: string; en: string }

export function createTranslator57(dict: Dictionary57): (english: boolean) => void {
  const texts = new WeakMap<Text, Pair>();
  const attrs = new WeakMap<Element, Map<string, Pair>>();
  let observer: MutationObserver | null = null;
  let active = false;

  const text = (node: Text): void => {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    if (!active) {
      const kept = texts.get(node);
      if (kept && node.data === kept.en) node.data = kept.ar;
      return;
    }
    // data-en overrides the dictionary where one Arabic word has two meanings.
    const forced = parent.closest<HTMLElement>('[data-en]')?.dataset.en;
    const en = forced && AR.test(node.data) ? forced : translate57(node.data, dict);
    if (en === null || en === node.data) return;
    // An option without a value uses its text as the value: pin it first.
    if (parent instanceof HTMLOptionElement && !parent.hasAttribute('value')) {
      parent.value = parent.value;
    }
    texts.set(node, { ar: node.data, en });
    node.data = en;
  };

  const attributes = (el: Element): void => {
    if (el.closest('script,style')) return;
    for (const name of ATTRS) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      if (!active) {
        const kept = attrs.get(el)?.get(name);
        if (kept && value === kept.en) el.setAttribute(name, kept.ar);
        continue;
      }
      const en = translate57(value, dict);
      if (en === null || en === value) continue;
      let map = attrs.get(el);
      if (!map) { map = new Map(); attrs.set(el, map); }
      map.set(name, { ar: value, en });
      el.setAttribute(name, en);
    }
  };

  const tree = (root: Node): void => {
    if (root instanceof Text) { text(root); return; }
    if (!(root instanceof Element)) return;
    attributes(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n instanceof Text) text(n);
      else attributes(n as Element);
    }
  };

  return (english: boolean): void => {
    active = english;
    observer?.disconnect();
    observer = null;
    tree(document.body);
    if (!english) return;
    observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'childList') r.addedNodes.forEach(tree);
        else if (r.type === 'characterData') text(r.target as Text);
        else attributes(r.target as Element);
      }
    });
    observer.observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ATTRS,
    });
  };
}
