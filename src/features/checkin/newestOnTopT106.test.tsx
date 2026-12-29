import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { createMemoryDb } from '../../lib/db/memoryDb';
import { seedDemoEvent } from '../../lib/domain/seed';
import { hashPin, markUnlocked } from '../auth/pin';
import CheckinPage from './index';

// jsdom has no layout: every team box is 100 px high here. Scrolling from code sends no scroll
// event, like a browser in which React renders again before the event comes.
beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(100);
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return Array.from(this.parentElement?.children ?? []).indexOf(this) * 100;
  });
  Element.prototype.scrollTo = function (this: Element, _x: unknown, y?: number) {
    this.scrollTop = y ?? 0;
  } as typeof Element.prototype.scrollTo;
  Element.prototype.scrollBy = function (this: Element, _x: unknown, y?: number) {
    this.scrollTop += y ?? 0;
  } as typeof Element.prototype.scrollBy;
});

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'scrollTo');
  Reflect.deleteProperty(Element.prototype, 'scrollBy');
});

it('a new team made by the check-in form comes into view, another device\'s team moves nothing (#254)', async () => {
  const EVENT = 'newest-on-top-test';
  const user = userEvent.setup();
  const db = createMemoryDb();
  await seedDemoEvent(db, { teams: 8, eventId: EVENT });
  const hash = await hashPin('2468');
  await db.set('events/' + EVENT + '/settings/staffPinHash', hash);
  markUnlocked(hash);
  render(
    <MemoryRouter>
      <CheckinPage db={db} eventId={EVENT} />
    </MemoryRouter>,
  );
  const list = await screen.findByTestId('team-list');
  await waitFor(() => expect(list.children).toHaveLength(8));
  const scrollDown = () => {
    list.scrollTop = 450;
    fireEvent.scroll(list);
  };

  scrollDown();
  await db.set('events/' + EVENT + '/teams/other', { name: 'Red-90', color: 'red', teamNumber: 90, code: 'OTHER1', leaderGuestId: null, createdAt: 9e13 });
  await waitFor(() => expect(list.children).toHaveLength(9));
  expect(list.scrollTop).toBe(550);

  await user.type(screen.getByLabelText('Full name'), 'Fake Newcomer');
  await user.click(screen.getAllByRole('radio', { name: 'Red' })[0]);
  await user.click(screen.getByRole('radio', { name: /^New team/ }));
  scrollDown();
  await user.click(screen.getByRole('button', { name: /^Check in/ }));
  await waitFor(() => expect(list.children).toHaveLength(10));
  await waitFor(() => expect(within(list).getByText('Fake Newcomer')).toBeTruthy());
  // One more render before the browser sends the scroll event: a guest of another device.
  await db.set('events/' + EVENT + '/guests/other', { fullName: 'Fake Other', teamId: 'other', isLeader: false, checkedInAt: 1 });
  await waitFor(() => expect(within(list).getByText('Fake Other')).toBeTruthy());
  expect(list.scrollTop).toBe(0);
});
