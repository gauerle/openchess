import { describe, expect, it } from 'vitest';
import { seedFromEnv } from './seed';

describe('seedFromEnv', () => {
  it('uses the default seed when FC_SEED is not set', () => {
    expect(seedFromEnv(undefined)).toBe(20261203);
  });

  it('uses an integer FC_SEED', () => {
    expect(seedFromEnv('42')).toBe(42);
    expect(seedFromEnv('-7')).toBe(-7);
  });

  it.each(['', 'abc', '1.5', '12abc'])('rejects FC_SEED=%j', (raw) => {
    expect(() => seedFromEnv(raw)).toThrow(/FC_SEED/);
  });
});
