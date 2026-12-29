import { syncGamePoints } from '../../lib/domain/gamePoints';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { readSpeedBonus } from '../../lib/domain/bonusPoints';
import { speedBonuses } from '../../lib/domain/speedBonus';
import { buildComebackSnapshot, comebackFactor, readComebackSnapshot } from './comeback';
import { answerPoints, scoreTeam, tokens, type FeudQuestion } from '../../lib/domain/feudMatch';
import type { ScoreEntry, Team, TimerSettings } from '../../lib/domain/types';
import {
  COUNTDOWN_MS,
  COUNTDOWN_STATUS,
  FEUD_SPEED_ACTIVITY_ID,
  GRACE_MS,
  LOCKED_STATUS,
  PRACTICE_BOX_COUNT,
  PRACTICE_FEUD_QUESTION,
  PRACTICE_ID,
  REVEALED_STATUS,
  boxCountOf,
  effectivePhase,
  feudContentPath,
  feudGamePath,
  feudPracticeSubmissionsPath,
  feudQuestionPath,
  feudRankPointsPath,
  feudSubmissionPath,
  feudSubmissionsPath,
  feudTimerSeconds,
  inStepCooldown,
  isPractice,
  normalizeGameState,
  practiceAnswersOfRound,
  practiceRoundOf,
  playOrder,
  readBoard,
  readBoxes,
  readRankPoints,
  readStoredQuestions,
  scoreEntryId,
  speedEntryId,
  storedStatus,
  type FeudBoardEntry,
  type FeudContentQuestion,
  type FeudGameState,
  type FeudResultRow,
  type FeudStatus,
  type FeudSubmission,
} from './feudData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

type ScoreLog = Record<string, ScoreEntry>;

/** Public fields copied at Step 3 (Start answers). Never answers or aliases. */
function publicFields(q: FeudContentQuestion) {
  // #319: the rule is always written (null when the question has none), so an old rule never stays with a new question.
  return { questionId: q.id, questionText: q.text, boxCount: boxCountOf(q), wordList: q.wordList, rule: q.rule ? q.rule : null };
}

/** Clears public question fields so phones cannot read question text, box count or word list before Step 3. */
const CLEARED_PUBLIC = { questionText: null, boxCount: null, wordList: null, rule: null } as const;

/** Public reveal fields, cleared whenever the game leaves the revealed step. */
const CLEARED_REVEAL = { board: null, fact: null, source: null, resultsShown: null, practiceBoard: null } as const;

async function readState(db: Db, eventId: string): Promise<FeudGameState> {
  return normalizeGameState(await db.get<Partial<FeudGameState>>(feudGamePath(eventId)));
}

async function readQuestions(db: Db, eventId: string): Promise<FeudContentQuestion[]> {
  return playOrder(readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))));
}

/**
 * The step the main host button was showing when it was tapped: effective phase and question id.
 * Checked inside a transaction on games/family-feud so double taps and two host devices cannot skip a step.
 */
export interface ExpectedStep {
  status: FeudStatus;
  questionId: string | null;
}

const STALE_STEP: ActionResult = { ok: false, message: 'The game already moved on. Check the status and tap again.' };

function stepMatches(state: FeudGameState, now: number, expected: ExpectedStep | undefined): boolean {
  if (!expected) return true;
  return effectivePhase(state, now) === expected.status && state.questionId === expected.questionId;
}

/** Checks both the expected step and the shared 2-second step cooldown when a host tap passes ExpectedStep. */
function stepAllowed(state: FeudGameState, now: number, expected: ExpectedStep | undefined): boolean {
  if (!expected) return true;
  return stepMatches(state, now, expected) && !inStepCooldown(state, now);
}

function hasQuestionScoreEntries(log: ScoreLog, questionId: string): boolean {
  const prefix = 'feud-' + questionId + '-';
  return Object.keys(log).some((id) => id.startsWith(prefix));
}

/** The first ready question in play order that has no score log entry yet, or null. */
export async function firstUnplayedQuestionId(db: Db, eventId: string): Promise<string | null> {
  const list = await readQuestions(db, eventId);
  const log = (await db.get<ScoreLog>(eventPath('scoreLog', eventId))) ?? {};
  return list.find((q) => !hasQuestionScoreEntries(log, q.id))?.id ?? null;
}

/**
 * Step 1: Starts Family Feud with a 5-second countdown.
 * Continues with the first unplayed question (or the selected unplayed question).
 * Never writes questionText, boxCount, wordList, or answers to the public game node yet.
 */
