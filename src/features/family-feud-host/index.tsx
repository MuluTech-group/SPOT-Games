import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectorBrand } from '../../components/brand/ProjectorBrand';
import { useSearchParams } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import { BigTimer } from '../../components/BigTimer';
import type { Team } from '../../lib/domain/types';
import {
  PRACTICE_FEUD_QUESTION,
  PRACTICE_LABEL,
  bestThisRound,
  readBoard,
  readOneByOneChoice,
  readPracticeBoard,
  resultTotal,
  saveOneByOneChoice,
  scoresHidden,
  type RoundTeam,
  feudContentPath,
  feudGamePath,
  isPractice,
  feudSubmissionsPath,
  feudPracticeSubmissionsPath,
  normalizeGameState,
  playOrder,
  readStoredQuestions,
  scoringDueAt,
  secondsLeft,
  toList,
  type FeudContentQuestion,
  type FeudGameState,
  type FeudSubmission,
} from './feudData';
import {
  countAs,
  groupNotMatched,
  revealNextAnswer,
  revealProgress,
  setResultsShown,
  mainButtonLabel,
  pressMainButton,
  scoreIfDue,
  selectQuestion,
  startPractice,
} from './feudGame';
import './family-feud.css';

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
  return { state, questions, list, current };
}

function useSubmissions(db: Db, eventId: string, questionId: string | null) {
  return (
    useValue<Record<string, FeudSubmission>>(
      db,
      questionId ? feudSubmissionsPath(eventId, questionId) : feudSubmissionsPath(eventId, '_none'),
    ) ?? {}
  );
}

/** After a main-button step finishes, taps are ignored for this long, so a quick second tap cannot hit the next step. */
export const MAIN_BUTTON_COOLDOWN_MS = 700;

/** After a one-by-one reveal tap finishes, ignore taps for this long so a double tap cannot reveal two answers. */
export const REVEAL_BUTTON_COOLDOWN_MS = 400;

/**
 * After "Reveal next" or "Show all" is tapped, changes to "Reveal one by one" are ignored for this long:
 * those buttons disappear once every answer is shown, so the second tap of a double tap can land on the checkbox.
 */
export const ONE_BY_ONE_IGNORE_MS = 600;

/** Teams with a saved result for the current question; empty while scores are hidden. */
function revealedRoundTeams(
  teams: Record<string, Team>,
  subs: Record<string, FeudSubmission>,
  hideScores: boolean,
): RoundTeam[] {
  if (hideScores) return [];
  return Object.entries(teams).flatMap(([teamId, t]) => {
    const points = resultTotal(subs[teamId]);
    return points === null ? [] : [{ teamId, name: t?.name ?? teamId, points }];
  });
}

