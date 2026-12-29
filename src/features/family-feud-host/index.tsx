import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { HostComebackNotice, ScreenComebackNotice } from './ComebackNotice';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import { readComebackSnapshot } from './comeback';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { BonusCard } from '../bonus-host/BonusCard';
import { useBonusRunner } from '../bonus-host/bonusRunner';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import { BigTimer } from '../../components/BigTimer';
import { FastestTeams } from '../../components/FastestTeams';
import { SoundBlockedNotice } from '../../components/SoundBlockedNotice';
import { answerPoints } from '../../lib/domain/feudMatch';
import { compareTeams } from '../../lib/domain/teams';
import { readSpeedBonus } from '../../lib/domain/bonusPoints';
import type { Team } from '../../lib/domain/types';
import {
  HOST_PROJECTOR_WARNING,
  PRACTICE_FEUD_QUESTION,
  PRACTICE_LABEL,
  STEP_COOLDOWN_MS,
  bestThisRound,
  boxCountOf,
  countdownSecondsLeft,
  effectivePhase,
  feudContentPath,
  feudGamePath,
  feudPracticeSubmissionsPath,
  feudRankPointsPath,
  feudSubmissionsPath,
  formatTeamCount,
  inStepCooldown,
  isPractice,
  practiceAnswersOfRound,
  practiceRoundOf,
  isSubmitted,
  normalizeGameState,
  playOrder,
  readBoard,
  readRankPoints,
  readStoredQuestions,
  resultTotal,
  scoresHidden,
  secondsLeft,
  type FeudBoardEntry,
  type FeudContentQuestion,
  type FeudGameState,
  type FeudSubmission,
  type RoundTeam,
} from './feudData';
import {
  countAs,
  groupNotMatchedFromScored,
  mainButtonLabel,
  pressMainButton,
  revealAllRemaining,
  revealAnswer,
  revealProgress,
  scoreAllTeams,
  selectQuestion,
  setResultsShown,
  startPractice,
  teamCountsByRank,
  type ActionResult,
} from './feudGame';
import './family-feud.css';
import { useOpenAfterCountdown } from './useOpenAfterCountdown';

interface PageProps {
  db?: Db;
  eventId?: string;
}

function useValue<T>(db: Db, path: string): T | null {
  const [state, setState] = useState<{ path: string; value: T | null }>({ path, value: null });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value })), [db, path]);
  return state.path === path ? state.value : null;
}

/** Family Feud host page (/host/family-feud), behind the staff PIN. ?view=screen shows the projector view. */
export default function FamilyFeudHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const [params] = useSearchParams();
  const screenView = params.get('view') === 'screen';
  return (
    <PinGate title="Family Feud" db={db} eventId={eventId}>
      {screenView ? <FeudProjectorView db={db} eventId={eventId} /> : <HostView db={db} eventId={eventId} />}
    </PinGate>
  );
}

function useGame(db: Db, eventId: string) {
  const rawState = useValue<Partial<FeudGameState>>(db, feudGamePath(eventId));
  const rawContent = useValue<unknown>(db, feudContentPath(eventId));
  const state = normalizeGameState(rawState);
  const questions = useMemo(() => readStoredQuestions(rawContent), [rawContent]);
  const list = useMemo(() => playOrder(questions), [questions]);
  const current = state.questionId ? questions.find((q) => q.id === state.questionId) ?? null : null;
  return { rawState, state, questions, list, current };
}

/** After a main-button step finishes on any host device, taps are disabled for this long (shared server clock). */
export const MAIN_BUTTON_COOLDOWN_MS = STEP_COOLDOWN_MS;

/** After an individual reveal tap finishes, ignore taps briefly to prevent accidental double taps. */
export const REVEAL_BUTTON_COOLDOWN_MS = 300;

/** Teams with a saved result for the current question; empty while scores are hidden. */
function revealedRoundTeams(
  teams: Record<string, Team>,
  subs: Record<string, FeudSubmission>,
  hideScores: boolean,
): RoundTeam[] {
  if (hideScores) return [];
  return Object.entries(teams).flatMap(([teamId, t]) => {
    const points = resultTotal(subs[teamId]);
    return points === null ? [] : [{ teamId, name: t?.name ?? teamId, points, teamNumber: t?.teamNumber, createdAt: t?.createdAt }];
  });
}

