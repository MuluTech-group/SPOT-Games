import { useState, type ReactNode } from 'react';
import type { Db } from '../../lib/db/types';
import { useDbValue } from '../team-page/useDbValue';
import type { WordList } from '../../lib/domain/wordLists';
import {
  MAX_STAT_LENGTH,
  feudContentPath,
  feudGamePath,
  feudRankPointsPath,
  readRankPoints,
  readStoredQuestions,
  type FeudContentQuestion,
} from '../family-feud-host/feudData';
import type { Result } from './questionsData';
import {
  MULTIPLIERS,
  applyListWords,
  blankAnswer,
  blankFeudDraft,
  draftFromQuestion,
  duplicateFeudQuestion,
  deleteFeudQuestion,
  exportFeud,
  exportWordLists,
  feudWarnings,
  importFeud,
  importWordLists,
  liveFeudQuestionId,
  moveFeudQuestion,
  newWordListId,
  parseFeudImport,
  parseWordListsImport,
  planListWords,
  questionFromDraft,
  readWordLists,
  saveBoardWordList,
  saveFeudQuestion,
  setFeudReady,
  tryAnswer,
  validateFeudQuestion,
  wordListsPath,
  type FeudDraft,
  type FeudImport,
  type ListWordPlan,
  type WordListMap,
} from './feudBoardData';

interface TabProps {
  db: Db;
  eventId: string;
}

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
  return { run, view };
}

