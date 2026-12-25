import { GamePointsBoxes } from '../../components/GamePointsBoxes';
import { useId, useState, type FormEvent } from 'react';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { SuggestInput } from '../../components/SuggestInput';
import { BIBLE_BOOK_NAMES, findBook, formatReference } from '../../lib/domain/bible';
import { useWordList } from '../../lib/domain/wordLists';
import type { GamePanelProps } from '../team-page/GameArea';
import { useDbValue } from '../team-page/useDbValue';
import { WordSuggestBox } from './WordSuggestBox';
import {
  VERSE_GAME_NAME,
  VERSE_WORD_LIST_ID,
  loadVerseDraft,
  readSubmission,
  saveVerseDraft,
  submitVerse,
  verseSubmissionPath,
  type VerseDraft,
  type VerseSubmission,
} from './verseData';
import './verse-panel.css';

export { VERSE_GAME_ID } from './verseData';

export interface VersePanelProps extends GamePanelProps {
  /** Database to use (defaults to the app-wide db). */
  db?: Db;
}

const EMPTY_DRAFT: VerseDraft = { book: '', chapter: 0, verse: 0, text: '' };

function draftOf(submission: VerseSubmission | null): VerseDraft {
  if (!submission) return EMPTY_DRAFT;
  const { book, chapter, verse, text } = submission;
  return { book, chapter, verse, text };
}

function sameDraft(a: VerseDraft, b: VerseDraft): boolean {
  return a.book === b.book && a.chapter === b.chapter && a.verse === b.verse && a.text.trim() === b.text.trim();
}

function numbersTo(max: number): number[] {
  return Array.from({ length: max }, (_, i) => i + 1);
}

/** Leader panel for "Unscramble the verse". Shown on the team page while the verse is open. */
export default function VersePanel({ team, eventId, db = appDb }: VersePanelProps) {
  const stored = useDbValue<unknown>(db, verseSubmissionPath(team.id, eventId));
  return (
    <div className="game-panel verse-panel" data-testid="verse-panel">
      <GamePointsBoxes db={db} eventId={eventId} gameId="verse" place="phone" />
      <h3>{VERSE_GAME_NAME}</h3>
      <p className="verse-lock-note">This locks when Game 1 starts.</p>
      {typeof team.packetNumber !== 'number' ? (
        <p role="status" className="verse-status" data-testid="verse-no-packet">
          Ask check-in to add your packet number.
        </p>
      ) : !stored.loaded ? (
        <p className="muted">Loading…</p>
      ) : (
        <VerseForm
          key={eventId + ':' + team.id}
          db={db}
          eventId={eventId}
          teamId={team.id}
          submission={readSubmission(stored.value)}
        />
      )}
    </div>
  );
}

function VerseForm({
  db,
  eventId,
  teamId,
  submission,
}: {
  db: Db;
  eventId: string;
  teamId: string;
  submission: VerseSubmission | null;
}) {
  const id = useId();
  const { words } = useWordList(db, eventId, VERSE_WORD_LIST_ID);
  /** What was changed on this phone and not submitted yet. */
  const [draft, setDraft] = useState<VerseDraft | null>(() => loadVerseDraft(teamId, eventId));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const form = draft ?? draftOf(submission);
  const book = findBook(form.book);
  const verses = book?.verses[form.chapter - 1] ?? 0;
  const changed = submission === null || !sameDraft(form, draftOf(submission));

  function change(values: Partial<VerseDraft>) {
    const next = { ...form, ...values };
    // The chapters belong to the book, and the verses to the chapter.
    if (values.book !== undefined && findBook(values.book) !== book) next.chapter = 0;
    if (next.chapter !== form.chapter) next.verse = 0;
    setError(null);
    setDraft(next);
    saveVerseDraft(teamId, next, eventId);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!book) return setError('Choose the book from the list.');
    setBusy(true);
    setError(null);
    const sent = form;
    try {
      const result = await submitVerse(db, teamId, { ...sent, book: book.name }, eventId);
      if (!result.ok) return setError(result.error);
      // Keep what was typed while the answer was on its way.
      setDraft((now) => {
        if (now !== null && now !== sent) return now;
        saveVerseDraft(teamId, null, eventId);
        return null;
      });
    } catch {
      setError('Could not submit. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="verse-form" onSubmit={onSubmit} noValidate>
      <label htmlFor={id + '-book'}>Book</label>
      <div
        // "Matt" becomes "Matthew" once the team moves on.
        onBlur={() => {
          if (book && form.book !== book.name) change({ book: book.name });
        }}
      >
        <SuggestInput
          id={id + '-book'}
          value={form.book}
          onChange={(value) => change({ book: value })}
          words={book && form.book === book.name ? [] : BIBLE_BOOK_NAMES}
          placeholder="Start typing"
        />
      </div>
      <div className="verse-numbers">
        <div>
          <label htmlFor={id + '-chapter'}>Chapter</label>
          <select
            id={id + '-chapter'}
            value={form.chapter}
            disabled={!book}
            onChange={(e) => change({ chapter: Number(e.target.value) })}
          >
            <option value={0}>–</option>
            {numbersTo(book?.verses.length ?? 0).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={id + '-verse'}>Verse</label>
          <select
            id={id + '-verse'}
            value={form.verse}
            disabled={verses === 0}
            onChange={(e) => change({ verse: Number(e.target.value) })}
          >
            <option value={0}>–</option>
            {numbersTo(verses).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label htmlFor={id + '-text'}>The verse, in the right order</label>
      <WordSuggestBox id={id + '-text'} value={form.text} onChange={(text) => change({ text })} words={words} />
      {error ? (
        <p role="alert" className="verse-error">
          {error}
        </p>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={busy || !changed}>
        {busy ? 'Sending…' : 'Submit'}
      </button>
      <p role="status" className={'verse-status' + (submission ? ' is-saved' : '')} data-testid="verse-status">
        {submission === null
          ? 'Not submitted yet.'
          : changed
            ? 'Your changes are not submitted yet. Your last answer (' + formatReference(submission) + ') is saved.'
            : 'Saved. You can still edit until Game 1 starts.'}
      </p>
    </form>
  );
}
