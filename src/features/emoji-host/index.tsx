import { Icon } from '../../components/Icon';
import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import { readSpeedBonus } from '../../lib/domain/bonusPoints';
import { speedBonuses } from '../../lib/domain/speedBonus';
import { useVerseScoring } from '../verse-host/useVerseScoring';
import { useEarlyArrivalClose } from './useEarlyArrivalClose';
import { useOpenAfterCountdown } from './useOpenAfterCountdown';
import { readSubmissions, teamsWithoutAnswer, versePhaseOf, verseStatusPath, verseSubmissionsPath } from '../verse-panel/verseData';
import { BigTimer } from '../../components/BigTimer';
import { FastestTeams } from '../../components/FastestTeams';
import { SoundBlockedNotice } from '../../components/SoundBlockedNotice';
import type { ScoreEntry, Team, TimerSettings } from '../../lib/domain/types';
import {
  CHOICES,
  HOST_PROJECTOR_WARNING,
  PRACTICE_EMOJI_QUESTION,
  PRACTICE_LABEL,
  STEP_COOLDOWN_MS,
  countdownSecondsLeft,
  effectivePhase,
  emojiAnswersPath,
  emojiContentPath,
  emojiGamePath,
  emojiPracticeAnswersPath,
  emojiRevealedPath,
  emojiTimerSeconds,
  inStepCooldown,
  isAnswerInTime,
  isPractice,
  practiceAnswersOfRound,
  practiceRoundOf,
  levelLabel,
  normalizeGameState,
  playOrder,
  readStoredContent,
  secondsLeft,
  isSubmitted,
  correctTeams,
  teamQuestionBonus,
  teamQuestionPoints,
  validateEmojiContent,
  type EmojiAnswer,
  type EmojiGameState,
  type EmojiQuestion,
} from './emojiData';
import { emojiLine } from './emojiLayout';
import {
  mainButtonLabel,
  pressMainButton,
  saveEmojiContent,
  selectQuestion,
  startPractice,
  type ActionResult,
} from './emojiGame';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import './emoji-host.css';

interface PageProps {
  db?: Db;
  eventId?: string;
}

function useValue<T>(db: Db, path: string): T | null {
  const [state, setState] = useState<{ path: string; value: T | null }>({ path, value: null });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value })), [db, path]);
  return state.path === path ? state.value : null;
}

/** After a main-button step finishes on any host device, taps are disabled for this long (shared server clock). */
export const MAIN_BUTTON_COOLDOWN_MS = STEP_COOLDOWN_MS;

/** Emoji Bible Puzzles host page (/host/emoji), behind the staff PIN. ?view=screen shows the projector view. */
export default function EmojiHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const [params] = useSearchParams();
  const screenView = params.get('view') === 'screen';
  return (
    <PinGate title="Emoji Bible Puzzles" db={db} eventId={eventId}>
      {screenView ? <EmojiProjectorView db={db} eventId={eventId} /> : <HostView db={db} eventId={eventId} />}
    </PinGate>
  );
}

function useEmojiGame(db: Db, eventId: string) {
  const rawState = useValue<Partial<EmojiGameState>>(db, emojiGamePath(eventId));
  const rawContent = useValue<unknown>(db, emojiContentPath(eventId));
  const state = normalizeGameState(rawState);
  const questions = useMemo(() => readStoredContent(rawContent), [rawContent]);
  const list = useMemo(() => playOrder(questions), [questions]);
  const current = state.currentQuestionId ? questions.find((q) => q.id === state.currentQuestionId) ?? null : null;
  return { rawState, state, questions, list, current };
}

