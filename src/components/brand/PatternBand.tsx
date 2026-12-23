import { useId } from 'react';
import './brand.css';

/**
 * Pattern band like the top and bottom edge of the event slides: a green band with a gold line
 * and small gold and crimson diamonds (inline SVG). Replaces the old .app-border pattern.
 */
export function PatternBand({ className }: { className?: string }) {
  const id = 'pb' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <div className={'pattern-band' + (className ? ' ' + className : '')} aria-hidden="true" data-testid="pattern-band">
      <svg className="pattern-band-svg" width="100%" height="100%" preserveAspectRatio="none" focusable="false">
        <defs>
          <pattern id={id} width="28" height="14" patternUnits="userSpaceOnUse">
            <path d="M7 2.5 11.5 7 7 11.5 2.5 7Z" fill="#c9a227" />
            <path d="M21 3.5 24.5 7 21 10.5 17.5 7Z" fill="#9f1239" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="#0f6b4f" />
        <rect width="100%" height="100%" fill={'url(#' + id + ')'} />
        <rect x="0" y="0" width="100%" height="1.5" fill="#c9a227" />
        <rect x="0" y="100%" width="100%" height="1.5" fill="#c9a227" transform="translate(0,-1.5)" />
      </svg>
    </div>
  );
}
