import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { readTieOrder } from '../../lib/domain/bonusRound';
import { bonusOrderPath } from '../bonus-host/bonusData';
import type { Guest, ScoreEntry, Settings, Team } from '../../lib/domain/types';
import {
  buildResults,
  displayPath,
  nextStep,
  normalizeFrozen,
  normalizePublic,
  previousStep,
  publicStateFor,
  winnersFrozenPath,
  winnersPublicPath,
  type FrozenResults,
  type WinnersStep,
} from './winnersData';

export interface ActionResult {
  ok: boolean;
  message: string;
}

export async function readLiveResults(db: Db, eventId: string) {
  const [teams, guests, log, settings, order] = await Promise.all([
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<Record<string, Guest>>(eventPath('guests', eventId)),
    db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', eventId)),
    db.get<Settings>(eventPath('settings', eventId)),
    db.get<unknown>(bonusOrderPath(eventId)),
  ]);
  return buildResults(teams, guests, log, settings?.teamColors, readTieOrder(order));
}

async function readFrozen(db: Db, eventId: string): Promise<FrozenResults | null> {
  return normalizeFrozen(await db.get<Partial<FrozenResults>>(winnersFrozenPath(eventId)));
}

async function readStep(db: Db, eventId: string): Promise<WinnersStep> {
  return normalizePublic(await db.get(winnersPublicPath(eventId))).step;
}

async function boardHidden(db: Db, eventId: string): Promise<boolean> {
  const d = await db.get<{ boardHidden?: unknown }>(displayPath(eventId));
  return d?.boardHidden === true || d?.boardHidden === 'true';
}

/** Prepare: freezes the results and hides the board scores. Prepare again re-freezes. */
export async function prepare(db: Db, eventId: string, now: number = db.now()): Promise<ActionResult> {
  const existing = await readFrozen(db, eventId);
  const step = await readStep(db, eventId);
  const teamCount = Object.keys((await db.get<Record<string, Team>>(eventPath('teams', eventId))) ?? {}).length;
  if (teamCount === 0) return { ok: false, message: 'There are no teams yet.' };
  // Teams with 0 points are left out of the results; with no scores at all the screen shows "No scores yet".
  const teams = await readLiveResults(db, eventId);
  const previous = existing && step !== 'idle' ? existing.previousBoardHidden : await boardHidden(db, eventId);
  const frozen: FrozenResults = { preparedAt: now, teams, previousBoardHidden: previous };
  await db.set(winnersFrozenPath(eventId), frozen);
  await db.set(winnersPublicPath(eventId), publicStateFor('prepared', frozen));
  await db.update(displayPath(eventId), { boardHidden: true });
  return { ok: true, message: existing && step !== 'idle' ? 'Prepared again with the latest scores.' : 'Prepared. Board scores are hidden.' };
}

async function moveTo(db: Db, eventId: string, step: WinnersStep): Promise<void> {
  const frozen = await readFrozen(db, eventId);
  await db.set(winnersPublicPath(eventId), publicStateFor(step, frozen));
}

/** Main button: 3rd, 2nd, 1st, then full top 10. */
export async function showNext(db: Db, eventId: string): Promise<ActionResult> {
  const frozen = await readFrozen(db, eventId);
  const step = await readStep(db, eventId);
  if (!frozen || step === 'idle') return { ok: false, message: 'Press Prepare first.' };
  const next = nextStep(step, frozen.teams);
  if (next === step) return { ok: false, message: 'The top 10 is already shown.' };
  await moveTo(db, eventId, next);
  return { ok: true, message: 'Showing ' + next + '.' };
}

/** Back: undoes the last step. */
export async function goBack(db: Db, eventId: string): Promise<ActionResult> {
  const frozen = await readFrozen(db, eventId);
  const step = await readStep(db, eventId);
  if (!frozen || step === 'idle' || step === 'prepared') return { ok: false, message: 'Nothing to go back to.' };
  await moveTo(db, eventId, previousStep(step, frozen.teams));
  return { ok: true, message: 'Went back one step.' };
}

/** End: returns to normal and shows the board scores again (unless they were hidden before Prepare). */
export async function endCeremony(db: Db, eventId: string): Promise<ActionResult> {
  const frozen = await readFrozen(db, eventId);
  await db.set(winnersPublicPath(eventId), { step: 'idle', places: [], top10: null });
  await db.update(displayPath(eventId), { boardHidden: frozen?.previousBoardHidden ?? false });
  return { ok: true, message: 'Ceremony ended.' };
}
