import { useCallback, useEffect, useState } from 'react';

/** The route in a location hash: `#/openings` → `/openings`; empty → `/` (Home). */
export function routeFromHash(hash: string): string {
  const path = hash.replace(/^#/, '');
  if (path === '') return '/';
  return path.startsWith('/') ? path : `/${path}`;
}

/** The current hash route and a function to go to another one (no router library). */
export function useHashRoute(): [route: string, go: (r: string) => void] {
  const [route, setRoute] = useState(() => routeFromHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(routeFromHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = useCallback((r: string) => {
    window.location.hash = r;
  }, []);
  return [route, go];
}
