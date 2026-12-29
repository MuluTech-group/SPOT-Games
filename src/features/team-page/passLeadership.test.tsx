import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import {
  joinedStorageKey,
  LEADERSHIP_TRANSFER_TTL_MS,
  NAME_FORM_PROMPT,
  NAME_MISMATCH_ERROR,
  passedAtStorageKey,
  SCAN_QR_PROMPT,
} from '../../lib/domain/leadership';
import { moveGuest, removeGuest, setLeader, swapLeader } from '../../lib/domain/teams';
import type { Guest, Team, TeamLeadership } from '../../lib/domain/types';
import { buildTeamRows, buildTeamsCsv } from '../host/hostData';
import { checkTeamLeaders, loadReadySnapshot } from '../ready/readyChecks';
import { startFresh } from '../event-tools/eventToolsData';
import { buildBackup, restoreBackup } from '../event-tools/backup';
import TeamPage from './index';

function renderTeamPage(db: MemoryDb, code = 'BLUE01', eventId = EVENT_ID) {
  return render(
    <MemoryRouter initialEntries={['/t/' + code]}>
      <Routes>
        <Route path="/t/:code" element={<TeamPage db={db} eventId={eventId} />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function seedTeam(db: MemoryDb, eventId = EVENT_ID) {
  const base = 'events/' + eventId;
  const team: Team = {
    color: 'blue',
    number: 1,
    name: 'Blue',
    code: 'BLUE01',
    leaderGuestId: 'g1',
    createdAt: 1,
  };
  const team2: Team = {
    color: 'red',
    number: 1,
    name: 'Red',
    code: 'RED001',
    leaderGuestId: 'g3',
    createdAt: 2,
  };
  const guests: Record<string, Guest> = {
    g1: { fullName: 'Alex Rivera', teamId: 't1', isLeader: true, checkedInAt: 1 },
    g2: { fullName: 'José García', teamId: 't1', isLeader: false, checkedInAt: 2 },
    g3: { fullName: 'Sam Patel', teamId: 't2', isLeader: true, checkedInAt: 3 },
  };
  await db.set(base + '/teams', { t1: team, t2: team2 });
  await db.set(base + '/guests', guests);
  await db.set(base + '/settings', {
    name: 'Demo Event',
    staffPinHash: 'hash',
    teamColors: [
      { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
      { id: 'red', name: 'Red', hex: '#b91c1c' },
    ],
    teamSize: 10,
    scoring: { categories: [] },
    timers: { timers: [] },
  });
}

describe('Pass leadership (T46)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('passes leadership, refuses wrong/first-only name, accepts matching name, and makes old phone view-only', async () => {
    const db = new MemoryDb();
    await seedTeam(db);
    const user = userEvent.setup();

    // Phone A opens /t/BLUE01 (no pending pass -> joins immediately)
    const phoneA = renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('pass-leadership-btn')).toBeInTheDocument());
    expect(window.localStorage.getItem(joinedStorageKey(EVENT_ID, 't1'))).toBe('1');

    // Phone A taps Pass leadership, picks José García, confirms
    await user.click(screen.getByTestId('pass-leadership-btn'));
    await user.click(screen.getByLabelText('José García'));
    await user.click(screen.getByTestId('leadership-confirm-btn'));

    // Phone A shows QR + Cancel and still keeps GameArea active while pending
    await waitFor(() => expect(screen.getByTestId('leadership-qr-panel')).toBeInTheDocument());
    expect(screen.getByText(SCAN_QR_PROMPT)).toBeInTheDocument();
    expect(screen.getByTestId('leadership-cancel-btn')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument();

    const phoneAPassedAt = window.localStorage.getItem(passedAtStorageKey(EVENT_ID, 't1'));
    expect(phoneAPassedAt).toBeTruthy();

    // Unmount Phone A and simulate Phone B (brand new localStorage)
    phoneA.unmount();
    window.localStorage.clear();

    const phoneB = renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('leadership-name-form')).toBeInTheDocument());
    expect(screen.getByText(NAME_FORM_PROMPT)).toBeInTheDocument();
    // Member list is hidden and chosen person is never hinted
    expect(screen.queryByText('Team members')).not.toBeInTheDocument();
    expect(screen.queryByText('José García')).not.toBeInTheDocument();
    expect(screen.queryByText('Alex Rivera')).not.toBeInTheDocument();

    // First-name-only is refused
    const input = screen.getByLabelText(NAME_FORM_PROMPT);
    await user.type(input, 'Jose');
    await user.click(screen.getByTestId('leadership-claim-submit'));
    expect(screen.getByTestId('leadership-name-error')).toHaveTextContent(NAME_MISMATCH_ERROR);

    // Different name is refused
    await user.clear(input);
    await user.type(input, 'Alex Rivera');
    await user.click(screen.getByTestId('leadership-claim-submit'));
    expect(screen.getByTestId('leadership-name-error')).toHaveTextContent(NAME_MISMATCH_ERROR);

    // Full name ignoring case/accents/extra spaces/punctuation is accepted
    await user.clear(input);
    await user.type(input, '  JOSE   garcia! ');
    await user.click(screen.getByTestId('leadership-claim-submit'));

    // Phone B is now the active leader page, and Leader tag moved to José García
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument());
    expect(screen.queryByTestId('leadership-name-form')).not.toBeInTheDocument();
    const memberItems = screen.getAllByRole('listitem');
    expect(memberItems[0]).toHaveTextContent('José García');
    expect(memberItems[0]).toHaveTextContent('Leader');
    expect(memberItems[1]).toHaveTextContent('Alex Rivera');
    expect(memberItems[1]).not.toHaveTextContent('Leader');

    // DB has current set and transfer removed
    const stored = await db.get<TeamLeadership>('events/' + EVENT_ID + '/leadership/t1');
    expect(stored?.current?.guestId).toBe('g2');
    expect(stored?.transfer ?? null).toBeNull();

    // Host page rows, CSV export, and Ready checks all reflect the new effective leader
    const teams = await db.get<Record<string, Team>>('events/' + EVENT_ID + '/teams');
    const guests = await db.get<Record<string, Guest>>('events/' + EVENT_ID + '/guests');
    const leadershipMap = await db.get<Record<string, TeamLeadership>>('events/' + EVENT_ID + '/leadership');
    const rows = buildTeamRows(teams, guests, {}, [], leadershipMap);
    const blueRow = rows.find((r) => r.id === 't1')!;
    expect(blueRow.leaderName).toBe('José García');
    expect(buildTeamsCsv(rows)).toContain('José García');
    const snap = await loadReadySnapshot(db, EVENT_ID);
    expect(checkTeamLeaders(snap).level).toBe('green');

    // Switch back to Phone A's localStorage -> Phone A is now view-only!
    phoneB.unmount();
    window.localStorage.clear();
    window.localStorage.setItem(joinedStorageKey(EVENT_ID, 't1'), '1');
    window.localStorage.setItem(passedAtStorageKey(EVENT_ID, 't1'), phoneAPassedAt!);

    renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('leadership-passed-notice')).toBeInTheDocument());
    expect(screen.getByTestId('leadership-passed-notice')).toHaveTextContent(
      'You passed leadership to José García',
    );
    expect(screen.getByText(/Another phone is now the leader phone of/)).toBeInTheDocument();
    expect(screen.queryByTestId('team-score')).not.toBeInTheDocument();
    expect(screen.queryByTestId('team-rank')).not.toBeInTheDocument();
    expect(screen.queryByText('Team members')).not.toBeInTheDocument();
    // Cannot answer in games
    expect(screen.queryByRole('heading', { name: 'Games' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('pass-leadership-btn')).not.toBeInTheDocument();
  });

  it('supports passing leadership back, Cancel, and the 10-minute expiry limit', async () => {
    let clock = 1_000_000;
    const db = new MemoryDb();
    db.now = () => clock;
    await seedTeam(db);
    const user = userEvent.setup();

    // Start and cancel a pass
    const first = renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('pass-leadership-btn')).toBeInTheDocument());
    await user.click(screen.getByTestId('pass-leadership-btn'));
    await user.click(screen.getByLabelText('José García'));
    await user.click(screen.getByTestId('leadership-confirm-btn'));
    await waitFor(() => expect(screen.getByTestId('leadership-cancel-btn')).toBeInTheDocument());
    await user.click(screen.getByTestId('leadership-cancel-btn'));
    await waitFor(() => expect(screen.getByTestId('pass-leadership-btn')).toBeInTheDocument());
    expect(await db.get('events/' + EVENT_ID + '/leadership/t1/transfer')).toBeNull();

    // Start a pass, let 10 minutes elapse -> expired, new phone sees normal page (not name form)
    await user.click(screen.getByTestId('pass-leadership-btn'));
    await user.click(screen.getByLabelText('José García'));
    await user.click(screen.getByTestId('leadership-confirm-btn'));
    await waitFor(() => expect(screen.getByTestId('leadership-qr-panel')).toBeInTheDocument());
    first.unmount();

    clock += LEADERSHIP_TRANSFER_TTL_MS + 1;
    window.localStorage.clear();
    const afterExpiry = renderTeamPage(db);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument());
    expect(screen.queryByTestId('leadership-name-form')).not.toBeInTheDocument();
    afterExpiry.unmount();

    // Pass back: suppose g2 is current leader from pass at t=100, and g2 starts a pass back to g1
    const pass1At = clock;
    await db.set('events/' + EVENT_ID + '/leadership/t1', {
      current: { guestId: 'g2', at: pass1At },
      transfer: { toGuestId: 'g1', at: pass1At + 5_000 },
    });
    // Phone A was view-only from pass1At -> sees the name form!
    window.localStorage.clear();
    window.localStorage.setItem(joinedStorageKey(EVENT_ID, 't1'), '1');
    window.localStorage.setItem(passedAtStorageKey(EVENT_ID, 't1'), String(pass1At));

    renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('team-signed-out')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: "Type the current leader's full name" }));
    await user.type(screen.getByLabelText(NAME_FORM_PROMPT), 'Alex Rivera');
    await user.click(screen.getByRole('button', { name: 'Become team leader' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Games' })).toBeInTheDocument());
    const stored = await db.get<TeamLeadership>('events/' + EVENT_ID + '/leadership/t1');
    expect(stored?.current?.guestId).toBe('g1');
    expect(stored?.transfer ?? null).toBeNull();
  });

  it('check-in Make leader overrides a pass and keeps the old phone signed out; moving/removing cancels pending pass', async () => {
    const db = new MemoryDb();
    await seedTeam(db);
    const passAt = db.now();

    // Simulate an accepted pass to g2 and Phone A marked view-only
    await db.set('events/' + EVENT_ID + '/leadership/t1', {
      current: { guestId: 'g2', at: passAt },
    });
    window.localStorage.setItem(joinedStorageKey(EVENT_ID, 't1'), '1');
    window.localStorage.setItem(passedAtStorageKey(EVENT_ID, 't1'), String(passAt));

    renderTeamPage(db);
    await waitFor(() => expect(screen.getByTestId('leadership-passed-notice')).toBeInTheDocument());

    // The packet belongs to the team: a pass, and every change of leader below, keeps it.
    await db.update('events/' + EVENT_ID + '/teams/t1', { teamNumber: 4, packetNumber: 9 });
    await waitFor(async () =>
      expect((await db.get<Team>('events/' + EVENT_ID + '/teams/t1'))?.packetNumber).toBe(9),
    );

    // Check-in clicks Make leader (swapLeader / setLeader) -> clears leadership/t1 -> Phone A stays signed out.
    await swapLeader(db, 't1', 'g2');
    expect(await db.get('events/' + EVENT_ID + '/leadership/t1')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('leadership-passed-notice')).not.toBeInTheDocument());
    expect(screen.getByTestId('team-signed-out')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Games' })).not.toBeInTheDocument();

    // setLeader also clears a pending pass
    await db.set('events/' + EVENT_ID + '/leadership/t1/transfer', { toGuestId: 'g1', at: db.now() });
    await setLeader(db, 't1', 'g2');
    expect(await db.get('events/' + EVENT_ID + '/leadership/t1')).toBeNull();

    expect(await db.get('events/' + EVENT_ID + '/teams/t1')).toMatchObject({ teamNumber: 4, packetNumber: 9 });

    // Moving the chosen guest cancels the pending pass
    await db.set('events/' + EVENT_ID + '/leadership/t1/transfer', { toGuestId: 'g1', at: db.now() });
    await moveGuest(db, 'g1', 't2');
    expect(await db.get('events/' + EVENT_ID + '/leadership/t1/transfer')).toBeNull();

    // Removing the chosen guest cancels the pending pass
    await db.set('events/' + EVENT_ID + '/leadership/t2/transfer', { toGuestId: 'g1', at: db.now() });
    await removeGuest(db, 'g1', EVENT_ID);
    expect(await db.get('events/' + EVENT_ID + '/leadership/t2/transfer')).toBeNull();
  });

  it('archives/clears leadership on Start fresh and preserves leadership in backup & restore', async () => {
    const db = new MemoryDb();
    await seedTeam(db);
    const leadershipData = { t1: { current: { guestId: 'g2', at: 12345 } } };
    await db.set('events/' + EVENT_ID + '/leadership', leadershipData);

    // Backup contains leadership
    const snapshot = await db.get<Record<string, unknown>>('events/' + EVENT_ID);
    const backup = buildBackup(snapshot, 20000);
    expect(backup.data.leadership).toEqual(leadershipData);

    // Start fresh archives leadership and clears live leadership
    const reset = await startFresh(db, EVENT_ID, 30000);
    expect(await db.get('events/' + EVENT_ID + '/leadership')).toBeNull();
    expect(await db.get('events/' + reset.archiveEventId + '/leadership')).toEqual(leadershipData);

    // Restore puts leadership back
    await restoreBackup(db, EVENT_ID, backup, 40000);
    expect(await db.get('events/' + EVENT_ID + '/leadership')).toEqual(leadershipData);
  });
});
