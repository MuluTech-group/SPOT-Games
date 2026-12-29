import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { createMemoryDb } from '../../lib/db/memoryDb';
import type { Team } from '../../lib/domain/types';
import NicknameCard from './NicknameCard';

const teamPageCss = readFileSync('src/features/team-page/team-page.css', 'utf8');

const EVENT = 'test-event';
const team: Team & { id: string } = {
  id: 'a',
  color: 'blue',
  number: 1,
  name: 'Blue',
  code: 'AAAAAA',
  leaderGuestId: null,
  createdAt: 0,
};

function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(selector + ' {');
  if (start < 0) return '';
  const end = css.indexOf('}', start);
  return css.slice(start, end);
}

describe('#159 nickname Save button on a narrow phone', () => {
  it('keeps the Save button at its natural width with the label on one line', () => {
    // The team page sets min-width: 0 and overflow-wrap: anywhere on every child,
    // which let the Save button shrink until "Save" broke as "Sav" / "e".
    const page = ruleBody(teamPageCss, '.team-page');
    expect(page).toContain('overflow-wrap: anywhere');
    const button = ruleBody(teamPageCss, '.team-nickname-card .team-nickname-row .btn');
    expect(button).toMatch(/flex:\s*0 0 auto/);
    expect(button).toMatch(/white-space:\s*nowrap/);
    expect(button).toMatch(/min-width:\s*max-content/);
  });

  it('shows the Save button in the nickname row, and the confirm step with its two buttons', async () => {
    const db = createMemoryDb();
    render(<NicknameCard db={db} eventId={EVENT} team={team} viewOnly={false} />);
    const save = await screen.findByTestId('nickname-save');
    expect(save).toHaveTextContent('Save');
    expect(save.closest('.team-nickname-row')).not.toBeNull();
    expect(save.parentElement?.querySelector('[data-testid=nickname-input]')).not.toBeNull();

    await userEvent.type(screen.getByTestId('nickname-input'), 'Bright Lantern Lions');
    await userEvent.click(save);
    const confirm = await screen.findByTestId('nickname-confirm');
    expect(confirm).toHaveTextContent('Save "Bright Lantern Lions" as your team name? You can\'t change it later.');
    expect(screen.getByTestId('nickname-confirm-yes')).toHaveTextContent('Yes, save');
    expect(confirm.querySelectorAll('button')).toHaveLength(2);
  });
});
