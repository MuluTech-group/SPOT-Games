import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';
import { isLeaderConnected, type PresenceMap } from '../host/hostData';
import {
  CHOICES,
  emojiAnswersPath,
  emojiGamePath,
  emojiRevealedPath,
  normalizeGameState as normalizeEmojiState,
  questionMarker,
  type Choice,
  type EmojiAnswer,
  type EmojiGameState,
} from '../emoji-host/emojiData';
import { submitAnswer } from '../emoji-host/emojiGame';
import {
  feudContentPath,
  feudGamePath,
  feudSubmissionPath,
  feudSubmissionsPath,
  normalizeGameState as normalizeFeudState,
  readBoxes,
  readStoredQuestions,
  scoreEntryId,
  type FeudGameState,
  type FeudSubmission,
} from '../family-feud-host/feudData';
import {
  flattenSubmissions,
  listSubmissions,
  verseContentPath,
  versePhaseOf,
  verseStatusPath,
  verseSubmissionsPath,
  verseTeamSubmissionsPath,
  type SubmissionMap,
  type VerseContent,
  type VerseSubmission,
} from '../verse-panel/verseData';
import type { ScoreEntry } from '../../lib/domain/types';
import { findPretendTeamIds, type GuestMap, type TeamMap } from './pretendTeams';
import { isRehearsalAllowed, type RehearsalEnv } from './rehearsalGuard';

export type GameKind = 'emoji' | 'feud' | 'verse';

export const GAME_LABELS: Record<GameKind, string> = {
  emoji: 'Emoji',
  feud: 'Family Feud',
  verse: 'Scrambled verse',
};

/** Shortest and longest random delay before a pretend team answers (well inside the game timers). */
export const MIN_DELAY_MS = 1000;
export const MAX_DELAY_MS = 8000;

export interface PlayAlongOptions {
  env?: RehearsalEnv;
  random?: () => number;
  minDelayMs?: number;
  maxDelayMs?: number;
  /** How often due answers are sent and presence is re-checked. */
  tickMs?: number;
}

interface GameView {
  kind: GameKind;
  /** Identifies the open question/round. */
  roundKey: string;
  questionId: string | null;
  /** Teams that already answered this round. */
  answered: Set<string>;
}

function pick<T>(list: readonly T[], random: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}

/** A misspelling: swaps two neighbouring letters (or doubles the last letter). */
export function misspell(text: string): string {
  const chars = [...text];
  for (let i = chars.length - 1; i > 0; i--) {
    if (/\p{L}/u.test(chars[i]) && /\p{L}/u.test(chars[i - 1]) && chars[i] !== chars[i - 1]) {
      [chars[i], chars[i - 1]] = [chars[i - 1], chars[i]];
      return chars.join('');
    }
  }
  return text + (chars.length ? chars[chars.length - 1] : 'x');
}

const WRONG_WORDS = ['Test wrong one', 'Test wrong two', 'Test wrong three', 'Test nonsense'];

/** Family Feud boxes for one pretend team: right answers, misspellings, wrong answers and blanks. */
export function makeFeudBoxes(
  boxCount: number,
  answers: readonly string[],
  offBoard: readonly string[],
  random: () => number = Math.random,
): string[] {
  const boxes: string[] = [];
  for (let i = 0; i < boxCount; i++) {
    const roll = random();
    const answer = answers.length ? answers[(i + Math.floor(random() * answers.length)) % answers.length] : '';
    if (roll < 0.45 && answer) boxes.push(answer);
    else if (roll < 0.65 && answer) boxes.push(misspell(answer));
    else if (roll < 0.85) boxes.push(offBoard.length && random() < 0.5 ? pick(offBoard, random) : pick(WRONG_WORDS, random));
    else boxes.push('');
  }
  // Never send only blanks, so the team counts as having answered.
  if (boxes.length && boxes.every((b) => !b.trim())) boxes[0] = answers[0] ?? WRONG_WORDS[0];
  return boxes;
}

