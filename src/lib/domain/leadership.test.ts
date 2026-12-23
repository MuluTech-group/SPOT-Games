import { describe, expect, it } from 'vitest';
import {
  effectiveLeaderId,
  isPassedViewOnly,
  isPendingTransfer,
  LEADERSHIP_TRANSFER_TTL_MS,
  leaderNamesMatch,
  normalizeLeaderName,
} from './leadership';
import type { Guest, Team } from './types';

const makeTeam = (leaderGuestId: string | null = 'g1'): Team & { id: string } => ({
  id: 't1',
  color: 'blue',
  number: 1,
  name: 'Blue',
  code: 'AAA111',
  leaderGuestId,
  createdAt: 1,
});

const guests: Record<string, Guest> = {
  g1: { fullName: 'Alex Rivera', teamId: 't1', isLeader: true, checkedInAt: 1 },
  g2: { fullName: 'José García', teamId: 't1', isLeader: false, checkedInAt: 2 },
  g3: { fullName: 'Sam Patel', teamId: 't2', isLeader: false, checkedInAt: 3 },
};

describe('leadership domain helpers (T46)', () => {
  it('effectiveLeaderId returns current.guestId when that guest is still on the team', () => {
    const team = makeTeam('g1');
    expect(effectiveLeaderId(team, { current: { guestId: 'g2', at: 100 } }, guests)).toBe('g2');
  });

  it('effectiveLeaderId falls back to team.leaderGuestId when current guest is missing or moved', () => {
    const team = makeTeam('g1');
    expect(effectiveLeaderId(team, null, guests)).toBe('g1');
    expect(effectiveLeaderId(team, { current: { guestId: 'g404', at: 100 } }, guests)).toBe('g1');
    expect(effectiveLeaderId(team, { current: { guestId: 'g3', at: 100 } }, guests)).toBe('g1');
  });

  it('leaderNamesMatch ignores case, extra spaces, accents, and punctuation', () => {
    expect(leaderNamesMatch('jose garcia', 'José García')).toBe(true);
    expect(leaderNamesMatch('  JOSÉ   garcía! ', 'José García')).toBe(true);
    expect(leaderNamesMatch('OBrien Smith', "O'Brien Smith")).toBe(true);
    expect(leaderNamesMatch('O Brien Smith', "O'Brien Smith")).toBe(true);
    expect(leaderNamesMatch('Jean Luc Picard', 'Jean-Luc Picard')).toBe(true);
    expect(normalizeLeaderName('  Ana   María. ')).toBe('ana maria');
  });

  it('leaderNamesMatch refuses first-name-only, last-name-only, different, or empty names', () => {
    expect(leaderNamesMatch('Alex', 'Alex Rivera')).toBe(false);
    expect(leaderNamesMatch('Rivera', 'Alex Rivera')).toBe(false);
    expect(leaderNamesMatch('Alex R', 'Alex Rivera')).toBe(false);
    expect(leaderNamesMatch('Sam Patel', 'Alex Rivera')).toBe(false);
    expect(leaderNamesMatch('', 'Alex Rivera')).toBe(false);
    expect(leaderNamesMatch('   ', 'Alex Rivera')).toBe(false);
  });

  it('isPendingTransfer enforces the 10-minute limit and team membership', () => {
    const at = 1_000_000;
    expect(isPendingTransfer({ toGuestId: 'g2', at }, guests, 't1', at + 5_000)).toBe(true);
    expect(isPendingTransfer({ toGuestId: 'g2', at }, guests, 't1', at + LEADERSHIP_TRANSFER_TTL_MS - 1)).toBe(true);
    expect(isPendingTransfer({ toGuestId: 'g2', at }, guests, 't1', at + LEADERSHIP_TRANSFER_TTL_MS)).toBe(false);
    expect(isPendingTransfer({ toGuestId: 'g3', at }, guests, 't1', at + 1_000)).toBe(false);
    expect(isPendingTransfer({ toGuestId: 'g404', at }, guests, 't1', at + 1_000)).toBe(false);
    expect(isPendingTransfer(null, guests, 't1', at)).toBe(false);
  });

  it('isPassedViewOnly is true only while current.at matches passedAt', () => {
    expect(isPassedViewOnly({ guestId: 'g2', at: 500 }, 500)).toBe(true);
    expect(isPassedViewOnly({ guestId: 'g2', at: 600 }, 500)).toBe(false);
    expect(isPassedViewOnly(null, 500)).toBe(false);
    expect(isPassedViewOnly({ guestId: 'g2', at: 500 }, null)).toBe(false);
  });
});
