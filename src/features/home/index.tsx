import { Link } from 'react-router-dom';

/** Home page: links to the other pages, grouped for staff and the big screen. */
export default function HomePage() {
  return (
    <section className="page home-page">
      <h1>SPOT Games</h1>
      <p className="muted">Game-night scoring for SPOT Church events.</p>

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
            <li><Link to="/host/verse">Scrambled verse</Link></li>
            <li><Link to="/earlybird">Early bird</Link></li>
          </ul>
        </nav>
      </section>

      <section className="home-group home-group-screen" aria-labelledby="home-screen-title">
        <h2 id="home-screen-title" className="home-group-title">Big screen</h2>
        <nav aria-label="Big screen pages">
          <ul className="home-links home-links-screen">
            <li><Link to="/board">Leaderboard</Link></li>
          </ul>
        </nav>
      </section>
    </section>
  );
}