function JsonBox({
  name,
  label,
  exported,
  onImport,
  extra,
}: {
  name: string;
  label: string;
  exported: string;
  onImport: (text: string) => Promise<{ ok: boolean; errors: string[] }>;
  extra?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [showExport, setShowExport] = useState(false);
  return (
    <section className="qb-card" aria-labelledby={'qb-io-' + name}>
      <h4 id={'qb-io-' + name}>{label}</h4>
      <label htmlFor={'qb-import-' + name}>Paste JSON to import</label>
      <textarea id={'qb-import-' + name} rows={5} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
      <div className="qb-buttons">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!text.trim()}
          onClick={async () => {
            const r = await onImport(text);
            setErrors(r.errors);
            if (r.ok) setText('');
          }}
        >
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
      {extra}
      {showExport ? (
        <div className="qb-export">
          <label htmlFor={'qb-export-' + name}>Exported JSON</label>
          <textarea id={'qb-export-' + name} rows={6} readOnly value={exported} spellCheck={false} />
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Family Feud tab
// ---------------------------------------------------------------------------

export function FeudTab({ db, eventId }: TabProps) {
  const raw = useDbValue<unknown>(db, feudContentPath(eventId));
  const game = useDbValue<unknown>(db, feudGamePath(eventId));
  const listsRaw = useDbValue<unknown>(db, wordListsPath(eventId));
  const pointsRaw = useDbValue<unknown>(db, feudRankPointsPath(eventId));
  const list = readStoredQuestions(raw.value);
  const lists = readWordLists(listsRaw.value);
  const rankPoints = readRankPoints(pointsRaw.value);
  const liveId = liveFeudQuestionId(game.value);
  const { run, view } = useMessages();
  const [editing, setEditing] = useState<{ originalId: string | null; draft: FeudDraft } | null>(null);

  return (
    <div data-testid="qb-feud-tab">
      <div className="qb-toolbar">
        <h2>Family Feud questions ({list.length})</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ originalId: null, draft: blankFeudDraft(list, rankPoints) })}>
          Add question
        </button>
      </div>
      {view}
      {liveId ? <p className="muted">A question is open in the live game; it cannot be changed until the game moves on.</p> : null}

      {editing ? (
        <FeudForm
          key={editing.originalId ?? 'new'}
          draft={editing.draft}
          isNew={editing.originalId === null}
          originalId={editing.originalId}
          others={list.filter((q) => q.id !== editing.originalId)}
          lists={lists}
          rankPoints={rankPoints}
          onCancel={() => setEditing(null)}
          onSave={async (q, confirmed) => {
            if (await run(() => saveFeudQuestion(db, eventId, q, editing.originalId, { confirmed }))) setEditing(null);
          }}
        />
      ) : null}

      {raw.loaded && list.length === 0 ? <p className="muted">No Family Feud questions yet.</p> : null}
      <ol className="qb-list" data-testid="qb-feud-list">
        {list.map((q, index) => {
          const live = liveId !== null && liveId === q.id;
          const label = 'question ' + (index + 1);
          return (
            <li key={q.id} className={'qb-item' + (live ? ' is-live' : '')} data-testid="qb-feud-item" data-id={q.id}>
              <div className="qb-item-main">
                <strong>{q.text}</strong>
                <span className="muted">
                  {q.id} · {q.answers.length} answer(s) · {q.multiplier}x · suggestions: {q.wordList ? (lists[q.wordList]?.label ?? q.wordList) : 'off'} ·{' '}
                  {q.ready ? 'Ready' : 'Not ready'}
                  {live ? ' · live now' : ''}
                </span>
                <TryIt question={q} rankPoints={rankPoints} />
              </div>
              <div className="qb-row-actions">
                <label className="qb-ready">
                  <input
                    type="checkbox"
                    role="switch"
                    checked={q.ready}
                    disabled={live}
                    aria-label={'Ready: ' + label}
                    onChange={(e) => run(() => setFeudReady(db, eventId, q.id, e.target.checked))}
                  />
                  Ready
                </label>
                <button type="button" className="btn" aria-label={'Move up: ' + label} disabled={index === 0} onClick={() => run(() => moveFeudQuestion(db, eventId, q.id, -1))}>
                  ↑ Up
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-label={'Move down: ' + label}
                  disabled={index === list.length - 1}
                  onClick={() => run(() => moveFeudQuestion(db, eventId, q.id, 1))}
                >
                  ↓ Down
                </button>
                <button
                  type="button"
                  className="btn"
                  aria-label={'Edit: ' + label}
                  disabled={live}
                  onClick={() => setEditing({ originalId: q.id, draft: draftFromQuestion(q, rankPoints) })}
                >
                  Edit
                </button>
                <button type="button" className="btn" aria-label={'Duplicate: ' + label} onClick={() => run(() => duplicateFeudQuestion(db, eventId, q.id))}>
                  Duplicate
                </button>
                <DeleteButton label={label} disabled={live} onDelete={() => run(() => deleteFeudQuestion(db, eventId, q.id))} />
              </div>
            </li>
          );
        })}
      </ol>

      <section className="qb-card">
        <h3>Import and export Family Feud</h3>
        <JsonBox
          name="feud"
          label={'One file: { "questions": [...], "wordLists": { ... } } (replaces the questions and, if present, the word lists)'}
          exported={exportFeud(list, lists)}
          onImport={async (text) => {
            const parsed: FeudImport = parseFeudImport(text);
            if (!parsed.ok) return { ok: false, errors: parsed.errors };
            const ok = await run(() => importFeud(db, eventId, parsed));
            return { ok, errors: [] };
          }}
        />
      </section>

      <WordListsSection db={db} eventId={eventId} lists={lists} />
    </div>
  );
}

function DeleteButton({ label, disabled, onDelete }: { label: string; disabled: boolean; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="btn qb-danger" aria-label={'Delete: ' + label} disabled={disabled} onClick={() => setConfirming(true)}>
        Delete
      </button>
    );
  }
  return (
    <span className="qb-confirm" role="group" aria-label={'Confirm delete: ' + label}>
      <button
        type="button"
        className="btn qb-danger"
        disabled={disabled}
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
  );
}

