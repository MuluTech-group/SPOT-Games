import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { bonusPointsPath, readBonusPoints } from '../bonus-host/bonusData';
import type { ScoringCategory, ScoringSettings, TimerSettings } from '../../lib/domain/types';
import {
  addActivity,
  addCategory,
  addTimer,
  normalizeScoring,
  normalizeTimers,
  renameCategory,
  scoringSettingsPath,
  timerSettingsPath,
  updateActivity,
  updateTimer,
  useScoringSettings,
  useTimerSettings,
  type EditResult,
} from './scoringData';
import { DEFAULT_FEUD_RANK_POINTS, feudRankPointsPath, readRankPoints } from '../family-feud-host/feudData';
import { eventPath } from '../../lib/db/event';
import { readEarlyArrival, readSpeedBonus } from '../../lib/domain/bonusPoints';
import { defaultChanges, loadDefaultPoints, missingDefaults, type PointSettings } from './defaultValues';
import './scoring.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

/** Score settings page (/score/settings), behind the staff PIN. */
export default function Page({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Score settings" db={db} eventId={eventId}>
      <ScoreSettings db={db} eventId={eventId} />
    </PinGate>
  );
}

function errText(e: unknown): string {
  return 'Could not save: ' + (e instanceof Error ? e.message : String(e));
}

function ScoreSettings({ db, eventId }: { db: Db; eventId: string }) {
  const { scoring, loaded } = useScoringSettings(db, eventId);
  return (
    <section className="page scoring-page">
      <h1>Score settings</h1>
      <p>
        <Link to="/score">Back to scoring</Link>
      </p>
      {!loaded ? <p className="muted">Loading…</p> : null}
      <ScoringSection db={db} eventId={eventId} scoring={scoring} />
      <TimersSection db={db} eventId={eventId} />
      <FeudPointsSection db={db} eventId={eventId} />
      <BonusPointsSection db={db} eventId={eventId} />
      <DefaultPointsSection db={db} eventId={eventId} />
    </section>
  );
}

function ScoringSection({ db, eventId, scoring }: { db: Db; eventId: string; scoring: ScoringSettings }) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const [newCategory, setNewCategory] = useState('');

  /** Applies an edit to the latest stored scoring settings inside a transaction. */
  async function edit(fn: (current: ScoringSettings) => EditResult<ScoringSettings>): Promise<boolean> {
    let failure: string | null = null;
    try {
      await db.runTransaction<Partial<ScoringSettings>>(scoringSettingsPath(eventId), (current) => {
        const result = fn(normalizeScoring(current));
        if (!result.ok) {
          failure = result.error;
          return undefined;
        }
        failure = null;
        return result.value;
      });
      setError(failure);
      return failure === null;
    } catch (e) {
      setError(errText(e));
      return false;
    }
  }

  async function onAddCategory(event: FormEvent) {
    event.preventDefault();
    if (await edit((s) => addCategory(s, newCategory))) setNewCategory('');
  }

  return (
    <section className="scoring-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Categories and activities</h2>
      <p className="muted">Changing points only affects new entries. Past entries keep the points they were given.</p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      {scoring.categories.map((category) => (
        <CategoryEditor key={category.id} category={category} edit={edit} />
      ))}
      <form className="scoring-inline-form" onSubmit={onAddCategory}>
        <label htmlFor={id + '-new-cat'}>New category name</label>
        <input id={id + '-new-cat'} value={newCategory} onChange={(e) => setNewCategory(e.target.value)} />
        <button type="submit" className="btn">
          Add category
        </button>
      </form>
    </section>
  );
}

