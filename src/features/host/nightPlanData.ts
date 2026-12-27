import type { Db } from '../../lib/db/types';
import { eventPath } from '../../lib/db/event';

export type NightPlanStatus = 'not-started' | 'now' | 'done';

export interface NightPlanStep {
  id: string;
  name: string;
  status: NightPlanStatus;
  plannedTime?: string;
  path?: string;
}

export interface NightPlanData {
  steps: NightPlanStep[];
  /** True when the host removed every step, so an empty plan is not read back as the default steps. */
  cleared?: boolean;
}

export const NIGHT_PLAN_PAGE_OPTIONS: ReadonlyArray<{ label: string; path: string }> = [
  { label: 'No page link', path: '' },
  { label: 'Check-in', path: '/checkin' },
  { label: 'Emoji puzzles', path: '/host/emoji' },
  { label: 'Family Feud', path: '/host/family-feud' },
  { label: 'Bonus round', path: '/host/bonus' },
  { label: 'Unscramble the verse', path: '/host/verse' },
  { label: 'Winners', path: '/host/winners' },
  { label: 'Scoring', path: '/score' },
  { label: 'Early arrival', path: '/earlybird' },
  { label: 'Big screen', path: '/screen' },
];

export const DEFAULT_NIGHT_PLAN_STEPS: ReadonlyArray<NightPlanStep> = [
  { id: 'checkin', name: 'Check-in', status: 'not-started', path: '/checkin' },
  { id: 'verse', name: 'Unscramble the verse', status: 'not-started', path: '/host/verse' },
  { id: 'emoji', name: 'Emoji puzzles', status: 'not-started', path: '/host/emoji' },
  { id: 'family-feud', name: 'Family Feud', status: 'not-started', path: '/host/family-feud' },
  { id: 'winners', name: 'Winners', status: 'not-started', path: '/host/winners' },
];

export function nightPlanPath(eventId?: string): string {
  return eventPath('settings/nightPlan', eventId);
}

function isStatus(v: unknown): v is NightPlanStatus {
  return v === 'not-started' || v === 'now' || v === 'done';
}

function cloneDefaults(): NightPlanStep[] {
  return DEFAULT_NIGHT_PLAN_STEPS.map((s) => ({ ...s }));
}

/**
 * True for a path inside this app, such as "/host/emoji". Rejects outside sites:
 * "//example.com/", "/\example.com/" (browsers read "\" as "/"), full URLs,
 * and anything with a backslash, whitespace or a colon.
 */
export function isInternalPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const p = value.trim();
  if (!p.startsWith('/')) return false;
  if (p.startsWith('//')) return false;
  if (/[\\\s:]/.test(p)) return false;
  return /^\/[A-Za-z0-9\-._~!$&'()*+,;=@%/]*$/.test(p);
}

/** The stored page link if it is an app path, otherwise undefined. */
function cleanPath(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const p = value.trim();
  return isInternalPath(p) ? p : undefined;
}

function rawStepList(raw: unknown): unknown[] | null {
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw)) return raw;
  const steps = (raw as { steps?: unknown }).steps;
  if (Array.isArray(steps)) return steps;
  // Realtime Database can return an array with gaps as an object keyed by index.
  if (steps && typeof steps === 'object') return Object.values(steps as Record<string, unknown>);
  return null;
}

function isCleared(raw: unknown): boolean {
  return Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw) && (raw as { cleared?: unknown }).cleared === true;
}

/** Normalizes raw DB data at settings/nightPlan into a clean ordered list of steps. */
export function normalizeNightPlan(raw: unknown): NightPlanStep[] {
  if (!raw || typeof raw !== 'object') return cloneDefaults();
  const rawSteps = rawStepList(raw);
  if (!rawSteps) return isCleared(raw) ? [] : cloneDefaults();

  const out: NightPlanStep[] = [];
  const seenIds = new Set<string>();
  let sawNow = false;
  for (let i = 0; i < rawSteps.length; i++) {
    const item = rawSteps[i];
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    let id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : 'step-' + (i + 1);
    while (seenIds.has(id)) id += '-x';
    seenIds.add(id);
    let status: NightPlanStatus = isStatus(rec.status) ? rec.status : 'not-started';
    if (status === 'now') {
      if (sawNow) status = 'not-started';
      else sawNow = true;
    }
    const step: NightPlanStep = { id, name, status };
    if (typeof rec.plannedTime === 'string' && rec.plannedTime.trim()) {
      step.plannedTime = rec.plannedTime.trim();
    }
    const path = cleanPath(rec.path);
    if (path) step.path = path;
    out.push(step);
  }
  return out;
}

