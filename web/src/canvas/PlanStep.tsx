import { Ban, ChevronDown, ChevronRight, ChevronUp, MessageSquare, Plus, Undo2 } from 'lucide-react';
import { type KeyboardEvent, useId, useRef, useState } from 'react';
import { MAX_TITLE, type PlanSpec } from '@shared/schema';
import { IconButton } from '../ui/IconButton';
import type { ChangeKind } from './change';

export type Step = PlanSpec['phases'][number]['steps'][number];
type Status = Step['status'];

export const STATUS_LABEL: Record<Status, string> = {
  todo: 'To do', doing: 'In progress', done: 'Done', blocked: 'Blocked', skipped: 'Skipped',
};
/**
 * After a title field goes away, put focus back on what it belonged to, on the
 * next frame (the field is still unmounting now). Only if focus was left on
 * the page: if the owner has already moved on, their focus is not taken.
 */
function refocus(find: () => HTMLElement | null | undefined): void {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) find()?.focus();
  });
}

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

export type StepRowProps = {
  step: Step;
  change?: ChangeKind;
  selected: boolean;
  readOnly: boolean;
  up: boolean;
  down: boolean;
  onSkip: () => void;
  onMove: (by: -1 | 1) => void;
  onComment: (anchor: Element) => void;
  onRename: (title: string) => void;
};

type TitleFieldProps = { label: string; initial: string; placeholder?: string; onSettle: (title: string | null) => void };

/**
 * A step's title as a field: Enter or leaving the field keeps what was typed,
 * Escape gives it up. Settles once; an empty title is never kept.
 */
export function StepTitleField({ label, initial, placeholder, onSettle }: TitleFieldProps) {
  const settled = useRef(false);
  const settle = (value: string | null) => {
    if (settled.current) return;
    settled.current = true;
    const next = value?.trim() ?? '';
    onSettle(next === '' ? null : next);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation(); // typing is not a shortcut for the step or the session
    if (event.key === 'Enter') settle(event.currentTarget.value);
    if (event.key === 'Escape') settle(null);
  };
  return (
    <input
      className="canvas-input step__field" aria-label={label} defaultValue={initial} placeholder={placeholder}
      maxLength={MAX_TITLE} autoFocus onFocus={(event) => event.currentTarget.select()}
      onKeyDown={onKeyDown} onBlur={(event) => settle(event.currentTarget.value)}
    />
  );
}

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

/** One step of a plan. Its title is renamed in place: double-click it, or press F2 with focus anywhere on the step. */
export function StepRow(props: StepRowProps) {
  const { step, change, selected, readOnly, onRename } = props;
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const detailId = useId();
  const row = useRef<HTMLLIElement>(null);
  const startRename = () => {
    if (!readOnly) setRenaming(true);
  };
  const settle = (title: string | null) => {
    setRenaming(false);
    if (title !== null && title !== step.title) onRename(title);
    // The field is gone; the keyboard carries on from the step.
    refocus(() => row.current?.querySelector<HTMLElement>('button:not(:disabled)'));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.key !== 'F2' || readOnly || renaming) return;
    event.preventDefault(); // this step's rename, not the session's
    startRename();
  };
  return (
    <li
      ref={row} className="step" data-step-id={step.id} data-status={step.status} data-change={change}
      data-selected={selected || undefined} onKeyDown={onKeyDown}
    >
      <span className="step__rail"><StatusGlyph status={step.status} /></span>
      {renaming ? (
        <span className="step__title">
          <StepTitleField label={`Rename step ${step.title}`} initial={step.title} onSettle={settle} />
        </span>
      ) : step.detail ? (
        <button
          type="button" className="step__title step__title--toggle" aria-expanded={open} aria-controls={detailId}
          title={readOnly ? undefined : 'Double-click or F2 to rename'} onClick={() => setOpen(!open)} onDoubleClick={startRename}
        >
          <span className="step__name">{step.title}</span>
          <ChevronRight className="step__chevron" size={14} aria-hidden="true" />
        </button>
      ) : (
        <span className="step__title" title={readOnly ? undefined : 'Double-click or F2 to rename'} onDoubleClick={startRename}>
          <span className="step__name">{step.title}</span>
        </span>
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


export type AddStepProps = {
  /** Where the step goes, in words: "after Write the schema", "at the end of Foundation". */
  where: string;
  /** Between two steps the control stays out of sight until pointed at or focused; at the end of a phase it is always there. */
  between?: boolean;
  disabled?: boolean;
  onAdd: (title: string) => void;
};

/**
 * "Add step": a point on the line where the owner can put a step of their own.
 * Pressing it opens a title field in place; the step exists once it has a name.
 */
export function AddStep({ where, between = false, disabled = false, onAdd }: AddStepProps) {
  const [writing, setWriting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const settle = (title: string | null) => {
    setWriting(false);
    if (title !== null) onAdd(title);
    else refocus(() => button.current);
  };
  if (writing) {
    return (
      <li className="step-add" data-writing>
        <span className="step__rail"><Plus className="step-add__glyph" size={12} aria-hidden="true" /></span>
        <StepTitleField label={`New step ${where}`} initial="" placeholder="Name the new step" onSettle={settle} />
      </li>
    );
  }
  const open = () => setWriting(true);
  // Between two steps: a small point on the line itself, taking no room. At the end of a phase: a row of its own.
  return between ? (
    <li className="step-add" data-between>
      <button ref={button} type="button" className="step-add__point" aria-label={`Add a step ${where}`} title="Add a step here" disabled={disabled} onClick={open}>
        <Plus size={12} aria-hidden="true" />
      </button>
    </li>
  ) : (
    <li className="step-add">
      <span className="step__rail"><Plus className="step-add__glyph" size={12} aria-hidden="true" /></span>
      <button ref={button} type="button" className="step-add__button" aria-label={`Add a step ${where}`} disabled={disabled} onClick={open}>
        Add step
      </button>
    </li>
  );
}
