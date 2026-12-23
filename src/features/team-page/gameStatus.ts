/**
 * True when a game status value means "open". Accepts the string 'open',
 * true, or an object like { open: true } / { state: 'open' } / { status: 'open' }.
 */
export function isGameOpen(status: unknown): boolean {
  if (status === 'open' || status === true) return true;
  if (status && typeof status === 'object') {
    const s = status as Record<string, unknown>;
    return s.open === true || s.state === 'open' || s.status === 'open';
  }
  return false;
}

/** Path of a game's status: /events/{eventId}/games/{id}/status. */
export function gameStatusPath(eventId: string, gameId: string): string {
  return 'events/' + eventId + '/games/' + gameId + '/status';
}
