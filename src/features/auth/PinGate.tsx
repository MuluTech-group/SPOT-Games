import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import {
  MIN_PIN_LENGTH,
  WRONG_PIN_DELAY_MS,
  hashPin,
  isUnlockedFor,
  isValidPin,
  markUnlocked,
  verifyPin,
} from './pin';
import { ensureEventSettings, settingsPath, useSettings } from './settingsStore';
import type { Settings } from '../../lib/domain/types';
import {
  MIN_STAFF_PASSWORD_LENGTH,
  isStaffMode,
  lockStaffDevice,
  removeStoredPinHash,
  signInStaff,
  useStaffSignedIn,
} from '../../lib/db/staffAuth';
import './auth.css';

/** Staff sign-in messages. */
const STAFF_WRONG_PIN_MESSAGE = 'Wrong PIN. Try again.';
const STAFF_NO_CONNECTION_MESSAGE = 'No connection. Try again.';
const STAFF_TOO_MANY_TRIES_MESSAGE = 'Too many tries. Wait a few minutes.';

/** Why a staff sign-in failed: no connection, too many tries, or a wrong PIN. */
function staffSignInFailure(error: unknown): 'network' | 'too-many' | 'wrong' {
  const code = error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
  if (code === 'auth/network-request-failed') return 'network';
  if (code === 'auth/too-many-requests') return 'too-many';
  if (!code && typeof navigator !== 'undefined' && navigator.onLine === false) return 'network';
  return 'wrong';
}

/**
 * True on a projector page: /screen, or any page opened with ?view=screen.
 * The "Lock this device" button is hidden there.
 */
function isProjectorLocation(pathname: string, search: string): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/screen') return true;
  return new URLSearchParams(search).get('view') === 'screen';
}

/** Shown in staff mode where the PIN could be created or changed. */
export const OWNER_CHANGES_PIN_MESSAGE = 'The owner changes the staff PIN in Firebase.';

export interface PinGateProps {
  /** Title of the page behind the gate, shown as the page heading while locked. */
  title: string;
  children: ReactNode;
  /** Buttons of the page that stand beside "Lock this device". */
  actions?: ReactNode;
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
  eventId?: string;
}

/**
 * Staff PIN gate. Renders its children only after the shared staff PIN was
 * entered in this browser session. On first run (no PIN set) it asks staff to
 * set one. The unlocked state is kept in sessionStorage, so it lasts for the
 * browser session and ends when the tab is closed or the PIN changes.
 */
export function PinGate({ title, children, actions, db = appDb, eventId = EVENT_ID }: PinGateProps) {
  const staffMode = isStaffMode();
  // In staff mode the gate does not need the settings (and an anonymous visitor may not write them).
  const { settings, loading, error } = useSettings(staffMode ? NO_SETTINGS_DB : db, eventId);
  const [unlockedHash, setUnlockedHash] = useState<string | null>(null);
  const staffSignedIn = useStaffSignedIn();
  const location = useLocation();
  const projector = isProjectorLocation(location.pathname, location.search);

  // A device that is still signed in from before this change never runs the sign-in form,
  // so remove the old PIN hash here too (only while signed in, so the rules allow it).
  useEffect(() => {
    if (staffMode && staffSignedIn) void removeStoredPinHash();
  }, [staffMode, staffSignedIn]);

  // Every staff page fills in missing event settings, so a new event works from any page (#219).
  // Without staff mode, useSettings above already does it.
  useEffect(() => {
    if (!staffMode || !staffSignedIn) return;
    ensureEventSettings(db, eventId).catch(() => {
      // Not fatal: the next staff page tries again.
    });
  }, [staffMode, staffSignedIn, db, eventId]);

  if (staffMode) {
    if (staffSignedIn) {
      if (projector) return <>{children}</>;
      return (
        <>
          <div className="staff-lock-bar">
            {actions}
            <button type="button" className="btn" onClick={() => void lockStaffDevice()}>
              Lock this device
            </button>
          </div>
          {children}
        </>
      );
    }
    return (
      <section className="page pin-gate">
        <h1>{title}</h1>
        <StaffSignInForm />
      </section>
    );
  }

  if (loading && !settings) {
    return (
      <section className="page pin-gate">
        <h1>{title}</h1>
        <p className="muted">Loading…</p>
      </section>
    );
  }

  if (!settings) {
    return (
      <section className="page pin-gate">
        <h1>{title}</h1>
        <p role="alert" className="pin-error">
          Could not load settings{error ? ': ' + error : ''}.
        </p>
      </section>
    );
  }

  const hash = settings.staffPinHash;
  const unlocked = hash !== '' && (unlockedHash === hash || isUnlockedFor(hash));

  if (unlocked) {
    return (
      <>
        {actions && !projector ? <div className="staff-lock-bar">{actions}</div> : null}
        {children}
      </>
    );
  }

  return (
    <section className="page pin-gate">
      <h1>{title}</h1>
      {hash === '' ? (
        <SetPinForm
          db={db}
          eventId={eventId}
          onUnlocked={(h) => {
            markUnlocked(h);
            setUnlockedHash(h);
          }}
        />
      ) : (
        <EnterPinForm
          storedHash={hash}
          onUnlocked={() => {
            markUnlocked(hash);
            setUnlockedHash(hash);
          }}
        />
      )}
    </section>
  );
}

