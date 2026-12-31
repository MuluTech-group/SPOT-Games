import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { computeTotals, type TeamTotal } from '../../lib/domain/score';
import {
  openTies,
  readBonusPlaces,
  scoreBonus,
  tieOrder,
  type BonusAnswer,
  type BonusScore,
  type TeamBonusAnswers,
  type TieGroup,
  type TieOrder,
} from '../../lib/domain/bonusRound';
import type { ScoreEntry, Team, TimerSettings } from '../../lib/domain/types';
import { feudGamePath } from '../family-feud-host/feudData';
import { normalizePublic, winnersAnnounced, winnersPublicPath, type WinnersPublicState } from '../winners/winnersData';
import {
  BONUS_COUNTDOWN_MS,
  BONUS_GRACE_MS,
  PRACTICE_BONUS_QUESTIONS,
  bonusAnswersPath,
  bonusContentPath,
  bonusGamePath,
  bonusOrderPath,
  bonusPhase,
  bonusPlacesPath,
  bonusPointsPath,
  bonusReadyPath,
  bonusRoundPath,
  bonusScoresPath,
  bonusTeamAnswersPath,
  bonusTimerSeconds,
  inBonusCooldown,
  readBonusPoints,
  readBonusQuestions,
  readBonusRound,
  readBonusState,
  readyBonusQuestions,
  type BonusPhase,
  type BonusQuestion,
  type BonusRound,
  type BonusState,
} from './bonusData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** The step the host button was showing when tapped, so double taps and two host devices cannot skip a step. */
export interface ExpectedBonusStep {
  phase: BonusPhase;
  roundId: string | null;
}

const STALE_STEP: ActionResult = { ok: false, message: 'The round already moved on. Check the status and tap again.' };

let counter = 0;
function newRoundId(now: number): string {
  counter = (counter + 1) % 1296;
  return 'r' + now.toString(36) + counter.toString(36) + Math.floor(Math.random() * 46656).toString(36);
}

type RawGame = Record<string, unknown>;

/**
 * Changes games/bonus in one transaction. `change` returns the new value, or null when the round
 * is not on the step it expects.
 */
async function changeGame(
  db: Db,
  eventId: string,
  now: number,
  expected: ExpectedBonusStep | undefined,
  change: (state: BonusState, raw: RawGame) => RawGame | null,
): Promise<boolean> {
  let changed = false;
  await db.runTransaction<RawGame>(bonusGamePath(eventId), (current) => {
    const state = readBonusState(current);
    const onStep =
      !expected ||
      (bonusPhase(state, now) === expected.phase && state.roundId === expected.roundId && !inBonusCooldown(state, now));
    const next = onStep ? change(state, current ?? {}) : null;
    changed = next !== null;
    if (next !== null) return next;
    // The first pass can see null while the device has not loaded the value yet. Writing null then
    // makes the database run it again with the real value.
    return current === null ? (null as unknown as RawGame) : undefined;
  });
  return changed;
}

const teamMap = (teamIds: readonly string[]) => Object.fromEntries(teamIds.map((id) => [id, true]));

/** Every team with its total. */
export function teamTotals(
  teams: Record<string, Team> | null | undefined,
  log: Record<string, ScoreEntry> | null | undefined,
): TeamTotal[] {
  const totals = computeTotals(log ?? {});
  return Object.entries(teams ?? {})
    .filter(([, t]) => Boolean(t))
    .map(([teamId, t]) => ({
      teamId,
      name: t.name ?? teamId,
      total: totals[teamId] ?? 0,
      teamNumber: t.teamNumber,
      createdAt: t.createdAt,
    }));
}

async function readTotals(db: Db, eventId: string): Promise<TeamTotal[]> {
  const [teams, log] = await Promise.all([
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', eventId)),
  ]);
  return teamTotals(teams, log);
}

/** The ties the bonus round decides, by the live scores and the "Bonus round places" setting. */
async function readOpenTies(db: Db, eventId: string, order: TieOrder | null): Promise<TieGroup[]> {
  const [totals, places] = await Promise.all([readTotals(db, eventId), db.get<unknown>(bonusPlacesPath(eventId))]);
  return openTies(totals, order, readBonusPlaces(places));
}

const idsOf = (groups: readonly TieGroup[]) => groups.flatMap((g) => g.teamIds).sort();

/** True when Family Feud was played to its end. */
async function feudEnded(db: Db, eventId: string): Promise<boolean> {
  return typeof (await db.get<unknown>(feudGamePath(eventId) + '/endedAt')) === 'number';
}

async function winnersStarted(db: Db, eventId: string): Promise<boolean> {
  return normalizePublic(await db.get(winnersPublicPath(eventId))).step !== 'idle';
}

