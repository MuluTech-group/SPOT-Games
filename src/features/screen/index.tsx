import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { NextGameLine } from './NextGameLine';
import { useState } from 'react';
import { useBigScreenTheme, useThemeManagedByApp } from '../../lib/theme';
import { PinGate } from '../auth/PinGate';
import type { Db } from '../../lib/db/types';
import { db as appDb, EVENT_ID } from '../../lib/db';
import { eventPath } from '../../lib/db/event';
import { useDbValue, useOnline } from '../board/useBoard';
import { VERSE_GAME_NAME, readSubmissions, verseSubmissionsPath } from '../verse-panel/verseData';
import { BoardView } from '../board';
import { EmojiProjectorView } from '../emoji-host';
import { FeudProjectorView } from '../family-feud-host';
import { phaseOf as emojiPhaseOf } from '../emoji-host/emojiData';
import { phaseOf as feudPhaseOf } from '../family-feud-host/feudData';
import { WinnersScreen } from '../winners';
import { bonusGamePath } from '../bonus-host/bonusData';
import { useBonusRunner } from '../bonus-host/bonusRunner';
import { BonusRace } from './BonusRace';
import {
  OFFLINE_BADGE_TEXT,
  normalizeScreenMode,
  resolveScreenView,
  type ScreenView,
} from './screenData';
import { SideLeaderboard } from './SideLeaderboard';
import { shouldShowSideBoard } from './sideBoardData';
import { useBigScreenSound } from './useBigScreenSound';
import { readTimerSound, TimerSoundContext } from '../../lib/domain/timerSound';
import { useDisplayWakeLock } from './useWakeLock';
import { JoinQr } from '../../components/JoinQr';
import { BrandLogo } from '../../components/brand/BrandLogo';
import type { Settings } from '../../lib/domain/types';
import './screen.css';

export interface ScreenPageProps {
  db?: Db;
  eventId?: string;
}

/** Only the name, what to do and how many teams are done. Never a verse. */
function VerseScreen({ db, eventId }: { db: Db; eventId: string }) {
  const teams = useDbValue<Record<string, unknown>>(db, eventPath('teams', eventId)).value ?? {};
  const answers = readSubmissions(useDbValue<unknown>(db, verseSubmissionsPath(eventId)).value);
  const teamIds = Object.keys(teams);
  return (
    <section className="screen-verse" data-testid="screen-verse">
      <GamePointsBoxes db={db} eventId={eventId} gameId="verse" place="screen" />
      <h1 className="screen-verse-title">{VERSE_GAME_NAME}</h1>
      <p className="screen-verse-message">Open your packet and submit on your leader's phone.</p>
      <p className="screen-verse-message">You can edit until Game 1 starts.</p>
      <p className="screen-verse-count" data-testid="screen-verse-count">
        {teamIds.filter((id) => answers[id]).length} of {teamIds.length} teams submitted
      </p>
    </section>
  );
}

function WelcomeScreen({ db, eventId }: { db: Db; eventId: string }) {
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const eventName = typeof settings.value?.name === 'string' ? settings.value.name : '';
  return (
    <section className="screen-welcome" data-testid="screen-welcome">
      <div className="screen-welcome-text">
        <BrandLogo tone="auto" className="brand-logo-welcome" />
        <h1 className="screen-welcome-title">SPOT Games</h1>
        {eventName ? (
          <p className="screen-welcome-event" data-testid="screen-welcome-event">
            {eventName}
          </p>
        ) : null}
      </div>
      <JoinQr testId="screen-join-qr" />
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
  const bonus = useDbValue<unknown>(db, bonusGamePath(eventId));
  // The big screen is always on, so the round goes on when the host's phone is locked.
  useBonusRunner(db, eventId);
  const display = useDbValue<{ sideBoard?: unknown; theme?: unknown }>(db, eventPath('display', eventId));
  const managedByApp = useThemeManagedByApp();
  useBigScreenTheme(db, eventId, !managedByApp);
  const online = useOnline(db);
  useDisplayWakeLock(true);
  const settings = useDbValue<unknown>(db, eventPath('settings', eventId));
  const playTone = useBigScreenSound(db, eventId, settings.loaded && readTimerSound(settings.value));

  const loaded = mode.loaded && emoji.loaded && feud.loaded && verse.loaded && winners.loaded && bonus.loaded;
  const target = resolveScreenView(normalizeScreenMode(mode.value), {
    emojiStatus: emoji.value,
    feudStatus: feud.value,
    verseStatus: verse.value,
    winners: winners.value,
    bonus: bonus.value,
  });

  // Keep the last view while the connection is down, so the screen stays readable.
  const [shown, setShown] = useState<ScreenView | null>(null);
  if (loaded && (online || shown === null) && shown !== target) setShown(target);
  const view = shown;

  const showSideBoard = shouldShowSideBoard(view, display.value?.sideBoard);
  const timerStatus = view === 'emoji' ? emojiPhaseOf(emoji.value) : view === 'family-feud' ? feudPhaseOf(feud.value) : null;
  const timerEndsAt = view === 'emoji' ? emojiEndsAt.value : view === 'family-feud' ? feudEndsAt.value : null;

  const mainView = (
    <>
      {view === null ? <p className="screen-loading muted">Loading…</p> : null}
      {view === 'bonus' ? <BonusRace db={db} eventId={eventId} /> : null}
      <TimerSoundContext value={playTone}>
        {view === 'emoji' ? <EmojiProjectorView db={db} eventId={eventId} /> : null}
        {view === 'family-feud' ? <FeudProjectorView db={db} eventId={eventId} /> : null}
      </TimerSoundContext>
      {view === 'verse' ? <VerseScreen db={db} eventId={eventId} /> : null}
      {view === 'winners' ? <WinnersScreen db={db} eventId={eventId} /> : null}
      {view === 'leaderboard' ? (
        <div className="screen-leaderboard-wrap" data-testid="screen-leaderboard-wrap">
          <div className="screen-leaderboard-main">
            <NextGameLine db={db} eventId={eventId} />
            <BoardView db={db} eventId={eventId} />
          </div>
          <JoinQr testId="screen-join-qr" />
        </div>
      ) : null}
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
                game={view === 'emoji' || view === 'family-feud' || view === 'verse' ? view : null}
              />
            </>
          ) : (
            mainView
          )}
        </div>
      {!online ? (
        <p className="screen-offline" role="status" data-testid="screen-offline">
          {OFFLINE_BADGE_TEXT}
        </p>
      ) : null}
    </div>
  );
}

/** Big-screen page (/screen), behind the staff PIN (asked once per browser session). Full screen. */
export default function ScreenPage({ db = appDb, eventId = EVENT_ID }: ScreenPageProps) {
  return (
    <div className="screen-root">
      <PinGate title="Big screen" db={db} eventId={eventId}>
        <ScreenContent db={db} eventId={eventId} />
      </PinGate>
    </div>
  );
}
