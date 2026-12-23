import { useEffect, useMemo, useRef, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import {
  HIDDEN_MESSAGE,
  buildBoardRows,
  buildHiddenBoardRows,
  type BoardDisplaySettings,
} from '../board/boardData';
import { BoardRowItem } from '../board/BoardRowItem';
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
export function SideLeaderboard({ db, eventId, timerStatus, timerEndsAt }: SideLeaderboardProps) {
  const display = useDbValue<BoardDisplaySettings>(db, eventPath('display', eventId));
  const teams = useDbValue<Record<string, Team>>(db, eventPath('teams', eventId));
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, eventPath('scoreLog', eventId));
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const reducedMotion = usePrefersReducedMotion();
  const listRef = useRef<HTMLOListElement | null>(null);

  const hidden = isHiddenFlag(display.value?.boardHidden);
  const loaded = teams.loaded && scoreLog.loaded;

  const rankedRows = useMemo(
    () => buildBoardRows(teams.value, scoreLog.value, settings.value?.teamColors),
    [teams.value, scoreLog.value, settings.value],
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
  const totalPages = pageCount(allRows.length, SIDE_BOARD_PAGE_SIZE);
  const safePage = clampPageIndex(page, totalPages);
  const visibleRows = pageSlice(allRows, safePage, SIDE_BOARD_PAGE_SIZE);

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

  return (
    <aside
      className={'side-board' + (hidden ? ' is-hidden-mode' : '')}
      data-testid="side-board"
      data-hidden={hidden}
      data-reduced-motion={reducedMotion}
      data-page={safePage + 1}
      data-pages={totalPages}
      aria-label="Leaderboard"
    >
      <header className="side-board-header">
        <h2 className="side-board-title">Leaderboard</h2>
      </header>
      {hidden ? (
        <p className="side-board-hidden-message" data-testid="side-board-hidden-message">
          {HIDDEN_MESSAGE}
        </p>
      ) : null}
      {!loaded ? (
        <p className="side-board-empty muted">Loading…</p>
      ) : visibleRows.length === 0 ? (
        <p className="side-board-empty muted">No teams yet.</p>
      ) : (
        <ol ref={listRef} className="side-board-list" data-testid="side-board-list">
          {visibleRows.map((row) => {
            const delta = activeHighlights[row.teamId];
            return (
              <BoardRowItem
                key={row.teamId}
                row={row}
                hideScore={hidden}
                deltaText={delta ? formatDelta(delta) : null}
                highlighted={Boolean(delta)}
                className="side-board-row"
                testId="side-board-row"
              />
            );
          })}
        </ol>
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
