import { useEffect, useState } from 'react';
import type { Db } from '../lib/db/types';

export interface ConnectionBadgeProps {
  db: Pick<Db, 'subscribeConnection'>;
}

/**
 * Shows the connection status in the app header:
 * "Online" or "Offline - changes will sync".
 * Combines the backend connection state with the browser's online/offline state.
 */
export function ConnectionBadge({ db }: ConnectionBadgeProps) {
  const [backendOnline, setBackendOnline] = useState(true);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  useEffect(() => db.subscribeConnection(setBackendOnline), [db]);

  useEffect(() => {
    const goOnline = () => setBrowserOnline(true);
    const goOffline = () => setBrowserOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const online = backendOnline && browserOnline;
  return (
    <span
      className={`connection-badge ${online ? 'is-online' : 'is-offline'}`}
      role="status"
      aria-live="polite"
      data-online={online}
    >
      <span className="connection-dot" aria-hidden="true" />
      {online ? 'Online' : 'Offline - changes will sync'}
    </span>
  );
}
