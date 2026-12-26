import { useState } from 'react';
import type { Db } from '../../lib/db/types';
import { BONUS_CHOICES, type BonusChoice } from '../../lib/domain/bonusRound';
import { useDbValue } from '../team-page/useDbValue';
import {
  BONUS_MIN_QUESTIONS,
  bonusContentPath,
  readBonusQuestions,
  readyBonusQuestions,
  type BonusQuestion,
} from '../bonus-host/bonusData';
import {
  blankBonusQuestion,
  deleteBonusQuestion,
  duplicateBonusQuestion,
  exportBonus,
  importBonus,
  moveBonusQuestion,
  parseBonusImport,
  saveBonusQuestion,
  setBonusReady,
} from './bonusBoardData';
import { ImportExport, RowActions } from './boardPieces';
import { BONUS_CHOICE_MAX, BONUS_QUESTION_MAX } from './questionLimits';
import { useMessages } from './useMessages';

/** Questions of the 60 second bonus round (#208). Every tied team gets the ready ones in this order. */
export function BonusTab({ db, eventId }: { db: Db; eventId: string }) {
  const raw = useDbValue<unknown>(db, bonusContentPath(eventId));
  const list = readBonusQuestions(raw.value);
  const ready = readyBonusQuestions(list).length;
  const { run, view } = useMessages();
  const [editing, setEditing] = useState<{ originalId: string | null; draft: BonusQuestion } | null>(null);
  const [importText, setImportText] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [checked, setChecked] = useState<BonusQuestion[] | null>(null);

  return (
    <div data-testid="qb-bonus-tab">
      <div className="qb-toolbar">
        <h2>Bonus round questions ({list.length})</h2>
        <button type="button" className="btn btn-primary" onClick={() => setEditing({ originalId: null, draft: blankBonusQuestion(list) })}>
          Add question
        </button>
      </div>
      <p className="muted">
        Only used when teams are tied for place 1, 2 or 3 after Family Feud. Every team gets the ready questions in this order.
      </p>
      {view}
      {raw.loaded ? (
        <p className={ready < BONUS_MIN_QUESTIONS ? 'qb-warning' : 'muted'} data-testid="qb-bonus-ready">
          {ready} of {list.length} ready.
          {ready < BONUS_MIN_QUESTIONS ? ' Have at least ' + BONUS_MIN_QUESTIONS + ', or a fast team can run out of questions.' : ''}
        </p>
      ) : null}

      {editing ? (
        <BonusForm
          key={editing.originalId ?? 'new'}
          draft={editing.draft}
          isNew={editing.originalId === null}
          onCancel={() => setEditing(null)}
          onSave={async (q) => {
            if (await run(() => saveBonusQuestion(db, eventId, q, editing.originalId))) setEditing(null);
          }}
        />
      ) : null}

      <ol className="qb-list" data-testid="qb-bonus-list">
        {list.map((q, index) => (
          <li key={q.id} className="qb-item" data-testid="qb-bonus-item" data-id={q.id}>
            <div className="qb-item-main">
              <strong>{q.question}</strong>
              <span className="muted">
                {q.id} · {BONUS_CHOICES.map((c) => c + ' ' + q.choices[c]).join(' · ')} · answer {q.answer}
                {q.ready === false ? ' · not ready' : ''}
              </span>
            </div>
            <RowActions
              label={'question ' + (index + 1)}
              index={index}
              count={list.length}
              ready={q.ready !== false}
              live={false}
              onEdit={() => setEditing({ originalId: q.id, draft: q })}
              onDuplicate={() => run(() => duplicateBonusQuestion(db, eventId, q.id))}
              onDelete={() => run(() => deleteBonusQuestion(db, eventId, q.id))}
              onMove={(d) => run(() => moveBonusQuestion(db, eventId, q.id, d))}
              onReady={(on) => run(() => setBonusReady(db, eventId, q.id, on))}
            />
          </li>
        ))}
      </ol>

      <ImportExport
        name="bonus"
        text={importText}
        exported={exportBonus(list)}
        errors={errors}
        canImport={checked !== null}
        onText={(t) => {
          setImportText(t);
          setChecked(null);
          setErrors([]);
        }}
        onCheck={() => {
          const r = parseBonusImport(importText);
          setErrors(r.errors);
          setChecked(r.errors.length === 0 ? r.questions : null);
        }}
        onImport={async () => {
          if (checked && (await run(() => importBonus(db, eventId, checked)))) {
            setChecked(null);
            setImportText('');
          }
        }}
        preview={
          checked ? (
            <p data-testid="qb-bonus-preview" role="status">
              Ready to import {checked.length} question(s).
            </p>
          ) : null
        }
      />
    </div>
  );
}

function BonusForm({
  draft,
  isNew,
  onSave,
  onCancel,
}: {
  draft: BonusQuestion;
  isNew: boolean;
  onSave: (q: BonusQuestion) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState<BonusQuestion>(draft);
  const set = (patch: Partial<BonusQuestion>) => setQ((prev) => ({ ...prev, ...patch }));
  const title = isNew ? 'New bonus question' : 'Edit bonus question';
  return (
    <form
      className="qb-card qb-form"
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault();
        onSave(q);
      }}
    >
      <h3>{title}</h3>
      <label htmlFor="qb-bonus-id">Id</label>
      <input id="qb-bonus-id" value={q.id} onChange={(e) => set({ id: e.target.value })} />
      <label htmlFor="qb-bonus-question">Question (at most {BONUS_QUESTION_MAX} letters)</label>
      <input
        id="qb-bonus-question"
        maxLength={BONUS_QUESTION_MAX}
        value={q.question}
        onChange={(e) => set({ question: e.target.value })}
      />
      {BONUS_CHOICES.map((c) => (
        <div key={c} className="qb-option">
          <label htmlFor={'qb-bonus-choice-' + c}>Choice {c}</label>
          <input
            id={'qb-bonus-choice-' + c}
            maxLength={BONUS_CHOICE_MAX}
            value={q.choices[c]}
            onChange={(e) => set({ choices: { ...q.choices, [c]: e.target.value } })}
          />
        </div>
      ))}
      <label htmlFor="qb-bonus-answer">Correct answer</label>
      <select id="qb-bonus-answer" value={q.answer} onChange={(e) => set({ answer: e.target.value as BonusChoice })}>
        {BONUS_CHOICES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <label className="qb-ready">
        <input type="checkbox" checked={q.ready !== false} onChange={(e) => set({ ready: e.target.checked })} />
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
