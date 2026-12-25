import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Db } from '../../lib/db/types';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import HostPage from '../host';
import { startFresh } from './eventToolsData';
import {
  backupFileName,
  backupText,
  buildBackup,
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupFile,
} from './backup';
import {
  AUTO_BACKUP_KEEP,
  autoBackupKey,
  formatBackupTime,
  readAutoBackups,
  takeAutoBackup,
  type BackupStorage,
} from './autoBackup';
import EventToolsPage from './index';

const EVENT = 'backup-test';
const base = 'events/' + EVENT;
const PIN_HASH_MARKER = 'fake-pin-hash-for-test';

let db: Db;

async function unlock() {
  sessionStorage.clear();
  const hash = await hashPin('2468');
  await db.update(base + '/settings', { staffPinHash: hash });
  markUnlocked(hash);
}

// Fake questions in the format the question editor saves (T51, #120: a restore checks them like the editor).
const questions = {
  emoji: [
    {
      id: 'fake-q1',
      level: 'easy',
      emojis: '1',
      options: { A: 'A fake', B: 'B fake', C: 'C fake', D: 'D fake' },
      answer: 'A',
      reference: 'Fake 1:1',
      selected: true,
    },
  ],
  verse: { reference: 'Fake 1:1', text: 'fake words' },
};

beforeEach(async () => {
  localStorage.clear();
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  await db.set(base + '/content', questions);
  await db.set(base + '/games', { emoji: { status: 'closed', currentQuestionId: 'fake-q1' } });
  await db.set(base + '/submissions', {
    emoji: { 'fake-q1': { 'team-01': { choice: 'A', at: 1 } } },
  });
  await db.set(base + '/presence', { 'team-01': 123 });
  await db.set(base + '/settings/name', 'Demo Backup Night');
  await unlock();
});

