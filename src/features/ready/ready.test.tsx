import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { defaultSettings } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import HostPage from '../host';
import ReadyPage from './index';
import {
  checkBoardState,
  checkConnectedLeaders,
  checkConnection,
  checkEmoji,
  checkEventClean,
  checkFamilyFeud,
  evaluateReadyChecks,
  loadReadySnapshot,
  summarizeChecks,
  checkGamesClosed,
  checkSettings,
  checkTeamLeaders,
  checkUnassignedGuests,
  checkVerse,
  checkPackets,
  checkNewPoints,
  checkNewTimers,
  checkComeback,
  type ReadyCheckContext,
  type ReadySnapshot,
} from './readyChecks';

const EVENT = 'ready-test-event';
const base = 'events/' + EVENT;
const BASE_NOW = Date.UTC(2026, 11, 31, 20, 0, 0);

function goodSnapshot(): ReadySnapshot {
  const settings = defaultSettings();
  settings.name = 'Sample Game Night';
  return {
    settings,
    teams: null,
    guests: null,
    scoreLog: null,
    submissions: null,
    games: {
      emoji: { status: 'closed' },
      verse: { status: 'closed' },
      'family-feud': { status: 'closed' },
    },
    display: { boardHidden: false, boardTopN: 10, screen: 'automatic' },
    presence: null,
    content: {
      bonus: {
        questions: Array.from({ length: 20 }, (_, i) => ({
          id: 'bq' + i,
          question: 'Sample bonus question ' + i,
          choices: { A: 'Sample A', B: 'Sample B', C: 'Sample C', D: 'Sample D' },
          answer: 'A',
        })),
      },
      emoji: [
        {
          id: 'eq1',
          level: 'easy',
          emojis: 'SAMPLE_EMOJIS_1',
          options: {
            A: 'Sample Opt A',
            B: 'Sample Opt B',
            C: 'Sample Opt C',
            D: 'Sample Opt D',
          },
          answer: 'B',
          reference: 'Sample 1:1',
          selected: true,
        },
        {
          id: 'eq2',
          level: 'medium',
          emojis: 'SAMPLE_EMOJIS_2',
          options: {
            A: 'Alpha Opt',
            B: 'Beta Opt',
            C: 'Gamma Opt',
            D: 'Delta Opt',
          },
          answer: 'A',
          reference: 'Sample 2:2',
          selected: false,
        },
      ],
      feud: {
        fq1: {
          text: 'Sample Feud Q1',
          order: 1,
          ready: true,
          multiplier: 1,
          wordList: 'sample-list',
          answers: [
            { text: 'Alpha Answer', aliases: ['Alpha Alias'], points: 30 },
            { text: 'Beta Answer', aliases: ['Beta Alias'], points: 20 },
          ],
          offBoard: ['Gamma Word'],
        },
      },
      verse: Array.from({ length: 10 }, (_, i) => ({
        number: i + 1,
        book: 'Ruth',
        chapter: 1,
        verse: i + 1,
        text: 'Fake verse text for testing only ' + (i + 1),
      })),
    },
    wordLists: {
      verse: { label: 'Bible words', words: ['lorem'] },
      'sample-list': {
        label: 'Sample Words',
        words: ['Alpha Answer', 'Beta Answer', 'Gamma Word'],
      },
    },
  };
}

function goodCtx(overrides: Partial<ReadyCheckContext> = {}): ReadyCheckContext {
  return {
    eventId: EVENT,
    online: true,
    demoMode: false,
    expectedBoard: 'shown',
    now: BASE_NOW,
    ...overrides,
  };
}

