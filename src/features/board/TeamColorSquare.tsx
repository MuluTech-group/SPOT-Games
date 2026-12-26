/**
 * Small square in the team color, shown before the team name on the leaderboards (T68, #182).
 * It shows only the color, never a number. The outline (--chip-ring) keeps White and Black visible.
 * The color comes from the event settings (a team color), so it is set inline.
 */
export function TeamColorSquare({ colorHex, colorId }: { colorHex: string | null | undefined; colorId?: string }) {
  return (
    <span
      className="team-color-square"
      data-testid="team-color-square"
      data-color={colorId}
      style={colorHex ? { backgroundColor: colorHex } : undefined}
      aria-hidden="true"
    />
  );
}

export default TeamColorSquare;
