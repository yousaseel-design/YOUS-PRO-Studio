// YOUS-PRO Studio 5.7 — menus keep every control; sampler units are unique.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEXT57, TIMELINE_MENU57 } from '../src/renderer/ui57.js';

const root = join(__dirname, '..', '..');
const read = (p: string): string => readFileSync(join(root, p), 'utf8');

test('ui57: every static control moved to the Tools menu exists once in the HTML', () => {
  const html = read('src/renderer/index.html');
  const ids = TIMELINE_MENU57.flatMap((g) => g.ids);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids.filter((i) => !i.startsWith('ui54-'))) {
    assert.equal(html.split(`id="${id}"`).length - 1, 1, id);
  }
});

test('ui57: every label has Arabic and English', () => {
  for (const [key, entry] of Object.entries(TEXT57)) assert.ok(entry.ar && entry.en, key);
});

test('ui57: each shader sampler has its own unit, assigned at init', () => {
  const src = read('src/renderer/compositor.ts');
  const declared = [...src.matchAll(/uniform sampler\w+ (u\w+);/g)].map((m) => m[1]).sort();
  const block = src.match(/SAMPLER_UNITS = \[([\s\S]*?)\] as const/)![1]!;
  const units = [...block.matchAll(/\['(u\w+)', (\d+)\]/g)];
  assert.deepEqual(units.map((m) => m[1]).sort(), declared);
  assert.equal(new Set(units.map((m) => m[2])).size, units.length);
});