/** True while the winners are prepared or shown, and after End when 1st place was revealed. */
async function winnersStartedOrKnown(db: Db, eventId: string): Promise<boolean> {
  const raw = await db.get<Partial<WinnersPublicState>>(winnersPublicPath(eventId));
  return normalizePublic(raw).step !== 'idle' || winnersAnnounced(raw);
}

/** The host calls teams again after the ceremony ended, so the places are secret again. */
async function forgetAnnouncement(db: Db, eventId: string): Promise<void> {
  await db.set<null>(winnersPublicPath(eventId) + '/announced', null);
}

/** An offer: the tied teams are called on their phones. */
function offer(raw: RawGame, teamIds: string[], now: number, order: TieOrder): RawGame {
  return {
    status: 'offered',
    roundId: newRoundId(now),
    teamIds: teamMap(teamIds),
    onScreen: raw.onScreen === true,
    order,
    stepChangedAt: raw.stepChangedAt ?? null,
  };
}

/**
 * Keeps the offer in step with the scores: calls the tied teams when Family Feud ends, changes
 * them when a score is corrected, and takes the offer away when the tie is gone. It never touches
 * a round that runs, was played or was skipped.
 */
export async function syncBonusOffer(db: Db, eventId: string, now: number = db.now()): Promise<void> {
  const state = readBonusState(await db.get(bonusGamePath(eventId)));
  if (state.practice || (state.status !== 'closed' && state.status !== 'offered')) return;
  const possible = (await feudEnded(db, eventId)) && !(await winnersStartedOrKnown(db, eventId));
  const ids = possible ? idsOf(await readOpenTies(db, eventId, state.order)) : [];
  const same = (s: BonusState) => [...s.teamIds].sort().join() === ids.join();
  if (state.status === 'closed' ? ids.length === 0 : same(state)) return;
  await changeGame(db, eventId, now, undefined, (s, raw) => {
    if (s.practice || (s.status !== 'closed' && s.status !== 'offered') || same(s)) return null;
    if (ids.length === 0) return { status: 'closed', order: s.order };
    if (s.status === 'offered') return { ...raw, teamIds: teamMap(ids) };
    return offer(raw, ids, now, s.order);
  });
}

/** Open bonus round: the big screen shows the teams. */
export async function openBonusRound(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedBonusStep,
): Promise<ActionResult> {
  const ok = await changeGame(db, eventId, now, expected, (s, raw) =>
    s.status === 'offered' ? { ...raw, onScreen: true, stepChangedAt: now } : null,
  );
  return ok ? { ok, message: 'The big screen shows the teams. Press Start when they are ready.' } : STALE_STEP;
}

export async function skipBonusRound(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedBonusStep,
): Promise<ActionResult> {
  const ok = await changeGame(db, eventId, now, expected, (s, raw) =>
    s.status === 'offered' && !s.practice ? { ...raw, status: 'skipped', onScreen: false, stepChangedAt: now } : null,
  );
  return ok ? { ok, message: 'Skipped. The tied teams share the place.' } : STALE_STEP;
}

export async function undoSkip(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  if (await winnersStarted(db, eventId)) {
    return { ok: false, message: 'The winners are already prepared, so the skip stays.' };
  }
  await forgetAnnouncement(db, eventId);
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) =>
    s.status === 'skipped' ? { ...raw, status: 'offered', stepChangedAt: now } : null,
  );
  if (!ok) return STALE_STEP;
  await syncBonusOffer(db, eventId, now);
  return { ok, message: 'The tied teams are called again.' };
}

/** What a round needs: the questions phones see, and the part only staff can read. */
function startValues(
  raw: RawGame,
  roundId: string,
  teamIds: readonly string[],
  questions: readonly BonusQuestion[],
  seconds: number,
  now: number,
): RawGame {
  const opensAt = now + BONUS_COUNTDOWN_MS;
  return {
    ...raw,
    status: 'running',
    roundId,
    teamIds: teamMap(teamIds),
    onScreen: true,
    opensAt,
    endsAt: opensAt + seconds * 1000,
    questions: questions.map((q) => ({ question: q.question, choices: q.choices })),
    scores: null,
    stepChangedAt: now,
  };
}

async function readRoundSettings(db: Db, eventId: string) {
  const [timers, points] = await Promise.all([
    db.get<Partial<TimerSettings>>(eventPath('settings/timers', eventId)),
    db.get<unknown>(bonusPointsPath(eventId)),
  ]);
  return { seconds: bonusTimerSeconds(timers), points: readBonusPoints(points) };
}

