import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { defaultSettings, seedDemoEvent } from '../../lib/domain/seed';
import { computeTotals } from '../../lib/domain/score';
import type { ScoreEntry, Team } from '../../lib/domain/types';
import { hashPin, markUnlocked } from '../auth/pin';
import {
  FAKE_VERSE,
  applyPenalty,
  arrivalPlaces,
  suggestedPoints,
  undoApproval,
  approveSubmission,
  compareVerseText,
  formatArrivalPlace,
  verseDraftKey,
  parseContentJson,
  referencesMatch,
  rejectSubmission,
  submitVerse,
  flattenSubmissions,
  undoPenalty,
  versePoints,
  type VerseSubmission,
} from './verseData';

const base = 'events/' + EVENT_ID;
const PIN = '2468';

type Log = Record<string, ScoreEntry>;
type Subs = Record<string, VerseSubmission>;

async function unlock() {
  const hash = await hashPin(PIN);
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

async function log(): Promise<Log> {
  return (await db.get<Log>(base + '/scoreLog')) ?? {};
}
async function subs(): Promise<Subs> {
  return flattenSubmissions(await db.get<unknown>(base + '/submissions/verse')) as Subs;
}

let teamA: { id: string; team: Team };
let teamB: { id: string; team: Team };

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  await db.set('events', null);
  await db.set(base + '/settings', defaultSettings());
  await seedDemoEvent(db, { teams: 4, eventId: EVENT_ID });
  await db.set(base + '/scoreLog', null);
  const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
  const entries = Object.entries(teams).map(([id, team]) => ({ id, team }));
  teamA = entries[0];
  teamB = entries[1];
  await db.set(base + '/content/verse', FAKE_VERSE);
  await db.set(base + '/games/verse/status', 'open');
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('reference matcher (fake verse)', () => {
  const ref = FAKE_VERSE.reference; // "Fake 1:1"

  it('accepts the same reference and case differences', () => {
    expect(referencesMatch('Fake 1:1', ref)).toBe(true);
    expect(referencesMatch('fake 1:1', ref)).toBe(true);
    expect(referencesMatch('FAKE 1:1', ref)).toBe(true);
  });

  it('accepts punctuation differences and a missing colon', () => {
    expect(referencesMatch('fake 1 1', ref)).toBe(true);
    expect(referencesMatch('Fake. 1:1', ref)).toBe(true);
    expect(referencesMatch('  Fake 1 : 1 ', ref)).toBe(true);
    expect(referencesMatch('Fake 1.1', ref)).toBe(true);
  });

  it('accepts the full name and common abbreviations of real book names', () => {
    expect(referencesMatch('Genesis 1:1', 'Gen 1:1')).toBe(true);
    expect(referencesMatch('gen 1 1', 'Genesis 1:1')).toBe(true);
    expect(referencesMatch('GEN. 1:1', 'genesis 1:1')).toBe(true);
    expect(referencesMatch('Ps 23:1', 'Psalm 23:1')).toBe(true);
    expect(referencesMatch('1 Cor 13:4', '1 Corinthians 13:4')).toBe(true);
    expect(referencesMatch('Jn 3:16', 'John 3:16')).toBe(true);
  });

  it('rejects a wrong chapter or verse', () => {
    expect(referencesMatch('Fake 1:2', ref)).toBe(false);
    expect(referencesMatch('Fake 2:1', ref)).toBe(false);
    expect(referencesMatch('Genesis 1:2', 'Genesis 1:1')).toBe(false);
    expect(referencesMatch('Genesis 2:1', 'Gen 1:1')).toBe(false);
  });

  it('rejects a different book, a missing verse number and empty input', () => {
    expect(referencesMatch('Other 1:1', ref)).toBe(false);
    expect(referencesMatch('Fake 1', ref)).toBe(false);
    expect(referencesMatch('', ref)).toBe(false);
    expect(referencesMatch('Exodus 1:1', 'Genesis 1:1')).toBe(false);
  });
});

describe('content import', () => {
  it('parses valid JSON and rejects bad input', () => {
    expect(parseContentJson(JSON.stringify(FAKE_VERSE))).toEqual(FAKE_VERSE);
    expect(() => parseContentJson('nope')).toThrow();
    expect(() => parseContentJson('{"reference":"Fake 1:1"}')).toThrow();
  });
});

describe('verse points', () => {
  it('reads first 10, second 5 and penalty -2 from default scoring settings', () => {
    expect(versePoints(defaultSettings().scoring)).toEqual({ first: 10, second: 5, penalty: -2 });
    expect(versePoints(null)).toEqual({ first: 10, second: 5, penalty: -2 });
  });
});

describe('submissions', () => {
  it('a team cannot have two pending submissions; a rejected team can resubmit', async () => {
    const first = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'lorem ipsum', eventId: EVENT_ID });
    expect(first.ok).toBe(true);
    const second = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'again', eventId: EVENT_ID });
    expect(second.ok).toBe(false);
    expect(Object.keys(await subs())).toHaveLength(1);

    const id = (first as { id: string }).id;
    expect((await rejectSubmission(db, id, EVENT_ID)).ok).toBe(true);
    const third = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'retry', eventId: EVENT_ID });
    expect(third.ok).toBe(true);
    expect(Object.keys(await subs())).toHaveLength(2);
  });

  it('refuses submissions while the game is closed', async () => {
    await db.set(base + '/games/verse/status', 'closed');
    const r = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'x', eventId: EVENT_ID });
    expect(r.ok).toBe(false);
  });

  it('two teams submitting in order get 10 and 5 once approved; approving twice is blocked', async () => {
    const a = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'lorem ipsum', at: 1000, eventId: EVENT_ID });
    const b = await submitVerse(db, { teamId: teamB.id, reference: 'fake 1 1', text: 'lorem ipsum dolor', at: 2000, eventId: EVENT_ID });
    const idA = (a as { id: string }).id;
    const idB = (b as { id: string }).id;

    expect((await approveSubmission(db, idA, 10, EVENT_ID)).ok).toBe(true);
    expect((await approveSubmission(db, idB, 5, EVENT_ID)).ok).toBe(true);
    const again = await approveSubmission(db, idA, 10, EVENT_ID);
    expect(again.ok).toBe(false);
    expect((await rejectSubmission(db, idB, EVENT_ID)).ok).toBe(false);

    const entries = Object.values(await log()).filter((e) => e.categoryId === 'games' && e.activityId.startsWith('verse-'));
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.categoryId === 'games')).toBe(true);
    const totals = computeTotals(await log());
    expect(totals[teamA.id]).toBe(10);
    expect(totals[teamB.id]).toBe(5);
    const s = await subs();
    expect(s[idA]).toMatchObject({ status: 'approved', awardedPoints: 10 });
    expect(s[idB]).toMatchObject({ status: 'approved', awardedPoints: 5 });
  });

  it('penalty entry (-2) is in the score log and can be undone', async () => {
    const r = await applyPenalty(db, teamA.id, -2, EVENT_ID);
    const id = (r as { scoreEntryId: string }).scoreEntryId;
    let l = await log();
    expect(l[id]).toMatchObject({ teamId: teamA.id, points: -2, categoryId: 'games', undone: false });
    expect(computeTotals(l)[teamA.id]).toBe(-2);
    await undoPenalty(db, id, EVENT_ID);
    l = await log();
    expect(l[id].undone).toBe(true);
    expect(computeTotals(l)[teamA.id] ?? 0).toBe(0);
  });
});

