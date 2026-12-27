import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryDb } from '../lib/db/memoryDb';
import type { Db } from '../lib/db/types';
import { seedDemoEvent } from '../lib/domain/seed';
import { openVerse } from '../features/verse-panel/verseData';
import type { Team } from '../lib/domain/types';
import VersePanel from '../features/verse-panel';
import { GamePointsBoxes } from './GamePointsBoxes';

// #198: the "Points in this game" and "Still to win" boxes were white with light text in dark mode.
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
const css = read('src/components/gamePoints.css').replace(/\/\*[\s\S]*?\*\//g, '');
const tokensCss = read('src/styles/tokens.css');

/** Declarations of the rule whose selector list contains exactly `selector`. */
function ruleOf(selector: string): Record<string, string> {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(',').map((s) => s.trim());
    if (selectors.includes(selector)) {
      return Object.fromEntries(
        [...m[2].matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((d): [string, string] => [d[1], d[2].trim()]),
      );
    }
  }
  throw new Error('No rule for ' + selector);
}

function tokensOf(selector: string): Record<string, string> {
  const start = tokensCss.indexOf(selector);
  const block = tokensCss.slice(tokensCss.indexOf('{', start) + 1, tokensCss.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m): [string, string] => [m[1], m[2].trim()]),
  );
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const tokenName = (value: string | undefined) => /^var\(--([\w-]+)\)$/.exec(value ?? '')?.[1];

describe('#198 game points boxes use theme tokens', () => {
  const box = ruleOf('.game-points-box');

  it('paints the box with the surface and text tokens, with no fixed color', () => {
    expect(tokenName(box.background ?? box['background-color'])).toBe('surface');
    expect(tokenName(box.color)).toBe('text');
    // No fixed colors (#fff, rgb(), named colors) anywhere in the box rule.
    for (const value of Object.values(box)) {
      expect(value).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
      expect(value).not.toMatch(/\b(white|black)\b/i);
    }
  });

  it('does not let the label or value set their own color, so they use the box text color', () => {
    for (const selector of ['.game-points-label', '.game-points-value']) {
      let rule: Record<string, string>;
      try {
        rule = ruleOf(selector);
      } catch {
        rule = {};
      }
      expect(rule.color).toBeUndefined();
    }
  });

  it.each([
    ['light', tokensOf(":root[data-theme='light']")],
    ['dark', { ...tokensOf(":root[data-theme='light']"), ...tokensOf(":root[data-theme='dark']") }],
  ])('has at least 4.5:1 contrast between the box text and background in the %s theme', (_name, tokens) => {
    const fg = tokens[tokenName(box.color)!];
    const bg = tokens[tokenName(box.background ?? box['background-color'])!];
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('#198 game points boxes render', () => {
  const EVENT = 'points-b198-test';
  const base = 'events/' + EVENT;
  let db: Db;

  beforeEach(async () => {
    db = createMemoryDb();
    await seedDemoEvent(db, { teams: 3, eventId: EVENT });
  });

  it.each(['phone', 'screen'] as const)('renders both boxes on the %s, without a speed bonus line for the verse (T91)', async (place) => {
    await openVerse(db, EVENT);
    render(<GamePointsBoxes db={db} eventId={EVENT} gameId="verse" place={place} />);
    const points = await screen.findByTestId('game-points');
    expect(points).toHaveClass('game-points-' + place);
    expect(points.querySelectorAll('.game-points-box')).toHaveLength(2);
    expect(screen.getByTestId('game-points-in-game')).toHaveTextContent('Points in this game10');
    expect(screen.getByTestId('game-points-still')).toHaveTextContent('Still to win10');
    expect(screen.queryByTestId('game-points-note')).toBeNull();
  });

  it.each(['emoji', 'family-feud'] as const)('keeps the speed bonus line for %s', async (gameId) => {
    await db.set(base + '/games/' + gameId + '/points', { inGame: 20, stillToWin: 20 });
    render(<GamePointsBoxes db={db} eventId={EVENT} gameId={gameId} place="phone" />);
    expect(await screen.findByTestId('game-points-note')).toHaveTextContent('plus speed bonuses');
  });

  it('renders the boxes on a team phone verse panel', async () => {
    await openVerse(db, EVENT);
    const teams = (await db.get<Record<string, Team>>(base + '/teams')) ?? {};
    const id = Object.keys(teams)[0];
    render(<VersePanel team={{ ...teams[id], id }} eventId={EVENT} db={db} />);
    await waitFor(() => expect(screen.getByTestId('game-points')).toHaveClass('game-points-phone'));
    expect(screen.getByTestId('game-points-in-game')).toHaveTextContent('Points in this game');
    expect(screen.getByTestId('game-points-still')).toHaveTextContent('Still to win');
  });
});
