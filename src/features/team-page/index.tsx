import { useParams } from 'react-router-dom';

/** Route stub for the public leader page /t/:code. */
export default function TeamPage() {
  const { code } = useParams<{ code: string }>();
  return (
    <section className="page">
      <h1>Team page</h1>
      {code ? <p className="muted">Team code: {code}</p> : null}
    </section>
  );
}
