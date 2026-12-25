import { useState } from 'react';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { Link } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { formatReference, sameReference } from '../../lib/domain/bible';
import { compareTeams, readPacketCount } from '../../lib/domain/teams';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import { useDbValue } from '../team-page/useDbValue';
import { compareVerse } from '../verse-panel/verseCheck';
import {
  VERSE_CORRECT_ACTIVITY_ID,
  VERSE_GAME_NAME,
  closeVerse,
  lockVerse,
  openVerse,
  overruleVerse,
  readSubmissions,
  readVerses,
  teamsWithoutAnswer,
  verseContentPath,
  verseEntryId,
  verseForPacket,
  verseGamePath,
  versePhaseOf,
  verseSubmissionsPath,
  type ActionResult,
  type VerseItem,
  type VerseOverrules,
  type VerseSubmission,
} from '../verse-panel/verseData';
import { useVerseScoring } from './useVerseScoring';
import './verse-host.css';

export interface VerseHostPageProps {
  db?: Db;
  eventId?: string;
}

/** Host page for "Unscramble the verse" (/host/verse), behind the staff PIN. */
export default function VerseHostPage({ db = appDb, eventId = EVENT_ID }: VerseHostPageProps) {
  return (
    <PinGate title={VERSE_GAME_NAME} db={db} eventId={eventId}>
      <VerseHost db={db} eventId={eventId} />
    </PinGate>
  );
}

const PHASE_TEXT = {
  closed: 'Closed. Open it early in the evening.',
  open: 'Open. It locks by itself when Game 1 starts.',
  locked: 'Locked and scored.',
};

