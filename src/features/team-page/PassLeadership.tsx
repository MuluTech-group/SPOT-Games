import { useId, useState, type FormEvent } from 'react';
import type { Guest, Team } from '../../lib/domain/types';
import {
  NAME_FORM_PROMPT,
  NAME_MISMATCH_ERROR,
  PASS_LEADERSHIP_LABEL,
  SCAN_QR_PROMPT,
} from '../../lib/domain/leadership';
import QrCode from '../../components/QrCode';
import { displayTeamName } from '../../lib/domain/teams';
import { teamLink } from '../checkin/checkinData';
import type { WithId } from './teamPageData';
import type { TeamLeadershipState } from './useTeamLeadership';

export interface PassLeadershipProps {
  team: WithId<Team>;
  members: WithId<Guest>[];
  state: TeamLeadershipState;
}

/**
 * Handles all three leadership states on the team page:
 * 1. Name verification form (on a new or view-only phone when a pass is pending).
 * 2. View-only notice (on the old phone after a pass was accepted).
 * 3. Leader controls: "Pass leadership" button, member picker + confirm, and pending QR + Cancel.
 */
export default function PassLeadership({ team, members, state }: PassLeadershipProps) {
  const uid = useId();
  const [picking, setPicking] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [typedName, setTypedName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 1. Name form (never hints who was picked; member list is hidden by parent).
  if (state.showNameForm) {
    const onSubmit = async (e: FormEvent) => {
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        const res = await state.acceptPass(typedName);
        if (!res.ok) setError(res.error);
        else setTypedName('');
      } catch (err) {
        setError(err instanceof Error ? err.message : NAME_MISMATCH_ERROR);
      } finally {
        setBusy(false);
      }
    };

    return (
      <section
        className="team-section pass-leadership-section pass-leadership-claim"
        aria-labelledby={uid + '-claim-title'}
        data-testid="leadership-name-form"
      >
        <h2 id={uid + '-claim-title'}>Become team leader</h2>
        <form onSubmit={onSubmit} className="pass-leadership-form" noValidate>
          <label htmlFor={uid + '-full-name'} className="pass-leadership-prompt">
            {NAME_FORM_PROMPT}
          </label>
          <input
            id={uid + '-full-name'}
            type="text"
            autoComplete="name"
            value={typedName}
            onChange={(e) => {
              setTypedName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Full name"
            className="pass-leadership-input"
            disabled={busy}
          />
          {error ? (
            <p role="alert" className="pass-leadership-error" data-testid="leadership-name-error">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            className="btn btn-primary pass-leadership-btn"
            disabled={busy}
            data-testid="leadership-claim-submit"
          >
            Become team leader
          </button>
        </form>
      </section>
    );
  }

  // 2. Old phone after pass was accepted: view-only notice.
  if (state.isViewOnly) {
    return (
      <section
        className="team-section pass-leadership-section pass-leadership-passed"
        role="status"
        data-testid="leadership-passed-notice"
      >
        <p className="pass-leadership-notice-text">
          You passed leadership to <strong>{state.passedToName}</strong>
        </p>
      </section>
    );
  }

  // 3. Active leader phone: pending QR, member picker, or "Pass leadership" button.
  if (state.pendingTransfer) {
    const link = teamLink(team.code);
    const onCancel = async () => {
      if (busy) return;
      setBusy(true);
      setError(null);
      try {
        await state.cancelPass();
        setPicking(false);
        setSelectedId('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not cancel.');
      } finally {
        setBusy(false);
      }
    };

    return (
      <section
        className="team-section pass-leadership-section pass-leadership-qr"
        aria-labelledby={uid + '-qr-title'}
        data-testid="leadership-qr-panel"
      >
        <h2 id={uid + '-qr-title'}>{SCAN_QR_PROMPT}</h2>
        <div className="pass-leadership-qr-wrap">
          <QrCode value={link} size={200} label={'QR code for team ' + displayTeamName(team)} />
        </div>
        <p className="pass-leadership-link">
          <a href={link}>{link}</a>
        </p>
        {error ? (
          <p role="alert" className="pass-leadership-error">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="btn pass-leadership-btn"
          onClick={onCancel}
          disabled={busy}
          data-testid="leadership-cancel-btn"
        >
          Cancel
        </button>
      </section>
    );
  }

  const candidates = members.filter((m) => m.id !== state.effectiveLeader);
  if (candidates.length === 0) return null;

  if (picking) {
    const onConfirm = async () => {
      if (!selectedId || busy) return;
      setBusy(true);
      setError(null);
      try {
        await state.startPass(selectedId);
        setPicking(false);
        setSelectedId('');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not start leadership pass.');
      } finally {
        setBusy(false);
      }
    };

    return (
      <section
        className="team-section pass-leadership-section pass-leadership-picker"
        aria-labelledby={uid + '-pick-title'}
        data-testid="leadership-picker"
      >
        <h2 id={uid + '-pick-title'}>Choose the new team leader</h2>
        <ul className="pass-leadership-candidates" role="radiogroup" aria-labelledby={uid + '-pick-title'}>
          {candidates.map((m) => {
            const checked = selectedId === m.id;
            return (
              <li key={m.id}>
                <label className={'pass-leadership-choice' + (checked ? ' is-selected' : '')}>
                  <input
                    type="radio"
                    name={uid + '-candidate'}
                    value={m.id}
                    checked={checked}
                    onChange={() => setSelectedId(m.id)}
                    disabled={busy}
                  />
                  <span>{m.fullName}</span>
                </label>
              </li>
            );
          })}
        </ul>
        {error ? (
          <p role="alert" className="pass-leadership-error">
            {error}
          </p>
        ) : null}
        <div className="pass-leadership-actions">
          <button
            type="button"
            className="btn btn-primary pass-leadership-btn"
            onClick={onConfirm}
            disabled={!selectedId || busy}
            data-testid="leadership-confirm-btn"
          >
            Confirm
          </button>
          <button
            type="button"
            className="btn pass-leadership-btn"
            onClick={() => {
              setPicking(false);
              setSelectedId('');
              setError(null);
            }}
            disabled={busy}
            data-testid="leadership-picker-cancel-btn"
          >
            Cancel
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="pass-leadership-trigger-wrap">
      <button
        type="button"
        className="btn pass-leadership-btn"
        onClick={() => {
          setPicking(true);
          setSelectedId('');
          setError(null);
        }}
        data-testid="pass-leadership-btn"
      >
        {PASS_LEADERSHIP_LABEL}
      </button>
    </div>
  );
}
