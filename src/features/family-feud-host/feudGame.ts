import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { scoreTeam, tokens, type FeudQuestion } from '../../lib/domain/feudMatch';
import type { ScoreEntry, Team, TimerSettings } from '../../lib/domain/types';
import {
  GRACE_MS,
  LOCKED_STATUS,
  PRACTICE_FEUD_QUESTION,
  PRACTICE_BOX_COUNT,
  PRACTICE_ID,
  REVEALED_STATUS,
  feudPracticeSubmissionsPath,
  isPractice,
  phaseOf,
  boxCountOf,
  feudGamePath,
  feudQuestionPath,
  feudRankPointsPath,
  feudSubmissionPath,
  feudSubmissionsPath,
  feudTimerSeconds,
  normalizeGameState,
  playOrder,
  readBoxes,
  readBoard,
  readPracticeBoard,
  readRankPoints,
  readStoredQuestions,
  scoreEntryId,
  scoringDueAt,
  storedStatus,
  feudContentPath,
  type FeudBoardEntry,
  type FeudContentQuestion,
  type FeudGameState,
  type FeudResultRow,
  type FeudSubmission,
} from './feudData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

type ScoreLog = Record<string, ScoreEntry>;

async function readState(db: Db, eventId: string): Promise<FeudGameState> {
  return normalizeGameState(await db.get<Partial<FeudGameState>>(feudGamePath(eventId)));
}

async function readQuestions(db: Db, eventId: string): Promise<FeudContentQuestion[]> {
  return playOrder(readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))));
}

/** Public fields copied when a question becomes current. Never answers or aliases. */
function publicFields(q: FeudContentQuestion) {
  return { questionId: q.id, questionText: q.text, boxCount: boxCountOf(q), wordList: q.wordList };
}

/**
 * The step the main host button was showing when it was tapped: the status and question id.
 * When given, the action only runs if the game is still on that step (checked inside a
 * transaction on games/family-feud), so a stale second tap cannot advance the next step.
 */
export interface ExpectedStep {
  status: FeudGameState['status'];
  questionId: string | null;
}

const STALE_STEP: ActionResult = { ok: false, message: 'The game already moved on. Check the status and tap again.' };

function stepMatches(state: FeudGameState, expected: ExpectedStep | undefined): boolean {
  return !expected || (state.status === expected.status && state.questionId === expected.questionId);
}

/** Opens a question for answers. Without questionId, opens the current one or the first. */
export async function openQuestion(
  db: Db,
  eventId: string,
  questionId?: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) return openAfterPractice(db, eventId, now);
  const list = await readQuestions(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No ready Family Feud questions yet.' };
  const state = await readState(db, eventId);
  if (state.status === 'open' || state.status === 'locked') return { ok: false, message: 'Finish the current question first.' };
  if (!stepMatches(state, expected)) return STALE_STEP;
  const id = questionId ?? state.questionId ?? list[0].id;
  const q = list.find((x) => x.id === id);
  if (!q) return { ok: false, message: 'That question is not ready.' };
  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const s = normalizeGameState(current as Partial<FeudGameState> | null);
    if (s.status === 'open' || s.status === 'locked' || !stepMatches(s, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...(current ?? {}),
      status: 'open',
      ...publicFields(q),
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      ...CLEARED_REVEAL,
    };
  });
  if (!tx.committed || stale) return { ok: false, message: 'Finish the current question first.' };
  return { ok: true, message: 'Question opened for ' + seconds + ' seconds.' };
}

/** Stops answers early. */
export async function lockQuestion(db: Db, eventId: string, now: number = db.now(), expected?: ExpectedStep): Promise<ActionResult> {
  const practice = isPractice(await db.get<unknown>(feudGamePath(eventId)));
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const state = normalizeGameState(current as Partial<FeudGameState> | null);
    if (state.status !== 'open' || !stepMatches(state, expected)) return undefined;
    return { ...(current ?? {}), status: { ...LOCKED_STATUS }, lockedAt: now };
  });
  if (practice) {
    return tx.committed
      ? { ok: true, message: 'Practice boxes locked. No points.' }
      : { ok: false, message: 'The question is not open.' };
  }
  return tx.committed ? { ok: true, message: 'Boxes locked. Scoring follows in a few seconds.' } : { ok: false, message: 'The question is not open.' };
}

