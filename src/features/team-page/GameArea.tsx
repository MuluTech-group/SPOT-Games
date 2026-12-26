import { useEffect, useRef, useState, type ComponentType } from 'react';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { HowToPlay } from '../../components/HowToPlay';
import type { HowToPlaySteps } from './howToPlay';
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
  /** Shown under the games while this game is not open, for example its result. */
  WhenClosed?: ComponentType<GamePanelProps>;
  /** The steps shown when the leader taps "How to Play". */
  howToPlay: HowToPlaySteps;
  /** When the panel shows, from the game's stored status. Defaults to isGameOpen. */
  isOpen?: (status: unknown) => boolean;
  /** True when the panel shows the steps itself, where they fit. */
  ownHowToPlay?: boolean;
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

/** Subscribes to one game's status and renders its panel only while the game is open. */
function GameSlot({ entry, team, eventId, db, online, onOpenChange }: {
  entry: GamePanelEntry;
  team: WithId<Team>;
  eventId: string;
  db: Db;
  online: boolean;
  onOpenChange: (id: string, open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = db.subscribe<unknown>(gameStatusPath(eventId, entry.id), (status) =>
      setOpen((entry.isOpen ?? isGameOpen)(status)),
    );
    return () => {
      unsubscribe();
      onOpenChange(entry.id, false);
    };
  }, [db, eventId, entry, onOpenChange]);

  useEffect(() => {
    onOpenChange(entry.id, open);
  }, [entry.id, open, onOpenChange]);

  if (!open) return null;
  const { Panel } = entry;
  return (
    <section className="game-slot" aria-label={entry.label} data-game-id={entry.id}>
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
      {entry.ownHowToPlay ? null : <HowToPlay title={entry.howToPlay.title} steps={entry.howToPlay.steps} />}
      <ErrorBoundary>
        <Panel team={team} eventId={eventId} />
      </ErrorBoundary>
    </section>
  );
}

/** Shows every registered game panel whose game is open, or a message when none is. */
export default function GameArea({
  team,
  eventId,
  db,
  panels = gamePanels,
  onAnyOpenChange,
}: GameAreaProps) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});
  const online = useOnline(db);

  const [onOpenChange] = useState(() => (id: string, open: boolean) => {
    setOpenIds((prev) => (Boolean(prev[id]) === open ? prev : { ...prev, [id]: open }));
  });

  const anyOpen = panels.some((p) => openIds[p.id]);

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
    <section className="game-area" aria-labelledby="game-area-title">
      <h2 id="game-area-title">Games</h2>
      {panels.map((entry) => (
        <GameSlot
          key={entry.id}
          entry={entry}
          team={team}
          eventId={eventId}
          db={db}
          online={online}
          onOpenChange={onOpenChange}
        />
      ))}
      {anyOpen ? null : <p className="muted game-area-empty">No game is open right now.</p>}
      {panels.map(({ id, WhenClosed }) =>
        WhenClosed && !openIds[id] ? (
          <ErrorBoundary key={id}>
            <WhenClosed team={team} eventId={eventId} />
          </ErrorBoundary>
        ) : null,
      )}
    </section>
  );
}
