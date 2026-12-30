import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { ENDED_RUN_LIMIT, TOOL_RUN_LIMIT, type ToolCall } from '../groups';
import { ToolItem, shownStatus } from './ToolItem';
import type { TurnState } from './turn-state';

export type ToolRunProps = { items: ToolCall[]; turn?: TurnState };

const NAMES_SHOWN = 3;

/** The kinds of call in a run, first used first: "Read, Edit, Bash". */
function toolNames(items: readonly ToolCall[]): string {
  const names = [...new Set(items.map((item) => item.name))];
  return `${names.slice(0, NAMES_SHOWN).join(', ')}${names.length > NAMES_SHOWN ? ', …' : ''}`;
}

/** Consecutive tool calls, set tight. A long run folds to a count; while the turn runs its last call still shows. */
export function ToolRun({ items, turn = 'live' }: ToolRunProps) {
  const [open, setOpen] = useState(false);
  const live = turn === 'live';
  const long = items.length > (live ? TOOL_RUN_LIMIT : ENDED_RUN_LIMIT);
  const last = items[items.length - 1];
  const folded = live && last ? [last] : [];
  const shown = long && !open ? folded : items;
  const failed = items.filter((item) => shownStatus(item, turn) === 'error').length;
  return (
    <div className="ses-tools" data-folded={(long && !open) || undefined}>
      {long && (
        <button type="button" className="ses-disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight className="ses-disclosure__chevron" size={12} aria-hidden="true" />
          {`${items.length} tool calls`}
          <span className="ses-tools__names" aria-hidden="true">{toolNames(items)}</span>
          {failed > 0 && <span className="ses-tools__failed">{` ${failed} failed`}</span>}
        </button>
      )}
      {shown.map((item) => <ToolItem key={item.id} item={item} turn={turn} />)}
    </div>
  );
}
