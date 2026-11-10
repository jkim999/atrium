import { Ban, ChevronDown, ChevronRight, ChevronUp, MessageSquare, Undo2 } from 'lucide-react';
import { type FormEvent, useId, useState } from 'react';
import type { PlanSpec } from '@shared/schema';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { type ChangeKind, markFor } from './change';
import { canMove, moveStep, toggleSkip } from './plan-edits';
import { type RendererProps, isSelected } from './Stage';
import './plan.css';

type Step = PlanSpec['phases'][number]['steps'][number];
type Status = Step['status'];

const STATUS_LABEL: Record<Status, string> = {
  todo: 'To do', doing: 'In progress', done: 'Done', blocked: 'Blocked', skipped: 'Skipped',
};
const CHANGE_TEXT: Record<ChangeKind, string> = { added: 'Added in this revision', changed: 'Changed in this revision' };

/** The station mark for a step. Shape carries the status; colour only repeats it. */
function StatusGlyph({ status }: { status: Status }) {
  return (
    <svg className="step__glyph" data-status={status} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {status === 'done' && <circle cx="8" cy="8" r="6" className="glyph-fill" />}
      {(status === 'todo' || status === 'doing' || status === 'blocked') && <circle cx="8" cy="8" r="5" className="glyph-ring" />}
      {status === 'doing' && <circle cx="8" cy="8" r="2" className="glyph-fill" />}
      {status === 'blocked' && <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" className="glyph-stroke" />}
      {status === 'skipped' && <path d="M3.5 8h9" className="glyph-stroke" />}
    </svg>
  );
}

type StepRowProps = {
  step: Step;
  change?: ChangeKind;
  selected: boolean;
  readOnly: boolean;
  up: boolean;
  down: boolean;
  onSkip: () => void;
  onMove: (by: -1 | 1) => void;
  onComment: (anchor: Element) => void;
};

function StepActions({ step, up, down, onSkip, onMove, onComment }: StepRowProps) {
  const skipped = step.status === 'skipped';
  return (
    <span className="step__actions">
      <IconButton label="Comment on this step" size="sm" aria-haspopup="dialog" onClick={(e) => onComment(e.currentTarget.closest('.step') ?? e.currentTarget)}>
        <MessageSquare size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label={skipped ? 'Restore this step' : 'Skip this step'} size="sm" onClick={onSkip}>
        {skipped ? <Undo2 size={14} aria-hidden="true" /> : <Ban size={14} aria-hidden="true" />}
      </IconButton>
      <IconButton label="Move up" size="sm" disabled={!up} onClick={() => onMove(-1)}>
        <ChevronUp size={14} aria-hidden="true" />
      </IconButton>
      <IconButton label="Move down" size="sm" disabled={!down} onClick={() => onMove(1)}>
        <ChevronDown size={14} aria-hidden="true" />
      </IconButton>
    </span>
  );
}

function StepRow(props: StepRowProps) {
  const { step, change, selected, readOnly } = props;
  const [open, setOpen] = useState(false);
  const detailId = useId();
  return (
    <li className="step" data-step-id={step.id} data-status={step.status} data-change={change} data-selected={selected || undefined}>
      <span className="step__rail"><StatusGlyph status={step.status} /></span>
      {step.detail ? (
        <button type="button" className="step__title step__title--toggle" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(!open)}>
          <span className="step__name">{step.title}</span>
          <ChevronRight className="step__chevron" size={14} aria-hidden="true" />
        </button>
      ) : (
        <span className="step__title"><span className="step__name">{step.title}</span></span>
      )}
      <span className="step__status">{STATUS_LABEL[step.status]}</span>
      {change && (
        <>
          <span className="step__change" aria-hidden="true" />
          <span className="visually-hidden">{CHANGE_TEXT[change]}</span>
        </>
      )}
      {!readOnly && <StepActions {...props} />}
      {step.detail && <p id={detailId} className="step__detail" hidden={!open}>{step.detail}</p>}
    </li>
  );
}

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

/** A plan as lines of stations: one ruled section per phase, one station per step. */
export function PlanView({ visual, readOnly, marks, selected, approved, onAsk, onEdit, onApprove }: RendererProps<'plan'>) {
  const { spec } = visual;
  if (spec.phases.length === 0) return <p className="plan__empty">This plan has no steps yet.</p>;
  return (
    <div className="plan">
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
            {phase.steps.map((step) => (
              <StepRow
                key={step.id} step={step} readOnly={readOnly}
                change={markFor(marks, step.id)} selected={isSelected(selected, 'step', step.id)}
                up={canMove(spec, step.id, -1)} down={canMove(spec, step.id, 1)}
                onSkip={() => onEdit(toggleSkip(spec, visual.agentSpec, step.id))}
                onMove={(by) => onEdit(moveStep(spec, step.id, by))}
                onComment={(anchor) => onAsk({
                  target: { kind: 'step', id: step.id }, label: step.title, detail: step.detail,
                  kindLabel: STATUS_LABEL[step.status], anchor,
                })}
              />
            ))}
          </ol>
        </section>
      ))}
      {!readOnly && (approved
        ? <p className="plan__footer plan__approved" role="status">{`Approved at revision ${visual.revision}`}</p>
        : <ApproveFooter onApprove={onApprove} />)}
    </div>
  );
}
