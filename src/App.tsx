import { db, isDemoMode } from './lib/db';
import { AppHeader } from './components/AppHeader';
import { DemoBanner } from './components/DemoBanner';
import { AppRoutes } from './routes';

/** App shell: demo banner, header with connection badge, and routed pages. */
export default function App() {
  return (
    <div className="app">
      {isDemoMode ? <DemoBanner /> : null}
      <AppHeader db={db} />
      <main className="app-main">
        <AppRoutes />
      </main>
    </div>
  );
}
