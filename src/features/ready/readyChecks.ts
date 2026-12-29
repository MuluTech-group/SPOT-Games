import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { effectiveLeaderId, type LeadershipMap } from '../../lib/domain/leadership';
import type { Settings, TeamColor, TimerSetting } from '../../lib/domain/types';
import { displayTeamName, earlyArrivalPath } from '../../lib/domain/teams';
import { toArray } from '../auth/settingsStore';
import { CHOICES } from '../emoji-host/emojiData';
import { feudRankPointsPath, feudTimerSeconds, readRankPoints, readStoredQuestions } from '../family-feud-host/feudData';
import { answerPoints, matchOne, type FeudQuestion } from '../../lib/domain/feudMatch';
import { readWordLists } from '../questions/feudBoardData';
import { defaultChanges } from '../scoring/defaultValues';
import { readTimerSound } from '../../lib/domain/timerSound';
import { readComebackEnabled } from '../family-feud-host/comeback';
import {
  GAMES,
  gamePhase,
  isGameShownOpen,
  isLeaderConnected,
  normalizeDisplay,
  type GuestMap,
  type PresenceMap,
  type ScoreLogMap,
  type TeamMap,
} from '../host/hostData';
import { readEmojiList } from '../questions/questionsData';
import { BONUS_MIN_QUESTIONS, readBonusQuestions, readyBonusQuestions } from '../bonus-host/bonusData';
import { VERSE_GAME_NAME, readSubmissions, readVerses } from '../verse-panel/verseData';

/** 'neutral' means the check does not apply yet (for example, the event has not started). */
export type CheckLevel = 'green' | 'yellow' | 'red' | 'neutral';
export type CheckSection = 'setup' | 'live';
export type ExpectedBoardState = 'shown' | 'hidden';

export interface ReadyCheck {
  id: string;
  section: CheckSection;
  label: string;
  level: CheckLevel;
  message: string;
  fixTo: string;
  fixLabel: string;
}

export interface ReadySnapshot {
  settings: Partial<Settings> | null;
  teams: TeamMap;
  guests: GuestMap;
  leadership?: LeadershipMap;
  scoreLog: ScoreLogMap;
  submissions: unknown;
  games: Record<string, { status?: unknown } | null> | null;
  display: unknown;
  presence: PresenceMap;
  content: { emoji?: unknown; feud?: unknown; verse?: unknown; bonus?: { questions?: unknown } } | null;
  wordLists: Record<string, unknown> | null;
  /** Raw earlyArrival record. Once it is saved, no team gets early arrival points any more. */
  earlyArrival?: unknown;
  /** Raw settings/feudRankPoints (points by rank), used for answers saved without their own points. */
  rankPoints?: unknown;
}

export interface ReadyCheckContext {
  eventId: string;
  online: boolean;
  demoMode: boolean;
  expectedBoard: ExpectedBoardState;
  now: number;
}

function plural(n: number, singular: string, pluralForm = singular + 's'): string {
  return n === 1 ? singular : pluralForm;
}

function countNonNullEntries(map: Record<string, unknown> | null | undefined): number {
  if (!map || typeof map !== 'object') return 0;
  return Object.values(map).filter((v) => v != null).length;
}

