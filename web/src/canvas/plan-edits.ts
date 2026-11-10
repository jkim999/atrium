import type { PlanSpec } from '@shared/schema';

type Step = PlanSpec['phases'][number]['steps'][number];
type Where = { phase: number; index: number };

function locate(spec: PlanSpec, stepId: string): Where | null {
  for (const [phase, ph] of spec.phases.entries()) {
    const index = ph.steps.findIndex((s) => s.id === stepId);
    if (index >= 0) return { phase, index };
  }
  return null;
}

function mapStep(spec: PlanSpec, stepId: string, change: (step: Step) => Step): PlanSpec {
  return {
    ...spec,
    phases: spec.phases.map((ph) => ({ ...ph, steps: ph.steps.map((s) => (s.id === stepId ? change(s) : s)) })),
  };
}

/**
 * Marks a step skipped, or brings a skipped step back to the status Claude
 * last gave it (`todo` when that was itself skipped).
 */
export function toggleSkip(spec: PlanSpec, agentSpec: PlanSpec, stepId: string): PlanSpec {
  const original = agentSpec.phases.flatMap((ph) => ph.steps).find((s) => s.id === stepId)?.status;
  const restored = original && original !== 'skipped' ? original : 'todo';
  return mapStep(spec, stepId, (s) => ({ ...s, status: s.status === 'skipped' ? restored : 'skipped' }));
}

/** Whether a step can move one place up (-1) or down (1); it may cross into the neighbouring phase. */
export function canMove(spec: PlanSpec, stepId: string, by: -1 | 1): boolean {
  const at = locate(spec, stepId);
  if (!at) return false;
  const steps = spec.phases[at.phase]?.steps ?? [];
  const inside = by === -1 ? at.index > 0 : at.index < steps.length - 1;
  return inside || spec.phases[at.phase + by] !== undefined;
}

/**
 * Moves a step one place. At the edge of its phase it crosses to the end of
 * the phase above or the start of the phase below.
 */
export function moveStep(spec: PlanSpec, stepId: string, by: -1 | 1): PlanSpec {
  const at = locate(spec, stepId);
  if (!at || !canMove(spec, stepId, by)) return spec;
  const steps = spec.phases[at.phase]?.steps ?? [];
  const step = steps[at.index];
  const swapWith = steps[at.index + by];
  if (!step) return spec;
  if (swapWith) {
    const reordered = steps.map((s, i) => (i === at.index ? swapWith : i === at.index + by ? step : s));
    return { ...spec, phases: spec.phases.map((ph, i) => (i === at.phase ? { ...ph, steps: reordered } : ph)) };
  }
  return {
    ...spec,
    phases: spec.phases.map((ph, i) => {
      if (i === at.phase) return { ...ph, steps: ph.steps.filter((s) => s.id !== stepId) };
      if (i === at.phase + by) return { ...ph, steps: by === -1 ? [...ph.steps, step] : [step, ...ph.steps] };
      return ph;
    }),
  };
}

/** A fresh step id: `s_` and four base-36 characters, not one the plan already uses. */
export function newStepId(spec: PlanSpec, random: () => number = Math.random): string {
  const taken = new Set(spec.phases.flatMap((ph) => ph.steps.map((s) => s.id)));
  for (;;) {
    const id = `s_${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
    if (!taken.has(id)) return id;
  }
}

/** Puts a new `todo` step into a phase at `index` (0 is the top; the phase's length is the end). */
export function addStep(spec: PlanSpec, phaseId: string, index: number, step: { id: string; title: string }): PlanSpec {
  const added: Step = { id: step.id, title: step.title, status: 'todo' };
  return {
    ...spec,
    phases: spec.phases.map((ph) => (ph.id === phaseId
      ? { ...ph, steps: [...ph.steps.slice(0, index), added, ...ph.steps.slice(index)] }
      : ph)),
  };
}

export function renameStep(spec: PlanSpec, stepId: string, title: string): PlanSpec {
  return mapStep(spec, stepId, (s) => ({ ...s, title }));
}

export function stepCount(spec: PlanSpec): number {
  return spec.phases.reduce((n, ph) => n + ph.steps.length, 0);
}
