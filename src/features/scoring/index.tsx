import { PinGate } from '../auth/PinGate';

/** Score page, behind the staff PIN. */
export default function Page() {
  return (
    <PinGate title="Score">
      <section className="page">
        <h1>Score</h1>
      </section>
    </PinGate>
  );
}