/** Counts team answers stored under /events/{eventId}/submissions. */
export function countSubmissions(raw: unknown): number {
  if (!raw || typeof raw !== 'object') return 0;
  const root = raw as Record<string, unknown>;
  let total = 0;

  for (const [gameId, gameNode] of Object.entries(root)) {
    if (!gameNode || typeof gameNode !== 'object') continue;
    if (gameId === 'verse') {
      total += Object.keys(readSubmissions(gameNode)).length;
    } else {
      for (const questionNode of Object.values(gameNode as Record<string, unknown>)) {
        if (!questionNode || typeof questionNode !== 'object') continue;
        total += countNonNullEntries(questionNode as Record<string, unknown>);
      }
    }
  }
  return total;
}
/** Reads all event slices needed for the readiness check. */
export async function loadReadySnapshot(db: Db, eventId: string): Promise<ReadySnapshot> {
  const [
    settings,
    teams,
    guests,
    leadership,
    scoreLog,
    submissions,
    games,
    display,
    presence,
    content,
    wordLists,
    rankPoints,
    earlyArrival,
  ] =
    await Promise.all([
      db.get<Partial<Settings>>(eventPath('settings', eventId)),
      db.get<TeamMap>(eventPath('teams', eventId)),
      db.get<GuestMap>(eventPath('guests', eventId)),
      db.get<LeadershipMap>(eventPath('leadership', eventId)),
      db.get<ScoreLogMap>(eventPath('scoreLog', eventId)),
      db.get<unknown>(eventPath('submissions', eventId)),
      db.get<Record<string, { status?: unknown } | null>>(eventPath('games', eventId)),
      db.get<unknown>(eventPath('display', eventId)),
      db.get<PresenceMap>(eventPath('presence', eventId)),
      db.get<NonNullable<ReadySnapshot['content']>>(eventPath('content', eventId)),
      db.get<Record<string, unknown>>(eventPath('wordLists', eventId)),
      db.get<unknown>(feudRankPointsPath(eventId)),
      db.get<unknown>(earlyArrivalPath(eventId)),
    ]);

  return {
    settings,
    teams,
    guests,
    leadership,
    scoreLog,
    submissions,
    games,
    display,
    presence,
    content,
    wordLists,
    rankPoints,
    earlyArrival,
  };
}

/** 1. Connected to the database, not in DEMO MODE, and event name shown. */
export function checkConnection(snapshot: ReadySnapshot, ctx: ReadyCheckContext): ReadyCheck {
  const trimmedName = typeof snapshot.settings?.name === 'string' ? snapshot.settings.name.trim() : '';
  const displayName = trimmedName || ctx.eventId;

  if (!ctx.online) {
    return {
      id: 'connection',
      section: 'setup',
      label: 'Database connection',
      level: 'red',
      message: `Not connected to the database for ${displayName}.`,
      fixTo: '/settings/event',
      fixLabel: 'Event tools',
    };
  }
  if (ctx.demoMode) {
    return {
      id: 'connection',
      section: 'setup',
      label: 'Database connection',
      level: 'red',
      message: `Running in DEMO MODE (data not saved) for ${displayName}.`,
      fixTo: '/settings/event',
      fixLabel: 'Event tools',
    };
  }
  if (!trimmedName) {
    return {
      id: 'connection',
      section: 'setup',
      label: 'Database connection',
      level: 'yellow',
      message: `Connected to the database (${ctx.eventId}), but no event name is set.`,
      fixTo: '/settings/event',
      fixLabel: 'Event tools',
    };
  }
  return {
    id: 'connection',
    section: 'setup',
    label: 'Database connection',
    level: 'green',
    message: `Connected to the database for ${trimmedName}.`,
    fixTo: '/settings/event',
    fixLabel: 'Event tools',
  };
}

/** 2. Event is clean: no guests, teams, scores or answers left from a test, and early arrival is not closed. */
export function checkEventClean(snapshot: ReadySnapshot): ReadyCheck {
  const guests = countNonNullEntries(snapshot.guests);
  const teams = countNonNullEntries(snapshot.teams);
  const scores = countNonNullEntries(snapshot.scoreLog);
  const answers = countSubmissions(snapshot.submissions);

  const parts: string[] = [];
  if (guests > 0) parts.push(`${guests} ${plural(guests, 'guest')}`);
  if (teams > 0) parts.push(`${teams} ${plural(teams, 'team')}`);
  if (scores > 0) parts.push(`${scores} ${plural(scores, 'score')}`);
  if (answers > 0) parts.push(`${answers} ${plural(answers, 'answer')}`);
  if (snapshot.earlyArrival != null) parts.push('early arrival already closed');

  if (parts.length === 0) {
    return {
      id: 'clean',
      section: 'setup',
      label: 'Clean event',
      level: 'green',
      message: 'Event is clean with no guests, teams, scores or answers.',
      fixTo: '/settings/event',
      fixLabel: 'Start fresh',
    };
  }
  return {
    id: 'clean',
    section: 'setup',
    label: 'Clean event',
    level: 'yellow',
    message: `Leftover event data found: ${parts.join(', ')}.`,
    fixTo: '/settings/event',
    fixLabel: 'Start fresh',
  };
}

