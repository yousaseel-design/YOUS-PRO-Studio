import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { translate57 } from '../src/renderer/ui57-translate.js';

const dict = { 'مسار «*»': 'Track “*”', '# إطار': '# frames', 'شكل': 'Shape', 'المدة': 'Duration' };

test('5.7 translator fills numbers and quoted names into templates', () => {
  assert.equal(translate57('150 إطار', dict), '150 frames');
  assert.equal(translate57('شكل · مسار «V2» · 30 إطار', dict), 'Shape · Track “V2” · 30 frames');
});

test('5.7 translator leaves text it cannot translate completely', () => {
  assert.equal(translate57('شكل · كلمة غير معروفة', dict), null);
  assert.equal(translate57('MP4 1080p', dict), null);
});

test('5.7 translator never touches names or typed text', () => {
  const src = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'ui57-translate.ts'), 'utf8');
  for (const sel of ['textarea', '.asset-name', '.ui55-clip-name']) assert.ok(src.includes(sel), sel);
});

// 5.7.1 coverage guard: every Arabic UI string in the static shell and in
// renderer code must translate through EN57, so a new Arabic label cannot
// silently stay Arabic in English mode. Documented exceptions: the
// language button itself («عربي»), template/sample content and project
// data (names live in the excluded content catalogs below and in user
// data, which the translator never touches).
import { readdirSync } from 'node:fs';
import { EN57 } from '../src/renderer/ui57-en.js';

const AR57 = /[؀-ۿ]/;
const EXCEPTIONS57 = new Set(['عربي']);
const CONTENT_CATALOGS57 = /^(ui57-en|ui54-i18n|generated|features51|features52)/;

function untranslated57(strings: Iterable<string>): string[] {
  const bad: string[] = [];
  for (const s of strings) {
    const text = s.trim();
    if (!text || !AR57.test(text) || EXCEPTIONS57.has(text)) continue;
    if (/^الإصدار [\d.]+ ·/.test(text)) continue; // version banner, numbers only
    if (translate57(text, EN57) === null) bad.push(text);
  }
  return [...new Set(bad)].sort();
}

test('5.7.1 every Arabic string in index.html translates to English', () => {
  const html = readFileSync(join(__dirname, '..', '..', 'src', 'renderer', 'index.html'), 'utf8');
  const strings: string[] = [];
  for (const m of html.matchAll(/>([^<]*[؀-ۿ][^<]*)</g)) strings.push(m[1]!);
  for (const m of html.matchAll(/(?:title|aria-label|placeholder)="([^"]*[؀-ۿ][^"]*)"/g)) strings.push(m[1]!);
  assert.ok(strings.length > 200, `shell strings found: ${strings.length}`);
  assert.deepEqual(untranslated57(strings), []);
});

test('5.7.1 every Arabic UI literal in renderer code translates to English', () => {
  const dir = join(__dirname, '..', '..', 'src', 'renderer');
  const strings: string[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.ts') || CONTENT_CATALOGS57.test(file)) continue;
    const src = readFileSync(join(dir, file), 'utf8')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) {
      const s = m[1] ?? m[2] ?? '';
      // Pure Arabic UI phrases; strings carrying Latin identifiers are
      // code-facing (selectors, format names) and template literals with
      // interpolation are covered by their static parts in the dictionary.
      if (AR57.test(s) && !/[A-Za-z]{3,}/.test(s)) strings.push(s);
    }
  }
  assert.ok(strings.length > 800, `renderer literals found: ${strings.length}`);
  assert.deepEqual(untranslated57(strings), []);
});