describe('leader panel', () => {
  it('shows the form while open, then waiting, and updates when the host acts', async () => {
    const user = userEvent.setup();
    renderAt('/t/' + teamA.team.code);
    const panel = await screen.findByTestId('verse-panel');
    await user.type(within(panel).getByLabelText('Verse reference'), 'Fake 1:1');
    await user.type(within(panel).getByLabelText('Verse in order'), 'lorem ipsum dolor sit amet');
    await user.click(within(panel).getByRole('button', { name: 'Submit' }));
    expect(await screen.findByText('Submitted, waiting for a host')).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'Submit' })).toBeNull();

    const id = Object.keys(await subs())[0];
    const start = Date.now();
    await approveSubmission(db, id, 10, EVENT_ID);
    await waitFor(() => expect(screen.getByTestId('verse-result')).toHaveTextContent('Approved: +10 points'), { timeout: 2000 });
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('shows the rejection and lets the team submit again', async () => {
    const r = await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'x', eventId: EVENT_ID });
    renderAt('/t/' + teamA.team.code);
    await screen.findByText('Submitted, waiting for a host');
    await rejectSubmission(db, (r as { id: string }).id, EVENT_ID);
    await waitFor(() => expect(screen.getByTestId('verse-result')).toHaveTextContent('Not approved'), { timeout: 2000 });
    expect(screen.getByRole('button', { name: 'Submit' })).toBeInTheDocument();
  });

  it('is hidden while the game is closed', async () => {
    await db.set(base + '/games/verse/status', 'closed');
    renderAt('/t/' + teamA.team.code);
    await screen.findByText(teamA.team.name, { selector: 'h1' });
    expect(screen.queryByTestId('verse-panel')).toBeNull();
  });
});