/** Marks one step as "now" and ensures no other step is "now". Going back is allowed. */
export function startNightPlanStep(steps: ReadonlyArray<NightPlanStep>, stepId: string): NightPlanStep[] {
  return steps.map((s) => {
    if (s.id === stepId) return { ...s, status: 'now' };
    if (s.status === 'now') return { ...s, status: 'not-started' };
    return { ...s };
  });
}

/** Marks a step as "done" and advances "now" to the next not-started step after it (if any). */
export function doneNightPlanStep(steps: ReadonlyArray<NightPlanStep>, stepId: string): NightPlanStep[] {
  const idx = steps.findIndex((s) => s.id === stepId);
  if (idx < 0) return steps.map((s) => ({ ...s }));
  const next = steps.map((s) => {
    if (s.id === stepId) return { ...s, status: 'done' as NightPlanStatus };
    if (s.status === 'now') return { ...s, status: 'not-started' as NightPlanStatus };
    return { ...s };
  });
  for (let i = idx + 1; i < next.length; i++) {
    if (next[i].status === 'not-started') {
      next[i] = { ...next[i], status: 'now' };
      break;
    }
  }
  return next;
}

/** Sets a step back to "not-started". */
export function resetStepToNotStarted(steps: ReadonlyArray<NightPlanStep>, stepId: string): NightPlanStep[] {
  return steps.map((s) => (s.id === stepId ? { ...s, status: 'not-started' } : { ...s }));
}

/** Moves a step up (-1) or down (+1) in the list. */
export function moveNightPlanStep(
  steps: ReadonlyArray<NightPlanStep>,
  stepId: string,
  direction: -1 | 1,
): NightPlanStep[] {
  const idx = steps.findIndex((s) => s.id === stepId);
  const target = idx + direction;
  if (idx < 0 || target < 0 || target >= steps.length) return steps.map((s) => ({ ...s }));
  const copy = steps.map((s) => ({ ...s }));
  const [moved] = copy.splice(idx, 1);
  copy.splice(target, 0, moved);
  return copy;
}

/** Adds a new step at the end of the plan. */
export function addNightPlanStep(
  steps: ReadonlyArray<NightPlanStep>,
  input: { name: string; plannedTime?: string; path?: string },
  idSeed: string = 'step-' + Date.now().toString(36),
): NightPlanStep[] {
  const name = input.name.trim();
  if (!name) return steps.map((s) => ({ ...s }));
  const existing = new Set(steps.map((s) => s.id));
  let id = idSeed;
  let n = 2;
  while (existing.has(id)) {
    id = idSeed + '-' + n++;
  }
  const step: NightPlanStep = { id, name, status: 'not-started' };
  const time = input.plannedTime?.trim();
  if (time) step.plannedTime = time;
  const path = cleanPath(input.path);
  if (path) step.path = path;
  return [...steps.map((s) => ({ ...s })), step];
}

export interface NightPlanStepPatch {
  name?: string;
  plannedTime?: string;
  path?: string;
}

/** Updates only the fields in the patch (name, plannedTime, path). An empty time or path removes it. */
export function updateNightPlanStep(
  steps: ReadonlyArray<NightPlanStep>,
  stepId: string,
  patch: NightPlanStepPatch,
): NightPlanStep[] {
  return steps.map((s) => {
    if (s.id !== stepId) return { ...s };
    const next: NightPlanStep = { id: s.id, name: s.name, status: s.status };
    if (patch.name !== undefined && patch.name.trim()) next.name = patch.name.trim();
    const time = patch.plannedTime !== undefined ? patch.plannedTime.trim() : s.plannedTime;
    if (time) next.plannedTime = time;
    const path = patch.path !== undefined ? cleanPath(patch.path) : s.path;
    if (path && isInternalPath(path)) next.path = path;
    return next;
  });
}

/** Removes a step by id. */
export function removeNightPlanStep(steps: ReadonlyArray<NightPlanStep>, stepId: string): NightPlanStep[] {
  return steps.filter((s) => s.id !== stepId).map((s) => ({ ...s }));
}

/**
 * One change to the night plan, applied by step id to the list stored now.
 * fromStatus is the status the step had on the page when the host tapped the button.
 */
export type NightPlanAction =
  | { type: 'start'; stepId: string; fromStatus?: NightPlanStatus }
  | { type: 'done'; stepId: string }
  | { type: 'back'; stepId: string }
  | { type: 'add'; step: { id: string; name: string; plannedTime?: string; path?: string } }
  | { type: 'edit'; stepId: string; patch: NightPlanStepPatch }
  | { type: 'move'; stepId: string; direction: -1 | 1 }
  | { type: 'remove'; stepId: string };

/**
 * Applies one action to the current list. Pure. A late or repeated action is safe:
 * Done on a step that is already done, Back on a step that is not "now", or Start on a
 * step whose status changed since the button was shown, leave the plan as it is.
 */
