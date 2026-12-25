import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db, DbListener } from '../../lib/db/types';
import { db as appDb, EVENT_ID as APP_EVENT_ID } from '../../lib/db';
import { seedDemoEvent } from '../../lib/domain/seed';
import { setSimplePoints } from '../../test/simplePoints';
import { undoScore } from '../../lib/domain/score';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import GameArea from '../team-page/GameArea';
import { gamePanels } from '../team-page/gamePanels';
import { FAKE_FEUD_QUESTIONS, feudGamePath, feudSubmissionPath, feudSubmissionsPath, phaseOf, type FeudSubmission } from './feudData';
import {
  countAs,
  groupNotMatched,
  lockQuestion,
  nextQuestion,
  openQuestion,
  pressMainButton,
  selectQuestion,
  revealAnswer,
  revealQuestion,
} from './feudGame';
import FamilyFeudHostPage from './index';
import FamilyFeudPanel from '../family-feud-panel';

const EVENT = 'feud-test';
const base = 'events/' + EVENT;
const Q1 = 'fake-feud-1';
const Q2 = 'fake-feud-2';

let db: Db;
let teamIds: string[];

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 30, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
  await db.set(base + '/scoreLog', null);
  window.localStorage.clear();
}

async function log(): Promise<Record<string, ScoreEntry>> {
  return (await db.get<Record<string, ScoreEntry>>(base + '/scoreLog')) ?? {};
}

function activeFeud(l: Record<string, ScoreEntry>) {
  return Object.entries(l).filter(([, e]) => !e.undone && !e.undoOf && e.activityId === 'family-feud');
}

async function submit(questionId: string, teamId: string, boxes: string[]) {
  await db.set(feudSubmissionPath(EVENT, questionId, teamId), { boxes, updatedAt: db.now() });
}

beforeEach(setup);

