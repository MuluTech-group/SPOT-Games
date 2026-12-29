import { useEffect, useState } from 'react';
import type { Db } from '../../lib/db/types';
import type { LeadershipTransfer, Team, TeamLeadership } from '../../lib/domain/types';
import {
  effectiveLeaderId,
  isPassedViewOnly,
  isPendingTransfer,
  joinedStorageKey,
  LEADERSHIP_TRANSFER_TTL_MS,
  leaderNamesMatch,
  leadershipPath,
  NAME_MISMATCH_ERROR,
  passedAtStorageKey,
} from '../../lib/domain/leadership';
import type { GuestMap, WithId } from './teamPageData';
import { useLeaderPhone, type LeaderPhoneStatus } from './useLeaderPhone';
import { leaderPhonePath, type LeaderPhone } from '../../lib/domain/leadership';
import { claimLeaderPhone, getPhoneId, isRefused, nextLeaderPhoneTime, readEffectiveLeader } from '../../lib/domain/leaderPhone';

function readJoined(eventId: string, teamId: string): boolean {
  try {
    return window.localStorage.getItem(joinedStorageKey(eventId, teamId)) === '1';
  } catch {
    return false;
  }
}

function writeJoined(eventId: string, teamId: string): void {
  try {
    window.localStorage.setItem(joinedStorageKey(eventId, teamId), '1');
  } catch {
    // Ignore storage errors; state still updates for this session.
  }
}