function TryIt({ question, rankPoints }: { question: FeudContentQuestion; rankPoints: readonly number[] }) {
  const [typed, setTyped] = useState('');
  const r = typed.trim() ? tryAnswer(typed, question, rankPoints) : null;
  const id = 'qb-feud-try-' + question.id;
  return (
    <div className="qb-try">
      <label htmlFor={id}>Try it</label>
      <input
        id={id}
        type="text"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        value={typed}
        placeholder="Type what a team might type"
        onChange={(e) => setTyped(e.target.value)}
      />
      {r ? (
        <p role="status" data-testid={'qb-feud-try-result-' + question.id}>
          {r.rank !== null ? 'Matches #' + r.rank + ' "' + r.result + '" · ' + r.points + ' point(s)' : 'No match · 0 point(s)'}
        </p>
      ) : null}
    </div>
  );
}

interface Pending {
  question: FeudContentQuestion;
  warnings: string[];
  plan: ListWordPlan;
}

function FeudForm({
  draft,
  isNew,
  originalId,
  others,
  lists,
  rankPoints,
  onSave,
  onCancel,
}: {
  draft: FeudDraft;
  isNew: boolean;
  originalId: string | null;
  others: FeudContentQuestion[];
  lists: WordListMap;
  rankPoints: readonly number[];
  onSave: (q: FeudContentQuestion, confirmed: ReadonlySet<string>) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<FeudDraft>(draft);
  const [errors, setErrors] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const set = (patch: Partial<FeudDraft>) => {
    setD((prev) => ({ ...prev, ...patch }));
    setPending(null);
  };
  const setAnswer = (i: number, patch: Partial<FeudDraft['answers'][number]>) =>
    set({ answers: d.answers.map((a, n) => (n === i ? { ...a, ...patch } : a)) });

  const build = (): FeudContentQuestion => questionFromDraft(d, 0);

  const submit = () => {
    const q = build();
    const errs = validateFeudQuestion(q, others);
    setErrors(errs);
    if (errs.length) return;
    const list = q.wordList ? lists[q.wordList] : null;
    const plan = planListWords(q, list);
    const warnings = feudWarnings(q, lists);
    if (plan.add.length) {
      warnings.push(plan.add.length + ' word(s) from the list will be added to "Not on the board": ' + plan.add.join(', '));
    }
    if (warnings.length || plan.confirm.length) {
      setConfirmed(new Set());
      setPending({ question: q, warnings, plan });
      return;
    }
    onSave(q, new Set());
  };

  const preview = pending ? applyListWords(pending.question, pending.plan, confirmed) : null;

  return (
    <form
      className="qb-card qb-form"
      aria-label={isNew ? 'New Family Feud question' : 'Edit Family Feud question'}
      data-original-id={originalId ?? ''}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label htmlFor="qb-feud-id">Id</label>
      <input id="qb-feud-id" value={d.id} onChange={(e) => set({ id: e.target.value })} />
      <label htmlFor="qb-feud-text">Question</label>
      <textarea id="qb-feud-text" rows={2} value={d.text} onChange={(e) => set({ text: e.target.value })} />

      <div className="qb-feud-options">
        <div>
          <label htmlFor="qb-feud-multiplier">Multiplier</label>
          <select id="qb-feud-multiplier" value={d.multiplier} onChange={(e) => set({ multiplier: Number(e.target.value) })}>
            {MULTIPLIERS.map((m) => (
              <option key={m} value={m}>
                {m}x
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="qb-feud-wordlist">Suggestions</label>
          <select id="qb-feud-wordlist" value={d.wordList} onChange={(e) => set({ wordList: e.target.value })}>
            <option value="">Off</option>
            {Object.keys(lists)
              .sort()
              .map((id) => (
                <option key={id} value={id}>
                  {lists[id].label || id}
                </option>
              ))}
            {d.wordList && !lists[d.wordList] ? <option value={d.wordList}>{d.wordList} (missing)</option> : null}
          </select>
        </div>
        <label className="qb-ready">
          <input type="checkbox" checked={d.ready} onChange={(e) => set({ ready: e.target.checked })} />
          Ready
        </label>
      </div>

      <h4>Answers in rank order ({d.answers.filter((a) => a.text.trim()).length})</h4>
      <ol className="qb-feud-answers" data-testid="qb-feud-answers">
        {d.answers.map((a, i) => (
          <li key={i} className="qb-feud-answer">
            <label htmlFor={'qb-feud-answer-' + i}>Answer {i + 1}</label>
            <input id={'qb-feud-answer-' + i} value={a.text} autoComplete="off" onChange={(e) => setAnswer(i, { text: e.target.value })} />
            <label htmlFor={'qb-feud-aliases-' + i}>Also accept {i + 1} (comma separated)</label>
            <input id={'qb-feud-aliases-' + i} value={a.aliases} autoComplete="off" onChange={(e) => setAnswer(i, { aliases: e.target.value })} />
            <label htmlFor={'qb-feud-points-' + i}>Points {i + 1}</label>
            <input
              id={'qb-feud-points-' + i}
              type="number"
              inputMode="numeric"
              min={0}
              value={a.points}
              onChange={(e) => setAnswer(i, { points: e.target.value })}
            />
            <label htmlFor={'qb-feud-stat-' + i}>Number shown {i + 1} (optional, like 38%, not points)</label>
            <input
              id={'qb-feud-stat-' + i}
              value={a.stat}
              maxLength={MAX_STAT_LENGTH}
              autoComplete="off"
              onChange={(e) => setAnswer(i, { stat: e.target.value })}
            />
            {a.points.trim() !== '' && Number(a.points) !== (rankPoints[i] ?? 0) ? (
              <span className="qb-feud-edited" data-testid={'qb-feud-edited-' + i}>
                edited{' '}
                <button type="button" className="btn" onClick={() => setAnswer(i, { points: String(rankPoints[i] ?? 0) })}>
                  Reset
                </button>
              </span>
            ) : null}
            <button
              type="button"
              className="btn qb-danger"
              aria-label={'Remove answer ' + (i + 1)}
              onClick={() => set({ answers: d.answers.filter((_, n) => n !== i) })}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn"
        onClick={() => set({ answers: [...d.answers, blankAnswer(d.answers.length, rankPoints)] })}
      >
        Add answer row
      </button>

      <label htmlFor="qb-feud-offboard">Not on the board (look-alikes, comma separated)</label>
      <textarea id="qb-feud-offboard" rows={2} value={d.offBoard} onChange={(e) => set({ offBoard: e.target.value })} />

      <label htmlFor="qb-feud-rule">Rule shown with the question (optional, at most 160 characters)</label>
      <input id="qb-feud-rule" value={d.rule ?? ''} autoComplete="off" onChange={(e) => set({ rule: e.target.value })} />
      <label htmlFor="qb-feud-fact">Fun fact (optional, shown on the projector after the reveal)</label>
      <textarea id="qb-feud-fact" rows={2} value={d.fact ?? ''} onChange={(e) => set({ fact: e.target.value })} />
      <label htmlFor="qb-feud-source">Fact source (optional, small print)</label>
      <input id="qb-feud-source" value={d.source ?? ''} autoComplete="off" onChange={(e) => set({ source: e.target.value })} />

      {errors.length ? (
        <ul role="alert" className="qb-error">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      ) : null}

      {pending && preview ? (
        <div className="qb-warning" role="alert" data-testid="qb-feud-warnings">
          <strong>Please check before saving</strong>
          <ul>
            {pending.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          {pending.plan.confirm.length ? (
            <fieldset>
              <legend>These list words already match an answer. Tick a word to add it to "Not on the board" (it would then not score).</legend>
              {pending.plan.confirm.map((c) => (
                <label key={c.word} className="qb-ready">
                  <input
                    type="checkbox"
                    checked={confirmed.has(c.word)}
                    onChange={(e) => {
                      const next = new Set(confirmed);
                      if (e.target.checked) next.add(c.word);
                      else next.delete(c.word);
                      setConfirmed(next);
                    }}
                  />
                  {c.word} (matches #{c.rank} "{c.answer}")
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="qb-buttons">
            <button type="button" className="btn btn-primary" onClick={() => onSave(preview, confirmed)}>
              Save anyway
            </button>
            <button type="button" className="btn" onClick={() => setPending(null)}>
              Back to editing
            </button>
          </div>
        </div>
      ) : (
        <div className="qb-buttons">
          <button type="submit" className="btn btn-primary">
            Save question
          </button>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

function WordListsSection({ db, eventId, lists }: TabProps & { lists: WordListMap }) {
  const ids = Object.keys(lists).sort();
  const [editing, setEditing] = useState<{ originalId: string | null; id: string; label: string; words: string } | null>(null);
  const { run, view } = useMessages();
  return (
    <section className="qb-card" data-testid="qb-wordlists" aria-labelledby="qb-wordlists-title">
      <div className="qb-toolbar">
        <h3 id="qb-wordlists-title">Word lists ({ids.length})</h3>
        <button type="button" className="btn" onClick={() => setEditing({ originalId: null, id: '', label: '', words: '' })}>
          Add word list
        </button>
      </div>
      {view}
      {editing ? (
        <form
          className="qb-form"
          aria-label={editing.originalId === null ? 'New word list' : 'Edit word list'}
          onSubmit={async (e) => {
            e.preventDefault();
            const id = editing.id.trim() || newWordListId(editing.label, ids);
            const list: WordList = { label: editing.label, words: editing.words.split(/[\n,]/) };
            if (await run(() => saveBoardWordList(db, eventId, id, list, editing.originalId))) setEditing(null);
          }}
        >
          <label htmlFor="qb-wl-label">Label</label>
          <input id="qb-wl-label" value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} />
          <label htmlFor="qb-wl-id">Id (used by questions; leave empty to make one from the label)</label>
          <input id="qb-wl-id" value={editing.id} onChange={(e) => setEditing({ ...editing, id: e.target.value })} />
          <label htmlFor="qb-wl-words">Words (one per line)</label>
          <textarea id="qb-wl-words" rows={8} value={editing.words} onChange={(e) => setEditing({ ...editing, words: e.target.value })} spellCheck={false} />
          <div className="qb-buttons">
            <button type="submit" className="btn btn-primary">
              Save word list
            </button>
            <button type="button" className="btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {ids.length === 0 ? <p className="muted">No word lists yet.</p> : null}
      <ul className="qb-list" data-testid="qb-wordlist-list">
        {ids.map((id) => (
          <li key={id} className="qb-item" data-testid="qb-wordlist-item" data-id={id}>
            <div className="qb-item-main">
              <strong>{lists[id].label || id}</strong>
              <span className="muted">
                {id} · {lists[id].words.length} word(s)
              </span>
            </div>
            <div className="qb-row-actions">
              <button
                type="button"
                className="btn"
                aria-label={'Edit word list: ' + (lists[id].label || id)}
                onClick={() => setEditing({ originalId: id, id, label: lists[id].label, words: lists[id].words.join('\n') })}
              >
                Edit
              </button>
            </div>
          </li>
        ))}
      </ul>
      <JsonBox
        name="wordlists"
        label="Import word lists: { id: { label, words } } (adds or replaces these lists)"
        exported={exportWordLists(lists)}
        onImport={async (text) => {
          const parsed = parseWordListsImport(text);
          if (!parsed.ok) return { ok: false, errors: parsed.errors };
          const ok = await run(() => importWordLists(db, eventId, parsed.lists));
          return { ok, errors: [] };
        }}
      />
    </section>
  );
}
