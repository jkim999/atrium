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
    <div className="ses-tool" data-status={item.status} data-child={item.parentToolId ? true : undefined}>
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
          {item.result === undefined && item.status === 'running' && <p className="ses-tool__note">No result yet.</p>}
        </div>
      )}
    </div>
  );
}
