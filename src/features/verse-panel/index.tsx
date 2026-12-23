import { useEffect, useState, type FormEvent } from 'react';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue } from '../team-page/useDbValue';
import {
  clearVerseDraft,
  latestSubmissionForTeam,
  loadVerseDraft,
  saveVerseDraft,
  submitVerse,
  verseTeamSubmissionsPath,
  type SubmissionMap,
} from './verseData';
import './verse-panel.css';

export { VERSE_GAME_ID } from './verseData';

export interface VersePanelProps extends GamePanelProps {
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
}

function formatPoints(points: number): string {
  return points > 0 ? '+' + points : String(points);
}

/** Leader panel for the scrambled verse game. Shown on the team page while the game is open. */
export default function VersePanel(props: VersePanelProps) {
  return <VersePanelInner key={props.eventId + ':' + props.team.id} {...props} />;
}

function VersePanelInner({ team, eventId, db = appDb }: VersePanelProps) {
  const subs = useDbValue<SubmissionMap>(db, verseTeamSubmissionsPath(team.id, eventId));
  const [reference, setReference] = useState(() => loadVerseDraft(team.id, eventId).reference);
  const [text, setText] = useState(() => loadVerseDraft(team.id, eventId).text);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const latest = latestSubmissionForTeam(subs.value, team.id);
  const canSubmit = !latest || latest.status === 'rejected';

  // Clear the saved draft on the phone once this team's submission is approved.
  useEffect(() => {
    if (latest?.status === 'approved') {
      clearVerseDraft(team.id, eventId);
    }
  }, [latest?.status, team.id, eventId]);

  function onReferenceChange(next: string) {
    setReference(next);
    saveVerseDraft(team.id, { reference: next, text }, eventId);
  }

  function onTextChange(next: string) {
    setText(next);
    saveVerseDraft(team.id, { reference, text: next }, eventId);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await submitVerse(db, { teamId: team.id, reference, text, eventId });
      if (!result.ok) setError(result.error);
    } catch (err) {
      setError('Could not submit: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="game-panel verse-panel" data-testid="verse-panel">
      <h3>Scrambled verse</h3>

      {latest?.status === 'pending' ? (
        <p role="status" className="verse-status verse-pending" data-testid="verse-pending">
          Submitted, waiting for a host
        </p>
      ) : null}

      {latest?.status === 'approved' ? (
        <p role="status" className="verse-status verse-approved" data-testid="verse-result">
          Approved: {formatPoints(latest.awardedPoints)} points
        </p>
      ) : null}

      {latest?.status === 'rejected' ? (
        <p role="status" className="verse-status verse-rejected" data-testid="verse-result">
          Not approved. You can submit again.
        </p>
      ) : null}

      {canSubmit && subs.loaded ? (
        <form className="verse-form" onSubmit={onSubmit}>
          <label htmlFor={'verse-ref-' + team.id}>Verse reference</label>
          <input
            id={'verse-ref-' + team.id}
            type="text"
            autoComplete="off"
            value={reference}
            onChange={(e) => onReferenceChange(e.target.value)}
          />
          <label htmlFor={'verse-text-' + team.id}>Verse in order</label>
          <textarea
            id={'verse-text-' + team.id}
            rows={4}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
          />
          {error ? (
            <p role="alert" className="verse-error">
              {error}
            </p>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Submit
          </button>
        </form>
      ) : null}
    </div>
  );
}
