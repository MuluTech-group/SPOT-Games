import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID as APP_EVENT_ID } from '../../lib/db';
import { seedDemoEvent } from '../../lib/domain/seed';
import { undoScore } from '../../lib/domain/score';
import { hashPin, markUnlocked } from '../auth/pin';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import GameArea from '../team-page/GameArea';
import { gamePanels } from '../team-page/gamePanels';
import { FAKE_FEUD_QUESTIONS, feudGamePath, feudSubmissionPath } from './feudData';
import {
  countAs,
  lockQuestion,
  nextQuestion,
  openQuestion,
  revealQuestion,
  scoreIfDue,
  scoreQuestion,
} from './feudGame';
import FamilyFeudHostPage from './index';

const EVENT = 'feud-test';
const base = 'events/' + EVENT;
const Q1 = 'fake-feud-1';
const Q2 = 'fake-feud-2';

let db: Db;
let teamIds: string[];

async function setup() {
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 30, eventId: EVENT });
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
    await scoreQuestion(db, EVENT, 2000);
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
    await scoreQuestion(db, EVENT, 2000);
    expect((await log())['feud-' + Q2 + '-' + teamIds[0]].points).toBe(40);
  });

  it('shows as many boxes as the question has answers', async () => {
    await openQuestion(db, EVENT, Q2, 1000);
    const state = await db.get<{ boxCount: number }>(feudGamePath(EVENT));
    expect(state?.boxCount).toBe(8);
  });

  it('scores 30 teams automatically within 5 seconds of time running out, with no host action', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      markUnlocked(await hashPin('2468'));
      await db.update(base + '/settings', { staffPinHash: await hashPin('2468') });
      const start = db.now();
      await openQuestion(db, EVENT, Q1, start);
      for (const t of teamIds) await submit(Q1, t, ['Fake banana']);
      render(
        <MemoryRouter initialEntries={['/host/family-feud']}>
          <FamilyFeudHostPage db={db} eventId={EVENT} />
        </MemoryRouter>,
      );
      await screen.findByTestId('feud-status');
      const endsAt = start + 90_000;
      await act(async () => {
        vi.setSystemTime(endsAt + 3500);
        await vi.advanceTimersByTimeAsync(1000);
      });
      await waitFor(async () => expect(activeFeud(await log())).toHaveLength(30));
      expect(db.now() - endsAt).toBeLessThanOrEqual(5000);
      expect(activeFeud(await log()).every(([, e]) => e.points === 9 && e.categoryId === 'games')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('scores a team that never pressed anything from its saved answers', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    // Autosaved text only; there is no submit button.
    await submit(Q1, teamIds[2], ['Fake cherry']);
    expect(await scoreIfDue(db, EVENT, 1000 + 90_000 + 1000)).toBeNull();
    await scoreIfDue(db, EVENT, 1000 + 90_000 + 3000);
    expect((await log())['feud-' + Q1 + '-' + teamIds[2]].points).toBe(8);
    // Teams with nothing saved get a zero entry.
    expect((await log())['feud-' + Q1 + '-' + teamIds[3]].points).toBe(0);
  });

  it('does not double points when scored twice or from two host devices', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await Promise.all([scoreQuestion(db, EVENT, 2000), scoreQuestion(db, EVENT, 2000)]);
    await scoreQuestion(db, EVENT, 2500);
    await lockQuestion(db, EVENT, 2600);
    await revealQuestion(db, EVENT, 2700);
    const mine = Object.keys(await log()).filter((id) => id.includes(teamIds[0]));
    expect(mine).toEqual(['feud-' + Q1 + '-' + teamIds[0]]);
    expect(activeFeud(await log())).toHaveLength(30);
  });

  it('keeps an entry undone from the score log undone', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake apple']);
    await scoreQuestion(db, EVENT, 2000);
    await undoScore(db, 'feud-' + Q1 + '-' + teamIds[0], { eventId: EVENT });
    await scoreQuestion(db, EVENT, 3000);
    expect((await log())['feud-' + Q1 + '-' + teamIds[0]].undone).toBe(true);
  });

  it('"Count as..." adds an alias and rescores all teams once', async () => {
    await openQuestion(db, EVENT, Q1, 1000);
    await submit(Q1, teamIds[0], ['Fake kiwi']);
    await submit(Q1, teamIds[1], ['fake kiwi']);
    await submit(Q1, teamIds[2], ['Fake apple']);
    await scoreQuestion(db, EVENT, 2000);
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
    await scoreQuestion(db, EVENT, 2000);
    const full = (await db.get<Record<string, unknown>>(feudGamePath(EVENT))) ?? {};
    const pub = Object.fromEntries(Object.entries(full).filter(([k]) => k !== 'submissions'));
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
    expect(s?.status).toBe('closed');
  });
});

describe('Family Feud leader panel', () => {
  // GameArea renders panels without a db prop, so the panel uses the app-wide db.
  let ids: string[] = [];
  const appBase = 'events/' + APP_EVENT_ID;
  beforeEach(async () => {
    await appDb.set('events', null);
    await seedDemoEvent(appDb, { teams: 3, eventId: APP_EVENT_ID });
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

  it('autosaves typed text without a submit button and keeps it after a refresh', async () => {
    const user = userEvent.setup();
    await openQuestion(appDb, APP_EVENT_ID, Q1, appDb.now());
    const view = await renderPanel(ids[0]);
    await screen.findByTestId('feud-panel');
    expect(screen.queryByRole('button', { name: /submit/i })).toBeNull();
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
    await screen.findByTestId('feud-panel');
    await waitFor(() => expect(screen.getByLabelText('Answer 1')).toBeDisabled());
    await scoreQuestion(appDb, APP_EVENT_ID);
    await screen.findByTestId('feud-total');
    expect(screen.getByTestId('feud-row-result-0')).toHaveTextContent('Fake cherry · #3 · 8 pt');
    expect(screen.getByTestId('feud-row-result-1')).toHaveTextContent('Fake apple · #1 · 10 pt');
    expect(screen.getByTestId('feud-total')).toHaveTextContent('18');
  });
});
