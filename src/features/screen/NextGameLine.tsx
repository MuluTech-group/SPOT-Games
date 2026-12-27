import { useEffect, useState } from 'react';
import type { Db } from '../../lib/db/types';
import type { ScoreEntry, ScoringSettings } from '../../lib/domain/types';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../team-page/useDbValue';
import { findNextGame, gamesWithScores, type NextGame } from '../../lib/domain/gamePoints';
import { phaseOf as emojiPhaseOf } from '../emoji-host/emojiData';
import { phaseOf as feudPhaseOf } from '../family-feud-host/feudData';
import { versePhaseOf } from '../verse-panel/verseData';

/**
 * T61: between games, the leaderboard view of the big screen shows the next
 * game's total, for example "Next: Family Feud, up to 840 points".
 * Not shown while the event has no teams.
 * The big screen is a staff page, so it may read the questions to add them up.
 */
export function NextGameLine({ db, eventId }: { db: Db; eventId: string }) {
  const emoji = useDbValue<unknown>(db, eventPath('games/emoji/status', eventId));
  const feud = useDbValue<unknown>(db, eventPath('games/family-feud/status', eventId));
  const verse = useDbValue<unknown>(db, eventPath('games/verse/status', eventId));
  const emojiPoints = useDbValue<unknown>(db, eventPath('games/emoji/points', eventId));
  const feudPoints = useDbValue<unknown>(db, eventPath('games/family-feud/points', eventId));
  const emojiContent = useDbValue<unknown>(db, eventPath('content/emoji', eventId));
  const feudContent = useDbValue<unknown>(db, eventPath('content/feud', eventId));
  const scoring = useDbValue<ScoringSettings>(db, eventPath('settings/scoring', eventId));
  const rankPoints = useDbValue<unknown>(db, eventPath('settings/feudRankPoints', eventId));
  const plan = useDbValue<unknown>(db, eventPath('settings/nightPlan', eventId));
  const teams = useDbValue<Record<string, unknown>>(db, eventPath('teams', eventId));
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const hasTeams = Object.keys(teams.value ?? {}).length > 0;

  const anyGameOpen =
    emojiPhaseOf(emoji.value) !== 'closed' ||
    feudPhaseOf(feud.value) !== 'closed' ||
    versePhaseOf(verse.value) === 'open';

  const key = JSON.stringify([
    emoji.value, feud.value, verse.value, emojiPoints.value, feudPoints.value,
    emojiContent.value, feudContent.value, scoring.value, rankPoints.value, plan.value,
    gamesWithScores(scoreLog.value, scoring.value),
  ]);
  const [next, setNext] = useState<NextGame | null>(null);
  useEffect(() => {
    let live = true;
    findNextGame(db, eventId)
      .then((n) => {
        if (live) setNext(n);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [db, eventId, key]);

  if (anyGameOpen || !hasTeams || !next) return null;
  return (
    <p className="screen-next-game" data-testid="screen-next-game">
      Next: {next.name}, up to {next.total} points
    </p>
  );
}