describe('host page', () => {
  it('is behind the PIN gate', async () => {
    renderAt('/host/verse');
    expect(await screen.findByRole('heading', { level: 1, name: 'Scrambled verse host' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Import content' })).toBeNull();
  });

  it('imports content with a preview, opens the game and reviews the queue in order', async () => {
    await unlock();
    await db.set(base + '/content/verse', null);
    await db.set(base + '/games/verse/status', 'closed');
    const user = userEvent.setup();
    renderAt('/host/verse');
    await screen.findByRole('heading', { name: 'Import content' });

    fireEvent.change(screen.getByLabelText('Content JSON'), { target: { value: JSON.stringify(FAKE_VERSE) } });
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByTestId('verse-preview')).toHaveTextContent('Fake 1:1');
    await user.click(screen.getByRole('button', { name: 'Save content' }));
    await waitFor(async () => expect(await db.get(base + '/content/verse')).toEqual(FAKE_VERSE));

    await user.click(screen.getByRole('button', { name: 'Start game' }));
    await waitFor(async () => expect(await db.get(base + '/games/verse/status')).toMatchObject({ status: 'countdown', state: 'open' }));
    await db.set(base + '/games/verse/status', 'open');

    await submitVerse(db, { teamId: teamB.id, reference: 'fake 1 1', text: 'first typed text', at: 1000, eventId: EVENT_ID });
    await submitVerse(db, { teamId: teamA.id, reference: 'Fake 9:9', text: 'second typed text', at: 2000, eventId: EVENT_ID });

    const queue = await screen.findByTestId('verse-queue');
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(2));
    const items = within(queue).getAllByTestId('verse-submission');
    expect(items[0]).toHaveTextContent(teamB.team.name);
    expect(items[0]).toHaveTextContent('first typed text');
    expect(items[0]).toHaveTextContent('Reference matches');
    expect(items[1]).toHaveTextContent(teamA.team.name);
    expect(items[1]).toHaveTextContent('Reference does not match');

    expect(within(items[0]).getByLabelText('Points for ' + teamB.team.name)).toHaveValue(10);
    await user.click(within(items[0]).getByRole('button', { name: 'Approve, 10 points' }));
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(1));
    const next = within(queue).getAllByTestId('verse-submission')[0];
    expect(within(next).getByLabelText('Points for ' + teamA.team.name)).toHaveValue(5);
    await user.click(within(next).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(within(queue).queryAllByTestId('verse-submission')).toHaveLength(0));

    const totals = computeTotals(await log());
    expect(totals[teamB.id]).toBe(10);
  });

  it('applies and undoes a wrong order penalty from the host page', async () => {
    await unlock();
    const user = userEvent.setup();
    await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'amet sit', eventId: EVENT_ID });
    renderAt('/host/verse');
    const queue = await screen.findByTestId('verse-queue');
    const item = await within(queue).findByTestId('verse-submission');
    await user.click(within(item).getByRole('button', { name: /Wrong order/ }));
    const penalties = await screen.findByTestId('verse-penalties');
    await waitFor(() => expect(penalties).toHaveTextContent('-2'));
    expect(computeTotals(await log())[teamA.id]).toBe(-2);
    await user.click(within(penalties).getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(penalties).toHaveTextContent('undone'));
    expect(computeTotals(await log())[teamA.id] ?? 0).toBe(0);
  });
});