/** 3. Team colors, team size and timers are set. */
export function checkSettings(snapshot: ReadySnapshot): ReadyCheck {
  const colors = toArray<TeamColor>(snapshot.settings?.teamColors).filter(
    (c) =>
      c &&
      typeof c.id === 'string' &&
      c.id.trim() !== '' &&
      typeof c.name === 'string' &&
      c.name.trim() !== '' &&
      typeof c.hex === 'string' &&
      c.hex.trim() !== '',
  );
  const size = snapshot.settings?.teamSize;
  const hasTeamSize = typeof size === 'number' && Number.isFinite(size) && size >= 1;
  const rawTimers = toArray<TimerSetting>(snapshot.settings?.timers?.timers);
  const validTimers = rawTimers.filter(
    (t) => t && typeof t.seconds === 'number' && Number.isFinite(t.seconds) && t.seconds > 0,
  );
  const hasTimers = rawTimers.length > 0 && validTimers.length === rawTimers.length;

  const missing: string[] = [];
  if (colors.length === 0) missing.push('team colors');
  if (!hasTeamSize) missing.push('team size');
  if (!hasTimers) missing.push('timers');

  if (missing.length > 0) {
    return {
      id: 'settings',
      section: 'setup',
      label: 'Event settings',
      level: 'red',
      message: `Settings not ready: missing or invalid ${missing.join(', ')}.`,
      fixTo: '/settings',
      fixLabel: 'Settings',
    };
  }
  return {
    id: 'settings',
    section: 'setup',
    label: 'Event settings',
    level: 'green',
    message: `${colors.length} team ${plural(colors.length, 'color')}, team size ${size}, and ${validTimers.length} ${plural(validTimers.length, 'timer')} are set.`,
    fixTo: '/settings',
    fixLabel: 'Settings',
  };
}

/** 4a. Emoji: number of selected questions, each has four options and an answer. */
export function checkEmoji(snapshot: ReadySnapshot): ReadyCheck {
  const all = readEmojiList(snapshot.content?.emoji);
  const selected = all.filter((q) => q.selected !== false);

  if (selected.length === 0) {
    return {
      id: 'emoji',
      section: 'setup',
      label: 'Emoji Bible Puzzles',
      level: 'red',
      message: 'No emoji questions are selected.',
      fixTo: '/host/questions',
      fixLabel: 'Question board',
    };
  }

  let broken = 0;
  for (const q of selected) {
    const hasFourOptions = CHOICES.every(
      (c) => typeof q.options?.[c] === 'string' && q.options[c].trim() !== '',
    );
    const hasAnswer = (CHOICES as readonly string[]).includes(q.answer);
    if (!hasFourOptions || !hasAnswer) broken += 1;
  }

  if (broken > 0) {
    return {
      id: 'emoji',
      section: 'setup',
      label: 'Emoji Bible Puzzles',
      level: 'red',
      message: `${selected.length} selected emoji ${plural(selected.length, 'question')}, but ${broken} ${broken === 1 ? 'is' : 'are'} missing four options or an answer.`,
      fixTo: '/host/questions',
      fixLabel: 'Question board',
    };
  }

  return {
    id: 'emoji',
    section: 'setup',
    label: 'Emoji Bible Puzzles',
    level: 'green',
    message: `${selected.length} selected emoji ${plural(selected.length, 'question')}, all with four options and an answer.`,
    fixTo: '/host/questions',
    fixLabel: 'Question board',
  };
}

