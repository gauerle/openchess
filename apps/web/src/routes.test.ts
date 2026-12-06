import { describe, expect, it } from 'vitest';
import { routeFromHash } from './routes';

describe('routeFromHash', () => {
  it('reads the route after #', () => {
    expect(routeFromHash('#/openings')).toBe('/openings');
  });

  it('gives Home for an empty hash or a bare #', () => {
    expect(routeFromHash('')).toBe('/');
    expect(routeFromHash('#')).toBe('/');
  });

  it('adds the leading slash when it is missing', () => {
    expect(routeFromHash('#openings')).toBe('/openings');
  });
});
