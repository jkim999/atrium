import { type FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { MAX_PLAN_STEPS } from '@shared/schema';
import { Button } from '../ui/Button';
import { markFor } from './change';
import { addStep, canMove, moveStep, newStepId, renameStep, stepCount, toggleSkip } from './plan-edits';
import { AddStep, STATUS_LABEL, StepRow } from './PlanStep';
import { type RendererProps, isSelected } from './Stage';
import './plan.css';

function ApproveFooter({ onApprove }: { onApprove: (note?: string) => Promise<boolean> }) {
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    const sent = await onApprove(note.trim() || undefined);
    setSending(false);
    if (sent) setNote('');
  };
  return (
    <form className="plan__footer" onSubmit={submit}>
      <input
        className="canvas-input" aria-label="Note for Claude (optional)" placeholder="Note for Claude (optional)"
        maxLength={400} value={note} onChange={(event) => setNote(event.target.value)}
      />
      <Button type="submit" variant="primary" loading={sending}>Approve plan</Button>
    </form>
  );
}

const MOVE_LABEL = { [-1]: 'Move up', 1: 'Move down' } as const;

/**
 * Moving a step redraws it somewhere else (in the next phase it is a new
 * element), and the button that was pressed goes with the old one. After the
 * move, focus returns to the same action on the moved step, or to the other
 * direction when that one has reached the end.
 */
function useFocusAfterMove() {
  const root = useRef<HTMLDivElement>(null);
  const moved = useRef<{ stepId: string; by: -1 | 1 } | null>(null);
  useLayoutEffect(() => {
    const move = moved.current;
    if (!move) return;
    moved.current = null;
    const step = root.current?.querySelector<HTMLElement>(`[data-step-id="${CSS.escape(move.stepId)}"]`);
    const action = (by: -1 | 1) => step?.querySelector<HTMLElement>(`button[aria-label="${MOVE_LABEL[by]}"]:not(:disabled)`);
    (action(move.by) ?? action(move.by === 1 ? -1 : 1))?.focus();
  });
  return { root, note: (stepId: string, by: -1 | 1) => { moved.current = { stepId, by }; } };
}

/** A plan as lines of stations: one ruled section per phase, one station per step. */
export function PlanView({ visual, readOnly, marks, selected, approved, onAsk, onEdit, onApprove }: RendererProps<'plan'>) {
  const { spec } = visual;
  const focus = useFocusAfterMove();
  if (spec.phases.length === 0) return <p className="plan__empty">This plan has no steps yet.</p>;
  const full = stepCount(spec) >= MAX_PLAN_STEPS;
  const add = (phaseId: string, index: number) => (title: string) =>
    onEdit(addStep(spec, phaseId, index, { id: newStepId(spec), title }));
  return (
    <div className="plan" ref={focus.root}>
      {spec.phases.map((phase) => (
        <section key={phase.id} className="phase" aria-label={phase.title} data-phase-id={phase.id}>
          <h3 className="phase__title">
            {phase.title}
            <span className="phase__count num">
              {phase.steps.filter((s) => s.status === 'done').length}/{phase.steps.length}
            </span>
          </h3>
          {phase.steps.length === 0 && <p className="phase__empty">No steps in this phase.</p>}
          <ol className="phase__steps">
            {phase.steps.flatMap((step, index) => [
              <StepRow
                key={step.id} step={step} readOnly={readOnly}
                change={markFor(marks, step.id)} selected={isSelected(selected, 'step', step.id)}
                up={canMove(spec, step.id, -1)} down={canMove(spec, step.id, 1)}
                onSkip={() => onEdit(toggleSkip(spec, visual.agentSpec, step.id))}
                onMove={(by) => {
                  focus.note(step.id, by);
                  onEdit(moveStep(spec, step.id, by));
                }}
                onRename={(title) => onEdit(renameStep(spec, step.id, title))}
                onComment={(anchor) => onAsk({
                  target: { kind: 'step', id: step.id }, label: step.title, detail: step.detail,
                  kindLabel: STATUS_LABEL[step.status], anchor,
                })}
              />,
              !readOnly && (
                <AddStep
                  key={`add-after-${step.id}`} between={index < phase.steps.length - 1} disabled={full}
                  where={index < phase.steps.length - 1 ? `after ${step.title}` : `at the end of ${phase.title}`}
                  onAdd={add(phase.id, index + 1)}
                />
              ),
            ])}
            {!readOnly && phase.steps.length === 0 && (
              <AddStep where={`at the end of ${phase.title}`} disabled={full} onAdd={add(phase.id, 0)} />
            )}
          </ol>
        </section>
      ))}
      {!readOnly && (approved
        ? <p className="plan__footer plan__approved" role="status">{`Approved at revision ${visual.revision}`}</p>
        : <ApproveFooter onApprove={onApprove} />)}
    </div>
  );
}
