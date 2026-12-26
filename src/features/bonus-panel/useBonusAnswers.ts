import { useEffect, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { readBonusAnswers, type BonusAnswer, type BonusChoice, type TeamBonusAnswers } from '../../lib/domain/bonusRound';
import { bonusTeamAnswersPath } from '../bonus-host/bonusData';
import { sendBonusAnswer } from '../bonus-host/bonusGame';
import { useDbValue, useOnline } from '../team-page/useDbValue';

export const RESEND_MS = 1000;

/** One tap kept on the phone. `sent` is true once there is nothing more to do for it. */
type SavedTap = BonusAnswer & { sent?: boolean };
type Taps = Record<string, SavedTap>;

function readTaps(key: string): Taps {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Taps) : {};
  } catch {
    return {};
  }
}

function writeTaps(key: string, taps: Taps): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(taps));
  } catch {
    // No storage: the answers are still sent, they only do not survive a reload.
  }
}

export interface BonusAnswers {
  /** False until the saved answers are read, so a second phone goes on at the right question. */
  loaded: boolean;
  isAnswered: (question: number) => boolean;
  answer: (question: number, choice: BonusChoice) => void;
  /** True while a tap has not reached the database. */
  unsent: boolean;
}

/**
 * The answers of one team in one round. Every tap is kept on the phone with its time and sent in
 * the background, so a slow or lost connection never holds up the next question.
 */
export function useBonusAnswers(db: Db, eventId: string, teamId: string, roundId: string, endsAt: number): BonusAnswers {
  const key = 'spot-games:bonus:' + eventId + ':' + teamId + ':' + roundId;
  const stored = useDbValue<TeamBonusAnswers>(db, bonusTeamAnswersPath(eventId, roundId, teamId));
  const saved = readBonusAnswers(stored.value);
  const online = useOnline(db);
  const [taps, setTaps] = useState<Taps>(() => readTaps(key));
  const [attempt, setAttempt] = useState(0);
  const sending = useRef(new Set<string>());

  useEffect(() => {
    if (!online) return;
    for (const [question, tap] of Object.entries(taps)) {
      if (tap.sent || sending.current.has(question)) continue;
      sending.current.add(question);
      sendBonusAnswer(db, eventId, { roundId, endsAt }, teamId, Number(question), tap)
        .then(() => {
          setTaps((now) => {
            const next = { ...now, [question]: { ...now[question], sent: true } };
            writeTaps(key, next);
            return next;
          });
          sending.current.delete(question);
        })
        .catch(() => {
          setTimeout(() => {
            sending.current.delete(question);
            setAttempt((n) => n + 1);
          }, RESEND_MS);
        });
    }
  }, [attempt, db, endsAt, eventId, key, online, roundId, taps, teamId]);

  return {
    loaded: stored.loaded || Object.keys(taps).length > 0,
    isAnswered: (question) => question in taps || saved.has(question),
    answer: (question, choice) => {
      const next = { ...taps, [question]: { choice, at: db.now() } };
      writeTaps(key, next);
      setTaps(next);
    },
    unsent: Object.values(taps).some((t) => !t.sent),
  };
}