describe('readyChecks (unit)', () => {
  it('1. connection: good when online, not demo, and named; bad when offline, demo, or unnamed', () => {
    const snap = goodSnapshot();

    const good = checkConnection(snap, goodCtx());
    expect(good.level).toBe('green');
    expect(good.message).toContain('Sample Game Night');

    const offline = checkConnection(snap, goodCtx({ online: false }));
    expect(offline.level).toBe('red');
    expect(offline.message).toContain('Not connected');

    const demo = checkConnection(snap, goodCtx({ demoMode: true }));
    expect(demo.level).toBe('red');
    expect(demo.message).toContain('DEMO MODE');

    const unnamed = checkConnection(
      { ...snap, settings: { ...snap.settings, name: '   ' } },
      goodCtx(),
    );
    expect(unnamed.level).toBe('yellow');
    expect(unnamed.message).toContain('no event name');
  });

  it('2. clean event: green when empty; yellow linking to Start fresh when leftover data exists', () => {
    const clean = checkEventClean(goodSnapshot());
    expect(clean.level).toBe('green');

    const dirty = checkEventClean({
      ...goodSnapshot(),
      teams: {
        t1: { color: 'blue', number: 1, name: 'Blue', code: 'ABC123', leaderGuestId: 'g1', createdAt: 1 },
      },
      guests: {
        g1: { fullName: 'Sample Guest', teamId: 't1', isLeader: true, checkedInAt: 1 },
      },
      scoreLog: {
        s1: {
          teamId: 't1',
          points: 5,
          categoryId: 'games',
          activityId: 'emoji-easy',
          reason: 'test',
          at: 1,
          byRole: 'host',
          undone: false,
          undoOf: null,
        },
      },
      submissions: {
        emoji: { eq1: { t1: { choice: 'A', at: 1 } } },
        verse: { t1: { book: 'Ruth', chapter: 1, verse: 1, text: 'fake', at: 1 } },
      },
    });
    expect(dirty.level).toBe('yellow');
    expect(dirty.fixTo).toBe('/settings/event');
    expect(dirty.fixLabel).toBe('Start fresh');
    expect(dirty.message).toContain('1 guest');
    expect(dirty.message).toContain('1 team');
    expect(dirty.message).toContain('1 score');
    expect(dirty.message).toContain('2 answers');
  });

  it('2b. clean event: reports early arrival that is still closed after an old reset (#218)', () => {
    const check = checkEventClean({ ...goodSnapshot(), earlyArrival: { closedAt: 1, done: true } });
    expect(check.level).toBe('yellow');
    expect(check.message).toContain('early arrival already closed');
    expect(check.fixTo).toBe('/settings/event');
  });

  it('2c. the snapshot reads the early arrival record (#218)', async () => {
    const db = createMemoryDb();
    expect(checkEventClean(await loadReadySnapshot(db, EVENT)).level).toBe('green');
    await db.set(base + '/earlyArrival', { closedAt: 1 });
    expect(checkEventClean(await loadReadySnapshot(db, EVENT)).level).toBe('yellow');
  });

  it('3. settings: green when colors, team size and timers are set; red when any is missing', () => {
    const good = checkSettings(goodSnapshot());
    expect(good.level).toBe('green');

    const bad = checkSettings({
      ...goodSnapshot(),
      settings: {
        ...goodSnapshot().settings,
        teamColors: [],
        teamSize: 0,
        timers: { timers: [{ id: 'emoji', name: 'Emoji', seconds: 0 }] },
      },
    });
    expect(bad.level).toBe('red');
    expect(bad.fixTo).toBe('/settings');
    expect(bad.message).toContain('team colors');
    expect(bad.message).toContain('team size');
    expect(bad.message).toContain('timers');
  });

  it('4a. emoji: green with valid selected questions; red when none selected or missing options/answer', () => {
    const good = checkEmoji(goodSnapshot());
    expect(good.level).toBe('green');
    expect(good.message).toContain('1 selected emoji question');

    const noneSelected = checkEmoji({
      ...goodSnapshot(),
      content: { ...goodSnapshot().content, emoji: [] },
    });
    expect(noneSelected.level).toBe('red');
    expect(noneSelected.fixTo).toBe('/host/questions');

    const broken = checkEmoji({
      ...goodSnapshot(),
      content: {
        ...goodSnapshot().content,
        emoji: [
          {
            id: 'eq-bad',
            level: 'easy',
            emojis: 'BAD_EMOJI',
            options: { A: 'Opt A', B: '', C: 'Opt C', D: 'Opt D' },
            answer: 'A',
            reference: 'Ref',
            selected: true,
          },
        ],
      },
    });
    expect(broken.level).toBe('red');
    expect(broken.message).toContain('1 is missing four options or an answer');
  });

  it('4b. family feud: green when ready, all answers have points, word lists exist and match; red on each bad case', () => {
    const good = checkFamilyFeud(goodSnapshot());
    expect(good.level).toBe('green');
    expect(good.message).toContain('1 ready Family Feud question');

    const noReady = checkFamilyFeud({
      ...goodSnapshot(),
      content: {
        ...goodSnapshot().content,
        feud: {
          fq1: { text: 'Sample Q', order: 1, ready: false, multiplier: 1, wordList: null, answers: [{ text: 'A', aliases: [], points: 10 }], offBoard: [] },
        },
      },
    });
    expect(noReady.level).toBe('red');

    // Since #86 an answer saved without its own points uses the points-by-rank setting.
    const noOwnPoints = checkFamilyFeud({
      ...goodSnapshot(),
      content: {
        ...goodSnapshot().content,
        feud: {
          fq1: { text: 'Sample Q', order: 1, ready: true, multiplier: 1, wordList: null, answers: [{ text: 'Alpha Answer', aliases: [] }], offBoard: [] },
        },
      },
    });
    expect(noOwnPoints.level).toBe('green');

    const missingList = checkFamilyFeud({
      ...goodSnapshot(),
      wordLists: {},
    });
    expect(missingList.level).toBe('red');
    expect(missingList.message).toContain('1 missing word list');

    const missingBoardAnswer = checkFamilyFeud({
      ...goodSnapshot(),
      wordLists: {
        'sample-list': { label: 'Sample Words', words: ['Alpha Answer'] },
      },
    });
    expect(missingBoardAnswer.level).toBe('red');
    expect(missingBoardAnswer.message).toContain('1 board answer missing from word lists (question 1)');
  });

  it('4b. T92: a word that counts as the answer is enough, and a missing answer names the question', () => {
    const question = (order: number, answer: string, aliases: string[], ready = true) => ({
      text: 'Sample Q' + order, order, ready, multiplier: 1, wordList: 'days', answers: [{ text: answer, aliases, points: 10 }], offBoard: [],
    });
    const check = (feud: Record<string, unknown>) =>
      checkFamilyFeud({
        ...goodSnapshot(),
        content: { feud },
        wordLists: { days: { label: 'Days', words: ['Fakeday', 'Testday'] } },
      });
    const good = question(1, 'Fakeday (Testday)', ['fakeday', 'testday']);
    expect(check({ q1: good }).level).toBe('green');

    const bad = check({ q1: good, q2: question(2, 'Not ready', [], false), q3: question(3, 'Moonrise', []), q4: question(4, 'Harbour', []) });
    expect(bad.level).toBe('red');
    expect(bad.message).toContain('2 board answers missing from word lists (questions 3, 4)');
    expect(bad.message).not.toMatch(/Moonrise|Harbour/);
  });

  it('4b. family feud after #86: a 10-answer question saved without points is green; an answer edited to 0 points is reported', () => {
    const tenAnswers = Array.from({ length: 10 }, (_, i) => ({ text: 'Rank Answer ' + (i + 1), aliases: [] }));
    const rankSaved = checkFamilyFeud({
      ...goodSnapshot(),
      content: {
        ...goodSnapshot().content,
        feud: {
          fq1: { text: 'Sample Q', order: 1, ready: true, multiplier: 1, wordList: null, answers: tenAnswers, offBoard: [] },
        },
      },
    });
    expect(rankSaved.level).toBe('green');
    expect(rankSaved.message).toContain('1 ready Family Feud question');

    const zeroEdited = checkFamilyFeud({
      ...goodSnapshot(),
      content: {
        ...goodSnapshot().content,
        feud: {
          fq1: {
            text: 'Sample Q',
            order: 1,
            ready: true,
            multiplier: 1,
            wordList: null,
            answers: tenAnswers.map((a, i) => (i === 4 ? { ...a, points: 0 } : a)),
            offBoard: [],
          },
        },
      },
    });
    expect(zeroEdited.level).toBe('red');
    expect(zeroEdited.message).toContain('1 answer without points');

    // Custom points by rank: a rank set to 0 points counts as an answer without points.
    const customRank = checkFamilyFeud({
      ...goodSnapshot(),
      rankPoints: [10, 9, 0],
      content: {
        ...goodSnapshot().content,
        feud: {
          fq1: {
            text: 'Sample Q',
            order: 1,
            ready: true,
            multiplier: 1,
            wordList: null,
            answers: [{ text: 'A' }, { text: 'B' }, { text: 'C' }],
            offBoard: [],
          },
        },
      },
    });
    expect(customRank.level).toBe('red');
    expect(customRank.message).toContain('1 answer without points');
  });

  it('6. before check-in starts: "During the event" lines are neutral and do not count as green', () => {
    const snap = goodSnapshot();
    expect(checkTeamLeaders(snap).level).toBe('neutral');
    expect(checkTeamLeaders(snap).message).toContain('Not started');
    expect(checkConnectedLeaders(snap, BASE_NOW).level).toBe('neutral');
    expect(checkConnectedLeaders(snap, BASE_NOW).message).toContain('Not started');
    expect(checkUnassignedGuests(snap).level).toBe('neutral');
    expect(checkUnassignedGuests(snap).message).toContain('Not started');

    const checks = evaluateReadyChecks(snap, goodCtx());
    expect(checks).toHaveLength(18);
    expect(checks.filter((c) => c.section === 'live').every((c) => c.level === 'neutral')).toBe(true);
    expect(summarizeChecks(checks)).toEqual({ green: 14, yellow: 0, red: 0 });
  });

  it('4c. verse: green with 10 verses, also without a word list; red when missing or not 10', () => {
    const good = checkVerse(goodSnapshot());
    expect(good.level).toBe('green');

    const missing = checkVerse({
      ...goodSnapshot(),
      content: { ...goodSnapshot().content, verse: null },
    });
    expect(missing.level).toBe('red');
    expect(missing.fixTo).toBe('/host/questions');

    const noWords = checkVerse({ ...goodSnapshot(), wordLists: null });
    expect(noWords.level).toBe('green');
  });

  it('5a. games closed: green when all closed; red when any game is open or locked', () => {
    const good = checkGamesClosed(goodSnapshot());
    expect(good.level).toBe('green');

    const bad = checkGamesClosed({
      ...goodSnapshot(),
      games: {
        emoji: { status: { status: 'locked', state: 'open' } },
        verse: { status: 'open' },
      },
    });
    expect(bad.level).toBe('red');
    expect(bad.fixTo).toBe('/host');
    expect(bad.message).toContain('Emoji Bible Puzzles');
    expect(bad.message).toContain('Unscramble the verse');
  });

  it('5b. board state: green when matching expected state; yellow when different', () => {
    const snapShown = goodSnapshot();
    const snapHidden = { ...goodSnapshot(), display: { boardHidden: true, boardTopN: 10 } };

    expect(checkBoardState(snapShown, 'shown').level).toBe('green');
    expect(checkBoardState(snapHidden, 'hidden').level).toBe('green');

    const hiddenUnexpected = checkBoardState(snapHidden, 'shown');
    expect(hiddenUnexpected.level).toBe('yellow');
    expect(hiddenUnexpected.fixTo).toBe('/host');

    const shownUnexpected = checkBoardState(snapShown, 'hidden');
    expect(shownUnexpected.level).toBe('yellow');
    expect(shownUnexpected.fixTo).toBe('/host');
  });

  it('6a. team leaders: green when all teams have a leader; red when a team lacks one', () => {
    const snap = goodSnapshot();
    const teams = {
      t1: { color: 'blue', number: 1, name: 'Blue', code: 'AAA111', leaderGuestId: 'g1', createdAt: 1 },
      t2: { color: 'red', number: 1, name: 'Red', code: 'BBB222', leaderGuestId: null, createdAt: 2 },
    };
    const guestsWithLeaders = {
      g1: { fullName: 'Leader One', teamId: 't1', isLeader: true, checkedInAt: 1 },
      g2: { fullName: 'Leader Two', teamId: 't2', isLeader: true, checkedInAt: 2 },
    };
    expect(checkTeamLeaders({ ...snap, teams, guests: guestsWithLeaders }).level).toBe('green');

    const guestsMissingLeader = {
      g1: { fullName: 'Leader One', teamId: 't1', isLeader: true, checkedInAt: 1 },
      g2: { fullName: 'Member Two', teamId: 't2', isLeader: false, checkedInAt: 2 },
    };
    const bad = checkTeamLeaders({ ...snap, teams, guests: guestsMissingLeader });
    expect(bad.level).toBe('red');
    expect(bad.fixTo).toBe('/checkin');
    expect(bad.message).toContain('1 of 2 teams');
  });

  it('6b. connected leaders: green when all teams have recent presence; yellow when stale or missing', () => {
    const snap = goodSnapshot();
    const teams = {
      t1: { color: 'blue', number: 1, name: 'Blue', code: 'AAA111', leaderGuestId: 'g1', createdAt: 1 },
      t2: { color: 'red', number: 1, name: 'Red', code: 'BBB222', leaderGuestId: 'g2', createdAt: 2 },
    };

    const good = checkConnectedLeaders(
      { ...snap, teams, presence: { t1: BASE_NOW - 10_000, t2: BASE_NOW - 30_000 } },
      BASE_NOW,
    );
    expect(good.level).toBe('green');

    const bad = checkConnectedLeaders(
      { ...snap, teams, presence: { t1: BASE_NOW - 10_000, t2: BASE_NOW - 120_000 } },
      BASE_NOW,
    );
    expect(bad.level).toBe('yellow');
    expect(bad.fixTo).toBe('/host');
    expect(bad.message).toContain('1 of 2 teams');
  });

  it('6c. unassigned guests: green when all guests belong to valid teams; yellow when any is unassigned', () => {
    const snap = goodSnapshot();
    const teams = {
      t1: { color: 'blue', number: 1, name: 'Blue', code: 'AAA111', leaderGuestId: 'g1', createdAt: 1 },
    };
    const good = checkUnassignedGuests({
      ...snap,
      teams,
      guests: {
        g1: { fullName: 'Sample Guest 1', teamId: 't1', isLeader: true, checkedInAt: 1 },
      },
    });
    expect(good.level).toBe('green');

    const bad = checkUnassignedGuests({
      ...snap,
      teams,
      guests: {
        g1: { fullName: 'Sample Guest 1', teamId: 't1', isLeader: true, checkedInAt: 1 },
        g2: { fullName: 'Sample Guest 2', teamId: '', isLeader: false, checkedInAt: 2 },
        g3: { fullName: 'Sample Guest 3', teamId: 'missing-team', isLeader: false, checkedInAt: 3 },
      },
    });
    expect(bad.level).toBe('yellow');
    expect(bad.fixTo).toBe('/checkin');
    expect(bad.message).toContain('2 guests');
  });
});


  it('T64. 10 verses: red when fewer or more than 10 verses are saved', () => {
    const verses = goodSnapshot().content?.verse as unknown[];
    expect(checkVerse(goodSnapshot()).level).toBe('green');
    expect(checkVerse({ ...goodSnapshot(), content: { ...goodSnapshot().content, verse: verses.slice(0, 9) } }).level).toBe('red');
    expect(checkVerse({ ...goodSnapshot(), content: { ...goodSnapshot().content, verse: verses.slice(0, 9) } }).message).toContain('needs 10 verses');
    expect(checkVerse({ ...goodSnapshot(), content: { ...goodSnapshot().content, verse: [...verses, verses[0]] } }).level).toBe('red');
  });

  it('T64. packet numbers: green when every team with a leader has one, red when one is missing', () => {
    const teams = {
      t1: { color: 'blue', number: 1, teamNumber: 1, name: 'Blue-1', code: 'AAAAAA', leaderGuestId: 'g1', createdAt: 1, packetNumber: 4 },
      t2: { color: 'red', number: 1, teamNumber: 2, name: 'Red-2', code: 'BBBBBB', leaderGuestId: 'g2', createdAt: 2, packetNumber: 9 },
      t3: { color: 'green', number: 1, teamNumber: 3, name: 'Green-3', code: 'CCCCCC', leaderGuestId: null, createdAt: 3 },
    };
    const guests = {
      g1: { fullName: 'Test Guest A', teamId: 't1', isLeader: true, checkedInAt: 1 },
      g2: { fullName: 'Test Guest B', teamId: 't2', isLeader: true, checkedInAt: 2 },
      g3: { fullName: 'Test Guest C', teamId: 't3', isLeader: false, checkedInAt: 3 },
    };
    const snap = { ...goodSnapshot(), teams, guests } as unknown as ReadySnapshot;
    expect(checkPackets(snap).level).toBe('green');
    const missing = checkPackets({ ...snap, teams: { ...teams, t2: { ...teams.t2, packetNumber: null } } } as unknown as ReadySnapshot);
    expect(missing.level).toBe('red');
    expect(missing.message).toContain('Red-2');
    // A team without a leader does not need a packet number.
    expect(checkPackets({ ...snap, teams: { ...teams, t3: { ...teams.t3, packetNumber: null } } } as unknown as ReadySnapshot).level).toBe('green');
    expect(checkPackets(goodSnapshot()).level).toBe('neutral');
  });

  it('T64. new points loaded: green with the new defaults, red with an old point value', () => {
    expect(checkNewPoints(goodSnapshot()).level).toBe('green');
    const old = goodSnapshot();
    const scoring = structuredClone(old.settings!.scoring!);
    for (const c of scoring.categories) for (const a of c.activities) if (a.id === 'verse-correct') a.points = 7;
    const bad = checkNewPoints({ ...old, settings: { ...old.settings, scoring } });
    expect(bad.level).toBe('red');
    expect(bad.message).toContain('not loaded');
    expect(checkNewPoints({ ...goodSnapshot(), rankPoints: [10, 8, 6, 4, 2] }).level).toBe('red');
  });

  it('T64. timers: green with 30 and 60 seconds, red otherwise', () => {
    expect(checkNewTimers(goodSnapshot()).level).toBe('green');
    const bad = checkNewTimers({
      ...goodSnapshot(),
      settings: {
        ...goodSnapshot().settings,
        timers: { timers: [{ id: 'emoji', name: 'Emoji puzzle', seconds: 45 }, { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 }] },
      },
    });
    expect(bad.level).toBe('red');
    expect(bad.message).toContain('45 seconds');
    expect(
      checkNewTimers({
        ...goodSnapshot(),
        settings: { ...goodSnapshot().settings, timers: { timers: [{ id: 'emoji', name: 'Emoji puzzle', seconds: 30 }] } },
      }).level,
    ).toBe('red');
  });

  it('T64. comeback: says whether Comeback questions are on or off', () => {
    const off = checkComeback(goodSnapshot());
    expect(off.level).toBe('green');
    expect(off.message).toContain('off');
    const on = checkComeback({ ...goodSnapshot(), settings: { ...goodSnapshot().settings, comebackQuestions: true } as ReadySnapshot['settings'] });
    expect(on.level).toBe('green');
    expect(on.message).toContain('on:');
  });

