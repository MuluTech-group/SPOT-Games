import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { useEffect, useRef, useState } from 'react';
import { SuggestInput } from '../../components/SuggestInput';
import type { GamePanelProps } from '../team-page/GameArea';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { useNow } from '../../lib/db/useNow';
import { useWordList } from '../../lib/domain/wordLists';
import {
  PRACTICE_LABEL,
  boxesLocked,
  countdownSecondsLeft,
  effectivePhase,
  feudGamePath,
  isPractice,
  practiceRoundOf,
  feudSubmissionPath,
  localBoxesKey,
  normalizeGameState,
  readBoxes,
  secondsLeft,
  toList,
  type FeudGameState,
  type FeudResultRow,
  type FeudSubmission,
} from '../family-feud-host/feudData';
import '../family-feud-host/family-feud.css';

interface FeudPanelProps extends GamePanelProps {
  /** Database to use (defaults to the app-wide db). Used by tests. */
  db?: Db;
}

function useValue<T>(db: Db, path: string): { value: T | null; loaded: boolean } {
  const [state, setState] = useState<{ path: string; value: T | null; loaded: boolean }>({ path, value: null, loaded: false });
  useEffect(() => db.subscribe<T>(path, (value) => setState({ path, value, loaded: true })), [db, path]);
  if (state.path !== path) return { value: null, loaded: false };
  return { value: state.value, loaded: state.loaded };
}

function readLocal(key: string): { boxes: string[]; at: number } | null {
  try {
    const text = window.localStorage.getItem(key);
    const parsed = text ? (JSON.parse(text) as { boxes?: unknown; at?: unknown }) : null;
    if (!parsed || !Array.isArray(parsed.boxes)) return null;
    return { boxes: parsed.boxes.map((b) => (typeof b === 'string' ? b : '')), at: typeof parsed.at === 'number' ? parsed.at : 0 };
  } catch {
    return null;
  }
}

function writeLocal(key: string, boxes: string[], at: number) {
  try {
    window.localStorage.setItem(key, JSON.stringify({ boxes, at }));
  } catch {
    // Storage blocked: the database copy still keeps the answers.
  }
}

export const AUTOSAVE_DELAY_MS = 500;

/**
 * Leader panel for Family Feud. Registered in team-page/gamePanels.ts.
 * Never loads content/feud: the question text, box count and word list id come
 * from the public game state, and results come from the team's own submission.
 * Typing autosaves (debounced) and is also kept on the phone, so nothing is
 * lost by not pressing a button or by a refresh.
 */
