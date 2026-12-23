import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// T43 (#103): layout rules that keep the leader tip readable and the projector
// views inside the window. jsdom has no layout, so the real sizes are checked
// in a browser; these tests only guard the CSS rules.
const read = (p: string) => readFileSync(p, 'utf8');
const rule = (css: string, selector: string) => {
  const i = css.lastIndexOf('\n' + selector + ' {');
  if (i < 0) return '';
  return css.slice(i, css.indexOf('}', i));
};

describe('T43 screen fit', () => {
  it('gives the leader tip and its button a dark text color and keeps "Got it" on one line', () => {
    const css = read('src/features/team-page/team-page.css');
    const tip = rule(css, '.team-tip');
    expect(tip).toContain('color: var(--color-text)');
    expect(tip).not.toContain('--color-ink');
    const btn = rule(css, '.team-tip button');
    expect(btn).toContain('color: var(--color-text)');
    expect(btn).toContain('white-space: nowrap');
    // The color variable used must exist.
    expect(read('src/styles/index.css')).toContain('--color-text:');
  });

  it('sizes the emoji projector row by the emoji count and does not rely on nowrap', () => {
    const css = read('src/features/emoji-host/emoji-host.css');
    const emojis = rule(css, '.emoji-screen-emojis');
    expect(emojis).toContain('--emoji-count');
    expect(emojis).toMatch(/font-size: min\(\d+vh, calc\(90vw \/ \(var\(--emoji-count\) \* 1\.35\)\)\)/);
    expect(emojis).not.toContain('white-space: nowrap');
    expect(rule(css, '.emoji-screen-emoji-row')).not.toContain('nowrap');
    expect(rule(css, '.emoji-screen-emojis-two')).toContain('font-size: min(11vh, calc(90vw / (var(--emoji-count) * 1.35)))');
    const opts = rule(css, '.emoji-screen-options');
    expect(opts).toContain('font-size: min(3.3vw, 4.3vh)');
    expect(opts).toContain('max-width: none');
    expect(rule(css, '.emoji-screen-answer')).toContain('font-size: min(3.6vw, 4.6vh)');
    expect(rule(css, '.emoji-screen')).toContain('position: fixed');
  });

  it('sizes the Family Feud projector view by height and uses two balanced columns', () => {
    const css = read('src/features/family-feud-host/family-feud.css');
    expect(rule(css, '.feud-screen')).toContain('position: fixed');
    const board = rule(css, '.feud-screen-board');
    expect(board).toMatch(/font-size: min\([^)]*vh[^)]*\)/);
    expect(board).toContain('columns: 2');
    expect(rule(css, '.feud-screen-question')).toMatch(/font-size: min\([^)]*vh[^)]*\)/);
  });
});