describe('Family Feud scoring', () => {
  it('scores by the answer rank, not by the box position', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['', '', '', '', 'Fake apple']);
    await submit(Q1, teamIds[1], ['Fake elderberry', '', '', '', '']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    const l = await log();
    expect(l['feud-' + Q1 + '-' + teamIds[0]].points).toBe(10);
    expect(l['feud-' + Q1 + '-' + teamIds[1]].points).toBe(6);
    const sub = await db.get<{ result: { rows: { rank: number | null }[] } }>(feudSubmissionPath(EVENT, Q1, teamIds[0]));
    expect(sub?.result.rows[4].rank).toBe(1);
  });

  it('applies the question multiplier and edited points by rank', async () => {
    await db.set(base + '/settings/feudRankPoints', [20, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    await openQuestion(db, EVENT, Q2, 1000);
    await submit(Q2, teamIds[0], ['Fake animal 1']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    expect((await log())['feud-' + Q2 + '-' + teamIds[0]].points).toBe(40);
  });

  it('shows as many boxes as the question has answers', async () => {
    await openQuestion(db, EVENT, Q2, 1000);
    const state = await db.get<{ boxCount: number }>(feudGamePath(EVENT));
    expect(state?.boxCount).toBe(8);
  });

  it('does not score 30 teams at time up, and scores all 30 within 1 second on final reveal', async () => {
    const start = db.now() - 95_000;
    await openQuestion(db, EVENT, Q1, start);
    for (const t of teamIds) await submit(Q1, t, ['Fake banana']);
    // Time is already up (endsAt < now), yet no points or results exist before reveal
    expect(activeFeud(await log())).toHaveLength(0);
    const t0 = Date.now();
    await revealQuestion(db, EVENT, db.now());
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(activeFeud(await log())).toHaveLength(30);
    expect(activeFeud(await log()).every(([, e]) => e.points === 9 && e.categoryId === 'games')).toBe(true);
  });

  it('scores a team that never pressed anything from its saved answers', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    // Autosaved text only; there is no submit button.
    await submit(Q1, teamIds[2], ['Fake cherry']);
    // At time up (1000 + 90_000), no points are written until the host reveals all answers.
    expect(await log()).toEqual({});
    await revealQuestion(db, EVENT, 1000 + 90_000 + 3000);
    expect((await log())['feud-' + Q1 + '-' + teamIds[2]].points).toBe(8);
    // Teams with nothing saved get a zero entry.
    expect((await log())['feud-' + Q1 + '-' + teamIds[3]].points).toBe(0);
  });

  it('does not double points when scored twice or from two host devices', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    await Promise.all([revealQuestion(db, EVENT, 2000), revealQuestion(db, EVENT, 2000)]);
    await revealQuestion(db, EVENT, 2500);
    const mine = Object.keys(await log()).filter((id) => id.includes(teamIds[0]));
    expect(mine).toEqual(['feud-' + Q1 + '-' + teamIds[0]]);
    expect(activeFeud(await log())).toHaveLength(30);
  });

  it('keeps an entry undone from the score log undone', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    await undoScore(db, 'feud-' + Q1 + '-' + teamIds[0], { eventId: EVENT });
    await db.update(feudGamePath(EVENT), { status: { status: 'locked', state: 'open' }, board: null });
    await revealQuestion(db, EVENT, 3000);
    expect((await log())['feud-' + Q1 + '-' + teamIds[0]].undone).toBe(true);
  });

  it('"Count as..." adds an alias and rescores all teams once', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake kiwi']);
    await submit(Q1, teamIds[1], ['fake kiwi']);
    await submit(Q1, teamIds[2], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    expect((await log())['feud-' + Q1 + '-' + teamIds[0]].points).toBe(0);

    const r = await countAs(db, EVENT, Q1, 'Fake kiwi', 2, 3000);
    expect(r.ok).toBe(true);
    let l = await log();
    expect(l['feud-' + Q1 + '-' + teamIds[0]].undone).toBe(true);
    const active = activeFeud(l);
    expect(active).toHaveLength(30);
    const points = (team: string) => active.find(([, e]) => e.teamId === team)?.[1].points;
    expect(points(teamIds[0])).toBe(9);
    expect(points(teamIds[1])).toBe(9);
    expect(points(teamIds[2])).toBe(10);
    // Only the two changed teams were rewritten.
    expect(r.scoredTeams).toBe(2);

    await countAs(db, EVENT, Q1, 'Fake kiwi', 2, 4000);
    l = await log();
    expect(activeFeud(l)).toHaveLength(30);
    const q = await db.get<{ answers: { aliases: string[] }[] }>(base + '/content/feud/' + Q1);
    expect(q?.answers[1].aliases).toEqual(['Fake kiwi']);
  });

  it('keeps answers and aliases out of the public state before the reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    const full = (await db.get<Record<string, unknown>>(feudGamePath(EVENT))) ?? {};
    expect(full).not.toHaveProperty('submissions');
    const pub = full;
    const text = JSON.stringify(pub);
    for (const secret of ['Fake apple', 'apple fake', 'Fake banana', 'Fake kiwi', 'aliases', 'answers']) {
      expect(text).not.toContain(secret);
    }
    const state = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(state).sort()).toEqual(
      expect.arrayContaining(['status', 'questionId', 'questionText', 'boxCount', 'wordList', 'endsAt']),
    );
  });

  it('moves through Open, Lock, Reveal and Next with one main button flow', async () => {
    expect((await openQuestion(db, EVENT, Q1, 1000)).ok).toBe(true);
    expect((await lockQuestion(db, EVENT, 2000)).ok).toBe(true);
    expect((await revealQuestion(db, EVENT, 3000)).ok).toBe(true);
    expect((await nextQuestion(db, EVENT)).ok).toBe(true);
    const s = await db.get<{ questionId: string; status: string }>(feudGamePath(EVENT));
    expect(s?.questionId).toBe(Q2);
    expect(s?.status).toEqual({ status: 'shown', state: 'open' });
  });
});