interface Scored {
  teamId: string;
  rows: FeudResultRow[];
  total: number;
}

function toMatchQuestion(q: FeudContentQuestion): FeudQuestion {
  return { answers: q.answers.map((a) => ({ text: a.text, aliases: a.aliases, ...(a.points !== undefined ? { points: a.points } : {}) })), offBoard: q.offBoard };
}

/** Scores every team for the question from the saved submissions. Pure. */
export function scoreAllTeams(
  q: FeudContentQuestion,
  teamIds: readonly string[],
  subs: Record<string, FeudSubmission>,
  rankPoints: readonly number[],
): Scored[] {
  const boxCount = boxCountOf(q);
  const match = toMatchQuestion(q);
  return teamIds.map((teamId) => {
    const boxes = readBoxes(subs[teamId], boxCount);
    const s = scoreTeam(boxes, match, rankPoints);
    return {
      teamId,
      rows: s.rows.map((r) => ({ ...r, points: r.points * q.multiplier })),
      total: s.total * q.multiplier,
    };
  });
}

let keyCounter = 0;
function newKey(): string {
  const chars = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
  let time = Date.now();
  let stamp = '';
  for (let i = 0; i < 8; i++) {
    stamp = chars.charAt(time % 64) + stamp;
    time = Math.floor(time / 64);
  }
  keyCounter = (keyCounter + 1) % 4096;
  let random = '';
  for (let i = 0; i < 9; i++) random += chars.charAt(Math.floor(Math.random() * 64));
  return stamp + random + keyCounter.toString(36).padStart(3, '0');
}

function isActive(e: ScoreEntry | undefined): boolean {
  return Boolean(e && !e.undone && !e.undoOf);
}

/** Entries (any id) that belong to this team and question and still count. */
function activeEntriesFor(log: ScoreLog, questionId: string, teamId: string): string[] {
  const fixed = scoreEntryId(questionId, teamId);
  return Object.keys(log).filter((id) => {
    const e = log[id];
    if (!isActive(e) || e.teamId !== teamId) return false;
    return id === fixed || id.startsWith(fixed + '-r');
  });
}

function makeEntry(teamId: string, points: number, q: FeudContentQuestion, now: number): ScoreEntry {
  return {
    teamId,
    points,
    categoryId: 'games',
    activityId: 'family-feud',
    reason: 'Family Feud: ' + q.text + (q.multiplier !== 1 ? ' (x' + q.multiplier + ')' : '') + ' [feud:' + q.id + ']',
    at: now,
    byRole: 'host',
    undone: false,
    undoOf: null,
  };
}

/**
 * Writes the scores of one scoring run in a single score log transaction.
 * mode 'score': skips any team that already has an entry for this question (even an
 * undone one), so a second tap, a refresh or a second host device never doubles points.
 * mode 'rescore': undoes the team's current entry (marked undone plus an undo audit
 * entry) and writes the new points under a new id.
 */
async function writeScores(
  db: Db,
  eventId: string,
  q: FeudContentQuestion,
  scored: readonly Scored[],
  mode: 'score' | 'rescore',
  now: number,
): Promise<number> {
  let written = 0;
  await db.runTransaction<ScoreLog>(eventPath('scoreLog', eventId), (current) => {
    const log: ScoreLog = { ...(current ?? {}) };
    written = 0;
    for (const s of scored) {
      const fixed = scoreEntryId(q.id, s.teamId);
      if (mode === 'score') {
        const exists = Object.keys(log).some((id) => id === fixed || id.startsWith(fixed + '-r'));
        if (exists) continue;
        log[fixed] = makeEntry(s.teamId, s.total, q, now);
        written += 1;
        continue;
      }
      const active = activeEntriesFor(log, q.id, s.teamId);
      if (active.length === 1 && log[active[0]].points === s.total) continue;
      for (const id of active) {
        const original = log[id];
        log[id] = { ...original, undone: true };
        log[newKey()] = { ...original, at: now, reason: 'Undo: ' + original.reason, undone: true, undoOf: id };
      }
      let round = 1;
      while (log[fixed + '-r' + round]) round += 1;
      log[fixed + '-r' + round] = { ...makeEntry(s.teamId, s.total, q, now), reason: makeEntry(s.teamId, s.total, q, now).reason + ' (rescored)' };
      written += 1;
    }
    return written === 0 && mode === 'rescore' ? undefined : log;
  });
  return written;
}

