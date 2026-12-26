import { useEffect, useRef } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { db as appDb, EVENT_ID, isDemoMode, type Db } from './lib/db';
import { ThemeManagedContext, isBigScreenRoute, useBigScreenTheme, usePersonalTheme } from './lib/theme';
import { AppHeader } from './components/AppHeader';
import { DemoBanner } from './components/DemoBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DataErrorBanner, SlowConnectionWatch } from './components/LoadingMessage';
import { AppRoutes } from './routes';

/** App shell: demo banner, header with connection badge, and routed pages. */
export default function App({ db = appDb }: { db?: Db } = {}) {
  const { pathname, search } = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);
  const topRef = useRef<HTMLDivElement | null>(null);

  const bigScreen = isBigScreenRoute(pathname, search);
  usePersonalTheme(!bigScreen);
  useBigScreenTheme(db, EVENT_ID, bigScreen);

  // T52: keep --app-top-offset equal to the real height of the fixed top (demo banner, bar and
  // pattern band), so page content and projector views always start right below it.
  useEffect(() => {
    const el = topRef.current;
    if (!el) return;
    const root = document.documentElement;
    const apply = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) root.style.setProperty('--app-top-offset', h + 'px');
    };
    apply();
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(apply);
      observer.observe(el);
    }
    window.addEventListener('resize', apply);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--app-top-offset');
    };
  }, []);

  const isDisplayOnly = matchPath('/board', pathname) !== null || matchPath('/screen', pathname) !== null;

  return (
    <ThemeManagedContext.Provider value={true}>
    <div className="app">
      <div className="app-top" ref={topRef}>
        {isDemoMode ? <DemoBanner /> : null}
        <AppHeader db={db} />
      </div>
      <main className="app-main" ref={mainRef}>
        {!isDisplayOnly ? <DataErrorBanner db={db} /> : null}
        <SlowConnectionWatch containerRef={mainRef} />
        <ErrorBoundary resetKey={pathname}>
          <AppRoutes />
        </ErrorBoundary>
      </main>
    </div>
    </ThemeManagedContext.Provider>
  );
}