describe('Family Feud leader panel', () => {
  // GameArea renders panels without a db prop, so the panel uses the app-wide db.
  let ids: string[] = [];
  const appBase = 'events/' + APP_EVENT_ID;
  beforeEach(async () => {
    await appDb.set('events', null);
    await seedDemoEvent(appDb, { teams: 3, eventId: APP_EVENT_ID });
    await setSimplePoints(appDb, APP_EVENT_ID);
    ids = Object.keys((await appDb.get<Record<string, unknown>>(appBase + '/teams')) ?? {}).sort();
    await appDb.set(appBase + '/content/feud', FAKE_FEUD_QUESTIONS);
    await appDb.set(appBase + '/scoreLog', null);
  });
  async function renderPanel(teamId: string) {
    const team = (await appDb.get<Team>(appBase + '/teams/' + teamId)) as Team;
    return render(<GameArea team={{ ...team, id: teamId }} eventId={APP_EVENT_ID} db={appDb} panels={gamePanels} />);
  }

  it('is registered and shows one box per answer with the note', async () => {
    await openQuestion(appDb, APP_EVENT_ID, Q2, appDb.now());
    await renderPanel(ids[0]);
    await screen.findByTestId('feud-panel');
    expect(screen.getByText("Order doesn't matter")).toBeInTheDocument();
    expect(screen.getAllByRole('textbox')).toHaveLength(8);
  });

  it('autosaves typed text before Submit and keeps it after a refresh', async () => {
    const user = userEvent.setup();
    await openQuestion(appDb, APP_EVENT_ID, Q1, appDb.now());
    const view = await renderPanel(ids[0]);
    await screen.findByTestId('feud-panel');
    const box = await screen.findByLabelText('Answer 3');
    await user.type(box, 'Fake date');
    await waitFor(async () => {
      const sub = await appDb.get<{ boxes: string[] }>(feudSubmissionPath(APP_EVENT_ID, Q1, ids[0]));
      expect(sub?.boxes?.[2]).toBe('Fake date');
    });
    view.unmount();
    await renderPanel(ids[0]);
    await waitFor(() => expect(screen.getByLabelText('Answer 3')).toHaveValue('Fake date'));
  });

  it('reloads the saved boxes when the team changes on the same mounted panel', async () => {
    const user = userEvent.setup();
    await openQuestion(appDb, APP_EVENT_ID, Q1, appDb.now());
    const count = ((await appDb.get<{ boxCount: number }>(feudGamePath(APP_EVENT_ID))) as { boxCount: number }).boxCount;
    const yellow = Array.from({ length: count }, (_, i) => (i === 0 ? 'Fake banana' : ''));
    const red = Array.from({ length: count }, (_, i) => (i === 3 ? 'Fake cherry' : ''));
    await appDb.set(feudSubmissionPath(APP_EVENT_ID, Q1, ids[1]), { boxes: yellow, updatedAt: appDb.now() });
    await appDb.set(feudSubmissionPath(APP_EVENT_ID, Q1, ids[0]), { boxes: red, updatedAt: appDb.now() });
    const teamOf = async (id: string) => ({ ...((await appDb.get<Team>(appBase + '/teams/' + id)) as Team), id });
    const redTeam = await teamOf(ids[0]);
    const yellowTeam = await teamOf(ids[1]);
    const view = render(<FamilyFeudPanel team={redTeam} eventId={APP_EVENT_ID} db={appDb} />);
    await waitFor(() => expect(screen.getByLabelText('Answer 4')).toHaveValue('Fake cherry'));

    // Go straight from Red's page to Yellow's page without unmounting the panel.
    view.rerender(<FamilyFeudPanel team={yellowTeam} eventId={APP_EVENT_ID} db={appDb} />);
    await waitFor(() => expect(screen.getByLabelText('Answer 1')).toHaveValue('Fake banana'));
    expect(screen.getByLabelText('Answer 4')).toHaveValue('');

    await user.type(screen.getByLabelText('Answer 2'), 'Fake date');
    await waitFor(async () => {
      const sub = await appDb.get<{ boxes: string[] }>(feudSubmissionPath(APP_EVENT_ID, Q1, ids[1]));
      expect(sub?.boxes?.[1]).toBe('Fake date');
    });
    const yellowSub = await appDb.get<{ boxes: string[] }>(feudSubmissionPath(APP_EVENT_ID, Q1, ids[1]));
    expect(yellowSub?.boxes).toEqual(yellow.map((b, i) => (i === 1 ? 'Fake date' : b)));
    const redSub = await appDb.get<{ boxes: string[] }>(feudSubmissionPath(APP_EVENT_ID, Q1, ids[0]));
    expect(redSub?.boxes).toEqual(red);
  });

  it('restores text kept on the phone when the database copy is older', async () => {
    await openQuestion(appDb, APP_EVENT_ID, Q1, appDb.now());
    window.localStorage.setItem(
      'spot-games:feud:' + APP_EVENT_ID + ':' + Q1 + ':' + ids[0],
      JSON.stringify({ boxes: ['', 'Fake banana'], at: appDb.now() + 10 }),
    );
    await renderPanel(ids[0]);
    await waitFor(() => expect(screen.getByLabelText('Answer 2')).toHaveValue('Fake banana'));
  });

  it('locks the boxes at 0 and shows each result and the team total after scoring', async () => {
    await openQuestion(appDb, APP_EVENT_ID, Q1, appDb.now() - 91_000);
    await appDb.set(feudSubmissionPath(APP_EVENT_ID, Q1, ids[0]), { boxes: ['Fake cherry', 'Fake apple'], updatedAt: appDb.now() });
    await renderPanel(ids[0]);
    expect(await screen.findByTestId('feud-panel-locked')).toHaveTextContent('Answers locked. Watch the big screen.');
    expect(screen.queryByTestId('feud-total')).toBeNull();
    await act(async () => {
      await lockQuestion(appDb, APP_EVENT_ID);
      await revealQuestion(appDb, APP_EVENT_ID);
    });
    await screen.findByTestId('feud-total');
    expect(screen.getByTestId('feud-row-result-0')).toHaveTextContent('Fake cherry · #3 · 8 pt');
    expect(screen.getByTestId('feud-row-result-1')).toHaveTextContent('Fake apple · #1 · 10 pt');
    expect(screen.getByTestId('feud-total')).toHaveTextContent('18');
  });
});

