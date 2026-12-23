export * from '@firebase/auth';
import { getAuth as realGetAuth, connectAuthEmulator, type Auth } from '@firebase/auth';
import type { FirebaseApp } from 'firebase/app';

const connected = new WeakSet<Auth>();

export function getAuth(app?: FirebaseApp): Auth {
  const auth = realGetAuth(app);
  if (!connected.has(auth)) {
    connected.add(auth);
    connectAuthEmulator(auth, 'http://127.0.0.1:' + (process.env.NIGHT_AUTH_PORT || 9110), { disableWarnings: true });
  }
  return auth;
}