export async function startGame(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const list = await readQuestions(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No ready Family Feud questions yet.' };
  const rawBefore = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const state = normalizeGameState(rawBefore as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff !== 'closed' && !(isPractice(rawBefore) && eff === 'revealed')) {
    return { ok: false, message: 'Finish the current question first.' };
  }
  if (!stepAllowed(state, now, expected)) return STALE_STEP;

  const log = (await db.get<ScoreLog>(eventPath('scoreLog', eventId))) ?? {};
  const selectedOk =
    !isPractice(rawBefore) &&
    state.questionId !== null &&
    list.some((q) => q.id === state.questionId) &&
    !hasQuestionScoreEntries(log, state.questionId);
  const id = selectedOk ? state.questionId! : (list.find((q) => !hasQuestionScoreEntries(log, q.id))?.id ?? null);
  if (!id) return { ok: false, message: 'All questions have been played.' };

  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    const curEff = effectivePhase(s, now);
    if ((curEff !== 'closed' && !(isPractice(c) && curEff === 'revealed')) || !stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: { ...COUNTDOWN_STATUS },
      questionId: id,
      ...CLEARED_PUBLIC,
      countdownEndsAt: now + COUNTDOWN_MS,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      stepChangedAt: now,
      practice: null,
      practiceReturnId: null,
      ...CLEARED_REVEAL,
      endedAt: null,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not start the game.' };
  await syncGamePoints(db, eventId, 'family-feud');
  return { ok: true, message: 'Game starting: 5 second countdown.' };
}

/**
 * Fallback for Step 2 -> Step 3 (#247): Starts answers for a question that is still in the
 * "shown" step: the host page was closed or offline when the countdown ended, or the game
 * was in the old "shown" step when the new version was published (real or practice).
 * Publishes questionText, boxCount and wordList so phones unlock.
 */
export async function startAnswers(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  if (effectivePhase(state, now) !== 'shown') {
    return { ok: false, message: 'Wait for the question to be shown first.' };
  }
  const q = practice
    ? PRACTICE_FEUD_QUESTION
    : (await readQuestions(db, eventId)).find((x) => x.id === state.questionId);
  if (!q) return { ok: false, message: 'The current question was not found.' };

  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  const pub = practice
    ? { questionId: PRACTICE_ID, questionText: PRACTICE_FEUD_QUESTION.text, boxCount: PRACTICE_BOX_COUNT, wordList: null, rule: null }
    : publicFields(q);
  const comeback = practice ? null : await buildComebackSnapshot(db, eventId, q.id);

  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (effectivePhase(s, now) !== 'shown' || s.questionId !== q.id || !stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    const stored = (c.comeback && typeof c.comeback === 'object' ? { ...(c.comeback as Record<string, unknown>) } : {}) as Record<string, unknown>;
    if (comeback && stored[q.id] == null) stored[q.id] = comeback;
    return {
      ...c,
      ...(comeback ? { comeback: stored } : {}),
      status: 'open',
      ...pub,
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      ...CLEARED_REVEAL,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not start answers.' };
  if (!practice) await syncGamePoints(db, eventId, 'family-feud');
  return { ok: true, message: (practice ? 'Practice answers' : 'Answers') + ' open for ' + seconds + ' seconds.' };
}

/**
 * Opens a question directly into Step 3 (answering). Kept for existing tests and helpers;
 * the host UI runs Step 1 -> Step 2 -> Step 3 via startGame / startAnswers.
 */
export async function openQuestion(
  db: Db,
  eventId: string,
  questionId?: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const rawBefore = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  if (isPractice(rawBefore)) {
    const ph = effectivePhase(normalizeGameState(rawBefore as Partial<FeudGameState>), now);
    if (ph === 'shown') return startAnswers(db, eventId, now, expected);
    const { values, target } = await afterPracticeValues(db, eventId);
    await db.update(feudGamePath(eventId), values);
    if (target === null) return { ok: false, message: 'Practice finished. No unplayed question left.' };
    return openQuestion(db, eventId, target, now);
  }
  const list = await readQuestions(db, eventId);
  if (list.length === 0) return { ok: false, message: 'No ready Family Feud questions yet.' };
  const state = normalizeGameState(rawBefore as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'open' || eff === 'locked') return { ok: false, message: 'Finish the current question first.' };
  if (!stepMatches(state, now, expected)) return STALE_STEP;
  const id = questionId ?? state.questionId ?? list[0].id;
  const q = list.find((x) => x.id === id);
  if (!q) return { ok: false, message: 'That question is not ready.' };
  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  const comeback = await buildComebackSnapshot(db, eventId, q.id);
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    const sEff = effectivePhase(s, now);
    if (sEff === 'open' || sEff === 'locked' || !stepMatches(s, now, expected)) {
      stale = true;
      return undefined;
    }
    const stored = (c.comeback && typeof c.comeback === 'object' ? { ...(c.comeback as Record<string, unknown>) } : {}) as Record<string, unknown>;
    if (stored[q.id] == null) stored[q.id] = comeback;
    return {
      ...c,
      comeback: stored,
      status: 'open',
      ...publicFields(q),
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      ...CLEARED_REVEAL,
    };
  });
  if (!tx.committed || stale) return { ok: false, message: 'Finish the current question first.' };
  await syncGamePoints(db, eventId, 'family-feud');
  return { ok: true, message: 'Question opened for ' + seconds + ' seconds.' };
}

/**
 * Step 3 -> Step 4: Ends answering time early and locks phones immediately.
 */
export async function endTimeEarly(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const practice = isPractice(await db.get<unknown>(feudGamePath(eventId)));
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const state = normalizeGameState(current as Partial<FeudGameState> | null);
    if (state.status !== 'open') return undefined;
    if (!stepAllowed(state, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...(current ?? {}),
      status: { ...LOCKED_STATUS },
      lockedAt: now,
      endsAt: state.endsAt !== null ? Math.min(state.endsAt, now) : now,
      stepChangedAt: now,
    };
  });
  if (!tx.committed) return stale || expected ? STALE_STEP : { ok: false, message: 'The question is not open.' };
  if (!practice) await syncGamePoints(db, eventId, 'family-feud');
  return {
    ok: true,
    message: practice ? 'Practice boxes locked. No points.' : 'Time ended early. Answers locked.',
  };
}

/** Alias kept for callers that used lockQuestion. */
export const lockQuestion = endTimeEarly;

export interface Scored {
  teamId: string;
  rows: FeudResultRow[];
  /** Points for the answers, without the speed bonus. */
  total: number;
  /** Speed bonus on top of the total, 0 for most teams. */
  bonus: number;
}

function toMatchQuestion(q: FeudContentQuestion): FeudQuestion {
  return {
    answers: q.answers.map((a) => ({ text: a.text, aliases: a.aliases, ...(a.points !== undefined ? { points: a.points } : {}) })),
    offBoard: q.offBoard,
  };
}

/** Scores every team for the question from the saved submissions. Pure — runs on the host page without writing to DB. */
export function scoreAllTeams(
  q: FeudContentQuestion,
  teamIds: readonly string[],
  subs: Record<string, FeudSubmission>,
  rankPoints: readonly number[],
  speedBonus: readonly number[],
  doubledTeamIds: readonly string[] = [],
): Scored[] {
  const doubled = new Set(doubledTeamIds);
  const boxCount = boxCountOf(q);
  const match = toMatchQuestion(q);
  const scored = teamIds.map((teamId) => {
    const boxes = readBoxes(subs[teamId], boxCount);
    const s = scoreTeam(boxes, match, rankPoints);
    const factor = comebackFactor(q.multiplier, doubled.has(teamId));
    return {
      teamId,
      rows: s.rows.map((r) => ({ ...r, points: r.points * factor })),
      total: s.total * factor,
    };
  });
  // One right answer is enough for the bonus, but a team with none never takes a place.
  const bonuses = speedBonuses(
    scored
      .filter((s) => s.rows.some((r) => typeof r.rank === 'number'))
      .map((s) => ({ teamId: s.teamId, submittedAt: subs[s.teamId]?.submittedAt ?? null })),
    speedBonus,
  );
  return scored.map((s) => ({ ...s, bonus: bonuses.find((b) => b.teamId === s.teamId)?.points ?? 0 }));
}

/** Counts how many teams matched each rank (index 0 is rank 1). */
export function teamCountsByRank(scored: readonly Scored[], answerCount: number): number[] {
  const counts = Array.from({ length: answerCount }, () => 0);
  for (const s of scored) {
    const seen = new Set<number>();
    for (const r of s.rows) {
      if (typeof r.rank === 'number' && r.rank >= 1 && r.rank <= answerCount && !seen.has(r.rank)) {
        seen.add(r.rank);
        counts[r.rank - 1] += 1;
      }
    }
  }
  return counts;
}

function buildBoardEntry(
  q: FeudContentQuestion,
  rank: number,
  rankPoints: readonly number[],
  counts: readonly number[],
): FeudBoardEntry {
  const ans = q.answers[rank - 1];
  const pts = answerPoints(ans, rank - 1, rankPoints) * q.multiplier;
  return {
    rank,
    text: ans.text,
    points: pts,
    teamCount: counts[rank - 1] ?? 0,
    ...(ans.stat ? { stat: ans.stat } : {}),
  };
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

/** Entries that still count under this fixed id or one of its rescored ids (`-r1`, `-r2`, ...). */
function activeEntriesFor(log: ScoreLog, fixed: string): string[] {
  return Object.keys(log).filter((id) => isActive(log[id]) && (id === fixed || id.startsWith(fixed + '-r')));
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

function makeSpeedEntry(teamId: string, points: number, q: FeudContentQuestion, now: number): ScoreEntry {
  return {
    ...makeEntry(teamId, points, q, now),
    activityId: FEUD_SPEED_ACTIVITY_ID,
    reason: 'Family Feud speed bonus [feud:' + q.id + ']',
  };
}

/**
 * Replaces what counts under a fixed id: undoes the current entry (marked undone plus
 * an undo audit entry) and writes `entry` under a new id, or nothing when it is null.
 * Returns false when the right points were already there.
 */
function replaceEntry(log: ScoreLog, fixed: string, entry: ScoreEntry | null, now: number): boolean {
  const active = activeEntriesFor(log, fixed);
  if (entry ? active.length === 1 && log[active[0]].points === entry.points : active.length === 0) return false;
  for (const id of active) {
    const original = log[id];
    log[id] = { ...original, undone: true };
    log[newKey()] = { ...original, at: now, reason: 'Undo: ' + original.reason, undone: true, undoOf: id };
  }
  if (entry) {
    let round = 1;
    while (log[fixed + '-r' + round]) round += 1;
    log[fixed + '-r' + round] = { ...entry, reason: entry.reason + ' (rescored)' };
  }
  return true;
}

/**
 * Writes the scores and speed bonuses of one scoring run in a single score log transaction.
 * mode 'score': skips any team that already has an entry for this question (even an
 * undone one), so a second tap, a refresh or a second host device never doubles points.
 * mode 'rescore': replaces the team's entries where the points or the bonus changed.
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
        if (s.bonus > 0) log[speedEntryId(q.id, s.teamId)] = makeSpeedEntry(s.teamId, s.bonus, q, now);
        written += 1;
        continue;
      }
      const points = replaceEntry(log, fixed, makeEntry(s.teamId, s.total, q, now), now);
      const speed = s.bonus > 0 ? makeSpeedEntry(s.teamId, s.bonus, q, now) : null;
      const bonus = replaceEntry(log, speedEntryId(q.id, s.teamId), speed, now);
      if (points || bonus) written += 1;
    }
    return written === 0 && mode === 'rescore' ? undefined : log;
  });
  return written;
}

/** Writes all teams' results in a single multi-path update on submissions/family-feud/{qId}. */
async function saveResults(
  db: Db,
  eventId: string,
  q: FeudContentQuestion,
  scored: readonly Scored[],
  now: number,
  subsArg?: Record<string, FeudSubmission>,
  practice = false,
): Promise<void> {
  const boxCount = boxCountOf(q);
  const path = practice ? feudPracticeSubmissionsPath(eventId) : feudSubmissionsPath(eventId, q.id);
  let subs = subsArg ?? ((await db.get<Record<string, FeudSubmission>>(path)) ?? {});
  const round = practice ? practiceRoundOf(await db.get<unknown>(feudGamePath(eventId))) : 0;
  if (practice) subs = practiceAnswersOfRound(subs, round);
  const values: Record<string, unknown> = {};
  for (const s of scored) {
    values[s.teamId + '/boxes'] = readBoxes(subs[s.teamId], boxCount);
    const rows = s.rows.map((r) => {
      if (typeof r.rank === 'number') return r;
      return { box: r.box, result: r.result, points: r.points };
    });
    values[s.teamId + '/result'] = { rows, total: s.total, bonus: s.bonus, scoredAt: now };
    if (practice) values[s.teamId + '/practiceRound'] = round;
    // An old Submit left on the shared path must not lock the team in this round.
    if (practice && !subs[s.teamId]) values[s.teamId + '/submittedAt'] = null;
  }
  if (scored.length) await db.update(path, values);
}

async function computeScoresWithData(
  db: Db,
  eventId: string,
  q: FeudContentQuestion,
  practice = false,
): Promise<{ scored: Scored[]; subs: Record<string, FeudSubmission>; rankPoints: number[] }> {
  const [teamsRaw, subsRaw, rankRaw, speedRaw] = await Promise.all([
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<Record<string, FeudSubmission>>(practice ? feudPracticeSubmissionsPath(eventId) : feudSubmissionsPath(eventId, q.id)),
    practice ? Promise.resolve(null) : db.get<unknown>(feudRankPointsPath(eventId)),
    db.get<unknown>(eventPath('settings/speedBonus', eventId)),
  ]);
  const teams = teamsRaw ?? {};
  const subs = practice
    ? practiceAnswersOfRound(subsRaw, practiceRoundOf(await db.get<unknown>(feudGamePath(eventId))))
    : (subsRaw ?? {});
  const rankPoints = practice ? [...readRankPoints(null)] : readRankPoints(rankRaw);
  const snap = practice ? null : readComebackSnapshot(await db.get<unknown>(feudGamePath(eventId) + '/comeback/' + q.id));
  const doubled = snap?.active ? snap.teamIds : [];
  const scored = scoreAllTeams(q, Object.keys(teams).sort(), subs, rankPoints, readSpeedBonus(speedRaw), doubled);
  return { scored, subs, rankPoints };
}

export interface ScoreResult extends ActionResult {
  scoredTeams: number;
}

/**
 * Reveals one or more answers on the board (in any order).
 * Only allowed when phones are locked (after 0:00 or End time early), or if closed early from /host.
 * Results and scoreLog points are written TOGETHER, ONCE, in one batch when the LAST answer is revealed.
 */
async function revealRanks(
  db: Db,
  eventId: string,
  ranksToReveal: number[] | 'all',
  now: number,
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  const closedEarly =
    state.status === 'closed' &&
    Boolean(state.questionId) &&
    state.opensAt !== null;

  if (!state.questionId || (eff !== 'locked' && !closedEarly)) {
    const msg =
      eff === 'open'
        ? 'Wait for time to end or press End time early first.'
        : eff === 'revealed'
          ? 'Every answer is already revealed.'
          : 'No locked question to reveal.';
    return { ok: false, message: msg };
  }
  if (!stepMatches(state, now, expected)) return STALE_STEP;

  const q = practice
    ? PRACTICE_FEUD_QUESTION
    : readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === state.questionId);
  if (!q) return { ok: false, message: 'The current question was not found.' };

  const { scored, subs, rankPoints } = await computeScoresWithData(db, eventId, q, practice);
  const counts = teamCountsByRank(scored, q.answers.length);

  const existingBoard = readBoard(raw?.board);
  const existingSet = new Set(existingBoard.map((e) => e.rank));
  const allRanks = q.answers.map((_, i) => i + 1);
  const targetRanks =
    ranksToReveal === 'all'
      ? allRanks.filter((r) => !existingSet.has(r))
      : ranksToReveal.filter((r) => r >= 1 && r <= q.answers.length && !existingSet.has(r));

  if (targetRanks.length === 0 && existingSet.size >= q.answers.length) {
    return { ok: false, message: 'Every answer is already revealed.' };
  }
  if (targetRanks.length === 0 && ranksToReveal !== 'all') {
    return { ok: false, message: 'That answer is already revealed.' };
  }
  if (ranksToReveal === 'all' && !stepAllowed(state, now, expected)) {
    return STALE_STEP;
  }

  const combinedSet = new Set([...existingSet, ...targetRanks]);
  const willComplete = combinedSet.size >= q.answers.length;

  // When the LAST answer is revealed, write points and results for all teams together first (one transaction + one update)
  // so phones and leaderboard update together within <1s.
  if (willComplete) {
    if (practice) {
      await saveResults(db, eventId, q, scored, now, subs, true);
    } else {
      await Promise.all([
        writeScores(db, eventId, q, scored, 'score', now),
        saveResults(db, eventId, q, scored, now, subs, false),
      ]);
    }
  }

  let becameComplete = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    becameComplete = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    const sEff = effectivePhase(s, now);
    const sClosedEarly = s.status === 'closed' && s.questionId === q.id && s.opensAt !== null;
    if (s.questionId !== q.id || (sEff !== 'locked' && !sClosedEarly)) return undefined;
    if (ranksToReveal === 'all' && !stepAllowed(s, now, expected)) return undefined;
    const curBoard = readBoard(c.board);
    const curSet = new Set(curBoard.map((e) => e.rank));
    const toAdd =
      ranksToReveal === 'all'
        ? allRanks.filter((r) => !curSet.has(r))
        : targetRanks.filter((r) => !curSet.has(r));
    const mergedRanks = [...new Set([...curSet, ...toAdd])].sort((a, b) => a - b);
    const nextBoard = mergedRanks.map((r) => buildBoardEntry(q, r, rankPoints, counts));
    const complete = nextBoard.length >= q.answers.length;
    becameComplete = complete;
    return {
      ...c,
      status: complete ? { ...REVEALED_STATUS } : sClosedEarly ? 'closed' : { ...LOCKED_STATUS },
      lockedAt: s.lockedAt ?? s.endsAt ?? now,
      board: nextBoard.length ? nextBoard : null,
      fact: complete && !practice && q.fact ? q.fact : null,
      source: complete && !practice && q.source ? q.source : null,
      ...(complete ? { stepChangedAt: now } : {}),
    };
  });

  if (!tx.committed) return STALE_STEP;

  // Handle race: if another host device revealed the second-to-last answer right before our transaction,
  // our transaction may have completed the board even though willComplete was false on our initial read.
  if (becameComplete && !willComplete) {
    if (practice) {
      await saveResults(db, eventId, q, scored, now, subs, true);
    } else {
      await Promise.all([
        writeScores(db, eventId, q, scored, 'score', now),
        saveResults(db, eventId, q, scored, now, subs, false),
      ]);
    }
  }

  // A step of the game: the host writes the two numbers again. After the full reveal
  // the points of this question are given, so "Still to win" drops. Practice changes nothing.
  if (!practice) await syncGamePoints(db, eventId, 'family-feud');
  if (becameComplete) {
    return {
      ok: true,
      message: practice ? 'Practice board revealed. No points.' : 'All answers revealed and points saved.',
    };
  }
  const r = targetRanks[0];
  return { ok: true, message: 'Revealed answer ' + r + '.' };
}

