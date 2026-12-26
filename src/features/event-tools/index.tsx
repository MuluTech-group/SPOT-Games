import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import {
  archivesIndexPath,
  countsOf,
  eventNamePath,
  eventRoot,
  readArchive,
  readArchiveIndex,
  saveEventName,
  startFresh,
  type ArchiveIndexEntry,
} from './eventToolsData';
import {
  backupCounts,
  backupFileName,
  backupText,
  createBackup,
  downloadJsonFile,
  parseBackup,
  restoreBackup,
  type BackupFile,
} from './backup';
import './event-tools.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

function useValue<T>(db: Db, path: string): T | null {
  const [state, setState] = useState<{ path: string; value: T | null }>({ path, value: null });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value })), [db, path]);
  return state.path === path ? state.value : null;
}

/** Event tools page (/settings/event), behind the staff PIN. */
export default function EventToolsPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Event tools" db={db} eventId={eventId}>
      <EventTools db={db} eventId={eventId} />
    </PinGate>
  );
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function EventTools({ db, eventId }: { db: Db; eventId: string }) {
  return (
    <section className="page event-tools">
      <h1>Event tools</h1>
      <p>
        <Link to="/settings">Back to settings</Link>
      </p>
      <EventNameSection db={db} eventId={eventId} />
      <StartFreshSection db={db} eventId={eventId} />
      <BackupSection db={db} eventId={eventId} />
      <RestoreSection db={db} eventId={eventId} />
      <ArchivesSection db={db} eventId={eventId} />
    </section>
  );
}

