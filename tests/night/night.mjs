#!/usr/bin/env node
/**
 * npm run test:night  (T39, #76)
 *
 * Starts the Firebase Realtime Database and Auth emulators (via the firebase-tools dev
 * dependency) with the repo's database.rules.json and a demo- project id, then plays a whole
 * night with 30 teams through the app's own functions and FirebaseDb:
 *   300 guests checked in by 3 staff clients at once, 30 teams, 30 anonymous leader clients,
 *   5 emoji questions, 3 Family Feud questions (10, 8 and 4 answers), the scrambled verse, the winners.
 * Trouble included: 5 leaders disconnect in the middle of a question and come back, 2 host devices
 * press the same button at the same moment, and one leader sends an answer after the end.
 * At the end it checks guests, team names and codes, team totals, double scoring and the winners.
 * All data is generated and fake. Exit code 1 when any check fails.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const PROJECT_ID = 'demo-spot-night';
const EVENT_ID = 'nye-2026';
const STAFF_EMAIL = 'staff@example.test'; // fake, emulator only
const STAFF_PASSWORD = 'night-test-pass'; // fake, emulator only
const TEAMS = 30;
const GUESTS = 300;
const STAFF_CLIENTS = 3;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

// ---------------------------------------------------------------- emulator

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function javaMajor(java) {
  return new Promise((resolve) => {
    const p = spawn(java, ['-version']);
    let out = '';
    p.stderr.on('data', (d) => (out += d));
    p.on('error', () => resolve(0));
    p.on('close', () => {
      const m = /version "(\d+)/.exec(out);
      resolve(m ? Number(m[1]) : 0);
    });
  });
}

/** firebase-tools 16 needs Java 25 or newer. Prefer JAVA_HOME, then PATH, then an installed JDK 25+. */
async function findJavaEnv() {
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(join(process.env.JAVA_HOME, 'bin', 'java'));
  candidates.push('java');
  if (existsSync('/usr/lib/jvm')) {
    for (const d of readdirSync('/usr/lib/jvm').sort().reverse()) candidates.push(join('/usr/lib/jvm', d, 'bin', 'java'));
  }
  for (const java of candidates) {
    if ((await javaMajor(java)) >= 25) {
      if (java === 'java') return {};
      const home = dirname(dirname(java));
      return { JAVA_HOME: home, PATH: join(home, 'bin') + ':' + process.env.PATH };
    }
  }
  throw new Error('Java 25 or newer is needed for the Firebase emulators.');
}

// The emulator process and its temp folder, so they can be cleaned up on any exit (also Ctrl-C).
let emuChild = null;
let emuDir = null;
let stopping = null;

function killEmulator(signal) {
  if (!emuChild || emuChild.exitCode !== null || emuChild.signalCode !== null) return;
  try {
    if (process.platform !== 'win32') process.kill(-emuChild.pid, signal);
    else emuChild.kill(signal);
  } catch {
    /* already stopped */
  }
}

function removeEmuDir() {
  if (emuDir) rmSync(emuDir, { recursive: true, force: true });
  emuDir = null;
}

/** Stops the emulator (if it runs) and removes its temp folder. Safe to call more than once. */
function stopEmulators() {
  if (stopping) return stopping;
  stopping = (async () => {
    const child = emuChild;
    killEmulator('SIGINT');
    if (child && child.exitCode === null && child.signalCode === null) {
      await Promise.race([new Promise((r) => child.on('close', r)), sleep(10_000)]);
    }
    killEmulator('SIGKILL');
    removeEmuDir();
    emuChild = null;
  })();
  return stopping;
}

async function startEmulators() {
  const dbPort = Number(process.env.NIGHT_DB_PORT) || (await freePort());
  const authPort = Number(process.env.NIGHT_AUTH_PORT) || (await freePort());
  const dir = mkdtempSync(join(tmpdir(), 'spot-night-'));
  emuDir = dir;
  try {
    // Throws before the emulator starts when no suitable Java is found; the folder is removed below.
    const javaEnv = await findJavaEnv();
    copyFileSync(join(ROOT, 'database.rules.json'), join(dir, 'database.rules.json'));
    const config = {
      database: { rules: 'database.rules.json' },
      emulators: {
        database: { host: '127.0.0.1', port: dbPort },
        auth: { host: '127.0.0.1', port: authPort },
        ui: { enabled: false },
        singleProjectMode: true,
      },
    };
    const { writeFileSync } = await import('node:fs');
    writeFileSync(join(dir, 'firebase.json'), JSON.stringify(config, null, 2));
    const bin = join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'firebase.cmd' : 'firebase');
    const child = spawn(
      bin,
      ['emulators:start', '--only', 'database,auth', '--project', PROJECT_ID, '--config', join(dir, 'firebase.json')],
      { cwd: dir, env: { ...process.env, ...javaEnv }, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' },
    );
    emuChild = child;
    let output = '';
    child.stdout.on('data', (d) => (output += d));
    child.stderr.on('data', (d) => (output += d));
    const deadline = Date.now() + 120_000;
    while (!/All emulators ready/.test(output)) {
      if (stopping) throw new Error('Stopped.');
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Emulators stopped:\n' + output);
      if (Date.now() > deadline) throw new Error('Emulators did not start in 2 minutes:\n' + output);
      await sleep(250);
    }
    return { dbPort, authPort, stop: stopEmulators };
  } catch (e) {
    await stopEmulators();
    throw e;
  }
}

