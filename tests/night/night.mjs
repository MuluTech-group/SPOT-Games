#!/usr/bin/env node
/**
 * npm run test:night  (T39, #76; the complete new night: T64, #138)
 *
 * Starts the Firebase Realtime Database and Auth emulators (via the firebase-tools dev
 * dependency) with the repo's database.rules.json and a demo- project id, then plays a whole
 * night with the new rules, with 30 teams through the app's own functions and FirebaseDb:
 *   30 teams created by two check-in devices at the same time, packets drawn at random,
 *   early arrival by the order teams fill up, with two teams that never fill up,
 *   Unscramble the verse with correct, wrong, edited and missing answers, the practice question,
 *   15 emoji questions (one extreme), 10 Family Feud questions with Comeback on, then a tie of 2 teams
 *   for place 1 and of 3 teams for place 3, the bonus round that breaks both, and the winners.
 * Trouble included: leaders disconnect in the middle of a question and come back, 2 host devices
 * press the same button at the same moment, and leaders send an answer after the end.
 * The expected points of every team, column by column, are worked out in this file from the
 * answers the test itself chose, separately from the app's scoring code. At the end it compares
 * every column and every total, and checks guests, team names and codes, double scoring and the winners.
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
const STAFF_CLIENTS = 2; // two check-in devices
const TEAM_SIZE = 10;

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

// The new point values and timers (T54), written out here and not read from the app.
const NEW_POINTS = {
  emoji: { easy: 2, medium: 3, hard: 5, extreme: 7, riddle: 3, orthodox: 3 },
  verseCorrect: 10,
  verseClose: 7,
  verseTried: 2,
  feudRanks: [20, 16, 14, 12, 10, 8, 6, 4, 2, 1],
  speedBonus: [3, 2, 1],
  early: { firstTeams: 10, firstPoints: 5, nextTeams: 5, nextPoints: 3, restPoints: 1, notFull: 1 },
  timers: { emoji: 30, extreme: 60, feud: 200 },
};
const LEVEL_POINTS = NEW_POINTS.emoji;
const SPEED_BONUS = NEW_POINTS.speedBonus;
const RANK_POINTS = NEW_POINTS.feudRanks;

function earlyPointsForPlace(place) {
  const e = NEW_POINTS.early;
  if (place <= e.firstTeams) return e.firstPoints;
  if (place <= e.firstTeams + e.nextTeams) return e.nextPoints;
  return e.restPoints;
}

function fakeSettings() {
  return {
    name: 'Night test event',
    staffPinHash: '',
    teamColors: COLORS,
    teamSize: TEAM_SIZE,
    packetCount: 30,
    comebackQuestions: true,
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
            { id: 'emoji-riddle', name: 'Emoji puzzle riddle', points: 3 },
            { id: 'emoji-orthodox', name: 'Emoji puzzle orthodox', points: 3 },
            { id: 'verse-correct', name: 'Unscramble the verse correct', points: 10 },
            { id: 'verse-close', name: 'Unscramble the verse close', points: 7 },
            { id: 'verse-tried', name: 'Unscramble the verse tried', points: 2 },
          ],
        },
      ],
    },
    timers: {
      timers: [
        { id: 'emoji', name: 'Emoji puzzle', seconds: 30 },
        { id: 'emoji-extreme', name: 'Emoji puzzle extreme', seconds: 60 },
        { id: 'family-feud', name: 'Family Feud', seconds: NEW_POINTS.timers.feud },
        { id: 'bonus', name: 'Bonus round', seconds: BONUS_SECONDS },
      ],
    },
    feudRankPoints: [...RANK_POINTS],
    speedBonus: [...SPEED_BONUS],
    earlyArrival: { firstTeams: 10, firstPoints: 5, nextTeams: 5, nextPoints: 3, restPoints: 1 },
  };
}

const CHOICES = ['A', 'B', 'C', 'D'];
// 15 fake emoji questions, one of them extreme.
const EMOJI_LEVELS = ['easy', 'medium', 'hard', 'easy', 'medium', 'hard', 'riddle', 'extreme', 'easy', 'orthodox', 'medium', 'hard', 'easy', 'medium', 'hard'];
const EMOJI = EMOJI_LEVELS.map((level, i) => ({
  id: 'night-emoji-' + (i + 1),
  level,
  emojis: String(i + 1),
  options: { A: 'Fake option A' + i, B: 'Fake option B' + i, C: 'Fake option C' + i, D: 'Fake option D' + i },
  answer: CHOICES[i % 4],
  reference: 'Fake ' + (i + 1) + ':1',
  selected: true,
}));

// 10 fake Family Feud questions with 4 to 10 answers.
const FEUD = [10, 8, 6, 4, 9, 7, 5, 10, 8, 6].map((n, qi) => ({
  id: 'night-feud-' + (qi + 1),
  text: 'Fake feud question ' + (qi + 1),
  order: qi + 1,
  ready: true,
  multiplier: 1,
  wordList: null,
  answers: Array.from({ length: n }, (_, i) => ({ text: 'fakeanswer' + (qi + 1) + 'x' + (i + 1), aliases: [] })),
  offBoard: [],
}));
const COMEBACK_LAST = 3;

// 20 fake bonus questions. The round is shorter than the real 60 seconds, to keep this run short.
const BONUS_SECONDS = 12;
const BONUS = Array.from({ length: 20 }, (_, i) => ({
  id: 'night-bonus-' + (i + 1),
  question: 'Fake bonus question ' + (i + 1),
  choices: { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' },
  answer: CHOICES[i % 4],
}));

// 10 fake verses. The packets go around the list, so packet 11 has verse 1 again.
const VERSES = Array.from({ length: 10 }, (_, i) => ({
  number: i + 1,
  book: 'Ruth',
  chapter: 1,
  verse: i + 1,
  text: 'fake verse words for the night test only number' + 'abcdefghij'[i].repeat(3),
}));

/** Small seeded random generator, so packets and draws are random but a run can be repeated. */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------- expected scores (worked out here, not by the app)

const COLUMNS = ['early-arrival', 'verse', 'emoji', 'family-feud', 'other'];

/** Column of a score log entry, decided here from its activity id. */
function columnOf(activityId) {
  const id = typeof activityId === 'string' ? activityId : '';
  if (id === 'early-arrival') return 'early-arrival';
  if (id.startsWith('verse-')) return 'verse';
  if (id === 'emoji' || id.startsWith('emoji-')) return 'emoji';
  if (id === 'family-feud' || id.startsWith('family-feud-')) return 'family-feud';
  return 'other';
}

function emptyRow() {
  return { 'early-arrival': 0, verse: 0, emoji: 0, 'family-feud': 0, other: 0, total: 0 };
}