async function saveResults(db: Db, eventId: string, q: FeudContentQuestion, scored: readonly Scored[], now: number): Promise<void> {
  const boxCount = boxCountOf(q);
  const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(eventId, q.id))) ?? {};
  const values: Record<string, unknown> = {};
  for (const s of scored) {
    values[s.teamId + '/boxes'] = readBoxes(subs[s.teamId], boxCount);
    // Leave rank out when there is no match, instead of writing null (Firebase would drop it anyway).
    const rows = s.rows.map((r) => {
      if (typeof r.rank === 'number') return r;
      return { box: r.box, result: r.result, points: r.points };
    });
    values[s.teamId + '/result'] = { rows, total: s.total, scoredAt: now };
  }
  if (scored.length) await db.update(feudSubmissionsPath(eventId, q.id), values);
}

async function computeScores(db: Db, eventId: string, q: FeudContentQuestion): Promise<Scored[]> {
  const teams = (await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {};
  const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(eventId, q.id))) ?? {};
  const rankPoints = readRankPoints(await db.get<unknown>(feudRankPointsPath(eventId)));
  return scoreAllTeams(q, Object.keys(teams).sort(), subs, rankPoints);
}

export interface ScoreResult extends ActionResult {
  scoredTeams: number;
}

/**
 * Scores every team for the current question and locks the boxes.
 * Safe to call from several host devices: entries use fixed ids and teams that
 * already have an entry are skipped.
 */
export async function scoreQuestion(db: Db, eventId: string, now: number = db.now()): Promise<ScoreResult> {
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) return scorePractice(db, eventId, now);
  const state = await readState(db, eventId);
  if (!state.questionId || (state.status !== 'open' && state.status !== 'locked')) {
    return { ok: false, message: 'No question to score.', scoredTeams: 0 };
  }
  const q = readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === state.questionId);
  if (!q) return { ok: false, message: 'The current question was not found.', scoredTeams: 0 };
  const scored = await computeScores(db, eventId, q);
  const written = await writeScores(db, eventId, q, scored, 'score', now);
  await saveResults(db, eventId, q, scored, now);
  await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const s = normalizeGameState(current as Partial<FeudGameState> | null);
    if (s.questionId !== q.id || s.status !== 'open') return undefined;
    return { ...(current ?? {}), status: { ...LOCKED_STATUS }, lockedAt: s.endsAt ?? now };
  });
  return { ok: true, message: 'Scored ' + scored.length + ' team(s)' + (written === 0 ? ' (already scored).' : '.'), scoredTeams: scored.length };
}

/**
 * Runs still in progress on this device, per database and event. The host page calls
 * scoreIfDue on every 250 ms tick, and on slow Wi-Fi one run can take longer than that.
 */
const scoreIfDueRunning = new WeakMap<Db, Set<string>>();

/** Scores automatically when the time (plus grace) is over. Called by the host page. Skips a new run while one is still in progress on this device. */
export async function scoreIfDue(db: Db, eventId: string, now: number = db.now()): Promise<ScoreResult | null> {
  let running = scoreIfDueRunning.get(db);
  if (!running) {
    running = new Set<string>();
    scoreIfDueRunning.set(db, running);
  }
  if (running.has(eventId)) return null;
  running.add(eventId);
  try {
    return await scoreIfDueOnce(db, eventId, now);
  } finally {
    running.delete(eventId);
  }
}