function CategoryEditor({
  category,
  edit,
}: {
  category: ScoringCategory;
  edit: (fn: (current: ScoringSettings) => EditResult<ScoringSettings>) => Promise<boolean>;
}) {
  const id = useId();
  const [catName, setCatName] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newPoints, setNewPoints] = useState('0');

  async function onRename(event: FormEvent) {
    event.preventDefault();
    if (catName !== null && (await edit((s) => renameCategory(s, category.id, catName)))) setCatName(null);
  }

  async function onAddActivity(event: FormEvent) {
    event.preventDefault();
    if (await edit((s) => addActivity(s, category.id, newName, newPoints))) {
      setNewName('');
      setNewPoints('0');
    }
  }

  return (
    <div className="scoring-category">
      <div className="scoring-category-head">
        <h3>{category.name}</h3>
        {catName === null ? (
          <button type="button" className="btn" onClick={() => setCatName(category.name)} aria-label={'Rename category ' + category.name}>
            Rename
          </button>
        ) : null}
      </div>
      {catName !== null ? (
        <form className="scoring-inline-form" onSubmit={onRename}>
          <label htmlFor={id + '-cat'}>Category name</label>
          <input id={id + '-cat'} value={catName} onChange={(e) => setCatName(e.target.value)} />
          <button type="submit" className="btn btn-primary">
            Save
          </button>
          <button type="button" className="btn" onClick={() => setCatName(null)}>
            Cancel
          </button>
        </form>
      ) : null}
      <ul className="scoring-activity-list" aria-label={category.name + ' activities'}>
        {category.activities.map((activity) => (
          <ActivityRow key={activity.id} activity={activity} edit={edit} />
        ))}
      </ul>
      <form className="scoring-inline-form" onSubmit={onAddActivity}>
        <label htmlFor={id + '-act'}>New activity in {category.name}</label>
        <input id={id + '-act'} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <label htmlFor={id + '-pts'}>Points for new activity in {category.name}</label>
        <input
          id={id + '-pts'}
          className="scoring-points-input"
          inputMode="decimal"
          value={newPoints}
          onChange={(e) => setNewPoints(e.target.value)}
        />
        <button type="submit" className="btn">
          Add activity
        </button>
      </form>
    </div>
  );
}

function ActivityRow({
  activity,
  edit,
}: {
  activity: { id: string; name: string; points: number };
  edit: (fn: (current: ScoringSettings) => EditResult<ScoringSettings>) => Promise<boolean>;
}) {
  const id = useId();
  const [name, setName] = useState(activity.name);
  const [points, setPoints] = useState(String(activity.points));
  const [seen, setSeen] = useState({ name: activity.name, points: activity.points });

  // Follow live changes from other devices unless... keep local edits in sync with stored values.
  if (seen.name !== activity.name || seen.points !== activity.points) {
    setSeen({ name: activity.name, points: activity.points });
    setName(activity.name);
    setPoints(String(activity.points));
  }

  const dirty = name !== activity.name || points !== String(activity.points);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await edit((s) => updateActivity(s, activity.id, name, points));
  }

  return (
    <li className="scoring-activity-row">
      <form className="scoring-inline-form" onSubmit={onSave}>
        <label htmlFor={id + '-name'} className="sr-only">
          Name of {activity.name}
        </label>
        <input id={id + '-name'} value={name} onChange={(e) => setName(e.target.value)} aria-label={'Name of ' + activity.name} />
        <label htmlFor={id + '-pts'} className="sr-only">
          Points for {activity.name}
        </label>
        <input
          id={id + '-pts'}
          className="scoring-points-input"
          inputMode="decimal"
          value={points}
          onChange={(e) => setPoints(e.target.value)}
          aria-label={'Points for ' + activity.name}
        />
        <button type="submit" className="btn" disabled={!dirty} aria-label={'Save ' + activity.name}>
          Save
        </button>
      </form>
    </li>
  );
}

function FeudPointsSection({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const path = feudRankPointsPath(eventId);
  const [stored, setStored] = useState<unknown>(null);
  const points = readRankPoints(stored);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => db.subscribe<unknown>(path, (v) => setStored(v)), [db, path]);
  const values = draft ?? points.map(String);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    const parsed = values.map((v) => Number(v.trim()));
    if (parsed.some((n, i) => values[i].trim() === '' || !Number.isFinite(n) || n < 0)) {
      setError('Enter every rank as a number, 0 or more.');
      return;
    }
    try {
      await db.set(path, parsed);
      setDraft(null);
      setError(null);
      setSaved(true);
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <section className="scoring-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Family Feud points by rank</h2>
      <p className="muted">
        Points for each survey answer by its rank (default {DEFAULT_FEUD_RANK_POINTS.join(', ')}), times the question
        multiplier. The Family Feud timer is in the Timers list above.
      </p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      {saved && !draft ? <p role="status">Saved.</p> : null}
      <form className="scoring-inline-form" onSubmit={onSave}>
        {values.map((v, i) => (
          <label key={i}>
            Rank {i + 1}
            <input
              className="scoring-points-input"
              inputMode="decimal"
              aria-label={'Family Feud points for rank ' + (i + 1)}
              value={v}
              onChange={(e) => {
                const next = values.map((x, j) => (j === i ? e.target.value : x));
                setDraft(next);
                setSaved(false);
              }}
            />
          </label>
        ))}
        <button type="submit" className="btn" disabled={draft === null}>
          Save Family Feud points
        </button>
      </form>
    </section>
  );
}