function shuffled(words: string[], random: () => number): string[] {
  const out = [...words];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A random verse submission: the stored verse (in order or scrambled) or made-up words. */
export function makeVerseSubmission(
  content: VerseContent | null,
  random: () => number = Math.random,
): { reference: string; text: string } {
  const words = (content?.text ?? '').split(/\s+/).filter(Boolean);
  const roll = random();
  const fakeRef = 'Test ' + (1 + Math.floor(random() * 9)) + ':' + (1 + Math.floor(random() * 9));
  if (content && words.length && roll < 0.6) {
    return {
      reference: roll < 0.3 ? content.reference : fakeRef,
      text: (roll < 0.3 ? words : shuffled(words, random)).join(' '),
    };
  }
  const fake = ['lorem', 'ipsum', 'dolor', 'sit', 'amet', 'test'];
  const n = 3 + Math.floor(random() * 4);
  return { reference: fakeRef, text: Array.from({ length: n }, () => pick(fake, random)).join(' ') };
}

// ---------- verse rounds ----------
// Verse has no question or round id. A round is one opening of the game as seen
// by pages on this database; pretend submissions carry the round in their id.

interface VerseRound {
  open: boolean;
  round: number;
  at: number;
}
const verseRounds = new WeakMap<Db, Map<string, VerseRound>>();

/** Records verse open/close changes. Pages call this for every status value they see. */
export function noteVerseStatus(db: Db, eventId: string, status: unknown, now: number): void {
  let byEvent = verseRounds.get(db);
  if (!byEvent) {
    byEvent = new Map();
    verseRounds.set(db, byEvent);
  }
  const prev = byEvent.get(eventId);
  const open = versePhaseOf(status, now) === 'open';
  if (!prev) byEvent.set(eventId, { open, round: open ? 1 : 0, at: now });
  else if (open && !prev.open) byEvent.set(eventId, { open, round: prev.round + 1, at: now });
  else if (!open && prev.open) byEvent.set(eventId, { ...prev, open });
}

function verseRoundKey(db: Db, eventId: string): string {
  const r = verseRounds.get(db)?.get(eventId);
  return 'verse:' + (r ? r.round : 1) + ':' + (r ? r.at : 0);
}

const VERSE_ID_PREFIX = 'rehearsal-';

function verseRoundOf(submissionId: string): string | null {
  if (!submissionId.startsWith(VERSE_ID_PREFIX)) return null;
  const rest = submissionId.slice(VERSE_ID_PREFIX.length);
  const cut = rest.lastIndexOf('-');
  return cut > 0 ? rest.slice(0, cut) : null;
}

/**
 * Adds a pending verse submission like submitVerse (same open check, same refusal
 * when the team has a pending or approved submission, same record), with an id
 * that remembers the round so toggling or reloading never submits twice.
 */
async function submitVerseForRound(
  db: Db,
  eventId: string,
  teamId: string,
  sub: { reference: string; text: string },
  round: string,
): Promise<void> {
  if ((await db.get<unknown>(verseStatusPath(eventId))) !== 'open') return;
  const id = VERSE_ID_PREFIX + round + '-' + Math.random().toString(36).slice(2, 10);
  // Same as submitVerse: check this team's own submissions, then one plain write at
  // submissions/verse/{teamId}/{id}.
  const teamPath = verseTeamSubmissionsPath(teamId, eventId);
  const mine = Object.entries(flattenSubmissions(await db.get<unknown>(teamPath)));
  if (mine.some(([, s]) => s.status === 'pending' || s.status === 'approved')) return;
  if (mine.some(([sid]) => verseRoundOf(sid) === round)) return;
  await db.set<VerseSubmission>(teamPath + '/' + id, {
    teamId,
    reference: sub.reference,
    text: sub.text,
    at: db.now(),
    status: 'pending',
    awardedPoints: 0,
  });
}

/**
 * Plays along for the pretend teams: while started, watches the live state of
 * the emoji, Family Feud and scrambled verse games and, for each open
 * question/round, makes every pretend team answer once after a random delay,
 * the same way a leader phone does. Teams whose real leader page is connected
 * (presence within 90 s) are skipped. Writes nothing unless rehearsal is allowed.
 */
export class PlayAlong {
  private readonly db: Db;
  private readonly eventId: string;
  private readonly env: RehearsalEnv | undefined;
  private readonly random: () => number;
  private readonly minDelay: number;
  private readonly maxDelay: number;
  private readonly tickMs: number;
  private unsubs: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private busy = false;
  private rerun = false;
  private scheduled = new Map<string, number>();
  private attempted = new Set<string>();
  private inFlight = new Set<string>();

  constructor(db: Db, eventId: string, options: PlayAlongOptions = {}) {
    this.db = db;
    this.eventId = eventId;
    this.env = options.env;
    this.random = options.random ?? Math.random;
    this.minDelay = options.minDelayMs ?? MIN_DELAY_MS;
    this.maxDelay = options.maxDelayMs ?? MAX_DELAY_MS;
    this.tickMs = options.tickMs ?? 500;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running || !isRehearsalAllowed(this.env)) return;
    this.running = true;
    const e = this.eventId;
    this.unsubs = [
      this.db.subscribe(emojiGamePath(e), () => void this.step()),
      this.db.subscribe(feudGamePath(e), () => void this.step()),
      this.db.subscribe<unknown>(verseStatusPath(e), (status) => {
        noteVerseStatus(this.db, e, status, this.db.now());
        void this.step();
      }),
      this.db.subscribe(eventPath('teams', e), () => void this.step()),
      this.db.subscribe(eventPath('guests', e), () => void this.step()),
    ];
    this.timer = setInterval(() => void this.step(), this.tickMs);
  }

  stop(): void {
    this.running = false;
    for (const u of this.unsubs) u();
    this.unsubs = [];
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.scheduled.clear();
  }

  private async readGames(): Promise<GameView[]> {
    const e = this.eventId;
    const [emojiRaw, feudRaw, verseStatus] = await Promise.all([
      this.db.get<Partial<EmojiGameState>>(emojiGamePath(e)),
      this.db.get<Partial<FeudGameState>>(feudGamePath(e)),
      this.db.get<unknown>(verseStatusPath(e)),
    ]);
    noteVerseStatus(this.db, e, verseStatus, this.db.now());
    const views: GameView[] = [];
    const now = this.db.now();
    const emoji = normalizeEmojiState(emojiRaw);
    if (emoji.status === 'open' && emoji.currentQuestionId && (emoji.endsAt === null || now <= emoji.endsAt)) {
      const qid = emoji.currentQuestionId;
      const answers = (await this.db.get<Record<string, EmojiAnswer>>(emojiAnswersPath(e, qid))) ?? {};
      views.push({
        kind: 'emoji',
        roundKey: 'emoji:' + qid + ':' + (emoji.opensAt ?? 0),
        questionId: qid,
        answered: new Set(Object.keys(answers).filter((t) => answers[t] != null)),
      });
    }
    const feud = normalizeFeudState(feudRaw);
    if (feud.status === 'open' && feud.questionId && feud.boxCount > 0 && (feud.endsAt === null || now < feud.endsAt)) {
      const qid = feud.questionId;
      const subs = (await this.db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(e, qid))) ?? {};
      views.push({
        kind: 'feud',
        roundKey: 'feud:' + qid + ':' + (feud.opensAt ?? 0),
        questionId: qid,
        answered: new Set(Object.keys(subs).filter((t) => readBoxes(subs[t], feud.boxCount).some((b) => b.trim() !== ''))),
      });
    }
    if (verseStatus === 'open') {
      const round = verseRoundKey(this.db, e);
      const subs = flattenSubmissions(await this.db.get<unknown>(verseSubmissionsPath(e)));
      const answered = new Set<string>();
      for (const [sid, s] of Object.entries(subs)) {
        if (!s) continue;
        if (s.status === 'pending' || s.status === 'approved' || verseRoundOf(sid) === round) answered.add(s.teamId);
      }
      views.push({ kind: 'verse', roundKey: round, questionId: null, answered });
    }
    return views;
  }

  /** One pass: schedule new answers and send due ones. */
  async step(): Promise<void> {
    if (!this.running) return;
    if (this.busy) {
      this.rerun = true;
      return;
    }
    this.busy = true;
    try {
      if (!isRehearsalAllowed(this.env)) {
        this.stop();
        return;
      }
      const e = this.eventId;
      const [teams, guests, presence, views] = await Promise.all([
        this.db.get<TeamMap>(eventPath('teams', e)),
        this.db.get<GuestMap>(eventPath('guests', e)),
        this.db.get<PresenceMap>(eventPath('presence', e)),
        this.readGames(),
      ]);
      if (!this.running) return;
      const pretend = findPretendTeamIds(teams, guests);
      const now = this.db.now();
      const due: { key: string; view: GameView; teamId: string }[] = [];
      for (const view of views) {
        for (const teamId of pretend) {
          const key = view.roundKey + '|' + teamId;
          if (this.attempted.has(key) || this.inFlight.has(key)) continue;
          if (view.answered.has(teamId)) {
            this.attempted.add(key);
            this.scheduled.delete(key);
            continue;
          }
          // A team with a real leader page connected is left to that leader.
          if (isLeaderConnected(presence, teamId, now)) continue;
          let dueAt = this.scheduled.get(key);
          if (dueAt === undefined) {
            dueAt = now + this.minDelay + this.random() * Math.max(0, this.maxDelay - this.minDelay);
            this.scheduled.set(key, dueAt);
          }
          if (now >= dueAt) due.push({ key, view, teamId });
        }
      }
      await Promise.all(due.map((d) => this.answer(d.key, d.view, d.teamId)));
    } catch {
      // Read failure: try again on the next tick.
    } finally {
      this.busy = false;
      if (this.rerun) {
        this.rerun = false;
        void this.step();
      }
    }
  }

  private async answer(key: string, view: GameView, teamId: string): Promise<void> {
    this.inFlight.add(key);
    try {
      if (!this.running || !isRehearsalAllowed(this.env)) return;
      const e = this.eventId;
      // Re-check right before writing: a real leader page may have connected meanwhile.
      const presence = await this.db.get<PresenceMap>(eventPath('presence', e));
      if (isLeaderConnected(presence, teamId, this.db.now())) return;
      const fresh = (await this.readGames()).find((v) => v.roundKey === view.roundKey);
      this.scheduled.delete(key);
      if (!fresh) return;
      this.attempted.add(key);
      if (fresh.answered.has(teamId)) return;

      if (view.kind === 'emoji' && view.questionId) {
        await submitAnswer(this.db, e, view.questionId, teamId, pick<Choice>(CHOICES, this.random));
      } else if (view.kind === 'feud' && view.questionId) {
        const state = normalizeFeudState(await this.db.get<Partial<FeudGameState>>(feudGamePath(e)));
        if (state.status !== 'open' || state.questionId !== view.questionId) return;
        if (state.endsAt !== null && this.db.now() >= state.endsAt) return;
        const q = readStoredQuestions(await this.db.get<unknown>(feudContentPath(e))).find((x) => x.id === view.questionId);
        const boxes = makeFeudBoxes(state.boxCount, q?.answers.map((a) => a.text) ?? [], q?.offBoard ?? [], this.random);
        // Same write as the leader phone autosave: { boxes, updatedAt }.
        await this.db.update(feudSubmissionPath(e, view.questionId, teamId), { boxes, updatedAt: this.db.now() });
      } else if (view.kind === 'verse') {
        const content = await this.db.get<VerseContent>(verseContentPath(e));
        await submitVerseForRound(this.db, e, teamId, makeVerseSubmission(content, this.random), view.roundKey);
      }
    } catch {
      // Leave it to the host or a real leader; never loop on a failing write.
      this.attempted.add(key);
    } finally {
      this.inFlight.delete(key);
    }
  }
}