describe('compareVerseText and formatArrivalPlace (fake text only)', () => {
  const target = 'Lorem ipsum dolor sit amet';

  it('recognizes exact match ignoring case, punctuation and extra spaces', () => {
    const res = compareVerseText('  LOREM,   ipsum!  dolor... sit   AMET? ', target);
    expect(res.kind).toBe('exact');
    expect(res.label).toBe('Exact match');
    expect(res.missingCount).toBe(0);
    expect(res.extraCount).toBe(0);
    expect(res.tokens.every((t) => t.state === 'ok')).toBe(true);
  });

  it('detects same words in a different order and marks moved words', () => {
    const res = compareVerseText('ipsum lorem dolor sit amet', target);
    expect(res.kind).toBe('reordered');
    expect(res.label).toBe('Same words, different order');
    expect(res.missingCount).toBe(0);
    expect(res.extraCount).toBe(0);
    expect(res.tokens.some((t) => t.state === 'moved')).toBe(true);
    expect(res.tokens.every((t) => t.state !== 'extra')).toBe(true);
  });

  it('counts missing words', () => {
    const res = compareVerseText('lorem dolor sit', target);
    expect(res.kind).toBe('different');
    expect(res.label).toBe('Different words: 2 missing, 0 extra');
    expect(res.missingCount).toBe(2);
    expect(res.extraCount).toBe(0);
    expect(res.missingWords).toEqual(['ipsum', 'amet']);
  });

  it('counts extra words and marks them', () => {
    const res = compareVerseText('lorem extra ipsum dolor sit amet', target);
    expect(res.kind).toBe('different');
    expect(res.label).toBe('Different words: 0 missing, 1 extra');
    expect(res.missingCount).toBe(0);
    expect(res.extraCount).toBe(1);
    expect(res.extraWords).toEqual(['extra']);
    expect(res.tokens.find((t) => t.raw === 'extra')?.state).toBe('extra');
    expect(res.tokens.filter((t) => t.raw !== 'extra').every((t) => t.state === 'ok')).toBe(true);
  });

  it('counts both missing and extra words together', () => {
    const res = compareVerseText('lorem alpha dolor sit', target);
    expect(res.kind).toBe('different');
    expect(res.label).toBe('Different words: 2 missing, 1 extra');
    expect(res.missingWords).toEqual(['ipsum', 'amet']);
    expect(res.extraWords).toEqual(['alpha']);
    expect(res.tokens.find((t) => t.raw === 'alpha')?.state).toBe('extra');
  });

  it('formats arrival places with proper ordinals', () => {
    expect(formatArrivalPlace(1)).toBe('1st in');
    expect(formatArrivalPlace(2)).toBe('2nd in');
    expect(formatArrivalPlace(3)).toBe('3rd in');
    expect(formatArrivalPlace(4)).toBe('4th in');
    expect(formatArrivalPlace(11)).toBe('11th in');
    expect(formatArrivalPlace(12)).toBe('12th in');
    expect(formatArrivalPlace(13)).toBe('13th in');
    expect(formatArrivalPlace(21)).toBe('21st in');
  });
});