function HostView({ db, eventId }: { db: Db; eventId: string }) {
  const nicknames = useNicknames(db, eventId);
  const { rawState, state, questions, list, current: realCurrent } = useEmojiGame(db, eventId);
  const practice = isPractice(rawState);
  const current = practice ? PRACTICE_EMOJI_QUESTION : realCurrent;
  const timers = useValue<TimerSettings>(db, eventPath('settings/timers', eventId));
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const log = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId)) ?? {};
  const answersAll =
    useValue<Record<string, EmojiAnswer>>(
      db,
      practice
        ? emojiPracticeAnswersPath(eventId)
        : state.currentQuestionId
          ? emojiAnswersPath(eventId, state.currentQuestionId)
          : eventPath('submissions/emoji/_none', eventId),
    ) ?? {};
  // #150: in practice only answers saved with the current practice round id count.
  const answers = practice ? practiceAnswersOfRound(answersAll, practiceRoundOf(rawState)) : answersAll;
  const currentRevealed =
    useValue<unknown>(
      db,
      !practice && state.currentQuestionId ? emojiRevealedPath(eventId, state.currentQuestionId) : eventPath('games/emoji/revealed/_none', eventId),
    ) === true;

  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);
  // #247: after the countdown the first question (or practice) opens by itself.
  useOpenAfterCountdown(db, eventId, state, now);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const verseOpen = versePhaseOf(useValue<unknown>(db, verseStatusPath(eventId))) === 'open';
  const verseAnswers = useValue<unknown>(db, verseSubmissionsPath(eventId));
  const verseMissing = verseOpen ? teamsWithoutAnswer(teams, readSubmissions(verseAnswers)) : [];
  const [askingStart, setAskingStart] = useState(false);
  useVerseScoring(db, eventId);
  useEarlyArrivalClose(db, eventId);

  const run = async (action: Promise<ActionResult>) => {
    setBusy(true);
    try {
      const r = await action;
      setMessage(r.message);
    } finally {
      setBusy(false);
    }
  };

  const runMain = async (startAnyway = false) => {
    if (busy || inStepCooldown(state, db.now())) return;
    // Starting Game 1 locks the verse, so the host first sees who has not submitted.
    if (phase === 'closed' && !closedEarly && verseMissing.length > 0 && !startAnyway) {
      setAskingStart(true);
      return;
    }
    setAskingStart(false);
    setBusy(true);
    try {
      const r = await pressMainButton(db, eventId, db.now(), {
        status: phase,
        questionId: state.currentQuestionId,
      });
      setMessage(r.message);
    } finally {
      setBusy(false);
    }
  };

  const answeredEntries = Object.entries(answers).filter(([, a]) => a != null);
  const teamIds = Object.keys(teams);
  const totalTeams = teamIds.length;
  const answeredTeamCount = teamIds.filter((id) => isSubmitted(answers[id])).length;
  const allTeamsAnswered = phase === 'open' && totalTeams > 0 && answeredTeamCount >= totalTeams;

  const closedEarly =
    !practice &&
    phase === 'closed' &&
    Boolean(state.currentQuestionId) &&
    state.opensAt !== null &&
    !currentRevealed;

  const unrevealedAnswers =
    !practice &&
    Boolean(state.currentQuestionId) &&
    state.opensAt !== null &&
    answeredEntries.length > 0 &&
    !currentRevealed;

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

  return (
    <section className="page emoji-host">
      <h1>Emoji puzzles</h1>
      <SoundBlockedNotice db={db} eventId={eventId} />
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/emoji" />
      <p className="host-projector-warning" data-testid="host-projector-warning">
        <strong>{HOST_PROJECTOR_WARNING}</strong>
      </p>
      <p className="muted">
        <a href="/screen" target="_blank" rel="noreferrer">Open big screen (/screen)</a>
        {' · '}
        <a href="/host/emoji?view=screen" target="_blank" rel="noreferrer">Open game screen</a>
      </p>

      {message ? <p role="status" data-testid="emoji-message">{message}</p> : null}

      <section className="emoji-card" aria-labelledby="emoji-current-title">
        <h2 id="emoji-current-title">Current question</h2>
        {practice ? (
          <p className="emoji-practice-label" data-testid="emoji-practice-label"><strong>{PRACTICE_LABEL}</strong></p>
        ) : null}
        <p>
          Status: <strong data-testid="emoji-status">{phase}</strong>
          {phase === 'countdown' ? (
            <span data-testid="emoji-host-countdown"> · {countdownSecondsLeft(state.countdownEndsAt, now)} s</span>
          ) : null}
          {phase === 'open' ? (
            <span data-testid="emoji-countdown"> · {secondsLeft(state.endsAt, now)} s</span>
          ) : null}
          {!practice && currentIndex >= 0 ? (
            <span> · Question {currentIndex + 1} of {list.length}</span>
          ) : null}
        </p>
        <p className="muted">
          Timer setting: {emojiTimerSeconds(timers, current?.level ?? 'easy')} s for this question (a change applies to the
          next question opened)
        </p>
        {current ? (
          <div className="emoji-current">
            <p className="emoji-emojis" data-testid="emoji-current-emojis">{current.emojis}</p>
            <p className="muted">Level: {levelLabel(current.level)}</p>
            <ol className="emoji-options">
              {CHOICES.map((c) => (
                <li key={c} className={current.answer === c ? 'emoji-correct' : ''}>
                  <strong>{c}.</strong> {current.options?.[c]}
                  {current.answer === c ? ' ✓' : ''}
                </li>
              ))}
            </ol>
            {current.reference ? <p>Reference: {current.reference}</p> : null}
          </div>
        ) : (
          <p className="muted">No question selected.</p>
        )}
        {closedEarly ? (
          <p role="alert" data-testid="emoji-reveal-first">
            Reveal this question first so team points are not lost.
          </p>
        ) : null}
        <div className="emoji-buttons">
          <button
            type="button"
            className={'emoji-main-button' + (allTeamsAnswered ? ' emoji-all-answered' : '')}
            data-testid="emoji-main-button"
            data-all-answered={allTeamsAnswered ? 'true' : 'false'}
            onClick={() => void runMain()}
            disabled={mainDisabled}
          >
            {mainLabel}
            {allTeamsAnswered ? ' — All teams submitted' : ''}
          </button>
          {!activeStep && !closedEarly ? (
            <button
              type="button"
              data-testid="emoji-start-practice"
              onClick={() => run(startPractice(db, eventId))}
              disabled={busy}
            >
              Start practice (no points)
            </button>
          ) : null}
        </div>
        {askingStart && phase === 'closed' && verseMissing.length > 0 ? (
          <div className="emoji-start-check" role="alertdialog" aria-labelledby="emoji-start-check-title" data-testid="emoji-start-check">
            <h3 id="emoji-start-check-title">
              {verseMissing.length} {verseMissing.length === 1 ? 'team has' : 'teams have'} not submitted the verse
            </h3>
            <p>Starting Game 1 locks the verse. Teams without an answer get 0 points for it.</p>
            <ul>
              {verseMissing.map((t) => (
                <li key={t.id}><TeamLabel team={t} nickname={nicknames.of(t.id)} on={nicknames.on} /></li>
              ))}
            </ul>
            <div className="emoji-buttons">
              <button type="button" onClick={() => setAskingStart(false)}>
                Wait
              </button>
              <button type="button" onClick={() => void runMain(true)}>
                Start anyway
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="emoji-card" aria-labelledby="emoji-answers-title">
        <h2 id="emoji-answers-title">
          Answers ({answeredTeamCount} of {totalTeams} teams submitted)
        </h2>
        {answeredEntries.length === 0 ? <p className="muted">No answers yet.</p> : null}
        <ul className="emoji-answers" data-testid="emoji-answers">
          {answeredEntries.map(([teamId, a]) => {
            const name = teams[teamId] ? formatTeamLabel(teams[teamId], nicknames.of(teamId), { on: nicknames.on }) : teamId;
            const inTime = isAnswerInTime(a, state);
            const correct = current ? a.choice === current.answer : false;
            return (
              <li key={teamId}>
                <strong>{name}</strong>: {a.choice}
                {!inTime ? ' (late)' : isSubmitted(a) ? '' : ' (not submitted)'}
                {phase === 'revealed' && inTime ? (correct ? ' · correct' : ' · wrong') : ''}
                {phase === 'revealed' && inTime && current && !practice ? ' · ' + teamQuestionPoints(log, current.id, teamId) + ' pt' : ''}
                {phase === 'revealed' && current && teamQuestionBonus(log, current.id, teamId) > 0
                  ? ' (with +' + teamQuestionBonus(log, current.id, teamId) + ' speed bonus)'
                  : ''}
                {phase === 'revealed' && inTime && practice ? ' · no points' : ''}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="emoji-card" aria-labelledby="emoji-list-title">
        <h2 id="emoji-list-title">Questions in play order ({list.length})</h2>
        {list.length === 0 ? <p className="muted">No questions imported yet.</p> : null}
        <ol className="emoji-list">
          {list.map((q, i) => (
            <li key={q.id} className={q.id === state.currentQuestionId ? 'emoji-selected' : ''}>
              <button type="button" onClick={() => run(selectQuestion(db, eventId, q.id))} disabled={busy || activeStep || unrevealedAnswers}>
                {i + 1}. {q.emojis} <span className="muted">({levelLabel(q.level)})</span>
              </button>
            </li>
          ))}
        </ol>
        {questions.length > list.length ? (
          <p className="muted">{questions.length - list.length} question(s) not selected.</p>
        ) : null}
      </section>

      <ImportBox db={db} eventId={eventId} onSaved={setMessage} />
    </section>
  );
}

function ImportBox({ db, eventId, onSaved }: { db: Db; eventId: string; onSaved: (m: string) => void }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<EmojiQuestion[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const check = () => {
    const result = validateEmojiContent(text);
    setErrors(result.errors);
    setPreview(result.ok ? result.questions : null);
  };

  const save = () => {
    if (!preview) return;
    saveEmojiContent(db, eventId, preview)
      .then(() => {
        onSaved('Saved ' + preview.length + ' question(s).');
        setPreview(null);
        setText('');
      })
      .catch(() => setErrors(['Could not save questions.']));
  };

  return (
    <section className="emoji-card" aria-labelledby="emoji-import-title">
      <h2 id="emoji-import-title">Import questions (JSON)</h2>
      <p className="muted">Paste a JSON array of questions. Each needs id, level, emojis, options A–D and answer.</p>
      <textarea
        aria-label="Questions JSON"
        rows={6}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder='[{"id":"q1","level":"easy","emojis":"...","options":{"A":"...","B":"...","C":"...","D":"..."},"answer":"A","reference":"...","selected":true}]'
      />
      <div className="emoji-buttons">
        <button type="button" onClick={check}>Check</button>
        {preview ? <button type="button" onClick={save}>Save questions</button> : null}
      </div>
      {errors.length > 0 ? (
        <ul className="emoji-errors" role="alert">
          {errors.map((err, i) => <li key={i}>{err}</li>)}
        </ul>
      ) : null}
      {preview ? (
        <p data-testid="emoji-import-preview">Valid: {preview.length} question(s) ready to save.</p>
      ) : null}
    </section>
  );
}

/**
 * #125: choices longer than this get smaller text on the projector, so the
 * question, all 4 choices and the points boxes fit at 1280x720 and 1920x1080.
 */
const LONG_CHOICE_CHARS = 60;

function longChoices(options: EmojiQuestion['options'] | undefined): boolean {
  if (!options) return false;
  return CHOICES.some((c) => (options[c] ?? '').trim().length > LONG_CHOICE_CHARS);
}

/** T93: up to this many letters in every choice, the choices get the largest text. */
const SHORT_CHOICE_CHARS = 24;

function choiceSize(options: EmojiQuestion['options'] | undefined): 'short' | 'medium' | 'long' {
  if (longChoices(options)) return 'long';
  return CHOICES.every((c) => (options?.[c] ?? '').trim().length <= SHORT_CHOICE_CHARS) ? 'short' : 'medium';
}

/** An emoji puzzle on one line. Long ones get smaller (--emoji-count). */
function EmojiRow({ emojis }: { emojis: string }) {
  const { line, count } = emojiLine(emojis);
  return (
    <p
      className="emoji-screen-emojis"
      data-testid="emoji-screen-emojis"
      style={{ '--emoji-count': String(count) } as React.CSSProperties}
    >
      {line}
    </p>
  );
}

/**
 * Projector view of Emoji Bible Puzzles (also used by the big screen, /screen).
 * Runs behind PinGate (staff auth), so it reads content/emoji directly for step 2
 * while phones still have no access to the question or choices.
 */

/** Lines of text in an element, from the tops of the text rectangles. */
function textLines(el: Element): number {
  const range = document.createRange();
  range.selectNodeContents(el);
  // jsdom has no layout and no getClientRects on a range.
  if (typeof range.getClientRects !== 'function') return 1;
  const tops: number[] = [];
  for (const r of Array.from(range.getClientRects())) {
    if (r.width > 0 && r.height > 0 && !tops.some((t) => Math.abs(t - r.top) < 4)) tops.push(r.top);
  }
  return tops.length;
}

/**
 * T133 (#337): after the reveal, an answer on the green bar that would take more than two lines gets a
 * smaller text size (90% of its size). If the choices would still run into the bar, it gets smaller
 * again until there is a gap of at least 1vh and every choice text is inside its card. The size from CSS comes back when it fits again.
 */
function useAnswerBarFit(ref: React.RefObject<HTMLParagraphElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Long choices that no longer fit in their cards, for example when a long answer makes the bar taller.
    const choicesOverflow = () =>
      Array.from(el.parentElement?.querySelectorAll('.emoji-screen-options li') ?? []).some((li) => {
        const box = li.getBoundingClientRect();
        return Array.from(li.querySelectorAll('.emoji-choice-text, .emoji-choice-letter')).some((part) => {
          const r = part.getBoundingClientRect();
          return r.height > 0 && (r.bottom > box.bottom + 0.5 || r.top < box.top - 0.5);
        });
      });
    const choicesRunIntoBar = () => {
      const options = el.parentElement?.querySelector('.emoji-screen-options');
      if (!options) return false;
      return options.getBoundingClientRect().bottom > el.getBoundingClientRect().top - 0.01 * window.innerHeight;
    };
    const fit = () => {
      el.style.fontSize = '';
      if (!window.matchMedia('(min-width: 900px)').matches) return;
      const base = parseFloat(getComputedStyle(el).fontSize);
      let size = base;
      // One step smaller is enough for the rule; after that only an overlap makes it smaller.
      if (textLines(el) > 2) {
        size = base * 0.9;
        el.style.fontSize = size.toFixed(2) + 'px';
      }
      for (let step = 0; step < 40; step++) {
        if (!choicesRunIntoBar() && !choicesOverflow()) return;
        if (size <= base * 0.45) return;
        size *= 0.95;
        el.style.fontSize = size.toFixed(2) + 'px';
      }
    };
    fit();
    window.addEventListener('resize', fit);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    if (el.parentElement) observer?.observe(el.parentElement);
    return () => {
      window.removeEventListener('resize', fit);
      observer?.disconnect();
      el.style.fontSize = '';
    };
  }, [ref, key]);
}

export function EmojiProjectorView({ db, eventId }: { db: Db; eventId: string }) {
  const { rawState, state, list, current: realCurrent } = useEmojiGame(db, eventId);
  const practice = isPractice(rawState);
  const current = practice ? PRACTICE_EMOJI_QUESTION : realCurrent;
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const answersAll =
    useValue<Record<string, EmojiAnswer>>(
      db,
      practice
        ? emojiPracticeAnswersPath(eventId)
        : state.currentQuestionId
          ? emojiAnswersPath(eventId, state.currentQuestionId)
          : eventPath('submissions/emoji/_none', eventId),
    ) ?? {};
  // #150: in practice only answers saved with the current practice round id count.
  const answers = practice ? practiceAnswersOfRound(answersAll, practiceRoundOf(rawState)) : answersAll;
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);
  const revealed = phase === 'revealed';
  const speedBonus = useValue<unknown>(db, eventPath('settings/speedBonus', eventId));
  const fastest =
    revealed && current
      ? speedBonuses(correctTeams(answers, current.answer, state), readSpeedBonus(speedBonus)).filter((t) => t.teamId in teams)
      : [];
  const showQuestion = Boolean(current) && (phase === 'shown' || phase === 'open' || phase === 'locked' || phase === 'revealed');
  const currentIndex = !practice && current ? list.findIndex((q) => q.id === current.id) : -1;
  const answerRef = useRef<HTMLParagraphElement>(null);
  const answerText =
    revealed && current
      ? 'Answer: ' + current.answer + '. ' + (current.options?.[current.answer] ?? '') + (current.reference ? ' (' + current.reference + ')' : '')
      : '';
  useAnswerBarFit(answerRef, answerText);

  const questionLabel =
    !practice && currentIndex >= 0 ? `Question ${currentIndex + 1} of ${list.length}` : null;

  return (
    <section
      className={'emoji-screen' + (showQuestion && current ? ' emoji-screen-question' : '')}
      data-testid="emoji-screen"
      data-phase={phase}
    >
      <GamePointsBoxes db={db} eventId={eventId} gameId="emoji" place="screen" />
      <h1>Emoji Bible Puzzles</h1>
      {practice && phase !== 'closed' ? (
        <p className="emoji-practice-label" data-testid="emoji-screen-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {phase === 'closed' ? <p className="emoji-screen-wait">Get ready…</p> : null}
      {phase === 'countdown' ? (
        <div className="emoji-screen-countdown-wrap" data-testid="emoji-screen-countdown-wrap">
          <p className="emoji-screen-wait" data-testid="emoji-screen-get-ready">Get ready</p>
          <p className="emoji-screen-countdown" data-testid="emoji-screen-countdown">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}
      {showQuestion && current ? (
        <>
          {questionLabel ? (
            <p className="emoji-screen-progress" data-testid="emoji-screen-progress">{questionLabel}</p>
          ) : null}
          <EmojiRow emojis={current.emojis} />
          {phase === 'open' || phase === 'locked' ? (
            <BigTimer
              db={db}
              opensAt={state.opensAt}
              endsAt={state.endsAt}
              running={phase === 'open'}
              answered={Object.keys(teams).filter((id) => isSubmitted(answers[id])).length}
              totalTeams={Object.keys(teams).length}
            />
          ) : null}
          <ol
            className={
              'emoji-screen-options' +
              (longChoices(current.options) ? ' emoji-screen-options-long' : '')
            }
            data-long-choices={longChoices(current.options) ? 'true' : undefined}
            data-choice-size={choiceSize(current.options)}
          >
            {CHOICES.map((c) => (
              <li key={c} className={revealed && current.answer === c ? 'emoji-correct' : revealed ? 'emoji-dim' : ''}>
                <strong className="emoji-choice-letter" data-choice={c}>{c}</strong>{' '}
                <span className="emoji-choice-text">{current.options?.[c]}</span>
                {revealed && current.answer === c ? (
                  <Icon name="check" className="emoji-correct-check" />
                ) : null}
              </li>
            ))}
          </ol>
          {revealed ? (
            <p ref={answerRef} className="emoji-screen-answer" data-testid="emoji-screen-answer">
              {answerText}
            </p>
          ) : null}
          <FastestTeams db={db} eventId={eventId} fastest={fastest} teams={teams} practice={practice} testId="emoji-screen-fastest" />
        </>
      ) : null}
    </section>
  );
}