/** Start: a 5 second countdown, then the round runs by itself. The ties are looked up again first. */
export async function startBonusRound(
  db: Db,
  eventId: string,
  now: number = db.now(),
  expected?: ExpectedBonusStep,
): Promise<ActionResult> {
  const before = readBonusState(await db.get(bonusGamePath(eventId)));
  if (before.status !== 'offered' || before.practice) return STALE_STEP;
  const questions = readyBonusQuestions(readBonusQuestions(await db.get(bonusContentPath(eventId))));
  if (questions.length === 0) return { ok: false, message: 'No bonus questions are ready. Import them on the question board.' };
  const groups = await readOpenTies(db, eventId, before.order);
  if (groups.length === 0) {
    await syncBonusOffer(db, eventId, now);
    return { ok: false, message: 'The scores changed and no team is tied any more.' };
  }
  const { seconds, points } = await readRoundSettings(db, eventId);
  const roundId = newRoundId(now);
  // Written first, under its own id, so a round never runs without its answers.
  await db.set<BonusRound>(bonusRoundPath(eventId, roundId), { groups, key: questions.map((q) => q.answer), points });
  const ok = await changeGame(db, eventId, now, expected, (s, raw) =>
    s.status === 'offered' && !s.practice ? startValues(raw, roundId, idsOf(groups), questions, seconds, now) : null,
  );
  return ok ? { ok, message: 'Starting: 5 second countdown, then ' + seconds + ' seconds.' } : STALE_STEP;
}

/** Stops a round that is running and calls the teams again. Nothing is saved. */
export async function stopBonusRound(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) => {
    if (s.status !== 'running') return null;
    if (s.practice) return afterPractice(raw, now);
    return { ...offer({ ...raw, stepChangedAt: now }, s.teamIds, now, s.order), onScreen: true };
  });
  return ok ? { ok, message: 'Round stopped. No result was saved.' } : STALE_STEP;
}

/** Run again: the old result goes away, and every team tied now is called. */
export async function runBonusAgain(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  if (await winnersStarted(db, eventId)) return { ok: false, message: 'End the winners first.' };
  const ids = idsOf(await readOpenTies(db, eventId, null));
  if (ids.length === 0) return { ok: false, message: 'No teams are tied for a top place.' };
  await forgetAnnouncement(db, eventId);
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) =>
    s.status === 'done' && !s.practice ? { ...offer({ ...raw, stepChangedAt: now }, ids, now, {}), onScreen: true } : null,
  );
  return ok ? { ok, message: 'The tied teams are called again.' } : STALE_STEP;
}

/** Calls teams that became tied after the round was played. The first result stays for the others. */
export async function callNewTie(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const state = readBonusState(await db.get(bonusGamePath(eventId)));
  const ids = idsOf(await readOpenTies(db, eventId, state.order));
  if (ids.length === 0) return { ok: false, message: 'No new tie.' };
  await forgetAnnouncement(db, eventId);
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) =>
    s.status === 'done' && !s.practice ? offer({ ...raw, stepChangedAt: now }, ids, now, s.order) : null,
  );
  return ok ? { ok, message: 'The tied teams are called.' } : STALE_STEP;
}

/** Shows or leaves the result on the big screen. */
export async function setBonusOnScreen(db: Db, eventId: string, onScreen: boolean): Promise<ActionResult> {
  const ok = await changeGame(db, eventId, db.now(), undefined, (s, raw) =>
    s.status === 'done' || s.status === 'offered' ? { ...raw, onScreen } : null,
  );
  return ok ? { ok, message: onScreen ? 'The big screen shows the bonus round.' : 'The big screen is back to the leaderboard.' } : STALE_STEP;
}

// ---------------------------------------------------------------------------
// Practice
// ---------------------------------------------------------------------------

function afterPractice(raw: RawGame, now: number): RawGame {
  const before = (raw.beforePractice ?? { status: 'closed' }) as RawGame;
  return { ...before, stepChangedAt: now };
}

/** Practice with built-in questions and any teams. The state before it is kept and comes back after it. */
export async function startBonusPractice(
  db: Db,
  eventId: string,
  teamIds: readonly string[],
  now: number = db.now(),
): Promise<ActionResult> {
  if (teamIds.length < 2) return { ok: false, message: 'Pick at least 2 teams.' };
  const { seconds, points } = await readRoundSettings(db, eventId);
  const roundId = newRoundId(now);
  await db.set<BonusRound>(bonusRoundPath(eventId, roundId), {
    groups: [],
    key: PRACTICE_BONUS_QUESTIONS.map((q) => q.answer),
    points,
  });
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) => {
    if (s.status === 'running') return null;
    const beforePractice = s.practice ? (raw.beforePractice ?? null) : { status: 'closed', ...raw };
    return {
      ...startValues({ order: raw.order ?? null, beforePractice }, roundId, teamIds, PRACTICE_BONUS_QUESTIONS, seconds, now),
      practice: true,
    };
  });
  return ok ? { ok, message: 'Practice starting: 5 second countdown. It changes nothing.' } : { ok, message: 'A round is running.' };
}

