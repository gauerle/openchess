/** The part of `navigator.storage` this uses; every member may be missing in some browsers. */
export interface PersistentStorage {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

/** This browser's storage manager, when it has one. */
function browserStorage(): PersistentStorage | undefined {
  return globalThis.navigator?.storage;
}

/**
 * A function that asks the browser once to keep this site's storage (`navigator.storage.persist()`,
 * DIRECTIVES.md 1.16 §10), unless `persisted()` says it is kept already. Later calls do nothing.
 * The answer is ignored, and it never throws: a browser without the API, a throw or a refusal
 * leaves things as they were.
 */
export function createKeepStorage(storage: () => PersistentStorage | undefined = browserStorage): () => void {
  let asked = false;
  return () => {
    if (asked) return;
    asked = true;
    try {
      const s = storage();
      if (typeof s?.persist !== 'function') return;
      const persist = s.persist.bind(s);
      const kept = typeof s.persisted === 'function' ? s.persisted.call(s) : Promise.resolve(false);
      Promise.resolve(kept)
        .then((already) => (already ? undefined : persist()))
        .catch(() => undefined);
    } catch {
      // No storage manager, or it refused at once: nothing to do.
    }
  };
}

/**
 * Asks the browser once per page load to keep this site's storage; called after a pick is added
 * and when a session starts (DIRECTIVES.md 1.16 §10).
 */
export const keepStorage = createKeepStorage();
