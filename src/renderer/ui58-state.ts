// 5.8: bridge between UI-state adapters (favorites, recent items) and
// Preferences. main.ts registers a Preferences-backed store once settings
// load; before that (and in plain-browser mode) adapters fall back to
// localStorage, which is also the migration source.

export interface UiStateListStore58 {
  load(key: 'favorites' | 'recentItems'): string[] | null;
  save(key: 'favorites' | 'recentItems', ids: string[]): void;
}

let store58: UiStateListStore58 | null = null;

export function registerUiStateStore58(store: UiStateListStore58): void {
  store58 = store;
}

export function uiStateList58(
  key: 'favorites' | 'recentItems',
  fallback: { load(): string[]; save(ids: string[]): void },
): { load(): string[]; save(ids: string[]): void } {
  return {
    load: () => store58?.load(key) ?? fallback.load(),
    save: (ids) => {
      fallback.save(ids);
      store58?.save(key, ids);
    },
  };
}

/** Bounded LRU insert (Map order = recency); oldest entries evict. */
export function setBounded58<K, V>(cache: Map<K, V>, key: K, value: V, cap: number): void {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > cap) {
    const oldest = cache.keys().next().value as K;
    cache.delete(oldest);
  }
}
