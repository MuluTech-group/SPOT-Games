import { Link } from 'react-router-dom';

/** Home page: links to the other pages. */
export default function HomePage() {
  return (
    <section className="page">
      <h1>SPOT Games</h1>
      <p className="muted">Game-night scoring for SPOT Church events.</p>
      <nav aria-label="Pages">
        <ul className="home-links">
          <li><Link to="/checkin">Check-in</Link></li>
          <li><Link to="/score">Score</Link></li>
          <li><Link to="/score/settings">Score settings</Link></li>
          <li><Link to="/host">Host</Link></li>
          <li><Link to="/settings">Settings</Link></li>
          <li><Link to="/board">Leaderboard</Link></li>
        </ul>
      </nav>
    </section>
  );
}
