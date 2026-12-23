import { useRef } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { db as appDb, isDemoMode, type Db } from './lib/db';
import { AppHeader } from './components/AppHeader';
import { DemoBanner } from './components/DemoBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DataErrorBanner, SlowConnectionWatch } from './components/LoadingMessage';
import { AppRoutes } from './routes';

/** App shell: demo banner, header with connection badge, and routed pages. */
export default function App({ db = appDb }: { db?: Db } = {}) {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);
  const isDisplayOnly = matchPath('/board', pathname) !== null || matchPath('/screen', pathname) !== null;

  return (
    <div className="app">
      {isDemoMode ? <DemoBanner /> : null}
      <AppHeader db={db} />
      <main className="app-main" ref={mainRef}>
        {!isDisplayOnly ? <DataErrorBanner db={db} /> : null}
        <SlowConnectionWatch containerRef={mainRef} />
        <ErrorBoundary resetKey={pathname}>
          <AppRoutes />
        </ErrorBoundary>
      </main>
    </div>
  );
}
