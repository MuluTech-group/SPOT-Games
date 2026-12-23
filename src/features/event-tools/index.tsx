import { useEffect, useState, type FormEvent } from 'react';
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
        <button type="submit" className="btn" disabled={draft === null || !value.trim()}>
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
        <button type="button" className="btn" data-testid="start-fresh-button" disabled={!ready} onClick={onReset}>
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
