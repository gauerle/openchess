import { describe, expect, it } from 'vitest';
import { buildRoute, lineFromQuery, queryFromHash, routeFromHash, sideFromQuery } from './routes';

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

describe('the line builder route', () => {
  it('holds the side and the line as UCI moves', () => {
    expect(buildRoute('black', ['e2e4', 'c7c5'])).toBe('/build?side=black&line=e2e4,c7c5');
    expect(buildRoute('white', [])).toBe('/build?side=white');
    expect(routeFromHash(`#${buildRoute('black', ['e2e4'])}`)).toBe('/build');
  });

  it('reads the line up to the first entry that is not a UCI move', () => {
    expect(lineFromQuery(queryFromHash('#/build?side=white&line=e2e4,c7c5,g1f3'))).toEqual(['e2e4', 'c7c5', 'g1f3']);
    expect(lineFromQuery(queryFromHash('#/build?line=e7e8q,e2e4'))).toEqual(['e7e8q', 'e2e4']);
    expect(lineFromQuery(queryFromHash('#/build?line=e2e4,Nf3,g1f3'))).toEqual(['e2e4']);
    expect(lineFromQuery(queryFromHash('#/build?side=white'))).toEqual([]);
    expect(lineFromQuery(queryFromHash('#/build?line='))).toEqual([]);
  });
});
