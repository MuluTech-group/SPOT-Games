import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { EVENT_ID } from '../../lib/db/event';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { computeTotals } from '../../lib/domain/score';
import { hashPin, markUnlocked } from '../auth/pin';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { FAKE_EMOJI_QUESTIONS } from '../emoji-host/emojiData';
import { openQuestion as openEmoji, revealQuestion as revealEmoji } from '../emoji-host/emojiGame';
import { FAKE_FEUD_QUESTIONS, feudSubmissionsPath, scoreEntryId, type FeudSubmission } from '../family-feud-host/feudData';
import {
  nextQuestion as nextFeud,
  openQuestion as openFeud,
  revealQuestion as revealFeud,
  scoreIfDue,
} from '../family-feud-host/feudGame';
import {
  FAKE_VERSE,
  approveSubmission,
  listSubmissions,
  verseTeamSubmissionsPath,
  type VerseSubmission,
  rejectSubmission,
  saveVerseContent,
  setVerseStatus,
  verseSubmissionsPath,
  type SubmissionMap,
} from '../verse-panel/verseData';
import { startFresh } from '../event-tools/eventToolsData';
import HostPage from '../host';
import RehearsalPage from './index';
import { isRehearsalAllowed } from './rehearsalGuard';
import { addPretendTeams, findPretendTeamIds, PRETEND_NAME_PREFIX } from './pretendTeams';
import { PlayAlong, makeFeudBoxes } from './playAlong';

// addGuest/setLeader write under the configured event id, so tests use it.
const EVENT = EVENT_ID;
const base = 'events/' + EVENT;
const DEV = { eventId: 'dev', isDemoMode: false };

let db: Db;

async function unlock() {
  sessionStorage.clear();
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

beforeEach(async () => {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 0, eventId: EVENT });
  await db.set(base + '/teams', null);
  await db.set(base + '/guests', null);
  await db.set(base + '/scoreLog', null);
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await saveVerseContent(db, FAKE_VERSE, EVENT);
  await unlock();
});

function renderPage(env = DEV, timing = { minDelayMs: 0, maxDelayMs: 50, tickMs: 20 }) {
  return render(
    <MemoryRouter initialEntries={['/host/rehearsal']}>
      <RehearsalPage db={db} eventId={EVENT} env={env} playAlongTiming={timing} />
    </MemoryRouter>,
  );
}

const teamsNow = async () => (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
const guestsNow = async () => (await db.get<Record<string, Guest>>(base + '/guests')) ?? {};
const pretendIds = async () => findPretendTeamIds(await teamsNow(), await guestsNow());

async function addTeamsViaPage(n: number) {
  const user = userEvent.setup();
  const input = await screen.findByLabelText('How many to add (1 to 30)');
  await user.tripleClick(input);
  await user.keyboard(String(n));
  await user.click(screen.getByRole('button', { name: 'Add pretend teams' }));
  await waitFor(() => expect(screen.getByText('Added ' + n + ' pretend team(s).')).toBeInTheDocument(), { timeout: 15000 });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('production guard', () => {
  it('allows dev, test and DEMO MODE only', () => {
    expect(isRehearsalAllowed({ eventId: 'dev', isDemoMode: false })).toBe(true);
    expect(isRehearsalAllowed({ eventId: 'test', isDemoMode: false })).toBe(true);
    expect(isRehearsalAllowed({ eventId: 'nye-2026', isDemoMode: true })).toBe(true);
    for (const id of ['prod', 'spot-2026', 'main', 'nye-2026', '', 'development']) {
      expect(isRehearsalAllowed({ eventId: id, isDemoMode: false })).toBe(false);
    }
  });

  it.each(['prod', 'spot-2026', 'main', 'nye-2026'])('shows "Not available" for %s and writes nothing', async (id) => {
    const before = JSON.stringify(await db.get(base));
    renderPage({ eventId: id, isDemoMode: false });
    expect(await screen.findByText('Not available')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add pretend teams' })).toBeNull();
    expect(screen.queryByTestId('rehearsal-play-along')).toBeNull();
    await sleep(100);
    expect(JSON.stringify(await db.get(base))).toBe(before);
  });

  it('refuses to add teams or play along when not allowed, even if called directly', async () => {
    const prod = { eventId: 'prod', isDemoMode: false };
    const before = JSON.stringify(await db.get(base));
    const r = await addPretendTeams(db, EVENT, 3, { env: prod });
    expect(r.ok).toBe(false);
    const p = new PlayAlong(db, EVENT, { env: prod, minDelayMs: 0, maxDelayMs: 0 });
    p.start();
    expect(p.isRunning).toBe(false);
    await openEmoji(db, EVENT, FAKE_EMOJI_QUESTIONS[0].id);
    await p.step();
    expect(JSON.stringify(await db.get(base + '/teams'))).toBe(JSON.stringify(JSON.parse(before).teams ?? null));
    expect(await db.get(base + '/submissions')).toBeNull();
  });

  it('works in DEMO MODE and on dev/test', async () => {
    renderPage({ eventId: 'nye-2026', isDemoMode: true });
    expect(await screen.findByTestId('rehearsal-page')).toBeInTheDocument();
  });
});

describe('pretend teams', () => {
  it('adds 1 to 30 teams with about 10 "Test Team" members each and a leader', async () => {
    renderPage();
    await addTeamsViaPage(3);
    const teams = await teamsNow();
    const guests = await guestsNow();
    expect(Object.keys(teams)).toHaveLength(3);
    const ids = await pretendIds();
    expect(ids).toHaveLength(3);
    for (const id of ids) {
      const members = Object.values(guests).filter((g) => g.teamId === id);
      expect(members).toHaveLength(10);
      for (const m of members) expect(m.fullName.startsWith(PRETEND_NAME_PREFIX)).toBe(true);
      const leaders = members.filter((m) => m.isLeader);
      expect(leaders).toHaveLength(1);
      expect(teams[id].leaderGuestId).toBeTruthy();
      expect(guests[teams[id].leaderGuestId as string].isLeader).toBe(true);
    }
    expect(screen.getByTestId('rehearsal-team-count')).toHaveTextContent('Pretend teams now: 3');
  });

  it('ignores a double tap while teams are being added', async () => {
    renderPage();
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Add pretend teams' });
    const input = screen.getByLabelText('How many to add (1 to 30)');
    await user.tripleClick(input);
    await user.keyboard('2');
    await user.dblClick(button);
    await waitFor(() => expect(screen.getByText('Added 2 pretend team(s).')).toBeInTheDocument(), { timeout: 15000 });
    await sleep(200);
    expect(Object.keys(await teamsNow())).toHaveLength(2);
  });

  it('does not treat demo teams as pretend teams', async () => {
    await seedDemoEvent(db, { teams: 30, eventId: EVENT });
    expect(await pretendIds()).toHaveLength(0);
  });

  it('links to Start fresh and is linked from the host page', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'Start fresh' });
    expect(link).toHaveAttribute('href', '/settings/event');
    render(
      <MemoryRouter>
        <HostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('link', { name: 'Rehearsal mode' })).toHaveAttribute('href', '/host/rehearsal');
  });

  it('is cleaned up by Start fresh', async () => {
    await addPretendTeams(db, EVENT, 2, { env: DEV });
    await startFresh(db, EVENT);
    expect(await pretendIds()).toHaveLength(0);
  });
});

