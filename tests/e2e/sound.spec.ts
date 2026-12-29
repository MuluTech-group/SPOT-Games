import { test, expect, openDevice, staffSignIn, seedTeams, dbPut, dbGet, ev } from './helpers';

test('big screen sound: no button, on by default, and a blocked browser asks the host for one click (#266)', async ({ browser, eventId }) => {
  const errors: string[] = [];
  await seedTeams(eventId, 1);
  const opensAt = Date.now();
  const options = { A: 'Fake A', B: 'Fake B', C: 'Fake C', D: 'Fake D' };
  await dbPut(ev(eventId, 'content/emoji'), [{ id: 'q1', level: 'easy', emojis: '1 2', options, answer: 'B', selected: true }]);
  await dbPut(ev(eventId, 'games/emoji'), { status: 'open', currentQuestionId: 'q1', opensAt, endsAt: opensAt + 600_000 });
  const host = await openDevice(browser, eventId, '/host/emoji', { errors });
  await staffSignIn(host);
  const screen = await openDevice(browser, eventId, '/screen', { width: 1280, height: 720, errors });
  // The browser of this test allows sound by itself, so the page is told that it needs a click first.
  await screen.addInitScript(() => {
    const state = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state')!.get!;
    let clicked = false;
    window.addEventListener('pointerdown', () => (clicked = true), true);
    Object.defineProperty(BaseAudioContext.prototype, 'state', {
      get() {
        return clicked ? (state.call(this) as string) : 'suspended';
      },
    });
  });
  await staffSignIn(screen);
  await screen.reload();
  await expect(screen.getByTestId('big-timer')).toBeVisible();
  await expect(screen.getByText(/sound/i)).toHaveCount(0);
  await expect(host.getByTestId('sound-blocked')).toHaveText('The big screen has no sound yet. Click once on the big screen.');
  await screen.mouse.click(300, 300);
  await expect(host.getByTestId('sound-blocked')).toHaveCount(0, { timeout: 25_000 });
  expect(await dbGet(ev(eventId, 'display/soundBlockedAt'))).toBeNull();
  expect(errors, errors.join('\n')).toEqual([]);
});
