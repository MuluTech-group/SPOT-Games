import { eventPath } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { computeTotals, rank } from '../../lib/domain/score';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { feudGamePath, playOrder, readStoredQuestions, type FeudContentQuestion } from './feudData';

export const DEFAULT_COMEBACK_COUNT = 3;

export interface ComebackSnapshot {
  active: boolean;
  teamIds: string[];
  belowPlace: number;
  doubledCount: number;
}

export function readComebackEnabled(settings: unknown): boolean {
  if (!settings || typeof settings !== 'object') return false;
  return (settings as { comebackQuestions?: unknown }).comebackQuestions === true;
}

export function readComebackCount(settings: unknown): number {
  if (!settings || typeof settings !== 'object') return DEFAULT_COMEBACK_COUNT;
  const n = (settings as { comebackCount?: unknown }).comebackCount;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : DEFAULT_COMEBACK_COUNT;
}

export function comebackPath(eventId: string, questionId: string): string {
  return feudGamePath(eventId) + '/comeback/' + questionId;
}

export function readComebackSnapshot(raw: unknown): ComebackSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const teamIds = Array.isArray(o.teamIds)
    ? o.teamIds.filter((id): id is string => typeof id === 'string')
    : o.teamIds && typeof o.teamIds === 'object'
      ? Object.values(o.teamIds as Record<string, unknown>).filter((id): id is string => typeof id === 'string')
      : [];
  return {
    active: o.active === true,
    teamIds,
    belowPlace: typeof o.belowPlace === 'number' ? o.belowPlace : 0,
    doubledCount: typeof o.doubledCount === 'number' ? o.doubledCount : teamIds.length,
  };
}

function hasQuestionScoreEntries(log: Record<string, ScoreEntry>, questionId: string): boolean {
  const prefix = 'feud-' + questionId + '-';
  return Object.keys(log).some((id) => id.startsWith(prefix));
}

/** Ready questions that have no Family Feud score yet, in play order. */
export function remainingReadyQuestions(
  questions: readonly FeudContentQuestion[],
  log: Record<string, ScoreEntry> | null | undefined,
): FeudContentQuestion[] {
  const entries = log ?? {};
  return playOrder(questions).filter((q) => !hasQuestionScoreEntries(entries, q.id));
}

export function isComebackQuestion(
  questionId: string,
  questions: readonly FeudContentQuestion[],
  log: Record<string, ScoreEntry> | null | undefined,
  count: number,
): boolean {
  const remaining = remainingReadyQuestions(questions, log);
  const last = remaining.slice(Math.max(0, remaining.length - count));
  return last.some((q) => q.id === questionId);
}

function teamsWithGuests(guests: Record<string, Guest> | null | undefined): Set<string> {
  const ids = new Set<string>();
  for (const guest of Object.values(guests ?? {})) {
    if (guest && typeof guest.teamId === 'string' && guest.teamId) ids.add(guest.teamId);
  }
  return ids;
}

/**
 * Bottom half by leaderboard rank. A team with guests gets double when its rank
 * is greater than half the number of teams that have guests.
 */
export function doubledTeamIds(
  teams: Record<string, Team> | null | undefined,
  guests: Record<string, Guest> | null | undefined,
  scoreLog: Record<string, ScoreEntry> | null | undefined,
): { teamIds: string[]; belowPlace: number; guestTeamCount: number } {
  const withGuests = teamsWithGuests(guests);
  const guestTeamCount = withGuests.size;
  const belowPlace = Math.floor(guestTeamCount / 2);
  const totals = computeTotals(scoreLog ?? {});
  const list = Object.entries(teams ?? {})
    .filter(([, team]) => Boolean(team))
    .map(([id, team]) => ({ teamId: id, name: team.name ?? id, total: totals[id] ?? 0, teamNumber: team.teamNumber, createdAt: team.createdAt }));
  const ranked = rank(list);
  const teamIds = ranked
    .filter((row) => withGuests.has(row.teamId) && row.rank > guestTeamCount / 2)
    .map((row) => row.teamId);
  return { teamIds, belowPlace, guestTeamCount };
}

export async function buildComebackSnapshot(
  db: Db,
  eventId: string,
  questionId: string,
): Promise<ComebackSnapshot> {
  const [settings, content, log, teams, guests] = await Promise.all([
    db.get<Record<string, unknown>>(eventPath('settings', eventId)),
    db.get<unknown>(eventPath('content/feud', eventId)),
    db.get<Record<string, ScoreEntry>>(eventPath('scoreLog', eventId)),
    db.get<Record<string, Team>>(eventPath('teams', eventId)),
    db.get<Record<string, Guest>>(eventPath('guests', eventId)),
  ]);
  if (!readComebackEnabled(settings)) {
    return { active: false, teamIds: [], belowPlace: 0, doubledCount: 0 };
  }
  const questions = readStoredQuestions(content);
  const count = readComebackCount(settings);
  if (!isComebackQuestion(questionId, questions, log, count)) {
    return { active: false, teamIds: [], belowPlace: 0, doubledCount: 0 };
  }
  const doubled = doubledTeamIds(teams, guests, log);
  return {
    active: true,
    teamIds: doubled.teamIds,
    belowPlace: doubled.belowPlace,
    doubledCount: doubled.teamIds.length,
  };
}

export async function readStoredComeback(
  db: Db,
  eventId: string,
  questionId: string,
): Promise<ComebackSnapshot | null> {
  return readComebackSnapshot(await db.get<unknown>(comebackPath(eventId, questionId)));
}

/** Larger of the question multiplier and 2, never both. */
export function comebackFactor(multiplier: number, doubled: boolean): number {
  const base = multiplier > 0 ? multiplier : 1;
  return doubled ? Math.max(base, 2) : base;
}

export function hostComebackMessage(snapshot: ComebackSnapshot): string {
  const n = snapshot.doubledCount;
  return 'Comeback question: ' + n + (n === 1 ? ' team gets' : ' teams get') + ' double points';
}

export function screenComebackMessage(snapshot: ComebackSnapshot, hidden: boolean): string {
  if (hidden) return 'Comeback question: double points for some teams';
  return 'Comeback question: double points for teams below ' + snapshot.belowPlace + ordinal(snapshot.belowPlace) + ' place';
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (n % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}
