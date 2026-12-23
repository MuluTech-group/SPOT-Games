import { useEffect, useState } from 'react';
import type { Db } from './types';

/** Current time on the shared server clock (Db.now), refreshed every everyMs milliseconds. Use it for countdowns so every phone shows the same time. */
export function useNow(db: Db, everyMs: number): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setTick((n) => n + 1), everyMs);
    return () => window.clearInterval(t);
  }, [db, everyMs]);
  return db.now();
}
