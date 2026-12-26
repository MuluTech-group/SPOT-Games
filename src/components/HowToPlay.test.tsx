import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryDb } from '../lib/db/memoryDb';
import GameArea, { type GamePanelEntry } from '../features/team-page/GameArea';
import { gamePanels } from '../features/team-page/gamePanels';
import { gameStatusPath } from '../features/team-page/gameStatus';
import type { Team } from '../lib/domain/types';

const EVENT = 'how-to-test';
const team: Team & { id: string } = {
  id: 't1',
  color: 'blue',
  number: 1,
  name: 'Blue-1',
  code: 'AAAAAA',
  leaderGuestId: null,
  createdAt: 0,
};

function TypingPanel() {
  const [text, setText] = useState('');
  return <input aria-label="Answer" value={text} onChange={(e) => setText(e.target.value)} />;
}

async function openGames(panels: readonly GamePanelEntry[]) {
  const db = createMemoryDb();
  for (const p of panels) await db.set(gameStatusPath(EVENT, p.id), 'open');
  render(<GameArea team={team} eventId={EVENT} db={db} panels={panels} />);
  await screen.findAllByRole('button', { name: /^How to Play/ });
  return db;
}

describe('How to Play', () => {
  it('every game has its own bar, closed at first, that opens and closes by tap', async () => {
    const user = userEvent.setup();
    // The bonus round shows its rules on its own card, before it starts.
    const panels = gamePanels.filter((p) => !p.ownHowToPlay);
    await openGames(panels.map((p) => ({ ...p, Panel: TypingPanel })));
    for (const p of panels) {
      const bar = screen.getByRole('button', { name: p.howToPlay.title });
      expect(bar).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByText(p.howToPlay.steps[0])).not.toBeVisible();
      await user.click(bar);
      expect(bar).toHaveAttribute('aria-expanded', 'true');
      for (const step of p.howToPlay.steps) expect(screen.getByText(step)).toBeVisible();
      await user.click(bar);
      expect(screen.getByText(p.howToPlay.steps[0])).not.toBeVisible();
    }
  });

  it('works with the keyboard and keeps what was typed', async () => {
    const user = userEvent.setup();
    await openGames([{ ...gamePanels[1], Panel: TypingPanel }]);
    await user.type(screen.getByLabelText('Answer'), 'half an answer');
    await user.tab({ shift: true });
    const bar = screen.getByRole('button', { name: /^How to Play/ });
    expect(bar).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(bar).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByLabelText('Answer')).toHaveValue('half an answer');
  });

  it('the game changing never opens or closes it', async () => {
    const user = userEvent.setup();
    const entry = { ...gamePanels[1], Panel: TypingPanel };
    const db = await openGames([entry]);
    const bar = screen.getByRole('button', { name: /^How to Play/ });
    await user.click(bar);
    await act(() => db.set('events/' + EVENT + '/games/' + entry.id + '/currentQuestionId', 'q2'));
    expect(bar).toHaveAttribute('aria-expanded', 'true');
    await user.click(bar);
    await act(() => db.set('events/' + EVENT + '/games/' + entry.id + '/currentQuestionId', 'q3'));
    expect(bar).toHaveAttribute('aria-expanded', 'false');
  });
});
