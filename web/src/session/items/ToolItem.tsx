import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import type { ToolCall } from '../groups';
import { prettyJson } from '../format';
import type { TurnState } from './turn-state';

export type ToolItemProps = { item: ToolCall; turn?: TurnState };

type Shown = 'running' | 'interrupted' | 'error' | 'ok' | 'none';
const STATUS_WORD: Record<Shown, string | null> = {
  running: 'running', interrupted: 'interrupted', error: 'failed', ok: null, none: null,
};

/**
 * What the call's status reads as. A call with no result is only "running"
 * while its turn can still produce one; once the turn has ended it was
 * interrupted, and in a turn that stopped on an error it says nothing (the
 * error is already on the page).
 */
export function shownStatus(item: ToolCall, turn: TurnState): Shown {
  if (item.result !== undefined) return item.status === 'running' ? 'ok' : item.status;
  if (item.status === 'running' && turn === 'live') return 'running';
  if (item.status === 'ok') return 'ok';
  return turn === 'errored' ? 'none' : 'interrupted';
}

/** One tool call on one mono line; opens to its input and (capped) result. */
export function ToolItem({ item, turn = 'live' }: ToolItemProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const shown = shownStatus(item, turn);
  const status = STATUS_WORD[shown];
  return (
    <div className="ses-tool" data-status={shown} data-child={item.parentToolId ? true : undefined}>
      <button type="button" className="ses-tool__line" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <ChevronRight className="ses-disclosure__chevron" size={12} aria-hidden="true" />
        <span className="ses-tool__name">{item.name}</span>
        {item.summary !== item.name && <span className="ses-tool__summary truncate">{item.summary}</span>}
        {status && <span className="ses-tool__status">{status}</span>}
      </button>
      {open && (
        <div id={bodyId} className="ses-tool__body">
          <p className="ses-tool__caption">Input</p>
          <pre className="ses-tool__pre">{prettyJson(item.input)}</pre>
          {item.result !== undefined && (
            <>
              <p className="ses-tool__caption">Result</p>
              <pre className="ses-tool__pre" tabIndex={0}>{item.result === '' ? '(no output)' : item.result}</pre>
            </>
          )}
          {item.resultTruncated && (
            <p className="ses-tool__note">Result truncated here. The full output is in the transcript.</p>
          )}
          {item.result === undefined && shown === 'running' && <p className="ses-tool__note">No result yet.</p>}
          {item.result === undefined && shown === 'interrupted' && (
            <p className="ses-tool__note">The turn ended before this call returned a result.</p>
          )}
        </div>
      )}
    </div>
  );
}
