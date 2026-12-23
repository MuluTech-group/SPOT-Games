import { PinGate } from '../auth/PinGate';

/** Check-in page, behind the staff PIN. */
export default function Page() {
  return (
    <PinGate title="Check-in">
      <section className="page">
        <h1>Check-in</h1>
      </section>
    </PinGate>
  );
}
