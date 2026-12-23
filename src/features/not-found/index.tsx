import { Link } from 'react-router-dom';

/** Shown for unknown URLs. */
export default function NotFoundPage() {
  return (
    <section className="page">
      <h1>Page not found</h1>
      <p><Link to="/">Back to home</Link></p>
    </section>
  );
}