async function scoreIfDueOnce(db: Db, eventId: string, now: number): Promise<ScoreResult | null> {
  const state = await readState(db, eventId);
  const due = scoringDueAt(state);
  if (due === null || now < due || !state.questionId) return null;
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) {
    const psubs = (await db.get<Record<string, FeudSubmission>>(feudPracticeSubmissionsPath(eventId))) ?? {};
    const pteams = Object.keys((await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {});
    if (state.status === 'locked' && pteams.every((t) => Boolean(psubs[t]?.result))) return null;
    return scorePractice(db, eventId, now);
  }
  const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(eventId, state.questionId))) ?? {};
  const teams = (await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {};
  const log = (await db.get<ScoreLog>(eventPath('scoreLog', eventId))) ?? {};
  const teamIds = Object.keys(teams);
  const allScored =
    teamIds.length > 0 &&
    teamIds.every((t) => {
      const fixed = scoreEntryId(state.questionId as string, t);
      return Object.keys(log).some((id) => id === fixed || id.startsWith(fixed + '-r'));
    });
  const resultsSaved = teamIds.every((t) => Boolean(subs[t]?.result));
  if (allScored && resultsSaved && state.status === 'locked') return null;
  return scoreQuestion(db, eventId, now);
}

/** Reveals the board. Scores first if scoring has not happened yet. */
/** Options of the reveal (T37). */
export interface RevealOptions {
  /** Copy only the last rank to the public state; the host then shows the others one per tap. */
  oneByOne?: boolean;
}

/** Public reveal fields, cleared whenever the game leaves the revealed step. */
const CLEARED_REVEAL = { board: null, fact: null, source: null, resultsShown: null } as const;

export async function revealQuestion(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
  options: RevealOptions = {},
): Promise<ActionResult> {
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) {
    const ps = await readState(db, eventId);
    if (ps.status !== 'open' && ps.status !== 'locked') return { ok: false, message: 'Open a question first.' };
    if (!stepMatches(ps, expected)) return STALE_STEP;
    await scorePractice(db, eventId, now);
    const texts = PRACTICE_FEUD_QUESTION.answers.map((a) => a.text);
    const ptx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
      const s = normalizeGameState(current as Partial<FeudGameState> | null);
      if (s.questionId !== PRACTICE_ID || (s.status !== 'open' && s.status !== 'locked')) return undefined;
      return {
        ...(current ?? {}),
        status: { ...REVEALED_STATUS },
        ...CLEARED_REVEAL,
        // One by one: only the last rank is shown first; the others stay '' in the public state.
        practiceBoard: options.oneByOne ? texts.map((t, i) => (i === texts.length - 1 ? t : '')) : texts,
      };
    });
    return ptx.committed ? { ok: true, message: 'Practice board revealed. No points.' } : STALE_STEP;
  }
  const state = await readState(db, eventId);
  if (!state.questionId || (state.status !== 'open' && state.status !== 'locked')) {
    return { ok: false, message: 'Open a question first.' };
  }
  if (!stepMatches(state, expected)) return STALE_STEP;
  await scoreQuestion(db, eventId, now);
  const questionId = state.questionId;
  const q = readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === questionId);
  const answers = q?.answers ?? [];
  const shown: FeudBoardEntry[] = answers
    .map((a, i) => ({ rank: i + 1, text: a.text }))
    .filter((e) => !options.oneByOne || e.rank === answers.length);
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const s = normalizeGameState(current as Partial<FeudGameState> | null);
    // Scoring may have turned "open" into "locked"; anything else means another step already ran.
    if (s.questionId !== questionId || (s.status !== 'open' && s.status !== 'locked')) return undefined;
    return {
      ...(current ?? {}),
      status: { ...REVEALED_STATUS },
      board: shown.length ? shown : null,
      fact: q?.fact ? q.fact : null,
      source: q?.source ? q.source : null,
    };
  });
  if (!tx.committed) return STALE_STEP;
  return {
    ok: true,
    message: options.oneByOne && answers.length > 1 ? 'Board revealed from the last rank. Tap "Reveal next" for the next answer.' : 'Board revealed.',
  };
}

/**
 * T37 projector stage (owner review on #102): after the reveal the projector shows the board only.
 * The host then shows the fun fact and "Best this round" instead of the board, and can go back.
 * "resultsShown" in the public state is true while that stage is on. Only a revealed board can switch.
 */
