import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import { addScore, undoScore } from '../../lib/domain/score';
import type { ScoreEntry, ScoringActivity, TeamColor } from '../../lib/domain/types';
import { toArray } from '../auth/settingsStore';
import {
  canUndo,
  isManualAdjustment,
  parsePoints,
  recentEntries,
  scoreLogPath,
  searchTeams,
  useDbValue,
  useScoringSettings,
  type ScoreLogMap,
  type TeamMap,
} from './scoringData';
import './scoring.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

/** Score page (/score), behind the staff PIN. Separate from check-in. */
export default function Page({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Score" db={db} eventId={eventId}>
      <ScoreContent db={db} eventId={eventId} />
    </PinGate>
  );
}

type Pending =
  | { kind: 'add'; teamId: string; teamName: string; activity: ScoringActivity; categoryId: string; points: number; reason: string }
  | { kind: 'undo'; entryId: string; text: string };

const RECENT_LIMIT = 25;

function ScoreContent({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const { scoring, loaded: scoringLoaded } = useScoringSettings(db, eventId);
  const teamsRes = useDbValue<TeamMap>(db, eventPath('teams', eventId));
  const colorsRes = useDbValue<TeamColor[]>(db, eventPath('settings/teamColors', eventId));
  const logRes = useDbValue<ScoreLogMap>(db, scoreLogPath(eventId));
  const teams = teamsRes.value ?? {};
  const colors = toArray<TeamColor>(colorsRes.value);
  const log = logRes.value ?? {};
  const dataLoaded = scoringLoaded && teamsRes.loaded && colorsRes.loaded && logRes.loaded;

  const [query, setQuery] = useState('');
  const [teamId, setTeamId] = useState<string | null>(null);
  const [activityId, setActivityId] = useState('');
  const [pointsText, setPointsText] = useState('');
  const [pointsTouched, setPointsTouched] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const found = scoring.categories
    .flatMap((c) => c.activities.map((a) => ({ category: c, activity: a })))
    .find((x) => x.activity.id === activityId);
  const activity = found?.activity;
  const manual = activity ? isManualAdjustment(activity) : false;

  // Prefill points from settings; follow settings changes until staff edit the field.
  const defaultPoints = activity ? String(activity.points) : '';
  const [seenDefault, setSeenDefault] = useState(defaultPoints + '|' + activityId);
  if (seenDefault !== defaultPoints + '|' + activityId) {
    setSeenDefault(defaultPoints + '|' + activityId);
    if (!pointsTouched || seenDefault.split('|')[1] !== activityId) {
      setPointsText(defaultPoints);
      setPointsTouched(false);
    }
  }

  const nicknames = useNicknames(db, eventId);
  const matches = searchTeams(teams, colors, query, (id) => (nicknames.on ? nicknames.of(id) : null));
  const selectedTeam = teamId ? teams[teamId] : undefined;

  function onPickActivity(nextId: string) {
    setActivityId(nextId);
    setError(null);
  }

  function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!dataLoaded) return;
    setStatus(null);
    if (!selectedTeam || !teamId) return setError('Pick a team.');
    if (!activity || !found) return setError('Pick an activity.');
    const points = parsePoints(pointsText);
    if (points === null) return setError('Enter the points as a number.');
    if (manual && reason.trim() === '') return setError('A reason is required for a manual adjustment.');
    setError(null);
    setPending({
      kind: 'add',
      teamId,
      teamName: formatTeamLabel(selectedTeam, nicknames.of(teamId), { on: nicknames.on, staff: true }),
      activity,
      categoryId: found.category.id,
      points,
      reason: reason.trim(),
    });
  }

  async function confirmPending() {
    if (!pending) return;
    setBusy(true);
    try {
      if (pending.kind === 'add') {
        await addScore(db, {
          teamId: pending.teamId,
          points: pending.points,
          categoryId: pending.categoryId,
          activityId: pending.activity.id,
          reason: pending.reason || pending.activity.name,
          byRole: 'staff',
          eventId,
        });
        setStatus(
          'Added ' + pending.points + ' points to ' + pending.teamName + ' (' + pending.activity.name + ').',
        );
        setReason('');
        setPointsTouched(false);
        setPointsText(String(pending.activity.points));
      } else {
        await undoScore(db, pending.entryId, { byRole: 'staff', eventId });
        setStatus('Entry undone.');
      }
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  const recent = recentEntries(log).slice(0, RECENT_LIMIT);
  const activityName = (entry: ScoreEntry) => {
    for (const c of scoring.categories) {
      const a = c.activities.find((x) => x.id === entry.activityId);
      if (a) return a.name;
    }
    return entry.activityId;
  };
  const teamName = (tid: string) =>
    teams[tid] ? formatTeamLabel(teams[tid], nicknames.of(tid), { on: nicknames.on, staff: true }) : tid;

  return (
    <section className="page scoring-page">
      <h1>Score</h1>
      {!dataLoaded ? <p className="muted">Loading…</p> : null}
      <p>
        <Link to="/score/settings">Score settings</Link>
      </p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="scoring-status">
          {status}
        </p>
      ) : null}

      <form className="scoring-section" onSubmit={onAdd} aria-labelledby={id + '-add'}>
        <h2 id={id + '-add'}>Add points</h2>

        <label htmlFor={id + '-search'}>Find a team (name or color)</label>
        <input
          id={id + '-search'}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. Blue or Red"
        />
        <p className="scoring-selected" data-testid="selected-team">
          {selectedTeam ? 'Selected team: ' + formatTeamLabel(selectedTeam, nicknames.of(teamId ?? ''), { on: nicknames.on, staff: true }) : 'No team selected'}
        </p>
        <ul className="scoring-team-list" aria-label="Teams">
          {matches.map(({ id: tid, team }) => (
            <li key={tid}>
              <button
                type="button"
                className={'btn scoring-team-btn' + (tid === teamId ? ' is-selected' : '')}
                aria-pressed={tid === teamId}
                onClick={() => setTeamId(tid)}
              >
                <TeamLabel team={team} nickname={nicknames.of(tid)} on={nicknames.on} staff />
              </button>
            </li>
          ))}
        </ul>
        {matches.length === 0 ? <p className="muted">No teams match.</p> : null}

        <label htmlFor={id + '-activity'}>Activity</label>
        <select id={id + '-activity'} value={activityId} onChange={(e) => onPickActivity(e.target.value)}>
          <option value="">Pick an activity</option>
          {scoring.categories.map((c) => (
            <optgroup key={c.id} label={c.name}>
              {c.activities.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.points})
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <label htmlFor={id + '-points'}>Points</label>
        <input
          id={id + '-points'}
          inputMode="decimal"
          value={pointsText}
          onChange={(e) => {
            setPointsText(e.target.value);
            setPointsTouched(true);
          }}
        />

        <label htmlFor={id + '-reason'}>Reason{manual ? ' (required)' : ' (optional)'}</label>
        <input id={id + '-reason'} value={reason} onChange={(e) => setReason(e.target.value)} />

        <button type="submit" className="btn btn-primary" disabled={busy || !dataLoaded}>
          Add points
        </button>
      </form>

      <section className="scoring-section" aria-labelledby={id + '-recent'}>
        <h2 id={id + '-recent'}>Recent entries</h2>
        {recent.length === 0 ? <p className="muted">No score entries yet.</p> : null}
        <ul className="scoring-log" aria-label="Recent entries">
          {recent.map(({ id: entryId, entry }) => {
            const isUndo = !!entry.undoOf;
            const undone = !isUndo && !canUndo(log, entryId);
            return (
              <li key={entryId} className={'scoring-log-row' + (undone || isUndo ? ' is-undone' : '')}>
                <div className="scoring-log-main">
                  <strong>
                    {teamName(entry.teamId)}: {isUndo ? 'undo of ' : ''}
                    {entry.points} pts
                  </strong>
                  <span>{activityName(entry)}</span>
                  <span className="muted">
                    {new Date(entry.at).toLocaleString()} · {entry.byRole}
                    {entry.reason ? ' · ' + entry.reason : ''}
                  </span>
                  {undone ? <span className="scoring-tag">Undone</span> : null}
                  {isUndo ? <span className="scoring-tag">Undo entry</span> : null}
                </div>
                {canUndo(log, entryId) ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={busy || !dataLoaded}
                    aria-label={'Undo ' + entry.points + ' points for ' + teamName(entry.teamId) + ' at ' + new Date(entry.at).toLocaleTimeString()}
                    onClick={() => {
                      setError(null);
                      setStatus(null);
                      setPending({
                        kind: 'undo',
                        entryId,
                        text: 'Undo ' + entry.points + ' points for ' + teamName(entry.teamId) + '?',
                      });
                    }}
                  >
                    Undo
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </section>

      {pending ? (
        <ConfirmDialog
          text={
            pending.kind === 'add'
              ? 'Add ' + pending.points + ' points to ' + pending.teamName + ' for ' + pending.activity.name + '?'
              : pending.text
          }
          busy={busy}
          onConfirm={confirmPending}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </section>
  );
}

function ConfirmDialog({
  text,
  busy,
  onConfirm,
  onCancel,
}: {
  text: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="scoring-dialog-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="scoring-confirm-text" className="scoring-dialog">
        <p id="scoring-confirm-text">{text}</p>
        <div className="scoring-dialog-actions">
          <button type="button" className="btn btn-primary" ref={ref} disabled={busy} onClick={onConfirm}>
            Confirm
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