/** How many board answers no word of the list counts as, by the matcher of the live game. */
function countAnswersNotInList(q: FeudQuestion, words: readonly string[]): number {
  const found = new Set<number>();
  // Exact words first: they nearly always settle it, and the matcher is slow on lists of hundreds of words.
  const exact = new Set(q.answers.flatMap((a) => [a.text, ...a.aliases]).map((t) => t.trim().toLowerCase()));
  const isExact = (word: string) => exact.has(word.trim().toLowerCase());
  for (const word of [...words.filter(isExact), ...words.filter((w) => !isExact(w))]) {
    if (found.size === q.answers.length) break;
    const index = matchOne(word, q);
    if (index !== null) found.add(index);
  }
  return q.answers.length - found.size;
}

/** 4b. Family Feud: ready questions, every answer has points, word lists exist and contain every board answer. */
export function checkFamilyFeud(snapshot: ReadySnapshot): ReadyCheck {
  const all = readStoredQuestions(snapshot.content?.feud);
  const ready = all.filter((q) => q.ready);
  const wordLists = readWordLists(snapshot.wordLists);
  const rankPoints = readRankPoints(snapshot.rankPoints);

  if (ready.length === 0) {
    return {
      id: 'family-feud',
      section: 'setup',
      label: 'Family Feud',
      level: 'red',
      message: 'No Family Feud questions are marked ready.',
      fixTo: '/host/questions',
      fixLabel: 'Question board',
    };
  }

  let noAnswers = 0;
  let missingPoints = 0;
  let missingWordLists = 0;
  let missingFromWordList = 0;
  /** Numbers as on the question board, which also lists the questions that are not ready. */
  const missingIn: number[] = [];

  for (const q of ready) {
    if (q.answers.length === 0) {
      noAnswers += 1;
      continue;
    }
    // Since #86 an answer saved with the points-by-rank setting has no points of its own.
    // Work out its points the same way the game does, and only report it when that is 0 or less.
    q.answers.forEach((a, index) => {
      if (answerPoints(a, index, rankPoints) <= 0) {
        missingPoints += 1;
      }
    });
    if (q.wordList) {
      const list = wordLists[q.wordList];
      if (!list) {
        missingWordLists += 1;
      } else {
        const missing = countAnswersNotInList(q, list.words);
        if (missing > 0) {
          missingFromWordList += missing;
          missingIn.push(all.indexOf(q) + 1);
        }
      }
    }
  }

  const issues: string[] = [];
  if (noAnswers > 0) issues.push(`${noAnswers} without answers`);
  if (missingPoints > 0) issues.push(`${missingPoints} ${plural(missingPoints, 'answer')} without points`);
  if (missingWordLists > 0) issues.push(`${missingWordLists} missing word ${plural(missingWordLists, 'list')}`);
  if (missingFromWordList > 0) {
    issues.push(
      `${missingFromWordList} board ${plural(missingFromWordList, 'answer')} missing from word lists (${plural(missingIn.length, 'question')} ${missingIn.join(', ')})`,
    );
  }

  if (issues.length > 0) {
    return {
      id: 'family-feud',
      section: 'setup',
      label: 'Family Feud',
      level: 'red',
      message: `${ready.length} ready Family Feud ${plural(ready.length, 'question')}, with issues: ${issues.join(', ')}.`,
      fixTo: '/host/questions',
      fixLabel: 'Question board',
    };
  }

  return {
    id: 'family-feud',
    section: 'setup',
    label: 'Family Feud',
    level: 'green',
    message: `${ready.length} ready Family Feud ${plural(ready.length, 'question')}, all answers have points and word lists match.`,
    fixTo: '/host/questions',
    fixLabel: 'Question board',
  };
}

/** How many verses the night uses: one for each group of packets (packets go around the list). */
export const EXPECTED_VERSE_COUNT = 10;

