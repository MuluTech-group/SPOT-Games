import { useEffect, useState, type CSSProperties } from 'react';
import { Icon } from '../../components/Icon';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { useNow } from '../../lib/db/useNow';
import { finalRaceOrder, raceOrder, type BonusScore } from '../../lib/domain/bonusRound';
import { compareTeams } from '../../lib/domain/teams';
import type { Team, TeamColor, TimerSettings } from '../../lib/domain/types';
import {
  BONUS_NAME,
  PRACTICE_LABEL,
  bonusGamePath,
  bonusPhase,
  bonusReadyPath,
  bonusSecondsLeft,
  bonusTimerSeconds,
  readBonusState,
  type BonusPhase,
} from '../bonus-host/bonusData';
import { useDbValue, usePrefersReducedMotion } from '../board/useBoard';
import { TeamColorSquare } from '../board/TeamColorSquare';
import { formatDelta } from './sideBoardData';
import './bonus-race.css';

/** How long "+3" or "-1" stays beside a score. */
export const CHANGE_MS = 900;
/** With nothing new for this long during the round, the screen says that it is catching up. */
export const QUIET_MS = 5000;
/** One column up to this many teams, then two. */
const ONE_COLUMN_MAX = 12;

interface Race {
  roundId: string | null;
  phase: BonusPhase;
  order: string[];
  scores: Record<string, BonusScore>;
  /** Teams whose score just changed, by how much. */
  changes: Record<string, number>;
  changeSeq: number;
  lastChangeAt: number;
}

const scoreOf = (scores: Record<string, BonusScore>, id: string) => scores[id]?.score ?? 0;
const sameScores = (ids: readonly string[], a: Record<string, BonusScore>, b: Record<string, BonusScore>) =>
  ids.every((id) => a[id]?.right === b[id]?.right && a[id]?.wrong === b[id]?.wrong);

/**
 * The live race of the bonus round on the big screen (#211). It never shows a question, an answer,
 * the tied place or a team's total: only the bonus score of each tied team, which starts at 0.
 */
