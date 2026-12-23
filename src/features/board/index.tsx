import { useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import {
  HIDDEN_MESSAGE,
  buildBoardRows,
  resolveBoardOptions,
  takeTop,
  type BoardDisplaySettings,
  type BoardRow,
} from './boardData';
import { useDbValue, useFlipReorder, usePrefersReducedMotion } from './useBoard';
import { ProjectorBrand } from '../../components/brand/ProjectorBrand';
import './board.css';

export const BOARD_TITLE = 'Leaderboard';
export const SPOT_TITLE = 'SPOT Games';

export interface BoardPageProps {
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
  eventId?: string;
}

function BoardRowItem({ row }: { row: BoardRow }) {
  return (
    <li
      className={'board-row' + (row.rank <= 3 ? ' is-podium' : '')}
      data-testid="board-row"
      data-flip-key={row.teamId}
      data-team={row.teamId}
      data-rank={row.rank}
    >
      <span className="board-rank" aria-label={'Rank ' + row.rank}>
        {row.rank}
      </span>
      <span
        className="board-chip"
        data-testid="board-chip"
        data-color={row.colorId}
        style={row.colorHex ? { backgroundColor: row.colorHex } : undefined}
        title={row.colorName ?? undefined}
        aria-hidden="true"
      />
      <span className="board-team">{row.name}</span>
      <span className="board-points" data-testid="board-points">
        {row.total}
      </span>
    </li>
  );
}

/** Public, read-only projector leaderboard at /board. Also used by the big screen (/screen). */
export { BoardPage as BoardView };

export default function BoardPage({ db = appDb, eventId = EVENT_ID }: BoardPageProps) {
  const { search } = useLocation();
  const base = 'events/' + eventId;
  const display = useDbValue<BoardDisplaySettings>(db, base + '/display');
  const { top, hidden } = useMemo(() => resolveBoardOptions(search, display.value), [search, display.value]);
  const teams = useDbValue<Record<string, Team>>(db, base + '/teams');
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, base + '/scoreLog');
  const settings = useDbValue<Settings>(db, base + '/settings');
  const reducedMotion = usePrefersReducedMotion();
  const listRef = useRef<HTMLOListElement | null>(null);

  const rows = useMemo(
    () => buildBoardRows(teams.value, scoreLog.value, settings.value?.teamColors),
    [teams.value, scoreLog.value, settings.value],
  );
  const shown = takeTop(rows, top);
  const columns = shown.length > 5 ? 2 : 1;
  const orderKey = shown.map((r) => r.teamId + ':' + r.rank).join('|') + '#' + columns;
  useFlipReorder(listRef, orderKey, !reducedMotion);

  const eventName = settings.value?.name ?? '';
  const loaded = teams.loaded;

  return (
    <section
      className={'page board-page' + (hidden ? ' is-hidden-mode' : '')}
      data-testid="board-page"
      data-reduced-motion={reducedMotion}
    >
      {hidden ? (
        <div className="board-hidden" data-testid="board-hidden">
          <h1 className="board-spot-title">{SPOT_TITLE}</h1>
          <p className="board-hidden-message">{HIDDEN_MESSAGE}</p>
        </div>
      ) : (
        <>
          <header className="board-header">
            <h1 className="board-title">{BOARD_TITLE}</h1>
            <p className="board-subtitle">{SPOT_TITLE}</p>
          </header>
          {!loaded ? (
            <p className="board-loading muted">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="board-empty muted">No teams yet.</p>
          ) : (
            <ol
              ref={listRef}
              className="board-list"
              data-testid="board-list"
              data-columns={columns}
              style={{ ['--board-rows' as string]: Math.ceil(shown.length / columns) }}
              aria-label={'Top ' + shown.length + ' teams'}
            >
              {shown.map((row) => (
                <BoardRowItem key={row.teamId} row={row} />
              ))}
            </ol>
          )}
        </>
      )}
      <ProjectorBrand saintPaul={hidden} />
      <footer className="board-footer">
        <span className="board-event-name" data-testid="board-event-name">
          {eventName}
        </span>
        <ConnectionBadge db={db} />
      </footer>
    </section>
  );
}
