import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// T49 (#117), owner addition: Family Feud on the projector must be readable from the back of the
// room, also with the side leaderboard. jsdom has no layout, so the real sizes are measured in a
// browser; these tests only guard the CSS rules that give those sizes.
const css = readFileSync('src/features/family-feud-host/family-feud.css', 'utf8');

describe('T49 Family Feud projector sizes', () => {
  it('keeps the question at least 40px, answers at least 30px and points at least 22px', () => {
    expect(css).toContain('font-size: max(40px, min(4.6cqi, 6vh))');
    expect(css).toContain('font-size: max(30px, min(3.4cqi, 4.6vh))');
    expect(css).toContain('font-size: max(22px, 0.74em)');
  });

  it('centers the question and makes it larger while it is shown alone', () => {
    expect(css).toMatch(/\.feud-screen\[data-phase='shown'\] \{\s*justify-content: center;/);
    expect(css).toContain('font-size: max(56px, min(7cqi, 9vh))');
  });

  it('lays 10 answers out as two columns of five even rows', () => {
    expect(css).toMatch(/display: grid;\s*grid-auto-flow: column;/);
    expect(css).toContain('grid-template-rows: repeat(5, minmax(0, 1fr))');
    expect(css).toContain(".feud-screen-board li[data-shown='true']");
  });

  it('keeps the bottom padding of the board unchanged unless the #124 menu bar sets --app-top-offset', () => {
    expect(css).toContain('var(--app-top-offset, 0px)');
  });
});
