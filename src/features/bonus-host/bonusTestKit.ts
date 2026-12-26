import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { defaultSettings } from '../../lib/domain/seed';
import type { ScoreEntry } from '../../lib/domain/types';
import { bonusContentPath, type BonusQuestion } from './bonusData';

/** Made-up data for the tests of the bonus round. */

/** The right answer of question n is A, B, C, D, A, ... */
export const fakeBonusQuestions = (count = 20): BonusQuestion[] =>
  Array.from({ length: count }, (_, i) => ({
    id: 'fake-' + (i + 1),
    question: 'Made-up question ' + (i + 1) + '?',
    choices: { A: 'Pick A' + (i + 1), B: 'Pick B' + (i + 1), C: 'Pick C' + (i + 1), D: 'Pick D' + (i + 1) },
    answer: (['A', 'B', 'C', 'D'] as const)[i % 4],
    ready: true,
  }));

const COLORS = ['red', 'yellow', 'blue', 'black', 'green', 'white'];
const NAMES = ['Red', 'Yellow', 'Blue', 'Black', 'Green', 'White'];

/** Teams team-1, team-2, ... with these totals. Family Feud is over unless `feudEnded` is false. */
export async function seedTie(db: Db, eventId: string, totals: readonly number[], feudEnded = true): Promise<string[]> {
  const ids = totals.map((_, i) => 'team-' + (i + 1));
  await db.set(eventPath('settings', eventId), defaultSettings());
  await db.set(
    eventPath('teams', eventId),
    Object.fromEntries(
      ids.map((id, i) => [
        id,
        { name: NAMES[i % 6] + '-' + (i + 1), color: COLORS[i % 6], code: 'FAKE' + i, teamNumber: i + 1, createdAt: 1000 + i, leaderGuestId: 'guest-' + (i + 1) },
      ]),
    ),
  );
  await db.set(
    eventPath('guests', eventId),
    Object.fromEntries(ids.map((id, i) => ['guest-' + (i + 1), { fullName: 'Test Leader ' + (i + 1), teamId: id, isLeader: true }])),
  );
  await db.set(eventPath('scoreLog', eventId), Object.fromEntries(totals.map((points, i) => ['s' + (i + 1), entry(ids[i], points)])));
  await db.set(bonusContentPath(eventId), fakeBonusQuestions());
  if (feudEnded) await db.set(eventPath('games/family-feud', eventId), { status: 'closed', endedAt: 1 });
  return ids;
}

export const entry = (teamId: string, points: number): ScoreEntry => ({
  teamId,
  points,
  categoryId: 'games',
  activityId: 'manual',
  reason: 'Test',
  byRole: 'host',
  at: 1,
  undone: false,
  undoOf: null,
});
