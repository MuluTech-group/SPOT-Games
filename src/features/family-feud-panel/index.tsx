import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { useEffect, useRef, useState } from 'react';
import { SuggestInput } from '../../components/SuggestInput';
import type { GamePanelProps } from '../team-page/GameArea';
import GameWaiting from '../team-page/GameWaiting';
import { Icon } from '../../components/Icon';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { getPhoneSession, phoneTag } from '../../lib/domain/leaderPhone';
import { useNow } from '../../lib/db/useNow';
import { repeatedBoxes, repeatKey, repeatsMessage } from '../../lib/domain/feudRepeats';
import { useWordList } from '../../lib/domain/wordLists';
import {
  PRACTICE_LABEL,
  boxesLocked,
  countdownSecondsLeft,
  effectivePhase,
  isSubmitted,
  feudGamePath,
  isPractice,
  isPracticeAnswerOfRound,
  practiceRoundOf,
  feudSubmissionPath,
  localBoxesKey,
  normalizeGameState,
  readBoard,
  readBoxes,
  secondsLeft,
  toList,
  type FeudGameState,
  type FeudResultRow,
  type FeudSubmission,
} from '../family-feud-host/feudData';
import { PhoneComebackNotice } from '../family-feud-host/ComebackNotice';
import './family-feud-panel.css';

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

interface LocalBoxes {
  boxes: string[];
  at: number;
  /** Set once the leader pressed Submit on this phone. */
  submittedAt?: number;
  /** #263 */
  leaderPhoneAt?: number;
}

function readLocal(key: string): LocalBoxes | null {
  try {
    const text = window.localStorage.getItem(key);
    const parsed = text ? (JSON.parse(text) as Partial<Record<keyof LocalBoxes, unknown>>) : null;
    if (!parsed || !Array.isArray(parsed.boxes)) return null;
    return {
      boxes: parsed.boxes.map((b) => (typeof b === 'string' ? b : '')),
      at: typeof parsed.at === 'number' ? parsed.at : 0,
      ...(typeof parsed.submittedAt === 'number' ? { submittedAt: parsed.submittedAt } : {}),
      ...(typeof parsed.leaderPhoneAt === 'number' ? { leaderPhoneAt: parsed.leaderPhoneAt } : {}),
    };
  } catch {
    return null;
  }
}

function writeLocal(key: string, value: LocalBoxes) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: the database copy still keeps the answers.
  }
}

export const AUTOSAVE_DELAY_MS = 500;
export const SUBMIT_NOT_SENT =
  'Your Submit was not sent before time ran out. Answers saved before that still count, without the speed bonus.';

/** Everything a phone saves for one question. After a write with submittedAt the database takes no more changes. */
type FeudDraft = Pick<FeudSubmission, 'boxes' | 'submittedAt' | 'practiceRound'>;

/**
 * Leader panel for Family Feud. Registered in team-page/gamePanels.ts.
 * Never loads content/feud: the question text, box count and word list id come
 * from the public game state, and results come from the team's own submission.
 * Typing autosaves (debounced) and is also kept on the phone, so nothing is
 * lost by not pressing a button or by a refresh. Submit locks the boxes for the
 * whole team and saves the time for the speed bonus.
 */