async function createStaffUser(authPort) {
  const res = await fetch('http://127.0.0.1:' + authPort + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: STAFF_EMAIL, password: STAFF_PASSWORD, returnSecureToken: true }),
  });
  if (!res.ok) throw new Error('Could not create the fake staff user: ' + (await res.text()));
}

/** Admin read straight from the emulator (bypasses rules), used only for the final checks. */
async function adminGet(dbPort, path) {
  const res = await fetch('http://127.0.0.1:' + dbPort + '/' + path + '.json?ns=' + PROJECT_ID + '-default-rtdb', {
    headers: { Authorization: 'Bearer owner' },
  });
  if (!res.ok) throw new Error('admin read failed: ' + (await res.text()));
  return res.json();
}

// ---------------------------------------------------------------- devices

class Device {
  constructor(name, ports) {
    this.name = name;
    this.proc = spawn(process.execPath, [join(HERE, 'worker.mjs')], {
      cwd: ROOT,
      env: { ...process.env, NIGHT_DB_PORT: String(ports.dbPort), NIGHT_AUTH_PORT: String(ports.authPort) },
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    this.nextId = 0;
    this.pending = new Map();
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.result);
        else p.reject(new Error(this.name + ' ' + p.cmd + ': ' + msg.error));
      }
    });
    this.proc.on('exit', () => {
      for (const p of this.pending.values()) p.reject(new Error(this.name + ' stopped'));
      this.pending.clear();
    });
  }
  call(cmd, args = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, cmd });
      this.proc.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
    });
  }
  async start(staff) {
    await this.call('init', { projectId: PROJECT_ID, eventId: EVENT_ID });
    if (staff) {
      const ok = await this.call('signInStaff', { email: STAFF_EMAIL, password: STAFF_PASSWORD });
      if (!ok) throw new Error(this.name + ' could not sign in as staff');
    }
  }
  stop() {
    this.proc.stdin.end();
  }
}

// ---------------------------------------------------------------- fake content

const COLORS = [
  { id: 'red', name: 'Red', hex: '#b91c1c' },
  { id: 'yellow', name: 'Yellow', hex: '#eab308' },
  { id: 'blue', name: 'Blue', hex: '#1d4ed8' },
  { id: 'black', name: 'Black', hex: '#111111' },
  { id: 'green', name: 'Green', hex: '#15803d' },
  { id: 'white', name: 'White', hex: '#f8fafc' },
];

/** True when this device may write the value, by the real database rules. */
async function allowed(device, path, value) {
  try {
    await device.call('set', { path, value });
    return true;
  } catch (e) {
    if (/PERMISSION_DENIED/i.test(String(e && e.message))) return false;
    throw e;
  }
}

