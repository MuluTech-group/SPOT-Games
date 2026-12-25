import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb, type MemoryDb } from '../lib/db/memoryDb';
import { seedDemoEvent } from '../lib/domain/seed';
import { setSimplePoints } from '../test/simplePoints';
import { FAKE_EMOJI_QUESTIONS, emojiAnswersPath } from '../features/emoji-host/emojiData';
import { openQuestion } from '../features/emoji-host/emojiGame';
import { FAKE_FEUD_QUESTIONS, feudSubmissionsPath } from '../features/family-feud-host/feudData';
import { openQuestion as openFeudQuestion } from '../features/family-feud-host/feudGame';
import { EmojiProjectorView } from '../features/emoji-host';
import { FeudProjectorView } from '../features/family-feud-host';
import EmojiPanel from '../features/emoji-panel';
import FamilyFeudPanel from '../features/family-feud-panel';

// T42: big screen timer. Fake data only.
const EVENT = 'big-timer-test';
const base = 'events/' + EVENT;
const SERVER = 1_800_000_000_000;
const TWO_MIN = 120_000;
const PHONES = [
  { name: 'fast', offset: TWO_MIN },
  { name: 'slow', offset: -TWO_MIN },
] as const;

let db: MemoryDb;
let teamIds: string[];

/** Device clock off by offset (+ = fast); the shared clock (db.now) stays on server time. */
function setDeviceClock(serverNow: number, offset: number) {
  vi.setSystemTime(serverNow + offset);
  db.setTimeOffset(-offset);
}

const team = (i: number) => ({ id: teamIds[i], color: 'blue', number: 1, name: 'Team ' + i, code: 'AAAAAA', leaderGuestId: null, createdAt: 0 });

/** Lets useNow intervals run so the views pick up the new time. */
/** Lets the real useNow intervals run so the views pick up the new time. */
async function tick(ms = 350) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

