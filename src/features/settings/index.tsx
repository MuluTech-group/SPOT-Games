import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { db as appDb, EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import type { Settings, TeamColor } from '../../lib/domain/types';
import { OWNER_CHANGES_PIN_MESSAGE, PinGate } from '../auth/PinGate';
import { readPacketCount } from '../../lib/domain/teams';
import { isStaffMode } from '../../lib/db/staffAuth';
import { MIN_PIN_LENGTH, hashPin, isValidPin, markUnlocked, verifyPin } from '../auth/pin';
import { normalizeSettings, settingsPath, useSettings, useTeams } from '../auth/settingsStore';
import {
  addColor,
  deleteBlockedReason,
  deleteColor,
  renameColor,
  reorderColor,
  setPacketCount,
  setTeamSize,
  type ReducerResult,
} from './reducers';
import '../auth/auth.css';
import { Icon } from '../../components/Icon';
import { ComebackSwitch } from '../family-feud-host/ComebackSwitch';
import './settings.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

/** Settings page (/settings), behind the staff PIN. */
export default function SettingsPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  return (
    <PinGate title="Settings" db={db} eventId={eventId}>
      <SettingsContent db={db} eventId={eventId} />
    </PinGate>
  );
}

function SettingsContent({ db, eventId }: { db: Db; eventId: string }) {
  const { settings } = useSettings(db, eventId);
  const teams = useTeams(db, eventId);

  if (!settings) {
    return (
      <section className="page">
        <h1>Settings</h1>
        <p className="muted">Loading…</p>
      </section>
    );
  }

  return (
    <section className="page settings-page">
      <h1>Settings</h1>
      <Link className="settings-event-link" to="/settings/event">
        <Icon name="sliders" size={20} />
        <span>Event tools: name, start fresh, archive</span>
        <Icon name="chevron" size={18} />
      </Link>
      <TeamColorsSection db={db} eventId={eventId} settings={settings} teams={teams} />
      <NumberSection
        db={db}
        eventId={eventId}
        title="Team size"
        hint="Soft cap: a team at or above this size is marked full but can still take guests."
        current={settings.teamSize}
        reducer={setTeamSize}
      />
      <NumberSection
        db={db}
        eventId={eventId}
        title="Number of packets"
        hint="How many sealed verse packets there are. Each team's leader draws one at check-in."
        current={readPacketCount(settings.packetCount)}
        reducer={setPacketCount}
      />
      <VerseReferenceSection db={db} eventId={eventId} required={settings.verseReferenceRequired !== false} />
      <section className="settings-section" aria-labelledby="comeback-title">
        <h2 id="comeback-title">Comeback questions</h2>
        <ComebackSwitch db={db} eventId={eventId} settings={settings} />
      </section>
      {isStaffMode() ? (
        <section className="settings-section" aria-labelledby="staff-pin-owner-title">
          <h2 id="staff-pin-owner-title">Staff PIN</h2>
          <p className="muted">{OWNER_CHANGES_PIN_MESSAGE}</p>
        </section>
      ) : (
        <ChangePinSection db={db} eventId={eventId} />
      )}
    </section>
  );
}

