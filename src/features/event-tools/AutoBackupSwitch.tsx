import { useEffect, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { downloadJsonFile } from './backup';
import {
  AUTO_BACKUP_INTERVAL_MS,
  browserStorage,
  formatBackupTime,
  isAutoBackupOn,
  readAutoBackups,
  setAutoBackupOn,
  takeAutoBackup,
  type AutoBackupCopy,
  type BackupStorage,
} from './autoBackup';
import './event-tools.css';

export interface AutoBackupSwitchProps {
  db?: Db;
  eventId?: string;
  /** Browser storage (replaced in tests). */
  storage?: BackupStorage | null;
  /** Starts a file download (replaced in tests). */
  download?: (filename: string, text: string) => void;
  intervalMs?: number;
}

/**
 * Automatic backup switch for the host page (/host). Off by default. While on and the
 * page is open, keeps a copy of the event in browser storage every 5 minutes (last 6).
 */
export function AutoBackupSwitch({
  db = appDb,
  eventId = EVENT_ID,
  storage,
  download = downloadJsonFile,
  intervalMs = AUTO_BACKUP_INTERVAL_MS,
}: AutoBackupSwitchProps) {
  const [store] = useState<BackupStorage | null>(() => (storage !== undefined ? storage : browserStorage()));
  const [on, setOn] = useState(() => isAutoBackupOn(store, eventId));
  const [copies, setCopies] = useState<AutoBackupCopy[]>(() => readAutoBackups(store, eventId));

  useEffect(() => {
    if (!on) return;
    let stopped = false;
    const take = () => {
      takeAutoBackup(db, eventId, store)
        .then((next) => {
          if (!stopped) setCopies(next);
        })
        .catch(() => undefined);
    };
    take();
    const timer = setInterval(take, intervalMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [on, db, eventId, store, intervalMs]);

  function toggle() {
    const next = !on;
    setAutoBackupOn(store, eventId, next);
    setOn(next);
  }

  const last = copies.length > 0 ? copies[copies.length - 1] : null;
  const newestFirst = [...copies].reverse();

  return (
    <section className="host-section auto-backup" aria-labelledby="auto-backup-title">
      <h2 id="auto-backup-title">Automatic backup</h2>
      <label className="auto-backup-switch">
        <input
          type="checkbox"
          role="switch"
          checked={on}
          onChange={toggle}
          data-testid="auto-backup-switch"
        />
        <span>Automatic backup</span>
      </label>
      <p className="muted">
        While this page is open and the switch is on, a copy of the event is kept in this browser every 5 minutes (the
        last 6 copies).
      </p>
      <p role="status" data-testid="auto-backup-last">
        {last ? 'Last backup ' + formatBackupTime(last.at) : on ? 'No backup yet.' : 'Automatic backup is off.'}
      </p>
      <p className="muted">Keep this file private.</p>
      {newestFirst.length > 0 ? (
        <ul className="auto-backup-list" aria-label="Automatic backup copies">
          {newestFirst.map((c) => (
            <li key={c.at}>
              <span>{new Date(c.at).toLocaleString()}</span>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  try {
                    download(c.fileName, c.text);
                  } catch {
                    // Never disturb the page.
                  }
                }}
              >
                Download copy
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