export async function setResultsShown(db: Db, eventId: string, show: boolean): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  if (isPractice(raw)) return { ok: false, message: 'Practice has no fun fact or team results.' };
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (s.status !== 'revealed' || !s.questionId || s.questionId === PRACTICE_ID) return undefined;
    return { ...c, resultsShown: show ? true : null };
  });
  if (!tx.committed) return { ok: false, message: 'Reveal the board first.' };
  return { ok: true, message: show ? 'The projector shows the fun fact and top teams.' : 'The projector shows the board.' };
}

/** Ranks not shown yet on a revealed board, from the last rank up to 1. */
function hiddenRanks(total: number, shown: ReadonlySet<number>): number[] {
  const out: number[] = [];
  for (let r = total; r >= 1; r--) if (!shown.has(r)) out.push(r);
  return out;
}

/**
 * One by one (T37): shows the next answer above the ones already shown (last rank first).
 * With all = true ("Show all"), shows every remaining answer.
 */
export async function revealNextAnswer(db: Db, eventId: string, all = false): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  if (state.status !== 'revealed' || !state.questionId) return { ok: false, message: 'Reveal the board first.' };
  const q = practice ? null : readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === state.questionId);
  if (!practice && !q) return { ok: false, message: 'The current question was not found.' };
  let changed = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    changed = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (s.status !== 'revealed' || s.questionId !== state.questionId) return undefined;
    if (practice) {
      const texts = PRACTICE_FEUD_QUESTION.answers.map((a) => a.text);
      const board = readPracticeBoard(c.practiceBoard) ?? texts.map(() => '');
      const shown = new Set(texts.map((_, i) => i + 1).filter((r) => (board[r - 1] ?? '') !== ''));
      const hidden = hiddenRanks(texts.length, shown);
      if (hidden.length === 0) return undefined;
      const add = all ? hidden : hidden.slice(0, 1);
      const next = texts.map((t, i) => ((board[i] ?? '') !== '' || add.includes(i + 1) ? t : ''));
      changed = true;
      return { ...c, practiceBoard: next };
    }
    const answers = q!.answers;
    const board = readBoard(c.board);
    const shown = new Set(board.map((e) => e.rank));
    const hidden = hiddenRanks(answers.length, shown);
    if (hidden.length === 0) return undefined;
    const add = all ? hidden : hidden.slice(0, 1);
    const next = [...board, ...add.map((r) => ({ rank: r, text: answers[r - 1].text }))].sort((a, b) => a.rank - b.rank);
    changed = true;
    return { ...c, board: next };
  });
  if (!tx.committed || !changed) return { ok: false, message: 'Every answer is already shown.' };
  return { ok: true, message: all ? 'All answers shown.' : 'Next answer shown.' };
}

/** How many answers of the revealed board are shown, and how many there are. */
export function revealProgress(raw: unknown, answerCount: number, practice: boolean): { shown: number; total: number } {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (practice) {
    const board = readPracticeBoard(c.practiceBoard) ?? [];
    return { shown: board.filter((t) => t !== '').length, total: answerCount };
  }
  return { shown: readBoard(c.board).filter((e) => e.rank <= answerCount).length, total: answerCount };
}

/** Moves to the next question in play order (closed, not yet open). */
export async function nextQuestion(db: Db, eventId: string, expected?: ExpectedStep): Promise<ActionResult> {
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) return endPractice(db, eventId);
  const list = await readQuestions(db, eventId);
  const state = await readState(db, eventId);
  if (state.status === 'open' || state.status === 'locked') return { ok: false, message: 'Reveal the current question first.' };
  if (!stepMatches(state, expected)) return STALE_STEP;
  /** Writes only if the game is still on the step Next started from. */
  const guardedUpdate = async (values: Record<string, unknown>): Promise<boolean> => {
    const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
      const s = normalizeGameState(current as Partial<FeudGameState> | null);
      if (s.status !== state.status || s.questionId !== state.questionId) return undefined;
      return { ...(current ?? {}), ...values };
    });
    return tx.committed;
  };
  const index = state.questionId ? list.findIndex((q) => q.id === state.questionId) : -1;
  const next = list[index + 1];
  if (!next) {
    if (!(await guardedUpdate({ status: 'closed', ...CLEARED_REVEAL, practiceBoard: null }))) return STALE_STEP;
    return { ok: false, message: 'That was the last question.' };
  }
  const moved = await guardedUpdate({
    status: 'closed',
    ...CLEARED_REVEAL,
    practiceBoard: null,
    ...publicFields(next),
    opensAt: null,
    endsAt: null,
    lockedAt: null,
  });
  if (!moved) return STALE_STEP;
  return { ok: true, message: 'Next question ready. Press Open.' };
}

