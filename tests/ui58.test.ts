// YOUS-PRO Studio 5.8: UI state in Preferences, bounded caches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultPreferences, defaultUiState58, parsePreferencesJson,
  serializePreferences, validatePreferences, validateUiState58,
} from '../src/core/preferences.js';
import { setBounded58, uiStateList58 } from '../src/renderer/ui58-state.js';

test('5.8 preferences without uiState migrate to defaults', () => {
  const old = JSON.parse(serializePreferences(defaultPreferences())) as Record<string, unknown>;
  delete old.uiState;
  const parsed = parsePreferencesJson(JSON.stringify(old));
  assert.deepEqual(parsed.uiState, defaultUiState58());
});

test('5.8 uiState round-trips through serialize/parse', () => {
  const prefs = defaultPreferences();
  prefs.uiState = {
    ...defaultUiState58(), theme: 'light', locale: 'en', density: 'simple',
    favorites: ['tpl-1', 'shape-heart'], recentItems: ['tpl-1'],
    bannerDismissed: true, drawerWidth: 520,
  };
  const parsed = parsePreferencesJson(serializePreferences(prefs));
  assert.deepEqual(parsed.uiState, prefs.uiState);
});

test('5.8 uiState validation rejects hostile values', () => {
  const good = defaultUiState58();
  assert.throws(() => validateUiState58({ ...good, theme: 'neon' }));
  assert.throws(() => validateUiState58({ ...good, favorites: ['../etc/passwd'] }));
  assert.throws(() => validateUiState58({ ...good, favorites: Array(601).fill('a') }));
  assert.throws(() => validateUiState58({ ...good, drawerWidth: 50 }));
  assert.throws(() => validateUiState58({ ...good, extra: 1 }));
  assert.throws(() => validatePreferences({ ...defaultPreferences(), uiState: { theme: 'dark' } }));
});

test('5.8 bounded cache evicts oldest and refreshes recency', () => {
  const cache = new Map<string, number>();
  for (let i = 0; i < 10; i++) setBounded58(cache, `k${i}`, i, 4);
  assert.equal(cache.size, 4);
  assert.deepEqual([...cache.keys()], ['k6', 'k7', 'k8', 'k9']);
  setBounded58(cache, 'k6', 60, 4);
  setBounded58(cache, 'k10', 10, 4);
  assert.deepEqual([...cache.keys()], ['k8', 'k9', 'k6', 'k10']);
});

test('5.8 list bridge falls back to local storage without a store', () => {
  let saved: string[] = [];
  const adapter = uiStateList58('favorites', {
    load: () => ['a'], save: (ids) => { saved = ids; },
  });
  assert.deepEqual(adapter.load(), ['a']);
  adapter.save(['b']);
  assert.deepEqual(saved, ['b']);
});
