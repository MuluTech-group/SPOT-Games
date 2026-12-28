import { readStoredQuestions } from '../family-feud-host/feudData';
import { normalizeNightPlan } from '../host/nightPlanData';
import { readEmojiList } from '../questions/questionsData';

/** Teams on the small leaderboard. */
export const HOME_BOARD_TOP = 7;

const GAME_PATHS: readonly string[] = ['/host/verse', '/host/emoji', '/host/family-feud'];

/** Games in the night plan. Check-in, winners and the bonus round are not games of their own. */
export function countGames(settings: unknown): number {
  const plan = (settings as { nightPlan?: unknown } | null)?.nightPlan;
  return new Set(normalizeNightPlan(plan).map((step) => step.path).filter((path) => path && GAME_PATHS.includes(path))).size;
}

/** Selected emoji questions plus Family Feud questions marked ready, as on "Ready for tonight". */
export function countChosenQuestions(emoji: unknown, feud: unknown): number {
  return (
    readEmojiList(emoji).filter((q) => q.selected !== false).length +
    readStoredQuestions(feud).filter((q) => q.ready).length
  );
}

/** The address staff open on the projector. */
export function bigScreenAddress(origin: string): string {
  return origin + '/screen';
}
