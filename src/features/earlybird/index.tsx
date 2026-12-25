import { useId, useRef, useState } from 'react';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { Guest, Team } from '../../lib/domain/types';
import { useDbValue, useScoringSettings } from '../scoring/scoringData';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import {
  addGatheringPoints,
  applyEarlyBird,
  computeEarlyBirdPreview,
  earlyBirdSettingsPath,
  gatheringActivities,
  isoToLocalInput,
  localInputToIso,
  normalizeEarlyBird,
  recentPageEntries,
  saveEarlyBirdSettings,
  undoPageEntry,
  type EarlyBirdSettings,
  type MapOf,
  type PreviewRow,
  type ScoreLogMap,
} from './earlybirdData';
import './earlybird.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

/** Early-bird and gathering points page (/earlybird), behind the staff PIN. Separate from /checkin and /score. */
export default function Page({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Early-bird" db={db} eventId={eventId}>
      <EarlyBirdContent db={db} eventId={eventId} />
    </PinGate>
  );
}

const RECENT_LIMIT = 20;

function EarlyBirdContent({ db, eventId }: { db: Db; eventId: string }) {
  const nicknames = useNicknames(db, eventId);
  const id = useId();
  const { scoring } = useScoringSettings(db, eventId);
  const teams = useDbValue<MapOf<Team>>(db, eventPath('teams', eventId)).value ?? {};
  const guests = useDbValue<MapOf<Guest>>(db, eventPath('guests', eventId)).value ?? {};
  const log = useDbValue<ScoreLogMap>(db, eventPath('scoreLog', eventId)).value ?? {};
  const rawSettings = useDbValue<Partial<EarlyBirdSettings>>(db, earlyBirdSettingsPath(eventId));
  const settings = normalizeEarlyBird(rawSettings.value, eventId);

  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Settings form: follows stored settings until staff edit a field.
  const storedCutoff = isoToLocalInput(settings.cutoffTime);
  const storedPpg = String(settings.pointsPerGuest);
  const [cutoffText, setCutoffText] = useState<string | null>(null);
  const [ppgText, setPpgText] = useState<string | null>(null);
  const cutoffValue = cutoffText ?? storedCutoff;
  const ppgValue = ppgText ?? storedPpg;

  async function onSaveSettings() {
    setError(null);
    setStatus(null);
    const iso = localInputToIso(cutoffValue);
    if (!iso) return setError('Enter a valid cutoff date and time.');
    const ppg = Number(ppgValue);
    if (ppgValue.trim() === '' || !Number.isFinite(ppg) || ppg < 0) return setError('Points per guest must be zero or more.');
    setBusy(true);
    try {
      await saveEarlyBirdSettings(db, { cutoffTime: iso, pointsPerGuest: ppg }, eventId);
      setCutoffText(null);
      setPpgText(null);
      setPreview(null);
      setStatus('Early-bird settings saved.');
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }

  // Early-bird preview / confirm
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);

  function onCalculate() {
    setError(null);
    setStatus(null);
    setPreview(computeEarlyBirdPreview(teams, guests, settings));
  }

  async function onConfirmCalc() {
    setBusy(true);
    setError(null);
    try {
      const result = await applyEarlyBird(db, eventId);
      setPreview(null);
      setStatus(
        'Early-bird points written for ' + result.writtenIds.length + ' team(s)' +
          (result.undoneIds.length ? '; ' + result.undoneIds.length + ' earlier calculated entr' + (result.undoneIds.length === 1 ? 'y' : 'ies') + ' undone.' : '.'),
      );
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }

  // Gathering activities
  const gathering = gatheringActivities(scoring.categories);
  const [teamId, setTeamId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [pointsText, setPointsText] = useState('');
  const [pointsTouched, setPointsTouched] = useState(false);
  const activity = gathering?.activities.find((a) => a.id === activityId);
  const defaultPoints = activity ? String(activity.points) : '';
  const [seenDefault, setSeenDefault] = useState('');
  if (seenDefault !== defaultPoints + '|' + activityId) {
    setSeenDefault(defaultPoints + '|' + activityId);
    if (!pointsTouched || seenDefault.split('|')[1] !== activityId) {
      setPointsText(defaultPoints);
      setPointsTouched(false);
    }
  }

  const teamList = Object.entries(teams).sort(([, a], [, b]) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const teamName = (tid: string) =>
    teams[tid] ? formatTeamLabel(teams[tid], nicknames.of(tid), { on: nicknames.on, staff: true }) : tid;
  const activityName = (aid: string) => scoring.categories.flatMap((c) => c.activities).find((a) => a.id === aid)?.name ?? aid;

  // Synchronous submit lock: busy is state, so it cannot stop a second tap that
  // lands before the next render. After a successful add the team is reset, so a
  // later tap cannot repeat the same entry until staff pick a team again.
  const addLock = useRef(false);

  async function onAddPoints() {
    if (addLock.current) return;
    addLock.current = true;
    try {
      await addPointsOnce();
    } finally {
      addLock.current = false;
    }
  }

  async function addPointsOnce() {
    // No team selected (e.g. a repeat tap after a successful add reset the team):
    // show the hint but keep the feedback about what was just added.
    if (!teamId) return setError('Pick a team.');
    setError(null);
    setStatus(null);
    if (!activityId) return setError('Pick an activity.');
    const points = Number(pointsText);
    if (pointsText.trim() === '' || !Number.isFinite(points)) return setError('Enter the points as a number.');
    if (!Number.isInteger(points) || points <= 0) return setError('Points must be a positive whole number.');
    setBusy(true);
    try {
      await addGatheringPoints(db, scoring.categories, { teamId, activityId, points, categoryId: gathering?.category.id }, eventId);
      setStatus('Added ' + points + ' points to ' + teamName(teamId) + ' (' + activityName(activityId) + ').');
      setPointsTouched(false);
      setPointsText(defaultPoints);
      // Re-arm only when staff pick a team again, so a repeat tap cannot duplicate.
      setTeamId('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function onUndo(entryId: string) {
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await undoPageEntry(db, entryId, eventId);
      setStatus('Entry undone.');
    } catch (e) {
      setError('Could not undo: ' + (e instanceof Error ? e.message : String(e)));
    } finally {
      setBusy(false);
    }
  }

  const recent = recentPageEntries(log).slice(0, RECENT_LIMIT);

  return (
    <section className="page earlybird-page">
      <h1>Early-bird and gathering points</h1>
      {error ? (
        <p role="alert" className="earlybird-error">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="earlybird-status">
          {status}
        </p>
      ) : null}

      <section className="earlybird-section" aria-labelledby={id + '-settings'}>
        <h2 id={id + '-settings'}>Early-bird settings</h2>
        <label htmlFor={id + '-cutoff'}>Cutoff (guests checked in before this time are early)</label>
        <input id={id + '-cutoff'} type="datetime-local" value={cutoffValue} onChange={(e) => setCutoffText(e.target.value)} />
        <label htmlFor={id + '-ppg'}>Points per guest</label>
        <input id={id + '-ppg'} inputMode="decimal" value={ppgValue} onChange={(e) => setPpgText(e.target.value)} />
        <button type="button" className="btn" disabled={busy} onClick={onSaveSettings}>
          Save settings
        </button>
      </section>

      <section className="earlybird-section" aria-labelledby={id + '-calc'}>
        <h2 id={id + '-calc'}>Early-bird points</h2>
        <p className="muted">Cutoff: {new Date(settings.cutoffTime).toLocaleString()} · {settings.pointsPerGuest} point(s) per guest</p>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onCalculate}>
          Calculate early-bird points
        </button>
        {preview ? (
          <div className="earlybird-preview">
            <table aria-label="Early-bird preview">
              <thead>
                <tr>
                  <th scope="col">Team</th>
                  <th scope="col">Early guests</th>
                  <th scope="col">Points</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((row) => (
                  <tr key={row.teamId}>
                    <td><TeamLabel team={{ name: row.teamName }} nickname={nicknames.of(row.teamId)} on={nicknames.on} staff /></td>
                    <td>{row.count}</td>
                    <td>{row.points}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted">Confirming replaces earlier calculated early-bird entries (they are undone, not deleted).</p>
            <div className="earlybird-actions">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirmCalc}>
                Confirm
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="earlybird-section" aria-labelledby={id + '-gather'}>
        <h2 id={id + '-gather'}>Gathering activities</h2>
        <label htmlFor={id + '-team'}>Team</label>
        <select id={id + '-team'} value={teamId} onChange={(e) => setTeamId(e.target.value)}>
          <option value="">Pick a team</option>
          {teamList.map(([tid, t]) => (
            <option key={tid} value={tid}>
              {formatTeamLabel(t, nicknames.of(tid), { on: nicknames.on, staff: true })}
            </option>
          ))}
        </select>
        <label htmlFor={id + '-activity'}>Activity</label>
        <select
          id={id + '-activity'}
          value={activityId}
          onChange={(e) => {
            setActivityId(e.target.value);
            setError(null);
          }}
        >
          <option value="">Pick an activity</option>
          {(gathering?.activities ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.points})
            </option>
          ))}
        </select>
        <label htmlFor={id + '-points'}>Points</label>
        <input
          id={id + '-points'}
          type="number"
          min="1"
          step="1"
          inputMode="numeric"
          value={pointsText}
          onChange={(e) => {
            setPointsText(e.target.value);
            setPointsTouched(true);
          }}
        />
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onAddPoints}>
          Add points
        </button>
      </section>

      <section className="earlybird-section" aria-labelledby={id + '-recent'}>
        <h2 id={id + '-recent'}>Recent entries from this page</h2>
        {recent.length === 0 ? <p className="muted">No entries added from this page yet.</p> : null}
        <ul className="earlybird-log" aria-label="Recent entries from this page">
          {recent.map(({ id: entryId, entry }) => (
            <li key={entryId} className={'earlybird-log-row' + (entry.undone ? ' is-undone' : '')}>
              <div>
                <strong>
                  {teamName(entry.teamId)}: {entry.points} pts
                </strong>{' '}
                <span>{activityName(entry.activityId)}</span>{' '}
                <span className="muted">{new Date(entry.at).toLocaleTimeString()}</span>
                {entry.undone ? <span className="earlybird-tag"> Undone</span> : null}
              </div>
              {!entry.undone ? (
                <button type="button" className="btn btn-danger" disabled={busy} aria-label={'Undo ' + entry.points + ' points for ' + teamName(entry.teamId)} onClick={() => onUndo(entryId)}>
                  Undo
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </section>
  );
}
