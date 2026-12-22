import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from './routes';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  );
}

describe('routes', () => {
  it.each([
    ['/', 'SPOT Games'],
    ['/checkin', 'Check-in'],
    ['/score', 'Score'],
    ['/score/settings', 'Score settings'],
    ['/host', 'Host'],
    ['/settings', 'Settings'],
    ['/board', 'Leaderboard'],
    ['/t/ABC234', 'Team page'],
  ])('%s shows the title "%s"', (path, title) => {
    renderAt(path);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
  });

  it('shows the team code on /t/:code', () => {
    renderAt('/t/ABC234');
    expect(screen.getByText(/ABC234/)).toBeInTheDocument();
  });

  it('shows a not-found page for unknown URLs', () => {
    renderAt('/does-not-exist');
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });
});
