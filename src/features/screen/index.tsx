import { useState } from 'react';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useDbValue, useOnline } from '../board/useBoard';
import { BoardView } from '../board';
import { EmojiProjectorView } from '../emoji-host';
import { FeudProjectorView } from '../family-feud-host';
import { WinnersScreen } from '../winners';
import {
  OFFLINE_BADGE_TEXT,
  VERSE_SCREEN_MESSAGE,
  VERSE_SCREEN_TITLE,
  normalizeScreenMode,
  resolveScreenView,
  type ScreenView,
} from './screenData';
import { SideLeaderboard } from './SideLeaderboard';
import { shouldShowSideBoard } from './sideBoardData';
import { useDisplayWakeLock } from './useWakeLock';
import { BigScreenBrandScope, BrandChrome } from '../../components/brand/ProjectorBrand';
import { BrandLogo, SaintPaulIcon } from '../../components/brand/BrandLogo';
import { normalizePublic } from '../winners/winnersData';
import type { Settings } from '../../lib/domain/types';
import './screen.css';

function isHiddenFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === 1 || value === '1';
}

/** Saint Paul on the winners view before the first reveal (idle, prepared) and at the end (top 10). */
function winnersShowSaintPaul(raw: unknown): boolean {
  const step = normalizePublic(raw as Parameters<typeof normalizePublic>[0]).step;
  return step === 'idle' || step === 'prepared' || step === 'top10';
}

export interface ScreenPageProps {
  db?: Db;
  eventId?: string;
}

function VerseScreen() {
  return (
    <section className="screen-verse" data-testid="screen-verse">
      <h1 className="screen-verse-title">{VERSE_SCREEN_TITLE}</h1>
      <p className="screen-verse-message">{VERSE_SCREEN_MESSAGE}</p>
    </section>
  );
}

function WelcomeScreen({ db, eventId }: { db: Db; eventId: string }) {
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const eventName = typeof settings.value?.name === 'string' ? settings.value.name : '';
  return (
    <section className="screen-welcome" data-testid="screen-welcome">
      <BrandLogo tone="dark" className="brand-logo-welcome" />
      <h1 className="screen-welcome-title">SPOT Games</h1>
      {eventName ? (
        <p className="screen-welcome-event" data-testid="screen-welcome-event">
          {eventName}
        </p>
      ) : null}
      <SaintPaulIcon className="saint-paul-welcome" />
    </section>
  );
}

function ScreenContent({ db, eventId }: { db: Db; eventId: string }) {
  const mode = useDbValue<unknown>(db, eventPath('display/screen', eventId));
  const emoji = useDbValue<unknown>(db, eventPath('games/emoji/status', eventId));
  const emojiEndsAt = useDbValue<unknown>(db, eventPath('games/emoji/endsAt', eventId));
  const feud = useDbValue<unknown>(db, eventPath('games/family-feud/status', eventId));
  const feudEndsAt = useDbValue<unknown>(db, eventPath('games/family-feud/endsAt', eventId));
  const verse = useDbValue<unknown>(db, eventPath('games/verse/status', eventId));
  const winners = useDbValue<unknown>(db, eventPath('games/winners', eventId));
  const display = useDbValue<{ boardHidden?: unknown; sideBoard?: unknown }>(db, eventPath('display', eventId));
  const online = useOnline(db);
  useDisplayWakeLock(true);

  const loaded = mode.loaded && emoji.loaded && feud.loaded && verse.loaded && winners.loaded;
  const target = resolveScreenView(normalizeScreenMode(mode.value), {
    emojiStatus: emoji.value,
    feudStatus: feud.value,
    verseStatus: verse.value,
    winners: winners.value,
  });

  // Keep the last view while the connection is down, so the screen stays readable.
  const [shown, setShown] = useState<ScreenView | null>(null);
  if (loaded && (online || shown === null) && shown !== target) setShown(target);
  const view = shown;

  const showSideBoard = shouldShowSideBoard(view, display.value?.sideBoard);
  const timerStatus = view === 'emoji' ? emoji.value : view === 'family-feud' ? feud.value : null;
  const timerEndsAt = view === 'emoji' ? emojiEndsAt.value : view === 'family-feud' ? feudEndsAt.value : null;

  const mainView = (
    <>
      {view === null ? <p className="screen-loading muted">Loading…</p> : null}
      {view === 'emoji' ? <EmojiProjectorView db={db} eventId={eventId} /> : null}
      {view === 'family-feud' ? <FeudProjectorView db={db} eventId={eventId} /> : null}
      {view === 'verse' ? <VerseScreen /> : null}
      {view === 'winners' ? <WinnersScreen db={db} eventId={eventId} /> : null}
      {view === 'leaderboard' ? <BoardView db={db} eventId={eventId} /> : null}
      {view === 'welcome' ? <WelcomeScreen db={db} eventId={eventId} /> : null}
      {view === 'blank' ? <div className="screen-blank" data-testid="screen-blank" aria-hidden="true" /> : null}
    </>
  );

  return (
    <div
      className="screen-page"
      data-testid="screen-page"
      data-view={view ?? 'loading'}
      data-online={online}
      data-side-board={showSideBoard}
    >
      <BigScreenBrandScope>
        <div
          className={'screen-view' + (showSideBoard ? ' has-side-board' : '')}
          data-testid="screen-view"
          data-side-board={showSideBoard}
        >
          {showSideBoard ? (
            <>
              <div className="screen-game-area" data-testid="screen-game-area">
                {mainView}
              </div>
              <SideLeaderboard
                db={db}
                eventId={eventId}
                timerStatus={timerStatus}
                timerEndsAt={timerEndsAt}
              />
            </>
          ) : (
            mainView
          )}
        </div>
      </BigScreenBrandScope>
      {view !== null && view !== 'blank' ? (
        <BrandChrome
          tone={view === 'winners' ? 'dark' : 'ivory'}
          saintPaul={
            (view === 'verse' && !showSideBoard) ||
            (view === 'leaderboard' && isHiddenFlag(display.value?.boardHidden)) ||
            (view === 'winners' && winnersShowSaintPaul(winners.value))
          }
        />
      ) : null}
      {!online ? (
        <p className="screen-offline" role="status" data-testid="screen-offline">
          {OFFLINE_BADGE_TEXT}
        </p>
      ) : null}
    </div>
  );
}

/** Big-screen page (/screen), behind the staff PIN (asked once per browser session). Full screen, no header. */
export default function ScreenPage({ db = appDb, eventId = EVENT_ID }: ScreenPageProps) {
  return (
    <div className="screen-root">
      <PinGate title="Big screen" db={db} eventId={eventId}>
        <ScreenContent db={db} eventId={eventId} />
      </PinGate>
    </div>
  );
}