/** 4c. Verse: 10 verses are saved. */
export function checkVerse(snapshot: ReadySnapshot): ReadyCheck {
  const count = readVerses(snapshot.content?.verse).length;
  const base = {
    id: 'verse',
    section: 'setup' as const,
    label: VERSE_GAME_NAME,
    fixTo: '/host/questions',
    fixLabel: 'Question board',
  };
  if (count !== EXPECTED_VERSE_COUNT) {
    return {
      ...base,
      level: 'red',
      message:
        count === 0
          ? `No verses are saved yet. The night needs ${EXPECTED_VERSE_COUNT} verses.`
          : `${count} ${plural(count, 'verse')} saved, but the night needs ${EXPECTED_VERSE_COUNT} verses.`,
    };
  }
  return { ...base, level: 'green', message: `${count} verses saved.` };
}

/** 4d. Bonus round: enough questions, in case teams are tied. Never red, because the round may not be needed. */
export function checkBonus(snapshot: ReadySnapshot): ReadyCheck {
  const count = readyBonusQuestions(readBonusQuestions(snapshot.content?.bonus?.questions)).length;
  const enough = count >= BONUS_MIN_QUESTIONS;
  return {
    id: 'bonus',
    section: 'setup',
    label: 'Bonus round',
    level: enough ? 'green' : 'yellow',
    message:
      `${count} ${plural(count, 'bonus question')} ready` +
      (enough ? ', in case teams are tied for a top 3 place.' : `. ${BONUS_MIN_QUESTIONS} or more are needed if teams are tied for a top 3 place.`),
    fixTo: '/host/questions',
    fixLabel: 'Question board',
  };
}

/** True when the team has a leader (the linked leader, a passed leader, or a member marked leader). */
function teamHasLeader(snapshot: ReadySnapshot, teamId: string): boolean {
  const team = snapshot.teams?.[teamId];
  if (!team) return false;
  const guests = snapshot.guests ?? {};
  const leaderId = effectiveLeaderId({ ...team, id: teamId }, snapshot.leadership?.[teamId], guests);
  if (leaderId && guests[leaderId] != null && guests[leaderId].teamId === teamId) return true;
  return Object.values(guests).some((g) => g != null && g.teamId === teamId && g.isLeader === true);
}

/** Every team with a leader has the packet number the leader drew. */
export function checkPackets(snapshot: ReadySnapshot): ReadyCheck {
  const base = {
    id: 'packets',
    section: 'live' as const,
    label: 'Packet numbers',
    fixTo: '/checkin',
    fixLabel: 'Check-in',
  };
  const teamIds = Object.entries(snapshot.teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id]) => id);
  if (teamIds.length === 0) {
    return { ...base, level: 'neutral', message: 'Not started: no teams checked in yet.' };
  }
  const withLeader = teamIds.filter((id) => teamHasLeader(snapshot, id));
  const missing = withLeader.filter((id) => {
    const p = snapshot.teams?.[id]?.packetNumber;
    return typeof p !== 'number' || !Number.isInteger(p) || p < 1;
  });
  if (missing.length > 0) {
    const names = missing.map((id) => {
      const t = snapshot.teams?.[id];
      return t ? displayTeamName(t) : id;
    }).join(', ');
    return {
      ...base,
      level: 'red',
      message: `${missing.length} of ${withLeader.length} ${plural(withLeader.length, 'team')} with a leader ${missing.length === 1 ? 'has' : 'have'} no packet number: ${names}.`,
    };
  }
  return {
    ...base,
    level: 'green',
    message:
      withLeader.length === 0
        ? 'No team has a leader yet, so no packet number is needed yet.'
        : `Every team with a leader has a packet number (${withLeader.length} ${plural(withLeader.length, 'team')}).`,
  };
}

