import { useEffect } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { feudGamePath } from '../family-feud-host/feudData';
import { winnersPublicPath } from '../winners/winnersData';
import {
  BONUS_GRACE_MS,
  bonusAnswersPath,
  bonusGamePath,
  bonusPlacesPath,
  bonusRoundPath,
  readBonusRound,
  readBonusState,
  type BonusRound,
  type BonusState,
} from './bonusData';
import { finishBonusRound, scoreRound, syncBonusOffer, writeLiveScores, type RoundAnswers } from './bonusGame';

/** Live scores are written at most 4 times a second. */
export const LIVE_SCORE_MS = 250;
/** How often a device that could not finish the round tries again. */
const RETRY_MS = 2000;
/** Several scores saved together lead to one check for ties. */
const OFFER_DELAY_MS = 200;

const quiet = (p: Promise<unknown>) => void p.catch(() => undefined);

/** Scores one round while it runs, and saves the result when the last late answers are in. */
function runRound(db: Db, eventId: string, state: BonusState): () => void {
  const roundId = state.roundId!;
  let round: BonusRound | null = null;
  let answers: RoundAnswers = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastWrite = 0;
  let writing = false;

  const write = () => {
    timer = null;
    if (!round) return;
    lastWrite = Date.now();
    writing = true;
    quiet(writeLiveScores(db, eventId, roundId, scoreRound(state, round, answers)).finally(() => (writing = false)));
  };
  const schedule = () => {
    if (!round || timer !== null) return;
    timer = setTimeout(() => (writing ? ((timer = null), schedule()) : write()), Math.max(0, lastWrite + LIVE_SCORE_MS - Date.now()));
  };
  const stops = [
    db.subscribe<unknown>(bonusRoundPath(eventId, roundId), (raw) => {
      round = readBonusRound(raw);
      if (answers) schedule();
    }),
    db.subscribe<RoundAnswers>(bonusAnswersPath(eventId, roundId), (value) => {
      answers = value;
      if (answers) schedule();
    }),
  ];
  // A short moment longer than the rules accept late answers, so none arrives after the count.
  const finishAt = (state.endsAt ?? 0) + BONUS_GRACE_MS + 250;
  let retry: ReturnType<typeof setTimeout> | null = null;
  const finish = () => {
    quiet(finishBonusRound(db, eventId));
    retry = setTimeout(finish, RETRY_MS);
  };
  retry = setTimeout(finish, Math.max(0, finishAt - db.now()));

  return () => {
    for (const stop of stops) stop();
    if (timer !== null) clearTimeout(timer);
    if (retry !== null) clearTimeout(retry);
  };
}

/**
 * Keeps the bonus round going on every staff device with a host page or the big screen open: calls
 * tied teams when Family Feud ends, writes the live scores and saves the result. Every device works
 * out the same values, so it does no harm when several do it, and none of them is needed.
 */
export function startBonusRunner(db: Db, eventId: string): () => void {
  let runningId: string | null = null;
  let stopRound: (() => void) | null = null;
  let offerTimer: ReturnType<typeof setTimeout> | null = null;

  const checkOffer = () => {
    if (offerTimer !== null) clearTimeout(offerTimer);
    offerTimer = setTimeout(() => quiet(syncBonusOffer(db, eventId)), OFFER_DELAY_MS);
  };
  const stops = [
    db.subscribe<unknown>(bonusGamePath(eventId), (raw) => {
      const state = readBonusState(raw);
      const id = state.status === 'running' ? state.roundId : null;
      if (id === runningId) return;
      stopRound?.();
      stopRound = id ? runRound(db, eventId, state) : null;
      runningId = id;
    }),
    db.subscribe(feudGamePath(eventId) + '/endedAt', checkOffer),
    db.subscribe(winnersPublicPath(eventId) + '/step', checkOffer),
    db.subscribe(eventPath('scoreLog', eventId), checkOffer),
    db.subscribe(bonusPlacesPath(eventId), checkOffer),
  ];
  return () => {
    for (const stop of stops) stop();
    stopRound?.();
    if (offerTimer !== null) clearTimeout(offerTimer);
  };
}

export function useBonusRunner(db: Db, eventId: string): void {
  useEffect(() => startBonusRunner(db, eventId), [db, eventId]);
}
