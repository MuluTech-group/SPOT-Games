import { useEffect, useState, type RefObject } from 'react';
import type { Db } from '../lib/db/types';
import './resilience.css';

export const SLOW_CONNECTION_DELAY_MS = 10_000;
export const SLOW_CONNECTION_MESSAGE = 'Still connecting. Check the Wi-Fi';
export const DATA_UNREACHABLE_MESSAGE = 'Cannot reach the event data. Trying again...';

export interface LoadingMessageProps {
  className?: string;
  delayMs?: number;
}

/**
 * Shows "Loading…" immediately, and after 10 seconds without data switches to
 * "Still connecting. Check the Wi-Fi" while the page keeps trying.
 */
export function LoadingMessage({
  className = 'muted',
  delayMs = SLOW_CONNECTION_DELAY_MS,
}: LoadingMessageProps) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), delayMs);
    return () => window.clearTimeout(id);
  }, [delayMs]);

  return (
    <p
      className={slow ? `${className} slow-connection-message`.trim() : className}
      role="status"
      aria-live="polite"
      data-slow={slow ? 'true' : 'false'}
    >
      {slow ? SLOW_CONNECTION_MESSAGE : 'Loading…'}
    </p>
  );
}

/**
 * Shows a clear banner when the database cannot be reached (for example while
 * anonymous sign-in is failing and retrying). Not shown on /screen or /board.
 */
export function DataErrorBanner({ db }: { db: Pick<Db, 'subscribeError'> }) {
  const [unreachable, setUnreachable] = useState(false);

  useEffect(() => {
    if (!db.subscribeError) return;
    return db.subscribeError(setUnreachable);
  }, [db]);

  if (!unreachable) return null;
  return (
    <p
      className="data-error-banner"
      role="alert"
      data-testid="data-error-banner"
    >
      {DATA_UNREACHABLE_MESSAGE}
    </p>
  );
}

function hasPlainLoadingText(root: HTMLElement): boolean {
  const nodes = root.querySelectorAll('p, div, span');
  for (const el of nodes) {
    if (el.hasAttribute('data-slow')) continue;
    if (el.children.length > 0) continue;
    const text = el.textContent?.trim();
    if (text === 'Loading…' || text === 'Loading...') return true;
  }
  return false;
}

function hasOwnSlowMessage(root: HTMLElement): boolean {
  return (
    root.querySelector('[data-slow="true"]') !== null ||
    root.querySelector('[data-testid="data-error-banner"]') !== null
  );
}

/**
 * Watches a container for any page showing "Loading…" for 10 seconds without data,
 * showing "Still connecting. Check the Wi-Fi" until data arrives.
 */
export function SlowConnectionWatch({
  containerRef,
  delayMs = SLOW_CONNECTION_DELAY_MS,
}: {
  containerRef: RefObject<HTMLElement | null>;
  delayMs?: number;
}) {
  const [loadingSince, setLoadingSince] = useState<boolean>(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const check = () => {
      const stillLoading = hasPlainLoadingText(root) && !hasOwnSlowMessage(root);
      setLoadingSince(stillLoading);
      if (!stillLoading) setSlow(false);
    };

    check();
    const observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [containerRef]);

  useEffect(() => {
    if (!loadingSince) return;
    const id = window.setTimeout(() => setSlow(true), delayMs);
    return () => window.clearTimeout(id);
  }, [loadingSince, delayMs]);

  if (!slow) return null;
  return (
    <p
      className="slow-connection-banner"
      role="status"
      aria-live="polite"
      data-testid="slow-connection-banner"
    >
      {SLOW_CONNECTION_MESSAGE}
    </p>
  );
}
