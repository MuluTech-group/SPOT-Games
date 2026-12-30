import { Icon } from '../../components/Icon';
import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  meaningOf,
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
            {meaningOf(current) ? (
              <p className="emoji-host-meaning" data-testid="emoji-host-meaning">Meaning: {meaningOf(current)}</p>
            ) : null}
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

/** Pixels of `min(a cqi, b vh)` inside the emoji screen (a container with inline-size). */
function minCqiVh(host: Element, a: number, b: number): number {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:' + a + 'cqi;height:' + b + 'vh';
  host.appendChild(probe);
  const r = probe.getBoundingClientRect();
  probe.remove();
  return Math.min(r.width, r.height);
}

/** True when a choice text or letter is outside its card, or choice rows overlap each other. */
function choicesDoNotFit(options: Element | null | undefined): boolean {
  if (!options) return false;
  const lis = Array.from(options.querySelectorAll('li'));
  const texts = lis.map((li) => {
    const box = li.getBoundingClientRect();
    const parts = Array.from(li.querySelectorAll('.emoji-choice-text, .emoji-choice-letter'))
      .map((part) => part.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    for (const r of parts) {
      if (r.bottom > box.bottom + 0.05 || r.top < box.top - 0.05 || r.right > box.right + 0.05 || r.left < box.left - 0.05) {
        return null;
      }
    }
    return parts;
  });
  if (texts.some((t) => t === null)) return true;
  // Text of one choice reaching into the text of a choice in the other row.
  for (let i = 0; i < lis.length; i++) {
    for (let j = i + 1; j < lis.length; j++) {
      const a = lis[i].getBoundingClientRect();
      const b = lis[j].getBoundingClientRect();
      const sameRow = a.top < b.bottom - 1 && b.top < a.bottom - 1;
      if (sameRow) continue;
      for (const ra of texts[i] ?? []) {
        for (const rb of texts[j] ?? []) {
          if (ra.top < rb.bottom - 0.5 && rb.top < ra.bottom - 0.5 && ra.left < rb.right - 0.5 && rb.left < ra.right - 0.5) return true;
        }
      }
    }
  }
  return false;
}

/**
 * T133 (#337): after the reveal on the big screen, the choices and the answer on the green bar are fitted.
 * - The answer gets a smaller text size only when it would take more than two lines, and never smaller
 *   than before this change (min(2.8cqi, 3.8vh), or min(2cqi, 2.6vh) with long choices).
 * - The choice text starts at the size from CSS. While a choice text does not fit in its card, the
 *   choices get 5% smaller, down to the size from before the reveal (min(3cqi, 4vh) medium,
 *   min(2.3cqi, 2.9vh) long). The answer is not made smaller to make room for the choices.
 * - If the choices still do not fit, the bar's min-height and then the margins around the emojis get smaller.
 * It runs again when the points boxes, the fastest teams or the window change the space.
 */
function useAnswerBarFit(ref: React.RefObject<HTMLParagraphElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const screen = el.parentElement;
    const options = screen?.querySelector<HTMLElement>('.emoji-screen-options') ?? null;
    const emojis = screen?.querySelector<HTMLElement>('.emoji-screen-emojis') ?? null;
    const reset = () => {
      el.style.fontSize = '';
      el.style.minHeight = '';
      el.style.marginTop = '';
      el.style.marginBottom = '';
      if (options) {
        options.style.fontSize = '';
        options.style.rowGap = '';
      }
      if (emojis) {
        emojis.style.marginTop = '';
        emojis.style.marginBottom = '';
      }
    };
    // Our own changes (a smaller bar, smaller emoji margins) also change the height of the options.
    // Fit again only when something else changed: the window, the screen, the options' width, the
    // points boxes, the fastest teams or the text.
    let lastInputs = '';
    const inputs = () =>
      [
        window.innerWidth,
        window.innerHeight,
        screen?.clientWidth,
        screen?.clientHeight,
        options?.clientWidth,
        screen?.querySelector('.game-points') ? 1 : 0,
        screen?.querySelector('.fastest-teams') ? 1 : 0,
        options?.textContent,
        el.textContent,
      ].join('|');
    const fit = (force = false) => {
      const now = inputs();
      if (!force && now === lastInputs) return;
      lastInputs = now;
      reset();
      if (!screen || !window.matchMedia('(min-width: 900px)').matches) return;
      if (screen.getAttribute('data-phase') !== 'revealed') return;
      const long = options?.getAttribute('data-choice-size') === 'long';

      // The answer: smaller only for more than two lines, never below its size before this change.
      const answerBase = parseFloat(getComputedStyle(el).fontSize);
      const answerFloor = Math.min(answerBase, long ? minCqiVh(screen, 2, 2.6) : minCqiVh(screen, 2.8, 3.8));
      let answerSize = answerBase;
      if (textLines(el) > 2) {
        // Try smaller sizes, down to the size before this change. Keep the smaller size only when it
        // brings the answer to two lines; otherwise the answer keeps the larger size from CSS.
        for (let step = 0; step < 20; step++) {
          const next = Math.max(answerFloor, answerSize * 0.9);
          if (next >= answerSize - 0.01) break;
          answerSize = next;
          el.style.fontSize = answerSize.toFixed(2) + 'px';
          if (textLines(el) <= 2) break;
        }
        if (textLines(el) > 2) {
          answerSize = answerBase;
          el.style.fontSize = '';
        }
      }
      // The answer text stays inside the bar: if more than two lines do not fit in it, make it smaller,
      // never below the size before this change.
      const answerTextFits = () => {
        const range = document.createRange();
        range.selectNodeContents(el);
        if (typeof range.getClientRects !== 'function') return true;
        const rs = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
        if (!rs.length) return true;
        const box = el.getBoundingClientRect();
        return Math.min(...rs.map((r) => r.top)) >= box.top - 0.5 && Math.max(...rs.map((r) => r.bottom)) <= box.bottom + 0.5;
      };
      for (let step = 0; step < 20 && !answerTextFits(); step++) {
        const next = Math.max(answerFloor, answerSize * 0.95);
        if (next >= answerSize - 0.01) break;
        answerSize = next;
        el.style.fontSize = answerSize.toFixed(2) + 'px';
      }

      if (!options) return;
      // The choices: 5% smaller per step while a choice does not fit in its card.
      const choiceBase = parseFloat(getComputedStyle(options).fontSize);
      const size = options.getAttribute('data-choice-size');
      const preReveal = size === 'long' ? minCqiVh(screen, 2.3, 2.9) : size === 'medium' ? minCqiVh(screen, 3, 4) : choiceBase;
      const choiceFloor = Math.min(choiceBase, preReveal);
      let choiceSize = choiceBase;
      for (let step = 0; step < 40 && choicesDoNotFit(options); step++) {
        if (choiceSize <= choiceFloor + 0.01) break;
        choiceSize = Math.max(choiceFloor, choiceSize * 0.95);
        options.style.fontSize = choiceSize.toFixed(2) + 'px';
      }

      // Still not fitting: give the choices more room, first from the bar, then from around the emojis.
      if (choicesDoNotFit(options)) {
        const barBox = el.getBoundingClientRect();
        const textHeight = (() => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rs = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
          return rs.length ? Math.max(...rs.map((r) => r.bottom)) - Math.min(...rs.map((r) => r.top)) : 0;
        })();
        const cs = getComputedStyle(el);
        const lowest = textHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 0.02 * window.innerHeight;
        let minHeight = barBox.height;
        for (let step = 0; step < 12 && choicesDoNotFit(options); step++) {
          const next = Math.max(lowest, minHeight - 0.01 * window.innerHeight);
          if (next >= minHeight - 0.01) break;
          minHeight = next;
          el.style.minHeight = minHeight.toFixed(2) + 'px';
        }
      }
      // The bar is taller than its min-height when the answer has several lines: then its margins give room.
      if (choicesDoNotFit(options)) {
        const cs = getComputedStyle(el);
        let top = parseFloat(cs.marginTop) || 0;
        let bottom = parseFloat(cs.marginBottom) || 0;
        const minGap = 0.01 * window.innerHeight;
        for (let step = 0; step < 10 && choicesDoNotFit(options) && (top > minGap + 0.5 || bottom > 0.5); step++) {
          top = Math.max(minGap, top * 0.8);
          bottom *= 0.8;
          el.style.marginTop = top.toFixed(2) + 'px';
          el.style.marginBottom = bottom.toFixed(2) + 'px';
        }
      }
      if (emojis && choicesDoNotFit(options)) {
        const cs = getComputedStyle(emojis);
        let top = parseFloat(cs.marginTop) || 0;
        let bottom = parseFloat(cs.marginBottom) || 0;
        for (let step = 0; step < 10 && choicesDoNotFit(options) && (top > 0.5 || bottom > 0.5); step++) {
          top *= 0.8;
          bottom *= 0.8;
          emojis.style.marginTop = top.toFixed(2) + 'px';
          emojis.style.marginBottom = bottom.toFixed(2) + 'px';
        }
      }
      // Last, the gap between the choice rows: the cards get the space, the text keeps its size.
      if (choicesDoNotFit(options)) {
        let gap = parseFloat(getComputedStyle(options).rowGap) || 0;
        for (let step = 0; step < 6 && choicesDoNotFit(options) && gap > 0.3 * window.innerHeight / 100; step++) {
          gap = Math.max(0.3 * window.innerHeight / 100, gap * 0.7);
          options.style.rowGap = gap.toFixed(2) + 'px';
        }
      }
    };
    fit(true);
    const onResize = () => fit(true);
    window.addEventListener('resize', onResize);
    // The options keep the height of their grid row, so that height changes when the points boxes or
    // the fastest teams appear, not when the font size changes.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => fit());
    observer?.observe(screen ?? el);
    if (options) observer?.observe(options);
    const mutations = typeof MutationObserver === 'undefined' || !screen ? null : new MutationObserver(() => fit());
    if (screen) mutations?.observe(screen, { childList: true });
    return () => {
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      mutations?.disconnect();
      reset();
    };
  }, [ref, key]);
}

