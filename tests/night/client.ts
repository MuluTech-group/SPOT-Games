/**
 * One simulated device (a staff laptop or a leader phone) for the full-night emulator run.
 * Uses the app's own FirebaseDb and game functions. Loaded by worker.mjs through Vite,
 * which points firebase/database and firebase/auth at the local emulators.
 */
import { createFirebaseDb, type FirebaseDb } from '../../src/lib/db/firebaseDb';
import { eventPath } from '../../src/lib/db/event';
import { addGuest, createTeam, setLeader, setPacketNumber } from '../../src/lib/domain/teams';
import type { TeamColor } from '../../src/lib/domain/types';
import * as emoji from '../../src/features/emoji-host/emojiGame';
import type { Choice } from '../../src/features/emoji-host/emojiData';
import * as feud from '../../src/features/family-feud-host/feudGame';
import { feudSubmissionPath } from '../../src/features/family-feud-host/feudData';
import * as verse from '../../src/features/verse-panel/verseData';
import * as winners from '../../src/features/winners/winnersGame';
import { sendBonusAnswer, sendBonusReady, startBonusRound } from '../../src/features/bonus-host/bonusGame';
import { startBonusRunner } from '../../src/features/bonus-host/bonusRunner';
import type { BonusChoice } from '../../src/lib/domain/bonusRound';
import { writePresence } from '../../src/features/team-page/leaderPresence';

export interface ClientOptions {
  projectId: string;
  eventId: string;
}

let db: FirebaseDb;
let eventId = 'nye-2026';

type Args = Record<string, unknown>;
const s = (a: Args, k: string) => String(a[k]);

let offlineTap: Promise<string> = Promise.resolve('none');

/** One tap now on the phone of a team in the bonus round. */
async function bonusTap(a: Args): Promise<string> {
  const round = { roundId: s(a, 'roundId'), endsAt: Number(a.endsAt) };
  const answer = { choice: s(a, 'choice') as BonusChoice, at: db.now() };
  try {
    return await sendBonusAnswer(db, eventId, round, s(a, 'teamId'), Number(a.question), answer);
  } catch (e) {
    return 'refused: ' + (e as Error).message;
  }
}

