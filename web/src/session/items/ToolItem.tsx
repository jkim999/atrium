import { ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import type { ToolCall } from '../groups';
import { prettyJson } from '../format';

export type ToolItemProps = { item: ToolCall };

const STATUS_WORD = { running: 'running', error: 'failed', ok: null } as const;

/** One tool call on one mono line; opens to its input and (capped) result. */
export function ToolItem({ item }: ToolItemProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const status = STATUS_WORD[item.status];
  return (
    <div className="tool" data-status={item.status} data-child={item.parentToolId ? true : undefined}>
      <button type="button" className="tool__line" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
        <ChevronRight className="disclosure__chevron" size={12} aria-hidden="true" />
        <span className="tool__name">{item.name}</span>
        {item.summary !== item.name && <span className="tool__summary truncate">{item.summary}</span>}
        {status && <span className="tool__status">{status}</span>}
      </button>
      {open && (
        <div id={bodyId} className="tool__body">
          <p className="tool__caption">Input</p>
          <pre className="tool__pre">{prettyJson(item.input)}</pre>
          {item.result !== undefined && (
            <>
              <p className="tool__caption">Result</p>
              <pre className="tool__pre" tabIndex={0}>{item.result === '' ? '(no output)' : item.result}</pre>
            </>
          )}
          {item.resultTruncated && (
            <p className="tool__note">Result truncated here. The full output is in the transcript.</p>
          )}
          {item.result === undefined && item.status === 'running' && <p className="tool__note">No result yet.</p>}
        </div>
      )}
    </div>
  );
}
