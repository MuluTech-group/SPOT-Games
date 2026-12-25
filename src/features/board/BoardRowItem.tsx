import type { BoardRow, HiddenBoardRow } from './boardData';

export interface BoardRowItemProps {
  row: BoardRow | HiddenBoardRow;
  /** Hide rank and points (used when scores are hidden on the side leaderboard). */
  hideScore?: boolean;
  /** Optional formatted score delta badge (e.g. "+3") when a team's points changed. */
  deltaText?: string | null;
  /** Highlight this row (e.g. for 2 seconds after a score change). */
  highlighted?: boolean;
  /** Extra CSS class on the <li> element. */
  className?: string;
  /** data-testid on the <li> element (defaults to "board-row"). */
  testId?: string;
}

function isRankedRow(row: BoardRow | HiddenBoardRow): row is BoardRow {
  return 'rank' in row && 'total' in row;
}

/** Shared leaderboard row used by /board and the big-screen side leaderboard. */
export function BoardRowItem({
  row,
  hideScore = false,
  deltaText = null,
  highlighted = false,
  className,
  testId = 'board-row',
}: BoardRowItemProps) {
  const ranked = !hideScore && isRankedRow(row);
  const classes = [
    'board-row',
    ranked && row.rank <= 3 ? 'is-podium' : '',
    highlighted ? 'is-changed' : '',
    hideScore ? 'is-score-hidden' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <li
      className={classes}
      data-testid={testId}
      data-flip-key={row.teamId}
      data-team={row.teamId}
      data-rank={ranked ? row.rank : undefined}
      data-changed={highlighted ? 'true' : undefined}
    >
      {ranked ? (
        <span className="board-rank" aria-label={'Rank ' + row.rank}>
          {row.rank}
        </span>
      ) : null}
      <span
        className="board-chip"
        data-testid="board-chip"
        data-color={row.colorId}
        style={row.colorHex ? { backgroundColor: row.colorHex } : undefined}
        title={row.colorName ?? undefined}
        aria-hidden="true"
      />
      <span className="board-team">{row.name}</span>
      {ranked ? (
        <span className="board-points" data-testid="board-points">
          {row.total}
        </span>
      ) : null}
      {ranked && deltaText ? (
        <span className="board-delta" data-testid="side-board-delta">
          {deltaText}
        </span>
      ) : null}
    </li>
  );
}
