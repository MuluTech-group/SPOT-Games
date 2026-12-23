import { useState, type ComponentType, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Db } from '../../lib/db/types';
import { db as appDb } from '../../lib/db';
import { EVENT_ID } from '../../lib/db/event';
import { PinGate } from '../auth/PinGate';
import { eventPath } from '../../lib/db/event';
import { useDbValue } from '../team-page/useDbValue';
import {
  CHOICES,
  EMOJI_LEVELS,
  emojiContentPath,
  emojiGamePath,
  levelLabel,
  levelScoring,
  type Choice,
  type EmojiLevel,
  type EmojiQuestion,
} from '../emoji-host/emojiData';
import { verseContentPath, verseStatusPath } from '../verse-panel/verseData';
import {
  LIVE_VERSE_MESSAGE,
  blankEmojiQuestion,
  deleteEmojiQuestion,
  deleteVerseQuestion,
  duplicateEmojiQuestion,
  duplicateVerseQuestion,
  exportEmoji,
  exportVerses,
  importEmoji,
  importVerses,
  liveEmojiQuestionId,
  moveEmojiQuestion,
  moveVerseQuestion,
  parseEmojiImport,
  parseVerseImport,
  readEmojiList,
  readVerseList,
  verseListPath,
  saveEmojiQuestion,
  saveVerseQuestion,
  setEmojiReady,
  setVerseReady,
  type Result,
} from './questionsData';
import { FeudTab } from './FeudTab';
import './questions.css';

export interface QuestionBoardPageProps {
  db?: Db;
  eventId?: string;
}

interface TabProps {
  db: Db;
  eventId: string;
}

interface TabDef {
  id: string;
  label: string;
  Component: ComponentType<TabProps>;
}

/** Tabs of the question board. Later tickets add a tab by adding one entry here. */
const QUESTION_TABS: readonly TabDef[] = [
  { id: 'emoji', label: 'Emoji', Component: EmojiTab },
  { id: 'verse', label: 'Scrambled verse', Component: VerseTab },
  { id: 'feud', label: 'Family Feud', Component: FeudTab },
];

/** Question board (/host/questions), behind the staff PIN. */
export default function QuestionBoardPage({ db = appDb, eventId = EVENT_ID }: QuestionBoardPageProps) {
  return (
    <PinGate title="Question board" db={db} eventId={eventId}>
      <QuestionBoard db={db} eventId={eventId} />
    </PinGate>
  );
}

function QuestionBoard({ db, eventId }: TabProps) {
  const [active, setActive] = useState(QUESTION_TABS[0].id);
  const tab = QUESTION_TABS.find((t) => t.id === active) ?? QUESTION_TABS[0];
  const Active = tab.Component;
  return (
    <section className="page question-board" data-testid="question-board">
      <h1>Question board</h1>
      <p className="muted">
        Questions are saved in the database only. <Link to="/host">Back to host</Link>
      </p>
      <div className="qb-tabs" role="tablist" aria-label="Games">
        {QUESTION_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={'qb-tab-' + t.id}
            aria-selected={t.id === tab.id}
            aria-controls={'qb-panel-' + t.id}
            className={'qb-tab' + (t.id === tab.id ? ' is-active' : '')}
            onClick={() => setActive(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={'qb-panel-' + tab.id} aria-labelledby={'qb-tab-' + tab.id} className="qb-panel">
        <Active db={db} eventId={eventId} />
      </div>
    </section>
  );
}


// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function useMessages() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<Result>): Promise<boolean> {
    setMessage(null);
    setError(null);
    try {
      const r = await action();
      if (r.ok) setMessage(r.message);
      else setError(r.error);
      return r.ok;
    } catch {
      setError('Could not save. Check the connection and try again.');
      return false;
    }
  }
  const view = (
    <>
      {error ? (
        <p role="alert" className="qb-error">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="qb-status">
          {message}
        </p>
      ) : null}
    </>
  );
  return { run, view, setError, setMessage };
}

interface RowActionsProps {
  label: string;
  index: number;
  count: number;
  ready: boolean;
  live: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onMove: (delta: number) => void;
  onReady: (ready: boolean) => void;
}

function RowActions({ label, index, count, ready, live, onEdit, onDuplicate, onDelete, onMove, onReady }: RowActionsProps) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="qb-row-actions">
      <label className="qb-ready">
        <input
          type="checkbox"
          role="switch"
          checked={ready}
          disabled={live}
          aria-label={'Ready: ' + label}
          onChange={(e) => onReady(e.target.checked)}
        />
        Ready
      </label>
      <button type="button" className="btn" aria-label={'Move up: ' + label} disabled={index === 0} onClick={() => onMove(-1)}>
        ↑ Up
      </button>
      <button
        type="button"
        className="btn"
        aria-label={'Move down: ' + label}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        ↓ Down
      </button>
      <button type="button" className="btn" aria-label={'Edit: ' + label} disabled={live} onClick={onEdit}>
        Edit
      </button>
      <button type="button" className="btn" aria-label={'Duplicate: ' + label} onClick={onDuplicate}>
        Duplicate
      </button>
      {confirming ? (
        <span className="qb-confirm" role="group" aria-label={'Confirm delete: ' + label}>
          <button
            type="button"
            className="btn qb-danger"
            disabled={live}
            onClick={() => {
              setConfirming(false);
              onDelete();
            }}
          >
            Confirm delete
          </button>
          <button type="button" className="btn" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button type="button" className="btn qb-danger" aria-label={'Delete: ' + label} disabled={live} onClick={() => setConfirming(true)}>
          Delete
        </button>
      )}
    </div>
  );
}