/** Reveals a single answer by 1-based rank, in any order. Cannot be hidden again. */
export async function revealAnswer(
  db: Db,
  eventId: string,
  rank: number,
  now: number = db.now(),
): Promise<ActionResult> {
  return revealRanks(db, eventId, [rank], now);
}

/** Reveals every remaining unrevealed answer at once and writes points/results for all teams. */
export async function revealAllRemaining(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  return revealRanks(db, eventId, 'all', now, expected);
}

/** Alias for revealing the whole board (all remaining answers). */
export const revealQuestion = revealAllRemaining;

/**
 * T37 projector stage: after all answers are revealed, the host can switch the projector
 * to the fun fact and "Best this round" instead of the board, and back.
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
  if (!tx.committed) return { ok: false, message: 'Reveal all answers first.' };
  return { ok: true, message: show ? 'The projector shows the fun fact and top teams.' : 'The projector shows the board.' };
}

/** How many answers of the board are shown, and how many there are. */
export function revealProgress(raw: unknown, answerCount: number): { shown: number; total: number } {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { shown: readBoard(c.board).filter((e) => e.rank <= answerCount).length, total: answerCount };
}

/**
 * Step 5 -> next question open (or End game after the last question) (#247):
 * One press opens the next question at once, in one transaction: status open, opensAt now,
 * endsAt from the Family Feud timer, and the public question fields. Everything startAnswers
 * does also happens here, including the Comeback teams fixed at the moment the question opens.
 */