const handlers: Record<string, (a: Args) => Promise<unknown>> = {
  async init(a) {
    const o = a as unknown as ClientOptions;
    eventId = o.eventId;
    db = createFirebaseDb({
      apiKey: 'fake-api-key',
      projectId: o.projectId,
      authDomain: o.projectId + '.firebaseapp.com',
      databaseURL: 'https://' + o.projectId + '-default-rtdb.firebaseio.com',
    });
    // Wait until anonymous sign-in finished: a read of settings works for any signed-in user.
    await db.get(eventPath('settings', eventId));
    return true;
  },
  async signInStaff(a) {
    await db.signInStaff(s(a, 'email'), s(a, 'password'));
    return db.isStaffSignedIn();
  },
  async set(a) {
    await db.set(s(a, 'path'), a.value);
    return true;
  },
  async get(a) {
    return db.get(s(a, 'path'));
  },
  async createTeam(a) {
    return createTeam(db, a.color as TeamColor, eventId);
  },
  async addGuest(a) {
    return addGuest(db, s(a, 'name'), s(a, 'teamId'));
  },
  async setLeader(a) {
    await setLeader(db, s(a, 'teamId'), s(a, 'guestId'));
    return true;
  },
  async presence(a) {
    await writePresence(db, eventId, s(a, 'teamId'));
    return true;
  },
  async goOffline() {
    db.goOffline();
    return true;
  },
  async goOnline() {
    db.goOnline();
    return true;
  },
  async connected() {
    return new Promise<boolean>((resolve) => {
      const unsub = db.subscribeConnection((online) => {
        setTimeout(() => unsub(), 0);
        resolve(online);
      });
    });
  },
  // Emoji
  async emojiStart() {
    await db.get(eventPath('games/emoji', eventId));
    return emoji.startGame(db, eventId);
  },
  async emojiStartAnswers() {
    await db.get(eventPath('games/emoji', eventId));
    return emoji.startAnswers(db, eventId);
  },
  /** #247: the host page opens the question by itself when the countdown ends. */
  async emojiOpenAfterCountdown() {
    await db.get(eventPath('games/emoji', eventId));
    return emoji.openAfterCountdown(db, eventId);
  },
  async feudOpenAfterCountdown() {
    await db.get(eventPath('games/family-feud', eventId));
    return feud.openAfterCountdown(db, eventId);
  },
  async emojiOpen(a) {
    return emoji.openQuestion(db, eventId, typeof a.questionId === 'string' ? a.questionId : undefined);
  },
  async emojiLock() {
    return emoji.endTimeEarly(db, eventId);
  },
  async emojiReveal() {
    return emoji.revealQuestion(db, eventId);
  },
  async emojiNext() {
    return emoji.nextQuestion(db, eventId);
  },
  async emojiAnswer(a) {
    return emoji.submitAnswer(db, eventId, s(a, 'questionId'), s(a, 'teamId'), s(a, 'choice') as Choice);
  },
  /** Chooses without Submit: the choice counts at time out, without a speed bonus. */
  async emojiChoose(a) {
    return emoji.sendAnswer(db, eventId, s(a, 'questionId'), s(a, 'teamId'), {
      choice: s(a, 'choice') as Choice,
      at: db.now(),
      submit: false,
    });
  },
  async emojiStartPractice() {
    await db.get(eventPath('games/emoji', eventId));
    return emoji.startPractice(db, eventId);
  },
  async emojiEndPractice() {
    await db.get(eventPath('games/emoji', eventId));
    return emoji.endPractice(db, eventId);
  },
  // Family Feud
  async feudPress(a) {
    // The host page keeps games/family-feud subscribed; read it first so this device's cache is warm
    // before a transaction runs (a cold cache makes the first transaction pass see null).
    await db.get(eventPath('games/family-feud', eventId));
    return feud.pressMainButton(db, eventId, db.now(), a.expected as feud.ExpectedStep | undefined);
  },
  async feudRevealAnswer(a) {
    await db.get(eventPath('games/family-feud', eventId));
    return feud.revealAnswer(db, eventId, Number(a.rank));
  },
  async feudSave(a) {
    try {
      await db.update(feudSubmissionPath(eventId, s(a, 'questionId'), s(a, 'teamId')), {
        boxes: a.boxes,
        updatedAt: db.now(),
        ...(a.submit ? { submittedAt: db.now() } : {}),
      });
      return 'saved';
    } catch (e) {
      return 'refused: ' + (e as Error).message;
    }
  },
  // Verse
  async setPacket(a) {
    await setPacketNumber(db, s(a, 'teamId'), Number(a.packet), eventId);
    return true;
  },
  async verseOpen() {
    return verse.openVerse(db, eventId);
  },
  async verseSubmit(a) {
    return verse.submitVerse(db, s(a, 'teamId'), a.answer as Parameters<typeof verse.submitVerse>[2], eventId);
  },
  async verseOverrule(a) {
    return verse.overruleVerse(db, s(a, 'teamId'), a.correct === true, eventId);
  },
  // Bonus round
  /** What every host page and the big screen do while they are open. */
  async bonusRunner() {
    startBonusRunner(db, eventId);
    return true;
  },
  async bonusReady(a) {
    await sendBonusReady(db, eventId, s(a, 'roundId'), s(a, 'teamId'));
    return true;
  },
  async bonusStart() {
    return startBonusRound(db, eventId);
  },
  async bonusAnswer(a) {
    return bonusTap(a);
  },
  /** A tap without a connection: it arrives later. This device handles one command at a time, so it must not wait here. */
  async bonusTapOffline(a) {
    offlineTap = bonusTap(a);
    return true;
  },
  async bonusOfflineResult() {
    return offlineTap;
  },
  // Winners
  async winnersPrepare() {
    return winners.prepare(db, eventId);
  },
  async winnersNext() {
    return winners.showNext(db, eventId);
  },
  /** Keeps a live subscription, as the real pages do, so this device's cache is warm for transactions. */
  async watch(a) {
    db.subscribe(s(a, 'path'), () => undefined);
    return true;
  },
  async now() {
    return db.now();
  },
};

export async function handle(cmd: string, args: Args): Promise<unknown> {
  const h = handlers[cmd];
  if (!h) throw new Error('Unknown command ' + cmd);
  return h(args ?? {});
}
