import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import type { Db } from '../../lib/db/types';
import { useDbValue } from '../board/useBoard';
import {
  NIGHT_PLAN_PAGE_OPTIONS,
  applyNightPlanActionDb,
  currentOrNextStep,
  nightPlanPath,
  normalizeNightPlan,
  statusLabel,
  type NightPlanAction,
  type NightPlanStep,
  type NightPlanStepPatch,
} from './nightPlanData';

export interface NightPlanCardProps {
  db: Db;
  eventId: string;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

type StepFields = { name: string; plannedTime: string; path: string };

function fieldsOf(s: NightPlanStep): StepFields {
  return { name: s.name, plannedTime: s.plannedTime ?? '', path: s.path ?? '' };
}

let addCounter = 0;
function newStepId(): string {
  addCounter = (addCounter + 1) % 1296;
  return 'step-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6) + addCounter.toString(36);
}

export function NightPlanCard({ db, eventId }: NightPlanCardProps) {
  const id = useId();
  const raw = useDbValue<unknown>(db, nightPlanPath(eventId));
  const steps = normalizeNightPlan(raw.value);
  const topStep = currentOrNextStep(steps);

  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, StepFields>>({});
  // The values each step had when the host started editing it. Save sends only the fields that differ from these.
  const [originals, setOriginals] = useState<Record<string, StepFields>>({});
  const [newName, setNewName] = useState('');
  const [newTime, setNewTime] = useState('');
  const [newPath, setNewPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function persist(action: NightPlanAction) {
    setBusy(true);
    setError(null);
    try {
      await applyNightPlanActionDb(db, eventId, action);
    } catch (e) {
      setError('Could not save night plan: ' + errText(e));
    } finally {
      setBusy(false);
    }
  }

  function enterEdit() {
    const map: Record<string, StepFields> = {};
    for (const s of steps) map[s.id] = fieldsOf(s);
    setDrafts(map);
    setOriginals(map);
    setEditing(true);
  }

  function draftOf(s: NightPlanStep) {
    return drafts[s.id] ?? fieldsOf(s);
  }

  function setDraftField(stepId: string, step: NightPlanStep, field: 'name' | 'plannedTime' | 'path', value: string) {
    const cur = draftOf(step);
    // A step added by another host after Edit plan was opened: its values now are the starting point.
    if (!originals[stepId]) setOriginals((prev) => (prev[stepId] ? prev : { ...prev, [stepId]: fieldsOf(step) }));
    setDrafts((prev) => ({ ...prev, [stepId]: { ...cur, [field]: value } }));
  }

  async function onSaveStep(step: NightPlanStep) {
    const d = draftOf(step);
    const o = originals[step.id] ?? fieldsOf(step);
    const patch: NightPlanStepPatch = {};
    if (d.name !== o.name) {
      if (!d.name.trim()) {
        setError('Step name cannot be empty.');
        return;
      }
      patch.name = d.name;
    }
    if (d.plannedTime !== o.plannedTime) patch.plannedTime = d.plannedTime;
    if (d.path !== o.path) patch.path = d.path;
    if (Object.keys(patch).length === 0) {
      setError(null);
      return;
    }
    await persist({ type: 'edit', stepId: step.id, patch });
    // The saved values are the new starting point for the next Save.
    setOriginals((prev) => ({ ...prev, [step.id]: { ...d } }));
  }

  async function onAddStep(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) {
      setError('Enter a step name.');
      return;
    }
    await persist({ type: 'add', step: { id: newStepId(), name: newName, plannedTime: newTime, path: newPath } });
    setNewName('');
    setNewTime('');
    setNewPath('');
  }

  return (
    <section className="host-section night-plan-card" aria-labelledby={id + '-title'} data-testid="night-plan">
      <div className="night-plan-header">
        <h2 id={id + '-title'}><Icon name="clock" size={20} /> Night plan</h2>
        <button
          type="button"
          className="btn"
          onClick={() => (editing ? setEditing(false) : enterEdit())}
          aria-expanded={editing}
        >
          {editing ? 'Done editing' : 'Edit plan'}
        </button>
      </div>

      {error ? (
        <p role="alert" className="host-error">
          {error}
        </p>
      ) : null}

      {topStep ? (
        <div className="night-plan-focus" data-testid="night-plan-focus">
          <div className="night-plan-focus-info">
            <span className={'night-plan-badge night-plan-badge-' + topStep.status}>
              {topStep.status === 'now' ? 'Now' : 'Next up'}
            </span>
            <strong className="night-plan-focus-name" data-testid="night-plan-current-name">
              {topStep.name}
            </strong>
            {topStep.plannedTime ? <span className="muted night-plan-time">{topStep.plannedTime}</span> : null}
          </div>
          <div className="night-plan-actions">
            {topStep.path ? (
              <Link className="btn btn-primary" to={topStep.path}>
                Open page
              </Link>
            ) : null}
            {topStep.status === 'now' ? (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void persist({ type: 'done', stepId: topStep.id })}
              >
                Done
              </button>
            ) : (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void persist({ type: 'start', stepId: topStep.id, fromStatus: topStep.status })}
              >
                Start
              </button>
            )}
          </div>
        </div>
      ) : steps.length > 0 ? (
        <p className="muted" data-testid="night-plan-all-done">
          All steps done.
        </p>
      ) : (
        <p className="muted">No steps yet. Tap Edit plan to add one.</p>
      )}