export async function nextQuestion(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  if (isPractice(await db.get<unknown>(feudGamePath(eventId)))) return endPractice(db, eventId, now, expected);
  const list = await readQuestions(db, eventId);
  const state = await readState(db, eventId);
  const eff = effectivePhase(state, now);
  if (eff !== 'revealed') return { ok: false, message: 'Reveal all answers first.' };
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  const index = state.questionId ? list.findIndex((q) => q.id === state.questionId) : -1;
  const next = list[index + 1];
  if (!next) {
    return endGame(db, eventId, now, expected);
  }
  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  const comeback = await buildComebackSnapshot(db, eventId, next.id);
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (effectivePhase(s, now) !== 'revealed' || s.questionId !== state.questionId || !stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    const stored = (c.comeback && typeof c.comeback === 'object' ? { ...(c.comeback as Record<string, unknown>) } : {}) as Record<string, unknown>;
    if (stored[next.id] == null) stored[next.id] = comeback;
    return {
      ...c,
      comeback: stored,
      status: 'open',
      ...publicFields(next),
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      ...CLEARED_REVEAL,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not move to the next question.' };
  await syncGamePoints(db, eventId, 'family-feud');
  return { ok: true, message: 'Next question open for ' + seconds + ' seconds. Phones can answer now.' };
}

/**
 * After the 5 second countdown of "Start game" (or "Start practice"), the host page opens the
 * question by itself (#247), with its full time, and does everything startAnswers does (the
 * Comeback teams are fixed at this moment). Only a stored countdown that has ended is opened,
 * in one guarded transaction, so two host devices open it once and the timer starts once.
 * A stored "shown" step (a game from the old flow) is left for the fallback "Start answers" button.
 */
export async function openAfterCountdown(
  db: Db,
  eventId: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const practice = isPractice(raw);
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  const ended = state.status === 'countdown' && state.countdownEndsAt !== null && now >= state.countdownEndsAt;
  if (!ended) return { ok: false, message: 'The countdown is not finished.' };
  const q = practice
    ? PRACTICE_FEUD_QUESTION
    : (await readQuestions(db, eventId)).find((x) => x.id === state.questionId);
  if (!q) return { ok: false, message: 'The current question was not found.' };
  const id = practice ? PRACTICE_ID : state.questionId!;
  const seconds = feudTimerSeconds(await db.get<TimerSettings>(eventPath('settings/timers', eventId)));
  const pub = practice
    ? { questionId: PRACTICE_ID, questionText: PRACTICE_FEUD_QUESTION.text, boxCount: PRACTICE_BOX_COUNT, wordList: null, rule: null }
    : publicFields(q as FeudContentQuestion);
  const comeback = practice ? null : await buildComebackSnapshot(db, eventId, id);

  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (s.status !== 'countdown' || s.countdownEndsAt === null || now < s.countdownEndsAt) return undefined;
    if (s.questionId !== id || isPractice(c) !== practice) return undefined;
    const stored = (c.comeback && typeof c.comeback === 'object' ? { ...(c.comeback as Record<string, unknown>) } : {}) as Record<string, unknown>;
    if (comeback && stored[id] == null) stored[id] = comeback;
    return {
      ...c,
      ...(comeback ? { comeback: stored } : {}),
      status: 'open',
      ...pub,
      countdownEndsAt: null,
      opensAt: now,
      endsAt: now + seconds * 1000,
      lockedAt: null,
      stepChangedAt: now,
      ...CLEARED_REVEAL,
    };
  });
  if (!tx.committed) return { ok: false, message: 'The question is already open.' };
  if (!practice) await syncGamePoints(db, eventId, 'family-feud');
  return { ok: true, message: (practice ? 'Practice answers' : 'Answers') + ' open for ' + seconds + ' seconds.' };
}

