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

const DARK_TEXT = '#14281f';
const LIGHT_TEXT = '#ffffff';

function parseHex(hex: unknown): [number, number, number] | null {
  if (typeof hex !== 'string') return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two hex colors (1 to 21), or null if a color is not a hex color. */
export function contrastRatio(a: unknown, b: unknown): number | null {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return null;
  const la = relativeLuminance(ca);
  const lb = relativeLuminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Text color for a team cell with the given wristband color: dark text on light
 * colors (yellow, white) and white text on dark colors (red, blue, black, green),
 * whichever of the two has the higher contrast. Unknown colors get dark text.
 */
export function readableTextOn(hex: unknown): string {
  const dark = contrastRatio(hex, DARK_TEXT);
  const light = contrastRatio(hex, LIGHT_TEXT);
  if (dark === null || light === null) return DARK_TEXT;
  return dark >= light ? DARK_TEXT : LIGHT_TEXT;
}
