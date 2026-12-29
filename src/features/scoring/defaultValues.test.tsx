import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ScoreSettingsPage from './settings';
import { defaultChanges, defaultPointSettings, loadDefaultPoints, missingDefaults, type PointSettings } from './defaultValues';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import type { Settings } from '../../lib/domain/types';
import { earlyArrivalPointsFor, readEarlyArrival, readSpeedBonus } from '../../lib/domain/bonusPoints';
import { setSimplePoints } from '../../test/simplePoints';
import { hashPin, markUnlocked } from '../auth/pin';
import { EMOJI_LEVELS, emojiTimerSeconds, levelScoring } from '../emoji-host/emojiData';
import { FAKE_EMOJI_QUESTIONS, normalizeGameState } from '../emoji-host/emojiData';
import { openQuestion, startAnswers, startGame } from '../emoji-host/emojiGame';
import { feudTimerSeconds, readRankPoints } from '../family-feud-host/feudData';

const EVENT = 'defaults-test';
const base = 'events/' + EVENT;
let db: Db;

const LEVEL_POINTS = { easy: 2, medium: 3, hard: 5, extreme: 7, riddle: 3, orthodox: 3 };
const RANKS = [20, 16, 14, 12, 10, 8, 6, 4, 2, 1];

async function settings(): Promise<Settings> {
  return (await db.get<Settings>(base + '/settings'))!;
}

function expectNewValues(s: Settings) {
  for (const level of EMOJI_LEVELS) {
    expect(levelScoring(s.scoring, level).points).toBe(LEVEL_POINTS[level]);
    expect(emojiTimerSeconds(s.timers, level)).toBe(level === 'extreme' ? 60 : 30);
  }
  expect(feudTimerSeconds(s.timers)).toBe(200);
  expect(readRankPoints(s.feudRankPoints)).toEqual(RANKS);
  expect(readSpeedBonus(s.speedBonus)).toEqual([3, 2, 1]);
  const activities = s.scoring.categories.flatMap((c) => c.activities);
  expect(activities.find((a) => a.id === 'verse-correct')?.points).toBe(10);
  expect(activities.find((a) => a.id === 'verse-close')?.points).toBe(7);
  expect(activities.find((a) => a.id === 'verse-tried')?.points).toBe(2);
  expect(activities.map((a) => a.id)).not.toEqual(
    expect.arrayContaining([expect.stringMatching(/gratitude|letter|icebreaker|photo|verse-(first|second|wrong)/)]),
  );
  expect(activities.some((a) => a.id === 'manual')).toBe(true);
}

beforeEach(async () => {
  sessionStorage.clear();
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 3, eventId: EVENT });
});

describe('T54 default points and timers', () => {
  it('a new event has the new values', async () => {
    expectNewValues(await settings());
  });

  it('an event without saved points or timers uses the new values', () => {
    for (const level of EMOJI_LEVELS) {
      expect(levelScoring(null, level).points).toBe(LEVEL_POINTS[level]);
      expect(emojiTimerSeconds(null, level)).toBe(level === 'extreme' ? 60 : 30);
    }
    expect(readRankPoints(null)).toEqual(RANKS);
  });

  it('gives early arrival points by place', () => {
    const points = readEarlyArrival(null);
    expect([1, 10, 11, 15, 16, 30].map((place) => earlyArrivalPointsFor(place, points))).toEqual([5, 5, 3, 3, 1, 1]);
  });

  it('a saved setting wins over the default, and a broken one falls back', () => {
    expect(readSpeedBonus([5, 0, 'x'])).toEqual([5, 0, 1]);
    expect(readSpeedBonus({ 0: 9 })).toEqual([9, 2, 1]);
    expect(readEarlyArrival({ firstTeams: 2, restPoints: -1 })).toMatchObject({ firstTeams: 2, firstPoints: 5, restPoints: 1 });
    const timers = { timers: [{ id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 75 }] };
    expect(emojiTimerSeconds(timers, 'extreme')).toBe(75);
    expect(emojiTimerSeconds(timers, 'hard')).toBe(30);
  });

  it.each(EMOJI_LEVELS)('a %s question runs for its own time', async (level) => {
    await db.set(base + '/content/emoji', [{ ...FAKE_EMOJI_QUESTIONS[0], level, selected: true }]);
    const seconds = level === 'extreme' ? 60 : 30;
    const t0 = 1_800_000_000_000;
    await startGame(db, EVENT, t0);
    expect((await startAnswers(db, EVENT, t0 + 6000)).ok).toBe(true);
    let state = normalizeGameState(await db.get(base + '/games/emoji'));
    expect(state.endsAt).toBe(t0 + 6000 + seconds * 1000);
    await openQuestion(db, EVENT, FAKE_EMOJI_QUESTIONS[0].id, t0 + 7000);
    state = normalizeGameState(await db.get(base + '/games/emoji'));
    expect(state.endsAt).toBe(t0 + 7000 + seconds * 1000);
  });
});

