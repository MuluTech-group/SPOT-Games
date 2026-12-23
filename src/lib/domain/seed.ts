import type { Db } from '../db/types';
import { EVENT_ID } from '../db/event';
import type { Guest, ScoreEntry, Settings, Team, TeamColor } from './types';

/** Options for {@link seedDemoEvent}. */
export interface SeedOptions {
  /** Number of teams to create (default 30). */
  teams?: number;
  /** Event id to seed (default: the configured event id, VITE_EVENT_ID or nye-2026). */
  eventId?: string;
}

/** Summary of what was written. */
export interface SeedResult {
  eventId: string;
  teamIds: string[];
  guestCount: number;
  scoreEntryCount: number;
}

/** Default team colors (same defaults as the settings ticket). */
export const DEFAULT_TEAM_COLORS: TeamColor[] = [
  { id: 'red', name: 'Red', hex: '#b91c1c' },
  { id: 'yellow', name: 'Yellow', hex: '#eab308' },
  { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
  { id: 'black', name: 'Black', hex: '#111111' },
  { id: 'green', name: 'Green', hex: '#15803d' },
  { id: 'white', name: 'White', hex: '#f8fafc' },
];

/** Default event settings for the demo event. */
export function defaultSettings(): Settings {
  return {
    name: 'SPOT Games Demo',
    staffPinHash: '',
    teamColors: DEFAULT_TEAM_COLORS.map((c) => ({ ...c })),
    teamSize: 10,
    scoring: {
      categories: [
        {
          id: 'gathering',
          name: 'Gathering',
          activities: [
            { id: 'early-arrival', name: 'Early arrival', points: 1 },
            { id: 'gratitude-wall', name: 'Gratitude wall', points: 2 },
            { id: 'letter-to-myself', name: 'Letter to myself', points: 2 },
            { id: 'icebreaker', name: 'Icebreaker', points: 2 },
            { id: 'photo-booth', name: 'Photo booth', points: 2 },
          ],
        },
        {
          id: 'games',
          name: 'Games',
          activities: [
            { id: 'emoji-easy', name: 'Emoji puzzle easy', points: 1 },
            { id: 'emoji-medium', name: 'Emoji puzzle medium', points: 2 },
            { id: 'emoji-hard', name: 'Emoji puzzle hard', points: 3 },
            { id: 'emoji-extreme', name: 'Emoji puzzle extreme', points: 5 },
            { id: 'emoji-riddle', name: 'Emoji puzzle riddle', points: 3 },
            { id: 'emoji-orthodox', name: 'Emoji puzzle orthodox', points: 3 },
            { id: 'verse-first', name: 'Scrambled verse first', points: 10 },
            { id: 'verse-second', name: 'Scrambled verse second', points: 5 },
            { id: 'verse-wrong-order', name: 'Scrambled verse wrong order', points: -2 },
            { id: 'family-feud', name: 'Family Feud per answer', points: 0 },
          ],
        },
        {
          id: 'bonus',
          name: 'Bonus',
          activities: [{ id: 'manual', name: 'Manual adjustment', points: 0 }],
        },
      ],
    },
    timers: {
      timers: [
        { id: 'emoji', name: 'Emoji puzzle', seconds: 20 },
        { id: 'verse', name: 'Scrambled verse', seconds: 600 },
        { id: 'family-feud', name: 'Family Feud', seconds: 90 },
      ],
    },
  };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const FIRST_NAMES = ['Demo', 'Sample', 'Test', 'Guest'];
const BASE_TIME = Date.UTC(2026, 11, 31, 18, 0, 0);

/** Small deterministic PRNG so the demo data is the same on every load. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function demoCode(index: number, rand: () => number): string {
  // Encode the index in the first two chars so codes are unique, fill the rest randomly.
  const a = CODE_ALPHABET[Math.floor(index / CODE_ALPHABET.length) % CODE_ALPHABET.length];
  const b = CODE_ALPHABET[index % CODE_ALPHABET.length];
  let rest = '';
  for (let i = 0; i < 4; i++) rest += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length)];
  return a + b + rest;
}

/**
 * Fills a database with a demo event: settings, `teams` teams spread over the
 * default colors (named Blue, Blue-2, ...), guests (the first guest of each
 * team is its leader) and score log entries, some of them undone.
 * Used by tests and by DEMO MODE. Writes only; never deletes.
 */
export async function seedDemoEvent(db: Db, options: SeedOptions = {}): Promise<SeedResult> {
  const teamCount = options.teams ?? 30;
  const eventId = options.eventId ?? EVENT_ID;
  const base = `events/${eventId}`;
  const rand = prng(20261231);

  const settings = defaultSettings();
  await db.set(`${base}/settings`, settings);

  const teams: Record<string, Team> = {};
  const guests: Record<string, Guest> = {};
  const scoreLog: Record<string, ScoreEntry> = {};
  const teamIds: string[] = [];
  const perColor = new Map<string, number>();
  let guestIndex = 0;
  let entryIndex = 0;

  const categories = settings.scoring.categories;

  for (let i = 0; i < teamCount; i++) {
    const color = DEFAULT_TEAM_COLORS[i % DEFAULT_TEAM_COLORS.length];
    const number = (perColor.get(color.id) ?? 0) + 1;
    perColor.set(color.id, number);
    const teamId = `team-${String(i + 1).padStart(2, '0')}`;
    teamIds.push(teamId);

    const size = 4 + Math.floor(rand() * 7); // 4..10 guests
    let leaderGuestId: string | null = null;
    for (let g = 0; g < size; g++) {
      guestIndex += 1;
      const guestId = `guest-${String(guestIndex).padStart(3, '0')}`;
      const first = FIRST_NAMES[guestIndex % FIRST_NAMES.length];
      guests[guestId] = {
        fullName: `${first} Guest ${guestIndex}`,
        teamId,
        isLeader: g === 0,
        checkedInAt: BASE_TIME + guestIndex * 60_000,
      };
      if (g === 0) leaderGuestId = guestId;
    }

    teams[teamId] = {
      color: color.id,
      number,
      name: number === 1 ? color.name : `${color.name}-${number}`,
      code: demoCode(i, rand),
      leaderGuestId,
      createdAt: BASE_TIME + i * 120_000,
    };

    const entries = 2 + Math.floor(rand() * 4); // 2..5 entries
    for (let e = 0; e < entries; e++) {
      entryIndex += 1;
      const category = categories[Math.floor(rand() * categories.length)];
      const activity = category.activities[Math.floor(rand() * category.activities.length)];
      const points = activity.points !== 0 ? activity.points : Math.floor(rand() * 5) + 1;
      scoreLog[`score-${String(entryIndex).padStart(3, '0')}`] = {
        teamId,
        points,
        categoryId: category.id,
        activityId: activity.id,
        reason: activity.name,
        at: BASE_TIME + entryIndex * 90_000,
        byRole: 'staff',
        undone: false,
        undoOf: null,
      };
    }
  }

  // Mark a few entries undone and add matching undo audit entries.
  const ids = Object.keys(scoreLog);
  for (let k = 3; k < ids.length; k += 11) {
    const originalId = ids[k];
    const original = scoreLog[originalId];
    original.undone = true;
    entryIndex += 1;
    scoreLog[`score-${String(entryIndex).padStart(3, '0')}`] = {
      ...original,
      at: original.at + 30_000,
      reason: `Undo: ${original.reason}`,
      undone: true,
      undoOf: originalId,
    };
  }

  await db.set(`${base}/teams`, teams);
  await db.set(`${base}/guests`, guests);
  await db.set(`${base}/scoreLog`, scoreLog);

  return {
    eventId,
    teamIds,
    guestCount: Object.keys(guests).length,
    scoreEntryCount: Object.keys(scoreLog).length,
  };
}