/** The new default points (T54) are loaded: activities, Family Feud ranks, speed bonus and early arrival. */
export function checkNewPoints(snapshot: ReadySnapshot): ReadyCheck {
  const base = {
    id: 'new-points',
    section: 'setup' as const,
    label: 'New points loaded',
    fixTo: '/score/settings',
    fixLabel: 'Scoring settings',
  };
  const settings = snapshot.settings ?? {};
  const changes = defaultChanges({
    scoring: settings.scoring,
    timers: settings.timers,
    feudRankPoints: snapshot.rankPoints,
    speedBonus: (settings as { speedBonus?: unknown }).speedBonus,
    earlyArrival: (settings as { earlyArrival?: unknown }).earlyArrival,
  }).filter((line) => !line.startsWith('Timer '));
  if (changes.length > 0) {
    return {
      ...base,
      level: 'red',
      message: `The new points are not loaded (${changes.length} ${plural(changes.length, 'value')} differ). Use "Load the new default points and timers" on the scoring settings.`,
    };
  }
  return {
    ...base,
    level: 'green',
    message: 'The new points are loaded: emoji levels, verse 10 and 2, Family Feud by rank, speed bonus 3, 2, 1, and early arrival 5, 3, 1.',
  };
}

function timerSeconds(snapshot: ReadySnapshot, id: string): number | null {
  const t = toArray<TimerSetting>(snapshot.settings?.timers?.timers).find((x) => x && x.id === id);
  return t && typeof t.seconds === 'number' ? t.seconds : null;
}

/** Timers: emoji 30 seconds, extreme emoji 60 seconds. */
export function checkNewTimers(snapshot: ReadySnapshot): ReadyCheck {
  const base = {
    id: 'new-timers',
    section: 'setup' as const,
    label: 'Timers of 30 and 60 seconds',
    fixTo: '/score/settings',
    fixLabel: 'Scoring settings',
  };
  const emoji = timerSeconds(snapshot, 'emoji');
  const extreme = timerSeconds(snapshot, 'emoji-extreme');
  const show = (v: number | null) => (v === null ? 'missing' : v + ' seconds');
  if (emoji !== 30 || extreme !== 60) {
    return {
      ...base,
      level: 'red',
      message: `Timers are not right: emoji ${show(emoji)} (should be 30 seconds), extreme emoji ${show(extreme)} (should be 60 seconds).`,
    };
  }
  return { ...base, level: 'green', message: 'Emoji runs 30 seconds, and extreme emoji 60 seconds.' };
}

/** Family Feud answer time. The host may type another value; only a time over 300 seconds is a warning. */
export function checkFeudTimer(snapshot: ReadySnapshot): ReadyCheck {
  const seconds = feudTimerSeconds(snapshot.settings?.timers);
  const base = {
    id: 'feud-timer',
    section: 'setup' as const,
    label: 'Family Feud time',
    fixTo: '/score/settings',
    fixLabel: 'Scoring settings',
  };
  if (seconds > 300) {
    return {
      ...base,
      level: 'yellow',
      message: 'Family Feud runs ' + seconds + ' seconds, which is more than 300 seconds. Change it on the scoring settings, or use "Load the new default points and timers".',
    };
  }
  return { ...base, level: 'green', message: 'Family Feud runs ' + seconds + ' seconds.' };
}

/** Whether Comeback questions are on or off. Either choice is fine on the night, so both are shown as OK. */
export function checkComeback(snapshot: ReadySnapshot): ReadyCheck {
  const on = readComebackEnabled(snapshot.settings);
  return {
    id: 'comeback',
    section: 'setup',
    label: 'Comeback questions',
    level: 'green',
    message: on
      ? 'Comeback questions are on: in the last Family Feud questions, the bottom half gets double points.'
      : 'Comeback questions are off: no team gets double points.',
    fixTo: '/settings',
    fixLabel: 'Settings',
  };
}

/** #266: whether the timer sound of the big screen is on. Either choice is fine. */
export function checkTimerSound(snapshot: ReadySnapshot): ReadyCheck {
  return {
    id: 'timer-sound',
    section: 'setup',
    label: 'Timer sound',
    level: 'green',
    message: readTimerSound(snapshot.settings)
      ? 'The timer sound is on. Click once on the big screen, so its browser allows the sound.'
      : 'The timer sound is off: the big screen is silent.',
    fixTo: '/settings',
    fixLabel: 'Settings',
  };
}

