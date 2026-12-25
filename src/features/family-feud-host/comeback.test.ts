import { describe, expect, it } from 'vitest';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Guest, ScoreEntry, Team } from '../../lib/domain/types';
import { doubledTeamIds, isComebackQuestion, comebackFactor } from './comeback';
import { openQuestion, scoreAllTeams, startAnswers } from './feudGame';
import type { FeudContentQuestion } from './feudData';

const EVENT = 'test-event';

function team(name: string): Team {
  return { color: 'red', number: 1, name, code: name, leaderGuestId: null, createdAt: 1 };
}

function guest(teamId: string): Guest {
  return { fullName: 'Guest ' + teamId, teamId, isLeader: false, checkedInAt: 1 };
}

function score(teamId: string, points: number): ScoreEntry {
  return { teamId, points, categoryId: 'games', activityId: 'family-feud', reason: 'points', at: 1, byRole: 'staff', undone: false, undoOf: null };
}

function question(id: string, order: number, multiplier = 1): FeudContentQuestion {
  return {
    id,
    text: 'Fake question ' + id,
    order,
    ready: true,
    multiplier,
    wordList: null,
    answers: [{ text: 'alpha', aliases: [] }],
    offBoard: [],
  };
}

describe('comeback bottom half', () => {
  it('doubles teams below 10th with 20 teams, and nobody when everybody is tied', () => {
    const teams: Record<string, Team> = {};
    const guests: Record<string, Guest> = {};
    const log: Record<string, ScoreEntry> = {};
    for (let i = 1; i <= 20; i++) {
      const id = 't' + String(i).padStart(2, '0');
      teams[id] = team('Team ' + String(i).padStart(2, '0'));
      guests['g' + i] = guest(id);
      log['s' + i] = score(id, 21 - i);
    }
    const doubled = doubledTeamIds(teams, guests, log);
    expect(doubled.belowPlace).toBe(10);
    expect(doubled.teamIds).toHaveLength(10);
    expect(doubled.teamIds).toContain('t11');
    expect(doubled.teamIds).not.toContain('t10');

    const tied: Record<string, ScoreEntry> = {};
    for (let i = 1; i <= 20; i++) tied['s' + i] = score('t' + String(i).padStart(2, '0'), 5);
    expect(doubledTeamIds(teams, guests, tied).teamIds).toEqual([]);
  });

  it('handles 25 and 30 teams and a tie at the border', () => {
    function setup(n: number, points: (i: number) => number) {
      const teams: Record<string, Team> = {};
      const guests: Record<string, Guest> = {};
      const log: Record<string, ScoreEntry> = {};
      for (let i = 1; i <= n; i++) {
        const id = 't' + String(i).padStart(2, '0');
        teams[id] = team('Team ' + String(i).padStart(2, '0'));
        guests['g' + i] = guest(id);
        log['s' + i] = score(id, points(i));
      }
      return doubledTeamIds(teams, guests, log);
    }
    const t25 = setup(25, (i) => 30 - i);
    expect(t25.belowPlace).toBe(12);
    expect(t25.teamIds).toHaveLength(13);
    const t30 = setup(30, (i) => 40 - i);
    expect(t30.belowPlace).toBe(15);
    expect(t30.teamIds).toHaveLength(15);

    // Teams 10 and 11 share rank 10 with 20 teams, so neither is below 10th.
    const border = setup(20, (i) => (i === 11 ? 11 : 21 - i));
    expect(border.teamIds).not.toContain('t10');
    expect(border.teamIds).not.toContain('t11');
  });

  it('uses the larger multiplier, never both', () => {
    expect(comebackFactor(1, true)).toBe(2);
    expect(comebackFactor(2, true)).toBe(2);
    expect(comebackFactor(3, true)).toBe(3);
    expect(comebackFactor(2, false)).toBe(2);
  });

  it('treats the last ready questions still to play as the comeback questions', () => {
    const qs = [question('a', 1), question('b', 2), question('c', 3), question('d', 4), question('e', 5)];
    const log: Record<string, ScoreEntry> = {
      'feud-a-t1': score('t1', 1),
    };
    expect(isComebackQuestion('b', qs, log, 3)).toBe(false);
    expect(isComebackQuestion('c', qs, log, 3)).toBe(true);
    expect(isComebackQuestion('e', qs, log, 3)).toBe(true);
  });
});