function fakeSettings() {
  return {
    name: 'Night test event',
    staffPinHash: '',
    teamColors: COLORS,
    teamSize: 10,
    scoring: {
      categories: [
        {
          id: 'games',
          name: 'Games',
          activities: [
            { id: 'emoji-easy', name: 'Emoji puzzle easy', points: 2 },
            { id: 'emoji-medium', name: 'Emoji puzzle medium', points: 3 },
            { id: 'emoji-hard', name: 'Emoji puzzle hard', points: 5 },
            { id: 'emoji-extreme', name: 'Emoji puzzle extreme', points: 7 },
            { id: 'verse-first', name: 'Scrambled verse first', points: 10 },
            { id: 'verse-second', name: 'Scrambled verse second', points: 5 },
            { id: 'verse-wrong-order', name: 'Scrambled verse wrong order', points: -2 },
          ],
        },
      ],
    },
    timers: {
      timers: [
        { id: 'emoji', name: 'Emoji puzzle', seconds: 30 },
        { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
        { id: 'verse', name: 'Scrambled verse', seconds: 600 },
        { id: 'family-feud', name: 'Family Feud', seconds: 90 },
      ],
    },
  };
}

const SPEED_BONUS = [3, 2, 1];
const LEVEL_POINTS = { easy: 2, medium: 3, hard: 5, extreme: 7 };
const CHOICES = ['A', 'B', 'C', 'D'];
// 5 fake emoji questions.
const EMOJI = ['easy', 'medium', 'hard', 'extreme', 'medium'].map((level, i) => ({
  id: 'night-emoji-' + (i + 1),
  level,
  emojis: String(i + 1),
  options: { A: 'Fake option A' + i, B: 'Fake option B' + i, C: 'Fake option C' + i, D: 'Fake option D' + i },
  answer: CHOICES[i % 4],
  reference: 'Fake ' + (i + 1) + ':1',
  selected: true,
}));

const RANK_POINTS = [20, 16, 14, 12, 10, 8, 6, 4, 2, 1];
// 3 fake Family Feud questions with 10, 8 and 4 answers.
const FEUD = [10, 8, 4].map((n, qi) => ({
  id: 'night-feud-' + (qi + 1),
  text: 'Fake feud question ' + (qi + 1),
  order: qi + 1,
  ready: true,
  multiplier: 1,
  wordList: null,
  answers: Array.from({ length: n }, (_, i) => ({ text: 'fakeanswer' + (qi + 1) + 'x' + (i + 1), aliases: [] })),
  offBoard: [],
}));

const VERSE = { reference: 'Test 1:1', text: 'fake verse words for the night test only' };

// ---------------------------------------------------------------- the night

const ev = (sub) => 'events/' + EVENT_ID + (sub ? '/' + sub : '');

/** Stored verse submissions (teamId -> submissionId -> submission, or the old flat shape) as submissionId -> submission. */
function flattenVerse(map) {
  const out = {};
  if (!map || typeof map !== 'object') return out;
  for (const [key, value] of Object.entries(map)) {
    if (!value || typeof value !== 'object') continue;
    if (typeof value.teamId === 'string') out[key] = value;
    else for (const [id, sub] of Object.entries(value)) if (sub && typeof sub === 'object' && typeof sub.teamId === 'string') out[id] = sub;
  }
  return out;
}

async function runNight(ports) {
  const timings = {};
  const expected = {}; // teamId -> points it should have
  const notes = [];
  const staff = [];
  const hosts = [];
  const leaders = [];
  let verseSaved = 0;
  const verseProblems = [];
  let verseErrors = [];
  const all = [];
  const mk = (name, list) => {
    const d = new Device(name, ports);
    list.push(d);
    all.push(d);
    return d;
  };
  try {
    for (let i = 0; i < STAFF_CLIENTS; i++) mk('staff-' + (i + 1), staff);
    const hostA = mk('host-A', hosts);
    const hostB = mk('host-B', hosts);
    await Promise.all(staff.map((d) => d.start(true)));
    await Promise.all(hosts.map((d) => d.start(true)));
    // Host pages listen to the game state and the score log while they are open.
    for (const h of hosts) {
      for (const p of ['games/emoji', 'games/family-feud', 'games/verse', 'scoreLog', 'teams', 'guests', 'submissions/verse', 'content/emoji', 'content/feud']) await h.call('watch', { path: ev(p) });
    }
    const admin = staff[0];

    // Settings and fake content (staff only).
    await admin.call('set', { path: ev('settings'), value: fakeSettings() });
    await admin.call('set', { path: ev('content/emoji'), value: EMOJI });
    await admin.call('set', { path: ev('content/feud'), value: Object.fromEntries(FEUD.map((q) => [q.id, q])) });
    await admin.call('set', { path: ev('content/verse'), value: VERSE });

    // ---- check-in: 30 teams are created first, then 300 guests (10 per team) are checked in
    // by 3 staff clients at the same time, using the check-in page's addGuest and setLeader.
    const t0 = Date.now();
    const created = [];
    for (let i = 0; i < TEAMS; i++) {
      created.push((await staff[0].call('createTeam', { color: COLORS[i % COLORS.length] })).teamId);
    }
    const perTeam = GUESTS / TEAMS;
    await Promise.all(
      staff.map(async (client, ci) => {
        for (let t = ci; t < TEAMS; t += STAFF_CLIENTS) {
          let first = null;
          for (let k = 0; k < perTeam; k++) {
            const name = 'Test Guest ' + String(t * perTeam + k + 1).padStart(3, '0');
            const res = await client.call('addGuest', { name, teamId: created[t] });
            if (!first) first = res.guestId;
          }
          if (first) await client.call('setLeader', { teamId: created[t], guestId: first });
        }
      }),
    );
    timings.checkin = Date.now() - t0;

    const teamsMap = (await admin.call('get', { path: ev('teams') })) ?? {};
    const teamIds = Object.keys(teamsMap).sort((a, b) => teamsMap[a].name.localeCompare(teamsMap[b].name, undefined, { numeric: true }));
    const logAfterCheckin = (await admin.call('get', { path: ev('scoreLog') })) ?? {};
    const earlyPlaces = new Set();
    for (const id of teamIds) {
      const entry = logAfterCheckin['early-' + id];
      if (!entry) {
        failures.push('Team ' + teamsMap[id].name + ' filled up during check-in but got no early arrival entry.');
        expected[id] = 0;
        continue;
      }
      const pm = /place\s+(\d+)/i.exec(entry.reason ?? '');
      const place = pm ? Number(pm[1]) : 0;
      if (!place || place < 1 || place > TEAMS) {
        failures.push('Team ' + teamsMap[id].name + ' has invalid early arrival place: ' + entry.reason);
      } else if (earlyPlaces.has(place)) {
        failures.push('Two teams received the same early arrival place ' + place + '.');
      } else {
        earlyPlaces.add(place);
      }
      const wantPts = place <= 10 ? 5 : place <= 15 ? 3 : 1;
      if (entry.points !== wantPts) {
        failures.push('Team ' + teamsMap[id].name + ' place ' + place + ' got ' + entry.points + ' pts, expected ' + wantPts + '.');
      }
      expected[id] = entry.points;
    }
    log('Check-in done: ' + teamIds.length + ' teams (' + earlyPlaces.size + ' distinct early arrival places).');

    // ---- 30 anonymous leader clients connect.
    for (let i = 0; i < teamIds.length; i++) mk('leader-' + (i + 1), leaders);
    await Promise.all(leaders.map((d) => d.start(false)));
    await Promise.all(leaders.map((d, i) => d.call('presence', { teamId: teamIds[i] })));
    // Leader pages listen to the game state (emoji answers are saved in a transaction).
    for (const d of leaders) {
      for (const p of ['games/emoji', 'games/family-feud', 'games/verse/status']) await d.call('watch', { path: ev(p) });
    }
    await sleep(1500);

    const failures = [];

    // ---- emoji: 5 questions (T48 step-by-step flow)
    let scoringMs = 0;
    let revealMs = 0;
    const revealLatencies = [];
    const lateAttempts = [];
    for (let qi = 0; qi < EMOJI.length; qi++) {
      const q = EMOJI[qi];
      if (qi === 0) {
        const started = await hostA.call('emojiStart');
        if (!started.ok) throw new Error('emoji start failed: ' + started.message);
        const cdState = await admin.call('get', { path: ev('games/emoji') });
        if (cdState.question) failures.push('Emoji leaked question during countdown.');
        await sleep(5200);
      } else {
        const shownState = await admin.call('get', { path: ev('games/emoji') });
        if (shownState.question) failures.push('Emoji leaked question during step 2 (shown) for ' + q.id);
      }
      const opened = await hostA.call('emojiStartAnswers');
      if (!opened.ok) throw new Error('emoji startAnswers failed: ' + opened.message);
      const state = await admin.call('get', { path: ev('games/emoji') });
      const qid = state.currentQuestionId;
      if (qid !== q.id) throw new Error('emoji opened ' + qid + ', expected ' + q.id);

      // Trouble: on question 2, 5 leaders disconnect in the middle and come back.
      const dropped = qi === 1 ? [3, 9, 14, 20, 27] : [];
      for (const i of dropped) await leaders[i].call('goOffline');
      if (dropped.length) await sleep(1000);
      // Leaders answer a moment after the question opens, not in the same millisecond (see notes in the PR).
      await sleep(500);

      if (qi === 0) {
        const mine = ev('submissions/emoji/' + qid + '/' + teamIds[0]);
        const at = await admin.call('now');
        const tries = [
          [true, 'choose', { choice: 'A', at }],
          [true, 'change the choice before Submit', { choice: 'B', at: at + 1 }],
          [false, 'submit with a time in the future', { choice: 'B', at, submittedAt: at + 60000 }],
          [false, 'submit with a time before the question opened', { choice: 'B', at, submittedAt: at - 600000 }],
          [false, 'submit without a real time', { choice: 'B', at, submittedAt: 'now' }],
          [false, 'store something else with the answer', { choice: 'B', at, points: 100 }],
        ];
        for (const [ok, what, value] of tries) {
          if ((await allowed(leaders[0], mine, value)) !== ok) failures.push('A phone ' + (ok ? 'could not ' : 'could ') + what + '.');
        }
        const next = ev('submissions/emoji/' + EMOJI[1].id + '/' + teamIds[0]);
        if (await allowed(leaders[0], next, { choice: 'A', at })) failures.push('A phone could answer a question that is not open.');
      }

      // Answers: team i is correct when (i + qi) % 3 !== 0. Leaders answer from their own client.
      const answers = teamIds.map((_, i) => ((i + qi) % 3 !== 0 ? q.answer : CHOICES[(CHOICES.indexOf(q.answer) + 1) % 4]));
      // On question 3 one team (index 5) holds its answer back, to send it after the end.
      const heldBack = qi === 2 ? 5 : -1;
      const results = await Promise.all(
        leaders.map((d, i) => (dropped.includes(i) || i === heldBack ? null : d.call('emojiAnswer', { questionId: qid, teamId: teamIds[i], choice: answers[i] }))),
      );
      results.forEach((r, i) => {
        if (r !== null && r !== 'saved') notes.push('emoji ' + qid + ' team ' + i + ' answer result ' + r);
      });

      if (dropped.length) {
        for (const i of dropped) await leaders[i].call('goOnline');
        // Wait until the reconnected leaders are online again, then they answer.
        for (const i of dropped) {
          for (let tries = 0; tries < 50 && !(await leaders[i].call('connected')); tries++) await sleep(100);
        }
        for (const i of dropped) {
          const r = await leaders[i].call('emojiAnswer', { questionId: qid, teamId: teamIds[i], choice: answers[i] });
          if (r !== 'saved') notes.push('reconnected leader ' + i + ' answer result ' + r);
        }
        notes.push('5 leaders disconnected during ' + qid + ' and answered after coming back.');
      }

      // Only the first question also checks what the database refuses from a phone, tried with a plain write.
      if (qi === 0) {
        const mine = ev('submissions/emoji/' + qid + '/' + teamIds[0]);
        const saved = await admin.call('get', { path: mine });
        const other = CHOICES[(CHOICES.indexOf(answers[0]) + 1) % 4];
        for (const [what, value] of [
          ['change the choice after Submit', { choice: other, at: saved.at }],
          ['change the Submit time', { ...saved, submittedAt: saved.submittedAt - 1 }],
          ['remove the answer after Submit', null],
        ]) {
          if (await allowed(leaders[0], mine, value)) failures.push('A phone could ' + what + '.');
        }
      }

      await hostA.call('emojiLock');

      // Trouble: on question 3, one leader sends an answer after the end.
      if (qi === 2) {
        const lateIndex = 5;
        answers[lateIndex] = null; // held back, so it cannot count
        const before = await admin.call('get', { path: ev('submissions/emoji/' + qid + '/' + teamIds[lateIndex]) });
        const r = await leaders[lateIndex].call('emojiAnswer', { questionId: qid, teamId: teamIds[lateIndex], choice: q.answer });
        const after = await admin.call('get', { path: ev('submissions/emoji/' + qid + '/' + teamIds[lateIndex]) });
        lateAttempts.push({ qid, lateIndex, result: r, changed: JSON.stringify(before) !== JSON.stringify(after), before });
        notes.push('Late answer after the end of ' + qid + ': ' + r + (before ? ' (team had already answered)' : ''));
      }

      const ts = Date.now();
      let reveal;
      if (qi === 3) {
        // Trouble: 2 host devices press Reveal at the same moment.
        const both = await Promise.all([hostA.call('emojiReveal'), hostB.call('emojiReveal')]);
        reveal = both[0];
        notes.push('Two hosts revealed ' + qid + ' together: ' + both.map((b) => b.message).join(' | '));
      } else {
        reveal = await hostA.call('emojiReveal');
      }
      // Verify points visible on leaderboard and phones within 1 second of reveal
      const [logAfterEmoji, phoneGameEmoji] = await Promise.all([
        admin.call('get', { path: ev('scoreLog') }),
        leaders[0].call('get', { path: ev('games/emoji') }),
      ]);
      const took = Date.now() - ts;
      revealMs += took;
      scoringMs += took;
      revealLatencies.push({ game: 'emoji', qid, ms: took });
      if (!reveal.ok) throw new Error('emoji reveal failed: ' + reveal.message);
      if (!logAfterEmoji || !phoneGameEmoji?.question?.answer) failures.push('Emoji reveal did not propagate for ' + qid);
      if (took >= 1000) failures.push('Emoji ' + qid + ' reveal took ' + took + ' ms (>= 1000 ms).');

      teamIds.forEach((id, i) => {
        if (answers[i] !== null && answers[i] === q.answer) expected[id] += LEVEL_POINTS[q.level];
      });
      // Speed bonus from the stored Submit times: 3, 2, 1. Equal times share the higher bonus.
      const stored = (await admin.call('get', { path: ev('submissions/emoji/' + qid) })) ?? {};
      const fast = Object.entries(stored).filter(([, a]) => a.choice === q.answer && typeof a.submittedAt === 'number');
      for (const [id, a] of fast) expected[id] += SPEED_BONUS[fast.filter(([, o]) => o.submittedAt < a.submittedAt).length] ?? 0;
      // A late answer must not be stored, so it cannot add points (checked from the stored answer).
      await hostA.call('emojiNext');
    }

    // ---- Family Feud: 3 questions (10, 8 and 4 answers, T48 step-by-step flow)
    for (let qi = 0; qi < FEUD.length; qi++) {
      const q = FEUD[qi];
      if (qi === 0) {
        const start = await hostA.call('feudPress');
        if (!start.ok) throw new Error('feud start failed: ' + start.message);
        const cdState = await admin.call('get', { path: ev('games/family-feud') });
        if (cdState.questionText || cdState.boxCount || cdState.wordList) {
          failures.push('Family Feud leaked public question fields during countdown.');
        }
        await sleep(5200);
      } else {
        const shownState = await admin.call('get', { path: ev('games/family-feud') });
        if (shownState.questionText || shownState.boxCount || shownState.wordList) {
          failures.push('Family Feud leaked public question fields during step 2 (shown) for ' + q.id);
        }
      }
      const open = await hostA.call('feudPress');
      if (!open.ok) throw new Error('feud startAnswers failed: ' + open.message);
      const state = await admin.call('get', { path: ev('games/family-feud') });
      if (state.questionId !== q.id) throw new Error('feud opened ' + state.questionId + ', expected ' + q.id);
      const n = q.answers.length;
      // Team i finds the first k answers (in rank order) and leaves the other boxes blank.
      const found = teamIds.map((_, i) => (i + qi) % (n + 1));
      await Promise.all(
        leaders.map((d, i) => {
          const boxes = Array.from({ length: n }, (_, b) => (b < found[i] ? q.answers[b].text : ''));
          return d.call('feudSave', { questionId: q.id, teamId: teamIds[i], boxes });
        }),
      );
      const lock = await hostA.call('feudPress');
      if (!lock.ok) throw new Error('feud lock failed: ' + lock.message + ' state=' + JSON.stringify(await admin.call('get', { path: ev('games/family-feud') })));

      if (qi === 1) {
        // Trouble: one leader sends boxes after the end (after the lock and its 3 second grace).
        await sleep(3500);
        const path = ev('submissions/family-feud/' + q.id + '/' + teamIds[7]);
        const before = await admin.call('get', { path });
        const r = await leaders[7].call('feudSave', {
          questionId: q.id,
          teamId: teamIds[7],
          boxes: q.answers.map((a) => a.text),
        });
        const after = await admin.call('get', { path });
        lateAttempts.push({ qid: q.id, lateIndex: 7, result: r, changed: JSON.stringify(before?.boxes) !== JSON.stringify(after?.boxes) });
        notes.push('Late Family Feud answer after the end of ' + q.id + ': ' + r);
      }

      // Verify no results or points exist before the last answer is revealed.
      const subBefore = await leaders[0].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[0]) });
      if (subBefore?.result) failures.push('Family Feud wrote submission result before reveal for ' + q.id);
      if (qi === 0) {
        // Mixed-order partial reveal: rank 7 then rank 2; still no results or points written!
        const r7 = await hostA.call('feudRevealAnswer', { rank: 7 });
        const r2 = await hostA.call('feudRevealAnswer', { rank: 2 });
        if (!r7.ok || !r2.ok) throw new Error('feud mixed-order reveal failed');
        const subMid = await leaders[0].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[0]) });
        if (subMid?.result) failures.push('Family Feud wrote submission result mid-reveal for ' + q.id);
      }

      const ts = Date.now();
      let reveal;
      if (qi === 2) {
        const both = await Promise.all([hostA.call('feudPress'), hostB.call('feudPress')]);
        reveal = both.find((b) => b.ok) ?? both[0];
        notes.push('Two hosts revealed ' + q.id + ' together: ' + both.map((b) => b.message).join(' | '));
      } else {
        reveal = await hostA.call('feudPress');
      }
      // Measure time until points are visible on leaderboard (scoreLog) AND leader phones (submission.result)
      const [logAfterFeud, phoneSubAfter] = await Promise.all([
        admin.call('get', { path: ev('scoreLog') }),
        leaders[leaders.length - 1].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[teamIds.length - 1]) }),
      ]);
      const took = Date.now() - ts;
      revealMs += took;
      scoringMs += took;
      revealLatencies.push({ game: 'feud', qid: q.id, ms: took });
      if (!reveal.ok) throw new Error('feud reveal failed: ' + reveal.message);
      if (!logAfterFeud?.['feud-' + q.id + '-' + teamIds[0]] || !phoneSubAfter?.result) {
        failures.push('Family Feud final reveal did not propagate points/results for ' + q.id);
      }
      if (took >= 1000) failures.push('Family Feud ' + q.id + ' 30-team reveal took ' + took + ' ms (>= 1000 ms).');
      teamIds.forEach((id, i) => {
        let pts = 0;
        for (let b = 0; b < found[i]; b++) pts += RANK_POINTS[b];
        expected[id] += pts;
      });
      await hostA.call('feudPress'); // Next
    }

    // ---- scrambled verse (T48 5-second countdown)
    await hostA.call('verseStart');
    const earlyVerse = await leaders[0].call('verseSubmit', {
      teamId: teamIds[0],
      reference: VERSE.reference,
      text: VERSE.text,
    });
    if (earlyVerse?.ok) failures.push('Scrambled verse accepted a submission during the 5-second countdown.');
    await sleep(5200); // wait for countdown to finish and open on phones
    const verseResults = await Promise.all(
      leaders.map((d, i) =>
        d.call('verseSubmit', {
          teamId: teamIds[i],
          reference: i % 4 === 3 ? 'Test 9:9' : VERSE.reference,
          text: i % 4 === 3 ? 'fake wrong words' : VERSE.text,
        }),
      ),
    );
    await hostA.call('verseStatus', { status: 'closed' });
    // What each leader's submit call said (only a note: the check below counts what is stored).
    verseErrors = verseResults.map((r, i) => ({ i, r })).filter((x) => !x.r || !x.r.ok);
    if (verseErrors.length) notes.push('verse submit calls not ok: ' + verseErrors.length + ' of ' + TEAMS + ' ' + JSON.stringify(verseErrors.slice(0, 3)));
    // Stored verse submissions, read straight from the database (not from what submitVerse returned).
    const storedVerse = flattenVerse((await adminGet(ports.dbPort, ev('submissions/verse'))) ?? {});
    verseSaved = Object.keys(storedVerse).length;
    const storedByTeam = {};
    for (const [id, sub] of Object.entries(storedVerse)) {
      if (!storedByTeam[sub.teamId]) storedByTeam[sub.teamId] = [];
      storedByTeam[sub.teamId].push({ id, ...sub });
    }
    let approved = 0;
    let intended = 0; // approvals the script means to make, in team order
    const ts = Date.now();
    for (let i = 0; i < teamIds.length; i++) {
      const teamId = teamIds[i];
      const teamName = teamsMap[teamId]?.name ?? teamId;
      const mine = (storedByTeam[teamId] ?? []).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
      const wantsReject = i % 4 === 3;
      // Expected points for every submission the script means to approve, whether or not the approval works.
      let pts = 0;
      if (!wantsReject) {
        pts = intended === 0 ? 10 : 5;
        intended++;
        expected[teamId] += pts;
      }
      if (!mine.length) {
        verseProblems.push('Verse submission of team ' + teamName + ' is missing from the database' + (wantsReject ? '.' : ', so it cannot be approved.'));
        continue;
      }
      const sub = mine[0];
      if (wantsReject) {
        const res = await hostA.call('verseReject', { submissionId: sub.id });
        if (!res || !res.ok) verseProblems.push('Verse rejection failed for team ' + teamName + ': ' + ((res && res.error) || JSON.stringify(res)));
        continue;
      }
      const res = await hostA.call('verseApprove', { submissionId: sub.id, points: pts });
      if (res && res.ok) approved++;
      else verseProblems.push('Verse approval failed for team ' + teamName + ': ' + ((res && res.error) || JSON.stringify(res)));
    }
    scoringMs += Date.now() - ts;
    notes.push('Verse: ' + approved + ' approved.');
    notes.push('30-team reveal latencies (ms): ' + revealLatencies.map((x) => x.game + ':' + x.qid + '=' + x.ms + 'ms').join(', '));

    // ---- winners
    const prep = await hostA.call('winnersPrepare');
    if (!prep.ok) throw new Error('winners prepare failed: ' + prep.message);
    for (let i = 0; i < 4; i++) await hostA.call('winnersNext');

    // ---- checks
    if (verseSaved !== TEAMS) failures.push('Verse submissions missing or extra: ' + verseSaved + ' of ' + TEAMS + ' verse submissions are stored' + (verseErrors.length ? ' (submit calls not ok: ' + JSON.stringify(verseErrors) + ')' : '') + '.');
    for (const p of verseProblems) failures.push(p);
    const guests = (await adminGet(ports.dbPort, ev('guests'))) ?? {};
    const teams = (await adminGet(ports.dbPort, ev('teams'))) ?? {};
    const scoreLog = (await adminGet(ports.dbPort, ev('scoreLog'))) ?? {};
    const frozen = (await adminGet(ports.dbPort, ev('content/winners'))) ?? null;

    const guestEntries = Object.entries(guests).filter(([, x]) => x);
    if (guestEntries.length !== GUESTS) failures.push('Expected ' + GUESTS + ' guests, found ' + guestEntries.length + '.');
    const names = new Set();
    for (const [gid, x] of guestEntries) {
      if (!x.teamId || !teams[x.teamId]) failures.push('Guest ' + gid + ' is not on an existing team.');
      if (names.has(x.fullName)) failures.push('Guest name ' + x.fullName + ' is checked in twice.');
      names.add(x.fullName);
    }

    const teamEntries = Object.entries(teams).filter(([, t]) => t);
    if (teamEntries.length !== TEAMS) failures.push('Expected ' + TEAMS + ' teams, found ' + teamEntries.length + '.');
    const teamNames = new Map();
    const codes = new Map();
    for (const [id, t] of teamEntries) {
      if (teamNames.has(t.name)) failures.push('Teams ' + teamNames.get(t.name) + ' and ' + id + ' share the name ' + t.name + '.');
      teamNames.set(t.name, id);
      if (codes.has(t.code)) failures.push('Teams ' + codes.get(t.code) + ' and ' + id + ' share the code ' + t.code + '.');
      codes.set(t.code, id);
    }

    // Totals from the score log (entries not undone), as the app computes them.
    const entries = Object.entries(scoreLog).filter(([, e]) => e);
    const totals = {};
    for (const [, e] of entries) {
      if (e.undone) continue;
      totals[e.teamId] = (totals[e.teamId] ?? 0) + (Number(e.points) || 0);
    }
    for (const [id, t] of teamEntries) {
      const got = totals[id] ?? 0;
      if (got !== expected[id]) {
        failures.push('Team ' + t.name + ' has ' + got + ' points, expected ' + expected[id] + '.');
      }
    }

    // No team scored twice for the same question.
    const perTeamQuestion = new Map();
    for (const [eid, e] of entries) {
      if (e.undone || e.undoOf) continue;
      let key = null;
      const m = /\[emoji:([^\]]+)\]|\[feud:([^\]]+)\]/.exec(e.reason ?? '');
      if (m) key = (m[1] ? 'emoji:' + m[1] : 'feud:' + m[2]) + (/-speed$/.test(e.activityId ?? '') ? ' speed bonus' : '');
      else if (typeof e.reason === 'string' && e.reason.startsWith('Scrambled verse') && !/wrong order/.test(e.reason)) key = 'verse';
      else if (e.activityId === 'early-arrival') key = 'early-arrival';
      if (!key) continue;
      const k = e.teamId + '|' + key;
      if (!perTeamQuestion.has(k)) perTeamQuestion.set(k, []);
      perTeamQuestion.get(k).push(eid);
    }
    for (const [k, ids] of perTeamQuestion) {
      if (ids.length > 1) {
        const [teamId, key] = k.split('|');
        failures.push('Team ' + (teams[teamId]?.name ?? teamId) + ' is scored ' + ids.length + ' times for ' + key + '.');
      }
    }

    // Late answers must not have been stored.
    for (const l of lateAttempts) if (l.changed) failures.push('A late answer after the end of ' + l.qid + ' was stored.');

    // Winners match the totals: same teams in the same rank order, same points.
    const live = teamEntries
      .map(([id, t]) => ({ id, name: t.name, total: totals[id] ?? 0 }))
      .filter((t) => t.total > 0)
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
    let lastTotal;
    let lastRank = 0;
    live.forEach((t, i) => {
      t.rank = t.total === lastTotal ? lastRank : i + 1;
      lastTotal = t.total;
      lastRank = t.rank;
    });
    const frozenTeams = frozen && frozen.teams ? (Array.isArray(frozen.teams) ? frozen.teams.filter(Boolean) : Object.values(frozen.teams)) : [];
    if (frozenTeams.length !== live.length) failures.push('Winners list has ' + frozenTeams.length + ' teams, totals give ' + live.length + '.');
    live.forEach((t, i) => {
      const f = frozenTeams[i];
      if (!f || f.teamId !== t.id || f.points !== t.total || f.rank !== t.rank) {
        failures.push('Winner place ' + (i + 1) + ' is ' + (f ? f.name + ' (' + f.points + ', rank ' + f.rank + ')' : 'missing') + ', totals give ' + t.name + ' (' + t.total + ', rank ' + t.rank + ').');
      }
    });

    return { failures, notes, timings: { ...timings, scoring: scoringMs, reveal: revealMs }, teamCount: teamEntries.length, guestCount: guestEntries.length };
  } finally {
    for (const d of all) d.stop();
  }
}