function ImportExport({
  name,
  text,
  exported,
  errors,
  onText,
  onCheck,
  onImport,
  canImport,
  preview,
}: {
  name: string;
  text: string;
  exported: string;
  errors: string[];
  onText: (t: string) => void;
  onCheck: () => void;
  onImport: () => void;
  canImport: boolean;
  preview: ReactNode;
}) {
  const [showExport, setShowExport] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <section className="qb-card" aria-labelledby={'qb-io-' + name}>
      <h3 id={'qb-io-' + name}>Import and export</h3>
      <label htmlFor={'qb-import-' + name}>Paste JSON to import (replaces the list)</label>
      <textarea
        id={'qb-import-' + name}
        rows={6}
        value={text}
        onChange={(e) => onText(e.target.value)}
        spellCheck={false}
      />
      <div className="qb-buttons">
        <button type="button" className="btn" disabled={!text.trim()} onClick={onCheck}>
          Check
        </button>
        <button type="button" className="btn btn-primary" disabled={!canImport} onClick={onImport}>
          Import
        </button>
        <button type="button" className="btn" onClick={() => setShowExport((v) => !v)}>
          {showExport ? 'Hide export' : 'Export'}
        </button>
      </div>
      {errors.length > 0 ? (
        <ul role="alert" className="qb-error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}
      {preview}
      {showExport ? (
        <div className="qb-export">
          <label htmlFor={'qb-export-' + name}>Exported JSON</label>
          <textarea id={'qb-export-' + name} rows={6} readOnly value={exported} spellCheck={false} />
          <button
            type="button"
            className="btn"
            onClick={() => {
              navigator.clipboard?.writeText(exported).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            Copy
          </button>
          {copied ? <span role="status">Copied.</span> : null}
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Emoji tab
// ---------------------------------------------------------------------------

function EmojiTab({ db, eventId }: TabProps) {
  const raw = useDbValue<unknown>(db, emojiContentPath(eventId));
  const game = useDbValue<unknown>(db, emojiGamePath(eventId));
  const scoring = useDbValue<unknown>(db, eventPath('settings/scoring', eventId));
  const list = readEmojiList(raw.value);
  const liveId = liveEmojiQuestionId(game.value);
  const { run, view } = useMessages();

  const [editing, setEditing] = useState<{ originalId: string | null; draft: EmojiQuestion } | null>(null);
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<EmojiQuestion[] | null>(null);
  const [levelFilter, setLevelFilter] = useState<'all' | EmojiLevel>('all');

  const check = () => {
    const r = parseEmojiImport(importText);
    setImportErrors(r.errors);
    setPreview(r.ok ? r.questions : null);
  };

  return (
    <div data-testid="qb-emoji-tab">
      <div className="qb-toolbar">
        <h2>Emoji questions ({list.length})</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ originalId: null, draft: blankEmojiQuestion(list) })}>
          Add question
        </button>
      </div>
      {view}
      {liveId ? <p className="muted">A question is open in the live game; it cannot be changed until the game moves on.</p> : null}

      {editing ? (
        <EmojiForm
          key={editing.originalId ?? 'new'}
          draft={editing.draft}
          isNew={editing.originalId === null}
          onCancel={() => setEditing(null)}
          onSave={async (q) => {
            if (await run(() => saveEmojiQuestion(db, eventId, q, editing.originalId))) setEditing(null);
          }}
        />
      ) : null}

      {raw.loaded && list.length === 0 ? <p className="muted">No emoji questions yet.</p> : null}
      {list.length > 0 ? (
        <div className="qb-level-filter">
          <label htmlFor="qb-emoji-filter">Show level</label>
          <select id="qb-emoji-filter" value={levelFilter} onChange={(e) => setLevelFilter(e.target.value as 'all' | EmojiLevel)}>
            <option value="all">All levels</option>
            {EMOJI_LEVELS.map((l) => (
              <option key={l} value={l}>
                {levelLabel(l)}
              </option>
            ))}
          </select>
          <ul className="muted" data-testid="qb-emoji-level-counts">
            {EMOJI_LEVELS.map((l) => {
              const inLevel = list.filter((q) => q.level === l);
              return (
                <li key={l}>
                  {levelLabel(l)}: {inLevel.filter((q) => q.selected !== false).length} of {inLevel.length} selected · {levelScoring(scoring.value as never, l).points} points
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <ol className="qb-list" data-testid="qb-emoji-list">
        {list.map((q, index) => {
          if (levelFilter !== 'all' && q.level !== levelFilter) return null;
          const live = liveId !== null && liveId === q.id;
          const label = 'question ' + (index + 1);
          return (
            <li key={q.id} className={'qb-item' + (live ? ' is-live' : '')} data-testid="qb-emoji-item" data-id={q.id}>
              <div className="qb-item-main">
                <span className="qb-emojis">{q.emojis}</span>
                <span className="muted">
                  {q.id} · {levelLabel(q.level)} · answer {q.answer}
                  {q.selected === false ? ' · not ready' : ''}
                  {live ? ' · live now' : ''}
                </span>
              </div>
              <RowActions
                label={label}
                index={index}
                count={list.length}
                ready={q.selected !== false}
                live={live}
                onEdit={() =>
                  setEditing({
                    originalId: q.id,
                    draft: { ...q, options: { A: q.options?.A ?? '', B: q.options?.B ?? '', C: q.options?.C ?? '', D: q.options?.D ?? '' } },
                  })
                }
                onDuplicate={() => run(() => duplicateEmojiQuestion(db, eventId, q.id))}
                onDelete={() => run(() => deleteEmojiQuestion(db, eventId, q.id))}
                onMove={(d) => run(() => moveEmojiQuestion(db, eventId, q.id, d))}
                onReady={(ready) => run(() => setEmojiReady(db, eventId, q.id, ready))}
              />
            </li>
          );
        })}
      </ol>

      <ImportExport
        name="emoji"
        text={importText}
        exported={exportEmoji(list)}
        errors={importErrors}
        canImport={preview !== null}
        onText={(t) => {
          setImportText(t);
          setPreview(null);
          setImportErrors([]);
        }}
        onCheck={check}
        onImport={async () => {
          if (!preview) return;
          if (await run(() => importEmoji(db, eventId, preview))) {
            setPreview(null);
            setImportText('');
          }
        }}
        preview={
          preview ? (
            <p data-testid="qb-emoji-preview" role="status">
              Ready to import {preview.length} question(s).
            </p>
          ) : null
        }
      />
    </div>
  );
}

function EmojiForm({
  draft,
  isNew,
  onSave,
  onCancel,
}: {
  draft: EmojiQuestion;
  isNew: boolean;
  onSave: (q: EmojiQuestion) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState<EmojiQuestion>(draft);
  const set = (patch: Partial<EmojiQuestion>) => setQ((prev) => ({ ...prev, ...patch }));
  return (
    <form
      className="qb-card qb-form"
      aria-label={isNew ? 'New emoji question' : 'Edit emoji question'}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(q);
      }}
    >
      <h3>{isNew ? 'New emoji question' : 'Edit emoji question'}</h3>
      <label htmlFor="qb-emoji-id">Id</label>
      <input id="qb-emoji-id" value={q.id} onChange={(e) => set({ id: e.target.value })} />
      <label htmlFor="qb-emoji-level">Level</label>
      <select id="qb-emoji-level" value={q.level} onChange={(e) => set({ level: e.target.value as EmojiLevel })}>
        {EMOJI_LEVELS.map((l) => (
          <option key={l} value={l}>
            {levelLabel(l)}
          </option>
        ))}
      </select>
      <label htmlFor="qb-emoji-emojis">Emojis</label>
      <input id="qb-emoji-emojis" value={q.emojis} onChange={(e) => set({ emojis: e.target.value })} />
      {CHOICES.map((c: Choice) => (
        <div key={c} className="qb-option">
          <label htmlFor={'qb-emoji-option-' + c}>Option {c}</label>
          <input
            id={'qb-emoji-option-' + c}
            value={q.options[c] ?? ''}
            onChange={(e) => set({ options: { ...q.options, [c]: e.target.value } })}
          />
        </div>
      ))}
      <label htmlFor="qb-emoji-answer">Correct answer</label>
      <select id="qb-emoji-answer" value={q.answer} onChange={(e) => set({ answer: e.target.value as Choice })}>
        {CHOICES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <label htmlFor="qb-emoji-reference">Reference (optional)</label>
      <input id="qb-emoji-reference" value={q.reference ?? ''} onChange={(e) => set({ reference: e.target.value })} />
      <label className="qb-ready">
        <input type="checkbox" checked={q.selected !== false} onChange={(e) => set({ selected: e.target.checked })} />
        Ready
      </label>
      <div className="qb-buttons">
        <button type="submit" className="btn btn-primary">
          Save
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Scrambled verse tab
// ---------------------------------------------------------------------------

function VerseTab({ db, eventId }: TabProps) {
  const raw = useDbValue<unknown>(db, verseContentPath(eventId));
  const storedList = useDbValue<unknown>(db, verseListPath(eventId));
  const status = useDbValue<unknown>(db, verseStatusPath(eventId));
  const list = readVerseList(raw.value, storedList.value);
  const open = status.value === 'open';
  const { run, view } = useMessages();

  const [editing, setEditing] = useState<{ originalId: string | null; reference: string; text: string } | null>(null);
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [preview, setPreview] = useState<ReturnType<typeof parseVerseImport>['questions'] | null>(null);

  return (
    <div data-testid="qb-verse-tab">
      <div className="qb-toolbar">
        <h2>Scrambled verses ({list.length})</h2>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setEditing({ originalId: null, reference: '', text: '' })}
        >
          Add verse
        </button>
      </div>
      <p className="muted">The game uses the verse marked Ready.</p>
      {view}
      {open ? <p className="muted">{LIVE_VERSE_MESSAGE}</p> : null}

      {editing ? (
        <form
          className="qb-card qb-form"
          aria-label={editing.originalId === null ? 'New verse' : 'Edit verse'}
          onSubmit={async (e) => {
            e.preventDefault();
            const { originalId, reference, text } = editing;
            if (await run(() => saveVerseQuestion(db, eventId, { reference, text }, originalId))) setEditing(null);
          }}
        >
          <h3>{editing.originalId === null ? 'New verse' : 'Edit verse'}</h3>
          <label htmlFor="qb-verse-reference">Reference</label>
          <input
            id="qb-verse-reference"
            value={editing.reference}
            onChange={(e) => setEditing({ ...editing, reference: e.target.value })}
          />
          <label htmlFor="qb-verse-text">Verse text</label>
          <textarea
            id="qb-verse-text"
            rows={3}
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
          <div className="qb-buttons">
            <button type="submit" className="btn btn-primary">
              Save
            </button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {raw.loaded && list.length === 0 ? <p className="muted">No verses yet.</p> : null}
      {list.length > 0 && !list.some((q) => q.ready) ? (
        <p className="qb-warning" role="alert" data-testid="qb-verse-none-ready">
          No verse is Ready, so the game has no verse. Switch one verse to Ready.
        </p>
      ) : null}
      <ol className="qb-list" data-testid="qb-verse-list">
        {list.map((q, index) => {
          const live = open && q.ready;
          const label = 'verse ' + (index + 1);
          return (
            <li key={q.id} className={'qb-item' + (live ? ' is-live' : '')} data-testid="qb-verse-item" data-id={q.id}>
              <div className="qb-item-main">
                <strong>{q.reference}</strong>
                <span>{q.text}</span>
                <span className="muted">
                  {q.ready ? 'Ready' : 'Not ready'}
                  {live ? ' · live now' : ''}
                </span>
              </div>
              <RowActions
                label={label}
                index={index}
                count={list.length}
                ready={q.ready}
                live={live}
                onEdit={() => setEditing({ originalId: q.id, reference: q.reference, text: q.text })}
                onDuplicate={() => run(() => duplicateVerseQuestion(db, eventId, q.id))}
                onDelete={() => run(() => deleteVerseQuestion(db, eventId, q.id))}
                onMove={(d) => run(() => moveVerseQuestion(db, eventId, q.id, d))}
                onReady={(ready) => run(() => setVerseReady(db, eventId, q.id, ready))}
              />
            </li>
          );
        })}
      </ol>

      <ImportExport
        name="verse"
        text={importText}
        exported={exportVerses(list)}
        errors={importErrors}
        canImport={preview !== null}
        onText={(t) => {
          setImportText(t);
          setPreview(null);
          setImportErrors([]);
        }}
        onCheck={() => {
          const r = parseVerseImport(importText);
          setImportErrors(r.errors);
          setPreview(r.ok ? r.questions : null);
        }}
        onImport={async () => {
          if (!preview) return;
          if (await run(() => importVerses(db, eventId, preview))) {
            setPreview(null);
            setImportText('');
          }
        }}
        preview={
          preview ? (
            <p data-testid="qb-verse-preview" role="status">
              Ready to import {preview.length} verse(s).
            </p>
          ) : null
        }
      />
    </div>
  );
}
