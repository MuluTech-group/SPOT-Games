export * from '@firebase/database';
import { getDatabase as realGetDatabase, connectDatabaseEmulator, type Database } from '@firebase/database';
import type { FirebaseApp } from 'firebase/app';

const connected = new WeakSet<Database>();

export function getDatabase(app?: FirebaseApp, url?: string): Database {
  const db = url ? realGetDatabase(app, url) : realGetDatabase(app);
  if (!connected.has(db)) {
    connected.add(db);
    connectDatabaseEmulator(db, '127.0.0.1', Number(process.env.NIGHT_DB_PORT || 9010));
  }
  return db;
}