/** Selects a question from the list (closed). */
export async function selectQuestion(db: Db, eventId: string, questionId: string): Promise<ActionResult> {
  const rawBefore = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  if (isPractice(rawBefore)) {
    const ph = phaseOf(rawBefore?.status);
    if (ph === 'open' || ph === 'locked') return { ok: false, message: 'Reveal the current question first.' };
    const pq = (await readQuestions(db, eventId)).find((x) => x.id === questionId);
    if (!pq) return { ok: false, message: 'That question is not ready.' };
    await db.update(feudGamePath(eventId), {
      status: 'closed', ...publicFields(pq), opensAt: null, endsAt: null, lockedAt: null,
      practice: null, practiceReturnId: null, practiceBoard: null, ...CLEARED_REVEAL,
    });
    return { ok: true, message: 'Question selected. Press Open.' };
  }
  const state = await readState(db, eventId);
  if (state.status === 'open' || state.status === 'locked') return { ok: false, message: 'Reveal the current question first.' };
  const q = (await readQuestions(db, eventId)).find((x) => x.id === questionId);
  if (!q) return { ok: false, message: 'That question is not ready.' };
  await db.update(feudGamePath(eventId), { status: 'closed', ...publicFields(q), opensAt: null, endsAt: null, lockedAt: null, ...CLEARED_REVEAL });
  return { ok: true, message: 'Question selected. Press Open.' };
}

/** Label of the one main host button for the current status. */
export function mainButtonLabel(status: FeudGameState['status']): 'Open' | 'Lock' | 'Reveal' | 'Next' {
  if (status === 'open') return 'Lock';
  if (status === 'locked') return 'Reveal';
  if (status === 'revealed') return 'Next';
  return 'Open';
}

/** True when the last question in play order was played and Next was pressed: closed, last question still selected, its times kept. */
export async function allQuestionsPlayed(db: Db, eventId: string): Promise<boolean> {
  const state = await readState(db, eventId);
  if (state.status !== 'closed' || !state.questionId || state.opensAt === null) return false;
  const list = await readQuestions(db, eventId);
  return list.length > 0 && list[list.length - 1].id === state.questionId;
}

export async function pressMainButton(db: Db, eventId: string, expected?: ExpectedStep, options: RevealOptions = {}): Promise<ActionResult> {
  const state = await readState(db, eventId);
  if (!stepMatches(state, expected)) return STALE_STEP;
  if (await allQuestionsPlayed(db, eventId)) {
    return { ok: false, message: 'All questions played. Pick a question from the list to play it again.' };
  }
  const label = mainButtonLabel(state.status);
  if (label === 'Lock') return lockQuestion(db, eventId, db.now(), expected);
  if (label === 'Reveal') return revealQuestion(db, eventId, db.now(), expected, options);
  if (label === 'Next') return nextQuestion(db, eventId, expected);
  return openQuestion(db, eventId, undefined, db.now(), expected);
}

export interface NotMatchedGroup {
  text: string;
  key: string;
  count: number;
  teamIds: string[];
}

const groupKey = (text: string) => tokens(text).join(' ');

