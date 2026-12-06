import type { Side } from '@opening-trainer/core';
import { useCallback, useEffect, useState } from 'react';

/** Splits a location hash into its path and its query: `#/repertoire?side=black` → `/repertoire`, `side=black`. */
function splitHash(hash: string): [path: string, query: string] {
  const rest = hash.replace(/^#/, '');
  const at = rest.indexOf('?');
  return at < 0 ? [rest, ''] : [rest.slice(0, at), rest.slice(at + 1)];
}

/** The route in a location hash, without its query: `#/openings` → `/openings`; empty → `/` (Home). */
export function routeFromHash(hash: string): string {
  const [path] = splitHash(hash);
  if (path === '') return '/';
  return path.startsWith('/') ? path : `/${path}`;
}

/** The query in a location hash: `#/repertoire?side=black` → `side=black`. */
export function queryFromHash(hash: string): URLSearchParams {
  return new URLSearchParams(splitHash(hash)[1]);
}

/** The `side` parameter when it is `white` or `black`. */
export function sideFromQuery(query: URLSearchParams): Side | undefined {
  const side = query.get('side');
  return side === 'white' || side === 'black' ? side : undefined;
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** The line builder's route for `side` at the line `ucis` from the start: `/build?side=black&line=e2e4,c7c5`. */
export function buildRoute(side: Side, ucis: readonly string[]): string {
  return ucis.length > 0 ? `/build?side=${side}&line=${ucis.join(',')}` : `/build?side=${side}`;
}

/** The `line` parameter as UCI moves, up to the first entry that is not one. */
export function lineFromQuery(query: URLSearchParams): string[] {
  const line: string[] = [];
  for (const uci of (query.get('line') ?? '').split(',')) {
    if (!UCI.test(uci)) break;
    line.push(uci);
  }
  return line;
}

/**
 * The current hash route (compared without its query), its query, and a function to go to another
 * route (no router library).
 */
export function useHashRoute(): [route: string, go: (r: string) => void, query: URLSearchParams] {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = useCallback((r: string) => {
    window.location.hash = r;
  }, []);
  return [routeFromHash(hash), go, queryFromHash(hash)];
}