/** Ends the game and returns the big screen to the leaderboard. */
export async function endGame(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    if (!stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return {
      ...c,
      status: 'closed',
      ...CLEARED_PUBLIC,
      countdownEndsAt: null,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      stepChangedAt: now,
      ...CLEARED_REVEAL,
      // The bonus round looks for ties from here on (#209).
      endedAt: isPractice(c) ? (c.endedAt ?? null) : now,
    };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Could not end the game.' };
  if (!isPractice(await db.get<unknown>(feudGamePath(eventId)))) await syncGamePoints(db, eventId, 'family-feud', { ended: true });
  return { ok: true, message: 'Game ended. Big screen returned to the leaderboard.' };
}

/** Selects a question from the list while closed (or revealed). */
export async function selectQuestion(
  db: Db,
  eventId: string,
  questionId: string,
  now: number = db.now(),
): Promise<ActionResult> {
  const rawBefore = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const state = normalizeGameState(rawBefore as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: 'Reveal the current question first.' };
  }
  const q = (await readQuestions(db, eventId)).find((x) => x.id === questionId);
  if (!q) return { ok: false, message: 'That question is not ready.' };
  await db.update(feudGamePath(eventId), {
    status: 'closed',
    questionId: q.id,
    ...CLEARED_PUBLIC,
    countdownEndsAt: null,
    opensAt: null,
    endsAt: null,
    lockedAt: null,
    stepChangedAt: null,
    practice: null,
    practiceReturnId: null,
    ...CLEARED_REVEAL,
  });
  return { ok: true, message: 'Question selected. Press Start game.' };
}

