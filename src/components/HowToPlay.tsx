import { useId, useState } from 'react';
import './howToPlay.css';

export interface HowToPlayProps {
  title: string;
  steps: readonly string[];
}

/**
 * A bar with a down arrow that opens a small box with the steps of a game.
 * Closed at first. Only a tap opens or closes it, never the game itself.
 */
export function HowToPlay({ title, steps }: HowToPlayProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="how-to-play">
      <button
        type="button"
        className="how-to-play-bar"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{title}</span>
        <svg className="how-to-play-arrow" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <ol id={id} className="how-to-play-steps" hidden={!open}>
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}