function HostView({ db, eventId }: { db: Db; eventId: string }) {
  const { state, list, current: realCurrent } = useGame(db, eventId);
  const rawGame = useValue<Record<string, unknown>>(db, feudGamePath(eventId));
  const practice = isPractice(rawGame);
  const current = practice ? PRACTICE_FEUD_QUESTION : realCurrent;
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const subs = useSubmissions(db, eventId, state.questionId);
  const display = useValue<unknown>(db, eventPath('display', eventId));
  const now = useNow(db, 250);
  const [message, setMessage] = useState<string | null>(null);
  const [mainBusy, setMainBusy] = useState(false);
  const mainInFlight = useRef(false);
  const mainCooldownUntil = useRef(0);
  const mainTimer = useRef<number | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const revealInFlight = useRef(false);
  const revealCooldownUntil = useRef(0);
  const revealTimer = useRef<number | null>(null);
  const revealStepTappedAt = useRef(Number.NEGATIVE_INFINITY);
  const [oneByOne, setOneByOne] = useState<boolean>(() => readOneByOneChoice());

  useEffect(
    () => () => {
      if (mainTimer.current !== null) window.clearTimeout(mainTimer.current);
      if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    },
    [],
  );

  const run = (p: Promise<{ message: string }>) => {
    p.then((r) => setMessage(r.message)).catch(() => setMessage('Could not save. Check the connection and try again.'));
  };

  // One tap, one step: ignore taps while a step is running and for a short cooldown after it,
  // and send the step the button was showing so the action does nothing if the game already moved on.
  const tapMainButton = () => {
    if (mainInFlight.current || Date.now() < mainCooldownUntil.current) return;
    mainInFlight.current = true;
    setMainBusy(true);
    const expected = { status: state.status, questionId: state.questionId };
    pressMainButton(db, eventId, expected, { oneByOne })
      .then((r) => setMessage(r.message))
      .catch(() => setMessage('Could not save. Check the connection and try again.'))
      .finally(() => {
        mainInFlight.current = false;
        mainCooldownUntil.current = Date.now() + MAIN_BUTTON_COOLDOWN_MS;
        if (mainTimer.current !== null) window.clearTimeout(mainTimer.current);
        mainTimer.current = window.setTimeout(() => {
          mainTimer.current = null;
          setMainBusy(false);
        }, MAIN_BUTTON_COOLDOWN_MS);
      });
  };

  const tapRevealStep = (showAll: boolean) => {
    revealStepTappedAt.current = Date.now();
    if (revealInFlight.current || Date.now() < revealCooldownUntil.current) return;
    revealInFlight.current = true;
    setRevealBusy(true);
    revealNextAnswer(db, eventId, showAll)
      .then((r) => setMessage(r.message))
      .catch(() => setMessage('Could not save. Check the connection and try again.'))
      .finally(() => {
        revealInFlight.current = false;
        revealCooldownUntil.current = Date.now() + REVEAL_BUTTON_COOLDOWN_MS;
        if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
        revealTimer.current = window.setTimeout(() => {
          revealTimer.current = null;
          setRevealBusy(false);
        }, REVEAL_BUTTON_COOLDOWN_MS);
      });
  };

  // The host device scores every team by itself once the time (plus grace) is over.
  const due = scoringDueAt(state);
  useEffect(() => {
    if (due === null || now < due) return;
    scoreIfDue(db, eventId).catch(() => undefined);
  }, [db, eventId, due, now]);

  const teamIds = Object.keys(teams);
  const answering = teamIds.filter((id) => {
    const boxes = toList<unknown>(subs[id]?.boxes);
    return boxes.some((b) => typeof b === 'string' && b.trim() !== '');
  }).length;
  const index = state.questionId ? list.findIndex((q) => q.id === state.questionId) : -1;
  // After Next on the last question, the state is closed with that question still selected and its times kept.
  const allPlayed =
    state.status === 'closed' && list.length > 0 && index === list.length - 1 && state.opensAt !== null;
  const label = allPlayed ? 'All questions played' : mainButtonLabel(state.status);
  const busy = state.status === 'open' || state.status === 'locked';
  const left = secondsLeft(state.endsAt, now);
  const scored = state.status === 'locked' || state.status === 'revealed';
  const notMatched = scored ? groupNotMatched(subs) : [];
  // A practice question closed before its reveal (for example with Close game on /host,
  // which writes only status 'closed' and keeps opensAt). Starting practice again here
  // would clear the unrevealed practice answers, so hide Start practice.
  // One by one: answers of the revealed board that are not shown yet.
  const progress =
    state.status === 'revealed' && current ? revealProgress(rawGame, current.answers.length, practice) : { shown: 0, total: 0 };
  const pendingReveal = state.status === 'revealed' && progress.shown < progress.total;
  // T37 stage: the fun fact and "Best this round" replace the board on the projector when the host asks.
  const resultsShown = rawGame?.resultsShown === true;
  const hostBest = bestThisRound(revealedRoundTeams(teams, subs, scoresHidden(display)));
  const hasResults =
    state.status === 'revealed' &&
    !practice &&
    current !== null &&
    Boolean(current.fact || current.source || hostBest.length > 0);
  const practiceClosedUnrevealed =
    practice && state.status === 'closed' && state.questionId !== null && state.opensAt !== null;

  return (
    <section className="page feud-host">
      <h1>Family Feud</h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/family-feud" />
      <p>
        <a href="?view=screen" target="_blank" rel="noreferrer">Open projector view</a>
      </p>
      {message ? <p role="status" className="feud-message">{message}</p> : null}

      <section className="feud-card" aria-labelledby="feud-current-title">
        <h2 id="feud-current-title">Current question</h2>
        {practice ? (
          <p className="feud-practice-label" data-testid="feud-practice-label"><strong>{PRACTICE_LABEL}</strong></p>
        ) : null}
        <p data-testid="feud-status">
          Status: <strong>{state.status}</strong>
          {state.status === 'open' ? <span data-testid="feud-countdown"> · {left === 0 ? "Time's up" : left + ' s'}</span> : null}
        </p>
        {current ? (
          <div>
            <p className="feud-question" data-testid="feud-current-text">{current.text}</p>
            <p className="muted">
              {practice ? 'Practice: 4 plain boxes, no word list' : current.answers.length + ' answer(s) · multiplier x' + current.multiplier}
            </p>
            <ol className="feud-board">
              {current.answers.map((a, i) => (
                <li key={i}>
                  {i + 1}. {a.text}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="muted">No question selected.</p>
        )}
        <p data-testid="feud-answering">
          {answering} of {teamIds.length} teams answering
        </p>
        <div className="feud-buttons">
          <button
            type="button"
            className="btn btn-primary feud-main-button"
            data-testid="feud-main-button"
            onClick={tapMainButton}
            disabled={(list.length === 0 && !practice) || (allPlayed && !practice) || mainBusy}
            aria-busy={mainBusy}
          >
            {label}
          </button>
          {pendingReveal ? (
            <div className="feud-buttons feud-reveal-steps" data-testid="feud-reveal-steps">
              <button
                type="button"
                className="btn"
                data-testid="feud-reveal-next"
                onClick={() => tapRevealStep(false)}
                disabled={revealBusy}
                aria-busy={revealBusy}
              >
                Reveal next ({progress.shown} of {progress.total} shown)
              </button>
              <button
                type="button"
                className="btn"
                data-testid="feud-show-all"
                onClick={() => tapRevealStep(true)}
                disabled={revealBusy}
                aria-busy={revealBusy}
              >
                Show all
              </button>
            </div>
          ) : null}
          {hasResults && !pendingReveal ? (
            <button
              type="button"
              className="btn feud-results-toggle"
              data-testid="feud-results-toggle"
              aria-pressed={resultsShown}
              onClick={() => run(setResultsShown(db, eventId, !resultsShown))}
            >
              {resultsShown ? 'Show the board on the projector' : 'Show fun fact and top teams'}
            </button>
          ) : null}
          <label className="feud-one-by-one">
            <input
              type="checkbox"
              data-testid="feud-one-by-one"
              checked={oneByOne}
              onChange={(e) => {
                if (Date.now() - revealStepTappedAt.current < ONE_BY_ONE_IGNORE_MS) {
                  // Stray second tap of a double tap: keep the choice and put the checkbox back.
                  e.target.checked = oneByOne;
                  return;
                }
                setOneByOne(e.target.checked);
                saveOneByOneChoice(e.target.checked);
              }}
            />
            Reveal one by one
          </label>
          {state.status !== 'open' && state.status !== 'locked' && !practiceClosedUnrevealed ? (
            <div className="feud-buttons">
              <button type="button" className="btn" data-testid="feud-start-practice" onClick={() => run(startPractice(db, eventId))}>
                Start practice
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {scored && current ? (
        <section className="feud-card" aria-labelledby="feud-scores-title">
          <h2 id="feud-scores-title">Scores</h2>
          <ul className="feud-scores">
            {teamIds
              .filter((id) => subs[id]?.result)
              .sort((a, b) => (subs[b]?.result?.total ?? 0) - (subs[a]?.result?.total ?? 0))
              .map((id) => (
                <li key={id}>
                  {teams[id]?.name ?? id}: {subs[id]?.result?.total ?? 0}
                </li>
              ))}
          </ul>
        </section>
      ) : null}

      {scored && current && !practice ? (
        <section className="feud-card" aria-labelledby="feud-notmatched-title">
          <h2 id="feud-notmatched-title">Not matched</h2>
          <p className="muted">Optional: count a missed text as one of the answers. Every team is rescored once.</p>
          {notMatched.length === 0 ? <p className="muted">Every typed answer matched.</p> : null}
          <ul className="feud-notmatched">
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
        </section>
      ) : null}

      <section className="feud-card" aria-labelledby="feud-list-title">
        <h2 id="feud-list-title">Questions in play order ({list.length})</h2>
        {list.length === 0 ? <p className="muted">No ready Family Feud questions yet.</p> : null}
        <ol className="feud-list">
          {list.map((q, i) => (
            <li key={q.id} className={q.id === state.questionId ? 'feud-selected' : ''}>
              <button type="button" onClick={() => run(selectQuestion(db, eventId, q.id))} disabled={busy}>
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

/** Projector view of Family Feud (also used by the big screen, /screen). */
export function FeudProjectorView({ db, eventId }: { db: Db; eventId: string }) {
  const { state, current: realCurrent } = useGame(db, eventId);
  const rawGame = useValue<Record<string, unknown>>(db, feudGamePath(eventId));
  const practice = isPractice(rawGame);
  const current = practice ? PRACTICE_FEUD_QUESTION : realCurrent;
  const display = useValue<unknown>(db, eventPath('display', eventId));
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const subs =
    useValue<Record<string, FeudSubmission>>(
      db,
      state.questionId && !practice ? feudSubmissionsPath(eventId, state.questionId) : feudSubmissionsPath(eventId, '_none'),
    ) ?? {};
  const answerSubs =
    useValue<Record<string, FeudSubmission>>(
      db,
      practice
        ? feudPracticeSubmissionsPath(eventId)
        : state.questionId
          ? feudSubmissionsPath(eventId, state.questionId)
          : feudSubmissionsPath(eventId, '_none'),
    ) ?? {};
  const answeredTeams = Object.keys(answerSubs).filter((id) =>
    toList<unknown>(answerSubs[id]?.boxes).some((b) => typeof b === 'string' && b.trim() !== ''),
  );
  const revealed = state.status === 'revealed';
  const visible = state.questionId !== null && state.status !== 'closed';
  // Answers come only from the public state, which gets them at the reveal (T37).
  // One by one: an answer not shown yet is not in the public state, so its slot shows the number only.
  const shownText = new Map<number, string>();
  if (revealed) {
    if (practice) {
      const pb = readPracticeBoard(rawGame?.practiceBoard);
      if (pb) pb.forEach((t, i) => t && shownText.set(i + 1, t));
      else PRACTICE_FEUD_QUESTION.answers.forEach((a, i) => shownText.set(i + 1, a.text));
    } else if (rawGame && rawGame.board !== undefined && rawGame.board !== null) {
      for (const e of readBoard(rawGame.board)) shownText.set(e.rank, e.text);
    } else {
      // A board revealed before this version has no public copy: show it from the question.
      (current?.answers ?? []).forEach((a, i) => shownText.set(i + 1, a.text));
    }
  }
  const count = practice ? PRACTICE_FEUD_QUESTION.answers.length : (current?.answers.length ?? state.boxCount);
  // Reveal from the last rank up to number 1.
  const fromBottom = Array.from({ length: count }, (_, i) => ({ rank: i + 1, text: shownText.get(i + 1) ?? '' })).reverse();
  const fact = revealed && !practice && typeof rawGame?.fact === 'string' ? rawGame.fact : '';
  const source = revealed && !practice && typeof rawGame?.source === 'string' ? rawGame.source : '';
  const hideScores = scoresHidden(display);
  const roundTeams: RoundTeam[] = Object.entries(teams).flatMap(([teamId, t]) => {
    const points = resultTotal(subs[teamId]);
    return points === null ? [] : [{ teamId, name: t?.name ?? teamId, points }];
  });
  const best = revealed && !practice && !hideScores ? bestThisRound(roundTeams) : [];
  // After the reveal the projector shows the board only. The fun fact and top teams come
  // after the board, as their own stage INSTEAD of the board, when the host shows them (#102 review).
  const resultsStage = revealed && !practice && rawGame?.resultsShown === true && Boolean(fact || source || best.length > 0);

  return (
    <section className="feud-screen" data-testid="feud-screen">
      <h1>Family Feud</h1>
      {practice && visible ? (
        <p className="feud-practice-label" data-testid="feud-screen-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {!visible ? <p className="feud-screen-wait">Get ready…</p> : null}
      {visible ? (
        <>
          <p className="feud-screen-question" data-testid="feud-screen-question">{state.questionText}</p>
          {state.status === 'open' ? (
            <BigTimer
              db={db}
              opensAt={state.opensAt}
              endsAt={state.endsAt}
              running={state.status === 'open'}
              answered={answeredTeams.filter((id) => id in teams).length}
              totalTeams={Object.keys(teams).length}
            />
          ) : null}
          {state.status === 'locked' ? <p className="feud-screen-timer">Answers locked</p> : null}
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
                        <strong>{t.place}.</strong> {t.name}{' '}
                        <span className="feud-results-stage-points">{t.points}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
            </div>
          ) : revealed ? (
            <ol className="feud-screen-board" data-testid="feud-screen-board">
              {fromBottom.map((a) => (
                <li key={a.rank} data-shown={a.text ? 'true' : 'false'}>
                  <strong>{a.rank}</strong> {a.text}
                </li>
              ))}
            </ol>
          ) : (
            <ol className="feud-screen-board" aria-label="Hidden answers">
              {Array.from({ length: count }, (_, i) => (
                <li key={i}>{i + 1}</li>
              ))}
            </ol>
          )}
        </>
      ) : null}
      <ProjectorBrand />
    </section>
  );
}

export type { FeudContentQuestion };
