import { DEFAULT_FEUD_TIMER_SECONDS } from '../family-feud-host/feudData';

export interface Guide {
  id: string;
  title: string;
  subtitle: string;
  steps: { lead: string; text: string }[];
}

export const GUIDES: readonly Guide[] = [
  {
    id: 'checkin',
    title: 'Check-in guide',
    subtitle: 'For volunteers at the welcome table (/checkin)',
    steps: [
      {
        lead: 'Single guest:',
        text: 'Type the guest name, check "Team leader" if they will hold the team phone, pick a team under "Place on team", and tap "Check in".',
      },
      {
        lead: 'Group & early arrival:',
        text: 'Tap "Add another" for each extra person in the group, check "Team leader" on one person if needed, and tap "Check in". When the first member of a team is checked in, the team gets early arrival points automatically, by the order in which teams get their first member: 5 points for places 1 to 10, 3 for places 11 to 15, and 1 for later places (check /earlybird for the read-only list).',
      },
      {
        lead: 'Choose or change the leader:',
        text: 'Find the guest in the guest list and tap "Make leader". The leader draws one sealed verse packet without looking: type its number. To add or correct it later, use "Add packet" or "Change" in the teams list.',
      },
      {
        lead: 'Show the QR:',
        text: 'A team with members and no leader has a warning border and "No leader yet": tap "Choose leader", pick the member, and type the packet number. The QR card opens once a team has a leader. To open it again later, tap "Show QR for <team>" in the teams list or "Show QR again".',
      },
      {
        lead: 'Fix a mistake:',
        text: 'Tap a member in the box of their team: the pop-up has "Make leader", "Edit name", "Move to another team" and "Remove". The guest list has the same: tap "Rename" to fix a spelling, or "Remove" then "Yes, remove" (tap "Undo removal of <guest name>" if needed). Tap "Retire empty team <team>" to remove an empty team. Every guest needs a different full name: when a name is taken, add a last name, a middle name or an initial.',
      },
    ],
  },
  {
    id: 'host',
    title: 'Host guide',
    subtitle: 'For the host running the evening (/host)',
    steps: [
      {
        lead: 'Follow the night plan:',
        text: 'Start on the Host page to check what is next, control the big screen (including "Big screen look: Light / Dark", which stays light until you switch it), and jump into each game. Use the sun/moon button in the top bar to switch staff pages between light and dark; printed guides always print in light. Starting Game 1 (Emoji) for real (not practice) closes early arrival (/earlybird is read-only): a team whose first member checks in after that gets no early arrival points.' + ' Family Feud gives the teams ' + DEFAULT_FEUD_TIMER_SECONDS + ' seconds for each question by default. Change the time on the scoring settings (/score/settings), or use "Load the new default points and timers" there to put it back to ' + DEFAULT_FEUD_TIMER_SECONDS + ' seconds. The ready check (/host/ready) shows the time and warns when it is more than 300 seconds.',
      },
      {
        lead: 'Run each game step by step:',
        text: 'Share /screen on the projector (never share the host page). For emoji and Family Feud, tap the main button step by step: "Start game" (5-second countdown, then the first question opens by itself on the big screen and on every phone, and the timer starts), wait for 0:00 or tap "End time early", then reveal ("Reveal answer" for Emoji, or reveal Family Feud answers in any order with "Reveal" / "Reveal all the rest"), then "Next question" (one press: the next question opens at once on the big screen and on every phone, with no countdown, and the timer starts) or "End game". If this page was closed or offline when the countdown ended, the button "Start answers" appears so you can open the question yourself. "Comeback questions" on /settings and /host is off by default. When it is on, the bottom half gets double points on the last Family Feud questions, fixed when the question opens. During each game, the big screen and every team phone show two boxes at the top: "Points in this game" and "Still to win". Both are what one team can earn: the points of all selected emoji questions, the full board of every ready Family Feud question with its multiplier, or 10 for Unscramble the verse. "Still to win" goes down when a question is fully revealed and its points are given, and it is 0 at the end of the game. Speed bonuses are not included ("plus speed bonuses", for emoji and Family Feud only). If you change the question list during a game, the numbers follow at the next step. Between games, the leaderboard on the big screen shows the next game, for example "Next: Family Feud, up to 840 points". Unscramble the verse: tap "Open the verse" early in the evening. It locks and scores by itself when you start the emoji game, which first shows the teams that have not submitted. Correct a decision with "Mark as correct" or "Mark as wrong". "Take back your decision" undoes that. A correct verse gives 10 points, a close one 7 (right book, and chapter and verse within 5), a submitted but wrong verse 2, and nothing submitted 0.  Before guests arrive, open "Ready for tonight" (/host/ready): it checks 10 verses, a packet number for every team with a leader, the new points, timers of 30 and 60 seconds, and whether Comeback questions are on or off.',
      },
      {
        lead: 'Hide the board before winners:',
        text: 'Between games, the leaderboard (/board and /screen) shows each team\'s points by game (Early arrival, Unscramble the verse, Emoji, Family Feud, and Total). On the Host page, tap "Hide scores on board" to keep all columns and ranks secret (tap "Show scores on board" to show them again).',
      },
      {
        lead: 'Bonus round and winners:',
        text: 'When you end Family Feud and teams share one of the top 5 places (or top 3, see "Bonus round places" in Settings), those teams are called to the bonus round by themselves, on their phones and on the "Bonus round" card of this page. From then until 1st place is revealed, the leaderboard on the big screen and the ranks on the phones are hidden by themselves. Only staff can see which place is tied, so do not say it out loud. Tap "Open bonus round" to show the teams on the big screen, wait until they are ready, then tap "Start": 5 seconds of countdown, then 60 seconds. Each right answer gives 3, each wrong one takes 1, and everyone starts at 0. The round runs and scores by itself. The bonus score is never added to a team\'s points: it only decides the order of the teams that were tied. Tap "Skip" to let them share the place ("Undo skip" brings it back until the winners are prepared). With no tie, nothing happens. You can try it before the event with "Practice round" on the bonus round page (/host/bonus). To reveal the winners, open "Winners reveal", tap "Prepare", then tap the main reveal button step by step ("Back" steps back, "End" finishes and shows the final leaderboard). Phones show their rank again from 1st place on. If teams are still tied when you tap "Prepare", the page asks if you want to play the bonus round or share the place. "tie breaker" beside a team means the bonus round decided its place.',
      },
      {
        lead: 'Keep a backup:',
        text: 'Teams can save a nickname once from the leader page, and it shows at once with no approval. Everyone (guests and staff) sees only the nickname, "Lions", with the team color beside it. A team without a nickname shows "Blue-7". On the Host page, the "Nicknames" switch is on by default: turn it off to hide every nickname on every page. "Remove nickname" removes one team\'s nickname, frees the name, and stops that team from setting a new one until you tap "Allow again". This is the only way to change a saved nickname. Export adds a nickname column to teams.csv. On the Host page, tap "Export" any time to download a copy of teams and scores.',
      },
    ],
  },
  {
    id: 'leader',
    title: 'Leader guide',
    subtitle: 'For team leaders using their phone',
    steps: [
      {
        lead: 'Scan the QR:',
        text: 'Scan your team QR code at check-in to open your team page. No login is needed.',
      },
      {
        lead: 'Keep the page open:',
        text: 'On your team page, the "Team nickname" card lets your team pick a nickname of 2 to 20 characters. Tap Save, then "Yes, save" in the pop-up: nothing is saved before that. You can save only once, so choose carefully. A nickname that another team already has, or that looks like a team name such as "Blue" or "Team 7", is refused. With a nickname, screens show your team as only its nickname, "Lions", and your team page shows "Blue-7" in small text under it; the wristband color name stays for check-in and scoring. A phone that is view only after passing leadership cannot set it. Leave your team page open during the night (use the sun/moon button in the top bar to switch between light and dark). Your score, rank, and every game appear here automatically. At the top of each game, two boxes show "Points in this game" and "Still to win": how much one team can earn in this game, and how much is still left, including the question on screen. They go down after a question is fully revealed, and speed bonuses come on top.',
      },
      {
        lead: 'Answers save automatically:',
        text: 'Tap your choice and "Submit" before the timer ends. Family Feud boxes save automatically as you type; tap "Submit answers" when your team is done, because the first three teams with a right answer get bonus points. You can\'t change your answers after that. For Unscramble the verse, put the words in your packet in order, then pick the book, chapter and verse it is from and tap "Submit"; you can edit it until Game 1 starts. Close counts too: right book, and chapter and verse within 5. Bonus round: if your team is tied for a top 3 place after Family Feud, your phone calls you to a bonus round. Tap "We\'re ready" and wait for the start. You get 60 seconds: one tap answers and brings the next question, and you can\'t go back. A right answer gives 3, a wrong one takes 1. Your score is on the big screen, not on your phone, until the end.',
      },
      {
        lead: 'Pass leadership:',
        text: 'Tap "Pass leadership" on your team page, pick another member of your team, and confirm. Show them the QR code so they can scan it and type their full name. Once they match, their phone becomes the leader page and yours becomes view-only. A pending pass ends after 10 minutes or when you tap Cancel, and check-in can always override it with "Make leader".',
      },
      {
        lead: 'Lost or dead phone:',
        text: 'Scan the QR code "Team leaders: lost your page?" on the big screen between games and type your full name, or go to check-in and scan your team QR code again. The newest phone is the leader phone. Your team score and answers stay saved.',
      },
    ],
  },
];