const BONUS_FIELDS: { label: string; whole?: boolean }[] = [
  { label: 'Speed bonus for the fastest correct team' },
  { label: 'Speed bonus for the second team' },
  { label: 'Speed bonus for the third team' },
  { label: 'Early arrival: teams in the first group', whole: true },
  { label: 'Early arrival: points for the first group' },
  { label: 'Early arrival: teams in the next group', whole: true },
  { label: 'Early arrival: points for the next group' },
  { label: 'Early arrival: points for the other teams' },
  { label: 'Bonus round: points for a right answer' },
  { label: 'Bonus round: points off for a wrong answer' },
];

function BonusPointsSection({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const [speed, setSpeed] = useState<unknown>(null);
  const [early, setEarly] = useState<unknown>(null);
  const [bonus, setBonus] = useState<unknown>(null);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => db.subscribe<unknown>(bonusPointsPath(eventId), (v) => setBonus(v)), [db, eventId]);
  useEffect(() => db.subscribe<unknown>(eventPath('settings/speedBonus', eventId), (v) => setSpeed(v)), [db, eventId]);
  useEffect(() => db.subscribe<unknown>(eventPath('settings/earlyArrival', eventId), (v) => setEarly(v)), [db, eventId]);
  const e = readEarlyArrival(early);
  const b = readBonusPoints(bonus);
  const stored = [...readSpeedBonus(speed), e.firstTeams, e.firstPoints, e.nextTeams, e.nextPoints, e.restPoints, b.right, b.wrong];
  const values = draft ?? stored.map(String);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    const n = values.map((v) => (v.trim() === '' ? NaN : Number(v.trim())));
    if (n.some((x, i) => !Number.isFinite(x) || x < 0 || (BONUS_FIELDS[i].whole && !Number.isInteger(x)))) {
      setError('Enter every value as a number, 0 or more. Numbers of teams must be whole.');
      return;
    }
    try {
      await db.update(eventPath('settings', eventId), {
        speedBonus: n.slice(0, 3),
        earlyArrival: { firstTeams: n[3], firstPoints: n[4], nextTeams: n[5], nextPoints: n[6], restPoints: n[7] },
        bonusPoints: { right: n[8], wrong: n[9] },
      });
      setDraft(null);
      setError(null);
      setSaved(true);
    } catch (err) {
      setError(errText(err));
    }
  }

  return (
    <section className="scoring-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Speed bonus, early arrival and bonus round</h2>
      <p className="muted">
        The speed bonus is for Emoji and Family Feud. Early arrival points follow the order in which teams get their first member.
        The bonus round only breaks ties: its points are never added to a team's total.
      </p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      {saved && !draft ? <p role="status">Saved.</p> : null}
      <form className="scoring-inline-form" onSubmit={onSave}>
        {BONUS_FIELDS.map((field, i) => (
          <label key={field.label}>
            {field.label}
            <input
              className="scoring-points-input"
              inputMode="decimal"
              value={values[i]}
              onChange={(ev) => {
                setDraft(values.map((x, j) => (j === i ? ev.target.value : x)));
                setSaved(false);
              }}
            />
          </label>
        ))}
        <button type="submit" className="btn" disabled={draft === null}>
          Save bonus points
        </button>
      </form>
    </section>
  );
}

