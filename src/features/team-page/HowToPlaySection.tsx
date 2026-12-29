import { useId, useState } from 'react';
import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { phaseOf as emojiPhaseOf } from '../emoji-host/emojiData';
import { phaseOf as feudPhaseOf } from '../family-feud-host/feudData';
import { VERSE_GAME_ID, versePhaseOf } from '../verse-panel/verseData';
import { bonusPointsPath, bonusTimerSeconds, isBonusOnPhones, readBonusPoints } from '../bonus-host/bonusData';
import type { TimerSettings } from '../../lib/domain/types';
import { gameStatusPath } from './gameStatus';
import { HOW_TO_PLAY, bonusSteps } from './howToPlay';
import { useDbValue } from './useDbValue';
import '../../components/howToPlay.css';

type GameId = keyof typeof HOW_TO_PLAY;

const ORDER: readonly GameId[] = ['verse', 'emoji', 'familyFeud', 'bonus'];

/**
 * How to play (#265): one section for all games, at the same place all night. Closed at first, with
 * one dropdown per game inside. Only a tap opens or closes anything, never the game itself.
 */
export function HowToPlaySection({ db, eventId }: { db: Db; eventId: string }) {
  const verse = useDbValue<unknown>(db, gameStatusPath(eventId, VERSE_GAME_ID)).value;
  const emoji = useDbValue<unknown>(db, gameStatusPath(eventId, 'emoji')).value;
  const feud = useDbValue<unknown>(db, gameStatusPath(eventId, 'family-feud')).value;
  const bonus = useDbValue<unknown>(db, gameStatusPath(eventId, 'bonus')).value;
  const on: Record<GameId, boolean> = {
    verse: versePhaseOf(verse) === 'open',
    emoji: emojiPhaseOf(emoji) !== 'closed',
    familyFeud: feudPhaseOf(feud) !== 'closed',
    bonus: isBonusOnPhones(bonus),
  };
  return <HowToPlayGames db={db} eventId={eventId} now={ORDER.find((game) => on[game]) ?? null} />;
}

/** The same section without "Now". A signed out phone uses it, because it does not follow the games. */
export function HowToPlayGames({ db, eventId, now = null }: { db: Db; eventId: string; now?: GameId | null }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<GameId | null>(null);

  return (
    <section className="team-section how-to-play" aria-label="How to play" data-testid="how-to-play">
      <h2>
        <Bar
          controls={id}
          open={open}
          onClick={() => {
            // The game that is on is the one that opens first.
            if (!open) setShown(now);
            setOpen(!open);
          }}
        >
          How to play
        </Bar>
      </h2>
      <div id={id} hidden={!open}>
        {ORDER.map((game) => (
          <div key={game} className="how-to-play-game">
            <h3>
              <Bar controls={id + game} open={shown === game} onClick={() => setShown(shown === game ? null : game)}>
                {HOW_TO_PLAY[game].label}
                {now === game ? <span className="how-to-play-now">Now</span> : null}
              </Bar>
            </h3>
            <ol id={id + game} className="how-to-play-steps" hidden={shown !== game}>
              {game === 'bonus' && open ? (
                <BonusSteps db={db} eventId={eventId} />
              ) : (
                <Steps steps={HOW_TO_PLAY[game].steps} />
              )}
            </ol>
          </div>
        ))}
      </div>
    </section>
  );
}

function Steps({ steps }: { steps: readonly string[] }) {
  return steps.map((step) => <li key={step}>{step}</li>);
}

/** The rules with the timer and the points that staff saved. */
function BonusSteps({ db, eventId }: { db: Db; eventId: string }) {
  const timers = useDbValue<Partial<TimerSettings>>(db, eventPath('settings/timers', eventId));
  const points = useDbValue<unknown>(db, bonusPointsPath(eventId));
  return <Steps steps={bonusSteps(bonusTimerSeconds(timers.value), readBonusPoints(points.value))} />;
}

function Bar({ controls, open, onClick, children }: { controls: string; open: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="how-to-play-bar" aria-expanded={open} aria-controls={controls} onClick={onClick}>
      <span>{children}</span>
      <svg className="how-to-play-arrow" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
