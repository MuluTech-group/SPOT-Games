import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { HoldToShow } from '../../components/HoldToShow';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { Link } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { EVENT_ID, eventPath } from '../../lib/db/event';
import { formatReference } from '../../lib/domain/bible';
import { compareTeams, readPacketCount, type TeamWithId } from '../../lib/domain/teams';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import { useDbValue } from '../team-page/useDbValue';
import {
  VERSE_GAME_NAME,
  closeVerse,
  gradeOfEntry,
  gradeVerse,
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
  type VerseGrade,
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
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setConfirming('lock')}>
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
                : 'This takes back all verse points and your corrections, and teams can edit again. Their phones already showed the right references. It locks and scores again the next time Game 1 starts.'}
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
                <TeamLabel team={t} nickname={nicknames.of(t.id)} on={nicknames.on} />
                {typeof t.packetNumber === 'number' ? '' : ' (no packet number)'}
                {phase === 'locked' ? ': No answer, 0 points' : ''}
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

      <PacketTable packetCount={packetCount} verses={verses} teams={teams} nicknames={nicknames} />
    </section>
  );
}

const GRADE_TEXT: Record<VerseGrade, string> = { correct: 'Correct', close: 'Close', wrong: 'Wrong' };
const GRADE_CLASS: Record<VerseGrade, string> = { correct: 'verse-right', close: 'verse-close', wrong: 'verse-wrong' };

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
  onDecide: (correct: boolean | null) => void;
}) {
  const nicknames = useNicknames(db, eventId);
  if (!locked) {
    return (
      <li className="verse-answer" data-testid="verse-answer">
        <strong><TeamLabel team={team} nickname={nicknames.of(teamId)} on={nicknames.on} /></strong> <span className="muted">submitted</span>
      </li>
    );
  }
  const reference = gradeVerse(submission, verse);
  const grade = gradeOfEntry(entry) ?? 'wrong';
  return (
    <li className="verse-answer" data-testid="verse-answer">
      <p>
        <strong><TeamLabel team={team} nickname={nicknames.of(teamId)} on={nicknames.on} /></strong>{' '}
        <span className={GRADE_CLASS[grade]} data-testid="verse-decision">
          {GRADE_TEXT[grade]}
          {entry ? `, ${entry.undone ? 0 : entry.points} points` : ''}
          {overruled ? ' (your decision)' : ''}
        </span>
      </p>
      <p>
        {formatReference(submission)}{' '}
        <span className={GRADE_CLASS[reference]}>
          {reference === 'correct' ? 'Reference is right' : 'Reference is ' + reference + (verse ? ', it is ' + formatReference(verse) : '')}
        </span>
      </p>
      {verse ? null : <p className="muted">This team has no packet number, so there is no verse to compare with.</p>}
      <div className="verse-actions">
        {overruled ? (
          <button type="button" className="btn" disabled={busy} onClick={() => onDecide(null)}>
            Take back your decision
          </button>
        ) : null}
        {grade === 'correct' ? null : (
          <button type="button" className="btn" disabled={busy} onClick={() => onDecide(true)}>
            Mark as correct
          </button>
        )}
        {grade === 'wrong' ? null : (
          <button type="button" className="btn" disabled={busy} onClick={() => onDecide(false)}>
            Mark as wrong
          </button>
        )}
      </div>
    </li>
  );
}

/** Which verse goes in which packet, and which team has it. Volunteers fill the packets from this page, so it can be printed. */
function PacketTable({
  packetCount,
  verses,
  teams,
  nicknames,
}: {
  packetCount: number;
  verses: readonly VerseItem[];
  teams: readonly TeamWithId[];
  nicknames: ReturnType<typeof useNicknames>;
}) {
  const teamOfPacket = new Map(teams.map((t) => [t.packetNumber, t]));
  const [confirming, setConfirming] = useState(false);
  /** The references are in the page only while it prints. */
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const done = () => setPrinting(false);
    window.addEventListener('afterprint', done);
    return () => window.removeEventListener('afterprint', done);
  }, []);

  function print() {
    // The browser prints the page as it is at this moment.
    flushSync(() => {
      setConfirming(false);
      setPrinting(true);
    });
    window.print();
  }

  if (verses.length === 0) return null;
  // The same for every row, so the dots say nothing about the length.
  const room = Math.max(...verses.map((v) => formatReference(v).length));
  return (
    <section className="verse-host-section verse-print" aria-labelledby="verse-packets-title">
      <h2 id="verse-packets-title">Packets</h2>
      <p className="verse-print-hide muted">
        Put this verse in each packet. Keep this list away from teams. Hold the eye to see a reference.
      </p>
      {confirming ? (
        <div className="verse-confirm verse-print-hide" role="group" aria-label="Print the packets">
          <p>The printed page shows the answers.</p>
          <div className="verse-actions">
            <button type="button" className="btn" onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={print}>
              Yes, print it
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn verse-print-hide" onClick={() => setConfirming(true)}>
          Print this table
        </button>
      )}
      <div className="verse-packets-scroll">
        <table data-testid="verse-packets">
          <thead>
            <tr>
              <th scope="col">Packet</th>
              <th scope="col">Team</th>
              <th scope="col">Verse</th>
              <th scope="col">Reference</th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: packetCount }, (_, i) => {
              const verse = verseForPacket(i + 1, verses);
              const team = teamOfPacket.get(i + 1);
              return verse ? (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td className="verse-packet-team">
                    {team ? (
                      <TeamLabel team={team} nickname={nicknames.of(team.id)} on={nicknames.on} />
                    ) : (
                      <span className="muted">Free</span>
                    )}
                  </td>
                  <td>{verse.number}</td>
                  <td>
                    {printing ? (
                      formatReference(verse)
                    ) : (
                      <HoldToShow
                        text={formatReference(verse)}
                        label={'Hold to show the reference of packet ' + (i + 1)}
                        room={room}
                      />
                    )}
                  </td>
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
