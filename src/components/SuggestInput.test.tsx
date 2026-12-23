import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SuggestInput } from './SuggestInput';
import { DEMO_FRUIT_WORDS } from '../lib/domain/wordLists';

/** Fake list only. */
const fruits = DEMO_FRUIT_WORDS;

function Harness({ words = fruits, disabled = false }: { words?: readonly string[]; disabled?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <>
      <SuggestInput value={value} onChange={setValue} words={words} disabled={disabled} ariaLabel="Answer" />
      <output data-testid="value">{value}</output>
    </>
  );
}

const box = () => screen.getByRole('combobox', { name: 'Answer' });
const options = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('SuggestInput', () => {
  it('shows nothing for 1 letter', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'a');
    expect(options()).toEqual([]);
  });

  it('shows up to 4 alphabetical suggestions after 2 letters', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'ap');
    expect(options()).toEqual(['1 Apple', '2 Apple', 'Apple', 'Apricot']);
  });

  it('"app" finds "1 Apple" and "2 Apple"', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'app');
    expect(options()).toContain('1 Apple');
    expect(options()).toContain('2 Apple');
  });

  it('keeps free text that is not in the list', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'zzqx my own answer');
    expect(screen.getByTestId('value')).toHaveTextContent('zzqx my own answer');
    expect(options()).toEqual([]);
  });

  it('turns off the phone autocorrect, spell check and autocomplete', () => {
    render(<Harness />);
    const input = box();
    expect(input).toHaveAttribute('autocorrect', 'off');
    expect(input).toHaveAttribute('spellcheck', 'false');
    expect(input).toHaveAttribute('autocomplete', 'off');
  });

  it('tapping a suggestion fills the box and closes the list', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'app');
    await user.click(screen.getByRole('option', { name: '2 Apple' }));
    expect(screen.getByTestId('value')).toHaveTextContent('2 Apple');
    expect(options()).toEqual([]);
  });

  it('arrow keys and Enter choose a suggestion', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'app');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('2 Apple');
    expect(options()).toEqual([]);
  });

  it('Enter without a highlighted suggestion keeps the typed text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.type(box(), 'app{Enter}');
    expect(screen.getByTestId('value')).toHaveTextContent('app');
  });

  it('shows no suggestions when disabled', async () => {
    const user = userEvent.setup();
    render(<Harness disabled />);
    expect(box()).toBeDisabled();
    await user.type(box(), 'app');
    expect(options()).toEqual([]);
  });
});
