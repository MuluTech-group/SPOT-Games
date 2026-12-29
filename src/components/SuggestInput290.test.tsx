import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

afterEach(() => {
  vi.useRealTimers();
});

const lists = () => screen.queryAllByRole('listbox', { name: 'Suggestions' });

describe('SuggestInput closes when leaving the box (#290)', () => {
  it('closes each list when moving to another box, tabbing away or tapping outside', async () => {
    const { user, first, second, done } = setup();

    await user.type(first, 'Fake a');
    expect(lists()).toHaveLength(1);
    expect(first).toHaveAttribute('aria-expanded', 'true');

    await user.pointer({ keys: '[TouchA]', target: second });
    await waitFor(() => expect(first).toHaveAttribute('aria-expanded', 'false'));
    expect(done[0]).toHaveBeenCalledWith('Fake a');
    await user.type(second, 'Fake b');
    expect(lists()).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Fake banana' })).toBeInTheDocument();

    await user.pointer({ keys: '[TouchA]', target: screen.getByText('Outside the boxes') });
    await waitFor(() => expect(lists()).toHaveLength(0));
    expect(first).toHaveValue('Fake a');
    expect(second).toHaveValue('Fake b');

    await user.click(first);
    await user.tab();
    expect(second).toHaveFocus();
    expect(first).toHaveAttribute('aria-expanded', 'false');
    await user.tab();
    expect(lists()).toHaveLength(0);
  });

  it('closes lists of both boxes when tapping outside without moving focus', async () => {
    render(
      <>
        <SuggestInput value="Fake a" onChange={() => {}} words={words} ariaLabel="Box 1" />
        <SuggestInput value="Fake b" onChange={() => {}} words={words} ariaLabel="Box 2" />
        <p>Outside the boxes</p>
      </>,
    );
    expect(lists()).toHaveLength(2);
    const outside = screen.getByText('Outside the boxes');
    fireEvent.pointerDown(outside, { pointerType: 'touch' });
    expect(lists()).toHaveLength(2);
    fireEvent.pointerUp(outside, { pointerType: 'touch' });
    expect(lists()).toHaveLength(2);
    fireEvent.click(outside);
    await waitFor(() => expect(lists()).toHaveLength(0));
  });

  it.each(['mouse', 'touch'])('keeps the list until the %s click reaches its target', async (pointerType) => {
    const seen: number[] = [];
    render(
      <>
        <SuggestInput value="Fake a" onChange={() => {}} words={words} ariaLabel="Box 1" />
        <button type="button" onClick={() => seen.push(lists().length)}>Submit answers</button>
      </>,
    );
    const first = screen.getByRole('combobox', { name: 'Box 1' });
    const submit = screen.getByRole('button', { name: 'Submit answers' });
    act(() => first.focus());
    expect(lists()).toHaveLength(1);

    fireEvent.pointerDown(submit, { pointerType });
    expect(lists()).toHaveLength(1);
    if (pointerType === 'mouse') act(() => submit.focus());
    expect(lists()).toHaveLength(1);
    fireEvent.pointerUp(submit, { pointerType });
    if (pointerType === 'touch') act(() => submit.focus());
    expect(lists()).toHaveLength(1);
    fireEvent.click(submit);
    expect(seen).toEqual([1]);
    await waitFor(() => expect(lists()).toHaveLength(0));
  });

  it.each(['pointerUp', 'pointerCancel'] as const)('closes after %s when no click follows', (end) => {
    vi.useFakeTimers();
    render(
      <>
        <SuggestInput value="Fake a" onChange={() => {}} words={words} ariaLabel="Box 1" />
        <p>Outside the boxes</p>
      </>,
    );
    const outside = screen.getByText('Outside the boxes');
    fireEvent.pointerDown(outside, { pointerType: 'touch' });
    act(() => vi.advanceTimersByTime(1000));
    expect(lists()).toHaveLength(1);
    fireEvent[end](outside, { pointerType: 'touch' });
    expect(lists()).toHaveLength(1);
    act(() => vi.advanceTimersByTime(500));
    expect(lists()).toHaveLength(0);
  });

  it('closes at once when a blur happens without a press', () => {
    const { first } = setup();
    fireEvent.change(first, { target: { value: 'Fake a' } });
    act(() => first.focus());
    expect(lists()).toHaveLength(1);
    act(() => first.blur());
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
