import { useState } from 'react';
import type { Result } from './questionsData';

/** Runs a change on the question board and shows its message or error. */
export function useMessages() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<Result>): Promise<boolean> {
    setMessage(null);
    setError(null);
    try {
      const r = await action();
      if (r.ok) setMessage(r.message);
      else setError(r.error);
      return r.ok;
    } catch {
      setError('Could not save. Check the connection and try again.');
      return false;
    }
  }
  const view = (
    <>
      {error ? (
        <p role="alert" className="qb-error">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="qb-status">
          {message}
        </p>
      ) : null}
    </>
  );
  return { run, view, setError, setMessage };
}