describe('comeback scoring', () => {
  it('off leaves points as before, and a doubled team gets the larger factor', () => {
    const q = question('q1', 1, 1);
    const subs = { t1: { boxes: ['alpha'], updatedAt: 1 } };
    const plain = scoreAllTeams(q, ['t1'], subs, [20], []);
    const same = scoreAllTeams(q, ['t1'], subs, [20], [], []);
    expect(same[0].total).toBe(plain[0].total);
    const doubled = scoreAllTeams(q, ['t1'], subs, [20], [], ['t1']);
    expect(doubled[0].total).toBe(plain[0].total * 2);

    const x2 = question('q2', 2, 2);
    const base = scoreAllTeams(x2, ['t1'], subs, [20], []);
    const both = scoreAllTeams(x2, ['t1'], subs, [20], [], ['t1']);
    expect(both[0].total).toBe(base[0].total);
  });

  it('stores the doubled teams when answers start and keeps them after scores change', async () => {
    const db = createMemoryDb();
    const base = 'events/' + EVENT;
    await db.set(base + '/settings/comebackQuestions', true);
    const teams: Record<string, Team> = {};
    const guests: Record<string, Guest> = {};
    const log: Record<string, ScoreEntry> = {};
    for (let i = 1; i <= 4; i++) {
      teams['t' + i] = team('Team ' + i);
      guests['g' + i] = guest('t' + i);
      log['s' + i] = score('t' + i, 10 - i);
    }
    await db.set(base + '/teams', teams);
    await db.set(base + '/guests', guests);
    await db.set(base + '/scoreLog', log);
    await db.set(base + '/content/feud', {
      q1: question('q1', 1),
      q2: question('q2', 2),
      q3: question('q3', 3),
    });
    await db.set(base + '/games/family-feud', { status: { status: 'shown', state: 'open' }, questionId: 'q1' });
    const started = await startAnswers(db, EVENT, 1000);
    expect(started.ok).toBe(true);
    const snap = await db.get<{ active: boolean; teamIds: string[] }>(base + '/games/family-feud/comeback/q1');
    expect(snap?.active).toBe(true);
    const frozen = [...(snap?.teamIds ?? [])].sort();
    expect(frozen.length).toBeGreaterThan(0);

    await db.set(base + '/scoreLog/later', score('t1', 100));
    await db.set(base + '/settings/comebackQuestions', false);
    const again = await db.get<{ teamIds: string[] }>(base + '/games/family-feud/comeback/q1');
    expect([...(again?.teamIds ?? [])].sort()).toEqual(frozen);
  });

  it('does not double when the switch is off', async () => {
    const db = createMemoryDb();
    const base = 'events/' + EVENT;
    await db.set(base + '/teams', { t1: team('Team 1'), t2: team('Team 2') });
    await db.set(base + '/guests', { g1: guest('t1'), g2: guest('t2') });
    await db.set(base + '/content/feud', { q1: question('q1', 1) });
    await db.set(base + '/games/family-feud', { status: 'closed' });
    await openQuestion(db, EVENT, 'q1', 1000);
    const snap = await db.get<{ active: boolean }>(base + '/games/family-feud/comeback/q1');
    expect(snap?.active).toBe(false);
  });
});

  it('recomputes the last three from the ready questions still to play', () => {
    const qs = [question('a', 1), question('b', 2), question('c', 3), question('d', 4), question('e', 5)];
    expect(isComebackQuestion('b', qs, {}, 3)).toBe(false);
    expect(isComebackQuestion('c', qs, {}, 3)).toBe(true);
    const withoutE = qs.filter((q) => q.id !== 'e');
    expect(isComebackQuestion('b', withoutE, {}, 3)).toBe(true);
    const added = [...qs, question('f', 6)];
    expect(isComebackQuestion('c', added, {}, 3)).toBe(false);
    expect(isComebackQuestion('d', added, {}, 3)).toBe(true);
  });