function VerseHost({ db, eventId }: { db: Db; eventId: string }) {
  const nicknames = useNicknames(db, eventId);
  const content = useDbValue<unknown>(db, verseContentPath(eventId));
  const game = useDbValue<{ status?: unknown; overrules?: VerseOverrules }>(db, verseGamePath(eventId));
  const submissions = readSubmissions(useDbValue<unknown>(db, verseSubmissionsPath(eventId)).value);
  const teamMap = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId)).value;
  const log = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId)).value;
  const packetCount = readPacketCount(useDbValue<unknown>(db, eventPath('settings/packetCount', eventId)).value);
  useVerseScoring(db, eventId);

  const verses = readVerses(content.value);
  const phase = versePhaseOf(game.value?.status);
  const teams = Object.entries(teamMap ?? {})
    .map(([id, team]) => ({ ...team, id }))
    .sort(compareTeams);
  const missing = teamsWithoutAnswer(teamMap, submissions);

  const [result, setResult] = useState<ActionResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<'lock' | 'unlock' | null>(null);

  async function run(action: () => Promise<ActionResult>) {
    setBusy(true);
    setConfirming(null);
    try {
      setResult(await action());
    } catch {
      setResult({ ok: false, message: 'Could not save. Check the connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="page verse-host">
      <h1>{VERSE_GAME_NAME}</h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/verse" />
      <p className="host-projector-warning" data-testid="host-projector-warning">
        <strong>Do not share this page on the projector. Share /screen.</strong>
      </p>
      {result?.message ? <p role={result.ok ? 'status' : 'alert'}>{result.message}</p> : null}

      <section className="verse-host-section" aria-labelledby="verse-game-title">
        <h2 id="verse-game-title">Game</h2>
        <p>
          Status: <strong data-testid="verse-game-status">{PHASE_TEXT[phase]}</strong>
        </p>
        {content.loaded && verses.length === 0 ? (
          <p role="alert" className="verse-host-alert">
            No verses are saved. Import them on the <Link to="/host/questions">question board</Link> first.
          </p>
        ) : null}
        <div className="verse-actions">
          {phase === 'closed' ? (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || verses.length === 0}
              onClick={() => run(() => openVerse(db, eventId))}
            >
              Open the verse
            </button>
          ) : null}
          {phase === 'open' && confirming === null ? (
            <>
              <button type="button" className="btn" disabled={busy} onClick={() => run(() => closeVerse(db, eventId))}>
                Close without scoring
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setConfirming('lock')}>
                Lock and score now
              </button>
            </>
          ) : null}
          {phase === 'locked' && confirming === null ? (
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirming('unlock')}>
              Unlock the verse
            </button>
          ) : null}
        </div>
        {confirming ? (
          <div className="verse-confirm" role="group" aria-label={confirming === 'lock' ? 'Lock the verse' : 'Unlock the verse'}>
            <p>
              {confirming === 'lock'
                ? 'You only need this when Game 1 already started before the verse was opened. After it, teams cannot edit.'
                : 'This takes back all verse points and your corrections, and teams can edit again. It locks and scores again the next time Game 1 starts.'}
            </p>
            <div className="verse-actions">
              <button type="button" className="btn" onClick={() => setConfirming(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => run(() => (confirming === 'lock' ? lockVerse(db, eventId) : openVerse(db, eventId)))}
              >
                {confirming === 'lock' ? 'Yes, lock it' : 'Yes, unlock it'}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="verse-host-section" aria-labelledby="verse-missing-title" data-testid="verse-missing">
        <h2 id="verse-missing-title">Not submitted ({missing.length})</h2>
        {missing.length === 0 ? (
          <p className="muted">{teams.length === 0 ? 'No teams yet.' : 'Every team has submitted.'}</p>
        ) : (
          <ul className="verse-missing">
            {missing.map((t) => (
              <li key={t.id}>
                <TeamLabel team={t} nickname={nicknames.of(t.id)} on={nicknames.on} staff />
                {typeof t.packetNumber === 'number' ? '' : ' (no packet number)'}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="verse-host-section" aria-labelledby="verse-answers-title">
        <h2 id="verse-answers-title">Answers ({teams.length - missing.length})</h2>
        {phase === 'locked' ? null : <p className="muted">You see right and wrong here after the verse locks.</p>}
        <ol className="verse-answers" data-testid="verse-answers">
          {teams
            .filter((t) => submissions[t.id])
            .map((t) => (
              <AnswerRow
                key={t.id}
                team={t}
                teamId={t.id}
                db={db}
                eventId={eventId}
                submission={submissions[t.id]}
                verse={verseForPacket(t.packetNumber, verses)}
                entry={log?.[verseEntryId(t.id)] ?? null}
                overruled={game.value?.overrules?.[t.id] !== undefined}
                locked={phase === 'locked'}
                busy={busy}
                onDecide={(correct) => run(() => overruleVerse(db, t.id, correct, eventId))}
              />
            ))}
        </ol>
      </section>

      <PacketTable packetCount={packetCount} verses={verses} />
    </section>
  );
}

function AnswerRow({
  team,
  teamId,
  db,
  eventId,
  submission,
  verse,
  entry,
  overruled,
  locked,
  busy,
  onDecide,
}: {
  team: Team;
  teamId: string;
  db: Db;
  eventId: string;
  submission: VerseSubmission;
  verse: VerseItem | null;
  entry: ScoreEntry | null;
  overruled: boolean;
  locked: boolean;
  busy: boolean;
  onDecide: (correct: boolean) => void;
}) {
  const nicknames = useNicknames(db, eventId);
  if (!locked) {
    return (
      <li className="verse-answer" data-testid="verse-answer">
        <strong><TeamLabel team={team} nickname={nicknames.of(teamId)} on={nicknames.on} staff /></strong> <span className="muted">submitted</span>
      </li>
    );
  }
  const comparison = verse ? compareVerse(submission.text, verse.text) : null;
  const referenceRight = verse !== null && [verse, ...verse.alsoAccept].some((ref) => sameReference(ref, submission));
  const correct = entry?.activityId === VERSE_CORRECT_ACTIVITY_ID;
  return (
    <li className="verse-answer" data-testid="verse-answer">
      <p>
        <strong><TeamLabel team={team} nickname={nicknames.of(teamId)} on={nicknames.on} staff /></strong>{' '}
        <span className={correct ? 'verse-right' : 'verse-wrong'} data-testid="verse-decision">
          {correct ? 'Correct' : 'Wrong'}
          {entry ? `, ${entry.undone ? 0 : entry.points} points` : ''}
          {overruled ? ' (your decision)' : ''}
        </span>
      </p>
      <p>
        {formatReference(submission)}{' '}
        <span className={referenceRight ? 'verse-right' : 'verse-wrong'}>
          {referenceRight ? 'Reference is right' : 'Reference is wrong' + (verse ? ', it is ' + formatReference(verse) : '')}
        </span>
      </p>
      <p>
        {comparison
          ? comparison.words.map((w, i) => (
              <span key={i}>{w.state === 'ok' ? w.raw : <mark data-word-state={w.state}>{w.raw}</mark>} </span>
            ))
          : submission.text}
      </p>
      <p className="muted">
        {comparison ? comparison.label : 'This team has no packet number, so there is no verse to compare with.'}
        {comparison && comparison.missing.length > 0 ? '. Missing: ' + comparison.missing.join(', ') : ''}
      </p>
      <button type="button" className="btn" disabled={busy} onClick={() => onDecide(!correct)}>
        {correct ? 'Mark as wrong' : 'Mark as correct'}
      </button>
    </li>
  );
}

/** Which verse goes in which packet. Volunteers fill the packets from this page, so it can be printed. */
function PacketTable({ packetCount, verses }: { packetCount: number; verses: readonly VerseItem[] }) {
  if (verses.length === 0) return null;
  return (
    <section className="verse-host-section verse-print" aria-labelledby="verse-packets-title">
      <h2 id="verse-packets-title">Packets</h2>
      <p className="verse-print-hide muted">Put this verse in each packet. Keep this list away from teams.</p>
      <button type="button" className="btn verse-print-hide" onClick={() => window.print()}>
        Print this table
      </button>
      <table data-testid="verse-packets">
        <thead>
          <tr>
            <th scope="col">Packet</th>
            <th scope="col">Verse</th>
            <th scope="col">Reference</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: packetCount }, (_, i) => {
            const verse = verseForPacket(i + 1, verses);
            return verse ? (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{verse.number}</td>
                <td>{formatReference(verse)}</td>
              </tr>
            ) : null;
          })}
        </tbody>
      </table>
    </section>
  );
}
