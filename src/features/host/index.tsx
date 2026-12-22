import { PinGate } from '../auth/PinGate';

/** Host page, behind the staff PIN. */
export default function Page() {
  return (
    <PinGate title="Host">
      <section className="page">
        <h1>Host</h1>
      </section>
    </PinGate>
  );
}