export function applyNightPlanAction(steps: ReadonlyArray<NightPlanStep>, action: NightPlanAction): NightPlanStep[] {
  const copy = () => steps.map((s) => ({ ...s }));
  const find = (id: string) => steps.find((s) => s.id === id);
  switch (action.type) {
    case 'start': {
      const s = find(action.stepId);
      if (!s || s.status === 'now') return copy();
      if (action.fromStatus !== undefined && s.status !== action.fromStatus) return copy();
      return startNightPlanStep(steps, action.stepId);
    }
    case 'done': {
      const s = find(action.stepId);
      if (!s || s.status === 'done') return copy();
      return doneNightPlanStep(steps, action.stepId);
    }
    case 'back': {
      const s = find(action.stepId);
      if (!s || s.status !== 'now') return copy();
      return resetStepToNotStarted(steps, action.stepId);
    }
    case 'add':
      return addNightPlanStep(steps, action.step, action.step.id);
    case 'edit':
      return updateNightPlanStep(steps, action.stepId, action.patch);
    case 'move':
      return moveNightPlanStep(steps, action.stepId, action.direction);
    case 'remove':
      return removeNightPlanStep(steps, action.stepId);
  }
}

function cleanSteps(steps: ReadonlyArray<NightPlanStep>): NightPlanStep[] {
  return steps.map((s) => {
    const item: NightPlanStep = { id: s.id, name: s.name, status: s.status };
    if (s.plannedTime) item.plannedTime = s.plannedTime;
    if (s.path && isInternalPath(s.path)) item.path = s.path;
    return item;
  });
}

/** The value to store for a list. An empty list is stored as { cleared: true } because the database drops empty arrays. */
export function nightPlanValue(steps: ReadonlyArray<NightPlanStep>): NightPlanData {
  const clean = cleanSteps(steps);
  return clean.length ? { steps: clean } : { steps: [], cleared: true };
}

/** Resets every step's status to "not-started" while keeping steps, order, paths, and planned times. */
export function resetNightPlanStatuses(raw: unknown): NightPlanData {
  const steps = normalizeNightPlan(raw).map((s) => {
    const clean: NightPlanStep = { id: s.id, name: s.name, status: 'not-started' };
    if (s.plannedTime) clean.plannedTime = s.plannedTime;
    if (s.path) clean.path = s.path;
    return clean;
  });
  return nightPlanValue(steps);
}

/** Returns the current "now" step, or the first "not-started" step if none is "now". */
export function currentOrNextStep(steps: ReadonlyArray<NightPlanStep>): NightPlanStep | null {
  return steps.find((s) => s.status === 'now') ?? steps.find((s) => s.status === 'not-started') ?? null;
}

/** The bonus round is not a step of the default plan. It is played right after Family Feud. */
const BONUS_PATH = '/host/bonus';
const FAMILY_FEUD_PATH = '/host/family-feud';

/** Returns the next step after the given page path (for the back link on host game pages). */
export function nextStepAfter(steps: ReadonlyArray<NightPlanStep>, currentPath?: string): NightPlanStep | null {
  if (currentPath) {
    let idx = steps.findIndex((s) => s.path === currentPath);
    if (idx < 0 && currentPath === BONUS_PATH) idx = steps.findIndex((s) => s.path === FAMILY_FEUD_PATH);
    if (idx >= 0) {
      for (let i = idx + 1; i < steps.length; i++) {
        if (steps[i].status !== 'done') return steps[i];
      }
      return null;
    }
  }
  const nowIdx = steps.findIndex((s) => s.status === 'now');
  if (nowIdx >= 0) {
    for (let i = nowIdx + 1; i < steps.length; i++) {
      if (steps[i].status !== 'done') return steps[i];
    }
    return null;
  }
  return steps.find((s) => s.status === 'not-started') ?? null;
}

export function statusLabel(status: NightPlanStatus): string {
  if (status === 'now') return 'Now';
  if (status === 'done') return 'Done';
  return 'Not started';
}

export async function saveNightPlan(db: Db, eventId: string | undefined, steps: ReadonlyArray<NightPlanStep>): Promise<void> {
  await db.set(nightPlanPath(eventId), nightPlanValue(steps));
}

/**
 * Applies one action by step id inside a transaction on settings/nightPlan, so it works on
 * the list stored now and never writes back a stale copy from one host's page.
 */
export async function applyNightPlanActionDb(db: Db, eventId: string | undefined, action: NightPlanAction): Promise<void> {
  await db.runTransaction<unknown>(nightPlanPath(eventId), (current) => {
    const steps = normalizeNightPlan(current);
    const next = applyNightPlanAction(steps, action);
    const value = nightPlanValue(next);
    // Keep an empty plan marked as cleared.
    if (!next.length && isCleared(current)) return current as NightPlanData;
    return value;
  });
}