/** Label of the one large host button for the current step. */
export function mainButtonLabel(
  phase: FeudStatus,
  isLastQuestion: boolean,
  practice: boolean,
  closedEarly: boolean,
): string {
  if (phase === 'closed') return closedEarly ? 'Reveal all the rest' : 'Start game';
  if (phase === 'countdown') return 'Starting…';
  if (phase === 'shown') return 'Start answers';
  if (phase === 'open') return 'End time early';
  if (phase === 'locked') return 'Reveal all the rest';
  if (practice) return 'End practice';
  return isLastQuestion ? 'End game' : 'Next question';
}

/** Runs the action for the one large host button, guarded by ExpectedStep. */
export async function pressMainButton(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  const guard: ExpectedStep = expected ?? { status: eff, questionId: state.questionId };
  if (!stepAllowed(state, now, guard)) return STALE_STEP;
  if (eff === 'closed') {
    const closedEarly = Boolean(state.questionId) && state.opensAt !== null;
    if (closedEarly) return revealAllRemaining(db, eventId, now, guard);
    return startGame(db, eventId, now, guard);
  }
  if (eff === 'countdown') return { ok: false, message: 'Countdown in progress.' };
  if (eff === 'shown') return startAnswers(db, eventId, now, guard);
  if (eff === 'open') return endTimeEarly(db, eventId, now, guard);
  if (eff === 'locked') return revealAllRemaining(db, eventId, now, guard);
  return nextQuestion(db, eventId, now, guard);
}

