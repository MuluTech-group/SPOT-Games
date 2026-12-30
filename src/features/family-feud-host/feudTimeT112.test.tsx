import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import type { Settings, TimerSettings } from '../../lib/domain/types';
import { ensureEventSettings } from '../auth/settingsStore';
import { hashPin, markUnlocked } from '../auth/pin';
import { emojiTimerSeconds } from '../emoji-host/emojiData';
import { DEFAULT_FEUD_TIMER_SECONDS, FAKE_FEUD_QUESTIONS, feudGamePath, feudTimerSeconds } from '../family-feud-host/feudData';
import { openQuestion, startAnswers, startGame, startPractice } from '../family-feud-host/feudGame';
import HelpPage from '../help';
import ReadyPage from '../ready';
import { defaultChanges, defaultPointSettings } from '../scoring/defaultValues';
import ScoreSettingsPage from '../scoring/settings';
import { BigTimer } from '../../components/BigTimer';

const EVENT = 'feud-time-test';
const base = 'events/' + EVENT;
const NOW = 1_800_000_000_000;
const Q1 = Object.keys(FAKE_FEUD_QUESTIONS)[0];
let db: MemoryDb;

beforeEach(() => {
  sessionStorage.clear();
  db = createMemoryDb();
});

async function unlock() {
  const hash = await hashPin('2468');
  if (await db.get(base + '/settings')) await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

function timers(feud: number): TimerSettings {
  const t = defaultSettings().timers;
  return { timers: t.timers.map((x) => (x.id === 'family-feud' ? { ...x, seconds: feud } : x)) };
}

async function saved(): Promise<Settings> {
  return (await db.get<Settings>(base + '/settings'))!;
}

async function duration(): Promise<number> {
  const game = await db.get<{ opensAt: number; endsAt: number }>(feudGamePath(EVENT));
  return (game!.endsAt - game!.opensAt) / 1000;
}

async function playNewQuestion(): Promise<number> {
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(feudGamePath(EVENT), null);
  expect((await startGame(db, EVENT, NOW)).ok).toBe(true);
  expect((await startAnswers(db, EVENT, NOW + 6000)).ok).toBe(true);
  return duration();
}

function renderSettings() {
  return render(
    <MemoryRouter>
      <ScoreSettingsPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

describe('T112 and T132 Family Feud answer time of 150 seconds', () => {
  it('a new event gets 150 seconds', async () => {
    await ensureEventSettings(db, EVENT);
    expect(DEFAULT_FEUD_TIMER_SECONDS).toBe(150);
    expect((await saved()).timers.timers.find((t) => t.id === 'family-feud')?.seconds).toBe(150);
    expect(await playNewQuestion()).toBe(150);
  });

  it('demo data and practice questions use 150 seconds', async () => {
    await seedDemoEvent(db, { teams: 2, eventId: EVENT });
    expect((await saved()).timers.timers.find((t) => t.id === 'family-feud')?.seconds).toBe(150);
    expect((await startPractice(db, EVENT, NOW)).ok).toBe(true);
    expect((await startAnswers(db, EVENT, NOW + 6000)).ok).toBe(true);
    expect(await duration()).toBe(150);
  });

  it('uses 150 seconds when the setting is missing', async () => {
    expect(feudTimerSeconds(null)).toBe(150);
    expect(feudTimerSeconds(undefined)).toBe(150);
    expect(feudTimerSeconds({ timers: [] })).toBe(150);
    expect(feudTimerSeconds({ timers: [{ id: 'emoji', name: 'Emoji puzzle', seconds: 30 }] })).toBe(150);
    expect(await playNewQuestion()).toBe(150);
    await db.set(feudGamePath(EVENT), null);
    expect((await openQuestion(db, EVENT, Q1, NOW)).ok).toBe(true);
    expect(await duration()).toBe(150);
    expect(defaultPointSettings().timers?.timers?.find((t) => t.id === 'family-feud')?.seconds).toBe(150);
  });

  it.each([600, 200, 90])('the load defaults button changes a saved %i to 150', async (old) => {
    const user = userEvent.setup();
    await ensureEventSettings(db, EVENT);
    await db.set(base + '/settings/timers', timers(old));
    // Saving or opening the event does not change a saved value by itself.
    await ensureEventSettings(db, EVENT);
    expect((await saved()).timers.timers.find((t) => t.id === 'family-feud')?.seconds).toBe(old);
    expect(defaultChanges(await saved())).toContain('Timer Family Feud: ' + old + ' seconds becomes 150 seconds');
    // T132: an event that still has the old default of 200 only changes its Family Feud timer.
    if (old === 200) expect(defaultChanges(await saved())).toEqual(['Timer Family Feud: 200 seconds becomes 150 seconds']);
    await unlock();
    renderSettings();
    await user.click(await screen.findByRole('button', { name: 'Load the new default points and timers' }));
    expect(await screen.findByText('Timer Family Feud: ' + old + ' seconds becomes 150 seconds')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Yes, load them' }));
    expect(await screen.findByText('Default points and timers loaded.')).toBeInTheDocument();
    expect((await saved()).timers.timers.find((t) => t.id === 'family-feud')?.seconds).toBe(150);
    expect(await playNewQuestion()).toBe(150);
  });

  it.each([45, 90, 200, 600])('uses %i seconds when the host typed it', async (typed) => {
    const user = userEvent.setup();
    await ensureEventSettings(db, EVENT);
    await unlock();
    renderSettings();
    const input = await screen.findByLabelText('Seconds for timer Family Feud');
    expect(input).toHaveValue('150');
    await user.clear(input);
    await user.type(input, String(typed));
    await user.click(screen.getByRole('button', { name: 'Save timer Family Feud' }));
    await waitFor(async () => expect((await saved()).timers.timers.find((t) => t.id === 'family-feud')?.seconds).toBe(typed));
    await ensureEventSettings(db, EVENT);
    expect(await playNewQuestion()).toBe(typed);
  });

  it('keeps the emoji and verse times unchanged', async () => {
    await ensureEventSettings(db, EVENT);
    const expected = [
      { id: 'emoji', name: 'Emoji puzzle', seconds: 30 },
      { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
      { id: 'family-feud', name: 'Family Feud', seconds: 150 },
      { id: 'bonus', name: 'Bonus round', seconds: 60 },
    ];
    expect((await saved()).timers.timers).toEqual(expected);
    expect(defaultPointSettings().timers?.timers).toEqual(expected);
    expect(emojiTimerSeconds(null, 'easy')).toBe(30);
    expect(emojiTimerSeconds(null, 'extreme')).toBe(60);
  });

  it.each([
    [150, 'green'],
    [45, 'green'],
    [300, 'green'],
    [301, 'yellow'],
    [600, 'yellow'],
  ])('the ready check shows %i seconds as %s', async (seconds, level) => {
    await ensureEventSettings(db, EVENT);
    await db.set(base + '/settings/timers', timers(seconds));
    await unlock();
    render(
      <MemoryRouter initialEntries={['/host/ready']}>
        <ReadyPage db={db} eventId={EVENT} demoMode={false} />
      </MemoryRouter>,
    );
    const row = await screen.findByTestId('ready-check-feud-timer');
    await waitFor(() => expect(row).toHaveAttribute('data-level', level));
    expect(row).toHaveTextContent('Family Feud time');
    expect(row).toHaveTextContent('Family Feud runs ' + seconds + ' seconds');
    if (level === 'yellow') {
      expect(row).toHaveTextContent('more than 300 seconds');
      expect(within(row).getByRole('link', { name: 'Scoring settings' })).toHaveAttribute('href', '/score/settings');
    } else {
      expect(row).not.toHaveTextContent('more than 300 seconds');
    }
  });

  it('the ready check shows 150 seconds when the setting is missing', async () => {
    const { loadReadySnapshot, evaluateReadyChecks } = await import('../ready/readyChecks');
    const snap = await loadReadySnapshot(db, EVENT);
    const check = evaluateReadyChecks(snap, {
      eventId: EVENT,
      online: true,
      demoMode: false,
      expectedBoard: 'shown',
      now: NOW,
    }).find((c) => c.id === 'feud-timer');
    expect(check).toMatchObject({ level: 'green', message: 'Family Feud runs 150 seconds.' });
  });

  it('the help page tells the host about the 150 seconds', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/help']}>
        <HelpPage />
      </MemoryRouter>,
    );
    expect(container).toHaveTextContent('Family Feud gives the teams 150 seconds for each question by default.');
  });

  it('the big timer counts down from 200 to 0', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const view = () => <BigTimer db={db} opensAt={NOW} endsAt={NOW + 200_000} running answered={0} totalTeams={2} />;
      let opened!: ReturnType<typeof render>;
      act(() => {
        opened = render(view());
      });
      expect(screen.getByTestId('big-timer-number')).toHaveTextContent(/^200$/);
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');

      vi.setSystemTime(NOW + 100_000);
      opened.rerender(<BigTimer db={db} opensAt={NOW} endsAt={NOW + 200_000} running answered={1} totalTeams={2} />);
      expect(screen.getByTestId('big-timer-number')).toHaveTextContent(/^100$/);
      expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '50');

      vi.setSystemTime(NOW + 200_000);
      opened.rerender(<BigTimer db={db} opensAt={NOW} endsAt={NOW + 200_000} running answered={2} totalTeams={2} />);
      expect(screen.getByTestId('big-timer-number')).toHaveTextContent("Time's up");
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });
});
