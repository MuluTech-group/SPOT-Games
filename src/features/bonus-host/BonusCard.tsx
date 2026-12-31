import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import type { Db } from '../../lib/db/types';
import { useDbValue } from '../board/useBoard';
import { placeName, winnersPublicPath, normalizePublic } from '../winners/winnersData';
import { TieList } from './TieList';
import { bonusGamePath, readBonusState } from './bonusData';
import { callNewTie, openBonusRound, skipBonusRound, undoSkip, type ActionResult } from './bonusGame';
import { useOpenTies } from './useTies';
import './bonus-host.css';

/**
 * "Tie for a top 5 place", or top 3 (#209). Comes up by itself on the host pages when Family Feud ends with
 * a tie, and goes away when there is none. Without a tie it shows nothing.
 */
export function BonusCard({ db, eventId }: { db: Db; eventId: string }) {
  const state = readBonusState(useDbValue<unknown>(db, bonusGamePath(eventId)).value);
  const winners = normalizePublic(useDbValue<object>(db, winnersPublicPath(eventId)).value);
  const { ties, teams, places } = useOpenTies(db, eventId);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const newTie = state.status === 'done' && !state.practice && ties.length > 0;
  const running = state.status === 'running' && !state.practice;
  const offered = state.status === 'offered' && !state.practice;
  const skipped = state.status === 'skipped' && ties.length > 0 && winners.step === 'idle';
  if (!offered && !running && !skipped && !newTie) return null;

  const run = async (action: () => Promise<ActionResult>, then?: () => void) => {
    setBusy(true);
    try {
      const r = await action();
      setMessage(r.message);
      if (r.ok) then?.();
    } catch {
      setMessage('Could not save. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  const step = { phase: 'offered' as const, roundId: state.roundId };
  const open = () => navigate('/host/bonus');

  return (
    <section className="bonus-card" aria-labelledby="bonus-card-title" data-testid="bonus-card" data-status={state.status}>
      <h2 id="bonus-card-title">
        <Icon name="bolt" size={22} />{' '}
        {running ? 'The bonus round is running' : skipped ? 'Bonus round skipped' : 'Tie for a top ' + places + ' place'}
      </h2>
      {running ? null : <TieList db={db} eventId={eventId} ties={ties} teams={teams} />}
      {skipped ? <p>These teams share {ties.map((t) => placeName(t.place)).join(' and ')}.</p> : null}
      {newTie ? <p>These teams are tied now, after the bonus round was played.</p> : null}
      <div className="bonus-buttons">
        {offered ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => (state.onScreen ? open() : run(() => openBonusRound(db, eventId, db.now(), step), open))}
            >
              Open bonus round
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => skipBonusRound(db, eventId, db.now(), step))}>
              Skip
            </button>
          </>
        ) : null}
        {running ? (
          <button type="button" className="btn btn-primary" onClick={open}>
            Go to the bonus round
          </button>
        ) : null}
        {skipped ? (
          <button type="button" className="btn" disabled={busy} onClick={() => run(() => undoSkip(db, eventId))}>
            Undo skip
          </button>
        ) : null}
        {newTie ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => run(() => callNewTie(db, eventId), open)}>
            Call these teams
          </button>
        ) : null}
      </div>
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
