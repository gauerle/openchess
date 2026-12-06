import { describe, expect, it, vi } from 'vitest';
import { createKeepStorage } from './keep-storage';

describe('keepStorage (DIRECTIVES 1.16 §10)', () => {
  it('asks the browser to keep its storage once, however often it is called', async () => {
    const persist = vi.fn(async () => true);
    const keep = createKeepStorage(() => ({ persist }));
    keep();
    keep();
    await Promise.resolve();
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the storage is kept already', async () => {
    const persist = vi.fn(async () => true);
    const keep = createKeepStorage(() => ({ persisted: async () => true, persist }));
    keep();
    await new Promise((r) => setTimeout(r, 0));
    expect(persist).not.toHaveBeenCalled();
  });

  it('never throws: no storage manager, no persist, a throw or a refusal', async () => {
    const quiet = vi.spyOn(console, 'error');
    expect(() => createKeepStorage(() => undefined)()).not.toThrow();
    expect(() => createKeepStorage(() => ({}))()).not.toThrow();
    expect(() =>
      createKeepStorage(() => {
        throw new Error('no navigator');
      })(),
    ).not.toThrow();
    expect(() =>
      createKeepStorage(() => ({
        persist: () => {
          throw new Error('blocked');
        },
      }))(),
    ).not.toThrow();
    expect(() => createKeepStorage(() => ({ persist: () => Promise.reject(new Error('denied')) }))()).not.toThrow();
    expect(() => createKeepStorage(() => ({ persisted: () => Promise.reject(new Error('denied')) }))()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(quiet).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});