export const TROUBLESHOOTING: readonly { problem: string; fix: string }[] = [
  {
    problem: 'No internet',
    fix: 'The header shows "Offline - changes will sync". Keep the page open: Family Feud answers stay saved on the phone and retry automatically when the connection returns.',
  },
  {
    problem: 'Wrong name',
    fix: 'On Check-in, find the guest in the guest list and tap "Rename".',
  },
  {
    problem: 'Team without a leader',
    fix: 'The QR code stays hidden until a leader is chosen. On Check-in, tap "Choose leader" in the box of that team.',
  },
  {
    problem: "Leader's phone died",
    fix: 'On Check-in, tap "Show QR for <team>" and scan it on another phone. Or tap "QR code for lost pages" there or on the Host page: the leader scans it and types their full name. The team score and saved answers stay intact.',
  },
  {
    problem: 'A phone went offline in the bonus round',
    fix: 'Keep the page open. Answers are saved on the phone with the time of the tap and are sent when the connection returns, up to 5 seconds after 0:00. If something went wrong for everyone, tap "Stop the round" or "Run again" on the bonus round page (/host/bonus).',
  },
  {
    problem: 'A game is stuck',
    fix: 'For emoji or Family Feud, go to the game host page and follow the large main button ("End time early", then reveal, then "Next question" or "End game"). If the verse locked too early because Game 1 was started by mistake, tap "Unlock the verse" on its host page.',
  },
];

/** Returns the matching /help anchor for a staff page, or null for public/guest pages. */
export function staffHelpHref(pathname: string): string | null {
  if (pathname === '/checkin' || pathname.startsWith('/checkin/')) return '/help#checkin';
  if (
    pathname === '/host' ||
    pathname.startsWith('/host/') ||
    pathname === '/score' ||
    pathname.startsWith('/score/') ||
    pathname === '/earlybird' ||
    pathname === '/settings' ||
    pathname.startsWith('/settings/')
  ) {
    return '/help#host';
  }
  return null;
}
