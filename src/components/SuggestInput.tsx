import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { DEFAULT_MAX_SUGGESTIONS, DEFAULT_MIN_LETTERS, suggest, typedLength } from '../lib/domain/suggest';

/**
 * Text box with suggestions under it (T19).
 * Suggestions appear after `minLetters` typed letters. Tapping one (or choosing
 * it with the arrow keys and Enter) fills the box and closes the list.
 * Leaving the box or tapping outside also closes the list.
 * Free typing is always allowed and never blocked.
 * `words` must be a broad word list, never a question's answers.
 */
export interface SuggestInputProps {
  value: string;
  onChange: (value: string) => void;
  words: readonly string[];
  /** Letters needed before suggestions appear. Default 2. */
  minLetters?: number;
  disabled?: boolean;
  id?: string;
  placeholder?: string;
  /** Accessible name for the text box. */
  ariaLabel?: string;
  /** Maximum number of suggestions. Default 4. */
  maxSuggestions?: number;
  /** Words that are not suggested. Typing them is still possible. */
  hidden?: { count: number; has: (word: string) => boolean };
  /** Called with the text when the person leaves the box or chooses a suggestion. */
  onDone?: (value: string) => void;
  /** Id of the message that says what is wrong with the text. */
  errorId?: string;
}

const wrapStyle: CSSProperties = { position: 'relative', width: '100%', maxWidth: '100%' };

const inputStyle: CSSProperties = {
  width: '100%',
  minHeight: 44,
  fontSize: 16, // 16px stops phones from zooming in on focus
  padding: '0.5rem 0.75rem',
  border: '1px solid var(--line-control)',
  borderRadius: 'var(--radius-control)',
  background: 'var(--surface)',
  color: 'var(--text)',
  boxSizing: 'border-box',
};

const listStyle: CSSProperties = {
  listStyle: 'none',
  margin: '0.25rem 0 0',
  padding: 0,
  border: '1px solid var(--line)',
  borderRadius: 'var(--radius-control)',
  background: 'var(--surface)',
  color: 'var(--text)',
  boxShadow: 'var(--shadow-card)',
  overflow: 'hidden',
};

const optionStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  width: '100%',
  minHeight: 44,
  padding: '0.5rem 0.75rem',
  border: 'none',
  borderBottom: '1px solid var(--line)',
  background: 'transparent',
  color: 'var(--text)',
  fontSize: 16,
  textAlign: 'left',
  cursor: 'pointer',
  boxSizing: 'border-box',
};

export function SuggestInput({
  value,
  onChange,
  words,
  minLetters = DEFAULT_MIN_LETTERS,
  disabled = false,
  id,
  placeholder,
  ariaLabel,
  maxSuggestions = DEFAULT_MAX_SUGGESTIONS,
  hidden,
  onDone,
  errorId,
}: SuggestInputProps) {
  const autoId = useId();
  const inputId = id ?? `suggest-${autoId}`;
  const listId = `${inputId}-list`;
  // The text for which the list was closed (after a pick or Escape).
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  // Closed because the person left the box or tapped outside.
  const [left, setLeft] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const enough = typedLength(value) >= minLetters;
  const suggestions = !left && !disabled && enough && closedFor !== value 
    ? suggest(value, words, maxSuggestions + (hidden?.count ?? 0))
        .filter((word) => !hidden?.has(word))
        .slice(0, maxSuggestions)
    : [];
  const open = suggestions.length > 0;
  const activeIndex = active < suggestions.length ? active : -1;

  useEffect(() => {
    if (!open) return;
    function onOutside(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && wrapRef.current?.contains(target)) return;
      setLeft(true);
      setActive(-1);
    }
    document.addEventListener('pointerdown', onOutside, true);
    return () => document.removeEventListener('pointerdown', onOutside, true);
  }, [open]);

  function pick(word: string) {
    onChange(word);
    setClosedFor(word);
    setActive(-1);
    onDone?.(word);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (!open) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((activeIndex + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex <= 0 ? suggestions.length - 1 : activeIndex - 1);
    } else if (event.key === 'Enter') {
      if (activeIndex >= 0) {
        event.preventDefault();
        pick(suggestions[activeIndex]);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setClosedFor(value);
      setActive(-1);
    }
  }

  return (
    <div ref={wrapRef} style={wrapStyle} className="suggest-input">
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        style={inputStyle}
        onChange={(event) => {
          setClosedFor(null);
          setLeft(false);
          setActive(-1);
          onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => setLeft(false)}
        onClick={() => setLeft(false)}
        onBlur={(event) => {
          setLeft(true);
          setActive(-1);
          onDone?.(event.target.value);
        }}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label="Suggestions" style={listStyle}>
          {suggestions.map((word, index) => (
            <li
              key={word}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              style={{
                ...optionStyle,
                background: index === activeIndex ? 'var(--surface-soft)' : 'transparent',
                borderBottom: index === suggestions.length - 1 ? 'none' : optionStyle.borderBottom,
              }}
              // Keep focus in the text box so the phone keyboard stays open.
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(word)}
            >
              {word}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
