import { DEFAULT_BONUS_POINTS, type BonusPoints } from '../../lib/domain/bonusRound';

/** The short instructions shown above a game on the leader's phone. Change the wording here. */
export interface HowToPlaySteps {
  /** Shown on the bar: "How to Play Emoji". */
  title: string;
  steps: readonly string[];
}

const count = (n: number, one: string) => n + ' ' + (n === 1 ? one : one + 's');

/** The bonus round rules, with the timer and the points saved on /score/settings. */
export function bonusSteps(seconds: number, points: BonusPoints): string[] {
  return [
    'You have ' + count(seconds, 'second') + ' for as many questions as you can.',
    "One tap answers and brings the next question. You can't go back.",
    'Right gives ' + count(points.right, 'point') + ', wrong takes ' + (points.wrong > 0 ? points.wrong : 'nothing') + ' away.',
  ];
}

export const HOW_TO_PLAY = {
  verse: {
    title: 'How to Play Unscramble the Verse',
    steps: [
      'Open your packet, put the words in order and read the verse.',
      'Find where it is in the Bible, then pick the book, chapter and verse.',
      'Close counts too: right book, and chapter and verse within 5.',
      'Press Submit. You can edit it until Game 1 starts.',
    ],
  },
  emoji: {
    title: 'How to Play Emoji',
    steps: [
      'Look at the emojis on the big screen.',
      'Tap A, B, C or D. You can change it.',
      'Press Submit before time runs out. Faster correct teams get bonus points.',
    ],
  },
  familyFeud: {
    title: 'How to Play Family Feud',
    steps: [
      'Type one answer in each box, in any order.',
      "Press Submit when your team is done. You can't change answers after that.",
      'Faster teams get bonus points.',
    ],
  },
  bonus: {
    title: 'How to Play the bonus round',
    steps: bonusSteps(60, DEFAULT_BONUS_POINTS),
  },
  demo: {
    title: 'How to Play the demo game',
    steps: ['This game only tests the leader page.'],
  },
} satisfies Record<string, HowToPlaySteps>;
