import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PROJECT_ID = 'demo-spot-e2e';
export const DB_PORT = Number(process.env.E2E_DB_PORT) || 9000;
export const AUTH_PORT = Number(process.env.E2E_AUTH_PORT) || 9099;
export const APP_PORT = Number(process.env.E2E_APP_PORT) || 4517;
export const STAFF_EMAIL = 'staff@example.test';
export const STAFF_PASSWORD = 'e2e-staff-pass';

let emu: ChildProcess | null = null;
let app: ChildProcess | null = null;

async function waitFor(url: string, ms: number, label: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(label + ' did not start');
}

function groupAlive(pid: number) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Stops a detached process group and waits until it is gone, so its ports are free again. */
async function stopGroup(p: ChildProcess | null) {
  if (!p?.pid) return;
  const pid = p.pid;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return; /* already gone */
  }
  const end = Date.now() + 10_000;
  while (Date.now() < end && groupAlive(pid)) {
    await new Promise((r) => setTimeout(r, 100));
  }
  if (groupAlive(pid)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

async function stopAll() {
  for (const p of [app, emu]) await stopGroup(p);
  app = null;
  emu = null;
}

async function startAll() {
  const root = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'spot-e2e-'));
  copyFileSync(join(root, 'database.rules.json'), join(dir, 'database.rules.json'));
  writeFileSync(
    join(dir, 'firebase.json'),
    JSON.stringify({
      database: { rules: 'database.rules.json' },
      emulators: {
        database: { host: '127.0.0.1', port: DB_PORT },
        auth: { host: '127.0.0.1', port: AUTH_PORT },
        ui: { enabled: false },
      },
    }),
  );
  emu = spawn(
    join(root, 'node_modules/.bin/firebase'),
    ['emulators:start', '--only', 'database,auth', '--project', PROJECT_ID, '--config', join(dir, 'firebase.json')],
    { cwd: dir, stdio: 'ignore', detached: true },
  );
  // Both emulators must answer before the sign-up call below (#162).
  await waitFor('http://127.0.0.1:' + DB_PORT + '/.json?ns=' + PROJECT_ID, 120_000, 'Database emulator');
  await waitFor('http://127.0.0.1:' + AUTH_PORT + '/', 120_000, 'Auth emulator');

  // Fake staff account, emulator only.
  const signUp = await fetch(
    'http://127.0.0.1:' + AUTH_PORT + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: STAFF_EMAIL, password: STAFF_PASSWORD, returnSecureToken: true }),
    },
  );
  if (!signUp.ok) throw new Error('Fake staff sign-up failed with status ' + signUp.status);

  const env = {
    ...process.env,
    VITE_FIREBASE_API_KEY: 'fake-api-key',
    VITE_FIREBASE_AUTH_DOMAIN: PROJECT_ID + '.firebaseapp.com',
    VITE_FIREBASE_DATABASE_URL: 'https://' + PROJECT_ID + '-default-rtdb.firebaseio.com',
    VITE_FIREBASE_PROJECT_ID: PROJECT_ID,
    VITE_STAFF_EMAIL: STAFF_EMAIL,
    VITE_USE_FIREBASE_EMULATOR: '1',
    VITE_EMULATOR_DB_PORT: String(DB_PORT),
    VITE_EMULATOR_AUTH_PORT: String(AUTH_PORT),
    NETLIFY: '',
  };
  await new Promise<void>((resolve, reject) => {
    const b = spawn('npm', ['run', 'build'], { cwd: root, env, stdio: 'inherit' });
    b.on('exit', (c) => (c === 0 ? resolve() : reject(new Error('build failed'))));
  });
  app = spawn('node', [join(root, 'tests/e2e/static-server.mjs'), String(APP_PORT)], {
    cwd: root,
    env,
    stdio: 'ignore',
    detached: true,
  });
  await waitFor('http://127.0.0.1:' + APP_PORT + '/', 60_000, 'Preview server');
}

export default async function globalSetup() {
  try {
    await startAll();
  } catch (err) {
    // Playwright does not call the teardown when globalSetup throws, so clean up here (#162).
    await stopAll();
    throw err;
  }

  return async () => {
    await stopAll();
  };
}
