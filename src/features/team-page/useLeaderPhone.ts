import { useEffect, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
import {
  decideLeaderPhone,
  isLeaderPhone,
  joinedStorageKey,
  leaderPhonePath,
  type LeaderPhone,
} from '../../lib/domain/leadership';
import {
  claimLeaderPhone,
  clearPhoneSession,
  getPhoneId,
  readPhoneNote,
  setPhoneSession,
  writePhoneNote,
} from '../../lib/domain/leaderPhone';

export type LeaderPhoneStatus = 'loading' | 'active' | 'signed-out' | 'waiting' | 'fallback';

interface PhoneView {
  scope: string | null;
  status: LeaderPhoneStatus;
  record: LeaderPhone | null;
}

export interface LeaderPhoneController {
  scope: string;
  /** An explicit change (pass or return by name) is starting. */
  begin: () => void;
  /** The explicit change ended. record: this phone's new record; null with no fallback: nothing changed. */
  end: (result?: { record?: LeaderPhone; fallback?: boolean; previousLeader?: string | null }) => void;
  isFallback: () => boolean;
  evaluate: () => void;
}

interface Input {
  db: Db;
  eventId: string;
  teamId: string | null;
  leaderId: string | null;
  ready: boolean;
  pendingTransfer: boolean;
  legacyPassed: boolean;
}

/** Writes of the first decision that are still running (React StrictMode mounts effects twice). */
const running = new WeakMap<Db, Map<string, { promise: Promise<void> }>>();

export function useLeaderPhone(input: Input) {
  const { db, eventId, teamId, ready, leaderId, pendingTransfer, legacyPassed } = input;
  const scope = teamId ? eventId + '/' + teamId : null;
  const latest = useRef(input);
  // Declared first, so every later effect sees the newest values.
  useEffect(() => {
    latest.current = input;
  });
  const controller = useRef<LeaderPhoneController | null>(null);
  const [view, setView] = useState<PhoneView>({ scope: null, status: 'loading', record: null });

  useEffect(() => {
    if (!ready || !teamId || !scope) return;
    const id: string = teamId;
    let stopped = false;
    let loaded = false;
    let initialized = false;
    let claiming = false;
    let waiting = false;
    let noLeader = false;
    let fallback = false;
    let busy = false;
  let transitionTo: { from: string | null; to: string } | null = null;
    let record: LeaderPhone | null = null;
    let status: LeaderPhoneStatus = 'loading';
    const phone = getPhoneId();

    let joinedAtStart = false;
    try {
      joinedAtStart = window.localStorage.getItem(joinedStorageKey(eventId, id)) === '1';
    } catch {
      // Without storage this page is treated as a new phone.
    }
    const passedAtStart = latest.current.legacyPassed;

    const publish = (next: LeaderPhoneStatus) => {
      status = next;
      if (!stopped) setView({ scope, status: next, record });
    };

    const enableFallback = () => {
      fallback = true;
      clearPhoneSession(db, eventId, id);
      publish('fallback');
    };

    const signOut = () => {
      const note = readPhoneNote(eventId, id);
      if (note?.state !== 'signed-out') {
        writePhoneNote(eventId, id, {
          state: 'signed-out',
          guestId: note?.guestId ?? record?.guestId ?? '',
        });
      }
      setPhoneSession(db, eventId, id, null);
      initialized = true;
      waiting = false;
      publish('signed-out');
    };

    const claim = (onlyIfEmpty: boolean) => {
      const leader = latest.current.leaderId;
      if (!leader) return;
      let map = running.get(db);
      if (!map) {
        map = new Map();
        running.set(db, map);
      }
      const claims = map;
      claiming = true;
      const before = claims.get(scope)?.promise;
      const task = (async () => {
        if (before) await before;
        // The same phone may already have claimed the record in an earlier mount.
        if (before && !stopped) {
          const now = await db.get<LeaderPhone>(leaderPhonePath(eventId, id));
          if (isLeaderPhone(now, phone, latest.current.leaderId)) {
            record = now;
            return;
          }
        }
        const result = await claimLeaderPhone(db, eventId, id, leader, onlyIfEmpty);
        if (result.committed && result.value) {
          writePhoneNote(eventId, id, { state: 'active', guestId: result.value.guestId });
        }
        if (result.value) {
          // Keep a newer record if the subscription already reported one.
          if (!record || record.at <= result.value.at || !result.committed) record = result.value;
        }
      })();
      const entry = { promise: task.catch(() => undefined) };
      claims.set(scope, entry);
      task
        .then(() => {
          claiming = false;
          initialized = true;
          if (!stopped) evaluate();
        })
        .catch(() => {
          claiming = false;
          initialized = true;
          // If the new rules are not published yet, the page works as before.
          if (!stopped) enableFallback();
        })
        .finally(() => {
          if (claims.get(scope) === entry) claims.delete(scope);
        });
    };

    function evaluate() {
      if (stopped || !loaded || fallback || busy || claiming) return;
      let leader = latest.current.leaderId;
      if (transitionTo) {
        if (leader === transitionTo.from) leader = transitionTo.to;
        else transitionTo = null;
      }
      const note = readPhoneNote(eventId, id);

      if (waiting) {
        if (latest.current.pendingTransfer) return;
        waiting = false;
        initialized = true;
        // The pass was cancelled or expired: this phone takes the team only if no phone has it.
        if (!record && leader) claim(true);
        else if (!record) {
          noLeader = true;
          publish('active');
        } else signOut();
        return;
      }

      if (!initialized || (noLeader && leader)) {
        if (!leader && !record) {
          // No leader has been chosen yet: the page works as before until there is one.
          noLeader = true;
          initialized = true;
          clearPhoneSession(db, eventId, id);
          publish('active');
          return;
        }
        const firstLeader = noLeader;
        noLeader = false;
        const action = decideLeaderPhone({
          record,
          phone,
          leaderId: leader,
          note,
          legacyJoined: joinedAtStart || firstLeader,
          legacyPassed: passedAtStart,
          pendingTransfer: latest.current.pendingTransfer,
        });
        if (action === 'active' && record) {
          initialized = true;
          writePhoneNote(eventId, id, { state: 'active', guestId: record.guestId });
          setPhoneSession(db, eventId, id, record);
          publish('active');
        } else if (action === 'claim' || action === 'take-empty') {
          if (leader) claim(action === 'take-empty');
          else signOut();
        } else if (action === 'wait-for-pass') {
          waiting = true;
          publish('waiting');
        } else {
          signOut();
        }
        return;
      }

      if (noLeader) return;
      if (status === 'signed-out') return;
      if (record && isLeaderPhone(record, phone, leader) && note?.state !== 'signed-out') {
        if (note?.state !== 'active' || note.guestId !== record.guestId) {
          writePhoneNote(eventId, id, { state: 'active', guestId: record.guestId });
        }
        setPhoneSession(db, eventId, id, record);
        publish('active');
      } else {
        signOut();
      }
    }

    const unsubscribe = db.subscribe<LeaderPhone>(
      leaderPhonePath(eventId, id),
      (value) => {
        if (stopped) return;
        loaded = true;
        record = value;
        evaluate();
      },
      () => {
        if (stopped || fallback) return;
        const leader = latest.current.leaderId;
        if (!leader || readPhoneNote(eventId, id)?.state === 'signed-out') {
          enableFallback();
          return;
        }
        // Try writing. When the new rules are not published yet, this is refused and the page works as before.
        claiming = true;
        claimLeaderPhone(db, eventId, id, leader, true)
          .then((result) => {
            claiming = false;
            if (stopped) return;
            loaded = true;
            record = result.value;
            if (result.committed && result.value) {
              writePhoneNote(eventId, id, { state: 'active', guestId: result.value.guestId });
            }
            evaluate();
          })
          .catch(() => {
            claiming = false;
            if (!stopped) enableFallback();
          });
      },
    );

    const own: LeaderPhoneController = {
      scope,
      evaluate,
      begin: () => {
        busy = true;
      },
      end: (result) => {
        busy = false;
        if (result?.fallback) {
          waiting = false;
          initialized = true;
          enableFallback();
          return;
        }
        if (result?.record) {
          const r = result.record;
          transitionTo =
            result.previousLeader !== undefined && result.previousLeader !== r.guestId && latest.current.leaderId !== r.guestId
              ? { from: result.previousLeader, to: r.guestId }
              : null;
          if (!record || record.at <= r.at) record = r;
          writePhoneNote(eventId, id, { state: 'active', guestId: r.guestId });
          waiting = false;
          noLeader = false;
          initialized = true;
          status = 'loading';
        }
        evaluate();
      },
      isFallback: () => fallback,
    };
    controller.current = own;

    return () => {
      stopped = true;
      unsubscribe();
      if (controller.current === own) controller.current = null;
    };
  }, [db, eventId, teamId, ready, scope]);

  useEffect(() => {
    // Re-check when the leader or the pending pass changes.
    controller.current?.evaluate();
  }, [leaderId, pendingTransfer, legacyPassed, scope]);

  const current: PhoneView = view.scope === scope ? view : { scope, status: 'loading', record: null };
  return { status: current.status, record: current.record, controller };
}