export function BonusRace({ db, eventId }: { db: Db; eventId: string }) {
  const state = readBonusState(useDbValue<unknown>(db, bonusGamePath(eventId)).value);
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId)).value;
  const colors = useDbValue<TeamColor[]>(db, eventPath('settings/teamColors', eventId)).value;
  const ready = useDbValue<Record<string, number>>(db, bonusReadyPath(eventId, state.roundId ?? '_none')).value;
  const timers = useDbValue<Partial<TimerSettings>>(db, eventPath('settings/timers', eventId));
  const nicknames = useNicknames(db, eventId);
  const reducedMotion = usePrefersReducedMotion();
  const now = useNow(db, 100);
  const phase = bonusPhase(state, now);

  // Team numbers decide the order at 0, and the order in the page never changes: rows only slide.
  const teamIds = [...state.teamIds].sort((a, b) =>
    teams?.[a] && teams[b] ? compareTeams(teams[a], teams[b]) : a.localeCompare(b),
  );

  const [race, setRace] = useState<Race>(() => ({
    roundId: null,
    phase: 'closed',
    order: [],
    scores: {},
    changes: {},
    changeSeq: 0,
    lastChangeAt: 0,
  }));
  const sameTeams = race.order.length === teamIds.length && teamIds.every((id) => race.order.includes(id));
  if (race.roundId !== state.roundId || !sameTeams) {
    setRace({
      roundId: state.roundId,
      phase,
      order: phase === 'done' ? finalRaceOrder(teamIds, state.scores) : raceOrder(teamIds, state.scores),
      scores: state.scores,
      changes: {},
      changeSeq: 0,
      lastChangeAt: now,
    });
  } else if (race.phase !== phase) {
    // At 0:00 the rows freeze. The result comes when the late answers are counted.
    setRace({
      ...race,
      phase,
      ...(phase === 'done' ? { order: finalRaceOrder(race.order, state.scores), scores: state.scores, changes: {} } : {}),
      ...(phase === 'open' ? { lastChangeAt: now } : {}),
    });
  } else if (phase === 'open' && !sameScores(teamIds, race.scores, state.scores)) {
    const changes = { ...race.changes };
    for (const id of teamIds) {
      const by = scoreOf(state.scores, id) - scoreOf(race.scores, id);
      if (by !== 0) changes[id] = by;
    }
    setRace({
      ...race,
      order: raceOrder(race.order, state.scores),
      scores: state.scores,
      changes,
      changeSeq: race.changeSeq + 1,
      lastChangeAt: now,
    });
  }

  useEffect(() => {
    if (race.changeSeq === 0) return;
    const t = setTimeout(() => setRace((r) => ({ ...r, changes: {} })), CHANGE_MS);
    return () => clearTimeout(t);
  }, [race.changeSeq]);

  const columns = teamIds.length > ONE_COLUMN_MAX ? 2 : 1;
  const rows = Math.ceil(teamIds.length / columns);
  const best = Math.max(15, ...teamIds.map((id) => scoreOf(race.scores, id)));
  const seconds = bonusSecondsLeft(phase === 'countdown' ? state.opensAt : state.endsAt, now);

  const length = bonusTimerSeconds(timers.value);
  // The length shows once the saved timer is loaded, so the text never shows a wrong number.
  const offeredText =
    (timers.loaded ? length + (length === 1 ? ' second, ' : ' seconds, ') : '') + 'one tap per question, all teams start at 0';

  return (
    <section
      className="bonus-race"
      data-testid="bonus-race"
      data-phase={phase}
      data-many={teamIds.length > 8}
      data-reduced-motion={reducedMotion}
      style={{ '--rows': rows, '--columns': columns } as CSSProperties}
    >
      <header className="bonus-race-head">
        <div>
          <h1>
            <Icon name="bolt" size={40} filled /> {BONUS_NAME}
          </h1>
          <p>
            {phase === 'offered' ? offeredText : null}
            {phase === 'countdown' ? 'Get ready!' : null}
            {phase === 'open' ? 'Go! The questions are on the phones' : null}
            {phase === 'locked' ? 'Counting the last answers…' : null}
            {phase === 'done' ? 'Final result' : null}
            {state.practice ? ' · ' + PRACTICE_LABEL : ''}
          </p>
        </div>
        {phase === 'countdown' || phase === 'open' ? (
          <p className="bonus-race-timer" data-testid="bonus-race-timer" data-last={phase === 'open' && seconds <= 10}>
            {seconds}
          </p>
        ) : null}
        {phase === 'locked' ? (
          <p className="bonus-race-timer" data-testid="bonus-race-time-up">
            Time!
          </p>
        ) : null}
      </header>
      <ul className="bonus-race-rows">
        {teamIds.map((id) => {
          const position = Math.max(0, race.order.indexOf(id));
          const score = phase === 'offered' || phase === 'countdown' ? 0 : scoreOf(race.scores, id);
          const change = race.changes[id];
          const color = colors?.find((c) => c?.id === teams?.[id]?.color)?.hex ?? null;
          const s = race.scores[id];
          return (
            <li
              key={id}
              className={'bonus-race-row' + (change ? (change > 0 ? ' is-up' : ' is-down') : '')}
              data-testid="bonus-race-row"
              data-team={id}
              data-position={position + 1}
              style={
                {
                  '--row': position % rows,
                  '--column': Math.floor(position / rows),
                  '--bar': Math.max(0, score / best),
                  '--team': color ?? 'var(--text-muted)',
                } as CSSProperties
              }
            >
              <span className="bonus-race-bar" aria-hidden="true" />
              <TeamColorSquare colorHex={color} colorId={teams?.[id]?.color ?? ''} />
              <span className="bonus-race-name">
                <TeamLabel team={teams?.[id]} nickname={nicknames.of(id)} on={nicknames.on} />
              </span>
              {phase === 'offered' && ready?.[id] ? <span className="bonus-race-note">Ready</span> : null}
              {phase === 'done' ? (
                <span className="bonus-race-note">
                  {s?.right ?? 0} right, {s?.wrong ?? 0} wrong
                </span>
              ) : null}
              {change ? (
                <span className="bonus-race-change" data-testid="bonus-race-change">
                  {formatDelta(change)}
                </span>
              ) : null}
              <span className="bonus-race-score" data-testid="bonus-race-score">
                {score}
              </span>
            </li>
          );
        })}
      </ul>
      {phase === 'open' && now - race.lastChangeAt > QUIET_MS ? (
        <p className="bonus-race-quiet" role="status">
          Catching up…
        </p>
      ) : null}
    </section>
  );
}
