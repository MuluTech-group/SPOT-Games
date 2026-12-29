#!/usr/bin/env node
/**
 * Rules tests for database.rules.json against the Firebase Realtime Database emulator.
 *
 *   npm run test:rules
 *
 * Needs Java (11+) and the database emulator jar. The jar is looked up in
 * FIREBASE_DATABASE_EMULATOR_JAR, then in ~/.cache/firebase/emulators. Java is looked
 * up in JAVA_HOME, then PATH. Set RULES_EMULATOR_PORT to change the port (default 9019).
 * No extra npm packages are needed: it uses the firebase client SDK already installed.
 * Users are simulated with the emulator's mock user tokens.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { initializeApp, deleteApp } from 'firebase/app';
import { getDatabase, ref, get, set, update, connectDatabaseEmulator, goOffline } from 'firebase/database';

const PORT = Number(process.env.RULES_EMULATOR_PORT || 9019);
const HOST = '127.0.0.1';
const NS = 'demo-spot-default-rtdb';
const EVENT = 'ev';
const BASE = 'http://' + HOST + ':' + PORT;

function findJava() {
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', 'java'))) return join(process.env.JAVA_HOME, 'bin', 'java');
  const probe = spawnSync('java', ['-version']);
  return probe.error ? null : 'java';
}

function findJar() {
  if (process.env.FIREBASE_DATABASE_EMULATOR_JAR) return process.env.FIREBASE_DATABASE_EMULATOR_JAR;
  const dir = join(homedir(), '.cache', 'firebase', 'emulators');
  if (!existsSync(dir)) return null;
  const jars = readdirSync(dir).filter((f) => f.startsWith('firebase-database-emulator') && f.endsWith('.jar')).sort();
  return jars.length ? join(dir, jars[jars.length - 1]) : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function portOpen() {
  try {
    await fetch(BASE + '/.json?ns=' + NS);
    return true;
  } catch {
    return false;
  }
}

async function adminSet(path, value) {
  const res = await fetch(BASE + '/' + path + '.json?ns=' + NS, {
    method: 'PUT',
    headers: { Authorization: 'Bearer owner' },
    body: JSON.stringify(value),
  });
  if (!res.ok) throw new Error('admin write failed: ' + (await res.text()));
}

async function loadRules() {
  const rules = readFileSync(new URL('../database.rules.json', import.meta.url), 'utf8');
  const res = await fetch(BASE + '/.settings/rules.json?ns=' + NS, {
    method: 'PUT',
    headers: { Authorization: 'Bearer owner' },
    body: rules,
  });
  const text = await res.text();
  if (!res.ok) throw new Error('rules rejected: ' + text);
}

let appCount = 0;
const apps = [];
function client(token) {
  const app = initializeApp(
    { apiKey: 'fake-api-key', projectId: 'demo-spot', databaseURL: 'https://demo-spot-default-rtdb.firebaseio.com' },
    'rules-' + appCount++,
  );
  const db = getDatabase(app);
  connectDatabaseEmulator(db, HOST, PORT, token ? { mockUserToken: token } : undefined);
  apps.push({ app, db });
  return db;
}

const ANON = { sub: 'anon-1', firebase: { sign_in_provider: 'anonymous' } };
const STAFF = { sub: 'staff-1', firebase: { sign_in_provider: 'password' } };

let passed = 0;
let failed = 0;
async function expectRead(label, db, path, allowed) {
  let ok;
  try {
    await get(ref(db, path));
    ok = true;
  } catch {
    ok = false;
  }
  report(label, ok === allowed);
}
async function expectWrite(label, db, path, value, allowed, mode = 'set') {
  let ok;
  try {
    if (mode === 'update') await update(ref(db, path), value);
    else await set(ref(db, path), value);
    ok = true;
  } catch {
    ok = false;
  }
  report(label, ok === allowed);
}
function report(label, pass) {
  if (pass) passed++;
  else failed++;
  console.log((pass ? 'PASS ' : 'FAIL ') + label);
}

function seed() {
  const now = Date.now();
  return {
    [EVENT]: {
      settings: { name: 'Demo event', staffPinHash: 'abc' },
      teams: { t1: { name: 'Blue', code: 'AAAA' }, t2: { name: 'Red', code: 'BBBB' } },
      guests: { g1: { fullName: 'Demo Guest', teamId: 't1' }, g1b: { fullName: 'Demo Member', teamId: 't1' }, g2a: { fullName: 'Other Team Guest', teamId: 't2' } },
      scoreLog: { s1: { teamId: 't1', points: 1, undone: false } },
      display: { boardHidden: false },
      wordLists: { feud: { label: 'Demo', words: ['apple'] } },
      content: { verse: { reference: 'Fake 1:1', text: 'lorem' }, emoji: { q1: {} } },
      games: {
        emoji: { status: 'open', currentQuestionId: 'q1', opensAt: now - 1000, endsAt: now + 600000 },
        'family-feud': { status: 'open', questionId: 'f1', opensAt: now - 1000, endsAt: now + 600000 },
        verse: { status: 'open', submissions: { old1: { teamId: 't2', text: 'legacy' } } },
        winners: { step: 'idle' },
      },
      submissions: {
        emoji: { q1: { t2: { choice: 'B', at: now } } },
        'family-feud': { f1: { t1: { boxes: ['apple'], updatedAt: now, result: { total: 3 } } } },
        verse: { t2: { book: 'Ruth', chapter: 1, verse: 1, text: 'lorem', at: now } },
      },
      presence: { t2: now },
      removedGuests: { g9: { fullName: 'Demo removed' } },
      removedTeams: { t9: { name: 'Blue-9' } },
      archives: { 1: { archiveEventId: EVENT + '-archive-1' } },
    },
    [EVENT + '-archive-1']: { teams: { t1: { name: 'Blue' } }, settings: { name: 'Demo' }, leadership: { t1: { current: { guestId: 'g1b', at: now } } } },
  };
}

async function run() {
  await loadRules();
  await adminSet('', { events: seed() });
  const anon = client(ANON);
  const staff = client(STAFF);
  const nobody = client(null);
  const e = 'events/' + EVENT;
  const now = Date.now();

  console.log('# Signed out');
  await expectRead('signed-out cannot read teams', nobody, e + '/teams', false);

  console.log('# Anonymous visitor');
  await expectRead('anon cannot read the event root', anon, e, false);
  await expectRead('anon cannot read content', anon, e + '/content', false);
  await expectRead('anon cannot read content/verse', anon, e + '/content/verse', false);
  for (const p of ['settings', 'teams', 'guests', 'scoreLog', 'display', 'wordLists', 'games/emoji', 'games/family-feud', 'games/verse/status', 'games/winners']) {
    await expectRead('anon cannot read games as a whole (it holds old verse submissions)', anon, e + '/games', false);
    await expectRead('anon can read ' + p, anon, e + '/' + p, true);
  }
  await expectRead('anon cannot read old games/verse/submissions', anon, e + '/games/verse/submissions', false);
  await expectRead('anon cannot read all submissions', anon, e + '/submissions', false);
  await expectRead('anon cannot read submissions/emoji/q1 (all teams)', anon, e + '/submissions/emoji/q1', false);
  await expectRead('anon can read one emoji answer path', anon, e + '/submissions/emoji/q1/t1', true);
  await expectRead('anon cannot read submissions/verse (all teams)', anon, e + '/submissions/verse', false);
  await expectRead("anon can read one team's verse submissions", anon, e + '/submissions/verse/t2', true);
  await expectRead('anon cannot read removedGuests', anon, e + '/removedGuests', false);
  await expectRead('anon cannot read removedTeams', anon, e + '/removedTeams', false);
  await expectRead('anon cannot read archives', anon, e + '/archives', false);
  await expectRead('anon cannot read an archived event', anon, 'events/' + EVENT + '-archive-1/teams', false);

  await expectWrite('anon cannot write scores', anon, e + '/scoreLog/s2', { teamId: 't1', points: 100 }, false);
  await expectWrite('anon cannot change a score', anon, e + '/scoreLog/s1', { points: 50 }, false, 'update');
  await expectWrite('anon cannot write teams', anon, e + '/teams/t3', { name: 'Green' }, false);
  await expectWrite('anon cannot write settings', anon, e + '/settings/name', 'Hacked', false);
  await expectWrite('anon cannot write game state', anon, e + '/games/verse/status', 'closed', false);
  await expectWrite('anon cannot write content', anon, e + '/content/verse', { text: 'x' }, false);
  await expectWrite('anon cannot write guests', anon, e + '/guests/g2', { fullName: 'x' }, false);
  await expectWrite('anon cannot write display', anon, e + '/display/boardHidden', true, false);
  await expectRead('signed-out cannot read display/theme', nobody, e + '/display/theme', false);
  await expectRead('anon can read display/theme', anon, e + '/display/theme', true);
  await expectWrite('anon cannot write display/theme', anon, e + '/display/theme', 'dark', false);
  await expectWrite('staff can write display/theme to dark', staff, e + '/display/theme', 'dark', true);
  await expectWrite('staff can write display/theme to light', staff, e + '/display/theme', 'light', true);

  console.log('# Emoji answers');
  await expectWrite('anon can answer emoji for an existing team while open', anon, e + '/submissions/emoji/q1/t1', { choice: 'A', at: now }, true);
  // Since #131 a team can change its choice until it presses Submit.
  await expectWrite('anon can change an emoji answer before Submit', anon, e + '/submissions/emoji/q1/t1', { choice: 'B', at: now }, true);
  await expectWrite('anon can submit its emoji answer', anon, e + '/submissions/emoji/q1/t1', { choice: 'B', at: now, submittedAt: now }, true);
  await expectWrite('anon cannot change an emoji answer after Submit', anon, e + '/submissions/emoji/q1/t1', { choice: 'C', at: now }, false);
  // #131: submittedAt cannot be changed or removed once it is set.
  await expectWrite('anon cannot change the emoji Submit time after Submit', anon, e + '/submissions/emoji/q1/t1', { submittedAt: now + 1 }, false, 'update');
  await expectWrite('anon cannot remove the emoji Submit time after Submit', anon, e + '/submissions/emoji/q1/t1/submittedAt', null, false);
  await expectWrite('anon cannot remove the emoji Submit time by rewriting the answer without it', anon, e + '/submissions/emoji/q1/t1', { choice: 'B', at: now }, false);
  // #131: submittedAt must be a number from the opening time to now (1 second tolerance). t2 has not submitted yet.
  await expectWrite('anon cannot submit emoji with a Submit time in the future', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now, submittedAt: now + 60000 }, false);
  await expectWrite('anon cannot submit emoji with a Submit time before the question opened', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now, submittedAt: now - 60000 }, false);
  await expectWrite('anon cannot submit emoji with a Submit time that is not a number', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now, submittedAt: 'now' }, false);
  await expectWrite('anon cannot answer for a missing team', anon, e + '/submissions/emoji/q2/t404', { choice: 'A', at: now }, false);
  await expectWrite('anon cannot answer another question', anon, e + '/submissions/emoji/q2/t2', { choice: 'A', at: now }, false);
  await expectWrite('anon cannot write an invalid choice', anon, e + '/submissions/emoji/q1/t2x', { choice: 'Z', at: now }, false);
  await expectWrite('anon cannot add points to an emoji answer', anon, e + '/submissions/emoji/q1/t2', { points: 5 }, false, 'update');

  console.log('# Family Feud answers');
  await expectWrite('anon can save feud boxes', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['apple', 'pear'], updatedAt: now }, true);
  await expectWrite('anon can update own feud boxes', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['apple'], updatedAt: now + 1 }, true, 'update');
  await expectWrite('anon cannot write a feud result', anon, e + '/submissions/family-feud/f1/t2', { result: { total: 99 } }, false, 'update');
  await expectWrite('anon cannot remove a feud result', anon, e + '/submissions/family-feud/f1/t1/result', null, false);
  await expectWrite('anon cannot write feud boxes for a missing team', anon, e + '/submissions/family-feud/f1/t404', { boxes: ['a'], updatedAt: now }, false);
  await expectWrite('anon cannot write a too long feud box', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['x'.repeat(101)], updatedAt: now }, false);

  console.log('# Verse answer (one answer per team, #133)');
  const verseOk = { book: 'Ruth', chapter: 1, verse: 1, text: 'lorem ipsum', at: now };
  await expectWrite('anon can submit verse for own team while open', anon, e + '/submissions/verse/t1', verseOk, true);
  await expectWrite('anon can replace its verse answer while open', anon, e + '/submissions/verse/t1', { ...verseOk, verse: 2 }, true);
  await expectWrite('anon cannot store something else with the verse', anon, e + '/submissions/verse/t1', { correct: true }, false, 'update');
  await expectWrite('anon cannot submit verse without a text', anon, e + '/submissions/verse/t1', { ...verseOk, text: '' }, false);
  await expectWrite('anon cannot submit verse for a missing team', anon, e + '/submissions/verse/t404', verseOk, false);
  await expectWrite('anon cannot submit a too long verse', anon, e + '/submissions/verse/t1', { ...verseOk, text: 'x'.repeat(2001) }, false);
  await expectWrite('anon cannot delete its verse answer', anon, e + '/submissions/verse/t1', null, false);
  await expectWrite('anon cannot write an old nested verse submission', anon, e + '/submissions/verse/t1/sub-a', verseOk, false);
  await expectWrite("anon cannot change another team's review fields", anon, e + '/submissions/verse/t2', { status: 'approved' }, false, 'update');

  console.log('# Presence');
  await expectWrite('anon can write a presence time', anon, e + '/presence/t1', now, true);
  await expectWrite('anon cannot write presence that is not a time', anon, e + '/presence/t1', { at: now }, false);
  await expectWrite('anon cannot write presence for a missing team', anon, e + '/presence/t404', now, false);

  console.log('# Family Feud grace period (last typed words)');
  const feudGame = 'events/' + EVENT + '/games/family-feud';
  const feudSub = e + '/submissions/family-feud/f1/t2';
  // Timer ran out: status stays open, endsAt is in the past.
  let t = Date.now();
  await adminSet(feudGame, { status: 'open', questionId: 'f1', opensAt: t - 90000, endsAt: t - 2000, lockedAt: null });
  await expectWrite('anon can save feud boxes 2 seconds after endsAt', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, true, 'update');
  t = Date.now();
  await adminSet(feudGame, { status: 'open', questionId: 'f1', opensAt: t - 90000, endsAt: t - 5000, lockedAt: null });
  await expectWrite('anon cannot save feud boxes 5 seconds after endsAt', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, false, 'update');
  // Scoring locked the boxes at endsAt (lockedAt == endsAt): still inside the grace.
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'locked', state: 'open' }, questionId: 'f1', opensAt: t - 90000, endsAt: t - 2000, lockedAt: t - 2000 });
  await expectWrite('anon can save feud boxes 2 seconds after endsAt when scoring already locked', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, true, 'update');
  // Host locked early: status is the locked object, lockedAt is the lock time, endsAt is still ahead.
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'locked', state: 'open' }, questionId: 'f1', opensAt: t - 30000, endsAt: t + 60000, lockedAt: t - 2000 });
  await expectWrite('anon can save feud boxes 2 seconds after an early lock', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, true, 'update');
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'locked', state: 'open' }, questionId: 'f1', opensAt: t - 30000, endsAt: t + 60000, lockedAt: t - 5000 });
  await expectWrite('anon cannot save feud boxes 5 seconds after an early lock', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, false, 'update');
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'locked', state: 'open' }, questionId: 'f1', opensAt: t - 90000, endsAt: t - 5000, lockedAt: t - 5000 });
  await expectWrite('anon cannot save feud boxes 5 seconds after endsAt when locked', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, false, 'update');
  // After the reveal, even inside the grace.
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'revealed', state: 'open' }, questionId: 'f1', opensAt: t - 30000, endsAt: t + 60000, lockedAt: t - 1000 });
  await expectWrite('anon cannot save feud boxes after the reveal', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, false, 'update');
  t = Date.now();
  await adminSet(feudGame, { status: { status: 'revealed', state: 'open' }, questionId: 'f1', opensAt: t - 90000, endsAt: t - 1000, lockedAt: t - 1000 });
  await expectWrite('anon cannot save feud boxes after the reveal (timer ran out)', anon, feudSub, { boxes: ['apple', 'late'], updatedAt: Date.now() }, false, 'update');
  // Another question id is still refused inside the grace.
  t = Date.now();
  await adminSet(feudGame, { status: 'open', questionId: 'f2', opensAt: t - 90000, endsAt: t - 2000, lockedAt: null });
  await expectWrite('anon cannot save feud boxes for another question inside the grace', anon, feudSub, { boxes: ['apple'], updatedAt: Date.now() }, false, 'update');
  await adminSet(feudGame, { status: 'open', questionId: 'f1', opensAt: Date.now() - 1000, endsAt: Date.now() + 600000, lockedAt: null });

  console.log('# Family Feud Submit (#132)');
  // #132: boxes can change until Submit, and submittedAt must be a number from the opening time to now (1 second tolerance).
  await expectWrite('anon can change feud boxes before Submit', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now() }, true);
  await expectWrite('anon cannot submit feud with a Submit time in the future', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now(), submittedAt: Date.now() + 60000 }, false);
  await expectWrite('anon cannot submit feud with a Submit time before the question opened', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now(), submittedAt: Date.now() - 600000 }, false);
  await expectWrite('anon cannot submit feud with a Submit time that is not a number', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now(), submittedAt: 'now' }, false);
  await expectWrite('anon can submit its feud answers', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now(), submittedAt: Date.now() }, true);
  await expectWrite('anon cannot change feud boxes after Submit', anon, feudSub, { boxes: ['apple', 'date'], updatedAt: Date.now() }, false);
  await expectWrite('anon cannot change feud boxes after Submit (update)', anon, feudSub, { boxes: ['apple', 'date'], updatedAt: Date.now() }, false, 'update');
  await expectWrite('anon cannot change the feud Submit time after Submit', anon, feudSub, { submittedAt: Date.now() - 500 }, false, 'update');
  await expectWrite('anon cannot remove the feud Submit time after Submit', anon, feudSub + '/submittedAt', null, false);
  await expectWrite('anon cannot remove the feud Submit time by rewriting the boxes without it', anon, feudSub, { boxes: ['apple', 'fig'], updatedAt: Date.now() }, false);
  await expectWrite('anon cannot delete its feud answers after Submit', anon, feudSub, null, false);

  console.log('# Closed games');
  await adminSet('events/' + EVENT + '/games/emoji/status', 'locked');
  await adminSet('events/' + EVENT + '/games/family-feud/status', { status: 'locked', state: 'open' });
  await adminSet('events/' + EVENT + '/games/verse/status', 'closed');
  await expectWrite('anon cannot answer emoji when not open', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now }, false);
  await expectWrite('anon cannot save feud boxes when locked', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['x'], updatedAt: now }, false, 'update');
  await expectWrite('anon cannot submit verse when closed', anon, e + '/submissions/verse/t1', verseOk, false);
  await adminSet('events/' + EVENT + '/games/verse/status', 'locked');
  await expectWrite('anon cannot change the verse after the lock', anon, e + '/submissions/verse/t1', verseOk, false);


  console.log('# T48 step-by-step countdown and shown steps');
  await expectRead('anon cannot read emoji content', anon, e + '/content/emoji', false);
  await expectRead('anon cannot read feud content', anon, e + '/content/feud', false);
  await expectRead('anon cannot read verse content', anon, e + '/content/verse', false);
  await adminSet('events/' + EVENT + '/games/emoji', { status: { status: 'countdown', state: 'open' }, currentQuestionId: 'q1', countdownEndsAt: Date.now() + 5000 });
  await expectWrite('anon cannot answer emoji during countdown', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now }, false);
  await adminSet('events/' + EVENT + '/games/emoji', { status: { status: 'shown', state: 'open' }, currentQuestionId: 'q1' });
  await expectWrite('anon cannot answer emoji during step 2 (shown)', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now }, false);
  await adminSet('events/' + EVENT + '/games/family-feud', { status: { status: 'countdown', state: 'open' }, questionId: 'f1', countdownEndsAt: Date.now() + 5000 });
  await expectWrite('anon cannot save feud boxes during countdown', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['x'], updatedAt: now }, false, 'update');
  await adminSet('events/' + EVENT + '/games/family-feud', { status: { status: 'shown', state: 'open' }, questionId: 'f1' });
  await expectWrite('anon cannot save feud boxes during step 2 (shown)', anon, e + '/submissions/family-feud/f1/t2', { boxes: ['x'], updatedAt: now }, false, 'update');
  await adminSet('events/' + EVENT + '/games/verse/status', 'closed');
  await expectWrite('anon cannot submit verse while it is not open', anon, e + '/submissions/verse/t1', verseOk, false);
  await adminSet('events/' + EVENT + '/games/verse/status', 'open');
  await expectWrite('anon can submit verse again once it is open', anon, e + '/submissions/verse/t1', verseOk, true);

  console.log('# T61 points in this game and still to win');
  for (const g of ['emoji', 'family-feud', 'verse']) {
    await adminSet(e + '/games/' + g + '/points', { inGame: 20, stillToWin: 10 });
    await expectRead('anon phone can read games/' + g + '/points', anon, e + '/games/' + g + '/points', true);
    await expectWrite('anon cannot write games/' + g + '/points', anon, e + '/games/' + g + '/points', { inGame: 1, stillToWin: 1 }, false);
    await expectWrite('staff can write the two numbers to games/' + g + '/points', staff, e + '/games/' + g + '/points', { inGame: 20, stillToWin: 8 }, true);
    await expectWrite('games/' + g + '/points refuses anything besides the two numbers', staff, e + '/games/' + g + '/points', { inGame: 20, stillToWin: 8, nextLevel: 'hard' }, false);
    await expectWrite('games/' + g + '/points refuses a value that is not a number', staff, e + '/games/' + g + '/points/inGame', 'hard', false);
  }
  await expectRead('anon still cannot read the verse game as a whole', anon, e + '/games/verse', false);
  await expectRead('anon cannot read archived points', anon, 'events/' + EVENT + '-archive-1/games/verse/points', false);

  console.log('# Practice round ids (#150)');
  {
    const r1 = now - 500000;
    const r2 = now - 100000;
    // Family Feud practice, round r2 open.
    await adminSet(e + '/games/family-feud', { status: 'open', questionId: 'practice', practice: true, practiceRound: r2, opensAt: now - 1000, endsAt: now + 600000 });
    const fp = e + '/submissions/family-feud/practice/t1';
    await expectWrite('#150 feud: practice answer with the current round id is saved', anon, fp, { boxes: ['fake'], updatedAt: now, practiceRound: r2 }, true, 'update');
    await expectWrite('#150 feud: practice answer from an earlier round is refused', anon, fp, { boxes: ['old'], updatedAt: now, practiceRound: r1 }, false, 'update');
    await adminSet(fp, null);
    await expectWrite('#150 feud: practice answer without a round id is refused', anon, fp, { boxes: ['old'], updatedAt: now }, false);
    await expectWrite('#150 feud: practice answer with a text round id is refused', anon, fp, { boxes: ['old'], updatedAt: now, practiceRound: String(r2) }, false, 'update');
    await adminSet(fp, { boxes: ['old'], updatedAt: now - 400000, submittedAt: now - 400000, practiceRound: r1 });
    await expectWrite('#150 feud: a Submit left by an earlier round does not lock the current round', anon, fp, { boxes: ['fake'], updatedAt: now, practiceRound: r2, submittedAt: null }, true, 'update');
    await expectWrite('#150 feud: practice Submit with the current round id is saved', anon, fp, { boxes: ['fake'], updatedAt: now, submittedAt: now, practiceRound: r2 }, true, 'update');
    await expectWrite('#150 feud: nothing changes after a Submit in the same round', anon, fp, { boxes: ['again'], updatedAt: now, practiceRound: r2 }, false, 'update');
    await expectWrite('#150 feud: an earlier round write cannot replace a submitted answer of this round', anon, fp, { boxes: ['old'], updatedAt: now, practiceRound: r1 }, false, 'update');
    await adminSet(e + '/submissions/family-feud/practice', null);
    await adminSet(e + '/games/family-feud', { status: 'open', questionId: 'f1', opensAt: now - 1000, endsAt: now + 600000 });
    await adminSet(e + '/submissions/family-feud/f1/t1', null);
    await expectWrite('#150 feud: a real question refuses a practice round id', anon, e + '/submissions/family-feud/f1/t1', { boxes: ['x'], updatedAt: now, practiceRound: r2 }, false, 'update');
    await expectWrite('#150 feud: a real question still saves boxes as before', anon, e + '/submissions/family-feud/f1/t1', { boxes: ['x'], updatedAt: now }, true, 'update');

    // Emoji practice, round r2 open.
    await adminSet(e + '/games/emoji', { status: 'open', currentQuestionId: 'practice', practice: true, practiceRound: r2, opensAt: now - 1000, endsAt: now + 600000 });
    const ep = e + '/submissions/emoji/practice/t1';
    await expectWrite('#150 emoji: practice answer with the current round id is saved', anon, ep, { choice: 'A', at: now, practiceRound: r2 }, true);
    await expectWrite('#150 emoji: practice answer from an earlier round is refused', anon, ep, { choice: 'B', at: now, practiceRound: r1 }, false);
    await expectWrite('#150 emoji: practice answer without a round id is refused', anon, ep, { choice: 'B', at: now }, false);
    await adminSet(ep, { choice: 'B', at: now - 400000, submittedAt: now - 400000, practiceRound: r1 });
    await expectWrite('#150 emoji: a Submit left by an earlier round does not lock the current round', anon, ep, { choice: 'C', at: now, practiceRound: r2 }, true);
    await expectWrite('#150 emoji: practice Submit with the current round id is saved', anon, ep, { choice: 'C', at: now, submittedAt: now, practiceRound: r2 }, true);
    await expectWrite('#150 emoji: nothing changes after a Submit in the same round', anon, ep, { choice: 'D', at: now, practiceRound: r2 }, false);
    await adminSet(e + '/submissions/emoji/practice', null);
    await adminSet(e + '/games/emoji', { status: 'open', currentQuestionId: 'q1', opensAt: now - 1000, endsAt: now + 600000 });
    await expectWrite('#150 emoji: a real question refuses a practice round id', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now, practiceRound: r2 }, false);
    await expectWrite('#150 emoji: a real question still saves a choice as before', anon, e + '/submissions/emoji/q1/t2', { choice: 'A', at: now }, true);
  }

  console.log('# Staff');
  await expectRead('staff can read the event root', staff, e, true);
  await expectRead('staff can read content', staff, e + '/content', true);
  await expectRead('staff can read all submissions', staff, e + '/submissions', true);
  await expectRead('staff can read archives', staff, e + '/archives', true);
  await expectRead('staff can read an archived event', staff, 'events/' + EVENT + '-archive-1/teams', true);
  await expectWrite('staff can write scores', staff, e + '/scoreLog/s2', { teamId: 't1', points: 5, undone: false }, true);
  // Early arrival close record (T56): written by the emoji host when Game 1 starts.
  const earlyClose = { closedAt: now, snapshot: true, withGuests: { t1: true }, full: { t1: true } };
  await expectWrite('anon cannot write the early arrival close record', anon, e + '/earlyArrival', earlyClose, false);
  await expectWrite('signed-out cannot write the early arrival close record', nobody, e + '/earlyArrival', earlyClose, false);
  await expectWrite('staff can save the early arrival close record', staff, e + '/earlyArrival', earlyClose, true);
  await expectWrite('anon cannot mark the early arrival close done', anon, e + '/earlyArrival', { done: true }, false, 'update');
  await expectWrite('staff can mark the early arrival close done', staff, e + '/earlyArrival', { done: true }, true, 'update');
  await expectWrite('anon cannot write the saved Game 1 start time', anon, e + '/games/emoji/gameOneStartedAt', now, false);
  await expectWrite('staff can write the saved Game 1 start time', staff, e + '/games/emoji/gameOneStartedAt', now, true);
  await expectWrite('staff can write teams', staff, e + '/teams/t3', { name: 'Green' }, true);
  await expectWrite('staff can write settings', staff, e + '/settings/name', 'Demo event 2', true);
  await expectWrite('staff can write game state', staff, e + '/games/verse/status', 'open', true);
  await expectWrite('staff can write content', staff, e + '/content/verse', { reference: 'Fake 1:1', text: 'lorem' }, true);
  await expectWrite('staff can write a verse answer', staff, e + '/submissions/verse/t1', { ...verseOk, text: 'lorem' }, true);
  await expectWrite('staff can write a feud result', staff, e + '/submissions/family-feud/f1/t2', { result: { total: 3 } }, true, 'update');
  await expectWrite('staff can write an archive', staff, 'events/' + EVENT + '-archive-2/teams', { t1: { name: 'Blue' } }, true);

  console.log('# Leadership (T46)');
  await expectRead('signed-out cannot read leadership', nobody, e + '/leadership', false);
  await expectRead('anon can read leadership', anon, e + '/leadership', true);
  await expectRead('anon cannot read archived leadership', anon, 'events/' + EVENT + '-archive-1/leadership', false);
  await expectWrite('anon cannot write transfer for a missing team', anon, e + '/leadership/t404/transfer', { toGuestId: 'g1b', at: now }, false);
  await expectWrite('anon cannot write transfer for a missing guest', anon, e + '/leadership/t1/transfer', { toGuestId: 'g404', at: now }, false);
  await expectWrite('anon cannot write transfer for a guest on another team', anon, e + '/leadership/t1/transfer', { toGuestId: 'g2a', at: now }, false);
  await expectWrite('anon cannot write transfer with extra fields', anon, e + '/leadership/t1/transfer', { toGuestId: 'g1b', at: now, extra: 1 }, false);
  await expectWrite('anon cannot write current with no pending transfer', anon, e + '/leadership/t1', { current: { guestId: 'g1b', at: now }, transfer: null }, false, 'update');
  await expectWrite('anon can write transfer for an existing team and guest of that team', anon, e + '/leadership/t1/transfer', { toGuestId: 'g1b', at: now }, true);
  await expectWrite('anon cannot write current for a different guest than transfer.toGuestId', anon, e + '/leadership/t1', { current: { guestId: 'g1', at: now }, transfer: null }, false, 'update');
  await expectWrite('anon cannot write current without removing transfer', anon, e + '/leadership/t1/current', { guestId: 'g1b', at: now }, false);
  await expectWrite('anon can accept transfer atomically (write current and remove transfer)', anon, e + '/leadership/t1', { current: { guestId: 'g1b', at: now }, transfer: null }, true, 'update');
  await expectWrite('anon cannot delete current', anon, e + '/leadership/t1/current', null, false);
  await expectWrite('anon cannot delete leadership team node', anon, e + '/leadership/t1', null, false);
  await expectWrite('anon can cancel a pending transfer', anon, e + '/leadership/t1/transfer', { toGuestId: 'g1', at: now }, true);
  await expectWrite('anon can clear transfer on cancel', anon, e + '/leadership/t1/transfer', null, true);
  await adminSet(e + '/leadership/t1/transfer', { toGuestId: 'g1', at: now - 600001 });
  await expectWrite('anon cannot accept a transfer that is 10+ minutes old', anon, e + '/leadership/t1', { current: { guestId: 'g1', at: now }, transfer: null }, false, 'update');
  await expectWrite('anon cannot write archived leadership', anon, 'events/' + EVENT + '-archive-1/leadership/t1/transfer', { toGuestId: 'g1b', at: now }, false);
  await expectWrite('staff can clear leadership on Make leader', staff, e + '/leadership/t1', null, true);
  await expectWrite('staff can write archived leadership', staff, 'events/' + EVENT + '-archive-2/leadership', { t1: { current: { guestId: 'g1b', at: now } } }, true);

  // ---------- Team nicknames (T47) ----------
  await adminSet(e + '/nicknames', null);
  await adminSet(e + '/nicknameIndex', null);
  await adminSet(e + '/nicknameBlocks', null);
  await expectRead('signed-out cannot read nicknames', nobody, e + '/nicknames', false);
  await expectRead('anon can read nicknames', anon, e + '/nicknames', true);
  await expectRead('anon can read nicknameBlocks', anon, e + '/nicknameBlocks', true);
  await expectRead('anon can read nicknameIndex', anon, e + '/nicknameIndex', true);
  await expectRead('anon cannot read archived nicknames', anon, 'events/' + EVENT + '-archive-1/nicknames', false);
  await expectRead('anon cannot read archived nicknameBlocks', anon, 'events/' + EVENT + '-archive-1/nicknameBlocks', false);
  await expectRead('anon cannot read archived nicknameIndex', anon, 'events/' + EVENT + '-archive-1/nicknameIndex', false);
  await expectRead('staff can read nicknames', staff, e + '/nicknames', true);

  const nick = { text: 'Lions', at: now };
  await expectWrite('anon can save a nickname for an existing team', anon, e, { 'nicknames/t1': nick, 'nicknameIndex/lions': 't1' }, true, 'update');
  await expectWrite('anon cannot change a saved nickname', anon, e + '/nicknames/t1', { text: 'Tigers', at: now }, false);
  await expectWrite('anon cannot remove a saved nickname', anon, e + '/nicknames/t1', null, false);
  await expectWrite('anon cannot overwrite a claimed nickname index key', anon, e + '/nicknameIndex/lions', 't2', false);
  await expectWrite('anon cannot remove a nickname index key', anon, e + '/nicknameIndex/lions', null, false);
  await expectWrite('anon cannot save a second nickname for a team that has one', anon, e, { 'nicknames/t1': { text: 'Bears', at: now }, 'nicknameIndex/bears': 't1' }, false, 'update');
  await expectWrite('anon cannot claim an index key for a team that already has a nickname', anon, e + '/nicknameIndex/bears', 't1', false);

  await expectWrite('anon can save a nickname for another existing team', anon, e, { 'nicknames/t2': { text: 'Eagles', at: now }, 'nicknameIndex/eagles': 't2' }, true, 'update');
  await expectWrite('anon cannot save a nickname for a missing team', anon, e + '/nicknames/t404', nick, false);
  await expectWrite('anon cannot claim an index key for a missing team', anon, e + '/nicknameIndex/ghosts', 't404', false);
  await expectWrite('anon cannot save a nickname shorter than 2 characters', anon, e + '/nicknames/t3', { text: 'A', at: now }, false);
  await adminSet(e + '/teams/t3', { name: 'Green-3', code: 'CCCC' });
  await expectWrite('anon cannot save a nickname shorter than 2 characters', anon, e + '/nicknames/t3', { text: 'A', at: now }, false);
  await expectWrite('anon cannot save a nickname longer than 20 characters', anon, e + '/nicknames/t3', { text: 'abcdefghijklmnopqrstuvwxyz'.repeat(4), at: now }, false);
  await expectWrite('anon cannot save a nickname without at', anon, e + '/nicknames/t3', { text: 'Owls' }, false);
  await expectWrite('anon cannot save a nickname with a non-number at', anon, e + '/nicknames/t3', { text: 'Owls', at: 'now' }, false);
  await expectWrite('anon cannot save a nickname with extra fields', anon, e + '/nicknames/t3', { text: 'Owls', at: now, extra: 1 }, false);
  await expectWrite('anon cannot save a nickname with a line break', anon, e + '/nicknames/t3', { text: 'Ow\nls'.replace('\\n', '\n'), at: now }, false);
  await expectWrite('anon cannot write nicknameBlocks', anon, e + '/nicknameBlocks/t3', true, false);
  await expectWrite('anon cannot write the nicknames parent', anon, e + '/nicknames', { t3: nick }, false);

  await adminSet(e + '/nicknameBlocks/t3', true);
  await expectWrite('anon cannot save a nickname for a blocked team', anon, e + '/nicknames/t3', { text: 'Owls', at: now }, false);
  await expectWrite('anon cannot claim an index key for a blocked team', anon, e + '/nicknameIndex/owls', 't3', false);
  await expectWrite('staff can allow a blocked team again', staff, e + '/nicknameBlocks/t3', null, true);
  await expectWrite('anon can save a nickname after the host allows again', anon, e + '/nicknames/t3', { text: 'Owls', at: now }, true);

  await expectWrite('anon cannot write an archived nickname', anon, 'events/' + EVENT + '-archive-1/nicknames/t1', nick, false);
  await expectWrite('staff can remove a nickname', staff, e + '/nicknames/t1', null, true);
  await expectWrite('staff can free a nickname index key', staff, e + '/nicknameIndex/lions', null, true);
  await expectWrite('staff can block a team', staff, e + '/nicknameBlocks/t1', true, true);
  await expectWrite('staff can write archived nicknames', staff, 'events/' + EVENT + '-archive-2/nicknames', { t1: nick }, true);
  await expectWrite('staff can write archived nicknameBlocks', staff, 'events/' + EVENT + '-archive-2/nicknameBlocks', { t1: true }, true);
  await expectWrite('staff can write archived nicknameIndex', staff, 'events/' + EVENT + '-archive-2/nicknameIndex', { lions: 't1' }, true);
  await expectWrite('staff can switch nicknames off', staff, e + '/settings/nicknamesOn', false, true);
  await expectWrite('anon cannot switch nicknames off', anon, e + '/settings/nicknamesOn', false, false);

  // Two teams claiming the same index key: the second claim is refused.
  await adminSet(e + '/teams/t4', { name: 'Red-4', code: 'DDDD' });
  await adminSet(e + '/teams/t5', { name: 'Red-5', code: 'EEEE' });
  await expectWrite('first team claims a free nickname index key', anon, e + '/nicknameIndex/wolves', 't4', true);
  await expectWrite('second team cannot claim the same nickname index key', anon, e + '/nicknameIndex/wolves', 't5', false);

  // #263: one leader phone per team.
  {
    const lp = e + '/leaderPhones/t1';
    const first = { phone: 'fake-phone-a', guestId: 'g1', at: now };
    const second = { phone: 'fake-phone-b', guestId: 'g1', at: now + 1 };
    await adminSet(lp, null);
    await expectWrite('signed-out visitor cannot write leader phone', nobody, lp, first, false);
    await expectWrite('anon can write leader phone for an existing team', anon, lp, first, true);
    await expectRead('anon can read leader phone', anon, lp, true);
    await expectRead('signed-out visitor cannot read leader phone', nobody, lp, false);
    await expectRead('anon cannot read archived leader phones', anon, 'events/' + EVENT + '-archive-1/leaderPhones', false);
    await expectWrite('anon can replace leader phone with a newer phone', anon, lp, second, true);
    await expectWrite('anon cannot write leader phone for a missing team', anon, e + '/leaderPhones/t404', first, false);
    await expectWrite('anon cannot write leader phone with a missing guest', anon, lp, { ...first, guestId: 'g404' }, false);
    await expectWrite('anon cannot write leader phone with a guest on another team', anon, lp, { ...first, guestId: 'g2a' }, false);
    await expectWrite('anon cannot write leader phone without phone', anon, lp, { guestId: 'g1', at: now }, false);
    await expectWrite('anon cannot write leader phone without guest', anon, lp, { phone: 'fake-phone-a', at: now }, false);
    await expectWrite('anon cannot write leader phone without time', anon, lp, { phone: 'fake-phone-a', guestId: 'g1' }, false);
    await expectWrite('anon cannot write leader phone with extra fields', anon, lp, { ...first, extra: 1 }, false);
    await expectWrite('anon cannot write leader phone with a time that is not a number', anon, lp, { ...first, at: 'now' }, false);
    await expectWrite('anon cannot write leader phone with an empty id', anon, lp, { ...first, phone: '' }, false);
    await expectWrite('anon cannot clear leader phone', anon, lp, null, false);
    await expectWrite('anon cannot write several leader phones at once', anon, e + '/leaderPhones', { t1: first }, false);
    await adminSet(e + '/leadership/t1/transfer', { toGuestId: 'g1b', at: Date.now() });
    const passAt = Date.now();
    await adminSet(e + '/leadership/t1/transfer', { toGuestId: 'g1b', at: passAt });
    await expectWrite('anon can pass leadership and set the leader phone in one update', anon, e, {
      'leadership/t1/current': { guestId: 'g1b', at: passAt },
      'leadership/t1/transfer': null,
      'leaderPhones/t1': { phone: 'fake-phone-b', guestId: 'g1b', at: now + 1 },
    }, true, 'update');
    await adminSet(lp, second);

    await expectWrite('current leader phone writes its presence', anon, e + '/presence/t1',
      { at: now, phone: second.phone, leaderPhoneAt: second.at }, true);
    await expectWrite('old leader phone cannot write its presence', anon, e + '/presence/t1',
      { at: now, phone: first.phone, leaderPhoneAt: first.at }, false);

    const emoji = e + '/submissions/emoji/q1/t1';
    const feud = e + '/submissions/family-feud/f1/t1';
    const verse = e + '/submissions/verse/t1';
    await adminSet(emoji, null);
    await adminSet(feud, null);
    await adminSet(verse, null);
    await expectWrite('old phone can still save an emoji answer nobody replaced', anon, emoji, { choice: 'A', at: now, leaderPhoneAt: first.at }, true);
    await expectWrite('new phone saves its emoji answer', anon, emoji, { choice: 'B', at: now, leaderPhoneAt: second.at }, true);
    await expectWrite('late emoji answer of old phone does not overwrite new phone', anon, emoji, { choice: 'C', at: now, leaderPhoneAt: first.at }, false);
    await expectWrite('old phone can still save typed feud answers nobody replaced', anon, feud, { boxes: ['a'], updatedAt: now, leaderPhoneAt: first.at }, true);
    await expectWrite('new phone saves its feud answers', anon, feud, { boxes: ['b'], updatedAt: now, leaderPhoneAt: second.at }, true);
    await expectWrite('late feud answers of old phone do not overwrite new phone', anon, feud, { boxes: ['c'], updatedAt: now, leaderPhoneAt: first.at }, false, 'update');
    await expectWrite('old phone keeps a typed verse draft', anon, verse, { draft: JSON.stringify({ book: 'Ruth', chapter: 1, verse: 1 }), leaderPhoneAt: first.at }, true);
    await expectWrite('new phone saves its verse answer', anon, verse, { book: 'Ruth', chapter: 1, verse: 1, text: 'Ruth 1:1', at: now, leaderPhoneAt: second.at }, true);
    await expectWrite('late verse answer of old phone does not overwrite new phone', anon, verse, { book: 'Psalms', chapter: 10, verse: 1, text: 'Psalms 10:1', at: now, leaderPhoneAt: first.at }, false);
    await expectWrite('late verse draft of old phone does not overwrite new phone', anon, verse, { draft: '{}', leaderPhoneAt: first.at }, false, 'update');
    await expectWrite('partial leader phone tag is refused', anon, emoji, { choice: 'B', at: now, leaderPhoneAt: now + 99 }, false);

    await expectWrite('anon cannot write archived leader phone', anon, 'events/' + EVENT + '-archive-1/leaderPhones/t1', first, false);
    await expectWrite('staff can write archived leader phones', staff, 'events/' + EVENT + '-archive-2/leaderPhones', { t1: first }, true);
    await expectWrite('staff can clear leader phone', staff, lp, null, true);
  }

  await bonusRules(anon, client(STAFF));
}

/** The bonus round (#208): who may answer, how often and until when. All data is made up. */
async function bonusRules(anon, staff) {
  const e = 'events/' + EVENT;
  const now = Date.now();
  const question = { question: 'Fake question', choices: { A: 'a', B: 'b', C: 'c', D: 'd' } };
  const game = (patch) =>
    adminSet(e + '/games/bonus', {
      status: 'running', roundId: 'r1', teamIds: { t1: true, t2: true }, opensAt: now - 10000, endsAt: now + 50000,
      questions: [question, question, question, question, question], ...patch,
    });
  const answers = e + '/submissions/bonus/r1';
  const tap = (at = now - 100) => ({ choice: 'A', at });
  await adminSet(e + '/content/bonus', { questions: [{ id: 'q1', answer: 'A' }], rounds: { r1: { key: ['A'], groups: [{ place: 1 }] } } });
  await game({});

  await expectRead('phone cannot read the bonus answers and places', anon, e + '/content/bonus', false);
  await expectRead('phone cannot read the tied places of a round', anon, e + '/content/bonus/rounds/r1/groups', false);
  await expectRead('phone reads games/bonus', anon, e + '/games/bonus', true);
  await expectWrite('phone cannot write games/bonus', anon, e + '/games/bonus/scores/teams/t1/score', 99, false);
  await expectWrite('phone cannot change the bonus questions', anon, e + '/content/bonus/questions/0/answer', 'B', false);

  await expectWrite('team in the round answers', anon, answers + '/t1/0', tap(), true);
  await expectWrite('second answer to the same question is refused', anon, answers + '/t1/0', { choice: 'B', at: now }, false);
  await expectWrite('an answer cannot be removed', anon, answers + '/t1/0', null, false);
  await expectWrite('several answers at once are refused', anon, answers + '/t1', { 1: tap(), 2: tap() }, false);
  await expectWrite('team outside the round is refused', anon, answers + '/t4/0', tap(), false);
  await expectWrite('answer of an old round is refused', anon, e + '/submissions/bonus/r0/t1/1', tap(), false);
  await expectWrite('question that does not exist is refused', anon, answers + '/t1/9', tap(), false);
  await expectWrite('choice E is refused', anon, answers + '/t1/1', { choice: 'E', at: now }, false);
  await expectWrite('extra data in an answer is refused', anon, answers + '/t1/1', { ...tap(), right: true }, false);
  await expectWrite('tap from before the start is refused', anon, answers + '/t1/1', tap(now - 20000), false);
  await expectWrite('tap in the future is refused', anon, answers + '/t1/1', tap(now + 30000), false);
  await expectRead('team reads its own answers', anon, answers + '/t1', true);
  await expectRead('phone cannot read the answers of the round', anon, answers, false);
  await expectRead('staff reads the answers of the round', staff, answers, true);

  const late = Date.now();
  await game({ opensAt: late - 63000, endsAt: late - 3000 });
  await expectWrite('answer tapped in time that arrives 3 s late counts', anon, answers + '/t2/0', tap(late - 5000), true);
  await expectWrite('answer tapped after 0:00 is refused', anon, answers + '/t2/1', tap(late - 1000), false);
  await game({ opensAt: late - 70000, endsAt: late - 10000 });
  await expectWrite('answer that arrives 10 s late is refused', anon, answers + '/t2/2', tap(late - 12000), false);
  await game({ status: 'done' });
  await expectWrite('answer after the result is refused', anon, answers + '/t2/3', tap(), false);

  const ready = e + '/submissions/bonusReady/r1';
  await expectWrite('ready is refused when the round is not offered', anon, ready + '/t1', Date.now(), false);
  await game({ status: 'offered' });
  await expectWrite('answer before the start is refused', anon, answers + '/t2/3', tap(), false);
  await expectWrite('tied team taps ready', anon, ready + '/t1', Date.now(), true);
  await expectWrite('team that is not tied cannot tap ready', anon, ready + '/t4', Date.now(), false);
  await expectWrite('staff may write any answer', staff, answers + '/t2/3', tap(), true);
}

async function main() {
  let child = null;
  if (!(await portOpen())) {
    const java = findJava();
    const jar = findJar();
    if (!java || !jar) {
      console.error('Cannot start the database emulator: ' + (!java ? 'Java not found. ' : '') + (!jar ? 'emulator jar not found (set FIREBASE_DATABASE_EMULATOR_JAR).' : ''));
      process.exit(2);
    }
    child = spawn(java, ['-jar', jar, '--port', String(PORT), '--host', HOST], { stdio: 'ignore' });
    const start = Date.now();
    while (!(await portOpen())) {
      if (Date.now() - start > 60000) throw new Error('emulator did not start');
      await sleep(500);
    }
  }
  try {
    await run();
  } finally {
    for (const { app, db } of apps) {
      goOffline(db);
      await deleteApp(app);
    }
    if (child) child.kill();
  }
  console.log('\n' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