describe('Family Feud review fixes', () => {
  it('stores submissions outside the public game node', async () => {
    expect(feudSubmissionPath(EVENT, Q1, 'team-a')).toBe(base + '/submissions/family-feud/' + Q1 + '/team-a');
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    expect(await db.get(feudGamePath(EVENT) + '/submissions')).toBeNull();
    const stored = await db.get<Record<string, Record<string, { boxes: string[] }>>>(base + '/submissions/family-feud');
    expect(stored?.[Q1]?.[teamIds[0]]?.boxes?.[0]).toBe('Fake apple');
  });

  it('points are written once even after a reload mid-reveal', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    await revealAnswer(db, EVENT, 3, 2000);
    await revealAnswer(db, EVENT, 1, 2100);
    expect(activeFeud(await log())).toHaveLength(0);
    await revealQuestion(db, EVENT, 2500);
    expect(activeFeud(await log())).toHaveLength(30);
    expect((await log())['feud-' + Q1 + '-' + teamIds[0]].points).toBe(10);
  });

  it('shows "All questions played" after the last question until staff pick one from the list', async () => {
    markUnlocked(await hashPin('2468'));
    await db.update(base + '/settings', { staffPinHash: await hashPin('2468') });
    for (const q of [Q1, Q2]) {
      await openQuestion(db, EVENT, q, 1000);
      await lockQuestion(db, EVENT, 2000);
      await revealQuestion(db, EVENT, 3000);
      await nextQuestion(db, EVENT);
    }
    render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const button = await screen.findByTestId('feud-main-button');
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    const again = await pressMainButton(db, EVENT);
    expect(again.ok).toBe(false);
    expect((await db.get<{ status: string }>(feudGamePath(EVENT)))?.status).toBe('closed');

    await selectQuestion(db, EVENT, Q2);
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    expect(button).toBeEnabled();
  });
});

