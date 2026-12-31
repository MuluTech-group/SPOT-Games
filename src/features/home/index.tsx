import { Link } from 'react-router-dom';
import { db as appDb, EVENT_ID } from '../../lib/db';
import type { Db } from '../../lib/db/types';
import type { Settings } from '../../lib/domain/types';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../board/useBoard';
import { SaintPaulIcon } from '../../components/brand/BrandLogo';
import { Icon, type IconName } from '../../components/Icon';
import HomeNumbers from './HomeNumbers';
import HomeLeaderboard from './HomeLeaderboard';
import ShareScreenLink from './ShareScreenLink';
import { useHomeScores } from './useHomeScores';
import './home-extras.css';

export interface HomePageProps {
  db?: Db;
  eventId?: string;
}

type TileTone = 'red' | 'blue' | 'amber' | 'purple' | 'green' | 'orange' | 'grey' | 'teal';

interface HomeCardItem {
  to: string;
  label: string;
  description: string;
  icon: IconName;
  tone: TileTone;
}

const GAME_CARDS: readonly HomeCardItem[] = [
  { to: '/host', label: 'Host', description: 'Run the night', icon: 'microphone', tone: 'red' },
  { to: '/host/questions', label: 'Question board', description: 'Choose what to play', icon: 'help', tone: 'blue' },
  { to: '/host/emoji', label: 'Emoji puzzles', description: 'Guess the story', icon: 'smile', tone: 'amber' },
  { to: '/host/verse', label: 'Unscramble the verse', description: 'Put the words in order', icon: 'shuffle', tone: 'purple' },
  { to: '/host/family-feud', label: 'Family Feud', description: 'Find the top answers', icon: 'users', tone: 'green' },
  { to: '/host/bonus', label: 'Bonus round', description: 'Breaks a tie for a top place', icon: 'crown', tone: 'teal' },
  { to: '/earlybird', label: 'Early arrival', description: 'Points for the first teams', icon: 'bolt', tone: 'orange' },
];

const STAFF_CARDS: readonly HomeCardItem[] = [
  { to: '/checkin', label: 'Check-in', description: 'Build teams at the door', icon: 'check-in', tone: 'green' },
  { to: '/score', label: 'Score', description: 'Add points by hand', icon: 'trophy', tone: 'amber' },
  { to: '/score/settings', label: 'Score settings', description: 'Points and timers', icon: 'sliders', tone: 'purple' },
  { to: '/host/ready', label: 'Ready for tonight', description: 'Check everything works', icon: 'flag', tone: 'blue' },
  { to: '/host/rehearsal', label: 'Rehearsal mode', description: 'Practice run', icon: 'clapper', tone: 'red' },
  { to: '/settings', label: 'Settings', description: 'Event and PIN', icon: 'gear', tone: 'grey' },
];

function HomeCard({ item }: { item: HomeCardItem }) {
  return (
    <li>
      <Link to={item.to} className="home-card">
        <span className={`home-icon-tile home-tile-${item.tone}`} aria-hidden="true">
          <Icon name={item.icon} size={22} />
        </span>
        <span className="home-card-body">
          <span className="home-card-title">{item.label}</span>{' '}
          <span className="home-card-desc">{item.description}</span>
        </span>
        <Icon name="chevron" size={18} className="home-card-arrow" />
      </Link>
    </li>
  );
}

/** Home page: welcome area with Saint Paul icon and numbers, small leaderboard, Games and Staff card grids, Big screen and Winners cards. */
export default function HomePage({ db = appDb, eventId = EVENT_ID }: HomePageProps) {
  const settings = useDbValue<Settings>(db, eventPath('settings', eventId));
  const eventName = typeof settings.value?.name === 'string' ? settings.value.name.trim() : '';
  const scores = useHomeScores(db, eventId, settings.value);

  return (
    <section className="page home-page">
      <div className="home-welcome">
        <div className="home-welcome-text">
          <h1>SPOT Games</h1>
          {eventName ? (
            <p className="home-event-name" data-testid="home-event-name">
              {eventName}
            </p>
          ) : null}
        </div>
        <SaintPaulIcon className="saint-paul-home" />
        <HomeNumbers db={db} eventId={eventId} settings={settings.value} scores={scores} />
      </div>

      <div className="home-main">
        <div className="home-groups">
          <section className="home-group" aria-labelledby="home-games-title">
            <h2 id="home-games-title" className="home-group-title">Games</h2>
            <nav aria-label="Games">
              <ul className="home-grid">
                {GAME_CARDS.map((item) => (
                  <HomeCard key={item.to} item={item} />
                ))}
              </ul>
            </nav>
          </section>

          <section className="home-group" aria-labelledby="home-staff-title">
            <h2 id="home-staff-title" className="home-group-title">Staff</h2>
            <nav aria-label="Staff pages">
              <ul className="home-grid">
                {STAFF_CARDS.map((item) => (
                  <HomeCard key={item.to} item={item} />
                ))}
              </ul>
            </nav>
          </section>
        </div>
        <HomeLeaderboard db={db} eventId={eventId} scores={scores} />
      </div>

      <div className="home-bottom">
        <section className="home-panel home-screen-card" aria-labelledby="home-screen-title">
          <div className="home-screen-info">
            <span className="home-screen-icon" aria-hidden="true">
              <Icon name="screen" size={26} />
            </span>
            <div className="home-screen-text">
              <h2 id="home-screen-title" className="home-panel-title">Big screen</h2>
              <p className="home-panel-desc">Open this one on the projector.</p>
            </div>
          </div>
          <nav aria-label="Big screen pages" className="home-screen-actions">
            <Link to="/screen" target="_blank" rel="noopener" className="btn btn-primary home-screen-btn">
              <Icon name="screen" size={18} />
              <span>Open big screen</span>
            </Link>
            <Link to="/board" className="btn home-board-btn">
              Leaderboard
            </Link>
            <ShareScreenLink />
          </nav>
        </section>

        <section className="home-panel home-winners-card" aria-labelledby="home-winners-title">
          <span className="home-winners-tile home-tile-amber" aria-hidden="true">
            <Icon name="trophy" size={26} />
          </span>
          <div className="home-winners-body">
            <h2 id="home-winners-title" className="home-panel-title">Winners</h2>
            <p className="home-panel-desc">Reveal the top three.</p>
            <Link to="/winners" className="home-winners-btn">
              <Icon name="chevron" size={16} />
              <span>Open winners</span>
            </Link>
          </div>
        </section>
      </div>

      <div className="home-footer">
        <Link to="/help" className="home-help-link">
          <Icon name="help" size={18} />
          <span>Help</span>
        </Link>
      </div>
    </section>
  );
}
