import { describe, expect, it } from 'vitest';
import { dataLine } from './meta';

describe('dataLine', () => {
  it('names the time control, band and month of the bundle', () => {
    expect(dataLine({ time_control: 'rapid', rating_band: '800-1000', month: '2025-09' })).toBe(
      'Rapid, 800–999, Sep 2025 (from game data)',
    );
  });

  it('leaves out a missing month', () => {
    expect(dataLine({ time_control: 'blitz', rating_band: '1200-1400' })).toBe('Blitz, 1200–1399 (from game data)');
  });
});
