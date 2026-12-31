import { useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { ConnectionBadge } from '../../components/ConnectionBadge';
import { Icon } from '../../components/Icon';
import type { ScoreEntry, Settings, Team } from '../../lib/domain/types';
import {
  HIDDEN_MESSAGE,
  NO_PLACE,
  buildBoardRows,
  hasOtherColumn,
  hasPoints,
  isPodium,
  podiumRows,
  resolveBoardOptions,
  showPodiumCards,
  takeTop,
  type BoardDisplaySettings,
  type BoardRow,
} from './boardData';
import { useDbValue, useFlipReorder, usePrefersReducedMotion } from './useBoard';
import { FitName } from '../../components/FitName';
import { bonusOrderPath } from '../bonus-host/bonusData';
import { useRankSecret } from '../bonus-host/useRankSecret';
import { useNicknames } from '../../components/useNicknames';
import { formatTeamLabel, teamLabelParts } from '../../lib/domain/nickname';
import { TeamColorSquare } from './TeamColorSquare';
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

/** More teams than this in the table are split over two table cards, as in the design sample. */
export const TWO_CARD_MIN_ROWS = 7;

const PLACE_NAMES: Record<number, string> = { 1: 'gold', 2: 'silver', 3: 'bronze' };

function placeClass(rank: number): string {
  return rank >= 1 && rank <= 3 ? ' is-place-' + rank : '';
}

interface Nicknames {
  of: (teamId: string) => string | null;
  on: boolean;
}

function BoardPage({ db = appDb, eventId = EVENT_ID }: BoardPageProps) {
  const { search } = useLocation();
  const base = 'events/' + eventId;
  const display = useDbValue<BoardDisplaySettings>(db, base + '/display');
  const options = useMemo(() => resolveBoardOptions(search, display.value), [search, display.value]);
  const { top } = options;
  // Teams called to the bonus round: the ranks and the tie are secret, also with ?hide=0 (T88).
  const rankSecret = useRankSecret(db, eventId);
  const hidden = options.hidden || rankSecret.secret;
  const teams = useDbValue<Record<string, Team>>(db, base + '/teams');
  const scoreLog = useDbValue<Record<string, ScoreEntry>>(db, base + '/scoreLog');
  const settings = useDbValue<Settings>(db, base + '/settings');
  const tieOrder = useDbValue<unknown>(db, bonusOrderPath(eventId));
  const reducedMotion = usePrefersReducedMotion();
  const nicknames = useNicknames(db, eventId);
  const listRef = useRef<HTMLDivElement | null>(null);

  const rows = useMemo(
    () => buildBoardRows(teams.value, scoreLog.value, settings.value?.teamColors, settings.value?.scoring, tieOrder.value),
    [teams.value, scoreLog.value, settings.value, tieOrder.value],
  );
  const loaded = teams.loaded && rankSecret.loaded;
  const shown = loaded ? takeTop(rows, top) : [];
  const showOther = hasOtherColumn(shown);
  const orderKey = shown.map((r) => r.teamId + ':' + r.rank).join('|') + '#' + (showOther ? 'o' : 'n');
  useFlipReorder(listRef, orderKey, !reducedMotion);

  const eventName = settings.value?.name ?? '';
  const cards = showPodiumCards(shown);
  const podium = cards ? podiumRows(shown) : [];
  const twoCards = shown.length >= TWO_CARD_MIN_ROWS;
  const splitAt = twoCards ? Math.ceil(shown.length / 2) : shown.length;
  const groups = twoCards ? [shown.slice(0, splitAt), shown.slice(splitAt)] : [shown];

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
          <div className={'board-top' + (cards ? ' has-podium' : '')}>
            <header className="board-header">
              <h1 className="board-title">{BOARD_TITLE}</h1>
              <p className="board-subtitle">{SPOT_TITLE}</p>
            </header>
            {cards ? (
              <ol className="board-podium" data-testid="board-podium" aria-label="Places 1 to 3">
                {podium.map((row) => (
                  <li
                    key={row.teamId}
                    className={'board-place-card' + placeClass(row.rank)}
                    data-testid="board-place-card"
                    data-team={row.teamId}
                    data-rank={row.rank}
                    data-place={PLACE_NAMES[row.rank]}
                  >
                    <span className="board-place-head">
                      <Icon name="crown" filled className={'board-crown board-crown-' + row.rank} />
                      <TeamColorSquare colorHex={row.colorHex} colorId={row.colorId} />
                    </span>
                    <span className="board-place-total" data-testid="board-place-total">
                      {row.total}
                    </span>
                    <span
                      className="board-place-name"
                      title={formatTeamLabel({ name: row.name }, nicknames.of(row.teamId), { on: nicknames.on })}
                    >
                      <BoardTeamName name={row.name} nickname={nicknames.of(row.teamId)} on={nicknames.on} />
                    </span>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
          {!loaded ? (
            <p className="board-loading muted">Loading…</p>
          ) : shown.length === 0 ? (
            <p className="board-empty muted">No teams yet.</p>
          ) : (
            <div className="board-table-scroll">
              <div
                ref={listRef}
                className={
                  'board-table' + (showOther ? ' has-other' : '') + (twoCards ? ' has-two-cards' : '')
                }
                role="table"
                aria-label="Leaderboard by game"
                data-testid="board-table"
                data-has-other={showOther ? 'true' : 'false'}
                data-cards={groups.length}
              >
                {groups.map((group, index) => (
                  <div className="board-table-card" data-testid="board-table-card" key={index}>
                    <div className="board-table-head" role="rowgroup" aria-hidden={index > 0 ? true : undefined}>
                      <div className="board-head-row" role="row">
                        <HeaderCell index={index} className="board-th board-th-rank" text="#" />
                        <HeaderCell index={index} className="board-th board-th-team" text="Team" />
                        <HeaderCell index={index} className="board-th board-th-early" text="Early arrival" />
                        <HeaderCell index={index} className="board-th board-th-verse" text="Unscramble the verse" />
                        <HeaderCell index={index} className="board-th board-th-emoji" text="Emoji" />
                        <HeaderCell index={index} className="board-th board-th-feud" text="Family Feud" />
                        <HeaderCell index={index} className="board-th board-th-total" text="Total" />
                        {showOther ? (
                          <HeaderCell
                            index={index}
                            className="board-th board-th-other"
                            text="Other"
                            testId="board-th-other"
                          />
                        ) : null}
                      </div>
                    </div>
                    <ol
                      className="board-list"
                      role="rowgroup"
                      data-testid={index === 0 ? 'board-list' : 'board-list-2'}
                      style={{ ['--board-rows' as string]: Math.max(group.length, 1) }}
                    >
                      {group.map((row) => (
                        <BoardTableRow
                          key={row.teamId}
                          row={row}
                          placed={hasPoints(rows)}
                          showOther={showOther}
                          nicknames={nicknames}
                        />
                      ))}
                    </ol>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <footer className="board-footer">
        <span className="board-event-name" data-testid="board-event-name">{eventName}</span>
        <ConnectionBadge db={db} />
      </footer>
    </section>
  );
}

/** Column header. The second table card repeats the headers for the eye only (aria-hidden). */
function HeaderCell({
  index,
  className,
  text,
  testId,
}: {
  index: number;
  className: string;
  text: string;
  testId?: string;
}) {
  if (index > 0) return <span className={className}>{text}</span>;
  return (
    <span className={className} role="columnheader" data-testid={testId}>
      {text}
    </span>
  );
}

function BoardTableRow({
  row,
  placed,
  showOther,
  nicknames,
}: {
  row: BoardRow;
  /** False while no team has points: there are no places yet. */
  placed: boolean;
  showOther: boolean;
  nicknames: Nicknames;
}) {
  const top3 = isPodium(row);
  return (
    <li
      role="row"
      className={'board-row' + (top3 ? ' is-podium' + placeClass(row.rank) : '')}
      data-testid="board-row"
      data-flip-key={row.teamId}
      data-team={row.teamId}
      data-rank={row.rank}
    >
      <span className="board-cell board-rank" role="cell" aria-label={placed ? 'Rank ' + row.rank : 'No rank yet'}>
        {top3 ? <Icon name="crown" filled className={'board-crown board-crown-' + row.rank} /> : placed ? row.rank : NO_PLACE}
      </span>
      <span
        className="board-cell board-team"
        role="cell"
        data-testid="board-team-cell"
        data-color={row.colorId}
        title={formatTeamLabel({ name: row.name }, nicknames.of(row.teamId), { on: nicknames.on })}
      >
        <TeamColorSquare colorHex={row.colorHex} colorId={row.colorId} />
        <span className="board-team-name">
          <BoardTeamName name={row.name} nickname={nicknames.of(row.teamId)} on={nicknames.on} row=".board-row" />
        </span>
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
}

export default BoardPage;

/** The nickname, as large as it fits, or the short name "Red-1". */
function BoardTeamName({ name, nickname, on, row }: { name: string; nickname: string | null; on: boolean; row?: string }) {
  const parts = teamLabelParts({ name }, nickname, { on });
  if (!parts.nickname) return <>{parts.base}</>;
  return <FitName text={parts.base} className="team-label" testId="team-label" row={row} />;
}