/** Speed bonus for each team: 3, 2, 1 for the first three by Submit time; equal times share the higher bonus. */
function speedBonusFor(times) {
  const out = {};
  for (const t of times) {
    const ahead = times.filter((o) => o.at < t.at).length;
    out[t.id] = SPEED_BONUS[ahead] ?? 0;
  }
  return out;
}

/** Leaderboard ranks: highest total first, ties share a rank. */
function ranksOf(ids, totals, names) {
  const list = ids.map((id) => ({ id, total: totals[id] ?? 0, name: names[id] ?? id }));
  list.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, undefined, { numeric: true }) || a.id.localeCompare(b.id));
  const ranks = {};
  let lastTotal;
  let lastRank = 0;
  list.forEach((t, i) => {
    ranks[t.id] = t.total === lastTotal ? lastRank : i + 1;
    lastTotal = t.total;
    lastRank = ranks[t.id];
  });
  return ranks;
}

// ---------------------------------------------------------------- the night

const ev = (sub) => 'events/' + EVENT_ID + (sub ? '/' + sub : '');

async function runNight(ports) {
  const timings = {};
  const notes = [];
  const failures = [];
  const staff = [];
  const hosts = [];
  const leaders = [];
  const all = [];
  const random = seededRandom(Number(process.env.NIGHT_SEED) || Date.now() % 2147483647);
  const mk = (name, list) => {
    const d = new Device(name, ports);
    list.push(d);
    all.push(d);
    return d;
  };
  try {
    for (let i = 0; i < STAFF_CLIENTS; i++) mk('checkin-' + (i + 1), staff);
    const hostA = mk('host-A', hosts);
    const hostB = mk('host-B', hosts);
    await Promise.all(staff.map((d) => d.start(true)));
    await Promise.all(hosts.map((d) => d.start(true)));
    // Host pages listen to the game state and the score log while they are open.
    for (const h of hosts) {
      for (const p of ['games/emoji', 'games/family-feud', 'games/verse', 'scoreLog', 'teams', 'guests', 'submissions/verse', 'content/emoji', 'content/feud']) await h.call('watch', { path: ev(p) });
    }
    const admin = staff[0];

    // The shared 2-second step cooldown (#151): a main-button press on any host device is refused
    // while the last saved step change is less than STEP_COOLDOWN_MS old. A real host waits for the
    // button to be enabled again, so before every host step press the script waits until the cooldown
    // since the saved stepChangedAt is over, measured on the server clock. It presses once, never retries.
    const STEP_COOLDOWN_MS = 2000; // same value as in feudData.ts and emojiData.ts
    const COOLDOWN_MARGIN_MS = 150; // small margin for the time a press takes to reach the server
    async function waitForStepCooldown(game) {
      const path = ev(game === 'feud' ? 'games/family-feud/stepChangedAt' : 'games/emoji/stepChangedAt');
      for (let tries = 0; tries < 100; tries++) {
        const changedAt = await admin.call('get', { path });
        if (typeof changedAt !== 'number') return;
        const left = changedAt + STEP_COOLDOWN_MS + COOLDOWN_MARGIN_MS - (await admin.call('now'));
        if (left <= 0) return;
        await sleep(left);
      }
      throw new Error('The ' + game + ' step cooldown did not end.');
    }

    // Settings and fake content (staff only). Comeback is on for the whole night.
    await admin.call('set', { path: ev('settings'), value: fakeSettings() });
    await admin.call('set', { path: ev('content/emoji'), value: EMOJI });
    await admin.call('set', { path: ev('content/feud'), value: Object.fromEntries(FEUD.map((q) => [q.id, q])) });
    await admin.call('set', { path: ev('content/verse'), value: VERSES });
    await admin.call('set', { path: ev('wordLists/verse'), value: { label: 'Bible words', words: ['fake', 'verse', 'words'] } });

    // Expected columns per team, filled in as the night is played.
    const expected = {};
    const add = (id, column, points) => {
      expected[id][column] += points;
      expected[id].total += points;
    };

    // ---- check-in: 30 teams created by two check-in devices at the same time
    const t0 = Date.now();
    const made = await Promise.all(
      staff.map(async (client, ci) => {
        const ids = [];
        for (let i = ci; i < TEAMS; i += STAFF_CLIENTS) {
          ids.push((await client.call('createTeam', { color: COLORS[i % COLORS.length] })).teamId);
        }
        return ids;
      }),
    );
    const createdIds = made.flat();
    let teamsMap = (await admin.call('get', { path: ev('teams') })) ?? {};
    const numbers = createdIds.map((id) => teamsMap[id]?.teamNumber).sort((a, b) => a - b);
    if (createdIds.length !== TEAMS || numbers.some((n, i) => n !== i + 1)) {
      failures.push('Two check-in devices did not give team numbers 1 to ' + TEAMS + ': ' + numbers.join(','));
    }
    // Teams in team number order.
    const teamIds = [...createdIds].sort((a, b) => (teamsMap[a].teamNumber ?? 0) - (teamsMap[b].teamNumber ?? 0));
    for (const id of teamIds) expected[id] = emptyRow();
    const names = Object.fromEntries(teamIds.map((id) => [id, teamsMap[id].name]));

    // Guests: every team gets a leader. Two teams (drawn at random) never fill up.
    const notFull = new Set(shuffled(teamIds, random).slice(0, 2));
    let guestCountWanted = 0;
    // Guests arrive in a random order of teams. Each team is filled by one check-in device, and the
    // devices take turns, so the order in which teams fill up is the order below.
    const arrival = shuffled(teamIds, random);
    const fillOrderExpected = [];
    for (let a = 0; a < arrival.length; a++) {
      const teamId = arrival[a];
      const t = teamIds.indexOf(teamId);
      const client = staff[a % STAFF_CLIENTS];
      const size = notFull.has(teamId) ? TEAM_SIZE - 4 : TEAM_SIZE;
      let first = null;
      for (let k = 0; k < size; k++) {
        const name = 'Test Guest ' + String(t * TEAM_SIZE + k + 1).padStart(3, '0');
        const res = await client.call('addGuest', { name, teamId });
        if (!first) first = res.guestId;
      }
      if (first) await client.call('setLeader', { teamId, guestId: first });
      if (!notFull.has(teamId)) fillOrderExpected.push(teamId);
    }
    for (const id of teamIds) guestCountWanted += notFull.has(id) ? TEAM_SIZE - 4 : TEAM_SIZE;

    // Early arrival places follow the order in which the full teams filled up. The order is read
    // from the time saved with each early arrival entry, and the points are worked out here.
    const logAfterCheckin = (await adminGet(ports.dbPort, ev('scoreLog'))) ?? {};
    const fullTeams = teamIds.filter((id) => !notFull.has(id));
    const placeOf = {};
    fillOrderExpected.forEach((id, i) => {
      placeOf[id] = i + 1;
    });
    for (const id of teamIds) {
      const entry = logAfterCheckin['early-' + id];
      if (notFull.has(id)) {
        if (entry) failures.push('Team ' + names[id] + ' never filled up but got early arrival points at check-in.');
        continue;
      }
      if (!entry) {
        failures.push('Team ' + names[id] + ' filled up during check-in but got no early arrival entry.');
        continue;
      }
      add(id, 'early-arrival', earlyPointsForPlace(placeOf[id]));
    }
    // Places in the saved reasons must be 1 to 28, each once.
    const savedPlaces = fullTeams.map((id) => {
      const m = /place\s+(\d+)/i.exec(logAfterCheckin['early-' + id]?.reason ?? '');
      return m ? Number(m[1]) : 0;
    });
    const placeSet = new Set(savedPlaces);
    if (placeSet.size !== fullTeams.length || Math.min(...savedPlaces) !== 1 || Math.max(...savedPlaces) !== fullTeams.length) {
      failures.push('Early arrival places of the full teams are not 1 to ' + fullTeams.length + ': ' + savedPlaces.join(','));
    }
    for (const id of fullTeams) {
      const m = /place\s+(\d+)/i.exec(logAfterCheckin['early-' + id]?.reason ?? '');
      if (m && Number(m[1]) !== placeOf[id]) failures.push('Team ' + names[id] + ' has place ' + m[1] + ' but filled up at place ' + placeOf[id] + '.');
    }

    // Packets drawn at random: each leader draws a sealed packet, so the numbers are shuffled.
    const packets = shuffled(Array.from({ length: TEAMS }, (_, i) => i + 1), random);
    const packetOf = {};
    for (let i = 0; i < teamIds.length; i++) {
      packetOf[teamIds[i]] = packets[i];
      await staff[i % STAFF_CLIENTS].call('setPacket', { teamId: teamIds[i], packet: packets[i] });
    }
    teamsMap = (await admin.call('get', { path: ev('teams') })) ?? {};
    const storedPackets = teamIds.map((id) => teamsMap[id]?.packetNumber);
    if (new Set(storedPackets).size !== TEAMS || storedPackets.some((p) => !(p >= 1 && p <= TEAMS))) {
      failures.push('Packet numbers are not 1 to ' + TEAMS + ', each once: ' + storedPackets.join(','));
    }
    timings.checkin = Date.now() - t0;
    log('Check-in done: ' + teamIds.length + ' teams from ' + STAFF_CLIENTS + ' check-in devices, ' + fullTeams.length + ' filled up, ' + notFull.size + ' never full, packets drawn at random.');

    // ---- 30 anonymous leader clients connect.
    for (let i = 0; i < teamIds.length; i++) mk('leader-' + (i + 1), leaders);
    await Promise.all(leaders.map((d) => d.start(false)));
    await Promise.all(leaders.map((d, i) => d.call('presence', { teamId: teamIds[i] })));
    for (const d of leaders) {
      for (const p of ['games/emoji', 'games/family-feud', 'games/verse/status']) await d.call('watch', { path: ev(p) });
    }
    await sleep(1500);

    // ---- verse: open early in the evening, one packet per team
    const verseOf = (i) => VERSES[(packetOf[teamIds[i]] - 1) % VERSES.length];
    const verseAnswer = (i, offset) => {
      const { book, chapter, verse } = verseOf(i);
      return { book, chapter, verse: verse + offset };
    };
    // edited-right: wrong, then correct. edited-wrong: correct, then wrong.
    const verseKind = (i) => ['correct', 'wrong', 'edited-right', 'edited-wrong', 'missing', 'close'][i % 6];
    const verseExpected = (i) => {
      const k = verseKind(i);
      if (k === 'missing') return 0;
      if (k === 'wrong' || k === 'edited-wrong') return NEW_POINTS.verseTried;
      if (k === 'close') return NEW_POINTS.verseClose;
      return NEW_POINTS.verseCorrect;
    };
    const verseMine = ev('submissions/verse/' + teamIds[0]);
    const storedVerse = { ...verseAnswer(0, 0), text: 'Fake reference', at: await admin.call('now') };
    if (await allowed(leaders[0], verseMine, storedVerse)) failures.push('A phone could answer the verse before it opened.');
    await hostA.call('verseOpen');
    for (const [ok, what, value] of [
      [true, 'submit the verse', storedVerse],
      [true, 'replace its answer', { ...storedVerse, verse: 2 }],
      [false, 'store something else with the verse', { ...storedVerse, correct: true }],
      [false, 'submit a verse without a text', { ...storedVerse, text: '' }],
      [false, 'delete its answer', null],
    ]) {
      if ((await allowed(leaders[0], verseMine, value)) !== ok) failures.push('A phone ' + (ok ? 'could not ' : 'could ') + what + '.');
    }
    for (const path of ['content/verse', 'submissions/verse', 'games/verse', 'games/verse/scored']) {
      if (await leaders[0].call('get', { path: ev(path) }).then(() => true, () => false)) failures.push('A phone could read ' + path + '.');
    }
    // First round of submits.
    await Promise.all(
      leaders.map((d, i) => {
        const k = verseKind(i);
        if (k === 'missing') return null;
        const offset = k === 'wrong' || k === 'edited-right' ? 10 : k === 'close' ? 5 : 0;
        return d.call('verseSubmit', { teamId: teamIds[i], answer: verseAnswer(i, offset) });
      }),
    );
    // Edited answers: the second Submit replaces the first.
    const edited = await Promise.all(
      leaders.map((d, i) => {
        const k = verseKind(i);
        if (k === 'edited-right') return d.call('verseSubmit', { teamId: teamIds[i], answer: verseAnswer(i, 0) });
        if (k === 'edited-wrong') return d.call('verseSubmit', { teamId: teamIds[i], answer: verseAnswer(i, 10) });
        return null;
      }),
    );
    edited.forEach((r, i) => {
      if (r && !r.ok) failures.push('The edited verse of team ' + (i + 1) + ' was refused: ' + r.error);
    });
    const verseBefore = Object.values((await adminGet(ports.dbPort, ev('scoreLog'))) ?? {}).filter((e) => e && /^verse-/.test(e.activityId ?? ''));
    if (verseBefore.length > 0) failures.push('The verse gave points before Game 1.');
    teamIds.forEach((id, i) => add(id, 'verse', verseExpected(i)));

    // ---- the practice question (no points, does not lock the verse, does not close early arrival)
    await waitForStepCooldown('emoji');
    const practice = await hostA.call('emojiStartPractice');
    if (!practice.ok) throw new Error('practice start failed: ' + practice.message);
    await sleep(5200);
    await waitForStepCooldown('emoji');
    // #247: after the countdown the practice question opens by itself (done by the host page).
    const practiceOpen = await hostA.call('emojiOpenAfterCountdown');
    if (!practiceOpen.ok) throw new Error('practice openAfterCountdown failed: ' + practiceOpen.message);
    await sleep(300);
    await Promise.all(leaders.map((d, i) => d.call('emojiAnswer', { questionId: 'practice', teamId: teamIds[i], choice: i % 2 ? 'B' : 'A' })));
    await waitForStepCooldown('emoji');
    await hostA.call('emojiLock');
    await waitForStepCooldown('emoji');
    const practiceReveal = await hostA.call('emojiReveal');
    if (!practiceReveal.ok) throw new Error('practice reveal failed: ' + practiceReveal.message);
    await waitForStepCooldown('emoji');
    const practiceEnd = await hostA.call('emojiEndPractice');
    if (!practiceEnd.ok) notes.push('End practice: ' + practiceEnd.message);
    const verseAfterPractice = await admin.call('get', { path: ev('games/verse/status') });
    if (verseAfterPractice !== 'open') failures.push('The practice question changed the verse (status ' + verseAfterPractice + ').');
    const logAfterPractice = (await adminGet(ports.dbPort, ev('scoreLog'))) ?? {};
    if (Object.keys(logAfterPractice).length !== Object.keys(logAfterCheckin).length) failures.push('The practice question changed the score log.');
    if ((await admin.call('get', { path: ev('earlyArrival/closedAt') })) != null) failures.push('The practice question closed early arrival.');
    notes.push('Practice question played: no points, verse still open, early arrival still open.');

    // ---- emoji: 15 questions, one extreme
    let scoringMs = 0;
    let revealMs = 0;
    const revealLatencies = [];
    const lateAttempts = [];
    const tScore = Date.now();
    for (let qi = 0; qi < EMOJI.length; qi++) {
      const q = EMOJI[qi];
      if (qi === 0) {
        // Two host devices press Start at the same moment: one wins, and the verse locks and scores once.
        await waitForStepCooldown('emoji');
        const starts = await Promise.all([hostA.call('emojiStart'), hostB.call('emojiStart')]);
        const started = starts.filter((r) => r.ok);
        if (started.length !== 1) throw new Error('emoji start: ' + starts.map((r) => r.message).join(' / '));
        const right = teamIds.filter((_, i) => verseExpected(i) === NEW_POINTS.verseCorrect).length;
        if (!started[0].message.includes(right + ' of ' + (TEAMS - teamIds.filter((_, i) => verseKind(i) === 'missing').length) + ' answers correct')) {
          failures.push('Verse scoring said: ' + started[0].message);
        }
        if (await allowed(leaders[0], verseMine, storedVerse)) failures.push('A phone could change the verse after Game 1 started.');
        // The host corrects one team, and changes their mind.
        const wrongIndex = teamIds.findIndex((_, i) => verseKind(i) === 'wrong');
        for (const correct of [true, false, null]) await hostB.call('verseOverrule', { teamId: teamIds[wrongIndex], correct });
        // The two teams that never filled up get 1 point now.
        const logNow = (await adminGet(ports.dbPort, ev('scoreLog'))) ?? {};
        for (const id of notFull) {
          const entry = logNow['early-' + id];
          if (!entry) failures.push('Team ' + names[id] + ' never filled up and got no point when Game 1 started.');
          add(id, 'early-arrival', NEW_POINTS.early.notFull);
        }
        const cdState = await admin.call('get', { path: ev('games/emoji') });
        if (cdState.question) failures.push('Emoji leaked question during countdown.');
        await sleep(5200);
        await waitForStepCooldown('emoji');
        // #247: after the countdown the first question opens by itself (done by the host page).
        const opened = await hostA.call('emojiOpenAfterCountdown');
        if (!opened.ok) throw new Error('emoji openAfterCountdown failed: ' + opened.message);
      } else {
        // #247: "Next question" opened this question at once, with no "shown" step.
        const nextState = await admin.call('get', { path: ev('games/emoji') });
        if (nextState.status !== 'open') failures.push('Emoji ' + q.id + ' was not open right after Next question.');
      }
      const state = await admin.call('get', { path: ev('games/emoji') });
      const qid = state.currentQuestionId;
      if (qid !== q.id) throw new Error('emoji opened ' + qid + ', expected ' + q.id);
      if (q.level === 'extreme' && state.endsAt && state.opensAt && Math.round((state.endsAt - state.opensAt) / 1000) !== NEW_POINTS.timers.extreme) {
        failures.push('The extreme question did not run ' + NEW_POINTS.timers.extreme + ' seconds.');
      }
      if (q.level !== 'extreme' && state.endsAt && state.opensAt && Math.round((state.endsAt - state.opensAt) / 1000) !== NEW_POINTS.timers.emoji) {
        failures.push('Emoji ' + qid + ' did not run ' + NEW_POINTS.timers.emoji + ' seconds.');
      }

      // Trouble: on questions 2 and 9, 5 leaders disconnect in the middle and come back.
      const dropped = qi === 1 || qi === 8 ? [3, 9, 14, 20, 27] : [];
      for (const i of dropped) await leaders[i].call('goOffline');
      if (dropped.length) await sleep(1000);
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

      // Answers: team i is correct when (i + qi) % 3 !== 0.
      // Every seventh team only chooses and never presses Submit; every eleventh team answers nothing.
      const answers = teamIds.map((_, i) => ((i + qi) % 3 !== 0 ? q.answer : CHOICES[(CHOICES.indexOf(q.answer) + 1) % 4]));
      const silent = (i) => (i + qi) % 11 === 0;
      const noSubmit = (i) => !silent(i) && (i + qi) % 7 === 0;
      const heldBack = qi === 2 ? 5 : -1;
      const results = await Promise.all(
        leaders.map((d, i) => {
          if (dropped.includes(i) || i === heldBack || silent(i)) return null;
          return d.call(noSubmit(i) ? 'emojiChoose' : 'emojiAnswer', { questionId: qid, teamId: teamIds[i], choice: answers[i] });
        }),
      );
      results.forEach((r, i) => {
        if (r !== null && r !== 'saved') notes.push('emoji ' + qid + ' team ' + i + ' answer result ' + r);
      });

      if (dropped.length) {
        for (const i of dropped) await leaders[i].call('goOnline');
        for (const i of dropped) {
          for (let tries = 0; tries < 50 && !(await leaders[i].call('connected')); tries++) await sleep(100);
        }
        for (const i of dropped) {
          if (silent(i)) continue;
          const r = await leaders[i].call(noSubmit(i) ? 'emojiChoose' : 'emojiAnswer', { questionId: qid, teamId: teamIds[i], choice: answers[i] });
          if (r !== 'saved') notes.push('reconnected leader ' + i + ' answer result ' + r);
        }
        notes.push('5 leaders disconnected during ' + qid + ' and answered after coming back.');
      }

      if (qi === 0) {
        const mine = ev('submissions/emoji/' + qid + '/' + teamIds[0]);
        const saved = await admin.call('get', { path: mine });
        const other = CHOICES[(CHOICES.indexOf(answers[0]) + 1) % 4];
        if (saved?.submittedAt != null) {
          for (const [what, value] of [
            ['change the choice after Submit', { choice: other, at: saved.at }],
            ['change the Submit time', { ...saved, submittedAt: saved.submittedAt - 1 }],
            ['remove the answer after Submit', null],
          ]) {
            if (await allowed(leaders[0], mine, value)) failures.push('A phone could ' + what + '.');
          }
        }
      }

      await waitForStepCooldown('emoji');
      await hostA.call('emojiLock');

      // Trouble: on question 3, one leader sends an answer after the end.
      if (qi === 2) {
        const lateIndex = 5;
        answers[lateIndex] = null;
        const before = await admin.call('get', { path: ev('submissions/emoji/' + qid + '/' + teamIds[lateIndex]) });
        const r = await leaders[lateIndex].call('emojiAnswer', { questionId: qid, teamId: teamIds[lateIndex], choice: q.answer });
        const after = await admin.call('get', { path: ev('submissions/emoji/' + qid + '/' + teamIds[lateIndex]) });
        lateAttempts.push({ qid, lateIndex, result: r, changed: JSON.stringify(before) !== JSON.stringify(after), before });
        notes.push('Late answer after the end of ' + qid + ': ' + r + (before ? ' (team had already answered)' : ''));
      }

      await waitForStepCooldown('emoji');
      const ts = Date.now();
      let reveal;
      if (qi === 3) {
        const both = await Promise.all([hostA.call('emojiReveal'), hostB.call('emojiReveal')]);
        reveal = both[0];
        notes.push('Two hosts revealed ' + qid + ' together: ' + both.map((b) => b.message).join(' | '));
      } else {
        reveal = await hostA.call('emojiReveal');
      }
      const [logAfterEmoji, phoneGameEmoji] = await Promise.all([
        admin.call('get', { path: ev('scoreLog') }),
        leaders[0].call('get', { path: ev('games/emoji') }),
      ]);
      const took = Date.now() - ts;
      revealMs += took;
      revealLatencies.push({ game: 'emoji', qid, ms: took });
      if (!reveal.ok) throw new Error('emoji reveal failed: ' + reveal.message);
      if (!logAfterEmoji || !phoneGameEmoji?.question?.answer) failures.push('Emoji reveal did not propagate for ' + qid);
      if (took >= 1000) failures.push('Emoji ' + qid + ' reveal took ' + took + ' ms (>= 1000 ms).');

      teamIds.forEach((id, i) => {
        if (answers[i] !== null && !silent(i) && answers[i] === q.answer) add(id, 'emoji', LEVEL_POINTS[q.level]);
      });
      // Speed bonus: only correct answers that were submitted.
      const stored = (await admin.call('get', { path: ev('submissions/emoji/' + qid) })) ?? {};
      const fast = teamIds
        .map((id, i) => ({ id, i, at: stored[id]?.submittedAt }))
        .filter((t) => typeof t.at === 'number' && answers[t.i] !== null && !silent(t.i) && answers[t.i] === q.answer && !noSubmit(t.i));
      const bonus = speedBonusFor(fast);
      for (const t of fast) add(t.id, 'emoji', bonus[t.id]);
      await waitForStepCooldown('emoji');
      await hostA.call('emojiNext');
    }

    // ---- Family Feud: 10 questions, Comeback on
    for (let qi = 0; qi < FEUD.length; qi++) {
      const q = FEUD[qi];
      if (qi === 0) {
        await waitForStepCooldown('feud');
        const start = await hostA.call('feudPress');
        if (!start.ok) throw new Error('feud start failed: ' + start.message);
        const cdState = await admin.call('get', { path: ev('games/family-feud') });
        if (cdState.questionText || cdState.boxCount || cdState.wordList) {
          failures.push('Family Feud leaked public question fields during countdown.');
        }
        await sleep(5200);
      }
      // Comeback is fixed at Start answers: work out the bottom half now, from the expected totals so far.
      const isLastThree = qi >= FEUD.length - COMEBACK_LAST;
      const before = Object.fromEntries(teamIds.map((id) => [id, expected[id].total]));
      const ranks = ranksOf(teamIds, before, names);
      const doubledExpected = new Set(isLastThree ? teamIds.filter((id) => ranks[id] > teamIds.length / 2) : []);

      if (qi === 0) {
        await waitForStepCooldown('feud');
        // #247: after the countdown the first question opens by itself (done by the host page).
        const open = await hostA.call('feudOpenAfterCountdown');
        if (!open.ok) throw new Error('feud openAfterCountdown failed: ' + open.message);
      } else {
        // #247: "Next question" opened this question at once, with no "shown" step.
        const nextState = await admin.call('get', { path: ev('games/family-feud') });
        if (nextState.status !== 'open') failures.push('Family Feud ' + q.id + ' was not open right after Next question.');
      }
      const state = await admin.call('get', { path: ev('games/family-feud') });
      if (state.questionId !== q.id) throw new Error('feud opened ' + state.questionId + ', expected ' + q.id);
      const n = q.answers.length;
      const found = teamIds.map((_, i) => (i + qi) % (n + 1));
      const submits = (i) => i % 5 !== 2;

      // Some phones go offline during Family Feud question 5 and come back.
      const dropped = qi === 4 ? [2, 11, 25] : [];
      for (const i of dropped) await leaders[i].call('goOffline');
      if (dropped.length) await sleep(800);

      const mineFeud = ev('submissions/family-feud/' + q.id + '/' + teamIds[0]);
      const boxes0 = Array.from({ length: n }, () => 'typing');
      if (qi === 0) {
        const at = await admin.call('now');
        const tries = [
          [true, 'save boxes', { boxes: boxes0, updatedAt: at }],
          [true, 'change boxes before Submit', { boxes: ['other', ...boxes0.slice(1)], updatedAt: at + 1 }],
          [false, 'submit boxes with a time in the future', { boxes: boxes0, updatedAt: at, submittedAt: at + 60000 }],
          [false, 'submit boxes with a time before the question opened', { boxes: boxes0, updatedAt: at, submittedAt: at - 600000 }],
          [false, 'submit boxes without a real time', { boxes: boxes0, updatedAt: at, submittedAt: 'now' }],
          [false, 'give itself a result', { boxes: boxes0, updatedAt: at, result: { total: 100 } }],
        ];
        for (const [ok, what, value] of tries) {
          if ((await allowed(leaders[0], mineFeud, value)) !== ok) failures.push('A phone ' + (ok ? 'could not ' : 'could ') + what + '.');
        }
      }
      const saveOne = (d, i) => {
        const boxes = Array.from({ length: n }, (_, b) => (b < found[i] ? q.answers[b].text : ''));
        return d.call('feudSave', { questionId: q.id, teamId: teamIds[i], boxes, submit: submits(i) });
      };
      await Promise.all(leaders.map((d, i) => (dropped.includes(i) ? null : saveOne(d, i))));
      if (dropped.length) {
        for (const i of dropped) await leaders[i].call('goOnline');
        for (const i of dropped) {
          for (let tries = 0; tries < 50 && !(await leaders[i].call('connected')); tries++) await sleep(100);
        }
        await Promise.all(dropped.map((i) => saveOne(leaders[i], i)));
        notes.push('3 leaders disconnected during ' + q.id + ' and answered after coming back.');
      }
      if (qi === 0) {
        const saved = await admin.call('get', { path: mineFeud });
        for (const [what, value] of [
          ['change a box after Submit', { ...saved, boxes: boxes0 }],
          ['change the Family Feud Submit time', { ...saved, submittedAt: saved.submittedAt - 1 }],
          ['take back the Family Feud Submit', { boxes: saved.boxes, updatedAt: saved.updatedAt }],
          ['remove the boxes after Submit', null],
        ]) {
          if (await allowed(leaders[0], mineFeud, value)) failures.push('A phone could ' + what + '.');
        }
      }
      await waitForStepCooldown('feud');
      const lock = await hostA.call('feudPress');
      if (!lock.ok) throw new Error('feud lock failed: ' + lock.message + ' state=' + JSON.stringify(await admin.call('get', { path: ev('games/family-feud') })));

      if (qi === 1) {
        await sleep(3500);
        const path = ev('submissions/family-feud/' + q.id + '/' + teamIds[7]);
        const beforeLate = await admin.call('get', { path });
        const r = await leaders[7].call('feudSave', {
          questionId: q.id,
          teamId: teamIds[7],
          boxes: q.answers.map((a) => a.text),
        });
        const afterLate = await admin.call('get', { path });
        lateAttempts.push({ qid: q.id, lateIndex: 7, result: r, changed: JSON.stringify(beforeLate?.boxes) !== JSON.stringify(afterLate?.boxes) });
        notes.push('Late Family Feud answer after the end of ' + q.id + ': ' + r);
      }

      const subBefore = await leaders[0].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[0]) });
      if (subBefore?.result) failures.push('Family Feud wrote submission result before reveal for ' + q.id);
      if (qi === 0) {
        const r7 = await hostA.call('feudRevealAnswer', { rank: 7 });
        const r2 = await hostA.call('feudRevealAnswer', { rank: 2 });
        if (!r7.ok || !r2.ok) throw new Error('feud mixed-order reveal failed');
        const subMid = await leaders[0].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[0]) });
        if (subMid?.result) failures.push('Family Feud wrote submission result mid-reveal for ' + q.id);
      }

      await waitForStepCooldown('feud');
      const ts = Date.now();
      let reveal;
      if (qi === 2) {
        const both = await Promise.all([hostA.call('feudPress'), hostB.call('feudPress')]);
        reveal = both.find((b) => b.ok) ?? both[0];
        notes.push('Two hosts revealed ' + q.id + ' together: ' + both.map((b) => b.message).join(' | '));
      } else {
        reveal = await hostA.call('feudPress');
      }
      const [logAfterFeud, phoneSubAfter] = await Promise.all([
        admin.call('get', { path: ev('scoreLog') }),
        leaders[leaders.length - 1].call('get', { path: ev('submissions/family-feud/' + q.id + '/' + teamIds[teamIds.length - 1]) }),
      ]);
      const took = Date.now() - ts;
      revealMs += took;
      revealLatencies.push({ game: 'feud', qid: q.id, ms: took });
      if (!reveal.ok) throw new Error('feud reveal failed: ' + reveal.message);
      if (!logAfterFeud || !phoneSubAfter) failures.push('Family Feud final reveal did not propagate for ' + q.id);
      if (took >= 1000) failures.push('Family Feud ' + q.id + ' 30-team reveal took ' + took + ' ms (>= 1000 ms).');

      const comeback = (await admin.call('get', { path: ev('games/family-feud/comeback/' + q.id) })) ?? null;
      const doubledStored = new Set(Array.isArray(comeback?.teamIds) ? comeback.teamIds : Object.values(comeback?.teamIds ?? {}));
      if (isLastThree) {
        if (!comeback || comeback.active !== true) failures.push('Comeback is on, but ' + q.id + ' (one of the last three) has no active comeback.');
        const a = [...doubledExpected].sort().join(',');
        const b = [...doubledStored].sort().join(',');
        if (a !== b) failures.push('Comeback teams of ' + q.id + ' differ from the bottom half worked out in the test (' + doubledStored.size + ' stored, ' + doubledExpected.size + ' expected).');
      } else if (comeback && comeback.active === true) {
        failures.push(q.id + ' is not one of the last three, but comeback is active.');
      }

      teamIds.forEach((id, i) => {
        let pts = 0;
        for (let b = 0; b < found[i]; b++) pts += RANK_POINTS[b];
        if (doubledExpected.has(id)) pts *= 2;
        add(id, 'family-feud', pts);
      });
      const storedFeud = (await admin.call('get', { path: ev('submissions/family-feud/' + q.id) })) ?? {};
      const quick = teamIds
        .map((id, i) => ({ id, at: found[i] > 0 && submits(i) ? storedFeud[id]?.submittedAt : undefined }))
        .filter((t) => typeof t.at === 'number');
      if (quick.length === 0) failures.push('No team submitted ' + q.id + '.');
      const bonus = speedBonusFor(quick);
      for (const t of quick) add(t.id, 'family-feud', bonus[t.id]);
      await waitForStepCooldown('feud');
      await hostA.call('feudPress'); // Next
    }
    scoringMs = Date.now() - tScore;

    notes.push('30-team reveal latencies (ms): ' + revealLatencies.map((x) => x.game + ':' + x.qid + '=' + x.ms + 'ms').join(', '));

    // ---- bonus round: 2 teams tied for place 1 and 3 teams tied for place 3
    const tBonus = Date.now();
    await admin.call('set', { path: ev('content/bonus/questions'), value: BONUS });
    // Both hosts score the round at the same time, as two open host pages do.
    for (const h of hosts) await h.call('bonusRunner');
    const byTotal = [...teamIds].sort((a, b) => expected[b].total - expected[a].total);
    const tiedFirst = byTotal.slice(0, 2);
    const tiedThird = byTotal.slice(2, 5);
    const topTotal = expected[byTotal[0]].total;
    for (const [ids, total] of [
      [tiedFirst, topTotal + 10],
      [tiedThird, topTotal + 5],
    ]) {
      for (const id of ids) {
        const points = total - expected[id].total;
        const value = { teamId: id, points, categoryId: 'manual', activityId: 'manual', reason: 'Night test tie', at: await admin.call('now'), byRole: 'scorer', undone: false, undoOf: null };
        await admin.call('set', { path: ev('scoreLog/night-tie-' + id), value });
        add(id, 'other', points);
      }
    }
    const tied = [...tiedFirst, ...tiedThird];
    const bonusGame = async () => (await adminGet(ports.dbPort, ev('games/bonus'))) ?? {};
    async function waitForBonus(what, done, ms) {
      const until = Date.now() + ms;
      for (;;) {
        const game = await bonusGame();
        if (done(game)) return game;
        if (Date.now() > until) throw new Error('Bonus round: ' + what + ' did not happen: ' + JSON.stringify({ ...game, questions: undefined }));
        await sleep(100);
      }
    }
    const sameIds = (game) => Object.keys(game.teamIds ?? {}).sort().join() === [...tied].sort().join();
    const offered = await waitForBonus('calling the tied teams', (g) => g.status === 'offered' && sameIds(g), 5000);
    const leaderOf = (id) => leaders[teamIds.indexOf(id)];
    for (const id of tied) {
      await leaderOf(id).call('watch', { path: ev('games/bonus') });
      await leaderOf(id).call('bonusReady', { roundId: offered.roundId, teamId: id });
    }
    const logBeforeBonus = JSON.stringify(await adminGet(ports.dbPort, ev('scoreLog')));

    const starts = await Promise.all(hosts.map((h) => h.call('bonusStart')));
    if (starts.filter((x) => x.ok).length !== 1) failures.push('Two hosts started the bonus round ' + starts.filter((x) => x.ok).length + ' times.');
    const { roundId, opensAt, endsAt } = await bonusGame();
    const answerOf = (n, right) => (right ? BONUS[n].answer : CHOICES[(CHOICES.indexOf(BONUS[n].answer) + 1) % 4]);
    const tap = (id, n, right, cmd = 'bonusAnswer') => leaderOf(id).call(cmd, { roundId, endsAt, teamId: id, question: n, choice: answerOf(n, right) });
    if (!String(await tap(tied[0], 0, true)).startsWith('refused')) failures.push('A phone could answer a bonus question before the round opened.');
    for (const path of ['content/bonus', 'content/bonus/rounds/' + roundId, 'submissions/bonus/' + roundId]) {
      if (await leaders[0].call('get', { path: ev(path) }).then(() => true, () => false)) failures.push('A phone could read ' + path + '.');
    }
    const serverNow = () => admin.call('now');
    await sleep(Math.max(0, opensAt - (await serverNow())) + 150);

    // 1 is a right answer, 0 a wrong one. Place 1: 4 against 9, and both send answers late. Place 3:
    // two teams with 6 points, where the earlier last right answer wins, and one team below 0.
    const plan = { [tied[0]]: [1, 1, 0], [tied[1]]: [1, 1], [tied[2]]: [0, 0], [tied[3]]: [1, 1], [tied[4]]: [1] };
    await Promise.all(
      tied.map(async (id) => {
        for (const [n, right] of plan[id].entries()) await tap(id, n, right === 1);
      }),
    );
    if ((await tap(tied[0], 0, false)) !== 'exists') failures.push('A second answer to a bonus question was not refused.');
    const outsider = byTotal[5];
    if (!String(await tap(outsider, 0, true)).startsWith('refused')) failures.push('A team outside the bonus round could answer.');
    await sleep(1200);
    const liveScores = (await bonusGame()).scores?.teams ?? {};
    if (liveScores[tied[0]]?.score !== 5 || liveScores[tied[2]]?.score !== -2) failures.push('The live scores of the bonus round are wrong: ' + JSON.stringify(liveScores));

    // Three phones lose the connection, tap in time, and come back after 0:00.
    const lateTeams = [tied[0], tied[1], tied[4]];
    for (const id of lateTeams) await leaderOf(id).call('goOffline');
    await sleep(Math.max(0, endsAt - 2000 - (await serverNow())));
    await tap(tied[0], 3, false, 'bonusTapOffline');
    await tap(tied[1], 2, true, 'bonusTapOffline');
    await tap(tied[4], 1, true, 'bonusTapOffline');
    await sleep(Math.max(0, endsAt + 1000 - (await serverNow())));
    if ((await tap(tied[3], 2, true)) !== 'late') failures.push('A bonus answer tapped after 0:00 was accepted.');
    for (const id of lateTeams) await leaderOf(id).call('goOnline');
    const lateResults = await Promise.all(lateTeams.map((id) => leaderOf(id).call('bonusOfflineResult')));
    if (lateResults.some((x) => x !== 'saved')) failures.push('Bonus answers tapped in time that arrived late were not saved: ' + lateResults.join(','));

    const bonusDone = await waitForBonus('the result', (g) => g.status === 'done', 12_000);
    const wanted = { [tied[0]]: [2, 2, 4], [tied[1]]: [3, 0, 9], [tied[2]]: [0, 2, -2], [tied[3]]: [2, 0, 6], [tied[4]]: [2, 0, 6] };
    for (const id of tied) {
      const x = bonusDone.scores?.teams?.[id];
      if ([x?.right ?? 0, x?.wrong ?? 0, x?.score ?? 0].join() !== wanted[id].join()) {
        failures.push('Team ' + names[id] + ' has bonus result ' + JSON.stringify(x) + ', expected ' + wanted[id].join('/') + '.');
      }
    }
    // Place inside each tie: the team that reached 6 points earlier is ahead of the one with a late last answer.
    const bonusPlace = { [tied[1]]: 1, [tied[0]]: 2, [tied[3]]: 3, [tied[4]]: 4, [tied[2]]: 5 };
    if (JSON.stringify(await adminGet(ports.dbPort, ev('scoreLog'))) !== logBeforeBonus) failures.push('The bonus round changed the score log.');
    notes.push('Bonus round: 2 teams tied for place 1 and 3 for place 3, 2 hosts scoring, 3 answers sent after 0:00 counted, score log unchanged.');
    timings.bonus = Date.now() - tBonus;

    // ---- winners
    const tReveal = Date.now();
    const prep = await hostA.call('winnersPrepare');
    if (!prep.ok) throw new Error('winners prepare failed: ' + prep.message);
    for (let i = 0; i < 4; i++) await hostA.call('winnersNext');
    timings.reveal = Date.now() - tReveal;

    // ---- checks
    const guests = (await adminGet(ports.dbPort, ev('guests'))) ?? {};
    const teams = (await adminGet(ports.dbPort, ev('teams'))) ?? {};
    const scoreLog = (await adminGet(ports.dbPort, ev('scoreLog'))) ?? {};
    const frozen = (await adminGet(ports.dbPort, ev('content/winners'))) ?? null;

    const guestEntries = Object.entries(guests).filter(([, x]) => x);
    if (guestEntries.length !== guestCountWanted) failures.push('Expected ' + guestCountWanted + ' guests, found ' + guestEntries.length + '.');
    const guestNames = new Set();
    for (const [gid, x] of guestEntries) {
      if (!x.teamId || !teams[x.teamId]) failures.push('Guest ' + gid + ' is not on an existing team.');
      if (guestNames.has(x.fullName)) failures.push('Guest name ' + x.fullName + ' is checked in twice.');
      guestNames.add(x.fullName);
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

    // Columns and totals from the score log, grouped here by activity id.
    const entries = Object.entries(scoreLog).filter(([, e]) => e);
    const actual = {};
    for (const id of teamIds) actual[id] = emptyRow();
    for (const [, e] of entries) {
      if (e.undone || e.undoOf) continue;
      const row = actual[e.teamId] ?? (actual[e.teamId] = emptyRow());
      const pts = Number(e.points) || 0;
      row[columnOf(e.activityId)] += pts;
      row.total += pts;
    }
    let columnsCompared = 0;
    for (const id of teamIds) {
      for (const c of COLUMNS) {
        columnsCompared++;
        if (actual[id][c] !== expected[id][c]) {
          failures.push('Team ' + names[id] + ', column ' + c + ': ' + actual[id][c] + ' points, expected ' + expected[id][c] + '.');
        }
      }
      if (actual[id].total !== expected[id].total) {
        failures.push('Team ' + names[id] + ' has ' + actual[id].total + ' points in total, expected ' + expected[id].total + '.');
      }
      const sum = COLUMNS.reduce((s, c) => s + actual[id][c], 0);
      if (sum !== actual[id].total) failures.push('Team ' + names[id] + ': columns add up to ' + sum + ', total is ' + actual[id].total + '.');
    }
    notes.push('Compared ' + columnsCompared + ' column values and ' + teamIds.length + ' totals with the values worked out in the test.');
    const colSums = emptyRow();
    for (const id of teamIds) {
      for (const c of COLUMNS) colSums[c] += actual[id][c];
      colSums.total += actual[id].total;
    }
    notes.push(
      'Point totals across ' +
        teamIds.length +
        ' teams: ' +
        COLUMNS.map((c) => c + '=' + colSums[c]).join(', ') +
        ', total=' +
        colSums.total +
        ' (expected total=' +
        teamIds.reduce((s, id) => s + expected[id].total, 0) +
        ').',
    );

    // No team scored twice for the same question.
    const perTeamQuestion = new Map();
    for (const [eid, e] of entries) {
      if (e.undone || e.undoOf) continue;
      let key = null;
      const m = /\[emoji:([^\]]+)\]|\[feud:([^\]]+)\]/.exec(e.reason ?? '');
      if (m) key = (m[1] ? 'emoji:' + m[1] : 'feud:' + m[2]) + (/-speed$/.test(e.activityId ?? '') ? ' speed bonus' : '');
      else if (/^verse-/.test(e.activityId ?? '')) key = 'verse';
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

    for (const l of lateAttempts) if (l.changed) failures.push('A late answer after the end of ' + l.qid + ' was stored.');

    // Winners match the expected totals: same teams in the same rank order, same points.
    // Tied teams are ordered by team number (#200): names now start with the color.
    const live = teamIds
      .map((id) => ({ id, name: names[id], total: expected[id].total, teamNumber: teams[id]?.teamNumber ?? 0 }))
      .filter((t) => t.total > 0)
      .sort((a, b) => b.total - a.total || a.teamNumber - b.teamNumber || a.id.localeCompare(b.id));
    let lastTotal;
    let lastRank = 0;
    live.forEach((t, i) => {
      t.rank = t.total === lastTotal ? lastRank : i + 1;
      lastTotal = t.total;
      lastRank = t.rank;
    });
    // The bonus round decided the 5 tied teams. Nobody else moves.
    for (const t of live) t.rank = bonusPlace[t.id] ?? t.rank;
    live.sort((a, b) => a.rank - b.rank || a.teamNumber - b.teamNumber || a.id.localeCompare(b.id));
    const frozenTeams = frozen && frozen.teams ? (Array.isArray(frozen.teams) ? frozen.teams.filter(Boolean) : Object.values(frozen.teams)) : [];
    if (frozenTeams.length !== live.length) failures.push('Winners list has ' + frozenTeams.length + ' teams, expected totals give ' + live.length + '.');
    live.forEach((t, i) => {
      const f = frozenTeams[i];
      if (!f || f.teamId !== t.id || f.points !== t.total || f.rank !== t.rank) {
        failures.push('Winner place ' + (i + 1) + ' is ' + (f ? f.name + ' (' + f.points + ', rank ' + f.rank + ')' : 'missing') + ', expected ' + t.name + ' (' + t.total + ', rank ' + t.rank + ').');
      }
    });

    return {
      failures,
      notes,
      timings: { ...timings, scoring: scoringMs },
      teamCount: teamEntries.length,
      guestCount: guestEntries.length,
    };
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
    log('  games:    ' + secs(result.timings.scoring ?? 0));
    log('  bonus:    ' + secs(result.timings.bonus ?? 0));
    log('  winners:  ' + secs(result.timings.reveal ?? 0));
    log('  total:    ' + secs(Date.now() - started));
    for (const n of result.notes) log('  note: ' + n);
    if (result.failures.length) {
      log('');
      log('FAILED checks:');
      for (const f of result.failures) log('  - ' + f);
      return 1;
    }
    log('All checks passed: 30 teams from two check-in devices, random packets, early arrival places, verses, practice, 15 emoji questions, 10 Family Feud questions with Comeback, a bonus round for two ties, every column and total as worked out in the test, no team scored twice, winners match.');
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
