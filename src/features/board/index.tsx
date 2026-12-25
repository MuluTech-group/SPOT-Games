import { useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import { readableTextOn } from '../screen/sideBoardData';
import {
  HIDDEN_MESSAGE,
  buildBoardRows,
  hasOtherColumn,
  resolveBoardOptions,
  takeTop,
  type BoardDisplaySettings,
} from './boardData';
import { useDbValue, useFlipReorder, usePrefersReducedMotion } from './useBoard';
import { ProjectorBrand } from '../../components/brand/ProjectorBrand';
import TeamLabel from '../../components/TeamLabel';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel } from '../../lib/domain/nickname';
import './board.css';

export const BOARD_TITLE = 'Leaderboard';
export const SPOT_TITLE = 'SPOT Games';

export interface BoardPageProps {
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
  eventId?: string;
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
  const nicknames = useNicknames(db, eventId);
  const listRef = useRef<HTMLOListElement | null>(null);

  const rows = useMemo(
    () => buildBoardRows(teams.value, scoreLog.value, settings.value?.teamColors, settings.value?.scoring),
    [teams.value, scoreLog.value, settings.value],
  );
  const shown = takeTop(rows, top);
  const showOther = hasOtherColumn(shown);
  const orderKey = shown.map((r) => r.teamId + ':' + r.rank).join('|') + '#' + (showOther ? 'o' : 'n');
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
            <div className="board-table-scroll">
              <div
                className={'board-table' + (showOther ? ' has-other' : '')}
                role="table"
                aria-label="Leaderboard by game"
                data-testid="board-table"
                data-has-other={showOther ? 'true' : 'false'}
              >
                <div className="board-table-head" role="rowgroup">
                  <div className="board-head-row" role="row">
                    <span className="board-th board-th-rank" role="columnheader">#</span>
                    <span className="board-th board-th-team" role="columnheader">Team</span>
                    <span className="board-th board-th-early" role="columnheader">Early arrival</span>
                    <span className="board-th board-th-verse" role="columnheader">Unscramble the verse</span>
                    <span className="board-th board-th-emoji" role="columnheader">Emoji</span>
                    <span className="board-th board-th-feud" role="columnheader">Family Feud</span>
                    <span className="board-th board-th-total" role="columnheader">Total</span>
                    {showOther ? (
                      <span className="board-th board-th-other" role="columnheader" data-testid="board-th-other">
                        Other
                      </span>
                    ) : null}
                  </div>
                </div>
                <ol
                  ref={listRef}
                  className="board-list"
                  role="rowgroup"
                  data-testid="board-list"
                  style={{ ['--board-rows' as string]: Math.max(shown.length, 1) }}
                >
                  {shown.map((row) => {
                    const teamBg = row.colorHex ?? '#0a4d39';
                    const teamFg = readableTextOn(teamBg);
                    return (
                      <li
                        key={row.teamId}
                        role="row"
                        className={'board-row' + (row.rank <= 3 ? ' is-podium' : '')}
                        data-testid="board-row"
                        data-flip-key={row.teamId}
                        data-team={row.teamId}
                        data-rank={row.rank}
                      >
                        <span className="board-cell board-rank" role="cell" aria-label={'Rank ' + row.rank}>
                          {row.rank}
                        </span>
                        <span
                          className="board-cell board-team"
                          role="cell"
                          data-testid="board-team-cell"
                          data-color={row.colorId}
                          title={formatTeamLabel({ name: row.name }, nicknames.of(row.teamId), { on: nicknames.on })}
                          style={{ backgroundColor: teamBg, color: teamFg }}
                        >
                          <span className="board-team-name"><TeamLabel team={{ name: row.name }} nickname={nicknames.of(row.teamId)} on={nicknames.on} /></span>
                        </span>
                        <span className="board-cell board-num" role="cell" data-testid="board-col-early-arrival">
                          {row.earlyArrival}
                        </span>
                        <span className="board-cell board-num" role="cell" data-testid="board-col-verse">
                          {row.verse}
                        </span>
                        <span className="board-cell board-num" role="cell" data-testid="board-col-emoji">
                          {row.emoji}
                        </span>
                        <span className="board-cell board-num" role="cell" data-testid="board-col-family-feud">
                          {row.familyFeud}
                        </span>
                        <span className="board-cell board-points" role="cell" data-testid="board-points">
                          {row.total}
                        </span>
                        {showOther ? (
                          <span className="board-cell board-num" role="cell" data-testid="board-col-other">
                            {row.other}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          )}
        </>
      )}
      <ProjectorBrand />
      <footer className="board-footer">
        <span className="board-event-name" data-testid="board-event-name">{eventName}</span>
        <ConnectionBadge db={db} />
      </footer>
    </section>
  );
}