/**
 * Projector view of Emoji Bible Puzzles (also used by the big screen, /screen).
 * Runs behind PinGate (staff auth), so it reads content/emoji directly for step 2
 * while phones still have no access to the question or choices.
 */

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
  // T134 (#338): only after the reveal. The meaning explains the emojis; without it, the reference.
  const meaning = revealed && current ? meaningOf(current) : '';
  const meaningParts = meaning ? meaning.split(' + ').map((p) => p.trim()).filter(Boolean) : [];
  const prefix = current ? 'Answer ' + current.answer : '';
  const answerParts = meaningParts.map(
    (p, i) => (i === 0 ? prefix + ' - ' : '') + p + (i < meaningParts.length - 1 ? ' +' : ''),
  );
  const reference = revealed && current && typeof current.reference === 'string' ? current.reference.trim() : '';
  const answerText =
    revealed && current
      ? answerParts.length > 0
        ? answerParts.join(' ')
        : reference
          ? prefix + ' - ' + reference
          : prefix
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
              {answerParts.length > 0
                ? answerParts.map((part, i) => (
                    <Fragment key={i}>
                      {i > 0 ? ' ' : null}
                      <span>{part}</span>
                    </Fragment>
                  ))
                : answerText}
            </p>
          ) : null}
          <FastestTeams db={db} eventId={eventId} fastest={fastest} teams={teams} practice={practice} testId="emoji-screen-fastest" />
        </>
      ) : null}
    </section>
  );
}