export interface NotMatchedGroup {
  text: string;
  key: string;
  count: number;
  teamIds: string[];
}

const groupKey = (text: string) => tokens(text).join(' ');

/** Groups unmatched (and duplicate) texts from in-memory scored results (used on host before final reveal). */
export function groupNotMatchedFromScored(scored: readonly Scored[]): NotMatchedGroup[] {
  const groups = new Map<string, NotMatchedGroup>();
  for (const s of scored) {
    for (const row of s.rows) {
      if (typeof row.rank === 'number' || !(row.box ?? '').trim()) continue;
      const key = groupKey(row.box) || row.box.trim().toLowerCase();
      const g = groups.get(key) ?? { text: row.box.trim(), key, count: 0, teamIds: [] };
      g.count += 1;
      g.teamIds.push(s.teamId);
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

/** Groups unmatched (and duplicate) texts across saved submission results, most common first. */
export function groupNotMatched(subs: Record<string, FeudSubmission> | null | undefined): NotMatchedGroup[] {
  const groups = new Map<string, NotMatchedGroup>();
  for (const [teamId, sub] of Object.entries(subs ?? {})) {
    for (const row of toRows(sub)) {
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

/**
 * "Count as...": adds the text as an alias of answer number answerRank for this question.
 * - Before the last reveal: does NOT write scoreLog or submission results yet (only updates
 *   teamCount on already-revealed board entries if any).
 * - After the last reveal: rescores every team once (earlier entries are undone and replaced).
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
    const offBoard = q.offBoard.filter((x) => groupKey(x) !== groupKey(alias));
    return { ...current, answers, offBoard };
  });
  if (problem) return { ok: false, message: problem, scoredTeams: 0 };

  const q = readStoredQuestions(await db.get<unknown>(feudContentPath(eventId))).find((x) => x.id === questionId);
  if (!q) return { ok: false, message: 'The question was not found.', scoredTeams: 0 };

  const [rawGame, logRaw] = await Promise.all([
    db.get<Record<string, unknown>>(feudGamePath(eventId)),
    db.get<ScoreLog>(eventPath('scoreLog', eventId)),
  ]);
  const state = normalizeGameState(rawGame as Partial<FeudGameState> | null);
  const alreadyScored =
    (state.questionId === questionId && state.status === 'revealed') ||
    hasQuestionScoreEntries(logRaw ?? {}, questionId);

  const { scored, subs, rankPoints } = await computeScoresWithData(db, eventId, q, false);
  const counts = teamCountsByRank(scored, q.answers.length);

  // Refresh team counts on any already-revealed board entries for this question.
  if (state.questionId === questionId) {
    await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
      const c = (current ?? {}) as Record<string, unknown>;
      if (c.questionId !== questionId) return undefined;
      const curBoard = readBoard(c.board);
      if (curBoard.length === 0) return undefined;
      return {
        ...c,
        board: curBoard.map((e) => buildBoardEntry(q, e.rank, rankPoints, counts)),
      };
    });
  }

  if (!alreadyScored) {
    return {
      ok: true,
      message: 'Counted "' + alias + '" as answer ' + answerRank + '. Points will be saved on the final reveal.',
      scoredTeams: 0,
    };
  }

  const written = await writeScores(db, eventId, q, scored, 'rescore', now);
  await saveResults(db, eventId, q, scored, now, subs, false);
  return {
    ok: true,
    message: 'Counted "' + alias + '" as answer ' + answerRank + '. Rescored ' + written + ' team(s).',
    scoredTeams: written,
  };
}

export { GRACE_MS, feudSubmissionPath, storedStatus };

// ---------------------------------------------------------------------------
// Practice question (T33) — uses the exact same step-by-step flow, without points.
// ---------------------------------------------------------------------------

/**
 * Start practice: starts the built-in practice question with the 5-second countdown.
 * Practice answers from an earlier round are cleared first.
 */
export async function startPractice(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const raw = await db.get<Record<string, unknown>>(feudGamePath(eventId));
  const state = normalizeGameState(raw as Partial<FeudGameState> | null);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: 'Finish the current question first.' };
  }
  // A practice question closed (Close game on /host) after answers started and before its reveal
  // still needs its reveal; starting practice again would erase the saved practice answers.
  if (
    isPractice(raw) &&
    state.status === 'closed' &&
    state.questionId !== null &&
    state.opensAt !== null &&
    readBoard(raw?.board).length < PRACTICE_FEUD_QUESTION.answers.length
  ) {
    return { ok: false, message: 'Reveal the practice answers first.' };
  }
  const returnId = isPractice(raw)
    ? typeof raw?.practiceReturnId === 'string'
      ? raw.practiceReturnId
      : null
    : state.questionId;
  await db.update(feudGamePath(eventId), {
    status: { ...COUNTDOWN_STATUS },
    questionId: PRACTICE_ID,
    ...CLEARED_PUBLIC,
    countdownEndsAt: now + COUNTDOWN_MS,
    opensAt: null,
    endsAt: null,
    lockedAt: null,
    stepChangedAt: now,
    practice: true,
    practiceRound: now,
    practiceReturnId: returnId,
    ...CLEARED_REVEAL,
  });
  // #150: clear after the new round id is saved, so an old answer that arrives in between is cleared too.
  await db.set(feudPracticeSubmissionsPath(eventId), null);
  return { ok: true, message: 'Practice starting: 5 second countdown. No points.' };
}

/** Values that put the game back on the first unplayed real question, closed. */
async function afterPracticeValues(
  db: Db,
  eventId: string,
): Promise<{ values: Record<string, unknown>; target: string | null }> {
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
      questionId: q ? q.id : null,
      ...CLEARED_PUBLIC,
      countdownEndsAt: null,
      opensAt: null,
      endsAt: null,
      lockedAt: null,
      practice: null,
      practiceReturnId: null,
      ...CLEARED_REVEAL,
    },
  };
}

/** End practice: back to the first unplayed real question (closed, press Start game). */
export async function endPractice(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedStep,
): Promise<ActionResult> {
  const state = await readState(db, eventId);
  const eff = effectivePhase(state, now);
  if (eff === 'countdown' || eff === 'shown' || eff === 'open' || eff === 'locked') {
    return { ok: false, message: 'Reveal the current question first.' };
  }
  if (!stepAllowed(state, now, expected)) return STALE_STEP;
  const { values } = await afterPracticeValues(db, eventId);
  let stale = false;
  const tx = await db.runTransaction<Record<string, unknown>>(feudGamePath(eventId), (current) => {
    stale = false;
    const c = (current ?? {}) as Record<string, unknown>;
    const s = normalizeGameState(c as Partial<FeudGameState>);
    const curEff = effectivePhase(s, now);
    if (curEff === 'countdown' || curEff === 'shown' || curEff === 'open' || curEff === 'locked') return undefined;
    if (!stepAllowed(s, now, expected)) {
      stale = true;
      return undefined;
    }
    return { ...c, ...values, stepChangedAt: now };
  });
  if (!tx.committed) return stale ? STALE_STEP : { ok: false, message: 'Reveal the current question first.' };
  return { ok: true, message: 'Practice finished. Press Start game when ready.' };
}
