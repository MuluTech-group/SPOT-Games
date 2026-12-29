import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';

/** A waiting message in the leader's play area, centered in a card with an icon (T131). */
export default function GameWaiting({
  children,
  kind = 'screen',
  className,
  testId,
}: {
  children: ReactNode;
  kind?: 'screen' | 'clock';
  className?: string;
  testId?: string;
}) {
  return (
    <p className={'game-waiting' + (className ? ' ' + className : '')} data-testid={testId}>
      <Icon name={kind} size={28} />
      <span>{children}</span>
    </p>
  );
}