export default function FamilyFeudPanel({ team, eventId, db = appDb }: FeudPanelProps) {
  const game = useValue<Partial<FeudGameState>>(db, feudGamePath(eventId));
  const state = normalizeGameState(game.value);
  const practice = isPractice(game.value);
  // #319: the counting rule, published together with the question text. Practice never has one.
  const rawRule = (game.value as { rule?: unknown } | null)?.rule;
  const panelRule = !practice && typeof rawRule === 'string' ? rawRule.trim() : '';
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
  /** This panel's user typed or submitted since the boxes were loaded. */
  const [editedHere, setEditedHere] = useState(false);
  const latest = useRef<FeudDraft>({ boxes: [] });
  /** Submit pressed on this phone. `sent` once the database has it. */
  const [submitTap, setSubmitTap] = useState<{ loadKey: string | null; at: number; sent: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** #259: boxes marked as a repeat, for the question and team of `loadKey`, and if Submit was refused for it. */
  const [repeats, setRepeats] = useState<{ loadKey: string | null; marked: number[]; refused: boolean }>({
    loadKey: null,
    marked: [],
    refused: false,
  });
  const saveTimer = useRef<number | null>(null);
  /** Where the boxes on screen belong, so unsaved text is flushed to the right team if the team changes. */
  const owner = useRef<{ path: string; key: string; tag: { leaderPhoneAt?: number } } | null>(null);

  // Each practice round gets its own copy on the phone, so a new practice starts empty.
  // #150: practice answers carry the id of the round they were typed in.
  const roundTag = (): Pick<FeudDraft, 'practiceRound'> => (practice ? { practiceRound } : {});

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
  // #150: an answer saved with the id of another practice round never belongs to this one.
  const otherRoundSub =
    practice && sub.value !== null && !isPracticeAnswerOfRound(sub.value, practiceRound);
  const stalePracticeSub =
    otherRoundSub ||
    (practice &&
    sub.value !== null &&
    ((state.status === 'open' && state.opensAt !== null && rawRemoteAt < state.opensAt) ||
      (state.status === 'open' && sub.value.result != null) ||
      (loadedFor !== null &&
        loadedFor !== loadKey &&
        questionId !== null &&
        loadedFor.startsWith(questionId + ':' + team.id + ':r'))));
  const effectiveSub = stalePracticeSub ? null : sub.value;
  const canLoad = Boolean(questionId) && sub.loaded && loadedFor !== loadKey && boxCount > 0;
  const [restoreLocal, setRestoreLocal] = useState(false);
  if (canLoad && questionId) {
    const remote = readBoxes(effectiveSub, boxCount);
    const local = readLocal(localKey);
    const remoteAt = typeof effectiveSub?.updatedAt === 'number' ? effectiveSub.updatedAt : 0;
    // A submitted answer is final; an unsent Submit on this phone comes before saved typing.
    const remotePhone = effectiveSub?.leaderPhoneAt;
    const oldPhoneCopy =
      local?.leaderPhoneAt !== undefined &&
      remotePhone !== undefined &&
      remotePhone > local.leaderPhoneAt;
    const useLocal =
      local !== null &&
      !oldPhoneCopy &&
      !isSubmitted(effectiveSub) &&
      (local.submittedAt !== undefined || local.at > remoteAt);
    const start = Array.from({ length: boxCount }, (_, i) => (useLocal ? local?.boxes[i] ?? '' : remote[i] ?? ''));
    setLoadedFor(loadKey);
    setBoxes(start);
    setRestoreLocal(useLocal);
    setConfirming(false);
    setSubmitTap(useLocal && local?.submittedAt !== undefined ? { loadKey, at: local.submittedAt, sent: false } : null);
  }

  // #263: an earlier phone's typed answer that arrives after this phone opened the question
  // is shown too, as long as this phone has not typed here.
  const remoteSyncKey = effectiveSub
    ? loadKey + '|' + String(effectiveSub.leaderPhoneAt ?? '') + '|' + String(effectiveSub.updatedAt ?? '')
    : null;
  const [seenRemote, setSeenRemote] = useState<string | null>(null);
  if (!canLoad && loadedFor !== null && loadedFor === loadKey && remoteSyncKey !== seenRemote) {
    setSeenRemote(remoteSyncKey);
    if (seenRemote !== null && effectiveSub && !editedHere && !isSubmitted(effectiveSub)) {
      const mine = phoneTag(db, eventId, team.id).leaderPhoneAt;
      if (mine !== undefined && effectiveSub.leaderPhoneAt !== mine) {
        setBoxes(readBoxes(effectiveSub, boxCount));
      }
    }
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
      void db.update(prev.path, { ...latest.current, ...(practice ? { practiceRound } : {}), ...prev.tag, updatedAt: db.now() }).catch(() => {
        // Offline: the previous team's copy on the phone keeps the text.
      });
    }
    dirty.current = false;
  }, [loadKey, loadedFor, db, subPath, practice, practiceRound]);

  useEffect(() => {
    if (loadedFor === null) return;
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    latest.current = { boxes: boxes ?? [], ...(submitTap ? { submittedAt: submitTap.at } : {}) };
    owner.current = { path: subPath, key: localKey, tag: phoneTag(db, eventId, team.id) };
    dirty.current = restoreLocal;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedFor]);

  const locked = boxesLocked(state, now);
  const teamSubmitted = isSubmitted(effectiveSub);
  const tap = submitTap && submitTap.loadKey === loadKey ? submitTap : null;
  const submitted = teamSubmitted || tap !== null;
  // Submitted here and not confirmed yet, unless another phone of this team was first.
  const submitUnsent = tap !== null && !tap.sent && (!teamSubmitted || effectiveSub?.submittedAt === tap.at);
  const editable = !locked && !submitted;
  // For the timers below, which outlive a render.
  const teamSubmittedRef = useRef(false);
  const otherRoundRef = useRef(false);
  useEffect(() => {
    teamSubmittedRef.current = teamSubmitted;
  }, [teamSubmitted]);
  useEffect(() => {
    otherRoundRef.current = otherRoundSub;
  }, [otherRoundSub]);

  // #150: practice answers carry the id of the round they were typed in.

  const save = (draft: FeudDraft) => {
    // Nothing may change after a Submit, also when another phone of the team pressed it.
    if (!questionId || teamSubmittedRef.current) return;
    // #150: an update keeps children it does not name, so a Submit left by an earlier practice
    // round is removed unless this draft is submitted itself.
    const clearOldSubmit = otherRoundRef.current && draft.submittedAt === undefined ? { submittedAt: null } : {};
    db.update(subPath, { ...draft, ...roundTag(), ...clearOldSubmit, ...phoneTag(db, eventId, team.id), updatedAt: db.now() })
      .then(() => {
        // Typed again (or submitted) while this was on its way: the newer draft still has to be sent.
        if (latest.current !== draft) return;
        dirty.current = false;
        if (draft.submittedAt !== undefined) setSubmitTap((t) => (t ? { ...t, sent: true } : t));
      })
      .catch(() => {
        // Offline: kept on the phone and retried below.
      });
  };

  const marks = repeats.loadKey === loadKey ? repeats : { loadKey, marked: [], refused: false };

  /** #259: the team left a box or chose a suggestion. Marks it when another box has the same answer. */
  const checkRepeat = (index: number, value: string) => {
    if (!editable || !boxes || loadedFor !== loadKey) return;
    const group = repeatedBoxes(boxes.map((b, i) => (i === index ? value : b))).find((g) => g.includes(index));
    const others = marks.marked.filter((i) => i !== index);
    // One box of a pair is marked, not both.
    const needed = group !== undefined && group.filter((i) => others.includes(i)).length < group.length - 1;
    setRepeats({ ...marks, marked: needed ? [...others, index] : others });
  };

  /** #259: false when two boxes have the same answer. Then nothing is submitted, and the boxes are named. */
  const noRepeats = (): boolean => {
    const groups = repeatedBoxes(boxes ?? []);
    if (groups.length === 0) return true;
    setConfirming(false);
    const marked = groups.flatMap((g) => {
      const already = g.filter((n) => marks.marked.includes(n));
      return already.length >= g.length - 1 ? already : g.slice(1);
    });
    setRepeats({ loadKey, refused: true, marked });
    return false;
  };

  const change = (index: number, value: string) => {
    if (!editable || !boxes || loadedFor !== loadKey) return;
    const next = boxes.map((b, i) => (i === index ? value : b));
    setBoxes(next);
    // While typing, "John" on the way to "John the Baptist" is no repeat: only leaving the box checks it again.
    const repeated = repeatedBoxes(next).flat();
    setRepeats({ loadKey, refused: false, marked: marks.marked.filter((i) => i !== index && repeated.includes(i)) });
    latest.current = { boxes: next };
    dirty.current = true;
    writeLocal(localKey, { boxes: next, at: db.now(), ...phoneTag(db, eventId, team.id) });
    setEditedHere(true);
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      save(latest.current);
    }, AUTOSAVE_DELAY_MS);
  };

  // The boxes go together with the Submit time in one write, so the last typed word is never left behind.
  const submit = () => {
    setConfirming(false);
    if (!editable || !boxes || loadedFor !== loadKey || !noRepeats()) return;
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const at = db.now();
    latest.current = { boxes, submittedAt: at };
    dirty.current = true;
    writeLocal(localKey, { boxes, at, submittedAt: at, ...phoneTag(db, eventId, team.id) });
    setEditedHere(true);
    setSubmitTap({ loadKey, at, sent: false });
    save(latest.current);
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

  // #263: when this phone leaves the game (for example it is signed out), send typed text that
  // is still waiting, so the team keeps it.
  const flushOnLeave = useRef<() => void>(() => undefined);
  useEffect(() => {
    flushOnLeave.current = () => {
      if (!dirty.current) return;
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (getPhoneSession(db, eventId, team.id)) save(latest.current);
    };
  });
  useEffect(() => () => flushOnLeave.current(), []);

  // #150: a queued write from an earlier practice round can land late and overwrite this team's
  // answer on the shared practice path. While this round is open, save this round's answer again.
  // The database rules refuse the old write once the new round has started; this covers an old
  // write that landed before that, or a rules set that still lets it in.
  const overwrittenByOldRound =
    otherRoundSub && phase === 'open' && !locked && loadedFor !== null && loadedFor === loadKey && Boolean(boxes);
  useEffect(() => {
    if (!overwrittenByOldRound || !boxes) return;
    const draft: FeudDraft = { ...latest.current, boxes };
    latest.current = draft;
    dirty.current = true;
    save(draft);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overwrittenByOldRound, sub.value]);

  if (!game.loaded) return <p className="muted">Loading…</p>;

  const result = phase === 'revealed' ? (effectiveSub?.result ?? null) : null;
  // #261: the real number behind an answer comes with the public board, so only after it was revealed.
  const stats = new Map(result ? readBoard((game.value as { board?: unknown } | null)?.board).map((e) => [e.rank, e.stat]) : []);
  const rows: FeudResultRow[] = result ? toList<FeudResultRow>(result.rows) : [];
  // Until this team's boxes are loaded, show empty boxes so another team's answers never appear or get typed over.
  const showingThisTeam = loadedFor !== null && loadedFor === loadKey;
  const values = teamSubmitted
    ? readBoxes(effectiveSub, boxCount)
    : showingThisTeam && boxes
      ? boxes
      : Array.from({ length: boxCount }, () => '');
  const empty = values.every((v) => v.trim() === '');
  const bonus = result?.bonus ?? 0;
  const repeatGroups = editable ? repeatedBoxes(values) : [];

  return (
    <div className="game-panel feud-panel" data-testid="feud-panel" data-phase={phase}>
      <GamePointsBoxes db={db} eventId={eventId} gameId="family-feud" place="phone" />
      <h3 className="game-play-title">Family Feud</h3>
      {!practice && questionId && (phase === 'open' || phase === 'locked' || phase === 'revealed') ? (
        <PhoneComebackNotice db={db} eventId={eventId} questionId={questionId} teamId={team.id} />
      ) : null}
      {practice && questionId && phase !== 'closed' ? (
        <p className="feud-practice-label" data-testid="feud-panel-practice"><strong>{PRACTICE_LABEL}</strong></p>
      ) : null}
      {phase === 'closed' || !questionId ? <GameWaiting kind="clock">Waiting for the next question…</GameWaiting> : null}
      {phase === 'countdown' ? (
        <div className="feud-panel-countdown" data-testid="feud-panel-countdown">
          <p>Family Feud is starting. Get ready!</p>
          <p className="feud-panel-countdown-num" data-testid="feud-panel-countdown-num">
            {countdownSecondsLeft(state.countdownEndsAt, now)}
          </p>
        </div>
      ) : null}
      {phase === 'shown' ? (
        <GameWaiting className="feud-panel-look" testId="feud-panel-look">Look at the big screen</GameWaiting>
      ) : null}
      {phase === 'locked' ? (
        <div data-testid="feud-panel-locked">
          <p className="game-waiting" role="status">
            <Icon name="screen" size={28} />
            <span>Answers locked. Watch the big screen.</span>
          </p>
          {panelRule ? (
            <>
              <p className="feud-question" data-testid="feud-locked-question">{state.questionText}</p>
              <p className="feud-panel-rule" data-testid="feud-panel-rule">{panelRule}</p>
            </>
          ) : null}
          {submitUnsent ? <p role="alert">{SUBMIT_NOT_SENT}</p> : null}
        </div>
      ) : null}
      {questionId && (phase === 'open' || phase === 'revealed') ? (
        <>
          <p className="feud-question" data-testid="feud-question">{state.questionText}</p>
          {panelRule ? (
            <p className="feud-panel-rule" data-testid="feud-panel-rule">{panelRule}</p>
          ) : null}
          {phase === 'open' && !locked ? (
            <p className="feud-timer" data-testid="feud-timer">{secondsLeft(state.endsAt, now)} s</p>
          ) : null}
          <p className="muted">Order doesn't matter</p>
          <ol className="feud-boxes" aria-label="Your answers">
            {values.map((value, i) => {
              const row = rows[i];
              const repeatOf = marks.marked.includes(i) ? repeatGroups.find((g) => g.includes(i))?.find((n) => n !== i) : undefined;
              const errorId = repeatOf === undefined ? undefined : 'feud-box-' + team.id + '-' + i + '-repeat';
              const taken = values.filter((v, n) => n !== i && v.trim() !== '').map(repeatKey);
              return (
                <li key={i} className="feud-box">
                  <label htmlFor={'feud-box-' + team.id + '-' + i}>{i + 1}.</label>
                  {wordListId && editable ? (
                    <SuggestInput
                      id={'feud-box-' + team.id + '-' + i}
                      value={value}
                      onChange={(v: string) => change(i, v)}
                      words={words}
                      disabled={!showingThisTeam}
                      ariaLabel={'Answer ' + (i + 1)}
                      hidden={{ count: taken.length, has: (word) => taken.includes(repeatKey(word)) }}
                      onDone={(v) => checkRepeat(i, v)}
                      errorId={errorId}
                    />
                  ) : (
                    <input
                      id={'feud-box-' + team.id + '-' + i}
                      type="text"
                      autoComplete="off"
                      aria-label={'Answer ' + (i + 1)}
                      value={value}
                      disabled={!editable || !showingThisTeam}
                      onChange={(e) => change(i, e.target.value)}
                      onBlur={(e) => checkRepeat(i, e.target.value)}
                      aria-invalid={errorId ? true : undefined}
                      aria-describedby={errorId}
                    />
                  )}
                  {repeatOf !== undefined ? (
                    <p id={errorId} className="feud-box-repeat" role="alert">
                      You already wrote this in box {repeatOf + 1}.
                    </p>
                  ) : null}
                  {row ? (
                    <span className={'feud-row-result' + (typeof row.rank === 'number' && row.points > 0 ? ' feud-row-hit' : '')} data-testid={'feud-row-result-' + i}>
                      {typeof row.rank === 'number' && row.result !== 'duplicate'
                        ? row.result + (stats.get(row.rank) ? ' - ' + stats.get(row.rank) : '') + ' · #' + row.rank + ' · ' + row.points + ' pt'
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
          {editable && confirming ? (
            <div className="feud-submit-confirm" role="group" aria-label="Submit your answers?">
              <p>Submit? You can't change your answers after this.</p>
              <button type="button" className="btn btn-primary feud-submit" onClick={submit}>
                Yes, submit
              </button>
              <button type="button" className="btn feud-submit" onClick={() => setConfirming(false)}>
                Keep typing
              </button>
            </div>
          ) : null}
          {marks.refused && repeatGroups.length > 0 ? (
            <p className="feud-repeats" role="alert" data-testid="feud-repeats">
              {repeatsMessage(repeatGroups)}
            </p>
          ) : null}
          {!locked && !(editable && confirming) ? (
            <button
              type="button"
              className="btn btn-primary feud-submit"
              onClick={() => {
                if (noRepeats()) setConfirming(true);
              }}
              disabled={!editable || empty || !showingThisTeam}
            >
              {submitted ? 'Submitted' : 'Submit answers'}
            </button>
          ) : null}
          {!locked ? (
            <p className="muted" role="status" data-testid="feud-save-status">
              {submitUnsent
                ? 'Not sent yet. Keep this page open.'
                : submitted
                  ? 'Your answers are in.'
                  : 'Your answers save automatically. Submit when your team is done.'}
            </p>
          ) : null}
          {result ? (
            <p className="feud-total" data-testid="feud-total" role="status">
              {practice ? 'Practice, no points. ' : ''}Team total: <strong>{result.total}</strong> point(s)
              {!practice && bonus > 0 ? ', +' + bonus + ' speed bonus' : ''}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
