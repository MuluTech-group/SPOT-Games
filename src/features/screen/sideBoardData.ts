import { normalizeSideBoard, type BoardRow } from '../board/boardData';
import type { ScreenView } from './screenData';

/** Maximum number of teams shown on one page of the side leaderboard. */
export const SIDE_BOARD_PAGE_SIZE = 15;

/** Milliseconds each page stays on screen when there are more than 15 teams. */
export const SIDE_BOARD_PAGE_MS = 8000;

/** Milliseconds a team row stays highlighted with its point delta after a score change. */
export const SIDE_BOARD_HIGHLIGHT_MS = 2000;

/** Pause page rotation during the last 10 seconds of an open game timer. */
export const SIDE_BOARD_TIMER_PAUSE_MS = 10_000;

/** True when /screen should show the side leaderboard beside the active game. */
export function shouldShowSideBoard(view: ScreenView | null, sideBoardSetting: unknown): boolean {
  if (view !== 'emoji' && view !== 'family-feud' && view !== 'verse') return false;
  return normalizeSideBoard(sideBoardSetting);
}

/** Number of pages needed for totalRows at pageSize per page (always at least 1). */
export function pageCount(totalRows: number, pageSize: number = SIDE_BOARD_PAGE_SIZE): number {
  if (totalRows <= 0) return 1;
  return Math.max(1, Math.ceil(totalRows / Math.max(1, pageSize)));
}

/** Clamps a 0-based page index into [0, totalPages - 1]. */
export function clampPageIndex(pageIndex: number, totalPages: number): number {
  if (totalPages <= 1) return 0;
  return Math.min(Math.max(0, pageIndex), totalPages - 1);
}

/** Advances to the next 0-based page, wrapping back to 0. */
export function nextPageIndex(pageIndex: number, totalPages: number): number {
  if (totalPages <= 1) return 0;
  return (clampPageIndex(pageIndex, totalPages) + 1) % totalPages;
}

/** Returns the rows belonging to a 0-based page. */
export function pageSlice<T>(
  rows: readonly T[],
  pageIndex: number,
  pageSize: number = SIDE_BOARD_PAGE_SIZE,
): T[] {
  const safeSize = Math.max(1, pageSize);
  const safePage = clampPageIndex(pageIndex, pageCount(rows.length, safeSize));
  const start = safePage * safeSize;
  return rows.slice(start, start + safeSize);
}

/**
 * True when an open game timer is in its last thresholdMs (default 10 seconds),
 * so the side leaderboard should not switch pages and distract the room.
 */
export function isTimerInLastSeconds(
  status: unknown,
  endsAt: unknown,
  now: number,
  thresholdMs: number = SIDE_BOARD_TIMER_PAUSE_MS,
): boolean {
  if (status !== 'open') return false;
  if (typeof endsAt !== 'number' || !Number.isFinite(endsAt)) return false;
  const remaining = endsAt - now;
  return remaining > 0 && remaining <= thresholdMs;
}

/** Returns teamId -> delta for every team whose total changed compared to previousTotals. */
export function computeScoreDeltas(
  previousTotals: Readonly<Record<string, number>>,
  nextRows: readonly BoardRow[],
): Record<string, number> {
  const deltas: Record<string, number> = {};
  for (const row of nextRows) {
    const prev = previousTotals[row.teamId] ?? 0;
    const diff = row.total - prev;
    if (diff !== 0) deltas[row.teamId] = diff;
  }
  return deltas;
}

/** Formats a non-zero point change for display (e.g. "+3" or "-2"). */
export function formatDelta(delta: number): string {
  return delta > 0 ? '+' + delta : String(delta);
}