/** 5a. No game is open. */
export function checkGamesClosed(snapshot: ReadySnapshot): ReadyCheck {
  const openLabels: string[] = [];
  for (const game of GAMES) {
    const status = snapshot.games?.[game.id]?.status;
    if (isGameShownOpen(gamePhase(status))) {
      openLabels.push(game.label);
    }
  }

  if (openLabels.length > 0) {
    return {
      id: 'games',
      section: 'setup',
      label: 'Open games',
      level: 'red',
      message: `${openLabels.length === 1 ? 'A game is' : 'Games are'} still open: ${openLabels.join(', ')}.`,
      fixTo: '/host',
      fixLabel: 'Host controls',
    };
  }

  return {
    id: 'games',
    section: 'setup',
    label: 'Open games',
    level: 'green',
    message: 'No game is open.',
    fixTo: '/host',
    fixLabel: 'Host controls',
  };
}

/** 5b. Board is in the state the host expects (shown or hidden). */
export function checkBoardState(
  snapshot: ReadySnapshot,
  expectedBoard: ExpectedBoardState,
): ReadyCheck {
  const display = normalizeDisplay(snapshot.display);
  const actual: ExpectedBoardState = display.boardHidden ? 'hidden' : 'shown';

  if (actual === expectedBoard) {
    return {
      id: 'board',
      section: 'setup',
      label: 'Leaderboard state',
      level: 'green',
      message:
        actual === 'hidden'
          ? 'The board is hidden, as expected.'
          : `The board is shown (top ${display.boardTopN}), as expected.`,
      fixTo: '/host',
      fixLabel: 'Host controls',
    };
  }

  return {
    id: 'board',
    section: 'setup',
    label: 'Leaderboard state',
    level: 'yellow',
    message:
      actual === 'hidden'
        ? 'The board is hidden, but you expect it shown.'
        : `The board is shown (top ${display.boardTopN}), but you expect it hidden.`,
    fixTo: '/host',
    fixLabel: 'Host controls',
  };
}

/** 6a. During the event: teams without a leader. */
export function checkTeamLeaders(snapshot: ReadySnapshot): ReadyCheck {
  const teamEntries = Object.entries(snapshot.teams ?? {}).filter(([, t]) => t != null);
  const guests = snapshot.guests ?? {};

  if (teamEntries.length === 0) {
    return {
      id: 'team-leaders',
      section: 'live',
      label: 'Team leaders',
      level: 'neutral',
      message: 'Not started: no teams checked in yet.',
      fixTo: '/checkin',
      fixLabel: 'Check-in',
    };
  }

  let withoutLeader = 0;
  for (const [teamId, team] of teamEntries) {
    const leaderId = effectiveLeaderId({ ...team, id: teamId }, snapshot.leadership?.[teamId], guests);
    const hasLinkedLeader = Boolean(leaderId && guests[leaderId] != null && guests[leaderId].teamId === teamId);
    const hasMemberLeader = Object.values(guests).some(
      (g) => g != null && g.teamId === teamId && g.isLeader === true,
    );
    if (!hasLinkedLeader && !hasMemberLeader) withoutLeader += 1;
  }

  if (withoutLeader > 0) {
    return {
      id: 'team-leaders',
      section: 'live',
      label: 'Team leaders',
      level: 'red',
      message: `${withoutLeader} of ${teamEntries.length} ${plural(teamEntries.length, 'team')} ${withoutLeader === 1 ? 'has' : 'have'} no leader.`,
      fixTo: '/checkin',
      fixLabel: 'Check-in',
    };
  }

  return {
    id: 'team-leaders',
    section: 'live',
    label: 'Team leaders',
    level: 'green',
    message: `All ${teamEntries.length} ${plural(teamEntries.length, 'team')} have a leader.`,
    fixTo: '/checkin',
    fixLabel: 'Check-in',
  };
}