describe('Family Feud leader panel subscriptions', () => {
  it('never subscribes to a path that contains another team submission', async () => {
    await appDb.set('events', null);
    await seedDemoEvent(appDb, { teams: 3, eventId: APP_EVENT_ID });
    await setSimplePoints(appDb, APP_EVENT_ID);
    const appBase = 'events/' + APP_EVENT_ID;
    const ids = Object.keys((await appDb.get<Record<string, unknown>>(appBase + '/teams')) ?? {}).sort();
    await appDb.set(appBase + '/content/feud', FAKE_FEUD_QUESTIONS);
    const paths: string[] = [];
    const spy: Db = {
      get: (path) => appDb.get(path),
      set: (path, value) => appDb.set(path, value),
      update: (path, values) => appDb.update(path, values),
      push: (path, value) => appDb.push(path, value),
      subscribe: <T,>(path: string, listener: DbListener<T>) => {
        paths.push(path);
        return appDb.subscribe(path, listener);
      },
      runTransaction: (path, updater) => appDb.runTransaction(path, updater),
      subscribeConnection: (listener) => appDb.subscribeConnection(listener),
      now: () => appDb.now(),
    };
    const team = (await appDb.get<Team>(appBase + '/teams/' + ids[0])) as Team;
    const view = render(<FamilyFeudPanel team={{ ...team, id: ids[0] }} eventId={APP_EVENT_ID} db={spy} />);
    for (const q of [Q1, Q2]) {
      await act(async () => {
        await openQuestion(appDb, APP_EVENT_ID, q, appDb.now());
      });
      await screen.findByTestId('feud-panel');
      await act(async () => {
        await appDb.set(feudSubmissionPath(APP_EVENT_ID, q, ids[1]), { boxes: ['Fake other team answer'], updatedAt: appDb.now() });
        await lockQuestion(appDb, APP_EVENT_ID);
        await revealQuestion(appDb, APP_EVENT_ID);
        await nextQuestion(appDb, APP_EVENT_ID);
      });
    }
    view.unmount();
    expect(paths.length).toBeGreaterThan(0);
    const segments = (p: string) => p.split('/').filter(Boolean);
    const isAncestorOrSame = (a: string, b: string) => {
      const x = segments(a);
      const y = segments(b);
      return x.length <= y.length && x.every((part, i) => part === y[i]);
    };
    const others = ids.filter((id) => id !== ids[0]);
    for (const q of [Q1, Q2]) {
      for (const other of others) {
        const otherPath = feudSubmissionPath(APP_EVENT_ID, q, other);
        for (const p of paths) {
          expect(isAncestorOrSame(p, otherPath), p + ' contains ' + otherPath).toBe(false);
        }
      }
    }
    // It does read the public state and its own submission.
    expect(paths).toContain(feudGamePath(APP_EVENT_ID));
    expect(paths).toContain(feudSubmissionPath(APP_EVENT_ID, Q1, ids[0]));
  });
});

