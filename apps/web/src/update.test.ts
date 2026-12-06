import { describe, expect, it, vi } from 'vitest';
import { checkForUpdates, UPDATE_CHECK_MS } from './update';

describe('checkForUpdates', () => {
  it('asks for a new version every hour until stopped, and ignores a failed check', async () => {
    vi.useFakeTimers();
    try {
      const update = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
      const stop = checkForUpdates({ update });
      expect(UPDATE_CHECK_MS).toBe(3_600_000);
      vi.advanceTimersByTime(UPDATE_CHECK_MS - 1);
      expect(update).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(update).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      vi.advanceTimersByTime(UPDATE_CHECK_MS);
      expect(update).toHaveBeenCalledTimes(2);
      stop();
      vi.advanceTimersByTime(3 * UPDATE_CHECK_MS);
      expect(update).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
