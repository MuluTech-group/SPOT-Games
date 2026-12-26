/** The short instructions shown above a game on the leader's phone. Change the wording here. */
export interface HowToPlaySteps {
  /** Shown on the bar: "How to Play Emoji". */
  title: string;
  steps: readonly string[];
}

export const HOW_TO_PLAY = {
  verse: {
    title: 'How to Play Unscramble the Verse',
    steps: [
      'Open your packet and put the words in order.',
      'Pick the book, chapter and verse, then type the words in order.',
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
    steps: [
      'You have 60 seconds for as many questions as you can.',
      'One tap answers and brings the next question. You can\'t go back.',
      'Right gives 3 points, wrong takes 1 away.',
    ],
  },
  demo: {
    title: 'How to Play the demo game',
    steps: ['This game only tests the leader page.'],
  },
} satisfies Record<string, HowToPlaySteps>;
