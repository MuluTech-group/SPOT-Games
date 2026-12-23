import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../../routes';
import { db } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { seedDemoEvent } from '../../lib/domain/seed';

const staff = vi.hoisted(() => ({ signedIn: false, signIn: vi.fn<(pin: string) => Promise<void>>() }));

vi.mock('../../lib/db/staffAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/db/staffAuth')>();
  return {
    ...actual,
    isStaffMode: () => true,
    useStaffSignedIn: () => staff.signedIn,
    isStaffSignedIn: () => staff.signedIn,
    signInStaff: (pin: string) => staff.signIn(pin),
    lockStaffDevice: async () => undefined,
    removeStoredPinHash: async () => undefined,
  };
});

const settingsPath = 'events/' + EVENT_ID + '/settings';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

function authError(code: string) {
  return Object.assign(new Error('Firebase: Error (' + code + ').'), { code });
}

async function submitPin(pin: string) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText('PIN'), pin);
  await user.click(screen.getByRole('button', { name: 'Unlock' }));
}

beforeEach(async () => {
  sessionStorage.clear();
  staff.signedIn = false;
  staff.signIn.mockReset();
  await db.set('events', null);
  await seedDemoEvent(db, { teams: 3 });
});

describe('staff sign-in messages in staff mode', () => {
  it('shows "Wrong PIN" only when the PIN is wrong, and clears the input', async () => {
    staff.signIn.mockRejectedValue(authError('auth/invalid-credential'));
    renderAt('/checkin');
    await submitPin('not-the-pin');
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong PIN');
    expect(screen.getByRole('alert')).not.toHaveTextContent('No connection');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Too many tries');
    expect(screen.getByLabelText('PIN')).toHaveValue('');
  });

  it('shows "No connection. Try again." for a network error and keeps the typed PIN', async () => {
    staff.signIn.mockRejectedValue(authError('auth/network-request-failed'));
    renderAt('/checkin');
    await submitPin('typed-pin-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('No connection. Try again.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Wrong PIN');
    expect(screen.getByLabelText('PIN')).toHaveValue('typed-pin-1');
  });

  it('shows "Too many tries. Wait a few minutes." for auth/too-many-requests', async () => {
    staff.signIn.mockRejectedValue(authError('auth/too-many-requests'));
    renderAt('/checkin');
    await submitPin('typed-pin-1');
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many tries. Wait a few minutes.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Wrong PIN');
  });
});

describe('"Lock this device" on projector pages in staff mode', () => {
  it('does not show the lock button on /screen', async () => {
    staff.signedIn = true;
    renderAt('/screen');
    expect(await screen.findByTestId('screen-page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lock this device' })).not.toBeInTheDocument();
  });

  it.each(['/host/family-feud?view=screen', '/host/emoji?view=screen'])(
    'does not show the lock button on %s',
    async (path) => {
      staff.signedIn = true;
      renderAt(path);
      await waitFor(() => expect(screen.queryByText('Loading…')).not.toBeInTheDocument());
      expect(screen.queryByRole('button', { name: 'Lock this device' })).not.toBeInTheDocument();
    },
  );

  it('still shows the lock button on a normal staff page', async () => {
    staff.signedIn = true;
    renderAt('/checkin');
    expect(await screen.findByRole('button', { name: 'Lock this device' })).toBeInTheDocument();
  });
});

describe('removing the stored PIN hash', () => {
  it('removes settings/staffPinHash and keeps the other settings', async () => {
    const { removeStoredPinHash } = await vi.importActual<typeof import('../../lib/db/staffAuth')>('../../lib/db/staffAuth');
    await db.set(settingsPath + '/staffPinHash', 'fake-hash');
    await removeStoredPinHash();
    expect(await db.get(settingsPath + '/staffPinHash')).toBeNull();
    expect((await db.get<{ name?: string }>(settingsPath))?.name).toBeDefined();
    // Calling it again when there is no hash is harmless.
    await removeStoredPinHash();
    expect((await db.get<{ name?: string }>(settingsPath))?.name).toBeDefined();
  });
});