describe('T54 loading the defaults into an event with old values', () => {
  it('replaces points and timers, and nothing else', async () => {
    await setSimplePoints(db, EVENT);
    await db.update(base + '/settings', { staffPinHash: 'hash', name: 'Our event', teamSize: 7, teamColors: [{ id: 'x', name: 'X', hex: '#123456' }] });
    const log = await db.get(base + '/scoreLog');
    await loadDefaultPoints(db, EVENT);
    const after = await settings();
    expectNewValues(after);
    expect(after).toMatchObject({ staffPinHash: 'hash', name: 'Our event', teamSize: 7, teamColors: [{ id: 'x', name: 'X', hex: '#123456' }] });
    expect(await db.get(base + '/scoreLog')).toEqual(log);
  });

  it('lists every change, and nothing when the event is up to date', async () => {
    await setSimplePoints(db, EVENT);
    const lines = defaultChanges(await settings());
    expect(lines).toContain('Emoji puzzle easy: 1 points becomes 2 points');
    expect(lines).toContain('Photo booth: removed (2 points)');
    expect(lines).toContain('Timer Emoji puzzle extreme: 20 seconds becomes 60 seconds');
    expect(lines).toContain('Family Feud rank 1: 10 points becomes 20 points');
    expect(defaultChanges(defaultPointSettings())).toEqual([]);
    expect(defaultChanges({ ...defaultSettings() })).toEqual([]);
  });

  it('the page asks first, and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    await setSimplePoints(db, EVENT);
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    render(
      <MemoryRouter>
        <ScoreSettingsPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const button = { name: 'Load the new default points and timers' };
    await user.click(await screen.findByRole('button', button));
    expect(await screen.findByText('Photo booth: removed (2 points)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(readRankPoints((await settings()).feudRankPoints)[0]).toBe(10);

    await user.click(screen.getByRole('button', button));
    await user.click(await screen.findByRole('button', { name: 'Yes, load them' }));
    expect(await screen.findByText('Default points and timers loaded.')).toBeInTheDocument();
    expectNewValues(await settings());
    expect((await settings()).staffPinHash).toBe(hash);
  });

  it('offers to save the defaults when they are missing, also when no number changes (#219)', async () => {
    expect(missingDefaults(defaultSettings())).toEqual([]);
    const stored = { name: 'Our event', teamSize: 7 };
    expect(defaultChanges(stored as PointSettings)).toEqual([]);
    expect(missingDefaults(stored as PointSettings)).toHaveLength(2);
  });

  it('the page saves the speed bonus and early arrival, and refuses a broken number', async () => {
    const user = userEvent.setup();
    const hash = await hashPin('2468');
    await db.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
    render(
      <MemoryRouter>
        <ScoreSettingsPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const first = await screen.findByLabelText('Speed bonus for the fastest correct team');
    await user.clear(first);
    await user.click(screen.getByRole('button', { name: 'Save bonus points' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter every value');
    await user.type(first, '4');
    const teams = screen.getByLabelText('Early arrival: teams in the first group');
    await user.clear(teams);
    await user.type(teams, '8');
    await user.click(screen.getByRole('button', { name: 'Save bonus points' }));
    await waitFor(async () => {
      const s = await settings();
      expect(readSpeedBonus(s.speedBonus)).toEqual([4, 2, 1]);
      expect(readEarlyArrival(s.earlyArrival).firstTeams).toBe(8);
    });
  });
});
