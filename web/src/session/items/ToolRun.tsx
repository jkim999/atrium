import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { TOOL_RUN_LIMIT, type ToolCall } from '../groups';
import { ToolItem, shownStatus } from './ToolItem';
import type { TurnState } from './turn-state';

export type ToolRunProps = { items: ToolCall[]; turn?: TurnState };

/** Consecutive tool calls, set tight. A long run folds to a count with its last call still showing. */
export function ToolRun({ items, turn = 'live' }: ToolRunProps) {
  const [open, setOpen] = useState(false);
  const long = items.length > TOOL_RUN_LIMIT;
  const last = items[items.length - 1];
  const shown = long && !open && last ? [last] : items;
  const failed = items.filter((item) => shownStatus(item, turn) === 'error').length;
  return (
    <div className="ses-tools" data-folded={(long && !open) || undefined}>
      {long && (
        <button type="button" className="ses-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight className="ses-disclosure__chevron" size={12} aria-hidden="true" />
          {`${items.length} tool calls`}
          {failed > 0 && <span className="ses-tools__failed" aria-hidden="true">{`${failed} failed`}</span>}
        </button>
      )}
      {shown.map((item) => <ToolItem key={item.id} item={item} turn={turn} />)}
    </div>
  );
}
