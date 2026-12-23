import { useEffect, useRef, useState } from 'react';
import { SuggestInput } from '../../components/SuggestInput';
import type { GamePanelProps } from '../team-page/GameArea';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { useNow } from '../../lib/db/useNow';
import { useWordList } from '../../lib/domain/wordLists';
import {
  boxesLocked,
  feudGamePath,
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
  const questionId = state.questionId;
  const subPath = questionId ? feudSubmissionPath(eventId, questionId, team.id) : feudGamePath(eventId) + '/submissions/_none/_none';
  const sub = useValue<FeudSubmission>(db, subPath);
  const now = useNow(db, 500);
  const wordListId = state.wordList;
  const words = useWordList(db, eventId, wordListId ?? '_none').words;

  const boxCount = state.boxCount;
  const [boxes, setBoxes] = useState<string[] | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const dirty = useRef(false);
  const latest = useRef<string[]>([]);
  const saveTimer = useRef<number | null>(null);

  const localKey = questionId ? localBoxesKey(eventId, questionId, team.id) : '';

  // Load saved boxes once per question: the newer of the database copy and the copy on the phone.
  const canLoad = Boolean(questionId) && sub.loaded && loadedFor !== questionId && boxCount > 0;
  const [restoreLocal, setRestoreLocal] = useState(false);
  if (canLoad && questionId) {
    const remote = readBoxes(sub.value, boxCount);
    const local = readLocal(localKey);
    const remoteAt = typeof sub.value?.updatedAt === 'number' ? sub.value.updatedAt : 0;
    const useLocal = local !== null && local.at > remoteAt;
    const start = Array.from({ length: boxCount }, (_, i) => (useLocal ? local?.boxes[i] ?? '' : remote[i] ?? ''));
    setLoadedFor(questionId);
    setBoxes(start);
    setRestoreLocal(useLocal);
  }

  useEffect(() => {
    if (loadedFor === null) return;
    latest.current = boxes ?? [];
    if (restoreLocal) dirty.current = true;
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
    if (locked || !boxes) return;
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
    if (!questionId || loadedFor !== questionId) return;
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

  const result = sub.value?.result ?? null;
  const rows: FeudResultRow[] = result ? toList<FeudResultRow>(result.rows) : [];
  const values = boxes ?? Array.from({ length: boxCount }, () => '');

  return (
    <div className="game-panel feud-panel" data-testid="feud-panel">
      <h3>Family Feud</h3>
      {state.status === 'closed' || !questionId ? <p>Waiting for the next question…</p> : null}
      {questionId && state.status !== 'closed' ? (
        <>
          <p className="feud-question" data-testid="feud-question">{state.questionText}</p>
          {state.status === 'open' && !locked ? (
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
                      ariaLabel={'Answer ' + (i + 1)}
                    />
                  ) : (
                    <input
                      id={'feud-box-' + team.id + '-' + i}
                      type="text"
                      autoComplete="off"
                      aria-label={'Answer ' + (i + 1)}
                      value={value}
                      disabled={locked}
                      onChange={(e) => change(i, e.target.value)}
                    />
                  )}
                  {row ? (
                    <span className={'feud-row-result' + (row.rank !== null && row.points > 0 ? ' feud-row-hit' : '')} data-testid={'feud-row-result-' + i}>
                      {row.rank !== null && row.result !== 'duplicate'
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
          {locked && !result ? <p role="status">Time's up. Your saved answers are being scored.</p> : null}
          {!locked ? <p className="muted" role="status">Your answers save automatically.</p> : null}
          {result ? (
            <p className="feud-total" data-testid="feud-total" role="status">
              Team total: <strong>{result.total}</strong> point(s)
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
