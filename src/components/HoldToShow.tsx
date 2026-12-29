import { useEffect, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon } from './Icon';
import './hold-to-show.css';

const HIDDEN_TEXT = '•'.repeat(5);

/**
 * A secret that shows only while its eye button is held, with a mouse, a finger, or Space or Enter.
 * While hidden, the text is not in the page at all.
 */
export function HoldToShow({
  text,
  label,
  room,
}: {
  text: string;
  label: string;
  /** Characters to keep free, so the button does not move away from the finger when the text shows. */
  room: number;
}) {
  const [held, setHeld] = useState(false);
  const hide = () => setHeld(false);

  useEffect(() => {
    if (!held) return;
    // Another tab or window: the button never hears the release.
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [held]);

  function onPointerDown(e: PointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    // A finger stays captured by the button, so moving off it would not count as leaving.
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setHeld(true);
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    setHeld(true);
  }

  return (
    <span className="hold-to-show">
      <span className="hold-to-show-text" style={{ minWidth: room + 'ch' }}>{held ? text : HIDDEN_TEXT}</span>
      <button
        type="button"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerUp={hide}
        onPointerLeave={hide}
        onPointerCancel={hide}
        onKeyDown={onKeyDown}
        onKeyUp={hide}
        onBlur={hide}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Icon name="eye" size={20} />
      </button>
    </span>
  );
}