describe('play along with 30 pretend teams', () => {
  async function setupThirty() {
    renderPage();
    await addTeamsViaPage(30);
    const ids = await pretendIds();
    expect(ids).toHaveLength(30);
    return ids;
  }

  it('runs an emoji question start to finish with only the host pressing buttons', async () => {
    const ids = await setupThirty();
    const user = userEvent.setup();
    // One pretend team has a real leader page connected: it must be skipped.
    const connected = ids[0];
    await db.set(base + '/presence/' + connected, db.now());

    const q = FAKE_EMOJI_QUESTIONS[0];
    await openEmoji(db, EVENT, q.id);
    await user.click(screen.getByTestId('rehearsal-play-along'));

    await waitFor(
      () => expect(screen.getByTestId('rehearsal-line-emoji')).toHaveTextContent('29 of 30 teams answered'),
      { timeout: 10000 },
    );
    await sleep(300);
    const answers = (await db.get<Record<string, { choice: string }>>(base + '/submissions/emoji/' + q.id)) ?? {};
    expect(Object.keys(answers)).toHaveLength(29);
    expect(answers[connected]).toBeUndefined();
    for (const a of Object.values(answers)) expect(['A', 'B', 'C', 'D']).toContain(a.choice);

    // Toggling off and on does not submit again or change answers.
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await sleep(300);
    expect(await db.get(base + '/submissions/emoji/' + q.id)).toEqual(answers);

    const r = await revealEmoji(db, EVENT);
    expect(r.ok).toBe(true);
    await waitFor(() => expect(screen.getByTestId('rehearsal-line-emoji')).toHaveTextContent('Revealed and scored'));
  });

  it('runs a Family Feud question start to finish and scores 30 teams within 5 s of time running out', async () => {
    const ids = await setupThirty();
    const user = userEvent.setup();
    const connected = ids[5];
    await db.set(base + '/presence/' + connected, db.now());
    // Short timer so the test does not wait 90 s.
    await db.update(base + '/settings/timers', { timers: [{ id: 'family-feud', name: 'Family Feud', seconds: 4 }] });

    await openFeud(db, EVENT, 'fake-feud-1');
    const openedAt = db.now();
    await user.click(screen.getByTestId('rehearsal-play-along'));

    await waitFor(
      () => expect(screen.getByTestId('rehearsal-line-feud')).toHaveTextContent('29 of 30 teams answered'),
      { timeout: 3500 },
    );
    const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(EVENT, 'fake-feud-1'))) ?? {};
    expect(subs[connected]).toBeUndefined();
    const all = ids.filter((t) => t !== connected).flatMap((t) => subs[t].boxes);
    for (const t of ids.filter((x) => x !== connected)) {
      expect(subs[t].boxes).toHaveLength(5);
      expect(typeof subs[t].updatedAt).toBe('number');
    }
    expect(all.some((b) => b === '')).toBe(true);

    // Time runs out; the host page scores by itself (scoreIfDue) after the grace.
    const endsAt = openedAt + 4000;
    while (db.now() < endsAt + 3000) await sleep(50);
    await scoreIfDue(db, EVENT);
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    const scoredAtDone = db.now();
    for (const t of ids) expect(log[scoreEntryId('fake-feud-1', t)]).toBeTruthy();
    expect(scoredAtDone - endsAt).toBeLessThan(5000);

    await waitFor(() => expect(screen.getByTestId('rehearsal-line-feud')).toHaveTextContent(/Scored in .* after time ran out/));
    const line = screen.getByTestId('rehearsal-line-feud').textContent ?? '';
    const m = /Scored in ([\d.]+) (ms|s)/.exec(line);
    expect(m).toBeTruthy();
    const ms = m![2] === 's' ? Number(m![1]) * 1000 : Number(m![1]);
    expect(ms).toBeLessThan(5000);

    await revealFeud(db, EVENT);
    await nextFeud(db, EVENT);
  }, 20000);

  it('submits verse answers for pretend teams', async () => {
    const ids = await setupThirty();
    const user = userEvent.setup();
    await setVerseStatus(db, 'open', EVENT);
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await waitFor(
      () => expect(screen.getByTestId('rehearsal-line-verse')).toHaveTextContent('30 of 30 teams answered'),
      { timeout: 10000 },
    );
    let subs = listSubmissions(await db.get<SubmissionMap>(verseSubmissionsPath(EVENT)));
    expect(subs).toHaveLength(30);
    for (const s of subs) {
      expect(ids).toContain(s.teamId);
      expect(s.status).toBe('pending');
      expect(s.reference).toBeTruthy();
      expect(s.text).toBeTruthy();
    }
    // A rejected team does not get a second pretend submission in the same round.
    await rejectSubmission(db, subs[0].id, EVENT);
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await sleep(400);
    subs = listSubmissions(await db.get<SubmissionMap>(verseSubmissionsPath(EVENT)));
    expect(subs).toHaveLength(30);
  });

  it('lets the host approve a pretend team verse and gives that team its points', async () => {
    const ids = await setupThirty();
    const user = userEvent.setup();
    await setVerseStatus(db, 'open', EVENT);
    await user.click(screen.getByTestId('rehearsal-play-along'));
    await waitFor(
      () => expect(screen.getByTestId('rehearsal-line-verse')).toHaveTextContent('30 of 30 teams answered'),
      { timeout: 10000 },
    );
    await user.click(screen.getByTestId('rehearsal-play-along'));

    const subs = listSubmissions(await db.get<SubmissionMap>(verseSubmissionsPath(EVENT)));
    expect(subs).toHaveLength(30);
    const sub = subs[0];
    expect(ids).toContain(sub.teamId);
    // Stored per team: submissions/verse/{teamId}/{submissionId}.
    const stored = await db.get<VerseSubmission>(verseTeamSubmissionsPath(sub.teamId, EVENT) + '/' + sub.id);
    expect(stored).toMatchObject({ teamId: sub.teamId, status: 'pending' });

    const before = computeTotals((await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {})[sub.teamId] ?? 0;
    const result = await approveSubmission(db, sub.id, 10, EVENT);
    expect(result.ok).toBe(true);

    const after = await db.get<VerseSubmission>(verseTeamSubmissionsPath(sub.teamId, EVENT) + '/' + sub.id);
    expect(after).toMatchObject({ status: 'approved', awardedPoints: 10 });
    const log = (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
    const mine = Object.values(log).filter((e) => e.teamId === sub.teamId && e.activityId.startsWith('verse-'));
    expect(mine).toHaveLength(1);
    expect(mine[0].points).toBe(10);
    expect(computeTotals(log)[sub.teamId]).toBe(before + 10);
  });
});

describe('feud boxes', () => {
  it('mixes right answers, misspellings, wrong answers and blanks', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const answers = ['Fake apple', 'Fake banana', 'Fake cherry', 'Fake date', 'Fake elderberry'];
    const boxes = Array.from({ length: 30 }, () => makeFeudBoxes(5, answers, ['Fake kiwi'], random)).flat();
    expect(boxes.some((b) => answers.includes(b))).toBe(true);
    expect(boxes.some((b) => b === '')).toBe(true);
    expect(boxes.some((b) => b.startsWith('Test wrong') || b === 'Test nonsense' || b === 'Fake kiwi')).toBe(true);
    expect(boxes.some((b) => b && !answers.includes(b) && b.toLowerCase().includes('fake') && b !== 'Fake kiwi')).toBe(true);
  });
});
