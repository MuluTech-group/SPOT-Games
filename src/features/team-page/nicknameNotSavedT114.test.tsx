import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryDb, type MemoryDb } from '../../lib/db/memoryDb';
import { NICKNAME_SAVE_FAILED_MESSAGE, removeNickname, setNicknamesOn } from '../../lib/domain/nickname';
import type { Team } from '../../lib/domain/types';
import { NicknameControls } from '../host/NicknameControls';
import NicknameCard from './NicknameCard';

const EVENT = 'nickname-t114';
const base = 'events/' + EVENT;
const team: Team & { id: string } = {
  id: 'a',
  color: 'blue',
  number: 1,
  teamNumber: 1,
  name: 'Blue-1',
  code: 'AAAAAA',
  leaderGuestId: null,
  createdAt: 0,
};

let db: MemoryDb;
beforeEach(async () => {
  db = createMemoryDb();
  await db.set(base + '/teams', { a: team });
});

const saved = () => db.get(base + '/nicknames/a');
const input = () => screen.getByTestId('nickname-input') as HTMLInputElement;

async function typeAndSave() {
  render(<NicknameCard db={db} eventId={EVENT} team={team} viewOnly={false} />);
  await userEvent.type(await screen.findByTestId('nickname-input'), 'Happy Lions');
  await userEvent.click(screen.getByTestId('nickname-save'));
}

describe('a typed nickname is saved, or the phone says that it is not (#262)', () => {
  it('says "Not saved yet" while typing, and again after "Go back"', async () => {
    render(<NicknameCard db={db} eventId={EVENT} team={team} viewOnly={false} />);
    await screen.findByTestId('nickname-input');
    expect(screen.queryByTestId('nickname-unsaved')).toBeNull();
    await userEvent.type(input(), 'Happy Lions');
    expect(screen.getByTestId('nickname-unsaved')).toHaveTextContent('Not saved yet');
    await userEvent.click(screen.getByTestId('nickname-save'));
    expect(screen.getByRole('dialog')).toHaveTextContent('Save "Happy Lions" as your team name?');
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input()).toHaveValue('Happy Lions');
    expect(input()).toHaveFocus();
    expect(screen.getByTestId('nickname-unsaved')).toBeInTheDocument();
    expect(await saved()).toBeNull();
  });

  it('says when the save failed, keeps the text, and works the second time', async () => {
    vi.spyOn(db, 'runTransaction').mockRejectedValueOnce(new Error('offline'));
    await typeAndSave();
    await userEvent.click(screen.getByTestId('nickname-confirm-yes'));
    expect(await screen.findByTestId('nickname-error')).toHaveTextContent(NICKNAME_SAVE_FAILED_MESSAGE);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input()).toHaveValue('Happy Lions');
    await userEvent.click(screen.getByTestId('nickname-save'));
    await userEvent.click(screen.getByTestId('nickname-confirm-yes'));
    expect(await screen.findByTestId('nickname-saved')).toHaveTextContent('Saved. Your team is now Happy Lions.');
  });

  it('says that the phone is offline, before and during a save, and never traps the leader', async () => {
    await typeAndSave();
    act(() => db.setOnline(false));
    expect(screen.getByRole('dialog')).toHaveTextContent('This phone is offline, so the nickname is not saved.');
    expect(screen.getByTestId('nickname-confirm-yes')).toBeDisabled();
    act(() => db.setOnline(true));

    // The connection drops after "Yes, save": Firebase waits instead of failing.
    let goOn = () => {};
    const run = db.runTransaction.bind(db);
    vi.spyOn(db, 'runTransaction').mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (goOn = resolve));
      return run(...args);
    });
    await userEvent.click(screen.getByTestId('nickname-confirm-yes'));
    act(() => db.setOnline(false));
    expect(screen.getByRole('dialog')).toHaveTextContent('The nickname is not saved yet.');
    await userEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(input()).toHaveValue('Happy Lions');
    expect(screen.getByTestId('nickname-unsaved')).toHaveTextContent('it saves when the phone is online again');
    expect(await saved()).toBeNull();

    act(() => db.setOnline(true));
    await act(async () => goOn());
    expect(await screen.findByTestId('nickname-saved')).toHaveTextContent('Saved. Your team is now Happy Lions.');
  });

  it('says so when the host blocks the team while the pop-up is open', async () => {
    await typeAndSave();
    await act(() => removeNickname(db, 'a', EVENT));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('nickname-blocked')).toBeInTheDocument();
    expect(await saved()).toBeNull();
  });

  it('says before typing that the host turned nicknames off, and the host page shows it', async () => {
    await setNicknamesOn(db, EVENT, false);
    render(<NicknameCard db={db} eventId={EVENT} team={team} viewOnly={false} />);
    render(<NicknameControls db={db} eventId={EVENT} teams={{ a: team }} />);
    expect(await screen.findByTestId('nickname-hidden-note')).toHaveTextContent('The host has turned nicknames off');
    expect(await screen.findByText('Nicknames are off.')).toBeInTheDocument();
    await act(() => setNicknamesOn(db, EVENT, true));
    await waitFor(() => expect(screen.queryByTestId('nickname-hidden-note')).toBeNull());
    expect(screen.queryByText('Nicknames are off.')).toBeNull();
  });
});
