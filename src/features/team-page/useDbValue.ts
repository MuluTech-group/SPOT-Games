import { useEffect, useState } from 'react';
import type { Db } from '../../lib/db/types';

export interface SubscribedValue<T> {
  value: T | null;
  /** True once the first value for this path has arrived. */
  loaded: boolean;
}

/** Subscribes to a db path and returns its latest value (live updates). */
export function useDbValue<T>(db: Db, path: string): SubscribedValue<T> {
  const [state, setState] = useState<SubscribedValue<T> & { path: string }>({
    value: null,
    loaded: false,
    path,
  });

  useEffect(() => {
    return db.subscribe<T>(path, (value) => setState({ value, loaded: true, path }));
  }, [db, path]);

  // Ignore a value that belongs to a previous path.
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

/** True when the backend connection and the browser are both online. */
export function useOnline(db: Db): boolean {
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

  return backendOnline && browserOnline;
}
