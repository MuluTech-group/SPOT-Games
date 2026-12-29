import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SuggestInput } from './SuggestInput';

/** Fake list only. */
const words = ['Fake apple', 'Fake apricot', 'Fake banana', 'Fake berry'];

function setup() {
  const done = [vi.fn(), vi.fn()];
  function Harness() {
    const [values, setValues] = useState(['', '']);
    return (
      <>
        {values.map((value, i) => (
          <SuggestInput
            key={i}
            value={value}
            onChange={(v) => setValues((old) => old.map((x, n) => (n === i ? v : x)))}
            words={words}
            ariaLabel={'Box ' + (i + 1)}
            onDone={done[i]}
          />
        ))}
        <p>Outside the boxes</p>
      </>
    );
  }
  render(<Harness />);
  const user = userEvent.setup();
  const first = screen.getByRole('combobox', { name: 'Box 1' });
  const second = screen.getByRole('combobox', { name: 'Box 2' });
  return { user, first, second, done };
}

const lists = () => screen.queryAllByRole('listbox', { name: 'Suggestions' });

describe('SuggestInput closes when leaving the box (#290)', () => {
  it('closes each list when moving to another box, tabbing away or tapping outside', async () => {
    const { user, first, second, done } = setup();

    await user.type(first, 'Fake a');
    expect(lists()).toHaveLength(1);
    expect(first).toHaveAttribute('aria-expanded', 'true');

    await user.pointer({ keys: '[TouchA]', target: second });
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(done[0]).toHaveBeenCalledWith('Fake a');
    await user.type(second, 'Fake b');
    expect(lists()).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Fake banana' })).toBeInTheDocument();

    await user.pointer({ keys: '[TouchA]', target: screen.getByText('Outside the boxes') });
    expect(lists()).toHaveLength(0);
    expect(first).toHaveValue('Fake a');
    expect(second).toHaveValue('Fake b');

    await user.click(first);
    await user.tab();
    expect(second).toHaveFocus();
    expect(first).toHaveAttribute('aria-expanded', 'false');
    await user.tab();
    expect(lists()).toHaveLength(0);
  });

  it('closes lists of both boxes when tapping outside without moving focus', () => {
    render(
      <>
        <SuggestInput value="Fake a" onChange={() => {}} words={words} ariaLabel="Box 1" />
        <SuggestInput value="Fake b" onChange={() => {}} words={words} ariaLabel="Box 2" />
        <p>Outside the boxes</p>
      </>,
    );
    expect(lists()).toHaveLength(2);
    fireEvent.pointerDown(screen.getByText('Outside the boxes'), { pointerType: 'touch' });
    expect(lists()).toHaveLength(0);
  });

  it('keeps the list open until a tap on a suggestion picks it', async () => {
    const { user, first, second } = setup();
    await user.type(first, 'Fake a');
    const option = screen.getByRole('option', { name: 'Fake apricot' });
    expect(fireEvent.pointerDown(option, { pointerType: 'touch' })).toBe(false);
    expect(fireEvent.mouseDown(option)).toBe(false);
    expect(option).toBeInTheDocument();
    expect(first).toHaveFocus();
    fireEvent.click(option);
    expect(first).toHaveValue('Fake apricot');
    expect(lists()).toHaveLength(0);

    await user.pointer({ keys: '[TouchA]', target: second });
    await user.type(second, 'Fake b');
    await user.pointer({ keys: '[TouchA]', target: screen.getByRole('option', { name: 'Fake berry' }) });
    expect(second).toHaveValue('Fake berry');
    expect(lists()).toHaveLength(0);
  });

  it('keeps arrow keys, Enter and Escape working', async () => {
    const { user, first, second } = setup();
    await user.type(first, 'Fake a');
    await user.keyboard('{ArrowUp}{ArrowDown}{ArrowDown}{Enter}');
    expect(first).toHaveValue('Fake apricot');
    expect(lists()).toHaveLength(0);

    await user.type(second, 'Fake b');
    await user.keyboard('{ArrowDown}{Escape}');
    expect(lists()).toHaveLength(0);
    expect(second).toHaveValue('Fake b');

    await user.type(second, 'a');
    expect(screen.getByRole('option', { name: 'Fake banana' })).toBeInTheDocument();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(second).toHaveValue('Fake banana');
    expect(lists()).toHaveLength(0);
  });
});
