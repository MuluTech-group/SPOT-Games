import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(process.cwd(), 'src/styles/tokens.css'), 'utf8');

/** The tokens of one `{ ... }` block, by name. */
function tokensOf(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error('No block for ' + selector);
  const block = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m): [string, string] => [m[1], m[2].trim()]),
  );
}

const light = tokensOf(":root[data-theme='light']");
const darkOnly = tokensOf(":root[data-theme='dark']");
// Dark takes what it does not set from :root, as in the browser.
const themes = { light, dark: { ...light, ...darkOnly } };

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('Not a #rrggbb color: ' + hex);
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

const TINTS = ['blue', 'green', 'amber', 'purple', 'red', 'orange', 'grey', 'teal'];
const CHOICES = ['a', 'b', 'c', 'd'];

/** [text or shape, background, smallest contrast] */
const PAIRS: [string, string, number][] = [
  ...['text', 'text-soft', 'text-muted', 'link'].flatMap((t): [string, string, number][] => [
    [t, 'bg', 4.5],
    [t, 'surface', 4.5],
  ]),
  ['text', 'surface-soft', 4.5],
  ['text', 'row-top', 4.5],
  ['text-muted', 'row-top', 4.5],
  ['on-primary', 'primary', 4.5],
  // .btn-primary:hover
  ['on-primary', 'text-soft', 4.5],
  // Error and status text, and .btn-danger, sit straight on the page or on a card.
  ...['red-fg', 'green-fg'].flatMap((t): [string, string, number][] => [
    [t, 'bg', 4.5],
    [t, 'surface', 4.5],
  ]),
  ...TINTS.flatMap((c): [string, string, number][] => [
    [c + '-fg', c + '-bg', 4.5],
    ['text', c + '-bg', 4.5],
    ['text-soft', c + '-bg', 4.5],
  ]),
  ...CHOICES.flatMap((c): [string, string, number][] => [
    ['text', 'choice-' + c + '-bg', 4.5],
    ['on-choice-' + c, 'choice-' + c, 4.5],
  ]),
  ...['gold', 'silver', 'bronze'].map((c): [string, string, number] => ['text', c + '-bg', 4.5]),
  ['line-control', 'bg', 3],
  ['line-control', 'surface', 3],
  ['timer', 'bg', 3],
  ['timer', 'surface', 3],
];

describe.each(Object.entries(themes))('%s tokens', (_name, tokens) => {
  it.each(PAIRS)('%s on %s has a contrast of at least %s', (fg, bg, min) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(min);
  });
});

it('dark sets no token that light does not have', () => {
  expect(Object.keys(darkOnly).filter((name) => !(name in light))).toEqual([]);
});
