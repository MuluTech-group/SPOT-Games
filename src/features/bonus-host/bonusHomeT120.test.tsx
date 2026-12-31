import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { eventPath } from '../../lib/db/event';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { markUnlocked } from '../auth/pin';
import HomePage from '../home';
import { HOST_PROJECTOR_WARNING } from '../family-feud-host/feudData';
import { bonusGamePath, readBonusState } from './bonusData';
import { startBonusRound, syncBonusOffer } from './bonusGame';
import { seedTie } from './bonusTestKit';
import BonusHostPage from './index';

// T120 (#268). Fake data only.
const EVENT = 'bonus-home-test';
const RULE = 'Only for teams that are tied for a top 5 place after Family Feud';
let db: MemoryDb;

beforeEach(() => {
  sessionStorage.clear();
  db = createMemoryDb();
});
afterEach(() => {
  cleanup();
});

async function setup(totals: number[], feudEnded = true) {
  await seedTie(db, EVENT, totals, feudEnded);
  await db.set(eventPath('settings/staffPinHash', EVENT), 'fake-hash');
  markUnlocked('fake-hash');
}

function open(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<HomePage db={db} eventId={EVENT} />} />
        <Route path="/host/bonus" element={<BonusHostPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}

const state = async () => readBonusState(await db.get(bonusGamePath(EVENT)));
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 300))));

async function expectFrame() {
  const card = await screen.findByTestId('bonus-status');
  expect(screen.getByRole('heading', { level: 1, name: 'Bonus round' })).toBeInTheDocument();
  expect(screen.getByTestId('host-projector-warning')).toHaveTextContent(HOST_PROJECTOR_WARNING);
  expect(within(card).getByText(/^Status:/)).toBeInTheDocument();
  return card;
}

describe('Bonus round on the home page', () => {
  it('shows the Bonus round card after Family Feud with its own icon and color', async () => {
    await setup([9, 7, 5]);
    open();
    const nav = screen.getByRole('navigation', { name: 'Games' });
    const links = within(nav).getAllByRole('link');
    const feud = links.findIndex((l) => l.getAttribute('href') === '/host/family-feud');
    const card = links[feud + 1];
    expect(card).toHaveAttribute('href', '/host/bonus');
    expect(card).toHaveClass('home-card');
    expect(within(card).getByText('Bonus round')).toBeInTheDocument();
    expect(within(card).getByText('Breaks a tie for a top place')).toBeInTheDocument();

    const tile = card.querySelector('.home-icon-tile')!;
    const icon = tile.querySelector('[data-icon]')!.getAttribute('data-icon');
    for (const other of within(nav).getAllByRole('link').filter((l) => l !== card)) {
      const otherTile = other.querySelector('.home-icon-tile')!;
      expect(otherTile.querySelector('[data-icon]')!.getAttribute('data-icon')).not.toBe(icon);
      expect(otherTile.className).not.toBe(tile.className);
    }
  });

  it('opens the bonus page without starting or offering a round, even with a tie', async () => {
    await setup([9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    const before = await state();
    open();
    const nav = screen.getByRole('navigation', { name: 'Games' });
    fireEvent.click(within(nav).getByRole('link', { name: /Bonus round/ }));
    const card = await expectFrame();
    expect(within(card).getByTestId('bonus-game-status')).toHaveTextContent('Waiting for Start');
    expect(await state()).toEqual(before);
  });

});

describe('Bonus round page', () => {
  it('without a tie explains the rule, cannot start and still offers practice', async () => {
    await setup([9, 7, 5]);
    open('/host/bonus');
    const card = await expectFrame();
    await waitFor(() => expect(within(card).getByTestId('bonus-game-status')).toHaveTextContent(/^No tie$/));
    expect(within(card).getByText(RULE)).toBeInTheDocument();
    const start = within(card).getByRole('button', { name: 'Start' });
    expect(start).toBeDisabled();
    fireEvent.click(start);

    const practice = screen.getByTestId('bonus-practice');
    fireEvent.click(within(practice).getByText('Practice round'));
    const boxes = await within(practice).findAllByRole('checkbox');
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    const practiceStart = within(practice).getByRole('button', { name: 'Start practice with 2 teams' });
    expect(practiceStart).toBeEnabled();
    expect((await state()).status).toBe('closed');
    fireEvent.click(practiceStart);
    await waitFor(async () => expect((await state()).practice).toBe(true));
    expect((await state()).status).toBe('running');
  });

  it('with a tie shows the tied teams and starts only them', async () => {
    await setup([9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    open('/host/bonus');
    const card = await expectFrame();
    const ties = await within(card).findByTestId('bonus-ties');
    await waitFor(() => expect(ties.querySelectorAll('[data-team]')).toHaveLength(2));
    expect([...ties.querySelectorAll('[data-team]')].map((e) => e.getAttribute('data-team')).sort()).toEqual(['team-1', 'team-2']);
    expect(within(card).queryByText(RULE)).toBeNull();

    const start = within(card).getByRole('button', { name: 'Start' });
    await waitFor(() => expect(start).toBeEnabled());
    fireEvent.click(start);
    await waitFor(async () => expect((await state()).status).toBe('running'));
    expect([...(await state()).teamIds].sort()).toEqual(['team-1', 'team-2']);
  });

  it('before Family Feud ends waits, even when teams are tied, and follows the end of the game', async () => {
    await setup([9, 9, 5], false);
    open('/host/bonus');
    const card = await expectFrame();
    await waitFor(() =>
      expect(within(card).getByTestId('bonus-game-status')).toHaveTextContent('Waiting for Family Feud to end'),
    );
    await settle();
    expect(within(card).getByText(RULE)).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Start' })).toBeDisabled();
    expect(within(card).queryByTestId('bonus-ties')).toBeNull();
    expect(screen.getByTestId('bonus-practice')).toBeInTheDocument();
    expect((await state()).status).toBe('closed');

    await act(async () => {
      await db.set(eventPath('games/family-feud', EVENT), { status: 'closed', endedAt: 1 });
    });
    await waitFor(() => expect(within(card).getByTestId('bonus-game-status')).toHaveTextContent('Waiting for Start'));
    await waitFor(() => expect(within(card).getByRole('button', { name: 'Start' })).toBeEnabled());
  });
});

describe('Bonus round start rule is unchanged', () => {
  it('does not start before Family Feud ends, even with a tie', async () => {
    await setup([9, 9, 5], false);
    await syncBonusOffer(db, EVENT);
    expect((await startBonusRound(db, EVENT)).ok).toBe(false);
    expect((await state()).status).toBe('closed');
  });

  it('does not start after Family Feud when no team is tied for the top 5', async () => {
    await setup([9, 7, 5, 4, 3, 2, 2]);
    await syncBonusOffer(db, EVENT);
    expect((await startBonusRound(db, EVENT)).ok).toBe(false);
    expect((await state()).status).toBe('closed');
  });

  it('does not start when the tie goes away before Start', async () => {
    await setup([9, 9, 5]);
    await syncBonusOffer(db, EVENT);
    expect((await state()).status).toBe('offered');
    await db.set(eventPath('scoreLog/s2/points', EVENT), 8);
    expect((await startBonusRound(db, EVENT)).ok).toBe(false);
    expect((await state()).status).toBe('closed');
  });
});
