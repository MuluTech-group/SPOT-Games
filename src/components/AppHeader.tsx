import { Link } from 'react-router-dom';
import type { Db } from '../lib/db/types';
import { ConnectionBadge } from './ConnectionBadge';

/** App header with the title and the connection badge. */
export function AppHeader({ db }: { db: Pick<Db, 'subscribeConnection'> }) {
  return (
    <header className="app-header">
      <Link to="/" className="app-title">SPOT Games</Link>
      <ConnectionBadge db={db} />
    </header>
  );
}
