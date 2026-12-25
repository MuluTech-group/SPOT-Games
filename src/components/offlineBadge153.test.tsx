import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import App from '../App';

// #153: at phone widths the offline badge shows "Offline" so it does not cover "SPOT Games".
// The full "Offline - changes will sync" stays available to screen readers.

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');

describe('#153 offline badge on narrow phones', () => {
  it('keeps the full offline message in the status while offering the short "Offline"', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { level: 1, name: 'SPOT Games' });
    const badge = document.querySelector('.app-header .connection-badge')!;
    expect(badge.querySelector('.connection-label-short')).toBeNull();

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    const full = badge.querySelector('.connection-label-full');
    const short = badge.querySelector('.connection-label-short');
    expect(full).toHaveTextContent('Offline - changes will sync');
    expect(full).not.toHaveAttribute('aria-hidden');
    expect(short).toHaveTextContent('Offline');
    expect(short).toHaveAttribute('aria-hidden', 'true');
    // Existing checks look for the full text in the status.
    expect(screen.getByRole('status')).toHaveTextContent('Offline - changes will sync');

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(badge.querySelector('.connection-label-short')).toBeNull();
    expect(badge).toHaveTextContent('Online');
  });

  it('shows only the short label on phone widths and hides the full one visually, not from readers', () => {
    const css = read('./brand/brand.css');
    const block = css.match(/@media \(max-width: 480px\) \{([\s\S]*?)\n\}\n?$/);
    expect(block, 'narrow phone rule').not.toBeNull();
    const narrow = block![1];
    expect(narrow).toMatch(/\.app-header \.connection-badge \.connection-label-short \{\s*display: inline;/);
    const fullRule = narrow.match(/\.app-header \.connection-badge \.connection-label-full \{([^}]*)\}/);
    expect(fullRule).not.toBeNull();
    expect(fullRule![1]).toMatch(/clip: rect\(0 0 0 0\)/);
    expect(fullRule![1]).not.toMatch(/display:\s*none/);
    expect(fullRule![1]).not.toMatch(/visibility:\s*hidden/);
    // Wider screens keep the full message visible.
    expect(css).toMatch(/\.connection-label-short \{\s*display: none;/);
  });
});
