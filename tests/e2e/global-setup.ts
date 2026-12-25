import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PROJECT_ID = 'demo-spot-e2e';
export const DB_PORT = 9000;
export const AUTH_PORT = 9099;
export const APP_PORT = 4517;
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

export default async function globalSetup() {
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
  await waitFor('http://127.0.0.1:' + DB_PORT + '/.json?ns=' + PROJECT_ID, 120_000, 'Database emulator');

  // Fake staff account, emulator only.
  await fetch('http://127.0.0.1:' + AUTH_PORT + '/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: STAFF_EMAIL, password: STAFF_PASSWORD, returnSecureToken: true }),
  });

  const env = {
    ...process.env,
    VITE_FIREBASE_API_KEY: 'fake-api-key',
    VITE_FIREBASE_AUTH_DOMAIN: PROJECT_ID + '.firebaseapp.com',
    VITE_FIREBASE_DATABASE_URL: 'https://' + PROJECT_ID + '-default-rtdb.firebaseio.com',
    VITE_FIREBASE_PROJECT_ID: PROJECT_ID,
    VITE_STAFF_EMAIL: STAFF_EMAIL,
    VITE_USE_FIREBASE_EMULATOR: '1',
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

  return async () => {
    for (const p of [app, emu]) {
      if (p?.pid) {
        try {
          process.kill(-p.pid, 'SIGTERM');
        } catch {
          /* already gone */
        }
      }
    }
  };
}