export default function FamilyFeudPanel({ team, eventId, db = appDb }: FeudPanelProps) {
  const game = useValue<Partial<FeudGameState>>(db, feudGamePath(eventId));
  const state = normalizeGameState(game.value);
  const practice = isPractice(game.value);
  const practiceRound = practiceRoundOf(game.value);
  const questionId = state.questionId;
  const subPath = questionId ? feudSubmissionPath(eventId, questionId, team.id) : feudSubmissionPath(eventId, '_none', '_none');
  const sub = useValue<FeudSubmission>(db, subPath);
  const now = useNow(db, 250);
  const phase = effectivePhase(state, now);
  const wordListId = state.wordList;
  const words = useWordList(db, eventId, wordListId ?? '_none').words;

  const boxCount = state.boxCount;
  const [boxes, setBoxes] = useState<string[] | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const dirty = useRef(false);
  const latest = useRef<string[]>([]);
  const saveTimer = useRef<number | null>(null);
  /** Where the boxes on screen belong, so unsaved text is flushed to the right team if the team changes. */
  const owner = useRef<{ path: string; key: string } | null>(null);

  // Each practice round gets its own copy on the phone, so a new practice starts empty.
  const localKey = questionId
    ? localBoxesKey(eventId, questionId, team.id) + (practice ? ':r' + practiceRound : '')
    : '';

  // Load saved boxes once per question and team: the newer of the database copy and the copy on the phone.
  // Keying on the team too means going straight from one team's page to another team's page reloads the boxes.
  const loadKey = questionId ? questionId + ':' + team.id + (practice ? ':r' + practiceRound : '') : null;
  const rawRemoteAt = typeof sub.value?.updatedAt === 'number' ? sub.value.updatedAt : 0;
  // Every practice round shares submissions/family-feud/practice/{teamId}. After a phone reconnects
  // following a practice restart, games/family-feud can arrive with the new practiceRound before the
  // cleared submission arrives. Ignore a stale submission from an earlier practice round so old
  // answers never leak into the new round.
  // The check on updatedAt only applies while the new practice round is open. A practice
  // reveal writes a result for every team, also for a team that never saved (so it has no
  // updatedAt); once the round is no longer open, that result must still be shown.
  const stalePracticeSub =
    practice &&
    sub.value !== null &&
    ((state.status === 'open' && state.opensAt !== null && rawRemoteAt < state.opensAt) ||
      (state.status === 'open' && sub.value.result != null) ||
      (loadedFor !== null &&
        loadedFor !== loadKey &&
        questionId !== null &&
        loadedFor.startsWith(questionId + ':' + team.id + ':r')));
  const effectiveSub = stalePracticeSub ? null : sub.value;
  const canLoad = Boolean(questionId) && sub.loaded && loadedFor !== loadKey && boxCount > 0;
  const [restoreLocal, setRestoreLocal] = useState(false);
  if (canLoad && questionId) {
    const remote = readBoxes(effectiveSub, boxCount);
    const local = readLocal(localKey);
    const remoteAt = typeof effectiveSub?.updatedAt === 'number' ? effectiveSub.updatedAt : 0;
    const useLocal = local !== null && local.at > remoteAt;
    const start = Array.from({ length: boxCount }, (_, i) => (useLocal ? local?.boxes[i] ?? '' : remote[i] ?? ''));
    setLoadedFor(loadKey);
    setBoxes(start);
    setRestoreLocal(useLocal);
  }

  // When a different team (or question) is shown on the same mounted panel, save any unsaved text
  // of the previous team to that team's own submission, and drop the pending autosave so it cannot
  // land on the new team. Runs before the new team's boxes are loaded into latest.
  useEffect(() => {
    if (loadedFor === null || loadKey === null || loadedFor === loadKey) return;
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const prev = owner.current;
    if (dirty.current && prev && prev.path !== subPath) {
      void db.update(prev.path, { boxes: latest.current, updatedAt: db.now() }).catch(() => {
        // Offline: the previous team's copy on the phone keeps the text.
      });
    }
    dirty.current = false;
  }, [loadKey, loadedFor, db, subPath]);

  useEffect(() => {
    if (loadedFor === null) return;
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    latest.current = boxes ?? [];
    owner.current = { path: subPath, key: localKey };
    dirty.current = restoreLocal;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedFor]);

  const locked = boxesLocked(state, now);

  const save = (values: string[]) => {
    if (!questionId) return;
    const at = db.now();
    db.update(subPath, { boxes: values, updatedAt: at })
      .then(() => {
        dirty.current = false;
      })
      .catch(() => {
        // Offline: kept on the phone and retried below.
      });
  };

  const change = (index: number, value: string) => {
    if (locked || !boxes || loadedFor !== loadKey) return;
    const next = boxes.map((b, i) => (i === index ? value : b));
    setBoxes(next);
    latest.current = next;
    dirty.current = true;
    writeLocal(localKey, next, db.now());
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      save(latest.current);
    }, AUTOSAVE_DELAY_MS);
  };

  // Retry unsaved text (for example after reconnecting), and flush when the boxes lock.
  useEffect(() => {
    if (!questionId || loadedFor !== loadKey) return;
    if (locked && saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (dirty.current) save(latest.current);
    if (locked) return;
    const t = window.setInterval(() => {
      if (dirty.current) save(latest.current);
    }, 5000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked, questionId, loadedFor]);

  if (!game.loaded) return <p className="muted">Loading…</p>;

  const result = phase === 'revealed' ? (effectiveSub?.result ?? null) : null;
  const rows: FeudResultRow[] = result ? toList<FeudResultRow>(result.rows) : [];
  // Until this team's boxes are loaded, show empty boxes so another team's answers never appear or get typed over.
  const showingThisTeam = loadedFor !== null && loadedFor === loadKey;
  const values = showingThisTeam && boxes ? boxes : Array.from({ length: boxCount }, () => '');

  return (
    <div className="game-panel feud-panel" data-testid="feud-panel" data-phase={phase}>
      <GamePointsBoxes db={db} eventId={eventId} gameId="family-feud" place="phone" />
      <h3>Family Feud</h3>
      {practice && questionId && phase !== 'closed' ? (
        <p className="feud-practice-label" data-testid="feud-panel-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {phase === 'closed' || !questionId ? <p>Waiting for the next question…</p> : null}
      {phase === 'countdown' ? (
        <div className="feud-panel-countdown" data-testid="feud-panel-countdown">
          <p>Family Feud is starting. Get ready!</p>
          <p className="feud-panel-countdown-num" data-testid="feud-panel-countdown-num">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}
      {phase === 'shown' ? (
        <p className="feud-panel-look" data-testid="feud-panel-look">Look at the big screen</p>
      ) : null}
      {phase === 'locked' ? (
        <div data-testid="feud-panel-locked">
          <p role="status">Answers locked. Watch the big screen.</p>
        </div>
      ) : null}
      {questionId && (phase === 'open' || phase === 'revealed') ? (
        <>
          <p className="feud-question" data-testid="feud-question">{state.questionText}</p>
          {phase === 'open' && !locked ? (
            <p className="feud-timer" data-testid="feud-timer">{secondsLeft(state.endsAt, now)} s</p>
          ) : null}
          <p className="muted">Order doesn't matter</p>
          <ol className="feud-boxes" aria-label="Your answers">
            {values.map((value, i) => {
              const row = rows[i];
              return (
                <li key={i} className="feud-box">
                  <label htmlFor={'feud-box-' + team.id + '-' + i}>{i + 1}.</label>
                  {wordListId && !locked ? (
                    <SuggestInput
                      id={'feud-box-' + team.id + '-' + i}
                      value={value}
                      onChange={(v: string) => change(i, v)}
                      words={words}
                      disabled={!showingThisTeam}
                      ariaLabel={'Answer ' + (i + 1)}
                    />
                  ) : (
                    <input
                      id={'feud-box-' + team.id + '-' + i}
                      type="text"
                      autoComplete="off"
                      aria-label={'Answer ' + (i + 1)}
                      value={value}
                      disabled={locked || !showingThisTeam}
                      onChange={(e) => change(i, e.target.value)}
                    />
                  )}
                  {row ? (
                    <span className={'feud-row-result' + (typeof row.rank === 'number' && row.points > 0 ? ' feud-row-hit' : '')} data-testid={'feud-row-result-' + i}>
                      {typeof row.rank === 'number' && row.result !== 'duplicate'
                        ? row.result + ' · #' + row.rank + ' · ' + row.points + ' pt'
                        : row.result === 'duplicate'
                          ? 'Already counted'
                          : row.box.trim()
                            ? 'No match'
                            : ''}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {phase === 'revealed' && !result ? <p role="status">Loading your results…</p> : null}
          {!locked ? <p className="muted" role="status">Your answers save automatically.</p> : null}
          {result ? (
            <p className="feud-total" data-testid="feud-total" role="status">
              {practice ? 'Practice, no points. ' : ''}Team total: <strong>{result.total}</strong> point(s)
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