/** Groups unmatched (and duplicate) texts across all teams, most common first. */
export function groupNotMatched(subs: Record<string, FeudSubmission> | null | undefined): NotMatchedGroup[] {
  const groups = new Map<string, NotMatchedGroup>();
  for (const [teamId, sub] of Object.entries(subs ?? {})) {
    for (const row of toRows(sub)) {
      // No match (or duplicate) has no numeric rank. Firebase drops a stored null, so rank may be missing.
      if (typeof row.rank === 'number' || !(row.box ?? '').trim()) continue;
      const key = groupKey(row.box) || row.box.trim().toLowerCase();
      const g = groups.get(key) ?? { text: row.box.trim(), key, count: 0, teamIds: [] };
      g.count += 1;
      g.teamIds.push(teamId);
      groups.set(key, g);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

function toRows(sub: FeudSubmission | undefined): FeudResultRow[] {
  const rows = sub?.result?.rows;
  if (!rows) return [];
  return Array.isArray(rows) ? rows.filter(Boolean) : Object.values(rows as Record<string, FeudResultRow>);
}

/**
 * "Count as...": adds the text as an alias of answer number answerRank for this
 * question, then rescores every team once (earlier entries are undone and replaced).
 */
export async function countAs(
  db: Db,
  eventId: string,
  questionId: string,
  text: string,
  answerRank: number,
  now: number = db.now(),
): Promise<ScoreResult> {
  const alias = text.trim();
  if (!alias) return { ok: false, message: 'Nothing to add.', scoredTeams: 0 };
  const path = feudQuestionPath(eventId, questionId);
  let problem: string | null = null;
  await db.runTransaction<Record<string, unknown>>(path, (current) => {
    problem = null;
    if (!current) {
      problem = 'The question was not found.';
      return undefined;
    }
    const q = readStoredQuestions({ [questionId]: current })[0];
    const idx = answerRank - 1;
    if (!q || idx < 0 || idx >= q.answers.length) {
      problem = 'That answer number does not exist.';
      return undefined;
    }
    const answers = q.answers.map((a, i) =>
      i === idx
        ? { ...a, aliases: a.aliases.some((x) => groupKey(x) === groupKey(alias)) ? a.aliases : [...a.aliases, alias] }
        : { ...a, aliases: [...a.aliases] },
    );
    // The counted text is no longer an off-board look-alike for this question.
    const offBoard = q.offBoard.filter((x) => groupKey(x) !== groupKey(alias));
    return { ...current, answers, offBoard };
  });
  if (problem) return { ok: false, message: problem, scoredTeams: 0 };
  const q = readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === questionId);
  if (!q) return { ok: false, message: 'The question was not found.', scoredTeams: 0 };
  const scored = await computeScores(db, eventId, q);
  const written = await writeScores(db, eventId, q, scored, 'rescore', now);
  await saveResults(db, eventId, q, scored, now);
  return { ok: true, message: 'Counted "' + alias + '" as answer ' + answerRank + '. Rescored ' + written + ' team(s).', scoredTeams: written };
}

export { GRACE_MS, feudSubmissionPath, storedStatus };

// ---------------------------------------------------------------------------
// Practice question (T33)
// ---------------------------------------------------------------------------

const PRACTICE_PUBLIC = {
  questionId: PRACTICE_ID,
  questionText: PRACTICE_FEUD_QUESTION.text,
  boxCount: PRACTICE_BOX_COUNT,
  wordList: null,
};

/**
 * Start practice: opens the built-in practice question (4 plain boxes, no word list)
 * while no question is open. Practice answers from an earlier round are cleared first.
 */
export async function startPractice(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  if (state.status === 'open' || state.status === 'locked') {
    return { ok: false, message: 'Finish the current question first.' };
  }
  await db.set(feudPracticeSubmissionsPath(eventId), null);
  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  const returnId = isPractice(raw)
    ? typeof raw?.practiceReturnId === 'string'
      ? raw.practiceReturnId
      : null
    : state.questionId;
  await db.update(feudGamePath(eventId), {
    status: 'open',
    ...PRACTICE_PUBLIC,
    opensAt: now,
    endsAt: now + seconds * 1000,
    lockedAt: null,
    practice: true,
    practiceRound: now,
    practiceReturnId: returnId,
    practiceBoard: null,
    ...CLEARED_REVEAL,
  });
  return { ok: true, message: 'Practice opened for ' + seconds + ' seconds. No points.' };
}

/** Scores the practice answers onto the practice submissions only. Never writes to the score log. */
async function scorePractice(db: Db, eventId: string, now: number): Promise<ScoreResult> {
  const state = await readState(db, eventId);
  if (state.status !== 'open' && state.status !== 'locked') {
    return { ok: false, message: 'No question to score.', scoredTeams: 0 };
  }
  const q = PRACTICE_FEUD_QUESTION;
  const teams = (await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {};
  const subs = (await db.get<Record<string, FeudSubmission>>(feudPracticeSubmissionsPath(eventId))) ?? {};
  const rankPoints = readRankPoints(await db.get<unknown>(feudRankPointsPath(eventId)));
  const scored = scoreAllTeams(q, Object.keys(teams).sort(), subs, rankPoints);
  const values: Record<string, unknown> = {};
  for (const s of scored) {
    values[s.teamId + '/boxes'] = readBoxes(subs[s.teamId], PRACTICE_BOX_COUNT);
    values[s.teamId + '/result'] = {
      rows: s.rows.map((r) => (typeof r.rank === 'number' ? r : { box: r.box, result: r.result, points: r.points })),
      total: s.total,
      scoredAt: now,
    };
  }
  if (scored.length) await db.update(feudPracticeSubmissionsPath(eventId), values);
  await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const s = normalizeGameState(current as Partial<FeudGameState> | null);
    if (s.questionId !== PRACTICE_ID || s.status !== 'open') return undefined;
    return { ...(current ?? {}), status: { ...LOCKED_STATUS }, lockedAt: s.endsAt ?? now };
  });
  return { ok: true, message: 'Practice answers checked for ' + scored.length + ' team(s). No points.', scoredTeams: 0 };
}

/** The first ready question in play order with no score entry and no saved results, or null. */
export async function firstUnplayedQuestionId(db: Db, eventId: string): Promise<string | null> {
  const list = await readQuestions(db, eventId);
  const log = (await db.get<ScoreLog>(eventPath('scoreLog', eventId))) ?? {};
  const ids = Object.keys(log);
  for (const q of list) {
    const played = Object.keys((await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {}).some((t) => {
      const fixed = scoreEntryId(q.id, t);
      return ids.some((id) => id === fixed || id.startsWith(fixed + '-r'));
    });
    if (played) continue;
    const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(eventId, q.id))) ?? {};
    if (Object.values(subs).some((s) => s && s.result)) continue;
    return q.id;
  }
  return null;
}