describe('Family Feud blocking review fixes', () => {
  async function unlockHost() {
    markUnlocked(await hashPin('2468'));
    await db.update(base + '/settings', { staffPinHash: await hashPin('2468') });
  }
  async function renderHost() {
    render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    return (await screen.findByTestId('feud-main-button')) as HTMLButtonElement;
  }
  const gameState = async () => (await db.get<Record<string, unknown>>(feudGamePath(EVENT))) ?? {};
  const status = async () => phaseOf((await gameState()).status);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** Two taps about 200 ms apart, waiting for the first write to finish in between. */
  async function doubleTap(button: HTMLElement) {
    fireEvent.click(button);
    await act(async () => {
      await sleep(200);
    });
    fireEvent.click(button);
    await act(async () => {
      await sleep(50);
    });
  }

  it('reads results the way Firebase stores them (null fields dropped): unmatched answers reach "Count as..." and the panel', async () => {
    await unlockHost();
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['apple fake', 'Fake kiwi', '', '', '']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    const stored = await db.get<FeudSubmission>(feudSubmissionPath(EVENT, Q1, teamIds[0]));
    const rows = stored?.result?.rows ?? [];
    expect(rows[0].rank).toBe(1);
    // No match: rank is left out, not stored as null.
    expect(rows[1]).not.toHaveProperty('rank');
    expect(rows[2]).not.toHaveProperty('rank');
    expect(rows[1].result).toBe('no match');

    const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(EVENT, Q1))) ?? {};
    expect(groupNotMatched(subs).map((g) => g.text)).toEqual(['Fake kiwi']);
    // Also when a row comes back with an explicit undefined rank.
    expect(groupNotMatched({ t: { boxes: [], updatedAt: 0, result: { rows: [{ box: 'Fake kiwi', result: 'no match', rank: undefined, points: 0 }], total: 0, scoredAt: 0 } } })).toHaveLength(1);

    const button = await renderHost();
    expect(button).toHaveTextContent('Next question');
    expect(await screen.findByRole('button', { name: 'Count as...' })).toBeInTheDocument();
    expect(screen.queryByText('Every typed answer matched.')).toBeNull();
    expect(screen.getByText('"Fake kiwi" · 1 team(s)')).toBeInTheDocument();

    const team = (await db.get<Team>(base + '/teams/' + teamIds[0])) as Team;
    render(<FamilyFeudPanel team={{ ...team, id: teamIds[0] }} eventId={EVENT} db={db} />);
    await screen.findByTestId('feud-total');
    expect(screen.getByTestId('feud-row-result-0')).toHaveTextContent('Fake apple · #1 · 10 pt');
    expect(screen.getByTestId('feud-row-result-1')).toHaveTextContent('No match');
    expect(screen.getByTestId('feud-row-result-2').textContent).toBe('');
    expect(screen.getByTestId('feud-panel').textContent).not.toContain('undefined');
  });

  it('a double tap about 200 ms apart on Start answers, End time early and Reveal moves only one step', async () => {
    await unlockHost();
    await selectQuestion(db, EVENT, Q1);
    // Start at Step 2 (shown)
    await db.update(feudGamePath(EVENT), { status: { status: 'shown', state: 'open' }, questionId: Q1, countdownEndsAt: null });
    const button = await renderHost();
    await waitFor(() => expect(button).toHaveTextContent('Start answers'));

    await doubleTap(button);
    expect(await status()).toBe('open');
    expect((await gameState()).questionId).toBe(Q1);

    await waitFor(() => expect(button).toBeEnabled(), { timeout: 3000 });
    await waitFor(() => expect(button).toHaveTextContent('End time early'));
    await doubleTap(button);
    expect(await status()).toBe('locked');

    await waitFor(() => expect(button).toBeEnabled(), { timeout: 3000 });
    await waitFor(() => expect(button).toHaveTextContent('Reveal all the rest'));
    await doubleTap(button);
    expect(await status()).toBe('revealed');
    expect((await gameState()).questionId).toBe(Q1);

    // Single tap after 2-second cooldown moves to Q2 in Step 2 (shown), then Start answers opens Q2
    await waitFor(() => expect(button).toBeEnabled(), { timeout: 3000 });
    await waitFor(() => expect(button).toHaveTextContent('Next question'));
    fireEvent.click(button);
    await waitFor(async () => expect((await gameState()).questionId).toBe(Q2));
    expect(await status()).toBe('shown');
    await waitFor(() => expect(button).toBeEnabled(), { timeout: 3000 });
    await waitFor(() => expect(button).toHaveTextContent('Start answers'));
    fireEvent.click(button);
    await waitFor(async () => expect(await status()).toBe('open'));
  }, 15000);

  it('two taps in the same moment, before the first write finishes, move only one step', async () => {
    await unlockHost();
    await selectQuestion(db, EVENT, Q1);
    const button = await renderHost();
    await waitFor(() => expect(button).toHaveTextContent('Start game'));
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(async () => expect(await status()).toBe('countdown'));
    await act(async () => {
      await sleep(100);
    });
    expect(await status()).toBe('countdown');
  });

  it('a stale tap that sends the previous step does nothing, even without the button guard', async () => {
    await selectQuestion(db, EVENT, Q1);
    const t0 = 10_000;
    const closed = { status: 'closed' as const, questionId: Q1 };
    expect((await pressMainButton(db, EVENT, t0, closed)).ok).toBe(true);
    expect(await status()).toBe('countdown');
    expect((await pressMainButton(db, EVENT, t0 + 100, closed)).ok).toBe(false);
    expect(await status()).toBe('countdown');

    // After 5s countdown, effective phase is 'shown'
    const shown = { status: 'shown' as const, questionId: Q1 };
    expect((await pressMainButton(db, EVENT, t0 + 5000, shown)).ok).toBe(true);
    expect(await status()).toBe('open');
    expect((await pressMainButton(db, EVENT, t0 + 5100, shown)).ok).toBe(false);
    expect(await status()).toBe('open');

    const open = { status: 'open' as const, questionId: Q1 };
    expect((await pressMainButton(db, EVENT, t0 + 7000, open)).ok).toBe(true);
    expect(await status()).toBe('locked');
    expect((await pressMainButton(db, EVENT, t0 + 7100, open)).ok).toBe(false);
    expect(await status()).toBe('locked');

    const locked = { status: 'locked' as const, questionId: Q1 };
    expect((await pressMainButton(db, EVENT, t0 + 9000, locked)).ok).toBe(true);
    expect(await status()).toBe('revealed');
    expect((await pressMainButton(db, EVENT, t0 + 9100, locked)).ok).toBe(false);
    expect(await status()).toBe('revealed');

    const revealed = { status: 'revealed' as const, questionId: Q1 };
    expect((await pressMainButton(db, EVENT, t0 + 11000, revealed)).ok).toBe(true);
    expect((await gameState()).questionId).toBe(Q2);
    expect((await pressMainButton(db, EVENT, t0 + 11100, revealed)).ok).toBe(false);
    expect((await gameState()).questionId).toBe(Q2);
    expect(await status()).toBe('shown');
  });

  it('two host devices: a tap on host B within 2s is disabled and refused, End time early works after 2s, and 0:00 auto-lock still works', async () => {
    await unlockHost();
    await selectQuestion(db, EVENT, Q1);
    await db.update(feudGamePath(EVENT), { status: { status: 'shown', state: 'open' }, questionId: Q1, countdownEndsAt: null, stepChangedAt: null });

    const hostA = render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const hostB = render(
      <MemoryRouter initialEntries={['/host/family-feud']}>
        <FamilyFeudHostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const btnA = (await within(hostA.container).findByTestId('feud-main-button')) as HTMLButtonElement;
    const btnB = (await within(hostB.container).findByTestId('feud-main-button')) as HTMLButtonElement;
    await waitFor(() => {
      expect(btnA).toHaveTextContent('Start answers');
      expect(btnB).toHaveTextContent('Start answers');
      expect(btnA).toBeEnabled();
      expect(btnB).toBeEnabled();
    });

    // Host A taps Start answers.
    fireEvent.click(btnA);
    await waitFor(async () => expect(await status()).toBe('open'));

    // Both host devices show "End time early" and disable the main button for 2 seconds.
    await waitFor(() => {
      expect(btnA).toHaveTextContent('End time early');
      expect(btnB).toHaveTextContent('End time early');
      expect(btnA).toBeDisabled();
      expect(btnB).toBeDisabled();
    });

    // Even if a tap still gets through host B at 100ms, 300ms or 600ms, the transaction refuses it.
    const openedAt = (await gameState()).stepChangedAt as number;
    expect(typeof openedAt).toBe('number');
    for (const delay of [100, 300, 600, 1999]) {
      const res = await pressMainButton(db, EVENT, openedAt + delay, { status: 'open', questionId: Q1 });
      expect(res.ok).toBe(false);
      expect(res.message).toMatch(/already moved on/i);
      expect(await status()).toBe('open');
    }

    // Automatic lock at 0:00 still works (effectivePhase becomes 'locked' when endsAt is reached).
    const rawOpen = await gameState();
    const { effectivePhase, normalizeGameState } = await import('./feudData');
    expect(effectivePhase(normalizeGameState(rawOpen), rawOpen.endsAt as number)).toBe('locked');

    // After 2 seconds, host B's button re-enables and "End time early" works.
    await waitFor(() => expect(btnB).toBeEnabled(), { timeout: 3000 });
    fireEvent.click(btnB);
    await waitFor(async () => expect(await status()).toBe('locked'));
    hostA.unmount();
    hostB.unmount();
  }, 10000);

  it('handles a 4-answer question: 4 boxes, rank 1 gets 10 points and rank 4 gets 7', async () => {
    await db.set(base + '/content/feud/fake-feud-4', {
      text: 'Name a fake season',
      order: 3,
      ready: true,
      multiplier: 1,
      wordList: null,
      answers: [
        { text: 'Fake spring', aliases: [] },
        { text: 'Fake summer', aliases: [] },
        { text: 'Fake autumn', aliases: [] },
        { text: 'Fake winter', aliases: [] },
      ],
      offBoard: [],
    });
    await openQuestion(db, EVENT, 'fake-feud-4', 1000);
    expect((await gameState()).boxCount).toBe(4);
    await submit('fake-feud-4', teamIds[0], ['Fake spring', '', '', '']);
    await submit('fake-feud-4', teamIds[1], ['', '', '', 'Fake winter']);
    await lockQuestion(db, EVENT, 1800);
    await revealQuestion(db, EVENT, 2000);
    const l = await log();
    expect(l['feud-fake-feud-4-' + teamIds[0]].points).toBe(10);
    expect(l['feud-fake-feud-4-' + teamIds[1]].points).toBe(7);

    const team = (await db.get<Team>(base + '/teams/' + teamIds[1])) as Team;
    render(<FamilyFeudPanel team={{ ...team, id: teamIds[1] }} eventId={EVENT} db={db} />);
    await screen.findByTestId('feud-panel');
    await waitFor(() => expect(screen.getAllByRole('textbox')).toHaveLength(4));
    expect(await screen.findByTestId('feud-row-result-3')).toHaveTextContent('Fake winter · #4 · 7 pt');
  });
});

