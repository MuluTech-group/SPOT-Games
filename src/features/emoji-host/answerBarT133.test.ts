import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// T133 (#337): after the emoji reveal on the big screen, the answer stands on a green bar.
// jsdom has no layout, so the real sizes are checked in tests/e2e/emoji-reveal-t133.spec.ts.
const css = readFileSync('src/features/emoji-host/emoji-host.css', 'utf8');
const tokens = readFileSync('src/styles/tokens.css', 'utf8');

describe('T133 emoji reveal green bar', () => {
  it('changes the grid only after the reveal, from 900px up', () => {
    expect(css).toContain(".emoji-screen.emoji-screen-question[data-phase='revealed'] {");
    expect(css).toContain('grid-template-rows: auto 9vh 5vh 0 0 auto minmax(0, 1fr) auto;');
  });

  it('puts the answer on a green bar with white text, from tokens', () => {
    const start = css.indexOf("[data-phase='revealed'] > .emoji-screen-answer {");
    expect(start).toBeGreaterThan(0);
    const rule = css.slice(start, css.indexOf('}', start));
    expect(rule).toContain('background: var(--answer-bar)');
    expect(rule).toContain('color: var(--on-answer-bar)');
    expect(rule).toContain('justify-self: stretch');
    for (const name of ['--answer-bar:', '--answer-bar-top:', '--answer-bar-bottom:', '--on-answer-bar:']) {
      expect(tokens).toContain(name);
    }
  });

  it('uses no fixed color in the feature CSS', () => {
    const start = css.indexOf('/* ===== T133');
    expect(start).toBeGreaterThan(0);
    expect(css.slice(start, css.indexOf('/* ===== T74')).replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });
});
