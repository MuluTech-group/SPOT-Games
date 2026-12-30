import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import type { WithId } from './teamPageData';
import { gamePanels } from './gamePanels';
import { gameStatusPath, isGameOpen } from './gameStatus';
import { useOnline } from './useDbValue';

export const GAME_PANEL_OFFLINE_MESSAGE =
  'Offline. Your answers are saved on this phone and will be sent when you are back.';

/** Props every game panel receives. */
export interface GamePanelProps {
  team: WithId<Team>;
  eventId: string;
}

/** One registry entry: a game id, its label and the panel component. */
export interface GamePanelEntry {
  id: string;
  label: string;
  Panel: ComponentType<GamePanelProps>;
  /** The panel shows its own title, so the play area does not repeat the game name. */
  hasOwnTitle?: boolean;
  /** Shown only while no game is open, for example its result. */
  WhenClosed?: ComponentType<GamePanelProps>;
  /** True when WhenClosed shows content. That content then takes the place of the empty message. */
  hasClosedContent?: (status: unknown) => boolean;
  /** When the panel shows, from the game's stored status. Defaults to isGameOpen. */
  isOpen?: (status: unknown) => boolean;
}

export interface GameAreaProps {
  team: WithId<Team>;
  eventId: string;
  db: Db;
  /** Registry to use (defaults to gamePanels from gamePanels.ts). */
  panels?: readonly GamePanelEntry[];
  /** Called whenever whether any game is open changes (and with false on unmount). */
  onAnyOpenChange?: (anyOpen: boolean) => void;
}

/** The last status of one game. A missing entry means its status has not loaded yet. */
interface SlotStatus {
  entry: GamePanelEntry;
  db: Db;
  eventId: string;
  open: boolean;
  hasClosedContent: boolean;
}

/** Subscribes to one game's status and reports it to GameArea, which renders all games together. */
function GameStatus({ entry, eventId, db, onStatus }: {
  entry: GamePanelEntry;
  eventId: string;
  db: Db;
  onStatus: (id: string, status: SlotStatus | null) => void;
}) {
  useEffect(() => {
    let active = true;
    const unsubscribe = db.subscribe<unknown>(gameStatusPath(eventId, entry.id), (status) => {
      if (!active) return;
      const open = (entry.isOpen ?? isGameOpen)(status);
      const hasClosedContent = entry.hasClosedContent?.(status) ?? false;
      onStatus(entry.id, { entry, db, eventId, open, hasClosedContent });
    });
    return () => {
      active = false;
      unsubscribe();
      onStatus(entry.id, null);
    };
  }, [db, eventId, entry, onStatus]);

  return null;
}

/** Renders one game panel only while that game is open. */
function GameSlot({ entry, team, eventId, online }: {
  entry: GamePanelEntry;
  team: WithId<Team>;
  eventId: string;
  online: boolean;
}) {
  const { Panel } = entry;
  return (
    <section className="game-slot" aria-label={entry.label} data-game-id={entry.id}>
      {!entry.hasOwnTitle ? <h3 className="game-play-title game-slot-title">{entry.label}</h3> : null}
      {!online ? (
        <p
          className="game-panel-offline"
          role="status"
          aria-live="polite"
          data-testid="game-panel-offline"
        >
          {GAME_PANEL_OFFLINE_MESSAGE}
        </p>
      ) : null}
      <ErrorBoundary>
        <Panel team={team} eventId={eventId} />
      </ErrorBoundary>
    </section>
  );
}

/** Shows every registered game panel whose game is open, or the last result or a message when none is. */
export default function GameArea({
  team,
  eventId,
  db,
  panels = gamePanels,
  onAnyOpenChange,
}: GameAreaProps) {
  const [statuses, setStatuses] = useState<Record<string, SlotStatus>>({});
  const online = useOnline(db);

  const [onStatus] = useState(() => (id: string, status: SlotStatus | null) => {
    setStatuses((prev) => {
      const old = prev[id];
      if (status === null) {
        if (!old) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      if (
        old &&
        old.entry === status.entry &&
        old.db === status.db &&
        old.eventId === status.eventId &&
        old.open === status.open &&
        old.hasClosedContent === status.hasClosedContent
      ) {
        return prev;
      }
      return { ...prev, [id]: status };
    });
  });

  const loaded = (entry: GamePanelEntry): SlotStatus | undefined => {
    const status = statuses[entry.id];
    return status && status.entry === entry && status.db === db && status.eventId === eventId
      ? status
      : undefined;
  };

  const openIds: Record<string, boolean> = {};
  for (const entry of panels) openIds[entry.id] = loaded(entry)?.open ?? false;

  const allLoaded = panels.every((p) => loaded(p) !== undefined);
  const anyOpen = panels.some((p) => openIds[p.id]);
  const showIdle = allLoaded && !anyOpen;
  const hasMainResult = panels.some((p) => p.WhenClosed && loaded(p)?.hasClosedContent);

  const notifyRef = useRef(onAnyOpenChange);
  useEffect(() => {
    notifyRef.current = onAnyOpenChange;
  });

  useEffect(() => {
    notifyRef.current?.(anyOpen);
  }, [anyOpen]);

  useEffect(() => {
    return () => notifyRef.current?.(false);
  }, []);

  return (
    <section
      className={'game-area' + (anyOpen ? ' game-area--playing' : '')}
      aria-labelledby="game-area-title"
      aria-busy={!allLoaded}
    >
      <h2 id="game-area-title">Games</h2>
      {panels.map((entry) => (
        <GameStatus key={'status-' + entry.id} entry={entry} eventId={eventId} db={db} onStatus={onStatus} />
      ))}
      {panels.map((entry) =>
        openIds[entry.id] ? (
          <GameSlot key={entry.id} entry={entry} team={team} eventId={eventId} online={online} />
        ) : null,
      )}
      {showIdle && !hasMainResult ? (
        <p className="muted game-area-empty">No game is open right now.</p>
      ) : null}
      {showIdle
        ? panels.map(({ id, WhenClosed }) =>
            WhenClosed ? (
              <ErrorBoundary key={id}>
                <WhenClosed team={team} eventId={eventId} />
              </ErrorBoundary>
            ) : null,
          )
        : null}
    </section>
  );
}