function renderTools() {
  return render(
    <MemoryRouter initialEntries={['/settings/event']}>
      <EventToolsPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
}

async function pick(event: Record<string, unknown> | null, keys: string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = event?.[k] ?? null;
  return out;
}

function uploadFile(text: string, name = 'backup.json') {
  return new File([text], name, { type: 'application/json' });
}

describe('backup and restore (T38)', () => {
  it('back up, start fresh, restore gives the same guests, teams, scores and questions', async () => {
    const keys = ['guests', 'teams', 'scoreLog', 'content', 'games', 'submissions', 'settings'];
    const before = await pick(await db.get<Record<string, unknown>>(base), keys);
    expect(Object.keys(before.guests as object).length).toBeGreaterThan(0);
    expect(Object.keys(before.scoreLog as object).length).toBeGreaterThan(0);

    const backup = await createBackup(db, EVENT, 1_000_000);
    const text = backupText(backup);
    expect(backupFileName(backup.eventName, backup.createdAt)).toMatch(/^Demo Backup Night \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.json$/);

    await startFresh(db, EVENT, 2_000_000);
    expect(await db.get(base + '/guests')).toBeNull();
    expect(await db.get(base + '/teams')).toBeNull();

    const parsed = parseBackup(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    await restoreBackup(db, EVENT, parsed.backup, 3_000_000);

    const after = await pick(await db.get<Record<string, unknown>>(base), keys);
    expect(after).toEqual(before);
  });

  it('a wrong or damaged file changes nothing', async () => {
    const before = await db.get(base);
    const good = backupText(await createBackup(db, EVENT));
    const wrong = [
      'not json at all {',
      good.slice(0, Math.floor(good.length / 2)),
      JSON.stringify({ teams: { a: 1 } }),
      JSON.stringify({ format: 'something-else', version: 1, createdAt: 1, data: {} }),
      JSON.stringify({ format: 'spot-games-backup', version: 1, createdAt: 1, data: 'broken' }),
      JSON.stringify({ format: 'spot-games-backup', version: 1, createdAt: 1, data: { teams: ['x'] } }),
      JSON.stringify({ format: 'spot-games-backup', version: 99, createdAt: 1, data: {} }),
    ];
    const user = userEvent.setup();
    renderTools();
    const input = await screen.findByLabelText('Backup file');
    for (const text of wrong) {
      expect(parseBackup(text).ok).toBe(false);
      await user.upload(input, uploadFile(text));
      expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was changed.');
      expect(screen.queryByTestId('restore-button')).toBeNull();
    }
    expect(await db.get(base)).toEqual(before);
  });

  it('the backup has no PIN hash', async () => {
    await db.set(base + '/settings/staffPinHash', PIN_HASH_MARKER);
    const backup = await createBackup(db, EVENT);
    const text = backupText(backup);
    expect(text).not.toContain(PIN_HASH_MARKER);
    expect(text).not.toContain('staffPinHash');
    expect(backup.data.archives).toBeUndefined();
    expect(backup.data.presence).toBeUndefined();
    expect((backup.data.settings as { name: string }).name).toBe('Demo Backup Night');
  });

  it('restore always creates an archive first, and keeps the current PIN', async () => {
    const backup = await createBackup(db, EVENT, 1_000_000);
    // Change the event after the backup.
    await db.set(base + '/teams/team-later', { name: 'Later', color: 'blue', number: 9, code: 'LATER1', createdAt: 5 });
    await db.set(base + '/settings/staffPinHash', PIN_HASH_MARKER);
    const teamsBefore = await db.get(base + '/teams');

    const calls: string[] = [];
    const spy: Db = {
      ...db,
      get: db.get.bind(db),
      set: db.set.bind(db),
      push: db.push.bind(db),
      subscribe: db.subscribe.bind(db),
      runTransaction: db.runTransaction.bind(db),
      subscribeConnection: db.subscribeConnection.bind(db),
      now: db.now.bind(db),
      update: async (path, values) => {
        calls.push(Object.keys(values).some((k) => k.includes('-archive-')) ? 'archive' : 'write');
        return db.update(path, values);
      },
    };
    const r = await restoreBackup(spy, EVENT, backup, 4_000_000);
    expect(calls[0]).toBe('archive');
    expect(r.archiveEventId).toBe(EVENT + '-archive-4000000');
    expect(await db.get('events/' + r.archiveEventId + '/teams')).toEqual(teamsBefore);
    expect(await db.get(base + '/teams/team-later')).toBeNull();
    expect(await db.get(base + '/settings/staffPinHash')).toBe(PIN_HASH_MARKER);
    const index = await db.get<Record<string, unknown>>(base + '/archives');
    expect(index?.['4000000']).toBeDefined();
  });

  it('restore ignores a PIN hash or archives inside a tampered file', async () => {
    const backup = await createBackup(db, EVENT);
    await db.set(base + '/settings/staffPinHash', PIN_HASH_MARKER);
    const tampered = JSON.parse(backupText(backup)) as BackupFile & { data: Record<string, unknown> };
    (tampered.data.settings as Record<string, unknown>).staffPinHash = 'attacker-hash';
    tampered.data.archives = { '1': { archiveEventId: 'x' } };
    const parsed = parseBackup(JSON.stringify(tampered));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    await restoreBackup(db, EVENT, parsed.backup, 5_000_000);
    expect(await db.get(base + '/settings/staffPinHash')).toBe(PIN_HASH_MARKER);
    const index = await db.get<Record<string, unknown>>(base + '/archives');
    expect(index?.['5000000']).toBeDefined();
    expect(index?.['1']).toBeUndefined();
  });
});

describe('event tools backup page', () => {
  it('downloads a backup and says to keep it private', async () => {
    const createUrl = vi.fn(() => 'blob:fake');
    Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    renderTools();
    const button = await screen.findByTestId('download-backup-button');
    expect(screen.getAllByText('Keep this file private.').length).toBeGreaterThan(0);
    await user.click(button);
    await screen.findByText('Backup downloaded.');
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it('shows the backup counts next to the current counts and restores after RESTORE is typed', async () => {
    const backup = await createBackup(db, EVENT);
    const guestsBefore = await db.get(base + '/guests');
    await startFresh(db, EVENT, 6_000_000);
    const user = userEvent.setup();
    renderTools();
    await user.upload(await screen.findByLabelText('Backup file'), uploadFile(backupText(backup)));
    const button = await screen.findByTestId('restore-button');
    expect(button).toBeDisabled();
    const backupGuests = Number(screen.getByTestId('restore-backup-guests').textContent);
    expect(backupGuests).toBe(Object.keys(guestsBefore as object).length);
    expect(screen.getByTestId('restore-current-guests')).toHaveTextContent('0');
    await user.type(screen.getByLabelText('Type RESTORE to confirm'), 'restore');
    expect(button).toBeDisabled();
    await user.clear(screen.getByLabelText('Type RESTORE to confirm'));
    await user.type(screen.getByLabelText('Type RESTORE to confirm'), 'RESTORE');
    expect(button).toBeEnabled();
    await user.click(button);
    await screen.findByText(/^Restored /);
    await waitFor(async () => expect(await db.get(base + '/guests')).toEqual(guestsBefore));
    const index = await db.get<Record<string, unknown>>(base + '/archives');
    expect(Object.keys(index ?? {}).length).toBe(2);
  });
});

function memoryStorage(limit = Infinity): BackupStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      let size = v.length;
      for (const [key, value] of data) if (key !== k) size += value.length;
      if (size > limit) throw new DOMException('full', 'QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

describe('automatic backup', () => {
  it('keeps the last 6 copies', async () => {
    const storage = memoryStorage();
    for (let i = 1; i <= 8; i++) await takeAutoBackup(db, EVENT, storage, i * 1000);
    const copies = readAutoBackups(storage, EVENT);
    expect(copies).toHaveLength(AUTO_BACKUP_KEEP);
    expect(copies.map((c) => c.at)).toEqual([3000, 4000, 5000, 6000, 7000, 8000]);
  });

  it('drops the oldest copy when storage is full and never throws', async () => {
    const one = backupText(buildBackup(await db.get(base), 1000)).length;
    const storage = memoryStorage(Math.floor(one * 3.5));
    for (let i = 1; i <= 4; i++) await takeAutoBackup(db, EVENT, storage, i * 1000);
    const copies = readAutoBackups(storage, EVENT);
    expect(copies.length).toBeLessThan(4);
    expect(copies[copies.length - 1].at).toBe(4000);
    const broken: BackupStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    await expect(takeAutoBackup(db, EVENT, broken, 5000)).resolves.toEqual([]);
  });

  it('formats the time like "9:42 PM"', () => {
    expect(formatBackupTime(new Date(2026, 11, 31, 21, 42).getTime())).toBe('9:42 PM');
    expect(formatBackupTime(new Date(2026, 11, 31, 0, 5).getTime())).toBe('12:05 AM');
  });

  it('the host switch is off by default, then saves copies and shows the last backup time', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/host']}>
        <HostPage db={db} eventId={EVENT} />
      </MemoryRouter>,
    );
    const toggle = await screen.findByTestId('auto-backup-switch');
    expect(toggle).not.toBeChecked();
    expect(localStorage.getItem(autoBackupKey(EVENT))).toBeNull();
    await user.click(toggle);
    await waitFor(() => expect(screen.getByTestId('auto-backup-last')).toHaveTextContent(/^Last backup \d{1,2}:\d{2} (AM|PM)$/));
    const list = screen.getByRole('list', { name: 'Automatic backup copies' });
    expect(within(list).getAllByRole('button', { name: 'Download copy' })).toHaveLength(1);
    const stored = JSON.parse(localStorage.getItem(autoBackupKey(EVENT)) ?? '{}') as { copies: { text: string }[] };
    expect(stored.copies[0].text).not.toContain('staffPinHash');
  });
});
