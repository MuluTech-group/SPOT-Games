import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from './App';
import { isDemoMode } from './lib/db';

describe('App shell', () => {
  afterEach(() => {
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
  });

  it('shows the home page, and the DEMO MODE banner when no Firebase env vars are set', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'SPOT Games' })).toBeInTheDocument();
    if (isDemoMode) {
      expect(screen.getByText('DEMO MODE - data not saved')).toBeInTheDocument();
    } else {
      expect(screen.queryByText('DEMO MODE - data not saved')).not.toBeInTheDocument();
    }
  });

  it('shows the offline badge in the header when the network goes off', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { level: 1, name: 'SPOT Games' });
    expect(screen.getByRole('status')).toHaveTextContent('Online');
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Offline - changes will sync');
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Online');
  });
});