function readPassedAt(eventId: string, teamId: string): number | null {
  try {
    const raw = window.localStorage.getItem(passedAtStorageKey(eventId, teamId));
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

function writePassedAt(eventId: string, teamId: string, at: number | null): void {
  try {
    if (at === null) window.localStorage.removeItem(passedAtStorageKey(eventId, teamId));
    else window.localStorage.setItem(passedAtStorageKey(eventId, teamId), String(at));
  } catch {
    // Ignore storage errors; state still updates for this session.
  }
}

export interface TeamLeadershipState {
  effectiveLeader: string | null;
  pendingTransfer: LeadershipTransfer | null;
  isViewOnly: boolean;
  showNameForm: boolean;
  passedToName: string | null;
  startPass: (toGuestId: string) => Promise<void>;
  cancelPass: () => Promise<void>;
  acceptPass: (typedName: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  phoneStatus: LeaderPhoneStatus;
  phoneRecord: LeaderPhone | null;
  returnAsLeader: (typedName: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

/**
 * Tracks leadership state for one team page using only two localStorage notes:
 * "this phone joined this team" and "this phone passed leadership at <at>".
 */
export function useTeamLeadershipState(
  db: Db,
  eventId: string,
  team: WithId<Team> | null,
  leadership: TeamLeadership | null,
  guests: GuestMap,
  ready: boolean,
): TeamLeadershipState {
  const teamId = team?.id ?? null;

  const [joinedState, setJoinedState] = useState<{ teamId: string | null; value: boolean }>(() => ({
    teamId,
    value: teamId ? readJoined(eventId, teamId) : false,
  }));
  const [passedAtState, setPassedAtState] = useState<{ teamId: string | null; value: number | null }>(() => ({
    teamId,
    value: teamId ? readPassedAt(eventId, teamId) : null,
  }));
  // Re-evaluate expiry when the 10-minute window ends.
  const [, setTick] = useState(0);

  const storedJoined = teamId ? readJoined(eventId, teamId) : false;
  const hasJoined = (joinedState.teamId === teamId && joinedState.value) || storedJoined;
  const passedAt =
    passedAtState.teamId === teamId ? passedAtState.value : teamId ? readPassedAt(eventId, teamId) : null;

  const now = db.now();
  const transfer = leadership?.transfer ?? null;
  const pendingTransfer =
    teamId && isPendingTransfer(transfer, guests, teamId, now) ? transfer : null;

  // Schedule a re-render right when a pending transfer expires.
  useEffect(() => {
    if (!pendingTransfer) return;
    const remaining = LEADERSHIP_TRANSFER_TTL_MS - (db.now() - pendingTransfer.at);
    const delay = Math.max(0, Math.min(remaining + 50, 2_147_483_647));
    const timer = window.setTimeout(() => setTick((t) => t + 1), delay);
    return () => window.clearTimeout(timer);
  }, [db, pendingTransfer]);

  const phoneLeader = effectiveLeaderId(team, leadership, guests);
  const leaderPhone = useLeaderPhone({
    db,
    eventId,
    teamId,
    leaderId: phoneLeader,
    ready,
    pendingTransfer: Boolean(pendingTransfer),
    legacyPassed: isPassedViewOnly(leadership?.current, passedAt),
  });
  const phoneStatus = leaderPhone.status;
  const ownController = () => {
    const c = leaderPhone.controller.current;
    return c && c.scope === eventId + '/' + teamId ? c : null;
  };

  // If this phone has not joined yet and there is no pending transfer once data is loaded,
  // record the "joined" note in localStorage (normal check-in or dead-phone QR flow).
  useEffect(() => {
    if (!ready || !teamId) return;
    if (hasJoined || pendingTransfer) return;
    writeJoined(eventId, teamId);
  }, [ready, eventId, teamId, hasJoined, pendingTransfer]);

  const effectiveLeader = phoneLeader;
  const legacyViewOnly = isPassedViewOnly(leadership?.current, passedAt);
  const isViewOnly = phoneStatus === 'fallback' ? legacyViewOnly : phoneStatus === 'signed-out';
  const showNameForm =
    phoneStatus === 'fallback'
      ? Boolean(ready && pendingTransfer && (legacyViewOnly || !hasJoined))
      : Boolean(ready && pendingTransfer && phoneStatus === 'waiting');

  const passedToName =
    isViewOnly && leadership?.current?.guestId
      ? (guests?.[leadership.current.guestId]?.fullName ?? 'another member')
      : null;

  async function startPass(toGuestId: string): Promise<void> {
    if (!teamId) return;
    const at = db.now();
    await db.set(leadershipPath(eventId, teamId) + '/transfer', { toGuestId, at });
    writeJoined(eventId, teamId);
    setJoinedState({ teamId, value: true });
    writePassedAt(eventId, teamId, at);
    setPassedAtState({ teamId, value: at });
  }

  async function cancelPass(): Promise<void> {
    if (!teamId) return;
    await db.set(leadershipPath(eventId, teamId) + '/transfer', null);
    writePassedAt(eventId, teamId, null);
    setPassedAtState({ teamId, value: null });
  }

  async function acceptPass(typedName: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!teamId) return { ok: false, error: NAME_MISMATCH_ERROR };
    const currentNow = db.now();
    if (!isPendingTransfer(transfer, guests, teamId, currentNow)) {
      return { ok: false, error: 'This leadership pass has expired or was cancelled.' };
    }
    const targetGuest = guests?.[transfer.toGuestId];
    if (!targetGuest || !leaderNamesMatch(typedName, targetGuest.fullName)) {
      return { ok: false, error: NAME_MISMATCH_ERROR };
    }
    // Atomic update: write current and remove transfer together, and make this the leader phone.
    const c = ownController();
    const oldUpdate = () =>
      db.update(leadershipPath(eventId, teamId), {
        current: { guestId: transfer.toGuestId, at: transfer.at },
        transfer: null,
      });
    c?.begin();
    let next: LeaderPhone | null = null;
    let fallback = !c || c.isFallback();
    try {
      if (fallback) {
        await oldUpdate();
      } else {
        let previous: LeaderPhone | null = null;
        try {
          previous = await db.get<LeaderPhone>(leaderPhonePath(eventId, teamId));
        } catch (e) {
          if (!isRefused(e)) throw e;
        }
        next = {
          phone: getPhoneId(),
          guestId: transfer.toGuestId,
          at: nextLeaderPhoneTime(db, previous),
        };
        try {
          await db.update('events/' + eventId, {
            ['leadership/' + teamId + '/current']: { guestId: transfer.toGuestId, at: transfer.at },
            ['leadership/' + teamId + '/transfer']: null,
            ['leaderPhones/' + teamId]: next,
          });
        } catch (e) {
          if (!isRefused(e)) throw e;
          // The new rules may not be published yet: pass leadership as before.
          await oldUpdate();
          fallback = true;
          next = null;
        }
      }
    } catch (e) {
      c?.end();
      throw e;
    }
    writeJoined(eventId, teamId);
    setJoinedState({ teamId, value: true });
    writePassedAt(eventId, teamId, null);
    setPassedAtState({ teamId, value: null });
    c?.end(fallback ? { fallback: true } : { record: next ?? undefined, previousLeader: effectiveLeader });
    return { ok: true };
  }

  /** A signed out phone comes back with the full name of the current leader. */
  async function returnAsLeader(typedName: string): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!teamId) return { ok: false, error: NAME_MISMATCH_ERROR };
    if (isPendingTransfer(transfer, guests, teamId, db.now())) {
      const target = guests?.[transfer.toGuestId];
      if (target && leaderNamesMatch(typedName, target.fullName)) return acceptPass(typedName);
    }
    const leaderId = await readEffectiveLeader(db, eventId, teamId);
    const leader = leaderId ? await db.get<NonNullable<GuestMap>[string]>(`events/${eventId}/guests/${leaderId}`) : null;
    if (!leaderId || !leader || !leaderNamesMatch(typedName, leader.fullName)) {
      return { ok: false, error: NAME_MISMATCH_ERROR };
    }
    const c = ownController();
    c?.begin();
    try {
      const result = await claimLeaderPhone(db, eventId, teamId, leaderId, false);
      writeJoined(eventId, teamId);
      setJoinedState({ teamId, value: true });
      writePassedAt(eventId, teamId, null);
      setPassedAtState({ teamId, value: null });
      c?.end({ record: result.value ?? undefined, previousLeader: effectiveLeader });
    } catch (e) {
      if (isRefused(e)) {
        c?.end({ fallback: true });
        writePassedAt(eventId, teamId, null);
        setPassedAtState({ teamId, value: null });
      } else {
        c?.end();
        throw e;
      }
    }
    return { ok: true };
  }

  return {
    effectiveLeader,
    pendingTransfer,
    isViewOnly,
    showNameForm,
    passedToName,
    startPass,
    cancelPass,
    acceptPass,
    phoneStatus,
    phoneRecord: leaderPhone.record,
    returnAsLeader,
  };
}
