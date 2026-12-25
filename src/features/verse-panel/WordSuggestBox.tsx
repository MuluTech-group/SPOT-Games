import { useRef, useState } from 'react';
import { suggest } from '../../lib/domain/suggest';

const MAX_SUGGESTIONS = 4;
/** Letters of a word needed before suggestions appear. */
const MIN_LETTERS = 2;

export interface WordSuggestBoxProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** Broad list of common words, never the words of the team's own verse. */
  words: readonly string[];
  disabled?: boolean;
}

/** Start of the word that ends at the caret. */
function wordStart(text: string, caret: number): number {
  let start = caret;
  while (start > 0 && /[\p{L}'\u2019-]/u.test(text[start - 1])) start -= 1;
  return start;
}

/**
 * Text box that suggests endings for the one word being typed. It never suggests
 * a next word or an order, so it can't give the verse away.
 */
export function WordSuggestBox({ id, value, onChange, words, disabled = false }: WordSuggestBoxProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null);

  const at = caret === null || caret > value.length ? value.length : caret;
  const start = wordStart(value, at);
  const typed = value.slice(start, at);
  const suggestions =
    caret === null || typed.length < MIN_LETTERS
      ? []
      : suggest(typed, words, MAX_SUGGESTIONS + 1)
          .filter((word) => word.toLowerCase() !== typed.toLowerCase())
          .slice(0, MAX_SUGGESTIONS);

  function pick(word: string) {
    // Keep a capital letter the team typed.
    const cased = typed[0] === typed[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word;
    const rest = value.slice(at);
    const inserted = cased + (/^\s/.test(rest) ? '' : ' ');
    onChange(value.slice(0, start) + inserted + rest);
    const next = start + inserted.length;
    setCaret(next);
    requestAnimationFrame(() => {
      box.current?.focus();
      box.current?.setSelectionRange(next, next);
    });
  }

  return (
    <div className="verse-words">
      <textarea
        ref={box}
        id={id}
        rows={4}
        value={value}
        disabled={disabled}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => {
          setCaret(e.target.selectionStart);
          onChange(e.target.value);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
      />
      <div className="verse-word-suggestions" role="group" aria-label="Word suggestions">
        {suggestions.map((word) => (
          <button
            key={word}
            type="button"
            // Keep focus in the text box so the phone keyboard stays open.
            onPointerDown={(e) => e.preventDefault()}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(word)}
          >
            {word}
          </button>
        ))}
      </div>
    </div>
  );
}