/** A db stand-in used in staff mode so useSettings neither reads nor writes settings. */
const NO_SETTINGS_DB: Db = {
  get: async () => null,
  set: async () => undefined,
  update: async () => undefined,
  push: async () => '',
  subscribe: () => () => undefined,
  runTransaction: async () => ({ committed: false, value: null }),
  subscribeConnection: (listener) => {
    listener(true);
    return () => undefined;
  },
  now: () => Date.now(),
};

function StaffSignInForm() {
  const id = useId();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (pin.length < MIN_STAFF_PASSWORD_LENGTH) {
      setMessage('The staff PIN must be at least ' + MIN_STAFF_PASSWORD_LENGTH + ' characters.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await signInStaff(pin);
    } catch (error) {
      const failure = staffSignInFailure(error);
      if (failure === 'network') {
        // Keep the typed PIN so staff can try again once the connection is back.
        setMessage(STAFF_NO_CONNECTION_MESSAGE);
      } else if (failure === 'too-many') {
        setPin('');
        setMessage(STAFF_TOO_MANY_TRIES_MESSAGE);
      } else {
        setPin('');
        setMessage(STAFF_WRONG_PIN_MESSAGE);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pin-form" onSubmit={onSubmit} aria-labelledby={id + '-label'}>
      <h2 id={id + '-label'}>Staff PIN</h2>
      <p className="muted">Enter the staff PIN to continue.</p>
      <label htmlFor={id + '-pin'}>PIN</label>
      <input
        id={id + '-pin'}
        type="password"
        autoComplete="off"
        value={pin}
        onChange={(e) => setPin(e.target.value)}
        autoFocus
      />
      {message ? (
        <p role="alert" className="pin-error">
          {message}
        </p>
      ) : null}
      <p className="muted">{OWNER_CHANGES_PIN_MESSAGE}</p>
      <button type="submit" className="btn btn-primary" disabled={busy || pin.length === 0}>
        Unlock
      </button>
    </form>
  );
}

function EnterPinForm({ storedHash, onUnlocked }: { storedHash: string; onUnlocked: () => void }) {
  const id = useId();
  const [pin, setPin] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [checking, setChecking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (waiting || checking) return;
    setChecking(true);
    const ok = await verifyPin(pin, storedHash);
    setChecking(false);
    if (ok) {
      onUnlocked();
      return;
    }
    setPin('');
    setMessage('Wrong PIN. Try again.');
    setWaiting(true);
    timer.current = setTimeout(() => {
      setWaiting(false);
      inputRef.current?.focus();
    }, WRONG_PIN_DELAY_MS);
  }

  return (
    <form className="pin-form" onSubmit={onSubmit} aria-labelledby={id + '-label'}>
      <h2 id={id + '-label'}>Staff PIN</h2>
      <p className="muted">Enter the staff PIN to continue.</p>
      <label htmlFor={id + '-pin'}>PIN</label>
      <input
        ref={inputRef}
        id={id + '-pin'}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        value={pin}
        disabled={waiting}
        onChange={(e) => setPin(e.target.value)}
        autoFocus
      />
      {message ? (
        <p role="alert" className="pin-error">
          {message}
        </p>
      ) : null}
      {waiting ? <p className="muted">Please wait a second before trying again.</p> : null}
      <button type="submit" className="btn btn-primary" disabled={waiting || checking || pin.length === 0}>
        Unlock
      </button>
    </form>
  );
}

function SetPinForm({ db, eventId, onUnlocked }: { db: Db; eventId: string; onUnlocked: (hash: string) => void }) {
  const id = useId();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!isValidPin(pin)) {
      setMessage('The PIN must be at least ' + MIN_PIN_LENGTH + ' digits.');
      return;
    }
    if (pin !== confirm) {
      setMessage('The two PINs do not match.');
      return;
    }
    setSaving(true);
    try {
      const hash = await hashPin(pin);
      // Only set the PIN if nobody else set one in the meantime.
      const result = await db.runTransaction<Partial<Settings>>(settingsPath(eventId), (current) => {
        if (current && typeof current.staffPinHash === 'string' && current.staffPinHash !== '') return undefined;
        return { ...(current ?? {}), staffPinHash: hash };
      });
      if (!result.committed) {
        setMessage('A staff PIN was just set on another device. Enter it to continue.');
        return;
      }
      onUnlocked(hash);
    } catch (err) {
      setMessage('Could not save the PIN: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="pin-form" onSubmit={onSubmit} aria-labelledby={id + '-label'}>
      <h2 id={id + '-label'}>Set the staff PIN</h2>
      <p className="muted">
        No staff PIN is set yet. Choose one with at least {MIN_PIN_LENGTH} digits. Staff will use it on every device.
      </p>
      <label htmlFor={id + '-pin'}>New PIN</label>
      <input
        id={id + '-pin'}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        value={pin}
        onChange={(e) => setPin(e.target.value)}
        autoFocus
      />
      <label htmlFor={id + '-confirm'}>Confirm PIN</label>
      <input
        id={id + '-confirm'}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="[0-9]*"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
      />
      {message ? (
        <p role="alert" className="pin-error">
          {message}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={saving}>
        Save PIN
      </button>
    </form>
  );
}

export default PinGate;
