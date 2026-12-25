import { useEffect, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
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
}: EmojiAnswerOptions): EmojiAnswerState {
  const key = 'spot-games:emoji-answer:' + eventId + ':' + teamId + ':' + roundKey;
  const [local, setLocal] = useState(() => ({ key, tap: readTap(key) }));
  const [attempt, setAttempt] = useState(0);
  const sending = useRef(false);

  if (local.key !== key) setLocal({ key, tap: readTap(key) });

  // Once the database has a submitted answer, nothing on this phone can change it.
  const final = stored?.submittedAt != null;
  const tap = local.key === key && !final ? local.tap : null;

  useEffect(() => {
    if (!tap || !questionId || !open || !online || sending.current) return;
    sending.current = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    sendAnswer(db, eventId, questionId, teamId, tap)
      .then((result) => {
        if (result === 'late' || result === 'not-open') return;
        if (readTap(key)?.at === tap.at) writeTap(key, null);
        // A newer tap stays, and is sent next.
        setLocal((now) => (now.key === key && now.tap === tap ? { key, tap: null } : now));
      })
      .catch(() => {
        retry = setTimeout(() => setAttempt((n) => n + 1), RESEND_MS);
      })
      .finally(() => {
        sending.current = false;
        if (!retry) setAttempt((n) => n + 1);
      });
  }, [attempt, db, eventId, key, online, open, questionId, tap, teamId]);

  const choice = tap?.choice ?? stored?.choice ?? null;
  const submitted = final || tap?.submit === true;

  function save(next: AnswerTap) {
    writeTap(key, next);
    setLocal({ key, tap: next });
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
