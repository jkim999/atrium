import { ChevronRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { IconButton } from '../ui/IconButton';
import type { ActiveChange } from './change';

export type ChangeNoteProps = { revision: number; change: ActiveChange; onDismiss: () => void };

function countsText({ added, changed, removed }: ActiveChange['counts']): string {
  return [added && `added ${added}`, changed && `changed ${changed}`, removed && `removed ${removed}`]
    .filter(Boolean)
    .join(', ');
}

/** One line saying what Claude's latest revision changed, with the changes in words on request. */
export function ChangeNote({ revision, change, onDismiss }: ChangeNoteProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const counts = countsText(change.counts);
  return (
    <div className="change-note" role="status">
      <div className="change-note__line">
        <span className="change-note__mark" aria-hidden="true" />
        <button
          type="button" className="change-note__toggle" aria-expanded={open} aria-controls={listId}
          onClick={() => setOpen(!open)}
        >
          <span>Claude updated this</span>
          <span className="change-note__sep" aria-hidden="true">·</span>
          <span className="num">revision {revision}</span>
          {counts && <span className="change-note__sep" aria-hidden="true">·</span>}
          {counts && <span>{counts}</span>}
          <ChevronRight className="change-note__chevron" size={14} aria-hidden="true" />
        </button>
        <IconButton label="Dismiss change note" size="sm" onClick={onDismiss}>
          <X size={14} aria-hidden="true" />
        </IconButton>
      </div>
      <ul id={listId} className="change-note__list" hidden={!open}>
        {change.sentences.map((sentence) => <li key={sentence}>{sentence}</li>)}
      </ul>
    </div>
  );
}
