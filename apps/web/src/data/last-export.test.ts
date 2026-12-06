import { describe, expect, it } from 'vitest';
import { lastExport, lastExportText, LAST_EXPORT_KEY, recordExport, type KeyValueStore } from './last-export';

function memory(): KeyValueStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return { items, getItem: (k) => items.get(k) ?? null, setItem: (k, v) => void items.set(k, v) };
}

const T = Date.UTC(2026, 11, 6, 12, 0, 0);

describe('last export (DIRECTIVES 1.16 §10)', () => {
  it('records the time of an export and reads it back', () => {
    const store = memory();
    expect(lastExport(store)).toBeUndefined();
    recordExport(T, store);
    expect(store.items.get(LAST_EXPORT_KEY)).toBe(String(T));
    expect(lastExport(store)).toBe(T);
    recordExport(T + 1000, store);
    expect(lastExport(store)).toBe(T + 1000);
  });

  it('reads nothing from a value that is not a time, or a store that fails, and never throws', () => {
    const store = memory();
    store.items.set(LAST_EXPORT_KEY, 'soon');
    expect(lastExport(store)).toBeUndefined();
    store.items.set(LAST_EXPORT_KEY, '-5');
    expect(lastExport(store)).toBeUndefined();
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(lastExport(broken)).toBeUndefined();
    expect(() => recordExport(T, broken)).not.toThrow();
    expect(lastExport(undefined)).toBeUndefined();
    expect(() => recordExport(T, undefined)).not.toThrow();
  });

  it('says when the last export was, by the local date, or that there is none', () => {
    expect(lastExportText(undefined, () => '')).toBe('No export yet');
    expect(lastExportText(T, (ts) => (ts === T ? '2026-12-06' : '?'))).toBe('Last export: 2026-12-06');
  });
});
