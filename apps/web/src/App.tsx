import type { OpeningData } from '@opening-trainer/core';
import { useEffect, useState } from 'react';
import bundleUrl from '../../../data/bundles/2025-09-800-rapid.sqlite.gz?url';
import { loadBundle } from './data/bundle';
import { loadEco, type EcoData } from './data/eco';
import { lineFromQuery, sideFromQuery, useHashRoute } from './routes';
import { errorMessage } from './ui/error-message';
import { Drill } from './ui/Drill';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { ErrorMessage } from './ui/ErrorMessage';
import { Home } from './ui/Home';
import { LineBuilder } from './ui/LineBuilder';
import { Openings } from './ui/Openings';
import { Repertoire } from './ui/Repertoire';

type AppData =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: OpeningData; eco: EcoData };

const NAV = [
  { route: '/', label: 'Home' },
  { route: '/openings', label: 'Openings' },
  { route: '/repertoire', label: 'Repertoire' },
  { route: '/build', label: 'Build' },
];

export function App() {
  const [route, go, query] = useHashRoute();
  const [app, setApp] = useState<AppData>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadBundle(bundleUrl), Promise.resolve().then(loadEco)]).then(
      ([data, eco]) => !cancelled && setApp({ status: 'ready', data, eco }),
      (error: unknown) => !cancelled && setApp({ status: 'error', message: errorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto max-w-5xl p-4 text-stone-900">
      <nav className="mb-6 flex gap-4 border-b border-stone-200 pb-2">
        {NAV.map((item) => (
          <a
            key={item.route}
            href={`#${item.route}`}
            aria-current={route === item.route ? 'page' : undefined}
            className={route === item.route ? 'font-semibold' : 'text-stone-600 hover:text-stone-900'}
          >
            {item.label}
          </a>
        ))}
      </nav>
      <ErrorBoundary key={route}>
        <main>
          {app.status === 'loading' && <p>Loading the opening data…</p>}
          {app.status === 'error' && <ErrorMessage title="Could not load the opening data." message={app.message} />}
          {app.status === 'ready' &&
            (route === '/openings' ? (
              <Openings data={app.data} eco={app.eco} go={go} />
            ) : route === '/repertoire' ? (
              <Repertoire data={app.data} eco={app.eco} side={sideFromQuery(query)} go={go} />
            ) : route === '/build' ? (
              <LineBuilder data={app.data} eco={app.eco} side={sideFromQuery(query)} line={lineFromQuery(query)} go={go} />
            ) : route === '/drill' ? (
              <Drill data={app.data} eco={app.eco} />
            ) : (
              <Home data={app.data} eco={app.eco} />
            ))}
        </main>
      </ErrorBoundary>
    </div>
  );
}
