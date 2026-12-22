import { useEffect, useState, type ComponentType } from 'react';
import type { Db } from '../../lib/db/types';
import type { Team } from '../../lib/domain/types';
import type { WithId } from './teamPageData';
import { gamePanels } from './gamePanels';
import { gameStatusPath, isGameOpen } from './gameStatus';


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
}

export interface GameAreaProps {
  team: WithId<Team>;
  eventId: string;
  db: Db;
  /** Registry to use (defaults to gamePanels from gamePanels.ts). */
  panels?: readonly GamePanelEntry[];
}

/** Subscribes to one game's status and renders its panel only while the game is open. */
function GameSlot({ entry, team, eventId, db, onOpenChange }: {
  entry: GamePanelEntry;
  team: WithId<Team>;
  eventId: string;
  db: Db;
  onOpenChange: (id: string, open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const unsubscribe = db.subscribe<unknown>(gameStatusPath(eventId, entry.id), (status) =>
      setOpen(isGameOpen(status)),
    );
    return () => {
      unsubscribe();
      onOpenChange(entry.id, false);
    };
  }, [db, eventId, entry.id, onOpenChange]);

  useEffect(() => {
    onOpenChange(entry.id, open);
  }, [entry.id, open, onOpenChange]);

  if (!open) return null;
  const { Panel } = entry;
  return (
    <section className="game-slot" aria-label={entry.label} data-game-id={entry.id}>
      <Panel team={team} eventId={eventId} />
    </section>
  );
}

/** Shows every registered game panel whose game is open, or a message when none is. */
export default function GameArea({ team, eventId, db, panels = gamePanels }: GameAreaProps) {
  const [openIds, setOpenIds] = useState<Record<string, boolean>>({});

  const [onOpenChange] = useState(() => (id: string, open: boolean) => {
    setOpenIds((prev) => (Boolean(prev[id]) === open ? prev : { ...prev, [id]: open }));
  });

  const anyOpen = panels.some((p) => openIds[p.id]);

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
          onOpenChange={onOpenChange}
        />
      ))}
      {anyOpen ? null : <p className="muted game-area-empty">No game is open right now.</p>}
    </section>
  );
}
