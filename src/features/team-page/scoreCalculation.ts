import { gameOfActivity } from '../../lib/domain/score';
import { parseEarlyArrivalPlace } from '../../lib/domain/teams';
import type { ScoreEntry } from '../../lib/domain/types';
import { EMOJI_SPEED_ACTIVITY_ID } from '../emoji-host/emojiData';
import { FEUD_SPEED_ACTIVITY_ID } from '../family-feud-host/feudData';
import { gradeOfEntry } from '../verse-panel/verseData';
import { activityLabel, type ScoreLogMap } from './teamPageData';

type Scoring = Parameters<typeof activityLabel>[0];
type QuestionGame = 'emoji' | 'family-feud';

/** One line of the calculation. */
export interface ScoreRow {
  key: string;
  label: string;
  detail?: string;
  points: number;
  /** Taken back by staff: crossed out and not counted. */
  undone?: boolean;
  /** A question of a game: the phone reads this team's own answer for the detail. */
  question?: { game: QuestionGame; id: string; base: number; bonus: number };
}

export interface ScoreGroup {
  id: 'early-arrival' | 'verse' | QuestionGame | 'other';
  name: string;
  points: number;
  /** Time of the last entry that gave or missed points. */
  lastAt: number;
  rows: ScoreRow[];
}

const GROUPS: readonly { id: ScoreGroup['id']; name: string }[] = [
  { id: 'early-arrival', name: 'Early arrival' },
  { id: 'verse', name: 'Unscramble the verse' },
  { id: 'emoji', name: 'Emoji Bible Puzzles' },
  { id: 'family-feud', name: 'Family Feud' },
  { id: 'other', name: 'Other points' },
];

const VERSE_LABELS = { correct: 'Right reference', close: 'Close reference', wrong: 'Wrong reference' } as const;
const MARKERS: Record<QuestionGame, RegExp> = { emoji: /\[emoji:([^\]]+)\]/, 'family-feud': /\[feud:([^\]]+)\]/ };

const isQuestionGame = (id: string): id is QuestionGame => id === 'emoji' || id === 'family-feud';
const sum = (list: readonly { points: number }[]) =>
  Math.round(list.reduce((total, e) => total + (Number(e.points) || 0), 0) * 100) / 100;

/** The played questions of a game in the order they were scored, for "Question 1", "Question 2"... */
function questionsInOrder(entries: readonly ScoreEntry[], game: QuestionGame, playedAt: Record<string, unknown>): [string, number][] {
  const first = new Map<string, number>();
  const seen = (id: string, at: number) => first.set(id, Math.min(first.get(id) ?? Infinity, at));
  for (const e of entries) {
    const id = MARKERS[game].exec(e.reason ?? '')?.[1];
    if (id) seen(id, Number(e.at) || 0);
  }
  for (const [id, at] of Object.entries(playedAt)) if (typeof at === 'number') seen(id, at);
  return [...first].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
}

/**
 * How a team's total was made, by game. Every question that was played has a row, also with 0 points.
 * The groups always add up to the team's total (computeTotals). `emojiPlayedAt` has the questions that
 * no team got right, which have no entry in the score log.
 */
export function scoreCalculation(
  scoreLog: ScoreLogMap,
  teamId: string,
  { scoring, emojiPlayedAt, verseMissed = false }: { scoring?: Scoring; emojiPlayedAt?: unknown; verseMissed?: boolean } = {},
): ScoreGroup[] {
  const all = Object.entries(scoreLog ?? {})
    .filter(([, e]) => e && !e.undoOf)
    .map(([id, e]) => ({ ...e, id }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const mine = all.filter((e) => e.teamId === teamId);
  const played = (emojiPlayedAt && typeof emojiPlayedAt === 'object' ? emojiPlayedAt : {}) as Record<string, unknown>;

  return GROUPS.map(({ id: group, name }): ScoreGroup => {
    const entries = mine.filter((e) => gameOfActivity(e.activityId, scoring) === group);
    const rows: ScoreRow[] = [];
    let lastAt = Math.max(0, ...entries.map((e) => Number(e.at) || 0));
    const plain = (e: (typeof entries)[number], label: string, detail?: string) =>
      rows.push({ key: e.id, label, detail, points: Number(e.points) || 0, ...(e.undone ? { undone: true } : {}) });

    if (isQuestionGame(group)) {
      const marker = MARKERS[group];
      const speedId = group === 'emoji' ? EMOJI_SPEED_ACTIVITY_ID : FEUD_SPEED_ACTIVITY_ID;
      questionsInOrder(all, group, group === 'emoji' ? played : {}).forEach(([questionId, at], i) => {
        const label = 'Question ' + (i + 1);
        const own = entries.filter((e) => marker.exec(e.reason ?? '')?.[1] === questionId);
        const counting = own.filter((e) => !e.undone);
        if (counting.length > 0 || own.length === 0) {
          const bonus = sum(counting.filter((e) => e.activityId === speedId));
          const points = sum(counting);
          rows.push({ key: questionId, label, points, question: { game: group, id: questionId, base: points - bonus, bonus } });
        }
        for (const e of own) if (e.undone) plain(e, label, e.activityId === speedId ? 'Speed bonus' : undefined);
        lastAt = Math.max(lastAt, at);
      });
      for (const e of entries) if (!marker.test(e.reason ?? '')) plain(e, activityLabel(scoring, e));
    } else if (group === 'verse') {
      for (const e of entries) {
        const grade = gradeOfEntry(e);
        plain(e, grade ? VERSE_LABELS[grade] : activityLabel(scoring, e));
      }
      if (verseMissed && entries.length === 0) rows.push({ key: 'verse', label: 'No answer', points: 0 });
    } else {
      for (const e of entries) {
        const place = group === 'early-arrival' ? parseEarlyArrivalPlace(e.reason) : null;
        plain(e, place === null ? activityLabel(scoring, e) : 'Place ' + place);
      }
    }
    return { id: group, name, points: sum(rows.filter((r) => !r.undone)), lastAt, rows };
  }).filter((g) => g.rows.length > 0);
}

/** "+5", "0" or "-1", with a real minus sign. */
export function formatPoints(points: number): string {
  if (points > 0) return '+' + points;
  return points < 0 ? '\u2212' + Math.abs(points) : '0';
}
