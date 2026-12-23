import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { ProjectorBrand } from '../../components/brand/ProjectorBrand';
import { useNow } from '../../lib/db/useNow';
import { layoutEmojis } from './emojiLayout';
import { BigTimer } from '../../components/BigTimer';
import { useSearchParams } from 'react-router-dom';
import { PinGate } from '../auth/PinGate';
import { NightPlanBackLink } from '../host/NightPlanBackLink';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID, isDemoMode } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry, Team, TimerSettings } from '../../lib/domain/types';
import {
  CHOICES,
  FAKE_EMOJI_QUESTIONS,
  PRACTICE_EMOJI_QUESTION,
  PRACTICE_LABEL,
  emojiAnswersPath,
  emojiPracticeAnswersPath,
  isPractice,
  emojiContentPath,
  emojiGamePath,
  emojiRevealedPath,
  emojiTimerSeconds,
  isAnswerInTime,
  levelLabel,
  normalizeGameState,
  playOrder,
  readStoredContent,
  secondsLeft,
  teamQuestionPoints,
  validateEmojiContent,
  type EmojiAnswer,
  type EmojiGameState,
  type EmojiQuestion,
} from './emojiData';
import {
  REVEAL_FIRST_MESSAGE,
  lockQuestion,
  nextQuestion,
  openQuestion,
  revealQuestion,
  saveEmojiContent,
  selectQuestion,
  startPractice,
} from './emojiGame';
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

/** Emoji puzzle host page (/host/emoji), behind the staff PIN. ?view=screen shows the projector view. */
export default function EmojiHostPage({ db = appDb, eventId = EVENT_ID }: PageProps) {
  const [params] = useSearchParams();
  const screenView = params.get('view') === 'screen';
  return (
    <PinGate title="Emoji puzzles" db={db} eventId={eventId}>
      {screenView ? <EmojiProjectorView db={db} eventId={eventId} /> : <HostView db={db} eventId={eventId} />}
    </PinGate>
  );
}

function useGame(db: Db, eventId: string) {
  const rawState = useValue<Partial<EmojiGameState>>(db, emojiGamePath(eventId));
  const rawContent = useValue<unknown>(db, emojiContentPath(eventId));
  const state = normalizeGameState(rawState);
  const revealedFlag = useValue<unknown>(
    db,
    state.currentQuestionId ? emojiRevealedPath(eventId, state.currentQuestionId) : eventPath('games/emoji/revealed/_none', eventId),
  );
  const questions = useMemo(() => readStoredContent(rawContent), [rawContent]);
  const list = useMemo(() => playOrder(questions), [questions]);
  const current = state.currentQuestionId ? questions.find((q) => q.id === state.currentQuestionId) ?? null : null;
  return { state, questions, list, current, revealed: revealedFlag === true };
}

