import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import './not-found.css';

/** Shown for unknown URLs. */
export default function NotFoundPage() {
  return (
    <section className="page not-found-page">
      <div className="not-found-card">
        <span className="not-found-icon">
          <Icon name="help" size={28} />
        </span>
        <h1>Page not found</h1>
        <p>
          <Link className="not-found-home" to="/">
            <Icon name="home" size={18} /> Back to home
          </Link>
        </p>
      </div>
    </section>
  );
}
