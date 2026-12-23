import { useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { db, isDemoMode } from './lib/db';
import { AppHeader } from './components/AppHeader';
import { DemoBanner } from './components/DemoBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SlowConnectionWatch } from './components/LoadingMessage';
import { AppRoutes } from './routes';

/** App shell: demo banner, header with connection badge, and routed pages. */
export default function App() {
  const { pathname } = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);

  return (
    <div className="app">
      {isDemoMode ? <DemoBanner /> : null}
      <AppHeader db={db} />
      <main className="app-main" ref={mainRef}>
        <SlowConnectionWatch containerRef={mainRef} />
        <ErrorBoundary resetKey={pathname}>
          <AppRoutes />
        </ErrorBoundary>
      </main>
    </div>
  );
}
