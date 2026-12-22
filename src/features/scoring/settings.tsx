import { PinGate } from '../auth/PinGate';

/** Score settings page, behind the staff PIN. */
export default function Page() {
  return (
    <PinGate title="Score settings">
      <section className="page">
        <h1>Score settings</h1>
      </section>
    </PinGate>
  );
}