function VerseReferenceSection({ db, eventId, required }: { db: Db; eventId: string; required: boolean }) {
  const [error, setError] = useState<string | null>(null);

  async function save(value: boolean) {
    try {
      setError(await applyReducer(db, eventId, (s) => ({ ok: true, settings: { ...s, verseReferenceRequired: value } })));
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <section className="settings-section" aria-labelledby="verse-reference-title">
      <h2 id="verse-reference-title">Unscramble the verse</h2>
      <label className="settings-check">
        <input type="checkbox" role="switch" checked={required} onChange={(e) => void save(e.target.checked)} />
        The reference must be right too
      </label>
      <p className="muted">When this is off, the words alone decide. Change it before Game 1 starts.</p>
      {error ? <p role="alert" className="pin-error">{error}</p> : null}
    </section>
  );
}

/** Applies a reducer to the latest settings inside a transaction and writes the result. */
async function applyReducer(
  db: Db,
  eventId: string,
  reducer: (current: Settings) => ReducerResult,
): Promise<string | null> {
  let error: string | null = null;
  await db.runTransaction<Partial<Settings>>(settingsPath(eventId), (current) => {
    const result = reducer(normalizeSettings(current));
    if (!result.ok) {
      error = result.error;
      return undefined;
    }
    error = null;
    return result.settings;
  });
  return error;
}

function TeamColorsSection({
  db,
  eventId,
  settings,
  teams,
}: {
  db: Db;
  eventId: string;
  settings: Settings;
  teams: ReturnType<typeof useTeams>;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [hex, setHex] = useState('#7c3aed');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  async function run(reducer: (current: Settings) => ReducerResult): Promise<boolean> {
    try {
      const err = await applyReducer(db, eventId, reducer);
      setError(err);
      return err === null;
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
      return false;
    }
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (await run((current) => addColor(current, { name, hex }))) {
      setName('');
    }
  }

  async function onRename(event: FormEvent, colorId: string) {
    event.preventDefault();
    if (await run((current) => renameColor(current, colorId, editName))) {
      setEditingId(null);
    }
  }

  return (
    <section className="settings-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Team colors</h2>
      {error ? (
        <p role="alert" className="pin-error">
          {error}
        </p>
      ) : null}
      <ul className="color-list">
        {settings.teamColors.map((color: TeamColor, index: number) => {
          const blocked = deleteBlockedReason(color.id, teams);
          const reasonId = id + '-reason-' + color.id;
          return (
            <li key={color.id} className="color-row">
              <span className="color-swatch" style={{ background: color.hex }} aria-hidden="true" />
              <div className="color-main">
                {editingId === color.id ? (
                  <form className="color-rename" onSubmit={(e) => onRename(e, color.id)}>
                    <label className="sr-only" htmlFor={id + '-rename-' + color.id}>
                      New name for {color.name}
                    </label>
                    <input
                      id={id + '-rename-' + color.id}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      autoFocus
                    />
                    <button type="submit" className="btn">
                      Save
                    </button>
                    <button type="button" className="btn" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <span className="color-name">
                    {color.name} <span className="muted">{color.hex}</span>
                  </span>
                )}
                {blocked ? (
                  <span id={reasonId} className="color-reason muted">
                    {blocked}
                  </span>
                ) : null}
              </div>
              <div className="color-actions">
                <button
                  type="button"
                  className="btn"
                  aria-label={'Move ' + color.name + ' up'}
                  disabled={index === 0}
                  onClick={() => run((current) => reorderColor(current, color.id, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-label={'Move ' + color.name + ' down'}
                  disabled={index === settings.teamColors.length - 1}
                  onClick={() => run((current) => reorderColor(current, color.id, 1))}
                >
                  ↓
                </button>
                {editingId === color.id ? null : (
                  <button
                    type="button"
                    className="btn"
                    aria-label={'Rename ' + color.name}
                    onClick={() => {
                      setEditingId(color.id);
                      setEditName(color.name);
                    }}
                  >
                    Rename
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger"
                  aria-label={'Delete ' + color.name}
                  disabled={blocked !== null}
                  aria-describedby={blocked ? reasonId : undefined}
                  title={blocked ?? undefined}
                  onClick={() => run((current) => deleteColor(current, color.id, teams))}
                >
                  Delete
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <form className="color-add" onSubmit={onAdd}>
        <h3>Add a color</h3>
        <label htmlFor={id + '-name'}>Name</label>
        <input id={id + '-name'} value={name} onChange={(e) => setName(e.target.value)} />
        <label htmlFor={id + '-hex'}>Hex</label>
        <div className="color-hex-inputs">
          <input
            type="color"
            aria-label="Pick a color"
            value={/^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#000000'}
            onChange={(e) => setHex(e.target.value)}
          />
          <input id={id + '-hex'} value={hex} onChange={(e) => setHex(e.target.value)} placeholder="#1d4ed8" />
        </div>
        <button type="submit" className="btn btn-primary">
          Add color
        </button>
      </form>
    </section>
  );
}

/** A setting that is one whole number, with its own save button. */
function NumberSection({
  db,
  eventId,
  title,
  hint,
  current,
  reducer,
}: {
  db: Db;
  eventId: string;
  title: string;
  hint: string;
  current: number;
  reducer: (settings: Settings, value: number) => ReducerResult;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const value = draft ?? String(current);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const parsed = value.trim() === '' ? NaN : Number(value);
    try {
      const err = await applyReducer(db, eventId, (latest) => reducer(latest, parsed));
      setError(err);
      if (err === null) {
        setDraft(null);
        setSaved(true);
      }
    } catch (e) {
      setError('Could not save: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <section className="settings-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>{title}</h2>
      <p className="muted">{hint}</p>
      <form className="team-size-form" onSubmit={onSubmit} noValidate>
        <label htmlFor={id + '-size'}>{title}</label>
        <input
          id={id + '-size'}
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={value}
          onChange={(e) => {
            setDraft(e.target.value);
            setSaved(false);
          }}
        />
        <button type="submit" className="btn btn-primary">
          Save {title.toLowerCase()}
        </button>
      </form>
      {error ? (
        <p role="alert" className="pin-error">
          {error}
        </p>
      ) : null}
      {saved ? <p role="status">{title} saved.</p> : null}
    </section>
  );
}

function ChangePinSection({ db, eventId }: { db: Db; eventId: string }) {
  const id = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    if (!isValidPin(next)) {
      setError('The new PIN must be at least ' + MIN_PIN_LENGTH + ' digits.');
      return;
    }
    if (next !== confirm) {
      setError('The two new PINs do not match.');
      return;
    }
    try {
      const stored = await db.get<Partial<Settings>>(settingsPath(eventId));
      if (!(await verifyPin(current, stored?.staffPinHash))) {
        setError('The current PIN is wrong.');
        return;
      }
      const hash = await hashPin(next);
      // Keep this session unlocked with the new PIN. Mark it before the write:
      // the write notifies the settings subscribers, and the gate re-renders
      // with the new hash right away. If the session still held the old hash at
      // that moment, the gate would lock.
      markUnlocked(hash);
      try {
        await db.update(settingsPath(eventId), { staffPinHash: hash });
      } catch (writeError) {
        // The write failed, so the old PIN is still stored: restore this session's unlock.
        if (stored?.staffPinHash) markUnlocked(stored.staffPinHash);
        throw writeError;
      }
      setCurrent('');
      setNext('');
      setConfirm('');
      setError(null);
      setSaved(true);
    } catch (e) {
      setError('Could not change the PIN: ' + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <section className="settings-section" aria-labelledby={id + '-title'}>
      <h2 id={id + '-title'}>Change PIN</h2>
      <form className="pin-form" onSubmit={onSubmit}>
        <label htmlFor={id + '-current'}>Current PIN</label>
        <input
          id={id + '-current'}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
        />
        <label htmlFor={id + '-new'}>New PIN</label>
        <input
          id={id + '-new'}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <label htmlFor={id + '-confirm'}>Confirm new PIN</label>
        <input
          id={id + '-confirm'}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        {error ? (
          <p role="alert" className="pin-error">
            {error}
          </p>
        ) : null}
        {saved ? <p role="status">PIN changed.</p> : null}
        <button type="submit" className="btn btn-primary">
          Change PIN
        </button>
      </form>
    </section>
  );
}