describe('T48 overlapping final reveals on one device (restored regression)', () => {
  it('a second final reveal while one is still in progress on this device does not write points twice', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await lockQuestion(db, EVENT, 1800);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let gated = true;
    let scoreWrites = 0;
    const slow: Db = {
      get: (path) => db.get(path),
      set: (path, value) => db.set(path, value),
      update: (path, values) => db.update(path, values),
      subscribe: (path, listener) => db.subscribe(path, listener),
      runTransaction: async (path, updater) => {
        if (path === base + '/scoreLog') {
          scoreWrites += 1;
          if (gated) await gate;
        }
        return db.runTransaction(path, updater);
      },
      subscribeConnection: (listener) => db.subscribeConnection(listener),
      now: () => db.now(),
      push: (path, value) => db.push(path, value),
    };
    const first = revealQuestion(slow, EVENT, 2000);
    // Wait until the first run is inside the score log write.
    await waitFor(() => expect(scoreWrites).toBe(1));
    const second = revealQuestion(slow, EVENT, 2000);
    await new Promise((r) => setTimeout(r, 50));
    gated = false;
    release();
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.ok || r2.ok).toBe(true);
    const mine = Object.keys(await log()).filter((id) => id.includes(teamIds[0]));
    expect(mine).toEqual(['feud-' + Q1 + '-' + teamIds[0]]);
    expect(activeFeud(await log())).toHaveLength(30);
    expect((await log())['feud-' + Q1 + '-' + teamIds[0]].points).toBe(10);
  });
});
