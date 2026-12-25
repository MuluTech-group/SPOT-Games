import { Link } from 'react-router-dom';
import { db as appDb, EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import type { Settings } from '../../lib/domain/types';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../board/useBoard';
import { BrandLogo, SaintPaulIcon } from '../../components/brand/BrandLogo';

export interface HomePageProps {
  db?: Db;
  eventId?: string;
}

/** Home page: welcome area with the church branding, and links to the other pages. */
export default function HomePage({ db = appDb, eventId = EVENT_ID }: HomePageProps) {
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const eventName = typeof settings.value?.name === 'string' ? settings.value.name.trim() : '';
  return (
    <section className="page home-page">
      <div className="home-welcome">
        <div className="home-welcome-text">
          <BrandLogo tone="dark" className="brand-logo-home" />
          <h1>SPOT Games</h1>
          {eventName ? (
            <p className="home-event-name" data-testid="home-event-name">
              {eventName}
            </p>
          ) : null}
          <p className="muted">Game-night scoring for SPOT Church events.</p>
        </div>
        <SaintPaulIcon className="saint-paul-home" />
      </div>

      <section className="home-group" aria-labelledby="home-staff-title">
        <h2 id="home-staff-title" className="home-group-title">Staff</h2>
        <nav aria-label="Staff pages">
          <ul className="home-links">
            <li><Link to="/checkin">Check-in</Link></li>
            <li><Link to="/score">Score</Link></li>
            <li><Link to="/score/settings">Score settings</Link></li>
            <li><Link to="/settings">Settings</Link></li>
          </ul>
        </nav>
        <h3 className="home-subtitle">Games</h3>
        <nav aria-label="Games">
          <ul className="home-links">
            <li><Link to="/host">Host</Link></li>
            <li><Link to="/host/questions">Question board</Link></li>
            <li><Link to="/host/emoji">Emoji puzzles</Link></li>
            <li><Link to="/host/verse">Unscramble the verse</Link></li>
            <li><Link to="/host/family-feud">Family Feud</Link></li>
            <li><Link to="/earlybird">Early arrival</Link></li>
            <li><Link to="/host/ready">Ready for tonight</Link></li>
            <li><Link to="/host/rehearsal">Rehearsal mode</Link></li>
            <li><Link to="/help">Help</Link></li>
          </ul>
        </nav>
      </section>

      <section className="home-group home-group-screen" aria-labelledby="home-screen-title">
        <h2 id="home-screen-title" className="home-group-title">Big screen</h2>
        <nav aria-label="Big screen pages">
          <ul className="home-links home-links-screen">
            <li><Link to="/screen">Big screen (share this one)</Link></li>
            <li><Link to="/board">Leaderboard</Link></li>
            <li><Link to="/winners">Winners</Link></li>
          </ul>
        </nav>
      </section>
    </section>
  );
}