const digits = (text: string | null) => Number((text ?? '').replace(/[^0-9]/g, ''));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(SERVER);
  db = createMemoryDb();
  await seedDemoEvent(db, { teams: 4, eventId: EVENT });
  await setSimplePoints(db, EVENT);
  teamIds = Object.keys((await db.get<Record<string, unknown>>(base + '/teams')) ?? {}).sort();
  await db.set(base + '/content/emoji', FAKE_EMOJI_QUESTIONS);
  await db.set(base + '/content/feud', FAKE_FEUD_QUESTIONS);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('T42 big screen timer', () => {
  it('emoji: phone and big screen countdowns differ by less than 1 second on fast and slow devices', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    for (const phone of PHONES) {
      for (const at of [5_000, 5_400, 12_300, 19_700]) {
        setDeviceClock(SERVER + at, phone.offset);
        const big = render(<EmojiProjectorView db={db} eventId={EVENT} />);
        const bigText = (await screen.findByTestId('big-timer-number')).textContent;
        big.unmount();
        setDeviceClock(SERVER + at, -phone.offset);
        const p = render(<EmojiPanel team={team(0)} eventId={EVENT} db={db} />);
        const phoneText = (await screen.findByTestId('emoji-panel-timer')).textContent;
        p.unmount();
        expect(Math.abs(digits(bigText) - digits(phoneText))).toBeLessThan(1);
      }
    }
  });

  it('family feud: phone and big screen countdowns differ by less than 1 second on fast and slow devices', async () => {
    const qid = Object.keys(FAKE_FEUD_QUESTIONS)[0];
    await openFeudQuestion(db, EVENT, qid, db.now());
    for (const phone of PHONES) {
      for (const at of [5_000, 30_400, 80_300]) {
        setDeviceClock(SERVER + at, phone.offset);
        const big = render(<FeudProjectorView db={db} eventId={EVENT} />);
        const bigText = (await screen.findByTestId('big-timer-number')).textContent;
        big.unmount();
        setDeviceClock(SERVER + at, -phone.offset);
        const p = render(<FamilyFeudPanel team={team(0)} eventId={EVENT} db={db} />);
        const phoneText = (await screen.findByTestId('feud-timer')).textContent;
        p.unmount();
        expect(Math.abs(digits(bigText) - digits(phoneText))).toBeLessThan(1);
      }
    }
  });

  it('shows a bar that empties, marks the last 10 seconds with text as well as color, and shows "Time\'s up" at 0', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    const view = render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const fill = await screen.findByTestId('big-timer-bar-fill');
    const startWidth = parseFloat(fill.style.width);
    expect(startWidth).toBeGreaterThan(95);
    expect(screen.getByTestId('big-timer')).toHaveAttribute('data-urgent', 'false');

    setDeviceClock(SERVER + 12_000, 0);
    await tick();
    const midWidth = parseFloat(screen.getByTestId('big-timer-bar-fill').style.width);
    expect(midWidth).toBeLessThan(startWidth);
    expect(midWidth).toBeGreaterThan(30);

    setDeviceClock(SERVER + 15_000, 0);
    await tick();
    expect(screen.getByTestId('big-timer')).toHaveAttribute('data-urgent', 'true');
    expect(screen.getByTestId('big-timer-number')).toHaveClass('big-timer-urgent');
    expect(screen.getByTestId('big-timer-hurry')).toHaveTextContent('Hurry!');

    setDeviceClock(SERVER + 20_000, 0);
    await tick();
    expect(screen.getByTestId('big-timer-number')).toHaveTextContent("Time's up");
    expect(parseFloat(screen.getByTestId('big-timer-bar-fill').style.width)).toBe(0);
    view.unmount();
  });

  it('shows "N of M teams submitted" for emoji and Family Feud, without naming teams', async () => {
    await openQuestion(db, EVENT, 'fake-1');
    await db.set(emojiAnswersPath(EVENT, 'fake-1') + '/' + teamIds[0], { choice: 'A', at: SERVER + 1000, submittedAt: SERVER + 1000 });
    await db.set(emojiAnswersPath(EVENT, 'fake-1') + '/' + teamIds[1], { choice: 'B', at: SERVER + 1000, submittedAt: SERVER + 1000 });
    await db.set(emojiAnswersPath(EVENT, 'fake-1') + '/gone-team', { choice: 'B', at: SERVER + 1000, submittedAt: SERVER + 1000 });
    const view = render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const line = await screen.findByTestId('big-timer-answered');
    expect(line).toHaveTextContent('2 of 4 teams submitted');
    const names = Object.values((await db.get<Record<string, { name: string }>>(base + '/teams')) ?? {}).map((t) => t.name);
    for (const n of names) expect(screen.getByTestId('big-timer').textContent).not.toContain(n);
    view.unmount();

    const qid = Object.keys(FAKE_FEUD_QUESTIONS)[0];
    await openFeudQuestion(db, EVENT, qid, db.now());
    await db.set(feudSubmissionsPath(EVENT, qid) + '/' + teamIds[0], { boxes: ['a', 'b', 'c', 'd', 'e'], updatedAt: SERVER, submittedAt: SERVER });
    await db.set(feudSubmissionsPath(EVENT, qid) + '/' + teamIds[1], { boxes: ['only one', '', '', '', ''], updatedAt: SERVER });
    render(<FeudProjectorView db={db} eventId={EVENT} />);
    expect(await screen.findByTestId('big-timer-answered')).toHaveTextContent('1 of 4 teams submitted');
  });

  it('sound is off by default; with sound off nothing plays and nothing breaks', async () => {
    const ctor = vi.fn();
    vi.stubGlobal('AudioContext', ctor);
    await openQuestion(db, EVENT, 'fake-1');
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const btn = await screen.findByTestId('big-timer-sound');
    expect(btn).toHaveTextContent('Sound on');
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    setDeviceClock(SERVER + 21_000, 0);
    await tick();
    expect(screen.getByTestId('big-timer-number')).toHaveTextContent("Time's up");
    expect(ctor).not.toHaveBeenCalled();
  });

  it('with sound blocked or missing, turning sound on shows no error and the timer keeps working', async () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('blocked');
        }
      },
    );
    await openQuestion(db, EVENT, 'fake-1');
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const btn = await screen.findByTestId('big-timer-sound');
    const user = userEvent.setup();
    await act(async () => {
      await user.click(btn);
    });
    expect(btn).toHaveTextContent('Sound off');
    setDeviceClock(SERVER + 21_000, 0);
    await tick();
    expect(screen.getByTestId('big-timer-number')).toHaveTextContent("Time's up");
    expect(screen.queryByRole('alert')).toBeNull();
    cleanup();

    vi.stubGlobal('AudioContext', undefined);
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const btn2 = await screen.findByTestId('big-timer-sound');
    await act(async () => {
      await user.click(btn2);
    });
    expect(btn2).toHaveTextContent('Sound off');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('with sound on: a soft tick in the last 5 seconds and one tone at 0, made with the Web Audio API', async () => {
    const started: number[] = [];
    class FakeCtx {
      state = 'running';
      currentTime = 0;
      destination = {};
      resume() {
        return Promise.resolve();
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { value: 0 },
          connect() {},
          start() {
            started.push(1);
          },
          stop() {},
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          connect() {},
        };
      }
    }
    vi.stubGlobal('AudioContext', FakeCtx);
    await openQuestion(db, EVENT, 'fake-1');
    render(<EmojiProjectorView db={db} eventId={EVENT} />);
    const btn = await screen.findByTestId('big-timer-sound');
    const user = userEvent.setup();
    await act(async () => {
      await user.click(btn);
    });
    expect(started.length).toBe(0);
    for (const s of [15, 16, 17, 18, 19]) {
      setDeviceClock(SERVER + s * 1000, 0);
      await tick();
    }
    expect(started.length).toBe(5);
    setDeviceClock(SERVER + 20_000, 0);
    await tick();
    expect(started.length).toBe(6);
    await tick(1000);
    expect(started.length).toBe(6);
  });

  it('respects reduce motion: no growing in the last seconds', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/components/BigTimer.tsx', 'utf8'));
    const reduced = src.slice(src.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('transform: none');
  });

  it('pins the Time is up text to row 1 and the answered count to row 2 on wide screens', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/components/BigTimer.tsx', 'utf8'));
    const done = src.slice(src.indexOf('  .big-timer-done {'));
    expect(done.slice(0, done.indexOf('}'))).toMatch(/grid-row: 1;/);
    const foot = src.slice(src.indexOf('  .big-timer-foot {'));
    expect(foot.slice(0, foot.indexOf('}'))).toMatch(/grid-row: 2;/);
  });

  it('keeps the Time is up text inside its row and hides the empty bar on every width', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('src/components/BigTimer.tsx', 'utf8'));
    const text = src.slice(src.indexOf('.big-timer-done-text {'));
    expect(text.slice(0, text.indexOf('}'))).toMatch(/line-height: 1;/);
    expect(text.slice(0, text.indexOf('}'))).toMatch(/padding-bottom/);
    expect(src.indexOf('.big-timer-done ~ .big-timer-bar')).toBeLessThan(src.indexOf('@media (min-width: 700px) {'));
  });
});
