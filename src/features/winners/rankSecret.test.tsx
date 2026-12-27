import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { eventPath } from '../../lib/db/event';
import { BoardView } from '../board';
import { bonusGamePath, readBonusState } from '../bonus-host/bonusData';
import { runBonusAgain, skipBonusRound, syncBonusOffer } from '../bonus-host/bonusGame';
import { seedTie } from '../bonus-host/bonusTestKit';
import { SideLeaderboard } from '../screen/SideLeaderboard';
import { resolveScreenView } from '../screen/screenData';
import TeamPage from '../team-page';
import { endCeremony, goBack, prepare, showNext } from './winnersGame';

// #220 and #221: who may see a rank, from the end of Family Feud until after the winners.
const EVENT = 'rank-secret-test';
let db: MemoryDb;
/** team-2 wins the tie for 1st place against team-1. */
const order = { 'team-1': { total: 9, pos: 2 }, 'team-2': { total: 9, pos: 1 } };
const played = { status: 'done', roundId: 'r1', order, onScreen: true };

const run = (action: () => Promise<unknown>) => act(async () => void (await action()));
const next = () => run(() => showNext(db, EVENT));

function openPhone() {
  return render(
    <MemoryRouter initialEntries={['/t/FAKE0']}>
      <Routes>
        <Route path="/t/:code" element={<TeamPage db={db} eventId={EVENT} />} />
      </Routes>
    </MemoryRouter>,
  );
}
const openBoard = (search = '') =>
  render(
    <MemoryRouter initialEntries={['/board' + search]}>
      <BoardView db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
const rankIs = (rank: string) => waitFor(() => expect(screen.getByTestId('team-rank')).toHaveTextContent(rank));
const rankIsHidden = async () => {
  expect(await screen.findByTestId('team-rank-hidden')).toBeInTheDocument();
  expect(screen.queryByTestId('team-rank')).not.toBeInTheDocument();
};
const bigScreen = async () =>
  resolveScreenView('automatic', {
    emojiStatus: null,
    feudStatus: 'closed',
    verseStatus: null,
    winners: await db.get(eventPath('games/winners', EVENT)),
    bonus: await db.get(bonusGamePath(EVENT)),
  });

beforeEach(async () => {
  db = createMemoryDb();
  await seedTie(db, EVENT, [9, 9, 5, 3]);
});

describe('phones and the winners', () => {
  it('show the rank from 1st place on, after End and after a reload, in the order of the bonus round', async () => {
    await db.set(bonusGamePath(EVENT), played);
    const phone = openPhone();
    await rankIsHidden();
    await run(() => prepare(db, EVENT));
    await next();
    await next();
    await rankIsHidden(); // 3rd and 2nd place are shown.
    await next();
    await rankIs('2 of 4');
    await run(() => goBack(db, EVENT));
    await rankIsHidden();
    await next();
    await next();
    await rankIs('2 of 4'); // The top 10.
    await run(() => endCeremony(db, EVENT));
    await rankIs('2 of 4');
    phone.unmount();
    openPhone();
    await rankIs('2 of 4');
    expect(await bigScreen()).toBe('leaderboard');
  });

  it.each([
    ['no bonus round', null],
    ['a skipped bonus round', { status: 'skipped', roundId: 'r1' }],
  ])('%s: the rank shows at 1st place and after End', async (_, bonus) => {
    if (bonus) await db.set(bonusGamePath(EVENT), bonus);
    else await db.set(eventPath('scoreLog/s2/points', EVENT), 7);
    openPhone();
    await rankIs('1 of 4');
    await run(() => prepare(db, EVENT));
    await rankIsHidden();
    while ((await db.get(eventPath('games/winners/step', EVENT))) !== 'first') await next();
    await rankIs('1 of 4');
    await run(() => endCeremony(db, EVENT));
    await rankIs('1 of 4');
    expect(await db.get(bonusGamePath(EVENT))).toEqual(bonus && { ...bonus, onScreen: false });
  });

  it('End before 1st place keeps the secret, and gives the board back as it was', async () => {
    await db.set(bonusGamePath(EVENT), played);
    await prepare(db, EVENT);
    await showNext(db, EVENT);
    await endCeremony(db, EVENT);
    openPhone();
    await rankIsHidden();
    expect(await db.get(eventPath('display/boardHidden', EVENT))).toBe(false);
    expect(await bigScreen()).toBe('bonus');
  });

  it('after the ceremony a shared place does not call the teams again, but the host can', async () => {
    await syncBonusOffer(db, EVENT);
    await prepare(db, EVENT); // "Share the place"
    await syncBonusOffer(db, EVENT);
    for (let i = 0; i < 3; i++) await showNext(db, EVENT);
    await endCeremony(db, EVENT);
    await syncBonusOffer(db, EVENT);
    expect(readBonusState(await db.get(bonusGamePath(EVENT))).status).toBe('closed');

    await db.set(bonusGamePath(EVENT), played);
    expect((await runBonusAgain(db, EVENT)).ok).toBe(true);
    await syncBonusOffer(db, EVENT);
    expect(readBonusState(await db.get(bonusGamePath(EVENT))).status).toBe('offered');
    openPhone();
    await rankIsHidden();
  });
});

describe('the leaderboard and the bonus round', () => {
  it('shows no points, places or crowns from the call until 1st place, also with ?hide=0', async () => {
    await syncBonusOffer(db, EVENT);
    const { container } = openBoard('?hide=0');
    expect(await screen.findByTestId('board-hidden')).toBeInTheDocument();
    expect(screen.queryByTestId('board-row')).not.toBeInTheDocument();
    expect(container.querySelector('.board-crown')).toBeNull();
    // The host's own setting is not touched.
    expect(await db.get(eventPath('display/boardHidden', EVENT))).toBeNull();

    await run(() => db.set(bonusGamePath(EVENT), played));
    expect(screen.getByTestId('board-hidden')).toBeInTheDocument();
    await run(() => prepare(db, EVENT));
    for (let i = 0; i < 3; i++) await next();
    await run(() => endCeremony(db, EVENT));
    await waitFor(() => expect(screen.getAllByTestId('board-row').map((r) => r.dataset.team)).toEqual(['team-2', 'team-1', 'team-3', 'team-4']));
  });

  it('the side leaderboard shows only the names', async () => {
    await syncBonusOffer(db, EVENT);
    render(<SideLeaderboard db={db} eventId={EVENT} game="family-feud" />);
    const side = await screen.findByTestId('side-board');
    await waitFor(() => expect(side).toHaveAttribute('data-hidden', 'true'));
    expect(await within(side).findAllByTestId('side-board-row')).toHaveLength(4);
    expect(within(side).queryByTestId('board-points')).not.toBeInTheDocument();
    expect(side.querySelector('.side-board-crown')).toBeNull();
  });

  it('stays visible with no tie, in practice, and after a skip', async () => {
    await db.set(bonusGamePath(EVENT), { status: 'running', practice: true, roundId: 'p1' });
    openBoard();
    expect(await screen.findAllByTestId('board-row')).toHaveLength(4);
    await run(() => db.set(bonusGamePath(EVENT), null));
    await run(() => syncBonusOffer(db, EVENT));
    expect(await screen.findByTestId('board-hidden')).toBeInTheDocument();
    await run(() => skipBonusRound(db, EVENT));
    expect(await screen.findAllByTestId('board-row')).toHaveLength(4);
  });
});