async function main() {
  const started = Date.now();
  let emu;
  try {
    emu = await startEmulators();
    await createStaffUser(emu.authPort);
    const result = await runNight(emu);
    const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
    log('');
    log('Night summary (' + result.teamCount + ' teams, ' + result.guestCount + ' guests)');
    log('  check-in: ' + secs(result.timings.checkin ?? 0));
    log('  scoring:  ' + secs(result.timings.scoring ?? 0));
    log('  reveal:   ' + secs(result.timings.reveal ?? 0));
    log('  total:    ' + secs(Date.now() - started));
    for (const n of result.notes) log('  note: ' + n);
    if (result.failures.length) {
      log('');
      log('FAILED checks:');
      for (const f of result.failures) log('  - ' + f);
      return 1;
    }
    log('All checks passed: every guest on one team, team names and codes unique, totals as expected, no team scored twice, winners match the totals.');
    return 0;
  } catch (e) {
    console.error('Night run error: ' + (e && e.stack ? e.stack : e));
    return 1;
  } finally {
    await stopEmulators();
  }
}

// Ctrl-C or a kill signal: stop the emulator and remove its temp folder before leaving.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(signal, () => {
    console.error('\n' + signal + ': stopping the emulators.');
    const done = () => process.exit(code);
    stopEmulators().then(done, done);
    setTimeout(done, 15_000).unref();
  });
}
// Last resort on any exit: kill a still running emulator and remove the temp folder.
process.on('exit', () => {
  killEmulator('SIGKILL');
  removeEmuDir();
});

process.exitCode = await main();
process.exit(process.exitCode);