      <ol className="night-plan-list" data-testid="night-plan-list">
        {steps.map((step, index) => {
          const d = draftOf(step);
          return (
            <li
              key={step.id}
              className={'night-plan-step night-plan-step-' + step.status}
              data-testid={'night-plan-step-' + step.id}
              data-status={step.status}
            >
              {!editing ? (
                <div className="night-plan-row">
                  <div className="night-plan-row-main">
                    <span className={'night-plan-badge night-plan-badge-' + step.status}>
                      {statusLabel(step.status)}
                    </span>
                    <span className="night-plan-name">{step.name}</span>
                    {step.plannedTime ? <span className="muted night-plan-time">{step.plannedTime}</span> : null}
                  </div>
                  <div className="night-plan-actions">
                    {step.path ? (
                      <Link className="btn" to={step.path}>
                        Open
                      </Link>
                    ) : null}
                    {step.status !== 'now' ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void persist({ type: 'start', stepId: step.id, fromStatus: step.status })}
                      >
                        Start
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void persist({ type: 'back', stepId: step.id })}
                      >
                        Back
                      </button>
                    )}
                    {step.status !== 'done' ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => void persist({ type: 'done', stepId: step.id })}
                      >
                        Done
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="night-plan-edit-row">
                  <div className="night-plan-edit-fields">
                    <label className="night-plan-field">
                      <span className="muted">Step</span>
                      <input
                        type="text"
                        value={d.name}
                        aria-label={'Name for ' + step.name}
                        onChange={(e) => setDraftField(step.id, step, 'name', e.target.value)}
                      />
                    </label>
                    <label className="night-plan-field">
                      <span className="muted">Time</span>
                      <input
                        type="text"
                        value={d.plannedTime}
                        placeholder="e.g. 7:00 PM"
                        aria-label={'Planned time for ' + step.name}
                        onChange={(e) => setDraftField(step.id, step, 'plannedTime', e.target.value)}
                      />
                    </label>
                    <label className="night-plan-field">
                      <span className="muted">Page</span>
                      <select
                        value={d.path}
                        aria-label={'Page for ' + step.name}
                        onChange={(e) => setDraftField(step.id, step, 'path', e.target.value)}
                      >
                        {NIGHT_PLAN_PAGE_OPTIONS.map((opt) => (
                          <option key={opt.path || 'none'} value={opt.path}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="night-plan-actions">
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void onSaveStep(step)}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy || index === 0}
                      aria-label={'Move ' + step.name + ' up'}
                      onClick={() => void persist({ type: 'move', stepId: step.id, direction: -1 })}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy || index === steps.length - 1}
                      aria-label={'Move ' + step.name + ' down'}
                      onClick={() => void persist({ type: 'move', stepId: step.id, direction: 1 })}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      aria-label={'Remove ' + step.name}
                      onClick={() => void persist({ type: 'remove', stepId: step.id })}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {editing ? (
        <form className="night-plan-add" onSubmit={(e) => void onAddStep(e)}>
          <h3>Add step</h3>
          <div className="night-plan-edit-fields">
            <label className="night-plan-field">
              <span className="muted">Step name</span>
              <input
                type="text"
                value={newName}
                placeholder="e.g. Announcements"
                onChange={(e) => setNewName(e.target.value)}
              />
            </label>
            <label className="night-plan-field">
              <span className="muted">Planned time (optional)</span>
              <input
                type="text"
                value={newTime}
                placeholder="e.g. 8:15 PM"
                onChange={(e) => setNewTime(e.target.value)}
              />
            </label>
            <label className="night-plan-field">
              <span className="muted">Page</span>
              <select value={newPath} onChange={(e) => setNewPath(e.target.value)}>
                {NIGHT_PLAN_PAGE_OPTIONS.map((opt) => (
                  <option key={opt.path || 'none'} value={opt.path}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Add step
          </button>
        </form>
      ) : null}
    </section>
  );
}