function EventNameSection({ db, eventId }: { db: Db; eventId: string }) {
  const stored = useValue<string>(db, eventNamePath(eventId)) ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const value = draft ?? stored;

  async function onSave(event: FormEvent) {
    event.preventDefault();
    try {
      await saveEventName(db, eventId, value);
      setDraft(null);
      setMessage('Event name saved.');
    } catch (e) {
      setMessage('Could not save: ' + errText(e));
    }
  }

  return (
    <section className="event-tools-card" aria-labelledby="event-name-title">
      <h2 id="event-name-title">Event name</h2>
      <p className="muted">Shown on the board.</p>
      <form className="event-tools-form" onSubmit={onSave}>
        <label htmlFor="event-name-input">Event name</label>
        <input id="event-name-input" value={value} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="btn btn-primary" disabled={draft === null || !value.trim()}>
          Save name
        </button>
      </form>
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

function StartFreshSection({ db, eventId }: { db: Db; eventId: string }) {
  const event = useValue<Record<string, unknown>>(db, eventRoot(eventId));
  const counts = countsOf(event);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const ready = confirm.trim() === 'RESET' && !busy;

  async function onReset() {
    if (!ready) return;
    setBusy(true);
    try {
      const r = await startFresh(db, eventId);
      setConfirm('');
      setMessage(
        'Started fresh. Archived ' + r.counts.teams + ' team(s), ' + r.counts.guests + ' guest(s) and ' +
          r.counts.scoreEntries + ' score entry(ies) as ' + r.archiveEventId + '.',
      );
    } catch (e) {
      setMessage('Could not start fresh: ' + errText(e) + '. Nothing was changed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="event-tools-card" aria-labelledby="start-fresh-title">
      <h2 id="start-fresh-title">Start fresh</h2>
      <p>
        Archives the teams, guests, scores, games and display settings, then clears them for the next event. Settings,
        the PIN, questions and word lists stay.
      </p>
      <ul className="event-tools-counts" data-testid="event-counts">
        <li>Teams: {counts.teams}</li>
        <li>Guests: {counts.guests}</li>
        <li>Score entries: {counts.scoreEntries}</li>
      </ul>
      <label htmlFor="reset-confirm">Type RESET to confirm</label>
      <input id="reset-confirm" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      <div>
        <button type="button" className="btn btn-danger" data-testid="start-fresh-button" disabled={!ready} onClick={onReset}>
          Start fresh
        </button>
      </div>
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

function ArchivesSection({ db, eventId }: { db: Db; eventId: string }) {
  const archives = readArchiveIndex(useValue<unknown>(db, archivesIndexPath(eventId)));
  const [error, setError] = useState<string | null>(null);

  async function download(a: ArchiveIndexEntry) {
    try {
      const data = await readArchive(db, a.archiveEventId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = a.archiveEventId + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setError(null);
    } catch (e) {
      setError('Could not download: ' + errText(e));
    }
  }

  return (
    <section className="event-tools-card" aria-labelledby="archives-title">
      <h2 id="archives-title">Archives ({archives.length})</h2>
      {archives.length === 0 ? <p className="muted">No archives yet.</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <ul className="event-tools-archives">
        {archives.map((a) => (
          <li key={a.id}>
            <span>
              {new Date(a.archivedAt).toLocaleString()}
              {a.eventName ? ' · ' + a.eventName : ''} · {a.counts?.teams ?? 0} team(s), {a.counts?.guests ?? 0} guest(s),{' '}
              {a.counts?.scoreEntries ?? 0} score entry(ies)
            </span>
            <button type="button" className="btn" onClick={() => download(a)}>
              Download JSON
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BackupSection({ db, eventId }: { db: Db; eventId: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function onDownload() {
    setBusy(true);
    try {
      const backup = await createBackup(db, eventId);
      downloadJsonFile(backupFileName(backup.eventName, backup.createdAt), backupText(backup));
      setMessage('Backup downloaded.');
    } catch (e) {
      setMessage('Could not download the backup: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="event-tools-card" aria-labelledby="backup-title">
      <h2 id="backup-title">Backup</h2>
      <p className="muted">Saves everything of this event, except old archives and who is connected, to one file.</p>
      <div className="event-tools-inline">
        <button type="button" className="btn btn-primary" data-testid="download-backup-button" disabled={busy} onClick={onDownload}>
          Download backup
        </button>
        <span className="event-tools-private">Keep this file private.</span>
      </div>
      <p className="muted">The file holds guest names and answers.</p>
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}

function RestoreSection({ db, eventId }: { db: Db; eventId: string }) {
  const event = useValue<Record<string, unknown>>(db, eventRoot(eventId));
  const current = countsOf(event);
  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = backup !== null && confirm.trim() === 'RESTORE' && !busy;

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    setMessage(null);
    setError(null);
    setBackup(null);
    setConfirm('');
    const file = e.target.files?.[0];
    if (!file) return;
    let text: string;
    try {
      text = await file.text();
    } catch {
      setError('This backup file could not be read. Nothing was changed.');
      return;
    }
    const parsed = parseBackup(text);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setBackup(parsed.backup);
  }

  async function onRestore() {
    if (!ready || !backup) return;
    setBusy(true);
    setError(null);
    try {
      const r = await restoreBackup(db, eventId, backup);
      setBackup(null);
      setConfirm('');
      setMessage(
        'Restored ' + r.counts.teams + ' team(s), ' + r.counts.guests + ' guest(s) and ' + r.counts.scoreEntries +
          ' score entry(ies). The event before the restore was archived as ' + r.archiveEventId + '.',
      );
    } catch (e) {
      setMessage(null);
      setError('Could not restore: ' + errText(e) + '. The event from before the restore is kept as an archive.');
    } finally {
      setBusy(false);
    }
  }

  const fileCounts = backup ? backupCounts(backup) : null;

  return (
    <section className="event-tools-card" aria-labelledby="restore-title">
      <h2 id="restore-title">Restore from file</h2>
      <p className="muted">
        Replaces this event with a backup file. The current event is archived first. The PIN and staff sign-in stay as
        they are.
      </p>
      <label htmlFor="restore-file">Backup file</label>
      <input id="restore-file" type="file" accept="application/json,.json" onChange={onFile} />
      {error ? <p role="alert">{error}</p> : null}
      {backup && fileCounts ? (
        <>
          <p data-testid="restore-file-info">
            Backup{backup.eventName ? ' of ' + backup.eventName : ''} from {new Date(backup.createdAt).toLocaleString()}
          </p>
          <div className="event-tools-table-wrap">
            <table className="event-tools-compare" aria-label="Backup and current counts">
              <thead>
                <tr>
                  <th scope="col"></th>
                  <th scope="col">Backup</th>
                  <th scope="col">Current</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Guests</th>
                  <td data-testid="restore-backup-guests">{fileCounts.guests}</td>
                  <td data-testid="restore-current-guests">{current.guests}</td>
                </tr>
                <tr>
                  <th scope="row">Teams</th>
                  <td data-testid="restore-backup-teams">{fileCounts.teams}</td>
                  <td data-testid="restore-current-teams">{current.teams}</td>
                </tr>
                <tr>
                  <th scope="row">Score entries</th>
                  <td data-testid="restore-backup-scores">{fileCounts.scoreEntries}</td>
                  <td data-testid="restore-current-scores">{current.scoreEntries}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <label htmlFor="restore-confirm">Type RESTORE to confirm</label>
          <input
            id="restore-confirm"
            autoComplete="off"
            autoCapitalize="characters"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <div>
            <button type="button" className="btn btn-danger" data-testid="restore-button" disabled={!ready} onClick={onRestore}>
              Restore from file
            </button>
          </div>
        </>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
