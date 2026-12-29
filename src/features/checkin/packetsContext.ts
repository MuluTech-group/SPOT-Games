import { createContext } from 'react';
import type { TeamWithId } from '../../lib/domain/teams';

/** What every packet grid on the check-in page needs. */
export interface Packets {
  count: number;
  teams: readonly TeamWithId[];
  labelOf: (team: TeamWithId) => string;
}

export const PacketsContext = createContext<Packets | null>(null);