describe('ReadyPage (/host/ready)', () => {
  let db: MemoryDb;

  async function seedAllGood(targetDb: MemoryDb) {
    const snap = goodSnapshot();
    await targetDb.set(base + '/settings', snap.settings);
    await targetDb.set(base + '/games', snap.games);
    await targetDb.set(base + '/display', snap.display);
    await targetDb.set(base + '/content', snap.content);
    await targetDb.set(base + '/wordLists', snap.wordLists);
  }

  async function unlock(targetDb: MemoryDb) {
    sessionStorage.clear();
    const hash = await hashPin('2468');
    await targetDb.update(base + '/settings', { staffPinHash: hash });
    markUnlocked(hash);
  }

  beforeEach(async () => {
    db = createMemoryDb();
    await seedAllGood(db);
    await unlock(db);
  });

  it('shows all checks green for a clean, fully configured event and supports toggling expected board state', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/host/ready']}>
        <ReadyPage db={db} eventId={EVENT} demoMode={false} />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('ready-check-connection')).toHaveAttribute('data-level', 'green');
    expect(screen.getByTestId('ready-summary-red')).toHaveTextContent('0 issue');
    expect(screen.getByTestId('ready-summary-yellow')).toHaveTextContent('0 warning');
    expect(screen.getByTestId('ready-last-checked')).toHaveTextContent(/Last checked:/);
    // Before check-in starts the "During the event" lines are neutral, so only the 13 setup checks count as OK.
    expect(screen.getByTestId('ready-summary-green')).toHaveTextContent('14 OK');
    for (const id of ['team-leaders', 'connected-leaders', 'unassigned-guests']) {
      const row = screen.getByTestId('ready-check-' + id);
      expect(row).toHaveAttribute('data-level', 'neutral');
      expect(row).toHaveTextContent('Not started');
    }

    // Toggle expected board state to Hidden -> board check turns yellow
    const boardRow = screen.getByTestId('ready-check-board');
    expect(boardRow).toHaveAttribute('data-level', 'green');
    await user.click(within(boardRow).getByRole('button', { name: 'Hidden' }));
    expect(boardRow).toHaveAttribute('data-level', 'yellow');
    expect(boardRow).toHaveTextContent('expect it hidden');
  });

  it('re-runs checks and updates last checked time when clicking "Check again"', async () => {
    const user = userEvent.setup();
    let currentNow = BASE_NOW;
    const clockedDb = Object.assign(Object.create(Object.getPrototypeOf(db)), db, {
      now: () => currentNow,
    }) as MemoryDb;

    render(
      <MemoryRouter initialEntries={['/host/ready']}>
        <ReadyPage db={clockedDb} eventId={EVENT} demoMode={false} />
      </MemoryRouter>,
    );

    await screen.findByTestId('ready-check-verse');
    expect(screen.getByTestId('ready-check-verse')).toHaveAttribute('data-level', 'green');
    const firstTimeText = screen.getByTestId('ready-last-checked').textContent;

    // Remove the verse and advance the clock by 65 seconds
    await db.set(base + '/content/verse', null);
    currentNow += 65_000;

    await user.click(screen.getByRole('button', { name: 'Check again' }));

    await waitFor(() => {
      expect(screen.getByTestId('ready-check-verse')).toHaveAttribute('data-level', 'red');
    });
    expect(screen.getByTestId('ready-last-checked').textContent).not.toBe(firstTimeText);
  });

  it('never displays any question, answer, option, word list word, or verse text on the page (good or bad state)', async () => {
    const secretStrings = [
      'SECRET_EMOJI_PROMPT_XYZ',
      'SECRET_EMOJI_OPTION_A',
      'SECRET_EMOJI_OPTION_B',
      'SECRET_EMOJI_OPTION_C',
      'SECRET_EMOJI_OPTION_D',
      'SECRET_EMOJI_REF_99',
      'SECRET_FEUD_QUESTION_XYZ',
      'SECRET_FEUD_BOARD_ANSWER_1',
      'SECRET_FEUD_BOARD_ANSWER_2',
      'SECRET_FEUD_ALIAS_1',
      'SECRET_FEUD_OFFBOARD_1',
      'SECRET_WORDLIST_ONLY_WORD',
      'Obadiah',
      'SECRET_VERSE_BODY_TEXT',
    ];

    // Put secrets in BOTH valid and broken items (missing option, missing points, missing from word list)
    await db.set(base + '/content', {
      emoji: [
        {
          id: 'eq-secret',
          level: 'easy',
          emojis: 'SECRET_EMOJI_PROMPT_XYZ',
          options: {
            A: 'SECRET_EMOJI_OPTION_A',
            B: 'SECRET_EMOJI_OPTION_B',
            C: 'SECRET_EMOJI_OPTION_C',
            D: '',
          },
          answer: 'A',
          reference: 'SECRET_EMOJI_REF_99',
          selected: true,
        },
        {
          id: 'eq-secret-2',
          level: 'hard',
          emojis: 'SECRET_EMOJI_PROMPT_XYZ',
          options: {
            A: 'SECRET_EMOJI_OPTION_A',
            B: 'SECRET_EMOJI_OPTION_B',
            C: 'SECRET_EMOJI_OPTION_C',
            D: 'SECRET_EMOJI_OPTION_D',
          },
          answer: 'D',
          reference: 'SECRET_EMOJI_REF_99',
          selected: true,
        },
      ],
      feud: {
        'fq-secret': {
          text: 'SECRET_FEUD_QUESTION_XYZ',
          order: 1,
          ready: true,
          multiplier: 1,
          wordList: 'secret-list',
          answers: [
            { text: 'SECRET_FEUD_BOARD_ANSWER_1', aliases: ['SECRET_FEUD_ALIAS_1'], points: 25 },
            { text: 'SECRET_FEUD_BOARD_ANSWER_2', aliases: [] },
          ],
          offBoard: ['SECRET_FEUD_OFFBOARD_1'],
        },
      },
      verse: Array.from({ length: 10 }, (_, i) => ({ number: i + 1, book: 'Obadiah', chapter: 1, verse: i + 1, text: 'SECRET_VERSE_BODY_TEXT more' })),
    });
    await db.set(base + '/wordLists', {
      verse: { label: 'Bible words', words: ['lorem'] },
      'secret-list': {
        label: 'Secret List',
        words: ['SECRET_FEUD_BOARD_ANSWER_1', 'SECRET_WORDLIST_ONLY_WORD'],
      },
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/host/ready']}>
        <ReadyPage db={db} eventId={EVENT} demoMode={false} />
      </MemoryRouter>,
    );

    await screen.findByTestId('ready-check-family-feud');
    expect(screen.getByTestId('ready-check-emoji')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('ready-check-family-feud')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('ready-check-verse')).toHaveAttribute('data-level', 'green');

    const renderedText = container.textContent ?? '';
    const renderedHtml = container.innerHTML;
    for (const secret of secretStrings) {
      expect(renderedText).not.toContain(secret);
      expect(renderedHtml).not.toContain(secret);
    }
  });

  it('is linked from the top of the /host page', async () => {
    render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );

    const link = await screen.findByRole('link', { name: 'Ready for tonight' });
    expect(link).toHaveAttribute('href', '/host/ready');
  });

  it('T64. the ready page shows each new check in green and in red', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/host/ready']}>
        <ReadyPage db={db} eventId={EVENT} demoMode={false} />
      </MemoryRouter>,
    );
    for (const id of ['verse', 'new-points', 'new-timers', 'comeback', 'timer-sound']) {
      expect(await screen.findByTestId('ready-check-' + id)).toHaveAttribute('data-level', 'green');
    }
    expect(screen.getByTestId('ready-check-comeback')).toHaveTextContent('Comeback questions are off');
    expect(screen.getByTestId('ready-check-timer-sound')).toHaveTextContent('The timer sound is on.');
    expect(screen.getByTestId('ready-check-packets')).toHaveAttribute('data-level', 'neutral');

    // Make each new setup check red.
    const verses = goodSnapshot().content?.verse as unknown[];
    await db.set(base + '/content/verse', verses.slice(0, 8));
    await db.set(base + '/settings/timers/timers', [
      { id: 'emoji', name: 'Emoji puzzle', seconds: 45 },
      { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
    ]);
    await db.set(base + '/settings/speedBonus', [5, 2, 1]);
    await db.set(base + '/settings/comebackQuestions', true);
    await db.set(base + '/teams', {
      t1: { color: 'blue', number: 1, teamNumber: 1, name: 'Blue-1', code: 'AAAAAA', leaderGuestId: 'g1', createdAt: 1 },
    });
    await db.set(base + '/guests', { g1: { fullName: 'Test Guest A', teamId: 't1', isLeader: true, checkedInAt: 1 } });
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => {
      expect(screen.getByTestId('ready-check-verse')).toHaveAttribute('data-level', 'red');
    });
    expect(screen.getByTestId('ready-check-new-timers')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('ready-check-new-points')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('ready-check-packets')).toHaveAttribute('data-level', 'red');
    expect(screen.getByTestId('ready-check-comeback')).toHaveTextContent('Comeback questions are on');

    // Packets green once the team with a leader has a packet number, and the other checks green again.
    await db.update(base + '/teams/t1', { packetNumber: 3 });
    await db.set(base + '/content/verse', verses);
    await db.set(base + '/settings/speedBonus', [3, 2, 1]);
    await db.set(base + '/settings/timers/timers', [
      { id: 'emoji', name: 'Emoji puzzle', seconds: 30 },
      { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
    ]);
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => {
      expect(screen.getByTestId('ready-check-packets')).toHaveAttribute('data-level', 'green');
    });
    for (const id of ['verse', 'new-points', 'new-timers']) {
      expect(screen.getByTestId('ready-check-' + id)).toHaveAttribute('data-level', 'green');
    }
  });
});
