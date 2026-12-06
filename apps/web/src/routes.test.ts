import { describe, expect, it } from 'vitest';
import { queryFromHash, routeFromHash, sideFromQuery } from './routes';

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

describe('the query in the hash', () => {
  it('is split off the route, so routes compare without it', () => {
    expect(routeFromHash('#/repertoire?side=black')).toBe('/repertoire');
    expect(routeFromHash('#?side=black')).toBe('/');
  });

  it('is read into parameters', () => {
    expect(queryFromHash('#/repertoire?side=black').get('side')).toBe('black');
    expect(queryFromHash('#/repertoire').get('side')).toBeNull();
  });

  it('gives a side only for white or black', () => {
    expect(sideFromQuery(new URLSearchParams('side=black'))).toBe('black');
    expect(sideFromQuery(new URLSearchParams('side=white'))).toBe('white');
    expect(sideFromQuery(new URLSearchParams('side=red'))).toBeUndefined();
    expect(sideFromQuery(new URLSearchParams(''))).toBeUndefined();
  });
});