export async function endBonusPractice(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) =>
    s.practice && s.status !== 'running' ? afterPractice(raw, now) : null,
  );
  if (!ok) return STALE_STEP;
  await syncBonusOffer(db, eventId, now);
  return { ok, message: 'Practice finished.' };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export type RoundAnswers = Record<string, TeamBonusAnswers> | null;

const answered = (s: BonusScore | undefined) => (s ? s.right + s.wrong : 0);

/** Writes the live scores of a running round. Answers never go away, so a team's count never goes down. */
export async function writeLiveScores(
  db: Db,
  eventId: string,
  roundId: string,
  scores: Record<string, BonusScore>,
): Promise<void> {
  await db.runTransaction<{ roundId?: string; teams?: Record<string, BonusScore> }>(bonusScoresPath(eventId), (current) => {
    const old = current?.roundId === roundId ? (current.teams ?? {}) : {};
    // Another device may know more answers than this one.
    if (Object.keys(scores).every((id) => answered(scores[id]) <= answered(old[id]))) {
      return Object.keys(old).length > 0 ? undefined : { roundId, teams: scores };
    }
    const teams = { ...old };
    for (const [id, s] of Object.entries(scores)) if (answered(s) >= answered(old[id])) teams[id] = s;
    return { roundId, teams };
  });
}

export function scoreRound(state: BonusState, round: BonusRound, answers: RoundAnswers): Record<string, BonusScore> {
  if (state.opensAt === null || state.endsAt === null) return {};
  return scoreBonus(round.key, answers, state.teamIds, { opensAt: state.opensAt, endsAt: state.endsAt }, round.points);
}

/**
 * After the last late answers: counts every saved answer once more and saves the final order. Any
 * staff device can do it, and doing it twice gives the same result.
 */
export async function finishBonusRound(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const state = readBonusState(await db.get(bonusGamePath(eventId)));
  const { roundId, endsAt } = state;
  if (state.status !== 'running' || !roundId || endsAt === null) return STALE_STEP;
  if (now < endsAt + BONUS_GRACE_MS) return { ok: false, message: 'Late answers are still coming in.' };
  const [rawRound, answers] = await Promise.all([
    db.get<unknown>(bonusRoundPath(eventId, roundId)),
    db.get<RoundAnswers>(bonusAnswersPath(eventId, roundId)),
  ]);
  const round = readBonusRound(rawRound);
  if (!round) return { ok: false, message: 'The answers of this round were not found.' };
  const teams = scoreRound(state, round, answers as RoundAnswers);
  const ok = await changeGame(db, eventId, now, undefined, (s, raw) =>
    s.status === 'running' && s.roundId === roundId
      ? {
          ...raw,
          status: 'done',
          scores: { roundId, teams },
          order: s.practice ? (raw.order ?? null) : { ...s.order, ...tieOrder(round.groups, teams) },
          stepChangedAt: now,
        }
      : null,
  );
  return ok ? { ok, message: 'The result is in.' } : STALE_STEP;
}

/** The saved order, for the pages that rank teams. */
export const readBonusOrder = (db: Db, eventId: string) => db.get<TieOrder>(bonusOrderPath(eventId));

// ---------------------------------------------------------------------------
// Phones
// ---------------------------------------------------------------------------

export type SendResult = 'saved' | 'exists' | 'late';

/** Saves one answer. The first answer to a question stays, also when two phones send one. */
export async function sendBonusAnswer(
  db: Db,
  eventId: string,
  round: { roundId: string; endsAt: number },
  teamId: string,
  question: number,
  answer: BonusAnswer,
): Promise<SendResult> {
  if (answer.at > round.endsAt || db.now() > round.endsAt + BONUS_GRACE_MS) return 'late';
  const path = bonusTeamAnswersPath(eventId, round.roundId, teamId) + '/' + question;
  try {
    const tx = await db.runTransaction<BonusAnswer>(path, (current) => (current ? undefined : { choice: answer.choice, at: answer.at }));
    return tx.committed ? 'saved' : 'exists';
  } catch (e) {
    // The rules refuse a second answer. Then the first one is saved, so there is nothing to send again.
    if (await db.get<unknown>(path)) return 'exists';
    throw e;
  }
}

export async function sendBonusReady(db: Db, eventId: string, roundId: string, teamId: string): Promise<void> {
  await db.set(bonusReadyPath(eventId, roundId) + '/' + teamId, db.now());
}