function HostView({ db, eventId }: { db: Db; eventId: string }) {
  const { state, questions, list, current: realCurrent, revealed } = useGame(db, eventId);
  const rawGame = useValue<Record<string, unknown>>(db, emojiGamePath(eventId));
  const practice = isPractice(rawGame);
  const current = practice ? PRACTICE_EMOJI_QUESTION : realCurrent;
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const log = useValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const timers = useValue<TimerSettings>(db, eventPath('settings/timers', eventId));
  const answers =
    useValue<Record<string, EmojiAnswer>>(
      db,
      state.currentQuestionId ? emojiAnswersPath(eventId, state.currentQuestionId) : eventPath('submissions/emoji/_none', eventId),
    ) ?? {};
  const now = useNow(db, 250);
  const [message, setMessage] = useState<string | null>(null);

  const run = (p: Promise<{ message: string }>) => {
    p.then((r) => setMessage(r.message)).catch(() => setMessage('Could not save. Check the connection and try again.'));
  };

  const left = secondsLeft(state.endsAt, now);
  const timeUp = state.status === 'open' && state.endsAt !== null && now >= state.endsAt;
  const showAnswer = state.status === 'revealed';
  const answeredIds = Object.keys(answers);
  // An open or locked question must be revealed (scored) before the host moves on.
  const mustReveal = state.status === 'open' || state.status === 'locked';
  // The current question was opened, not revealed, and the game was closed early
  // (for example with Close game on /host). Reveal stays available.
  const closedUnrevealed =
    state.status === 'closed' && !!state.currentQuestionId && state.opensAt !== null && !revealed;
  // Answers exist for the current question that were not revealed yet.
  const unrevealedAnswers = (!!state.currentQuestionId && state.opensAt !== null && !revealed && answeredIds.length > 0) &&
    (mustReveal || closedUnrevealed);
  const canReveal = mustReveal || closedUnrevealed;

  return (
    <section className="page emoji-host">
      <h1>Emoji puzzles</h1>
      <NightPlanBackLink db={db} eventId={eventId} currentPath="/host/emoji" />
      <p>
        <a href="?view=screen" target="_blank" rel="noreferrer">Open projector view</a>
      </p>
      {message ? <p role="status" className="emoji-message">{message}</p> : null}

      <section className="emoji-card" aria-labelledby="emoji-current-title">
        <h2 id="emoji-current-title">Current question</h2>
        {practice ? (
          <p className="emoji-practice-label" data-testid="emoji-practice-label"><strong>{PRACTICE_LABEL}</strong></p>
        ) : null}
        <p data-testid="emoji-status">
          Status: <strong>{state.status}</strong>
          {state.status === 'open' ? <span data-testid="emoji-countdown"> · {timeUp ? "Time's up" : left + ' s'}</span> : null}
        </p>
        <p className="muted">Timer setting: {emojiTimerSeconds(timers)} s (applies to the next question opened)</p>
        {current ? (
          <div className="emoji-current">
            <p className="emoji-emojis" data-testid="emoji-current-emojis">{current.emojis}</p>
            <p className="muted">Level: {levelLabel(current.level)}</p>
            <ol className="emoji-options">
              {CHOICES.map((c) => (
                <li key={c} className={showAnswer && current.answer === c ? 'emoji-correct' : ''}>
                  <strong>{c}.</strong> {current.options?.[c]}
                  {showAnswer && current.answer === c ? ' ✓' : ''}
                </li>
              ))}
            </ol>
            {showAnswer && current.reference ? <p>Reference: {current.reference}</p> : null}
          </div>
        ) : (
          <p className="muted">No question selected.</p>
        )}
        <div className="emoji-buttons">
          <button
            type="button"
            onClick={() => run(openQuestion(db, eventId))}
            disabled={(list.length === 0 && !(practice && !mustReveal)) || mustReveal}
          >
            Open
          </button>
          <button type="button" onClick={() => run(lockQuestion(db, eventId))} disabled={state.status !== 'open'}>
            Lock
          </button>
          <button
            type="button"
            onClick={() => run(revealQuestion(db, eventId))}
            disabled={!canReveal}
          >
            Reveal
          </button>
          <button
            type="button"
            onClick={() => run(nextQuestion(db, eventId))}
            disabled={(list.length === 0 && !practice) || mustReveal || unrevealedAnswers}
          >
            Next
          </button>
          {state.status !== 'open' && state.status !== 'locked' && !closedUnrevealed ? (
            <button type="button" data-testid="emoji-start-practice" onClick={() => run(startPractice(db, eventId))}>
              Start practice
            </button>
          ) : null}
          {unrevealedAnswers ? (
            <p role="status" className="emoji-reveal-first" data-testid="emoji-reveal-first">
              {REVEAL_FIRST_MESSAGE}
            </p>
          ) : null}
          {closedUnrevealed ? (
            <p className="muted">
              {practice
                ? 'This practice question was closed before it was revealed. Press Reveal to show the answer.'
                : 'This question was closed before it was revealed. Press Reveal to score it.'}
            </p>
          ) : null}
        </div>
      </section>

      <section className="emoji-card" aria-labelledby="emoji-answers-title">
        <h2 id="emoji-answers-title">Answers ({answeredIds.length})</h2>
        {answeredIds.length === 0 ? <p className="muted">No answers yet.</p> : null}
        <ul className="emoji-answers">
          {answeredIds.map((teamId) => {
            const a = answers[teamId];
            const inTime = isAnswerInTime(a, state);
            const correct = current ? a.choice === current.answer : false;
            return (
              <li key={teamId}>
                {teams[teamId]?.name ?? teamId}: {a.choice}
                {!inTime ? ' (late, not counted)' : ''}
                {showAnswer && inTime ? (correct ? ' · correct' : ' · wrong') : ''}
                {showAnswer && inTime && current && !practice ? ' · ' + teamQuestionPoints(log, current.id, teamId) + ' pt' : ''}
                {showAnswer && inTime && practice ? ' · no points' : ''}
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
              <button type="button" onClick={() => run(selectQuestion(db, eventId, q.id))} disabled={mustReveal || unrevealedAnswers}>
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
      .catch(() => onSaved('Could not save the questions. Try again.'));
  };

  return (
    <section className="emoji-card" aria-labelledby="emoji-import-title">
      <h2 id="emoji-import-title">Import content</h2>
      <p className="muted">Paste the question list as JSON. It is stored in the database and never committed to the repo.</p>
      <label htmlFor="emoji-import-text">Questions JSON</label>
      <textarea
        id="emoji-import-text"
        rows={8}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setPreview(null);
          setErrors([]);
        }}
      />
      <div className="emoji-buttons">
        <button type="button" onClick={check} disabled={!text.trim()}>Check</button>
        {isDemoMode ? (
          <button type="button" onClick={() => setText(JSON.stringify(FAKE_EMOJI_QUESTIONS, null, 2))}>
            Fill fake sample (demo)
          </button>
        ) : null}
        <button type="button" onClick={save} disabled={!preview}>Save questions</button>
      </div>
      {errors.length > 0 ? (
        <ul role="alert" className="emoji-errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {preview ? (
        <div data-testid="emoji-import-preview">
          <h3>Preview ({preview.length})</h3>
          <ol>
            {preview.map((q) => (
              <li key={q.id}>
                {q.emojis} · {levelLabel(q.level)} · answer {q.answer}
                {q.selected ? '' : ' · not selected'}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The emoji row of the projector view. Its size follows the number of emojis
 * (--emoji-count), and rows of more than 8 emojis are shown on two lines.
 */
function EmojiRow({ emojis }: { emojis: string }) {
  const layout = layoutEmojis(emojis);
  return (
    <p
      className={'emoji-screen-emojis' + (layout.rows.length > 1 ? ' emoji-screen-emojis-two' : '')}
      data-testid="emoji-screen-emojis"
      style={{ '--emoji-count': layout.count } as CSSProperties}
    >
      {layout.rows.length > 1 ? (
        layout.rows.map((row, i) => (
          <span key={i} className="emoji-screen-emoji-row">{row}</span>
        ))
      ) : (
        layout.rows[0]
      )}
    </p>
  );
}

/** Projector view of the emoji game (also used by the big screen, /screen). */
export function EmojiProjectorView({ db, eventId }: { db: Db; eventId: string }) {
  const { state, current: realCurrent } = useGame(db, eventId);
  const rawGame = useValue<Record<string, unknown>>(db, emojiGamePath(eventId));
  const practice = isPractice(rawGame);
  // The practice question is never in content/emoji: use the built-in copy.
  const current: Pick<EmojiQuestion, 'emojis' | 'options' | 'answer' | 'reference'> | null = practice
    ? PRACTICE_EMOJI_QUESTION
    : realCurrent;
  const teams = useValue<Record<string, Team>>(db, eventPath('teams', eventId)) ?? {};
  const answers =
    useValue<Record<string, EmojiAnswer>>(
      db,
      practice
        ? emojiPracticeAnswersPath(eventId)
        : state.currentQuestionId
          ? emojiAnswersPath(eventId, state.currentQuestionId)
          : eventPath('submissions/emoji/_none', eventId),
    ) ?? {};
  const revealed = state.status === 'revealed';
  const visible = current && state.status !== 'closed';

  return (
    <section className="emoji-screen" data-testid="emoji-screen">
      <h1>Emoji Bible Puzzles</h1>
      {practice && visible ? (
        <p className="emoji-practice-label" data-testid="emoji-screen-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {!visible ? <p className="emoji-screen-wait">Get ready…</p> : null}
      {visible && current ? (
        <>
          <EmojiRow emojis={current.emojis} />
          {state.status === 'open' ? (
            <BigTimer
              db={db}
              opensAt={state.opensAt}
              endsAt={state.endsAt}
              running={state.status === 'open'}
              answered={Object.keys(teams).filter((id) => id in answers).length}
              totalTeams={Object.keys(teams).length}
            />
          ) : null}
          {state.status === 'locked' ? <p className="emoji-screen-timer">Answers locked</p> : null}
          <ol className="emoji-screen-options">
            {CHOICES.map((c) => (
              <li key={c} className={revealed && current.answer === c ? 'emoji-correct' : revealed ? 'emoji-dim' : ''}>
                <strong>{c}</strong> {current.options?.[c]}
              </li>
            ))}
          </ol>
          {revealed ? (
            <p className="emoji-screen-answer" data-testid="emoji-screen-answer">
              Answer: {current.answer}. {current.options?.[current.answer]}
              {current.reference ? ' (' + current.reference + ')' : ''}
            </p>
          ) : null}
        </>
      ) : null}
      <ProjectorBrand />
    </section>
  );
}
