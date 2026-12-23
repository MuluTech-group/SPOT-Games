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
        lead: 'Group:',
        text: 'Tap "Add another" for each extra person in the group, check "Team leader" on one person if needed, and tap "Check in".',
      },
      {
        lead: 'Choose or change the leader:',
        text: 'Find the guest in the guest list and tap "Make leader".',
      },
      {
        lead: 'Show the QR:',
        text: 'The QR card opens once a team has a leader. To open it again later, tap "Show QR for <team>" in the teams list or "Show QR again".',
      },
      {
        lead: 'Fix a mistake:',
        text: 'Tap "Rename" to fix a spelling, or "Remove" then "Yes, remove" (tap "Undo" if needed). Tap "Retire empty team <team>" to remove an empty team.',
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
        text: 'Start on the Host page to check what is next, control the big screen, and jump into each game.',
      },
      {
        lead: 'Run each question:',
        text: 'On the game host page, tap "Open" to start the timer, "Lock" to stop answers early if needed, "Reveal" to show and score it, and "Next" to move on.',
      },
      {
        lead: 'Hide the board before winners:',
        text: 'On the Host page, tap "Hide scores on board" to keep ranks secret (tap "Show scores on board" to show them again).',
      },
      {
        lead: 'Reveal winners:',
        text: 'Open "Winners reveal", tap "Prepare", then tap the main reveal button step by step ("Back" steps back, "End" finishes).',
      },
      {
        lead: 'Keep a backup:',
        text: 'On the Host page, tap "Export" any time to download a copy of teams and scores.',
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
        text: 'Leave your team page open during the night. Your score, rank, and every game appear here automatically.',
      },
      {
        lead: 'Answers save automatically:',
        text: 'Tap your choice or type your answers before the timer ends. Family Feud boxes save automatically as you type; Scrambled Verse uses "Submit".',
      },
      {
        lead: 'Lost or dead phone:',
        text: 'Go back to check-in and scan your team QR code again on another phone. Your team score and answers stay saved.',
      },
    ],
  },
];

export const TROUBLESHOOTING: readonly { problem: string; fix: string }[] = [
  {
    problem: 'No internet',
    fix: 'The header shows "offline". Keep the page open: Family Feud answers stay saved on the phone and retry automatically when the connection returns.',
  },
  {
    problem: 'Wrong name',
    fix: 'On Check-in, find the guest in the guest list and tap "Rename".',
  },
  {
    problem: 'Team without a leader',
    fix: 'The QR code stays hidden until a leader is chosen. On Check-in, tap "Make leader" next to a member of that team.',
  },
  {
    problem: "Leader's phone died",
    fix: 'On Check-in, tap "Show QR for <team>" and scan it on another phone; the team score and saved answers stay intact.',
  },
  {
    problem: 'A game is stuck',
    fix: 'On the Host page, tap "Close game" to close an open game, or tap "Reveal" on the game host page to finish a locked question before "Next".',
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
