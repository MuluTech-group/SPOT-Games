import { useEffect, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { canReplaceAnswer, getPhoneSession, isRefused, phoneTag } from '../../lib/domain/leaderPhone';
import type { Choice, EmojiAnswer } from '../emoji-host/emojiData';
import { sendAnswer, type AnswerTap } from '../emoji-host/emojiGame';

/** How long to wait before a failed send is tried again. */
export const RESEND_MS = 1500;

export interface EmojiAnswerOptions {
  db: Db;
  eventId: string;
  teamId: string;
  questionId: string | null;
  /** Different for every time a question is opened, so an old tap is never sent to a new round. */
  roundKey: string;
  /** What the database has for this team. */
  stored: EmojiAnswer | null;
  /** True while answers are taken. */
  open: boolean;
  online: boolean;
  /**
   * #150, practice only: the database holds an answer from an earlier practice round (a queued old
   * write landed late on the shared practice path). The answer this phone saved for this round is sent again.
   */
  overwrittenByOldRound?: boolean;
  /** #150, practice only: the id of the practice round on the phone. */
  practiceRound?: number;
}

export interface EmojiAnswerState {
  choice: Choice | null;
  submitted: boolean;
  /** True when the last tap has not reached the database (yet). */
  unsent: boolean;
  choose: (choice: Choice) => void;
  submit: () => void;
}

function readTap(key: string): AnswerTap | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? 'null') as AnswerTap | null;
    return raw && typeof raw.choice === 'string' && typeof raw.at === 'number' ? raw : null;
  } catch {
    return null;
  }
}

function writeTap(key: string, tap: AnswerTap | null): void {
  try {
    if (tap) window.localStorage.setItem(key, JSON.stringify(tap));
    else window.localStorage.removeItem(key);
  } catch {
    // No storage: the tap is still sent, it only does not survive a reload.
  }
}

/**
 * The team's choice for one emoji question. Every tap is kept on the phone until
 * the database has it, so a lost connection or a reload does not lose it. Taps
 * are sent one at a time, newest last.
 */
export function useEmojiAnswer({
  db,
  eventId,
  teamId,
  questionId,
  roundKey,
  stored,
  open,
  online,
  overwrittenByOldRound = false,
  practiceRound,
}: EmojiAnswerOptions): EmojiAnswerState {
  const key = 'spot-games:emoji-answer:' + eventId + ':' + teamId + ':' + roundKey;
  const [local, setLocal] = useState(() => ({ key, tap: readTap(key) }));
  const [attempt, setAttempt] = useState(0);
  const sending = useRef(false);
  const savedKey = key + ':saved';

  if (local.key !== key) setLocal({ key, tap: readTap(key) });

  // Once the database has a submitted answer, nothing on this phone can change it.
  const final = stored?.submittedAt != null;
  // #263: a tap kept by this phone before another phone saved an answer is not sent again.
  const localTap = local.key === key && !final ? local.tap : null;
  const tap = localTap && !canReplaceAnswer(stored, localTap) ? null : localTap;

  useEffect(() => {
    if (!tap || !questionId || !open || !online || sending.current) return;
    sending.current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    sendAnswer(db, eventId, questionId, teamId, tap, undefined, practiceRound)
      .then((result) => {
        if (result === 'late' || result === 'not-open') return;
        if (readTap(key)?.at === tap.at) writeTap(key, null);
        // Kept on the phone so it can be sent again if an old practice write overwrites it.
        if (result === 'saved') writeTap(key + ':saved', tap);
        // A newer tap stays, and is sent next.
        setLocal((now) => (now.key === key && now.tap === tap ? { key, tap: null } : now));
      })
      .catch((error: unknown) => {
        // A signed out phone stops sending when the database refused its late save.
        const session = getPhoneSession(db, eventId, teamId);
        if (session && !session.active && isRefused(error)) return;
        retry = setTimeout(() => setAttempt((n) => n + 1), RESEND_MS);
      })
      .finally(() => {
        sending.current = false;
        if (!retry) setAttempt((n) => n + 1);
      });
  }, [attempt, db, eventId, key, online, open, questionId, tap, teamId, practiceRound]);

  // #150: an old practice write replaced this round's answer. Send this phone's saved answer again.
  useEffect(() => {
    if (!overwrittenByOldRound || tap || !questionId || !open || !online || sending.current) return;
    const saved = readTap(savedKey);
    if (!saved || !canReplaceAnswer(stored, saved)) return;
    sending.current = true;
    sendAnswer(db, eventId, questionId, teamId, saved, undefined, practiceRound)
      .catch(() => undefined)
      .finally(() => {
        sending.current = false;
      });
  }, [overwrittenByOldRound, tap, questionId, open, online, db, eventId, teamId, savedKey, stored, practiceRound]);

  const kept = overwrittenByOldRound && !tap ? readTap(savedKey) : null;
  const choice = tap?.choice ?? kept?.choice ?? stored?.choice ?? null;
  const submitted = final || tap?.submit === true || kept?.submit === true;

  function save(next: AnswerTap) {
    const tagged = { ...next, ...phoneTag(db, eventId, teamId) };
    writeTap(key, tagged);
    setLocal({ key, tap: tagged });
  }

  return {
    choice,
    submitted,
    unsent: tap !== null,
    choose: (next) => {
      if (open && !submitted && next !== choice) save({ choice: next, at: db.now(), submit: false });
    },
    submit: () => {
      if (open && !submitted && choice) save({ choice, at: db.now(), submit: true });
    },
  };
}