function DefaultPointsSection({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const [changes, setChanges] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onCheck() {
    setMessage(null);
    setError(null);
    try {
      const stored = await db.get<PointSettings>(eventPath('settings', eventId));
      const lines = [...missingDefaults(stored), ...defaultChanges(stored)];
      if (lines.length === 0) setMessage('This event already has the default points and timers.');
      setChanges(lines.length === 0 ? null : lines);
    } catch (e) {
      setError(errText(e));
    }
  }

  async function onLoad() {
    try {
      await loadDefaultPoints(db, eventId);
      setChanges(null);
      setError(null);
      setMessage('Default points and timers loaded.');
    } catch (e) {
      setError(errText(e));
    }
  }

  return (
    <section className="scoring-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Default points and timers</h2>
      <p className="muted">
        An event keeps its saved values when the app gets new defaults. This replaces points and timers only. The PIN,
        colors, event name, team size and points already given stay as they are.
      </p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {changes === null ? (
        <button type="button" className="btn" onClick={onCheck}>
          Load the new default points and timers
        </button>
      ) : (
        <div role="group" aria-label="Confirm loading the defaults">
          <p>This will change:</p>
          <ul>
            {changes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <button type="button" className="btn btn-primary" onClick={onLoad}>
            Yes, load them
          </button>{' '}
          <button type="button" className="btn" onClick={() => setChanges(null)}>
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}

function TimersSection({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const { timers } = useTimerSettings(db, eventId);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newSeconds, setNewSeconds] = useState('');

  async function edit(fn: (current: TimerSettings) => EditResult<TimerSettings>): Promise<boolean> {
    let failure: string | null = null;
    try {
      await db.runTransaction<Partial<TimerSettings>>(timerSettingsPath(eventId), (current) => {
        const result = fn(normalizeTimers(current));
        if (!result.ok) {
          failure = result.error;
          return undefined;
        }
        failure = null;
        return result.value;
      });
      setError(failure);
      return failure === null;
    } catch (e) {
      setError(errText(e));
      return false;
    }
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (await edit((t) => addTimer(t, newName, newSeconds))) {
      setNewName('');
      setNewSeconds('');
    }
  }

  return (
    <section className="scoring-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Timers</h2>
      <p className="muted">Timer lengths in seconds, used by the game screens.</p>
      {error ? (
        <p role="alert" className="scoring-error">
          {error}
        </p>
      ) : null}
      <ul className="scoring-activity-list" aria-label="Timers">
        {timers.timers.map((timer) => (
          <TimerRow key={timer.id} timer={timer} edit={edit} />
        ))}
      </ul>
      <form className="scoring-inline-form" onSubmit={onAdd}>
        <label htmlFor={id + '-name'}>New timer name</label>
        <input id={id + '-name'} value={newName} onChange={(e) => setNewName(e.target.value)} />
        <label htmlFor={id + '-sec'}>Seconds for new timer</label>
        <input
          id={id + '-sec'}
          className="scoring-points-input"
          inputMode="numeric"
          value={newSeconds}
          onChange={(e) => setNewSeconds(e.target.value)}
        />
        <button type="submit" className="btn">
          Add timer
        </button>
      </form>
    </section>
  );
}

function TimerRow({
  timer,
  edit,
}: {
  timer: { id: string; name: string; seconds: number };
  edit: (fn: (current: TimerSettings) => EditResult<TimerSettings>) => Promise<boolean>;
}) {
  const id = useId();
  const [name, setName] = useState(timer.name);
  const [seconds, setSeconds] = useState(String(timer.seconds));
  const [seen, setSeen] = useState({ name: timer.name, seconds: timer.seconds });
  if (seen.name !== timer.name || seen.seconds !== timer.seconds) {
    setSeen({ name: timer.name, seconds: timer.seconds });
    setName(timer.name);
    setSeconds(String(timer.seconds));
  }
  const dirty = name !== timer.name || seconds !== String(timer.seconds);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    await edit((t) => updateTimer(t, timer.id, name, seconds));
  }

  return (
    <li className="scoring-activity-row">
      <form className="scoring-inline-form" onSubmit={onSave}>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label={'Name of timer ' + timer.name} />
        <input
          id={id + '-sec'}
          className="scoring-points-input"
          inputMode="numeric"
          value={seconds}
          onChange={(e) => setSeconds(e.target.value)}
          aria-label={'Seconds for timer ' + timer.name}
        />
        <button type="submit" className="btn" disabled={!dirty} aria-label={'Save timer ' + timer.name}>
          Save
        </button>
      </form>
    </li>
  );
}
