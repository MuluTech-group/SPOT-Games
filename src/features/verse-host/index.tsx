import { Fragment, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { db as appDb, isDemoMode } from '../../lib/db';
import { useNow } from '../../lib/db/useNow';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import { useDbValue } from '../team-page/useDbValue';
import type { ScoreEntry, ScoringSettings, Team } from '../../lib/domain/types';
import {
  FAKE_VERSE,
  applyPenalty,
  arrivalPlaces,
  approveSubmission,
  compareVerseText,
  formatArrivalPlace,
  listSubmissions,
  parseContentJson,
  penaltyEntries,
  referencesMatch,
  rejectSubmission,
  saveVerseContent,
  setVerseStatus,
  startVerseGame,
  suggestedPoints,
  verseCountdownSecondsLeft,
  versePhaseOf,
  undoApproval,
  undoPenalty,
  verseContentPath,
  versePoints,
  verseStatusPath,
  verseSubmissionsPath,
  type SubmissionMap,
  type VerseContent,
} from '../verse-panel/verseData';
import './verse-host.css';

export interface VerseHostPageProps {
  db?: Db;
  eventId?: string;
}

function formatTime(at: number): string {
  if (!Number.isFinite(at)) return '';
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatApproveLabel(rawPoints: string): string {
  const trimmed = rawPoints.trim();
  const n = Number(trimmed);
  if (trimmed === '' || !Number.isFinite(n)) return 'Approve';
  return `Approve, ${n} ${Math.abs(n) === 1 ? 'point' : 'points'}`;
}

/** Host page for the scrambled verse game, behind the staff PIN. */
export default function VerseHostPage({ db = appDb, eventId = EVENT_ID }: VerseHostPageProps) {
  return (
    <PinGate title="Scrambled verse host" db={db} eventId={eventId}>
      <VerseHost db={db} eventId={eventId} />
    </PinGate>
  );
}

function VerseHost({ db, eventId }: { db: Db; eventId: string }) {
  const content = useDbValue<VerseContent>(db, verseContentPath(eventId));
  const status = useDbValue<unknown>(db, verseStatusPath(eventId));
  const subs = useDbValue<SubmissionMap>(db, verseSubmissionsPath(eventId));
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const scoring = useDbValue<ScoringSettings>(db, eventPath('settings/scoring', eventId));
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));

  const now = useNow(db, 250);
  const phase = versePhaseOf(status.value, now);
  const isOpen = phase === 'open';
  const isCountdown = phase === 'countdown';
  const points = versePoints(scoring.value);
  const list = listSubmissions(subs.value);
  const pending = list.filter((s) => s.status === 'pending');
  const reviewed = list.filter((s) => s.status !== 'pending').reverse();
  const suggested = suggestedPoints(subs.value, points);
  const places = arrivalPlaces(subs.value);
  const teamName = (id: string) => teams.value?.[id]?.name ?? id;

  const [message, setMessage] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});

  async function run(action: () => Promise<{ ok: boolean; error?: string } | void>) {
    setMessage(null);
    try {
      const r = await action();
      if (r && !r.ok) setMessage(r.error ?? 'Action failed.');
    } catch (err) {
      setMessage('Action failed: ' + (err instanceof Error ? err.message : String(err)));
    }
  }

  return (
    <section className="page verse-host">
      <h1>Scrambled verse host</h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/verse" />
      <p className="host-projector-warning" data-testid="host-projector-warning">
        <strong>Do not share this page on the projector. Share /screen.</strong>
      </p>
      {message ? (
        <p role="alert" className="verse-error">
          {message}
        </p>
      ) : null}

      <section className="verse-host-section" aria-labelledby="verse-game-title">
        <h2 id="verse-game-title">Game</h2>
        <p>
          Status:{' '}
          <strong data-testid="verse-game-status">
            {isCountdown ? 'Starting… (' + verseCountdownSecondsLeft(status.value, now) + ' s)' : isOpen ? 'Open' : 'Closed'}
          </strong>
        </p>
        <button
          type="button"
          className="btn btn-primary"
          data-testid="verse-main-button"
          disabled={isCountdown}
          onClick={() =>
            run(() => (isOpen ? setVerseStatus(db, 'closed', eventId) : startVerseGame(db, eventId)))
          }
        >
          {isCountdown ? 'Starting…' : isOpen ? 'End game' : 'Start game'}
        </button>
      </section>

      <ImportContent db={db} eventId={eventId} current={content.value} />

      <section className="verse-host-section" aria-labelledby="verse-queue-title">
        <h2 id="verse-queue-title">Submissions ({pending.length} waiting)</h2>
        {!content.value ? <p className="muted">No content imported yet, so references cannot be checked.</p> : null}
        {pending.length === 0 ? <p className="muted">No submissions waiting.</p> : null}
        <ol className="verse-queue" data-testid="verse-queue">
          {pending.map((s, idx) => {
            const value = edits[s.id] ?? String(suggested);
            const match = content.value ? referencesMatch(s.reference, content.value.reference) : null;
            const comparison = content.value ? compareVerseText(s.text, content.value.text) : null;
            const place = formatArrivalPlace(places[s.id] ?? idx + 1);
            return (
              <li key={s.id} className="verse-submission" data-testid="verse-submission">
                <div className="verse-submission-head">
                  <span className="verse-submission-title">
                    <span className="verse-place" data-testid="verse-place">
                      {place}
                    </span>{' '}
                    <strong>{teamName(s.teamId)}</strong>
                  </span>
                  <time dateTime={new Date(s.at).toISOString()}>{formatTime(s.at)}</time>
                </div>
                <p className="verse-typed-ref">
                  Reference: <span data-testid="typed-reference">{s.reference}</span>{' '}
                  {match === null ? null : (
                    <span className={match ? 'verse-match' : 'verse-nomatch'} data-testid="reference-match">
                      {match ? 'Reference matches' : 'Reference does not match'}
                    </span>
                  )}
                </p>
                {comparison ? (
                  <p
                    className={
                      comparison.kind === 'exact'
                        ? 'verse-comparison verse-match'
                        : comparison.kind === 'reordered'
                          ? 'verse-comparison verse-reordered'
                          : 'verse-comparison verse-nomatch'
                    }
                    data-testid="verse-comparison"
                  >
                    {comparison.label}
                  </p>
                ) : null}
                <p className="verse-typed-text" data-testid="typed-text">
                  {comparison
                    ? comparison.tokens.map((tok, i) => (
                        <Fragment key={i}>
                          {i > 0 ? ' ' : null}
                          {tok.state === 'ok' ? (
                            tok.raw
                          ) : (
                            <mark
                              className={tok.state === 'extra' ? 'verse-word-extra' : 'verse-word-moved'}
                              data-word-state={tok.state}
                            >
                              {tok.raw}
                            </mark>
                          )}
                        </Fragment>
                      ))
                    : s.text}
                </p>
                {comparison && comparison.missingWords.length > 0 ? (
                  <p className="muted verse-missing" data-testid="verse-missing-words">
                    Missing: {comparison.missingWords.join(', ')}
                  </p>
                ) : null}
                <div className="verse-actions">
                  <label>
                    Points
                    <input
                      type="number"
                      inputMode="numeric"
                      aria-label={'Points for ' + teamName(s.teamId)}
                      value={value}
                      onChange={(e) => setEdits((prev) => ({ ...prev, [s.id]: e.target.value }))}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      run(async () => {
                        const n = Number(value);
                        if (value.trim() === '' || !Number.isFinite(n)) return { ok: false, error: 'Enter the points as a number.' };
                        return approveSubmission(db, s.id, n, eventId);
                      })
                    }
                  >
                    {formatApproveLabel(value)}
                  </button>
                  <button type="button" className="btn" onClick={() => run(() => rejectSubmission(db, s.id, eventId))}>
                    Reject
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => run(() => applyPenalty(db, s.teamId, points.penalty, eventId))}
                  >
                    Wrong order ({points.penalty})
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      {reviewed.length > 0 ? (
        <section className="verse-host-section" aria-labelledby="verse-reviewed-title">
          <h2 id="verse-reviewed-title">Reviewed</h2>
          <ul className="verse-reviewed" data-testid="verse-reviewed">
            {reviewed.map((s) => {
              const scoreEntry = s.scoreEntryId ? log.value?.[s.scoreEntryId] : null;
              const isUndone = Boolean(scoreEntry?.undone);
              return (
                <li key={s.id} className={isUndone ? 'is-undone' : undefined}>
                  <strong>{teamName(s.teamId)}</strong> - {s.status}
                  {s.status === 'approved' ? ' (' + s.awardedPoints + ' points)' : ''}
                  {isUndone ? ' (undone)' : ''}
                  {s.status === 'approved' && s.scoreEntryId && !isUndone ? (
                    <button
                      type="button"
                      className="btn verse-inline-btn"
                      onClick={() => run(() => undoApproval(db, s.scoreEntryId!, eventId))}
                    >
                      Undo
                    </button>
                  ) : null}
                  {s.status === 'approved' ? null : (
                    <button
                      type="button"
                      className="btn verse-inline-btn"
                      onClick={() => run(() => applyPenalty(db, s.teamId, points.penalty, eventId))}
                    >
                      Wrong order ({points.penalty})
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="verse-host-section" aria-labelledby="verse-penalties-title">
        <h2 id="verse-penalties-title">Wrong order penalties (score log)</h2>
        {penaltyEntries(log.value).length === 0 ? <p className="muted">No penalties.</p> : null}
        <ul className="verse-penalties" data-testid="verse-penalties">
          {penaltyEntries(log.value).map((e) => (
            <li key={e.id} className={e.undone ? 'is-undone' : undefined}>
              <span>
                {teamName(e.teamId)}: {e.points} - {e.reason}
                {e.undone ? ' (undone)' : ''}
              </span>
              {e.undone ? null : (
                <button type="button" className="btn verse-inline-btn" onClick={() => run(() => undoPenalty(db, e.id, eventId))}>
                  Undo
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}

function ImportContent({ db, eventId, current }: { db: Db; eventId: string; current: VerseContent | null }) {
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<VerseContent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function onPreview() {
    setSaved(false);
    try {
      setPreview(parseContentJson(raw));
      setError(null);
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function onSave() {
    if (!preview) return;
    try {
      await saveVerseContent(db, preview, eventId);
      setSaved(true);
      setError(null);
    } catch (err) {
      setError('Could not save: ' + (err instanceof Error ? err.message : String(err)));
    }
  }

  return (
    <section className="verse-host-section" aria-labelledby="verse-import-title">
      <h2 id="verse-import-title">Import content</h2>
      <p className="muted">
        Paste the content as JSON: {'{ "reference": "...", "text": "..." }'}. It is stored in the database only.
      </p>
      <p data-testid="verse-content-state">
        {current ? 'Content loaded: ' + current.reference : 'No content loaded yet.'}
      </p>
      <label htmlFor="verse-import-json">Content JSON</label>
      <textarea
        id="verse-import-json"
        rows={4}
        value={raw}
        onChange={(e) => {
          setRaw(e.target.value);
          setPreview(null);
          setSaved(false);
        }}
      />
      <div className="verse-actions">
        <button type="button" className="btn" onClick={onPreview}>
          Preview
        </button>
        {isDemoMode ? (
          <button
            type="button"
            className="btn"
            onClick={() => {
              setRaw(JSON.stringify(FAKE_VERSE));
              setPreview(FAKE_VERSE);
              setError(null);
              setSaved(false);
            }}
          >
            Use demo content
          </button>
        ) : null}
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={!preview}>
          Save content
        </button>
      </div>
      {error ? (
        <p role="alert" className="verse-error">
          {error}
        </p>
      ) : null}
      {preview ? (
        <div className="verse-preview" data-testid="verse-preview">
          <p>
            <strong>Reference:</strong> {preview.reference}
          </p>
          <p>
            <strong>Text:</strong> {preview.text}
          </p>
        </div>
      ) : null}
      {saved ? <p role="status">Content saved.</p> : null}
    </section>
  );
}
