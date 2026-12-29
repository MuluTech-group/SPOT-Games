import { useEffect, useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { db as appDb, EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import {
  JOIN_NOT_A_LEADER,
  afterWrongName,
  joinByName,
  readJoinWait,
  teamOfThisPhone,
  writeJoinWait,
} from '../../lib/domain/joinTeam';
import './join.css';

/**
 * /join (#264): a leader who lost the team page types the full name and gets it back. The general QR
 * code on the big screen opens it. It reads the teams only when the button is pressed.
 */
export default function JoinPage({ db = appDb, eventId = EVENT_ID }: { db?: Db; eventId?: string }) {
  const navigate = useNavigate();
  const id = useId();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(() => readJoinWait(eventId));
  const [now, setNow] = useState(() => Date.now());
  const seconds = Math.max(0, Math.ceil((wait.until - now) / 1000));
  const waiting = seconds > 0;

  // The phone that already plays for a team goes back to it by itself.
  useEffect(() => {
    let left = false;
    teamOfThisPhone(db, eventId)
      .then((code) => {
        if (code && !left) navigate('/t/' + code, { replace: true });
      })
      .catch(() => undefined);
    return () => {
      left = true;
    };
  }, [db, eventId, navigate]);

  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [waiting]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || waiting) return;
    if (!name.trim()) {
      setError('Type your full name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await joinByName(db, eventId, name);
      if (result.ok) {
        navigate('/t/' + result.code, { replace: true });
        return;
      }
      setError(result.error);
      if (result.error === JOIN_NOT_A_LEADER) {
        const next = afterWrongName(wait);
        writeJoinWait(eventId, next);
        setNow(Date.now());
        setWait(next);
      }
    } catch {
      setError('Could not open the team page. Check the Wi-Fi and try again.');
    }
    setBusy(false);
  }

  return (
    <section className="page join-page">
      <h1>Team leaders</h1>
      <p>Lost your team page? Sign in with your name.</p>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <label htmlFor={id}>Your full name</label>
        <input
          id={id}
          type="text"
          autoComplete="name"
          autoCapitalize="words"
          spellCheck={false}
          value={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id + '-error' : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
        />
        {error ? (
          <p id={id + '-error'} className="join-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary" disabled={busy || waiting}>
          {busy ? 'Opening…' : 'Open my team'}
        </button>
        {waiting ? <p className="muted" data-testid="join-wait">Try again in {seconds} seconds.</p> : null}
      </form>
    </section>
  );
}