async function afterPracticeValues(db: Db, eventId: string): Promise<{ values: Record<string, unknown>; target: string | null }> {
  const list = await readQuestions(db, eventId);
  const target = await firstUnplayedQuestionId(db, eventId);
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  let q = target ? list.find((x) => x.id === target) : undefined;
  if (!q) {
    const before = raw?.practiceReturnId;
    q = (typeof before === 'string' ? list.find((x) => x.id === before) : undefined) ?? list[list.length - 1];
  }
  return {
    target,
    values: {
      status: 'closed',
      ...(q ? publicFields(q) : { questionId: null, questionText: '', boxCount: 0, wordList: null }),
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      practice: null,
      practiceReturnId: null,
      practiceBoard: null,
      ...CLEARED_REVEAL,
    },
  };
}

/** Next after practice: back to the first unplayed real question (closed, press Open). */
export async function endPractice(db: Db, eventId: string): Promise<ActionResult> {
  const state = await readState(db, eventId);
  if (state.status === 'open' || state.status === 'locked') return { ok: false, message: 'Reveal the current question first.' };
  const { values } = await afterPracticeValues(db, eventId);
  await db.update(feudGamePath(eventId), values);
  return { ok: true, message: 'Practice finished. The first unplayed question is ready. Press Open.' };
}

/** Open while practice is revealed: opens the first unplayed real question. */
async function openAfterPractice(db: Db, eventId: string, now: number): Promise<ActionResult> {
  const state = await readState(db, eventId);
  if (state.status === 'open' || state.status === 'locked') return { ok: false, message: 'Finish the current question first.' };
  const { values, target } = await afterPracticeValues(db, eventId);
  await db.update(feudGamePath(eventId), values);
  if (target === null) return { ok: false, message: 'Practice finished. No unplayed question left.' };
  return openQuestion(db, eventId, target, now);
}
