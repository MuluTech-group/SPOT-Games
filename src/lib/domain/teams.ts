import type { Db } from '../db/types';
import type { Guest, Team, TeamColor } from './types';

/** A team record together with its id (the key under /events/{eventId}/teams). */
export interface TeamWithId extends Team {
  id: string;
}

/** A guest record together with its id (the key under /events/{eventId}/guests). */
export interface GuestWithId extends Guest {
  id: string;
}

/** An open (not full) team with its current member count, input to {@link placeGuests}. */
export interface OpenTeam {
  teamId: string;
  memberCount: number;
}

/** Result of {@link placeGuests}: the team to put the group on, or that a new team is needed. */
export type Placement = { teamId: string } | { needsNewTeam: true };

/** Result of {@link createTeam}. */
export interface CreatedTeam {
  teamId: string;
  team: Team;
}

/** Result of {@link addGuest}. */
export interface AddedGuest {
  guestId: string;
  /** True when another guest with the same full name already exists. */
  possibleDuplicate: boolean;
}

/**
 * Returns the next team name for a color: the first team of a color is the
 * color name ("Blue"), the next is "Blue-2", then "Blue-3". Numbers never
 * repeat, even if a team is later emptied.
 * @param color the color name, e.g. "Blue"
 * @param existingTeams all existing teams of the event
 */
export function nextTeamName(color: string, existingTeams: readonly Team[]): string {
  void color;
  void existingTeams;
  throw new Error('not implemented');
}

/**
 * Creates a new team of the given color through a transaction so two check-in
 * devices creating the same color at the same moment get distinct numbers and
 * names. Generates a unique 6-character `code` from
 * ABCDEFGHJKLMNPQRSTUVWXYZ23456789.
 * @param db the database
 * @param color the team color
 * @param eventId the active event id
 */
export function createTeam(db: Db, color: TeamColor, eventId: string): Promise<CreatedTeam> {
  void db;
  void color;
  void eventId;
  throw new Error('not implemented');
}

/**
 * Decides where an arriving group goes. Guests fill teams in arrival order up
 * to `teamSize` (soft cap). A group that arrived together stays on ONE team:
 * if no open team can hold the whole group without going over `teamSize`,
 * returns `{ needsNewTeam: true }`.
 * @param openTeams teams that are still open, with their member counts
 * @param groupSize number of guests arriving together
 * @param teamSize the configured soft cap
 */
export function placeGuests(openTeams: readonly OpenTeam[], groupSize: number, teamSize: number): Placement {
  void openTeams;
  void groupSize;
  void teamSize;
  throw new Error('not implemented');
}

/**
 * Adds a checked-in guest to a team. Duplicate full names are allowed; the
 * result flags `possibleDuplicate` when the same full name already exists.
 */
export function addGuest(db: Db, fullName: string, teamId: string): Promise<AddedGuest> {
  void db;
  void fullName;
  void teamId;
  throw new Error('not implemented');
}

/** Moves a guest to another team (and clears their leader flag if they led the old team). */
export function moveGuest(db: Db, guestId: string, toTeamId: string): Promise<void> {
  void db;
  void guestId;
  void toTeamId;
  throw new Error('not implemented');
}

/** Makes a guest the leader of a team that has no leader yet. */
export function setLeader(db: Db, teamId: string, guestId: string): Promise<void> {
  void db;
  void teamId;
  void guestId;
  throw new Error('not implemented');
}

/**
 * Swaps the leader of a team to another member. Only one leader per team:
 * `leaderGuestId` and the guests' `isLeader` flags change together.
 */
export function swapLeader(db: Db, teamId: string, newGuestId: string): Promise<void> {
  void db;
  void teamId;
  void newGuestId;
  throw new Error('not implemented');
}