// ---------- live status and scoring time ----------

export interface GameStatusLine {
  kind: GameKind;
  label: string;
  answered: number;
  total: number;
  phase: string;
  scoringText: string | null;
}

export function formatDuration(ms: number): string {
  const v = Math.max(0, ms);
  return v < 1000 ? Math.round(v) + ' ms' : (v / 1000).toFixed(1) + ' s';
}

type ScoreLog = Record<string, ScoreEntry> | null | undefined;

/** Live lines for each game: how many pretend teams answered, and how long scoring took. */
export async function readGameLines(db: Db, eventId: string): Promise<GameStatusLine[]> {
  const e = eventId;
  const [teams, guests, log, emojiRaw, feudRaw, verseStatus, verseSubs] = await Promise.all([
    db.get<TeamMap>(eventPath('teams', e)),
    db.get<GuestMap>(eventPath('guests', e)),
    db.get<ScoreLog>(eventPath('scoreLog', e)),
    db.get<Partial<EmojiGameState>>(emojiGamePath(e)),
    db.get<Partial<FeudGameState>>(feudGamePath(e)),
    db.get<unknown>(verseStatusPath(e)),
    db.get<SubmissionMap>(verseSubmissionsPath(e)),
  ]);
  const pretend = findPretendTeamIds(teams, guests);
  const total = pretend.length;
  const allTeams = Object.keys(teams ?? {});
  const lines: GameStatusLine[] = [];

  const emoji = normalizeEmojiState(emojiRaw);
  if (emoji.currentQuestionId && emoji.opensAt !== null) {
    const qid = emoji.currentQuestionId;
    const answers = (await db.get<Record<string, EmojiAnswer>>(emojiAnswersPath(e, qid))) ?? {};
    const answered = pretend.filter((t) => answers[t] != null).length;
    let scoringText: string | null = null;
    if ((await db.get<unknown>(emojiRevealedPath(e, qid))) === true) {
      const marker = questionMarker(qid);
      const scored = Object.values(log ?? {}).filter(
        (x) => x && typeof x.reason === 'string' && x.reason.includes(marker) && !x.undoOf,
      ).length;
      scoringText = 'Revealed and scored (' + scored + ' team(s) got points)';
    }
    lines.push({ kind: 'emoji', label: GAME_LABELS.emoji, answered, total, phase: emoji.status, scoringText });
  }

  const feud = normalizeFeudState(feudRaw);
  if (feud.questionId && feud.opensAt !== null) {
    const qid = feud.questionId;
    const subs = (await db.get<Record<string, FeudSubmission>>(feudSubmissionsPath(e, qid))) ?? {};
    const answered = pretend.filter((t) => readBoxes(subs[t], feud.boxCount).some((b) => b.trim() !== '')).length;
    let scoringText: string | null = null;
    // Time ran out, or the host locked early.
    const start =
      feud.status === 'locked' && feud.lockedAt !== null && feud.endsAt !== null
        ? Math.min(feud.endsAt, feud.lockedAt)
        : feud.endsAt;
    const scoredAts = allTeams.map((t) => subs[t]?.result?.scoredAt).filter((x): x is number => typeof x === 'number');
    const allScored =
      allTeams.length > 0 &&
      allTeams.every((t) => {
        const fixed = scoreEntryId(qid, t);
        return Object.keys(log ?? {}).some((id) => id === fixed || id.startsWith(fixed + '-r'));
      }) &&
      scoredAts.length === allTeams.length;
    if (start !== null && allScored) {
      scoringText = 'Scored in ' + formatDuration(Math.max(...scoredAts) - start) + ' after time ran out';
    } else if (start !== null && db.now() >= start && (feud.status === 'open' || feud.status === 'locked')) {
      scoringText = 'Scoring…';
    }
    lines.push({ kind: 'feud', label: GAME_LABELS.feud, answered, total, phase: feud.status, scoringText });
  }

  const vsubs = listSubmissions(verseSubs);
  if (verseStatus === 'open' || vsubs.length > 0) {
    const answered = pretend.filter((t) => vsubs.some((s) => s.teamId === t)).length;
    lines.push({
      kind: 'verse',
      label: GAME_LABELS.verse,
      answered,
      total,
      phase: verseStatus === 'open' ? 'open' : 'closed',
      scoringText: null,
    });
  }
  return lines;
}
