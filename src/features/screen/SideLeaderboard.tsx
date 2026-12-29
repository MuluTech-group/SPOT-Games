import { useEffect, useMemo, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import { SCREEN_GAME_HEADERS, computeGameTotals, type ScreenGame } from '../../lib/domain/score';
import {
  HIDDEN_MESSAGE,
  NO_PLACE,
  buildBoardRows,
  buildHiddenBoardRows,
  hasPoints,
  isPodium,
  type BoardDisplaySettings,
  type BoardRow,
} from '../board/boardData';
import { bonusOrderPath } from '../bonus-host/bonusData';
import { useRankSecret } from '../bonus-host/useRankSecret';
import { useDbValue, useFlipReorder, usePrefersReducedMotion } from '../board/useBoard';
import {
  SIDE_BOARD_HIGHLIGHT_MS,
  SIDE_BOARD_PAGE_MS,
  SIDE_BOARD_PAGE_SIZE,
  clampPageIndex,
  computeScoreDeltas,
  formatDelta,
  isTimerInLastSeconds,
  nextPageIndex,
  pageCount,
  pageSlice,
} from './sideBoardData';
import { teamLabelParts } from '../../lib/domain/nickname';
import { Icon } from '../../components/Icon';
import { JoinQr } from '../../components/JoinQr';
import { TeamColorSquare } from '../board/TeamColorSquare';
import { useNicknames } from '../../components/useNicknames';
import './side-board.css';

function isHiddenFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

export interface SideLeaderboardProps {
  db: Db;
  eventId: string;
  /** Status of the active game ("open", "locked", "revealed", etc.). */
  timerStatus?: unknown;
  /** End timestamp (ms) of the active game's timer, if any. */
  timerEndsAt?: unknown;
  /** The game on screen, which decides the header and points of the "this game" column. */
  game?: ScreenGame | null;
}

interface ScoreTracker {
  initialized: boolean;
  totals: Record<string, number>;
  totalsKey: string;
  highlights: Record<string, number>;
  highlightSeq: number;
  pageResetSeq: number;
}

const INITIAL_TRACKER: ScoreTracker = {
  initialized: false,
  totals: {},
  totalsKey: '',
  highlights: {},
  highlightSeq: 0,
  pageResetSeq: 0,
};

/**
 * Compact, full-roster leaderboard panel shown beside games on /screen.
 * Uses the same ranking and color rules as /board, paginates 15 teams at a time
 * every 8 seconds (pausing in the last 10 seconds of a timer), and highlights
 * newly scored teams for 2 seconds while returning to page 1.
 */
export function SideLeaderboard({ db, eventId, timerStatus, timerEndsAt, game = null }: SideLeaderboardProps) {
  const display = useDbValue<BoardDisplaySettings>(db, eventPath('display', eventId));
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const tieOrder = useDbValue<unknown>(db, bonusOrderPath(eventId));
  const reducedMotion = usePrefersReducedMotion();
  const nicknames = useNicknames(db, eventId);
  const listRef = useRef<HTMLOListElement | null>(null);

  // The same rule as the leaderboard: no ranks and no points while the bonus round decides a tie (#221).
  const rankSecret = useRankSecret(db, eventId);
  const hidden = isHiddenFlag(display.value?.boardHidden) || rankSecret.secret;
  const loaded = teams.loaded && scoreLog.loaded && rankSecret.loaded;

  const rankedRows = useMemo(
    () => buildBoardRows(teams.value, scoreLog.value, settings.value?.teamColors, undefined, tieOrder.value),
    [teams.value, scoreLog.value, settings.value, tieOrder.value],
  );
  const gameTotals = useMemo(
    () => (game ? computeGameTotals(scoreLog.value, game, settings.value?.scoring) : {}),
    [scoreLog.value, game, settings.value],
  );
  const hiddenRows = useMemo(
    () => buildHiddenBoardRows(teams.value, settings.value?.teamColors),
    [teams.value, settings.value],
  );

  const { currentTotals, currentTotalsKey } = useMemo(() => {
    const totals: Record<string, number> = {};
    const parts: string[] = [];
    for (const r of rankedRows) {
      totals[r.teamId] = r.total;
      parts.push(r.teamId + ':' + r.total);
    }
    return { currentTotals: totals, currentTotalsKey: parts.join('|') };
  }, [rankedRows]);

  const [tracker, setTracker] = useState<ScoreTracker>(INITIAL_TRACKER);
  const [page, setPage] = useState(0);

  if (loaded) {
    if (!tracker.initialized) {
      setTracker({
        initialized: true,
        totals: currentTotals,
        totalsKey: currentTotalsKey,
        highlights: {},
        highlightSeq: 0,
        pageResetSeq: 0,
      });
    } else if (tracker.totalsKey !== currentTotalsKey) {
      const deltas = hidden ? {} : computeScoreDeltas(tracker.totals, rankedRows);
      const hasChanges = Object.keys(deltas).length > 0;
      setTracker({
        initialized: true,
        totals: currentTotals,
        totalsKey: currentTotalsKey,
        highlights: hasChanges ? { ...tracker.highlights, ...deltas } : hidden ? {} : tracker.highlights,
        highlightSeq: hasChanges ? tracker.highlightSeq + 1 : tracker.highlightSeq,
        pageResetSeq: hasChanges ? tracker.pageResetSeq + 1 : tracker.pageResetSeq,
      });
      if (hasChanges && page !== 0) {
        setPage(0);
      }
    }
  }

  // Clear highlight badges 2 seconds after the latest score change.
  const hasHighlights = Object.keys(tracker.highlights).length > 0;
  useEffect(() => {
    if (!hasHighlights) return;
    const id = window.setTimeout(() => {
      setTracker((prev) => (Object.keys(prev.highlights).length === 0 ? prev : { ...prev, highlights: {} }));
    }, SIDE_BOARD_HIGHLIGHT_MS);
    return () => window.clearTimeout(id);
  }, [tracker.highlightSeq, hasHighlights]);

  const allRows = hidden ? hiddenRows : rankedRows;
  const teamPages = pageCount(allRows.length, SIDE_BOARD_PAGE_SIZE);
  // Between questions, and while teams work on the verse, the second page is the QR code for lost
  // pages (#264). So nothing on the screen gets smaller for it.
  const withQr = loaded && (game === 'verse' || timerStatus === 'revealed');
  const totalPages = teamPages + (withQr ? 1 : 0);
  const safePage = clampPageIndex(page, totalPages);
  const onQrPage = withQr && safePage === 1;
  const visibleRows = pageSlice(allRows, withQr && safePage > 1 ? safePage - 1 : safePage, SIDE_BOARD_PAGE_SIZE);

  const timerRef = useRef({ status: timerStatus, endsAt: timerEndsAt });
  useEffect(() => {
    timerRef.current = { status: timerStatus, endsAt: timerEndsAt };
  }, [timerStatus, timerEndsAt]);

  useEffect(() => {
    if (totalPages <= 1) return;
    const id = window.setInterval(() => {
      const now = db.now ? db.now() : Date.now();
      if (isTimerInLastSeconds(timerRef.current.status, timerRef.current.endsAt, now)) return;
      setPage((p) => nextPageIndex(p, totalPages));
    }, SIDE_BOARD_PAGE_MS);
    return () => window.clearInterval(id);
  }, [db, totalPages, tracker.pageResetSeq]);

  const activeHighlights = hidden ? {} : tracker.highlights;
  const orderKey =
    visibleRows.map((r) => r.teamId + ':' + ('rank' in r ? r.rank : '')).join('|') + '#p' + safePage;
  useFlipReorder(listRef, orderKey, !reducedMotion && !hidden);

  const placed = hasPoints(rankedRows);
  const gameHeader = game ? SCREEN_GAME_HEADERS[game] : 'Game';

  return (
    <aside
      className={'side-board' + (hidden ? ' is-hidden-mode' : '')}
      data-testid="side-board"
      data-hidden={hidden}
      data-reduced-motion={reducedMotion}
      data-page={safePage + 1}
      data-pages={totalPages}
      aria-label="Leaderboard"
      data-game={game ?? undefined}
    >
      {onQrPage ? (
        <JoinQr testId="screen-join-qr" />
      ) : (
        <header className="side-board-header">
          <h2 className="side-board-title">Leaderboard</h2>
        </header>
      )}
      {hidden && !onQrPage ? (
        <p className="side-board-hidden-message" data-testid="side-board-hidden-message">
          {HIDDEN_MESSAGE}
        </p>
      ) : null}
      {onQrPage ? null : !loaded ? (
        <p className="side-board-empty muted">Loading…</p>
      ) : visibleRows.length === 0 ? (
        <p className="side-board-empty muted">No teams yet.</p>
      ) : (
        <>
        <div
          className={'side-board-cols side-board-cols-head' + (hidden ? ' is-score-hidden' : '')}
          data-testid="side-board-columns"
          aria-hidden="true"
        >
          {hidden ? null : <span className="side-board-rank" />}
          <span className="side-board-col-team">Team</span>
          {hidden ? null : (
            <>
              <span className="side-board-col-game" data-testid="side-board-game-header">
                {gameHeader}
              </span>
              <span className="side-board-col-total">Total</span>
            </>
          )}
        </div>
        <ol ref={listRef} className="side-board-list" data-testid="side-board-list">
          {visibleRows.map((row) => {
            const delta = activeHighlights[row.teamId];
            const ranked: BoardRow | null = !hidden && 'rank' in row && 'total' in row ? (row as BoardRow) : null;
            const classes = [
              'side-board-row',
              'side-board-cols',
              ranked && isPodium(ranked) ? 'is-podium' : '',
              delta ? 'is-changed' : '',
              hidden ? 'is-score-hidden' : '',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <li
                key={row.teamId}
                className={classes}
                data-testid="side-board-row"
                data-flip-key={row.teamId}
                data-team={row.teamId}
                data-rank={ranked ? ranked.rank : undefined}
                data-changed={delta ? 'true' : undefined}
              >
                {ranked ? (
                  <span className="side-board-rank" aria-label={placed ? 'Rank ' + ranked.rank : 'No rank yet'}>
                    {isPodium(ranked) ? (
                      <Icon name="crown" filled className={'side-board-crown side-board-crown-' + ranked.rank} />
                    ) : placed ? (
                      ranked.rank
                    ) : (
                      NO_PLACE
                    )}
                  </span>
                ) : null}
                <span className="side-board-team-cell" data-testid="side-board-team-cell" data-color={row.colorId}>
                  <TeamColorSquare colorHex={row.colorHex} colorId={row.colorId} />
                  <SideTeamName name={row.name} teamNumber={row.teamNumber} nickname={nicknames.of(row.teamId)} on={nicknames.on} />
                  {ranked && delta ? (
                    <span className="board-delta" data-testid="side-board-delta">
                      {formatDelta(delta)}
                    </span>
                  ) : null}
                </span>
                {ranked ? (
                  <>
                    <span className="side-board-col-game" data-testid="side-board-game-points">
                      {gameTotals[row.teamId] ?? 0}
                    </span>
                    <span className="side-board-col-total board-points" data-testid="board-points">
                      {ranked.total}
                    </span>
                  </>
                ) : null}
              </li>
            );
          })}
        </ol>
        </>
      )}
      {totalPages > 1 ? (
        <footer className="side-board-footer">
          <span className="side-board-pager" data-testid="side-board-pager">
            {safePage + 1} of {totalPages}
          </span>
        </footer>
      ) : null}
    </aside>
  );
}

/**
 * Team name in the side leaderboard (#148, #154, #200). Guests see only the nickname when the
 * team has one, otherwise the short name "Red-1". The short name is in its own span that never
 * shrinks. A nickname is in a span that may end with "..." when it is long.
 */
function SideTeamName({
  name,
  teamNumber,
  nickname,
  on,
}: {
  name: string;
  teamNumber?: number;
  nickname: string | null;
  on: boolean;
}) {
  const parts = teamLabelParts({ name, teamNumber }, nickname, { on });
  if (!parts.nickname) {
    return (
      <span className="board-team side-board-team">
        <span className="side-board-team-base">{parts.base}</span>
      </span>
    );
  }
  return (
    <span className="board-team side-board-team">
      <span className="side-board-team-nick">{parts.base}</span>
    </span>
  );
}
