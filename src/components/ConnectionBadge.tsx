import { useEffect, useState } from 'react';
import type { Db } from '../lib/db/types';

const OFFLINE_LABEL = 'Offline - changes will sync';

export interface ConnectionBadgeProps {
  db: Pick<Db, 'subscribeConnection' | 'subscribeError'>;
}

/**
 * Shows the connection status in the app header (and /board footer):
 * "Online", "Trying again..." (when event data cannot be reached), or
 * "Offline - changes will sync".
 * Combines the backend connection state, database reachability, and browser online state.
 */
export function ConnectionBadge({ db }: ConnectionBadgeProps) {
  const [backendOnline, setBackendOnline] = useState(true);
  const [dataError, setDataError] = useState(false);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  useEffect(() => db.subscribeConnection(setBackendOnline), [db]);

  useEffect(() => {
    if (!db.subscribeError) return;
    return db.subscribeError(setDataError);
  }, [db]);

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

  const online = backendOnline && browserOnline && !dataError;
  const label = dataError
    ? 'Trying again...'
    : online
      ? 'Online'
      : 'Offline - changes will sync';

  return (
    <span
      className={`connection-badge ${online ? 'is-online' : 'is-offline'}`}
      role="status"
      aria-live="polite"
      data-online={online}
      data-error={dataError ? 'true' : undefined}
    >
      <span className="connection-dot" aria-hidden="true" />
      {label === OFFLINE_LABEL ? (
        <>
          {/* Full message: shown on wider screens, kept for screen readers when the short one shows. */}
          <span className="connection-label-full">{label}</span>
          <span className="connection-label-short" aria-hidden="true">
            Offline
          </span>
        </>
      ) : (
        label
      )}
    </span>
  );
}