describe('leader draft persistence and secrecy', () => {
  it('refresh in the middle of typing keeps the text, and team A text never shows on team B page', async () => {
    const user = userEvent.setup();
    const firstRender = renderAt('/t/' + teamA.team.code);
    const panelA = await screen.findByTestId('verse-panel');
    await user.type(within(panelA).getByLabelText('Verse reference'), 'Fake 1:1');
    await user.type(within(panelA).getByLabelText('Verse in order'), 'draft text for alpha');
    firstRender.unmount();

    // Simulate a refresh on team A: typed reference and text come back.
    const refreshedA = renderAt('/t/' + teamA.team.code);
    const panelARefreshed = await screen.findByTestId('verse-panel');
    expect(within(panelARefreshed).getByLabelText('Verse reference')).toHaveValue('Fake 1:1');
    expect(within(panelARefreshed).getByLabelText('Verse in order')).toHaveValue('draft text for alpha');
    refreshedA.unmount();

    // Open team B's page: team A's text must never appear on team B.
    const renderB = renderAt('/t/' + teamB.team.code);
    const panelB = await screen.findByTestId('verse-panel');
    expect(within(panelB).getByLabelText('Verse reference')).toHaveValue('');
    expect(within(panelB).getByLabelText('Verse in order')).toHaveValue('');
    renderB.unmount();
  });

  it('clears the saved draft when the submission is approved', async () => {
    const user = userEvent.setup();
    renderAt('/t/' + teamA.team.code);
    const panel = await screen.findByTestId('verse-panel');
    await user.type(within(panel).getByLabelText('Verse reference'), 'Fake 1:1');
    await user.type(within(panel).getByLabelText('Verse in order'), 'lorem ipsum dolor sit amet');
    expect(localStorage.getItem(verseDraftKey(teamA.id, EVENT_ID))).not.toBeNull();

    await user.click(within(panel).getByRole('button', { name: 'Submit' }));
    await screen.findByText('Submitted, waiting for a host');
    const id = Object.keys(await subs())[0];
    await approveSubmission(db, id, 10, EVENT_ID);

    await waitFor(() => expect(screen.getByTestId('verse-result')).toHaveTextContent('Approved: +10 points'));
    await waitFor(() => expect(localStorage.getItem(verseDraftKey(teamA.id, EVENT_ID))).toBeNull());
  });

  it('leader phone never receives the saved verse or the comparison', async () => {
    const secretVerse = { reference: 'Secret 9:9', text: 'unique fake secret phrase zeta' };
    await db.set(base + '/content/verse', secretVerse);
    renderAt('/t/' + teamA.team.code);
    const panel = await screen.findByTestId('verse-panel');
    expect(panel.textContent).not.toContain(secretVerse.text);
    expect(panel.textContent).not.toContain(secretVerse.reference);
    expect(panel.textContent).not.toContain('Exact match');
    expect(panel.textContent).not.toContain('Same words, different order');
    expect(panel.textContent).not.toContain('Different words');
  });
});