/** 6b. During the event: teams without a connected leader page. */
export function checkConnectedLeaders(snapshot: ReadySnapshot, now: number): ReadyCheck {
  const teamIds = Object.entries(snapshot.teams ?? {})
    .filter(([, t]) => t != null)
    .map(([id]) => id);

  if (teamIds.length === 0) {
    return {
      id: 'connected-leaders',
      section: 'live',
      label: 'Connected leader pages',
      level: 'neutral',
      message: 'Not started: no teams checked in yet.',
      fixTo: '/host',
      fixLabel: 'Host page',
    };
  }

  const disconnected = teamIds.filter((id) => !isLeaderConnected(snapshot.presence, id, now)).length;
  if (disconnected > 0) {
    return {
      id: 'connected-leaders',
      section: 'live',
      label: 'Connected leader pages',
      level: 'yellow',
      message: `${disconnected} of ${teamIds.length} ${plural(teamIds.length, 'team')} ${disconnected === 1 ? 'has' : 'have'} no connected leader page.`,
      fixTo: '/host',
      fixLabel: 'Host page',
    };
  }

  return {
    id: 'connected-leaders',
    section: 'live',
    label: 'Connected leader pages',
    level: 'green',
    message: `All ${teamIds.length} ${plural(teamIds.length, 'team')} have a connected leader page.`,
    fixTo: '/host',
    fixLabel: 'Host page',
  };
}

/** 6c. During the event: guests without a team. */
export function checkUnassignedGuests(snapshot: ReadySnapshot): ReadyCheck {
  const guestList = Object.values(snapshot.guests ?? {}).filter((g) => g != null);
  const teams = snapshot.teams ?? {};

  if (guestList.length === 0) {
    return {
      id: 'unassigned-guests',
      section: 'live',
      label: 'Guests without a team',
      level: 'neutral',
      message: 'Not started: no guests checked in yet.',
      fixTo: '/checkin',
      fixLabel: 'Check-in',
    };
  }

  const unassigned = guestList.filter((g) => !g.teamId || teams[g.teamId] == null).length;
  if (unassigned > 0) {
    return {
      id: 'unassigned-guests',
      section: 'live',
      label: 'Guests without a team',
      level: 'yellow',
      message: `${unassigned} ${plural(unassigned, 'guest')} ${unassigned === 1 ? 'is' : 'are'} not assigned to a team.`,
      fixTo: '/checkin',
      fixLabel: 'Check-in',
    };
  }

  return {
    id: 'unassigned-guests',
    section: 'live',
    label: 'Guests without a team',
    level: 'green',
    message: `All ${guestList.length} ${plural(guestList.length, 'guest')} are assigned to a team.`,
    fixTo: '/checkin',
    fixLabel: 'Check-in',
  };
}

/** Evaluates all readiness checks for the given snapshot and context. */
export function evaluateReadyChecks(snapshot: ReadySnapshot, ctx: ReadyCheckContext): ReadyCheck[] {
  return [
    checkConnection(snapshot, ctx),
    checkEventClean(snapshot),
    checkSettings(snapshot),
    checkEmoji(snapshot),
    checkFamilyFeud(snapshot),
    checkVerse(snapshot),
    checkBonus(snapshot),
    checkNewPoints(snapshot),
    checkNewTimers(snapshot),
    checkFeudTimer(snapshot),
    checkComeback(snapshot),
    checkTimerSound(snapshot),
    checkGamesClosed(snapshot),
    checkBoardState(snapshot, ctx.expectedBoard),
    checkTeamLeaders(snapshot),
    checkPackets(snapshot),
    checkConnectedLeaders(snapshot, ctx.now),
    checkUnassignedGuests(snapshot),
  ];
}

export function summarizeChecks(checks: readonly ReadyCheck[]): {
  green: number;
  yellow: number;
  red: number;
} {
  let green = 0;
  let yellow = 0;
  let red = 0;
  for (const c of checks) {
    if (c.level === 'green') green += 1;
    else if (c.level === 'yellow') yellow += 1;
    else if (c.level === 'red') red += 1;
  }
  return { green, yellow, red };
}

export function formatCheckTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}
