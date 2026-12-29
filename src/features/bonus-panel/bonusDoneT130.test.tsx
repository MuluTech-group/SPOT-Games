import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { eventPath } from '../../lib/db/event';
import type { Team } from '../../lib/domain/types';
import { bonusContentPath, bonusGamePath, readBonusState } from '../bonus-host/bonusData';
import { finishBonusRound, startBonusPractice, startBonusRound, syncBonusOffer, writeLiveScores } from '../bonus-host/bonusGame';
import { fakeBonusQuestions, seedTie } from '../bonus-host/bonusTestKit';
import BonusPanel from './index';

// T130 (#322). Made-up questions and teams only.
const EVENT = 'bonus-done-test';
const T0 = 1_800_000_000_000;
const SENT = 'Your answers are in. Watch the big screen.';
const SENDING = 'Sending your last answers. Keep this page open.';
let db: MemoryDb;

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const panel = () => screen.getByTestId('bonus-panel');
const announcement = () => screen.getByTestId('bonus-panel-announcement');

beforeEach(async () => {
  window.localStorage.clear();
  vi.useFakeTimers({ now: T0 });
  db = createMemoryDb();
  await seedTie(db, EVENT, [9, 9, 5]);
  await db.set(bonusContentPath(EVENT), fakeBonusQuestions(3));
  await syncBonusOffer(db, EVENT);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function begin(practice: boolean) {
  const team = { ...(await db.get<Team>(eventPath('teams/team-1', EVENT)))!, id: 'team-1' };
  render(<BonusPanel team={team} eventId={EVENT} db={db} />);
  await wait(50);
  await act(async () => {
    if (practice) await startBonusPractice(db, EVENT, ['team-1', 'team-2']);
    else await startBonusRound(db, EVENT);
  });
  await wait(5100);
}

async function answer(index: number) {
  expect(screen.getByTestId('bonus-panel-question')).toHaveTextContent((await state()).questions[index].question);
  const button = document.querySelector('[data-choice="B"]')!;
  const click = new MouseEvent('click', { bubbles: true, cancelable: true });
  Object.defineProperty(click, 'timeStamp', { value: Date.now() - T0 });
  fireEvent(button, click);
  await wait(400);
}

async function answerAllButLast(count: number, stop = 1) {
  for (let i = 0; i < count - stop; i++) await answer(i);
}

function label(practice: boolean) {
  if (practice) expect(within(panel()).getByText('Practice, no points')).toBeVisible();
  else expect(within(panel()).queryByText('Practice, no points')).toBeNull();
}

function noSpoilers(el: Element) {
  expect(el.textContent).not.toMatch(/right|wrong|correct|score|Your bonus score/i);
  // No score was put on the card either.
  expect(el.textContent).not.toContain('47');
  expect(el.textContent).not.toContain('18');
}

describe.each([
  { name: 'bonus round', practice: false, count: 3 },
  { name: 'practice', practice: true, count: 5 },
])('$name: finishing early', ({ practice, count }) => {
  it('shows the All done! card with the time left once, then Time!, then Your bonus score', async () => {
    await begin(practice);
    await answerAllButLast(count);
    expect(screen.queryByTestId('bonus-panel-done')).toBeNull();
    expect(screen.getByTestId('bonus-panel-timer')).toBeInTheDocument();
    await answer(count - 1);

    const card = screen.getByTestId('bonus-panel-done');
    expect(card).toHaveClass('bonus-panel-card');
    expect(card.querySelector('[data-icon="check"]')).toBeInTheDocument();
    expect(within(card).getByText('All done!')).toBeVisible();
    expect(within(card).getByText(SENT)).toBeVisible();

    let left = Math.ceil(((await state()).endsAt! - db.now()) / 1000);
    expect(within(card).getByTestId('bonus-panel-done-time')).toHaveClass('bonus-panel-big');
    expect(within(card).getByTestId('bonus-panel-done-time').textContent).toBe(left + ' s');
    expect(screen.queryByTestId('bonus-panel-timer')).toBeNull();
    expect([...panel().querySelectorAll('p')].filter((p) => /^\d+ s$/.test(p.textContent ?? ''))).toHaveLength(1);
    expect(panel().querySelectorAll('[role="timer"], .bonus-panel-timer')).toHaveLength(1);
    label(practice);

    // Live scores are in the database, but the card does not show them before the end.
    const s = await state();
    await act(async () => {
      await writeLiveScores(db, EVENT, s.roundId!, {
        'team-1': { right: 18, wrong: 7, score: 47, lastRightAt: db.now() },
      });
    });
    await wait(3000);
    expect((await state()).scores['team-1'].score).toBe(47);

    left = Math.ceil(((await state()).endsAt! - db.now()) / 1000);
    expect(screen.getByTestId('bonus-panel-done-time').textContent).toBe(left + ' s');
    expect(screen.getByTestId('bonus-panel-done').textContent!.match(/\d+/g)).toEqual([String(left)]);
    noSpoilers(screen.getByTestId('bonus-panel-done'));

    await wait(s.endsAt! - db.now() - 100);
    expect(screen.getByTestId('bonus-panel-done')).toBeInTheDocument();
    await wait(200);
    const time = screen.getByTestId('bonus-panel-time');
    expect(within(time).getByText('Time!')).toBeVisible();
    expect(within(time).getByText(SENT)).toBeVisible();
    expect(time.textContent).not.toMatch(/right|wrong|correct|score|47/i);
    expect(screen.queryByTestId('bonus-panel-done')).toBeNull();
    expect(screen.queryByTestId('bonus-panel-timer')).toBeNull();
    label(practice);

    await wait(5000);
    await act(async () => void (await finishBonusRound(db, EVENT)));
    await wait(100);
    const result = screen.getByTestId('bonus-panel-result');
    expect(within(result).getByText('Your bonus score')).toBeVisible();
    expect(result).toHaveTextContent(practice ? '1 right, 4 wrong' : '1 right, 2 wrong');
    expect(screen.queryByTestId('bonus-panel-time')).toBeNull();
    label(practice);
  });

  it('says that the last answers are being sent until every answer is sent, then changes by itself', async () => {
    await begin(practice);
    await answerAllButLast(count, 2);
    act(() => db.setOnline(false));
    await answer(count - 2);

    // While still offline, let the earlier answer through later; hold the last answer back.
    const original = db.runTransaction.bind(db);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(db, 'runTransaction').mockImplementation(async (path, updater) => {
      if (path.endsWith('/' + (count - 1))) await held;
      return original(path, updater);
    });

    await answer(count - 1);
    let card = screen.getByTestId('bonus-panel-done');
    expect(within(card).getByText(SENDING)).toBeVisible();
    expect(within(card).queryByText(SENT)).toBeNull();
    label(practice);

    act(() => db.setOnline(true));
    await wait(2500);
    const saved = (await db.get<Record<string, unknown>>(
      eventPath('submissions/bonus/' + (await state()).roundId + '/team-1', EVENT),
    ))!;
    expect(Object.keys(saved)).toHaveLength(count - 1);
    card = screen.getByTestId('bonus-panel-done');
    expect(within(card).getByText(SENDING)).toBeVisible();
    expect(within(card).queryByText(SENT)).toBeNull();

    await act(async () => release());
    await wait(100);
    card = screen.getByTestId('bonus-panel-done');
    expect(within(card).getByText(SENT)).toBeVisible();
    expect(within(card).queryByText(SENDING)).toBeNull();
    label(practice);
  });

  it('keeps saying that answers are sending when time runs out before they are sent', async () => {
    await begin(practice);
    await answerAllButLast(count);
    act(() => db.setOnline(false));
    await answer(count - 1);
    expect(within(screen.getByTestId('bonus-panel-done')).getByText(SENDING)).toBeVisible();
    await wait((await state()).endsAt! - db.now() + 100);
    const time = screen.getByTestId('bonus-panel-time');
    expect(within(time).getByText('Time!')).toBeVisible();
    expect(within(time).getByText(SENDING)).toBeVisible();
    act(() => db.setOnline(true));
    await wait(1500);
    expect(within(screen.getByTestId('bonus-panel-time')).getByText(SENT)).toBeVisible();
    label(practice);
  });

  it('announces each title once to screen readers and never the seconds of the timer', async () => {
    await begin(practice);
    const region = announcement();
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    await answerAllButLast(count);
    expect(region).toBeEmptyDOMElement();
    await answer(count - 1);
    expect(announcement()).toBe(region);
    expect(region.textContent).toBe('All done!');

    const liveChanges: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        const node = r.target instanceof Element ? r.target : r.target.parentElement;
        const live = node?.closest('[aria-live], [role="status"], [role="alert"], [role="log"]');
        if (live && live.getAttribute('aria-live') !== 'off') liveChanges.push(live.textContent ?? '');
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true });
    const timer = screen.getByTestId('bonus-panel-done-time');
    const before = timer.textContent;
    await wait(5000);
    expect(timer.textContent).not.toBe(before);
    expect(timer.closest('[aria-live]:not([aria-live="off"]), [role="status"]')).toBeNull();
    expect(liveChanges).toEqual([]);
    observer.disconnect();

    await wait((await state()).endsAt! - db.now() + 100);
    expect(announcement()).toBe(region);
    expect(region.textContent).toBe('Time!');
    await wait(5000);
    await act(async () => void (await finishBonusRound(db, EVENT)));
    await wait(100);
    expect(announcement()).toBe(region);
    expect(region.textContent).toBe('Your bonus score');
  });
});
