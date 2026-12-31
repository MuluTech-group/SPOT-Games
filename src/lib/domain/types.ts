import type { EarlyArrivalPoints } from './bonusPoints';

/**
 * Shared data model for SPOT Games. See docs/ARCHITECTURE.md.
 * Stored under /events/{eventId}/ in Firebase Realtime Database.
 * Records are stored in maps keyed by id; the id is the key, not a field.
 */

/** A team color staff can assign at check-in. */
export interface TeamColor {
  id: string;
  name: string;
  hex: string;
}

/** A scoring activity inside a category, with its default point value. */
export interface ScoringActivity {
  id: string;
  name: string;
  points: number;
}

/** A scoring category (e.g. Gathering, Games, Bonus) with its activities. */
export interface ScoringCategory {
  id: string;
  name: string;
  activities: ScoringActivity[];
}

/** settings.scoring: the editable list of categories and activities. */
export interface ScoringSettings {
  categories: ScoringCategory[];
}

/** A named countdown timer, in seconds. */
export interface TimerSetting {
  id: string;
  name: string;
  seconds: number;
}

/** settings.timers: the editable list of named timers. */
export interface TimerSettings {
  timers: TimerSetting[];
}

/** /events/{eventId}/settings */
export interface Settings {
  name: string;
  /** SHA-256 hash of the staff PIN. Empty string until a PIN is set. */
  staffPinHash: string;
  teamColors: TeamColor[];
  /** Soft cap for team size. */
  teamSize: number;
  /** How many sealed verse packets there are. Default 30. */
  packetCount?: number;
  scoring: ScoringSettings;
  timers: TimerSettings;
  /** Family Feud points by rank (index 0 is rank 1). Default 20, 16, ... 1. */
  feudRankPoints?: number[];
  /** Extra points for the first, second and third correct team. Default 3, 2, 1. */
  speedBonus?: number[];
  /** Points by the place in which a team got its first member. */
  earlyArrival?: EarlyArrivalPoints;
  /** Bonus round: points for a right answer, and points taken off for a wrong one. Default 3 and 1. */
  bonusPoints?: { right: number; wrong: number };
  /** Bonus round: ties for the top 3 or the top 5 places are called. Default 5. */
  bonusPlaces?: 3 | 5;
}

/** /events/{eventId}/teams/{teamId} */
export interface Team {
  /** Team color id (TeamColor.id). */
  color: string;
  /** 1 for the first team of a color, 2 for the next, and so on. */
  number: number;
  /**
   * The team's permanent number across all colors, in creation order: 1, 2, 3 ...
   * Missing on teams created before Dec 25, 2026.
   */
  teamNumber?: number;
  /** Number on the sealed verse packet the leader drew. Missing or null: no packet yet. */
  packetNumber?: number | null;
  /** Display name: "Blue-7". Older teams may be saved as "Team" + number + color. Teams without a teamNumber keep "Blue", "Blue-2", ... */
  name: string;
  /** Short unique code used in the leader link /t/{code}. */
  code: string;
  leaderGuestId: string | null;
  /** Milliseconds since epoch. */
  createdAt: number;
}

/** /events/{eventId}/guests/{guestId} */
export interface Guest {
  fullName: string;
  teamId: string;
  isLeader: boolean;
  /** Milliseconds since epoch. */
  checkedInAt: number;
}

/** Role that wrote a score entry. */
export type ScoreRole = 'staff' | 'host' | 'system';

/** /events/{eventId}/scoreLog/{id} */
export interface ScoreEntry {
  teamId: string;
  /** May be negative (e.g. wrong order penalty or manual adjustment). */
  points: number;
  categoryId: string;
  activityId: string;
  reason: string;
  /** Milliseconds since epoch. */
  at: number;
  byRole: ScoreRole;
  /** True once this entry has been undone. Undone entries never count. */
  undone: boolean;
  /** Id of the entry this entry undoes, or null for a normal entry. */
  undoOf: string | null;
  /** Unscramble the verse only: the right reference, for the team's phone. */
  reference?: string;
}

/** /events/{eventId}/leadership/{teamId}/transfer */
export interface LeadershipTransfer {
  toGuestId: string;
  /** Milliseconds since epoch (shared clock). */
  at: number;
}

/** /events/{eventId}/leadership/{teamId}/current */
export interface LeadershipCurrent {
  guestId: string;
  /** Milliseconds since epoch (matches the accepted transfer's at). */
  at: number;
}

/** /events/{eventId}/leadership/{teamId} */
export interface TeamLeadership {
  transfer?: LeadershipTransfer | null;
  current?: LeadershipCurrent | null;
}