describe('host fast review UI', () => {
  it('shows arrival place, comparison hint, marked words, points on Approve button, and Undo after approval', async () => {
    await unlock();
    const user = userEvent.setup();
    await submitVerse(db, { teamId: teamB.id, reference: 'Fake 1:1', text: 'Lorem, ipsum dolor sit amet!', at: 1000, eventId: EVENT_ID });
    await submitVerse(db, { teamId: teamA.id, reference: 'Fake 1:1', text: 'lorem extra dolor sit', at: 2000, eventId: EVENT_ID });

    renderAt('/host/verse');
    const queue = await screen.findByTestId('verse-queue');
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(2));
    const items = within(queue).getAllByTestId('verse-submission');

    expect(within(items[0]).getByTestId('verse-place')).toHaveTextContent('1st in');
    expect(within(items[0]).getByTestId('verse-comparison')).toHaveTextContent('Exact match');
    expect(within(items[0]).getByRole('button', { name: 'Approve, 10 points' })).toBeInTheDocument();

    expect(within(items[1]).getByTestId('verse-place')).toHaveTextContent('2nd in');
    expect(within(items[1]).getByTestId('verse-comparison')).toHaveTextContent('Different words: 2 missing, 1 extra');
    expect(within(items[1]).getByTestId('verse-missing-words')).toHaveTextContent('ipsum, amet');
    const marked = items[1].querySelector('mark[data-word-state="extra"]');
    expect(marked?.textContent).toBe('extra');

    // Approve immediately with one click (no second dialog), then Undo stays available in Reviewed.
    await user.click(within(items[0]).getByRole('button', { name: 'Approve, 10 points' }));
    const reviewed = await screen.findByTestId('verse-reviewed');
    await waitFor(() => expect(reviewed).toHaveTextContent('approved (10 points)'));
    expect(computeTotals(await log())[teamB.id]).toBe(10);

    await user.click(within(reviewed).getByRole('button', { name: 'Undo' }));
    // Undo reverses the approval: the points come off and the submission is waiting again.
    await waitFor(async () => expect(Object.values(await subs())[0].status).toBe('pending'));
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(2));
    expect(computeTotals(await log())[teamB.id] ?? 0).toBe(0);
  });

  it('undoing approvals puts the submissions back to pending, and the next approval gets first-place points', async () => {
    const teams = Object.keys((await db.get<Record<string, Team>>(base + '/teams')) ?? {});
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await submitVerse(db, { teamId: teams[i], reference: 'Fake 1:1', text: 'lorem ipsum dolor sit amet', at: 1000 + i, eventId: EVENT_ID });
      ids.push((r as { id: string }).id);
    }
    const first = (await approveSubmission(db, ids[0], 10, EVENT_ID)) as { ok: true; scoreEntryId: string };
    const second = (await approveSubmission(db, ids[1], 5, EVENT_ID)) as { ok: true; scoreEntryId: string };
    expect(first.ok && second.ok).toBe(true);

    await undoApproval(db, first.scoreEntryId, EVENT_ID);
    await undoApproval(db, second.scoreEntryId, EVENT_ID);

    const s = await subs();
    for (const id of [ids[0], ids[1]]) {
      expect(s[id].status).toBe('pending');
      expect(s[id].awardedPoints).toBe(0);
      expect(s[id].scoreEntryId ?? null).toBeNull();
    }
    const totals = computeTotals(await log());
    expect(totals[teams[0]] ?? 0).toBe(0);
    expect(totals[teams[1]] ?? 0).toBe(0);

    // Both teams can be approved again, and the next approval pays first-place points.
    const points = versePoints(await db.get(base + '/settings/scoring'));
    expect(suggestedPoints((await db.get(base + '/submissions/verse')) as never, points)).toBe(points.first);
    const again = (await approveSubmission(db, ids[1], points.first, EVENT_ID)) as { ok: boolean; scoreEntryId: string };
    expect(again.ok).toBe(true);
    expect((await log())[again.scoreEntryId].activityId).toBe('verse-first');
    expect((await subs())[ids[1]]).toMatchObject({ status: 'approved', awardedPoints: points.first });
    expect((await approveSubmission(db, ids[0], points.second, EVENT_ID)).ok).toBe(true);

    // Undoing an old score entry does not touch a later approval.
    await expect(undoApproval(db, first.scoreEntryId, EVENT_ID)).rejects.toThrow();
    expect((await subs())[ids[0]].status).toBe('approved');
  });

  it('keeps each submission real arrival place across all submissions of the round after reviews', async () => {
    await unlock();
    const user = userEvent.setup();
    const teams = Object.keys((await db.get<Record<string, Team>>(base + '/teams')) ?? {});
    for (let i = 0; i < 3; i++) {
      await submitVerse(db, { teamId: teams[i], reference: 'Fake 1:1', text: 'lorem ipsum dolor sit amet', at: 1000 + i, eventId: EVENT_ID });
    }
    renderAt('/host/verse');
    const queue = await screen.findByTestId('verse-queue');
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(3));

    await user.click(within(within(queue).getAllByTestId('verse-submission')[0]).getByRole('button', { name: /^Approve/ }));
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(2));
    let items = within(queue).getAllByTestId('verse-submission');
    expect(within(items[0]).getByTestId('verse-place')).toHaveTextContent('2nd in');
    expect(within(items[1]).getByTestId('verse-place')).toHaveTextContent('3rd in');

    await user.click(within(items[0]).getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(within(queue).getAllByTestId('verse-submission')).toHaveLength(1));
    items = within(queue).getAllByTestId('verse-submission');
    expect(within(items[0]).getByTestId('verse-place')).toHaveTextContent('3rd in');

    const all = await subs();
    const places = Object.values(arrivalPlaces(all as never)).sort();
    expect(places).toEqual([1, 2, 3]);
  });
});