function HostView({ db, eventId }: { db: Db; eventId: string }) {
  useBonusRunner(db, eventId);
  const nicknames = useNicknames(db, eventId);
  const { rawState, state, list, current: realCurrent } = useGame(db, eventId);
  const rawGame = rawState as Record<string, unknown> | null;
  const practice = isPractice(rawGame);
  const current = practice ? PRACTICE_FEUD_QUESTION : realCurrent;
  const display = useValue<unknown>(db, eventPath('display', eventId));
  const teamsRaw = useValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const teams = useMemo(() => teamsRaw ?? {}, [teamsRaw]);
  const rankRaw = useValue<unknown>(db, feudRankPointsPath(eventId));
  const rankPoints = useMemo(() => readRankPoints(rankRaw), [rankRaw]);
  const speedRaw = useValue<unknown>(db, eventPath('settings/speedBonus', eventId));
  const speedBonus = useMemo(() => readSpeedBonus(speedRaw), [speedRaw]);
  const subsRaw = useValue<Record<string, FeudSubmission>>(
    db,
    practice
      ? feudPracticeSubmissionsPath(eventId)
      : state.questionId
        ? feudSubmissionsPath(eventId, state.questionId)
        : feudSubmissionsPath(eventId, '_none'),
  );
  // #150: in practice only answers saved with the current practice round id count.
  const subs = useMemo(
    () => (practice ? practiceAnswersOfRound(subsRaw, practiceRoundOf(rawGame)) : (subsRaw ?? {})),
    [subsRaw, practice, rawGame],
  );
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);
  // #247: after the countdown the first question (or practice) opens by itself.
  useOpenAfterCountdown(db, eventId, state, now);

  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const revealCooldownUntil = useRef(0);

  const run = async (action: Promise<ActionResult>) => {
    setBusy(true);
    try {
      const r = await action;
      setMessage(r.message);
    } finally {
      setBusy(false);
    }
  };

  const runMain = async () => {
    if (busy || inStepCooldown(state, db.now())) return;
    setBusy(true);
    try {
      const r = await pressMainButton(db, eventId, db.now(), {
        status: phase,
        questionId: state.questionId,
      });
      setMessage(r.message);
    } finally {
      setBusy(false);
    }
  };

  const runRevealRank = async (rank: number) => {
    if (busy || Date.now() < revealCooldownUntil.current) return;
    setBusy(true);
    try {
      const r = await revealAnswer(db, eventId, rank, db.now());
      setMessage(r.message);
    } finally {
      revealCooldownUntil.current = Date.now() + REVEAL_BUTTON_COOLDOWN_MS;
      setBusy(false);
    }
  };

  const runRevealAll = async () => {
    if (busy || Date.now() < revealCooldownUntil.current) return;
    setBusy(true);
    try {
      const r = await revealAllRemaining(db, eventId, db.now());
      setMessage(r.message);
    } finally {
      revealCooldownUntil.current = Date.now() + REVEAL_BUTTON_COOLDOWN_MS;
      setBusy(false);
    }
  };

  const teamIds = useMemo(() => Object.keys(teams).sort(), [teams]);
  const totalTeams = teamIds.length;
  const boxCount = current ? boxCountOf(current) : state.boxCount;
  const submittedCount = teamIds.filter((id) => isSubmitted(subs[id])).length;
  const allTeamsSubmitted = phase === 'open' && totalTeams > 0 && submittedCount >= totalTeams;

  // Compute results in memory on the host page once time is up (without writing to DB until the last reveal).
  const board = useMemo(() => readBoard(rawGame?.board), [rawGame?.board]);
  const revealedRanks = useMemo(() => new Set(board.map((e) => e.rank)), [board]);
  const answerCount = current?.answers.length ?? 0;
  const progress = revealProgress(rawGame, answerCount);
  const allRevealed = answerCount > 0 && progress.shown >= progress.total && phase === 'revealed';

  const closedEarly =
    phase === 'closed' &&
    Boolean(state.questionId) &&
    state.opensAt !== null &&
    progress.shown < answerCount;

  const canRevealAnswers = (phase === 'locked' || closedEarly) && Boolean(current);

  const liveScored = useMemo(() => {
    if (!current || (phase !== 'locked' && phase !== 'revealed' && !closedEarly)) return [];
    const stored = current && rawGame?.comeback && typeof rawGame.comeback === 'object'
      ? readComebackSnapshot((rawGame.comeback as Record<string, unknown>)[current.id])
      : null;
    return scoreAllTeams(current, teamIds, subs, rankPoints, speedBonus, stored?.active ? stored.teamIds : []);
  }, [current, phase, closedEarly, teamIds, subs, rankPoints, speedBonus, rawGame]);

  const counts = useMemo(
    () => (current ? teamCountsByRank(liveScored, current.answers.length) : []),
    [current, liveScored],
  );

  const notMatched = useMemo(
    () => (practice ? [] : groupNotMatchedFromScored(liveScored)),
    [practice, liveScored],
  );

  const currentIndex = !practice && current ? list.findIndex((q) => q.id === current.id) : -1;
  const isLastQuestion = !practice && currentIndex >= 0 && currentIndex >= list.length - 1;
  const activeStep = phase === 'countdown' || phase === 'shown' || phase === 'open' || phase === 'locked';
  const mainLabel = mainButtonLabel(phase, isLastQuestion, practice, closedEarly);
  const coolingDown = inStepCooldown(state, now);
  const mainDisabled =
    busy ||
    coolingDown ||
    phase === 'countdown' ||
    (phase === 'closed' && !closedEarly && list.length === 0);

  const hideScores = scoresHidden(display);
  const roundTeams = revealedRoundTeams(teams, subs, hideScores);
  const hasResultsStage =
    allRevealed &&
    !practice &&
    Boolean(current?.fact || current?.source || bestThisRound(roundTeams).length > 0);
  const resultsShown = rawGame?.resultsShown === true;

  return (
    <section className="page feud-host">
      <h1>Family Feud host</h1>
      <SoundBlockedNotice db={db} eventId={eventId} />
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/family-feud" />
      <BonusCard db={db} eventId={eventId} />
      <p className="host-projector-warning" data-testid="host-projector-warning">
        <strong>{HOST_PROJECTOR_WARNING}</strong>
      </p>
      <p className="muted">
        <a href="/screen" target="_blank" rel="noreferrer">Open big screen (/screen)</a>
        {' · '}
        <a href="/host/family-feud?view=screen" target="_blank" rel="noreferrer">Open game screen</a>
      </p>
      {message ? <p role="status" data-testid="feud-message">{message}</p> : null}

      <section className="feud-card" aria-labelledby="feud-current-title">
        <h2 id="feud-current-title">Current question</h2>
        {practice ? (
          <p className="feud-practice-label" data-testid="feud-practice-label"><strong>{PRACTICE_LABEL}</strong></p>
        ) : null}
        <p>
          Status: <strong data-testid="feud-status">{phase}</strong>
          {phase === 'countdown' ? (
            <span data-testid="feud-host-countdown"> · {countdownSecondsLeft(state.countdownEndsAt, now)} s</span>
          ) : null}
          {phase === 'open' ? (
            <span data-testid="feud-host-timer"> · {secondsLeft(state.endsAt, now)} s</span>
          ) : null}
          {!practice && currentIndex >= 0 ? (
            <span> · Question {currentIndex + 1} of {list.length}</span>
          ) : null}
        </p>

        {current ? (
          <>
            <p className="feud-question" data-testid="feud-current-question">
              {current.text}
              {current.multiplier !== 1 ? ' (x' + current.multiplier + ')' : ''}
            </p>
            {!practice && current.rule ? (
              <p className="feud-host-rule" data-testid="feud-host-rule">{current.rule}</p>
            ) : null}
            {!practice ? <HostComebackNotice db={db} eventId={eventId} questionId={current.id} /> : null}
            <p className="muted">
              {boxCount} boxes · {submittedCount} of {totalTeams} teams submitted
            </p>
          </>
        ) : (
          <p className="muted">No ready Family Feud questions yet.</p>
        )}

        {closedEarly ? (
          <p role="alert" data-testid="feud-reveal-first">
            Reveal all answers so team points are saved.
          </p>
        ) : null}

        <div className="feud-buttons">
          <button
            type="button"
            className={'feud-main-button' + (allTeamsSubmitted ? ' feud-all-answered' : '')}
            data-testid="feud-main-button"
            data-all-answered={allTeamsSubmitted ? 'true' : 'false'}
            onClick={runMain}
            disabled={mainDisabled}
          >
            {mainLabel}
            {allTeamsSubmitted ? ' — All teams submitted' : ''}
          </button>
          {!activeStep && !closedEarly ? (
            <button
              type="button"
              data-testid="feud-start-practice"
              onClick={() => run(startPractice(db, eventId))}
              disabled={busy}
            >
              Start practice (no points)
            </button>
          ) : null}
          {hasResultsStage ? (
            <button
              type="button"
              className="feud-results-toggle"
              data-testid="feud-results-toggle"
              onClick={() => run(setResultsShown(db, eventId, !resultsShown))}
              disabled={busy}
            >
              {resultsShown ? 'Back to board' : 'Show fun fact and top teams'}
            </button>
          ) : null}
        </div>

        {current ? (
          <div className="feud-host-answers" data-testid="feud-host-answers">
            <h3>
              Board answers {canRevealAnswers || allRevealed ? `(${progress.shown} of ${progress.total} revealed)` : ''}
            </h3>
            <ol className="feud-reveal-list" data-testid="feud-reveal-list">
              {current.answers.map((ans, idx) => {
                const rank = idx + 1;
                const pts = answerPoints(ans, idx, rankPoints) * current.multiplier;
                const isShown = revealedRanks.has(rank);
                const teamCount = counts[idx] ?? 0;
                return (
                  <li key={rank} className={'feud-reveal-row' + (isShown ? ' feud-reveal-row-shown' : '')} data-testid={'feud-answer-row-' + rank}>
                    <span className="feud-reveal-info">
                      <strong>{rank}.</strong> {ans.text}
                      {ans.stat ? <span className="feud-stat"> - {ans.stat}</span> : null} <span className="muted">({pts} pt)</span>
                      {canRevealAnswers || allRevealed ? (
                        <span className="feud-reveal-count" data-testid={'feud-answer-count-' + rank}>
                          {' · '}{formatTeamCount(teamCount)}
                        </span>
                      ) : null}
                    </span>
                    {canRevealAnswers ? (
                      isShown ? (
                        <span className="feud-revealed-badge" data-testid={'feud-revealed-' + rank}>Revealed</span>
                      ) : (
                        <button
                          type="button"
                          data-testid={'feud-reveal-btn-' + rank}
                          onClick={() => runRevealRank(rank)}
                          disabled={busy}
                        >
                          Reveal
                        </button>
                      )
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {canRevealAnswers && progress.shown < progress.total ? (
              <p className="feud-reveal-steps">
                <button
                  type="button"
                  data-testid="feud-reveal-all"
                  onClick={runRevealAll}
                  disabled={busy}
                >
                  Reveal all the rest
                </button>
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {current && (canRevealAnswers || allRevealed) && !practice ? (
        <section className="feud-card" aria-labelledby="feud-notmatched-title">
          <h2 id="feud-notmatched-title">Not matched ({notMatched.length})</h2>
          {notMatched.length === 0 ? (
            <p className="muted">Every typed answer matched a board answer.</p>
          ) : (
            <ul className="feud-notmatched" data-testid="feud-notmatched">
              {notMatched.map((g) => (
                <NotMatchedRow
                  key={g.key}
                  text={g.text}
                  count={g.count}
                  answers={current.answers.map((a) => a.text)}
                  onCount={(rank) => run(countAs(db, eventId, current.id, g.text, rank))}
                />
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {current && (canRevealAnswers || allRevealed) ? (
        <section className="feud-card" aria-labelledby="feud-scores-title">
          <h2 id="feud-scores-title">Team results {allRevealed ? '(saved)' : '(preview — saved on last reveal)'}</h2>
          <ul className="feud-scores" data-testid="feud-scores">
            {liveScored.map((s) => (
              <li key={s.teamId}>
                <strong>{teams[s.teamId] ? formatTeamLabel(teams[s.teamId], nicknames.of(s.teamId), { on: nicknames.on }) : s.teamId}</strong>: {s.total} pt
                {s.bonus > 0 ? ' +' + s.bonus + ' speed bonus' : ''}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="feud-card" aria-labelledby="feud-list-title">
        <h2 id="feud-list-title">Questions in play order ({list.length})</h2>
        {list.length === 0 ? <p className="muted">No ready Family Feud questions yet.</p> : null}
        <ol className="feud-list">
          {list.map((q, i) => (
            <li key={q.id} className={q.id === state.questionId ? 'feud-selected' : ''}>
              <button type="button" onClick={() => run(selectQuestion(db, eventId, q.id))} disabled={busy || activeStep || closedEarly}>
                {i + 1}. {q.text} <span className="muted">({q.answers.length} answers)</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </section>
  );
}

function NotMatchedRow({
  text,
  count,
  answers,
  onCount,
}: {
  text: string;
  count: number;
  answers: string[];
  onCount: (rank: number) => void;
}) {
  const [rank, setRank] = useState('1');
  return (
    <li className="feud-notmatched-row">
      <span>
        "{text}" · {count} team(s)
      </span>
      <select aria-label={'Count "' + text + '" as'} value={rank} onChange={(e) => setRank(e.target.value)}>
        {answers.map((a, i) => (
          <option key={i} value={String(i + 1)}>
            {i + 1}. {a}
          </option>
        ))}
      </select>
      <button type="button" onClick={() => onCount(Number(rank))}>
        Count as...
      </button>
    </li>
  );
}

/**
 * Projector view of Family Feud (also used by the big screen, /screen).
 * Runs behind PinGate (staff auth), so it reads content/feud for step 2
 * while phones still have no access to the question, box count, word list, or answers.
 */
export function FeudProjectorView({ db, eventId }: { db: Db; eventId: string }) {
  const nicknames = useNicknames(db, eventId);
  const { rawState, state, list, current: realCurrent } = useGame(db, eventId);
  const rawGame = rawState as Record<string, unknown> | null;
  const practice = isPractice(rawGame);
  const current = practice ? PRACTICE_FEUD_QUESTION : realCurrent;
  const display = useValue<unknown>(db, eventPath('display', eventId));
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const subsAll =
    useValue<Record<string, FeudSubmission>>(
      db,
      practice
        ? feudPracticeSubmissionsPath(eventId)
        : state.questionId
          ? feudSubmissionsPath(eventId, state.questionId)
          : feudSubmissionsPath(eventId, '_none'),
    ) ?? {};
  // #150: in practice only answers saved with the current practice round id count.
  const subs = practice ? practiceAnswersOfRound(subsAll, practiceRoundOf(rawGame)) : subsAll;
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);

  const count = current ? current.answers.length : state.boxCount;
  const teamIds = Object.keys(teams);
  const submittedCount = teamIds.filter((id) => isSubmitted(subs[id])).length;

  const board = readBoard(rawGame?.board);
  const shownByRank = new Map<number, FeudBoardEntry>();
  for (const e of board) shownByRank.set(e.rank, e);

  const revealed = phase === 'revealed';
  const showQuestion = Boolean(current) && (phase === 'shown' || phase === 'open' || phase === 'locked' || phase === 'revealed');
  const showBoard = (phase === 'locked' && board.length > 0) || phase === 'revealed';

  const currentIndex = !practice && current ? list.findIndex((q) => q.id === current.id) : -1;
  const questionLabel =
    !practice && currentIndex >= 0 ? `Question ${currentIndex + 1} of ${list.length}` : null;

  const fact = revealed && !practice && typeof rawGame?.fact === 'string' ? rawGame.fact : '';
  const source = revealed && !practice && typeof rawGame?.source === 'string' ? rawGame.source : '';
  const hideScores = scoresHidden(display);
  const roundTeams: RoundTeam[] = Object.entries(teams).flatMap(([teamId, t]) => {
    const points = resultTotal(subs[teamId]);
    return points === null ? [] : [{ teamId, name: t?.name ?? teamId, points, teamNumber: t?.teamNumber, createdAt: t?.createdAt }];
  });
  const best = revealed && !practice && !hideScores ? bestThisRound(roundTeams) : [];
  const fastest =
    revealed && !hideScores
      ? teamIds
          .map((id) => ({ id, name: teams[id]?.name ?? id, bonus: subs[id]?.result?.bonus ?? 0, teamNumber: teams[id]?.teamNumber, createdAt: teams[id]?.createdAt }))
          .filter((t) => t.bonus > 0)
          .sort((a, b) => b.bonus - a.bonus || compareTeams({ teamNumber: a.teamNumber, createdAt: a.createdAt, name: a.name } as Team, { teamNumber: b.teamNumber, createdAt: b.createdAt, name: b.name } as Team))
      : [];
  const resultsStage = revealed && !practice && rawGame?.resultsShown === true && Boolean(fact || source || best.length > 0);
  const questionText = current?.text || state.questionText;
  // #319: the rule shows with the question (showQuestion), never in the countdown, and never in practice.
  const screenRule = showQuestion && !practice && current?.rule ? current.rule : '';

  return (
    <section className="feud-screen" data-testid="feud-screen" data-phase={phase}>
      <GamePointsBoxes db={db} eventId={eventId} gameId="family-feud" place="screen" />
      <h1>Family Feud</h1>
      {practice && phase !== 'closed' ? (
        <p className="feud-practice-label" data-testid="feud-screen-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {phase === 'closed' ? <p className="feud-screen-wait">Get ready…</p> : null}
      {phase === 'countdown' ? (
        <div className="feud-screen-countdown-wrap" data-testid="feud-screen-countdown-wrap">
          <p className="feud-screen-wait" data-testid="feud-screen-get-ready">Get ready</p>
          <p className="feud-screen-countdown" data-testid="feud-screen-countdown">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}
      {showQuestion && current ? (
        <>
          {questionLabel ? (
            <p className="feud-screen-progress" data-testid="feud-screen-progress">{questionLabel}</p>
          ) : null}
          <p
            className="feud-screen-question"
            data-testid="feud-screen-question"
            data-compact={screenRule || (questionText ?? '').length > 75 ? 'true' : undefined}
            data-rule-long={(questionText ?? '').length > 75 ? 'true' : undefined}
          >
            {questionText}
            {screenRule ? (
              <span className="feud-screen-rule" data-testid="feud-screen-rule">{screenRule}</span>
            ) : null}
          </p>
          {!practice && current ? <ScreenComebackNotice db={db} eventId={eventId} questionId={current.id} /> : null}
          {phase === 'open' || (phase === 'locked' && board.length === 0) ? (
            <BigTimer
              db={db}
              opensAt={state.opensAt}
              endsAt={state.endsAt}
              running={phase === 'open'}
              answered={submittedCount}
              totalTeams={teamIds.length}
            />
          ) : null}
          <FastestTeams
            db={db}
            eventId={eventId}
            fastest={fastest.map((t) => ({ teamId: t.id, points: t.bonus, place: 1 + fastest.filter((o) => o.bonus > t.bonus).length }))}
            teams={teams}
            practice={practice}
            testId="feud-screen-fastest"
          />
          {resultsStage ? (
            <div className="feud-results-stage" data-testid="feud-results-stage">
              {fact || source ? (
                <div className="feud-results-stage-fact" data-testid="feud-screen-fact">
                  {fact ? <p className="feud-results-stage-fact-text">{fact}</p> : null}
                  {source ? (
                    <p className="feud-results-stage-source" data-testid="feud-screen-source">
                      {source}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {best.length > 0 ? (
                <div className="feud-results-stage-best" data-testid="feud-screen-best">
                  <h2>Best this round</h2>
                  <ol>
                    {best.map((t) => (
                      <li key={t.teamId}>
                        <strong>{t.place}.</strong> {formatTeamLabel({ name: t.name }, nicknames.of(t.teamId), { on: nicknames.on })}{' '}
                        <span className="feud-results-stage-points">{t.points}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
            </div>
          ) : showBoard ? (
            <ol className="feud-screen-board" data-testid="feud-screen-board">
              {Array.from({ length: count }, (_, i) => {
                const rank = i + 1;
                const entry = shownByRank.get(rank);
                return (
                  <li key={rank} data-shown={entry ? 'true' : 'false'} data-rank={rank}>
                    <strong>{rank}</strong>
                    {entry ? (
                      <>
                        <span className={'feud-slot-text' + (entry.text.length > 28 ? ' is-long' : '')}>{entry.text}</span>
                        {entry.stat ? <span className={'feud-stat' + (entry.stat.length > 12 ? ' is-long' : '')} data-testid={'feud-screen-stat-' + rank}>{entry.stat}</span> : null}
                        <span className="feud-slot-meta">
                          {typeof entry.points === 'number' ? entry.points + ' pt' : ''}
                          {typeof entry.teamCount === 'number'
                            ? (typeof entry.points === 'number' ? ' · ' : '') + formatTeamCount(entry.teamCount)
                            : ''}
                        </span>
                      </>
                    ) : (
                      <span className="feud-slot-hidden" aria-hidden="true">—</span>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export type { FeudContentQuestion };
