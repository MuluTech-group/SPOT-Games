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
}

export const NIGHT_PLAN_PAGE_OPTIONS: ReadonlyArray<{ label: string; path: string }> = [
  { label: 'No page link', path: '' },
  { label: 'Check-in', path: '/checkin' },
  { label: 'Emoji puzzles', path: '/host/emoji' },
  { label: 'Family Feud', path: '/host/family-feud' },
  { label: 'Scrambled verse', path: '/host/verse' },
  { label: 'Winners', path: '/host/winners' },
  { label: 'Scoring', path: '/score' },
  { label: 'Early bird', path: '/earlybird' },
  { label: 'Big screen', path: '/screen' },
];

export const DEFAULT_NIGHT_PLAN_STEPS: ReadonlyArray<NightPlanStep> = [
  { id: 'checkin', name: 'Check-in', status: 'not-started', path: '/checkin' },
  { id: 'emoji', name: 'Emoji puzzles', status: 'not-started', path: '/host/emoji' },
  { id: 'family-feud', name: 'Family Feud', status: 'not-started', path: '/host/family-feud' },
  { id: 'verse', name: 'Scrambled verse', status: 'not-started', path: '/host/verse' },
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

/** Normalizes raw DB data at settings/nightPlan into a clean ordered list of steps. */
export function normalizeNightPlan(raw: unknown): NightPlanStep[] {
  if (!raw || typeof raw !== 'object') return cloneDefaults();
  const obj = raw as { steps?: unknown };
  const rawSteps = Array.isArray(raw) ? raw : Array.isArray(obj.steps) ? obj.steps : null;
  if (!rawSteps) return cloneDefaults();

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
    if (typeof rec.path === 'string' && rec.path.trim().startsWith('/')) {
      step.path = rec.path.trim();
    }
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
  const path = input.path?.trim();
  if (path && path.startsWith('/')) step.path = path;
  return [...steps.map((s) => ({ ...s })), step];
}

/** Updates a step's name, plannedTime, and path. */
export function updateNightPlanStep(
  steps: ReadonlyArray<NightPlanStep>,
  stepId: string,
  patch: { name?: string; plannedTime?: string; path?: string },
): NightPlanStep[] {
  return steps.map((s) => {
    if (s.id !== stepId) return { ...s };
    const next: NightPlanStep = { id: s.id, name: s.name, status: s.status };
    if (patch.name !== undefined && patch.name.trim()) next.name = patch.name.trim();
    const time = patch.plannedTime !== undefined ? patch.plannedTime.trim() : s.plannedTime;
    if (time) next.plannedTime = time;
    const path = patch.path !== undefined ? patch.path.trim() : s.path;
    if (path && path.startsWith('/')) next.path = path;
    return next;
  });
}

/** Removes a step by id. */
export function removeNightPlanStep(steps: ReadonlyArray<NightPlanStep>, stepId: string): NightPlanStep[] {
  return steps.filter((s) => s.id !== stepId).map((s) => ({ ...s }));
}

/** Resets every step's status to "not-started" while keeping steps, order, paths, and planned times. */
export function resetNightPlanStatuses(raw: unknown): NightPlanData {
  const steps = normalizeNightPlan(raw).map((s) => {
    const clean: NightPlanStep = { id: s.id, name: s.name, status: 'not-started' };
    if (s.plannedTime) clean.plannedTime = s.plannedTime;
    if (s.path) clean.path = s.path;
    return clean;
  });
  return { steps };
}

/** Returns the current "now" step, or the first "not-started" step if none is "now". */
export function currentOrNextStep(steps: ReadonlyArray<NightPlanStep>): NightPlanStep | null {
  return steps.find((s) => s.status === 'now') ?? steps.find((s) => s.status === 'not-started') ?? null;
}

/** Returns the next step after the given page path (for the back link on host game pages). */
export function nextStepAfter(steps: ReadonlyArray<NightPlanStep>, currentPath?: string): NightPlanStep | null {
  if (currentPath) {
    const idx = steps.findIndex((s) => s.path === currentPath);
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
  const clean = steps.map((s) => {
    const item: NightPlanStep = { id: s.id, name: s.name, status: s.status };
    if (s.plannedTime) item.plannedTime = s.plannedTime;
    if (s.path) item.path = s.path;
    return item;
  });
  await db.set(nightPlanPath(eventId), { steps: clean } satisfies NightPlanData);
}
