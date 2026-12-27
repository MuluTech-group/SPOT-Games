import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { ensureEventSettings } from '../auth/settingsStore';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID, isDemoMode as appIsDemoMode } from '../../lib/db';
import {
  evaluateReadyChecks,
  formatCheckTime,
  loadReadySnapshot,
  summarizeChecks,
  type CheckLevel,
  type ExpectedBoardState,
  type ReadyCheck,
  type ReadySnapshot,
} from './readyChecks';
import './ready.css';

export interface ReadyPageProps {
  db?: Db;
  eventId?: string;
  /** True when running without Firebase (in-memory demo mode). Defaults to app config. */
  demoMode?: boolean;
}

const LEVEL_LABEL: Record<CheckLevel, string> = {
  green: 'OK',
  yellow: 'Warning',
  red: 'Issue',
  neutral: 'Not started',
};

/** Fills in missing event settings first, so a new event does not show red lines that are already being fixed. */
async function loadChecked(db: Db, eventId: string): Promise<ReadySnapshot> {
  await ensureEventSettings(db, eventId).catch(() => undefined);
  return loadReadySnapshot(db, eventId);
}

/** Host "Ready for tonight" check page (/host/ready), behind the staff PIN. */
export default function Page({
  db = appDb,
  eventId = EVENT_ID,
  demoMode = appIsDemoMode,
}: ReadyPageProps) {
  return (
    <PinGate title="Ready for tonight" db={db} eventId={eventId}>
      <ReadyContent db={db} eventId={eventId} demoMode={demoMode} />
    </PinGate>
  );
}

function ReadyContent({
  db,
  eventId,
  demoMode,
}: {
  db: Db;
  eventId: string;
  demoMode: boolean;
}) {
  const id = useId();
  const [backendOnline, setBackendOnline] = useState(true);
  const [browserOnline, setBrowserOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const [expectedBoard, setExpectedBoard] = useState<ExpectedBoardState>('shown');
  const [snapshot, setSnapshot] = useState<ReadySnapshot | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const runCheck = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const next = await loadChecked(db, eventId);
      setSnapshot(next);
      setCheckedAt(db.now());
    } catch (e) {
      setError('Could not run checks: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setChecking(false);
    }
  }, [db, eventId]);

  useEffect(() => {
    let active = true;
    loadChecked(db, eventId)
      .then((next) => {
        if (!active) return;
        setSnapshot(next);
        setCheckedAt(db.now());
      })
      .catch((e) => {
        if (!active) return;
        setError('Could not run checks: ' + (e instanceof Error ? e.message : String(e)));
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [db, eventId]);

  const online = backendOnline && browserOnline;

  const checks = useMemo(() => {
    if (!snapshot) return [];
    return evaluateReadyChecks(snapshot, {
      eventId,
      online,
      demoMode,
      expectedBoard,
      now: checkedAt ?? db.now(),
    });
  }, [snapshot, eventId, online, demoMode, expectedBoard, checkedAt, db]);

  const setupChecks = useMemo(() => checks.filter((c) => c.section === 'setup'), [checks]);
  const liveChecks = useMemo(() => checks.filter((c) => c.section === 'live'), [checks]);
  const summary = useMemo(() => summarizeChecks(checks), [checks]);

  return (
    <section className="page ready-page" data-testid="ready-page">
      <p className="ready-back">
        <Link to="/host">Back to Host</Link>
      </p>
      <h1>Ready for tonight</h1>

      <div className="ready-toolbar">
        <div className="ready-toolbar-meta">
          <div className="ready-summary" aria-label="Check summary">
            <span className="ready-pill ready-pill-green" data-testid="ready-summary-green">
              {summary.green} OK
            </span>
            <span className="ready-pill ready-pill-yellow" data-testid="ready-summary-yellow">
              {summary.yellow} warning
            </span>
            <span className="ready-pill ready-pill-red" data-testid="ready-summary-red">
              {summary.red} issue
            </span>
          </div>
          <p className="ready-last-checked" data-testid="ready-last-checked">
            {checkedAt !== null ? `Last checked: ${formatCheckTime(checkedAt)}` : 'Checking…'}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary ready-refresh-btn"
          disabled={checking}
          onClick={() => void runCheck()}
        >
          {checking ? 'Checking…' : 'Check again'}
        </button>
      </div>

      {error ? (
        <p role="alert" className="ready-error">
          {error}
        </p>
      ) : null}

      {snapshot === null && !error ? <p className="muted">Running checks…</p> : null}

      {snapshot !== null ? (
        <>
          <section className="ready-section" aria-labelledby={id + '-setup'}>
            <h2 id={id + '-setup'}>Before guests arrive</h2>
            <ul className="ready-list">
              {setupChecks.map((check) => (
                <ReadyCheckRow
                  key={check.id}
                  check={check}
                  expectedBoard={expectedBoard}
                  onExpectedBoardChange={setExpectedBoard}
                />
              ))}
            </ul>
          </section>

          <section className="ready-section" aria-labelledby={id + '-live'}>
            <h2 id={id + '-live'}>During the event</h2>
            <ul className="ready-list">
              {liveChecks.map((check) => (
                <ReadyCheckRow
                  key={check.id}
                  check={check}
                  expectedBoard={expectedBoard}
                  onExpectedBoardChange={setExpectedBoard}
                />
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </section>
  );
}

function ReadyCheckRow({
  check,
  expectedBoard,
  onExpectedBoardChange,
}: {
  check: ReadyCheck;
  expectedBoard: ExpectedBoardState;
  onExpectedBoardChange: (next: ExpectedBoardState) => void;
}) {
  return (
    <li
      className={`ready-item ready-item-${check.level}`}
      data-testid={`ready-check-${check.id}`}
      data-level={check.level}
    >
      <div className="ready-item-head">
        <span className="ready-item-title">
          <span className={`ready-badge ready-badge-${check.level}`}>
            {LEVEL_LABEL[check.level]}
          </span>
          <span>{check.label}</span>
        </span>
        {check.id === 'board' ? (
          <span className="ready-board-expect" role="group" aria-label="Expected board state">
            <span>Expect:</span>
            <button
              type="button"
              className="ready-toggle-btn"
              aria-pressed={expectedBoard === 'shown'}
              onClick={() => onExpectedBoardChange('shown')}
            >
              Shown
            </button>
            <button
              type="button"
              className="ready-toggle-btn"
              aria-pressed={expectedBoard === 'hidden'}
              onClick={() => onExpectedBoardChange('hidden')}
            >
              Hidden
            </button>
          </span>
        ) : null}
      </div>
      <p className="ready-item-msg">{check.message}</p>
      <div className="ready-item-footer">
        <Link className="ready-fix-link" to={check.fixTo}>
          {check.fixLabel}
        </Link>
      </div>
    </li>
  );
}
